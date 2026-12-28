// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATALOGS, translate } from '@nexnote/shared';
import '../src/features/sidebar/page-tree';
import { sidebarPanelRegistry } from '../src/registries';
import { usePageTreeStore } from '../src/stores/page-tree-store';
import { useTabStore } from '../src/stores/tab-store';
import { useUiStore } from '../src/stores/ui-store';
import { setLanguage } from '../src/lib/i18n';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const en = (key: string): string => translate(CATALOGS['en-US'], key, 'en-US');

type Handler = (payload: Record<string, unknown>) => unknown;

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let createdPayloads: Array<Record<string, unknown>> = [];
let binaryCreatePayloads: Array<Record<string, unknown>> = [];
let mkdirPayloads: Array<Record<string, unknown>> = [];

function installBridge(handlers: Record<string, Handler>): void {
  (
    window as unknown as {
      nexnote: {
        invoke(channel: string, payload: Record<string, unknown>): Promise<unknown>;
        on(): () => void;
      };
    }
  ).nexnote = {
    async invoke(channel, payload) {
      const handler = handlers[channel];
      if (!handler) throw new Error(`unexpected IPC channel: ${channel}`);
      return { ok: true, data: handler(payload) };
    },
    on() {
      return () => undefined;
    },
  };
}

async function mountPageTree(): Promise<HTMLDivElement> {
  const Panel = sidebarPanelRegistry.get('pages')?.render;
  if (!Panel) throw new Error('pages sidebar panel is not registered');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<Panel />);
  });
  return container;
}

function activeTab() {
  const state = useTabStore.getState();
  return state.tabs.find((tab) => tab.id === state.activeTabId);
}

function hoverOpen(view: HTMLElement): HTMLElement {
  const trigger = view.querySelector<HTMLElement>('[data-testid="tree-new-note"]');
  if (!trigger) throw new Error('new-note trigger not found');
  act(() => {
    trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  });
  return trigger;
}

beforeEach(() => {
  createdPayloads = [];
  binaryCreatePayloads = [];
  mkdirPayloads = [];
  usePageTreeStore.setState({
    entries: [],
    status: 'ready',
    error: null,
    query: '',
    tagFilter: null,
    tagFiles: null,
    selectedPath: null,
  });
  useTabStore.setState({ tabs: [], activeTabId: null });
  useUiStore.setState({ treeCollapsedDirs: [], treeShowAllFiles: false });
  installBridge({
    'fs:createNote': (payload) => {
      createdPayloads.push(payload);
      return { path: '新建文档.md', name: '新建文档.md', kind: 'file', size: 0 };
    },
    'binary:create': (payload) => {
      binaryCreatePayloads.push(payload);
      return {
        path: `blank.${payload.kind}`,
        name: `blank.${payload.kind}`,
        kind: 'file',
        size: 0,
      };
    },
    'fs:mkdir': (payload) => {
      mkdirPayloads.push(payload);
      return { path: payload.path };
    },
  });
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
  }
  container?.remove();
  root = null;
  container = null;
  delete (window as unknown as { nexnote?: unknown }).nexnote;
  setLanguage('zh-CN');
});

