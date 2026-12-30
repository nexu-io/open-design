import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { Hono } from 'hono';
import { workflowAppsApiPath } from '../../shared/workflow-apps.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { singleByteRange } from '../../src/infra/byte-range.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import type { WorkflowAppArtifactStorage } from '../../src/routes/workflow-apps-helpers.ts';
import { WorkflowAppRunner, buildActorSnapshotFromAuth, buildInitialWorkflowRunState } from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';

function makeAuth(): AuthContext {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    workspaceId: '22222222-2222-4222-8222-222222222222',
    workspaceType: 'personal',
    role: 'owner',
    authMode: 'dev',
    scopes: ['assets:read', 'assets:write', 'media:generate'],
    authMethod: 'session_cookie',
    entry: 'web',
  };
}

async function setupCompletedRun(storage: WorkflowAppArtifactStorage, storageKey: string, payloadBytes: number) {
  const auth = makeAuth();
  const store = createMemoryWorkflowAppsStore();
  const appDef = (await store.getApp('drama-ad', auth.workspaceId))!;
  const [created] = await store.createRuns(
    { workspaceId: auth.workspaceId, userId: auth.userId },
    [
      {
        batchId: 'batch_stream',
        appSlug: 'drama-ad',
        title: 'Stream Demo',
        mode: 'auto',
        input: { title: 'Stream Demo', script: 'A: Hello' },
        state: buildInitialWorkflowRunState(appDef, 'auto'),
        actorSnapshot: buildActorSnapshotFromAuth(auth),
      },
    ],
  );
  const finishedMs = Date.now();
  await store.updateRunProgress(auth.workspaceId, created.runId, {
    status: 'succeeded',
    currentStep: 'completed',
    state: {
      ...created.state,
      outputs: {
        final: {
          slot: 'final',
          label: 'Final Video',
          kind: 'video',
          mimeType: 'video/mp4',
          storageKey,
          url: `${workflowAppsApiPath(`/drama-ad/runs/${created.runId}/artifacts/final`)}?v=${finishedMs}`,
          bytes: payloadBytes,
          summary: '30s · burned subtitles',
        },
      },
    },
  });

  const runner = new WorkflowAppRunner({
    store,
    mediaJobs: {
      async submitGeneration() {
        throw new Error('unused');
      },
      async getJob() {
        throw new Error('unused');
      },
      async cancelJob() {
        return { job: {} };
      },
    },
  });

  const app = new Hono();
  app.route(
    workflowAppsApiPath(),
    createWorkflowAppRoutes({
      store,
      runner,
      storage,
      getAuth: () => auth,
    }),
  );
  return { app, runId: created.runId };
}

