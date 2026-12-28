import { Moon, Sun } from 'lucide-react';
import { statusBarRegistry } from '../../registries';
import { useThemeStore } from '../../theme/theme-store';
import { getThemePreset } from '@nexnote/shared';
import { useI18n } from '../../lib/i18n';
import { openSettings } from '../../lib/open-settings';
import { useSettingsStore } from '../../stores/settings-store';

/**
 * 状态栏内置条目：
 * 当前知识库只由顶栏唯一表达，左下不再重复；左区留给 Git / 索引等实际状态。
 * - 右：主题切换；通知铃铛由 features/notifications 注册到同一右边区域（版本只留在设置 / 更新中）。
 */
statusBarRegistry.register({ id: 'theme', align: 'right', render: ThemeToggleItem });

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
