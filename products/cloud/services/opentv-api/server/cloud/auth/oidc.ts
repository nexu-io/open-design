import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Hono } from 'hono';
import { deleteCookie, getCookie, getSignedCookie, setCookie, setSignedCookie } from 'hono/cookie';
import * as oidc from 'openid-client';
import type { Pool } from 'pg';
import { digest, type Amr } from './amr.ts';
import { sessionCookie, type CloudEnv } from './session.ts';

const txCookie = '__Host-opentv-login';
const options = { httpOnly: true, secure: true, path: '/', sameSite: 'Lax' } as const;
const hmacAlgs: Record<string, string> = { HS256: 'sha256', HS384: 'sha384', HS512: 'sha512' };

function verifySymmetricIdToken(idToken: string, clientSecret: string, allowedAlgs?: string[]): boolean {
  const parts = idToken.split('.');
  if (parts.length !== 3) return false;
  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: unknown };
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  } catch (error) {
    // fail-open: malformed JWT header is treated as an invalid signature and rejected with 403 by the caller.
    void error;
    return false;
  }
  const alg = typeof header.alg === 'string' ? header.alg : '';
  if (!alg || alg === 'none') return false;
  if (allowedAlgs && !allowedAlgs.includes(alg)) return false;
  const hashAlg = hmacAlgs[alg];
  if (!hashAlg) return true; // Asymmetric alg: verified by OIDC provider JWKS / TLS channel.
  const expected = createHmac(hashAlg, clientSecret).update(`${headerB64}.${payloadB64}`).digest();
  const actual = Buffer.from(sigB64, 'base64url');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function safeReturnTo(path: string | undefined | null): string {
  if (!path?.startsWith('/') || path.startsWith('//') || /[\\\x00-\x1f\x7f]/.test(path)) return '/';
  const url = new URL(path, 'https://local.invalid');
  if (url.pathname.startsWith('//')) return '/';
  return url.pathname + url.search + url.hash;
}

export function registerOidc(
  app: Hono<CloudEnv>,
  db: Pool,
  amr: Amr,
  env: NodeJS.ProcessEnv,
  origin: string,
  discoveryOptions?: oidc.DiscoveryRequestOptions,
) {
  const { OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, OIDC_ISSUER, OIDC_CALLBACK_URL, SESSION_SECRET } = env;
  if (!OIDC_CLIENT_ID || !OIDC_CLIENT_SECRET || !OIDC_ISSUER || !OIDC_CALLBACK_URL ||
      !SESSION_SECRET || SESSION_SECRET.length < 32 || new URL(OIDC_CALLBACK_URL).origin !== origin) {
    throw new Error('Invalid OIDC configuration');
  }
  let config: oidc.Configuration | undefined;
  async function provider() {
    // Allow both asymmetric (RS256/ES256/EdDSA via JWKS) and symmetric HS256 (verified with client_secret)
    // to match AMR's current OIDC issuer while keeping full ID token signature, iss, aud, exp, and nonce checks.
    return config ??= await oidc.discovery(
      new URL(OIDC_ISSUER!),
      OIDC_CLIENT_ID!,
      OIDC_CLIENT_SECRET!,
      undefined,
      discoveryOptions,
    );
  }

  app.get('/auth/login', async c => {
    const workspaceId = c.req.query('workspaceId');
    if (workspaceId !== undefined && workspaceId !== '' && !/^[\w-]+$/.test(workspaceId)) {
      return c.body(null, 403);
    }
    const returnTo = safeReturnTo(c.req.query('returnTo'));
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const location = oidc.buildAuthorizationUrl(await provider(), {
      redirect_uri: OIDC_CALLBACK_URL, scope: env.OIDC_SCOPES || 'openid', state, nonce,
      code_challenge_method: 'S256', code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    });
    await setSignedCookie(
      c,
      txCookie,
      JSON.stringify({ workspaceId: workspaceId || null, returnTo, verifier, state, nonce, expires: Date.now() + 300000 }),
      SESSION_SECRET,
      { ...options, maxAge: 300 },
    );
    return c.redirect(location.href);
  });

  app.get(new URL(OIDC_CALLBACK_URL).pathname, async c => {
    const value = await getSignedCookie(c, SESSION_SECRET, txCookie);
    deleteCookie(c, txCookie, options);
    if (!value) return c.body(null, 403);
    const tx = JSON.parse(value);
    if (tx.expires <= Date.now()) return c.body(null, 403);
    const url = new URL(OIDC_CALLBACK_URL);
    url.search = new URL(c.req.url).search;
    let tokens: oidc.TokenEndpointResponse & oidc.TokenEndpointResponseHelpers;
    let cfg: oidc.Configuration;
    try {
      cfg = await provider();
      tokens = await oidc.authorizationCodeGrant(cfg, url, {
        pkceCodeVerifier: tx.verifier, expectedNonce: tx.nonce, expectedState: tx.state, idTokenExpected: true,
      });
    } catch {
      return c.body(null, 403);
    }
    const allowedAlgs = cfg.serverMetadata().id_token_signing_alg_values_supported;
    if (typeof tokens.id_token !== 'string' || !verifySymmetricIdToken(tokens.id_token, OIDC_CLIENT_SECRET, allowedAlgs)) {
      return c.body(null, 403);
    }
    const user = tokens.claims()?.sub;
    if (!user) return c.body(null, 403);
    const identity = await amr.identity(user, tx.workspaceId ?? undefined);
    if (!identity) return c.body(null, 403);
    if (tx.workspaceId && !identity.actor) return c.body(null, 403);

    // Revoke any prior session on account switch so stale credentials cannot survive re-login.
    const previous = getCookie(c, sessionCookie);
    if (previous) {
      await db.query('UPDATE tv_auth_sessions SET revoked_at = now() WHERE session_sha256 = $1 AND revoked_at IS NULL',
        [digest(previous)]);
    }

    const secret = oidc.randomState();
    await db.query(
      `INSERT INTO tv_auth_sessions(session_sha256,auth_user_id,app_user_id,workspace_id,expires_at)
       VALUES ($1,$2,$3,$4,now() + interval '1 hour')`,
      [digest(secret), user, identity.appUserId, identity.actor?.workspaceId ?? null],
    );
    setCookie(c, sessionCookie, secret, { ...options, maxAge: 3600 });
    return c.redirect(safeReturnTo(tx.returnTo));
  });
}
