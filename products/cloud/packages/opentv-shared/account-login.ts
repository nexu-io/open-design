import { isOpenDesignWebUrl } from './api-environment.ts';

export const LOGIN_TIMEOUT_MS = 5 * 60_000;

export const LOGIN_ERRORS = [
  'cancelled', 'timeout', 'network_error', 'browser_open_error', 'credential_persist_error',
  'vela_binary_missing', 'invalid_authorization_url', 'invalid_state', 'runtime',
] as const;
export type LoginError = typeof LOGIN_ERRORS[number];

export const AUTH_STAGES = [
  'attempt_started', 'device_auth_create_result', 'activation_ready', 'browser_open_result',
  'device_authorization_result', 'token_exchange_result', 'credential_persist_result',
] as const;
export type AuthStage = typeof AUTH_STAGES[number];

// Validate both connector output and local API responses before navigation.
// Source-only AMR profile overrides can pin a narrower login origin on the server.
export function safeAuthorizationUrl(value: unknown, profileOrigin?: string): string | undefined {
  if (typeof value !== 'string' || !URL.canParse(value)) return;
  const url = new URL(value);
  const trusted = profileOrigin ? url.origin === profileOrigin : isOpenDesignWebUrl(url);
  if (url.protocol !== 'https:' || !trusted || url.port || url.username || url.password || url.hash ||
      [...url.searchParams.keys()].some(key => /token|cookie|secret|password|authorization|(?:control|runtime|api)[_-]?key/i.test(key))) return;
  return url.href;
}
