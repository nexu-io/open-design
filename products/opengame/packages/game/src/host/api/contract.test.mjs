import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { productApiPrefix } from '@opendesignai/contracts';
import { LEGACY_API_PREFIX } from '../../../../../shared/api-paths.ts';
import { createGameApi } from './index.ts';
import { apiUrl } from './paths.ts';

const origin = 'https://game.invalid';
const base = origin + productApiPrefix('game');
const rows = readFileSync(new URL('../../../../../docs/game-api-table.md', import.meta.url), 'utf8')
  .split('\n').filter(line => /^\| [A-Z]+ \|/.test(line))
  .map(line => line.split('|').slice(1, -1).map(value => value.trim()));

function fixture(t, fetch) {
  const controller = new AbortController();
  const listeners = new Set();
  const account = { owner: () => 'owner', subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const api = createGameApi({ origin, account, sdk: { fetch }, signal: controller.signal });
  t.after(() => controller.abort());
  return { api, change: () => listeners.forEach(fn => fn()) };
}

test('all documented Game routes preserve the product prefix, query, method, body and headers', async t => {
  const { api } = fixture(t, (url, init) => {
    assert.equal(init.mode, 'same-origin');
    return new Request(url, init);
  });
  const keys = new Set();
  for (const row of rows) {
    assert.equal(row.length, 8);
    const [method, path, request, response, headers, upstream, oidc, anonymous] = row;
    const key = method + ' ' + path + ' ' + request;
    assert.ok(!keys.has(key), key);
    keys.add(key);
    assert.match(upstream, /^[CM]$/);
    assert.match(anonymous, /^(yes|no|pin)$/);
    assert.match(oidc, /^(owner\+?|public|missing|signed|local|legacy|new)$/);
    assert.equal(response.startsWith('SSE'), headers === 'E');
    const query = request.startsWith('?') ? '?' + request.slice(1).split(',').map(k => k.includes('=') ? k : k + '=a%2Bb').join('&') : '';
    const route = path.replace(/:\w+/g, 'one').replace('*file', 'level/index.html') + query;
    const expected = productApiPrefix('game') + route;
    assert.equal(apiUrl(expected), expected);
    const init = { method, headers: new Headers() };
    if (headers.includes('J')) {
      init.headers.set('Content-Type', 'application/json');
      init.body = JSON.stringify({ id: 'one' });
    }
    if (headers.includes('A')) init.headers.set('Accept', 'application/json');
    if (headers === 'E') init.headers.set('Accept', 'text/event-stream');
    const result = await api.request(LEGACY_API_PREFIX + route, init);
    assert.equal(result.url, origin + expected);
    assert.equal(result.method, method);
    assert.deepEqual([...result.headers], [...init.headers]);
    assert.equal(await result.text(), init.body ?? '');
  }
  for (const route of ['GET /games/locales/:sha256.json –', 'GET /games/runtime-config –', 'POST /games/model-preview-ticket {path}',
    'GET /super-agent/chats/:id/events –', 'POST /super-agent/uploads/:id/confirm –']) assert.ok(keys.has(route), route);
});

test('locale dictionaries preserve the digest, anonymous request and immutable response', async t => {
  const path = '/games/locales/' + 'a'.repeat(64) + '.json';
  const cache = 'public, max-age=31536000, immutable';
  const { api } = fixture(t, (url, init) => {
    assert.equal(url.href, base + path);
    assert.equal(init.method ?? 'GET', 'GET');
    assert.deepEqual([...new Headers(init.headers)], []);
    return Response.json({}, { headers: { 'Cache-Control': cache } });
  });
  assert.equal((await api.request('/cloud-api' + path)).headers.get('cache-control'), cache);
});

test('runtime configuration is read anonymously without supplying a region from the product', async t => {
  const config = { publishMarket: 'cn', previewOrigin: 'https://preview.invalid' };
  const { api } = fixture(t, (url, init) => {
    assert.equal(url.href, base + '/games/runtime-config');
    assert.equal(init.method ?? 'GET', 'GET');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.deepEqual([...new Headers(init.headers)], []);
    return Response.json(config);
  });
  const res = await api.request(api.url('game', '/games/runtime-config'), { cache: 'no-store', redirect: 'error' });
  assert.deepEqual(await res.json(), config);
});

const uploadId = '7a907916-e51a-435f-8b3c-044514ac289f';
const uploadUrl = 'https://storage.invalid/put?signature=fixture';
function upload(api) {
  return api.request('/cloud-api/super-agent/uploads', {
    method: 'POST', body: new File(['abc'], 'a b.txt'),
    headers: {
      'X-File-Name': 'a%20b.txt', 'X-File-Path': 'folder%2Fa%20b.txt',
      'X-Super-Agent-Chat-Id': 'chat', 'Content-Type': 'text/plain',
    },
  });
}

test('only the signed PUT carries bytes, with no session, release or chat headers', async t => {
  const calls = [];
  const { api } = fixture(t, (url, init) => {
    calls.push([url.href, init]);
    return Response.json(calls.length === 1 ? { uploadId, uploadUrl } : { attachment: { id: 'saved' } });
  });
  const put = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url.href, uploadUrl);
    assert.equal(init.method, 'PUT');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.deepEqual([...new Headers(init.headers)], [['content-type', 'application/octet-stream']]);
    assert.equal(await init.body.text(), 'abc');
    return new Response(null, { status: 204 });
  });
  assert.deepEqual(await (await upload(api)).json(), { attachment: { id: 'saved' } });
  assert.equal(put.mock.callCount(), 1);
  const prefix = base + '/super-agent/uploads/';
  assert.deepEqual(calls.map(([url, init]) => [url, init.method]), [
    [prefix + 'tickets', 'POST'], [prefix + uploadId + '/confirm', 'POST'],
  ]);
  assert.deepEqual(JSON.parse(calls[0][1].body), {
    name: 'a b.txt', relativePath: 'folder/a b.txt', chatId: 'chat', mimeType: 'text/plain', sizeBytes: 3,
  });
  assert.equal(calls[1][1].body, undefined);
});

