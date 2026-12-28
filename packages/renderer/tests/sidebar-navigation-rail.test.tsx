// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FileText } from 'lucide-react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sidebar } from '../src/shell/Sidebar';
import { SplitView } from '../src/split/SplitView';
import { sidebarPanelRegistry } from '../src/registries';
import { useTabStore } from '../src/stores/tab-store';
import { useUiStore } from '../src/stores/ui-store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const disposers: Array<() => void> = [];
let container: HTMLDivElement;
let root: Root | null = null;

function registerPanels(): void {
  const panels = [
    ['pages', 'sidebar.panel.pages'],
    ['tags', 'sidebar.panel.tags'],
    ['backlinks', 'sidebar.panel.backlinks'],
    ['graph', 'sidebar.panel.graph'],
  ] as const;
  for (const [id, title] of panels) {
    disposers.push(
      sidebarPanelRegistry.register({
        id,
        title,
        titleIsKey: true,
        icon: FileText,
        render: () => <p data-testid={`panel-body-${id}`}>{id}</p>,
        renderBadge: id === 'backlinks' ? () => <span data-testid="test-badge">2</span> : undefined,
      }),
    );
  }
}

beforeAll(() => registerPanels());
afterAll(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  (window as unknown as { nexnote: unknown }).nexnote = {
    invoke: vi.fn(async () => ({ ok: true, data: null })),
    on: () => () => undefined,
  };
  useTabStore.setState({ tabs: [], activeTabId: null });
  useUiStore.setState({
    sidebarWidth: 240,
    sidebarCollapsed: false,
    compactMode: false,
    compactSidebarOpen: false,
    compactDockOpen: false,
    activeSidebarPanelId: 'pages',
    dockVisible: true,
    dockWidth: 340,
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
  delete (window as unknown as { nexnote?: unknown }).nexnote;
});

function mountWorkspace(): void {
  act(() => {
    root = createRoot(container);
    root.render(
      <div className="flex h-screen">
        <Sidebar />
        <SplitView />
      </div>,
    );
  });
}

function tabs(): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>('.nx-sidebar-tab')];
}

