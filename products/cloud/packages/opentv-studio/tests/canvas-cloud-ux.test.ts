import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CanvasDocument, CanvasEdge, CanvasNode, WorkflowJob } from '../../opentv-shared/types.ts';
import { quoteBatch, workflowJob, type CloudQuoteBatch, type CloudQuoteCard } from '../web/src/api/cloudJobs.ts';
import { ApiError } from '../web/src/api/job-poll.ts';
import { buildTvCanvasAttachNodesMessage } from '../web/src/components/home/superAgentHandoff.ts';
import { cloudErrorCode, failureMessage, latestNodeJobs } from '../web/src/store/cloudFailures.ts';
import { getTranslations } from '../web/src/i18n/index.ts';
import { cloudEn } from '../web/src/i18n/cloud.ts';
import {
  executeCloudQuoteRun,
  formatCloudQuoteError,
  formatCloudQuoteSummary,
  resolveCloudQuoteScope,
  TV_CLOUD_QUOTE_MAX_NODES,
} from '../web/src/store/cloudQuotePlan.ts';
import { isArtifactPaneEmbed, isStudioEmbed, isStudioPaneEmbed, resetStudioEmbedCache } from '../web/src/utils/studioEmbed.ts';

function makeNode(
  id: string,
  type: CanvasNode['type'],
  data: CanvasNode['data'] = {},
): CanvasNode {
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data: { label: id, ...data },
  };
}

function makeCanvas(nodes: CanvasNode[], edges: CanvasEdge[] = []): CanvasDocument {
  return {
    id: 'canvas-1',
    projectId: 'proj-1',
    name: 'Canvas 1',
    nodes,
    edges,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  };
}

