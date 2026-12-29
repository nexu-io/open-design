import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { zip } from '../../scripts/zip.mjs';
import { getPrismGameRelease, withPinnedPrismGame } from '../../shared/prism-game-templates.ts';
import { prismCatalogUrl } from '../../shared/prism-publication.ts';
import { mediaDigest } from '../../shared/repository-media.ts';

const origin = 'https://files.example.test';
const resourceId = 'b298833a-6acd-4353-8244-1b9353648f67';
const channel = new URL('.', prismCatalogUrl('dev', resourceId));

function publication(version: number, id: string) {
  const publicationId = `00000000-0000-4000-8000-${String(version).padStart(12, '0')}`;
  const identity = { resourceId, environment: 'dev', channel: 'default', publicationId };
  const bytes = zip([
    { name: 'game.json', data: Buffer.from(JSON.stringify({ id })) },
    { name: 'index.html', data: Buffer.from(`version ${version}`) },
  ]);
  const source = `${origin}/files/${mediaDigest(bytes)}`;
  const mainUrl = new URL(`versions/1.0.${version}/main.json`, channel).href;
  const games = [{ id, name: id, controls: 'Click', summary: 'Play', source }];
  return { publicationId, bytes, source, manifest: { ...identity, mainUrl }, body: { ...identity, defaultLocale: 'en', content: { en: { pageId: 'templates.game', games } } } };
}

async function prism(t: TestContext, nextId: string) {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-pinned-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const previousOrigin = process.env.APP_PRISM_INTERNAL_ORIGIN;
  process.env.APP_PRISM_INTERNAL_ORIGIN = origin;
  t.after(() => {
    if (previousOrigin === undefined) delete process.env.APP_PRISM_INTERNAL_ORIGIN;
    else process.env.APP_PRISM_INTERNAL_ORIGIN = previousOrigin;
  });
  const old = publication(1, 'demo');
  const next = publication(2, nextId);
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const cms = { current: old, manifestReads: 0 };
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === new URL('manifest.json', channel).href) {
      cms.manifestReads++;
      return Response.json(cms.current.manifest);
    }
    if (url === cms.current.manifest.mainUrl) return Response.json(cms.current.body);
    assert.equal(url, cms.current.source);
    if (cms.current === next) {
      entered.resolve();
      await resume.promise;
    }
    return new Response(new Uint8Array(cms.current.bytes));
  });
  const pinned = (id: string, pin: string, copy = false) =>
    withPinnedPrismGame('dev', root, id, pin, dir => readFile(path.join(dir, 'index.html'), 'utf8'), copy);
  assert.equal((await getPrismGameRelease('dev', root)).publicationId, old.publicationId);
  cms.current = next;
  return { root, cms, old, next, entered, resume, pinned };
}

test('a pinned copy completes while stale-while-revalidate is waiting for the next archive', async t => {
  const { root, cms, old, next, entered, resume, pinned } = await prism(t, 'demo');
  const later = Date.now() + 6 * 60_000;
  const clock = t.mock.method(Date, 'now', () => later);
  assert.equal((await getPrismGameRelease('dev', root)).publicationId, old.publicationId);
  clock.mock.restore();
  await entered.promise;
  const nextCopy = pinned('demo', next.publicationId, true);
  // Break a regressed dependency on the network lock and make that ordering fail the assertion.
  const watchdog = setTimeout(() => resume.resolve(), 5000);
  let stalled = true;
  void resume.promise.then(() => { stalled = false; });
  try {
    assert.equal(await pinned('demo', old.publicationId, true), 'version 1');
    assert.equal(stalled, true, 'copy waited for the next archive');
  } finally {
    clearTimeout(watchdog);
    resume.resolve();
    assert.equal(await nextCopy, 'version 2');
  }
  assert.equal(cms.manifestReads, 2);
});

test('a lagging replica coalesces pin misses and recovers the current game through the manifest', async t => {
  const { cms, old, next, entered, resume, pinned } = await prism(t, 'new-game');
  const requested = [pinned('new-game', next.publicationId, true), pinned('new-game', next.publicationId)];
  await entered.promise;
  resume.resolve();
  assert.deepEqual(await Promise.all(requested), ['version 2', 'version 2']);
  assert.equal(await pinned('demo', old.publicationId, true), undefined);
  for (const missing of [3, 4, 5]) {
    assert.equal(await pinned('new-game', publication(missing, 'new-game').publicationId), undefined);
  }
  assert.equal(cms.manifestReads, 2);
});

test('a fresh replica never substitutes the current publication for a historical pin', async t => {
  const { old, next, resume } = await prism(t, 'demo');
  const coldRoot = await mkdtemp(path.join(tmpdir(), 'prism-cold-replica-'));
  t.after(() => rm(coldRoot, { recursive: true, force: true }));
  resume.resolve();
  const read = (dir: string) => readFile(path.join(dir, 'index.html'), 'utf8');
  assert.equal(await withPinnedPrismGame('dev', coldRoot, 'demo', old.publicationId, read, true), undefined);
  assert.equal(await withPinnedPrismGame('dev', coldRoot, 'demo', next.publicationId, read, true), 'version 2');
});
