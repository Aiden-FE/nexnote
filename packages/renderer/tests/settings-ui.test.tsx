// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  defaultGlobalSettings,
  defaultVaultSettings,
  type SettingSearchEntry,
} from '@nexnote/shared';
import '../src/features/settings';
import { SettingsPage } from '../src/pages/SettingsPage';
import { UpdateSettingsSection } from '../src/features/settings/update-section';
import { useSettingsNav } from '../src/lib/open-settings';
import { subscribeSettingsChanges, useSettingsStore } from '../src/stores/settings-store';
import { setLanguage } from '../src/lib/i18n';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function tick(ms = 0): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function installBridge(mock?: Record<string, unknown>) {
  const listeners: Record<string, Set<(p: unknown) => void>> = {};
  const invokeSpy = vi.fn((channel: string, payload?: unknown) => {
    const handler = mock?.[channel];
    if (typeof handler === 'function') return handler(payload);
    if (channel in (mock ?? {}))
      return Promise.resolve({
        ok: true,
        data: (mock as Record<string, unknown>)[channel],
      } as const);
    // 默认响应
    if (channel === 'settings:getAll')
      return Promise.resolve({ ok: true, data: defaultGlobalSettings() } as const);
    if (channel === 'settings:search')
      return Promise.resolve({ ok: true, data: [] as SettingSearchEntry[] } as const);
    if (channel === 'settings:setShortcuts') {
      const payload = payload as { shortcuts: unknown };
      return Promise.resolve({ ok: true, data: payload.shortcuts } as const);
    }
    if (channel === 'app:getInfo') {
      return Promise.resolve({
        ok: true,
        data: {
          version: '0.0.0-test',
          platform: 'test',
          arch: 'arm64',
          isPackaged: false,
          electronVersion: '30.0.0',
        },
      } as const);
    }
    if (channel === 'app:getUpdateSettings') {
      return Promise.resolve({
        ok: true,
        data: { channel: 'stable', autoDownload: true, checkOnLaunch: true },
      } as const);
    }
    return Promise.resolve({ ok: true, data: null } as const);
  });
  (window as unknown as { nexnote: unknown }).nexnote = {
    invoke: invokeSpy,
    on: (channel: string, cb: (payload: unknown) => void) => {
      const set = listeners[channel] ?? new Set();
      set.add(cb);
      listeners[channel] = set;
      return () => set.delete(cb);
    },
  };
  const emit = (channel: string, payload: unknown) =>
    listeners[channel]?.forEach((cb) => cb(payload));
  return { invokeSpy, emit };
}

beforeEach(() => {
  useSettingsNav.setState({ activeId: null });
  useSettingsStore.setState({ global: null, vault: null, loading: false, error: null });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  setLanguage('zh-CN');
});

async function mountAndLoad(): Promise<void> {
  await act(async () => {
    root.render(<SettingsPage />);
    await tick(50);
  });
}

describe('更新设置', () => {
  it('renders app-owned update UI in en-US without CJK residue', async () => {
    setLanguage('en-US');
    const { emit } = installBridge();
    await act(async () => {
      root.render(<UpdateSettingsSection />);
      await tick(20);
    });
    await act(async () => {
      emit('app:updateStatus', {
        status: 'available',
        message: 'New version 1.2.3 available',
        version: '1.2.3',
        channel: 'stable',
        progress: 42,
      });
      await tick(0);
    });
    expect(container.textContent).toContain('App updates');
    expect(container.textContent).toContain('Version 1.2.3');
    expect(container.querySelector('[aria-label="Download progress 42%"]')).not.toBeNull();
    expect(container.textContent).not.toMatch(/[一-鿿]/);
  });

  it('错误状态显示区分检查与下载的恢复路径', async () => {
    const { emit } = installBridge();
    await act(async () => {
      root.render(<UpdateSettingsSection />);
      await tick(20);
    });
    await act(async () => {
      emit('app:updateStatus', {
        status: 'error',
        message: '下载失败',
        channel: 'stable',
        retry: 'download',
      });
      await tick(0);
    });
    expect(container.textContent).toContain('重试下载');
    expect(container.textContent).toContain('下载失败，可重试下载。');
    await act(async () => {
      emit('app:updateStatus', {
        status: 'error',
        message: '检查失败',
        channel: 'stable',
        retry: 'check',
      });
      await tick(0);
    });
    expect(container.textContent).toContain('重新检查');
    expect(container.textContent).toContain('检查失败，可重新检查更新。');
  });

  it('从主进程加载更新设置并显示单一权威', async () => {
    const { invokeSpy } = installBridge();
    await act(async () => {
      root.render(<UpdateSettingsSection />);
      await tick(20);
    });
    expect(container.querySelector('[data-testid="update-settings"]')).toBeTruthy();
    expect(invokeSpy).toHaveBeenCalledWith('app:getUpdateSettings', undefined);
    expect(container.textContent).toContain('所有更新设置保存在主进程');
  });
});

