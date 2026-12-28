import { useEffect, useRef } from 'react';
import { PanelLeftClose } from 'lucide-react';
import { useRegistryItems, sidebarPanelRegistry } from '../registries';
import { useUiStore } from '../stores/ui-store';
import { useI18n } from '../lib/i18n';
import { Resizer } from './Resizer';
import { cn } from '../lib/utils';

/**
 * 05 · A1 平签 Sidebar：单一结构侧栏，顶部页签直接切换当前结构视图。
 * 页签条与文档 Tab 栏同为 40px；面板仍完全由 sidebarPanelRegistry 驱动
 * （页面 / 标签 / 反链 / 图谱 / 插件视图），保留拖动、折叠与键盘调宽。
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
  const active = panels.find((p) => p.id === activeSidebarPanelId) ?? panels[0];
  const activeId = active?.id ?? null;
  const ActiveContent = active?.render;
  const panelTitle = (title: string, isKey: boolean | undefined): string =>
    isKey ? t(title) : title;
  const focusTabAfterRender = useRef(false);

  useEffect(() => {
    if (!focusTabAfterRender.current) return;
    focusTabAfterRender.current = false;
    document
      .querySelector<HTMLElement>('[data-testid="app-sidebar"] [role="tab"][aria-selected="true"]')
      ?.focus();
  }, [activeId]);

  const adjustWidth = (direction: 1 | -1, coarse: boolean): void => {
    setSidebarWidth(useUiStore.getState().sidebarWidth + direction * (coarse ? 32 : 8));
  };

  const panelShown = compactMode ? compactSidebarOpen : !sidebarCollapsed;
  if (!panelShown) return null;

  return (
    <>
      <aside
        data-testid="app-sidebar"
        data-compact={compactMode ? 'true' : 'false'}
        style={{ width: sidebarWidth }}
        className="nx-sidebar-shell"
      >
        <header className="nx-paper-tabs-head nx-sidebar-head">
          <div className="nx-sidebar-tabs" role="tablist" aria-label={t('shell.sidebar.tabsLabel')}>
            {panels.map((panel) => {
              const title = panelTitle(panel.title, panel.titleIsKey);
              const selected = activeId === panel.id;
              return (
                <button
                  key={panel.id}
                  type="button"
                  role="tab"
                  data-testid={`sidebar-panel-${panel.id}`}
                  title={title}
                  aria-label={title}
                  aria-selected={selected}
                  aria-controls="nx-sidebar-panel"
                  tabIndex={selected ? 0 : -1}
                  className={cn('nx-paper-tab nx-sidebar-tab', selected && 'is-active')}
                  onClick={() => setActiveSidebarPanel(panel.id)}
                  onKeyDown={(event) => {
                    if (panels.length === 0) return;
                    const current = panels.findIndex((candidate) => candidate.id === panel.id);
                    let next = current;
                    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                      next = (current + 1) % panels.length;
                    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                      next = (current - 1 + panels.length) % panels.length;
                    } else if (event.key === 'Home') {
                      next = 0;
                    } else if (event.key === 'End') {
                      next = panels.length - 1;
                    } else {
                      return;
                    }
                    event.preventDefault();
                    const target = panels[next];
                    if (!target) return;
                    focusTabAfterRender.current = true;
                    setActiveSidebarPanel(target.id);
                  }}
                >
                  <span className="nx-sidebar-tab-label">{title}</span>
                  {panel.renderBadge ? (
                    <span className="nx-sidebar-tab-badge" aria-hidden="true">
                      <panel.renderBadge />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            data-testid="sidebar-collapse"
            title={t('sidebar.collapse')}
            aria-label={t('sidebar.collapse')}
            className="nx-sidebar-collapse"
            onClick={() => {
              if (compactMode) setCompactSidebarOpen(false);
              else setSidebarCollapsed(true);
            }}
          >
            <PanelLeftClose className="size-4" aria-hidden="true" />
          </button>
        </header>

        <section
          id="nx-sidebar-panel"
          className="nx-context-panel"
          role="tabpanel"
          aria-label={t('shell.context.landmark')}
        >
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
      </aside>
      {!compactMode && (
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