describe('OPEND-8406: Cloud multi-node quote planning, incremental Run All, and errors', () => {
  it('supports multi-node selections and skips unpriced reference nodes', () => {
    const canvas = makeCanvas([
      makeNode('note-1', 'text', { label: 'Story Note' }),
      makeNode('img-1', 'image', { label: 'Shot 1', model: 'opendesign:nano-banana-3', status: 'idle' }),
      makeNode('vid-1', 'video', { label: 'Clip 1', model: 'opendesign:happywan', status: 'idle' }),
    ]);

    const plan = resolveCloudQuoteScope(canvas, { nodeIds: ['note-1', 'img-1', 'vid-1'] });
    assert.equal(plan.kind, 'ready');
    if (plan.kind === 'ready') {
      assert.equal(plan.nodeId, undefined);
      assert.deepEqual(plan.nodeIds, ['img-1', 'vid-1']);
      assert.equal(plan.skippedUnpricedCount, 1);
    }

    // Preserves single renderable editor node stitch target (wired to a video source) via nodeId
    const editorCanvas = makeCanvas(
      [
        makeNode('vid-src', 'video', { label: 'Uploaded Clip', status: 'completed' }),
        makeNode('ed-1', 'editor', { label: 'Stitch' }),
      ],
      [{ id: 'e-vid-ed', source: 'vid-src', target: 'ed-1' }],
    );
    const edPlan = resolveCloudQuoteScope(editorCanvas, { nodeIds: ['ed-1'] });
    assert.equal(edPlan.kind, 'ready');
    if (edPlan.kind === 'ready') {
      assert.equal(edPlan.nodeId, 'ed-1');
      assert.equal(edPlan.nodeIds, undefined);
    }

    // Preserves renderable editor wired to still image sources (still-clip stitch support)
    const stillImageEditorCanvas = makeCanvas(
      [
        makeNode('img-ref', 'image', { label: 'Uploaded Image' }),
        makeNode('aud-ref', 'audio', { label: 'Uploaded Voiceover' }),
        makeNode('ed-stills', 'editor', { label: 'Stills Editor' }),
      ],
      [
        { id: 'e-img', source: 'img-ref', target: 'ed-stills' },
        { id: 'e-aud', source: 'aud-ref', target: 'ed-stills' },
      ],
    );
    const stillsSinglePlan = resolveCloudQuoteScope(stillImageEditorCanvas, { nodeIds: ['ed-stills'] });
    assert.equal(stillsSinglePlan.kind, 'ready');
    if (stillsSinglePlan.kind === 'ready') {
      assert.equal(stillsSinglePlan.nodeId, 'ed-stills');
      assert.equal(stillsSinglePlan.nodeIds, undefined);
    }
    const stillsAllPlan = resolveCloudQuoteScope(stillImageEditorCanvas, { all: true });
    assert.equal(stillsAllPlan.kind, 'ready');
    if (stillsAllPlan.kind === 'ready') {
      assert.equal(stillsAllPlan.nodeId, 'ed-stills');
    }

    // Rejects unconnected editors and editors wired only to non-visual (text/audio) sources with no_runnable_nodes
    const unconnectedEditorCanvas = makeCanvas([makeNode('ed-orphan', 'editor', { label: 'Orphan Editor' })]);
    const orphanSinglePlan = resolveCloudQuoteScope(unconnectedEditorCanvas, { nodeIds: ['ed-orphan'] });
    assert.deepEqual(orphanSinglePlan, { kind: 'empty', reason: 'no_runnable_nodes' });
    const orphanAllPlan = resolveCloudQuoteScope(unconnectedEditorCanvas, { all: true });
    assert.deepEqual(orphanAllPlan, { kind: 'empty', reason: 'no_runnable_nodes' });

    const audioTextOnlyEditorCanvas = makeCanvas(
      [
        makeNode('txt-ref', 'text', { label: 'Script Note' }),
        makeNode('aud-ref', 'audio', { label: 'Uploaded Voiceover' }),
        makeNode('ed-no-visual', 'editor', { label: 'No Visual Editor' }),
      ],
      [
        { id: 'e-txt', source: 'txt-ref', target: 'ed-no-visual' },
        { id: 'e-aud', source: 'aud-ref', target: 'ed-no-visual' },
      ],
    );
    assert.deepEqual(
      resolveCloudQuoteScope(audioTextOnlyEditorCanvas, { nodeIds: ['ed-no-visual'] }),
      { kind: 'empty', reason: 'no_runnable_nodes' },
    );
    assert.deepEqual(
      resolveCloudQuoteScope(audioTextOnlyEditorCanvas, { all: true }),
      { kind: 'empty', reason: 'no_runnable_nodes' },
    );
  });

  it('preserves renderable editor nodes across incremental Run All, Run From Here, and multi-node selections', () => {
    const videoAsset = {
      id: 'v-done',
      projectId: 'proj-1',
      name: 'clip1.mp4',
      kind: 'video' as const,
      source: 'generated' as const,
      relativePath: 'outputs/clip1.mp4',
      url: 'https://cdn.example/clip1.mp4',
      createdAt: '2026-12-01T00:00:00Z',
    };
    const finalAsset = {
      id: 'v-final',
      projectId: 'proj-1',
      name: 'final.mp4',
      kind: 'video' as const,
      source: 'generated' as const,
      relativePath: 'outputs/final.mp4',
      url: 'https://cdn.example/final.mp4',
      createdAt: '2026-12-01T00:00:00Z',
    };
    const canvas = makeCanvas(
      [
        makeNode('vid-done', 'video', {
          label: 'Completed Clip',
          model: 'opendesign:happywan',
          status: 'completed',
          outputAssets: [videoAsset],
        }),
        makeNode('vid-new', 'video', {
          label: 'New Clip',
          model: 'opendesign:happywan',
          status: 'idle',
        }),
        makeNode('ed-1', 'editor', {
          label: 'Final Stitch',
          status: 'completed',
          outputAssets: [finalAsset],
        }),
      ],
      [
        { id: 'e1', source: 'vid-done', target: 'ed-1' },
        { id: 'e2', source: 'vid-new', target: 'ed-1' },
      ],
    );

    // Incremental Run All skips vid-done, queues vid-new, AND re-queues ed-1 because ed-1 is downstream of vid-new
    const incrementalAll = resolveCloudQuoteScope(canvas, { all: true });
    assert.equal(incrementalAll.kind, 'ready');
    if (incrementalAll.kind === 'ready') {
      assert.deepEqual(incrementalAll.nodeIds, ['vid-new', 'ed-1']);
      assert.deepEqual(incrementalAll.targetIds, ['vid-new', 'ed-1']);
      assert.equal(incrementalAll.skippedCompletedCount, 1);
    }

    // Run From Here / multi-node branch selection [vid-new, ed-1] preserves renderable editor ed-1
    const runFromHere = resolveCloudQuoteScope(canvas, { nodeIds: ['vid-new', 'ed-1'] });
    assert.equal(runFromHere.kind, 'ready');
    if (runFromHere.kind === 'ready') {
      assert.deepEqual(runFromHere.nodeIds, ['vid-new', 'ed-1']);
      assert.deepEqual(runFromHere.targetIds, ['vid-new', 'ed-1']);
      assert.equal(runFromHere.skippedUnpricedCount, 0);
    }

    // When all clips are already completed & fresh, an unrun editor still queues as a 0-credit single-node stitch
    const unrunEditorCanvas = makeCanvas(
      [
        makeNode('vid-done', 'video', {
          label: 'Completed Clip',
          model: 'opendesign:happywan',
          status: 'completed',
          outputAssets: [videoAsset],
        }),
        makeNode('ed-idle', 'editor', { label: 'Final Stitch', status: 'idle' }),
      ],
      [{ id: 'e1', source: 'vid-done', target: 'ed-idle' }],
    );
    const stitchOnly = resolveCloudQuoteScope(unrunEditorCanvas, { all: true });
    assert.equal(stitchOnly.kind, 'ready');
    if (stitchOnly.kind === 'ready') {
      assert.equal(stitchOnly.nodeId, 'ed-idle');
      assert.equal(stitchOnly.nodeIds, undefined);
      assert.equal(stitchOnly.skippedCompletedCount, 1);
    }
  });

  it('defaults cloud Run All to unrun and stale priced nodes, and prompts before rerunning all completed nodes', () => {
    const asset = {
      id: 'a1',
      projectId: 'proj-1',
      name: 'frame.png',
      kind: 'image' as const,
      source: 'generated' as const,
      relativePath: 'outputs/frame.png',
      url: 'https://cdn.example/frame.png',
      createdAt: '2026-12-01T00:00:00Z',
    };
    const mixedCanvas = makeCanvas([
      makeNode('img-done', 'image', {
        label: 'Done Keyframe',
        model: 'opendesign:nano-banana-3',
        status: 'completed',
        outputAssets: [asset],
      }),
      makeNode('img-stale', 'image', {
        label: 'Stale Keyframe',
        model: 'opendesign:nano-banana-3',
        status: 'completed',
        stale: true,
        outputAssets: [asset],
      }),
      makeNode('vid-idle', 'video', {
        label: 'New Clip',
        model: 'opendesign:happywan',
        status: 'idle',
      }),
    ]);

    const incremental = resolveCloudQuoteScope(mixedCanvas, { all: true });
    assert.equal(incremental.kind, 'ready');
    if (incremental.kind === 'ready') {
      assert.deepEqual(incremental.nodeIds, ['img-stale', 'vid-idle']);
      assert.equal(incremental.skippedCompletedCount, 1);
    }

    const doneCanvas = makeCanvas([
      makeNode('img-done', 'image', {
        label: 'Done Keyframe',
        model: 'opendesign:nano-banana-3',
        status: 'completed',
        outputAssets: [asset],
      }),
    ]);
    const allDone = resolveCloudQuoteScope(doneCanvas, { all: true });
    assert.equal(allDone.kind, 'all_completed');

    const forced = resolveCloudQuoteScope(doneCanvas, { all: true }, { rerunCompleted: true });
    assert.equal(forced.kind, 'ready');
    if (forced.kind === 'ready') {
      assert.equal(forced.nodeId, undefined);
      assert.equal(forced.nodeIds, undefined);
      assert.deepEqual(forced.targetIds, ['img-done']);
    }
  });

  it('rejects batches exceeding the cloud quote cap before hitting the server', () => {
    const nodes = Array.from({ length: TV_CLOUD_QUOTE_MAX_NODES + 2 }, (_, i) =>
      makeNode(`n-${i}`, 'image', { model: 'opendesign:nano-banana-3', status: 'idle' }),
    );
    const plan = resolveCloudQuoteScope(makeCanvas(nodes), { all: true });
    assert.equal(plan.kind, 'too_many');
    if (plan.kind === 'too_many') {
      assert.equal(plan.count, TV_CLOUD_QUOTE_MAX_NODES + 2);
      assert.equal(plan.max, TV_CLOUD_QUOTE_MAX_NODES);
    }
  });

  it('formats itemized cloud quote summaries and actionable server errors', () => {
    const nodes = Array.from({ length: 10 }, (_, i) =>
      makeNode(`shot-${i + 1}`, 'image', {
        label: `Shot ${i + 1}`,
        model: 'opendesign:google/nano-banana-3',
      }),
    );
    const card: CloudQuoteCard = {
      quoteId: 'q-1',
      baselineCost: '4500',
      retakeCap: '900',
      pricedNodeIds: nodes.map((n) => n.id),
    };
    const summaryZh = formatCloudQuoteSummary(
      makeCanvas(nodes),
      card,
      { targetIds: nodes.map((n) => n.id), skippedCompletedCount: 2, skippedUnpricedCount: 1 },
      'zh-CN',
    );
    assert.match(summaryZh, /本次将运行 10 个节点 · 预计消耗 \$0\.45/);
    assert.match(summaryZh, /重拍上限：\$0\.09/);
    assert.match(summaryZh, /已自动跳过 2 个已完成且未变更节点/);
    assert.match(summaryZh, /Shot 1 \(nano-banana-3\)/);
    assert.match(summaryZh, /其余 2 个节点/);

    const summaryEn = formatCloudQuoteSummary(
      makeCanvas(nodes),
      { ...card, baselineCost: '181660', retakeCap: '36332' },
      { targetIds: nodes.map((n) => n.id), skippedCompletedCount: 0, skippedUnpricedCount: 0 },
      'en-US',
    );
    assert.match(summaryEn, /Running 10 nodes · Estimated \$18\.17/);
    assert.match(summaryEn, /Retake cap: \$3\.63/);

    const fallback = { changed: 'changed', failed: 'failed' };
    assert.equal(
      formatCloudQuoteError(new ApiError('HTTP 400', 400, { detail: 'Private provider detail' }), 'en-US', fallback),
      fallback.failed,
    );
    assert.match(
      formatCloudQuoteError(new ApiError('HTTP 402', 402), 'zh-CN', fallback),
      /余额不足/,
    );
    assert.match(
      formatCloudQuoteError(
        new ApiError('HTTP 400', 400, { detail: 'INVALID_BATCH: node(s) missing data.model: n1' }),
        'en-US',
        fallback,
      ),
      /missing a configured model/i,
    );
    assert.match(
      formatCloudQuoteError(
        new ApiError('HTTP 409', 409, { error: 'QUOTE_EXPIRED' }),
        'zh-CN',
        fallback,
      ),
      /报价已过期/,
    );
    assert.match(
      formatCloudQuoteError(new ApiError('HTTP 504', 504), 'en-US', fallback),
      /timed out|busy/i,
    );
    assert.match(
      formatCloudQuoteError(
        new ApiError('HTTP 400', 400, { detail: `INVALID_BATCH: Requested node subset is empty or exceeds the ${TV_CLOUD_QUOTE_MAX_NODES}-node batch limit.` }),
        'zh-CN',
        fallback,
      ),
      new RegExp(`${TV_CLOUD_QUOTE_MAX_NODES}`),
    );
    assert.match(
      formatCloudQuoteError(
        new ApiError('HTTP 400', 400, { error: 'INVALID_BATCH_COUNT', detail: 'batchCount must be an integer between 1 and 4.' }),
        'en-US',
        fallback,
      ),
      /1–4/,
    );
    assert.match(
      formatCloudQuoteError(
        new ApiError('HTTP 403', 403, { error: 'UNAVAILABLE_CLOUD_MODEL', message: 'UNAVAILABLE_CLOUD_MODEL: No cloud image models are currently available in this workspace.' }),
        'en-US',
        fallback,
      ),
      /No cloud generation models are currently available in this workspace/i,
    );
    assert.match(
      formatCloudQuoteError(
        new ApiError('HTTP 403', 403, { error: 'UNAVAILABLE_CLOUD_MODEL', message: 'UNAVAILABLE_CLOUD_MODEL: No cloud image models are currently available in this workspace.' }),
        'zh-CN',
        fallback,
      ),
      /暂无可用的云端生成模型/,
    );
  });

  it('sends multi-node nodeIds in quoteBatch and never calls confirm when user declines', async () => {
    const calls: Array<{ path: string; body: CloudQuoteBatch }> = [];
    const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({ path, body: JSON.parse(String(init?.body ?? '{}')) as CloudQuoteBatch });
      return {
        quoteId: 'q-multi',
        baselineCost: '12',
        retakeCap: '2',
        nodeIds: ['n1', 'n2'],
        pricedNodeIds: ['n1', 'n2'],
      } as unknown as T;
    };

    const controller = new AbortController();
    const declined = await quoteBatch(
      request,
      'proj-1',
      { canvasId: 'c-1', expectedRevision: '3', batchId: 'b-1', nodeIds: ['n1', 'n2'] },
      controller.signal,
      async (card) => {
        assert.deepEqual(card.pricedNodeIds, ['n1', 'n2']);
        return false;
      },
    );
    assert.equal(declined, undefined);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, '/projects/proj-1/quote-confirmations');
    assert.deepEqual(calls[0].body.nodeIds, ['n1', 'n2']);
  });

  it('handles post-confirm listJobs failures and uncertain confirm responses without prompting duplicate paid runs', async () => {
    const canvas = makeCanvas([
      makeNode('vid-1', 'video', { label: 'Clip 1', model: 'opendesign:happywan', status: 'idle' }),
    ]);

    // 1. Confirm succeeds, then listJobs rejects -> never shows retryable failed-quote error; warns to check Jobs
    const toasts1: Array<{ message: string; tone: string }> = [];
    const requests1: string[] = [];
    let listJobsCalls1 = 0;
    const controller1 = new AbortController();
    await executeCloudQuoteRun(
      {
        locale: 'en-US',
        copy: cloudEn,
        signal: controller1.signal,
        getCanvas: () => canvas,
        getJobs: () => [],
        stillOnCanvas: () => true,
        hasUnsavedChanges: () => false,
        requestConfirmation: async () => true,
        pushToast: (message, tone) => {
          toasts1.push({ message, tone });
        },
        prepareCanvas: async () => '7',
        quoteBatch: (projectId, batch, signal, approve) =>
          quoteBatch(
            async <T>(path: string): Promise<T> => {
              requests1.push(path);
              if (path.endsWith('/confirm')) {
                return { executedRunId: 'run-confirmed-1' } as unknown as T;
              }
              return {
                quoteId: 'q-ok',
                baselineCost: '25',
                retakeCap: '5',
                nodeId: batch.nodeId,
                pricedNodeIds: ['vid-1'],
              } as unknown as T;
            },
            projectId,
            batch,
            signal,
            approve,
          ),
        listJobs: async () => {
          listJobsCalls1 += 1;
          throw new ApiError('HTTP 503', 503);
        },
        confirmCloudRun: (runId) => requests1.push(runId),
        updateJob: () => {},
        createBatchId: () => 'batch-1',
      },
      { nodeIds: ['vid-1'] },
    );

    assert.deepEqual(requests1, [
      '/projects/proj-1/quote-confirmations',
      '/projects/proj-1/quote-confirmations/q-ok/confirm',
      'run-confirmed-1',
    ]);
    assert.equal(listJobsCalls1, 1);
    assert.equal(toasts1.length, 1);
    assert.equal(toasts1[0].tone, 'warning');
    assert.equal(toasts1[0].message, cloudEn.jobsRefreshFailed);
    assert.doesNotMatch(toasts1[0].message, /try again/i);

    // 2. Confirm request itself loses its acknowledgement (504 / network drop after user approved) ->
    // reconciles listJobs best-effort and warns to check Jobs instead of retryable quote error
    const toasts2: Array<{ message: string; tone: string }> = [];
    const reconciledJobs: WorkflowJob[] = [];
    const requests2: string[] = [];
    await executeCloudQuoteRun(
      {
        locale: 'en-US',
        copy: cloudEn,
        signal: new AbortController().signal,
        getCanvas: () => canvas,
        getJobs: () => [],
        stillOnCanvas: () => true,
        hasUnsavedChanges: () => false,
        requestConfirmation: async () => true,
        pushToast: (message, tone) => {
          toasts2.push({ message, tone });
        },
        prepareCanvas: async () => '7',
        quoteBatch: (projectId, batch, signal, approve) =>
          quoteBatch(
            async <T>(path: string): Promise<T> => {
              requests2.push(path);
              if (path.endsWith('/confirm')) {
                throw new ApiError('HTTP 504', 504);
              }
              return {
                quoteId: 'q-lost-ack',
                baselineCost: '25',
                retakeCap: '5',
                nodeId: batch.nodeId,
                pricedNodeIds: ['vid-1'],
              } as unknown as T;
            },
            projectId,
            batch,
            signal,
            approve,
          ),
        listJobs: async () => [
          {
            id: 'job-reconciled-1',
            projectId: 'proj-1',
            canvasId: 'canvas-1',
            nodeId: 'vid-1',
            kind: 'node',
            status: 'queued',
            progress: 0,
            startedAt: '2026-12-22T00:00:00Z',
          },
        ],
        confirmCloudRun: (runId) => requests2.push(runId),
        updateJob: (job) => reconciledJobs.push(job),
        createBatchId: () => 'batch-2',
      },
      { nodeIds: ['vid-1'] },
    );

    assert.deepEqual(requests2, [
      '/projects/proj-1/quote-confirmations',
      '/projects/proj-1/quote-confirmations/q-lost-ack/confirm',
    ]);
    assert.equal(reconciledJobs.length, 1);
    assert.equal(reconciledJobs[0].id, 'job-reconciled-1');
    assert.equal(toasts2.length, 1);
    assert.equal(toasts2[0].tone, 'warning');
    assert.equal(toasts2[0].message, 'Result not confirmed. Refresh to check before trying again.');
    assert.doesNotMatch(toasts2[0].message, /try again|fewer nodes/i);

    // 3. Definite pre-charge rejection on confirm (402 insufficient credits) -> 0 jobs created, surfaces 402 error
    const toasts3: Array<{ message: string; tone: string }> = [];
    let confirmCalls3 = 0;
    await executeCloudQuoteRun(
      {
        locale: 'en-US',
        copy: cloudEn,
        signal: new AbortController().signal,
        getCanvas: () => canvas,
        getJobs: () => [],
        stillOnCanvas: () => true,
        hasUnsavedChanges: () => false,
        requestConfirmation: async () => true,
        pushToast: (message, tone) => {
          toasts3.push({ message, tone });
        },
        prepareCanvas: async () => '7',
        quoteBatch: (projectId, batch, signal, approve) =>
          quoteBatch(
            async <T>(path: string): Promise<T> => {
              if (path.endsWith('/confirm')) {
                confirmCalls3 += 1;
                throw new ApiError('HTTP 402', 402);
              }
              return {
                quoteId: 'q-402',
                baselineCost: '25',
                retakeCap: '5',
                nodeId: batch.nodeId,
                pricedNodeIds: ['vid-1'],
              } as unknown as T;
            },
            projectId,
            batch,
            signal,
            approve,
          ),
        listJobs: async () => {
          assert.fail('listJobs must not run on definite 402 rejection');
        },
        confirmCloudRun: () => assert.fail('Only an acknowledged run may be marked confirmed'),
        updateJob: () => {},
        createBatchId: () => 'batch-3',
      },
      { nodeIds: ['vid-1'] },
    );
    assert.equal(confirmCalls3, 1);
    assert.equal(toasts3.length, 1);
    assert.equal(toasts3[0].tone, 'error');
    assert.match(toasts3[0].message, /Insufficient balance/i);

    // 4. Non-renderable editor stops at scope planning with 0 prepareCanvas / quoteBatch / confirm calls
    const orphanCanvas = makeCanvas([makeNode('ed-orphan', 'editor')]);
    let prepareCalls4 = 0;
    let quoteCalls4 = 0;
    const toasts4: Array<{ message: string; tone: string }> = [];
    await executeCloudQuoteRun(
      {
        locale: 'en-US',
        copy: cloudEn,
        signal: new AbortController().signal,
        getCanvas: () => orphanCanvas,
        getJobs: () => [],
        stillOnCanvas: () => true,
        hasUnsavedChanges: () => false,
        requestConfirmation: async () => true,
        pushToast: (message, tone) => {
          toasts4.push({ message, tone });
        },
        prepareCanvas: async () => {
          prepareCalls4 += 1;
          return '1';
        },
        quoteBatch: async () => {
          quoteCalls4 += 1;
          return undefined;
        },
        listJobs: async () => [],
        confirmCloudRun: () => assert.fail('Only an acknowledged run may be marked confirmed'),
        updateJob: () => {},
      },
      { nodeIds: ['ed-orphan'] },
    );
    assert.equal(prepareCalls4, 0);
    assert.equal(quoteCalls4, 0);
    assert.equal(toasts4.length, 1);
    assert.equal(toasts4[0].message, cloudEn.noRunnableNodes);

    // 5. 409 REVISION_CONFLICT refreshes remote canvas and warns instead of leaving stale revision
    const refreshed5: Array<{ projectId: string; canvasId: string; discard?: boolean }> = [];
    const toasts5: Array<{ message: string; tone: string }> = [];
    await executeCloudQuoteRun(
      {
        locale: 'en-US',
        copy: cloudEn,
        signal: new AbortController().signal,
        getCanvas: () => canvas,
        getJobs: () => [],
        stillOnCanvas: () => true,
        hasUnsavedChanges: () => false,
        requestConfirmation: async () => true,
        pushToast: (message, tone) => {
          toasts5.push({ message, tone });
        },
        prepareCanvas: async () => '7',
        refreshRemoteCanvas: (projectId, canvasId, discard) => {
          refreshed5.push({ projectId, canvasId, discard });
        },
        quoteBatch: async () => {
          throw new ApiError('HTTP 409', 409, { error: 'REVISION_CONFLICT' });
        },
        listJobs: async () => [],
        confirmCloudRun: () => assert.fail('Only an acknowledged run may be marked confirmed'),
        updateJob: () => {},
      },
      { nodeIds: ['vid-1'] },
    );
    assert.deepEqual(refreshed5, [{ projectId: 'proj-1', canvasId: 'canvas-1', discard: true }]);
    assert.equal(toasts5.length, 1);
    assert.equal(toasts5[0].tone, 'warning');
    assert.equal(toasts5[0].message, cloudEn.changed);
  });
});

