import assert from 'node:assert/strict';
import test from 'node:test';
import { switchWorkspace } from '../web/src/api/cloud.ts';
import {
  MAX_PERSISTED_SIGNED_ENTRIES,
  PROACTIVE_REFRESH_LEAD_MS,
  SIGNED_ASSET_STORAGE_PREFIX,
  assetItem,
  computeNextSignedRefreshDelayMs,
  getSignedCacheVersion,
  seedSignedAssetUrls,
  signedUrl,
  subscribeSignedAssets,
  type AssetRow,
} from '../web/src/api/cloudAssetCache.ts';
import {
  collectTimelineClipAssetGroups,
  refreshExpiringTimelineAssets,
  signAssets,
  signCanvases,
} from '../web/src/api/cloudAssets.ts';
import { isExpiredSignedAssetUrl, isExpiringSignedAssetUrl } from '../../opentv-shared/asset-urls.ts';
import { resolveTimelineClipMediaCandidates } from '../web/src/components/workbenches/videoeditor/timelineUtils.ts';

function installMemorySessionStorage() {
  const store = new Map<string, string>();
  let throwOnSet = false;
  const storage = {
    get length() { return store.size; },
    clear() { store.clear(); },
    key(index: number) { return [...store.keys()][index] ?? null; },
    getItem(key: string) { return store.get(key) ?? null; },
    removeItem(key: string) { store.delete(key); },
    setItem(key: string, value: string) {
      if (throwOnSet) throw new Error('QuotaExceededError');
      store.set(key, value);
    },
  } as unknown as Storage;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { value: storage, configurable: true, writable: true });
  return {
    store,
    setThrowOnSet(next: boolean) { throwOnSet = next; },
    restore() {
      if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
      else delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
    },
  };
}

test('seedSignedAssetUrls caches presigned https URLs and returns only unsigned rows (OPEND-8412)', () => {
  switchWorkspace('ws_test_8412');
  try {
    const signedRow: AssetRow = {
      projectId: 'proj-1',
      assetId: '62e05806-cb43-45c4-ab8e-685d3dd0047c',
      relativePath: '62e05806-cb43-45c4-ab8e-685d3dd0047c.png',
      url: 'https://s3.example.test/ws/ws_test_8412/blobs/abc?X-Amz-Expires=900',
      previewUrl: 'https://s3.example.test/ws/ws_test_8412/blobs/abc?X-Amz-Expires=900',
    };
    const unsignedRow: AssetRow = {
      projectId: 'proj-2',
      assetId: 'assets/raw.png',
      url: '/api/opentv/assets/proj-2/assets%2Fraw.png/file',
    };

    const pending = seedSignedAssetUrls([signedRow, unsignedRow]);
    assert.deepEqual(
      pending.map(row => `${row.projectId}:${row.assetId}`),
      ['proj-2:assets/raw.png'],
    );
    assert.equal(
      signedUrl('proj-1', '62e05806-cb43-45c4-ab8e-685d3dd0047c.png'),
      signedRow.url,
    );
    assert.equal(
      signedUrl('proj-1', '62e05806-cb43-45c4-ab8e-685d3dd0047c'),
      signedRow.url,
    );
    assert.equal(signedUrl('proj-2', 'assets/raw.png'), '');
  } finally {
    switchWorkspace(undefined);
  }
});

