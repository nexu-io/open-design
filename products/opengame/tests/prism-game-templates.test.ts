import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { createServer, get as httpGet } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { mediaDigest } from '../shared/repository-media.ts';
import { slimGameCardsForLocale } from '../shared/game-gallery.ts';
import { prismCatalogUrl, prismPublicOrigin } from '../shared/prism-publication.ts';
import { GameProjects, gameHttp, gameProjectsFor } from '../game-projects.ts';
import { getPrismGameRelease, prismGameCover, setPrismPublicationIndex, syncPrismGameTemplates, withPinnedPrismGame } from '../shared/prism-game-templates.ts';
import { zip } from '../scripts/zip.mjs';
import { readProjectZip } from '../shared/project-zip.ts';
import { Phase1Service } from '../phase1.ts';
import { PRISM_PUBLICATION_INDEX_TTL_SEC, RedisPrismPublicationIndex } from '../src/services/prism-publication-index.ts';
import { WorkspaceStore } from '../workspace.ts';

test('a Prism refresh pins internal source bytes and atomically replaces visible cards by publication', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-games-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bytes = zip([
    { name: 'game.json', data: Buffer.from('{"id":"demo","title":"Original","genre":"casual"}') },
    { name: 'index.html', data: Buffer.from('<canvas></canvas>') },
  ]);
  const digest = mediaDigest(bytes);
  const savedOrigin = process.env.APP_PRISM_INTERNAL_ORIGIN;
  process.env.APP_PRISM_INTERNAL_ORIGIN = 'https://files.example.test';
  t.after(() => {
    if (savedOrigin === undefined) delete process.env.APP_PRISM_INTERNAL_ORIGIN;
    else process.env.APP_PRISM_INTERNAL_ORIGIN = savedOrigin;
  });
  const card = { id: 'demo', name: 'Published title', controls: 'Click', summary: 'Demo game',
    genreId: 'puzzle', tagIds: ['genre-puzzle', 'mechanic-endless-runner'], badges: ['featured'],
    isVisible: true, source: 'https://files.example.test/files/' + digest };
  const page = { pageId: 'templates.game', games: [card] };
  const pub = { resourceId: 'b298833a-6acd-4353-8244-1b9353648f67', environment: 'dev', channel: 'default',
    publicationId: '00000000-0000-4000-8000-000000000001', defaultLocale: 'fr', content: { fr: page } };
  let corrupt = true;
  let downloads = 0;
  let offline = false;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (offline) throw new Error('offline');
    const channel = new URL('.', prismCatalogUrl('dev', pub.resourceId));
    const mainUrl = channel.pathname + 'versions/v1/main.json';
    if (url === new URL('manifest.json', channel).href) return Response.json({ ...pub, mainUrl });
    if (url === new URL(mainUrl, channel).href) return Response.json(pub);
    assert.equal(url, 'https://files.example.test/files/' + digest);
    downloads++;
    return new Response(new Uint8Array(corrupt ? Buffer.from('corrupt') : bytes));
  });
  const damaged = await syncPrismGameTemplates('dev', root);
  assert.match(damaged.issues[0].message, /integrity/);
  assert.deepEqual(await readdir(damaged.templates), []);
  page.games.push({ ...card, id: 'broken', source: '' });
  corrupt = false;
  const first = await syncPrismGameTemplates('dev', root);
  const metaPath = path.join(first.templates, 'demo/game.json');
  const meta = JSON.parse(await readFile(metaPath, 'utf8'));
  assert.equal(meta.title, 'Published title');
  assert.equal(meta.genre, 'casual');
  assert.equal(meta.genreId, 'puzzle');
  assert.deepEqual(meta.tagIds, card.tagIds);
  assert.deepEqual(meta.badges, card.badges);
  // A cache written by an older cloud build should upgrade from the saved publication offline.
  await writeFile(metaPath, JSON.stringify({ ...meta, genreId: 'casual', tagIds: [], badges: [] }));
  assert.deepEqual(first.issues.map(issue => issue.id), ['broken']);
  offline = true;
  const cached = await syncPrismGameTemplates('dev', root);
  assert.equal(cached.templates, first.templates);
  assert.deepEqual(JSON.parse(await readFile(metaPath, 'utf8')), meta);
  assert.match(cached.issues[0].message, /offline/);
  offline = false;
  card.isVisible = false;
  page.games = [card, { ...card, id: 'school-tycoon-3d', isVisible: true }];
  pub.publicationId = '00000000-0000-4000-8000-000000000002';
  const second = await syncPrismGameTemplates('dev', root);
  assert.deepEqual(second.issues, []);
  assert.equal(second.publicationId, pub.publicationId);
  assert.deepEqual(JSON.parse(await readFile(path.join(root, 'dev/active-games.json'), 'utf8')), []);
  assert.deepEqual(await readdir(second.templates), []);
  assert.equal(await readFile(path.join(first.templates, 'demo/index.html'), 'utf8'), '<canvas></canvas>');
  // Both environments share the archive cache. Keep the other environment's pin.
  const prod = { ...pub, environment: 'prod', content: { fr: { ...page, games: [{ ...card, isVisible: true }] } } };
  await mkdir(path.join(root, 'prod'));
  await writeFile(path.join(root, 'prod/publication.json'), JSON.stringify(prod));
  const objects = path.join(root, 'objects');
  await writeFile(path.join(objects, digest + '.zip'), bytes);
  const obsolete = 'a'.repeat(64) + '.zip';
  await writeFile(path.join(objects, obsolete), 'obsolete');
  const old = new Date(Date.now() - 2 * 60 * 60_000);
  await utimes(path.dirname(first.templates), old, old);
  pub.publicationId = '00000000-0000-4000-8000-000000000003';
  page.games.length = 0;
  const third = await syncPrismGameTemplates('dev', root);
  assert.deepEqual(third.issues, []);
  assert.equal(JSON.parse(await readFile(path.join(root, 'dev/publication.json'), 'utf8')).publicationId, pub.publicationId);
  await assert.rejects(readFile(path.join(first.templates, 'demo/index.html')), { code: 'ENOENT' });
  assert.deepEqual(await readdir(second.templates), []);
  assert.deepEqual(await readdir(objects), [digest + '.zip']);
  assert.strictEqual(await syncPrismGameTemplates('dev', root, third), third);
  assert.equal(downloads, 2);
});

test('cold game downloads overlap, stay bounded and keep publication order and file ownership', { timeout: 5000 }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-parallel-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = 'https://files.example.test';
  t.mock.property(process, 'env', { ...process.env, APP_PRISM_INTERNAL_ORIGIN: origin });
  const games = ['first', 'second', 'third'].map(id => {
    const bytes = zip([
      { name: 'game.json', data: Buffer.from(JSON.stringify({ id })) },
      { name: 'index.html', data: Buffer.from(id) },
    ]);
    return { card: { id, name: id, summary: id, controls: id, source: origin + '/files/' + mediaDigest(bytes) }, bytes };
  });
  const pub = { resourceId: 'b298833a-6acd-4353-8244-1b9353648f67', environment: 'dev', channel: 'default',
    publicationId: '00000000-0000-4000-8000-000000000001', defaultLocale: 'en',
    content: { en: { pageId: 'templates.game', games: games.map(game => game.card) } } };
  const bothStarted = Promise.withResolvers<void>();
  const finishFirst = Promise.withResolvers<void>();
  let active = 0, peak = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/manifest.json')) return Response.json({ ...pub, mainUrl: 'versions/v1/main.json' });
    if (url.endsWith('/main.json')) return Response.json(pub);
    const game = games.find(item => item.card.source === url);
    assert.ok(game);
    peak = Math.max(peak, ++active);
    if (active === 2) bothStarted.resolve();
    if (game.card.id === 'first') await finishFirst.promise;
    else await bothStarted.promise;
    if (game.card.id === 'third') finishFirst.resolve();
    active--;
    return new Response(new Uint8Array(game.bytes));
  });
  const release = await syncPrismGameTemplates('dev', root);
  assert.equal(peak, 2);
  assert.deepEqual(release.issues, []);
  assert.deepEqual([...release.gameIds], games.map(game => game.card.id));
  for (const id of release.gameIds) assert.equal(await readFile(path.join(release.templates, id, 'index.html'), 'utf8'), id);
});

