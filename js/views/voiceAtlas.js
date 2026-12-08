import { audioEngine } from '../audio/audioEngine.js';
import { foley } from '../audio/foley.js';
import { showToast } from '../utils/dom.js';

const GRID_X = 32;
const GRID_Y = 20;
const PAD = { left: 52, right: 24, top: 28, bottom: 42 };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Semantic acoustic landmarks rendered at macro zoom (Apple Maps style)
const LANDMARKS = [
  { nx: 0.17, ny: 0.28, label: '低沉磁性 · 男声' },
  { nx: 0.22, ny: 0.76, label: '浑厚张力 · 戏剧' },
  { nx: 0.48, ny: 0.48, label: '自然叙事 · 中频' },
  { nx: 0.76, ny: 0.34, label: '柔和清透 · 女声' },
  { nx: 0.78, ny: 0.78, label: '清亮高表现 · 动漫/电台' }
];

export function createVoiceAtlas(store, callbacks) {
  const { state, getNeighbors } = store;
  const stage = document.getElementById('atlasStage');
  const canvas = document.getElementById('atlasCanvas');
  const tip = document.getElementById('atlasTip');
  const metaEl = document.getElementById('atlasMeta');
  const sonarBtn = document.getElementById('btnAtlasSonar');
  const zoomInBtn = document.getElementById('btnAtlasZoomIn');
  const zoomOutBtn = document.getElementById('btnAtlasZoomOut');
  const resetBtn = document.getElementById('btnAtlasReset');
  const ctx = canvas?.getContext('2d');

  const baseCanvas = document.createElement('canvas');
  const baseCtx = baseCanvas.getContext('2d');

  let width = 800, height = 500, dpr = 1;
  let stageRect = { left: 0, top: 0, width: 800, height: 500 };
  let buckets = new Array(GRID_X * GRID_Y);
  let densityGrid = new Uint16Array(GRID_X * GRID_Y);
  let maxDensity = 1;

  // Camera state (Apple Maps smooth zoom + inertial pan)
  let camZoom = 1, targetZoom = 1;
  let camX = 0, camY = 0, targetCamX = 0, targetCamY = 0;
  let panVx = 0, panVy = 0;
  let isPanning = false, panMoved = false;
  let panStartX = 0, panStartY = 0, panLastX = 0, panLastY = 0;

  let sonarEnabled = false;
  let sonarTimer = null;
  let lastSonarId = -1;

  let hoveredId = -1;
  let rafId = null;
  let moveRafId = null;
  let pendingMouse = null;
  let baseDirty = true;
  let lastAudioLevel = 0;

  let animFocusX = 0, animFocusY = 0, hasFocusPos = false;
  let tipX = 0, tipY = 0, tipTargetX = 0, tipTargetY = 0, tipVisible = false;
  let lastTipId = -1;

  function clampCamera(tx, ty, z) {
    const plotW = Math.max(100, width - PAD.left - PAD.right);
    const plotH = Math.max(100, height - PAD.top - PAD.bottom);
    const maxPanX = Math.max(0, (plotW * z - plotW) * 0.5 + 80);
    const maxPanY = Math.max(0, (plotH * z - plotH) * 0.5 + 60);
    return [clamp(tx, -maxPanX, maxPanX), clamp(ty, -maxPanY, maxPanY)];
  }

  function rebuildBuckets() {
    for (let i = 0; i < buckets.length; i++) buckets[i] = [];
    densityGrid.fill(0);
    maxDensity = 1;
    const { columns } = state.dataset;
    const ids = state.filteredIds;
    const n = state.filteredCount;
    for (let k = 0; k < n; k++) {
      const id = ids[k];
      const bx = Math.min(GRID_X - 1, Math.max(0, Math.floor(columns.x[id] * GRID_X)));
      const by = Math.min(GRID_Y - 1, Math.max(0, Math.floor((1 - columns.y[id]) * GRID_Y)));
      const idx = by * GRID_X + bx;
      buckets[idx].push(id);
      const d = ++densityGrid[idx];
      if (d > maxDensity) maxDensity = d;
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

  function toScreen(nx, ny, zoom = camZoom, cx = camX, cy = camY) {
    const plotW = Math.max(100, width - PAD.left - PAD.right);
    const plotH = Math.max(100, height - PAD.top - PAD.bottom);
    const midX = PAD.left + plotW * 0.5;
    const midY = PAD.top + plotH * 0.5;
    const rawX = PAD.left + nx * plotW;
    const rawY = PAD.top + (1 - ny) * plotH;
    return [midX + (rawX - midX) * zoom + cx, midY + (rawY - midY) * zoom + cy];
  }

  function screenToNorm(mx, my) {
    const plotW = Math.max(100, width - PAD.left - PAD.right);
    const plotH = Math.max(100, height - PAD.top - PAD.bottom);
    const midX = PAD.left + plotW * 0.5;
    const midY = PAD.top + plotH * 0.5;
    const rawX = (mx - midX - camX) / camZoom + midX;
    const rawY = (my - midY - camY) / camZoom + midY;
    return [(rawX - PAD.left) / plotW, 1 - (rawY - PAD.top) / plotH];
  }

  function pickNearest(clientX, clientY) {
    if (!canvas) return -1;
    const mx = clientX - stageRect.left;
    const my = clientY - stageRect.top;
    const [nx, ny] = screenToNorm(mx, my);
    if (nx < -0.05 || nx > 1.05 || ny < -0.05 || ny > 1.05) return -1;

    const cx = Math.min(GRID_X - 1, Math.max(0, Math.floor(nx * GRID_X)));
    const cy = Math.min(GRID_Y - 1, Math.max(0, Math.floor((1 - ny) * GRID_Y)));
    const { columns } = state.dataset;
    let bestId = -1;
    let bestD2 = 18 * 18;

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

  function renderBaseLayer() {
    if (!baseCtx) return;
    baseDirty = false;
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    const plotW = Math.max(100, width - PAD.left - PAD.right);
    const plotH = Math.max(100, height - PAD.top - PAD.bottom);

    baseCtx.save();
    baseCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    baseCtx.clearRect(0, 0, width, height);

    // 1. Soft KDE Acoustic Density Nebula (organic sonic cloud glow)
    const cellW = (plotW / GRID_X) * camZoom;
    const cellH = (plotH / GRID_Y) * camZoom;
    const nebulaR = Math.max(cellW, cellH) * 1.45;
    for (let by = 0; by < GRID_Y; by++) {
      for (let bx = 0; bx < GRID_X; bx++) {
        const d = densityGrid[by * GRID_X + bx];
        if (d < 3) continue;
        const ratio = Math.min(1, d / maxDensity);
        const nx = (bx + 0.5) / GRID_X;
        const ny = 1 - (by + 0.5) / GRID_Y;
        const [sx, sy] = toScreen(nx, ny);
        if (sx < -nebulaR || sx > width + nebulaR || sy < -nebulaR || sy > height + nebulaR) continue;
        // Warm amber on left (low F0) -> Cool sapphire/violet on right (high F0)
        const hue = nx < 0.35 ? 34 : (206 + nx * 42);
        const alpha = (dark ? 0.095 : 0.065) * ratio;
        const g = baseCtx.createRadialGradient(sx, sy, 0, sx, sy, nebulaR);
        g.addColorStop(0, `hsla(${hue.toFixed(0)}, 75%, 56%, ${alpha.toFixed(3)})`);
        g.addColorStop(1, `hsla(${hue.toFixed(0)}, 75%, 56%, 0)`);
        baseCtx.fillStyle = g;
        baseCtx.beginPath();
        baseCtx.arc(sx, sy, nebulaR, 0, Math.PI * 2);
        baseCtx.fill();
      }
    }

    // 2. Ultra-clean hairline axes
    baseCtx.strokeStyle = dark ? 'rgba(255,255,255,0.065)' : 'rgba(0,0,0,0.055)';
    baseCtx.lineWidth = 1;
    baseCtx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    baseCtx.fillStyle = dark ? 'rgba(255,255,255,0.42)' : 'rgba(29,29,31,0.42)';

    const f0Ticks = [80, 120, 160, 200, 240, 280, 320];
    baseCtx.beginPath();
    for (const hz of f0Ticks) {
      const t = (hz - 70) / (340 - 70);
      const [x] = toScreen(t, 0);
      if (x < PAD.left - 10 || x > width - PAD.right + 10) continue;
      baseCtx.moveTo(x, PAD.top); baseCtx.lineTo(x, PAD.top + plotH);
      baseCtx.fillText(`${hz}Hz`, x - 14, PAD.top + plotH + 17);
    }
    const dynTicks = [0, 25, 50, 75, 100];
    for (const d of dynTicks) {
      const [, y] = toScreen(0, d / 100);
      if (y < PAD.top - 10 || y > PAD.top + plotH + 10) continue;
      baseCtx.moveTo(PAD.left, y); baseCtx.lineTo(PAD.left + plotW, y);
      baseCtx.fillText(`${d}`, 20, y + 3);
    }
    baseCtx.stroke();

    baseCtx.fillStyle = dark ? 'rgba(255,255,255,0.52)' : 'rgba(29,29,31,0.48)';
    baseCtx.fillText('基频 F0（男声 ← → 女声）', PAD.left + plotW * 0.5 - 64, height - 10);
    baseCtx.fillText('表现力', 12, 17);

    // 3. Semantic Region Landmarks (macro zoom LOD)
    if (camZoom < 2.8) {
      const lmAlpha = clamp(1 - (camZoom - 1.4) / 1.4, 0, 1) * (dark ? 0.55 : 0.48);
      if (lmAlpha > 0.04) {
        baseCtx.font = '600 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        baseCtx.fillStyle = dark ? `rgba(255,255,255,${lmAlpha.toFixed(3)})` : `rgba(29,29,31,${lmAlpha.toFixed(3)})`;
        baseCtx.textAlign = 'center';
        for (const lm of LANDMARKS) {
          const [lx, ly] = toScreen(lm.nx, lm.ny);
          if (lx > PAD.left && lx < width - PAD.right && ly > PAD.top && ly < height - PAD.bottom) {
            baseCtx.fillText(lm.label, lx, ly);
          }
        }
        baseCtx.textAlign = 'left';
      }
    }

    const { columns, items } = state.dataset;
    const ids = state.filteredIds;
    const n = state.filteredCount;
    const starred = state.starSync.myStarred;
    const ptR = clamp(1.65 + (camZoom - 1) * 0.32, 1.65, 3.4);

    // Batch 1: base voice points
    baseCtx.fillStyle = dark ? 'rgba(255,255,255,0.24)' : 'rgba(29,29,31,0.19)';
    baseCtx.beginPath();
    for (let k = 0; k < n; k++) {
      const id = ids[k];
      if (columns.cr[id] >= 85 || starred.has(id)) continue;
      const [x, y] = toScreen(columns.x[id], columns.y[id]);
      if (x < -4 || x > width + 4 || y < -4 || y > height + 4) continue;
      baseCtx.moveTo(x + ptR, y);
      baseCtx.arc(x, y, ptR, 0, Math.PI * 2);
    }
    baseCtx.fill();

    // Batch 2: Studio high clone-score voices (cr >= 85)
    const hiR = ptR + 0.65;
    baseCtx.fillStyle = dark ? 'rgba(48, 209, 88, 0.80)' : 'rgba(40, 180, 77, 0.72)';
    baseCtx.beginPath();
    for (let k = 0; k < n; k++) {
      const id = ids[k];
      if (columns.cr[id] < 85 || starred.has(id)) continue;
      const [x, y] = toScreen(columns.x[id], columns.y[id]);
      if (x < -4 || x > width + 4 || y < -4 || y > height + 4) continue;
      baseCtx.moveTo(x + hiR, y);
      baseCtx.arc(x, y, hiR, 0, Math.PI * 2);
    }
    baseCtx.fill();

    // Micro-zoom LOD labels for high-value voices (when zoomed >= 2.6x)
    if (camZoom >= 2.6) {
      const labelAlpha = clamp((camZoom - 2.6) / 1.2, 0, 0.82);
      baseCtx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      baseCtx.fillStyle = dark ? `rgba(245,245,247,${labelAlpha.toFixed(3)})` : `rgba(29,29,31,${labelAlpha.toFixed(3)})`;
      let drawn = 0;
      for (let k = 0; k < n && drawn < 42; k++) {
        const id = ids[k];
        if (columns.cr[id] < 88 && !starred.has(id)) continue;
        const [x, y] = toScreen(columns.x[id], columns.y[id]);
        if (x < PAD.left + 10 || x > width - 80 || y < PAD.top + 10 || y > height - PAD.bottom - 10) continue;
        baseCtx.fillText(items[id].title, x + hiR + 4, y + 3.5);
        drawn++;
      }
    }

    // Batch 3: Champagne Gold starred points
    for (const id of starred) {
      if (id >= columns.x.length) continue;
      const [x, y] = toScreen(columns.x[id], columns.y[id]);
      if (x < -12 || x > width + 12 || y < -12 || y > height + 12) continue;
      baseCtx.fillStyle = dark ? 'rgba(255, 208, 86, 0.24)' : 'rgba(217, 138, 26, 0.22)';
      baseCtx.beginPath(); baseCtx.arc(x, y, 8, 0, Math.PI * 2); baseCtx.fill();
      baseCtx.fillStyle = dark ? '#FFD056' : '#D98A1A';
      baseCtx.beginPath(); baseCtx.arc(x, y, 4.2, 0, Math.PI * 2); baseCtx.fill();
    }

    baseCtx.restore();
    if (metaEl) {
      metaEl.textContent = `${n.toLocaleString()} 条声线 · ${camZoom.toFixed(1)}× · 滚轮缩放 / 拖拽漫游`;
    }
  }

  function draw() {
    rafId = null;
    if (!ctx || state.viewMode !== 'atlas') return;

    let keepAnimating = false;

    // Smooth camera spring interpolation + inertial pan decay
    if (!isPanning && (Math.abs(panVx) > 0.1 || Math.abs(panVy) > 0.1)) {
      targetCamX += panVx;
      targetCamY += panVy;
      panVx *= 0.88;
      panVy *= 0.88;
      [targetCamX, targetCamY] = clampCamera(targetCamX, targetCamY, targetZoom);
      keepAnimating = true;
    }

    const dz = targetZoom - camZoom;
    const dx = targetCamX - camX;
    const dy = targetCamY - camY;
    if (Math.abs(dz) > 0.002 || Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2) {
      camZoom += dz * 0.24;
      camX += dx * 0.24;
      camY += dy * 0.24;
      baseDirty = true;
      keepAnimating = true;
    }

    if (baseDirty) renderBaseLayer();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(baseCanvas, 0, 0);

    const { columns } = state.dataset;
    const focusId = hoveredId >= 0 ? hoveredId : (state.playingId ?? -1);

    if (focusId >= 0 && focusId < columns.x.length) {
      const dark = document.documentElement.getAttribute('data-theme') === 'dark';
      const accent = dark ? '#0A84FF' : '#007AFF';
      const [tx, ty] = toScreen(columns.x[focusId], columns.y[focusId]);
      if (!hasFocusPos) {
        animFocusX = tx; animFocusY = ty; hasFocusPos = true;
      } else {
        animFocusX += (tx - animFocusX) * 0.36;
        animFocusY += (ty - animFocusY) * 0.36;
        if (Math.hypot(tx - animFocusX, ty - animFocusY) > 0.35) keepAnimating = true;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const spot = ctx.createRadialGradient(animFocusX, animFocusY, 4, animFocusX, animFocusY, 72);
      spot.addColorStop(0, dark ? 'rgba(10, 132, 255, 0.26)' : 'rgba(0, 122, 255, 0.16)');
      spot.addColorStop(1, 'rgba(0, 122, 255, 0)');
      ctx.fillStyle = spot;
      ctx.beginPath();
      ctx.arc(animFocusX, animFocusY, 72, 0, Math.PI * 2);
      ctx.fill();

      const neighbors = getNeighbors(focusId);
      ctx.strokeStyle = dark ? 'rgba(10, 132, 255, 0.38)' : 'rgba(0, 122, 255, 0.30)';
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      for (let i = 0; i < neighbors.length; i++) {
        const nid = neighbors[i];
        const [nx, ny] = toScreen(columns.x[nid], columns.y[nid]);
        ctx.moveTo(animFocusX, animFocusY);
        ctx.lineTo(nx, ny);
      }
      ctx.stroke();

      ctx.fillStyle = accent;
      for (let i = 0; i < neighbors.length; i++) {
        const nid = neighbors[i];
        const [nx, ny] = toScreen(columns.x[nid], columns.y[nid]);
        ctx.beginPath(); ctx.arc(nx, ny, 3.2, 0, Math.PI * 2); ctx.fill();
      }

      const pulse = state.playingId === focusId ? lastAudioLevel : 0.14;
      ctx.strokeStyle = dark ? `rgba(10, 132, 255, ${(0.28 + pulse * 0.44).toFixed(3)})` : `rgba(0, 122, 255, ${(0.24 + pulse * 0.38).toFixed(3)})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(animFocusX, animFocusY, 10 + pulse * 14, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.arc(animFocusX, animFocusY, 6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = dark ? '#1C1C1E' : '#FFFFFF';
      ctx.lineWidth = 2.2;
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

  function zoomAt(factor, clientX, clientY) {
    const nextZoom = clamp(targetZoom * factor, 1, 8);
    if (Math.abs(nextZoom - targetZoom) < 0.001) return;
    const mx = (clientX ?? (stageRect.left + width * 0.5)) - stageRect.left;
    const my = (clientY ?? (stageRect.top + height * 0.5)) - stageRect.top;
    const plotW = Math.max(100, width - PAD.left - PAD.right);
    const plotH = Math.max(100, height - PAD.top - PAD.bottom);
    const midX = PAD.left + plotW * 0.5;
    const midY = PAD.top + plotH * 0.5;
    const ratio = nextZoom / targetZoom;
    targetCamX = (mx - midX) - ((mx - midX) - targetCamX) * ratio;
    targetCamY = (my - midY) - ((my - midY) - targetCamY) * ratio;
    targetZoom = nextZoom;
    [targetCamX, targetCamY] = clampCamera(targetCamX, targetCamY, targetZoom);
    scheduleDraw(false);
  }

  function resetCamera() {
    targetZoom = 1; targetCamX = 0; targetCamY = 0; panVx = 0; panVy = 0;
    scheduleDraw(false);
  }

  function triggerSonarAudition(hit) {
    if (hit < 0 || hit === lastSonarId) return;
    clearTimeout(sonarTimer);
    sonarTimer = setTimeout(() => {
      sonarTimer = null;
      if (state.viewMode !== 'atlas' || hit !== hoveredId) return;
      lastSonarId = hit;
      state.playSource = 'hover';
      audioEngine.play(state.dataset.items[hit]);
    }, 130);
  }

  function processMouseMove() {
    moveRafId = null;
    if (!pendingMouse || state.viewMode !== 'atlas' || isPanning) return;
    const { clientX, clientY, shiftKey } = pendingMouse;
    pendingMouse = null;
    const hit = pickNearest(clientX, clientY);
    if (hit !== hoveredId) {
      hoveredId = hit;
      scheduleDraw(false);
      if (hit >= 0) {
        audioEngine.prefetch(state.dataset.items[hit]);
        if (sonarEnabled || shiftKey) triggerSonarAudition(hit);
      }
    }
    if (tip) {
      if (hit >= 0) {
        const it = state.dataset.items[hit];
        tipTargetX = Math.min(width - 248, Math.max(12, clientX - stageRect.left + 16));
        tipTargetY = Math.max(12, clientY - stageRect.top - 76);
        if (!tipVisible) {
          tipX = tipTargetX;
          tipY = tipTargetY;
          tipVisible = true;
          tip.classList.add('visible');
        }
        if (lastTipId !== hit) {
          lastTipId = hit;
          tip.innerHTML = `
            <div class="at-title">${it.title}</div>
            <div class="at-sub">${it.sourceEntity} · ${it.voiceName} · ${it.emotion}</div>
            <div class="at-meta">F0 ${it.f0}Hz · 表现力 ${it.dyn} · 复刻 ${it.cr}</div>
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

  // Wheel Zoom (cursor-centered)
  canvas?.addEventListener('wheel', (e) => {
    if (state.viewMode !== 'atlas') return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    zoomAt(factor, e.clientX, e.clientY);
  }, { passive: false });

  // Inertial Pan
  canvas?.addEventListener('pointerdown', (e) => {
    if (state.viewMode !== 'atlas' || e.button !== 0) return;
    isPanning = true;
    panMoved = false;
    panStartX = panLastX = e.clientX;
    panStartY = panLastY = e.clientY;
    panVx = 0; panVy = 0;
    canvas.classList.add('is-panning');
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  });

  canvas?.addEventListener('pointermove', (e) => {
    if (state.viewMode !== 'atlas') return;
    if (isPanning) {
      const dx = e.clientX - panLastX;
      const dy = e.clientY - panLastY;
      panLastX = e.clientX;
      panLastY = e.clientY;
      if (Math.hypot(e.clientX - panStartX, e.clientY - panStartY) > 4) panMoved = true;
      if (panMoved) {
        targetCamX += dx;
        targetCamY += dy;
        [targetCamX, targetCamY] = clampCamera(targetCamX, targetCamY, targetZoom);
        camX = targetCamX;
        camY = targetCamY;
        panVx = dx * 0.75;
        panVy = dy * 0.75;
        baseDirty = true;
        scheduleDraw(false);
      }
      return;
    }
    pendingMouse = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
    if (!moveRafId) moveRafId = requestAnimationFrame(processMouseMove);
  });

  canvas?.addEventListener('pointerup', (e) => {
    if (!isPanning) return;
    isPanning = false;
    canvas.classList.remove('is-panning');
    if (!panMoved) {
      const hit = pickNearest(e.clientX, e.clientY);
      if (hit >= 0) {
        foley.detent();
        callbacks.onLockDetail(hit);
      }
    } else {
      scheduleDraw(false);
    }
  });

  canvas?.addEventListener('dblclick', () => {
    foley.detent();
    resetCamera();
  });

  canvas?.addEventListener('mouseleave', () => {
    pendingMouse = null;
    hoveredId = -1;
    tipVisible = false;
    lastTipId = -1;
    clearTimeout(sonarTimer);
    tip?.classList.remove('visible');
    scheduleDraw(false);
  });

  sonarBtn?.addEventListener('click', () => {
    foley.detent();
    sonarEnabled = !sonarEnabled;
    sonarBtn.classList.toggle('active', sonarEnabled);
    sonarBtn.setAttribute('aria-pressed', String(sonarEnabled));
    canvas?.classList.toggle('is-sonar', sonarEnabled);
    showToast(sonarEnabled ? '声学探针已开启：滑过星云即可连续试听' : '声学探针已关闭');
  });

  zoomInBtn?.addEventListener('click', () => { foley.detent(); zoomAt(1.45); });
  zoomOutBtn?.addEventListener('click', () => { foley.detent(); zoomAt(1 / 1.45); });
  resetBtn?.addEventListener('click', () => { foley.detent(); resetCamera(); });

  return { render, resize, scheduleDraw, syncAudio };
}
