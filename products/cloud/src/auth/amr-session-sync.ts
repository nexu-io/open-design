import { Hono, type Context } from 'hono';
import type { AppConfig } from '../infra/config.ts';
import { createLogger } from '../infra/logger.ts';
import { isAmrOneTapError, type AmrIdentityClient, type AmrOneTapError } from './amr-identity.ts';
import type { AuthEnv } from './middleware.ts';
import { oneTapSessionBindingCacheKey, parseCookies, readBrowserSessionToken, resolveBrowserSession } from './session.ts';
import { sha256Hex, type AuthKeyValueCache, type AuthStore } from './store.ts';

/**
 * Post-sign-in AMR browser session sync.
 *
 * Server-to-server sign-in paths (Google One Tap today) leave the browser without an AMR session, so a
 * mounted `/motion` silent sign-in (`prompt=none`) gets `login_required`. A same-origin hidden iframe
 * navigates `GET /auth/amr-session/sync`; when the current session is eligible it mints a one-time AMR
 * handoff ticket and redirects the iframe to AMR, which sets the AMR session cookie. Every other outcome
 * lands on the same-origin `GET /auth/amr-session/complete?result=<result>` page.
 */
export const AMR_SESSION_SYNC_PATH = '/auth/amr-session/sync';
export const AMR_SESSION_COMPLETE_PATH = '/auth/amr-session/complete';
const AMR_SESSION_PREFIX = '/auth/amr-session';

/** One Tap proofs have no revocation epoch, so syncing is only allowed shortly after sign-in. */
export const AMR_SESSION_SYNC_WINDOW_SEC = 10 * 60;
/** One sync for the sign-in page itself and one for the platform shell fallback. */
export const AMR_SESSION_SYNC_QUOTA = 2;
/** AMR console page used as the ticket target; only the cookie set before reaching it matters. */
const AMR_SESSION_SYNC_TARGET_PATH = '/dashboard';

export type AmrSessionSyncResult = 'skipped' | 'rejected' | 'unavailable';
const COMPLETE_RESULTS: ReadonlySet<string> = new Set(['ok', 'skipped', 'rejected', 'unavailable']);

const syncLog = createLogger({ bindings: { component: 'amr-session-sync' } });

/** One cache key per quota slot: each slot is consumed with an atomic GETDEL, so at most N tickets are minted. */
export function amrSessionSyncQuotaKey(tokenHash: string, slot: number): string {
  return `om:amr:session-sync:${tokenHash}:${slot}`;
}

/**
 * AMR handoff-ticket rejections that retrying with the same Motion session cannot fix: the stored
 * session proof is invalid, expired or no longer matches the account (401 SESSION_PROOF_INVALID), or
 * the proof's account no longer exists (404 USER_NOT_FOUND).
 */
export function isTerminalSessionProofRejection(error: AmrOneTapError): boolean {
  return (
    (error.status === 401 && error.code === 'SESSION_PROOF_INVALID') ||
    (error.status === 404 && error.code === 'USER_NOT_FOUND')
  );
}

/**
 * Grants the post-sign-in sync quota for a browser session (call after its AMR session proof is stored).
 * Best effort: a failure only means mounted Motion keeps its existing sign-in prompt.
 */
export async function grantAmrSessionSyncQuota(
  config: Pick<AppConfig, 'AMR_SESSION_SYNC_ENABLED'>,
  cache: AuthKeyValueCache | undefined,
  tokenHash: string,
): Promise<void> {
  if (!config.AMR_SESSION_SYNC_ENABLED || !cache?.getdel) return;
  try {
    for (let slot = 1; slot <= AMR_SESSION_SYNC_QUOTA; slot += 1) {
      await cache.set(amrSessionSyncQuotaKey(tokenHash, slot), '1', AMR_SESSION_SYNC_WINDOW_SEC);
    }
  } catch (error) {
    syncLog.warn('Failed to grant the AMR session sync quota', { error });
  }
}

export async function revokeAmrSessionSyncQuota(cache: AuthKeyValueCache | undefined, tokenHash: string): Promise<void> {
  if (!cache) return;
  for (let slot = 1; slot <= AMR_SESSION_SYNC_QUOTA; slot += 1) {
    await cache.del(amrSessionSyncQuotaKey(tokenHash, slot));
  }
}

async function consumeAmrSessionSyncQuota(cache: AuthKeyValueCache, tokenHash: string): Promise<boolean> {
  if (!cache.getdel) return false;
  for (let slot = 1; slot <= AMR_SESSION_SYNC_QUOTA; slot += 1) {
    if (await cache.getdel(amrSessionSyncQuotaKey(tokenHash, slot))) return true;
  }
  return false;
}

