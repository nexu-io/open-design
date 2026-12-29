import { resolveTrustedClientIp, type WindowedRateLimiter } from '../infra/request-rate-limit.ts';
import { Hono } from 'hono';
import {
  clearCookie,
  oneTapChallengeCookieName,
  oneTapSessionBindingCacheKey,
  parseCookies,
  readBrowserSessionToken,
} from './session.ts';
import type { AuthEnv } from './middleware.ts';
import { sha256Hex, type AuthKeyValueCache } from './store.ts';
import { type AmrOneTapAttribution } from './amr-identity.ts';
import { sanitizeEntryId, sanitizeHookId } from '../cloud-tracking.ts';
import { sanitizeV2EntityId, sanitizeV2ShortText, sanitizeV2Uuid } from '../../tracking/v2/contract.ts';


const ONETAP_CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export function sanitizeOptionalShortString(raw: unknown, maxLength = 256): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLength || ONETAP_CONTROL_CHAR_RE.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}


export function sanitizeTouchAttributionRecord(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of [
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'utm_content',
    'utm_term',
    'landing_path',
    'referrer_host',
    'referrer_kind',
    'utmSource',
    'utmMedium',
    'utmCampaign',
    'utmContent',
    'utmTerm',
    'landingPath',
    'referrerHost',
    'referrerKind',
  ] as const) {
    const val = sanitizeV2ShortText(typeof obj[key] === 'string' ? obj[key] : undefined, 256);
    if (val) out[key] = val;
  }
  for (const key of [
    'ref_share_id',
    'ref_work_id',
    'referral_code',
    'refShareId',
    'refWorkId',
    'referralCode',
  ] as const) {
    const val = sanitizeV2EntityId(typeof obj[key] === 'string' ? obj[key] : undefined);
    if (val) out[key] = val;
  }
  for (const key of ['captured_at', 'capturedAt', 'at'] as const) {
    const rawTs = sanitizeOptionalShortString(obj[key], 64);
    if (rawTs && !Number.isNaN(Date.parse(rawTs))) {
      out[key] = rawTs;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function parseJsonCookieRecord(rawCookieValue: string | undefined): Record<string, unknown> | undefined {
  if (!rawCookieValue) return undefined;
  try {
    const decoded = decodeURIComponent(rawCookieValue);
    const parsed = JSON.parse(decoded) as unknown;
    return sanitizeTouchAttributionRecord(parsed);
  } catch {
    // fail-open: malformed attribution cookies are ignored.
    // Ignore malformed cookies.
  }
  return undefined;
}

/**
 * Allowlists the landing attribution a browser may forward with a One Tap exchange.
 * Legacy unvalidated `odEntry.odDeviceId` / `odEntry.odDeviceIdConsent` fields are stripped;
 * validated v2 UUID `deviceId`, explicit boolean `odDeviceIdConsent`, `hookId`, `entryId`,
 * `refShareId`, `refWorkId`, `firstTouch`, and `lastTouch` are forwarded under the v2 handoff contract.
 */
export function sanitizeOneTapAttribution(raw: unknown): AmrOneTapAttribution | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of ['utmSource', 'utmMedium', 'utmCampaign', 'utmContent', 'utmTerm', 'landingPath'] as const) {
    const val = sanitizeV2ShortText(typeof obj[key] === 'string' ? obj[key] : undefined, 256);
    if (val) out[key] = val;
  }
  const v2DeviceId = sanitizeV2Uuid(typeof obj.deviceId === 'string' ? obj.deviceId : undefined);
  if (v2DeviceId) out.deviceId = v2DeviceId;
  if (typeof obj.odDeviceIdConsent === 'boolean') {
    out.odDeviceIdConsent = obj.odDeviceIdConsent;
  }
  const v2HookId = sanitizeHookId(typeof obj.hookId === 'string' ? obj.hookId : undefined);
  if (v2HookId) out.hookId = v2HookId;
  const v2EntryId = sanitizeEntryId(typeof obj.entryId === 'string' ? obj.entryId : undefined);
  if (v2EntryId) out.entryId = v2EntryId;
  const v2RefShareId = sanitizeV2EntityId(typeof obj.refShareId === 'string' ? obj.refShareId : undefined);
  if (v2RefShareId) out.refShareId = v2RefShareId;
  const v2RefWorkId = sanitizeV2EntityId(typeof obj.refWorkId === 'string' ? obj.refWorkId : undefined);
  if (v2RefWorkId) out.refWorkId = v2RefWorkId;
  const sanitizedFirstTouch = sanitizeTouchAttributionRecord(obj.firstTouch);
  if (sanitizedFirstTouch) {
    out.firstTouch = sanitizedFirstTouch;
  }
  const sanitizedLastTouch = sanitizeTouchAttributionRecord(obj.lastTouch);
  if (sanitizedLastTouch) {
    out.lastTouch = sanitizedLastTouch;
  }
  if (obj.odEntry && typeof obj.odEntry === 'object' && !Array.isArray(obj.odEntry)) {
    const rawEntry = obj.odEntry as Record<string, unknown>;
    if (rawEntry.odDeviceIdConsent === false) {
      out.odDeviceIdConsent = false;
    }
    const sanitizedEntry: Record<string, string> = {};
    const sourceProduct = sanitizeOptionalShortString(rawEntry.sourceProduct, 64);
    const entryId = sanitizeOptionalShortString(rawEntry.entryId, 128);
    const sourceDetail = sanitizeOptionalShortString(rawEntry.sourceDetail, 128);
    const rawEntryOccurredAt = sanitizeOptionalShortString(rawEntry.entryOccurredAt, 64);
    const entryOccurredAt =
      rawEntryOccurredAt && !Number.isNaN(Date.parse(rawEntryOccurredAt))
        ? rawEntryOccurredAt
        : undefined;
    const campaignId = sanitizeOptionalShortString(rawEntry.campaignId, 128);
    const placementId = sanitizeOptionalShortString(rawEntry.placementId, 128);
    const conversionSource = sanitizeOptionalShortString(rawEntry.conversionSource, 128);
    if (sourceProduct) sanitizedEntry.sourceProduct = sourceProduct;
    if (entryId) sanitizedEntry.entryId = entryId;
    if (sourceDetail) sanitizedEntry.sourceDetail = sourceDetail;
    if (entryOccurredAt) sanitizedEntry.entryOccurredAt = entryOccurredAt;
    if (campaignId) sanitizedEntry.campaignId = campaignId;
    if (placementId) sanitizedEntry.placementId = placementId;
    if (conversionSource) sanitizedEntry.conversionSource = conversionSource;
    if (Object.keys(sanitizedEntry).length > 0) {
      out.odEntry = sanitizedEntry;
    }
  }
  return Object.keys(out).length > 0 ? (out as AmrOneTapAttribution) : undefined;
}
interface OneTapRateLimitContext {
  req: { raw: Request };
  header(name: string, value: string): unknown;
  json(body: unknown, status: 429): Response;
}

