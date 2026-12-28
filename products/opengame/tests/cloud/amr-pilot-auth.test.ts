import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import {
  createPilotAuthorization,
  PILOT_GRANT_MIN_RENEW_INTERVAL_MS,
  PILOT_GRANT_RENEW_FRACTION,
  PILOT_GRANT_RETRY_INTERVAL_MS,
  type PilotAuthorizationTimerHandle,
  type PilotAuthorizationTimers,
} from '../../gateway/cloud/pilot/authorization.ts';
import { AmrPilotAuthClient, AmrPilotAuthError, amrPilotAuthFromConfig, type AmrPilotIdentity } from '../../src/auth/amr-pilot-auth.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { amrPilotSessionCacheKey } from '../../src/auth/session.ts';
import { amrPilotSession } from '../../src/entrypoints/api.ts';

const baseUrl = 'https://amr.example.test';
const serviceToken = 'dummy-service-token-'.repeat(2);
const identity = { actor: 'amr-actor', workspace: 'amr-workspace' };
const grant = { ...identity, id: 'grant-1', token: `amr-grant-${'x'.repeat(43)}`, expires: '9999-01-01T00:00:00Z' };

class FakeScheduler {
  nowMs: number;
  private nextId = 1;
  private readonly entries = new Map<number, { at: number; callback: () => void; unrefCount: number }>();
  scheduledDelays: number[] = [];
  unrefCalls = 0;

  constructor(startMs = Date.parse('2026-12-03T10:00:00Z')) {
    this.nowMs = startMs;
  }

  readonly now = () => this.nowMs;

  readonly timers: PilotAuthorizationTimers = {
    setTimeout: (callback: () => void, ms: number): PilotAuthorizationTimerHandle => {
      const id = this.nextId++;
      const entry = { at: this.nowMs + Math.max(0, ms), callback, unrefCount: 0 };
      this.entries.set(id, entry);
      this.scheduledDelays.push(ms);
      return {
        unref: () => {
          entry.unrefCount += 1;
          this.unrefCalls += 1;
        },
        // Keep handle identity private while letting clearTimeout locate the entry.
        [handleId]: id,
      } as PilotAuthorizationTimerHandle;
    },
    clearTimeout: (handle: PilotAuthorizationTimerHandle) => {
      const id = (handle as Record<symbol, number>)[handleId];
      this.entries.delete(id);
    },
  };

  get pendingCount(): number {
    return this.entries.size;
  }

