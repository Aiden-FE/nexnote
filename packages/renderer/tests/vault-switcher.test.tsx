// @vitest-environment happy-dom
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecentVaultEntry, VaultInfo, VaultInspection } from '@nexnote/shared';
import { TopCommandBar } from '../src/shell/TopCommandBar';
import { VaultContext } from '../src/shell/vault-context';
import { OnboardingWizard } from '../src/onboarding/OnboardingWizard';
import { setLanguage } from '../src/lib/i18n';
import { useSettingsStore } from '../src/stores/settings-store';
import { useTabStore } from '../src/stores/tab-store';
import { useUiStore } from '../src/stores/ui-store';

vi.mock('../src/shell/WorkspaceView', async () => {
  const { TopCommandBar } = await import('../src/shell/TopCommandBar');
  return {
    WorkspaceView: ({ onCreateVault }: { onCreateVault?: () => void }) => (
      <div data-testid="test-workspace">
        <TopCommandBar onCreateVault={onCreateVault} />
      </div>
    ),
  };
});
vi.mock('../src/features/ai', () => ({ AiGlobalLayer: () => null }));
vi.mock('../src/hooks/use-settings-effects', () => ({ useSettingsBootstrap: () => undefined }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const current: VaultInfo = {
  root: '/tmp/current-vault',
  name: 'current-vault',
  configPath: '/tmp/current-vault/.nexnote/config.json',
};
const other: VaultInfo = {
  root: '/tmp/other-vault',
  name: 'other-vault',
  configPath: '/tmp/other-vault/.nexnote/config.json',
};
const recents: RecentVaultEntry[] = [
  { path: current.root, name: current.name, lastOpenedAt: 3 },
  { path: other.root, name: other.name, lastOpenedAt: 2 },
];

function inspectDirectory(path: string, isGitRepo = false): VaultInspection {
  return {
    path,
    exists: true,
    isDirectory: true,
    hasNexnote: false,
    isGitRepo,
    isObsidian: false,
    entryCount: isGitRepo ? 4 : 0,
  };
}

const invoke = vi.fn();
let container: HTMLDivElement;
let root: Root | null = null;

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(async () => {
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string, payload?: { path: string }) => {
    if (channel === 'vault:listRecent') return { ok: true, data: recents };
    if (channel === 'vault:open') return { ok: true, data: other };
    if (channel === 'vault:pickDirectory') return { ok: true, data: null };
    if (channel === 'vault:inspect' && payload) {
      return { ok: true, data: inspectDirectory(payload.path) };
    }
    throw new Error(`unexpected IPC ${channel}`);
  });
  (
    window as unknown as {
      nexnote: { invoke: typeof invoke; on(): () => void };
    }
  ).nexnote = { invoke, on: () => () => undefined };
  useSettingsStore.setState({ global: null, vault: null, loading: false, error: null });
  useTabStore.setState({ tabs: [], activeTabId: null });
  useUiStore.setState({ dockVisible: true, compactMode: false, compactDockOpen: false });
  setLanguage('zh-CN');
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
  delete (window as unknown as { nexnote?: unknown }).nexnote;
  setLanguage('zh-CN');
});

async function renderBar(onCreateVault = vi.fn()): Promise<HTMLButtonElement> {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <VaultContext.Provider value={current}>
        <TopCommandBar onCreateVault={onCreateVault} />
      </VaultContext.Provider>,
    );
  });
  const toggle = container.querySelector<HTMLButtonElement>(
    '[data-testid="vault-switcher-toggle"]',
  );
  expect(toggle).not.toBeNull();
  return toggle!;
}

async function openMenu(toggle: HTMLButtonElement): Promise<HTMLElement> {
  await act(async () => {
    toggle.click();
    await Promise.resolve();
    await Promise.resolve();
  });
  await flush();
  const menu = container.querySelector<HTMLElement>('[data-testid="vault-switcher-menu"]');
  expect(menu).not.toBeNull();
  return menu!;
}

function findButton(label: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll('button')).find((button) =>
    button.textContent?.trim().startsWith(label),
  );
  expect(button, `Missing button: ${label}`).toBeDefined();
  return button!;
}

