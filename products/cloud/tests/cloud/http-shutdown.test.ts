import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { describe, it, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { apiHttpServerOptions } from '../../src/entrypoints/api-http-options.ts';
import { registerHttpShutdown } from '../../src/entrypoints/api.ts';
import { ShutdownCoordinator, closeHttpServerWithDrain, retireDrainingSockets } from '../../src/infra/shutdown.ts';

async function openSocket(server: http.Server, t: TestContext) {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
  t.after(() => {
    socket.destroy();
    server.closeAllConnections();
    server.close();
  });
  let data = '';
  const eof = new Promise<void>((resolve, reject) => {
    socket.setEncoding('utf8').on('data', chunk => { data += chunk; });
    socket.once('end', resolve).once('error', reject);
  });
  return { socket, readToEnd: async () => { await eof; return data; } };
}

describe('HTTP and Cloud Bridge shutdown order (OPEND-6399)', () => {
  it('lets a conversation request in flight at SIGTERM complete before the bridge refuses requests', async () => {
    const order: string[] = [];
    let bridgeClosed = false;
    let release!: () => void;
    const released = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const requestStarted = new Promise<void>(resolve => { started = resolve; });
    // Stands in for a conversation request: it answers 503 like the bridge once the bridge is closed.
    const server = http.createServer(async (_req, res) => {
      started();
      await released;
      res.writeHead(bridgeClosed ? 503 : 200).end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const response = new Promise<number>((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: '/motion-api/super-agent/chats' }, res => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }).on('error', reject);
      });
      await requestStarted;

      const coordinator = new ShutdownCoordinator({ timeoutMs: 2_000 });
      registerHttpShutdown(
        coordinator,
        async () => {
          await closeHttpServerWithDrain(server, { activeDrainTimeoutMs: 200 });
          order.push('http-server');
        },
        async () => ({
          drain: () => { order.push('drain'); },
          close: async () => { bridgeClosed = true; order.push('cloud-bridge'); },
        }),
      );
      const shutdown = coordinator.shutdown('SIGTERM');
      setTimeout(release, 20);

      assert.equal(await response, 200);
      assert.equal(await shutdown, true);
      assert.deepEqual(order, ['drain', 'http-server', 'cloud-bridge']);
    } finally {
      server.closeAllConnections?.();
      server.close();
    }
  });

  it('forgets a queued response when a client abandons a pipeline before the first reply', { timeout: 5000 }, async t => {
    const server = http.createServer();
    const coordinator = new ShutdownCoordinator();
    retireDrainingSockets(server, coordinator);
    const queued = Promise.withResolvers<http.ServerResponse>();
    let first = true;
    server.on('request', (_req, res) => {
      if (!first) queued.resolve(res);
      first = false;
    });
    const { socket } = await openSocket(server, t);
    const connected = once(server, 'connection');
    socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n'.repeat(2));
    const [peer] = await connected;
    const pending = await queued.promise;
    // Simulate runtimes that only notify the response assigned to the socket.
    pending.removeAllListeners('close');
    const closed = once(peer, 'close');
    socket.destroy();
    await closed;

    // A destroyed response can ignore header writes. Detect even a read by the drain hook.
    let inspected = false;
    Object.defineProperty(pending, 'headersSent', { get() { inspected = true; return false; } });
    await coordinator.shutdown('SIGTERM');
    assert.equal(inspected, false);
  });

  it('retires a draining keep-alive socket only after all pipelined responses flush', { timeout: 5000 }, async t => {
    const server = http.createServer();
    const coordinator = new ShutdownCoordinator();
    retireDrainingSockets(server, coordinator);
    const replies: http.ServerResponse[] = [];
    const queued = new Promise<void>(resolve => {
      server.on('request', (_req, res) => {
        replies.push(res);
        if (replies.length === 2) resolve();
      });
    });
    const { socket, readToEnd } = await openSocket(server, t);
    socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n'.repeat(2));
    await queued;
    replies[0].writeHead(200, { 'Content-Length': 5 }).flushHeaders();
    await coordinator.shutdown('SIGTERM');
    await new Promise<void>(resolve => replies[0].end('first', resolve));
    const body = 'second'.repeat(65536);
    replies[1].writeHead(200, { 'Content-Length': body.length }).end(body);
    const data = await readToEnd();
    assert.equal(data.match(/HTTP\/1.1 200 OK/g)?.length, 2);
    assert.ok(data.includes('\r\n\r\nfirstHTTP/1.1'));
    assert.equal(data.match(/Connection: close/gi)?.length, 1);
    assert.ok(data.endsWith('\r\n\r\n' + body));
  });

  it('closes an already streaming socket after the final chunk without waiting for keep-alive expiry', { timeout: 5000 }, async t => {
    const server = http.createServer();
    server.keepAliveTimeout = 30_000;
    const coordinator = new ShutdownCoordinator();
    retireDrainingSockets(server, coordinator);
    const response = new Promise<http.ServerResponse>(resolve => {
      server.once('request', (_req, res) => {
        res.write('data: running\n\n');
        resolve(res);
      });
    });
    const { socket, readToEnd } = await openSocket(server, t);
    socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
    const res = await response;
    await coordinator.shutdown('SIGTERM');
    res.end('data: idle\n\n');
    const data = await readToEnd();
    assert.match(data, /data: running[\s\S]*data: idle/);
    assert.ok(data.endsWith('0\r\n\r\n'));
  });

  it('registers only the HTTP server without the Cloud Bridge', async () => {
    const order: string[] = [];
    const coordinator = new ShutdownCoordinator({ timeoutMs: 1_000 });
    registerHttpShutdown(coordinator, async () => { order.push('http-server'); });
    assert.equal(await coordinator.shutdown('SIGTERM'), true);
    assert.deepEqual(order, ['http-server']);
  });
});