  async flushMicrotasks(): Promise<void> {
    for (let i = 0; i < 4; i += 1) {
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  }

  async advanceBy(ms: number): Promise<void> {
    const target = this.nowMs + ms;
    for (;;) {
      let nextId: number | undefined;
      let nextAt = Infinity;
      for (const [id, entry] of this.entries) {
        if (entry.at <= target && entry.at < nextAt) {
          nextAt = entry.at;
          nextId = id;
        }
      }
      if (nextId === undefined) break;
      const entry = this.entries.get(nextId)!;
      this.entries.delete(nextId);
      this.nowMs = entry.at;
      entry.callback();
      await this.flushMicrotasks();
    }
    this.nowMs = target;
    await this.flushMicrotasks();
  }
}

const handleId = Symbol('fakeTimerHandleId');

async function startPilotStub(): Promise<{
  server: Server;
  url: string;
  authorizations: (string | undefined)[];
  close(): Promise<void>;
}> {
  const authorizations: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    authorizations.push(req.headers.authorization);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ models: [{ provider: 'vela', id: 'model-a', label: 'Model A', default: true }] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    server,
    url: `http://127.0.0.1:${port}`,
    authorizations,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

test('Pilot authorization configuration validates the service token and uses the OpenDesign URL fallback', () => {
  const env = { DATABASE_URL: 'postgres://localhost/test', REDIS_URL: 'redis://localhost', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock' };
  assert.equal(amrPilotAuthFromConfig(parseConfig(env)), undefined);
  assert.throws(() => parseConfig({ ...env, OPENGAME_INTERNAL_API_TOKEN: 'short' }), /OPENGAME_INTERNAL_API_TOKEN/);
  const config = parseConfig({ ...env, OPENGAME_INTERNAL_API_TOKEN: serviceToken, OPENDESIGN_API_URL: baseUrl });
  assert.equal(config.AMR_API_INTERNAL_URL, baseUrl);
  assert.ok(amrPilotAuthFromConfig(config));
});

test('Pilot grant issuance and revocation use the AMR contract', async () => {
  const calls: unknown[] = [];
  const auth = new AmrPilotAuthClient({
    baseUrl, serviceToken,
    fetch: async (url, init) => {
      assert.equal(new Headers(init?.headers).get('x-opengame-service-token'), serviceToken);
      assert.equal(init?.redirect, 'error');
      calls.push([String(url), init?.method, JSON.parse(String(init?.body))]);
      return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json(grant, { status: 201 });
    },
  });
  assert.deepEqual(await auth.issuePilotGrant(identity), grant);
  await auth.revokePilotGrant(grant);
  assert.deepEqual(calls, [
    [`${baseUrl}/api/internal/pilot/authorizations`, 'POST', identity],
    [`${baseUrl}/api/internal/pilot/authorizations/grant-1`, 'DELETE', { actor: identity.actor }],
  ]);
});

test('Pilot errors report structured failures without exposing tokens from the response', async () => {
  const auth = new AmrPilotAuthClient({
    baseUrl, serviceToken,
    fetch: async () => Response.json({ token: grant.token, error: serviceToken }, { status: 503 }),
  });
  await assert.rejects(auth.issuePilotGrant(identity), error => {
    assert.ok(error instanceof AmrPilotAuthError);
    assert.equal(error.operation, 'issue-grant');
    assert.equal(error.code, 'unexpected_status');
    assert.equal(error.status, 503);
    assert.ok(!error.message.includes(serviceToken) && !error.message.includes(grant.token));
    return true;
  });
});


test('Pilot authorization aborts a timed-out AMR request', async () => {
  const auth = new AmrPilotAuthClient({
    baseUrl, serviceToken, timeoutMs: 10,
    fetch: async (_url, init) => {
      await delay(1_000, undefined, { signal: init?.signal ?? undefined });
      return Response.json(grant, { status: 201 });
    },
  });
  await assert.rejects(auth.issuePilotGrant(identity), {
    name: 'AmrPilotAuthError', operation: 'issue-grant', code: 'request_failed',
  });
});

test('Pilot grant renewal uses the AMR contract and URL-encodes the grant ID', async () => {
  const nowMs = Date.parse('2026-12-03T10:05:00Z');
  const renewedExpires = '2026-12-03T10:15:00Z';
  const calls: Array<{ url: string; method?: string; contentType: string | null; body: unknown }> = [];
  const auth = new AmrPilotAuthClient({
    baseUrl,
    serviceToken,
    now: () => nowMs,
    fetch: async (url, init) => {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('x-opengame-service-token'), serviceToken);
      assert.equal(init?.redirect, 'error');
      calls.push({
        url: String(url),
        method: init?.method,
        contentType: headers.get('content-type'),
        body: JSON.parse(String(init?.body)),
      });
      if (String(url).includes('grant%2Fwith%3Fchars')) {
        return Response.json({ error: 'authorization_not_found' }, { status: 404 });
      }
      return Response.json({ id: grant.id, actor: grant.actor, workspace: grant.workspace, expires: renewedExpires }, { status: 200 });
    },
  });

  const renewed = await auth.renewPilotGrant(grant);
  assert.deepEqual(renewed, {
    id: grant.id,
    actor: grant.actor,
    workspace: grant.workspace,
    expires: renewedExpires,
  });

  await assert.rejects(
    auth.renewPilotGrant({ id: 'grant/with?chars', actor: grant.actor, workspace: grant.workspace }),
    (error: unknown) => error instanceof AmrPilotAuthError && error.operation === 'renew-grant' && error.status === 404,
  );

  assert.deepEqual(calls, [
    {
      url: `${baseUrl}/api/internal/pilot/authorizations/grant-1/renew`,
      method: 'POST',
      contentType: 'application/json',
      body: { actor: grant.actor },
    },
    {
      url: `${baseUrl}/api/internal/pilot/authorizations/grant%2Fwith%3Fchars/renew`,
      method: 'POST',
      contentType: 'application/json',
      body: { actor: grant.actor },
    },
  ]);
});

test('Pilot grant renewal rejects mismatched fields or non-future expiry as invalid_response without revoking', async () => {
  const nowMs = Date.parse('2026-12-03T10:05:00Z');
  const validFuture = '2026-12-03T10:15:00Z';
  const badResponses: Array<{ label: string; response: () => Response }> = [
    { label: 'mismatched id', response: () => Response.json({ id: 'grant-other', actor: grant.actor, workspace: grant.workspace, expires: validFuture }) },
    { label: 'mismatched actor', response: () => Response.json({ id: grant.id, actor: 'other-actor', workspace: grant.workspace, expires: validFuture }) },
    { label: 'mismatched workspace', response: () => Response.json({ id: grant.id, actor: grant.actor, workspace: 'other-workspace', expires: validFuture }) },
    { label: 'expires equals now', response: () => Response.json({ id: grant.id, actor: grant.actor, workspace: grant.workspace, expires: '2026-12-03T10:05:00Z' }) },
    { label: 'expires in the past', response: () => Response.json({ id: grant.id, actor: grant.actor, workspace: grant.workspace, expires: '2026-12-03T10:04:59Z' }) },
    { label: 'malformed JSON', response: () => new Response('not-json', { status: 200 }) },
  ];

  for (const { label, response } of badResponses) {
    const methods: string[] = [];
    const auth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      now: () => nowMs,
      fetch: async (_url, init) => {
        methods.push(init?.method ?? '');
        return response();
      },
    });
    await assert.rejects(auth.renewPilotGrant(grant), (error: unknown) => {
      assert.ok(error instanceof AmrPilotAuthError, label);
      assert.equal(error.operation, 'renew-grant', label);
      assert.equal(error.code, 'invalid_response', label);
      assert.equal(error.status, 200, label);
      assert.equal(error.rejected, false, label);
      assert.equal(error.retryable, true, label);
      assert.ok(!error.message.includes(serviceToken) && !error.message.includes(grant.token), label);
      return true;
    });
    assert.deepEqual(methods, ['POST'], `${label}: renewal must not revoke the active grant`);
  }
});

