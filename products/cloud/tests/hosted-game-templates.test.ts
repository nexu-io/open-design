import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { GameProjects } from '../game-projects.ts';
import { edit } from '../scripts/game-template-edits.ts';
import { buildGameTemplateBundles, gameDeliveryManifest, checkGameDownloadIndex, readGameDownloadIndex, stageOptimizedGameBundles } from '../scripts/game-template-publication.ts';
import { HostedGameTemplates, defaultLfsBatchUrl, gameBundleUrl, hostedHtmlOrigin, isHostedHtmlBundleUrl, lfsBatchUrlFromRemote } from '../shared/hosted-game-templates.ts';
import { isGameTagId, normalizeGameTags } from '../shared/game-tags.ts';
import { readProjectZip } from '../shared/project-zip.ts';
import { mediaDigest } from '../shared/repository-media.ts';
import { zip } from '../scripts/zip.mjs';

const execGit = promisify(execFile);

test('hosted bundle staging reduces a stored ZIP and round trips the same verified game files', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-compressed-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const index = path.join(root, 'game-downloads.json');
  const output = path.join(root, 'optimized');
  const archive = zip([
    { name: 'game.json', data: Buffer.from('{"id":"arcade"}') },
    { name: 'index.html', data: Buffer.from('<script src="game.js"></script>') },
    { name: 'game.js', data: Buffer.from('const tile = "forest";\n'.repeat(2048)) },
  ]);
  const lock = { sha256: mediaDigest(archive), bytes: archive.length };
  await writeFile(index, JSON.stringify({ schemaVersion: 1, games: { arcade: lock } }));
  await assert.rejects(stageOptimizedGameBundles(index, output, async () => Buffer.alloc(archive.length)), /integrity check failed/);

  const staged = await stageOptimizedGameBundles(index, output, async () => archive);
  const optimized = (await readGameDownloadIndex(path.join(output, 'game-downloads.json'))).arcade;
  const plan = JSON.parse(await readFile(path.join(output, 'optimization.json'), 'utf8'));
  const bytes = await readFile(path.join(output, 'objects', optimized.sha256 + '.zip'));
  assert.equal(staged.updated, 1);
  assert.equal(staged.savedBytes, lock.bytes - optimized.bytes);
  assert(optimized.bytes < lock.bytes / 2);
  assert.equal(mediaDigest(bytes), optimized.sha256);
  assert.deepEqual((await readGameDownloadIndex(index)).arcade, lock);
  assert.equal(plan.source, mediaDigest(Buffer.from(JSON.stringify({ arcade: lock }))));
  assert.equal(plan.candidate, mediaDigest(Buffer.from(JSON.stringify({ arcade: optimized }))));
  assert.deepEqual(readProjectZip(bytes), readProjectZip(archive));
});

test('hosted bundle staging rejects a repack that changes an asset path', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-roundtrip-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const index = path.join(root, 'game-downloads.json');
  const output = path.join(root, 'optimized');
  // The ZIP reader strips one leading UTF-8 BOM each time it decodes a name.
  const archive = zip([
    { name: 'game.json', data: Buffer.from('{"id":"arcade"}') },
    { name: 'index.html', data: Buffer.from('<p>Game</p>') },
    { name: '\uFEFF\uFEFFasset.txt', data: Buffer.from('asset'.repeat(2048)) },
  ]);
  assert(readProjectZip(archive).has('\uFEFFasset.txt'));
  const lock = { sha256: mediaDigest(archive), bytes: archive.length };
  await writeFile(index, JSON.stringify({ schemaVersion: 1, games: { arcade: lock } }));

  await assert.rejects(stageOptimizedGameBundles(index, output, async () => archive), /Optimized game bundle changed files: arcade/);
  assert.deepEqual(await readdir(path.join(output, 'objects')), []);
  await assert.rejects(readFile(path.join(output, 'game-downloads.json')), { code: 'ENOENT' });
  await assert.rejects(readFile(path.join(output, 'optimization.json')), { code: 'ENOENT' });
});

test('shallow source checkout fetches only the selected LFS game and reuses it offline', {
  skip: spawnSync('git', ['lfs', 'version']).status !== 0 && 'requires Git LFS',
}, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-lfs-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'origin'), checkout = path.join(root, 'shallow');
  const templates = path.join(checkout, 'templates/games');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'commit.gpgSign=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.org', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(root, 'init', source);
  git(source, 'lfs', 'install', '--local');
  const games = path.join(source, 'templates/games');
  await mkdir(games, { recursive: true });
  await writeFile(path.join(source, '.lfsconfig'), '[lfs]\n fetchexclude = *\n');
  await writeFile(path.join(games, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  for (const id of ['selected', 'other']) {
    const dir = path.join(games, id);
    await mkdir(dir);
    await writeFile(path.join(dir, 'game.json'), JSON.stringify({ id, title: id, description: 'Demo game', genre: 'casual', multiplayer: false, status: 'published', cover: 'cover.webp' }));
    await writeFile(path.join(dir, 'cover.webp'), 'poster');
    await writeFile(path.join(dir, 'index.html'), '<p>Game</p>');
    await writeFile(path.join(dir, 'asset.bin'), `${id} bytes`);
  }
  git(source, 'add', '.');
  git(source, 'commit', '-qm', 'Game templates');
  git(root, '-c', 'filter.lfs.process=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.required=false', 'clone', '--depth', '1', pathToFileURL(path.join(source, '.git')).href, checkout);
  git(checkout, 'lfs', 'install', '--local', '--skip-smudge');
  const asset = (id: string) => readFile(path.join(templates, id, 'asset.bin'), 'utf8');
  const pointer = /^version https:\/\/git-lfs/;
  await rename(source, source + '-offline');
  const workspace = path.join(root, 'workspace');
  const studio = new GameProjects(workspace, templates);
  assert.equal((await studio.catalog()).games.length, 2);
  assert.equal((await studio.staticFile('selected', 'cover.webp')).data.toString(), 'poster');
  assert.match(await asset('selected'), pointer);
  await assert.rejects(studio.staticFile('selected', 'index.html'), /Could not fetch selected/);
  await rename(source + '-offline', source);
  const page = await studio.staticFile('selected', 'index.html');
  assert.equal(page.data.toString(), '<p>Game</p>');
  assert.equal(await asset('selected'), 'selected bytes');
  const draft = await studio.remix('selected');
  assert.equal((await studio.staticFile(draft.game.id, 'asset.bin')).data.toString(), 'selected bytes');
  assert.match(await asset('other'), pointer);
  await rename(source, source + '-offline');
  assert.equal((await new GameProjects(workspace, templates).staticFile('selected', 'asset.bin')).data.toString(), 'selected bytes');
});

