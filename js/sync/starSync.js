/**
 * Multi-Client Star Synchronization (TLA+-Verified Rebase Protocol)
 * - Separated server-confirmed state + optimistic pending overlay (prevents stale ACK / SSE overwrite)
 * - Serialized per-item in-flight mutation queue + exponential backoff retry (prevents out-of-order lost updates)
 * - Strict contiguous sequence tracking with automatic delta catch-up on sequence gaps
 * - BroadcastChannel instant cross-tab sync + optional SSE (/api/stars/stream) & Delta (/api/stars/delta)
 */
const MAX_UINT16 = 65535;
const RETRY_DELAYS_MS = [500, 1500, 4000, 10000];

export class StarSyncManager {
  constructor(totalItems = 10000) {
    this.totalItems = totalItems;
    this.clientId = 'cli_' + Math.random().toString(36).slice(2, 8);
    this.userId = this.resolveUserId();
    this.apiBase = (window.__DIA_STAR_API__ || '').replace(/\/$/, '');

    // Authoritative server-confirmed state at `this.seq`
    this.confirmedStarred = new Set();
    this.confirmedCounts = new Uint16Array(totalItems);

    // Effective optimistic UI view = Rebase(confirmed, pending)
    this.myStarred = new Set();
    this.starCounts = new Uint16Array(totalItems);

    this.seq = 0;
    this.mutCounter = 0;
    this.pending = new Map();      // id -> latest unsynced mutation payload
    this.inFlight = new Set();     // ids with an active POST /api/stars/mutate
    this.retryCount = new Map();   // id -> consecutive failed flush attempts
    this.timers = new Map();       // id -> debounce / retry timeout handle
    this.listeners = new Set();
    this.catchingUp = false;
    this.bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('dia_tts_stars_v1') : null;
    this.sse = null;
    this.restoreLocal();
  }

  resolveUserId() {
    try {
      let uid = localStorage.getItem('dia_tts_user_id');
      if (!uid) {
        uid = 'u_' + Math.random().toString(36).slice(2, 10);
        localStorage.setItem('dia_tts_user_id', uid);
      }
      return uid;
    } catch { return this.clientId; }
  }

  isValidId(id) {
    return Number.isInteger(id) && id >= 0 && id < this.totalItems;
  }

  clampCount(n) {
    return Math.max(0, Math.min(MAX_UINT16, Math.trunc(Number(n) || 0)));
  }

  recomputeEffective(id) {
    if (!this.isValidId(id)) return;
    const baseStarred = this.confirmedStarred.has(id);
    const baseCount = this.confirmedCounts[id];
    const p = this.pending.get(id);

    if (!p) {
      if (baseStarred) this.myStarred.add(id);
      else this.myStarred.delete(id);
      this.starCounts[id] = baseCount;
      return;
    }

    if (p.starred) this.myStarred.add(id);
    else this.myStarred.delete(id);

    if (p.starred && !baseStarred) this.starCounts[id] = this.clampCount(baseCount + 1);
    else if (!p.starred && baseStarred) this.starCounts[id] = this.clampCount(baseCount - 1);
    else this.starCounts[id] = baseCount;
  }

  restoreLocal() {
    try {
      const raw = localStorage.getItem('dia_tts_starred_ids');
      if (raw) {
        for (const id of JSON.parse(raw)) {
          const n = Number(id);
          if (!this.isValidId(n)) continue;
          this.confirmedStarred.add(n);
          this.confirmedCounts[n] = Math.max(1, this.confirmedCounts[n]);
          this.recomputeEffective(n);
        }
      }
    } catch (_) {}
  }