test('a failed publication keeps the active game available to warm and restarted workers', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-failed-release-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = 'https://files.example.test';
  t.mock.property(process, 'env', { ...process.env, APP_PRISM_INTERNAL_ORIGIN: origin });
  const bytes = zip([
    { name: 'game.json', data: Buffer.from('{"id":"demo"}') },
    { name: 'index.html', data: Buffer.from('<title>Release A</title>') },
  ]);
  const card = { id: 'demo', name: 'Demo', controls: 'Click', summary: 'Demo game', source: `${origin}/files/${mediaDigest(bytes)}` };
  const pub = { resourceId: 'b298833a-6acd-4353-8244-1b9353648f67', environment: 'dev', channel: 'default',
    publicationId: '00000000-0000-4000-8000-000000000001', defaultLocale: 'en', content: { en: { pageId: 'templates.game', games: [card] } } };
  const channel = new URL('.', prismCatalogUrl('dev', pub.resourceId));
  let offline = false;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (offline) throw new Error('offline');
    const mainUrl = new URL(`versions/${pub.publicationId}/main.json`, channel).href;
    if (url === new URL('manifest.json', channel).href) return Response.json({ ...pub, mainUrl });
    if (url === mainUrl) return Response.json(pub);
    assert.equal(url, card.source);
    return new Response(new Uint8Array(bytes));
  });
  const first = await syncPrismGameTemplates('dev', root);
  assert.deepEqual(first.issues, []);
  const snapshot = path.join(root, 'dev/publication.json');
  const index = path.join(root, 'dev/active-games.json');
  const savedPublication = await readFile(snapshot, 'utf8');
  const savedIndex = await readFile(index, 'utf8');
  assert.deepEqual(JSON.parse(savedIndex), ['demo']);
  const activeFiles = [index, snapshot, path.join(path.dirname(first.templates), 'listed-games.json')];
  const inodes = () => Promise.all(activeFiles.map(async file => (await stat(file)).ino));
  const committedFiles = await inodes();

  pub.publicationId = '00000000-0000-4000-8000-000000000002';
  card.source = `${origin}/files/${'a'.repeat(64)}`;
  const warm = await syncPrismGameTemplates('dev', root, first);
  // This worker starts with only the disk cache while Prism still advertises the broken release.
  const restarted = await getPrismGameRelease('dev', root);
  for (const release of [warm, restarted]) {
    assert.equal(release.publicationId, first.publicationId);
    assert.equal(release.templates, first.templates);
    assert.deepEqual([...release.gameIds], ['demo']);
    assert.match(release.issues[0].message, /integrity/);
  }
  assert.equal(await readFile(snapshot, 'utf8'), savedPublication);
  assert.equal(await readFile(index, 'utf8'), savedIndex);
  assert.deepEqual(await inodes(), committedFiles);
  await assert.rejects(readFile(path.join(root, 'dev', pub.publicationId, 'listed-games.json')), { code: 'ENOENT' });
  assert.equal(await withPinnedPrismGame('dev', root, 'demo', first.publicationId, dir => readFile(path.join(dir, 'index.html'), 'utf8')), '<title>Release A</title>');

  // The next publication removes demo while its only replacement has a broken archive.
  pub.publicationId = '00000000-0000-4000-8000-000000000003';
  pub.content.en.games = [{ ...card, id: 'replacement' }];
  const withdrawn = await syncPrismGameTemplates('dev', root, warm);
  assert.equal(withdrawn.publicationId, pub.publicationId);
  assert.deepEqual([...withdrawn.gameIds], []);
  assert.match(withdrawn.issues[0].message, /integrity/);
  assert.equal(await withPinnedPrismGame('dev', root, 'demo', first.publicationId, async () => true), undefined);
  offline = true;
  assert.equal((await syncPrismGameTemplates('dev', root)).publicationId, pub.publicationId);
  assert.deepEqual(JSON.parse(await readFile(index, 'utf8')), []);
});

test('hosted card refresh retries a partial build without a new publication or an archive download', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-card-retry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = 'https://files.example.test';
  t.mock.property(process, 'env', { ...process.env, APP_PRISM_INTERNAL_ORIGIN: '' });
  const file = '/files/' + 'a'.repeat(64);
  const card = { id: 'legacy', name: 'Demo', summary: 'Play', controls: 'Tap' };
  const legacyFile = prismPublicOrigin('dev') + file;
  const games = [{ ...card, creationPrompt: legacyFile }, { ...card, id: 'retry', source: origin + file },
    { ...card, id: 'play-only', source: 'https://example.test/game', creationPrompt: legacyFile, url: legacyFile }];
  const pub = { resourceId: 'b298833a-6acd-4353-8244-1b9353648f67', environment: 'dev', channel: 'default',
    publicationId: '00000000-0000-4000-8000-000000000001', defaultLocale: 'en', content: { en: { pageId: 'templates.game', games } } };
  let now = Date.now(), probes = 0, catalogs = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/manifest.json')) { probes++; return Response.json({ ...pub, mainUrl: 'versions/v1/main.json' }); }
    assert.ok(url.endsWith('/main.json'));
    catalogs++;
    return Response.json(pub);
  });
  const read = () => getPrismGameRelease('dev', root, true);
  const partial = await read();
  assert.deepEqual([...partial.cards!.keys()], ['legacy']);
  assert.deepEqual(partial.issues.map(issue => issue.id), ['retry', 'play-only']);
  process.env.APP_PRISM_INTERNAL_ORIGIN = origin;
  now += 14_999;
  assert.strictEqual(await read(), partial);
  assert.equal(probes, 1);
  now++;
  for (let i = 0; !(await read()).cards!.has('retry'); i++) {
    assert.ok(i < 200, 'the failed card should recover on the first retry');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const recovered = await read();
  assert.deepEqual(recovered.issues.map(issue => issue.id), ['play-only']);
  now += 30_000;
  assert.strictEqual(await read(), recovered);
  assert.deepEqual(JSON.parse(await readFile(path.join(root, 'dev/active-games.json'), 'utf8')), ['legacy', 'retry']);
  assert.equal(probes, 2);
  assert.equal(catalogs, 1);
});

test('a failed hosted card build preserves the shared catalog for warm and cold workers until a withdrawal', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-card-failure-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = 'https://files.example.test';
  t.mock.property(process, 'env', { ...process.env, APP_PRISM_INTERNAL_ORIGIN: origin });
  const card = { id: 'demo', name: 'Demo', summary: 'Play', controls: 'Tap', source: origin + '/files/' + 'a'.repeat(64) };
  const page = { pageId: 'templates.game', games: [card] };
  const pub = { resourceId: 'b298833a-6acd-4353-8244-1b9353648f67', environment: 'dev', channel: 'default',
    publicationId: '00000000-0000-4000-8000-000000000001', defaultLocale: 'en', content: { en: page } };
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/manifest.json')) return Response.json({ ...pub, mainUrl: 'versions/current/main.json' });
    assert.ok(url.endsWith('/main.json'));
    return Response.json(pub);
  });
  const sync = (previous?: Awaited<ReturnType<typeof syncPrismGameTemplates>>) => syncPrismGameTemplates('dev', root, previous, true);
  const first = await sync();
  const dir = path.join(root, 'dev');
  const files = [path.join(dir, 'publication.json'), path.join(dir, 'active-games.json'), path.join(dir, first.publicationId, 'listed-games.json')];
  const inodes = () => Promise.all(files.map(async file => (await stat(file)).ino));
  const before = await inodes();
  pub.publicationId = '00000000-0000-4000-8000-000000000002';
  card.source = '';
  for (const active of [await sync(first), await sync()]) {
    assert.equal(active.publicationId, first.publicationId);
    assert.equal(active.cards?.get('demo')?.title, 'Demo');
    assert.deepEqual(active.issues.map(issue => issue.id), ['demo']);
  }
  assert.deepEqual(await inodes(), before);
  await assert.rejects(readFile(path.join(dir, pub.publicationId, 'listed-games.json')), { code: 'ENOENT' });
  page.games = [{ ...card, id: 'replacement' }];
  pub.publicationId = '00000000-0000-4000-8000-000000000003';
  const withdrawn = await sync(first);
  assert.equal(withdrawn.publicationId, pub.publicationId);
  assert.equal(withdrawn.cards?.size, 0);
  assert.deepEqual(JSON.parse(await readFile(files[1], 'utf8')), []);
});

test('cached Prism cards expose Brazilian Portuguese under the Studio locale', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-game-locale-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const templates = path.join(root, 'templates');
  await mkdir(path.join(templates, 'demo'), { recursive: true });
  const copy = { title: 'Jogo', description: 'Uma aventura', controls: 'Toque para jogar' };
  await writeFile(path.join(templates, 'demo/game.json'), JSON.stringify({ id: 'demo', i18n: { 'pt-br': copy } }));
  const { games } = await new GameProjects(root, templates).catalog();
  assert.deepEqual(games[0].i18n?.['pt-BR'], copy);
  assert.deepEqual(games[0].i18n?.['pt-br'], copy);
});

test('the Agent catalog searches the same published taxonomy before cursor pagination', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'catalog-game-taxonomy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new WorkspaceStore(root);
  const service = gameProjectsFor(root);
  service.templates = path.join(root, 'templates');
  for (const [id, genreId] of [['a', 'puzzle'], ['b', 'arcade'], ['c', 'puzzle']]) {
    const dir = path.join(service.templates, id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'game.json'), JSON.stringify({ id, title: id, description: '', genre: 'casual', genreId, status: 'published' }));
  }
  const { dispatchCatalogQuery } = await import('../catalog-service.ts');
  const query = { kind: 'templates', studio: 'game', action: 'search', category: 'genre:puzzle', query: 'Réflexion', limit: 1 } as const;
  const options = { origin: 'http://localhost', importAssets: async () => ({}) };
  const first = await dispatchCatalogQuery(store, query, options) as { total: number; templates: { id: string }[]; nextCursor: string };
  assert.equal(first.total, 2);
  assert.equal(first.nextCursor, '1');
  const second = await dispatchCatalogQuery(store, { ...query, cursor: first.nextCursor }, options) as typeof first;
  assert.deepEqual([first.templates[0].id, second.templates[0].id].sort(), ['a', 'c']);
  assert.equal(second.nextCursor, null);
});

