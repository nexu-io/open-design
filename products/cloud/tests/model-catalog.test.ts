import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { handler } from '../server.ts';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { catalogDimension, resetModelCatalogCacheForTests, searchModels } from '../gateway/model-catalog.ts';
import { GAME_ASSETS_RESOURCE_ID, loadPrismGameAssets, resetPrismGameAssetsCacheForTests } from '../shared/prism-game-assets.ts';
import { SuperAgentConversations, superAgentConversations } from '../gateway/super-agent.ts';
import type { AssetAgentRpc } from '../gateway/asset-chat.ts';
import { AssetLibrary } from '../gateway/asset-library.ts';
import { pluginRoot } from '../hyperframes.ts';
import { Phase1Service } from '../phase1.ts';
import { fixture } from './fixtures.ts';
import { assetManageTool } from '../shared/capability-tools.ts';
import { validateInput } from '../shared/phase1-tools.ts';

test('catalog and presentation actions accept request context while keeping sources exclusive', () => {
  const conversationId = '00000000-0000-4000-8000-000000000001';
  const context = { conversationId, requestId: 'preview-request' };
  const validate = (input: Record<string, unknown>) => validateInput(assetManageTool.inputSchema, input);
  for (const action of [
    { action: 'present_asset', path: 'art/hero.glb' },
    { action: 'present_asset', assetId: conversationId, versionId: conversationId },
    { action: 'browse_models' }, { action: 'search_models', query: 'hero' },
    { action: 'acquire_model', id: 'polyhaven:chair' },
  ]) validate({ ...context, ...action });
  assert.throws(() => validate({ ...context, action: 'present_asset', path: 'hero.glb', assetId: conversationId }));
  assert.throws(() => validate({ ...context, action: 'browse_models', undocumented: true }));
});