test('signed URLs persist across same-workspace reloads in sessionStorage, respect safety buffer, cap size, and clear on workspace switch', async () => {
  const ss = installMemorySessionStorage();
  try {
    switchWorkspace('ws_cache_a');
    let signCalls = 0;
    const futureExpiry = new Date(Date.now() + 15 * 60_000).toISOString();
    const stableUrl = 'https://s3.example.test/ws/ws_cache_a/blobs/sha1?X-Amz-Expires=900&response-cache-control=private%2C%20max-age%3D900%2C%20immutable';

    await signAssets(
      async <T,>() => {
        signCalls += 1;
        return { urls: { 'asset-1': { url: stableUrl, expiresAt: futureExpiry } } } as T;
      },
      'proj-a',
      ['asset-1'],
    );
    assert.equal(signCalls, 1);
    assert.equal(signedUrl('proj-a', 'asset-1'), stableUrl);
    assert.ok(ss.store.has(SIGNED_ASSET_STORAGE_PREFIX + 'ws_cache_a'));

    // Simulate iframe/page reload in the same workspace (fresh AbortSignal, same workspaceId).
    switchWorkspace('ws_cache_a');
    assert.equal(signedUrl('proj-a', 'asset-1'), stableUrl);

    // signAssets skips network call because hydrated URL is still fresh.
    await signAssets(
      async <T,>() => {
        signCalls += 1;
        return { urls: {} } as T;
      },
      'proj-a',
      ['asset-1'],
    );
    assert.equal(signCalls, 1);

    // seedSignedAssetUrls preserves the already-cached URL when the immutable S3 blob path is
    // unchanged (so background GET /assets refreshes never bust browser disk cache), but replaces
    // it immediately if the asset points to a new SHA-256 blob path.
    const sameBlobNewSig = 'https://s3.example.test/ws/ws_cache_a/blobs/sha1?X-Amz-Date=20261223T090500Z&X-Amz-Expires=900&X-Amz-Signature=different';
    seedSignedAssetUrls([{ projectId: 'proj-a', assetId: 'asset-1', url: sameBlobNewSig }]);
    assert.equal(signedUrl('proj-a', 'asset-1'), stableUrl);
    assert.equal(assetItem({ projectId: 'proj-a', assetId: 'asset-1', url: sameBlobNewSig }).url, stableUrl);

    const newBlobUrl = 'https://s3.example.test/ws/ws_cache_a/blobs/sha2?X-Amz-Expires=900';
    seedSignedAssetUrls([{ projectId: 'proj-a', assetId: 'asset-1', url: newBlobUrl }]);
    assert.equal(signedUrl('proj-a', 'asset-1'), newBlobUrl);
    assert.equal(assetItem({ projectId: 'proj-a', assetId: 'asset-1', url: newBlobUrl }).url, newBlobUrl);

    // Explicit refresh=true (e.g. RecoverableMedia retry) evicts and replaces persisted entry.
    const renewedUrl = 'https://s3.example.test/ws/ws_cache_a/blobs/sha1?renewed=1';
    await signAssets(
      async <T,>() => {
        signCalls += 1;
        return { urls: { 'asset-1': { url: renewedUrl, expiresAt: futureExpiry } } } as T;
      },
      'proj-a',
      ['asset-1'],
      true,
    );
    assert.equal(signCalls, 2);
    assert.equal(signedUrl('proj-a', 'asset-1'), renewedUrl);

    // Near-expiry entries (within 60s safety buffer) are dropped automatically.
    const nearExpiry = new Date(Date.now() + 20_000).toISOString();
    ss.store.set(
      SIGNED_ASSET_STORAGE_PREFIX + 'ws_cache_a',
      JSON.stringify([[JSON.stringify(['proj-a', 'asset-near']), { url: 'https://s3.example.test/near', expiresAt: nearExpiry }]]),
    );
    switchWorkspace('ws_cache_a');
    assert.equal(signedUrl('proj-a', 'asset-near'), '');

    // Switching to another workspace clears the previous workspace's persisted URLs.
    switchWorkspace('ws_cache_b');
    assert.equal(ss.store.has(SIGNED_ASSET_STORAGE_PREFIX + 'ws_cache_a'), false);
    assert.equal(signedUrl('proj-a', 'asset-1'), '');

    // Bounded persistence keeps at most MAX_PERSISTED_SIGNED_ENTRIES and survives QuotaExceededError.
    const bulkRows: AssetRow[] = Array.from({ length: MAX_PERSISTED_SIGNED_ENTRIES + 25 }, (_, i) => ({
      projectId: 'proj-b',
      assetId: `a-${i}`,
      url: `https://s3.example.test/ws/ws_cache_b/blobs/${i}?X-Amz-Expires=900`,
    }));
    seedSignedAssetUrls(bulkRows);
    const persisted = JSON.parse(ss.store.get(SIGNED_ASSET_STORAGE_PREFIX + 'ws_cache_b') || '[]') as unknown[];
    assert.equal(persisted.length, MAX_PERSISTED_SIGNED_ENTRIES);

    ss.setThrowOnSet(true);
    seedSignedAssetUrls([{ projectId: 'proj-b', assetId: 'a-quota', url: 'https://s3.example.test/quota?X-Amz-Expires=900' }]);
    assert.equal(signedUrl('proj-b', 'a-quota'), 'https://s3.example.test/quota?X-Amz-Expires=900');
  } finally {
    switchWorkspace(undefined);
    ss.restore();
  }
});

