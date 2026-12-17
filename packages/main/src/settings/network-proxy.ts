import type { NetworkProxyConfig, NetworkSettings } from '@nexnote/shared';

export interface NetworkProxyDerivation {
  env: NodeJS.ProcessEnv | null;
  cliConfig: string[] | null;
}

export type NetworkScope = 'ai' | 'git' | 'updates' | 'app';

export interface ProxyCredentials {
  username: string;
  password: string | null;
}

export interface SessionProxyConfig {
  mode: 'system' | 'direct' | 'fixed_servers';
  proxyRules?: string;
  proxyBypassRules?: string;
}

export const DIRECT_NETWORK_PROXY: NetworkProxyDerivation = {
  env: null,
  cliConfig: ['http.proxy=', 'https.proxy='],
};

function gitProxy(network: NetworkSettings): NetworkProxyConfig {
  return network.gitProxy ?? network;
}

function aiProxy(network: NetworkSettings): NetworkProxyConfig {
  return network.aiProxy ?? network;
}

export function buildProxyUrl(network: NetworkProxyConfig): string {
  if (!network.host || !network.port) throw new Error('proxy host and port are required');
  const scheme = network.mode === 'socks5' ? 'socks5' : network.mode;
  const auth = network.username
    ? `${encodeURIComponent(network.username)}:${encodeURIComponent(network.password ?? '')}@`
    : '';
  const host =
    network.host.includes(':') && !network.host.startsWith('[')
      ? `[${network.host}]`
      : network.host;
  return `${scheme}://${auth}${host}:${network.port}`;
}

export function buildProxyUrlWithoutAuth(network: NetworkProxyConfig): string | null {
  if (network.mode === 'system' || network.mode === 'off' || !network.host || !network.port) {
    return null;
  }
  const host =
    network.host.includes(':') && !network.host.startsWith('[')
      ? `[${network.host}]`
      : network.host;
  return `${network.mode}://${host}:${network.port}`;
}

export function applyProxyCredentials(proxyUrl: string, network: NetworkProxyConfig): string {
  if (!network.username) return proxyUrl;
  const match = proxyUrl.match(/^([a-z][a-z0-9+.-]*:\/\/)(.+)$/i);
  if (!match || match[2]!.includes('@')) return proxyUrl;
  return `${match[1]}${encodeURIComponent(network.username)}:${encodeURIComponent(network.password ?? '')}@${match[2]}`;
}

export function scopeEnabled(network: NetworkSettings, scope: NetworkScope): boolean {
  switch (scope) {
    case 'ai':
      return network.applyToAi;
    case 'git':
      return network.applyToGit;
    case 'updates':
      return network.applyToUpdates;
    case 'app':
      return network.applyToApp;
  }
}

export function proxyConfigForScope(
  network: NetworkSettings,
  scope: NetworkScope,
): NetworkProxyConfig | null {
  if (!scopeEnabled(network, scope)) return null;
  const target = scope === 'ai' ? aiProxy(network) : scope === 'git' ? gitProxy(network) : network;
  return target.mode === 'off' ? null : target;
}

export function proxyCredentialsForScope(
  network: NetworkSettings,
  scope: NetworkScope,
): ProxyCredentials | null {
  const target = proxyConfigForScope(network, scope);
  if (!target || !target.username) return null;
  return { username: target.username, password: target.password };
}

export function sessionProxyConfigForScope(
  network: NetworkSettings,
  scope: 'updates' | 'app',
): SessionProxyConfig {
  const target = proxyConfigForScope(network, scope);
  if (!target) return { mode: 'direct' };
  const bypass = target.bypass
    .map((entry) => {
      const trimmed = entry.trim();
      return trimmed.startsWith('.') ? `*.${trimmed.slice(1)}` : trimmed;
    })
    .filter(Boolean)
    .join(';');
  if (target.mode === 'system') {
    return {
      mode: 'system',
      ...(bypass ? { proxyBypassRules: bypass } : {}),
    };
  }
  const proxyRules = buildProxyUrlWithoutAuth(target);
  if (!proxyRules) return { mode: 'direct' };
  return {
    mode: 'fixed_servers',
    proxyRules,
    ...(bypass ? { proxyBypassRules: bypass } : {}),
  };
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return (
    host === 'localhost' || host === '::1' || host === '0:0:0:0:0:0:0:1' || host.startsWith('127.')
  );
}

