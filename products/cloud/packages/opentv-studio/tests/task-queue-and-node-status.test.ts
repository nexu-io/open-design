import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CanvasDocument, CanvasNode, WorkflowJob } from '../../opentv-shared/types.ts';
import { normalizeCloudStitchJob, normalizeWorkflowJob, workflowJob, type JobRow } from '../web/src/api/cloudJobs.ts';
import { locales } from '../web/src/i18n/locale.ts';
import { unconfirmedResult } from '../web/src/i18n/cloud.ts';
import { getTaskQueueCopy } from '../web/src/i18n/task-queue.ts';
import { latestNodeJobs } from '../web/src/store/cloudFailures.ts';
import { executeCloudQuoteRun, type CloudQuoteCopy } from '../web/src/store/cloudQuotePlan.ts';
import {
  buildQueueDisplayModel,
  classifyJobMediaType,
  collectRetryableFailedNodeIds,
  computeSmoothProgress,
  formatQueueJobError,
  MAX_FINISHED_JOBS_RETAINED,
  mergeJobSnapshot,
  mergeJobUpdate,
  projectCanvasTaskState,
  projectNodeTaskState,
} from '../web/src/store/taskQueueEngine.ts';

function makeNode(
  id: string,
  type: CanvasNode['type'],
  overrides: Partial<CanvasNode['data']> = {},
): CanvasNode {
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data: {
      label: id,
      nodeType: type,
      status: 'idle',
      ...overrides,
    },
  };
}

function makeCanvas(nodes: CanvasNode[], id = 'c-1', projectId = 'p-1'): CanvasDocument {
  return {
    id,
    projectId,
    name: 'Episode 1',
    nodes,
    edges: [],
    createdAt: '2026-12-23T10:00:00.000Z',
    updatedAt: '2026-12-23T10:00:00.000Z',
  };
}

function makeJob(
  overrides: Partial<WorkflowJob> & Pick<WorkflowJob, 'id' | 'status'>,
): WorkflowJob {
  return {
    projectId: 'p-1',
    canvasId: 'c-1',
    kind: 'node',
    progress: overrides.status === 'completed' ? 100 : overrides.status === 'queued' ? 0 : 1,
    startedAt: '2026-12-23T10:00:00.000Z',
    ...overrides,
  };
}

const QUOTE_COPY: CloudQuoteCopy = {
  changed: 'Changed',
  failed: 'Failed',
  confirmUncertain: 'Uncertain',
  jobsRefreshFailed: 'Refresh failed',
  noRunnableNodes: 'No runnable nodes',
  tooManyNodes: (count, max) => `Too many ${count}/${max}`,
  allCompletedConfirm: (count) => `All completed ${count}`,
};

