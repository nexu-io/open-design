import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import { sanitizeSafeText } from '../../../../../packages/opentv-contracts/text-sanitize.ts';
import { cloudPrefix, type WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import { createBlankStory } from '../../../../../packages/opentv-shared/interactive-templates.ts';
import type { InteractiveStoryDocument } from '../../../../../packages/opentv-shared/interactive-types.ts';
import { digest, type Amr } from '../auth/amr.ts';
import type { CloudEnv } from '../auth/session.ts';
import { Denied } from '../pilot/access.ts';
import { media as pilotMedia } from '../pilot/media.ts';
import { canonicalQuoteNodeScope, fingerprint, parseQuoteNodeScope, planQuotedSteps, quotes } from '../pilot/quotes.ts';
import type { Storage } from '../storage/index.ts';
import type { StoredPlan, Transport } from '../workers/gen/queue.ts';
import { stores } from './assets/media.ts';
import { generation } from './generation/index.ts';
import { jobs as interactiveJobs } from './interactive/jobs.ts';
import { interactive, projectInteractive } from './interactive/index.ts';
import { projects } from './projects/index.ts';
import { setOpenTvTrackingV2TestSink } from '../tracking-v2.ts';
import {
  buildStandaloneV2EventRecord,
  type StandaloneV2Actor,
  type StandaloneV2ServerEvent,
} from '../../../../../tracking/standalone-v2-node.ts';

const TEST_ACTOR: WorkspaceActor = {
  appUserId: 'u-1',
  workspaceId: 'ws-1',
  memberId: 'm-1',
  role: 'owner',
  writable: true,
};

function withActor(app: Hono<CloudEnv>, sessionSecret = 'session-secret-123456') {
  app.use('*', async (c, next) => {
    c.set('actor', TEST_ACTOR);
    c.set('sessionSecret', sessionSecret);
    await next();
  });
  return app;
}

describe('Confirmed generation scope', () => {
  function fixture(scope: string | null, staged: string[] = [], withEditors = false, copies = 1) {
    const graph = {
      nodes: [
        ...['a', 'b', 'c'].map(id => ({ id, type: 'video', data: { model: 'happywan', prompt: id, batchCount: id === 'a' ? copies : 1 } })),
        ...(withEditors ? ['e', 'other'].map(id => ({ id, type: 'editor', data: {} })) : []),
      ],
      edges: withEditors ? [{ source: 'a', target: 'e' }, { source: 'c', target: 'other' }] : [],
    };
    const canvas = { graph: JSON.stringify(graph, null, 1), revision: '1' };
    const fp = fingerprint('p1', {
      canvasId: 'c1', expectedRevision: canvas.revision, batchId: 'batch', nodeId: scope ?? undefined,
    }, canvas.graph);
    const quote = {
      node_id: scope, batch_id: 'batch', execution_id: staged.length ? fp : null, input_fingerprint: fp,
    };
    const story = createBlankStory({ projectId: 'p1', storyId: 'story' });
    story.nodes = graph.nodes.map(({ id }) => ({
      ...story.nodes[0], id: 'scene-' + id,
      media: { ...story.nodes[0].media, sourceCanvasId: 'c1', sourceCanvasNodeId: id },
    }));
    story.startNodeId = 'scene-a';
    const job = (id: string, runId: string, nodeId: string) =>
      ({ id, runId, nodeId, projectId: 'p1', canvasId: 'c1', status: 'queued' });
    const rows = staged.map((node, i) => job('prior-' + i, fp, node));
    const writes: string[] = [];
    const locks: string[] = [];
    const dispatches: string[] = [];
    const inserts: string[][] = [];
    const orders: { job_id: string; node_id: string; modality: string }[] = [];
    const result = (rows: unknown[]) => ({ rows, rowCount: rows.length });
    const client = {
      async query(sql: string, args: string[] = []) {
        if (sql.includes('FROM tv_projects')) return result([{ owner_member_id: TEST_ACTOR.memberId, visibility: 'team' }]);
        if (sql.includes('FROM tv_interactive_stories')) return result([{ project_id: 'p1', story_id: 'story', draft: story }]);
        if (sql.includes('FOR UPDATE')) {
          if (sql.includes('FROM tv_quote_confirmations')) locks.push('quote');
          if (sql.includes('FROM tv_canvases')) locks.push('canvas');
        }
        if (sql.includes('FROM tv_quote_confirmations')) {
          return result([sql.includes('c.graph::text') ? { ...quote, ...canvas } : quote]);
        }
        if (sql.includes('FROM tv_canvases')) {
          return result([{ ...canvas, graph: sql.includes('graph::text') ? canvas.graph : JSON.parse(canvas.graph) }]);
        }
        if (sql.includes('FROM tv_video_orders') && !sql.includes('COALESCE')) {
          return result(orders.filter(o => !sql.includes('node_id=$3') || o.node_id === args[2]));
        }
        if (sql.includes('SELECT job_id, node_id, status FROM tv_jobs')) {
          return result(rows.map(j => ({ job_id: j.id, node_id: j.nodeId, status: j.status })));
        }
        if (sql.includes('FROM tv_jobs j')) return result(rows.filter(j => j.runId === args[1]));
        if (sql.includes('COALESCE(max')) return result([{ seq: '0' }]);
        if (sql.includes('INSERT INTO tv_jobs')) rows.push(job(args[1], args[2], args[3]));
        const table = /INSERT INTO (tv_\w+)/.exec(sql)?.[1];
        if (table) writes.push(table);
        if (table === 'tv_video_orders' && sql.includes('execution_id')) {
          inserts.push(args);
          orders.push({ job_id: args[4], node_id: args[3], modality: args[11] });
          return { rows: [], rowCount: 1 };
        }
        return result([]);
      },
      release() {},
    };
    const db = { connect: async () => client, query: client.query } as unknown as Pool;
    const enqueued: string[] = [];
    let plan: StoredPlan;
    const bus = {
      save: async (_ws: string, _run: string, data: StoredPlan) => { plan = data; },
      load: async () => { dispatches.push('load'); return plan; },
      enqueue: async (_ws: string, id: string) => { enqueued.push(id); }, client: { publish: async () => {} },
    } as unknown as Transport;
    const app = withActor(new Hono<CloudEnv>());
    app.route('/generation', generation(db, bus));
    interactiveJobs(app, db, bus);
    app.onError((error, c) => {
      const detail = error as Error & { status?: number; code?: string };
      if (detail.status === 409) return c.json({ error: detail.code }, 409);
      throw error;
    });
    const post = (path: string, body = {}) => app.request(path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quoteId: 'q1', ...body }),
    });
    return {
      quote, writes, rows, canvas, locks, dispatches, orders, inserts, enqueued, get steps() { return plan.steps; },
      run: (node?: string) => post('/generation/projects/p1/canvases/c1' + (node ? '/nodes/' + node : '') + '/run'),
      story: (...ids: string[]) => ids.length === 1
        ? post('/story/generate-node', { target: 'video', nodeId: 'scene-' + ids[0] })
        : post('/story/generate-batch', { target: 'video', nodeIds: ids.map(id => 'scene-' + id) }),
    };
  }

  for (const [scope, node, expected] of [
    ['a', 'a', ['a']], [null, 'b', ['b']], [null, undefined, ['a', 'b', 'c']],
  ] as const) {
    it(`runs ${node ?? 'canvas'} within ${scope ?? 'full batch'} once`, async () => {
      const f = fixture(scope);
      const first = await f.run(node);
      assert.equal(first.status, 202);
      assert.deepEqual(f.rows.map(j => j.nodeId), expected);
      const repeat = await f.run(node);
      assert.equal(repeat.status, 202);
      assert.deepEqual(await repeat.json(), await first.json());
      assert.deepEqual(f.writes, ['tv_dag_runs', ...expected.flatMap(() => ['tv_jobs', 'tv_video_orders'])]);
    });
  }

  it('rejects a different node, a wider canvas or a changed binding before writing', async () => {
    for (const scope of ['a', 'subset:a,b']) {
      const f = fixture(scope);
      for (const node of ['c', undefined]) {
        const response = await f.run(node);
        assert.equal(response.status, 409);
        assert.equal((await response.json() as { error: string }).error, 'QUOTE_FINGERPRINT_MISMATCH');
      }
      f.quote.batch_id = 'changed';
      assert.equal((await f.run('a')).status, 409);
      assert.deepEqual(f.writes, []);
    }
  });

  it('rejects invalid stored scope and stale fingerprints even on replay', async () => {
    const malformed = fixture('subset:a,');
    assert.equal((await malformed.run('a')).status, 409);
    assert.deepEqual(malformed.writes, []);
    const f = fixture(null, ['a', 'b', 'c']);
    assert.equal((await f.run()).status, 202);
    f.quote.input_fingerprint = '0'.repeat(64);
    assert.equal((await f.run()).status, 409);
    assert.equal((await f.story('a', 'b', 'c')).status, 409);
    assert.deepEqual(f.writes, []);
  });

  it('returns the requested Pilot jobs including multiple outputs without staging another run', async () => {
    const f = fixture('subset:a,b', ['a', 'b', 'b']);
    const response = await f.run('b');
    assert.equal(response.status, 202);
    const body = await response.json() as { runId: string; jobs: { id: string }[] };
    assert.equal(body.runId, f.quote.execution_id);
    assert.deepEqual(body.jobs.map(j => j.id), ['prior-1', 'prior-2']);
    assert.equal((await f.run('c')).status, 409);
    assert.equal((await f.run()).status, 409);
    assert.deepEqual(f.writes, []);
  });

  it('replays Pilot jobs after edits or output writes but rejects unrelated jobs', async () => {
    const f = fixture('subset:a,b', ['a', 'b', 'c']);
    f.canvas.revision = '2';
    f.canvas.graph = JSON.stringify({ nodes: [{ id: 'a', type: 'video', data: { prompt: 'edited' } }] });
    const res = await f.run('a');
    assert.equal(res.status, 202);
    assert.equal((await res.json() as { jobId: string }).jobId, 'prior-0');
    assert.equal((await f.run('c')).status, 409);
    f.rows[0].canvasId = 'other';
    assert.equal((await f.run('a')).status, 409);
    f.rows[0].canvasId = 'c1';
    f.rows[0].projectId = 'other';
    assert.equal((await f.run('a')).status, 409);
    assert.deepEqual(f.dispatches, []);
    assert.deepEqual(f.writes, []);
  });

  it('never advances an existing local run, even before the first output write', async () => {
    const f = fixture(null);
    const first = await f.run();
    assert.equal(first.status, 202);
    assert.equal((await f.run()).status, 202);
    assert.equal(f.dispatches.length, 1);
    f.canvas.revision = '2';
    assert.deepEqual(await (await f.run()).json(), await first.json());
    assert.equal(f.dispatches.length, 1);
  });

  it('requires the current graph before new orders but can read completed runs', async () => {
    for (const staged of [[], ['a']]) {
      const f = fixture('a', staged);
      f.canvas.graph = f.canvas.graph.replace('happywan', 'changed');
      assert.equal((await f.run('a')).status, staged.length ? 202 : 409);
      if (staged.length) assert.equal((await f.story('a')).status, 409);
      assert.deepEqual(f.writes, []);
    }
  });

  it('stages an unqueued subset once and returns only the requested job on each call', async () => {
    const f = fixture('subset:a,b');
    for (const id of ['b', 'a', 'b']) {
      const res = await f.run(id);
      assert.equal(res.status, 202);
      const body = await res.json() as { jobs: { nodeId: string }[] };
      assert.deepEqual(body.jobs.map(j => j.nodeId), [id]);
    }
    assert.deepEqual(f.rows.map(j => j.nodeId), ['a', 'b']);
    assert.equal(f.dispatches.length, 1);
    assert.equal(f.writes.filter(t => t === 'tv_video_orders').length, 2);
  });

  it('rejects a partial legacy run for a whole canvas request', async () => {
    const f = fixture(null);
    assert.equal((await f.run('a')).status, 202);
    assert.equal((await f.run()).status, 409);
    assert.deepEqual(f.rows.map(j => j.nodeId), ['a']);
    assert.equal(f.dispatches.length, 1);
  });

  it('stages only the ready downstream editor once for a legacy single-node confirmation', async () => {
    const f = fixture('a', [], true);
    const first = await f.run('a');
    assert.equal(first.status, 202);
    const body = await first.json() as { jobs: { nodeId: string }[] };
    assert.deepEqual(body.jobs.map(j => j.nodeId), ['a']);
    assert.deepEqual(f.rows.map(j => j.nodeId), ['a', 'e']);
    assert.deepEqual(f.steps.map(({ nodeId, modality, parents }) => ({ nodeId, modality, parents })), [
      { nodeId: 'a', modality: 'video', parents: [] },
      { nodeId: 'e', modality: 'editor', parents: ['a'] },
    ]);
    const repeats = await Promise.all(Array.from({ length: 8 }, () => f.run('a')));
    for (const response of repeats) {
      assert.equal(response.status, 202);
      assert.deepEqual(await response.json(), body);
    }
    assert.equal((await f.run('other')).status, 409);
    assert.deepEqual(f.enqueued, [f.rows[0].id]);
    assert.deepEqual(f.writes, ['tv_dag_runs', 'tv_jobs', 'tv_video_orders', 'tv_jobs', 'tv_video_orders']);
  });

  for (const batch of [false, true]) {
    it(`stages all interactive outputs once via generate-${batch ? 'batch' : 'node'} and waits for the video group`, async () => {
      const selected = batch ? ['a', 'b'] : ['a'];
      const staged = batch ? ['a', 'b', 'a', 'a', 'e'] : ['a', 'a', 'a', 'e'];
      const f = fixture(batch ? 'subset:a,b' : 'a', staged, true, 3);
      const first = await f.story(...selected);
      assert.equal(first.status, 202);
      assert.deepEqual((await first.json() as { jobs: unknown[] }).jobs, f.rows);
      assert.deepEqual(f.orders.map(o => o.job_id).sort(), f.rows.map(j => j.id).sort());
      assert.equal(new Set(f.inserts.map(args => args[6])).size, staged.length);
      assert.deepEqual(f.inserts.filter(args => args[3] === 'a').map(args => args[12]),
        [null, 'user_confirmed_regenerate', 'user_confirmed_regenerate']);
      assert.deepEqual(f.steps.map(s => s.nodeId), [...selected, 'e']);
      assert.deepEqual(f.steps.at(-1)?.parents, ['a']);
      assert.equal(f.orders.at(-1)?.modality, 'editor');
      assert.deepEqual(f.enqueued, f.rows.filter(j => j.nodeId !== 'e').map(j => j.id));
      const replay = await f.story('a');
      assert.equal(replay.status, 202);
      assert.deepEqual((await replay.json() as { jobs: unknown[] }).jobs, f.rows);
      assert.equal(f.inserts.length, staged.length);
      assert.equal(f.dispatches.length, 1);
    });
  }

  it('rejects interactive output counts that differ from the confirmation before staging any orders', async () => {
    for (const staged of [
      ['a', 'b', 'e'], ['a', 'a', 'a', 'b', 'e'], ['a', 'b', 'b', 'e'],
      ['a', 'a', 'e'], ['a', 'a', 'b'], ['a', 'a', 'b', 'e', 'c'], ['a', 'a', 'b', 'e', 'other'],
    ]) {
      const f = fixture('subset:a,b', staged, true, 2);
      const response = await f.story('a', 'b');
      assert.equal(response.status, 409, staged.join(','));
      assert.deepEqual(await response.json(), { error: 'batch_mismatch' });
      assert.deepEqual(f.writes, []);
      assert.deepEqual(f.dispatches, []);
    }
  });

  it('never fills partial interactive orders or stages a group with a non-queued sibling', async () => {
    for (const partial of [true, false]) {
      const f = fixture('a', ['a', 'a'], false, 2);
      if (partial) f.orders.push({ job_id: f.rows[0].id, node_id: 'a', modality: 'video' });
      else f.rows[1].status = 'running';
      assert.equal((await f.story('a')).status, 409);
      assert.deepEqual(f.writes, []);
      assert.deepEqual(f.dispatches, []);
    }
  });

  it('returns the existing interactive run snapshot on a single-scene replay', async () => {
    const f = fixture('subset:a,b', ['a', 'b']);
    f.orders.push(...f.rows.map(j => ({ job_id: j.id, node_id: j.nodeId, modality: 'video' })));
    const response = await f.story('b');
    assert.equal(response.status, 202);
    assert.deepEqual((await response.json() as { jobs: unknown[] }).jobs, f.rows);
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.dispatches, []);
  });

  it('allows explicit and automatic editor nodes, never an unrelated editor', async () => {
    for (const scope of ['e', 'a', 'subset:a,b', null]) {
      const f = fixture(scope, [], true);
      assert.equal((await f.run('e')).status, 202);
      if (scope) assert.equal((await f.run('other')).status, 409);
    }
    const f = fixture('a', ['a', 'e', 'other'], true);
    f.orders.push({ job_id: 'prior-1', node_id: 'e', modality: 'editor' });
    f.canvas.revision = '2';
    assert.equal((await f.run('e')).status, 202);
    assert.equal((await f.run('other')).status, 409);
    assert.deepEqual(f.writes, []);
  });

  it('permits interactive singles and batches with an editor but rejects missing or extra paid jobs', async () => {
    for (const ids of [['a'], ['a', 'b']]) {
      const scope = ids.length === 1 ? 'a' : 'subset:a,b';
      const f = fixture(scope, [...ids, 'e'], true);
      assert.equal((await f.story(...ids)).status, 202);
      assert.deepEqual(f.writes, [...ids, 'e'].map(() => 'tv_video_orders'));
      for (const staged of [[...ids, 'e', 'c'], [...ids, 'other'], [...ids.slice(1), 'e']]) {
        const bad = fixture(scope, staged, true);
        assert.equal((await bad.story(...ids)).status, 409);
        assert.deepEqual(bad.writes, []);
      }
    }
  });

  it('locks the canvas before the confirmation and reads existing interactive orders without dispatch', async () => {
    const f = fixture('a', ['a']);
    f.orders.push({ job_id: 'prior-0', node_id: 'a', modality: 'video' });
    assert.equal((await f.story('a')).status, 202);
    assert.deepEqual(f.locks, ['canvas', 'quote']);
    f.canvas.revision = '2';
    assert.equal((await f.story('a')).status, 202);
    const extra = fixture('a', ['a', 'b']);
    extra.orders.push(...extra.rows.map(j => ({ job_id: j.id, node_id: j.nodeId, modality: 'video' })));
    assert.equal((await extra.story('a')).status, 409);
    assert.deepEqual(f.dispatches, []);
    assert.deepEqual(f.writes, []);
  });

  it('limits interactive orders to the confirmed single node, subset or full batch', async () => {
    for (const [scope, nodes] of [['a', ['a']], ['subset:a,b', ['a', 'b']], [null, ['a', 'b', 'c']]] as const) {
      const f = fixture(scope, [...nodes]);
      if (scope) {
        assert.equal((await f.story('c')).status, 409);
        assert.equal((await f.story('a', 'c')).status, 409);
        assert.deepEqual(f.writes, []);
      }
      assert.equal((await f.story(...nodes)).status, 202);
      assert.deepEqual(f.writes, nodes.map(() => 'tv_video_orders'));
    }
  });
});

