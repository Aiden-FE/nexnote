import type {
  GlobalSettings,
  GlobalSettingsPatch,
  NetworkProxyConfig,
  VaultSettings,
  VaultSettingsPatch,
} from '../types/settings';

/**
 * Deep-merge a partial patch into settings, discarding explicit `undefined`
 * so structured-cloned IPC payloads never carry present-but-undefined fields.
 * Runtime validation already rejected unknown fields; this only sanitizes values.
 */
export function mergeGlobalPatch(base: GlobalSettings, patch: GlobalSettingsPatch): GlobalSettings {
  const appearance = patch.appearance
    ? { ...base.appearance, ...patch.appearance }
    : base.appearance;
  const updates = patch.updates ? { ...base.updates, ...patch.updates } : base.updates;
  const startup = patch.startup ? { ...base.startup, ...patch.startup } : base.startup;
  const git = patch.git ? { ...base.git, ...patch.git } : base.git;
  const network = patch.network
    ? {
        ...base.network,
        ...patch.network,
        aiProxy: mergeNetworkConfig(base.network.aiProxy, patch.network.aiProxy),
        gitProxy: mergeNetworkConfig(base.network.gitProxy, patch.network.gitProxy),
      }
    : base.network;
  const result: GlobalSettings = {
    ...base,
    appearance: pruneUndefined(appearance),
    updates: pruneUndefined(updates),
    startup: pruneUndefined(startup),
    git: pruneUndefined(git),
    network: pruneUndefined(
      network as unknown as Record<string, unknown>,
    ) as unknown as GlobalSettings['network'],
  };
  // Re-normalize anything the caller may have typed loosely before persisting.
  return {
    ...result,
    appearance: {
      ...result.appearance,
      theme: isTheme(result.appearance.theme) ? result.appearance.theme : base.appearance.theme,
      language:
        result.appearance.language === 'en-US' || result.appearance.language === 'zh-CN'
          ? result.appearance.language
          : base.appearance.language,
      uiFontSize: clampInt(result.appearance.uiFontSize, 10, 24, base.appearance.uiFontSize),
      editorFontSize: clampInt(
        result.appearance.editorFontSize,
        10,
        32,
        base.appearance.editorFontSize,
      ),
    },
    updates: {
      ...result.updates,
      channel:
        result.updates.channel === 'beta' || result.updates.channel === 'alpha'
          ? result.updates.channel
          : 'stable',
    },
    startup: {
      ...result.startup,
      behavior:
        result.startup.behavior === 'welcome' || result.startup.behavior === 'specific-vault'
          ? result.startup.behavior
          : 'restore',
      specificVaultPath:
        typeof result.startup.specificVaultPath === 'string' &&
        result.startup.specificVaultPath.trim()
          ? result.startup.specificVaultPath
          : null,
    },
    network: normalizeNetwork(result.network, base.network),
  };
}

function isNetworkMode(value: unknown): value is 'system' | 'http' | 'https' | 'socks5' | 'off' {
  return (
    value === 'system' ||
    value === 'http' ||
    value === 'https' ||
    value === 'socks5' ||
    value === 'off'
  );
}