describe('OPEND-8766 / OPEND-8767: Cloud job normalization & merge monotonicity', () => {
  it('keeps unknown cloud diagnostics out of task queue errors', () => {
    const job = workflowJob({
      id: 'failed', projectId: 'p', canvasId: 'c', nodeId: 'n', status: 'failed',
      errorCode: 'PRIVATE_CODE', errorMessage: 'local diagnostic',
    });
    assert.equal(formatQueueJobError(job, 'en-US'), getTaskQueueCopy('en-US').errors.generationFailed);
  });

  it('normalizes __stitch__ sentinel, preserves server createdAt, and stays idempotent', () => {
    const stitchRow: JobRow = {
      id: 'job-stitch-1',
      runId: 'run-s1',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: '__stitch__',
      status: 'running',
      createdAt: '2026-12-23T10:01:00.000Z',
    };
    const mapped = workflowJob(stitchRow, '2026-12-23T10:02:00.000Z');
    assert.equal(mapped.kind, 'stitch');
    assert.equal(mapped.nodeId, undefined);
    assert.equal(mapped.startedAt, '2026-12-23T10:01:00.000Z');
    assert.equal(mapped.runId, 'run-s1');
    assert.equal(mapped.status, 'running');

    // Empty nodeId from media worker also maps to stitch.
    const emptyNodeStitch = workflowJob(
      { ...stitchRow, id: 'job-stitch-2', nodeId: '' },
      '2026-12-23T10:02:00.000Z',
    );
    assert.equal(emptyNodeStitch.kind, 'stitch');
    assert.equal(emptyNodeStitch.nodeId, undefined);

    // Idempotent when already-mapped statuses arrive again.
    const completed = workflowJob({
      id: 'job-done',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'img-1',
      status: 'completed',
      createdAt: '2026-12-23T10:01:00.000Z',
      finishedAt: '2026-12-23T10:01:30.000Z',
    });
    assert.equal(completed.status, 'completed');
    assert.equal(completed.progress, 100);
    assert.equal(completed.cancellable, false);

    // Defensive backfill for cloud stitch payloads omitting startedAt / finishedAt.
    const malformed = normalizeWorkflowJob(
      {
        id: 'stitch-legacy',
        projectId: 'p-1',
        canvasId: 'c-1',
        kind: 'stitch',
        status: 'completed',
        progress: 100,
        startedAt: undefined as unknown as string,
      },
      '2026-12-23T10:05:00.000Z',
    );
    assert.equal(malformed.startedAt, '2026-12-23T10:05:00.000Z');
    assert.equal(malformed.finishedAt, '2026-12-23T10:05:00.000Z');
    assert.equal(malformed.cancellable, false);
  });

  it('allows forward status transitions even when raw progress decreases (queued@10 -> running@1 -> error@0)', () => {
    const queued = makeJob({
      id: 'j-stitch',
      kind: 'stitch',
      nodeId: 'ed-1',
      status: 'queued',
      progress: 10,
      startedAt: '2026-12-23T10:00:00.000Z',
    });

    const afterRunning = mergeJobUpdate(
      [queued],
      makeJob({
        id: 'j-stitch',
        kind: 'node',
        nodeId: 'ed-1',
        status: 'running',
        progress: 1,
        startedAt: '2026-12-23T10:00:15.000Z',
      }),
      false,
      '2026-12-23T10:00:15.000Z',
    );
    assert.equal(afterRunning[0]!.status, 'running');
    assert.equal(afterRunning[0]!.kind, 'stitch');
    assert.equal(afterRunning[0]!.startedAt, '2026-12-23T10:00:00.000Z');
    assert.equal(afterRunning[0]!.runningStartedAt, '2026-12-23T10:00:15.000Z');

    // Subsequent poll tick with a fresh timestamp does NOT reset runningStartedAt.
    const afterPoll = mergeJobUpdate(
      afterRunning,
      makeJob({
        id: 'j-stitch',
        kind: 'stitch',
        nodeId: 'ed-1',
        status: 'running',
        progress: 1,
        startedAt: '2026-12-23T10:00:45.000Z',
      }),
      false,
      '2026-12-23T10:00:45.000Z',
    );
    assert.equal(afterPoll[0]!.runningStartedAt, '2026-12-23T10:00:15.000Z');

    // Terminal failure with progress 0 must override running.
    const afterError = mergeJobUpdate(
      afterPoll,
      makeJob({
        id: 'j-stitch',
        kind: 'stitch',
        nodeId: 'ed-1',
        status: 'error',
        progress: 0,
        error: 'MEDIA_STITCH_FAILED',
      }),
      false,
      '2026-12-23T10:01:00.000Z',
    );
    assert.equal(afterError[0]!.status, 'error');
    assert.equal(afterError[0]!.finishedAt, '2026-12-23T10:01:00.000Z');
    assert.equal(afterError[0]!.cancellable, false);
  });

  it('retains up to MAX_FINISHED_JOBS_RETAINED and preserves latest terminal job per node on large canvases', () => {
    const existing = [
      makeJob({ id: 'other-proj-job', projectId: 'p-other', canvasId: 'c-other', status: 'completed', finishedAt: '2026-12-23T09:00:00.000Z' }),
    ];
    const incoming: WorkflowJob[] = [];
    // Add an older failed job on node-critical, plus 220 newer completed jobs on other nodes.
    incoming.push(
      workflowJob({
        id: 'job-failed-early',
        projectId: 'p-1',
        canvasId: 'c-1',
        nodeId: 'node-critical',
        status: 'failed',
        errorCode: 'RATE_LIMITED',
        createdAt: '2026-12-23T08:00:00.000Z',
        finishedAt: '2026-12-23T08:00:10.000Z',
      }),
    );
    for (let i = 0; i < MAX_FINISHED_JOBS_RETAINED + 20; i++) {
      const sec = String(i % 60).padStart(2, '0');
      const min = String(Math.floor(i / 60)).padStart(2, '0');
      incoming.push(
        workflowJob({
          id: `job-bulk-${i}`,
          projectId: 'p-1',
          canvasId: 'c-1',
          nodeId: `node-bulk-${i % 40}`,
          status: 'succeeded',
          createdAt: `2026-12-23T10:${min}:${sec}.000Z`,
          finishedAt: `2026-12-23T10:${min}:${sec}.500Z`,
        }),
      );
    }

    const merged = mergeJobSnapshot(existing, 'p-1', incoming, '2026-12-23T11:00:00.000Z');
    const p1Jobs = merged.filter((j) => j.projectId === 'p-1');
    assert.equal(p1Jobs.length, MAX_FINISHED_JOBS_RETAINED);
    assert.ok(p1Jobs.some((j) => j.id === 'job-failed-early'), 'latest terminal job for node-critical must not be evicted');
    assert.ok(merged.some((j) => j.id === 'other-proj-job'), 'jobs for other projects must remain intact');
  });
});

