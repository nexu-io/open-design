import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Pool, PoolClient, QueryResult } from 'pg';
import {
  INTERNAL_SERVICE_TOKEN_HEADER,
  type TvCanvasGraphDocument,
  type TvInternalEditorStitchResponse,
  type TvInternalQuoteCard,
} from '../../../../../packages/opentv-contracts/index.ts';
import type { Transport } from '../workers/gen/queue.ts';
import type { MediaJob } from '../workers/media/jobs.ts';
import { internalSuperAgentRoutes } from './internal.ts';

type StitchMediaJob = Extract<MediaJob, { clips: string[] }>;

interface StoredJob {
  workspaceId: string;
  jobId: string;
  runId: string;
  projectId: string;
  canvasId: string;
  nodeId: string;
  status: string;
  revision?: string;
  errorCode?: string | null;
  errorMessage?: string | null;
}

interface StitchHarnessOptions {
  graph: TvCanvasGraphDocument;
  revision?: string;
  storedAssetIds?: string[];
  existingMaxOrderSeq?: string;
  existingJobs?: StoredJob[];
  enqueueMediaImpl?: (job: MediaJob) => Promise<void>;
  omitBus?: boolean;
}

function createStitchTestHarness(options: StitchHarnessOptions) {
  const token = 't'.repeat(32);
  const wsId = 'ws-8760';
  const projectId = 'proj-8760';
  const canvasId = 'canvas-8760';
  let revision = options.revision ?? '12';
  let graph = structuredClone(options.graph);
  const storedAssetSet = new Set(options.storedAssetIds ?? []);
  const runs = new Map<
    string,
    {
      workspaceId: string;
      projectId: string;
      canvasId: string;
      runId: string;
      revision: string;
      status: string;
      createdSeq: number;
    }
  >();
  let nextRunSeq = 1;
  const jobs: StoredJob[] = structuredClone(options.existingJobs ?? []);
  for (const job of jobs) {
    if (!runs.has(job.runId)) {
      runs.set(job.runId, {
        workspaceId: job.workspaceId,
        projectId: job.projectId,
        canvasId: job.canvasId,
        runId: job.runId,
        revision: job.revision ?? revision,
        status: job.status === 'failed' ? 'failed' : 'running',
        createdSeq: nextRunSeq++,
      });
    }
  }

  let estimateCalls = 0;
  const enqueuedMedia: MediaJob[] = [];
  const publishedEvents: Array<{ channel: string; payload: Record<string, unknown> }> = [];
  const canvasLockSqls: string[] = [];

  // Simulate PostgreSQL row-level FOR UPDATE lock serialization on tv_canvases across concurrent transactions.
  let lockChain: Promise<void> = Promise.resolve();
  const acquireRowLock = (): Promise<() => void> => {
    let release!: () => void;
    const prev = lockChain;
    lockChain = new Promise<void>(resolve => {
      release = resolve;
    });
    return prev.then(() => release);
  };

  const makeClientQuery = () => {
    let releaseLock: (() => void) | undefined;
    return async (sql: string, params?: unknown[]): Promise<QueryResult> => {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      if (/^BEGIN$/i.test(normalized)) {
        return { rows: [], rowCount: 0 } as unknown as QueryResult;
      }
      if (/^(COMMIT|ROLLBACK)$/i.test(normalized)) {
        if (releaseLock) {
          const fn = releaseLock;
          releaseLock = undefined;
          fn();
        }
        return { rows: [], rowCount: 0 } as unknown as QueryResult;
      }
      if (/FROM tv_projects/i.test(normalized)) {
        return {
          rows: [{ visibility: 'workspace', owner_member_id: 'm-1', title: 'Short Drama 8760' }],
          rowCount: 1,
        } as unknown as QueryResult;
      }
      if (/UPDATE tv_canvases SET graph/i.test(normalized)) {
        const nextGraphJson = params?.[3] as string;
        const expectedRev = String(params?.[4] ?? '');
        if (expectedRev !== revision) {
          return { rows: [], rowCount: 0 } as unknown as QueryResult;
        }
        graph = JSON.parse(nextGraphJson) as TvCanvasGraphDocument;
        revision = String(BigInt(revision) + 1n);
        return { rows: [{ revision }], rowCount: 1 } as unknown as QueryResult;
      }
      if (/FROM tv_canvases/i.test(normalized)) {
        if (/FOR (UPDATE|SHARE)/i.test(normalized)) {
          canvasLockSqls.push(normalized);
          if (/FOR UPDATE/i.test(normalized) && !releaseLock) {
            releaseLock = await acquireRowLock();
          }
        }
        // Yield a microtask so concurrent requests genuinely interleave if unserialized.
        await Promise.resolve();
        return {
          rows: [{ canvas_id: canvasId, graph, graph_text: JSON.stringify(graph), node_positions: null, revision }],
          rowCount: 1,
        } as unknown as QueryResult;
      }
      if (/SELECT DISTINCT j\.node_id FROM tv_jobs/i.test(normalized)) {
        const activeNodes = [...new Set(jobs.filter(j => ['queued', 'running'].includes(j.status)).map(j => j.nodeId))];
        return { rows: activeNodes.map(node_id => ({ node_id })), rowCount: activeNodes.length } as unknown as QueryResult;
      }
      if (/SELECT j\.job_id, j\.run_id, j\.node_id, j\.status, r\.run_id AS attempt_run_id, r\.revision::text AS revision FROM tv_dag_runs r LEFT JOIN tv_jobs j/i.test(normalized)) {
        const [ws, baseRunId, proj, canv, likePattern] = params as [string, string, string, string, string];
        const likePrefix = likePattern.endsWith('%') ? likePattern.slice(0, -1) : likePattern;
        const matchedRuns = [...runs.values()].filter(
          run =>
            run.workspaceId === ws
            && run.projectId === proj
            && run.canvasId === canv
            && (run.runId === baseRunId || run.runId.startsWith(likePrefix)),
        );
        const rows: Array<{
          job_id: string | null;
          run_id: string | null;
          node_id: string | null;
          status: string | null;
          attempt_run_id: string;
          revision: string;
        }> = [];
        for (const run of matchedRuns) {
          const matchedJobs = jobs.filter(
            j => j.workspaceId === ws && j.runId === run.runId && j.projectId === proj && j.canvasId === canv,
          );
          if (matchedJobs.length === 0) {
            rows.push({
              job_id: null,
              run_id: null,
              node_id: null,
              status: null,
              attempt_run_id: run.runId,
              revision: run.revision,
            });
          } else {
            for (const j of matchedJobs) {
              rows.push({
                job_id: j.jobId,
                run_id: j.runId,
                node_id: j.nodeId,
                status: j.status,
                attempt_run_id: run.runId,
                revision: run.revision,
              });
            }
          }
        }
        rows.sort((a, b) => {
          if (a.node_id === null && b.node_id !== null) return 1;
          if (a.node_id !== null && b.node_id === null) return -1;
          const nodeCmp = (a.node_id ?? '').localeCompare(b.node_id ?? '');
          if (nodeCmp !== 0) return nodeCmp;
          if (a.job_id === null && b.job_id !== null) return 1;
          if (a.job_id !== null && b.job_id === null) return -1;
          return (a.job_id ?? '').localeCompare(b.job_id ?? '');
        });
        return { rows, rowCount: rows.length } as unknown as QueryResult;
      }
      if (/SELECT asset_id FROM tv_project_assets/i.test(normalized)) {
        const reqIds = (params?.[2] as string[] | undefined) ?? [];
        const matched = reqIds.filter(id => storedAssetSet.has(id));
        return { rows: matched.map(asset_id => ({ asset_id })), rowCount: matched.length } as unknown as QueryResult;
      }
      if (/SELECT j\.job_id, j\.run_id, j\.node_id, j\.status FROM tv_jobs j/i.test(normalized)) {
        const [, proj, canv, targetIds, reqRevision] = params as [string, string, string, string[], string | undefined];
        const targetSet = new Set(targetIds);
        const activeOnly = /AND j\.status IN \('queued', 'submitting', 'running', 'cancelling'\)/i.test(normalized);
        const statusRank = (s: string) =>
          ['queued', 'submitting', 'running', 'cancelling'].includes(s) ? 0 : s === 'succeeded' ? 1 : 2;
        const matched = jobs
          .filter(j => {
            if (j.projectId !== proj || j.canvasId !== canv || !targetSet.has(j.nodeId)) return false;
            const jobRev = runs.get(j.runId)?.revision ?? j.revision ?? revision;
            if (reqRevision !== undefined && String(jobRev) !== String(reqRevision)) return false;
            if (activeOnly && !['queued', 'submitting', 'running', 'cancelling'].includes(j.status)) return false;
            return true;
          })
          .sort(
            (a, b) =>
              statusRank(a.status) - statusRank(b.status)
              || (runs.get(b.runId)?.createdSeq ?? 0) - (runs.get(a.runId)?.createdSeq ?? 0)
              || a.jobId.localeCompare(b.jobId),
          );
        return {
          rows: matched.map(j => ({ job_id: j.jobId, run_id: j.runId, node_id: j.nodeId, status: j.status })),
          rowCount: matched.length,
        } as unknown as QueryResult;
      }
      if (/COALESCE\(max\(o\.order_seq\), 0\)/i.test(normalized)) {
        return { rows: [{ seq: options.existingMaxOrderSeq ?? '0' }], rowCount: 1 } as unknown as QueryResult;
      }
      if (/INSERT INTO tv_dag_runs/i.test(normalized)) {
        const [workspaceId, proj, canv, runId, rev] = params as [string, string, string, string, string];
        if (!runs.has(runId)) {
          runs.set(runId, {
            workspaceId,
            projectId: proj,
            canvasId: canv,
            runId,
            revision: String(rev),
            status: 'running',
            createdSeq: nextRunSeq++,
          });
          return { rows: [], rowCount: 1 } as unknown as QueryResult;
        }
        if (/ON CONFLICT \(workspace_id, run_id\) DO UPDATE/i.test(normalized) && !jobs.some(j => j.runId === runId)) {
          const existing = runs.get(runId)!;
          existing.revision = String(rev);
          return { rows: [], rowCount: 1 } as unknown as QueryResult;
        }
        return { rows: [], rowCount: 0 } as unknown as QueryResult;
      }
      if (/INSERT INTO tv_jobs/i.test(normalized)) {
        const [workspaceId, jobId, runId, nodeId] = params as [string, string, string, string];
        const runRev = runs.get(runId)?.revision ?? revision;
        jobs.push({ workspaceId, jobId, runId, projectId, canvasId, nodeId, status: 'queued', revision: runRev });
        return { rows: [], rowCount: 1 } as unknown as QueryResult;
      }
      if (/UPDATE tv_jobs SET status = 'failed'/i.test(normalized)) {
        const [, failedIds, errMsg] = params as [string, string[], string];
        const failedSet = new Set(failedIds);
        let count = 0;
        for (const job of jobs) {
          if (failedSet.has(job.jobId) && job.status === 'queued') {
            job.status = 'failed';
            job.errorCode = 'MEDIA_STITCH_ENQUEUE_FAILED';
            job.errorMessage = errMsg;
            count += 1;
          }
        }
        return { rows: [], rowCount: count } as unknown as QueryResult;
      }
      if (/SELECT j\.job_id AS id, j\.run_id AS "runId"/i.test(normalized) && /j\.job_id = ANY\(\$2::text\[\]\)/i.test(normalized)) {
        const [ws, jobIds] = params as [string, string[]];
        const idSet = new Set(jobIds);
        const matched = jobs
          .filter(j => j.workspaceId === ws && idSet.has(j.jobId))
          .map(j => ({
            id: j.jobId,
            runId: j.runId,
            projectId: j.projectId,
            runCreatedAt: new Date(1_700_000_000_000 + (runs.get(j.runId)?.createdSeq ?? 0) * 1000).toISOString(),
            canvasId: j.canvasId,
            nodeId: j.nodeId,
            status: j.status,
            errorCode: j.errorCode ?? null,
            errorMessage: j.errorMessage ?? null,
          }));
        return { rows: matched, rowCount: matched.length } as unknown as QueryResult;
      }
      if (/UPDATE tv_dag_runs r SET status = CASE/i.test(normalized)) {
        const [, runId] = params as [string, string];
        const run = runs.get(runId);
        if (run) {
          const runJobs = jobs.filter(j => j.runId === runId);
          if (runJobs.some(j => ['queued', 'submitting', 'running', 'cancelling'].includes(j.status))) {
            run.status = 'running';
          } else if (runJobs.some(j => j.status === 'failed')) {
            run.status = 'failed';
          }
        }
        return { rows: [], rowCount: run ? 1 : 0 } as unknown as QueryResult;
      }
      return { rows: [], rowCount: 0 } as unknown as QueryResult;
    };
  };

  const poolQuery = makeClientQuery();
  const db = {
    query: poolQuery,
    connect: async () =>
      ({
        query: makeClientQuery(),
        release() {},
      }) as unknown as PoolClient,
  } as unknown as Pool;

  const bus = options.omitBus
    ? undefined
    : ({
        client: {
          publish: async (ch: string, raw: string) => {
            publishedEvents.push({ channel: ch, payload: JSON.parse(raw) as Record<string, unknown> });
            return 1;
          },
        },
        enqueueMedia: async (job: MediaJob) => {
          if (options.enqueueMediaImpl) {
            await options.enqueueMediaImpl(job);
          }
          enqueuedMedia.push(job);
        },
      } as unknown as Transport);

  const app = internalSuperAgentRoutes(db, token, {
    ...(bus ? { bus } : {}),
    estimateNodeCredits: async () => {
      estimateCalls += 1;
      return 5143n;
    },
  });

  const headers = (overrides: Record<string, string> = {}) => ({
    [INTERNAL_SERVICE_TOKEN_HEADER]: token,
    'Content-Type': 'application/json',
    'x-od-workspace-id': wsId,
    'x-od-member-id': 'm-1',
    'x-od-member-role': 'editor',
    'x-od-writable': '1',
    ...overrides,
  });

  return {
    app,
    wsId,
    projectId,
    canvasId,
    getRevision: () => revision,
    setRevision: (nextRev: string) => {
      revision = nextRev;
    },
    getGraph: () => graph,
    headers,
    jobs,
    runs,
    enqueuedMedia,
    publishedEvents,
    canvasLockSqls,
    getEstimateCalls: () => estimateCalls,
  };
}

