import { audioEngine } from '../audio/audioEngine.js';
import { PLAY_SVG, STOP_SVG, triggerBlobDownload, showToast } from '../utils/dom.js';

export function createAbTray(store) {
  const { state } = store;
  const pill = document.getElementById('abPill');
  const panel = document.getElementById('abPanel');
  const listEl = document.getElementById('abList');
  let open = false;

  function getCandidates() {
    return Array.from(state.starSync.myStarred).slice(-4).reverse();
  }

  function render() {
    const ids = getCandidates();
    const total = state.starSync.myStarred.size;
    if (!pill || !panel || !listEl) return;

    pill.style.display = total >= 2 ? 'inline-flex' : 'none';
    pill.textContent = open ? `[ 收起对比 ]` : `[ A/B 对比 · ${total} ]`;
    if (total < 2) open = false;
    panel.classList.toggle('open', open);

    if (!open) return;
    listEl.innerHTML = '';
    ids.forEach((id, idx) => {
      const item = state.dataset.items[id];
      const active = state.playingId === id;
      const row = document.createElement('div');
      row.className = 'ab-row' + (active ? ' is-playing' : '');
      row.dataset.id = String(id);
      row.innerHTML = `
        <span class="ab-key">${idx + 1}</span>
        <button class="ab-play" type="button" data-ab="play">${active ? STOP_SVG : PLAY_SVG}</button>
        <div class="ab-info">
          <div class="ab-title">${item.title}</div>
          <div class="ab-meta">${item.code} · ${item.sourceEntity} · ${item.voiceName} · ${item.duration_str}</div>
        </div>
        <button class="d-btn" type="button" data-ab="wav">[ WAV ]</button>
      `;
      listEl.appendChild(row);
    });
  }

  pill?.addEventListener('click', () => {
    open = !open;
    render();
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
    } else {
      if (state.playingId === id) { state.playSource = null; audioEngine.stop(); }
      else { state.playSource = 'click'; audioEngine.play(item); }
    }
  });

  document.getElementById('abBatchExport')?.addEventListener('click', async () => {
    const ids = getCandidates();
    if (ids.length === 0) return;
    const list = ids.map((id) => {
      const it = state.dataset.items[id];
      return { id: it.id, code: it.code, title: it.title, source_entity: it.sourceEntity, voice_name: it.voiceName, prompt_text: it.prompt_text, audio_url: it.audio_url };
    });
    triggerBlobDownload(new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' }), `ab_shortlist_${ids.length}.json`);
    showToast(`已导出 ${ids.length} 条 A/B 候选元数据 JSON`);
  });

  function playSlot(slotIndex) {
    if (!open) return false;
    const ids = getCandidates();
    const id = ids[slotIndex];
    if (id === undefined) return false;
    state.playSource = 'click';
    audioEngine.play(state.dataset.items[id]);
    return true;
  }

  return { render, playSlot, isOpen: () => open };
}