describe('05 · Relay 页面树新建入口', () => {
  it('筛选框后只有一个 + 图标；默认点击新建块页面，不要求先选格式', async () => {
    const view = await mountPageTree();
    const input = view.querySelector<HTMLInputElement>('[data-testid="tree-search-input"]');
    const trigger = view.querySelector<HTMLElement>('[data-testid="tree-new-note"]');
    expect(trigger).not.toBeNull();
    expect(
      input?.parentElement?.nextElementSibling?.querySelector('[data-testid="tree-new-note"]'),
    ).toBe(trigger);
    expect(view.querySelector('[data-testid="tree-new-note-menu"]')).toBeNull();
    expect(view.querySelector('[data-testid="tree-new-folder"]')).toBeNull();
    expect(trigger?.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    expect(trigger?.textContent?.trim()).toBe('');
    // 与筛选框等高（h-7）、默认无描边的幽灵图标，避免 30px 方框抢走页面树视觉焦点。
    expect(trigger?.className).toContain('size-7');
    expect(trigger?.className).toContain('border-transparent');
    expect(trigger?.className).not.toContain('size-[30px]');
    expect(trigger?.querySelector('svg')?.getAttribute('class')).toContain('size-3.5');

    await act(async () => {
      trigger!.click();
    });
    expect(createdPayloads).toEqual([{ parentDir: '', format: 'native-block' }]);
    expect(binaryCreatePayloads).toEqual([]);
    expect(activeTab()).toMatchObject({
      kind: 'page',
      pagePath: '新建文档.md',
      format: 'native-block',
      editorMode: 'block',
    });
    expect(view.querySelector('[data-testid="new-note-menu"]')).toBeNull();
  });

  it('悬停立即展开五项新建选项，首项是默认的块文档', async () => {
    const view = await mountPageTree();
    const trigger = hoverOpen(view);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).not.toBe(trigger);
    const menu = view.querySelector<HTMLElement>('[data-testid="new-note-menu"]');
    expect(menu).not.toBeNull();
    const items = [...menu!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items).toHaveLength(5);
    expect(items.map((item) => item.dataset.testid)).toEqual([
      'new-note-block',
      'new-note-markdown',
      'new-note-xlsx',
      'new-note-xmind',
      'new-note-folder',
    ]);
    expect(items[0]?.textContent).toContain('新建块文档');
    expect(items[0]?.textContent).toContain('默认');
    for (const key of ['newMarkdown', 'newXlsx', 'newXmind']) {
      expect(menu!.textContent).toContain(
        translate(CATALOGS['zh-CN'], `sidebar.newMenu.${key}`, 'zh-CN'),
      );
    }
    expect(menu!.textContent).toContain('新建文件夹');

    // 离开触发块后菜单收起；再进入仍可打开。
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
      );
    });
    expect(view.querySelector('[data-testid="new-note-menu"]')).toBeNull();
  });

  it('悬停菜单首项可直接新建默认块文档，结果与点击加号一致', async () => {
    const view = await mountPageTree();
    hoverOpen(view);
    const first = view.querySelector<HTMLElement>(
      '[data-testid="new-note-menu"] [role="menuitem"]',
    );
    expect(first?.dataset.testid).toBe('new-note-block');
    await act(async () => {
      first!.click();
    });
    expect(createdPayloads).toEqual([{ parentDir: '', format: 'native-block' }]);
    expect(binaryCreatePayloads).toEqual([]);
    expect(activeTab()).toMatchObject({
      kind: 'page',
      pagePath: '新建文档.md',
      format: 'native-block',
      editorMode: 'block',
    });
    expect(view.querySelector('[data-testid="new-note-menu"]')).toBeNull();
  });

  it('en-US 菜单五类文案按消息目录成文且无中文残留', async () => {
    setLanguage('en-US');
    const view = await mountPageTree();
    hoverOpen(view);
    const menu = view.querySelector('[data-testid="new-note-menu"]')!;
    expect(menu.textContent).toContain(en('sidebar.newMenu.newBlock'));
    expect(menu.textContent).toContain(en('sidebar.newMenu.newMarkdown'));
    expect(menu.textContent).toContain(en('sidebar.newMenu.newXlsx'));
    expect(menu.textContent).toContain(en('sidebar.newMenu.newXmind'));
    expect(menu.textContent).toContain(en('sidebar.pageTree.newFolder'));
    expect(menu.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('Markdown 项经同一 fs:createNote 新建，打开的 tab 进入源码模式', async () => {
    const view = await mountPageTree();
    hoverOpen(view);
    await act(async () => {
      view.querySelector<HTMLElement>('[data-testid="new-note-markdown"]')!.click();
    });
    expect(createdPayloads).toEqual([{ parentDir: '', format: 'markdown' }]);
    expect(activeTab()?.editorMode).toBe('source');
    expect(view.querySelector('[data-testid="new-note-menu"]')).toBeNull();
  });

  it('空白 XLSX / XMind 两项均通过 binary:create 创建并打开 tab', async () => {
    const view = await mountPageTree();
    for (const expected of [
      { testId: 'new-note-xlsx', kind: 'xlsx' as const },
      { testId: 'new-note-xmind', kind: 'mindmap' as const },
    ]) {
      binaryCreatePayloads.length = 0;
      hoverOpen(view);
      const item = view.querySelector<HTMLElement>(`[data-testid="${expected.testId}"]`);
      expect(item).not.toBeNull();
      await act(async () => {
        item!.click();
      });
      expect(binaryCreatePayloads).toEqual([{ kind: expected.kind, targetDir: '' }]);
    }
  });

  it('新建文件夹移入同一悬停菜单，不丢失目录创建能力', async () => {
    const view = await mountPageTree();
    hoverOpen(view);
    await act(async () => {
      view.querySelector<HTMLElement>('[data-testid="new-note-folder"]')!.click();
    });
    expect(mkdirPayloads).toEqual([{ path: '新建文件夹', recursive: false }]);
  });

  it('键盘：聚焦或 ArrowDown 展开，方向键移动，Esc 关闭并回到 +', async () => {
    const view = await mountPageTree();
    const trigger = view.querySelector<HTMLElement>('[data-testid="tree-new-note"]')!;
    act(() => trigger.focus());
    expect(view.querySelector('[data-testid="new-note-menu"]')).not.toBeNull();
    expect(document.activeElement).toBe(trigger);

    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const items = [...view.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(document.activeElement).toBe(items[0]);

    act(() =>
      items[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })),
    );
    expect(document.activeElement).toBe(items[1]);

    act(() =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      ),
    );
    expect(view.querySelector('[data-testid="new-note-menu"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });
});
