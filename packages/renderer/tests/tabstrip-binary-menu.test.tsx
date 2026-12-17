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

describe('Tab 右键菜单与二进制宿主遮挡', () => {
  it.each([
    ['xlsx', 'report.xlsx', 'Report'],
    ['mindmap', 'plan.xmind', 'Plan'],
  ] as const)('%s 菜单打开时摘除原生宿主，关闭后恢复', (kind, pagePath, title) => {
    useTabStore.getState().openBinaryTab(pagePath, title, kind);
    mount();
    rightClickBinaryTab(pagePath);

    expect(document.querySelector('[data-testid="tab-context-menu"]')).not.toBeNull();
    expect(invoke).toHaveBeenCalledWith('binary:host:setOccluded', { occluded: true });

    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    });

    expect(document.querySelector('[data-testid="tab-context-menu"]')).toBeNull();
    expect(invoke).toHaveBeenLastCalledWith('binary:host:setOccluded', { occluded: false });
  });

  it.each([
    ['xlsx', 'report.xlsx', 'Report'],
    ['mindmap', 'plan.xmind', 'Plan'],
  ] as const)('%s 菜单仍打开时卸载标签栏会恢复宿主', (kind, pagePath, title) => {
    useTabStore.getState().openBinaryTab(pagePath, title, kind);
    mount();
    rightClickBinaryTab(pagePath);
    invoke.mockClear();

    act(() => root?.unmount());
    root = null;

    expect(invoke).toHaveBeenCalledWith('binary:host:setOccluded', { occluded: false });
  });
});
