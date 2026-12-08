import { audioEngine } from '../audio/audioEngine.js';
import { PLAY_SVG, STOP_SVG, STAR_OUTLINE_SVG, STAR_FILLED_SVG, showToast, prefersReducedMotion } from '../utils/dom.js';

export const GUTTER = 4;

export function createVirtualGrid(store, callbacks) {
  const { state } = store;
  const viewport = document.getElementById('viewport');
  const gridCanvas = document.getElementById('gridCanvas');
  const emptyState = document.getElementById('emptyState');

  const mountedNodes = new Map();
  const nodePool = [];
  const neededScratch = new Set();
  let cols = 4, tileW = 240, tileH = 64;
  let hoverTimer = null, hoverEl = null, hoverPreviewedId = null;

  function computeMetrics() {
    const w = Math.max(260, viewport.clientWidth - GUTTER * 2);
    if (w >= 1440) cols = 5;
    else if (w >= 1080) cols = 4;
    else if (w >= 768) cols = 3;
    else if (w >= 520) cols = 2;
    else cols = 1;

    tileW = Math.floor((w - GUTTER * (cols - 1)) / cols);
    tileH = 64;
    const totalRows = Math.ceil(state.filteredCount / cols);
    gridCanvas.style.height = `${totalRows * (tileH + GUTTER)}px`;
  }

  function acquireNode() {
    if (nodePool.length > 0) {
      const el = nodePool.pop();
      el.style.display = '';
      return el;
    }
    const el = document.createElement('div');
    el.className = 'tile';
    el.tabIndex = 0;
    el.innerHTML = `
      <button class="tile-play-btn" type="button" data-role="play">${PLAY_SVG}</button>
      <div class="tile-body" data-role="cluster" title="点击聚类查看相似音频">
        <div class="tile-head-row">
          <div class="tile-title"></div>
          <span class="tile-dur"></span>
        </div>
        <div class="tile-foot">
          <span class="tile-src"></span>
          <span class="tile-meta-right">
            <span class="tile-qc" title="DNSMOS >= 4.0"></span>
            <span class="tile-sfx-badge"></span>
          </span>
        </div>
        <div class="tile-spark"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
      </div>
      <button class="tile-star-btn" type="button" data-role="star" title="贴小星星">${STAR_OUTLINE_SVG}</button>
      <div class="tile-progress"></div>
    `;
    el._refs = {
      playBtn: el.querySelector('.tile-play-btn'),
      starBtn: el.querySelector('.tile-star-btn'),
      titleEl: el.querySelector('.tile-title'),
      durEl: el.querySelector('.tile-dur'),
      srcEl: el.querySelector('.tile-src'),
      qcEl: el.querySelector('.tile-qc'),
      sfxEl: el.querySelector('.tile-sfx-badge'),
      sparkBars: el.querySelectorAll('.tile-spark i'),
      progEl: el.querySelector('.tile-progress'),
      boundId: -1, boundDim: '',
      lastPlaying: false, lastStarred: false, lastStarCount: -1,
      lastW: -1, lastH: -1, lastTx: -1, lastTy: -1
    };
    gridCanvas.appendChild(el);
    return el;
  }

  function bindNode(el, item) {
    const r = el._refs;
    if (r.boundId !== item.id || r.boundDim !== state.dimension) {
      const sub = state.dimension === 'voice' ? item.voiceName : item.sourceEntity;
      el.dataset.id = String(item.id);
      r.titleEl.textContent = item.title;
      r.durEl.textContent = item.duration_str;
      r.srcEl.textContent = `${item.code} · ${sub}`;
      r.qcEl.style.display = item.dnsmos >= 4.0 ? 'inline-block' : 'none';
      r.sfxEl.textContent = item.suffix || '';
      r.sfxEl.style.display = item.suffix ? 'inline-block' : 'none';
      for (let b = 0; b < 12; b++) r.sparkBars[b].style.height = `${item.bars[b]}%`;
      r.boundId = item.id;
      r.boundDim = state.dimension;
    }
  }

  function syncNodeState(el, id) {
    const isPlaying = state.playingId === id;
    const isLocked = state.lockedAnchorId === id;
    const isStarred = state.starSync.myStarred.has(id);
    const sc = state.starSync.starCounts[id] || 0;
    el.classList.toggle('is-playing', isPlaying);
    el.classList.toggle('is-locked', isLocked);
    const r = el._refs;
    if (!r) return;
    if (r.lastPlaying !== isPlaying) {
      r.playBtn.innerHTML = isPlaying ? STOP_SVG : PLAY_SVG;
      r.lastPlaying = isPlaying;
    }
    if (r.lastStarred !== isStarred || r.lastStarCount !== sc) {
      r.starBtn.innerHTML = (isStarred ? STAR_FILLED_SVG : STAR_OUTLINE_SVG) + (sc > 0 ? `<span>${sc}</span>` : '');
      r.starBtn.classList.toggle('is-starred', isStarred);
      r.lastStarred = isStarred;
      r.lastStarCount = sc;
    }
    if (!isPlaying) r.progEl.style.transform = 'scaleX(0)';
  }

  function render(forceReset = false) {
    if (forceReset) {
      for (const node of mountedNodes.values()) {
        node.style.display = 'none';
        node._refs.boundId = -1;
        node._refs.lastTx = -1;
        node._refs.lastTy = -1;
        nodePool.push(node);
      }
      mountedNodes.clear();
    }
    if (state.filteredCount === 0) {
      gridCanvas.style.height = '0px';
      emptyState.style.display = 'block';
      return;
    }
    emptyState.style.display = 'none';

    const scrollTop = viewport.scrollTop;
    const viewH = viewport.clientHeight;
    const strideX = tileW + GUTTER;
    const strideY = tileH + GUTTER;
    const totalRows = Math.ceil(state.filteredCount / cols);
    // 4-row overscan prevents blank flashes during rapid trackpad/wheel flicks
    const startRow = Math.max(0, Math.floor(scrollTop / strideY) - 4);
    const endRow = Math.min(totalRows - 1, Math.ceil((scrollTop + viewH) / strideY) + 4);
    const startIndex = startRow * cols;
    const endIndex = Math.min(state.filteredCount - 1, (endRow + 1) * cols - 1);

    neededScratch.clear();
    for (let i = startIndex; i <= endIndex; i++) neededScratch.add(state.filteredIds[i]);

    for (const [id, node] of mountedNodes.entries()) {
      if (!neededScratch.has(id)) {
        node.style.display = 'none';
        nodePool.push(node);
        mountedNodes.delete(id);
      }
    }

    for (let i = startIndex; i <= endIndex; i++) {
      const id = state.filteredIds[i];
      let el = mountedNodes.get(id);
      if (!el) { el = acquireNode(); mountedNodes.set(id, el); }
      bindNode(el, state.dataset.items[id]);
      const r = el._refs;
      if (r.lastW !== tileW) { el.style.width = `${tileW}px`; r.lastW = tileW; }
      if (r.lastH !== tileH) { el.style.height = `${tileH}px`; r.lastH = tileH; }
      const tx = (i % cols) * strideX;
      const ty = Math.floor(i / cols) * strideY;
      if (r.lastTx !== tx || r.lastTy !== ty) {
        el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
        r.lastTx = tx;
        r.lastTy = ty;
      }
      syncNodeState(el, id);
    }
  }

  function cancelHoverPlay() {
    if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
    if (hoverEl) { hoverEl.classList.remove('is-dwelling'); hoverEl = null; }
  }

  function stopIfHoverPlaying() {
    if (state.playSource === 'hover') {
      state.playSource = null;
      audioEngine.stop();
    }
  }

  gridCanvas.addEventListener('mouseover', (e) => {
    if (state.viewMode !== 'grid' || state.mode === 'CLUSTERED') return;
    const tile = e.target.closest('.tile');
    if (!tile) return;
    const id = Number(tile.dataset.id);
    audioEngine.prefetch(state.dataset.items[id]);
    if (!state.hoverPlayEnabled) return;
    if (e.target.closest('[data-role="star"]')) { cancelHoverPlay(); stopIfHoverPlaying(); return; }
    if ((state.playSource === 'click' && state.playingId !== null) || state.playingId === id || hoverPreviewedId === id) return;
    if (hoverEl === tile && hoverTimer) return;
    cancelHoverPlay();
    hoverEl = tile;
    tile.classList.add('is-dwelling');
    hoverTimer = setTimeout(() => {
      hoverTimer = null;
      if (hoverEl) { hoverEl.classList.remove('is-dwelling'); hoverEl = null; }
      if (state.viewMode !== 'grid' || !state.hoverPlayEnabled || state.mode === 'CLUSTERED') return;
      if (state.playSource === 'click' && state.playingId !== null) return;
      hoverPreviewedId = id;
      state.playSource = 'hover';
      audioEngine.play(state.dataset.items[id]);
    }, 550);
  });

  gridCanvas.addEventListener('mouseout', (e) => {
    const from = e.target.closest('.tile');
    if (!from) return;
    const to = e.relatedTarget?.closest?.('.tile');
    if (from !== to) { cancelHoverPlay(); stopIfHoverPlaying(); hoverPreviewedId = null; }
  });

  gridCanvas.addEventListener('click', (e) => {
    cancelHoverPlay();
    const tile = e.target.closest('.tile');
    if (!tile) return;
    const id = Number(tile.dataset.id);
    const item = state.dataset.items[id];

    if (e.target.closest('[data-role="play"]')) {
      e.stopPropagation();
      if (state.playingId === id && state.playSource === 'click') { state.playSource = null; audioEngine.stop(); }
      else { state.playSource = 'click'; audioEngine.play(item); }
      return;
    }
    if (e.target.closest('[data-role="star"]')) {
      e.stopPropagation();
      const starred = state.starSync.toggle(item);
      showToast(starred ? `★ 已贴小星星：${item.code}` : `☆ 已取消星标：${item.code}`);
      return;
    }

    stopIfHoverPlaying();
    if (state.mode === 'LOCKED_DETAIL' || window.innerWidth < 1080) callbacks.onLockDetail(id);
    else callbacks.onOpenCluster(id, tile.getBoundingClientRect());
  });

  let scrollRaf = null;
  viewport.addEventListener('scroll', () => {
    cancelHoverPlay();
    stopIfHoverPlaying();
    hoverPreviewedId = null;
    if (state.mode === 'CLUSTERED') callbacks.onDismissCluster(true);
    if (!scrollRaf) scrollRaf = requestAnimationFrame(() => { scrollRaf = null; render(false); });
  }, { passive: true });

  gridCanvas.addEventListener('keydown', (e) => {
    const tile = e.target.closest('.tile');
    if (!tile) return;
    const id = Number(tile.dataset.id);
    const item = state.dataset.items[id];
    if (e.key === ' ') {
      e.preventDefault();
      if (state.playingId === id && state.playSource === 'click') { state.playSource = null; audioEngine.stop(); }
      else { state.playSource = 'click'; audioEngine.play(item); }
      return;
    }
    if (e.key === 's' || e.key === 'S') {
      e.preventDefault();
      const st = state.starSync.toggle(item);
      showToast(st ? `★ 已贴小星星：${item.code}` : `☆ 已取消星标：${item.code}`);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (state.mode === 'LOCKED_DETAIL' || window.innerWidth < 1080) callbacks.onLockDetail(id);
      else callbacks.onOpenCluster(id, tile.getBoundingClientRect());
      return;
    }
    const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? cols : e.key === 'ArrowUp' ? -cols : 0;
    if (delta !== 0) {
      e.preventDefault();
      let curIdx = -1;
      for (let i = 0; i < state.filteredCount; i++) { if (state.filteredIds[i] === id) { curIdx = i; break; } }
      if (curIdx === -1) return;
      const nextIdx = Math.max(0, Math.min(state.filteredCount - 1, curIdx + delta));
      const nextId = state.filteredIds[nextIdx];
      const targetY = Math.floor(nextIdx / cols) * (tileH + GUTTER);
      if (targetY < viewport.scrollTop || targetY + tileH > viewport.scrollTop + viewport.clientHeight) {
        viewport.scrollTop = Math.max(0, targetY - viewport.clientHeight * 0.35);
        render(false);
      }
      mountedNodes.get(nextId)?.focus();
    }
  });

  function scrollToAndHighlight(targetId) {
    let idx = -1;
    for (let i = 0; i < state.filteredCount; i++) {
      if (state.filteredIds[i] === targetId) { idx = i; break; }
    }
    if (idx === -1) return;
    computeMetrics();
    const row = Math.floor(idx / cols);
    const targetTop = Math.max(0, row * (tileH + GUTTER) - viewport.clientHeight * 0.32);
    viewport.scrollTo({ top: targetTop, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    render(false);
    const el = mountedNodes.get(targetId);
    if (el) {
      el.classList.remove('is-jump-pulse');
      requestAnimationFrame(() => el.classList.add('is-jump-pulse'));
    }
  }

  return {
    computeMetrics,
    scrollToAndHighlight,
    render,
    cancelHoverPlay,
    stopIfHoverPlaying,
    getTileEl: (id) => mountedNodes.get(id),
    syncId: (id) => { const el = mountedNodes.get(id); if (el) syncNodeState(el, id); },
    updateProgress: (id, ratio) => {
      const el = mountedNodes.get(id);
      if (el?._refs) el._refs.progEl.style.transform = `scaleX(${Math.max(0, Math.min(1, ratio)).toFixed(4)})`;
    },
    getGeometry: () => ({ tileW, tileH })
  };
}
