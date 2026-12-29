import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildProjectApiPath } from '../../studio/src/utils/projectRouting.ts';
import { RuntimeEnv } from '../../shared/runtime-env.ts';
import { PreviewBuildBusy, PreviewDocumentCache } from '../../src/studio/engine/preview-document-cache.ts';

const doc = (revision: string, html = 'body') => ({ revision, html, templateBase: '/preview/' });

it('shares in-flight work at capacity, releases failed builds, and skips changed revisions', async () => {
  const cache = new PreviewDocumentCache(4096, 1, 1);
  let finish!: (value: ReturnType<typeof doc>) => void;
  const build = () => new Promise<ReturnType<typeof doc>>(resolve => { finish = resolve; });
  const first = cache.get('a', 'v1', build);
  const next = cache.get('a', 'v1', () => assert.fail());
  assert.strictEqual(next, first);
  let ran = false;
  const queued = cache.get('b', 'v1', async () => { ran = true; return doc('v1'); });
  assert.strictEqual(cache.get('b', 'v1', () => assert.fail()), queued);
  assert.throws(() => cache.get('c', 'v1', build), PreviewBuildBusy);
  assert.equal(ran, false);
  finish(doc('v2'));
  assert.deepEqual(await next, doc('v2'));
  assert.deepEqual(await queued, doc('v1'));
  assert.equal(ran, true);
  await assert.rejects(cache.get('a', 'v1', async () => { throw Error('temporary failure'); }));
  assert.deepEqual(await cache.get('a', 'v1', async () => doc('v1')), doc('v1'));
  assert.deepEqual(await cache.get('a', 'v1', () => assert.fail()), doc('v1'));
});

it('evicts least recently used documents by bytes and does not retain oversized or missing documents', async () => {
  const cache = new PreviewDocumentCache(600);
  for (const key of ['a', 'b', 'a', 'c']) {
    await cache.get(key, key, async () => doc(key));
  }
  await cache.get('a', 'a', () => assert.fail());
  assert.deepEqual(await cache.get('b', 'b', async () => null), null);
  const large = doc('b', '大'.repeat(300));
  assert.deepEqual(await cache.get('b', 'b', async () => large), large);
  assert.deepEqual(await cache.get('b', 'b', async () => null), null);
});

it('defaults safely and warns without exposing the invalid build limit or other settings', () => {
  const warnings: string[] = [];
  const warn = (message: string) => warnings.push(message);
  const fallback = new RuntimeEnv({}).previewMaxBuilds(warn);
  assert.equal(fallback, 3);
  assert.equal(new RuntimeEnv(RuntimeEnv.childEnv({ previewMaxBuilds: 8 })).previewMaxBuilds(warn), 8);
  assert.deepEqual(warnings, []);
  for (const value of ['0', '-1', '1.5', 'bad-value', '9', '', ' ', '09']) {
    const env = new RuntimeEnv(RuntimeEnv.childEnv({ previewMaxBuilds: value, host: 'private-host' }));
    assert.equal(env.previewMaxBuilds(warn), fallback);
    assert.deepEqual(warnings.splice(0), [`Invalid APP_PREVIEW_MAX_BUILDS, expected an integer from 1 to 8. Using ${fallback}.`]);
  }
});

it('frees a queued slot only after the last waiter aborts', async () => {
  const env = new RuntimeEnv(RuntimeEnv.childEnv({ previewMaxBuilds: 1 }));
  const cache = new PreviewDocumentCache(4096, env.previewMaxBuilds(), 1);
  const gate = Promise.withResolvers<ReturnType<typeof doc>>();
  const active = cache.get('active', '1', () => gate.promise);
  const a = new AbortController();
  const b = new AbortController();
  const first = cache.get('queued', '1', () => assert.fail(), a.signal);
  const second = cache.get('queued', '1', () => assert.fail(), b.signal);
  a.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.throws(() => cache.get('next', '1', () => assert.fail()), PreviewBuildBusy);
  b.abort();
  const replacement = cache.get('queued', '1', async () => doc('1'));
  await assert.rejects(second, { name: 'AbortError' });
  gate.resolve(doc('1'));
  await active;
  assert.deepEqual(await replacement, doc('1'));
});

it('retains healthy documents across minutes, isolates revisions and immediately retries fallback', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const cache = new PreviewDocumentCache();
  await cache.get('a', '1', async () => doc('1'));
  t.mock.timers.tick(120_000);
  await cache.get('a', '1', () => assert.fail());
  const fallback = { ...doc('2'), fontFallback: true };
  assert.equal(await cache.get('a', '2', async () => fallback), fallback);
  assert.deepEqual(await cache.get('a', '2', async () => doc('2')), doc('2'));
  t.mock.timers.tick(480_000);
  assert.equal(await cache.get('a', '1', async () => null), null);
  await cache.get('a', '2', () => assert.fail());
});

