import { describe, expect, it } from 'vitest';
import {
  THEME_PRESETS,
  THEME_PRESET_IDS,
  getThemePreset,
  isThemePreference,
  resolveThemeAppearance,
  themeTokensFor,
} from './theme-presets';
import { defaultGlobalSettings, mergeGlobalPatch } from './index';

describe('05 · 12 套主题预设', () => {
  it('恰好 12 套：3 个基础模式 + 9 套独立风格', () => {
    expect(THEME_PRESETS).toHaveLength(12);
    expect(THEME_PRESET_IDS).toHaveLength(12);
    expect(THEME_PRESETS.filter((theme) => theme.group === 'base')).toHaveLength(3);
    expect(THEME_PRESETS.filter((theme) => theme.group === 'style')).toHaveLength(9);
    expect(new Set(THEME_PRESET_IDS).size).toBe(12);
  });

  it('跟随系统与独立主题解析到正确外观', () => {
    expect(resolveThemeAppearance('system', false)).toBe('light');
    expect(resolveThemeAppearance('system', true)).toBe('dark');
    expect(resolveThemeAppearance('light', true)).toBe('light');
    expect(resolveThemeAppearance('dark', false)).toBe('dark');
    expect(resolveThemeAppearance('parchment', true)).toBe('light');
    expect(resolveThemeAppearance('cobalt', false)).toBe('dark');
    expect(resolveThemeAppearance('graphite', false)).toBe('dark');
  });

  it('每套风格都有一组完整且区别于基础色的语义令牌', () => {
    const required = [
      '--bg',
      '--bg-elevated',
      '--bg-soft',
      '--ink',
      '--ink-2',
      '--muted',
      '--accent',
      '--accent-ink',
      '--accent-soft',
      '--focus',
      '--line',
      '--chrome-bg',
      '--rail',
    ];
    const seen = new Set<string>();
    for (const preset of THEME_PRESETS.filter((theme) => theme.group === 'style')) {
      expect(preset.tokens, preset.id).toBeTruthy();
      for (const key of required)
        expect(preset.tokens?.[key as `--${string}`], `${preset.id} ${key}`).toBeTruthy();
      const signature = `${preset.tokens?.['--bg']}|${preset.tokens?.['--accent']}`;
      expect(seen.has(signature), preset.id).toBe(false);
      seen.add(signature);
    }
    expect(getThemePreset('parchment').labelKey).toBe('theme.parchment.name');
    expect(themeTokensFor('parchment', 'light')['--accent']).toBe('#95462d');
    expect(themeTokensFor('dark', 'dark')['--chrome-bg']).toBe('#080e1c');
    expect(themeTokensFor('system', 'light')['--accent']).toBe('#a34420');
  });

  it('共享设置归一化接受九套风格，拒绝未知主题并回退原值', () => {
    expect(isThemePreference('parchment')).toBe(true);
    expect(isThemePreference('cobalt')).toBe(true);
    expect(isThemePreference('unknown-theme')).toBe(false);
    const base = defaultGlobalSettings();
    expect(mergeGlobalPatch(base, { appearance: { theme: 'mulberry' } }).appearance.theme).toBe(
      'mulberry',
    );
    expect(
      mergeGlobalPatch(base, { appearance: { theme: 'neon' as never } }).appearance.theme,
    ).toBe(base.appearance.theme);
  });
});
