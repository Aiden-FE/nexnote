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

function relativeLuminance(hex: string): number {
  const channel = (offset: number): number => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [brighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return ((brighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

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
    expect(themeTokensFor('dark', 'dark')['--chrome-bg']).toBe('#18223a');
    expect(themeTokensFor('system', 'light')['--accent']).toBe('#a34420');
  });

  it('顶栏、左侧 rail 与底部栏 chrome 复用主题表面，并同步主题卡预览', () => {
    for (const id of THEME_PRESET_IDS) {
      const preset = getThemePreset(id);
      const resolved = resolveThemeAppearance(id, false);
      const tokens = themeTokensFor(id, resolved);
      expect(tokens['--chrome-bg'], id).toBe(tokens['--bg-soft']);
      expect(tokens['--chrome-fg'], id).toBe(tokens['--ink']);
      expect(tokens['--chrome-line'], id).toBe(tokens['--line']);
      expect(tokens['--chrome-muted'], id).toBe(tokens['--muted']);
      expect(tokens['--rail'], id).toBe(tokens['--bg-soft']);
      expect(tokens['--rail-ink'], id).toBe(tokens['--ink']);
      expect(tokens['--rail-muted'], id).toBe(tokens['--muted']);
      // 顶栏 / rail / 状态栏的小字在当前主题色上仍达到 WCAG AA。
      expect(
        contrast(tokens['--chrome-fg'] ?? '', tokens['--chrome-bg'] ?? ''),
        id,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(tokens['--chrome-muted'] ?? '', tokens['--chrome-bg'] ?? ''),
        id,
      ).toBeGreaterThanOrEqual(4.5);
      if (id !== 'system') {
        expect(preset.tokens?.['--chrome-bg'], id).toBe(tokens['--chrome-bg']);
        expect(preset.preview, id).toEqual({
          bg: tokens['--bg'],
          surface: tokens['--bg-elevated'],
          rail: tokens['--bg-soft'],
          ink: tokens['--ink'],
          accent: tokens['--accent'],
          accentInk: tokens['--accent-ink'],
        });
      }
    }
    const systemDark = themeTokensFor('system', 'dark');
    expect(systemDark['--chrome-bg']).toBe('#18223a');
    expect(systemDark['--rail']).toBe('#18223a');
    expect(themeTokensFor('light', 'light')['--chrome-bg']).toBe('#f0f3f9');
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
