import { browserSessionStatus, hostedPopup, hostedPopupError } from './hosted-popup.ts';
import {
  HANDOFF_SILENT_PREFIX, SILENT_SIGNIN_COOKIE_PREFIX, SILENT_SIGNIN_COOKIE_MAX_AGE_SEC,
  parseSilentSignInAttempt, silentSignInCookieName, silentSignInCookie, markHandoffDenial, releaseHandoffGroup, HANDOFF_COOKIE_PREFIX,
} from './silent-signin.ts';
import { updateAccountSwitch, type AccountSwitchAction } from '../../shared/account-switch.ts';
import { redirectWithAccountSwitch, renderAuthPopupCallbackResponse, serializeScriptJson, studioLoginScript } from './browser-handoff.ts';
import { isPublicPricingTargetPath, normalizePricingTicket } from './pricing-ticket.ts';
import { canonicalPricingHref, LOCALIZED_PRICING_PREFIXES } from '../../shared/pricing-locales.ts';
import { LANDING_ATTRIBUTION_KEYS, readLoginInvitation, sanitizeLandingAttributionValue } from '../../tracking/landing-attribution.ts';
import { createHmac, randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import { sanitizeBrowserDeviceId, sanitizeEntryId, sanitizeHookId, type CloudTrackingHandle } from '../cloud-tracking.ts';
import { V2_COOKIE_NAMES, V2_HEADER_NAMES } from '../../tracking/v2/enums.ts';
import { normalizeStudio, normalizeWorkType, sanitizeV2EntityId, sanitizeV2ShortText, sanitizeV2Uuid } from '../../tracking/v2/contract.ts';
import { isProductionCloudConfig, type AppConfig } from '../infra/config.ts';
import { createLogger } from '../infra/logger.ts';
import { resolveTrustedClientIp, type WindowedRateLimiter } from '../infra/request-rate-limit.ts';
import {
  isSyntheticTraffic,
  recordAuthLoginAttempt,
  recordPilotGrantToken,
  recordUpgradeHandoffFailure,
  type UpgradeHandoffFailureKind,
  type UpgradeHandoffFailureStage,
} from '../observability/metrics.ts';
import { isUuid } from '../../shared/project-validation.ts';
import { sanitizeAuthPopupAttemptId } from '../../shared/auth-popup.ts';
import { applyOAuthConsentSecurityHeaders, applyOAuthRedirectSecurityHeaders, storeOAuthConsentToken, verifyAndConsumeOAuthConsentToken } from './oauth-consent-security.ts';
import { amrPilotAuthFromConfig, type AmrPilotAuthClient } from './amr-pilot-auth.ts';
import { createEmbeddedAuthRoutes, embeddedAuthConfigured, EMBEDDED_AUTH_COOKIE, revokeEmbeddedAttempt } from './embedded-auth.ts';
import { isAmrOneTapError, type AmrOneTapAttribution } from './amr-identity.ts';
import { createAmrSessionFallbackRoutes, grantAmrSessionSyncQuota, revokeAmrSessionSyncQuota } from './amr-session-sync.ts';
import { mountOneTapSessionRoutes } from './amr-session-sync-routes.ts';
import {
  oneTapExplicitChallengeKey,
  createOneTapRateLimiter,
  invalidIssuedOneTapBindingResponse,
  missingOneTapBindingResponse,
  rememberExplicitOneTapChallenge,
  rememberIssuedOneTapBinding,
  parseJsonCookieRecord,
  sanitizeOneTapAttribution,
  sanitizeOptionalShortString,
  sanitizeTouchAttributionRecord,
  verifyIssuedOneTapBinding,
} from './one-tap-rate-limit.ts';
import {
  DESKTOP_OIDC_CTX_TTL_SEC,
  DesktopOidcProvenanceStore,
  isSafeOpenDesignHandoffUrl,
  mountDesktopHandoffRoutes,
  parseDesktopStartReturnTo,
} from './desktop-handoff.ts';
import { finishOidcProbe, OIDC_PROBE_COOKIE, OidcAttempt } from './oidc-diagnostics.ts';
import {
  appendLoginEntry,
  htmlNoticeResponse,
  prefersHtmlResponse,
  renderSignInFailedHtml,
  renderUpgradeHandoffNoticeHtml,
  renderUpgradeHandoffUnavailableHtml,
} from './browser-notices.ts';
import { GithubEmailUnverifiedError, OIDC_RESTART_TTL_SEC, OIDC_TX_TTL_SEC, type VerifiedOidcTransaction } from './oidc.ts';
import { syncAmrWorkspacesForUser } from './workspace-sync.ts';
import { createAuthMiddleware, getAuthContext, type AuthEnv, type AuthMiddlewareDeps } from './middleware.ts';
import {
  buildAuthorizationServerMetadata,
  buildOAuth21Config,
  buildProtectedResourceMetadata,
  exchangeOAuthToken,
  formatRedirectHostLabel,
  httpsRedirectHostname,
  isAllowedHttpsHost,
  isVerifiedOAuthRedirectUri,
  issueAuthorizationCode,
  registerOAuthClient,
  renderOAuthConsentHtml,
  revokeOAuthToken,
  unlistedOAuthCallback,
  validateAuthorizeRequest,
  type OAuth21Config,
} from './oauth21.ts';
import { createPat, listPats, revokePat } from './pat.ts';
import {
  authenticatePilotOAuthClient,
  isPilotOAuthClient,
  parseBasicClientAuth,
  refreshPilotTurnTokens,
} from './pilot-turn-grants.ts';
import { resolvePreviewTokenSecret } from './preview-token.ts';
import {
  resolveMcpBillingDestination,
  resolveMcpBillingToken,
} from '../services/mcp-billing.ts';
import {
  DEFAULT_SESSION_TTL_SEC,
  DESKTOP_OIDC_CTX_COOKIE_NAME,
  OIDC_INTENT_COOKIE_NAME,
  OIDC_TX_COOKIE_NAME,
  ONETAP_BINDING_MAX_TTL_SEC,
  ONETAP_CTX_COOKIE_NAME,
  ONETAP_CTX_COOKIE_PREFIX,
  ONETAP_CTX_TTL_SEC,
  SESSION_COOKIE_NAME,
  clearCookie,
  createBrowserSession,
  isHttpsOrigin,
  isSilentSessionCookieName,
  oidcEndSessionOnLogoutCacheKey,
  oidcIdTokenCacheKey,
  amrPilotSessionCacheKey,
  oneTapBindingTtlSec,
  oneTapChallengeCookieName,
  oneTapRevokedBindingCacheKey,
  oneTapSessionBindingCacheKey,
  oneTapSessionProofCacheKey,
  oneTapUserLogoutEpochCacheKey,
  parseCookies,
  readBrowserSessionToken,
  resolveBrowserSession,
  resolveTrackingAttestationSecret,
  revokeBrowserSession,
  serializeCookie,
  silentSessionBinding,
  silentSessionCookieName,
  verifyCsrfOrigin,
} from './session.ts';
import { assertSafeReturnTo, randomBase64Url, sha256Hex, timingSafeStringEqual } from './store.ts';
import { mergedSiteOrigins } from '../infra/merged-site.ts';
import { internalReturnTo, mergedSiteCallbackUrl, publicBillingReturn, publicPageFor, requestAppOrigin } from './merged-site-auth.ts';
import {
  buildReproofReturnToPath, isTerminalSessionProofRejection, readReproofStage, REPROOF_QUERY_KEYS, restoreReproofWorkspace,
} from './upgrade-reproof.ts';

const OIDC_RESTART_COOKIE = 'om_oidc_restart';
const OAUTH_CONSENT_TTL_SEC = 600;
const ONETAP_CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const UPGRADE_ALLOWED_TARGET_PREFIXES = ['/dashboard', '/cloud/dashboard', '/pricing', '/plans', ...LOCALIZED_PRICING_PREFIXES] as const;
// Attribution the upgrade handoff may forward to the console. Studio's cloud subscription and plan links emit
// `od_placement_id`, so the allowlist must carry it or placement attribution survives the direct console URL only.
const UPGRADE_ATTRIBUTION_QUERY_KEYS = [
  'billing',
  'rechargeAmount',
  'surface',
  'device_id',
  'hook_id',
  'entry_id',
  'studio',
  'work_type',
  'od_origin',
  'od_entry_source',
  'od_entry_id',
  'od_entry_at',
  'od_ref_share',
  'od_ref_work',
  'ref',
  'test_run_id',
  'od_placement_id', 'od_campaign_id',
  'od_mcp_client',
  'game_id',
  'template_id', 'hub_id',
  'plan', 'plan_id', 'billing_cycle', 'interval', 'billing_interval', 'checkout',
  ...LANDING_ATTRIBUTION_KEYS,
] as const;


function isRechargeTargetPath(targetPath: string): boolean {
  try {
    return new URL(targetPath, 'https://example.invalid').searchParams.get('billing') === 'recharge';
  } catch {
    return false;
  }
}

function resolveGuestPricingRedirectUrl(targetPath: string, config: AppConfig): string | null {
  if (!isPublicPricingTargetPath(targetPath)) return null;
  try {
    const parsedTarget = new URL(targetPath, 'https://example.invalid');
    const baseSource = config.OPENDESIGN_PRICING_URL ?? config.OPENDESIGN_CONSOLE_URL;
    const baseUrl = new URL(baseSource);
    const pathname = parsedTarget.pathname === '/plans' ? '/pricing' : parsedTarget.pathname;
    const dest = new URL(`${pathname}${parsedTarget.search}`, baseUrl.origin);
    return isSafeOpenDesignHandoffUrl(dest.href, config) ? canonicalPricingHref(dest) : null;
  } catch {
    return null;
  }
}

const RECOMMENDED_PLAN_VALUES = new Set(['go', 'plus', 'pro', 'max', 'ultra']), BILLING_CYCLE_VALUES = new Set(['monthly', 'yearly']);
function sanitizeUpgradeAttributionValue(key: string, value: string | null): string | undefined {
  if (key === 'plan' || key === 'plan_id') return value && RECOMMENDED_PLAN_VALUES.has(value.trim()) ? value.trim() : undefined;
  if (key === 'interval' && (value === 'month' || value === 'year')) return value;
  if (key === 'billing_cycle' || key === 'interval' || key === 'billing_interval') return value && BILLING_CYCLE_VALUES.has(value.trim()) ? value.trim() : undefined;
  if (key === 'checkout') return value?.trim() === 'auto' ? 'auto' : undefined;
  const landingKey = LANDING_ATTRIBUTION_KEYS.find(candidate => candidate === key);
  return landingKey ? sanitizeLandingAttributionValue(landingKey, value) : sanitizeOptionalShortString(value, 256);
}

function extractUpgradeAttributionParams(reqUrl: string): URLSearchParams {
  const params = new URLSearchParams();
  try {
    const parsed = new URL(reqUrl);
    for (const key of UPGRADE_ATTRIBUTION_QUERY_KEYS) {
      const value = sanitizeUpgradeAttributionValue(key, parsed.searchParams.get(key));
      if (value) params.set(key, value);
    }
  } catch {
    // Ignore unparseable request URL.
  }
  return params;
}

function resolveSafeUpgradeTargetPath(
  rawTargetPath: string | undefined,
  attributionParams: URLSearchParams,
  billingReturn = false,
): string {
  let pathname = '/dashboard';
  const merged = new URLSearchParams();

  if (
    rawTargetPath &&
    rawTargetPath.startsWith('/') &&
    !rawTargetPath.startsWith('//') &&
    !rawTargetPath.includes('\\') &&
    !ONETAP_CONTROL_CHAR_RE.test(rawTargetPath)
  ) {
    try {
      const parsed = new URL(rawTargetPath, 'https://example.invalid');
      const normalized = parsed.pathname.replace(/\/+$/, '') || '/';
      const allowed = UPGRADE_ALLOWED_TARGET_PREFIXES.some(
        (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
      );
      if (allowed || (billingReturn && ['/wallet', '/subscription'].includes(parsed.pathname))) {
        pathname = parsed.pathname;
        for (const [key, value] of parsed.searchParams.entries()) {
          if (
            (UPGRADE_ATTRIBUTION_QUERY_KEYS as readonly string[]).includes(key) &&
            sanitizeUpgradeAttributionValue(key, value)
          ) {
            merged.set(key, value.trim());
          }
        }
      }
    } catch {
      // Fall back to /dashboard.
    }
  }

  for (const [key, value] of attributionParams.entries()) {
    merged.set(key, value);
  }
  const qs = merged.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

function resolveFallbackUpgradeRedirectUrl(targetPath: string, config: AppConfig): string | null {
  try {
    const parsedTarget = new URL(targetPath, 'https://example.invalid');
    const isPublicPricing = isPublicPricingTargetPath(targetPath);
    const baseSource = isPublicPricing
      ? (config.OPENDESIGN_PRICING_URL ?? config.OPENDESIGN_CONSOLE_URL)
      : config.OPENDESIGN_CONSOLE_URL;
    const baseUrl = new URL(baseSource);
    const pathname = parsedTarget.pathname === '/plans' ? '/pricing' : parsedTarget.pathname;
    const basePrefix = isPublicPricing ? '' : baseUrl.pathname.replace(/\/+$/, '');
    const resolvedPathname =
      basePrefix && !pathname.startsWith(`${basePrefix}/`) && pathname !== basePrefix
        ? `${basePrefix}${pathname}`
        : pathname;
    const dest = new URL(`${resolvedPathname}${parsedTarget.search}`, baseUrl.origin);
    return isSafeOpenDesignHandoffUrl(dest.href, config) ? canonicalPricingHref(dest) : null;
  } catch {
    return null;
  }
}

/**
 * The fields of a `POST /oauth/token` request and the client it names (HTTP Basic or body credentials).
 * Hono caches the body, so the request can be read again by a later handler.
 */
export async function readOAuthTokenRequest(c: Context): Promise<{
  body: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
}> {
  const contentType = c.req.header('content-type') ?? '';
  const body: Record<string, string> = {};
  if (contentType.includes('application/json')) {
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === 'string') body[k] = v;
    }
  } else {
    const params = new URLSearchParams(await c.req.text());
    for (const [k, v] of params.entries()) body[k] = v;
  }
  const basic = parseBasicClientAuth(c.req.header('authorization'));
  return { body, clientId: basic?.clientId ?? body.client_id, clientSecret: basic?.clientSecret ?? body.client_secret };
}

export interface AuthRoutesDeps extends AuthMiddlewareDeps {
  motionLane?: boolean;
  amrPilotAuth?: AmrPilotAuthClient;
  authRateLimiter?: WindowedRateLimiter;
  oauth21?: OAuth21Config;
  cloudTracking?: CloudTrackingHandle;
  onBrowserLogout?: (sessionKey: string) => Promise<void>;
  onUserLogout?: (identity: {
    userId: string;
    appUserId?: string | null;
    authUserId?: string | null;
  }) => Promise<void>;
  onPatRevoked?: (tokenId: string) => Promise<void>;
}

const AUTH_ATTR_COOKIE_NAME = 'om_auth_attr';
/**
 * Silent sign-in: a `prompt=none` attempt started by Studio to adopt an existing OpenDesign session without
 * interaction. It runs automatically on ordinary page loads, so it must never disturb an interactive sign-in that
 * is in flight in another tab:
 *
 * - its OIDC `state` carries {@link SILENT_SIGNIN_STATE_PREFIX}, so the callback classifies the attempt from the
 *   query alone (even after its cookie expired);
 * - its transaction secret, return path and attribution live in a cookie named after that state, never in the
 *   shared `om_oidc_tx` / `om_auth_attr` cookies, and the callback clears only that cookie.
 */
const SILENT_SIGNIN_STATE_PREFIX = 's.';

/** Lightweight same-origin landing page for Studio's hidden sync frame. */
const SILENT_SIGNIN_COMPLETE_PATH = '/auth/silent-complete';
/** Query flag Studio reads after a silent sign-in found no usable OpenDesign session. */
export const SILENT_SIGNIN_MISS_QUERY_PARAM = 'od_sso';

function isSilentSignInState(state: string): boolean {
  return state.startsWith(SILENT_SIGNIN_STATE_PREFIX);
}

function flaggedReturnLocation(returnTo: string, flag: string, value: string): string {
  const target = new URL(assertSafeReturnTo(returnTo), 'http://local.invalid');
  // Dot segment normalization can expose a second leading slash. Revalidate
  // the path before serializing it as a relative Location.
  if (assertSafeReturnTo(target.pathname) !== target.pathname) return `/?${flag}=${value}`;
  target.searchParams.set(flag, value);
  return assertSafeReturnTo(target.pathname + target.search + target.hash);
}

function silentSignInMissLocation(returnTo: string): string {
  return flaggedReturnLocation(returnTo, SILENT_SIGNIN_MISS_QUERY_PARAM, 'miss');
}

/** Redirect hosts (never full URIs) for DCR audit logs; input may be unvalidated request JSON. */
function describeRedirectHosts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 10)
    .map((uri) => (typeof uri === 'string' ? formatRedirectHostLabel(uri).slice(0, 200) : typeof uri));
}

