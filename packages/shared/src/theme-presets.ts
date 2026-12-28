/**
 * 12 套桌面外观主题（05 · Relay 方向采纳后的单一主题事实源）。
 * 基础模式三套 + 九套独立风格；令牌与评审原型一致，修改时同步更新评审源与对比度审计。
 */

export const THEME_PRESET_IDS = [
  'system',
  'light',
  'dark',
  'parchment',
  'mist',
  'sage',
  'rosewood',
  'cobalt',
  'ember',
  'pine',
  'mulberry',
  'graphite',
] as const;

export type ThemePresetId = (typeof THEME_PRESET_IDS)[number];
/** 兼容既有调用命名：现在 theme 值是一套完整主题配置。 */
export type ThemePreference = ThemePresetId;
export type ThemeAppearance = 'light' | 'dark';
export type ThemeMode = ThemeAppearance | 'system';
export type ThemeTokenMap = Readonly<Record<`--${string}`, string>>;

export interface ThemePreview {
  bg: string;
  surface: string;
  rail: string;
  ink: string;
  accent: string;
  accentInk: string;
}

export interface ThemePreset {
  id: ThemePresetId;
  group: 'base' | 'style';
  mode: ThemeMode;
  labelKey: string;
  descriptionKey: string;
  englishName: string;
  preview: ThemePreview;
  tokens?: ThemeTokenMap;
}

/**
 * 顶栏 / rail / 状态栏不再独立选一套固定的深色 chrome。
 * 它们与当前主题共用同一组表面与文字角色：三处外缘 = bg-soft，文字 = ink，
 * 次要文字 = muted，分隔线 = line。这样切换任意主题时整个窗口始终属于同一套配色。
 */
function withThemeChrome(tokens: ThemeTokenMap): ThemeTokenMap {
  const soft = requireThemeToken(tokens, '--bg-soft');
  return {
    ...tokens,
    '--chrome-bg': soft,
    '--chrome-fg': requireThemeToken(tokens, '--ink'),
    '--chrome-line': requireThemeToken(tokens, '--line'),
    '--chrome-muted': requireThemeToken(tokens, '--muted'),
    '--rail': soft,
    '--rail-ink': requireThemeToken(tokens, '--ink'),
    '--rail-muted': requireThemeToken(tokens, '--muted'),
  };
}

function requireThemeToken(tokens: ThemeTokenMap, key: keyof ThemeTokenMap): string {
  const value = tokens[key];
  if (!value) throw new Error(`Theme token ${key} is missing`);
  return value;
}

/** 主题卡预览与真实界面使用同一份主题角色，避免卡片仍展示旧固定深色 chrome。 */
function previewFromTokens(tokens: ThemeTokenMap): ThemePreview {
  return {
    bg: requireThemeToken(tokens, '--bg'),
    surface: requireThemeToken(tokens, '--bg-elevated'),
    rail: requireThemeToken(tokens, '--bg-soft'),
    ink: requireThemeToken(tokens, '--ink'),
    accent: requireThemeToken(tokens, '--accent'),
    accentInk: requireThemeToken(tokens, '--accent-ink'),
  };
}

const RELAY_LIGHT_BASE_TOKENS: ThemeTokenMap = {
  '--bg': '#eef1f7',
  '--bg-elevated': '#fafbfe',
  '--bg-soft': '#f0f3f9',
  '--ink': '#141b2e',
  '--ink-2': '#3e4961',
  '--muted': '#56637d',
  '--line': '#d9dfec',
  '--line-strong': '#b8c2d6',
  '--accent': '#a34420',
  '--accent-ink': '#fffaf5',
  '--accent-soft': '#fff0e9',
  '--link': '#3d4592',
  '--focus': '#6360d9',
  '--ok': '#1c7654',
  '--ok-soft': '#e4f2eb',
  '--warn': '#955e10',
  '--danger': '#b83e3f',
  '--hover': '#e5eaf4',
  '--selection': '#dcdffb',
  '--paper': '#fafbfe',
  '--shadow-color': '15 23 42',
  '--mat': '#e8edf5',
  '--mat-glow': 'rgb(255 255 255 / 48%)',
};

