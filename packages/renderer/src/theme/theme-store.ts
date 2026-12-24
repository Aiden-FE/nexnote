import { create } from 'zustand';
import {
  resolveThemeAppearance,
  type ThemeAppearance,
  type ThemePreference,
} from '@nexnote/shared';
import { useSettingsStore } from '../stores/settings-store';

export type { ThemePreference } from '@nexnote/shared';
export type ResolvedTheme = ThemeAppearance;

function systemPrefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

function resolve(pref: ThemePreference): ResolvedTheme {
  return resolveThemeAppearance(pref, systemPrefersDark());
}

interface ThemeState {
  /** 设置加载完成前的临时视图；加载后由 ThemeProvider 与设置存储的单源同步。 */
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference(pref: ThemePreference): void;
  /** system 主题下跟随系统变化时由 ThemeProvider 调用。 */
  __resolveSystem(): void;
}

/**
 * 主题兼容视图。
 * 持久化唯一事实源是主进程 GlobalSettings.appearance.theme；这里不再读写
 * localStorage，只让旧调用点/二进制主题桥继续订阅 resolved 变化。
 */
export const useThemeStore = create<ThemeState>((set, get) => ({
  preference: 'system',
  resolved: resolve('system'),
  setPreference(pref) {
    const resolved = resolve(pref);
    set({ preference: pref, resolved });
    // 加载前也可保存：settings:setGlobal 只依赖主进程已初始化的设置服务。
    void useSettingsStore
      .getState()
      .setGlobal({ appearance: { theme: pref } })
      .catch(() => undefined);
  },
  __resolveSystem() {
    const current = get();
    if (current.preference !== 'system') return;
    set({ resolved: resolve('system') });
  },
}));
