import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { parseHTMLContent } from '@hyperframes/core/compiler/html-document';
import { healthPaths } from '../../gateway/health-paths.ts';
import { projectArchiveTool } from '../../shared/project-archive.ts';
import { PREVIEW_BRIDGE_SOURCE, PREVIEW_BRIDGE_VERSION } from '../../studio/src/player/lib/previewAdapter.ts';
import { buildProjectApiPath } from '../../studio/src/utils/projectRouting.ts';
import { apiUrl } from '../../shared/api-paths.ts';
import { runProjectLint } from '../../src/studio/engine/lint-runner.ts';
import { InMemoryVirtualProject } from '../../src/studio/virtual-project-store.ts';
import { buildProjectZip } from '../../src/services/project-archive-service.ts';
import type { createApiFixture } from './api-integration.test.ts';

export function registerArchiveOpenCases(fixture: typeof createApiFixture) {
  it('imports every file with all lint slots occupied and reserves export validation capacity', async t => {
    const { app } = fixture();
    const gate = Promise.withResolvers<void>();
    const snapshot = new InMemoryVirtualProject({
      projectId: 'busy', projectName: '', revision: '', files: [], textContents: {},
    });
    const work = Array.from({ length: 5 }, () => runProjectLint(async () => {
      await gate.promise;
      return snapshot;
    }));
    try {
      await assert.rejects(runProjectLint(async () => snapshot), { outcome: 'full' });
      const files = new Map([
        ['index.html', Buffer.from('<main data-composition-id="root">Hello</main>')],
        ['scripts/app.js', Buffer.from('const x = 42;')],
      ]);
      const response = await app.request(apiUrl('project-archives/import'), {
        method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: new Uint8Array(buildProjectZip(files)),
      });
      assert.equal(response.status, 201);
      const id = (await response.json()).imported[0].projectId;
      for (const [path, bytes] of files) {
        const read = await app.request(buildProjectApiPath(id, '/files/' + path));
        assert.equal(read.status, 200);
        assert.equal((await read.json()).content, bytes.toString());
      }
      const validate = runProjectLint.archive;
      const calls = t.mock.method(runProjectLint, 'archive', (...args: Parameters<typeof validate>) => {
        const result = validate(...args);
        gate.resolve();
        return result;
      });
      const exported = await app.request(apiUrl('project-archives/export'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectIds: [id] }),
      });
      assert.equal(exported.status, 200);
      assert.equal(calls.mock.callCount(), 1);
    } finally {
      gate.resolve();
      await Promise.all(work);
    }
  });

  it('keeps failed imported previews scoped to their project and allows opening another copy', async () => {
    const studio = 'https://studio.test';
    const { app } = fixture({ config: { APP_PUBLIC_ORIGIN: studio, PREVIEW_PUBLIC_ORIGIN: 'https://preview.test' } });
    const post = (url: string, data = {}) => app.request(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    async function upload(index: string, child?: string) {
      const files = new Map([['index.html', Buffer.from(index)]]);
      if (child) files.set('compositions/scene.html', Buffer.from(child));
      const response = await app.request(apiUrl('project-archives/import'), {
        method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: new Uint8Array(buildProjectZip(files)),
      });
      assert.equal(response.status, 201);
      return (await response.json()).imported[0].projectId as string;
    }
    async function assertTooDeep(responses: Response[]) {
      for (const response of responses) {
        assert.equal(response.status, 400);
        const data = await response.json();
        assert.equal(data.code, 'INVALID_ARGUMENT');
        assert.equal(data.error, 'The project HTML is nested too deeply. Reduce the nesting and try again.');
      }
    }
    async function preview(id: string) {
      const grant = await post(studio + buildProjectApiPath(id, '/preview-token'));
      assert.equal(grant.status, 200);
      const url = new URL((await grant.json()).previewUrl);
      return app.request(url.href, { headers: { host: url.host } });
    }
    const healthy = await upload('<main data-composition-id="root" data-duration="3">Healthy</main>');
    const broken = await upload('<div data-composition-src="compositions/scene.html"></div>', '<!doctype html>');
    const deep = await upload('<div>'.repeat(10_000));
    const nested = await upload('<div>'.repeat(4_000));
    for (const id of [broken, deep]) {
      assert.equal((await post(apiUrl(`projects/${id}/open?view=editor`))).status, 200);
      const response = await preview(id);
      assert.equal(response.status, 500);
      assert.match(await response.clone().text(), /Preview failed to load/);
      assert.match(response.headers.get('cache-control') ?? '', /no-store/);
      const html = await response.text();
      assert.doesNotMatch(html, /call stack|documentElement/i);
      const script = parseHTMLContent(html).querySelector('script')?.textContent;
      assert.ok(script);
      const sent: unknown[] = [];
      runInNewContext(script, {
        URL, location: { href: 'https://preview.test/preview?pt=grant' },
        window: { parent: { postMessage(message: object, origin: string) { sent.push([{ ...message }, origin]); } } },
      });
      assert.deepEqual(sent, [[{ source: PREVIEW_BRIDGE_SOURCE, version: PREVIEW_BRIDGE_VERSION, projectId: id,
        token: 'grant', type: 'preview-build-failed' }, studio]]);
    }
    // A successful preview alone does not guarantee the full project can be checked or exported.
    for (const id of [broken, deep, nested]) {
      const reason = id === broken ? /Check the root element/ : /nested too deeply/;
      const args = { action: 'export', projectIds: [id], requestId: randomUUID() };
      for (const check of [
        await app.request(buildProjectApiPath(id, '/lint?view=findings')),
        await post(apiUrl('project-archives/export'), args),
        await post(apiUrl('phase1/call'), { name: projectArchiveTool.name, arguments: args }),
      ]) {
        const data = await check.json();
        assert.equal(check.status, 400, JSON.stringify(data).slice(0, 200));
        assert.match(data.error, reason);
        assert.doesNotMatch(data.error, /call stack|documentElement/i);
      }
      const info = await app.request(buildProjectApiPath(id, '/info'));
      const timeline = await app.request(buildProjectApiPath(id, '/timeline'));
      const detail = await app.request(apiUrl('project?projectId=' + id));
      if (id === broken) {
        // A doctype-only child contributes no rows, but its host remains inspectable.
        assert.equal(info.status, 200);
        const metadata = await info.json();
        assert.equal(metadata.fileCount, 2);
        assert.equal(metadata.elements, 1);
        assert.equal(timeline.status, 200);
        const { tracks } = await timeline.json();
        assert.equal(tracks.length, 1);
        assert.equal(tracks[0].rows.length, 1);
        assert.equal(tracks[0].rows[0].sourceFile, 'compositions/scene.html');
        assert.equal(detail.status, 200);
        assert.deepEqual((await detail.json()).info, metadata);
      } else {
        await assertTooDeep([info, timeline, detail]);
      }
      const list = await app.request(apiUrl('projects'));
      assert.equal(list.status, 200);
      const ids = (await list.json()).projects.map((project: { id: string }) => project.id);
      assert.ok(ids.includes(healthy) && ids.includes(id));
      assert.equal((await post(apiUrl(`projects/${healthy}/open?view=editor`))).status, 200);
      assert.equal((await app.request(apiUrl('project?projectId=' + healthy))).status, 200);
      const good = await preview(healthy);
      assert.equal(good.status, 200);
      assert.match(await good.text(), /Healthy/);
      assert.equal((await app.request(buildProjectApiPath(healthy, '/lint'))).status, 200);
      assert.equal((await app.request(healthPaths.live)).status, 200);
    }
    // Timed elements reach recursive row inspection even when DOM conversion succeeds.
    const rows = '<div data-start="0" data-duration="1">'.repeat(2_000);
    for (const id of [
      await upload(rows),
      await upload('<div data-composition-src="compositions/scene.html"></div>', '<main data-composition-id="scene">' + rows),
    ]) {
      const info = await app.request(buildProjectApiPath(id, '/info'));
      const timeline = await app.request(buildProjectApiPath(id, '/timeline'));
      const detail = await app.request(apiUrl('project?projectId=' + id));
      await assertTooDeep([info, timeline, detail]);
      assert.equal((await app.request(healthPaths.live)).status, 200);
      assert.equal((await app.request(apiUrl('project?projectId=' + healthy))).status, 200);
    }
    const ordinary = await upload('<div data-composition-id="root"></div>');
    const lint = await app.request(buildProjectApiPath(ordinary, '/lint'));
    assert.equal(lint.status, 200);
    assert.ok((await lint.json()).errorCount > 0);
    assert.equal((await post(apiUrl('project-archives/export'), { projectIds: [ordinary] })).status, 200);
  });
}
