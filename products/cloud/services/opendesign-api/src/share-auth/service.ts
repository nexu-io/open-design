import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { createRemoteJWKSet, decodeProtectedHeader, errors, jwtVerify } from 'jose';
import type { Queryable } from '../db/types.js';

export const SHARE_SESSION_COOKIE_HTTPS = '__Host-od_design_share_session';
export const SHARE_TRANSACTION_COOKIE_HTTPS = '__Host-od_design_share_tx';
export const SHARE_SESSION_COOKIE_HTTP = 'od_design_share_session';
export const SHARE_TRANSACTION_COOKIE_HTTP = 'od_design_share_tx';

export const SHARE_AUTH_TRANSACTION_TTL_MS = 10 * 60 * 1000;
export const SHARE_AUTH_MAX_OPEN_TRANSACTIONS = 10_000;
export const SHARE_SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
export const SHARE_SESSION_IDLE_MS = 30 * 60 * 1000;
export const SHARE_AUTH_REQUESTS_PER_IP_PER_MINUTE = 30;
const MAX_RETURN_TO_LENGTH = 2048;

const ASYMMETRIC_ALGS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA'];

export type ShareAuthFailure =
  | 'transaction_invalid'
  | 'access_denied'
  | 'exchange_failed'
  | 'identity_rejected'
  | 'account_unavailable';

export interface ShareAppViewer {
  appUserId: string;
  authUserId: string;
  name: string | null;
  image: string | null;
  expiresAt: Date;
}

export interface ShareAuthOidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
  scopes: string;
}

export interface ShareAuthDevUser {
  appUserId: string;
  authUserId: string;
  name: string;
  image?: string | null;
}

export interface ShareAuthConfig {
  shellOrigin: string;
  authorKeySecret: string;
  /** Number of trusted reverse proxies between the browser and opendesign-api on SHARE_PUBLIC_ORIGIN. */
  trustProxyHops?: number;
  oidc?: ShareAuthOidcConfig;
  /** Strictly non-production local testing sign-in bypass. */
  devLoginUser?: ShareAuthDevUser;
}

export type ShareAuthStartResult =
  | { ok: true; authorizationUrl: string; transactionHandle: string }
  | { ok: false; status: 400 | 503; error: string };

export type ShareAuthCallbackResult =
  | { ok: true; location: string; sessionToken: string; sessionMaxAgeSeconds: number }
  | { ok: false; location: string; reason: ShareAuthFailure };

export interface ShareAuthService {
  readonly config: ShareAuthConfig;
  readonly secureCookies: boolean;
  readonly sessionCookieName: string;
  readonly transactionCookieName: string;
  readonly transactionMaxAgeSeconds: number;
  throttle(headers: IncomingHttpHeaders, remoteAddress?: string): number;
  authorKeyForAppUser(appUserId: string): string;
  start(returnTo: string | undefined): Promise<ShareAuthStartResult>;
  callback(input: { requestUrl: string; transactionHandle: string | undefined }): Promise<ShareAuthCallbackResult>;
  devCallback?(input: {
    state: string | undefined;
    transactionHandle: string | undefined;
    overrideUser?: Partial<ShareAuthDevUser>;
  }): Promise<ShareAuthCallbackResult>;
  resolveShareSession(headers: IncomingHttpHeaders): Promise<ShareAppViewer | null>;
  resolveSessionToken(token: string | undefined): Promise<ShareAppViewer | null>;
  logout(token: string | undefined): Promise<void>;
}

export function digestToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

export function readCookie(header: string | string[] | undefined, name: string): string | undefined {
  const raw = Array.isArray(header) ? header.join('; ') : header;
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() === name) {
      const value = part.slice(separator + 1).trim();
      return value === '' ? undefined : value;
    }
  }
  return undefined;
}

