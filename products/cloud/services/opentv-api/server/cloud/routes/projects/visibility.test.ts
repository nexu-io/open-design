import test from 'node:test';
import assert from 'node:assert/strict';
import type { Pool } from 'pg';
import { Hono } from 'hono';
import JSZip from 'jszip';
import { INTERNAL_SERVICE_TOKEN_HEADER } from '../../../../../../packages/opentv-contracts/index.ts';
import { internalSuperAgentRoutes } from '../internal.ts';
import type { CloudEnv } from '../../auth/session.ts';
import type { WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import { projects } from './index.ts';

type StoredProject = {
  workspace_id: string;
  project_id: string;
  owner_member_id: string;
  title: string;
  visibility: 'private' | 'team';
  created_at: string;
};

type StoredCanvas = {
  workspace_id: string;
  project_id: string;
  canvas_id: string;
  graph: Record<string, unknown>;
  node_positions: Record<string, unknown>;
  revision: number;
};

function createInMemoryTvDb() {
  const projectRows: StoredProject[] = [];
  const canvasRows: StoredCanvas[] = [];

  const isVisible = (row: StoredProject, wsType: string, memberId: string) =>
    wsType !== 'team' || row.owner_member_id === memberId || row.visibility === 'team';

  const toProjectDto = (row: StoredProject) => ({
    id: row.project_id,
    title: row.title,
    name: row.title,
    visibility: row.visibility,
    ownerMemberId: row.owner_member_id,
    createdAt: row.created_at,
  });

  const query = async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith('INSERT INTO tv_projects(')) {
      const colsMatch = /^INSERT INTO tv_projects\(([^)]+)\)/.exec(normalized);
      const cols = colsMatch ? colsMatch[1].split(',').map(col => col.trim()) : [];
      const colVal = (name: string, fallbackIndex: number) => {
        const idx = cols.indexOf(name);
        return params[idx >= 0 ? idx : fallbackIndex];
      };
      const row: StoredProject = {
        workspace_id: String(colVal('workspace_id', 0)),
        project_id: String(colVal('project_id', 1)),
        owner_member_id: String(colVal('owner_member_id', 2)),
        title: String(colVal('title', 3)),
        visibility: colVal('visibility', 7) as 'private' | 'team',
        created_at: new Date().toISOString(),
      };
      projectRows.push(row);
      return { rows: [toProjectDto(row)], rowCount: 1 };
    }
    if (normalized.startsWith('INSERT INTO tv_canvases(') && normalized.includes('VALUES')) {
      const [workspace_id, project_id, canvas_id, graph, node_positions] = params as [
        string,
        string,
        string,
        Record<string, unknown>,
        Record<string, unknown>,
      ];
      const row: StoredCanvas = { workspace_id, project_id, canvas_id, graph, node_positions, revision: 1 };
      canvasRows.push(row);
      return { rows: [{ id: canvas_id, graph, nodePositions: node_positions, revision: '1' }], rowCount: 1 };
    }
    if (normalized.includes('FROM tv_projects WHERE workspace_id = $1 AND project_id <> $2')) {
      const [wsId, internalId, wsType, memberId] = params as [string, string, string, string];
      const matched = projectRows.filter(
        r => r.workspace_id === wsId && r.project_id !== internalId && isVisible(r, wsType, memberId),
      );
      return { rows: matched.map(toProjectDto), rowCount: matched.length };
    }
    if (normalized.startsWith('SELECT owner_member_id, visibility FROM tv_projects')) {
      const [wsId, projectId, wsType, memberId] = params as [string, string, string, string];
      const matched = projectRows.filter(
        r => r.workspace_id === wsId && r.project_id === projectId && isVisible(r, wsType, memberId),
      );
      return { rows: matched, rowCount: matched.length };
    }
    if (normalized.startsWith('SELECT p.owner_member_id, p.visibility FROM tv_projects p')) {
      const [wsId, projectId, wsType, memberId] = params as [string, string, string, string];
      const matched = projectRows.filter(
        r => r.workspace_id === wsId && r.project_id === projectId && isVisible(r, wsType, memberId),
      );
      return {
        rows: matched.map(r => ({ owner_member_id: r.owner_member_id, visibility: r.visibility })),
        rowCount: matched.length,
      };
    }
    if (normalized.includes('FROM tv_projects WHERE workspace_id = $1 AND project_id = $2')) {
      const [wsId, projectId, wsType, memberId] = params as [string, string, string, string];
      const matched = projectRows.filter(
        r => r.workspace_id === wsId && r.project_id === projectId && isVisible(r, wsType, memberId),
      );
      return { rows: matched.map(toProjectDto), rowCount: matched.length };
    }
    if (normalized.startsWith('UPDATE tv_projects SET visibility = $3')) {
      const [wsId, projectId, visibility, ownerMemberId, expectedVisibility] = params as [
        string,
        string,
        'private' | 'team',
        string,
        'private' | 'team' | null,
      ];
      const row = projectRows.find(
        r =>
          r.workspace_id === wsId &&
          r.project_id === projectId &&
          r.owner_member_id === ownerMemberId &&
          (expectedVisibility === null || r.visibility === expectedVisibility),
      );
      if (!row) return { rows: [], rowCount: 0 };
      row.visibility = visibility;
      return { rows: [toProjectDto(row)], rowCount: 1 };
    }
    if (normalized.startsWith('UPDATE tv_projects SET active_canvas_id = $3')) {
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('UPDATE tv_projects SET title = $3')) {
      const [wsId, projectId, title, wsType, memberId] = params as [string, string, string, string, string];
      const row = projectRows.find(
        r =>
          r.workspace_id === wsId &&
          r.project_id === projectId &&
          (wsType !== 'team' || r.owner_member_id === memberId),
      );
      if (!row) return { rows: [], rowCount: 0 };
      row.title = title;
      return { rows: [toProjectDto(row)], rowCount: 1 };
    }
    if (normalized.startsWith('SELECT 1 FROM tv_projects WHERE workspace_id = $1 AND project_id = $2')) {
      const [wsId, projectId, wsType, memberId] = params as [string, string, string, string];
      const matched = projectRows.filter(
        r => r.workspace_id === wsId && r.project_id === projectId && isVisible(r, wsType, memberId),
      );
      return { rows: matched.map(() => ({ '?column?': 1 })), rowCount: matched.length };
    }
    if (normalized.includes('FROM tv_projects p LEFT JOIN tv_canvases c')) {
      const [wsId, projectId, wsType, memberId] = params as [string, string, string, string];
      const proj = projectRows.find(
        r => r.workspace_id === wsId && r.project_id === projectId && isVisible(r, wsType, memberId),
      );
      if (!proj) return { rows: [], rowCount: 0 };
      const canvases = canvasRows.filter(c => c.workspace_id === wsId && c.project_id === projectId);
      return {
        rows: canvases.length
          ? canvases.map(c => ({ id: c.canvas_id, graph: c.graph, nodePositions: c.node_positions, revision: String(c.revision) }))
          : [{ id: null }],
        rowCount: Math.max(1, canvases.length),
      };
    }
    throw new Error(`Unhandled mock SQL: ${normalized}`);
  };

  const client = { query, release: () => {} };
  const pool = { query, connect: async () => client } as unknown as Pool;
  return { pool, projectRows };
}

