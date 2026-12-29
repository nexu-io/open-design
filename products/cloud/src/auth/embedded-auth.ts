import { isIP } from 'node:net';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { hasIsolatedStudioContentOrigins, isProductionCloudConfig, type AppConfig } from '../infra/config.ts';
import { normalizeStrictHttpsCspOrigin } from '../infra/studio-csp.ts';
import { resolveTrustedClientIp, WindowedRateLimiter } from '../infra/request-rate-limit.ts';
import { isSyntheticTraffic, recordAuthLoginAttempt } from '../observability/metrics.ts';
import type { AmrIdentityClient } from './amr-identity.ts';
import type { AmrPilotAuthClient } from './amr-pilot-auth.ts';
import type { AuthEnv } from './middleware.ts';
import { randomBase64Url, sha256Hex, type AuthKeyValueCache, type AuthStore } from './store.ts';
import {
  amrPilotSessionCacheKey, clearCookie, createBrowserSession, DEFAULT_SESSION_TTL_SEC,
  oneTapRevokedBindingCacheKey, oneTapSessionBindingCacheKey, oneTapSessionProofCacheKey, parseCookies, readBrowserSessionToken,
  revokeBrowserSession, serializeCookie, SESSION_COOKIE_NAME,
} from './session.ts';

export const EMBEDDED_AUTH_COOKIE = 'om_embedded_attempt';
const COOKIE = EMBEDDED_AUTH_COOKIE;
const TTL_SEC = 600;
const cacheKey = (bindingHash: string) => `auth:embedded-attempt:${bindingHash}`;
const ownershipKey = (bindingHash: string) => `auth:embedded-owner:${bindingHash}`;
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'Strict', path: '/auth', maxAgeSec: TTL_SEC } as const;

export function embeddedAuthConfigured(config: AppConfig): boolean {
  return config.AUTH_MODE === 'oidc' && config.AMR_EMBEDDED_AUTH_ENABLED === true &&
    config.STUDIO_CSP_ENFORCE === true && hasIsolatedStudioContentOrigins(config) &&
    Boolean(normalizeStrictHttpsCspOrigin(config.AMR_EMBEDDED_AUTH_ORIGIN) &&
      config.AMR_EMBEDDED_AUTH_CLIENT_ID && config.AMR_EMBEDDED_AUTH_CLIENT_SECRET &&
      config.OPENGAME_INTERNAL_API_TOKEN &&
      (config.OPENDESIGN_INTERNAL_API_TOKEN || config.OPENDESIGN_S2S_API_KEY)) &&
    config.TRUST_PROXY_HOPS > 0;
}

export async function revokeEmbeddedAttempt(cache: AuthKeyValueCache | undefined, cookies: Record<string, string>): Promise<void> {
  const binding = cookies[COOKIE];
  if (!cache || !binding || !/^[A-Za-z0-9_-]{43}$/.test(binding)) return;
  const hash = sha256Hex(binding);
  if (!await cache.get(ownershipKey(hash))) return;
  // Retain this marker for any session issued concurrently, even beyond the attempt TTL.
  await cache.set(oneTapRevokedBindingCacheKey(hash), '1', DEFAULT_SESSION_TTL_SEC);
  await cache.del(cacheKey(hash));
  await cache.del(ownershipKey(hash));
}

const email = z.email().max(254);
const locale = z.string().max(32).optional();
const turnstileToken = z.string().min(1).max(2048).optional();
const password = z.string().min(1).max(128);
const schemas = {
  start: z.strictObject({ email, locale, turnstileToken }),
  resend: z.strictObject({ locale, turnstileToken }),
  verify: z.strictObject({ otp: z.string().regex(/^\d{6}$/) }),
  status: z.strictObject({}),
  password: z.strictObject({ password, turnstileToken }),
  complete: z.strictObject({ password: password.min(8), name: z.string().trim().min(1).max(128).optional() }),
};
type Action = keyof typeof schemas;

