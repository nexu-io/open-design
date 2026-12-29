import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import { INTERNAL_SERVICE_TOKEN_HEADER } from '../../../../../packages/opentv-contracts/index.ts';
import type { CloudEnv } from '../auth/session.ts';
import type { Storage } from '../storage/index.ts';
import type { Transport } from '../workers/gen/queue.ts';
import { resolveNodeOutputAssetId } from '../workers/gen/media.ts';
import { stores } from './assets/media.ts';
import { internalSuperAgentRoutes } from './internal.ts';
import { canvases } from './projects/canvases.ts';
import { sniffMediaKindFromHeader } from './projects/bind-asset.ts';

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

interface MockAssetRow {
  workspace_id: string;
  project_id: string;
  asset_id: string;
  blob_sha256: string | null;
  remote_cdn_url: string | null;
}

interface MockMaterialRow {
  workspace_id: string;
  material_id: string;
  blob_sha256: string;
  name: string;
}

function createBindAssetMockDb(init?: {
  revision?: number;
  assets?: MockAssetRow[];
  materials?: MockMaterialRow[];
  blobs?: Array<{ workspace_id: string; sha256: string }>;
}) {
  let revision = init?.revision ?? 4;
  let storedGraph: Record<string, unknown> = {
    name: 'Episode 1',
    nodes: [
      {
        id: 'char_luli',
        type: 'image',
        data: {
          label: '陆离定妆照',
          prompt: 'cyberpunk heroine portrait',
          model: 'nano-banana-3',
          status: 'idle',
          stale: true,
          staleReason: 'needs image',
          errorMessage: 'previous error',
        },
      },
      {
        id: 'shot_1',
        type: 'video',
        data: {
          label: 'Shot 1',
          model: 'happywan',
          outputAssets: [
            { id: '11111111-1111-4111-8111-111111111111', relativePath: '11111111-1111-4111-8111-111111111111.mp4', kind: 'video' },
          ],
        },
      },
      {
        id: 'script_1',
        type: 'script',
        data: { label: 'Script', text: 'Scene 1' },
      },
    ],
    edges: [{ id: 'e1', source: 'char_luli', target: 'shot_1' }],
  };

  const assets: MockAssetRow[] = [...(init?.assets ?? [])];
  const materials: MockMaterialRow[] = [...(init?.materials ?? [])];
  const blobs = [...(init?.blobs ?? [])];

  const client = {
    async query(sql: string, params?: unknown[]) {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') {
        return { rows: [], rowCount: 0 };
      }
      if (text.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
        return { rows: [{ owner_member_id: 'mem_test', visibility: 'team' }], rowCount: 1 };
      }
      if (text.includes('FROM tv_canvases') && text.includes('FOR UPDATE')) {
        const [ws, proj, cid] = params as [string, string, string | null];
        if (ws === 'ws_test' && proj === 'proj_1' && (!cid || cid === 'canvas_1')) {
          return {
            rows: [{ id: 'canvas_1', graph: storedGraph, nodePositions: {}, revision: String(revision) }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }
      if (text.includes('SELECT project_id, asset_id, blob_sha256, remote_cdn_url FROM tv_project_assets')) {
        const [ws, srcProj, leaf, normalized, targetProj, excludedProj] = params as [string, string | null, string, string, string, string];
        const hits = assets
          .filter(a =>
            a.workspace_id === ws
            && a.project_id !== excludedProj
            && (!srcProj || a.project_id === srcProj)
            && (a.asset_id === leaf || a.asset_id === normalized))
          .sort((a, b) => Number(b.project_id === targetProj) - Number(a.project_id === targetProj));
        return { rows: hits.slice(0, 1), rowCount: Math.min(1, hits.length) };
      }
      if (text.includes('SELECT project_id, asset_id FROM tv_project_assets WHERE workspace_id = $1 AND project_id <> $3 AND blob_sha256 = $2')) {
        const [ws, sha, excludedProj, targetProj] = params as [string, string, string, string];
        const hits = assets
          .filter(a => a.workspace_id === ws && a.project_id !== excludedProj && a.blob_sha256 === sha)
          .sort((a, b) => Number(b.project_id === targetProj) - Number(a.project_id === targetProj));
        return { rows: hits.slice(0, 1), rowCount: Math.min(1, hits.length) };
      }
      if (text.includes('SELECT project_id AS "projectId", canvas_id AS "canvasId", graph FROM tv_canvases')) {
        const [ws, proj] = params as [string, string];
        if (ws === 'ws_test' && proj === 'proj_1') {
          return { rows: [{ projectId: 'proj_1', canvasId: 'canvas_1', graph: storedGraph }], rowCount: 1 };
        }
        if (ws === 'ws_test' && proj === 'proj_other') {
          return {
            rows: [{
              projectId: 'proj_other',
              canvasId: 'canvas_other',
              graph: {
                nodes: [{
                  id: 'other_img',
                  type: 'image',
                  data: {
                    outputAssets: [
                      { id: '22222222-2222-4222-8222-222222222222', relativePath: '22222222-2222-4222-8222-222222222222.png', kind: 'image' },
                    ],
                  },
                }],
              },
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }
      if (text.includes('SELECT blob_sha256, remote_cdn_url FROM tv_project_assets')) {
        const [ws, proj, aid] = params as [string, string, string];
        const hits = assets.filter(a => a.workspace_id === ws && a.project_id === proj && a.asset_id === aid);
        return { rows: hits.slice(0, 1), rowCount: Math.min(1, hits.length) };
      }
      if (text.includes('SELECT material_id, name FROM tv_materials WHERE workspace_id = $1 AND blob_sha256 = $2')) {
        const [ws, sha] = params as [string, string];
        const hits = materials.filter(m => m.workspace_id === ws && m.blob_sha256 === sha);
        return { rows: hits.slice(0, 1), rowCount: Math.min(1, hits.length) };
      }
      if (text.includes('FROM tv_materials')) {
        const [ws, leaf, normalized] = params as [string, string, string];
        const hits = materials.filter(m => m.workspace_id === ws && (m.material_id === leaf || m.material_id === normalized));
        return { rows: hits.slice(0, 1), rowCount: Math.min(1, hits.length) };
      }
      if (text.includes('FROM tv_workspace_blobs')) {
        const [ws, sha] = params as [string, string];
        const hits = blobs.filter(b => b.workspace_id === ws && b.sha256 === sha);
        return { rows: hits.slice(0, 1), rowCount: Math.min(1, hits.length) };
      }
      if (text.startsWith('INSERT INTO tv_project_assets')) {
        const [ws, proj, aid, sha, cdn] = params as [string, string, string, string | null, string | null];
        assets.push({ workspace_id: ws, project_id: proj, asset_id: aid, blob_sha256: sha, remote_cdn_url: cdn });
        return { rows: [], rowCount: 1 };
      }
      if (text.startsWith('UPDATE tv_canvases SET graph')) {
        storedGraph = params?.[3] as Record<string, unknown>;
        revision += 1;
        return {
          rows: [{ id: 'canvas_1', graph: storedGraph, nodePositions: {}, revision: String(revision) }],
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

  return {
    db,
    assets,
    getGraph: () => storedGraph,
    getRevision: () => revision,
  };
}

test('OPEND-8432: external bind-asset binds verified workspace asset, marks downstream stale, publishes canvas:updated, and resolves for downstream readAsset', async () => {
  const assetUuid = '22222222-2222-4222-8222-222222222222';
  const sha = 'a'.repeat(64);
  const mock = createBindAssetMockDb({
    assets: [{ workspace_id: 'ws_test', project_id: 'proj_other', asset_id: assetUuid, blob_sha256: sha, remote_cdn_url: null }],
  });
  const published: Array<{ channel: string; payload: string }> = [];
  const bus = {
    client: {
      async publish(ch: string, payload: string) {
        published.push({ channel: ch, payload });
        return 1;
      },
    },
  } as unknown as Transport;

  const app = createActorApp();
  app.route('/projects', canvases(mock.db, { bus }));

  const res = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      assetId: `${assetUuid}.png`,
      sourceProjectId: 'proj_other',
      expectedRevision: '4',
      name: 'luli_portrait.png',
    }),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.projectId, 'proj_1');
  assert.equal(body.canvasId, 'canvas_1');
  assert.equal(body.nodeId, 'char_luli');
  assert.equal(body.assetId, assetUuid);
  assert.equal(body.kind, 'image');
  assert.equal(body.revision, '5');
  assert.equal(body.activeTakeIndex, 0);

  // Asset row copied into target project for downstream readAsset + assetFile resolution
  assert.ok(mock.assets.some(a => a.project_id === 'proj_1' && a.asset_id === assetUuid && a.blob_sha256 === sha));

  // Target node completed & compatible with resolveNodeOutputAssetId (OPEND-8354)
  const nodes = (mock.getGraph().nodes as Array<Record<string, unknown>>);
  const charNode = nodes.find(n => n.id === 'char_luli')!;
  const charData = charNode.data as Record<string, unknown>;
  assert.equal(charData.status, 'completed');
  assert.equal(charData.stale, false);
  assert.equal(charData.staleReason, undefined);
  assert.equal(charData.errorMessage, undefined);
  const resolvedForDownstream = resolveNodeOutputAssetId(charData);
  assert.deepEqual(resolvedForDownstream, { assetId: assetUuid, kind: 'image', contentType: 'image/png' });

  // Downstream video node with existing output is marked stale
  const shotNode = nodes.find(n => n.id === 'shot_1')!;
  assert.equal((shotNode.data as Record<string, unknown>).stale, true);

  // SSE canvas:updated published
  assert.equal(published.length, 1);
  assert.equal(published[0].channel, 'tv:events:ws:ws_test:proj:proj_1');
  const sse = JSON.parse(published[0].payload) as Record<string, unknown>;
  assert.equal(sse.type, 'canvas:updated');
  assert.equal((sse.payload as Record<string, unknown>).revision, '5');
});

test('OPEND-8432: bind-asset rejects external URLs, path traversal, cross-workspace/missing assets, kind mismatch, non-bindable nodes, and CAS conflicts', async () => {
  const sha = 'b'.repeat(64);
  const mock = createBindAssetMockDb({
    assets: [
      { workspace_id: 'ws_other', project_id: 'proj_1', asset_id: '33333333-3333-4333-8333-333333333333', blob_sha256: sha, remote_cdn_url: null },
      { workspace_id: 'ws_test', project_id: 'proj_1', asset_id: 'clip.mp4', blob_sha256: sha, remote_cdn_url: null },
    ],
  });
  const app = createActorApp();
  app.route('/projects', canvases(mock.db));

  // 1. External URL rejected (400 TV_UNVERIFIED_EXTERNAL_ASSET_FORBIDDEN)
  const extRes = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetId: 'https://evil.example.com/fake-portrait.png' }),
  });
  assert.equal(extRes.status, 400);
  assert.equal(((await extRes.json()) as Record<string, unknown>).error, 'TV_UNVERIFIED_EXTERNAL_ASSET_FORBIDDEN');

  // 2. Path traversal rejected (400 TV_UNVERIFIED_EXTERNAL_ASSET_FORBIDDEN)
  const travRes = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetId: '../../etc/passwd' }),
  });
  assert.equal(travRes.status, 400);
  assert.equal(((await travRes.json()) as Record<string, unknown>).error, 'TV_UNVERIFIED_EXTERNAL_ASSET_FORBIDDEN');

  // 3. Cross-workspace asset rejected (404 WORKSPACE_ASSET_NOT_FOUND)
  const crossWsRes = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetId: '33333333-3333-4333-8333-333333333333' }),
  });
  assert.equal(crossWsRes.status, 404);
  assert.equal(((await crossWsRes.json()) as Record<string, unknown>).error, 'WORKSPACE_ASSET_NOT_FOUND');

  // 4. Kind mismatch rejected (video asset on image node -> 400 ASSET_KIND_MISMATCH)
  const kindRes = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetId: 'clip.mp4' }),
  });
  assert.equal(kindRes.status, 400);
  assert.equal(((await kindRes.json()) as Record<string, unknown>).error, 'ASSET_KIND_MISMATCH');

  // 5. Non-bindable node type rejected (script -> 400 NODE_TYPE_NOT_BINDABLE)
  const scriptRes = await app.request('/projects/proj_1/canvases/canvas_1/nodes/script_1/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetId: 'clip.mp4' }),
  });
  assert.equal(scriptRes.status, 400);
  assert.equal(((await scriptRes.json()) as Record<string, unknown>).error, 'NODE_TYPE_NOT_BINDABLE');

  // 6. CAS revision conflict rejected (409 REVISION_CONFLICT)
  const casRes = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetId: 'clip.mp4', expectedRevision: '999' }),
  });
  assert.equal(casRes.status, 409);
  const casBody = (await casRes.json()) as Record<string, unknown>;
  assert.equal(casBody.error, 'REVISION_CONFLICT');
  assert.equal(casBody.currentRevision, '4');
});

