import { PanelLeftClose, PanelLeftOpen, Settings2, LogOut } from 'lucide-react';
import { useRegistryItems, sidebarPanelRegistry } from '../registries';
import { openSettings } from '../lib/open-settings';
import { useUiStore } from '../stores/ui-store';
import { useVault } from './vault-context';
import { useI18n } from '../lib/i18n';
import { invoke } from '../lib/ipc';
import { Resizer } from './Resizer';
import { cn } from '../lib/utils';

/**
 * 左侧栏：面板插槽（注册表驱动）+ 可折叠 + 宽度可调（拖拽/双击折叠）。
 * DEV-003（页面树）/ DEV-004（回链、标签）通过注册新面板接入，本组件不改。
 */
export function Sidebar() {
  const t = useI18n();
  const panels = useRegistryItems(sidebarPanelRegistry);
  /** `titleIsKey` 时经消息目录成文，否则为已定稿文案（插件贡献）。 */
  const panelTitle = (title: string, isKey: boolean | undefined): string =>
    isKey ? t(title) : title;
  const {
    sidebarWidth,
    sidebarCollapsed,
    activeSidebarPanelId,
    setSidebarWidth,
    toggleSidebar,
    setActiveSidebarPanel,
  } = useUiStore();
  const vault = useVault();

  const active = panels.find((p) => p.id === activeSidebarPanelId) ?? panels[0];
  const ActiveContent = active?.render;

  if (sidebarCollapsed) {
    return (
      <aside
        data-testid="app-sidebar"
        data-collapsed="true"
        className="flex h-full w-11 shrink-0 flex-col items-center gap-1 border-r bg-sidebar py-2 text-sidebar-foreground"
      >
        <button
          type="button"
          title={t('sidebar.expand')}
          aria-label={t('sidebar.expand')}
          onClick={() => toggleSidebar()}
          className="rounded p-1.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
        >
          <PanelLeftOpen className="size-4" />
        </button>
        <div className="my-1 h-px w-6 bg-sidebar-border" />
        {panels.map((panel) => {
          const Icon = panel.icon;
          return (
            <button
              key={panel.id}
              type="button"
              title={panelTitle(panel.title, panel.titleIsKey)}
              onClick={() => setActiveSidebarPanel(panel.id)}
              className="flex items-center gap-0.5 rounded p-1.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
            >
              <Icon className="size-4" />
              {panel.renderBadge ? <panel.renderBadge /> : null}
            </button>
          );
        })}
      </aside>
    );
  }

  return (
    <>
      <aside
        data-testid="app-sidebar"
        data-collapsed="false"
        style={{ width: sidebarWidth }}
        className="flex h-full shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground"
      >
        <div className="flex min-h-9 shrink-0 items-center gap-1 border-b border-sidebar-border px-1.5">
          <button
            type="button"
            title={t('sidebar.collapse')}
            aria-label={t('sidebar.collapse')}
            onClick={() => toggleSidebar()}
            className="shrink-0 rounded p-1 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            <PanelLeftClose className="size-4" />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
            {panels.map((panel) => {
              const Icon = panel.icon;
              const isActive = active?.id === panel.id;
              return (
                <button
                  key={panel.id}
                  type="button"
                  title={panelTitle(panel.title, panel.titleIsKey)}
                  aria-label={panelTitle(panel.title, panel.titleIsKey)}
                  aria-pressed={isActive}
                  onClick={() => setActiveSidebarPanel(panel.id)}
                  className={cn(
                    'flex shrink-0 items-center gap-0.5 rounded p-1.5 text-xs',
                    isActive
                      ? 'bg-sidebar-accent text-foreground'
                      : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
                  )}
                >
                  <Icon className="size-3.5" />
                  {panel.renderBadge ? <panel.renderBadge /> : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* 面板内容插槽 */}
        <div className="min-h-0 flex-1 overflow-auto p-2.5 text-sm">
          {ActiveContent ? (
            <ActiveContent />
          ) : (
            <p className="text-muted-foreground">{t('sidebar.noPanel')}</p>
          )}
        </div>

        {/* 底部：设置占位 + 切换 vault */}
        <div className="flex items-center gap-1 border-t border-sidebar-border p-1.5">
          <button
            type="button"
            data-tour="settings"
            onClick={() => openSettings()}
            title={t('sidebar.openSettings')}
            className="flex items-center gap-1.5 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            <Settings2 className="size-3.5" />
            {t('sidebar.settings')}
          </button>
          <button
            type="button"
            onClick={() => void invoke('vault:close').catch(() => undefined)}
            title={vault ? t('sidebar.switchVault') + ' · ' + vault.name : t('sidebar.switchVault')}
            aria-label={
              vault ? t('sidebar.switchVault') + ' · ' + vault.name : t('sidebar.switchVault')
            }
            className="ml-auto flex min-w-0 items-center gap-1.5 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            <LogOut className="size-3.5 shrink-0" />
            <span className="truncate">{vault?.name ?? t('sidebar.switchVault.short')}</span>
          </button>
        </div>
      </aside>
      <Resizer
        orientation="vertical"
        testId="sidebar-resizer"
        onDrag={(movementX) => setSidebarWidth(useUiStore.getState().sidebarWidth + movementX)}
        onDoubleClick={() => toggleSidebar()}
      />
    </>
  );
}