describe('DEV-072 独立代理设置', () => {
  it('renders settings core sections in en-US without CJK residue', async () => {
    setLanguage('en-US');
    installBridge();
    await mountAndLoad();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-network"]')?.click();
      await tick(10);
    });
    expect(container.textContent).toContain('Network');
    expect(container.textContent).not.toMatch(/[一-鿿]/);
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-editor"]')?.click();
      await tick(10);
    });
    expect(container.textContent).not.toMatch(/[一-鿿]/);
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-git"]')?.click();
      await tick(10);
    });
    expect(container.textContent).not.toMatch(/[一-鿿]/);
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-shortcuts"]')?.click();
      await tick(10);
    });
    expect(container.textContent).toContain('Shortcuts');
    expect(container.textContent).not.toMatch(/[一-鿿]/);
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-about"]')?.click();
      await tick(10);
    });
    expect(container.textContent).not.toMatch(/[一-鿿]/);
  });

  it('保存网络代理绕过主机列表', async () => {
    const { invokeSpy } = installBridge();
    await mountAndLoad();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-network"]')?.click();
      await tick(10);
    });

    const bypass = container.querySelector<HTMLInputElement>(
      'input[placeholder="localhost, .example.com"]',
    );
    expect(bypass).toBeTruthy();
    await act(async () => {
      typeInto(bypass!, 'localhost, .example.com');
      await tick(10);
    });
    const patches = invokeSpy.mock.calls
      .filter(([channel]) => channel === 'settings:setGlobal')
      .map(
        ([, payload]) =>
          (
            payload as {
              patch: { network: Partial<ReturnType<typeof defaultGlobalSettings>['network']> };
            }
          ).patch.network,
      );
    expect(patches.at(-1)?.bypass).toEqual(['localhost', '.example.com']);
  });

  it('四个产品级网络场景默认关闭，并可独立开启更新与应用会话', async () => {
    const base = defaultGlobalSettings();
    const { invokeSpy } = installBridge({
      'settings:setGlobal': (payload) => {
        const patch = (payload as { patch: { network?: Partial<typeof base.network> } }).patch;
        return {
          ok: true,
          data: { ...base, ...patch, network: { ...base.network, ...patch.network } },
        };
      },
    });
    await mountAndLoad();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-network"]')?.click();
      await tick(10);
    });

    for (const label of ['代理 AI 请求', '代理 Git 操作', '代理应用更新', '代理应用会话']) {
      expect(
        container
          .querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)
          ?.getAttribute('aria-checked'),
      ).toBe('false');
    }

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="代理应用更新"]')?.click();
      await tick(10);
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="代理应用会话"]')?.click();
      await tick(10);
    });
    const patches = invokeSpy.mock.calls
      .filter(([channel]) => channel === 'settings:setGlobal')
      .map(
        ([, payload]) =>
          (
            payload as {
              patch: { network: Partial<ReturnType<typeof defaultGlobalSettings>['network']> };
            }
          ).patch.network,
      );
    expect(patches).toEqual([{ applyToUpdates: true }, { applyToApp: true }]);
  });

  it('可以启用 AI 与 Git 的独立代理配置', async () => {
    let current = defaultGlobalSettings();
    const { invokeSpy } = installBridge({
      'settings:setGlobal': (payload) => {
        const patch = (payload as { patch: { network?: Partial<typeof current.network> } }).patch;
        current = {
          ...current,
          ...patch,
          network: { ...current.network, ...patch.network },
        };
        return { ok: true, data: current };
      },
    });
    await mountAndLoad();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-network"]')?.click();
      await tick(10);
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="代理 AI 请求"]')?.click();
      await tick(20);
    });
    expect(container.querySelector<HTMLButtonElement>('[aria-label="AI 独立代理"]')).not.toBeNull();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="AI 独立代理"]')?.click();
      await tick(20);
    });
    expect(container.textContent).toContain('AI 代理模式');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="代理 Git 操作"]')?.click();
      await tick(20);
    });
    expect(
      container.querySelector<HTMLButtonElement>('[aria-label="Git 独立代理"]'),
    ).not.toBeNull();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="Git 独立代理"]')?.click();
      await tick(20);
    });
    expect(container.textContent).toContain('Git 代理模式');
    const patches = invokeSpy.mock.calls
      .filter(([channel]) => channel === 'settings:setGlobal')
      .map(
        ([, payload]) =>
          (payload as { patch: { network: Partial<typeof base.network> } }).patch.network,
      );
    expect(patches.find((patch) => patch.aiProxy)?.aiProxy?.mode).toBe('system');
    expect(patches.find((patch) => patch.gitProxy)?.gitProxy?.mode).toBe('system');
  });
});

