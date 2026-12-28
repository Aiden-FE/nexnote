import { describe, expect, it } from 'vitest';
import { defaultVaultLayout } from '@nexnote/shared';
import { useTabStore } from '../src/stores/tab-store';
import { useUiStore } from '../src/stores/ui-store';

/**
 * GUI 验收回归（DEV-019 follow-up / DEV-020 单栈）：
 * 05 · A1 平签：宽屏首次打开（无持久化 layout）为「单侧栏顶部页签 + 主区 + 上下文台」，
 * 单 tab 栈保持；窄窗的瞬时收起不写入 vault 默认值。
 */
describe('工作区初始布局默认值', () => {
  it('ui-store 默认按 A1 宽屏打开 Dock，侧栏 240px 与 shared 默认一致', () => {
    const ui = useUiStore.getState();
    const shared = defaultVaultLayout();

    expect(ui.dockVisible).toBe(true);
    expect(ui.dockWidth).toBe(shared.dockWidth);
    expect(ui.sidebarWidth).toBe(shared.sidebarWidth);
    expect(ui.sidebarWidth).toBe(240);
    expect(ui.sidebarCollapsed).toBe(shared.sidebarCollapsed);
    expect(ui.compactMode).toBe(false);
    expect(ui.treeShowExtensions).toBe(shared.treeShowExtensions);
  });

  it('tab-store 只有单 tab 栈，无 split 字段残留', () => {
    const tabs = useTabStore.getState() as unknown as Record<string, unknown>;

    expect(tabs.panes).toBeUndefined();
    expect(tabs.activePaneId).toBeUndefined();
    expect(tabs.splitEnabled).toBeUndefined();
    expect(tabs.splitRatio).toBeUndefined();
    expect(tabs.toggleSplit).toBeUndefined();
    // 分栏比例 action 只存在于 tab-store API，不是旧的 vault split 布局字段。
    expect(typeof tabs.setSplitRatio).toBe('function');
  });

  it('初始只有一个欢迎 tab 且激活', () => {
    const { tabs, activeTabId } = useTabStore.getState();

    expect(tabs).toHaveLength(1);
    expect(tabs[0]?.kind).toBe('welcome');
    expect(activeTabId).toBe(tabs[0]?.id);
  });

  it('vault layout 默认值不含 split 字段', () => {
    const layout = defaultVaultLayout() as unknown as Record<string, unknown>;
    expect(layout.splitEnabled).toBeUndefined();
    expect(layout.splitRatio).toBeUndefined();
  });

  it('≤1280 的 compact 模式只切换瞬时覆盖层，不改写持久化的宽屏布局', () => {
    useUiStore.setState({
      compactMode: false,
      compactSidebarOpen: false,
      compactDockOpen: false,
      sidebarCollapsed: false,
      dockVisible: true,
      activeSidebarPanelId: 'pages',
      activeDockPanelId: null,
    });
    const ui = useUiStore.getState();
    ui.setCompactMode(true);
    expect(useUiStore.getState()).toMatchObject({
      compactMode: true,
      compactSidebarOpen: false,
      compactDockOpen: false,
      sidebarCollapsed: false,
      dockVisible: true,
    });
    ui.setActiveSidebarPanel('tags');
    expect(useUiStore.getState()).toMatchObject({
      compactMode: true,
      compactSidebarOpen: true,
      compactDockOpen: false,
      activeSidebarPanelId: 'tags',
      sidebarCollapsed: false,
    });
    ui.setActiveDockPanel('git-timeline');
    expect(useUiStore.getState()).toMatchObject({
      compactDockOpen: true,
      compactSidebarOpen: false,
      activeDockPanelId: 'git-timeline',
      dockVisible: true,
    });
    ui.setCompactMode(false);
    expect(useUiStore.getState()).toMatchObject({
      compactMode: false,
      compactSidebarOpen: false,
      compactDockOpen: false,
      sidebarCollapsed: false,
      dockVisible: true,
    });
  });

  it('compact 恢复宽屏布局只写入偏好，不把持久化的可见状态变成覆盖层', () => {
    useUiStore.setState({
      compactMode: true,
      compactSidebarOpen: false,
      compactDockOpen: false,
      sidebarWidth: 240,
      sidebarCollapsed: true,
      activeSidebarPanelId: 'pages',
      dockVisible: false,
      dockWidth: 320,
    });
    useUiStore.getState().restoreVaultLayout({
      sidebarWidth: 280,
      sidebarCollapsed: false,
      activeSidebarPanelId: 'tags',
      dockVisible: true,
      dockWidth: 360,
    });
    expect(useUiStore.getState()).toMatchObject({
      compactMode: true,
      compactSidebarOpen: false,
      compactDockOpen: false,
      sidebarWidth: 280,
      sidebarCollapsed: false,
      activeSidebarPanelId: 'tags',
      dockVisible: true,
      dockWidth: 360,
    });
    useUiStore.setState({ compactMode: false });
    expect(useUiStore.getState()).toMatchObject({ sidebarCollapsed: false, dockVisible: true });
  });
});
