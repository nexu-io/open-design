import assert from 'node:assert/strict';
import { it } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import { isTextProjectPath } from '../../shared/project-validation.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { createMcpDomainPorts } from '../../src/entrypoints/api.ts';
import { preparePilotMotionOperation } from '../../src/mcp/pilot-motion-kernel.ts';
import { formatErrorResult } from '../../src/mcp/tool-errors.ts';
import { getBuiltinTemplateSource } from '../../src/services/builtin-template-source.ts';
import { lintProjectInMemory } from '../../src/studio/engine/lint-project.ts';
import { InMemoryVirtualProject } from '../../src/studio/virtual-project-store.ts';
import type { createStudioTestEnv } from './studio-diskless.test.ts';

export function registerSharedLintCases(createEnv: typeof createStudioTestEnv) {
  async function setup() {
    const env = createEnv();
    const { files, workspace, auth, studioApp } = env;
    const { projectId } = await workspace.createProject(auth);
    const ports = createMcpDomainPorts({ files, workspace } as unknown as Parameters<typeof createMcpDomainPorts>[0]);
    const verify = (compositionPath?: string, signal?: AbortSignal) => preparePilotMotionOperation('opendesign_verify', {
      studio: 'motion', projectId, verifier: 'lint', params: compositionPath ? { compositionPath } : {},
    }).execute(auth, ports, undefined, { signal });
    const web = (signal?: AbortSignal) => studioApp.request('/api/projects/' + projectId + '/lint', { signal });
    const edit = (name: string) => files.commitChanges(auth, {
      projectId, ops: [{ op: 'upsert_text', path: 'index.html', content: `<html><img src="${name}.png"></html>` }],
    });
    await edit('first');
    return { ...env, projectId, verify, web, edit };
  }

  it('reads only lint inputs, one blob at a time, including scripts with unusual extensions', async t => {
    const { files, auth, projectId, verify } = await setup();
    await files.commitChanges(auth, { projectId, ops: [
      { op: 'upsert_text', path: 'index.html', content: '<html><script src="code.txt"></script></html>' },
      { op: 'upsert_text', path: 'code.txt', content: 'Date.now()' },
      ...Array.from({ length: 20 }, (_, i) => ({
        op: 'upsert_text' as const, path: 'unused' + i + '.js', content: 'const unused = ' + i,
      })),
    ] });
    const direct = await lintProjectInMemory(await files.loadVirtualProject(auth, projectId));
    const read = files.readTextBlob.bind(files);
    let active = 0;
    let peak = 0;
    const reads = t.mock.method(files, 'readTextBlob', async (...args: Parameters<typeof read>) => {
      peak = Math.max(peak, ++active);
      try { return await read(...args); } finally { active--; }
    });
    assert.deepEqual((await verify()).diagnostics, direct.diagnostics);
    assert.equal(peak, 1);
    assert.equal(reads.mock.callCount(), 2);
  });

  it('leaves no sibling blob reads running after a lint input fails', async t => {
    const { files, auth, projectId, verify } = await setup();
    await files.commitChanges(auth, { projectId, ops: [
      { op: 'upsert_text', path: 'index.html', content: '<html><script src="script.js"></script></html>' },
      { op: 'upsert_text', path: 'script.js', content: 'Date.now()' },
    ] });
    const gate = Promise.withResolvers<string>();
    const reads = t.mock.method(files, 'readTextBlob', () => gate.promise);
    reads.mock.mockImplementationOnce(async () => { throw new CloudError('STORAGE_ERROR', 'failed read'); });
    try {
      await assert.rejects(verify(), { code: 'STORAGE_ERROR' });
      assert.equal(reads.mock.callCount(), 1);
    } finally {
      gate.resolve('');
      reads.mock.restore();
    }
    assert.ok(Array.isArray((await verify()).diagnostics));
  });

  for (const stage of ['file index', 'cached Motion validation']) {
    for (const outcome of ['aborted', 'timeout']) {
      it(`reports ${outcome} during a stalled ${stage}`, async t => {
        const { files, workspace, auth, projectId, verify, web } = await setup();
        const started = Promise.withResolvers<void>();
        const stall = () => {
          started.resolve();
          return new Promise<never>(() => {});
        };
        if (stage === 'file index') {
          t.mock.method(files, 'listFiles', stall);
        } else {
          assert.equal((await web()).status, 200);
          const current = await workspace.getProject(auth, projectId);
          t.mock.method(workspace, 'getProject', stall).mock.mockImplementationOnce(async () => current);
        }
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const controller = new AbortController();
        const pending = verify(undefined, controller.signal);
        await started.promise;
        if (outcome === 'aborted') controller.abort();
        else t.mock.timers.tick(90_001);
        await assert.rejects(Promise.race([pending, turn()]), { outcome });
      });
    }
  }

  it('shares web and simultaneous Motion checks, validates every caller and misses after edits', async t => {
    const { files, workspace, projectId, auth, verify, web, edit } = await setup();
    const direct = await lintProjectInMemory(await files.loadVirtualProject(auth, projectId));
    const loads = t.mock.method(files, 'loadVirtualProject');
    const [first, second, response] = await Promise.all([verify(), verify(), web()]);
    assert.deepEqual(first, second);
    assert.deepEqual(first.diagnostics, direct.diagnostics);
    assert.deepEqual((await response.json()).findings, JSON.parse(JSON.stringify(direct.findings)));
    assert.deepEqual(await verify(), first);
    assert.equal(loads.mock.callCount(), 1);
    await verify('index.html');
    await verify('index.html');
    assert.equal(loads.mock.callCount(), 2);

    const current = await workspace.getProject(auth, projectId);
    const access = t.mock.method(workspace, 'getProject');
    access.mock.mockImplementationOnce(async () => ({ ...current, currentVersionId: 'changed' }));
    await assert.rejects(verify(), { code: 'VERSION_CONFLICT' });
    access.mock.mockImplementationOnce(async () => { throw new Error('denied'); });
    await assert.rejects(verify(), /denied/);
    assert.equal(loads.mock.callCount(), 2);

    await edit('second');
    const changed = await (await web()).json();
    assert.match(JSON.stringify(changed.findings), /second.png/);
    const motion = await verify();
    assert.equal(JSON.stringify(motion.diagnostics), JSON.stringify(changed.diagnostics));
    assert.equal(loads.mock.callCount(), 3);
    assert.deepEqual(motion.diagnostics, (await lintProjectInMemory(await files.loadVirtualProject(auth, projectId))).diagnostics);
  });

  it('checks complete metadata, rejects races and never caches a failed verification', async t => {
    const { files, workspace, auth, projectId, verify, web } = await setup();
    const original = await files.loadVirtualProject(auth, projectId);
    let width = 100;
    const records = () => original.listFiles().map(f => ({ ...f, metadata: { width } }));
    t.mock.method(files, 'listFiles', async () => records());
    const loads = t.mock.method(files, 'loadVirtualProject', async () => new InMemoryVirtualProject({
      ...original, files: records(), textContents: new Map(records().map(f => [f.path, original.readText(f.path) ?? ''])),
    }));
    await web();
    await verify();
    assert.equal(loads.mock.callCount(), 1);
    width++;
    await verify();
    assert.equal(loads.mock.callCount(), 2);
    width++;
    const current = await workspace.getProject(auth, projectId);
    const access = t.mock.method(workspace, 'getProject');
    access.mock.mockImplementationOnce(async () => ({ ...current, currentVersionId: 'stale' }));
    await assert.rejects(verify(), { code: 'VERSION_CONFLICT' });
    await verify();
    assert.equal(loads.mock.callCount(), 4);
    width++;
    loads.mock.mockImplementationOnce(async () => original);
    await assert.rejects(verify(), { code: 'VERSION_CONFLICT' });
    await verify();
    assert.equal(loads.mock.callCount(), 6);
  });

  it('keeps web and Motion readers independent on disconnect in either direction', async t => {
    const { files, auth, projectId, verify, web, edit } = await setup();
    const load = files.loadVirtualProject.bind(files);
    for (const cancelWeb of [true, false]) {
      await edit(String(cancelWeb));
      const gate = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      const loads = t.mock.method(files, 'loadVirtualProject', async () => {
        started.resolve();
        await gate.promise;
        return load(auth, projectId);
      });
      const controller = new AbortController();
      const pendingWeb = web(cancelWeb ? controller.signal : undefined);
      const pendingVerify = verify(undefined, cancelWeb ? undefined : controller.signal);
      await started.promise;
      await turn();
      controller.abort();
      gate.resolve();
      if (cancelWeb) {
        assert.equal((await pendingWeb).status, 503);
        assert.ok(Array.isArray((await pendingVerify).diagnostics));
      } else {
        await assert.rejects(pendingVerify, { outcome: 'aborted' });
        assert.equal((await pendingWeb).status, 200);
      }
      assert.equal(loads.mock.callCount(), 1);
      loads.mock.restore();
    }
  });

  it('lists both pinned libraries without errors in web and Motion results', async t => {
    const { files, workspace, auth, projectId, verify, web } = await setup();
    const welcome = await getBuiltinTemplateSource('openmotion-welcome');
    assert.ok(welcome);
    const records = welcome.files.filter(f => f.isProjectFile).map(f => ({
      ...f, isText: isTextProjectPath(f.path), blobScope: 'catalog' as const, updatedAt: new Date(0),
    }));
    const { revision } = await workspace.getProject(auth, projectId);
    t.mock.method(files, 'listFiles', async () => records);
    const loads = t.mock.method(files, 'loadVirtualProject', async () => new InMemoryVirtualProject({
      projectId, revision, projectName: '', files: records,
      textContents: new Map(records.filter(f => f.isText).map(f => [f.path, f.bytes!.toString('utf8')])),
    }));
    const full = await (await web()).json();
    const motion = await verify();
    assert.deepEqual(full.skippedLibraryFiles.sort(), ['assets/gsap.min.js', 'assets/three.min.js']);
    assert.deepEqual((motion.skippedLibraryFiles as string[]).sort(), full.skippedLibraryFiles);
    assert.equal(full.errorCount, 0);
    assert.equal(motion.ok, true);
    assert.equal(loads.mock.callCount(), 1);
  });

  for (const outcome of ['crash', 'timeout'] as const) {
    it(`reports ${outcome} to both transports and replaces the failed worker`, async t => {
      const { files, verify, web } = await setup();
      const loads = t.mock.method(files, 'loadVirtualProject');
      const posted = Promise.withResolvers<void>();
      if (outcome === 'timeout') t.mock.timers.enable({ apis: ['setTimeout'] });
      const send = t.mock.method(Worker.prototype, 'postMessage', function (this: Worker) {
        posted.resolve();
        if (outcome === 'crash') void this.terminate();
      });
      const motion = verify().catch(formatErrorResult);
      const response = web();
      await posted.promise;
      await turn();
      if (outcome === 'timeout') t.mock.timers.tick(30_001);
      const failed = await response;
      const result = await motion;
      assert.equal(failed.status, 503);
      assert.equal((await failed.json()).details.lintOutcome, outcome);
      assert.equal(result.isError, true);
      assert.equal((result.structuredContent as { error: { details: { lintOutcome: string } } }).error.details.lintOutcome, outcome);
      assert.equal(loads.mock.callCount(), 1);
      send.mock.restore();
      if (outcome === 'timeout') t.mock.timers.reset();
      assert.equal((await web()).status, 200);
      assert.ok(Array.isArray((await verify()).diagnostics));
      assert.equal(loads.mock.callCount(), 2);
    });
  }
}