interface OneTapInvalidBindingContext {
  header(name: string, value: string): unknown;
  json(body: unknown, status: 400): Response;
}

export function oneTapChallengeBindingKey(challengeId: string): string {
  return `om:onetap:challenge:${sha256Hex(challengeId)}`;
}

export function oneTapExplicitChallengeKey(bindingHash: string): string {
  return `om:onetap:explicit:${bindingHash}`;
}

export async function checkOneTapRateLimit(
  limiter: WindowedRateLimiter | undefined,
  request: Request,
  trustProxyHops: number,
  namespace: string,
): Promise<boolean> {
  if (!limiter) return true;
  const ip = resolveTrustedClientIp(request.headers, { trustProxyHops, fallback: 'local' });
  return limiter.allow(`auth:one-tap:${namespace}`, ip, { perKeyLimit: 20, globalLimit: 550, windowMs: 60_000 });
}

export async function oneTapRateLimitResponse(
  c: OneTapRateLimitContext,
  limiter: WindowedRateLimiter | undefined,
  trustProxyHops: number,
  namespace: string,
): Promise<Response | null> {
  const allowed = await checkOneTapRateLimit(
    limiter,
    c.req.raw,
    trustProxyHops,
    namespace,
  );
  return allowed ? null : rateLimited(c);
}

export async function rememberIssuedOneTapBinding(
  cache: AuthKeyValueCache | undefined,
  challengeId: string,
  bindingHash: string,
  ttlSec: number,
): Promise<void> {
  await cache?.set(oneTapChallengeBindingKey(challengeId), bindingHash, ttlSec);
}

export async function rememberExplicitOneTapChallenge(
  cache: AuthKeyValueCache | undefined,
  bindingHash: string,
  ttlSec: number,
): Promise<void> {
  await cache?.set(oneTapExplicitChallengeKey(bindingHash), '1', ttlSec);
}

export async function verifyIssuedOneTapBinding(
  cache: Pick<AuthKeyValueCache, 'get'> | undefined,
  challengeId: string,
  bindingHash: string,
): Promise<boolean> {
  if (!cache) return true;
  const issuedBinding = await cache.get(oneTapChallengeBindingKey(challengeId));
  return issuedBinding === bindingHash;
}

