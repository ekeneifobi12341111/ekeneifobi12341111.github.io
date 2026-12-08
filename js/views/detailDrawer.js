import { audioEngine } from '../audio/audioEngine.js';
import { copyTextSafe, triggerBlobDownload, showToast } from '../utils/dom.js';
import { createVelocityTracker } from '../utils/spring.js';

function fillPill(ctx, x, y, w, h) {
  const r = Math.min(w * 0.5, h * 0.5);
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  } else {
    ctx.fillRect(x, y, w, h);
  }
}

export function createDetailDrawer(store, callbacks) {
  const { state, getNeighbors } = store;
  const drawer = document.getElementById('detailDrawer');
  const backdrop = document.getElementById('drawerBackdrop');
  const sheetHandle = document.getElementById('drawerSheetHandle');
  const headInfo = drawer?.querySelector('.drawer-head-info');
  const viewport = document.getElementById('viewport');
  const deckStage = document.getElementById('deckStage');
  const atlasStage = document.getElementById('atlasStage');
  const kicker = document.getElementById('drawerKicker');
  const titleEl = document.getElementById('drawerTitle');
  const metaEl = document.getElementById('drawerMeta');
  const nowPlayingEl = document.getElementById('drawerNowPlaying');
  const listEl = document.getElementById('drawerList');
  const waveWrap = document.getElementById('drawerWaveWrap');
  const scrubTip = document.getElementById('drawerScrubTip');
  const canvas = document.getElementById('kineticCanvas');
  const ctx = canvas.getContext('2d');

  let stageItem = null;
  let hoverRatio = null;
  let lastProg = 0;
  let scrubbing = false;
  let lastPlayingId = -999;
  let currentIsSheet = false;
  let canvasDim = { w: 0, h: 0, dpr: 1, rect: null };
  const rowRefs = new Map();

  function measureCanvas() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return canvasDim;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvasDim = { w, h, dpr, rect };
    return canvasDim;
  }

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      measureCanvas();
      if (state.mode === 'LOCKED_DETAIL') drawStage(lastProg);
    }).observe(canvas);
  }

  function drawStage(progress = lastProg) {
    if (!canvasDim.w || !canvasDim.h) measureCanvas();
    const { w, h, dpr } = canvasDim;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);

    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    const unplayedColor = dark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(29, 29, 31, 0.16)';
    const playedColor = dark ? '#0A84FF' : '#007AFF';

    const bars = 48;
    const bw = w / bars;
    const barW = Math.max(2 * dpr, bw * 0.52);
    const padX = (bw - barW) * 0.5;
    const activeBars = progress > 0 ? Math.floor(progress * bars) : -1;
    const srcBars = stageItem ? stageItem.bars : [35, 50, 70, 45, 65, 80, 55, 40, 60, 50, 75, 45];
    const srcLen = srcBars.length;

    ctx.fillStyle = unplayedColor;
    for (let i = activeBars + 1; i < bars; i++) {
      const env = srcBars[i % srcLen] / 100;
      const bh = Math.max(5 * dpr, env * h * 0.72);
      fillPill(ctx, i * bw + padX, (h - bh) * 0.5, barW, bh);
    }
    if (activeBars >= 0) {
      ctx.fillStyle = playedColor;
      const maxI = Math.min(bars - 1, activeBars);
      for (let i = 0; i <= maxI; i++) {
        const env = srcBars[i % srcLen] / 100;
        const bh = Math.max(5 * dpr, env * h * 0.72);
        fillPill(ctx, i * bw + padX, (h - bh) * 0.5, barW, bh);
      }
    }

    if (progress > 0) {
      ctx.fillStyle = playedColor;
      fillPill(ctx, w * progress, 4 * dpr, 2 * dpr, h - 8 * dpr);
    }
    if (hoverRatio !== null) {
      ctx.fillStyle = dark ? 'rgba(255, 255, 255, 0.45)' : 'rgba(29, 29, 31, 0.35)';
      ctx.fillRect(w * hoverRatio, 0, 1 * dpr, h);
    }
  }

  function updateHoverTip(clientX) {
    if (!stageItem) return 0;
    const r = canvasDim.rect || canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(0.98, (clientX - r.left) / Math.max(1, r.width)));
    hoverRatio = ratio;
    const sec = ((stageItem.duration_ms / 1000) * ratio).toFixed(1);
    if (scrubTip) {
      scrubTip.textContent = `${sec.padStart(4, '0')}s / ${stageItem.duration_str}`;
      scrubTip.style.left = `${(ratio * 100).toFixed(1)}%`;
    }
    drawStage(scrubbing ? ratio : lastProg);
    return ratio;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!stageItem) return;
    scrubbing = true;
    measureCanvas();
    waveWrap?.classList.add('is-hovering');
    updateHoverTip(e.clientX);
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!stageItem) return;
    waveWrap?.classList.add('is-hovering');
    updateHoverTip(e.clientX);
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!scrubbing || !stageItem) return;
    scrubbing = false;
    const ratio = updateHoverTip(e.clientX);
    lastProg = ratio;
    state.playSource = 'click';
    audioEngine.play(stageItem, ratio);
  });
  canvas.addEventListener('pointerleave', () => {
    if (scrubbing) return;
    hoverRatio = null;
    waveWrap?.classList.remove('is-hovering');
    drawStage(lastProg);
  });

  // Drag-down-to-dismiss gesture for Bottom Sheet mode (aligned with swipe-up spatial model)
  {
    const sheetVel = createVelocityTracker(75);
    let draggingSheet = false;
    let startY = 0;
    let sheetDy = 0;

    const onSheetDown = (e) => {
      if (!currentIsSheet || !drawer.classList.contains('open')) return;
      if (e.target.closest('button')) return;
      draggingSheet = true;
      startY = e.clientY;
      sheetDy = 0;
      sheetVel.reset(e.clientX, e.clientY, performance.now());
      drawer.style.transition = 'none';
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
    };
    const onSheetMove = (e) => {
      if (!draggingSheet) return;
      const raw = e.clientY - startY;
      sheetDy = raw > 0 ? raw : raw * 0.18;
      sheetVel.add(e.clientX, e.clientY, performance.now());
      drawer.style.transform = `translate3d(-50%, ${sheetDy.toFixed(1)}px, 0)`;
    };
    const onSheetUp = () => {
      if (!draggingSheet) return;
      draggingSheet = false;
      const { vy } = sheetVel.get();
      drawer.style.transition = '';
      drawer.style.transform = '';
      if (sheetDy > 90 || (sheetDy > 30 && vy > 0.5)) {
        close();
      }
    };

    [sheetHandle, headInfo].forEach((el) => {
      if (!el) return;
      el.addEventListener('pointerdown', onSheetDown);
      el.addEventListener('pointermove', onSheetMove);
      el.addEventListener('pointerup', onSheetUp);
      el.addEventListener('pointercancel', onSheetUp);
    });
  }

  backdrop?.addEventListener('click', () => close());

  function renderContent(anchorId) {
    const anchor = state.dataset.items[anchorId];
    stageItem = anchor;
    lastPlayingId = -999;
    kicker.textContent = state.dimension === 'topic' ? `题材 · ${anchor.topicName}`
      : state.dimension === 'voice' ? `声线 · ${anchor.voiceName}`
      : `来源 · ${anchor.sourceEntity}`;
    titleEl.textContent = `${anchor.code}  ${anchor.title}`;
    metaEl.innerHTML = `<span>${anchor.sourceEntity}</span><span>F0 ${anchor.f0}Hz · 表现力 ${anchor.dyn}</span><span>复刻分 ${anchor.cr}</span><span>MOS ${anchor.dnsmos}</span>`;

    const ids = [anchorId, ...getNeighbors(anchorId)];
    listEl.innerHTML = '';
    rowRefs.clear();
    const frag = document.createDocumentFragment();
    ids.forEach((id, idx) => {
      const item = state.dataset.items[id];
      const isPlaying = state.playingId === id;
      const isStarred = state.starSync.myStarred.has(id);
      const sc = state.starSync.starCounts[id] || 0;
      const row = document.createElement('div');
      row.className = 'd-item' + (idx === 0 ? ' is-anchor-row' : '') + (isPlaying ? ' is-playing-row' : '');
      row.dataset.id = String(id);
      row.innerHTML = `
        <div class="d-item-top">
          <div class="d-item-name" data-action="play">${item.title}</div>
          <div class="d-item-id">${item.code} · ${item.duration_str}</div>
        </div>
        <div class="d-item-meta"><span>${item.sourceEntity}</span><span>${item.voiceName}</span><span>MOS ${item.dnsmos}</span><span>${item.platform} ${item.year}</span></div>
        <div class="d-prompt">${item.prompt_text}</div>
        <div class="d-actions">
          <div class="d-actions-primary">
            <button class="d-btn" type="button" data-action="play">${isPlaying ? '■ 停止' : '▶ 试听'}</button>
            <button class="d-btn ${isStarred ? 'is-starred' : ''}" type="button" data-action="star">${isStarred ? `★ ${sc}` : '☆ 贴星'}</button>
            <button class="d-btn" type="button" data-action="copy">复制</button>
          </div>
          <div class="d-actions-tools">
            <button class="d-btn tool" type="button" data-action="wav" title="导出 24kHz 单声道 WAV">WAV</button>
            <button class="d-btn tool" type="button" data-action="swipeFrom" title="从本条切入划卡流">划卡</button>
            ${idx !== 0 ? '<button class="d-btn tool" type="button" data-action="focus" title="以此条展开相似16条">展开</button>' : ''}
          </div>
        </div>
        <div class="tile-progress"></div>
      `;
      rowRefs.set(id, {
        row,
        playBtn: row.querySelector('button[data-action="play"]'),
        starBtn: row.querySelector('button[data-action="star"]'),
        progEl: row.querySelector('.tile-progress')
      });
      frag.appendChild(row);
    });
    listEl.appendChild(frag);
    requestAnimationFrame(() => { measureCanvas(); drawStage(0); });
  }

  function open(anchorId) {
    state.lockedAnchorId = anchorId;
    state.mode = 'LOCKED_DETAIL';
    currentIsSheet = state.viewMode === 'swipe' || window.innerWidth <= 900;
    drawer.classList.toggle('is-sheet', currentIsSheet);
    drawer.style.transform = '';
    drawer.classList.add('open');
    backdrop?.classList.toggle('open', currentIsSheet);

    if (currentIsSheet) {
      viewport.classList.remove('drawer-open');
      deckStage?.classList.add('sheet-open');
      deckStage?.classList.remove('drawer-open');
      atlasStage?.classList.remove('drawer-open');
    } else {
      viewport.classList.add('drawer-open');
      deckStage?.classList.remove('sheet-open', 'drawer-open');
      atlasStage?.classList.add('drawer-open');
    }

    callbacks.onDrawerToggle?.(true, currentIsSheet);
    renderContent(anchorId);
    state.playSource = 'click';
    audioEngine.play(state.dataset.items[anchorId]);
  }

  function close() {
    state.lockedAnchorId = null;
    drawer.classList.remove('open');
    drawer.style.transform = '';
    backdrop?.classList.remove('open');
    viewport.classList.remove('drawer-open');
    deckStage?.classList.remove('drawer-open', 'sheet-open');
    atlasStage?.classList.remove('drawer-open');
    callbacks.onDrawerToggle?.(false, currentIsSheet);
    if (state.mode === 'LOCKED_DETAIL') state.mode = 'IDLE';
  }

  listEl.addEventListener('click', async (e) => {
    const row = e.target.closest('.d-item');
    if (!row) return;
    const id = Number(row.dataset.id);
    const item = state.dataset.items[id];
    const btn = e.target.closest('[data-action]');
    if (!btn) {
      if (window.getSelection?.().toString()) return;
      if (state.playingId === id) { state.playSource = null; audioEngine.stop(); }
      else { stageItem = item; state.playSource = 'click'; audioEngine.play(item); }
      return;
    }
    const act = btn.dataset.action;
    if (act === 'play') {
      if (state.playingId === id) { state.playSource = null; audioEngine.stop(); }
      else { stageItem = item; state.playSource = 'click'; audioEngine.play(item); }
    } else if (act === 'star') {
      const st = state.starSync.toggle(item);
      showToast(st ? `★ 已贴小星星：${item.code}` : `☆ 已取消星标：${item.code}`);
    } else if (act === 'copy') {
      await copyTextSafe(item.prompt_text);
      showToast(`已复制 ${item.code} 台词`);
    } else if (act === 'wav') {
      btn.textContent = '...';
      try {
        triggerBlobDownload(await audioEngine.exportWav(item, 24000), `${item.code}_24k_mono.wav`);
        showToast(`已导出 24kHz 单声道 WAV`);
      } finally { btn.textContent = 'WAV'; }
    } else if (act === 'swipeFrom') {
      callbacks.onSwipeFrom(id);
    } else if (act === 'focus') {
      callbacks.onLockDetail(id);
    }
  });

  function syncAudio({ playingId, progress }) {
    if (state.mode !== 'LOCKED_DETAIL') return;
    const p = playingId !== null ? Math.max(0, Math.min(1, progress)) : 0;
    lastProg = p;

    if (lastPlayingId !== playingId) {
      const prevRef = rowRefs.get(lastPlayingId);
      if (prevRef) {
        prevRef.row.classList.remove('is-playing-row');
        if (prevRef.playBtn) prevRef.playBtn.textContent = '▶ 试听';
        if (prevRef.progEl) prevRef.progEl.style.transform = 'scaleX(0)';
      }
      const nextRef = rowRefs.get(playingId);
      if (nextRef) {
        nextRef.row.classList.add('is-playing-row');
        if (nextRef.playBtn) nextRef.playBtn.textContent = '■ 停止';
      }
      lastPlayingId = playingId;

      if (nowPlayingEl) {
        if (playingId !== null && playingId !== state.lockedAnchorId) {
          const pItem = state.dataset.items[playingId];
          stageItem = pItem;
          nowPlayingEl.style.display = 'block';
          nowPlayingEl.textContent = `正在试听：#${pItem.code} ${pItem.title}`;
        } else {
          if (state.lockedAnchorId !== null) stageItem = state.dataset.items[state.lockedAnchorId];
          nowPlayingEl.style.display = 'none';
        }
      }
    }

    const activeRef = rowRefs.get(playingId);
    if (activeRef?.progEl) {
      activeRef.progEl.style.transform = `scaleX(${p.toFixed(4)})`;
    }
    if (!scrubbing) drawStage(p);
  }

  function syncStar(id) {
    if (state.mode !== 'LOCKED_DETAIL') return;
    const btn = rowRefs.get(id)?.starBtn;
    if (!btn) return;
    const st = state.starSync.myStarred.has(id);
    const sc = state.starSync.starCounts[id] || 0;
    btn.classList.toggle('is-starred', st);
    btn.textContent = st ? `★ ${sc}` : '☆ 贴星';
  }

  return { open, close, renderContent, syncAudio, syncStar, drawStage };
}