test('catalog and cover work offline; play and Remix share a verified, retryable persistent download', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-download-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source'), installed = path.join(root, 'app/templates/games'), workspace = path.join(root, 'workspace');
  const sourceGame = path.join(source, 'demo'), cardDir = path.join(installed, 'demo');
  await mkdir(sourceGame, { recursive: true }); await mkdir(cardDir, { recursive: true });
  const meta = { id: 'demo', title: 'Demo', description: 'demo', genre: 'casual', multiplayer: false, status: 'published', cover: 'cover.webp' };
  for (const dir of [sourceGame, cardDir]) {
    await writeFile(path.join(dir, 'game.json'), JSON.stringify(meta));
    await writeFile(path.join(dir, 'cover.webp'), 'poster');
  }
  await writeFile(path.join(sourceGame, 'index.html'), '<script src="client.js"></script>');
  await writeFile(path.join(sourceGame, 'client.js'), 'document.title="Playable";');
  let zip!: Buffer;
  const games = await buildGameTemplateBundles(source, async (_lock, bytes) => { zip = bytes; });
  assert.deepEqual(await buildGameTemplateBundles(source), games);
  await writeFile(path.join(installed, '../game-downloads.json'), JSON.stringify({ schemaVersion: 1, games }));
  let fail = true;
  const request = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, gameBundleUrl(games.demo.sha256)); assert.equal(init.redirect, 'error');
    return new Response(new Uint8Array(fail ? Buffer.alloc(zip.length) : zip));
  });
  const service = new GameProjects(workspace, installed);
  assert.equal((await service.catalog()).games[0].id, 'demo');
  assert.equal((await service.staticFile('demo', 'cover.webp')).data.toString(), 'poster');
  assert.equal(request.mock.callCount(), 0);
  await assert.rejects(service.staticFile('demo', 'index.html'), /Could not download game template demo/);
  assert.deepEqual(await readdir(path.join(workspace, 'game-template-cache')), []);
  fail = false;
  await Promise.all([service.staticFile('demo', 'client.js'), service.staticFile('demo', 'index.html')]);
  assert.equal(request.mock.callCount(), 2);
  fail = true;
  const restarted = new GameProjects(workspace, installed);
  const result = await restarted.remix('demo');
  assert.equal(result.game.source, 'mine');
  assert.equal((await restarted.staticFile(result.game.id, 'client.js')).data.toString(), await readFile(path.join(sourceGame, 'client.js'), 'utf8'));
  assert.equal(request.mock.callCount(), 2);
});

test('Prism index pins migrated archives and preserves the release origin for other games', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-prism-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const index = path.join(root, 'game-downloads.json');
  const prismIndex = path.join(root, 'prism.json');
  const archive = (id: string) => zip([
    { name: 'game.json', data: Buffer.from(JSON.stringify({ id })) },
    { name: 'index.html', data: Buffer.from(id) },
  ]);
  const migrated = archive('migrated'), existing = archive('existing');
  const pin = (bytes: Buffer) => ({ sha256: mediaDigest(bytes), bytes: bytes.length });
  t.mock.property(process, 'env', { ...process.env, APP_PRISM_INTERNAL_ORIGIN: 'https://files.example.test' });
  const privateUrl = 'https://files.example.test/files/' + pin(migrated).sha256;
  const releaseUrl = gameBundleUrl(pin(existing).sha256);
  await writeFile(index, JSON.stringify({ schemaVersion: 1, games: { migrated: pin(existing), existing: pin(existing) } }));
  await writeFile(prismIndex, JSON.stringify({ schemaVersion: 1, games: { migrated: pin(migrated) } }));
  const previous = process.env.APP_PRISM_BUNDLE_INDEX;
  process.env.APP_PRISM_BUNDLE_INDEX = prismIndex;
  t.after(() => {
    if (previous === undefined) delete process.env.APP_PRISM_BUNDLE_INDEX;
    else process.env.APP_PRISM_BUNDLE_INDEX = previous;
  });
  const urls: string[] = [];
  let corrupt = true;
  const service = new HostedGameTemplates(index, path.join(root, 'cache'), {
    retryBackoffsMs: [],
    fetcher: async url => {
      urls.push(String(url));
      const bytes = String(url) === privateUrl ? migrated : existing;
      return new Response(new Uint8Array(corrupt ? Buffer.alloc(bytes.length) : bytes));
    },
  });
  await assert.rejects(service.directory('migrated', root), /Could not download game template/);
  assert.deepEqual(urls, [privateUrl]);
  corrupt = false;
  const first = await service.directory('migrated', root);
  const second = await service.directory('existing', root);
  assert.equal(await readFile(path.join(first, 'index.html'), 'utf8'), 'migrated');
  assert.equal(await readFile(path.join(second, 'index.html'), 'utf8'), 'existing');
  assert.deepEqual(urls, [privateUrl, privateUrl, releaseUrl]);
});

test('missing and broken Prism mounts isolate bad entries and recover on the same service', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-index-recovery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const index = path.join(root, 'local.json');
  const mount = path.join(root, 'prism.json');
  t.mock.property(process, 'env', { ...process.env, APP_PRISM_BUNDLE_INDEX: mount });
  const pin = { sha256: 'a'.repeat(64), bytes: 12 };
  await writeFile(index, JSON.stringify({ schemaVersion: 1, games: { shipped: pin } }));
  const service = new HostedGameTemplates(index, path.join(root, 'cache'));
  assert.equal((await service.getStatus('shipped')).totalBytes, 12);
  await writeFile(mount, 'invalid json');
  assert.equal(await service.directory('in-repo', root), root);
  const writeMount = (bytes: number) => writeFile(mount, JSON.stringify({
    schemaVersion: 1, games: { healthy: pin, broken: { ...pin, bytes } },
  }));
  await writeMount(-1);
  assert.equal((await service.getStatus('healthy')).totalBytes, 12);
  await assert.rejects(service.directory('broken', root), /Invalid Prism game bundle: broken/);
  await writeMount(24);
  assert.equal((await service.getStatus('broken')).totalBytes, 24);
});