test('Pilot grant renewal distinguishes 4xx rejections from retryable failures without exposing tokens', async () => {
  for (const status of [400, 401, 403, 404, 409]) {
    const auth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      fetch: async () => Response.json({ token: grant.token, serviceToken }, { status }),
    });
    await assert.rejects(auth.renewPilotGrant(grant), (error: unknown) => {
      assert.ok(error instanceof AmrPilotAuthError, `HTTP ${status}`);
      assert.equal(error.operation, 'renew-grant', `HTTP ${status}`);
      assert.equal(error.code, 'unexpected_status', `HTTP ${status}`);
      assert.equal(error.status, status, `HTTP ${status}`);
      assert.equal(error.rejected, true, `HTTP ${status}`);
      assert.equal(error.retryable, false, `HTTP ${status}`);
      assert.ok(!error.message.includes(serviceToken) && !error.message.includes(grant.token), `HTTP ${status}`);
      return true;
    });
  }

  for (const status of [500, 503]) {
    const auth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      fetch: async () => Response.json({ token: grant.token, serviceToken }, { status }),
    });
    await assert.rejects(auth.renewPilotGrant(grant), (error: unknown) => {
      assert.ok(error instanceof AmrPilotAuthError, `HTTP ${status}`);
      assert.equal(error.operation, 'renew-grant', `HTTP ${status}`);
      assert.equal(error.code, 'unexpected_status', `HTTP ${status}`);
      assert.equal(error.status, status, `HTTP ${status}`);
      assert.equal(error.rejected, false, `HTTP ${status}`);
      assert.equal(error.retryable, true, `HTTP ${status}`);
      assert.ok(!error.message.includes(serviceToken) && !error.message.includes(grant.token), `HTTP ${status}`);
      return true;
    });
  }

  const networkAuth = new AmrPilotAuthClient({
    baseUrl,
    serviceToken,
    fetch: async () => { throw new Error(`failed with ${grant.token} and ${serviceToken}`); },
  });
  await assert.rejects(networkAuth.renewPilotGrant(grant), (error: unknown) => {
    assert.ok(error instanceof AmrPilotAuthError);
    assert.equal(error.operation, 'renew-grant');
    assert.equal(error.code, 'request_failed');
    assert.equal(error.status, undefined);
    assert.equal(error.rejected, false);
    assert.equal(error.retryable, true);
    assert.ok(!error.message.includes(serviceToken) && !error.message.includes(grant.token));
    return true;
  });

  const timeoutAuth = new AmrPilotAuthClient({
    baseUrl,
    serviceToken,
    timeoutMs: 10,
    fetch: async (_url, init) => {
      await delay(1_000, undefined, { signal: init?.signal ?? undefined });
      return Response.json({ id: grant.id, actor: grant.actor, workspace: grant.workspace, expires: '9999-01-01T00:00:00Z' });
    },
  });
  await assert.rejects(timeoutAuth.renewPilotGrant(grant), (error: unknown) => {
    assert.ok(error instanceof AmrPilotAuthError);
    assert.equal(error.operation, 'renew-grant');
    assert.equal(error.code, 'request_failed');
    assert.equal(error.rejected, false);
    assert.equal(error.retryable, true);
    return true;
  });
});

