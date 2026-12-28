(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  const variants = {
    a: { label: '平签 Tabs' },
    b: { label: '分段舱 Segmented Deck' },
    c: { label: '索引格 Index Tiles' },
  };
  const themeLabels = { light: '亮色', parchment: '暖纸', cobalt: '深海' };
  const activeStyles = ['1', '2', '3'];
  const order = ['pages', 'tags', 'backlinks', 'graph'];
  const panelInfo = {
    pages: { label: '页面', title: '页面', icon: 'folder-tree', count: '8' },
    tags: { label: '标签', title: '标签', icon: 'tags', count: '6' },
    backlinks: { label: '反链', title: '反向链接', icon: 'link-2', count: '2' },
    graph: { label: '图谱', title: '局部图谱', icon: 'network', count: '4' },
  };
  const tags = [
    { name: '方法', count: 3 },
    { name: '研究', count: 2 },
    { name: '收件', count: 2 },
    { name: '复盘', count: 1 },
    { name: '设计', count: 1 },
    { name: '阅读', count: 1 },
  ];
  const tree = [
    {
      name: '产品',
      docs: [
        { name: '决策记录', tags: ['方法'], active: true },
        { name: '知识工作流', tags: ['方法'] },
        { name: '每周回顾', tags: ['复盘'] },
      ],
    },
    {
      name: '研究',
      docs: [
        { name: '离线检索笔记', tags: ['研究', '方法'] },
        { name: '设计评审札记', tags: ['研究', '设计'] },
        { name: '阅读清单', tags: ['阅读'] },
      ],
    },
    {
      name: '收件箱',
      docs: [
        { name: '快速捕捉', tags: ['收件'] },
        { name: '待整理链接', tags: ['收件'] },
      ],
    },
  ];
  const backlinks = [
    { source: '知识工作流', note: '把复查写进每周回顾，让结果回来验证当时的假设。' },
    { source: '每周回顾', note: '本周回看：决策记录中的「最小结构」是否足够指导新成员？' },
  ];

  const valid = (value, choices, fallback) => (choices.includes(value) ? value : fallback);
  const state = {
    variant: valid(params.get('variant'), Object.keys(variants), 'a'),
    theme: valid(params.get('theme'), Object.keys(themeLabels), 'light'),
    activeStyle: valid(params.get('style'), activeStyles, '1'),
    panel: valid(params.get('panel'), order, 'pages'),
    collapsed: params.get('collapsed') === '1',
    tagFilter: params.get('tag') || null,
  };
  const app = document.getElementById('app');
  const sidebar = document.getElementById('sidebar');
  const reviewbar = document.getElementById('reviewbar');
  if (params.get('capture') === '1') document.body.classList.add('capture');

  const icon = (name, extra = '') =>
    `<svg class="icon${extra ? ` ${extra}` : ''}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

  const hasTag = (doc, tag) => !tag || doc.tags.includes(tag);

  function pagesPanel() {
    const chip = state.tagFilter
      ? `<span class="filter-chip">#${state.tagFilter}<button type="button" data-clear-tag aria-label="清除标签筛选">×</button></span>`
      : '';
    const groups = tree
      .map((group) => {
        const docs = group.docs.filter((doc) => hasTag(doc, state.tagFilter));
        if (!docs.length) return '';
        return `<div class="tree-folder">${icon('chevron-right')}${group.name}</div>${docs
          .map(
            (doc) =>
              `<button class="tree-row${doc.active ? ' is-active' : ''}" type="button">${icon('file-text')}<span>${doc.name}</span></button>`,
          )
          .join('')}`;
      })
      .join('');
    return `<div class="pages-toolbar"><label class="search-field">${icon('search')}<input type="search" aria-label="搜索页面" placeholder="搜索页面..."/></label><button class="ghost-add" type="button" title="新建块页面" aria-label="新建页面（块编辑）">${icon('plus')}</button></div>${chip}<div class="tree">${groups || '<div class="tree-empty">没有匹配这个标签的页面</div>'}</div>`;
  }

  function tagsPanel() {
    return `<div class="panel-summary">${tags.length} 个标签 · 点击标签筛选页面</div><div class="tag-list">${tags
      .map(
        (tag) =>
          `<button class="tag-row" type="button" data-tag="${tag.name}"><span class="hash">#</span><span>${tag.name}</span><span class="count">${tag.count}</span></button>`,
      )
      .join('')}</div>`;
  }

  function backlinksPanel() {
    return `<div class="panel-summary">当前页面「决策记录」的 2 条入链</div>${backlinks
      .map(
        (item) =>
          `<article class="backlink-card"><button type="button">${icon('file-text')} ${item.source}</button><p>${item.note}</p></article>`,
      )
      .join('')}`;
  }

  function graphPanel() {
    return `<div class="panel-summary">局部图谱 · 1 跳关系</div><div class="graph-box"><svg viewBox="0 0 240 156" role="img" aria-label="决策记录的一跳关系示意图"><line x1="120" y1="76" x2="47" y2="34" stroke="var(--line-strong)" stroke-width="1.2"/><line x1="120" y1="76" x2="188" y2="35" stroke="var(--line-strong)" stroke-width="1.2"/><line x1="120" y1="76" x2="61" y2="123" stroke="var(--line-strong)" stroke-width="1.2"/><line x1="120" y1="76" x2="184" y2="121" stroke="var(--line-strong)" stroke-width="1.2"/><circle cx="47" cy="34" r="15" fill="var(--soft)" stroke="var(--line-strong)"/><circle cx="188" cy="35" r="15" fill="var(--soft)" stroke="var(--line-strong)"/><circle cx="61" cy="123" r="15" fill="var(--soft)" stroke="var(--line-strong)"/><circle cx="184" cy="121" r="15" fill="var(--soft)" stroke="var(--line-strong)"/><circle cx="120" cy="76" r="20" fill="var(--accent)"/><text x="120" y="79" text-anchor="middle" fill="var(--accent-ink)" style="font-size:9px;font-weight:700">决策记录</text><text x="47" y="57" text-anchor="middle">每周回顾</text><text x="188" y="59" text-anchor="middle">知识工作流</text><text x="61" y="146" text-anchor="middle">离线检索</text><text x="184" y="145" text-anchor="middle">设计评审</text></svg><div class="graph-legend"><span>${icon('network', 'small')} 1 个当前页面</span><span>${icon('link-2', 'small')} 4 个一跳节点</span></div></div>`;
  }

  function panelBody() {
    if (state.panel === 'tags') return tagsPanel();
    if (state.panel === 'backlinks') return backlinksPanel();
    if (state.panel === 'graph') return graphPanel();
    return pagesPanel();
  }

  function ariaTab(panel, className, extraContent) {
    const active = state.panel === panel;
    return `<button type="button" role="tab" aria-selected="${active}" tabindex="${active ? '0' : '-1'}" title="${panelInfo[panel].title}" data-panel="${panel}" class="${className}${active ? ' is-active' : ''}">${extraContent}</button>`;
  }

  function variantA() {
    const tabs = order
      .map((panel) =>
        ariaTab(
          panel,
          'a-tab',
          `${panelInfo[panel].label}${panel === 'backlinks' ? '<span class="a-count">2</span>' : ''}`,
        ),
      )
      .join('');
    return `<div class="a-tabs" role="tablist" aria-label="侧栏视图">${tabs}<button type="button" class="a-collapse" title="收起侧栏" aria-label="收起侧栏" data-collapse-sidebar>${icon('panel-left-close')}</button></div><div class="side-body" role="tabpanel">${panelBody()}</div>`;
  }

  function variantB() {
    const tabs = order
      .map((panel) =>
        ariaTab(
          panel,
          'b-tab',
          `${icon(panelInfo[panel].icon)}<span>${panelInfo[panel].label}</span>`,
        ),
      )
      .join('');
    return `<div class="b-head"><span class="b-eyebrow">知识结构</span><button type="button" class="b-collapse" title="收起侧栏" aria-label="收起侧栏" data-collapse-sidebar>${icon('panel-left-close')}</button></div><div class="b-seg" role="tablist" aria-label="侧栏视图">${tabs}</div><div class="side-body" role="tabpanel"><div class="b-panel-head">${icon(panelInfo[state.panel].icon)}<span>${panelInfo[state.panel].title}</span><small>${panelInfo[state.panel].count} 项</small></div>${panelBody()}</div>`;
  }

  function variantC() {
    const tabs = order
      .map((panel) =>
        ariaTab(
          panel,
          'c-tile',
          `<span class="c-count">${panelInfo[panel].count}</span>${icon(panelInfo[panel].icon)}<span>${panelInfo[panel].label}</span>`,
        ),
      )
      .join('');
    return `<div class="c-top"><div class="c-tiles" role="tablist" aria-label="侧栏视图">${tabs}</div><button type="button" class="c-collapse" title="收起侧栏" aria-label="收起侧栏" data-collapse-sidebar>${icon('panel-left-close')}</button></div><div class="side-body" role="tabpanel">${panelBody()}</div>`;
  }

  function updateControls() {
    document.querySelectorAll('[data-set-variant]').forEach((button) => {
      button.classList.toggle('is-on', button.dataset.setVariant === state.variant);
    });
    document.querySelectorAll('[data-set-theme]').forEach((button) => {
      button.classList.toggle('is-on', button.dataset.setTheme === state.theme);
    });
    document.querySelectorAll('[data-set-active]').forEach((button) => {
      button.classList.toggle('is-on', button.dataset.setActive === state.activeStyle);
    });
    document.getElementById('status-theme').textContent = themeLabels[state.theme];
  }

  function render() {
    app.dataset.variant = state.variant;
    app.dataset.theme = state.theme;
    app.dataset.activeStyle = state.activeStyle;
    app.dataset.activePanel = state.panel;
    app.dataset.collapsed = String(state.collapsed);
    const renderers = { a: variantA, b: variantB, c: variantC };
    sidebar.innerHTML = renderers[state.variant]();
    updateControls();
  }

  sidebar.addEventListener('click', (event) => {
    const panelButton = event.target.closest('[data-panel]');
    if (panelButton) {
      state.panel = panelButton.dataset.panel;
      render();
      return;
    }
    const tagButton = event.target.closest('[data-tag]');
    if (tagButton) {
      state.tagFilter = tagButton.dataset.tag;
      state.panel = 'pages';
      render();
      return;
    }
    if (event.target.closest('[data-clear-tag]')) {
      state.tagFilter = null;
      render();
      return;
    }
    if (event.target.closest('[data-collapse-sidebar]')) {
      state.collapsed = true;
      render();
      document.getElementById('sidebar-reopen')?.focus();
    }
  });

  sidebar.addEventListener('keydown', (event) => {
    const tab = event.target.closest('[role="tab"]');
    if (!tab) return;
    let next = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = 1;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = -1;
    else if (event.key === 'Home') next = -order.indexOf(state.panel);
    else if (event.key === 'End') next = order.length - 1 - order.indexOf(state.panel);
    else return;
    event.preventDefault();
    const index = order.indexOf(tab.dataset.panel);
    state.panel = order[(index + next + order.length) % order.length];
    render();
    requestAnimationFrame(() =>
      sidebar.querySelector(`[data-panel="${state.panel}"]`)?.focus({ preventScroll: true }),
    );
  });

  document.addEventListener('click', (event) => {
    if (event.target.closest('#sidebar-reopen')) {
      state.collapsed = false;
      render();
      sidebar.querySelector('[role="tab"]')?.focus({ preventScroll: true });
      return;
    }
    const variantButton = event.target.closest('[data-set-variant]');
    if (variantButton) {
      state.variant = variantButton.dataset.setVariant;
      state.collapsed = false;
      render();
      return;
    }
    const themeButton = event.target.closest('[data-set-theme]');
    if (themeButton) {
      state.theme = themeButton.dataset.setTheme;
      render();
      return;
    }
    const activeStyleButton = event.target.closest('[data-set-active]');
    if (activeStyleButton) {
      state.activeStyle = activeStyleButton.dataset.setActive;
      render();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof HTMLInputElement) return;
    const key = event.key.toLowerCase();
    if (key === '1' || key === '2' || key === '3') {
      state.variant = ['a', 'b', 'c'][Number(key) - 1];
      state.collapsed = false;
      render();
    }
  });

  render();
})();
