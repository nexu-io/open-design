import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, get as httpGet } from 'node:http';
import { buffer } from 'node:stream/consumers';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { gameLocaleFiles, gameLocaleHttp, readGameLocale } from '../../gateway/game-locales.ts';
import { buildGameLocales, releaseLocaleFiles } from '../../packages/game/src/locales/plugin.ts';
import { createGameExternalRoutes } from '../../src/routes/games/external.ts';

function asset(text: string) {
  const sha256 = createHash('sha256').update(text).digest('hex');
  return { file: sha256 + '.json', sha256, bytes: Buffer.byteLength(text) };
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'game-locales-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'packages/game/locale-assets');
  await mkdir(directory, { recursive: true });
  const body = JSON.stringify({ Play: 'Jouer' });
  const entry = asset(body);
  const path = join(directory, entry.file);
  await writeFile(path, body);
  await writeFile(join(directory, 'manifest.json'), JSON.stringify({ assets: [entry] }));
  return { root, directory, body, file: entry.file, path };
}

test('cloud and standalone serve the same anonymous immutable locale bytes', async t => {
  const { root, body, file } = await fixture(t);
  const router = createGameExternalRoutes(root);
  const server = createServer((req, res) => void gameLocaleHttp(res, req.url!.slice(1), root));
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  for (const get of [
    (name: string) => router.request('/locales/' + name),
    async (name: string) => {
      const request = httpGet({ host: '127.0.0.1', port: address.port, path: '/' + name });
      const [res] = await once(request, 'response');
      return new Response(new Uint8Array(await buffer(res)), { status: res.statusCode, headers: res.headers });
    },
  ]) {
    const response = await get(file);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match(response.headers.get('content-type')!, /^application\/json/);
    assert.equal(await response.text(), body);
    const missing = await get('manifest.json');
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('cache-control'), 'no-store');
  }
  assert.equal((await router.request('/locales/' + file, { method: 'POST' })).status, 404);
  assert.equal((await router.request('/locales/..%2F' + file)).status, 404);
});

test('distribution and locale reads exclude stale files and reject invalid or missing assets', async t => {
  const { root, directory, path, file, body } = await fixture(t);
  const stale = asset('{}');
  await writeFile(join(directory, stale.file), '{}');
  assert.deepEqual(await gameLocaleFiles(root), ['manifest.json', file].map(name => 'packages/game/locale-assets/' + name));
  for (const name of [stale.file, '../' + file, '..\\' + file, 'manifest.json', file + '.bak']) {
    assert.equal(await readGameLocale(name, root), null);
  }
  await writeFile(path, body.replace('Jouer', 'other'));
  assert.equal(await readGameLocale(file, root), null);
  await rm(path);
  assert.equal(await readGameLocale(file, root), null);
  await writeFile(join(root, file), body);
  await symlink(join(root, file), path);
  assert.equal(await readGameLocale(file, root), null);
  await writeFile(join(directory, 'manifest.json'), 'invalid');
  await assert.rejects(gameLocaleFiles(root));
  assert.equal(await readGameLocale(file, root), null);
});

test('the compiler requires valid bytes for missing digests from every pin', async t => {
  const { directory, body, file } = await fixture(t);
  const current = new Map([[file, body]]);
  await rm(join(directory, file));
  const archived = asset('{}');
  const path = join(directory, archived.file);
  const first = { version: 'a'.repeat(64), source: '1'.repeat(40), digests: [asset(body).sha256] };
  const second = { version: 'b'.repeat(64), source: '2'.repeat(40), digests: [...first.digests, archived.sha256] };
  const manifest = (sources: unknown[]) => writeFile(join(directory, 'manifest.json'), JSON.stringify({ sources }));
  const release = () => releaseLocaleFiles(current, directory);
  await manifest([first, second]);
  assert.throws(release, { code: 'ENOENT' });
  await writeFile(path, '[]');
  assert.throws(release, /Invalid archived locale/);
  await writeFile(path, '{}');
  const files = release();
  assert.equal(files.size, 2);
  assert.equal(files.get(file), body);
  assert.deepEqual(files.get(archived.file), Buffer.from('{}'));
  await manifest([first, { ...second, digests: [] }]);
  assert.throws(release, /Invalid Game locale source/);
  await manifest([first, { ...second, digests: ['../invalid'] }]);
  assert.throws(release, /Invalid pinned locale digest/);
});

