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

  let width = 800, height = 500, dpr = 1;
  let buckets = new Array(GRID_X * GRID_Y);
  let hoveredId = -1;
  let rafId = null;
  let dirty = true;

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
  }

  function resize() {
    if (!stage || !canvas) return;
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    width = r.width;
    height = r.height;
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    dirty = true;
    scheduleDraw();
  }

  function toScreen(nx, ny) {
    const plotW = Math.max(100, width - PAD.left - PAD.right);
    const plotH = Math.max(100, height - PAD.top - PAD.bottom);
    return [PAD.left + nx * plotW, PAD.top + (1 - ny) * plotH];
  }

  function pickNearest(clientX, clientY) {
    if (!canvas) return -1;
    const r = canvas.getBoundingClientRect();
    const mx = clientX - r.left;
    const my = clientY - r.top;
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
          const [sx, sy] = toScreen(columns.x[id], columns.y[id]);
          const d2 = (sx - mx) * (sx - mx) + (sy - my) * (sy - my);
          if (d2 < bestD2) { bestD2 = d2; bestId = id; }
        }
      }
    }
    return bestId;
  }

  function draw() {
    rafId = null;
    if (!ctx || state.viewMode !== 'atlas') return;
    dirty = false;

    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    const plotW = Math.max(100, width - PAD.left - PAD.right);
    const plotH = Math.max(100, height - PAD.top - PAD.bottom);

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    // Subtle engineering grid + axis ticks
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(17,17,19,0.08)';
    ctx.lineWidth = 1;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.48)' : 'rgba(17,17,19,0.48)';

    const f0Ticks = [80, 120, 160, 200, 240, 280, 320];
    for (const hz of f0Ticks) {
      const t = (hz - 70) / (340 - 70);
      const x = PAD.left + t * plotW;
      ctx.beginPath(); ctx.moveTo(x, PAD.top); ctx.lineTo(x, PAD.top + plotH); ctx.stroke();
      ctx.fillText(`${hz}Hz`, x - 14, PAD.top + plotH + 16);
    }
    const dynTicks = [0, 25, 50, 75, 100];
    for (const d of dynTicks) {
      const y = PAD.top + (1 - d / 100) * plotH;
      ctx.beginPath(); ctx.moveTo(PAD.left, y); ctx.lineTo(PAD.left + plotW, y); ctx.stroke();
      ctx.fillText(`${d}`, 18, y + 3);
    }

    ctx.fillStyle = dark ? 'rgba(255,255,255,0.62)' : 'rgba(17,17,19,0.62)';
    ctx.fillText('基频 F0 (男声 ← → 女声)', PAD.left + plotW * 0.5 - 66, height - 10);
    ctx.fillText('表现力 DYN', 8, 16);

    // Draw filtered points directly from Float32Array columns (zero object allocation!)
    const { columns } = state.dataset;
    const ids = state.filteredIds;
    const n = state.filteredCount;
    const starred = state.starSync.myStarred;
    const baseFill = dark ? 'rgba(244,245,247,0.34)' : 'rgba(17,17,19,0.28)';
    const hiCrFill = 'rgba(16,185,129,0.72)';
    const starFill = '#F59E0B';

    // Batch 1: base points
    ctx.fillStyle = baseFill;
    for (let k = 0; k < n; k++) {
      const id = ids[k];
      if (columns.cr[id] >= 85 || starred.has(id)) continue;
      const x = PAD.left + columns.x[id] * plotW;
      const y = PAD.top + (1 - columns.y[id]) * plotH;
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    // Batch 2: high clone-recommendation (cr >= 85)
    ctx.fillStyle = hiCrFill;
    for (let k = 0; k < n; k++) {
      const id = ids[k];
      if (columns.cr[id] < 85 || starred.has(id)) continue;
      const x = PAD.left + columns.x[id] * plotW;
      const y = PAD.top + (1 - columns.y[id]) * plotH;
      ctx.fillRect(x - 2, y - 2, 4, 4);
    }
    // Batch 3: starred points
    ctx.fillStyle = starFill;
    for (const id of starred) {
      if (id >= columns.x.length) continue;
      const x = PAD.left + columns.x[id] * plotW;
      const y = PAD.top + (1 - columns.y[id]) * plotH;
      ctx.beginPath(); ctx.arc(x, y, 4.2, 0, Math.PI * 2); ctx.fill();
    }

    // Highlight active (hovered or playing) + O(1) Top-16 similar voice rays!
    const focusId = hoveredId >= 0 ? hoveredId : (state.playingId ?? -1);
    if (focusId >= 0 && focusId < columns.x.length) {
      const [fx, fy] = toScreen(columns.x[focusId], columns.y[focusId]);
      const neighbors = getNeighbors(focusId); // zero-copy Uint16Array.subarray!
      ctx.strokeStyle = 'rgba(255, 77, 0, 0.36)';
      ctx.lineWidth = 1;
      for (let i = 0; i < neighbors.length; i++) {
        const nid = neighbors[i];
        const [nx, ny] = toScreen(columns.x[nid], columns.y[nid]);
        ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(nx, ny); ctx.stroke();
        ctx.fillStyle = '#FF4D00';
        ctx.beginPath(); ctx.arc(nx, ny, 3, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#FF4D00';
      ctx.beginPath(); ctx.arc(fx, fy, 6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = dark ? '#111113' : '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    ctx.restore();
    if (metaEl) {
      metaEl.textContent = `${n.toLocaleString()} 条声线 · 筛选 ${state.lastFilterMs.toFixed(2)}ms · 绿点=高复刻分(≥85) · 悬停自动预热 Range`;
    }
  }

  function scheduleDraw() {
    dirty = true;
    if (!rafId && state.viewMode === 'atlas') rafId = requestAnimationFrame(draw);
  }

  function render() {
    rebuildBuckets();
    resize();
  }

  canvas?.addEventListener('mousemove', (e) => {
    if (state.viewMode !== 'atlas') return;
    const hit = pickNearest(e.clientX, e.clientY);
    if (hit !== hoveredId) {
      hoveredId = hit;
      scheduleDraw();
      if (hit >= 0) {
        const item = state.dataset.items[hit];
        audioEngine.prefetch(item); // Silent 0ms Range prefetch on hover!
      }
    }
    if (tip) {
      if (hit >= 0) {
        const it = state.dataset.items[hit];
        const r = stage.getBoundingClientRect();
        tip.style.display = 'block';
        tip.style.left = `${Math.min(width - 230, Math.max(12, e.clientX - r.left + 14))}px`;
        tip.style.top = `${Math.max(12, e.clientY - r.top - 54)}px`;
        tip.innerHTML = `<div class="at-title">#${it.code} ${it.title}</div><div class="at-meta">F0 ${it.f0}Hz · DYN ${it.dyn} · CR ${it.cr} · MOS ${it.mos}</div>`;
      } else {
        tip.style.display = 'none';
      }
    }
  });

  canvas?.addEventListener('mouseleave', () => {
    hoveredId = -1;
    if (tip) tip.style.display = 'none';
    scheduleDraw();
  });

  canvas?.addEventListener('click', (e) => {
    const hit = pickNearest(e.clientX, e.clientY);
    if (hit < 0) return;
    callbacks.onLockDetail(hit);
  });

  return { render, resize, scheduleDraw };
}