export function invalidIssuedOneTapBindingResponse(
  c: OneTapInvalidBindingContext,
  cookieName: string,
  secureCookie: boolean,
  cookiePath: string,
): Response {
  c.header('Set-Cookie', clearCookie(cookieName, secureCookie, cookiePath));
  return c.json(
    {
      code: 'CHALLENGE_INVALID',
      error: 'Invalid One Tap browser challenge binding cookie',
      message: 'Invalid One Tap browser challenge binding cookie',
    },
    400,
  );
}

export function missingOneTapBindingResponse(
  c: OneTapInvalidBindingContext,
  cookieName: string,
  secureCookie: boolean,
): Response {
  c.header('Set-Cookie', clearCookie(cookieName, secureCookie, '/auth'));
  return c.json(
    {
      code: 'CHALLENGE_INVALID',
      error: 'Missing One Tap browser challenge binding cookie',
      message: 'Missing One Tap browser challenge binding cookie',
    },
    400,
  );
}

export function createOneTapRateLimiter(
  limiter: WindowedRateLimiter | undefined,
  trustProxyHops: number,
): (c: OneTapRateLimitContext, namespace: string) => Promise<Response | null> {
  return (c, namespace) => oneTapRateLimitResponse(c, limiter, trustProxyHops, namespace);
}

interface OneTapLifecycleOptions {
  app: Hono<AuthEnv>;
  cache: Pick<AuthKeyValueCache, 'get' | 'del' | 'getdel'> | undefined;
  onConfirmed: (tokenHash: string) => Promise<void>;
  authRateLimiter: WindowedRateLimiter | undefined;
  trustProxyHops: number;
  expectedOrigin: string;
  secureCookie: boolean;
  sanitizeChallengeId: (raw: unknown) => string | undefined;
  revokeOneTapBinding: (bindingHash: string) => Promise<void>;
  isOneTapBindingRevoked: (bindingHash: string) => Promise<boolean>;
}

export function mountOneTapLifecycleRoutes(options: OneTapLifecycleOptions): void {
  const {
    app,
    cache,
    authRateLimiter,
    trustProxyHops,
    expectedOrigin,
    secureCookie,
    sanitizeChallengeId,
    revokeOneTapBinding,
    isOneTapBindingRevoked,
  } = options;

  app.post('/auth/one-tap/cancel', async (c) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.header('origin') !== expectedOrigin) return c.json({ code: 'ORIGIN_NOT_ALLOWED' }, 403);
    const challengeId = sanitizeChallengeId(c.req.header('x-one-tap-challenge'));
    if (!challengeId || !cache) return c.body(null, 204);
    const cookieName = oneTapChallengeCookieName(challengeId);
    const value = parseCookies(c.req.header('cookie'))[cookieName];
    if (value && await cache.get(oneTapExplicitChallengeKey(sha256Hex(value)))) {
      await revokeOneTapBinding(sha256Hex(value));
      await cache.del(oneTapExplicitChallengeKey(sha256Hex(value)));
      c.header('Set-Cookie', clearCookie(cookieName, secureCookie, '/auth'));
    }
    return c.body(null, 204);
  });

  app.post('/auth/one-tap/finish', async (c) => {
    c.header('Cache-Control', 'no-store');
    const rateLimit = await oneTapRateLimitResponse(c, authRateLimiter, trustProxyHops, 'finish');
    if (rateLimit) return rateLimit;
    if (c.req.header('origin') !== expectedOrigin) return c.json({ code: 'ORIGIN_NOT_ALLOWED' }, 403);
    const challengeId = sanitizeChallengeId(c.req.header('x-one-tap-challenge'));
    const cookies = parseCookies(c.req.header('cookie'));
    const token = readBrowserSessionToken(cookies);
    if (!challengeId || !token || !cache) return c.body(null, 204);
    const cookieName = oneTapChallengeCookieName(challengeId);
    const value = cookies[cookieName];
    if (value) {
      const hash = sha256Hex(value);
      const binding = await cache.get(oneTapSessionBindingCacheKey(sha256Hex(token)));
      if (binding && JSON.parse(binding).bindingHash === hash && !await isOneTapBindingRevoked(hash)) {
        // Only the request consuming the pending confirmation can grant sync quota.
        const key = oneTapExplicitChallengeKey(hash);
        if (await cache.getdel?.(key)) await options.onConfirmed(sha256Hex(token));
        else await cache.del(key);
        c.header('Set-Cookie', clearCookie(cookieName, secureCookie, '/auth'));
      }
    }
    return c.body(null, 204);
  });
}

export function rateLimited(c: {
  header(name: string, value: string): unknown;
  json(body: unknown, status: 429): Response;
}): Response {
  c.header('Retry-After', '60');
  return c.json(
    {
      code: 'RATE_LIMITED',
      error: 'Too many One Tap requests',
      message: 'Too many One Tap requests',
    },
    429,
  );
}
