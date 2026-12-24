import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { resolveThemeAppearance, themeTokensFor, type ThemeAppearance } from '@nexnote/shared';
import { useSettingsStore } from '../stores/settings-store';
import { useThemeStore } from './theme-store';

function systemPrefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * 主题唯一落点：读取主进程设置里的主题预设，解析当前亮暗并把 12 套时
 * 语义令牌写到根节点。跟随系统实时响应 OS，不再维护第二份 localStorage。
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const savedPreference = useSettingsStore((s) => s.global?.appearance.theme);
  const transientPreference = useThemeStore((s) => s.preference);
  const preference = savedPreference ?? transientPreference;
  const [systemDark, setSystemDark] = useState(systemPrefersDark);

  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent): void => setSystemDark(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolved: ThemeAppearance = resolveThemeAppearance(preference, systemDark);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolved === 'dark');
    root.style.colorScheme = resolved;
    root.dataset.theme = resolved;
    root.dataset.themePreset = preference;
    const tokens = themeTokensFor(preference, resolved);
    for (const [property, value] of Object.entries(tokens)) {
      // 共享预设沿用评审稿的短角色名；应用根的 --nx-* 才是可覆盖原语，
      // 不能让 --accent 这类 Token 直接撞到 shadcn 的 --accent 别名上。
      const appProperty = property.startsWith('--nx-') ? property : `--nx-${property.slice(2)}`;
      root.style.setProperty(appProperty, value);
    }
    useThemeStore.setState({ preference, resolved });
  }, [preference, resolved]);

  return <>{children}</>;
}