describe('OPEND-8766: Smooth fake progress curve & media-type classification', () => {
  it('advances smoothly 1% -> 95% with fake clocks, never regresses, stops on error, and snaps to 100% on completion', () => {
    const startIso = '2026-12-23T10:00:00.000Z';
    const startMs = Date.parse(startIso);
    const runningImg = makeJob({
      id: 'j-img',
      status: 'running',
      progress: 1,
      startedAt: startIso,
      runningStartedAt: startIso,
    });

    // Queued stays at 0%.
    assert.equal(
      computeSmoothProgress({
        job: { ...runningImg, status: 'queued', progress: 0 },
        mediaType: 'image',
        nowMs: startMs + 30_000,
      }).percent,
      0,
    );

    const t0 = computeSmoothProgress({ job: runningImg, mediaType: 'image', nowMs: startMs });
    const t6 = computeSmoothProgress({ job: runningImg, mediaType: 'image', nowMs: startMs + 6_000, highWater: t0.percent });
    const t20 = computeSmoothProgress({ job: runningImg, mediaType: 'image', nowMs: startMs + 20_000, highWater: t6.percent });
    const t600 = computeSmoothProgress({ job: runningImg, mediaType: 'image', nowMs: startMs + 600_000, highWater: t20.percent });

    assert.equal(t0.percent, 1);
    assert.ok(t6.percent > 30 && t6.percent < 60, `expected ~38%, got ${t6.percent}`);
    assert.ok(t20.percent > t6.percent && t20.percent < 90, `expected > t6 and < 90, got ${t20.percent}`);
    assert.equal(t600.percent, 95, 'fake progress must cap at 95%');
    assert.equal(t600.isSimulated, true);

    // High-water prevents backward jump even if clock jitters.
    const jitter = computeSmoothProgress({
      job: runningImg,
      mediaType: 'image',
      nowMs: startMs + 2_000,
      highWater: t20.percent,
    });
    assert.equal(jitter.percent, t20.percent);

    // Video uses slower curve than image.
    const vidT6 = computeSmoothProgress({ job: runningImg, mediaType: 'video', nowMs: startMs + 6_000 });
    assert.ok(vidT6.percent < t6.percent, 'video curve should advance slower than image curve');

    // Real granular progress (e.g. FFmpeg stitch) is honored monotonically.
    const real = computeSmoothProgress({
      job: { ...runningImg, progress: 64 },
      mediaType: 'video',
      nowMs: startMs + 2_000,
    });
    assert.equal(real.percent, 64);
    assert.equal(real.isSimulated, false);

    // Terminal transitions stop immediately / jump cleanly to 100%.
    assert.equal(
      computeSmoothProgress({ job: { ...runningImg, status: 'completed', progress: 100 }, mediaType: 'image', nowMs: startMs + 21_000 }).percent,
      100,
    );
    assert.equal(
      computeSmoothProgress({ job: { ...runningImg, status: 'error', progress: 0 }, mediaType: 'image', nowMs: startMs + 21_000, highWater: 80 }).percent,
      0,
    );
    assert.equal(
      computeSmoothProgress({ job: { ...runningImg, status: 'cancelled', progress: 0 }, mediaType: 'image', nowMs: startMs + 21_000, highWater: 80 }).percent,
      0,
    );
  });

  it('classifies all 5 media types (image, video, audio, 3d, other) accurately', () => {
    const base = makeJob({ id: 'j', status: 'running' });
    assert.equal(classifyJobMediaType(base, { type: 'image' }), 'image');
    assert.equal(classifyJobMediaType(base, { type: 'video' }), 'video');
    assert.equal(classifyJobMediaType(base, { type: 'editor' }), 'video');
    assert.equal(classifyJobMediaType(base, { type: 'audio' }), 'audio');
    assert.equal(classifyJobMediaType(base, { type: 'stage3d' }), '3d');
    assert.equal(classifyJobMediaType(base, { type: 'text' }), 'other');
    assert.equal(classifyJobMediaType(base, { type: 'script' }), 'other');

    // Without node context, falls back to job kind / video metadata.
    assert.equal(classifyJobMediaType({ ...base, kind: 'stitch' }), 'video');
    assert.equal(classifyJobMediaType({ ...base, kind: 'export' }), 'video');
    assert.equal(classifyJobMediaType({ ...base, kind: 'sculta-build' }), '3d');
    assert.equal(classifyJobMediaType({ ...base, kind: 'director' }), '3d');
    assert.equal(classifyJobMediaType({ ...base, kind: 'extract-entities' }), 'other');
  });
});

