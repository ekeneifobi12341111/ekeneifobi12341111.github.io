export function createAppStore(dataset, starSync) {
  const total = dataset.items.length;
  const filteredIds = new Int32Array(total);
  for (let i = 0; i < total; i++) filteredIds[i] = i;

  const state = {
    dataset,
    starSync,
    viewMode: 'swipe',     // 'swipe' | 'grid'
    mode: 'IDLE',          // 'IDLE' | 'CLUSTERED' | 'LOCKED_DETAIL'
    dimension: 'topic',    // 'topic' | 'voice' | 'source'
    search: '',
    sourceType: '',
    creator: '',
    emotion: '',
    year: '',
    unboundOnly: false,
    ccOnly: false,
    starredOnly: false,
    subbarOpen: false,
    hoverPlayEnabled: false, // Office-safe default OFF
    autoRadio: false,        // Hands-free radio auto-advance
    foleyEnabled: true,      // 20ms tactile Web Audio foley
    audioUnlocked: false,
    filteredIds,
    filteredCount: total,
    filterEpoch: 0,
    deckCursor: 0,
    deckHistory: [],
    lockedAnchorId: null,
    playingId: null,
    playSource: null,      // 'click' | 'hover' | null
    lastUnlockAt: 0        // Guard against pointerdown unlock + pointerup stop race
  };

  function getNeighbors(anchorId) {
    const tbl = state.dimension === 'topic' ? dataset.topicNeighbors
      : state.dimension === 'voice' ? dataset.voiceNeighbors
      : dataset.sourceNeighbors;
    const k = dataset.kNeighbors;
    const off = anchorId * k;
    const arr = new Array(k);
    for (let i = 0; i < k; i++) arr[i] = tbl[off + i];
    return arr;
  }

  function applyFilters() {
    const q = state.search.trim().toLowerCase();
    const yr = state.year ? Number(state.year) : 0;
    const items = dataset.items;
    let count = 0;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (state.starredOnly && !starSync.myStarred.has(i)) continue;
      if (state.ccOnly && !it.isCC) continue;
      if (state.unboundOnly && !it.isUnboundTrial) continue;
      if (state.sourceType && it.sourceCategory !== state.sourceType) continue;
      if (state.creator && it.sourceEntity !== state.creator) continue;
      if (state.emotion && it.emotion !== state.emotion) continue;
      if (yr && it.year !== yr) continue;
      if (q && !it.searchBlob.includes(q)) continue;
      filteredIds[count++] = i;
    }

    state.filteredCount = count;
    state.filterEpoch += 1;
    state.deckCursor = 0;
    state.deckHistory = []; // P0 #3: prevent ghost undo pointers across filter pools
    const statEl = document.getElementById('statMatched');
    if (statEl) statEl.textContent = count.toLocaleString('en-US');
    return count;
  }

  return { state, getNeighbors, applyFilters };
}