const providersSchema = z.object({
  providers: z.array(z.enum(['email', 'google', 'github', 'apple'])),
  turnstile: z.object({ enabled: z.boolean(), siteKey: z.string().trim().optional() }),
  googleOneTapClientId: z.string().nullable().optional(),
});
const flowSchema = z.object({
  kind: z.enum(['register', 'set_password']),
  stage: z.enum(['verify', 'profile']),
  email,
  needsName: z.boolean(),
  flowId: z.string().min(1).max(512).optional(),
});
const startSchema = z.union([z.object({ kind: z.literal('password') }), flowSchema]);
// AMR may sign a session proof for embedded email results, shaped like the One Tap exchange
// (`sessionProof` plus ISO-8601 `sessionProofExpiresAt`). Results without one still sign in; billing
// then recovers the proof through the upgrade handoff. A malformed proof never fails the sign-in.
const resultSchema = z.object({
  ok: z.literal(true),
  authUserId: z.string().min(1).max(128),
  appUserId: z.string().min(1).max(128),
  email, name: z.string().max(512), image: z.string().nullable(), isNewUser: z.boolean(),
  sessionProof: z.unknown().optional(),
  sessionProofExpiresAt: z.unknown().optional(),
});
const MAX_SESSION_PROOF_LENGTH = 4096;
function readSessionProof(result: { sessionProof?: unknown; sessionProofExpiresAt?: unknown }) {
  const proof = typeof result.sessionProof === 'string' ? result.sessionProof.trim() : '';
  if (!proof || proof.length > MAX_SESSION_PROOF_LENGTH) return null;
  const expiresAt = typeof result.sessionProofExpiresAt === 'string' && result.sessionProofExpiresAt.trim()
    ? result.sessionProofExpiresAt.trim()
    : undefined;
  return { proof, expiresAt };
}

const knownErrors = new Set([
  'INVALID_REQUEST', 'EMAIL_FLOW_EXPIRED', 'EMAIL_FLOW_INVALID', 'INVALID_OTP', 'TOO_MANY_ATTEMPTS',
  'EMAIL_VERIFICATION_REQUIRED', 'ACCOUNT_CHANGED', 'NAME_REQUIRED', 'PASSWORD_REQUIRED', 'PASSWORD_ALREADY_SET',
  'REGISTRATION_REQUIRED', 'INVALID_EMAIL_OR_PASSWORD', 'EMAIL_DOMAIN_BLOCKED', 'ACCOUNT_BANNED', 'ACCOUNT_FROZEN',
  'TURNSTILE_REQUIRED', 'TURNSTILE_FAILED', 'TURNSTILE_UNAVAILABLE', 'OTP_RATE_LIMITED', 'EMAIL_DELIVERY_REJECTED',
  'EMAIL_DELIVERY_UNAVAILABLE', 'RATE_LIMITED', 'AUTH_UNAVAILABLE',
]);
class EmbeddedAuthError extends Error {
  readonly code: string;
  readonly status: 400 | 401 | 403 | 409 | 429 | 503;
  readonly retryAfterSeconds?: number;
  constructor(code: string, status: EmbeddedAuthError['status'], retryAfterSeconds?: number) {
    super(code);
    this.code = code; this.status = status; this.retryAfterSeconds = retryAfterSeconds;
  }
}
const unavailable = () => new EmbeddedAuthError('AUTH_UNAVAILABLE', 503);
const expired = () => new EmbeddedAuthError('EMAIL_FLOW_EXPIRED', 409);

type Common = { expectedOrigin: string; attemptId: string; browserBindingHash: string; remoteIp: string };
type UpstreamAction = 'providers' | 'start' | 'verify' | 'status' | 'complete' | 'password';