describe('OPEND-8406: Artifact pane embed detection and attach message builder', () => {
  it('builds opentv:attach-nodes payloads cleanly', () => {
    const msg = buildTvCanvasAttachNodesMessage({
      projectId: 'p1',
      canvasId: 'c1',
      nodes: [{ id: 'n1', type: 'image', label: 'Hero Keyframe', model: 'nano-banana-3' }],
    });
    assert.equal(msg.type, 'opentv:attach-nodes');
    assert.equal(msg.projectId, 'p1');
    assert.equal(msg.canvasId, 'c1');
    assert.equal(msg.nodes.length, 1);
  });

  it('distinguishes artifact split-pane embed from standalone TV studio embed without leaking sessionStorage', () => {
    const storageMap = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => { storageMap.set(k, v); },
      removeItem: (k: string) => { storageMap.delete(k); },
    };
    const origWindow = globalThis.window;
    try {
      const parentWin = {};
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: {
          location: { search: '?cloud=1&embed=studio&pane=1' },
          sessionStorage: fakeStorage,
          self: {},
          top: parentWin,
        },
      });
      resetStudioEmbedCache();
      assert.equal(isStudioEmbed(), true);
      assert.equal(isStudioPaneEmbed(), true);
      assert.equal(isArtifactPaneEmbed(), true);

      // Client-side navigation dropping search params inside the same artifact iframe keeps pane=1
      (globalThis.window as unknown as { location: { search: string } }).location = { search: '' };
      resetStudioEmbedCache();
      assert.equal(isStudioPaneEmbed(), true);
      assert.equal(isArtifactPaneEmbed(), true);

      // Explicit standalone TV Studio entry (`embed=studio` without pane) clears pane latch
      (globalThis.window as unknown as { location: { search: string } }).location = {
        search: '?cloud=1&embed=studio',
      };
      resetStudioEmbedCache();
      assert.equal(isStudioEmbed(), true);
      assert.equal(isStudioPaneEmbed(), false);
      assert.equal(isArtifactPaneEmbed(), false);

      // Legacy `pane=artifact` alias remains accepted for split-pane embed detection
      (globalThis.window as unknown as { location: { search: string } }).location = {
        search: '?cloud=1&embed=studio&pane=artifact',
      };
      resetStudioEmbedCache();
      assert.equal(isStudioPaneEmbed(), true);
      assert.equal(isArtifactPaneEmbed(), true);
    } finally {
      resetStudioEmbedCache();
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        Object.defineProperty(globalThis, 'window', {
          configurable: true,
          writable: true,
          value: origWindow,
        });
      }
    }
  });
});

