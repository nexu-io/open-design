import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import type { CloudEnv } from './auth/session.ts';
import { generation } from './routes/generation/index.ts';
import { cloudApp } from './routes/index.ts';
import { CloudShutdownRegistry, createCloudShutdown } from './shutdown.ts';
import type { Amr } from './auth/amr.ts';
import type { Storage } from './storage/index.ts';
import type { Transport } from './workers/gen/queue.ts';

class FakeSubscriber extends EventEmitter {
  disconnected = false;
  async psubscribe() {}
  disconnect() {
    this.disconnected = true;
  }
}

const TEST_ACTOR: CloudEnv['Variables']['actor'] = {
  workspaceId: 'ws-shutdown',
  workspaceType: 'personal',
  memberId: 'mem-shutdown',
  appUserId: 'usr-shutdown',
  role: 'owner',
  writable: true,
};

describe('OpenTV cloud graceful shutdown & SSE drain', () => {
  it('flushes event: reconnect (server_shutdown) to live keep-alive SSE streams and closes server promptly', async () => {
    const subscriber = new FakeSubscriber();
    const fakeBus = { client: { duplicate: () => subscriber } } as unknown as Transport;
    const db = {
      async query() {
        return { rows: [], rowCount: 0 };
      },
    } as unknown as Pool;
    const shutdownController = new AbortController();

    const app = new Hono<CloudEnv>();
    app.use('*', async (c, next) => {
      c.set('actor', TEST_ACTOR);
      await next();
    });
    app.route(
      '/api/opentv/generation',
      generation(db, fakeBus, {
        sseMaxLifetimeMs: 60_000,
        sseHeartbeatMs: 15_000,
        shutdownSignal: shutdownController.signal,
      }),
    );

    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
    await new Promise<void>(resolve => {
      if (server.listening) resolve();
      else server.once('listening', () => resolve());
    });

    let cleanedUp = 0;
    const { shutdown } = createCloudShutdown(
      server,
      shutdownController,
      async () => {
        cleanedUp += 1;
      },
      { drainTimeoutMs: 3_000 },
    );

    const { port } = server.address() as AddressInfo;
    const agent = new http.Agent({ keepAlive: true, maxSockets: 2 });

    let received = '';
    const connected = Promise.withResolvers<void>();
    const ended = Promise.withResolvers<void>();

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/opentv/generation/events',
        method: 'GET',
        agent,
        headers: { Accept: 'text/event-stream' },
      },
      res => {
        assert.equal(res.statusCode, 200);
        res.setEncoding('utf8');
        res.on('data', chunk => {
          received += chunk;
          if (received.includes(': connected')) connected.resolve();
        });
        res.on('end', () => ended.resolve());
        res.on('error', err => ended.reject(err));
      },
    );
    req.on('error', err => ended.reject(err));
    req.end();

    try {
      await connected.promise;

      const startedAt = performance.now();
      await Promise.all([shutdown(), ended.promise]);
      const elapsedMs = performance.now() - startedAt;

      assert.match(received, /: connected/);
      assert.match(received, /event: reconnect/);
      assert.match(received, /"type":"reconnect"/);
      assert.match(received, /"reason":"server_shutdown"/);
      assert.match(received, /retry: 1000/);
      assert.equal(subscriber.disconnected, true);
      assert.equal(cleanedUp, 1);
      // Must finish via graceful drain + idle keep-alive close, well before the 3s forced drain timeout.
      assert.ok(elapsedMs < 1_500, `Expected graceful drain < 1500ms, got ${elapsedMs}ms`);
    } finally {
      agent.destroy();
      await shutdown();
    }
  });

  it('returns immediate reconnect event with Connection: close for SSE requests arriving after shutdown starts', async () => {
    let duplicateCalls = 0;
    const fakeBus = {
      client: {
        duplicate() {
          duplicateCalls += 1;
          return new FakeSubscriber();
        },
      },
    } as unknown as Transport;
    const db = {
      async query() {
        return { rows: [], rowCount: 0 };
      },
    } as unknown as Pool;
    const shutdownController = new AbortController();
    shutdownController.abort();

    const app = new Hono<CloudEnv>();
    app.use('*', async (c, next) => {
      c.set('actor', TEST_ACTOR);
      await next();
    });
    app.route(
      '/api/opentv/generation',
      generation(db, fakeBus, {
        sseMaxLifetimeMs: 60_000,
        sseHeartbeatMs: 15_000,
        shutdownSignal: shutdownController.signal,
      }),
    );

    const res = await app.request('/api/opentv/generation/events');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('connection'), 'close');
    const body = await res.text();
    assert.match(body, /event: reconnect/);
    assert.match(body, /"reason":"server_shutdown"/);
    assert.equal(duplicateCalls, 0);
  });

  it('flips /api/health/ready and /api/opentv/health/ready to 503 when shutdownSignal aborts', async () => {
    const db = {
      async query() {
        return { rows: [], rowCount: 0 };
      },
    } as unknown as Pool;
    const amr = {} as Amr;
    const storage = {} as Storage;
    const shutdownController = new AbortController();
    const app = cloudApp(
      db,
      amr,
      storage,
      {
        APP_PUBLIC_ORIGIN: 'https://app.example.com',
        INTERACTIVE_PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.com',
        SESSION_SECRET: 'test-session-secret-0123456789abcdef',
        OPENGAME_INTERNAL_BASE_URL: 'http://opengame-api.internal',
        OPENGAME_SESSION_RESOLVE_TOKEN: 'test-resolve-token',
      },
      undefined,
      { ping: async () => 'PONG' },
      undefined,
      undefined,
      shutdownController.signal,
    );

    const host = { host: 'app.example.com' };
    assert.equal((await app.request('/api/health/ready', { headers: host })).status, 200);
    assert.equal((await app.request('/api/opentv/health/ready', { headers: host })).status, 200);

    shutdownController.abort();

    const readyRoot = await app.request('/api/health/ready', { headers: host });
    const readyPrefixed = await app.request('/api/opentv/health/ready', { headers: host });
    assert.equal(readyRoot.status, 503);
    assert.equal(readyPrefixed.status, 503);
    assert.deepEqual(await readyRoot.json(), { error: 'Shutting down' });
  });

  it('guards synchronous abort re-entry, drains late-registered resources, and clamps invalid grace budgets', async () => {
    const server = http.createServer();
    const shutdownController = new AbortController();
    const registry = new CloudShutdownRegistry();
    const events: string[] = [];
    let observedWorkerMs = -1;
    let cleanupCount = 0;

    registry.register('workers', ms => {
      observedWorkerMs = ms;
      events.push('worker');
    });
    registry.register('resources', () => {
      events.push('resource-1');
      registry.register('resources', () => {
        events.push('resource-late-during-phase');
      });
    });

    const { shutdown } = createCloudShutdown(
      server,
      shutdownController,
      () => {
        cleanupCount += 1;
        events.push('cleanup');
      },
      { registry, totalGraceMs: Number.POSITIVE_INFINITY, workerDrainTimeoutMs: Number.NaN },
    );

    let reentrantPromise: Promise<void> | undefined;
    shutdownController.signal.addEventListener('abort', () => {
      reentrantPromise = shutdown();
    }, { once: true });

    const first = shutdown();
    assert.equal(reentrantPromise, first);
    await first;

    assert.equal(cleanupCount, 1);
    assert.ok(Number.isFinite(observedWorkerMs) && observedWorkerMs > 0 && observedWorkerMs <= 30_000);
    assert.deepEqual(events, ['worker', 'resource-1', 'resource-late-during-phase', 'cleanup']);

    const postDone = Promise.withResolvers<void>();
    registry.register('resources', () => {
      events.push('resource-after-done');
      postDone.resolve();
    });
    await postDone.promise;
    assert.equal(events.at(-1), 'resource-after-done');
  });
});
