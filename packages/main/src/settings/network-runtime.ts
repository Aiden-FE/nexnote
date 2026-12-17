import type { NetworkSettings } from '@nexnote/shared';
import {
  DIRECT_NETWORK_PROXY,
  applyProxyCredentials,
  buildProxyUrl,
  deriveGitProxyFromUrl,
  proxyConfigForScope,
  proxyCredentialsForScope,
  sessionProxyConfigForScope,
  shouldBypassProxy,
  type NetworkProxyDerivation,
  type NetworkScope,
  type ProxyCredentials,
  type SessionProxyConfig,
} from './network-proxy';
import { parseResolvedProxyRule } from './system-proxy';

export interface ProxySessionLike {
  setProxy(config: SessionProxyConfig): Promise<void>;
  resolveProxy?(url: string): Promise<string>;
  closeAllConnections?(): Promise<void>;
}

export interface NetworkRuntimeOptions {
  appSession: ProxySessionLike;
  updatesSession: ProxySessionLike;
  systemSession: ProxySessionLike;
}

export interface NetworkRuntime {
  apply(network: NetworkSettings): Promise<void>;
  ensureApplied(): Promise<void>;
  resolveAiProxyUrl(targetUrl: string): Promise<string | null>;
  resolveGitProxy(remoteUrl: string): Promise<NetworkProxyDerivation>;
  proxyCredentials(scope: 'updates' | 'app'): ProxyCredentials | null;
}

/**
 * Product-level proxy coordinator.
 *
 * Chromium's dedicated system session is the authority for `system` mode, so
 * PAC, auto-discovery and OS bypass rules match Electron's own network stack.
 * Custom/direct modes are applied to Electron sessions and resolved per target
 * for Node (AI) and Git CLI traffic.
 */
export function createNetworkRuntime(options: NetworkRuntimeOptions): NetworkRuntime {
  let current: NetworkSettings | null = null;
  let latestApply: Promise<void> = Promise.resolve();
  let applyChain: Promise<void> = Promise.resolve();
  let systemReady: Promise<void> | null = null;
  const applied = new Map<'app' | 'updates', string>();

  const ensureSystemSession = (): Promise<void> => {
    if (!systemReady) {
      systemReady = options.systemSession.setProxy({ mode: 'system' }).catch((error) => {
        systemReady = null;
        throw error;
      });
    }
    return systemReady;
  };

  const applySession = async (
    name: 'app' | 'updates',
    session: ProxySessionLike,
    config: SessionProxyConfig,
  ): Promise<void> => {
    const key = JSON.stringify(config);
    if (applied.get(name) === key) return;
    await session.setProxy(config);
    applied.set(name, key);
    await session.closeAllConnections?.().catch(() => undefined);
  };

  const apply = (network: NetworkSettings): Promise<void> => {
    current = network;
    const task = applyChain.then(async () => {
      await applySession('app', options.appSession, sessionProxyConfigForScope(network, 'app'));
      await applySession(
        'updates',
        options.updatesSession,
        sessionProxyConfigForScope(network, 'updates'),
      );
    });
    applyChain = task.catch(() => undefined);
    latestApply = task;
    return task;
  };

  const resolveProxyUrl = async (
    scope: NetworkScope,
    targetUrl: string,
  ): Promise<string | null> => {
    if (!current) return null;
    const target = proxyConfigForScope(current, scope);
    if (!target || shouldBypassProxy(targetUrl, target.bypass)) return null;
    if (target.mode === 'system') {
      try {
        await ensureSystemSession();
        if (!options.systemSession.resolveProxy) {
          throw new Error('Electron session resolveProxy is unavailable');
        }
        const raw = await options.systemSession.resolveProxy(targetUrl);
        const resolved = parseResolvedProxyRule(raw);
        return resolved ? applyProxyCredentials(resolved, target) : null;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`network proxy resolution failed: ${detail}`);
      }
    }
    if (!target.host || !target.port) return null;
    return buildProxyUrl(target);
  };

  return {
    apply,
    ensureApplied: () => latestApply,
    resolveAiProxyUrl: (targetUrl) => resolveProxyUrl('ai', targetUrl),
    resolveGitProxy: async (remoteUrl) => {
      if (!/^https?:\/\//i.test(remoteUrl)) return { ...DIRECT_NETWORK_PROXY };
      const proxyUrl = await resolveProxyUrl('git', remoteUrl);
      const target = current ? proxyConfigForScope(current, 'git') : null;
      return deriveGitProxyFromUrl(proxyUrl, target?.bypass ?? []);
    },
    proxyCredentials: (scope) => (current ? proxyCredentialsForScope(current, scope) : null),
  };
}