export const RELAY_LIGHT_TOKENS: ThemeTokenMap = withThemeChrome(RELAY_LIGHT_BASE_TOKENS);

const RELAY_DARK_BASE_TOKENS: ThemeTokenMap = {
  '--bg': '#0d1322',
  '--bg-elevated': '#121a2d',
  '--bg-soft': '#18223a',
  '--ink': '#edf1fb',
  '--ink-2': '#b5c0d8',
  '--muted': '#8390ab',
  '--line': '#24304b',
  '--line-strong': '#3b4867',
  '--accent': '#ff9671',
  '--accent-ink': '#2a150d',
  '--accent-soft': '#3e2b29',
  '--link': '#aaa8ff',
  '--focus': '#a8a5ff',
  '--ok': '#66caa0',
  '--ok-soft': '#18372f',
  '--warn': '#dfad62',
  '--danger': '#ff8d88',
  '--hover': '#202c47',
  '--selection': '#333c78',
  '--paper': '#121a2d',
  '--shadow-color': '0 0 0',
  '--mat': '#0d1322',
  '--mat-glow': 'rgb(46 65 114 / 28%)',
};

export const RELAY_DARK_TOKENS: ThemeTokenMap = withThemeChrome(RELAY_DARK_BASE_TOKENS);

const THEME_DATA = [
  {
    id: 'system',
    group: 'base',
    mode: 'system',
    labelKey: 'theme.system.name',
    descriptionKey: 'theme.system.description',
    englishName: 'System',
    preview: {
      bg: '#e9e5dd',
      surface: '#fbf9f5',
      rail: '#b6b2a8',
      ink: '#262521',
      accent: '#d67b5c',
      accentInk: '#2b1409',
    },
  },
  {
    id: 'light',
    group: 'base',
    mode: 'light',
    labelKey: 'theme.light.name',
    descriptionKey: 'theme.light.description',
    englishName: 'Daylight',
    preview: {
      bg: '#eef1f7',
      surface: '#fafbfe',
      rail: '#17203c',
      ink: '#141b2e',
      accent: '#a34420',
      accentInk: '#fffaf5',
    },
  },
  {
    id: 'dark',
    group: 'base',
    mode: 'dark',
    labelKey: 'theme.dark.name',
    descriptionKey: 'theme.dark.description',
    englishName: 'Nightfall',
    preview: {
      bg: '#0d1322',
      surface: '#121a2d',
      rail: '#080e1c',
      ink: '#edf1fb',
      accent: '#ff9671',
      accentInk: '#2a150d',
    },
  },
  {
    id: 'parchment',
    group: 'style',
    mode: 'light',
    labelKey: 'theme.parchment.name',
    descriptionKey: 'theme.parchment.description',
    englishName: 'Parchment',
    preview: {
      bg: '#f7efdc',
      surface: '#fffaef',
      rail: '#463628',
      ink: '#30261a',
      accent: '#95462d',
      accentInk: '#fffaf2',
    },
    tokens: {
      '--bg': '#f7efdc',
      '--bg-elevated': '#fffaef',
      '--bg-soft': '#f0e6d2',
      '--ink': '#30261a',
      '--ink-2': '#5c4b36',
      '--muted': '#725f49',
      '--line': '#e4d6be',
      '--line-strong': '#cbb797',
      '--accent': '#95462d',
      '--accent-ink': '#fffaf2',
      '--accent-soft': '#f2dbcd',
      '--link': '#34527b',
      '--focus': '#9b4a2f',
      '--ok': '#3d6e50',
      '--ok-soft': '#e3ebdb',
      '--warn': '#8a5c14',
      '--danger': '#a33f36',
      '--hover': '#ebddc6',
      '--selection': '#edd0c1',
      '--paper': '#fffaef',
      '--chrome-bg': '#33271c',
      '--chrome-fg': '#fff8ed',
      '--chrome-line': '#584532',
      '--chrome-muted': '#d0ba9f',
      '--mat': '#e9dcc3',
      '--rail': '#463628',
      '--rail-ink': '#fff8ed',
      '--rail-muted': '#d2bca4',
      '--shadow-color': '52 37 20',
      '--mat-glow': 'rgb(255 247 221 / 62%)',
    },
  },
  {
    id: 'mist',
    group: 'style',
    mode: 'light',
    labelKey: 'theme.mist.name',
    descriptionKey: 'theme.mist.description',
    englishName: 'Sea Mist',
    preview: {
      bg: '#e8f1f4',
      surface: '#f8fcfd',
      rail: '#1b3b49',
      ink: '#172a34',
      accent: '#126673',
      accentInk: '#f7fdff',
    },
    tokens: {
      '--bg': '#e8f1f4',
      '--bg-elevated': '#f8fcfd',
      '--bg-soft': '#e5eef2',
      '--ink': '#172a34',
      '--ink-2': '#3f5865',
      '--muted': '#526b78',
      '--line': '#ccdce2',
      '--line-strong': '#a7c0cb',
      '--accent': '#126673',
      '--accent-ink': '#f7fdff',
      '--accent-soft': '#d3e7ed',
      '--link': '#1a5a86',
      '--focus': '#0c6c7f',
      '--ok': '#206a57',
      '--ok-soft': '#d7eae2',
      '--warn': '#875b12',
      '--danger': '#a23f43',
      '--hover': '#deeaef',
      '--selection': '#c4dfe8',
      '--paper': '#f9fdff',
      '--chrome-bg': '#122c3a',
      '--chrome-fg': '#f1f9fd',
      '--chrome-line': '#305263',
      '--chrome-muted': '#a9c3d1',
      '--mat': '#d8e4e9',
      '--rail': '#1b3b49',
      '--rail-ink': '#f1f9fd',
      '--rail-muted': '#adc9d6',
      '--shadow-color': '18 42 56',
      '--mat-glow': 'rgb(239 251 255 / 58%)',
    },
  },
  {
    id: 'sage',
    group: 'style',
    mode: 'light',
    labelKey: 'theme.sage.name',
    descriptionKey: 'theme.sage.description',
    englishName: 'Sage',
    preview: {
      bg: '#eaf0e3',
      surface: '#f9fbf5',
      rail: '#233f31',
      ink: '#223125',
      accent: '#316544',
      accentInk: '#f6fff5',
    },
    tokens: {
      '--bg': '#eaf0e3',
      '--bg-elevated': '#f9fbf5',
      '--bg-soft': '#e8eedf',
      '--ink': '#223125',
      '--ink-2': '#465a48',
      '--muted': '#596e59',
      '--line': '#d3dfcc',
      '--line-strong': '#afc2a8',
      '--accent': '#316544',
      '--accent-ink': '#f6fff5',
      '--accent-soft': '#d4e6d2',
      '--link': '#2e5c75',
      '--focus': '#2f6b49',
      '--ok': '#2f6752',
      '--ok-soft': '#d5e9de',
      '--warn': '#7d5f16',
      '--danger': '#9d4138',
      '--hover': '#dfe8d6',
      '--selection': '#cbe0c9',
      '--paper': '#fbfcf8',
      '--chrome-bg': '#1c3527',
      '--chrome-fg': '#f4fbf2',
      '--chrome-line': '#345643',
      '--chrome-muted': '#b4ccba',
      '--mat': '#dfe8d7',
      '--rail': '#233f31',
      '--rail-ink': '#f4fbf2',
      '--rail-muted': '#b2cab8',
      '--shadow-color': '27 49 32',
      '--mat-glow': 'rgb(248 253 237 / 58%)',
    },
  },
  {
    id: 'rosewood',
    group: 'style',
    mode: 'light',
    labelKey: 'theme.rosewood.name',
    descriptionKey: 'theme.rosewood.description',
    englishName: 'Rosewood',
    preview: {
      bg: '#f6e9eb',
      surface: '#fff9fa',
      rail: '#3c252d',
      ink: '#35252a',
      accent: '#8f3f56',
      accentInk: '#fff9fb',
    },
    tokens: {
      '--bg': '#f6e9eb',
      '--bg-elevated': '#fff9fa',
      '--bg-soft': '#f2e2e5',
      '--ink': '#35252a',
      '--ink-2': '#614850',
      '--muted': '#796067',
      '--line': '#e8d4d9',
      '--line-strong': '#ccb1ba',
      '--accent': '#8f3f56',
      '--accent-ink': '#fff9fb',
      '--accent-soft': '#f1d3dc',
      '--link': '#3d4d80',
      '--focus': '#913f59',
      '--ok': '#3b6b54',
      '--ok-soft': '#ddece4',
      '--warn': '#855b15',
      '--danger': '#a13b44',
      '--hover': '#ecd8dc',
      '--selection': '#ebc7d1',
      '--paper': '#fff9fb',
      '--chrome-bg': '#342128',
      '--chrome-fg': '#fff7fa',
      '--chrome-line': '#5b3b45',
      '--chrome-muted': '#cfb2bc',
      '--mat': '#eedce0',
      '--rail': '#3c252d',
      '--rail-ink': '#fff7fa',
      '--rail-muted': '#d5b9c3',
      '--shadow-color': '55 28 36',
      '--mat-glow': 'rgb(255 242 246 / 61%)',
    },
  },
  {
    id: 'cobalt',
    group: 'style',
    mode: 'dark',
    labelKey: 'theme.cobalt.name',
    descriptionKey: 'theme.cobalt.description',
    englishName: 'Cobalt',
    preview: {
      bg: '#07131e',
      surface: '#0d2030',
      rail: '#051019',
      ink: '#e8f3fb',
      accent: '#6edbc6',
      accentInk: '#07211d',
    },
    tokens: {
      '--bg': '#07131e',
      '--bg-elevated': '#0d2030',
      '--bg-soft': '#112a3b',
      '--ink': '#e8f3fb',
      '--ink-2': '#b8cddb',
      '--muted': '#849dad',
      '--line': '#203b4e',
      '--line-strong': '#3b5a70',
      '--accent': '#6edbc6',
      '--accent-ink': '#07211d',
      '--accent-soft': '#153e3b',
      '--link': '#92d6ff',
      '--focus': '#7ce0cc',
      '--ok': '#7bd7ad',
      '--ok-soft': '#163a31',
      '--warn': '#e8c176',
      '--danger': '#ff9d95',
      '--hover': '#173449',
      '--selection': '#204d62',
      '--paper': '#0d2030',
      '--chrome-bg': '#04101a',
      '--chrome-fg': '#eaf5fc',
      '--chrome-line': '#1c3547',
      '--chrome-muted': '#8da8ba',
      '--mat': '#07131e',
      '--rail': '#051019',
      '--rail-ink': '#eaf5fc',
      '--rail-muted': '#8ba7b9',
      '--shadow-color': '0 0 0',
      '--mat-glow': 'rgb(32 77 96 / 25%)',
    },
  },
  {
    id: 'ember',
    group: 'style',
    mode: 'dark',
    labelKey: 'theme.ember.name',
    descriptionKey: 'theme.ember.description',
    englishName: 'Ember',
    preview: {
      bg: '#1b120f',
      surface: '#281c16',
      rail: '#100b08',
      ink: '#f6eadc',
      accent: '#f1a55b',
      accentInk: '#2d1a0e',
    },
    tokens: {
      '--bg': '#1b120f',
      '--bg-elevated': '#281c16',
      '--bg-soft': '#231811',
      '--ink': '#f6eadc',
      '--ink-2': '#cebcab',
      '--muted': '#a39181',
      '--line': '#423128',
      '--line-strong': '#624b3c',
      '--accent': '#f1a55b',
      '--accent-ink': '#2d1a0e',
      '--accent-soft': '#452f1f',
      '--link': '#9ccbeb',
      '--focus': '#f7b774',
      '--ok': '#9acfa2',
      '--ok-soft': '#243b2c',
      '--warn': '#f2bd70',
      '--danger': '#ff9c88',
      '--hover': '#35261d',
      '--selection': '#5c3c27',
      '--paper': '#281c16',
      '--chrome-bg': '#120c09',
      '--chrome-fg': '#fbf2e8',
      '--chrome-line': '#3c2b20',
      '--chrome-muted': '#b7a192',
      '--mat': '#1b120f',
      '--rail': '#100b08',
      '--rail-ink': '#fbf2e8',
      '--rail-muted': '#b7a192',
      '--shadow-color': '0 0 0',
      '--mat-glow': 'rgb(109 66 33 / 26%)',
    },
  },
  {
    id: 'pine',
    group: 'style',
    mode: 'dark',
    labelKey: 'theme.pine.name',
    descriptionKey: 'theme.pine.description',
    englishName: 'Pine',
    preview: {
      bg: '#0b1714',
      surface: '#13231e',
      rail: '#08110e',
      ink: '#eaf4ee',
      accent: '#7dccaa',
      accentInk: '#0d261d',
    },
    tokens: {
      '--bg': '#0b1714',
      '--bg-elevated': '#13231e',
      '--bg-soft': '#182c25',
      '--ink': '#eaf4ee',
      '--ink-2': '#b6cbbf',
      '--muted': '#879e91',
      '--line': '#263e34',
      '--line-strong': '#405f50',
      '--accent': '#7dccaa',
      '--accent-ink': '#0d261d',
      '--accent-soft': '#203e33',
      '--link': '#9bd8be',
      '--focus': '#92d5b8',
      '--ok': '#8ed0a8',
      '--ok-soft': '#1b3b2f',
      '--warn': '#e0ba70',
      '--danger': '#ff9e8c',
      '--hover': '#20382e',
      '--selection': '#2b5344',
      '--paper': '#14241e',
      '--chrome-bg': '#07100d',
      '--chrome-fg': '#ecf6ef',
      '--chrome-line': '#29463a',
      '--chrome-muted': '#93ab9e',
      '--mat': '#0b1714',
      '--rail': '#08110e',
      '--rail-ink': '#ecf6ef',
      '--rail-muted': '#8ca79a',
      '--shadow-color': '0 0 0',
      '--mat-glow': 'rgb(35 83 64 / 25%)',
    },
  },
  {
    id: 'mulberry',
    group: 'style',
    mode: 'dark',
    labelKey: 'theme.mulberry.name',
    descriptionKey: 'theme.mulberry.description',
    englishName: 'Mulberry',
    preview: {
      bg: '#1c1019',
      surface: '#2a1825',
      rail: '#110912',
      ink: '#f5e8f0',
      accent: '#e991c4',
      accentInk: '#311325',
    },
    tokens: {
      '--bg': '#1c1019',
      '--bg-elevated': '#2a1825',
      '--bg-soft': '#241520',
      '--ink': '#f5e8f0',
      '--ink-2': '#cfb7c6',
      '--muted': '#a68b9d',
      '--line': '#473043',
      '--line-strong': '#654263',
      '--accent': '#e991c4',
      '--accent-ink': '#311325',
      '--accent-soft': '#48253e',
      '--link': '#c5b6ff',
      '--focus': '#f0a2cf',
      '--ok': '#91d0b1',
      '--ok-soft': '#1f3a32',
      '--warn': '#e7b86b',
      '--danger': '#ff9c9c',
      '--hover': '#382233',
      '--selection': '#5c3150',
      '--paper': '#281722',
      '--chrome-bg': '#120812',
      '--chrome-fg': '#fbeff6',
      '--chrome-line': '#3e293a',
      '--chrome-muted': '#b79cb0',
      '--mat': '#1c1019',
      '--rail': '#110912',
      '--rail-ink': '#fbeff6',
      '--rail-muted': '#b79cb0',
      '--shadow-color': '0 0 0',
      '--mat-glow': 'rgb(109 48 90 / 24%)',
    },
  },
  {
    id: 'graphite',
    group: 'style',
    mode: 'dark',
    labelKey: 'theme.graphite.name',
    descriptionKey: 'theme.graphite.description',
    englishName: 'Graphite',
    preview: {
      bg: '#111214',
      surface: '#1a1c20',
      rail: '#090a0c',
      ink: '#f6f4ee',
      accent: '#f5c451',
      accentInk: '#241c0a',
    },
    tokens: {
      '--bg': '#111214',
      '--bg-elevated': '#1a1c20',
      '--bg-soft': '#202328',
      '--ink': '#f6f4ee',
      '--ink-2': '#c6c5bf',
      '--muted': '#9b9c96',
      '--line': '#2e3137',
      '--line-strong': '#4b5059',
      '--accent': '#f5c451',
      '--accent-ink': '#241c0a',
      '--accent-soft': '#433a20',
      '--link': '#a9c5ff',
      '--focus': '#ffd66c',
      '--ok': '#8ed1a8',
      '--ok-soft': '#1c3830',
      '--warn': '#f5c451',
      '--danger': '#ffa193',
      '--hover': '#2a2d33',
      '--selection': '#4a4430',
      '--paper': '#1a1c20',
      '--chrome-bg': '#090a0c',
      '--chrome-fg': '#f8f5ef',
      '--chrome-line': '#2a2d33',
      '--chrome-muted': '#a3a39c',
      '--mat': '#111214',
      '--rail': '#090a0c',
      '--rail-ink': '#f8f5ef',
      '--rail-muted': '#a3a39c',
      '--shadow-color': '0 0 0',
      '--mat-glow': 'rgb(72 64 42 / 22%)',
    },
  },
] as const;

