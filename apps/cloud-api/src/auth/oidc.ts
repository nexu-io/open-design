import { createHash, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, decodeProtectedHeader, errors, jwtVerify } from 'jose';
import { AuthError, digest, httpUrl, randomToken, required, upstream } from './common.js';
import { transactions, txTtl } from './transactions.js';

function safeReturnTo(path: string | null) {
  if (!path?.startsWith('/') || path.startsWith('//') || /[\\\x00-\x1f\x7f]/.test(path)) return '/';
  const url = new URL(path, 'https://local.invalid');
  if (url.pathname.startsWith('//')) return '/';
  return url.pathname + url.search + url.hash;
}

const asymmetric = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA'];

export function oidc(env: NodeJS.ProcessEnv) {
  const issuer = httpUrl(required(env.OIDC_ISSUER, 'OIDC_ISSUER')).href.replace(/\/$/, '');
  const clientId = required(env.OIDC_CLIENT_ID, 'OIDC_CLIENT_ID');
  const secret = required(env.OIDC_CLIENT_SECRET, 'OIDC_CLIENT_SECRET');
  const callback = httpUrl(required(env.OIDC_CALLBACK_URL, 'OIDC_CALLBACK_URL')).href;
  const store = transactions(env);

  async function discover() {
    const response = await upstream(new URL(issuer + '/.well-known/openid-configuration'));
    if (!response.ok) throw new AuthError(502, 'DISCOVERY_FAILED');
    const data = await response.json();
    if (data.issuer !== issuer) throw new AuthError(502, 'INVALID_ISSUER');
    const algorithms: string[] = data.id_token_signing_alg_values_supported
      ?? (data.jwks_uri ? asymmetric : ['HS256']);
    if (!Array.isArray(algorithms)) throw new AuthError(502, 'INVALID_DISCOVERY');
    const authorize = httpUrl(data.authorization_endpoint);
    const token = httpUrl(data.token_endpoint);
    const jwks = data.jwks_uri ? httpUrl(data.jwks_uri) : null;
    if (issuer.startsWith('https:') && [authorize, token, jwks].some(url => url && url.protocol !== 'https:')) {
      throw new AuthError(502, 'INVALID_DISCOVERY');
    }
    return {
      authorize, token,
      algorithms,
      keys: jwks ? createRemoteJWKSet(jwks) : null,
      expires: Date.now() + 900_000,
    };
  }
  let cached: Awaited<ReturnType<typeof discover>> | undefined;
  async function metadata() {
    if (!cached || cached.expires <= Date.now()) cached = await discover();
    return cached;
  }

  return {
    close: store.close,
    async login(path: string | null) {
      const url = new URL((await metadata()).authorize);
      const state = randomToken();
      const nonce = randomToken();
      const codeVerifier = randomToken();
      const txSecret = randomToken();
      await store.put(state, {
        nonce, codeVerifier, returnTo: safeReturnTo(path),
        txSecretHash: digest(txSecret), createdAt: Date.now(),
      });
      url.search = new URLSearchParams({
        response_type: 'code', client_id: clientId, redirect_uri: callback,
        scope: env.OIDC_SCOPES || 'openid profile email', state, nonce,
        code_challenge: createHash('sha256').update(codeVerifier).digest('base64url'),
        code_challenge_method: 'S256',
      }).toString();
      return { location: url.href, txSecret };
    },
    async callback(params: URLSearchParams, cookie: string | undefined) {
      const state = params.get('state');
      const code = params.get('code');
      const invalid = new AuthError(400, 'INVALID_OIDC_CALLBACK');
      if (!state || !/^[\w-]{43}$/.test(state)) throw invalid;
      const tx = await store.take(state);
      if (!tx || !cookie || !code || Date.now() - tx.createdAt >= txTtl * 1000 ||
          !timingSafeEqual(Buffer.from(digest(cookie)), Buffer.from(tx.txSecretHash))) throw invalid;
      const provider = await metadata();
      if (params.has('iss') && params.get('iss') !== issuer) throw invalid;
      const response = await upstream(provider.token, {
        method: 'POST', headers: { Accept: 'application/json' },
        body: new URLSearchParams({
          grant_type: 'authorization_code', code, redirect_uri: callback,
          client_id: clientId, client_secret: secret, code_verifier: tx.codeVerifier,
        }),
      });
      if (!response.ok) throw new AuthError(502, 'TOKEN_EXCHANGE_FAILED');
      const token = (await response.json()).id_token;
      if (typeof token !== 'string') throw invalid;
      try {
        const { alg } = decodeProtectedHeader(token);
        if (!alg || !provider.algorithms.includes(alg)) throw invalid;
        const options = { issuer, audience: clientId, algorithms: [alg], requiredClaims: ['exp', 'sub'] };
        const keys = provider.keys;
        if (alg !== 'HS256' && !(keys && asymmetric.includes(alg))) throw invalid;
        const { payload } = alg === 'HS256'
          ? await jwtVerify(token, new TextEncoder().encode(secret), options)
          : await jwtVerify(token, keys!, options);
        if (payload.nonce !== tx.nonce || typeof payload.sub !== 'string' || !payload.sub.trim()
          || (payload.azp !== undefined && payload.azp !== clientId)) throw invalid;
        return { sub: payload.sub, returnTo: tx.returnTo };
      } catch (error) {
        if (error instanceof errors.JOSEError) throw invalid;
        throw error;
      }
    },
  };
}
