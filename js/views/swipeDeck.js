import { audioEngine } from '../audio/audioEngine.js';
import { foley } from '../audio/foley.js';
import { PLAY_SVG, STOP_SVG, copyTextSafe, showToast, prefersReducedMotion } from '../utils/dom.js';
import { stepSpring, createVelocityTracker } from '../utils/spring.js';

const DIM_SHORT = { topic: '按题材', voice: '按声线', source: '按博主' };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const WAVE_COUNT = 64;

function fmtSec(ms, ratio) {
  const sec = ((ms / 1000) * clamp(ratio, 0, 1)).toFixed(1);
  return `${sec.padStart(4, '0')}s`;
}

// Precompute 64-bar normalized amplitudes once per item (zero Math.sin() in 120fps loop)
const waveProfileCache = new WeakMap();
function getWaveProfile(item) {
  let profile = waveProfileCache.get(item);
  if (profile) return profile;
  profile = new Float32Array(WAVE_COUNT);
  const baseBars = item.bars || [40, 60, 80, 50, 70, 90, 65, 45, 75, 55, 85, 50];
  const baseLen = baseBars.length;
  for (let i = 0; i < WAVE_COUNT; i++) {
    const pos = (i / WAVE_COUNT) * baseLen;
    const idx0 = Math.floor(pos) % baseLen;
    const idx1 = (idx0 + 1) % baseLen;
    const frac = pos - Math.floor(pos);
    const interp = baseBars[idx0] * (1 - frac) + baseBars[idx1] * frac;
    const ripple = 0.82 + 0.18 * Math.sin(i * 1.37 + item.id * 0.43);
    const edgeTaper = 0.65 + 0.35 * Math.sin((i / (WAVE_COUNT - 1)) * Math.PI);
    profile[i] = clamp((interp / 100) * ripple * edgeTaper, 0.14, 0.96);
  }
  waveProfileCache.set(item, profile);
  return profile;
}

function measureCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(120, rect.width || 360);
  const cssH = Math.max(44, rect.height || 74);
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(cssW * dpr);
  const h = Math.round(cssH * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  canvas._dim = { w, h, dpr };
  return canvas._dim;
}