test('Pilot grant lease renews at half remaining lifetime, reschedules from each new expiry, enforces minimum interval, keeps the same ticket, and unrefs timers', async () => {
  const pilot = await startPilotStub();
  try {
    const scheduler = new FakeScheduler();
    const token = `amr-grant-${'a'.repeat(43)}`;
    const renewTtlsMs = [600_000, 400_000, 2_000, 600_000];
    const renewTimes: number[] = [];
    let revoked = 0;

    const auth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      now: scheduler.now,
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations') {
          return Response.json({
            ...identity,
            id: 'grant-1',
            token,
            expires: new Date(scheduler.now() + 600_000).toISOString(),
          }, { status: 201 });
        }
        if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations/grant-1/renew') {
          renewTimes.push(scheduler.now());
          const ttl = renewTtlsMs.shift() ?? 600_000;
          return Response.json({
            ...identity,
            id: 'grant-1',
            expires: new Date(scheduler.now() + ttl).toISOString(),
          }, { status: 200 });
        }
        if (init?.method === 'DELETE' && pathname === '/api/internal/pilot/authorizations/grant-1') {
          revoked += 1;
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${init?.method} ${pathname}`);
      },
    });

    assert.equal(PILOT_GRANT_RENEW_FRACTION, 0.5);
    assert.ok(PILOT_GRANT_MIN_RENEW_INTERVAL_MS > 0);
    assert.ok(PILOT_GRANT_RETRY_INTERVAL_MS > 0);

    const authorization = createPilotAuthorization(auth, { PILOT_URLS: pilot.url }, {
      now: scheduler.now,
      timers: scheduler.timers,
    });
    const session = { key: 'session-1', readIdentity: async () => identity };
    const lease = await authorization.access(session).open();

    assert.equal(scheduler.pendingCount, 1);
    assert.equal(scheduler.scheduledDelays[0], 300_000);
    assert.equal(scheduler.unrefCalls, 1);

    await lease.client.listModels();
    await scheduler.advanceBy(299_999);
    assert.equal(renewTimes.length, 0);

    // 1st renewal at +300s -> returns +600s -> next at +600s
    await scheduler.advanceBy(1);
    assert.equal(renewTimes.length, 1);
    assert.equal(scheduler.scheduledDelays[1], 300_000);

    // 2nd renewal at +600s -> returns +400s -> next at +800s (half of 400s)
    await scheduler.advanceBy(300_000);
    assert.equal(renewTimes.length, 2);
    assert.equal(scheduler.scheduledDelays[2], 200_000);

    // 3rd renewal at +800s -> returns +2s -> clamped to PILOT_GRANT_MIN_RENEW_INTERVAL_MS
    await scheduler.advanceBy(200_000);
    assert.equal(renewTimes.length, 3);
    assert.equal(scheduler.scheduledDelays[3], PILOT_GRANT_MIN_RENEW_INTERVAL_MS);

    // 4th renewal after the minimum interval floor
    await scheduler.advanceBy(PILOT_GRANT_MIN_RENEW_INTERVAL_MS);
    assert.equal(renewTimes.length, 4);
    assert.equal(scheduler.unrefCalls, scheduler.scheduledDelays.length);

    await lease.client.listModels();
    assert.deepEqual(pilot.authorizations, [`Bearer ${token}`, `Bearer ${token}`]);

    await lease.revoke();
    assert.equal(revoked, 1);
    assert.equal(scheduler.pendingCount, 0);
  } finally {
    await pilot.close();
  }
});

test('Revoking a Pilot grant lease stops scheduled renewals, ignores late in-flight results, and leaves no timers', async () => {
  const pilot = await startPilotStub();
  try {
    const scheduler = new FakeScheduler();
    const tokenA = `amr-grant-${'b'.repeat(43)}`;
    const tokenB = `amr-grant-${'c'.repeat(43)}`;
    let nextGrant = 0;
    const renewCalls: string[] = [];
    const revokedIds: string[] = [];
    const inFlightRenew = Promise.withResolvers<Response>();

    const auth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      now: scheduler.now,
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations') {
          nextGrant += 1;
          const id = `grant-${nextGrant}`;
          const token = nextGrant === 1 ? tokenA : tokenB;
          return Response.json({
            ...identity,
            id,
            token,
            expires: new Date(scheduler.now() + 600_000).toISOString(),
          }, { status: 201 });
        }
        if (init?.method === 'POST' && pathname.endsWith('/renew')) {
          renewCalls.push(pathname);
          return inFlightRenew.promise;
        }
        if (init?.method === 'DELETE') {
          revokedIds.push(pathname);
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${init?.method} ${pathname}`);
      },
    });

    const authorization = createPilotAuthorization(auth, { PILOT_URLS: pilot.url }, {
      now: scheduler.now,
      timers: scheduler.timers,
    });
    const session = { key: 'session-1', readIdentity: async () => identity };

    // Case 1: revoke before first renewal fires
    const first = await authorization.access(session).open();
    assert.equal(scheduler.pendingCount, 1);
    await first.revoke();
    assert.equal(scheduler.pendingCount, 0);
    await scheduler.advanceBy(600_000);
    assert.deepEqual(renewCalls, []);

    // Case 2: revoke while a renewal request is in flight, then the in-flight renewal resolves with 200
    const second = await authorization.access(session).open();
    await scheduler.advanceBy(300_000);
    assert.deepEqual(renewCalls, ['/api/internal/pilot/authorizations/grant-2/renew']);
    assert.equal(scheduler.pendingCount, 0);

    await second.revoke();
    assert.equal(scheduler.pendingCount, 0);

    inFlightRenew.resolve(Response.json({
      ...identity,
      id: 'grant-2',
      expires: new Date(scheduler.now() + 600_000).toISOString(),
    }, { status: 200 }));
    await scheduler.flushMicrotasks();
    assert.equal(scheduler.pendingCount, 0, 'late in-flight renewal must not reschedule');

    // Case 3: revoke while session.readIdentity() is in flight prevents the renewal call altogether
    const inFlightIdentity = Promise.withResolvers<AmrPilotIdentity | null>();
    let identityReads = 0;
    const third = await authorization.access({
      key: 'session-inflight-id',
      readIdentity: async () => {
        identityReads += 1;
        return identityReads <= 2 ? identity : inFlightIdentity.promise;
      },
    }).open();
    await scheduler.advanceBy(300_000);
    assert.equal(identityReads, 3);
    await third.revoke();
    inFlightIdentity.resolve(identity);
    await scheduler.flushMicrotasks();
    assert.equal(scheduler.pendingCount, 0);

    await scheduler.advanceBy(1_200_000);
    assert.deepEqual(renewCalls, ['/api/internal/pilot/authorizations/grant-2/renew']);
    assert.deepEqual(revokedIds, [
      '/api/internal/pilot/authorizations/grant-1',
      '/api/internal/pilot/authorizations/grant-2',
      '/api/internal/pilot/authorizations/grant-3',
    ]);
  } finally {
    await pilot.close();
  }
});