export interface AmrSessionSyncRouteDeps {
  config: AppConfig;
  store: AuthStore;
  cache?: AuthKeyValueCache;
  amrIdentity: AmrIdentityClient;
  readSessionProof(tokenHash: string): Promise<string | null>;
  deleteSessionProof(tokenHash: string): Promise<void>;
  isSafeHandoffUrl(url: string): boolean;
  isOneTapBindingRevoked(bindingHash: string): Promise<boolean>;
  hasUserLoggedOutSince(userId: string, startedEpoch: number): Promise<boolean>;
  explicitChallengeKey(bindingHash: string): string;
}

/** True when the session's One Tap sign-in was canceled, signed out or still awaits explicit confirmation. */
async function isSessionSyncBlocked(deps: AmrSessionSyncRouteDeps, cache: AuthKeyValueCache, tokenHash: string): Promise<boolean> {
  const raw = await cache.get(oneTapSessionBindingCacheKey(tokenHash));
  if (!raw) return true;
  const binding = JSON.parse(raw) as { bindingHash?: unknown; userId?: unknown; startedEpoch?: unknown };
  if (typeof binding.bindingHash !== 'string' || typeof binding.userId !== 'string' || typeof binding.startedEpoch !== 'number') {
    return true;
  }
  return (
    (await deps.isOneTapBindingRevoked(binding.bindingHash)) ||
    (await deps.hasUserLoggedOutSince(binding.userId, binding.startedEpoch)) ||
    // An explicit modal sign-in syncs only after the user confirmed the account (`/auth/one-tap/finish`).
    Boolean(await cache.get(deps.explicitChallengeKey(binding.bindingHash)))
  );
}

/**
 * Every `/auth/amr-session/*` response stays embeddable by the same origin: the platform shell treats an
 * unreadable iframe `load` as "reached AMR", so a same-origin page must never be blocked from framing.
 */
function noStoreHeaders(c: Context<AuthEnv>): void {
  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Content-Security-Policy', "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
  c.header('X-Frame-Options', 'SAMEORIGIN');
  c.header('X-Content-Type-Options', 'nosniff');
}

/** The AMR origin the Studio document must allow in `frame-src` for the sync redirect. */
export function amrSessionSyncFrameOrigin(
  config: Pick<AppConfig, 'AMR_SESSION_SYNC_ENABLED' | 'AUTH_MODE' | 'OPENDESIGN_API_URL' | 'OPENDESIGN_ONE_TAP_INTERNAL_URL' | 'OPENDESIGN_ONE_TAP_INTERNAL_TOKEN'>,
): string | null {
  // Mirrors when the sync route is mounted: hosted OIDC with server-to-server One Tap configured.
  if (!config.AMR_SESSION_SYNC_ENABLED || config.AUTH_MODE !== 'oidc') return null;
  if (!config.OPENDESIGN_ONE_TAP_INTERNAL_URL?.trim() || !config.OPENDESIGN_ONE_TAP_INTERNAL_TOKEN?.trim()) return null;
  try {
    const parsed = new URL(config.OPENDESIGN_API_URL);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : null;
  } catch {
    // fail-open: config validation already requires a URL; an unusable one simply disables the sync.
    return null;
  }
}

