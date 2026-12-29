import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request, Server } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { healthPaths } from '../../gateway/health-paths.ts';
import { MOTION_RUNTIME_CONFIG_ROUTE } from '../../shared/spa-routes.ts';
import { TRAILER_ENDPOINT } from '../../src/contracts/trailer-recording.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';
import { createApiApp, registerHttpShutdown, type ApiEventBusPort, type ApiQueuesPort } from '../../src/entrypoints/api.ts';
import { apiHttpServerOptions } from '../../src/entrypoints/api-http-options.ts';
import { listenApi } from '../../src/entrypoints/api-listeners.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { ShutdownCoordinator, retireDrainingSockets } from '../../src/infra/shutdown.ts';
import { parseConfig } from '../../src/infra/config.ts';

const runtimeRoot = fileURLToPath(new URL('../../', import.meta.url));

function createApps(previewOrigin?: string, mode?: 'legacy' | 'scoped' | 'drain',
  trailerRuntime?: Parameters<typeof createApiApp>[0]['trailerRuntime'], shareOrigin?: string, port?: string) {
  const config = parseConfig({
    NODE_ENV: 'test',
    TRAILER_RECORDING_MODE: mode,
    TRAILER_BROKER_PORT: port,
    WORKER_ROLE: 'api',
    AUTH_MODE: 'dev',
    MODEL_GATEWAY_MODE: 'mock',
    APP_PUBLIC_ORIGIN: 'https://motion.example.test',
    PREVIEW_PUBLIC_ORIGIN: previewOrigin,
    WEB_PUBLISH_PUBLIC_ORIGIN: shareOrigin,
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
  });
  const eventBus = {
    publish: async () => {},
    subscribe: () => () => {},
    checkHealth: async () => true,
  } as unknown as ApiEventBusPort;
  return createApiApp({
    config,
    trailerRuntime,
    db: {} as unknown as Database,
    storage: {} as unknown as StoragePort,
    queues: {} as unknown as ApiQueuesPort,
    eventBus,
    runtimeRoot,
    disableWelcomeBootstrap: true,
  });
}

function createApp(...args: Parameters<typeof createApps>) {
  return createApps(...args).app;
}

describe('Studio runtime descriptor', () => {
  for (const [setting, previewOrigin, expected] of [
    ['no preview host', undefined, null],
    ['a preview host equal to the application host', 'https://motion.example.test', null],
    ['an isolated preview host', 'https://preview.example.test', 'https://preview.example.test'],
  ] as const) {
    it(`serves the same descriptor on both routes with ${setting}`, async () => {
      const app = createApp(previewOrigin);
      const bodies: string[] = [];
      for (const route of ['/__hyperframes_config', MOTION_RUNTIME_CONFIG_ROUTE]) {
        for (const query of ['', '?projectId=11111111-1111-4111-8111-111111111111']) {
          const response = await app.request(route + query);
          assert.equal(response.status, 200, route);
          assert.match(response.headers.get('content-type') ?? '', /^application\/json/, route);
          const text = await response.text();
          const body = JSON.parse(text) as { diskless?: unknown; mode?: unknown; previewOrigin?: unknown };
          assert.equal(body.diskless, true, route);
          assert.equal(body.mode, 'cloud-diskless', route);
          assert.equal(body.previewOrigin, expected, route);
          bodies.push(text);
        }
      }
      assert.equal(bodies[2], bodies[0]);
      assert.equal(bodies[3], bodies[1]);
      assert.notEqual(bodies[1], bodies[0]);
    });
  }

  it('serves the descriptor under the Motion API path', () => {
    assert.match(MOTION_RUNTIME_CONFIG_ROUTE, /^\/api\/motion\/[^/]+$/);
  });
});

it('only mounts the private recording handler in scoped and drain modes', async () => {
  let calls = 0;
  const runtime = {
    async handle() { calls++; return new Response(null, { status: 403 }); },
  } as unknown as NonNullable<Parameters<typeof createApiApp>[0]['trailerRuntime']>;
  const request = (mode?: 'scoped' | 'drain') => createApp(undefined, mode, runtime)
    .request('/internal/trailer-recording/claim', { method: 'POST' });
  await request();
  assert.equal(calls, 0);
  for (const mode of ['scoped', 'drain'] as const) assert.equal((await request(mode)).status, 403);
  assert.equal(calls, 2);
});

