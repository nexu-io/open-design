const CODE_RE = /^[A-Za-z0-9_.-]{1,128}$/;

const REGISTERED_LOGIN_ERROR_CODES = new Set([
  'INVALID_ID_TOKEN',
  'CHALLENGE_INVALID',
  'ORIGIN_NOT_ALLOWED',
  'ACCOUNT_BANNED',
  'ACCOUNT_FROZEN',
  'EMAIL_DOMAIN_BLOCKED',
  'LINK_CONFIRM_REQUIRED',
  'NETWORK_TIMEOUT',
  'AUTH_UNAVAILABLE',
  'ONE_TAP_UNAVAILABLE',
  'UNKNOWN',
] as const);

export type RegisteredLoginErrorCode =
  | 'INVALID_ID_TOKEN'
  | 'CHALLENGE_INVALID'
  | 'ORIGIN_NOT_ALLOWED'
  | 'ACCOUNT_BANNED'
  | 'ACCOUNT_FROZEN'
  | 'EMAIL_DOMAIN_BLOCKED'
  | 'LINK_CONFIRM_REQUIRED'
  | 'NETWORK_TIMEOUT'
  | 'AUTH_UNAVAILABLE'
  | 'ONE_TAP_UNAVAILABLE'
  | 'UNKNOWN';


export function sanitizeTelemetryCode(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return CODE_RE.test(trimmed) ? trimmed : undefined;
}

export function normalizeLoginErrorCode(raw: unknown): RegisteredLoginErrorCode {
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toUpperCase();
    if (REGISTERED_LOGIN_ERROR_CODES.has(trimmed as RegisteredLoginErrorCode)) {
      return trimmed as RegisteredLoginErrorCode;
    }
  }
  return 'UNKNOWN';
}