describe('Cloud generation dock', () => {
  it('reads the same saved node revision and total as Generate without confirming', async () => {
    const { savedDockQuote } = await import('../web/src/store/cloudQuotePlan.ts');
    const { previewQuote } = await import('../web/src/api/cloudJobs.ts');
    const { rememberCanvasBase } = await import('../web/src/store/canvasBase.ts');
    for (const [type, data, total] of [
      ['image', { resolution: '2K', batchCount: 4 }, '40'],
      ['image', { mode: 'image-to-image' }, '15'],
      ['audio', { mode: 'text-to-speech' }, '7'],
      ['video', { batchCount: 4 }, '0'],
    ] as const) {
      const node = makeNode('n', type, { model: 'opendesign:demo', ...data });
      const canvas = { ...makeCanvas([node]), revision: '9' };
      rememberCanvasBase(undefined, canvas);
      const saved = savedDockQuote(canvas, node);
      assert.deepEqual(saved, { canvasId: 'canvas-1', expectedRevision: '9', nodeId: 'n' });
      const paths: string[] = [];
      const card = await previewQuote(async <T>(path: string, init?: RequestInit) => {
        paths.push(path);
        assert.deepEqual(JSON.parse(String(init?.body)), { ...saved, batchId: 'preview' });
        return { quoteId: 'q', baselineCost: total, retakeCap: '0' } as T;
      }, canvas.projectId, { ...saved, batchId: 'preview' }, new AbortController().signal);
      assert.deepEqual(paths, ['/projects/proj-1/quote-confirmations']);
      assert.equal(card.baselineCost, total);
      const draft = { ...canvas, nodes: [{ ...node, data: { ...node.data, batchCount: 3 } }] };
      rememberCanvasBase(canvas, draft);
      assert.equal(savedDockQuote(draft, draft.nodes[0]), undefined);
    }
  });
});

