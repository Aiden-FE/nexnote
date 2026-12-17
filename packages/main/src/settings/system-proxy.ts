/**
 * Converts Chromium's `session.resolveProxy(url)` result into a concrete proxy URL.
 * Chromium returns entries such as `PROXY host:port; DIRECT` or `SOCKS5 host:port`.
 */
export function parseResolvedProxyRule(raw: string): string | null {
  for (const entry of raw.split(';')) {
    const trimmed = entry.trim();
    if (!trimmed || /^DIRECT$/i.test(trimmed)) continue;
    const match = trimmed.match(/^(PROXY|HTTP|HTTPS|SOCKS|SOCKS5)\s+(\S+)$/i);
    if (!match) continue;
    const token = match[1]!.toUpperCase();
    const server = match[2]!.replace(/^https?:\/\//i, '');
    if (!server) continue;
    const scheme = token === 'HTTPS' ? 'https' : token.startsWith('SOCKS') ? 'socks5' : 'http';
    return `${scheme}://${server}`;
  }
  return null;
}
