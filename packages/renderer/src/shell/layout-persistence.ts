import { useEffect } from 'react';
import { invoke } from '../lib/ipc';
import { useUiStore } from '../stores/ui-store';
import { tabIdentity, useTabStore } from '../stores/tab-store';
import type { VaultInfo, VaultLayout } from '@nexnote/shared';
import { defaultVaultLayout } from '@nexnote/shared';

/** vault 打开时恢复 UI 布局，变化后防抖写回；tab 与源码模式均不持久化。 */
export function useVaultLayoutPersistence(vault: VaultInfo | null): void {
  useEffect(() => {
    if (!vault) return;
    let cancelled = false;
    void (async () => {
      let layout: VaultLayout | null = null;
      try {
        layout = await invoke('vault:getLayout');
      } catch {
        /* 读取失败用默认值 */
      }
      if (cancelled) return;
      const merged = { ...defaultVaultLayout(), ...layout };
      const ui = useUiStore.getState();
      // 这份数据是宽屏偏好；不能调用 setDockVisible / setSidebarCollapsed 的 compact 分支，
      // 否则新开窄窗时会因默认 Dock 展开而自动弹出覆盖层。
      ui.restoreVaultLayout({
        sidebarWidth: merged.sidebarWidth,
        sidebarCollapsed: merged.sidebarCollapsed,
        activeSidebarPanelId: merged.activeSidebarPanelId ?? null,
        dockVisible: merged.dockVisible,
        dockWidth: merged.dockWidth,
      });
      ui.setTreeCollapsedDirs(merged.treeCollapsedDirs ?? []);
      ui.setTreeShowAllFiles(merged.treeShowAllFiles ?? false);
      ui.setTreeShowExtensions(merged.treeShowExtensions ?? false);
      // 切库后恢复了新仓库布局，但引导完成态必须从该仓库配置同步，不能让旧的瞬时 UI 值
      // 反向把新仓库的 guideCompleted 写回 false，也不应再次弹上一仓库看过的 Tour。
      ui.setGuideCompleted(merged.guideCompleted);
      // DEV-022：会话内已有 tab 按稳定身份恢复拖拽顺序；tab 本身仍不持久化。
      if (merged.tabOrder?.length) useTabStore.getState().applyTabOrder(merged.tabOrder);
      // 新手引导：vault 就绪且未完成过引导时自动弹出一次（向后兼容缺省 = 未完成）
      ui.setTourOpen(!merged.guideCompleted);
    })();
    return () => {
      cancelled = true;
    };
    // Layout state is per vault root; re-running for other VaultInfo field churn is unnecessary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault?.root]);

  useEffect(() => {
    if (!vault) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const collect = (): VaultLayout => {
      const ui = useUiStore.getState();
      return {
        sidebarWidth: ui.sidebarWidth,
        sidebarCollapsed: ui.sidebarCollapsed,
        activeSidebarPanelId: ui.activeSidebarPanelId,
        dockVisible: ui.dockVisible,
        dockWidth: ui.dockWidth,
        treeCollapsedDirs: ui.treeCollapsedDirs,
        treeShowAllFiles: ui.treeShowAllFiles,
        treeShowExtensions: ui.treeShowExtensions,
        guideCompleted: ui.guideCompleted,
        tabOrder: useTabStore.getState().tabs.map(tabIdentity),
      };
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void invoke('vault:saveLayout', { layout: collect() }).catch(() => undefined);
      }, 600);
    };
    const unsubscribe = useUiStore.subscribe(schedule);
    // DEV-022：页签顺序变化（拖拽重排/开闭）同样防抖写回；仅激活态切换不写盘。
    let lastTabOrder = collect().tabOrder;
    const unsubscribeTabs = useTabStore.subscribe((state) => {
      const next = state.tabs.map(tabIdentity);
      const changed =
        next.length !== lastTabOrder.length || next.some((id, i) => id !== lastTabOrder[i]);
      if (!changed) return;
      lastTabOrder = next;
      schedule();
    });
    return () => {
      unsubscribe();
      unsubscribeTabs();
      if (timer) clearTimeout(timer);
    };
  }, [vault]);
}
