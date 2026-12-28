import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Folder, FolderGit2, Loader2, Plus } from 'lucide-react';
import type { RecentVaultEntry, VaultInfo } from '@nexnote/shared';
import { invoke } from '../lib/ipc';
import { useI18n } from '../lib/i18n';

interface VaultSwitcherProps {
  vault: VaultInfo | null;
  /** 由应用壳打开添加知识库向导；下拉本身不关闭或切换当前知识库。 */
  onCreateVault?: () => void;
}

/**
 * 顶栏知识库下拉：只展示已有知识库，用户选择具体条目后才经 vault:open 切换。
 * 添加入口只负责导航到知识库向导，不隐式关闭当前知识库。
 */
export function VaultSwitcher({ vault, onCreateVault }: VaultSwitcherProps) {
  const t = useI18n();
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<RecentVaultEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef(0);

  useEffect(
    () => () => {
      requestRef.current += 1;
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside, true);
    return () => document.removeEventListener('pointerdown', handleOutside, true);
  }, [open]);

  useEffect(() => {
    if (!open || loading || switching) return;
    const target =
      menuRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitemradio"][aria-checked="true"]',
      ) ??
      menuRef.current?.querySelector<HTMLButtonElement>(
        'button[role="menuitemradio"]:not(:disabled), button[role="menuitem"]:not(:disabled)',
      );
    target?.focus();
  }, [open, loading, switching, entries]);

  const loadEntries = async (): Promise<void> => {
    const request = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const recent = await invoke('vault:listRecent');
      if (request !== requestRef.current) return;
      const withCurrent =
        vault && !recent.some((entry) => entry.path === vault.root)
          ? [{ path: vault.root, name: vault.name, lastOpenedAt: 0 }, ...recent]
          : recent;
      setEntries(withCurrent);
    } catch (e) {
      if (request !== requestRef.current) return;
      setEntries(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  };

  const toggleMenu = (): void => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setEntries(null);
    void loadEntries();
  };

  const closeMenu = (restoreFocus = false): void => {
    setOpen(false);
    if (restoreFocus) toggleRef.current?.focus();
  };

  const switchTo = async (entry: RecentVaultEntry): Promise<void> => {
    if (switching) return;
    if (entry.path === vault?.root) {
      closeMenu();
      return;
    }
    setSwitching(entry.path);
    setError(null);
    try {
      await invoke('vault:open', { path: entry.path });
      closeMenu();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSwitching(null);
    }
  };

  const handleMenuKeys = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !open) return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>(
        'button[role="menuitemradio"]:not(:disabled), button[role="menuitem"]:not(:disabled)',
      ) ?? [],
    );
    if (items.length === 0) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = current;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'ArrowDown') next = (current + 1 + items.length) % items.length;
    else next = (current - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  const list = entries ?? [];

  return (
    <div className="nx-vault-switcher" ref={rootRef} onKeyDown={handleMenuKeys}>
      <button
        ref={toggleRef}
        type="button"
        className="nx-top-vault"
        data-testid="vault-switcher-toggle"
        title={vault?.root}
        aria-label={`${t('shell.vaultSwitcher.label')} · ${vault?.name ?? t('sidebar.switchVault.short')}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="nx-vault-switcher-menu"
        onClick={toggleMenu}
      >
        <FolderGit2 className="size-3.5" aria-hidden="true" />
        <span className="nx-top-vault-name">{vault?.name ?? t('sidebar.switchVault.short')}</span>
        <ChevronDown
          className={`size-3 transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          ref={menuRef}
          id="nx-vault-switcher-menu"
          className="nx-vault-menu"
          data-testid="vault-switcher-menu"
          role="menu"
          aria-label={t('shell.vaultSwitcher.label')}
        >
          <div className="nx-vault-menu-label">{t('shell.vaultSwitcher.recent')}</div>
          {loading && entries === null && (
            <div className="nx-vault-menu-state" role="status">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              {t('shell.vaultSwitcher.loading')}
            </div>
          )}
          {error && (
            <div className="nx-vault-menu-error" role="alert" data-testid="vault-switcher-error">
              <span>{error || t('shell.vaultSwitcher.error')}</span>
              <button type="button" onClick={() => void loadEntries()} disabled={loading}>
                {t('shell.vaultSwitcher.retry')}
              </button>
            </div>
          )}
          {!loading && !error && list.length === 0 && (
            <div className="nx-vault-menu-state">{t('shell.vaultSwitcher.empty')}</div>
          )}
          {!error && list.length > 0 && (
            <div className="nx-vault-menu-items" role="none">
              {list.map((entry) => {
                const current = entry.path === vault?.root;
                const busy = switching === entry.path;
                return (
                  <button
                    key={entry.path}
                    type="button"
                    role="menuitemradio"
                    aria-checked={current}
                    aria-current={current ? 'true' : undefined}
                    className={current ? 'nx-vault-menu-item is-current' : 'nx-vault-menu-item'}
                    data-testid="vault-switcher-option"
                    data-current={current ? 'true' : 'false'}
                    title={entry.path}
                    disabled={switching !== null}
                    onClick={() => void switchTo(entry)}
                  >
                    <span className="nx-vault-menu-icon">
                      {busy ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      ) : current ? (
                        <FolderGit2 className="size-4" aria-hidden="true" />
                      ) : (
                        <Folder className="size-4" aria-hidden="true" />
                      )}
                    </span>
                    <span className="nx-vault-menu-copy">
                      <span className="nx-vault-menu-name">{entry.name}</span>
                      <span className="nx-vault-menu-path">{entry.path}</span>
                    </span>
                    {busy ? (
                      <span className="nx-vault-menu-badge">
                        {t('shell.vaultSwitcher.switching')}
                      </span>
                    ) : current ? (
                      <>
                        <span className="nx-vault-menu-badge">
                          {t('shell.vaultSwitcher.current')}
                        </span>
                        <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                      </>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
          <div className="nx-vault-menu-footer" role="none">
            <button
              type="button"
              role="menuitem"
              className="nx-vault-menu-new"
              data-testid="vault-create-entry"
              disabled={switching !== null}
              onClick={() => {
                closeMenu();
                onCreateVault?.();
              }}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              {t('shell.vaultSwitcher.create')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
