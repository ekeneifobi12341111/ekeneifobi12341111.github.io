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
import { createVoiceAtlas } from './views/voiceAtlas.js';
import { buildTtsManifests, buildTtsZipPack } from './audio/ttsExporter.js';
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
  const viewAtlasBtn = document.getElementById('viewAtlas');
  const atlasStage = document.getElementById('atlasStage');
  const btnToggleFilter = document.getElementById('btnToggleFilter');
  const searchInput = document.getElementById('searchInput');
  const searchClear = document.getElementById('searchClear');
  const mobileDimSelect = document.getElementById('mobileDimSelect');
  const hoverPlayBtn = document.getElementById('toggleHoverPlay');
  const radioBtn = document.getElementById('toggleRadio');
  const foleyBtn = document.getElementById('toggleFoley');
  const btnPrefs = document.getElementById('btnPrefs');
  const prefsPopover = document.getElementById('prefsPopover');

  let cluster, drawer, deck, abTray, cmdPalette, atlas;
  let searchTimer = null;
  let sliderRaf = null;

  function setPrefsOpen(open) {
    prefsPopover?.classList.toggle('open', open);
    btnPrefs?.classList.toggle('active', open);
    btnPrefs?.setAttribute('aria-expanded', String(open));
  }

  btnPrefs?.addEventListener('click', (e) => {
    e.stopPropagation();
    setPrefsOpen(!prefsPopover?.classList.contains('open'));
  });
  document.addEventListener('click', (e) => {
    if (prefsPopover?.classList.contains('open') && !e.target.closest('.prefs-wrap')) {
      setPrefsOpen(false);
    }
  });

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

  abTray = createAbTray(store);
  atlas = createVoiceAtlas(store, { onLockDetail: (id) => lockDetail(id) });

  drawer = createDetailDrawer(store, {
    onLockDetail: (id) => lockDetail(id),
    onDrawerToggle: (isOpen) => abTray.setDrawerOpen(isOpen),
    onSwipeFrom: (id) => {
      drawer.close();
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

  cmdPalette = createCommandPalette({
    onBeforeOpen: () => {
      cluster.dismiss(true);
      setPrefsOpen(false);
    },
    setViewMode: (m) => setViewMode(m),
    setDimension: (d) => setDimension(d),
    toggleRadio: () => radioBtn.click(),
    toggleTheme: () => document.getElementById('btnTheme').click(),
    exportTtsZip: () => document.getElementById('btnExportTtsZip')?.click(),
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
    const isGrid  = mode === 'grid';
    const isAtlas = mode === 'atlas';
    viewSwipeBtn.classList.toggle('active', isSwipe);
    viewGridBtn.classList.toggle('active', isGrid);
    viewAtlasBtn?.classList.toggle('active', isAtlas);
    viewSwipeBtn.setAttribute('aria-selected', String(isSwipe));
    viewGridBtn.setAttribute('aria-selected', String(isGrid));
    viewAtlasBtn?.setAttribute('aria-selected', String(isAtlas));
    deckStage.classList.toggle('hidden', !isSwipe);
    viewport.style.display = isGrid ? 'block' : 'none';
    if (atlasStage) atlasStage.style.display = isAtlas ? 'block' : 'none';

    if (isSwipe) {
      grid.cancelHoverPlay();
      grid.stopIfHoverPlaying();
      drawer.close();
      cluster.dismiss(true);
      deck.render();
      if (state.audioUnlocked) deck.playTopCard();
    } else if (isGrid) {
      deck.cancelPendingSwipe();
      grid.computeMetrics();
      grid.render(true);
      if (prevDeckItem) {
        requestAnimationFrame(() => grid.scrollToAndHighlight(prevDeckItem.id));
      }
    } else {
      deck.cancelPendingSwipe();
      grid.cancelHoverPlay();
      cluster.dismiss(true);
      requestAnimationFrame(() => atlas.render());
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
      if (state.viewMode === 'atlas') atlas.resize();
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
    if (state.f0Min > 70 || state.f0Max < 340) chips.push({ label: `F0: ${state.f0Min}-${state.f0Max}Hz`, clear: () => { state.f0Min = 70; state.f0Max = 340; syncAcousticUI(); } });
    if (state.dynMin > 0) chips.push({ label: `表现力≥${state.dynMin}`, clear: () => { state.dynMin = 0; syncAcousticUI(); } });
    if (state.crMin > 0) chips.push({ label: `复刻分≥${state.crMin}`, clear: () => { state.crMin = 0; syncAcousticUI(); } });
    if (state.mosMin > 3.0) chips.push({ label: `MOS≥${state.mosMin.toFixed(1)}`, clear: () => { state.mosMin = 3.0; syncAcousticUI(); } });

    const count = chips.length;
    btnToggleFilter.textContent = count > 0 ? `筛选 · ${count}` : '筛选';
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
    const frag = document.createDocumentFragment();
    chips.forEach((c) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'filter-chip';
      btn.textContent = `${c.label} ×`;
      btn.addEventListener('click', () => { c.clear(); refreshFiltered(false); });
      frag.appendChild(btn);
    });
    const resetChip = document.createElement('button');
    resetChip.type = 'button';
    resetChip.className = 'dia-bracket';
    resetChip.textContent = '清空';
    resetChip.addEventListener('click', resetAllFilters);
    frag.appendChild(resetChip);
    activeChipsEl.appendChild(frag);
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
    const latEl = document.getElementById('statFilterMs');
    if (latEl) latEl.textContent = `${state.lastFilterMs.toFixed(2)}ms`;
    if (state.viewMode === 'swipe') {
      deck.render();
      if (!preservePosition && state.audioUnlocked) deck.playTopCard();
    } else if (state.viewMode === 'grid') {
      viewport.scrollTop = preservePosition ? prevScroll : 0;
      grid.computeMetrics();
      grid.render(true);
    } else {
      atlas.render();
    }
  }

  // Coalesce high-frequency slider input into a single animation frame (120fps buttery)
  function scheduleSliderRefresh() {
    if (sliderRaf) return;
    sliderRaf = requestAnimationFrame(() => {
      sliderRaf = null;
      refreshFiltered(false);
    });
  }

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

  viewSwipeBtn.addEventListener('click', () => setViewMode('swipe'));
  viewGridBtn.addEventListener('click', () => setViewMode('grid'));
  viewAtlasBtn?.addEventListener('click', () => setViewMode('atlas'));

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
    else if (state.viewMode === 'grid') grid.render(true);
    else atlas.scheduleDraw(false);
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

  const wireSelect = (id, key) => {
    const el = document.getElementById(id);
    el.addEventListener('change', () => { state[key] = el.value; el.classList.toggle('has-val', Boolean(el.value)); refreshFiltered(false); });
  };
  wireSelect('filterSourceType', 'sourceType');
  wireSelect('filterCreator', 'creator');
  wireSelect('filterEmotion', 'emotion');
  wireSelect('filterYear', 'year');

  // TypedArray Acoustic Sliders (rAF-coalesced: < 0.3ms for 10,000 items!)
  const sF0Min = document.getElementById('sliderF0Min');
  const sF0Max = document.getElementById('sliderF0Max');
  const sDyn = document.getElementById('sliderDynMin');
  const sCr = document.getElementById('sliderCrMin');
  const sMos = document.getElementById('sliderMosMin');
  function syncAcousticUI() {
    if (sF0Min) sF0Min.value = String(state.f0Min);
    if (sF0Max) sF0Max.value = String(state.f0Max);
    if (sDyn) sDyn.value = String(state.dynMin);
    if (sCr) sCr.value = String(state.crMin);
    if (sMos) sMos.value = String(state.mosMin);
    const vF0 = document.getElementById('valF0');
    if (vF0) vF0.textContent = `${state.f0Min}–${state.f0Max}Hz`;
    const vDyn = document.getElementById('valDyn');
    if (vDyn) vDyn.textContent = String(state.dynMin);
    const vCr = document.getElementById('valCr');
    if (vCr) vCr.textContent = String(state.crMin);
    const vMos = document.getElementById('valMos');
    if (vMos) vMos.textContent = state.mosMin.toFixed(1);
    document.querySelectorAll('[data-f0-preset]').forEach((b) => {
      const p = b.dataset.f0Preset;
      const on = (p === 'all' && state.f0Min === 70 && state.f0Max === 340)
        || (p === 'male' && state.f0Min === 70 && state.f0Max === 170)
        || (p === 'female' && state.f0Min === 190 && state.f0Max === 340);
      b.classList.toggle('active', on);
    });
  }
  sF0Min?.addEventListener('input', () => { state.f0Min = Math.min(Number(sF0Min.value), state.f0Max - 10); syncAcousticUI(); scheduleSliderRefresh(); });
  sF0Max?.addEventListener('input', () => { state.f0Max = Math.max(Number(sF0Max.value), state.f0Min + 10); syncAcousticUI(); scheduleSliderRefresh(); });
  sDyn?.addEventListener('input', () => { state.dynMin = Number(sDyn.value); syncAcousticUI(); scheduleSliderRefresh(); });
  sCr?.addEventListener('input', () => { state.crMin = Number(sCr.value); syncAcousticUI(); scheduleSliderRefresh(); });
  sMos?.addEventListener('input', () => { state.mosMin = Number(sMos.value); syncAcousticUI(); scheduleSliderRefresh(); });
  document.querySelectorAll('[data-f0-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.f0Preset;
      if (p === 'male') { state.f0Min = 70; state.f0Max = 170; }
      else if (p === 'female') { state.f0Min = 190; state.f0Max = 340; }
      else { state.f0Min = 70; state.f0Max = 340; }
      syncAcousticUI();
      refreshFiltered(false);
    });
  });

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

  const filterStarredBtn = document.getElementById('filterStarred');
  filterStarredBtn.addEventListener('click', () => {
    if (window.innerWidth <= 640 && starSync.myStarred.size >= 2) {
      abTray.setOpen(!abTray.isOpen());
      return;
    }
    state.starredOnly = !state.starredOnly;
    filterStarredBtn.classList.toggle('active', state.starredOnly);
    filterStarredBtn.setAttribute('aria-pressed', String(state.starredOnly));
    refreshFiltered(false);
  });

  hoverPlayBtn.addEventListener('click', () => {
    state.hoverPlayEnabled = !state.hoverPlayEnabled;
    if (!state.hoverPlayEnabled) { grid.cancelHoverPlay(); grid.stopIfHoverPlaying(); }
    hoverPlayBtn.classList.toggle('active', state.hoverPlayEnabled);
    hoverPlayBtn.setAttribute('aria-pressed', String(state.hoverPlayEnabled));
    hoverPlayBtn.textContent = state.hoverPlayEnabled ? '开' : '关';
    showToast(state.hoverPlayEnabled ? '已开启悬停 550ms 自动试听' : '已关闭悬停自动试听');
  });

  radioBtn.addEventListener('click', () => {
    state.autoRadio = !state.autoRadio;
    radioBtn.classList.toggle('active', state.autoRadio);
    radioBtn.setAttribute('aria-pressed', String(state.autoRadio));
    radioBtn.textContent = state.autoRadio ? '开' : '关';
    showToast(state.autoRadio ? '盲听电台模式已开启：播完自动切下一张' : '已切回单卡呼吸循环');
  });

  foleyBtn.addEventListener('click', () => {
    state.foleyEnabled = !state.foleyEnabled;
    foley.setEnabled(state.foleyEnabled);
    foleyBtn.classList.toggle('active', state.foleyEnabled);
    foleyBtn.setAttribute('aria-pressed', String(state.foleyEnabled));
    foleyBtn.textContent = state.foleyEnabled ? '开' : '关';
  });

  btnToggleFilter.addEventListener('click', () => setSubbarOpen(!state.subbarOpen, false));
  document.getElementById('btnOpenCmd').addEventListener('click', () => cmdPalette.open());
  document.getElementById('volSlider').addEventListener('input', (e) => audioEngine.setVolume(Number(e.target.value)));
  document.getElementById('btnStop').addEventListener('click', () => { deck.setManualPause(true); state.playSource = null; audioEngine.stop(); });

  document.getElementById('btnExportStars').addEventListener('click', () => {
    if (starSync.myStarred.size === 0) { showToast('当前还没有贴小星星的音频'); return; }
    const items = Array.from(starSync.myStarred).sort((a, b) => a - b).map((id) => dataset.items[id]);
    const list = buildTtsManifests(items).universal;
    triggerBlobDownload(new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' }), `tts_manifest_${list.length}.json`);
    showToast(`已导出 ${list.length} 条 TTS 推理清单 JSON`);
    setPrefsOpen(false);
  });

  document.getElementById('btnExportTtsZip')?.addEventListener('click', async (e) => {
    if (starSync.myStarred.size === 0) { showToast('请先贴星勾选心仪声线再打包导出'); return; }
    const btn = e.currentTarget;
    btn.textContent = '打包中...';
    try {
      const items = Array.from(starSync.myStarred).sort((a, b) => a - b).map((id) => dataset.items[id]);
      const zip = await buildTtsZipPack(items, audioEngine);
      triggerBlobDownload(zip, `tts_voice_pack_${items.length}.zip`);
      showToast(`已打包 ${items.length} 条音频 + CosyVoice/F5/Fish 清单`);
      setPrefsOpen(false);
    } finally { btn.textContent = '导出 TTS 包 (.zip)'; }
  });

  // Theme toggle
  const btnTheme = document.getElementById('btnTheme');
  const syncThemeBtn = () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    btnTheme.title = isDark ? '切换为亮色主题' : '切换为暗色主题';
    btnTheme.classList.toggle('active', isDark);
  };
  btnTheme.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    syncThemeBtn();
    if (state.viewMode === 'atlas') atlas.scheduleDraw(true);
    deck.redrawWaves();
    if (state.mode === 'LOCKED_DETAIL') drawer.drawStage();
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
    state.f0Min = 70; state.f0Max = 340; state.dynMin = 0; state.crMin = 0; state.mosMin = 3.0; syncAcousticUI();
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

  const syncStarCountEl = () => { document.getElementById('statStarCount').textContent = String(starSync.myStarred.size); abTray.render(); };
  syncStarCountEl();
  starSync.subscribe(({ changedId }) => {
    syncStarCountEl();
    if (changedId !== null) {
      grid.syncId(changedId);
      cluster.syncId(changedId);
      drawer.syncStar(changedId);
    }
    if (state.viewMode === 'atlas') atlas.scheduleDraw(true);
    deck.redrawWaves();
    if (state.mode === 'LOCKED_DETAIL') drawer.drawStage();
    if (state.starredOnly) refreshFiltered(true);
  });

  // Audio subscriber -> Floating Mini Transport Bar + A/B Tray + Grid/Cluster/Deck/Drawer/Atlas
  const miniTransport = document.getElementById('miniTransport');
  const statPlayingTitle = document.getElementById('statPlayingTitle');
  const mtTime = document.getElementById('mtTime');
  let lastMtTimeStr = '00.0s';

  audioEngine.subscribe((tel) => {
    const prev = state.playingId;
    state.playingId = tel.playingId;
    if (prev !== tel.playingId) {
      if (prev !== null) { grid.syncId(prev); cluster.syncId(prev); }
      if (tel.playingId !== null) {
        grid.syncId(tel.playingId); cluster.syncId(tel.playingId);
        miniTransport?.classList.add('visible');
        const it = dataset.items[tel.playingId];
        if (statPlayingTitle) statPlayingTitle.textContent = `#${it.code} ${it.title}`;
      } else {
        state.playSource = null;
        miniTransport?.classList.remove('visible');
        if (mtTime && lastMtTimeStr !== '00.0s') {
          mtTime.textContent = '00.0s';
          lastMtTimeStr = '00.0s';
        }
      }
      abTray.render();
    }
    if (tel.playingId !== null) {
      grid.updateProgress(tel.playingId, tel.progress);
      cluster.updateProgress(tel.playingId, tel.progress);
      const it = dataset.items[tel.playingId];
      if (mtTime && it) {
        const nextStr = `${((it.duration_ms / 1000) * tel.progress).toFixed(1).padStart(4, '0')}s`;
        if (nextStr !== lastMtTimeStr) {
          mtTime.textContent = nextStr;
          lastMtTimeStr = nextStr;
        }
      }
    }
    abTray.syncProgress(tel.playingId, tel.progress);
    deck.syncAudio(tel);
    drawer.syncAudio(tel);
    atlas.syncAudio(tel);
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

  // Single unified keyboard dispatch center
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if (cmdPalette.isOpen()) cmdPalette.close(); else cmdPalette.open();
      return;
    }
    if (cmdPalette.isOpen() || document.activeElement === searchInput) return;

    if (e.key === 'Escape') {
      if (prefsPopover?.classList.contains('open')) { setPrefsOpen(false); return; }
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

  let resizeRaf = null;
  window.addEventListener('resize', () => {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = null;
      cluster.dismiss(true);
      grid.computeMetrics();
      if (state.viewMode === 'grid') grid.render(false);
      if (state.viewMode === 'atlas') atlas.resize();
    });
  });

  document.body.dataset.view = 'swipe';
  grid.computeMetrics();
  deck.render();
}

void bootstrap();
