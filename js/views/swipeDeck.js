import { audioEngine } from '../audio/audioEngine.js';
import { foley } from '../audio/foley.js';
import { PLAY_SVG, PAUSE_SVG, copyTextSafe, showToast, prefersReducedMotion } from '../utils/dom.js';
import { stepSpring, createVelocityTracker } from '../utils/spring.js';

const DIM_SHORT = { topic: '按题材', voice: '按声线', source: '按博主' };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const WAVE_COUNT = 64;
const ROTATE_FACTOR = 0.026;
const DEPTH_DRAG_RANGE = 140;

// Deterministic shallow pendulum arc along horizontal rail (zero hand-wobble Y drift)
function horizontalRailY(x) {
  return Math.min(36, (x * x) * 0.00024);
}
function horizontalRailRot(x, maxDeg = 5) {
  return clamp(x * ROTATE_FACTOR, -maxDeg, maxDeg);
}

// Pure ASCII leading-zero 1-decimal timestamp formatter (e.g., 00.0s / 08.7s)
function fmtSec(ms, ratio = 1) {
  const val = ((ms / 1000) * clamp(ratio, 0, 1)).toFixed(1);
  return `${val.padStart(4, '0')}s`;
}

// Segment Chinese/English prompt into synced lyric phrases; strip stray spaces after full-width punctuation
function buildLyricsHtml(text) {
  const cleaned = String(text || '').replace(/([，。！？、；：])\s+/g, '$1');
  const safe = cleaned.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  const parts = safe.match(/[^，。！？、；：,.!?;:\n]+[，。！？、；：,.!?;:\n]*/g) || [safe];
  return parts.map((seg, i) => `<span class="ly-seg" data-ly-idx="${i}">${seg}</span>`).join('');
}

// Precompute 64-bar normalized amplitudes once per item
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
  const cssH = Math.max(36, rect.height || 44);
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

// Photorealistic Backlit Glass Oscilloscope Meter (Dark smoked glass screen with glowing phosphor LED bars)
function drawWaveCanvas(canvas, item, progress = 0, bins = null, level = 0, hoverRatio = null) {
  if (!canvas || !item) return;
  const dim = canvas._dim || measureCanvas(canvas);
  const { w, h, dpr } = dim;
  if (!w || !h) return;
  const ctx = canvas._ctx || (canvas._ctx = canvas.getContext('2d'));
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);

  const step = w / WAVE_COUNT;
  const barW = Math.max(2 * dpr, step * 0.48);
  const barOffset = (step - barW) * 0.5;
  const midY = h * 0.5;
  const playedIdx = progress > 0 ? Math.floor(progress * WAVE_COUNT) : -1;
  const profile = getWaveProfile(item);
  const hasBins = Boolean(bins && bins.length > 0 && progress > 0);

  // Subtle center horizon zero-crossing line on oscilloscope glass
  ctx.fillStyle = 'rgba(148, 197, 255, 0.12)';
  ctx.fillRect(0, midY - 0.5 * dpr, w, 1 * dpr);

  const unplayedColor = 'rgba(186, 214, 245, 0.22)';
  const playedColor = '#38BDF8';
  const activeTipColor = '#BAE6FD';

  ctx.shadowBlur = 0;
  ctx.fillStyle = unplayedColor;
  for (let i = playedIdx + 1; i < WAVE_COUNT; i++) {
    let amp = profile[i];
    if (hasBins) {
      const dist = i - playedIdx;
      if (dist <= 5) {
        const fft = bins[(i * 2) % Math.min(32, bins.length)] / 255;
        amp = clamp(amp * (0.9 + fft * 0.25 * (1 - dist / 6)), 0.14, 0.96);
      }
    }
    const barH = Math.max(4 * dpr, amp * h * 0.82);
    fillPill(ctx, i * step + barOffset, midY - barH * 0.5, barW, barH);
  }

  if (playedIdx >= 0) {
    const maxI = Math.min(WAVE_COUNT - 1, playedIdx);
    const tailStart = Math.max(0, maxI - 6);

    ctx.fillStyle = playedColor;
    ctx.shadowColor = 'rgba(56, 189, 248, 0.55)';
    ctx.shadowBlur = 5 * dpr;
    for (let i = 0; i < tailStart; i++) {
      const barH = Math.max(4 * dpr, profile[i] * h * 0.82);
      fillPill(ctx, i * step + barOffset, midY - barH * 0.5, barW, barH);
    }

    for (let i = tailStart; i <= maxI; i++) {
      let amp = profile[i];
      if (hasBins) {
        const fft = bins[(i * 2) % Math.min(32, bins.length)] / 255;
        amp = clamp(amp * (0.8 + fft * 0.45 + level * 0.16), 0.16, 0.98);
      }
      const heat = (i - tailStart + 1) / Math.max(1, maxI - tailStart + 1);
      ctx.fillStyle = heat > 0.65 ? activeTipColor : playedColor;
      ctx.shadowBlur = (heat > 0.65 ? 9 : 5) * dpr;
      const barH = Math.max(5 * dpr, amp * h * 0.86);
      fillPill(ctx, i * step + barOffset, midY - barH * 0.5, barW, barH);
    }
    ctx.shadowBlur = 0;
  }

  // Luminous playhead needle
  if (progress > 0) {
    const px = clamp(w * progress, 0, w - 1.5 * dpr);
    ctx.fillStyle = '#F59E0B';
    ctx.shadowColor = 'rgba(245, 158, 11, 0.8)';
    ctx.shadowBlur = 6 * dpr;
    fillPill(ctx, px, 2 * dpr, 1.8 * dpr, h - 4 * dpr);
    ctx.shadowBlur = 0;
  }

  // Precision 1.5px hover cursor needle
  if (hoverRatio !== null) {
    const hx = clamp(w * hoverRatio, 0, w - 1.5 * dpr);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fillRect(hx, 0, 1.5 * dpr, h);
  }
}

