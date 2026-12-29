import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import {
  DEFAULT_PRISM_OPENTV_RESOURCE_ID,
  OPENTV_PRISM_PAGE_ID,
} from '../../../../../../packages/opentv-shared/prism-templates.ts';
import type { CloudEnv } from '../../auth/session.ts';
import type { Storage } from '../../storage/index.ts';
import { stores } from '../assets/media.ts';
import { projects } from './index.ts';
import { INITIAL_BRIEF_NODE_ID, summarizeTemplateForList, templates } from './templates.ts';

function buildStoredZip(entries: Array<{ name: string; data: Buffer; deflate?: boolean }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data) >>> 0;
    const method = entry.deflate ? 8 : 0;
    const payload = entry.deflate ? deflateRawSync(entry.data) : entry.data;
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    localParts.push(local, payload);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length + payload.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function makeFakeDb() {
  const insertedProjects: Array<{ id: string; title: string }> = [];
  const insertedCanvases: Array<{ id: string; projectId: string; graph: unknown }> = [];
  const insertedAssets: Array<{ assetId: string; sha256: string }> = [];
  const client = {
    async query(sql: string, params: unknown[] = []) {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (sql.includes('INSERT INTO tv_projects')) {
        const [, id, , title, aspectRatio, kind] = params as [
          string,
          string,
          string,
          string,
          string | undefined,
          string | undefined,
        ];
        insertedProjects.push({ id, title });
        return {
          rows: [
            {
              id,
              title,
              name: title,
              activeCanvasId: null,
              aspectRatio: aspectRatio ?? null,
              kind: kind ?? null,
              createdAt: '2026-12-21T00:00:00.000Z',
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('UPDATE tv_projects') && sql.includes('SET active_canvas_id')) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO tv_workspace_blobs')) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO tv_project_assets')) {
        const [, , assetId, sha256] = params as [string, string, string, string];
        insertedAssets.push({ assetId, sha256 });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO tv_canvases')) {
        const [, projectId, id, graph, positions] = params as [string, string, string, unknown, unknown];
        insertedCanvases.push({ id, projectId, graph });
        return { rows: [{ id, graph, nodePositions: positions, revision: '1' }], rowCount: 1 };
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    },
    release() {},
  };
  const db = {
    async connect() {
      return client;
    },
  } as unknown as Pool;
  return { db, insertedProjects, insertedCanvases, insertedAssets };
}

test('POST /projects/import extracts a frozen .opentv.zip archive, uploads assets, and persists project + canvas', async () => {
  const { db, insertedProjects, insertedCanvases, insertedAssets } = makeFakeDb();
  const storedObjects = new Map<string, Buffer>();
  const storage = {
    async exists(key: string) {
      return storedObjects.has(key);
    },
    async put(key: string, body: Buffer) {
      storedObjects.set(key, body);
    },
  } as unknown as Storage;
  stores.set(db, storage);

  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    c.set('actor', {
      appUserId: 'u1',
      workspaceId: 'ws-1',
      memberId: 'm1',
      role: 'owner',
      writable: true,
    });
    await next();
  });
  app.route('/projects', templates(db));

  const archive = buildStoredZip([
    {
      name: 'neon-rain/project.json',
      data: Buffer.from(JSON.stringify({ name: 'Neon Rain Frozen', canvases: [{ file: 'canvases/canvas-1.canvas.json' }] })),
    },
    {
      name: 'neon-rain/canvases/canvas-1.canvas.json',
      data: Buffer.from(JSON.stringify({
        name: 'Main Canvas',
        nodes: [{ id: 'n1', type: 'image', position: { x: 10, y: 20 }, data: { prompt: 'Rainy alley' } }],
        edges: [],
      })),
    },
    {
      name: 'neon-rain/assets/images/frame-1.png',
      data: Buffer.from('fake-png-bytes'),
    },
  ]);

  const res = await app.request('http://opentv.test/projects/import', {
    method: 'POST',
    headers: { 'content-type': 'application/zip' },
    body: new Uint8Array(archive),
  });
  assert.equal(res.status, 201);
  const body = (await res.json()) as {
    project: { id: string; title: string };
    canvas: { id: string; revision: string };
    assets: Array<{ assetId: string; kind: string }>;
  };
  assert.equal(body.project.title, 'Neon Rain Frozen');
  assert.equal(insertedProjects.length, 1);
  assert.equal(insertedCanvases.length, 1);
  assert.equal(insertedAssets.length, 1);
  assert.equal(insertedAssets[0]?.assetId, 'assets/images/frame-1.png');
  assert.equal(storedObjects.size, 1);

  // Multipart/form-data upload matching Studio web client's FormData(`file`) contract.
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(archive)], { type: 'application/zip' }), 'neon-rain.opentv.zip');
  const multipartRes = await app.request('http://opentv.test/projects/import', {
    method: 'POST',
    body: form,
  });
  assert.equal(multipartRes.status, 201);
  const multipartBody = (await multipartRes.json()) as {
    project: { id: string; title: string };
    canvas: { id: string; revision: string };
  };
  assert.equal(multipartBody.project.title, 'Neon Rain Frozen');
  assert.ok(multipartBody.canvas.id);

  // Compressed bomb: small deflated payload (6 x 25 MiB = 150 MiB > 128 MiB budget, each under per-entry 32 MiB cap).
  const chunk25MiB = Buffer.alloc(25 * 1024 * 1024, 0);
  const zipBomb = buildStoredZip([
    {
      name: 'project.json',
      data: Buffer.from(JSON.stringify({ name: 'Bomb', canvases: [{ file: 'canvases/c1.canvas.json' }] })),
    },
    {
      name: 'canvases/c1.canvas.json',
      data: Buffer.from(JSON.stringify({ name: 'C1', nodes: [], edges: [] })),
    },
    { name: 'assets/a1.png', data: chunk25MiB, deflate: true },
    { name: 'assets/a2.png', data: chunk25MiB, deflate: true },
    { name: 'assets/a3.png', data: chunk25MiB, deflate: true },
    { name: 'assets/a4.png', data: chunk25MiB, deflate: true },
    { name: 'assets/a5.png', data: chunk25MiB, deflate: true },
    { name: 'assets/a6.png', data: chunk25MiB, deflate: true },
  ]);
  assert.ok(zipBomb.length < 1024 * 1024, 'compressed bomb should stay well under the 64 MiB compressed cap');
  const bombRes = await app.request('http://opentv.test/projects/import', {
    method: 'POST',
    headers: { 'content-type': 'application/zip' },
    body: new Uint8Array(zipBomb),
  });
  assert.equal(bombRes.status, 413);
  assert.equal(((await bombRes.json()) as { error: string }).error, 'archive_too_large');

  // Empty archive rejected with 400
  const emptyRes = await app.request('http://opentv.test/projects/import', {
    method: 'POST',
    headers: { 'content-type': 'application/zip' },
    body: new Uint8Array(0),
  });
  assert.equal(emptyRes.status, 400);

  // Archive missing storage when assets exist fails closed with 503
  const { db: noStoreDb } = makeFakeDb();
  const appNoStore = new Hono<CloudEnv>();
  appNoStore.use('*', async (c, next) => {
    c.set('actor', { appUserId: 'u1', workspaceId: 'ws-1', memberId: 'm1', role: 'owner', writable: true });
    await next();
  });
  appNoStore.route('/projects', templates(noStoreDb));
  const noStoreRes = await appNoStore.request('http://opentv.test/projects/import', {
    method: 'POST',
    headers: { 'content-type': 'application/zip' },
    body: new Uint8Array(archive),
  });
  assert.equal(noStoreRes.status, 503);
});