describe('OPEND-8766 / OPEND-8767: 3-way SSOT failure linkage, prior output safeguard, and filters', () => {
  it('keeps retry failure visible on a node with prior completed take while preserving prior preview', () => {
    const imgWithPriorOutput = makeNode('img-1', 'image', {
      label: 'Hero Shot',
      status: 'completed',
      model: 'opendesign:nano-banana-3',
      lastJobId: 'job-1',
      outputAssets: [
        { id: 'asset-1', kind: 'image', name: 'hero.png', relativePath: 'assets/hero.png', createdAt: '2026-12-23T10:00:00.000Z' },
      ],
      takeHistory: [
        { id: 'take-1', createdAt: '2026-12-23T10:00:05.000Z', prompt: 'hero' },
      ],
    });
    const canvas = makeCanvas([imgWithPriorOutput]);

    const priorOk = workflowJob({
      id: 'job-1',
      runId: 'run-1',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'img-1',
      status: 'succeeded',
      createdAt: '2026-12-23T10:00:00.000Z',
      finishedAt: '2026-12-23T10:00:05.000Z',
    });
    const retryFailed = workflowJob({
      id: 'job-2',
      runId: 'run-2',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'img-1',
      status: 'failed',
      errorCode: 'RATE_LIMITED',
      createdAt: '2026-12-23T10:05:00.000Z',
      finishedAt: '2026-12-23T10:05:04.000Z',
    });

    const projection = projectCanvasTaskState({
      projectId: 'p-1',
      canvasId: 'c-1',
      canvas,
      jobs: [retryFailed, priorOk],
      locale: 'en-US',
      isCloudMode: true,
    });

    const nodeState = projection.nodeStates['img-1']!;
    assert.equal(nodeState.effectiveStatus, 'error');
    assert.equal(nodeState.hasPriorOutput, true);
    assert.equal(nodeState.canRetry, true);
    assert.equal(projection.unresolvedFailedCount, 1);
    assert.equal(projection.unresolvedFailures[0]!.nodeId, 'img-1');

    // Single-node projection matches canvas projection identically.
    const singleState = projectNodeTaskState({
      node: imgWithPriorOutput,
      projectId: 'p-1',
      canvasId: 'c-1',
      jobs: [retryFailed, priorOk],
      locale: 'en-US',
      isCloudMode: true,
    });
    assert.equal(singleState.effectiveStatus, 'error');
    assert.equal(singleState.hasPriorOutput, true);
    assert.equal(singleState.failedJob?.id, 'job-2');

    // Once a strictly newer retry starts running, failure clears across all 3 surfaces.
    const retryRunning = workflowJob({
      id: 'job-3',
      runId: 'run-3',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'img-1',
      status: 'running',
      createdAt: '2026-12-23T10:06:00.000Z',
    });
    const whileRunning = projectCanvasTaskState({
      projectId: 'p-1',
      canvasId: 'c-1',
      canvas,
      jobs: [retryRunning, retryFailed, priorOk],
      locale: 'en-US',
      isCloudMode: true,
    });
    assert.equal(whileRunning.nodeStates['img-1']!.effectiveStatus, 'running');
    assert.equal(whileRunning.unresolvedFailedCount, 0);
    assert.equal(whileRunning.activeJobCount, 1);
  });

  it('excludes skipped_upstream_failed and deleted nodes from failed badge counts, and supports local persisted errors', () => {
    const imgNode = makeNode('img-1', 'image', { label: 'Shot 1 Image', model: 'opendesign:nano-banana-3' });
    const vidNode = makeNode('vid-1', 'video', { label: 'Shot 1 Video', model: 'opendesign:happywan' });
    const localErrNode = makeNode('aud-1', 'audio', {
      label: 'Voiceover',
      status: 'error',
      model: 'opendesign:tts',
      errorMessage: 'Network connection failed',
    });
    const canvas = makeCanvas([imgNode, vidNode, localErrNode]);

    const imgFailed = workflowJob({
      id: 'j-img-fail',
      runId: 'run-1',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'img-1',
      status: 'failed',
      errorCode: 'INPUT_POLICY_REJECTED',
      createdAt: '2026-12-23T10:00:00.000Z',
    });
    const vidSkipped = workflowJob({
      id: 'j-vid-skip',
      runId: 'run-1',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'vid-1',
      status: 'skipped_upstream_failed',
      createdAt: '2026-12-23T10:00:00.000Z',
    });
    const deletedFailed = workflowJob({
      id: 'j-deleted',
      runId: 'run-1',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'deleted-node-99',
      status: 'failed',
      createdAt: '2026-12-23T10:00:00.000Z',
    });

    const projection = projectCanvasTaskState({
      projectId: 'p-1',
      canvasId: 'c-1',
      canvas,
      jobs: [imgFailed, vidSkipped, deletedFailed],
      locale: 'zh-CN',
      isCloudMode: true,
    });

    assert.equal(projection.nodeStates['img-1']!.effectiveStatus, 'error');
    assert.notEqual(projection.nodeStates['vid-1']!.effectiveStatus, 'error');
    assert.equal(projection.nodeStates['aud-1']!.effectiveStatus, 'error');
    // Only img-1 (cloud job) + aud-1 (synthetic local persisted error); vid-1 skipped & deleted-node excluded.
    assert.equal(projection.unresolvedFailedCount, 2);
    assert.match(formatQueueJobError(vidSkipped, 'zh-CN'), /上游/);
  });

  it('filters by status and media type, hides absent media types, and deduplicates pinned failures', () => {
    const imgNode = makeNode('img-1', 'image', { label: 'Shot 1', model: 'opendesign:nano-banana-3' });
    const vidNode = makeNode('vid-1', 'video', { label: 'Shot 2', model: 'opendesign:happywan' });
    const audNode = makeNode('aud-1', 'audio', { label: 'BGM', model: 'opendesign:music' });
    const canvas = makeCanvas([imgNode, vidNode, audNode]);
    const jobs = [
      workflowJob({ id: 'j-fail', projectId: 'p-1', canvasId: 'c-1', nodeId: 'img-1', status: 'failed', errorCode: 'RATE_LIMITED', createdAt: '2026-12-23T10:03:00.000Z' }),
      workflowJob({ id: 'j-run', projectId: 'p-1', canvasId: 'c-1', nodeId: 'vid-1', status: 'running', createdAt: '2026-12-23T10:02:00.000Z' }),
      workflowJob({ id: 'j-done', projectId: 'p-1', canvasId: 'c-1', nodeId: 'aud-1', status: 'succeeded', createdAt: '2026-12-23T10:01:00.000Z', finishedAt: '2026-12-23T10:01:20.000Z' }),
    ];

    const projection = projectCanvasTaskState({
      projectId: 'p-1',
      canvasId: 'c-1',
      canvas,
      jobs,
      locale: 'en-US',
      isCloudMode: true,
    });

    const allModel = buildQueueDisplayModel({
      projectId: 'p-1',
      activeCanvasId: 'c-1',
      loadedCanvases: { 'p-1:c-1': canvas },
      jobs,
      projection,
      statusFilter: 'all',
      mediaFilter: 'all',
      resolveJobTitle: (j, n) => n?.data.label ?? j.kind,
    });

    assert.deepEqual(allModel.presentMediaTypes, ['image', 'video', 'audio']);
    assert.equal(allModel.statusCounts.all, 3);
    assert.equal(allModel.statusCounts.active, 1);
    assert.equal(allModel.statusCounts.completed, 1);
    assert.equal(allModel.statusCounts.failed, 1);
    assert.equal(allModel.pinnedFailures.length, 1);
    // Pinned failure j-fail is not duplicated in filteredRows.
    assert.deepEqual(allModel.filteredRows.map((r) => r.job.id), ['j-run', 'j-done']);

    const completedAudio = buildQueueDisplayModel({
      projectId: 'p-1',
      activeCanvasId: 'c-1',
      loadedCanvases: { 'p-1:c-1': canvas },
      jobs,
      projection,
      statusFilter: 'completed',
      mediaFilter: 'audio',
      resolveJobTitle: (j, n) => n?.data.label ?? j.kind,
    });
    assert.equal(completedAudio.pinnedFailures.length, 0);
    assert.deepEqual(completedAudio.filteredRows.map((r) => r.job.id), ['j-done']);
  });
});