describe('顶栏知识库下拉', () => {
  it('首次点击只打开已有知识库列表，不关闭或切换当前知识库', async () => {
    const toggle = await renderBar();
    expect(toggle.getAttribute('aria-haspopup')).toBe('menu');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toContain('current-vault');

    const menu = await openMenu(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(menu.getAttribute('role')).toBe('menu');
    const options = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[data-testid="vault-switcher-option"]'),
    );
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining('current-vault'),
      expect.stringContaining('other-vault'),
    ]);
    expect(options[0]?.getAttribute('aria-checked')).toBe('true');
    expect(options[1]?.getAttribute('aria-checked')).toBe('false');
    expect(options[0]?.textContent).toContain('当前');
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('vault:listRecent', undefined);
    expect(invoke).not.toHaveBeenCalledWith('vault:close', expect.anything());
    expect(invoke).not.toHaveBeenCalledWith('vault:open', expect.anything());
    expect(document.activeElement).toBe(options[0]);

    // 重新点当前项只是收起菜单，不重新打开 / 关闭。
    await act(async () => options[0]?.click());
    expect(container.querySelector('[data-testid="vault-switcher-menu"]')).toBeNull();
    expect(
      invoke.mock.calls.some(([channel]) => channel === 'vault:open' || channel === 'vault:close'),
    ).toBe(false);
  });

  it('用户显式点击另一知识库后才调用 vault:open；当前知识库不被隐式关闭', async () => {
    const toggle = await renderBar();
    await openMenu(toggle);
    const options = container.querySelectorAll<HTMLButtonElement>(
      '[data-testid="vault-switcher-option"]',
    );
    await act(async () => {
      options[1]?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    await flush();
    const vaultCalls = invoke.mock.calls.filter(([channel]) =>
      String(channel).startsWith('vault:'),
    );
    expect(vaultCalls).toEqual([
      ['vault:listRecent', undefined],
      ['vault:open', { path: other.root }],
    ]);
    expect(container.querySelector('[data-testid="vault-switcher-menu"]')).toBeNull();
  });

  it('新建知识库入口由应用壳打开创建页面；键盘可在列表、新建入口间移动并 Escape 返回', async () => {
    const onCreateVault = vi.fn();
    const toggle = await renderBar(onCreateVault);
    const menu = await openMenu(toggle);
    expect(menu.querySelector('[data-testid="vault-create-entry"]')?.textContent).toBe(
      '添加知识库…',
    );
    const currentOption = menu.querySelector<HTMLButtonElement>(
      '[data-testid="vault-switcher-option"][data-current="true"]',
    )!;

    await act(async () => {
      currentOption.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
      );
    });
    const options = menu.querySelectorAll<HTMLButtonElement>(
      '[data-testid="vault-switcher-option"]',
    );
    expect(document.activeElement).toBe(options[1]);
    await act(async () => {
      options[1]?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(menu.querySelector('[data-testid="vault-create-entry"]'));
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    expect(container.querySelector('[data-testid="vault-switcher-menu"]')).toBeNull();
    expect(document.activeElement).toBe(toggle);

    await openMenu(toggle);
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="vault-create-entry"]')?.click();
    });
    expect(onCreateVault).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="vault-switcher-menu"]')).toBeNull();
    expect(
      invoke.mock.calls.some(([channel]) => channel === 'vault:open' || channel === 'vault:close'),
    ).toBe(false);
  });

  it('工作区和首次启动共用添加知识库向导，返回时保留当前工作区', async () => {
    const App = (await import('../src/App')).default;
    const mount = async (
      startup:
        { mode: 'onboarding'; recent: RecentVaultEntry[] } | { mode: 'ready'; vault: VaultInfo },
    ) => {
      invoke.mockImplementation(async (channel: string) => {
        if (channel === 'vault:getState') return { ok: true, data: startup };
        if (channel === 'vault:listRecent') return { ok: true, data: recents };
        throw new Error(`unexpected IPC ${channel}`);
      });
      await act(async () => {
        root?.unmount();
        root = createRoot(container);
        root.render(<App />);
      });
    };
    const options = ['新建知识库', '打开本地文件夹', '克隆远程仓库'];
    const readOptions = () => options.map((label) => findButton(label).textContent);
    await mount({ mode: 'onboarding', recent: recents });
    const startupOptions = readOptions();
    await mount({ mode: 'ready', vault: current });
    const workspace = container.querySelector('[data-testid="test-workspace"]');
    expect(workspace).not.toBeNull();
    const toggle = container.querySelector<HTMLButtonElement>(
      '[data-testid="vault-switcher-toggle"]',
    )!;
    await openMenu(toggle);
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[data-testid="vault-create-entry"]')?.click(),
    );
    expect(container.querySelector('[data-testid="onboarding"]')).not.toBeNull();
    expect(workspace?.closest('[hidden]')).not.toBeNull();
    expect(readOptions()).toEqual(startupOptions);
    expect(container.querySelector('[data-testid="vault-name-input"]')).toBeNull();

    await act(async () => findButton('克隆远程仓库').click());
    expect(
      container.querySelector('input[placeholder="https://github.com/owner/repo.git"]'),
    ).not.toBeNull();
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="返回"]')?.click(),
    );
    expect(readOptions()).toEqual(startupOptions);

    const back = container.querySelector<HTMLButtonElement>('[aria-label="返回当前知识库"]');
    expect(back).not.toBeNull();
    await act(async () => back?.click());
    expect(container.querySelector('[data-testid="onboarding"]')).toBeNull();
    expect(container.querySelector('[data-testid="test-workspace"]')).toBe(workspace);
    expect(workspace?.closest('[hidden]')).toBeNull();
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([
      'vault:getState',
      'vault:getState',
      'vault:listRecent',
      'vault:listRecent',
    ]);
  });

  it('进入空白库创建表单后，仍由用户手动选择位置', async () => {
    const onDismiss = vi.fn();
    await act(async () => {
      root = createRoot(container);
      root.render(
        <StrictMode>
          <OnboardingWizard
            recent={recents}
            onRecentsChanged={() => undefined}
            onDismiss={onDismiss}
          />
        </StrictMode>,
      );
    });
    await flush();
    await act(async () => findButton('新建知识库').click());
    expect(container.querySelector('[data-testid="vault-name-input"]')).not.toBeNull();
    expect(container.textContent).toContain('新建知识库');
    const createButton = container.querySelector<HTMLButtonElement>(
      '[data-testid="create-vault-button"]',
    );
    expect(createButton?.disabled).toBe(true);
    const pickerCalls = () =>
      invoke.mock.calls.filter(([channel]) => channel === 'vault:pickDirectory');
    expect(pickerCalls()).toHaveLength(0);

    const pickLocation = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === '选择位置…',
    );
    expect(pickLocation).toBeDefined();
    await act(async () => pickLocation?.click());
    expect(pickerCalls()).toHaveLength(1);
    expect(createButton?.disabled).toBe(true);

    invoke.mockResolvedValueOnce({ ok: true, data: '/tmp/vaults' });
    await act(async () => pickLocation?.click());
    expect(pickerCalls()).toHaveLength(2);
    expect(container.textContent).toContain('/tmp/vaults');
    expect(createButton?.disabled).toBe(false);

    const back = container.querySelector<HTMLButtonElement>('[aria-label="返回"]');
    expect(back).not.toBeNull();
    await act(async () => back?.click());
    expect(findButton('克隆远程仓库')).toBeDefined();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it.each([true, false])('打开本地文件夹：已有 Git = %s', async (isGitRepo) => {
    const path = other.root;
    invoke
      .mockResolvedValueOnce({ ok: true, data: path })
      .mockResolvedValueOnce({ ok: true, data: inspectDirectory(path, isGitRepo) });
    await act(async () => {
      root = createRoot(container);
      root.render(<OnboardingWizard recent={[]} onRecentsChanged={() => undefined} />);
    });
    await act(async () => findButton('打开本地文件夹').click());
    expect(invoke.mock.calls.slice(0, 2)).toEqual([
      ['vault:pickDirectory', undefined],
      ['vault:inspect', { path }],
    ]);
    if (isGitRepo) {
      expect(invoke.mock.calls.slice(2)).toEqual([['vault:open', { path }]]);
    } else {
      expect(invoke).toHaveBeenCalledTimes(2);
      expect(container.querySelector('[data-testid="git-init-confirmation"]')).not.toBeNull();
      await act(async () => findButton('初始化 Git 并打开').click());
      expect(invoke.mock.calls.slice(2)).toEqual([['vault:open', { path, initGit: true }]]);
    }
  });

  it('在新建页选中已有 Git 仓库后，确认时打开仓库本身而非创建子目录', async () => {
    const wiki = 'C:\\fixtures\\wiki';
    invoke.mockImplementation(async (channel: string) => {
      switch (channel) {
        case 'vault:pickDirectory':
          return { ok: true, data: wiki };
        case 'vault:inspect':
          return { ok: true, data: inspectDirectory(wiki, true) };
        case 'vault:open':
          return { ok: true, data: { ...other, root: wiki } };
        case 'vault:create':
          return {
            ok: false,
            error: `EPERM: operation not permitted, mkdir '${wiki}\\我的知识库'`,
          };
        default:
          throw new Error(`unexpected IPC ${channel}`);
      }
    });
    await act(async () => {
      root = createRoot(container);
      root.render(<OnboardingWizard recent={[]} onRecentsChanged={() => undefined} />);
    });
    await act(async () => findButton('新建知识库').click());
    const pickLocation = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === '选择位置…',
    );
    expect(pickLocation).toBeDefined();
    await act(async () => pickLocation?.click());
    expect(invoke.mock.calls.some(([channel]) => channel === 'vault:open')).toBe(false);

    const submit = container.querySelector<HTMLButtonElement>(
      '[data-testid="open-existing-vault-button"], [data-testid="create-vault-button"]',
    );
    expect(submit?.disabled).toBe(false);
    expect(submit?.textContent).toBe('打开已有知识库');
    await act(async () => submit?.click());
    expect(container.querySelector('[data-testid="onboarding-error"]')).toBeNull();
    expect(container.querySelector('[data-testid="vault-name-input"]')).toBeNull();
    expect(container.querySelector('[data-testid="create-vault-button"]')).toBeNull();
    expect(invoke.mock.calls).toEqual([
      ['vault:pickDirectory', undefined],
      ['vault:inspect', { path: wiki }],
      ['vault:open', { path: wiki }],
    ]);
  });

  it('顶栏设置使用可立即理解的齿轮 Settings 图标', async () => {
    await renderBar();
    const settings = container.querySelector<HTMLButtonElement>('[data-testid="shell-settings"]');
    expect(settings?.getAttribute('aria-label')).toBe('打开设置');
    const icon = settings?.querySelector('svg');
    expect(icon?.getAttribute('class')).toContain('lucide-settings');
    expect(icon?.getAttribute('class')).not.toContain('settings-2');
  });
});