test('the release serves every active and rollback package digest alongside the current catalog', async t => {
  const root = await mkdtemp(join(tmpdir(), 'game-pins-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'packages/game/locale-assets');
  buildGameLocales(directory);
  const archive = join(import.meta.dirname, '../../packages/game/locale-archive');
  const { sources } = JSON.parse(await readFile(join(archive, 'manifest.json'), 'utf8'));
  // Fingerprints of the independent source builds, including lazy and community packs.
  assert.deepEqual(sources.map((pin: { version: string; source: string; digests: string[] }) => ({
    version: pin.version, source: pin.source, fingerprint: createHash('sha256').update(pin.digests.join('\n')).digest('hex'),
  })), [
    {
      version: 'e5d60fae9a3239864f42d9c664278d3d16df4cd5dcb2783a51eb856862493317',
      source: '41f1507016be83bac4d8ef8e336fc77a43e934f9',
      fingerprint: '3eb5ef92af6026cedcd98c786c5214ef7af56fd30a3e87d7d126ccb475ca9853',
    },
    {
      version: 'fcb1437fc01255d8a456cf82a862932e6ad7e29302dab065eca8af81b47b39a8',
      source: '1ad67ef3a217678f57beb6a795aa33c48212cd1d',
      fingerprint: '2d05f7eeaa271886d8225acff26b76d402f57e73b975920fe5f856766c6b9ca1',
    },
    {
      version: '055220de841527cc4c71373382d3614665cdd5926f7cdfaeb7a8e0ff4ada2f7d',
      source: '951eac53713952f706deb477875e30549df3c2ae',
      fingerprint: 'dd119b85b4dc3796c6d51658ffcb0b69972b1223a193c4e789756356d18c5705',
    },
    {
      version: '4b84827f1ec347e2f82610a2c977eddbeccd3e2de6a147ec92ab4a53f95bc934',
      source: '715e6b264c0cf1cbd20a185672118777d19fb7ba',
      fingerprint: 'f76e3b31a0ba37f67eb896c6254581245c016cdf27f85a71c761fb716b504709',
    },
  ]);
  const { versions, assets } = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  const router = createGameExternalRoutes(root);
  const get = (digest: string) => router.request('/locales/' + digest + '.json');
  const released = new Map<string, boolean | undefined>(
    assets.map((entry: { sha256: string; rollbackOnly?: boolean }) => [entry.sha256, entry.rollbackOnly]),
  );
  assert.equal(released.size, assets.length);
  for (const pin of sources) {
    for (const digest of pin.digests) assert.ok(released.has(digest), digest);
  }
  for (const digest of released.keys()) {
    const response = await get(digest);
    assert.equal(response.status, 200, digest);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(createHash('sha256').update(new Uint8Array(await response.arrayBuffer())).digest('hex'), digest);
  }

  const old = '547ec6bfa9e3e0d4a79bbc258dfb66a85fad524d99aa90950a6944c0fecaaba0';
  const previous = 'bd59c7e741238f1c6e3dd44dbc4ba61345ca2621c6b4b5dadd4734f7084e1667';
  const active = '471de9729d395cb4a541f2d42ec4fdfc21dc45c5727faed5985e2943700790d2';
  assert.ok(released.has(versions['zh-CN']));
  assert.equal(released.get(versions['zh-CN']), undefined);
  for (const digest of [old, previous, active]) {
    assert.notEqual(versions['zh-CN'], digest);
    assert.equal(released.get(digest), true);
    const bytes = await readFile(join(archive, digest + '.json'));
    assert.deepEqual(Buffer.from(await (await get(digest)).arrayBuffer()), bytes);
  }
  const { packs } = await (await get(active)).json();
  assert.ok(packs.some((pack: { name: string }) => pack.name === 'game'));
  for (const pack of packs) assert.ok(sources.at(-1).digests.includes(pack.version), pack.name);
  const bytes = await readFile(join(directory, old + '.json'));
  bytes[0] ^= 1;
  await writeFile(join(directory, old + '.json'), bytes);
  for (const digest of [old, '0'.repeat(64)]) {
    const response = await get(digest);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});
