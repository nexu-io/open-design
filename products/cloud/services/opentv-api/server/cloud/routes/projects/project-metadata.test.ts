import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import type { Pool, PoolClient } from 'pg';
import type { CloudEnv } from '../../auth/session.ts';
import { handleCloudRouteError } from '../error-handler.ts';
import { projects } from './index.ts';

interface StoredProject {
  workspace_id: string;
  project_id: string;
  owner_member_id: string;
  title: string;
  created_at: string;
  active_canvas_id: string | null;
  aspect_ratio: string | null;
  kind: string | null;
  creation_source: string;
}

interface StoredCanvas {
  workspace_id: string;
  project_id: string;
  canvas_id: string;
  graph: Record<string, unknown>;
  node_positions: Record<string, unknown>;
  revision: number;
}

function createFakeDb() {
  const projectRows: StoredProject[] = [];
  const canvasRows: StoredCanvas[] = [];

  const toProjectResult = (p: StoredProject) => ({
    id: p.project_id,
    title: p.title,
    name: p.title,
    createdAt: p.created_at,
    activeCanvasId: p.active_canvas_id,
    aspectRatio: p.aspect_ratio,
    kind: p.kind,
    creationSource: p.creation_source,
  });

  const query = async (sql: string, params: unknown[] = []) => {
    const norm = sql.replace(/\s+/g, ' ').trim();
    if (norm === 'BEGIN' || norm === 'COMMIT' || norm === 'ROLLBACK') return { rows: [], rowCount: 0 };

    if (norm.startsWith('INSERT INTO tv_projects(')) {
      const row: StoredProject = {
        workspace_id: String(params[0]),
        project_id: String(params[1]),
        owner_member_id: String(params[2]),
        title: String(params[3]),
        created_at: '2026-12-22T11:00:00.000Z',
        aspect_ratio: (params[4] as string | null) ?? null,
        kind: (params[5] as string | null) ?? null,
        creation_source: String(params[10]),
        active_canvas_id: (params[6] as string | null) ?? null,
      };
      projectRows.push(row);
      return { rows: [toProjectResult(row)], rowCount: 1 };
    }

    if (norm.startsWith('INSERT INTO tv_canvases(')) {
      const row: StoredCanvas = {
        workspace_id: String(params[0]),
        project_id: String(params[1]),
        canvas_id: String(params[2]),
        graph: (params[3] as Record<string, unknown>) ?? {},
        node_positions: (params[4] as Record<string, unknown>) ?? {},
        revision: 1,
      };
      canvasRows.push(row);
      return {
        rows: [{ id: row.canvas_id, graph: row.graph, nodePositions: row.node_positions, revision: row.revision }],
        rowCount: 1,
      };
    }

    if (norm.startsWith('UPDATE tv_projects SET active_canvas_id = $3')) {
      const p = projectRows.find(r => r.workspace_id === params[0] && r.project_id === params[1]);
      if (p) p.active_canvas_id = String(params[2]);
      return { rows: [], rowCount: p ? 1 : 0 };
    }

    if (norm.startsWith('SELECT 1 FROM tv_canvases WHERE')) {
      const hit = canvasRows.some(
        c => c.workspace_id === params[0] && c.project_id === params[1] && c.canvas_id === params[2],
      );
      return { rows: hit ? [{ '?column?': 1 }] : [], rowCount: hit ? 1 : 0 };
    }

    if (norm.startsWith('UPDATE tv_projects SET title = COALESCE($3, title)')) {
      const p = projectRows.find(r => r.workspace_id === params[0] && r.project_id === params[1]);
      if (!p) return { rows: [], rowCount: 0 };
      if (params[2] != null) p.title = String(params[2]);
      if (params[3] != null) p.aspect_ratio = String(params[3]);
      if (params[4] != null) p.kind = String(params[4]);
      if (params[5] != null) p.active_canvas_id = String(params[5]);
      return { rows: [toProjectResult(p)], rowCount: 1 };
    }

    if (norm.startsWith('UPDATE tv_canvases SET graph = jsonb_set')) {
      for (const c of canvasRows) {
        if (c.workspace_id === params[0] && c.project_id === params[1] && (params[3] == null || c.canvas_id === params[3])) {
          c.graph = { ...c.graph, aspectRatio: params[2] };
          c.revision += 1;
        }
      }
      return { rows: [], rowCount: 1 };
    }

    if (norm.startsWith('SELECT p.owner_member_id, p.visibility FROM tv_projects p')) {
      const p = projectRows.find(r => r.workspace_id === params[0] && r.project_id === params[1]);
      return { rows: p ? [{ owner_member_id: p.owner_member_id, visibility: 'team' }] : [], rowCount: p ? 1 : 0 };
    }

    if (norm.includes('FROM tv_projects WHERE workspace_id = $1 AND project_id <> $2')) {
      const rows = projectRows
        .filter(p => p.workspace_id === params[0] && p.project_id !== params[1])
        .map(toProjectResult);
      return { rows, rowCount: rows.length };
    }

    if (norm.includes('FROM tv_projects WHERE workspace_id = $1 AND project_id = $2')) {
      const p = projectRows.find(r => r.workspace_id === params[0] && r.project_id === params[1]);
      return { rows: p ? [toProjectResult(p)] : [], rowCount: p ? 1 : 0 };
    }

    return { rows: [], rowCount: 0 };
  };

  const client = { query, release() {} } as unknown as PoolClient;
  const pool = { query, connect: async () => client } as unknown as Pool;
  return { pool, projectRows, canvasRows };
}

