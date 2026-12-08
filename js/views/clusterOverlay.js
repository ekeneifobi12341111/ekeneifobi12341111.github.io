import { audioEngine } from '../audio/audioEngine.js';
import { PLAY_SVG, STOP_SVG, STAR_OUTLINE_SVG, STAR_FILLED_SVG, showToast, prefersReducedMotion } from '../utils/dom.js';
import { stepSpring } from '../utils/spring.js';

const RING_OFFSETS = [
  [-1, -1], [0, -1], [1, -1],
  [1, 0],            [-1, 0],
  [-1, 1],  [0, 1],  [1, 1],
  [0, -2], [2, 0], [0, 2], [-2, 0],
  [-1, -2], [1, -2], [2, -1], [-2, 1]
];

export function createClusterOverlay(store, grid, callbacks) {
  const { state, getNeighbors } = store;
  const overlay = document.getElementById('clusterOverlay');
  const gridCanvas = document.getElementById('gridCanvas');
  const viewport = document.getElementById('viewport');

  let bodies = [];
  let bodyMap = new Map();
  let springRaf = null;
  let pointerOffset = { x: 0, y: 0 };

  function stopSpring() { if (springRaf) { cancelAnimationFrame(springRaf); springRaf = null; } }

  function runSpring(onSettled) {
    stopSpring();

    if (prefersReducedMotion()) {
      for (const b of bodies) {
        b.x = b.tx; b.y = b.ty; b.s = b.ts; b.o = b.to;
        b.vx = 0; b.vy = 0; b.vs = 0;
        b.el.style.transform = `translate3d(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px, 0) scale(${b.s.toFixed(3)})`;
        b.el.style.opacity = String(b.o);
      }
      if (onSettled) onSettled();
      return;
    }

    let lastTime = performance.now();

    const step = (now) => {
      const dtSec = Math.min(0.032, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      let moving = false;
      const anchor = bodies[0];
      const anchorCx = anchor ? anchor.x + anchor.halfW : 0;
      const anchorCy = anchor ? anchor.y + anchor.halfH : 0;

      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if (now < b.startAt) { moving = true; continue; }
        const px = pointerOffset.x * b.parallax;
        const py = pointerOffset.y * b.parallax;
        const tx = b.tx + px;
        const ty = b.ty + py;

        [b.x, b.vx] = stepSpring(b.x, b.vx, tx, dtSec, 290, 24);
        [b.y, b.vy] = stepSpring(b.y, b.vy, ty, dtSec, 290, 24);
        [b.s, b.vs] = stepSpring(b.s, b.vs, b.ts, dtSec, 320, 26);
        b.o += (b.to - b.o) * Math.min(1, dtSec * 15);

        b.el.style.transform = `translate3d(${b.x.toFixed(2)}px, ${b.y.toFixed(2)}px, 0) scale(${b.s.toFixed(4)})`;
        b.el.style.opacity = Math.max(0, Math.min(1, b.o)).toFixed(3);

        if (b.line) {
          b.line.setAttribute('x1', anchorCx.toFixed(1));
          b.line.setAttribute('y1', anchorCy.toFixed(1));
          b.line.setAttribute('x2', (b.x + b.halfW).toFixed(1));
          b.line.setAttribute('y2', (b.y + b.halfH).toFixed(1));
          b.line.style.opacity = Math.max(0, Math.min(1, b.o)).toFixed(3);
        }

        if (
          Math.abs(b.vx) > 2.5 || Math.abs(b.vy) > 2.5 ||
          Math.abs(tx - b.x) > 0.3 || Math.abs(ty - b.y) > 0.3 ||
          Math.abs(b.to - b.o) > 0.015
        ) {
          moving = true;
        }
      }
      if (moving) springRaf = requestAnimationFrame(step);
      else { springRaf = null; if (onSettled) onSettled(); }
    };
    springRaf = requestAnimationFrame(step);
  }

  function dismiss(immediate = false) {
    if (immediate) {
      gridCanvas.classList.remove('is-dimmed');
      pointerOffset = { x: 0, y: 0 };
      stopSpring();
      bodies = [];
      bodyMap.clear();
      overlay.innerHTML = '';
      if (state.mode !== 'LOCKED_DETAIL') state.mode = 'IDLE';
      return;
    }
    if (state.mode === 'LOCKED_DETAIL') return;
    gridCanvas.classList.remove('is-dimmed');
    pointerOffset = { x: 0, y: 0 };
    if (bodies.length === 0) {
      stopSpring(); bodies = []; bodyMap.clear(); overlay.innerHTML = ''; state.mode = 'IDLE'; return;
    }
    const now = performance.now();
    for (const b of bodies) { b.tx = b.ox; b.ty = b.oy; b.ts = b.inView ? 1 : 0.72; b.to = 0; b.parallax = 0; b.startAt = now; }
    state.mode = 'IDLE';
    runSpring(() => { if (state.mode !== 'CLUSTERED') { bodies = []; bodyMap.clear(); overlay.innerHTML = ''; } });
  }

  function open(anchorId, anchorRect) {
    const vpRect = viewport.getBoundingClientRect();
    const { tileW, tileH } = grid.getGeometry();
    const w = Math.max(220, Math.min(tileW, 250));
    const h = tileH;
    const stepX = w + 6, stepY = h + 6;

    const minX = vpRect.left + stepX * 2 + 12;
    const maxX = vpRect.right - stepX * 2 - w - 12;
    const minY = vpRect.top + stepY * 2 + 56;
    const maxY = vpRect.bottom - stepY * 2 - h - 14;
    const cx = maxX > minX ? Math.max(minX, Math.min(maxX, anchorRect.left)) : (vpRect.left + vpRect.width / 2 - w / 2);
    const cy = maxY > minY ? Math.max(minY, Math.min(maxY, anchorRect.top)) : Math.max(minY, vpRect.top + vpRect.height / 2 - h / 2);

    stopSpring();
    overlay.innerHTML = '';
    bodies = [];
    bodyMap.clear();

    const backdrop = document.createElement('div');
    backdrop.className = 'cluster-backdrop';
    backdrop.addEventListener('click', () => dismiss(false));
    backdrop.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) > 14 || Math.abs(e.deltaX) > 14) dismiss(false);
    }, { passive: true });
    backdrop.addEventListener('mousemove', (e) => {
      if (state.mode !== 'CLUSTERED') return;
      pointerOffset.x = Math.max(-1, Math.min(1, (e.clientX - (cx + w / 2)) / (stepX * 2.5))) * 5;
      pointerOffset.y = Math.max(-1, Math.min(1, (e.clientY - (cy + h / 2)) / (stepY * 2.5))) * 5;
      if (!springRaf) runSpring();
    });
    overlay.appendChild(backdrop);

    const anchorItem = state.dataset.items[anchorId];
    const dimTitle = state.dimension === 'topic' ? `题材 · ${anchorItem.topicName}`
      : state.dimension === 'voice' ? `声线 · ${anchorItem.voiceName}`
      : `博主/来源 · ${anchorItem.sourceEntity}`;
    const pill = document.createElement('div');
    pill.className = 'cluster-status-pill';
    pill.innerHTML = `<span>${dimTitle} · TOP-16</span><button type="button" data-pill="dim">[ 切换维度 ]</button><button type="button" data-pill="close">[ ESC 返回 ]</button>`;
    pill.querySelector('[data-pill="dim"]').addEventListener('click', () => {
      if (callbacks.onSwitchDimension) callbacks.onSwitchDimension(anchorId, anchorRect);
    });
    pill.querySelector('[data-pill="close"]').addEventListener('click', () => dismiss(false));
    overlay.appendChild(pill);

    const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svgEl.setAttribute('class', 'cluster-svg');
    overlay.appendChild(svgEl);

    const now = performance.now();
    const addBody = (item, isAnchor, ox, oy, tx, ty, inView, delayMs, parallax, rank = 0, line = null) => {
      const el = document.createElement('div');
      const isPlaying = state.playingId === item.id;
      const isStarred = state.starSync.myStarred.has(item.id);
      const sc = state.starSync.starCounts[item.id] || 0;
      el.className = 'cluster-tile' + (isAnchor ? ' is-anchor' : '') + (isPlaying ? ' is-playing' : '');
      el.dataset.id = String(item.id);
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      const sub = state.dimension === 'topic' ? item.topicName : state.dimension === 'voice' ? item.voiceName : item.sourceEntity;
      const simPct = Math.max(82, 98 - rank);
      el.innerHTML = `
        <button class="tile-play-btn" type="button" data-role="play">${isPlaying ? STOP_SVG : PLAY_SVG}</button>
        <div class="tile-body" data-role="detail">
          <div class="tile-head-row">
            <div class="tile-title">${item.title}</div>
            <span class="tile-dur">${item.duration_str}</span>
          </div>
          <div class="tile-foot">
            <span class="tile-src">${item.code} · ${sub}</span>
            ${isAnchor ? '<span class="tile-meta-right">[ 详情 ]</span>' : `<button class="cluster-hop-btn" type="button" data-role="hop" title="以此条为新中心跃迁星团">${simPct}% 跃迁</button>`}
          </div>
        </div>
        <button class="tile-star-btn ${isStarred ? 'is-starred' : ''}" type="button" data-role="star">${isStarred ? STAR_FILLED_SVG : STAR_OUTLINE_SVG}${sc > 0 ? `<span>${sc}</span>` : ''}</button>
        <div class="tile-progress"></div>
      `;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target.closest('[data-role="play"]')) {
          if (state.playingId === item.id && state.playSource === 'click') { state.playSource = null; audioEngine.stop(); }
          else { state.playSource = 'click'; audioEngine.play(item); }
          return;
        }
        if (e.target.closest('[data-role="star"]')) {
          const st = state.starSync.toggle(item);
          showToast(st ? `★ 已贴小星星：${item.code}` : `☆ 已取消星标：${item.code}`);
          return;
        }
        if (e.target.closest('[data-role="hop"]')) {
          open(item.id, { left: cx, top: cy });
          return;
        }
        callbacks.onLockDetail(item.id);
      });
      if (!isAnchor) {
        el.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          open(item.id, { left: cx, top: cy });
        });
      }
      overlay.appendChild(el);
      const b = {
        id: item.id, el, line,
        playBtn: el.querySelector('.tile-play-btn'),
        starBtn: el.querySelector('.tile-star-btn'),
        progEl: el.querySelector('.tile-progress'),
        halfW: w * 0.5, halfH: h * 0.5,
        ox, oy, x: ox, y: oy, tx, ty, vx: 0, vy: 0,
        s: inView ? 1 : 0.72, ts: isAnchor ? 1.04 : 1, vs: 0,
        o: inView ? 0.95 : 0, to: 1, inView, parallax, startAt: now + delayMs
      };
      el.style.transform = `translate3d(${ox}px, ${oy}px, 0) scale(${b.s})`;
      el.style.opacity = String(b.o);
      bodies.push(b);
      bodyMap.set(item.id, b);
    };

    addBody(state.dataset.items[anchorId], true, anchorRect.left, anchorRect.top, cx, cy, true, 0, 0.25);
    const neighbors = getNeighbors(anchorId);
    for (let i = 0; i < neighbors.length; i++) {
      const nid = neighbors[i];
      const [dx, dy] = RING_OFFSETS[i];
      const existing = grid.getTileEl(nid);
      let ox = anchorRect.left, oy = anchorRect.top, inView = false;
      if (existing) {
        const r = existing.getBoundingClientRect();
        if (r.bottom >= vpRect.top && r.top <= vpRect.bottom) { ox = r.left; oy = r.top; inView = true; }
      }
      const tx = cx + dx * stepX;
      const ty = cy + dy * stepY;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', String(Math.round(anchorRect.left + w / 2)));
      line.setAttribute('y1', String(Math.round(anchorRect.top + h / 2)));
      line.setAttribute('x2', String(Math.round(ox + w / 2)));
      line.setAttribute('y2', String(Math.round(oy + h / 2)));
      line.style.opacity = '0';
      svgEl.appendChild(line);
      addBody(state.dataset.items[nid], false, ox, oy, tx, ty, inView, (i + 1) * 8, i < 8 ? 0.55 : 0.95, i + 1, line);
    }

    gridCanvas.classList.add('is-dimmed');
    state.mode = 'CLUSTERED';
    runSpring();
  }

  function syncId(id) {
    const b = bodyMap.get(id);
    if (!b) return;
    const isPlaying = state.playingId === id;
    const isStarred = state.starSync.myStarred.has(id);
    const sc = state.starSync.starCounts[id] || 0;
    b.el.classList.toggle('is-playing', isPlaying);
    if (b.playBtn) b.playBtn.innerHTML = isPlaying ? STOP_SVG : PLAY_SVG;
    if (b.starBtn) {
      b.starBtn.innerHTML = (isStarred ? STAR_FILLED_SVG : STAR_OUTLINE_SVG) + (sc > 0 ? `<span>${sc}</span>` : '');
      b.starBtn.classList.toggle('is-starred', isStarred);
    }
    if (!isPlaying && b.progEl) b.progEl.style.transform = 'scaleX(0)';
  }

  return {
    open, dismiss, syncId,
    updateProgress: (id, ratio) => {
      const b = bodyMap.get(id);
      if (b?.progEl) b.progEl.style.transform = `scaleX(${Math.max(0, Math.min(1, ratio)).toFixed(4)})`;
    }
  };
}