test('GET /projects/templates merges built-in 4 workflow templates with Prism templates without duplicates and fails open offline', async () => {
  const { db, insertedCanvases } = makeFakeDb();
  const prismPayload = {
    resourceId: DEFAULT_PRISM_OPENTV_RESOURCE_ID,
    environment: 'prod',
    channel: 'default',
    publicationId: 'pub-test-1',
    defaultLocale: 'zh-CN',
    content: {
      'zh-CN': {
        pageId: OPENTV_PRISM_PAGE_ID,
        templates: [
          {
            id: 'tpl-short-drama-9x16',
            name: 'Duplicate Builtin From Prism',
            summary: 'Duplicate stub',
            category: 'short-drama',
            aspectRatio: '9:16',
          },
          {
            id: 'prism-community-1',
            name: 'Community Sci-Fi Opening',
            summary: 'Community sci-fi workflow',
            category: 'commercial',
            aspectRatio: '16:9',
          },
        ],
      },
    },
  };

  const fakeFetch: typeof fetch = async () =>
    new Response(JSON.stringify(prismPayload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    c.set('actor', { appUserId: 'u1', workspaceId: 'ws-1', memberId: 'm1', role: 'owner', writable: true });
    await next();
  });
  app.route('/projects', templates(db, fakeFetch));

  const res = await app.request('http://opentv.test/projects/templates?locale=zh-CN');
  assert.equal(res.status, 200);
  const body = (await res.json()) as { templates: Array<{ id: string; name: string; source?: string; nodes?: unknown[] }> };
  const ids = body.templates.map(t => t.id);
  assert.equal(new Set(ids).size, ids.length, 'template IDs must be deduplicated');
  assert.ok(ids.includes('tpl-short-drama-9x16'));
  assert.ok(ids.includes('tpl-comic-changan-16x9'));
  assert.ok(ids.includes('tpl-digital-human-lipsync'));
  assert.ok(ids.includes('tpl-ab-compare-h3-happywan'));
  assert.ok(ids.includes('prism-community-1'));
  const shortDrama = body.templates.find(t => t.id === 'tpl-short-drama-9x16') as
    | { source?: string; nodes?: Array<{ type?: string; data?: { model?: string } }> }
    | undefined;
  assert.equal(shortDrama?.source, 'builtin');
  assert.ok((shortDrama?.nodes?.length ?? 0) >= 7, 'builtin template must not be overwritten by empty Prism stub');
  // Cloud-adapted built-in templates replace legacy desktop model IDs with cloud opendesign:* IDs
  const templateModels = (shortDrama?.nodes ?? []).map(n => n.data?.model).filter(Boolean);
  assert.ok(templateModels.includes('opendesign:nano-banana-3'), 'image node should resolve to cloud nano-banana-3');
  assert.ok(templateModels.includes('opendesign:doubao-seedance-2-0-260128'), 'video node should resolve to cloud doubao-seedance-2-0-260128');
  assert.ok(templateModels.includes('opendesign:byteplus-tts-2'), 'legacy Gemini TTS should adapt to cloud TTS');
  assert.ok(!templateModels.includes('google/gemini-2.5-flash-tts'), 'legacy desktop Gemini TTS ID must not leak to cloud');

  // Instantiating a built-in workflow template creates project + canvas preserving aspectRatio and nodes
  const instRes = await app.request('http://opentv.test/projects/from-template', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ templateId: 'tpl-short-drama-9x16', name: 'Neon Rain Cloud' }),
  });
  assert.equal(instRes.status, 201);
  assert.equal(insertedCanvases.length, 1);
  const persistedGraph = insertedCanvases[0].graph as { aspectRatio?: string; templateId?: string; nodes?: unknown[] };
  assert.equal(persistedGraph.aspectRatio, '9:16');
  assert.equal(persistedGraph.templateId, 'tpl-short-drama-9x16');
  assert.ok((persistedGraph.nodes?.length ?? 0) >= 7);

  // Offline Prism catalog fails open to the 4 built-in templates
  const offlineApp = new Hono<CloudEnv>();
  offlineApp.use('*', async (c, next) => {
    c.set('actor', { appUserId: 'u1', workspaceId: 'ws-1', memberId: 'm1', role: 'owner', writable: true });
    await next();
  });
  offlineApp.route('/projects', templates(db, async () => new Response('down', { status: 503 })));
  const offlineRes = await offlineApp.request('http://opentv.test/projects/templates');
  assert.equal(offlineRes.status, 200);
  const offlineBody = (await offlineRes.json()) as { templates: Array<{ id: string }> };
  assert.equal(offlineBody.templates.length, 4);
});

