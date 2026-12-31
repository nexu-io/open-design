import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { sha256Hex } from '../../src/studio/etag.ts';
import { hydrateSnapshotFilesToDir } from '../../src/workers/render-export.ts';
import { buildProjectApiPath } from '../../studio/src/utils/projectRouting.ts';
import type { createStudioTestEnv } from './studio-diskless.test.ts';

const asset = 'assets/gsap.min.js';
const library = () => readFile(new URL('../../node_modules/gsap/dist/gsap.min.js', import.meta.url), 'utf8');
const script = (src: string) => `<script src="${src}"></script>`;

export function registerProjectGsapCases(createEnv: typeof createStudioTestEnv) {
  it('includes licensed GSAP in each blank baseline with one shared workspace blob', async () => {
    const env = createEnv();
    const source = await library();
    assert.match(source, /@license Copyright/);
    const digest = sha256Hex(source);
    for (const title of ['First', 'Second']) {
      const { projectId, versionId } = await env.workspace.createProject(env.auth, { title });
      const file = await env.files.getFile(env.auth, projectId, asset);
      assert.equal(file?.sha256, digest);
      assert.equal(file?.isText, true);
      assert.equal(env.pgClient.rows('project_version_files').find(row =>
        row.version_id === versionId && row.path === asset)?.sha256, digest);
    }
    const blobs = env.pgClient.rows('workspace_blobs').filter(row => row.sha256 === digest);
    assert.equal(blobs.length, 1);
    assert.equal(Number(blobs[0].ref_count), 4);
    assert.equal(Number(blobs[0].size_bytes), Buffer.byteLength(source));
  });

  it('keeps missing GSAP unavailable in trash without hiding existing files', async () => {
    const env = createEnv();
    const html = { path: 'index.html', content: script(asset) };
    for (const extra of [[], [{ path: asset, content: 'custom' }]]) {
      const { projectId } = await env.workspace.createProject(env.auth, { initialFiles: [html, ...extra] });
      const url = buildProjectApiPath(projectId, '/preview/');
      await env.workspace.trashProject(env.auth, projectId, { allowLastActive: true });
      assert.equal((await env.studioApp.request(url + 'index.html')).status, 200);
      for (const method of ['GET', 'HEAD']) {
        const response = await env.studioApp.request(url + asset, { method });
        assert.equal(response.status, extra.length ? 200 : 404);
        if (extra.length && method === 'GET') assert.equal(await response.text(), 'custom');
      }
    }
  });

  for (const [name, html, expected] of [
    ['entry', script(asset), 'bundled'],
    ['absolute project path', script('/' + asset), 'bundled'],
    ['relative entry', script('./' + asset), 'bundled'],
    ['nested scene', '<template>' + script('../' + asset) + '</template>', 'bundled'],
    ['nested traversal', script('../../' + asset), null],
    ['nested sibling', script(asset), null],
    ['custom file', script(asset), 'original'],
    ['no reference', '<!--' + script(asset) + '--><script>const s = "assets/gsap.min.js"</script>', null],
    ['unrelated paths', ['../' + asset, 'other/' + asset, 'assets/GSAP.min.js', 'assets/%67sap.min.js',
      'assets/gsap.min.js?v=1', 'https://example.org/' + asset, 'assets/../' + asset].map(script).join(''), null],
  ] as const) {
    it(`resolves GSAP consistently for preview and export without editing history: ${name}`, async t => {
      const env = createEnv();
      const owner = name.startsWith('nested') ? 'compositions/scene.html' : 'index.html';
      const initialFiles = [{ path: owner, content: html }];
      const custom = 'window.gsap = { custom: true };';
      if (name === 'nested sibling') initialFiles.push({ path: 'compositions/' + asset, content: custom });
      if (expected === 'original') initialFiles.push({ path: asset, content: custom });
      const { projectId } = await env.workspace.createProject(env.auth, { initialFiles });
      const history = structuredClone(env.pgClient.rows('project_version_files'));
      const before = await env.files.listFiles(env.auth, projectId);
      const projectDir = await mkdtemp(path.join(tmpdir(), 'gsap-'));
      t.after(() => rm(projectDir, { recursive: true, force: true }));
      await hydrateSnapshotFilesToDir({
        projectDir, workspaceId: env.auth.workspaceId, storage: env.storage, compositionPath: owner,
        files: before, onlyReferencedMedia: true,
      });
      const url = buildProjectApiPath(projectId, '/preview/');
      const response = await env.studioApp.request(url + asset);
      const target = path.join(projectDir, asset);
      if (expected === null) {
        assert.equal(response.status, 404);
        await assert.rejects(readFile(target), { code: 'ENOENT' });
      } else {
        const bytes = expected === 'original' ? custom : await library();
        assert.equal(response.status, 200);
        assert.equal(await response.text(), bytes);
        assert.equal(await readFile(target, 'utf8'), bytes);
        const head = await env.studioApp.request(url + asset, { method: 'HEAD' });
        assert.equal(Number(head.headers.get('content-length')), Buffer.byteLength(bytes));
        if (expected === 'bundled') {
          for (const alias of ['assets/%67sap.min.js', asset + '?other', 'other.js']) {
            assert.equal((await env.studioApp.request(url + alias)).status, 404);
          }
        }
      }
      assert.equal(await readFile(path.join(projectDir, owner), 'utf8'), html);
      assert.deepEqual(await env.files.listFiles(env.auth, projectId), before);
      assert.deepEqual(env.pgClient.rows('project_version_files'), history);
    });
  }
}