describe('A1 · 平签侧栏（去除 rail、顶部切换）', () => {
  it('单一侧栏宽 240px，顶部四个可访问页签取代旧 rail 与命令入口', () => {
    mountWorkspace();
    const aside = container.querySelector<HTMLElement>('[data-testid="app-sidebar"]');
    expect(aside?.style.width).toBe('240px');
    expect(container.querySelector('.nx-rail')).toBeNull();
    expect(tabs().map((tab) => tab.title)).toEqual(['页面', '标签', '链接', '图谱']);
    expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
      'false',
    ]);
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, -1, -1, -1]);
    // 三区共用纸签原语：侧栏自身也必须消费 nx-paper-tab，而非保留一套私有外观。
    expect(
      tabs().every(
        (tab) =>
          tab.classList.contains('nx-paper-tab') &&
          tab.classList.contains('is-active') === (tab.getAttribute('aria-selected') === 'true'),
      ),
    ).toBe(true);
    expect(aside?.querySelector('.nx-sidebar-head')?.classList.contains('nx-paper-tabs-head')).toBe(
      true,
    );
    expect(container.querySelector('[role="tablist"] .nx-sidebar-collapse')).toBeNull();
    expect(container.querySelector('[data-testid="sidebar-collapse"]')).not.toBeNull();
    expect(container.querySelector('[title="打开命令面板"], .nx-rail-button')).toBeNull();
    expect(
      container.querySelector('.nx-sidebar-tab-badge [data-testid="test-badge"]'),
    ).not.toBeNull();
    expect(tabs()[2]?.querySelector('.nx-sidebar-tab-label')?.textContent).toBe('链接');
    expect(tabs()[2]?.textContent).toBe('链接2');
  });

  it('点击页签只切换当前结构面板，保持 roving tabindex', () => {
    mountWorkspace();
    const tags = tabs()[1]!;
    act(() => tags.click());
    expect(useUiStore.getState().activeSidebarPanelId).toBe('tags');
    expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs()[0]?.getAttribute('aria-selected')).toBe('false');
    expect(tabs()[1]?.tabIndex).toBe(0);
    expect(tabs()[0]?.tabIndex).toBe(-1);
    expect(container.querySelector('[role="tabpanel"]')?.textContent).toContain('tags');
    expect(container.querySelector('[data-testid="panel-body-pages"]')).toBeNull();
  });

  it('方向键、Home / End 按顺序切换并把焦点交给选中页签', async () => {
    mountWorkspace();
    const press = async (key: string): Promise<void> => {
      const focused = document.activeElement as HTMLElement;
      await act(async () => {
        focused.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
    };
    tabs()[0]!.focus();
    await press('ArrowRight');
    expect(useUiStore.getState().activeSidebarPanelId).toBe('tags');
    expect((document.activeElement as HTMLElement).title).toBe('标签');
    await press('ArrowLeft');
    expect(useUiStore.getState().activeSidebarPanelId).toBe('pages');
    expect((document.activeElement as HTMLElement).title).toBe('页面');
    await press('End');
    expect(useUiStore.getState().activeSidebarPanelId).toBe('graph');
    expect((document.activeElement as HTMLElement).title).toBe('图谱');
    await press('Home');
    expect(useUiStore.getState().activeSidebarPanelId).toBe('pages');
    expect((document.activeElement as HTMLElement).title).toBe('页面');
  });

  it('宽屏折叠后整个侧栏隐藏，文档 Tab 行出现展开入口并可恢复', async () => {
    mountWorkspace();
    act(() =>
      container.querySelector<HTMLButtonElement>('[data-testid="sidebar-collapse"]')?.click(),
    );
    expect(useUiStore.getState().sidebarCollapsed).toBe(true);
    expect(container.querySelector('[data-testid="app-sidebar"]')).toBeNull();
    const reopen = container.querySelector<HTMLButtonElement>('[data-testid="sidebar-reopen"]');
    expect(reopen).not.toBeNull();
    expect(reopen?.title).toBe('展开侧栏');
    act(() => reopen?.click());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(useUiStore.getState().sidebarCollapsed).toBe(false);
    expect(container.querySelector<HTMLElement>('[data-testid="app-sidebar"]')?.style.width).toBe(
      '240px',
    );
    expect(container.querySelector('[data-testid="sidebar-reopen"]')).toBeNull();
    expect((document.activeElement as HTMLElement).getAttribute('aria-selected')).toBe('true');
  });

  it('compact 默认不挂载侧栏；展开入口打开覆盖层，关闭后回到入口且不改持久化偏好', () => {
    useUiStore.setState({ compactMode: true, compactSidebarOpen: false, sidebarCollapsed: false });
    mountWorkspace();
    expect(container.querySelector('[data-testid="app-sidebar"]')).toBeNull();
    const reopen = container.querySelector<HTMLButtonElement>('[data-testid="sidebar-reopen"]');
    expect(reopen).not.toBeNull();
    act(() => reopen?.click());
    expect(useUiStore.getState().compactSidebarOpen).toBe(true);
    expect(useUiStore.getState().sidebarCollapsed).toBe(false);
    expect(
      container.querySelector('[data-testid="app-sidebar"]')?.getAttribute('data-compact'),
    ).toBe('true');
    expect(container.querySelector('[data-testid="sidebar-reopen"]')).toBeNull();
    act(() =>
      container.querySelector<HTMLButtonElement>('[data-testid="sidebar-collapse"]')?.click(),
    );
    expect(useUiStore.getState().compactSidebarOpen).toBe(false);
    expect(useUiStore.getState().sidebarCollapsed).toBe(false);
    expect(container.querySelector('[data-testid="app-sidebar"]')).toBeNull();
    expect(container.querySelector('[data-testid="sidebar-reopen"]')).not.toBeNull();
  });
});
