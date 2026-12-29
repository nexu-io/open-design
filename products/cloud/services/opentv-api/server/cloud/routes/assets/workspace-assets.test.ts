import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildWorkspaceAssetFileUrl,
  buildWorkspaceAssetPreviewUrl,
  classifyCrossStudioSource,
  getCrossStudioBadgeLabel,
  inferUploadMimeType,
  isCrossStudioAsset,
  isSafeWorkspaceAssetFileUrl,
  sanitizeCrossStudioFilename,
  toWorkspaceModalityParam,
  toWorkspaceSourceParam,
  workspaceLibraryAssetToAssetItem,
} from '../../../../../../packages/opentv-shared/workspace-assets.ts';

test('workspace-assets classifies cross-studio sources and maps API query params', () => {
  assert.equal(classifyCrossStudioSource('generated'), 'design');
  assert.equal(classifyCrossStudioSource('game'), 'game');
  assert.equal(classifyCrossStudioSource('render'), 'motion');
  assert.equal(classifyCrossStudioSource('upload'), 'upload');
  assert.equal(classifyCrossStudioSource(undefined), 'design');

  assert.equal(toWorkspaceSourceParam('all'), undefined);
  assert.equal(toWorkspaceSourceParam('design'), 'generated');
  assert.equal(toWorkspaceSourceParam('game'), 'game');
  assert.equal(toWorkspaceSourceParam('motion'), 'render');
  assert.equal(toWorkspaceSourceParam('upload'), 'upload');

  assert.equal(toWorkspaceModalityParam('all'), undefined);
  assert.equal(toWorkspaceModalityParam('image'), 'image');
  assert.equal(toWorkspaceModalityParam('video'), 'video');
  assert.equal(toWorkspaceModalityParam('audio'), 'audio');
  assert.equal(toWorkspaceModalityParam('model3d'), '3d');
  assert.equal(toWorkspaceModalityParam('script'), undefined);
});

test('workspace-assets converts Design, Game, and Motion assets with pinned version URLs', () => {
  const gameAsset = workspaceLibraryAssetToAssetItem({
    id: 'asset-game-1',
    name: 'boss-capture',
    modality: 'video',
    currentVersionId: 'ver-2',
    versions: [
      { id: 'ver-1', source: 'game', filename: 'old.mp4', mimeType: 'video/mp4', bytes: 1000 },
      {
        id: 'ver-2',
        source: 'game',
        filename: 'boss-capture.mp4',
        mimeType: 'video/mp4',
        bytes: 409600,
        duration: 6.5,
        width: 1920,
        height: 1080,
        sha256: 'a'.repeat(64),
        game: { id: 'g-1', title: 'Cyber Blade' },
      },
    ],
  });
  assert.ok(gameAsset);
  assert.equal(gameAsset.kind, 'video');
  assert.equal(gameAsset.projectId, '');
  assert.equal(gameAsset.projectName, 'Cyber Blade');
  assert.equal(gameAsset.durationSec, 6.5);
  assert.equal(gameAsset.sha256, 'a'.repeat(64));
  assert.equal(isCrossStudioAsset(gameAsset), true);
  assert.equal(gameAsset.crossStudio?.studio, 'game');
  assert.equal(gameAsset.crossStudio?.fileUrl, '/motion-api/assets/asset-game-1/versions/ver-2/file');
  assert.equal(gameAsset.crossStudio?.thumbnailUrl, '/motion-api/assets/asset-game-1/versions/ver-2/file');
  assert.equal(getCrossStudioBadgeLabel(gameAsset.crossStudio!, true), '游戏工作室 · Cyber Blade');

  const designPoster = workspaceLibraryAssetToAssetItem({
    id: 'asset-design-9',
    name: 'key-visual-poster',
    modality: 'image',
    currentVersionId: 'ver-p1',
    versions: [
      {
        id: 'ver-p1',
        source: 'generated',
        filename: 'poster.png',
        mimeType: 'image/png',
        bytes: 204800,
        width: 1024,
        height: 1536,
        prompt: 'Neon film poster',
        model: 'nano-banana-3',
      },
    ],
  });
  assert.ok(designPoster);
  assert.equal(designPoster.kind, 'image');
  assert.equal(designPoster.prompt, 'Neon film poster');
  assert.equal(designPoster.crossStudio?.studio, 'design');
  assert.equal(
    designPoster.crossStudio?.thumbnailUrl,
    '/motion-api/assets/asset-design-9/versions/ver-p1/thumbnail?spec=w320',
  );
  assert.equal(
    buildWorkspaceAssetPreviewUrl('asset-design-9', 'ver-p1', 'image/gif'),
    buildWorkspaceAssetFileUrl('asset-design-9', 'ver-p1'),
  );
});

