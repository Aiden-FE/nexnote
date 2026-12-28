// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FileText } from 'lucide-react';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DockHost } from '../src/shell/DockHost';
import { dockPanelRegistry } from '../src/registries';
import { useUiStore } from '../src/stores/ui-store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const disposers = [
  dockPanelRegistry.register({
    id: 'ai-chat',
    title: 'AI 对话',
    icon: FileText,
    render: () => <p data-testid="fake-dock-ai">AI</p>,
  }),
  dockPanelRegistry.register({
    id: 'git-timeline',
    title: '版本时间线',
    icon: FileText,
    render: () => <p data-testid="fake-dock-git">Git</p>,
  }),
  dockPanelRegistry.register({
    id: 'document-properties',
    title: '属性',
    icon: FileText,
    render: () => <p data-testid="fake-dock-props">Props</p>,
  }),
];

let container: HTMLDivElement;
let root: Root | null = null;

function mountDock(): void {
  act(() => {
    root = createRoot(container);
    root.render(<DockHost />);
  });
}

function dockTabs(): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>('.nx-dock-tab')];
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  useUiStore.setState({
    dockVisible: true,
    dockWidth: 340,
    compactMode: false,
    compactDockOpen: false,
    activeDockPanelId: 'ai-chat',
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
});

describe('右侧 Dock 统一纸签', () => {
  it('Dock 页签与头部使用共享 A1 纸签类和 roving tab 语义', () => {
    mountDock();
    const head = container.querySelector('.nx-dock-head');
    expect(head?.classList.contains('nx-paper-tabs-head')).toBe(true);
    expect(container.querySelector('.nx-dock-tabs')).not.toBeNull();
    expect(dockTabs().map((tab) => tab.textContent)).toEqual(['AI 对话', '版本时间线', '属性']);
    expect(
      dockTabs().every(
        (tab) =>
          tab.classList.contains('nx-paper-tab') &&
          tab.classList.contains('nx-dock-tab') &&
          tab.classList.contains('is-active') === (tab.getAttribute('aria-selected') === 'true'),
      ),
    ).toBe(true);
    expect(dockTabs().map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    expect(container.querySelector('.nx-dock-collapse')?.getAttribute('aria-label')).toBe(
      '折叠 Dock',
    );
  });

  it('点击与方向键仍切换 Dock 面板，折叠按钮仍收起 Dock', async () => {
    mountDock();
    const timeline = dockTabs()[1]!;
    act(() => timeline.click());
    expect(useUiStore.getState().activeDockPanelId).toBe('git-timeline');
    expect(dockTabs()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(dockTabs()[1]?.tabIndex).toBe(0);
    expect(container.querySelector('[data-testid="fake-dock-git"]')).not.toBeNull();

    timeline.focus();
    await act(async () => {
      timeline.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(useUiStore.getState().activeDockPanelId).toBe('document-properties');
    expect((document.activeElement as HTMLElement | null)?.textContent).toBe('属性');

    act(() => {
      container.querySelector<HTMLButtonElement>('.nx-dock-collapse')?.click();
    });
    expect(useUiStore.getState().dockVisible).toBe(false);
    expect(container.querySelector('[data-testid="right-dock"]')).toBeNull();
  });
});

afterAll(() => {
  for (const dispose of disposers) dispose();
});
