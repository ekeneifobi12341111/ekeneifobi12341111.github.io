import { audioEngine } from '../audio/audioEngine.js';
import { foley } from '../audio/foley.js';
import { PLAY_SVG, STOP_SVG, triggerBlobDownload, showToast } from '../utils/dom.js';
import { buildTtsManifests, buildTtsZipPack } from '../audio/ttsExporter.js';

const BLIND_LABELS = ['声音 A', '声音 B', '声音 C', '声音 D'];

export function createAbTray(store) {
  const { state } = store;
  const dock = document.getElementById('abDock');
  const pill = document.getElementById('abPill');
  const panel = document.getElementById('abPanel');
  const listEl = document.getElementById('abList');
  const cycleBtn = document.getElementById('abCycleBtn');
  const blindBtn = document.getElementById('abBlindBtn');
  let open = false;
  let blindCycle = false;
  let blindMask = false;
  const progRefs = new Map();

  function getCandidates() {
    return Array.from(state.starSync.myStarred).slice(-4).reverse();
  }

  function render() {
    const ids = getCandidates();
    const total = state.starSync.myStarred.size;
    if (!pill || !panel || !listEl) return;

    pill.style.display = total >= 2 ? 'inline-flex' : 'none';
    pill.textContent = open ? '收起对比' : `A/B 对比 · ${total}`;
    if (total < 2) { open = false; blindCycle = false; blindMask = false; }
    panel.classList.toggle('open', open);

    if (cycleBtn) {
      cycleBtn.textContent = blindCycle ? '轮播中' : '轮播';
      cycleBtn.classList.toggle('active', blindCycle);
      cycleBtn.setAttribute('aria-pressed', String(blindCycle));
    }
    if (blindBtn) {
      blindBtn.textContent = blindMask ? '揭晓身份' : '盲测遮罩';
      blindBtn.classList.toggle('active', blindMask);
      blindBtn.setAttribute('aria-pressed', String(blindMask));
    }

    if (!open) return;
    listEl.innerHTML = '';
    progRefs.clear();
    const frag = document.createDocumentFragment();
    ids.forEach((id, idx) => {
      const item = state.dataset.items[id];
      const active = state.playingId === id;
      const row = document.createElement('div');
      row.className = 'ab-row' + (active ? ' is-playing' : '');
      row.dataset.id = String(id);
      const titleHtml = blindMask
        ? `<div class="ab-title">${BLIND_LABELS[idx] || `声音 ${idx + 1}`} <span class="ab-blind-tag">盲听中</span></div>
           <div class="ab-meta">时长 ${item.duration_str} · 按 ${idx + 1} 键瞬时切换</div>`
        : `<div class="ab-title">${item.title}</div>
           <div class="ab-meta">${item.sourceEntity} · ${item.voiceName} · ${item.f0}Hz · 复刻 ${item.cr}</div>`;
      row.innerHTML = `
        <span class="ab-key">${idx + 1}</span>
        <button class="ab-play" type="button" data-ab="play">${active ? STOP_SVG : PLAY_SVG}</button>
        <div class="ab-info">${titleHtml}</div>
        ${blindMask ? '' : '<button class="d-btn tool" type="button" data-ab="wav">WAV</button>'}
        <button class="d-btn tool" type="button" data-ab="remove" title="移出星标">✕</button>
        <div class="ab-prog"></div>
      `;
      progRefs.set(id, row.querySelector('.ab-prog'));
      frag.appendChild(row);
    });
    listEl.appendChild(frag);
  }

  function setOpen(next) {
    open = Boolean(next) && state.starSync.myStarred.size >= 2;
    render();
  }

  pill?.addEventListener('click', () => { foley.detent(); setOpen(!open); });
  document.getElementById('abCloseBtn')?.addEventListener('click', () => setOpen(false));

  blindBtn?.addEventListener('click', () => {
    foley.detent();
    blindMask = !blindMask;
    render();
    showToast(blindMask ? '已开启纯听感盲测：按 1–4 对比后点击「揭晓身份」' : '已揭晓全部声线身份与复刻分');
  });

  cycleBtn?.addEventListener('click', () => {
    foley.detent();
    blindCycle = !blindCycle;
    render();
    if (blindCycle) {
      const ids = getCandidates();
      if (ids.length >= 2) {
        state.playSource = 'click';
        audioEngine.play(state.dataset.items[ids[0]]);
      }
      showToast('已开启 A/B 自动轮播对比');
    }
  });

  // Auto-cycle 1 -> 2 -> 3 -> 4 when blindCycle is ON
  audioEngine.onEnded((endedId) => {
    if (!open || !blindCycle) return;
    const ids = getCandidates();
    const idx = ids.indexOf(endedId);
    if (idx === -1 || ids.length < 2) return;
    const nextId = ids[(idx + 1) % ids.length];
    setTimeout(() => {
      if (open && blindCycle) {
        state.playSource = 'click';
        audioEngine.play(state.dataset.items[nextId]);
      }
    }, 320);
  });

  listEl?.addEventListener('click', async (e) => {
    const row = e.target.closest('.ab-row');
    if (!row) return;
    const id = Number(row.dataset.id);
    const item = state.dataset.items[id];
    const act = e.target.closest('[data-ab]')?.dataset.ab || 'play';
    if (act === 'wav') {
      triggerBlobDownload(await audioEngine.exportWav(item, 24000), `${item.code}_24k.wav`);
      showToast(`已导出 ${item.code} 24kHz WAV`);
    } else if (act === 'remove') {
      state.starSync.toggle(item);
    } else {
      if (state.playingId === id) { state.playSource = null; audioEngine.stop(); }
      else { state.playSource = 'click'; audioEngine.play(item); }
    }
  });

  document.getElementById('abBatchExport')?.addEventListener('click', () => {
    const items = getCandidates().map((id) => state.dataset.items[id]);
    if (items.length === 0) return;
    const list = buildTtsManifests(items).universal;
    triggerBlobDownload(new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' }), `tts_shortlist_${items.length}.json`);
    showToast(`已导出 ${items.length} 条 TTS 推理清单 JSON`);
  });

  document.getElementById('abZipExport')?.addEventListener('click', async (e) => {
    const items = getCandidates().map((id) => state.dataset.items[id]);
    if (items.length === 0) return;
    const btn = e.currentTarget;
    btn.textContent = '...';
    try {
      const zip = await buildTtsZipPack(items, audioEngine);
      triggerBlobDownload(zip, `tts_voice_pack_${items.length}.zip`);
      showToast(`已打包 ${items.length} 条音频 + CosyVoice/F5/Fish 清单`);
    } finally { btn.textContent = 'ZIP'; }
  });

  let lastActiveProgId = null;
  function syncProgress(playingId, progress) {
    if (!open) return;
    if (lastActiveProgId !== playingId) {
      const prevBar = progRefs.get(lastActiveProgId);
      if (prevBar) prevBar.style.transform = 'scaleX(0)';
      lastActiveProgId = playingId;
    }
    const bar = progRefs.get(playingId);
    if (bar) bar.style.transform = `scaleX(${Math.max(0, Math.min(1, progress)).toFixed(4)})`;
  }

  function playSlot(slotIndex) {
    if (!open) return false;
    const ids = getCandidates();
    const id = ids[slotIndex];
    if (id === undefined) return false;
    foley.detent();
    state.playSource = 'click';
    audioEngine.play(state.dataset.items[id]);
    return true;
  }

  return {
    render, setOpen, playSlot, syncProgress,
    setDrawerOpen: (v) => dock?.classList.toggle('drawer-open', v),
    isOpen: () => open
  };
}
