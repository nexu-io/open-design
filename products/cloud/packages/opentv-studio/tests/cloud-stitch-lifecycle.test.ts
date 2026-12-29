import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EditorTimelineState, WorkflowJob } from '../../opentv-shared/types.ts';
import { DEFAULT_CLOUD_STITCH_TIMEOUT_MS, normalizeCloudStitchJob, pollCloudStitch } from '../web/src/api/cloudJobs.ts';
import { ApiError } from '../web/src/api/job-poll.ts';
import { exportStage, fetchBoundedDownloadBlob } from '../web/src/components/common/exportStageUtils.ts';
import { computeExportSignature, resolveReusableExportAsset } from '../web/src/components/workbenches/videoeditor/timelineUtils.ts';
import { zhExportTask } from '../web/src/i18n/export-task.ts';

describe('OpenTV cloud stitch job lifecycle normalization', () => {
  it('backfills startedAt and finishedAt when cloud stitch status omits timestamps', () => {
    const fallbackStart = '2026-12-23T09:00:00.000Z';
    const doneAt = '2026-12-23T09:01:30.000Z';

    const running = normalizeCloudStitchJob(
      {
        id: 'stitch-1',
        projectId: 'p-1',
        canvasId: 'c-1',
        kind: 'stitch',
        status: 'running',
        progress: 50,
      },
      { startedAt: fallbackStart, nodeId: 'editor-1' },
      doneAt,
    );
    assert.equal(running.startedAt, fallbackStart);
    assert.equal(running.finishedAt, undefined);
    assert.equal(running.cancellable, true);
    assert.equal(running.nodeId, 'editor-1');

    const completed = normalizeCloudStitchJob(
      {
        id: 'stitch-1',
        projectId: 'p-1',
        canvasId: 'c-1',
        kind: 'stitch',
        status: 'completed',
        progress: 100,
      },
      { startedAt: fallbackStart, nodeId: 'editor-1' },
      doneAt,
    );
    assert.equal(completed.startedAt, fallbackStart);
    assert.equal(completed.finishedAt, doneAt);
    assert.equal(completed.cancellable, false);

    const failed = normalizeCloudStitchJob(
      {
        id: 'stitch-2',
        projectId: 'p-1',
        canvasId: 'c-1',
        kind: 'stitch',
        status: 'error',
        progress: 0,
        error: 'Cloud stitch job failed',
      },
      { startedAt: fallbackStart, nodeId: 'editor-1' },
      doneAt,
    );
    assert.equal(failed.startedAt, fallbackStart);
    assert.equal(failed.finishedAt, doneAt);
    assert.equal(failed.cancellable, false);
  });

  it('preserves server-supplied timestamps and sorts safely alongside existing terminal jobs', () => {
    const priorJob: WorkflowJob = {
      id: 'node-1',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'v-1',
      kind: 'node',
      status: 'completed',
      progress: 100,
      startedAt: '2026-12-23T08:55:00.000Z',
      finishedAt: '2026-12-23T08:56:00.000Z',
    };
    const stitchDone = normalizeCloudStitchJob(
      {
        id: 'stitch-3',
        projectId: 'p-1',
        canvasId: 'c-1',
        nodeId: 'editor-1',
        kind: 'stitch',
        status: 'completed',
        progress: 100,
        startedAt: '2026-12-23T09:00:00.000Z',
        finishedAt: '2026-12-23T09:02:00.000Z',
      },
      { startedAt: '2026-12-23T08:59:59.000Z' },
    );

    const sorted = [priorJob, stitchDone].sort((a, b) =>
      (b.finishedAt ?? b.startedAt ?? '').localeCompare(a.finishedAt ?? a.startedAt ?? ''),
    );
    assert.deepEqual(sorted.map(j => j.id), ['stitch-3', 'node-1']);
  });

  it('retries transient 5xx stitch polls and settles orphaned jobs on terminal failure or timeout', async () => {
    const initial: WorkflowJob = {
      id: 'stitch-poll-1',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'editor-1',
      kind: 'stitch',
      status: 'queued',
      progress: 10,
      startedAt: '2026-12-23T09:00:00.000Z',
    };

    // 1. Transient 502 recovers on the next poll
    let attempts = 0;
    const reportedSuccess: WorkflowJob[] = [];
    const res = await pollCloudStitch(
      async <T>() => {
        attempts += 1;
        if (attempts === 1) throw new ApiError('Bad Gateway', 502);
        return {
          job: { id: initial.id, projectId: initial.projectId, canvasId: initial.canvasId, kind: 'stitch', status: 'completed', progress: 100 },
          asset: { id: initial.id, projectId: initial.projectId, relativePath: `${initial.id}.mp4`, name: `${initial.id}.mp4`, kind: 'video', createdAt: '2026-12-23T09:01:00.000Z' },
        } as T;
      },
      '/projects/p-1/canvases/c-1/stitch/stitch-poll-1',
      initial,
      { intervalMs: 5, reportJob: job => reportedSuccess.push(job) },
    );
    assert.equal(attempts, 2);
    assert.equal(res.job.status, 'completed');
    assert.ok(res.job.finishedAt);
    assert.equal(reportedSuccess.at(-1)?.finishedAt, res.job.finishedAt);

    // 2. 404 expires the job so workbench exits rendering
    let expiredFlag = false;
    await assert.rejects(
      () =>
        pollCloudStitch(
          async () => {
            throw new ApiError('Not Found', 404);
          },
          '/projects/p-1/canvases/c-1/stitch/stitch-poll-1',
          initial,
          { intervalMs: 5, reportJob: (_job, expired) => { expiredFlag = Boolean(expired); } },
        ),
      /Not Found/,
    );
    assert.equal(expiredFlag, true);

    // 3. Exhausted transient errors evict the unconfirmed local job without synthesizing a sticky terminal error
    const failReports: Array<{ job: WorkflowJob; expired?: boolean }> = [];
    await assert.rejects(
      () =>
        pollCloudStitch(
          async () => {
            throw new ApiError('Service Unavailable', 503);
          },
          '/projects/p-1/canvases/c-1/stitch/stitch-poll-1',
          initial,
          { intervalMs: 2, maxTransientFailures: 1, reportJob: (job, expired) => failReports.push({ job, expired }) },
        ),
      /Service Unavailable/,
    );
    assert.equal(failReports.at(-1)?.expired, true);
    assert.equal(failReports.some(r => r.job.status === 'error' && Boolean(r.job.finishedAt)), false);

    // 4. Timeout evicts the unconfirmed local job without synthesizing a sticky terminal error
    const timeoutReports: Array<{ job: WorkflowJob; expired?: boolean }> = [];
    await assert.rejects(
      () =>
        pollCloudStitch(
          async <T>() => ({
            job: { id: initial.id, projectId: initial.projectId, canvasId: initial.canvasId, kind: 'stitch', status: 'running', progress: 50 },
          } as T),
          '/projects/p-1/canvases/c-1/stitch/stitch-poll-1',
          initial,
          { intervalMs: 5, timeoutMs: 12, reportJob: (job, expired) => timeoutReports.push({ job, expired }) },
        ),
      /Cloud stitch timed out/,
    );
    assert.equal(timeoutReports.at(-1)?.expired, true);
    assert.equal(timeoutReports.some(r => r.job.status === 'error' && Boolean(r.job.finishedAt)), false);
  });

  it('aborts stalled status reads at the poll deadline and aligns default timeout above worker FFMPEG_TIMEOUT_MS', async () => {
    assert.ok(DEFAULT_CLOUD_STITCH_TIMEOUT_MS >= 15 * 60_000);

    const initial: WorkflowJob = {
      id: 'stitch-stalled-1',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'editor-1',
      kind: 'stitch',
      status: 'running',
      progress: 50,
      startedAt: '2026-12-23T09:00:00.000Z',
    };

    let readSignalAborted = false;
    const reports: Array<{ job: WorkflowJob; expired?: boolean }> = [];
    const start = Date.now();
    await assert.rejects(
      () =>
        pollCloudStitch(
          async (_path, init) =>
            new Promise((_resolve, reject) => {
              const sig = init?.signal;
              assert.ok(sig, 'pollCloudStitch must forward a deadline-bound AbortSignal to read()');
              sig.addEventListener('abort', () => {
                readSignalAborted = true;
                reject(new DOMException('The operation was aborted', 'AbortError'));
              }, { once: true });
            }),
          '/projects/p-1/canvases/c-1/stitch/stitch-stalled-1',
          initial,
          { intervalMs: 5, timeoutMs: 30, reportJob: (job, expired) => reports.push({ job, expired }) },
        ),
      (err: unknown) => err instanceof ApiError && err.status === 504 && /Cloud stitch timed out/.test(err.message),
    );
    assert.equal(readSignalAborted, true);
    assert.ok(Date.now() - start < 500, 'stalled read should abort promptly at deadline');
    assert.equal(reports.at(-1)?.expired, true);

    // External abort rejects without evicting or synthesizing an error
    const external = new AbortController();
    const externalReports: Array<{ job: WorkflowJob; expired?: boolean }> = [];
    setTimeout(() => external.abort(new DOMException('Closed', 'AbortError')), 15);
    await assert.rejects(
      () =>
        pollCloudStitch(
          async (_path, init) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
            }),
          '/projects/p-1/canvases/c-1/stitch/stitch-stalled-1',
          initial,
          {
            signal: external.signal,
            intervalMs: 5,
            timeoutMs: 5000,
            reportJob: (job, expired) => externalReports.push({ job, expired }),
          },
        ),
      /Closed/,
    );
    assert.equal(externalReports.length, 0);
  });

  it('OPEND-8763: computeExportSignature resists PG JSONB key reorder, normalizes bare UUIDs, and preserves Undo/Redo version reuse', () => {
    const uuid = '11111111-2222-4333-8444-555555555555';
    const baseTimeline: EditorTimelineState = {
      aspectRatio: '9:16',
      resolution: '720p',
      fps: 24,
      keepClipAudio: true,
      burnSubtitles: true,
      clips: [
        {
          id: 'c-1',
          label: 'Shot 1',
          track: 'video',
          kind: 'video',
          assetPath: `${uuid}.mp4`,
          startSec: 0,
          durationSec: 4,
          trimStartSec: 0,
          trimEndSec: 4,
        },
      ],
      subtitles: [
        { id: 's-1', startSec: 0, endSec: 2, text: '第一句', style: 'classic' },
      ],
    };

    // Simulate PG JSONB key reordering + bare UUID vs .mp4 extension
    const reorderedTimeline: EditorTimelineState = {
      subtitles: [
        { style: 'classic', text: '第一句', endSec: 2, startSec: 0, id: 's-1' },
      ],
      clips: [
        {
          trimEndSec: 4,
          trimStartSec: 0,
          durationSec: 4,
          startSec: 0,
          assetPath: uuid,
          kind: 'video',
          track: 'video',
          label: 'Renamed Label Does Not Change Video',
          id: 'c-1',
        },
      ],
      burnSubtitles: true,
      keepClipAudio: true,
      fps: 24,
      resolution: '720p',
      aspectRatio: '9:16',
    };

    const sig1 = computeExportSignature(baseTimeline);
    assert.equal(computeExportSignature(reorderedTimeline), sig1);

    // Editing subtitle text or duration invalidates signature
    const editedTimeline: EditorTimelineState = {
      ...baseTimeline,
      subtitles: [{ id: 's-1', startSec: 0, endSec: 2, text: '改过的字幕', style: 'classic' }],
    };
    const sig2 = computeExportSignature(editedTimeline);
    assert.notEqual(sig2, sig1);

    // Undo back to V1 while latestRender points to V2 must resolve V1's persisted asset, NOT V2!
    const v1Persisted: EditorTimelineState = {
      ...baseTimeline,
      lastRenderedAssetPath: 'export-v1.mp4',
      lastRenderedSignature: sig1,
    };
    const v2LatestRender = {
      id: 'export-v2',
      relativePath: 'export-v2.mp4',
      kind: 'video' as const,
      name: 'export-v2.mp4',
      createdAt: '2026-12-24T10:00:00.000Z',
    };
    const reusedV1 = resolveReusableExportAsset(v1Persisted, sig1, v2LatestRender, null, '短剧');
    assert.equal(reusedV1?.relativePath, 'export-v1.mp4');

    // Edited timeline with stale V1 signature must NOT reuse V1
    const dirtyWithV1Meta: EditorTimelineState = {
      ...editedTimeline,
      lastRenderedAssetPath: 'export-v1.mp4',
      lastRenderedSignature: sig1,
    };
    assert.equal(resolveReusableExportAsset(dirtyWithV1Meta, sig2, v2LatestRender, null, '短剧'), undefined);

    // OPEND-9236: changing per-clip keepAudio/speechAudio or packaging audio mix controls invalidates export reuse
    const sigClipKeepAudio = computeExportSignature({
      ...baseTimeline,
      clips: [{ ...baseTimeline.clips[0], keepAudio: true, speechAudio: true }],
    });
    assert.notEqual(sigClipKeepAudio, sig1);
    const sigDuckOff = computeExportSignature({
      ...baseTimeline,
      packaging: { duckBgm: false },
    });
    assert.notEqual(sigDuckOff, sig1);
    const sigLufs = computeExportSignature({
      ...baseTimeline,
      packaging: { targetLufs: -16 },
    });
    assert.notEqual(sigLufs, sig1);
  });

  it('OPEND-8763: exportStage formats staged stitch percentages and fetchBoundedDownloadBlob guards against OOM', async () => {
    const mk = (progress: number): WorkflowJob => ({
      id: 'st-1',
      projectId: 'p-1',
      canvasId: 'c-1',
      kind: 'stitch',
      status: 'running',
      progress,
      startedAt: '2026-12-24T10:00:00.000Z',
    });
    assert.equal(exportStage(mk(12), zhExportTask), '准备导出… · 12%');
    assert.equal(exportStage(mk(34), zhExportTask), '准备导出… · 34%');
    assert.equal(exportStage(mk(40), zhExportTask), '正在处理片段 · 40%');
    assert.equal(exportStage(mk(85), zhExportTask), '正在写入成片 · 85%');
    assert.equal(exportStage(mk(95), zhExportTask), '正在写入成片 · 95%');

    // Content-Length over limit rejects immediately and aborts request
    let abortedHeaderCase = false;
    await assert.rejects(
      () =>
        fetchBoundedDownloadBlob(
          'https://cdn.example.test/huge.mp4',
          1024,
          (async (_input, init) => {
            init?.signal?.addEventListener('abort', () => {
              abortedHeaderCase = true;
            });
            return new Response(new Uint8Array(16), {
              status: 200,
              headers: { 'content-length': '2048', 'content-type': 'video/mp4' },
            });
          }) as typeof fetch,
        ),
      /BLOB_SIZE_EXCEEDED/,
    );
    assert.equal(abortedHeaderCase, true);

    // Streaming chunks exceeding limit without Content-Length abort mid-stream
    let abortedStreamCase = false;
    await assert.rejects(
      () =>
        fetchBoundedDownloadBlob(
          'https://cdn.example.test/stream-huge.mp4',
          100,
          (async (_input, init) => {
            init?.signal?.addEventListener('abort', () => {
              abortedStreamCase = true;
            });
            const stream = new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new Uint8Array(60));
                controller.enqueue(new Uint8Array(60));
                controller.close();
              },
            });
            return new Response(stream, { status: 200, headers: { 'content-type': 'video/mp4' } });
          }) as typeof fetch,
        ),
      /BLOB_SIZE_EXCEEDED/,
    );
    assert.equal(abortedStreamCase, true);

    // Within limit succeeds and returns Blob with preserved content-type
    const small = await fetchBoundedDownloadBlob(
      'https://cdn.example.test/small.mp4',
      1024,
      (async () =>
        new Response(new Uint8Array(64), {
          status: 200,
          headers: { 'content-type': 'video/mp4' },
        })) as typeof fetch,
    );
    assert.equal(small.size, 64);
    assert.equal(small.type, 'video/mp4');
  });
});

it('cloud stitch errors use localized copy even when a legacy poll returns raw diagnostics', async () => {
  const initial: WorkflowJob = {
    id: 'j', projectId: 'p', canvasId: 'c', kind: 'stitch', startedAt: new Date().toISOString(),
    status: 'queued', progress: 0,
  };
  let reported: WorkflowJob | undefined;
  await assert.rejects(pollCloudStitch(async <T>() => ({
    job: { ...initial, status: 'error', error: 'private diagnostic' },
  }) as T, '/stitch/j', initial, {
    intervalMs: 1, locale: 'zh-CN', reportJob: job => { reported = job; },
  }), /视频合成失败/);
  assert.equal(reported?.error, '视频合成失败，请稍后重试。');
});
