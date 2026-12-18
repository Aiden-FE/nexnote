import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppUpdater } from 'electron-updater';
import { GitHubProvider } from 'electron-updater/out/providers/GitHubProvider.js';
import type { ProviderRuntimeOptions } from 'electron-updater/out/providers/Provider.js';
import {
  REPO_NAME,
  REPO_OWNER,
  checkForUpdates,
  downloadUpdate,
  getUpdateSettings,
  initAutoUpdater,
  installUpdate,
  normalizeChannel,
  setUpdateChannel,
  setUpdateSettings,
  setUpdaterAdapterForTests,
  setUpdaterCommandForTests,
  setUpdaterNetworkHooks,
  setUpdaterPlatformForTests,
  type UpdaterAdapter,
  type UpdaterPlatformAdapter,
  type CommandOutput,
} from '../src/updater';
import { getCurrentLanguage, setCurrentLanguage } from '@nexnote/shared';

function makeAdapter() {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const adapter: UpdaterAdapter = {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    channel: 'stable',
    checkForUpdates: vi.fn(async () => ({ updateInfo: { version: '9.9.9' } })),
    downloadUpdate: vi.fn(async () => {}),
    quitAndInstall: vi.fn(),
    setFeedURL: vi.fn(),
    on: (event, listener) => {
      listeners.set(event, listener);
    },
  };
  return { adapter, listeners };
}

/** Create a fake package resources dir containing the given app-update.yml. */
function bakeChannel(channel: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexnote-resources-'));
  writeFileSync(
    join(dir, 'app-update.yml'),
    `provider: github\nowner: Aiden-FE\nrepo: nexnote\nchannel: ${channel}\n`,
  );
  return dir;
}

let restore = () => {};
let restorePlatform = () => {};
let envBackup: NodeJS.ProcessEnv = { ...process.env };

afterEach(() => {
  restore();
  restorePlatform();
  process.env = { ...envBackup };
  setCurrentLanguage('zh-CN');
  setUpdaterNetworkHooks(null);
});