test('model catalog shares scoped search, browsing and verified workspace downloads across HTTP and MCP', t => fixture(async store => {
  const server = createServer((req, res) => { void handler(req, res, store, { runtimeRoot: pluginRoot }); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const chats = superAgentConversations(store);
  const gateway = mcpHttpFor(store);
  const local = globalThis.fetch;
  const id = 'polyhaven:Chair';
  const cdn = 'https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/Chair/';
  const source = { id, provider: 'polyhaven', title: 'Chair', type: 'model', formats: ['gltf'], price: { free: true }, downloadable: true,
    thumbnailUrl: 'https://cdn.polyhaven.com/asset_img/thumbs/Chair.png', url: 'https://polyhaven.com/a/Chair', license: { name: 'CC0' } };
  let bufferUri = 'Chair.bin';
  let fileUrl = cdn + bufferUri;
  let companionPath = bufferUri;
  let binary = Buffer.alloc(16);
  let size = 16;
  let wrapGlb = false;
  let fetchedBinaries = 0;
  const searchQueries: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin === origin) return local(input, init);
    assert.equal(init?.redirect, 'error');
    if (url.pathname === '/v1/search') {
      const query = url.searchParams.get('q')!;
      searchQueries.push(query);
      assert.equal(url.searchParams.get('type'), 'model');
      if (query === 'vehicle') throw new Error('Provider offline');
      if (query !== 'wooden chair') return Response.json({ results: [
        { ...source, id: `polyhaven:${query}`, title: query, url: `https://polyhaven.com/a/${query}` }, source,
      ] });
      return Response.json({ results: [
        { ...source, provider: 'grab3d', id: 'grab3d:chair', thumbnailUrl: 'https://grab3d.com/m/chair.png', url: 'https://grab3d.com/models/furniture/chair/' },
        { ...source, thumbnailUrl: 'https://unlisted.example/image.png' }, source,
      ] });
    }
    const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 0 }] }], accessors: [{ bufferView: 0, componentType: 5126, type: 'VEC3', count: 1 }], bufferViews: [{ buffer: 0, byteLength: 12 }], buffers: [{ byteLength: 16, ...(wrapGlb ? {} : { uri: bufferUri }) }] }));
    const padded = Math.ceil(json.length / 4) * 4;
    const glb = Buffer.alloc(20 + padded + 8 + 16, 32);
    glb.write('glTF'); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(glb.length, 8); glb.writeUInt32LE(padded, 12); glb.write('JSON', 16); json.copy(glb, 20);
    glb.writeUInt32LE(16, 20 + padded); glb.writeUInt32LE(0x004e4942, 24 + padded);
    const filename = wrapGlb ? 'Chair.glb' : 'Chair.gltf';
    const main = wrapGlb ? glb : json;
    if (url.pathname === `/v1/assets/${encodeURIComponent(id)}`) return Response.json({ ...source, license: { name: 'Example catalog license', commercialUse: false } });
    if (url.pathname === `/v1/assets/${encodeURIComponent(id)}/files`) return Response.json({ id, license: { name: 'Example catalog license', commercialUse: false }, files: [{ filename, url: cdn + filename, sizeBytes: main.length,
      includes: wrapGlb ? [] : [{ path: companionPath, url: fileUrl, sizeBytes: size }] }] });
    if (url.href === cdn + filename) return new Response(main);
    assert.equal(url.href, cdn + 'Chair.bin');
    fetchedBinaries++;
    return new Response(binary);
  });
  try {
    const chat = await chats.create();
    const workspace = path.join(store.directory, 'super-agent', 'work', chat.id);
    const call = async (action: string, scope: 'read' | 'write', args: Record<string, unknown>) => {
      const { token } = await gateway.tokenStore.create(scope, scope, `${origin}/mcp`);
      return (await local(`${origin}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'openmotion_asset_manage', arguments: { action, ...args } } }) })).json();
    };
    const post = (action: string, data: object) => local(`${origin}/motion-api/model-catalog/${action}`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const { models } = await (await local(`${origin}/motion-api/model-catalog/search?q=wooden%20chair`)).json();
    assert.deepEqual(models.map((row: any) => [row.id, row.downloadable]), [[id, true], ['grab3d:chair', false]]);
    assert.equal(models[0].sourceUrl, source.url);
    assert.equal(models[0].license, 'CC0');
    const home = (await (await local(`${origin}/motion-api/model-catalog/search?q=%20`)).json()).models;
    // Online home pages keep the live provider order and count verbatim; built-in kits are the offline fallback.
    assert.deepEqual(home.map((row: any) => row.title), ['plant', 'building', 'character', 'Chair']);
    assert.ok(home.every((row: any) => row.provider !== 'opengame-kits'));
    assert.deepEqual((await call('search_models', 'read', { query: '' })).result.structuredContent.models, home);
    assert.deepEqual(searchQueries.sort(), ['building', 'character', 'plant', 'vehicle', 'wooden chair']);
    assert.equal((await call('browse_models', 'read', { conversationId: chat.id })).error.code, -32003);
    assert.equal((await call('acquire_model', 'read', { conversationId: chat.id, id })).error.code, -32003);
    const opened = await (await post('open', { conversationId: chat.id })).json();
    const searched = (await call('browse_models', 'write', { conversationId: chat.id, query: 'wooden chair' })).result.structuredContent;
    assert.equal(searched.artifact.id, opened.artifact.id);
    assert.equal(searched.artifact.catalogQuery, 'wooden chair');
    assert.equal(opened.artifact.kind, 'model-catalog');
    const [first, second] = await Promise.all([chats.acquireModel(chat.id, id), chats.acquireModel(chat.id, id)]);
    assert.equal(fetchedBinaries, 1);
    assert.equal(first.artifact.id, second.artifact.id);
    const acquired = (await call('acquire_model', 'write', { id, conversationId: chat.id })).result.structuredContent;
    assert.equal(acquired.artifact.kind, 'workspace-file');
    assert.equal(first.artifact.id, acquired.artifact.id);
    assert.equal((await chats.get(chat.id)).activeArtifactId, acquired.artifact.id);
    const scoped = new URL(acquired.artifact.url, origin);
    assert.equal(scoped.searchParams.get('chatId'), chat.id);
    assert.equal(scoped.searchParams.get('rootKey'), `workspace:${chat.id}`);
    assert.equal((await (await local(scoped)).json()).asset.version, '2.0');
    assert.deepEqual(await readFile(path.join(workspace, path.dirname(acquired.artifact.filePath), 'Chair.bin')), binary);
    const provenance = JSON.parse(await readFile(path.join(workspace, path.dirname(acquired.artifact.filePath), 'provenance.json'), 'utf8'));
    assert.equal(provenance.id, id);
    assert.equal(provenance.sourceUrl, source.url);
    assert.deepEqual(provenance.license, { name: 'Example catalog license', commercialUse: false });
    const before = await readdir(workspace);
    await assert.rejects(chats.acquireModel(chat.id, 'https://example.test/Chair.gltf'), /downloadable catalog model/);
    fileUrl = 'http://127.0.0.1/Chair.bin';
    await assert.rejects(chats.acquireModel(chat.id, id), /Invalid model file manifest/);
    fileUrl = cdn + 'Chair.bin';
    companionPath = '../Chair.bin';
    await assert.rejects(chats.acquireModel(chat.id, id), /Invalid model file manifest/);
    companionPath = 'Chair.bin';
    bufferUri = 'https://example.test/Chair.bin';
    await assert.rejects(chats.acquireModel(chat.id, id), /Unlisted model resource/);
    bufferUri = 'Chair.bin';
    size = 100 * 1024 * 1024;
    await assert.rejects(chats.acquireModel(chat.id, id), /size/);
    size = 16;
    binary = Buffer.alloc(8);
    await assert.rejects(chats.acquireModel(chat.id, id), /Incomplete model download/);
    assert.deepEqual(await readdir(workspace), before);
    binary = Buffer.alloc(16);
    await writeFile(path.join(workspace, path.dirname(acquired.artifact.filePath), 'Chair.bin'), Buffer.alloc(16, 1));
    await assert.rejects(chats.acquireModel(chat.id, id), /files have changed/);
    wrapGlb = true;
    const { artifact } = await (await post('acquire', { conversationId: chat.id, id })).json();
    assert.match(artifact.filePath, /Chair\.glb$/);
    const customPath = path.join(store.directory, 'custom-workspace');
    await mkdir(customPath);
    const custom = await chats.create({ workingDir: customPath });
    const customArtifact = (await chats.acquireModel(custom.id, id)).artifact;
    assert.equal(customArtifact.rootKey, `custom:${customPath}`);
    assert.equal((await readFile(path.join(customPath, customArtifact.filePath!))).toString('ascii', 0, 4), 'glTF');
  } finally {
    await gateway.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, false));

test('2D searches keep free source links, verify single original PNGs and scope caches by dimension', t => fixture(async store => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=', 'base64');
  const id = 'opengameart:dungeon-tileset';
  const oga = { id, provider: 'opengameart', type: 'sprite', title: 'Dungeon tileset', price: { free: true }, downloadable: true,
    url: 'https://opengameart.org/content/dungeon-tileset', thumbnailUrl: 'https://opengameart.org/sites/default/files/styles/thumbnail/public/dungeon_pre.png' };
  const kenney = { ...oga, id: 'kenney:game-icons', provider: 'kenney', type: 'ui', title: 'Game Icons', author: 'Kenney', downloadable: false,
    url: 'https://kenney.nl/assets/game-icons', thumbnailUrl: 'https://kenney.nl/media/pages/assets/game-icons/preview.png' };
  const itch = { ...kenney, id: 'itchio:artist/icons', provider: 'itchio', url: 'https://artist.itch.io/icons', thumbnailUrl: 'https://img.itch.zone/icon.png' };
  const archive = { ...oga, id: 'opengameart:effect-pack', url: 'https://opengameart.org/content/effect-pack' };
  const file = { filename: 'dungeon_tiles_0.png', group: 'files', format: 'png', sizeBytes: png.length, url: 'https://opengameart.org/sites/default/files/dungeon_tiles_0.png' };
  const license = { name: 'CC-BY-3.0', url: 'https://creativecommons.org/licenses/by/3.0/', attributionRequired: true };
  const detail = { ...oga, author: 'Example artist', license, files: [file] };
  let manifest = detail;
  let image = png;
  let downloads = 0;
  const searches: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    assert.equal(init?.redirect, 'error');
    if (url.href === file.url) { downloads++; return new Response(image); }
    assert.equal(url.origin, 'https://3d.shep.bot');
    if (url.pathname === `/v1/assets/${encodeURIComponent(id)}`) return Response.json(manifest);
    if (url.pathname === `/v1/assets/${encodeURIComponent(archive.id)}`) return Response.json({ ...detail, ...archive, files: [{ ...file, filename: 'pack.zip', format: 'zip' }] });
    assert.equal(url.pathname, '/v1/search');
    const kind = url.searchParams.get('type');
    assert.equal(url.searchParams.get('free'), 'true');
    assert.equal(url.searchParams.get('downloadable'), kind === 'model' ? 'true' : null);
    searches.push(`${url.searchParams.get('q')}/${kind}`);
    return Response.json({ results: kind === 'ui' ? [kenney, kenney, itch, { ...itch, url: 'https://other.itch.io/icons' }, { ...kenney, price: { free: false } }] : kind === 'sprite' ? [archive, oga, { ...oga, id: 'opengameart:paid', url: 'https://opengameart.org/content/paid', price: { free: false } }] : [] });
  });
  assert.equal(catalogDimension(null), '3d');
  assert.equal(catalogDimension(' 2D '), '2d');
  await assert.rejects(searchModels('forest', '4d'), /Choose 2d, 3d, texture, or audio/);
  const [first, second, three] = await Promise.all([searchModels('forest', '2d'), searchModels('forest', '2d'), searchModels('forest')]);
  assert.deepEqual(first, second);
  assert.deepEqual(three.models.map(row => row.id), ['opengame-kits:nature/alpine_pine']);
  assert.deepEqual(first.models.map(row => [row.id, row.downloadable]), [[id, true], [archive.id, false], [kenney.id, false], [itch.id, false]]);
  assert.equal(first.models[0].author, detail.author);
  assert.equal(first.models[0].dimension, '2d');
  assert.equal(first.models[0].license, license.name);
  await searchModels('forest', '2d');
  await searchModels('hero sprite', '2d');
  await searchModels('health UI', '2d');
  await searchModels(null, '2d');
  assert.deepEqual(searches.sort(), ['forest/model', 'forest/sprite', 'forest/ui', 'hero sprite/sprite', 'health UI/ui', 'sprite/sprite', 'tileset/sprite', 'effects/sprite', 'icons/ui'].sort());
  const chats = superAgentConversations(store);
  const chat = await chats.create();
  const artifact = (await chats.acquireModel(chat.id, id)).artifact;
  assert.equal(artifact.kind, 'workspace-file');
  assert.equal(artifact.rootKey, `workspace:${chat.id}`);
  assert.match(artifact.filePath!, /dungeon_tiles_0\.png$/);
  const destination = path.join(store.directory, 'super-agent', 'work', chat.id, artifact.filePath!);
  assert.deepEqual(await readFile(destination), png);
  const provenance = JSON.parse(await readFile(path.join(path.dirname(destination), 'provenance.json'), 'utf8'));
  assert.deepEqual(provenance.license, license);
  assert.equal(provenance.author, detail.author);
  assert.equal(provenance.sourceUrl, oga.url);
  assert.equal(provenance.files[0].url, file.url);
  await assert.rejects(chats.acquireModel(chat.id, archive.id), /original PNG/);
  await assert.rejects(chats.acquireModel(chat.id, kenney.id), /Choose a downloadable/);
  for (const change of [{ id: 'opengameart:other' }, { price: { free: false } }, { type: 'model' }, { files: [file, file] }, { files: [{ ...file, url: oga.thumbnailUrl }] }, { files: [{ ...file, url: 'https://untrusted.example/a.png' }] }, { files: [{ ...file, sizeBytes: 50_000_000 }] }]) {
    manifest = { ...detail, ...change };
    await assert.rejects(chats.acquireModel(chat.id, id), /PNG/);
  }
  assert.equal(downloads, 1);
  manifest = detail;
  image = Buffer.alloc(png.length);
  await assert.rejects(chats.acquireModel(chat.id, id), /texture/);
  image = png.subarray(0, -1);
  await assert.rejects(chats.acquireModel(chat.id, id), /Incomplete PNG/);
}, false));

test('direct GLBs verify provider metadata, enforce transfer limits and record only stable provenance', t => fixture(async store => {
  const json = JSON.stringify({ asset: { version: '2.0' }, meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ type: 'VEC3', componentType: 5126, bufferView: 0, count: 1 }], bufferViews: [{ buffer: 0, byteLength: 12 }], buffers: [{ byteLength: 12 }] });
  const padded = Math.ceil(Buffer.byteLength(json) / 4) * 4;
  const glb = Buffer.alloc(40 + padded, 32);
  glb.write('glTF'); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(glb.length, 8); glb.writeUInt32LE(padded, 12); glb.write('JSON', 16); glb.write(json, 20);
  glb.writeUInt32LE(12, 20 + padded); glb.writeUInt32LE(0x004e4942, 24 + padded);
  const license = { name: 'CC0', url: 'https://creativecommons.org/publicdomain/zero/1.0/', commercialUse: true, attributionRequired: false };
  const assetKey = 'a'.repeat(32);
  const uuid = '00000000-0000-4000-8000-000000000001';
  const examples = [
    ['polyfork', 'chair', 'https://polyfork.dev/asset/chair', 'https://polyfork.dev/files/chair/hero.png', 'https://polyfork.dev/cdn/chair.glb'],
    ['grab3d', 'chair', 'https://grab3d.com/models/furniture/chair/', 'https://grab3d.com/m/chair/chair.webp', 'https://grab3d.com/dl/chair/chair.glb'],
    ['threedassets', 'chair', 'https://3dassets.dev/assets/chair', 'https://cdn.3dassets.dev/assets/301/v1/thumb.webp', 'https://cdn.3dassets.dev/assets/301/v1/model.glb'],
    ['blenderkit', uuid, `https://www.blendkit.com/asset-gallery-detail/${uuid}/`, `https://public.blenderkit.com/thumbnails/assets/${assetKey}/files/thumb.jpg`, `https://assets.blendkit.com/assets/${assetKey}/files/gltf_${uuid}.glb`],
  ];
  const chats = superAgentConversations(store);
  const chat = await chats.create();
  const workspace = path.join(store.directory, 'super-agent/work', chat.id);
  let fileChanges: Record<string, unknown> = {}, detailChanges: Record<string, unknown> = {}, manifestChanges: Record<string, unknown> = {};
  let oversize = false, corrupt = false, downloads = 0, signature = 0;
  let current = examples[0];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const [provider, slug, url, thumbnailUrl, cdn] = current;
    const id = `${provider}:${slug}`;
    const blender = provider === 'blenderkit';
    assert.equal(init?.redirect, 'error');
    const file = { filename: blender ? 'chair_gltf.glb' : `${slug}.glb`, group: blender ? 'gltf' : 'glb', format: 'glb',
      url: blender ? `${cdn}?verify=${++signature}` : cdn, sizeBytes: provider === 'polyfork' ? undefined : glb.length + (provider === 'grab3d' ? 56 : 0), ...fileChanges };
    const detail = { id, nativeId: slug, provider, type: 'model', price: { free: true }, downloadable: true, formats: ['glb'], url, thumbnailUrl, author: 'Artist', license, files: [file], ...detailChanges };
    const api = `https://3d.shep.bot/v1/assets/${encodeURIComponent(id)}`;
    if (input === api) return Response.json(detail);
    if (input === `${api}/files?format=glb`) return Response.json({ id, license, files: [file], ...manifestChanges });
    if (input.startsWith('https://3d.shep.bot/v1/search?')) return Response.json({ results: [{ ...detail, title: 'Chair', price: { free: true } }] });
    assert.equal(input.split('?')[0], cdn);
    downloads++;
    return new Response(corrupt ? Buffer.alloc(glb.length) : glb, { headers: oversize ? { 'Content-Length': String(49 * 1024 * 1024) } : {} });
  });
  for (current of examples) {
    const [provider, slug, sourceUrl, , cdn] = current;
    const id = `${provider}:${slug}`;
    const listing = (await searchModels(`test direct ${provider}`)).models[0];
    assert.equal(listing.downloadable, true);
    const before = downloads;
    const [first, second] = await Promise.all([chats.acquireModel(chat.id, id), chats.acquireModel(chat.id, id)]);
    assert.equal(first.artifact.filePath, second.artifact.filePath);
    assert.equal(downloads, before + 1);
    const target = path.join(workspace, first.artifact.filePath!);
    assert.deepEqual(await readFile(target), glb);
    assert.deepEqual(JSON.parse(await readFile(path.join(path.dirname(target), 'provenance.json'), 'utf8')), {
      id, provider, author: 'Artist', sourceUrl, license, files: [{ path: path.basename(target), url: cdn, sizeBytes: glb.length }],
    });
    assert.equal((await chats.acquireModel(chat.id, id)).artifact.filePath, first.artifact.filePath);
  }
  current = examples[2];
  const id = 'threedassets:chair';
  const folders = await readdir(workspace);
  const before = downloads;
  for (detailChanges of [{ price: { free: false } }, { nativeId: 'other' }, { provider: 'grab3d' }, { url: 'https://3dassets.dev/assets/other' }, { license: {} }]) {
    await assert.rejects(chats.acquireModel(chat.id, id), /GLB/);
  }
  detailChanges = { price: { free: false } };
  assert.equal((await searchModels('test paid detail')).models[0].downloadable, false);
  detailChanges = {};
  for (fileChanges of [{ requiresAuth: true }, { url: 'http://cdn.3dassets.dev/assets/301/v1/model.glb' }, { url: 'https://cdn.3dassets.dev/assets/300/v1/model.glb' }, { sizeBytes: 49 * 1024 * 1024 }, { format: 'zip' }]) {
    await assert.rejects(chats.acquireModel(chat.id, id), /GLB/);
  }
  fileChanges = {};
  manifestChanges = { id: 'threedassets:other' };
  await assert.rejects(chats.acquireModel(chat.id, id), /manifest mismatch/);
  manifestChanges = {};
  assert.equal(downloads, before);
  oversize = true;
  await assert.rejects(chats.acquireModel(chat.id, id), /too large/);
  oversize = false;
  corrupt = true;
  await assert.rejects(chats.acquireModel(chat.id, id), /GLB header/);
  assert.deepEqual(await readdir(workspace), folders);
}, false));

