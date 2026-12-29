import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { configureModelCatalogCursorSecret, resetModelCatalogCacheForTests, searchModels } from '../gateway/model-catalog.ts';
import { GAME_ASSETS_RESOURCE_ID } from '../shared/prism-game-assets.ts';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { handler } from '../server.ts';
import { pluginRoot } from '../hyperframes.ts';
import { fixture } from './fixtures.ts';

function model(slug: string, provider = 'polyhaven') {
  const oga = provider === 'opengameart';
  return { id: `${provider}:${slug}`, provider, title: slug, type: 'model', price: { free: true },
    url: oga ? `https://opengameart.org/content/${slug}` : `https://polyhaven.com/a/${slug}`,
    thumbnailUrl: oga ? 'https://opengameart.org/example.png' : 'https://cdn.polyhaven.com/example.png' };
}

test('HTTP and MCP share replayable cursors covering clipped provider windows and buffered cards', t => fixture(async store => {
  const local = globalThis.fetch;
  const gateway = mcpHttpFor(store);
  const server = createServer((req, res) => { void handler(req, res, store, { runtimeRoot: pluginRoot }); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as {port: number}).port}`;
  const calls: string[] = [];
  let fail = false;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.pathname.includes(GAME_ASSETS_RESOURCE_ID)) return new Response(null, { status: 503 });
    const providers = url.searchParams.get('providers')!.split(',');
    const offset = Number(url.searchParams.get('offset'));
    const limit = Number(url.searchParams.get('limit'));
    calls.push(`${providers.length}:${offset}`);
    if (fail) throw new Error('Offline');
    const sources = ['polyhaven', 'opengameart'].filter(p => providers.includes(p));
    const rows = sources.map(p => Array.from({ length: p === 'polyhaven' ? 35 : 5 }, (_, i) => model(`item-${i}`, p)).slice(offset, offset + limit));
    return Response.json({ results: rows.flat().slice(0, limit), providers: sources.map((p, i) => ({ provider: p, status: 'ok', count: rows[i].length, total: p === 'polyhaven' ? 35 : 5 })) });
  });
  try {
    const path = `${origin}/motion-api/model-catalog/search?q=clipped`;
    const first = await (await local(path)).json();
    assert.equal(first.models.length, 24);
    assert.ok(first.nextCursor);
    fail = true;
    const unavailable = await local(`${path}&cursor=${encodeURIComponent(first.nextCursor)}`);
    assert.equal(unavailable.status, 503);
    assert.match((await unavailable.json()).error, /unavailable/);
    fail = false;
    const { token } = await gateway.tokenStore.create('read', 'read', `${origin}/mcp`);
    const mcp = await (await local(`${origin}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'openmotion_asset_manage', arguments: { action: 'search_models', query: 'clipped', dimension: '3d', cursor: first.nextCursor } } }) })).json();
    const second = mcp.result.structuredContent;
    assert.equal(second.models.length, 16);
    assert.equal(second.nextCursor, null);
    assert.equal(new Set([...first.models, ...second.models].map(x => x.id)).size, 40);
    assert.deepEqual(await (await local(`${path}&cursor=${first.nextCursor}`)).json(), second);
    assert.deepEqual(calls, ['8:0', '1:24', '1:0', '1:24', '1:0']);
    await assert.rejects(searchModels('clipped', '2d', first.nextCursor), /cursor/);
    await assert.rejects(searchModels('other', '3d', first.nextCursor), /cursor/);
  } finally { await gateway.close(); await new Promise<void>(resolve => server.close(() => resolve())); }
}, false));

test('mixed home keeps interleaved overflow, repeated providers and empty windows terminate', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.pathname.includes(GAME_ASSETS_RESOURCE_ID)) return new Response(null, { status: 503 });
    calls++;
    const q = url.searchParams.get('q');
    const repeats = q === 'repeats';
    const empty = q === 'empty';
    const results = empty ? [] : Array.from({ length: repeats ? 24 : 8 }, (_, i) => model(`${q}-${i}`));
    return Response.json({ results, providers: [{ provider: 'polyhaven', count: results.length, status: 'ok', ...(empty ? { total: 0 } : repeats ? {} : { total: 8 }) }] });
  });
  const first = await searchModels('');
  const second = await searchModels('', '3d', first.nextCursor);
  assert.equal(calls, 4);
  assert.deepEqual(first.models.slice(0, 4).map(x => x.title), ['plant-0', 'building-0', 'character-0', 'vehicle-0']);
  assert.deepEqual(second.models.slice(0, 4).map(x => x.title), ['plant-6', 'building-6', 'character-6', 'vehicle-6']);
  assert.equal(second.models.length, 8);
  assert.equal(second.nextCursor, null);
  const repeated = await searchModels('repeats');
  assert.deepEqual(await searchModels('repeats', '3d', repeated.nextCursor), { models: [], nextCursor: null });
  assert.deepEqual(await searchModels('empty'), { models: [], nextCursor: null });
});

