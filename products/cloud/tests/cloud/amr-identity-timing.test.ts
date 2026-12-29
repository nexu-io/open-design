import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { AmrIdentityClient } from '../../src/auth/amr-identity.ts';
import { startIdentityTiming } from '../../src/auth/amr-identity-timing.ts';
import { createLogger } from '../../src/infra/logger.ts';

async function recordTiming(status: number, random: () => number, controller = new AbortController()) {
  const events: Record<string, unknown>[] = [];
  const timing = startIdentityTiming(async () => new Response(null, { status }), controller.signal, {
    info: (_, fields) => events.push(fields ?? {}),
  }, random);
  await timing.fetch('https://identity.example.test', {});
  return { events, finish: timing.finish };
}

test('fast successes outside the one percent sample skip logging and retain the status', async () => {
  const { events, finish } = await recordTiming(200, () => 0.01);
  assert.deepEqual(finish(), { upstreamStatus: 200 });
  assert.equal(events.length, 0);
});

test('fast successes in the one percent sample are marked as sampled', async () => {
  const { events, finish } = await recordTiming(201, () => 0.009);
  finish();
  assert.equal(events.length, 1);
  assert.equal(events[0].sampled, true);
});

test('successes at one second are always logged including time after headers', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const { events, finish } = await recordTiming(200, () => 0.99);
  now = 1000;
  finish();
  assert.equal(events[0].totalMs, 1000);
  assert.equal(events[0].failed, false);
  assert.equal(events[0].sampled, false);
});

test('non-2xx responses and timeouts after successful headers are always logged', async () => {
  const redirect = await recordTiming(302, () => 0.99);
  redirect.finish();
  assert.equal(redirect.events[0].sampled, false);

  const controller = new AbortController();
  const timeout = await recordTiming(200, () => 0.99, controller);
  controller.abort();
  timeout.finish({ failed: true });
  assert.equal(timeout.events[0].upstreamStatus, 200);
  assert.equal(timeout.events[0].outcome, 'timeout');
  assert.equal(timeout.events[0].sampled, false);
});

test('invalid identity responses with HTTP 200 are always logged', async t => {
  t.mock.method(Math, 'random', () => 0.99);
  const lines: string[] = [];
  const client = new AmrIdentityClient({
    apiUrl: 'https://identity.example.test', internalToken: randomUUID(),
    logger: createLogger({ sink: (_, line) => lines.push(line) }),
    fetcher: async () => Response.json({ active: true }),
  });
  await assert.rejects(client.lookupIdentity('private-subject'), { status: 503 });
  const row = lines.map(line => JSON.parse(line)).find(entry => entry.msg === 'AMR identity request timing');
  assert.equal(row.sampled, false);
});

test('identity normalization errors are logged once outside the success sample', async t => {
  t.mock.method(Math, 'random', () => 0.99);
  const lines: string[] = [];
  const client = new AmrIdentityClient({
    apiUrl: 'https://identity.example.test', internalToken: randomUUID(),
    logger: createLogger({ sink: (_, line) => lines.push(line) }),
    fetcher: async () => Response.json({
      active: true, authUserId: { toString: 'private-value' },
      workspace: { workspaceId: 'private-workspace', workspaceMemberId: 'private-member' },
    }),
  });
  await assert.rejects(client.lookupIdentity('private-subject'), TypeError);
  const events = lines.map(line => JSON.parse(line)).filter(row => row.msg === 'AMR identity request timing');
  assert.equal(events.length, 1);
  assert.equal(events[0].failed, true);
  assert.equal(events[0].sampled, false);
  assert.equal(events[0].upstreamStatus, 200);
  assert.doesNotMatch(lines.join(''), /private|identity\.example/);
});

test('slow malformed and interrupted HTTP 200 bodies are marked as failures', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  for (const body of ['{', new ReadableStream({ start(controller) { controller.error(new Error('private')); } })]) {
    const lines: string[] = [];
    const client = new AmrIdentityClient({
      apiUrl: 'https://identity.example.test', internalToken: randomUUID(),
      logger: createLogger({ sink: (_, line) => lines.push(line) }),
      fetcher: async () => {
        now += 1200;
        return new Response(body);
      },
    });
    await assert.rejects(client.lookupIdentity('private-subject'), { status: 503 });
    const row = lines.map(line => JSON.parse(line)).find(entry => entry.msg === 'AMR identity request timing');
    assert.equal(row.outcome, 'http');
    assert.equal(row.upstreamStatus, 200);
    assert.equal(row.sampled, false);
    assert.equal(row.failed, true);
    assert.doesNotMatch(lines.join(''), /private|identity\.example/);
  }
});

