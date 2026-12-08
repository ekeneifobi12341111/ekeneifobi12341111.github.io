import { audioEngine } from '../audio/audioEngine.js';
import { copyTextSafe, triggerBlobDownload, showToast } from '../utils/dom.js';

export function createDetailDrawer(store, callbacks) {
  const { state, getNeighbors } = store;
  const drawer = document.getElementById('detailDrawer');
  const viewport = document.getElementById('viewport');
  const deckStage = document.getElementById('deckStage');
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

  function drawStage(progress = lastProg) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    ctx.clearRect(0, 0, w, h);

    // Static high-contrast amplitude envelope bars
    const bars = 36;
    const bw = w / bars;
    const activeBars = Math.floor(progress * bars);
    for (let i = 0; i < bars; i++) {
      const env = stageItem ? stageItem.bars[i % stageItem.bars.length] / 100 : 0.25;
      const bh = Math.max(5 * dpr, env * h * 0.72);
      ctx.fillStyle = i <= activeBars
        ? (dark ? '#0A0A0A' : '#FFFFFF')
        : (dark ? 'rgba(10,10,10,0.28)' : 'rgba(255,255,255,0.26)');
      ctx.fillRect(i * bw + 1.5 * dpr, (h - bh) / 2, Math.max(1.5, bw - 3 * dpr), bh);
    }

    // Playhead cursor line
    if (progress > 0) {
      ctx.fillStyle = dark ? '#0A0A0A' : '#FFFFFF';
      ctx.fillRect(w * progress, 0, 1.5 * dpr, h);
    }
    // Hover vertical time cursor line
    if (hoverRatio !== null) {
      ctx.fillStyle = dark ? 'rgba(10,10,10,0.5)' : 'rgba(255,255,255,0.55)';
      ctx.fillRect(w * hoverRatio, 0, 1 * dpr, h);
    }
  }

  function updateHoverTip(clientX) {
    if (!stageItem) return 0;
    const r = canvas.getBoundingClientRect();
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

  function renderContent(anchorId) {
    const anchor = state.dataset.items[anchorId];
    stageItem = anchor;
    kicker.textContent = state.dimension === 'topic' ? `题材 / ${anchor.topicName}`
      : state.dimension === 'voice' ? `声线 / ${anchor.voiceName}`
      : `博主与来源 / ${anchor.sourceEntity}`;
    titleEl.textContent = `${anchor.code}  ${anchor.title}`;
    metaEl.innerHTML = `<span>${anchor.sourceEntity}</span><span>${anchor.sourceCategory} · ${anchor.ipMode}</span><span>DNSMOS ${anchor.dnsmos}</span><span>${anchor.platform} ${anchor.year}</span>`;

    const ids = [anchorId, ...getNeighbors(anchorId)];
    listEl.innerHTML = '';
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
        <div class="d-item-meta"><span>${item.sourceEntity}</span><span>${item.voiceName}</span><span>DNSMOS ${item.dnsmos}</span><span>${item.platform} ${item.year}</span></div>
        <div class="d-prompt">${item.prompt_text}</div>
        <div class="d-actions">
          <button class="d-btn" type="button" data-action="play">${isPlaying ? '[ 停止 ]' : '[ 试听 ]'}</button>
          <button class="d-btn" type="button" data-action="star">${isStarred ? `[ ★ ${sc} ]` : '[ ☆ 贴星 ]'}</button>
          <button class="d-btn" type="button" data-action="copy">[ 复制台词 ]</button>
          <button class="d-btn" type="button" data-action="wav">[ 24k WAV ]</button>
          <button class="d-btn" type="button" data-action="swipeFrom">[ 从此划卡 ]</button>
          ${idx !== 0 ? '<button class="d-btn" type="button" data-action="focus">[ 展开 ]</button>' : ''}
        </div>
        <div class="tile-progress"></div>
      `;
      frag.appendChild(row);
    });
    listEl.appendChild(frag);
    requestAnimationFrame(() => drawStage(0));
  }

  function open(anchorId) {
    state.lockedAnchorId = anchorId;
    state.mode = 'LOCKED_DETAIL';
    drawer.classList.add('open');
    viewport.classList.add('drawer-open');
    deckStage?.classList.add('drawer-open');
    renderContent(anchorId);
    state.playSource = 'click';
    audioEngine.play(state.dataset.items[anchorId]);
  }

  function close() {
    state.lockedAnchorId = null;
    drawer.classList.remove('open');
    viewport.classList.remove('drawer-open');
    deckStage?.classList.remove('drawer-open');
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
      showToast(`已复制 ${item.code} prompt_text`);
    } else if (act === 'wav') {
      btn.textContent = '[ 编码中 ]';
      try {
        triggerBlobDownload(await audioEngine.exportWav(item, 24000), `${item.code}_24k_mono.wav`);
        showToast(`已导出 24kHz 单声道 WAV`);
      } finally { btn.textContent = '[ 24k WAV ]'; }
    } else if (act === 'swipeFrom') {
      callbacks.onSwipeFrom(id);
    } else if (act === 'focus') {
      callbacks.onLockDetail(id);
    }
  });

  function syncAudio({ playingId, progress }) {
    if (state.mode !== 'LOCKED_DETAIL') return;
    lastProg = playingId !== null ? progress : 0;
    listEl.querySelectorAll('.d-item').forEach((row) => {
      const active = Number(row.dataset.id) === playingId;
      row.classList.toggle('is-playing-row', active);
      const pBtn = row.querySelector('button[data-action="play"]');
      if (pBtn) pBtn.textContent = active ? '[ 停止 ]' : '[ 试听 ]';
      const bar = row.querySelector('.tile-progress');
      if (bar) bar.style.width = active ? `${(progress * 100).toFixed(1)}%` : '0%';
    });
    if (nowPlayingEl) {
      if (playingId !== null && playingId !== state.lockedAnchorId) {
        const pItem = state.dataset.items[playingId];
        stageItem = pItem;
        nowPlayingEl.style.display = 'block';
        nowPlayingEl.textContent = `▶ 正在试听：#${pItem.code} ${pItem.title}`;
      } else {
        if (state.lockedAnchorId !== null) stageItem = state.dataset.items[state.lockedAnchorId];
        nowPlayingEl.style.display = 'none';
      }
    }
    if (!scrubbing) drawStage(lastProg);
  }

  function syncStar(id) {
    if (state.mode !== 'LOCKED_DETAIL') return;
    const btn = listEl.querySelector(`.d-item[data-id="${id}"] button[data-action="star"]`);
    if (!btn) return;
    const st = state.starSync.myStarred.has(id);
    const sc = state.starSync.starCounts[id] || 0;
    btn.textContent = st ? `[ ★ ${sc} ]` : '[ ☆ 贴星 ]';
  }

  return { open, close, renderContent, syncAudio, syncStar, drawStage };
}