/** Fixed, authenticated AMR protocol client; no arbitrary proxying or cookie forwarding. */
export class AmrEmbeddedAuthClient {
  private readonly config: Pick<AppConfig, 'AMR_EMBEDDED_AUTH_ORIGIN' | 'AMR_EMBEDDED_AUTH_CLIENT_ID' | 'AMR_EMBEDDED_AUTH_CLIENT_SECRET'>;
  private readonly fetcher: typeof fetch;
  constructor(config: AmrEmbeddedAuthClient['config'], fetcher: typeof fetch = fetch) { this.config = config; this.fetcher = fetcher; }

  async request<T>(action: UpstreamAction, common: Common, fields: object, schema: z.ZodType<T>): Promise<T> {
    let response: Response;
    try {
      response = await this.fetcher(new URL(`/api/internal/auth/embedded/v1/${action}`, this.config.AMR_EMBEDDED_AUTH_ORIGIN), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-embedded-client-id': this.config.AMR_EMBEDDED_AUTH_CLIENT_ID!,
          'x-embedded-client-secret': this.config.AMR_EMBEDDED_AUTH_CLIENT_SECRET!,
        },
        body: JSON.stringify({ ...common, ...fields }),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch { throw unavailable(); }
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const parsed = z.object({ code: z.string(), retryAfterSeconds: z.number().int().positive().max(86400).optional() }).safeParse(body);
      const status = [400, 401, 403, 409, 429, 503].includes(response.status) ? response.status as EmbeddedAuthError['status'] : 503;
      const code = parsed.success && knownErrors.has(parsed.data.code) ? parsed.data.code : status === 429 ? 'RATE_LIMITED' : 'AUTH_UNAVAILABLE';
      throw new EmbeddedAuthError(code, status, parsed.success ? parsed.data.retryAfterSeconds : undefined);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw unavailable();
    return parsed.data;
  }
}

type Attempt = {
  attemptId: string;
  expiresAt: number;
  epoch: number;
  stage: 'email' | 'password' | 'verify' | 'profile';
  email?: string;
  flowId?: string;
  kind?: 'register' | 'set_password';
  needsName?: boolean;
};

export function createEmbeddedAuthRoutes(options: {
  config: AppConfig;
  cache: AuthKeyValueCache;
  store: AuthStore;
  identity: Pick<AmrIdentityClient, 'resolveAndProjectLogin'>;
  pilot: Pick<AmrPilotAuthClient, 'resolveIdentity'>;
  client?: AmrEmbeddedAuthClient;
  limiter?: WindowedRateLimiter;
  cancelSilent: (cookies: Record<string, string>) => Promise<void>;
  rotateIntent: (headers: Headers, cookies: Record<string, string>) => void;
  nextEpoch: () => number;
  loggedOut: (userId: string, epoch: number) => Promise<boolean>;
  /** Stores an AMR session proof for the new session with the same expiry rules as One Tap. */
  saveSessionProof?: (tokenHash: string, proof: string, expiresAt: string | undefined) => Promise<void>;
}) {
  const app = new Hono<AuthEnv>();
  const { config, cache, store, identity, pilot } = options;
  const client = options.client ?? new AmrEmbeddedAuthClient(config);
  const limiter = options.limiter ?? new WindowedRateLimiter();
  const expectedOrigin = new URL(config.APP_PUBLIC_ORIGIN).origin;
  // Guests have no account summary. Use the configured public console base, never the internal API origin.
  const consoleBase = new URL(config.OPENDESIGN_CONSOLE_URL);
  const forgotPasswordUrl = consoleBase.protocol === 'https:'
    ? consoleBase.origin + consoleBase.pathname.replace(/\/+$/, '') + '/forgot-password'
    : undefined;
  const isRevoked = async (hash: string) => Boolean(await cache.get(oneTapRevokedBindingCacheKey(hash)));
  const isTrustedSynthetic = (c: { req: { url: string; raw: Request }; env?: unknown }): boolean => isSyntheticTraffic({
    url: c.req.url, headers: c.req.raw.headers,
    remoteAddress: (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress,
    authToken: config.SYNTHETIC_PROBE_TOKEN, allowUntrustedMarkers: !isProductionCloudConfig(config),
  });
  const save = async (hash: string, state: Attempt) => {
    if (await isRevoked(hash)) throw expired();
    const remaining = Math.ceil((state.expiresAt - Date.now()) / 1000);
    if (remaining <= 0) throw expired();
    await cache.set(cacheKey(hash), JSON.stringify(state), remaining);
  };
  app.use('*', async (c, next) => {
    if (c.req.method !== 'POST') return next();
    const synthetic = isTrustedSynthetic(c);
    try { await next(); } catch (error) {
      const safe = error instanceof EmbeddedAuthError ? error : unavailable();
      recordAuthLoginAttempt({ flow: 'embedded', outcome: 'error', failureCode: safe.code, httpStatus: safe.status, synthetic });
      throw error;
    }
    if (c.res.status >= 200 && c.res.status < 300) return;
    let code: string | undefined;
    try { const body = (await c.res.clone().json()) as { code?: unknown }; if (typeof body?.code === 'string') code = body.code; } catch { /* fail-open: non-JSON errors fall back to status. */ }
    recordAuthLoginAttempt({ flow: 'embedded', outcome: 'error', failureCode: code, httpStatus: c.res.status, synthetic });
  });
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.header('origin') !== expectedOrigin ||
        (c.req.header('sec-fetch-site') && c.req.header('sec-fetch-site') !== 'same-origin') ||
        c.req.header('authorization')) return c.json({ code: 'ORIGIN_NOT_ALLOWED' }, 403);
    await next();
  });
  app.use('*', bodyLimit({ maxSize: 16 * 1024 }));
  app.onError((error, c) => {
    const safe = error instanceof EmbeddedAuthError ? error : unavailable();
    if (safe.retryAfterSeconds) c.header('Retry-After', String(safe.retryAfterSeconds));
    return c.json({ code: safe.code, retryAfterSeconds: safe.retryAfterSeconds }, safe.status);
  });
  const getIp = (headers: Headers) => {
    const ip = resolveTrustedClientIp(headers, { trustProxyHops: config.TRUST_PROXY_HOPS, fallback: '' });
    if (!isIP(ip)) throw unavailable();
    return ip;
  };
  const admit = async (headers: Headers): Promise<string> => {
    const ip = getIp(headers);
    if (!await limiter.allow('embedded-auth', ip, { perKeyLimit: 20, globalLimit: 550 })) throw new EmbeddedAuthError('RATE_LIMITED', 429, 60);
    return ip;
  };
  app.post('/begin', async (c) => {
    const remoteIp = await admit(c.req.raw.headers);
    const cookies = parseCookies(c.req.header('cookie'));
    await revokeEmbeddedAttempt(cache, cookies);
    await options.cancelSilent(cookies);
    const binding = randomBase64Url(32);
    const hash = sha256Hex(binding);
    const state: Attempt = {
      attemptId: randomBase64Url(24), expiresAt: Date.now() + TTL_SEC * 1000, epoch: options.nextEpoch(), stage: 'email',
    };
    const providers = await client.request('providers', {
      expectedOrigin, attemptId: state.attemptId, browserBindingHash: hash, remoteIp,
    }, {}, providersSchema);
    // The registered AMR service remains the only challenge verifier. Do not
    // create a native attempt if a required widget cannot be rendered.
    const embeddedEmailEnabled = providers.providers.includes('email') &&
      (!providers.turnstile.enabled || Boolean(providers.turnstile.siteKey?.trim()));
    if (embeddedEmailEnabled) {
      await save(hash, state);
      await cache.set(ownershipKey(hash), state.attemptId, TTL_SEC);
      c.header('Set-Cookie', serializeCookie(COOKIE, binding, cookieOptions));
    }
    return c.json({ ...providers, attemptId: state.attemptId, embeddedEmailEnabled, forgotPasswordUrl });
  });
  app.post('/cancel', async (c) => {
    const cookies = parseCookies(c.req.header('cookie'));
    const binding = cookies[COOKIE];
    if (binding && c.req.header('x-embedded-attempt') && await cache.get(ownershipKey(sha256Hex(binding))) === c.req.header('x-embedded-attempt')) {
      await revokeEmbeddedAttempt(cache, cookies);
      c.header('Set-Cookie', clearCookie(COOKIE, true, '/auth'));
    }
    return c.body(null, 204);
  });
  app.post('/finish', async (c) => {
    const cookies = parseCookies(c.req.header('cookie'));
    const binding = cookies[COOKIE];
    const token = readBrowserSessionToken(cookies);
    if (binding && token) {
      const hash = sha256Hex(binding);
      const owner = await cache.get(ownershipKey(hash));
      const sessionBinding = await cache.get(oneTapSessionBindingCacheKey(sha256Hex(token)));
      if (owner && owner === c.req.header('x-embedded-attempt') && sessionBinding &&
          JSON.parse(sessionBinding).bindingHash === hash && !await isRevoked(hash)) {
        await cache.del(ownershipKey(hash));
        c.header('Set-Cookie', clearCookie(COOKIE, true, '/auth'));
      }
    }
    return c.body(null, 204);
  });
  app.post('/:action', async (c) => {
    const action = c.req.param('action') as Action;
    if (!Object.hasOwn(schemas, action)) return c.json({ code: 'INVALID_REQUEST' }, 400);
    if (!c.req.header('content-type')?.startsWith('application/json')) return c.json({ code: 'INVALID_REQUEST' }, 400);
    const validation = schemas[action].safeParse(await c.req.json().catch(() => null));
    if (!validation.success) return c.json({ code: 'INVALID_REQUEST' }, 400);
    const fields = validation.data as Record<string, unknown>;
    const cookies = parseCookies(c.req.header('cookie'));
    const binding = cookies[COOKIE];
    if (!binding || !cache.getdel) throw expired();
    const hash = sha256Hex(binding);
    if (await isRevoked(hash) || !c.req.header('x-embedded-attempt') ||
        await cache.get(ownershipKey(hash)) !== c.req.header('x-embedded-attempt')) throw expired();
    const remoteIp = await admit(c.req.raw.headers);
    // Atomically consume the state while an action is outstanding. A parallel request cannot
    // replay a completion; cancellation uses a separate durable marker rather than rewriting it.
    const serialized = await cache.getdel(cacheKey(hash));
    if (!serialized) throw expired();
    const state = JSON.parse(serialized) as Attempt;
    if (state.expiresAt <= Date.now()) throw expired();
    const common = { expectedOrigin, attemptId: state.attemptId, browserBindingHash: hash, remoteIp };
    try {
      if (action === 'start' || action === 'resend') {
        await options.cancelSilent(cookies);
        if (action === 'resend' && (state.stage !== 'verify' || !state.flowId)) throw expired();
        const result = await client.request('start', common, action === 'resend'
          ? { ...fields, email: state.email, flowId: state.flowId }
          : fields, startSchema);
        if (result.kind === 'password') {
          await save(hash, { ...state, stage: 'password', email: (fields.email ?? state.email) as string, flowId: undefined });
          return c.json({ kind: 'password' });
        }
        if (!result.flowId || result.stage !== 'verify') throw unavailable();
        await save(hash, { ...state, ...result });
        const { flowId: _flowId, ...publicResult } = result;
        return c.json(publicResult);
      }
      if (action === 'verify' || action === 'status') {
        if (!state.flowId || (action === 'verify' && state.stage !== 'verify')) throw expired();
        const result = await client.request(action, common, { ...fields, flowId: state.flowId }, flowSchema);
        if (result.email !== state.email || result.kind !== state.kind) throw unavailable();
        await save(hash, { ...state, stage: result.stage, needsName: result.needsName });
        const { flowId: _flowId, ...publicResult } = result;
        return c.json(publicResult);
      }
      if (action === 'password' && (state.stage !== 'password' || !state.email)) throw expired();
      if (action === 'complete' && (state.stage !== 'profile' || !state.flowId)) throw expired();
      const result = await client.request(action, common, {
        ...fields, ...(action === 'password' ? { email: state.email } : { flowId: state.flowId }),
      }, resultSchema);
      const resolved = await identity.resolveAndProjectLogin(store, {
        authUserId: result.authUserId, email: result.email, displayName: result.name, avatarUrl: result.image,
      });
      if (resolved.identity.authUserId !== result.authUserId || resolved.identity.appUserId !== result.appUserId) throw unavailable();
      const { membership } = resolved;
      const pilotIdentity = await pilot.resolveIdentity(result.authUserId);
      const canceled = async () => await isRevoked(hash) || await options.loggedOut(membership.user.id, state.epoch);
      if (await canceled()) throw expired();
      await options.cancelSilent(cookies);
      const session = await createBrowserSession(store, { userId: membership.user.id, workspaceId: membership.workspace.id, ttlSec: DEFAULT_SESSION_TTL_SEC });
      try {
        await cache.set(amrPilotSessionCacheKey(session.tokenHash), JSON.stringify(pilotIdentity), DEFAULT_SESSION_TTL_SEC);
        await cache.set(oneTapSessionBindingCacheKey(session.tokenHash), JSON.stringify({ bindingHash: hash, userId: membership.user.id, startedEpoch: state.epoch }), DEFAULT_SESSION_TTL_SEC);
        await cache.set(ownershipKey(hash), state.attemptId, TTL_SEC);
        const sessionProof = readSessionProof(result);
        if (sessionProof && options.saveSessionProof) {
          // fail-open: the proof is optional; billing recovers a missing one, so it must not fail sign-in.
          await options.saveSessionProof(session.tokenHash, sessionProof.proof, sessionProof.expiresAt).catch(() => {});
        }
        if (await canceled()) throw expired();
        const old = readBrowserSessionToken(cookies);
        if (old) await revokeBrowserSession(store, { rawToken: old }, cache);
        if (await canceled()) throw expired();
      } catch (error) {
        await revokeBrowserSession(store, { rawToken: session.token }, cache);
        // fail-open: the revoked session can no longer present this proof.
        await cache.del(oneTapSessionProofCacheKey(session.tokenHash)).catch(() => {});
        throw error;
      }
      const headers = new Headers({ 'Cache-Control': 'no-store', 'Content-Type': 'application/json' });
      options.rotateIntent(headers, cookies);
      headers.append('Set-Cookie', serializeCookie(SESSION_COOKIE_NAME, session.token, {
        httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAgeSec: DEFAULT_SESSION_TTL_SEC,
      }));
      // Keep the attempt cookie through account confirmation so closing a modal during
      // the response/confirmation race can still revoke its newly issued session.
      headers.append('Set-Cookie', serializeCookie(COOKIE, binding, cookieOptions));
      recordAuthLoginAttempt({ flow: 'embedded', outcome: 'ok', synthetic: isTrustedSynthetic(c) });
      return new Response(JSON.stringify({ authenticated: true }), { headers });
    } catch (error) {
      // A definitive AMR credential/challenge error may be corrected; an ambiguous completion
      // must not be replayed. Never persist submitted credential fields.
      if (error instanceof EmbeddedAuthError && error.status < 500 && !['EMAIL_FLOW_EXPIRED', 'EMAIL_FLOW_INVALID', 'ACCOUNT_CHANGED', 'PASSWORD_ALREADY_SET', 'ACCOUNT_BANNED', 'ACCOUNT_FROZEN', 'REGISTRATION_REQUIRED'].includes(error.code)) {
        await save(hash, state);
      }
      throw error;
    }
  });
  return app;
}
