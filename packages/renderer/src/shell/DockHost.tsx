import { useCallback } from 'react';
import { PanelRightClose } from 'lucide-react';
import { useRegistryItems, dockPanelRegistry } from '../registries';
import { useUiStore } from '../stores/ui-store';
import { Resizer } from './Resizer';
import { useI18n } from '../lib/i18n';
import { cn } from '../lib/utils';

const DOCK_ORDER = ['ai-chat', 'git-timeline', 'document-properties'];

/**
 * 05 · Relay Context Deck：右侧辅助面板切换为显式页签（AI / 版本 / 属性），
 * 仍完全由 dockPanelRegistry 驱动，可关闭、可拖动 / 键盘调宽。
 */
export function DockHost() {
  const t = useI18n();
  const panels = useRegistryItems(dockPanelRegistry);
  const ordered = [...panels].sort((a, b) => {
    const ai = DOCK_ORDER.indexOf(a.id);
    const bi = DOCK_ORDER.indexOf(b.id);
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });
  const panelTitle = (title: string, isKey: boolean | undefined): string =>
    isKey ? t(title) : title;
  const {
    dockVisible: savedDockVisible,
    compactMode,
    compactDockOpen,
    dockWidth,
    activeDockPanelId,
    setDockWidth,
    toggleDock,
    setActiveDockPanel,
  } = useUiStore();
  const dockVisible = compactMode ? compactDockOpen : savedDockVisible;

  const adjustWidth = useCallback(
    (direction: 1 | -1, coarse: boolean): void => {
      setDockWidth(useUiStore.getState().dockWidth + direction * (coarse ? 32 : 8));
    },
    [setDockWidth],
  );

  if (!dockVisible) return null;

  const active = ordered.find((p) => p.id === activeDockPanelId) ?? ordered[0];
  const ActiveContent = active?.render;

  return (
    <>
      <Resizer
        orientation="vertical"
        testId="dock-resizer"
        onDrag={(movementX) => setDockWidth(useUiStore.getState().dockWidth - movementX)}
        onKeyAdjust={adjustWidth}
        onDoubleClick={() => toggleDock()}
      />
      <aside
        data-testid="right-dock"
        data-tour="ai-dock"
        style={{ width: dockWidth }}
        className="nx-dock flex h-full min-h-0 shrink-0 flex-col bg-card text-card-foreground"
      >
        <div className="nx-dock-head">
          <div
            role="tablist"
            aria-label={t('shell.dock.tabsLabel')}
            className="flex min-w-0 items-center gap-0.5"
          >
            {ordered.map((panel) => {
              const selected = active?.id === panel.id;
              const title = panelTitle(panel.title, panel.titleIsKey);
              return (
                <button
                  key={panel.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  data-testid={`dock-tab-${panel.id}`}
                  title={title}
                  onClick={() => setActiveDockPanel(panel.id)}
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
                    event.preventDefault();
                    const current = ordered.findIndex((candidate) => candidate.id === panel.id);
                    const delta = event.key === 'ArrowRight' ? 1 : -1;
                    const target = ordered[(current + delta + ordered.length) % ordered.length];
                    if (!target) return;
                    setActiveDockPanel(target.id);
                    requestAnimationFrame(() =>
                      document
                        .querySelector<HTMLElement>(`[data-testid="dock-tab-${target.id}"]`)
                        ?.focus(),
                    );
                  }}
                  className={cn('nx-dock-tab', selected && 'is-active')}
                >
                  {title}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            title={t('dock.collapse')}
            aria-label={t('dock.collapse')}
            onClick={() => {
              toggleDock();
              requestAnimationFrame(() =>
                document.querySelector<HTMLElement>('[data-testid="open-ai-dock"]')?.focus(),
              );
            }}
            className="ml-auto flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <PanelRightClose className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div
          data-testid={`dock-panel-${active?.id ?? 'empty'}`}
          className="min-h-0 flex-1 overflow-auto p-3 text-sm"
        >
          {ActiveContent ? (
            <ActiveContent />
          ) : (
            <p className="text-muted-foreground">{t('dock.noPanel')}</p>
          )}
        </div>
      </aside>
    </>
  );
}
