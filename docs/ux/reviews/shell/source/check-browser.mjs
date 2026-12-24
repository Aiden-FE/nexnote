import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../../../../..');
const htmlPath = join(root, 'docs/ux/reviews/shell/index.html');
const evidenceDir = join(root, 'docs/ux/reviews/shell/evidence');
const themePresets = JSON.parse(
  await readFile(join(root, 'docs/ux/reviews/shell/source/theme-presets.json'), 'utf8'),
);
const chromePath =
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const profile = await mkdtemp(join(tmpdir(), 'nexnote-shell-review-'));
const port = 9337;
const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { stdio: 'ignore', windowsHide: true },
);

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
let nextId = 1;
const pending = new Map();
const events = [];
const errors = [];
let socket;
let loadWaiters = [];

async function getTarget() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
      const page = targets.find((target) => target.type === 'page');
      if (page?.webSocketDebuggerUrl) return page;
    } catch {
      // Chrome has not opened the debugging socket yet.
    }
    await sleep(100);
  }
  throw new Error('Chrome DevTools endpoint did not become ready');
}

function send(method, params = {}) {
  const id = nextId;
  nextId += 1;
  return new Promise((resolveSend, rejectSend) => {
    pending.set(id, { resolve: resolveSend, reject: rejectSend, method });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (result.exceptionDetails) {
    throw new Error(`Evaluation failed: ${result.exceptionDetails.text}\n${expression}`);
  }
  return result.result.value;
}

function urlFor({ direction, scene = 'page', theme = 'light', viewport = 'wide', platform = 'win', preview = 1, extra = {} }) {
  const url = new URL(pathToFileURL(htmlPath));
  url.searchParams.set('direction', direction);
  url.searchParams.set('scene', scene);
  url.searchParams.set('theme', theme);
  url.searchParams.set('viewport', viewport);
  url.searchParams.set('platform', platform);
  if (preview) url.searchParams.set('preview', '1');
  for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value);
  return url;
}

async function navigate(url) {
  errors.length = 0;
  const loaded = new Promise((resolveLoad) => loadWaiters.push(resolveLoad));
  await send('Page.navigate', { url: url.toString() });
  await Promise.race([
    loaded,
    sleep(8000).then(() => {
      throw new Error(`Timed out waiting for ${url}`);
    }),
  ]);
  await evaluate('document.fonts.ready.then(() => true)');
  await sleep(180);
}

async function screenshot(name, width, height, options) {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await navigate(urlFor(options));
  if (options.hoverSelector) {
    const center = await elementCenter(options.hoverSelector);
    await moveMouse(center.x, center.y);
  }
  const result = await send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false,
  });
  const path = join(evidenceDir, name);
  await writeFile(path, Buffer.from(result.data, 'base64'));
  if (errors.length) throw new Error(`Console errors while rendering ${name}:\n${errors.join('\n')}`);
  console.log(`screenshot ${name}`);
}

async function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function elementCenter(selector) {
  return evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
}

async function moveMouse(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  await sleep(80);
}

async function clickPoint(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(100);
}