describe('OpenTV Cloud Routes Integration (T1-02, T1-04, T1-05, T1-06, T1-08)', () => {
  it('T1-02 + T1-05 + T1-08: mounts all 15+ project-scoped interactive endpoints without hijacking /projects/:project or /projects/templates, updates project aspectRatio, defaults Canvas N, and serves Sculta presets', async () => {
    const stories = new Map<string, { project_id: string; story_id: string; draft: Record<string, unknown> }>();
    const canvasesByProject = new Map<string, Array<{ id: string; graph: Record<string, unknown>; nodePositions: Record<string, unknown>; revision: string }>>([
      ['p1', [{ id: 'c1', graph: { name: 'Canvas 1', nodes: [{ id: 'n1', type: 'image', data: { label: 'Opening', prompt: 'Rain' } }], edges: [] }, nodePositions: {}, revision: '1' }]],
    ]);
    const releases = new Map<string, Array<{ release_id: string; published_at: Date; revoked_at: Date | null; snapshot: Record<string, unknown> }>>();
    let projectTitle = 'Neon Drama';
    let deletedProjectId: string | null = null;
    let updatedAspectRatio: string | null = null;

    const fakeStorage = {
      async signGet(key: string) {
        return `https://signed.example.test/${encodeURIComponent(key)}`;
      },
    } as unknown as Storage;

    const client = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects p')) {
          return String(params[1]) === 'p1'
            ? { rows: [{ owner_member_id: 'mem-1', visibility: 'team' }], rowCount: 1 }
            : { rows: [], rowCount: 0 };
        }
        if (sql.includes('SELECT project_id AS id, title, title AS name') && sql.includes('FROM tv_projects')) {
          const projectId = String(params[1]);
          if (projectId !== 'p1') return { rows: [], rowCount: 0 };
          return { rows: [{ id: 'p1', title: projectTitle, name: projectTitle, createdAt: '2026-12-21T00:00:00.000Z' }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_projects') && sql.includes('SET')) {
          if (String(params[1]) !== 'p1') return { rows: [], rowCount: 0 };
          if (typeof params[2] === 'string' && params[2].length > 0 && !sql.includes('SET active_canvas_id')) {
            projectTitle = params[2];
          }
          if (typeof params[3] === 'string' && params[3].length > 0) {
            updatedAspectRatio = params[3];
          }
          return {
            rows: [
              {
                id: String(params[1]),
                title: projectTitle,
                name: projectTitle,
                activeCanvasId: null,
                aspectRatio: updatedAspectRatio || '16:9',
                kind: null,
                createdAt: '2026-12-21T00:00:00.000Z',
              },
            ],
            rowCount: 1,
          };
        }
        if (sql.includes('UPDATE tv_canvases') && sql.includes("'{aspectRatio}'")) {
          updatedAspectRatio = String(params[2]);
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_canvases SET graph=jsonb_set(graph,\'{nodes}\'')) {
          const list = canvasesByProject.get(String(params[1])) ?? [];
          const addedNode = params[3] as Record<string, unknown>;
          if (list[0]) {
            const nodes = Array.isArray(list[0].graph.nodes) ? [...(list[0].graph.nodes as unknown[])] : [];
            nodes.push(addedNode);
            list[0].graph = { ...list[0].graph, nodes };
          }
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return String(params[1]) === 'p1'
            ? { rows: [{ owner_member_id: 'mem-1', visibility: 'team' }], rowCount: 1 }
            : { rows: [], rowCount: 0 };
        }
        if ((sql.includes('SELECT 1 FROM tv_projects') || sql.includes('SELECT owner_member_id FROM tv_projects')) && sql.includes('FOR UPDATE')) {
          return String(params[1]) === 'p1'
            ? { rows: [{ '?column?': 1, owner_member_id: 'mem-1' }], rowCount: 1 }
            : { rows: [], rowCount: 0 };
        }
        if (sql.includes('UPDATE tv_upload_sessions')) return { rows: [], rowCount: 0 };
        if (sql.includes('DELETE FROM tv_projects')) {
          deletedProjectId = String(params[1]);
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT graph FROM tv_canvases WHERE workspace_id = $1 AND project_id = $2')) {
          const list = canvasesByProject.get(String(params[1])) ?? [];
          return { rows: list.map(item => ({ graph: item.graph })), rowCount: list.length };
        }
        if (sql.includes('INSERT INTO tv_canvases')) {
          const projectId = String(params[1]);
          const canvasId = String(params[2]);
          const graph = params[3] as Record<string, unknown>;
          const nodePositions = (params[4] ?? {}) as Record<string, unknown>;
          const list = canvasesByProject.get(projectId) ?? [];
          const created = { id: canvasId, graph, nodePositions, revision: '1' };
          list.push(created);
          canvasesByProject.set(projectId, list);
          return { rows: [created], rowCount: 1 };
        }
        if (sql.includes('SELECT canvas_id,graph,revision FROM tv_canvases') || sql.includes('SELECT canvas_id, graph, revision::text FROM tv_canvases')) {
          const list = canvasesByProject.get(String(params[1])) ?? [];
          const found = list[0];
          return found ? { rows: [{ canvas_id: found.id, graph: found.graph, revision: found.revision }], rowCount: 1 } : { rows: [], rowCount: 0 };
        }
        if (sql.includes('UPDATE tv_canvases SET graph=$4')) {
          const list = canvasesByProject.get(String(params[1])) ?? [];
          if (list[0]) {
            list[0].graph = params[3] as Record<string, unknown>;
            list[0].revision = String(Number(list[0].revision) + 1);
          }
          return { rows: [{ revision: list[0]?.revision ?? '2' }], rowCount: 1 };
        }
        if (sql.includes('SELECT 1 FROM tv_canvases')) {
          return { rows: [{ '?column?': 1 }], rowCount: 1 };
        }
        if (sql.includes('SELECT p.title, s.story_id, s.project_id, s.draft FROM tv_projects p')) {
          const projectFilter = params[1] as string | undefined;
          if (projectFilter && projectFilter !== 'p1') return { rows: [], rowCount: 0 };
          const matching = [...stories.values()].filter(s => !projectFilter || s.project_id === projectFilter);
          if (matching.length === 0) {
            return { rows: [{ title: projectTitle, story_id: null, project_id: 'p1', draft: null }], rowCount: 1 };
          }
          return {
            rows: matching.map(s => ({ title: projectTitle, story_id: s.story_id, project_id: s.project_id, draft: s.draft })),
            rowCount: matching.length,
          };
        }
        if (sql.includes('FROM tv_interactive_stories') && sql.includes('story_id=$2')) {
          const storyId = String(params[1]);
          const projectId = params[2] as string | undefined;
          const row = stories.get(storyId);
          if (!row || (projectId && row.project_id !== projectId)) return { rows: [], rowCount: 0 };
          return { rows: [{ ...row, owner_member_id: 'mem-1' }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_interactive_stories')) {
          const projectId = String(params[1]);
          const storyId = String(params[2]);
          const draft = params[3] as Record<string, unknown>;
          stories.set(storyId, { project_id: projectId, story_id: storyId, draft });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_interactive_stories SET draft=$4')) {
          const projectId = String(params[1]);
          const storyId = String(params[2]);
          const draft = params[3] as Record<string, unknown>;
          const existing = stories.get(storyId);
          if (!existing || existing.project_id !== projectId) return { rows: [], rowCount: 0 };
          stories.set(storyId, { project_id: projectId, story_id: storyId, draft });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('DELETE FROM tv_interactive_stories')) {
          stories.delete(String(params[1]));
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_interactive_releases')) {
          const storyId = String(params[1]);
          const releaseId = String(params[2]);
          const snapshot = params[3] as Record<string, unknown>;
          const now = new Date();
          const list = releases.get(storyId) ?? [];
          list.unshift({ release_id: releaseId, published_at: now, revoked_at: null, snapshot });
          releases.set(storyId, list);
          return { rows: [{ published_at: now }], rowCount: 1 };
        }
        if (sql.includes('SELECT release_id, published_at, revoked_at')) {
          const list = releases.get(String(params[1])) ?? [];
          return {
            rows: list.map(r => ({
              release_id: r.release_id,
              published_at: r.published_at,
              revoked_at: r.revoked_at,
              revision: r.snapshot.revision,
              version: 1,
            })),
            rowCount: list.length,
          };
        }
        if (sql.includes('UPDATE tv_interactive_releases SET revoked_at')) {
          const storyId = String(params[1]);
          const list = releases.get(storyId) ?? [];
          const revoked: Array<{ release_id: string }> = [];
          for (const entry of list) {
            if (!entry.revoked_at) {
              entry.revoked_at = new Date();
              revoked.push({ release_id: entry.release_id });
            }
          }
          return { rows: revoked, rowCount: revoked.length };
        }
        if (sql.includes('DELETE FROM tv_project_assets')) return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT 1')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };

    const db = {
      query: client.query.bind(client),
      connect: async () => client,
    } as unknown as Pool;
    stores.set(db, fakeStorage);

    const app = withActor(new Hono<CloudEnv>());
    // Exact route mounting order from server/cloud/routes/index.ts
    app.route(cloudPrefix + '/projects/:project/interactive', projectInteractive(db, 'https://preview.example.test'));
    app.route(cloudPrefix + '/projects', projects(db, async () => new Response('offline', { status: 503 })));
    app.route(cloudPrefix + '/interactive', interactive(db, 'https://preview.example.test'));

    // Verify zero hijacking of /projects/:project and /projects/templates
    const getProjRes = await app.request(cloudPrefix + '/projects/p1');
    assert.equal(getProjRes.status, 200);
    assert.equal(((await getProjRes.json()) as { project: { id: string } }).project.id, 'p1');

    const getTemplatesRes = await app.request(cloudPrefix + '/projects/templates');
    assert.equal(getTemplatesRes.status, 200);
    const tplBody = (await getTemplatesRes.json()) as { templates: Array<{ id: string }> };
    assert.ok(tplBody.templates.some(t => t.id === 'tpl-short-drama-9x16'));

    const patchAspectRes = await app.request(cloudPrefix + '/projects/p1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ aspectRatio: '16:9' }),
    });
    assert.equal(patchAspectRes.status, 200);
    assert.equal(updatedAspectRatio, '16:9');

    // T1-08: POST /projects/:project/canvases assigns readable Canvas N when name is omitted
    const newCanvasRes = await app.request(cloudPrefix + '/projects/p1/canvases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ graph: { nodes: [], edges: [] } }),
    });
    assert.equal(newCanvasRes.status, 201);
    const newCanvasBody = (await newCanvasRes.json()) as { id: string; graph: { name?: string } };
    assert.equal(newCanvasBody.graph.name, 'Canvas 2');

    // T1-02: Exercise all project-scoped interactive sub-endpoints 1:1 with frontend api/interactive.ts
    const base = `${cloudPrefix}/projects/p1/interactive`;

    // 1. GET /projects/:project/interactive
    const listRes = await app.request(base);
    assert.equal(listRes.status, 200);
    assert.deepEqual(((await listRes.json()) as { stories: unknown[] }).stories, []);

    // 2. POST /projects/:project/interactive (create from template)
    const createRes = await app.request(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'template', templateId: 'fork-road', title: 'Fork Road Test' }),
    });
    assert.equal(createRes.status, 201);
    let currentStory = ((await createRes.json()) as { story: InteractiveStoryDocument }).story;
    assert.equal(currentStory.projectId, 'p1');
    const storyBase = `${base}/${encodeURIComponent(currentStory.id)}`;
    const firstNodeId = currentStory.nodes[0].id;

    // 3. POST /projects/:project/interactive/import-canvas
    const importCanvasRes = await app.request(`${base}/import-canvas`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c1', title: 'From Canvas' }),
    });
    assert.equal(importCanvasRes.status, 201);

    // 4. POST /projects/:project/interactive/import-manifest
    const importManifestRes = await app.request(`${base}/import-manifest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'From Manifest',
        manifest: currentStory,
      }),
    });
    assert.equal(importManifestRes.status, 201);

    // 5. GET /projects/:project/interactive/:story
    const getStoryRes = await app.request(storyBase);
    assert.equal(getStoryRes.status, 200);
    currentStory = ((await getStoryRes.json()) as { story: InteractiveStoryDocument }).story;

    // 6. PUT /projects/:project/interactive/:story
    const putStoryRes = await app.request(storyBase, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ story: { ...currentStory, title: 'Fork Road Saved' } }),
    });
    assert.equal(putStoryRes.status, 200);
    currentStory = ((await putStoryRes.json()) as { story: InteractiveStoryDocument }).story;
    assert.equal(currentStory.title, 'Fork Road Saved');

    // 7. POST /:story/swap-media
    const swapRes = await app.request(`${storyBase}/swap-media`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        nodeId: firstNodeId,
        media: { kind: 'placeholder', durationMs: 6000, placeholderConfirmed: true },
      }),
    });
    assert.equal(swapRes.status, 200);

    // 8. POST /:story/revert-media
    const revertRes = await app.request(`${storyBase}/revert-media`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nodeId: firstNodeId }),
    });
    assert.equal(revertRes.status, 200);

    // 9. POST /:story/fix-timing
    const fixTimingRes = await app.request(`${storyBase}/fix-timing`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nodeId: firstNodeId }),
    });
    assert.equal(fixTimingRes.status, 200);

    // 10. POST /:story/canvas-link
    const linkRes = await app.request(`${storyBase}/canvas-link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nodeId: firstNodeId, canvasId: 'c1' }),
    });
    assert.equal(linkRes.status, 200);

    // 11. POST /:story/canvas-sync
    const syncRes = await app.request(`${storyBase}/canvas-sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nodeId: firstNodeId }),
    });
    assert.equal(syncRes.status, 200);

    // 12. POST /:story/validate
    const validateRes = await app.request(`${storyBase}/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(validateRes.status, 200);

    // 13. POST /:story/simulate
    const simulateRes = await app.request(`${storyBase}/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(simulateRes.status, 200);

    // 14. POST /:story/export
    const exportRes = await app.request(`${storyBase}/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'html', allowPlaceholders: true }),
    });
    assert.equal(exportRes.status, 200);

    // 15. GET/POST/DELETE /:story/share
    const publishRes = await app.request(`${storyBase}/share`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ allowPlaceholders: true }),
    });
    assert.equal(publishRes.status, 201);

    const shareStatusRes = await app.request(`${storyBase}/share`);
    assert.equal(shareStatusRes.status, 200);
    assert.ok(((await shareStatusRes.json()) as { active: unknown }).active);

    const unpublishRes = await app.request(`${storyBase}/share`, { method: 'DELETE' });
    assert.equal(unpublishRes.status, 200);

    // 16-18. POST /:story/generate-node, generate-batch, render-videos (all routed properly, never 404)
    const genNodeRes = await app.request(`${storyBase}/generate-node`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nodeId: firstNodeId, target: 'video' }),
    });
    assert.equal(genNodeRes.status, 402);

    const genBatchRes = await app.request(`${storyBase}/generate-batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target: 'video' }),
    });
    assert.equal(genBatchRes.status, 402);

    const renderRes = await app.request(`${storyBase}/render-videos`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(renderRes.status, 422);

    // 19. DELETE /:story
    const delStoryRes = await app.request(storyBase, { method: 'DELETE' });
    assert.equal(delStoryRes.status, 200);

    // Verify DELETE /projects/p1 still reaches projects(db) without being hijacked
    const delProjRes = await app.request(cloudPrefix + '/projects/p1', { method: 'DELETE' });
    assert.equal(delProjRes.status, 204);
    assert.equal(deletedProjectId, 'p1');
  });

  it('T1-04: pilot/quotes.ts supports subset quote preview/confirm/retake and pilot/media.ts passes through AMR 4xx business errors', async () => {
    const graphText = JSON.stringify({
      nodes: [
        { id: 'shot-1', type: 'video', data: { model: 'happywan-i2v', durationSec: 5 } },
        { id: 'shot-2', type: 'video', data: { model: 'happywan-i2v', durationSec: 2 } },
        { id: 'shot-3', type: 'video', data: { model: 'happywan-i2v', durationSec: 4 } },
      ],
      edges: [],
    });
    let persistedNodeId: string | null = null;
    const confirmedRuns = new Set<string>();
    const insertedJobNodeIds: string[] = [];

    const client = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: TEST_ACTOR.memberId, visibility: 'team' }], rowCount: 1 };
        }
        if (sql.includes('SELECT graph::text, revision::text FROM tv_canvases')) {
          return { rows: [{ graph: graphText, revision: '1' }], rowCount: 1 };
        }
        if (sql.includes('SELECT auth_user_id FROM tv_auth_sessions')) {
          return { rows: [{ auth_user_id: 'auth-u-1' }], rowCount: 1 };
        }
        if (sql.includes('SELECT 1 FROM tv_canvases c') && sql.includes('JOIN tv_auth_sessions s')) {
          return { rows: [{ '?column?': 1 }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_quote_confirmations')) {
          persistedNodeId = (params[9] as string | null) ?? null;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT 1 FROM tv_quote_confirmations')) {
          return { rows: [{ '?column?': 1 }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_dag_runs')) {
          const runId = String(params[3]);
          if (confirmedRuns.has(runId)) return { rows: [], rowCount: 0 };
          confirmedRuns.add(runId);
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_jobs')) {
          const nodeIds = params[4] as string[];
          insertedJobNodeIds.push(...nodeIds);
          return { rows: [], rowCount: nodeIds.length };
        }
        if (sql.includes('UPDATE tv_quote_confirmations SET reserved_cost')) {
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const db = { query: client.query.bind(client), connect: async () => client } as unknown as Pool;
    const amrStub = {
      async membership() {
        return TEST_ACTOR;
      },
    } as unknown as Amr;
    const mediaStub = {
      async models() {
        return [];
      },
      async catalog() {
        return [];
      },
      async estimate(_actor: WorkspaceActor, data: unknown) {
        const dur = Number((data as { durationSec?: number }).durationSec ?? 5);
        return BigInt(dur * 20);
      },
    };

    const app = withActor(new Hono<CloudEnv>(), 'browser-session-cookie');
    app.route('/', quotes(db, amrStub, mediaStub, 'quote-secret'));

    // Preview proper subset ['shot-2', 'shot-1']
    const previewRes = await app.request('/projects/p1/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-sub',
        nodeIds: ['shot-2', 'shot-1'],
      }),
    });
    assert.equal(previewRes.status, 200);
    const card = (await previewRes.json()) as { quoteId: string; nodeId?: string; nodeIds?: string[]; baselineCost: string };
    assert.equal(card.nodeId, undefined, 'subset quote card must never leak internal subset:... scope in nodeId');
    assert.deepEqual(card.nodeIds, ['shot-1', 'shot-2']);
    assert.equal(card.baselineCost, '140');

    // Tampered subset on confirm -> 409 QUOTE_CHANGED
    const tamperConfirmRes = await app.request(`/projects/p1/quote-confirmations/${card.quoteId}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-sub',
        nodeIds: ['shot-1', 'shot-3'],
      }),
    });
    assert.equal(tamperConfirmRes.status, 409);

    // Matching subset confirm -> 200, persists subset:shot-1,shot-2 in tv_quote_confirmations.node_id
    const confirmRes = await app.request(`/projects/p1/quote-confirmations/${card.quoteId}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-sub',
        nodeIds: ['shot-1', 'shot-2'],
      }),
    });
    assert.equal(confirmRes.status, 200);
    assert.equal(persistedNodeId, 'subset:shot-1,shot-2');
    assert.deepEqual(insertedJobNodeIds, ['shot-1', 'shot-2']);

    // Retake outside subset -> 400 INVALID_RETAKE
    const badRetakeRes = await app.request(`/projects/p1/quote-confirmations/${card.quoteId}/retakes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-sub',
        nodeIds: ['shot-1', 'shot-2'],
        requestId: 'retake-out',
        targetNodeId: 'shot-3',
      }),
    });
    assert.equal(badRetakeRes.status, 400);

    // Retake inside subset -> 200
    const okRetakeRes = await app.request(`/projects/p1/quote-confirmations/${card.quoteId}/retakes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-sub',
        nodeIds: ['shot-1', 'shot-2'],
        requestId: 'retake-in',
        targetNodeId: 'shot-2',
      }),
    });
    assert.equal(okRetakeRes.status, 200);

    // Direct pilot/media.ts verification: 4xx preserved & sanitized, 5xx -> 503 MEDIA_UNAVAILABLE
    const amrEnv = { AMR_API_INTERNAL_URL: 'https://amr.internal.test', AMR_INTERNAL_TOKEN: 'tok' };
    const media422 = pilotMedia(amrEnv, async () =>
      new Response(JSON.stringify({ code: 'invalid_resolution', message: '4K unsupported for model at https://internal.local/x' }), {
        status: 422,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await assert.rejects(
      () => media422.estimate(TEST_ACTOR, { model: 'happywan-i2v', resolution: '4K' }),
      (err: unknown) => {
        assert.ok(err instanceof Denied);
        assert.equal(err.status, 422);
        assert.equal(err.message, 'INVALID_RESOLUTION');
        assert.doesNotMatch(err.detail ?? '', /internal\.local/);
        return true;
      },
    );

    const media500 = pilotMedia(amrEnv, async () => new Response('upstream boom', { status: 500 }));
    await assert.rejects(
      () => media500.estimate(TEST_ACTOR, { model: 'happywan-i2v' }),
      (err: unknown) => err instanceof Denied && err.status === 503 && err.message === 'MEDIA_UNAVAILABLE',
    );
  });

  it('T1-07b: whole-canvas quote confirmation excludes director nodes in built-in tpl-short-drama-9x16', async () => {
    const { BUILTIN_WORKFLOW_TEMPLATES } = await import('../../../../../packages/opentv-shared/builtin-workflow-templates.ts');
    const { adaptWorkflowTemplateForCloud } = await import('../pilot/media.ts');
    const tpl = BUILTIN_WORKFLOW_TEMPLATES.find((t) => t.id === 'tpl-short-drama-9x16');
    assert.ok(tpl, 'tpl-short-drama-9x16 must exist');
    const adapted = adaptWorkflowTemplateForCloud(tpl, []);
    const graphText = JSON.stringify({ nodes: adapted.nodes, edges: adapted.edges });
    const queuedNodes: string[] = [];
    const stagedNodes: string[] = [];

    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('FROM tv_canvases c') && sql.includes('JOIN tv_auth_sessions')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
        if (sql.includes('INSERT INTO tv_quote_confirmations')) return { rows: [], rowCount: 1 };
        if (sql.includes('SELECT 1 FROM tv_quote_confirmations')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
        if (sql.includes('INSERT INTO tv_dag_runs')) return { rows: [], rowCount: 1 };
        if (sql.includes('INSERT INTO tv_jobs')) {
          queuedNodes.push(...(params[4] as string[]));
          return { rows: [], rowCount: (params[4] as string[]).length };
        }
        if (sql.includes('SELECT job_id, node_id FROM tv_jobs')) {
          return { rows: queuedNodes.map((n, i) => ({ job_id: `job-${i}`, node_id: n })), rowCount: queuedNodes.length };
        }
        if (sql.includes('SELECT COALESCE(max(order_seq)')) return { rows: [{ seq: '0' }], rowCount: 1 };
        if (sql.includes('INSERT INTO tv_video_orders')) {
          stagedNodes.push(String(params[3]));
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT 1 FROM tv_dag_runs')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
        if (sql.includes('FROM tv_jobs j JOIN tv_dag_runs r')) {
          return {
            rows: queuedNodes.map((n, i) => ({
              id: `job-${i}`,
              runId: 'r1',
              projectId: 'p1',
              canvasId: 'c1',
              nodeId: n,
              status: 'queued',
            })),
            rowCount: queuedNodes.length,
          };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const db = {
      async connect() {
        return mockClient;
      },
      async query(sql: string) {
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: TEST_ACTOR.memberId, visibility: 'team' }], rowCount: 1 };
        }
        if (sql.includes('SELECT graph::text, revision::text FROM tv_canvases')) {
          return { rows: [{ graph: graphText, revision: '1' }], rowCount: 1 };
        }
        if (sql.includes('SELECT auth_user_id FROM tv_auth_sessions')) {
          return { rows: [{ auth_user_id: 'auth-u-1' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
    } as unknown as Pool;
    const amrStub = {
      async membership() {
        return TEST_ACTOR;
      },
    } as unknown as Amr;
    const mediaStub = {
      async models() {
        return [];
      },
      async catalog() {
        return pilotMedia({ AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'tok' },
          async () => Response.json({ models: [{ model: 'byteplus-tts-2', kind: 'audio_speech', voices: ['catalog-voice'] }] })
        ).catalog(TEST_ACTOR);
      },
      async estimate() {
        return 10n;
      },
    };
    let savedPlanSteps = 0;
    const busStub = {
      async save(_ws: string, _run: string, plan: { steps: { nodeId: string; body: string }[] }) {
        savedPlanSteps = plan.steps.length;
        assert.equal(JSON.parse(plan.steps.find(step => step.nodeId === 'n-tts-1')!.body).voice, 'catalog-voice');
      },
      async load() {
        return { sessionHash: 's', steps: [] };
      },
      async enqueue() {},
      queue: { async remove() {} },
      client: { async publish() {} },
    };

    const app = withActor(new Hono<CloudEnv>(), 'browser-session-cookie');
    app.route('/', quotes(db, amrStub, mediaStub, 'quote-secret', () => busStub as never));

    const previewRes = await app.request('/projects/p1/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c1', expectedRevision: '1', batchId: 'b-tpl' }),
    });
    assert.equal(previewRes.status, 200);
    const card = (await previewRes.json()) as { quoteId: string; pricedNodeIds: string[] };
    assert.ok(!card.pricedNodeIds.includes('n-director'), 'director node must be excluded from whole-canvas quote');
    assert.ok(card.pricedNodeIds.length > 0, 'template must still price real media generation nodes');

    const confirmRes = await app.request(`/projects/p1/quote-confirmations/${card.quoteId}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c1', expectedRevision: '1', batchId: 'b-tpl' }),
    });
    assert.equal(confirmRes.status, 200);
    assert.ok(!stagedNodes.includes('n-director'), 'director node must not be staged as a generation order');
    assert.ok(stagedNodes.includes('n-editor'), 'wired editor node must be staged as a 0-credit final stitch step');
    assert.equal(savedPlanSteps, card.pricedNodeIds.length + 1);

    // Scoped incremental / Run-From-Here quote with [priced video node, renderable editor node]
    queuedNodes.length = 0;
    stagedNodes.length = 0;
    let scopedSteps: Array<{ nodeId: string; parents: string[]; body: string }> = [];
    const origSave = busStub.save;
    busStub.save = async (_ws: string, _run: string, plan: { steps: Array<{ nodeId: string; parents: string[]; body: string }> }) => {
      scopedSteps = plan.steps;
    };
    const firstVideoNode = adapted.nodes.find((n) => n.type === 'video' && typeof n.data.model === 'string')!;
    assert.ok(firstVideoNode, 'adapted template must contain a priced video node');
    const scopedPreviewRes = await app.request('/projects/p1/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-scoped-editor',
        nodeIds: [firstVideoNode.id, 'n-editor'],
      }),
    });
    assert.equal(scopedPreviewRes.status, 200);
    const scopedCard = (await scopedPreviewRes.json()) as {
      quoteId: string;
      baselineCost: string;
      nodeId?: string;
      nodeIds?: string[];
      pricedNodeIds: string[];
    };
    assert.equal(scopedCard.baselineCost, '10', 'only the priced video node incurs credit cost; editor is 0 credits');
    assert.deepEqual(scopedCard.pricedNodeIds, [firstVideoNode.id]);
    assert.equal(
      scopedCard.nodeId,
      firstVideoNode.id,
      'canonical billable quote scope excludes non-billable editor to match internal preview/produce (OPEND-8556)',
    );

    const scopedConfirmRes = await app.request(`/projects/p1/quote-confirmations/${scopedCard.quoteId}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-scoped-editor',
        nodeIds: [firstVideoNode.id, 'n-editor'],
      }),
    });
    assert.equal(scopedConfirmRes.status, 200);
    assert.deepEqual(queuedNodes, [firstVideoNode.id, 'n-editor']);
    assert.deepEqual(stagedNodes, [firstVideoNode.id, 'n-editor']);
    const editorStep = scopedSteps.find((s) => s.nodeId === 'n-editor');
    assert.ok(editorStep, 'scoped run must include n-editor in DAG plan');
    assert.deepEqual(editorStep!.parents, [firstVideoNode.id], 'n-editor must wait on the newly queued clip before stitching');
    busStub.save = origSave;
  });

  it('T1-08: generation SSE stream emits graceful event: reconnect before expiry', async () => {
    class FakeSubscriber extends EventEmitter {
      async psubscribe() {}
      disconnect() {}
    }
    const fakeBus = {
      client: {
        duplicate: () => new FakeSubscriber(),
      },
    } as unknown as Transport;

    const genApp = withActor(new Hono<CloudEnv>());
    const sseDb = {
      async query(sql: string) {
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: TEST_ACTOR.memberId, visibility: 'team' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
    } as unknown as Pool;
    genApp.route('/generation', generation(sseDb, fakeBus, { sseMaxLifetimeMs: 25, sseHeartbeatMs: 1000 }));

    const sseRes = await genApp.request('/generation/events?projectId=p1');
    assert.equal(sseRes.status, 200);
    const sseText = await sseRes.text();
    assert.match(sseText, /: connected/);
    assert.match(sseText, /event: reconnect/);
    assert.match(sseText, /"type":"reconnect"/);
    assert.match(sseText, /retry: 1000/);
  });

  it('T1-08b: team workspace SSE /events filters out private project, unowned adapt-studio, unscoped, and downgraded events', async () => {
    const teamActor = {
      ...TEST_ACTOR,
      workspaceId: 'ws-team-sse',
      workspaceType: 'team' as const,
      memberId: 'mem-teammate',
      appUserId: 'usr-teammate',
      role: 'editor' as const,
      writable: true,
    };
    const projectMeta = new Map<string, { owner_member_id: string; visibility: 'private' | 'team' }>([
      ['priv-other', { owner_member_id: 'mem-owner', visibility: 'private' }],
      ['team-shared', { owner_member_id: 'mem-owner', visibility: 'team' }],
      ['priv-mine', { owner_member_id: 'mem-teammate', visibility: 'private' }],
    ]);
    const jobOwners = new Map<string, string>([
      ['job-other-adapt', 'mem-owner'],
      ['job-my-adapt', 'mem-teammate'],
    ]);
    const sseDb = {
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          const row = projectMeta.get(String(params[1]));
          const wsType = String(params[2]);
          const memberId = String(params[3]);
          const readable = row && (wsType !== 'team' || row.owner_member_id === memberId || row.visibility === 'team');
          return { rows: readable ? [row] : [], rowCount: readable ? 1 : 0 };
        }
        if (sql.includes('FROM tv_jobs WHERE workspace_id = $1 AND job_id = $2 AND amr_workspace_member_id = $3')) {
          const ok = jobOwners.get(String(params[1])) === String(params[2]);
          return { rows: ok ? [{ '?column?': 1 }] : [], rowCount: ok ? 1 : 0 };
        }
        return { rows: [], rowCount: 0 };
      },
    } as unknown as Pool;

    let activeSubscriber: EventEmitter | null = null;
    class ControlledSubscriber extends EventEmitter {
      async psubscribe() {
        activeSubscriber = this;
        const prefix = `tv:events:ws:${teamActor.workspaceId}:`;
        setTimeout(() => {
          this.emit('pmessage', prefix + '*', prefix + 'proj:priv-other', JSON.stringify({ type: 'job:progress', projectId: 'priv-other', jobId: 'j-secret' }));
          this.emit('pmessage', prefix + '*', prefix + 'proj:team-shared', JSON.stringify({ type: 'job:progress', projectId: 'team-shared', jobId: 'j-team' }));
          this.emit('pmessage', prefix + '*', prefix + 'proj:priv-mine', JSON.stringify({ type: 'canvas:updated', projectId: 'priv-mine' }));
          this.emit('pmessage', prefix + '*', prefix + 'proj:adapt-studio', JSON.stringify({ type: 'job:progress', projectId: 'adapt-studio', jobId: 'job-other-adapt' }));
          this.emit('pmessage', prefix + '*', prefix + 'proj:adapt-studio', JSON.stringify({ type: 'job:progress', projectId: 'adapt-studio', jobId: 'job-my-adapt' }));
          this.emit('pmessage', prefix + '*', prefix + 'unscoped:topic', JSON.stringify({ type: 'internal', secret: true }));
        }, 5);
      }
      disconnect() {}
    }

    const fakeBus = { client: { duplicate: () => new ControlledSubscriber() } } as unknown as Transport;
    const genApp = new Hono<CloudEnv>();
    genApp.use('*', async (c, next) => {
      c.set('actor', teamActor);
      await next();
    });
    genApp.route('/generation', generation(sseDb, fakeBus, { sseMaxLifetimeMs: 60, sseHeartbeatMs: 1000 }));

    // 1. Workspace-wide /events stream (no projectId, as opened by CloudStudio.tsx)
    const wsRes = await genApp.request('/generation/events');
    assert.equal(wsRes.status, 200);
    const wsText = await wsRes.text();
    assert.ok(activeSubscriber);
    assert.doesNotMatch(wsText, /priv-other/);
    assert.doesNotMatch(wsText, /j-secret/);
    assert.doesNotMatch(wsText, /job-other-adapt/);
    assert.doesNotMatch(wsText, /"secret":true/);
    assert.match(wsText, /"projectId":"team-shared"/);
    assert.match(wsText, /"projectId":"priv-mine"/);
    assert.match(wsText, /"jobId":"job-my-adapt"/);

    // 2. Project-scoped /events stream blocks mid-stream team -> private visibility downgrade
    class DowngradeSubscriber extends EventEmitter {
      async psubscribe() {
        const prefix = `tv:events:ws:${teamActor.workspaceId}:`;
        setTimeout(() => {
          this.emit('pmessage', prefix + '*', prefix + 'proj:team-shared', JSON.stringify({ type: 'job:progress', projectId: 'team-shared', seq: 1 }));
        }, 5);
        setTimeout(() => {
          projectMeta.set('team-shared', { owner_member_id: 'mem-owner', visibility: 'private' });
          this.emit('pmessage', prefix + '*', prefix + 'proj:team-shared', JSON.stringify({ type: 'job:progress', projectId: 'team-shared', seq: 2 }));
        }, 25);
      }
      disconnect() {}
    }
    const downgradeApp = new Hono<CloudEnv>();
    downgradeApp.use('*', async (c, next) => {
      c.set('actor', teamActor);
      await next();
    });
    downgradeApp.route('/generation', generation(sseDb, { client: { duplicate: () => new DowngradeSubscriber() } } as unknown as Transport, { sseMaxLifetimeMs: 70, sseHeartbeatMs: 1000 }));
    const scopedRes = await downgradeApp.request('/generation/events?projectId=team-shared');
    assert.equal(scopedRes.status, 200);
    const scopedText = await scopedRes.text();
    assert.match(scopedText, /"seq":1/);
    assert.doesNotMatch(scopedText, /"seq":2/);
  });

  it('hardening: sanitizes URIs/401/5xx/truncated JSON, preserves quote reference & transitive dependencies, and validates 4:3/3:4 project aspect ratios', async () => {
    // 1. Shared sanitizeSafeText redacts postgres/redis/s3 URIs, Basic/Bearer/API keys, and internal env var names
    const cleanText = sanitizeSafeText('connect postgres://user:pass@db.internal:5432/tv redis://:pw@cache:6379 s3://bucket/k Basic abc123 sk-secret123456789 AMR_INTERNAL_TOKEN');
    assert.doesNotMatch(cleanText, /postgres:|redis:|s3:|user:pass|abc123|sk-secret|AMR_INTERNAL_TOKEN/);

    // 2. pilot/media.ts maps upstream 401 -> 503 MEDIA_UPSTREAM_AUTH_FAILED with static fallback detail (never raw upstream code/message) and drops truncated JSON fragments
    const amrEnv = { AMR_API_INTERNAL_URL: 'https://amr.internal.test', AMR_INTERNAL_TOKEN: 'tok' };
    const media401 = pilotMedia(amrEnv, async () =>
      new Response(JSON.stringify({ code: 'INVALID_INTERNAL_SECRET', message: 'bad internal token xyz' }), { status: 401, headers: { 'content-type': 'application/json' } }),
    );
    await assert.rejects(
      () => media401.estimate(TEST_ACTOR, { model: 'happywan-i2v' }),
      (err: unknown) =>
        err instanceof Denied
        && err.status === 503
        && err.message === 'MEDIA_UPSTREAM_AUTH_FAILED'
        && !String(err.detail ?? '').includes('bad internal token'),
    );
    const truncatedJson = '{"error":{"message":"' + 'x'.repeat(5000);
    const mediaTrunc = pilotMedia(amrEnv, async () =>
      new Response(truncatedJson, { status: 422, headers: { 'content-type': 'application/json' } }),
    );
    await assert.rejects(
      () => mediaTrunc.estimate(TEST_ACTOR, { model: 'happywan-i2v' }),
      (err: unknown) => err instanceof Denied && err.status === 422 && !String(err.detail ?? '').startsWith('{'),
    );
    const media500 = pilotMedia(amrEnv, async () =>
      new Response(
        JSON.stringify({ code: 'model_unpriced', message: 'No pricing rule for model at https://amr.internal/p' }),
        { status: 500, headers: { 'content-type': 'application/json' } },
      ),
    );
    await assert.rejects(
      () => media500.estimate(TEST_ACTOR, { model: 'happywan-i2v' }),
      (err: unknown) =>
        err instanceof Denied
        && err.status === 503
        && err.message === 'MEDIA_UNAVAILABLE'
        && String(err.detail ?? '').includes('MODEL_UNPRICED')
        && !String(err.detail ?? '').includes('amr.internal'),
    );

    // 3. canonicalQuoteNodeScope & parseQuoteNodeScope fail closed on nodeIds: [], non-array, malformed subset:
    assert.throws(() => canonicalQuoteNodeScope(undefined, [], ['n1']), (err: unknown) => err instanceof Denied && err.status === 400);
    assert.throws(() => canonicalQuoteNodeScope('subset:a,b', undefined, ['a', 'b']), (err: unknown) => err instanceof Denied && err.status === 400);
    assert.throws(() => parseQuoteNodeScope('subset:'), (err: unknown) => err instanceof Denied && err.status === 400);
    assert.throws(() => parseQuoteNodeScope('subset:a,,b'), (err: unknown) => err instanceof Denied && err.status === 400);

    // 4. planQuotedSteps keeps unpriced reference/director/editor nodes intact and preserves transitive A -> B -> C order
    const chainGraph = {
      nodes: [
        { id: 'txt-1', type: 'text' as const, position: { x: 0, y: 0 }, data: { nodeType: 'text' as const, status: 'idle' as const, label: 'Brief', prompt: 'Hero enters' } },
        { id: 'ref-img', type: 'image' as const, position: { x: 0, y: 0 }, data: { nodeType: 'image' as const, status: 'idle' as const, label: 'Uploaded ref', outputUrl: 'https://cdn.example/ref.png' } },
        { id: 'n-a', type: 'image' as const, position: { x: 0, y: 0 }, data: { nodeType: 'image' as const, status: 'idle' as const, label: 'A', model: 'nano-banana-3', prompt: 'Frame A' } },
        { id: 'n-b', type: 'video' as const, position: { x: 0, y: 0 }, data: { nodeType: 'video' as const, status: 'idle' as const, label: 'B', model: 'happywan', prompt: 'Clip B', durationSec: 5 } },
        { id: 'n-c', type: 'video' as const, position: { x: 0, y: 0 }, data: { nodeType: 'video' as const, status: 'idle' as const, label: 'C', model: 'happywan', prompt: 'Clip C', durationSec: 5 } },
        { id: 'ed-1', type: 'editor' as const, position: { x: 0, y: 0 }, data: { nodeType: 'editor' as const, status: 'idle' as const, label: 'Timeline' } },
      ],
      edges: [
        { id: 'e0', source: 'txt-1', target: 'n-a' },
        { id: 'e1', source: 'ref-img', target: 'n-a' },
        { id: 'e2', source: 'n-a', target: 'n-b' },
        { id: 'e3', source: 'n-b', target: 'n-c' },
        { id: 'e4', source: 'n-c', target: 'ed-1' },
      ],
    };
    const fullSteps = planQuotedSteps(chainGraph, new Set(['n-a', 'n-b', 'n-c']));
    assert.deepEqual(fullSteps.map(s => s.nodeId), ['n-a', 'n-b', 'n-c']);
    assert.deepEqual(fullSteps[0].parents, []);
    assert.deepEqual(fullSteps[1].parents, ['n-a']);
    assert.deepEqual(fullSteps[2].parents, ['n-b']);

    const subsetSteps = planQuotedSteps(chainGraph, new Set(['n-a', 'n-c']));
    assert.deepEqual(subsetSteps.map(s => s.nodeId), ['n-a', 'n-c']);
    assert.deepEqual(subsetSteps[1].parents, ['n-a'], 'subset {A, C} must retain transitive parent A via unquoted B');

    // 5. POST /generation/.../run sanitizes 503 errors without leaking raw PG/Redis URIs
    const failingGenDb = {
      async query() {
        throw new Error('ECONNREFUSED postgres://secret:pass@db.internal:5432/tv');
      },
      async connect() {
        throw new Error('ECONNREFUSED postgres://secret:pass@db.internal:5432/tv');
      },
    } as unknown as Pool;
    const genApp = withActor(new Hono<CloudEnv>());
    genApp.route('/generation', generation(failingGenDb, {} as unknown as Transport));

    const fail503 = await genApp.request('/generation/projects/p1/canvases/c1/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteId: 'q1' }),
    });
    assert.equal(fail503.status, 503);
    const body503 = (await fail503.json()) as { message?: string };
    assert.doesNotMatch(body503.message ?? '', /ECONNREFUSED|postgres|secret/);

    // 6. POST /projects preserves aspectRatio (incl. 4:3/3:4) & kind in initial canvas graph; PATCH /projects returns 404 atomically on unknown canvasId
    let insertedCanvasGraph: Record<string, unknown> | null = null;
    let projectTitleMutated = false;
    const projectTxClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('INSERT INTO tv_projects')) {
          return { rows: [{ id: 'p-16x9', title: params[3], name: params[3], createdAt: '2026-01-01T00:00:00Z' }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_canvases')) {
          insertedCanvasGraph = params[3] as Record<string, unknown>;
          return { rows: [{ id: 'c-16x9', revision: '1', graph: insertedCanvasGraph, nodePositions: {} }], rowCount: 1 };
        }
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects p')) {
          return { rows: [{ owner_member_id: 'mem-1', visibility: 'team' }], rowCount: 1 };
        }
        if (sql.includes('SELECT 1 FROM tv_canvases WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3')) {
          return params[2] === 'c-missing' ? { rows: [], rowCount: 0 } : { rows: [{ '?column?': 1 }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_projects SET title')) {
          projectTitleMutated = true;
          return { rows: [{ id: params[1], title: params[2], name: params[2], createdAt: '2026-01-01T00:00:00Z' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const projDb = {
      connect: async () => projectTxClient,
      query: projectTxClient.query.bind(projectTxClient),
    } as unknown as Pool;
    const projApp = withActor(new Hono<CloudEnv>());
    projApp.route('/projects', projects(projDb));

    const create16x9 = await projApp.request('/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Seedance Widescreen', aspectRatio: '16:9', kind: 'video' }),
    });
    assert.equal(create16x9.status, 201);
    const created16x9 = (await create16x9.json()) as { project: { aspectRatio?: string; kind?: string }; canvas: { graph?: { aspectRatio?: string; projectKind?: string } } };
    assert.equal(created16x9.project.aspectRatio, '16:9');
    assert.equal(created16x9.project.kind, 'video');
    assert.equal((insertedCanvasGraph as { aspectRatio?: string } | null)?.aspectRatio, '16:9');
    assert.equal((insertedCanvasGraph as { projectKind?: string } | null)?.projectKind, 'video');

    const create4x3 = await projApp.request('/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Classic 4:3 Drama', aspectRatio: '4:3', kind: 'short-drama' }),
    });
    assert.equal(create4x3.status, 201, 'POST /projects must accept client-supported 4:3 aspect ratio');
    assert.equal((insertedCanvasGraph as { aspectRatio?: string } | null)?.aspectRatio, '4:3');

    const create3x4 = await projApp.request('/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Portrait 3:4 Clip', aspectRatio: '3:4', kind: 'video' }),
    });
    assert.equal(create3x4.status, 201, 'POST /projects must accept client-supported 3:4 aspect ratio');
    assert.equal((insertedCanvasGraph as { aspectRatio?: string } | null)?.aspectRatio, '3:4');

    const patchMissingCanvas = await projApp.request('/projects/p-16x9', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Should Not Commit', aspectRatio: '1:1', canvasId: 'c-missing' }),
    });
    assert.equal(patchMissingCanvas.status, 404);
    assert.equal(projectTitleMutated, false, 'unknown canvasId must abort PATCH atomically before mutating project title');
  });
});

describe('Generation catalog rejections', () => {
  const graph = { nodes: [{ id: 'n1', type: 'image', data: { model: 'image-model' } }], edges: [] };
  const graphText = JSON.stringify(graph);
  const binding = { canvasId: 'c1', expectedRevision: '1', batchId: 'batch' };
  const executionId = fingerprint('p1', binding, graphText);
  const quote = { batch_id: binding.batchId, input_fingerprint: executionId, execution_id: executionId, node_id: null };
  const client = {
    async query(sql: string) {
      if (sql.includes('FROM tv_projects')) return { rows: [{}] };
      if (sql.includes('FROM tv_quote_confirmations')) return { rows: [quote], rowCount: 1 };
      if (sql.includes('FROM tv_canvases')) {
        return { rows: [{ graph: sql.includes('graph::text') ? graphText : graph, revision: binding.expectedRevision }] };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  const db = { ...client, connect: async () => client } as unknown as Pool;
  it('maps an invalid AMR origin to an unavailable service code', async () => {
    const app = withActor(new Hono<CloudEnv>());
    const media = pilotMedia({ AMR_API_INTERNAL_URL: 'https://amr.test/invalid' });
    app.route('/', generation(db, {} as Transport, { media }));
    const response = await app.request('/projects/p1/canvases/c1/run', {
      method: 'POST', body: JSON.stringify({ quoteId: 'q1' }),
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json() as { errorCode: string }).errorCode, 'MEDIA_UNAVAILABLE');
  });

  it('logs only service failures with safe context and no upstream details', async t => {
    const log = t.mock.method(console, 'error', () => {});
    for (const status of [409, 503] as const) {
      const app = withActor(new Hono<CloudEnv>());
      const media = { catalog: async () => {
        throw new Denied(status, 'PRIVATE_CODE', 'private upstream detail');
      } };
      app.route('/', generation(db, {} as Transport, { media }));
      const response = await app.request('/projects/p1/canvases/c1/nodes/n1/run', {
        method: 'POST', body: JSON.stringify({ quoteId: 'q1' }),
      });
      assert.equal(response.status, status);
    }
    assert.deepEqual(log.mock.calls.map(call => call.arguments), [
      ['[opentv-generation-dispatch-failed]', {
        workspaceId: TEST_ACTOR.workspaceId, projectId: 'p1', canvasId: 'c1', detail: 'MEDIA_UNAVAILABLE',
      }],
    ]);
  });

  for (const suffix of ['/run', '/nodes/n1/run']) {
    for (const [status, code, upstreamCode] of [
      [400, 'MEDIA_REQUEST_INVALID', undefined], [409, 'MEDIA_CONFLICT', undefined],
      [400, 'GENERATION_REQUEST_REJECTED', 'PRIVATE_UPSTREAM_CODE'],
      [422, 'MEDIA_REQUEST_INVALID'], [503, 'MEDIA_UNAVAILABLE'],
    ] as const) {
      it(`preserves catalog HTTP ${status} (${code}) on ${suffix} without exposing upstream details`, async () => {
        const media = pilotMedia({ AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'fixture' },
          async () => Response.json({ code: upstreamCode, message: 'private upstream detail' }, { status }));
        const app = withActor(new Hono<CloudEnv>());
        app.route('/', generation(db, {} as Transport, { media }));
        const response = await app.request('/projects/p1/canvases/c1' + suffix, {
          method: 'POST', body: JSON.stringify({ quoteId: 'q1' }),
        });
        assert.equal(response.status, status);
        const body = await response.json() as { errorCode: string };
        assert.equal(body.errorCode, code);
        assert.doesNotMatch(JSON.stringify(body), /private upstream detail|PRIVATE_UPSTREAM_CODE/);
      });
    }
  }
});

describe('Cloud OpenTV Tracking v2 server emissions', () => {
  it('emits contract-valid studio=tv work_created and export_finished for project create & bundle export', async () => {
    const captured: Array<{ actor: StandaloneV2Actor; event: StandaloneV2ServerEvent }> = [];
    setOpenTvTrackingV2TestSink((actor, event) => {
      captured.push({ actor, event });
    });

    try {
      const txClient = {
        async query(sql: string, params: unknown[] = []) {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
          if (sql.includes('INSERT INTO tv_projects')) {
            return {
              rows: [{ id: 'tv-proj-v2', title: params[3], name: params[3], createdAt: '2026-12-31T00:00:00Z' }],
              rowCount: 1,
            };
          }
          if (sql.includes('INSERT INTO tv_canvases')) {
            return { rows: [{ id: 'tv-canvas-v2', revision: '1', graph: params[3], nodePositions: {} }], rowCount: 1 };
          }
          if (sql.includes('FROM tv_projects')) {
            return {
              rows: [{ id: 'tv-proj-v2', title: 'TV Tracking Drama', createdAt: '2026-12-31T00:00:00Z' }],
              rowCount: 1,
            };
          }
          if (sql.includes('FROM tv_canvases')) {
            return {
              rows: [{ id: 'tv-canvas-v2', graph: { nodes: [], edges: [] }, nodePositions: {}, revision: '1' }],
              rowCount: 1,
            };
          }
          if (sql.includes('FROM tv_project_assets')) {
            return { rows: [], rowCount: 0 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
      const db = {
        connect: async () => txClient,
        query: txClient.query.bind(txClient),
      } as unknown as Pool;
      const app = withActor(new Hono<CloudEnv>());
      app.route('/projects', projects(db));

      const createRes = await app.request('/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'TV Tracking Drama', initialPrompt: 'Sci-fi pilot episode' }),
      });
      assert.equal(createRes.status, 201);

      const exportRes = await app.request('/projects/tv-proj-v2/export', { method: 'POST' });
      assert.equal(exportRes.status, 200);
      await exportRes.arrayBuffer();

      assert.equal(captured.length, 2);
      assert.equal(captured[0].actor.studio, 'tv');
      assert.equal(captured[0].actor.workType, 'motion');
      assert.equal(captured[0].event.eventName, 'work_created');
      if (captured[0].event.eventName === 'work_created') {
        assert.equal(captured[0].event.props.work_id, 'tv-proj-v2');
        assert.equal(captured[0].event.props.create_mode, 'brief');
      }

      assert.equal(captured[1].actor.studio, 'tv');
      assert.equal(captured[1].actor.workType, 'motion');
      assert.equal(captured[1].event.eventName, 'export_finished');
      if (captured[1].event.eventName === 'export_finished') {
        assert.equal(captured[1].event.props.work_id, 'tv-proj-v2');
        assert.equal(captured[1].event.props.format, 'source_zip');
        assert.equal(captured[1].event.props.outcome, 'success');
      }

      for (const item of captured) {
        const built = buildStandaloneV2EventRecord(item.actor, item.event, {
          envName: 'test',
          testRunId: '44444444-4444-4444-8444-444444444444',
          appVersion: '2.0.0',
        });
        assert.equal(built.ok, true, `Expected valid v2 event for ${item.event.eventName}`);
      }
    } finally {
      setOpenTvTrackingV2TestSink(null);
    }
  });
});