test('Revoking a session stops renewal for its active Pilot grant leases', async () => {
  const pilot = await startPilotStub();
  try {
    const scheduler = new FakeScheduler();
    let renewCount = 0;
    let revokeCount = 0;
    const auth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      now: scheduler.now,
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations') {
          return Response.json({
            ...identity,
            id: 'grant-logout',
            token: `amr-grant-${'d'.repeat(43)}`,
            expires: new Date(scheduler.now() + 600_000).toISOString(),
          }, { status: 201 });
        }
        if (init?.method === 'POST' && pathname.endsWith('/renew')) {
          renewCount += 1;
          return Response.json({
            ...identity,
            id: 'grant-logout',
            expires: new Date(scheduler.now() + 600_000).toISOString(),
          }, { status: 200 });
        }
        if (init?.method === 'DELETE') {
          revokeCount += 1;
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${init?.method} ${pathname}`);
      },
    });

    const authorization = createPilotAuthorization(auth, { PILOT_URLS: pilot.url }, {
      now: scheduler.now,
      timers: scheduler.timers,
    });
    const session = { key: 'logout-session', readIdentity: async () => identity };
    await authorization.access(session).open();
    assert.equal(scheduler.pendingCount, 1);

    await authorization.revokeSession('logout-session');
    assert.equal(revokeCount, 1);
    assert.equal(scheduler.pendingCount, 0);

    await scheduler.advanceBy(1_200_000);
    assert.equal(renewCount, 0);
  } finally {
    await pilot.close();
  }
});

test('A released Pilot grant stays valid, and another process adopts it: renewed at once and on schedule, with the same ticket', async () => {
  const pilot = await startPilotStub();
  try {
    const scheduler = new FakeScheduler();
    const token = `amr-grant-${'h'.repeat(43)}`;
    const renewTimes: number[] = [];
    let issued = 0;
    let revoked = 0;
    const auth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      now: scheduler.now,
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations') {
          issued += 1;
          return Response.json({ ...identity, id: 'grant-handover', token, expires: new Date(scheduler.now() + 600_000).toISOString() }, { status: 201 });
        }
        if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations/grant-handover/renew') {
          renewTimes.push(scheduler.now());
          return Response.json({ ...identity, id: 'grant-handover', expires: new Date(scheduler.now() + 600_000).toISOString() }, { status: 200 });
        }
        if (init?.method === 'DELETE' && pathname === '/api/internal/pilot/authorizations/grant-handover') {
          revoked += 1;
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${init?.method} ${pathname}`);
      },
    });
    const session = { key: 'session-handover', readIdentity: async () => identity };

    // The process that started the turn shuts down: it stops renewing and does not revoke.
    const leaving = createPilotAuthorization(auth, { PILOT_URLS: pilot.url }, { now: scheduler.now, timers: scheduler.timers });
    const first = await leaving.access(session).open();
    first.release();
    await leaving.revokeSession(session.key);
    assert.equal(scheduler.pendingCount, 0);
    assert.equal(revoked, 0, 'a released grant is not revoked, not even on logout in the old process');

    // The process that picks the turn up adopts the same grant.
    const picking = createPilotAuthorization(auth, { PILOT_URLS: pilot.url }, { now: scheduler.now, timers: scheduler.timers });
    await scheduler.advanceBy(120_000);
    const adopted = await picking.access(session).adopt(first.grant, session.key);
    await scheduler.flushMicrotasks();
    assert.equal(issued, 1, 'no second grant is issued');
    assert.deepEqual(renewTimes, [scheduler.now()], 'the adopted grant is renewed at once');
    assert.equal(scheduler.pendingCount, 1);
    await scheduler.advanceBy(300_000);
    assert.equal(renewTimes.length, 2, 'then on the usual schedule');
    await adopted.client.listModels();
    assert.deepEqual(pilot.authorizations, [`Bearer ${token}`], 'Pilot is called with the grant it already holds');

    // Logout revokes the adopted grant.
    await picking.revokeSession(session.key);
    assert.equal(revoked, 1);
    assert.equal(scheduler.pendingCount, 0);

    // A session that ended or now belongs to someone else cannot adopt the grant.
    for (const readIdentity of [async () => null, async () => ({ ...identity, actor: 'someone-else' })]) {
      await assert.rejects(
        picking.access({ key: 'session-other', readIdentity }).adopt(first.grant, session.key),
        (error: Error & { status?: number; code?: string }) => error.status === 401 && error.code === 'AMR_SESSION_REQUIRED',
      );
    }
    await assert.rejects(picking.access(undefined).adopt(first.grant, session.key), (error: Error & { status?: number }) => error.status === 401);
    await assert.rejects(
      picking.access({ key: 'session-down', readIdentity: async () => { throw new Error('redis down'); } }).adopt(first.grant, session.key),
      (error: Error & { status?: number }) => error.status === 503,
    );
    // Another session still signed in but without a cached AMR identity cannot be matched now: retried, not revoked.
    await assert.rejects(
      picking.access({ key: 'session-other', readIdentity: async () => 'unknown' as const }).adopt(first.grant, session.key),
      (error: Error & { status?: number; code?: string }) => error.status === 503 && error.code === 'PILOT_AUTH_UNAVAILABLE',
    );
    assert.equal(renewTimes.length, 2, 'a refused adoption renews nothing');

    // The session the grant was kept for still owns it after the auth cache lost its AMR identity.
    const cacheLost = createPilotAuthorization(auth, { PILOT_URLS: pilot.url }, { now: scheduler.now, timers: scheduler.timers });
    const kept = await cacheLost.access({ key: session.key, readIdentity: async () => 'unknown' as const }).adopt(first.grant, session.key);
    await scheduler.flushMicrotasks();
    assert.equal(renewTimes.length, 3, 'the grant is renewed at once');
    kept.release();
    assert.equal(revoked, 1);
    // A new grant still needs the identity, so a new turn asks the person to sign in again.
    await assert.rejects(
      cacheLost.access({ key: session.key, readIdentity: async () => 'unknown' as const }).open(),
      (error: Error & { status?: number; code?: string }) => error.status === 401 && error.code === 'AMR_SESSION_REQUIRED',
    );
    assert.equal(issued, 1);

    await picking.access(session).discard(first.grant);
    assert.equal(revoked, 2);
  } finally {
    await pilot.close();
  }
});