async function runFlow(direction) {
  errors.length = 0;
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await navigate(urlFor({ direction, preview: 0, theme: 'light' }));
  const pre = await evaluate(`(() => {
    const app = document.querySelector('#app');
    const activeTab = app.querySelector('[role="tab"][data-action="select-tab"][aria-selected="true"]');
    return {
      direction: app.dataset.direction,
      activeTitle: activeTab?.querySelector('.tab-label')?.textContent,
      hasDock: !!app.querySelector('.folio-dock, .relay-deck, .studio-dock'),
      reviewControls: document.querySelectorAll('[data-review-set]').length,
      horizontalOverflow: app.scrollWidth > app.clientWidth + 1,
    };
  })()`);
  await assert(pre.direction === direction, `${direction}: direction did not apply`);
  await assert(pre.activeTitle?.includes('决策记录'), `${direction}: initial active tab wrong: ${pre.activeTitle}`);
  await assert(pre.reviewControls === 11, `${direction}: expected 11 review buttons, got ${pre.reviewControls}`);
  await assert(!pre.horizontalOverflow, `${direction}: wide shell horizontally overflows`);

  // Platform-specific chrome: Windows gets a File menu entry, macOS uses system menu glyphs.
  const winChrome = await evaluate(`({ menu: document.querySelectorAll('.os-file-menu').length, key: document.querySelector('[data-focus-key="omnibox"] kbd')?.textContent })`);
  await assert(winChrome.menu === 1 && winChrome.key.includes('Ctrl'), `${direction}: Windows chrome mismatch: ${JSON.stringify(winChrome)}`);
  await evaluate(`document.querySelector('[data-review-set="platform"][data-value="mac"]').click()`);
  await sleep(70);
  const macChrome = await evaluate(`({ menu: document.querySelectorAll('.os-file-menu').length, key: document.querySelector('[data-focus-key="omnibox"] kbd')?.textContent })`);
  await assert(macChrome.menu === 0 && macChrome.key.includes('⌘'), `${direction}: macOS chrome mismatch: ${JSON.stringify(macChrome)}`);
  await evaluate(`document.querySelector('[data-review-set="platform"][data-value="win"]').click()`);
  await sleep(70);
  await moveMouse(4, 4);

  // The create control is a single icon after the filter field: click creates a block page,
  // hover reveals the other formats without stealing the default click action.
  const createUi = await evaluate(`(() => {
    const tools = document.querySelector('.panel-search-tools');
    const search = tools?.querySelector('.panel-search');
    const trigger = tools?.querySelector('.panel-new-trigger');
    const menu = document.querySelector('.panel-search-shell > .new-options-menu');
    return {
      exists: !!tools && !!search && !!trigger && !!menu,
      followedByTrigger: search?.nextElementSibling === trigger,
      iconOnly: trigger?.textContent.trim() === '',
      label: trigger?.getAttribute('aria-label'),
      hasPopup: trigger?.getAttribute('aria-haspopup'),
      options: menu ? menu.querySelectorAll('.new-option').length : 0,
      labels: menu ? Array.from(menu.querySelectorAll('.new-option-copy strong')).map((el) => el.textContent) : [],
      display: menu ? getComputedStyle(menu).display : '',
    };
  })()`);
  await assert(createUi.exists && createUi.followedByTrigger && createUi.iconOnly, `${direction}: create control is not a single icon directly after the filter field: ${JSON.stringify(createUi)}`);
  await assert(createUi.label === '新建块页面' && createUi.hasPopup === 'menu', `${direction}: create control semantics wrong: ${JSON.stringify(createUi)}`);
  await assert(createUi.options === 3 && createUi.labels.join('|') === 'Markdown 文档|XLSX 表格|XMind 思维导图', `${direction}: secondary create options wrong: ${JSON.stringify(createUi)}`);
  await assert(createUi.display === 'none', `${direction}: create menu should be hidden before hover/focus`);
  await evaluate(`document.querySelector('.panel-new-trigger').focus()`);
  await sleep(40);
  const focusedCreate = await evaluate(`getComputedStyle(document.querySelector('.new-options-menu')).display`);
  await assert(focusedCreate === 'block', `${direction}: keyboard focus on the create icon did not reveal other options`);
  await evaluate(`document.querySelector('.panel-new-trigger').blur()`);
  await sleep(40);
  const triggerCenter = await elementCenter('.panel-new-trigger');
  await moveMouse(triggerCenter.x, triggerCenter.y);
  const hoveredCreate = await evaluate(`getComputedStyle(document.querySelector('.new-options-menu')).display`);
  await assert(hoveredCreate === 'block', `${direction}: hovering the create icon did not reveal other options`);
  const markdownCenter = await elementCenter('.new-option[data-action="new-markdown"]');
  await moveMouse(markdownCenter.x, markdownCenter.y);
  const stillHoveredCreate = await evaluate(`getComputedStyle(document.querySelector('.new-options-menu')).display`);
  await assert(stillHoveredCreate === 'block', `${direction}: create menu closed before pointer reached an option`);
  await clickPoint(markdownCenter.x, markdownCenter.y);
  const hoverCreated = await evaluate(`({ title: document.querySelector('.doc-title')?.textContent, active: document.querySelector('[data-action="select-tab"][aria-selected="true"]')?.dataset.tab })`);
  await assert(hoverCreated.active === 'untitledMd' && hoverCreated.title === '未命名.md', `${direction}: hover option did not create Markdown document: ${JSON.stringify(hoverCreated)}`);
  await evaluate(`document.querySelector('[data-action="select-tab"][aria-selected="true"] .tab-close').click()`);
  await sleep(80);
  const restoredAfterHover = await evaluate(`document.querySelector('[data-action="select-tab"][aria-selected="true"]')?.dataset.tab`);
  await assert(restoredAfterHover === 'budget', `${direction}: closing hover-created doc did not activate its neighboring tab: ${restoredAfterHover}`);
  await moveMouse(4, 4);

  // Tabs use a roving focus and arrow-key movement.
  await evaluate(`(() => { const tab = document.querySelector('[data-focus-key="tab-decision"]'); tab.focus(); tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); })()`);
  await sleep(70);
  let tabArrow = await evaluate(`({ active: document.querySelector('[data-action="select-tab"][aria-selected="true"]')?.dataset.tab, focused: document.activeElement?.getAttribute('data-focus-key'), oldTabIndex: document.querySelector('[data-focus-key="tab-decision"]')?.tabIndex, newTabIndex: document.querySelector('[data-focus-key="tab-principles"]')?.tabIndex })`);
  await assert(tabArrow.active === 'principles' && tabArrow.focused === 'tab-principles' && tabArrow.oldTabIndex === -1 && tabArrow.newTabIndex === 0, `${direction}: tab arrow/roving focus failed: ${JSON.stringify(tabArrow)}`);
  await evaluate(`(() => { const tab = document.querySelector('[data-focus-key="tab-principles"]'); tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); })()`);
  await sleep(70);
  let tabBack = await evaluate(`document.querySelector('[data-action="select-tab"][aria-selected="true"]')?.dataset.tab`);
  await assert(tabBack === 'decision', `${direction}: tab arrow-left failed`);

  // Command palette: focus, filtering, keyboard selection, open page.
  await evaluate(`document.querySelector('[data-focus-key="omnibox"]').click()`);
  await sleep(80);
  let palette = await evaluate(`(() => ({
    open: !!document.querySelector('.palette'),
    focused: document.activeElement?.id,
    options: document.querySelectorAll('.palette-result').length,
    app: document.querySelector('#app').dataset.direction,
  }))()`);
  await assert(palette.open && palette.focused === 'palette-input', `${direction}: palette focus/open failed`);
  await assert(palette.options > 0, `${direction}: palette has no initial results`);
  await evaluate(`(() => { const input = document.querySelector('#palette-input'); input.value = '每周'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const filtered = await evaluate(`Array.from(document.querySelectorAll('.palette-result .result-title')).map(el => el.textContent)`);
  await assert(filtered.some((title) => title.includes('每周回顾模板')), `${direction}: palette filtering failed: ${filtered}`);
  await evaluate(`document.querySelector('#palette-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  await sleep(100);
  let afterPalette = await evaluate(`(() => ({
    paletteOpen: !!document.querySelector('.palette'),
    activeTitle: document.querySelector('[role="tab"][data-action="select-tab"][aria-selected="true"] .tab-label')?.textContent,
    tabCount: document.querySelectorAll('[role="tab"][data-action="select-tab"]').length,
    title: document.querySelector('.doc-title')?.textContent,
  }))()`);
  await assert(!afterPalette.paletteOpen, `${direction}: Enter did not close palette`);
  await assert(afterPalette.title === '每周回顾模板', `${direction}: palette did not open page: ${afterPalette.title}`);
  await assert(afterPalette.tabCount >= 4, `${direction}: opening new page did not add a tab`);

  // Esc close and focus return.
  await evaluate(`document.querySelector('[data-focus-key="omnibox"]').focus(); document.querySelector('[data-focus-key="omnibox"]').click()`);
  await sleep(60);
  await evaluate(`document.querySelector('#palette-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(60);
  let closedPalette = await evaluate(`({ open: !!document.querySelector('.palette'), focused: document.activeElement?.getAttribute('data-focus-key') })`);
  await assert(!closedPalette.open && closedPalette.focused === 'omnibox', `${direction}: Esc/focus return failed: ${JSON.stringify(closedPalette)}`);

  // Switch sidebar panel and filter through a tag.
  await evaluate(`(() => { const button = document.querySelector('[data-focus-key="panel-tags"], [data-focus-key="rail-tags"]'); button.click(); })()`);
  await sleep(70);
  const tagPanel = await evaluate(`({ panelHasTags: !!Array.from(document.querySelectorAll('.tag-row')).find(el => el.textContent.includes('决策')) })`);
  await assert(tagPanel.panelHasTags, `${direction}: tags panel did not render`);
  await evaluate(`Array.from(document.querySelectorAll('.tag-row')).find(el => el.textContent.includes('决策')).click()`);
  await sleep(70);
  const tagFilter = await evaluate(`({ filterValue: document.querySelector('#page-search')?.value, rows: Array.from(document.querySelectorAll('.tree-page .page-name')).map(el => el.textContent), chip: !!document.querySelector('.tag-filter-chip') })`);
  await assert(tagFilter.chip && tagFilter.rows.length > 0, `${direction}: tag filter did not apply`);
  await assert(tagFilter.rows.every((name) => ['如何写一份可复用的决策记录', '同步冲突的沟通规范', '年度阅读计划.xlsx'].some((x) => name.includes(x.replace('.xlsx', '')) || x === name)), `${direction}: tag filter returned wrong pages: ${tagFilter.rows}`);
  await evaluate(`document.querySelector('[data-action="clear-tag-filter"]').click()`);
  await sleep(60);

  // Dock: open properties from document action. At wide the panel should be inline.
  await evaluate(`document.querySelector('[data-focus-key="properties-button"]').click()`);
  await sleep(80);
  let dock = await evaluate(`(() => { const dock = document.querySelector('.folio-dock, .relay-deck, .studio-dock'); return { exists: !!dock, label: dock?.getAttribute('aria-label'), propertyRows: dock?.querySelectorAll('.property-row').length, kind: dock?.querySelector('[aria-selected="true"]')?.textContent?.trim() || dock?.querySelector('[aria-selected="true"]')?.dataset.kind }; })()`);
  await assert(dock.exists && dock.propertyRows >= 5, `${direction}: properties dock did not open: ${JSON.stringify(dock)}`);

  // Permission mode cycles; composer enables on input and sends a local example message.
  await evaluate(`document.querySelector('[data-focus-key="dock-ai"]').click()`);
  await sleep(60);
  const beforePerm = await evaluate(`document.querySelector('[data-action="cycle-perm"]').textContent.trim()`);
  await evaluate(`document.querySelector('[data-action="cycle-perm"]').click()`);
  const afterPerm = await evaluate(`document.querySelector('[data-action="cycle-perm"]').textContent.trim()`);
  await assert(beforePerm !== afterPerm, `${direction}: permission mode did not cycle`);
  await evaluate(`(() => { const t = document.querySelector('[data-ai-draft]'); t.value = '请概括当前页面的下一步。'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const sendEnabled = await evaluate(`!document.querySelector('[data-action="send-ai"]').disabled`);
  await assert(sendEnabled, `${direction}: send should enable after typing`);
  await evaluate(`document.querySelector('[data-action="send-ai"]').click()`);
  await sleep(70);
  const chat = await evaluate(`({ users: document.querySelectorAll('.chat-msg.user').length, hasEcho: document.body.textContent.includes('请概括当前页面的下一步。'), paneCount: document.querySelectorAll('.dock-pane').length })`);
  await assert(chat.users >= 2 && chat.hasEcho && chat.paneCount === 1, `${direction}: local AI compose flow failed: ${JSON.stringify(chat)}`);

  // Settings opens in the same tab model and keeps unique tab.
  await evaluate(`document.querySelector('[data-focus-key="settings-top"]').click()`);
  await sleep(80);
  const settings = await evaluate(`({ active: document.querySelector('[role="tab"][data-action="select-tab"][aria-selected="true"] .tab-label')?.textContent, count: document.querySelectorAll('.settings-page').length, tabs: document.querySelectorAll('[role="tab"][data-action="select-tab"]').length, settingsTabs: document.querySelectorAll('[role="tab"][data-tab="settings"]').length })`);
  await assert(settings.active === '设置' && settings.count === 1 && settings.settingsTabs === 1, `${direction}: settings tab flow failed: ${JSON.stringify(settings)}`);

  // Base light/dark quick controls still switch all theme-dependent tokens on the live surface.
  const beforeTheme = await evaluate(`getComputedStyle(document.querySelector('#app')).backgroundColor`);
  await evaluate(`document.querySelector('[data-review-set="theme"][data-value="dark"]').click()`);
  await sleep(60);
  const afterTheme = await evaluate(`({ theme: document.querySelector('#app').dataset.theme, preset: document.querySelector('#app').dataset.themePreset, bg: getComputedStyle(document.querySelector('#app')).backgroundColor })`);
  await assert(afterTheme.theme === 'dark' && afterTheme.preset === 'dark' && afterTheme.bg !== beforeTheme, `${direction}: base dark theme did not apply: ${JSON.stringify(afterTheme)}`);

  // The create icon defaults to a block document on click, and closing restores the neighbor tab.
  const createCenter = await elementCenter('.panel-new-trigger');
  await moveMouse(createCenter.x, createCenter.y);
  await clickPoint(createCenter.x, createCenter.y);
  const newPage = await evaluate(`({ title: document.querySelector('.doc-title')?.textContent, active: document.querySelector('[role="tab"][data-action="select-tab"][aria-selected="true"] .tab-label')?.textContent, treeHasUntitled: Array.from(document.querySelectorAll('.tree-page .page-name')).some(el => el.textContent === '未命名页面') })`);
  await assert(newPage.title === '未命名页面' && newPage.active === '未命名页面' && newPage.treeHasUntitled, `${direction}: new page flow failed: ${JSON.stringify(newPage)}`);
  await evaluate(`document.querySelector('[role="tab"][data-action="select-tab"][aria-selected="true"] .tab-close').click()`);
  await sleep(80);
  const afterClose = await evaluate(`({ active: document.querySelector('[role="tab"][data-action="select-tab"][aria-selected="true"] .tab-label')?.textContent, stillTree: Array.from(document.querySelectorAll('.tree-page .page-name')).some(el => el.textContent === '未命名页面') })`);
  await assert(afterClose.active === '设置' && !afterClose.stillTree, `${direction}: close-tab did not activate neighbor/clean tree: ${JSON.stringify(afterClose)}`);

  // The secondary options create their own formats and clean up their draft rows after closing.
  for (const [action, expectedTitle] of [['new-xlsx', '未命名表格.xlsx'], ['new-xmind', '未命名思维导图.xmind']]) {
    await evaluate(`document.querySelector('.new-options-menu [data-action="${action}"]').click()`);
    await sleep(80);
    const created = await evaluate(`({ title: document.querySelector('.doc-title')?.textContent, inTree: Array.from(document.querySelectorAll('.tree-page .page-name')).some(el => el.textContent === ${JSON.stringify(expectedTitle)}), host: document.querySelector('.binary-host, .mindmap-host')?.textContent.includes('原生 WebContentsView 宿主') })`);
    await assert(created.title === expectedTitle && created.inTree && created.host, `${direction}: ${action} did not create its format: ${JSON.stringify(created)}`);
    await evaluate(`document.querySelector('[data-action="select-tab"][aria-selected="true"] .tab-close').click()`);
    await sleep(80);
    const clean = await evaluate(`({ active: document.querySelector('[data-action="select-tab"][aria-selected="true"] .tab-label')?.textContent, stillThere: Array.from(document.querySelectorAll('.tree-page .page-name')).some(el => el.textContent === ${JSON.stringify(expectedTitle)}) })`);
    await assert(clean.active === '设置' && !clean.stillThere, `${direction}: ${action} draft was not cleaned up after close: ${JSON.stringify(clean)}`);
  }

  await evaluate(`document.querySelector('.os-file-menu summary').click()`);
  await sleep(50);
  const fileMenu = await evaluate(`({ open: document.querySelector('.os-file-menu')?.open, items: document.querySelectorAll('.os-file-menu .os-file-item').length })`);
  await assert(fileMenu.open && fileMenu.items === 8, `${direction}: Windows File menu did not open with its original entry set: ${JSON.stringify(fileMenu)}`);
  await evaluate(`document.querySelector('.os-file-menu .os-file-item[data-action="new-markdown"]').click()`);
  await sleep(80);
  const markdownPage = await evaluate(`({ title: document.querySelector('.doc-title')?.textContent, active: document.querySelector('[data-action="select-tab"][aria-selected="true"] .tab-label')?.textContent })`);
  await assert(markdownPage.title === '未命名.md' && markdownPage.active === '未命名.md', `${direction}: File > New Markdown did not create a Markdown tab: ${JSON.stringify(markdownPage)}`);

  // Status-bar theme is a direct entry to the appearance detail, not a blind toggle.
  await evaluate(`document.querySelector('[data-focus-key="status-theme"]').click()`);
  await sleep(80);
  const themeEntry = await evaluate(`({ active: document.querySelector('[data-action="select-tab"][aria-selected="true"]')?.dataset.tab, gallery: !!document.querySelector('.theme-gallery'), count: document.querySelectorAll('.theme-choice').length })`);
  await assert(themeEntry.active === 'settings' && themeEntry.gallery && themeEntry.count === themePresets.length, `${direction}: status theme entry did not open the theme gallery: ${JSON.stringify(themeEntry)}`);

  await assert(errors.length === 0, `${direction}: runtime errors: ${errors.join('\n')}`);
  console.log(`flow ${direction}: ok`);
}

async function runNarrowFlow(direction) {
  errors.length = 0;
  await send('Emulation.setDeviceMetricsOverride', { width: 960, height: 600, deviceScaleFactor: 1, mobile: false });
  await navigate(urlFor({ direction, viewport: 'narrow', preview: 1 }));
  const initial = await evaluate(`(() => {
    const app = document.querySelector('#app');
    const rail = document.querySelector('.folio-sidebar, .relay-rail, .studio-rail');
    const overlay = document.querySelector('.relay-panel, .relay-deck, .studio-library, .studio-dock');
    return { width: app.clientWidth, height: app.clientHeight, rail: !!rail, overlay: !!overlay, overflow: app.scrollWidth > app.clientWidth + 1 };
  })()`);
  await assert(initial.width === 960 && initial.height === 600, `${direction}: narrow viewport is ${initial.width}x${initial.height}`);
  await assert(initial.rail && !initial.overlay && !initial.overflow, `${direction}: narrow initial state invalid: ${JSON.stringify(initial)}`);
  if (direction === 'folio') {
    await evaluate(`document.querySelector('[data-focus-key="sidebar-toggle"]').click()`);
  } else {
    await evaluate(`document.querySelector('[data-focus-key="rail-pages"]').click()`);
  }
  await sleep(80);
  let openedPanel = await evaluate(`(() => { const app = document.querySelector('#app'); const panel = document.querySelector('.folio-sidebar:not(.is-rail), .relay-panel, .studio-library'); const rect = panel?.getBoundingClientRect(); return { exists: !!panel, left: rect?.left, right: rect?.right, width: rect?.width, overflow: app.scrollWidth > app.clientWidth + 1 }; })()`);
  await assert(openedPanel.exists && openedPanel.width > 200 && openedPanel.right <= 961, `${direction}: narrow side panel failed: ${JSON.stringify(openedPanel)}`);
  await assert(!openedPanel.overflow, `${direction}: narrow side panel causes overflow`);
  await evaluate(`document.querySelector('[data-focus-key="ai-button"]').click()`);
  await sleep(80);
  let dock = await evaluate(`(() => { const app = document.querySelector('#app'); const dock = document.querySelector('.folio-dock, .relay-deck, .studio-dock'); const r = dock?.getBoundingClientRect(); return { exists: !!dock, width: r?.width, right: r?.right, bottom: r?.bottom, overflow: app.scrollWidth > app.clientWidth + 1, scrim: !!document.querySelector('.folio-scrim, .relay-scrim, .studio-scrim'), statusText: document.querySelector('footer')?.textContent || '' }; })()`);
  await assert(dock.exists && dock.right <= 961 && dock.bottom <= 601, `${direction}: narrow dock not inside viewport: ${JSON.stringify(dock)}`);
  await assert(!dock.overflow, `${direction}: narrow dock causes horizontal overflow`);
  await assert(dock.scrim, `${direction}: narrow dock has no scrim`);
  await assert(dock.statusText.includes('北岸笔记'), `${direction}: vault context missing at narrow width: ${dock.statusText}`);
  await evaluate(`document.querySelector('.dock-close').click()`);
  await sleep(70);
  const dockClosed = await evaluate(`!!document.querySelector('.folio-dock, .relay-deck, .studio-dock')`);
  await assert(!dockClosed, `${direction}: narrow dock could not close`);
  await assert(errors.length === 0, `${direction}: narrow runtime errors: ${errors.join('\n')}`);
  console.log(`narrow ${direction}: ok`);
}

async function runWidthMatrix() {
  const widths = [960, 1024, 1100, 1120, 1121, 1200, 1280, 1281, 1320, 1321, 1366, 1440];
  for (const direction of ['folio', 'relay', 'studio']) {
    for (const width of widths) {
      errors.length = 0;
      const height = width <= 1024 ? 600 : 800;
      const viewport = width <= 1120 ? 'narrow' : 'wide';
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await navigate(urlFor({ direction, viewport, preview: 1, theme: 'light' }));
      await sleep(120);
      const metrics = await evaluate(`(() => {
        const app = document.querySelector('#app');
        const title = app.querySelector('.doc-lead');
        const visibleSide = app.querySelector('.folio-sidebar:not(.is-rail), .relay-panel, .studio-library');
        const visibleDock = app.querySelector('.folio-dock, .relay-deck, .studio-dock');
        const sideRect = visibleSide?.getBoundingClientRect();
        const dockRect = visibleDock?.getBoundingClientRect();
        const cs = visibleSide ? getComputedStyle(visibleSide) : null;
        const scrimEl = app.querySelector('.folio-scrim, .relay-scrim, .studio-scrim');
        return {
          docWidth: title?.getBoundingClientRect().width || 0,
          overflow: app.scrollWidth > app.clientWidth + 1,
          side: sideRect ? { left: Math.round(sideRect.left), right: Math.round(sideRect.right), width: Math.round(sideRect.width), position: cs.position } : null,
          dock: dockRect ? { left: Math.round(dockRect.left), right: Math.round(dockRect.right), top: Math.round(dockRect.top), width: Math.round(dockRect.width), position: getComputedStyle(visibleDock).position } : null,
          scrim: !!scrimEl && getComputedStyle(scrimEl).display !== 'none',
        };
      })()`);
      await assert(metrics.docWidth >= 550, `${direction}@${width}: document content too narrow: ${JSON.stringify(metrics)}`);
      await assert(!metrics.overflow, `${direction}@${width}: horizontal overflow: ${JSON.stringify(metrics)}`);
      if (width <= 1120) {
        await assert(!metrics.side && !metrics.dock && !metrics.scrim, `${direction}@${width}: compact layout should begin with panels closed: ${JSON.stringify(metrics)}`);
      } else if (width <= 1320) {
        await assert(metrics.side && !['absolute', 'fixed'].includes(metrics.side.position), `${direction}@${width}: navigation should remain inline: ${JSON.stringify(metrics)}`);
        if (direction !== 'folio') await assert(!metrics.dock, `${direction}@${width}: dock should default closed in the intermediate band: ${JSON.stringify(metrics)}`);
      } else if (direction !== 'folio') {
        await assert(metrics.dock && !['absolute', 'fixed'].includes(metrics.dock.position), `${direction}@${width}: dock should be inline at wide: ${JSON.stringify(metrics)}`);
      }
      await assert(errors.length === 0, `${direction}@${width}: runtime errors: ${errors.join('\n')}`);
    }
    console.log(`intermediate widths ${direction}: ${widths.length} widths ok`);
  }
}

async function runThemeFlow(direction) {
  errors.length = 0;
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await navigate(urlFor({ direction, theme: 'light', viewport: 'wide', preview: 1, extra: { settings: '1' } }));
  const gallery = await evaluate(`(() => {
    const app = document.querySelector('#app');
    const choices = Array.from(app.querySelectorAll('.theme-choice'));
    return {
      count: choices.length,
      base: choices.filter((el) => el.classList.contains('is-base')).length,
      style: choices.filter((el) => !el.classList.contains('is-base')).length,
      checked: choices.filter((el) => el.getAttribute('aria-checked') === 'true').map((el) => el.dataset.themeId),
      countCopy: app.querySelector('.theme-count')?.textContent,
      hasTokenSource: !!app.dataset.themePreset,
      overflow: app.scrollWidth > app.clientWidth + 1,
    };
  })()`);
  await assert(gallery.count === 12 && gallery.base === 3 && gallery.style === 9, `${direction}: theme gallery count wrong: ${JSON.stringify(gallery)}`);
  await assert(gallery.countCopy === '共 12 套' && gallery.checked.join(',') === 'light' && gallery.hasTokenSource && !gallery.overflow, `${direction}: theme gallery initial state wrong: ${JSON.stringify(gallery)}`);

  for (const preset of themePresets) {
    await evaluate(`document.querySelector('.theme-choice[data-theme-id="${preset.id}"]').click()`);
    await sleep(60);
    const applied = await evaluate(`(() => {
      const app = document.querySelector('#app');
      const selected = Array.from(app.querySelectorAll('.theme-choice[aria-checked="true"]')).map((el) => el.dataset.themeId);
      const accent = getComputedStyle(app).getPropertyValue('--accent').trim();
      const bg = getComputedStyle(app).getPropertyValue('--bg').trim();
      const ink = getComputedStyle(app).getPropertyValue('--ink').trim();
      const systemDark = matchMedia('(prefers-color-scheme: dark)').matches;
      return { preset: app.dataset.themePreset, theme: app.dataset.theme, selected, accent, bg, ink, inline: !!app.getAttribute('style'), systemDark, gallery: !!app.querySelector('.theme-gallery') };
    })()`);
    const expectedTheme = preset.mode === 'system' ? (applied.systemDark ? 'dark' : 'light') : preset.mode;
    await assert(applied.preset === preset.id && applied.theme === expectedTheme, `${direction}/${preset.id}: preset did not resolve correctly: ${JSON.stringify(applied)}`);
    await assert(applied.selected.join(',') === preset.id && applied.gallery, `${direction}/${preset.id}: selected radio/gallery state wrong: ${JSON.stringify(applied)}`);
    if (preset.tokens) {
      await assert(applied.accent === preset.tokens['--accent'] && applied.bg === preset.tokens['--bg'] && applied.ink === preset.tokens['--ink'] && applied.inline, `${direction}/${preset.id}: tokens did not apply: ${JSON.stringify(applied)}`);
    } else {
      await assert(!applied.inline, `${direction}/${preset.id}: base preset should use direction-native tokens`);
    }
    await assert(errors.length === 0, `${direction}/${preset.id}: runtime errors: ${errors.join('\n')}`);
  }

  await evaluate(`document.querySelector('.theme-choice[data-theme-id="parchment"]').click()`);
  await sleep(50);
  await evaluate(`(() => { const el = document.querySelector('.theme-choice[data-theme-id="parchment"]'); el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); })()`);
  await sleep(70);
  const keyboardTheme = await evaluate(`({ preset: document.querySelector('#app').dataset.themePreset, focused: document.activeElement?.dataset?.focusKey })`);
  await assert(keyboardTheme.preset === 'mist' && keyboardTheme.focused === 'theme-mist', `${direction}: theme radiogroup keyboard navigation failed: ${JSON.stringify(keyboardTheme)}`);

  await evaluate(`document.querySelector('.theme-choice[data-theme-id="system"]').click()`);
  await sleep(70);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await sleep(140);
  const systemDark = await evaluate(`({ preset: document.querySelector('#app').dataset.themePreset, theme: document.querySelector('#app').dataset.theme })`);
  await assert(systemDark.preset === 'system' && systemDark.theme === 'dark', `${direction}: follow-system did not follow dark OS preference: ${JSON.stringify(systemDark)}`);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await sleep(140);
  const systemLight = await evaluate(`({ preset: document.querySelector('#app').dataset.themePreset, theme: document.querySelector('#app').dataset.theme })`);
  await assert(systemLight.preset === 'system' && systemLight.theme === 'light', `${direction}: follow-system did not follow light OS preference: ${JSON.stringify(systemLight)}`);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await assert(errors.length === 0, `${direction}: theme flow runtime errors: ${errors.join('\n')}`);
  console.log(`themes ${direction}: 12 presets, keyboard + follow-system ok`);
}

try {
  await mkdir(evidenceDir, { recursive: true });
  const target = await getTarget();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolveOpen, rejectOpen) => {
    socket.addEventListener('open', resolveOpen, { once: true });
    socket.addEventListener('error', () => rejectOpen(new Error('DevTools socket failed')), { once: true });
  });
  socket.addEventListener('message', (message) => {
    const payload = JSON.parse(String(message.data));
    if (payload.id) {
      const entry = pending.get(payload.id);
      if (!entry) return;
      pending.delete(payload.id);
      if (payload.error) entry.reject(new Error(`${entry.method}: ${payload.error.message}`));
      else entry.resolve(payload.result);
      return;
    }
    events.push(payload);
    if (payload.method === 'Page.loadEventFired') {
      const waiters = loadWaiters;
      loadWaiters = [];
      waiters.forEach((resolveLoad) => resolveLoad());
    }
    if (payload.method === 'Runtime.exceptionThrown') {
      const details = payload.params.exceptionDetails;
      errors.push(`exception: ${details.exception?.description || details.text}`);
    }
    if (payload.method === 'Runtime.consoleAPICalled' && payload.params.type === 'error') {
      errors.push(`console.error: ${payload.params.args.map((arg) => arg.value || arg.description).join(' ')}`);
    }
    if (payload.method === 'Log.entryAdded' && payload.params.entry.level === 'error') {
      errors.push(`log: ${payload.params.entry.text}`);
    }
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

  const shots = [
    ['folio-wide-light-page.png', 1440, 900, { direction: 'folio', scene: 'page', theme: 'light', viewport: 'wide' }],
    ['folio-wide-dark-page.png', 1440, 900, { direction: 'folio', scene: 'page', theme: 'dark', viewport: 'wide' }],
    ['folio-wide-dark-empty.png', 1440, 900, { direction: 'folio', scene: 'empty', theme: 'dark', viewport: 'wide' }],
    ['folio-narrow-light-page.png', 960, 600, { direction: 'folio', scene: 'page', theme: 'light', viewport: 'narrow' }],
    ['relay-wide-light-page.png', 1440, 900, { direction: 'relay', scene: 'page', theme: 'light', viewport: 'wide' }],
    ['relay-wide-dark-page.png', 1440, 900, { direction: 'relay', scene: 'page', theme: 'dark', viewport: 'wide' }],
    ['relay-wide-dark-empty.png', 1440, 900, { direction: 'relay', scene: 'empty', theme: 'dark', viewport: 'wide' }],
    ['relay-narrow-light-page.png', 960, 600, { direction: 'relay', scene: 'page', theme: 'light', viewport: 'narrow' }],
    ['studio-wide-light-page.png', 1440, 900, { direction: 'studio', scene: 'page', theme: 'light', viewport: 'wide' }],
    ['studio-wide-dark-page.png', 1440, 900, { direction: 'studio', scene: 'page', theme: 'dark', viewport: 'wide' }],
    ['studio-wide-dark-empty.png', 1440, 900, { direction: 'studio', scene: 'empty', theme: 'dark', viewport: 'wide' }],
    ['studio-narrow-light-page.png', 960, 600, { direction: 'studio', scene: 'page', theme: 'light', viewport: 'narrow' }],
    ['new-menu-folio.png', 1440, 900, { direction: 'folio', theme: 'light', viewport: 'wide', hoverSelector: '.panel-new-trigger' }],
    ['new-menu-relay.png', 1440, 900, { direction: 'relay', theme: 'light', viewport: 'wide', hoverSelector: '.panel-new-trigger' }],
    ['new-menu-studio.png', 1440, 900, { direction: 'studio', theme: 'light', viewport: 'wide', hoverSelector: '.panel-new-trigger' }],
    ['theme-gallery-folio.png', 1440, 1180, { direction: 'folio', theme: 'light', viewport: 'wide', extra: { settings: '1', themePreset: 'parchment' } }],
    ['theme-gallery-relay.png', 1440, 1180, { direction: 'relay', theme: 'light', viewport: 'wide', extra: { settings: '1', themePreset: 'parchment' } }],
    ['theme-gallery-studio.png', 1440, 1180, { direction: 'studio', theme: 'light', viewport: 'wide', extra: { settings: '1', themePreset: 'parchment' } }],
    ['relay-wide-cobalt-page.png', 1440, 900, { direction: 'relay', theme: 'light', viewport: 'wide', extra: { themePreset: 'cobalt' } }],
  ];
  for (const [name, width, height, options] of shots) await screenshot(name, width, height, options);

  // Full state-space render smoke: all 24 combinations must mount without runtime errors or horizontal overflow.
  for (const direction of ['folio', 'relay', 'studio']) {
    for (const theme of ['light', 'dark']) {
      for (const scene of ['page', 'empty']) {
        for (const viewport of ['wide', 'narrow']) {
          errors.length = 0;
          const width = viewport === 'narrow' ? 960 : 1440;
          const height = viewport === 'narrow' ? 600 : 900;
          await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
          await navigate(urlFor({ direction, scene, theme, viewport, preview: 1 }));
          const state = await evaluate(`(() => { const app = document.querySelector('#app'); return { mounted: !!app.querySelector('.folio-app, .relay-app, .studio-app'), overflow: app.scrollWidth > app.clientWidth + 1, emptyTitle: app.querySelector('.folio-empty h1, .relay-empty h1, .studio-empty h1')?.textContent || '', docTitle: app.querySelector('.doc-title')?.textContent || '' }; })()`);
          await assert(state.mounted, `${direction}/${theme}/${scene}/${viewport}: did not mount`);
          await assert(!state.overflow, `${direction}/${theme}/${scene}/${viewport}: horizontal overflow`);
          if (scene === 'empty') await assert(state.emptyTitle.length > 0, `${direction}/${theme}/${scene}/${viewport}: missing empty message`);
          if (scene === 'page') await assert(state.docTitle.includes('决策记录'), `${direction}/${theme}/${scene}/${viewport}: missing document`);
          await assert(errors.length === 0, `${direction}/${theme}/${scene}/${viewport}: runtime errors: ${errors.join('\n')}`);
        }
      }
    }
    console.log(`states ${direction}: 8 combinations ok`);
  }

  for (const direction of ['folio', 'relay', 'studio']) await runFlow(direction);
  for (const direction of ['folio', 'relay', 'studio']) await runNarrowFlow(direction);
  await runWidthMatrix();
  for (const direction of ['folio', 'relay', 'studio']) await runThemeFlow(direction);
  console.log('ALL BROWSER CHECKS PASSED');
} finally {
  try {
    socket?.close();
  } catch {}
  chrome.kill('SIGTERM');
  await sleep(350);
  try {
    await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
  } catch {}
}