for (const mode of ['scoped', 'drain'] as const) {
  it(`confines ${mode} trailer requests to the API before dispatch on isolated hosts`, async () => {
    const calls: string[] = [];
    const runtime = {
      async handle(request: Request) {
        calls.push(request.url);
        return new Response(null, { status: 204 });
      },
    } as NonNullable<Parameters<typeof createApiApp>[0]['trailerRuntime']>;
    const preview = 'https://preview.example.test';
    const share = 'https://share.example.test';
    const app = createApp(preview, mode, runtime, share);
    const claim = (origin: string) => app.request(origin + TRAILER_ENDPOINT + '/claim', { method: 'POST' });
    const blocked = await claim(preview);
    assert.equal(blocked.status, 403);
    assert.equal((await blocked.json() as { code: string }).code, 'PREVIEW_ORIGIN_ISOLATED');
    assert.equal((await claim(share)).status, 404);
    assert.deepEqual(calls, []);
    const api = 'https://motion.example.test';
    assert.equal((await claim(api)).status, 204);
    assert.deepEqual(calls, [api + TRAILER_ENDPOINT + '/claim']);
  });
}

it('review: legacy rollback never exposes the cleanup runtime as a worker endpoint', async () => {
  let calls = 0;
  const runtime = {
    async handle() { calls++; return new Response(null, { status: 204 }); },
  } as unknown as NonNullable<Parameters<typeof createApiApp>[0]['trailerRuntime']>;
  const response = await createApp(undefined, 'legacy', runtime)
    .request('/internal/trailer-recording/submit', { method: 'POST' });
  assert.equal(calls, 0);
  assert.notEqual(response.status, 204);
});

it('review: cleanup runs without dispatch, follows empty windows and stops on shutdown', async t => {
  const { startTrailerCleanup } = await import('../../src/services/trailer-dispatch.ts');
  t.mock.timers.enable({ apis: ['setInterval'] });
  let close!: () => void | Promise<void>;
  const seen: (string | undefined)[] = [];
  startTrailerCleanup({ async sweep(cursor) {
    seen.push(cursor);
    return { cleaned: 0, errors: 0, next: 'next' };
  } }, { register(_name, stop) { close = stop; } });
  t.mock.timers.tick(30_000);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(30_000);
  await close();
  t.mock.timers.tick(30_000);
  assert.deepEqual(seen, [undefined, 'next']);
});