test('AMR timing follows the actual connection and never records request or response data', async t => {
  t.mock.method(Math, 'random', () => 0);
  const lines: string[] = [];
  const logger = createLogger({
    contextProvider: () => ({ request_id: 'request-correlation' }),
    sink: (_, line) => lines.push(line),
  });
  const internalToken = randomUUID();
  const authUserId = 'private-subject';
  const workspaceId = 'private-workspace';
  const email = 'private@example.test';
  const sockets = new Set();
  const server = createServer((req, res) => {
    sockets.add(req.socket);
    if (req.url?.includes('stall')) return;
    if (req.url?.includes('unavailable')) {
      res.writeHead(503).end(email);
      return;
    }
    res.end(JSON.stringify({ active: true, authUserId, email, appUserId: 'private-account',
      workspace: { workspaceId, workspaceMemberId: 'private-member' } }));
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const options = { apiUrl: 'http://127.0.0.1:' + address.port, internalToken, logger };
  const client = new AmrIdentityClient(options);
  for (let i = 0; i < 3; i++) {
    assert.equal((await client.lookupIdentity(authUserId, { externalWorkspaceId: workspaceId })).kind, 'ok');
  }
  const fresh = sockets.size;
  const short = new AmrIdentityClient({ ...options, timeoutMs: 100 });
  await Promise.all(['stall', 'unavailable'].map(id => assert.rejects(
    (id === 'stall' ? short : client).lookupIdentity(id), { status: 503 },
  )));

  for (const marker of [internalToken, authUserId, workspaceId, email, 'private-account', 'private-member', options.apiUrl]) {
    assert.equal(lines.some(line => line.includes(marker)), false, 'private data in identity log');
  }
  const events = lines.map(line => JSON.parse(line)).filter(row => row.msg === 'AMR identity request timing');
  assert.equal(events.length, 5);
  assert.equal(new Set(events.map(row => row.lookupId)).size, 5);
  for (const row of events) {
    assert.equal(row.sampled, row.upstreamStatus === 200 && row.totalMs < 1000);
    assert.equal(row.request_id, 'request-correlation');
    assert.ok(row.lookupId);
    assert.ok(row.totalMs >= 0);
  }
  const ok = events.filter(row => row.upstreamStatus === 200);
  assert.equal(ok.length, 3);
  assert.equal(ok.filter(row => row.reusedConnection === false).length, fresh);
  assert.equal(ok.filter(row => row.reusedConnection === true).length, 3 - fresh);
  for (const row of ok) {
    assert.equal(row.outcome, 'http');
    assert.equal(typeof row.queueAndConnectMs, 'number');
    assert.ok(row.queueAndConnectMs >= 0 && row.queueAndConnectMs <= row.responseHeadersMs);
    assert.ok(row.responseHeadersMs <= row.totalMs);
  }
  assert.ok(events.some(row => row.outcome === 'http' && row.upstreamStatus === 503));
  const timeout = events.find(row => row.outcome === 'timeout');
  assert.ok(timeout);
  assert.equal(timeout.upstreamStatus, undefined);
  assert.equal(timeout.responseHeadersMs, undefined);
});

test('transport failures omit unavailable phases and private error details', async t => {
  t.mock.method(Math, 'random', () => 0.99);
  const lines: string[] = [];
  const client = new AmrIdentityClient({
    apiUrl: 'https://identity.example.test', internalToken: randomUUID(),
    logger: createLogger({ sink: (_, line) => lines.push(line) }),
    fetcher: async input => { throw new Error('private detail ' + String(input)); },
  });
  await assert.rejects(client.lookupIdentity('private-subject'), { status: 503 });
  assert.doesNotMatch(lines.join(''), /private|identity\.example/);
  const row = lines.map(line => JSON.parse(line)).find(entry => entry.outcome === 'transport');
  assert.ok(row.lookupId);
  assert.equal(row.sampled, false);
  assert.equal(row.queueAndConnectMs, undefined);
  assert.equal(row.reusedConnection, undefined);
  assert.equal(row.responseHeadersMs, undefined);
  assert.equal(row.upstreamStatus, undefined);
});
