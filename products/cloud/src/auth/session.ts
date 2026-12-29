import { createHmac } from 'node:crypto';
import type { AuthContext, AuthMode } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { isUuid } from '../../shared/project-validation.ts';
import { sessionLineageRoot } from './session-lineage-store.ts';
import {
  randomBase64Url,
  roleAllowedScopes,
  sha256Hex,
  type AuthKeyValueCache,
  type AuthStore,
} from './store.ts';

export const SESSION_COOKIE_NAME = 'om_session';
export const OIDC_INTENT_COOKIE_NAME = 'om_oidc_intent';
export const SILENT_SESSION_COOKIE_NAME = 'om_sso_session';
export const OIDC_TX_COOKIE_NAME = 'om_oidc_tx';
export const ONETAP_CTX_COOKIE_NAME = 'om_onetap_ctx';
export const ONETAP_CTX_COOKIE_PREFIX = 'om_onetap_ctx_';
// Post-exchange confirmation lifetime; challenge bindings and logout barriers may span up to ONETAP_BINDING_MAX_TTL_SEC.
export const ONETAP_CTX_TTL_SEC = 300;
export const ONETAP_BINDING_MAX_TTL_SEC = 900;
export const DESKTOP_OIDC_CTX_COOKIE_NAME = 'om_desktop_oidc_ctx';
export const DEFAULT_SESSION_TTL_SEC = 7 * 24 * 60 * 60; // 7 days
const SESSION_CACHE_TTL_SEC = 60;

// Bind the fallback to the explicit cookie seen at login (which may itself be expired).
// An explicit callback always writes a fresh token, including One Tap and desktop.
export function silentSessionBinding(cookies: Record<string, string>): string {
  const explicit = sha256Hex(cookies[SESSION_COOKIE_NAME] ?? '').slice(0, 32);
  const intent = sha256Hex(cookies[OIDC_INTENT_COOKIE_NAME] ?? '').slice(0, 32);
  return `${explicit}.${intent}`;
}

export function silentSessionCookieName(cookies: Record<string, string>): string {
  const intent = cookies[OIDC_INTENT_COOKIE_NAME];
  return intent ? `${SILENT_SESSION_COOKIE_NAME}_${sha256Hex(intent).slice(0, 32)}` : SILENT_SESSION_COOKIE_NAME;
}

export function isSilentSessionCookieName(name: string): boolean {
  return /^om_sso_session(?:_[a-f0-9]{32})?$/.test(name);
}

export function readBrowserSessionToken(cookies: Record<string, string>): string | undefined {
  const explicit = cookies[SESSION_COOKIE_NAME];
  const intent = cookies[OIDC_INTENT_COOKIE_NAME];
  let silent = cookies[silentSessionCookieName(cookies)];
  if (!silent && !intent) {
    // The marker outlives all sessions from earlier choices. A session issued
    // under the last choice may still be valid when its marker expires.
    const key = Object.keys(cookies).find(isSilentSessionCookieName);
    if (key) silent = cookies[key];
  }
  if (!silent) return explicit;
  const [primaryBinding, sessionIntent, secret] = silent.split('.');
  if (!secret || (intent && sha256Hex(intent).slice(0, 32) !== sessionIntent)) return explicit;
  if (explicit && primaryBinding !== sha256Hex(explicit).slice(0, 32)) return explicit;
  return silent;
}

export function oneTapBindingTtlSec(expiresAt: string, issuedAt: number): number | null {
  const seconds = Math.floor((Date.parse(expiresAt) - issuedAt) / 1000);
  return Number.isFinite(seconds) && seconds >= 1 ? Math.min(ONETAP_BINDING_MAX_TTL_SEC, seconds) : null;
}

export function oneTapChallengeCookieName(challengeId: string): string {
  return `${ONETAP_CTX_COOKIE_PREFIX}${sha256Hex(challengeId).slice(0, 16)}`;
}

export function oneTapRevokedBindingCacheKey(bindingHash: string): string {
  return `om:onetap:revoked-binding:${bindingHash}`;
}

