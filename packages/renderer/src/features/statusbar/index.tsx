import { useEffect, useState } from 'react';
import { FolderGit2, Moon, Sun } from 'lucide-react';
import { statusBarRegistry } from '../../registries';
import { invoke } from '../../lib/ipc';
import { useVault } from '../../shell/vault-context';
import { useThemeStore } from '../../theme/theme-store';
import { getThemePreset, type AppInfo } from '@nexnote/shared';
import { useI18n } from '../../lib/i18n';
import { openSettings } from '../../lib/open-settings';
import { useSettingsStore } from '../../stores/settings-store';

/**
 * 状态栏内置条目：
 * - 左：知识库名称
 * - 右：主题切换、版本号
 */
statusBarRegistry.register({ id: 'vault', align: 'left', render: VaultStatusItem });
statusBarRegistry.register({ id: 'theme', align: 'right', render: ThemeToggleItem });
statusBarRegistry.register({ id: 'version', align: 'right', render: VersionItem });

function VaultStatusItem() {
  const vault = useVault();
  if (!vault) return null;
  return (
    <span className="flex items-center gap-1.5" title={vault.root} data-testid="status-vault">
      <FolderGit2 className="size-3.5" />
      {vault.name}
    </span>
  );
}

function ThemeToggleItem() {
  const t = useI18n();
  const resolved = useThemeStore((s) => s.resolved);
  const transientPreference = useThemeStore((s) => s.preference);
  const savedPreference = useSettingsStore((s) => s.global?.appearance.theme);
  const preference = savedPreference ?? transientPreference;
  const baseLabel = resolved === 'dark' ? t('status.theme.dark') : t('status.theme.light');
  const label =
    preference === 'system' || preference === 'light' || preference === 'dark'
      ? baseLabel
      : t(getThemePreset(preference).labelKey);
  return (
    <button
      type="button"
      data-testid="theme-toggle"
      title={t('status.theme.current', { theme: label })}
      onClick={() => openSettings('general')}
      className="flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-accent hover:text-foreground"
    >
      {resolved === 'dark' ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
      {label}
    </button>
  );
}

function VersionItem() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    void invoke('app:getInfo')
      .then(setInfo)
      .catch(() => undefined);
  }, []);
  if (!info) return null;
  return (
    <span
      className="opacity-70"
      title={`Electron ${info.electronVersion} · ${info.platform}/${info.arch}`}
    >
      v{info.version}
    </span>
  );
}
