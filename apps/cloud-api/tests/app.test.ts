import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { createProbes, readiness, type Probes } from '../src/health.js';

const pass = async () => {};
const allGreen = { postgres: pass, redis: pass, storage: pass };

async function start(t: TestContext, probes: Probes) {
  const server = createApp('https://preview.example:443', probes);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); });
  const address = server.address();
  assert(address && typeof address !== 'string');
  return async (path: string, host = 'main.example', method = 'GET') => {
    const req = request({ host: '127.0.0.1', port: address.port, path, method, headers: { host } });
    req.end();
    const [res] = await once(req, 'response');
    let data = '';
    for await (const chunk of res) data += chunk;
    return { status: res.statusCode, headers: res.headers, body: JSON.parse(data) };
  };
}

test('main origin serves the landing response and health endpoints', async (t) => {
  const get = await start(t, allGreen);
  assert.equal((await get('/')).status, 200);
  assert.deepEqual((await get('/api/health/live')).body, { ok: true, status: 'live' });
  const ready = await get('/api/health/ready');
  assert.equal(ready.status, 200);
  assert(ready.body.version);
  assert.deepEqual(ready.body, {
    ok: true, status: 'ready', version: ready.body.version,
    checks: { postgres: true, redis: true, storage: true },
  });
});

test('preview allows only GET liveness, never dispatches probes or emits cookies', async (t) => {
  let calls = 0;
  const get = await start(t, { ...allGreen, postgres: async () => { calls++; } });
  const host = 'PREVIEW.Example:8443';
  const live = await get('/api/health/live?probe=1', host);
  assert.equal(live.status, 200);
  assert.equal(live.headers['set-cookie'], undefined);
  for (const path of ['/', '/api/projects', '/api/health/ready', '/api/health/live']) {
    const res = await get(path, host, path.endsWith('live') ? 'POST' : 'GET');
    assert.equal(res.status, 403);
    assert.deepEqual(res.body, { error: 'PREVIEW_ORIGIN_ISOLATED' });
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['set-cookie'], undefined);
  }
  assert.equal(calls, 0);
  assert.throws(() => createApp('https://example.org/path', allGreen));
});

test('missing dependencies never yield green readiness or block liveness', async (t) => {
  const get = await start(t, createProbes({}));
  const ready = await get('/api/health/ready');
  assert.equal(ready.status, 503);
  assert.deepEqual(ready.body.checks, { postgres: false, redis: false, storage: false });
  assert.equal(ready.body.errors.storage, 'unconfigured');
  assert.equal((await get('/api/health/live')).status, 200);
});

test('probes run concurrently, bound stalled checks and redact driver errors', async () => {
  let started = 0;
  const pending = readiness({
    postgres: async () => { started++; throw new Error('sensitive connection string'); },
    redis: async () => { started++; },
    storage: async () => { started++; await new Promise((resolve) => setTimeout(resolve, 50)); },
  }, 10);
  assert.equal(started, 3);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.deepEqual(result.checks, { postgres: false, redis: true, storage: false });
  assert.deepEqual(result.errors, { postgres: 'failed', redis: null, storage: 'timeout' });
});