test('remix copies the selected Prism publication after rotation and honors withdrawal and retirement', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'pinned-remix-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = path.join(root, 'cache');
  const origin = 'https://files.example.test';
  t.mock.property(process, 'env', { ...process.env, APP_DEPLOYMENT_MODE: 'cloud', APP_PRISM_ENV: 'dev', APP_PRISM_CACHE_DIR: cache, APP_PRISM_INTERNAL_ORIGIN: origin });
  const resourceId = 'b298833a-6acd-4353-8244-1b9353648f67';
  const httpFetch = globalThis.fetch;
  const publicationId = (version: number) => `00000000-0000-4000-8000-00000000000${version}`;
  let version = 1, visible = true;
  const archives = new Map<string, Buffer>();
  for (const v of [1, 2]) {
    const files = [
      { name: 'game.json', data: Buffer.from(JSON.stringify({ id: 'demo', genre: 'racing', cover: 'assets/pixel.png', multiplayer: false, status: 'published', createdAt: '2026-12-01' })) },
      { name: 'index.html', data: Buffer.from(`<title>${v}</title>`) },
      { name: 'assets/pixel.png', data: Buffer.from('archived cover') },
      { name: 'assets/playtests/frame.png', data: Buffer.from([v]) },
      { name: 'publish/private.txt', data: Buffer.from('local publish record') },
      { name: 'trailer/job.json', data: Buffer.from('{}') },
    ];
    archives.set(String(v), zip(files));
  }
  const channel = new URL('.', prismCatalogUrl('dev', resourceId));
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const bytes = archives.get(version === 1 ? '1' : '2')!;
    const source = origin + '/files/' + mediaDigest(bytes);
    const cover = Buffer.from([0, 255, version]);
    const coverImageUrl = 'https://r.open-design.ai/files/' + mediaDigest(cover);
    if (url === coverImageUrl) return new Response(new Uint8Array(cover));
    const identity = { resourceId, environment: 'dev', channel: 'default', publicationId: publicationId(version) };
    const mainUrl = new URL(`versions/v${version}/main.json`, channel);
    if (url === new URL('manifest.json', channel).href) return Response.json({ ...identity, mainUrl: mainUrl.href });
    if (url === mainUrl.href) return Response.json({ ...identity, defaultLocale: 'en', content: { en: { pageId: 'templates.game', games: [
      { id: 'demo', name: `Game ${version}`, controls: 'Click', summary: 'Drive', source, coverImageUrl, isVisible: visible },
    ] } } });
    assert.equal(url, source);
    return new Response(new Uint8Array(bytes));
  });
  const workspace = path.join(root, 'workspace');
  const service = new GameProjects(workspace);
  const a = publicationId(1), b = publicationId(2);
  const gallery = async () => (await service.gallery(new URLSearchParams({ query: 'demo' }))).games.find(game => game.id === 'demo');
  assert.equal((await gallery())?.templatePublicationId, a);
  assert.equal((await service.detail('demo')).templatePublicationId, a);
  const options = { templatePublicationId: a, requestId: 'selected-a' };
  const first = await service.remix('demo', options);
  assert.equal(first.game.remixOfPublicationId, a);
  assert.equal(first.game.templatePublicationId, undefined);
  assert.equal(first.game.shelfProjectId, undefined);
  assert.equal(first.game.shelfRevision, undefined);
  assert.equal(first.game.cover, `/motion-api/games/${first.game.id}/play/assets/pixel.png?updatedAt=${encodeURIComponent(first.game.updatedAt)}`);
  const localMetadata = JSON.parse(await readFile(path.join(service.root, first.game.id, 'game.json'), 'utf8'));
  assert.equal(localMetadata.cover, 'assets/pixel.png');
  assert.equal(localMetadata.title, 'Game 1');
  assert.equal(localMetadata.controls, 'Click');
  assert.deepEqual((await service.staticFile(first.game.id, 'assets/pixel.png')).data, Buffer.from([0, 255, 1]));
  assert.equal((await service.staticFile(first.game.id, 'index.html')).data.toString(), '<title>1</title>');
  await t.test('local MCP and game HTTP retry the same pinned remix in either order', async t => {
    const directory = path.join(root, 'adapter-workspace');
    const server = createServer((req, res) => void gameHttp(req, res, new URL(req.url!, 'http://localhost'), directory, async () => ({})));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const mcp = new Phase1Service(new WorkspaceStore(directory), path.resolve('.'), {
      origin: () => origin, nativeUrl: () => undefined, openProject: async () => {}, mutation: task => task(), cancel: async () => {},
    });
    const card = await mcp.call('openmotion_game_get', { id: 'demo' });
    assert.equal(card.templatePublicationId, a);
    const httpRemix = (body: object) => httpFetch(`${origin}/api/games/${card.id}/remix`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    for (const firstAdapter of ['mcp', 'http']) {
      const options = { templatePublicationId: card.templatePublicationId, requestId: `og-first:${firstAdapter}`, style: 'pixel' };
      const args = { action: 'remix', templateId: card.id, ...options };
      const call = () => mcp.call('openmotion_game_create', args);
      const first = firstAdapter === 'mcp' ? await call() : await (await httpRemix(options)).json();
      assert.equal(first.game.remixOfPublicationId, a);
      const response = await httpRemix(options);
      assert.equal(response.status, 201);
      assert.deepEqual(await response.json(), first);
      assert.deepEqual(await call(), first);
      assert.equal((await httpRemix({ ...options, style: 'voxel' })).status, 409);
      await assert.rejects(mcp.call('openmotion_game_create', { ...args, style: 'voxel' }), { status: 409 });
    }
    assert.equal((await gameProjectsFor(directory).gallery(new URLSearchParams({ category: 'mine' }))).total, 2);
  });
  await t.test('an injected Shelf writer receives only playable files and recovers a lost response using the same remote key', async t => {
    const cloudRoot = path.join(root, 'writer-workspace');
    const cloud = new GameProjects(cloudRoot);
    const calls: string[] = [];
    const projects = new Map<string, { projectId: string; revision: string }>();
    const scopedWriter = (workspaceId: string) => async ({ requestId, title, files }: { requestId: string; title: string; files: ReadonlyMap<string, Buffer> }) => {
      assert.equal(title, 'Game 1');
      assert.deepEqual([...files.keys()].sort(), ['assets/pixel.png', 'index.html']);
      assert.deepEqual(files.get('assets/pixel.png'), Buffer.from([0, 255, 1]));
      assert.equal(files.get('index.html')?.toString(), '<title>1</title>');
      calls.push(requestId);
      const scoped = JSON.stringify([workspaceId, requestId]);
      if (!projects.has(scoped)) projects.set(scoped, { projectId: `project-${projects.size + 1}`, revision: 'rev-1' });
      if (calls.length === 1) throw new Error('response lost');
      return projects.get(scoped)!;
    };
    const writer = scopedWriter('first');
    cloud.setShelfRemixWriter(writer);
    await assert.rejects(cloud.remix('demo'), /templatePublicationId/);
    await assert.rejects(cloud.remix('demo', { requestId: options.requestId }), /templatePublicationId/);
    await assert.rejects(cloud.remix('demo', { templatePublicationId: a }), /stable requestId/);
    assert.deepEqual(await readdir(cloud.root), []);
    await assert.rejects(cloud.remix('demo', options), /response lost/);
    assert.equal((await cloud.gallery(new URLSearchParams({ category: 'mine' }))).total, 0);
    await assert.rejects(cloud.remix('demo', { ...options, style: 'pixel' }), { status: 409 });
    const remounted = path.join(root, 'remounted-writer-workspace');
    await rename(cloudRoot, remounted);
    const peer = gameProjectsFor(remounted);
    await assert.rejects(peer.remix('demo', options), { status: 503 });
    peer.setShelfRemixWriter(writer);
    const concurrent = new GameProjects(remounted);
    const abandoned = path.join(peer.root, '.remix-stage-00000000-0000-4000-8000-000000000005');
    await mkdir(abandoned);
    await writeFile(path.join(abandoned, 'partial'), 'other worker');
    const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
    concurrent.setShelfRemixWriter(async input => {
      await writer(input);
      entered.resolve();
      await resume.promise;
      throw new Error('worker lost its reply after the other worker committed');
    });
    const pending = concurrent.remix('demo', options);
    await entered.promise;
    const activeStage = (await readdir(peer.root)).find(name => name.startsWith('.remix-stage-') && name !== path.basename(abandoned))!;
    const timeout = setTimeout(() => resume.resolve(), 5000);
    const result = await peer.remix('demo', options).then(async complete => {
      assert.deepEqual(await readdir(path.join(peer.root, activeStage)), []);
      return complete;
    }).finally(() => { clearTimeout(timeout); resume.resolve(); });
    const retry = await pending;
    assert.deepEqual(result, retry);
    assert.equal(calls.length, 3);
    assert.equal(new Set(calls).size, 1);
    assert.equal(await readFile(path.join(abandoned, 'partial'), 'utf8'), 'other worker');
    assert.ok(activeStage);
    assert.deepEqual((await readdir(peer.root)).filter(name => name.startsWith('.remix-stage-')), [path.basename(abandoned)]);
    assert.equal(projects.size, 1);
    assert.equal(result.game.shelfProjectId, 'project-1');
    assert.equal(result.game.cover, `/motion-api/games/${result.game.id}/play/assets/pixel.png?updatedAt=${encodeURIComponent(result.game.updatedAt)}`);
    assert.deepEqual(await readdir(path.join(peer.root, result.game.id)), ['game.json']);
    assert.equal((await peer.get(result.game.id)).shelfRevision, 'rev-1');
    await assert.rejects(peer.staticFile(result.game.id, 'index.html'), { status: 503 });
    const reads: string[] = [];
    peer.setShelfRemixWriter(writer, async (projectId, file) => {
      assert.equal(projectId, 'project-1');
      reads.push(file);
      if (file === 'index.html') return Buffer.from('<title>Committed edit</title>');
      if (file === 'assets/new.png') return Buffer.from([255, 1, 0]);
      throw Object.assign(new Error('File deleted'), { status: 404 });
    });
    assert.equal((await peer.staticFile(result.game.id, 'index.html')).data.toString(), '<title>Committed edit</title>');
    assert.deepEqual(await peer.staticFile(result.game.id, 'assets/new.png'), { data: Buffer.from([255, 1, 0]), mime: 'image/png' });
    await assert.rejects(peer.staticFile(result.game.id, 'assets/pixel.png'), { status: 404 });
    await assert.rejects(peer.staticFile(result.game.id, 'game.json'), { status: 404 });
    await assert.rejects(peer.staticFile(result.game.id, '../index.html'), /Unsafe/);
    await assert.rejects(peer.staticFile(result.game.id, 'publish/private.txt'), { status: 404 });
    await assert.rejects(peer.staticFile(result.game.id, 'trailer/job.json'), { status: 404 });
    const diagnostics = path.join(peer.root, result.game.id, 'assets/playtests');
    await mkdir(diagnostics, { recursive: true });
    await writeFile(path.join(diagnostics, 'shot.png'), Buffer.from([0, 1]));
    assert.deepEqual((await peer.staticFile(result.game.id, 'assets/playtests/shot.png')).data, Buffer.from([0, 1]));
    const forged = path.join(peer.root, 'forged');
    await mkdir(forged);
    await writeFile(path.join(forged, 'game.json'), await readFile(path.join(peer.root, result.game.id, 'game.json')));
    await assert.rejects(peer.staticFile('forged', 'index.html'), { status: 409 });
    assert.deepEqual(reads, ['index.html', 'assets/new.png', 'assets/pixel.png']);
    await t.test('remixing an owned game copies one committed Shelf revision into an independent workspace game', async t => {
      t.after(() => peer.setShelfRemixWriter(writer));
      peer.setShelfRemixWriter(writer);
      await assert.rejects(peer.remix(result.game.id), { status: 503 });
      const committed = new Map([
        ['index.html', Buffer.from('<title>Edited game</title>')],
        ['assets/new.png', Buffer.from([0, 255, 0])],
        ['design/brief.md', Buffer.from('Updated game design')],
      ]);
      let head = 'rev-2', listings = 0;
      peer.setShelfRemixWriter(writer, async (projectId, file, revision) => {
        assert.equal(projectId, result.game.shelfProjectId);
        assert.equal(revision, 'rev-2');
        head = 'rev-3';
        return committed.get(file)!;
      }, async projectId => {
        assert.equal(projectId, result.game.shelfProjectId);
        listings++;
        return { revision: head, files: [...committed].map(([path, bytes]) => ({ path, bytes: bytes.length })) };
      });
      const { game } = await peer.remix(result.game.id);
      assert.equal(game.remixOf, result.game.id);
      assert.equal(await peer.getShelfBinding(game.id), undefined);
      for (const [name, bytes] of committed) assert.deepEqual((await peer.staticFile(game.id, name)).data, bytes);
      assert.deepEqual((await peer.detail(game.id)).files.map(file => file.path).sort(), [...committed.keys()].sort());
      await assert.rejects(peer.remix('forged'), { status: 409 });
      assert.equal(listings, 1);
    });
    await t.test('file detail, source reads and downloads use the owned Shelf project after edits', async () => {
      const id = result.game.id;
      await assert.rejects(peer.detail(id), { status: 503 });
      await assert.rejects(peer.exportZip(id), { status: 503 });
      const renamed = await peer.rename(id, 'New name');
      assert.equal(renamed.title, 'New name');
      assert.equal(renamed.shelfProjectId, result.game.shelfProjectId);
      await assert.rejects(peer.write(id, [{ path: 'index.html', content: 'local write' }]), { status: 409 });
      await assert.rejects(peer.captureCover(id), { status: 409 });

      const committed = new Map([
        ['index.html', Buffer.from('<script src="js/new.js"></script>')], ['js/new.js', Buffer.from('start();')],
        ['assets/new.png', Buffer.from([0, 255, 0])], ['design/brief.md', Buffer.from('notes')],
        ['assets-raw/sketch.png', Buffer.from('source')], ['.env', Buffer.from('private')],
        ['publish/private.txt', Buffer.from('private')], ['trailer/job.json', Buffer.from('{}')],
        ['game.json', Buffer.from('{}')], ['assets/playtests/shot.png', Buffer.from('private')],
      ]);
      let head = 'rev-2', listCalls = 0;
      const revisions: string[] = [];
      peer.setShelfRemixWriter(writer, async (projectId, file, revision) => {
        assert.equal(projectId, 'project-1');
        if (revision) { revisions.push(revision); head = 'rev-3'; }
        const bytes = committed.get(file);
        if (!bytes) throw Object.assign(new Error('Deleted file'), { status: 404 });
        return bytes;
      }, async projectId => {
        assert.equal(projectId, 'project-1');
        listCalls++;
        return { revision: head, files: [...committed].map(([path, bytes]) => ({ path, bytes: bytes.length })) };
      });
      const get = async (action: 'files' | 'export') => {
        let response = Buffer.alloc(0);
        await gameHttp({ method: 'GET', headers: {} } as any, {
          writeHead(status: number) { assert.equal(status, 200); },
          end(body: string | Buffer) { response = Buffer.from(body); },
        } as any, new URL(`http://localhost/api/games/${id}/${action}`), remounted, async () => ({}));
        return response;
      };
      const detail = JSON.parse((await get('files')).toString());
      assert.deepEqual(detail.files.map((item: { path: string }) => item.path).sort(), ['assets-raw/sketch.png', 'assets/new.png', 'design/brief.md', 'index.html', 'js/new.js']);
      assert.equal((await peer.read(id, 'js/new.js')).content, 'start();');
      await assert.rejects(peer.read(id, 'deleted.js'), { status: 404 });
      await assert.rejects(peer.read(id, 'publish/private.txt'), { status: 404 });
      const archive = readProjectZip(await get('export'));
      assert.deepEqual([...archive.keys()].sort(), ['PLAY-README.txt', 'Start-Mac.command', 'Start-Windows.bat', 'assets/new.png', 'index.html', 'js/new.js', 'serve.mjs']);
      for (const name of ['assets/new.png', 'index.html', 'js/new.js']) assert.deepEqual(archive.get(name), committed.get(name));
      assert.equal(listCalls, 2);
      assert.deepEqual(revisions, ['rev-2', 'rev-2', 'rev-2']);

      const listed = [{ path: 'index.html', bytes: 0 }];
      let downloads = 0;
      peer.setShelfRemixWriter(writer, async () => { downloads++; return Buffer.from('too many bytes'); }, async () => ({ revision: 'rev-3', files: listed }));
      listed[0] = { path: '../outside.js', bytes: 1 };
      await assert.rejects(peer.exportZip(id), /Invalid Shelf file entry/);
      listed[0] = { path: 'index.html', bytes: 64 * 1024 * 1024 + 1 };
      await assert.rejects(peer.exportZip(id), { status: 413 });
      assert.equal(downloads, 0);
      listed[0] = { path: 'index.html', bytes: 1 };
      await assert.rejects(peer.exportZip(id), /size differs/);
      peer.setShelfRemixWriter(writer);
      await assert.rejects(peer.read(id, 'index.html'), { status: 503 });
      await assert.rejects(readFile(path.join(peer.root, id, 'index.html')), { code: 'ENOENT' });
    });
    assert.equal((await peer.get('demo')).shelfProjectId, undefined);
    assert.equal(calls.length, 3);

    const other = new GameProjects(path.join(root, 'second-writer-workspace'));
    other.setShelfRemixWriter(scopedWriter('second'));
    const otherResult = await other.remix('demo', options);
    assert.equal(otherResult.game.shelfProjectId, 'project-2');
    assert.equal(calls[0], calls[3]);
    other.setShelfRemixWriter(async () => ({ projectId: 'stub-project', revision: 'stub-revision' }));
    await assert.rejects(other.remix('demo', { ...options, requestId: 'bad-receipt' }), { status: 502 });
    assert.equal((await other.gallery(new URLSearchParams({ category: 'mine' }))).total, 1);
  });
  version = 2;
  await syncPrismGameTemplates('dev', cache);
  // The gallery serves the previous snapshot while revalidating in the background.
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now + 6 * 60_000);
  await gallery();
  clock.mock.restore();
  for (let attempt = 0; (await getPrismGameRelease('dev', cache)).publicationId !== b; attempt++) {
    assert.ok(attempt < 200, 'gallery refresh should observe release B');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal((await gallery())?.templatePublicationId, b);
  assert.equal((await service.detail('demo')).templatePublicationId, b);
  const preview = async (url: URL) => {
    let status = 0, body: Buffer | undefined, headers: Record<string, string> = {};
    await gameHttp({ method: 'GET', headers: {} } as any, {
      writeHead(code: number, values: Record<string, string>) { status = code; headers = values; },
      end(value: Buffer | string = '') { body = Buffer.from(value); },
    } as any, url, workspace, async () => ({}));
    return { status, body, headers };
  };
  const entry = new URL(`http://localhost/motion-api/games/demo/play/index.html?templatePublicationId=${a}&audioBridge=1`);
  const redirect = await preview(entry);
  assert.equal(redirect.status, 302);
  const published = new URL(redirect.headers.Location, entry);
  assert.equal(published.pathname, `/motion-api/games/demo/play/.publication/${a}/index.html`);
  assert.equal(published.searchParams.get('audioBridge'), '1');
  assert.match((await preview(published)).body!.toString(), /<title>1<\/title>/);
  const nested = new URL('assets/pixel.png', published);
  assert.deepEqual((await preview(nested)).body, Buffer.from([0, 255, 1]));
  assert.equal((await preview(new URL('game.json', published))).status, 404);
  const pinned = await service.readRemixSource('demo', a);
  assert.equal(pinned.game.title, 'Game 1');
  assert.deepEqual([...pinned.files.keys()].sort(), ['assets/pixel.png', 'assets/playtests/frame.png', 'game.json', 'index.html']);
  assert.deepEqual(pinned.files.get('assets/pixel.png'), Buffer.from([0, 255, 1]));
  const old = await service.remix('demo', { templatePublicationId: a });
  const active = await service.remix('demo');
  assert.equal(old.game.title, 'Game 1');
  assert.equal(active.game.title, 'Game 2');
  assert.equal(active.game.remixOfPublicationId, b);
  assert.equal((await service.read(old.game.id, 'index.html')).content, '<title>1</title>');
  await service.write(old.game.id, [{ path: 'index.html', content: '<title>Independent</title>' }]);
  assert.equal((await service.readRemixSource('demo', a)).files.get('index.html')?.toString(), '<title>1</title>');
  assert.equal((await service.readRemixSource('demo', b)).files.get('index.html')?.toString(), '<title>2</title>');
  await assert.rejects(service.remix('demo', { templatePublicationId: publicationId(9) }), /unavailable/);
  await assert.rejects(service.remix('demo', { templatePublicationId: '../games' }), /Invalid templatePublicationId/);
  await assert.rejects(service.readRemixSource(first.game.id, a), /unavailable/);
  await assert.rejects(service.readRemixSource('school-tycoon-3d', a), /unavailable/);
  const link = path.join(cache, 'dev', a, 'games', 'demo', 'linked.txt');
  await symlink(path.join(service.root, old.game.id, 'index.html'), link);
  await assert.rejects(service.remix('demo', { templatePublicationId: a, requestId: 'broken-source' }), /Symlink/);
  await rm(link);
  assert.equal((await readdir(service.root)).some(name => name.startsWith('.remix-stage-')), false);
  version = 3;
  visible = false;
  await syncPrismGameTemplates('dev', cache);
  await assert.rejects(service.remix('demo', { templatePublicationId: a }), /unavailable/);
  assert.equal((await preview(nested)).status, 404);
  assert.deepEqual(await new GameProjects(workspace).remix('demo', options), first);
  assert.equal((await service.handoff(first.game.id)).agentInstruction, first.agentInstruction);
  version = 4;
  visible = true;
  const expired = new Date(now - 2 * 60 * 60_000);
  await utimes(path.join(cache, 'dev', a), expired, expired);
  await syncPrismGameTemplates('dev', cache);
  await assert.rejects(service.remix('demo', { templatePublicationId: a }), /unavailable/);
  assert.equal((await service.read(first.game.id, 'index.html')).content, '<title>1</title>');
});