test('OPEND-8409: persists and returns aspectRatio, kind, and activeCanvasId across create, list, get, and patch', async () => {
  const { pool, canvasRows } = createFakeDb();
  const app = new Hono<CloudEnv>();
  app.onError((err, c) => handleCloudRouteError(err, c));
  app.use('*', async (c, next) => {
    c.set('actor', {
      workspaceId: 'ws_meta',
      memberId: 'mem_1',
      role: 'editor',
      appUserId: 'usr_1',
      writable: true,
    });
    await next();
  });
  app.route('/projects', projects(pool));

  // 1. Create project with explicit 16:9 aspectRatio and comic-drama kind
  const createRes = await app.request('/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Cyber Comic', aspectRatio: '16:9', kind: 'comic-drama' }),
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as {
    project: { id: string; aspectRatio: string; kind: string; activeCanvasId: string; creationSource: string };
    canvas: { id: string };
  };
  assert.equal(created.project.aspectRatio, '16:9');
  assert.equal(created.project.kind, 'comic-drama');
  assert.equal(created.project.creationSource, 'tv');
  assert.equal(created.project.activeCanvasId, created.canvas.id);

  // 2. Project list exposes persisted aspectRatio, kind, and activeCanvasId without loading canvases
  const listRes = await app.request('/projects');
  assert.equal(listRes.status, 200);
  const listed = (await listRes.json()) as {
    projects: Array<{ id: string; aspectRatio: string; kind: string; activeCanvasId: string }>;
  };
  assert.equal(listed.projects.length, 1);
  assert.equal(listed.projects[0].aspectRatio, '16:9');
  assert.equal(listed.projects[0].kind, 'comic-drama');
  assert.equal(listed.projects[0].activeCanvasId, created.canvas.id);

  const home = await app.request('/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Cyber Comic', kind: 'custom', creationSource: 'home' }),
  });
  assert.equal(home.status, 201);
  const all = await (await app.request('/projects')).json() as { projects: { creationSource: string }[] };
  assert.deepEqual(all.projects.map(p => p.creationSource).sort(), ['home', 'tv']);

  // 3. Add second canvas and PATCH activeCanvasId -> persisted and returned on GET /:project
  const canvas2Id = 'canvas-tab-2';
  canvasRows.push({
    workspace_id: 'ws_meta',
    project_id: created.project.id,
    canvas_id: canvas2Id,
    graph: { name: 'Canvas 2', nodes: [], edges: [] },
    node_positions: {},
    revision: 1,
  });

  const patchRes = await app.request(`/projects/${created.project.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ activeCanvasId: canvas2Id, creationSource: 'home' }),
  });
  assert.equal(patchRes.status, 200);
  const patched = (await patchRes.json()) as { project: { activeCanvasId: string; aspectRatio: string; kind: string; creationSource: string } };
  assert.equal(patched.project.creationSource, 'tv');
  assert.equal(patched.project.activeCanvasId, canvas2Id);
  assert.equal(patched.project.aspectRatio, '16:9');
  assert.equal(patched.project.kind, 'comic-drama');

  const getRes = await app.request(`/projects/${created.project.id}`);
  assert.equal(getRes.status, 200);
  const fetched = (await getRes.json()) as { project: { activeCanvasId: string; aspectRatio: string; kind: string } };
  assert.equal(fetched.project.activeCanvasId, canvas2Id);

  // 4. Rejecting non-existent activeCanvasId returns 404 without mutating state
  const badPatch = await app.request(`/projects/${created.project.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ activeCanvasId: 'does-not-exist' }),
  });
  assert.equal(badPatch.status, 404);
});