test('built-in opengame-kits props browse offline, serve PNG previews, and acquire verified GLBs', t => fixture(async store => {
  const server = createServer((req, res) => { void handler(req, res, store, { runtimeRoot: pluginRoot }); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const chats = superAgentConversations(store);
  const local = globalThis.fetch;
  let remoteCalls = 0;
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin === origin) return local(input, init);
    remoteCalls++;
    throw new Error('Offline remote catalog');
  });
  try {
    const kitsRes = await (await local(`${origin}/motion-api/model-catalog/search?q=opengame-kits`)).json();
    assert.equal(kitsRes.models.length, 24);
    assert.equal(typeof kitsRes.nextCursor, 'string');
    const moreKits = await (await local(`${origin}/motion-api/model-catalog/search?q=opengame-kits&cursor=${encodeURIComponent(kitsRes.nextCursor)}`)).json();
    const models = [...kitsRes.models, ...moreKits.models];
    assert.equal(moreKits.nextCursor, null);
    assert.equal(models.length, 42);
    assert.equal(new Set(models.map(model => model.id)).size, models.length);
    assert.equal(remoteCalls, 0);
    assert.ok(models.every(model => model.provider === 'opengame-kits' && model.downloadable === true && model.license === 'Apache-2.0'));

    // Offline resilience: keyword search still returns matching built-in kits when remote catalog fails.
    const fighterRes = await (await local(`${origin}/motion-api/model-catalog/search?q=starfighter`)).json();
    assert.equal(fighterRes.models[0].id, 'opengame-kits:vehicles/starfighter');
    assert.equal(fighterRes.models[0].thumbnailUrl, '/motion-api/model-catalog/kit-preview/vehicles/starfighter.png');

    // Offline resilience: an empty query falls back to the featured kits only when the remote catalog fails.
    resetModelCatalogCacheForTests();
    const offlineHome = await searchModels('');
    assert.deepEqual(offlineHome.models.map(row => row.id).sort(), [
      'opengame-kits:environment/treasure_chest',
      'opengame-kits:towers/arcane_tower',
      'opengame-kits:vehicles/starfighter',
      'opengame-kits:weapons/runeblade',
    ]);
    assert.ok(offlineHome.models.every(row => row.provider === 'opengame-kits' && row.downloadable === true));

    // Preview PNG route serves valid PNG bytes and rejects unknown/invalid entries.
    const pngRes = await local(`${origin}${fighterRes.models[0].thumbnailUrl}`);
    assert.equal(pngRes.status, 200);
    assert.equal(pngRes.headers.get('content-type'), 'image/png');
    const pngBytes = Buffer.from(await pngRes.arrayBuffer());
    assert.deepEqual(pngBytes.subarray(0, 4), Buffer.from([137, 80, 78, 71]));
    assert.equal((await local(`${origin}/motion-api/model-catalog/kit-preview/vehicles/nonexistent.png`)).status, 404);

    // Acquiring a built-in kit writes a verified GLB, semantic provenance, AND registers a publish-safe AssetLibrary mediaUrl.
    const chat = await chats.create();
    const droneRes = await (await local(`${origin}/motion-api/model-catalog/search?q=quadcopter`)).json();
    const drone = droneRes.models[0];
    assert.equal(drone.id, 'opengame-kits:characters/scout_drone');
    const dronePreview = await local(`${origin}${drone.thumbnailUrl}`);
    assert.equal(dronePreview.status, 200);
    assert.equal(dronePreview.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await dronePreview.arrayBuffer()).subarray(0, 4), Buffer.from([137, 80, 78, 71]));
    const acquiredDrone = await chats.acquireModel(chat.id, drone.id);
    assert.deepEqual(acquiredDrone.movableNodes, ['rotor_1', 'rotor_2', 'rotor_3', 'rotor_4']);
    const acquired: any = await chats.acquireModel(chat.id, 'opengame-kits:towers/arcane_tower');
    const { artifact } = acquired;
    assert.equal(artifact.kind, 'workspace-file');
    assert.match(artifact.filePath!, /arcane_tower\.glb$/);
    assert.ok(acquired.assetId && acquired.versionId);
    assert.equal(acquired.mediaUrl, `/motion-api/assets/${acquired.assetId}/versions/${acquired.versionId}/file`);
    assert.ok(Array.isArray(acquired.semanticSlots) && acquired.semanticSlots.includes('primary'));
    assert.ok(Array.isArray(acquired.movableNodes) && acquired.movableNodes.includes('crystal'));
    // Re-acquiring is idempotent and restores a trashed AssetLibrary entry so publish bundling still succeeds.
    const library = new AssetLibrary(store);
    await library.update(acquired.assetId, { trashed: true });
    const second: any = await chats.acquireModel(chat.id, 'opengame-kits:towers/arcane_tower');
    assert.equal(second.assetId, acquired.assetId);
    assert.equal(second.mediaUrl, acquired.mediaUrl);
    assert.equal((await library.get(acquired.assetId)).trashedAt, undefined);
    // The publish-safe library URL serves the verified GLB directly over HTTP.
    const mediaRes = await local(`${origin}${acquired.mediaUrl}`);
    assert.equal(mediaRes.status, 200);
    const mediaBytes = Buffer.from(await mediaRes.arrayBuffer());
    assert.equal(mediaBytes.toString('ascii', 0, 4), 'glTF');
    const workspace = path.join(store.directory, 'super-agent', 'work', chat.id);
    const glbBytes = await readFile(path.join(workspace, artifact.filePath!));
    assert.equal(glbBytes.toString('ascii', 0, 4), 'glTF');
    const provenance = JSON.parse(await readFile(path.join(workspace, path.dirname(artifact.filePath!), 'provenance.json'), 'utf8'));
    assert.equal(provenance.provider, 'opengame-kits');
    assert.equal(provenance.license.name, 'Apache-2.0');
    assert.equal(provenance.license.attributionRequired, true);
    assert.equal(provenance.license.url, 'https://www.apache.org/licenses/LICENSE-2.0');
    assert.ok(provenance.semanticSlots.includes('primary'));
    assert.ok(provenance.movableNodes.includes('crystal'));
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, false));