test('a cold cloud catalog outage serves only games in the workspace', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'prism-workspace-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  t.mock.property(process, 'env', { ...process.env, APP_DEPLOYMENT_MODE: 'cloud', APP_PRISM_ENV: 'dev', APP_PRISM_CACHE_DIR: path.join(workspace, 'cache') });
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const service = new GameProjects(workspace);
  const { game } = await service.create({ prompt: 'A space race', genre: 'racing', setting: 'space', style: 'pixel', multiplayer: false });
  const catalog = await service.catalog();
  assert.deepEqual(catalog.games.map(item => item.id), [game.id]);
  const mine = await service.gallery(new URLSearchParams({ category: 'mine', limit: '1' }));
  assert.deepEqual(mine.games.map(item => item.id), [game.id]);
  assert.match(catalog.issues![0].message, /offline/);
});

test('cold catalog retries back off across readers sharing the same cache', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-retry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let now = Date.now(), requests = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => { requests++; throw new Error('offline'); });
  const retry = () => assert.rejects(getPrismGameRelease('dev', root), /offline/);
  await Promise.all([retry(), retry()]);
  assert.equal(requests, 1);
  now += 15_000;
  await retry();
  assert.equal(requests, 2);
  now += 29_999;
  await retry();
  assert.equal(requests, 2);
  now++;
  await retry();
  assert.equal(requests, 3);
});

