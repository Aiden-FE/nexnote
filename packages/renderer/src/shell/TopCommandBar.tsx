import { useState } from 'react';
import { ChevronDown, FileText, FolderGit2, Search, Settings2, Sparkles } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { invoke } from '../lib/ipc';
import { useI18n } from '../lib/i18n';
import { openSettings } from '../lib/open-settings';
import { usePaletteStore } from '../stores/palette-store';
import { useVault } from './vault-context';
import { toggleAiChat, useAiChatShortcutLabel } from '../features/ai/chat/ai-dock-command';

function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && navigator.platform.startsWith('Mac');
}

/**
 * 05 · Relay 的深色命令条：品牌 / 文件 / 知识库 / 全局搜索 / AI / 设置。
 * File 触发器只在 Windows 出现；macOS 保持系统菜单栏为唯一菜单入口。
 */
export function TopCommandBar() {
  const t = useI18n();
  const vault = useVault();
  const setPaletteOpen = usePaletteStore((s) => s.setOpen);
  const aiShortcut = useAiChatShortcutLabel();
  const [isWindows] = useState(
    () => typeof navigator !== 'undefined' && navigator.platform.startsWith('Win'),
  );
  const mod = isMacPlatform() ? '⌘' : 'Ctrl';

  return (
    <header className="nx-commandbar" data-testid="shell-commandbar">
      <div className="nx-commandbar-brand">
        <BrandMark className="size-6 shrink-0" />
        <span className="nx-wordmark">NexNote</span>
      </div>
      {isWindows && (
        <button
          type="button"
          data-testid="app-file-menu"
          aria-label={t('app.menu.file')}
          aria-haspopup="menu"
          className="nx-top-file"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            void invoke('app:showFileMenu', { x: rect.left, y: rect.bottom }).catch(
              () => undefined,
            );
          }}
        >
          <FileText className="size-3.5" aria-hidden="true" />
          <span>{t('app.menu.file')}</span>
          <ChevronDown className="size-3" aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        className="nx-top-vault"
        title={vault?.root}
        aria-label={
          vault ? `${t('sidebar.switchVault')} · ${vault.name}` : t('sidebar.switchVault')
        }
        onClick={() => void invoke('vault:close').catch(() => undefined)}
      >
        <FolderGit2 className="size-3.5" aria-hidden="true" />
        <span className="nx-top-vault-name">{vault?.name ?? t('sidebar.switchVault.short')}</span>
        <ChevronDown className="size-3" aria-hidden="true" />
      </button>
      <button
        type="button"
        data-testid="shell-search-trigger"
        aria-label={t('command.app.palette')}
        title={t('command.app.palette')}
        className="nx-top-search"
        onClick={() => setPaletteOpen(true)}
      >
        <Search className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="nx-top-search-label">{t('shell.topbar.searchPlaceholder')}</span>
        <kbd className="nx-top-kbd">{mod} K</kbd>
      </button>
      <div className="nx-top-actions">
        <button
          type="button"
          data-testid="open-ai-dock"
          className="nx-ai-button"
          aria-label={t('command.ai.toggleChat')}
          title={aiShortcut ? `${t('dock.panel.aiChat')} · ${aiShortcut}` : t('dock.panel.aiChat')}
          onClick={toggleAiChat}
        >
          <Sparkles className="size-4" aria-hidden="true" />
          <span className="nx-ai-label">{t('dock.panel.aiChat')}</span>
          {aiShortcut && <kbd className="nx-top-kbd">{aiShortcut}</kbd>}
        </button>
        <div data-tour="settings" className="nx-top-settings-wrap">
          <button
            type="button"
            data-testid="shell-settings"
            aria-label={t('sidebar.openSettings')}
            title={t('sidebar.openSettings')}
            className="nx-top-icon"
            onClick={() => openSettings()}
          >
            <Settings2 className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