test('lfsBatchUrlFromRemote maps HTTPS, SSH, and loopback remotes and rejects file or plain remote HTTP', () => {
  assert.equal(lfsBatchUrlFromRemote('https://github.com/nexu-io/opengame.git'), defaultLfsBatchUrl);
  assert.equal(lfsBatchUrlFromRemote('https://github.com/nexu-io/opengame/'), defaultLfsBatchUrl);
  assert.equal(lfsBatchUrlFromRemote('https://x-access-token:secret@github.com/nexu-io/opengame.git'), defaultLfsBatchUrl);
  assert.equal(lfsBatchUrlFromRemote('git@github.com:nexu-io/opengame.git'), defaultLfsBatchUrl);
  assert.equal(lfsBatchUrlFromRemote('git@github.com:nexu-io/opengame'), defaultLfsBatchUrl);
  assert.equal(lfsBatchUrlFromRemote('ssh://git@github.com:22/nexu-io/opengame.git'), defaultLfsBatchUrl);
  assert.equal(lfsBatchUrlFromRemote('http://127.0.0.1:8080/nexu-io/opengame.git'), 'http://127.0.0.1:8080/nexu-io/opengame.git/info/lfs/objects/batch');
  assert.equal(lfsBatchUrlFromRemote('file:///tmp/opengame/.git'), null);
  assert.equal(lfsBatchUrlFromRemote('/tmp/opengame/.git'), null);
  assert.equal(lfsBatchUrlFromRemote('http://example.com/nexu-io/opengame.git'), null);
});