test('mixed 2D searches deduplicate UI and sprite IDs across topics and buffered pages', async t => {
  const queried: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input), type = url.searchParams.get('type')!;
    if (url.pathname.includes(GAME_ASSETS_RESOURCE_ID)) return new Response(null, { status: 503 });
    queried.push(type);
    const results = Array.from({ length: 20 }, (_, i) => {
      const slug = i === 0 ? 'same-pack' : `${type}-${i}`;
      return { provider: 'kenney', id: `kenney:${slug}`, title: slug, price: { free: true }, type,
        url: `https://kenney.nl/assets/${slug}`, thumbnailUrl: 'https://kenney.nl/preview.png' };
    });
    return Response.json({ results, providers: [{ provider: 'kenney', status: 'ok', count: 20, total: 20 }, {provider: 'opengameart', status: 'skipped', count: 0}] });
  });
  const first = await searchModels('spring', '2d');
  const second = await searchModels('spring', '2d', first.nextCursor);
  assert.deepEqual(queried.sort(), ['sprite', 'ui']);
  assert.equal(first.models.length, 24);
  assert.equal(second.models.length, 15);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set([...first.models, ...second.models].map(x => x.id)).size, 39);
});

test('local-only built-in kit cursors work across replicas without shared in-memory state', async () => {
  resetModelCatalogCacheForTests();
  const first = await searchModels('opengame-kits', '3d');
  assert.equal(first.models.length, 24);
  assert.ok(first.nextCursor?.startsWith('v1l.'));

  // Simulate routing page 2 to a different cloud replica with an empty in-memory continuation cache.
  resetModelCatalogCacheForTests();
  const second = await searchModels('opengame-kits', '3d', first.nextCursor);
  assert.ok(second.models.length > 0);
  const combined = [...first.models, ...second.models];
  assert.equal(new Set(combined.map(item => item.id)).size, combined.length);

  // Query/dimension mismatch and malformed local cursors still fail closed with a cursor error.
  await assert.rejects(searchModels('opengame-kits', '2d', first.nextCursor), /cursor/);
  await assert.rejects(searchModels('other', '3d', first.nextCursor), /cursor/);
  await assert.rejects(searchModels('opengame-kits', '3d', 'v1l.not-valid-json'), /cursor/);
});

test('signed remote catalog cursors work across replicas and reject tampering or secret mismatch', async t => {
  resetModelCatalogCacheForTests();
  const secret = 'test-cloud-session-secret-with-32-plus-bytes';
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.pathname.includes(GAME_ASSETS_RESOURCE_ID)) return new Response(null, { status: 503 });
    const providers = url.searchParams.get('providers')!.split(',');
    const offset = Number(url.searchParams.get('offset'));
    const limit = Number(url.searchParams.get('limit'));
    const sources = ['polyhaven', 'opengameart'].filter(p => providers.includes(p));
    const rows = sources.map(p => Array.from({ length: p === 'polyhaven' ? 35 : 5 }, (_, i) => model(`multi-${i}`, p)).slice(offset, offset + limit));
    return Response.json({ results: rows.flat().slice(0, limit), providers: sources.map((p, i) => ({ provider: p, status: 'ok', count: rows[i].length, total: p === 'polyhaven' ? 35 : 5 })) });
  });

  const first = await searchModels('replica', '3d', undefined, undefined, { cursorSecret: secret });
  assert.equal(first.models.length, 24);
  assert.ok(first.nextCursor?.startsWith('v1s.'));

  // Simulate hitting a different cloud replica with empty in-memory state but the same SESSION_SECRET.
  resetModelCatalogCacheForTests();
  const second = await searchModels('replica', '3d', first.nextCursor, undefined, { cursorSecret: secret });
  assert.equal(second.models.length, 16);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set([...first.models, ...second.models].map(x => x.id)).size, 40);

  // Tampering, missing/wrong secret, or query/dimension mismatch must fail closed.
  resetModelCatalogCacheForTests();
  await assert.rejects(searchModels('replica', '3d', first.nextCursor), /cursor/);
  await assert.rejects(searchModels('replica', '3d', first.nextCursor, undefined, { cursorSecret: 'wrong-secret' }), /cursor/);
  await assert.rejects(searchModels('replica', '3d', `${first.nextCursor}x`, undefined, { cursorSecret: secret }), /cursor/);
  await assert.rejects(searchModels('other', '3d', first.nextCursor, undefined, { cursorSecret: secret }), /cursor/);
  await assert.rejects(searchModels('replica', '2d', first.nextCursor, undefined, { cursorSecret: secret }), /cursor/);
});