function drawWaveCanvas(canvas, item, progress = 0, bins = null, level = 0) {
  if (!canvas || !item) return;
  const dim = canvas._dim || measureCanvas(canvas);
  const { w, h, dpr } = dim;
  if (!w || !h) return;
  const ctx = canvas._ctx || (canvas._ctx = canvas.getContext('2d'));
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);

  const step = w / WAVE_COUNT;
  const barW = Math.max(1.8 * dpr, step * 0.54);
  const barOffset = (step - barW) * 0.5;
  const midY = h * 0.5;
  const playedIdx = progress > 0 ? Math.floor(progress * WAVE_COUNT) : -1;
  const profile = getWaveProfile(item);
  const hasBins = Boolean(bins && bins.length > 0 && progress > 0);

  // Center baseline hair-rule
  ctx.fillStyle = 'rgba(255, 255, 255, 0.11)';
  ctx.fillRect(0, midY - 0.5 * dpr, w, 1 * dpr);

  // Unplayed waveform bars
  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  for (let i = playedIdx + 1; i < WAVE_COUNT; i++) {
    let amp = profile[i];
    if (hasBins) {
      const dist = i - playedIdx;
      if (dist <= 6) {
        const fft = bins[(i * 2) % Math.min(32, bins.length)] / 255;
        amp = clamp(amp * (0.9 + fft * 0.28 * (1 - dist / 7)), 0.14, 0.98);
      }
    }
    const barH = Math.max(4 * dpr, amp * h * 0.84);
    ctx.fillRect(i * step + barOffset, midY - barH * 0.5, barW, barH);
  }

  // Played waveform bars with luminous white-to-orange energy near playhead
  if (playedIdx >= 0) {
    const maxI = Math.min(WAVE_COUNT - 1, playedIdx);
    const tailStart = Math.max(0, maxI - 7);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    for (let i = 0; i < tailStart; i++) {
      const barH = Math.max(4 * dpr, profile[i] * h * 0.84);
      ctx.fillRect(i * step + barOffset, midY - barH * 0.5, barW, barH);
    }

    // Active orange-white tip bars dance live with FFT spectrum
    for (let i = tailStart; i <= maxI; i++) {
      let amp = profile[i];
      if (hasBins) {
        const fft = bins[(i * 2) % Math.min(32, bins.length)] / 255;
        amp = clamp(amp * (0.78 + fft * 0.52 + level * 0.18), 0.16, 0.98);
      }
      const heat = (i - tailStart + 1) / Math.max(1, maxI - tailStart + 1);
      ctx.fillStyle = heat > 0.58 ? '#FF5A14' : '#FFB088';
      const barH = Math.max(5 * dpr, amp * h * 0.88);
      ctx.fillRect(i * step + barOffset, midY - barH * 0.5, barW, barH);
    }
  }

  // Signal Orange Playhead Needle + Luminous Tip Dot
  if (progress > 0) {
    const px = clamp(w * progress, 0, w - 2 * dpr);
    ctx.fillStyle = 'rgba(255, 77, 0, 0.28)';
    ctx.fillRect(px - 2.5 * dpr, 0, 6.5 * dpr, h);
    ctx.fillStyle = '#FF4D00';
    ctx.fillRect(px, 0, 1.8 * dpr, h);
    ctx.beginPath();
    ctx.arc(px + 0.9 * dpr, 3.2 * dpr, 2.8 * dpr, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function createSwipeDeck(store, callbacks) {
  const { state } = store;
  const deckStage = document.getElementById('deckStage');
  const deckStack = document.getElementById('deckStack');
  const btnUndo = document.getElementById('btnDeckUndo');
  const btnPass = document.getElementById('btnDeckPass');
  const btnLike = document.getElementById('btnDeckLike');
  const btnSim  = document.getElementById('btnDeckSimilar');

  let loopTimer = null;
  let lastProgress = 0;
  let userPausedManually = false;
  let topCardRef = null;
  let activeSpringRaf = null;
  let flyingAnimations = new Set();

  const canvasRO = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver((entries) => {
        for (const entry of entries) {
          const cv = entry.target;
          measureCanvas(cv);
          const item = cv._item;
          if (item) drawWaveCanvas(cv, item, state.playingId === item.id ? lastProgress : 0);
        }
      })
    : null;

  function cancelLoopTimer() {
    if (loopTimer !== null) { clearTimeout(loopTimer); loopTimer = null; }
  }

  function cancelActiveSpring() {
    if (activeSpringRaf !== null) { cancelAnimationFrame(activeSpringRaf); activeSpringRaf = null; }
  }

  function cancelPendingSwipe() {
    cancelLoopTimer();
    cancelActiveSpring();
    resetDockFeedback();
    if (deckStage) {
      deckStage.removeAttribute('data-glow');
      deckStage.style.setProperty('--stage-pulse', '0');
    }
  }

  function getDeckItem(offset) {
    const idx = state.deckCursor + offset;
    if (idx < 0 || idx >= state.filteredCount) return null;
    return state.dataset.items[state.filteredIds[idx]];
  }

  function preloadUpcoming() {
    const n1 = getDeckItem(1);
    const n2 = getDeckItem(2);
    const n3 = getDeckItem(3);
    if (n1) audioEngine.preload(n1);
    if (n2) audioEngine.preload(n2);
    if (n3) audioEngine.preload(n3);
  }

  function syncUndoBadge() {
    const el = document.getElementById('statUndoCount');
    const count = state.deckHistory.length;
    if (el) {
      el.textContent = count > 0 ? String(count) : '';
      el.classList.toggle('visible', count > 0);
    }
    if (btnUndo) btnUndo.disabled = count === 0;
  }

  function resetDockFeedback() {
    [btnLike, btnPass, btnSim].forEach((b) => {
      if (b) { b.style.transform = ''; b.classList.remove('is-lit'); }
    });
    if (deckStage) deckStage.removeAttribute('data-glow');
  }

  function updateDockFeedback(likeRatio, passRatio, simRatio = 0) {
    if (btnLike) {
      btnLike.classList.toggle('is-lit', likeRatio > 0.08);
      btnLike.style.transform = likeRatio > 0.02 ? `translate3d(0,0,0) scale(${(1 + 0.1 * likeRatio).toFixed(3)})` : '';
    }
    if (btnPass) {
      btnPass.classList.toggle('is-lit', passRatio > 0.08);
      btnPass.style.transform = passRatio > 0.02 ? `translate3d(0,0,0) scale(${(1 + 0.1 * passRatio).toFixed(3)})` : '';
    }
    if (btnSim) {
      btnSim.classList.toggle('is-lit', simRatio > 0.08);
      btnSim.style.transform = simRatio > 0.02 ? `translate3d(0,0,0) scale(${(1 + 0.1 * simRatio).toFixed(3)})` : '';
    }
  }

  function playTopCard(offsetRatio = 0) {
    if (state.viewMode !== 'swipe') return;
    cancelLoopTimer();
    userPausedManually = false;
    const cur = getDeckItem(0);
    if (!cur) return;
    lastProgress = offsetRatio;
    state.playSource = 'click';
    audioEngine.play(cur, offsetRatio);
    preloadUpcoming();
  }

  audioEngine.onEnded((endedId) => {
    if (state.viewMode !== 'swipe' || userPausedManually) return;
    const cur = getDeckItem(0);
    if (!cur || cur.id !== endedId) return;
    cancelLoopTimer();
    if (state.autoRadio) {
      loopTimer = setTimeout(() => {
        loopTimer = null;
        if (state.viewMode === 'swipe' && state.autoRadio && !userPausedManually) {
          commitSwipe('pass', { autoRadio: true });
        }
      }, 450);
    } else {
      loopTimer = setTimeout(() => {
        loopTimer = null;
        if (state.viewMode === 'swipe' && !userPausedManually && getDeckItem(0)?.id === endedId) {
          playTopCard(0);
        }
      }, 600);
    }
  });

  function buildCardElement(item, depth) {
    const dimText = DIM_SHORT[state.dimension] || '按题材';
    const card = document.createElement('div');
    const isPlaying = state.playingId === item.id;
    card.className = `swipe-card depth-${depth}${isPlaying ? ' is-playing-card' : ''}`;
    card.dataset.id = String(item.id);
    const isStarred = state.starSync.myStarred.has(item.id);
    const sc = state.starSync.starCounts[item.id] || 0;
    const awaiting = depth === 0 && !state.audioUnlocked && !isPlaying;
    const qcDot = item.dnsmos >= 4.0 ? '<span class="sc-qc-dot" title="高音质 QC (DNSMOS >= 4.0)"></span>' : '';
    const hiCr = item.cr >= 85;

    card.innerHTML = `
      <div class="sc-spec-band">
        <span class="sc-spec-id"><span class="sc-live-led"></span>#${item.code}</span>
        <span class="sc-spec-metrics">
          <span class="sc-metric-pill" title="基频 F0">${item.f0}Hz</span>
          <span class="sc-metric-pill ${hiCr ? 'is-hi-cr' : ''}" title="声音复刻推荐分">CR ${item.cr}</span>
          <span>${qcDot}MOS ${item.dnsmos}</span>
        </span>
      </div>
      <div class="sc-progress-track"><div class="sc-progress-fill"></div></div>
      <div class="swipe-stamp stamp-like">[ ★ STARRED ]</div>
      <div class="swipe-stamp stamp-pass">[ ✕ PASS ]</div>
      <div class="swipe-stamp stamp-sim">[ ↑ CLUSTER · 16 ]</div>
      <div class="sc-visual">
        <button class="sc-center-play ${awaiting ? 'is-awaiting' : ''}" type="button" data-deck-action="play" aria-label="播放">
          <span class="sc-play-halo" aria-hidden="true"></span>
          <span class="sc-play-icon">${isPlaying ? STOP_SVG : PLAY_SVG}</span>
        </button>
        <div class="sc-unlock-tip ${awaiting ? '' : 'hidden'}">点击卡片或按 Space 开启试听流</div>
        <div class="sc-wave-wrap" title="按住左右拖动或点击精调播放位置">
          <canvas class="sc-wave-canvas"></canvas>
          <div class="sc-wave-ticks">
            <span class="sc-tick-cur">00.0s</span>
            <span>${item.duration_str}</span>
          </div>
          <div class="sc-scrub-tip">00.0s / ${item.duration_str}</div>
        </div>
      </div>
      <div class="sc-bio">
        <div class="sc-head-line">
          <div class="sc-title">${item.title}</div>
          <span class="sc-suffix-tag">${item.suffix || '原声'}</span>
        </div>
        <div class="sc-pills">
          <button class="sc-pill-btn" type="button" data-deck-filter="creator" data-val="${item.sourceEntity}" title="只看此来源">${item.sourceEntity}</button>
          <button class="sc-pill-btn" type="button" data-deck-filter="emotion" data-val="${item.emotion}" title="只看此情绪">${item.emotion}</button>
          <span class="sc-pill">${item.voiceName}</span>
          <span class="sc-pill">${item.platform} ${item.year}</span>
        </div>
        <div class="sc-prompt">${item.prompt_text}</div>
        <div class="sc-sub-actions">
          <span>${item.sourceCategory}${isStarred ? ` · ★${sc}` : ''} · ${state.deckCursor + depth + 1}/${state.filteredCount}</span>
          <div class="sc-sub-links">
            <button type="button" data-deck-action="copy">复制台词</button>
            <button type="button" data-deck-action="cluster">${dimText}相似16条</button>
          </div>
        </div>
      </div>
    `;

    const canvas = card.querySelector('.sc-wave-canvas');
    canvas._item = item;
    card._refs = {
      id: item.id,
      item,
      playBtn: card.querySelector('.sc-center-play'),
      playIcon: card.querySelector('.sc-play-icon'),
      playHalo: card.querySelector('.sc-play-halo'),
      unlockTip: card.querySelector('.sc-unlock-tip'),
      fillEl: card.querySelector('.sc-progress-fill'),
      tickCur: card.querySelector('.sc-tick-cur'),
      scrubTip: card.querySelector('.sc-scrub-tip'),
      waveWrap: card.querySelector('.sc-wave-wrap'),
      waveCanvas: canvas,
      likeStamp: card.querySelector('.stamp-like'),
      passStamp: card.querySelector('.stamp-pass'),
      simStamp: card.querySelector('.stamp-sim'),
      lastActive: isPlaying,
      lastTickStr: '00.0s',
      lastProgress: -1
    };

    if (canvasRO) canvasRO.observe(canvas);
    requestAnimationFrame(() => {
      measureCanvas(canvas);
      drawWaveCanvas(canvas, item, isPlaying ? lastProgress : 0);
    });
    return card;
  }

  function cleanupCard(card) {
    if (!card) return;
    if (canvasRO && card._refs?.waveCanvas) canvasRO.unobserve(card._refs.waveCanvas);
    if (card.parentNode === deckStack) card.remove();
  }

  function renderEmptyCard() {
    topCardRef = null;
    deckStack.innerHTML = '<div class="swipe-card depth-0" style="align-items:center;justify-content:center;cursor:default;"><div style="font-family:var(--font-mono);color:rgba(255,255,255,0.65);">已划完当前筛选池全部音频</div></div>';
  }

  function animateFlyOut(card, startX, startY, startRot, vxPxPerSec, vyPxPerSec, grabSign) {
    if (!card || prefersReducedMotion()) {
      cleanupCard(card);
      if (!deckStack.querySelector('.swipe-card.depth-0')) renderEmptyCard();
      return;
    }

    let x = startX, y = startY, rot = startRot;
    let vx = vxPxPerSec, vy = vyPxPerSec;
    let opacity = 1;
    let lastT = performance.now();
    const token = {};
    flyingAnimations.add(token);

    const step = (now) => {
      if (!flyingAnimations.has(token)) return;
      const dt = Math.min(0.032, Math.max(0.001, (now - lastT) / 1000));
      lastT = now;

      const dir = vx >= 0 ? 1 : -1;
      vx += dir * 2400 * dt;
      vy += 420 * dt;
      x += vx * dt;
      y += vy * dt;
      rot = clamp(x * 0.035 * grabSign, -26, 26);
      opacity = Math.max(0, 1 - Math.max(0, Math.abs(x) - 180) / 380);

      card.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${rot.toFixed(2)}deg)`;
      card.style.opacity = opacity.toFixed(3);

      if (opacity <= 0.01 || Math.abs(x) > window.innerWidth + 320) {
        flyingAnimations.delete(token);
        cleanupCard(card);
        if (!deckStack.querySelector('.swipe-card.depth-0')) renderEmptyCard();
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function promoteStackInPlace() {
    const next1 = deckStack.querySelector('.swipe-card.depth-1');
    const next2 = deckStack.querySelector('.swipe-card.depth-2');

    if (next1) {
      next1.classList.remove('depth-1');
      next1.classList.add('depth-0');
      next1.style.transition = '';
      next1.style.transform = '';
      next1.style.opacity = '';
      topCardRef = next1;
      const promotedItem = next1._refs?.item || state.dataset.items[Number(next1.dataset.id)];
      if (promotedItem) {
        attachGestures(next1, promotedItem);
        const cv = next1._refs?.waveCanvas;
        if (cv) requestAnimationFrame(() => { measureCanvas(cv); drawWaveCanvas(cv, promotedItem, 0); });
      }
    } else {
      topCardRef = null;
    }
    if (next2) {
      next2.classList.remove('depth-2');
      next2.classList.add('depth-1');
      next2.style.transition = '';
      next2.style.transform = '';
      next2.style.opacity = '';
    }
    const newBackItem = getDeckItem(2);
    if (newBackItem) {
      deckStack.insertBefore(buildCardElement(newBackItem, 2), deckStack.firstChild);
    }
  }

  function commitSwipe(direction, physics = null) {
    if (state.viewMode !== 'swipe') return;
    const item = getDeckItem(0);
    if (!item) return;
    cancelLoopTimer();
    cancelActiveSpring();
    resetDockFeedback();

    const topCard = topCardRef || deckStack.querySelector('.swipe-card.depth-0');
    const prevStarred = state.starSync.myStarred.has(item.id);
    const epochBefore = state.filterEpoch;
    const cursorBefore = state.deckCursor;

    if (direction === 'like') {
      foley.like();
      if (!prevStarred) state.starSync.toggle(item);
    } else {
      if (!physics?.autoRadio) foley.skip();
    }

    if (state.filterEpoch !== epochBefore) {
      syncUndoBadge();
      return;
    }

    state.deckHistory.push({
      id: item.id,
      cursor: cursorBefore,
      epoch: epochBefore,
      action: direction === 'like' ? 'like' : 'pass',
      prevStarred
    });
    state.deckCursor = Math.min(state.filteredCount, cursorBefore + 1);
    syncUndoBadge();

    if (topCard) {
      if (!physics?.fromGesture) {
        const stamp = direction === 'like' ? topCard._refs?.likeStamp : topCard._refs?.passStamp;
        if (stamp) stamp.style.opacity = '1';
      }
      topCard.classList.remove('depth-0', 'is-dragging', 'is-nudging', 'is-playing-card');
      topCard.style.transition = 'none';
      topCard.style.pointerEvents = 'none';
      topCard.style.zIndex = '5';

      const dx = physics?.dx ?? 0;
      const dy = physics?.dy ?? 0;
      const grabSign = physics?.grabSign ?? 1;
      const rot = dx * 0.04 * grabSign;
      const minVx = direction === 'like' ? 1450 : -1450;
      const rawVx = (physics?.vx ?? 0) * 1000;
      const vx = direction === 'like' ? Math.max(minVx, rawVx) : Math.min(minVx, rawVx);
      const vy = clamp((physics?.vy ?? -0.15) * 1000, -900, 500);

      promoteStackInPlace();
      animateFlyOut(topCard, dx, dy, rot, vx, vy, grabSign);
    } else {
      promoteStackInPlace();
    }

    playTopCard();
  }

  function undoSwipe() {
    if (state.viewMode !== 'swipe' || state.deckHistory.length === 0) return;
    cancelLoopTimer();
    cancelActiveSpring();
    const last = state.deckHistory.pop();
    syncUndoBadge();

    if (last.epoch !== state.filterEpoch || last.cursor < 0 || last.cursor >= state.filteredCount) {
      render();
      showToast('筛选条件已变更，无法撤回旧池记录');
      return;
    }

    foley.undo();
    const item = state.dataset.items[last.id];
    const epochBefore = state.filterEpoch;
    if (last.action === 'like' && !last.prevStarred && state.starSync.myStarred.has(last.id)) {
      state.starSync.toggle(item);
    }
    if (state.filterEpoch !== epochBefore) { syncUndoBadge(); return; }

    state.deckCursor = last.cursor;

    const old2 = deckStack.querySelector('.swipe-card.depth-2');
    const old1 = deckStack.querySelector('.swipe-card.depth-1');
    const old0 = deckStack.querySelector('.swipe-card.depth-0');
    if (old2) cleanupCard(old2);
    if (old1) { old1.classList.remove('depth-1'); old1.classList.add('depth-2'); }
    if (old0) {
      if (!old0.dataset.id) cleanupCard(old0);
      else { old0.classList.remove('depth-0', 'is-playing-card'); old0.classList.add('depth-1'); }
    }

    const restored = buildCardElement(item, 0);
    attachGestures(restored, item);
    deckStack.appendChild(restored);
    topCardRef = restored;

    if (!prefersReducedMotion()) {
      let x = last.action === 'like' ? 420 : -420;
      let y = -22;
      let vx = 0, vy = 0;
      let opacity = 0.25;
      restored.style.transition = 'none';
      restored.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${(x * 0.032).toFixed(2)}deg)`;
      restored.style.opacity = String(opacity);
      let lastT = performance.now();

      const flyIn = (now) => {
        const dt = Math.min(0.032, Math.max(0.001, (now - lastT) / 1000));
        lastT = now;
        [x, vx] = stepSpring(x, vx, 0, dt, 340, 27);
        [y, vy] = stepSpring(y, vy, 0, dt, 340, 27);
        opacity = Math.min(1, opacity + dt * 6.5);
        restored.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${(x * 0.032).toFixed(2)}deg)`;
        restored.style.opacity = opacity.toFixed(3);
        if (Math.abs(x) < 0.35 && Math.abs(y) < 0.35 && Math.abs(vx) < 2 && Math.abs(vy) < 2) {
          restored.style.transform = '';
          restored.style.opacity = '';
          restored.style.transition = '';
          activeSpringRaf = null;
          return;
        }
        activeSpringRaf = requestAnimationFrame(flyIn);
      };
      activeSpringRaf = requestAnimationFrame(flyIn);
    }

    playTopCard();
    showToast(`↺ 已撤回至 #${item.code} ${item.title}`);
  }

  function resetParallax() {
    const next1 = deckStack.querySelector('.swipe-card.depth-1');
    const next2 = deckStack.querySelector('.swipe-card.depth-2');
    if (next1) { next1.style.transition = ''; next1.style.transform = ''; next1.style.opacity = ''; }
    if (next2) { next2.style.transition = ''; next2.style.transform = ''; next2.style.opacity = ''; }
    resetDockFeedback();
  }

  function clearUnlockHint() {
    deckStack.querySelectorAll('.sc-center-play.is-awaiting').forEach((el) => el.classList.remove('is-awaiting'));
    deckStack.querySelectorAll('.sc-unlock-tip').forEach((el) => el.classList.add('hidden'));
  }

  function attachGestures(card, item) {
    if (card.dataset.gesturesBound === '1') return;
    card.dataset.gesturesBound = '1';

    const r = card._refs;
    const velTracker = createVelocityTracker(75);
    let startX = 0, startY = 0, dx = 0, dy = 0, targetDx = 0, targetDy = 0, grabSign = 1;
    let dragging = false, moved = false, scrubbing = false, scrubRatio = 0;
    let crossedDetent = null;
    let dragRaf = null;
    let cachedNext1 = null, cachedNext2 = null;
    let cachedWaveRect = null;

    const previewScrubUI = (clientX) => {
      if (!r.waveCanvas) return;
      const rect = cachedWaveRect || r.waveCanvas.getBoundingClientRect();
      scrubRatio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 0.98);
      if (r.fillEl) r.fillEl.style.transform = `scaleX(${scrubRatio.toFixed(4)})`;
      const timeText = fmtSec(item.duration_ms, scrubRatio);
      if (r.tickCur && r.lastTickStr !== timeText) {
        r.tickCur.textContent = timeText;
        r.lastTickStr = timeText;
      }
      if (r.scrubTip) {
        r.scrubTip.textContent = `${timeText} / ${item.duration_str}`;
        r.scrubTip.style.left = `${(scrubRatio * 100).toFixed(1)}%`;
      }
      drawWaveCanvas(r.waveCanvas, item, scrubRatio);
    };

    const renderDragFrame = () => {
      dragRaf = null;
      if (!dragging) return;
      dx = targetDx;
      dy = targetDy;

      card.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) rotate(${(dx * 0.04 * grabSign).toFixed(2)}deg)`;

      const threshX = window.innerWidth <= 640 ? 64 : 88;
      const threshY = window.innerWidth <= 640 ? 64 : 84;
      const likeRatio = dx > 16 && dx >= Math.abs(dy) ? Math.min(1, (dx - 16) / (threshX - 16)) : 0;
      const passRatio = dx < -16 && -dx >= Math.abs(dy) ? Math.min(1, (-dx - 16) / (threshX - 16)) : 0;
      const simRatio  = dy < -18 && -dy > Math.abs(dx) ? Math.min(1, (-dy - 18) / (threshY - 18)) : 0;

      r.likeStamp.style.opacity = likeRatio.toFixed(3);
      r.passStamp.style.opacity = passRatio.toFixed(3);
      r.simStamp.style.opacity  = simRatio.toFixed(3);
      updateDockFeedback(likeRatio, passRatio, simRatio);

      const nextDetent = likeRatio >= 1 ? 'like' : passRatio >= 1 ? 'pass' : simRatio >= 1 ? 'sim' : null;
      if (nextDetent !== crossedDetent) {
        crossedDetent = nextDetent;
        if (nextDetent) {
          foley.detent();
          navigator.vibrate?.(10);
          deckStage?.setAttribute('data-glow', nextDetent);
          const popEl = nextDetent === 'like' ? r.likeStamp : nextDetent === 'pass' ? r.passStamp : r.simStamp;
          popEl.classList.remove('detent-pop');
          requestAnimationFrame(() => popEl.classList.add('detent-pop'));
        } else {
          deckStage?.removeAttribute('data-glow');
        }
      }

      const p = Math.min(1, Math.hypot(dx, Math.min(0, dy)) / threshX);
      if (cachedNext1) {
        cachedNext1.style.transition = 'none';
        cachedNext1.style.transform = `translate3d(0, ${(14 * (1 - p)).toFixed(2)}px, 0) scale(${(0.955 + 0.045 * p).toFixed(4)})`;
        cachedNext1.style.opacity = (0.76 + 0.24 * p).toFixed(3);
      }
      if (cachedNext2) {
        cachedNext2.style.transition = 'none';
        cachedNext2.style.transform = `translate3d(0, ${(26 - 12 * p).toFixed(2)}px, 0) scale(${(0.91 + 0.045 * p).toFixed(4)})`;
        cachedNext2.style.opacity = (0.42 + 0.34 * p).toFixed(3);
      }
    };

    const springBackCard = (initVxPxMs = 0, initVyPxMs = 0) => {
      crossedDetent = null;
      r.likeStamp.style.opacity = '0';
      r.passStamp.style.opacity = '0';
      r.simStamp.style.opacity = '0';
      resetDockFeedback();

      if (prefersReducedMotion() || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)) {
        card.style.transform = '';
        resetParallax();
        return;
      }

      cancelActiveSpring();
      card.style.transition = 'none';
      let curX = dx, curY = dy;
      let vx = clamp(initVxPxMs * 1000, -1600, 1600);
      let vy = clamp(initVyPxMs * 1000, -1600, 1600);
      let lastT = performance.now();
      const threshX = window.innerWidth <= 640 ? 64 : 88;
      const n1 = cachedNext1 || deckStack.querySelector('.swipe-card.depth-1');
      const n2 = cachedNext2 || deckStack.querySelector('.swipe-card.depth-2');

      const tick = (now) => {
        const dt = Math.min(0.032, Math.max(0.001, (now - lastT) / 1000));
        lastT = now;
        [curX, vx] = stepSpring(curX, vx, 0, dt, 420, 28);
        [curY, vy] = stepSpring(curY, vy, 0, dt, 420, 28);

        card.style.transform = `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0) rotate(${(curX * 0.04 * grabSign).toFixed(2)}deg)`;
        const p = Math.min(1, Math.hypot(curX, Math.min(0, curY)) / threshX);
        if (n1) {
          n1.style.transform = `translate3d(0, ${(14 * (1 - p)).toFixed(2)}px, 0) scale(${(0.955 + 0.045 * p).toFixed(4)})`;
          n1.style.opacity = (0.76 + 0.24 * p).toFixed(3);
        }
        if (n2) {
          n2.style.transform = `translate3d(0, ${(26 - 12 * p).toFixed(2)}px, 0) scale(${(0.91 + 0.045 * p).toFixed(4)})`;
          n2.style.opacity = (0.42 + 0.34 * p).toFixed(3);
        }

        if (Math.abs(curX) < 0.3 && Math.abs(curY) < 0.3 && Math.abs(vx) < 2 && Math.abs(vy) < 2) {
          card.style.transform = '';
          card.style.transition = '';
          resetParallax();
          activeSpringRaf = null;
          return;
        }
        activeSpringRaf = requestAnimationFrame(tick);
      };
      activeSpringRaf = requestAnimationFrame(tick);
    };

    card.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (e.target.closest('.sc-prompt') || e.target.closest('[data-deck-filter]')) return;
      audioEngine.ensureContext();
      cancelActiveSpring();

      if (e.target.closest('.sc-wave-wrap')) {
        e.stopPropagation();
        scrubbing = true;
        cachedWaveRect = r.waveCanvas.getBoundingClientRect();
        r.waveWrap?.classList.add('is-scrubbing');
        previewScrubUI(e.clientX);
        try { card.setPointerCapture(e.pointerId); } catch (_) {}
        return;
      }

      dragging = true; moved = false; crossedDetent = null;
      startX = e.clientX; startY = e.clientY;
      dx = 0; dy = 0; targetDx = 0; targetDy = 0;
      velTracker.reset(e.clientX, e.clientY, performance.now());
      const rect = card.getBoundingClientRect();
      grabSign = (e.clientY - rect.top) > rect.height * 0.55 ? -0.6 : 1;
      cachedNext1 = deckStack.querySelector('.swipe-card.depth-1');
      cachedNext2 = deckStack.querySelector('.swipe-card.depth-2');
      card.classList.add('is-dragging');
      card.classList.remove('is-nudging');
      try { card.setPointerCapture(e.pointerId); } catch (_) {}
    });

    card.addEventListener('pointermove', (e) => {
      if (scrubbing) { previewScrubUI(e.clientX); return; }
      if (!dragging) return;
      const rawDx = e.clientX - startX;
      const rawDy = e.clientY - startY;
      targetDx = rawDx;
      targetDy = rawDy > 0 ? rawDy * 0.25 : rawDy;
      velTracker.add(e.clientX, e.clientY, performance.now());
      if (Math.abs(rawDx) > 6 || Math.abs(rawDy) > 6) moved = true;
      if (!dragRaf) dragRaf = requestAnimationFrame(renderDragFrame);
    });

    card.addEventListener('click', (e) => {
      const fBtn = e.target.closest('[data-deck-filter]');
      if (!fBtn) return;
      e.stopPropagation();
      callbacks.onQuickFilter(fBtn.dataset.deckFilter, fBtn.dataset.val);
    });

    card.addEventListener('pointerup', async (e) => {
      if (scrubbing) {
        scrubbing = false;
        cachedWaveRect = null;
        r.waveWrap?.classList.remove('is-scrubbing');
        previewScrubUI(e.clientX);
        lastProgress = scrubRatio;
        userPausedManually = false;
        state.playSource = 'click';
        audioEngine.play(item, scrubRatio);
        return;
      }
      if (!dragging) return;
      dragging = false;
      if (dragRaf) { cancelAnimationFrame(dragRaf); dragRaf = null; }
      dx = targetDx;
      dy = targetDy;
      card.classList.remove('is-dragging');

      if (!moved) {
        resetParallax();
        const btn = e.target.closest('[data-deck-action]');
        const act = btn ? btn.dataset.deckAction : 'play';
        if (act === 'copy') {
          await copyTextSafe(item.prompt_text);
          showToast(`已复制 ${item.code} prompt_text`);
        } else if (act === 'cluster') {
          callbacks.onOpenSimilar(item.id);
        } else {
          if (performance.now() - state.lastUnlockAt < 300) return;
          if (state.playingId === item.id) {
            userPausedManually = true;
            cancelLoopTimer();
            state.playSource = null;
            audioEngine.stop();
          } else {
            playTopCard(0);
          }
        }
        return;
      }

      const { vx, vy } = velTracker.get(performance.now());
      const threshX = window.innerWidth <= 640 ? 64 : 88;
      const threshY = window.innerWidth <= 640 ? 64 : 84;
      const isFastRight = vx > 0.45 && dx > 24 && dx >= Math.abs(dy);
      const isFastLeft  = vx < -0.45 && dx < -24 && -dx >= Math.abs(dy);
      const isFastUp    = vy < -0.45 && dy < -24 && -dy > Math.abs(dx);
      const physics = { dx, dy, vx, vy, grabSign, fromGesture: true };

      if ((dx > threshX && dx >= Math.abs(dy)) || isFastRight) commitSwipe('like', physics);
      else if ((dx < -threshX && -dx >= Math.abs(dy)) || isFastLeft) commitSwipe('pass', physics);
      else if ((dy < -threshY && -dy > Math.abs(dx)) || isFastUp) { springBackCard(vx, vy); callbacks.onOpenSimilar(item.id); }
      else springBackCard(vx, vy);
    });

    card.addEventListener('pointercancel', () => {
      scrubbing = false;
      dragging = false;
      cachedWaveRect = null;
      if (dragRaf) { cancelAnimationFrame(dragRaf); dragRaf = null; }
      r.waveWrap?.classList.remove('is-scrubbing');
      card.classList.remove('is-dragging');
      springBackCard(0, 0);
    });
  }

  function render() {
    cancelActiveSpring();
    flyingAnimations.clear();
    if (canvasRO) {
      deckStack.querySelectorAll('.sc-wave-canvas').forEach((cv) => canvasRO.unobserve(cv));
    }
    deckStack.innerHTML = '';
    topCardRef = null;
    syncUndoBadge();
    resetDockFeedback();
    if (!getDeckItem(0)) { renderEmptyCard(); return; }

    for (let depth = 2; depth >= 0; depth--) {
      const item = getDeckItem(depth);
      if (!item) continue;
      const card = buildCardElement(item, depth);
      if (depth === 0) {
        attachGestures(card, item);
        topCardRef = card;
      }
      deckStack.appendChild(card);
    }

    try {
      if (!localStorage.getItem('dia_tts_onboarded') && !prefersReducedMotion()) {
        localStorage.setItem('dia_tts_onboarded', '1');
        if (topCardRef) setTimeout(() => topCardRef?.classList.add('is-nudging'), 350);
      }
    } catch (_) {}

    preloadUpcoming();
  }

  // Zero-Reflow 120fps Live Audio-Reactive Sync (Spectrum + Stage Spotlight + GPU Halo)
  function syncAudio({ playingId, progress, level, bins }) {
    if (state.viewMode !== 'swipe') return;
    const topCard = topCardRef || deckStack.querySelector('.swipe-card.depth-0');
    const r = topCard?._refs;
    if (!r) return;
    const active = playingId === r.id;

    if (r.lastActive !== active) {
      r.lastActive = active;
      topCard.classList.toggle('is-playing-card', active);
      if (r.playIcon) r.playIcon.innerHTML = active ? STOP_SVG : PLAY_SVG;
      if (active) {
        r.playBtn?.classList.remove('is-awaiting');
        r.unlockTip?.classList.add('hidden');
      } else if (deckStage) {
        deckStage.style.setProperty('--stage-pulse', '0');
      }
    }

    if (active && deckStage) {
      deckStage.style.setProperty('--stage-pulse', level.toFixed(3));
    }

    if (r.playHalo) {
      if (active) {
        const s = (1 + level * 0.5).toFixed(3);
        r.playHalo.style.transform = `scale(${s})`;
        r.playHalo.style.opacity = (0.24 + level * 0.56).toFixed(3);
      } else if (r.lastProgress !== 0) {
        r.playHalo.style.transform = 'scale(1)';
        r.playHalo.style.opacity = '0';
      }
    }

    const p = active ? clamp(progress, 0, 1) : 0;
    if (r.fillEl && p !== r.lastProgress) {
      r.fillEl.style.transform = `scaleX(${p.toFixed(4)})`;
    }
    lastProgress = p;
    r.lastProgress = p;

    if (r.tickCur) {
      const nextTick = active ? fmtSec(r.item.duration_ms, p) : '00.0s';
      if (r.lastTickStr !== nextTick) {
        r.tickCur.textContent = nextTick;
        r.lastTickStr = nextTick;
      }
    }

    if (r.waveCanvas) {
      drawWaveCanvas(r.waveCanvas, r.item, p, active ? bins : null, active ? level : 0);
    }
  }

  btnUndo?.addEventListener('click', undoSwipe);
  btnPass?.addEventListener('click', () => commitSwipe('pass'));
  btnLike?.addEventListener('click', () => commitSwipe('like'));
  btnSim?.addEventListener('click', () => {
    const cur = getDeckItem(0);
    if (cur) callbacks.onOpenSimilar(cur.id);
  });

  return {
    render, playTopCard, commitSwipe, undoSwipe, syncAudio,
    syncUndoBadge, cancelPendingSwipe, clearUnlockHint, getDeckItem,
    setManualPause: (v) => { userPausedManually = v; if (v) cancelLoopTimer(); }
  };
}
