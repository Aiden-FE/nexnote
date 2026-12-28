import { create } from 'zustand';
import type { PageJumpResult } from '@nexnote/shared';

export type SearchRoute = { kind: 'fulltext' } | { kind: 'tag'; tag: string; paths: string[] };

/** 按 vault 保存的宽屏布局偏好；恢复时不得顺带打开 compact 的瞬时覆盖层。 */
export interface VaultUiLayoutPreferences {
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  activeSidebarPanelId: string | null;
  dockVisible: boolean;
  dockWidth: number;
}

export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 480;
export const DOCK_MIN_WIDTH = 240;
export const DOCK_MAX_WIDTH = 560;

interface UiState {
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  /** 窗口 ≤1280 时的瞬时布局；不写入 vault 布局，宽屏仍保留用户的持久化开关。 */
  compactMode: boolean;
  compactSidebarOpen: boolean;
  compactDockOpen: boolean;
  activeSidebarPanelId: string | null;
  dockVisible: boolean;
  aiChatFocusRequested: boolean;
  dockWidth: number;
  activeDockPanelId: string | null;
  /** 页面树折叠目录（vault 相对路径；持久化到 vault 配置，DEV-003） */
  treeCollapsedDirs: string[];
  /** 页面树显示非 .md 文件（默认隐藏，DEV-003） */
  treeShowAllFiles: boolean;
  /** 页面树显示文件扩展名（默认隐藏 Markdown 后缀） */
  treeShowExtensions: boolean;
  /** 新手引导是否已完成（完成或跳过后置 true，并经 vault layout 持久化，不再自动弹出） */
  guideCompleted: boolean;
  /** 新手引导浮层是否打开（不持久化；首次自动弹出与各入口重播共用） */
  tourOpen: boolean;
  /** ⌘⇧F 全文搜索面板开关（DEV-004） */
  searchOpen: boolean;
  /** 当前搜索结果视图；标签点击可直接进入标签搜索结果页。 */
  searchRoute: SearchRoute;
  /** ⌘K 命令面板注入的页面跳转结果（DEV-004 index:jumpTo） */
  jumpResults: PageJumpResult[];
  toggleSidebar(): void;
  restoreVaultLayout(layout: VaultUiLayoutPreferences): void;
  setCompactMode(compact: boolean): void;
  setCompactSidebarOpen(open: boolean): void;
  setCompactDockOpen(open: boolean): void;
  dismissCompactOverlays(): void;
  setSidebarWidth(width: number): void;
  setSidebarCollapsed(collapsed: boolean): void;
  setActiveSidebarPanel(id: string): void;
  toggleDock(): void;
  setDockVisible(visible: boolean): void;
  setDockWidth(width: number): void;
  setActiveDockPanel(id: string): void;
  toggleTreeDir(path: string): void;
  setTreeCollapsedDirs(dirs: string[]): void;
  setTreeShowAllFiles(show: boolean): void;
  setTreeShowExtensions(show: boolean): void;
  setGuideCompleted(completed: boolean): void;
  setTourOpen(open: boolean): void;
  /** 结束引导：关闭浮层并持久化「已完成」。 */
  completeTour(): void;
  setSearchOpen(open: boolean): void;
  showFulltextSearch(): void;
  showTagSearch(tag: string, paths: string[]): void;
  setJumpResults(results: PageJumpResult[]): void;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export const useUiStore = create<UiState>((set) => ({
  sidebarWidth: 240,
  sidebarCollapsed: false,
  compactMode: false,
  compactSidebarOpen: false,
  compactDockOpen: false,
  activeSidebarPanelId: null,
  // 与 defaultVaultLayout 一致：宽屏默认展开 Dock，compact 模式下隐藏，由入口按需打开
  dockVisible: true,
  aiChatFocusRequested: false,
  dockWidth: 340,
  activeDockPanelId: null,
  treeCollapsedDirs: [],
  treeShowAllFiles: false,
  treeShowExtensions: false,
  guideCompleted: false,
  tourOpen: false,
  searchOpen: false,
  searchRoute: { kind: 'fulltext' },
  jumpResults: [],

  toggleSidebar() {
    set((s) =>
      s.compactMode
        ? { compactSidebarOpen: !s.compactSidebarOpen }
        : { sidebarCollapsed: !s.sidebarCollapsed },
    );
  },
  restoreVaultLayout(layout) {
    set(() => ({
      sidebarWidth: clamp(layout.sidebarWidth, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH),
      sidebarCollapsed: layout.sidebarCollapsed,
      activeSidebarPanelId: layout.activeSidebarPanelId,
      dockVisible: layout.dockVisible,
      dockWidth: clamp(layout.dockWidth, DOCK_MIN_WIDTH, DOCK_MAX_WIDTH),
      // 面板 / Dock 的覆盖层是跨 vault 不继承的瞬时态；这里只恢复宽屏偏好。
      compactSidebarOpen: false,
      compactDockOpen: false,
    }));
  },
  setCompactMode(compact) {
    set((s) =>
      s.compactMode === compact && (!compact || (!s.compactSidebarOpen && !s.compactDockOpen))
        ? s
        : {
            compactMode: compact,
            compactSidebarOpen: compact ? s.compactSidebarOpen : false,
            compactDockOpen: compact ? s.compactDockOpen : false,
          },
    );
  },
  setCompactSidebarOpen(open) {
    set((s) => ({ compactSidebarOpen: open, compactDockOpen: open ? false : s.compactDockOpen }));
  },
  setCompactDockOpen(open) {
    set((s) => ({
      compactDockOpen: open,
      compactSidebarOpen: open ? false : s.compactSidebarOpen,
    }));
  },
  dismissCompactOverlays() {
    set({ compactSidebarOpen: false, compactDockOpen: false });
  },
  setSidebarWidth(width) {
    set(() => ({ sidebarWidth: clamp(width, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH) }));
  },
  setSidebarCollapsed(collapsed) {
    set((s) =>
      s.compactMode ? { compactSidebarOpen: !collapsed } : { sidebarCollapsed: collapsed },
    );
  },
  setActiveSidebarPanel(id) {
    set((s) => ({
      activeSidebarPanelId: id,
      sidebarCollapsed: s.compactMode ? s.sidebarCollapsed : false,
      compactSidebarOpen: s.compactMode ? true : s.compactSidebarOpen,
      compactDockOpen: s.compactMode ? false : s.compactDockOpen,
    }));
  },
  toggleDock() {
    set((s) =>
      s.compactMode
        ? { compactDockOpen: !s.compactDockOpen, compactSidebarOpen: false }
        : { dockVisible: !s.dockVisible },
    );
  },
  setDockVisible(visible) {
    set((s) =>
      s.compactMode
        ? { compactDockOpen: visible, compactSidebarOpen: visible ? false : s.compactSidebarOpen }
        : { dockVisible: visible },
    );
  },
  setDockWidth(width) {
    set(() => ({ dockWidth: clamp(width, DOCK_MIN_WIDTH, DOCK_MAX_WIDTH) }));
  },
  setActiveDockPanel(id) {
    set((s) =>
      s.compactMode
        ? { activeDockPanelId: id, compactDockOpen: true, compactSidebarOpen: false }
        : { activeDockPanelId: id, dockVisible: true },
    );
  },
  toggleTreeDir(path) {
    set((s) => ({
      treeCollapsedDirs: s.treeCollapsedDirs.includes(path)
        ? s.treeCollapsedDirs.filter((p) => p !== path)
        : [...s.treeCollapsedDirs, path],
    }));
  },
  setTreeCollapsedDirs(dirs) {
    set(() => ({ treeCollapsedDirs: dirs }));
  },
  setTreeShowAllFiles(show) {
    set(() => ({ treeShowAllFiles: show }));
  },
  setTreeShowExtensions(show) {
    set(() => ({ treeShowExtensions: show }));
  },
  setGuideCompleted(completed) {
    set(() => ({ guideCompleted: completed }));
  },
  setTourOpen(open) {
    set(() => ({ tourOpen: open }));
  },
  completeTour() {
    set(() => ({ tourOpen: false, guideCompleted: true }));
  },
  setSearchOpen(open) {
    set(() => ({ searchOpen: open }));
  },
  showFulltextSearch() {
    set(() => ({ searchOpen: true, searchRoute: { kind: 'fulltext' } }));
  },
  showTagSearch(tag, paths) {
    set(() => ({ searchOpen: true, searchRoute: { kind: 'tag', tag, paths } }));
  },
  setJumpResults(results) {
    set(() => ({ jumpResults: results }));
  },
}));
