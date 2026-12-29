import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { Hono } from 'hono';
import { AmrIdentityClient } from '../../src/auth/amr-identity.ts';
import { isSafeOpenDesignHandoffUrl } from '../../src/auth/desktop-handoff.ts';
import type { AuthEnv } from '../../src/auth/middleware.ts';
import { createAuthRoutes } from '../../src/auth/routes.ts';
import {
  createBrowserSession,
  oneTapSessionProofCacheKey,
  SESSION_COOKIE_NAME,
} from '../../src/auth/session.ts';
import { InMemoryAuthCache, InMemoryAuthStore } from '../../src/auth/store.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { renderPrometheusMetrics, resetMetricsForTests } from '../../src/observability/metrics.ts';

const PUBLIC_ORIGIN = 'https://apps.example.test';
const INTERNAL_AMR_URL = 'http://amr-api.internal.svc.cluster.local:18080';
const EMBEDDED_AMR_ORIGIN = 'https://lane-amr-api.example.test';
const CONSOLE_URL = 'https://lane-console.example.test';

function makeConfig(overrides: Record<string, string | undefined> = {}) {
  return parseConfig({
    NODE_ENV: 'test',
    AUTH_MODE: 'oidc',
    APP_PRODUCT: 'opengame',
    APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
    PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test',
    STUDIO_CSP_ENFORCE: 'true',
    OIDC_ISSUER: EMBEDDED_AMR_ORIGIN,
    OIDC_CLIENT_ID: 'opengame-test',
    SESSION_SECRET: 's'.repeat(32),
    OPENDESIGN_API_URL: INTERNAL_AMR_URL,
    OPENDESIGN_CONSOLE_URL: CONSOLE_URL,
    OPENDESIGN_INTERNAL_API_TOKEN: 'i'.repeat(32),
    OPENDESIGN_ONE_TAP_INTERNAL_URL: INTERNAL_AMR_URL,
    OPENDESIGN_ONE_TAP_INTERNAL_TOKEN: 'o'.repeat(32),
    OPENGAME_INTERNAL_API_TOKEN: 'p'.repeat(32),
    AMR_EMBEDDED_AUTH_ENABLED: 'true',
    AMR_EMBEDDED_AUTH_ORIGIN: EMBEDDED_AMR_ORIGIN,
    AMR_EMBEDDED_AUTH_CLIENT_ID: 'embedded-client',
    AMR_EMBEDDED_AUTH_CLIENT_SECRET: 'e'.repeat(32),
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://localhost/fixture',
    REDIS_URL: 'redis://localhost:6379',
    ...overrides,
  });
}

beforeEach(() => {
  resetMetricsForTests();
});

