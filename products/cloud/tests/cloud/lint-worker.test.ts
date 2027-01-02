import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { MessageChannel, Worker } from 'node:worker_threads';
import { isTextProjectPath } from '../../shared/project-validation.ts';
import { projectLintDuration } from '../../src/observability/metrics.ts';
import { ArchiveBudget } from '../../src/services/archive-budget.ts';
import { assembleBuiltinTemplate, projectDefinitions } from '../../src/services/builtin-template-source.ts';
import { lintProjectInMemory } from '../../src/studio/engine/lint-project.ts';
import { createLintRunner, runProjectLint } from '../../src/studio/engine/lint-runner.ts';
import { createLintReader } from '../../src/studio/engine/lint-worker.ts';
import { InMemoryVirtualProject } from '../../src/studio/virtual-project-store.ts';

function project(id: string, html = `<html><img src="${id}.png"><script src="code"></script><script src="code"></script></html>`) {
  const textContents = new Map([
    ['index.html', html],
    ['code', 'Date.now()'], ['unused.txt', 'unused'],
  ]);
  const files = [...textContents].map(([path, text]) => ({
    path, isText: true, sha256: '', sizeBytes: text.length, updatedAt: new Date(), mimeType: '', blobScope: 'workspace' as const,
  }));
  return new InMemoryVirtualProject({ files, textContents, projectId: id, projectName: '', revision: '' });
}

// Rule timings vary between two direct calls too. Compare every deterministic field.
function summary(value: Awaited<ReturnType<typeof lintProjectInMemory>>) {
  return {
    ...value,
    results: value.results.map(({ result: { timings, ...result }, ...file }) => ({ ...file, result })),
  };
}

it('matches the direct summary for every packaged Studio project', async t => {
  for (const definition of projectDefinitions) {
    const template = await assembleBuiltinTemplate(definition);
    const files = template.files.filter(f => f.isProjectFile).map(f => ({
      ...f, isText: isTextProjectPath(f.path), blobScope: 'catalog' as const, updatedAt: new Date(0),
    }));
    const textContents = new Map(files.filter(f => f.isText).map(f => [f.path, f.bytes!.toString('utf8')]));
    const snapshot = new InMemoryVirtualProject({
      projectId: definition.id, projectName: '', revision: '', files, textContents,
    });
    const result = await runProjectLint(async () => snapshot);
    assert.deepEqual(summary(result), summary(await lintProjectInMemory(snapshot)), definition.id);
    if (definition.id === 'openmotion-welcome') {
      assert.deepEqual(result.skippedLibraryFiles.sort(), ['assets/gsap.min.js', 'assets/three.min.js']);
    }
  }
  t.diagnostic(`${projectDefinitions.length} templates`);
});

it('lints a large inline array with many simultaneously live syntax nodes', async () => {
  const html = '<html><body><div data-composition-id="main" data-width="1920" data-height="1080" data-duration="5" data-no-timeline></div>'
    + '<script>const points = [' + '{x:1,y:2},'.repeat(120_000) + '];</script></body></html>';
  const result = await runProjectLint(async () => project('points', html));
  assert.equal(result.results.length, 1);
  assert.equal(result.blocksRender, false);
  assert.equal(result.errorCount, 0);
});

it('returns null for files without media metadata and preserves zero duration and codec', () => {
  const { port1, port2 } = new MessageChannel();
  try {
    const reader = createLintReader({
      files: [{ path: 'index.html' }, { path: 'silent.mp4', durationSec: 0 }, { path: 'clip.mp4', codec: 'hevc' }],
      port: port1, ready: new Int32Array(new SharedArrayBuffer(4)),
    });
    assert.equal(reader.getBlobMetadata('index.html'), null);
    assert.equal(reader.getBlobMetadata('missing.mp4'), null);
    assert.equal(reader.getBlobMetadata('silent.mp4')?.durationSec, 0);
    assert.equal(reader.getBlobMetadata('clip.mp4')?.codec, 'hevc');
  } finally {
    port1.close();
    port2.close();
  }
});

it('lets export run past 30 seconds while interactive waiters still time out', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = createLintRunner();
  const snapshot = project('export');
  const started = Promise.withResolvers<void>();
  t.mock.method(snapshot, 'readText', () => { started.resolve(); return '<html></html>'; });
  const exporting = new ArchiveBudget(1).run(1, undefined, signal => run.archive(snapshot, signal));
  await started.promise;
  const waiting = run(async () => assert.fail('waiter should expire'));
  t.mock.timers.tick(30_001);
  await Promise.all([exporting, assert.rejects(waiting, { outcome: 'timeout' })]);
});

