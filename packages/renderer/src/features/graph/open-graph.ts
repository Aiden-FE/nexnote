import { t } from '../../lib/i18n';
import { openWorkspaceTab, useTabStore } from '../../stores/tab-store';

/**
 * 打开知识图谱的完整页签视图：已有图谱 Tab 时只激活它，不重复堆叠；
 * 仅由命令面板的完整图谱命令使用。
 */
export function openGraphView(): void {
  const store = useTabStore.getState();
  const existing = store.tabs.find((tab) => tab.kind === 'graph');
  if (existing) {
    store.setActiveTab(existing.id);
    return;
  }
  openWorkspaceTab('graph', t('graph.title'));
}