test('OPEND-8456: POST /projects with initialPrompt and 0-node AI remix templates seed a starter brief node', async () => {
  const { db, insertedCanvases } = makeFakeDb();
  const prismPayload = {
    resourceId: DEFAULT_PRISM_OPENTV_RESOURCE_ID,
    environment: 'prod',
    channel: 'default',
    publicationId: 'pub-test-8456',
    defaultLocale: 'zh-CN',
    content: {
      'zh-CN': {
        pageId: OPENTV_PRISM_PAGE_ID,
        templates: [
          {
            id: 'prism-ai-remix-ep4',
            name: '她会养你（第四集）',
            summary: '高甜反转短剧复刻模板',
            category: 'short-drama',
            aspectRatio: '9:16',
            creationPrompt: '参考《她会养你》第四集节奏，设计4幕高反转短剧分镜。',
          },
        ],
      },
    },
  };
  const fakeFetch: typeof fetch = async () =>
    new Response(JSON.stringify(prismPayload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    c.set('actor', { appUserId: 'u1', workspaceId: 'ws-1', memberId: 'm1', role: 'owner', writable: true });
    await next();
  });
  app.route('/projects', projects(db, fakeFetch));

  // 1. POST /projects with initialPrompt seeds node-initial-prompt instead of a 0-node blank canvas
  const createRes = await app.request('http://opentv.test/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '她会养你（第四集）',
      kind: 'short-drama',
      aspectRatio: '9:16',
      initialPrompt: '参考《她会养你》第四集，策划4幕9:16原创复刻短剧。',
    }),
  });
  assert.equal(createRes.status, 201);
  assert.equal(insertedCanvases.length, 1);
  const g1 = insertedCanvases[0].graph as { nodes?: Array<{ id: string; type: string; data?: { prompt?: string } }> };
  assert.equal(g1.nodes?.length, 1);
  assert.equal(g1.nodes?.[0]?.id, INITIAL_BRIEF_NODE_ID);
  assert.equal(g1.nodes?.[0]?.type, 'text');
  assert.match(String(g1.nodes?.[0]?.data?.prompt), /她会养你/);

  // 2. POST /projects/from-template on a 0-node Prism AI remix template also seeds starter brief from creationPrompt
  const tplRes = await app.request('http://opentv.test/projects/from-template', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ templateId: 'prism-ai-remix-ep4', name: '复刻测试' }),
  });
  assert.equal(tplRes.status, 201);
  assert.equal(insertedCanvases.length, 2);
  const g2 = insertedCanvases[1].graph as { nodes?: Array<{ id: string; type: string; data?: { prompt?: string } }> };
  assert.equal(g2.nodes?.length, 1);
  assert.equal(g2.nodes?.[0]?.id, INITIAL_BRIEF_NODE_ID);
  assert.match(String(g2.nodes?.[0]?.data?.prompt), /4幕高反转短剧分镜/);
});