describe('Game API connection lifetime', () => {
  for (const [product, isGame, idleTimeout] of [
    ['OpenGame', true, 3_660_000],
    ['OpenMotion', false, 5_000],
  ] as const) {
    it(`preserves Node's request deadlines for ${product}`, async t => {
      const server = http.createServer(apiHttpServerOptions(isGame));
      t.after(() => { server.close(); });
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      assert.equal(server.keepAliveTimeout, idleTimeout);
      assert.equal(server.headersTimeout, 60_000);
      assert.equal(server.requestTimeout, 300_000);
    });
  }

  it('keeps a socket reusable past the default idle deadline and drains it alongside a pending request', { timeout: 15_000 }, async t => {
    const server = http.createServer(apiHttpServerOptions(true));
    const coordinator = new ShutdownCoordinator();
    registerHttpShutdown(coordinator, () => closeHttpServerWithDrain(server));
    retireDrainingSockets(server, coordinator);

    const pending = Promise.withResolvers<http.ServerResponse>();
    server.on('request', (req, res) => {
      if (req.url === '/pending') pending.resolve(res);
      else res.end('ok');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    t.after(() => {
      agent.destroy();
      server.closeAllConnections();
      server.close();
    });
    const request = () => new Promise<http.ClientRequest>((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, agent }, res => {
        res.resume().on('end', () => resolve(req)).on('error', reject);
      }).on('error', reject);
    });
    await request();
    await delay(6_200);
    const reused = await request();
    assert.equal(reused.reusedSocket, true);
    const idleClosed = once(reused.socket!, 'close');

    const active = new Promise<string>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/pending' }, res => {
        let body = '';
        res.setEncoding('utf8').on('data', chunk => { body += chunk; });
        res.on('end', () => resolve(body)).on('error', reject);
      }).on('error', reject);
    });
    const res = await pending.promise;
    const shutdown = coordinator.shutdown('SIGTERM');
    // The idle socket must close before the active response finishes.
    await idleClosed;
    res.end('completed');
    assert.equal(await active, 'completed');
    assert.equal(await shutdown, true);
  });
});