test('source checkout without git-lfs hydrates via HTTP LFS batch into cache, keeps git status clean, and reuses objects offline', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-lfs-http-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = path.join(root, 'checkout');
  const templates = path.join(checkout, 'templates/games');
  const cache = path.join(root, 'cache');
  const git = (cwd: string, ...args: string[]) => execFileSync(
    'git',
    ['-c', 'commit.gpgSign=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.clean=cat', '-c', 'filter.lfs.required=false', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );

  const objects = new Map<string, Buffer>();
  const pointerFor = (text: string) => {
    const bytes = Buffer.from(text);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    objects.set(sha256, bytes);
    return `version https://git-lfs.github.com/spec/v1\noid sha256:${sha256}\nsize ${bytes.length}\n`;
  };

  let corruptNext = true;
  const batchCalls: string[][] = [];
  const objectCalls: string[] = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/nexu-io/opengame.git/info/lfs/objects/batch') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { objects: { oid: string; size: number }[] };
      batchCalls.push(body.objects.map(item => item.oid));
      const address = server.address();
      assert(address && typeof address === 'object');
      res.writeHead(200, { 'Content-Type': 'application/vnd.git-lfs+json' });
      res.end(JSON.stringify({
        transfer: 'basic',
        objects: body.objects.map(item => ({
          oid: item.oid,
          size: item.size,
          actions: {
            download: {
              href: `http://127.0.0.1:${address.port}/objects/${item.oid}`,
            },
          },
        })),
      }));
      return;
    }
    const match = /^\/objects\/([a-f0-9]{64})$/.exec(url.pathname);
    if (req.method === 'GET' && match) {
      objectCalls.push(match[1]);
      const data = objects.get(match[1]);
      if (!data) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(corruptNext ? Buffer.alloc(data.length) : data);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert(address && typeof address === 'object');

  git(root, 'init', checkout);
  git(checkout, 'remote', 'add', 'origin', `http://127.0.0.1:${address.port}/nexu-io/opengame.git`);
  await mkdir(templates, { recursive: true });
  await writeFile(path.join(templates, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  for (const id of ['selected', 'other']) {
    const dir = path.join(templates, id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'game.json'), JSON.stringify({ id, title: id, description: 'Demo game', genre: 'casual', multiplayer: false, status: 'published', cover: 'cover.webp' }));
    await writeFile(path.join(dir, 'cover.webp'), 'poster');
    await writeFile(path.join(dir, 'index.html'), `<p>${id}</p>`);
    await writeFile(path.join(dir, 'asset.bin'), pointerFor(`${id} bytes`));
  }
  git(checkout, '-c', 'filter.lfs.process=', '-c', 'filter.lfs.clean=cat', '-c', 'filter.lfs.required=false', 'add', '.');
  git(checkout, 'commit', '-qm', 'Add pointer templates');

  const noGitLfs = async (file: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => {
    if (args[0] === 'lfs') throw new Error("git: 'lfs' is not a git command.");
    return execGit(file, args, options);
  };

  const hosted = new HostedGameTemplates(path.join(templates, '../game-downloads.json'), cache, { runGit: noGitLfs });
  const selectedDir = path.join(templates, 'selected');

  await assert.rejects(hosted.directory('selected', selectedDir), /Could not fetch selected via Git LFS or HTTPS fallback/);
  assert.deepEqual(await readdir(path.join(cache, 'lfs-objects')), []);

  corruptNext = false;
  const hydrated = await hosted.directory('selected', selectedDir);
  assert.notEqual(hydrated, selectedDir);
  assert.equal(await readFile(path.join(hydrated, 'asset.bin'), 'utf8'), 'selected bytes');
  assert.equal(await readFile(path.join(hydrated, 'index.html'), 'utf8'), '<p>selected</p>');
  assert.equal(hosted.cachedDirectory(selectedDir), hydrated);
  assert.equal(batchCalls.length, 2);
  assert.equal(batchCalls[1].length, 1);
  // Working tree must remain untouched and clean when git-lfs is absent.
  assert.match(await readFile(path.join(selectedDir, 'asset.bin'), 'utf8'), /^version https:\/\/git-lfs/);
  assert.equal(git(checkout, 'status', '--porcelain'), '');

  // Shut down HTTP server and prove offline cache reuse + zero-network rebuild when index.html changes.
  await new Promise<void>(resolve => server.close(() => resolve()));
  const restarted = new HostedGameTemplates(path.join(templates, '../game-downloads.json'), cache, { runGit: noGitLfs });
  const offlineDir = await restarted.directory('selected', selectedDir);
  assert.equal(offlineDir, hydrated);
  assert.equal(await readFile(path.join(offlineDir, 'asset.bin'), 'utf8'), 'selected bytes');

  await writeFile(path.join(selectedDir, 'index.html'), '<p>selected v2</p>');
  const updatedDir = await restarted.directory('selected', selectedDir);
  assert.notEqual(updatedDir, hydrated);
  assert.equal(await readFile(path.join(updatedDir, 'index.html'), 'utf8'), '<p>selected v2</p>');
  assert.equal(await readFile(path.join(updatedDir, 'asset.bin'), 'utf8'), 'selected bytes');
});

test('GameProjects play and remix work from a source snapshot without .git or git-lfs via HTTPS LFS fallback', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-snapshot-lfs-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const templates = path.join(root, 'snapshot/templates/games');
  const workspace = path.join(root, 'workspace');
  await mkdir(path.join(templates, 'selected'), { recursive: true });
  await writeFile(path.join(templates, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');

  const assetBytes = Buffer.from('snapshot asset payload');
  const assetSha = createHash('sha256').update(assetBytes).digest('hex');
  await writeFile(path.join(templates, 'selected/game.json'), JSON.stringify({ id: 'selected', title: 'Selected', description: 'Demo', genre: 'casual', multiplayer: false, status: 'published', cover: 'cover.webp' }));
  await writeFile(path.join(templates, 'selected/cover.webp'), 'poster');
  await writeFile(path.join(templates, 'selected/index.html'), '<p>Playable</p>');
  await writeFile(path.join(templates, 'selected/asset.bin'), `version https://git-lfs.github.com/spec/v1\noid sha256:${assetSha}\nsize ${assetBytes.length}\n`);

  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requests.push(url);
    if (url === defaultLfsBatchUrl) {
      return new Response(JSON.stringify({
        transfer: 'basic',
        objects: [{ oid: assetSha, size: assetBytes.length, actions: { download: { href: `https://objects.example.test/${assetSha}` } } }],
      }), { status: 200, headers: { 'Content-Type': 'application/vnd.git-lfs+json' } });
    }
    assert.equal(url, `https://objects.example.test/${assetSha}`);
    return new Response(new Uint8Array(assetBytes), { status: 200 });
  });

  const studio = new GameProjects(workspace, templates);
  assert.equal((await studio.catalog()).games.length, 1);
  assert.equal((await studio.staticFile('selected', 'cover.webp')).data.toString(), 'poster');
  await assert.rejects(studio.staticFile('selected', 'trailer/preview.mp4'), { status: 404 });
  assert.equal(requests.length, 0);

  assert.equal((await studio.staticFile('selected', 'index.html')).data.toString(), '<p>Playable</p>');
  assert.equal((await studio.staticFile('selected', 'asset.bin')).data.toString(), 'snapshot asset payload');
  await assert.rejects(studio.staticFile('selected', 'trailer/preview.mp4'), { status: 404 });
  assert.equal(requests.length, 2);

  const draft = await studio.remix('selected');
  assert.equal((await studio.staticFile(draft.game.id, 'asset.bin')).data.toString(), 'snapshot asset payload');
  assert.equal(requests.length, 2);
});

test('HostedGameTemplates retries transient Git LFS HTTPS batch errors before succeeding', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-lfs-batch-retry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const templates = path.join(root, 'snapshot/templates/games');
  const cache = path.join(root, 'cache');
  await mkdir(path.join(templates, 'selected'), { recursive: true });
  await writeFile(path.join(templates, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');

  const assetBytes = Buffer.from('retried lfs asset payload');
  const assetSha = createHash('sha256').update(assetBytes).digest('hex');
  await writeFile(path.join(templates, 'selected/game.json'), JSON.stringify({ id: 'selected', title: 'Selected', description: 'Demo', genre: 'casual', multiplayer: false, status: 'published', cover: 'cover.webp' }));
  await writeFile(path.join(templates, 'selected/cover.webp'), 'poster');
  await writeFile(path.join(templates, 'selected/index.html'), '<p>Playable</p>');
  await writeFile(path.join(templates, 'selected/asset.bin'), `version https://git-lfs.github.com/spec/v1\noid sha256:${assetSha}\nsize ${assetBytes.length}\n`);

  let batchAttempts = 0;
  const fetcher: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === defaultLfsBatchUrl) {
      batchAttempts += 1;
      if (batchAttempts === 1) {
        const err = new TypeError('fetch failed');
        (err as { cause?: unknown }).cause = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
        throw err;
      }
      if (batchAttempts === 2) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return new Response(JSON.stringify({
        transfer: 'basic',
        objects: [{ oid: assetSha, size: assetBytes.length, actions: { download: { href: `https://objects.example.test/${assetSha}` } } }],
      }), { status: 200, headers: { 'Content-Type': 'application/vnd.git-lfs+json' } });
    }
    assert.equal(url, `https://objects.example.test/${assetSha}`);
    return new Response(new Uint8Array(assetBytes), { status: 200 });
  };

  const hosted = new HostedGameTemplates(path.join(templates, '../game-downloads.json'), cache, {
    fetcher,
    retryBackoffsMs: [0, 0],
  });
  const hydrated = await hosted.directory('selected', path.join(templates, 'selected'));
  assert.equal(batchAttempts, 3);
  assert.equal(await readFile(path.join(hydrated, 'asset.bin'), 'utf8'), 'retried lfs asset payload');
});

