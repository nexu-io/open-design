import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import type { WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import type { CloudEnv } from '../../auth/session.ts';
import {
  extractSelectedSubgraph,
  layoutSubgraphForInsertion,
  SUBGRAPH_SNIPPET_TAG,
  AGENT_SKILL_TAG,
} from '../../../../../../packages/opentv-shared/subgraph-snippet.ts';
import { templates as projectTemplates } from '../projects/templates.ts';
import { customTemplates, MAX_CUSTOM_TEMPLATES_PER_WORKSPACE } from './index.ts';

interface StoredTemplate {
  workspace_id: string;
  template_id: string;
  name: string;
  description: string;
  category: string;
  aspect_ratio: string;
  tags: unknown;
  node_count: number;
  preview_nodes: unknown;
  nodes: unknown;
  edges: unknown;
  source_project_id: string | null;
  created_by: string;
  created_at: Date;
}

interface StoredProjectAsset {
  workspace_id: string;
  project_id: string;
  asset_id: string;
  blob_sha256: string | null;
  remote_cdn_url: string | null;
}

function makeTemplateDb() {
  const rows = new Map<string, StoredTemplate>();
  const ownedProjects = new Set<string>(['ws-1::proj-origin-a', 'ws-2::proj-other-b']);
  const projectAssets: StoredProjectAsset[] = [
    {
      workspace_id: 'ws-1',
      project_id: 'proj-origin-a',
      asset_id: 'assets/a1.png',
      blob_sha256: 'a'.repeat(64),
      remote_cdn_url: null,
    },
    {
      workspace_id: 'ws-1',
      project_id: 'proj-origin-a',
      asset_id: 'assets/cam-shot.png',
      blob_sha256: 'b'.repeat(64),
      remote_cdn_url: null,
    },
    {
      workspace_id: 'ws-1',
      project_id: 'proj-origin-a',
      asset_id: 'assets/clip-1.mp4',
      blob_sha256: 'c'.repeat(64),
      remote_cdn_url: null,
    },
  ];
  const insertedCanvases: Array<{ projectId: string; graph: Record<string, unknown>; positions: Record<string, unknown> }> = [];
  const key = (ws: string, id: string) => `${ws}::${id}`;

  const queryImpl = async (sql: string, params: unknown[] = []) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
    if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
      const ok = ownedProjects.has(key(String(params[0]), String(params[1])));
      return ok ? { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.replace(/\s+/g, ' ').includes('SELECT 1 FROM tv_projects WHERE workspace_id = $1 AND project_id = $2')) {
      const ok = ownedProjects.has(key(String(params[0]), String(params[1])));
      return ok ? { rows: [{ '?column?': 1 }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM tv_custom_templates') && sql.includes('count(*)')) {
      const ws = String(params[0]);
      const id = String(params[1]);
      let cnt = 0;
      let exists = false;
      for (const row of rows.values()) {
        if (row.workspace_id === ws) {
          cnt += 1;
          if (row.template_id === id) exists = true;
        }
      }
      return { rows: [{ cnt: String(cnt), exists }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO tv_custom_templates')) {
      const [
        ws, id, name, description, category, aspectRatio,
        tagsJson, nodeCount, previewNodesJson, nodesJson, edgesJson, sourceProjectId, createdBy,
      ] = params as [
        string, string, string, string, string, string,
        string, number, string, string, string, string | null, string,
      ];
      const existing = rows.get(key(ws, id));
      const stored: StoredTemplate = {
        workspace_id: ws,
        template_id: id,
        name,
        description,
        category,
        aspect_ratio: aspectRatio,
        tags: JSON.parse(tagsJson),
        node_count: Number(nodeCount),
        preview_nodes: JSON.parse(previewNodesJson),
        nodes: JSON.parse(nodesJson),
        edges: JSON.parse(edgesJson),
        source_project_id: sourceProjectId,
        created_by: existing?.created_by ?? createdBy,
        created_at: existing?.created_at ?? new Date(),
      };
      rows.set(key(ws, id), stored);
      return { rows: [stored], rowCount: 1 };
    }
    if (sql.includes('DELETE FROM tv_custom_templates')) {
      const k = key(String(params[0]), String(params[1]));
      const existed = rows.delete(k);
      return existed ? { rows: [{ template_id: String(params[1]) }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM tv_custom_templates') && sql.includes('AND template_id = $2')) {
      const found = rows.get(key(String(params[0]), String(params[1])));
      return found ? { rows: [found], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM tv_custom_templates') && sql.includes('ORDER BY created_at DESC')) {
      const ws = String(params[0]);
      const limit = Number(params[1] ?? 50);
      const offset = Number(params[2] ?? 0);
      assert.ok(!sql.includes(', nodes, edges'), 'list query must NOT select full nodes/edges JSONB');
      const list = [...rows.values()]
        .filter((r) => r.workspace_id === ws)
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
        .slice(offset, offset + limit)
        .map(({ nodes: _n, edges: _e, source_project_id: _sp, ...summary }) => summary);
      return { rows: list, rowCount: list.length };
    }
    if (sql.includes('INSERT INTO tv_projects')) {
      const [ws, id, , title, aspectRatio, kind] = params as [
        string,
        string,
        string,
        string,
        string | undefined,
        string | undefined,
      ];
      ownedProjects.add(key(ws, id));
      return {
        rows: [
          {
            id,
            title,
            name: title,
            activeCanvasId: null,
            aspectRatio: aspectRatio ?? null,
            kind: kind ?? null,
            createdAt: new Date().toISOString(),
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('UPDATE tv_projects') && sql.includes('SET active_canvas_id')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO tv_project_assets') && sql.includes('FROM tv_project_assets')) {
      const [ws, targetProjectId, sourceProjectId, assetIds] = params as [string, string, string, string[]];
      const wanted = new Set(assetIds);
      const inserted: Array<{ asset_id: string }> = [];
      for (const item of [...projectAssets]) {
        if (item.workspace_id === ws && item.project_id === sourceProjectId && wanted.has(item.asset_id)) {
          const already = projectAssets.some(
            (x) => x.workspace_id === ws && x.project_id === targetProjectId && x.asset_id === item.asset_id,
          );
          if (!already) {
            projectAssets.push({ ...item, project_id: targetProjectId });
            inserted.push({ asset_id: item.asset_id });
          }
        }
      }
      return { rows: inserted, rowCount: inserted.length };
    }
    if (sql.includes('INSERT INTO tv_canvases')) {
      const [, projectId, id, graph, positions] = params as [
        string, string, string, Record<string, unknown>, Record<string, unknown>,
      ];
      insertedCanvases.push({ projectId, graph, positions });
      return { rows: [{ id, graph, nodePositions: positions, revision: '1' }], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in custom templates test: ${sql}`);
  };

  const client = { query: queryImpl, release() {} };
  const db = {
    query: queryImpl,
    async connect() {
      return client;
    },
  } as unknown as Pool;
  return { db, rows, projectAssets, insertedCanvases };
}

function makeApp(db: Pool, getActor: () => WorkspaceActor) {
  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    c.set('actor', getActor());
    await next();
  });
  app.route('/templates', customTemplates(db));
  app.route(
    '/projects',
    projectTemplates(db, async () => new Response('offline', { status: 503 })),
  );
  return app;
}

const WS1_OWNER: WorkspaceActor = {
  appUserId: 'u-1',
  workspaceId: 'ws-1',
  memberId: 'm-1',
  role: 'owner',
  writable: true,
};

const WS1_READONLY: WorkspaceActor = {
  appUserId: 'u-2',
  workspaceId: 'ws-1',
  memberId: 'm-2',
  role: 'viewer',
  writable: false,
};

const WS2_OWNER: WorkspaceActor = {
  appUserId: 'u-3',
  workspaceId: 'ws-2',
  memberId: 'm-3',
  role: 'owner',
  writable: true,
};

describe('OPEND-8398: Cloud workspace-isolated custom workflow templates', () => {
  it('sanitizes media/stage3d/editorTimeline URLs, bounds list responses, copies tv_project_assets on instantiation, and enforces workspace isolation', async () => {
    const { db, projectAssets, insertedCanvases } = makeTemplateDb();
    let actor = WS1_OWNER;
    const app = makeApp(db, () => actor);

    // 0. Rejects referencing another workspace's sourceProjectId
    const crossWsSource = await app.request('http://opentv.test/templates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Forbidden Source',
        sourceProjectId: 'proj-other-b',
        nodes: [],
        edges: [],
      }),
    });
    assert.equal(crossWsSource.status, 404);

    // 1. Create custom template in ws-1 with media, stage3d camera capture, and editorTimeline clip URLs
    const createRes = await app.request('http://opentv.test/templates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Cyberpunk Intro Pipeline',
        description: '3-shot sci-fi opening',
        aspectRatio: '16:9',
        tags: ['sci-fi', '16:9', 'sci-fi'],
        sourceProjectId: 'proj-origin-a',
        nodes: [
          {
            id: 'src-img-1',
            type: 'image',
            position: { x: 120, y: 80 },
            data: {
              label: 'Opening Frame',
              model: 'opendesign:nano-banana-3',
              prompt: 'Rainy neon street with huge detailed prompt body',
              status: 'completed',
              lastJobId: 'job-stale-1',
              errorMessage: 'old error',
              outputAssets: [{ id: 'a1', relativePath: 'assets/a1.png', url: 'https://s3.signed/secret?X-Amz-Signature=abc' }],
            },
          },
          {
            id: 'src-3d-1',
            type: 'stage3d',
            position: { x: 280, y: 80 },
            data: {
              label: 'Stage 3D',
              stage3d: {
                modelUrl: 'https://s3.signed/stage.glb?X-Amz-Signature=xyz',
                cameras: [
                  {
                    id: 'cam-1',
                    lastCapturePath: 'assets/cam-shot.png',
                    lastCaptureUrl: 'https://s3.signed/cam.png?X-Amz-Signature=cam',
                  },
                ],
              },
            },
          },
          {
            id: 'src-ed-1',
            type: 'editor',
            position: { x: 460, y: 80 },
            data: {
              label: 'Final Cut',
              editorTimeline: {
                clips: [
                  {
                    id: 'clip-1',
                    assetPath: 'assets/clip-1.mp4',
                    thumbnailUrl: 'https://s3.signed/thumb.jpg?X-Amz-Signature=thm',
                  },
                ],
              },
            },
          },
        ],
        edges: [
          { id: 'e-1', source: 'src-img-1', target: 'src-ed-1' },
          { id: 'e-dangling', source: 'missing-node', target: 'src-ed-1' },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const createdBody = (await createRes.json()) as {
      template: {
        id: string;
        name: string;
        source: string;
        builtin: boolean;
        aspectRatio: string;
        tags: string[];
        nodes: Array<{ id: string; data: Record<string, unknown> }>;
        edges: Array<{ source: string; target: string }>;
      };
    };
    const tpl = createdBody.template;
    assert.match(tpl.id, /^tpl-/);
    assert.equal(tpl.source, 'custom');
    assert.equal(tpl.builtin, false);
    assert.deepEqual(tpl.tags, ['sci-fi']);
    assert.equal(tpl.nodes[0].data.status, 'idle');
    assert.equal(tpl.nodes[0].data.lastJobId, undefined);
    const firstOut = (tpl.nodes[0].data.outputAssets as Array<Record<string, unknown>>)[0];
    assert.equal(firstOut.url, undefined, 'outputAssets signed URL must be stripped');
    assert.equal(firstOut.sourceProjectId, 'proj-origin-a');

    // Verify stage3d and editorTimeline signed URLs are stripped while paths remain
    const stage3d = tpl.nodes[1].data.stage3d as { modelUrl?: string; cameras: Array<Record<string, unknown>> };
    assert.equal(stage3d.modelUrl, undefined);
    assert.equal(stage3d.cameras[0].lastCaptureUrl, undefined);
    assert.equal(stage3d.cameras[0].lastCapturePath, 'assets/cam-shot.png');
    const timeline = tpl.nodes[2].data.editorTimeline as { clips: Array<Record<string, unknown>> };
    assert.equal(timeline.clips[0].thumbnailUrl, undefined);
    assert.equal(timeline.clips[0].assetPath, 'assets/clip-1.mp4');
    assert.equal(tpl.edges.length, 1);

    // 2. Bounded list response returns lightweight preview nodes (no full prompts/edges) and exact nodeCount
    const listRes = await app.request('http://opentv.test/projects/templates');
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      templates: Array<{
        id: string;
        source?: string;
        nodeCount?: number;
        nodes: Array<{ data: Record<string, unknown> }>;
        edges: unknown[];
      }>;
    };
    assert.equal(listBody.templates[0]?.id, tpl.id);
    assert.equal(listBody.templates[0]?.nodeCount, 3);
    assert.equal(listBody.templates[0]?.edges.length, 0, 'list view omits full edges payload');
    assert.equal(listBody.templates[0]?.nodes[0]?.data.prompt, undefined, 'list view omits heavy node prompt/payloads');
    assert.equal(listBody.templates[0]?.nodes[0]?.data.label, 'Opening Frame');

    // GET /templates/:id returns full graph when explicitly requested
    const detailRes = await app.request(`http://opentv.test/templates/${tpl.id}`);
    assert.equal(detailRes.status, 200);
    const detailBody = (await detailRes.json()) as { template: { edges: unknown[]; nodes: Array<{ data: Record<string, unknown> }> } };
    assert.equal(detailBody.template.edges.length, 1);
    assert.match(String(detailBody.template.nodes[0].data.prompt), /Rainy neon street/);

    // 3. Instantiating custom template copies tv_project_assets to the new project and clears sourceProjectId
    const instRes = await app.request('http://opentv.test/projects/from-template', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ templateId: tpl.id, name: 'My Cyberpunk Shot' }),
    });
    assert.equal(instRes.status, 201);
    const instBody = (await instRes.json()) as {
      project: { id: string };
      assets: Array<{ assetId: string; kind: string }>;
    };
    const newProjectId = instBody.project.id;
    const ownedInTarget = projectAssets
      .filter((a) => a.workspace_id === 'ws-1' && a.project_id === newProjectId)
      .map((a) => a.asset_id)
      .sort();
    assert.deepEqual(ownedInTarget, ['assets/a1.png', 'assets/cam-shot.png', 'assets/clip-1.mp4']);
    assert.equal(instBody.assets.length, 3);

    const persisted = insertedCanvases[0].graph as {
      nodes: Array<{ id: string; data: Record<string, unknown> }>;
      edges: Array<{ source: string; target: string }>;
    };
    assert.equal(persisted.nodes.length, 3);
    assert.notEqual(persisted.nodes[0].id, 'src-img-1');
    const clonedOut = (persisted.nodes[0].data.outputAssets as Array<Record<string, unknown>>)[0];
    assert.equal(clonedOut.sourceProjectId, undefined, 'copied asset is now owned directly by target project');
    assert.equal(persisted.edges.length, 1);
    assert.equal(persisted.edges[0].source, persisted.nodes[0].id);
    assert.equal(persisted.edges[0].target, persisted.nodes[2].id);

    // 4. Cross-workspace isolation: ws-2 cannot list, inspect, instantiate, or delete ws-1's custom template
    actor = WS2_OWNER;
    const ws2List = (await (await app.request('http://opentv.test/projects/templates')).json()) as {
      templates: Array<{ id: string }>;
    };
    assert.ok(!ws2List.templates.some((t) => t.id === tpl.id));
    assert.equal((await app.request(`http://opentv.test/templates/${tpl.id}`)).status, 404);
    assert.equal(
      (await app.request('http://opentv.test/projects/from-template', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ templateId: tpl.id }),
      })).status,
      404,
    );
    assert.equal((await app.request(`http://opentv.test/templates/${tpl.id}`, { method: 'DELETE' })).status, 404);

    // 5. Read-only member in ws-1 cannot create or delete
    actor = WS1_READONLY;
    assert.equal(
      (await app.request('http://opentv.test/templates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Should Fail', nodes: [], edges: [] }),
      })).status,
      403,
    );
    assert.equal((await app.request(`http://opentv.test/templates/${tpl.id}`, { method: 'DELETE' })).status, 403);

    // 6. Owner cannot overwrite or delete built-in template
    actor = WS1_OWNER;
    assert.equal(
      (await app.request('http://opentv.test/templates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: 'tpl-short-drama-9x16', name: 'Hijack', nodes: [], edges: [] }),
      })).status,
      403,
    );
    assert.equal(
      (await app.request('http://opentv.test/templates/tpl-short-drama-9x16', { method: 'DELETE' })).status,
      403,
    );

    // 7. Owner deletes custom template cleanly and it disappears from GET /projects/templates
    const delRes = await app.request(`http://opentv.test/templates/${tpl.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.deepEqual(await delRes.json(), { ok: true });

    const afterList = (await (await app.request('http://opentv.test/projects/templates')).json()) as {
      templates: Array<{ id: string }>;
    };
    assert.ok(!afterList.templates.some((t) => t.id === tpl.id));
  });

  it('enforces per-workspace template limit cleanly with 409', async () => {
    const { db, rows } = makeTemplateDb();
    for (let i = 0; i < MAX_CUSTOM_TEMPLATES_PER_WORKSPACE; i++) {
      rows.set(`ws-1::tpl-${i}`, {
        workspace_id: 'ws-1',
        template_id: `tpl-${i}`,
        name: `T${i}`,
        description: '',
        category: 'custom',
        aspect_ratio: '9:16',
        tags: ['自定义'],
        node_count: 0,
        preview_nodes: [],
        nodes: [],
        edges: [],
        source_project_id: null,
        created_by: 'm-1',
        created_at: new Date(),
      });
    }
    const app = makeApp(db, () => WS1_OWNER);
    const overCap = await app.request('http://opentv.test/templates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'One Too Many', nodes: [], edges: [] }),
    });
    assert.equal(overCap.status, 409);
  });

  it('OPEND-8411: saves multi-select subgraph snippet, filters by q/tag, prepares fresh-ID insert with assets, and enforces workspace isolation', async () => {
    const { db, projectAssets } = makeTemplateDb();
    let actor: WorkspaceActor = WS1_OWNER;
    const app = makeApp(db, () => actor);

    // 1. Extract only selected subgraph nodes + internal edges with normalized origin
    const allNodes = [
      { id: 'n-outside', type: 'text' as const, position: { x: 0, y: 0 }, data: { nodeType: 'text' as const, status: 'idle' as const, label: 'Outside', prompt: 'ignore me' } },
      {
        id: 'n-char',
        type: 'image' as const,
        position: { x: 240, y: 120 },
        data: {
          nodeType: 'image' as const,
          status: 'idle' as const,
          label: '角色三视图',
          model: 'opendesign:seedream-5.0',
          prompt: '赛博女主三视图设定',
          outputAssets: [{ id: 'a1', relativePath: 'assets/a1.png', kind: 'image' as const, name: 'a1.png', url: 'https://signed.invalid/a1', createdAt: '2026-12-22T00:00:00Z' }],
        },
      },
      {
        id: 'n-shot',
        type: 'video' as const,
        position: { x: 620, y: 180 },
        data: { nodeType: 'video' as const, status: 'idle' as const, label: '动态镜头', model: 'opendesign:happywan', prompt: '推镜特写', durationSec: 5 },
      },
    ];
    const allEdges = [
      { id: 'e-external', source: 'n-outside', target: 'n-char' },
      { id: 'e-internal', source: 'n-char', target: 'n-shot', sourceHandle: 'out-image', targetHandle: 'in-first-frame', label: '首帧' },
    ];
    const extracted = extractSelectedSubgraph(allNodes, allEdges, ['n-char', 'n-shot']);
    assert.equal(extracted.nodes.length, 2);
    assert.deepEqual(extracted.nodes[0].position, { x: 0, y: 0 });
    assert.deepEqual(extracted.nodes[1].position, { x: 380, y: 60 });
    assert.equal(extracted.edges.length, 1);
    assert.equal(extracted.edges[0].id, 'e-internal');

    // 2. Save subgraph snippet with workflow-snippet + agent-skill tags
    const createRes = await app.request('http://opentv.test/templates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '角色三视图生视频流',
        description: '固定角色一致性后衔接首帧生视频',
        sourceProjectId: 'proj-origin-a',
        tags: ['自定义', SUBGRAPH_SNIPPET_TAG, AGENT_SKILL_TAG],
        nodes: extracted.nodes,
        edges: extracted.edges,
      }),
    });
    assert.equal(createRes.status, 201);
    const { template: saved } = (await createRes.json()) as { template: { id: string; tags: string[]; updatedAt?: string } };
    assert.ok(saved.updatedAt);
    assert.ok(saved.tags.includes(SUBGRAPH_SNIPPET_TAG));

    // 3. Search & tag filtering on GET /templates
    const tagFiltered = (await (await app.request(`http://opentv.test/templates?tag=${AGENT_SKILL_TAG}&q=${encodeURIComponent('三视图')}`)).json()) as {
      templates: Array<{ id: string }>;
    };
    assert.deepEqual(tagFiltered.templates.map((t) => t.id), [saved.id]);
    const missSearch = (await (await app.request('http://opentv.test/templates?q=doesnotmatch')).json()) as {
      templates: Array<{ id: string }>;
    };
    assert.equal(missSearch.templates.length, 0);

    // 4. Prepare insert into another project copies assets, issues fresh node/edge IDs, and preserves handles/params
    const targetProj = 'proj-origin-a';
    const prepRes = await app.request(`http://opentv.test/templates/${saved.id}/prepare-insert`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targetProjectId: targetProj }),
    });
    assert.equal(prepRes.status, 200);
    const prep = (await prepRes.json()) as {
      nodes: Array<{ id: string; position: { x: number; y: number }; data: { prompt?: string; model?: string; durationSec?: number } }>;
      edges: Array<{ id: string; source: string; target: string; sourceHandle?: string; targetHandle?: string; label?: string }>;
    };
    assert.equal(prep.nodes.length, 2);
    assert.notEqual(prep.nodes[0].id, 'n-char');
    assert.notEqual(prep.nodes[1].id, 'n-shot');
    assert.equal(prep.nodes[0].data.prompt, '赛博女主三视图设定');
    assert.equal(prep.nodes[1].data.durationSec, 5);
    assert.equal(prep.edges.length, 1);
    assert.equal(prep.edges[0].source, prep.nodes[0].id);
    assert.equal(prep.edges[0].target, prep.nodes[1].id);
    assert.equal(prep.edges[0].targetHandle, 'in-first-frame');
    assert.equal(prep.edges[0].label, '首帧');

    // Layout placement keeps relative offsets cleanly beside existing nodes
    const placed = layoutSubgraphForInsertion(prep.nodes as never, prep.edges as never, [allNodes[0] as never]);
    assert.equal(placed.nodes[1].position.x - placed.nodes[0].position.x, 380);
    assert.equal(placed.nodes[1].position.y - placed.nodes[0].position.y, 60);
    assert.ok(placed.nodes[0].position.x >= 400);
    assert.ok(projectAssets.length >= 3);

    // 5. Workspace isolation & read-only enforcement on prepare-insert
    actor = WS2_OWNER;
    assert.equal(
      (await app.request(`http://opentv.test/templates/${saved.id}/prepare-insert`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })).status,
      404,
    );
    actor = WS1_READONLY;
    assert.equal(
      (await app.request(`http://opentv.test/templates/${saved.id}/prepare-insert`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })).status,
      403,
    );
  });
});