describe('OPEND-8766: Billing-safe retry batch collection & quote guard', () => {
  it('separates billable vs editor failures and excludes auth_expired / read-only / stage3d', () => {
    const img1 = makeNode('img-1', 'image', { model: 'opendesign:nano-banana-3' });
    const imgAuth = makeNode('img-auth', 'image', { model: 'opendesign:nano-banana-3' });
    const ed1 = makeNode('ed-1', 'editor');
    const stage = makeNode('s3d-1', 'stage3d');
    const canvas = makeCanvas([img1, imgAuth, ed1, stage]);
    const jobs = [
      workflowJob({ id: 'j1', projectId: 'p-1', canvasId: 'c-1', nodeId: 'img-1', status: 'failed', errorCode: 'RATE_LIMITED', createdAt: '2026-12-23T10:01:00.000Z' }),
      workflowJob({ id: 'j2', projectId: 'p-1', canvasId: 'c-1', nodeId: 'img-auth', status: 'failed', errorCode: 'SESSION_EXPIRED', createdAt: '2026-12-23T10:02:00.000Z' }),
      workflowJob({ id: 'j3', projectId: 'p-1', canvasId: 'c-1', nodeId: 'ed-1', status: 'failed', errorCode: 'MEDIA_STITCH_FAILED', createdAt: '2026-12-23T10:03:00.000Z' }),
      workflowJob({ id: 'j4', projectId: 'p-1', canvasId: 'c-1', nodeId: 's3d-1', status: 'failed', createdAt: '2026-12-23T10:04:00.000Z' }),
    ];

    const projection = projectCanvasTaskState({
      projectId: 'p-1',
      canvasId: 'c-1',
      canvas,
      jobs,
      locale: 'en-US',
      isCloudMode: true,
    });
    const batch = collectRetryableFailedNodeIds(projection, canvas);
    assert.deepEqual(batch.billableIds, ['img-1']);
    assert.deepEqual(batch.editorIds, ['ed-1']);
    assert.deepEqual(batch.allIds, ['img-1', 'ed-1']);
    assert.ok(batch.skippedNonRetryableIds.includes('img-auth'));
    assert.ok(batch.skippedNonRetryableIds.includes('s3d-1'));
  });

  it('does not let an active canvas-level stitch block retrying unrelated billable nodes, and enforces quote confirmation', async () => {
    const img1 = makeNode('img-1', 'image', { model: 'opendesign:nano-banana-3', prompt: 'hero' });
    const ed1 = makeNode('ed-1', 'editor');
    const canvas = makeCanvas([img1, ed1]);

    const activeCanvasStitch = makeJob({
      id: 'stitch-running',
      kind: 'stitch',
      nodeId: undefined,
      status: 'running',
      progress: 40,
    });

    let quoteCalls = 0;
    let confirmApproved = 0;
    let executedBatchNodeId: string | undefined;

    await executeCloudQuoteRun(
      {
        locale: 'en-US',
        copy: QUOTE_COPY,
        signal: new AbortController().signal,
        getCanvas: () => canvas,
        getJobs: () => [activeCanvasStitch],
        stillOnCanvas: () => true,
        hasUnsavedChanges: () => false,
        requestConfirmation: async () => {
          confirmApproved += 1;
          return false; // User declines confirmation -> must NOT execute paid run!
        },
        pushToast: () => {},
        prepareCanvas: async () => 'rev-1',
        quoteBatch: async (_projectId, batch, _signal, approve) => {
          quoteCalls += 1;
          executedBatchNodeId = batch.nodeId;
          const ok = await approve({ quoteId: 'q-1', baselineCost: '10', retakeCap: '0', nodeId: batch.nodeId });
          if (!ok) return undefined;
          return { executedRunId: 'run-paid-1' };
        },
        listJobs: async () => [],
        updateJob: () => {},
      },
      { nodeIds: ['img-1'] },
    );

    assert.equal(quoteCalls, 1, 'active canvas stitch must NOT block quoting unrelated img-1');
    assert.equal(executedBatchNodeId, 'img-1');
    assert.equal(confirmApproved, 1, 'billable retry must always ask user confirmation');
  });

  it('supports all 11 OpenTV Studio locales and normalizes stitch sentinels in normalizeCloudStitchJob', () => {
    assert.equal(locales.length, 11);
    for (const locale of locales) {
      const copy = getTaskQueueCopy(locale);
      assert.ok(copy.title.length > 0, `missing title for ${locale}`);
      assert.ok(copy.retry.length > 0, `missing retry label for ${locale}`);
      assert.ok(copy.retryAll(2).includes('2'), `missing retryAll count for ${locale}`);
      assert.ok(copy.errors.generationFailed.length > 0, `missing fallback error for ${locale}`);
    }

    const sentinelStitch = normalizeCloudStitchJob(
      { id: 'st-s', projectId: 'p-1', canvasId: 'c-1', nodeId: '__stitch__', status: 'running' },
      { startedAt: '2026-12-23T10:00:00.000Z', nodeId: '__stitch__' },
    );
    assert.equal(sentinelStitch.kind, 'stitch');
    assert.equal(sentinelStitch.nodeId, undefined);

    const editorStitch = normalizeCloudStitchJob(
      { id: 'st-e', projectId: 'p-1', canvasId: 'c-1', status: 'running' },
      { startedAt: '2026-12-23T10:00:00.000Z', nodeId: 'editor-1' },
    );
    assert.equal(editorStitch.kind, 'stitch');
    assert.equal(editorStitch.nodeId, 'editor-1');
  });

  it('PR #1812 regression 1: preserves server recency in finished-job history, relative time, and 200-cap retention when cloud rows omit finishedAt', () => {
    const oldestRow: JobRow = {
      id: 'j-old',
      runId: 'run-old',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'img-1',
      status: 'succeeded',
      createdAt: '2026-12-23T08:00:00.000Z',
    };
    const newestRow: JobRow = {
      id: 'j-new',
      runId: 'run-new',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'img-1',
      status: 'failed',
      errorCode: 'rate_limited',
      createdAt: '2026-12-23T11:30:00.000Z',
    };

    // Simulate mapping newest first, then oldest 2ms later without finishedAt.
    const mappedNewest = workflowJob(newestRow, '2026-12-23T12:00:00.000Z');
    const mappedOldest = workflowJob(oldestRow, '2026-12-23T12:00:00.002Z');
    assert.equal(mappedNewest.finishedAt, '2026-12-23T11:30:00.000Z');
    assert.equal(mappedOldest.finishedAt, '2026-12-23T08:00:00.000Z');

    // Fill >200 historical jobs across a shared set of nodes where older rows are mapped after newer rows.
    const rows: JobRow[] = [newestRow];
    for (let i = 0; i < MAX_FINISHED_JOBS_RETAINED + 15; i += 1) {
      const ts = new Date(Date.parse('2026-12-23T11:00:00.000Z') - i * 60_000).toISOString();
      rows.push({
        id: `j-hist-${i}`,
        runId: `run-${i}`,
        projectId: 'p-1',
        canvasId: 'c-1',
        nodeId: i === 0 ? 'img-1' : `other-${i % 10}`,
        status: 'succeeded',
        createdAt: ts,
      });
    }
    const mapped = rows.map((row, idx) =>
      workflowJob(row, new Date(Date.parse('2026-12-23T12:00:00.000Z') + idx * 5).toISOString()),
    );
    const hydrated = mergeJobSnapshot([], 'p-1', mapped, '2026-12-23T12:00:05.000Z');
    assert.equal(hydrated.length, MAX_FINISHED_JOBS_RETAINED);
    assert.equal(hydrated[0]?.id, 'j-new', 'newest server row must sort first and never be evicted');
    assert.ok(!hydrated.some((j) => j.id === `j-hist-${MAX_FINISHED_JOBS_RETAINED + 14}`));

    const img1 = makeNode('img-1', 'image');
    const canvas = makeCanvas([img1]);
    const projection = projectCanvasTaskState({
      projectId: 'p-1',
      canvasId: 'c-1',
      canvas,
      jobs: hydrated,
      locale: 'en-US',
    });
    const model = buildQueueDisplayModel({
      projectId: 'p-1',
      activeCanvasId: 'c-1',
      loadedCanvases: { 'p-1:c-1': canvas },
      jobs: hydrated,
      projection,
      statusFilter: 'all',
      mediaFilter: 'all',
      resolveJobTitle: (j) => j.id,
    });
    // `j-new` is pinned as the active unresolved failure; remaining history rows sort strictly newest-first.
    assert.equal(model.pinnedFailures[0]?.jobId, 'j-new');
    assert.equal(model.filteredRows[0]?.job.id, 'j-hist-0');
    assert.equal(model.filteredRows[1]?.job.id, 'j-hist-1');
  });

  it('PR #1812 regression 2: keeps same-run partial batch failures visible even when a sibling take completed after run createdAt', () => {
    const img1 = makeNode('img-1', 'image', {
      status: 'completed',
      lastJobId: 'job-batch-ok',
      outputAssets: [
        {
          id: 'asset-take-1',
          kind: 'image',
          name: 'take1.png',
          relativePath: 'take1.png',
          createdAt: '2026-12-23T10:00:15.000Z',
        },
      ],
      takeHistory: [
        {
          id: 'take-1',
          createdAt: '2026-12-23T10:00:15.000Z',
        },
      ],
    });
    const canvas = makeCanvas([img1]);

    // Both jobs share the same runId and run-level createdAt (10:00:00), while take-1 wrote at 10:00:15.
    const sameRunJobs = [
      workflowJob({
        id: 'job-batch-ok',
        runId: 'run-batch-1',
        projectId: 'p-1',
        canvasId: 'c-1',
        nodeId: 'img-1',
        status: 'succeeded',
        createdAt: '2026-12-23T10:00:00.000Z',
      }),
      workflowJob({
        id: 'job-batch-fail',
        runId: 'run-batch-1',
        projectId: 'p-1',
        canvasId: 'c-1',
        nodeId: 'img-1',
        status: 'failed',
        errorCode: 'rate_limited',
        createdAt: '2026-12-23T10:00:00.000Z',
      }),
    ];

    const projection = projectCanvasTaskState({
      projectId: 'p-1',
      canvasId: 'c-1',
      canvas,
      jobs: sameRunJobs,
      locale: 'en-US',
    });
    assert.equal(projection.nodeStates['img-1']?.effectiveStatus, 'error');
    assert.equal(projection.nodeStates['img-1']?.failedJob?.id, 'job-batch-fail');
    assert.equal(projection.nodeStates['img-1']?.hasPriorOutput, true);
    assert.equal(projection.unresolvedFailedCount, 1);
    assert.equal(projection.unresolvedFailures[0]?.jobId, 'job-batch-fail');

    // Also holds even when node.data.lastJobId is absent on the canvas document.
    const imgNoLastJob = makeNode('img-1', 'image', {
      status: 'completed',
      takeHistory: [{ id: 'take-1', createdAt: '2026-12-23T10:00:15.000Z' }],
    });
    const projNoLastJob = projectCanvasTaskState({
      projectId: 'p-1',
      canvasId: 'c-1',
      canvas: makeCanvas([imgNoLastJob]),
      jobs: sameRunJobs,
      locale: 'en-US',
    });
    assert.equal(projNoLastJob.nodeStates['img-1']?.effectiveStatus, 'error');
    assert.equal(projNoLastJob.unresolvedFailedCount, 1);
  });

  it('PR #1812 regression 3: shows Retry only on the unresolved failed job, never on older historical failed rows for the same node', () => {
    const img1 = makeNode('img-1', 'image', { status: 'idle', model: 'opendesign:nano-banana-3', prompt: 'hero' });
    const canvas = makeCanvas([img1]);
    const jobs = [
      workflowJob({
        id: 'job-fail-old',
        runId: 'run-1',
        projectId: 'p-1',
        canvasId: 'c-1',
        nodeId: 'img-1',
        status: 'failed',
        errorMessage: 'Old failure',
        createdAt: '2026-12-23T09:00:00.000Z',
      }),
      workflowJob({
        id: 'job-fail-latest',
        runId: 'run-2',
        projectId: 'p-1',
        canvasId: 'c-1',
        nodeId: 'img-1',
        status: 'failed',
        errorMessage: 'Latest failure',
        createdAt: '2026-12-23T10:00:00.000Z',
      }),
    ];
    const projection = projectCanvasTaskState({
      projectId: 'p-1',
      canvasId: 'c-1',
      canvas,
      jobs,
      locale: 'en-US',
    });
    const model = buildQueueDisplayModel({
      projectId: 'p-1',
      activeCanvasId: 'c-1',
      loadedCanvases: { 'p-1:c-1': canvas },
      jobs,
      projection,
      statusFilter: 'failed',
      mediaFilter: 'all',
      resolveJobTitle: (j) => j.id,
    });
    // Latest unresolved failure is pinned with Retry; older historical failed row stays in history without Retry.
    assert.equal(model.pinnedFailures.length, 1);
    assert.equal(model.pinnedFailures[0]?.jobId, 'job-fail-latest');
    assert.equal(model.pinnedFailures[0]?.canRetry, true);
    const oldRow = model.filteredRows.find((r) => r.job.id === 'job-fail-old');
    assert.ok(oldRow, 'older historical failed row should remain visible in failed history');
    assert.equal(oldRow.isUnresolvedFailure, false);
    assert.equal(oldRow.canRetry, false);
  });

  it('PR #1812 regression 4: smooth progress never regresses from highWater=99 when raw progress becomes 100 or <= 1 while still running', () => {
    const runningAt100 = makeJob({
      status: 'running',
      progress: 100,
      startedAt: '2026-12-23T10:00:00.000Z',
      runningStartedAt: '2026-12-23T10:00:00.000Z',
    });
    const res100 = computeSmoothProgress({
      job: runningAt100,
      mediaType: 'video',
      nowMs: Date.parse('2026-12-23T10:00:10.000Z'),
      highWater: 99,
    });
    assert.equal(res100.percent, 99);

    const runningResetTo1 = makeJob({
      status: 'running',
      progress: 1,
      startedAt: '2026-12-23T10:00:00.000Z',
      runningStartedAt: '2026-12-23T10:00:00.000Z',
    });
    const resReset = computeSmoothProgress({
      job: runningResetTo1,
      mediaType: 'video',
      nowMs: Date.parse('2026-12-23T10:00:10.000Z'),
      highWater: 99,
    });
    assert.equal(resReset.percent, 99);
  });
});

