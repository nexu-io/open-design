/**
 * Shared contract between `/auth/callback` popup completion HTML and Studio's
 * in-place popup sign-in helper (`studio/src/motion/popupAuth.ts`).
 *
 * Security notes:
 * - No credentials, tokens, or user identifiers are ever placed in the popup message.
 * - The session cookie is set strictly via `HttpOnly` `Set-Cookie` on `/auth/callback`.
 * - `attemptId` correlates one popup attempt to its originating tab so concurrent tabs
 *   cannot interfere with each other over `BroadcastChannel` or `storage`.
 */
export const GITHUB_EMAIL_UNVERIFIED_MESSAGE = "Your GitHub email isn't verified yet. Verify it on GitHub and sign in again, or sign in with a code sent to that email.";
export const AUTH_POPUP_MESSAGE_TYPE = 'om:auth-popup-result' as const;
export const AUTH_POPUP_CHANNEL_NAME = 'om_auth_popup_v1' as const;
export const AUTH_POPUP_STORAGE_KEY = 'om_auth_popup_signal_v1' as const;
export const AUTH_POPUP_ATTEMPT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export type AuthPopupStatus = 'success' | 'cancelled' | 'error' | 'provider-error';

export interface AuthPopupResultMessage {
  readonly type: typeof AUTH_POPUP_MESSAGE_TYPE;
  readonly status: AuthPopupStatus;
  readonly signInHint?: 'github_email_unverified';
  readonly attemptId?: string;
  readonly ts: number;
}

export function sanitizeAuthPopupAttemptId(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return AUTH_POPUP_ATTEMPT_ID_RE.test(trimmed) ? trimmed : undefined;
}

export function isAuthPopupResultMessage(value: unknown): value is AuthPopupResultMessage {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (
    record.type !== AUTH_POPUP_MESSAGE_TYPE ||
    (record.status !== 'success' && record.status !== 'cancelled' && record.status !== 'error' && record.status !== 'provider-error') ||
    typeof record.ts !== 'number' ||
    !Number.isFinite(record.ts)
  ) {
    return false;
  }
  if (record.attemptId !== undefined && !sanitizeAuthPopupAttemptId(String(record.attemptId))) {
    return false;
  }
  return true;
}