test('a cold catalog outage preserves workspace games, falls back to built-in templates, routes detail/staticFile through the fallback hosted index, and backs off retries', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'prism-workspace-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  t.mock.property(process, 'env', { ...process.env, APP_DEPLOYMENT_MODE: 'local', APP_PRISM_ENV: 'dev' });
  const downloadsIndex = JSON.parse(await readFile(new URL('../templates/game-downloads.json', import.meta.url), 'utf8'));
  const cardOnlyId = 'gold-miner';
  const cardOnlyLock = downloadsIndex.games[cardOnlyId];
  assert.ok(cardOnlyLock?.sha256, `expected ${cardOnlyId} in templates/game-downloads.json`);
  // Seed the local hosted cache directory for this card-only built-in template so offline playback and inspection can resolve it.
  const cachedDir = path.join(workspace, 'game-template-cache', cardOnlyLock.sha256);
  await mkdir(cachedDir, { recursive: true });
  await writeFile(path.join(cachedDir, 'index.html'), '<!doctype html><canvas id="gold-miner"></canvas>');
  await writeFile(path.join(cachedDir, 'main.js'), 'window.__goldMiner = true;');

  let fetchCalls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    fetchCalls += 1;
    throw new Error('offline');
  });
  const service = new GameProjects(workspace);
  const { game } = await service.create({ prompt: 'A space race', genre: 'racing', setting: 'space', style: 'pixel', multiplayer: false });
  const catalog = await service.catalog();
  const ids = catalog.games.map(item => item.id);
  assert.ok(ids.includes(game.id), 'workspace game must remain visible during cold Prism outage');
  assert.ok(ids.includes('tidebreaker'), 'built-in starter template must remain available as offline fallback');
  assert.ok(ids.includes(cardOnlyId), 'card-only built-in template must remain listed during fallback');
  assert.equal(catalog.templateSource, undefined, 'fallback catalog must not advertise Prism as active source');
  assert.match(catalog.issues![0].message, /offline/);

  // Opening detail() and serving staticFile() for a card-only template must use fallbackHosted rather than throwing ENOENT.
  const inspected = await service.detail(cardOnlyId);
  assert.ok(inspected.files.some(file => file.path === 'index.html'), 'detail() must resolve cached fallback bundle files');
  assert.ok(inspected.files.some(file => file.path === 'main.js'), 'detail() must include scripts from cached fallback bundle');
  const html = await service.staticFile(cardOnlyId, 'index.html');
  assert.match(html.data.toString('utf8'), /gold-miner/);
  const script = await service.staticFile(cardOnlyId, 'main.js');
  assert.match(script.data.toString('utf8'), /__goldMiner/);

  // Subsequent catalog reads during backoff window should not immediately hammer fetch again.
  await service.catalog();
  assert.equal(fetchCalls, 1);
});

test('cloud workspaces share a pod-local catalog and keep drafts private', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'cloud-prism-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = path.join(root, 'catalog-cache');
  const env = { ...process.env, APP_DEPLOYMENT_MODE: 'cloud', APP_PRISM_ENV: 'dev', APP_PRISM_CACHE_DIR: cache };
  t.mock.property(process, 'env', env);
  const publicationId = '00000000-0000-4000-8000-000000000001';
  const page = { pageId: 'templates.game', games: [] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    resourceId: 'b298833a-6acd-4353-8244-1b9353648f67', environment: 'dev', channel: 'default',
    publicationId, mainUrl: '/resources/b298833a-6acd-4353-8244-1b9353648f67/channels/default/versions/v1/main.json', defaultLocale: 'en', content: { en: page },
  }));
  const first = new GameProjects(path.join(root, 'ws', 'first'));
  const second = new GameProjects(path.join(root, 'ws', 'second'));
  await mkdir(path.join(first.root, 'private'), { recursive: true });
  await writeFile(path.join(first.root, 'private/game.json'), JSON.stringify({ id: 'private', title: 'Private' }));
  const [a, b] = await Promise.all([first.catalog(), second.catalog()]);
  assert.deepEqual(a.issues ?? [], []);
  assert.deepEqual(b.issues ?? [], []);
  assert.deepEqual(a.games.map(game => game.id), ['private']);
  assert.deepEqual(b.games, []);
  const params = new URLSearchParams({ category: 'mine', limit: '1' });
  assert.deepEqual((await first.gallery(params)).games.map(game => game.id), ['private']);
  assert.equal((await second.gallery(params)).counts.mine, 0);
  assert.deepEqual(await readdir(path.join(cache, 'dev', publicationId, 'games')), []);
  for (const workspace of [first, second]) {
    await assert.rejects(readdir(path.join(workspace.root, '.prism')), { code: 'ENOENT' });
  }
});

test('gallery search and filters apply before pagination across all translations', async () => {
  const { gameGalleryPage } = await import('../shared/game-gallery.ts');
  const { communityGames } = await import('../shared/community-games.ts');
  const cards = ['a', 'b', 'c', 'd'].map((id, index) => ({
    ...communityGames[0], id, plays: index, tags: ['TOP赚钱'], title: 'Road trip',
    i18n: {
      en: { title: 'Road trip', description: 'Drive', controls: 'Tap' },
      fr: { title: 'Voyage', description: 'Conduire', controls: 'Appuyez' },
    },
  }));
  const params = new URLSearchParams({ locale: 'en', category: 'top-earning', sort: 'plays', query: 'Voyage', limit: '2' });
  const first = gameGalleryPage(cards, params);
  assert.equal(first.total, 4);
  assert.equal(first.nextOffset, 2);
  assert.deepEqual(first.games.map(game => game.id), ['d', 'c']);
  assert.deepEqual(Object.keys(first.games[0].i18n!), ['en']);
  params.set('offset', '2');
  const last = gameGalleryPage(cards, params);
  assert.deepEqual(last.games.map(game => game.id), ['b', 'a']);
  assert.equal(last.nextOffset, null);
  params.set('limit', '-1');
  assert.throws(() => gameGalleryPage(cards, params), RangeError);
});