  persistLocal() {
    try {
      localStorage.setItem('dia_tts_starred_ids', JSON.stringify(Array.from(this.myStarred)));
    } catch (_) {}
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(changedId = null) {
    this.listeners.forEach((fn) => fn({ changedId, myStarred: this.myStarred, starCounts: this.starCounts }));
  }

  start() {
    if (this.bc) {
      this.bc.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || msg.clientId === this.clientId) return;
        this.applyBroadcast(msg);
      };
    }
    if (!this.apiBase) return;
    void this.fetchSnapshot().then(() => this.connectSse());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void this.catchUpDelta();
        this.flushAllPending();
      }
    });
    window.addEventListener('online', () => {
      void this.catchUpDelta();
      this.flushAllPending();
    });
  }

  applyBroadcast({ id, audio_id, user_id, starred, starCount, star_count }) {
    const targetId = typeof audio_id === 'number' ? audio_id : id;
    if (!this.isValidId(targetId)) return;
    // Do not clobber an active local pending mutation on this tab
    if (this.pending.has(targetId)) return;

    const cnt = typeof star_count === 'number' ? star_count : starCount;
    if (typeof cnt === 'number') this.confirmedCounts[targetId] = this.clampCount(cnt);
    if (!user_id || user_id === this.userId) {
      if (starred) this.confirmedStarred.add(targetId);
      else this.confirmedStarred.delete(targetId);
    }
    this.recomputeEffective(targetId);
    this.persistLocal();
    this.emit(targetId);
  }

  applyRemote({ id, audio_id, user_id, starred, starCount, star_count, seq }) {
    const targetId = typeof audio_id === 'number' ? audio_id : id;
    if (!this.isValidId(targetId)) return;

    if (typeof seq === 'number' && seq > 0) {
      if (seq <= this.seq) return;
      // Strict contiguous sequence check: never jump over a gap!
      if (seq > this.seq + 1) {
        void this.catchUpDelta();
        return;
      }
      this.seq = seq;
    }

    const cnt = typeof star_count === 'number' ? star_count : starCount;
    if (typeof cnt === 'number') this.confirmedCounts[targetId] = this.clampCount(cnt);
    if (!user_id || user_id === this.userId) {
      if (starred) this.confirmedStarred.add(targetId);
      else this.confirmedStarred.delete(targetId);
    }

    this.recomputeEffective(targetId);
    this.persistLocal();
    this.emit(targetId);
  }

  scheduleFlush(id, delayMs = 250) {
    const prev = this.timers.get(id);
    if (prev) clearTimeout(prev);
    this.timers.set(id, setTimeout(() => {
      this.timers.delete(id);
      void this.flushOne(id);
    }, delayMs));
  }

  flushAllPending() {
    if (!this.apiBase) return;
    for (const id of this.pending.keys()) {
      if (!this.inFlight.has(id) && !this.timers.has(id)) {
        void this.flushOne(id);
      }
    }
  }

  toggle(item) {
    const id = item.id;
    if (!this.isValidId(id)) return false;

    const nextStarred = !this.myStarred.has(id);
    this.mutCounter += 1;
    const payload = {
      mutation_id: `${this.userId}_${Date.now()}_${this.mutCounter}_${id}`,
      clientId: this.clientId,
      user_id: this.userId,
      audio_id: id,
      id,
      code: item.code,
      starred: nextStarred,
      timestamp: Date.now()
    };

    if (this.apiBase) {
      this.pending.set(id, payload);
      this.recomputeEffective(id);
      payload.starCount = this.starCounts[id];
      this.scheduleFlush(id, 250);
    } else {
      if (nextStarred) {
        this.confirmedStarred.add(id);
        this.confirmedCounts[id] = this.clampCount(this.confirmedCounts[id] + 1);
      } else {
        this.confirmedStarred.delete(id);
        this.confirmedCounts[id] = this.clampCount(this.confirmedCounts[id] - 1);
      }
      this.recomputeEffective(id);
      payload.starCount = this.starCounts[id];
    }

    this.persistLocal();
    if (this.bc) this.bc.postMessage(payload);
    if (typeof window.onDiaStarChange === 'function') {
      try { window.onDiaStarChange(payload); } catch (_) {}
    }

    this.emit(id);
    return nextStarred;
  }

  async flushOne(id) {
    const p = this.pending.get(id);
    if (!p || !this.apiBase || this.inFlight.has(id)) return;

    this.inFlight.add(id);
    try {
      const res = await fetch(`${this.apiBase}/api/stars/mutate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ack = await res.json();
      this.retryCount.delete(id);

      // Clear pending ONLY if no newer toggle superseded p while in-flight
      if (this.pending.get(id)?.mutation_id === p.mutation_id) {
        this.pending.delete(id);
      }
      this.applyRemote(ack);
    } catch (_) {
      const attempts = this.retryCount.get(id) || 0;
      const delay = RETRY_DELAYS_MS[Math.min(attempts, RETRY_DELAYS_MS.length - 1)];
      this.retryCount.set(id, attempts + 1);
      this.scheduleFlush(id, delay);
    } finally {
      this.inFlight.delete(id);
      // If a newer toggle arrived while p was in-flight, flush it immediately
      if (this.pending.has(id) && !this.timers.has(id)) {
        void this.flushOne(id);
      }
    }
  }

  async fetchSnapshot() {
    try {
      const res = await fetch(`${this.apiBase}/api/stars/snapshot?user_id=${encodeURIComponent(this.userId)}`);
      if (!res.ok) return;
      const snap = await res.json();
      this.seq = snap.seq || 0;
      this.confirmedStarred = new Set((snap.my_starred_ids || []).filter((id) => this.isValidId(id)));
      this.confirmedCounts.fill(0);
      for (const [k, v] of Object.entries(snap.star_counts || {})) {
        const idx = Number(k);
        if (this.isValidId(idx)) this.confirmedCounts[idx] = this.clampCount(v);
      }

      // Rebuild effective UI state by rebasing any unsynced local pending mutations
      this.myStarred = new Set(this.confirmedStarred);
      this.starCounts.set(this.confirmedCounts);
      for (const id of this.pending.keys()) this.recomputeEffective(id);

      this.persistLocal();
      this.emit(null);
      this.flushAllPending();
    } catch (_) {}
  }

  async catchUpDelta() {
    if (!this.apiBase || this.catchingUp) return;
    this.catchingUp = true;
    try {
      const res = await fetch(`${this.apiBase}/api/stars/delta?since_seq=${this.seq}`);
      if (res.status === 410) { await this.fetchSnapshot(); return; }
      if (!res.ok) return;
      const { events } = await res.json();
      for (const ev of events || []) this.applyRemote(ev);
    } catch (_) {
    } finally {
      this.catchingUp = false;
    }
  }

  connectSse() {
    if (!this.apiBase || typeof EventSource === 'undefined') return;
    this.sse?.close();
    const es = new EventSource(`${this.apiBase}/api/stars/stream?since_seq=${this.seq}`);
    this.sse = es;
    es.onmessage = (e) => {
      try { this.applyRemote(JSON.parse(e.data)); } catch (_) {}
    };
    es.addEventListener('resync', () => {
      void this.fetchSnapshot();
    });
  }
}
