// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GraphSnapshot } from '@nexnote/shared';

const fitView = vi.hoisted(() => vi.fn(async () => true));

vi.mock('@xyflow/react', async () => {
  const React = await import('react');
  const useMockState = <T,>(initial: T) => {
    const [value, setValue] = React.useState(initial);
    return [value, setValue, vi.fn()] as const;
  };
  return {
    ReactFlowProvider: ({ children }: { children: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    ReactFlow: ({ children }: { children: React.ReactNode }) =>
      React.createElement('div', { 'data-testid': 'mock-react-flow' }, children),
    Background: () => null,
    BackgroundVariant: { Dots: 'dots' },
    Controls: () => null,
    Handle: () => null,
    Position: { Left: 'left', Right: 'right' },
    useNodesState: useMockState,
    useEdgesState: useMockState,
    useReactFlow: () => ({ fitView }),
    useNodesInitialized: () => true,
  };
});

import { GlobalGraphView } from '../src/features/graph/GlobalGraphView';
import { LocalGraphPanel } from '../src/features/graph/LocalGraphPanel';
import { useIndexStore } from '../src/stores/index-store';
import { useTabStore } from '../src/stores/tab-store';
import { setLanguage } from '../src/lib/i18n';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const snapshot: GraphSnapshot = {
  pages: [
    {
      path: 'a.md',
      title: 'A',
      folder: 'work',
      tags: ['alpha'],
      inboundLinks: 0,
      outboundLinks: 1,
    },
    {
      path: 'b.md',
      title: 'B',
      folder: 'work',
      tags: [],
      inboundLinks: 1,
      outboundLinks: 1,
    },
    {
      path: 'c.md',
      title: 'C',
      folder: 'notes',
      tags: ['beta'],
      inboundLinks: 1,
      outboundLinks: 0,
    },
  ],
  links: [
    { source: 'a.md', target: 'b.md' },
    { source: 'b.md', target: 'c.md' },
  ],
};

let container: HTMLDivElement;
let root: Root | null = null;

async function settle(ms = 45): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function mount(node: React.ReactNode): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(node);
  });
  await settle();
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  fitView.mockClear();
  fitView.mockResolvedValue(true);
  setLanguage('zh-CN');
  useIndexStore.setState({ graph: snapshot, graphStatus: 'ready' });
  useTabStore.setState({
    tabs: [],
    activeTabId: null,
    binaryTabCloseError: null,
    docxNotice: null,
  });
  useTabStore.getState().openTab({ kind: 'welcome', title: '欢迎' });
  useTabStore.getState().openPageTab('a.md', 'A');
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
  setLanguage('zh-CN');
});

describe('图谱自适应视口与放大入口', () => {
  it('局部图谱自动适应，并在大图层中查看同一邻域', async () => {
    await mount(<LocalGraphPanel />);
    expect(fitView).toHaveBeenCalledWith({ padding: 0.22, maxZoom: 1, duration: 0 });
    expect(
      container.querySelector('[data-testid="graph-expand-view"]')?.getAttribute('title'),
    ).toBe('放大查看');
    expect(container.querySelector('[data-testid="graph-fit-view"]')?.getAttribute('title')).toBe(
      '适应视图',
    );

    fitView.mockClear();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="graph-hops-2"]')?.click();
    });
    await settle();
    expect(fitView).toHaveBeenCalledWith({ padding: 0.22, maxZoom: 1, duration: 0 });

    fitView.mockClear();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="graph-fit-view"]')?.click();
    });
    expect(fitView).toHaveBeenCalledWith({ padding: 0.22, maxZoom: 1, duration: 140 });

    fitView.mockClear();
    const expand = container.querySelector<HTMLButtonElement>('[data-testid="graph-expand-view"]')!;
    expand.focus();
    act(() => expand.click());
    await settle();
    const dialog = document.querySelector<HTMLElement>('[data-testid="graph-expanded-dialog"]');
    expect(dialog?.getAttribute('role')).toBe('dialog');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(dialog);
    expect(fitView).toHaveBeenCalledWith({ padding: 0.16, maxZoom: 1, duration: 0 });
    expect(dialog?.querySelector('[data-testid="graph-expanded-open-full"]')).toBeNull();
    expect(dialog?.textContent).not.toContain('打开完整图谱');
    expect(useTabStore.getState().tabs.some((tab) => tab.kind === 'graph')).toBe(false);

    // 大图层里可切换跳数；Escape 关闭后焦点回到放大入口。
    fitView.mockClear();
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="expanded-graph-hops-1"]')?.click();
    });
    await settle();
    expect(fitView).toHaveBeenCalledWith({ padding: 0.16, maxZoom: 1, duration: 0 });
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(document.querySelector('[data-testid="graph-expanded-dialog"]')).toBeNull();
    expect(document.activeElement).toBe(expand);
    expect(useTabStore.getState().tabs.some((tab) => tab.kind === 'graph')).toBe(false);
  });

  it('全局图谱异步加载后自动适应；手动适应与过滤条件变化触发重新取景', async () => {
    useTabStore.getState().openTab({ kind: 'graph', title: '知识图谱' });
    await mount(<GlobalGraphView />);
    expect(fitView).toHaveBeenCalledWith({ padding: 0.18, maxZoom: 1, duration: 0 });
    expect(container.querySelector('[data-testid="global-graph-fit"]')?.textContent).toContain(
      '适应视图',
    );

    fitView.mockClear();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="global-graph-fit"]')?.click();
    });
    expect(fitView).toHaveBeenCalledWith({ padding: 0.18, maxZoom: 1, duration: 140 });

    fitView.mockClear();
    const tag = container.querySelector<HTMLSelectElement>('[data-testid="graph-tag-filter"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(
        tag,
        'alpha',
      );
      tag.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle(80);
    expect(fitView).toHaveBeenCalledWith({ padding: 0.18, maxZoom: 1, duration: 0 });
  });
});