test('workspace-assets skips trashed entries and validates safe same-origin file URLs', () => {
  const trashed = workspaceLibraryAssetToAssetItem({
    id: 'a-trash',
    name: 'deleted.png',
    modality: 'image',
    trashedAt: 1700000000000,
    currentVersionId: 'v1',
    versions: [{ id: 'v1', source: 'upload', mimeType: 'image/png' }],
  });
  assert.equal(trashed, null);

  assert.equal(isSafeWorkspaceAssetFileUrl('/motion-api/assets/a1/versions/v1/file'), true);
  assert.equal(isSafeWorkspaceAssetFileUrl('https://evil.example/motion-api/assets/a1/versions/v1/file'), false);
  assert.equal(isSafeWorkspaceAssetFileUrl('/motion-api/assets/a1/versions/v1/file?redirect=http://x'), false);
  assert.equal(isSafeWorkspaceAssetFileUrl('/api/opentv/assets/foo'), false);

  assert.equal(sanitizeCrossStudioFilename('poster/hero:01', 'image/png'), 'poster_hero_01.png');
  assert.equal(sanitizeCrossStudioFilename('clip.mp4', 'video/mp4'), 'clip.mp4');
  assert.equal(inferUploadMimeType('scene.webp', 'application/octet-stream', 'image'), 'image/webp');
  assert.equal(inferUploadMimeType('untitled', undefined, 'video'), 'video/mp4');
});

test('storage.signGet emits immutable private Cache-Control and bucket-aligned deterministic URLs for inline blob previews', async () => {
  const { alignPresignDate, blobKey, storage } = await import('../../storage/index.ts');
  const { computeSignedUrlExpiresAt } = await import('./media.ts');

  const store = storage({
    S3_BUCKET: 'test-bucket',
    S3_REGION: 'us-east-1',
    S3_ENDPOINT: 'https://s3.example.test',
    S3_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE',
    S3_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    S3_PRESIGN_GET_TTL_SEC: '900',
  });
  const key = blobKey('ws_1', 'a'.repeat(64));

  const t1 = Date.UTC(2026, 11, 25, 2, 11, 12);
  const t2 = Date.UTC(2026, 11, 25, 2, 14, 59);
  const t3 = Date.UTC(2026, 11, 25, 2, 15, 0);
  assert.equal(alignPresignDate(t1, 900).toISOString(), '2026-12-25T02:10:00.000Z');
  assert.equal(alignPresignDate(t2, 900).toISOString(), '2026-12-25T02:10:00.000Z');
  assert.equal(alignPresignDate(t3, 900).toISOString(), '2026-12-25T02:15:00.000Z');

  const urlA = await store.signGet(key, { signingDate: alignPresignDate(t1, 900) });
  const urlB = await store.signGet(key, { signingDate: alignPresignDate(t2, 900) });
  assert.equal(urlA, urlB, 'requests within the same time bucket must emit identical presigned URLs for browser caching');

  const previewUrl = new URL(await store.signGet(key));
  assert.equal(previewUrl.searchParams.get('response-cache-control'), 'private, max-age=900, immutable');
  assert.equal(previewUrl.searchParams.get('response-content-disposition'), null);

  const downloadUrl = new URL(await store.signGet(key, { responseContentDisposition: 'attachment; filename="a.png"' }));
  assert.equal(downloadUrl.searchParams.get('response-cache-control'), null);
  assert.equal(downloadUrl.searchParams.get('response-content-disposition'), 'attachment; filename="a.png"');

  const exactExpiry = computeSignedUrlExpiresAt(
    'https://s3.example.test/bucket/key?X-Amz-Date=20261223T080000Z&X-Amz-Expires=900',
    900,
    Date.UTC(2026, 11, 23, 8, 5, 0),
  );
  assert.equal(exactExpiry, '2026-12-23T08:15:00.000Z');
});