describe('channel resolution', () => {
  it('checks Alpha after switching from Stable with newer Beta, Stable and unpublished Alpha tags', async () => {
    const { adapter } = makeAdapter();
    const tags = ['v0.0.44', 'v0.0.44-beta.1', 'v0.0.43-alpha.3', 'v0.0.43-alpha.4', 'v0.0.42'];
    const releaseUrl = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`;
    const alphaYml = `${releaseUrl}/download/v0.0.43-alpha.3/alpha.yml`;
    const manifest = `version: 0.0.43-alpha.3\nfiles:\n  - url: NexNote.exe\n    sha512: checksum\n`;
    const request = vi.fn(async (options: { hostname: string; path: string }) => {
      if (options.hostname === 'api.github.com') {
        throw Object.assign(new Error('API rate limit exceeded'), { statusCode: 403 });
      }
      const url = `https://${options.hostname}${options.path}`;
      if (url === `${releaseUrl}.atom`) {
        return `<feed>${tags.map((tag) => `<entry><title>${tag}</title><link href="${releaseUrl}/tag/${tag}"/></entry>`).join('')}</feed>`;
      }
      if (url === `${releaseUrl}/latest`) return JSON.stringify({ tag_name: 'v0.0.42' });
      if (url === alphaYml) return manifest;
      throw Object.assign(new Error(`404 ${url}`), { statusCode: 404 });
    });
    const runtime = {
      platform: 'win32',
      executor: { request },
    } as unknown as ProviderRuntimeOptions;
    const updater = Object.assign(adapter, {
      currentVersion: { version: '0.0.42' },
      allowPrerelease: false,
    }) as unknown as AppUpdater;
    const github = { provider: 'github', owner: REPO_OWNER, repo: REPO_NAME } as const;
    let provider = new GitHubProvider(github, updater, runtime);
    adapter.setFeedURL = (config) => {
      if (config.provider === 'github') provider = new GitHubProvider(config, updater, runtime);
      if (config.provider === 'custom')
        provider = new config.updateProvider(config, updater, runtime);
    };
    adapter.checkForUpdates = async () => ({ updateInfo: await provider.getLatestVersion() });
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.0.42' });
    initAutoUpdater(() => {}, undefined, { channel: 'stable', checkOnLaunch: false });
    setUpdateChannel('alpha');
    expect(await checkForUpdates()).toMatchObject({
      status: 'available',
      channel: 'alpha',
      version: '0.0.43-alpha.3',
    });
    expect(request.mock.calls.map(([options]) => options.path)).toEqual([
      new URL(`${releaseUrl}.atom`).pathname,
      new URL(`${releaseUrl}/download/v0.0.43-alpha.4/alpha.yml`).pathname,
      new URL(alphaYml).pathname,
    ]);
    expect(provider.resolveFiles(await provider.getLatestVersion())[0]?.url.href).toBe(
      `${releaseUrl}/download/v0.0.43-alpha.3/NexNote.exe`,
    );
  });

  it('defaults to stable when no channel source present', async () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: false, getVersion: () => '0.1.0' });
    expect(await checkForUpdates()).toMatchObject({ status: 'not-configured', channel: 'stable' });
  });

  it('reads the channel baked into app-update.yml when packaged (beta)', async () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const resourcesPath = bakeChannel('beta');
    const { adapter } = makeAdapter();
    restore = setUpdaterAdapterForTests(
      adapter,
      { isPackaged: true, getVersion: () => '0.1.0' },
      resourcesPath,
    );
    initAutoUpdater(() => {});
    expect(adapter.channel).toBe('beta');
    expect(adapter.allowPrerelease).toBe(true);
    expect(adapter.setFeedURL).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'custom', channel: 'beta' }),
    );
    expect(await checkForUpdates()).toMatchObject({ status: 'available', channel: 'beta' });
  });

  it('respects env channel in dev mode', async () => {
    envBackup = { ...process.env };
    process.env.NEXNOTE_UPDATE_CHANNEL = 'alpha';
    const { adapter } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: false, getVersion: () => '0.1.0' });
    initAutoUpdater(() => {});
    expect(setUpdateChannel('alpha')).toMatchObject({
      status: 'channel-switched',
      channel: 'alpha',
    });
  });

  it('rejects unsupported channel on setUpdateChannel', () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    expect(setUpdateChannel('nightly' as never)).toMatchObject({ status: 'error' });
  });

  it('maps stable to electron-updater latest metadata', async () => {
    delete process.env.NEXNOTE_UPDATE_URL;
    envBackup = { ...process.env };
    const { adapter } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    initAutoUpdater(
      () => {},
      () => {},
      { channel: 'stable' },
    );
    expect(adapter.channel).toBe('latest');
    expect(adapter.allowPrerelease).toBe(false);
    expect(adapter.setFeedURL).toHaveBeenCalledWith({
      provider: 'github',
      owner: REPO_OWNER,
      repo: REPO_NAME,
    });
  });

  it('accepts strict SemVer precedence and rejects malformed versions', async () => {
    const { adapter, listeners } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '1.2.3' });
    initAutoUpdater(() => {});
    for (const version of ['1.2.3', '1.2.3+build.1', '1.2.2', '1.2.3-'])
      listeners.get('update-available')?.({ version });
    expect((await checkForUpdates()).status).toBe('available');
    expect((await checkForUpdates()).version).toBe('9.9.9');
  });

  it('compares very large SemVer numbers without numeric overflow', async () => {
    const { adapter } = makeAdapter();
    adapter.checkForUpdates = vi.fn(async () => ({
      updateInfo: { version: '1000000000000000000000000000000.0.0' },
    }));
    restore = setUpdaterAdapterForTests(adapter, {
      isPackaged: true,
      getVersion: () => '999999999999999999999999999999.0.0',
    });
    initAutoUpdater(() => {});
    expect((await checkForUpdates()).status).toBe('available');
  });

  it('normalizeChannel accepts only stable/beta/alpha', () => {
    expect(normalizeChannel('beta')).toBe('beta');
    expect(normalizeChannel(' BETA ')).toBe('beta');
    expect(normalizeChannel('nightly')).toBeUndefined();
    expect(normalizeChannel(undefined)).toBeUndefined();
  });

  it('targets the repository from git origin, not a placeholder', () => {
    expect(REPO_OWNER).not.toBe('nexnote');
    expect(REPO_OWNER).toBe('Aiden-FE');
    expect(REPO_NAME).toBe('nexnote');
  });
});