export function normalizeShareReturnTo(value: string | undefined, shellOrigin: string): string | null {
  if (value === undefined || value === '') return '/s/';
  if (
    value.length > MAX_RETURN_TO_LENGTH ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(value, shellOrigin);
  } catch {
    return null;
  }
  if (url.origin !== shellOrigin || !url.pathname.startsWith('/s/')) {
    return null;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export function authorKeyForAppUser(appUserId: string, secret: string): string {
  if (!secret.trim()) throw new Error('SHARE_AUTHOR_KEY_SECRET is required');
  return createHmac('sha256', secret).update(`share-comment-author\0${appUserId}`).digest('hex');
}

class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  constructor(private readonly limit: number, private readonly windowMs: number) {}

  retryAfterSeconds(key: string, nowMs: number): number {
    const cutoff = nowMs - this.windowMs;
    const hits = (this.buckets.get(key) ?? []).filter(ts => ts > cutoff);
    if (hits.length >= this.limit) {
      this.buckets.set(key, hits);
      return Math.max(1, Math.ceil((hits[0]! + this.windowMs - nowMs) / 1000));
    }
    hits.push(nowMs);
    this.buckets.set(key, hits);
    if (this.buckets.size > 10_000) {
      for (const [bucketKey, timestamps] of this.buckets) {
        if (!timestamps.some(ts => ts > cutoff)) this.buckets.delete(bucketKey);
      }
    }
    return 0;
  }
}

function normalizeRemoteAddress(remoteAddress?: string): string {
  const trimmed = (remoteAddress || '').trim();
  if (!trimmed) return 'unknown';
  return (trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed).slice(0, 128);
}

export function parseTrustProxyHops(raw: string | undefined, envName: string): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`${envName} must be an integer between 0 and 10`);
  }
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(value) || value < 0 || value > 10) {
    throw new Error(`${envName} must be an integer between 0 and 10`);
  }
  return value;
}

/**
 * Resolves the real client IP by stripping `trustedProxyHops` trusted proxies
 * from the right of `[...X-Forwarded-For, socket.remoteAddress]`.
 * Prevents forged leftmost `X-Forwarded-For` prefixes from spoofing rate limits.
 */