// Launch Warm Amber star particle flying from like trigger to top-right ★ counter
function launchStarParticle(sourceEl) {
  if (prefersReducedMotion()) return;
  const target = document.getElementById('filterStarred');
  if (!target) return;
  const sRect = sourceEl?.getBoundingClientRect?.();
  const tRect = target.getBoundingClientRect();
  const startX = sRect ? sRect.left + sRect.width * 0.5 : window.innerWidth * 0.5;
  const startY = sRect ? sRect.top + sRect.height * 0.5 : window.innerHeight * 0.6;
  const endX = tRect.left + tRect.width * 0.5;
  const endY = tRect.top + tRect.height * 0.5;

  const p = document.createElement('span');
  p.className = 'star-fly-particle';
  p.textContent = '★';
  p.style.left = `${startX}px`;
  p.style.top = `${startY}px`;
  document.body.appendChild(p);

  const dx = endX - startX;
  const dy = endY - startY;
  const anim = p.animate([
    { transform: 'translate(-50%, -50%) scale(0.7)', opacity: 1 },
    { transform: `translate(calc(-50% + ${(dx * 0.55).toFixed(1)}px), calc(-50% + ${(dy * 0.35 - 48).toFixed(1)}px)) scale(1.25)`, opacity: 0.95, offset: 0.55 },
    { transform: `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px)) scale(0.6)`, opacity: 0 }
  ], { duration: 520, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });

  anim.onfinish = () => {
    p.remove();
    target.classList.remove('star-pop');
    void target.offsetWidth;
    target.classList.add('star-pop');
    setTimeout(() => target.classList.remove('star-pop'), 340);
  };
}