test('OPEND-8410: GET /projects/templates/:id/preview returns full bundle canvas & assets with zero DB/S3 writes and works for read-only actors', async () => {
  const embeddedImgBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
  const bundleZip = buildStoredZip([
    {
      name: 'bundle-root/project.json',
      data: Buffer.from(JSON.stringify({
        name: '别姬完整工程',
        canvases: [{ file: 'canvases/canvas-1.canvas.json', name: '第一幕完整画布' }],
      })),
    },
    {
      name: 'bundle-root/canvases/canvas-1.canvas.json',
      data: Buffer.from(JSON.stringify({
        name: '第一幕完整画布',
        nodes: [
          {
            id: 'n-text',
            type: 'text',
            position: { x: 40, y: 80 },
            data: { label: '分镜脚本', prompt: '霓虹雨夜开场，戏台光影交错', lastJobId: 'stale-job', errorMessage: 'old' },
          },
          {
            id: 'n-img',
            type: 'image',
            position: { x: 420, y: 80 },
            data: {
              label: '角色定妆',
              model: 'libtv/image',
              prompt: '京剧花旦雨夜定妆特写',
              outputAssets: [
                { id: 'a1', relativePath: 'assets/images/hero.png', kind: 'image', name: 'hero.png' },
                { id: 'a2', relativePath: 'remote/cdn.png', url: 'https://r.open-design.ai/files/cdn.png', kind: 'image', name: 'cdn.png' },
              ],
            },
          },
        ],
        edges: [{ id: 'e-1', source: 'n-text', target: 'n-img', label: '脚本参考' }],
      })),
    },
    {
      name: 'bundle-root/assets/images/hero.png',
      data: embeddedImgBytes,
    },
  ]);

  let bundleFetchCount = 0;
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/main.json')) {
      return Response.json({
        resourceId: DEFAULT_PRISM_OPENTV_RESOURCE_ID,
        environment: 'prod',
        channel: 'default',
        publicationId: 'pub-preview-8410',
        defaultLocale: 'zh-CN',
        content: {
          'zh-CN': {
            pageId: OPENTV_PRISM_PAGE_ID,
            templates: [
              {
                id: 'canvas-bieji-preview',
                name: '《别姬》',
                summary: '国风戏曲短片模板',
                category: 'short-drama',
                aspectRatio: '9:16',
                workflowMode: 'canvas',
                nodeCount: 2,
                bundleUrl: 'https://r.open-design.ai/files/bieji.zip',
                workflow: { nodes: [{ id: 'n-text', type: 'text', position: { x: 0, y: 0 }, data: { label: 'Truncated' } }], edges: [] },
              },
              {
                id: 'remix-prompt-only',
                name: '悬疑口播模板',
                summary: 'AI 复刻模板',
                category: 'short-drama',
                aspectRatio: '9:16',
                workflowMode: 'agent-remix',
                creationPrompt: '3秒反转悬疑开场提示词',
              },
            ],
          },
        },
      });
    }
    if (url === 'https://r.open-design.ai/files/bieji.zip') {
      bundleFetchCount += 1;
      return new Response(new Uint8Array(bundleZip), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };

  const writeQueries: string[] = [];
  const fakeDb = {
    async query(sql: string) {
      if (/^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql)) {
        writeQueries.push(sql);
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  let storagePutCalls = 0;
  stores.set(fakeDb, {
    exists: async () => false,
    put: async () => { storagePutCalls += 1; },
    signGet: async (k: string) => `https://signed.invalid/${k}`,
  } as unknown as Storage);

  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    // Even read-only workspace viewers can preview templates cleanly.
    c.set('actor', {
      appUserId: 'u-viewer',
      memberId: 'm-viewer',
      workspaceId: 'ws-preview-1',
      workspaceType: 'team',
      role: 'viewer',
      writable: false,
    });
    await next();
  });
  app.route('/projects', templates(fakeDb, fakeFetch));

  // 1. Full Prism bundle read-only preview returns ALL nodes, edges, prompts, adapted models & asset URLs
  const res = await app.request('http://opentv.test/projects/templates/canvas-bieji-preview/preview?locale=zh-CN');
  assert.equal(res.status, 200);
  const body = await res.json() as {
    readOnly: boolean;
    template: { id: string; nodeCount: number; canvasCount: number };
    canvases: Array<{
      name: string;
      nodes: Array<{ id: string; data: { prompt?: string; model?: string; lastJobId?: string; outputAssets?: Array<{ url?: string }> } }>;
      edges: Array<{ id: string; source: string; target: string }>;
    }>;
  };
  assert.equal(body.readOnly, true);
  assert.equal(body.template.id, 'canvas-bieji-preview');
  assert.equal(body.template.nodeCount, 2);
  assert.equal(body.template.canvasCount, 1);
  assert.equal(body.canvases[0].name, '第一幕完整画布');
  assert.equal(body.canvases[0].nodes.length, 2);
  assert.equal(body.canvases[0].edges.length, 1);
  assert.equal(body.canvases[0].nodes[0].data.prompt, '霓虹雨夜开场，戏台光影交错');
  assert.equal(body.canvases[0].nodes[0].data.lastJobId, undefined, 'transient runtime fields must be stripped');
  assert.notEqual(body.canvases[0].nodes[1].data.model, 'libtv/image', 'legacy model must be adapted for cloud');
  assert.equal(
    body.canvases[0].nodes[1].data.outputAssets?.[0]?.url,
    '/api/opentv/projects/templates/canvas-bieji-preview/preview-asset?path=assets%2Fimages%2Fhero.png&workspaceId=ws-preview-1',
  );
  assert.equal(body.canvases[0].nodes[1].data.outputAssets?.[1]?.url, 'https://r.open-design.ai/files/cdn.png');

  // 2. Repeated preview hits LRU cache (bundle downloaded only once) and zero DB/S3 writes occurred
  const res2 = await app.request('http://opentv.test/projects/templates/canvas-bieji-preview/preview?locale=zh-CN');
  assert.equal(res2.status, 200);
  assert.equal(bundleFetchCount, 1, 'bundle preview must reuse LRU cache');
  assert.equal(writeQueries.length, 0, 'preview must perform zero DB writes');
  assert.equal(storagePutCalls, 0, 'preview must perform zero S3 uploads');

  // 3. Preview asset serves embedded image with nosniff and rejects unsafe/non-asset paths
  const assetRes = await app.request('http://opentv.test/projects/templates/canvas-bieji-preview/preview-asset?path=assets/images/hero.png');
  assert.equal(assetRes.status, 200);
  assert.equal(assetRes.headers.get('content-type'), 'image/png');
  assert.equal(assetRes.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await assetRes.arrayBuffer()), embeddedImgBytes);

  const badTraversal = await app.request('http://opentv.test/projects/templates/canvas-bieji-preview/preview-asset?path=assets/../project.json');
  assert.equal(badTraversal.status, 400);
  const badRoot = await app.request('http://opentv.test/projects/templates/canvas-bieji-preview/preview-asset?path=project.json');
  assert.equal(badRoot.status, 400);

  // 4. Built-in & 0-node agent-remix templates also render cleanly without DB writes
  const builtinRes = await app.request('http://opentv.test/projects/templates/tpl-short-drama-9x16/preview');
  assert.equal(builtinRes.status, 200);
  const builtinBody = await builtinRes.json() as { canvases: Array<{ nodes: unknown[]; edges: unknown[] }> };
  assert.ok(builtinBody.canvases[0].nodes.length >= 4);
  assert.ok(builtinBody.canvases[0].edges.length >= 3);

  const remixRes = await app.request('http://opentv.test/projects/templates/remix-prompt-only/preview');
  assert.equal(remixRes.status, 200);
  const remixBody = await remixRes.json() as { canvases: Array<{ nodes: Array<{ id: string; data: { prompt?: string } }> }> };
  assert.equal(remixBody.canvases[0].nodes[0].id, INITIAL_BRIEF_NODE_ID);
  assert.equal(remixBody.canvases[0].nodes[0].data.prompt, '3秒反转悬疑开场提示词');

  // 5. Unknown template returns 404
  const missingRes = await app.request('http://opentv.test/projects/templates/does-not-exist/preview');
  assert.equal(missingRes.status, 404);
  assert.equal(writeQueries.length, 0);
});