describe('SettingsPage 搜索', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('渲染搜索输入框（可访问）', async () => {
    installBridge();
    await act(async () => {
      root.render(<SettingsPage />);
      await vi.advanceTimersByTimeAsync(100);
    });
    const input = container.querySelector<HTMLInputElement>(
      '[data-testid="settings-search-input"]',
    );
    expect(input).toBeTruthy();
    expect(input?.getAttribute('aria-label')).toBe('搜索设置');
    expect(input?.type).toBe('search');
  });

  it('输入查询后调用 settings:search 并展示结果', async () => {
    const entries: SettingSearchEntry[] = [
      {
        id: 'appearance.theme',
        sectionId: 'general',
        titleKey: 'settings.search.appearance.theme',
        keywords: ['theme'],
        scope: 'global',
      },
      {
        id: 'shortcuts.list',
        sectionId: 'shortcuts',
        titleKey: 'settings.search.shortcuts.list',
        keywords: ['shortcut'],
        scope: 'global',
      },
    ];
    const { invokeSpy } = installBridge({ 'settings:search': entries });
    await act(async () => {
      root.render(<SettingsPage />);
      await vi.advanceTimersByTimeAsync(100);
    });
    const input = container.querySelector<HTMLInputElement>(
      '[data-testid="settings-search-input"]',
    )!;
    // 直接设置 React 状态的代理：触发输入事件 + 推进时间
    await act(async () => {
      typeInto(input, '主题');
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(invokeSpy).toHaveBeenCalledWith('settings:search', { query: '主题' });
    const results = container.querySelector('[data-testid="settings-search-results"]');
    expect(results).toBeTruthy();
    expect(results?.textContent).toContain('主题');
    expect(results?.textContent).toContain('快捷键');
  });

  it('空查询不展示结果区；无结果时展示空状态', async () => {
    installBridge();
    await act(async () => {
      root.render(<SettingsPage />);
      await vi.advanceTimersByTimeAsync(100);
    });
    // 初始空查询不展示结果区
    expect(container.querySelector('[data-testid="settings-search-results"]')).toBeFalsy();
    const input = container.querySelector<HTMLInputElement>(
      '[data-testid="settings-search-input"]',
    )!;
    await act(async () => {
      typeInto(input, 'zzzznoresult');
      await vi.advanceTimersByTimeAsync(200);
    });
    const results = container.querySelector('[data-testid="settings-search-results"]');
    expect(results?.textContent).toContain('没有找到');
  });

  it('搜索失败时展示错误提示', async () => {
    installBridge({
      'settings:search': () => Promise.reject(new Error('boom')),
    });
    await act(async () => {
      root.render(<SettingsPage />);
      await vi.advanceTimersByTimeAsync(100);
    });
    const input = container.querySelector<HTMLInputElement>(
      '[data-testid="settings-search-input"]',
    )!;
    await act(async () => {
      typeInto(input, 'x');
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
  });

  it('点击搜索结果跳转到对应分区', async () => {
    const entries: SettingSearchEntry[] = [
      {
        id: 'shortcuts.list',
        sectionId: 'shortcuts',
        title: '快捷键',
        keywords: ['shortcut'],
        scope: 'global',
      },
    ];
    installBridge({ 'settings:search': entries });
    await act(async () => {
      root.render(<SettingsPage />);
      await vi.advanceTimersByTimeAsync(100);
    });
    const input = container.querySelector<HTMLInputElement>(
      '[data-testid="settings-search-input"]',
    )!;
    await act(async () => {
      typeInto(input, 'shortcut');
      await vi.advanceTimersByTimeAsync(200);
    });
    const result = container.querySelector<HTMLButtonElement>(
      '[data-testid="settings-search-result-shortcuts.list"]',
    );
    expect(result).toBeTruthy();
    await act(async () => {
      result!.click();
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(container.querySelector('[data-testid="settings-section-shortcuts"]')).toBeTruthy();
  });
});

describe('术语统一「知识库」（DEV-021）', () => {
  it('常规分区用户可见文案不含 vault / Vault 字样', async () => {
    installBridge();
    await mountAndLoad();
    const navBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="settings-nav-general"]',
    )!;
    await act(async () => {
      navBtn.click();
      await tick(20);
    });
    const copy = container.textContent ?? '';
    expect(copy, copy).not.toMatch(/vault/i);
    expect(copy).toContain('恢复上次知识库');
    expect(copy).toContain('打开特定知识库');
  });

  it('关于分区数据说明改称知识库目录', async () => {
    installBridge();
    await mountAndLoad();
    const navBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="settings-nav-about"]',
    )!;
    await act(async () => {
      navBtn.click();
      await tick(20);
    });
    const copy = container.textContent ?? '';
    expect(copy).toContain('所有数据保存在本地知识库目录中。');
    expect(copy).not.toMatch(/vault/i);
  });
});

describe('快捷键设置可编辑', () => {
  async function openShortcuts(): Promise<void> {
    await mountAndLoad();
    const navBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="settings-nav-shortcuts"]',
    )!;
    await act(async () => {
      navBtn.click();
      await tick(20);
    });
  }

  it('每个快捷键行都有输入框和启停切换开关', async () => {
    installBridge();
    await openShortcuts();
    const inputs = container.querySelectorAll('[id^="shortcut-"]');
    expect(inputs.length).toBeGreaterThan(0);
    const toggles = container.querySelectorAll('[role="switch"]');
    expect(toggles.length).toBe(inputs.length);
  });

  it('点击开关切换禁用状态并通过 settings:setShortcuts 保存', async () => {
    const { invokeSpy } = installBridge();
    await openShortcuts();
    const firstToggle = container.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await act(async () => {
      firstToggle.click();
      await tick(20);
    });
    expect(invokeSpy).toHaveBeenCalledWith(
      'settings:setShortcuts',
      expect.objectContaining({
        shortcuts: expect.arrayContaining([
          expect.objectContaining({ commandId: 'app.palette', disabled: true }),
        ]),
      }),
    );
  });

  it('保留导入/导出按钮', async () => {
    installBridge();
    await openShortcuts();
    const buttons = Array.from(container.querySelectorAll('button')).map(
      (b) => b.textContent?.trim() ?? '',
    );
    expect(buttons.some((t) => t.includes('导入'))).toBe(true);
    expect(buttons.some((t) => t.includes('导出'))).toBe(true);
  });

  it('settings:changed 事件同步到 settings store', async () => {
    const { emit } = installBridge();
    const unsubscribe = subscribeSettingsChanges();
    await mountAndLoad();
    const before = useSettingsStore.getState().global;
    expect(before).toBeTruthy();
    await act(async () => {
      const next = defaultGlobalSettings();
      next.git.useSystemGit = true;
      emit('settings:changed', { global: next, vault: null });
      await tick(0);
    });
    expect(useSettingsStore.getState().global?.git.useSystemGit).toBe(true);
    unsubscribe();
  });
});
describe('DEV-066 设置页 Toggle 视觉修复', () => {
  async function openShortcuts(): Promise<void> {
    await mountAndLoad();
    const navBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="settings-nav-shortcuts"]',
    )!;
    await act(async () => {
      navBtn.click();
      await tick(20);
    });
  }

  it('开关轨道约束 thumb 不外溢：轨道 overflow-hidden，thumb 深色模式下可读（bg-background）', async () => {
    installBridge();
    await openShortcuts();
    const toggle = container.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(toggle.className).toContain('overflow-hidden');
    const thumb = toggle.querySelector('span[aria-hidden="true"]')!;
    expect(thumb).toBeTruthy();
    expect(thumb.className).toContain('bg-background');
    expect(thumb.className).toContain('shadow-sm');
  });

  it('保留 role=switch 与 aria-checked 语义，点击触发 setShortcuts 持久化', async () => {
    const { invokeSpy } = installBridge();
    await openShortcuts();
    const toggle = container.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(toggle.getAttribute('role')).toBe('switch');
    expect(toggle.hasAttribute('aria-checked')).toBe(true);
    await act(async () => {
      toggle.click();
      await tick(20);
    });
    expect(invokeSpy).toHaveBeenCalledWith(
      'settings:setShortcuts',
      expect.objectContaining({ shortcuts: expect.any(Array) }),
    );
  });
});

