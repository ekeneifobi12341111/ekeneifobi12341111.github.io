import { audioEngine } from '../audio/audioEngine.js';
import { foley } from '../audio/foley.js';
import { PLAY_SVG, STOP_SVG, copyTextSafe, showToast, prefersReducedMotion } from '../utils/dom.js';

const GRADIENTS = [
  'linear-gradient(160deg, #1E2430 0%, #111318 65%, #090A0D 100%)',
  'linear-gradient(160deg, #2B1F2A 0%, #161218 65%, #0A090C 100%)',
  'linear-gradient(160deg, #1C2A27 0%, #111816 65%, #090C0B 100%)',
  'linear-gradient(160deg, #2A251D 0%, #171511 65%, #0B0A08 100%)'
];

const DIM_SHORT = { topic: '按题材', voice: '按声线', source: '按博主' };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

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

  function cancelLoopTimer() {
    if (loopTimer !== null) { clearTimeout(loopTimer); loopTimer = null; }
  }

  function cancelPendingSwipe() {
    cancelLoopTimer();
    resetDockFeedback();
    if (deckStage) deckStage.removeAttribute('data-glow');
  }

  function getDeckItem(offset) {
    const idx = state.deckCursor + offset;
    if (idx < 0 || idx >= state.filteredCount) return null;
    return state.dataset.items[state.filteredIds[idx]];
  }

  function preloadUpcoming() {
    const next1 = getDeckItem(1);
    const next2 = getDeckItem(2);
    if (next1) audioEngine.preload(next1);
    if (next2) audioEngine.preload(next2);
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
      btnLike.style.transform = likeRatio > 0.02 ? `scale(${(1 + 0.14 * likeRatio).toFixed(3)})` : '';
    }
    if (btnPass) {
      btnPass.classList.toggle('is-lit', passRatio > 0.08);
      btnPass.style.transform = passRatio > 0.02 ? `scale(${(1 + 0.14 * passRatio).toFixed(3)})` : '';
    }
    if (btnSim) {
      btnSim.classList.toggle('is-lit', simRatio > 0.08);
      btnSim.style.transform = simRatio > 0.02 ? `scale(${(1 + 0.14 * simRatio).toFixed(3)})` : '';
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

  // Breathing Loop (600ms pause) OR Hands-Free Radio Auto-Advance on natural audio end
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
    card.className = `swipe-card depth-${depth}`;
    card.dataset.id = String(item.id);
    card.style.background = GRADIENTS[item.id % GRADIENTS.length];
    const isPlaying = state.playingId === item.id;
    const isStarred = state.starSync.myStarred.has(item.id);
    const sc = state.starSync.starCounts[item.id] || 0;
    const awaiting = depth === 0 && !state.audioUnlocked;
    const bars20 = item.bars.concat(item.bars.slice(0, 8));

    card.innerHTML = `
      <div class="sc-progress-track"><div class="sc-progress-fill"></div></div>
      <div class="swipe-stamp stamp-like">[ ★ STARRED ]</div>
      <div class="swipe-stamp stamp-pass">[ ✕ PASS ]</div>
      <div class="swipe-stamp stamp-sim">[ ↑ CLUSTER · 16 ]</div>
      <div class="sc-visual">
        <button class="sc-center-play ${awaiting ? 'is-awaiting' : ''}" type="button" data-deck-action="play" aria-label="播放">${isPlaying ? STOP_SVG : PLAY_SVG}</button>
        <div class="sc-unlock-tip ${awaiting ? '' : 'hidden'}">点击卡片或按 Space 开启试听流</div>
        <div class="sc-wave-wrap">
          <div class="sc-wave ${isPlaying ? 'playing' : ''}" title="按住左右拖动或点击精调播放位置">${bars20.map((h) => `<i style="height:${Math.max(16, Math.round(h * 0.85))}%"></i>`).join('')}</div>
          <div class="sc-playhead"></div>
          <div class="sc-scrub-tip">00.0s / ${item.duration_str}</div>
        </div>
      </div>
      <div class="sc-bio">
        <div class="sc-head-line">
          <div class="sc-title">${item.title}</div>
          <div class="sc-dur-age">${item.duration_str}</div>
        </div>
        <div class="sc-pills">
          <button class="sc-pill-btn" type="button" data-deck-filter="creator" data-val="${item.sourceEntity}" title="只看此来源">${item.sourceEntity}</button>
          <button class="sc-pill-btn" type="button" data-deck-filter="emotion" data-val="${item.emotion}" title="只看此情绪">${item.emotion}</button>
          <span class="sc-pill">${item.voiceName}</span>
          <span class="sc-pill">DNSMOS ${item.dnsmos}</span>
        </div>
        <div class="sc-prompt">${item.prompt_text}</div>
        <div class="sc-sub-actions">
          <span>#${item.code} · ${item.platform} ${item.year}${isStarred ? ` · ★${sc}` : ''} · ${state.deckCursor + depth + 1}/${state.filteredCount}</span>
          <div class="sc-sub-links">
            <button type="button" data-deck-action="copy">复制台词</button>
            <button type="button" data-deck-action="cluster">${dimText}相似16条</button>
          </div>
        </div>
      </div>
    `;
    return card;
  }

  function renderEmptyCard() {
    deckStack.innerHTML = '<div class="swipe-card depth-0" style="align-items:center;justify-content:center;cursor:default;"><div style="font-family:var(--font-mono);color:rgba(255,255,255,0.65);">已划完当前筛选池全部音频</div></div>';
  }

  // Zero-Latency, Zero-Flash In-Place DOM Promotion (decoupled flying card self-cleans)
  function promoteStackInPlace(flyingCard) {
    const next1 = deckStack.querySelector('.swipe-card.depth-1');
    const next2 = deckStack.querySelector('.swipe-card.depth-2');

    if (next1) {
      next1.classList.remove('depth-1');
      next1.classList.add('depth-0');
      next1.style.transition = '';
      next1.style.transform = '';
      next1.style.opacity = '';
      const promotedItem = state.dataset.items[Number(next1.dataset.id)];
      if (promotedItem) attachGestures(next1, promotedItem);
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

    const finishCleanup = () => {
      if (flyingCard && flyingCard.parentNode === deckStack) flyingCard.remove();
      if (!deckStack.querySelector('.swipe-card.depth-0')) renderEmptyCard();
    };
    if (flyingCard && !prefersReducedMotion()) {
      let done = false;
      const onEnd = () => { if (done) return; done = true; flyingCard.removeEventListener('transitionend', onEnd); finishCleanup(); };
      flyingCard.addEventListener('transitionend', onEnd);
      setTimeout(onEnd, 320);
    } else {
      finishCleanup();
    }
  }

  // Zero-Lock Interruptible Swipe Commit!
  function commitSwipe(direction, physics = null) {
    if (state.viewMode !== 'swipe') return;
    const item = getDeckItem(0);
    if (!item) return;
    cancelLoopTimer();
    resetDockFeedback();

    const topCard = deckStack.querySelector('.swipe-card.depth-0');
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

    const reduced = prefersReducedMotion();
    if (topCard) {
      if (!physics?.fromGesture) {
        const stamp = topCard.querySelector(direction === 'like' ? '.stamp-like' : '.stamp-pass');
        if (stamp) stamp.style.opacity = '1';
      }
      topCard.classList.remove('depth-0', 'is-dragging', 'is-nudging');
      topCard.style.pointerEvents = 'none';
      topCard.style.zIndex = '5';
      if (!reduced) {
        const dx = physics?.dx ?? 0;
        const dy = physics?.dy ?? 0;
        const vx = physics?.vx ?? (direction === 'like' ? 1.4 : -1.4);
        const vy = physics?.vy ?? -0.12;
        const grabSign = physics?.grabSign ?? 1;
        const endX = direction === 'like' ? Math.max(520, dx + vx * 240) : Math.min(-520, dx + vx * 240);
        const endY = dy + clamp(vy * 180, -140, 140);
        const endRot = clamp(endX * 0.032 * grabSign, -22, 22);
        topCard.style.transition = 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms ease';
        topCard.style.transform = `translate3d(${endX.toFixed(0)}px, ${endY.toFixed(0)}px, 0) rotate(${endRot.toFixed(1)}deg)`;
      } else {
        topCard.style.transform = '';
      }
      topCard.style.opacity = '0';
    }

    promoteStackInPlace(topCard);
    playTopCard();
  }

  // Zero-Flash Symmetric In-Place Undo Demotion
  function undoSwipe() {
    if (state.viewMode !== 'swipe' || state.deckHistory.length === 0) return;
    cancelLoopTimer();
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

    // Symmetric in-place demotion: remove depth-2, depth-1 -> depth-2, depth-0 -> depth-1, append restored depth-0
    const old2 = deckStack.querySelector('.swipe-card.depth-2');
    const old1 = deckStack.querySelector('.swipe-card.depth-1');
    const old0 = deckStack.querySelector('.swipe-card.depth-0');
    if (old2) old2.remove();
    if (old1) { old1.classList.remove('depth-1'); old1.classList.add('depth-2'); }
    if (old0) {
      if (!old0.dataset.id) old0.remove(); // remove empty placeholder if any
      else { old0.classList.remove('depth-0'); old0.classList.add('depth-1'); }
    }

    const restored = buildCardElement(item, 0);
    attachGestures(restored, item);
    deckStack.appendChild(restored);

    if (!prefersReducedMotion()) {
      restored.style.transition = 'none';
      restored.style.opacity = '0.2';
      restored.style.transform = last.action === 'like'
        ? 'translate3d(420px, -24px, 0) rotate(14deg)'
        : 'translate3d(-420px, -18px, 0) rotate(-14deg)';
      restored.offsetHeight;
      restored.style.transition = 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease';
      requestAnimationFrame(() => {
        restored.style.transform = 'translate3d(0, 0, 0) rotate(0deg) scale(1)';
        restored.style.opacity = '1';
      });
    }

    playTopCard();
    showToast(`↺ 已撤回至 #${item.code} ${item.title}`);
  }

  function resetParallax() {
    const nextCard = deckStack.querySelector('.swipe-card.depth-1');
    if (nextCard) {
      nextCard.style.transition = '';
      nextCard.style.transform = '';
      nextCard.style.opacity = '';
    }
    resetDockFeedback();
  }

  function clearUnlockHint() {
    deckStack.querySelectorAll('.sc-center-play.is-awaiting').forEach((el) => el.classList.remove('is-awaiting'));
    deckStack.querySelectorAll('.sc-unlock-tip').forEach((el) => el.classList.add('hidden'));
  }

  function attachGestures(card, item) {
    if (card.dataset.gesturesBound === '1') return;
    card.dataset.gesturesBound = '1';

    let startX = 0, startY = 0, startT = 0, dx = 0, dy = 0, grabSign = 1;
    let dragging = false, moved = false, scrubbing = false, scrubRatio = 0;
    let crossedDetent = null;
    const likeStamp = card.querySelector('.stamp-like');
    const passStamp = card.querySelector('.stamp-pass');
    const simStamp  = card.querySelector('.stamp-sim');
    const waveWrap  = card.querySelector('.sc-wave-wrap');
    const waveEl    = card.querySelector('.sc-wave');
    const playhead  = card.querySelector('.sc-playhead');
    const scrubTip  = card.querySelector('.sc-scrub-tip');
    const fillEl    = card.querySelector('.sc-progress-fill');

    const previewScrubUI = (clientX) => {
      if (!waveEl) return;
      const r = waveEl.getBoundingClientRect();
      scrubRatio = clamp((clientX - r.left) / Math.max(1, r.width), 0, 0.98);
      const pct = `${(scrubRatio * 100).toFixed(1)}%`;
      if (fillEl) { fillEl.style.transition = 'none'; fillEl.style.width = pct; }
      if (playhead) playhead.style.left = pct;
      if (scrubTip) {
        const curSec = ((item.duration_ms / 1000) * scrubRatio).toFixed(1);
        scrubTip.textContent = `${curSec.padStart(4, '0')}s / ${item.duration_str}`;
        scrubTip.style.left = pct;
      }
      const bars = waveEl.children;
      const passedCount = Math.floor(scrubRatio * bars.length);
      waveEl.classList.add('playing');
      for (let i = 0; i < bars.length; i++) bars[i].classList.toggle('passed', i <= passedCount);
    };

    card.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (e.target.closest('.sc-prompt') || e.target.closest('[data-deck-filter]')) return;
      audioEngine.ensureContext();

      if (e.target.closest('.sc-wave')) {
        e.stopPropagation();
        scrubbing = true;
        waveWrap?.classList.add('is-scrubbing');
        previewScrubUI(e.clientX);
        try { card.setPointerCapture(e.pointerId); } catch (_) {}
        return;
      }

      dragging = true; moved = false; crossedDetent = null;
      startX = e.clientX; startY = e.clientY; startT = performance.now();
      dx = 0; dy = 0;
      const rect = card.getBoundingClientRect();
      grabSign = (e.clientY - rect.top) > rect.height * 0.55 ? -0.6 : 1;
      card.classList.add('is-dragging');
      card.classList.remove('is-nudging');
      try { card.setPointerCapture(e.pointerId); } catch (_) {}
    });

    card.addEventListener('pointermove', (e) => {
      if (scrubbing) { previewScrubUI(e.clientX); return; }
      if (!dragging) return;
      const rawDx = e.clientX - startX;
      const rawDy = e.clientY - startY;
      dx = rawDx;
      dy = rawDy > 0 ? rawDy * 0.25 : rawDy;
      if (Math.abs(rawDx) > 6 || Math.abs(rawDy) > 6) moved = true;

      card.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) rotate(${(dx * 0.04 * grabSign).toFixed(2)}deg)`;

      const threshX = window.innerWidth <= 640 ? 64 : 88;
      const threshY = window.innerWidth <= 640 ? 64 : 84;
      const likeRatio = dx > 16 && dx >= Math.abs(dy) ? Math.min(1, (dx - 16) / (threshX - 16)) : 0;
      const passRatio = dx < -16 && -dx >= Math.abs(dy) ? Math.min(1, (-dx - 16) / (threshX - 16)) : 0;
      const simRatio  = dy < -18 && -dy > Math.abs(dx) ? Math.min(1, (-dy - 18) / (threshY - 18)) : 0;

      likeStamp.style.opacity = String(likeRatio);
      passStamp.style.opacity = String(passRatio);
      simStamp.style.opacity  = String(simRatio);
      updateDockFeedback(likeRatio, passRatio, simRatio);

      // Threshold Detent: haptic + foley click + stamp pop + stage radial aura
      const nextDetent = likeRatio >= 1 ? 'like' : passRatio >= 1 ? 'pass' : simRatio >= 1 ? 'sim' : null;
      if (nextDetent !== crossedDetent) {
        crossedDetent = nextDetent;
        if (nextDetent) {
          foley.detent();
          navigator.vibrate?.(10);
          deckStage?.setAttribute('data-glow', nextDetent);
          const popEl = nextDetent === 'like' ? likeStamp : nextDetent === 'pass' ? passStamp : simStamp;
          popEl.classList.remove('detent-pop');
          popEl.offsetHeight;
          popEl.classList.add('detent-pop');
        } else {
          deckStage?.removeAttribute('data-glow');
        }
      }

      const nextCard = deckStack.querySelector('.swipe-card.depth-1');
      if (nextCard) {
        const p = Math.min(1, Math.hypot(dx, Math.min(0, dy)) / threshX);
        nextCard.style.transition = 'none';
        nextCard.style.transform = `translate3d(0, ${(12 * (1 - p)).toFixed(1)}px, 0) scale(${(0.955 + 0.045 * p).toFixed(4)})`;
        nextCard.style.opacity = (0.72 + 0.28 * p).toFixed(3);
      }
    });

    const resetCard = () => {
      crossedDetent = null;
      card.style.transform = '';
      likeStamp.style.opacity = '0';
      passStamp.style.opacity = '0';
      simStamp.style.opacity = '0';
      resetParallax();
    };

    card.addEventListener('click', (e) => {
      const fBtn = e.target.closest('[data-deck-filter]');
      if (!fBtn) return;
      e.stopPropagation();
      callbacks.onQuickFilter(fBtn.dataset.deckFilter, fBtn.dataset.val);
    });

    card.addEventListener('pointerup', async (e) => {
      if (scrubbing) {
        scrubbing = false;
        waveWrap?.classList.remove('is-scrubbing');
        previewScrubUI(e.clientX);
        lastProgress = scrubRatio;
        userPausedManually = false;
        state.playSource = 'click';
        audioEngine.play(item, scrubRatio);
        return;
      }
      if (!dragging) return;
      dragging = false;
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

      const dt = Math.max(16, performance.now() - startT);
      const vx = dx / dt;
      const vy = dy / dt;
      const threshX = window.innerWidth <= 640 ? 64 : 88;
      const threshY = window.innerWidth <= 640 ? 64 : 84;
      const isFastRight = vx > 0.5 && dx > 28 && dx >= Math.abs(dy);
      const isFastLeft  = vx < -0.5 && dx < -28 && -dx >= Math.abs(dy);
      const isFastUp    = vy < -0.5 && dy < -28 && -dy > Math.abs(dx);
      const physics = { dx, dy, vx, vy, grabSign, fromGesture: true };

      if ((dx > threshX && dx >= Math.abs(dy)) || isFastRight) commitSwipe('like', physics);
      else if ((dx < -threshX && -dx >= Math.abs(dy)) || isFastLeft) commitSwipe('pass', physics);
      else if ((dy < -threshY && -dy > Math.abs(dx)) || isFastUp) { resetCard(); callbacks.onOpenSimilar(item.id); }
      else resetCard();
    });

    card.addEventListener('pointercancel', () => {
      scrubbing = false;
      dragging = false;
      waveWrap?.classList.remove('is-scrubbing');
      card.classList.remove('is-dragging');
      resetCard();
    });
  }

  function render() {
    deckStack.innerHTML = '';
    syncUndoBadge();
    resetDockFeedback();
    if (!getDeckItem(0)) { renderEmptyCard(); return; }

    for (let depth = 2; depth >= 0; depth--) {
      const item = getDeckItem(depth);
      if (!item) continue;
      const card = buildCardElement(item, depth);
      if (depth === 0) attachGestures(card, item);
      deckStack.appendChild(card);
    }

    // One-time subtle onboarding nudge on first visit
    try {
      if (!localStorage.getItem('dia_tts_onboarded') && !prefersReducedMotion()) {
        localStorage.setItem('dia_tts_onboarded', '1');
        const top = deckStack.querySelector('.swipe-card.depth-0');
        if (top) setTimeout(() => top.classList.add('is-nudging'), 350);
      }
    } catch (_) {}

    preloadUpcoming();
  }

  function syncAudio({ playingId, progress, level }) {
    if (state.viewMode !== 'swipe') return;
    const topCard = deckStack.querySelector('.swipe-card.depth-0');
    if (!topCard) return;
    const active = playingId === Number(topCard.dataset.id);
    const btn = topCard.querySelector('.sc-center-play');
    if (btn) {
      btn.innerHTML = active ? STOP_SVG : PLAY_SVG;
      // Drive outer halo pulse from live FFT level (instead of distorting static waveform bars!)
      btn.style.setProperty('--halo', active ? `${Math.round(level * 14)}px` : '0px');
    }
    const fill = topCard.querySelector('.sc-progress-fill');
    const playhead = topCard.querySelector('.sc-playhead');
    const pct = active ? `${(progress * 100).toFixed(1)}%` : '0%';
    if (fill) {
      if (!active || progress < lastProgress) fill.style.transition = 'none';
      else fill.style.transition = 'width 60ms linear';
      fill.style.width = pct;
      lastProgress = active ? progress : 0;
    }
    if (playhead) playhead.style.left = pct;

    const wave = topCard.querySelector('.sc-wave');
    if (wave) {
      wave.classList.toggle('playing', active);
      const bars = wave.children;
      const passedCount = active ? Math.floor(progress * bars.length) : -1;
      for (let i = 0; i < bars.length; i++) {
        bars[i].classList.toggle('passed', active && i <= passedCount);
      }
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