export function extractClientIp(
  headers: IncomingHttpHeaders,
  remoteAddress?: string,
  trustedProxyHops = 0,
): string {
  const remoteIp = normalizeRemoteAddress(remoteAddress);
  const hops = Number.isInteger(trustedProxyHops) && trustedProxyHops > 0 ? trustedProxyHops : 0;
  if (hops === 0) return remoteIp;
  const xff = headers['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff.join(',') : (xff ?? '');
  const entries = raw
    .split(',')
    .map(part => part.trim())
    .filter(Boolean);
  if (entries.length === 0) return remoteIp;
  const chain = [...entries, remoteIp];
  const clientIndex = Math.max(0, chain.length - 1 - hops);
  return (chain[clientIndex] || remoteIp).slice(0, 128);
}

function appendAuthError(returnTo: string, reason: ShareAuthFailure, shellOrigin: string): string {
  const url = new URL(returnTo, shellOrigin);
  url.searchParams.set('shareAuthError', reason);
  return `${url.pathname}${url.search}${url.hash}`;
}

function safeDisplayName(payload: Record<string, unknown>): string | null {
  for (const key of ['name', 'preferred_username', 'nickname', 'email']) {
    const val = payload[key];
    if (typeof val === 'string' && val.trim()) return val.trim().slice(0, 120);
  }
  return null;
}

function safeAvatarUrl(payload: Record<string, unknown>): string | null {
  const val = payload.picture;
  if (typeof val !== 'string' || !val.trim() || val.length > 1024) return null;
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

export function resolveShareAuthConfigFromEnv(
  env: NodeJS.ProcessEnv,
  shellOrigin: string,
): ShareAuthConfig {
  const issuer = (env.SHARE_OIDC_ISSUER || env.OIDC_ISSUER || '').trim().replace(/\/$/, '');
  const clientId = (env.SHARE_OIDC_CLIENT_ID || env.OIDC_CLIENT_ID || '').trim();
  const clientSecret = (env.SHARE_OIDC_CLIENT_SECRET || env.OIDC_CLIENT_SECRET || '').trim();
  const callbackUrl = (env.SHARE_OIDC_CALLBACK_URL || `${shellOrigin}/api/design/share-auth/callback`).trim();
  const scopes = (env.SHARE_OIDC_SCOPES || env.OIDC_SCOPES || 'openid profile email').trim();

  const oidc: ShareAuthOidcConfig | undefined =
    issuer && clientId && clientSecret
      ? { issuer, clientId, clientSecret, callbackUrl, scopes }
      : undefined;

  const isProd = env.NODE_ENV === 'production';
  const devLoginEnabled = !isProd && env.SHARE_AUTH_DEV_LOGIN === 'true';
  const devLoginUser: ShareAuthDevUser | undefined = devLoginEnabled
    ? {
        appUserId: (env.SHARE_AUTH_DEV_USER_ID || 'share-dev-user').trim(),
        authUserId: (env.SHARE_AUTH_DEV_AUTH_ID || env.SHARE_AUTH_DEV_USER_ID || 'share-dev-user').trim(),
        name: (env.SHARE_AUTH_DEV_USER_NAME || 'Share Reviewer').trim(),
        image: env.SHARE_AUTH_DEV_USER_IMAGE?.trim() || null,
      }
    : undefined;

  const secretCandidate = (
    env.SHARE_AUTHOR_KEY_SECRET ||
    env.SESSION_SECRET ||
    (!isProd ? 'opendesign-dev-share-author-key-secret' : '')
  ).trim();

  if (!secretCandidate) {
    throw new Error('SHARE_AUTHOR_KEY_SECRET (or SESSION_SECRET) is required when SHARE_PUBLIC_ORIGIN is configured');
  }

  const trustProxyHops =
    parseTrustProxyHops(env.SHARE_TRUST_PROXY_HOPS, 'SHARE_TRUST_PROXY_HOPS') ??
    parseTrustProxyHops(env.TRUST_PROXY_HOPS, 'TRUST_PROXY_HOPS') ??
    0;

  return {
    shellOrigin,
    authorKeySecret: secretCandidate,
    trustProxyHops,
    ...(oidc && { oidc }),
    ...(devLoginUser && { devLoginUser }),
  };
}

export function createShareAuthService(deps: {
  config: ShareAuthConfig;
  db: Queryable;
  fetcher?: typeof fetch;
  now?: () => Date;
}): ShareAuthService {
  const { config, db } = deps;
  const fetcher = deps.fetcher ?? fetch;
  const now = deps.now ?? (() => new Date());
  const secureCookies = config.shellOrigin.startsWith('https://');
  const sessionCookieName = secureCookies ? SHARE_SESSION_COOKIE_HTTPS : SHARE_SESSION_COOKIE_HTTP;
  const transactionCookieName = secureCookies ? SHARE_TRANSACTION_COOKIE_HTTPS : SHARE_TRANSACTION_COOKIE_HTTP;
  const limiter = new SlidingWindowRateLimiter(SHARE_AUTH_REQUESTS_PER_IP_PER_MINUTE, 60_000);

  let cachedDiscovery: {
    authorize: URL;
    token: URL;
    algorithms: string[];
    keys: ReturnType<typeof createRemoteJWKSet> | null;
    expiresAt: number;
  } | undefined;

  async function discoverOidc(oidcConfig: ShareAuthOidcConfig) {
    if (cachedDiscovery && cachedDiscovery.expiresAt > now().getTime()) return cachedDiscovery;
    const response = await fetcher(new URL(`${oidcConfig.issuer}/.well-known/openid-configuration`), {
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error('OIDC_DISCOVERY_FAILED');
    const data = await response.json() as Record<string, unknown>;
    if (data.issuer !== oidcConfig.issuer) throw new Error('OIDC_INVALID_ISSUER');
    const authorize = new URL(String(data.authorization_endpoint ?? ''));
    const token = new URL(String(data.token_endpoint ?? ''));
    const jwks = typeof data.jwks_uri === 'string' && data.jwks_uri ? new URL(data.jwks_uri) : null;
    const algorithms = Array.isArray(data.id_token_signing_alg_values_supported)
      ? data.id_token_signing_alg_values_supported.filter((v): v is string => typeof v === 'string')
      : (jwks ? ASYMMETRIC_ALGS : ['HS256']);
    if (
      oidcConfig.issuer.startsWith('https:') &&
      [authorize, token, jwks].some(u => u && u.protocol !== 'https:')
    ) {
      throw new Error('OIDC_INVALID_DISCOVERY');
    }
    cachedDiscovery = {
      authorize,
      token,
      algorithms,
      keys: jwks ? createRemoteJWKSet(jwks) : null,
      expiresAt: now().getTime() + 900_000,
    };
    return cachedDiscovery;
  }

  async function createTransaction(returnTo: string): Promise<{
    handle: string;
    state: string;
    nonce: string;
    codeVerifier: string;
  }> {
    const current = now();
    await db.query('DELETE FROM share_auth_transactions WHERE expires_at <= $1', [current]);
    const open = await db.query<{ count: string | number }>(
      'SELECT COUNT(*) AS count FROM (SELECT 1 FROM share_auth_transactions LIMIT $1) bounded',
      [SHARE_AUTH_MAX_OPEN_TRANSACTIONS],
    );
    if (Number(open.rows[0]?.count ?? 0) >= SHARE_AUTH_MAX_OPEN_TRANSACTIONS) {
      throw new Error('SHARE_AUTH_TRANSACTIONS_EXHAUSTED');
    }
    const handle = randomToken();
    const state = randomToken();
    const nonce = randomToken();
    const codeVerifier = randomToken();
    await db.query(
      `INSERT INTO share_auth_transactions
        (id_hash, state, nonce, code_verifier, return_to, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        digestToken(handle),
        state,
        nonce,
        codeVerifier,
        returnTo,
        current,
        new Date(current.getTime() + SHARE_AUTH_TRANSACTION_TTL_MS),
      ],
    );
    return { handle, state, nonce, codeVerifier };
  }

  async function consumeTransaction(handle: string) {
    const current = now();
    const result = await db.query<{
      state: string;
      nonce: string;
      code_verifier: string;
      return_to: string;
      expires_at: Date;
    }>(
      `DELETE FROM share_auth_transactions
       WHERE id_hash = $1
       RETURNING state, nonce, code_verifier, return_to, expires_at`,
      [digestToken(handle)],
    );
    const row = result.rows[0];
    if (!row) return null;
    const expiresAt = row.expires_at instanceof Date ? row.expires_at : new Date(row.expires_at);
    if (expiresAt.getTime() <= current.getTime()) return null;
    return {
      state: row.state,
      nonce: row.nonce,
      codeVerifier: row.code_verifier,
      returnTo: row.return_to,
    };
  }

  async function createSession(input: {
    appUserId: string;
    authUserId: string;
    name: string | null;
    image: string | null;
    issuer: string;
    subject: string;
  }) {
    const current = now();
    await db.query('DELETE FROM share_auth_sessions WHERE absolute_expires_at <= $1', [current]);
    const sessionToken = randomToken();
    const absoluteExpiresAt = new Date(current.getTime() + SHARE_SESSION_ABSOLUTE_MS);
    await db.query(
      `INSERT INTO share_auth_sessions
        (id_hash, app_user_id, auth_user_id, display_name, avatar_url, issuer, subject,
         created_at, last_seen_at, absolute_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9)`,
      [
        digestToken(sessionToken),
        input.appUserId,
        input.authUserId,
        input.name,
        input.image,
        input.issuer,
        input.subject,
        current,
        absoluteExpiresAt,
      ],
    );
    return {
      sessionToken,
      sessionMaxAgeSeconds: Math.floor(SHARE_SESSION_ABSOLUTE_MS / 1000),
    };
  }

  async function resolveSessionToken(token: string | undefined): Promise<ShareAppViewer | null> {
    if (!token || !/^[\w-]{32,128}$/.test(token)) return null;
    const current = now();
    const hash = digestToken(token);
    const result = await db.query<{
      app_user_id: string;
      auth_user_id: string;
      display_name: string | null;
      avatar_url: string | null;
      last_seen_at: Date;
      absolute_expires_at: Date;
    }>(
      `SELECT app_user_id, auth_user_id, display_name, avatar_url, last_seen_at, absolute_expires_at
       FROM share_auth_sessions WHERE id_hash = $1`,
      [hash],
    );
    const row = result.rows[0];
    if (!row) return null;
    const absExp = row.absolute_expires_at instanceof Date ? row.absolute_expires_at : new Date(row.absolute_expires_at);
    const lastSeen = row.last_seen_at instanceof Date ? row.last_seen_at : new Date(row.last_seen_at);
    if (absExp.getTime() <= current.getTime() || lastSeen.getTime() + SHARE_SESSION_IDLE_MS <= current.getTime()) {
      await db.query('DELETE FROM share_auth_sessions WHERE id_hash = $1', [hash]);
      return null;
    }
    await db.query('UPDATE share_auth_sessions SET last_seen_at = $2 WHERE id_hash = $1', [hash, current]);
    return {
      appUserId: row.app_user_id,
      authUserId: row.auth_user_id,
      name: row.display_name,
      image: row.avatar_url,
      expiresAt: absExp,
    };
  }

  const service: ShareAuthService = {
    config,
    secureCookies,
    sessionCookieName,
    transactionCookieName,
    transactionMaxAgeSeconds: Math.floor(SHARE_AUTH_TRANSACTION_TTL_MS / 1000),

    throttle(headers, remoteAddress) {
      return limiter.retryAfterSeconds(
        extractClientIp(headers, remoteAddress, config.trustProxyHops ?? 0),
        now().getTime(),
      );
    },

    authorKeyForAppUser(appUserId) {
      return authorKeyForAppUser(appUserId, config.authorKeySecret);
    },

    async start(rawReturnTo) {
      const returnTo = normalizeShareReturnTo(rawReturnTo, config.shellOrigin);
      if (!returnTo) return { ok: false, status: 400, error: 'invalid_return_to' };
      if (!config.oidc && !config.devLoginUser) {
        return { ok: false, status: 503, error: 'share_auth_unconfigured' };
      }
      try {
        const tx = await createTransaction(returnTo);
        if (config.oidc) {
          const provider = await discoverOidc(config.oidc);
          const url = new URL(provider.authorize.href);
          url.search = new URLSearchParams({
            response_type: 'code',
            client_id: config.oidc.clientId,
            redirect_uri: config.oidc.callbackUrl,
            scope: config.oidc.scopes,
            state: tx.state,
            nonce: tx.nonce,
            code_challenge: createHash('sha256').update(tx.codeVerifier).digest('base64url'),
            code_challenge_method: 'S256',
          }).toString();
          return { ok: true, authorizationUrl: url.href, transactionHandle: tx.handle };
        }
        const devUrl = new URL('/api/design/share-auth/dev-callback', config.shellOrigin);
        devUrl.searchParams.set('state', tx.state);
        return { ok: true, authorizationUrl: devUrl.href, transactionHandle: tx.handle };
      } catch {
        return { ok: false, status: 503, error: 'share_auth_unavailable' };
      }
    },

    async callback({ requestUrl, transactionHandle }) {
      const parsed = new URL(requestUrl, config.shellOrigin);
      const tx = transactionHandle ? await consumeTransaction(transactionHandle) : null;
      const fallbackReturn = tx?.returnTo ?? '/s/';
      if (!tx) {
        return {
          ok: false,
          location: appendAuthError(fallbackReturn, 'transaction_invalid', config.shellOrigin),
          reason: 'transaction_invalid',
        };
      }
      const errParam = parsed.searchParams.get('error');
      if (errParam) {
        return {
          ok: false,
          location: appendAuthError(tx.returnTo, 'access_denied', config.shellOrigin),
          reason: 'access_denied',
        };
      }
      const state = parsed.searchParams.get('state');
      const code = parsed.searchParams.get('code');
      if (!state || state !== tx.state || !code || !config.oidc) {
        return {
          ok: false,
          location: appendAuthError(tx.returnTo, 'transaction_invalid', config.shellOrigin),
          reason: 'transaction_invalid',
        };
      }
      if (parsed.searchParams.has('iss') && parsed.searchParams.get('iss') !== config.oidc.issuer) {
        return {
          ok: false,
          location: appendAuthError(tx.returnTo, 'identity_rejected', config.shellOrigin),
          reason: 'identity_rejected',
        };
      }
      try {
        const provider = await discoverOidc(config.oidc);
        const tokenRes = await fetcher(provider.token, {
          method: 'POST',
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
          headers: { Accept: 'application/json' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: config.oidc.callbackUrl,
            client_id: config.oidc.clientId,
            client_secret: config.oidc.clientSecret,
            code_verifier: tx.codeVerifier,
          }),
        });
        if (!tokenRes.ok) {
          return {
            ok: false,
            location: appendAuthError(tx.returnTo, 'exchange_failed', config.shellOrigin),
            reason: 'exchange_failed',
          };
        }
        const tokenJson = await tokenRes.json() as Record<string, unknown>;
        const idToken = tokenJson.id_token;
        if (typeof idToken !== 'string') {
          return {
            ok: false,
            location: appendAuthError(tx.returnTo, 'exchange_failed', config.shellOrigin),
            reason: 'exchange_failed',
          };
        }
        const { alg } = decodeProtectedHeader(idToken);
        if (!alg || !provider.algorithms.includes(alg)) {
          return {
            ok: false,
            location: appendAuthError(tx.returnTo, 'identity_rejected', config.shellOrigin),
            reason: 'identity_rejected',
          };
        }
        const verifyOpts = {
          issuer: config.oidc.issuer,
          audience: config.oidc.clientId,
          algorithms: [alg],
          requiredClaims: ['exp', 'sub'],
        };
        if (alg !== 'HS256' && !(provider.keys && ASYMMETRIC_ALGS.includes(alg))) {
          return {
            ok: false,
            location: appendAuthError(tx.returnTo, 'identity_rejected', config.shellOrigin),
            reason: 'identity_rejected',
          };
        }
        const { payload } = alg === 'HS256'
          ? await jwtVerify(idToken, new TextEncoder().encode(config.oidc.clientSecret), verifyOpts)
          : await jwtVerify(idToken, provider.keys!, verifyOpts);
        if (
          payload.nonce !== tx.nonce ||
          typeof payload.sub !== 'string' ||
          !payload.sub.trim() ||
          (payload.azp !== undefined && payload.azp !== config.oidc.clientId)
        ) {
          return {
            ok: false,
            location: appendAuthError(tx.returnTo, 'identity_rejected', config.shellOrigin),
            reason: 'identity_rejected',
          };
        }
        const rawPayload = payload as Record<string, unknown>;
        const appUserId =
          (typeof rawPayload.app_user_id === 'string' && rawPayload.app_user_id.trim()) ||
          payload.sub.trim();
        const created = await createSession({
          appUserId,
          authUserId: payload.sub.trim(),
          name: safeDisplayName(rawPayload),
          image: safeAvatarUrl(rawPayload),
          issuer: config.oidc.issuer,
          subject: payload.sub.trim(),
        });
        return {
          ok: true,
          location: tx.returnTo,
          sessionToken: created.sessionToken,
          sessionMaxAgeSeconds: created.sessionMaxAgeSeconds,
        };
      } catch (error) {
        const reason: ShareAuthFailure = error instanceof errors.JOSEError ? 'identity_rejected' : 'exchange_failed';
        return {
          ok: false,
          location: appendAuthError(tx.returnTo, reason, config.shellOrigin),
          reason,
        };
      }
    },

    ...(config.devLoginUser
      ? {
          async devCallback({ state, transactionHandle, overrideUser }) {
            const tx = transactionHandle ? await consumeTransaction(transactionHandle) : null;
            if (!tx || !state || state !== tx.state) {
              return {
                ok: false,
                location: appendAuthError(tx?.returnTo ?? '/s/', 'transaction_invalid', config.shellOrigin),
                reason: 'transaction_invalid',
              };
            }
            const user = { ...config.devLoginUser!, ...overrideUser };
            const created = await createSession({
              appUserId: user.appUserId,
              authUserId: user.authUserId,
              name: user.name,
              image: user.image ?? null,
              issuer: 'dev:local',
              subject: user.authUserId,
            });
            return {
              ok: true,
              location: tx.returnTo,
              sessionToken: created.sessionToken,
              sessionMaxAgeSeconds: created.sessionMaxAgeSeconds,
            };
          },
        }
      : {}),

    resolveShareSession(headers) {
      return resolveSessionToken(readCookie(headers.cookie, sessionCookieName));
    },

    resolveSessionToken,

    async logout(token) {
      if (!token) return;
      await db.query('DELETE FROM share_auth_sessions WHERE id_hash = $1', [digestToken(token)]);
    },
  };

  return service;
}
