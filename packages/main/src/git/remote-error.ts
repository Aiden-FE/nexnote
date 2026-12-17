export type RemoteFailureKind = 'auth' | 'network' | 'conflict' | 'unknown';

export const AUTH_FAILURE_CODES = ['AUTH_FAILED', 'AUTH_REQUIRED', 'REMOTE_AUTH_FAILED'] as const;
const AUTH_CODES = new Set<string>(AUTH_FAILURE_CODES);
const NETWORK_CODES = new Set([
  'NETWORK_ERROR',
  'NETWORK',
  'OPERATION_TIMEOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EPIPE',
  'ERR_SOCKET_CLOSED',
]);
const CONFLICT_CODES = new Set(['MERGE_CONFLICT', 'REMOTE_MERGE_CONFLICT']);
const WRAPPER_CODES = new Set(['REMOTE_OPERATION_FAILED', 'SYNC_FAILED']);

const AUTH_TEXT =
  /authentication failed|permission denied|could not read username|could not read from remote repository|invalid username or password|authorization failed|bad credentials|(?:HTTP(?:\/\d(?:\.\d)?)?|returned error:|status(?: code)?:?)\s*40[13]\b|\b40[13]\s+(?:unauthorized|forbidden)\b/i;
const NETWORK_TEXT =
  /network|remote end hung up|unexpected disconnect|could not resolve|couldn't connect|failed to connect|connection (?:was )?(?:reset|refused)|recv failure|schannel|server closed abruptly|missing close_notify|ssl[_ ]?connect|tls|openssl|timed? ?out|timeout|ECONN(?:RESET|REFUSED|ABORTED)|ENETUNREACH|EAI_AGAIN|ENOTFOUND|offline|(?:HTTP(?:\/\d(?:\.\d)?)?|returned error:|status(?: code)?:?)\s*50[234]\b/i;
const CONFLICT_TEXT = /\bCONFLICT\b|Automatic merge failed|UPDATE_NEEDED|unmerged/i;

export function isAuthFailureCode(code: string | undefined): boolean {
  return !!code && (AUTH_FAILURE_CODES as readonly string[]).includes(code);
}

function failureText(error: unknown, depth = 0): string {
  if (depth > 4 || error === null || error === undefined) return '';
  if (typeof error === 'string') return error;
  if (error instanceof Error)
    return `${error.message} ${failureText((error as Error & { cause?: unknown }).cause, depth + 1)}`;
  return String(error);
}

function errorCodes(error: unknown, depth = 0): string[] {
  if (depth > 4 || !error || typeof error !== 'object') return [];
  const code = (error as { code?: unknown }).code;
  const nested = (error as { cause?: unknown }).cause;
  return [...(typeof code === 'string' ? [code] : []), ...errorCodes(nested, depth + 1)];
}

/** Preserve stable transport codes first; text is only a compatibility fallback. */
export function classifyRemoteFailure(error: unknown): RemoteFailureKind {
  const codes = errorCodes(error);
  for (const code of codes) {
    if (AUTH_CODES.has(code)) return 'auth';
    if (NETWORK_CODES.has(code)) return 'network';
    if (CONFLICT_CODES.has(code)) return 'conflict';
  }
  if (codes.some((code) => !WRAPPER_CODES.has(code))) return 'unknown';
  const text = failureText(error);
  if (CONFLICT_TEXT.test(text)) return 'conflict';
  if (AUTH_TEXT.test(text)) return 'auth';
  if (NETWORK_TEXT.test(text)) return 'network';
  return 'unknown';
}