test('Pilot grant renewal revokes and stops without renewing when the session disappears or changes identity, and retries on readIdentity errors', async () => {
  const pilot = await startPilotStub();
  try {
    for (const [label, nextIdentity] of [
      ['session cleared', null],
      ['actor changed', { actor: 'other-actor', workspace: identity.workspace }],
      ['workspace changed', { actor: identity.actor, workspace: 'other-workspace' }],
    ] as Array<[string, AmrPilotIdentity | null]>) {
      const scheduler = new FakeScheduler();
      let current: AmrPilotIdentity | null = identity;
      let renewCalls = 0;
      let revokeCalls = 0;
      const auth = new AmrPilotAuthClient({
        baseUrl,
        serviceToken,
        now: scheduler.now,
        fetch: async (url, init) => {
          const { pathname } = new URL(String(url));
          if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations') {
            return Response.json({
              ...identity,
              id: 'grant-session-check',
              token: `amr-grant-${'e'.repeat(43)}`,
              expires: new Date(scheduler.now() + 600_000).toISOString(),
            }, { status: 201 });
          }
          if (init?.method === 'POST' && pathname.endsWith('/renew')) {
            renewCalls += 1;
            return Response.json({ ...identity, id: 'grant-session-check', expires: new Date(scheduler.now() + 600_000).toISOString() });
          }
          if (init?.method === 'DELETE') {
            revokeCalls += 1;
            return new Response(null, { status: 204 });
          }
          throw new Error(`Unexpected request: ${init?.method} ${pathname}`);
        },
      });

      const authorization = createPilotAuthorization(auth, { PILOT_URLS: pilot.url }, {
        now: scheduler.now,
        timers: scheduler.timers,
      });
      const lease = await authorization.access({ key: 'session-check', readIdentity: async () => current }).open();

      current = nextIdentity;
      pilot.authorizations.length = 0;
      await scheduler.advanceBy(300_000);
      assert.equal(renewCalls, 0, `${label}: must not renew`);
      assert.equal(revokeCalls, 1, `${label}: must revoke`);
      assert.equal(scheduler.pendingCount, 0, `${label}: must leave no timers`);
      if (label === 'session cleared') {
        await assert.rejects(lease.client.listModels(), { code: 'ticket_unavailable' });
      } else {
        await assert.rejects(lease.client.listModels(AbortSignal.timeout(50)));
      }
      assert.deepEqual(pilot.authorizations, [], `${label}: revoked ticket must not reach Pilot`);
    }

    // Transient error from readIdentity() triggers retry rather than revoking.
    const scheduler = new FakeScheduler();
    let failIdentityReads = 0;
    let identityCached = true;
    let renewCalls = 0;
    let revokeCalls = 0;
    const auth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      now: scheduler.now,
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations') {
          return Response.json({
            ...identity,
            id: 'grant-id-err',
            token: `amr-grant-${'f'.repeat(43)}`,
            expires: new Date(scheduler.now() + 600_000).toISOString(),
          }, { status: 201 });
        }
        if (init?.method === 'POST' && pathname.endsWith('/renew')) {
          renewCalls += 1;
          return Response.json({
            ...identity,
            id: 'grant-id-err',
            expires: new Date(scheduler.now() + 600_000).toISOString(),
          }, { status: 200 });
        }
        if (init?.method === 'DELETE') {
          revokeCalls += 1;
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${init?.method} ${pathname}`);
      },
    });
    const authorization = createPilotAuthorization(auth, { PILOT_URLS: pilot.url }, {
      now: scheduler.now,
      timers: scheduler.timers,
    });
    const lease = await authorization.access({
      key: 'session-err',
      readIdentity: async () => {
        if (failIdentityReads > 0) {
          failIdentityReads -= 1;
          throw new Error('temporary session store outage');
        }
        return identityCached ? identity : 'unknown';
      },
    }).open();

    failIdentityReads = 1;
    await scheduler.advanceBy(300_000);
    assert.equal(renewCalls, 0);
    assert.equal(revokeCalls, 0);
    assert.equal(scheduler.pendingCount, 1);

    await scheduler.advanceBy(PILOT_GRANT_RETRY_INTERVAL_MS);
    assert.equal(renewCalls, 1);
    assert.equal(revokeCalls, 0);

    // A session still signed in whose AMR identity left the auth cache keeps renewing its grant (OPEND-6259).
    identityCached = false;
    await scheduler.advanceBy(300_000);
    assert.equal(renewCalls, 2);
    assert.equal(revokeCalls, 0);

    await lease.revoke();
    assert.equal(scheduler.pendingCount, 0);
  } finally {
    await pilot.close();
  }
});

test('Pilot grant renewal retries transient failures until recovery and stops once the known expiry passes', async () => {
  const pilot = await startPilotStub();
  try {
    // Sub-case A: transient failures recover and resume normal half-life scheduling.
    const recoverScheduler = new FakeScheduler();
    const outcomes: Array<'503' | 'network' | 'invalid' | 'ok'> = ['503', 'network', 'invalid', 'ok', 'ok'];
    const attemptTimes: number[] = [];
    const recoverAuth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      now: recoverScheduler.now,
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations') {
          return Response.json({
            ...identity,
            id: 'grant-retry',
            token: `amr-grant-${'g'.repeat(43)}`,
            expires: new Date(recoverScheduler.now() + 600_000).toISOString(),
          }, { status: 201 });
        }
        if (init?.method === 'POST' && pathname.endsWith('/renew')) {
          attemptTimes.push(recoverScheduler.now());
          const step = outcomes.shift() ?? 'ok';
          if (step === '503') return Response.json({ error: 'authorization_unavailable' }, { status: 503 });
          if (step === 'network') throw new Error('ECONNRESET');
          if (step === 'invalid') {
            return Response.json({ id: 'grant-retry', actor: identity.actor, workspace: 'wrong', expires: new Date(recoverScheduler.now() + 600_000).toISOString() });
          }
          return Response.json({
            ...identity,
            id: 'grant-retry',
            expires: new Date(recoverScheduler.now() + 600_000).toISOString(),
          }, { status: 200 });
        }
        if (init?.method === 'DELETE') return new Response(null, { status: 204 });
        throw new Error(`Unexpected request: ${init?.method} ${pathname}`);
      },
    });
    const recoverStart = recoverScheduler.now();
    const recoverAuthorization = createPilotAuthorization(recoverAuth, { PILOT_URLS: pilot.url }, {
      now: recoverScheduler.now,
      timers: recoverScheduler.timers,
      retryIntervalMs: 15_000,
    });
    const recoverLease = await recoverAuthorization.access({ key: 's-recover', readIdentity: async () => identity }).open();

    // 300k (503), 315k (network), 330k (invalid), 345k (ok -> new expires 945k -> next at 645k)
    await recoverScheduler.advanceBy(645_000);
    assert.deepEqual(
      attemptTimes.map(time => time - recoverStart),
      [300_000, 315_000, 330_000, 345_000, 645_000],
    );
    await recoverLease.revoke();
    assert.equal(recoverScheduler.pendingCount, 0);

    // Sub-case B: persistent 503 stops before or at the known expiry without revoking.
    const exhaustScheduler = new FakeScheduler();
    const exhaustStart = exhaustScheduler.now();
    const exhaustTimes: number[] = [];
    let exhaustRevoked = 0;
    const exhaustAuth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      now: exhaustScheduler.now,
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations') {
          return Response.json({
            ...identity,
            id: 'grant-exhaust',
            token: `amr-grant-${'h'.repeat(43)}`,
            expires: new Date(exhaustScheduler.now() + 100_000).toISOString(),
          }, { status: 201 });
        }
        if (init?.method === 'POST' && pathname.endsWith('/renew')) {
          exhaustTimes.push(exhaustScheduler.now() - exhaustStart);
          return Response.json({ error: 'authorization_unavailable' }, { status: 503 });
        }
        if (init?.method === 'DELETE') {
          exhaustRevoked += 1;
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${init?.method} ${pathname}`);
      },
    });
    const exhaustAuthorization = createPilotAuthorization(exhaustAuth, { PILOT_URLS: pilot.url }, {
      now: exhaustScheduler.now,
      timers: exhaustScheduler.timers,
      minRenewIntervalMs: 10_000,
      retryIntervalMs: 20_000,
    });
    const exhaustLease = await exhaustAuthorization.access({ key: 's-exhaust', readIdentity: async () => identity }).open();

    // First at 50k, retries at 70k and 90k; next retry would be 110k >= 100k expiry, so it stops.
    await exhaustScheduler.advanceBy(300_000);
    assert.deepEqual(exhaustTimes, [50_000, 70_000, 90_000]);
    assert.equal(exhaustScheduler.pendingCount, 0);
    assert.equal(exhaustRevoked, 0);

    await exhaustLease.revoke();
    assert.equal(exhaustRevoked, 1);
  } finally {
    await pilot.close();
  }
});

