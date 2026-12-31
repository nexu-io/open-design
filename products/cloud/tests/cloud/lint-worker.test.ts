import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Worker } from 'node:worker_threads';
import { isTextProjectPath } from '../../shared/project-validation.ts';
import { projectLintDuration } from '../../src/observability/metrics.ts';
import { assembleBuiltinTemplate, projectDefinitions } from '../../src/services/builtin-template-source.ts';
import { lintProjectInMemory } from '../../src/studio/engine/lint-project.ts';
import { createLintRunner, runProjectLint } from '../../src/studio/engine/lint-runner.ts';
import { InMemoryVirtualProject } from '../../src/studio/virtual-project-store.ts';

function project(id: string) {
  const textContents = new Map([
    ['index.html', `<html><img src="${id}.png"><script src="code"></script><script src="code"></script></html>`],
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