test('editor timeline signing, cache notifications, prefixed UUID lookup, and expiring presigned thumbnail guard', async () => {
  const ss = installMemorySessionStorage();
  try {
    switchWorkspace('ws_editor_preview');
    const uuid1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const uuid2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const futureExpiry = new Date(Date.now() + 15 * 60_000).toISOString();
    const freshUrl1 = 'https://s3.example.test/ws/ws_editor_preview/blobs/111?X-Amz-Date=20991224T000000Z&X-Amz-Expires=900&X-Amz-Signature=s1';
    const freshUrl2 = 'https://s3.example.test/ws/ws_editor_preview/blobs/222?X-Amz-Date=20991224T000000Z&X-Amz-Expires=900&X-Amz-Signature=s2';
    const expiredPresigned = 'https://s3.example.test/ws/ws_editor_preview/blobs/old?X-Amz-Date=20200101T000000Z&X-Amz-Expires=900&X-Amz-Signature=dead';
    const permanentCdn = 'https://cdn.example.test/templates/clip-1.mp4';

    assert.equal(isExpiringSignedAssetUrl(freshUrl1), true);
    assert.equal(isExpiredSignedAssetUrl(freshUrl1), false);
    assert.equal(isExpiringSignedAssetUrl(expiredPresigned), true);
    assert.equal(isExpiredSignedAssetUrl(expiredPresigned), true);
    assert.equal(isExpiringSignedAssetUrl(permanentCdn), false);
    assert.equal(isExpiredSignedAssetUrl(permanentCdn), false);

    // Subscribing notifies on signAssets writes, never on signedUrl reads.
    let ticks = 0;
    const beforeVersion = getSignedCacheVersion();
    const unsubscribe = subscribeSignedAssets(() => {
      ticks += 1;
    });
    assert.equal(signedUrl('proj-main', `assets/${uuid1}.mp4`), '');
    assert.equal(ticks, 0);

    // signCanvases collects editorTimeline.clips (including cross-project sourceProjectId) and lastRenderedAssetPath.
    const requestedBatches: Array<{ projectId: string; assetIds: string[] }> = [];
    await signCanvases(
      async <T,>(_path: string, init?: RequestInit) => {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { projectId: string; assetIds: string[] };
        requestedBatches.push(payload);
        const urls: Record<string, { url: string; expiresAt: string }> = {};
        for (const id of payload.assetIds) {
          if (id.includes(uuid1)) urls[id] = { url: freshUrl1, expiresAt: futureExpiry };
          if (id.includes(uuid2)) urls[id] = { url: freshUrl2, expiresAt: futureExpiry };
        }
        return { urls } as T;
      },
      [
        {
          id: 'c1',
          projectId: 'proj-main',
          name: 'Canvas 1',
          createdAt: '',
          updatedAt: '',
          edges: [],
          nodes: [
            {
              id: 'ed-1',
              type: 'editor',
              position: { x: 0, y: 0 },
              data: {
                label: 'Editor',
                editorTimeline: {
                  aspectRatio: '16:9',
                  resolution: '720p',
                  fps: 24,
                  clips: [
                    {
                      id: 'clip-1',
                      label: '片段1',
                      track: 'video',
                      kind: 'video',
                      assetPath: `${uuid1}.mp4`,
                      startSec: 0,
                      durationSec: 8,
                    },
                    {
                      id: 'clip-2',
                      label: '片段2·两块糖',
                      track: 'video',
                      kind: 'video',
                      assetPath: `${uuid2}.mp4`,
                      sourceProjectId: 'proj-cross',
                      startSec: 8,
                      durationSec: 8,
                    },
                  ],
                  subtitles: [],
                },
              },
            },
          ],
        },
      ],
    );
    unsubscribe();

    assert.ok(getSignedCacheVersion() > beforeVersion);
    assert.ok(ticks >= 1);
    assert.ok(requestedBatches.some(b => b.projectId === 'proj-main' && b.assetIds.includes(uuid1)));
    assert.ok(requestedBatches.some(b => b.projectId === 'proj-cross' && b.assetIds.includes(uuid2)));
    // Directory-prefixed paths resolve via UUID leaf fallback to cached entry.
    assert.equal(signedUrl('proj-main', `assets/${uuid1}.mp4`), freshUrl1);
    assert.equal(signedUrl('proj-cross', `remote/${uuid2}.mp4`), freshUrl2);

    // resolveTimelineClipMediaCandidates drops expired presigned thumbnailUrl, prioritizes fresh assetUrl
    // over unexpired presigned thumbnailUrl, and preserves non-expiring external CDN URL priority.
    const resolveFake = (pid: string | null | undefined, ref: string | { relativePath?: string; url?: string; sourceProjectId?: string }) => {
      if (typeof ref === 'string') return ref;
      return ref.relativePath ? signedUrl(ref.sourceProjectId || pid || '', ref.relativePath) : (ref.url ?? '');
    };
    assert.deepEqual(
      resolveTimelineClipMediaCandidates(
        'proj-main',
        { assetPath: `${uuid1}.mp4`, thumbnailUrl: expiredPresigned },
        resolveFake,
      ),
      [freshUrl1],
    );
    assert.deepEqual(
      resolveTimelineClipMediaCandidates(
        'proj-main',
        { assetPath: `${uuid1}.mp4`, thumbnailUrl: freshUrl2 },
        resolveFake,
      ),
      [freshUrl1, freshUrl2],
    );
    assert.deepEqual(
      resolveTimelineClipMediaCandidates(
        'proj-main',
        { assetPath: `${uuid1}.mp4`, thumbnailUrl: permanentCdn },
        resolveFake,
      ),
      [permanentCdn, freshUrl1],
    );

    // Background batch signAssets skips a failing chunk and continues remaining chunks, while explicit refresh=true throws.
    let chunkIndex = 0;
    const manyIds = Array.from({ length: 105 }, (_, i) => `chunk-asset-${i}`);
    await signAssets(
      async <T,>(_path: string, init?: RequestInit) => {
        chunkIndex += 1;
        if (chunkIndex === 1) throw new Error('HTTP 404');
        const payload = JSON.parse(String(init?.body ?? '{}')) as { assetIds: string[] };
        const urls = Object.fromEntries(payload.assetIds.map(id => [id, { url: freshUrl1, expiresAt: futureExpiry }]));
        return { urls } as T;
      },
      'proj-chunk',
      manyIds,
      false,
    );
    assert.equal(chunkIndex, 2);
    assert.equal(signedUrl('proj-chunk', 'chunk-asset-104'), freshUrl1);

    await assert.rejects(
      () =>
        signAssets(
          async () => {
            throw new Error('HTTP 404');
          },
          'proj-chunk',
          ['missing-single'],
          true,
        ),
      /HTTP 404/,
    );

    // Proactive refresh renews expiring clips (including audio & non-active clips) before eviction,
    // skips fresh clips, and records truly missing clips in failedKeys so they are never polled in a loop.
    const nowMs = Date.now();
    const soonUrl = `https://s3.example.test/ws/ws_editor_preview/blobs/soon?X-Amz-Expires=70`;
    const farUrl = `https://s3.example.test/ws/ws_editor_preview/blobs/far?X-Amz-Expires=900`;
    const renewedSoonUrl = `https://s3.example.test/ws/ws_editor_preview/blobs/soon?renewed=2&X-Amz-Expires=900`;
    seedSignedAssetUrls([
      { projectId: 'proj-long', assetId: 'clip-soon', url: soonUrl },
      { projectId: 'proj-long', assetId: 'clip-far', url: farUrl },
    ]);
    const clips = [
      { assetPath: 'clip-soon', sourceProjectId: undefined },
      { assetPath: 'clip-far', sourceProjectId: undefined },
      { assetPath: 'clip-deleted', sourceProjectId: undefined },
    ];
    const groups = collectTimelineClipAssetGroups('proj-long', clips);
    assert.equal(computeNextSignedRefreshDelayMs(groups, { nowMs }), 0);

    const failedKeys = new Set<string>();
    const refreshedBatches: string[][] = [];
    await refreshExpiringTimelineAssets(
      async <T,>(_path: string, init?: RequestInit) => {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { assetIds: string[] };
        refreshedBatches.push(payload.assetIds);
        return {
          urls: {
            'clip-soon': { url: renewedSoonUrl, expiresAt: new Date(nowMs + 15 * 60_000).toISOString() },
          },
        } as T;
      },
      'proj-long',
      clips,
      { nowMs, failedKeys },
    );
    assert.deepEqual(refreshedBatches, [['clip-soon', 'clip-deleted']]);
    assert.equal(signedUrl('proj-long', 'clip-soon'), renewedSoonUrl);
    assert.equal(signedUrl('proj-long', 'clip-far'), farUrl);
    assert.equal(failedKeys.has('proj-long:clip-deleted'), true);
    const nextDelay = computeNextSignedRefreshDelayMs(groups, { nowMs, skipKeys: failedKeys });
    assert.ok(nextDelay !== null && nextDelay > 10 * 60_000 && nextDelay <= 15 * 60_000 - PROACTIVE_REFRESH_LEAD_MS + 5_000);
  } finally {
    switchWorkspace(undefined);
    ss.restore();
  }
});
