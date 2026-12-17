import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultGlobalSettings, type NetworkSettings } from '@nexnote/shared';
import {
  deriveAiProxyUrl,
  deriveAiProxyUrlFromCache,
  deriveNetworkProxy,
  deriveNetworkProxyFromCache,
  networkUsesSystemProxy,
  refreshSystemProxy,
} from '../src/settings/network-proxy';
import {
  CACHE_TTL_MS,
  detectSystemProxy,
  type SystemProxySnapshot,
} from '../src/settings/system-proxy';

const systemProxy: SystemProxySnapshot = {
  http: 'http://sys-proxy.local:3128',
  https: 'http://sys-proxy.local:3128',
  socks: null,
};

function net(overrides: Partial<NetworkSettings> = {}): NetworkSettings {
  return { ...defaultGlobalSettings().network, ...overrides };
}

describe('deriveNetworkProxy', () => {
  it('applyToGit=false 或 mode=off 时不注入', () => {
    expect(deriveNetworkProxy(net({ applyToGit: false }), systemProxy)).toEqual({
      env: null,
      cliConfig: ['http.proxy='],
    });
    expect(deriveNetworkProxy(net({ mode: 'off' }), systemProxy)).toEqual({
      env: null,
      cliConfig: ['http.proxy='],
    });
  });

  it('system 模式 + 有快照时注入 OS 代理 env 与 git -c 配置', () => {
    const result = deriveNetworkProxy(net(), systemProxy);
    expect(result.env).toEqual({
      HTTPS_PROXY: 'http://sys-proxy.local:3128',
      HTTP_PROXY: 'http://sys-proxy.local:3128',
    });
    expect(result.cliConfig).toEqual([
      'http.proxy=http://sys-proxy.local:3128',
      'https.proxy=http://sys-proxy.local:3128',
    ]);
  });

  it('system 模式 + 无快照时继承宿主 env（返回 null）', () => {
    expect(deriveNetworkProxy(net(), null)).toEqual({ env: null, cliConfig: null });
  });

  it('自定义 http 模式生成完整 URL + 双通道', () => {
    const result = deriveNetworkProxy(net({ mode: 'http', host: 'proxy.local', port: 8080 }), null);
    expect(result.env!.HTTPS_PROXY).toBe('http://proxy.local:8080');
    expect(result.cliConfig).toEqual([
      'http.proxy=http://proxy.local:8080',
      'https.proxy=http://proxy.local:8080',
    ]);
  });

  it('自定义 socks5 模式只注入 http.proxy（git 不认 https.proxy 的 socks 前缀）', () => {
    const result = deriveNetworkProxy(net({ mode: 'socks5', host: '10.0.0.1', port: 1080 }), null);
    expect(result.cliConfig).toEqual(['http.proxy=socks5://10.0.0.1:1080']);
  });

  it('passes bypass hosts to Git proxy environment', () => {
    const result = deriveNetworkProxy(
      net({ mode: 'http', host: 'proxy.local', port: 3128, bypass: ['localhost', '.example.com'] }),
      null,
    );
    expect(result.env?.NO_PROXY).toBe('localhost,.example.com');
    expect(result.env?.no_proxy).toBe('localhost,.example.com');
  });

  it('自定义模式带认证时对 user/password 进行 URL 编码', () => {
    const result = deriveNetworkProxy(
      net({ mode: 'http', host: 'p.local', port: 80, username: 'a b', password: 'p@ss' }),
      null,
    );
    expect(result.env!.HTTPS_PROXY).toBe('http://a%20b:p%40ss@p.local:80');
  });

  it('AI 与 Git 可分别派生不同的自定义代理', () => {
    const result = net({
      mode: 'off',
      aiProxy: {
        mode: 'https',
        host: 'ai.proxy.local',
        port: 8443,
        username: null,
        password: null,
        bypass: [],
      },
      gitProxy: {
        mode: 'socks5',
        host: 'git.proxy.local',
        port: 1080,
        username: null,
        password: null,
        bypass: [],
      },
    });
    expect(deriveAiProxyUrl(result, null)).toBe('https://ai.proxy.local:8443');
    expect(deriveNetworkProxy(result, null).cliConfig).toEqual([
      'http.proxy=socks5://git.proxy.local:1080',
    ]);
  });

  it('preserves authentication in the Git proxy configuration value', () => {
    const result = deriveNetworkProxy(
      net({
        mode: 'socks5',
        host: 'proxy.local',
        port: 1080,
        username: 'git user',
        password: 'p@ss',
      }),
      null,
    );
    expect(result.cliConfig).toEqual(['http.proxy=socks5://git%20user:p%40ss@proxy.local:1080']);
  });

  it('host/port 缺失的自定义模式不注入', () => {
    expect(deriveNetworkProxy(net({ mode: 'http' }), null)).toEqual({
      env: null,
      cliConfig: null,
    });
  });
});