it('counts every oversized document but limits warnings and omits identifiers', async t => {
  const { metricsRegistry } = await import('../../src/observability/metrics.ts');
  const cache = new PreviewDocumentCache(300);
  const write = t.mock.method(process.stderr, 'write', () => true);
  metricsRegistry.resetMetrics();
  for (let i = 0; i < 2; i++) await cache.get('private-key', 'a', async () => doc('a', '大'.repeat(100)));
  await cache.get('other', 'a', async () => ({ ...doc('a'), fontFallback: true }));
  assert.equal(write.mock.callCount(), 1);
  const line = String(write.mock.calls[0].arguments[0]);
  assert.equal(JSON.parse(line).level, 'warn');
  assert.doesNotMatch(line, /private-key/);
  const metrics = await metricsRegistry.metrics();
  assert.match(metrics, /opengame_preview_cache_oversize_total 2\n/);
  assert.match(metrics, /opengame_preview_font_fallback_total 1\n/);
  assert.match(metrics, /opengame_preview_document_bytes_sum 604\n/);
  assert.match(metrics, /opengame_preview_build_duration_seconds_count 3\n/);
});

it('keeps a queued build for a remaining subscriber', async () => {
  const cache = new PreviewDocumentCache(4096, 2);
  const gate = Promise.withResolvers<ReturnType<typeof doc>>();
  const jobs = ['a', 'b'].map(key => cache.get(key, '1', () => gate.promise));
  const controller = new AbortController();
  let calls = 0;
  const cancelled = cache.get('c', '1', async () => { calls++; return doc('1'); }, controller.signal);
  const remaining = cache.get('c', '1', () => assert.fail());
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(calls, 0);
  gate.resolve(doc('1'));
  await Promise.all(jobs);
  assert.deepEqual(await remaining, doc('1'));
  assert.equal(calls, 1);
});

it('extracts cached scenes at full capacity without recording compilation metrics', async () => {
  const { previewBuildDuration, previewDocumentBytes } = await import('../../src/observability/metrics.ts');
  const cache = new PreviewDocumentCache(4096, 1, 0);
  const gate = Promise.withResolvers<ReturnType<typeof doc>>();
  const active = cache.get('busy', '1', () => gate.promise);
  const before = await Promise.all([previewBuildDuration.get(), previewDocumentBytes.get()]);
  const master = doc('1');
  const scene = cache.getScene('film', master, 'a.html', () => 'scene');
  assert.deepEqual(scene, doc('1', 'scene'));
  assert.equal(cache.getScene('film', master, 'a.html', () => assert.fail()), scene);
  assert.equal(cache.getScene('film', doc('2'), 'a.html', () => null), null);
  assert.deepEqual(await Promise.all([previewBuildDuration.get(), previewDocumentBytes.get()]), before);
  gate.resolve(doc('1'));
  await active;
});

it('returns 499 immediately for disconnected initiators and joiners while their shared build finishes', async () => {
  const { createStudioPreviewRoutes } = await import('../../src/studio/routes/preview.ts');
  const { InMemoryVirtualProject } = await import('../../src/studio/virtual-project-store.ts');
  const { setImmediate: tick } = await import('node:timers/promises');
  for (const status of [200, 404, 500]) {
    const source = new InMemoryVirtualProject({
      projectId: 'probe', projectName: 'Probe', revision: 'a'.repeat(64), files: [],
      textContents: status === 404 ? {} : { 'index.html': '<html><body>ready</body></html>' },
    });
    const gate = Promise.withResolvers<void>();
    let builds = 0;
    const app = createStudioPreviewRoutes({
      workspace: { getProject: async () => source },
      files: { loadVirtualProject: async () => {
        builds++;
        await gate.promise;
        if (status === 500) throw new Error('fixture');
        return source;
      } },
      resolveAuth: () => ({ workspaceId: 'w', authMethod: 'session_cookie', role: 'owner', scopes: ['projects:read'] }),
      skipDeterministicFonts: true,
    } as unknown as Parameters<typeof createStudioPreviewRoutes>[0]);
    const path = buildProjectApiPath('probe', '/preview');
    const first = new AbortController();
    const later = new AbortController();
    const disconnected: number[] = [];
    const request = async (signal: AbortSignal) => disconnected.push((await app.request(path, { signal })).status);
    const initiator = request(first.signal);
    await tick();
    assert.equal(builds, 1);
    const joiner = request(later.signal);
    const peer = app.request(path);
    await tick();
    first.abort();
    await tick();
    assert.deepEqual(disconnected, [499]);
    later.abort();
    await tick();
    assert.deepEqual(disconnected, [499, 499]);
    gate.resolve();
    await Promise.all([initiator, joiner]);
    assert.equal((await peer).status, status);
    assert.equal(builds, 1);
  }
});