export function oneTapUserLogoutEpochCacheKey(userId: string): string {
  return `om:onetap:logout-user:${userId}`;
}

export function oneTapSessionBindingCacheKey(tokenHash: string): string {
  return `om:onetap:session-binding:${tokenHash}`;
}

export function amrPilotSessionCacheKey(tokenHash: string): string {
  return `om:amr:pilot-identity:${tokenHash}`;
}

export const PAT_PILOT_SESSION_PREFIX = 'pat:';
export const DEFAULT_PAT_AMR_PILOT_TTL_SEC = 15 * 60;

export function amrPilotPatSessionKey(tokenId: string): string {
  return `${PAT_PILOT_SESSION_PREFIX}${tokenId}`;
}

export function amrPilotPatCacheKey(tokenId: string): string {
  return `om:amr:pilot-identity:pat:${tokenId}`;
}

/** AMR Motion session proof stored for a browser session; required to mint a billing handoff ticket. */
export function oneTapSessionProofCacheKey(tokenHash: string): string {
  return `om:amr:session-proof:${tokenHash}`;
}

export function oidcIdTokenCacheKey(rawSessionToken: string): string {
  return oidcIdTokenCacheKeyForHash(sha256Hex(rawSessionToken));
}

/** {@link oidcIdTokenCacheKey} by the session's token hash, for server-side copies that never hold the raw token. */
export function oidcIdTokenCacheKeyForHash(tokenHash: string): string {
  return `oidc:id_token:${tokenHash}`;
}

/**
 * Marks a desktop-client session whose logout must also end the upstream OpenDesign session (OPEND-5726).
 * Hosted Studio browser sessions never carry it: signing out of a sub-product keeps the OpenDesign website
 * signed in (OPEND-6189 REQ-03).
 */
export function oidcEndSessionOnLogoutCacheKey(rawSessionToken: string): string {
  return oidcEndSessionOnLogoutCacheKeyForHash(sha256Hex(rawSessionToken));
}

export function oidcEndSessionOnLogoutCacheKeyForHash(tokenHash: string): string {
  return `oidc:end_session_on_logout:${tokenHash}`;
}

export function isHttpsOrigin(origin: string): boolean {
  try {
    return new URL(origin).protocol === 'https:';
  } catch {
    return false;
  }
}

export function parseCookies(cookieHeader: string | null | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const rawValue = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(rawValue);
    } catch {
      result[name] = rawValue;
    }
  }
  return result;
}