test('listAssets filters kind, projectIds, and coversOnly before signing S3 URLs', async () => {
  const { listAssets, stores } = await import('./media.ts');
  const signedKeys: string[] = [];
  const queryParams: unknown[][] = [];
  const fakeDb = {
    async query(sql: string, params: unknown[] = []) {
      queryParams.push(params);
      if (sql.includes('FROM tv_project_assets')) {
        return {
          rows: [
            { projectId: 'p1', projectName: 'P1', assetId: 'img-gen-1.png', blobSha256: '1'.repeat(64), remoteCdnUrl: null, sizeBytes: '100', createdAt: '2026-12-24T00:00:00Z' },
            { projectId: 'p1', projectName: 'P1', assetId: 'img-gen-2.png', blobSha256: '2'.repeat(64), remoteCdnUrl: null, sizeBytes: '100', createdAt: '2026-12-24T00:00:00Z' },
            { projectId: 'p1', projectName: 'P1', assetId: 'img-up-1.png', blobSha256: '3'.repeat(64), remoteCdnUrl: null, sizeBytes: '100', createdAt: '2026-12-24T00:00:00Z' },
            { projectId: 'p1', projectName: 'P1', assetId: 'clip-1.mp4', blobSha256: '4'.repeat(64), remoteCdnUrl: null, sizeBytes: '900', createdAt: '2026-12-24T00:00:00Z' },
          ],
          rowCount: 4,
        };
      }
      if (sql.includes('FROM tv_canvases')) {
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
                      outputAssets: [
                        { id: 'img-gen-1.png', relativePath: 'img-gen-1.png', kind: 'image' },
                        { id: 'img-gen-2.png', relativePath: 'img-gen-2.png', kind: 'image' },
                      ],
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
  } as unknown as import('pg').Pool;

  stores.set(fakeDb, {
    async signGet(key: string) {
      signedKeys.push(key);
      return `https://s3.example.test/${key}`;
    },
  } as unknown as import('../../storage/index.ts').Storage);

  const items = await listAssets(
    fakeDb,
    { workspaceId: 'ws-1', memberId: 'm1', workspaceType: 'personal' },
    undefined,
    '',
    { kind: 'image', projectIds: ['p1'], coversOnly: true },
  );

  assert.deepEqual(queryParams[0]?.[5], ['p1']);
  assert.deepEqual(items.map(i => `${i.assetId}:${i.source}`), ['img-gen-1.png:generated', 'img-up-1.png:uploaded']);
  assert.equal(signedKeys.length, 2, 'must not sign videos or redundant cover images');
});

test('POST /assets/sign resolves prefixed paths, tolerates partial missing IDs in batch, and still 404s when none match or project is unreadable', async () => {
  const { Hono } = await import('hono');
  const { assets } = await import('./index.ts');
  const { resolveAssetLookupCandidates } = await import('./media.ts');
  type CloudEnv = import('../../auth/session.ts').CloudEnv;
  type Pool = import('pg').Pool;
  type Storage = import('../../storage/index.ts').Storage;

  const uuidA = '11111111-1111-4111-8111-111111111111';
  const uuidB = '22222222-2222-4222-8222-222222222222';
  assert.deepEqual(
    resolveAssetLookupCandidates(`assets/${uuidA}.mp4`),
    [`assets/${uuidA}.mp4`, `${uuidA}.mp4`, uuidA],
  );
  assert.deepEqual(
    resolveAssetLookupCandidates(`remote/${uuidB}.mp4`),
    [`remote/${uuidB}.mp4`, `${uuidB}.mp4`, uuidB],
  );

  let unreadableProject = false;
  const stored = new Map<string, { asset_id: string; blob_sha256: string; remote_cdn_url: string | null }>([
    [uuidA, { asset_id: uuidA, blob_sha256: 'a'.repeat(64), remote_cdn_url: null }],
    [uuidB, { asset_id: uuidB, blob_sha256: 'b'.repeat(64), remote_cdn_url: null }],
  ]);
  const db = {
    async query(_sql: string, params?: unknown[]) {
      if (unreadableProject) return { rows: [], rowCount: 0 };
      const lookupIds = Array.isArray(params?.[2]) ? (params![2] as string[]) : [];
      const rows = lookupIds.map(id => stored.get(id)).filter((r): r is NonNullable<typeof r> => Boolean(r));
      return { rows, rowCount: rows.length };
    },
  } as unknown as Pool;
  const mockStorage = {
    async signGet(key: string) {
      return `https://s3.example.test/${key}?X-Amz-Date=20261224T120000Z&X-Amz-Expires=900&X-Amz-Signature=sig`;
    },
    async exists() {
      return true;
    },
  } as unknown as Storage;

  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    c.set('actor', { workspaceId: 'ws-1', memberId: 'm-1', role: 'editor', appUserId: 'u-1', writable: true });
    await next();
  });
  app.route('/assets', assets(db, mockStorage));

  // 1. Batch with prefixed paths + one stale/deleted asset signs valid entries instead of poisoning the whole batch with 404.
  const partialRes = await app.request('/assets/sign', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      projectId: 'p1',
      assetIds: [`assets/${uuidA}.mp4`, `remote/${uuidB}.mp4`, 'deleted-clip-999.mp4'],
    }),
  });
  assert.equal(partialRes.status, 200);
  const partialBody = (await partialRes.json()) as {
    urls: Record<string, { url: string }>;
    missing?: string[];
  };
  assert.ok(partialBody.urls[`assets/${uuidA}.mp4`]?.url.includes('a'.repeat(64)));
  assert.ok(partialBody.urls[`remote/${uuidB}.mp4`]?.url.includes('b'.repeat(64)));
  assert.deepEqual(partialBody.missing, ['deleted-clip-999.mp4']);

  // 2. Single missing asset (e.g. renewMedia on deleted asset) STILL returns 404.
  const missingOneRes = await app.request('/assets/sign', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: 'p1', assetIds: ['deleted-clip-999.mp4'] }),
  });
  assert.equal(missingOneRes.status, 404);

  // 3. Unreadable / unauthorized project STILL returns 404 even for valid asset IDs.
  unreadableProject = true;
  const hiddenRes = await app.request('/assets/sign', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: 'p1', assetIds: [uuidA] }),
  });
  assert.equal(hiddenRes.status, 404);
});