test('OPEND-8432: internal Contract ② bind-asset route resolves tv_materials & tv_workspace_blobs and publishes canvas:updated', async () => {
  const sha = 'c'.repeat(64);
  const mock = createBindAssetMockDb({
    materials: [{ workspace_id: 'ws_test', material_id: 'mat_luli', blob_sha256: sha, name: 'luli_sheet.jpg' }],
    blobs: [{ workspace_id: 'ws_test', sha256: sha }],
  });
  const published: string[] = [];
  const bus = {
    client: {
      async publish(ch: string, payload: string) {
        published.push(`${ch}|${payload}`);
        return 1;
      },
    },
  } as unknown as Transport;

  const app = internalSuperAgentRoutes(mock.db, 'tok_secret_123', { bus });
  const res = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [INTERNAL_SERVICE_TOKEN_HEADER]: 'tok_secret_123',
      'x-od-workspace-id': 'ws_test',
    },
    body: JSON.stringify({ assetId: 'mat_luli', expectedRevision: '4' }),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.nodeId, 'char_luli');
  assert.equal(body.kind, 'image');
  assert.match(String(body.assetId), /^[a-f0-9-]{36}$/);
  assert.equal(published.length, 1);

  // Downstream resolution matches target UUID and relativePath preserves .jpg extension
  const charNode = (mock.getGraph().nodes as Array<Record<string, unknown>>).find(n => n.id === 'char_luli')!;
  const charData = charNode.data as Record<string, unknown>;
  assert.equal(resolveNodeOutputAssetId(charData)?.assetId, body.assetId);
  const firstOut = (charData.outputAssets as Array<Record<string, unknown>>)[0];
  assert.equal(firstOut.relativePath, `${body.assetId}.jpg`);
});

