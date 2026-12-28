import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MOTION_RUNTIME_CONFIG_ROUTE } from '../../shared/spa-routes.ts';
import { TRAILER_ENDPOINT } from '../../src/contracts/trailer-recording.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';
import { createApiApp, type ApiEventBusPort, type ApiQueuesPort } from '../../src/entrypoints/api.ts';
import { parseConfig } from '../../src/infra/config.ts';

const runtimeRoot = fileURLToPath(new URL('../../', import.meta.url));

function createApp(previewOrigin?: string, mode?: 'legacy' | 'scoped' | 'drain',
  trailerRuntime?: Parameters<typeof createApiApp>[0]['trailerRuntime'], shareOrigin?: string) {
  const config = parseConfig({
    NODE_ENV: 'test',
    TRAILER_RECORDING_MODE: mode,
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
  }).app;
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