export const THEME_PRESETS: readonly ThemePreset[] = THEME_DATA.map((preset) => {
  const rawTokens =
    preset.id === 'light'
      ? RELAY_LIGHT_TOKENS
      : preset.id === 'dark'
        ? RELAY_DARK_TOKENS
        : 'tokens' in preset
          ? preset.tokens
          : undefined;
  const tokens = rawTokens ? withThemeChrome(rawTokens) : undefined;
  return {
    ...preset,
    tokens,
    preview: tokens && preset.id !== 'system' ? previewFromTokens(tokens) : preset.preview,
  };
});

const PRESET_BY_ID = new Map<string, ThemePreset>(
  THEME_PRESETS.map((preset) => [preset.id, preset]),
);

export function isThemePresetId(value: unknown): value is ThemePresetId {
  return typeof value === 'string' && PRESET_BY_ID.has(value);
}

/** 兼容共享设置归一化：接受 3 个基础模式与 9 套独立风格。 */
export function isThemePreference(value: unknown): value is ThemePreference {
  return isThemePresetId(value);
}

export function getThemePreset(id: string): ThemePreset {
  return PRESET_BY_ID.get(id) ?? PRESET_BY_ID.get('system')!;
}

export function resolveThemeAppearance(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ThemeAppearance {
  const mode = getThemePreset(preference).mode;
  if (mode === 'system') return systemPrefersDark ? 'dark' : 'light';
  return mode;
}

export function themeTokensFor(
  preference: ThemePreference,
  resolved: ThemeAppearance,
): ThemeTokenMap {
  const preset = getThemePreset(preference);
  if (preset.tokens) return preset.tokens;
  return resolved === 'dark' ? RELAY_DARK_TOKENS : RELAY_LIGHT_TOKENS;
}