/**
 * Mirrors the real OPEND-8760 production canvas:
 * 36 completed paid nodes (12 image + 12 video + 12 audio across 2 episodes)
 * wired into two final editor nodes (`ed_ep1`, `ed_ep2`).
 */
function build36NodeCompletedCanvas(): { graph: TvCanvasGraphDocument; storedAssetIds: string[] } {
  const nodes: TvCanvasGraphDocument['nodes'] = [
    {
      id: 'ed_ep1',
      type: 'editor',
      position: { x: 1200, y: 100 },
      data: {
        label: 'Episode 1 Final Cut',
        activeOrderSeq: 10,
        subtitles: [{ startSec: 0, endSec: 2.5, text: 'Episode 1 opening line' }],
      },
    },
    {
      id: 'ed_ep2',
      type: 'editor',
      position: { x: 1200, y: 500 },
      data: {
        label: 'Episode 2 Final Cut',
        activeOrderSeq: 7,
        burnSubtitles: false,
        subtitles: [{ startSec: 0, endSec: 3, text: 'Should not burn when burnSubtitles=false' }],
      },
    },
  ];
  const edges: TvCanvasGraphDocument['edges'] = [];
  const storedAssetIds: string[] = [];

  for (const ep of [1, 2]) {
    const editorId = `ed_ep${ep}`;
    for (let s = 1; s <= 6; s += 1) {
      const imgId = `img_ep${ep}_s${s}`;
      const vidId = `vid_ep${ep}_s${s}`;
      const audId = `aud_ep${ep}_s${s}`;
      const imgAsset = `asset-img-ep${ep}-s${s}`;
      const vidAsset = `asset-vid-ep${ep}-s${s}`;
      const audAsset = `asset-aud-ep${ep}-s${s}`;
      storedAssetIds.push(imgAsset, vidAsset, audAsset);
      nodes.push(
        {
          id: imgId,
          type: 'image',
          position: { x: 100, y: ep * 400 + s * 40 },
          data: {
            label: `Ep${ep} KF ${s}`,
            model: 'nano-banana-3',
            status: 'completed',
            outputAssets: [{ id: imgAsset, kind: 'image', relativePath: `${imgAsset}.png` }],
          },
        },
        {
          id: vidId,
          type: 'video',
          position: { x: 500, y: ep * 400 + s * 40 },
          data: {
            label: `Ep${ep} Shot ${s}`,
            shotIndex: s,
            model: 'happywan',
            status: 'completed',
            outputAssets: [{ id: vidAsset, kind: 'video', relativePath: `${vidAsset}.mp4` }],
          },
        },
        {
          id: audId,
          type: 'audio',
          position: { x: 850, y: ep * 400 + s * 40 },
          data: {
            label: `Ep${ep} VO ${s}`,
            shotIndex: s,
            model: 'byteplus-tts',
            status: 'completed',
            outputAssets: [{ id: audAsset, kind: 'audio', relativePath: `${audAsset}.mp3` }],
          },
        },
      );
      edges.push(
        { id: `e-img-vid-${ep}-${s}`, source: imgId, target: vidId, targetHandle: 'first_frame' },
        { id: `e-vid-ed-${ep}-${s}`, source: vidId, target: editorId },
        { id: `e-aud-ed-${ep}-${s}`, source: audId, target: editorId },
      );
    }
  }

  return { graph: { aspectRatio: '9:16', nodes, edges }, storedAssetIds };
}