export function serializeCookie(
  name: string,
  value: string,
  options: {
    httpOnly?: boolean;
    secure: boolean;
    sameSite?: 'Lax' | 'Strict' | 'None';
    path?: string;
    maxAgeSec?: number;
  },
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${options.path ?? '/'}`];
  if (options.maxAgeSec !== undefined) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAgeSec))}`);
  }
  if (options.httpOnly !== false) {
    parts.push('HttpOnly');
  }
  parts.push(`SameSite=${options.sameSite ?? 'Lax'}`);
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearCookie(name: string, secure: boolean, path = '/'): string {
  const parts = [
    `${name}=`,
    `Path=${path}`,
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function sessionCacheKey(tokenHash: string): string {
  return `om:auth:session:${tokenHash}`;
}

export interface CreatedBrowserSession {
  sessionId: string;
  token: string;
  tokenHash: string;
  csrfToken: string;
  expiresAt: Date;
}

/**
 * Create an authoritative browser session row in PG `auth_sessions`.
 */
export async function createBrowserSession(
  store: AuthStore,
  input: {
    userId: string;
    workspaceId: string;
    ttlSec?: number;
    token?: string;
  },
): Promise<CreatedBrowserSession> {
  const token = input.token ?? randomBase64Url(32);
  const csrfToken = randomBase64Url(32);
  const tokenHash = sha256Hex(token);
  const csrfTokenHash = sha256Hex(csrfToken);
  const ttlSec = input.ttlSec ?? DEFAULT_SESSION_TTL_SEC;
  const expiresAt = new Date(Date.now() + ttlSec * 1000);

  const row = await store.createSession({
    userId: input.userId,
    workspaceId: input.workspaceId,
    tokenHash,
    csrfTokenHash,
    expiresAt,
  });

  return {
    sessionId: row.id,
    token,
    tokenHash,
    csrfToken,
    expiresAt: row.expiresAt,
  };
}

interface CachedSessionPayload {
  id: string;
  userId: string;
  workspaceId: string;
  csrfTokenHash: string;
  expiresAtMs: number;
}

export interface ResolvedBrowserSession {
  auth: AuthContext;
  csrfTokenHash: string;
  tokenHash: string;
  expiresAt: Date;
}

/**
 * Resolve a browser `om_session` cookie authoritatively from PG `auth_sessions`
 * (with optional short-lived Redis lookup cache invalidated on revoke/switch).
 */
export async function resolveBrowserSession(
  store: AuthStore,
  rawToken: string,
  options: {
    authMode: AuthMode;
    requestedWorkspaceId?: string | null;
    cache?: AuthKeyValueCache;
    onMissingSelection?: (userId: string, workspaceId: string) => Promise<string | undefined>;
  },
): Promise<ResolvedBrowserSession | null> {
  if (!rawToken || rawToken.length < 24 || rawToken.length > 256) return null;
  return await resolveBrowserSessionByTokenHash(store, sha256Hex(rawToken), options);
}

/** {@link resolveBrowserSession} by the token hash, for server-side checks of a session whose token they never hold. */
export async function resolveBrowserSessionByTokenHash(
  store: AuthStore,
  tokenHash: string,
  options: {
    authMode: AuthMode;
    requestedWorkspaceId?: string | null;
    cache?: AuthKeyValueCache;
    onMissingSelection?: (userId: string, workspaceId: string) => Promise<string | undefined>;
  },
): Promise<ResolvedBrowserSession | null> {
  const cacheKey = sessionCacheKey(tokenHash);

  // Enforce One Tap logout revocation even if /auth/logout completed after
  // POST /auth/one-tap finished its final pre-response barrier check.
  if (options.cache) {
    const rawBinding = await options.cache.get(oneTapSessionBindingCacheKey(tokenHash));
    if (rawBinding) {
      let bindingHash: string | undefined;
      try {
        const parsedBinding = JSON.parse(rawBinding) as { bindingHash?: string };
        bindingHash = parsedBinding.bindingHash;
      } catch {
        // Malformed binding record cannot be trusted; treat as unparseable.
      }
      if (bindingHash) {
        // Read revocation marker OUTSIDE try/catch so Redis read failures fail closed.
        const revokedMarker = await options.cache.get(
          oneTapRevokedBindingCacheKey(bindingHash),
        );
        if (revokedMarker) {
          // Revoke DB session and evict session cache without swallowing errors.
          // Retain oneTapSessionBindingCacheKey until its full 7-day session TTL
          // expires so a cached or retried session can NEVER resurrect after logout.
          await revokeSessionLineage(store, options.cache, { tokenHash });
          await options.cache.del(cacheKey);
          await options.cache.del(oneTapSessionProofCacheKey(tokenHash)).catch(() => {});
          return null;
        }
      }
    }
  }

  let sessionMeta: CachedSessionPayload | null = null;
  if (options.cache) {
    const cached = await options.cache.get(cacheKey);
    if (cached) {
      try {
        const parsed = JSON.parse(cached) as CachedSessionPayload;
        if (parsed.expiresAtMs > Date.now()) {
          sessionMeta = parsed;
        } else {
          await options.cache.del(cacheKey);
        }
      } catch {
        await options.cache.del(cacheKey);
      }
    }
  }

  if (!sessionMeta) {
    const row = await store.findActiveSessionByTokenHash(tokenHash);
    if (!row) return null;
    // A hand-off lineage is one sign-in: a member revoked outside the sign-out paths (for example directly in the
    // database) ends the others at their next authoritative lookup, within the session cache lifetime.
    const lineageRoot = sessionLineageRoot(row);
    if (lineageRoot && await store.sessionLineage?.isRevoked(lineageRoot)) {
      await revokeSessionLineage(store, options.cache, { tokenHash });
      return null;
    }
    sessionMeta = {
      id: row.id,
      userId: row.userId,
      workspaceId: row.workspaceId,
      csrfTokenHash: row.csrfTokenHash,
      expiresAtMs: row.expiresAt.getTime(),
    };
    if (options.cache) {
      const remainingSec = Math.floor((sessionMeta.expiresAtMs - Date.now()) / 1000);
      if (remainingSec > 0) {
        await options.cache.set(
          cacheKey,
          JSON.stringify(sessionMeta),
          Math.min(SESSION_CACHE_TTL_SEC, remainingSec),
        );
      }
    }
    void store.touchSession(row.id).catch(() => {});
  }

  let targetWorkspaceId = sessionMeta.workspaceId;
  if (options.requestedWorkspaceId) {
    if (!isUuid(options.requestedWorkspaceId)) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid X-OpenMotion-Workspace-Id header', {
        status: 400,
      });
    }
    targetWorkspaceId = options.requestedWorkspaceId;
  }

  let membership = await store.findMembership(targetWorkspaceId, sessionMeta.userId);
  if (!membership && !options.requestedWorkspaceId && options.onMissingSelection) {
    const replacement = await options.onMissingSelection(sessionMeta.userId, targetWorkspaceId);
    if (replacement) membership = await store.findMembership(replacement, sessionMeta.userId);
  }
  if (!membership) {
    if (options.requestedWorkspaceId && options.requestedWorkspaceId !== sessionMeta.workspaceId) {
      throw new CloudError(
        'WORKSPACE_FORBIDDEN',
        'You do not have access to the requested workspace.',
        { status: 403 },
      );
    }
    return null;
  }

  return {
    auth: {
      workspaceId: membership.workspace.id,
      userId: membership.user.id,
      role: membership.role,
      scopes: [...roleAllowedScopes(membership.role)],
      authMode: options.authMode,
      authMethod: 'session_cookie',
      entry: 'web',
      externalWorkspaceId: membership.workspace.externalWorkspaceId,
      workspaceType: membership.workspace.workspaceType === 'team' ? 'team' : 'personal',
      authUserId: membership.user.oidcSub,
      appUserId: membership.user.appUserId ?? null,
      sessionId: sessionMeta.id,
      email: membership.user.email,
      displayName: membership.user.displayName,
      avatarUrl: membership.user.avatarUrl,
    },
    csrfTokenHash: sessionMeta.csrfTokenHash,
    tokenHash,
    expiresAt: new Date(sessionMeta.expiresAtMs),
  };
}