test('expanded genres and badges count each public card once and filter before slicing', async () => {
  const { gameGalleryPage } = await import('../shared/game-gallery.ts');
  const { communityGames } = await import('../shared/community-games.ts');
  const base = { ...communityGames[0], genre: 'casual' as const, tags: [] };
  const games = [
    { ...base, id: 'legacy', tags: ['top赚钱'] }, { ...base, id: 'invalid', genreId: 'unknown' },
    ...['one', 'two', 'three'].map(id => ({ ...base, id, genreId: 'puzzle', badges: ['top-earning'] })),
    { ...base, id: 'private', genreId: 'puzzle', source: 'mine' as const },
  ];
  const params = new URLSearchParams({ category: 'genre:puzzle', locale: 'fr', query: 'Réflexion', limit: '2' });
  const page = gameGalleryPage(games, params);
  assert.equal(page.counts['genre:puzzle'], 3);
  assert.equal(page.counts['genre:casual'], 2);
  assert.equal(page.counts['top-earning'], 4);
  assert.equal(page.counts.mine, 1);
  assert.equal(page.total, 3);
  assert.equal(page.nextOffset, 2);
  params.set('offset', String(page.nextOffset));
  const next = gameGalleryPage(games, params);
  assert.deepEqual([...page.games, ...next.games].map(game => game.id), ['one', 'two', 'three']);
  assert.equal(next.nextOffset, null);
});

test('game HTTP routes serve paged and compressed cards while preserving the unpaged catalog', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'gallery-http-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const service = gameProjectsFor(workspace);
  service.templates = path.join(workspace, 'templates');
  await mkdir(service.templates);
  for (let day = 1; day <= 25; day++) {
    const id = 'draft-' + String(day).padStart(2, '0');
    const dir = path.join(service.root, id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'game.json'), JSON.stringify({
      id, title: id, status: 'draft', updatedAt: `2026-11-${id.slice(-2)}`,
    }));
  }
  const server = createServer((req, res) => {
    void gameHttp(req, res, new URL(req.url!, 'http://localhost'), workspace, async () => ({}));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (url: string, encoding = 'identity') => fetch(base + url, { headers: { 'Accept-Encoding': encoding } });

  const first = await get('/api/games?category=mine&limit=24');
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('content-encoding'), null);
  const firstPage = await first.json();
  assert.equal(firstPage.games.length, 24);
  assert.equal(firstPage.nextOffset, 24);
  const last = await get('/api/games?category=mine&limit=24&offset=24', 'gzip');
  assert.equal(last.status, 200);
  assert.equal(last.headers.get('content-encoding'), 'gzip');
  const lastPage = await last.json();
  assert.deepEqual(lastPage.games.map(game => game.id), ['draft-01']);
  assert.equal(lastPage.nextOffset, null);
  assert.equal(lastPage.total, 25);

  const invalid = await get('/api/games?limit=24&offset=-1');
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /pagination/i);
  const card = await get('/motion-api/games/draft-01/card');
  assert.equal(card.status, 200);
  assert.deepEqual(await card.json(), lastPage.games[0]);
  const legacy = await get('/api/games');
  assert.equal(legacy.status, 200);
  const catalog = await legacy.json();
  assert.equal(catalog.games.length, 25);
  assert.equal(Object.hasOwn(catalog, 'nextOffset'), false);
});

test('Prism loader accepts dev cover origins and legacy public archives without a configured internal origin', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-dev-cover-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const oldCover = Buffer.from('old-cover-bytes');
  const newCover = Buffer.from('new-dev-cover-bytes');
  const newCoverHash = mediaDigest(newCover);
  const archiveBytes = zip([
    { name: 'game.json', data: Buffer.from(JSON.stringify({ id: 'demo', title: 'Original', cover: 'cover.webp' })) },
    { name: 'index.html', data: Buffer.from('<canvas></canvas>') },
    { name: 'cover.webp', data: oldCover },
  ]);
  const archiveHash = mediaDigest(archiveBytes);
  t.mock.property(process, 'env', { ...process.env });
  delete process.env.APP_PRISM_INTERNAL_ORIGIN;
  const devOrigin = prismPublicOrigin('dev');
  const prodOrigin = prismPublicOrigin('prod');
  const devCoverUrl = `${devOrigin}/files/${newCoverHash}`;
  const legacyArchiveUrl = `${devOrigin}/files/${archiveHash}`;
  const pub = {
    resourceId: 'b298833a-6acd-4353-8244-1b9353648f67',
    environment: 'dev',
    channel: 'default',
    publicationId: '00000000-0000-4000-8000-000000000010',
    defaultLocale: 'en',
    content: {
      en: {
        pageId: 'templates.game',
        games: [{
          id: 'demo',
          name: 'Dev Cover Game',
          summary: 'Dev environment cover sync test',
          controls: 'Click',
          isVisible: true,
          creationPrompt: `Archive pinned at ${legacyArchiveUrl}`,
          coverImageUrl: devCoverUrl,
        }],
      },
    },
  };
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const channel = new URL('.', prismCatalogUrl('dev', pub.resourceId));
    const mainUrl = new URL(`versions/${pub.publicationId}/main.json`, channel).href;
    if (url === new URL('manifest.json', channel).href) return Response.json({ ...pub, mainUrl });
    if (url === mainUrl) return Response.json(pub);
    if (url === legacyArchiveUrl) return new Response(new Uint8Array(archiveBytes));
    if (url === devCoverUrl) return new Response(new Uint8Array(newCover));
    throw new Error(`Unexpected fetch URL: ${url}`);
  });
  const synced = await syncPrismGameTemplates('dev', root);
  assert.deepEqual(synced.issues, []);
  assert.deepEqual(await readFile(path.join(synced.templates, 'demo/cover.webp')), newCover);

  // Prod environment must still reject dev cover origins.
  const prodPub = { ...pub, environment: 'prod', publicationId: '00000000-0000-4000-8000-000000000011' };
  const prodArchiveUrl = `${prodOrigin}/files/${archiveHash}`;
  prodPub.content = {
    en: {
      pageId: 'templates.game',
      games: [{
        ...pub.content.en.games[0],
        creationPrompt: `Archive pinned at ${prodArchiveUrl}`,
        coverImageUrl: devCoverUrl,
      }],
    },
  };
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const channel = new URL('.', prismCatalogUrl('prod', prodPub.resourceId));
    const mainUrl = new URL(`versions/${prodPub.publicationId}/main.json`, channel).href;
    if (url === new URL('manifest.json', channel).href) return Response.json({ ...prodPub, mainUrl });
    if (url === mainUrl) return Response.json(prodPub);
    if (url === prodArchiveUrl) return new Response(new Uint8Array(archiveBytes));
    throw new Error(`Unexpected fetch URL: ${url}`);
  });
  const prodSynced = await syncPrismGameTemplates('prod', root);
  assert.equal(prodSynced.issues.length, 1);
  assert.match(prodSynced.issues[0].message, /Invalid game cover/);
});

test('single-file game packages require a published, matching public raster cover', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-html-cover-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const internal = 'https://prism-internal.example.test';
  t.mock.property(process, 'env', { ...process.env, APP_PRISM_INTERNAL_ORIGIN: internal });
  const resourceId = 'b298833a-6acd-4353-8244-1b9353648f67';
  const publicationId = '00000000-0000-4000-8000-000000000012';
  const channel = new URL('.', prismCatalogUrl('dev', resourceId));
  const mainUrl = new URL('versions/v12/main.json', channel).href;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/y9sAAAAASUVORK5CYII=', 'base64');
  const html = Buffer.from('<html><canvas></canvas></html>');
  const publicFile = (bytes: Buffer) => prismPublicOrigin('prod') + '/files/' + mediaDigest(bytes);
  const good = publicFile(png);
  const wrong = publicFile(Buffer.from('wrong bytes'));
  const unknown = good.replace(prismPublicOrigin('prod'), 'https://untrusted.example.test');
  const responses = new Map([[good, png], [wrong, png], [publicFile(html), html]]);
  const cases: Array<[string, string, string | undefined]> = [
    ['demo', good, good],
    ['unknown-origin', unknown, good],
    ['external-card', good, unknown],
    ['mismatch', wrong, good],
    ['corrupt', wrong, wrong],
    ['missing-pin', good, undefined],
    ['not-raster', publicFile(html), publicFile(html)],
    ['missing-relative', '../cover.png', good],
    ['private', good, good.replace(prismPublicOrigin('prod'), internal)],
    ['noncanonical', good.replace('/files/', '/old/../files/'), good],
  ];
  const games = cases.map(([id, cover, coverImageUrl]) => {
    const archive = zip([{ name: 'game.json', data: Buffer.from(JSON.stringify({ id, cover })) }, { name: 'index.html', data: html }]);
    const source = internal + '/files/' + mediaDigest(archive);
    responses.set(source, archive);
    return { id, source, coverImageUrl, name: id, summary: 'Play', controls: 'Tap' };
  });
  const identity = { resourceId, environment: 'dev', channel: 'default', publicationId };
  const unexpected: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, 'error');
    if (url === new URL('manifest.json', channel).href) return Response.json({ ...identity, mainUrl });
    if (url === mainUrl) return Response.json({ ...identity, defaultLocale: 'en', content: { en: { pageId: 'templates.game', games } } });
    const data = responses.get(url);
    if (!data) { unexpected.push(url); throw new Error('Unexpected URL'); }
    return new Response(new Uint8Array(data));
  });

  const synced = await syncPrismGameTemplates('dev', root);
  assert.deepEqual(unexpected, []);
  assert.deepEqual([...synced.gameIds], ['demo']);
  assert.deepEqual(synced.issues.map(issue => issue.id), cases.slice(1).map(([id]) => id));
  assert.match(synced.issues.find(issue => issue.id === 'corrupt')!.message, /integrity/);
  const dir = path.join(synced.templates, 'demo');
  const metadata = JSON.parse(await readFile(path.join(dir, 'game.json'), 'utf8'));
  assert.match(metadata.cover, /^cover-[a-f0-9]{64}\.png$/);
  assert.deepEqual(await readFile(path.join(dir, metadata.cover)), png);
  assert.deepEqual(await readFile(path.join(dir, 'index.html')), html);
});