it('counts unique draft references without treating text edges or audio assets as images', async () => {
  const { draftImageCount } = await import('../../opentv-shared/media-estimate.ts');
  const ref = { id: 'a', relativePath: 'a.png', kind: 'image' as const, name: 'a', createdAt: '' };
  const target = makeNode('target', 'image', { inputAssets: [ref, { ...ref, id: 'b', kind: 'audio' }] });
  const source = makeNode('ref', 'image', { outputAssets: [ref, { ...ref, id: 'c', relativePath: 'c.png' }] });
  const canvas = makeCanvas([source, target, makeNode('caption', 'text')], [
    { id: 'a', source: 'ref', target: 'target' },
    { id: 'b', source: 'caption', target: 'target' },
  ]);
  assert.equal(draftImageCount(target, canvas), 2);
});

it('uses saved batch totals verbatim and multiplies draft unit prices only once', async () => {
  const { cloudDockLabel } = await import('../web/src/store/cloudQuotePlan.ts');
  assert.equal(cloudDockLabel({ saved: true, credits: '4000' }, 1200, 4, 'Est.'), '$0.40');
  assert.equal(cloudDockLabel({ saved: true, credits: '40' }, 1200, 4, 'Est.'), '<$0.01');
  assert.equal(cloudDockLabel({ saved: true, credits: '0' }, 1200, 4, 'Est.'), '$0.00');
  assert.equal(cloudDockLabel({ saved: true }, 1200, 4, 'Est.'), '');
  assert.equal(cloudDockLabel({ saved: false }, 1200, 4, 'Est.'), 'Est. $0.48');
  assert.equal(cloudDockLabel({ saved: false }, 0, 4, '预估'), '预估 $0.00');
});