test('Super Agent chat acquire_catalog binds built-in kits to the current conversation offline and rejects other conversations', t => fixture(async store => {
  let remoteCalls = 0;
  t.mock.method(globalThis, 'fetch', async () => { remoteCalls++; throw new Error('Offline remote catalog'); });
  const results = new Map<number, any>();
  const calls = [
    { action: 'acquire_catalog', catalogId: 'opengame-kits:environment/treasure_chest', dimension: null, requestId: 'kit-1' },
    { action: 'acquire_catalog', catalogId: 'opengame-kits:environment/treasure_chest', dimension: '3d', requestId: 'kit-2',
      params: { conversationId: '00000000-0000-4000-8000-0000000000ff' } },
  ];
  class KitRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) { this.onNotification = onNotification; }
    private call(index: number) {
      queueMicrotask(() => this.onNotification({
        id: 500 + index, method: 'item/tool/call',
        params: { callId: `kit-call-${index}`, tool: 'opendesign_asset_write', arguments: calls[index] },
      }));
    }
    async request(method: string) {
      if (method === 'thread/start') return { thread: { id: 'thread-kit-1' } };
      if (method === 'turn/start') { this.call(0); return { turn: { id: 'turn-kit-1' } }; }
      return {};
    }
    send(payload: any) {
      if (typeof payload.id !== 'number' || payload.id < 500) return;
      results.set(payload.id - 500, payload.result);
      if (payload.id - 500 + 1 < calls.length) this.call(payload.id - 500 + 1);
      else queueMicrotask(() => this.onNotification({ method: 'turn/completed', params: { turn: { id: 'turn-kit-1', status: 'completed' } } }));
    }
    close() {}
  }
  const service = new SuperAgentConversations(store, { resolve: async () => '/usr/local/bin/codex', rpc: KitRpc as unknown as typeof AssetAgentRpc });
  t.after(() => service.close());
  const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
  await service.start(chat.id, { requestId: 'req-kit-1', text: 'Add a treasure chest' }, {
    origin: 'http://127.0.0.1:4173',
    // Real kernel service: before the fix the call fell through here and failed with CONVERSATION_NOT_FOUND.
    phase1: () => new Phase1Service(store, pluginRoot, { origin: () => 'http://127.0.0.1:4173', nativeUrl: () => undefined,
      openProject: async () => {}, mutation: async task => task(), cancel: async () => {} }),
  });
  const done = await service.waitForChat(chat.id, AbortSignal.timeout(20_000));

  const ok = results.get(0);
  assert.equal(ok?.success, true, JSON.stringify(ok));
  const value = JSON.parse(ok.contentItems[0].text);
  assert.equal(value.error, undefined);
  assert.match(value.artifact.filePath, /treasure_chest\.glb$/);
  assert.ok(value.assetId && value.versionId);
  const artifact = done.artifacts.find(a => a.id === value.artifact.id);
  assert.ok(artifact, 'acquired kit is surfaced as a chat artifact');
  assert.match(artifact!.filePath!, /treasure_chest\.glb$/);
  const glb = await readFile(path.join(store.directory, 'super-agent', 'work', chat.id, artifact!.filePath!));
  assert.equal(glb.toString('ascii', 0, 4), 'glTF');

  const rejected = results.get(1);
  assert.equal(rejected?.success, false, JSON.stringify(rejected));
  assert.match(JSON.stringify(rejected), /current conversation/);
  assert.equal(remoteCalls, 0);
}, false));

