// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultGlobalSettings, type GlobalSettings } from '@nexnote/shared';
import { ThemeGallery } from '../src/features/settings/ThemeGallery';
import { ThemeProvider } from '../src/theme/ThemeProvider';
import { useSettingsStore } from '../src/stores/settings-store';
import { useThemeStore } from '../src/theme/theme-store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;
let globalSettings: GlobalSettings;
const originalMatchMedia = window.matchMedia;

function setSystemDark(dark: boolean): void {
  for (const listener of mediaListeners) listener({ matches: dark } as MediaQueryListEvent);
}
let mediaListeners: Array<(event: MediaQueryListEvent) => void> = [];

function installBridge(): void {
  (window as unknown as { nexnote: unknown }).nexnote = {
    invoke: vi.fn((channel: string, payload?: unknown) => {
      if (channel === 'settings:getAll') return Promise.resolve({ ok: true, data: globalSettings });
      if (channel === 'settings:setGlobal') {
        const patch = (payload as { patch: { appearance?: Partial<GlobalSettings['appearance']> } })
          .patch;
        globalSettings = {
          ...globalSettings,
          appearance: { ...globalSettings.appearance, ...patch.appearance },
        };
        return Promise.resolve({ ok: true, data: globalSettings });
      }
      return Promise.resolve({ ok: true, data: null });
    }),
    on: () => () => undefined,
  };
}

async function mount(): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ThemeProvider>
        <ThemeGallery />
      </ThemeProvider>,
    );
    await Promise.resolve();
  });
}

beforeEach(() => {
  mediaListeners = [];
  globalSettings = defaultGlobalSettings();
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: (_event: string, listener: (event: MediaQueryListEvent) => void) => {
      mediaListeners.push(listener);
    },
    removeEventListener: (_event: string, listener: (event: MediaQueryListEvent) => void) => {
      mediaListeners = mediaListeners.filter((candidate) => candidate !== listener);
    },
  })) as unknown as typeof window.matchMedia;
  useSettingsStore.setState({ global: null, vault: null, loading: false, error: null });
  installBridge();
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
  useSettingsStore.setState({ global: null, vault: null, loading: false, error: null });
  window.matchMedia = originalMatchMedia;
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-theme-preset');
});

async function loadGlobal(): Promise<void> {
  await act(async () => {
    await useSettingsStore.getState().loadGlobal();
  });
  await mount();
}

function card(id: string): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>(`[data-testid="theme-choice-${id}"]`);
}

describe('05 · 设置 → 外观 → 主题库', () => {
  it('渲染 12 张语义单选卡：3 基础模式 + 9 套独立风格', async () => {
    await loadGlobal();
    expect(container.querySelectorAll('[role="radio"]')).toHaveLength(12);
    expect(container.querySelectorAll('.nx-theme-choice.is-base')).toHaveLength(3);
    expect(container.querySelectorAll('.nx-theme-choice:not(.is-base)')).toHaveLength(9);
    expect(container.textContent).toContain('共 12 套');
    expect(card('system')?.getAttribute('aria-checked')).toBe('true');
    expect(card('parchment')?.getAttribute('data-theme-id')).toBe('parchment');
  });

  it('点击风格卡会持久化主题，并通过唯一 Provider 立即应用全部令牌', async () => {
    await loadGlobal();
    await act(async () => {
      card('parchment')?.click();
    });
    expect(globalSettings.appearance.theme).toBe('parchment');
    expect(useSettingsStore.getState().global?.appearance.theme).toBe('parchment');
    expect(document.documentElement.dataset.themePreset).toBe('parchment');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.getPropertyValue('--nx-accent')).toBe('#95462d');
    expect(document.documentElement.style.getPropertyValue('--nx-chrome-bg')).toBe('#f0e6d2');
    expect(document.documentElement.style.getPropertyValue('--nx-chrome-fg')).toBe('#30261a');
    expect(document.documentElement.style.getPropertyValue('--nx-rail')).toBe('#f0e6d2');
    expect(
      card('parchment')
        ?.querySelector<HTMLElement>('.nx-theme-swatch')
        ?.style.getPropertyValue('--sw-rail'),
    ).toBe('#f0e6d2');
    expect(card('parchment')?.getAttribute('aria-checked')).toBe('true');
    expect(card('system')?.getAttribute('aria-checked')).toBe('false');

    await act(async () => {
      card('cobalt')?.click();
    });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--nx-chrome-bg')).toBe('#112a3b');
    expect(document.documentElement.style.getPropertyValue('--nx-chrome-fg')).toBe('#e8f3fb');
    expect(useThemeStore.getState().resolved).toBe('dark');
  });

  it('radiogroup 方向键移动选择并把焦点交给下一张卡', async () => {
    await loadGlobal();
    await act(async () => {
      card('parchment')?.click();
    });
    await act(async () => {
      card('parchment')?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
    });
    expect(globalSettings.appearance.theme).toBe('mist');
    expect(document.activeElement).toBe(card('mist'));
    expect(card('mist')?.getAttribute('aria-checked')).toBe('true');
  });

  it('跟随系统会随 OS 亮暗偏好变化重算，不是一次性快照', async () => {
    await loadGlobal();
    expect(document.documentElement.dataset.theme).toBe('light');
    await act(async () => setSystemDark(true));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.themePreset).toBe('system');
    await act(async () => setSystemDark(false));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('en-US 的名称与描述来自消息目录，没有中文残留', async () => {
    globalSettings = {
      ...globalSettings,
      appearance: { ...globalSettings.appearance, language: 'en-US' },
    };
    await loadGlobal();
    const { setLanguage } = await import('../src/lib/i18n');
    await act(async () => setLanguage('en-US'));
    await act(async () => {
      root?.render(
        <ThemeProvider>
          <ThemeGallery />
        </ThemeProvider>,
      );
    });
    expect(container.textContent).toContain('Parchment');
    expect(container.textContent).toContain('Graphite');
    expect(container.textContent).not.toMatch(/[\u4e00-\u9fff]/);
    const { setLanguage: resetLanguage } = await import('../src/lib/i18n');
    resetLanguage('zh-CN');
  });
});
