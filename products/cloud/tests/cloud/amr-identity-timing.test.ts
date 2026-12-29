import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { AmrIdentityClient } from '../../src/auth/amr-identity.ts';
import { createLogger } from '../../src/infra/logger.ts';

test('AMR timing follows the actual connection and never records request or response data', async t => {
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

test('transport failures omit unavailable phases and private error details', async () => {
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
  assert.equal(row.queueAndConnectMs, undefined);
  assert.equal(row.reusedConnection, undefined);
  assert.equal(row.responseHeadersMs, undefined);
  assert.equal(row.upstreamStatus, undefined);
});
