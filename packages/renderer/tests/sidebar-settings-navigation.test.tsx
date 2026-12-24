// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCurrentLanguage, type VaultInfo } from '@nexnote/shared';
import { TopCommandBar } from '../src/shell/TopCommandBar';
import { VaultContext } from '../src/shell/vault-context';
import { useSettingsNav } from '../src/lib/open-settings';
import { useTabStore } from '../src/stores/tab-store';
import { useUiStore } from '../src/stores/ui-store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const vault: VaultInfo = {
  root: '/tmp/sidebar-settings-vault',
  name: 'sidebar-settings-vault',
  configPath: '/tmp/sidebar-settings-vault/.nexnote/config.json',
};

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  useSettingsNav.setState({ activeId: null });
  useUiStore.setState({ dockVisible: true, compactMode: false, compactDockOpen: false });
  useTabStore.setState({
    tabs: [{ id: 'welcome', kind: 'welcome', title: '欢迎', createdAt: 1 }],
    activeTabId: 'welcome',
  });
  act(() => {
    root = createRoot(container);
    root.render(
      <VaultContext.Provider value={vault}>
        <TopCommandBar />
      </VaultContext.Provider>,
    );
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
  setCurrentLanguage('zh-CN');
});

function renderBar(): void {
  act(() => {
    root?.render(
      <VaultContext.Provider value={vault}>
        <TopCommandBar />
      </VaultContext.Provider>,
    );
  });
}

describe('Relay 顶栏全局入口', () => {
  it('设置按钮打开并激活统一设置页，而不是内嵌 Git 设置', () => {
    const button = container.querySelector<HTMLButtonElement>('[data-tour="settings"] button');
    expect(button).not.toBeNull();
    expect(button?.getAttribute('aria-label')).toBe('打开设置');

    act(() => button!.click());
    expect(useSettingsNav.getState().activeId).toBeNull();
    const activeTab = useTabStore
      .getState()
      .tabs.find((tab) => tab.id === useTabStore.getState().activeTabId);
    expect(activeTab?.kind).toBe('settings');
    expect(container.querySelector('[data-testid="git-settings"]')).toBeNull();
  });

  it('en-US renders settings/search/ai labels from the message catalog without CJK residue', () => {
    setCurrentLanguage('en-US');
    renderBar();
    const button = container.querySelector<HTMLButtonElement>('[data-tour="settings"] button');
    expect(button?.getAttribute('aria-label')).toBe('Open settings');
    const search = container.querySelector<HTMLButtonElement>(
      '[data-testid="shell-search-trigger"]',
    );
    expect(search?.getAttribute('aria-label')).toBe('Open command palette');
    expect(container.textContent).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('AI 入口始终存在并切换同一 Dock（默认可见的宽屏布局）', () => {
    const ai = container.querySelector<HTMLButtonElement>('[data-testid="open-ai-dock"]');
    expect(ai).not.toBeNull();
    act(() => ai!.click());
    expect(useUiStore.getState().dockVisible).toBe(false);
  });
});