test('mixed in-repo and card-only R2-hosted game templates validate and merge cleanly', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-mixed-hosted-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const templates = path.join(root, 'templates/games');
  const indexPath = path.join(root, 'templates/game-downloads.json');

  // Build one real archive first to get an authentic sha256 + byte length lock for the card-only hosted game.
  const origin = path.join(root, 'origin');
  await mkdir(path.join(origin, 'hosted-one'), { recursive: true });
  await writeFile(path.join(origin, 'hosted-one/game.json'), JSON.stringify({ id: 'hosted-one', title: 'Hosted One', description: 'Demo', genre: 'casual', multiplayer: false, status: 'published', cover: 'cover.webp' }));
  await writeFile(path.join(origin, 'hosted-one/cover.webp'), 'poster-hosted');
  await writeFile(path.join(origin, 'hosted-one/index.html'), '<p>Hosted</p>');
  const builtOrigin = await buildGameTemplateBundles(origin);

  // Set up mixed checkout: tidebreaker (offline), local-one (in-repo source), hosted-one (card-only + R2 lock).
  for (const id of ['tidebreaker', 'local-one', 'hosted-one']) {
    await mkdir(path.join(templates, id), { recursive: true });
    await writeFile(path.join(templates, id, 'game.json'), JSON.stringify({ id, title: id, description: 'Demo', genre: 'casual', multiplayer: false, status: 'published', cover: 'cover.webp' }));
    await writeFile(path.join(templates, id, 'cover.webp'), `poster-${id}`);
  }
  await writeFile(path.join(templates, 'tidebreaker/index.html'), '<p>Offline</p>');
  await writeFile(path.join(templates, 'local-one/index.html'), '<p>Local</p>');
  await writeFile(indexPath, JSON.stringify({ schemaVersion: 1, games: { 'hosted-one': builtOrigin['hosted-one'] } }));

  const summary = await checkGameDownloadIndex(templates, indexPath);
  assert.deepEqual(summary.sourceIds, ['local-one', 'tidebreaker']);
  assert.deepEqual(summary.hostedIds, ['hosted-one']);

  const publishedLocal: string[] = [];
  const verifiedHosted: string[] = [];
  const merged = await buildGameTemplateBundles(
    templates,
    async (lock) => { publishedLocal.push(lock.sha256); },
    { verifyHosted: async (_lock, id) => { verifiedHosted.push(id); } },
  );
  assert.deepEqual(Object.keys(merged).sort(), ['hosted-one', 'local-one']);
  assert.deepEqual(merged['hosted-one'], builtOrigin['hosted-one']);
  assert.equal(publishedLocal.length, 1);
  assert.deepEqual(verifiedHosted, ['hosted-one']);

  // Shadowing an in-repo game in game-downloads.json must fail.
  await writeFile(indexPath, JSON.stringify({ schemaVersion: 1, games: { 'hosted-one': builtOrigin['hosted-one'], 'local-one': merged['local-one'] } }));
  await assert.rejects(checkGameDownloadIndex(templates, indexPath), /must not be shadowed/);

  // Missing lock for a card-only game must fail.
  await writeFile(indexPath, JSON.stringify({ schemaVersion: 1, games: {} }));
  await assert.rejects(checkGameDownloadIndex(templates, indexPath), /missing from game-downloads\.json/);

  // Orphan lock without a card folder must fail.
  await writeFile(indexPath, JSON.stringify({ schemaVersion: 1, games: { 'hosted-one': builtOrigin['hosted-one'], ghost: builtOrigin['hosted-one'] } }));
  await assert.rejects(checkGameDownloadIndex(templates, indexPath), /Orphan entry/);
});

test('HostedGameTemplates tracks streaming byte progress, retries stalled downloads, and supports resetDownload', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-stream-progress-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const installed = path.join(root, 'app/templates/games');
  const cache = path.join(root, 'workspace/game-template-cache');
  const source = path.join(root, 'source');
  await mkdir(path.join(source, 'racer'), { recursive: true });
  await mkdir(path.join(installed, 'racer'), { recursive: true });
  const meta = { id: 'racer', title: 'Racer', description: 'Race', genre: 'racing', multiplayer: false, status: 'published', cover: 'cover.webp' };
  await writeFile(path.join(source, 'racer/game.json'), JSON.stringify(meta));
  await writeFile(path.join(source, 'racer/cover.webp'), 'poster');
  await writeFile(path.join(source, 'racer/index.html'), '<h1>Racer</h1>');
  await writeFile(path.join(source, 'racer/main.js'), 'console.log("ok");\n'.repeat(4096));
  let archive!: Buffer;
  const games = await buildGameTemplateBundles(source, async (_lock, bytes) => { archive = bytes; });
  await writeFile(path.join(installed, '../game-downloads.json'), JSON.stringify({ schemaVersion: 1, games }));

  let callCount = 0;
  const hosted = new HostedGameTemplates(path.join(installed, '../game-downloads.json'), cache, {
    stallTimeoutMs: 60,
    retryBackoffsMs: [10],
    fetcher: async (_url, init) => {
      callCount += 1;
      const attempt = callCount;
      const mid = Math.floor(archive.length / 2);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(archive.subarray(0, mid)));
          if (attempt === 1) {
            // Leave stream hung so the 60ms chunk stall watchdog triggers a clean automatic retry.
            init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason ?? new Error('aborted')), { once: true });
            return;
          }
          setTimeout(() => {
            controller.enqueue(new Uint8Array(archive.subarray(mid)));
            controller.close();
          }, 15);
        },
      });
      return new Response(stream, { status: 200 });
    },
  });

  const before = await hosted.getStatus('racer');
  assert.equal(before.phase, 'idle');
  assert.equal(before.totalBytes, archive.length);

  const dirPromise = hosted.directory('racer', path.join(installed, 'racer'));
  await new Promise(resolve => setTimeout(resolve, 20));
  const midStatus = await hosted.getStatus('racer');
  assert.equal(midStatus.phase, 'downloading');
  assert.ok(midStatus.downloadedBytes > 0);

  const resolvedDir = await dirPromise;
  assert.equal(callCount, 2);
  const doneStatus = await hosted.getStatus('racer');
  assert.ok(doneStatus.phase === 'ready' || doneStatus.phase === 'cached');
  assert.equal(doneStatus.cached, true);
  assert.equal((await readFile(path.join(resolvedDir, 'index.html'), 'utf8')), '<h1>Racer</h1>');

  // Verify resetDownload aborts an active hung download immediately and returns to idle.
  const hangDir = await mkdtemp(path.join(tmpdir(), 'opengame-hang-reset-'));
  t.after(() => rm(hangDir, { recursive: true, force: true }));
  await mkdir(path.join(hangDir, 'app/templates/games/racer'), { recursive: true });
  await writeFile(path.join(hangDir, 'app/templates/game-downloads.json'), JSON.stringify({ schemaVersion: 1, games }));
  const hangHosted = new HostedGameTemplates(path.join(hangDir, 'app/templates/game-downloads.json'), path.join(hangDir, 'cache'), {
    stallTimeoutMs: 5000,
    retryBackoffsMs: [],
    fetcher: async (_url, init) => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        init?.signal?.addEventListener('abort', () => controller.error(new DOMException('Reset', 'AbortError')), { once: true });
      },
    }), { status: 200 }),
  });
  const pendingHang = hangHosted.directory('racer', path.join(hangDir, 'app/templates/games/racer'));
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal((await hangHosted.getStatus('racer')).phase, 'downloading');
  assert.equal(await hangHosted.resetDownload('racer'), true);
  await assert.rejects(pendingHang, /Download reset for racer/);
  assert.equal((await hangHosted.getStatus('racer')).phase, 'idle');

  // Verify resetDownload during the retry backoff cancels the stale loop and allows a fresh retry to succeed.
  const backoffDir = await mkdtemp(path.join(tmpdir(), 'opengame-backoff-reset-'));
  t.after(() => rm(backoffDir, { recursive: true, force: true }));
  await mkdir(path.join(backoffDir, 'app/templates/games/racer'), { recursive: true });
  await writeFile(path.join(backoffDir, 'app/templates/game-downloads.json'), JSON.stringify({ schemaVersion: 1, games }));
  let backoffCalls = 0;
  let allowSuccess = false;
  const backoffHosted = new HostedGameTemplates(path.join(backoffDir, 'app/templates/game-downloads.json'), path.join(backoffDir, 'cache'), {
    stallTimeoutMs: 40,
    retryBackoffsMs: [200],
    fetcher: async () => {
      backoffCalls += 1;
      if (!allowSuccess) {
        return new Response(new ReadableStream<Uint8Array>({
          start() {
            /* Stall until stallTimeoutMs triggers retry backoff. */
          },
        }), { status: 200 });
      }
      return new Response(archive, { status: 200, headers: { 'content-length': String(archive.length) } });
    },
  });
  const staleAttempt = backoffHosted.directory('racer', path.join(backoffDir, 'app/templates/games/racer'));
  await new Promise(resolve => setTimeout(resolve, 90));
  assert.equal(backoffCalls, 1);
  assert.equal(await backoffHosted.resetDownload('racer'), true);
  assert.equal((await backoffHosted.getStatus('racer')).phase, 'idle');
  await assert.rejects(staleAttempt, /Download reset for racer/);
  assert.equal(backoffCalls, 1, 'stale retry loop must exit without starting a second attempt');

  allowSuccess = true;
  const freshDir = await backoffHosted.directory('racer', path.join(backoffDir, 'app/templates/games/racer'));
  assert.equal(backoffCalls, 2);
  assert.equal((await readFile(path.join(freshDir, 'index.html'), 'utf8')), '<h1>Racer</h1>');
  assert.equal((await backoffHosted.getStatus('racer')).cached, true);
});