it('formats 402 required credits and cloud adapt/batch quotes as two-decimal USD in zh and en', async () => {
  const { formatUserError } = await import('../web/src/utils/errorDisplay.ts');
  const { cloudZh } = await import('../web/src/i18n/cloud.ts');
  assert.equal(
    formatUserError('HTTP 402 Insufficient credits (Required credits: 181660)', 'zh-CN'),
    'OpenDesign 余额不足（本次需 $18.17），本次未扣费',
  );
  assert.equal(
    formatUserError('HTTP 402 Insufficient credits (Required credits: 181660)', 'en-US'),
    'Insufficient OpenDesign balance ($18.17 required, not charged)',
  );
  assert.equal(cloudZh.film.price(5, '12000', 'seedance-2.0'), 'seedance-2.0 · 5 镜 · 预计 $1.20');
  assert.equal(cloudEn.film.price(5, '12000', 'seedance-2.0'), 'seedance-2.0 · 5 shot(s) · estimated $1.20');
  assert.equal(
    cloudZh.quote('181660', '36332'),
    '生成报价 · $18.17\n重拍上限 · $3.63\n确认后将开始本批次生成。',
  );
  assert.equal(
    cloudEn.quote('181660', '36332'),
    'Generation estimate • $18.17\nRetake limit • $3.63\nConfirm to start this batch.',
  );
});