describe('设置归属整理', () => {
  function aiStateMock(translationTargetLanguage: string) {
    return {
      profiles: [],
      defaultProfileId: null,
      features: { writing: null, translation: null, chat: null, embedding: null },
      translationTargetLanguage,
      needsOnboarding: false,
      setupPromptDismissed: true,
      embeddingFingerprint: null,
      embeddingGeneration: 0,
    };
  }

  it('翻译默认目标语言渲染在常规分区并通过 ai:translation:setTargetLanguage 持久化', async () => {
    const { invokeSpy } = installBridge({
      'ai:getState': aiStateMock('English'),
      'ai:translation:setTargetLanguage': () => ({
        ok: true,
        data: aiStateMock('日本語'),
      }),
    });
    await mountAndLoad();
    const target = container.querySelector<HTMLSelectElement>(
      '[data-testid="ai-translation-target-language"]',
    );
    expect(target).not.toBeNull();
    expect(target?.value).toBe('English');
    await act(async () => {
      target!.value = '日本語';
      target!.dispatchEvent(new Event('change', { bubbles: true }));
      await tick(20);
    });
    expect(invokeSpy).toHaveBeenCalledWith('ai:translation:setTargetLanguage', {
      targetLanguage: '日本語',
    });
  });

  it('常规分区不再包含更新设置，唯一入口在更新分区', async () => {
    installBridge();
    await mountAndLoad();
    expect(container.textContent).not.toContain('更新通道');
    expect(container.textContent).not.toContain('自动下载更新');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-updates"]')?.click();
      await tick(10);
    });
    expect(container.textContent).toContain('更新通道');
  });

  it('Git 分区未打开知识库时仍显示全局「使用系统 Git」开关', async () => {
    const base = defaultGlobalSettings();
    const { invokeSpy } = installBridge({
      'settings:setGlobal': (payload) => {
        const patch = (payload as { patch: Partial<typeof base> }).patch;
        return { ok: true, data: { ...base, ...patch, git: { ...base.git, ...patch.git } } };
      },
    });
    await mountAndLoad();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-git"]')?.click();
      await tick(10);
    });
    expect(container.textContent).toContain('使用系统 Git');
    expect(container.textContent).toContain('尚未打开知识库');
    const toggle = container.querySelector<HTMLButtonElement>('[aria-label="使用系统 Git"]')!;
    expect(toggle).not.toBeNull();
    await act(async () => {
      toggle.click();
      await tick(10);
    });
    expect(invokeSpy).toHaveBeenCalledWith('settings:setGlobal', {
      patch: { git: { useSystemGit: true } },
    });
  });

  it('Git 分区可保存当前知识库的提交用户名和邮箱', async () => {
    const base = defaultVaultSettings();
    let current = base;
    const { invokeSpy } = installBridge({
      'settings:getVault': () => Promise.resolve({ ok: true, data: current }),
      'settings:setVault': (payload) => {
        const patch = (payload as { patch: { git?: Partial<typeof base.git> } }).patch;
        current = { ...current, git: { ...current.git, ...patch.git } };
        return Promise.resolve({ ok: true, data: current });
      },
    });
    await mountAndLoad();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-git"]')?.click();
      await tick(10);
    });

    const name = container.querySelector<HTMLInputElement>('input[aria-label="提交用户名"]');
    expect(name).not.toBeNull();
    await act(async () => {
      typeInto(name!, 'Alice Example');
      await tick(10);
    });
    const email = container.querySelector<HTMLInputElement>('input[aria-label="提交邮箱"]');
    expect(email).not.toBeNull();
    await act(async () => {
      typeInto(email!, 'alice@example.com');
      await tick(10);
    });

    expect(invokeSpy).toHaveBeenCalledWith('settings:setVault', {
      patch: { git: { commitUserName: 'Alice Example' } },
    });
    expect(invokeSpy).toHaveBeenCalledWith('settings:setVault', {
      patch: { git: { commitUserEmail: 'alice@example.com' } },
    });
  });
});