test('a hosted source edit reconstructs the pinned ZIP and the main build exports public catalog data', async t => {
  const temp = await mkdtemp(path.join(tmpdir(), 'opengame-hosted-edit-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, 'games');
  const changes = path.join(temp, 'game-edits', 'demo');
  await mkdir(path.join(changes, 'files'), { recursive: true });
  await mkdir(path.join(root, 'demo'), { recursive: true });
  const meta = Buffer.from(JSON.stringify({ id: 'demo', title: 'Demo', status: 'published' }));
  const file = (name: string, body: string | Buffer) => ({ name, data: Buffer.from(body) });
  const base = zip([file('game.json', meta), file('index.html', 'old'), file('old.js', 'retired')], { deflate: true });
  const candidate = zip([file('game.json', meta), file('index.html', 'new')], { deflate: true });
  const lock = (buffer: Buffer) => ({ sha256: mediaDigest(buffer), bytes: buffer.length });
  await writeFile(path.join(changes, 'edits.json'), JSON.stringify({ base: lock(base), removed: ['old.js'] }));
  await writeFile(path.join(changes, 'files', 'index.html'), 'new');
  await writeFile(path.join(root, 'demo', 'game.json'), meta);
  const index = path.join(temp, 'game-downloads.json');
  await writeFile(index, JSON.stringify({ schemaVersion: 1, games: { demo: lock(candidate) } }));
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, gameBundleUrl(lock(base).sha256));
    return new Response(new Uint8Array(base));
  });
  const options = { publishHostedEdits: true, reconcileHostedCards: true };
  const emitted: Buffer[] = [];
  const games = await buildGameTemplateBundles(root, async (_, data) => { emitted.push(data); }, options);
  assert.deepEqual(emitted, [candidate]);
  const manifest = await gameDeliveryManifest(root, '1'.repeat(40), games);
  assert.deepEqual(manifest.games.map(row => [row.id, row.bundle]), [['demo', lock(candidate)]]);
  const staged: Buffer[] = [];
  await writeFile(index, JSON.stringify({ schemaVersion: 1, games: { demo: lock(base) } }));
  await buildGameTemplateBundles(root, async (_, bytes) => { staged.push(bytes); }, {
    reconcileHostedCards: true, includeUnchangedHostedBundles: true,
  });
  assert.deepEqual(staged, [base], 'Prism receives unchanged public bases in the build artifact');
  await writeFile(index, JSON.stringify({ schemaVersion: 1, games: { demo: lock(candidate) } }));
  await writeFile(path.join(changes, 'files', 'index.html'), 'unreviewed');
  await assert.rejects(buildGameTemplateBundles(root, undefined, options), /integrity/);
});

test('contributors can open a remote-cover game, save an edit twice and reconstruct it before publication', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-contribution-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const templates = path.join(root, 'templates');
  const cards = path.join(templates, 'games');
  const card = { id: 'demo', title: 'Demo', status: 'published', cover: '/covers/demo.png' };
  const metadata = JSON.stringify(card);
  const base = zip([{ name: 'game.json', data: Buffer.from(metadata) }, { name: 'index.html', data: Buffer.from('original') }]);
  const pin = { sha256: mediaDigest(base), bytes: base.length };
  const indexPath = path.join(templates, 'game-downloads.json');
  await mkdir(path.join(cards, 'demo'), { recursive: true });
  await writeFile(path.join(cards, 'demo', 'game.json'), metadata);
  await writeFile(indexPath, JSON.stringify({ schemaVersion: 1, games: { demo: pin } }));
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, gameBundleUrl(pin.sha256));
    return new Response(new Uint8Array(base));
  });
  const working = path.join(root, 'working');
  const page = path.join(working, 'demo', 'index.html');
  await edit('open', 'demo', working, templates);
  assert.equal(await readFile(page, 'utf8'), 'original');
  await writeFile(page, Buffer.alloc(1024 * 1024 + 1));
  await assert.rejects(edit('save', 'demo', working, templates), /1 MiB/);
  const updated = '<main>\r\n  Updated\r\n</main>\r\n';
  await writeFile(page, updated);
  await edit('save', 'demo', working, templates);
  const savedIndex = await readFile(indexPath, 'utf8');
  const delta = path.join(templates, 'game-edits', 'demo');
  assert.deepEqual(JSON.parse(await readFile(path.join(delta, 'edits.json'), 'utf8')), { base: pin, removed: [] });
  assert.deepEqual(await readdir(path.join(delta, 'files')), ['index.html']);
  await edit('save', 'demo', working, templates);
  assert.equal(await readFile(indexPath, 'utf8'), savedIndex);
  // Rebuild from Git's stored bytes, as the main publisher does on a clean checkout.
  await writeFile(path.join(root, '.gitattributes'), await readFile(new URL('../.gitattributes', import.meta.url)));
  const git = (...args: string[]) => execGit('git', ['-c', 'core.autocrlf=false', ...args], { cwd: root });
  await git('init', '--quiet');
  await git('add', '.gitattributes', 'templates');
  const checkedOut = path.join(root, 'checkout');
  await git('checkout-index', '--all', '--prefix=checkout/');
  const checkedOutTemplates = path.join(checkedOut, 'templates');
  await buildGameTemplateBundles(path.join(checkedOutTemplates, 'games'), undefined, { publishHostedEdits: true, reconcileHostedCards: true });
  await edit('open', 'demo', path.join(root, 'review'), checkedOutTemplates);
  assert.equal(await readFile(path.join(root, 'review', 'demo', 'index.html'), 'utf8'), updated);
});

