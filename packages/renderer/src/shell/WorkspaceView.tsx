import type { MenuAction, VaultInfo } from '@nexnote/shared';
import { useEffect } from 'react';
import { Sidebar } from './Sidebar';
import { DockHost } from './DockHost';
import { StatusBar } from './StatusBar';
import { SplitView } from '../split/SplitView';
import { TopCommandBar } from './TopCommandBar';
import { useUiStore } from '../stores/ui-store';
import { useVaultLayoutPersistence } from './layout-persistence';
import { bindVaultFsEvents, usePageTreeStore } from '../stores/page-tree-store';
import { useTabStore } from '../stores/tab-store';
import { bindIndexEvents, useIndexStore } from '../stores/index-store';
import { WritingAssistantLayer } from '../features/ai/writing';
import { PluginHost } from '../features/plugins';
import { GuidedTour } from '../tour/GuidedTour';
import { onEvent } from '../lib/ipc';
import {
  createNoteIn,
  createBinaryIn,
  importDocxIn,
  importBinaryIn,
} from '../features/sidebar/page-tree/ops';
import { printActiveDocument } from '../print/collect-print-document';
import { useI18n } from '../lib/i18n';

/** DEV-096：原生菜单动作分发到渲染层 ops。 */
function handleMenuAction(action: MenuAction): void {
  switch (action.type) {
    case 'createNote':
      void createNoteIn('', action.format);
      break;
    case 'createBlankBinary':
      void createBinaryIn(action.kind === 'xmind' ? 'mindmap' : action.kind, '');
      break;
    case 'importDocx':
      void importDocxIn('');
      break;
    case 'importXlsx':
      void importBinaryIn('xlsx', '');
      break;
    case 'importXmind':
      void importBinaryIn('mindmap', '');
      break;
    case 'printDocument':
      void printActiveDocument();
      break;
  }
}

/** 工作区：三面板（侧栏 + 主内容 + 右侧 dock）+ 底部状态栏。 */
export function WorkspaceView({
  vault,
  onCreateVault,
}: {
  vault: VaultInfo;
  /** 从知识库下拉打开添加知识库向导，不关闭当前工作区。 */
  onCreateVault?: () => void;
}) {
  const t = useI18n();
  useVaultLayoutPersistence(vault);
  const compactMode = useUiStore((s) => s.compactMode);
  const overlayOpen = useUiStore(
    (s) => s.compactMode && (s.compactSidebarOpen || s.compactDockOpen),
  );
  const previewOnly = useTabStore((state) => {
    const tab = state.tabs.find((candidate) => candidate.id === state.activeTabId);
    return tab?.format === 'markdown' && (tab.markdownView ?? 'split') === 'preview';
  });

  // DEV-096：监听原生应用菜单动作（macOS 系统菜单栏 → main → renderer）。
  useEffect(() => onEvent('menu:action', handleMenuAction), []);

  // 响应式只改瞬时可见性，不覆盖按知识库持久化的面板宽度 / 折叠偏好。
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    // 默认 Dock 展开后，1280 及以下把导航面板与 Dock 改为按需覆盖，避免正文被三栏挤窄。
    const mq = matchMedia('(max-width: 1280px)');
    const sync = (): void => useUiStore.getState().setCompactMode(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // vault 就绪：拉取页面树 + 绑定 fs:changed / index:statusChanged（幂等，进程内一次）
  useEffect(() => {
    // A vault switch must invalidate all in-flight index/tag responses before loading the new session.
    useIndexStore.getState().reset();
    bindVaultFsEvents();
    bindIndexEvents();
    void usePageTreeStore.getState().load();
    void useIndexStore.getState().loadStatus();
    void useIndexStore.getState().loadTags();
  }, [vault.root]);

  return (
    <div
      data-smoke-ready="workspace"
      data-direction="relay"
      data-compact={compactMode ? 'true' : 'false'}
      className="nx-workspace flex h-full w-full flex-col overflow-hidden"
    >
      <TopCommandBar onCreateVault={onCreateVault} />
      <div className="nx-workspace-body relative flex min-h-0 min-w-0 flex-1">
        <Sidebar />
        <main
          data-testid="main-content"
          data-tour="editor"
          className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
        >
          <SplitView />
        </main>
        {overlayOpen && (
          <button
            type="button"
            className="nx-compact-scrim"
            aria-label={t('shell.compact.dismiss')}
            onClick={() => useUiStore.getState().dismissCompactOverlays()}
          />
        )}
        <DockHost />
      </div>
      <StatusBar />
      {!previewOnly && <WritingAssistantLayer />}
      <PluginHost />
      <GuidedTour />
    </div>
  );
}