test('a replica restores a publication pinned by a peer from the shared version index', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'pinned-peer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = 'https://files.example.test';
  t.mock.property(process, 'env', { ...process.env, APP_DEPLOYMENT_MODE: 'cloud', APP_PRISM_ENV: 'dev', APP_PRISM_INTERNAL_ORIGIN: origin });
  const resourceId = 'b298833a-6acd-4353-8244-1b9353648f67';
  const channel = new URL('.', prismCatalogUrl('dev', resourceId));
  const publicationId = (version: number) => `00000000-0000-4000-8000-00000000010${version}`;
  const archive = (id: string, v: number) => zip([
    { name: 'game.json', data: Buffer.from(JSON.stringify({ id, genre: 'racing', cover: 'assets/cover.png', status: 'published' })) },
    { name: 'index.html', data: Buffer.from(`<title>${id} ${v}</title>`) },
    { name: 'assets/cover.png', data: Buffer.from('archived cover') },
  ]);
  const archives = new Map<string, Buffer>();
  for (const v of [1, 2, 3, 4]) for (const id of ['demo', 'other']) archives.set(`${id}:${v}`, archive(id, v));
  const cover = (v: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, v]);
  const coverUrl = (v: number) => 'https://r.open-design.ai/files/' + mediaDigest(cover(v));
  // Prism keeps serving each version file at its address; only the channel manifest moves.
  const versions = new Map<string, { publication: number; games: Record<string, boolean> }>([
    ['0.1', { publication: 1, games: { demo: true, other: true } }],
    ['0.2', { publication: 2, games: { demo: true } }],
    ['0.3', { publication: 3, games: { demo: false } }],
  ]);
  const mainPath = (version: string) => `${channel.pathname}versions/${version}/main.json`;
  let current = '0.1';
  const downloads: string[] = [];
  // Publications whose card points at a cover outside the allowed origins, so card materialization fails.
  const brokenCovers = new Set<number>();
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === new URL('manifest.json', channel).href) {
      const id = publicationId(versions.get(current)!.publication);
      return Response.json({ resourceId, environment: 'dev', channel: 'default', publicationId: id, mainUrl: mainPath(current) });
    }
    downloads.push(url);
    const version = [...versions.keys()].find(v => url === new URL(mainPath(v), channel).href);
    if (version === 'gone') return new Response('missing', { status: 404 });
    if (version) {
      const { publication, games } = versions.get(version)!;
      return Response.json({ resourceId, environment: 'dev', channel: 'default', publicationId: publicationId(publication), defaultLocale: 'en',
        content: { en: { pageId: 'templates.game', games: Object.entries(games).map(([id, visible]) => ({
          id, name: `${id} ${publication}`, controls: 'Click', summary: 'Drive', isVisible: visible,
          source: origin + '/files/' + mediaDigest(archives.get(`${id}:${publication}`)!),
          coverImageUrl: brokenCovers.has(publication) ? 'https://untrusted.example.test/files/' + mediaDigest(cover(publication)) : coverUrl(publication),
        })) } } });
    }
    const coverVersion = [1, 2, 3].find(v => url === coverUrl(v));
    if (coverVersion) return new Response(new Uint8Array(cover(coverVersion)));
    const bytes = [...archives.values()].find(candidate => url === origin + '/files/' + mediaDigest(candidate));
    if (bytes) return new Response(new Uint8Array(bytes));
    return new Response('missing', { status: 404 });
  });
  const records = new Map<string, string>();
  let lookupError: Error | undefined;
  setPrismPublicationIndex({
    remember: async (environment, id, mainUrl) => { records.set(`${environment}:${id}`, mainUrl); },
    lookup: async (environment, id) => {
      if (lookupError) throw lookupError;
      return records.get(`${environment}:${id}`);
    },
  });
  t.after(() => setPrismPublicationIndex(undefined));
  const replica = (name: string) => path.join(root, name);
  const html = (dir: string) => readFile(path.join(dir, 'index.html'), 'utf8');
  const releases = async (cache: string) => (await readdir(path.join(cache, 'dev'), { withFileTypes: true }).catch(() => []))
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name).sort();

  assert.equal((await getPrismGameRelease('dev', replica('a'), true)).publicationId, publicationId(1));
  assert.equal(records.get(`dev:${publicationId(1)}`), new URL(mainPath('0.1'), channel).href);
  current = '0.2';
  const b = replica('b');
  assert.equal((await getPrismGameRelease('dev', b, true)).publicationId, publicationId(2));
  const active = await readFile(path.join(b, 'dev', 'active-games.json'), 'utf8');
  assert.deepEqual(JSON.parse(active), ['demo']);

  await t.test('play restores only the card rows and the requested game', async () => {
    downloads.length = 0;
    assert.equal(await withPinnedPrismGame('dev', b, 'demo', publicationId(1), html, false, true), '<title>demo 1</title>');
    assert.deepEqual(downloads, [new URL(mainPath('0.1'), channel).href, origin + '/files/' + mediaDigest(archives.get('demo:1')!), coverUrl(1)]);
    assert.equal(await withPinnedPrismGame('dev', b, 'demo', publicationId(1), html, false, true), '<title>demo 1</title>');
    assert.equal(downloads.length, 3, 'a restored publication is reused');
    assert.equal(await readFile(path.join(b, 'dev', 'active-games.json'), 'utf8'), active, 'the current catalog is unchanged');
    assert.equal(await withPinnedPrismGame('dev', b, 'other', publicationId(1), html, false, true), undefined, 'a game missing from the current catalog stays withdrawn');
    assert.equal(await withPinnedPrismGame('dev', b, 'demo', publicationId(2), html, false, true), '<title>demo 2</title>');
  });

  await t.test('an Agent remix restores without card mode and keeps the cover available', async () => {
    const c = replica('c');
    await getPrismGameRelease('dev', c, true);
    downloads.length = 0;
    // GameProjects.readRemixSource omits cardsOnly and holds the copy lock.
    assert.equal(await withPinnedPrismGame('dev', c, 'demo', publicationId(1), html, true), '<title>demo 1</title>');
    assert.equal(downloads.filter(url => url.startsWith(origin)).length, 1, 'only the requested game archive is downloaded');
    assert.deepEqual((await prismGameCover('dev', c, 'demo', publicationId(1)))?.data, cover(1));
  });

  await t.test('pins that cannot be restored stay unavailable without writing a release', async () => {
    const d = replica('d');
    await getPrismGameRelease('dev', d, true);
    assert.equal(await withPinnedPrismGame('dev', d, 'demo', '00000000-0000-4000-8000-000000000199', html, false, true), undefined, 'an unrecorded pin');
    records.set(`dev:${publicationId(9)}`, new URL(mainPath('0.1'), channel).href);
    downloads.length = 0;
    assert.equal(await withPinnedPrismGame('dev', d, 'demo', publicationId(9), html, false, true), undefined, 'a version address now carrying another publication');
    assert.equal(await withPinnedPrismGame('dev', d, 'demo', publicationId(9), html, false, true), undefined);
    assert.equal(downloads.length, 1, 'an unavailable pin is not downloaded again on every request');
    versions.set('gone', { publication: 8, games: {} });
    records.set(`dev:${publicationId(8)}`, new URL(mainPath('gone'), channel).href);
    assert.equal(await withPinnedPrismGame('dev', d, 'demo', publicationId(8), html, false, true), undefined, 'a version file removed from Prism');
    assert.deepEqual(await releases(d), [publicationId(2)]);
  });

  await t.test('a recorded publication whose cards all fail to materialize is not downloaded on every request', async () => {
    const g = replica('g');
    await getPrismGameRelease('dev', g, true);
    versions.set('0.4', { publication: 4, games: { demo: true } });
    brokenCovers.add(4);
    records.set(`dev:${publicationId(4)}`, new URL(mainPath('0.4'), channel).href);
    downloads.length = 0;
    assert.equal(await withPinnedPrismGame('dev', g, 'demo', publicationId(4), html, false, true), undefined);
    assert.equal(await withPinnedPrismGame('dev', g, 'demo', publicationId(4), html, false, true), undefined);
    assert.equal(await prismGameCover('dev', g, 'demo', publicationId(4)), undefined);
    assert.deepEqual(downloads, [new URL(mainPath('0.4'), channel).href], 'the version file is fetched once per recheck window');
    await assert.rejects(stat(path.join(g, 'dev', publicationId(4), 'listed-games.json')), { code: 'ENOENT' });
  });

  await t.test('index failures are temporary errors', async t => {
    lookupError = new Error('index unavailable');
    t.after(() => { lookupError = undefined; });
    await assert.rejects(withPinnedPrismGame('dev', replica('e'), 'demo', publicationId(1), html, false, true), /index unavailable/);
  });

  await t.test('a game withdrawn from the current catalog stays withdrawn through an old pin', async () => {
    current = '0.3';
    assert.equal(await withPinnedPrismGame('dev', replica('f'), 'demo', publicationId(1), html, false, true), undefined);
  });
});