/** Loopback and user-supplied bypass patterns always connect without the proxy. */
export function shouldBypassProxy(targetUrl: string, bypass: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(targetUrl);
  } catch {
    return false;
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isLoopbackHost(hostname)) return true;
  const targetPort =
    url.port || (url.protocol === 'https:' ? '443' : url.protocol === 'http:' ? '80' : '');
  for (const raw of bypass) {
    const pattern = raw.trim().toLowerCase();
    if (!pattern) continue;
    if (pattern === '*') return true;
    if (pattern === '<local>') {
      if (!hostname.includes('.') && !hostname.includes(':')) return true;
      continue;
    }
    if (/^\d{1,3}(?:\.\d{1,3}){3}\/\d{1,2}$/.test(pattern) && isIpv4InCidr(hostname, pattern)) {
      return true;
    }
    let hostPattern = pattern;
    let portPattern: string | null = null;
    if (pattern.includes('://')) {
      try {
        const parsed = new URL(pattern);
        hostPattern = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
        portPattern = parsed.port || null;
      } catch {
        // Treat malformed bypass entries as plain host patterns.
      }
    } else if (pattern.startsWith('[')) {
      const end = pattern.indexOf(']');
      if (end > 0) {
        hostPattern = pattern.slice(1, end);
        portPattern = pattern.slice(end + 1).replace(/^:/, '') || null;
      }
    } else if (
      pattern.split(':').length === 2 &&
      /^\d+$/.test(pattern.slice(pattern.indexOf(':') + 1))
    ) {
      const split = pattern.indexOf(':');
      hostPattern = pattern.slice(0, split);
      portPattern = pattern.slice(split + 1) || null;
    } else {
      hostPattern = pattern.replace(/\/.*$/, '');
    }
    if (portPattern && targetPort !== portPattern) continue;
    if (matchesHostPattern(hostname, hostPattern)) return true;
  }
  return false;
}

function isIpv4InCidr(hostname: string, pattern: string): boolean {
  const [network, prefixText] = pattern.split('/');
  const prefix = Number(prefixText);
  const networkOctets = network?.split('.').map(Number) ?? [];
  const hostOctets = hostname.split('.').map(Number);
  if (
    prefix < 0 ||
    prefix > 32 ||
    networkOctets.length !== 4 ||
    hostOctets.length !== 4 ||
    [...networkOctets, ...hostOctets].some(
      (part) => !Number.isInteger(part) || part < 0 || part > 255,
    )
  ) {
    return false;
  }
  const toNumber = (parts: number[]): number =>
    parts.reduce((value, part) => ((value << 8) | part) >>> 0, 0);
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (toNumber(hostOctets) & mask) === (toNumber(networkOctets) & mask);
}

function matchesHostPattern(hostname: string, rawPattern: string): boolean {
  const pattern = rawPattern.replace(/^\[|\]$/g, '').toLowerCase();
  if (!pattern) return false;
  if (pattern.startsWith('.')) {
    const suffix = pattern.slice(1);
    return hostname === suffix || hostname.endsWith(`.${suffix}`);
  }
  if (pattern.startsWith('*.')) {
    const suffix = pattern.slice(2);
    return hostname === suffix || hostname.endsWith(`.${suffix}`);
  }
  if (pattern.includes('*')) {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
    return new RegExp(`^${escaped}$`).test(hostname);
  }
  return hostname === pattern;
}

export function deriveGitProxyFromUrl(
  proxyUrl: string | null,
  bypass: readonly string[] = [],
): NetworkProxyDerivation {
  if (!proxyUrl) return DIRECT_NETWORK_PROXY;
  const env: NodeJS.ProcessEnv = { HTTPS_PROXY: proxyUrl, HTTP_PROXY: proxyUrl };
  if (proxyUrl.startsWith('socks5://')) env.ALL_PROXY = proxyUrl;
  if (bypass.length) {
    const value = bypass.join(',');
    env.NO_PROXY = value;
    env.no_proxy = value;
  }
  const cliConfig = proxyUrl.startsWith('socks5://')
    ? [`http.proxy=${proxyUrl}`]
    : [`http.proxy=${proxyUrl}`, `https.proxy=${proxyUrl}`];
  return { env, cliConfig };
}

export function deriveAiProxyBypass(network: NetworkSettings): string[] {
  return network.applyToAi ? aiProxy(network).bypass : [];
}