test('template edit copies upgraded local covers and rejects dangling cover references on save and publication verification', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-upgraded-cover-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const templates = path.join(root, 'templates');
  const cards = path.join(templates, 'games');
  const oldCard = { id: 'demo', title: 'Demo', status: 'published', cover: 'cover.png' };
  const upgradedCard = { id: 'demo', title: 'Demo', status: 'published', cover: 'cover.webp' };
  const base = zip([
    { name: 'game.json', data: Buffer.from(JSON.stringify(oldCard)) },
    { name: 'cover.png', data: Buffer.from('legacy-png-cover') },
    { name: 'index.html', data: Buffer.from('<main>v1</main>') },
  ], { deflate: true });
  const pin = { sha256: mediaDigest(base), bytes: base.length };
  const indexPath = path.join(templates, 'game-downloads.json');
  await mkdir(path.join(cards, 'demo'), { recursive: true });
  await writeFile(path.join(cards, 'demo', 'game.json'), JSON.stringify(upgradedCard));
  await writeFile(path.join(cards, 'demo', 'cover.webp'), Buffer.from('upgraded-webp-cover'));
  await writeFile(indexPath, JSON.stringify({ schemaVersion: 1, games: { demo: pin } }));
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, gameBundleUrl(pin.sha256));
    return new Response(new Uint8Array(base));
  });

  const working = path.join(root, 'working');
  await edit('open', 'demo', working, templates);
  assert.equal(await readFile(path.join(working, 'demo', 'cover.webp'), 'utf8'), 'upgraded-webp-cover');

  await writeFile(path.join(working, 'demo', 'index.html'), '<main>v2</main>');
  await edit('save', 'demo', working, templates);
  await buildGameTemplateBundles(cards, undefined, { publishHostedEdits: true, reconcileHostedCards: true });

  // Deleting the referenced local cover must fail save instead of emitting a dangling cover reference.
  await rm(path.join(working, 'demo', 'cover.webp'));
  await assert.rejects(edit('save', 'demo', working, templates), /Missing cover file/);

  // Publication verification must also reject a hosted ZIP with a dangling local cover reference.
  const danglingZip = zip([
    { name: 'game.json', data: Buffer.from(JSON.stringify(upgradedCard)) },
    { name: 'index.html', data: Buffer.from('<main>broken</main>') },
  ], { deflate: true });
  const danglingPin = { sha256: mediaDigest(danglingZip), bytes: danglingZip.length };
  await writeFile(indexPath, JSON.stringify({ schemaVersion: 1, games: { demo: danglingPin } }));
  await rm(path.join(templates, 'game-edits'), { recursive: true, force: true });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, gameBundleUrl(danglingPin.sha256));
    return new Response(new Uint8Array(danglingZip));
  });
  await assert.rejects(
    buildGameTemplateBundles(cards, undefined, { reconcileHostedCards: true }),
    /Missing cover file/,
  );
});

test('hosted single-file HTML templates verify SHA-256, isolate shared hashes per id, and materialize playable directories', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'opengame-hosted-html-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const templates = path.join(root, 'templates');
  const games = path.join(templates, 'games');
  const cache = path.join(root, 'cache');
  const htmlBytes = Buffer.from('<!doctype html><title>Single File</title><canvas></canvas>');
  const hash = mediaDigest(htmlBytes);
  const htmlUrl = `${hostedHtmlOrigin}/files/${hash}`;
  assert.equal(isHostedHtmlBundleUrl(htmlUrl, hash), true);
  assert.equal(isHostedHtmlBundleUrl('https://evil.example/files/' + hash, hash), false);
  assert.equal(isHostedHtmlBundleUrl(`${hostedHtmlOrigin}/files/${'0'.repeat(64)}`, hash), false);

  for (const [id, title] of [['alpha-html', 'Alpha'], ['beta-html', 'Beta']] as const) {
    await mkdir(path.join(games, id), { recursive: true });
    await writeFile(path.join(games, id, 'game.json'), JSON.stringify({
      id, title, description: `${title} description`, genre: 'casual', style: 'minimal', setting: null,
      multiplayer: false, maxPlayers: 1, status: 'published', cover: `${hostedHtmlOrigin}/files/${'a'.repeat(64)}`,
      entry: 'index.html', controls: 'Tap to play.',
    }));
  }
  const indexPath = path.join(templates, 'game-downloads.json');
  await writeFile(indexPath, JSON.stringify({
    schemaVersion: 1,
    games: {
      'alpha-html': { sha256: hash, bytes: htmlBytes.length, format: 'html', url: htmlUrl },
      'beta-html': { sha256: hash, bytes: htmlBytes.length, format: 'html', url: htmlUrl },
    },
  }));

  const summary = await checkGameDownloadIndex(games, indexPath);
  assert.deepEqual(summary.hostedIds, ['alpha-html', 'beta-html']);

  const hosted = new HostedGameTemplates(indexPath, cache, {
    usePrismBundleIndex: false,
    fetcher: async (url: string | URL | Request) => {
      assert.equal(String(url), htmlUrl);
      return new Response(new Uint8Array(htmlBytes));
    },
  });

  const alphaDir = await hosted.directory('alpha-html', path.join(games, 'alpha-html'));
  const betaDir = await hosted.directory('beta-html', path.join(games, 'beta-html'));
  assert.notEqual(alphaDir, betaDir, 'games sharing a single-file HTML hash must keep isolated cache directories');
  assert.equal(await readFile(path.join(alphaDir, 'index.html'), 'utf8'), htmlBytes.toString('utf8'));
  assert.equal(JSON.parse(await readFile(path.join(alphaDir, 'game.json'), 'utf8')).id, 'alpha-html');
  assert.equal(JSON.parse(await readFile(path.join(betaDir, 'game.json'), 'utf8')).id, 'beta-html');
  assert.equal((await hosted.getStatus('alpha-html')).cached, true);
  assert.equal((await hosted.getStatus('beta-html')).cached, true);

  // Hosted single-file HTML templates also support the contributor open/save/rebuild edit flow.
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, htmlUrl);
    return new Response(new Uint8Array(htmlBytes));
  });
  const working = path.join(root, 'working');
  await edit('open', 'alpha-html', working, templates);
  assert.equal(await readFile(path.join(working, 'alpha-html', 'index.html'), 'utf8'), htmlBytes.toString('utf8'));
  await writeFile(path.join(working, 'alpha-html', 'index.html'), '<!doctype html><title>Edited Single File</title>');
  await edit('save', 'alpha-html', working, templates);
  const editedIndex = await readGameDownloadIndex(indexPath);
  assert.equal(editedIndex['alpha-html'].format, undefined, 'saving an edit promotes the pin to a standard ZIP bundle');
  const savedEdits = JSON.parse(await readFile(path.join(templates, 'game-edits', 'alpha-html', 'edits.json'), 'utf8'));
  assert.equal(savedEdits.base.format, 'html');
  assert.equal(savedEdits.base.url, htmlUrl);
  const built = await buildGameTemplateBundles(games, undefined, { publishHostedEdits: true, reconcileHostedCards: true });
  assert.equal(built['alpha-html'].sha256, editedIndex['alpha-html'].sha256);
});

