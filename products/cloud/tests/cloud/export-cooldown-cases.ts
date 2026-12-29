import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it, mock } from 'node:test';
import { buildProjectApiPath } from '../../studio/src/utils/projectRouting.ts';
import { createExportRoutes } from '../../src/routes/exports.ts';
import { ExportService } from '../../src/services/export-service.ts';
import type { createStudioTestEnv } from './studio-diskless.test.ts';

export function registerExportCooldownCases(createEnv: typeof createStudioTestEnv) {
  async function setup() {
    const trackExportFinished = mock.fn();
    const cloudTracking = { isEnabled: () => true, trackExportFinished } as never;
    const env = createEnv({ cloudTracking });
    const { projectId } = await env.workspace.createProject(env.auth, {
      title: 'Export cooldown',
      initialFiles: [{ path: 'index.html', content: '<h1>V1</h1>' }],
    });
    const project = env.pgClient.rows('projects').find(row => row.id === projectId)!;
    const exportService = new ExportService({
      db: env.db, storage: env.storage, eventBus: env.eventBus, cloudTracking,
      queues: env.queues as never,
    });
    const routes = createExportRoutes({ exportService, getAuth: () => env.auth });
    const post = (route: 'studio' | 'exports' | 'render', body: Record<string, unknown> = {}) => {
      const studio = route === 'studio';
      return (studio ? env.studioApp : routes).request(
        studio ? buildProjectApiPath(projectId, '/render') : `/projects/${projectId}/${route}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format: 'gif', ...body }) },
      );
    };
    const seed = (ageSeconds: number, overrides: Record<string, unknown> = {}) => {
      env.pgClient.seed('jobs', {
        id: randomUUID(), workspace_id: env.auth.workspaceId, project_id: projectId,
        kind: 'export_render', state: 'failed', terminal_at: new Date(Date.now() - ageSeconds * 1000).toISOString(),
        version_id: project.current_version_id, revision: project.revision,
        input_payload: { format: 'gif', userId: env.auth.userId }, ...overrides,
      });
    };
    return { env, projectId, post, seed, trackExportFinished };
  }

  describe('export failure cooldown', () => {
    it('rejects all three start endpoints without queueing or tracking, then accepts a saved edit', async t => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const { env, projectId, post, seed, trackExportFinished } = await setup();
      seed(200);
      seed(100);
      seed(50);
      seed(1, { state: 'cancelled' });
      const count = env.pgClient.rows('jobs').length;
      for (const route of ['studio', 'exports', 'render'] as const) {
        const response = await post(route);
        const body = await response.json();
        assert.equal(response.status, 429, JSON.stringify(body));
        assert.equal(response.headers.get('Retry-After'), '400');
        assert.equal(body.code, 'EXPORT_FAILURE_COOLDOWN');
        assert.equal(body.applied, false);
        assert.equal(body.details.scope, 'version');
      }
      assert.equal(env.pgClient.rows('jobs').length, count);
      assert.equal(env.enqueued.length, 0);
      assert.equal(trackExportFinished.mock.callCount(), 0);
      assert.equal((await post('studio', { format: 'mp4' })).status, 200);
      await env.files.commitChanges(env.auth, {
        projectId, ops: [{ op: 'upsert_text', path: 'index.html', content: '<h1>V2</h1>' }],
      });
      assert.equal((await post('studio', { gifLoop: 0 })).status, 200);
      assert.equal((await post('exports', { settings: { gifLoop: 65535 } })).status, 202);
    });

    it('stops simultaneous retries after three actual enqueue failures without another infra event', async t => {
      const { env, post, trackExportFinished } = await setup();
      const enqueue = t.mock.method(env.queues, 'enqueueRenderExport', async () => { throw new Error('Queue down'); });
      for (const route of ['studio', 'render', 'exports'] as const) {
        assert.equal((await post(route)).status, 500);
      }
      const retries = await Promise.all([post('studio'), post('studio')]);
      assert.deepEqual(retries.map(response => response.status), [429, 429]);
      assert.equal(enqueue.mock.callCount(), 3);
      assert.equal(trackExportFinished.mock.callCount(), 3);
      assert.ok(trackExportFinished.mock.calls.every(call => call.arguments[1].failure_category === 'infra'));
      assert.equal(env.pgClient.rows('jobs').length, 3);
    });

    it('counts ten recent failures across projects for this user only and expires at the window boundary', async t => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const { env, post, seed } = await setup();
      for (let i = 1; i <= 9; i++) seed(i, { project_id: randomUUID() });
      seed(600);
      seed(10, { input_payload: { userId: randomUUID(), format: 'webm' } });
      seed(11, { input_payload: { userId: env.auth.userId, format: 'mp4', isSynthetic: true } });
      assert.equal((await post('studio')).status, 200);
      seed(590, { project_id: randomUUID() });
      const response = await post('exports');
      assert.equal(response.status, 429);
      assert.equal((await response.json()).details.scope, 'user');
      assert.equal(response.headers.get('Retry-After'), '10');
      assert.equal(env.enqueued.length, 1);
      t.mock.timers.tick(10_000);
      assert.equal((await post('studio')).status, 200);
    });

    it('expires the user cooldown before a longer version cooldown', async t => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const { post, seed } = await setup();
      for (let i = 0; i < 7; i++) seed(590 - i, { project_id: randomUUID() });
      seed(30);
      seed(20);
      seed(10);

      const user = await post('studio');
      assert.equal(user.status, 429);
      assert.equal((await user.json()).details.scope, 'user');
      assert.equal(user.headers.get('Retry-After'), '10');

      t.mock.timers.tick(10_000);
      assert.equal((await post('studio', { format: 'mp4' })).status, 200);
      const version = await post('studio');
      assert.equal(version.status, 429);
      assert.equal((await version.json()).details.scope, 'version');
      assert.equal(version.headers.get('Retry-After'), '560');
    });

    it('resets both streaks on success, and keeps idempotent receipts available during cooldown', async () => {
      const { env, post, seed } = await setup();
      for (let i = 1; i <= 10; i++) seed(i + 30);
      seed(20, { state: 'completed' });
      seed(10);
      seed(5);
      const requestId = randomUUID();
      assert.equal((await post('studio', { requestId })).status, 200);
      seed(1);
      assert.equal((await post('studio')).status, 429);
      const replay = await post('studio', { requestId });
      assert.equal((await replay.json()).replayed, true);
      assert.equal(env.enqueued.length, 1);
    });

    it('uses the validated relative GIF path for lookup and dispatch', async () => {
      const { env, post } = await setup();
      for (const route of ['studio', 'exports', 'render'] as const) {
        const response = await post(route, { compositionPath: './index.html' });
        assert.equal(response.status, route === 'studio' ? 200 : 202);
        const job = env.enqueued.at(-1);
        assert.ok(job);
        assert.equal((job.payload as { compositionPath: string }).compositionPath, 'index.html');
      }
    });

    it('rejects invalid GIF options and missing or empty compositions before submission', async () => {
      const { env, post } = await setup();
      for (const options of [{ gifLoop: -1 }, { gifLoop: 65536 }, { gifLoop: 1.1 }, { gifLoop: '1' },
        { gifLoop: null }, { fps: 0 }, { crf: 20 }, { proresProfile: 'hq' }]) {
        assert.equal((await post('studio', options)).status, 400);
        assert.equal((await post('exports', { settings: options })).status, 400);
      }
      for (const route of ['studio', 'render'] as const) {
        assert.equal((await post(route, { gifLoop: -1 })).status, 400);
        assert.equal((await post(route, { format: 'mp4', gifLoop: 0 })).status, 400);
        assert.equal((await post(route, { composition: 'missing.html' })).status, 400);
        assert.equal((await post(route, { compositionPath: './../index.html' })).status, 400);
      }
      env.pgClient.rows('project_version_files')[0].size_bytes = 0;
      assert.equal((await post('studio', { compositionPath: './index.html' })).status, 400);
      assert.equal((await post('studio')).status, 400);
      assert.equal(env.enqueued.length, 0);
      assert.equal(env.pgClient.rows('jobs').length, 0);
    });
  });
}
