import assert from 'node:assert/strict';
import { Hono } from 'hono';
import test from 'node:test';
import {
  AmrIdentityClient,
  InMemoryAuthCache,
  InMemoryAuthStore,
  createAuthRoutes,
  oneTapChallengeCookieName,
  type AuthEnv,
} from '../../src/auth/index.ts';
import { WindowedRateLimiter } from '../../src/infra/request-rate-limit.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';

const PUBLIC_ORIGIN = 'https://app.open-design.ai';
const AMR_API_URL = 'https://amr-api.open-design.ai';
const AMR_INTERNAL_ONE_TAP_URL = 'http://amr-api.internal.svc.cluster.local:8080';
const INTERNAL_TOKEN = 'test-internal-s2s-token';
const ONE_TAP_INTERNAL_TOKEN = 'test-dedicated-onetap-s2s-token';
function makeConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
    AUTH_MODE: 'oidc',
    PAT_AUTH_ENABLED: 'true',
    OIDC_ISSUER: 'https://amr-api.open-design.ai/oauth',
    OIDC_CLIENT_ID: 'openmotion-cloud-client',
    OIDC_CLIENT_SECRET: 'ephemeral-test-client-secret',
    SESSION_SECRET: '0'.repeat(32),
    MODEL_GATEWAY_MODE: 'mock',
    OPENDESIGN_API_URL: AMR_API_URL,
    OPENDESIGN_ONE_TAP_INTERNAL_URL: AMR_INTERNAL_ONE_TAP_URL,
    OPENDESIGN_ONE_TAP_INTERNAL_TOKEN: ONE_TAP_INTERNAL_TOKEN,
    OPENDESIGN_CONSOLE_URL: 'https://open-design.ai/cloud',
    OPENDESIGN_PRICING_URL: 'https://open-design.ai/pricing',
    OPENDESIGN_INTERNAL_API_TOKEN: INTERNAL_TOKEN,
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
    ...overrides,
  });
}
function extractCookieValue(headers: string[], name: string): string | null {
  for (const header of headers) {
    const match = new RegExp(`^${name}=([^;]*)`).exec(header.trim());
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
}

test('rate-limits each One Tap endpoint by trusted client IP and rejects unissued bindings before AMR', async () => {
  const config = makeConfig({ TRUST_PROXY_HOPS: '1' });
  const store = new InMemoryAuthStore();
  const cache = new InMemoryAuthCache();
  let challengeCalls = 0;
  let exchangeCalls = 0;
  const amrIdentity = new AmrIdentityClient({
    apiUrl: AMR_API_URL,
    internalToken: INTERNAL_TOKEN,
    oneTapApiUrl: AMR_INTERNAL_ONE_TAP_URL,
    oneTapInternalToken: ONE_TAP_INTERNAL_TOKEN,
    cache,
    fetcher: (async (input: string | URL | Request, _init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/one-tap/challenge')) {
        challengeCalls += 1;
        return Response.json({
          challengeId: `rate-${challengeCalls}`,
          nonce: 'nonce',
          clientId: 'client',
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
        });
      }
      if (url.endsWith('/one-tap/exchange')) {
        exchangeCalls += 1;
        return Response.json({
          ok: true,
          authUserId: 'ba_rate',
          appUserId: 'usr_rate',
          email: 'rate@example.com',
          name: 'Rate User',
          isNewUser: false,
          planTier: 'free',
        });
      }
      if (url.endsWith('/identity/ba_rate')) {
        return Response.json({
          active: true,
          status: 'active',
          authUserId: 'ba_rate',
          appUserId: 'usr_rate',
          email: 'rate@example.com',
          name: 'Rate User',
          workspace: {
            workspaceId: 'ws_rate',
            workspaceName: 'Rate Workspace',
            workspaceType: 'personal',
            workspaceMemberId: 'wm_rate',
            role: 'owner',
            lifecycleState: 'active',
            effectiveWriteAccess: 'writable',
          },
        });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch,
  });
  const limiter = new WindowedRateLimiter({ now: () => 1_700_000_000_000 });
  const app = new Hono<AuthEnv>();
  app.route(
    '/',
    createAuthRoutes({ config, store, cache, amrIdentity, authRateLimiter: limiter }),
  );
  const headersFor = (ip: string): HeadersInit => ({
    Origin: PUBLIC_ORIGIN,
    'content-type': 'application/json',
    'x-forwarded-for': ip,
  });
  const challengeRequest = (ip: string) => app.request(
    '/auth/one-tap/challenge',
    {
      method: 'POST',
      headers: headersFor(ip),
      body: JSON.stringify({ attemptId: 'rate-test' }),
    },
  );

  for (let i = 0; i < 20; i += 1) {
    assert.equal((await challengeRequest('198.51.100.1')).status, 200);
  }
  const challengeLimited = await challengeRequest('198.51.100.1');
  assert.equal(challengeLimited.status, 429);
  assert.equal(challengeLimited.headers.get('retry-after'), '60');
  assert.equal(
    (await challengeRequest('198.51.100.2')).status,
    200,
    'TRUST_PROXY_HOPS must distinguish the client IP',
  );

  const validChallenge = await challengeRequest('198.51.100.3');
  const validBody = await validChallenge.json() as { challengeId: string };
  const cookieName = oneTapChallengeCookieName(validBody.challengeId);
  const cookie = extractCookieValue(validChallenge.headers.getSetCookie(), cookieName)!;
  const tampered = await app.request('/auth/one-tap', {
    method: 'POST',
    headers: {
      ...headersFor('198.51.100.4'),
      Cookie: `${cookieName}=not-issued`,
    },
    body: JSON.stringify({ challengeId: validBody.challengeId, idToken: 'token' }),
  });
  assert.equal(tampered.status, 400);
  assert.equal(
    (await tampered.json() as { code: string }).code,
    'CHALLENGE_INVALID',
  );
  assert.equal(exchangeCalls, 0, 'unissued binding cookies must be rejected before AMR');

  const validExchange = await app.request('/auth/one-tap', {
    method: 'POST',
    headers: {
      ...headersFor('198.51.100.5'),
      Cookie: `${cookieName}=${cookie}`,
    },
    body: JSON.stringify({ challengeId: validBody.challengeId, idToken: 'token' }),
  });
  assert.equal(
    validExchange.status,
    200,
    `normal challenge to exchange flow must remain successful: ${await validExchange.clone().text()}`,
  );
  for (let i = 0; i < 19; i += 1) {
    const response = await app.request('/auth/one-tap', {
      method: 'POST',
      headers: headersFor('198.51.100.5'),
      body: '{}',
    });
    assert.notEqual(response.status, 429);
  }
  const exchangeLimited = await app.request('/auth/one-tap', {
    method: 'POST',
    headers: headersFor('198.51.100.5'),
    body: '{}',
  });
  assert.equal(exchangeLimited.status, 429);
  assert.equal(exchangeLimited.headers.get('retry-after'), '60');

  for (let i = 0; i < 20; i += 1) {
    const response = await app.request('/auth/one-tap/finish', {
      method: 'POST',
      headers: {
        ...headersFor('198.51.100.6'),
        'x-one-tap-challenge': validBody.challengeId,
      },
    });
    assert.notEqual(response.status, 429);
  }
  const finishLimited = await app.request('/auth/one-tap/finish', {
    method: 'POST',
    headers: {
      ...headersFor('198.51.100.6'),
      'x-one-tap-challenge': validBody.challengeId,
    },
  });
  assert.equal(finishLimited.status, 429);
  assert.equal(finishLimited.headers.get('retry-after'), '60');
});

