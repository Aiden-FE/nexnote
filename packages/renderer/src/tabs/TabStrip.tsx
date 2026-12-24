import { useRef, useState } from 'react';
import type { TabContextMenuAction } from '@nexnote/shared';
import {
  FileSpreadsheet,
  FileText,
  GitBranch,
  Home,
  Network,
  Plus,
  Settings,
  X,
} from 'lucide-react';
import { useTabStore, type TabKind } from '../stores/tab-store';
import { ContextMenu, type ContextMenuItem } from '../components/ContextMenu';
import { invoke } from '../lib/ipc';
import { useVault } from '../shell/vault-context';
import { useI18n } from '../lib/i18n';
import { cn } from '../lib/utils';

const kindIcon: Record<TabKind, typeof Home> = {
  welcome: Home,
  page: FileText,
  xlsx: FileSpreadsheet,
  mindmap: GitBranch,
  graph: Network,
  settings: Settings,
};

/** 拖拽悬停插入反馈：目标 tab 与前/后侧。 */
interface DropHint {
  tabId: string;
  side: 'before' | 'after';
}

/** 单 tab 栈的标签栏：打开/关闭/激活/中键关闭/新建 + 右键菜单（DEV-003）+ 拖拽排序（DEV-022）。 */
export function TabStrip() {
  const t = useI18n();
  const tabs = useTabStore((s) => s.tabs);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const binaryTabCloseError = useTabStore((s) => s.binaryTabCloseError);
  const docxNotice = useTabStore((s) => s.docxNotice);
  const vault = useVault();
  const { setActiveTab, closeTab, openTab, reorderTab } = useTabStore.getState();
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);
  // HTML5 拖拽源（同一 tab 栈内重排）。dataTransfer 仅作协议 setData，真相在本组件 state。
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<DropHint | null>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const clearDragState = (): void => {
    setDraggingTabId(null);
    setDropHint(null);
  };

  const onTabDragStart = (e: React.DragEvent, tabId: string): void => {
    // 真实 Chromium 提供 dataTransfer；测试环境（happy-dom）可能缺失，state 才是唯一真相。
    e.dataTransfer?.setData('text/plain', tabId);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    setDraggingTabId(tabId);
  };

  const onTabDragOver = (e: React.DragEvent, tabId: string): void => {
    // 仅响应本栈页签拖拽源；外部拖入（文件/树节点）不重排。
    if (!draggingTabId || draggingTabId === tabId) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const rect = e.currentTarget.getBoundingClientRect();
    const side: DropHint['side'] = e.clientX - rect.left < rect.width / 2 ? 'before' : 'after';
    setDropHint((prev) => (prev?.tabId === tabId && prev.side === side ? prev : { tabId, side }));
  };

  const onTabDrop = (e: React.DragEvent, tabId: string): void => {
    if (!draggingTabId || draggingTabId === tabId) {
      clearDragState();
      return;
    }
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const side: DropHint['side'] = e.clientX - rect.left < rect.width / 2 ? 'before' : 'after';
    const targetIndex = tabs.findIndex((t) => t.id === tabId);
    if (targetIndex >= 0) {
      reorderTab(draggingTabId, side === 'before' ? targetIndex : targetIndex + 1);
    }
    clearDragState();
  };

  /** 溢出滚动下拖到边缘自动滚动（验收：视野外目标位置可达）。 */
  const onStripDragOver = (e: React.DragEvent): void => {
    if (!draggingTabId) return;
    e.preventDefault();
    const strip = stripRef.current;
    if (!strip) return;
    const rect = strip.getBoundingClientRect();
    const edge = 32;
    if (e.clientX - rect.left < edge) strip.scrollLeft -= 12;
    else if (rect.right - e.clientX < edge) strip.scrollLeft += 12;
  };

  const openTabMenu = (e: React.MouseEvent, tabId: string): void => {
    e.preventDefault();
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const store = useTabStore.getState();
    const idx = tabs.findIndex((t) => t.id === tabId);
    const pagePath = tab.pagePath ?? null;
    const absPath = pagePath && vault ? `${vault.root}/${pagePath}` : null;
    const canCloseOthers = tabs.length > 1;
    const canCloseRight = idx < tabs.length - 1;
    const actions: Record<TabContextMenuAction, () => void> = {
      close: () => store.closeTab(tabId),
      closeOthers: () => store.closeOtherTabs(tabId),
      closeRight: () => store.closeTabsToRight(tabId),
      reveal: () => {
        if (pagePath) void invoke('fs:revealInFinder', { path: pagePath }).catch(() => undefined);
      },
      copyPath: () => {
        if (absPath) void navigator.clipboard.writeText(absPath).catch(() => undefined);
      },
    };

    const active = tabs.find((candidate) => candidate.id === activeTabId);
    if (active?.kind === 'xlsx' || active?.kind === 'mindmap') {
      // The native menu can overlap the WebContentsView without taking it out of the window.
      setMenu(null);
      void invoke('app:showTabContextMenu', {
        x: e.clientX,
        y: e.clientY,
        hasDocument: !!pagePath,
        canCloseOthers,
        canCloseRight,
      })
        .then((action) => {
          if (action && useTabStore.getState().tabs.some((candidate) => candidate.id === tabId)) {
            actions[action]();
          }
        })
        .catch(() => undefined);
      return;
    }

    const items: ContextMenuItem[] = [
      { label: t('tabs.close'), hint: '⌘W', onSelect: actions.close },
      { label: t('tabs.closeOthers'), disabled: !canCloseOthers, onSelect: actions.closeOthers },
      { label: t('tabs.closeRight'), disabled: !canCloseRight, onSelect: actions.closeRight },
    ];
    if (pagePath) {
      items.push(
        { kind: 'separator' },
        {
          label: t('tabs.reveal'),
          onSelect: actions.reveal,
        },
        {
          label: t('tabs.copyPath'),
          hint: t('tabs.absolutePath'),
          onSelect: actions.copyPath,
        },
      );
    }
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  return (
    <div
      ref={stripRef}
      data-testid="tabstrip"
      role="tablist"
      aria-label={t('tabs.tablistLabel')}
      onDragOver={onStripDragOver}
      onDrop={(e) => {
        if (draggingTabId) {
          e.preventDefault();
          clearDragState();
        }
      }}
      onDragEnd={clearDragState}
      className="flex h-[38px] shrink-0 items-center gap-1 overflow-x-auto border-b bg-[var(--nx-bg)] px-2"
    >
      {tabs.map((tab) => {
        const Icon = kindIcon[tab.kind] ?? FileText;
        const isActive = activeTabId === tab.id;
        // settings 标题是应用 chrome；tab.title 仅是持久化数据，语言切换后由 kind 重算。
        const displayTitle = tab.kind === 'settings' ? t('tabs.settings') : tab.title;
        const hintForTab = dropHint?.tabId === tab.id ? dropHint : null;
        return (
          <div
            key={tab.id}
            data-testid="tab"
            data-active={isActive}
            data-page-path={tab.pagePath ?? undefined}
            data-tab-identity={tab.pagePath ?? `kind:${tab.kind}`}
            data-editor-mode={tab.editorMode ?? 'block'}
            data-drop-indicator={hintForTab?.side ?? undefined}
            data-dragging={draggingTabId === tab.id || undefined}
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            draggable
            onDragStart={(e) => onTabDragStart(e, tab.id)}
            onDragOver={(e) => onTabDragOver(e, tab.id)}
            onDragLeave={() => setDropHint((prev) => (prev?.tabId === tab.id ? null : prev))}
            onDrop={(e) => onTabDrop(e, tab.id)}
            onClick={() => setActiveTab(tab.id)}
            onContextMenu={(e) => openTabMenu(e, tab.id)}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                closeTab(tab.id);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setActiveTab(tab.id);
                return;
              }
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
              e.preventDefault();
              const index = tabs.findIndex((candidate) => candidate.id === tab.id);
              const next =
                e.key === 'Home'
                  ? tabs[0]
                  : e.key === 'End'
                    ? tabs[tabs.length - 1]
                    : tabs[(index + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
              if (!next) return;
              setActiveTab(next.id);
              requestAnimationFrame(() =>
                document
                  .querySelector<HTMLElement>(
                    `[data-tab-identity="${CSS.escape(next.pagePath ?? `kind:${next.kind}`)}"]`,
                  )
                  ?.focus(),
              );
            }}
            className={cn(
              'group flex h-7 min-w-0 max-w-[200px] shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-[11.5px] transition-colors',
              isActive
                ? 'border-border bg-card font-medium text-foreground shadow-[0_1px_2px_rgb(24_38_73_/_9%)]'
                : 'border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground',
              hintForTab?.side === 'before' && 'border-l-2 border-l-primary',
              hintForTab?.side === 'after' && 'border-r-2 border-r-primary',
            )}
            title={displayTitle}
          >
            <Icon className="size-3.5 shrink-0" />
            <span data-testid="tab-title" className="truncate" title={displayTitle}>
              {displayTitle}
            </span>
            <button
              type="button"
              aria-label={t('tabs.closeWithTitle', { title: displayTitle })}
              draggable={false}
              onClick={(e) => {
                e.stopPropagation();
                closeTab(tab.id);
              }}
              className="ml-0.5 rounded p-0.5 text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground focus:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"
            >
              <X className="size-3" />
            </button>
          </div>
        );
      })}

      {binaryTabCloseError && (
        <div
          role="alert"
          className="flex shrink-0 items-center gap-1 px-2 text-xs text-destructive"
        >
          <span>{binaryTabCloseError}</span>
          <button
            type="button"
            aria-label={t('tabs.closeSaveError')}
            className="rounded px-1 hover:bg-accent"
            onClick={() => useTabStore.getState().setBinaryTabCloseError(null)}
          >
            ×
          </button>
        </div>
      )}

      {docxNotice && (
        <div role="status" className="flex shrink-0 items-center gap-1 px-2 text-xs text-amber-700">
          <span>{docxNotice}</span>
          <button
            type="button"
            aria-label={t('tabs.closeNotice')}
            className="rounded px-1 hover:bg-accent"
            onClick={() => useTabStore.getState().setDocxNotice(null)}
          >
            ×
          </button>
        </div>
      )}

      <button
        type="button"
        data-testid="new-tab"
        aria-label={t('tabs.newTab')}
        title={t('tabs.newTab')}
        draggable={false}
        onClick={() => openTab({ kind: 'page', title: t('tabs.untitledPage') })}
        className="my-auto ml-0.5 flex size-[27px] shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <Plus className="size-3.5" />
      </button>

      <ContextMenu
        open={menu !== null}
        x={menu?.x ?? 0}
        y={menu?.y ?? 0}
        items={menu?.items ?? []}
        onClose={() => setMenu(null)}
        testId="tab-context-menu"
      />
    </div>
  );
}