it('keeps reference assets for image targets even on a frame handle', async () => {
  const { draftImageCount } = await import('../../opentv-shared/media-estimate.ts');
  const source = makeNode('source', 'image', {
    inputAssets: ['a', 'b'].map(id => ({
      id, relativePath: id + '.png', kind: 'image', role: 'reference', name: id, createdAt: '',
    })),
  });
  const target = makeNode('target', 'image');
  const canvas = makeCanvas([source, target], [
    { id: 'e', source: source.id, target: target.id, targetHandle: 'first_frame' },
  ]);
  assert.equal(draftImageCount(target, canvas), 2);
});

it('unknown outcomes use refresh guidance, including persisted jobs from earlier workers', () => {
  for (const errorCode of [
    'GENERATION_RESULT_UNCONFIRMED', 'UPSTREAM_TASK_TIMEOUT', 'UPSTREAM_TIMEOUT', 'UPSTREAM_REQUEST_FAILED',
    'TEXT_COMPLETION_TIMEOUT', 'GENERATION_PERSIST_FAILED', 'request_state_unknown', 'INVALID_UPSTREAM_RESPONSE',
    'UPSTREAM_REQUEST_STATE_UNKNOWN', 'UPSTREAM_IDEMPOTENCY_KEY_REUSED',
    'INVALID_UPSTREAM_TASK', 'INVALID_UPSTREAM_STATUS', 'UPSTREAM_HTTP_502', 'UPSTREAM_HTTP_599',
    'UPSTREAM_HTTP_404', 'UPSTREAM_HTTP_408', 'UPSTREAM_HTTP_409', 'ORDER_NOT_FOUND_UPSTREAM',
  ]) {
    const failed = { errorCode, errorMessage: 'private diagnostics' };
    assert.equal(cloudErrorCode(failed), 'generation_result_unconfirmed', errorCode);
    assert.equal(failureMessage(failed, 'zh-CN'), '结果未确认，请先刷新查看，再决定要不要重试');
    assert.equal(failureMessage(failed, 'en-US'), 'Result not confirmed. Refresh to check before trying again.');
  }
  for (const errorCode of ['video_submission_not_found', 'order_not_found', 'UPSTREAM_HTTP_422',
    'UPSTREAM_TASK_FAILED', 'UPSTREAM_TASK_EXPIRED', 'invalid_request', 'server_busy']) {
    assert.equal(failureMessage({ errorCode }, 'zh-CN'), '生成失败，请重试', errorCode);
  }
});

it('an unconfirmed take outranks a definite failure from the same batch in either order', () => {
  const row = { projectId: 'p', canvasId: 'c', nodeId: 'image', runId: 'run', status: 'failed' as const };
  const rejected = workflowJob({ ...row, id: 'a', errorCode: 'invalid_request' });
  const unconfirmed = workflowJob({ ...row, id: 'z', errorCode: 'UPSTREAM_TASK_TIMEOUT' });
  for (const jobs of [[unconfirmed, rejected], [rejected, unconfirmed]]) {
    assert.equal([...latestNodeJobs(jobs).values()][0].id, 'z');
  }
});

it('asks users to check before retrying in all other supported locales', () => {
  const guidance = {
    'ja-JP': '再試行する前に', 'ko-KR': '다시 시도하기 전에', 'de-DE': 'bevor du es erneut versuchst',
    'es-ES': 'antes de volver a intentarlo', 'fr-FR': 'avant de réessayer', 'it-IT': 'prima di riprovare',
    'pt-BR': 'antes de tentar novamente', 'ru-RU': 'перед повторной попыткой', 'tr-TR': 'tekrar denemeden önce',
  };
  for (const locale of Object.keys(guidance) as (keyof typeof guidance)[]) {
    const message = failureMessage({ errorCode: 'UPSTREAM_TIMEOUT' }, locale);
    assert.equal(message, getTranslations(locale).cloud.confirmUncertain);
    assert.ok(message.toLowerCase().includes(guidance[locale]), locale);
  }
});