describe('Unconfirmed cloud results in the task queue', () => {
  const context = { projectId: 'p-1', canvasId: 'c-1', locale: 'zh-CN', isCloudMode: true } as const;
  const failed = (nodeId: string, errorCode: string) => workflowJob({
    id: 'job-' + nodeId, nodeId, projectId: 'p-1', canvasId: 'c-1', status: 'failed', errorCode,
  });

  it('shows refresh guidance and hides single retry for an unconfirmed task', () => {
    const node = makeNode('a', 'video');
    const jobs = [failed('a', 'GENERATION_RESULT_UNCONFIRMED')];
    const canvas = makeCanvas([node]);
    const projection = projectCanvasTaskState({ ...context, canvas, jobs });
    const model = buildQueueDisplayModel({
      projectId: canvas.projectId, activeCanvasId: canvas.id, loadedCanvases: { 'p-1:c-1': canvas },
      jobs, projection, statusFilter: 'all', mediaFilter: 'all', resolveJobTitle: j => j.id,
    });
    assert.equal(model.pinnedFailures[0].errorMessage, unconfirmedResult['zh-CN']);
    assert.equal(model.pinnedFailures[0].canRetry, false);
    assert.equal(projectNodeTaskState({ ...context, node, jobs }).canRetry, false);
    for (const locale of locales) assert.equal(formatQueueJobError(jobs[0], locale), unconfirmedResult[locale]);
  });

  it('excludes unconfirmed jobs from the retry count and keeps definite failures retryable', () => {
    const canvas = makeCanvas(['a', 'b', 'c'].map(id => makeNode(id, 'video', { model: 'video' })));
    const jobs = [failed('a', 'UPSTREAM_TASK_TIMEOUT'), failed('b', 'MODEL_REJECTED'), failed('c', 'INVALID_RESOLUTION')];
    const projection = projectCanvasTaskState({ ...context, canvas, jobs });
    const batch = collectRetryableFailedNodeIds(projection, canvas);
    assert.equal(projection.unresolvedFailedCount, 3);
    assert.equal(batch.allIds.length, 2);
    assert.deepEqual(batch.billableIds.sort(), ['b', 'c']);
    assert.equal(projection.nodeStates.b.canRetry, true);
    assert.equal(projection.nodeStates.c.canRetry, true);
  });

  it('keeps cold unconfirmed nodes out of retry before jobs hydrate', () => {
    const node = makeNode('a', 'video', { status: 'error', model: 'video' });
    Object.assign(node.data, { errorCode: 'UPSTREAM_TIMEOUT', errorMessage: 'private diagnostic' });
    const canvas = makeCanvas([node]);
    const projection = projectCanvasTaskState({ ...context, canvas, jobs: [] });
    assert.equal(projection.unresolvedFailures[0].errorMessage, unconfirmedResult['zh-CN']);
    assert.equal(projectNodeTaskState({ ...context, node, jobs: [] }).canRetry, false);
    assert.deepEqual(collectRetryableFailedNodeIds(projection, canvas).allIds, []);
  });

  it('restores retry when refresh confirms a definite failure for the same job', () => {
    const node = makeNode('a', 'video', { status: 'error', model: 'video' });
    Object.assign(node.data, { errorCode: 'UPSTREAM_TIMEOUT' });
    const canvas = makeCanvas([node]);
    const before = [failed('a', 'UPSTREAM_TIMEOUT')];
    assert.equal(projectNodeTaskState({ ...context, node, jobs: before }).canRetry, false);
    const jobs = mergeJobSnapshot(before, canvas.projectId, [failed('a', 'INVALID_RESOLUTION')]);
    const projection = projectCanvasTaskState({ ...context, canvas, jobs });
    assert.equal(projection.nodeStates.a.canRetry, true);
    assert.equal(projection.nodeStates.a.errorMessage, getTaskQueueCopy('zh-CN').errors.invalidResolution);
    assert.deepEqual(collectRetryableFailedNodeIds(projection, canvas).allIds, ['a']);
  });

  const take = (id: string, errorCode: string) => workflowJob({
    id, runId: 'run', nodeId: 'a', projectId: 'p-1', canvasId: 'c-1', status: 'failed', errorCode,
  });

  for (const [uncertainId, failedId] of [['a', 'z'], ['z', 'a']]) {
    it(`blocks single and batch retry when unconfirmed take ${uncertainId} shares a run with failed take ${failedId}`, () => {
      const node = makeNode('a', 'video', { model: 'video' });
      const canvas = makeCanvas([node]);
      const jobs = [take(failedId, 'INVALID_RESOLUTION'), take(uncertainId, 'UPSTREAM_TASK_TIMEOUT')];
      for (const order of [jobs, [...jobs].reverse()]) {
        const single = projectNodeTaskState({ ...context, node, jobs: order });
        const projection = projectCanvasTaskState({ ...context, canvas, jobs: order });
        assert.equal([...latestNodeJobs(order).values()][0].id, uncertainId);
        assert.equal(single.failedJob?.id, uncertainId);
        assert.equal(single.canRetry, false);
        assert.equal(projection.unresolvedFailures[0].errorMessage, unconfirmedResult['zh-CN']);
        assert.equal(projection.unresolvedFailures[0].canRetry, false);
        assert.deepEqual(collectRetryableFailedNodeIds(projection, canvas).allIds, []);
      }
    });
  }

  it('restores retry for a failed sibling once the unconfirmed take is resolved', () => {
    const node = makeNode('a', 'video', { model: 'video' });
    const canvas = makeCanvas([node]);
    const failedTake = take('a', 'INVALID_RESOLUTION');
    const before = [failedTake, take('z', 'GENERATION_RESULT_UNCONFIRMED')];
    assert.equal(projectNodeTaskState({ ...context, node, jobs: before }).canRetry, false);
    const jobs = mergeJobSnapshot(before, canvas.projectId, [failedTake, take('z', 'MODEL_REJECTED')]);
    const projection = projectCanvasTaskState({ ...context, canvas, jobs });
    assert.equal(projectNodeTaskState({ ...context, node, jobs }).canRetry, true);
    assert.equal(projection.unresolvedFailures[0].jobId, failedTake.id);
    assert.deepEqual(collectRetryableFailedNodeIds(projection, canvas).allIds, ['a']);
  });

  it('OPEND-9130: preserves SETTLED_MEDIA_PERSIST_FAILED across mergeJobUpdate and mergeJobSnapshot until completion', async () => {
    const { isSettledTransferPendingJob, SETTLED_MEDIA_PERSIST_FAILED } = await import('../web/src/api/cloudJobs.ts');
    const initial = workflowJob({
      id: 'job-settled-merge',
      runId: 'run-1',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'vid-1',
      status: 'running',
      createdAt: '2026-12-25T04:00:00.000Z',
    });
    const settledUpdate = workflowJob({
      id: 'job-settled-merge',
      runId: 'run-1',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'vid-1',
      status: 'running',
      errorCode: SETTLED_MEDIA_PERSIST_FAILED,
      createdAt: '2026-12-25T04:00:00.000Z',
    });

    const afterUpdate = mergeJobUpdate([initial], settledUpdate);
    assert.equal(afterUpdate[0]?.errorCode, SETTLED_MEDIA_PERSIST_FAILED);
    assert.equal(isSettledTransferPendingJob(afterUpdate[0]), true);

    const afterSnapshot = mergeJobSnapshot(afterUpdate, 'p-1', [settledUpdate]);
    assert.equal(afterSnapshot[0]?.errorCode, SETTLED_MEDIA_PERSIST_FAILED);
    assert.equal(isSettledTransferPendingJob(afterSnapshot[0]), true);

    const completed = workflowJob({
      id: 'job-settled-merge',
      runId: 'run-1',
      projectId: 'p-1',
      canvasId: 'c-1',
      nodeId: 'vid-1',
      status: 'succeeded',
      createdAt: '2026-12-25T04:00:00.000Z',
    });
    const afterDone = mergeJobUpdate(afterSnapshot, completed);
    assert.equal(afterDone[0]?.status, 'completed');
    assert.equal(afterDone[0]?.errorCode, undefined);
    assert.equal(isSettledTransferPendingJob(afterDone[0]), false);
  });
});
