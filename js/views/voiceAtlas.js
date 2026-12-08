import { audioEngine } from '../audio/audioEngine.js';

const GRID_X = 28;
const GRID_Y = 18;
const PAD = { left: 54, right: 24, top: 28, bottom: 42 };

export function createVoiceAtlas(store, callbacks) {
  const { state, getNeighbors } = store;
  const stage = document.getElementById('atlasStage');
  const canvas = document.getElementById('atlasCanvas');
  const tip = document.getElementById('atlasTip');
  const metaEl = document.getElementById('atlasMeta');
  const ctx = canvas?.getContext('2d');

  // Offscreen static backdrop canvas: caches axes + all 10,000 luminous dots -> 0.1ms GPU blit!
  const baseCanvas = document.createElement('canvas');
  const baseCtx = baseCanvas.getContext('2d');

  let width = 800, height = 500, dpr = 1;
  let stageRect = { left: 0, top: 0, width: 800, height: 500 };
  let buckets = new Array(GRID_X * GRID_Y);
  let hoveredId = -1;
  let rafId = null;
  let moveRafId = null;
  let pendingMouse = null;
  let baseDirty = true;
  let lastAudioLevel = 0;

  let animFocusX = 0, animFocusY = 0, hasFocusPos = false;
  let tipX = 0, tipY = 0, tipTargetX = 0, tipTargetY = 0, tipVisible = false;
  let lastTipId = -1;

  function rebuildBuckets() {
    for (let i = 0; i < buckets.length; i++) buckets[i] = [];
    const { columns } = state.dataset;
    const ids = state.filteredIds;
    const n = state.filteredCount;
    for (let k = 0; k < n; k++) {
      const id = ids[k];
      const bx = Math.min(GRID_X - 1, Math.max(0, Math.floor(columns.x[id] * GRID_X)));
      const by = Math.min(GRID_Y - 1, Math.max(0, Math.floor((1 - columns.y[id]) * GRID_Y)));
      buckets[by * GRID_X + bx].push(id);
    }
    baseDirty = true;
  }

  function resize() {
    if (!stage || !canvas) return;
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    stageRect = r;
    width = r.width;
    height = r.height;
    dpr = window.devicePixelRatio || 1;
    const pw = Math.round(width * dpr);
    const ph = Math.round(height * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
      baseCanvas.width = pw;
      baseCanvas.height = ph;
    }
    baseDirty = true;
    scheduleDraw();
  }

  function toScreen(nx, ny) {
    const plotW = Math.max(100, width - PAD.left - PAD.right);
    const plotH = Math.max(100, height - PAD.top - PAD.bottom);
    return [PAD.left + nx * plotW, PAD.top + (1 - ny) * plotH];
  }

  function pickNearest(clientX, clientY) {
    if (!canvas) return -1;
    const mx = clientX - stageRect.left;
    const my = clientY - stageRect.top;
    const plotW = Math.max(100, width - PAD.left - PAD.right);
    const plotH = Math.max(100, height - PAD.top - PAD.bottom);
    const nx = (mx - PAD.left) / plotW;
    const ny = 1 - (my - PAD.top) / plotH;
    if (nx < -0.04 || nx > 1.04 || ny < -0.04 || ny > 1.04) return -1;

    const cx = Math.min(GRID_X - 1, Math.max(0, Math.floor(nx * GRID_X)));
    const cy = Math.min(GRID_Y - 1, Math.max(0, Math.floor((1 - ny) * GRID_Y)));
    const { columns } = state.dataset;
    let bestId = -1;
    let bestD2 = 16 * 16;

    for (let dy = -1; dy <= 1; dy++) {
      const by = cy + dy;
      if (by < 0 || by >= GRID_Y) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const bx = cx + dx;
        if (bx < 0 || bx >= GRID_X) continue;
        const list = buckets[by * GRID_X + bx];
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const id = list[i];
          const sx = PAD.left + columns.x[id] * plotW;
          const sy = PAD.top + (1 - columns.y[id]) * plotH;
          const d2 = (sx - mx) * (sx - mx) + (sy - my) * (sy - my);
          if (d2 < bestD2) { bestD2 = d2; bestId = id; }
        }
      }
    }
    return bestId;
  }

  function renderBaseLayer() {
    if (!baseCtx) return;
    baseDirty = false;
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    const plotW = Math.max(100, width - PAD.left - PAD.right);
    const plotH = Math.max(100, height - PAD.top - PAD.bottom);

    baseCtx.save();
    baseCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    baseCtx.clearRect(0, 0, width, height);

    // Subtle engineering grid + axis ticks
    baseCtx.strokeStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(17,17,19,0.08)';
    baseCtx.lineWidth = 1;
    baseCtx.font = '10px "JetBrains Mono", monospace';
    baseCtx.fillStyle = dark ? 'rgba(255,255,255,0.48)' : 'rgba(17,17,19,0.48)';

    const f0Ticks = [80, 120, 160, 200, 240, 280, 320];
    baseCtx.beginPath();
    for (const hz of f0Ticks) {
      const t = (hz - 70) / (340 - 70);
      const x = PAD.left + t * plotW;
      baseCtx.moveTo(x, PAD.top); baseCtx.lineTo(x, PAD.top + plotH);
      baseCtx.fillText(`${hz}Hz`, x - 14, PAD.top + plotH + 16);
    }
    const dynTicks = [0, 25, 50, 75, 100];
    for (const d of dynTicks) {
      const y = PAD.top + (1 - d / 100) * plotH;
      baseCtx.moveTo(PAD.left, y); baseCtx.lineTo(PAD.left + plotW, y);
      baseCtx.fillText(`${d}`, 18, y + 3);
    }
    baseCtx.stroke();

    baseCtx.fillStyle = dark ? 'rgba(255,255,255,0.62)' : 'rgba(17,17,19,0.62)';
    baseCtx.fillText('基频 F0 (男声 ← → 女声)', PAD.left + plotW * 0.5 - 66, height - 10);
    baseCtx.fillText('表现力 DYN', 8, 16);

    const { columns } = state.dataset;
    const ids = state.filteredIds;
    const n = state.filteredCount;
    const starred = state.starSync.myStarred;

    // Batch 1: base points
    baseCtx.fillStyle = dark ? 'rgba(244,245,247,0.32)' : 'rgba(17,17,19,0.26)';
    for (let k = 0; k < n; k++) {
      const id = ids[k];
      if (columns.cr[id] >= 85 || starred.has(id)) continue;
      const x = PAD.left + columns.x[id] * plotW;
      const y = PAD.top + (1 - columns.y[id]) * plotH;
      baseCtx.fillRect(x - 1.4, y - 1.4, 2.8, 2.8);
    }
    // Batch 2: high clone-recommendation (cr >= 85) with subtle emerald glow
    baseCtx.fillStyle = 'rgba(16,185,129,0.16)';
    for (let k = 0; k < n; k++) {
      const id = ids[k];
      if (columns.cr[id] < 85 || starred.has(id)) continue;
      const x = PAD.left + columns.x[id] * plotW;
      const y = PAD.top + (1 - columns.y[id]) * plotH;
      baseCtx.fillRect(x - 4, y - 4, 8, 8);
    }
    baseCtx.fillStyle = '#10B981';
    for (let k = 0; k < n; k++) {
      const id = ids[k];
      if (columns.cr[id] < 85 || starred.has(id)) continue;
      const x = PAD.left + columns.x[id] * plotW;
      const y = PAD.top + (1 - columns.y[id]) * plotH;
      baseCtx.fillRect(x - 1.9, y - 1.9, 3.8, 3.8);
    }
    // Batch 3: starred points with luminous amber ring
    for (const id of starred) {
      if (id >= columns.x.length) continue;
      const x = PAD.left + columns.x[id] * plotW;
      const y = PAD.top + (1 - columns.y[id]) * plotH;
      baseCtx.fillStyle = 'rgba(245, 158, 11, 0.24)';
      baseCtx.beginPath(); baseCtx.arc(x, y, 7.5, 0, Math.PI * 2); baseCtx.fill();
      baseCtx.fillStyle = '#F59E0B';
      baseCtx.beginPath(); baseCtx.arc(x, y, 4.2, 0, Math.PI * 2); baseCtx.fill();
    }

    baseCtx.restore();
    if (metaEl) {
      metaEl.textContent = `${n.toLocaleString()} 条声线 · 筛选 ${state.lastFilterMs.toFixed(2)}ms · 绿点=高复刻分(≥85) · 悬停预热 Range`;
    }
  }

  function draw() {
    rafId = null;
    if (!ctx || state.viewMode !== 'atlas') return;

    if (baseDirty) renderBaseLayer();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(baseCanvas, 0, 0);

    const { columns } = state.dataset;
    const focusId = hoveredId >= 0 ? hoveredId : (state.playingId ?? -1);
    let keepAnimating = false;

    if (focusId >= 0 && focusId < columns.x.length) {
      const dark = document.documentElement.getAttribute('data-theme') === 'dark';
      const [tx, ty] = toScreen(columns.x[focusId], columns.y[focusId]);
      if (!hasFocusPos) {
        animFocusX = tx; animFocusY = ty; hasFocusPos = true;
      } else {
        animFocusX += (tx - animFocusX) * 0.34;
        animFocusY += (ty - animFocusY) * 0.34;
        if (Math.hypot(tx - animFocusX, ty - animFocusY) > 0.35) keepAnimating = true;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Luminous radial spotlight around active voice
      const spot = ctx.createRadialGradient(animFocusX, animFocusY, 4, animFocusX, animFocusY, 72);
      spot.addColorStop(0, 'rgba(255, 77, 0, 0.22)');
      spot.addColorStop(1, 'rgba(255, 77, 0, 0)');
      ctx.fillStyle = spot;
      ctx.beginPath();
      ctx.arc(animFocusX, animFocusY, 72, 0, Math.PI * 2);
      ctx.fill();

      // Top-16 Constellation energy rays
      const neighbors = getNeighbors(focusId);
      ctx.strokeStyle = 'rgba(255, 77, 0, 0.42)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let i = 0; i < neighbors.length; i++) {
        const nid = neighbors[i];
        const [nx, ny] = toScreen(columns.x[nid], columns.y[nid]);
        ctx.moveTo(animFocusX, animFocusY);
        ctx.lineTo(nx, ny);
      }
      ctx.stroke();

      ctx.fillStyle = '#FF4D00';
      for (let i = 0; i < neighbors.length; i++) {
        const nid = neighbors[i];
        const [nx, ny] = toScreen(columns.x[nid], columns.y[nid]);
        ctx.beginPath(); ctx.arc(nx, ny, 3.2, 0, Math.PI * 2); ctx.fill();
      }

      // Dual concentric radar pulse rings
      const pulse = state.playingId === focusId ? lastAudioLevel : 0.16;
      ctx.strokeStyle = `rgba(255, 77, 0, ${(0.28 + pulse * 0.45).toFixed(3)})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(animFocusX, animFocusY, 10 + pulse * 14, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = `rgba(255, 77, 0, ${(0.14 + pulse * 0.22).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(animFocusX, animFocusY, 18 + pulse * 24, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#FF4D00';
      ctx.beginPath(); ctx.arc(animFocusX, animFocusY, 6.2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = dark ? '#111113' : '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    } else {
      hasFocusPos = false;
    }

    if (tip && tipVisible) {
      tipX += (tipTargetX - tipX) * 0.36;
      tipY += (tipTargetY - tipY) * 0.36;
      tip.style.transform = `translate3d(${tipX.toFixed(1)}px, ${tipY.toFixed(1)}px, 0)`;
      if (Math.hypot(tipTargetX - tipX, tipTargetY - tipY) > 0.4) keepAnimating = true;
    }

    if (keepAnimating) scheduleDraw();
  }

  function scheduleDraw(invalidateBase = false) {
    if (invalidateBase) baseDirty = true;
    if (!rafId && state.viewMode === 'atlas') rafId = requestAnimationFrame(draw);
  }

  function syncAudio({ playingId, level }) {
    if (state.viewMode !== 'atlas') return;
    lastAudioLevel = playingId !== null ? level : 0;
    if (playingId !== null || hoveredId >= 0) scheduleDraw(false);
  }

  function render() {
    rebuildBuckets();
    resize();
  }

  function processMouseMove() {
    moveRafId = null;
    if (!pendingMouse || state.viewMode !== 'atlas') return;
    const { clientX, clientY } = pendingMouse;
    pendingMouse = null;
    const hit = pickNearest(clientX, clientY);
    if (hit !== hoveredId) {
      hoveredId = hit;
      scheduleDraw(false);
      if (hit >= 0) audioEngine.prefetch(state.dataset.items[hit]);
    }
    if (tip) {
      if (hit >= 0) {
        const it = state.dataset.items[hit];
        tipTargetX = Math.min(width - 238, Math.max(12, clientX - stageRect.left + 14));
        tipTargetY = Math.max(12, clientY - stageRect.top - 68);
        if (!tipVisible) {
          tipX = tipTargetX;
          tipY = tipTargetY;
          tipVisible = true;
          tip.classList.add('visible');
        }
        if (lastTipId !== hit) {
          lastTipId = hit;
          tip.innerHTML = `
            <div class="at-title">#${it.code} ${it.title}</div>
            <div class="at-meta">F0 ${it.f0}Hz · DYN ${it.dyn} · CR ${it.cr} · MOS ${it.mos}</div>
            <div class="at-bars">
              <span class="at-bar" title="表现力"><i style="width:${Math.min(100, it.dyn)}%"></i></span>
              <span class="at-bar cr" title="复刻分"><i style="width:${Math.min(100, it.cr)}%"></i></span>
            </div>
          `;
        }
        tip.style.transform = `translate3d(${tipX.toFixed(1)}px, ${tipY.toFixed(1)}px, 0)`;
        scheduleDraw(false);
      } else if (tipVisible) {
        tipVisible = false;
        lastTipId = -1;
        tip.classList.remove('visible');
      }
    }
  }

  canvas?.addEventListener('mousemove', (e) => {
    if (state.viewMode !== 'atlas') return;
    pendingMouse = { clientX: e.clientX, clientY: e.clientY };
    if (!moveRafId) moveRafId = requestAnimationFrame(processMouseMove);
  });

  canvas?.addEventListener('mouseleave', () => {
    pendingMouse = null;
    hoveredId = -1;
    tipVisible = false;
    lastTipId = -1;
    tip?.classList.remove('visible');
    scheduleDraw(false);
  });

  canvas?.addEventListener('click', (e) => {
    const hit = pickNearest(e.clientX, e.clientY);
    if (hit < 0) return;
    callbacks.onLockDetail(hit);
  });

  return { render, resize, scheduleDraw, syncAudio };
}