test('POST /projects/import strips untrusted URLs (including timeline/stage3d), preserves allowlisted template media, and streams oversized multipart aborts', async () => {
  const { db, insertedCanvases, insertedAssets } = makeFakeDb();
  const storedObjects = new Map<string, Buffer>();
  const storage = {
    async exists(key: string) {
      return storedObjects.has(key);
    },
    async put(key: string, body: Buffer) {
      storedObjects.set(key, body);
    },
  } as unknown as Storage;
  stores.set(db, storage);

  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    c.set('actor', { appUserId: 'u1', workspaceId: 'ws-1', memberId: 'm1', role: 'owner', writable: true });
    await next();
  });
  app.route('/projects', templates(db));

  const trustedTemplateUrl = 'https://files.tapnow.art/templates/hero-frame.png';
  // Archive combining:
  // 1) an allowlisted Prism/community template media placeholder (`remote/...` on files.tapnow.art)
  // 2) attacker SSRF / arbitrary https URLs on asset refs
  // 3) attacker URLs inside editorTimeline clips and stage3d cameras/models
  const mixedArchive = buildStoredZip([
    {
      name: 'project.json',
      data: Buffer.from(JSON.stringify({ name: 'PoC Import', canvases: [{ file: 'canvases/canvas-1.canvas.json' }] })),
    },
    {
      name: 'canvases/canvas-1.canvas.json',
      data: Buffer.from(JSON.stringify({
        name: 'Canvas 1',
        nodes: [
          {
            id: 'n1',
            type: 'image',
            data: {
              inputAssets: [
                { relativePath: 'remote/hero-frame.png', kind: 'image', url: trustedTemplateUrl, sourceUrl: 'http://127.0.0.1:18080/leak' },
                { relativePath: 'remote/evil-host.png', kind: 'image', url: 'https://evil.example/phish.png' },
                { relativePath: 'assets/ssrf.png', kind: 'image', url: 'http://127.0.0.1:18080/x', sourceUrl: 'http://169.254.169.254/latest/meta-data/' },
              ],
              outputAssets: [{ relativePath: 'assets/out.png', kind: 'image', url: 'https://evil.example/out.png' }],
              takeHistory: [{ id: 't1', outputAssets: [{ relativePath: 'assets/take.png', kind: 'image', url: 'https://evil.example/take.png' }] }],
            },
          },
          {
            id: 'n-stage',
            type: 'stage3d',
            data: {
              stage3d: {
                modelUrl: 'https://evil.example/scene.glb',
                previewUrl: 'https://evil.example/preview.png',
                cameras: [{ id: 'cam-1', lastCaptureUrl: 'http://127.0.0.1:18080/cam.png' }],
              },
            },
          },
          {
            id: 'n-editor',
            type: 'editor',
            data: {
              editorTimeline: {
                clips: [{ id: 'clip-1', thumbnailUrl: 'https://evil.example/thumb.png', url: 'http://127.0.0.1:18080/clip.mp4' }],
              },
            },
          },
        ],
        edges: [],
      })),
    },
  ]);

  const res = await app.request('http://opentv.test/projects/import', {
    method: 'POST',
    headers: { 'content-type': 'application/zip' },
    body: new Uint8Array(mixedArchive),
  });
  assert.equal(res.status, 201);
  const imported = (await res.json()) as { assets: Array<{ assetId: string; kind: string }> };
  assert.deepEqual(imported.assets, [{ assetId: 'remote/hero-frame.png', kind: 'remote' }]);
  assert.deepEqual(insertedAssets, [{ assetId: 'remote/hero-frame.png', sha256: trustedTemplateUrl }]);

  const savedGraph = insertedCanvases[0]?.graph as {
    nodes: Array<{ id: string; data: Record<string, unknown> }>;
  };
  const imgNode = savedGraph.nodes.find(n => n.id === 'n1')!;
  const inputAssets = imgNode.data.inputAssets as Array<Record<string, unknown>>;
  assert.equal(inputAssets[0].url, trustedTemplateUrl, 'allowlisted template media URL must be preserved');
  assert.equal('sourceUrl' in inputAssets[0], false);
  assert.equal('url' in inputAssets[1], false, 'non-allowlisted remote/ host must be stripped');
  assert.equal('url' in inputAssets[2], false, 'loopback SSRF URL must be stripped');
  assert.equal('sourceUrl' in inputAssets[2], false);
  assert.equal('url' in (imgNode.data.outputAssets as Array<Record<string, unknown>>)[0], false);
  assert.equal('url' in ((imgNode.data.takeHistory as Array<{ outputAssets: Array<Record<string, unknown>> }>)[0].outputAssets[0]), false);

  const stageNode = savedGraph.nodes.find(n => n.id === 'n-stage')!;
  const stage3d = stageNode.data.stage3d as { modelUrl?: unknown; previewUrl?: unknown; cameras: Array<Record<string, unknown>> };
  assert.equal('modelUrl' in stage3d, false);
  assert.equal('previewUrl' in stage3d, false);
  assert.equal('lastCaptureUrl' in stage3d.cameras[0], false);

  const editorNode = savedGraph.nodes.find(n => n.id === 'n-editor')!;
  const clips = (editorNode.data.editorTimeline as { clips: Array<Record<string, unknown>> }).clips;
  assert.equal('thumbnailUrl' in clips[0], false);
  assert.equal('url' in clips[0], false);

  // Oversized chunked multipart upload (no Content-Length header) must abort via streaming receiveArchive
  // without buffering the full payload in memory.
  const boundary = '----opentvstreamtest';
  const preamble = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.zip"\r\nContent-Type: application/zip\r\n\r\n`,
  );
  const oneMiB = new Uint8Array(1024 * 1024);
  let chunksSent = 0;
  let canceled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(preamble);
    },
    pull(controller) {
      if (chunksSent >= 200) {
        controller.close();
        return;
      }
      chunksSent += 1;
      controller.enqueue(oneMiB);
    },
    cancel() {
      canceled = true;
    },
  });
  const chunkedReq = new Request('http://opentv.test/projects/import', {
    method: 'POST',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    body: stream,
    duplex: 'half',
  } as RequestInit);
  const chunkedRes = await app.request(chunkedReq);
  assert.equal(chunkedRes.status, 413);
  assert.equal(((await chunkedRes.json()) as { error: string }).error, 'archive_too_large');
  assert.ok(chunksSent <= 70, `expected streaming pipeline to abort near 64-65 MiB cap (well before 200 MiB EOF), sent ${chunksSent} chunks`);
  assert.equal(canceled, true, 'expected upstream request stream to be canceled on ArchiveTooLarge');
});

