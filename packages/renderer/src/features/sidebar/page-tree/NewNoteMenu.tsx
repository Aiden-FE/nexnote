import { useEffect, useRef, useState } from 'react';
import { FilePenLine, FileSpreadsheet, FileText, FolderPlus, GitBranch, Plus } from 'lucide-react';
import { useI18n } from '../../../lib/i18n';
import { cn } from '../../../lib/utils';

/** 主按钮和悬停菜单首项都新建默认块文档；其余格式与目录从同一菜单进入。 */
export type NewNoteKind =
  | { kind: 'note'; format: 'native-block' | 'markdown' }
  | { kind: 'binary'; binary: 'xlsx' | 'xmind' }
  | { kind: 'folder' };

interface NewNoteMenuProps {
  /** 按所选格式新建（Markdown / native-block / 空白 xlsx/xmind）或新建目录。 */
  onPick(item: NewNoteKind): void;
}

/**
 * 05 · Relay 新建入口：
 * - 筛选框后只有一个 + 图标；点击按菜单首项直接新建默认块文档；
 * - 指针悬停（或键盘聚焦）立即展开完整新建菜单，首项可见地列出默认块文档；
 * - 键盘 ArrowDown/Up 打开并聚焦首项，方向键移动，Enter 选择，Esc 关闭并回到 +
 *   Tab/Shift+Tab 可自然进入 / 离开菜单。
 */
export function NewNoteMenu({ onPick }: NewNoteMenuProps) {
  const t = useI18n();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const openSource = useRef<'hover' | 'focus' | 'keyboard'>('hover');

  const close = (refocus: boolean): void => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  const openMenu = (source: 'hover' | 'focus' | 'keyboard'): void => {
    openSource.current = source;
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    if (openSource.current === 'keyboard') itemRefs.current[0]?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onResize = (): void => setOpen(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const focusItem = (index: number): void => {
    const n = ITEMS.length;
    itemRefs.current[((index % n) + n) % n]?.focus();
  };

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const current = itemRefs.current.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusItem(current + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusItem(current - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusItem(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusItem(ITEMS.length - 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div
      ref={wrapRef}
      className="relative flex shrink-0 items-center"
      onMouseEnter={() => openMenu('hover')}
      onMouseLeave={() => {
        if (openSource.current === 'hover') setOpen(false);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        data-testid="tree-new-note"
        title={t('sidebar.newMenu.hoverHint')}
        aria-label={t('sidebar.newMenu.newBlockShort')}
        aria-haspopup="menu"
        aria-expanded={open}
        onFocus={() => {
          if (!open) openMenu('focus');
        }}
        onClick={() => {
          setOpen(false);
          onPick({ kind: 'note', format: 'native-block' });
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            openMenu('keyboard');
            requestAnimationFrame(() => itemRefs.current[0]?.focus());
          }
        }}
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-accent hover:text-foreground focus-visible:border-primary focus-visible:bg-primary/10 focus-visible:text-primary',
          open && 'border-border bg-accent text-foreground',
        )}
      >
        <Plus className="size-3.5" aria-hidden="true" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={t('sidebar.newMenu.menuLabel')}
          data-testid="new-note-menu"
          onKeyDown={onMenuKeyDown}
          className="absolute right-0 top-full z-50 w-60 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {ITEMS.map((item, i) => {
            const label = t(item.labelKey);
            const description = t(item.descriptionKey);
            const Icon = item.icon;
            return (
              <button
                key={item.testId}
                ref={(el) => {
                  itemRefs.current[i] = el;
                }}
                type="button"
                role="menuitem"
                data-testid={item.testId}
                title={`${label} — ${description}`}
                onClick={() => {
                  onPick(item.value);
                  close(true);
                }}
                className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent"
              >
                <Icon className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs">{label}</span>
                  <span className="mt-0.5 block text-[10px] leading-4 text-muted-foreground">
                    {description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface MenuItem {
  icon: typeof FileText;
  labelKey: string;
  descriptionKey: string;
  testId: string;
  value: NewNoteKind;
}

const ITEMS: MenuItem[] = [
  {
    icon: FilePenLine,
    labelKey: 'sidebar.newMenu.newBlock',
    descriptionKey: 'sidebar.newMenu.newBlock.description',
    testId: 'new-note-block',
    value: { kind: 'note', format: 'native-block' },
  },
  {
    icon: FileText,
    labelKey: 'sidebar.newMenu.newMarkdown',
    descriptionKey: 'sidebar.newMenu.newMarkdown.description',
    testId: 'new-note-markdown',
    value: { kind: 'note', format: 'markdown' },
  },
  {
    icon: FileSpreadsheet,
    labelKey: 'sidebar.newMenu.newXlsx',
    descriptionKey: 'sidebar.newMenu.newXlsx.description',
    testId: 'new-note-xlsx',
    value: { kind: 'binary', binary: 'xlsx' },
  },
  {
    icon: GitBranch,
    labelKey: 'sidebar.newMenu.newXmind',
    descriptionKey: 'sidebar.newMenu.newXmind.description',
    testId: 'new-note-xmind',
    value: { kind: 'binary', binary: 'xmind' },
  },
  {
    icon: FolderPlus,
    labelKey: 'sidebar.pageTree.newFolder',
    descriptionKey: 'sidebar.newMenu.newFolder.description',
    testId: 'new-note-folder',
    value: { kind: 'folder' },
  },
];
