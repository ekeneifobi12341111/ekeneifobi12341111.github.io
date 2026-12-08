export function createCommandPalette(callbacks) {
  const modal = document.getElementById('cmdModal');
  const input = document.getElementById('cmdInput');
  const results = document.getElementById('cmdResults');
  let isOpen = false;

  const ACTIONS = [
    { label: '切换到「划卡」筛选视图', hint: 'VIEW', run: () => callbacks.setViewMode('swipe') },
    { label: '切换到「索引」10,000 条网格', hint: 'VIEW', run: () => callbacks.setViewMode('grid') },
    { label: '聚合维度：按题材梗', hint: 'DIM', run: () => callbacks.setDimension('topic') },
    { label: '聚合维度：按声线音色', hint: 'DIM', run: () => callbacks.setDimension('voice') },
    { label: '聚合维度：按博主/来源', hint: 'DIM', run: () => callbacks.setDimension('source') },
    { label: '切换「自动连播」盲听电台模式', hint: 'RADIO', run: () => callbacks.toggleRadio() },
    { label: '切换明暗主题（亮色 / 暗色）', hint: 'THEME', run: () => callbacks.toggleTheme() },
    { label: '清空全部筛选条件', hint: 'RESET', run: () => callbacks.resetAll() }
  ];

  function renderList(q) {
    if (!results) return;
    const term = q.trim().toLowerCase();
    results.innerHTML = '';

    if (term) {
      const searchItem = document.createElement('button');
      searchItem.type = 'button';
      searchItem.className = 'cmd-item is-primary';
      searchItem.innerHTML = `<span>按关键词检索音频：「${q.trim()}」</span><span class="cmd-hint">ENTER</span>`;
      searchItem.addEventListener('click', () => {
        callbacks.applySearch(q.trim());
        close();
      });
      results.appendChild(searchItem);
    }

    ACTIONS.filter((a) => !term || a.label.toLowerCase().includes(term)).forEach((act) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cmd-item';
      btn.innerHTML = `<span>${act.label}</span><span class="cmd-hint">${act.hint}</span>`;
      btn.addEventListener('click', () => { act.run(); close(); });
      results.appendChild(btn);
    });
  }

  function open() {
    if (!modal || !input) return;
    isOpen = true;
    modal.classList.add('open');
    input.value = '';
    renderList('');
    setTimeout(() => input.focus(), 10);
  }

  function close() {
    if (!modal) return;
    isOpen = false;
    modal.classList.remove('open');
  }

  modal?.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  input?.addEventListener('input', () => renderList(input.value));
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const q = input.value.trim();
      if (q) { callbacks.applySearch(q); close(); }
      else { results.querySelector('.cmd-item')?.click(); }
    }
  });

  return { open, close, isOpen: () => isOpen };
}
