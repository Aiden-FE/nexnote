import { useEffect, useState } from 'react';
import { Menu, Sparkles } from 'lucide-react';
import { useUiStore } from '../stores/ui-store';
import { toggleAiChat, useAiChatShortcutLabel } from '../features/ai/chat/ai-dock-command';
import { ToolbarTooltip } from '../editor/toolbar/Tooltip';
import { invoke } from '../lib/ipc';
import { TabStrip } from '../tabs/TabStrip';
import { useTabStore, isBinaryKind, type TabDescriptor } from '../stores/tab-store';
import { WelcomePage } from '../pages/WelcomePage';
import { PlaceholderPage } from '../pages/PlaceholderPage';
import { SettingsPage } from '../pages/SettingsPage';
import { BinaryTabView } from '../pages/BinaryTabView';
import { EditorView } from '../editor/EditorView';
import { SourceModeView } from '../editor/source/SourceModeView';
import { GlobalGraphView } from '../features/graph/GlobalGraphView';
import { useI18n } from '../lib/i18n';

/** 页面 tab：持久格式决定编辑器；Markdown 永远不挂载 TipTap。 */
function PageEditorHost({ tab }: { tab: TabDescriptor }) {
  useEffect(() => {
    if (tab.format === 'native-block' && tab.editorMode === 'source') {
      useTabStore.getState().toggleSourceMode(tab.id, false);
    }
  }, [tab.format, tab.editorMode, tab.id]);
  if (tab.format === 'markdown') return <SourceModeView key={tab.id} tab={tab} />;
  return <EditorView key={tab.id} tab={tab} />;
}

function TabContent({ tab }: { tab: TabDescriptor }) {
  switch (tab.kind) {
    case 'welcome':
      return <WelcomePage />;
    case 'graph':
      return <GlobalGraphView />;
    case 'settings':
      return <SettingsPage />;
    case 'page':
      return <PageEditorHost key={tab.id} tab={tab} />;
    case 'xlsx':
    case 'mindmap':
      return <BinaryTabView key={tab.id} tab={tab} />;
    default:
      return <PlaceholderPage title={tab.title} />;
  }
}

function WorkspaceTabBar() {
  const t = useI18n();
  const [isWindows] = useState(() => navigator.platform.startsWith('Win'));
  const dockVisible = useUiStore((s) => s.dockVisible);
  const key = useAiChatShortcutLabel();
  const label = t('command.ai.toggleChat');
  const tooltip = key ? label + ' · ' + key : label;
  return (
    <div className="flex min-w-0 shrink-0 items-stretch">
      {isWindows && (
        <div className="flex shrink-0 items-center border-b px-1">
          <ToolbarTooltip text={t('app.menu.file')}>
            <button
              type="button"
              data-testid="app-file-menu"
              aria-label={t('app.menu.file')}
              aria-haspopup="menu"
              className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                void invoke('app:showFileMenu', { x: rect.left, y: rect.bottom }).catch(
                  () => undefined,
                );
              }}
            >
              <Menu className="size-4" />
            </button>
          </ToolbarTooltip>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <TabStrip />
      </div>
      {!dockVisible && (
        <div className="flex shrink-0 items-center border-b px-1">
          <ToolbarTooltip text={tooltip}>
            <button
              type="button"
              data-testid="open-ai-dock"
              aria-label={label}
              onClick={toggleAiChat}
              className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Sparkles className="size-4" />
            </button>
          </ToolbarTooltip>
        </div>
      )}
    </div>
  );
}

/** 主内容区只有一个 tab 栈。源码模式的双列布局在页面 tab 内部实现。 */
export function SplitView() {
  const t = useI18n();
  const tabs = useTabStore((state) => state.tabs);
  const activeTabId = useTabStore((state) => state.activeTabId);
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
  // DEV-074：所有 binary tab 都保持稳定位置；只切换 wrapper 的可见性，避免 React 在 active/hidden
  // 两个父树之间搬组件而导致 WebContentsView 反复 close/open。宿主激活只由当前 active tab 驱动。
  const openBinaryTabs = tabs.filter((tab) => isBinaryKind(tab.kind));
  useEffect(() => {
    if (activeTab && isBinaryKind(activeTab.kind) && activeTab.pagePath) {
      void invoke('binary:host:setActive', {
        kind: activeTab.kind,
        path: activeTab.pagePath,
      }).catch(() => undefined);
    } else {
      void invoke('binary:host:setActive', null).catch(() => undefined);
    }
  }, [activeTab]);

  return (
    <section
      data-testid="workspace-tabs"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      <WorkspaceTabBar />
      <div className="min-h-0 flex-1 overflow-auto">
        {activeTab && !isBinaryKind(activeTab.kind) ? (
          <TabContent tab={activeTab} />
        ) : !activeTab ? (
          <div
            data-testid="workspace-empty"
            className="flex h-full items-center justify-center text-sm text-muted-foreground"
          >
            {t('workspace.empty.noPage')}
          </div>
        ) : null}
        {openBinaryTabs.map((tab) => (
          <div
            key={tab.id}
            data-testid={`binary-host-container-${tab.kind}`}
            className={tab.id === activeTab?.id ? 'h-full min-h-0' : 'hidden'}
          >
            <BinaryTabView tab={tab} />
          </div>
        ))}
      </div>
    </section>
  );
}