test('MCP openmotion_asset_manage accepts stateless v1l and signed v1s cursors across replicas', t => fixture(async store => {
  const local = globalThis.fetch;
  const gateway = mcpHttpFor(store);
  const server = createServer((req, res) => { void handler(req, res, store, { runtimeRoot: pluginRoot }); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.pathname.includes(GAME_ASSETS_RESOURCE_ID)) return new Response(null, { status: 503 });
    const providers = url.searchParams.get('providers')!.split(',');
    const offset = Number(url.searchParams.get('offset'));
    const limit = Number(url.searchParams.get('limit'));
    const sources = ['polyhaven', 'opengameart'].filter(p => providers.includes(p));
    const rows = sources.map(p => Array.from({ length: p === 'polyhaven' ? 35 : 5 }, (_, i) => model(`mcp-${i}`, p)).slice(offset, offset + limit));
    return Response.json({ results: rows.flat().slice(0, limit), providers: sources.map((p, i) => ({ provider: p, status: 'ok', count: rows[i].length, total: p === 'polyhaven' ? 35 : 5 })) });
  });
  configureModelCatalogCursorSecret('mcp-cloud-session-secret-with-32-plus-bytes');
  try {
    const { token } = await gateway.tokenStore.create('read', 'read', `${origin}/mcp`);
    const callSearch = async (args: Record<string, unknown>) => {
      const res = await (await local(`${origin}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'openmotion_asset_manage', arguments: { action: 'search_models', ...args } } }),
      })).json();
      assert.equal(res.error, undefined, JSON.stringify(res.error));
      assert.notEqual(res.result?.isError, true, JSON.stringify(res.result));
      return res.result.structuredContent as { models: { id: string }[]; nextCursor: string | null };
    };

    // 1. Local built-in kits (`v1l.` cursor > 36 chars) across cleared replica cache.
    resetModelCatalogCacheForTests();
    const kits1 = await callSearch({ query: 'opengame-kits', dimension: '3d' });
    assert.equal(kits1.models.length, 24);
    assert.ok(kits1.nextCursor?.startsWith('v1l.'));
    assert.ok((kits1.nextCursor?.length ?? 0) > 36);
    resetModelCatalogCacheForTests();
    const kits2 = await callSearch({ query: 'opengame-kits', dimension: '3d', cursor: kits1.nextCursor });
    assert.ok(kits2.models.length > 0);
    const allKits = [...kits1.models, ...kits2.models];
    assert.equal(new Set(allKits.map(item => item.id)).size, allKits.length);

    // 2. Signed remote search (`v1s.` cursor) across cleared replica cache using configured process secret.
    resetModelCatalogCacheForTests();
    const remote1 = await callSearch({ query: 'mcp-replica', dimension: '3d' });
    assert.equal(remote1.models.length, 24);
    assert.ok(remote1.nextCursor?.startsWith('v1s.'));
    resetModelCatalogCacheForTests();
    const remote2 = await callSearch({ query: 'mcp-replica', dimension: '3d', cursor: remote1.nextCursor });
    assert.equal(remote2.models.length, 16);
    assert.equal(remote2.nextCursor, null);
    assert.equal(new Set([...remote1.models, ...remote2.models].map(item => item.id)).size, 40);
  } finally {
    configureModelCatalogCursorSecret(undefined);
    await gateway.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, false));
