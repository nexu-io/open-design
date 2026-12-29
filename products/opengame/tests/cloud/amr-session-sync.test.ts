import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it, mock } from 'node:test';
import { Hono } from 'hono';
import {
  AmrIdentityClient,
  InMemoryAuthCache,
  InMemoryAuthStore,
  SESSION_COOKIE_NAME,
  createAuthRoutes,
  createBrowserSession,
  oneTapChallengeCookieName,
  oneTapSessionProofCacheKey,
  type AuthEnv,
} from '../../src/auth/index.ts';
import {
  AMR_SESSION_COMPLETE_PATH,
  AMR_SESSION_SYNC_PATH,
  AMR_SESSION_SYNC_WINDOW_SEC,
  amrSessionSyncFrameOrigin,
  amrSessionSyncQuotaKey,
} from '../../src/auth/amr-session-sync.ts';
import { AmrPilotAuthClient } from '../../src/auth/amr-pilot-auth.ts';
import { buildStudioDocumentSecurityHeaders } from '../../src/entrypoints/studio-document-headers.ts';
import { createApiApp, type ApiEventBusPort, type ApiQueuesPort } from '../../src/entrypoints/api.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import { MockModelGateway } from '../../src/services/mock-model-adapter.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';

const PUBLIC_ORIGIN = 'https://app.open-design.ai';
const AMR_API_URL = 'https://amr-api.open-design.ai';
const AMR_INTERNAL_ONE_TAP_URL = 'http://amr-api.internal.svc.cluster.local:8080';
const INTERNAL_TOKEN = 'test-internal-s2s-token';
const ONE_TAP_INTERNAL_TOKEN = 'test-dedicated-onetap-s2s-token';
const TICKET = 'oth_sync_ticket_secret';
const HANDOFF_URL = `${AMR_API_URL}/api/auth/one-tap/handoff?ticket=${TICKET}`;
const IFRAME_HEADERS = { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'iframe' } as const;

function makeConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
    AUTH_MODE: 'oidc',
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

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function extractCookieValue(setCookieHeaders: string[], name: string): string | null {
  for (const header of setCookieHeaders) {
    const match = new RegExp(`^${name}=([^;]*)`).exec(header.trim());
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
}

type TicketMode = 'ok' | 'proof_invalid' | 'banned' | 'unavailable' | 'network' | 'foreign_origin';

function createHarness(overrides: Record<string, string | undefined> = {}) {
  const config = makeConfig(overrides);
  const store = new InMemoryAuthStore();
  const cache = new InMemoryAuthCache();
  const state = { ticketMode: 'ok' as TicketMode, ticketCalls: 0, challengeSeq: 0, proof: 'otsp_sync_proof' };
  const amrIdentity = new AmrIdentityClient({
    apiUrl: AMR_API_URL,
    internalToken: INTERNAL_TOKEN,
    oneTapApiUrl: AMR_INTERNAL_ONE_TAP_URL,
    oneTapInternalToken: ONE_TAP_INTERNAL_TOKEN,
    cache,
    fetcher: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === `${AMR_INTERNAL_ONE_TAP_URL}/api/internal/auth/one-tap/challenge`) {
        state.challengeSeq += 1;
        return Response.json({
          challengeId: `otc_sync_${state.challengeSeq}`,
          nonce: `nonce_sync_${state.challengeSeq}`,
          clientId: 'google-client-id.apps.googleusercontent.com',
          expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        });
      }
      if (url === `${AMR_INTERNAL_ONE_TAP_URL}/api/internal/auth/one-tap/exchange`) {
        return Response.json({
          ok: true,
          authUserId: 'ba_usr_sync',
          appUserId: 'usr_app_sync',
          email: 'sync@example.com',
          name: 'Sync User',
          image: null,
          isNewUser: false,
          planTier: 'pro',
          sessionProof: state.proof,
          sessionProofExpiresAt: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
        });
      }
      if (url.startsWith(`${AMR_API_URL}/api/internal/identity/ba_usr_sync`)) {
        return Response.json({
          active: true,
          status: 'active',
          authUserId: 'ba_usr_sync',
          appUserId: 'usr_app_sync',
          email: 'sync@example.com',
          name: 'Sync User',
          image: null,
          workspace: {
            workspaceId: 'ws_amr_sync',
            workspaceName: 'Sync Workspace',
            workspaceType: 'personal',
            workspaceMemberId: 'wm_sync',
            role: 'owner',
            lifecycleState: 'active',
            effectiveWriteAccess: 'writable',
          },
        });
      }
      if (url === `${AMR_INTERNAL_ONE_TAP_URL}/api/internal/auth/one-tap/handoff-ticket`) {
        state.ticketCalls += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        assert.deepEqual(body, {
          authUserId: 'ba_usr_sync',
          appUserId: 'usr_app_sync',
          sessionProof: state.proof,
          targetPath: '/dashboard',
        });
        switch (state.ticketMode) {
          case 'proof_invalid':
            return Response.json({ code: 'SESSION_PROOF_INVALID', message: 'invalid' }, { status: 401 });
          case 'banned':
            return Response.json({ code: 'ACCOUNT_BANNED', message: 'banned' }, { status: 403 });
          case 'unavailable':
            return Response.json({ code: 'ONE_TAP_UNAVAILABLE', message: 'down' }, { status: 503 });
          case 'network':
            throw new TypeError('fetch failed');
          case 'foreign_origin':
            return Response.json({
              ticket: TICKET,
              handoffUrl: `https://open-design.ai/cloud/handoff?ticket=${TICKET}`,
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            });
          default:
            return Response.json({ ticket: TICKET, handoffUrl: HANDOFF_URL, expiresAt: new Date(Date.now() + 60_000).toISOString() });
        }
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch,
  });
  const app = new Hono<AuthEnv>();
  const amrPilotAuth = new AmrPilotAuthClient({
    baseUrl: AMR_API_URL, serviceToken: 'fixture-service',
    fetch: async () => Response.json({ actor: 'actor_sync', workspace: 'ws_sync', status: 'active' }),
  });
  app.route('/', createAuthRoutes({ config, store, cache, amrIdentity, amrPilotAuth }));

  const challenge = async (explicit = false) => {
    const res = await app.request('/auth/one-tap/challenge', {
      method: 'POST',
      headers: { Origin: PUBLIC_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ attemptId: `att-sync-${state.challengeSeq + 1}`, ...(explicit ? { explicit: true } : {}) }),
    });
    assert.equal(res.status, 200);
    const { challengeId } = (await res.json()) as { challengeId: string };
    const cookieName = oneTapChallengeCookieName(challengeId);
    return { challengeId, cookieName, ctxToken: extractCookieValue(res.headers.getSetCookie(), cookieName)! };
  };

  /** Signs in through the passive One Tap prompt and returns the om_session token. */
  const signInWithOneTap = async (): Promise<string> => {
    const { challengeId, cookieName, ctxToken } = await challenge();
    const res = await app.request('/auth/one-tap', {
      method: 'POST',
      headers: { Origin: PUBLIC_ORIGIN, 'content-type': 'application/json', Cookie: `${cookieName}=${ctxToken}` },
      body: JSON.stringify({ challengeId, idToken: 'google.id.token.jwt' }),
    });
    assert.equal(res.status, 200);
    const token = extractCookieValue(res.headers.getSetCookie(), SESSION_COOKIE_NAME);
    assert.ok(token);
    return token;
  };

  const sync = (sessionToken: string | null, headers: Record<string, string> = IFRAME_HEADERS) =>
    app.request(AMR_SESSION_SYNC_PATH, {
      headers: { ...headers, ...(sessionToken ? { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` } : {}) },
    });

  return { app, config, store, cache, state, challenge, signInWithOneTap, sync };
}

/** Same-origin embeddable: exactly `frame-ancestors 'self'`, never `'none'` or `DENY`. */
function assertSyncHeaders(res: Response, label = ''): void {
  assert.equal(res.headers.get('cache-control'), 'no-store', label);
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer', label);
  const csp = res.headers.get('content-security-policy') ?? '';
  assert.match(csp, /frame-ancestors 'self'(;|$)/, label);
  assert.doesNotMatch(csp, /frame-ancestors 'none'/, label);
  assert.equal(res.headers.get('content-security-policy-report-only'), null, label);
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN', label);
}

function assertCompleted(res: Response, result: string): void {
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), `${AMR_SESSION_COMPLETE_PATH}?result=${result}`);
  assertSyncHeaders(res);
}

/** Captures structured log lines so tests can prove the ticket never reaches logs. */
function captureStdout(): { lines: string[]; restore(): void } {
  const lines: string[] = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    lines.push(String(chunk));
    return (original as (...args: unknown[]) => boolean)(chunk, ...rest);
  }) as typeof process.stdout.write;
  return { lines, restore: () => { process.stdout.write = original; } };
}

describe('AMR browser session sync after One Tap sign-in', () => {
  afterEach(() => mock.timers.reset());

  it('mints a ticket for a same-origin iframe after One Tap and redirects to AMR without logging it', async () => {
    const h = createHarness();
    const token = await h.signInWithOneTap();
    const captured = captureStdout();
    let res: Response;
    try {
      res = await h.sync(token);
    } finally {
      captured.restore();
    }
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), HANDOFF_URL);
    assertSyncHeaders(res);
    assert.equal(h.state.ticketCalls, 1);
    const logs = captured.lines.join('');
    assert.doesNotMatch(logs, new RegExp(TICKET));
    assert.doesNotMatch(logs, /handoff\?ticket/);
    assert.doesNotMatch(logs, new RegExp(token));
  });

  it('never mints a ticket for cross-site, top-level, fetch or bearer requests', async () => {
    const h = createHarness();
    const token = await h.signInWithOneTap();
    const denied: Array<Record<string, string>> = [
      { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'iframe' },
      { 'Sec-Fetch-Site': 'same-site', 'Sec-Fetch-Dest': 'iframe' },
      { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'document' },
      { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'empty' },
      { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Dest': 'iframe' },
      {},
      { ...IFRAME_HEADERS, Authorization: 'Bearer om_pt_x.y' },
    ];
    for (const headers of denied) {
      const res = await h.sync(token, headers);
      assertCompleted(res, 'skipped');
      assert.doesNotMatch(res.headers.get('location') ?? '', /ticket/);
    }
    assert.equal(h.state.ticketCalls, 0);
    // Rejected requests leave the quota intact for the legitimate iframe.
    const allowed = await h.sync(token);
    assert.equal(allowed.headers.get('location'), HANDOFF_URL);
  });

  it('allows at most two syncs per One Tap session', async () => {
    const h = createHarness();
    const token = await h.signInWithOneTap();
    assert.equal((await h.sync(token)).headers.get('location'), HANDOFF_URL);
    assert.equal((await h.sync(token)).headers.get('location'), HANDOFF_URL);
    assertCompleted(await h.sync(token), 'skipped');
    assert.equal(h.state.ticketCalls, 2);
  });

  it('only syncs within 10 minutes of the One Tap sign-in', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T12:00:00.000Z') });
    const h = createHarness();
    const token = await h.signInWithOneTap();
    mock.timers.tick(AMR_SESSION_SYNC_WINDOW_SEC * 1000 - 60_000);
    assert.equal((await h.sync(token)).headers.get('location'), HANDOFF_URL);
    mock.timers.tick(61_000);
    assertCompleted(await h.sync(token), 'skipped');
    assert.equal(h.state.ticketCalls, 1);
  });

  it('does not sync sessions that did not sign in with One Tap, even with a stored proof', async () => {
    const h = createHarness();
    const projected = await h.store.projectAmrUserAndWorkspace({
      oidcSub: 'ba_usr_sync',
      appUserId: 'usr_app_sync',
      email: 'sync@example.com',
      displayName: 'Sync User',
      avatarUrl: null,
      externalWorkspaceId: 'ws_amr_sync',
      workspaceName: 'Sync Workspace',
      role: 'owner',
    });
    const session = await createBrowserSession(h.store, { userId: projected.user.id, workspaceId: projected.workspace.id });
    await h.cache.set(oneTapSessionProofCacheKey(session.tokenHash), h.state.proof, 3600);
    assertCompleted(await h.sync(session.token), 'skipped');
    assertCompleted(await h.sync(null), 'skipped');
    assertCompleted(await h.sync('x'.repeat(40)), 'skipped');
    assert.equal(h.state.ticketCalls, 0);
  });

  it('skips when the session proof is missing', async () => {
    const h = createHarness();
    const token = await h.signInWithOneTap();
    await h.cache.del(oneTapSessionProofCacheKey(sha256Hex(token)));
    assertCompleted(await h.sync(token), 'skipped');
    assert.equal(h.state.ticketCalls, 0);
  });

  it('turns off with AMR_SESSION_SYNC_ENABLED=false without granting quota or framing AMR', async () => {
    const h = createHarness({ AMR_SESSION_SYNC_ENABLED: 'false' });
    const token = await h.signInWithOneTap();
    assert.equal(await h.cache.get(amrSessionSyncQuotaKey(sha256Hex(token), 1)), null);
    assertCompleted(await h.sync(token), 'skipped');
    assert.equal(h.state.ticketCalls, 0);
    assert.equal(amrSessionSyncFrameOrigin(h.config), null);
  });

  it('maps AMR failures to silent completion results and drops a rejected proof', async () => {
    const cases: Array<{ mode: TicketMode; result: string; proofKept: boolean }> = [
      { mode: 'proof_invalid', result: 'rejected', proofKept: false },
      { mode: 'banned', result: 'rejected', proofKept: true },
      { mode: 'unavailable', result: 'unavailable', proofKept: true },
      { mode: 'network', result: 'unavailable', proofKept: true },
      { mode: 'foreign_origin', result: 'unavailable', proofKept: true },
    ];
    for (const { mode, result, proofKept } of cases) {
      const h = createHarness();
      const token = await h.signInWithOneTap();
      h.state.ticketMode = mode;
      const res = await h.sync(token);
      assertCompleted(res, result);
      assert.equal(Boolean(await h.cache.get(oneTapSessionProofCacheKey(sha256Hex(token)))), proofKept, mode);
    }
  });

  it('drops the quota on logout', async () => {
    const h = createHarness();
    const token = await h.signInWithOneTap();
    const logout = await h.app.request('/auth/logout', {
      method: 'POST',
      headers: { Origin: PUBLIC_ORIGIN, Cookie: `${SESSION_COOKIE_NAME}=${token}` },
    });
    assert.ok(logout.status < 400);
    assert.equal(await h.cache.get(amrSessionSyncQuotaKey(sha256Hex(token), 1)), null);
    assertCompleted(await h.sync(token), 'skipped');
    assert.equal(h.state.ticketCalls, 0);
  });

  it('grants an explicit modal Google sign-in its quota only when /auth/one-tap/finish confirms it', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T12:00:00.000Z') });
    const h = createHarness({
      STUDIO_CSP_ENFORCE: 'true', PREVIEW_PUBLIC_ORIGIN: 'https://preview.open-design.ai',
      AMR_EMBEDDED_AUTH_ENABLED: 'true', AMR_EMBEDDED_AUTH_ORIGIN: AMR_API_URL,
      AMR_EMBEDDED_AUTH_CLIENT_ID: 'fixture-client', AMR_EMBEDDED_AUTH_CLIENT_SECRET: 'a'.repeat(32),
      OPENGAME_INTERNAL_API_TOKEN: 'p'.repeat(32),
    });
    const signInExplicitly = async () => {
      const { challengeId, cookieName, ctxToken } = await h.challenge(true);
      const exchange = await h.app.request('/auth/one-tap', {
        method: 'POST',
        headers: { Origin: PUBLIC_ORIGIN, 'content-type': 'application/json', Cookie: `${cookieName}=${ctxToken}` },
        body: JSON.stringify({ challengeId, idToken: 'google.id.token.jwt' }),
      });
      assert.equal(exchange.status, 200);
      const token = extractCookieValue(exchange.headers.getSetCookie(), SESSION_COOKIE_NAME)!;
      const finish = () => h.app.request('/auth/one-tap/finish', {
        method: 'POST',
        headers: { Origin: PUBLIC_ORIGIN, 'x-one-tap-challenge': challengeId, Cookie: `${SESSION_COOKIE_NAME}=${token}; ${cookieName}=${ctxToken}` },
      });
      return { token, finish };
    };

    // The exchange alone grants nothing, so an unconfirmed session cannot sync.
    const confirmed = await signInExplicitly();
    assert.equal(await h.cache.get(amrSessionSyncQuotaKey(sha256Hex(confirmed.token), 1)), null);
    assertCompleted(await h.sync(confirmed.token), 'skipped');
    assert.equal((await confirmed.finish()).status, 204);
    assert.equal((await h.sync(confirmed.token)).headers.get('location'), HANDOFF_URL);
    // A repeated finish does not refill the quota.
    assert.equal((await confirmed.finish()).status, 204);
    assert.equal((await h.sync(confirmed.token)).headers.get('location'), HANDOFF_URL);
    assertCompleted(await h.sync(confirmed.token), 'skipped');

    // If finish never arrives, the confirmation marker lapsing (5 minutes) must not open the sync window.
    const unconfirmed = await signInExplicitly();
    mock.timers.tick(6 * 60_000);
    assertCompleted(await h.sync(unconfirmed.token), 'skipped');
    assert.equal(h.state.ticketCalls, 2);
  });

  it('serves an inert same-origin completion page', async () => {
    const h = createHarness();
    for (const [query, expected] of [['?result=rejected', 'rejected'], ['?result=<script>', 'skipped'], ['', 'skipped']] as const) {
      const res = await h.app.request(`${AMR_SESSION_COMPLETE_PATH}${query}`);
      assert.equal(res.status, 200);
      assertSyncHeaders(res);
      assert.match(res.headers.get('content-type') ?? '', /^text\/html/);
      const html = await res.text();
      assert.match(html, new RegExp(`data-result="${expected}"`));
      assert.doesNotMatch(html, /<script/);
    }
  });

  it('adds only the AMR API origin to the Studio frame-src when the sync is enabled', () => {
    const enabled = amrSessionSyncFrameOrigin(makeConfig());
    assert.equal(enabled, AMR_API_URL);
    assert.equal(amrSessionSyncFrameOrigin(makeConfig({ OPENDESIGN_ONE_TAP_INTERNAL_TOKEN: undefined })), null);
    assert.equal(amrSessionSyncFrameOrigin(makeConfig({ AUTH_MODE: 'dev' })), null);
    const frameSrc = (csp: string) => csp.split('; ').find((d) => d.startsWith('frame-src '))!;
    const base = frameSrc(buildStudioDocumentSecurityHeaders({ enforce: true })['Content-Security-Policy']!);
    const withSync = frameSrc(buildStudioDocumentSecurityHeaders({ enforce: true, amrSessionSyncOrigin: enabled })['Content-Security-Policy']!);
    assert.equal(withSync, `${base} ${AMR_API_URL}`);
  });

  it('keeps every /auth/amr-session/* response same-origin embeddable through the full API app', async () => {
    const runtimeRoot = await mkdtemp(path.join(os.tmpdir(), 'amr-session-sync-'));
    try {
      for (const configured of [true, false]) {
        const config = makeConfig(configured ? {} : { OPENDESIGN_ONE_TAP_INTERNAL_URL: undefined, OPENDESIGN_ONE_TAP_INTERNAL_TOKEN: undefined });
        const store = new InMemoryAuthStore();
        const cache = new InMemoryAuthCache();
        const amrIdentity = new AmrIdentityClient({
          apiUrl: AMR_API_URL, internalToken: INTERNAL_TOKEN, cache,
          ...(configured ? { oneTapApiUrl: AMR_INTERNAL_ONE_TAP_URL, oneTapInternalToken: ONE_TAP_INTERNAL_TOKEN } : {}),
          fetcher: (async () => new Response('Not Found', { status: 404 })) as typeof fetch,
        });
        const { app } = createApiApp({
          config, db: {} as Database, storage: {} as StoragePort, queues: {} as ApiQueuesPort, eventBus: {} as ApiEventBusPort,
          authStore: store, authCache: cache, amrIdentity, gateway: new MockModelGateway(), runtimeRoot,
        });
        const label = (what: string) => `${configured ? 'configured' : 'unconfigured'}: ${what}`;
        // The shell navigates the sync path without any query string.
        const sync = await app.request(AMR_SESSION_SYNC_PATH, { headers: IFRAME_HEADERS });
        assert.equal(sync.status, 302, label('sync'));
        assert.equal(sync.headers.get('location'), `${AMR_SESSION_COMPLETE_PATH}?result=skipped`, label('sync'));
        assertSyncHeaders(sync, label('sync'));
        for (const result of ['ok', 'skipped', 'rejected', 'unavailable', 'bogus']) {
          const res = await app.request(`${AMR_SESSION_COMPLETE_PATH}?result=${result}`, { headers: IFRAME_HEADERS });
          assert.equal(res.status, 200, label(result));
          assertSyncHeaders(res, label(`complete ${result}`));
        }
        const cases: Array<[string, string, number]> = [
          ['GET', '/auth/amr-session/unknown', 404],
          ['GET', '/auth/amr-session', 404],
          ['GET', '/auth/amr-session/sync/extra', 404],
          ['POST', AMR_SESSION_SYNC_PATH, 405],
          ['PUT', AMR_SESSION_COMPLETE_PATH, 405],
          ['DELETE', '/auth/amr-session/unknown', 404],
        ];
        for (const [method, url, status] of cases) {
          const res = await app.request(url, { method, headers: { ...IFRAME_HEADERS, Origin: PUBLIC_ORIGIN } });
          assert.equal(res.status, status, label(`${method} ${url}`));
          assertSyncHeaders(res, label(`${method} ${url}`));
        }
      }
    } finally {
      await rm(runtimeRoot, { recursive: true, force: true });
    }
  });
});
