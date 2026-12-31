import assert from 'node:assert/strict';
import { it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import { InMemoryVirtualProject } from '../../src/studio/virtual-project-store.ts';
import type { createStudioTestEnv } from './studio-diskless.test.ts';

export function registerLintResponsiveness(createEnv: typeof createStudioTestEnv) {
  it('discards interrupted checks, retries failures and preserves a second reader', async t => {
    const env = createEnv();
    const { projectId } = await env.workspace.createProject(env.auth);
    const path = '/api/projects/' + projectId + '/lint';
    await env.files.commitChanges(env.auth, {
      projectId, ops: [{ op: 'upsert_text', path: 'index.html', content: '<img src="missing.png">' }],
    });
    const load = env.files.loadVirtualProject.bind(env.files);
    const controller = new AbortController();
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    let count = 0;
    t.mock.method(env.files, 'loadVirtualProject', async () => {
      const snapshot = await load(env.auth, projectId);
      count++;
      if (count === 1) {
        t.mock.method(snapshot, 'readText', () => { throw new Error('private input'); });
      } else if (count === 2) {
        t.mock.method(snapshot, 'readText', () => { controller.abort(); return null; });
      } else {
        started.resolve();
        await gate.promise;
      }
      return snapshot;
    });
    const failed = await env.studioApp.request(path);
    assert.equal(failed.status, 503);
    assert.doesNotMatch(await failed.text(), /private input/);
    const disconnected = await env.studioApp.request(path, { signal: controller.signal });
    assert.equal(disconnected.status, 503);
    const one = new AbortController();
    const a = env.studioApp.request(path, { signal: one.signal });
    await started.promise;
    const b = env.studioApp.request(path);
    await delay(0);
    one.abort();
    gate.resolve();
    await a;
    const success = await b;
    assert.equal(success.status, 200);
    assert.match(await success.text(), /missing.png/);
    assert.equal((await env.studioApp.request(path)).status, 200);
    assert.equal(count, 3);
  });

  it('answers other requests promptly throughout a 20-scene project check', async t => {
    const env = createEnv();
    const { projectId } = await env.workspace.createProject(env.auth);
    const base = '/api/projects/' + projectId;
    const three = await readFile(new URL('../../templates/game-kits/vendor/three.module.min.js', import.meta.url), 'utf8');
    assert.equal(Buffer.byteLength(three), 691648);
    const html = '<html><body><div data-composition-id="root"></div></body></html>';
    const scenes = new Map([['index.html', html], ['three.js', three]]);
    for (let i = 0; i < 20; i++) {
      scenes.set(`compositions/${i}.html`, `<html><body><div data-composition-id="s${i}"></div><script src="../three.js"></script></body></html>`);
    }
    const samples = [
      ['cold', new Map([['index.html', html]])],
      ['small', new Map([['index.html', html]])],
      ['shared', scenes],
      ['inline', new Map([['index.html', '<script>' + 'var x = 1;'.padEnd(35).repeat(134000) + '</script>']])],
    ] as const;
    let snapshot: InMemoryVirtualProject;
    t.mock.method(env.files, 'loadVirtualProject', async () => snapshot);
    t.mock.method(env.files, 'listFiles', async () => snapshot.listFiles());
    const waits = [];
    for (const [name, textContents] of samples) {
      const files = [...textContents].map(([path, text]) => ({
        path, blobScope: 'workspace' as const, sha256: name, sizeBytes: Buffer.byteLength(text),
        mimeType: 'text/plain', isText: true, updatedAt: new Date(0),
      }));
      snapshot = new InMemoryVirtualProject({ projectId, projectName: '', revision: name, files, textContents });
      const start = performance.now();
      let finished = false;
      let elapsed = 0;
      const lint = Promise.resolve(env.studioApp.request(base + '/lint')).then(async response => {
        const body = await response.json();
        elapsed = performance.now() - start;
        finished = true;
        return { status: response.status, body };
      });
      let longest = 0;
      do {
        const before = performance.now();
        await delay(10);
        const response = await env.studioApp.request(base + '/selection');
        assert.equal(response.status, 200);
        longest = Math.max(longest, performance.now() - before - 10);
      } while (!finished);
      const { status, body } = await lint;
      t.diagnostic(`${name} bytes=${files.reduce((n,f) => n + f.sizeBytes, 0)} total=${elapsed.toFixed(1)}ms longest=${longest.toFixed(1)}ms findings=${body.findings?.length}`);
      assert.equal(status, 200);
      if (name === 'shared') assert.equal(body.results.length, 21);
      waits.push(longest);
    }
    assert.ok(Math.max(...waits) < 1000, 'an unrelated request stalled for at least a second');
  });
}