function send(port: number, path: string, method = 'POST', forwarded = true) {
  return new Promise<number | undefined>((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port, path, method,
      headers: forwarded ? {
        'x-forwarded-for': '127.0.0.1', 'x-forwarded-host': '127.0.0.1',
        forwarded: 'for=127.0.0.1;proto=https', 'x-original-url': TRAILER_ENDPOINT + '/claim',
      } : {},
    }, res => {
      res.resume();
      res.once('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}

async function reservePort() {
  const socket = createServer(peer => peer.destroy());
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  assert.ok(address && typeof address === 'object');
  return { port: address.port, close: () => new Promise<void>(resolve => socket.close(() => resolve())) };
}

it('exits directly on a main port conflict without a private recording listener', async t => {
  const occupied = await reservePort();
  t.after(occupied.close);
  const address = '127.0.0.1:' + occupied.port;
  // Measure from the real bind failure, independently of cold startup and module loading.
  const probe = `
    import { tracingChannel } from 'node:diagnostics_channel';
    tracingChannel('net.server.listen').error.subscribe(() => console.error('bind-failed-at', Date.now()));
  `;
  const child = spawn(process.execPath, [
    '--import', 'data:text/javascript,' + encodeURIComponent(probe), 'src/entrypoints/api.ts',
  ], {
    cwd: runtimeRoot, timeout: 45_000,
    env: {
      NODE_ENV: 'test', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock', TMPDIR: tmpdir(),
      BIND_HOST: '127.0.0.1', PORT: String(occupied.port), AWS_EC2_METADATA_DISABLED: 'true',
      // Keep dependency connections local. The occupied socket immediately closes them.
      DATABASE_URL: 'postgres://' + address + '/fixture', REDIS_URL: 'redis://' + address,
    },
  });
  let logs = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', chunk => { logs += chunk; });
  }
  const [code, signal] = await once(child, 'close');
  const exitedAt = Date.now();
  assert.equal(signal, null);
  assert.equal(code, 1);
  assert.match(logs, /Fatal API server startup failure/);
  assert.match(logs, /EADDRINUSE/);
  assert.doesNotMatch(logs, /listen-failed|Graceful shutdown|Shutdown hook|Trailer recording listener started/);
  const failure = /bind-failed-at (\d+)/.exec(logs);
  assert.ok(failure);
  assert.ok(exitedAt - Number(failure[1]) < 5_000, 'binding failure must exit without waiting for a drain');
});

it('requires a valid port and keeps the private listener off for legacy or absent configuration', () => {
  for (const value of ['', '0', '65536', 'abc', '123.4']) {
    assert.throws(() => createApps(undefined, 'legacy', undefined, undefined, value), /TRAILER_BROKER_PORT/);
  }
  assert.equal(createApps(undefined, 'legacy', undefined, undefined, '1234').recordingApp, undefined);
  assert.equal(createApps().recordingApp, undefined);
});

for (const mode of ['scoped', 'drain'] as const) {
  it(`serves ${mode} recording only over loopback and drains in-flight requests`, async t => {
    const reserved = await reservePort();
    const port = reserved.port;
    await reserved.close();
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let calls = 0;
    const runtime = {
      async handle(_request: Request) {
        calls++;
        started.resolve();
        await finish.promise;
        return new Response(null, { status: 204 });
      },
    } as NonNullable<Parameters<typeof createApiApp>[0]['trailerRuntime']>;
    const { app, recordingApp } = createApps(undefined, mode, runtime, undefined, String(port));
    assert.ok(recordingApp);
    const { server, listeners, close } = await listenApi(
      { PORT: 0, BIND_HOST: '127.0.0.1', TRAILER_BROKER_PORT: port },
      app.fetch, recordingApp.fetch, createLogger({ sink() {} }),
    );
    const shutdown = new ShutdownCoordinator();
    let dependenciesClosed = false;
    shutdown.register('dependencies', () => { dependenciesClosed = true; });
    registerHttpShutdown(shutdown, close);
    for (const listener of listeners) retireDrainingSockets(listener, shutdown);
    t.after(async () => { finish.resolve(); await shutdown.shutdown('cleanup'); });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    assert.deepEqual(listeners[0].address(), { address: '127.0.0.1', family: 'IPv4', port });
    const main = address.port;
    for (const path of [
      TRAILER_ENDPOINT, TRAILER_ENDPOINT + '/', TRAILER_ENDPOINT + '/claim?x=1',
      '/INTERNAL/Trailer-Recording/claim', '//internal///trailer-recording//read',
      '/internal%2Ftrailer-recording/submit', '/%69nternal/trailer%2Drecording/claim',
      '/internal%255ctrailer-recording/claim', '/foo/../internal/./trailer-recording/fail',
      '/internal/x/%2e%2e/trailer-recording/submit/', '/internal/trailer-recording/claim/',
    ]) {
      for (const method of ['POST', 'GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE']) {
        assert.equal(await send(main, path, method), 404, method + ' ' + path);
      }
    }
    for (const action of ['claim', 'read', 'submit', 'fail']) {
      assert.equal(await send(main, TRAILER_ENDPOINT + '/' + action), 404);
    }
    assert.equal(await send(main, healthPaths.live, 'GET'), 200);
    assert.equal(await send(main, '/metrics', 'GET', false), 200);
    assert.equal(await send(port, healthPaths.live, 'GET'), 404);
    assert.equal(await send(port, '/metrics', 'GET'), 404);
    assert.equal(await send(port, TRAILER_ENDPOINT + '/claim', 'GET'), 404);
    assert.equal(calls, 0);
    const response = send(port, TRAILER_ENDPOINT + '/submit');
    await started.promise;
    const closing = shutdown.shutdown('SIGTERM');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(dependenciesClosed, false);
    assert.ok(listeners.every(listener => !listener.listening));
    finish.resolve();
    assert.equal(await response, 204);
    assert.equal(await closing, true);
    assert.equal(dependenciesClosed, true);
    assert.equal(calls, 1);
  });
}

it('keeps the Game idle timeout on the main listener only, with and without a recording port', async t => {
  const reserved = await reservePort();
  await reserved.close();
  for (const port of [undefined, reserved.port]) {
    const { server, listeners, close } = await listenApi(
      { BIND_HOST: '127.0.0.1', PORT: 0, TRAILER_BROKER_PORT: port },
      () => new Response(), port ? () => new Response() : undefined, createLogger({ sink() {} }),
      { serverOptions: apiHttpServerOptions(true) },
    );
    t.after(close);
    assert.ok(server instanceof Server);
    assert.equal(server.keepAliveTimeout, 3_660_000);
    assert.equal(listeners.length, port ? 2 : 1);
    if (port) {
      const broker = listeners.find(listener => listener !== server);
      assert.ok(broker instanceof Server);
      assert.equal(broker.keepAliveTimeout, 5_000);
    }
  }
});

it('fails startup with an explicit log on a private bind error and unwinds a partial startup', async t => {
  const occupied = await reservePort();
  t.after(occupied.close);
  const lines: string[] = [];
  const logger = createLogger({ sink: (_, line) => lines.push(line) });
  const bind = (main: number, broker: number) => listenApi(
    { PORT: main, BIND_HOST: '127.0.0.1', TRAILER_BROKER_PORT: broker },
    () => new Response(), () => new Response(), logger,
  );
  await assert.rejects(bind(0, occupied.port), { code: 'EADDRINUSE' });
  assert.match(lines.join(' '), /Failed to bind trailer recording listener/);
  assert.match(lines.join(' '), /EADDRINUSE/);
  await assert.rejects(bind(occupied.port, occupied.port), /dedicated port/);
  const free = await reservePort();
  await free.close();
  await assert.rejects(bind(occupied.port, free.port), { code: 'EADDRINUSE' });
  const retry = await bind(0, free.port);
  await retry.close();
});
