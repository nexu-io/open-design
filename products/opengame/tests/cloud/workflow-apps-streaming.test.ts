import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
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

    // 6. ?download=1 ignores Range and If-None-Match and sets private, no-store + attachment.
    const dlRes = await app.request(`${artifactUrl}?download=1`, {
      headers: { Range: 'bytes=0-3', 'If-None-Match': etag },
    });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(dlRes.headers.get('vary'), null);
    assert.match(dlRes.headers.get('content-disposition') ?? '', /^attachment;/);
    assert.equal(await dlRes.text(), payload.toString('utf8'));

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
  });
});
