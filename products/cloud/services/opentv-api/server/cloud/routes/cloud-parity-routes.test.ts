import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import JSZip from 'jszip';
import type { Pool } from 'pg';
import { workspaceHeader } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import type { CloudEnv } from '../auth/session.ts';
import { requireWorkspace, sessionCookie } from '../auth/session.ts';
import type { Storage } from '../storage/index.ts';
import type { MediaJob } from '../workers/media/jobs.ts';
import { assets } from './assets/index.ts';
import { formatAttachmentDisposition, listAssets, stores } from './assets/media.ts';
import { canvases } from './projects/canvases.ts';
import { projects } from './projects/index.ts';

function createActorApp() {
  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    c.set('actor', {
      workspaceId: 'ws_test',
      memberId: 'mem_test',
      role: 'owner',
      appUserId: 'usr_test',
      writable: true,
    });
    await next();
  });
  return app;
}

test('OPEND-8385: POST node takes switches activeTakeIndex, propagates stale, and supports project-level alias', async () => {
  const imgAssetV1 = { id: 'a1', relativePath: 'a1.png', kind: 'image', name: 'a1.png', createdAt: '2026-12-22T00:00:00Z' };
  const imgAssetV2 = { id: 'a2', relativePath: 'a2.png', kind: 'image', name: 'a2.png', createdAt: '2026-12-22T00:01:00Z' };
  let storedGraph: Record<string, unknown> = {
    name: 'Canvas 1',
    nodes: [
      {
        id: 'n-img',
        type: 'image',
        data: {
          label: 'Hero Keyframe',
          activeTakeIndex: 1,
          outputAssets: [imgAssetV2],
          takeHistory: [
            { index: 0, outputAssets: [imgAssetV1], costUsd: 0.04, durationMs: 1200 },
            { index: 1, outputAssets: [imgAssetV2], costUsd: 0.04, durationMs: 1100 },
          ],
        },
      },
      {
        id: 'n-vid',
        type: 'video',
        data: {
          label: 'Hero Clip',
          outputAssets: [{ id: 'v1', relativePath: 'v1.mp4', kind: 'video', name: 'v1.mp4', createdAt: '2026-12-22T00:02:00Z' }],
        },
      },
    ],
    edges: [{ id: 'e1', source: 'n-img', target: 'n-vid' }],
  };
  let revision = 3;

  const client = {
    async query(sql: string, params?: unknown[]) {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (text.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects p')) {
        return { rows: [{ owner_member_id: 'mem_test', visibility: 'team' }], rowCount: 1 };
      }
      if (text.includes('SELECT canvas_id AS id, graph') && text.includes('FOR UPDATE')) {
        return {
          rows: [{ id: 'c1', graph: storedGraph, nodePositions: {}, revision: String(revision) }],
          rowCount: 1,
        };
      }
      if (text.startsWith('UPDATE tv_canvases SET graph')) {
        storedGraph = params?.[3] as Record<string, unknown>;
        revision += 1;
        return {
          rows: [{ id: 'c1', graph: storedGraph, nodePositions: {}, revision: String(revision) }],
          rowCount: 1,
        };
      }
      if (text.includes('SELECT canvas_id AS "canvasId", graph FROM tv_canvases')) {
        return { rows: [{ canvasId: 'c1', graph: storedGraph }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  const db = {
    async connect() {
      return client;
    },
    query: client.query.bind(client),
  } as unknown as Pool;

  const app = createActorApp();
  app.route('/projects', projects(db));

  // Revision mismatch returns 409
  const conflict = await app.request('/projects/p1/canvases/c1/nodes/n-img/takes/0', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: '999' }),
  });
  assert.equal(conflict.status, 409);

  // Valid switch via canonical canvas path
  const okRes = await app.request('/projects/p1/canvases/c1/nodes/n-img/takes/0', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: '3', selectionSeq: 2 }),
  });
  assert.equal(okRes.status, 200);
  const okBody = (await okRes.json()) as { node: { data: Record<string, unknown> }; canvas: { revision: string; graph: { nodes: Array<{ id: string; data: Record<string, unknown> }> } } };
  assert.equal(okBody.node.data.activeTakeIndex, 0);
  assert.deepEqual(okBody.node.data.outputAssets, [imgAssetV1]);
  assert.equal(okBody.canvas.revision, '4');
  const downstream = okBody.canvas.graph.nodes.find(n => n.id === 'n-vid');
  assert.equal(downstream?.data.stale, true);

  // Stale selectionSeq is ignored cleanly
  const staleRes = await app.request('/projects/p1/nodes/n-img/takes/1', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ selectionSeq: 1 }),
  });
  assert.equal(staleRes.status, 200);
  const staleBody = (await staleRes.json()) as { ignored?: boolean };
  assert.equal(staleBody.ignored, true);

  // Project-level compatibility alias switches to take 1
  const aliasRes = await app.request('/projects/p1/nodes/n-img/takes/1', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ selectionSeq: 3 }),
  });
  assert.equal(aliasRes.status, 200);
  const aliasBody = (await aliasRes.json()) as { node: { data: Record<string, unknown> } };
  assert.equal(aliasBody.node.data.activeTakeIndex, 1);
  assert.deepEqual(aliasBody.node.data.outputAssets, [imgAssetV2]);
});

