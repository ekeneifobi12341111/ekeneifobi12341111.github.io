import { SOURCE_ENTITIES, TOPIC_CLUSTERS } from './data/clusters.js';
import { loadAudioDataset } from './data/audioStore.js';
import { audioEngine } from './audio/audioEngine.js';
import { foley } from './audio/foley.js';
import { StarSyncManager } from './sync/starSync.js';
import { createAppStore } from './state/appStore.js';
import { createSwipeDeck } from './views/swipeDeck.js';
import { createVirtualGrid } from './views/virtualGrid.js';
import { createClusterOverlay } from './views/clusterOverlay.js';
import { createDetailDrawer } from './views/detailDrawer.js';
import { createAbTray } from './views/abTray.js';
import { createCommandPalette } from './views/commandPalette.js';
import { showToast, triggerBlobDownload } from './utils/dom.js';

async function bootstrap() {
  const dataset = await loadAudioDataset();
  audioEngine.setDatasetMode(dataset.mode);

  const starSync = new StarSyncManager(dataset.items.length);
  starSync.start();

  const store = createAppStore(dataset, starSync);
  const { state } = store;

  const deckStage = document.getElementById('deckStage');
  const viewport = document.getElementById('viewport');
  const subbar = document.getElementById('subbar');
  const activeChipsEl = document.getElementById('activeChips');
  const viewSwipeBtn = document.getElementById('viewSwipe');
  const viewGridBtn = document.getElementById('viewGrid');
  const btnToggleFilter = document.getElementById('btnToggleFilter');
  const searchInput = document.getElementById('searchInput');
  const searchClear = document.getElementById('searchClear');
  const mobileDimSelect = document.getElementById('mobileDimSelect');
  const hoverPlayBtn = document.getElementById('toggleHoverPlay');
  const radioBtn = document.getElementById('toggleRadio');
  const foleyBtn = document.getElementById('toggleFoley');

  let cluster, drawer, deck, abTray, cmdPalette;
  let searchTimer = null;

  const grid = createVirtualGrid(store, {
    onOpenCluster: (id, rect) => cluster.open(id, rect),
    onDismissCluster: (imm) => cluster.dismiss(imm),
    onLockDetail: (id) => lockDetail(id)
  });

  const DIM_ORDER = ['topic', 'voice', 'source'];
  cluster = createClusterOverlay(store, grid, {
    onLockDetail: (id) => lockDetail(id),
    onSwitchDimension: (anchorId, anchorRect) => {
      setDimension(DIM_ORDER[(DIM_ORDER.indexOf(state.dimension) + 1) % DIM_ORDER.length]);
      cluster.open(anchorId, anchorRect);
    }
  });

  drawer = createDetailDrawer(store, {
    onLockDetail: (id) => lockDetail(id),
    onSwipeFrom: (id) => {
      drawer.close();
      // Locate id in current filteredIds (or reset filters if absent)
      let idx = -1;
      for (let i = 0; i < state.filteredCount; i++) {
        if (state.filteredIds[i] === id) { idx = i; break; }
      }
      if (idx === -1) {
        resetAllFilters();
        idx = id;
      }
      state.deckCursor = idx;
      setViewMode('swipe');
      showToast(`已从 #${dataset.items[id].code} 开始划卡`);
    }
  });

  deck = createSwipeDeck(store, {
    onOpenSimilar: (id) => lockDetail(id),
    onQuickFilter: (type, val) => {
      if (type === 'creator') {
        state.creator = val;
        const sel = document.getElementById('filterCreator');
        sel.value = val; sel.classList.add('has-val');
      } else if (type === 'emotion') {
        state.emotion = val;
        const sel = document.getElementById('filterEmotion');
        sel.value = val; sel.classList.add('has-val');
      }
      refreshFiltered(false);
      showToast(`已切入「${val}」池 · ${state.filteredCount} 条`);
    }
  });

  abTray = createAbTray(store);

  cmdPalette = createCommandPalette({
    setViewMode: (m) => setViewMode(m),
    setDimension: (d) => setDimension(d),
    toggleRadio: () => radioBtn.click(),
    toggleTheme: () => document.getElementById('btnTheme').click(),
    resetAll: () => resetAllFilters(),
    applySearch: (q) => {
      searchInput.value = q;
      state.search = q;
      searchClear.style.display = q ? 'inline' : 'none';
      refreshFiltered(false);
    }
  });

  function lockDetail(id) {
    cluster.dismiss(true);
    drawer.open(id);
    if (state.viewMode === 'grid') { grid.computeMetrics(); grid.render(false); }
  }

  function setViewMode(mode) {
    const prevMode = state.viewMode;
    const prevDeckItem = prevMode === 'swipe' ? deck.getDeckItem(0) : null;
    state.viewMode = mode;
    document.body.dataset.view = mode;
    const isSwipe = mode === 'swipe';
    viewSwipeBtn.classList.toggle('active', isSwipe);
    viewGridBtn.classList.toggle('active', !isSwipe);
    deckStage.classList.toggle('hidden', !isSwipe);
    viewport.style.display = isSwipe ? 'none' : 'block';

    if (isSwipe) {
      grid.cancelHoverPlay();
      grid.stopIfHoverPlaying();
      drawer.close();
      cluster.dismiss(true);
      deck.render();
      if (state.audioUnlocked) deck.playTopCard();
    } else {
      deck.cancelPendingSwipe();
      grid.computeMetrics();
      grid.render(true);
      // Cross-view continuity: auto-scroll & pulse-highlight the current swipe card in Grid!
      if (prevDeckItem) {
        requestAnimationFrame(() => grid.scrollToAndHighlight(prevDeckItem.id));
      }
    }
  }

  function setSubbarOpen(open, focusSearch = false) {
    state.subbarOpen = open;
    subbar.classList.toggle('open', open);
    btnToggleFilter.setAttribute('aria-expanded', String(open));
    renderActiveChips();
    requestAnimationFrame(() => {
      grid.computeMetrics();
      if (state.viewMode === 'grid') grid.render(false);
    });
    if (open && focusSearch) setTimeout(() => searchInput.focus(), 20);
  }

  function renderActiveChips() {
    const chips = [];
    if (state.search.trim()) chips.push({ label: `搜索: ${state.search.trim()}`, clear: () => { searchInput.value = ''; state.search = ''; searchClear.style.display = 'none'; } });
    if (state.sourceType) chips.push({ label: `来源: ${state.sourceType}`, clear: () => { state.sourceType = ''; const el = document.getElementById('filterSourceType'); el.value = ''; el.classList.remove('has-val'); } });
    if (state.creator) chips.push({ label: `出处: ${state.creator}`, clear: () => { state.creator = ''; const el = document.getElementById('filterCreator'); el.value = ''; el.classList.remove('has-val'); } });
    if (state.emotion) chips.push({ label: `情绪: ${state.emotion}`, clear: () => { state.emotion = ''; const el = document.getElementById('filterEmotion'); el.value = ''; el.classList.remove('has-val'); } });
    if (state.year) chips.push({ label: `年份: ${state.year}`, clear: () => { state.year = ''; const el = document.getElementById('filterYear'); el.value = ''; el.classList.remove('has-val'); } });
    if (state.unboundOnly) chips.push({ label: '非绑定试水池', clear: () => { state.unboundOnly = false; document.getElementById('filterUnbound').classList.remove('active'); } });
    if (state.ccOnly) chips.push({ label: 'CC合规集', clear: () => { state.ccOnly = false; document.getElementById('filterCC').classList.remove('active'); } });

    const count = chips.length;
    btnToggleFilter.textContent = count > 0 ? `[ 筛选 · ${count} ]` : '[ 筛选 ]';
    btnToggleFilter.classList.toggle('active', state.subbarOpen || count > 0);
    const clearBtn = document.getElementById('btnClearFilters');
    if (clearBtn) clearBtn.style.display = count > 0 || state.starredOnly ? 'inline-block' : 'none';

    if (!activeChipsEl) return;
    if (count === 0 || state.subbarOpen) {
      activeChipsEl.classList.remove('visible');
      activeChipsEl.innerHTML = '';
      return;
    }
    activeChipsEl.innerHTML = '';
    chips.forEach((c) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'filter-chip';
      btn.textContent = `${c.label} ×`;
      btn.addEventListener('click', () => { c.clear(); refreshFiltered(false); });
      activeChipsEl.appendChild(btn);
    });
    const resetChip = document.createElement('button');
    resetChip.type = 'button';
    resetChip.className = 'dia-bracket';
    resetChip.textContent = '[ 清空 ]';
    resetChip.addEventListener('click', resetAllFilters);
    activeChipsEl.appendChild(resetChip);
    activeChipsEl.classList.add('visible');
  }

  function refreshFiltered(preservePosition = false) {
    if (searchTimer !== null) { clearTimeout(searchTimer); searchTimer = null; }
    deck.cancelPendingSwipe();
    cluster.dismiss(true);
    const prevScroll = viewport.scrollTop;
    const prevCursor = state.deckCursor;
    store.applyFilters();
    if (preservePosition) state.deckCursor = Math.min(prevCursor, Math.max(0, state.filteredCount - 1));
    renderActiveChips();
    deck.syncUndoBadge();
    if (state.viewMode === 'swipe') {
      deck.render();
      if (!preservePosition && state.audioUnlocked) deck.playTopCard();
    } else {
      viewport.scrollTop = preservePosition ? prevScroll : 0;
      grid.computeMetrics();
      grid.render(true);
    }
  }

  // Populate dropdowns
  const creatorSel = document.getElementById('filterCreator');
  SOURCE_ENTITIES.forEach((se) => {
    const opt = document.createElement('option');
    opt.value = se.name; opt.textContent = se.name;
    creatorSel.appendChild(opt);
  });
  const emoSel = document.getElementById('filterEmotion');
  Array.from(new Set(TOPIC_CLUSTERS.map((t) => t.emotion))).forEach((em) => {
    const opt = document.createElement('option');
    opt.value = em; opt.textContent = em;
    emoSel.appendChild(opt);
  });

  // View & Dimension controls
  viewSwipeBtn.addEventListener('click', () => setViewMode('swipe'));
  viewGridBtn.addEventListener('click', () => setViewMode('grid'));

  const dimBtns = {
    topic: document.getElementById('dimTopic'),
    voice: document.getElementById('dimVoice'),
    source: document.getElementById('dimSource')
  };
  function setDimension(dim) {
    state.dimension = dim;
    Object.entries(dimBtns).forEach(([k, b]) => b.classList.toggle('active', k === dim));
    if (mobileDimSelect) mobileDimSelect.value = dim;
    cluster.dismiss(true);
    if (state.viewMode === 'swipe') deck.render();
    else grid.render(true);
    if (state.mode === 'LOCKED_DETAIL' && state.lockedAnchorId !== null) drawer.renderContent(state.lockedAnchorId);
  }
  Object.entries(dimBtns).forEach(([k, b]) => b.addEventListener('click', () => setDimension(k)));
  mobileDimSelect?.addEventListener('change', (e) => setDimension(e.target.value));
  document.getElementById('drawerSwitchDim').addEventListener('click', () => {
    setDimension(DIM_ORDER[(DIM_ORDER.indexOf(state.dimension) + 1) % DIM_ORDER.length]);
  });
  document.getElementById('drawerClose').addEventListener('click', () => {
    drawer.close();
    if (state.viewMode === 'grid') { grid.computeMetrics(); grid.render(false); }
  });

  // Filters & toggles
  const wireSelect = (id, key) => {
    const el = document.getElementById(id);
    el.addEventListener('change', () => { state[key] = el.value; el.classList.toggle('has-val', Boolean(el.value)); refreshFiltered(false); });
  };
  wireSelect('filterSourceType', 'sourceType');
  wireSelect('filterCreator', 'creator');
  wireSelect('filterEmotion', 'emotion');
  wireSelect('filterYear', 'year');

  searchInput.addEventListener('input', () => {
    state.search = searchInput.value;
    searchClear.style.display = state.search ? 'inline' : 'none';
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { searchTimer = null; refreshFiltered(false); }, 60);
  });
  searchClear.addEventListener('click', () => {
    if (searchTimer !== null) { clearTimeout(searchTimer); searchTimer = null; }
    searchInput.value = ''; state.search = ''; searchClear.style.display = 'none';
    refreshFiltered(false); searchInput.focus();
  });

  const wireToggle = (id, key) => {
    const el = document.getElementById(id);
    el.addEventListener('click', () => {
      state[key] = !state[key];
      el.classList.toggle('active', state[key]);
      el.setAttribute('aria-pressed', String(state[key]));
      refreshFiltered(false);
    });
  };
  wireToggle('filterUnbound', 'unboundOnly');
  wireToggle('filterCC', 'ccOnly');
  wireToggle('filterStarred', 'starredOnly');

  hoverPlayBtn.addEventListener('click', () => {
    state.hoverPlayEnabled = !state.hoverPlayEnabled;
    if (!state.hoverPlayEnabled) { grid.cancelHoverPlay(); grid.stopIfHoverPlaying(); }
    hoverPlayBtn.classList.toggle('active', state.hoverPlayEnabled);
    hoverPlayBtn.setAttribute('aria-pressed', String(state.hoverPlayEnabled));
    hoverPlayBtn.textContent = state.hoverPlayEnabled ? '[ 悬停试听: 开 ]' : '[ 悬停试听: 关 ]';
    showToast(state.hoverPlayEnabled ? '已开启悬停 550ms 自动试听' : '已关闭悬停自动试听');
  });

  radioBtn.addEventListener('click', () => {
    state.autoRadio = !state.autoRadio;
    radioBtn.classList.toggle('active', state.autoRadio);
    radioBtn.setAttribute('aria-pressed', String(state.autoRadio));
    radioBtn.textContent = state.autoRadio ? '[ 自动连播: 开 ]' : '[ 自动连播: 关 ]';
    showToast(state.autoRadio ? '盲听电台模式已开启：播完自动切下一张' : '已切回单卡呼吸循环');
  });

  foleyBtn.addEventListener('click', () => {
    state.foleyEnabled = !state.foleyEnabled;
    foley.setEnabled(state.foleyEnabled);
    foleyBtn.classList.toggle('active', state.foleyEnabled);
    foleyBtn.setAttribute('aria-pressed', String(state.foleyEnabled));
    foleyBtn.textContent = state.foleyEnabled ? '[ 音效: 开 ]' : '[ 音效: 关 ]';
  });

  btnToggleFilter.addEventListener('click', () => setSubbarOpen(!state.subbarOpen, false));
  document.getElementById('btnOpenCmd').addEventListener('click', () => cmdPalette.open());
  document.getElementById('volSlider').addEventListener('input', (e) => audioEngine.setVolume(Number(e.target.value)));
  document.getElementById('btnStop').addEventListener('click', () => { deck.setManualPause(true); state.playSource = null; audioEngine.stop(); });

  document.getElementById('btnExportStars').addEventListener('click', () => {
    if (starSync.myStarred.size === 0) { showToast('当前还没有贴小星星的音频'); return; }
    const list = Array.from(starSync.myStarred).sort((a, b) => a - b).map((id) => {
      const it = dataset.items[id];
      return { id: it.id, code: it.code, title: it.title, source_entity: it.sourceEntity, voice_name: it.voiceName, dnsmos: it.dnsmos, prompt_text: it.prompt_text, audio_url: it.audio_url };
    });
    triggerBlobDownload(new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' }), `starred_tts_${list.length}.json`);
    showToast(`已导出 ${list.length} 条星标音频 JSON`);
  });

  // Theme toggle
  const btnTheme = document.getElementById('btnTheme');
  const syncThemeBtn = () => { btnTheme.textContent = document.documentElement.getAttribute('data-theme') === 'dark' ? '[ 亮色 ]' : '[ 暗色 ]'; };
  btnTheme.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    syncThemeBtn();
    try { localStorage.setItem('dia_tts_theme', next); } catch (_) {}
  });
  try { const saved = localStorage.getItem('dia_tts_theme'); if (saved === 'dark' || saved === 'light') document.documentElement.setAttribute('data-theme', saved); } catch (_) {}
  syncThemeBtn();

  function resetAllFilters() {
    if (searchTimer !== null) { clearTimeout(searchTimer); searchTimer = null; }
    searchInput.value = ''; state.search = ''; searchClear.style.display = 'none';
    ['filterSourceType', 'filterCreator', 'filterEmotion', 'filterYear'].forEach((id) => {
      const el = document.getElementById(id); el.value = ''; el.classList.remove('has-val');
    });
    state.sourceType = ''; state.creator = ''; state.emotion = ''; state.year = '';
    state.unboundOnly = false; state.ccOnly = false; state.starredOnly = false;
    ['filterUnbound', 'filterCC', 'filterStarred'].forEach((id) => {
      const el = document.getElementById(id);
      el.classList.remove('active');
      el.setAttribute('aria-pressed', 'false');
    });
    drawer.close();
    refreshFiltered(false);
  }
  document.getElementById('btnResetAll').addEventListener('click', resetAllFilters);
  document.getElementById('btnClearFilters').addEventListener('click', resetAllFilters);

  // Star sync subscriber
  const syncStarCountEl = () => { document.getElementById('statStarCount').textContent = String(starSync.myStarred.size); abTray.render(); };
  syncStarCountEl();
  starSync.subscribe(({ changedId }) => {
    syncStarCountEl();
    if (changedId !== null) {
      grid.syncId(changedId);
      cluster.syncId(changedId);
      drawer.syncStar(changedId);
    }
    if (state.starredOnly) refreshFiltered(true);
  });

  // Audio subscriber
  const statPlaying = document.getElementById('statPlaying');
  const statPlayingTitle = document.getElementById('statPlayingTitle');
  audioEngine.subscribe((tel) => {
    const prev = state.playingId;
    state.playingId = tel.playingId;
    if (prev !== tel.playingId) {
      if (prev !== null) { grid.syncId(prev); cluster.syncId(prev); }
      if (tel.playingId !== null) {
        grid.syncId(tel.playingId); cluster.syncId(tel.playingId);
        statPlaying.classList.add('visible');
        statPlayingTitle.textContent = `${dataset.items[tel.playingId].code} ${dataset.items[tel.playingId].title}`;
      } else {
        state.playSource = null;
        statPlaying.classList.remove('visible');
      }
      abTray.render();
    }
    if (tel.playingId !== null) {
      const pct = `${(tel.progress * 100).toFixed(1)}%`;
      grid.updateProgress(tel.playingId, pct);
      cluster.updateProgress(tel.playingId, pct);
    }
    deck.syncAudio(tel);
    drawer.syncAudio(tel);
  });

  // Unlock AudioContext on first gesture & clear pulse ring
  const unlock = () => {
    if (state.audioUnlocked) return;
    state.audioUnlocked = true;
    audioEngine.ensureContext();
    deck.clearUnlockHint();
    if (state.viewMode === 'swipe' && state.playingId === null) {
      state.lastUnlockAt = performance.now();
      deck.playTopCard();
    }
  };
  window.addEventListener('pointerdown', unlock, { once: true, passive: true });
  window.addEventListener('keydown', unlock, { once: true, passive: true });

  // Single unified keyboard dispatch center (⌘K, /, 1-4 A/B slots, Esc, Swipe & Grid)
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if (cmdPalette.isOpen()) cmdPalette.close(); else cmdPalette.open();
      return;
    }
    if (cmdPalette.isOpen() || document.activeElement === searchInput) return;

    if (e.key === 'Escape') {
      if (state.mode === 'LOCKED_DETAIL') { drawer.close(); if (state.viewMode === 'grid') { grid.computeMetrics(); grid.render(false); } }
      else if (state.mode === 'CLUSTERED') cluster.dismiss(false);
      else if (state.subbarOpen) setSubbarOpen(false, false);
      return;
    }
    if (e.key === '/') {
      e.preventDefault(); cmdPalette.open(); return;
    }
    if (['1', '2', '3', '4'].includes(e.key) && abTray.isOpen()) {
      e.preventDefault(); abTray.playSlot(Number(e.key) - 1); return;
    }

    if (state.viewMode === 'swipe') {
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { e.preventDefault(); deck.commitSwipe('like'); }
      else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { e.preventDefault(); deck.commitSwipe('pass'); }
      else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        const cur = deck.getDeckItem(0);
        if (cur) lockDetail(cur.id);
      } else if (e.key === 'z' || e.key === 'Z') { e.preventDefault(); deck.undoSwipe(); }
      else if (e.key === ' ') {
        e.preventDefault();
        const cur = deck.getDeckItem(0);
        if (!cur) return;
        if (state.playingId === cur.id) { deck.setManualPause(true); state.playSource = null; audioEngine.stop(); }
        else deck.playTopCard(0);
      }
    } else if (e.key === ' ' && state.playingId !== null && !document.activeElement?.classList?.contains('tile')) {
      e.preventDefault(); state.playSource = null; audioEngine.stop();
    }
  });

  window.addEventListener('resize', () => {
    cluster.dismiss(true);
    grid.computeMetrics();
    if (state.viewMode === 'grid') grid.render(false);
  });

  document.body.dataset.view = 'swipe';
  grid.computeMetrics();
  deck.render();
}

void bootstrap();