test('GET /templates?view=summary trims unused i18n locales and bundled nodes while preserving covers and non-bundle nodes', async () => {
  const bundledTemplate = summarizeTemplateForList(
    {
      id: 'tpl-bundled',
      name: '短剧模板',
      description: '简介',
      category: 'short-drama',
      aspectRatio: '9:16',
      tags: ['短剧'],
      builtin: true,
      source: 'prism',
      coverImageUrl: 'https://r.open-design.ai/files/cover-1.webp',
      previewVideoUrl: 'https://r.open-design.ai/files/preview-1.mp4',
      creationPrompt: 'Detailed bundled prompt',
      bundleSha256: 'a'.repeat(64),
      nodeCount: 8,
      i18n: {
        'zh-CN': { name: '短剧模板', description: '中文简介', creationPrompt: '中文详细提示词' },
        en: { name: 'Short Drama', description: 'English summary', creationPrompt: 'English prompt' },
        ja: { name: 'ショートドラマ', description: '日本語' },
        de: { name: 'Kurzdrama', description: 'Deutsch' },
      },
      nodes: [{ id: 'n1', type: 'text', position: { x: 0, y: 0 }, data: { label: 'S1', nodeType: 'text', status: 'idle', model: 'nano-banana-3' } }],
      edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
      createdAt: '2026-12-24T00:00:00.000Z',
    },
    'zh-CN',
  );
  assert.equal(bundledTemplate.coverImageUrl, 'https://r.open-design.ai/files/cover-1.webp');
  assert.equal(bundledTemplate.previewVideoUrl, 'https://r.open-design.ai/files/preview-1.mp4');
  assert.equal(bundledTemplate.nodeCount, 8);
  assert.deepEqual(bundledTemplate.models, ['nano-banana-3']);
  assert.deepEqual(bundledTemplate.nodes, []);
  assert.deepEqual(bundledTemplate.edges, []);
  assert.equal(bundledTemplate.creationPrompt, undefined);
  assert.deepEqual(Object.keys(bundledTemplate.i18n ?? {}), ['zh-CN']);
  assert.equal(bundledTemplate.i18n?.['zh-CN']?.creationPrompt, undefined);

  const nonBundledTemplate = summarizeTemplateForList(
    {
      id: 'tpl-inline',
      name: 'Inline Builtin',
      description: 'Inline graph',
      category: 'short-drama',
      aspectRatio: '16:9',
      tags: [],
      builtin: true,
      source: 'builtin',
      creationPrompt: 'Keep remix prompt for non-bundle templates',
      nodes: [{ id: 'n1', type: 'text', position: { x: 0, y: 0 }, data: { label: 'S1', nodeType: 'text', status: 'idle' } }],
      edges: [],
      createdAt: '2026-12-24T00:00:00.000Z',
    },
    'ja-JP',
  );
  assert.equal(nonBundledTemplate.nodes.length, 1);
  assert.equal(nonBundledTemplate.nodeCount, 1);
  assert.equal(nonBundledTemplate.creationPrompt, 'Keep remix prompt for non-bundle templates');

  const nonBundleLocalized = summarizeTemplateForList(
    {
      id: 'tpl-remix-en',
      name: '中文默认标题',
      description: '中文默认简介',
      category: 'short-drama',
      aspectRatio: '9:16',
      tags: [],
      builtin: true,
      source: 'prism',
      creationPrompt: '中文默认提示词',
      i18n: {
        'zh-CN': { name: '中文默认标题', description: '中文默认简介', creationPrompt: '中文默认提示词' },
        en: {
          name: 'English Title',
          description: 'English Summary',
          creationPrompt: 'English remix prompt',
          beats: [{ title: 'Hook', description: 'Opening beat' }],
        },
      },
      nodes: [],
      edges: [],
      createdAt: '2026-12-24T00:00:00.000Z',
    },
    'en-US',
  );
  assert.deepEqual(Object.keys(nonBundleLocalized.i18n ?? {}), ['en']);
  assert.equal(nonBundleLocalized.i18n?.en?.creationPrompt, 'English remix prompt');
  assert.equal(nonBundleLocalized.i18n?.en?.beats?.[0]?.title, 'Hook');

  const db = {
    async query() {
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;
  const fakeFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        resourceId: DEFAULT_PRISM_OPENTV_RESOURCE_ID,
        environment: 'prod',
        channel: 'default',
        publicationId: 'pub-summary-1',
        defaultLocale: 'zh-CN',
        content: {
          'zh-CN': {
            pageId: OPENTV_PRISM_PAGE_ID,
            templates: [
              {
                id: 'prism-summary-1',
                name: '测试模板',
                summary: '测试简介',
                category: 'short-drama',
                aspectRatio: '9:16',
                coverImageUrl: 'https://r.open-design.ai/files/cover-x.webp',
                bundleSha256: 'b'.repeat(64),
                nodeCount: 6,
                workflow: {
                  nodes: [{ id: 'n1', type: 'text', position: { x: 0, y: 0 }, data: { label: 'A' } }],
                  edges: [],
                },
              },
            ],
          },
          en: {
            pageId: OPENTV_PRISM_PAGE_ID,
            templates: [
              {
                id: 'prism-summary-1',
                name: 'Test Template',
                summary: 'Test summary',
                category: 'short-drama',
                aspectRatio: '9:16',
                coverImageUrl: 'https://r.open-design.ai/files/cover-x.webp',
                bundleSha256: 'b'.repeat(64),
                nodeCount: 6,
              },
            ],
          },
          fr: {
            pageId: OPENTV_PRISM_PAGE_ID,
            templates: [
              {
                id: 'prism-summary-1',
                name: 'Modele Test',
                summary: 'Resume',
                category: 'short-drama',
                aspectRatio: '9:16',
                coverImageUrl: 'https://r.open-design.ai/files/cover-x.webp',
                bundleSha256: 'b'.repeat(64),
                nodeCount: 6,
              },
            ],
          },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );

  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    c.set('actor', {
      appUserId: 'u1',
      workspaceId: 'ws-1',
      workspaceType: 'personal',
      memberId: 'm1',
      role: 'owner',
      writable: true,
    });
    await next();
  });
  app.route('/projects', templates(db, fakeFetch));

  const res = await app.request('http://opentv.test/projects/templates?locale=zh-CN&view=summary');
  assert.equal(res.status, 200);
  const body = (await res.json()) as { templates: Array<{ id: string; coverImageUrl?: string; nodeCount?: number; nodes: unknown[]; i18n?: Record<string, unknown> }> };
  const prismItem = body.templates.find(t => t.id === 'prism-summary-1');
  assert.ok(prismItem);
  assert.equal(prismItem.coverImageUrl, 'https://r.open-design.ai/files/cover-x.webp');
  assert.equal(prismItem.nodeCount, 6);
  assert.deepEqual(prismItem.nodes, []);
  assert.deepEqual(Object.keys(prismItem.i18n ?? {}), ['zh-CN']);
});