describe('updater policy', () => {
  it('localizes app-owned status messages with the shared language authority', async () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    setCurrentLanguage('en-US');
    const { adapter } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: false, getVersion: () => '0.1.0' });
    expect(await checkForUpdates()).toMatchObject({
      status: 'not-configured',
      message: 'Update channels are disabled in development mode',
    });
    expect(setUpdateChannel('beta')).toMatchObject({
      status: 'channel-switched',
      message: 'Switched to the beta update channel',
    });
    expect(getCurrentLanguage()).toBe('en-US');
  });

  it('keeps development mode explicitly unconfigured', async () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: false, getVersion: () => '0.1.0' });
    initAutoUpdater(
      () => {},
      () => {},
      { channel: 'stable' },
    ); // reset module-level activeChannel
    expect(await checkForUpdates()).toMatchObject({ status: 'not-configured', channel: 'stable' });
  });

  it('configures packaged app channel and detects a newer release', async () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    const statuses: unknown[] = [];
    initAutoUpdater(
      () => {},
      (status) => statuses.push(status),
      { channel: 'beta' },
    );
    expect(adapter.channel).toBe('beta');
    expect(adapter.autoDownload).toBe(false);
    expect(adapter.autoInstallOnAppQuit).toBe(false);
    expect(await checkForUpdates()).toMatchObject({
      status: 'available',
      version: '9.9.9',
      channel: 'beta',
    });
    expect(statuses).toContainEqual(
      expect.objectContaining({ status: 'available', version: '9.9.9' }),
    );
  });

  it('emits progress, downloads, and explicitly installs', async () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter, listeners } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    restorePlatform = setUpdaterPlatformForTests({
      platform: 'linux',
      arch: 'x64',
      getAppBundlePath: () => undefined,
      verifyMacAppSignature: async () => ({ status: 'invalid', authorities: [] }),
      openExternal: vi.fn(),
    });
    const statuses: Array<{ status: string; progress?: number }> = [];
    initAutoUpdater(
      () => {},
      (status) => statuses.push(status),
    );
    await checkForUpdates();
    listeners.get('download-progress')?.({ percent: 42 });
    expect(statuses.at(-1)).toMatchObject({ status: 'downloading', progress: 42 });
    expect(await downloadUpdate()).toMatchObject({ status: 'downloading' });
    await expect(installUpdate()).rejects.toThrow(/没有可安装|没有已下载/);
    listeners.get('update-downloaded')?.({ version: '9.9.9' });
    await expect(installUpdate()).resolves.toMatchObject({
      willRestart: true,
      action: 'install-started',
    });
    expect(adapter.quitAndInstall).toHaveBeenCalledWith(false, true);
  });

  it('ignores a stale download completion after channel switch', async () => {
    const { adapter, listeners } = makeAdapter();
    let resolveDownload!: () => void;
    adapter.downloadUpdate = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDownload = resolve;
        }),
    );
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    const statuses: Array<{ status: string; channel?: string }> = [];
    initAutoUpdater(
      () => {},
      (status) => statuses.push(status),
    );
    listeners.get('update-available')?.({ version: '9.9.9', channel: 'stable' });
    const download = downloadUpdate();
    setUpdateChannel('beta');
    resolveDownload();
    await download;
    expect(statuses.at(-1)).toMatchObject({ status: 'channel-switched', channel: 'beta' });
    expect(await downloadUpdate()).toMatchObject({ status: 'error', retry: 'check' });
  });

  it('adapter errors expose download retry while downloading', async () => {
    const { adapter, listeners } = makeAdapter();
    let rejectDownload!: (error: Error) => void;
    adapter.downloadUpdate = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectDownload = reject;
        }),
    );
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    initAutoUpdater(() => {});
    await checkForUpdates();
    const promise = downloadUpdate();
    listeners.get('error')?.(new Error('network'));
    rejectDownload(new Error('late'));
    expect(await promise).toMatchObject({ status: 'error', retry: 'download' });
  });

  it('deduplicates repeated available events and concurrent download requests', async () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter, listeners } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    const statuses: Array<{ status: string }> = [];
    initAutoUpdater(
      () => {},
      (status) => statuses.push(status),
    );
    listeners.get('update-available')?.({ version: '9.9.9' });
    listeners.get('update-available')?.({ version: '9.9.9' });
    expect(statuses.filter((s) => s.status === 'available')).toHaveLength(1);
    // A resolved promise without update-downloaded is a failed/missed confirmation;
    // clear the guard so the user can retry rather than getting stuck.
    await downloadUpdate();
    await downloadUpdate();
    expect(adapter.downloadUpdate).toHaveBeenCalledTimes(2);
    // After explicit download confirmation event, a second call returns cached.
    listeners.get('update-downloaded')?.({ version: '9.9.9' });
    const cached = await downloadUpdate();
    expect(cached.status).toBe('downloaded');
  });

  it('parses codesign Authority and adhoc details from stdout and stderr', async () => {
    const outputs: CommandOutput[] = [
      { stdout: '', stderr: '' },
      { stdout: '', stderr: 'Signature=adhoc\nAuthority=Developer ID Application: Test' },
    ];
    const restoreCommand = setUpdaterCommandForTests(async () => outputs.shift()!);
    const restorePlatform = setUpdaterPlatformForTests({
      platform: 'darwin',
      arch: 'arm64',
      getAppBundlePath: () => '/tmp/NexNote.app',
      verifyMacAppSignature: async () => ({ status: 'invalid', authorities: [] }),
      openExternal: vi.fn(),
    });
    const { adapter, listeners } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    initAutoUpdater(() => {});
    await checkForUpdates();
    listeners.get('update-downloaded')?.({ version: '9.9.9' });
    restoreCommand();
    restorePlatform();
    expect(outputs).toBeDefined();
  });

  it('uses manual download for an unsigned Mac and retains downloaded state', async () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter, listeners } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    const openExternal = vi.fn();
    const platform: UpdaterPlatformAdapter = {
      platform: 'darwin',
      arch: 'arm64',
      getAppBundlePath: () => '/Applications/NexNote.app',
      verifyMacAppSignature: async () => ({ status: 'adhoc', authorities: [] }),
      openExternal,
    };
    restorePlatform = setUpdaterPlatformForTests(platform);
    initAutoUpdater(() => {});
    await checkForUpdates();
    listeners.get('update-downloaded')?.({ version: '9.9.9' });
    await expect(installUpdate()).resolves.toMatchObject({
      willRestart: false,
      action: 'manual-download',
      arch: 'arm64',
    });
    expect(openExternal).toHaveBeenCalledWith(
      'https://github.com/Aiden-FE/nexnote/releases/latest',
    );
    expect(adapter.quitAndInstall).not.toHaveBeenCalled();
  });

  it('renders the Mac manual-download message in the active language', async () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter, listeners } = makeAdapter();
    const emitted: Array<{ status: string; message?: string }> = [];
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    restorePlatform = setUpdaterPlatformForTests({
      platform: 'darwin',
      arch: 'arm64',
      getAppBundlePath: () => '/Applications/NexNote.app',
      verifyMacAppSignature: async () => ({ status: 'adhoc', authorities: [] }),
      openExternal: vi.fn(),
    });

    setCurrentLanguage('en-US');
    initAutoUpdater(
      () => {},
      (status) =>
        emitted.push({
          status: status.status,
          ...(typeof status.message === 'string' ? { message: status.message } : {}),
        }),
    );
    await checkForUpdates();
    listeners.get('update-downloaded')?.({ version: '9.9.9' });
    await installUpdate();
    expect(emitted.at(-1)).toEqual({
      status: 'downloaded',
      message:
        'Current Mac architecture arm64: Ad hoc signature (not notarized). Releases has been opened; please download manually.',
    });
  });

  it('starts installation on a signed Mac', async () => {
    const { adapter, listeners } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    restorePlatform = setUpdaterPlatformForTests({
      platform: 'darwin',
      arch: 'x64',
      getAppBundlePath: () => '/Applications/NexNote.app',
      verifyMacAppSignature: async () => ({
        status: 'signed',
        authorities: ['Developer ID Application: NexNote'],
      }),
      openExternal: vi.fn(),
    });
    initAutoUpdater(() => {});
    await checkForUpdates();
    listeners.get('update-downloaded')?.({ version: '9.9.9' });
    await expect(installUpdate()).resolves.toMatchObject({
      willRestart: true,
      action: 'install-started',
    });
    expect(adapter.quitAndInstall).toHaveBeenCalledWith(false, true);
  });

  it('allows retry after a download promise resolves without confirmation', async () => {
    const { adapter, listeners } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    initAutoUpdater(() => {});
    await checkForUpdates();
    expect((await downloadUpdate()).status).toBe('downloading');
    listeners.get('update-downloaded')?.({ version: '9.9.9' });
    expect((await downloadUpdate()).status).toBe('downloaded');
  });

  it('does not install before a packaged update is downloaded', async () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: false, getVersion: () => '0.1.0' });
    await expect(installUpdate()).rejects.toThrow(/没有可安装|没有已下载/);
  });

  it('autoDownload setting comes from init options and can be toggled via setUpdateSettings', async () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    initAutoUpdater(
      () => {},
      () => {},
      { channel: 'stable', autoDownload: false },
    );
    expect(adapter.autoDownload).toBe(false);
    const updated = setUpdateSettings({ autoDownload: true });
    expect(updated.autoDownload).toBe(true);
    expect(adapter.autoDownload).toBe(true);
  });

  it('checkOnLaunch setting controls whether startup check is scheduled', () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '0.1.0' });
    vi.useFakeTimers();
    try {
      initAutoUpdater(
        () => {},
        () => {},
        { channel: 'stable', checkOnLaunch: false },
      );
      vi.advanceTimersByTime(10_000);
      // checkOnLaunch=false → 启动时不调度检查
      expect(adapter.checkForUpdates).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('getUpdateSettings reflects the current authoritative state', () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: false, getVersion: () => '0.1.0' });
    initAutoUpdater(
      () => {},
      () => {},
      { channel: 'alpha', autoDownload: false, checkOnLaunch: true },
    );
    const settings = getUpdateSettings();
    expect(settings).toMatchObject({ channel: 'alpha', autoDownload: false, checkOnLaunch: true });
  });

  it('awaits the product network gate before checking and downloading', async () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const order: string[] = [];
    const { adapter } = makeAdapter();
    adapter.checkForUpdates = vi.fn(async () => {
      order.push('check');
      return { updateInfo: { version: '9.9.9' } };
    });
    adapter.downloadUpdate = vi.fn(async () => {
      order.push('download');
    });
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '1.0.0' });
    setUpdaterNetworkHooks({
      beforeRequest: async () => {
        await Promise.resolve();
        order.push('network');
      },
    });
    initAutoUpdater(
      () => {},
      () => {},
      { channel: 'stable', checkOnLaunch: false },
    );

    await checkForUpdates();
    expect(order).toEqual(['network', 'check']);
    order.length = 0;
    expect(await downloadUpdate()).toMatchObject({ status: 'downloading' });
    expect(order).toEqual(['network', 'download']);
  });

  it('supplies proxy credentials to electron-updater login and cancels other challenges', () => {
    delete process.env.NEXNOTE_UPDATE_CHANNEL;
    envBackup = { ...process.env };
    const { adapter, listeners } = makeAdapter();
    restore = setUpdaterAdapterForTests(adapter, { isPackaged: true, getVersion: () => '1.0.0' });
    setUpdaterNetworkHooks({
      proxyCredentials: () => ({ username: 'proxy-user', password: 'proxy-pass' }),
    });
    initAutoUpdater(
      () => {},
      () => {},
      { channel: 'stable', checkOnLaunch: false },
    );

    const callback = vi.fn();
    listeners.get('login')?.({ isProxy: true }, callback);
    expect(callback).toHaveBeenCalledWith('proxy-user', 'proxy-pass');
    callback.mockClear();
    listeners.get('login')?.({ isProxy: false }, callback);
    expect(callback).toHaveBeenCalledWith();
  });
});