test('OPEND-8374: listAssets enriches bare UUID generated assets with kind, mimeType, name, and previewUrl', async () => {
  const imgUuid = '11111111-2222-3333-4444-555555555555';
  const vidUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const audUuid = '99999999-8888-7777-6666-555555555555';

  const db = {
    async query(sql: string) {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text.includes('FROM tv_project_assets a')) {
        return {
          rows: [
            { projectId: 'p1', projectName: 'Demo', assetId: imgUuid, blobSha256: 'a'.repeat(64), remoteCdnUrl: null, sizeBytes: '1234', createdAt: '2026-12-22T00:00:00Z' },
            { projectId: 'p1', projectName: 'Demo', assetId: vidUuid, blobSha256: 'b'.repeat(64), remoteCdnUrl: null, sizeBytes: '5678', createdAt: '2026-12-22T00:00:00Z' },
            { projectId: 'p1', projectName: 'Demo', assetId: audUuid, blobSha256: 'c'.repeat(64), remoteCdnUrl: null, sizeBytes: '900', createdAt: '2026-12-22T00:00:00Z' },
          ],
          rowCount: 3,
        };
      }
      if (text.includes('FROM tv_canvases')) {
        return {
          rows: [
            {
              projectId: 'p1',
              canvasId: 'c1',
              graph: {
                nodes: [
                  {
                    id: 'n1',
                    type: 'image',
                    data: {
                      prompt: 'cyberpunk neon alley',
                      outputAssets: [{ id: imgUuid, relativePath: `${imgUuid}.png`, kind: 'image', mimeType: 'image/png', name: 'shot1.png' }],
                    },
                  },
                  {
                    id: 'n2',
                    type: 'video',
                    data: {
                      outputAssets: [{ id: vidUuid, relativePath: `${vidUuid}.mp4`, kind: 'video', category: 'final' }],
                    },
                  },
                  {
                    id: 'n3',
                    type: 'audio',
                    data: {
                      takeHistory: [{ outputAssets: [{ id: audUuid, relativePath: `${audUuid}.mp3`, kind: 'audio' }] }],
                    },
                  },
                ],
              },
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const mockStorage = {
    async signGet(key: string) {
      return `https://cdn.example.test/${key}?X-Amz-Expires=900`;
    },
  } as unknown as Storage;
  stores.set(db, mockStorage);

  const items = await listAssets(db, 'ws_test');
  assert.equal(items.length, 3);
  const byId = new Map(items.map(i => [i.assetId, i]));
  assert.equal(byId.get(imgUuid)?.kind, 'image');
  assert.equal(byId.get(imgUuid)?.mimeType, 'image/png');
  assert.equal(byId.get(imgUuid)?.name, 'shot1.png');
  assert.match(byId.get(imgUuid)?.previewUrl ?? '', /^https:\/\/cdn\.example\.test\//);
  assert.equal(byId.get(vidUuid)?.kind, 'video');
  assert.equal(byId.get(vidUuid)?.category, 'final');
  assert.equal(byId.get(audUuid)?.kind, 'audio');
  assert.equal(byId.get(audUuid)?.mimeType, 'audio/mpeg');

  // Verify GET /assets route returns enriched metadata
  const app = createActorApp();
  app.route('/assets', assets(db, mockStorage));
  const res = await app.request('/assets');
  assert.equal(res.status, 200);
  const payload = (await res.json()) as { assets: Array<{ kind: string; previewUrl: string }> };
  assert.equal(payload.assets.every(a => a.kind !== 'other' && a.previewUrl.startsWith('https://')), true);
});

test('OPEND-8373: POST /projects/:id/export packages project.json, canvases, and assets into valid zip', async () => {
  const blobBytes = Buffer.from('FAKE_PNG_BYTES');
  const db = {
    async query(sql: string) {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text.includes('FROM tv_projects')) {
        return { rows: [{ id: 'p1', title: 'Neon Rain', createdAt: '2026-12-22T00:00:00Z' }], rowCount: 1 };
      }
      if (text.includes('FROM tv_canvases')) {
        return {
          rows: [
            {
              id: 'c1',
              graph: {
                name: 'Main Canvas',
                nodes: [
                  {
                    id: 'n1',
                    type: 'image',
                    data: {
                      outputAssets: [{ id: 'img1', relativePath: 'img1.png', kind: 'image' }],
                      takeHistory: [{ outputAssets: [{ id: 'old1', relativePath: 'old1.png', kind: 'image' }] }],
                    },
                  },
                ],
                edges: [],
              },
              nodePositions: { n1: { x: 120, y: 240 } },
              revision: '2',
            },
          ],
          rowCount: 1,
        };
      }
      if (text.includes('FROM tv_project_assets')) {
        return {
          rows: [
            { assetId: 'img1', blobSha256: '1'.repeat(64), remoteCdnUrl: null, sizeBytes: String(blobBytes.length) },
            { assetId: 'old1', blobSha256: '2'.repeat(64), remoteCdnUrl: null, sizeBytes: String(blobBytes.length) },
          ],
          rowCount: 2,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const mockStorage = {
    client: {
      async send() {
        return { Body: { async transformToByteArray() { return new Uint8Array(blobBytes); } } };
      },
    },
    async signGet() {
      return '';
    },
  } as unknown as Storage;

  const app = createActorApp();
  app.route('/projects', projects(db, fetch, undefined, { storage: mockStorage, env: { S3_BUCKET: 'test-bucket' } }));

  const res = await app.request('/projects/p1/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'lightweight' }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/zip');
  const buf = await res.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  const projectJson = JSON.parse(await zip.file('project.json')!.async('string')) as { name: string; canvases: Array<{ file: string }> };
  assert.equal(projectJson.name, 'Neon Rain');
  assert.equal(projectJson.canvases.length, 1);
  const canvasJson = JSON.parse(await zip.file(projectJson.canvases[0].file)!.async('string')) as { nodes: Array<{ position: { x: number; y: number }; data: Record<string, unknown> }> };
  assert.deepEqual(canvasJson.nodes[0].position, { x: 120, y: 240 });
  // Lightweight mode omits takeHistory and unreferenced historical asset old1
  assert.equal(canvasJson.nodes[0].data.takeHistory, undefined);
  assert.ok(zip.file('assets/img1.png'));
  assert.equal(zip.file('assets/old1.png'), null);
});

test('OPEND-8372: POST /projects/:id/canvases/:cid/stitch enqueues media stitch job and GET status returns completed asset', async () => {
  const clipA = '11111111-1111-1111-1111-111111111111';
  const clipB = '22222222-2222-2222-2222-222222222222';
  const audioA = '33333333-3333-3333-3333-333333333333';
  const queuedJobs: Array<{ name: string; data: MediaJob }> = [];
  let createdJobId = '';
  let pollRow: { status: string; nodeId: string; createdAt?: string; errorMessage?: string | null } = {
    status: 'succeeded',
    nodeId: 'editor-1',
    createdAt: '2026-12-23T09:00:00.000Z',
    errorMessage: null,
  };

  const client = {
    async query(sql: string, params?: unknown[]) {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (text.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects p')) {
        return { rows: [{ owner_member_id: 'mem_test', visibility: 'team' }], rowCount: 1 };
      }
      if (text.includes('SELECT graph, node_positions AS "nodePositions", revision::text FROM tv_canvases')) {
        return {
          rows: [{ graph: { nodes: [], edges: [] }, nodePositions: {}, revision: '5' }],
          rowCount: 1,
        };
      }
      if (text.includes('SELECT asset_id FROM tv_project_assets')) {
        return { rows: [{ asset_id: clipA }, { asset_id: clipB }, { asset_id: audioA }], rowCount: 3 };
      }
      if (text.startsWith('INSERT INTO tv_dag_runs')) {
        return { rows: [{ createdAt: '2026-12-23T09:00:00.000Z' }], rowCount: 1 };
      }
      if (text.startsWith('INSERT INTO tv_jobs')) {
        createdJobId = String(params?.[1] ?? '');
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('SELECT j.status, j.node_id AS "nodeId"') && text.includes('FROM tv_jobs j')) {
        return { rows: [pollRow], rowCount: 1 };
      }
      if (text.includes('a.blob_sha256, a.remote_cdn_url, b.size_bytes::text') && text.includes('FROM tv_project_assets')) {
        return { rows: [{ asset_id: createdJobId, blob_sha256: 'd'.repeat(64), remote_cdn_url: null, size_bytes: '42000' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  const db = {
    async connect() {
      return client;
    },
    query: client.query.bind(client),
  } as unknown as Pool;

  stores.set(db, {
    async signGet(key: string) {
      return `https://cdn.example.test/${key}?X-Amz-Expires=900`;
    },
  } as unknown as Storage);

  const app = createActorApp();
  app.route(
    '/projects',
    projects(db, fetch, undefined, {
      stitchQueue: {
        async add(name, data) {
          queuedJobs.push({ name, data });
        },
      },
    }),
  );

  const submitRes = await app.request('/projects/p1/canvases/c1/stitch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      nodeId: 'editor-1',
      clipPaths: [`${clipA}.mp4`, `${clipB}.mp4`],
      audioPaths: [`${audioA}.mp3`],
      subtitlesSrt: '1\n00:00:00,000 --> 00:00:02,500\n第一句字幕\n',
    }),
  });
  assert.equal(submitRes.status, 202);
  const submitBody = (await submitRes.json()) as { jobId: string; status: string; startedAt?: string };
  assert.equal(submitBody.status, 'queued');
  assert.equal(submitBody.jobId, createdJobId);
  assert.equal(submitBody.startedAt, '2026-12-23T09:00:00.000Z');
  assert.equal(queuedJobs.length, 1);
  assert.equal(queuedJobs[0].data.kind, 'stitch');
  if (queuedJobs[0].data.kind === 'stitch') {
    assert.deepEqual(queuedJobs[0].data.clips, [clipA, clipB]);
    assert.deepEqual(queuedJobs[0].data.audio, [audioA]);
    assert.equal(queuedJobs[0].data.subtitles?.length, 1);
    assert.deepEqual(queuedJobs[0].data.subtitles?.[0], { start: 0, end: 2500, text: '第一句字幕' });
  }

  // Completed stitch must include startedAt, finishedAt, and cancellable: false so UI exits finalizing and never crashes on localeCompare
  const pollRes = await app.request(`/projects/p1/canvases/c1/stitch/${encodeURIComponent(submitBody.jobId)}`);
  assert.equal(pollRes.status, 200);
  const pollBody = (await pollRes.json()) as {
    job: { status: string; startedAt?: string; finishedAt?: string; cancellable?: boolean; error?: string };
    asset: { id: string; url: string; kind: string };
  };
  assert.equal(pollBody.job.status, 'completed');
  assert.equal(pollBody.job.startedAt, '2026-12-23T09:00:00.000Z');
  assert.ok(typeof pollBody.job.finishedAt === 'string' && pollBody.job.finishedAt.length > 0);
  assert.equal(pollBody.job.cancellable, false);
  assert.equal(pollBody.asset.id, submitBody.jobId);
  assert.equal(pollBody.asset.kind, 'video');
  assert.match(pollBody.asset.url, /^https:\/\/cdn\.example\.test\//);

  // Running stitch includes startedAt and cancellable: true, with no finishedAt
  pollRow = { status: 'running', nodeId: 'editor-1', createdAt: '2026-12-23T09:00:00.000Z' };
  const runningRes = await app.request(`/projects/p1/canvases/c1/stitch/${encodeURIComponent(submitBody.jobId)}`);
  assert.equal(runningRes.status, 200);
  const runningBody = (await runningRes.json()) as { job: { status: string; startedAt?: string; finishedAt?: string; cancellable?: boolean } };
  assert.equal(runningBody.job.status, 'running');
  assert.equal(runningBody.job.startedAt, '2026-12-23T09:00:00.000Z');
  assert.equal(runningBody.job.finishedAt, undefined);
  assert.equal(runningBody.job.cancellable, true);

  // Failed stitch includes startedAt, finishedAt, cancellable: false, and structured errorCode without leaking raw diagnostics
  pollRow = { status: 'failed', nodeId: 'editor-1', createdAt: '2026-12-23T09:00:00.000Z', errorMessage: 'FFmpeg failed' };
  const failedRes = await app.request(`/projects/p1/canvases/c1/stitch/${encodeURIComponent(submitBody.jobId)}`);
  assert.equal(failedRes.status, 200);
  const failedBody = (await failedRes.json()) as { job: { status: string; startedAt?: string; finishedAt?: string; cancellable?: boolean; error?: string; errorCode?: string } };
  assert.equal(failedBody.job.status, 'error');
  assert.equal(failedBody.job.startedAt, '2026-12-23T09:00:00.000Z');
  assert.ok(typeof failedBody.job.finishedAt === 'string' && failedBody.job.finishedAt.length > 0);
  assert.equal(failedBody.job.cancellable, false);
  assert.equal(failedBody.job.errorCode, 'MEDIA_STITCH_FAILED');
  assert.equal(failedBody.job.error, undefined);

  // Workbench EditorTimelineState audio tracks ('audio-vo', 'audio-bgm', 'audio-sfx') must not be dropped on /stitch
  const tlRes = await app.request('/projects/p1/canvases/c1/stitch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      nodeId: 'editor-1',
      timeline: {
        clips: [
          { track: 'video', assetPath: `${clipA}.mp4`, startSec: 0 },
          { track: 'audio-vo', assetPath: `${audioA}.mp3`, startSec: 0 },
          { track: 'audio-bgm', assetPath: `${audioA}.mp3`, startSec: 0 },
        ],
      },
    }),
  });
  assert.equal(tlRes.status, 202);
  const lastQueued = queuedJobs.at(-1)!;
  assert.equal(lastQueued.data.kind, 'stitch');
  if (lastQueued.data.kind === 'stitch') {
    assert.deepEqual(lastQueued.data.clips, [clipA]);
    assert.deepEqual(lastQueued.data.audio, [audioA]);
  }
});

test('OPEND-8763: stitch preserves remote/ template prefixes and reads staged Redis progress with 12% initial running fallback', async () => {
  const remoteClip = 'remote/v-template-shot-1.mp4';
  const remoteBgm = 'remote/a-template-bgm.mp3';
  const queuedJobs: Array<{ name: string; data: MediaJob }> = [];
  let createdJobId = '';
  const redisStore = new Map<string, string>();

  const client = {
    async query(sql: string, params?: unknown[]) {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (text.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects p')) {
        return { rows: [{ owner_member_id: 'mem_test', visibility: 'team' }], rowCount: 1 };
      }
      if (text.includes('SELECT graph, node_positions AS "nodePositions", revision::text FROM tv_canvases')) {
        return {
          rows: [{ graph: { nodes: [], edges: [] }, nodePositions: {}, revision: '7' }],
          rowCount: 1,
        };
      }
      if (text.includes('SELECT asset_id FROM tv_project_assets')) {
        const requested = (params?.[2] as string[]) ?? [];
        const available = [remoteClip, remoteBgm].filter(id => requested.includes(id));
        return { rows: available.map(asset_id => ({ asset_id })), rowCount: available.length };
      }
      if (text.startsWith('INSERT INTO tv_dag_runs')) {
        return { rows: [{ createdAt: '2026-12-24T10:00:00.000Z' }], rowCount: 1 };
      }
      if (text.startsWith('INSERT INTO tv_jobs')) {
        createdJobId = String(params?.[1] ?? '');
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('SELECT j.status, j.node_id AS "nodeId"') && text.includes('FROM tv_jobs j')) {
        return {
          rows: [{ status: 'running', nodeId: 'editor-1', createdAt: '2026-12-24T10:00:00.000Z', errorMessage: null }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  const db = {
    async connect() {
      return client;
    },
    query: client.query.bind(client),
  } as unknown as Pool;

  const mockBus = {
    client: {
      async get(key: string) {
        return redisStore.get(key) ?? null;
      },
      async publish() {
        return 0;
      },
    },
  } as unknown as Parameters<typeof canvases>[1] extends infer O ? O extends { bus?: infer B } ? B : never : never;

  const app = createActorApp();
  app.route(
    '/projects',
    canvases(db, {
      bus: mockBus,
      stitchQueue: {
        async add(name, data) {
          queuedJobs.push({ name, data });
        },
      },
    }),
  );

  // 1. Template assets under remote/... must not be stripped to bare filenames (which caused 404)
  const submitRes = await app.request('/projects/p1/canvases/c1/stitch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      nodeId: 'editor-1',
      timeline: {
        clips: [
          { track: 'video', assetPath: remoteClip, startSec: 0 },
          { track: 'audio-bgm', assetPath: remoteBgm, startSec: 0 },
        ],
      },
    }),
  });
  assert.equal(submitRes.status, 202);
  assert.equal(queuedJobs.length, 1);
  if (queuedJobs[0].data.kind === 'stitch') {
    assert.deepEqual(queuedJobs[0].data.clips, [remoteClip]);
    assert.deepEqual(queuedJobs[0].data.audio, [remoteBgm]);
  }

  // 2. Running stitch with no Redis snapshot yet starts at 12% (not 50%) so monotonic frontend progress never stalls
  const initialPoll = await app.request(`/projects/p1/canvases/c1/stitch/${encodeURIComponent(createdJobId)}`);
  assert.equal(initialPoll.status, 200);
  const initialBody = (await initialPoll.json()) as { job: { status: string; progress: number; message?: string } };
  assert.equal(initialBody.job.status, 'running');
  assert.equal(initialBody.job.progress, 12);

  // 3. Staged progress persisted by worker-media in Redis is reflected immediately on poll
  const progressKey = `tv:stitch:progress:ws_test:${createdJobId}`;
  redisStore.set(progressKey, JSON.stringify({ stage: 'encoding', progress: 40 }));
  const encodingPoll = await app.request(`/projects/p1/canvases/c1/stitch/${encodeURIComponent(createdJobId)}`);
  const encodingBody = (await encodingPoll.json()) as { job: { progress: number; message?: string } };
  assert.equal(encodingBody.job.progress, 40);
  assert.equal(encodingBody.job.message, 'encoding');

  redisStore.set(progressKey, JSON.stringify({ stage: 'uploading', progress: 85 }));
  const uploadPoll = await app.request(`/projects/p1/canvases/c1/stitch/${encodeURIComponent(createdJobId)}`);
  const uploadBody = (await uploadPoll.json()) as { job: { progress: number; message?: string } };
  assert.equal(uploadBody.job.progress, 85);
  assert.equal(uploadBody.job.message, 'uploading');
});

test('OPEND-9126: POST/GET /stitch persists and returns exportOptions + downloadName in result for failed retry and completed download', async () => {
  const redisStore = new Map<string, string>();
  let createdJobId = '';
  let pollStatus: 'failed' | 'succeeded' = 'failed';
  let pollNodeId = 'editor-1';

  const mockClient = {
    async query(sql: string, params: unknown[] = []) {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects p')) {
        return { rows: [{ owner_member_id: 'mem_test', visibility: 'team' }], rowCount: 1 };
      }
      if (text.includes('SELECT graph, node_positions AS "nodePositions", revision::text FROM tv_canvases')) {
        return {
          rows: [{
            graph: {
              nodes: [
                { id: 'v1', type: 'video', data: { outputAssets: [{ id: 'clip-1', relativePath: 'clip-1.mp4', kind: 'video' }] } },
                { id: 'editor-1', type: 'editor', data: {} },
              ],
              edges: [{ source: 'v1', target: 'editor-1' }],
            },
            nodePositions: {},
            revision: '2',
          }],
          rowCount: 1,
        };
      }
      if (text.includes('SELECT asset_id FROM tv_project_assets')) {
        return { rows: [{ asset_id: 'clip-1.mp4' }, { asset_id: 'clip-1' }], rowCount: 2 };
      }
      if (text.includes('INSERT INTO tv_dag_runs')) {
        return { rows: [{ createdAt: '2026-12-25T04:00:00.000Z' }], rowCount: 1 };
      }
      if (text.includes('INSERT INTO tv_jobs')) {
        createdJobId = String(params[1] ?? '');
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('FROM tv_jobs j JOIN tv_dag_runs r')) {
        return { rows: [{ status: pollStatus, nodeId: pollNodeId, createdAt: '2026-12-25T04:00:00.000Z' }], rowCount: 1 };
      }
      if (text.includes('FROM tv_project_assets a LEFT JOIN tv_workspace_blobs b')) {
        return { rows: [{ asset_id: createdJobId, blob_sha256: null, remote_cdn_url: 'https://cdn.example.test/final.mp4', size_bytes: '4096' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  };
  const db = {
    async connect() { return mockClient; },
    query: mockClient.query.bind(mockClient),
  } as unknown as Pool;
  const mockBus = {
    client: {
      async get(key: string) { return redisStore.get(key) ?? null; },
      async set(key: string, value: string) { redisStore.set(key, value); return 'OK'; },
    },
  } as unknown as Parameters<typeof canvases>[1] extends infer O ? O extends { bus?: infer B } ? B : never : never;

  const app = createActorApp();
  app.route(
    '/projects',
    canvases(db, {
      stitchQueue: { async add() { return {}; } },
      bus: mockBus,
    }),
  );

  const submitRes = await app.request('/projects/p1/canvases/c1/stitch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      nodeId: 'editor-1',
      downloadName: 'elevator-cut.mp4',
      burnSubtitles: true,
      fps: 24,
    }),
  });
  assert.equal(submitRes.status, 202);
  assert.ok(createdJobId);

  // 1. Failed stitch returns persisted exportOptions + downloadName for ExportJobActions retry
  pollStatus = 'failed';
  const failedRes = await app.request(`/projects/p1/canvases/c1/stitch/${encodeURIComponent(createdJobId)}`);
  assert.equal(failedRes.status, 200);
  const failedBody = (await failedRes.json()) as {
    job: { status: string };
    result?: { downloadName?: string; exportOptions?: { nodeId?: string; fps?: number; burnSubtitles?: boolean; downloadName?: string } };
  };
  assert.equal(failedBody.job.status, 'error');
  assert.equal(failedBody.result?.downloadName, 'elevator-cut.mp4');
  assert.equal(failedBody.result?.exportOptions?.nodeId, 'editor-1');
  assert.equal(failedBody.result?.exportOptions?.fps, 24);
  assert.equal(failedBody.result?.exportOptions?.burnSubtitles, true);

  // 2. Completed stitch returns signed asset + downloadName + exportOptions in result
  pollStatus = 'succeeded';
  const doneRes = await app.request(`/projects/p1/canvases/c1/stitch/${encodeURIComponent(createdJobId)}`);
  assert.equal(doneRes.status, 200);
  const doneBody = (await doneRes.json()) as {
    asset?: { id: string; url?: string };
    result?: { asset?: { id: string; url?: string }; downloadName?: string; exportOptions?: { nodeId?: string } };
  };
  assert.equal(doneBody.result?.asset?.id, createdJobId);
  assert.equal(doneBody.result?.downloadName, 'elevator-cut.mp4');
  assert.equal(doneBody.result?.exportOptions?.nodeId, 'editor-1');

  // 3. Even after Redis metadata expires, an editor-targeted failed stitch still exposes { nodeId } fallback
  redisStore.clear();
  pollStatus = 'failed';
  pollNodeId = 'editor-1';
  const expiredRes = await app.request(`/projects/p1/canvases/c1/stitch/${encodeURIComponent(createdJobId)}`);
  assert.equal(expiredRes.status, 200);
  const expiredBody = (await expiredRes.json()) as { result?: { exportOptions?: { nodeId?: string } } };
  assert.deepEqual(expiredBody.result?.exportOptions, { nodeId: 'editor-1' });
});

test('OPEND-8388: DELETE /projects/:id cleans up non-cascading FK children before deleting project', async () => {
  const executedSql: string[] = [];
  const client = {
    async query(sql: string) {
      const text = sql.replace(/\s+/g, ' ').trim();
      executedSql.push(text);
      if (text.includes('SELECT 1 FROM tv_projects') || text.includes('SELECT owner_member_id FROM tv_projects')) {
        return { rows: [{ '?column?': 1, owner_member_id: 'mem_test' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  };
  const db = {
    async connect() {
      return client;
    },
    query: client.query.bind(client),
  } as unknown as Pool;

  const app = createActorApp();
  app.route('/projects', projects(db));

  const res = await app.request('/projects/p-with-runs', { method: 'DELETE' });
  assert.equal(res.status, 204);

  const idxOrders = executedSql.findIndex(s => s.startsWith('DELETE FROM tv_video_orders'));
  const idxJobs = executedSql.findIndex(s => s.startsWith('DELETE FROM tv_jobs'));
  const idxRuns = executedSql.findIndex(s => s.startsWith('DELETE FROM tv_dag_runs'));
  const idxQuotes = executedSql.findIndex(s => s.startsWith('DELETE FROM tv_quote_confirmations'));
  const idxAdapt = executedSql.findIndex(s => s.startsWith('DELETE FROM tv_adapt_runs'));
  const idxProj = executedSql.findIndex(s => s.startsWith('DELETE FROM tv_projects'));
  assert.ok(idxOrders > 0 && idxJobs > idxOrders && idxRuns > idxJobs && idxQuotes > idxRuns && idxAdapt > idxQuotes && idxProj > idxAdapt);
});

test('OPEND-8361: cloud catalog filters non-TTS seed-audio models, planSteps reads dialogueText & builds SFX payload, and amr routes SFX to /v1/media/audio/sound-effects', async () => {
  const { media } = await import('../pilot/media.ts');
  const { amr } = await import('../auth/amr.ts');
  const { planSteps } = await import('../workers/gen/plan.ts');

  const cloudMedia = media(
    { AMR_API_INTERNAL_URL: 'https://amr.internal', AMR_INTERNAL_TOKEN: 'secret-token' },
    async input => {
      const url = new URL(String(input));
      assert.equal(url.searchParams.get('include_audio'), 'true');
      assert.equal(url.searchParams.get('expand'), 'schema');
      return Response.json({
        models: [
          {
            model: 'byteplus-tts-2',
            kind: 'audio_speech',
            capabilities: {
              default_voice: 'vv',
              voices: [
                { id: 'vv', name: 'Vivi', language: 'zh', gender: 'female', style: 'natural, warm, conversational' },
                { voice_id: 'second', name: 'Kian', language: 'zh', gender: 'male', style: 'calm, steady, narration' },
              ],
            },
            input_schema: {
              properties: { voice: { enum: ['vv', 'second'], default: 'vv' } },
            },
          },
          { model: 'elevenlabs-v3', kind: 'audio_speech', input_schema: {
            properties: { voice: { enum: ['first', 'second', 'first', ' ', null] } },
          } },
          { model: 'other-tts', kind: 'audio_speech', parameters: { voice: { enum: ['third'] } } },
          { model: 'google/gemini-3.8-flash' },
          { model: 'deepseek-v4.1-flash', kind: 'chat' },
          { model: 'seed-audio-1.5', kind: 'audio', display_name: 'Doubao Seed Audio 1.5' },
          { model: 'elevenlabs-music-v2', kind: 'audio', display_name: 'ElevenLabs Music v2' },
          { model: 'elevenlabs-sound-effects-v3', kind: 'audio', display_name: 'ElevenLabs SFX v3' },
        ],
      });
    },
  );
  const catalog = await cloudMedia.catalog({
    workspaceId: 'ws_test',
    memberId: 'mem_test',
    role: 'owner',
    appUserId: 'usr_test',
    writable: true,
  });
  const ids = catalog.map(m => m.id);
  assert.deepEqual(catalog.filter(m => m.modality === 'text').map(m => m.id), ['gemini-3.8-flash', 'deepseek-v4.1-flash']);
  assert.deepEqual(catalog.find(m => m.id === 'opendesign:elevenlabs-v3')?.voices, ['first', 'second']);
  const byteplus = catalog.find(m => m.id === 'opendesign:byteplus-tts-2');
  const expectedStructuredVoices = [
    { id: 'vv', name: 'Vivi', language: 'zh', gender: 'female', style: 'natural, warm, conversational' },
    { id: 'second', name: 'Kian', language: 'zh', gender: 'male', style: 'calm, steady, narration' },
  ];
  assert.deepEqual(byteplus?.voices, expectedStructuredVoices);
  assert.deepEqual(byteplus?.capabilities?.voices, expectedStructuredVoices);
  assert.equal(byteplus?.defaultVoice, 'vv');
  assert.equal(byteplus?.capabilities?.defaultVoice, 'vv');
  const voice = (model: string, voiceId?: string, models = catalog) => {
    const [step] = planSteps({ nodes: [{ id: 'a', type: 'audio', data: { model, prompt: 'Test', voiceId } } as never] }, 'a', models);
    return JSON.parse(step.body).voice;
  };
  assert.equal(voice('opendesign:elevenlabs-v3'), 'first');
  assert.equal(voice('elevenlabs-v3', '  '), 'first');
  assert.equal(voice('elevenlabs-v3', ' second '), 'second');
  assert.equal(voice('elevenlabs-v3', 'zh_female_vv_uranus_bigtts'), 'first');
  assert.equal(voice('elevenlabs-v3', 'zh_female_vv_uranus_bigtts', []), '21m00Tcm4TlvDq8ikWAM');
  assert.equal(voice('elevenlabs-v3', 'custom', []), 'custom');
  assert.equal(voice('byteplus-tts-2'), 'vv');
  assert.equal(voice('other-tts'), 'third');
  assert.throws(() => voice('other-tts', undefined, []), /supported speech voice/);
  assert.ok(ids.includes('opendesign:byteplus-tts-2'));
  assert.ok(ids.includes('opendesign:elevenlabs-music-v2'));
  assert.ok(ids.includes('opendesign:elevenlabs-sound-effects-v3'));
  assert.equal(ids.includes('opendesign:seed-audio-1.5'), false);

  const steps = planSteps({
    nodes: [
      {
        id: 'vo-1',
        type: 'audio',
        position: { x: 0, y: 0 },
        data: { label: 'VO', model: 'opendesign:byteplus-tts-2', dialogueText: '别回头。', prompt: '' },
      } as never,
      {
        id: 'sfx-1',
        type: 'audio',
        position: { x: 0, y: 100 },
        data: { label: 'Bell', model: 'opendesign:elevenlabs-sound-effects-v3', mode: 'text-to-sfx', prompt: 'temple bell ringing', durationSec: 5 },
      } as never,
    ],
    edges: [],
  });
  const voStep = steps.find(s => s.nodeId === 'vo-1')!;
  const sfxStep = steps.find(s => s.nodeId === 'sfx-1')!;
  assert.equal(JSON.parse(voStep.body).parameters.text, '别回头。');
  assert.equal(JSON.parse(voStep.body).voice, 'zh_female_vv_uranus_bigtts');
  assert.deepEqual(JSON.parse(sfxStep.body), {
    model: 'elevenlabs-sound-effects-v3',
    parameters: { text: 'temple bell ringing', duration_seconds: 5 },
  });

  const seenPaths: string[] = [];
  const api = amr(
    { AMR_API_INTERNAL_URL: 'https://amr.internal', AMR_INTERNAL_TOKEN: 'secret-token' },
    async (input) => {
      seenPaths.push(new URL(String(input)).pathname);
      return Response.json({ task_id: 't1', status: 'queued' }, { status: 202 });
    },
  );
  const actor = { workspaceId: 'ws_test', memberId: 'mem_test', role: 'owner' as const };
  await api.submit(actor, 'k-vo', voStep.body, 'audio');
  await api.submit(actor, 'k-sfx', sfxStep.body, 'audio');
  assert.match(seenPaths[0], /\/v1\/media\/audio\/speech$/);
  assert.match(seenPaths[1], /\/v1\/media\/audio\/sound-effects$/);
});

test('OPEND-8372: cloud download-url & file?download=1 enforce requireWorkspace, handle surrogate pairs, sign S3 attachment disposition, and flag CDN-only assets safely', async () => {
  // 1. Filename sanitization & UTF-16 surrogate-pair boundary safety (never throws URIError)
  const safeHeader = formatAttachmentDisposition('../evil\r\n"第1集成片.mp4"');
  assert.equal(safeHeader.includes('\r'), false);
  assert.equal(safeHeader.includes('\n'), false);
  assert.match(safeHeader, /^attachment; filename="[^"\r\n]+"; filename\*=UTF-8''/);
  assert.ok(safeHeader.includes(encodeURIComponent('第1集成片.mp4')));

  const emojiBoundary = formatAttachmentDisposition('a'.repeat(179) + '😀.mp4');
  assert.match(emojiBoundary, /^attachment; filename="[^"\r\n]+"; filename\*=UTF-8''/);
  assert.ok(emojiBoundary.includes(encodeURIComponent('😀')));

  const loneSurrogate = formatAttachmentDisposition('clip-\uD800-end.mp4');
  assert.match(loneSurrogate, /^attachment; filename="[^"\r\n]+"; filename\*=UTF-8''/);

  const assetUuid = '44444444-4444-4444-8444-444444444444';
  const cdnAssetId = 'tpl-cover.mp4';
  const sha = 'e'.repeat(64);
  const signCalls: Array<{ key: string; options?: { responseContentDisposition?: string } }> = [];
  const db = {
    async query(sql: string, params?: unknown[]) {
      if (sql.includes('FROM tv_auth_sessions')) {
        const ws = params?.[1];
        return ws === 'ws_test'
          ? { rows: [{ auth_user_id: 'auth_1', app_user_id: 'usr_test' }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM tv_project_assets')) {
        const requested = String(params?.[2] ?? '');
        if (requested === cdnAssetId) {
          return { rows: [{ blob_sha256: null, remote_cdn_url: 'https://cdn.example.test/tpl-cover.mp4', size_bytes: null, exact: true }], rowCount: 1 };
        }
        return { rows: [{ blob_sha256: sha, remote_cdn_url: null, size_bytes: '1024', exact: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;
  const mockStore = {
    async signGet(key: string, options?: { responseContentDisposition?: string }) {
      signCalls.push({ key, options });
      const qs = new URLSearchParams({ 'X-Amz-Expires': '900' });
      if (options?.responseContentDisposition) {
        qs.set('response-content-disposition', options.responseContentDisposition);
      }
      return `https://s3.example.test/${key}?${qs.toString()}`;
    },
  } as unknown as Storage;
  stores.set(db, mockStore);

  // Mount behind real requireWorkspace middleware (header-fallback path + read-only viewer check)
  const app = new Hono<CloudEnv>();
  app.use(
    '*',
    requireWorkspace(db, {
      async membership(authUserId: string, workspaceId: string) {
        if (authUserId === 'auth_1' && workspaceId === 'ws_test') {
          return { workspaceId: 'ws_test', appUserId: 'usr_test', memberId: 'mem_1', role: 'viewer', writable: false };
        }
        return null;
      },
    }),
  );
  app.route('/projects', projects(db));

  // 2. Missing workspace header is rejected with 403 by requireWorkspace
  const unauthRes = await app.request(
    `/projects/proj_1/assets/download-url?path=${assetUuid}.mp4&filename=out.mp4`,
    { headers: { cookie: `${sessionCookie}=sess-token` } },
  );
  assert.equal(unauthRes.status, 403);

  // 3. Authenticated GET /download-url (even for read-only viewer) returns attachmentReady: true with S3 Content-Disposition
  const authHeaders = { [workspaceHeader]: 'ws_test', cookie: `${sessionCookie}=sess-token` };
  const dlJsonRes = await app.request(
    `/projects/proj_1/assets/download-url?path=${assetUuid}.mp4&filename=${encodeURIComponent('第1集成片.mp4')}`,
    { headers: authHeaders },
  );
  assert.equal(dlJsonRes.status, 200);
  const dlBody = (await dlJsonRes.json()) as { url: string; attachmentReady: boolean; filename: string };
  assert.equal(dlBody.attachmentReady, true);
  assert.equal(dlBody.filename, '第1集成片.mp4');
  assert.ok(dlBody.url.includes('response-content-disposition=attachment'));
  assert.equal(signCalls.length, 1);
  assert.ok(signCalls[0].options?.responseContentDisposition?.includes(encodeURIComponent('第1集成片.mp4')));

  // 4. CDN-only template asset (blob_sha256 = null) reports attachmentReady: false on /download-url and 422 on /file?download=1
  const cdnJsonRes = await app.request(
    `/projects/proj_1/assets/download-url?path=${cdnAssetId}&filename=cover.mp4`,
    { headers: authHeaders },
  );
  assert.equal(cdnJsonRes.status, 200);
  const cdnBody = (await cdnJsonRes.json()) as { url: string; attachmentReady: boolean };
  assert.equal(cdnBody.attachmentReady, false);
  assert.equal(cdnBody.url, 'https://cdn.example.test/tpl-cover.mp4');

  const cdnDirectDl = await app.request(
    `/projects/proj_1/assets/file?path=${cdnAssetId}&download=1&filename=cover.mp4`,
    { headers: authHeaders, redirect: 'manual' },
  );
  assert.equal(cdnDirectDl.status, 422);
  assert.equal(((await cdnDirectDl.json()) as Record<string, unknown>).error, 'REMOTE_ASSET_ATTACHMENT_UNAVAILABLE');

  // 5. Direct /file?download=1 for S3 blob redirects with attachment; inline preview omits responseContentDisposition
  const dlRes = await app.request(
    `/projects/proj_1/assets/file?path=${assetUuid}.mp4&download=1&filename=${encodeURIComponent('第1集成片.mp4')}`,
    { headers: authHeaders, redirect: 'manual' },
  );
  assert.equal(dlRes.status, 302);
  assert.ok((dlRes.headers.get('location') ?? '').includes('response-content-disposition=attachment'));

  const inlineRes = await app.request(
    `/projects/proj_1/assets/file?path=${assetUuid}.mp4`,
    { headers: authHeaders, redirect: 'manual' },
  );
  assert.equal(inlineRes.status, 302);
  assert.equal(signCalls[signCalls.length - 1].options, undefined);
});