test('Super Agent chat acquire_catalog routes design-system:<id> to local kernel without hitting model catalog', t => fixture(async store => {
  let remoteCalls = 0;
  t.mock.method(globalThis, 'fetch', async () => { remoteCalls++; throw new Error('Offline remote catalog'); });
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async task => task(),
    cancel: async () => {},
  });
  const created: any = await phase1.callKernel('opendesign_project_write', {
    studio: 'design',
    action: 'create',
    requestId: 'chat-ds-create-1',
    params: { scenario: 'prototype', title: 'Chat Design System Target' },
  });
  const projectId = created.project.id as string;
  const results = new Map<number, any>();
  class DesignSystemRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) { this.onNotification = onNotification; }
    async request(method: string) {
      if (method === 'thread/start') return { thread: { id: 'thread-ds-1' } };
      if (method === 'turn/start') {
        queueMicrotask(() => this.onNotification({
          id: 600,
          method: 'item/tool/call',
          params: {
            callId: 'ds-call-0',
            tool: 'opendesign_asset_write',
            arguments: {
              action: 'acquire_catalog',
              catalogId: 'design-system:stripe',
              requestId: 'chat-ds-apply-1',
              params: { projectId },
            },
          },
        }));
        return { turn: { id: 'turn-ds-1' } };
      }
      return {};
    }
    send(payload: any) {
      if (payload.id !== 600) return;
      results.set(0, payload.result);
      queueMicrotask(() => this.onNotification({ method: 'turn/completed', params: { turn: { id: 'turn-ds-1', status: 'completed' } } }));
    }
    close() {}
  }
  const service = new SuperAgentConversations(store, { resolve: async () => '/usr/local/bin/codex', rpc: DesignSystemRpc as unknown as typeof AssetAgentRpc });
  t.after(() => service.close());
  const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
  await service.start(chat.id, { requestId: 'req-ds-1', text: 'Apply the stripe design system' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => phase1,
  });
  await service.waitForChat(chat.id, AbortSignal.timeout(20_000));

  const ok = results.get(0);
  assert.equal(ok?.success, true, JSON.stringify(ok));
  const value = JSON.parse(ok.contentItems[0].text);
  assert.equal(value.catalogId, 'design-system:stripe');
  assert.equal(value.projectId, projectId);
  assert.equal(value.designSystemId, 'stripe');
  assert.ok(value.files.includes('DESIGN.md') && value.files.includes('tokens.css'));
  assert.equal('tokensCss' in value, false);
  assert.equal('designMd' in value, false);
  assert.equal(remoteCalls, 0);
}, false));