test('the Redis publication index expires records and separates Prism environments', async () => {
  const values = new Map<string, string>();
  const calls: unknown[][] = [];
  const redis = {
    set: async (...args: unknown[]) => { calls.push(args); values.set(args[0] as string, args[1] as string); return 'OK'; },
    get: async (key: string) => values.get(key) ?? null,
  };
  const index = new RedisPrismPublicationIndex(redis as never);
  const id = '00000000-0000-4000-8000-000000000201';
  await index.remember('dev', id, 'https://r.example.test/versions/v1/main.json');
  assert.deepEqual(calls, [[`om:prism-game:publication:dev:${id}`, 'https://r.example.test/versions/v1/main.json', 'EX', PRISM_PUBLICATION_INDEX_TTL_SEC]]);
  assert.equal(await index.lookup('dev', id), 'https://r.example.test/versions/v1/main.json');
  assert.equal(await index.lookup('prod', id), undefined);
});

test('slimGameCardsForLocale trims i18n to the active locale and GET /games?locale= serves gzipped slim cards', async t => {
  const sample = [
    {
      id: 'sample-a',
      i18n: {
        'zh-CN': { title: '中文标题', description: '中文简介' },
        zh: { title: '中文', description: '简介' },
        ja: { title: '日本語', description: '説明' },
        fr: { title: 'Français', description: 'Description' },
      },
    },
    {
      id: 'sample-b',
      i18n: {
        ja: { title: '日本語のみ', description: '説明' },
      },
    },
  ];
  const slimmed = slimGameCardsForLocale(sample, 'zh-CN');
  assert.deepEqual(Object.keys(slimmed[0].i18n ?? {}).sort(), ['zh', 'zh-CN']);
  assert.equal('i18n' in slimmed[1], false);
  assert.equal(Object.keys(slimGameCardsForLocale(sample)[0].i18n ?? {}).length, 4);

  const workspace = await mkdtemp(path.join(tmpdir(), 'games-locale-slim-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const service = gameProjectsFor(workspace);
  service.templates = path.join(workspace, 'templates');
  await mkdir(path.join(service.templates, 'demo-locale'), { recursive: true });
  await writeFile(path.join(service.templates, 'demo-locale', 'index.html'), '<canvas></canvas>');
  await writeFile(path.join(service.templates, 'demo-locale', 'game.json'), JSON.stringify({
    id: 'demo-locale',
    title: 'Locale Demo',
    description: 'English desc',
    genre: 'casual',
    status: 'published',
    i18n: {
      'zh-CN': { title: '本地化示例', description: '中文描述' },
      ja: { title: 'ロケールデモ', description: '日本語説明' },
      ko: { title: '로케일 데모', description: '한국어 설명' },
    },
  }));

  const server = createServer((req, res) => {
    void gameHttp(req, res, new URL(req.url!, 'http://localhost'), workspace, async () => ({})).then(handled => {
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;

  const request = (urlPath: string, encoding: string) => new Promise<{ status: number; encoding?: string; body: Buffer }>((resolve, reject) => {
    const req = httpGet({ host: '127.0.0.1', port, path: urlPath, headers: { 'Accept-Encoding': encoding } }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(Buffer.from(chunk)));
      res.on('end', () => resolve({
        status: res.statusCode ?? 0,
        encoding: typeof res.headers['content-encoding'] === 'string' ? res.headers['content-encoding'] : undefined,
        body: Buffer.concat(chunks),
      }));
    });
    req.on('error', reject);
  });

  const slimRes = await request('/motion-api/games?locale=zh-CN', 'gzip');
  assert.equal(slimRes.status, 200);
  assert.equal(slimRes.encoding, 'gzip');
  const slimBody = JSON.parse(gunzipSync(slimRes.body).toString('utf8'));
  const slimDemo = slimBody.games.find((game: { id: string }) => game.id === 'demo-locale');
  assert.ok(slimDemo);
  assert.deepEqual(Object.keys(slimDemo.i18n), ['zh-CN']);

  const fullRes = await request('/motion-api/games', 'identity');
  assert.equal(fullRes.status, 200);
  assert.equal(fullRes.encoding, undefined);
  const fullBody = JSON.parse(fullRes.body.toString('utf8'));
  const fullDemo = fullBody.games.find((game: { id: string }) => game.id === 'demo-locale');
  assert.ok(fullDemo);
  assert.deepEqual(Object.keys(fullDemo.i18n).sort(), ['ja', 'ko', 'zh-CN']);
});

test('gameHttp GET /:id/export?revision= exports the requested Shelf revision instead of HEAD (OPEND-6569)', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'game-http-export-rev-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const service = gameProjectsFor(workspace);
  service.templates = path.join(workspace, 'templates');
  await mkdir(path.join(service.templates, 'seed-tpl'), { recursive: true });
  await writeFile(path.join(service.templates, 'seed-tpl', 'index.html'), '<!doctype html><body>seed</body>');
  await writeFile(path.join(service.templates, 'seed-tpl', 'game.json'), JSON.stringify({
    id: 'seed-tpl',
    title: 'Rev Game',
    description: 'Seed template for revision export test',
    genre: 'casual',
    multiplayer: false,
    status: 'published',
  }));
  const revisions: Record<string, Record<string, Buffer>> = {
    '4': {
      'index.html': Buffer.from('<!doctype html><body data-rev="4">R1</body>'),
      'game.js': Buffer.from('console.log("R1");'),
    },
    '5': {
      'index.html': Buffer.from('<!doctype html><body data-rev="5">R2</body>'),
      'game.js': Buffer.from('console.log("R2");'),
      'extra.txt': Buffer.from('head-only'),
    },
    'r1+a/b=c@2': {
      'index.html': Buffer.from('<!doctype html><body data-rev="opaque">Opaque</body>'),
    },
  };
  service.setShelfClient({
    async createProject() { return { projectId: 'shelf-rev-game', revision: '4' }; },
    async list({ revision = '5' }: { projectId: string; revision?: string }) {
      const files = revisions[revision];
      if (!files) throw Object.assign(new Error('not found'), { status: 404 });
      return {
        revision,
        entries: Object.entries(files).map(([filePath, data]) => ({ kind: 'file' as const, path: filePath, size: data.length, etag: `e-${revision}-${filePath}` })),
      };
    },
    async read({ path: filePath, revision = '5' }: { projectId: string; path: string; revision?: string }) {
      const data = revisions[revision]?.[filePath];
      if (!data) return { status: 'not_found' as const, revision };
      return { status: 'ok' as const, revision, body: new Uint8Array(data), etag: `e-${revision}-${filePath}` };
    },
  } as never, workspace);
  const { game } = await service.remix('seed-tpl', { requestId: '00000000-0000-4000-8000-000000006569' });
  assert.equal(game.shelfProjectId, 'shelf-rev-game');
  const server = createServer((req, res) => {
    void gameHttp(req, res, new URL(req.url!, 'http://localhost'), workspace, async () => ({})).then(handled => {
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;

  const getBytes = (urlPath: string) => new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
    const req = httpGet({ host: '127.0.0.1', port, path: urlPath }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(Buffer.from(chunk)));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
  });

  const r1 = await getBytes(`/motion-api/games/${encodeURIComponent(game.id)}/export?revision=4`);
  assert.equal(r1.status, 200);
  const r1Zip = readProjectZip(r1.body);
  assert.equal(r1Zip.get('index.html')?.toString('utf8'), revisions['4']['index.html'].toString('utf8'));
  assert.equal(r1Zip.get('game.js')?.toString('utf8'), revisions['4']['game.js'].toString('utf8'));

  const r2 = await getBytes(`/motion-api/games/${encodeURIComponent(game.id)}/export?revision=5`);
  assert.equal(r2.status, 200);
  const r2Zip = readProjectZip(r2.body);
  assert.equal(r2Zip.get('index.html')?.toString('utf8'), revisions['5']['index.html'].toString('utf8'));
  assert.equal(r2Zip.get('game.js')?.toString('utf8'), revisions['5']['game.js'].toString('utf8'));

  // Sibling /files and /play routes honor ?revision= and opaque non-alphanumeric Shelf revisions.
  const filesR1 = await getBytes(`/motion-api/games/${encodeURIComponent(game.id)}/files?revision=4`);
  assert.equal(filesR1.status, 200);
  const filesR1Json = JSON.parse(filesR1.body.toString('utf8')) as { files: Array<{ path: string }> };
  assert.deepEqual(filesR1Json.files.map(f => f.path), ['game.js', 'index.html']);

  const playR1 = await getBytes(`/motion-api/games/${encodeURIComponent(game.id)}/play/index.html?revision=4`);
  assert.equal(playR1.status, 200);
  assert.match(playR1.body.toString('utf8'), /data-rev="4"/);

  const playR1Js = await getBytes(`/motion-api/games/${encodeURIComponent(game.id)}/play/game.js?revision=4`);
  assert.equal(playR1Js.status, 200);
  assert.equal(playR1Js.body.toString('utf8'), revisions['4']['game.js'].toString('utf8'));

  const opaqueExport = await getBytes(`/motion-api/games/${encodeURIComponent(game.id)}/export?revision=${encodeURIComponent('r1+a/b=c@2')}`);
  assert.equal(opaqueExport.status, 200);
  const opaqueZip = readProjectZip(opaqueExport.body);
  assert.equal(opaqueZip.get('index.html')?.toString('utf8'), revisions['r1+a/b=c@2']['index.html'].toString('utf8'));

  const badRev = await getBytes(`/motion-api/games/${encodeURIComponent(game.id)}/export?revision=${encodeURIComponent('rev\nbad')}`);
  assert.equal(badRev.status, 400);
});
