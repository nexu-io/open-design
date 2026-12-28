import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Pool } from 'pg';
import { router } from '../projects/common.ts';
import { adapt } from './index.ts';
import { execute, type Ticket } from './jobs.ts';
import { initial, session } from './store.ts';

function fixture(silent = false) {
  const actor = { workspaceId: 'ws', memberId: 'member', appUserId: 'user', writable: true, role: 'owner' as const };
  const doc = initial('source', { kind: 'story_text', key: 'ref', videoUrl: undefined, title: 'Test',
    aspectRatio: '16:9', sha: undefined, storyText: 'Story' });
  const draft = { analysisId: 'source', runId: 'run', revision: 4, shots: [
    { index: 1, title: 'Wait', dialogue: 'Original line', motionPrompt: 'Stand still' },
  ], ...(silent && {
    shots: [{ index: 1, title: 'Listen', characterIds: ['a'], sceneId: 's', motionPrompt: 'Look down' }],
    characters: [{ id: 'a', name: 'Alex', visualPrompt: 'red coat' }, { id: 'b', name: 'Jo', visualPrompt: 'green scarf' }],
    scenes: [{ id: 's', visualPrompt: 'train platform' }], visualStyle: 'live action',
  }) };
  doc.runs.run = { draft, workflow: { projectId: 'project', canvasId: 'canvas' } };
  let saved = JSON.stringify(doc);
  const materials = new Map<string, string>();
  const query = async (sql: string, params: string[] = []) => {
    if (sql.includes('FROM tv_adapt_sources s JOIN')) {
      return { rows: params[0] === 'ws' && params[1] === 'source'
        ? [{ source_id: 'source', run_id: 'run', status: 'ready', source_text: saved }] : [] };
    }
    if (sql.includes('UPDATE tv_adapt_sources SET source_text')) {
      assert.deepEqual(params.slice(0, 2), ['ws', 'source']);
      saved = params[2];
    }
    if (sql.includes('INSERT INTO tv_materials')) materials.set(params[1], params[3]);
    if (sql.includes('FROM tv_materials')) {
      const id = params[2];
      return { rows: params[0] === 'ws' && materials.has(id) ? [{ id, name: materials.get(id) }] : [] };
    }
    if (sql.includes('UPDATE tv_adapt_runs') || sql.includes('UPDATE tv_canvases')) assert.fail(sql);
    return { rowCount: 1, rows: [{ amr_workspace_member_id: actor.memberId, amr_workspace_role: actor.role }] };
  };
  const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  const app = router();
  app.use('*', async (c, next) => {
    c.set('actor', actor);
    c.set('sessionSecret', 'test');
    await next();
  });
  const tickets: Ticket[] = [];
  app.route('/remake', adapt(db, async ticket => { tickets.push(ticket); }));
  const submit = async (path: string, input: object, result: object = {}) => {
    const response = await app.request('/remake/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
    assert.equal(response.status, 202);
    const ticket = tickets.shift()!;
    assert.equal(ticket.workspaceId, 'ws');
    await execute(db, ticket, {
      authorize: async () => actor,
      cast: async () => ({ blobSha256: 'a'.repeat(64), contentType: 'image/png', sizeBytes: 32 }),
      media: async () => assert.fail('Unexpected media job'),
      generate: async () => ({ ...result }),
    });
    return response.json() as Promise<{ jobId: string; itemId?: string; modelUsed?: string; description?: string }>;
  };
  return { app, submit, actor, detail: async () => (await session(db, 'ws', 'source', 'run'))?.detail };
}

it('resolves the accepted portrait as an exact workspace material', async () => {
  const { actor, app, submit } = fixture();
  const cast = await submit('cast/generate', { name: 'Alex', description: 'Courier', imageModel: 'portrait' });
  assert.equal(cast.itemId, 'cast-' + cast.jobId);
  assert.equal(cast.modelUsed, 'portrait');
  assert.equal(cast.description, 'Courier');
  const read = async () => (await app.request('/remake/library?itemId=' + cast.itemId)).json();
  const { items } = await read();
  assert.equal(items[0].materialId, cast.itemId);
  assert.equal(items[0].id, cast.itemId);
  assert.equal(items[0].kind, 'character');
  assert.ok(items[0].imageUrl.endsWith('/library/' + cast.itemId + '/image'));
  actor.workspaceId = 'other';
  assert.deepEqual((await read()).items, []);
});

it('preserves the visible cast, location and style when revising a silent reaction', async () => {
  const { app, submit } = fixture(true);
  const { jobId } = await submit('adapt/revise-shot', { analysisId: 'source', runId: 'run', index: 1, note: 'Look up' },
    { index: 1, title: 'Listen', motionPrompt: 'Look up', characterIds: ['b'] });
  const response = await app.request('/remake/adapt/source/runs/run/proposals/' + jobId);
  const { proposal } = await response.json();
  assert.equal(proposal.prompt, 'live action\ntrain platform\nAlex · red coat\nLook up\nListen');
});

it('keeps shot proposals separate even after filming, without changing the draft, timing, or approved dialogue', async () => {
  const { app, submit, actor, detail } = fixture();
  const before = await detail();
  const input = { analysisId: 'source', runId: 'run', index: 1, note: 'Act faster' };
  const edit = { index: 1, title: 'Hurry', motionPrompt: 'Run', dialogue: 'Replacement', durationSec: 100 };
  const first = await submit('adapt/revise-shot', input, edit);
  const next = await submit('adapt/revise-shot', input, { ...edit, motionPrompt: 'Jump' });
  const path = '/remake/adapt/source/runs/run/proposals/';
  for (const [jobId, action] of [[first.jobId, 'Run'], [next.jobId, 'Jump']]) {
    const result = await app.request(path + jobId);
    assert.deepEqual(await result.json(), {
      jobId, analysisId: 'source', runId: 'run',
      proposal: { summary: 'Hurry', action, prompt: [action, 'Original line', 'Hurry'].join('\n') },
    });
  }
  assert.deepEqual(await detail(), before);
  assert.equal((await app.request(path + 'different-job')).status, 404);
  assert.equal((await app.request(path.replace('/run/', '/other/') + first.jobId)).status, 404);
  actor.workspaceId = 'other';
  assert.equal((await app.request(path + first.jobId)).status, 404);
});