test('OPEND-8432 hardening: rejects bare-UUID video-on-image spoofing, unsupported .svg/.txt materials, unknown bare blob kind, and hidden adapt-studio assets', async () => {
  const sha = 'd'.repeat(64);
  const videoUuid = '11111111-1111-4111-8111-111111111111'; // owned by video node shot_1 on proj_1 canvas
  const bareUnknownUuid = '55555555-5555-4555-8555-555555555555';
  const adaptUuid = '66666666-6666-4666-8666-666666666666';
  const mock = createBindAssetMockDb({
    assets: [
      { workspace_id: 'ws_test', project_id: 'proj_1', asset_id: videoUuid, blob_sha256: sha, remote_cdn_url: null },
      { workspace_id: 'ws_test', project_id: 'proj_other', asset_id: bareUnknownUuid, blob_sha256: sha, remote_cdn_url: null },
      { workspace_id: 'ws_test', project_id: 'adapt-studio', asset_id: adaptUuid, blob_sha256: sha, remote_cdn_url: null },
    ],
    materials: [
      { workspace_id: 'ws_test', material_id: 'mat_svg', blob_sha256: sha, name: 'diagram.svg' },
    ],
  });
  const app = createActorApp();
  app.route('/projects', canvases(mock.db));

  // 1. Bare UUID known on canvas as video CANNOT be spoofed onto image node even with kind:'image'
  const spoofRes = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetId: videoUuid, kind: 'image' }),
  });
  assert.equal(spoofRes.status, 400);
  assert.equal(((await spoofRes.json()) as Record<string, unknown>).error, 'ASSET_KIND_MISMATCH');

  // 2. Unsupported material extension (.svg) rejected even if caller passes kind:'image'
  const svgRes = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetId: 'mat_svg', kind: 'image' }),
  });
  assert.equal(svgRes.status, 400);
  assert.equal(((await svgRes.json()) as Record<string, unknown>).error, 'ASSET_KIND_MISMATCH');

  // 3. Bare UUID with no verified canvas metadata and no blob header rejected EVEN IF caller passes kind:'image'
  const unknownRes = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetId: bareUnknownUuid, kind: 'image', name: 'spoof.png' }),
  });
  assert.equal(unknownRes.status, 400);
  assert.equal(((await unknownRes.json()) as Record<string, unknown>).error, 'ASSET_KIND_UNKNOWN');

  // 4. Hidden adapt-studio asset excluded from unscoped AND explicit sourceProjectId lookup
  const adaptUnscoped = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetId: adaptUuid, kind: 'image' }),
  });
  assert.equal(adaptUnscoped.status, 404);
  assert.equal(((await adaptUnscoped.json()) as Record<string, unknown>).error, 'WORKSPACE_ASSET_NOT_FOUND');

  const adaptExplicit = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetId: adaptUuid, sourceProjectId: 'adapt-studio', kind: 'image' }),
  });
  assert.equal(adaptExplicit.status, 404);
  assert.equal(((await adaptExplicit.json()) as Record<string, unknown>).error, 'WORKSPACE_ASSET_NOT_FOUND');

  // 5. Public route rejects adapt-studio as target project
  const adaptTarget = await app.request('/projects/adapt-studio/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assetId: videoUuid, kind: 'video' }),
  });
  assert.equal(adaptTarget.status, 404);
});