it('OPEND-9230: prefers direct USD fields, reads structured requiredUsd on 402, and clarifies text-only token billing', async () => {
  const { cloudDockLabel, formatCloudQuoteSummary } = await import('../web/src/store/cloudQuotePlan.ts');
  const { formatUserError } = await import('../web/src/utils/errorDisplay.ts');

  // Direct USD takes precedence in dock cost labels
  assert.equal(cloudDockLabel({ saved: true, credits: '0', usd: 1.25 }, undefined, 1, 'Est.'), '$1.25');
  assert.equal(cloudDockLabel({ saved: false }, undefined, 2, 'Est.', 0.08), 'Est. $0.16');

  // Structured requiredUsd on 402 error object & options (no regex on Required credits needed)
  assert.equal(
    formatUserError({ message: 'HTTP 402 Insufficient balance', requiredUsd: 18.166 }, 'zh-CN'),
    'OpenDesign 余额不足（本次需 $18.17），本次未扣费',
  );
  assert.equal(
    formatUserError({ message: 'HTTP 402', billing: { requiredUsd: 0.004 } }, 'en-US'),
    'Insufficient OpenDesign balance (<$0.01 required, not charged)',
  );
  assert.equal(
    formatUserError('HTTP 402 Insufficient balance (Required: $2.50)', 'en-US'),
    'Insufficient OpenDesign balance ($2.50 required, not charged)',
  );
  // Comma-formatted credits, comma-formatted USD, and single-decimal USD
  assert.equal(
    formatUserError('HTTP 402 Insufficient credits (Required credits: 12,345)', 'en-US'),
    'Insufficient OpenDesign balance ($1.23 required, not charged)',
  );
  assert.equal(
    formatUserError('HTTP 402 Insufficient balance (Required: $1,234.56)', 'en-US'),
    'Insufficient OpenDesign balance ($1,234.56 required, not charged)',
  );
  assert.equal(
    formatUserError('HTTP 402 Insufficient balance (Required: $1.2)', 'en-US'),
    'Insufficient OpenDesign balance ($1.20 required, not charged)',
  );
  // formatCloudQuoteError preserves requiredUsd on 402 ApiError body
  const { formatCloudQuoteError } = await import('../web/src/store/cloudQuotePlan.ts');
  const { ApiError } = await import('../web/src/api/job-poll.ts');
  assert.equal(
    formatCloudQuoteError(
      new ApiError('HTTP 402', 402, { error: 'INSUFFICIENT_BALANCE', requiredUsd: 18.166 }),
      'zh-CN',
      { changed: 'changed', failed: 'failed' },
    ),
    '可用余额不足（本次需 $18.17），本次未提交生成，请充值后重试。',
  );
  assert.equal(
    formatCloudQuoteError(
      new ApiError('HTTP 402', 402, { error: 'INSUFFICIENT_BALANCE', requiredUsd: 1.2 }),
      'en-US',
      { changed: 'changed', failed: 'failed' },
    ),
    'Insufficient balance ($1.20 required). No generation was submitted.',
  );

  // Pure-text quote summary never displays $0.00
  const textNode = makeNode('txt-1', 'text', { model: 'gemini-3.8-flash', label: '分镜脚本' });
  const imgNode = makeNode('img-1', 'image', { model: 'opendesign:nano-banana-3', label: '角色定妆' });
  const textSummaryZh = formatCloudQuoteSummary(
    { nodes: [textNode] },
    { quoteId: 'q-txt', baselineCost: '0', baselineCostUsd: 0, retakeCap: '0', retakeCapUsd: 0, usageBilledTextNodeCount: 1, pricedNodeIds: ['txt-1'] },
    { targetIds: ['txt-1'], skippedCompletedCount: 0, skippedUnpricedCount: 0 },
    'zh-CN',
  );
  assert.match(textSummaryZh, /按实际 token 用量计费/);
  assert.doesNotMatch(textSummaryZh, /\$0\.00/);

  const textSummaryEn = formatCloudQuoteSummary(
    { nodes: [textNode] },
    { quoteId: 'q-txt', baselineCost: '0', baselineCostUsd: 0, retakeCap: '0', retakeCapUsd: 0, usageBilledTextNodeCount: 1, pricedNodeIds: ['txt-1'] },
    { targetIds: ['txt-1'], skippedCompletedCount: 0, skippedUnpricedCount: 0 },
    'en-US',
  );
  assert.match(textSummaryEn, /Billed by actual token usage/);
  assert.doesNotMatch(textSummaryEn, /\$0\.00/);

  // Mixed media + text batch shows media USD + separate text token-billing note
  const mixedSummaryZh = formatCloudQuoteSummary(
    { nodes: [imgNode, textNode] },
    { quoteId: 'q-mix', baselineCost: '12000', baselineCostUsd: 1.2, retakeCap: '2400', retakeCapUsd: 0.24, usageBilledTextNodeCount: 1, pricedNodeIds: ['img-1', 'txt-1'] },
    { targetIds: ['img-1', 'txt-1'], skippedCompletedCount: 0, skippedUnpricedCount: 0 },
    'zh-CN',
  );
  assert.match(mixedSummaryZh, /预计消耗 \$1\.20/);
  assert.match(mixedSummaryZh, /重拍上限：\$0\.24/);
  assert.match(mixedSummaryZh, /另含 1 个文本节点，将按实际 token 用量单独计费/);
});