describe('workflow-apps artifact streaming and caching', () => {
  it('streams byte ranges directly via getObjectStream without buffering via getObjectBuffer', async () => {
    const payload = Buffer.from('0123456789abcdef', 'utf8');
    const storageKey = 'workspaces/ws/workflow-apps/run_1/final.mp4';
    const etag = '"stream-etag-v1"';
    let bufferCalls = 0;
    let headCalls = 0;
    const streamRanges: Array<string | undefined> = [];
    let lastStreamDestroyed = false;

    const storage: WorkflowAppArtifactStorage = {
      async getObjectBuffer() {
        bufferCalls += 1;
        throw new Error('getObjectBuffer must not be called when getObjectStream is available');
      },
      async headObject(key) {
        headCalls += 1;
        if (key !== storageKey) return null;
        return { contentLength: payload.byteLength, contentType: 'video/mp4', etag };
      },
      async getObjectStream(key, range) {
        streamRanges.push(range);
        if (key !== storageKey) {
          const err = Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
          throw err;
        }
        const slice = range ? singleByteRange(range, payload.byteLength) : undefined;
        if (slice === null) {
          throw new CloudError('INVALID_ARGUMENT', 'Requested range is not satisfiable', { status: 416 });
        }
        const chunk = slice ? payload.subarray(slice.start, slice.end) : payload;
        const stream = new Readable({
          read() {
            this.push(chunk);
            this.push(null);
          },
          destroy(_err, cb) {
            lastStreamDestroyed = true;
            cb(null);
          },
        });
        return {
          stream,
          contentLength: chunk.byteLength,
          contentType: 'video/mp4',
          etag,
          ...(slice ? { contentRange: slice.contentRange } : {}),
        };
      },
    };

    const { app, runId } = await setupCompletedRun(storage, storageKey, payload.byteLength);
    const artifactUrl = workflowAppsApiPath(`/drama-ad/runs/${runId}/artifacts/final`);

    // 1. JSON endpoints keep private, no-store from createPrivateWorkspaceRouter.
    const listRes = await app.request(workflowAppsApiPath('/drama-ad/runs'));
    assert.equal(listRes.status, 200);
    assert.equal(listRes.headers.get('cache-control'), 'private, no-store');

    // 2. HEAD uses headObject only (no stream or buffer read).
    const headRes = await app.request(artifactUrl, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get('content-length'), String(payload.byteLength));
    assert.equal(headRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(headRes.headers.get('etag'), etag);
    assert.equal(headRes.headers.get('cache-control'), 'private, no-cache');
    assert.equal(headRes.headers.get('vary'), 'Cookie, Authorization');
    assert.equal(headRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headCalls, 1);
    assert.equal(streamRanges.length, 0);

    // 3. Inline byte-range GET streams directly in 1 S3 call (no extra headObject).
    const rangeRes = await app.request(artifactUrl, { headers: { Range: 'bytes=0-3' } });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), 'bytes 0-3/16');
    assert.equal(rangeRes.headers.get('content-length'), '4');
    assert.equal(rangeRes.headers.get('etag'), etag);
    assert.equal(rangeRes.headers.get('cache-control'), 'private, no-cache');
    assert.equal(rangeRes.headers.get('vary'), 'Cookie, Authorization');
    assert.equal(await rangeRes.text(), '0123');
    assert.equal(headCalls, 1);
    assert.deepEqual(streamRanges, ['bytes=0-3']);

    // 4. Open-ended Range (typical browser <video> initial probe) forwards directly.
    const openRangeRes = await app.request(artifactUrl, { headers: { Range: 'bytes=12-' } });
    assert.equal(openRangeRes.status, 206);
    assert.equal(openRangeRes.headers.get('content-range'), 'bytes 12-15/16');
    assert.equal(await openRangeRes.text(), 'cdef');

    // 5. Conditional GET with matching ETag returns 304 without streaming bytes.
    const streamsBefore304 = streamRanges.length;
    const notModRes = await app.request(artifactUrl, { headers: { 'If-None-Match': etag } });
    assert.equal(notModRes.status, 304);
    assert.equal(notModRes.headers.get('etag'), etag);
    assert.equal(notModRes.headers.get('cache-control'), 'private, no-cache');
    assert.equal(notModRes.headers.get('vary'), 'Cookie, Authorization');
    assert.equal(streamRanges.length, streamsBefore304);

    // 6. ?download=1 ignores If-None-Match (never returns 304) and sets private, no-store + attachment,
    // while honoring Range requests so resumable downloads work cleanly (matching /motion-api/assets).
    const dlFullRes = await app.request(`${artifactUrl}?download=1`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(dlFullRes.status, 200);
    assert.equal(dlFullRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(dlFullRes.headers.get('vary'), null);
    assert.match(dlFullRes.headers.get('content-disposition') ?? '', /^attachment;/);
    assert.equal(await dlFullRes.text(), payload.toString('utf8'));

    const dlRangeRes = await app.request(`${artifactUrl}?download=1`, {
      headers: { Range: 'bytes=0-3', 'If-None-Match': etag },
    });
    assert.equal(dlRangeRes.status, 206);
    assert.equal(dlRangeRes.headers.get('content-range'), 'bytes 0-3/16');
    assert.equal(dlRangeRes.headers.get('content-length'), '4');
    assert.equal(dlRangeRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(dlRangeRes.headers.get('vary'), null);
    assert.match(dlRangeRes.headers.get('content-disposition') ?? '', /^attachment;/);
    assert.equal(await dlRangeRes.text(), '0123');

    // 6b. If-Range enforces strong ETag validation (RFC 9110 §13.1.5): matching strong ETag returns 206,
    // while stale or weak ETags ignore Range and return full 200 so resumed downloads never splice new bytes.
    const ifRangeMatch = await app.request(`${artifactUrl}?download=1`, {
      headers: { Range: 'bytes=0-3', 'If-Range': etag },
    });
    assert.equal(ifRangeMatch.status, 206);
    assert.equal(await ifRangeMatch.text(), '0123');

    for (const badIfRange of ['"stale-etag-v0"', `W/${etag}`]) {
      const ifRangeMismatch = await app.request(`${artifactUrl}?download=1`, {
        headers: { Range: 'bytes=0-3', 'If-Range': badIfRange },
      });
      assert.equal(ifRangeMismatch.status, 200, `Expected full 200 when If-Range=${badIfRange}`);
      assert.equal(await ifRangeMismatch.text(), payload.toString('utf8'));
    }

    // 7. Unsatisfiable / inverted ranges return 416 with Content-Range.
    for (const badRange of ['bytes=999-', 'bytes=8-2', 'bytes=-0']) {
      const badRes = await app.request(artifactUrl, { headers: { Range: badRange } });
      assert.equal(badRes.status, 416, `Expected 416 for ${badRange}`);
      assert.equal(badRes.headers.get('content-range'), `bytes */${payload.byteLength}`);
    }

    // 8. Cancelling the Web ReadableStream tears down the underlying Node Readable.
    lastStreamDestroyed = false;
    const cancelRes = await app.request(artifactUrl, { headers: { Range: 'bytes=0-' } });
    assert.equal(cancelRes.status, 206);
    await cancelRes.body?.cancel();
    assert.equal(lastStreamDestroyed, true);

    assert.equal(bufferCalls, 0);
  });

  it('returns 404 when the underlying S3 object is missing and falls back cleanly for buffer-only storage', async () => {
    const missingStorage: WorkflowAppArtifactStorage = {
      async getObjectBuffer() {
        throw new Error('unused');
      },
      async headObject() {
        return null;
      },
      async getObjectStream() {
        throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
      },
    };
    const missingCtx = await setupCompletedRun(missingStorage, 'workspaces/ws/missing.mp4', 100);
    const missingUrl = workflowAppsApiPath(`/drama-ad/runs/${missingCtx.runId}/artifacts/final`);
    assert.equal((await missingCtx.app.request(missingUrl, { method: 'HEAD' })).status, 404);
    assert.equal((await missingCtx.app.request(missingUrl)).status, 404);

    // Fallback storage implementing only getObjectBuffer still supports GET, Range, HEAD, and 416.
    const buf = Buffer.from('abcdefghij', 'utf8');
    const bufferOnlyStorage: WorkflowAppArtifactStorage = {
      async getObjectBuffer() {
        return buf;
      },
    };
    const fallbackCtx = await setupCompletedRun(bufferOnlyStorage, 'workspaces/ws/fallback.mp4', buf.byteLength);
    const fallbackUrl = workflowAppsApiPath(`/drama-ad/runs/${fallbackCtx.runId}/artifacts/final`);

    const headFallback = await fallbackCtx.app.request(fallbackUrl, { method: 'HEAD' });
    assert.equal(headFallback.status, 200);
    assert.equal(headFallback.headers.get('content-length'), '10');
    assert.equal(headFallback.headers.get('cache-control'), 'private, no-cache');

    const rangeFallback = await fallbackCtx.app.request(fallbackUrl, { headers: { Range: 'bytes=2-5' } });
    assert.equal(rangeFallback.status, 206);
    assert.equal(rangeFallback.headers.get('content-range'), 'bytes 2-5/10');
    assert.equal(await rangeFallback.text(), 'cdef');

    const badFallback = await fallbackCtx.app.request(fallbackUrl, { headers: { Range: 'bytes=99-' } });
    assert.equal(badFallback.status, 416);
    assert.equal(badFallback.headers.get('content-range'), 'bytes */10');

    const dlRangeFallback = await fallbackCtx.app.request(`${fallbackUrl}?download=1`, {
      headers: { Range: 'bytes=2-5' },
    });
    assert.equal(dlRangeFallback.status, 206);
    assert.equal(dlRangeFallback.headers.get('content-range'), 'bytes 2-5/10');
    assert.equal(dlRangeFallback.headers.get('cache-control'), 'private, no-store');
    assert.match(dlRangeFallback.headers.get('content-disposition') ?? '', /^attachment;/);
    assert.equal(await dlRangeFallback.text(), 'cdef');
  });

  it('streams export.zip incrementally via getObjectStream and openAssetStream with valid Data Descriptors', async () => {
    const auth = makeAuth();
    const store = createMemoryWorkflowAppsStore();
    const appDef = (await store.getApp('drama-ad', auth.workspaceId))!;
    const [created] = await store.createRuns(
      { workspaceId: auth.workspaceId, userId: auth.userId },
      [
        {
          batchId: 'batch_zip_stream',
          appSlug: 'drama-ad',
          title: '剧情广告测试',
          mode: 'auto',
          input: { title: '剧情广告测试', script: 'A: 你好' },
          state: buildInitialWorkflowRunState(appDef, 'auto'),
          actorSnapshot: buildActorSnapshotFromAuth(auth),
        },
      ],
    );

    const cleanBytes = Buffer.from('CLEAN-MP4-CHUNK-1__CLEAN-MP4-CHUNK-2', 'utf8');
    const finalBytes = Buffer.from('FINAL-MP4-PAYLOAD-BYTES', 'utf8');
    const castBytes = Buffer.from('PNG-CAST-TURNAROUND-BYTES', 'utf8');
    const shot1Bytes = Buffer.from('SHOT-01-VIDEO-BYTES', 'utf8');

    await store.updateRunProgress(auth.workspaceId, created.runId, {
      status: 'succeeded',
      currentStep: 'completed',
      state: {
        ...created.state,
        plan: {
          title: '剧情广告测试',
          visualStyle: 'cinematic realistic',
          characters: [{ name: 'A', appearance: 'young adult', wardrobe: 'casual jacket' }],
          turnaroundPrompt: 'cast',
          beats: [],
          srt: '1\n00:00:00,000 --> 00:00:05,000\n你好\n',
        },
        shots: [
          {
            index: 1,
            slot: 'shot_01',
            label: 'Clip 01',
            version: 1,
            durationSec: 5,
            dialogue: 'A: 你好',
            visualPrompt: 'Medium close-up',
            status: 'succeeded',
          },
          {
            index: 2,
            slot: 'shot_02',
            label: 'Clip 02',
            version: 1,
            durationSec: 5,
            dialogue: 'A: 再见',
            visualPrompt: 'Wide shot',
            status: 'succeeded',
          },
        ],
        outputs: {
          clean: {
            slot: 'clean',
            label: 'Clean Cut',
            kind: 'video',
            mimeType: 'video/mp4',
            storageKey: 'workspaces/ws/clean.mp4',
            url: '/clean',
          },
          final: {
            slot: 'final',
            label: 'Final Video',
            kind: 'video',
            mimeType: 'video/mp4',
            storageKey: 'workspaces/ws/final.mp4',
            url: '/final',
          },
          turnaround: {
            slot: 'turnaround',
            label: 'Turnaround',
            kind: 'image',
            mimeType: 'image/png',
            assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            versionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            url: '/cast',
          },
          shot_01: {
            slot: 'shot_01',
            label: 'Clip 01',
            kind: 'video',
            mimeType: 'video/mp4',
            assetId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            versionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
            url: '/shot1',
          },
          shot_02: {
            slot: 'shot_02',
            label: 'Clip 02',
            kind: 'video',
            mimeType: 'video/mp4',
            storageKey: 'workspaces/ws/missing-shot2.mp4',
            url: '/shot2',
          },
        },
      },
    });

    const openedKeys: string[] = [];
    let bufferCalls = 0;
    let readAssetBytesCalls = 0;

    const storage: WorkflowAppArtifactStorage = {
      async getObjectBuffer() {
        bufferCalls += 1;
        throw new Error('getObjectBuffer must not be called when getObjectStream is available');
      },
      async getObjectStream(key) {
        openedKeys.push(key);
        const map: Record<string, Buffer> = {
          'workspaces/ws/clean.mp4': cleanBytes,
          'workspaces/ws/final.mp4': finalBytes,
        };
        const data = map[key];
        if (!data) {
          throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
        }
        const half = Math.ceil(data.byteLength / 2);
        const stream = Readable.from([data.subarray(0, half), data.subarray(half)]);
        return { stream, contentLength: data.byteLength, contentType: 'video/mp4' };
      },
    };

    const runner = new WorkflowAppRunner({
      store,
      mediaJobs: {
        async submitGeneration() {
          throw new Error('unused');
        },
        async getJob() {
          throw new Error('unused');
        },
        async cancelJob() {
          return { job: {} };
        },
      },
    });

    const app = new Hono();
    app.route(
      workflowAppsApiPath(),
      createWorkflowAppRoutes({
        store,
        runner,
        storage,
        readAssetBytes: async () => {
          readAssetBytesCalls += 1;
          throw new Error('readAssetBytes must not be called when openAssetStream is available');
        },
        openAssetStream: async ({ assetId }) => {
          openedKeys.push(`asset:${assetId}`);
          if (assetId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') {
            return Readable.from([castBytes]);
          }
          if (assetId === 'cccccccc-cccc-4ccc-8ccc-cccccccccccc') {
            return Readable.from([shot1Bytes.subarray(0, 8), shot1Bytes.subarray(8)]);
          }
          return null;
        },
        getAuth: () => auth,
      }),
    );

    const res = await app.request(workflowAppsApiPath(`/drama-ad/runs/${created.runId}/export.zip`));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/zip');
    assert.equal(res.headers.get('content-length'), null);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('content-disposition') ?? '', /^attachment; filename\*=UTF-8''/);

    // First entry is opened eagerly to validate 200 vs 404, while later entries open lazily as the client pulls.
    assert.deepEqual(openedKeys, ['workspaces/ws/clean.mp4']);

    const reader = res.body!.getReader();
    const firstRead = await reader.read();
    assert.equal(firstRead.done, false);
    // First ZIP header chunk is emitted before final.mp4 is even opened!
    assert.deepEqual(openedKeys, ['workspaces/ws/clean.mp4']);

    const chunks: Buffer[] = [Buffer.from(firstRead.value!)];
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      chunks.push(Buffer.from(next.value));
    }
    const zipBuf = Buffer.concat(chunks);

    assert.equal(bufferCalls, 0);
    assert.equal(readAssetBytesCalls, 0);

    // Parse Central Directory + EOCD and verify every entry's header, Data Descriptor, and exact payload bytes.
    const eocdOffset = zipBuf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    assert.ok(eocdOffset > 0, 'ZIP must contain EOCD');
    const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
    const cdSize = zipBuf.readUInt32LE(eocdOffset + 12);
    const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
    assert.equal(totalEntries, 7); // clean, film, cast, script, subs, plan, shot_01 (shot_02 omitted fail-open)
    assert.equal(cdOffset + cdSize, eocdOffset);

    const extracted = new Map<string, Buffer>();
    let pos = cdOffset;
    for (let i = 0; i < totalEntries; i += 1) {
      assert.equal(zipBuf.readUInt32LE(pos), 0x02014b50);
      const flags = zipBuf.readUInt16LE(pos + 8);
      const method = zipBuf.readUInt16LE(pos + 10);
      const crc = zipBuf.readUInt32LE(pos + 16);
      const compSize = zipBuf.readUInt32LE(pos + 20);
      const uncompSize = zipBuf.readUInt32LE(pos + 24);
      const nameLen = zipBuf.readUInt16LE(pos + 28);
      const extraLen = zipBuf.readUInt16LE(pos + 30);
      const commentLen = zipBuf.readUInt16LE(pos + 32);
      const localOffset = zipBuf.readUInt32LE(pos + 42);
      const name = zipBuf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
      assert.equal(zipBuf.readUInt32LE(localOffset), 0x04034b50);
      const localNameLen = zipBuf.readUInt16LE(localOffset + 26);
      const localExtraLen = zipBuf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const rawData = zipBuf.subarray(dataStart, dataStart + compSize);
      const entryData = method === 8 ? inflateRawSync(rawData) : rawData;
      assert.equal(entryData.byteLength, uncompSize);
      if ((flags & 0x0008) !== 0) {
        // Streamed entries use DEFLATE (method 8) with bit-3 Data Descriptors for Java ZipInputStream compatibility.
        assert.equal(method, 8);
        const ddOffset = dataStart + compSize;
        assert.equal(zipBuf.readUInt32LE(ddOffset), 0x08074b50);
        assert.equal(zipBuf.readUInt32LE(ddOffset + 4), crc);
        assert.equal(zipBuf.readUInt32LE(ddOffset + 8), compSize);
        assert.equal(zipBuf.readUInt32LE(ddOffset + 12), uncompSize);
      } else {
        assert.equal(method, 0);
        assert.equal(compSize, uncompSize);
      }
      extracted.set(name, entryData);
      pos += 46 + nameLen + extraLen + commentLen;
    }

    assert.deepEqual(extracted.get('剧情广告测试/clean.mp4'), cleanBytes);
    assert.deepEqual(extracted.get('剧情广告测试/film.mp4'), finalBytes);
    assert.deepEqual(extracted.get('剧情广告测试/cast.png'), castBytes);
    assert.deepEqual(extracted.get('剧情广告测试/raw_clips/01.mp4'), shot1Bytes);
    assert.equal(extracted.has('剧情广告测试/raw_clips/02.mp4'), false);
    assert.equal(extracted.get('剧情广告测试/script.txt')!.toString('utf8'), 'A: 你好');
    assert.match(extracted.get('剧情广告测试/subs.srt')!.toString('utf8'), /你好/);
    assert.equal(JSON.parse(extracted.get('剧情广告测试/plan.json')!.toString('utf8')).title, '剧情广告测试');
  });

  it('tears down active upstream stream on export.zip cancel and fails visibly on mid-stream errors', async () => {
    let streamDestroyed = false;
    const cancelStorage: WorkflowAppArtifactStorage = {
      async getObjectBuffer() {
        throw new Error('unused');
      },
      async getObjectStream() {
        const stream = new Readable({
          read() {
            this.push(Buffer.from('first-chunk'));
          },
          destroy(_err, cb) {
            streamDestroyed = true;
            cb(null);
          },
        });
        return { stream, contentLength: 1024, contentType: 'video/mp4' };
      },
    };
    const cancelCtx = await setupCompletedRun(cancelStorage, 'workspaces/ws/final.mp4', 1024);
    const cancelRes = await cancelCtx.app.request(
      workflowAppsApiPath(`/drama-ad/runs/${cancelCtx.runId}/export.zip?include=film`),
    );
    assert.equal(cancelRes.status, 200);
    await cancelRes.body?.cancel();
    assert.equal(streamDestroyed, true);

    const errStorage: WorkflowAppArtifactStorage = {
      async getObjectBuffer() {
        throw new Error('unused');
      },
      async getObjectStream() {
        let sent = false;
        const stream = new Readable({
          read() {
            if (!sent) {
              sent = true;
              this.push(Buffer.from('partial-mp4'));
            } else {
              this.destroy(new Error('S3 stream reset mid-transfer'));
            }
          },
        });
        return { stream, contentLength: 1024, contentType: 'video/mp4' };
      },
    };
    const errCtx = await setupCompletedRun(errStorage, 'workspaces/ws/final.mp4', 1024);
    const errRes = await errCtx.app.request(
      workflowAppsApiPath(`/drama-ad/runs/${errCtx.runId}/export.zip?include=film`),
    );
    assert.equal(errRes.status, 200);
    await assert.rejects(() => errRes.arrayBuffer(), /S3 stream reset mid-transfer/);

    // If all backing objects are missing, export.zip still returns HTTP 404 before streaming begins.
    const missingStorage: WorkflowAppArtifactStorage = {
      async getObjectBuffer() {
        throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
      },
      async getObjectStream() {
        throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
      },
    };
    const missingCtx = await setupCompletedRun(missingStorage, 'workspaces/ws/missing.mp4', 100);
    const missingRes = await missingCtx.app.request(
      workflowAppsApiPath(`/drama-ad/runs/${missingCtx.runId}/export.zip?include=film`),
    );
    assert.equal(missingRes.status, 404);

    // If the client cancels while the next entry's open() is still in flight, the late-resolved
    // stream must still be destroyed immediately instead of leaking an upstream S3 socket.
    let resolveSecondOpen!: (value: { stream: Readable; contentLength: number; contentType: string }) => void;
    let secondStreamDestroyed = false;
    const raceStorage: WorkflowAppArtifactStorage = {
      async getObjectBuffer() {
        throw new Error('unused');
      },
      async getObjectStream(key) {
        if (key === 'workspaces/ws/clean.mp4') {
          return { stream: Readable.from([Buffer.from('clean')]), contentLength: 5, contentType: 'video/mp4' };
        }
        return new Promise((resolve) => {
          resolveSecondOpen = resolve;
        });
      },
    };
    const auth = makeAuth();
    const raceStore = createMemoryWorkflowAppsStore();
    const raceAppDef = (await raceStore.getApp('drama-ad', auth.workspaceId))!;
    const [raceCreated] = await raceStore.createRuns(
      { workspaceId: auth.workspaceId, userId: auth.userId },
      [
        {
          batchId: 'batch_race',
          appSlug: 'drama-ad',
          title: 'Cancel Race',
          mode: 'auto',
          input: { title: 'Cancel Race', script: 'A: hi' },
          state: buildInitialWorkflowRunState(raceAppDef, 'auto'),
          actorSnapshot: buildActorSnapshotFromAuth(auth),
        },
      ],
    );
    await raceStore.updateRunProgress(auth.workspaceId, raceCreated.runId, {
      status: 'succeeded',
      currentStep: 'completed',
      state: {
        ...raceCreated.state,
        outputs: {
          clean: { slot: 'clean', label: 'Clean', kind: 'video', mimeType: 'video/mp4', storageKey: 'workspaces/ws/clean.mp4', url: '/c' },
          final: { slot: 'final', label: 'Final', kind: 'video', mimeType: 'video/mp4', storageKey: 'workspaces/ws/final.mp4', url: '/f' },
        },
      },
    });
    const raceRunner = new WorkflowAppRunner({
      store: raceStore,
      mediaJobs: {
        async submitGeneration() {
          throw new Error('unused');
        },
        async getJob() {
          throw new Error('unused');
        },
        async cancelJob() {
          return { job: {} };
        },
      },
    });
    const raceApp = new Hono();
    raceApp.route(
      workflowAppsApiPath(),
      createWorkflowAppRoutes({ store: raceStore, runner: raceRunner, storage: raceStorage, getAuth: () => auth }),
    );
    const raceRes = await raceApp.request(
      workflowAppsApiPath(`/drama-ad/runs/${raceCreated.runId}/export.zip?include=clean,film`),
    );
    assert.equal(raceRes.status, 200);
    const raceReader = raceRes.body!.getReader();
    // Drain entry 1 (local header + name + data + data descriptor = 4 pulls) so pull 5 suspends inside entry 2's open().
    for (let i = 0; i < 4; i += 1) {
      const step = await raceReader.read();
      assert.equal(step.done, false);
    }
    const pendingPull = raceReader.read();
    await new Promise((r) => setTimeout(r, 10));
    const cancelPromise = raceReader.cancel();
    const lateStream = new Readable({
      read() {},
      destroy(_err, cb) {
        secondStreamDestroyed = true;
        cb(null);
      },
    });
    resolveSecondOpen({ stream: lateStream, contentLength: 100, contentType: 'video/mp4' });
    await Promise.all([pendingPull, cancelPromise]);
    assert.equal(secondStreamDestroyed, true, 'Late-opened stream must be destroyed when cancel arrived during open()');
  });

  it('releases 1-connection pool slots across HEAD requests, async-generator asset cancels, and initial-open aborts', async () => {
    // Simulate a strict 1-connection storage/asset pool: a second GET hangs if the previous stream was not closed.
    let inFlight = 0;
    const waiters: Array<() => void> = [];
    const acquireSlot = async () => {
      if (inFlight >= 1) {
        await new Promise<void>((resolve) => waiters.push(resolve));
      }
      inFlight += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        inFlight -= 1;
        waiters.shift()?.();
      };
    };

    let releasePendingInitialOpen!: () => void;
    let blockInitialOpen = false;
    const poolStorage: WorkflowAppArtifactStorage = {
      async getObjectBuffer() {
        throw new Error('unused');
      },
      async getObjectStream(key) {
        const release = await acquireSlot();
        if (blockInitialOpen) {
          await new Promise<void>((resolve) => {
            releasePendingInitialOpen = resolve;
          });
        }
        const data = Buffer.from(`bytes:${key}`, 'utf8');
        const stream = new Readable({
          read() {
            this.push(data);
            this.push(null);
          },
          destroy(_err, cb) {
            release();
            cb(null);
          },
        });
        stream.on('end', release);
        return { stream, contentLength: data.byteLength, contentType: 'video/mp4', etag: '"pool-v1"' };
      },
    };

    const auth = makeAuth();
    const store = createMemoryWorkflowAppsStore();
    const appDef = (await store.getApp('drama-ad', auth.workspaceId))!;
    const [created] = await store.createRuns(
      { workspaceId: auth.workspaceId, userId: auth.userId },
      [
        {
          batchId: 'batch_pool',
          appSlug: 'drama-ad',
          title: 'Pool Test',
          mode: 'auto',
          input: { title: 'Pool Test', script: 'A: hi' },
          state: buildInitialWorkflowRunState(appDef, 'auto'),
          actorSnapshot: buildActorSnapshotFromAuth(auth),
        },
      ],
    );
    await store.updateRunProgress(auth.workspaceId, created.runId, {
      status: 'succeeded',
      currentStep: 'completed',
      state: {
        ...created.state,
        outputs: {
          final: { slot: 'final', label: 'Final', kind: 'video', mimeType: 'video/mp4', storageKey: 'k/final.mp4', url: '/f' },
          turnaround: {
            slot: 'turnaround',
            label: 'Cast',
            kind: 'image',
            mimeType: 'image/png',
            assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            versionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            url: '/t',
          },
        },
      },
    });
    const runner = new WorkflowAppRunner({
      store,
      mediaJobs: {
        async submitGeneration() {
          throw new Error('unused');
        },
        async getJob() {
          throw new Error('unused');
        },
        async cancelJob() {
          return { job: {} };
        },
      },
    });
    const app = new Hono();
    app.route(
      workflowAppsApiPath(),
      createWorkflowAppRoutes({
        store,
        runner,
        storage: poolStorage,
        // Production-style async-iterable wrapper (no .destroy method, closes via iterator.return in finally).
        openAssetStream: async () => {
          const release = await acquireSlot();
          const backing = (async function* () {
            try {
              yield Buffer.from('cast-chunk-1');
              await new Promise(() => {});
            } finally {
              release();
            }
          })();
          const it = backing[Symbol.asyncIterator]();
          const first = await it.next();
          return {
            async *[Symbol.asyncIterator]() {
              try {
                if (first.done) return;
                yield first.value;
                for (let n = await it.next(); !n.done; n = await it.next()) yield n.value;
              } finally {
                await it.return?.();
              }
            },
          };
        },
        getAuth: () => auth,
      }),
    );

    const exportUrl = workflowAppsApiPath(`/drama-ad/runs/${created.runId}/export.zip?include=film`);

    // 1. Repeated HEAD requests must not hold the 1-connection pool slot.
    for (let i = 0; i < 3; i += 1) {
      const headRes = await app.request(exportUrl, { method: 'HEAD' });
      assert.equal(headRes.status, 200);
      assert.equal(headRes.headers.get('content-type'), 'application/zip');
    }
    assert.equal(inFlight, 0);

    // 2. Subsequent GET completes immediately through the same 1-connection pool.
    const getRes = await app.request(exportUrl);
    assert.equal(getRes.status, 200);
    assert.ok((await getRes.arrayBuffer()).byteLength > 0);
    assert.equal(inFlight, 0);

    // 3. Disconnecting during initial open releases the late-opened stream back to the pool.
    blockInitialOpen = true;
    const ac = new AbortController();
    const abortedPromise = app.request(exportUrl, { signal: ac.signal });
    await new Promise((r) => setTimeout(r, 15));
    ac.abort();
    releasePendingInitialOpen();
    await abortedPromise;
    blockInitialOpen = false;
    assert.equal(inFlight, 0);

    // 4. Cancelling an export backed by a production-style async-iterable asset wrapper releases its pool slot.
    const castUrl = workflowAppsApiPath(`/drama-ad/runs/${created.runId}/export.zip?include=cast`);
    const castRes = await app.request(castUrl);
    assert.equal(castRes.status, 200);
    await castRes.body?.cancel();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(inFlight, 0);

    const afterCancelGet = await app.request(exportUrl);
    assert.equal(afterCancelGet.status, 200);
    assert.ok((await afterCancelGet.arrayBuffer()).byteLength > 0);
    assert.equal(inFlight, 0);
  });

  it('fails export.zip visibly on concurrent re-stitch overwrite and handles If-Range TOCTOU overwrite', async () => {
    // Use a real class accessing `this` so detached method calls fail just like production StorageService.
    class ClassVersionedStorage implements WorkflowAppArtifactStorage {
      version = 'A';

      private entryFor(key: string) {
        if (key === 'workspaces/ws/clean.mp4') {
          return { bytes: Buffer.from(`CLEAN-VERSION-${this.version}`), etag: `"clean-${this.version}"` };
        }
        if (key === 'workspaces/ws/final.mp4') {
          return { bytes: Buffer.from(`FINAL-VERSION-${this.version}`), etag: `"final-${this.version}"` };
        }
        return null;
      }

      async getObjectBuffer(): Promise<Buffer> {
        throw new Error('unused');
      }

      async headObject(key: string) {
        const entry = this.entryFor(key);
        return entry ? { contentLength: entry.bytes.byteLength, contentType: 'video/mp4', etag: entry.etag } : null;
      }

      async getObjectStream(key: string, range?: string) {
        const entry = this.entryFor(key);
        if (!entry) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
        const slice = range ? singleByteRange(range, entry.bytes.byteLength) : undefined;
        const chunk = slice ? entry.bytes.subarray(slice.start, slice.end) : entry.bytes;
        return {
          stream: Readable.from([chunk]),
          contentLength: chunk.byteLength,
          contentType: 'video/mp4',
          etag: entry.etag,
          ...(slice ? { contentRange: slice.contentRange } : {}),
        };
      }
    }

    const versionedStorage = new ClassVersionedStorage();

    const auth = makeAuth();
    const store = createMemoryWorkflowAppsStore();
    const appDef = (await store.getApp('drama-ad', auth.workspaceId))!;
    const [created] = await store.createRuns(
      { workspaceId: auth.workspaceId, userId: auth.userId },
      [
        {
          batchId: 'batch_consistency',
          appSlug: 'drama-ad',
          title: 'Consistency',
          mode: 'auto',
          input: { title: 'Consistency', script: 'A: hi' },
          state: buildInitialWorkflowRunState(appDef, 'auto'),
          actorSnapshot: buildActorSnapshotFromAuth(auth),
        },
      ],
    );
    await store.updateRunProgress(auth.workspaceId, created.runId, {
      status: 'succeeded',
      currentStep: 'completed',
      state: {
        ...created.state,
        outputs: {
          clean: { slot: 'clean', label: 'Clean', kind: 'video', mimeType: 'video/mp4', storageKey: 'workspaces/ws/clean.mp4', url: '/c' },
          final: { slot: 'final', label: 'Final', kind: 'video', mimeType: 'video/mp4', storageKey: 'workspaces/ws/final.mp4', url: '/f' },
        },
      },
    });
    const runner = new WorkflowAppRunner({
      store,
      mediaJobs: {
        async submitGeneration() {
          throw new Error('unused');
        },
        async getJob() {
          throw new Error('unused');
        },
        async cancelJob() {
          return { job: {} };
        },
      },
    });
    const app = new Hono();
    app.route(
      workflowAppsApiPath(),
      createWorkflowAppRoutes({ store, runner, storage: versionedStorage, getAuth: () => auth }),
    );

    // 1. Concurrent re-stitch replaces clean + final after the first chunk of clean.mp4 is read -> must error visibly!
    const exportRes = await app.request(
      workflowAppsApiPath(`/drama-ad/runs/${created.runId}/export.zip?include=clean,film`),
    );
    assert.equal(exportRes.status, 200);
    const reader = exportRes.body!.getReader();
    const firstChunk = await reader.read();
    assert.equal(firstChunk.done, false);
    versionedStorage.version = 'B';
    await assert.rejects(async () => {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
      }
    }, /changed during export/);

    // 2. If-Range TOCTOU: headObject sees "A", then backing object flips to "B" before getObjectStream -> must return full 200 of "B"!
    let toctouFlipped = false;
    const toctouStorage: WorkflowAppArtifactStorage = {
      async getObjectBuffer() {
        throw new Error('unused');
      },
      async headObject() {
        return { contentLength: 10, contentType: 'video/mp4', etag: '"ver-A"' };
      },
      async getObjectStream(_key, range) {
        const fullB = Buffer.from('NEW-OBJECT-B', 'utf8');
        if (range && !toctouFlipped) {
          toctouFlipped = true;
          return {
            stream: Readable.from([fullB.subarray(0, 4)]),
            contentLength: 4,
            contentType: 'video/mp4',
            contentRange: 'bytes 0-3/12',
            etag: '"ver-B"',
          };
        }
        return {
          stream: Readable.from([fullB]),
          contentLength: fullB.byteLength,
          contentType: 'video/mp4',
          etag: '"ver-B"',
        };
      },
    };
    const toctouCtx = await setupCompletedRun(toctouStorage, 'workspaces/ws/final.mp4', 10);
    const toctouRes = await toctouCtx.app.request(
      workflowAppsApiPath(`/drama-ad/runs/${toctouCtx.runId}/artifacts/final?download=1`),
      { headers: { Range: 'bytes=0-3', 'If-Range': '"ver-A"' } },
    );
    assert.equal(toctouRes.status, 200);
    assert.equal(toctouRes.headers.get('content-range'), null);
    assert.equal(await toctouRes.text(), 'NEW-OBJECT-B');

    // 3. If-Range TOCTOU with shorter replacement (8 bytes -> 2 bytes): storage throws 416 on offset 6,
    // handler rechecks ETag and returns the complete 2-byte replacement with 200.
    let headCall = 0;
    const shorterStorage: WorkflowAppArtifactStorage = {
      async getObjectBuffer() {
        throw new Error('unused');
      },
      async headObject() {
        headCall += 1;
        if (headCall === 1) {
          return { contentLength: 8, contentType: 'video/mp4', etag: '"short-A"' };
        }
        return { contentLength: 2, contentType: 'video/mp4', etag: '"short-B"' };
      },
      async getObjectStream(_key, range) {
        const fullB = Buffer.from('OK', 'utf8');
        if (range) {
          throw Object.assign(new Error('InvalidRange'), { name: 'InvalidRange' });
        }
        return {
          stream: Readable.from([fullB]),
          contentLength: fullB.byteLength,
          contentType: 'video/mp4',
          etag: '"short-B"',
        };
      },
    };
    const shorterCtx = await setupCompletedRun(shorterStorage, 'workspaces/ws/final.mp4', 8);
    const shorterRes = await shorterCtx.app.request(
      workflowAppsApiPath(`/drama-ad/runs/${shorterCtx.runId}/artifacts/final?download=1`),
      { headers: { Range: 'bytes=6-', 'If-Range': '"short-A"' } },
    );
    assert.equal(shorterRes.status, 200);
    assert.equal(shorterRes.headers.get('content-range'), null);
    assert.equal(await shorterRes.text(), 'OK');
  });
});
