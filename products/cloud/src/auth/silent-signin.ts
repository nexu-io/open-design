import { createLogger } from '../infra/logger.ts';
import { serializeCookie } from './session.ts';
import { type AuthKeyValueCache, sha256Hex } from './store.ts';

export const HANDOFF_SILENT_PREFIX = 's.h.';
export const SILENT_SIGNIN_COOKIE_PREFIX = 'om_oidc_silent_';
export const SILENT_SIGNIN_COOKIE_MAX_AGE_SEC = 120;
export const HANDOFF_COOKIE_PREFIX = SILENT_SIGNIN_COOKIE_PREFIX + 'handoff_';

interface SilentSignInAttempt {
  txCookieValue: string | null;
}

export function parseSilentSignInAttempt(raw: string | undefined): SilentSignInAttempt {
  const fallback: SilentSignInAttempt = { txCookieValue: null };
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(decodeURIComponent(raw)) as { tx?: unknown };
    return {
      txCookieValue: typeof parsed.tx === 'string' && parsed.tx ? parsed.tx : null,
    };
  } catch {
    return fallback;
  }
}

export function silentSignInCookieName(state: string): string {
  const prefix = state.startsWith(HANDOFF_SILENT_PREFIX) ? HANDOFF_COOKIE_PREFIX : SILENT_SIGNIN_COOKIE_PREFIX;
  return prefix + sha256Hex(state).slice(0, 16);
}

export function silentSignInCookie(state: string, tx: string, secure: boolean): string {
  return serializeCookie(silentSignInCookieName(state), encodeURIComponent(JSON.stringify({ tx })), {
    httpOnly: true, secure, sameSite: 'Lax', path: '/auth', maxAgeSec: SILENT_SIGNIN_COOKIE_MAX_AGE_SEC,
  });
}

const HANDOFF_COOLDOWN_ERRORS = new Set([
  'login_required', 'interaction_required', 'account_selection_required', 'consent_required', 'access_denied',
]);

/** Called only for verified authorization responses. Transient errors must remain retryable. */
export function markHandoffDenial(headers: Headers, state: string, error: string, secure: boolean): void {
  if (!HANDOFF_COOLDOWN_ERRORS.has(error)) return;
  const id = /^([a-f0-9]{32})\./.exec(state.slice(HANDOFF_SILENT_PREFIX.length))?.[1];
  if (!id) return;
  headers.append('Set-Cookie', serializeCookie('om_handoff_failed_' + id, '1', {
    httpOnly: false, secure, sameSite: 'Lax', path: '/', maxAgeSec: SILENT_SIGNIN_COOKIE_MAX_AGE_SEC,
  }));
}

// The single-use claim is consumed before the browser receives its redirect.
// Keep the group discoverable through that gap, bounded by the handoff state lifetime.
export const handoffGroupKey = (group: string) => 'om:auth:legacy-handoff:open:' + group;
export const handoffTransactionKey = (tx: string) => 'om:auth:legacy-handoff:tx:' + sha256Hex(tx);

export async function releaseHandoffGroup(cache: AuthKeyValueCache | undefined, tx: string): Promise<void> {
  if (!cache) return;
  try {
    const groups = await cache.getdel?.(handoffTransactionKey(tx));
    if (groups) await Promise.all(groups.split(',').map(group => cache.del(handoffGroupKey(group))));
  } catch {
    // The lease expires independently if cleanup is unavailable.
    createLogger({ bindings: { component: 'legacy-handoff' } }).warn('Unable to release the silent sign-in group');
  }
}
