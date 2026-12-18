// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TabStrip } from '../src/tabs/TabStrip';
import { useTabStore } from '../src/stores/tab-store';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/ipc', () => ({ invoke }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;

function mount(): void {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<TabStrip />));
}

function rightClickBinaryTab(pagePath: string): void {
  const tab = document.querySelector<HTMLElement>(
    `[data-testid="tab"][data-page-path="${pagePath}"]`,
  );
  expect(tab).not.toBeNull();
  act(() => {
    tab!.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 24,
        clientY: 12,
      }),
    );
  });
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue({ applied: true });
  useTabStore.setState({
    tabs: [],
    activeTabId: null,
    binaryTabCloseError: null,
    docxNotice: null,
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  document.body.innerHTML = '';
  useTabStore.setState({ tabs: [], activeTabId: null });
});

describe('Tab 右键菜单与二进制编辑器', () => {
  it.each([
    ['xlsx', 'report.xlsx', 'Report'],
    ['mindmap', 'plan.xmind', 'Plan'],
  ] as const)('%s 在原生菜单打开和取消时保留当前会话', async (kind, pagePath, title) => {
    const tab = useTabStore.getState().openBinaryTab(pagePath, title, kind);
    invoke.mockResolvedValue(null);
    mount();
    await act(async () => rightClickBinaryTab(pagePath));

    expect(invoke).toHaveBeenCalledExactlyOnceWith('app:showTabContextMenu', {
      x: 24,
      y: 12,
      hasDocument: true,
      canCloseOthers: false,
      canCloseRight: false,
    });
    expect(useTabStore.getState().activeTabId).toBe(tab.id);
  });

  it('原生菜单的关闭动作指向被右键点击的非活动文档', async () => {
    const other = useTabStore.getState().openPageTab('notes.md', 'Notes');
    const active = useTabStore.getState().openBinaryTab('report.xlsx', 'Report', 'xlsx');
    invoke.mockResolvedValue('close');
    mount();
    await act(async () => rightClickBinaryTab('notes.md'));

    expect(useTabStore.getState().tabs.some((tab) => tab.id === other.id)).toBe(false);
    expect(useTabStore.getState().activeTabId).toBe(active.id);
  });
});