test('Pilot grant renewal stops on 4xx rejections without revoking the lease or logging tokens', async () => {
  const pilot = await startPilotStub();
  try {
    for (const status of [404, 409, 403]) {
      const scheduler = new FakeScheduler();
      const token = `amr-grant-${String(status).padStart(43, 'z')}`;
      let renewCalls = 0;
      let revokeCalls = 0;
      const warnings: string[] = [];
      const originalWarn = console.warn;
      console.warn = (...args: unknown[]) => {
        warnings.push(args.map(arg => String(arg)).join(' '));
      };

      try {
        const auth = new AmrPilotAuthClient({
          baseUrl,
          serviceToken,
          now: scheduler.now,
          fetch: async (url, init) => {
            const { pathname } = new URL(String(url));
            if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations') {
              return Response.json({
                ...identity,
                id: `grant-${status}`,
                token,
                expires: new Date(scheduler.now() + 600_000).toISOString(),
              }, { status: 201 });
            }
            if (init?.method === 'POST' && pathname.endsWith('/renew')) {
              renewCalls += 1;
              return Response.json({ error: 'rejected', token, serviceToken }, { status });
            }
            if (init?.method === 'DELETE') {
              revokeCalls += 1;
              return new Response(null, { status: 204 });
            }
            throw new Error(`Unexpected request: ${init?.method} ${pathname}`);
          },
        });

        const authorization = createPilotAuthorization(auth, { PILOT_URLS: pilot.url }, {
          now: scheduler.now,
          timers: scheduler.timers,
        });
        const lease = await authorization.access({ key: `session-${status}`, readIdentity: async () => identity }).open();

        await scheduler.advanceBy(300_000);
        assert.equal(renewCalls, 1, `HTTP ${status}`);
        assert.equal(revokeCalls, 0, `HTTP ${status}: must not revoke`);
        assert.equal(scheduler.pendingCount, 0, `HTTP ${status}: must stop scheduling`);

        // Advancing further does not retry renewal.
        await scheduler.advanceBy(600_000);
        assert.equal(renewCalls, 1, `HTTP ${status}: must stay stopped`);

        // The existing lease remains usable until explicitly revoked.
        pilot.authorizations.length = 0;
        await lease.client.listModels();
        assert.deepEqual(pilot.authorizations, [`Bearer ${token}`], `HTTP ${status}: ticket stays usable`);

        assert.equal(warnings.length, 1, `HTTP ${status}: expected one warning`);
        assert.match(warnings[0], /\[pilot-auth\]/, `HTTP ${status}`);
        assert.ok(!warnings[0].includes(token) && !warnings[0].includes(serviceToken), `HTTP ${status}: no tokens in logs`);

        // Explicit revoke still works cleanly afterwards.
        await lease.revoke();
        assert.equal(revokeCalls, 1, `HTTP ${status}: explicit revoke works`);
      } finally {
        console.warn = originalWarn;
      }
    }
  } finally {
    await pilot.close();
  }
});