test('OPEND-8432 hardening: blobSha256 never trusts caller kind; sniffs S3 magic bytes and rejects video blob bound to image node', async () => {
  const videoSha = 'e'.repeat(64);
  const pngSha = 'f'.repeat(64);
  const unknownSha = '9'.repeat(64);
  const mp4Header = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00]);
  const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const randomBytes = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03, 0x04]);

  // Unit-check magic-byte classifier directly
  assert.deepEqual(sniffMediaKindFromHeader(mp4Header), { kind: 'video', ext: '.mp4' });
  assert.deepEqual(sniffMediaKindFromHeader(pngHeader), { kind: 'image', ext: '.png' });
  assert.equal(sniffMediaKindFromHeader(randomBytes, 'application/octet-stream'), undefined);
  assert.deepEqual(sniffMediaKindFromHeader(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), { kind: 'unsupported' });

  const mock = createBindAssetMockDb({
    blobs: [
      { workspace_id: 'ws_test', sha256: videoSha },
      { workspace_id: 'ws_test', sha256: pngSha },
      { workspace_id: 'ws_test', sha256: unknownSha },
    ],
  });
  const blobBytesByKey = new Map<string, Uint8Array>([
    [`ws/ws_test/blobs/${videoSha}`, mp4Header],
    [`ws/ws_test/blobs/${pngSha}`, pngHeader],
    [`ws/ws_test/blobs/${unknownSha}`, randomBytes],
  ]);
  const mockStorage = {
    signGet: async (key: string) => `https://s3.local/test-bucket/${key}`,
    client: {
      send: async (cmd: { input?: { Key?: string } }) => {
        const bytes = blobBytesByKey.get(cmd.input?.Key ?? '');
        if (!bytes) throw Object.assign(new Error('NoSuchKey'), { $metadata: { httpStatusCode: 404 } });
        return {
          ContentType: 'application/octet-stream',
          Body: { transformToByteArray: async () => bytes },
        };
      },
    },
  } as unknown as Storage;
  stores.set(mock.db, mockStorage);

  const app = createActorApp();
  app.route('/projects', canvases(mock.db));

  // 1. Video blob passed via blobSha256 + caller kind:'image' MUST be rejected with ASSET_KIND_MISMATCH
  const videoOnImg = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ blobSha256: videoSha, kind: 'image', name: 'spoof.png' }),
  });
  assert.equal(videoOnImg.status, 400);
  assert.equal(((await videoOnImg.json()) as Record<string, unknown>).error, 'ASSET_KIND_MISMATCH');

  // 1b. Video blob combined with unresolvable caller assetId:'spoof.png' MUST STILL sniff blob and reject with ASSET_KIND_MISMATCH
  const videoWithSpoofAssetId = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ blobSha256: videoSha, assetId: 'spoof.png', kind: 'image' }),
  });
  assert.equal(videoWithSpoofAssetId.status, 400);
  assert.equal(((await videoWithSpoofAssetId.json()) as Record<string, unknown>).error, 'ASSET_KIND_MISMATCH');

  // 2. Unidentifiable blob passed via blobSha256 + caller assetId:'spoof.png' + kind:'image' MUST reject with ASSET_KIND_UNKNOWN
  const unknownOnImg = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ blobSha256: unknownSha, assetId: 'spoof.png', kind: 'image', name: 'spoof.png' }),
  });
  assert.equal(unknownOnImg.status, 400);
  assert.equal(((await unknownOnImg.json()) as Record<string, unknown>).error, 'ASSET_KIND_UNKNOWN');

  // 3. Real uploaded PNG blob with no prior canvas metadata succeeds via S3 magic-byte verification
  const pngOnImg = await app.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ blobSha256: pngSha }),
  });
  assert.equal(pngOnImg.status, 200);
  const pngBody = (await pngOnImg.json()) as Record<string, unknown>;
  assert.equal(pngBody.kind, 'image');
  assert.match(String(pngBody.assetId), /^[a-f0-9-]{36}$/);
  const charNode = (mock.getGraph().nodes as Array<Record<string, unknown>>).find(n => n.id === 'char_luli')!;
  const out = ((charNode.data as Record<string, unknown>).outputAssets as Array<Record<string, unknown>>)[0];
  assert.equal(out.relativePath, `${pngBody.assetId}.png`);
});

