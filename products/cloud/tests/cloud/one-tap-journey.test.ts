import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import {
  AmrIdentityClient,
  InMemoryAuthCache,
  InMemoryAuthStore,
  SESSION_COOKIE_NAME,
  oneTapChallengeCookieName,
  type AuthEnv,
} from '../../src/auth/index.ts';
import { createApiApp, type ApiEventBusPort, type ApiQueuesPort } from '../../src/entrypoints/api.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import { MockModelGateway } from '../../src/services/mock-model-adapter.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';

const PUBLIC_ORIGIN = 'https://app.open-design.ai';
const AMR_API_URL = 'https://amr-api.open-design.ai';
const AMR_ONE_TAP_URL = 'http://amr-api.internal.svc.cluster.local:8080';
const INTERNAL_TOKEN = 'test-internal-s2s-token';
const ONE_TAP_TOKEN = 'test-dedicated-onetap-s2s-token';
const ONE_TAP_ENDPOINT = 'api/internal/auth/one-tap/';
const IDENTITY_ENDPOINT = 'api/internal/identity/';
const IDENTITY_ORIGIN = `${AMR_API_URL}/${IDENTITY_ENDPOINT}`;
const TRACKING_ENV = {
  APP_TRACKING_ENABLED: '1', APP_POSTHOG_TOKEN: 'phc_test_fixture',
  APP_POSTHOG_HOST: 'https://us.i.posthog.com', APP_TRACKING_ENV: 'test',
  APP_TRACKING_TEST_RUN_ID: '44444444-4444-4444-8444-444444444444',
};

function makeConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({ NODE_ENV: 'test', WORKER_ROLE: 'api', APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
    AUTH_MODE: 'oidc', PAT_AUTH_ENABLED: 'true', OIDC_ISSUER: `${AMR_API_URL}/oauth`,
    OIDC_CLIENT_ID: 'openmotion-cloud-client', OIDC_CLIENT_SECRET: 'ephemeral-test-client-secret',
    SESSION_SECRET: '0'.repeat(32), MODEL_GATEWAY_MODE: 'mock', OPENDESIGN_API_URL: AMR_API_URL,
    OPENDESIGN_ONE_TAP_INTERNAL_URL: AMR_ONE_TAP_URL, OPENDESIGN_ONE_TAP_INTERNAL_TOKEN: ONE_TAP_TOKEN,
    OPENDESIGN_CONSOLE_URL: 'https://open-design.ai/cloud', OPENDESIGN_PRICING_URL: 'https://open-design.ai/pricing',
    OPENDESIGN_INTERNAL_API_TOKEN: INTERNAL_TOKEN, DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379', ...overrides });
}

function cookie(headers: string[], name: string): string | null {
  const found = headers.find(header => header.startsWith(`${name}=`));
  const match = found && new RegExp(`^${name}=([^;]*)`).exec(found);
  return match ? decodeURIComponent(match[1]) : null;
}

function sink() {
  const events: Array<{ event: string; properties: Record<string, unknown> }> = [];
  return { events, posthogFetch: async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { batch?: typeof events };
    events.push(...(body.batch ?? []));
    return Response.json({ status: 1 });
  } };
}

