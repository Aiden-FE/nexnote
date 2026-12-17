import { describe, expect, it, vi } from 'vitest';
import { defaultGlobalSettings, type NetworkSettings } from '@nexnote/shared';
import { createNetworkRuntime, type ProxySessionLike } from '../src/settings/network-runtime';
import type { SessionProxyConfig } from '../src/settings/network-proxy';

class FakeSession implements ProxySessionLike {
  readonly configs: SessionProxyConfig[] = [];
  readonly setProxy = vi.fn(async (config: SessionProxyConfig) => {
    this.configs.push(config);
  });
  readonly resolveProxy = vi.fn(async (_url: string): Promise<string> => 'DIRECT');
  readonly closeAllConnections = vi.fn(async () => {});
}

function network(overrides: Partial<NetworkSettings> = {}): NetworkSettings {
  return { ...defaultGlobalSettings().network, ...overrides };
}

function setup() {
  const appSession = new FakeSession();
  const updatesSession = new FakeSession();
  const systemSession = new FakeSession();
  const runtime = createNetworkRuntime({ appSession, updatesSession, systemSession });
  return { appSession, updatesSession, systemSession, runtime };
}

describe('createNetworkRuntime', () => {
  it('keeps every surface direct by default, including host proxy environment isolation', async () => {
    const { appSession, updatesSession, systemSession, runtime } = setup();
    await runtime.apply(defaultGlobalSettings().network);

    expect(systemSession.configs).toEqual([]);
    expect(appSession.configs).toEqual([{ mode: 'direct' }]);
    expect(updatesSession.configs).toEqual([{ mode: 'direct' }]);
    expect(await runtime.resolveAiProxyUrl('https://api.openai.com/v1')).toBeNull();
    expect(await runtime.resolveGitProxy('https://github.com/example/repo.git')).toEqual({
      env: null,
      cliConfig: ['http.proxy=', 'https.proxy='],
    });
    expect(systemSession.resolveProxy).not.toHaveBeenCalled();
    expect(runtime.proxyCredentials('updates')).toBeNull();
    expect(runtime.proxyCredentials('app')).toBeNull();
  });

  it('allows enabling a single surface without affecting the other surfaces', async () => {
    const { appSession, updatesSession, runtime } = setup();
    await runtime.apply(
      network({
        mode: 'http',
        host: 'proxy.local',
        port: 8080,
        username: 'user name',
        password: 'p@ss',
        applyToAi: true,
      }),
    );

    expect(appSession.configs.at(-1)).toEqual({ mode: 'direct' });
    expect(updatesSession.configs.at(-1)).toEqual({ mode: 'direct' });
    expect(await runtime.resolveAiProxyUrl('https://api.provider.test/v1')).toBe(
      'http://user%20name:p%40ss@proxy.local:8080',
    );
    expect(await runtime.resolveAiProxyUrl('http://127.0.0.1:11434/v1')).toBeNull();
    expect(await runtime.resolveGitProxy('https://github.com/example/repo.git')).toEqual({
      env: null,
      cliConfig: ['http.proxy=', 'https.proxy='],
    });
  });

  it('applies custom update proxy without embedding credentials and exposes login credentials', async () => {
    const { appSession, updatesSession, runtime } = setup();
    await runtime.apply(
      network({
        mode: 'socks5',
        host: '127.0.0.1',
        port: 1080,
        username: 'proxy-user',
        password: 'proxy-pass',
        bypass: ['.internal.test'],
        applyToUpdates: true,
      }),
    );

    expect(appSession.configs.at(-1)).toEqual({ mode: 'direct' });
    expect(updatesSession.configs.at(-1)).toEqual({
      mode: 'fixed_servers',
      proxyRules: 'socks5://127.0.0.1:1080',
      proxyBypassRules: '*.internal.test',
    });
    expect(runtime.proxyCredentials('updates')).toEqual({
      username: 'proxy-user',
      password: 'proxy-pass',
    });
    expect(runtime.proxyCredentials('app')).toBeNull();
  });

  it('uses Chromium per-URL system resolution for PAC, OS exceptions and SOCKS5', async () => {
    const { appSession, updatesSession, systemSession, runtime } = setup();
    systemSession.resolveProxy.mockImplementation(async (url) => {
      if (url.startsWith('https://github.com/')) return 'PROXY 127.0.0.1:7897';
      if (url.startsWith('https://api.openai.com/')) return 'SOCKS5 10.0.0.2:1080';
      return 'DIRECT';
    });
    await runtime.apply(network({ mode: 'system', applyToAi: true, applyToGit: true }));

    expect(appSession.configs.at(-1)).toEqual({ mode: 'direct' });
    expect(updatesSession.configs.at(-1)).toEqual({ mode: 'direct' });
    expect(await runtime.resolveAiProxyUrl('https://api.openai.com/v1')).toBe(
      'socks5://10.0.0.2:1080',
    );
    expect(await runtime.resolveAiProxyUrl('https://bypassed-by-pac.test/v1')).toBeNull();
    expect(await runtime.resolveGitProxy('https://github.com/example/repo.git')).toEqual({
      env: { HTTP_PROXY: 'http://127.0.0.1:7897', HTTPS_PROXY: 'http://127.0.0.1:7897' },
      cliConfig: ['http.proxy=http://127.0.0.1:7897', 'https.proxy=http://127.0.0.1:7897'],
    });
    expect(await runtime.resolveGitProxy('ssh://git@github.com/example/repo.git')).toEqual({
      env: null,
      cliConfig: ['http.proxy=', 'https.proxy='],
    });
    expect(systemSession.resolveProxy).toHaveBeenCalledWith('https://api.openai.com/v1');
    expect(systemSession.resolveProxy).toHaveBeenCalledWith('https://github.com/example/repo.git');
    expect(systemSession.configs).toEqual([{ mode: 'system' }]);
  });

  it('applies configured bypass before system resolution and fails closed on resolver errors', async () => {
    const { systemSession, runtime } = setup();
    systemSession.resolveProxy.mockRejectedValue(new Error('resolver failed'));
    await runtime.apply(network({ mode: 'system', applyToAi: true, bypass: ['bypass.test'] }));

    await expect(runtime.resolveAiProxyUrl('https://bypass.test/v1')).resolves.toBeNull();
    expect(systemSession.resolveProxy).not.toHaveBeenCalled();
    await expect(runtime.resolveAiProxyUrl('https://api.openai.com/v1')).rejects.toThrow(
      'resolver failed',
    );
  });

  it('supports optional credentials for authenticated system proxies across all surfaces', async () => {
    const { appSession, updatesSession, systemSession, runtime } = setup();
    systemSession.resolveProxy.mockResolvedValue('PROXY 10.0.0.1:8080');
    await runtime.apply(
      network({
        mode: 'system',
        username: 'sys user',
        password: 'p@ss',
        applyToAi: true,
        applyToGit: true,
        applyToUpdates: true,
        applyToApp: true,
      }),
    );

    expect(appSession.configs.at(-1)).toEqual({ mode: 'system' });
    expect(updatesSession.configs.at(-1)).toEqual({ mode: 'system' });
    expect(runtime.proxyCredentials('app')).toEqual({ username: 'sys user', password: 'p@ss' });
    expect(runtime.proxyCredentials('updates')).toEqual({
      username: 'sys user',
      password: 'p@ss',
    });
    expect(await runtime.resolveAiProxyUrl('https://api.openai.com/v1')).toBe(
      'http://sys%20user:p%40ss@10.0.0.1:8080',
    );
    expect(await runtime.resolveGitProxy('https://github.com/example/repo.git')).toEqual({
      env: {
        HTTP_PROXY: 'http://sys%20user:p%40ss@10.0.0.1:8080',
        HTTPS_PROXY: 'http://sys%20user:p%40ss@10.0.0.1:8080',
      },
      cliConfig: [
        'http.proxy=http://sys%20user:p%40ss@10.0.0.1:8080',
        'https.proxy=http://sys%20user:p%40ss@10.0.0.1:8080',
      ],
    });
  });

  it('serializes changes, skips redundant session updates and closes pooled connections on change', async () => {
    const { appSession, updatesSession, runtime } = setup();
    const first = network({
      mode: 'http',
      host: 'first.proxy',
      port: 8080,
      applyToUpdates: true,
      applyToApp: true,
    });
    const second = network({
      mode: 'http',
      host: 'second.proxy',
      port: 8081,
      applyToUpdates: true,
      applyToApp: true,
    });

    const firstApply = runtime.apply(first);
    const secondApply = runtime.apply(second);
    await Promise.all([firstApply, secondApply]);
    expect(appSession.configs).toEqual([
      { mode: 'fixed_servers', proxyRules: 'http://first.proxy:8080' },
      { mode: 'fixed_servers', proxyRules: 'http://second.proxy:8081' },
    ]);
    expect(updatesSession.configs.at(-1)).toEqual({
      mode: 'fixed_servers',
      proxyRules: 'http://second.proxy:8081',
    });
    expect(appSession.closeAllConnections).toHaveBeenCalledTimes(2);

    await runtime.apply(second);
    await runtime.ensureApplied();
    expect(appSession.setProxy).toHaveBeenCalledTimes(2);
    expect(updatesSession.setProxy).toHaveBeenCalledTimes(2);
  });
});