test('OPEND-8555: internal S2S POST /projects/:projectId/assets/ingest verifies magic bytes & SHA-256, deduplicates S3 blobs, and bridges cleanly into bind-asset', async () => {
  const { createHash } = await import('node:crypto');
  const { internalSuperAgentRoutes } = await import('./internal.ts');

  const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  ]);
  const pngSha = createHash('sha256').update(pngBytes).digest('hex');

  const storedKeys = new Map<string, { body: Uint8Array; contentType?: string }>();
  const blobs = new Map<string, { size: number; s3Key: string }>();
  let putCalls = 0;

  const mock = createBindAssetMockDb({});
  const baseQuery = mock.db.query.bind(mock.db);
  const patchedQuery = async (sql: string, params: unknown[] = []) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.startsWith('SELECT 1 FROM tv_projects WHERE workspace_id = $1 AND project_id = $2')) {
      return { rows: params[1] === 'proj_1' ? [{ '?column?': 1 }] : [], rowCount: params[1] === 'proj_1' ? 1 : 0 };
    }
    if (q.startsWith('INSERT INTO tv_workspace_blobs')) {
      const [ws, sha, s3Key, size] = params as [string, string, string, number];
      blobs.set(`${ws}:${sha}`, { size, s3Key });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('SELECT asset_id FROM tv_project_assets WHERE workspace_id = $1 AND project_id = $2 AND blob_sha256 = $3')) {
      const [ws, proj, sha] = params as [string, string, string];
      const hit = mock.assets.find(a => a.workspace_id === ws && a.project_id === proj && a.blob_sha256 === sha);
      return { rows: hit ? [{ asset_id: hit.asset_id }] : [], rowCount: hit ? 1 : 0 };
    }
    if (q.startsWith('INSERT INTO tv_project_assets(workspace_id, project_id, asset_id, blob_sha256)')) {
      const [ws, proj, aid, sha] = params as [string, string, string, string];
      mock.assets.push({ workspace_id: ws, project_id: proj, asset_id: aid, blob_sha256: sha, remote_cdn_url: null });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('SELECT sha256 FROM tv_workspace_blobs WHERE workspace_id = $1 AND sha256 = $2')) {
      const [ws, sha] = params as [string, string];
      return { rows: blobs.has(`${ws}:${sha}`) ? [{ sha256: sha }] : [], rowCount: blobs.has(`${ws}:${sha}`) ? 1 : 0 };
    }
    return baseQuery(sql, params);
  };
  const db = {
    query: patchedQuery,
    connect: async () => ({ query: patchedQuery, release: () => {} }),
  } as unknown as Pool;

  const storage = {
    signGet: async (key: string) => `https://s3.local/test-bucket/${key}`,
    client: {
      send: async (cmd: { input?: { Key?: string } }) => {
        const hit = cmd.input?.Key ? storedKeys.get(cmd.input.Key) : undefined;
        if (!hit) throw new Error('NoSuchKey');
        return { ContentType: hit.contentType, Body: { transformToByteArray: async () => hit.body } };
      },
    },
    exists: async (key: string) => storedKeys.has(key),
    put: async (key: string, body: Uint8Array, contentType?: string) => {
      putCalls += 1;
      storedKeys.set(key, { body: new Uint8Array(body), contentType });
    },
  } as unknown as Storage;

  const internalApp = internalSuperAgentRoutes(db, 'svc-secret', { storage });
  const baseHeaders = {
    'x-internal-service-token': 'svc-secret',
    'x-od-workspace-id': 'ws_test',
    'x-od-member-id': 'mem_1',
    'x-od-workspace-type': 'personal',
    'x-od-writable': '1',
  };

  // 1. Reject spoofed SVG payload before touching S3 or DB
  const svgRes = await internalApp.request('/projects/proj_1/assets/ingest', {
    method: 'POST',
    headers: { ...baseHeaders, 'x-od-asset-filename': 'spoof.png', 'x-od-asset-mime': 'image/png' },
    body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
  });
  assert.equal(svgRes.status, 400);
  assert.equal(((await svgRes.json()) as Record<string, unknown>).error, 'UNSUPPORTED_MEDIA_TYPE');
  assert.equal(putCalls, 0);

  // 2. Reject digest mismatch
  const badShaRes = await internalApp.request('/projects/proj_1/assets/ingest', {
    method: 'POST',
    headers: { ...baseHeaders, 'x-od-asset-sha256': '0'.repeat(64) },
    body: pngBytes,
  });
  assert.equal(badShaRes.status, 400);
  assert.equal(((await badShaRes.json()) as Record<string, unknown>).error, 'DIGEST_MISMATCH');
  assert.equal(putCalls, 0);

  // 3. Reject read-only workspace
  const roRes = await internalApp.request('/projects/proj_1/assets/ingest', {
    method: 'POST',
    headers: { ...baseHeaders, 'x-od-writable': '0' },
    body: pngBytes,
  });
  assert.equal(roRes.status, 403);

  // 4. First valid ingest uploads to S3 and creates tv_project_assets row
  const ingest1 = await internalApp.request('/projects/proj_1/assets/ingest', {
    method: 'POST',
    headers: {
      ...baseHeaders,
      'x-od-asset-filename': encodeURIComponent('product_F018.png'),
      'x-od-asset-mime': 'image/png',
      'x-od-asset-sha256': pngSha,
    },
    body: pngBytes,
  });
  assert.equal(ingest1.status, 201);
  const body1 = (await ingest1.json()) as Record<string, unknown>;
  assert.equal(body1.kind, 'image');
  assert.equal(body1.blobSha256, pngSha);
  assert.equal(body1.deduplicated, false);
  assert.equal(putCalls, 1);

  // 5. Repeat ingest of identical bytes is idempotent and deduplicated (0 extra S3 puts)
  const ingest2 = await internalApp.request('/projects/proj_1/assets/ingest', {
    method: 'POST',
    headers: { ...baseHeaders, 'x-od-asset-sha256': pngSha },
    body: pngBytes,
  });
  assert.equal(ingest2.status, 201);
  const body2 = (await ingest2.json()) as Record<string, unknown>;
  assert.equal(body2.assetId, body1.assetId);
  assert.equal(body2.deduplicated, true);
  assert.equal(putCalls, 1);

  // 6. Subsequent internal bind-asset binds the ingested asset onto char_luli cleanly
  const bindRes = await internalApp.request('/projects/proj_1/canvases/canvas_1/nodes/char_luli/bind-asset', {
    method: 'POST',
    headers: { ...baseHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({
      workspaceId: 'ws_test',
      assetId: body1.assetId,
      name: 'product_F018.png',
    }),
  });
  assert.equal(bindRes.status, 200);
  const bindBody = (await bindRes.json()) as Record<string, unknown>;
  assert.equal(bindBody.assetId, body1.assetId);
  assert.equal(bindBody.kind, 'image');
});
