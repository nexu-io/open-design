/**
 * Sign-in lineage for the merged-site hand-off. A merged-host session handed off from an application-host session is
 * the same sign-in: both rows carry the application-host session's id in `auth_sessions.lineage_root` (PG is
 * authoritative), so signing out, switching accounts or revoking either one ends both. Revocation itself lives in
 * `session.ts` (`revokeBrowserSession` → `revokeSessionLineage`); this module links sessions and carries the
 * server-side state a session needs for billing and sign-out over to the new one.
 */
import type { AuthKeyValueCache, AuthStore } from './store.ts';
import {
  amrPilotSessionCacheKey,
  oidcEndSessionOnLogoutCacheKeyForHash,
  oidcIdTokenCacheKeyForHash,
  oneTapSessionBindingCacheKey,
  oneTapSessionProofCacheKey,
} from './session.ts';

export { revokeSessionLineage } from './session.ts';

/** Active members one sign-in may have, the application-host session included. */
export const MAX_SESSION_LINEAGE_MEMBERS = 16;

/**
 * Makes the application-host session a lineage root. Returns the root, or null when the session is no longer active or
 * the store cannot link sessions. The member cap is enforced when a session joins (`SessionLineageStore.link`).
 */
export async function claimSessionLineage(store: AuthStore, rootSessionId: string): Promise<string | null> {
  return (await store.sessionLineage?.markRoot(rootSessionId)) ?? null;
}

export type SessionCapability = 'session_proof' | 'id_token' | 'end_session_on_logout' | 'pilot_identity' | 'one_tap_binding';

/** Expiry of an AMR Motion session proof (`otsp_<base64url JSON>.<sig>`, `exp` in ms), or null when unreadable. */
export function sessionProofExpiresAtMs(proof: string): number | null {
  const match = /^otsp_([A-Za-z0-9_-]+)\./.exec(proof);
  if (!match) return null;
  try {
    const payload = JSON.parse(Buffer.from(match[1]!, 'base64url').toString('utf8')) as { exp?: unknown };
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp : null;
  } catch {
    // fail-open: an unreadable proof is copied with the session lifetime; AMR verifies the signature and expiry.
    return null;
  }
}

/**
 * Copies the server-side state that makes a session as capable as the one it was handed off from: the AMR Motion
 * session proof (billing hand-off), the OIDC id_token and its end-session marker (sign-out), the AMR Pilot identity
 * and the One Tap binding (One Tap sign-out). Values never leave the server. Each copy lives no longer than the new
 * session; the proof also no longer than its own expiry. Missing values are skipped; a failed copy only costs that
 * capability (billing then asks for a fresh sign-in, as for any session without a proof).
 */
export async function copySessionCapabilities(
  cache: AuthKeyValueCache,
  fromTokenHash: string,
  toTokenHash: string,
  sessionTtlSec: number,
  now = Date.now(),
): Promise<SessionCapability[]> {
  const copied: SessionCapability[] = [];
  const keys: ReadonlyArray<readonly [SessionCapability, (tokenHash: string) => string]> = [
    ['session_proof', oneTapSessionProofCacheKey],
    ['id_token', oidcIdTokenCacheKeyForHash],
    ['end_session_on_logout', oidcEndSessionOnLogoutCacheKeyForHash],
    ['pilot_identity', amrPilotSessionCacheKey],
    ['one_tap_binding', oneTapSessionBindingCacheKey],
  ];
  for (const [kind, key] of keys) {
    const from = key(fromTokenHash);
    const to = key(toTokenHash);
    try {
      const value = await cache.get(from);
      if (!value) continue;
      let ttlSec = sessionTtlSec;
      if (kind === 'session_proof') {
        const expiresAtMs = sessionProofExpiresAtMs(value);
        if (expiresAtMs !== null) ttlSec = Math.min(ttlSec, Math.floor((expiresAtMs - now) / 1000));
      }
      if (ttlSec <= 0) continue;
      await cache.set(to, value, ttlSec);
      copied.push(kind);
    } catch {
      // fail-open: the session still works; only this capability falls back to a fresh sign-in when used.
    }
  }
  return copied;
}

/**
 * Browser sign-out hook for the merged site: after the signed-out session's own Pilot turns, also stops the turns of
 * the other sessions of its lineage, which the sign-out revoked with it. One failing stop does not skip the others.
 */
export async function stopLineagePilotSessions(
  store: Pick<AuthStore, 'sessionLineage'>,
  tokenHash: string,
  stop: (sessionKey: string) => Promise<void>,
): Promise<string[]> {
  const partners = await store.sessionLineage?.listPartners(tokenHash) ?? [];
  for (const partner of partners) {
    await stop(partner).catch(() => {
      console.warn('[auth] Failed to stop the Pilot turns of a linked session on logout');
    });
  }
  return partners;
}

/**
 * The browser sign-out hook: stops the signed-out session's Pilot turns through the cloud bridge (read at sign-out
 * time; none skips everything) and, given a lineage store, those of the linked sessions the sign-out revoked with it.
 */
export function stopPilotSessionsOnLogout(
  bridge: () => Promise<{ stopPilotSession(sessionKey: string): Promise<void> } | null | undefined> | null | undefined,
  lineageStore?: Pick<AuthStore, 'sessionLineage'>,
): (sessionKey: string) => Promise<void> {
  return async sessionKey => {
    const resolved = await bridge();
    if (!resolved) return;
    if (!lineageStore) {
      await resolved.stopPilotSession(sessionKey);
      return;
    }
    // With linked sessions, a failing stop of this session must not skip theirs; it is still reported afterwards.
    let ownError: unknown = null;
    await resolved.stopPilotSession(sessionKey).catch((error: unknown) => { ownError = error; });
    await stopLineagePilotSessions(lineageStore, sessionKey, key => resolved.stopPilotSession(key));
    if (ownError) throw ownError;
  };
}
