(() => {
  'use strict';

  const ASSETS = window.__NX_ASSETS__;
  const THEME_OPTIONS = window.__NX_THEMES__;
  const THEME_BY_ID = Object.fromEntries(THEME_OPTIONS.map((theme) => [theme.id, theme]));
  const PARAMS = new URLSearchParams(window.location.search);
  const CAPTURE = PARAMS.get('preview') === '1' || PARAMS.get('capture') === '1';
  if (CAPTURE) document.body.classList.add('capture');

  function systemAppearance() {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  const ALLOWED = {
    direction: ['folio', 'relay', 'studio'],
    scene: ['page', 'empty'],
    theme: ['light', 'dark'],
    viewport: ['wide', 'narrow'],
    platform: ['win', 'mac'],
    dock: ['open', 'closed'],
    dockKind: ['ai', 'git', 'properties'],
  };

  function pick(key, fallback) {
    const value = PARAMS.get(key);
    return ALLOWED[key].includes(value) ? value : fallback;
  }

  const DIRECTION_COPY = {
    folio: { name: 'Folio', cn: '书斋' },
    relay: { name: 'Relay', cn: '指挥台' },
    studio: { name: 'Studio', cn: '工作台' },
  };
  const PANELS = [
    { id: 'pages', label: '页面', longLabel: '页面', icon: 'list-tree' },
    { id: 'tags', label: '标签', longLabel: '标签', icon: 'tags' },
    { id: 'backlinks', label: '反链', longLabel: '反向链接', icon: 'link-2' },
    { id: 'graph', label: '图谱', longLabel: '局部图谱', icon: 'network' },
  ];
  const PANEL_BY_ID = Object.fromEntries(PANELS.map((panel) => [panel.id, panel]));
  const FOLDERS = [
    { id: '01', name: '01 方法', pageIds: ['decision', 'workflow', 'weekly'] },
    { id: '02', name: '02 项目', pageIds: ['principles', 'sync', 'budget'] },
    { id: '03', name: '03 阅读', pageIds: ['thinking', 'memory'] },
  ];
  const PERMISSIONS = ['对话（只读）', '编辑（逐轮审批）', '完全权限'];
  const SETTINGS_SECTIONS = [
    { id: 'appearance', label: '外观', icon: 'sun' },
    { id: 'editor', label: '编辑器', icon: 'square-pen' },
    { id: 'ai', label: 'AI', icon: 'sparkles' },
    { id: 'git', label: 'Git 与同步', icon: 'git-branch' },
    { id: 'shortcuts', label: '快捷键', icon: 'command' },
    { id: 'plugins', label: '插件', icon: 'archive' },
    { id: 'about', label: '更新与关于', icon: 'circle-check' },
  ];

  document.title = 'NexNote · 05 Shell 方向评审';

  function linkDoc(id, label) {
    return `<button type="button" class="wikilink" data-action="open-doc" data-doc="${id}">${label || DOCS[id].title}</button>`;
  }

  const DOCS = {
    decision: {
      id: 'decision',
      title: '如何写一份可复用的决策记录',
      short: '决策记录',
      kind: 'page',
      folder: '01',
      path: '01 方法 / 决策',
      tags: ['决策', '写作', '方法论'],
      updated: '2 小时前更新',
      chars: '1,160 字符',
      confidence: 87,
      backlinks: ['weekly', 'workflow', 'principles'],
      lead: '好的决策记录不是会议纪要。它保留的是当时看见的约束、放弃的选项，以及后来验证或推翻它的证据。',
      sections: [
        {
          heading: '先写清楚要决定的到底是什么',
          paragraphs: [
            '把“要不要做某个项目”改写成一句有边界的决策问题。补上时间窗口、资源上限和不能牺牲的条件，后面的讨论才不会被立场带着走。',
          ],
          quote: '一份决策记录的价值，不在于证明当时正确，而在于让三个月后的自己知道：为什么那样选。',
        },
        {
          heading: '一页足够的最小结构',
          items: [
            '<strong class="doc-strong">背景与约束</strong> —— 当时知道什么，哪些条件不能让步。',
            '<strong class="doc-strong">可选项与代价</strong> —— 至少写下一个认真考虑过、但最后没有选的方案。',
            '<strong class="doc-strong">决策与负责人</strong> —— 选择了什么，谁负责让它继续向前。',
            '<strong class="doc-strong">复查条件</strong> —— 什么时候、看到什么信号时，重新打开这份记录。',
          ],
        },
        {
          heading: '把复查变成下一次输入',
          paragraphs: [
            `把复查写进 ${linkDoc('weekly', '每周回顾模板')}，而不是留在脑海里。等结果回来，再把它补成一份可对照的复盘；这份记录也会进入 ${linkDoc('workflow', '从收集到复用的工作流')}。`,
          ],
        },
      ],
      task: '在周五回顾时，补上实际结果',
      footnote: '当前页面 · 4 个块标题 · 最后修改来自本地自动保存',
    },
    principles: {
      id: 'principles',
      title: '产品原则：先让状态真实',
      short: '状态真实',
      kind: 'page',
      folder: '02',
      path: '02 项目 / 产品原则',
      tags: ['产品', '原则'],
      updated: '昨天更新',
      chars: '860 字符',
      confidence: 82,
      backlinks: ['decision', 'workflow'],
      lead: '当界面看起来完成、实际却没有完成时，用户失去的不只是一次操作，而是对系统的信任。',
      sections: [
        {
          heading: '状态是不可省略的产品内容',
          paragraphs: [
            '加载、空、离线、失败和完成必须能被区分。相同的外观和文案不能同时表达这些不同的事实。',
            '当系统暂时不知道答案，应该说明它正在确认什么，而不是用“暂无数据”掩盖问题。',
          ],
        },
        {
          heading: '恢复入口比错误文案更重要',
          paragraphs: [
            '一次失败如果没有可执行的下一次动作，就仍然是一个未解决的问题。在触发位置提供重试、定位或恢复，才构成完整反馈。',
          ],
        },
      ],
      footnote: '当前页面 · 产品原则示例内容',
    },
    workflow: {
      id: 'workflow',
      title: '从收集到复用：知识管理的工作流',
      short: '知识工作流',
      kind: 'page',
      folder: '01',
      path: '01 方法 / 工作流',
      tags: ['知识管理', '方法论'],
      updated: '昨天更新',
      chars: '930 字符',
      confidence: 79,
      backlinks: ['decision', 'weekly', 'memory'],
      lead: '知识库的价值不在于存了多少，而在于下一次做判断时，能否重新找到并使用它。',
      sections: [
        {
          heading: '收集只是入口',
          paragraphs: [
            '捕获一条材料时只做最轻的处理：保留来源，写一句为什么它值得回来。不要在最需要速度的时候强迫自己完成分类。',
          ],
        },
        {
          heading: '让每篇页面有一个可复用的用途',
          paragraphs: [
            `方法类页面写成可以照做的步骤，例如 ${linkDoc('decision', '如何写决策记录')}；项目类页面留下真实的取舍；阅读笔记则只保留会改变判断的部分。`,
          ],
        },
      ],
      footnote: '当前页面 · 方法示例内容',
    },
    weekly: {
      id: 'weekly',
      title: '每周回顾模板',
      short: '每周回顾',
      kind: 'page',
      folder: '01',
      path: '01 方法 / 回顾',
      tags: ['回顾', '模板'],
      updated: '3 天前更新',
      chars: '640 字符',
      confidence: 74,
      backlinks: ['decision', 'workflow'],
      lead: '给每周留出二十分钟，把“做过什么”转成“下一周如何判断得更好”。',
      sections: [
        {
          heading: '先看证据，再看感受',
          items: [
            '本周哪个判断得到了新证据？把它补回对应的决策记录。',
            '哪件反复出现的小事，其实值得沉淀成一篇可复用的页面？',
            '下周有哪个复查条件会到期？提前安排时间。',
          ],
        },
        {
          heading: '收尾',
          paragraphs: [
            `只保留三件最重要的事，并为每件事写下可验证的完成状态。回顾结束后，回到 ${linkDoc('decision', '决策记录')} 补上实际结果。`,
          ],
        },
      ],
      footnote: '当前页面 · 回顾模板示例内容',
    },
    sync: {
      id: 'sync',
      title: '同步冲突的沟通规范',
      short: '冲突沟通',
      kind: 'page',
      folder: '02',
      path: '02 项目 / 同步规范',
      tags: ['产品', '同步'],
      updated: '4 天前更新',
      chars: '720 字符',
      confidence: 76,
      backlinks: ['principles'],
      lead: '冲突不是同步失败的同义词。界面必须准确说明是哪种冲突、影响什么，以及哪些操作仍然安全。',
      sections: [
        {
          heading: '先说清楚哪份内容正在被保护',
          paragraphs: [
            '外部编辑冲突、二进制编辑器冲突与同步冲突有不同的恢复路径。除非用户能看懂差异和后果，否则不要求用户选择“保留哪一边”。',
          ],
        },
        {
          heading: '不要把关键失败降级成短暂提示',
          paragraphs: [
            '同步被阻塞时，状态应持续可见，并能直达诊断或恢复入口。恢复之后还要展示可验证的结果。',
          ],
        },
      ],
      footnote: '当前页面 · 同步规范示例内容',
    },
    thinking: {
      id: 'thinking',
      title: '《思考，快与慢》摘录',
      short: '思考摘录',
      kind: 'page',
      folder: '03',
      path: '03 阅读 / 判断与偏差',
      tags: ['阅读', '判断'],
      updated: '上周更新',
      chars: '510 字符',
      confidence: 64,
      backlinks: ['memory'],
      lead: '我们容易在信息不足时迅速构建一个连贯的故事，然后把这个故事当成事实。',
      sections: [
        {
          heading: '留一个反证的位置',
          paragraphs: [
            '做重要判断时，刻意写下会推翻当前结论的证据。不是为了犹豫，而是为了让复查条件有落点。',
          ],
        },
      ],
      footnote: '当前页面 · 阅读摘录示例内容',
    },
    memory: {
      id: 'memory',
      title: '为什么写下来比记住更重要',
      short: '写下来',
      kind: 'page',
      folder: '03',
      path: '03 阅读 / 记忆与记录',
      tags: ['写作', '记忆'],
      updated: '上周更新',
      chars: '430 字符',
      confidence: 68,
      backlinks: ['thinking'],
      lead: '记录不是记忆的备份，而是思考得以继续加工的工作面。',
      sections: [
        {
          heading: '把工作记忆交给页面',
          paragraphs: [
            '当细节被写在页面上，大脑就能把注意力留给比较、质疑和连接。写下来的过程本身也会暴露论证里缺失的那一步。',
          ],
        },
      ],
      footnote: '当前页面 · 阅读摘要示例内容',
    },
    budget: {
      id: 'budget',
      title: '年度阅读计划.xlsx',
      short: '阅读计划.xlsx',
      kind: 'xlsx',
      folder: '02',
      path: '02 项目 / 年度阅读计划',
      tags: ['阅读', '计划'],
      updated: '5 天前更新',
      chars: '1 个工作表',
      confidence: 81,
      backlinks: [],
    },
    untitled: {
      id: 'untitled',
      title: '未命名页面',
      short: '未命名',
      kind: 'page',
      folder: '01',
      path: '01 方法 / 未命名页面',
      tags: [],
      updated: '刚刚创建',
      chars: '0 字符',
      confidence: null,
      backlinks: [],
      lead: '从这里开始写下第一个想法。输入 / 可以直接插入标题、列表、代码块或当前支持的块类型。',
      sections: [
        {
          heading: '下一步',
          paragraphs: [
            '这段内容属于 Shell 评审原型。真正的块编辑器、属性编辑与自动保存仍由现有编辑器能力承接。',
          ],
        },
      ],
      footnote: '当前页面 · 尚未保存任何修改',
    },
    untitledMd: {
      id: 'untitledMd',
      title: '未命名.md',
      short: '未命名.md',
      kind: 'markdown',
      folder: '01',
      path: '01 方法 / 未命名.md',
      tags: [],
      updated: '刚刚创建',
      chars: '0 字符',
      confidence: null,
      backlinks: [],
      lead: '这是新建的 Markdown 页面。它会在同一个 Tab 内保留源码、分栏与预览三种视图状态。',
      sections: [
        {
          heading: 'Markdown View',
          paragraphs: [
            '源码、分栏、预览属于当前 Tab 的临时呈现状态，关闭 Tab 后由新 Tab 重建。Shell 只提供稳定的标签、布局与工具栏容器。',
          ],
        },
      ],
      footnote: '当前页面 · Markdown 文档 · 尚未保存任何修改',
    },
    untitledXlsx: {
      id: 'untitledXlsx',
      title: '未命名表格.xlsx',
      short: '未命名表格.xlsx',
      kind: 'xlsx',
      folder: '01',
      path: '01 方法 / 未命名表格.xlsx',
      tags: [],
      updated: '刚刚创建',
      chars: '空白工作簿 · 1 个工作表',
      confidence: null,
      backlinks: [],
      footnote: '当前页面 · XLSX 编辑器宿主 · 尚未保存任何修改',
    },
    untitledXmind: {
      id: 'untitledXmind',
      title: '未命名思维导图.xmind',
      short: '未命名思维导图.xmind',
      kind: 'mindmap',
      folder: '01',
      path: '01 方法 / 未命名思维导图.xmind',
      tags: [],
      updated: '刚刚创建',
      chars: '中心主题',
      confidence: null,
      backlinks: [],
      footnote: '当前页面 · XMind 编辑器宿主 · 尚未保存任何修改',
    },
    welcome: {
      id: 'welcome',
      title: '开始',
      short: '开始',
      kind: 'welcome',
      path: '知识库',
      tags: [],
      backlinks: [],
      updated: '刚刚',
      chars: '0 字符',
    },
    settings: {
      id: 'settings',
      title: '设置',
      short: '设置',
      kind: 'settings',
      folder: '',
      path: '应用设置',
      tags: [],
      backlinks: [],
      updated: '',
      chars: '',
    },
  };

  const START_TABS = ['decision', 'principles', 'budget'];
  const DRAFT_IDS = new Set(['untitled', 'untitledMd', 'untitledXlsx', 'untitledXmind']);

  function isHiddenDraft(doc) {
    return DRAFT_IDS.has(doc.id) && !state.tabs.includes(doc.id);
  }

  function defaultDock(direction, viewport) {
    if (viewport === 'narrow') return false;
    if (window.innerWidth <= 1320) return false;
    return direction !== 'folio';
  }

  function isCompactLayout() {
    return state.compact || state.viewport === 'narrow';
  }

  const initialViewport = pick('viewport', 'wide');
  const initialCompact = initialViewport === 'narrow' || window.innerWidth <= 1120;
  const requestedThemeId = PARAMS.get('themePreset') || PARAMS.get('theme') || 'light';
  const initialThemePreset = THEME_BY_ID[requestedThemeId] || THEME_BY_ID.light;
  const initialTheme =
    initialThemePreset.mode === 'system' ? systemAppearance() : initialThemePreset.mode;

  const state = {
    direction: pick('direction', 'relay'),
    scene: pick('scene', 'page'),
    theme: initialTheme,
    themePreset: initialThemePreset.id,
    viewport: initialViewport,
    compact: initialCompact,
    platform: pick('platform', 'win'),
    dockOpen: PARAMS.get('dock') ? pick('dock', 'closed') === 'open' : false,
    dockKind: pick('dockKind', 'ai'),
    sidebarOpen: initialViewport === 'wide' && !initialCompact,
    sidebarCollapsed: initialCompact,
    panel: 'pages',
    pageQuery: '',
    filterTag: '',
    folders: { '01': true, '02': true, '03': true },
    tabs: [...START_TABS],
    activeTab: 'decision',
    overlay: null,
    paletteQuery: '',
    paletteIndex: 0,
    paletteReturnFocus: '',
    dockReturnFocus: 'ai-button',
    settingsSection: 'appearance',
    perm: 0,
    aiDraft: '',
    contextPlus: false,
    aiMessages: [],
    taskDone: false,
    aiTimer: null,
  };

  if (!PARAMS.get('dock')) {
    state.dockOpen = initialCompact ? false : defaultDock(state.direction, initialViewport);
  }
  if (state.scene === 'empty') {
    state.activeTab = 'welcome';
    state.dockOpen = false;
  }
  const requestedSettings = PARAMS.get('settings');
  if (requestedSettings === '1' || SETTINGS_SECTIONS.some((section) => section.id === requestedSettings)) {
    state.scene = 'page';
    if (!state.tabs.includes('settings')) state.tabs.push('settings');
    state.activeTab = 'settings';
    state.settingsSection = SETTINGS_SECTIONS.some((section) => section.id === requestedSettings)
      ? requestedSettings
      : 'appearance';
  }
  if (PARAMS.get('sidebar') === 'closed' && state.viewport === 'wide') {
    state.sidebarOpen = false;
  }

  const shell = document.getElementById('app');
  const reviewBar = document.getElementById('reviewBar');
  const reviewSubtitle = document.getElementById('reviewSubtitle');
  const toastRoot = document.getElementById('toastRoot');
  let toastTimer = null;
  let lastRenderedTab = state.activeTab;
  let lastRenderedDirection = state.direction;

  function esc(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function ic(name, size = '') {
    return `<svg class="ic ${size}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }

  function shortcut(letter) {
    return state.platform === 'mac'
      ? `⌘${letter === ',' ? ',' : letter}`
      : letter === ','
        ? 'Ctrl ,'
        : `Ctrl ${letter}`;
  }

  function brandAsset() {
    return state.theme === 'dark' ? ASSETS.lockupDark : ASSETS.lockupLight;
  }

  function brandMarkAsset() {
    return state.theme === 'dark' ? ASSETS.markReverse : ASSETS.mark;
  }

  function themeStatusLabel() {
    const theme = THEME_BY_ID[state.themePreset] || THEME_BY_ID.light;
    if (theme.id === 'system') return `跟随系统 · ${state.theme === 'light' ? '亮' : '暗'}`;
    return theme.name;
  }

  function activeDoc() {
    if (state.scene === 'empty') return null;
    return DOCS[state.activeTab] || DOCS.decision;
  }

  function visibleTabIds() {
    if (state.scene === 'empty') return ['welcome'];
    return state.tabs;
  }

  function titleForTab(id) {
    return DOCS[id]?.title || '未命名页面';
  }

  function docIcon(doc) {
    if (doc?.kind === 'xlsx') return 'file-spreadsheet';
    if (doc?.kind === 'mindmap') return 'network';
    return 'file-text';
  }

  function iconForTab(id) {
    const doc = DOCS[id];
    if (id === 'welcome') return 'house';
    if (id === 'settings') return 'settings';
    return docIcon(doc);
  }

  function hasModal() {
    return state.overlay === 'palette';
  }

  function showToast(text) {
    window.clearTimeout(toastTimer);
    toastRoot.innerHTML = `<div class="toast" role="status">${esc(text)}</div>`;
    toastTimer = window.setTimeout(() => {
      toastRoot.innerHTML = '';
    }, 3200);
  }

  function syncControls() {
    const activeTheme = THEME_BY_ID[state.themePreset] || THEME_BY_ID.light;
    shell.dataset.direction = state.direction;
    shell.dataset.theme = state.theme;
    shell.dataset.themePreset = activeTheme.id;
    shell.dataset.scene = state.scene;
    shell.dataset.viewport = state.viewport;
    shell.dataset.platform = state.platform;
    shell.removeAttribute('style');
    if (activeTheme.tokens) {
      for (const [token, value] of Object.entries(activeTheme.tokens)) {
        shell.style.setProperty(token, value);
      }
    }
    document.body.dataset.theme = state.theme;
    document.body.dataset.direction = state.direction;
    const themeLabel =
      activeTheme.id === 'system'
        ? `跟随系统 · ${state.theme === 'light' ? '亮' : '暗'}`
        : activeTheme.name;
    reviewSubtitle.textContent = `${DIRECTION_COPY[state.direction].name} · ${state.scene === 'page' ? '普通页面' : '空库'} · ${themeLabel}`;
    document.querySelectorAll('[data-review-set]').forEach((button) => {
      const key = button.dataset.reviewSet;
      const pressed =
        key === 'theme'
          ? state.themePreset === button.dataset.value
          : state[key] === button.dataset.value;
      button.setAttribute('aria-pressed', String(pressed));
    });
  }

  function syncUrl() {
    if (CAPTURE) return;
    const next = new URLSearchParams();
    next.set('direction', state.direction);
    next.set('scene', state.scene);
    next.set('theme', state.theme);
    if (!['light', 'dark'].includes(state.themePreset)) next.set('themePreset', state.themePreset);
    next.set('viewport', state.viewport);
    next.set('platform', state.platform);
    if (state.activeTab === 'settings') next.set('settings', state.settingsSection);
    if (state.dockOpen) {
      next.set('dock', 'open');
      next.set('dockKind', state.dockKind);
    }
    try {
      window.history.replaceState(null, '', `${window.location.pathname}?${next.toString()}${window.location.hash}`);
    } catch {
      // Local file previews can deny history replacement; the in-memory state remains authoritative.
    }
  }

  function renderArchiveState(message) {
    return `<div class="tree-empty">${message}</div>`;
  }

  function getFilteredPages() {
    const pool = Object.values(DOCS).filter(
      (doc) =>
        doc.folder &&
        doc.id !== 'settings' &&
        doc.id !== 'welcome' &&
        !isHiddenDraft(doc),
    );
    const query = state.pageQuery.trim().toLocaleLowerCase();
    return pool.filter((doc) => {
      if (state.filterTag && !doc.tags.includes(state.filterTag)) return false;
      if (query && !doc.title.toLocaleLowerCase().includes(query)) return false;
      return true;
    });
  }

  function renderPageTree() {
    if (state.scene === 'empty') {
      return renderArchiveState('这个知识库还没有页面。<br>从“新建页面”开始写第一页。');
    }
    const filtered = getFilteredPages();
    const searching = state.pageQuery.trim() || state.filterTag;
    if (filtered.length === 0) {
      return `<div class="tree-empty">没有符合条件的页面。<br>可以换个关键词，或清除当前筛选。</div>`;
    }
    const rows = FOLDERS.map((folder) => {
      const docs = filtered.filter((doc) => doc.folder === folder.id);
      if (docs.length === 0) return '';
      const open = searching ? true : state.folders[folder.id];
      const folderIcon = open ? 'folder-open' : 'folder';
      const pageRows = docs
        .map((doc) => {
          const active = state.scene === 'page' && state.activeTab === doc.id;
          const icon = docIcon(doc);
          const kindLabel = doc.kind === 'xlsx' ? 'XLSX' : doc.kind === 'mindmap' ? 'XMIND' : '';
          return `<button type="button" class="tree-page ${active ? 'is-active' : ''}" role="treeitem" aria-current="${active ? 'page' : 'false'}" data-action="open-doc" data-doc="${doc.id}" data-focus-key="tree-${doc.id}" title="${esc(doc.path)}"><svg class="ic sm" aria-hidden="true"><use href="#i-${icon}"></use></svg><span class="page-name">${esc(doc.title)}</span>${kindLabel ? `<span class="page-kind">${kindLabel}</span>` : ''}</button>`;
        })
        .join('');
      return `<div role="none"><button type="button" class="tree-folder-row" role="treeitem" aria-expanded="${open}" data-action="toggle-folder" data-folder="${folder.id}" data-focus-key="folder-${folder.id}">${ic(open ? 'chevron-down' : 'chevron-right', 'xs')}${ic(folderIcon, 'sm')}<span class="folder-name">${esc(folder.name)}</span><span class="folder-count">${docs.length}</span></button>${open ? `<div class="tree-children" role="group">${pageRows}</div>` : ''}</div>`;
    }).join('');
    return `<div class="tree-list" role="tree" aria-label="页面树">${rows}</div>`;
  }

  function renderTagsPanel() {
    if (state.scene === 'empty') return renderArchiveState('还没有标签。<br>为页面添加标签后会出现在这里。');
    const counts = new Map();
    Object.values(DOCS)
      .filter((doc) => doc.tags?.length && doc.folder)
      .forEach((doc) => doc.tags.forEach((tag) => counts.set(tag, (counts.get(tag) || 0) + 1)));
    const rows = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
      .map(([tag, count]) => `<button type="button" class="tag-row" data-action="filter-tag" data-tag="${esc(tag)}" data-focus-key="tag-${esc(tag)}"><span class="tag-hash">#</span><span>${esc(tag)}</span><span class="tag-count">${count}</span></button>`)
      .join('');
    return `<div class="panel-section-label">全部标签<span class="spacer"></span>${counts.size} 个</div><div class="tag-cloud">${rows}</div>`;
  }

  function renderBacklinksPanel() {
    const doc = activeDoc();
    if (!doc) return renderArchiveState('打开一篇页面后，可以在这里查看谁引用了它。');
    const links = doc.backlinks || [];
    if (links.length === 0) return renderArchiveState('这篇页面还没有反向链接。');
    const items = links
      .filter((id) => DOCS[id])
      .map((id) => {
        const source = DOCS[id];
        return `<button type="button" class="backlink-card" data-action="open-doc" data-doc="${id}" data-focus-key="backlink-${id}"><span class="backlink-title">${ic('file-text', 'sm')}${esc(source.title)}</span><span class="backlink-excerpt">${esc(source.lead || '在正文中引用当前页面。')}</span><span class="backlink-path">${esc(source.path)}</span></button>`;
      })
      .join('');
    return `<div class="panel-section-label">引用当前页面<span class="spacer"></span>${links.length}</div><div class="backlink-list">${items}</div>`;
  }

  function renderGraphPanel() {
    const doc = activeDoc();
    if (!doc) return renderArchiveState('打开一篇页面后，可以查看它的一度关系。');
    const neighbors = (doc.backlinks || []).filter((id) => DOCS[id]).slice(0, 3);
    const positions = [
      { x: 19, y: 26 },
      { x: 81, y: 23 },
      { x: 78, y: 77 },
    ];
    const lines = neighbors
      .map((_, index) => `<line x1="50" y1="51" x2="${positions[index].x}" y2="${positions[index].y}"/>`)
      .join('');
    const nodes = neighbors
      .map((id, index) => `<button type="button" class="graph-node" style="left:${positions[index].x}%;top:${positions[index].y}%" data-action="open-doc" data-doc="${id}" title="${esc(DOCS[id].title)}">${ic('file-text', 'xs')}<span class="node-label">${esc(DOCS[id].short || DOCS[id].title)}</span></button>`)
      .join('');
    return `<div class="graph-shell" role="group" aria-label="局部图谱：1 跳"><svg class="graph-edges" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${lines}</svg><button type="button" class="graph-node center" style="left:50%;top:51%" data-action="open-doc" data-doc="${doc.id}" title="${esc(doc.title)}">${ic('file-text', 'xs')}<span class="node-label">${esc(doc.short || doc.title)}</span></button>${nodes}</div><div class="panel-section-label">1 跳关系<span class="spacer"></span>${neighbors.length} 个相邻节点</div><div class="graph-note">节点来自当前页面的双链。点击节点会打开对应页面。</div>`;
  }

  function renderSidebarBody() {
    if (state.panel === 'tags') return renderTagsPanel();
    if (state.panel === 'backlinks') return renderBacklinksPanel();
    if (state.panel === 'graph') return renderGraphPanel();
    const disabledSearch = state.scene === 'empty';
    const filterRow = state.filterTag ? `<div class="panel-filter-row"><span class="tag-filter-chip">#${esc(state.filterTag)} <button type="button" data-action="clear-tag-filter" aria-label="清除标签筛选" title="清除标签筛选">${ic('x', 'xs')}</button></span></div>` : '';
    const search = `<div class="panel-search-shell"><label class="sr-only" for="page-search">筛选页面</label><div class="panel-search-tools"><div class="panel-search">${ic('search', 'sm')}<input id="page-search" data-page-search data-focus-key="page-search" type="search" value="${esc(state.pageQuery)}" placeholder="筛选页面…" autocomplete="off" ${disabledSearch ? 'disabled' : ''}/>${state.pageQuery ? `<button type="button" class="panel-search-clear" data-action="clear-page-search" aria-label="清除筛选" title="清除筛选">${ic('x', 'xs')}</button>` : ''}</div><button type="button" class="panel-new-trigger" data-action="new-page" data-focus-key="new-page" aria-label="新建块页面" aria-haspopup="menu" title="新建块页面 · 悬停查看更多选项">${ic('plus', 'sm')}</button></div><div class="new-options-menu" role="menu" aria-label="其他新建选项"><div class="new-options-card"><div class="new-options-caption">其他新建选项</div><button type="button" class="new-option" role="menuitem" data-action="new-markdown" data-focus-key="new-markdown-option">${ic('file-text', 'sm')}<span class="new-option-copy"><strong>Markdown 文档</strong><small>源码 · 分栏 · 预览</small></span></button><button type="button" class="new-option" role="menuitem" data-action="new-xlsx" data-focus-key="new-xlsx-option">${ic('file-spreadsheet', 'sm')}<span class="new-option-copy"><strong>XLSX 表格</strong><small>表格 · 原生宿主</small></span></button><button type="button" class="new-option" role="menuitem" data-action="new-xmind" data-focus-key="new-xmind-option">${ic('network', 'sm')}<span class="new-option-copy"><strong>XMind 思维导图</strong><small>画布 · 原生宿主</small></span></button></div></div></div>`;
    return `${search}${filterRow}${renderPageTree()}`;
  }

  function renderPanelTabs(prefix) {
    return PANELS.map((panel) => {
      const active = state.panel === panel.id;
      if (prefix === 'folio') {
        return `<button type="button" class="folio-panel-tab" role="tab" aria-selected="${active}" title="${panel.longLabel}" data-action="set-panel" data-panel="${panel.id}" data-focus-key="panel-${panel.id}">${ic(panel.icon, 'sm')}<span class="side-copy">${panel.label}</span></button>`;
      }
      return `<button type="button" class="relay-rail-btn" aria-pressed="${active}" title="${panel.longLabel}" data-action="set-panel" data-panel="${panel.id}" data-focus-key="rail-${panel.id}">${ic(panel.icon)}<span>${panel.label}</span>${panel.id === 'backlinks' && activeDoc()?.backlinks?.length ? `<span class="relay-rail-count">${Math.min(9, activeDoc().backlinks.length)}</span>` : ''}</button>`;
    }).join('');
  }

  function renderStudioRail() {
    return PANELS.map((panel) => {
      const active = state.panel === panel.id;
      const count = panel.id === 'backlinks' && activeDoc()?.backlinks?.length;
      return `<button type="button" class="studio-rail-btn" aria-pressed="${active}" title="${panel.longLabel}" data-action="set-panel" data-panel="${panel.id}" data-focus-key="rail-${panel.id}">${ic(panel.icon)}<span>${panel.label}</span>${count ? `<span class="studio-rail-count">${Math.min(9, count)}</span>` : ''}</button>`;
    }).join('');
  }

  function docMetaHtml(doc) {
    const tags = (doc.tags || []).map((tag) => `<button type="button" class="doc-tag" data-action="filter-tag" data-tag="${esc(tag)}" title="在页面树中筛选 #${esc(tag)}">${esc(tag)}</button>`).join('');
    const saved = state.direction === 'relay' ? `<span class="doc-meta-item saved">${ic('circle-check', 'xs')} 已保存</span>` : '';
    const confidence = doc.confidence == null ? '' : `<span class="doc-meta-item" title="由 Git 提交历史计算的 Confidence">${ic('circle-check', 'xs')} 置信度 ${doc.confidence}</span>`;
    return `<div class="doc-meta"><span class="doc-meta-item">${ic('clock', 'xs')} ${esc(doc.updated)}</span><span class="doc-meta-item">${ic('hash', 'xs')} ${esc(doc.chars)}</span>${confidence}${tags}${saved}</div>`;
  }

  function renderDocHeader(doc) {
    return `<div class="doc-crumbs"><span>${esc(doc.path)}</span></div><div class="doc-title-row"><h1 class="doc-title">${esc(doc.title)}</h1><div class="doc-title-actions"><button type="button" class="icon-btn" title="文档属性" aria-label="打开文档属性" data-action="toggle-dock" data-kind="properties" data-focus-key="properties-button">${ic('sliders-horizontal', 'sm')}</button><button type="button" class="icon-btn" title="更多页面操作" aria-label="更多页面操作" data-action="page-more" data-focus-key="page-more">${ic('ellipsis', 'sm')}</button></div></div>${docMetaHtml(doc)}`;
  }

  function inlineRich(text) {
    return text
      .replaceAll('[[weekly]]', linkDoc('weekly', '每周回顾模板'))
      .replaceAll('[[workflow]]', linkDoc('workflow', '从收集到复用的工作流'))
      .replaceAll('[[decision]]', linkDoc('decision', '决策记录'))
      .replaceAll('[[principles]]', linkDoc('principles', '产品原则'));
  }

  function renderDocArticle(doc) {
    if (doc.kind === 'xlsx') return renderBinaryArticle(doc);
    if (doc.kind === 'mindmap') return renderMindmapArticle(doc);
    let body = `<p class="doc-lead">${inlineRich(doc.lead || '')}</p>`;
    for (const section of doc.sections || []) {
      body += `<h2 class="doc-h2">${esc(section.heading)}</h2>`;
      for (const paragraph of section.paragraphs || []) {
        body += `<p class="doc-p">${inlineRich(paragraph)}</p>`;
      }
      if (section.quote) body += `<blockquote class="doc-quote">${inlineRich(section.quote)}</blockquote>`;
      if (section.items) {
        body += `<ol class="doc-list">${section.items.map((item, index) => `<li><span class="doc-num">${String(index + 1).padStart(2, '0')}</span><span>${inlineRich(item)}</span></li>`).join('')}</ol>`;
      }
    }
    if (doc.task) {
      body += `<label class="doc-task"><input type="checkbox" data-task ${state.taskDone ? 'checked' : ''}/><span>${esc(doc.task)}</span></label>`;
    }
    return `<article class="doc-prose">${renderDocHeader(doc)}${body}<div class="doc-footnote">${esc(doc.footnote || '')}</div></article>`;
  }

  function renderBinaryArticle(doc) {
    const isReadingPlan = doc.id === 'budget';
    const rows = isReadingPlan
      ? [
          ['1', 'The Beginning of Infinity', 'David Deutsch', '在读', '2026-11-02', '第 4 章'],
          ['2', 'How to Take Smart Notes', 'Sönke Ahrens', '待读', '2026-12-01', ''],
          ['3', 'The Design of Everyday Things', 'Don Norman', '已读', '2026-09-18', '回顾 2 则'],
          ['4', 'Where Good Ideas Come From', 'Steven Johnson', '待读', '2027-01-08', ''],
          ['5', 'The Art of Doing Science and Engineering', 'Richard Hamming', '在读', '2026-11-16', '读到第 6 章'],
        ]
      : Array.from({ length: 7 }, (_, row) => [String(row + 1), '', '', '', '', '']);
    const columns = isReadingPlan
      ? ['A · 书名', 'B · 作者', 'C · 状态', 'D · 计划开始', 'E · 笔记']
      : ['A', 'B', 'C', 'D', 'E'];
    const summary = isReadingPlan ? '5 行 × 6 列' : '空白工作簿 · 1 个工作表';
    return `<article class="doc-prose"><div class="doc-crumbs"><span>${esc(doc.path)}</span></div><div class="doc-title-row"><h1 class="doc-title">${esc(doc.title)}</h1></div>${docMetaHtml(doc)}<div class="binary-host"><div class="binary-toolbar"><strong>Sheet1</strong><span>·</span><span>${summary}</span><span>·</span><span>原生 WebContentsView 宿主</span><span style="margin-left:auto">${isReadingPlan ? '只读示例' : '新文档'}</span></div><div class="binary-grid-wrap"><table class="binary-grid" aria-label="${isReadingPlan ? '年度阅读计划预览' : esc(doc.title) + '预览'}"><thead><tr><th></th>${columns.map((column) => `<th>${esc(column)}</th>`).join('')}</tr></thead><tbody>${rows.map((row, rowIndex) => `<tr>${row.map((cell, index) => `<td class="${(isReadingPlan && index === 2) || (!isReadingPlan && index === 1 && rowIndex === 0) ? 'cell-active' : ''}">${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><div class="binary-host-note">${ic('shield-check', 'sm')}<span>原生编辑器继续承载此 Tab。全局层打开时，Shell 必须暂避或接管视图层级，不能让 Popover / Dialog 被 WebContentsView 遮挡。</span></div></div><div class="doc-footnote">${esc(doc.footnote || '当前页面 · XLSX 编辑器宿主占位示例')}</div></article>`;
  }

  function renderMindmapArticle(doc) {
    return `<article class="doc-prose"><div class="doc-crumbs"><span>${esc(doc.path)}</span></div><div class="doc-title-row"><h1 class="doc-title">${esc(doc.title)}</h1></div>${docMetaHtml(doc)}<div class="mindmap-host"><div class="binary-toolbar"><strong>画布 1</strong><span>·</span><span>原生 WebContentsView 宿主</span><span style="margin-left:auto">新文档</span></div><div class="mindmap-canvas" role="img" aria-label="空白 XMind 画布，中心主题"><div class="mindmap-root">中心主题</div></div><div class="binary-host-note">${ic('shield-check', 'sm')}<span>XMind 编辑器继续承载此 Tab。新建入口联动与宿主主题桥保持一致，不改变文件结构语义。</span></div></div><div class="doc-footnote">${esc(doc.footnote || '当前页面 · XMind 编辑器宿主')}</div></article>`;
  }

  const SETTINGS_COPY = {
    appearance: {
      title: '主题',
      intro: '选一套完整主题。跟随系统、亮色、暗色之外，另提供九套独立风格；所有界面与浮层只认这一份语义色事实源。',
      rows: [],
    },
    editor: {
      title: '编辑器',
      intro: '编辑器字体、字号、内容宽度与视图状态各归其位；Markdown View 只属于当前 Tab 会话。',
      rows: [
        ['编辑器字体', 'Sans / Mono 可独立配置'],
        ['正文宽度', '默认可读行宽，预览模式可占满可用宽'],
        ['保存状态', '已保存、保存中、未保存与冲突分别表达'],
      ],
    },
    ai: {
      title: 'AI',
      intro: '仅显式触发 AI 请求；上下文范围、来源与 Permission Mode 必须在正常界面中可见。',
      rows: [
        ['Provider Profile', '在后续 AI 单元配置'],
        ['默认 Permission Mode', '对话（只读）'],
        ['AI 操作入口', '全局 AI、选区工具栏、输入翻译、写作助手'],
      ],
    },
    git: {
      title: 'Git 与同步',
      intro: '同步状态、版本时间线、Doctor 诊断与恢复是同一域的不同视图，状态栏只提供直达入口。',
      rows: [
        ['当前 Sync Target', 'origin / main'],
        ['同步状态', '已同步 · 刚刚检查'],
        ['诊断入口', '状态栏 Git 状态 → 版本时间线 / Doctor'],
      ],
    },
    shortcuts: {
      title: '快捷键',
      intro: '旧的默认键位可以重构；同一动作只保留一个注册源，界面中展示的快捷键需要真实可执行。',
      rows: [
        ['命令面板', shortcut('K')],
        ['切换 AI 对话', shortcut('J')],
        ['打开设置', shortcut(',')],
        ['关闭最上层 / 返回焦点', 'Esc'],
      ],
    },
    plugins: {
      title: '插件',
      intro: '宿主侧继续承载安装、权限确认、沙箱与贡献视图；全局层不得覆盖未处理的插件审批。',
      rows: [
        ['安装确认', '展示权限差异，不允许静默启用'],
        ['插件侧栏视图', '注册到现有 Sidebar 面板模型'],
        ['权限请求', '阻塞 Dialog 排队，不互相覆盖'],
      ],
    },
    about: {
      title: '更新与关于',
      intro: '应用版本、更新通道和许可证归于此处的独立分区，不占用主工作区。',
      rows: [
        ['当前版本', 'v0.0.40'],
        ['产品文档', '快速上手页与产品文档继续由官网承载'],
        ['更新', '不打断当前编辑；失败保持可重试状态'],
      ],
    },
  };

  function renderThemeChoice(option, index, hasSelectedInGroup, extraClass = '') {
    const selected = state.themePreset === option.id;
    const tabbable = selected;
    const preview = option.preview;
    const swatchStyle = `--sw-bg:${preview.bg};--sw-surface:${preview.surface};--sw-rail:${preview.rail};--sw-ink:${preview.ink};--sw-accent:${preview.accent};--sw-accent-ink:${preview.accentInk}`;
    const tabIndex = tabbable || (!hasSelectedInGroup && index === 0) ? '0' : '-1';
    const modeLabel =
      option.group === 'base'
        ? option.id === 'system'
          ? 'AUTO'
          : option.mode === 'light'
            ? 'LIGHT'
            : 'DARK'
        : option.mode === 'light'
          ? 'LIGHT'
          : 'DARK';
    return `<button type="button" class="theme-choice ${selected ? 'is-selected' : ''} ${extraClass}" role="radio" aria-checked="${selected}" tabindex="${tabIndex}" data-action="choose-theme" data-theme-id="${option.id}" data-focus-key="theme-${option.id}" title="应用主题：${esc(option.name)}"><span class="theme-swatch ${option.id === 'system' ? 'is-system' : ''}" style="${swatchStyle}" aria-hidden="true"><span class="theme-swatch-rail"></span><span class="theme-swatch-surface"><span class="theme-swatch-line"></span><span class="theme-swatch-line is-short"></span><span class="theme-swatch-button"></span></span>${option.id === 'system' ? `<span class="theme-swatch-auto">${ic('monitor', 'xs')}</span>` : ''}</span><span class="theme-choice-copy"><span class="theme-choice-title"><strong>${esc(option.name)}</strong><small>${esc(option.english)} · ${modeLabel}</small></span><span class="theme-choice-desc">${esc(option.description)}</span></span><span class="theme-choice-check" aria-hidden="true">${selected ? ic('check', 'xs') : ''}</span></button>`;
  }

  function renderThemeGallery() {
    const basic = THEME_OPTIONS.filter((theme) => theme.group === 'base');
    const styles = THEME_OPTIONS.filter((theme) => theme.group === 'style');
    const selectedBasic = basic.some((theme) => theme.id === state.themePreset);
    const selectedStyle = styles.some((theme) => theme.id === state.themePreset);
    const basicCards = basic
      .map((option, index) => renderThemeChoice(option, index, selectedBasic, 'is-base'))
      .join('');
    const styleCards = styles
      .map((option, index) => renderThemeChoice(option, index, selectedStyle))
      .join('');
    return `<div class="theme-gallery"><div class="theme-gallery-top"><div class="theme-group-heading"><strong>基础模式</strong><span>跟随系统、亮色、暗色</span></div><span class="theme-count">共 ${THEME_OPTIONS.length} 套</span></div><div class="theme-grid theme-grid-base" role="radiogroup" aria-label="基础主题模式">${basicCards}</div><div class="theme-group-heading"><strong>风格主题</strong><span>独立配色，覆盖全部语义角色</span></div><div class="theme-grid theme-grid-style" role="radiogroup" aria-label="风格主题">${styleCards}</div><div class="theme-gallery-note">${ic('sparkles', 'sm')}<span>主题只改语义色角色，不改内容与业务语义；跟随系统按 OS 外观解析“亮色 / 暗色”。宿主二进制界面也读取同一份令牌。</span></div></div>`;
  }

  function renderSettingsPage() {
    const copy = SETTINGS_COPY[state.settingsSection] || SETTINGS_COPY.appearance;
    const isThemePage = state.settingsSection === 'appearance';
    const nav = SETTINGS_SECTIONS.map((section) => `<button type="button" class="settings-nav-btn" aria-current="${section.id === state.settingsSection ? 'page' : 'false'}" data-action="settings-section" data-section="${section.id}">${ic(section.icon, 'sm')}<span>${section.label}</span></button>`).join('');
    const rows = (copy.rows || []).map(([key, value]) => `<div class="setting-sample"><span>${esc(key)}</span><span style="color:var(--ink);font-size:11.5px;text-align:right">${esc(value)}</span></div>`).join('');
    const content = isThemePage ? renderThemeGallery() : rows;
    return `<article class="doc-prose settings-page settings-root ${isThemePage ? 'theme-settings-page' : ''}"><div class="doc-crumbs"><span>应用设置 / 全局偏好</span></div><h1 class="doc-title">设置</h1><p class="doc-lead">设置沿用同一 Shell。这里展示各分区的入口归属；完整的设置交互与校验由后续 interface unit 细化。</p><div class="settings-layout"><nav class="settings-nav" aria-label="设置分区">${nav}</nav><section class="settings-card ${isThemePage ? 'theme-settings-card' : ''}" aria-live="polite"><h3>${esc(copy.title)}</h3><p>${esc(copy.intro)}</p>${content}</section></div><div class="doc-footnote">设置页只是 Shell 内的一种 Tab，不改变 Tab / Sidebar / Dock 的职责边界。</div></article>`;
  }

  function renderSettingsTabLabel() {
    return `<span class="tab-label">设置</span>`;
  }

  function renderTab(prefix, id) {
    const active = state.activeTab === id;
    const title = titleForTab(id);
    const icon = iconForTab(id);
    const tabsCount = visibleTabIds().length;
    return `<div class="${prefix}-tab" role="tab" tabindex="${active ? '0' : '-1'}" aria-selected="${active}" data-action="select-tab" data-tab="${id}" data-focus-key="tab-${id}" title="${esc(title)}">${ic(icon, 'sm')}<span class="tab-label" ${id === 'settings' ? 'data-settings-label' : ''}>${esc(title)}</span>${tabsCount > 1 ? `<button type="button" class="tab-close" data-action="close-tab" data-tab="${id}" aria-label="关闭 ${esc(title)}" title="关闭 Tab">${ic('x', 'xs')}</button>` : ''}</div>`;
  }

  function renderTabbar(prefix) {
    const tabs = visibleTabIds().map((id) => renderTab(prefix, id)).join('');
    return `<div class="${prefix}-tabs-scroll" role="tablist" aria-label="打开的页面">${tabs}</div><button type="button" class="${prefix}-tab-add" data-action="new-page" data-focus-key="tab-add" aria-label="新建页面" title="新建页面">${ic('plus', 'sm')}</button>`;
  }

  function defaultThreadFor(doc) {
    if (!doc) {
      return {
        user: '我可以帮你做什么？',
        answer: `<p>打开一篇页面后，再让我总结或比较。我只会在你明确发送消息时发起请求。</p>`,
      };
    }
    if (doc.id === 'decision') {
      return {
        user: '把这份决策记录压缩成三句话，并标出还没验证的假设。',
        answer: `<p>可以先用三句话保留这份记录的主干：</p><ol><li><strong>要决定的是：</strong>在明确约束和代价下选一个可复查的方案。</li><li><strong>记录什么：</strong>背景、备选、决策负责人和复查条件。</li><li><strong>如何验证：</strong>把到期复查写进每周回顾，再用结果反推当时的假设。</li></ol><p>尚未验证的假设：复查条件真的能在到期时触发，并且结果会被补回记录。</p>`,
        source: '当前页面 · 决策记录',
      };
    }
    return {
      user: '用三句话概括这篇页面，并保留关键下一步。',
      answer: `<p>这篇页面目前强调了“<strong>${esc(doc.lead || doc.title)}</strong>”</p><p>在正式对话中，回答会同时标明实际使用的上下文范围和可点击来源；这里仅演示 Shell 布局与上下文提示。</p>`,
      source: `当前页面 · ${doc.short || doc.title}`,
    };
  }

  function renderAiContent() {
    const locatedDoc = activeDoc();
    const doc = locatedDoc && locatedDoc.kind !== 'settings' ? locatedDoc : null;
    const thread = defaultThreadFor(doc);
    const dynamic = state.aiMessages
      .map((message) =>
        message.role === 'user'
          ? `<div class="chat-msg user">${esc(message.text)}</div>`
          : `<div class="chat-msg assistant"><span class="chat-avatar">${ic('sparkles', 'sm')}</span><div class="chat-msg-body"><p>${esc(message.text)}</p></div></div>`,
      )
      .join('');
    return `<div class="dock-content ai-pane"><div class="dock-scroll"><div class="context-note"><span class="eyebrow">当前上下文</span><div class="context-reference">${ic(doc ? 'file-text' : 'inbox', 'sm')}<span class="ref-label">${esc(doc ? doc.title : '尚未打开页面')}</span><span class="ref-scope">${doc ? '当前页面' : '无上下文'}</span></div><div class="context-foot">${doc ? (state.contextPlus ? '已附加：3 条反向链接（标题与路径）' : `1 个来源 · ${esc(doc.chars || '0 字符')}`) : 'AI 只在显式发送后收到上下文'}</div></div><div class="chat-thread"><div class="chat-msg user">${esc(thread.user)}</div><div class="chat-msg assistant"><span class="chat-avatar">${ic('sparkles', 'sm')}</span><div class="chat-msg-body">${thread.answer}${thread.source ? `<button type="button" class="source-pill" data-action="${doc ? 'focus-answer-source' : 'noop'}" data-doc="${doc?.id || ''}" title="${doc ? '来源可定位到当前页面' : '没有来源'}">${ic('link-2', 'xs')}${esc(thread.source)}</button>` : ''}</div></div>${dynamic}</div></div><div class="chat-compose"><label class="sr-only" for="ai-compose-${state.direction}">向 AI 提问</label><textarea id="ai-compose-${state.direction}" data-ai-draft rows="1" placeholder="${doc ? '继续提问，或说明要怎样处理…' : '先打开一篇页面，再开始对话…'}" ${doc ? '' : 'disabled'}>${esc(state.aiDraft)}</textarea><div class="chat-compose-tools"><button type="button" class="compose-icon" data-action="toggle-context" aria-pressed="${state.contextPlus}" title="附加当前页面的反向链接上下文" aria-label="附加当前页面的反向链接上下文">${ic('paperclip', 'sm')}</button><button type="button" class="compose-mode" data-action="cycle-perm" title="切换 Permission Mode（仅原型状态）" aria-label="切换 Permission Mode，目前为 ${PERMISSIONS[state.perm]}">${ic('shield-check', 'xs')}${esc(PERMISSIONS[state.perm])}${ic('chevron-down', 'xs')}</button><button type="button" class="compose-send" data-action="send-ai" aria-label="发送" title="发送" ${state.aiDraft.trim() && doc ? '' : 'disabled'}>${ic('send', 'sm')}</button></div></div></div>`;
  }

  function renderGitContent() {
    const locatedDoc = activeDoc();
    const doc = locatedDoc && locatedDoc.kind !== 'settings' ? locatedDoc : null;
    const commits = doc
      ? [
          ['更新决策记录 · 补充复查条件', '14:32', '自动提交 · 当前页面'],
          ['整理 01 方法目录下的双链', '09:10', '手动提交 · 2 个文件'],
          ['创建页面与初始内容', '昨天 18:20', '自动提交 · 1 个文件'],
          ['补齐页面属性与别名', '11 月 28 日', '自动提交 · 1 个文件'],
        ]
      : [['同步检查完成', '14:32', '自动同步 · 没有待提交变更']];
    return `<div class="dock-content"><div class="dock-scroll"><div class="git-summary"><span class="git-summary-icon">${ic('cloud-check', 'sm')}</span><div><strong>已同步</strong><small>main · 刚刚检查 · 与远端一致</small></div></div><div class="git-section-label"><span>${doc ? `当前页面 · ${esc(doc.short || doc.title)}` : '当前知识库'}</span><span class="git-branch-link">${ic('git-branch', 'xs')} main</span></div>${doc ? `<ol class="commit-list">${commits.map(([title, time, meta]) => `<li class="commit-item"><span class="commit-dot"></span><span class="commit-title">${esc(title)}</span><span class="commit-time">${esc(time)}</span><span class="commit-meta">${esc(meta)}</span></li>`).join('')}</ol>` : `<div class="tree-empty" style="font-size:11px">${commits[0][0]} · ${commits[0][1]}</div>`}<div class="dock-readonly-note">${ic('shield-check', 'sm')}<span>${doc ? '还原前先展示真实差异与影响范围；同步冲突继续由 Doctor 承载。' : '知识库状态与远端一致。'}</span></div></div></div>`;
  }

  function renderPropertiesContent() {
    const locatedDoc = activeDoc();
    const doc = locatedDoc && locatedDoc.kind !== 'settings' ? locatedDoc : null;
    if (!doc) {
      return `<div class="dock-content"><div class="dock-scroll"><div class="tree-empty">当前没有打开的页面。<br>打开页面后在这里查看只读属性概览。</div></div></div>`;
    }
    const tags = doc.tags?.length
      ? `<div class="property-tags">${doc.tags.map((tag) => `<span class="property-tag">#${esc(tag)}</span>`).join('')}</div>`
      : '<span style="color:var(--muted)">未添加标签</span>';
    const conf = doc.confidence == null
      ? '<span style="color:var(--muted)">创建后会计算</span>'
      : `${doc.confidence} / 100<div class="confidence-bar" aria-hidden="true"><span style="width:${doc.confidence}%"></span></div>`;
    const format = doc.kind === 'xlsx' ? 'XLSX · 二进制宿主' : doc.kind === 'mindmap' ? 'XMind · 二进制宿主' : doc.kind === 'markdown' ? 'Markdown · 三视图' : '块页面 · native-block';
    return `<div class="dock-content"><div class="dock-scroll"><dl class="property-list"><div class="property-row"><dt>标题</dt><dd>${esc(doc.title)}</dd></div><div class="property-row"><dt>路径</dt><dd>${esc(doc.path)}</dd></div><div class="property-row"><dt>格式</dt><dd>${format}</dd></div><div class="property-row"><dt>标签</dt><dd>${tags}</dd></div><div class="property-row"><dt>更新时间</dt><dd>${esc(doc.updated)}</dd></div><div class="property-row"><dt>Confidence</dt><dd>${conf}</dd></div></dl><div class="dock-readonly-note">${ic('sliders-horizontal', 'sm')}<span>这里保持只读概览；可编辑的标准字段和自定义字段由现有 Document Properties 入口承载。</span></div></div></div>`;
  }

  function renderDockContent(kind) {
    if (kind === 'git') return renderGitContent();
    if (kind === 'properties') return renderPropertiesContent();
    return renderAiContent();
  }

  function renderFolioDock() {
    const kinds = [
      ['ai', '对话', 'sparkles'],
      ['git', '版本', 'history'],
      ['properties', '属性', 'sliders-horizontal'],
    ];
    return `<aside class="folio-dock" aria-label="文档辅助栏"><div class="folio-dock-head"><span class="dock-eyebrow">旁注</span><div class="folio-dock-tabs" role="tablist" aria-label="辅助面板">${kinds.map(([kind, label, icon]) => `<button type="button" class="folio-dock-tab" role="tab" aria-selected="${state.dockKind === kind}" data-action="select-dock" data-kind="${kind}" title="${label}" data-focus-key="dock-${kind}">${label}</button>`).join('')}</div><button type="button" class="icon-btn dock-close" data-action="close-dock" aria-label="收起辅助栏" title="收起辅助栏">${ic('x', 'sm')}</button></div><div class="dock-pane">${renderDockContent(state.dockKind)}</div></aside>`;
  }

  function renderRelayDock() {
    const kinds = [
      ['ai', 'AI 对话', 'sparkles'],
      ['git', '版本', 'history'],
      ['properties', '属性', 'sliders-horizontal'],
    ];
    return `<aside class="relay-deck" aria-label="上下文工作台"><div class="relay-deck-head"><div class="relay-deck-tabs" role="tablist" aria-label="辅助面板">${kinds.map(([kind, label, icon]) => `<button type="button" class="relay-deck-tab" role="tab" aria-selected="${state.dockKind === kind}" data-action="select-dock" data-kind="${kind}" title="${label}" data-focus-key="dock-${kind}">${label}</button>`).join('')}</div><button type="button" class="icon-btn dock-close" data-action="close-dock" aria-label="收起工作台" title="收起工作台">${ic('x', 'sm')}</button></div><div class="dock-pane">${renderDockContent(state.dockKind)}</div></aside>`;
  }

  function renderStudioDock() {
    const kinds = [
      ['ai', 'AI 对话', 'sparkles'],
      ['git', '版本', 'history'],
      ['properties', '属性', 'sliders-horizontal'],
    ];
    return `<section class="studio-dock" aria-label="底部辅助台"><div class="studio-dock-head"><span class="studio-dock-grip" aria-hidden="true">•••</span><div class="studio-dock-tabs" role="tablist" aria-label="辅助面板">${kinds.map(([kind, label, icon]) => `<button type="button" class="studio-dock-tab" role="tab" aria-selected="${state.dockKind === kind}" data-action="select-dock" data-kind="${kind}" title="${label}" data-focus-key="dock-${kind}">${ic(icon, 'sm')}${label}</button>`).join('')}</div><button type="button" class="icon-btn dock-close" data-action="close-dock" aria-label="收起底部辅助台" title="收起底部辅助台">${ic('x', 'sm')}</button></div><div class="dock-pane">${renderDockContent(state.dockKind)}</div></section>`;
  }

  function panelSubtitle() {
    if (state.panel === 'pages') {
      const count = Object.values(DOCS).filter(
        (doc) => doc.folder && doc.kind !== 'settings' && !isHiddenDraft(doc),
      ).length;
      return `${count} 项`;
    }
    if (state.panel === 'tags') return '按标签浏览';
    if (state.panel === 'backlinks') return `${activeDoc()?.backlinks?.length || 0} 条`;
    return '1 跳';
  }

  function renderFolioSidebar() {
    const collapsed = state.sidebarCollapsed;
    return `<aside class="folio-sidebar ${collapsed ? 'is-rail' : ''}" aria-label="知识库导航"><div class="folio-side-head"><button type="button" class="icon-btn" data-action="toggle-sidebar" aria-label="${collapsed ? '展开侧栏' : '收起侧栏'}" title="${collapsed ? '展开侧栏' : '收起侧栏'}" aria-expanded="${!collapsed}" data-focus-key="sidebar-toggle">${ic(collapsed ? 'panel-left-open' : 'panel-left-close', 'sm')}</button><span class="folio-side-label">知识库</span></div><div class="folio-panel-tabs" role="tablist" aria-label="侧栏面板">${renderPanelTabs('folio')}</div><div class="folio-side-content">${renderSidebarBody()}</div><div class="folio-side-foot"><button type="button" class="folio-foot-btn" data-action="open-settings" data-focus-key="footer-settings">${ic('settings-2', 'sm')}设置</button><button type="button" class="folio-foot-btn vault" data-action="switch-vault" title="切换到其他知识库" data-focus-key="footer-vault">${ic('folder', 'sm')}<span>北岸笔记</span></button></div></aside>`;
  }

  function renderFileMenu() {
    if (state.platform !== 'win') return '';
    const item = (icon, label, action, extra = '') =>
      `<button type="button" class="os-file-item" role="menuitem" data-action="${action}" ${extra}>${ic(icon, 'sm')}${label}</button>`;
    const native = (icon, label) =>
      `<button type="button" class="os-file-item" role="menuitem" data-action="file-command" data-label="${label}">${ic(icon, 'sm')}${label}</button>`;
    return `<details class="os-file-menu"><summary aria-label="文件菜单" title="文件菜单（Windows 原生菜单的入口）">${ic('file-text', 'sm')}<span>文件</span>${ic('chevron-down', 'xs')}</summary><div class="os-file-popover" role="menu" aria-label="文件菜单">${item('file-plus', '新建块页面', 'new-page')}${item('file-text', '新建 Markdown', 'new-markdown')}${item('file-spreadsheet', '新建 XLSX', 'new-xlsx')}${item('network', '新建 XMind', 'new-xmind')}<div class="os-file-separator" role="separator"></div>${native('file-text', '导入 DOCX…')}${native('file-spreadsheet', '导入 XLSX…')}${native('network', '导入 XMind…')}<div class="os-file-separator" role="separator"></div>${native('printer', '打印…')}<div class="os-file-note">Windows 原生 File 菜单的等价入口</div></div></details>`;
  }

  function renderFolioTop() {
    return `<header class="folio-top"><div class="folio-brand"><img class="brand-lockup" src="${brandAsset()}" alt="NexNote"><button type="button" class="folio-vault" data-action="switch-vault" title="当前知识库：北岸笔记。点击切换知识库" data-focus-key="vault-button"><span>北岸笔记</span>${ic('chevron-down', 'xs')}</button>${renderFileMenu()}</div><button type="button" class="folio-omnibox" data-action="open-palette" aria-label="搜索页面，或运行命令" title="搜索页面，或运行命令" data-focus-key="omnibox">${ic('search', 'sm')}<span class="omnibox-label">搜索页面，或运行命令…</span><kbd>${shortcut('K')}</kbd></button><div class="folio-top-actions"><button type="button" class="folio-ai-button" data-action="toggle-dock" data-kind="ai" title="AI 对话" data-focus-key="ai-button">${ic('sparkles', 'sm')}<span class="ai-label">AI 对话</span></button><button type="button" class="icon-btn" data-action="open-settings" aria-label="打开设置" title="打开设置" data-focus-key="settings-top">${ic('settings-2', 'sm')}</button></div></header>`;
  }

  function renderFolioStatus() {
    return `<footer class="folio-status"><div class="folio-status-group"><span>北岸笔记</span><button type="button" class="folio-status-btn" data-action="toggle-dock" data-kind="git" title="打开版本时间线" data-focus-key="status-git">${ic('git-branch', 'xs')}已同步 · main</button><span class="optional">索引 142 页</span></div><div class="folio-status-group right"><span class="optional">${ic('circle-check', 'xs')} 本地保存</span><button type="button" class="folio-status-btn" data-action="open-theme-settings" title="打开外观主题设置（当前：${esc(themeStatusLabel())}）" data-focus-key="status-theme">${ic(state.theme === 'light' ? 'sun' : 'moon', 'xs')}${esc(themeStatusLabel())}</button></div></footer>`;
  }

  function renderFolioEmpty() {
    return `<div class="folio-empty"><img class="empty-logo" src="${brandMarkAsset()}" alt="NexNote"><span class="empty-kicker">空的知识库，空白的第一页</span><h1>这里还没有页面。<br>可以先从一个问题写起。</h1><p>把此刻正在想的事写下来。内容只保存在这台设备的知识库中，并由 Git 留下的版本记录陪你回看。</p><div class="folio-empty-actions"><button type="button" class="folio-primary-btn" data-action="new-page" data-focus-key="empty-new">${ic('plus', 'sm')} 新建块页面</button><button type="button" class="folio-text-link" data-action="new-markdown">${ic('file-text', 'sm')} 新建 Markdown</button><button type="button" class="folio-text-link" data-action="import-note">${ic('download', 'sm')} 导入文件</button></div><div class="folio-empty-foot">也可以按 <kbd>${shortcut('K')}</kbd> 打开命令面板，或从左侧栏切换知识库视图。</div></div>`;
  }

  function renderFolio() {
    const doc = activeDoc();
    const hasDoc = state.scene === 'page' && doc;
    const main = state.scene === 'empty'
      ? `<div class="folio-doc-scroll">${renderFolioEmpty()}</div>`
      : `<div class="folio-doc-scroll"><div class="folio-doc">${hasDoc && doc.kind === 'settings' ? renderSettingsPage() : renderDocArticle(doc)}</div></div>`;
    return `<div class="folio-app">${renderFolioTop()}<div class="folio-workspace">${renderFolioSidebar()}<main class="folio-main"><div class="folio-tabbar">${renderTabbar('folio')}</div>${main}</main>${state.dockOpen ? `<button type="button" class="folio-scrim" data-action="close-dock" aria-label="关闭辅助栏"></button>${renderFolioDock()}` : ''}</div>${renderFolioStatus()}${renderOverlay()}</div>`;
  }

  function renderRelayTop() {
    return `<header class="relay-commandbar"><div class="relay-brand"><img class="brand-lockup" src="${ASSETS.lockupDark}" alt="NexNote"></div>${renderFileMenu()}<button type="button" class="relay-vault" data-action="switch-vault" title="当前知识库：北岸笔记。点击切换知识库" data-focus-key="vault-button">${ic('archive', 'sm')}<span class="vault-name">北岸笔记</span>${ic('chevron-down', 'xs')}</button><button type="button" class="relay-omnibox" data-action="open-palette" aria-label="搜索、跳转或运行命令" title="搜索、跳转或运行命令" data-focus-key="omnibox">${ic('search', 'sm')}<span class="omnibox-label">搜索、跳转或运行命令…</span><kbd>${shortcut('K')}</kbd></button><div class="relay-command-actions"><button type="button" class="relay-sync-chip" data-action="toggle-dock" data-kind="git" title="Git：已同步。打开版本时间线" data-focus-key="sync-chip"><span class="status-dot"></span><span class="sync-label">已同步</span></button><button type="button" class="relay-ai-button" data-action="toggle-dock" data-kind="ai" title="AI 对话" data-focus-key="ai-button">${ic('sparkles', 'sm')}<span class="button-label">AI 对话</span><kbd>${shortcut('J')}</kbd></button><button type="button" class="icon-btn" data-action="open-settings" aria-label="打开设置" title="打开设置" data-focus-key="settings-top">${ic('settings-2', 'sm')}</button></div></header>`;
  }

  function renderRelayPanel() {
    if (!state.sidebarOpen) return '';
    const panel = PANEL_BY_ID[state.panel];
    return `<aside class="relay-panel" aria-label="${panel.longLabel}"><div class="relay-panel-head"><div class="relay-panel-heading"><strong>${panel.longLabel}</strong><span class="relay-panel-count">${esc(panelSubtitle())}</span></div><button type="button" class="icon-btn" data-action="close-sidebar" aria-label="收起侧栏" title="收起侧栏" data-focus-key="sidebar-close">${ic('panel-left-close', 'sm')}</button></div><div class="relay-panel-body">${renderSidebarBody()}</div></aside>`;
  }

  function renderRelayStatus() {
    return `<footer class="relay-status"><div class="relay-status-group"><span class="relay-status-vault" title="当前知识库：北岸笔记">${ic('archive', 'xs')}北岸笔记</span><button type="button" class="relay-status-btn" data-action="toggle-dock" data-kind="git" title="Git：已同步。打开版本时间线" data-focus-key="status-git"><span class="status-dot"></span>Git · main 已同步</button><button type="button" class="relay-status-btn" data-action="toggle-dock" data-kind="git" title="打开版本时间线"><span class="status-dot index"></span>索引 · 142 页</button></div><div class="relay-status-group right"><button type="button" class="relay-status-btn" data-action="open-theme-settings" title="打开外观主题设置（当前：${esc(themeStatusLabel())}）" data-focus-key="status-theme"><span class="status-dot theme"></span>${esc(themeStatusLabel())}</button><span class="optional">v0.0.40</span></div></footer>`;
  }

  function renderRelayEmpty() {
    return `<div class="relay-empty"><img class="empty-brand" src="${brandMarkAsset()}" alt="NexNote"><span class="empty-kicker">Vault / 0 pages</span><h1>空知识库。<br>先把一个问题放进来。</h1><p>这里没有预设内容，也不替你生成“示例数据”。新建一页，写下当前要解决的问题；其余视图会从这第一页开始生长。</p><div class="relay-empty-actions"><button type="button" class="relay-primary-btn" data-action="new-page" data-focus-key="empty-new">${ic('plus', 'sm')} 新建块页面</button><button type="button" class="relay-secondary-btn" data-action="new-markdown">${ic('file-text', 'sm')} 新建 Markdown</button><button type="button" class="relay-secondary-btn" data-action="import-note">${ic('download', 'sm')} 导入文件</button></div><div class="relay-empty-foot">或按 <kbd>${shortcut('K')}</kbd> 搜索页面、命令与 AI 动作。</div></div>`;
  }

  function renderRelay() {
    const doc = activeDoc();
    const sidebarOpen = state.sidebarOpen;
    const main = state.scene === 'empty'
      ? `<div class="relay-doc-scroll">${renderRelayEmpty()}</div>`
      : `<div class="relay-doc-scroll"><div class="relay-doc">${doc.kind === 'settings' ? renderSettingsPage() : renderDocArticle(doc)}</div></div>`;
    const scrim = (state.dockOpen || (isCompactLayout() && sidebarOpen)) ? `<button type="button" class="relay-scrim" data-action="close-drawers" aria-label="关闭浮层面板"></button>` : '';
    return `<div class="relay-app">${renderRelayTop()}<div class="relay-body"><nav class="relay-rail" aria-label="知识导航"><div style="display:flex;flex-direction:column;gap:4px">${renderPanelTabs('relay')}</div><div class="relay-rail-spacer"></div><button type="button" class="relay-rail-btn" data-action="open-palette" title="命令面板" data-focus-key="rail-palette">${ic('command')}<span>命令</span></button></nav>${renderRelayPanel()}<main class="relay-main"><div class="relay-tabbar">${renderTabbar('relay')}</div>${main}</main>${scrim}${state.dockOpen ? renderRelayDock() : ''}</div>${renderRelayStatus()}${renderOverlay()}</div>`;
  }

  function renderStudioLibrary() {
    if (!state.sidebarOpen) return '';
    return `<aside class="studio-library" aria-label="资料库导航"><div class="studio-library-head"><strong>资料库</strong><button type="button" class="icon-btn" data-action="close-sidebar" aria-label="收起资料库" title="收起资料库" data-focus-key="sidebar-close">${ic('panel-left-close', 'sm')}</button></div><div class="studio-library-body">${renderSidebarBody()}</div></aside>`;
  }

  function renderStudioTop() {
    return `<header class="studio-top"><div class="studio-brand"><img class="brand-lockup" src="${brandAsset()}" alt="NexNote"><button type="button" class="studio-vault" data-action="switch-vault" title="当前知识库：北岸笔记。点击切换知识库" data-focus-key="vault-button"><span>北岸笔记</span>${ic('chevron-down', 'xs')}</button>${renderFileMenu()}</div><div class="studio-history" aria-label="窗口导航历史"><button type="button" class="icon-btn" aria-label="后退" title="后退" disabled>${ic('arrow-left', 'sm')}</button><button type="button" class="icon-btn" aria-label="前进" title="前进" disabled>${ic('arrow-right', 'sm')}</button></div><button type="button" class="studio-omnibox" data-action="open-palette" aria-label="搜索页面，或运行命令" title="搜索页面，或运行命令" data-focus-key="omnibox">${ic('search', 'sm')}<span class="omnibox-label">搜索页面，或运行命令…</span><kbd>${shortcut('K')}</kbd></button><div class="studio-top-actions"><button type="button" class="studio-ai-button" data-action="toggle-dock" data-kind="ai" title="AI 对话" data-focus-key="ai-button">${ic('sparkles', 'sm')}<span class="button-label">AI 对话</span></button><button type="button" class="icon-btn" data-action="open-settings" aria-label="打开设置" title="打开设置" data-focus-key="settings-top">${ic('settings-2', 'sm')}</button></div></header>`;
  }

  function renderStudioStatus() {
    return `<footer class="studio-status"><div class="studio-status-group"><button type="button" class="studio-status-btn" data-action="switch-vault" title="当前知识库：北岸笔记"><span class="status-dot"></span>北岸笔记 · 本地</button><button type="button" class="studio-status-btn" data-action="toggle-dock" data-kind="git" title="Git：已同步。打开版本时间线" data-focus-key="status-git">${ic('git-branch', 'xs')}已同步 · main</button><span class="optional">索引就绪 · 142 页</span></div><div class="studio-status-group right"><button type="button" class="studio-status-btn" data-action="open-theme-settings" title="打开外观主题设置（当前：${esc(themeStatusLabel())}）" data-focus-key="status-theme">${ic(state.theme === 'light' ? 'sun' : 'moon', 'xs')}${esc(themeStatusLabel())}</button><span class="optional">v0.0.40</span></div></footer>`;
  }

  function renderStudioEmpty() {
    return `<div class="studio-empty"><span class="empty-logo-wrap"><img class="empty-logo" src="${brandMarkAsset()}" alt="NexNote"></span><span class="empty-kicker">你的桌面，第一张空白纸</span><h1>把第一张纸铺开。</h1><p>北岸笔记现在是空的。写下一个问题、一条线索或一个决定，知识库会从这一页开始连接起来。</p><div class="studio-empty-actions"><button type="button" class="studio-primary-btn" data-action="new-page" data-focus-key="empty-new">${ic('plus', 'sm')} 写下第一页</button><button type="button" class="studio-secondary-btn" data-action="new-markdown">${ic('file-text', 'sm')} 新建 Markdown</button><button type="button" class="studio-secondary-btn" data-action="import-note">${ic('download', 'sm')} 导入文件</button></div><div class="studio-empty-foot">按 <kbd>${shortcut('K')}</kbd> 可以随时呼出搜索与命令。</div></div>`;
  }

  function renderStudio() {
    const doc = activeDoc();
    const main = state.scene === 'empty'
      ? renderStudioEmpty()
      : `<div class="studio-doc-scroll"><div class="studio-paper">${doc.kind === 'settings' ? renderSettingsPage() : renderDocArticle(doc)}</div></div>`;
    const scrim = (state.dockOpen || (isCompactLayout() && state.sidebarOpen))
      ? `<button type="button" class="studio-scrim" data-action="close-drawers" aria-label="关闭浮层面板"></button>`
      : '';
    return `<div class="studio-app">${renderStudioTop()}<div class="studio-body"><nav class="studio-rail" aria-label="知识导航"><div style="display:flex;flex-direction:column;gap:5px">${renderStudioRail()}</div><div class="studio-rail-spacer"></div><button type="button" class="studio-rail-btn" data-action="open-palette" title="命令面板" data-focus-key="rail-palette">${ic('command')}<span>命令</span></button></nav>${renderStudioLibrary()}<main class="studio-stage"><div class="studio-tabbar">${renderTabbar('studio')}</div>${main}</main>${scrim}</div>${state.dockOpen ? renderStudioDock() : ''}${renderStudioStatus()}${renderOverlay()}</div>`;
  }

  // ── Command palette ────────────────────────────────────────────────
  function commandItems() {
    const commands = [
      { type: 'command', id: 'new-page', icon: 'file-plus', title: '新建块页面', sub: '页面 · 在当前知识库中创建', hint: '', action: 'new-page' },
      { type: 'command', id: 'new-markdown', icon: 'file-text', title: '新建 Markdown 文档', sub: 'Markdown · 源码 / 分栏 / 预览', hint: '', action: 'new-markdown' },
      { type: 'command', id: 'new-xlsx', icon: 'file-spreadsheet', title: '新建 XLSX 表格', sub: '表格 · 原生编辑器宿主', hint: '', action: 'new-xlsx' },
      { type: 'command', id: 'new-xmind', icon: 'network', title: '新建 XMind 思维导图', sub: '画布 · 原生编辑器宿主', hint: '', action: 'new-xmind' },
      { type: 'command', id: 'settings', icon: 'settings-2', title: '打开设置', sub: '应用设置 · 全局偏好', hint: shortcut(','), action: 'open-settings' },
      { type: 'command', id: 'theme', icon: 'sun', title: state.theme === 'light' ? '切换到基础暗色' : '切换到基础亮色', sub: '外观 · 亮 / 暗快捷切换；更多风格见设置', hint: '', action: 'toggle-theme' },
      { type: 'command', id: 'theme-gallery', icon: 'sparkles', title: `选择主题风格（${THEME_OPTIONS.length} 套）`, sub: '外观 · 跟随系统、亮、暗与九套独立风格', hint: '', action: 'open-theme-settings' },
      { type: 'command', id: 'ai', icon: 'sparkles', title: '打开 AI 对话', sub: '显式 AI · 当前页面作为上下文', hint: shortcut('J'), action: 'toggle-dock', kind: 'ai' },
      { type: 'command', id: 'git', icon: 'history', title: '打开版本时间线', sub: 'Git · 当前页面的版本历史', hint: '', action: 'toggle-dock', kind: 'git' },
      { type: 'command', id: 'props', icon: 'sliders-horizontal', title: '打开文档属性', sub: '只读概览 · 标准字段与 Confidence', hint: '', action: 'toggle-dock', kind: 'properties' },
      { type: 'command', id: 'import', icon: 'download', title: '导入文件…', sub: '从本地文件开始 · 入口示例', hint: '', action: 'import-note' },
    ];
    const pages = Object.values(DOCS)
      .filter(
        (doc) =>
          state.scene !== 'empty' &&
          doc.folder &&
          doc.id !== 'settings' &&
          !isHiddenDraft(doc),
      )
      .map((doc) => ({
        type: 'page',
        id: doc.id,
        icon: docIcon(doc),
        title: doc.title,
        sub: `${doc.kind === 'xlsx' ? 'XLSX' : doc.kind === 'mindmap' ? 'XMind' : doc.kind === 'markdown' ? 'Markdown' : '页面'} · ${doc.path}`,
        hint: doc.kind === 'xlsx' ? 'XLSX' : doc.kind === 'mindmap' ? 'XMIND' : '',
        action: 'open-doc',
        doc: doc.id,
      }));
    return [...pages, ...commands];
  }

  function paletteResults() {
    const query = state.paletteQuery.trim().toLocaleLowerCase();
    const items = commandItems();
    if (!query) return items.slice(0, 8);
    return items.filter((item) => `${item.title} ${item.sub}`.toLocaleLowerCase().includes(query)).slice(0, 10);
  }

  function renderPaletteResults() {
    const items = paletteResults();
    if (items.length === 0) {
      return `<div class="palette-empty">没有匹配“${esc(state.paletteQuery)}”的页面或命令。<br>可以换一个关键词，或按 Esc 返回当前页面。</div>`;
    }
    let previousType = '';
    let html = '';
    items.forEach((item, index) => {
      if (item.type !== previousType) {
        html += `<div class="palette-group-label">${item.type === 'page' ? '页面' : '命令'}</div>`;
        previousType = item.type;
      }
      html += `<button type="button" id="palette-option-${index}" class="palette-result ${index === state.paletteIndex ? 'is-active' : ''}" role="option" aria-selected="${index === state.paletteIndex}" data-action="palette-result" data-index="${index}"><span class="result-icon">${ic(item.icon, 'sm')}</span><span class="result-main"><span class="result-title">${esc(item.title)}</span><span class="result-sub">${esc(item.sub)}</span></span>${item.hint ? `<span class="result-hint">${esc(item.hint)}</span>` : ''}</button>`;
    });
    return html;
  }

  function renderOverlay() {
    if (!hasModal()) return '';
    const items = paletteResults();
    if (state.paletteIndex >= items.length) state.paletteIndex = Math.max(0, items.length - 1);
    return `<div class="overlay-root" data-overlay="palette"><button type="button" class="overlay-backdrop" data-action="close-palette" aria-label="关闭命令面板" tabindex="-1"></button><section class="palette" role="dialog" aria-modal="true" aria-label="命令面板"><div class="palette-search">${ic('search')}<input id="palette-input" data-palette-input type="text" value="${esc(state.paletteQuery)}" placeholder="搜索页面、命令或 AI 动作…" role="combobox" aria-expanded="true" aria-controls="palette-results" aria-activedescendant="palette-option-${Math.max(0, state.paletteIndex)}" aria-autocomplete="list" autocomplete="off" spellcheck="false"/><span class="palette-kbd"><kbd>Esc</kbd></span></div><div class="palette-results" id="palette-results" role="listbox" aria-label="结果">${renderPaletteResults()}</div><div class="palette-footer"><span><span class="kbd-inline">↑</span> <span class="kbd-inline">↓</span> 选择</span><span><span class="kbd-inline">↵</span> 打开</span><span><span class="kbd-inline">Esc</span> 关闭</span><span class="scope">搜索范围：北岸笔记 · 页面、命令与 AI 动作</span></div></section></div>`;
  }

  function openPalette() {
    state.paletteReturnFocus = document.activeElement?.dataset?.focusKey || '';
    state.overlay = 'palette';
    state.paletteQuery = '';
    state.paletteIndex = 0;
    render({ focusId: 'palette-input', keepScroll: true });
  }

  function closePalette(restore = true) {
    state.overlay = null;
    render({ focusKey: restore ? state.paletteReturnFocus : '', keepScroll: true });
  }

  function activatePaletteIndex(index) {
    const item = paletteResults()[index];
    if (!item) return;
    state.overlay = null;
    if (item.action === 'open-doc') openDoc(item.doc, true);
    else if (item.action === 'new-page') createPage('block');
    else if (item.action === 'new-markdown') createPage('markdown');
    else if (item.action === 'new-xlsx') createPage('xlsx');
    else if (item.action === 'new-xmind') createPage('xmind');
    else if (item.action === 'open-settings') openSettingsTab();
    else if (item.action === 'open-theme-settings') openThemeSettings();
    else if (item.action === 'toggle-theme') setTheme(state.theme === 'light' ? 'dark' : 'light', true);
    else if (item.action === 'toggle-dock') {
      state.dockOpen = true;
      state.dockKind = item.kind || 'ai';
      render({ keepScroll: true });
      syncUrl();
    } else if (item.action === 'import-note') {
      render({ keepScroll: true });
      showToast('导入入口保留；评审原型不读取或修改本机文件。');
    } else {
      render({ keepScroll: true });
    }
  }

  // ── Actions ────────────────────────────────────────────────────────
  function setPanel(panelId, nextFocus = '') {
    state.panel = panelId;
    if (isCompactLayout()) {
      if (state.direction === 'folio') state.sidebarCollapsed = false;
      else {
        state.sidebarOpen = true;
        state.dockOpen = false;
      }
    } else if (state.direction === 'relay' || state.direction === 'studio') {
      if (!state.sidebarOpen) state.sidebarOpen = true;
    }
    render({ keepScroll: true, focusKey: nextFocus });
  }

  function toggleSidebar() {
    if (state.direction === 'folio') {
      state.sidebarCollapsed = !state.sidebarCollapsed;
    } else {
      state.sidebarOpen = !state.sidebarOpen;
      if (state.sidebarOpen && isCompactLayout()) state.dockOpen = false;
    }
    render({ keepScroll: true });
  }

  function closeSidebar() {
    if (state.direction === 'folio') state.sidebarCollapsed = true;
    else state.sidebarOpen = false;
    render({
      keepScroll: true,
      focusKey: state.direction === 'folio' ? 'sidebar-toggle' : `rail-${state.panel}`,
    });
  }

  function toggleDock(kind) {
    if (state.dockOpen && state.dockKind === kind) {
      closeDock();
      return;
    }
    if (!state.dockOpen) {
      state.dockReturnFocus =
        (document.activeElement instanceof HTMLElement && document.activeElement.dataset.focusKey) ||
        'ai-button';
    }
    if (!state.dockOpen || state.dockKind !== kind) {
      state.dockOpen = true;
      state.dockKind = kind;
      if (isCompactLayout() && state.direction !== 'folio') state.sidebarOpen = false;
    }
    render({ keepScroll: true, preserveDockScroll: state.dockOpen });
    syncUrl();
  }

  function selectDock(kind, nextFocus = '') {
    state.dockOpen = true;
    state.dockKind = kind;
    render({ keepScroll: true, focusKey: nextFocus });
    syncUrl();
  }

  function closeDock() {
    state.dockOpen = false;
    render({ keepScroll: true, focusKey: state.dockReturnFocus || 'ai-button' });
    syncUrl();
  }

  function openDoc(id, focusTab = false) {
    if (!DOCS[id]) return;
    if (id === 'welcome') {
      state.scene = 'empty';
      state.activeTab = 'welcome';
      syncControls();
      render();
      return;
    }
    if (state.scene === 'empty') {
      state.scene = 'page';
      state.tabs = [id];
    } else if (!state.tabs.includes(id)) {
      state.tabs.push(id);
    }
    state.activeTab = id;
    state.overlay = null;
    state.taskDone = false;
    syncControls();
    render({ resetScroll: true, focusKey: focusTab ? `tab-${id}` : '' });
  }

  function openSettingsTab() {
    if (!state.tabs.includes('settings')) state.tabs.push('settings');
    state.scene = 'page';
    state.activeTab = 'settings';
    state.overlay = null;
    syncControls();
    render({ resetScroll: true, focusKey: 'tab-settings' });
  }

  function openThemeSettings() {
    state.settingsSection = 'appearance';
    openSettingsTab();
  }

  function selectTab(id, nextFocus = '') {
    if (state.activeTab === id) return;
    state.activeTab = id;
    state.taskDone = false;
    render({ resetScroll: true, focusKey: nextFocus || `tab-${id}` });
  }

  function closeTab(id) {
    const visible = visibleTabIds();
    if (visible.length <= 1) return;
    const idx = state.tabs.indexOf(id);
    if (idx < 0) return;
    state.tabs.splice(idx, 1);
    if (state.activeTab === id) {
      state.activeTab = state.tabs[Math.max(0, idx - 1)] || state.tabs[0];
      state.taskDone = false;
    }
    render({ resetScroll: true, focusKey: `tab-${state.activeTab}` });
  }

  function createPage(format = 'block') {
    const id =
      format === 'markdown'
        ? 'untitledMd'
        : format === 'xlsx'
          ? 'untitledXlsx'
          : format === 'xmind'
            ? 'untitledXmind'
            : 'untitled';
    if (state.scene === 'empty') {
      state.scene = 'page';
      state.tabs = [id];
    } else if (!state.tabs.includes(id)) {
      state.tabs.push(id);
    }
    state.activeTab = id;
    state.taskDone = false;
    state.dockOpen = false;
    syncControls();
    render({ resetScroll: true, focusKey: `tab-${id}` });
  }

  function clearTagFilter() {
    state.filterTag = '';
    render({ keepScroll: true, focusKey: 'page-search' });
  }

  function openTag(tag) {
    state.filterTag = tag;
    state.pageQuery = '';
    state.panel = 'pages';
    if (state.scene === 'empty') state.scene = 'page';
    if (isCompactLayout()) {
      if (state.direction === 'folio') state.sidebarCollapsed = false;
      else {
        state.sidebarOpen = true;
        state.dockOpen = false;
      }
    } else if (state.direction !== 'folio') {
      state.sidebarOpen = true;
    }
    render({ keepScroll: true, focusKey: 'page-search' });
  }

  function sendAiMessage() {
    const doc = activeDoc();
    const text = state.aiDraft.trim();
    if (!text || !doc) return;
    state.aiMessages.push({ role: 'user', text });
    state.aiMessages.push({
      role: 'assistant',
      text: doc.id === 'decision'
        ? '这是 Shell 评审里的本地示例回复。真实 AI 对话会按当前 provider 与 Permission Mode 返回，并在这里保留流式结果和来源。'
        : '这是 Shell 评审里的本地示例回复，不会请求模型。真实回答会继续沿用当前 AI 对话的能力与审批规则。',
    });
    state.aiDraft = '';
    render({ keepScroll: true });
    window.setTimeout(() => {
      const pane = shell.querySelector('.dock-scroll');
      if (pane) pane.scrollTop = pane.scrollHeight;
    }, 20);
  }

  function setTheme(theme, focusTab = false) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
    state.themePreset = state.theme;
    syncControls();
    render({ keepScroll: true, focusKey: focusTab ? `tab-${state.activeTab}` : '' });
    syncUrl();
  }

  function setThemePreset(id, nextFocus = '') {
    const preset = THEME_BY_ID[id];
    if (!preset) return;
    state.themePreset = preset.id;
    state.theme = preset.mode === 'system' ? systemAppearance() : preset.mode;
    syncControls();
    render({ keepScroll: true, focusKey: nextFocus || `theme-${id}` });
    syncUrl();
  }

  function handleAppClick(event) {
    const result = event.target.closest('[data-palette-result]');
    if (result) {
      activatePaletteIndex(Number(result.dataset.index));
      return;
    }
    const target = event.target.closest('[data-action]');
    if (!target || !shell.contains(target)) return;
    const action = target.dataset.action;
    if (action === 'open-palette') {
      openPalette();
    } else if (action === 'close-palette') {
      closePalette();
    } else if (action === 'select-tab') {
      if (event.target.closest('[data-action="close-tab"]')) return;
      selectTab(target.dataset.tab);
    } else if (action === 'close-tab') {
      event.stopPropagation();
      closeTab(target.dataset.tab);
    } else if (action === 'new-page') {
      createPage('block');
    } else if (action === 'new-markdown') {
      createPage('markdown');
    } else if (action === 'new-xlsx') {
      createPage('xlsx');
    } else if (action === 'new-xmind') {
      createPage('xmind');
    } else if (action === 'open-doc') {
      openDoc(target.dataset.doc);
    } else if (action === 'set-panel') {
      setPanel(target.dataset.panel);
    } else if (action === 'toggle-sidebar') {
      toggleSidebar();
    } else if (action === 'close-sidebar') {
      closeSidebar();
    } else if (action === 'toggle-dock') {
      toggleDock(target.dataset.kind || 'ai');
    } else if (action === 'select-dock') {
      selectDock(target.dataset.kind);
    } else if (action === 'close-dock') {
      closeDock();
    } else if (action === 'close-drawers') {
      if (state.dockOpen) state.dockOpen = false;
      else state.sidebarOpen = false;
      render({ keepScroll: true });
    } else if (action === 'toggle-folder') {
      const id = target.dataset.folder;
      state.folders[id] = !state.folders[id];
      render({ focusKey: `folder-${id}`, keepScroll: true });
    } else if (action === 'filter-tag') {
      openTag(target.dataset.tag);
    } else if (action === 'clear-tag-filter') {
      clearTagFilter();
    } else if (action === 'clear-page-search') {
      state.pageQuery = '';
      render({ focusId: 'page-search', keepScroll: true });
    } else if (action === 'choose-theme') {
      setThemePreset(target.dataset.themeId, `theme-${target.dataset.themeId}`);
    } else if (action === 'open-theme-settings') {
      openThemeSettings();
    } else if (action === 'toggle-theme') {
      setTheme(state.theme === 'light' ? 'dark' : 'light', true);
    } else if (action === 'open-settings') {
      openSettingsTab();
    } else if (action === 'settings-section') {
      state.settingsSection = target.dataset.section;
      render({ keepScroll: true });
    } else if (action === 'toggle-context') {
      state.contextPlus = !state.contextPlus;
      render({ keepScroll: true });
    } else if (action === 'cycle-perm') {
      state.perm = (state.perm + 1) % PERMISSIONS.length;
      render({ keepScroll: true });
    } else if (action === 'send-ai') {
      sendAiMessage();
    } else if (action === 'focus-answer-source') {
      if (activeDoc()) openDoc(activeDoc().id);
    } else if (action === 'page-more') {
      // A visible prototype response for a real global entry whose full menu belongs to a later unit.
      render({ keepScroll: true });
      showToast('更多页面操作将接收现有页面动作与插件贡献；本原型保留入口，不改变业务语义。');
    } else if (action === 'switch-vault') {
      render({ keepScroll: true });
      showToast('切换知识库入口保留。完整切换流程与恢复状态属于后续界面单元。');
    } else if (action === 'file-command') {
      const label = target.dataset.label || '此操作';
      render({ keepScroll: true });
      showToast(`${label}由现有原生菜单流程承载；评审原型不执行该文件操作。`);
    } else if (action === 'import-note') {
      render({ keepScroll: true });
      showToast('导入入口保留；评审原型不读取或修改本机文件。');
    } else if (action === 'noop') {
      // Deliberately inert only when an AI source has no active document.
    }
  }

  function handleAppInput(event) {
    const target = event.target;
    if (target.matches('[data-palette-input]')) {
      state.paletteQuery = target.value;
      state.paletteIndex = 0;
      const results = shell.querySelector('#palette-results');
      if (results) results.innerHTML = renderPaletteResults();
      const input = shell.querySelector('#palette-input');
      if (input) {
        input.setAttribute('aria-activedescendant', 'palette-option-0');
        input.setAttribute('aria-expanded', 'true');
      }
    } else if (target.matches('[data-ai-draft]')) {
      state.aiDraft = target.value;
      const send = shell.querySelector('[data-action="send-ai"]');
      if (send) send.disabled = !state.aiDraft.trim() || !activeDoc();
    } else if (target.matches('[data-page-search]')) {
      state.pageQuery = target.value;
      const pos = target.selectionStart;
      render({ focusId: 'page-search', keepScroll: true });
      const next = shell.querySelector('#page-search');
      if (next) {
        next.focus({ preventScroll: true });
        if (typeof pos === 'number') next.setSelectionRange(pos, pos);
      }
    }
  }

  function handleAppChange(event) {
    const target = event.target;
    if (target.matches('[data-task]')) {
      state.taskDone = target.checked;
    }
  }

  function handleKeydown(event) {
    const target = event.target;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (mod && key === 'k') {
      event.preventDefault();
      if (state.overlay === 'palette') closePalette();
      else openPalette();
      return;
    }
    if (mod && key === 'j') {
      if (target.closest('input,textarea,[contenteditable="true"]') && !state.overlay) return;
      event.preventDefault();
      toggleDock('ai');
      return;
    }
    if (mod && event.key === ',' && !state.overlay) {
      if (target.closest('input,textarea,[contenteditable="true"]')) return;
      event.preventDefault();
      openSettingsTab();
      return;
    }
    if (state.overlay === 'palette') {
      const items = paletteResults();
      if (event.key === 'Escape') {
        event.preventDefault();
        closePalette();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (items.length === 0) return;
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        state.paletteIndex = (Math.max(0, state.paletteIndex) + delta + items.length) % items.length;
        refreshPaletteSelection();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        activatePaletteIndex(state.paletteIndex);
      } else if (event.key === 'Tab') {
        const palette = shell.querySelector('.palette');
        if (!palette) return;
        const focusables = [...palette.querySelectorAll('input, button:not([tabindex="-1"])')].filter((node) => !node.disabled && node.offsetParent !== null);
        if (focusables.length === 0) return;
        const current = document.activeElement;
        let idx = focusables.indexOf(current);
        if (idx < 0) idx = 0;
        event.preventDefault();
        const next = focusables[(idx + (event.shiftKey ? -1 : 1) + focusables.length) % focusables.length];
        next.focus({ preventScroll: true });
      }
      return;
    }
    if (event.key === 'Escape') {
      if (state.dockOpen && isCompactLayout()) {
        state.dockOpen = false;
        render({ keepScroll: true, focusKey: state.dockReturnFocus || 'ai-button' });
      } else if (state.direction !== 'folio' && state.sidebarOpen && isCompactLayout()) {
        state.sidebarOpen = false;
        render({ keepScroll: true, focusKey: `rail-${state.panel}` });
      }
      return;
    }
    if (target instanceof HTMLElement && target.matches('[role="radio"][data-action="choose-theme"]')) {
      const group = target.closest('[role="radiogroup"]');
      const radios = group ? [...group.querySelectorAll('[role="radio"]')] : [];
      const currentIndex = radios.indexOf(target);
      let next = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = radios[(currentIndex + 1) % radios.length];
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = radios[(currentIndex - 1 + radios.length) % radios.length];
      else if (event.key === 'Home') next = radios[0];
      else if (event.key === 'End') next = radios[radios.length - 1];
      if (next && next !== target) {
        event.preventDefault();
        setThemePreset(next.dataset.themeId, next.dataset.focusKey);
      }
      return;
    }
    if (target instanceof HTMLElement && target.matches('[role="tab"]')) {
      const list = target.closest('[role="tablist"]');
      const tabs = list ? [...list.querySelectorAll('[role="tab"]')] : [];
      const currentIndex = tabs.indexOf(target);
      let next = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = tabs[(currentIndex + 1) % tabs.length];
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = tabs[(currentIndex - 1 + tabs.length) % tabs.length];
      else if (event.key === 'Home') next = tabs[0];
      else if (event.key === 'End') next = tabs[tabs.length - 1];
      if (next && next !== target) {
        event.preventDefault();
        if (target.dataset.action === 'select-tab') selectTab(next.dataset.tab, `tab-${next.dataset.tab}`);
        else if (target.dataset.action === 'set-panel') setPanel(next.dataset.panel, next.dataset.focusKey);
        else if (target.dataset.action === 'select-dock') selectDock(next.dataset.kind, next.dataset.focusKey);
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        if (target.dataset.action === 'select-tab') {
          event.preventDefault();
          selectTab(target.dataset.tab);
        } else if (target.dataset.action === 'set-panel') {
          event.preventDefault();
          setPanel(target.dataset.panel, target.dataset.focusKey);
        } else if (target.dataset.action === 'select-dock') {
          event.preventDefault();
          selectDock(target.dataset.kind, target.dataset.focusKey);
        }
      }
      return;
    }
    if (target instanceof HTMLElement && target.matches('[data-ai-draft]') && mod && event.key === 'Enter') {
      event.preventDefault();
      sendAiMessage();
    }
  }

  function refreshPaletteSelection() {
    const buttons = [...shell.querySelectorAll('[data-palette-result]')];
    const list = shell.querySelector('#palette-results');
    buttons.forEach((button, index) => {
      const active = index === state.paletteIndex;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
      if (active && list) {
        const top = button.offsetTop;
        const bottom = top + button.offsetHeight;
        if (top < list.scrollTop) list.scrollTop = top;
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
      }
    });
    const input = shell.querySelector('#palette-input');
    if (input) input.setAttribute('aria-activedescendant', `palette-option-${state.paletteIndex}`);
  }

  function render(options = {}) {
    const previous = shell.querySelector('[data-doc-scroll], .folio-doc-scroll, .relay-doc-scroll, .studio-doc-scroll');
    const oldScroll = options.resetScroll ? 0 : options.keepScroll && previous ? previous.scrollTop : 0;
    const oldPaneScroll = options.preserveDockScroll
      ? shell.querySelector('.dock-scroll')?.scrollTop || 0
      : 0;
    const previousFocus = document.activeElement;
    let focusKey = options.focusKey || '';
    if (!focusKey && previousFocus instanceof HTMLElement && shell.contains(previousFocus)) {
      focusKey = previousFocus.dataset.focusKey || '';
    }
    const resetBecauseTabChanged = lastRenderedTab !== state.activeTab || lastRenderedDirection !== state.direction;
    const directionChanged = lastRenderedDirection !== state.direction;
    lastRenderedTab = state.activeTab;
    lastRenderedDirection = state.direction;
    syncControls();
    let html = '';
    if (state.direction === 'folio') html = renderFolio();
    else if (state.direction === 'relay') html = renderRelay();
    else html = renderStudio();
    shell.innerHTML = html;
    const nextDocScroll = shell.querySelector('.folio-doc-scroll, .relay-doc-scroll, .studio-doc-scroll');
    if (nextDocScroll && !options.resetScroll && !resetBecauseTabChanged && !directionChanged) {
      nextDocScroll.scrollTop = oldScroll;
    }
    if (options.preserveDockScroll) {
      const pane = shell.querySelector('.dock-scroll');
      if (pane) pane.scrollTop = oldPaneScroll;
    }
    if (options.focusId) {
      const target = document.getElementById(options.focusId);
      if (target) target.focus({ preventScroll: true });
    } else if (focusKey) {
      const target = shell.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`);
      if (target instanceof HTMLElement && !target.hasAttribute('disabled')) target.focus({ preventScroll: true });
    } else if (state.overlay === 'palette') {
      const input = shell.querySelector('#palette-input');
      if (input) input.focus({ preventScroll: true });
    }
  }

  function applyDirection(next) {
    const viewportMode = state.compact ? 'narrow' : state.viewport;
    state.direction = next;
    state.panel = 'pages';
    state.pageQuery = '';
    state.filterTag = '';
    state.dockKind = 'ai';
    state.dockOpen = defaultDock(next, viewportMode);
    state.sidebarOpen = viewportMode === 'wide';
    state.sidebarCollapsed = viewportMode === 'narrow';
    state.overlay = null;
    if (state.scene === 'empty') state.activeTab = 'welcome';
    render({ keepScroll: true });
    syncUrl();
  }

  function applyScene(next) {
    state.scene = next;
    state.overlay = null;
    if (next === 'empty') {
      state.activeTab = 'welcome';
      state.dockOpen = false;
    } else {
      if (!state.tabs.length) state.tabs = [...START_TABS];
      state.activeTab = state.tabs.includes(state.activeTab) && state.activeTab !== 'welcome' ? state.activeTab : state.tabs[0];
      if (state.activeTab === 'welcome') state.activeTab = state.tabs[0];
      state.dockOpen = defaultDock(state.direction, state.compact ? 'narrow' : state.viewport);
    }
    render({ resetScroll: true });
    syncUrl();
  }

  function applyViewport(next) {
    state.viewport = next;
    state.compact = next === 'narrow';
    lastObservedCompact = state.compact;
    state.overlay = null;
    if (next === 'narrow') {
      state.sidebarCollapsed = true;
      state.sidebarOpen = false;
      state.dockOpen = false;
    } else {
      state.sidebarCollapsed = false;
      state.sidebarOpen = true;
      state.dockOpen = defaultDock(state.direction, 'wide');
    }
    render({ keepScroll: true });
    syncUrl();
  }

  function handleReviewClick(event) {
    const groupButton = event.target.closest('[data-review-set]');
    if (groupButton) {
      const key = groupButton.dataset.reviewSet;
      const value = groupButton.dataset.value;
      if (key === 'direction' && value !== state.direction) applyDirection(value);
      else if (key === 'scene' && value !== state.scene) applyScene(value);
      else if (key === 'theme' && value !== state.themePreset) setTheme(value);
      else if (key === 'viewport' && value !== state.viewport) applyViewport(value);
      else if (key === 'platform' && value !== state.platform) {
        state.platform = value;
        render({ keepScroll: true });
        syncUrl();
      }
      return;
    }
    if (event.target.closest('#reviewCollapse')) {
      const collapsed = reviewBar.classList.toggle('is-collapsed');
      const collapse = document.getElementById('reviewCollapse');
      collapse.textContent = collapsed ? '+' : '−';
      collapse.setAttribute('aria-expanded', String(!collapsed));
      return;
    }
    if (event.target.closest('#cleanPreview')) {
      const url = new URL(window.location.href);
      url.searchParams.set('preview', '1');
      window.open(url.toString(), '_blank', 'noopener');
    }
  }

  shell.addEventListener('click', handleAppClick);
  shell.addEventListener('input', handleAppInput);
  shell.addEventListener('change', handleAppChange);
  reviewBar.addEventListener('click', handleReviewClick);
  document.addEventListener('keydown', handleKeydown);

  let lastObservedCompact = state.compact;
  if (typeof ResizeObserver !== 'undefined') {
    const resizeObserver = new ResizeObserver((entries) => {
      const compact = entries[0].contentRect.width <= 1120;
      if (compact === lastObservedCompact) return;
      lastObservedCompact = compact;
      if (state.viewport !== 'wide') return;
      state.compact = compact;
      if (compact) {
        state.sidebarOpen = false;
        state.sidebarCollapsed = true;
        state.dockOpen = false;
        state.overlay = null;
      } else {
        state.sidebarOpen = true;
        state.sidebarCollapsed = false;
        state.dockOpen = defaultDock(state.direction, 'wide');
      }
      render({ keepScroll: true });
    });
    resizeObserver.observe(shell);
  }

  const systemThemeMedia = window.matchMedia?.('(prefers-color-scheme: dark)');
  systemThemeMedia?.addEventListener?.('change', (event) => {
    if (state.themePreset !== 'system') return;
    state.theme = event.matches ? 'dark' : 'light';
    render({ keepScroll: true });
  });

  render();
})();
