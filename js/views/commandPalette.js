export function createCommandPalette(callbacks) {
  const modal = document.getElementById('cmdModal');
  const input = document.getElementById('cmdInput');
  const results = document.getElementById('cmdResults');
  let isOpen = false;
  let activeIdx = 0;
  let currentEntries = [];

  const ACTIONS = [
    { label: '切换到「划卡」筛选视图', hint: 'SWIPE', run: () => callbacks.setViewMode('swipe') },
    { label: '切换到「索引」10,000 条网格', hint: 'GRID', run: () => callbacks.setViewMode('grid') },
    { label: '切换到「星图」Canvas 2D 声线散点图', hint: 'ATLAS', run: () => callbacks.setViewMode('atlas') },
    { label: '聚合维度：按题材梗', hint: 'TOPIC', run: () => callbacks.setDimension('topic') },
    { label: '聚合维度：按声线音色', hint: 'VOICE', run: () => callbacks.setDimension('voice') },
    { label: '聚合维度：按博主/来源', hint: 'SOURCE', run: () => callbacks.setDimension('source') },
    { label: '切换「自动连播」盲听电台模式', hint: 'RADIO', run: () => callbacks.toggleRadio() },
    { label: '切换明暗主题（亮色 / 暗色）', hint: 'THEME', run: () => callbacks.toggleTheme() },
    { label: '一键导出星标 TTS 音频+清单包 (.zip)', hint: 'TTS ZIP', run: () => callbacks.exportTtsZip() },
    { label: '清空全部筛选条件', hint: 'RESET', run: () => callbacks.resetAll() }
  ];

  function renderList(q) {
    if (!results) return;
    const term = q.trim().toLowerCase();
    const activeSearch = (callbacks.getSearch?.() || '').trim();
    currentEntries = [];
    if (term) {
      currentEntries.push({
        label: `按关键词检索音频：「${q.trim()}」`,
        hint: 'ENTER',
        run: () => callbacks.applySearch(q.trim())
      });
    } else if (activeSearch) {
      currentEntries.push({
        label: `清除当前搜索：「${activeSearch}」`,
        hint: 'CLEAR',
        run: () => callbacks.applySearch('')
      });
    }
    ACTIONS.filter((a) => !term || a.label.toLowerCase().includes(term)).forEach((a) => currentEntries.push(a));
    activeIdx = Math.min(activeIdx, Math.max(0, currentEntries.length - 1));

    results.innerHTML = '';
    currentEntries.forEach((entry, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cmd-item' + (idx === activeIdx ? ' is-selected' : '');
      btn.innerHTML = `<span>${entry.label}</span><span class="cmd-hint">${entry.hint}</span>`;
      btn.addEventListener('mouseenter', () => { activeIdx = idx; syncSelected(); });
      btn.addEventListener('click', () => { entry.run(); close(); });
      results.appendChild(btn);
    });
  }

  function syncSelected() {
    results?.querySelectorAll('.cmd-item').forEach((el, idx) => {
      el.classList.toggle('is-selected', idx === activeIdx);
    });
  }

  function open() {
    if (!modal || !input) return;
    callbacks.onBeforeOpen?.();
    isOpen = true;
    activeIdx = 0;
    modal.classList.add('open');
    const current = callbacks.getSearch?.() || '';
    input.value = current;
    renderList(current);
    setTimeout(() => {
      input.focus();
      if (current) input.select();
    }, 10);
  }

  function close() {
    if (!modal) return;
    isOpen = false;
    modal.classList.remove('open');
  }

  modal?.addEventListener('click', (e) => { if (e.target === modal) close(); });
  input?.addEventListener('input', () => { activeIdx = 0; renderList(input.value); });
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (currentEntries.length) { activeIdx = (activeIdx + 1) % currentEntries.length; syncSelected(); }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (currentEntries.length) { activeIdx = (activeIdx - 1 + currentEntries.length) % currentEntries.length; syncSelected(); }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = currentEntries[activeIdx];
      if (target) { target.run(); close(); }
    }
  });

  return { open, close, isOpen: () => isOpen };
}