test('Concurrent Pilot grant leases renew and revoke independently', async () => {
  const pilot = await startPilotStub();
  try {
    const scheduler = new FakeScheduler();
    const ttls = [600_000, 400_000];
    const renewIds: string[] = [];
    const revokedIds: string[] = [];
    let issued = 0;

    const auth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      now: scheduler.now,
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations') {
          issued += 1;
          const id = `grant-${issued}`;
          const ttl = ttls[issued - 1];
          return Response.json({
            ...identity,
            id,
            token: `amr-grant-${String(issued).padStart(43, '1')}`,
            expires: new Date(scheduler.now() + ttl).toISOString(),
          }, { status: 201 });
        }
        const renewMatch = /^\/api\/internal\/pilot\/authorizations\/([^/]+)\/renew$/.exec(pathname);
        if (init?.method === 'POST' && renewMatch) {
          const id = decodeURIComponent(renewMatch[1]);
          renewIds.push(id);
          return Response.json({
            ...identity,
            id,
            expires: new Date(scheduler.now() + 600_000).toISOString(),
          }, { status: 200 });
        }
        const revokeMatch = /^\/api\/internal\/pilot\/authorizations\/([^/]+)$/.exec(pathname);
        if (init?.method === 'DELETE' && revokeMatch) {
          revokedIds.push(decodeURIComponent(revokeMatch[1]));
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${init?.method} ${pathname}`);
      },
    });

    const authorization = createPilotAuthorization(auth, { PILOT_URLS: pilot.url }, {
      now: scheduler.now,
      timers: scheduler.timers,
    });
    const session = { key: 'shared-session', readIdentity: async () => identity };
    const leaseA = await authorization.access(session).open();
    const leaseB = await authorization.access(session).open();
    assert.equal(scheduler.pendingCount, 2);

    // At +200s only lease B (400s TTL) renews.
    await scheduler.advanceBy(200_000);
    assert.deepEqual(renewIds, ['grant-2']);

    // Revoking lease B leaves lease A active and scheduled.
    await leaseB.revoke();
    assert.deepEqual(revokedIds, ['grant-2']);
    assert.equal(scheduler.pendingCount, 1);

    // At +300s lease A renews on its own schedule.
    await scheduler.advanceBy(100_000);
    assert.deepEqual(renewIds, ['grant-2', 'grant-1']);

    await leaseA.revoke();
    assert.deepEqual(revokedIds, ['grant-2', 'grant-1']);
    assert.equal(scheduler.pendingCount, 0);
  } finally {
    await pilot.close();
  }
});

test('Pilot grant lease chunks far-future expiry timers without overflowing to 1 ms', async () => {
  const pilot = await startPilotStub();
  try {
    const scheduler = new FakeScheduler();
    let renewCalls = 0;
    const auth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      now: scheduler.now,
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations') {
          return Response.json({
            ...identity,
            id: 'grant-far',
            token: `amr-grant-${'m'.repeat(43)}`,
            expires: '9999-01-01T00:00:00Z',
          }, { status: 201 });
        }
        if (init?.method === 'POST' && pathname.endsWith('/renew')) {
          renewCalls += 1;
          return Response.json({ ...identity, id: 'grant-far', expires: '9999-01-01T00:00:00Z' }, { status: 200 });
        }
        if (init?.method === 'DELETE') return new Response(null, { status: 204 });
        throw new Error(`Unexpected request: ${init?.method} ${pathname}`);
      },
    });
    const authorization = createPilotAuthorization(auth, { PILOT_URLS: pilot.url }, {
      now: scheduler.now,
      timers: scheduler.timers,
    });
    const lease = await authorization.access({ key: 'far-session', readIdentity: async () => identity }).open();

    assert.equal(scheduler.scheduledDelays[0], 2_147_483_647);
    await scheduler.advanceBy(60_000);
    assert.equal(renewCalls, 0);
    await lease.revoke();
    assert.equal(scheduler.pendingCount, 0);
  } finally {
    await pilot.close();
  }
});

test('Pilot grant lease renews using default global timers under node:test mock timers', async t => {
  const pilot = await startPilotStub();
  try {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-03T10:00:00Z') });
    let renewCalls = 0;
    const auth = new AmrPilotAuthClient({
      baseUrl,
      serviceToken,
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (init?.method === 'POST' && pathname === '/api/internal/pilot/authorizations') {
          return Response.json({
            ...identity,
            id: 'grant-mock-timer',
            token: `amr-grant-${'n'.repeat(43)}`,
            expires: new Date(Date.now() + 600_000).toISOString(),
          }, { status: 201 });
        }
        if (init?.method === 'POST' && pathname.endsWith('/renew')) {
          renewCalls += 1;
          return Response.json({
            ...identity,
            id: 'grant-mock-timer',
            expires: new Date(Date.now() + 600_000).toISOString(),
          }, { status: 200 });
        }
        if (init?.method === 'DELETE') return new Response(null, { status: 204 });
        throw new Error(`Unexpected request: ${init?.method} ${pathname}`);
      },
    });
    const authorization = createPilotAuthorization(auth, { PILOT_URLS: pilot.url });
    const lease = await authorization.access({ key: 'mock-timer-session', readIdentity: async () => identity }).open();

    const flush = async () => {
      for (let i = 0; i < 4; i += 1) await new Promise<void>(resolve => setImmediate(resolve));
    };

    t.mock.timers.tick(300_000);
    await flush();
    assert.equal(renewCalls, 1);

    t.mock.timers.tick(300_000);
    await flush();
    assert.equal(renewCalls, 2);

    await lease.revoke();
    t.mock.timers.tick(600_000);
    await flush();
    assert.equal(renewCalls, 2);
  } finally {
    await pilot.close();
  }
});

test('a signed-in session reads its AMR identity, ends only with the session, and reports a lost cache entry as unknown', async () => {
  const cache = new Map<string, string>([[amrPilotSessionCacheKey('hash-1'), JSON.stringify(identity)]]);
  let active = true;
  const session = amrPilotSession('hash-1', { get: async key => cache.get(key) ?? null }, {
    findActiveSessionByTokenHash: async () => (active ? {} as never : null),
  });
  assert.deepEqual(await session.readIdentity(), identity);
  // A flushed or evicted auth cache is not a sign-out (OPEND-6259).
  cache.clear();
  assert.equal(await session.readIdentity(), 'unknown');
  active = false;
  assert.equal(await session.readIdentity(), null);
  cache.set(amrPilotSessionCacheKey('hash-1'), JSON.stringify(identity));
  assert.equal(await session.readIdentity(), null, 'an ended session has no identity even while the cache still holds one');
});
