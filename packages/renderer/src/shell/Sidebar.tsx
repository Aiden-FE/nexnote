import { Command, PanelLeftClose } from 'lucide-react';
import { useRegistryItems, sidebarPanelRegistry } from '../registries';
import { useUiStore } from '../stores/ui-store';
import { usePaletteStore } from '../stores/palette-store';
import { useI18n } from '../lib/i18n';
import { Resizer } from './Resizer';
import { cn } from '../lib/utils';

/**
 * 05 · Relay Sidebar：深色导航 rail 始终可见，右侧是当前上下文面板。
 * 面板仍由 sidebarPanelRegistry 驱动（页面 / 标签 / 反链 / 图谱 / 插件视图），
 * 保留拖动、双击折叠与键盘调宽。
 */
export function Sidebar() {
  const t = useI18n();
  const panels = useRegistryItems(sidebarPanelRegistry);
  const {
    sidebarWidth,
    sidebarCollapsed,
    compactMode,
    compactSidebarOpen,
    setCompactSidebarOpen,
    activeSidebarPanelId,
    setSidebarWidth,
    setSidebarCollapsed,
    setActiveSidebarPanel,
  } = useUiStore();
  const setPaletteOpen = usePaletteStore((s) => s.setOpen);
  const active = panels.find((p) => p.id === activeSidebarPanelId) ?? panels[0];
  const activeId = active?.id ?? null;
  const ActiveContent = active?.render;
  const ActiveIcon = active?.icon;
  const panelTitle = (title: string, isKey: boolean | undefined): string =>
    isKey ? t(title) : title;

  const adjustWidth = (direction: 1 | -1, coarse: boolean): void => {
    setSidebarWidth(useUiStore.getState().sidebarWidth + direction * (coarse ? 32 : 8));
  };

  const panelShown = compactMode ? compactSidebarOpen : !sidebarCollapsed;
  const totalWidth = compactMode || sidebarCollapsed ? 58 : 58 + sidebarWidth;

  return (
    <>
      <aside
        data-testid="app-sidebar"
        data-collapsed={panelShown ? 'false' : 'true'}
        data-compact={compactMode ? 'true' : 'false'}
        style={{ width: totalWidth }}
        className="nx-sidebar-shell"
      >
        <nav className="nx-rail" aria-label={t('shell.rail.label')}>
          <div className="nx-rail-group">
            {panels.map((panel) => {
              const title = panelTitle(panel.title, panel.titleIsKey);
              const Icon = panel.icon;
              const selected = activeId === panel.id;
              return (
                <button
                  key={panel.id}
                  type="button"
                  data-testid={`sidebar-panel-${panel.id}`}
                  title={title}
                  aria-label={title}
                  aria-pressed={selected}
                  className={cn('nx-rail-button', selected && 'is-active')}
                  onClick={() => {
                    if (compactMode) {
                      if (selected && compactSidebarOpen) setCompactSidebarOpen(false);
                      else setActiveSidebarPanel(panel.id);
                    } else if (selected && !sidebarCollapsed) setSidebarCollapsed(true);
                    else setActiveSidebarPanel(panel.id);
                  }}
                >
                  <Icon className="size-[18px] shrink-0" aria-hidden="true" />
                  <span className="nx-rail-label">{title}</span>
                  {panel.renderBadge ? (
                    <span className="nx-rail-badge" aria-hidden="true">
                      <panel.renderBadge />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <div className="nx-rail-spacer" />
          <button
            type="button"
            className="nx-rail-button"
            title={t('command.app.palette')}
            aria-label={t('command.app.palette')}
            onClick={() => setPaletteOpen(true)}
          >
            <Command className="size-[18px] shrink-0" aria-hidden="true" />
            <span className="nx-rail-label">{t('shell.rail.commands')}</span>
          </button>
        </nav>

        {panelShown && (
          <section
            className="nx-context-panel"
            style={{ width: sidebarWidth }}
            aria-label={t('shell.context.landmark')}
          >
            <header className="nx-context-head">
              {ActiveIcon && (
                <ActiveIcon
                  className="size-3.5 shrink-0 text-[var(--nx-muted)]"
                  aria-hidden="true"
                />
              )}
              <span className="min-w-0 flex-1 truncate text-xs font-medium">
                {active ? panelTitle(active.title, active.titleIsKey) : t('sidebar.noPanel')}
              </span>
              <button
                type="button"
                title={t('sidebar.collapse')}
                aria-label={t('sidebar.collapse')}
                onClick={() => {
                  if (compactMode) setCompactSidebarOpen(false);
                  else setSidebarCollapsed(true);
                }}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <PanelLeftClose className="size-4" aria-hidden="true" />
              </button>
            </header>
            <div
              className="min-h-0 flex-1 overflow-auto p-2.5 text-sm"
              data-testid="sidebar-panel-content"
            >
              {ActiveContent ? (
                <ActiveContent />
              ) : (
                <p className="text-muted-foreground">{t('sidebar.noPanel')}</p>
              )}
            </div>
          </section>
        )}
      </aside>
      {panelShown && !compactMode && (
        <Resizer
          orientation="vertical"
          testId="sidebar-resizer"
          onDrag={(movementX) => setSidebarWidth(useUiStore.getState().sidebarWidth + movementX)}
          onKeyAdjust={adjustWidth}
          onDoubleClick={() => setSidebarCollapsed(true)}
        />
      )}
    </>
  );
}