/**
 * Boolean-only browser session probe for document-level auth hints (`<meta name="openmotion-auth">`
 * and the navigation-scoped editor preloads it gates).
 *
 * A cookie being present proves nothing: expired or revoked `om_session` tokens must resolve to
 * guest so auth-only preloads never fire 401s on a stale cookie. Uses the same authoritative local
 * PG `auth_sessions` lookup as `/motion-api/*` (with the shared short-lived cache) and never throws.
 */
export async function hasActiveBrowserSessionToken(
  store: AuthStore,
  rawToken: string,
  options: {
    authMode: AuthMode;
    cache?: AuthKeyValueCache;
  },
): Promise<boolean> {
  try {
    return Boolean(
      await resolveBrowserSession(store, rawToken, {
        ...options,
        // Never treat a signed-in user as logged out just because their last active team workspace was removed (OPEND-8359).
        onMissingSelection: async (userId) => {
          const remaining = await store.listUserWorkspaces(userId);
          return (remaining.find((w) => w.workspaceType !== 'team') ?? remaining[0])?.id;
        },
      }),
    );
  } catch {
    return false;
  }
}

export async function revokeBrowserSession(
  store: AuthStore,
  input: { sessionId?: string; rawToken?: string; tokenHash?: string },
  cache?: AuthKeyValueCache,
): Promise<boolean> {
  const tokenHash = input.tokenHash ?? (input.rawToken ? sha256Hex(input.rawToken) : undefined);
  let revoked = false;
  if (tokenHash) {
    revoked = (await revokeSessionAndLineage(store, cache, tokenHash)).revoked;
    if (cache) {
      await cache.del(sessionCacheKey(tokenHash));
      await cache.del(amrPilotSessionCacheKey(tokenHash));
      await cache.del(oneTapSessionBindingCacheKey(tokenHash)).catch(() => {});
    }
  } else if (input.sessionId) {
    revoked = await store.revokeSessionById(input.sessionId);
  }
  return revoked;
}