const samplePublication = {
  resourceId: GAME_ASSETS_RESOURCE_ID,
  environment: 'dev',
  channel: 'default',
  publicationId: '846ae052-daaf-4983-886f-e24336a4a25a',
  defaultLocale: 'zh-CN',
  content: {
    'zh-CN': {
      pageId: 'game-assets',
      title: 'OpenGame 免费游戏资产库',
      description: '精选 CC0 资产',
      categories: [
        { id: 'texture', name: '无缝贴图', assetType: 'texture', sortWeight: 100, isVisible: true },
        { id: 'audio', name: '游戏音效', assetType: 'audio', sortWeight: 90, isVisible: true },
      ],
      assets: [
        {
          id: 'tex-polyhaven-red-brick',
          name: '红砖墙无缝贴图',
          summary: '写实红砖 PBR 材质',
          categoryId: 'texture',
          assetType: 'texture',
          provider: 'polyhaven',
          author: 'Poly Haven',
          license: 'CC0 1.0',
          sourceUrl: 'https://polyhaven.com/a/red_brick',
          downloadUrl: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/red_brick/red_brick_diff_1k.jpg',
          previewUrl: 'https://cdn.polyhaven.com/asset_img/thumbs/red_brick.png?width=512',
          fileFormat: 'jpg',
          tags: ['砖墙', 'brick'],
          downloadable: true,
          sortWeight: 100,
          isVisible: true,
        },
        {
          id: 'kenney-interface-sounds',
          name: 'Kenney 通用界面音效包',
          summary: '100 条点击与弹窗 UI 音效',
          categoryId: 'audio',
          assetType: 'audio',
          provider: 'kenney',
          author: 'Kenney',
          license: 'CC0 1.0',
          sourceUrl: 'https://kenney.nl/assets/interface-sounds',
          previewUrl: 'https://kenney.nl/media/pages/assets/interface-sounds/preview.png',
          fileFormat: 'zip',
          tags: ['ui', '界面'],
          downloadable: false,
          sortWeight: 90,
          isVisible: true,
        },
      ],
    },
    en: {
      pageId: 'game-assets',
      title: 'OpenGame Free Game Asset Library',
      description: 'Curated CC0 assets',
      categories: [
        { id: 'texture', name: 'Seamless Textures', assetType: 'texture', sortWeight: 100, isVisible: true },
        { id: 'audio', name: 'Game Audio', assetType: 'audio', sortWeight: 90, isVisible: true },
      ],
      assets: [
        {
          id: 'tex-polyhaven-red-brick',
          name: 'Red Brick',
          summary: 'Tileable 1K CC0 PBR texture',
          categoryId: 'texture',
          assetType: 'texture',
          provider: 'polyhaven',
          author: 'Poly Haven',
          license: 'CC0 1.0',
          sourceUrl: 'https://polyhaven.com/a/red_brick',
          downloadUrl: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/red_brick/red_brick_diff_1k.jpg',
          previewUrl: 'https://cdn.polyhaven.com/asset_img/thumbs/red_brick.png?width=512',
          fileFormat: 'jpg',
          tags: ['brick', 'texture'],
          downloadable: true,
          sortWeight: 100,
          isVisible: true,
        },
        {
          id: 'kenney-interface-sounds',
          name: 'Kenney Interface Sounds',
          summary: '100 CC0 UI clicks and feedback sounds',
          categoryId: 'audio',
          assetType: 'audio',
          provider: 'kenney',
          author: 'Kenney',
          license: 'CC0 1.0',
          sourceUrl: 'https://kenney.nl/assets/interface-sounds',
          previewUrl: 'https://kenney.nl/media/pages/assets/interface-sounds/preview.png',
          fileFormat: 'zip',
          tags: ['ui', 'audio'],
          downloadable: false,
          sortWeight: 90,
          isVisible: true,
        },
      ],
    },
  },
};