test('all repository hosted HTML template entries carry verified public URLs, valid tags, and localized 11-locale metadata', async () => {
  const cjk = /[\u4e00-\u9fff]/;
  const hangul = /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/;
  const requiredI18n = ['zh-CN', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-br', 'it', 'tr'];
  const index = await readGameDownloadIndex('templates/game-downloads.json');
  const htmlEntries = Object.entries(index).filter(([, lock]) => lock.format === 'html');
  assert.ok(htmlEntries.length >= 8, `expected at least 8 hosted HTML templates, found ${htmlEntries.length}`);
  const seenHtmlHashes = new Set<string>();
  for (const [id, lock] of htmlEntries) {
    assert.ok(!seenHtmlHashes.has(lock.sha256), `${id}: duplicate hosted HTML bundle hash ${lock.sha256}`);
    seenHtmlHashes.add(lock.sha256);
  }

  for (const [id, lock] of htmlEntries) {
    assert.ok(isHostedHtmlBundleUrl(lock.url, lock.sha256), `${id}: invalid hosted HTML URL ${lock.url}`);
    const card = JSON.parse(await readFile(path.join('templates/games', id, 'game.json'), 'utf8'));
    assert.equal(card.id, id);
    assert.equal(card.status, 'published');
    assert.match(String(card.cover), /^https:\/\/r\.open-design\.ai\/files\/[a-f0-9]{64}$/, `${id}: invalid remote cover`);
    assert.ok(Array.isArray(card.tagIds) && card.tagIds.length > 0, `${id}: missing tagIds`);
    for (const tagId of card.tagIds) {
      assert.ok(isGameTagId(tagId), `${id}: unknown tagId ${tagId}`);
    }
    assert.deepEqual(card.tagIds, normalizeGameTags(card.tagIds), `${id}: tagIds must be normalized in table order`);
    for (const field of ['title', 'description', 'controls'] as const) {
      assert.ok(typeof card[field] === 'string' && card[field].trim(), `${id}: missing English ${field}`);
      assert.ok(!cjk.test(card[field]), `${id}: unexpected CJK in English ${field}`);
      assert.ok(!hangul.test(card[field]), `${id}: unexpected Hangul in English ${field}`);
      assert.ok(!card[field].includes('\ufffd'), `${id}: U+FFFD in English ${field}`);
    }
    const zh = card.i18n?.['zh-CN'];
    const latinSentenceRun = /[A-Za-z]{2,}(?:[\s,/-]+[A-Za-z0-9]{2,}){2,}/;
    const enFirstSentence = card.description.split(/[.!?]/)[0]?.trim();
    assert.ok(zh && cjk.test(zh.title) && zh.title !== card.title, `${id}: zh-CN.title must be localized in Chinese`);
    assert.ok(zh && cjk.test(zh.description) && zh.description !== card.description, `${id}: zh-CN.description must be localized in Chinese`);
    assert.ok(!latinSentenceRun.test(zh.description), `${id}: zh-CN.description still contains untranslated English prose: ${zh.description}`);
    assert.ok(!latinSentenceRun.test(zh.controls), `${id}: zh-CN.controls still contains untranslated English prose: ${zh.controls}`);
    if (enFirstSentence && enFirstSentence.length >= 10) {
      assert.ok(!zh.description.startsWith(enFirstSentence), `${id}: zh-CN.description starts with English sentence`);
    }
    for (const locale of requiredI18n) {
      const loc = card.i18n?.[locale];
      assert.ok(loc && typeof loc === 'object', `${id}: missing i18n.${locale}`);
      for (const field of ['title', 'description', 'controls'] as const) {
        assert.ok(typeof loc[field] === 'string' && loc[field].trim(), `${id}: missing i18n.${locale}.${field}`);
        assert.ok(!loc[field].includes('\ufffd'), `${id}: U+FFFD in i18n.${locale}.${field}`);
        if (locale !== 'zh-CN' && locale !== 'ja') {
          assert.ok(!cjk.test(loc[field]), `${id}: unexpected CJK in i18n.${locale}.${field}`);
        }
        if (locale !== 'ko') {
          assert.ok(!hangul.test(loc[field]), `${id}: unexpected Hangul in i18n.${locale}.${field}`);
        }
      }
    }
  }
});