async function harness(configOverrides: Record<string, string | undefined> = {}, workspaceType: 'personal' | 'team' = 'personal') {
  const config = makeConfig(configOverrides);
  const store = new InMemoryAuthStore();
  const cache = new InMemoryAuthCache();
  let challengeSequence = 0;
  const attempts: string[] = [];
  const amrIdentity = new AmrIdentityClient({
    apiUrl: AMR_API_URL, internalToken: INTERNAL_TOKEN, oneTapApiUrl: AMR_ONE_TAP_URL,
    oneTapInternalToken: ONE_TAP_TOKEN, cache,
    fetcher: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
      if (url.endsWith(`${ONE_TAP_ENDPOINT}challenge`)) {
        attempts.push(String(body.attemptId));
        const id = ++challengeSequence;
        return Response.json({ challengeId: `challenge-${id}`, nonce: `nonce-${id}`, clientId: 'client', expiresAt: new Date(Date.now() + 60000).toISOString() });
      }
      if (url.endsWith(`${ONE_TAP_ENDPOINT}exchange`)) {
        return Response.json({ ok: true, authUserId: 'ba_journey', appUserId: 'usr_journey', email: 'journey@example.com', name: 'Journey User', image: null, isNewUser: false, planTier: 'free' });
      }
      if (url.startsWith(`${IDENTITY_ORIGIN}ba_journey`)) {
        return Response.json({ active: true, status: 'active', authUserId: 'ba_journey', appUserId: 'usr_journey', email: 'journey@example.com', name: 'Journey User', image: null,
          workspace: { workspaceId: 'ws_journey', workspaceName: 'Journey WS', workspaceType, workspaceMemberId: 'wm_journey', role: 'owner', lifecycleState: 'active', effectiveWriteAccess: 'writable' } });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch,
  });
  const tracking = sink();
  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-onetap-journey-'));
  await mkdir(path.join(tmpRoot, 'studio/build'), { recursive: true });
  await writeFile(path.join(tmpRoot, 'studio/build/index.html'), '<!doctype html><html><body>Studio</body></html>');
  const { app, cloudTracking } = createApiApp({ config, db: {} as Database, storage: {} as StoragePort,
    queues: {} as ApiQueuesPort, eventBus: {} as ApiEventBusPort, authStore: store, authCache: cache,
    amrIdentity, gateway: new MockModelGateway(), runtimeRoot: tmpRoot, trackingEnv: TRACKING_ENV,
    trackingOptions: { posthogFetch: tracking.posthogFetch } });
  return { app, config, store, cache, amrIdentity, tracking, cloudTracking, attempts, cleanup: async () => { await cloudTracking.shutdown({ timeoutMs: 2000 }); await rm(tmpRoot, { recursive: true, force: true }); } };
}

async function oneTapLogin(app: Hono<AuthEnv>, options: { attemptId?: string; headers?: Record<string, string>; query?: string; exchangeQuery?: string } = {}) {
  const challenge = await app.request(`/auth/one-tap/challenge${options.query ?? ''}`, { method: 'POST', headers: { Origin: PUBLIC_ORIGIN, 'content-type': 'application/json', ...options.headers }, body: JSON.stringify(options.attemptId === undefined ? {} : { attemptId: options.attemptId }) });
  assert.equal(challenge.status, 200);
  const { challengeId } = await challenge.json() as { challengeId: string };
  const challengeName = oneTapChallengeCookieName(challengeId);
  const challengeToken = cookie(challenge.headers.getSetCookie(), challengeName);
  const exchange = await app.request(`/auth/one-tap${options.exchangeQuery ?? options.query ?? ''}`, { method: 'POST', headers: { Origin: PUBLIC_ORIGIN, 'content-type': 'application/json', ...options.headers, Cookie: `${challengeName}=${challengeToken}` }, body: JSON.stringify({ challengeId, idToken: 'id-token' }) });
  assert.equal(exchange.status, 200);
  return { challenge, exchange, sessionToken: cookie(exchange.headers.getSetCookie(), SESSION_COOKIE_NAME) };
}

describe('One Tap auth journey instrumentation', () => {
  it('binds an opaque attempt ID to one journey across entry and session stages', async () => {
    const h = await harness();
    try {
      const result = await oneTapLogin(h.app as Hono<AuthEnv>, { attemptId: 'att-1' });
      assert.equal(result.challenge.headers.getSetCookie().length, 1);
      await h.cloudTracking.shutdown({ timeoutMs: 2000 });
      const stages = h.tracking.events.filter(event => event.event === 'auth_journey_stage_reached');
      assert.deepEqual(stages.map(event => event.properties.stage).sort(), ['entry_start', 'session_established']);
      const session = stages.find(event => event.properties.stage === 'session_established')!;
      assert.equal(session.properties.account_id, 'usr_journey');
      assert.equal(session.properties.distinct_id, 'usr_journey');
      assert.equal(session.properties.workspace_id, 'ws_journey');
      assert.equal(session.properties.workspace_type, 'personal');
      assert.equal(session.properties.is_internal, false);
      assert.doesNotMatch(JSON.stringify(stages), /journey@example\.com|"email"/i);
      assert.equal(new Set(stages.map(event => event.properties.journey_id)).size, 1);
      assert.deepEqual(stages.map(event => event.properties.attempt_id), ['att-1', 'att-1']);
      assert.deepEqual(stages.map(event => event.properties.transport), ['onetap', 'onetap']);
    } finally { await h.cleanup(); }
  });

  it('classifies a team member by email domain without sending their email', async () => {
    const h = await harness({ APP_TRACKING_INTERNAL_EMAIL_DOMAINS: 'example.com' }, 'team');
    try {
      await oneTapLogin(h.app as Hono<AuthEnv>);
      await h.cloudTracking.shutdown({ timeoutMs: 2000 });
      const session = h.tracking.events.find(e => e.event === 'auth_journey_stage_reached' && e.properties.stage === 'session_established');
      assert.ok(session);
      assert.equal(session.properties.workspace_type, 'team');
      assert.equal(session.properties.is_internal, true);
      assert.doesNotMatch(JSON.stringify(h.tracking.events), /journey@example\.com|"email"/i);
    } finally { await h.cleanup(); }
  });

  it('emits first_probe_succeeded once without a new marker cookie', async () => {
    const h = await harness();
    try {
      const result = await oneTapLogin(h.app as Hono<AuthEnv>, { attemptId: 'att-probe', headers: {
        'x-od-hook-id': 'hook-probe', 'x-od-entry-id': 'entry-probe', 'x-od-attempt-id': 'att-probe',
      } });
      const probeToken = cookie(result.exchange.headers.getSetCookie(), 'om_oidc_probe');
      assert.equal(probeToken, null);
      const html = await h.app.request('/', { headers: { Cookie: `${SESSION_COOKIE_NAME}=${result.sessionToken}` } });
      assert.equal(html.status, 200);
      await h.app.request('/auth/session', { headers: { Cookie: `${SESSION_COOKIE_NAME}=${result.sessionToken}` } });
      await h.cloudTracking.shutdown({ timeoutMs: 2000 });
      const probes = h.tracking.events.filter(event => event.event === 'auth_journey_stage_reached' && event.properties.stage === 'first_probe_succeeded');
      assert.equal(probes.length, 1);
      assert.equal(probes[0].properties.transport, 'onetap');
      const session = h.tracking.events.find(event => event.event === 'auth_journey_stage_reached' && event.properties.stage === 'session_established');
      assert.ok(session);
      for (const key of ['journey_id', 'hook_id', 'entry_id', 'attempt_id']) {
        assert.equal(probes[0].properties[key], session.properties[key]);
      }
    } finally { await h.cleanup(); }
  });

  it('leaves the first probe for a successful response after a workspace lookup fails', async t => {
    const h = await harness();
    try {
      const { sessionToken } = await oneTapLogin(h.app as Hono<AuthEnv>);
      const headers = { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` };
      const track = t.mock.method(h.cloudTracking, 'trackAuthJourneyStage');
      t.mock.method(h.store, 'listUserWorkspaces', async () => { throw new Error('Workspace lookup failed'); }, { times: 1 });
      const failed = await h.app.request('/auth/me', { headers });
      assert.equal(failed.status, 500);
      assert.equal(track.mock.callCount(), 0);
      const retry = await h.app.request('/auth/me', { headers });
      assert.equal(retry.status, 200);
      assert.equal(track.mock.callCount(), 1);
      assert.equal(track.mock.calls[0].arguments[1].stage, 'first_probe_succeeded');
    } finally { await h.cleanup(); }
  });

  it('uses a server-generated attempt ID when the challenge omits one', async () => {
    const h = await harness();
    try {
      await oneTapLogin(h.app as Hono<AuthEnv>);
      await h.cloudTracking.shutdown({ timeoutMs: 2000 });
      assert.match(h.attempts[0] ?? '', /^[a-f0-9-]{36}$/);
      const stages = h.tracking.events.filter(event => event.event === 'auth_journey_stage_reached');
      assert.equal(stages.length, 2);
      assert.equal(stages[0].properties.attempt_id, h.attempts[0]);
      assert.equal(stages[1].properties.attempt_id, h.attempts[0]);
    } finally { await h.cleanup(); }
  });

  it('drops email-shaped identifiers and honors an opt-out at exchange', async () => {
    const h = await harness();
    try {
      await oneTapLogin(h.app as Hono<AuthEnv>, { attemptId: 'visitor@example.test', exchangeQuery: '?tracking=off' });
      await h.cloudTracking.shutdown({ timeoutMs: 2000 });
      const stages = h.tracking.events.filter(event => event.event === 'auth_journey_stage_reached');
      assert.deepEqual(stages.map(event => event.properties.stage), ['entry_start']);
      assert.equal(stages[0].properties.attempt_id, undefined);
      assert.doesNotMatch(JSON.stringify(stages), /visitor@example|journey@example|Journey User|id-token/);
    } finally { await h.cleanup(); }
  });

  it('honors an opt-out at the first session probe without reporting it later', async () => {
    const h = await harness();
    try {
      const { sessionToken } = await oneTapLogin(h.app as Hono<AuthEnv>);
      const headers = { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` };
      for (const url of ['/auth/session?tracking=off', '/auth/session']) {
        const response = await h.app.request(url, { headers });
        assert.equal(response.status, 200);
        assert.equal((await response.json()).authenticated, true);
      }
      await h.cloudTracking.shutdown({ timeoutMs: 2000 });
      const stages = h.tracking.events.filter(event => event.event === 'auth_journey_stage_reached');
      assert.deepEqual(stages.map(event => event.properties.stage), ['entry_start', 'session_established']);
    } finally { await h.cleanup(); }
  });

  for (const [label, headers, query] of [
    ['tracking=off', {}, '?tracking=off'],
    ['DNT', { dnt: '1' }, ''],
    ['GPC', { 'sec-gpc': '1' }, ''],
  ] as const) {
    it(`signs in without journey records or events under ${label}`, async t => {
      const h = await harness();
      try {
        const writes = t.mock.method(h.cache, 'set');
        const result = await oneTapLogin(h.app as Hono<AuthEnv>, { attemptId: 'att-suppressed', headers, query });
        assert.equal(writes.mock.calls.some(call => call.arguments[0].startsWith('om:journey:')), false);
        const response = await h.app.request('/auth/session' + query, {
          headers: { ...headers, Cookie: `${SESSION_COOKIE_NAME}=${result.sessionToken}` },
        });
        assert.equal(response.status, 200);
        assert.equal((await response.json()).authenticated, true);
        await h.cloudTracking.shutdown({ timeoutMs: 2000 });
        assert.equal(result.sessionToken !== null, true);
        assert.equal(h.tracking.events.some(event => event.event === 'auth_journey_stage_reached'), false);
        assert.equal(result.exchange.headers.getSetCookie().some(value => value.startsWith('om_oidc_probe=')), false);
      } finally { await h.cleanup(); }
    });
  }
});
