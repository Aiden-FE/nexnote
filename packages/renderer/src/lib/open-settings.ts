import { create } from 'zustand';
import { useTabStore, openWorkspaceTab } from '../stores/tab-store';

/**
 * 设置页导航状态：openSettings(section) 指定初始分区（跨模块跳转，如 dock → AI 设置）。
 * activeId：null = 首分区；否则为当前分区（用户点击或跳转目标）。
 */
interface SettingsNavStore {
  page?: string;
  activeId: string | null;
  setSection(id: string): void;
}

export const useSettingsNav = create<SettingsNavStore>((set) => ({
  activeId: null,
  setSection: (id) => set({ activeId: id }),
}));

/** 打开设置页（复用已有 tab；可指定初始分区 id）。 */
export function openSettings(sectionId?: string): void {
  const st = useTabStore.getState();
  const current = st.tabs.find((tab) => tab.id === st.activeTabId);
  useSettingsNav.setState({
    activeId: sectionId ?? null,
    page: current?.kind === 'settings' ? useSettingsNav.getState().page : current?.pagePath,
  });
  const tab = st.tabs.find((t) => t.kind === 'settings');
  if (tab) {
    st.setActiveTab(tab.id);
    return;
  }
  openWorkspaceTab('settings', '设置');
}

/**
 * 顶栏齿轮是设置页的开关：当前就在设置 Tab 时再次点击关闭它；
 * 否则复用已有设置 Tab 或新开一个。来自页面内容 / 状态栏的 openSettings 仍只负责导航。
 */
export function toggleSettingsTab(): void {
  const st = useTabStore.getState();
  const active = st.tabs.find((tab) => tab.id === st.activeTabId);
  if (active?.kind === 'settings') {
    st.closeTab(active.id);
    return;
  }
  openSettings();
}
