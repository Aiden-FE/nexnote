import { describe, expect, it } from 'vitest';
import { parseResolvedProxyRule } from '../src/settings/system-proxy';

describe('parseResolvedProxyRule', () => {
  it('parses HTTP, HTTPS, SOCKS5 and DIRECT from Chromium resolveProxy', () => {
    expect(parseResolvedProxyRule('PROXY 127.0.0.1:7897')).toBe('http://127.0.0.1:7897');
    expect(parseResolvedProxyRule('HTTPS secure.proxy.local:8443')).toBe(
      'https://secure.proxy.local:8443',
    );
    expect(parseResolvedProxyRule('SOCKS5 10.0.0.2:1080')).toBe('socks5://10.0.0.2:1080');
    expect(parseResolvedProxyRule('DIRECT')).toBeNull();
  });

  it('uses the first supported proxy in a fallback chain', () => {
    expect(parseResolvedProxyRule('PROXY primary:8080; DIRECT')).toBe('http://primary:8080');
    expect(parseResolvedProxyRule('UNKNOWN foo:1; SOCKS5 10.0.0.2:1080; DIRECT')).toBe(
      'socks5://10.0.0.2:1080',
    );
    expect(parseResolvedProxyRule('DIRECT; DIRECT')).toBeNull();
    expect(parseResolvedProxyRule('')).toBeNull();
  });
});