describe('OPEND-8760 + OPEND-8745 Unified 0-Credit Editor Stitch & Quote Preview Routes', () => {
  it('quotes editor-only nodeIds and stage="stitch" at 0 credits without billing 36 completed paid nodes', async () => {
    const { graph, storedAssetIds } = build36NodeCompletedCanvas();
    const h = createStitchTestHarness({ graph, storedAssetIds });

    // Path 1: Quoting explicit editor nodes ed_ep1 + ed_ep2 -> 200 editorOnly=true, baselineCost="0", 0 estimate calls
    const res1 = await h.app.request(`/projects/${h.projectId}/quotes/preview`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        expectedRevision: h.getRevision(),
        batchId: 'stage-stitch',
        nodeIds: ['ed_ep1', 'ed_ep2'],
      }),
    });
    assert.equal(res1.status, 200);
    const card1 = (await res1.json()) as TvInternalQuoteCard;
    assert.equal(card1.editorOnly, true);
    assert.equal(card1.baselineCost, '0');
    assert.equal(card1.retakeCap, '0');
    assert.deepEqual(card1.pricedNodeIds, []);
    assert.deepEqual(card1.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.equal(h.getEstimateCalls(), 0, 'Must call estimateCredits 0 times for pure editor preview');

    // Path 3: stage="stitch" with omitted nodeIds -> 200 editorOnly=true, 0 estimate calls (never re-quotes 36 paid nodes!)
    const res3 = await h.app.request(`/projects/${h.projectId}/quotes/preview`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        expectedRevision: h.getRevision(),
        batchId: 'stage-stitch',
        stage: 'stitch',
      }),
    });
    assert.equal(res3.status, 200);
    const card3 = (await res3.json()) as TvInternalQuoteCard;
    assert.equal(card3.editorOnly, true);
    assert.equal(card3.baselineCost, '0');
    assert.deepEqual(card3.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.equal(h.getEstimateCalls(), 0);

    // Mixed batch ['vid_ep1_s1', 'ed_ep1'] MUST still price paid video node normally!
    const resMixed = await h.app.request(`/projects/${h.projectId}/quotes/preview`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        expectedRevision: h.getRevision(),
        batchId: 'stage-mixed',
        nodeIds: ['vid_ep1_s1', 'ed_ep1'],
      }),
    });
    assert.equal(resMixed.status, 200);
    const cardMixed = (await resMixed.json()) as TvInternalQuoteCard;
    assert.notEqual(cardMixed.editorOnly, true);
    assert.equal(cardMixed.baselineCost, '5143');
    assert.deepEqual(cardMixed.pricedNodeIds, ['vid_ep1_s1']);
    assert.equal(h.getEstimateCalls(), 1);

    // Full-canvas quote when all 36 paid nodes are completed sets alreadyCovered=true AND attaches readyEditorNodeIds
    const resCovered = await h.app.request(`/projects/${h.projectId}/quotes/preview`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        expectedRevision: h.getRevision(),
        batchId: 'stage-default',
      }),
    });
    assert.equal(resCovered.status, 200);
    const cardCovered = (await resCovered.json()) as TvInternalQuoteCard;
    assert.equal(cardCovered.alreadyCovered, true);
    assert.deepEqual(cardCovered.readyEditorNodeIds, ['ed_ep1', 'ed_ep2']);
  });

  it('rejects stage="stitch" quote preview when canvas has 0 editors or only disconnected editors', async () => {
    const noEditorHarness = createStitchTestHarness({
      graph: {
        nodes: [{ id: 'vid_1', type: 'video', data: { model: 'happywan', status: 'completed' } }],
        edges: [],
      },
    });
    const res0 = await noEditorHarness.app.request(`/projects/${noEditorHarness.projectId}/quotes/preview`, {
      method: 'POST',
      headers: noEditorHarness.headers(),
      body: JSON.stringify({
        workspaceId: noEditorHarness.wsId,
        memberId: 'm-1',
        projectId: noEditorHarness.projectId,
        canvasId: noEditorHarness.canvasId,
        expectedRevision: noEditorHarness.getRevision(),
        batchId: 'stage-stitch',
        stage: 'stitch',
      }),
    });
    assert.equal(res0.status, 400);
    assert.equal((await res0.json()).error, 'NO_EDITOR_NODE');

    const disconnectedHarness = createStitchTestHarness({
      graph: {
        nodes: [{ id: 'ed_lonely', type: 'editor', data: { label: 'Disconnected' } }],
        edges: [],
      },
    });
    const resDis = await disconnectedHarness.app.request(`/projects/${disconnectedHarness.projectId}/quotes/preview`, {
      method: 'POST',
      headers: disconnectedHarness.headers(),
      body: JSON.stringify({
        workspaceId: disconnectedHarness.wsId,
        memberId: 'm-1',
        projectId: disconnectedHarness.projectId,
        canvasId: disconnectedHarness.canvasId,
        expectedRevision: disconnectedHarness.getRevision(),
        batchId: 'stage-stitch',
        nodeId: 'ed_lonely',
      }),
    });
    assert.equal(resDis.status, 400);
    assert.equal((await resDis.json()).error, 'EDITOR_NO_VIDEO_CLIPS');
  });

  it('dispatches multi-editor & single-editor stitch on POST /canvas/stitch with monotonic orderSeq, subtitles, idempotency, active dedup, and #1802 auto-edit packaging', async () => {
    const { graph, storedAssetIds } = build36NodeCompletedCanvas();
    const h = createStitchTestHarness({ graph, storedAssetIds, existingMaxOrderSeq: '8' });

    // 1. Multi-editor stitch (omitted nodeIds -> discovers ed_ep1 + ed_ep2)
    const res = await h.app.request(`/projects/${h.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        requestId: 'req-stitch-both',
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        expectedRevision: h.getRevision(),
      }),
    });
    assert.equal(res.status, 202);
    const body = (await res.json()) as TvInternalEditorStitchResponse;
    assert.equal(body.zeroCredit, true);
    assert.equal(body.costCredits, '0');
    assert.equal(body.stage, 'stitch');
    assert.deepEqual(body.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.equal(body.jobIds?.length, 2);
    assert.equal(body.jobs?.every(j => j.reused === false), true);
    assert.equal(h.enqueuedMedia.length, 2);
    assert.equal(h.getEstimateCalls(), 0);

    const ep1Job = h.enqueuedMedia.find((j): j is StitchMediaJob => j.kind === 'stitch' && j.nodeId === 'ed_ep1');
    const ep2Job = h.enqueuedMedia.find((j): j is StitchMediaJob => j.kind === 'stitch' && j.nodeId === 'ed_ep2');
    assert.ok(ep1Job && ep2Job);
    assert.equal(ep1Job.writeToCanvas, true);
    // Monotonic orderSeq strictly above max(tv_video_orders=8, ed_ep1.activeOrderSeq=10, ed_ep2.activeOrderSeq=7) => 11, 12
    assert.equal(ep1Job.orderSeq, '11');
    assert.equal(ep2Job.orderSeq, '12');
    assert.deepEqual(ep1Job.clips, [
      'asset-vid-ep1-s1',
      'asset-vid-ep1-s2',
      'asset-vid-ep1-s3',
      'asset-vid-ep1-s4',
      'asset-vid-ep1-s5',
      'asset-vid-ep1-s6',
    ]);
    assert.equal(ep1Job.audio?.length, 6);
    assert.equal(ep1Job.audioTracks?.length, 6);
    assert.deepEqual(ep1Job.subtitles, [{ start: 0, end: 2500, text: 'Episode 1 opening line' }]);
    assert.deepEqual(ep2Job.subtitles, [], 'burnSubtitles=false on ed_ep2 must suppress subtitle burning');
    assert.equal(h.publishedEvents.length, 2);

    // 2. Active requestId replay -> returns exact existing jobs with reused=true, 0 new enqueues
    const replayRes = await h.app.request(`/projects/${h.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        requestId: 'req-stitch-both',
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        expectedRevision: h.getRevision(),
      }),
    });
    assert.equal(replayRes.status, 202);
    const replayBody = (await replayRes.json()) as TvInternalEditorStitchResponse;
    assert.equal(replayBody.executedRunId, body.executedRunId);
    assert.equal(replayBody.jobs?.every(j => j.reused === true), true);
    assert.equal(h.enqueuedMedia.length, 2);

    // 3. Per-editor active dedup: mark ed_ep2 succeeded while ed_ep1 is still queued -> reuses ed_ep1, enqueues fresh ed_ep2
    const ep2Stored = h.jobs.find(j => j.nodeId === 'ed_ep2')!;
    ep2Stored.status = 'succeeded';
    const partialRes = await h.app.request(`/projects/${h.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        nodeIds: ['ed_ep1', 'ed_ep2'],
      }),
    });
    assert.equal(partialRes.status, 202);
    const partialBody = (await partialRes.json()) as TvInternalEditorStitchResponse;
    assert.equal(partialBody.jobs?.find(j => j.nodeId === 'ed_ep1')?.reused, true);
    assert.equal(partialBody.jobs?.find(j => j.nodeId === 'ed_ep2')?.reused, false);
    assert.equal(h.enqueuedMedia.length, 3);

    // 4. OPEND-8745 single-editor auto-edit with editorTimeline, packaging, subtitles, fps -> bumps revision + persists graph + dispatches!
    const prevRev = h.getRevision();
    const autoEditRes = await h.app.request(`/projects/${h.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        nodeId: 'ed_ep1',
        expectedRevision: prevRev,
        editorTimeline: {
          fps: 24,
          keepClipAudio: false,
          clips: [{ track: 'video', sourceNodeId: 'vid_ep1_s1', startSec: 0 }],
        },
        packaging: {
          duckBgm: true,
          targetLufs: -14,
          titleCard: { title: 'Ep1 Title', style: 'guofeng' },
        },
        subtitles: [{ startSec: 0.5, endSec: 2.0, text: 'Opening subtitle' }],
      }),
    });
    assert.equal(autoEditRes.status, 202);
    const autoEditBody = (await autoEditRes.json()) as TvInternalEditorStitchResponse;
    assert.equal(autoEditBody.revision, String(BigInt(prevRev) + 1n));
    assert.equal(autoEditBody.nodeId, 'ed_ep1');
    assert.equal(autoEditBody.zeroCredit, true);
    assert.equal(h.enqueuedMedia.length, 4);
    const autoEditJob = h.enqueuedMedia[3] as StitchMediaJob;
    assert.deepEqual(autoEditJob.clips, ['asset-vid-ep1-s1']);
    assert.equal(autoEditJob.packaging?.duckBgm, true);
    assert.equal(autoEditJob.packaging?.fps, 24);
    assert.equal(autoEditJob.subtitles?.[0]?.text, 'Opening subtitle');
    assert.ok(h.publishedEvents.some(e => e.payload.type === 'canvas:updated'));
  });

  it('BLOCKER 2 FIX: retries a transiently failed or cancelled stitch cleanly on the SAME canvas revision without replaying the dead job', async () => {
    const { graph, storedAssetIds } = build36NodeCompletedCanvas();
    const h = createStitchTestHarness({ graph, storedAssetIds });

    // Initial stitch with explicit requestId
    const firstRes = await h.app.request(`/projects/${h.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        requestId: 'req-retry-after-fail',
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        nodeId: 'ed_ep1',
        expectedRevision: h.getRevision(),
      }),
    });
    assert.equal(firstRes.status, 202);
    const firstBody = (await firstRes.json()) as TvInternalEditorStitchResponse;
    assert.equal(h.enqueuedMedia.length, 1);

    // Simulate transient FFmpeg worker crash -> job transitions to 'failed' (canvas revision UNCHANGED!)
    const firstJob = h.jobs.find(j => j.jobId === firstBody.jobId)!;
    firstJob.status = 'failed';
    firstJob.errorCode = 'FFMPEG_TRANSIENT';

    // Retry with the EXACT same requestId AND same canvas revision -> MUST mint fresh runId & enqueue fresh job!
    const retryRes = await h.app.request(`/projects/${h.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        requestId: 'req-retry-after-fail',
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        nodeId: 'ed_ep1',
        expectedRevision: h.getRevision(),
      }),
    });
    assert.equal(retryRes.status, 202);
    const retryBody = (await retryRes.json()) as TvInternalEditorStitchResponse;
    assert.notEqual(retryBody.jobId, firstBody.jobId, 'Retry must NOT replay dead failed jobId');
    assert.notEqual(retryBody.runId, firstBody.runId, 'Retry must mint a fresh runId');
    assert.equal(retryBody.status, 'queued');
    assert.equal(retryBody.jobs?.[0]?.reused, false);
    assert.equal(h.enqueuedMedia.length, 2, 'Retry must actually enqueue a fresh MediaJob');

    // Simulate cancelled job with omitted requestId -> retrying on same revision ALSO enqueues fresh job!
    h.jobs.find(j => j.jobId === retryBody.jobId)!.status = 'cancelled';
    const retryAfterCancel = await h.app.request(`/projects/${h.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        nodeId: 'ed_ep1',
        expectedRevision: h.getRevision(),
      }),
    });
    assert.equal(retryAfterCancel.status, 202);
    const cancelRetryBody = (await retryAfterCancel.json()) as TvInternalEditorStitchResponse;
    assert.notEqual(cancelRetryBody.jobId, retryBody.jobId);
    assert.equal(h.enqueuedMedia.length, 3);
  });

  it('isolates partial enqueueMedia failure strictly to un-enqueued editors without failing already-enqueued jobs', async () => {
    const { graph, storedAssetIds } = build36NodeCompletedCanvas();
    let enqueueAttempt = 0;
    const h = createStitchTestHarness({
      graph,
      storedAssetIds,
      enqueueMediaImpl: async () => {
        enqueueAttempt += 1;
        if (enqueueAttempt === 2) {
          throw new Error('Redis stream temporarily unavailable');
        }
      },
    });

    const res = await h.app.request(`/projects/${h.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        requestId: 'req-partial-fail',
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        nodeIds: ['ed_ep1', 'ed_ep2'],
      }),
    });
    assert.equal(res.status, 503);
    const body = (await res.json()) as { error: string; enqueuedJobIds: string[]; failedJobIds: string[] };
    assert.equal(body.error, 'MEDIA_STITCH_ENQUEUE_FAILED');
    assert.equal(body.enqueuedJobIds.length, 1);
    assert.equal(body.failedJobIds.length, 1);

    const ep1Stored = h.jobs.find(j => j.nodeId === 'ed_ep1')!;
    const ep2Stored = h.jobs.find(j => j.nodeId === 'ed_ep2')!;
    assert.equal(ep1Stored.status, 'queued', 'Already-enqueued ed_ep1 job must stay queued');
    assert.equal(ep2Stored.status, 'failed', 'Un-enqueued ed_ep2 job must be marked failed');
    const run = [...h.runs.values()][0];
    assert.equal(run?.status, 'running', 'Run stays running because ed_ep1 is still queued');
  });

  it('fails fast on missing upstream clips/assets, >64 clips, >32 audio tracks, output slot writes, and revision conflict', async () => {
    // Missing upstream output on ed_ep2 while ed_ep1 is ready -> 409 EDITOR_UPSTREAM_MEDIA_NOT_READY
    const { graph, storedAssetIds } = build36NodeCompletedCanvas();
    const vidEp2S1 = graph.nodes.find(n => n.id === 'vid_ep2_s1')!;
    delete (vidEp2S1.data as Record<string, unknown>).outputAssets;
    const hMissing = createStitchTestHarness({ graph, storedAssetIds });

    const resMissing = await hMissing.app.request(`/projects/${hMissing.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hMissing.headers(),
      body: JSON.stringify({
        workspaceId: hMissing.wsId,
        memberId: 'm-1',
        projectId: hMissing.projectId,
        canvasId: hMissing.canvasId,
      }),
    });
    assert.equal(resMissing.status, 409);
    const missingBody = (await resMissing.json()) as {
      error: string;
      missingUpstreamByEditor: Record<string, { missingVideoNodeIds?: string[] }>;
      readyEditorNodeIds: string[];
    };
    assert.equal(missingBody.error, 'EDITOR_UPSTREAM_MEDIA_NOT_READY');
    assert.deepEqual(missingBody.missingUpstreamByEditor.ed_ep2?.missingVideoNodeIds, ['vid_ep2_s1']);
    assert.deepEqual(missingBody.readyEditorNodeIds, ['ed_ep1']);
    assert.equal(hMissing.enqueuedMedia.length, 0);

    // Revision conflict -> 409 REVISION_CONFLICT
    const resRev = await hMissing.app.request(`/projects/${hMissing.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hMissing.headers(),
      body: JSON.stringify({
        workspaceId: hMissing.wsId,
        memberId: 'm-1',
        projectId: hMissing.projectId,
        canvasId: hMissing.canvasId,
        expectedRevision: '999',
        nodeId: 'ed_ep1',
      }),
    });
    assert.equal(resRev.status, 409);
    assert.equal((await resRev.json()).error, 'REVISION_CONFLICT');

    // Forbidden output slot write inside editorTimeline -> 400 TV_OUTPUT_SLOT_WRITE_FORBIDDEN
    const resForbiddenSlot = await hMissing.app.request(`/projects/${hMissing.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hMissing.headers(),
      body: JSON.stringify({
        workspaceId: hMissing.wsId,
        memberId: 'm-1',
        projectId: hMissing.projectId,
        canvasId: hMissing.canvasId,
        nodeId: 'ed_ep1',
        editorTimeline: { outputAssets: [{ id: 'fake' }] },
      }),
    });
    assert.equal(resForbiddenSlot.status, 400);
    assert.equal((await resForbiddenSlot.json()).error, 'TV_OUTPUT_SLOT_WRITE_FORBIDDEN');

    // >64 video clips -> 400 EDITOR_TOO_MANY_CLIPS
    const bigNodes: TvCanvasGraphDocument['nodes'] = [{ id: 'ed_big', type: 'editor', data: { label: 'Big' } }];
    const bigEdges: TvCanvasGraphDocument['edges'] = [];
    const bigAssets: string[] = [];
    for (let i = 1; i <= 65; i += 1) {
      const id = `v_${i}`;
      const asset = `a_${i}`;
      bigAssets.push(asset);
      bigNodes.push({ id, type: 'video', data: { model: 'happywan', outputAssets: [{ id: asset, kind: 'video' }] } });
      bigEdges.push({ id: `e_${i}`, source: id, target: 'ed_big' });
    }
    const hBig = createStitchTestHarness({ graph: { nodes: bigNodes, edges: bigEdges }, storedAssetIds: bigAssets });
    const resBig = await hBig.app.request(`/projects/${hBig.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hBig.headers(),
      body: JSON.stringify({
        workspaceId: hBig.wsId,
        memberId: 'm-1',
        projectId: hBig.projectId,
        canvasId: hBig.canvasId,
        nodeId: 'ed_big',
      }),
    });
    assert.equal(resBig.status, 400);
    assert.equal((await resBig.json()).error, 'EDITOR_TOO_MANY_CLIPS');

    // >32 audio tracks -> 400 EDITOR_TOO_MANY_AUDIO_TRACKS
    const audioNodes: TvCanvasGraphDocument['nodes'] = [
      { id: 'ed_aud', type: 'editor', data: { label: 'Audio' } },
      { id: 'v_1', type: 'video', data: { model: 'happywan', outputAssets: [{ id: 'a_v1', kind: 'video' }] } },
    ];
    const audioEdges: TvCanvasGraphDocument['edges'] = [{ id: 'ev1', source: 'v_1', target: 'ed_aud' }];
    const audioAssets = ['a_v1'];
    for (let i = 1; i <= 33; i += 1) {
      const id = `aud_${i}`;
      const asset = `a_aud_${i}`;
      audioAssets.push(asset);
      audioNodes.push({ id, type: 'audio', data: { model: 'tts', outputAssets: [{ id: asset, kind: 'audio' }] } });
      audioEdges.push({ id: `ea_${i}`, source: id, target: 'ed_aud' });
    }
    const hAud = createStitchTestHarness({ graph: { nodes: audioNodes, edges: audioEdges }, storedAssetIds: audioAssets });
    const resAud = await hAud.app.request(`/projects/${hAud.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hAud.headers(),
      body: JSON.stringify({
        workspaceId: hAud.wsId,
        memberId: 'm-1',
        projectId: hAud.projectId,
        canvasId: hAud.canvasId,
        nodeId: 'ed_aud',
      }),
    });
    assert.equal(resAud.status, 400);
    assert.equal((await resAud.json()).error, 'EDITOR_TOO_MANY_AUDIO_TRACKS');
  });

  it('HARD SECURITY GUARD: rejects ANY billable, mixed, disguised, read-only, or invalid node on POST /canvas/stitch with 0 enqueues and 0 paid calls', async () => {
    const { graph, storedAssetIds } = build36NodeCompletedCanvas();
    graph.nodes.push(
      { id: 'mesh_3d', type: '3d', data: { label: 'Prop 3D', model: 'tripo-v2' } },
      { id: 'disguised_model', type: 'editor', data: { label: 'Sneaky', model: 'happywan' } },
      { id: 'disguised_mismatch', type: 'video', data: { label: 'Mismatch', nodeType: 'editor' } },
      { id: 'dir_1', type: 'director', data: { label: 'Director' } },
      { id: 'note_1', type: 'note', data: { label: 'Note' } },
    );
    const h = createStitchTestHarness({ graph, storedAssetIds });

    const forbiddenBillablePayloads: Array<{ label: string; body: Record<string, unknown>; expectedBillable: string[] }> = [
      { label: 'single video node', body: { nodeId: 'vid_ep1_s1' }, expectedBillable: ['vid_ep1_s1'] },
      { label: 'single image node', body: { nodeId: 'img_ep1_s1' }, expectedBillable: ['img_ep1_s1'] },
      { label: 'single audio node', body: { nodeId: 'aud_ep1_s1' }, expectedBillable: ['aud_ep1_s1'] },
      { label: 'single 3d node', body: { nodeId: 'mesh_3d' }, expectedBillable: ['mesh_3d'] },
      { label: 'mixed editor + video batch', body: { nodeIds: ['ed_ep1', 'vid_ep1_s1'] }, expectedBillable: ['vid_ep1_s1'] },
      { label: 'mixed editor + image + audio batch', body: { nodeIds: ['ed_ep1', 'img_ep1_s1', 'aud_ep1_s1'] }, expectedBillable: ['img_ep1_s1', 'aud_ep1_s1'] },
      { label: 'disguised editor with data.model', body: { nodeId: 'disguised_model' }, expectedBillable: ['disguised_model'] },
      { label: 'type/data.nodeType mismatch', body: { nodeId: 'disguised_mismatch' }, expectedBillable: ['disguised_mismatch'] },
    ];

    for (const tc of forbiddenBillablePayloads) {
      const res = await h.app.request(`/projects/${h.projectId}/canvas/stitch`, {
        method: 'POST',
        headers: h.headers(),
        body: JSON.stringify({
          workspaceId: h.wsId,
          memberId: 'm-1',
          projectId: h.projectId,
          canvasId: h.canvasId,
          ...tc.body,
        }),
      });
      assert.equal(res.status, 409, `${tc.label} must return 409 QUOTE_CONFIRMATION_REQUIRED`);
      const errBody = (await res.json()) as { error: string; billableNodeIds?: string[] };
      assert.equal(errBody.error, 'QUOTE_CONFIRMATION_REQUIRED', `${tc.label} error code mismatch`);
      assert.deepEqual(errBody.billableNodeIds, tc.expectedBillable, `${tc.label} billableNodeIds mismatch`);
    }

    // Structural non-editor nodes -> 400 INVALID_STITCH_TARGET
    const resDir = await h.app.request(`/projects/${h.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        nodeIds: ['dir_1', 'note_1'],
      }),
    });
    assert.equal(resDir.status, 400);
    assert.equal((await resDir.json()).error, 'INVALID_STITCH_TARGET');

    // Missing node -> 404 EDITOR_NODE_NOT_FOUND
    const resMissing = await h.app.request(`/projects/${h.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        nodeId: 'ed_nonexistent',
      }),
    });
    assert.equal(resMissing.status, 404);
    assert.equal((await resMissing.json()).error, 'EDITOR_NODE_NOT_FOUND');

    // Read-only member -> 403
    const resReadOnly = await h.app.request(`/projects/${h.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: h.headers({ 'x-od-writable': '0', 'x-od-member-role': 'viewer' }),
      body: JSON.stringify({
        workspaceId: h.wsId,
        memberId: 'm-1',
        projectId: h.projectId,
        canvasId: h.canvasId,
        nodeId: 'ed_ep1',
      }),
    });
    assert.equal(resReadOnly.status, 403);

    // Media bus unavailable -> 503 MEDIA_WORKER_UNAVAILABLE
    const noBusHarness = createStitchTestHarness({ graph, storedAssetIds, omitBus: true });
    const resNoBus = await noBusHarness.app.request(`/projects/${noBusHarness.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: noBusHarness.headers(),
      body: JSON.stringify({
        workspaceId: noBusHarness.wsId,
        memberId: 'm-1',
        projectId: noBusHarness.projectId,
        canvasId: noBusHarness.canvasId,
        nodeId: 'ed_ep1',
      }),
    });
    assert.equal(resNoBus.status, 503);
    assert.equal((await resNoBus.json()).error, 'MEDIA_WORKER_UNAVAILABLE');

    // Reverse assertion: ZERO jobs inserted, ZERO media enqueued, ZERO paid credit estimations across ALL negative cases!
    assert.equal(h.jobs.length, 0, 'Zero jobs must be inserted into tv_jobs');
    assert.equal(h.enqueuedMedia.length, 0, 'Zero media jobs must be enqueued');
    assert.equal(h.getEstimateCalls(), 0, 'Zero paid credit estimations must run');
  });

  it('PR #1811 Review Fixes: serializes concurrent stitch requests via FOR UPDATE, preserves mixed-batch replay & per-job runId/status consistency, scopes active reuse to current revision, and rejects billable targets on stage="stitch" quote preview', async () => {
    const { graph, storedAssetIds } = build36NodeCompletedCanvas();

    // 1. [P1] FOR UPDATE serialization across concurrent POST /canvas/stitch calls (no duplicate jobs!)
    const hConcurrent = createStitchTestHarness({ graph, storedAssetIds });
    const [rA, rB] = await Promise.all([
      hConcurrent.app.request(`/projects/${hConcurrent.projectId}/canvas/stitch`, {
        method: 'POST',
        headers: hConcurrent.headers(),
        body: JSON.stringify({
          requestId: 'req-concurrent-same',
          workspaceId: hConcurrent.wsId,
          memberId: 'm-1',
          projectId: hConcurrent.projectId,
          canvasId: hConcurrent.canvasId,
        }),
      }),
      hConcurrent.app.request(`/projects/${hConcurrent.projectId}/canvas/stitch`, {
        method: 'POST',
        headers: hConcurrent.headers(),
        body: JSON.stringify({
          requestId: 'req-concurrent-same',
          workspaceId: hConcurrent.wsId,
          memberId: 'm-1',
          projectId: hConcurrent.projectId,
          canvasId: hConcurrent.canvasId,
        }),
      }),
    ]);
    assert.equal(rA.status, 202);
    assert.equal(rB.status, 202);
    assert.ok(
      hConcurrent.canvasLockSqls.length >= 2 && hConcurrent.canvasLockSqls.every(s => /FOR UPDATE/i.test(s)),
      'All /canvas/stitch reads must acquire FOR UPDATE (never FOR SHARE)',
    );
    assert.equal(hConcurrent.jobs.length, 2, 'Concurrent identical stitch requests must insert only 1 job per editor');
    assert.equal(hConcurrent.enqueuedMedia.length, 2, 'Concurrent identical stitch requests must enqueue only 1 MediaJob per editor');

    // 2. [P1] Mixed reused ('running') + newly created ('queued') batch: consistent top-level fields, per-job runId,
    //    AND full requestId replay even after the reused job transitions to 'succeeded'!
    const hMixed = createStitchTestHarness({
      graph,
      storedAssetIds,
      revision: '12',
      existingJobs: [
        {
          workspaceId: 'ws-8760',
          jobId: 'job-prior-running-ep1',
          runId: 'run-prior-ep1',
          projectId: 'proj-8760',
          canvasId: 'canvas-8760',
          nodeId: 'ed_ep1',
          status: 'running',
          revision: '12',
        },
      ],
    });
    const mixedRes = await hMixed.app.request(`/projects/${hMixed.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hMixed.headers(),
      body: JSON.stringify({
        requestId: 'req-mixed-batch',
        workspaceId: hMixed.wsId,
        memberId: 'm-1',
        projectId: hMixed.projectId,
        canvasId: hMixed.canvasId,
        nodeIds: ['ed_ep1', 'ed_ep2'],
      }),
    });
    assert.equal(mixedRes.status, 202);
    const mixedBody = (await mixedRes.json()) as TvInternalEditorStitchResponse;
    assert.deepEqual(mixedBody.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.equal(mixedBody.jobs?.length, 2);
    const jEp1 = mixedBody.jobs?.find(j => j.nodeId === 'ed_ep1');
    const jEp2 = mixedBody.jobs?.find(j => j.nodeId === 'ed_ep2');
    assert.equal(jEp1?.jobId, 'job-prior-running-ep1');
    assert.equal(jEp1?.runId, 'run-prior-ep1');
    assert.equal(jEp1?.status, 'running');
    assert.equal(jEp1?.reused, true);
    assert.equal(jEp2?.reused, false);
    assert.equal(jEp2?.runId, mixedBody.executedRunId);
    // Top-level jobId/nodeId/runId/status MUST consistently describe the newly created job in executedRunId (no cross-run mismatch!)
    assert.equal(mixedBody.jobId, jEp2?.jobId);
    assert.equal(mixedBody.nodeId, 'ed_ep2');
    assert.equal(mixedBody.runId, mixedBody.executedRunId);
    assert.equal(mixedBody.status, 'queued');
    assert.equal(hMixed.enqueuedMedia.length, 1);

    // All-reused response where active job is 'running' MUST preserve status='running' (not hardcoded 'queued')
    const allReusedRes = await hMixed.app.request(`/projects/${hMixed.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hMixed.headers(),
      body: JSON.stringify({
        workspaceId: hMixed.wsId,
        memberId: 'm-1',
        projectId: hMixed.projectId,
        canvasId: hMixed.canvasId,
        nodeId: 'ed_ep1',
      }),
    });
    assert.equal(allReusedRes.status, 202);
    const allReusedBody = (await allReusedRes.json()) as TvInternalEditorStitchResponse;
    assert.equal(allReusedBody.jobId, 'job-prior-running-ep1');
    assert.equal(allReusedBody.runId, 'run-prior-ep1');
    assert.equal(allReusedBody.executedRunId, 'run-prior-ep1');
    assert.equal(allReusedBody.status, 'running');

    // Mark reused ed_ep1 job 'succeeded' and replay the exact same requestId='req-mixed-batch':
    // MUST still return BOTH ed_ep1 (succeeded, run-prior-ep1) and ed_ep2 without dropping ed_ep1 or enqueueing duplicates!
    hMixed.jobs.find(j => j.jobId === 'job-prior-running-ep1')!.status = 'succeeded';
    const mixedReplayRes = await hMixed.app.request(`/projects/${hMixed.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hMixed.headers(),
      body: JSON.stringify({
        requestId: 'req-mixed-batch',
        workspaceId: hMixed.wsId,
        memberId: 'm-1',
        projectId: hMixed.projectId,
        canvasId: hMixed.canvasId,
        nodeIds: ['ed_ep1', 'ed_ep2'],
      }),
    });
    assert.equal(mixedReplayRes.status, 202);
    const mixedReplayBody = (await mixedReplayRes.json()) as TvInternalEditorStitchResponse;
    assert.deepEqual(mixedReplayBody.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.equal(mixedReplayBody.jobs?.length, 2);
    assert.equal(mixedReplayBody.jobs?.find(j => j.nodeId === 'ed_ep1')?.jobId, 'job-prior-running-ep1');
    assert.equal(mixedReplayBody.jobs?.find(j => j.nodeId === 'ed_ep1')?.runId, 'run-prior-ep1');
    assert.equal(mixedReplayBody.jobs?.find(j => j.nodeId === 'ed_ep1')?.status, 'succeeded');
    assert.equal(mixedReplayBody.jobs?.find(j => j.nodeId === 'ed_ep2')?.jobId, jEp2?.jobId);
    assert.equal(mixedReplayBody.jobId, jEp2?.jobId);
    assert.equal(mixedReplayBody.runId, mixedBody.executedRunId);
    assert.equal(hMixed.enqueuedMedia.length, 1, 'Replay must not re-enqueue after reused sibling succeeded');

    // 3. [P2] Active stitch reuse MUST be restricted to currentRevision: advancing canvas 12 -> 13 enqueues a fresh job!
    const hRevAdvance = createStitchTestHarness({
      graph,
      storedAssetIds,
      revision: '12',
      existingJobs: [
        {
          workspaceId: 'ws-8760',
          jobId: 'job-stale-rev12',
          runId: 'run-stale-rev12',
          projectId: 'proj-8760',
          canvasId: 'canvas-8760',
          nodeId: 'ed_ep1',
          status: 'running',
          revision: '12',
        },
      ],
    });
    hRevAdvance.setRevision('13');
    const rev13Res = await hRevAdvance.app.request(`/projects/${hRevAdvance.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hRevAdvance.headers(),
      body: JSON.stringify({
        workspaceId: hRevAdvance.wsId,
        memberId: 'm-1',
        projectId: hRevAdvance.projectId,
        canvasId: hRevAdvance.canvasId,
        expectedRevision: '13',
        nodeId: 'ed_ep1',
      }),
    });
    assert.equal(rev13Res.status, 202);
    const rev13Body = (await rev13Res.json()) as TvInternalEditorStitchResponse;
    assert.notEqual(rev13Body.jobId, 'job-stale-rev12', 'Must not reuse active job from older canvas revision 12 at revision 13');
    assert.equal(rev13Body.jobs?.[0]?.reused, false);
    assert.equal(hRevAdvance.enqueuedMedia.length, 1);

    // 4. [P2] Direct HTTP POST /quotes/preview with stage="stitch" + billable node rejects 409 QUOTE_CONFIRMATION_REQUIRED (0 estimate calls)
    const stitchMixedPreview = await hRevAdvance.app.request(`/projects/${hRevAdvance.projectId}/quotes/preview`, {
      method: 'POST',
      headers: hRevAdvance.headers(),
      body: JSON.stringify({
        workspaceId: hRevAdvance.wsId,
        memberId: 'm-1',
        projectId: hRevAdvance.projectId,
        canvasId: hRevAdvance.canvasId,
        expectedRevision: '13',
        batchId: 'stage-stitch',
        stage: 'stitch',
        nodeIds: ['ed_ep1', 'vid_ep1_s1'],
      }),
    });
    assert.equal(stitchMixedPreview.status, 409);
    const stitchMixedBody = (await stitchMixedPreview.json()) as { error: string; billableNodeIds?: string[] };
    assert.equal(stitchMixedBody.error, 'QUOTE_CONFIRMATION_REQUIRED');
    assert.deepEqual(stitchMixedBody.billableNodeIds, ['vid_ep1_s1']);
    assert.equal(hRevAdvance.getEstimateCalls(), 0);
  });

  it('PR #1811 P1 Fix: persists all-reused stitch requestId mapping so replay returns original jobs after completion while still retrying failed/cancelled jobs', async () => {
    const { graph, storedAssetIds } = build36NodeCompletedCanvas();

    // 1. All-reused multi-editor request -> completes ('succeeded') -> replaying same requestId returns original jobs with 0 new enqueues
    const hAllReused = createStitchTestHarness({
      graph,
      storedAssetIds,
      revision: '12',
      existingJobs: [
        {
          workspaceId: 'ws-8760',
          jobId: 'job-all-reused-ep1',
          runId: 'run-prior-1',
          projectId: 'proj-8760',
          canvasId: 'canvas-8760',
          nodeId: 'ed_ep1',
          status: 'running',
          revision: '12',
        },
        {
          workspaceId: 'ws-8760',
          jobId: 'job-all-reused-ep2',
          runId: 'run-prior-2',
          projectId: 'proj-8760',
          canvasId: 'canvas-8760',
          nodeId: 'ed_ep2',
          status: 'queued',
          revision: '12',
        },
      ],
    });

    const firstRes = await hAllReused.app.request(`/projects/${hAllReused.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hAllReused.headers(),
      body: JSON.stringify({
        requestId: 'req-all-reused-replay',
        workspaceId: hAllReused.wsId,
        memberId: 'm-1',
        projectId: hAllReused.projectId,
        canvasId: hAllReused.canvasId,
        nodeIds: ['ed_ep1', 'ed_ep2'],
      }),
    });
    assert.equal(firstRes.status, 202);
    const firstBody = (await firstRes.json()) as TvInternalEditorStitchResponse;
    assert.equal(firstBody.jobId, 'job-all-reused-ep1');
    assert.equal(firstBody.runId, 'run-prior-1');
    assert.equal(firstBody.executedRunId, 'run-prior-1');
    assert.equal(firstBody.status, 'running');
    assert.deepEqual(firstBody.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.equal(firstBody.jobs?.every(j => j.reused === true), true);
    assert.equal(hAllReused.enqueuedMedia.length, 0);
    assert.equal(hAllReused.runs.size, 3, 'Must persist deterministicRunId row in tv_dag_runs for all-reused requestId');

    // Both reused jobs finish -> active-dedup query now finds nothing!
    hAllReused.jobs.find(j => j.jobId === 'job-all-reused-ep1')!.status = 'succeeded';
    hAllReused.jobs.find(j => j.jobId === 'job-all-reused-ep2')!.status = 'succeeded';

    const replayAfterFinish = await hAllReused.app.request(`/projects/${hAllReused.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hAllReused.headers(),
      body: JSON.stringify({
        requestId: 'req-all-reused-replay',
        workspaceId: hAllReused.wsId,
        memberId: 'm-1',
        projectId: hAllReused.projectId,
        canvasId: hAllReused.canvasId,
        nodeIds: ['ed_ep1', 'ed_ep2'],
      }),
    });
    assert.equal(replayAfterFinish.status, 202);
    const replayBody = (await replayAfterFinish.json()) as TvInternalEditorStitchResponse;
    assert.equal(replayBody.jobId, 'job-all-reused-ep1');
    assert.equal(replayBody.runId, 'run-prior-1');
    assert.equal(replayBody.executedRunId, 'run-prior-1');
    assert.equal(replayBody.revision, '12');
    assert.equal(replayBody.status, 'succeeded');
    assert.deepEqual(replayBody.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.deepEqual(replayBody.jobIds, ['job-all-reused-ep1', 'job-all-reused-ep2']);
    assert.equal(replayBody.jobs?.find(j => j.nodeId === 'ed_ep1')?.status, 'succeeded');
    assert.equal(replayBody.jobs?.find(j => j.nodeId === 'ed_ep2')?.status, 'succeeded');
    assert.equal(replayBody.jobs?.every(j => j.reused === true), true);
    assert.equal(hAllReused.jobs.length, 2, 'Replay after completion must not insert fresh tv_jobs rows');
    assert.equal(hAllReused.enqueuedMedia.length, 0, 'Replay after completion must not enqueue duplicate FFmpeg jobs');

    // 2. All-reused request whose reused job transitions to 'failed' -> retrying same requestId enqueues a fresh job cleanly!
    const hAllReusedFail = createStitchTestHarness({
      graph,
      storedAssetIds,
      revision: '12',
      existingJobs: [
        {
          workspaceId: 'ws-8760',
          jobId: 'job-all-reused-will-fail',
          runId: 'run-prior-fail',
          projectId: 'proj-8760',
          canvasId: 'canvas-8760',
          nodeId: 'ed_ep1',
          status: 'running',
          revision: '12',
        },
      ],
    });
    const initFailRes = await hAllReusedFail.app.request(`/projects/${hAllReusedFail.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hAllReusedFail.headers(),
      body: JSON.stringify({
        requestId: 'req-all-reused-fail-retry',
        workspaceId: hAllReusedFail.wsId,
        memberId: 'm-1',
        projectId: hAllReusedFail.projectId,
        canvasId: hAllReusedFail.canvasId,
        nodeId: 'ed_ep1',
      }),
    });
    assert.equal(initFailRes.status, 202);
    assert.equal(hAllReusedFail.enqueuedMedia.length, 0);

    hAllReusedFail.jobs.find(j => j.jobId === 'job-all-reused-will-fail')!.status = 'failed';
    const retryRes = await hAllReusedFail.app.request(`/projects/${hAllReusedFail.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hAllReusedFail.headers(),
      body: JSON.stringify({
        requestId: 'req-all-reused-fail-retry',
        workspaceId: hAllReusedFail.wsId,
        memberId: 'm-1',
        projectId: hAllReusedFail.projectId,
        canvasId: hAllReusedFail.canvasId,
        nodeId: 'ed_ep1',
      }),
    });
    assert.equal(retryRes.status, 202);
    const retryBody = (await retryRes.json()) as TvInternalEditorStitchResponse;
    assert.notEqual(retryBody.jobId, 'job-all-reused-will-fail', 'Must not replay a failed reused job');
    assert.equal(retryBody.status, 'queued');
    assert.equal(retryBody.jobs?.[0]?.reused, false);
    assert.equal(hAllReusedFail.enqueuedMedia.length, 1);

    // Once the retried job succeeds, replaying the same requestId returns that succeeded job without duplicating work
    hAllReusedFail.jobs.find(j => j.jobId === retryBody.jobId)!.status = 'succeeded';
    const replayAfterRetry = await hAllReusedFail.app.request(`/projects/${hAllReusedFail.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hAllReusedFail.headers(),
      body: JSON.stringify({
        requestId: 'req-all-reused-fail-retry',
        workspaceId: hAllReusedFail.wsId,
        memberId: 'm-1',
        projectId: hAllReusedFail.projectId,
        canvasId: hAllReusedFail.canvasId,
        nodeId: 'ed_ep1',
      }),
    });
    assert.equal(replayAfterRetry.status, 202);
    const replayAfterRetryBody = (await replayAfterRetry.json()) as TvInternalEditorStitchResponse;
    assert.equal(replayAfterRetryBody.jobId, retryBody.jobId);
    assert.equal(replayAfterRetryBody.status, 'succeeded');
    assert.equal(replayAfterRetryBody.jobs?.[0]?.reused, true);
    assert.equal(hAllReusedFail.enqueuedMedia.length, 1);
  });

  it('PR #1811 P1 Fix: persists retry attempt chain so failed -> retry succeeded -> replay returns retry job and partial retries preserve succeeded siblings', async () => {
    const { graph, storedAssetIds } = build36NodeCompletedCanvas();

    // 1. Single editor: failed -> retry succeeded -> replay same requestId (0 new jobs / 0 new enqueues),
    //    and chained retry after a second cancelled attempt still enqueues cleanly then replays once succeeded.
    const hSingle = createStitchTestHarness({ graph, storedAssetIds, revision: '12' });
    const reqSingle = {
      requestId: 'req-retry-chain-single',
      workspaceId: hSingle.wsId,
      memberId: 'm-1',
      projectId: hSingle.projectId,
      canvasId: hSingle.canvasId,
      nodeId: 'ed_ep1',
    };

    const attempt0Res = await hSingle.app.request(`/projects/${hSingle.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hSingle.headers(),
      body: JSON.stringify(reqSingle),
    });
    assert.equal(attempt0Res.status, 202);
    const attempt0Body = (await attempt0Res.json()) as TvInternalEditorStitchResponse;
    assert.equal(hSingle.jobs.length, 1);
    assert.equal(hSingle.enqueuedMedia.length, 1);

    // Attempt 0 fails -> retry with exact same requestId mints linked attempt 1
    hSingle.jobs.find(j => j.jobId === attempt0Body.jobId)!.status = 'failed';
    const attempt1Res = await hSingle.app.request(`/projects/${hSingle.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hSingle.headers(),
      body: JSON.stringify(reqSingle),
    });
    assert.equal(attempt1Res.status, 202);
    const attempt1Body = (await attempt1Res.json()) as TvInternalEditorStitchResponse;
    assert.notEqual(attempt1Body.jobId, attempt0Body.jobId);
    assert.equal(attempt1Body.runId, `${attempt0Body.runId}:retry:1`);
    assert.equal(attempt1Body.executedRunId, `${attempt0Body.runId}:retry:1`);
    assert.equal(attempt1Body.jobs?.[0]?.reused, false);
    assert.equal(hSingle.jobs.length, 2);
    assert.equal(hSingle.enqueuedMedia.length, 2);

    // Attempt 1 succeeds -> replaying same requestId MUST return attempt 1's succeeded job (0 new jobs / 0 new enqueues)
    hSingle.jobs.find(j => j.jobId === attempt1Body.jobId)!.status = 'succeeded';
    const replayAfterSuccessRes = await hSingle.app.request(`/projects/${hSingle.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hSingle.headers(),
      body: JSON.stringify(reqSingle),
    });
    assert.equal(replayAfterSuccessRes.status, 202);
    const replayAfterSuccessBody = (await replayAfterSuccessRes.json()) as TvInternalEditorStitchResponse;
    assert.equal(replayAfterSuccessBody.jobId, attempt1Body.jobId);
    assert.equal(replayAfterSuccessBody.runId, attempt1Body.runId);
    assert.equal(replayAfterSuccessBody.executedRunId, attempt1Body.executedRunId);
    assert.equal(replayAfterSuccessBody.status, 'succeeded');
    assert.equal(replayAfterSuccessBody.jobs?.length, 1);
    assert.equal(replayAfterSuccessBody.jobs?.[0]?.reused, true);
    assert.equal(hSingle.jobs.length, 2, 'Replay after retry succeeded must insert 0 new tv_jobs');
    assert.equal(hSingle.enqueuedMedia.length, 2, 'Replay after retry succeeded must enqueue 0 new FFmpeg jobs');

    // If the latest retry attempt instead becomes cancelled, retrying same requestId STILL mints attempt 2
    hSingle.jobs.find(j => j.jobId === attempt1Body.jobId)!.status = 'cancelled';
    const attempt2Res = await hSingle.app.request(`/projects/${hSingle.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hSingle.headers(),
      body: JSON.stringify(reqSingle),
    });
    assert.equal(attempt2Res.status, 202);
    const attempt2Body = (await attempt2Res.json()) as TvInternalEditorStitchResponse;
    assert.notEqual(attempt2Body.jobId, attempt1Body.jobId);
    assert.equal(attempt2Body.runId, `${attempt0Body.runId}:retry:2`);
    assert.equal(attempt2Body.jobs?.[0]?.reused, false);
    assert.equal(hSingle.jobs.length, 3);
    assert.equal(hSingle.enqueuedMedia.length, 3);

    // 2. Partial sibling failure (ed_ep1 succeeded, ed_ep2 failed) -> retry same requestId reuses ed_ep1
    //    and ONLY enqueues a fresh job for ed_ep2; after ed_ep2 succeeds, replay returns both with 0 new enqueues.
    const hPartial = createStitchTestHarness({ graph, storedAssetIds, revision: '12' });
    const reqPartial = {
      requestId: 'req-partial-sibling-retry',
      workspaceId: hPartial.wsId,
      memberId: 'm-1',
      projectId: hPartial.projectId,
      canvasId: hPartial.canvasId,
      nodeIds: ['ed_ep1', 'ed_ep2'],
    };

    const initBatchRes = await hPartial.app.request(`/projects/${hPartial.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hPartial.headers(),
      body: JSON.stringify(reqPartial),
    });
    assert.equal(initBatchRes.status, 202);
    const initBatchBody = (await initBatchRes.json()) as TvInternalEditorStitchResponse;
    const ep1Job0 = initBatchBody.jobs?.find(j => j.nodeId === 'ed_ep1')!;
    const ep2Job0 = initBatchBody.jobs?.find(j => j.nodeId === 'ed_ep2')!;
    assert.equal(hPartial.jobs.length, 2);
    assert.equal(hPartial.enqueuedMedia.length, 2);

    // ed_ep1 succeeds while ed_ep2 fails on the same canvas revision
    hPartial.jobs.find(j => j.jobId === ep1Job0.jobId)!.status = 'succeeded';
    hPartial.jobs.find(j => j.jobId === ep2Job0.jobId)!.status = 'failed';

    const partialRetryRes = await hPartial.app.request(`/projects/${hPartial.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hPartial.headers(),
      body: JSON.stringify(reqPartial),
    });
    assert.equal(partialRetryRes.status, 202);
    const partialRetryBody = (await partialRetryRes.json()) as TvInternalEditorStitchResponse;
    assert.deepEqual(partialRetryBody.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.equal(partialRetryBody.jobs?.length, 2);
    const ep1AfterRetry = partialRetryBody.jobs?.find(j => j.nodeId === 'ed_ep1')!;
    const ep2AfterRetry = partialRetryBody.jobs?.find(j => j.nodeId === 'ed_ep2')!;
    assert.equal(ep1AfterRetry.jobId, ep1Job0.jobId, 'Must reuse already-succeeded ed_ep1 job');
    assert.equal(ep1AfterRetry.runId, initBatchBody.executedRunId);
    assert.equal(ep1AfterRetry.status, 'succeeded');
    assert.equal(ep1AfterRetry.reused, true);
    assert.notEqual(ep2AfterRetry.jobId, ep2Job0.jobId, 'Must create a fresh retry job for failed ed_ep2');
    assert.equal(ep2AfterRetry.runId, `${initBatchBody.executedRunId}:retry:1`);
    assert.equal(ep2AfterRetry.status, 'queued');
    assert.equal(ep2AfterRetry.reused, false);
    assert.equal(partialRetryBody.jobId, ep2AfterRetry.jobId);
    assert.equal(partialRetryBody.nodeId, 'ed_ep2');
    assert.equal(partialRetryBody.runId, ep2AfterRetry.runId);
    assert.equal(partialRetryBody.executedRunId, ep2AfterRetry.runId);
    assert.equal(hPartial.jobs.length, 3, 'Partial retry must insert ONLY 1 new job for failed ed_ep2');
    assert.equal(hPartial.enqueuedMedia.length, 3, 'Partial retry must enqueue ONLY 1 new FFmpeg job');
    assert.equal((hPartial.enqueuedMedia[2] as StitchMediaJob).nodeId, 'ed_ep2');

    // ed_ep2 retry succeeds -> replaying same requestId returns both succeeded jobs with 0 new jobs / 0 enqueues
    hPartial.jobs.find(j => j.jobId === ep2AfterRetry.jobId)!.status = 'succeeded';
    const partialReplayRes = await hPartial.app.request(`/projects/${hPartial.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hPartial.headers(),
      body: JSON.stringify(reqPartial),
    });
    assert.equal(partialReplayRes.status, 202);
    const partialReplayBody = (await partialReplayRes.json()) as TvInternalEditorStitchResponse;
    assert.deepEqual(partialReplayBody.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.deepEqual(partialReplayBody.jobIds, [ep1Job0.jobId, ep2AfterRetry.jobId]);
    assert.equal(partialReplayBody.jobs?.find(j => j.nodeId === 'ed_ep1')?.status, 'succeeded');
    assert.equal(partialReplayBody.jobs?.find(j => j.nodeId === 'ed_ep2')?.status, 'succeeded');
    assert.equal(partialReplayBody.jobs?.every(j => j.reused === true), true);
    assert.equal(partialReplayBody.jobId, ep2AfterRetry.jobId);
    assert.equal(partialReplayBody.runId, ep2AfterRetry.runId);
    assert.equal(partialReplayBody.executedRunId, ep2AfterRetry.runId);
    assert.equal(hPartial.jobs.length, 3, 'Replay after partial retry succeeded must insert 0 new jobs');
    assert.equal(hPartial.enqueuedMedia.length, 3, 'Replay after partial retry succeeded must enqueue 0 new jobs');

    // 3. Failed deterministic run retried while an external active job is running -> persists retry marker so
    //    replay after external job finishes returns that succeeded job instead of looping on the old failed job.
    const hRetryAllReused = createStitchTestHarness({ graph, storedAssetIds, revision: '12' });
    const reqExternalTakeover = {
      requestId: 'req-retry-reuses-external',
      workspaceId: hRetryAllReused.wsId,
      memberId: 'm-1',
      projectId: hRetryAllReused.projectId,
      canvasId: hRetryAllReused.canvasId,
      nodeId: 'ed_ep1',
    };
    const failInitRes = await hRetryAllReused.app.request(`/projects/${hRetryAllReused.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hRetryAllReused.headers(),
      body: JSON.stringify(reqExternalTakeover),
    });
    assert.equal(failInitRes.status, 202);
    const failInitBody = (await failInitRes.json()) as TvInternalEditorStitchResponse;
    hRetryAllReused.jobs.find(j => j.jobId === failInitBody.jobId)!.status = 'failed';

    // Another request starts an active stitch for ed_ep1 on revision 12
    const externalRes = await hRetryAllReused.app.request(`/projects/${hRetryAllReused.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hRetryAllReused.headers(),
      body: JSON.stringify({
        workspaceId: hRetryAllReused.wsId,
        memberId: 'm-1',
        projectId: hRetryAllReused.projectId,
        canvasId: hRetryAllReused.canvasId,
        nodeId: 'ed_ep1',
      }),
    });
    assert.equal(externalRes.status, 202);
    const externalBody = (await externalRes.json()) as TvInternalEditorStitchResponse;
    assert.equal(hRetryAllReused.enqueuedMedia.length, 2);

    // Retry the failed requestId -> reuses active external job and writes attempt-1 marker
    const takeoverRetryRes = await hRetryAllReused.app.request(`/projects/${hRetryAllReused.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hRetryAllReused.headers(),
      body: JSON.stringify(reqExternalTakeover),
    });
    assert.equal(takeoverRetryRes.status, 202);
    const takeoverRetryBody = (await takeoverRetryRes.json()) as TvInternalEditorStitchResponse;
    assert.equal(takeoverRetryBody.jobId, externalBody.jobId);
    assert.equal(takeoverRetryBody.jobs?.[0]?.reused, true);
    assert.equal(hRetryAllReused.enqueuedMedia.length, 2);

    // External job finishes -> replay same requestId resolves the succeeded external job (0 new enqueues!)
    hRetryAllReused.jobs.find(j => j.jobId === externalBody.jobId)!.status = 'succeeded';
    const takeoverReplayRes = await hRetryAllReused.app.request(`/projects/${hRetryAllReused.projectId}/canvas/stitch`, {
      method: 'POST',
      headers: hRetryAllReused.headers(),
      body: JSON.stringify(reqExternalTakeover),
    });
    assert.equal(takeoverReplayRes.status, 202);
    const takeoverReplayBody = (await takeoverReplayRes.json()) as TvInternalEditorStitchResponse;
    assert.equal(takeoverReplayBody.jobId, externalBody.jobId);
    assert.equal(takeoverReplayBody.status, 'succeeded');
    assert.equal(takeoverReplayBody.jobs?.[0]?.reused, true);
    assert.equal(hRetryAllReused.enqueuedMedia.length, 2);
  });
});
