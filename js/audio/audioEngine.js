import { foley } from './foley.js';
import { VOICE_CLUSTERS } from '../data/clusters.js';
import { mulberry32 } from '../data/mockGenerator.js';
import { fetchAudioBytes, getWasmOpusDecoder } from '../data/audioStore.js';
import { encodeAudioBufferToWav } from './wavExporter.js';

const scheduleIdle = typeof window !== 'undefined' && window.requestIdleCallback
  ? (fn) => window.requestIdleCallback(fn, { timeout: 180 })
  : (fn) => setTimeout(fn, 24);

class SingletonAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.analyser = null;
    this.freqData = null;
    this.lru = new Map();        // Decoded AudioBuffer LRU (max 64)
    this.rawBlobLru = new Map(); // Raw .webm Blob LRU (max 64, works before AudioContext unlock!)
    this.inFlight = new Map();   // Deduplicate concurrent Range prefetches
    this.maxCache = 64;
    this.current = null;
    this.playToken = 0;
    this.volume = 0.75;
    this.rafId = null;
    this.listeners = new Set();
    this.endListeners = new Set();
    this.datasetMode = 'mock';
  }

  setDatasetMode(mode) { this.datasetMode = mode; }

  ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.78;
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      foley.bindContext(this.ctx);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    }
  }

  _lruGet(map, id) {
    if (!map.has(id)) return null;
    const val = map.get(id);
    map.delete(id);
    map.set(id, val);
    return val;
  }

  _lruPut(map, id, val) {
    if (map.has(id)) map.delete(id);
    map.set(id, val);
    if (map.size > this.maxCache) map.delete(map.keys().next().value);
  }

  getCached(id) { return this._lruGet(this.lru, id); }
  putCached(id, buf) { this._lruPut(this.lru, id, buf); }

  async fetchAndCacheRawBlob(item) {
    const hit = this._lruGet(this.rawBlobLru, item.id);
    if (hit) return hit;
    if (this.inFlight.has(item.id)) return this.inFlight.get(item.id);

    const p = (async () => {
      try {
        const ab = await fetchAudioBytes(item);
        const blob = new Blob([ab], { type: 'audio/webm; codecs=opus' });
        this._lruPut(this.rawBlobLru, item.id, blob);
        return blob;
      } finally {
        this.inFlight.delete(item.id);
      }
    })();
    this.inFlight.set(item.id, p);
    return p;
  }

  synthesizeBuffer(item) {
    const ctx = this.ensureContext();
    const sr = ctx.sampleRate;
    const durSec = Math.min(3.4, Math.max(1.5, item.duration_ms / 1000 * 0.44));
    const length = Math.floor(sr * durSec);
    const buf = ctx.createBuffer(1, length, sr);
    const ch = buf.getChannelData(0);

    const vc = VOICE_CLUSTERS[item.voiceClusterId % VOICE_CLUSTERS.length];
    const rng = mulberry32(item.id * 9973 + 17);
    const syllables = 5 + Math.floor(rng() * 5);
    const sylDur = durSec / syllables;
    const baseF0 = (item.f0 || vc.pitch) * (0.96 + rng() * 0.08);
    const twoPiOverSr = (2 * Math.PI) / sr;
    const dP2 = twoPiOverSr * vc.f1;
    const dP3 = twoPiOverSr * vc.f2;
    const edgeSamples = sr * 0.012;

    let p1 = 0, p2 = 0, p3 = 0;
    for (let i = 0; i < length; i++) {
      const t = i / sr;
      const sylIdx = Math.floor(t / sylDur);
      const localT = (t - sylIdx * sylDur) / sylDur;
      const pauseGap = localT > 0.84 ? 0 : Math.sin(Math.min(1, localT / 0.84) * Math.PI);
      const env = pauseGap > 0 ? Math.pow(pauseGap, 0.72) : 0;
      const tone = (item.id + sylIdx * 3) % 4;
      const toneMult = tone === 0 ? 1.06 : tone === 1 ? 0.92 + 0.24 * localT : tone === 2 ? 0.96 - 0.16 * Math.sin(localT * Math.PI) : 1.16 - 0.28 * localT;

      const f0 = baseF0 * toneMult * (1 + 0.008 * Math.sin(2 * Math.PI * 5.5 * t));
      p1 += twoPiOverSr * f0;
      p2 += dP2;
      p3 += dP3;

      const glottal = Math.sin(p1) + 0.45 * Math.sin(2 * p1) + 0.22 * Math.sin(3 * p1);
      const formant = 0.55 * Math.sin(p2) + 0.28 * Math.sin(p3);
      const edge = Math.min(1, i / edgeSamples, (length - 1 - i) / edgeSamples);
      ch[i] = (glottal * 0.48 + formant * 0.34) * env * 0.36 * edge;
    }
    return buf;
  }

  async getOrLoadBuffer(item) {
    const cached = this.getCached(item.id);
    if (cached) return cached;
    const ctx = this.ensureContext();
    let buf;
    if (this.datasetMode === 'production') {
      try {
        const rawBlob = await this.fetchAndCacheRawBlob(item);
        const bytes = await rawBlob.arrayBuffer();
        try { buf = await ctx.decodeAudioData(bytes.slice(0)); }
        catch (err) {
          const wasm = getWasmOpusDecoder();
          if (wasm) buf = await wasm(bytes, ctx);
          else throw err;
        }
      } catch {
        buf = this.synthesizeBuffer(item);
      }
    } else {
      buf = this.synthesizeBuffer(item);
    }
    this.putCached(item.id, buf);
    return buf;
  }

  /** Hover Prefetch: warms byte-range Blob LRU + schedules idle decode so active animations never drop a frame */
  prefetch(item) {
    if (!item) return;
    if (this.datasetMode === 'production' && !this.rawBlobLru.has(item.id)) {
      void this.fetchAndCacheRawBlob(item).then(() => {
        if (this.ctx && !this.lru.has(item.id)) {
          scheduleIdle(() => { if (!this.lru.has(item.id)) void this.getOrLoadBuffer(item).catch(() => {}); });
        }
      }).catch(() => {});
    } else if (this.ctx && !this.lru.has(item.id)) {
      scheduleIdle(() => { if (!this.lru.has(item.id)) void this.getOrLoadBuffer(item).catch(() => {}); });
    }
  }

  /** Silent background preload into 64-item LRU cache during idle slices */
  preload(item) { this.prefetch(item); }

  onEnded(fn) {
    this.endListeners.add(fn);
    return () => this.endListeners.delete(fn);
  }

  _teardownCurrent() {
    if (!this.current || !this.ctx) return false;
    const prev = this.current;
    this.current = null;
    const now = this.ctx.currentTime;
    try {
      prev.gain.gain.cancelScheduledValues(now);
      prev.gain.gain.setValueAtTime(Math.max(0.0001, prev.gain.gain.value), now);
      // Smooth 24ms de-click crossfade tail
      prev.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.024);
      prev.source.stop(now + 0.028);
    } catch (_) {}
    return true;
  }

  stop() {
    this.playToken += 1;
    this._teardownCurrent();
    this.stopMeterLoop();
    this.emit({ playingId: null, progress: 0, level: 0, bins: null });
  }

  async play(item, offsetRatio = 0) {
    if (!item) return;
    const token = ++this.playToken;
    const ctx = this.ensureContext();
    this._teardownCurrent();

    let buf;
    try {
      buf = await this.getOrLoadBuffer(item);
    } catch (_) {
      if (token === this.playToken) {
        this.stopMeterLoop();
        this.emit({ playingId: null, progress: 0, level: 0, bins: null });
      }
      return;
    }

    if (token !== this.playToken) return;
    this._teardownCurrent();

    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0008, now);
    gain.gain.exponentialRampToValueAtTime(1.0, now + 0.014);
    source.connect(gain);
    gain.connect(this.masterGain);
    const clampedRatio = Math.max(0, Math.min(0.98, offsetRatio || 0));
    const offsetSec = buf.duration * clampedRatio;
    source.start(now, offsetSec);

    const active = { id: item.id, source, gain, startTime: now - offsetSec, duration: buf.duration };
    this.current = active;
    source.onended = () => {
      if (this.current === active) {
        this.current = null;
        this.stopMeterLoop();
        this.emit({ playingId: null, progress: 0, level: 0, bins: null });
        this.endListeners.forEach((fn) => fn(item.id));
      }
    };
    this.startMeterLoop();
    this.emit({ playingId: item.id, progress: clampedRatio, level: 0.25, bins: this.freqData });
  }

  startMeterLoop() {
    if (this.rafId) return;
    const tick = () => {
      if (!this.current || !this.ctx) { this.rafId = null; return; }
      const progress = Math.min(1, Math.max(0, (this.ctx.currentTime - this.current.startTime) / this.current.duration));
      this.analyser.getByteFrequencyData(this.freqData);
      let sum = 0;
      for (let i = 0; i < 24; i++) sum += this.freqData[i];
      const level = Math.min(1, (sum / (24 * 255)) * 1.8);
      this.emit({ playingId: this.current.id, progress, level, bins: this.freqData });
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stopMeterLoop() {
    if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(payload) { this.listeners.forEach((fn) => fn(payload)); }

  async exportWav(item, rate = 24000) {
    return encodeAudioBufferToWav(await this.getOrLoadBuffer(item), rate);
  }

  /** Returns cached .webm Blob (zero re-fetch in production) or 24kHz WAV Blob in mock mode */
  async getRawOrExportBlob(item) {
    const cachedRaw = this._lruGet(this.rawBlobLru, item.id);
    if (cachedRaw) return cachedRaw;
    if (this.datasetMode === 'production') {
      try { return await this.fetchAndCacheRawBlob(item); } catch (_) {}
    }
    return this.exportWav(item, 24000);
  }
}

export const audioEngine = new SingletonAudioEngine();
