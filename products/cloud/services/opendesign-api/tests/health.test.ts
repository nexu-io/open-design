import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Socket } from 'node:net';
import test, { type TestContext } from 'node:test';
import { createProbes, readiness } from '../src/health.js';

interface FakeRedisOptions {
  password?: string;
  onPing?: (socket: Socket, count: number) => 'pong' | 'drop' | 'stall' | 'bad';
}

async function startFakeRedis(t: TestContext, options: FakeRedisOptions = {}) {
  let connections = 0;
  let pings = 0;
  let auths = 0;
  const sockets = new Set<Socket>();

  const server = createServer((socket) => {
    connections++;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));

    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      while (buf.length > 0) {
        const lines = buf.split('\r\n');
        if (!lines[0]?.startsWith('*')) return;
        const argc = Number(lines[0].slice(1));
        if (!Number.isInteger(argc) || lines.length < 1 + argc * 2 + 1) return;
        const args: string[] = [];
        let cursor = 1;
        for (let i = 0; i < argc; i++) {
          cursor++; // $<len>
          args.push(lines[cursor++]!);
        }
        buf = lines.slice(cursor).join('\r\n');
        const cmd = args[0]?.toUpperCase();
        if (cmd === 'AUTH') {
          auths++;
          if (options.password && args[1] !== options.password) {
            socket.write('-ERR invalid password\r\n');
          } else {
            socket.write('+OK\r\n');
          }
        } else if (cmd === 'PING') {
          pings++;
          const action = options.onPing?.(socket, pings) ?? 'pong';
          if (action === 'pong') socket.write('+PONG\r\n');
          else if (action === 'bad') socket.write('+NOPE\r\n');
          else if (action === 'drop') socket.destroy();
          // 'stall' intentionally sends no reply.
        } else {
          socket.write('+OK\r\n');
        }
      }
    });
  }).listen(0, '127.0.0.1');

  t.after(async () => {
    for (const s of sockets) s.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  return {
    url: `redis://127.0.0.1:${address.port}`,
    stats: () => ({ connections, pings, auths }),
    dropAll() {
      for (const s of sockets) s.destroy();
    },
  };
}

test('Redis probe reuses a single persistent connection across sequential and concurrent checks', async (t) => {
  const redis = await startFakeRedis(t, { password: 'secret' });
  const probes = createProbes({ REDIS_URL: redis.url, REDIS_PASSWORD: 'secret' });
  t.after(() => probes.close());
  assert.equal(redis.stats().connections, 0);

  const ok = async () => readiness({ postgres: async () => {}, redis: probes.redis, storage: async () => {} });

  assert.equal((await ok()).ok, true);
  assert.equal((await ok()).ok, true);
  const concurrent = await Promise.all([ok(), ok(), ok()]);
  assert.deepEqual(concurrent.map((r) => r.ok), [true, true, true]);

  assert.deepEqual(redis.stats(), { connections: 1, pings: 5, auths: 1 });
});

test('Redis probe reconnects transparently after a dropped idle or half-open connection', async (t) => {
  let dropNextPing = false;
  const redis = await startFakeRedis(t, {
    onPing: () => {
      if (dropNextPing) {
        dropNextPing = false;
        return 'drop';
      }
      return 'pong';
    },
  });
  t.mock.method(console, 'error', () => {});
  const probes = createProbes({ REDIS_URL: redis.url });
  t.after(() => probes.close());

  const check = () => readiness({ postgres: async () => {}, redis: probes.redis, storage: async () => {} });

  // Establish initial connection.
  assert.equal((await check()).ok, true);
  assert.equal(redis.stats().connections, 1);

  // Server closes socket while idle; next probe reconnects cleanly.
  redis.dropAll();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal((await check()).ok, true);
  assert.equal(redis.stats().connections, 2);

  // Half-open socket drops mid-PING; probe retries once on a fresh socket without a spurious 503.
  dropNextPing = true;
  assert.equal((await check()).ok, true);
  assert.equal(redis.stats().connections, 3);
});

test('Redis probe recovers from a silently blackholed reused socket within one readiness budget', async (t) => {
  let stallOnce = false;
  const redis = await startFakeRedis(t, {
    onPing: () => {
      if (stallOnce) {
        stallOnce = false;
        return 'stall';
      }
      return 'pong';
    },
  });
  t.mock.method(console, 'error', () => {});
  const probes = createProbes({ REDIS_URL: redis.url }, { redisCommandTimeoutMs: 50 });
  t.after(() => probes.close());

  const check = () => readiness({ postgres: async () => {}, redis: probes.redis, storage: async () => {} }, 500);

  assert.equal((await check()).ok, true);
  assert.equal(redis.stats().connections, 1);

  // Silent blackhole on the reused socket hits the shorter commandTimeout, resets, and succeeds on a fresh socket.
  stallOnce = true;
  assert.equal((await check()).ok, true);
  assert.equal(redis.stats().connections, 2);
});

test('Redis probe bounds stalled commands, resets the wedged socket, and recovers cleanly', async (t) => {
  let stall = false;
  const redis = await startFakeRedis(t, {
    onPing: () => (stall ? 'stall' : 'pong'),
  });
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));
  t.mock.method(console, 'error', () => {});

  const probes = createProbes({ REDIS_URL: redis.url });
  t.after(() => probes.close());

  const check = (timeoutMs?: number) =>
    readiness({ postgres: async () => {}, redis: probes.redis, storage: async () => {} }, timeoutMs);

  assert.equal((await check(500)).ok, true);
  assert.equal(redis.stats().connections, 1);

  stall = true;
  const timedOut = await check(80);
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.checks.redis, false);
  assert.equal(timedOut.errors?.redis, 'timeout');

  // Once Redis responds again, the next probe establishes a fresh socket and succeeds.
  stall = false;
  const recovered = await check(500);
  assert.equal(recovered.ok, true);
  assert.equal(redis.stats().connections, 2);

  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(unhandled, []);
});

test('Redis probe rejects unexpected PING response and fails after close()', async (t) => {
  const redis = await startFakeRedis(t, { onPing: () => 'bad' });
  const probes = createProbes({ REDIS_URL: redis.url });
  t.after(() => probes.close());

  const bad = await readiness({ postgres: async () => {}, redis: probes.redis, storage: async () => {} }, 500);
  assert.equal(bad.ok, false);
  assert.equal(bad.errors?.redis, 'failed');

  await probes.close();
  const afterClose = await readiness({ postgres: async () => {}, redis: probes.redis, storage: async () => {} }, 500);
  assert.equal(afterClose.ok, false);
  assert.equal(afterClose.errors?.redis, 'failed');
});

test('PostgreSQL probe reuses an injected Queryable pool when provided', async (t) => {
  const queries: string[] = [];
  let shouldFail = false;
  const probes = createProbes({}, {
    postgres: {
      async query(text: string) {
        queries.push(text);
        if (shouldFail) throw new Error('db down');
        return { rows: [], rowCount: 1 };
      },
    },
  });
  t.after(() => probes.close());

  const first = await readiness({ postgres: probes.postgres, redis: async () => {}, storage: async () => {} });
  assert.equal(first.ok, true);

  const second = await readiness({ postgres: probes.postgres, redis: async () => {}, storage: async () => {} });
  assert.equal(second.ok, true);
  assert.deepEqual(queries, ['SELECT 1', 'SELECT 1']);

  shouldFail = true;
  const failed = await readiness({ postgres: probes.postgres, redis: async () => {}, storage: async () => {} });
  assert.equal(failed.ok, false);
  assert.equal(failed.errors?.postgres, 'failed');
});