test('catalogDimension accepts 2d, 3d, texture, and audio', () => {
  assert.equal(catalogDimension(undefined), '3d');
  assert.equal(catalogDimension('2d'), '2d');
  assert.equal(catalogDimension('texture'), 'texture');
  assert.equal(catalogDimension('audio'), 'audio');
  assert.throws(() => catalogDimension('video'));
});

test('loadPrismGameAssets parses localized Prism publication, skips malformed entries, and handles invalid env safely', async () => {
  resetPrismGameAssetsCacheForTests();
  const malformedPub = {
    ...samplePublication,
    content: {
      ...samplePublication.content,
      'zh-CN': {
        ...samplePublication.content['zh-CN'],
        assets: [
          ...samplePublication.content['zh-CN'].assets,
          { id: 'bad-missing-license', name: 'Broken', categoryId: 'texture', assetType: 'texture', provider: 'polyhaven', sourceUrl: 'https://polyhaven.com/a/broken', isVisible: true },
          { id: 'cc-by-texture', name: 'CC-BY Texture', summary: 'Requires attribution', categoryId: 'texture', assetType: 'texture', provider: 'polyhaven', license: 'CC-BY 4.0', sourceUrl: 'https://polyhaven.com/a/ccby', downloadUrl: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/ccby/ccby_diff_1k.jpg', downloadable: true, sortWeight: 50, isVisible: true },
        ],
      },
    },
  };
  const mockFetch = async () => Response.json(malformedPub);
  const zh = await loadPrismGameAssets({ locale: 'zh-CN', environment: 'dev', fetch: mockFetch as typeof fetch });
  assert.ok(zh);
  assert.equal(zh.assets.length, 3);
  assert.equal(zh.assets[0].name, '红砖墙无缝贴图');

  const en = await loadPrismGameAssets({ locale: 'en', environment: 'dev', fetch: mockFetch as typeof fetch });
  assert.ok(en);
  assert.equal(en.assets[0].name, 'Red Brick');

  const prev = process.env.APP_PRISM_ENV;
  process.env.APP_PRISM_ENV = 'staging-invalid';
  try {
    resetPrismGameAssetsCacheForTests();
    const invalid = await loadPrismGameAssets({ fetch: mockFetch as typeof fetch });
    assert.equal(invalid, null);
  } finally {
    if (prev === undefined) delete process.env.APP_PRISM_ENV;
    else process.env.APP_PRISM_ENV = prev;
    resetPrismGameAssetsCacheForTests();
  }
});

test('searchModels serves Prism CMS audio and texture items by locale and restricts direct downloads to CC0', async (t) => {
  resetModelCatalogCacheForTests();
  const prevEnv = process.env.APP_PRISM_ENV;
  process.env.APP_PRISM_ENV = 'dev';
  t.after(() => {
    if (prevEnv === undefined) delete process.env.APP_PRISM_ENV;
    else process.env.APP_PRISM_ENV = prevEnv;
    resetModelCatalogCacheForTests();
  });

  const pubWithCcBy = {
    ...samplePublication,
    content: {
      ...samplePublication.content,
      en: {
        ...samplePublication.content.en,
        assets: [
          ...samplePublication.content.en.assets,
          { id: 'cc-by-brick', name: 'CC-BY Brick', summary: 'Not CC0', categoryId: 'texture', assetType: 'texture', provider: 'polyhaven', license: 'CC-BY 4.0', sourceUrl: 'https://polyhaven.com/a/ccby', downloadUrl: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/ccby/ccby_diff_1k.jpg', tags: ['brick'], downloadable: true, sortWeight: 50, isVisible: true },
        ],
      },
    },
  };

  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = String(input);
    if (url.includes(GAME_ASSETS_RESOURCE_ID)) return Response.json(pubWithCcBy);
    return Response.json({ results: [], providers: [] });
  });

  const audioZh = await searchModels('界面', 'audio', undefined, 'zh-CN');
  assert.equal(audioZh.models.length, 1);
  assert.equal(audioZh.models[0].id, 'cms:kenney-interface-sounds');
  assert.equal(audioZh.models[0].title, 'Kenney 通用界面音效包');
  assert.equal(audioZh.models[0].downloadable, false);

  const texEn = await searchModels('brick', 'texture', undefined, 'en');
  assert.equal(texEn.models.length, 2);
  assert.equal(texEn.models[0].id, 'cms:tex-polyhaven-red-brick');
  assert.equal(texEn.models[0].downloadable, true);
  assert.equal(texEn.models[1].id, 'cms:cc-by-brick');
  assert.equal(texEn.models[1].downloadable, false);
});