export function createSwipeDeck(store, callbacks) {
  const { state } = store;
  const deckStage = document.getElementById('deckStage');
  const deckStack = document.getElementById('deckStack');
  const btnUndo = document.getElementById('btnDeckUndo');
  const btnPass = document.getElementById('btnDeckPass');
  const btnLike = document.getElementById('btnDeckLike');

  let loopTimer = null;
  let lastProgress = 0;
  let userPausedManually = false;
  let topCardRef = null;
  let activeSpringRaf = null;
  let promoteSpringRaf = null;
  let flyingAnimations = new Set();

  const canvasRO = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver((entries) => {
        for (const entry of entries) {
          const cv = entry.target;
          measureCanvas(cv);
          const item = cv._item;
          if (item) drawWaveCanvas(cv, item, state.playingId === item.id ? lastProgress : 0, null, 0, cv._hoverRatio ?? null);
        }
      })
    : null;

  function cancelLoopTimer() {
    if (loopTimer !== null) { clearTimeout(loopTimer); loopTimer = null; }
  }

  function cancelActiveSpring() {
    if (activeSpringRaf !== null) { cancelAnimationFrame(activeSpringRaf); activeSpringRaf = null; }
  }

  function cancelPromoteSpring() {
    if (promoteSpringRaf !== null) { cancelAnimationFrame(promoteSpringRaf); promoteSpringRaf = null; }
  }

  function cancelPendingSwipe() {
    cancelLoopTimer();
    cancelActiveSpring();
    cancelPromoteSpring();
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
    [btnLike, btnPass].forEach((b) => {
      if (b) { b.style.transform = ''; b.classList.remove('is-lit'); }
    });
    if (deckStage) deckStage.removeAttribute('data-glow');
  }

  function updateDockFeedback(likeRatio, passRatio) {
    if (btnLike) {
      btnLike.classList.toggle('is-lit', likeRatio > 0.08);
      btnLike.style.transform = likeRatio > 0.02 ? `translate3d(0,0,0) scale(${(1 + 0.06 * likeRatio).toFixed(3)})` : '';
    }
    if (btnPass) {
      btnPass.classList.toggle('is-lit', passRatio > 0.08);
      btnPass.style.transform = passRatio > 0.02 ? `translate3d(0,0,0) scale(${(1 + 0.05 * passRatio).toFixed(3)})` : '';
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
    const studioBadge = item.dnsmos >= 4.0 ? '<span class="sc-lossless-badge" title="高音质母带级 (DNSMOS ≥ 4.0)">Studio</span>' : '';
    const durFormatted = fmtSec(item.duration_ms, 1);
    const idxNum = (state.deckCursor + depth + 1).toLocaleString();
    const totalNum = state.filteredCount.toLocaleString();

    const styleParts = [
      `<button class="sc-style-tag" type="button" data-deck-filter="emotion" data-val="${item.emotion}" title="只看此情绪">${item.emotion}</button>`,
      `<span class="sc-style-tag">${item.voiceName}</span>`,
      item.suffix ? `<span class="sc-style-tag">${item.suffix}</span>` : ''
    ].filter(Boolean).join('<span class="sc-style-sep">/</span>');

    card.innerHTML = `
      <i class="sc-screw tl" aria-hidden="true"></i>
      <i class="sc-screw tr" aria-hidden="true"></i>
      <i class="sc-screw bl" aria-hidden="true"></i>
      <i class="sc-screw br" aria-hidden="true"></i>

      <div class="sc-header">
        <div class="sc-identity">
          <span class="sc-led-jewel" aria-hidden="true" title="播放状态指示灯"></span>
          <div class="sc-title">${item.title}</div>
        </div>
        <div class="sc-header-right">
          <div class="sc-header-meta">
            ${studioBadge}
            <button class="sc-spec-btn" type="button" data-deck-action="spec" title="查看声学参数与编号" aria-label="声学参数">i</button>
          </div>
          <div class="swipe-stamp stamp-like" aria-hidden="true">★ 贴星</div>
          <div class="swipe-stamp stamp-pass" aria-hidden="true">× 跳过</div>
          <div class="swipe-stamp stamp-sim" aria-hidden="true">↑ 相似 16</div>
        </div>
      </div>

      <div class="sc-spec-popover" data-spec-popover>
        <div class="sc-sp-cell"><small>基频 F0</small><strong>${item.f0} Hz</strong></div>
        <div class="sc-sp-cell"><small>表现力</small><strong>${item.dyn}</strong></div>
        <div class="sc-sp-cell"><small>复刻推荐</small><strong>${item.cr} / 100</strong></div>
        <div class="sc-sp-cell"><small>纯净度 MOS</small><strong>${item.dnsmos}</strong></div>
        <div class="sc-sp-cell"><small>编号</small><strong>#${item.code}</strong></div>
        <div class="sc-sp-cell"><small>出处年份</small><strong>${item.platform} ${item.year}</strong></div>
      </div>

      <div class="sc-lyrics-stage">
        <div class="sc-paper-well">
          <div class="sc-meta-row">
            <button class="sc-creator-pill" type="button" data-deck-filter="creator" data-val="${item.sourceEntity}" title="只看此来源">
              <i class="sc-creator-swatch" aria-hidden="true"></i>
              <span>${item.sourceEntity}</span>
            </button>
            <div class="sc-style-list">${styleParts}</div>
          </div>
          <div class="sc-prompt">${buildLyricsHtml(item.prompt_text)}</div>
          <div class="sc-unlock-tip ${awaiting ? '' : 'hidden'}">轻点卡片或按空格开启试听</div>
        </div>
      </div>

      <div class="sc-transport">
        <div class="sc-wave-row">
          <button class="sc-center-play ${awaiting ? 'is-awaiting' : ''}" type="button" data-deck-action="play" aria-label="${isPlaying ? '暂停' : '播放'}">
            <span class="sc-play-halo" aria-hidden="true"></span>
            <span class="sc-play-icon">${isPlaying ? PAUSE_SVG : PLAY_SVG}</span>
          </button>
          <div class="sc-wave-col">
            <div class="sc-wave-wrap" title="滑动预览并点击跳转播放位置">
              <canvas class="sc-wave-canvas"></canvas>
              <div class="sc-scrub-tip">00.0s / ${durFormatted}</div>
            </div>
            <div class="sc-wave-ticks tabular">
              <span class="sc-tick-cur">00.0s</span>
              <span>${durFormatted}</span>
            </div>
          </div>
        </div>
        <div class="sc-sub-actions">
          <span class="sc-counter tabular">${item.sourceCategory}${isStarred ? ` · ★ ${sc}` : ''} · ${idxNum}<span class="sc-slash">/</span>${totalNum}</span>
          <div class="sc-sub-links">
            <button type="button" data-deck-action="copy">复制台词</button>
            <button type="button" data-deck-action="cluster">${dimText}相似 16 ↑</button>
          </div>
        </div>
      </div>
    `;

    const canvas = card.querySelector('.sc-wave-canvas');
    canvas._item = item;
    canvas._hoverRatio = null;
    card._refs = {
      id: item.id,
      item,
      durFormatted,
      headerMeta: card.querySelector('.sc-header-meta'),
      playBtn: card.querySelector('.sc-center-play'),
      playIcon: card.querySelector('.sc-play-icon'),
      playHalo: card.querySelector('.sc-play-halo'),
      unlockTip: card.querySelector('.sc-unlock-tip'),
      tickCur: card.querySelector('.sc-tick-cur'),
      scrubTip: card.querySelector('.sc-scrub-tip'),
      waveWrap: card.querySelector('.sc-wave-wrap'),
      waveCanvas: canvas,
      likeStamp: card.querySelector('.stamp-like'),
      passStamp: card.querySelector('.stamp-pass'),
      simStamp: card.querySelector('.stamp-sim'),
      specBtn: card.querySelector('[data-deck-action="spec"]'),
      specPopover: card.querySelector('[data-spec-popover]'),
      lySegs: card.querySelectorAll('.ly-seg'),
      lastActive: isPlaying,
      lastTickStr: '00.0s',
      lastProgress: -1,
      lastSpokenIdx: -1
    };

    if (canvasRO) canvasRO.observe(canvas);
    requestAnimationFrame(() => {
      measureCanvas(canvas);
      drawWaveCanvas(canvas, item, isPlaying ? lastProgress : 0);
    });
    return card;
  }

  function syncLyricsProgress(r, progress, active) {
    const segs = r?.lySegs;
    if (!segs || segs.length === 0) return;
    const spokenIdx = active ? Math.floor(progress * segs.length) : -1;
    if (spokenIdx === r.lastSpokenIdx) return;
    r.lastSpokenIdx = spokenIdx;
    for (let i = 0; i < segs.length; i++) {
      segs[i].classList.toggle('is-spoken', active && i <= spokenIdx);
    }
  }

  function cleanupCard(card) {
    if (!card) return;
    if (canvasRO && card._refs?.waveCanvas) canvasRO.unobserve(card._refs.waveCanvas);
    if (card.parentNode === deckStack) card.remove();
  }

  function renderEmptyCard() {
    topCardRef = null;
    deckStack.innerHTML = '<div class="swipe-card depth-0" style="align-items:center;justify-content:center;cursor:default;"><div style="font-size:14px;color:var(--ink-muted);">已浏览完当前筛选池全部声音</div></div>';
  }

  // Deterministic Rail Fly-Out
  function animateFlyOut(card, startX, vxPxPerSec, startOpacity = 1) {
    if (!card || prefersReducedMotion()) {
      cleanupCard(card);
      if (!deckStack.querySelector('.swipe-card.depth-0')) renderEmptyCard();
      return;
    }

    let x = startX;
    let vx = vxPxPerSec;
    let opacity = startOpacity;
    let lastT = performance.now();
    const token = {};
    flyingAnimations.add(token);

    const step = (now) => {
      if (!flyingAnimations.has(token)) return;
      const dt = Math.min(0.032, Math.max(0.001, (now - lastT) / 1000));
      lastT = now;

      const dir = vx >= 0 ? 1 : -1;
      vx += dir * 680 * dt;
      x += vx * dt;
      const y = horizontalRailY(x);
      const rot = horizontalRailRot(x, 10);
      opacity = Math.max(0, startOpacity - Math.max(0, Math.abs(x) - 160) / 360);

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

  // Interruptible Fluid Interfaces 3-layer stack promotion
  function promoteStackInPlace(dragProgress = 0) {
    cancelPromoteSpring();
    const p = clamp(dragProgress, 0, 1);
    const next1 = deckStack.querySelector('.swipe-card.depth-1');
    const next2 = deckStack.querySelector('.swipe-card.depth-2');

    if (next1) {
      next1.classList.remove('depth-1');
      next1.classList.add('depth-0');
      next1.style.transition = 'none';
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
      next2.style.transition = 'none';
    }

    const newBackItem = getDeckItem(2);
    if (newBackItem) {
      deckStack.insertBefore(buildCardElement(newBackItem, 2), deckStack.firstChild);
    }

    if (prefersReducedMotion()) {
      if (next1) { next1.style.transform = ''; next1.style.opacity = ''; next1.style.removeProperty('--depth-content-op'); next1.style.transition = ''; }
      if (next2) { next2.style.transform = ''; next2.style.opacity = ''; next2.style.removeProperty('--depth-content-op'); next2.style.transition = ''; }
      return;
    }

    const s1 = next1 ? {
      y: next1._promo?.y ?? 12 * (1 - p),
      scale: next1._promo?.scale ?? (0.95 + 0.05 * p),
      contentOp: next1._promo?.contentOp ?? (0.45 + 0.55 * p),
      vy: next1._promo?.vy ?? 0,
      vScale: next1._promo?.vScale ?? 0,
      vCOp: 0
    } : null;

    const s2 = next2 ? {
      y: next2._promo?.y ?? (23 - 11 * p),
      scale: next2._promo?.scale ?? (0.90 + 0.05 * p),
      opacity: next2._promo?.opacity ?? (0.72 + 0.28 * p),
      vy: next2._promo?.vy ?? 0,
      vScale: next2._promo?.vScale ?? 0,
      vOp: 0
    } : null;

    let lastT = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - lastT) / 1000));
      lastT = now;
      let settled = true;

      if (next1 && s1 && next1.parentNode === deckStack) {
        [s1.y, s1.vy] = stepSpring(s1.y, s1.vy, 0, dt, 320, 30);
        [s1.scale, s1.vScale] = stepSpring(s1.scale, s1.vScale, 1, dt, 320, 30);
        [s1.contentOp, s1.vCOp] = stepSpring(s1.contentOp, s1.vCOp, 1, dt, 320, 30);
        next1._promo = s1;
        next1.style.transform = `translate3d(0, ${s1.y.toFixed(2)}px, 0) scale(${s1.scale.toFixed(4)})`;
        next1.style.setProperty('--depth-content-op', clamp(s1.contentOp, 0.45, 1).toFixed(3));
        if (Math.abs(s1.y) > 0.2 || Math.abs(1 - s1.scale) > 0.001 || Math.abs(s1.vy) > 1.5) settled = false;
      }

      if (next2 && s2 && next2.parentNode === deckStack) {
        [s2.y, s2.vy] = stepSpring(s2.y, s2.vy, 12, dt, 320, 30);
        [s2.scale, s2.vScale] = stepSpring(s2.scale, s2.vScale, 0.95, dt, 320, 30);
        [s2.opacity, s2.vOp] = stepSpring(s2.opacity, s2.vOp, 1, dt, 320, 30);
        next2._promo = s2;
        next2.style.transform = `translate3d(0, ${s2.y.toFixed(2)}px, 0) scale(${s2.scale.toFixed(4)})`;
        next2.style.opacity = clamp(s2.opacity, 0, 1).toFixed(3);
        if (Math.abs(s2.y - 12) > 0.2 || Math.abs(0.95 - s2.scale) > 0.001 || Math.abs(s2.vy) > 1.5) settled = false;
      }

      if (settled) {
        if (next1) { next1.style.transform = ''; next1.style.opacity = ''; next1.style.removeProperty('--depth-content-op'); next1.style.transition = ''; next1._promo = null; }
        if (next2) { next2.style.transform = ''; next2.style.opacity = ''; next2.style.transition = ''; next2._promo = null; }
        promoteSpringRaf = null;
        return;
      }
      promoteSpringRaf = requestAnimationFrame(tick);
    };
    promoteSpringRaf = requestAnimationFrame(tick);
  }

  function commitSwipe(direction, physics = null) {
    if (state.viewMode !== 'swipe') return;
    const item = getDeckItem(0);
    if (!item) return;
    cancelLoopTimer();
    cancelActiveSpring();
    cancelPromoteSpring();
    resetDockFeedback();

    const topCard = topCardRef || deckStack.querySelector('.swipe-card.depth-0');
    const prevStarred = state.starSync.myStarred.has(item.id);
    const epochBefore = state.filterEpoch;
    const cursorBefore = state.deckCursor;

    if (direction === 'like') {
      foley.like();
      if (!prevStarred) {
        state.starSync.toggle(item);
        launchStarParticle(physics?.fromGesture ? topCard : btnLike);
      }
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
        if (topCard._refs?.headerMeta) topCard._refs.headerMeta.style.opacity = '0';
        const stamp = direction === 'like' ? topCard._refs?.likeStamp : topCard._refs?.passStamp;
        if (stamp) stamp.style.opacity = '1';
      }
      topCard.classList.remove('depth-0', 'is-dragging', 'is-nudging', 'is-playing-card');
      topCard.style.transition = 'none';
      topCard.style.pointerEvents = 'none';
      topCard.style.zIndex = '5';

      const dx = physics?.dx ?? 0;
      const minVx = direction === 'like' ? 1280 : -1280;
      const rawVx = (physics?.vx ?? 0) * 1000;
      const vx = direction === 'like' ? Math.max(minVx, rawVx) : Math.min(minVx, rawVx);
      const dragProgress = physics?.fromGesture ? clamp(Math.abs(dx) / DEPTH_DRAG_RANGE, 0, 1) : 0;
      const startOpacity = direction === 'pass' && physics?.fromGesture ? 0.88 : 1;

      promoteStackInPlace(dragProgress);
      animateFlyOut(topCard, dx, vx, startOpacity);
    } else {
      promoteStackInPlace(0);
    }

    playTopCard();
  }

  function undoSwipe() {
    if (state.viewMode !== 'swipe' || state.deckHistory.length === 0) return;
    cancelLoopTimer();
    cancelActiveSpring();
    cancelPromoteSpring();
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
    if (old1) { old1.classList.remove('depth-1'); old1.classList.add('depth-2'); old1.style.transform = ''; old1.style.opacity = ''; old1.style.removeProperty('--depth-content-op'); }
    if (old0) {
      if (!old0.dataset.id) cleanupCard(old0);
      else { old0.classList.remove('depth-0', 'is-playing-card'); old0.classList.add('depth-1'); old0.style.transform = ''; old0.style.opacity = ''; old0.style.removeProperty('--depth-content-op'); }
    }

    const restored = buildCardElement(item, 0);
    attachGestures(restored, item);
    deckStack.appendChild(restored);
    topCardRef = restored;

    if (!prefersReducedMotion()) {
      let x = last.action === 'like' ? 420 : -420;
      let vx = 0;
      let opacity = 0.25;
      restored.style.transition = 'none';
      restored.style.transform = `translate3d(${x}px, ${horizontalRailY(x).toFixed(1)}px, 0) rotate(${horizontalRailRot(x, 8).toFixed(2)}deg)`;
      restored.style.opacity = String(opacity);
      let lastT = performance.now();

      const flyIn = (now) => {
        const dt = Math.min(0.032, Math.max(0.001, (now - lastT) / 1000));
        lastT = now;
        [x, vx] = stepSpring(x, vx, 0, dt, 320, 30);
        opacity = Math.min(1, opacity + dt * 6.5);
        restored.style.transform = `translate3d(${x.toFixed(2)}px, ${horizontalRailY(x).toFixed(2)}px, 0) rotate(${horizontalRailRot(x, 8).toFixed(2)}deg)`;
        restored.style.opacity = opacity.toFixed(3);
        if (Math.abs(x) < 0.35 && Math.abs(vx) < 2) {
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
    showToast({ icon: 'undo', prefix: '已撤回至', highlight: item.title });
  }

  function resetParallax() {
    const next1 = deckStack.querySelector('.swipe-card.depth-1');
    const next2 = deckStack.querySelector('.swipe-card.depth-2');
    if (next1) { next1.style.transition = ''; next1.style.transform = ''; next1.style.opacity = ''; next1.style.removeProperty('--depth-content-op'); next1._promo = null; }
    if (next2) { next2.style.transition = ''; next2.style.transform = ''; next2.style.opacity = ''; next2._promo = null; }
    resetDockFeedback();
  }

  function clearUnlockHint() {
    deckStack.querySelectorAll('.sc-center-play.is-awaiting').forEach((el) => el.classList.remove('is-awaiting'));
    deckStack.querySelectorAll('.sc-unlock-tip').forEach((el) => el.classList.add('hidden'));
  }

  function redrawWaves() {
    deckStack.querySelectorAll('.swipe-card').forEach((card) => {
      const r = card._refs;
      if (r?.waveCanvas && r?.item) {
        drawWaveCanvas(r.waveCanvas, r.item, state.playingId === r.id ? lastProgress : 0, null, 0, r.waveCanvas._hoverRatio ?? null);
      }
    });
  }

  function attachGestures(card, item) {
    if (card.dataset.gesturesBound === '1') return;
    card.dataset.gesturesBound = '1';

    const r = card._refs;
    const velTracker = createVelocityTracker(75);
    let startX = 0, startY = 0, dx = 0, dy = 0, targetDx = 0, targetDy = 0;
    let dragAxis = null;
    let dragging = false, moved = false, scrubbing = false, scrubRatio = 0;
    let crossedDetent = null;
    let dragRaf = null;
    let cachedNext1 = null, cachedNext2 = null;
    let cachedWaveRect = null;

    const previewScrubUI = (clientX, isDragScrub = true) => {
      if (!r.waveCanvas) return;
      const rect = cachedWaveRect || r.waveCanvas.getBoundingClientRect();
      const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 0.98);
      if (isDragScrub) scrubRatio = ratio;
      r.waveCanvas._hoverRatio = ratio;
      const timeText = fmtSec(item.duration_ms, ratio);
      if (isDragScrub && r.tickCur && r.lastTickStr !== timeText) {
        r.tickCur.textContent = timeText;
        r.lastTickStr = timeText;
      }
      if (r.scrubTip) {
        r.scrubTip.textContent = `${timeText} / ${r.durFormatted}`;
        r.scrubTip.style.left = `${(ratio * 100).toFixed(1)}%`;
      }
      const baseProg = isDragScrub ? ratio : (state.playingId === item.id ? lastProgress : 0);
      drawWaveCanvas(r.waveCanvas, item, baseProg, null, 0, ratio);
      if (isDragScrub) syncLyricsProgress(r, ratio, true);
    };

    if (r.waveWrap) {
      r.waveWrap.addEventListener('pointermove', (e) => {
        if (scrubbing || dragging || e.pointerType === 'touch') return;
        r.waveWrap.classList.add('is-hovering');
        previewScrubUI(e.clientX, false);
      });
      r.waveWrap.addEventListener('pointerleave', () => {
        if (scrubbing) return;
        r.waveWrap.classList.remove('is-hovering');
        if (r.waveCanvas) {
          r.waveCanvas._hoverRatio = null;
          drawWaveCanvas(r.waveCanvas, item, state.playingId === item.id ? lastProgress : 0);
        }
      });
    }

    const renderDragFrame = () => {
      dragRaf = null;
      if (!dragging) return;
      dx = targetDx;
      dy = targetDy;

      const rot = dragAxis === 'x' ? horizontalRailRot(dx, 5) : 0;
      card.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) rotate(${rot.toFixed(2)}deg)`;

      const threshX = window.innerWidth <= 640 ? 64 : 88;
      const threshY = window.innerWidth <= 640 ? 64 : 84;
      const likeRatio = dragAxis === 'x' && dx > 20 ? Math.min(1, (dx - 20) / (threshX - 20)) : 0;
      const passRatio = dragAxis === 'x' && dx < -20 ? Math.min(1, (-dx - 20) / (threshX - 20)) : 0;
      const simRatio  = dragAxis === 'y' && dy < -20 ? Math.min(1, (-dy - 20) / (threshY - 20)) : 0;

      card.style.opacity = passRatio > 0 ? (1 - 0.12 * passRatio).toFixed(3) : '1';

      const activeStampRatio = Math.max(likeRatio, passRatio, simRatio);
      if (r.headerMeta) r.headerMeta.style.opacity = (1 - activeStampRatio).toFixed(3);
      r.likeStamp.style.opacity = likeRatio.toFixed(3);
      r.passStamp.style.opacity = passRatio.toFixed(3);
      r.simStamp.style.opacity  = simRatio.toFixed(3);
      updateDockFeedback(likeRatio, passRatio);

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

      const railDist = dragAxis === 'x' ? Math.abs(dx) : Math.max(0, -dy);
      const p = clamp(railDist / DEPTH_DRAG_RANGE, 0, 1);
      if (cachedNext1) {
        const y1 = 12 * (1 - p);
        const sc1 = 0.95 + 0.05 * p;
        const cop1 = 0.45 + 0.55 * p;
        cachedNext1._promo = { y: y1, scale: sc1, contentOp: cop1, vy: 0, vScale: 0 };
        cachedNext1.style.transition = 'none';
        cachedNext1.style.transform = `translate3d(0, ${y1.toFixed(2)}px, 0) scale(${sc1.toFixed(4)})`;
        cachedNext1.style.setProperty('--depth-content-op', cop1.toFixed(3));
      }
      if (cachedNext2) {
        const y2 = 23 - 11 * p;
        const sc2 = 0.90 + 0.05 * p;
        const op2 = 0.72 + 0.28 * p;
        cachedNext2._promo = { y: y2, scale: sc2, opacity: op2, vy: 0, vScale: 0 };
        cachedNext2.style.transition = 'none';
        cachedNext2.style.transform = `translate3d(0, ${y2.toFixed(2)}px, 0) scale(${sc2.toFixed(4)})`;
        cachedNext2.style.opacity = op2.toFixed(3);
      }
    };

    const springBackCard = (initVxPxMs = 0, initVyPxMs = 0, axis = dragAxis) => {
      crossedDetent = null;
      if (r.headerMeta) r.headerMeta.style.opacity = '1';
      r.likeStamp.style.opacity = '0';
      r.passStamp.style.opacity = '0';
      r.simStamp.style.opacity = '0';
      card.style.opacity = '';
      resetDockFeedback();

      if (prefersReducedMotion() || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)) {
        card.style.transform = '';
        resetParallax();
        return;
      }

      cancelActiveSpring();
      card.style.transition = 'none';
      let curX = dx, curY = dy;
      let vx = axis === 'x' ? clamp(initVxPxMs * 1000, -1600, 1600) : 0;
      let vy = axis === 'y' ? clamp(initVyPxMs * 1000, -1600, 1600) : 0;
      let lastT = performance.now();
      const n1 = cachedNext1 || deckStack.querySelector('.swipe-card.depth-1');
      const n2 = cachedNext2 || deckStack.querySelector('.swipe-card.depth-2');

      const tick = (now) => {
        const dt = Math.min(0.032, Math.max(0.001, (now - lastT) / 1000));
        lastT = now;

        if (axis === 'x') {
          [curX, vx] = stepSpring(curX, vx, 0, dt, 320, 30);
          curY = horizontalRailY(curX);
        } else {
          curX = 0;
          [curY, vy] = stepSpring(curY, vy, 0, dt, 320, 30);
        }

        const rot = axis === 'x' ? horizontalRailRot(curX, 5) : 0;
        card.style.transform = `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0) rotate(${rot.toFixed(2)}deg)`;
        const railDist = axis === 'x' ? Math.abs(curX) : Math.max(0, -curY);
        const p = clamp(railDist / DEPTH_DRAG_RANGE, 0, 1);
        if (n1) {
          n1.style.transform = `translate3d(0, ${(12 * (1 - p)).toFixed(2)}px, 0) scale(${(0.95 + 0.05 * p).toFixed(4)})`;
          n1.style.setProperty('--depth-content-op', (0.45 + 0.55 * p).toFixed(3));
        }
        if (n2) {
          n2.style.transform = `translate3d(0, ${(23 - 11 * p).toFixed(2)}px, 0) scale(${(0.90 + 0.05 * p).toFixed(4)})`;
          n2.style.opacity = (0.72 + 0.28 * p).toFixed(3);
        }

        const settled = axis === 'x'
          ? (Math.abs(curX) < 0.3 && Math.abs(vx) < 2)
          : (Math.abs(curY) < 0.3 && Math.abs(vy) < 2);
        if (settled) {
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
      if (e.target.closest('[data-deck-filter]') || e.target.closest('[data-deck-action]') || e.target.closest('[data-spec-popover]')) return;
      audioEngine.ensureContext();
      cancelActiveSpring();
      cancelPromoteSpring();

      if (e.target.closest('.sc-wave-wrap')) {
        e.stopPropagation();
        scrubbing = true;
        cachedWaveRect = r.waveCanvas.getBoundingClientRect();
        r.waveWrap?.classList.add('is-scrubbing');
        previewScrubUI(e.clientX, true);
        try { card.setPointerCapture(e.pointerId); } catch (_) {}
        return;
      }

      card.style.opacity = '1';
      card.style.removeProperty('--depth-content-op');
      card._promo = null;

      dragging = true; moved = false; crossedDetent = null; dragAxis = null;
      startX = e.clientX; startY = e.clientY;
      dx = 0; dy = 0; targetDx = 0; targetDy = 0;
      velTracker.reset(e.clientX, e.clientY, performance.now());
      cachedNext1 = deckStack.querySelector('.swipe-card.depth-1');
      cachedNext2 = deckStack.querySelector('.swipe-card.depth-2');
      card.classList.add('is-dragging');
      card.classList.remove('is-nudging');
      try { card.setPointerCapture(e.pointerId); } catch (_) {}
    });

    card.addEventListener('pointermove', (e) => {
      if (scrubbing) { previewScrubUI(e.clientX, true); return; }
      if (!dragging) return;
      const rawDx = e.clientX - startX;
      const rawDy = e.clientY - startY;
      velTracker.add(e.clientX, e.clientY, performance.now());

      if (!dragAxis) {
        if (Math.abs(rawDx) < 8 && Math.abs(rawDy) < 8) return;
        dragAxis = Math.abs(rawDx) >= Math.abs(rawDy) ? 'x' : 'y';
        moved = true;
      }

      if (dragAxis === 'x') {
        targetDx = rawDx;
        targetDy = horizontalRailY(rawDx);
      } else {
        targetDx = 0;
        if (rawDy < 0) {
          targetDy = rawDy < -96 ? -96 + (rawDy + 96) * 0.25 : rawDy;
        } else {
          targetDy = Math.min(22, rawDy * 0.14);
        }
      }

      if (!dragRaf) dragRaf = requestAnimationFrame(renderDragFrame);
    });

    const finishPointer = (e, cancelled = false) => {
      if (scrubbing) {
        scrubbing = false;
        cachedWaveRect = null;
        r.waveWrap?.classList.remove('is-scrubbing');
        if (!cancelled) {
          foley.detent();
          playTopCard(scrubRatio);
        }
        return;
      }
      if (!dragging) return;
      dragging = false;
      if (dragRaf) { cancelAnimationFrame(dragRaf); dragRaf = null; }
      dx = targetDx;
      dy = targetDy;
      const lockedAxis = dragAxis;
      card.classList.remove('is-dragging');

      const { vx, vy } = velTracker.get();
      const threshX = window.innerWidth <= 640 ? 64 : 88;
      const threshY = window.innerWidth <= 640 ? 64 : 84;
      const flickRight = !cancelled && lockedAxis === 'x' && (dx > threshX || (dx > 28 && vx > 0.55));
      const flickLeft  = !cancelled && lockedAxis === 'x' && (dx < -threshX || (dx < -28 && vx < -0.55));
      const flickUp    = !cancelled && lockedAxis === 'y' && (dy < -threshY || (dy < -32 && vy < -0.55));

      if (flickRight) {
        commitSwipe('like', { fromGesture: true, dx, vx });
      } else if (flickLeft) {
        commitSwipe('pass', { fromGesture: true, dx, vx });
      } else if (flickUp) {
        foley.detent();
        springBackCard(0, vy, 'y');
        callbacks.onOpenSimilar(item.id);
      } else {
        if (!moved && !cancelled && !e.target.closest('button')) {
          if (r.specPopover?.classList.contains('open')) {
            r.specPopover.classList.remove('open');
            r.specBtn?.classList.remove('open');
          } else if (state.playingId === item.id && performance.now() - (state.lastUnlockAt || 0) > 260) {
            userPausedManually = true;
            state.playSource = null;
            audioEngine.stop();
          } else {
            playTopCard(0);
          }
        }
        springBackCard(vx, vy, lockedAxis || 'x');
      }
    };

    card.addEventListener('pointerup', (e) => finishPointer(e, false));
    card.addEventListener('pointercancel', (e) => finishPointer(e, true));

    card.addEventListener('click', async (e) => {
      const fBtn = e.target.closest('[data-deck-filter]');
      if (fBtn) {
        e.stopPropagation();
        foley.detent();
        callbacks.onQuickFilter(fBtn.dataset.deckFilter, fBtn.dataset.val);
        return;
      }
      const actBtn = e.target.closest('[data-deck-action]');
      if (!actBtn) return;
      e.stopPropagation();
      const act = actBtn.dataset.deckAction;
      if (act === 'play') {
        if (state.playingId === item.id) {
          userPausedManually = true;
          state.playSource = null;
          audioEngine.stop();
        } else {
          playTopCard(0);
        }
      } else if (act === 'spec') {
        foley.detent();
        const isOpen = r.specPopover?.classList.toggle('open');
        r.specBtn?.classList.toggle('open', isOpen);
      } else if (act === 'copy') {
        await copyTextSafe(item.prompt_text);
        showToast(`已复制「${item.title}」台词`);
      } else if (act === 'cluster') {
        foley.detent();
        callbacks.onOpenSimilar(item.id);
      }
    });
  }

  function render() {
    flyingAnimations.clear();
    cancelActiveSpring();
    cancelPromoteSpring();
    deckStack.querySelectorAll('.swipe-card').forEach(cleanupCard);
    deckStack.innerHTML = '';
    topCardRef = null;

    const topItem = getDeckItem(0);
    if (!topItem) {
      renderEmptyCard();
      syncUndoBadge();
      return;
    }

    for (let depth = 2; depth >= 0; depth--) {
      const it = getDeckItem(depth);
      if (!it) continue;
      const card = buildCardElement(it, depth);
      if (depth === 0) {
        attachGestures(card, it);
        topCardRef = card;
        if (!state.audioUnlocked && !prefersReducedMotion()) {
          card.classList.add('is-nudging');
        }
      }
      deckStack.appendChild(card);
    }
    syncUndoBadge();
    preloadUpcoming();
  }

  function syncAudio({ playingId, progress, level, bins }) {
    const topCard = topCardRef || deckStack.querySelector('.swipe-card.depth-0');
    if (!topCard || !topCard._refs) return;
    const r = topCard._refs;
    const active = playingId === r.id;

    if (r.lastActive !== active) {
      r.lastActive = active;
      topCard.classList.toggle('is-playing-card', active);
      if (r.playIcon) r.playIcon.innerHTML = active ? PAUSE_SVG : PLAY_SVG;
      if (r.playBtn) r.playBtn.setAttribute('aria-label', active ? '暂停' : '播放');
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
        const s = (1 + level * 0.36).toFixed(3);
        r.playHalo.style.transform = `scale(${s})`;
        r.playHalo.style.opacity = (0.18 + level * 0.38).toFixed(3);
      } else if (r.lastProgress !== 0) {
        r.playHalo.style.transform = 'scale(1)';
        r.playHalo.style.opacity = '0';
      }
    }

    const p = active ? clamp(progress, 0, 1) : 0;
    lastProgress = p;
    r.lastProgress = p;

    if (r.tickCur) {
      const nextTick = active ? fmtSec(r.item.duration_ms, p) : '00.0s';
      if (r.lastTickStr !== nextTick) {
        r.tickCur.textContent = nextTick;
        r.lastTickStr = nextTick;
      }
    }

    syncLyricsProgress(r, p, active);

    if (r.waveCanvas) {
      drawWaveCanvas(r.waveCanvas, r.item, p, active ? bins : null, active ? level : 0, r.waveCanvas._hoverRatio ?? null);
    }
  }

  btnUndo?.addEventListener('click', undoSwipe);
  btnPass?.addEventListener('click', () => commitSwipe('pass'));
  btnLike?.addEventListener('click', () => commitSwipe('like'));

  return {
    render, playTopCard, commitSwipe, undoSwipe, syncAudio, redrawWaves,
    syncUndoBadge, cancelPendingSwipe, clearUnlockHint, getDeckItem,
    setManualPause: (v) => { userPausedManually = v; if (v) cancelLoopTimer(); }
  };
}