/**
 * Mounts:
 * - `/auth/login`, `/auth/callback`, `/auth/logout`, `/auth/me`
 * - `/auth/desktop/start`, `/auth/desktop/exchange`
 * - `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp`
 * - `/.well-known/oauth-authorization-server`
 * - `/oauth/register`, `/oauth/authorize` (GET/POST), `/oauth/token`, `/oauth/revoke`
 * - `/motion-api/tokens` (GET/POST), `/motion-api/tokens/:id` (DELETE)
 */
export function createAuthRoutes(deps: AuthRoutesDeps): Hono<AuthEnv> {
  const amrPilotAuth = deps.amrPilotAuth ?? amrPilotAuthFromConfig(deps.config);
  const app = new Hono<AuthEnv>();
  const oauthCfg = deps.oauth21 ?? buildOAuth21Config(deps.config);
  const oauthLog = createLogger({ bindings: { component: 'oauth' } });
  const warnUnlistedCallbacks = (stage: 'registration' | 'authorization', redirectUris: string[]) => {
    const callbacks = redirectUris.flatMap(uri => {
      const callback = unlistedOAuthCallback(uri);
      return callback ? [{ scheme: callback.scheme.slice(0, 64), hostname: callback.hostname.slice(0, 200) }] : [];
    });
    if (callbacks.length) oauthLog.warn(`oauth ${stage} with unlisted desktop callback`, { callbacks });
  };
  const secureCookie = isHttpsOrigin(deps.config.APP_PUBLIC_ORIGIN);
  const { motionLane } = deps;
  function accountSwitchScript(state: string, action: AccountSwitchAction): string {
    if (!motionLane || !state || isSilentSignInState(state)) return '';
    // Derive an opaque attempt nonce without putting OIDC state in browser storage.
    const id = sha256Hex('account-switch:' + state);
    return `try { (${updateAccountSwitch.toString()})(window.localStorage, window, ${serializeScriptJson(id)}, ${serializeScriptJson(action)}); } catch {}`;
  }

  const authMiddleware = createAuthMiddleware({ ...deps, oauth21: oauthCfg });
  const desktopOidcProvenanceStore = new DesktopOidcProvenanceStore(deps.cache);
  const trackingAttestationSecret = resolveTrackingAttestationSecret(deps.config);

  // Server-side AMR Motion sessionProof store (keyed by session tokenHash) required by
  // AMR /api/internal/auth/one-tap/handoff-ticket so Motion proves AMR actually authenticated
  // this user (via One Tap exchange or OIDC id_token claim) before minting a billing handoff ticket.
  const SESSION_PROOF_TTL_SEC = DEFAULT_SESSION_TTL_SEC;
  // AMR advertises when a proof stops verifying; never keep it past that or past the Motion session.
  // An unparseable expiry falls back to the session lifetime (AMR still rejects an expired proof,
  // which the upgrade handoff turns into a fresh sign-in); a past expiry yields 0 so nothing is stored.
  const resolveSessionProofTtlSec = (expiresAt: string | undefined): number => {
    const expiresAtMs = expiresAt ? Date.parse(expiresAt) : Number.NaN;
    if (!Number.isFinite(expiresAtMs)) return SESSION_PROOF_TTL_SEC;
    return Math.max(0, Math.min(SESSION_PROOF_TTL_SEC, Math.floor((expiresAtMs - Date.now()) / 1000)));
  };
  const localSessionProofs = new Map<string, { proof: string; expiresAt: number }>();
  const saveSessionProof = async (tokenHash: string, proof: string, ttlSec = SESSION_PROOF_TTL_SEC): Promise<void> => {
    const trimmed = proof.trim();
    if (!trimmed || ttlSec <= 0) return;
    if (deps.cache) {
      await deps.cache.set(oneTapSessionProofCacheKey(tokenHash), trimmed, ttlSec);
      return;
    }
    localSessionProofs.set(tokenHash, { proof: trimmed, expiresAt: Date.now() + ttlSec * 1000 });
  };
  const readSessionProof = async (tokenHash: string): Promise<string | null> => {
    if (deps.cache) {
      return (await deps.cache.get(oneTapSessionProofCacheKey(tokenHash))) ?? null;
    }
    const entry = localSessionProofs.get(tokenHash);
    if (!entry || entry.expiresAt <= Date.now()) {
      localSessionProofs.delete(tokenHash);
      return null;
    }
    return entry.proof;
  };
  const deleteSessionProof = async (tokenHash: string): Promise<void> => {
    localSessionProofs.delete(tokenHash);
    if (deps.cache) {
      await deps.cache.del(oneTapSessionProofCacheKey(tokenHash));
    }
  };

  function rotateSignInIntent(headers: Headers, cookies: Record<string, string>) {
    headers.append('Set-Cookie', serializeCookie(OIDC_INTENT_COOKIE_NAME, randomBase64Url(18), {
      secure: secureCookie, maxAgeSec: DEFAULT_SESSION_TTL_SEC + SILENT_SIGNIN_COOKIE_MAX_AGE_SEC,
    }));
    for (const name of Object.keys(cookies)) {
      if (isSilentSessionCookieName(name)) {
        headers.append('Set-Cookie', clearCookie(name, secureCookie, '/'));
      }
    }
  }

  async function discardSilentSession(token: string) {
    await revokeBrowserSession(deps.store, { rawToken: token }, deps.cache);
    await deleteSessionProof(sha256Hex(token));
    await revokeAmrSessionSyncQuota(deps.cache, sha256Hex(token));
    await deps.cache?.del(oidcIdTokenCacheKey(token));
  }

  async function cancelPendingSilentSignIns(cookies: Record<string, string>) {
    for (const [name, value] of Object.entries(cookies)) {
      if (!name.startsWith(SILENT_SIGNIN_COOKIE_PREFIX)) continue;
      const { txCookieValue } = parseSilentSignInAttempt(value);
      if (!txCookieValue) continue;
      const grant = await deps.oidc?.readSilentSession(txCookieValue, true);
      if (name.startsWith(HANDOFF_COOKIE_PREFIX)) await releaseHandoffGroup(deps.cache, txCookieValue);
      if (grant) await discardSilentSession(grant.token);
    }
  }

  // Server-side logout revocation barrier: prevents in-flight One Tap exchanges from issuing
  // an om_session after a concurrent /auth/logout completes in another tab.
  let barrierSeq = 0;
  const nextBarrierEpoch = (): number => {
    barrierSeq += 1;
    return Date.now() * 1000 + (barrierSeq % 1000);
  };
  const localRevokedBindings = new Map<string, number>();
  const localUserLogoutEpochs = new Map<string, number>();
  const loginBarrierTtlSec = Math.max(ONETAP_BINDING_MAX_TTL_SEC, ONETAP_CTX_TTL_SEC);
  const revokedBindingCacheKey = oneTapRevokedBindingCacheKey;
  const userLogoutEpochCacheKey = oneTapUserLogoutEpochCacheKey;

  const revokeOneTapBinding = async (bindingHash: string): Promise<void> => {
    const expiresAt = Date.now() + DEFAULT_SESSION_TTL_SEC * 1000;
    if (deps.cache) {
      await deps.cache.set(revokedBindingCacheKey(bindingHash), String(expiresAt), DEFAULT_SESSION_TTL_SEC);
    } else {
      localRevokedBindings.set(bindingHash, expiresAt);
    }
  };
  const isOneTapBindingRevoked = async (bindingHash: string): Promise<boolean> => {
    if (deps.cache) {
      const val = await deps.cache.get(revokedBindingCacheKey(bindingHash));
      return Boolean(val);
    }
    const expiresAt = localRevokedBindings.get(bindingHash);
    if (!expiresAt) return false;
    if (expiresAt <= Date.now()) {
      localRevokedBindings.delete(bindingHash);
      return false;
    }
    return true;
  };
  const recordUserLogoutBarrier = async (userId: string): Promise<void> => {
    const epoch = nextBarrierEpoch();
    if (deps.cache) {
      await deps.cache.set(userLogoutEpochCacheKey(userId), String(epoch), loginBarrierTtlSec);
      return;
    }
    const cutoffEpoch = (Date.now() - loginBarrierTtlSec * 1000) * 1000;
    for (const [key, recordedEpoch] of localUserLogoutEpochs.entries()) {
      if (recordedEpoch < cutoffEpoch) {
        localUserLogoutEpochs.delete(key);
      }
    }
    localUserLogoutEpochs.set(userId, epoch);
  };
  const hasUserLoggedOutSince = async (userId: string, startedEpoch: number): Promise<boolean> => {
    if (deps.cache) {
      const raw = await deps.cache.get(userLogoutEpochCacheKey(userId));
      const parsed = raw ? Number(raw) : NaN;
      return Number.isFinite(parsed) && parsed > startedEpoch;
    }
    const localEpoch = localUserLogoutEpochs.get(userId);
    if (localEpoch === undefined) return false;
    const cutoffEpoch = (Date.now() - loginBarrierTtlSec * 1000) * 1000;
    if (localEpoch < cutoffEpoch) {
      localUserLogoutEpochs.delete(userId);
      return false;
    }
    return localEpoch > startedEpoch;
  };

  if (embeddedAuthConfigured(deps.config) && deps.cache?.getdel && deps.amrIdentity && amrPilotAuth) {
    app.route('/auth/embedded', createEmbeddedAuthRoutes({
      config: deps.config, cache: deps.cache, store: deps.store, identity: deps.amrIdentity, pilot: amrPilotAuth, limiter: deps.authRateLimiter,
      cancelSilent: async cookies => {
        await cancelPendingSilentSignIns(cookies);
        for (const [name, value] of Object.entries(cookies)) {
          if (name === ONETAP_CTX_COOKIE_NAME || name.startsWith(ONETAP_CTX_COOKIE_PREFIX)) {
            await revokeOneTapBinding(sha256Hex(value));
          }
        }
      }, rotateIntent: rotateSignInIntent,
      nextEpoch: nextBarrierEpoch, loggedOut: hasUserLoggedOutSince,
      saveSessionProof: (tokenHash, proof, expiresAt) => saveSessionProof(tokenHash, proof, resolveSessionProofTtlSec(expiresAt)),
    }));
  }

  const isTrustedSynthetic = (c: { req: { url: string; raw: Request }; env?: unknown }): boolean =>
    isSyntheticTraffic({
      url: c.req.url,
      headers: c.req.raw.headers,
      remoteAddress: (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress,
      authToken: deps.config.SYNTHETIC_PROBE_TOKEN,
      allowUntrustedMarkers: !isProductionCloudConfig(deps.config),
    });

  // -------------------------------------------------------------------------
  // RFC 9728 & RFC 8414 Well-Known Metadata
  // -------------------------------------------------------------------------

  const serveProtectedResourceMetadata = (c: { json: (data: unknown, status?: 200) => Response; header: (k: string, v: string) => void }) => {
    c.header('Cache-Control', 'public, max-age=300');
    return c.json(buildProtectedResourceMetadata(oauthCfg), 200);
  };

  app.get('/.well-known/oauth-protected-resource', (c) => serveProtectedResourceMetadata(c));
  app.get('/.well-known/oauth-protected-resource/mcp', (c) => serveProtectedResourceMetadata(c));

  app.get('/.well-known/oauth-authorization-server', (c) => {
    if (oauthCfg.mode !== 'proxy') {
      return c.json(
        {
          code: 'NOT_FOUND',
          error: 'Authorization server metadata is delegated to the external OIDC issuer',
          issuer: oauthCfg.issuer,
        },
        404,
      );
    }
    c.header('Cache-Control', 'public, max-age=300');
    return c.json(buildAuthorizationServerMetadata(oauthCfg), 200);
  });

  // -------------------------------------------------------------------------
  // Browser OIDC Login / Callback / Logout / Me
  // -------------------------------------------------------------------------

  app.get('/auth/login', async (c) => {
    const returnTo = assertSafeReturnTo(internalReturnTo(deps.config, c.req.raw, c.req.query('returnTo')));
    const cookies = parseCookies(c.req.header('cookie'));
    const dntSuppressed = c.req.header('dnt') === '1' || c.req.header('sec-gpc') === '1' || c.req.query('tracking') === 'off';
    // A query entry must not borrow the other half of a pair from a different source.
    const queryEntry = c.req.query('hook_id') !== undefined || c.req.query('entry_id') !== undefined;
    const hookId = dntSuppressed ? undefined : sanitizeHookId(
      queryEntry ? c.req.query('hook_id') : c.req.header(V2_HEADER_NAMES.hookId),
    );
    const entryId = hookId ? sanitizeEntryId(
      queryEntry ? c.req.query('entry_id') : c.req.header(V2_HEADER_NAMES.entryId),
    ) ?? randomUUID() : undefined;
    const traceId = dntSuppressed ? undefined :
      sanitizeV2EntityId(c.req.query('trace_id') ?? c.req.header(V2_HEADER_NAMES.traceId) ?? c.req.header('x-request-id'));
    const deviceId = dntSuppressed
      ? undefined
      : (sanitizeBrowserDeviceId(c.req.query('device_id')) ??
        sanitizeBrowserDeviceId(c.req.header(V2_HEADER_NAMES.deviceId)) ??
        sanitizeBrowserDeviceId(cookies[V2_COOKIE_NAMES.deviceId]));
    const switchAccount = c.req.query('switch') === '1';
    const prompt = c.req.query('prompt') ?? (switchAccount ? 'login' : null);
    const popup = c.req.query('popup') === '1' && !parseDesktopStartReturnTo(returnTo);
    const popupAttemptId = popup ? sanitizeAuthPopupAttemptId(c.req.query('popup_id')) : undefined;
    const silent = prompt === 'none' && !switchAccount && !popup && !parseDesktopStartReturnTo(returnTo);

    // Build Tracking v2 login handoff parameters forwarded to AMR (AMR owns `signin_finished`).
    const v2Handoff: Record<string, string> = { surface: 'cloud_web', ...(!dntSuppressed && readLoginInvitation(new URL(c.req.url).searchParams)) };
    if (deviceId) v2Handoff.device_id = deviceId;
    if (hookId && entryId) {
      v2Handoff.hook_id = hookId;
      v2Handoff.entry_id = entryId;
      v2Handoff.attempt_id = randomUUID();
    }
    if (traceId) v2Handoff.trace_id = traceId;
    const rawStudio = c.req.query('studio') ?? c.req.header(V2_HEADER_NAMES.studio);
    if (rawStudio) v2Handoff.studio = normalizeStudio(rawStudio);
    const rawWorkType = c.req.query('work_type') ?? c.req.header(V2_HEADER_NAMES.workType);
    if (rawWorkType) v2Handoff.work_type = normalizeWorkType(rawWorkType);
    if (!dntSuppressed) {
      for (const key of ['od_ref_share', 'od_ref_work'] as const) {
        const val = sanitizeV2EntityId(c.req.query(key));
        if (val) v2Handoff[key] = val;
      }
      for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const) {
        const val = sanitizeV2ShortText(c.req.query(key), 256);
        if (val) v2Handoff[key] = val;
      }
    }
    const testRunId =
      sanitizeV2Uuid(c.req.query('test_run_id')) ??
      sanitizeV2Uuid(c.req.header(V2_HEADER_NAMES.testRunId)) ??
      sanitizeV2Uuid(cookies[V2_COOKIE_NAMES.testRunId]);
    if (testRunId) v2Handoff.test_run_id = testRunId;

    const rawSession = readBrowserSessionToken(cookies);
    // An explicit switch revokes the original session before the callback can compare users.
    const previous = motionLane && !silent && rawSession && deps.config.AUTH_MODE !== 'dev'
      ? await resolveBrowserSession(deps.store, rawSession, { authMode: deps.config.AUTH_MODE, cache: deps.cache })
      : null;
    if (switchAccount) {
      if (rawSession) {
        await revokeBrowserSession(deps.store, { rawToken: rawSession }, deps.cache);
        await deps.cache?.del(oidcIdTokenCacheKey(rawSession)).catch(() => {});
      }
    }

    if (deps.config.AUTH_MODE === 'dev') {
      if (popup) {
        const devOrigin = new URL(c.req.url).origin;
        return renderAuthPopupCallbackResponse({
          status: 'success',
          attemptId: popupAttemptId,
          targetOrigin: devOrigin,
          returnTo,
        });
      }
      return c.redirect(returnTo, 302);
    }
    if (!deps.oidc) {
      return c.json({ code: 'SERVICE_UNAVAILABLE', error: 'OIDC service is not configured' }, 503);
    }
    if (silent && embeddedAuthConfigured(deps.config) && cookies[EMBEDDED_AUTH_COOKIE]) {
      return c.redirect(silentSignInMissLocation(returnTo), 302);
    }
    if (!silent) {
      await revokeEmbeddedAttempt(deps.cache, cookies);
      await cancelPendingSilentSignIns(cookies);
      if (embeddedAuthConfigured(deps.config) || hostedPopup(deps, requestAppOrigin(deps.config, c.req.raw), cookies).accepts(popupAttemptId)) {
        for (const [name, value] of Object.entries(cookies)) {
          if (name === ONETAP_CTX_COOKIE_NAME || name.startsWith(ONETAP_CTX_COOKIE_PREFIX)) await revokeOneTapBinding(sha256Hex(value));
        }
      }
    }
    const studioLogin = !silent && !popup && !switchAccount && !parseDesktopStartReturnTo(returnTo)
      && c.req.header('sec-fetch-site') === 'same-origin' && c.req.query('surface') === 'cloud_web'
      && (dntSuppressed || hookId === 'onboarding_signin' || hookId === 'other_hook');
    let login;
    try {
      login = await deps.oidc.startLogin(returnTo, {
        ...(studioLogin ? { statePrefix: 'studio.' } : {}),
        popup, popupAttemptId, trackingSuppressed: dntSuppressed, callbackUrl: mergedSiteCallbackUrl(deps.config, c.req.raw),
        ...(previous ? { previousUserId: previous.auth.userId } : {}),
        prompt: switchAccount ? 'login' : prompt,
        ...(silent ? { statePrefix: SILENT_SIGNIN_STATE_PREFIX } : { v2Handoff }),
      });
      if (silent) {
        await deps.oidc.prepareSilentSession(login.txCookieValue, silentSessionBinding(cookies), SILENT_SIGNIN_COOKIE_MAX_AGE_SEC);
      }
    } catch (error) {
      // Record the stage only; the response stays exactly as before.
      new OidcAttempt(silent).failed('start_failed');
      if (!silent) {
        recordAuthLoginAttempt({ flow: 'oidc', outcome: 'error', failureCode: 'oidc_start_failed', httpStatus: isCloudError(error) ? error.status : 500, synthetic: isTrustedSynthetic(c) });
      }
      throw error;
    }
    const { authorizationUrl, txCookieValue, state } = login;
    const headers = new Headers();
    if (silent) {
      // Never write (or clear) the shared interactive cookies: another tab may be mid sign-in.
      headers.append('Set-Cookie', silentSignInCookie(state, txCookieValue, secureCookie));
      headers.set('Location', authorizationUrl);
      return new Response(null, { status: 302, headers });
    }
    // Keep an established silent session usable if ordinary interactive login is cancelled.
    if (switchAccount || readBrowserSessionToken(cookies) === cookies[SESSION_COOKIE_NAME]) {
      rotateSignInIntent(headers, cookies);
    }
    if (switchAccount) {
      headers.append('Set-Cookie', clearCookie(SESSION_COOKIE_NAME, secureCookie, '/'));
    }
    headers.append(
      'Set-Cookie',
      serializeCookie(OIDC_TX_COOKIE_NAME, txCookieValue, {
        httpOnly: true,
        secure: secureCookie,
        sameSite: 'Lax',
        path: '/auth',
        maxAgeSec: OIDC_TX_TTL_SEC,
      }),
    );
    if (login.restartSecret) {
      headers.append('Set-Cookie', serializeCookie(OIDC_RESTART_COOKIE, login.restartSecret, {
        secure: secureCookie, path: '/auth', maxAgeSec: OIDC_RESTART_TTL_SEC,
      }));
    } else if (cookies[OIDC_RESTART_COOKIE]) {
      headers.append('Set-Cookie', clearCookie(OIDC_RESTART_COOKIE, secureCookie, '/auth'));
    }
    if (hookId || entryId || deviceId) {
      headers.append(
        'Set-Cookie',
        serializeCookie(
          AUTH_ATTR_COOKIE_NAME,
          encodeURIComponent(JSON.stringify({ hookId, entryId, deviceId, startedAt: Date.now() })),
          {
            httpOnly: true,
            secure: secureCookie,
            sameSite: 'Lax',
            path: '/auth',
            maxAgeSec: 600,
          },
        ),
      );
    } else {
      headers.append('Set-Cookie', clearCookie(AUTH_ATTR_COOKIE_NAME, secureCookie, '/auth'));
    }
    const origin = requestAppOrigin(deps.config, c.req.raw);
    const hosted = hostedPopup(deps, origin, cookies);
    const resolveSocialAccount = popup && !switchAccount && prompt === 'none' && hosted.accepts(popupAttemptId);
    if (resolveSocialAccount) await hosted.rememberCancellation(popupAttemptId, txCookieValue, state);
    if (motionLane || resolveSocialAccount || studioLogin) {
      return redirectWithAccountSwitch(headers, authorizationUrl, accountSwitchScript(state, {
        phase: 'start', via: switchAccount ? 'switch' : 'login', popupAttemptId,
      }) + (studioLogin ? studioLoginScript(state) : ''), resolveSocialAccount ? {
        apiOrigin: new URL(deps.config.OPENDESIGN_API_URL).origin,
        attemptId: popupAttemptId,
        targetOrigin: origin,
        errorPath: publicPageFor(deps.config, c.req.raw)(`/auth/popup-error/${popupAttemptId}`),
      } : undefined);
    }
    headers.set('Location', authorizationUrl);
    return new Response(null, { status: 302, headers });
  });

  // Landing page for Studio's hidden-frame OpenDesign session sync. The callback has already set (or not set)
  // the session cookie; Studio only waits for this frame to load and then reads the account again.
  app.get(SILENT_SIGNIN_COMPLETE_PATH, () => new Response('<!doctype html><meta charset="utf-8"><title></title>', {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; frame-ancestors 'self'",
      'x-frame-options': 'SAMEORIGIN',
      'referrer-policy': 'no-referrer',
    },
  }));

  app.get('/auth/callback', async (c) => {
    if (deps.config.AUTH_MODE === 'dev') {
      return c.redirect('/', 302);
    }
    if (!deps.oidc) {
      return c.json({ code: 'SERVICE_UNAVAILABLE', error: 'OIDC service is not configured' }, 503);
    }
    const code = c.req.query('code') ?? '';
    const state = c.req.query('state') ?? '';
    const iss = c.req.query('iss') ?? null;
    const oauthError = c.req.query('error') ?? null;
    const cookies = parseCookies(c.req.header('cookie'));
    // A silent attempt reads and clears only its own state-named cookie; interactive cookies stay untouched.
    const silentSignIn = isSilentSignInState(state) ? parseSilentSignInAttempt(cookies[silentSignInCookieName(state)]) : null;
    const txCookieValue = silentSignIn ? silentSignIn.txCookieValue : (cookies[OIDC_TX_COOKIE_NAME] ?? null);
    // Only the top-level attempt returns to a business page. Frame misses still use the frame sentinel.
    const handoff = state.startsWith(HANDOFF_SILENT_PREFIX);
    const miss = (target?: string) => handoff ? target ?? '/' : silentSignInMissLocation(target ?? SILENT_SIGNIN_COMPLETE_PATH);
    const attempt = new OidcAttempt(Boolean(silentSignIn));
    const restartSecret = cookies[OIDC_RESTART_COOKIE];
    const restartDestination = !silentSignIn && state && restartSecret && (code || oauthError)
      ? await deps.oidc.takeRestartDestination(state, restartSecret, iss).catch(() => undefined)
      : undefined;
    const clearAttemptCookies = (headers: Headers) => {
      if (silentSignIn) {
        headers.append('Set-Cookie', clearCookie(silentSignInCookieName(state), secureCookie, '/auth'));
        return;
      }
      if (restartSecret) headers.append('Set-Cookie', clearCookie(OIDC_RESTART_COOKIE, secureCookie, '/auth'));
      headers.append('Set-Cookie', clearCookie(OIDC_TX_COOKIE_NAME, secureCookie, '/auth'));
      headers.append('Set-Cookie', clearCookie(AUTH_ATTR_COOKIE_NAME, secureCookie, '/auth'));
    };
    const canonicalAppOrigin = requestAppOrigin(deps.config, c.req.raw);
    const clearSwitch = accountSwitchScript(state, { phase: 'clear' });
    // Script hand-offs navigate the browser directly, so they carry the public page path.
    const publicPage = publicPageFor(deps.config, c.req.raw);
    let verifiedPopupMeta: VerifiedOidcTransaction | null = null;
    const hosted = hostedPopup(deps, canonicalAppOrigin, cookies);
    const dismissed = new Error('Hosted sign-in is no longer enabled');
    const callback = {
      state, txCookieValue, iss, attempt,
      expectedCallbackUrl: handoff || deps.config.STUDIO_HOSTED_POPUP_ORIGIN || mergedSiteOrigins(deps.config.APP_MERGED_SITE_ORIGIN).length > 1
        ? mergedSiteCallbackUrl(deps.config, c.req.raw) ?? null : undefined,
      onTransactionVerified: (meta: VerifiedOidcTransaction) => {
        verifiedPopupMeta = meta;
        // Retire a verified pending popup before token exchange or local user projection.
        if (!oauthError && meta.popup && hosted.dismissOnly(meta.popupAttemptId)) throw dismissed;
      },
    };

    try {
      if (oauthError) {
        const { returnTo, verified, popup, popupAttemptId } = await deps.oidc.resolveCancelledCallback({
          ...callback, error: oauthError,
        });
        if (!verified) attempt.failed();
        if (silentSignIn) {
          // No usable OpenDesign session (or the IdP needs interaction): return quietly so Studio shows its normal
          // signed-out state. AMR owns `signin_finished` reporting.
          const headers = new Headers();
          clearAttemptCookies(headers);
          if (verified && handoff) markHandoffDenial(headers, state, oauthError, secureCookie);
          headers.set('Location', miss(verified ? returnTo : undefined));
          return new Response(null, { status: 302, headers });
        }
        const headers = new Headers();
        if (verified) {
          clearAttemptCookies(headers);
        }
        if (verified && popup) {
          const needsInteraction = oauthError.endsWith('_required') && hostedPopup(deps, canonicalAppOrigin, cookies).accepts(popupAttemptId);
          return renderAuthPopupCallbackResponse({
            status: needsInteraction ? 'error' : 'cancelled',
            switchScript: clearSwitch,
            attemptId: popupAttemptId,
            targetOrigin: canonicalAppOrigin,
            returnTo,
            headers,
          });
        }
        const location = flaggedReturnLocation(returnTo, 'auth_cancelled', '1');
        if (clearSwitch) return redirectWithAccountSwitch(headers, publicPage(location), clearSwitch);
        headers.set('Location', location);
        return new Response(null, { status: 302, headers });
      }

      const { membership, returnTo, popup, popupAttemptId, sameAccount, oneTapVerified, idToken, motionSessionProof, amrPilotIdentity } = await deps.oidc.completeCallback(deps.store, {
        ...callback, code, amrIdentity: deps.amrIdentity, amrPilotAuth,
      });

      attempt.reason = 'session_write_failed';
      const headers = new Headers();
      clearAttemptCookies(headers);
      if (popup && hosted.accepts(popupAttemptId)) {
        const ready = await hosted.record(popupAttemptId, membership.user.id);
        if (!silentSignIn) {
          recordAuthLoginAttempt({
            flow: 'oidc',
            outcome: ready ? 'ok' : 'error',
            ...(ready ? {} : { failureCode: attempt.reason || 'session_write_failed', httpStatus: 500 }),
            synthetic: isTrustedSynthetic(c),
          });
        }
        return renderAuthPopupCallbackResponse({
          status: ready ? 'success' : 'error', attemptId: popupAttemptId, switchScript: clearSwitch,
          targetOrigin: canonicalAppOrigin, returnTo, headers,
        });
      }
      let silentToken: string | undefined;
      let sessionWorkspaceId = membership.workspace.id;
      let effectiveAmrPilotIdentity = amrPilotIdentity;
      let replacedUserIdentity: { userId: string; appUserId?: string | null; authUserId?: string | null } | null = null;
      if (silentSignIn) {
        if (!await hosted.allows(returnTo, membership.user.id)) {
          attempt.failed('binding_failed');
          headers.set('Location', miss(returnTo));
          return new Response(null, { status: 302, headers });
        }
        const existing = readBrowserSessionToken(cookies);
        const active = existing && await resolveBrowserSession(deps.store, existing, {
          authMode: deps.config.AUTH_MODE, cache: deps.cache,
        });
        if (active) {
          if (active.auth.userId !== membership.user.id) attempt.failed('binding_failed');
          // Keep the same user's session; only adopt the fresh proof so billing can verify it.
          if (active.auth.userId === membership.user.id && motionSessionProof) {
            // fail-open: a cache failure must not change where this silent attempt lands.
            await saveSessionProof(active.tokenHash, motionSessionProof, SESSION_PROOF_TTL_SEC).catch(() => {});
          }
          headers.set('Location', active.auth.userId === membership.user.id ? returnTo : miss(returnTo));
          return new Response(null, { status: 302, headers });
        }
        const grant = await deps.oidc.readSilentSession(txCookieValue!);
        if (!grant || grant.binding !== silentSessionBinding(cookies) || cookies[OIDC_TX_COOKIE_NAME]) {
          attempt.failed('binding_failed');
          headers.set('Location', miss(returnTo));
          return new Response(null, { status: 302, headers });
        }
        silentToken = grant.token;
      } else {
        await cancelPendingSilentSignIns(cookies);
        // Preserve the same user's active workspace when a browser already carries a live
        // session cookie (e.g. billing reproof from a Team workspace), so concurrent Studio
        // tabs sharing `om_session` never reset back to the default Personal workspace.
        const existing = readBrowserSessionToken(cookies);
        const existingActive = existing
          ? await resolveBrowserSession(deps.store, existing, {
              authMode: deps.config.AUTH_MODE, cache: deps.cache,
            }).catch(() => null)
          : null;
        if (
          existingActive &&
          existingActive.auth.userId !== membership.user.id
        ) {
          replacedUserIdentity = {
            userId: existingActive.auth.userId,
            appUserId: existingActive.auth.appUserId ?? null,
            authUserId: existingActive.auth.authUserId ?? null,
          };
        }
        if (
          existingActive &&
          existingActive.auth.userId === membership.user.id &&
          existingActive.auth.workspaceId !== membership.workspace.id
        ) {
          const preserved = await deps.store.findMembership(existingActive.auth.workspaceId, membership.user.id).catch(() => null);
          if (preserved) {
            sessionWorkspaceId = preserved.workspace.id;
            if (effectiveAmrPilotIdentity) {
              effectiveAmrPilotIdentity = preserved.workspace.externalWorkspaceId
                ? { ...effectiveAmrPilotIdentity, workspace: preserved.workspace.externalWorkspaceId }
                : undefined;
            }
          }
        }
      }
      if (effectiveAmrPilotIdentity && !deps.cache) {
        throw new CloudError('AUTH_UNAVAILABLE', 'Unable to save your AMR session.', { status: 503 });
      }
      const session = await createBrowserSession(deps.store, {
        userId: membership.user.id,
        workspaceId: sessionWorkspaceId,
        ttlSec: DEFAULT_SESSION_TTL_SEC,
        token: silentToken,
      });
      if (effectiveAmrPilotIdentity) {
        try {
          await deps.cache!.set(amrPilotSessionCacheKey(session.tokenHash), JSON.stringify(effectiveAmrPilotIdentity), DEFAULT_SESSION_TTL_SEC);
        } catch {
          await revokeBrowserSession(deps.store, { sessionId: session.sessionId });
          throw new CloudError('AUTH_UNAVAILABLE', 'Unable to save your AMR session.', { status: 503 });
        }
      }
      await deps.cache?.set(oidcIdTokenCacheKey(session.token), idToken, DEFAULT_SESSION_TTL_SEC).catch(() => {});
      if (motionSessionProof) {
        await saveSessionProof(session.tokenHash, motionSessionProof, SESSION_PROOF_TTL_SEC);
      }

      if (silentSignIn && !await deps.oidc.readSilentSession(txCookieValue!)) {
        attempt.failed('binding_failed');
        await discardSilentSession(session.token);
        headers.set('Location', miss(returnTo));
        return new Response(null, { status: 302, headers });
      }
      if (!silentSignIn) {
        const existing = readBrowserSessionToken(cookies);
        if (existing && existing !== cookies[SESSION_COOKIE_NAME]) await discardSilentSession(existing);
        if (replacedUserIdentity && deps.onUserLogout) {
          await deps.onUserLogout(replacedUserIdentity).catch(() => {
            console.warn('[auth] Failed to revoke replaced user share sessions on account switch');
          });
        }
        rotateSignInIntent(headers, cookies);
      }

      headers.append(
        'Set-Cookie',
        serializeCookie(silentSignIn ? silentSessionCookieName(cookies) : SESSION_COOKIE_NAME, session.token, {
          httpOnly: true,
          secure: secureCookie,
          sameSite: 'Lax',
          path: '/',
          maxAgeSec: DEFAULT_SESSION_TTL_SEC,
        }),
      );
      const desktopTarget = parseDesktopStartReturnTo(returnTo);
      if (desktopTarget) {
        const oidcCtxToken = randomBase64Url(24);
        await desktopOidcProvenanceStore.save(sha256Hex(oidcCtxToken), {
          userId: membership.user.id,
          codeChallenge: desktopTarget.codeChallenge,
          redirectUri: desktopTarget.redirectUri,
          oneTapVerified,
          sessionProof: motionSessionProof,
        });
        headers.append(
          'Set-Cookie',
          serializeCookie(DESKTOP_OIDC_CTX_COOKIE_NAME, oidcCtxToken, {
            httpOnly: true,
            secure: secureCookie,
            sameSite: 'Lax',
            path: '/auth/desktop',
            maxAgeSec: DESKTOP_OIDC_CTX_TTL_SEC,
          }),
        );
      }
      if (!silentSignIn) recordAuthLoginAttempt({ flow: 'oidc', outcome: 'ok', synthetic: isTrustedSynthetic(c) });
      if (!desktopTarget) headers.append('Set-Cookie', attempt.probeCookie(deps.config));
      const switchScript = sameAccount ? clearSwitch : accountSwitchScript(state, { phase: 'callback' });
      if (popup && !desktopTarget) {
        return renderAuthPopupCallbackResponse({
          status: 'success',
          switchScript,
          attemptId: popupAttemptId,
          targetOrigin: canonicalAppOrigin,
          returnTo,
          headers,
        });
      }
      const receipt = !desktopTarget && state.startsWith('studio.')
        ? studioLoginScript(state, membership.user.id + ':' + membership.workspace.id) : '';
      if (switchScript || receipt) {
        return redirectWithAccountSwitch(headers, publicPage(assertSafeReturnTo(returnTo)), switchScript + receipt);
      }
      headers.set('Location', returnTo);
      return new Response(null, { status: 302, headers });
    } catch (error) {
      if (error !== dismissed) {
        attempt.failed();
        if (!silentSignIn) {
          recordAuthLoginAttempt({
            flow: 'oidc',
            outcome: 'error',
            failureCode: attempt.reason || (isCloudError(error) ? error.code : 'oidc_callback_failed'),
            httpStatus: isCloudError(error) ? error.status : 500,
            synthetic: isTrustedSynthetic(c),
          });
        }
      }
      const verifiedPopup = verifiedPopupMeta as VerifiedOidcTransaction | null;
      if (verifiedPopup?.popup) {
        const clearHeaders = new Headers();
        clearAttemptCookies(clearHeaders);
        return renderAuthPopupCallbackResponse({
          status: 'error',
          signInHint: error instanceof GithubEmailUnverifiedError ? 'github_email_unverified' : undefined,
          switchScript: clearSwitch,
          attemptId: verifiedPopup.popupAttemptId,
          targetOrigin: canonicalAppOrigin,
          returnTo: verifiedPopup.returnTo,
          httpStatus: error === dismissed ? 200 : isCloudError(error) ? (error.status as 400 | 401 | 403 | 500 | 502 | 503) : 500,
          headers: clearHeaders,
        });
      }
      if (silentSignIn) {
        // A silent attempt must never strand the user on an error page; interactive sign-in still reports errors.
        const headers = new Headers();
        clearAttemptCookies(headers);
        // A verified transaction can still fail during exchange or session persistence. Allow a retry.
        headers.set('Location', miss(verifiedPopup?.returnTo));
        return new Response(null, { status: 302, headers });
      }
      if (prefersHtmlResponse(c.req.header('accept'))) {
        // A browser never lands on a raw error body: it gets a page with a way back into the app.
        const headers = new Headers();
        if (verifiedPopup) {
          // Only clear OIDC cookies when the transaction cookie was verified (avoid unauthenticated Login DoS).
          clearAttemptCookies(headers);
        } else {
          if (restartDestination) headers.append('Set-Cookie', clearCookie(OIDC_RESTART_COOKIE, secureCookie, '/auth'));
          // Unverified means the sign-in state is missing, already used or replaced by a newer attempt. A browser that
          // already holds a session (for example a repeated callback after sign-in succeeded) simply continues.
          const existing = readBrowserSessionToken(cookies);
          const active = existing && await resolveBrowserSession(deps.store, existing, {
            authMode: deps.config.AUTH_MODE, cache: deps.cache,
          }).catch(() => null);
          if (active) {
            if (clearSwitch) return redirectWithAccountSwitch(headers, publicPage('/'), clearSwitch);
            headers.set('Location', '/');
            return new Response(null, { status: 302, headers });
          }
        }
        const status = isCloudError(error) ? error.status : 500;
        return htmlNoticeResponse(
          status,
          renderSignInFailedHtml({
            status, verified: verifiedPopup,
            githubEmailUnverified: error instanceof GithubEmailUnverifiedError,
            acceptLanguage: c.req.header('accept-language'),
            restartDestination: code && !oauthError && attempt.reason === 'transaction_missing_or_expired'
              ? restartDestination : undefined,
            trackingSuppressed: c.req.header('dnt') === '1' || c.req.header('sec-gpc') === '1',
          }),
          headers,
          clearSwitch,
        );
      }
      if (isCloudError(error)) {
        // Only clear OIDC cookies when the transaction cookie was verified (avoid unauthenticated Login DoS).
        if (verifiedPopup) {
          if (restartSecret) c.header('Set-Cookie', clearCookie(OIDC_RESTART_COOKIE, secureCookie, '/auth'), { append: true });
          c.header('Set-Cookie', clearCookie(OIDC_TX_COOKIE_NAME, secureCookie, '/auth'), { append: true });
          c.header('Set-Cookie', clearCookie(AUTH_ATTR_COOKIE_NAME, secureCookie, '/auth'), { append: true });
        }
        return c.json(error.toJSON(), error.status as 400 | 401 | 403 | 500 | 502 | 503);
      }
      throw error;
    } finally {
      if (handoff && verifiedPopupMeta && txCookieValue) await releaseHandoffGroup(deps.cache, txCookieValue);
    }
  });

  app.post('/auth/logout', async (c) => {
    const cookies = parseCookies(c.req.header('cookie'));
    const rawSession = readBrowserSessionToken(cookies);
    const oneTapCookieEntries = Object.entries(cookies).filter(
      ([name, value]) =>
        Boolean(value) && (name === ONETAP_CTX_COOKIE_NAME || name.startsWith(ONETAP_CTX_COOKIE_PREFIX)),
    );

    if (rawSession || oneTapCookieEntries.length > 0 || deps.config.AUTH_MODE === 'oidc') {
      if (!verifyCsrfOrigin(c.req.raw, deps.config.APP_PUBLIC_ORIGIN)) {
        return c.json({ code: 'FORBIDDEN', error: 'CSRF Origin check failed on logout' }, 403);
      }
    }

    // A delayed console logout must not clear a different account's session or sign-in attempts.
    const expected = c.req.header('x-expected-app-user-id');
    const resolveSession = (token: string) => resolveBrowserSession(deps.store, token, {
      authMode: deps.config.AUTH_MODE, cache: deps.cache,
    });
    const checked = expected !== undefined && rawSession ? await resolveSession(rawSession) : null;
    if (expected !== undefined && !checked) return c.json({ ok: true, status: 'no_session' });
    if (expected !== undefined && (!checked?.auth.appUserId || encodeURIComponent(checked.auth.appUserId) !== expected)) {
      return c.json({ ok: false, code: 'ACCOUNT_MISMATCH' }, 409);
    }

    await revokeEmbeddedAttempt(deps.cache, cookies);
    await cancelPendingSilentSignIns(cookies);
    let cachedIdToken: string | null = null;
    if (rawSession) {
      const tokenHash = sha256Hex(rawSession);
      const resolved = checked ?? await resolveSession(rawSession).catch(() => null);
      await deleteSessionProof(tokenHash);
      await revokeAmrSessionSyncQuota(deps.cache, tokenHash);
      await revokeBrowserSession(deps.store, { rawToken: rawSession }, deps.cache);
      if (deps.onBrowserLogout) {
        await deps.onBrowserLogout(tokenHash).catch(() => {
          console.warn('[auth] Failed to clean up active Pilot turns on logout');
        });
      }
      const idTokenKey = oidcIdTokenCacheKey(rawSession);
      const endSessionKey = oidcEndSessionOnLogoutCacheKey(rawSession);
      // Only desktop-client sessions end the upstream OpenDesign session; a hosted Studio sign-out keeps the
      // OpenDesign website signed in.
      const endsIdpSession = (await deps.cache?.get(endSessionKey).catch(() => null)) === '1';
      cachedIdToken = endsIdpSession ? ((await deps.cache?.get(idTokenKey).catch(() => null)) ?? null) : null;
      await deps.cache?.del(idTokenKey).catch(() => {});
      await deps.cache?.del(endSessionKey).catch(() => {});
      if (resolved?.auth.userId) {
        if (deps.onUserLogout) {
          await deps.onUserLogout({
            userId: resolved.auth.userId,
            appUserId: resolved.auth.appUserId ?? null,
            authUserId: resolved.auth.authUserId ?? null,
          }).catch(() => {
            console.warn('[auth] Failed to revoke user share sessions on logout');
          });
        }
        await recordUserLogoutBarrier(resolved.auth.userId);
      }
    }

    const headers = new Headers({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    });
    headers.append('Set-Cookie', clearCookie(SESSION_COOKIE_NAME, secureCookie, '/'));
    if (deps.config.AUTH_MODE === 'oidc') {
      rotateSignInIntent(headers, cookies);
      if (cookies[OIDC_RESTART_COOKIE]) headers.append('Set-Cookie', clearCookie(OIDC_RESTART_COOKIE, secureCookie, '/auth'));
      if (cookies[OIDC_PROBE_COOKIE]) headers.append('Set-Cookie', clearCookie(OIDC_PROBE_COOKIE, secureCookie));
    }
    headers.append('Set-Cookie', clearCookie(ONETAP_CTX_COOKIE_NAME, secureCookie, '/auth/one-tap'));
    headers.append('Set-Cookie', clearCookie(ONETAP_CTX_COOKIE_NAME, secureCookie, '/auth'));
    for (const [cookieName, cookieValue] of oneTapCookieEntries) {
      await revokeOneTapBinding(sha256Hex(cookieValue));
      if (cookieName.startsWith(ONETAP_CTX_COOKIE_PREFIX)) {
        headers.append('Set-Cookie', clearCookie(cookieName, secureCookie, '/auth'));
      }
    }

    if (cachedIdToken && deps.config.AUTH_MODE === 'oidc' && deps.oidc) {
      await deps.oidc.endSession(cachedIdToken);
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  });

  /**
   * Lightweight guest-safe browser session probe.
   * Always returns HTTP 200 with a boolean `authenticated` flag so popup-close
   * checks never generate console 401 noise when a visitor cancels sign-in.
   */
  app.get('/auth/session', c => browserSessionStatus(deps, c));
  if (deps.config.APP_MERGED_SITE_PASSTHROUGH) {
    app.post('/auth/popup-cancel', async c => {
      const origin = requestAppOrigin(deps.config, c.req.raw);
      if (deps.config.STUDIO_HOSTED_POPUP_ORIGIN !== origin) return c.notFound();
      if (!verifyCsrfOrigin(c.req.raw, deps.config.APP_PUBLIC_ORIGIN)) return c.body(null, 403);
      const cookies = parseCookies(c.req.header('cookie'));
      const hosted = hostedPopup(deps, origin, cookies);
      if (await hosted.cancel(c.req.header('x-studio-popup-id'), c.req.raw)) {
        c.header('Set-Cookie', clearCookie(OIDC_TX_COOKIE_NAME, secureCookie, '/auth'), { append: true });
        c.header('Set-Cookie', clearCookie(AUTH_ATTR_COOKIE_NAME, secureCookie, '/auth'), { append: true });
      }
      return c.body(null, 204);
    });
    app.get('/auth/popup-error/:attemptId', async (c, next) => hostedPopupError(deps, c) ?? await next());
  }

  // Popups and silent frames ask the opener to refresh its existing account summary.
  app.use('/motion-api/account/summary', async (c, next) => {
    await next();
    if (c.req.method !== 'GET' || c.req.header('authorization')) return;
    const clearProbe = finishOidcProbe(deps.config, parseCookies(c.req.header('cookie')), c.res.ok);
    if (clearProbe) c.header('Set-Cookie', clearProbe, { append: true });
  });

  app.get('/auth/me', authMiddleware, async (c) => {
    const auth = getAuthContext(c);
    const workspaces = await syncAmrWorkspacesForUser(
      {
        authMode: deps.config.AUTH_MODE,
        store: deps.store,
        amrIdentity: deps.amrIdentity,
        cache: deps.cache,
      },
      auth,
      { bypassCache: true },
    );
    return c.json({
      authenticated: true,
      authMode: auth.authMode,
      authMethod: auth.authMethod,
      user: {
        id: auth.userId,
        appUserId: auth.appUserId ?? null,
        email: auth.email ?? null,
        displayName: auth.displayName ?? 'User',
      },
      activeWorkspaceId: auth.workspaceId,
      role: auth.role,
      scopes: [...auth.scopes],
      workspaces,
    });
  });

  // -------------------------------------------------------------------------
  // Same-Origin Google One Tap & Upgrade Handoff (OIDC + configured One Tap S2S)
  // -------------------------------------------------------------------------

  if (deps.config.AUTH_MODE === 'oidc' && deps.amrIdentity?.isOneTapConfigured()) {
    const amrIdentity = deps.amrIdentity;
    const expectedOrigin = new URL(deps.config.APP_PUBLIC_ORIGIN).origin;
    mountOneTapSessionRoutes({
      app, deps, amrIdentity, expectedOrigin, secureCookie, readSessionProof, deleteSessionProof,
      revokeOneTapBinding, isOneTapBindingRevoked, hasUserLoggedOutSince,
      sanitizeChallengeId: (raw) => sanitizeOptionalShortString(raw, 256),
    });
    const explicitChallengeKey = oneTapExplicitChallengeKey;
    const oneTapRateLimit = createOneTapRateLimiter(deps.authRateLimiter, deps.config.TRUST_PROXY_HOPS);
    const invalidBody = { code: 'INVALID_ARGUMENT', error: 'Invalid JSON body', message: 'Invalid JSON body' };
    // An unavailable session store must not be interpreted as a signed-out browser.
    const hasBrowserSession = async (cookies: ReturnType<typeof parseCookies>) => {
      const token = readBrowserSessionToken(cookies);
      return Boolean(token && await resolveBrowserSession(deps.store, token, {
        authMode: deps.config.AUTH_MODE, cache: deps.cache,
      }));
    };

    app.post('/auth/one-tap/challenge', async (c) => {
      c.header('Cache-Control', 'no-store');
      c.header('Pragma', 'no-cache');
      const challengeRateLimit = await oneTapRateLimit(c, 'challenge');
      if (challengeRateLimit) return challengeRateLimit;

      if (!verifyCsrfOrigin(c.req.raw, deps.config.APP_PUBLIC_ORIGIN)) {
        return c.json(
          {
            code: 'ORIGIN_NOT_ALLOWED',
            error: 'Origin check failed for One Tap challenge',
            message: 'Origin check failed for One Tap challenge',
          },
          403,
        );
      }

      let rawBody: Record<string, unknown> = {};
      const contentType = c.req.header('content-type') ?? '';
      if (contentType.includes('application/json')) {
        try {
          const parsed = await c.req.json();
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return c.json(invalidBody, 400);
          }
          rawBody = parsed as Record<string, unknown>;
        } catch {
          return c.json(invalidBody, 400);
        }
      }

      let attemptId: string;
      if (rawBody.attemptId === undefined) {
        attemptId = randomUUID();
      } else {
        const sanitized = sanitizeOptionalShortString(rawBody.attemptId, 128);
        if (!sanitized) {
          return c.json(
            {
              code: 'INVALID_ARGUMENT',
              error: 'attemptId must be a non-empty string up to 128 characters',
              message: 'attemptId must be a non-empty string up to 128 characters',
            },
            400,
          );
        }
        attemptId = sanitized;
      }

      const explicit = rawBody.explicit === true && embeddedAuthConfigured(deps.config) && Boolean(deps.cache);
      const cookies = parseCookies(c.req.header('cookie'));
      if (!explicit && await hasBrowserSession(cookies)) return c.json({ code: 'SESSION_ACTIVE' }, 409);
      const embeddedCookie = cookies[EMBEDDED_AUTH_COOKIE];
      if (embeddedAuthConfigured(deps.config) && embeddedCookie && !explicit) {
        return c.json({ code: 'CHALLENGE_INVALID', message: 'An explicit sign-in is already in progress.' }, 409);
      }

      // Issue an isolated per-challenge binding cookie (Path=/auth) so concurrent cookieless tabs
      // never overwrite each other's challenge bindings, while /auth/logout can revoke all active bindings.
      const ctxToken = randomBase64Url(32);
      const browserBindingHash = sha256Hex(ctxToken);

      try {
        const challenge = await amrIdentity.requestOneTapChallenge({
          expectedOrigin,
          surface: 'motion_web',
          attemptId,
          browserBindingHash,
        });

        const issuedAt = Date.now();
        const bindingTtlSec = oneTapBindingTtlSec(challenge.expiresAt, issuedAt);
        if (bindingTtlSec === null) {
          return c.json({ code: 'CHALLENGE_INVALID', message: 'Invalid One Tap challenge expiry.' }, 400);
        }
        // Keep explicit intent for the same window as the binding, until exchange.
        if (explicit) await rememberExplicitOneTapChallenge(deps.cache, browserBindingHash, bindingTtlSec);
        await rememberIssuedOneTapBinding(deps.cache, challenge.challengeId, browserBindingHash, bindingTtlSec);
        const cookieName = oneTapChallengeCookieName(challenge.challengeId);
        const headers = new Headers({
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          date: new Date(issuedAt).toUTCString(),
          pragma: 'no-cache',
        });
        headers.append(
          'Set-Cookie',
          serializeCookie(cookieName, ctxToken, {
            httpOnly: true,
            secure: secureCookie,
            sameSite: 'Lax',
            path: '/auth',
            maxAgeSec: bindingTtlSec,
          }),
        );
        return new Response(
          JSON.stringify({
            challengeId: challenge.challengeId,
            nonce: challenge.nonce,
            clientId: challenge.clientId,
            expiresAt: challenge.expiresAt,
          }),
          { status: 200, headers },
        );
      } catch (error) {
        if (isAmrOneTapError(error)) {
          return c.json(error.toJSON(), error.status);
        }
        if (isCloudError(error)) {
          return c.json(error.toJSON(), error.status as 400 | 401 | 403 | 409 | 500 | 503);
        }
        throw error;
      }
    });

    app.use('/auth/one-tap', async (c, next) => {
      if (c.req.method !== 'POST') return next();
      const synthetic = isTrustedSynthetic(c);
      try { await next(); } catch (error) {
        recordAuthLoginAttempt({ flow: 'one_tap', outcome: 'error', failureCode: isCloudError(error) ? error.code : 'auth_unavailable', httpStatus: isCloudError(error) ? error.status : 500, synthetic });
        throw error;
      }
      if (c.res.status >= 200 && c.res.status < 300) return void recordAuthLoginAttempt({ flow: 'one_tap', outcome: 'ok', synthetic });
      let code: string | undefined;
      try {
        const body = (await c.res.clone().json()) as { code?: unknown };
        if (typeof body?.code === 'string') code = body.code;
      } catch { /* fail-open: non-JSON errors fall back to HTTP status classification. */ }
      recordAuthLoginAttempt({ flow: 'one_tap', outcome: 'error', failureCode: code, httpStatus: c.res.status, synthetic });
    });

    app.post('/auth/one-tap', async (c) => {
      c.header('Cache-Control', 'no-store');
      const exchangeRateLimit = await oneTapRateLimit(c, 'exchange');
      if (exchangeRateLimit) return exchangeRateLimit;
      c.header('Pragma', 'no-cache');

      if (!verifyCsrfOrigin(c.req.raw, deps.config.APP_PUBLIC_ORIGIN)) {
        return c.json(
          {
            code: 'ORIGIN_NOT_ALLOWED',
            error: 'Origin check failed for One Tap login',
            message: 'Origin check failed for One Tap login',
          },
          403,
        );
      }

      let rawBody: Record<string, unknown>;
      try {
        const parsed = await c.req.json();
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return c.json(invalidBody, 400);
        }
        rawBody = parsed as Record<string, unknown>;
      } catch {
        return c.json(invalidBody, 400);
      }

      const challengeId = sanitizeOptionalShortString(rawBody.challengeId, 256);
      const idToken = sanitizeOptionalShortString(rawBody.idToken, 16_384);
      if (!challengeId || !idToken) {
        return c.json(
          {
            code: 'INVALID_ARGUMENT',
            error: 'challengeId and idToken are required',
            message: 'challengeId and idToken are required',
          },
          400,
        );
      }

      const cookies = parseCookies(c.req.header('cookie'));
      const challengeCookieName = oneTapChallengeCookieName(challengeId);
      const perChallengeToken = cookies[challengeCookieName];
      const legacyToken = cookies[ONETAP_CTX_COOKIE_NAME];
      const ctxToken = perChallengeToken || legacyToken;
      const matchedCookieName = perChallengeToken ? challengeCookieName : ONETAP_CTX_COOKIE_NAME;
      const matchedCookiePath = perChallengeToken ? '/auth' : '/auth/one-tap';
      if (!ctxToken || !ctxToken.trim()) {
        return missingOneTapBindingResponse(c, challengeCookieName, secureCookie);
      }

      const exchangeStartedEpoch = nextBarrierEpoch();
      const browserBindingHash = sha256Hex(ctxToken);
      const issuedBinding = await verifyIssuedOneTapBinding(
        deps.cache,
        challengeId,
        browserBindingHash,
      );
      if (!issuedBinding) {
        return invalidIssuedOneTapBindingResponse(
          c,
          matchedCookieName,
          secureCookie,
          matchedCookiePath,
        );
      }
      const explicit = Boolean(await deps.cache?.get(explicitChallengeKey(browserBindingHash)));
      if (!explicit && await hasBrowserSession(cookies)) {
        c.header('Set-Cookie', clearCookie(matchedCookieName, secureCookie, matchedCookiePath));
        return c.json({ code: 'SESSION_ACTIVE' }, 409);
      }
      if (embeddedAuthConfigured(deps.config) && cookies[EMBEDDED_AUTH_COOKIE] && !explicit) {
        c.header('Set-Cookie', clearCookie(matchedCookieName, secureCookie, matchedCookiePath));
        return c.json({ code: 'CHALLENGE_INVALID', message: 'An explicit sign-in is already in progress.' }, 409);
      }
      if (await isOneTapBindingRevoked(browserBindingHash)) {
        c.header('Set-Cookie', clearCookie(matchedCookieName, secureCookie, matchedCookiePath));
        return c.json(
          {
            code: 'CHALLENGE_INVALID',
            error: 'One Tap sign-in was canceled after logout.',
            message: 'One Tap sign-in was canceled after logout.',
          },
          409,
        );
      }

      const dntSuppressed = c.req.header('dnt') === '1' || c.req.header('sec-gpc') === '1';
      const baseAttribution = sanitizeOneTapAttribution(rawBody.attribution);
      const explicitDeviceIdConsent =
        baseAttribution?.odDeviceIdConsent === false || rawBody.odDeviceIdConsent === false
          ? false
          : typeof baseAttribution?.odDeviceIdConsent === 'boolean'
            ? baseAttribution.odDeviceIdConsent
            : typeof rawBody.odDeviceIdConsent === 'boolean'
              ? rawBody.odDeviceIdConsent
              : undefined;
      const effectiveDeviceIdConsent =
        explicitDeviceIdConsent === false
          ? false
          : dntSuppressed
            ? (explicitDeviceIdConsent !== undefined ? false : undefined)
            : explicitDeviceIdConsent;
      const deviceIdSuppressed = dntSuppressed || explicitDeviceIdConsent === false;
      if (baseAttribution) {
        const mutableBase = baseAttribution as Record<string, unknown>;
        if (deviceIdSuppressed) {
          delete mutableBase.deviceId;
        }
        if (dntSuppressed) {
          delete mutableBase.utmSource;
          delete mutableBase.utmMedium;
          delete mutableBase.utmCampaign;
          delete mutableBase.utmContent;
          delete mutableBase.utmTerm;
          delete mutableBase.refShareId;
          delete mutableBase.refWorkId;
          delete mutableBase.firstTouch;
          delete mutableBase.lastTouch;
        }
        if (effectiveDeviceIdConsent !== undefined) {
          mutableBase.odDeviceIdConsent = effectiveDeviceIdConsent;
        }
      }
      const { ref: referralCode, ...invitationTags } = (dntSuppressed ? undefined : readLoginInvitation({
        referral_code: rawBody.referralCode, shareId: rawBody.shareId, channel: rawBody.channel,
      })) ?? {};
      const v2DeviceId = deviceIdSuppressed
        ? undefined
        : (baseAttribution?.deviceId ??
          sanitizeBrowserDeviceId(rawBody.deviceId) ??
          sanitizeBrowserDeviceId(c.req.header(V2_HEADER_NAMES.deviceId)) ??
          sanitizeBrowserDeviceId(cookies[V2_COOKIE_NAMES.deviceId]));
      const explicitV2HookId =
        baseAttribution?.hookId ??
        sanitizeHookId(typeof rawBody.hookId === 'string' ? rawBody.hookId : undefined) ??
        sanitizeHookId(c.req.header(V2_HEADER_NAMES.hookId));
      const v2HookId = explicitV2HookId ?? 'onetap_prompt';
      const explicitV2EntryId =
        baseAttribution?.entryId ??
        sanitizeEntryId(typeof rawBody.entryId === 'string' ? rawBody.entryId : undefined) ??
        sanitizeEntryId(c.req.header(V2_HEADER_NAMES.entryId));
      // AMR's v2 signin_finished validator strictly requires `entry_id` whenever `hook_id` is sent.
      const v2EntryId = explicitV2EntryId ?? (v2HookId ? randomUUID() : undefined);
      const v2AttemptId =
        sanitizeV2EntityId(typeof rawBody.attemptId === 'string' ? rawBody.attemptId : undefined) ??
        sanitizeV2EntityId(c.req.header(V2_HEADER_NAMES.attemptId));
      const v2Studio = c.req.header(V2_HEADER_NAMES.studio)
        ? normalizeStudio(c.req.header(V2_HEADER_NAMES.studio))
        : undefined;
      const v2WorkType = c.req.header(V2_HEADER_NAMES.workType)
        ? normalizeWorkType(c.req.header(V2_HEADER_NAMES.workType))
        : undefined;
      const v2TestRunId =
        sanitizeV2Uuid(c.req.header(V2_HEADER_NAMES.testRunId)) ??
        sanitizeV2Uuid(cookies[V2_COOKIE_NAMES.testRunId]);
      const v2TraceId =
        sanitizeV2EntityId(c.req.header(V2_HEADER_NAMES.traceId)) ??
        sanitizeV2EntityId(c.req.header('x-request-id'));
      const rawFirstTouch = !dntSuppressed ? sanitizeTouchAttributionRecord(rawBody.firstTouch) : undefined;
      const rawLastTouch = !dntSuppressed ? sanitizeTouchAttributionRecord(rawBody.lastTouch) : undefined;
      const firstTouch = dntSuppressed
        ? undefined
        : (baseAttribution?.firstTouch ??
          rawFirstTouch ??
          parseJsonCookieRecord(cookies[V2_COOKIE_NAMES.firstTouch]));
      const lastTouch = dntSuppressed
        ? undefined
        : (baseAttribution?.lastTouch ??
          rawLastTouch ??
          parseJsonCookieRecord(cookies[V2_COOKIE_NAMES.lastTouch]));

      const enrichedAttribution: AmrOneTapAttribution = {
        ...(baseAttribution ?? {}), ...invitationTags,
        ...(v2DeviceId ? { deviceId: v2DeviceId } : {}),
        ...(effectiveDeviceIdConsent !== undefined ? { odDeviceIdConsent: effectiveDeviceIdConsent } : {}),
        ...(explicitV2HookId ? { hookId: explicitV2HookId } : {}),
        ...(explicitV2EntryId ? { entryId: explicitV2EntryId } : {}),
        ...(firstTouch ? { firstTouch } : {}),
        ...(lastTouch ? { lastTouch } : {}),
      };
      const attribution = Object.keys(enrichedAttribution).length > 0 ? enrichedAttribution : undefined;
      const v2Headers: Record<string, string> = {
        [V2_HEADER_NAMES.surface]: 'cloud_web',
        ...(v2DeviceId ? { [V2_HEADER_NAMES.deviceId]: v2DeviceId } : {}),
        ...(v2HookId ? { [V2_HEADER_NAMES.hookId]: v2HookId } : {}),
        ...(v2EntryId ? { [V2_HEADER_NAMES.entryId]: v2EntryId } : {}),
        ...(v2AttemptId ? { [V2_HEADER_NAMES.attemptId]: v2AttemptId } : {}),
        ...(v2Studio ? { [V2_HEADER_NAMES.studio]: v2Studio } : {}),
        ...(v2WorkType ? { [V2_HEADER_NAMES.workType]: v2WorkType } : {}),
        ...(v2TestRunId ? { [V2_HEADER_NAMES.testRunId]: v2TestRunId } : {}),
        ...(v2TraceId ? { [V2_HEADER_NAMES.traceId]: v2TraceId } : {}),
      };

      try {
        const exchanged = await amrIdentity.exchangeOneTapCredential({
          challengeId,
          idToken,
          expectedOrigin,
          surface: 'motion_web',
          browserBindingHash,
          attribution,
          ...(referralCode ? { referralCode } : {}),
          v2Headers,
        });

        const pilotIdentity = await amrPilotAuth?.resolveIdentity(exchanged.authUserId);
        if (pilotIdentity && !deps.cache) throw new CloudError('AUTH_UNAVAILABLE', 'Unable to save your AMR session.', { status: 503 });
        const { membership } = await amrIdentity.resolveAndProjectLogin(deps.store, {
          authUserId: exchanged.authUserId,
          email: exchanged.email,
          displayName: exchanged.name || exchanged.email || 'User',
          avatarUrl: exchanged.image,
        });

        // Re-check logout revocation barriers right before creating om_session so a slow in-flight
        // exchange can never resurrect a session after another tab completed /auth/logout.
        const bindingRevokedDuringExchange = await isOneTapBindingRevoked(browserBindingHash);
        const userLoggedOutDuringExchange = await hasUserLoggedOutSince(
          membership.user.id,
          exchangeStartedEpoch,
        );
        if (bindingRevokedDuringExchange || userLoggedOutDuringExchange) {
          c.header('Set-Cookie', clearCookie(matchedCookieName, secureCookie, matchedCookiePath));
          return c.json(
            {
              code: 'CHALLENGE_INVALID',
              error: 'One Tap sign-in was canceled because you signed out in another tab.',
              message: 'One Tap sign-in was canceled because you signed out in another tab.',
            },
            409,
          );
        }

        await cancelPendingSilentSignIns(cookies);
        const session = await createBrowserSession(deps.store, {
          userId: membership.user.id,
          workspaceId: membership.workspace.id,
          ttlSec: DEFAULT_SESSION_TTL_SEC,
        });

        if (pilotIdentity) {
          try {
            await deps.cache!.set(amrPilotSessionCacheKey(session.tokenHash), JSON.stringify(pilotIdentity), DEFAULT_SESSION_TTL_SEC);
          } catch {
            await revokeBrowserSession(deps.store, { sessionId: session.sessionId });
            throw new CloudError('AUTH_UNAVAILABLE', 'Unable to save your AMR session.', { status: 503 });
          }
        }

        // Close the TOCTOU window across both DB session commit AND Redis sessionProof save:
        // check after commit, persist sessionProof, then run a final logout barrier check
        // right before returning Set-Cookie.
        const bindingRevokedAfterCommit = await isOneTapBindingRevoked(browserBindingHash);
        const userLoggedOutAfterCommit = await hasUserLoggedOutSince(
          membership.user.id,
          exchangeStartedEpoch,
        );
        if (bindingRevokedAfterCommit || userLoggedOutAfterCommit) {
          await revokeBrowserSession(deps.store, { rawToken: session.token }, deps.cache).catch(() => {});
          c.header('Set-Cookie', clearCookie(matchedCookieName, secureCookie, matchedCookiePath));
          return c.json(
            {
              code: 'CHALLENGE_INVALID',
              error: 'One Tap sign-in was canceled because you signed out in another tab.',
              message: 'One Tap sign-in was canceled because you signed out in another tab.',
            },
            409,
          );
        }

        if (deps.cache) {
          await deps.cache.set(
            oneTapSessionBindingCacheKey(session.tokenHash),
            JSON.stringify({
              bindingHash: browserBindingHash,
              userId: membership.user.id,
              startedEpoch: exchangeStartedEpoch,
            }),
            DEFAULT_SESSION_TTL_SEC,
          );
        }

        const sessionProofTtlSec = resolveSessionProofTtlSec(exchanged.sessionProofExpiresAt);
        if (exchanged.sessionProof && sessionProofTtlSec > 0) {
          await saveSessionProof(session.tokenHash, exchanged.sessionProof, sessionProofTtlSec);
          const bindingRevokedAfterProof = await isOneTapBindingRevoked(browserBindingHash);
          const userLoggedOutAfterProof = await hasUserLoggedOutSince(
            membership.user.id,
            exchangeStartedEpoch,
          );
          if (bindingRevokedAfterProof || userLoggedOutAfterProof) {
            await deleteSessionProof(session.tokenHash).catch(() => {});
            await revokeBrowserSession(deps.store, { rawToken: session.token }, deps.cache).catch(() => {});
            c.header('Set-Cookie', clearCookie(matchedCookieName, secureCookie, matchedCookiePath));
            return c.json(
              {
                code: 'CHALLENGE_INVALID',
                error: 'One Tap sign-in was canceled because you signed out in another tab.',
                message: 'One Tap sign-in was canceled because you signed out in another tab.',
              },
              409,
            );
          }
          if (!explicit) await grantAmrSessionSyncQuota(deps.config, deps.cache, session.tokenHash);
        }

        const headers = new Headers({
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          pragma: 'no-cache',
        });
        rotateSignInIntent(headers, cookies);
        headers.append(
          'Set-Cookie',
          serializeCookie(SESSION_COOKIE_NAME, session.token, {
            httpOnly: true,
            secure: secureCookie,
            sameSite: 'Lax',
            path: '/',
            maxAgeSec: DEFAULT_SESSION_TTL_SEC,
          }),
        );
        if (explicit) {
          try {
            await revokeEmbeddedAttempt(deps.cache, cookies);
            // The original challenge may be near expiry. Keep the binding through account
            // confirmation so a cancellation after the response still invalidates the session.
            await deps.cache!.set(explicitChallengeKey(browserBindingHash), '1', ONETAP_CTX_TTL_SEC);
            if (await isOneTapBindingRevoked(browserBindingHash)) {
              await revokeBrowserSession(deps.store, { sessionId: session.sessionId });
              return c.json({ code: 'CHALLENGE_INVALID', message: 'Sign-in was canceled.' }, 409);
            }
            headers.append('Set-Cookie', serializeCookie(matchedCookieName, ctxToken, {
              httpOnly: true, secure: secureCookie, sameSite: 'Lax', path: matchedCookiePath, maxAgeSec: ONETAP_CTX_TTL_SEC,
            }));
            headers.append('Set-Cookie', clearCookie(EMBEDDED_AUTH_COOKIE, secureCookie, '/auth'));
          } catch {
            await revokeBrowserSession(deps.store, { sessionId: session.sessionId });
            throw new CloudError('AUTH_UNAVAILABLE', 'Unable to save your AMR session.', { status: 503 });
          }
        } else {
          headers.append('Set-Cookie', clearCookie(matchedCookieName, secureCookie, matchedCookiePath));
        }

        return new Response(
          JSON.stringify({
            authenticated: true,
            user: {
              id: membership.user.id,
              appUserId: exchanged.appUserId,
              email: membership.user.email,
              displayName: membership.user.displayName,
            },
            activeWorkspaceId: membership.workspace.id,
            isNewUser: exchanged.isNewUser,
            planTier: exchanged.planTier,
          }),
          { status: 200, headers },
        );
      } catch (error) {
        if (isAmrOneTapError(error)) {
          return c.json(error.toJSON(), error.status);
        }
        if (isCloudError(error)) {
          return c.json(error.toJSON(), error.status as 400 | 401 | 403 | 409 | 500 | 503);
        }
        throw error;
      }
    });

    app.get('/auth/upgrade-handoff', async (c) => {
      c.header('Cache-Control', 'no-store');
      c.header('Pragma', 'no-cache');

      // Non-session Bearer/PAT credentials must never mint browser upgrade handoff tickets.
      if (c.req.header('authorization')) {
        return c.json(
          {
            code: 'FORBIDDEN',
            error: 'Upgrade handoff requires an interactive browser cookie session.',
          },
          403,
        );
      }

      const prefersHtml = prefersHtmlResponse(c.req.header('accept'));
      const attributionParams = extractUpgradeAttributionParams(c.req.url);
      // The deployment flag, not the client hint, selects the workspace-bound billing flow,
      // so a Studio tab loaded before the rollout cannot fall back to unbound public pricing.
      const billingReturnEnabled = deps.config.OPENDESIGN_BILLING_RETURN_ENABLED && deps.config.APP_PRODUCT === 'opengame';
      const returnPage = billingReturnEnabled ? c.req.query('studioReturnPage') : undefined;
      const targetPath = resolveSafeUpgradeTargetPath(c.req.query('targetPath'), attributionParams, billingReturnEnabled);
      const parsedReqUrl = new URL(c.req.url);
      const expectedAppUserIdParam = c.req.query('expectedAppUserId')?.trim() || null;
      const expectedSessionParam = c.req.query('expectedSession')?.trim() || null;
      const expectedWorkspaceParam =
        c.req.query('expectedExternalWorkspaceId')?.trim() ||
        c.req.query('expectedWorkspaceId')?.trim() ||
        null;
      const rechargeTarget = isRechargeTargetPath(targetPath);
      const requireAuth =
        rechargeTarget ||
        c.req.query('requireAuth') === '1' ||
        Boolean(expectedAppUserIdParam) ||
        Boolean(expectedSessionParam) ||
        Boolean(expectedWorkspaceParam);
      // The cookie-free branch below still sends genuine guests to public pricing.
      // A session in another tab may have appeared since Studio rendered this link.
      const ticketTarget = new URL(targetPath, 'https://example.invalid');
      const publicPricing = isPublicPricingTargetPath(targetPath);
      const campaign = billingReturnEnabled && publicPricing;
      if (campaign) {
        ticketTarget.pathname = '/dashboard';
        ticketTarget.searchParams.set('billing', 'plan');
      }
      const consoleTarget = campaign || !publicPricing;
      let externalWorkspaceId: string | null = null;

      const cookies = parseCookies(c.req.header('cookie'));
      const rawSession = readBrowserSessionToken(cookies);
      const isUnavailableView = c.req.query('unavailable') === '1';
      const reproofStage = readReproofStage(parsedReqUrl);
      const requestsFreshSignIn = c.req.query('prompt') === 'login';
      const cancelledSignIn =
        (requestsFreshSignIn || reproofStage === 'login' || requireAuth) && c.req.query('auth_cancelled') === '1';
      let firstFailureRecorded = false;
      const recordFirstFailure = (
        stage: UpgradeHandoffFailureStage,
        kind: UpgradeHandoffFailureKind,
        status: number,
        extra?: { upstreamCode?: string },
      ) => {
        if (firstFailureRecorded) return;
        firstFailureRecorded = true;
        const observedAtMs = Date.now();
        recordUpgradeHandoffFailure({ stage, kind, status });
        oauthLog.warn('upgrade handoff failure', {
          stage,
          kind,
          status,
          observedAtMs,
          ...(extra?.upstreamCode ? { upstreamCode: extra.upstreamCode } : {}),
        });
      };
      const signUpgradeSessionBinding = (sessionToken: string): string =>
        createHmac('sha256', trackingAttestationSecret)
          .update(`upgrade-retry:${sha256Hex(sessionToken)}`)
          .digest('base64url')
          .slice(0, 32);
      const buildBoundRetryPath = (
        boundAppUserId?: string | null,
        options?: { unavailable?: boolean },
      ): string => {
        const retryUrl = new URL(parsedReqUrl.toString());
        retryUrl.searchParams.set('requireAuth', '1');
        const effectiveSessionSig =
          expectedSessionParam || (rawSession ? signUpgradeSessionBinding(rawSession) : null);
        if (effectiveSessionSig) {
          retryUrl.searchParams.set('expectedSession', effectiveSessionSig);
        }
        const effectiveExpected = boundAppUserId?.trim() || expectedAppUserIdParam;
        if (effectiveExpected) {
          retryUrl.searchParams.set('expectedAppUserId', effectiveExpected);
        }
        const workspaceExpectation = expectedWorkspaceParam || externalWorkspaceId;
        if (workspaceExpectation) {
          retryUrl.searchParams.set('expectedExternalWorkspaceId', workspaceExpectation);
        }
        if (options?.unavailable) {
          retryUrl.searchParams.set('unavailable', '1');
        } else {
          retryUrl.searchParams.delete('unavailable');
        }
        return `${retryUrl.pathname}${retryUrl.search}`;
      };
      const buildReauthReturnToPath = (): string => {
        const reauthUrl = new URL(parsedReqUrl.toString());
        reauthUrl.searchParams.set('requireAuth', '1');
        for (const key of ['expectedSession', 'expectedAppUserId', 'unavailable', 'expectedExternalWorkspaceId', 'expectedWorkspaceId', 'auth_cancelled', ...REPROOF_QUERY_KEYS]) {
          reauthUrl.searchParams.delete(key);
        }
        return `${reauthUrl.pathname}${reauthUrl.search}`;
      };
      const buildLoginHref = (options?: { promptLogin?: boolean; switchAccount?: boolean; returnTo?: string }): string => {
        const params = new URLSearchParams();
        if (options?.switchAccount) {
          params.set('switch', '1');
        } else if (options?.promptLogin) {
          params.set('prompt', 'login');
        }
        // A new sign-in can restore the default workspace rather than the
        // original selection. Do not automatically resume a financial intent
        // after that transition (including explicit account switches).
        const reopenSubscription = consoleTarget && (options?.switchAccount || expectedWorkspaceParam || externalWorkspaceId);
        params.set('returnTo', options?.returnTo ?? (reopenSubscription ? '/settings/subscription' : buildReauthReturnToPath()));
        appendLoginEntry(params, c.req.query('hook_id'), c.req.query('entry_id'));
        return `/auth/login?${params.toString()}`;
      };
      const authRequiredResponse = (code: 'UNAUTHORIZED' | 'REAUTH_REQUIRED', errorMessage: string, options?: { promptLogin?: boolean; loginHref?: string; terminal?: boolean }) => {
        const loginHref = options?.loginHref ?? buildLoginHref({
          promptLogin: options?.promptLogin || requestsFreshSignIn,
        });
        if (prefersHtml) {
          const mustReopenSubscription = !options?.loginHref && consoleTarget && Boolean(expectedWorkspaceParam || externalWorkspaceId);
          if (deps.oidc && !mustReopenSubscription && !cancelledSignIn && !options?.terminal) {
            return c.redirect(loginHref, 302);
          }
          return htmlNoticeResponse(
            401,
            renderUpgradeHandoffNoticeHtml({
              title: 'Sign in to OpenDesign',
              heading: 'Sign in required to continue',
              message: mustReopenSubscription
                ? `${errorMessage} After signing in, select the intended workspace and reopen subscription management.`
                : errorMessage,
              primaryHref: loginHref,
              primaryLabel: 'Sign in',
              secondaryHref: '/',
              secondaryLabel: 'Back to Studio',
            }),
          );
        }
        return c.json(
          {
            code,
            error: errorMessage,
            ...(code === 'REAUTH_REQUIRED' ? { loginUrl: loginHref } : {}),
          },
          401,
        );
      };
      // Signed-in recovery: prompt=none first, then one hosted sign-in, then the notice (never a loop).
      const reproofResponse = (userId: string, errorMessage: string) => {
        const resume = (stage: 'silent' | 'login') => buildReproofReturnToPath(parsedReqUrl, trackingAttestationSecret, stage, userId, externalWorkspaceId);
        if (prefersHtml && deps.oidc && reproofStage === null) {
          return c.redirect(`/auth/login?${new URLSearchParams({ prompt: 'none', returnTo: resume('silent') }).toString()}`, 302);
        }
        const loginHref = buildLoginHref({ promptLogin: true, returnTo: resume('login') });
        return authRequiredResponse('REAUTH_REQUIRED', errorMessage, { loginHref, terminal: reproofStage === 'login' });
      };
      const forbiddenResponse = (errorMessage: string) => {
        if (prefersHtml) {
          return htmlNoticeResponse(
            403,
            renderUpgradeHandoffNoticeHtml({
              title: 'OpenDesign Account Verification Required',
              heading: 'Account session is no longer active',
              message: errorMessage,
              primaryHref: buildLoginHref({ switchAccount: true }),
              primaryLabel: 'Sign in again',
              secondaryHref: '/',
              secondaryLabel: 'Back to Studio',
            }),
          );
        }
        return c.json({ code: 'FORBIDDEN', error: errorMessage }, 403);
      };
      const accountMismatchResponse = (errorMessage: string) => {
        if (prefersHtml) {
          return htmlNoticeResponse(
            409,
            renderUpgradeHandoffNoticeHtml({
              title: 'OpenDesign Account Changed',
              heading: 'Signed-in account changed',
              message: errorMessage,
              primaryHref: '/',
              primaryLabel: 'Back to Studio',
              secondaryHref: buildLoginHref({ switchAccount: true }),
              secondaryLabel: 'Switch account',
            }),
          );
        }
        return c.json({ code: 'ACCOUNT_MISMATCH', error: errorMessage }, 409);
      };
      const unavailableResponse = (
        boundAppUserId?: string | null,
        failure?: { stage: UpgradeHandoffFailureStage; kind: UpgradeHandoffFailureKind; upstreamCode?: string },
      ) => {
        if (failure) {
          recordFirstFailure(failure.stage, failure.kind, 503, { upstreamCode: failure.upstreamCode });
        }
        // Before displaying a 503 page on an unbound URL, navigate the browser via same-origin
        // 303 to the session-bound URL so reloading the 503 page FOREVER preserves requireAuth +
        // expectedSession in the URL itself (never relying on an expiring cookie).
        if (!expectedSessionParam && rawSession) {
          const boundUnavailablePath = buildBoundRetryPath(boundAppUserId, { unavailable: true });
          return c.redirect(boundUnavailablePath, 303);
        }
        const boundRetryPath = buildBoundRetryPath(boundAppUserId, { unavailable: false });
        return htmlNoticeResponse(503, renderUpgradeHandoffUnavailableHtml(boundRetryPath));
      };

      if (cancelledSignIn) {
        const retryUrl = new URL(parsedReqUrl.toString());
        retryUrl.searchParams.delete('auth_cancelled');
        return authRequiredResponse(
          'UNAUTHORIZED',
          'Sign-in was cancelled. Please sign in again before upgrading.',
          reproofStage === 'login'
            ? { loginHref: buildLoginHref({ promptLogin: true, returnTo: `${retryUrl.pathname}${retryUrl.search}` }) }
            : undefined,
        );
      }
      if (!rawSession) {
        // Bound retries/reloads (requireAuth=1, expectedSession, or expectedAppUserId)
        // MUST NEVER fall back to unbound guest Pricing when the session cookie disappears.
        if (requireAuth) {
          return authRequiredResponse(
            'UNAUTHORIZED',
            'Your session is no longer present. Please sign in again before upgrading.',
          );
        }
        // Only genuine guests (no om_session cookie and not a bound retry) requesting public
        // Pricing paths via same-origin /auth/upgrade-handoff are safely forwarded to Pricing.
        const guestPricingUrl = resolveGuestPricingRedirectUrl(targetPath, deps.config);
        if (guestPricingUrl) {
          return c.redirect(guestPricingUrl, 302);
        }
        return authRequiredResponse(
          'UNAUTHORIZED',
          'Authentication is required for this upgrade handoff target.',
        );
      }

      // Enforce cryptographic binding to the originating session BEFORE touching DB/AMR so a
      // pre-enrichment 503 reload or retry can NEVER switch billing to a different Motion account.
      if (
        expectedSessionParam &&
        !timingSafeStringEqual(expectedSessionParam, signUpgradeSessionBinding(rawSession))
      ) {
        return accountMismatchResponse(
          'Your signed-in session changed before retrying upgrade. Please reopen Pricing from the active account.',
        );
      }

      // Render the bound 503 page directly on the post-303 URL without re-hitting a down DB/AMR;
      // clicking Retry strips unavailable=1 while keeping requireAuth + expectedSession.
      if (isUnavailableView && expectedSessionParam) {
        return unavailableResponse(expectedAppUserIdParam, {
          stage: 'unavailable_redisplay',
          kind: 'error_page_redisplay',
        });
      }

      let authUserId: string | null = null;
      let appUserId: string | null = null;
      let localUserId: string | null = null;
      let sessionExternalWorkspaceId: string | null = null;
      let lookupStage: UpgradeHandoffFailureStage = 'session_resolve';

      try {
        let resolved = await resolveBrowserSession(deps.store, rawSession, {
          authMode: deps.config.AUTH_MODE,
          cache: deps.cache,
        });
        if (resolved && await restoreReproofWorkspace({ store: deps.store, cache: deps.cache, requestUrl: parsedReqUrl,
          secret: trackingAttestationSecret, rawSession, resolved, expectedWorkspace: expectedWorkspaceParam })) {
          resolved = await resolveBrowserSession(deps.store, rawSession, { authMode: deps.config.AUTH_MODE, cache: deps.cache });
        }
        if (!resolved) {
          // A presented om_session cookie that is expired or revoked MUST fail closed
          // instead of falling through to unbound guest Pricing where a different AMR
          // browser account could be billed.
          return authRequiredResponse(
            'UNAUTHORIZED',
            'Your session has expired. Please sign in again before upgrading.',
          );
        }
        localUserId = resolved.auth.userId;
        sessionExternalWorkspaceId = resolved.auth.externalWorkspaceId ?? null;
        externalWorkspaceId = sessionExternalWorkspaceId;
        lookupStage = 'identity_enrich';
        const enriched = await amrIdentity.verifyAndEnrichAuthContext(deps.store, resolved.auth);
        authUserId = enriched.authUserId ?? null;
        appUserId = enriched.appUserId ?? null;
        externalWorkspaceId = enriched.externalWorkspaceId ?? null;
        if (expectedAppUserIdParam && appUserId !== expectedAppUserIdParam) {
          return accountMismatchResponse(
            'Your signed-in account changed before retrying upgrade. Please reopen Pricing from the active account.',
          );
        }
      } catch (error) {
        // NEVER downgrade a session-bearing upgrade request to unbound guest Pricing on
        // upstream 401/403 or on any DB/Redis/503 error.
        if (isCloudError(error) && (error.status === 401 || error.status === 403)) {
          if (error.status === 403) {
            return forbiddenResponse('Your session is no longer active. Please sign in again before upgrading.');
          }
          return authRequiredResponse(
            'UNAUTHORIZED',
            'Your session is no longer active. Please sign in again before upgrading.',
          );
        }
        if (isCloudError(error) && error.status === 404) {
          // Missing workspace or revoked membership is deterministic; never amplify it into a retryable 503.
          recordFirstFailure('workspace_not_found', 'raw_error', 403, { upstreamCode: error.code });
          const message = 'You no longer have access to this workspace. Select another workspace in Studio.';
          return prefersHtml
            ? htmlNoticeResponse(403, renderUpgradeHandoffNoticeHtml({
                title: 'Workspace unavailable',
                heading: 'Workspace unavailable',
                message,
                primaryHref: '/settings/subscription',
                primaryLabel: 'Back to Studio',
              }))
            : c.json({ code: 'WORKSPACE_FORBIDDEN', error: message }, 403);
        }
        return unavailableResponse(appUserId, {
          stage: lookupStage,
          kind: 'raw_error',
          upstreamCode: isCloudError(error) ? error.code : undefined,
        });
      }

      // Pricing checkouts bill a workspace too, so console and pricing targets share the stale-workspace guard.
      if (
        (expectedWorkspaceParam && externalWorkspaceId !== expectedWorkspaceParam) ||
        (sessionExternalWorkspaceId && externalWorkspaceId !== sessionExternalWorkspaceId)
      ) {
        const message = 'Your active workspace changed before opening billing. Please reopen subscription management from the intended workspace.';
        return prefersHtml
          ? htmlNoticeResponse(409, renderUpgradeHandoffNoticeHtml({
              title: 'Workspace Changed',
              heading: 'Active workspace changed',
              message,
              primaryHref: '/',
              primaryLabel: 'Back to Studio',
            }))
          : c.json({ code: 'WORKSPACE_MISMATCH', error: message }, 409);
      }
      if (!authUserId || !appUserId) {
        return reproofResponse(localUserId!, 'Your current session needs a fresh sign-in before opening billing so we can verify your OpenDesign account.');
      }

      let sessionProof: string | null = null;
      try {
        sessionProof = await readSessionProof(sha256Hex(rawSession));
      } catch {
        return unavailableResponse(appUserId, { stage: 'session_proof_read', kind: 'raw_error' });
      }

      if (!sessionProof) {
        // Retrying this cookie cannot help (embedded sign-in, older OIDC login, expired One Tap proof).
        return reproofResponse(localUserId!, 'Your current session needs a fresh sign-in before opening billing so we can verify your OpenDesign account.');
      }

      if (consoleTarget && !externalWorkspaceId) {
        return unavailableResponse(appUserId, { stage: 'workspace_missing', kind: 'raw_error' });
      }

      // AMR Dashboard and the Pricing page select workspaces by AMR's own ID, not
      // our local UUID; without it Pricing checks out against the AMR session's
      // current workspace. Only the verified session may supply that ID; client
      // query parameters are an expectation for detecting a changed workspace,
      // never authority. Signed-out guests never reach this branch.
      if (externalWorkspaceId) {
        ticketTarget.searchParams.set('workspaceId', externalWorkspaceId);
      }
      if (publicPricing && !campaign) normalizePricingTicket(ticketTarget);
      const billingReturnTo = externalWorkspaceId && ['/dashboard', '/wallet', '/subscription'].includes(ticketTarget.pathname)
        ? publicBillingReturn(deps.config, c.req.raw, returnPage)
        : undefined;
      // Preserve first-touch MCP client attribution when an MCP user later upgrades via Cloud Web.
      if (!ticketTarget.searchParams.get('od_mcp_client') && localUserId) {
        const userRecord = await deps.store.findUserById(localUserId).catch(() => null);
        if (userRecord?.firstMcpClient) {
          ticketTarget.searchParams.set('od_mcp_client', userRecord.firstMcpClient);
        }
      }
      try {
        const ticket = await amrIdentity.createOneTapHandoffTicket({
          authUserId,
          appUserId,
          sessionProof,
          targetPath: ticketTarget.pathname + ticketTarget.search,
          ...(billingReturnTo ? { billingReturnTo } : {}),
        });
        if (isSafeOpenDesignHandoffUrl(ticket.handoffUrl, deps.config)) {
          return c.redirect(ticket.handoffUrl, 302);
        }
        return unavailableResponse(appUserId, { stage: 'unsafe_handoff_url', kind: 'raw_error' });
      } catch (error) {
        if (isAmrOneTapError(error)) {
          if (isTerminalSessionProofRejection(error)) {
            // Retrying with this session's proof can never succeed; drop it and ask for a fresh sign-in.
            await deleteSessionProof(sha256Hex(rawSession)).catch(() => {});
            return reproofResponse(localUserId!, 'Your OpenDesign sign-in verification has expired. Please sign in again before opening billing.');
          }
          if (error.code === 'ACCOUNT_BANNED' || error.code === 'ACCOUNT_FROZEN') {
            return forbiddenResponse('Your OpenDesign account is no longer active, so billing cannot be opened.');
          }
          if (error.code === 'CHALLENGE_INVALID' && (error.status === 400 || error.status === 403)) {
            const denied = error.status === 403;
            // A 400/403 here means AMR rejected the billing target, return address, or workspace membership.
            recordFirstFailure('handoff_ticket', 'raw_error', error.status, { upstreamCode: error.code });
            const message = denied
              ? 'You no longer have access to this workspace. Select another workspace in Studio.'
              : 'Subscription management cannot be opened from Studio right now. Contact support if this continues.';
            return prefersHtml
              ? htmlNoticeResponse(error.status, renderUpgradeHandoffNoticeHtml({
                  title: 'Subscription unavailable', heading: 'Subscription unavailable', message,
                  primaryHref: '/settings/subscription', primaryLabel: 'Back to Studio',
                }))
              : c.json({ code: denied ? 'WORKSPACE_FORBIDDEN' : 'INVALID_BILLING_LINK', error: message }, error.status);
          }
        }
        // Transient failures (network, timeouts, 5xx, unknown errors) keep the session-bound retry page and
        // never redirect to an unbound Pricing page where another AMR browser session could be billed.
        return unavailableResponse(appUserId, {
          stage: 'handoff_ticket',
          kind: 'raw_error',
          upstreamCode: isAmrOneTapError(error) ? error.code : undefined,
        });
      }
    });
  } else {
    // When handoff is not configured, keep public Pricing and development
    // links working, but do not open unbound billing for hosted OIDC users.
    app.get('/auth/upgrade-handoff', (c) => {
      c.header('Cache-Control', 'no-store');
      c.header('Pragma', 'no-cache');

      if (c.req.header('authorization')) {
        return c.json(
          {
            code: 'FORBIDDEN',
            error: 'Upgrade handoff requires an interactive browser cookie session.',
          },
          403,
        );
      }

      if (c.req.query('prompt') === 'login' && c.req.query('auth_cancelled') === '1') {
        return c.redirect('/?auth_cancelled=1', 302);
      }
      const attributionParams = extractUpgradeAttributionParams(c.req.url);
      const targetPath = resolveSafeUpgradeTargetPath(c.req.query('targetPath'), attributionParams);
      const requiresBinding =
        isRechargeTargetPath(targetPath) ||
        c.req.query('requireAuth') === '1' ||
        Boolean(c.req.query('expectedAppUserId')?.trim()) ||
        Boolean(c.req.query('expectedSession')?.trim()) ||
        Boolean(c.req.query('expectedExternalWorkspaceId')?.trim()) ||
        Boolean(c.req.query('expectedWorkspaceId')?.trim()) ||
        Boolean(readBrowserSessionToken(parseCookies(c.req.header('cookie'))));
      if (deps.config.AUTH_MODE === 'oidc' && (requiresBinding || !isPublicPricingTargetPath(targetPath))) {
        recordUpgradeHandoffFailure({ stage: 'not_configured', kind: 'raw_error', status: 503 });
        const message = 'Subscription management is unavailable because this environment cannot verify your billing account and workspace.';
        return prefersHtmlResponse(c.req.header('accept'))
          ? htmlNoticeResponse(503, renderUpgradeHandoffNoticeHtml({
              title: 'Subscription Management Unavailable',
              heading: 'Unable to verify billing handoff',
              message,
              primaryHref: '/',
              primaryLabel: 'Back to Studio',
            }))
          : c.json({ code: 'SERVICE_UNAVAILABLE', error: message }, 503);
      }
      const fallbackUrl = resolveFallbackUpgradeRedirectUrl(targetPath, deps.config);
      if (fallbackUrl) {
        return c.redirect(fallbackUrl, 302);
      }
      return c.json(
        {
          code: 'SERVICE_UNAVAILABLE',
          error: 'Upgrade handoff target is not configured.',
        },
        503,
      );
    });
  }

  mountDesktopHandoffRoutes(app, deps, {
    oidcProvenanceStore: desktopOidcProvenanceStore,
    saveSessionProof: (hash, proof) => saveSessionProof(hash, proof, SESSION_PROOF_TTL_SEC),
    amrPilotAuth,
  });

  // -------------------------------------------------------------------------
  // OAuth 2.1 Proxy Endpoints (DCR, PKCE Authorize, Token, Revoke)
  // -------------------------------------------------------------------------

  // Per-IP sliding window counter for DCR anti-abuse.
  const localDcrHits = new Map<string, { count: number; resetAt: number }>();

  const checkDcrRateLimit = async (rawIp: string): Promise<boolean> => {
    const ip = rawIp.trim() || 'unknown';
    const limit = oauthCfg.dcrRateLimitPerMin;
    if (deps.cache) {
      const bucket = Math.floor(Date.now() / 60_000);
      const key = `om:oauth:dcr:rl:${sha256Hex(ip)}:${bucket}`;
      const currentRaw = await deps.cache.get(key);
      const current = currentRaw ? Number.parseInt(currentRaw, 10) || 0 : 0;
      if (current >= limit) return false;
      await deps.cache.set(key, String(current + 1), 65);
      return true;
    }
    const now = Date.now();
    const entry = localDcrHits.get(ip);
    if (!entry || now >= entry.resetAt) {
      localDcrHits.set(ip, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (entry.count >= limit) return false;
    entry.count += 1;
    return true;
  };

  app.post('/oauth/register', async (c) => {
    if (oauthCfg.mode !== 'proxy') {
      return c.json({ error: 'unsupported_operation', error_description: 'DCR is delegated to external IdP' }, 404);
    }
    const clientIp = resolveTrustedClientIp(c.req.raw.headers, {
      trustProxyHops: deps.config.TRUST_PROXY_HOPS,
      fallback: 'local',
    });
    if (!(await checkDcrRateLimit(clientIp))) {
      c.header('Retry-After', '60');
      return c.json(
        { error: 'too_many_requests', error_description: 'Dynamic client registration rate limit exceeded' },
        429,
      );
    }
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: 'invalid_client_metadata', error_description: 'Invalid JSON body' }, 400);
    }
    try {
      const registered = await registerOAuthClient(deps.store, body, {
        blockedHttpsHosts: oauthCfg.blockedHttpsHosts,
      });
      warnUnlistedCallbacks('registration', registered.redirect_uris);
      oauthLog.info('oauth dcr client registered', {
        clientId: registered.client_id,
        clientName: registered.client_name,
        redirectHosts: describeRedirectHosts(registered.redirect_uris),
        unverifiedHttpsHosts: registered.redirect_uris
          .map(httpsRedirectHostname)
          .filter((host): host is string => host !== null && !isAllowedHttpsHost(host, oauthCfg.verifiedHttpsHosts)),
      });
      return c.json(registered, 201);
    } catch (error) {
      if (isCloudError(error)) {
        oauthLog.warn('oauth dcr registration rejected', {
          reason: error.message,
          redirectHosts: describeRedirectHosts(body.redirect_uris),
        });
        return c.json({ error: 'invalid_client_metadata', error_description: error.message }, 400);
      }
      throw error;
    }
  });

  app.get('/oauth/authorize', async (c) => {
    if (oauthCfg.mode !== 'proxy') {
      return c.json({ error: 'unsupported_operation', error_description: 'OAuth is delegated' }, 404);
    }

    let validated;
    try {
      validated = await validateAuthorizeRequest(deps.store, oauthCfg, {
        clientId: c.req.query('client_id'),
        redirectUri: c.req.query('redirect_uri'),
        responseType: c.req.query('response_type'),
        codeChallenge: c.req.query('code_challenge'),
        codeChallengeMethod: c.req.query('code_challenge_method'),
        scope: c.req.query('scope'),
        state: c.req.query('state'),
        resource: c.req.query('resource'),
      });
    } catch (error) {
      if (isCloudError(error)) {
        return c.json({ error: 'invalid_request', error_description: error.message }, 400);
      }
      throw error;
    }

    // Resolve browser user session (or dev tenant in AUTH_MODE=dev).
    const cookies = parseCookies(c.req.header('cookie'));
    const rawSession = readBrowserSessionToken(cookies);
    let userId: string | null = null;
    let workspaceId: string | null = null;
    let workspaceName = 'Workspace';
    let userEmail: string | null = null;
    let userDisplayName: string | null = null;
    let userAvatarUrl: string | null = null;

    if (rawSession) {
      try {
        const resolved = await resolveBrowserSession(deps.store, rawSession, {
          authMode: deps.config.AUTH_MODE,
          cache: deps.cache,
        });
        if (resolved) {
          const auth =
            deps.config.AUTH_MODE === 'oidc' && deps.amrIdentity
              ? await deps.amrIdentity.verifyAndEnrichAuthContext(deps.store, resolved.auth)
              : resolved.auth;
          userId = auth.userId;
          workspaceId = auth.workspaceId;
          userEmail = auth.email ?? null;
          userDisplayName = auth.displayName ?? null;
          userAvatarUrl = auth.avatarUrl ?? null;
          const ws = await deps.store.findWorkspaceById(workspaceId);
          if (ws) workspaceName = ws.name;
        }
      } catch (error) {
        if (isCloudError(error) && error.status === 503) {
          return c.json(error.toJSON(), 503);
        }
        // Inactive / revoked account -> force re-login.
        userId = null;
        workspaceId = null;
      }
    } else if (deps.config.AUTH_MODE === 'dev') {
      const dev = await deps.store.ensureDevTenant({
        workspaceId: deps.config.DEV_WORKSPACE_ID,
        userId: deps.config.DEV_USER_ID,
      });
      userId = dev.user.id;
      workspaceId = dev.workspace.id;
      workspaceName = dev.workspace.name;
      userEmail = dev.user.email;
      userDisplayName = dev.user.displayName;
      userAvatarUrl = dev.user.avatarUrl;
    }

    const currentPath = new URL(c.req.url).pathname + new URL(c.req.url).search;
    const consentLogin = (switchAccount = false) => {
      const params = new URLSearchParams({ returnTo: currentPath });
      if (switchAccount) params.set('switch', '1');
      appendLoginEntry(params, 'mcp_oauth');
      return `/auth/login?${params}`;
    };
    if (!userId || !workspaceId) {
      return c.redirect(consentLogin(), 302);
    }

    const userWorkspaces =
      deps.config.AUTH_MODE === 'oidc' && deps.amrIdentity
        ? await deps.amrIdentity.syncAndListLiveWorkspaces(deps.store, { userId }, { bypassCache: true })
        : await deps.store.listUserWorkspaces(userId);
    if (userWorkspaces.length > 0 && !userWorkspaces.some((w) => w.id === workspaceId)) {
      workspaceId = userWorkspaces[0]!.id;
      workspaceName = userWorkspaces[0]!.name;
    }

    // Bind consent submission to a single-use CSRF token + exact authorize parameters stored in cache.
    const consentToken = randomBase64Url(24);
    if (deps.cache) await storeOAuthConsentToken(deps.cache, consentToken, userId, workspaceId, validated, OAUTH_CONSENT_TTL_SEC);

    warnUnlistedCallbacks('authorization', [validated.redirectUri]);
    const html = renderOAuthConsentHtml({
      language: c.req.header('accept-language'),
      productName: deps.config.APP_PRODUCT === 'opengame' ? 'OpenDesign' : 'OpenMotion',
      clientName: validated.client.clientName,
      redirectUri: validated.redirectUri,
      redirectHostVerified: isVerifiedOAuthRedirectUri(validated.redirectUri, oauthCfg.verifiedHttpsHosts),
      workspaceName,
      workspaceId,
      workspaces: userWorkspaces.map((w) => ({ id: w.id, name: w.name, role: w.role })),
      userEmail,
      userDisplayName,
      userAvatarUrl,
      switchAccountUrl: consentLogin(true),
      scopes: validated.scopes,
      formAction: '/oauth/authorize',
      hiddenFields: {
        consent_token: consentToken,
        client_id: validated.client.clientId,
        redirect_uri: validated.redirectUri,
        response_type: 'code',
        code_challenge: validated.codeChallenge,
        code_challenge_method: 'S256',
        scope: validated.scope,
        ...(validated.state ? { state: validated.state } : {}),
        ...(validated.resource ? { resource: validated.resource } : {}),
      },
    });
    applyOAuthConsentSecurityHeaders(c, validated);
    return c.html(html, 200);
  });

  app.post('/oauth/authorize', async (c) => {
    if (oauthCfg.mode !== 'proxy') {
      return c.json({ error: 'unsupported_operation' }, 404);
    }

    // Parse form or JSON body.
    const contentType = c.req.header('content-type') ?? '';
    let fields: Record<string, string> = {};
    if (contentType.includes('application/json')) {
      const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === 'string') fields[k] = v;
      }
    } else {
      const text = await c.req.text();
      const params = new URLSearchParams(text);
      for (const [k, v] of params.entries()) fields[k] = v;
    }

    // Authenticate the browser session (or dev mode) + enforce CSRF Origin check on cookie sessions.
    const cookies = parseCookies(c.req.header('cookie'));
    const rawSession = readBrowserSessionToken(cookies);
    let auth;
    if (rawSession) {
      if (!verifyCsrfOrigin(c.req.raw, deps.config.APP_PUBLIC_ORIGIN)) {
        return c.json({ error: 'access_denied', error_description: 'CSRF Origin check failed' }, 403);
      }
      const requestedWs =
        fields.selected_workspace_id && isUuid(fields.selected_workspace_id)
          ? fields.selected_workspace_id
          : null;
      const resolved = await resolveBrowserSession(deps.store, rawSession, {
        authMode: deps.config.AUTH_MODE,
        requestedWorkspaceId: requestedWs,
        cache: deps.cache,
      });
      if (!resolved) {
        return c.json({ error: 'access_denied', error_description: 'Session expired' }, 401);
      }
      try {
        auth =
          deps.config.AUTH_MODE === 'oidc' && deps.amrIdentity
            ? await deps.amrIdentity.verifyAndEnrichAuthContext(deps.store, resolved.auth)
            : resolved.auth;
      } catch (error) {
        if (isCloudError(error)) {
          return c.json(error.toJSON(), error.status as 401 | 403 | 404 | 503);
        }
        throw error;
      }
    } else if (deps.config.AUTH_MODE === 'dev') {
      const dev = await deps.store.ensureDevTenant({
        workspaceId: deps.config.DEV_WORKSPACE_ID,
        userId: deps.config.DEV_USER_ID,
      });
      auth = {
        workspaceId: dev.workspace.id,
        userId: dev.user.id,
        appUserId: dev.user.appUserId ?? null,
        role: dev.role,
        scopes: [...oauthCfg.supportedScopes],
        authMode: 'dev' as const,
        authMethod: 'dev_bypass' as const,
      };
    } else {
      return c.json({ error: 'access_denied', error_description: 'Authentication required' }, 401);
    }

    let validated;
    try {
      validated = await validateAuthorizeRequest(deps.store, oauthCfg, {
        clientId: fields.client_id,
        redirectUri: fields.redirect_uri,
        responseType: fields.response_type ?? 'code',
        codeChallenge: fields.code_challenge,
        codeChallengeMethod: fields.code_challenge_method ?? 'S256',
        scope: fields.scope,
        state: fields.state,
        resource: fields.resource,
      });
    } catch (error) {
      if (isCloudError(error)) {
        return c.json({ error: 'invalid_request', error_description: error.message }, 400);
      }
      throw error;
    }

    // Require and verify single-use consent token atomically whenever cache is available.
    if (deps.cache) {
      const checkErr = await verifyAndConsumeOAuthConsentToken(deps.cache, fields.consent_token, auth.userId, validated);
      if (checkErr) return c.json({ error: checkErr.error, error_description: checkErr.description }, checkErr.status);
    } else if (unlistedOAuthCallback(validated.redirectUri)) {
      // Unlisted apps must always go through the consent page and its warning.
      return c.json({ error: 'temporarily_unavailable', error_description: 'Consent verification unavailable' }, 503);
    }

    applyOAuthRedirectSecurityHeaders(c);
    if (fields.decision === 'deny') {
      const denyUrl = new URL(validated.redirectUri);
      denyUrl.searchParams.set('error', 'access_denied');
      if (validated.state) denyUrl.searchParams.set('state', validated.state);
      if (oauthCfg.issuer) denyUrl.searchParams.set('iss', oauthCfg.issuer);
      return c.redirect(denyUrl.toString(), 302);
    }

    const { redirectUrl } = await issueAuthorizationCode(deps.store, auth, validated, {
      issuer: oauthCfg.issuer,
    });
    return c.redirect(redirectUrl, 302);
  });

  app.post('/oauth/token', async (c) => {
    const { body, clientId, clientSecret } = await readOAuthTokenRequest(c);

    const tokenError = (error: unknown) => {
      if (isCloudError(error)) {
        // A 503 (this instance shutting down) is retryable: Pilot must not drop the turn's tokens over it.
        const oauthError =
          error.status === 401
            ? 'invalid_client'
            : error.status === 503
              ? 'temporarily_unavailable'
              : error.message.startsWith('unsupported_grant_type')
                ? 'unsupported_grant_type'
                : 'invalid_grant';
        return c.json({ error: oauthError, error_description: error.message }, error.status as 400 | 401 | 503);
      }
      throw error;
    };
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');

    // Pilot refreshes the MCP tokens of a running turn (OPEND-6188), whatever the external Agent OAuth mode.
    if (isPilotOAuthClient(deps.config, clientId)) {
      try {
        try {
          authenticatePilotOAuthClient(deps.config, clientSecret);
          if (body.grant_type !== 'refresh_token') {
            throw new CloudError('INVALID_ARGUMENT', 'unsupported_grant_type', { status: 400 });
          }
        } catch (error) {
          recordPilotGrantToken('refresh', 'error');
          throw error;
        }
        const tokens = await refreshPilotTurnTokens(
          deps.store,
          resolvePreviewTokenSecret(deps.config),
          body.refresh_token,
          deps.isPilotTurnActive ?? (async () => false),
        );
        return c.json({
          access_token: tokens.accessToken,
          token_type: 'Bearer',
          expires_in: tokens.expiresIn,
          refresh_token: tokens.refreshToken,
        }, 200);
      } catch (error) {
        return tokenError(error);
      }
    }

    if (oauthCfg.mode !== 'proxy') {
      return c.json({ error: 'unsupported_operation' }, 404);
    }

    try {
      const tokenResponse = await exchangeOAuthToken(deps.store, oauthCfg, {
        grantType: body.grant_type ?? '',
        code: body.code,
        redirectUri: body.redirect_uri,
        codeVerifier: body.code_verifier,
        refreshToken: body.refresh_token,
        clientId,
        clientSecret,
        resource: body.resource,
      });
      return c.json(tokenResponse, 200);
    } catch (error) {
      return tokenError(error);
    }
  });

  app.post('/oauth/revoke', async (c) => {
    const contentType = c.req.header('content-type') ?? '';
    let token = '';
    if (contentType.includes('application/json')) {
      const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      if (typeof raw.token === 'string') token = raw.token;
    } else {
      const params = new URLSearchParams(await c.req.text());
      token = params.get('token') ?? '';
    }
    await revokeOAuthToken(deps.store, token);
    return c.json({ ok: true }, 200);
  });

  // -------------------------------------------------------------------------
  // Personal Access Token (PAT) Lifecycle Endpoints
  // -------------------------------------------------------------------------

  app.get('/motion-api/tokens', authMiddleware, async (c) => {
    if (!deps.config.PAT_AUTH_ENABLED) {
      return c.json({ code: 'PAT_AUTH_DISABLED', error: 'Personal access tokens are disabled on this server.' }, 403);
    }
    const auth = getAuthContext(c);
    const tokens = await listPats(deps.store, auth);
    return c.json({ tokens });
  });

  app.post('/motion-api/tokens', authMiddleware, async (c) => {
    if (!deps.config.PAT_AUTH_ENABLED) {
      return c.json({ code: 'PAT_AUTH_DISABLED', error: 'Personal access tokens are disabled on this server.' }, 403);
    }
    const auth = getAuthContext(c);
    // Restrict PAT minting to browser sessions or dev bypass (prevent PAT-minting-PAT privilege loops).
    if (auth.authMethod !== 'session_cookie' && auth.authMethod !== 'dev_bypass') {
      return c.json(
        { code: 'FORBIDDEN', error: 'Personal access tokens can only be created from an interactive browser session.' },
        403,
      );
    }
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'Invalid JSON body' }, 400);
    }
    try {
      const created = await createPat(deps.store, auth, {
        name: typeof body.name === 'string' ? body.name : '',
        scopes: Array.isArray(body.scopes) ? (body.scopes as string[]) : undefined,
        expiresInDays:
          typeof body.expiresInDays === 'number' || body.expiresInDays === null
            ? (body.expiresInDays as number | null)
            : undefined,
      });
      return c.json(created, 201);
    } catch (error) {
      if (isCloudError(error)) {
        return c.json(error.toJSON(), error.status as 400 | 401 | 403 | 404 | 409 | 500);
      }
      throw error;
    }
  });

  app.delete('/motion-api/tokens/:id', authMiddleware, async (c) => {
    if (!deps.config.PAT_AUTH_ENABLED) {
      return c.json({ code: 'PAT_AUTH_DISABLED', error: 'Personal access tokens are disabled on this server.' }, 403);
    }
    const auth = getAuthContext(c);
    if (auth.authMethod !== 'session_cookie' && auth.authMethod !== 'dev_bypass') {
      return c.json(
        { code: 'FORBIDDEN', error: 'Personal access tokens can only be revoked from an interactive browser session.' },
        403,
      );
    }
    const tokenId = c.req.param('id');
    if (!isUuid(tokenId)) {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'Invalid token ID' }, 400);
    }
    const revoked = await revokePat(deps.store, auth, tokenId);
    if (!revoked) {
      return c.json({ code: 'NOT_FOUND', error: 'Token not found or already revoked' }, 404);
    }
    if (deps.onPatRevoked) {
      await deps.onPatRevoked(tokenId).catch(() => {});
    }
    return c.json({ ok: true, id: tokenId });
  });

  // -------------------------------------------------------------------------
  // Signed MCP Billing Shortlink Handoff (`GET /auth/mcp-billing?t=...`)
  // -------------------------------------------------------------------------

  app.get('/auth/mcp-billing', async (c) => {
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');

    const rawToken = c.req.query('t');
    const payload = await resolveMcpBillingToken(rawToken, deps.config, deps.cache);
    if (!payload) {
      const acceptLang = (c.req.header('accept-language') ?? '').toLowerCase();
      const isZh = acceptLang.startsWith('zh') || acceptLang.includes(',zh');
      return c.html(
        isZh
          ? `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OpenDesign · 支付链接已过期</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0c0e;color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",Roboto,sans-serif;padding:24px}.card{max-width:440px;width:100%;background:#14171c;border:1px solid #262b35;border-radius:16px;padding:28px 26px;box-sizing:border-box;text-align:left}.badge{display:inline-block;font-size:12px;font-weight:600;color:#fca5a5;background:#450a0a;border:1px solid #7f1d1d;border-radius:999px;padding:3px 10px;margin-bottom:14px}h1{margin:0 0 10px;font-size:20px;line-height:1.35;color:#ffffff}p{margin:0 0 20px;font-size:14px;line-height:1.65;color:#94a3b8}code{background:#0f1318;border:1px solid #262b35;border-radius:6px;padding:1px 6px;color:#e2e8f0;font-size:13px}.btn{display:inline-block;background:#63fe13;color:#0a0c0e;text-decoration:none;font-weight:700;font-size:14px;padding:10px 18px;border-radius:10px}.btn:hover{opacity:.92}</style></head><body><div class="card"><div class="badge">410 · 链接已过期</div><h1>该 MCP 支付短链已失效</h1><p>为保障账号安全，签名短链有效期为 15 分钟。请在对话中让 Agent 重新调用 <code>create_topup_checkout</code> 获取新链接，或直接前往 MCP 配置页充值。</p><a class="btn" href="/mcp-setup">前往 MCP 配置页</a></div></body></html>`
          : `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OpenDesign · Checkout Link Expired</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0c0e;color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:24px}.card{max-width:440px;width:100%;background:#14171c;border:1px solid #262b35;border-radius:16px;padding:28px 26px;box-sizing:border-box;text-align:left}.badge{display:inline-block;font-size:12px;font-weight:600;color:#fca5a5;background:#450a0a;border:1px solid #7f1d1d;border-radius:999px;padding:3px 10px;margin-bottom:14px}h1{margin:0 0 10px;font-size:20px;line-height:1.35;color:#ffffff}p{margin:0 0 20px;font-size:14px;line-height:1.65;color:#94a3b8}code{background:#0f1318;border:1px solid #262b35;border-radius:6px;padding:1px 6px;color:#e2e8f0;font-size:13px}.btn{display:inline-block;background:#63fe13;color:#0a0c0e;text-decoration:none;font-weight:700;font-size:14px;padding:10px 18px;border-radius:10px}.btn:hover{opacity:.92}</style></head><body><div class="card"><div class="badge">410 · Link Expired</div><h1>Checkout link expired or invalid</h1><p>For security, signed MCP checkout links expire after 15 minutes. Ask your Agent to run <code>create_topup_checkout</code> for a fresh link, or top up directly from MCP Setup.</p><a class="btn" href="/mcp-setup">Open MCP Setup</a></div></body></html>`,
        410,
      );
    }

    const product = deps.config.APP_PRODUCT === 'openmotion' ? 'openmotion' : 'opengame';
    const dest = resolveMcpBillingDestination(payload, product, deps.config.OPENDESIGN_CONSOLE_URL);

    deps.cloudTracking?.trackMcpBillingEvent?.(
      'mcp_billing_link_clicked',
      {
        accountId: payload.aid ?? payload.uid,
        workspaceId: payload.ewid ?? null,
        workspaceType: payload.wt ?? 'personal',
        surface: 'external_mcp',
      },
      {
        entry_id: payload.eid,
        hook_id: payload.hk,
        entry_source: payload.src,
        mcp_client: payload.cl,
        placement_id: dest.placementId,
        target_kind: payload.k,
        ...(payload.amt ? { amount_usd: payload.amt } : {}),
        ...(payload.plan ? { plan: payload.plan } : {}),
        modality: payload.mod,
        studio: payload.st,
      },
    );

    // If the browser already holds an active Cloud session for this exact user and AMR handoff is enabled,
    // route via /auth/upgrade-handoff for zero-login One-Tap workspace-bound checkout.
    const rawSession = readBrowserSessionToken(parseCookies(c.req.header('cookie')));
    if (rawSession && deps.amrIdentity) {
      const resolved = await resolveBrowserSession(deps.store, rawSession, {
        authMode: deps.config.AUTH_MODE,
        cache: deps.cache,
      }).catch(() => null);
      if (resolved && resolved.auth.userId === payload.uid) {
        const handoffUrl = new URL('/auth/upgrade-handoff', deps.config.APP_PUBLIC_ORIGIN);
        handoffUrl.searchParams.set('targetPath', dest.handoffTargetPath);
        handoffUrl.searchParams.set('requireAuth', '1');
        if (payload.aid) handoffUrl.searchParams.set('expectedAppUserId', payload.aid);
        if (payload.ewid) handoffUrl.searchParams.set('expectedExternalWorkspaceId', payload.ewid);
        return c.redirect(`${handoffUrl.pathname}${handoffUrl.search}`, 302);
      }
    }

    return c.redirect(dest.directUrl, 302);
  });

  // -------------------------------------------------------------------------
  // Connected OAuth Applications ("已连接的应用") Management
  // -------------------------------------------------------------------------

  app.get('/motion-api/connections', authMiddleware, async (c) => {
    const auth = getAuthContext(c);
    const apps = await deps.store.listConnectedApps(auth.userId);
    return c.json({
      connections: apps.map((item) => ({
        clientId: item.clientId,
        clientName: item.clientName,
        redirectHost: item.redirectUris[0] ? formatRedirectHostLabel(item.redirectUris[0]) : 'Unknown',
        redirectUris: item.redirectUris,
        workspaceId: item.workspaceId,
        scopes: item.scopes,
        firstAuthorizedAt: item.firstAuthorizedAt.toISOString(),
        lastUsedAt: item.lastUsedAt ? item.lastUsedAt.toISOString() : null,
        activeTokenCount: item.activeTokenCount,
      })),
    });
  });

  app.delete('/motion-api/connections/:clientId', authMiddleware, async (c) => {
    const auth = getAuthContext(c);
    if (auth.authMethod !== 'session_cookie' && auth.authMethod !== 'dev_bypass') {
      return c.json(
        { code: 'FORBIDDEN', error: 'Connected applications can only be revoked from an interactive browser session.' },
        403,
      );
    }
    const clientId = c.req.param('clientId').trim();
    if (!clientId) {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'Invalid clientId' }, 400);
    }
    const revokedTokens = await deps.store.revokeOAuthClientForUser(auth.userId, clientId);
    return c.json({ ok: true, clientId, revokedTokens }, 200);
  });

  app.route('/', createAmrSessionFallbackRoutes());
  return app;
}