async function revokeSessionAndLineage(
  store: AuthStore,
  cache: AuthKeyValueCache | undefined,
  tokenHash: string,
): Promise<{ revoked: boolean; partners: string[] }> {
  const lineage = store.sessionLineage;
  if (!lineage) return { revoked: await store.revokeSessionByTokenHash(tokenHash), partners: [] };
  const own = await lineage.revokeByTokenHash(tokenHash);
  if (!own.lineageRoot) return { revoked: own.revoked, partners: [] };
  const partners = (await lineage.revoke(own.lineageRoot)).filter(hash => hash !== tokenHash);
  if (cache) {
    for (const hash of partners) await discardSessionState(cache, hash);
  }
  return { revoked: own.revoked, partners };
}

/** Server-side state kept per browser session; cleared for every member a lineage revocation ends. */
async function discardSessionState(cache: AuthKeyValueCache, tokenHash: string): Promise<void> {
  for (const key of [
    sessionCacheKey(tokenHash),
    amrPilotSessionCacheKey(tokenHash),
    oneTapSessionBindingCacheKey(tokenHash),
    oneTapSessionProofCacheKey(tokenHash),
    oidcIdTokenCacheKeyForHash(tokenHash),
    oidcEndSessionOnLogoutCacheKeyForHash(tokenHash),
  ]) {
    // fail-open: best-effort cleanup; the PG revocation above already ended the session.
    await cache.del(key).catch(() => {});
  }
}

/**
 * Revokes the session and every other session of its sign-in lineage (a merged-site hand-off links the
 * application-host session and the merged-host sessions handed off from it), with their cached state. Returns the
 * other sessions' token hashes it revoked; outside a lineage it revokes only this session and returns none.
 * {@link revokeBrowserSession} calls it, so sign-out and account switches end the whole lineage. PG is authoritative.
 */
export async function revokeSessionLineage(
  store: AuthStore,
  cache: AuthKeyValueCache | undefined,
  input: { tokenHash: string },
): Promise<string[]> {
  return (await revokeSessionAndLineage(store, cache, input.tokenHash)).partners;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isMutatingMethod(method: string): boolean {
  return MUTATING_METHODS.has(method.toUpperCase());
}

/**
 * CSRF defense for cookie-authenticated mutations.
 * Requires `Origin` to match `APP_PUBLIC_ORIGIN` exactly (never `'null'` or foreign origin).
 * If `Origin` is omitted by a browser, falls back to `Sec-Fetch-Site: same-origin` or matching `Referer`.
 */
export function verifyCsrfOrigin(request: Request, publicOrigin: string): boolean {
  let expectedOrigin: string;
  try {
    expectedOrigin = new URL(publicOrigin).origin;
  } catch {
    return false;
  }

  const originHeader = request.headers.get('origin');
  if (originHeader !== null) {
    const trimmed = originHeader.trim();
    if (!trimmed || trimmed.toLowerCase() === 'null') return false;
    try {
      return new URL(trimmed).origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite === 'same-origin') {
    return true;
  }

  const referer = request.headers.get('referer');
  if (referer) {
    try {
      return new URL(referer).origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  return false;
}

/** Server-only HMAC key that binds upgrade-handoff retry URLs to the originating browser session. */
export function resolveTrackingAttestationSecret(config: {
  SESSION_SECRET?: string;
  APP_PUBLIC_ORIGIN: string;
}): string {
  const base = config.SESSION_SECRET?.trim() || `om-dev-track-att:${config.APP_PUBLIC_ORIGIN}`;
  return createHmac('sha256', base).update('openmotion:tracking-attestation:v1', 'utf8').digest('hex');
}