export function createAmrSessionSyncRoutes(deps: AmrSessionSyncRouteDeps): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const amrOrigin = amrSessionSyncFrameOrigin(deps.config);

  const finish = (c: Context<AuthEnv>, result: AmrSessionSyncResult, reason: string, extra: Record<string, unknown> = {}) => {
    // Structured breadcrumb only: never the ticket, handoff URL, session token or proof.
    syncLog.info('AMR session sync finished without a ticket', { result, reason, ...extra });
    return c.redirect(`${AMR_SESSION_COMPLETE_PATH}?result=${result}`, 302);
  };

  app.get(AMR_SESSION_SYNC_PATH, async (c) => {
    noStoreHeaders(c);
    if (!deps.config.AMR_SESSION_SYNC_ENABLED) return finish(c, 'skipped', 'disabled');
    // Only a same-origin iframe navigation may mint a ticket; cross-site pages, top-level loads, fetches
    // and bearer credentials never receive one.
    if (
      c.req.header('sec-fetch-site') !== 'same-origin' ||
      c.req.header('sec-fetch-dest') !== 'iframe' ||
      c.req.header('authorization')
    ) {
      return finish(c, 'skipped', 'request_not_allowed');
    }
    const rawSession = readBrowserSessionToken(parseCookies(c.req.header('cookie')));
    if (!rawSession || !deps.cache?.getdel || !amrOrigin) return finish(c, 'skipped', 'not_eligible');
    const tokenHash = sha256Hex(rawSession);

    let authUserId: string | null = null;
    let appUserId: string | null = null;
    let sessionProof: string | null = null;
    try {
      const resolved = await resolveBrowserSession(deps.store, rawSession, { authMode: deps.config.AUTH_MODE, cache: deps.cache });
      if (!resolved) return finish(c, 'skipped', 'no_session');
      sessionProof = await deps.readSessionProof(tokenHash);
      if (!sessionProof) return finish(c, 'skipped', 'no_proof');
      if (await isSessionSyncBlocked(deps, deps.cache, tokenHash)) return finish(c, 'skipped', 'session_blocked');
      if (!(await consumeAmrSessionSyncQuota(deps.cache, tokenHash))) return finish(c, 'skipped', 'no_quota');
      const enriched = await deps.amrIdentity.verifyAndEnrichAuthContext(deps.store, resolved.auth);
      authUserId = enriched.authUserId ?? null;
      appUserId = enriched.appUserId ?? null;
    } catch (error) {
      const status = (error as { status?: unknown })?.status;
      if (status === 401 || status === 403) return finish(c, 'rejected', 'identity_rejected', { status });
      return finish(c, 'unavailable', 'identity_unavailable');
    }
    if (!authUserId || !appUserId) return finish(c, 'skipped', 'no_identity');

    try {
      const ticket = await deps.amrIdentity.createOneTapHandoffTicket({
        authUserId,
        appUserId,
        sessionProof,
        targetPath: AMR_SESSION_SYNC_TARGET_PATH,
      });
      let handoffOrigin: string | null = null;
      try {
        handoffOrigin = new URL(ticket.handoffUrl).origin;
      } catch {
        // fail-open: an unparseable handoff URL is refused below as an unexpected origin.
        handoffOrigin = null;
      }
      // The Studio CSP only frames the AMR API origin, so any other handoff origin is refused.
      if (handoffOrigin !== amrOrigin || !deps.isSafeHandoffUrl(ticket.handoffUrl)) {
        return finish(c, 'unavailable', 'unexpected_handoff_origin');
      }
      syncLog.info('AMR session sync redirecting to AMR', { result: 'redirect' });
      return c.redirect(ticket.handoffUrl, 302);
    } catch (error) {
      if (isAmrOneTapError(error)) {
        if (isTerminalSessionProofRejection(error)) {
          await deps.deleteSessionProof(tokenHash).catch((deleteError: unknown) => {
            syncLog.warn('Failed to drop a rejected AMR session proof', { error: deleteError });
          });
          return finish(c, 'rejected', 'proof_rejected', { status: error.status, code: error.code });
        }
        if (error.code === 'ACCOUNT_BANNED' || error.code === 'ACCOUNT_FROZEN') {
          return finish(c, 'rejected', 'account_inactive', { status: error.status, code: error.code });
        }
        return finish(c, 'unavailable', 'ticket_unavailable', { status: error.status, code: error.code });
      }
      return finish(c, 'unavailable', 'ticket_unavailable');
    }
  });

  return app;
}

/**
 * Deployment-independent `/auth/amr-session/*` routes, mounted after the sync route: the completion page,
 * a silent `skipped` sync where One Tap is not configured, and frameable 404/405 responses.
 */
export function createAmrSessionFallbackRoutes(): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  app.get(AMR_SESSION_SYNC_PATH, (c) => {
    noStoreHeaders(c);
    syncLog.info('AMR session sync finished without a ticket', { result: 'skipped', reason: 'not_configured' });
    return c.redirect(`${AMR_SESSION_COMPLETE_PATH}?result=skipped`, 302);
  });
  app.get(AMR_SESSION_COMPLETE_PATH, (c) => {
    noStoreHeaders(c);
    const result = c.req.query('result');
    // The page carries no state; the shell reads `result` from the same-origin iframe location.
    const safe = result && COMPLETE_RESULTS.has(result) ? result : 'skipped';
    return c.html(`<!doctype html><meta charset="utf-8"><title></title><body data-result="${safe}"></body>`);
  });
  const fallback = (c: Context<AuthEnv>) => {
    noStoreHeaders(c);
    const knownPath = c.req.path === AMR_SESSION_SYNC_PATH || c.req.path === AMR_SESSION_COMPLETE_PATH;
    if (knownPath) c.header('Allow', 'GET, HEAD');
    return c.text(knownPath ? 'Method Not Allowed' : 'Not Found', knownPath ? 405 : 404);
  };
  app.all(AMR_SESSION_PREFIX, fallback);
  app.all(`${AMR_SESSION_PREFIX}/*`, fallback);
  return app;
}