function normalizeNetwork(
  raw: GlobalSettings['network'],
  fallback: GlobalSettings['network'],
): GlobalSettings['network'] {
  return {
    mode: isNetworkMode(raw.mode) ? raw.mode : fallback.mode,
    host: typeof raw.host === 'string' && raw.host.trim() ? raw.host.trim() : null,
    port:
      typeof raw.port === 'number' && Number.isFinite(raw.port) && raw.port > 0 && raw.port <= 65535
        ? Math.round(raw.port)
        : null,
    username: typeof raw.username === 'string' && raw.username.trim() ? raw.username.trim() : null,
    password: typeof raw.password === 'string' && raw.password ? raw.password : null,
    bypass: Array.isArray(raw.bypass)
      ? raw.bypass.filter(
          (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0,
        )
      : [],
    applyToAi: raw.applyToAi === true,
    applyToGit: raw.applyToGit === true,
    applyToUpdates: raw.applyToUpdates === true,
    applyToApp: raw.applyToApp === true,
    aiProxy: normalizeNetworkConfig(raw.aiProxy),
    gitProxy: normalizeNetworkConfig(raw.gitProxy),
  };
}

function mergeNetworkConfig(
  current: NetworkProxyConfig | null,
  patch: NetworkProxyConfig | null | undefined,
): NetworkProxyConfig | null {
  if (patch === undefined) return current;
  return patch;
}

function normalizeNetworkConfig(raw: unknown): NetworkProxyConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const config = raw as Partial<NetworkProxyConfig>;
  return {
    mode: isNetworkMode(config.mode) ? config.mode : 'system',
    host: typeof config.host === 'string' && config.host.trim() ? config.host.trim() : null,
    port:
      typeof config.port === 'number' &&
      Number.isFinite(config.port) &&
      config.port > 0 &&
      config.port <= 65535
        ? Math.round(config.port)
        : null,
    username:
      typeof config.username === 'string' && config.username.trim() ? config.username.trim() : null,
    password: typeof config.password === 'string' && config.password ? config.password : null,
    bypass: Array.isArray(config.bypass)
      ? config.bypass.filter(
          (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0,
        )
      : [],
  };
}

export function mergeVaultPatch(base: VaultSettings, patch: VaultSettingsPatch): VaultSettings {
  const editor = patch.editor ? { ...base.editor, ...patch.editor } : base.editor;
  const git = patch.git ? { ...base.git, ...patch.git } : base.git;
  const binary = patch.binary ? { ...base.binary, ...patch.binary } : base.binary;
  const result: VaultSettings = {
    editor: pruneUndefined(editor),
    git: pruneUndefined(git),
    binary: pruneUndefined(binary),
  };
  return {
    editor: {
      ...result.editor,
      autoSaveMs: clampInt(result.editor.autoSaveMs, 100, 10_000, base.editor.autoSaveMs),
      codeTheme: isCodeTheme(result.editor.codeTheme)
        ? result.editor.codeTheme
        : base.editor.codeTheme,
    },
    git: {
      ...result.git,
      commitUserName: sanitizeCommitIdentityField(
        result.git.commitUserName,
        base.git.commitUserName,
      ),
      commitUserEmail: sanitizeCommitIdentityField(
        result.git.commitUserEmail,
        base.git.commitUserEmail,
      ),
      autoCommitIntervalMs: clampInt(
        result.git.autoCommitIntervalMs,
        2_000,
        10 * 60_000,
        base.git.autoCommitIntervalMs,
      ),
      autoSyncIntervalSec: clampInt(
        result.git.autoSyncIntervalSec,
        0,
        24 * 60 * 60,
        base.git.autoSyncIntervalSec,
      ),
      syncStrategy:
        result.git.syncStrategy === 'merge' || result.git.syncStrategy === 'rebase'
          ? result.git.syncStrategy
          : base.git.syncStrategy,
      defaultBranch: sanitizeBranchName(result.git.defaultBranch)
        ? result.git.defaultBranch
        : base.git.defaultBranch,
    },
    binary: {
      ...result.binary,
      maxConcurrentTabs: clampInt(
        result.binary.maxConcurrentTabs,
        1,
        8,
        base.binary.maxConcurrentTabs,
      ),
    },
  };
}

/** Git identity is stored as text for live editing; invalid control characters are rejected. */
function sanitizeCommitIdentityField(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  if (value.includes('\u0000') || value.includes('\n') || value.includes('\r')) return fallback;
  return value;
}

/** Canonical portable accelerator, glyphs/aliases compare equal and modifiers are ordered. */
export function normalizeShortcut(spec: string): string {
  const withoutAnnotation = (spec || '').replace(/（.*?）|\(.*?\)|（[^）]*）/g, '');
  // 展开字形拼接写法：⌘⇧F → Mod + Shift + F
  const expanded = withoutAnnotation.replace(/[⌘⌃⌥⇧]/g, (glyph) => {
    const map: Record<string, string> = {
      '⌘': 'Mod + ',
      '⌃': 'Ctrl + ',
      '⌥': 'Alt + ',
      '⇧': 'Shift + ',
    };
    return map[glyph] ?? '';
  });
  const parts = expanded
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => platformModifierKey(part))
    .filter((part): part is string => part !== null);
  if (parts.length === 0) return '';
  const order = ['Mod', 'Ctrl', 'Alt', 'Shift'];
  const sorted = [...parts].sort((a, b) => {
    const ai = order.indexOf(a);
    const bi = order.indexOf(b);
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || a.localeCompare(b);
  });
  return sorted.join('+');
}

function platformModifierKey(part: string): string | null {
  const key = part.toLowerCase();
  if (key === 'cmd' || key === 'meta' || key === 'command') return 'Mod';
  if (key === 'control') return 'Ctrl';
  if (key === 'option' || key === 'opt') return 'Alt';
  if (key === '⌘') return 'Mod';
  if (key === '⌃' || key === '^') return 'Ctrl';
  if (key === '⌥' || key === '⌫') return 'Alt';
  if (key === '⇧') return 'Shift';
  if (key === 'mod' || key === 'ctrl' || key === 'alt' || key === 'shift') {
    return key.charAt(0).toUpperCase() + key.slice(1);
  }
  const plain = key.replace(/^[⌘⌃⌥⇧]+/, '');
  if (!plain) return null;
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

function pruneUndefined<T extends Record<string, unknown>>(input: T): T {
  const clean = { ...input };
  for (const key of Object.keys(clean)) {
    if (clean[key as keyof T] === undefined) {
      delete clean[key as keyof T];
    }
  }
  return clean;
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

function isTheme(value: unknown): value is GlobalSettings['appearance']['theme'] {
  return value === 'light' || value === 'dark' || value === 'system';
}

function isCodeTheme(value: unknown): value is VaultSettings['editor']['codeTheme'] {
  return value === 'github' || value === 'dracula' || value === 'nord';
}

function sanitizeBranchName(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed !== value) return false;
  if (trimmed.includes('..')) return false;
  if (trimmed.startsWith('/') || trimmed.endsWith('/') || trimmed.endsWith('.')) return false;
  for (const char of trimmed) {
    if (DISALLOWED_BRANCH_CHARS.has(char)) return false;
  }
  return true;
}

const DISALLOWED_BRANCH_CHARS: ReadonlySet<string> = new Set([
  '\u0000',
  '\u0001',
  '\u0002',
  '\u0003',
  '\u0004',
  '\u0005',
  '\u0006',
  '\u0007',
  '\b',
  '\t',
  '\n',
  '\u000b',
  '\f',
  '\r',
  '\u000e',
  '\u000f',
  '\u0010',
  '\u0011',
  '\u0012',
  '\u0013',
  '\u0014',
  '\u0015',
  '\u0016',
  '\u0017',
  '\u0018',
  '\u0019',
  '\u001a',
  '\u001b',
  '\u001c',
  '\u001d',
  '\u001e',
  '\u001f',
  '\u007f',
  ' ',
  '~',
  '^',
  ':',
  '?',
  '*',
  '[',
  ']',
  '\\',
]);