describe('deriveAiProxyUrl', () => {
  it('applyToAi=false 恒为 null', () => {
    expect(deriveAiProxyUrl(net({ applyToAi: false }), systemProxy)).toBeNull();
  });

  it('system 模式优先取 https 快照', () => {
    expect(deriveAiProxyUrl(net(), systemProxy)).toBe('http://sys-proxy.local:3128');
  });

  it('system 模式无快照返回 null（直连）', () => {
    expect(deriveAiProxyUrl(net(), null)).toBeNull();
  });

  it('自定义模式返回代理 URL，off 返回 null', () => {
    expect(deriveAiProxyUrl(net({ mode: 'https', host: 'h', port: 1 }), null)).toBe('https://h:1');
    expect(deriveAiProxyUrl(net({ mode: 'off' }), systemProxy)).toBeNull();
  });
});

describe('system proxy cache lifecycle（DEV-129）', () => {
  afterEach(() => vi.useRealTimers());

  it('keeps Git and AI derivations valid after TTL and applies fresh port/off probes to both', async () => {
    vi.useFakeTimers();
    const settings = net();
    const first: SystemProxySnapshot = {
      http: 'http://127.0.0.1:7897',
      https: 'http://127.0.0.1:7897',
      socks: null,
    };
    const second: SystemProxySnapshot = {
      http: 'http://127.0.0.1:7898',
      https: 'http://127.0.0.1:7898',
      socks: null,
    };
    await detectSystemProxy(true, async () => first);
    expect(deriveNetworkProxyFromCache(settings)).toEqual(deriveNetworkProxy(settings, first));
    expect(deriveAiProxyUrlFromCache(settings)).toBe(first.https);

    vi.advanceTimersByTime(CACHE_TTL_MS + 1);
    expect(deriveNetworkProxyFromCache(settings)).toEqual(deriveNetworkProxy(settings, first));
    expect(deriveAiProxyUrlFromCache(settings)).toBe(first.https);

    const applied: ReturnType<typeof deriveNetworkProxy>[] = [];
    const switched = await refreshSystemProxy(
      () => settings,
      (derivation) => applied.push(derivation),
      () => detectSystemProxy(true, async () => second),
    );
    expect(switched).toEqual(deriveNetworkProxy(settings, second));
    expect(applied.at(-1)).toEqual(deriveNetworkProxy(settings, second));
    expect(deriveAiProxyUrlFromCache(settings)).toBe(second.https);

    const disabled = await refreshSystemProxy(
      () => settings,
      (derivation) => applied.push(derivation),
      () => detectSystemProxy(true, async () => null),
    );
    expect(disabled).toEqual({ env: null, cliConfig: null });
    expect(applied.at(-1)).toEqual({ env: null, cliConfig: null });
    expect(deriveAiProxyUrlFromCache(settings)).toBeNull();
  });

  it('only reports system usage when an enabled Git or AI target follows the OS proxy', () => {
    expect(networkUsesSystemProxy(net())).toBe(true);
    expect(networkUsesSystemProxy(net({ applyToGit: false, applyToAi: false }))).toBe(false);
    expect(
      networkUsesSystemProxy(
        net({
          mode: 'off',
          gitProxy: {
            mode: 'http',
            host: 'git.proxy.local',
            port: 8080,
            username: null,
            password: null,
            bypass: [],
          },
          aiProxy: {
            mode: 'system',
            host: null,
            port: null,
            username: null,
            password: null,
            bypass: [],
          },
        }),
      ),
    ).toBe(true);
    expect(
      networkUsesSystemProxy(
        net({
          mode: 'http',
          host: 'proxy.local',
          port: 8080,
          gitProxy: null,
          aiProxy: null,
        }),
      ),
    ).toBe(false);
  });
});