function mountApp(pool: Pool, getActor: () => WorkspaceActor) {
  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    const actor = getActor();
    if (!actor.writable && !['GET', 'HEAD'].includes(c.req.method)) return c.body(null, 403);
    c.set('actor', actor);
    await next();
  });
  app.route('/projects', projects(pool));
  return app;
}

test('OpenTV: team projects default to team visibility, private projects stay hidden from teammates, and role/read-only checks apply', async () => {
  const { pool } = createInMemoryTvDb();
  let actor: WorkspaceActor = {
    appUserId: 'user-a',
    workspaceId: 'ws-team-1',
    workspaceType: 'team',
    memberId: 'mem-a',
    role: 'member',
    writable: true,
  };
  const app = mountApp(pool, () => actor);

  // 1. Creator A creates a project in team workspace -> defaults to 'team'.
  const createdRes = await app.request('/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Team Commercial' }),
  });
  assert.equal(createdRes.status, 201);
  const created = (await createdRes.json()) as { project: { id: string; visibility: string; ownerMemberId: string } };
  assert.equal(created.project.visibility, 'team');
  assert.equal(created.project.ownerMemberId, 'mem-a');

  // 2. Teammate B sees the team project & its canvases.
  actor = { ...actor, appUserId: 'user-b', memberId: 'mem-b', role: 'member', writable: true };
  const listB1 = await app.request('/projects');
  assert.equal(listB1.status, 200);
  assert.deepEqual(
    ((await listB1.json()) as { projects: Array<{ id: string }> }).projects.map(p => p.id),
    [created.project.id],
  );
  assert.equal((await app.request(`/projects/${created.project.id}/canvases`)).status, 200);

  // 3. Non-owner teammate B (and even admin) cannot rename or flip A's project visibility (403, review #04/#07).
  const deniedRename = await app.request(`/projects/${created.project.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Hijacked Title' }),
  });
  assert.equal(deniedRename.status, 403);
  const deniedToggle = await app.request(`/projects/${created.project.id}/visibility`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visibility: 'private' }),
  });
  assert.equal(deniedToggle.status, 403);

  // 4. Owner A tests conditional visibility update: stale expectedVisibility returns 409, valid succeeds.
  actor = { ...actor, appUserId: 'user-a', memberId: 'mem-a', role: 'member', writable: true };
  const conflictToggle = await app.request(`/projects/${created.project.id}/visibility`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visibility: 'private', expectedVisibility: 'private' }),
  });
  assert.equal(conflictToggle.status, 409);
  const togglePrivate = await app.request(`/projects/${created.project.id}/visibility`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visibility: 'private', expectedVisibility: 'team' }),
  });
  assert.equal(togglePrivate.status, 200);
  assert.equal(((await togglePrivate.json()) as { project: { visibility: string } }).project.visibility, 'private');

  // 5. Teammate B can no longer list or read the private project or its canvases (404).
  actor = { ...actor, appUserId: 'user-b', memberId: 'mem-b', role: 'member', writable: true };
  const listB2 = await app.request('/projects');
  assert.deepEqual(((await listB2.json()) as { projects: unknown[] }).projects, []);
  assert.equal((await app.request(`/projects/${created.project.id}`)).status, 404);
  assert.equal((await app.request(`/projects/${created.project.id}/canvases`)).status, 404);

  // 6. Read-only / viewer member is blocked from mutating projects (403).
  actor = { ...actor, appUserId: 'user-a', memberId: 'mem-a', role: 'member', writable: false };
  const roToggle = await app.request(`/projects/${created.project.id}/visibility`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visibility: 'team' }),
  });
  assert.equal(roToggle.status, 403);
});

test('OpenTV: personal workspace projects default to private and reject team visibility', async () => {
  const { pool } = createInMemoryTvDb();
  const actor: WorkspaceActor = {
    appUserId: 'user-a',
    workspaceId: 'ws-personal-1',
    workspaceType: 'personal',
    memberId: 'mem-p',
    role: 'owner',
    writable: true,
  };
  const app = mountApp(pool, () => actor);

  const createdRes = await app.request('/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Solo Short' }),
  });
  assert.equal(createdRes.status, 201);
  const created = (await createdRes.json()) as { project: { id: string; visibility: string } };
  assert.equal(created.project.visibility, 'private');

  const badToggle = await app.request(`/projects/${created.project.id}/visibility`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visibility: 'team' }),
  });
  assert.equal(badToggle.status, 400);
});

function failedCanvas() {
  const actor: WorkspaceActor = {
    appUserId: 'u', workspaceId: 'ws', workspaceType: 'personal', memberId: 'm', role: 'member', writable: true,
  };
  const data = { status: 'error', errorCode: 'RATE_LIMITED', lastJobId: 'j',
    errorMessage: 'private provider diagnostic', takeHistory: [{ id: 'old' }] };
  let graph = { nodes: [{ id: 'n', type: 'image', data }] };
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM tv_video_orders')) return { rows: [{ canvasId: 'c', jobStatus: 'failed', orderStatus: 'failed' }] };
    if (sql.includes('FROM tv_jobs')) return { rows: [{ status: 'failed', nodeId: 'editor', errorMessage: data.errorMessage }] };
    if (sql.includes('tv_canvases')) {
      if (sql.includes('UPDATE tv_canvases')) graph = params.at(-1) as typeof graph;
      return { rowCount: 1, rows: [{ id: 'c', canvas_id: 'c', revision: '1', graph: structuredClone(graph) }] };
    }
    if (sql.includes('FROM tv_projects')) return { rowCount: 1, rows: [{ id: 'p', title: 'Test', owner_member_id: 'm' }] };
    return { rows: [] };
  };
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  return { app: mountApp(pool, () => actor), pool, data };
}

for (const [path, method] of [
  ['canvases', 'GET'], ['canvases/c', 'GET'], ['canvases/c/duplicate', 'POST'],
  ['canvases/c/nodes/n/takes/0', 'POST'], ['video-orders/j/recover', 'POST'],
  ['export?mode=full', 'GET'], ['export?mode=lightweight', 'GET'],
]) {
  test('browser canvas hides diagnostics on ' + path, async () => {
    const { app } = failedCanvas();
    const response = await app.request('/projects/p/' + path, { method });
    assert.ok(response.ok, String(response.status));
    const text = path.startsWith('export')
      ? await (await JSZip.loadAsync(await response.arrayBuffer())).file('canvases/c.canvas.json')!.async('string')
      : await response.text();
    assert.match(text, /RATE_LIMITED/);
    assert.doesNotMatch(text, /errorMessage|private provider/);
  });
}

test('saving a redacted graph preserves only the matching failure for internal canvas outputs', async () => {
  const { app, pool, data } = failedCanvas();
  const token = 't'.repeat(32);
  const internal = internalSuperAgentRoutes(pool, token);
  const outputs = async () => {
    const res = await internal.request('/projects/p/canvas/outputs?workspaceId=ws&canvasId=c', {
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token },
    });
    assert.equal(res.status, 200);
    return res.text();
  };
  for (const lastJobId of ['j', 'another-job']) {
    const graph = { nodes: [{ id: 'n', type: 'image', data: { ...data, label: 'edited', lastJobId, errorMessage: undefined } }] };
    const res = await app.request('/projects/p/canvases/c', {
      method: 'PUT', body: JSON.stringify({ graph, revision: '1' }), headers: { 'content-type': 'application/json' },
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /edited/);
    assert.doesNotMatch(text, /private provider/);
    assert.equal((await outputs()).includes(data.errorMessage), lastJobId === 'j');
  }
});

test('browser stitch status never passes the stored media failure through as job.error', async () => {
  const { app } = failedCanvas();
  const res = await app.request('/projects/p/canvases/c/stitch/j');
  assert.equal(res.status, 200);
  assert.doesNotMatch(await res.text(), /private provider/);
});

test('browser canvas discards prose in legacy error codes', async () => {
  const { app, data } = failedCanvas();
  data.errorCode = 'private provider trace';
  const response = await app.request('/projects/p/canvases/c');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /GENERATION_FAILED/);
});

test('batchCount=2 PUT rejects stale revisions, missing takes and deletion while generation is running', async () => {
  const takes = [{ id: 'first' }, { id: 'second', outputAssets: [{ id: 'second' }] }];
  const node = { id: 'image', data: { batchCount: 2, takes, takeHistory: takes } };
  let running = true;
  let writes = 0;
  const query = async (sql: string, args: unknown[] = []) => {
    if (sql.includes('FROM tv_projects')) return { rows: [{ owner_member_id: 'm' }] };
    if (sql.includes('FROM tv_canvases')) {
      assert.match(sql, /FOR UPDATE/);
      return { rows: [{ graph: { nodes: [node] }, revision: '3' }] };
    }
    if (sql.includes('FROM tv_jobs')) return { rows: running ? [{}] : [] };
    if (sql.includes('UPDATE tv_canvases')) {
      writes++;
      assert.equal(args[3], '3');
      return { rows: [{ id: 'c', graph: args[4], revision: '4' }] };
    }
    return { rows: [] };
  };
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  const app = mountApp(pool, () => ({
    appUserId: 'u', workspaceId: 'ws', workspaceType: 'personal', memberId: 'm', role: 'member', writable: true,
  }));
  const save = (revision: string, nodes: unknown[], deletedNodeIds?: string[]) =>
    app.request('/projects/p/canvases/c', { method: 'PUT', body: JSON.stringify({ revision, graph: { nodes }, deletedNodeIds }) });
  assert.equal((await save('2', [], ['image'])).status, 409);
  assert.equal((await save('3', [{ ...node, data: { takes: takes.slice(0, 1) } }])).status, 409);
  const stripped = takes.map(({ id }) => ({ id }));
  assert.equal((await save('3', [{ ...node, data: { takes: stripped, takeHistory: stripped } }])).status, 409);
  assert.equal((await save('3', [], ['image'])).status, 409);
  running = false;
  assert.equal((await save('3', [])).status, 409);
  assert.equal(writes, 0);
  assert.equal((await save('3', [], ['image'])).status, 200);
  assert.equal(writes, 1);
});