describe('OPEND-8253 /auth/upgrade-handoff 503 root-cause fixes and first-stage failure observability', () => {
  it('accepts AMR handoff URLs on AMR_EMBEDDED_AUTH_ORIGIN even when OPENDESIGN_API_URL is an internal cluster URL', () => {
    const cfg = makeConfig();
    assert.equal(
      isSafeOpenDesignHandoffUrl(`${EMBEDDED_AMR_ORIGIN}/api/auth/one-tap/handoff?ticket=oth_123`, cfg),
      true,
    );
    assert.equal(
      isSafeOpenDesignHandoffUrl('https://evil.example.test/api/auth/one-tap/handoff?ticket=oth_123', cfg),
      false,
    );
  });

  it('recovers from a single transient 503 on handoff-ticket via 1 bounded retry and redirects cleanly with zero 503', async () => {
    const cfg = makeConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const projected = await store.projectAmrUserAndWorkspace({
      oidcSub: 'ba_signup_1',
      appUserId: 'usr_signup_1',
      email: 'new-signup@example.test',
      displayName: 'New Signup',
      externalWorkspaceId: 'ws_signup_a',
      workspaceName: 'Workspace A',
      workspaceType: 'personal',
      role: 'owner',
    });
    const session = await createBrowserSession(store, {
      userId: projected.user.id,
      workspaceId: projected.workspace.id,
    });
    await cache.set(oneTapSessionProofCacheKey(session.tokenHash), 'proof_from_complete', 3600);

    let ticketCalls = 0;
    const amrIdentity = new AmrIdentityClient({
      apiUrl: INTERNAL_AMR_URL,
      internalToken: cfg.OPENDESIGN_INTERNAL_API_TOKEN!,
      oneTapApiUrl: INTERNAL_AMR_URL,
      oneTapInternalToken: cfg.OPENDESIGN_ONE_TAP_INTERNAL_TOKEN!,
      cache,
      transientRetryDelayMs: 0,
      fetcher: (async (input) => {
        const url = new URL(String(input));
        if (url.pathname.startsWith('/api/internal/identity/')) {
          return Response.json({
            active: true,
            status: 'active',
            authUserId: 'ba_signup_1',
            appUserId: 'usr_signup_1',
            email: 'new-signup@example.test',
            name: 'New Signup',
            image: null,
            workspace: {
              workspaceId: 'ws_signup_a',
              workspaceName: 'Workspace A',
              workspaceType: 'personal',
              workspaceMemberId: 'mem_a',
              role: 'owner',
              lifecycleState: 'active',
              effectiveWriteAccess: 'writable',
            },
          });
        }
        if (url.pathname === '/api/internal/auth/one-tap/handoff-ticket') {
          ticketCalls += 1;
          if (ticketCalls === 1) {
            return new Response('Bad Gateway', { status: 502 });
          }
          return Response.json({
            ticket: 'oth_recovered',
            handoffUrl: `${EMBEDDED_AMR_ORIGIN}/api/auth/one-tap/handoff?ticket=oth_recovered`,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          });
        }
        return new Response('Not Found', { status: 404 });
      }) as typeof fetch,
    });

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config: cfg, store, cache, amrIdentity }));

    const res = await app.request(
      '/auth/upgrade-handoff?targetPath=%2Fdashboard&billing=plan&expectedExternalWorkspaceId=ws_signup_a',
      { headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}`, Accept: 'text/html' } },
    );
    assert.equal(res.status, 302);
    assert.equal(ticketCalls, 2);
    assert.equal(
      res.headers.get('location'),
      `${EMBEDDED_AMR_ORIGIN}/api/auth/one-tap/handoff?ticket=oth_recovered`,
    );
    const metrics = await renderPrometheusMetrics();
    assert.doesNotMatch(metrics, /opengame_upgrade_handoff_failures_total\{/);
  });

  it('returns deterministic non-503 responses for workspace_not_found (404) and CHALLENGE_INVALID (400/403) without billingReturnTo', async () => {
    const cfg = makeConfig({ OPENDESIGN_BILLING_RETURN_ENABLED: 'false' });
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const projected = await store.projectAmrUserAndWorkspace({
      oidcSub: 'ba_det_1',
      appUserId: 'usr_det_1',
      email: 'det@example.test',
      displayName: 'Det User',
      externalWorkspaceId: 'ws_removed',
      workspaceName: 'Removed WS',
      workspaceType: 'team',
      role: 'editor',
    });
    const session = await createBrowserSession(store, {
      userId: projected.user.id,
      workspaceId: projected.workspace.id,
    });
    await cache.set(oneTapSessionProofCacheKey(session.tokenHash), 'proof_det', 3600);

    let mode: 'workspace_not_found' | 'challenge_400' = 'workspace_not_found';
    let ticketCalls = 0;
    const amrIdentity = new AmrIdentityClient({
      apiUrl: INTERNAL_AMR_URL,
      internalToken: cfg.OPENDESIGN_INTERNAL_API_TOKEN!,
      oneTapApiUrl: INTERNAL_AMR_URL,
      oneTapInternalToken: cfg.OPENDESIGN_ONE_TAP_INTERNAL_TOKEN!,
      cache,
      transientRetryDelayMs: 0,
      fetcher: (async (input) => {
        const url = new URL(String(input));
        if (url.pathname.startsWith('/api/internal/identity/')) {
          if (mode === 'workspace_not_found') {
            return Response.json({ error: 'workspace_not_found', code: 'WORKSPACE_NOT_FOUND' }, { status: 404 });
          }
          return Response.json({
            active: true,
            status: 'active',
            authUserId: 'ba_det_1',
            appUserId: 'usr_det_1',
            email: 'det@example.test',
            name: 'Det User',
            image: null,
            workspace: {
              workspaceId: 'ws_removed',
              workspaceName: 'Removed WS',
              workspaceType: 'team',
              workspaceMemberId: 'mem_r',
              role: 'member',
              lifecycleState: 'active',
              effectiveWriteAccess: 'writable',
            },
          });
        }
        if (url.pathname === '/api/internal/auth/one-tap/handoff-ticket') {
          ticketCalls += 1;
          return Response.json({ code: 'CHALLENGE_INVALID', message: 'Invalid targetPath.' }, { status: 400 });
        }
        return new Response('Not Found', { status: 404 });
      }) as typeof fetch,
    });

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config: cfg, store, cache, amrIdentity }));

    // 1. workspace_not_found maps to 403 WORKSPACE_FORBIDDEN (never 503).
    const wsRes = await app.request('/auth/upgrade-handoff?targetPath=%2Fdashboard&billing=plan', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}`, Accept: 'application/json' },
    });
    assert.equal(wsRes.status, 403);
    assert.equal(((await wsRes.json()) as { code: string }).code, 'WORKSPACE_FORBIDDEN');

    // 2. CHALLENGE_INVALID 400 without billingReturnTo maps to 400 (never 503 and never retried).
    mode = 'challenge_400';
    const badTarget = await app.request('/auth/upgrade-handoff?targetPath=%2Fpricing', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}`, Accept: 'application/json' },
    });
    assert.equal(badTarget.status, 400);
    assert.equal(ticketCalls, 1);

    const metrics = await renderPrometheusMetrics();
    assert.match(metrics, /opengame_upgrade_handoff_failures_total\{stage="workspace_not_found",kind="raw_error",status="403"\} 1/);
    assert.match(metrics, /opengame_upgrade_handoff_failures_total\{stage="handoff_ticket",kind="raw_error",status="400"\} 1/);
  });

  it('records only the first failure stage on raw 503 errors and separates subsequent unavailable=1 error-page redisplays', async () => {
    const cfg = makeConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const projected = await store.projectAmrUserAndWorkspace({
      oidcSub: 'ba_obs_1',
      appUserId: 'usr_obs_1',
      email: 'obs@example.test',
      displayName: 'Obs User',
      externalWorkspaceId: 'ws_obs_1',
      workspaceName: 'Obs WS',
      workspaceType: 'personal',
      role: 'owner',
    });
    const session = await createBrowserSession(store, {
      userId: projected.user.id,
      workspaceId: projected.workspace.id,
    });
    await cache.set(oneTapSessionProofCacheKey(session.tokenHash), 'proof_obs', 3600);

    const amrIdentity = new AmrIdentityClient({
      apiUrl: INTERNAL_AMR_URL,
      internalToken: cfg.OPENDESIGN_INTERNAL_API_TOKEN!,
      oneTapApiUrl: INTERNAL_AMR_URL,
      oneTapInternalToken: cfg.OPENDESIGN_ONE_TAP_INTERNAL_TOKEN!,
      cache,
      transientRetryDelayMs: 0,
      fetcher: (async (input) => {
        const url = new URL(String(input));
        if (url.pathname.startsWith('/api/internal/identity/')) {
          return Response.json({
            active: true,
            status: 'active',
            authUserId: 'ba_obs_1',
            appUserId: 'usr_obs_1',
            email: 'obs@example.test',
            name: 'Obs User',
            image: null,
            workspace: {
              workspaceId: 'ws_obs_1',
              workspaceName: 'Obs WS',
              workspaceType: 'personal',
              workspaceMemberId: 'mem_o',
              role: 'owner',
              lifecycleState: 'active',
              effectiveWriteAccess: 'writable',
            },
          });
        }
        return Response.json({ code: 'AUTH_UNAVAILABLE', message: 'AMR down' }, { status: 503 });
      }) as typeof fetch,
    });

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config: cfg, store, cache, amrIdentity }));
    const headers = { Cookie: `${SESSION_COOKIE_NAME}=${session.token}`, Accept: 'text/html' };

    // Initial failing request -> 303 redirect, records 1 raw_error at handoff_ticket.
    const initial = await app.request('/auth/upgrade-handoff?targetPath=%2Fdashboard&billing=plan', { headers });
    assert.equal(initial.status, 303);
    const boundErrorPage = initial.headers.get('location')!;
    assert.match(boundErrorPage, /unavailable=1/);

    // Browser renders the bound 503 page and reloads it twice -> 3 error_page_redisplay, STILL only 1 raw_error!
    for (let i = 0; i < 3; i += 1) {
      const display = await app.request(boundErrorPage, { headers });
      assert.equal(display.status, 503);
    }

    const metrics = await renderPrometheusMetrics();
    assert.match(metrics, /opengame_upgrade_handoff_failures_total\{stage="handoff_ticket",kind="raw_error",status="503"\} 1/);
    assert.match(
      metrics,
      /opengame_upgrade_handoff_failures_total\{stage="unavailable_redisplay",kind="error_page_redisplay",status="503"\} 3/,
    );
  });

  it('safely rejects wrong-account, expired-proof, and cancelled requireAuth sign-ins without 503 or redirect loops', async () => {
    const cfg = makeConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const projected = await store.projectAmrUserAndWorkspace({
      oidcSub: 'ba_neg_1',
      appUserId: 'usr_neg_1',
      email: 'neg@example.test',
      displayName: 'Neg User',
      externalWorkspaceId: 'ws_neg_1',
      workspaceName: 'Neg WS',
      workspaceType: 'personal',
      role: 'owner',
    });
    const session = await createBrowserSession(store, {
      userId: projected.user.id,
      workspaceId: projected.workspace.id,
    });
    await cache.set(oneTapSessionProofCacheKey(session.tokenHash), 'expired_proof', 3600);

    const amrIdentity = new AmrIdentityClient({
      apiUrl: INTERNAL_AMR_URL,
      internalToken: cfg.OPENDESIGN_INTERNAL_API_TOKEN!,
      oneTapApiUrl: INTERNAL_AMR_URL,
      oneTapInternalToken: cfg.OPENDESIGN_ONE_TAP_INTERNAL_TOKEN!,
      cache,
      transientRetryDelayMs: 0,
      fetcher: (async (input) => {
        const url = new URL(String(input));
        if (url.pathname.startsWith('/api/internal/identity/')) {
          return Response.json({
            active: true,
            status: 'active',
            authUserId: 'ba_neg_1',
            appUserId: 'usr_neg_1',
            email: 'neg@example.test',
            name: 'Neg User',
            image: null,
            workspace: {
              workspaceId: 'ws_neg_1',
              workspaceName: 'Neg WS',
              workspaceType: 'personal',
              workspaceMemberId: 'mem_n',
              role: 'owner',
              lifecycleState: 'active',
              effectiveWriteAccess: 'writable',
            },
          });
        }
        return Response.json({ code: 'SESSION_PROOF_INVALID', message: 'Expired proof.' }, { status: 401 });
      }) as typeof fetch,
    });

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config: cfg, store, cache, amrIdentity }));
    const cookie = `${SESSION_COOKIE_NAME}=${session.token}`;

    // Wrong account expectation -> 409 ACCOUNT_MISMATCH
    const wrongAcct = await app.request('/auth/upgrade-handoff?expectedAppUserId=usr_other', {
      headers: { Cookie: cookie, Accept: 'application/json' },
    });
    assert.equal(wrongAcct.status, 409);

    // Cancelled requireAuth -> 401 (no redirect loop)
    const cancelled = await app.request('/auth/upgrade-handoff?requireAuth=1&auth_cancelled=1', {
      headers: { Cookie: cookie, Accept: 'text/html' },
    });
    assert.equal(cancelled.status, 401);

    // Expired session proof -> 401 REAUTH_REQUIRED and clears stale proof from cache
    const expiredProof = await app.request('/auth/upgrade-handoff?targetPath=%2Fdashboard&billing=plan', {
      headers: { Cookie: cookie, Accept: 'application/json' },
    });
    assert.equal(expiredProof.status, 401);
    assert.equal(await cache.get(oneTapSessionProofCacheKey(session.tokenHash)), null);
  });

  it('retries real transient HTTP 503 handoff-ticket responses (JSON and plain text) once, while failing fast on ONE_TAP_UNAVAILABLE', async () => {
    const cfg = makeConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const projected = await store.projectAmrUserAndWorkspace({
      oidcSub: 'ba_503_retry_1',
      appUserId: 'usr_503_retry_1',
      email: 'retry-503@example.test',
      displayName: 'Retry 503 User',
      externalWorkspaceId: 'ws_503_retry_a',
      workspaceName: 'Workspace Retry 503',
      workspaceType: 'personal',
      role: 'owner',
    });
    const session = await createBrowserSession(store, {
      userId: projected.user.id,
      workspaceId: projected.workspace.id,
    });
    await cache.set(oneTapSessionProofCacheKey(session.tokenHash), 'proof_503_retry', 3600);

    const runScenario = async (firstResponse: () => Response) => {
      resetMetricsForTests();
      let ticketCalls = 0;
      const amrIdentity = new AmrIdentityClient({
        apiUrl: INTERNAL_AMR_URL,
        internalToken: cfg.OPENDESIGN_INTERNAL_API_TOKEN!,
        oneTapApiUrl: INTERNAL_AMR_URL,
        oneTapInternalToken: cfg.OPENDESIGN_ONE_TAP_INTERNAL_TOKEN!,
        cache,
        transientRetryDelayMs: 0,
        fetcher: (async (input) => {
          const url = new URL(String(input));
          if (url.pathname.startsWith('/api/internal/identity/')) {
            return Response.json({
              active: true,
              status: 'active',
              authUserId: 'ba_503_retry_1',
              appUserId: 'usr_503_retry_1',
              email: 'retry-503@example.test',
              name: 'Retry 503 User',
              image: null,
              workspace: {
                workspaceId: 'ws_503_retry_a',
                workspaceName: 'Workspace Retry 503',
                workspaceType: 'personal',
                workspaceMemberId: 'mem_r',
                role: 'owner',
                lifecycleState: 'active',
                effectiveWriteAccess: 'writable',
              },
            });
          }
          if (url.pathname === '/api/internal/auth/one-tap/handoff-ticket') {
            ticketCalls += 1;
            if (ticketCalls === 1) return firstResponse();
            return Response.json({
              ticket: 'oth_503_recovered',
              handoffUrl: `${EMBEDDED_AMR_ORIGIN}/api/auth/one-tap/handoff?ticket=oth_503_recovered`,
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            });
          }
          return new Response('Not Found', { status: 404 });
        }) as typeof fetch,
      });
      const app = new Hono<AuthEnv>();
      app.route('/', createAuthRoutes({ config: cfg, store, cache, amrIdentity }));
      const res = await app.request(
        '/auth/upgrade-handoff?targetPath=%2Fdashboard&billing=plan&expectedExternalWorkspaceId=ws_503_retry_a',
        { headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}`, Accept: 'text/html' } },
      );
      return { res, ticketCalls, metrics: await renderPrometheusMetrics() };
    };

    // 1. JSON 503 AUTH_UNAVAILABLE -> 1 bounded retry -> 302 success with zero failure metrics.
    const json503 = await runScenario(() =>
      Response.json({ code: 'AUTH_UNAVAILABLE', message: 'Upstream temporarily busy' }, { status: 503 }),
    );
    assert.equal(json503.res.status, 302);
    assert.equal(json503.ticketCalls, 2);
    assert.equal(
      json503.res.headers.get('location'),
      `${EMBEDDED_AMR_ORIGIN}/api/auth/one-tap/handoff?ticket=oth_503_recovered`,
    );
    assert.doesNotMatch(json503.metrics, /opengame_upgrade_handoff_failures_total\{/);

    // 2. Non-JSON/proxy 503 Service Unavailable -> 1 bounded retry -> 302 success with zero failure metrics.
    const text503 = await runScenario(() => new Response('Service Unavailable', { status: 503 }));
    assert.equal(text503.res.status, 302);
    assert.equal(text503.ticketCalls, 2);
    assert.doesNotMatch(text503.metrics, /opengame_upgrade_handoff_failures_total\{/);

    // 3. Explicit ONE_TAP_UNAVAILABLE (disabled feature) -> fail fast in 1 attempt without retrying.
    const disabled503 = await runScenario(() =>
      Response.json({ code: 'ONE_TAP_UNAVAILABLE', message: 'One Tap disabled' }, { status: 503 }),
    );
    assert.equal(disabled503.res.status, 303);
    assert.equal(disabled503.ticketCalls, 1);
    assert.match(
      disabled503.metrics,
      /opengame_upgrade_handoff_failures_total\{stage="handoff_ticket",kind="raw_error",status="503"\} 1/,
    );
  });
});
