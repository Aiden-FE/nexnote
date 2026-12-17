import { describe, expect, it } from 'vitest';
import { defaultGlobalSettings, type NetworkSettings } from '@nexnote/shared';
import {
  applyProxyCredentials,
  buildProxyUrl,
  buildProxyUrlWithoutAuth,
  deriveAiProxyBypass,
  deriveGitProxyFromUrl,
  proxyConfigForScope,
  proxyCredentialsForScope,
  sessionProxyConfigForScope,
  shouldBypassProxy,
} from '../src/settings/network-proxy';

function network(overrides: Partial<NetworkSettings> = {}): NetworkSettings {
  return {
    ...defaultGlobalSettings().network,
    applyToAi: true,
    applyToGit: true,
    applyToUpdates: true,
    applyToApp: true,
    ...overrides,
  };
}

describe('product network scope policy', () => {
  it('keeps every surface off by default while retaining system as the configured default mode', () => {
    const settings = defaultGlobalSettings().network;
    expect(settings.mode).toBe('system');
    expect(settings.applyToAi).toBe(false);
    expect(settings.applyToGit).toBe(false);
    expect(settings.applyToUpdates).toBe(false);
    expect(settings.applyToApp).toBe(false);
    expect(settings.aiProxy).toBeNull();
    expect(settings.gitProxy).toBeNull();
    for (const scope of ['ai', 'git', 'updates', 'app'] as const) {
      expect(proxyConfigForScope(settings, scope)).toBeNull();
    }
    expect(sessionProxyConfigForScope(settings, 'updates')).toEqual({ mode: 'direct' });
    expect(sessionProxyConfigForScope(settings, 'app')).toEqual({ mode: 'direct' });
  });

  it('selects the shared proxy or per-scope AI and Git overrides independently', () => {
    const aiProxy = {
      mode: 'https' as const,
      host: 'ai.proxy.local',
      port: 8443,
      username: 'ai-user',
      password: 'ai-secret',
      bypass: ['localhost'],
    };
    const settings = network({
      mode: 'http',
      host: 'shared.proxy.local',
      port: 8080,
      username: 'shared-user',
      password: 'shared-secret',
      aiProxy,
      gitProxy: null,
      applyToUpdates: false,
      applyToApp: true,
    });
    expect(proxyConfigForScope(settings, 'ai')).toEqual(aiProxy);
    expect(proxyConfigForScope(settings, 'git')?.host).toBe('shared.proxy.local');
    expect(proxyConfigForScope(settings, 'updates')).toBeNull();
    expect(proxyConfigForScope(settings, 'app')?.host).toBe('shared.proxy.local');
    expect(deriveAiProxyBypass(settings)).toEqual(['localhost']);
    expect(deriveAiProxyBypass({ ...settings, applyToAi: false })).toEqual([]);
  });

  it('builds Electron fixed_servers config without credentials and normalizes bypass rules', () => {
    const settings = network({
      mode: 'socks5',
      host: '127.0.0.1',
      port: 1080,
      username: 'proxy user',
      password: 'p@ss',
      bypass: ['.example.com', 'internal.local'],
      applyToUpdates: true,
      applyToApp: false,
    });
    expect(sessionProxyConfigForScope(settings, 'updates')).toEqual({
      mode: 'fixed_servers',
      proxyRules: 'socks5://127.0.0.1:1080',
      proxyBypassRules: '*.example.com;internal.local',
    });
    expect(sessionProxyConfigForScope(settings, 'app')).toEqual({ mode: 'direct' });
    expect(proxyCredentialsForScope(settings, 'updates')).toEqual({
      username: 'proxy user',
      password: 'p@ss',
    });
    expect(proxyCredentialsForScope(settings, 'app')).toBeNull();
  });

  it('uses Chromium system mode when system is selected and direct for off or missing server', () => {
    expect(sessionProxyConfigForScope(network(), 'app')).toEqual({ mode: 'system' });
    expect(sessionProxyConfigForScope(network({ mode: 'off' }), 'updates')).toEqual({
      mode: 'direct',
    });
    expect(
      sessionProxyConfigForScope(network({ mode: 'http', host: null, port: null }), 'updates'),
    ).toEqual({ mode: 'direct' });
    expect(proxyCredentialsForScope(network({ mode: 'system' }), 'app')).toBeNull();
    expect(
      proxyCredentialsForScope(
        network({ mode: 'system', username: 'system-user', password: 'system-pass' }),
        'app',
      ),
    ).toEqual({ username: 'system-user', password: 'system-pass' });
  });
});

