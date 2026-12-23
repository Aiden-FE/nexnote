import { PanelRightClose } from 'lucide-react';
import { useRegistryItems, dockPanelRegistry } from '../registries';
import { useUiStore } from '../stores/ui-store';
import { Resizer } from './Resizer';
import { useI18n } from '../lib/i18n';

/**
 * 右侧 dock：面板插槽（注册表驱动）+ 可折叠 + 宽度可调。
 * DEV-012（AI 对话）通过注册 dock 面板接入，本组件不改。
 */
export function DockHost() {
  const t = useI18n();
  const panels = useRegistryItems(dockPanelRegistry);
  /** `titleIsKey` 时经消息目录成文，否则为已定稿文案（插件贡献）。 */
  const panelTitle = (title: string, isKey: boolean | undefined): string =>
    isKey ? t(title) : title;
  const {
    dockVisible,
    dockWidth,
    activeDockPanelId,
    setDockWidth,
    toggleDock,
    setActiveDockPanel,
  } = useUiStore();

  if (!dockVisible) return null;

  const active = panels.find((p) => p.id === activeDockPanelId) ?? panels[0];
  const ActiveContent = active?.render;
  const ActiveIcon = active?.icon;

  return (
    <>
      <Resizer
        orientation="vertical"
        testId="dock-resizer"
        onDrag={(movementX) => setDockWidth(useUiStore.getState().dockWidth - movementX)}
        onDoubleClick={() => toggleDock()}
      />
      <aside
        data-testid="right-dock"
        data-tour="ai-dock"
        style={{ width: dockWidth }}
        className="flex h-full shrink-0 flex-col border-l bg-card text-card-foreground"
      >
        <div className="flex min-h-9 shrink-0 items-center gap-1.5 border-b px-2 text-xs">
          {ActiveIcon && <ActiveIcon className="size-3.5 shrink-0 text-muted-foreground" />}
          {active &&
            (panels.length > 1 ? (
              <select
                value={active.id}
                aria-label={t('dock.switchPanel')}
                onChange={(event) => setActiveDockPanel(event.currentTarget.value)}
                className="min-w-0 flex-1 truncate rounded bg-card p-1"
              >
                {panels.map((panel) => (
                  <option value={panel.id} key={panel.id}>
                    {panelTitle(panel.title, panel.titleIsKey)}
                  </option>
                ))}
              </select>
            ) : (
              <span className="truncate font-medium">
                {panelTitle(active.title, active.titleIsKey)}
              </span>
            ))}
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
            className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <PanelRightClose className="size-4" />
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