test('OPEND-9146: listAssets recovers legacy misclassified MP4 via 64-byte Range sniff, overrides stale image node, and signs ResponseContentType', async () => {
  const { listAssets, stores } = await import('./media.ts');
  const { uploadCloudBlob } = await import('../../../../../../packages/opentv-shared/cloud-upload.ts');
  type Pool = import('pg').Pool;
  type Storage = import('../../storage/index.ts').Storage;

  const legacyUuid = '47474747-4747-4747-4747-474747474747';
  const freshUuid = '58585858-5858-4858-8858-585858585858';
  const mp4Sha = 'c'.repeat(64);
  const freshSha = 'd'.repeat(64);
  const mp4Header = Uint8Array.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

  const backfilledMimes: Array<{ sha: string; mime: string }> = [];
  const signCalls: Array<{ key: string; options?: Record<string, unknown> }> = [];
  const fakeDb = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('UPDATE tv_workspace_blobs')) {
        backfilledMimes.push({ sha: String(params[1]), mime: String(params[2]) });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM tv_project_assets')) {
        return {
          rows: [
            {
              projectId: 'proj-47',
              projectName: 'Project 47',
              assetId: legacyUuid,
              blobSha256: mp4Sha,
              remoteCdnUrl: null,
              filename: null,
              assetMimeType: null,
              blobMimeType: null,
              sizeBytes: '500000000',
              createdAt: '2026-12-25T04:20:00Z',
            },
            {
              projectId: 'proj-47',
              projectName: 'Project 47',
              assetId: freshUuid,
              blobSha256: freshSha,
              remoteCdnUrl: null,
              filename: 'OTVC70-500MB.mp4',
              assetMimeType: 'video/mp4',
              blobMimeType: 'video/mp4',
              sizeBytes: '500000000',
              createdAt: '2026-12-25T04:25:00Z',
            },
          ],
          rowCount: 2,
        };
      }
      if (sql.includes('FROM tv_canvases')) {
        // Simulate Project 47 where the legacy MP4 was previously added into an image node as kind='other'
        return {
          rows: [
            {
              projectId: 'proj-47',
              canvasId: 'canvas-1',
              graph: {
                nodes: [
                  {
                    id: 'n-broken-img',
                    type: 'image',
                    data: {
                      outputAssets: [
                        { id: legacyUuid, relativePath: legacyUuid, name: `${legacyUuid}.png`, kind: 'other' },
                      ],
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

  const fakeStore = {
    async readHead(key: string) {
      if (key.endsWith(mp4Sha)) return mp4Header;
      return null;
    },
    async signGet(key: string, options?: Record<string, unknown>) {
      signCalls.push({ key, options });
      const ct = options?.responseContentType
        ? `&response-content-type=${encodeURIComponent(String(options.responseContentType))}`
        : '';
      return `https://s3.example.test/${key}?X-Amz-Date=20261225T042500Z&X-Amz-Expires=900${ct}`;
    },
  } as unknown as Storage;
  stores.set(fakeDb, fakeStore);

  const videos = await listAssets(fakeDb, 'ws-1', 'proj-47', '', { kind: 'video' });
  assert.equal(videos.length, 2);

  const legacy = videos.find(v => v.assetId === legacyUuid)!;
  assert.equal(legacy.kind, 'video');
  assert.equal(legacy.mimeType, 'video/mp4');
  assert.equal(legacy.name, `${legacyUuid}.mp4`);
  assert.equal(legacy.relativePath, `${legacyUuid}.mp4`);
  assert.ok(legacy.url.includes('response-content-type=video%2Fmp4'));
  assert.deepEqual(backfilledMimes, [{ sha: mp4Sha, mime: 'video/mp4' }]);

  const fresh = videos.find(v => v.assetId === freshUuid)!;
  assert.equal(fresh.kind, 'video');
  assert.equal(fresh.mimeType, 'video/mp4');
  assert.equal(fresh.name, 'OTVC70-500MB.mp4');
  // relativePath stays keyed by assetId so /assets/sign, copy, and delete resolve tv_project_assets.asset_id
  assert.equal(fresh.relativePath, `${freshUuid}.mp4`);
  assert.ok(fresh.url.includes('response-content-type=video%2Fmp4'));

  // Verify uploadCloudBlob sends original filename & MIME on /assets/uploads/init
  const seenInitBodies: Array<Record<string, unknown>> = [];
  const file = new File([mp4Header], 'OTVC70-500MB.mp4', { type: 'video/mp4' });
  const uploaded = await uploadCloudBlob<{ blobSha256: string }>(
    async (path, init) => {
      if (path.endsWith('/init')) {
        seenInitBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return { deduplicated: true, blobSha256: freshSha } as never;
      }
      throw new Error(`unexpected request: ${path}`);
    },
    async () => '"etag"',
    new AbortController().signal,
    file,
    'proj-47',
  );
  assert.equal(uploaded.blobSha256, freshSha);
  assert.equal(seenInitBodies[0]?.filename, 'OTVC70-500MB.mp4');
  assert.equal(seenInitBodies[0]?.mimeType, 'video/mp4');
});

test('OPEND-9146: reconcileLegacyCanvasNodes repairs persisted broken image nodes into video nodes while preserving IDs and edges, and signed() neutralizes active SVG/HTML MIME', async () => {
  const { reconcileLegacyCanvasNodes, signed, stores } = await import('./media.ts');
  type Pool = import('pg').Pool;
  type Storage = import('../../storage/index.ts').Storage;

  const legacyUuid = '47474747-4747-4747-4747-474747474747';
  const mp4Sha = 'e'.repeat(64);
  const mp4Header = Uint8Array.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  const persistedGraphs: Array<{ canvasId: string; graph: Record<string, unknown>; expectedRev: string }> = [];

  const fakeDb = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('FROM tv_project_assets')) {
        return {
          rows: [
            {
              assetId: legacyUuid,
              blobSha256: mp4Sha,
              filename: null,
              assetMimeType: null,
              blobMimeType: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('UPDATE tv_workspace_blobs')) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('UPDATE tv_canvases')) {
        persistedGraphs.push({
          canvasId: String(params[2]),
          graph: params[3] as Record<string, unknown>,
          expectedRev: String(params[4]),
        });
        return { rows: [{ revision: '4' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const signOptsSeen: Array<Record<string, unknown> | undefined> = [];
  const fakeStore = {
    async readHead() {
      return mp4Header;
    },
    async signGet(key: string, options?: Record<string, unknown>) {
      signOptsSeen.push(options);
      return `https://s3.example.test/${key}?X-Amz-Date=20261225T073000Z&X-Amz-Expires=900`;
    },
  } as unknown as Storage;
  stores.set(fakeDb, fakeStore);

  const originalEdges = [{ id: 'e-1', source: 'n-mp4', target: 'n-next' }];
  const [repaired] = await reconcileLegacyCanvasNodes(fakeDb, 'ws-1', 'proj-47', [
    {
      id: 'canvas-1',
      revision: '3',
      graph: {
        nodes: [
          {
            id: 'n-mp4',
            type: 'image',
            position: { x: 120, y: 240 },
            data: {
              label: `${legacyUuid}.png`,
              status: 'completed',
              outputAssets: [
                { id: legacyUuid, relativePath: legacyUuid, name: `${legacyUuid}.png`, kind: 'other' },
              ],
            },
          },
        ],
        edges: originalEdges,
      },
    },
  ]);

  assert.equal(repaired.revision, '4');
  assert.equal(persistedGraphs.length, 1);
  assert.equal(persistedGraphs[0]?.expectedRev, '3');
  const repairedGraph = repaired.graph as { nodes: Array<Record<string, unknown>>; edges: unknown[] };
  assert.deepEqual(repairedGraph.edges, originalEdges);
  const repairedNode = repairedGraph.nodes[0]!;
  assert.equal(repairedNode.id, 'n-mp4');
  assert.equal(repairedNode.type, 'video');
  assert.deepEqual(repairedNode.position, { x: 120, y: 240 });
  const repairedData = repairedNode.data as { label: string; outputAssets: Array<Record<string, unknown>> };
  assert.equal(repairedData.label, `${legacyUuid}.mp4`);
  assert.equal(repairedData.outputAssets[0]?.kind, 'video');
  assert.equal(repairedData.outputAssets[0]?.mimeType, 'video/mp4');
  assert.equal(repairedData.outputAssets[0]?.relativePath, `${legacyUuid}.mp4`);

  // Verify signed() neutralizes active SVG/HTML MIME types to octet-stream + attachment
  await signed(fakeStore, 'ws-1', { blob_sha256: mp4Sha, mime_type: 'image/svg+xml' });
  await signed(fakeStore, 'ws-1', { blob_sha256: mp4Sha, mime_type: 'text/html' });
  assert.equal(signOptsSeen[0]?.responseContentType, 'application/octet-stream');
  assert.ok(String(signOptsSeen[0]?.responseContentDisposition).startsWith('attachment;'));
  assert.equal(signOptsSeen[1]?.responseContentType, 'application/octet-stream');
  assert.ok(String(signOptsSeen[1]?.responseContentDisposition).startsWith('attachment;'));
});

test('batch image takes keep generated provenance without canvas references', async () => {
  const { listAssets } = await import('./media.ts');
  const { writeTake } = await import('../../workers/gen/media.ts');
  const rows: unknown[] = [];
  const db = {
    async query(sql: string, args: unknown[]) {
      if (sql.includes('SELECT r.project_id')) return { rows: [{ project_id: 'p', canvas_id: 'c', node_id: 'image' }] };
      if (sql.includes('INSERT INTO tv_project_assets')) {
        assert.match(sql, /generated_kind,mime_type/);
        rows.push({ projectId: args[1], assetId: args[2], generatedKind: args[4], assetMimeType: args[5] });
      }
      if (sql.includes('FROM tv_project_assets')) {
        assert.match(sql, /a.generated_kind/);
        return { rows };
      }
      return { rows: [], rowCount: 1 };
    },
  };
  for (const job of ['first', 'second']) {
    await writeTake(db as unknown as import('pg').PoolClient, 'ws', job, '1',
      { sha: 'b'.repeat(64), size: 3, contentType: 'image/jpeg' }, 'image');
  }
  const items = await listAssets(db as unknown as import('pg').Pool,
    { workspaceId: 'ws', memberId: 'm', workspaceType: 'personal' }, undefined, '');
  assert.deepEqual(items.map(i => [i.assetId, i.kind, i.source, i.mimeType]), [
    ['first', 'image', 'generated', 'image/jpeg'], ['second', 'image', 'generated', 'image/jpeg'],
  ]);
});