describe('proxy URL and bypass helpers', () => {
  it('encodes credentials and brackets IPv6 hosts', () => {
    expect(
      buildProxyUrl({
        mode: 'http',
        host: 'proxy.local',
        port: 8080,
        username: 'a b',
        password: 'p@ss',
        bypass: [],
      }),
    ).toBe('http://a%20b:p%40ss@proxy.local:8080');
    const ipv6 = network({ mode: 'http', host: '::1', port: 7890, username: null, password: null });
    expect(buildProxyUrl(ipv6)).toBe('http://[::1]:7890');
    expect(buildProxyUrlWithoutAuth(ipv6)).toBe('http://[::1]:7890');
    expect(
      applyProxyCredentials('http://proxy.local:8080', {
        mode: 'system',
        host: null,
        port: null,
        username: 'a b',
        password: 'p@ss',
        bypass: [],
      }),
    ).toBe('http://a%20b:p%40ss@proxy.local:8080');
  });

  it('bypasses loopback, suffixes, wildcards, ports, CIDR and local host names', () => {
    expect(shouldBypassProxy('http://127.0.0.1:11434/v1', [])).toBe(true);
    expect(shouldBypassProxy('http://localhost:11434/v1', [])).toBe(true);
    expect(shouldBypassProxy('https://api.example.com/v1', ['.example.com'])).toBe(true);
    expect(shouldBypassProxy('https://example.com/v1', ['*.example.com'])).toBe(true);
    expect(shouldBypassProxy('https://cdn.test.local/v1', ['*.test.local'])).toBe(true);
    expect(shouldBypassProxy('https://api.example.com:8443/v1', ['api.example.com:8443'])).toBe(
      true,
    );
    expect(shouldBypassProxy('https://api.example.com:9443/v1', ['api.example.com:8443'])).toBe(
      false,
    );
    expect(shouldBypassProxy('https://api.example.com/v1', ['api.example.com:443'])).toBe(true);
    expect(shouldBypassProxy('https://10.20.30.40/v1', ['10.0.0.0/8'])).toBe(true);
    expect(shouldBypassProxy('https://intranet/v1', ['<local>'])).toBe(true);
    expect(shouldBypassProxy('https://api.openai.com/v1', ['localhost', '.example.com'])).toBe(
      false,
    );
  });

  it('derives Git proxy env and CLI config, with explicit direct isolation', () => {
    expect(deriveGitProxyFromUrl(null)).toEqual({
      env: null,
      cliConfig: ['http.proxy=', 'https.proxy='],
    });
    expect(deriveGitProxyFromUrl('http://proxy.local:8080', ['localhost'])).toEqual({
      env: {
        HTTP_PROXY: 'http://proxy.local:8080',
        HTTPS_PROXY: 'http://proxy.local:8080',
        NO_PROXY: 'localhost',
        no_proxy: 'localhost',
      },
      cliConfig: ['http.proxy=http://proxy.local:8080', 'https.proxy=http://proxy.local:8080'],
    });
    expect(deriveGitProxyFromUrl('socks5://127.0.0.1:1080')).toEqual({
      env: {
        HTTP_PROXY: 'socks5://127.0.0.1:1080',
        HTTPS_PROXY: 'socks5://127.0.0.1:1080',
        ALL_PROXY: 'socks5://127.0.0.1:1080',
      },
      cliConfig: ['http.proxy=socks5://127.0.0.1:1080'],
    });
  });
});