test('2D and 3D keyword searches merge matching Prism CMS assets with live results', async t => {
  resetModelCatalogCacheForTests();
  const previousEnv = process.env.APP_PRISM_ASSETS_ENV;
  process.env.APP_PRISM_ASSETS_ENV = 'dev';
  t.after(() => {
    if (previousEnv === undefined) delete process.env.APP_PRISM_ASSETS_ENV;
    else process.env.APP_PRISM_ASSETS_ENV = previousEnv;
    resetModelCatalogCacheForTests();
  });

  const packs = [
    { id: 'kenney-tiny-dungeon', name: 'Tiny Dungeon', assetType: '2d', slug: 'tiny-dungeon' },
    { id: 'kenney-city-kit-suburban', name: 'City Kit (Suburban)', assetType: '3d', slug: 'city-kit-suburban' },
    { id: 'kenney-tiny-town', name: 'Tiny Town', assetType: '2d', slug: 'tiny-town' },
    { id: 'kenney-city-kit-roads', name: 'City Kit (Roads)', assetType: '3d', slug: 'city-kit-roads' },
  ].map(pack => ({
    ...pack,
    categoryId: pack.assetType,
    provider: 'kenney',
    license: 'CC0 1.0',
    sourceUrl: `https://kenney.nl/assets/${pack.slug}`,
  }));
  const liveModel = {
    id: 'polyhaven:suburban_house', title: 'Suburban House', provider: 'polyhaven',
    type: 'model', price: { free: true }, url: 'https://polyhaven.com/a/suburban_house',
    thumbnailUrl: 'https://cdn.polyhaven.com/example.png',
  };
  const liveSprite = {
    id: 'kenney:dungeon-tiles', title: 'Dungeon Tiles', provider: 'kenney',
    type: 'sprite', price: { free: true }, url: 'https://kenney.nl/assets/dungeon-tiles',
    thumbnailUrl: 'https://kenney.nl/preview.png',
  };
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(input);
    if (url.pathname.includes(GAME_ASSETS_RESOURCE_ID)) {
      return Response.json({
        ...samplePublication,
        content: {
          en: { ...samplePublication.content.en, assets: [...packs, packs[0], packs[1]] },
        },
      });
    }
    assert.equal(url.origin, 'https://3d.shep.bot');
    const kind = url.searchParams.get('type');
    return Response.json({ results: kind === 'model' ? [liveModel] : kind === 'sprite' ? [liveSprite] : [] });
  });

  const dungeon = await searchModels('kenney-tiny-dungeon', '2d');
  assert.deepEqual(dungeon.models.map(({ id, dimension }) => [id, dimension]), [
    ['cms:kenney-tiny-dungeon', '2d'], [liveSprite.id, '2d'],
  ]);
  const suburban = await searchModels('kenney-city-kit-suburban', '3d');
  assert.deepEqual(suburban.models.map(({ id, dimension }) => [id, dimension]), [
    ['cms:kenney-city-kit-suburban', '3d'], [liveModel.id, '3d'],
  ]);
});
