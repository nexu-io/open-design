import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Pool } from 'pg';
import { router } from '../projects/common.ts';
import { adapt } from './index.ts';
import { initial, type Draft } from './store.ts';

function fixture() {
  const actor = { workspaceId: 'ws', memberId: 'member', appUserId: 'user', writable: true, role: 'owner' as const };
  const doc = initial('source', { kind: 'story_text', key: 'ref', videoUrl: undefined, title: 'Test',
    aspectRatio: '16:9', sha: undefined, storyText: 'Story' });
  const original: Draft = { analysisId: 'source', runId: 'run', revision: 1, adaptedTitle: 'Draft',
    shots: [{ index: 1, durationSec: 5, motionPrompt: 'Open the door' }] };
  doc.runs.run = { draft: original };
  let saved = JSON.stringify(doc);
  const canvases: string[] = [];
  const query = async (sql: string, params: string[] = []) => {
    if (sql.includes('FROM tv_adapt_sources s JOIN')) {
      assert.deepEqual(params, ['ws', 'source']);
      return { rows: [{ source_id: 'source', run_id: 'run', source_text: saved }] };
    }
    if (sql.includes('UPDATE tv_adapt_sources SET source_text')) {
      assert.deepEqual(params.slice(0, 2), ['ws', 'source']);
      saved = params[2];
    }
    if (sql.includes('INSERT INTO tv_projects')) return { rows: [{ id: params[1] }] };
    if (sql.includes('INSERT INTO tv_canvases')) canvases.push(params[2]);
    return { rowCount: 1, rows: [] };
  };
  const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  const app = router();
  app.use('*', async (c, next) => {
    c.set('actor', actor);
    c.set('sessionSecret', 'test');
    await next();
  });
  app.route('/remake', adapt(db, async () => assert.fail('Saving or building must not enqueue a paid job')));
  const request = (method: string, path: string, data: object) => app.request('/remake/adapt/' + path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const patch = (draft: Draft) => request('PATCH', 'source/draft', draft);
  const build = (draft: Draft) => request('POST', 'build-workflow', { analysisId: 'source', runId: 'run', draft });
  const read = async () => (await app.request('/remake/adapt/source?runId=run')).json();
  return { original, canvases, patch, build, read };
}

it('builds the latest script after two edits carrying forward each PATCH response revision', async () => {
  const { original, canvases, patch, build, read } = fixture();
  const first = await patch({ ...original, adaptedTitle: 'Arrival' });
  assert.equal(first.status, 200);
  const { draft } = await first.json();
  assert.equal(draft.revision, 2);
  const second = await patch({ ...draft, shots: [{ ...draft.shots[0], motionPrompt: 'Turn the key' }] });
  assert.equal(second.status, 200);
  const { draft: latest } = await second.json();
  assert.equal(latest.revision, 3);
  const result = await build(latest);
  assert.equal(result.status, 201);
  const { workflow } = await result.json();
  assert.deepEqual(canvases, [workflow.canvasId]);
  assert.equal(workflow.adaptedTitle, 'Arrival');
  assert.equal(workflow.shots[0].motionPrompt, 'Turn the key');
  assert.equal(workflow.revision, 3);
  assert.deepEqual((await read()).draft, latest);
});

it('rejects a stale second save and a stale build without overwriting the accepted edit or creating a canvas', async () => {
  const { original, canvases, patch, build, read } = fixture();
  const { draft } = await (await patch({ ...original, adaptedTitle: 'Accepted' })).json();
  assert.equal(draft.revision, 2);
  for (const send of [patch, build]) {
    const response = await send({ ...original, adaptedTitle: 'Stale' });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'stale_draft' });
  }
  assert.deepEqual(canvases, []);
  const saved = await read();
  assert.deepEqual(saved.draft, draft);
  assert.equal(saved.workflow, null);
});