it('stops export execution at the original archive deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = createLintRunner();
  const snapshot = project('export');
  const started = Promise.withResolvers<void>();
  t.mock.method(snapshot, 'readText', () => { started.resolve(); return '<html></html>'; });
  const exporting = new ArchiveBudget(1).run(1, undefined, signal => {
    t.mock.timers.tick(590_000);
    return run.archive(snapshot, signal);
  });
  await started.promise;
  t.mock.timers.tick(10_001);
  await assert.rejects(exporting, /Archive processing timed out/);
});

it('cancels a stalled blob read when worker execution times out', async t => {
  const started = Promise.withResolvers<AbortSignal>();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = createLintRunner();
  const pending = run(async () => ({
    listFiles: () => project('slow').listFiles(),
    readText(_path, signal) {
      started.resolve(signal);
      return new Promise<never>(() => {});
    },
  }));
  const signal = await started.promise;
  t.mock.timers.tick(30_001);
  await assert.rejects(pending, { outcome: 'timeout' });
  assert.ok(signal.aborted);
});

it('bounds admission before loading, isolates projects and pulls each referenced file once', async t => {
  const gate = Promise.withResolvers<void>();
  const first = project('a');
  const reads = t.mock.method(first, 'readText');
  const active = runProjectLint(async () => { await gate.promise; return first; });
  const queued = ['b', 'c', 'd', 'e'].map(id => runProjectLint(async () => project(id)));
  await assert.rejects(runProjectLint(async () => assert.fail('overloaded request loaded')), { outcome: 'full' });
  gate.resolve();
  const results = await Promise.all([active, ...queued]);
  assert.deepEqual(reads.mock.calls.map(call => call.arguments[0]), ['index.html', 'code']);
  for (const [index, result] of results.entries()) {
    assert.deepEqual(summary(result), summary(await lintProjectInMemory(project('abcde'[index]))));
  }
});

for (const [outcome, script] of [
  ['timeout', 'setInterval(() => {}, 1000)'],
  ['crash', 'process.exit(1)'],
  ['memory', 'const a = []; for (;;) a.push(new Array(100000).fill(1))'],
] as const) {
  it(`reports worker ${outcome} without returning findings`, async () => {
    const run = createLintRunner(() => new Worker(new URL('data:text/javascript,' + encodeURIComponent(script)), {
      execArgv: [], env: {}, resourceLimits: { maxOldGenerationSizeMb: 24 },
    }), outcome === 'timeout' ? 50 : 10000);
    await assert.rejects(run(async () => project('private')), { outcome, status: 503 });
    const metric = await projectLintDuration.get();
    assert.ok(metric.values.some(v => v.labels.outcome === outcome && v.labels.bytes === 'le256k' && v.labels.scenes === 'le1'));
    assert.ok(!JSON.stringify(metric).includes('private'));
  });
}

it('releases a stalled snapshot on timeout or disconnect even if the loader ignores cancellation', async () => {
  const run = createLintRunner(undefined, 100);
  for (const outcome of ['timeout', 'aborted']) {
    const started = Promise.withResolvers<AbortSignal>();
    const controller = new AbortController();
    const pending = run(signal => {
      started.resolve(signal);
      return new Promise<never>(() => {});
    }, undefined, controller.signal);
    const signal = await started.promise;
    if (outcome === 'aborted') controller.abort();
    await assert.rejects(pending, { outcome });
    assert.ok(signal.aborted);
    await assert.rejects(run(async () => { throw new Error('next loader started'); }), /next loader started/);
  }
});

it('keeps the worker heap limit when NODE_OPTIONS sets a larger process heap', async () => {
  const script = `
    import { once } from 'node:events';
    import { getHeapStatistics } from 'node:v8';
    import { startLintWorker } from ${JSON.stringify(new URL('../../src/studio/engine/lint-runner.ts', import.meta.url).href)};
    const before = getHeapStatistics().heap_size_limit;
    const worker = startLintWorker();
    await once(worker, 'online');
    const { heap_size_limit } = await worker.getHeapStatistics();
    await worker.terminate();
    console.log(JSON.stringify({ before, after: getHeapStatistics().heap_size_limit, worker: heap_size_limit }));
    process.exit();
  `;
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-strip-types', '--input-type=module', '--eval', script], {
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=3072' },
  });
  const limits = JSON.parse(stdout.trim().split('\n').at(-1)!);
  assert.equal(limits.worker, 536 * 1024 ** 2);
  assert.ok(limits.before >= 3072 * 1024 ** 2);
  assert.equal(limits.after, limits.before);
});