test('ticket failures, invalid storage targets, failed PUT and account changes never trigger confirmation', async t => {
  let ticket;
  let calls = 0;
  const { api, change } = fixture(t, () => { calls++; return ticket; });
  ticket = Response.json({ error: 'too large' }, { status: 413 });
  assert.equal((await upload(api)).status, 413);
  for (const url of [origin, 'http://storage.invalid']) {
    ticket = Response.json({ uploadId, uploadUrl: url });
    await assert.rejects(upload(api), /Invalid Game upload/);
  }
  const put = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 403 }));
  ticket = Response.json({ uploadId, uploadUrl });
  await assert.rejects(upload(api), /403/);
  put.mock.mockImplementation(async (_url, init) => {
    change();
    assert.ok(init.signal.aborted);
    return new Response();
  });
  ticket = Response.json({ uploadId, uploadUrl });
  await assert.rejects(upload(api), { name: 'AbortError' });
  assert.equal(calls, 5);
});

const downloadUrl = 'https://storage.invalid/game-export-staging/one?X-Amz-SignedHeaders=host%3Bx-game-export-proof&X-Amz-Expires=60&X-Amz-Signature=fixture';
const downloadProof = 'b'.repeat(64);

test('mounted ZIP reads exchange only the authorized report through the gateway', async t => {
  const { api } = fixture(t, (url, init) => {
    assert.equal(url.href, base + '/games/demo/export?revision=rev1&bundle=es2017&report=1');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    return Response.json({ downloadUrl, downloadProof });
  });
  const get = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url.href, downloadUrl);
    assert.equal(init.method, 'GET');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.deepEqual([...new Headers(init.headers)], [['x-game-export-proof', downloadProof]]);
    return new Response('package');
  });
  const result = await api.request(LEGACY_API_PREFIX + '/games/demo/export?revision=rev1&bundle=es2017');
  assert.equal(await result.text(), 'package');
  assert.equal(get.mock.callCount(), 1);
});

test('failed export reports, unsigned targets and account changes cannot start a download', async t => {
  let report;
  const { api, change } = fixture(t, () => report);
  const get = t.mock.method(globalThis, 'fetch', () => new Response());
  const read = () => api.request(base + '/games/demo/export');
  report = Response.json({}, { status: 403 });
  assert.equal((await read()).status, 403);
  for (const url of [downloadUrl.replace('https:', 'http:'), downloadUrl.replace('storage.invalid', 'game.invalid'),
    downloadUrl.replace('60', '3600'), downloadUrl.replace('x-game-export-proof', 'other'), base + '/games/demo/export']) {
    report = Response.json({ downloadUrl: url, downloadProof });
    await assert.rejects(read(), /Invalid Game export ticket/);
  }
  report = Response.json({ downloadUrl });
  await assert.rejects(read(), /Invalid Game export ticket/);
  report = { ok: true, async json() { change(); return { downloadUrl, downloadProof }; } };
  await assert.rejects(read(), { name: 'AbortError' });
  assert.equal(get.mock.callCount(), 0);
});
