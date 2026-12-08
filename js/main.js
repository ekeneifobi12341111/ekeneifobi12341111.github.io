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
import { showToast, triggerBlobDownload, prefersReducedMotion } from './utils/dom.js';

const F0_MIN_BOUND = 70;
const F0_MAX_BOUND = 340;
const F0_BINS = 36;

function pulseKeyFeedback(el) {
  if (!el || el.disabled) return;
  el.classList.remove('is-key-pressed');
  void el.offsetWidth;
  el.classList.add('is-key-pressed');
  setTimeout(() => el.classList.remove('is-key-pressed'), 180);
}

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
  const segThumb = document.getElementById('segThumb');
  const viewSwipeBtn = document.getElementById('viewSwipe');
  const viewGridBtn = document.getElementById('viewGrid');
  const viewAtlasBtn = document.getElementById('viewAtlas');
  const atlasStage = document.getElementById('atlasStage');
  const btnToggleFilter = document.getElementById('btnToggleFilter');
  const btnOpenCmd = document.getElementById('btnOpenCmd');
  const cmdTriggerLabel = document.getElementById('cmdTriggerLabel');
  const mobileDimSelect = document.getElementById('mobileDimSelect');
  const hoverPlayBtn = document.getElementById('toggleHoverPlay');
  const radioBtn = document.getElementById('toggleRadio');
  const foleyBtn = document.getElementById('toggleFoley');
  const btnPrefs = document.getElementById('btnPrefs');
  const prefsPopover = document.getElementById('prefsPopover');
  const f0HistCanvas = document.getElementById('f0HistCanvas');
  const f0RangeFill = document.getElementById('f0RangeFill');

  function syncCmdTrigger() {
    const q = state.search.trim();
    if (cmdTriggerLabel) {
      cmdTriggerLabel.textContent = q ? `搜索：${q}` : '搜索声音';
    }
    btnOpenCmd?.classList.toggle('has-query', Boolean(q));
  }

  // Precompute global 10K F0 distribution bins once
  const globalF0Hist = new Uint16Array(F0_BINS);
  let globalF0MaxBin = 1;
  {
    const f0Col = dataset.columns.f0;
    for (let i = 0; i < f0Col.length; i++) {
      const b = Math.min(F0_BINS - 1, Math.max(0, Math.floor(((f0Col[i] - F0_MIN_BOUND) / (F0_MAX_BOUND - F0_MIN_BOUND)) * F0_BINS)));
      const v = ++globalF0Hist[b];
      if (v > globalF0MaxBin) globalF0MaxBin = v;
    }
  }

  function renderF0Histogram() {
    if (f0RangeFill) {
      const pMin = ((state.f0Min - F0_MIN_BOUND) / (F0_MAX_BOUND - F0_MIN_BOUND)) * 100;
      const pMax = ((state.f0Max - F0_MIN_BOUND) / (F0_MAX_BOUND - F0_MIN_BOUND)) * 100;
      f0RangeFill.style.left = `${pMin.toFixed(2)}%`;
      f0RangeFill.style.width = `${Math.max(1, pMax - pMin).toFixed(2)}%`;
    }
    if (!f0HistCanvas) return;
    const ctx = f0HistCanvas.getContext('2d');
    if (!ctx) return;
    const w = f0HistCanvas.width;
    const h = f0HistCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    const activeColor = dark ? 'rgba(10, 132, 255, 0.72)' : 'rgba(0, 122, 255, 0.62)';
    const mutedColor = dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(29, 29, 31, 0.12)';
    const step = w / F0_BINS;
    const bw = Math.max(2, step * 0.64);
    const pad = (step - bw) * 0.5;

    for (let b = 0; b < F0_BINS; b++) {
      const binHz = F0_MIN_BOUND + ((b + 0.5) / F0_BINS) * (F0_MAX_BOUND - F0_MIN_BOUND);
      const inRange = binHz >= state.f0Min && binHz <= state.f0Max;
      const bh = Math.max(3, (globalF0Hist[b] / globalF0MaxBin) * (h - 4));
      ctx.fillStyle = inRange ? activeColor : mutedColor;
      const x = b * step + pad;
      const y = h - bh;
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(x, y, bw, bh, 2);
        ctx.fill();
      } else {
        ctx.fillRect(x, y, bw, bh);
      }
    }
  }

  function syncSegThumb(animate = true) {
    if (!segThumb) return;
    const activeBtn = state.viewMode === 'swipe' ? viewSwipeBtn : state.viewMode === 'grid' ? viewGridBtn : viewAtlasBtn;
    if (!activeBtn) return;
    if (!animate) segThumb.style.transition = 'none';
    segThumb.style.width = `${activeBtn.offsetWidth}px`;
    segThumb.style.transform = `translate3d(${activeBtn.offsetLeft - 3}px, 0, 0)`;
    if (!animate) requestAnimationFrame(() => { segThumb.style.transition = ''; });
  }

  let cluster, drawer, deck, abTray, cmdPalette, atlas;
  let sliderRaf = null;

  function setPrefsOpen(open) {
    prefsPopover?.classList.toggle('open', open);
    btnPrefs?.classList.toggle('active', open);
    btnPrefs?.setAttribute('aria-expanded', String(open));
  }

  btnPrefs?.addEventListener('click', (e) => {
    e.stopPropagation();
    foley.detent();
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
    onDrawerToggle: (isOpen, isSheet) => abTray.setDrawerOpen(Boolean(isOpen && !isSheet)),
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
      showToast(`已从 ${dataset.items[id].title} 开始划卡`);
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
      showToast(`已切入「${val}」· ${state.filteredCount.toLocaleString()} 条`);
    }
  });

  cmdPalette = createCommandPalette({
    onBeforeOpen: () => {
      cluster.dismiss(true);
      setPrefsOpen(false);
    },
    getSearch: () => state.search,
    setViewMode: (m) => setViewMode(m),
    setDimension: (d) => setDimension(d),
    toggleRadio: () => radioBtn.click(),
    toggleTheme: () => document.getElementById('btnTheme').click(),
    exportTtsZip: () => document.getElementById('btnExportTtsZip')?.click(),
    resetAll: () => resetAllFilters(),
    applySearch: (q) => {
      state.search = q;
      syncCmdTrigger();
      refreshFiltered(false);
    }
  });

  function lockDetail(id) {
    cluster.dismiss(true);
    drawer.open(id);
    if (state.viewMode === 'grid') { grid.computeMetrics(); grid.render(false); }
  }

  function applyViewModeDOM(mode) {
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
    syncSegThumb(true);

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
      drawer.close();
      grid.computeMetrics();
      grid.render(true);
      if (prevDeckItem) {
        requestAnimationFrame(() => grid.scrollToAndHighlight(prevDeckItem.id));
      }
    } else {
      deck.cancelPendingSwipe();
      drawer.close();
      grid.cancelHoverPlay();
      cluster.dismiss(true);
      requestAnimationFrame(() => atlas.render());
    }
  }

  function setViewMode(mode) {
    if (state.viewMode === mode) return;
    foley.detent();
    applyViewModeDOM(mode);
  }

  function setSubbarOpen(open) {
    state.subbarOpen = open;
    subbar.classList.toggle('open', open);
    btnToggleFilter.setAttribute('aria-expanded', String(open));
    renderActiveChips();
    if (open) renderF0Histogram();
    requestAnimationFrame(() => {
      grid.computeMetrics();
      if (state.viewMode === 'grid') grid.render(false);
      if (state.viewMode === 'atlas') atlas.resize();
    });
  }

  function renderActiveChips() {
    const chips = [];
    if (state.search.trim()) chips.push({ label: `搜索: ${state.search.trim()}`, clear: () => { state.search = ''; syncCmdTrigger(); } });
    if (state.sourceType) chips.push({ label: `来源: ${state.sourceType}`, clear: () => { state.sourceType = ''; const el = document.getElementById('filterSourceType'); el.value = ''; el.classList.remove('has-val'); } });
    if (state.creator) chips.push({ label: `出处: ${state.creator}`, clear: () => { state.creator = ''; const el = document.getElementById('filterCreator'); el.value = ''; el.classList.remove('has-val'); } });
    if (state.emotion) chips.push({ label: `情绪: ${state.emotion}`, clear: () => { state.emotion = ''; const el = document.getElementById('filterEmotion'); el.value = ''; el.classList.remove('has-val'); } });
    if (state.year) chips.push({ label: `年份: ${state.year}`, clear: () => { state.year = ''; const el = document.getElementById('filterYear'); el.value = ''; el.classList.remove('has-val'); } });
    if (state.unboundOnly) chips.push({ label: '非绑定池', clear: () => { state.unboundOnly = false; document.getElementById('filterUnbound').classList.remove('active'); } });
    if (state.ccOnly) chips.push({ label: 'CC 合规', clear: () => { state.ccOnly = false; document.getElementById('filterCC').classList.remove('active'); } });
    if (state.f0Min > F0_MIN_BOUND || state.f0Max < F0_MAX_BOUND) chips.push({ label: `F0 ${state.f0Min}–${state.f0Max}Hz`, clear: () => { state.f0Min = F0_MIN_BOUND; state.f0Max = F0_MAX_BOUND; syncAcousticUI(); } });
    if (state.dynMin > 0) chips.push({ label: `表现力 ≥${state.dynMin}`, clear: () => { state.dynMin = 0; syncAcousticUI(); } });
    if (state.crMin > 0) chips.push({ label: `复刻 ≥${state.crMin}`, clear: () => { state.crMin = 0; syncAcousticUI(); } });
    if (state.mosMin > 3.0) chips.push({ label: `纯净度 ≥${state.mosMin.toFixed(1)}`, clear: () => { state.mosMin = 3.0; syncAcousticUI(); } });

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
    } else if (state.viewMode === 'grid') {
      viewport.scrollTop = preservePosition ? prevScroll : 0;
      grid.computeMetrics();
      grid.render(true);
    } else {
      atlas.render();
    }
  }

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
    Object.entries(dimBtns).forEach(([k, b]) => b?.classList.toggle('active', k === dim));
    if (mobileDimSelect) mobileDimSelect.value = dim;
    cluster.dismiss(true);
    if (state.viewMode === 'swipe') deck.render();
    else if (state.viewMode === 'grid') grid.render(true);
    else atlas.scheduleDraw(false);
    if (state.mode === 'LOCKED_DETAIL' && state.lockedAnchorId !== null) drawer.renderContent(state.lockedAnchorId);
  }
  Object.entries(dimBtns).forEach(([k, b]) => b?.addEventListener('click', () => { foley.detent(); setDimension(k); }));
  mobileDimSelect?.addEventListener('change', (e) => setDimension(e.target.value));
  document.getElementById('drawerSwitchDim').addEventListener('click', () => {
    foley.detent();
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
      const on = (p === 'all' && state.f0Min === F0_MIN_BOUND && state.f0Max === F0_MAX_BOUND)
        || (p === 'male' && state.f0Min === 70 && state.f0Max === 170)
        || (p === 'female' && state.f0Min === 190 && state.f0Max === 340);
      b.classList.toggle('active', on);
    });
    renderF0Histogram();
  }
  sF0Min?.addEventListener('input', () => { state.f0Min = Math.min(Number(sF0Min.value), state.f0Max - 10); syncAcousticUI(); scheduleSliderRefresh(); });
  sF0Max?.addEventListener('input', () => { state.f0Max = Math.max(Number(sF0Max.value), state.f0Min + 10); syncAcousticUI(); scheduleSliderRefresh(); });
  sDyn?.addEventListener('input', () => { state.dynMin = Number(sDyn.value); syncAcousticUI(); scheduleSliderRefresh(); });
  sCr?.addEventListener('input', () => { state.crMin = Number(sCr.value); syncAcousticUI(); scheduleSliderRefresh(); });
  sMos?.addEventListener('input', () => { state.mosMin = Number(sMos.value); syncAcousticUI(); scheduleSliderRefresh(); });
  document.querySelectorAll('[data-f0-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      foley.detent();
      const p = btn.dataset.f0Preset;
      if (p === 'male') { state.f0Min = 70; state.f0Max = 170; }
      else if (p === 'female') { state.f0Min = 190; state.f0Max = 340; }
      else { state.f0Min = F0_MIN_BOUND; state.f0Max = F0_MAX_BOUND; }
      syncAcousticUI();
      refreshFiltered(false);
    });
  });

  const wireToggle = (id, key) => {
    const el = document.getElementById(id);
    el.addEventListener('click', () => {
      foley.detent();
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
    foley.detent();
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
    foley.detent();
    state.hoverPlayEnabled = !state.hoverPlayEnabled;
    if (!state.hoverPlayEnabled) { grid.cancelHoverPlay(); grid.stopIfHoverPlaying(); }
    hoverPlayBtn.classList.toggle('active', state.hoverPlayEnabled);
    hoverPlayBtn.setAttribute('aria-pressed', String(state.hoverPlayEnabled));
    hoverPlayBtn.textContent = state.hoverPlayEnabled ? '开' : '关';
    showToast(state.hoverPlayEnabled ? '已开启悬停 550ms 自动试听' : '已关闭悬停自动试听');
  });

  radioBtn.addEventListener('click', () => {
    foley.detent();
    state.autoRadio = !state.autoRadio;
    radioBtn.classList.toggle('active', state.autoRadio);
    radioBtn.setAttribute('aria-pressed', String(state.autoRadio));
    radioBtn.textContent = state.autoRadio ? '开' : '关';
    showToast(state.autoRadio ? '电台模式已开启：播完自动切下一条' : '已切回单卡呼吸循环');
  });

  foleyBtn.addEventListener('click', () => {
    state.foleyEnabled = !state.foleyEnabled;
    foley.setEnabled(state.foleyEnabled);
    foleyBtn.classList.toggle('active', state.foleyEnabled);
    foleyBtn.setAttribute('aria-pressed', String(state.foleyEnabled));
    foleyBtn.textContent = state.foleyEnabled ? '开' : '关';
    if (state.foleyEnabled) foley.detent();
  });

  btnToggleFilter.addEventListener('click', () => { foley.detent(); setSubbarOpen(!state.subbarOpen); });
  btnOpenCmd?.addEventListener('click', () => { foley.detent(); cmdPalette.open(); });
  document.getElementById('volSlider').addEventListener('input', (e) => audioEngine.setVolume(Number(e.target.value)));
  document.getElementById('btnStop').addEventListener('click', () => { deck.setManualPause(true); state.playSource = null; audioEngine.stop(); });

  document.getElementById('btnExportStars').addEventListener('click', () => {
    if (starSync.myStarred.size === 0) { showToast('当前还没有贴星的音频'); return; }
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

  // Theme toggle (now tucked inside Preferences Popover as a switch)
  const btnTheme = document.getElementById('btnTheme');
  const syncThemeBtn = () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    btnTheme.classList.toggle('active', isDark);
    btnTheme.setAttribute('aria-pressed', String(isDark));
    btnTheme.textContent = isDark ? '开' : '关';
  };
  const applyTheme = (next) => {
    document.documentElement.setAttribute('data-theme', next);
    syncThemeBtn();
    renderF0Histogram();
    if (state.viewMode === 'atlas') atlas.scheduleDraw(true);
    deck.redrawWaves();
    if (state.mode === 'LOCKED_DETAIL') drawer.drawStage();
    try { localStorage.setItem('dia_tts_theme', next); } catch (_) {}
  };
  btnTheme.addEventListener('click', () => {
    foley.detent();
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    if (document.startViewTransition && !prefersReducedMotion()) {
      document.startViewTransition(() => applyTheme(next));
    } else {
      applyTheme(next);
    }
  });
  try { const saved = localStorage.getItem('dia_tts_theme'); if (saved === 'dark' || saved === 'light') document.documentElement.setAttribute('data-theme', saved); } catch (_) {}
  syncThemeBtn();

  function resetAllFilters() {
    state.search = '';
    syncCmdTrigger();
    ['filterSourceType', 'filterCreator', 'filterEmotion', 'filterYear'].forEach((id) => {
      const el = document.getElementById(id); el.value = ''; el.classList.remove('has-val');
    });
    state.sourceType = ''; state.creator = ''; state.emotion = ''; state.year = '';
    state.f0Min = F0_MIN_BOUND; state.f0Max = F0_MAX_BOUND; state.dynMin = 0; state.crMin = 0; state.mosMin = 3.0; syncAcousticUI();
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

  const syncStarCountEl = () => {
    const count = starSync.myStarred.size;
    document.getElementById('statStarCount').textContent = count.toLocaleString();
    filterStarredBtn.classList.toggle('has-stars', count > 0);
    abTray.render();
  };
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

  const miniTransport = document.getElementById('miniTransport');
  const statPlayingTitle = document.getElementById('statPlayingTitle');
  const mtTime = document.getElementById('mtTime');
  let lastMtTimeStr = '00.0s';

  audioEngine.subscribe((tel) => {
    const prev = state.playingId;
    state.playingId = tel.playingId;
    if (prev !== tel.playingId) {
      document.body.classList.toggle('is-audio-playing', tel.playingId !== null);
      if (prev !== null) { grid.syncId(prev); cluster.syncId(prev); }
      if (tel.playingId !== null) {
        grid.syncId(tel.playingId); cluster.syncId(tel.playingId);
        miniTransport?.classList.add('visible');
        const it = dataset.items[tel.playingId];
        if (statPlayingTitle) statPlayingTitle.textContent = it.title;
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

  const btnDeckLike = document.getElementById('btnDeckLike');
  const btnDeckPass = document.getElementById('btnDeckPass');
  const btnDeckUndo = document.getElementById('btnDeckUndo');

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if (cmdPalette.isOpen()) cmdPalette.close(); else cmdPalette.open();
      return;
    }
    if (cmdPalette.isOpen()) return;

    if (e.key === 'Escape') {
      if (prefsPopover?.classList.contains('open')) { setPrefsOpen(false); return; }
      if (state.mode === 'LOCKED_DETAIL') { drawer.close(); if (state.viewMode === 'grid') { grid.computeMetrics(); grid.render(false); } }
      else if (state.mode === 'CLUSTERED') cluster.dismiss(false);
      else if (state.subbarOpen) setSubbarOpen(false);
      return;
    }
    if (e.key === '/') {
      e.preventDefault(); cmdPalette.open(); return;
    }
    if (['1', '2', '3', '4'].includes(e.key) && abTray.isOpen()) {
      e.preventDefault(); abTray.playSlot(Number(e.key) - 1); return;
    }

    if (state.viewMode === 'swipe') {
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        pulseKeyFeedback(btnDeckLike);
        deck.commitSwipe('like');
      } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        pulseKeyFeedback(btnDeckPass);
        deck.commitSwipe('pass');
      } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        const cur = deck.getDeckItem(0);
        if (cur) lockDetail(cur.id);
      } else if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        pulseKeyFeedback(btnDeckUndo);
        deck.undoSwipe();
      } else if (e.key === ' ') {
        e.preventDefault();
        const cur = deck.getDeckItem(0);
        if (!cur) return;
        const playBtn = deckStage?.querySelector('.swipe-card.depth-0 .sc-center-play');
        pulseKeyFeedback(playBtn);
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
      syncSegThumb(false);
      cluster.dismiss(true);
      grid.computeMetrics();
      if (state.viewMode === 'grid') grid.render(false);
      if (state.viewMode === 'atlas') atlas.resize();
    });
  });

  document.body.dataset.view = 'swipe';
  syncCmdTrigger();
  grid.computeMetrics();
  deck.render();
  renderF0Histogram();
  requestAnimationFrame(() => syncSegThumb(false));
}

void bootstrap();
