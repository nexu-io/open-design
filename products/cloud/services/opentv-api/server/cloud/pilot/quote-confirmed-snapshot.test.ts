import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { Client, Pool } from 'pg';
import type { WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import type { AssetRef, CanvasEdge, CanvasNode, NodeType } from '../../../../../packages/opentv-shared/types.ts';
import { createBlankStory } from '../../../../../packages/opentv-shared/interactive-templates.ts';
import { digest, type Amr } from '../auth/amr.ts';
import type { CloudEnv } from '../auth/session.ts';
import { start as startGenerationRun } from '../routes/generation/runs.ts';
import { jobs as interactiveJobsRoutes } from '../routes/interactive/jobs.ts';
import { internalSuperAgentRoutes } from '../routes/internal.ts';
import { dispatch } from '../workers/gen/orders.ts';
import { planSteps, type Step } from '../workers/gen/plan.ts';
import type { StoredPlan, Transport } from '../workers/gen/queue.ts';
import { prepareMediaEstimateSpec, type CloudCatalogModelEntry } from './media.ts';
import {
  buildConfirmedQuoteSnapshot,
  parseConfirmedQuoteSnapshot,
  verifyCanonicalCanvasUnchanged,
  type ConfirmedQuoteSnapshot,
} from './quote-snapshot.ts';
import { fingerprint, quotes, type QuoteMediaEstimator } from './quotes.ts';

const ACTOR: WorkspaceActor = {
  appUserId: 'app-user-1',
  memberId: 'member-1',
  workspaceId: 'ws-1',
  workspaceType: 'personal',
  role: 'owner',
  writable: true,
};

const SESSION_SECRET = 'session-secret-opend-8891';
const SESSION_HASH = digest(SESSION_SECRET);
const QUOTE_SECRET = 'quote-secret-opend-8891';
const INTERNAL_TOKEN = 'internal-token-opend-8891';

function sha256Hex(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

function makeAsset(id: string, kind: AssetRef['kind'] = 'image'): AssetRef {
  return { id, kind, relativePath: `${id}.${kind === 'video' ? 'mp4' : 'png'}`, name: id, createdAt: '2026-12-24T00:00:00Z' };
}

function makeNode(
  id: string,
  type: NodeType,
  data: Record<string, unknown>,
  position = { x: 0, y: 0 },
): CanvasNode {
  return {
    id,
    type,
    position,
    data: { label: id, nodeType: type, status: 'idle', ...data },
  } as CanvasNode;
}

function makeCatalogEntry(
  id: string,
  modality: CloudCatalogModelEntry['modality'],
  capabilities: NonNullable<CloudCatalogModelEntry['capabilities']>,
): CloudCatalogModelEntry {
  return {
    id,
    name: id,
    displayName: id,
    providerId: 'opendesign-account',
    providerKind: 'opendesign-account',
    modality,
    categories: [modality],
    description: id,
    supportedModes: [modality === 'video' ? 'i2v' : 't2i'],
    source: 'live',
    available: true,
    capabilities,
  } as CloudCatalogModelEntry;
}

function makeFakeAmr(): Amr {
  return {
    membership: async () => ACTOR,
    submit: async () => {
      throw new Error('unexpected submit');
    },
    uploadMedia: async () => {
      throw new Error('unexpected uploadMedia');
    },
    task: async () => {
      throw new Error('unexpected task');
    },
    cancel: async () => {},
  } as unknown as Amr;
}

interface QuoteFixtureState {
  graph: { nodes: CanvasNode[]; edges: CanvasEdge[]; aspectRatio?: string };
  revision: string;
  assets: Map<string, { blobSha256: string | null; remoteCdnUrl: string | null }>;
  confirmations: Map<
    string,
    {
      quoteId: string;
      batchId: string;
      nodeId: string | null;
      inputFingerprint: string;
      executionId: string;
      baselineCost: bigint;
      reservedCost: bigint;
      confirmedSnapshot: ConfirmedQuoteSnapshot | null;
    }
  >;
  runs: Map<string, { runId: string; revision: string }>;
  jobs: Array<{ jobId: string; runId: string; nodeId: string; status: string }>;
  orders: Array<{ jobId: string; nodeId: string; quoteId: string; executionId: string; bodySha: string }>;
  savedPlans: Map<string, StoredPlan>;
  advancedRuns: string[];
  catalog: CloudCatalogModelEntry[];
  unitPrices: Map<string, bigint>;
}

function createQuoteFixture(initial: {
  nodes: CanvasNode[];
  edges?: CanvasEdge[];
  assets?: Record<string, { blobSha256?: string | null; remoteCdnUrl?: string | null }>;
  catalog?: CloudCatalogModelEntry[];
  unitPrices?: Record<string, bigint>;
}) {
  const state: QuoteFixtureState = {
    graph: { nodes: structuredClone(initial.nodes), edges: structuredClone(initial.edges ?? []), aspectRatio: '16:9' },
    revision: '1',
    assets: new Map(
      Object.entries(initial.assets ?? {}).map(([id, info]) => [
        id,
        { blobSha256: info.blobSha256 ?? null, remoteCdnUrl: info.remoteCdnUrl ?? null },
      ]),
    ),
    confirmations: new Map(),
    runs: new Map(),
    jobs: [],
    orders: [],
    savedPlans: new Map(),
    advancedRuns: [],
    catalog: structuredClone(
      initial.catalog ?? [
        makeCatalogEntry('nano-banana-3', 'image', {
          aspectRatios: ['16:9', '9:16'],
          resolutions: ['1K', '2K'],
          defaultResolution: '1K',
        }),
        makeCatalogEntry('doubao-seedance-2-5-260628', 'video', {
          aspectRatios: ['16:9', '9:16'],
          resolutions: ['720p', '1080p'],
          defaultResolution: '720p',
          durations: [5, 8],
          defaultDuration: 5,
          audio: { values: ['off', 'on'], default: 'off' },
        }),
      ],
    ),
    unitPrices: new Map(Object.entries(initial.unitPrices ?? { 'nano-banana-3': 10n, 'doubao-seedance-2-5-260628': 20n })),
  };

  let jobCounter = 0;

  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.includes('BEGIN') || sql.includes('COMMIT') || sql.includes('ROLLBACK')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM tv_projects')) {
      return { rows: [{ owner_member_id: ACTOR.memberId, visibility: 'team' }], rowCount: 1 };
    }
    if (sql.includes('FROM tv_auth_sessions') && !sql.includes('JOIN tv_projects')) {
      return { rows: [{ auth_user_id: 'auth-user-1', session_sha256: SESSION_HASH }], rowCount: 1 };
    }
    if (sql.includes('FROM tv_canvases c') && sql.includes('JOIN tv_projects p')) {
      const expectedRev = String(params[3]);
      const expectedGraphText = String(params[4]);
      const match = expectedRev === state.revision && expectedGraphText === JSON.stringify(state.graph);
      return { rows: match ? [{ '?column?': 1 }] : [], rowCount: match ? 1 : 0 };
    }
    if (sql.includes('FROM tv_canvases')) {
      const wantsObjectGraph = sql.includes('graph, graph::text') || !sql.includes('graph::text');
      return {
        rows: [
          {
            graph: wantsObjectGraph ? structuredClone(state.graph) : JSON.stringify(state.graph),
            graph_text: JSON.stringify(state.graph),
            revision: state.revision,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM tv_project_assets')) {
      const ids = (params[2] as string[]) ?? [];
      const rows = ids
        .map((id) => {
          const info = state.assets.get(id);
          return info
            ? { asset_id: id, blob_sha256: info.blobSha256, remote_cdn_url: info.remoteCdnUrl }
            : null;
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('SELECT DISTINCT j.job_id') && sql.includes('FROM tv_jobs j')) {
      const execId = params[1] as string | null;
      const qId = String(params[2]);
      const matchingJobIds = new Set<string>();
      for (const j of state.jobs) {
        if (execId && j.runId === execId) matchingJobIds.add(j.jobId);
      }
      for (const o of state.orders) {
        if (o.quoteId === qId) matchingJobIds.add(o.jobId);
      }
      const rows = [...matchingJobIds].map((job_id) => ({ job_id }));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('INSERT INTO tv_quote_confirmations')) {
      const quoteId = String(params[1]);
      if (state.confirmations.has(quoteId)) return { rows: [], rowCount: 0 };
      const rawSnap = params[11] ? JSON.parse(String(params[11])) : null;
      state.confirmations.set(quoteId, {
        quoteId,
        baselineCost: BigInt(String(params[4])),
        reservedCost: 0n,
        batchId: String(params[5]),
        inputFingerprint: String(params[6]),
        executionId: String(params[7]),
        nodeId: params[9] ? String(params[9]) : null,
        confirmedSnapshot: rawSnap,
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('UPDATE tv_quote_confirmations SET reserved_cost')) {
      const quoteId = sql.includes('project_id = $2') ? String(params[2]) : String(params[1]);
      const delta = BigInt(String(params[4]));
      const row = state.confirmations.get(quoteId);
      if (!row) return { rows: [], rowCount: 0 };
      const cap = row.baselineCost / 5n;
      if (delta > 0n && row.reservedCost + delta > cap) return { rows: [], rowCount: 0 };
      row.reservedCost += delta;
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM tv_quote_confirmations')) {
      const q1 = sql.includes('quote_id = $3') || sql.includes('quote_id=$3') ? String(params[2]) : String(params[1]);
      const q2 = params[4] ? String(params[4]) : q1;
      const row = state.confirmations.get(q1) ?? state.confirmations.get(q2);
      if (!row) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            quote_id: row.quoteId,
            batch_id: row.batchId,
            node_id: row.nodeId,
            input_fingerprint: row.inputFingerprint,
            execution_id: row.executionId,
            auth_user_id: 'auth-user-1',
            session_sha256: SESSION_HASH,
            confirmed_snapshot: row.confirmedSnapshot,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('INSERT INTO tv_dag_runs')) {
      const runId = String(params[3]);
      if (state.runs.has(runId)) return { rows: [], rowCount: 0 };
      state.runs.set(runId, { runId, revision: String(params[4]) });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO tv_jobs') && sql.includes('unnest')) {
      const runId = String(params[1]);
      const nodeIds = params[4] as string[];
      for (const nodeId of nodeIds) {
        state.jobs.push({ jobId: `job-${++jobCounter}`, runId, nodeId, status: 'queued' });
      }
      return { rows: [], rowCount: nodeIds.length };
    }
    if (sql.includes('INSERT INTO tv_jobs')) {
      const jobId = String(params[1]);
      const runId = String(params[2]);
      const nodeId = String(params[3]);
      state.jobs.push({ jobId, runId, nodeId, status: 'queued' });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('SELECT job_id, node_id FROM tv_jobs')) {
      const runId = String(params[1]);
      const rows = state.jobs
        .filter((j) => j.runId === runId)
        .map((j) => ({ job_id: j.jobId, node_id: j.nodeId }));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('FROM tv_jobs j JOIN tv_dag_runs r')) {
      const runId = String(params[1]);
      const matching = state.jobs.filter((j) => j.runId === runId);
      const rows = matching.map((j) => {
        const order = state.orders.find((o) => o.jobId === j.jobId);
        return {
          job_id: j.jobId,
          node_id: j.nodeId,
          status: j.status,
          error_code: null,
          binding_mismatch: false,
          has_order: Boolean(order),
          modality: 'video',
          order_seq: '1',
          pending_hash: null,
          prior_attempt: false,
          id: j.jobId,
          projectId: 'p1',
          canvasId: 'c1',
          nodeId: j.nodeId,
        };
      });
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('SELECT 1 FROM tv_jobs')) {
      const runId = String(params[1]);
      const nodeId = String(params[2]);
      const found = state.jobs.some((j) => j.runId === runId && j.nodeId === nodeId);
      return { rows: found ? [{ '?column?': 1 }] : [], rowCount: found ? 1 : 0 };
    }
    if (sql.includes('COALESCE(max(')) {
      return { rows: [{ seq: String(state.orders.length) }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO tv_video_orders')) {
      const isInternalOrder = sql.includes('(workspace_id, job_id, project_id');
      const jobId = isInternalOrder ? String(params[1]) : String(params[4]);
      const nodeId = isInternalOrder ? String(params[4]) : String(params[3]);
      const bodySha = String(params[7]);
      const quoteId = String(params[8]);
      const executionId = sql.includes('execution_id') ? String(params[9]) : '';
      state.orders.push({ jobId, nodeId, quoteId, executionId, bodySha });
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };

  const client = { query, release() {} };
  const db = { query, connect: async () => client } as unknown as Pool;

  const bus = {
    client: {
      async publish() {
        return 0;
      },
    },
    queue: {
      async add(_name: string, ticket: { jobId: string }) {
        state.advancedRuns.push(ticket.jobId);
      },
    },
    async enqueue(_ws: string, jobId: string) {
      state.advancedRuns.push(jobId);
    },
    async reserve() {
      return true;
    },
    async release() {},
    async save(_ws: string, runId: string, plan: StoredPlan) {
      state.savedPlans.set(runId, structuredClone(plan));
    },
    async load(_ws: string, runId: string) {
      return state.savedPlans.get(runId) ?? null;
    },
    async close() {},
  } as unknown as Transport;

  const media: QuoteMediaEstimator = {
    async catalog() {
      return structuredClone(state.catalog);
    },
    prepareEstimate(spec, entry) {
      return prepareMediaEstimateSpec(spec, process.env, entry);
    },
    async estimateUnit(_actor, spec, entry) {
      const prepared = prepareMediaEstimateSpec(spec, process.env, entry);
      const price = state.unitPrices.get(prepared.bareModel);
      if (price === undefined) throw new Error(`No mock price for ${prepared.bareModel}`);
      return price;
    },
    async estimate(_actor, spec, entry) {
      const prepared = prepareMediaEstimateSpec(spec, process.env, entry);
      const unit = state.unitPrices.get(prepared.bareModel) ?? 0n;
      return unit * BigInt(prepared.batchCount);
    },
  };

  const pilotApp = new Hono<CloudEnv>();
  pilotApp.use('*', async (c, next) => {
    c.set('actor', ACTOR);
    c.set('sessionSecret', SESSION_SECRET);
    await next();
  });
  pilotApp.route('/', quotes(db, makeFakeAmr(), media, QUOTE_SECRET, () => bus));

  const internalApp = internalSuperAgentRoutes(db, INTERNAL_TOKEN, {
    quoteSecret: QUOTE_SECRET,
    bus,
    media,
    listCloudModels: async () => structuredClone(state.catalog),
  });

  async function previewAndConfirm(batchId = 'b1', scope?: { nodeId?: string; nodeIds?: string[] }) {
    const previewRes = await pilotApp.request('http://opentv.test/projects/p1/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c1', expectedRevision: state.revision, batchId, ...scope }),
    });
    assert.equal(previewRes.status, 200);
    const card = (await previewRes.json()) as {
      quoteId: string;
      baselineCost: string;
      retakeCap: string;
      expectedRevision: string;
    };
    const confirmRes = await pilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/confirm`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ canvasId: 'c1', expectedRevision: state.revision, batchId, ...scope }),
      },
    );
    assert.equal(confirmRes.status, 200);
    const confirmed = (await confirmRes.json()) as { executedRunId: string };
    return { card, confirmed };
  }

  return { state, db, bus, media, pilotApp, internalApp, previewAndConfirm };
}

describe('OPEND-8891: confirmed quote snapshot, post-confirm drift detection, and post-writeback retakes', () => {
  it('persists per-node confirmed_snapshot and binds asset hashes onto dispatched steps on confirm', async () => {
    const anchorSha = sha256Hex('anchor-image-v1');
    const f = createQuoteFixture({
      nodes: [
        makeNode('anchor-img', 'image', { outputAssets: [makeAsset('asset-anchor-1', 'image')] }),
        makeNode(
          'vid-1',
          'video',
          {
            model: 'opendesign:doubao-seedance-2-5-260628',
            prompt: 'Slow pan across neon alley',
            durationSec: 5,
            generateAudio: false,
            batchCount: 4,
          },
          { x: 200, y: 0 },
        ),
      ],
      edges: [{ id: 'e1', source: 'anchor-img', target: 'vid-1', targetHandle: 'first_frame' }],
      assets: { 'asset-anchor-1': { blobSha256: anchorSha, remoteCdnUrl: 'https://cdn.test/a1.png' } },
      unitPrices: { 'doubao-seedance-2-5-260628': 20n },
    });
    // batchCount max is 4
    (f.state.graph.nodes[1]!.data as Record<string, unknown>).batchCount = 4;

    const { card, confirmed } = await f.previewAndConfirm('b-snap');
    const row = f.state.confirmations.get(card.quoteId);
    assert.ok(row?.confirmedSnapshot, 'confirmed_snapshot must be persisted on tv_quote_confirmations');
    const snap = parseConfirmedQuoteSnapshot(row!.confirmedSnapshot)!;
    assert.equal(snap.version, 1);
    assert.equal(snap.expectedRevision, '1');
    assert.deepEqual(snap.executionNodeIds, ['vid-1']);
    const vidSnap = snap.nodes['vid-1']!;
    assert.equal(vidSnap.model, 'doubao-seedance-2-5-260628');
    assert.equal(vidSnap.modality, 'video');
    assert.equal(vidSnap.unitCredits, '20');
    assert.equal(vidSnap.batchCount, 4);
    assert.equal(vidSnap.effectiveSpec.resolution, '720p');
    assert.equal(vidSnap.effectiveSpec.duration, 5);
    assert.equal(vidSnap.effectiveSpec.audio, false);
    assert.equal(vidSnap.references.length, 1);
    assert.deepEqual(vidSnap.references[0], {
      kind: 'dynamic',
      sourceNodeId: 'anchor-img',
      assetId: 'asset-anchor-1',
      role: 'first_frame',
      blobSha256: anchorSha,
      remoteCdnUrl: 'https://cdn.test/a1.png',
    });

    const dispatchedPlan = f.state.savedPlans.get(confirmed.executedRunId);
    assert.ok(dispatchedPlan, 'confirm must publish bound execution steps');
    const dispatchedVid = dispatchedPlan!.steps.find((s) => s.nodeId === 'vid-1')!;
    assert.equal(dispatchedVid.mediaInputs?.[0]?.expectedAssetId, 'asset-anchor-1');
    assert.equal(dispatchedVid.mediaInputs?.[0]?.expectedSha256, anchorSha);
  });

  it('allows retakes after worker result & failure writebacks with either original or post-writeback revision', async () => {
    const anchorSha = sha256Hex('anchor-v1');
    const f = createQuoteFixture({
      nodes: [
        makeNode('anchor-img', 'image', { outputAssets: [makeAsset('asset-anchor-1', 'image')] }),
        makeNode('img-1', 'image', { model: 'opendesign:nano-banana-3', prompt: 'Hero frame', batchCount: 4 }, { x: 100, y: 0 }),
        makeNode('vid-1', 'video', { model: 'opendesign:doubao-seedance-2-5-260628', prompt: 'Animate hero', batchCount: 4 }, { x: 250, y: 0 }),
      ],
      edges: [{ id: 'e1', source: 'anchor-img', target: 'vid-1', targetHandle: 'first_frame' }],
      assets: { 'asset-anchor-1': { blobSha256: anchorSha } },
      // baseline = 4*25 + 4*25 = 200 -> retakeCap = 40 -> allows two 20-credit/25-credit checks (use 20 + 20 = 40)
      unitPrices: { 'nano-banana-3': 20n, 'doubao-seedance-2-5-260628': 30n },
    });
    // baseline = 4*20 + 4*30 = 200 -> retakeCap = 40 (allows 2 retakes of img-1 at 20 each!)

    const { card } = await f.previewAndConfirm('b-retake-wb');
    assert.equal(card.baselineCost, '200');
    assert.equal(card.retakeCap, '40');

    // Simulate worker writeTake on img-1 + writeNodeFailure on vid-1 bumping canvas revision 1 -> 3.
    Object.assign(f.state.graph.nodes[1]!.data, {
      status: 'completed',
      lastJobId: f.state.jobs[0]!.jobId,
      outputAssets: [{ id: f.state.jobs[0]!.jobId, kind: 'image' }],
      takes: [{ id: 'take-1', orderSeq: 1, outputAssets: [{ id: f.state.jobs[0]!.jobId, kind: 'image' }] }],
      takeHistory: [{ id: 'take-1' }],
      activeOrderSeq: 1,
      activeTakeIndex: 0,
      stale: false,
    });
    Object.assign(f.state.graph.nodes[2]!.data, {
      status: 'error',
      lastJobId: f.state.jobs[4]!.jobId,
      errorCode: 'UPSTREAM_TIMEOUT',
      errorMessage: 'Upstream timed out',
    });
    f.state.revision = '3';

    // 1) Retake using the ORIGINAL confirmed expectedRevision ('1') succeeds!
    const retake1 = await f.pilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/retakes`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          canvasId: 'c1',
          expectedRevision: '1',
          batchId: 'b-retake-wb',
          targetNodeId: 'img-1',
          requestId: 'req-retake-1',
        }),
      },
    );
    assert.equal(retake1.status, 200);
    assert.equal(f.state.confirmations.get(card.quoteId)!.reservedCost, 20n);

    // 2) Retake using the POST-WRITEBACK current revision ('3') also succeeds!
    const retake2 = await f.pilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/retakes`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          canvasId: 'c1',
          expectedRevision: '3',
          batchId: 'b-retake-wb',
          targetNodeId: 'img-1',
          requestId: 'req-retake-2',
        }),
      },
    );
    assert.equal(retake2.status, 200);
    assert.equal(f.state.confirmations.get(card.quoteId)!.reservedCost, 40n);
  });

  it('allows intra-batch downstream retake after upstream completes, and blocks external asset swap', async () => {
    const f = createQuoteFixture({
      nodes: [
        makeNode('img-1', 'image', { model: 'opendesign:nano-banana-3', prompt: 'Keyframe', batchCount: 4 }),
        makeNode('vid-1', 'video', { model: 'opendesign:doubao-seedance-2-5-260628', prompt: 'Shot motion', batchCount: 2 }, { x: 200, y: 0 }),
      ],
      edges: [{ id: 'e1', source: 'img-1', target: 'vid-1', targetHandle: 'first_frame' }],
      // baseline = 4*20 + 2*10 = 100 -> retakeCap = 20 -> vid-1 retake costs 10
      unitPrices: { 'nano-banana-3': 20n, 'doubao-seedance-2-5-260628': 10n },
    });

    const { card } = await f.previewAndConfirm('b-chain');
    const imgJobId = f.state.jobs.find((j) => j.nodeId === 'img-1')!.jobId;
    const imgOutputSha = sha256Hex('img-1-generated-bytes');
    f.state.assets.set(imgJobId, { blobSha256: imgOutputSha, remoteCdnUrl: null });

    // Worker writes img-1 output produced by THIS quote, bumping revision 1 -> 2.
    Object.assign(f.state.graph.nodes[0]!.data, {
      status: 'completed',
      lastJobId: imgJobId,
      outputAssets: [{ id: imgJobId, kind: 'image' }],
    });
    f.state.revision = '2';

    const okRetake = await f.pilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/retakes`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          canvasId: 'c1',
          expectedRevision: '2',
          batchId: 'b-chain',
          targetNodeId: 'vid-1',
          requestId: 'req-chain-ok',
        }),
      },
    );
    assert.equal(okRetake.status, 200);
    const okBody = (await okRetake.json()) as { executedRunId: string };
    const retakeStep = f.state.savedPlans.get(okBody.executedRunId)!.steps[0]!;
    assert.equal(retakeStep.mediaInputs?.[0]?.expectedAssetId, imgJobId);
    assert.equal(retakeStep.mediaInputs?.[0]?.expectedSha256, imgOutputSha);

    // Now swap img-1's outputAssets to an UNRELATED asset NOT produced by this quote -> MUST reject 409!
    f.state.assets.set('foreign-asset', { blobSha256: sha256Hex('foreign'), remoteCdnUrl: null });
    Object.assign(f.state.graph.nodes[0]!.data, {
      outputAssets: [{ id: 'foreign-asset', kind: 'image' }],
    });
    f.state.revision = '3';
    const ordersBefore = f.state.orders.length;
    const reservedBefore = f.state.confirmations.get(card.quoteId)!.reservedCost;

    const blockedRetake = await f.pilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/retakes`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          canvasId: 'c1',
          expectedRevision: '3',
          batchId: 'b-chain',
          targetNodeId: 'vid-1',
          requestId: 'req-chain-blocked',
        }),
      },
    );
    assert.equal(blockedRetake.status, 409);
    assert.equal(f.state.orders.length, ordersBefore, 'must stage ZERO orders on foreign asset swap');
    assert.equal(f.state.confirmations.get(card.quoteId)!.reservedCost, reservedBefore);
  });

  it('rejects post-confirm price drift, catalog default spec drift, reference SHA drift, and user edits with 409 and zero orders', async () => {
    const anchorSha = sha256Hex('anchor-orig');
    const f = createQuoteFixture({
      nodes: [
        makeNode('anchor-img', 'image', { outputAssets: [makeAsset('asset-anchor', 'image')] }),
        makeNode('vid-1', 'video', { model: 'opendesign:doubao-seedance-2-5-260628', prompt: 'Ocean waves', batchCount: 4 }, { x: 200, y: 0 }),
        makeNode('img-1', 'image', { model: 'opendesign:nano-banana-3', prompt: 'Poster', batchCount: 2 }, { x: 350, y: 0 }),
      ],
      edges: [{ id: 'e1', source: 'anchor-img', target: 'vid-1', targetHandle: 'first_frame' }],
      assets: { 'asset-anchor': { blobSha256: anchorSha, remoteCdnUrl: 'https://cdn.test/anchor.png' } },
      // baseline = 4*20 + 2*10 = 100 -> retakeCap = 20
      unitPrices: { 'doubao-seedance-2-5-260628': 20n, 'nano-banana-3': 10n },
    });

    const { card } = await f.previewAndConfirm('b-drift');
    const ordersAfterConfirm = f.state.orders.length;

    // 1. Unit price drift (20 -> 25)
    f.state.unitPrices.set('doubao-seedance-2-5-260628', 25n);
    const priceDrift = await f.pilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/retakes`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          canvasId: 'c1',
          expectedRevision: '1',
          batchId: 'b-drift',
          targetNodeId: 'vid-1',
          requestId: 'req-price-drift',
        }),
      },
    );
    assert.equal(priceDrift.status, 409);
    assert.equal((await priceDrift.json() as { error: string }).error, 'QUOTE_CHANGED');
    assert.equal(f.state.orders.length, ordersAfterConfirm);
    f.state.unitPrices.set('doubao-seedance-2-5-260628', 20n);

    // 2. Model catalog default resolution drift (720p -> 1080p)
    f.state.catalog[1]!.capabilities!.defaultResolution = '1080p';
    const specDrift = await f.pilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/retakes`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          canvasId: 'c1',
          expectedRevision: '1',
          batchId: 'b-drift',
          targetNodeId: 'vid-1',
          requestId: 'req-spec-drift',
        }),
      },
    );
    assert.equal(specDrift.status, 409);
    assert.equal((await specDrift.json() as { error: string }).error, 'QUOTE_CHANGED');
    assert.equal(f.state.orders.length, ordersAfterConfirm);
    f.state.catalog[1]!.capabilities!.defaultResolution = '720p';

    // 3. Reference asset content (blob_sha256) drift
    f.state.assets.set('asset-anchor', { blobSha256: sha256Hex('anchor-tampered'), remoteCdnUrl: 'https://cdn.test/anchor.png' });
    const shaDrift = await f.pilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/retakes`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          canvasId: 'c1',
          expectedRevision: '1',
          batchId: 'b-drift',
          targetNodeId: 'vid-1',
          requestId: 'req-sha-drift',
        }),
      },
    );
    assert.equal(shaDrift.status, 409);
    assert.equal((await shaDrift.json() as { error: string }).error, 'QUOTE_CHANGED');
    assert.equal(f.state.orders.length, ordersAfterConfirm);
    f.state.assets.set('asset-anchor', { blobSha256: anchorSha, remoteCdnUrl: 'https://cdn.test/anchor.png' });

    // 4. User edits authored prompt after worker writeback
    Object.assign(f.state.graph.nodes[1]!.data, { status: 'completed', prompt: 'Ocean waves EDITED' });
    f.state.revision = '2';
    const editDrift = await f.pilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/retakes`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          canvasId: 'c1',
          expectedRevision: '2',
          batchId: 'b-drift',
          targetNodeId: 'vid-1',
          requestId: 'req-edit-drift',
        }),
      },
    );
    assert.equal(editDrift.status, 409);
    assert.equal((await editDrift.json() as { error: string }).error, 'QUOTE_CHANGED');
    assert.equal(f.state.orders.length, ordersAfterConfirm);
    assert.equal(f.state.confirmations.get(card.quoteId)!.reservedCost, 0n);
  });

  it('catches price, spec, and asset drift in deferred generation runs.ts before creating any run or order', async () => {
    const anchorSha = sha256Hex('deferred-anchor-v1');
    const f = createQuoteFixture({
      nodes: [
        makeNode('anchor-img', 'image', { outputAssets: [makeAsset('asset-def-1', 'image')] }),
        makeNode('vid-1', 'video', { model: 'opendesign:doubao-seedance-2-5-260628', prompt: 'Deferred shot' }, { x: 200, y: 0 }),
      ],
      edges: [{ id: 'e1', source: 'anchor-img', target: 'vid-1', targetHandle: 'first_frame' }],
      assets: { 'asset-def-1': { blobSha256: anchorSha } },
      unitPrices: { 'doubao-seedance-2-5-260628': 20n },
    });

    // Manually insert a confirmed quote WITHOUT staged orders/jobs yet (simulating deferred start)
    const graphText = JSON.stringify(f.state.graph);
    const fp = fingerprint('p1', { canvasId: 'c1', expectedRevision: '1', batchId: 'b-def' }, graphText);
    const plannedDefSteps = planSteps(f.state.graph, undefined, f.state.catalog);
    const confirmedSnap = buildConfirmedQuoteSnapshot({
      projectId: 'p1',
      canvasId: 'c1',
      expectedRevision: '1',
      batchId: 'b-def',
      nodeScope: null,
      graph: f.state.graph,
      steps: plannedDefSteps,
      unitCosts: new Map([['vid-1', 20n]]),
      specs: new Map([
        [
          'vid-1',
          prepareMediaEstimateSpec(
            { ...(f.state.graph.nodes[1]!.data as Record<string, unknown>), nodeType: 'video' },
            process.env,
            f.state.catalog[1],
          ),
        ],
      ]),
      assetDigests: new Map([['asset-def-1', { blobSha256: anchorSha, remoteCdnUrl: null }]]),
    });
    f.state.confirmations.set('quote-def-1', {
      quoteId: 'quote-def-1',
      batchId: 'b-def',
      nodeId: null,
      inputFingerprint: fp,
      executionId: fp,
      baselineCost: 20n,
      reservedCost: 0n,
      confirmedSnapshot: confirmedSnap,
    });

    // 1. Price changed -> 409 QUOTE_CHANGED, 0 runs/jobs/orders
    f.state.unitPrices.set('doubao-seedance-2-5-260628', 35n);
    const resPrice = await startGenerationRun(f.db, f.bus, ACTOR, {
      project: 'p1',
      canvas: 'c1',
      quoteId: 'quote-def-1',
      sessionHash: SESSION_HASH,
      media: f.media,
    });
    assert.equal('error' in resPrice && resPrice.code, 409);
    assert.equal('error' in resPrice && resPrice.error, 'QUOTE_CHANGED');
    assert.equal(f.state.orders.length, 0);
    f.state.unitPrices.set('doubao-seedance-2-5-260628', 20n);

    // 2. Reference asset SHA changed -> 409 QUOTE_CHANGED, 0 runs/jobs/orders
    f.state.assets.set('asset-def-1', { blobSha256: sha256Hex('tampered'), remoteCdnUrl: null });
    const resAsset = await startGenerationRun(f.db, f.bus, ACTOR, {
      project: 'p1',
      canvas: 'c1',
      quoteId: 'quote-def-1',
      sessionHash: SESSION_HASH,
      media: f.media,
    });
    assert.equal('error' in resAsset && resAsset.code, 409);
    assert.equal('error' in resAsset && resAsset.error, 'QUOTE_CHANGED');
    assert.equal(f.state.orders.length, 0);
    f.state.assets.set('asset-def-1', { blobSha256: anchorSha, remoteCdnUrl: null });

    // 3. Everything matches -> succeeds and stamps bound references onto saved plan!
    const resOk = await startGenerationRun(f.db, f.bus, ACTOR, {
      project: 'p1',
      canvas: 'c1',
      quoteId: 'quote-def-1',
      sessionHash: SESSION_HASH,
      media: f.media,
    });
    assert.ok('created' in resOk && resOk.created === true);
    assert.equal(f.state.orders.length, 1);
    const saved = [...f.state.savedPlans.values()][0]!;
    assert.equal(saved.steps[0]!.mediaInputs?.[0]?.expectedAssetId, 'asset-def-1');
    assert.equal(saved.steps[0]!.mediaInputs?.[0]?.expectedSha256, anchorSha);
  });

  it('uses live catalog and pricing parity on interactive generate-node without rejecting unchanged catalog-dependent quotes', async () => {
    const anchorSha = sha256Hex('interactive-anchor-v1');
    const catalogEntry = makeCatalogEntry('doubao-seedance-2-5-260628', 'video', {
      aspectRatios: ['16:9'],
      resolutions: ['720p', '1080p'],
      defaultResolution: '1080p',
      durations: [5, 8],
      defaultDuration: 8,
      audio: { values: ['off', 'on'], default: 'off' },
    });
    const f = createQuoteFixture({
      nodes: [
        makeNode('anchor-img', 'image', { outputAssets: [makeAsset('asset-int-1', 'image')] }),
        makeNode('vid-1', 'video', { model: 'opendesign:doubao-seedance-2-5-260628', prompt: 'Interactive scene' }, { x: 200, y: 0 }),
      ],
      edges: [{ id: 'e1', source: 'anchor-img', target: 'vid-1', targetHandle: 'first_frame' }],
      assets: { 'asset-int-1': { blobSha256: anchorSha } },
      catalog: [catalogEntry],
      unitPrices: { 'doubao-seedance-2-5-260628': 20n },
    });

    const graphText = JSON.stringify(f.state.graph);
    const fp = fingerprint('p1', { canvasId: 'c1', expectedRevision: '1', batchId: 'b-ig' }, graphText);
    // Snapshot built WITH live catalog (duration resolves to catalog default 8, NOT fallback 5!)
    const plannedSteps = planSteps(f.state.graph, undefined, f.state.catalog);
    assert.equal((JSON.parse(plannedSteps[0]!.body) as { duration?: number }).duration, 8);
    const confirmedSnap = buildConfirmedQuoteSnapshot({
      projectId: 'p1',
      canvasId: 'c1',
      expectedRevision: '1',
      batchId: 'b-ig',
      nodeScope: null,
      graph: f.state.graph,
      steps: plannedSteps,
      unitCosts: new Map([['vid-1', 20n]]),
      specs: new Map([
        [
          'vid-1',
          prepareMediaEstimateSpec(
            { ...(f.state.graph.nodes[1]!.data as Record<string, unknown>), nodeType: 'video' },
            process.env,
            f.state.catalog[0],
          ),
        ],
      ]),
      assetDigests: new Map([['asset-int-1', { blobSha256: anchorSha, remoteCdnUrl: null }]]),
    });
    f.state.confirmations.set('quote-ig-1', {
      quoteId: 'quote-ig-1',
      batchId: 'b-ig',
      nodeId: null,
      inputFingerprint: fp,
      executionId: fp,
      baselineCost: 20n,
      reservedCost: 0n,
      confirmedSnapshot: confirmedSnap,
    });
    f.state.runs.set(fp, { runId: fp, revision: '1' });
    f.state.jobs.push({ jobId: 'job-ig-1', runId: fp, nodeId: 'vid-1', status: 'queued' });

    const storyDoc = createBlankStory({ projectId: 'p1', storyId: 'story-1', title: 'Test Story' });
    const sceneId = storyDoc.nodes[0]!.id;
    storyDoc.nodes[0]!.media = {
      ...storyDoc.nodes[0]!.media,
      kind: 'image',
      sourceCanvasId: 'c1',
      sourceCanvasNodeId: 'vid-1',
    };
    const baseQuery = f.db.query.bind(f.db);
    const wrappedQuery = async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM tv_interactive_stories')) {
        return {
          rows: [{ project_id: 'p1', story_id: 'story-1', draft: storyDoc, owner_member_id: ACTOR.memberId }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM tv_quote_confirmations q')) {
        const row = f.state.confirmations.get(String(params[3]));
        return row
          ? {
              rows: [
                {
                  execution_id: row.executionId,
                  input_fingerprint: row.inputFingerprint,
                  batch_id: row.batchId,
                  node_id: row.nodeId,
                  confirmed_snapshot: row.confirmedSnapshot,
                },
              ],
              rowCount: 1,
            }
          : { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM tv_video_orders') && sql.includes('job_id=ANY')) {
        return { rows: [], rowCount: 0 };
      }
      return baseQuery(sql, params);
    };
    const igDb = {
      query: wrappedQuery,
      connect: async () => ({ query: wrappedQuery, release() {} }),
    } as unknown as Pool;

    const app = new Hono<CloudEnv>();
    app.onError((err, c) => {
      const detail = err as Error & { status?: number; code?: string };
      if (detail.status === 409) return c.json({ error: detail.code ?? 'conflict' }, 409);
      throw err;
    });
    app.use('*', async (c, next) => {
      c.set('actor', ACTOR);
      c.set('sessionSecret', SESSION_SECRET);
      await next();
    });
    interactiveJobsRoutes(app, igDb, f.bus, undefined, f.media);

    const callGenerate = () =>
      app.request('http://opentv.test/story-1/generate-node', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ nodeId: sceneId, target: 'video', quoteId: 'quote-ig-1' }),
      });

    // 1. Live unit price drift -> 409 quote_changed, 0 orders
    f.state.unitPrices.set('doubao-seedance-2-5-260628', 25n);
    const priceDriftRes = await callGenerate();
    assert.equal(priceDriftRes.status, 409);
    assert.equal((await priceDriftRes.json() as { error: string }).error, 'quote_changed');
    assert.equal(f.state.orders.length, 0);
    f.state.unitPrices.set('doubao-seedance-2-5-260628', 20n);

    // 2. Live catalog default duration drift (8 -> 5) -> 409 quote_changed, 0 orders
    f.state.catalog[0]!.capabilities!.defaultDuration = 5;
    const specDriftRes = await callGenerate();
    assert.equal(specDriftRes.status, 409);
    assert.equal((await specDriftRes.json() as { error: string }).error, 'quote_changed');
    assert.equal(f.state.orders.length, 0);
    f.state.catalog[0]!.capabilities!.defaultDuration = 8;

    // 3. Unchanged catalog + price + anchor SHA -> 202 Accepted (NOT falsely rejected!)
    const okRes = await callGenerate();
    assert.equal(okRes.status, 202);
    assert.equal(f.state.orders.length, 1);
    const saved = f.state.savedPlans.get(fp)!;
    assert.equal((JSON.parse(saved.steps[0]!.body) as { duration?: number }).duration, 8);
    assert.equal(saved.steps[0]!.mediaInputs?.[0]?.expectedAssetId, 'asset-int-1');
    assert.equal(saved.steps[0]!.mediaInputs?.[0]?.expectedSha256, anchorSha);
  });

  it('supports post-writeback retakes and catches drift in internal SuperAgent POST /produce', async () => {
    const f = createQuoteFixture({
      nodes: [
        makeNode('img-1', 'image', { model: 'opendesign:nano-banana-3', prompt: 'Storyboard panel 1', batchCount: 4 }),
        makeNode('img-2', 'image', { model: 'opendesign:nano-banana-3', prompt: 'Storyboard panel 2', batchCount: 2 }, { x: 200, y: 0 }),
      ],
      // baseline = 6 * 10 = 60 -> retakeCap = 12 -> 1 retake at 10 fits
      unitPrices: { 'nano-banana-3': 10n },
    });

    const { card } = await f.previewAndConfirm('b-int');

    // Simulate worker writeTake bumping canvas revision 1 -> 2
    Object.assign(f.state.graph.nodes[0]!.data, {
      status: 'completed',
      lastJobId: f.state.jobs[0]!.jobId,
      outputAssets: [{ id: f.state.jobs[0]!.jobId, kind: 'image' }],
    });
    f.state.revision = '2';

    // 1. Price drift caught on internal retake -> 409 QUOTE_CHANGED
    f.state.unitPrices.set('nano-banana-3', 15n);
    const driftRes = await f.internalApp.request('http://opentv.test/projects/p1/produce', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-service-token': INTERNAL_TOKEN,
      },
      body: JSON.stringify({
        workspaceId: ACTOR.workspaceId,
        workspaceType: 'personal',
        memberId: ACTOR.memberId,
        projectId: 'p1',
        canvasId: 'c1',
        quoteId: card.quoteId,
        expectedRevision: '1',
        batchId: 'b-int',
        stage: 'retake',
        targetNodeId: 'img-1',
        requestId: 'req-int-drift',
      }),
    });
    assert.equal(driftRes.status, 409);
    assert.equal(f.state.confirmations.get(card.quoteId)!.reservedCost, 0n);

    // 2. Price restored -> internal post-writeback retake succeeds with 202 and reserves 10 credits!
    f.state.unitPrices.set('nano-banana-3', 10n);
    const okRes = await f.internalApp.request('http://opentv.test/projects/p1/produce', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-service-token': INTERNAL_TOKEN,
      },
      body: JSON.stringify({
        workspaceId: ACTOR.workspaceId,
        workspaceType: 'personal',
        memberId: ACTOR.memberId,
        projectId: 'p1',
        canvasId: 'c1',
        quoteId: card.quoteId,
        expectedRevision: '1',
        batchId: 'b-int',
        stage: 'retake',
        targetNodeId: 'img-1',
        requestId: 'req-int-ok',
      }),
    });
    assert.equal(okRes.status, 202);
    const okJson = (await okRes.json()) as { revision: string; retake: boolean };
    assert.equal(okJson.retake, true);
    assert.equal(okJson.revision, '2');
    assert.equal(f.state.confirmations.get(card.quoteId)!.reservedCost, 10n);
  });

  it('aborts worker dispatch with UPSTREAM_ASSET_CHANGED and zero upload/submit calls when bound upstream asset ID or bytes drift', async () => {
    const validBytesA = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const validBytesB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 5, 6, 7, 8]);
    const tamperedBytesB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9, 9, 9]);
    const shaA = sha256Hex(validBytesA);
    const shaB = sha256Hex(validBytesB);

    async function runDispatchCase(opts: {
      canvasAssetIdA: string;
      bytesB: Uint8Array;
    }) {
      let uploadCalls = 0;
      let submitCalls = 0;
      const recordedFailures: Array<{ code: string; message: string }> = [];

      const stepBody = JSON.stringify({
        model: 'doubao-seedance-2-5-260628',
        prompt: 'Motion',
        duration: 5,
        resolution: '720p',
        ratio: '16:9',
        generate_audio: false,
      });
      const step: Step = {
        nodeId: 'vid-1',
        parents: [],
        body: stepBody,
        modality: 'video',
        mediaInputs: [
          { sourceNodeId: 'anchor-a', role: 'first_frame', expectedAssetId: 'asset-a', expectedSha256: shaA },
          { sourceNodeId: 'anchor-b', role: 'last_frame', expectedAssetId: 'asset-b', expectedSha256: shaB },
        ],
      };

      const orderRow = {
        workspaceId: 'ws-1',
        job_id: 'job-1',
        run_id: 'run-1',
        node_id: 'vid-1',
        project_id: 'p1',
        canvas_id: 'c1',
        order_seq: '1',
        idempotency_key: 'idem-1',
        request_body_sha256: digest(stepBody),
        quote_id: 'q1',
        execution_id: 'run-1',
        modality: 'video',
        status: 'queued',
        task_id: null,
        uncertain_since: null,
        memberId: ACTOR.memberId,
        role: ACTOR.role,
        wait: 0,
      };

      const fakeDb = {
        async query(sql: string, params: unknown[] = []) {
          if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) {
            return { rows: [orderRow], rowCount: 1 };
          }
          if (sql.includes('FROM tv_auth_sessions')) {
            return { rows: [{ auth_user_id: 'auth-user-1', app_user_id: ACTOR.appUserId }], rowCount: 1 };
          }
          if (sql.includes('FROM tv_canvases')) {
            return {
              rows: [
                {
                  graph: {
                    nodes: [
                      { id: 'anchor-a', type: 'image', data: { outputAssets: [{ id: opts.canvasAssetIdA, kind: 'image' }] } },
                      { id: 'anchor-b', type: 'image', data: { outputAssets: [{ id: 'asset-b', kind: 'image' }] } },
                      { id: 'vid-1', type: 'video', data: {} },
                    ],
                  },
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('SELECT status FROM tv_jobs')) {
            return { rows: [{ status: 'submitting' }], rowCount: 1 };
          }
          if (sql.includes('UPDATE tv_jobs SET status=$3, error_code=$4')) {
            recordedFailures.push({ code: String(params[3]), message: String(params[4]) });
          }
          return { rows: [], rowCount: 1 };
        },
        async connect() {
          return {
            query: fakeDb.query,
            release() {},
          };
        },
      } as unknown as Pool;

      const fakeApi = {
        membership: async () => ACTOR,
        uploadMedia: async () => {
          uploadCalls++;
          return 'amr-asset-id';
        },
        submit: async () => {
          submitCalls++;
          return new Response(JSON.stringify({ task_id: 'vwt_1' }), { status: 200 });
        },
        task: async () => new Response('{}', { status: 200 }),
        cancel: async () => {},
      } as unknown as Amr;

      const fakeServices = {
        bus: {
          client: {
            async publish() {
              return 0;
            },
          },
          queue: {
            async add() {},
          },
          async enqueue() {},
          async load() {
            return { sessionHash: SESSION_HASH, steps: [step] };
          },
          async reserve() {
            return true;
          },
          async release() {},
          async save() {},
          async close() {},
        } as unknown as Transport,
        media: {
          cancel: async () => 'cancelled' as const,
          save: async () => ({ sha: shaA, size: 8 }),
          readAsset: async (_db: Pool, _ws: string, _proj: string, assetId: string) => {
            if (assetId === 'asset-a') return { bytes: validBytesA, contentType: 'image/png' };
            if (assetId === 'asset-b') return { bytes: opts.bytesB, contentType: 'image/png' };
            return null;
          },
        },
      };

      await dispatch(fakeDb, fakeApi, fakeServices, { workspaceId: 'ws-1', jobId: 'job-1' });
      return { uploadCalls, submitCalls, recordedFailures };
    }

    // 1. Upstream canvas node swapped asset ID before worker dispatch -> 0 uploads, 0 submits
    const swappedId = await runDispatchCase({ canvasAssetIdA: 'asset-a-replaced', bytesB: validBytesB });
    assert.equal(swappedId.uploadCalls, 0);
    assert.equal(swappedId.submitCalls, 0);
    assert.equal(swappedId.recordedFailures[0]?.code, 'UPSTREAM_ASSET_CHANGED');

    // 2. Second reference asset bytes tampered -> 0 uploads (not even first ref!), 0 submits
    const tamperedBytes = await runDispatchCase({ canvasAssetIdA: 'asset-a', bytesB: tamperedBytesB });
    assert.equal(tamperedBytes.uploadCalls, 0);
    assert.equal(tamperedBytes.submitCalls, 0);
    assert.equal(tamperedBytes.recordedFailures[0]?.code, 'UPSTREAM_ASSET_CHANGED');
  });

  it('canonicalizeGraphInputs strips writebacks only on execution nodes while keeping anchor assets immutable', () => {
    const graph = {
      nodes: [
        makeNode('anchor', 'image', { outputAssets: [makeAsset('a1', 'image')] }),
        makeNode('quoted', 'video', { model: 'm1', prompt: 'p1' }, { x: 100, y: 0 }),
      ],
      edges: [{ id: 'e1', source: 'anchor', target: 'quoted' }],
    };
    const snap = buildConfirmedQuoteSnapshot({
      projectId: 'p1',
      canvasId: 'c1',
      expectedRevision: '1',
      batchId: 'b1',
      nodeScope: null,
      graph,
      steps: [{ nodeId: 'quoted', parents: [], body: '{"model":"m1"}', modality: 'video' }],
      unitCosts: new Map([['quoted', 10n]]),
      specs: new Map(),
      assetDigests: new Map(),
    });

    // Writeback on quoted node is allowed
    const afterWriteback = structuredClone(graph);
    Object.assign(afterWriteback.nodes[1]!.data, {
      status: 'completed',
      outputAssets: [{ id: 'out-1' }],
      takes: [{ id: 't1' }],
      activeTakeIndex: 0,
      lastJobId: 'j1',
    });
    assert.equal(verifyCanonicalCanvasUnchanged(snap, afterWriteback), true);

    // Mutating outputAssets on non-quoted anchor node is strictly rejected
    const afterAnchorSwap = structuredClone(afterWriteback);
    Object.assign(afterAnchorSwap.nodes[0]!.data, { outputAssets: [{ id: 'a2' }] });
    assert.equal(verifyCanonicalCanvasUnchanged(snap, afterAnchorSwap), false);
  });

  it('keeps services/opentv-api/server/db/migrations/atlas.sum bit-for-bit valid', () => {
    const migDir = join(import.meta.dirname, '../../db/migrations');
    const sqlFiles = readdirSync(migDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    assert.ok(sqlFiles.includes('20261224190000_quote_confirmed_snapshot.sql'));

    const rolling = createHash('sha256');
    const lines: string[] = [];
    const total = createHash('sha256');
    for (const file of sqlFiles) {
      rolling.update(file, 'utf8');
      rolling.update(readFileSync(join(migDir, file)));
      const b64 = rolling.copy().digest('base64');
      lines.push(`${file} h1:${b64}`);
      total.update(file, 'utf8');
      total.update(b64, 'utf8');
    }
    const expected = [`h1:${total.digest('base64')}`, ...lines, ''].join('\n');
    const actual = readFileSync(join(migDir, 'atlas.sum'), 'utf8');
    assert.equal(actual, expected);
  });

  const pgUrl = process.env.OPENTV_TEST_DATABASE_URL || process.env.TEST_DATABASE_URL;
  it('runs end-to-end confirm, writeback retake, and drift rejection on real PostgreSQL', { skip: !pgUrl }, async (t) => {
    const schema = 'opend8891_' + randomUUID().replaceAll('-', '');
    const admin = new Client({ connectionString: pgUrl });
    await admin.connect();
    const pool = new Pool({ connectionString: pgUrl, options: `-c search_path=${schema}` });
    t.after(async () => {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.query(`SET search_path TO ${schema}`);
    const migDir = join(import.meta.dirname, '../../db/migrations');
    for (const file of readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
      await admin.query(readFileSync(join(migDir, file), 'utf8'));
    }

    const anchorSha = sha256Hex('real-pg-anchor-v1');
    const tamperedSha = sha256Hex('real-pg-anchor-v2');
    await pool.query(
      `INSERT INTO tv_projects (workspace_id, project_id, owner_member_id, title) VALUES ($1, 'p1', $2, 'PG Test')`,
      [ACTOR.workspaceId, ACTOR.memberId],
    );
    await pool.query(
      `INSERT INTO tv_workspace_blobs (workspace_id, sha256, s3_key, size_bytes)
       VALUES ($1, $2, $3, 128), ($1, $4, $5, 128)`,
      [
        ACTOR.workspaceId,
        anchorSha,
        `ws/${ACTOR.workspaceId}/blobs/${anchorSha}`,
        tamperedSha,
        `ws/${ACTOR.workspaceId}/blobs/${tamperedSha}`,
      ],
    );
    await pool.query(
      `INSERT INTO tv_project_assets (workspace_id, project_id, asset_id, blob_sha256)
       VALUES ($1, 'p1', 'asset-anchor-pg', $2)`,
      [ACTOR.workspaceId, anchorSha],
    );
    await pool.query(
      `INSERT INTO tv_auth_sessions (session_sha256, auth_user_id, app_user_id, workspace_id, expires_at)
       VALUES ($1, 'auth-user-1', $2, $3, now() + interval '1 hour')`,
      [SESSION_HASH, ACTOR.appUserId, ACTOR.workspaceId],
    );

    const initialGraph = {
      aspectRatio: '16:9',
      nodes: [
        {
          id: 'anchor-img',
          type: 'image',
          position: { x: 0, y: 0 },
          data: { outputAssets: [{ id: 'asset-anchor-pg', kind: 'image' }] },
        },
        {
          id: 'vid-1',
          type: 'video',
          position: { x: 200, y: 0 },
          data: {
            model: 'opendesign:doubao-seedance-2-5-260628',
            prompt: 'PG real canvas test',
            durationSec: 5,
            generateAudio: false,
            batchCount: 4,
          },
        },
        {
          id: 'img-1',
          type: 'image',
          position: { x: 400, y: 0 },
          data: {
            model: 'opendesign:nano-banana-3',
            prompt: 'PG keyframe',
            batchCount: 2,
          },
        },
      ],
      edges: [{ id: 'e1', source: 'anchor-img', target: 'vid-1', targetHandle: 'first_frame' }],
    };
    await pool.query(
      `INSERT INTO tv_canvases (workspace_id, project_id, canvas_id, graph) VALUES ($1, 'p1', 'c1', $2::jsonb)`,
      [ACTOR.workspaceId, JSON.stringify(initialGraph)],
    );

    const savedPlans = new Map<string, StoredPlan>();
    const bus = {
      client: { async publish() { return 0; } },
      queue: { async add() {} },
      async enqueue() {},
      async reserve() { return true; },
      async release() {},
      async save(_ws: string, runId: string, plan: StoredPlan) { savedPlans.set(runId, structuredClone(plan)); },
      async load(_ws: string, runId: string) { return savedPlans.get(runId) ?? null; },
      async close() {},
    } as unknown as Transport;

    const catalog: CloudCatalogModelEntry[] = [
      makeCatalogEntry('nano-banana-3', 'image', {
        aspectRatios: ['16:9'],
        resolutions: ['1K'],
        defaultResolution: '1K',
      }),
      makeCatalogEntry('doubao-seedance-2-5-260628', 'video', {
        aspectRatios: ['16:9'],
        resolutions: ['720p', '1080p'],
        defaultResolution: '720p',
        durations: [5, 8],
        defaultDuration: 5,
        audio: { values: ['off', 'on'], default: 'off' },
      }),
    ];
    let vidPrice = 20n;
    const media: QuoteMediaEstimator = {
      async catalog() { return structuredClone(catalog); },
      prepareEstimate(spec, entry) { return prepareMediaEstimateSpec(spec, process.env, entry); },
      async estimateUnit(_actor, spec, entry) {
        const prepared = prepareMediaEstimateSpec(spec, process.env, entry);
        return prepared.bareModel === 'doubao-seedance-2-5-260628' ? vidPrice : 10n;
      },
      async estimate(_actor, spec, entry) {
        const prepared = prepareMediaEstimateSpec(spec, process.env, entry);
        const unit = prepared.bareModel === 'doubao-seedance-2-5-260628' ? vidPrice : 10n;
        return unit * BigInt(prepared.batchCount);
      },
    };

    const pilotApp = new Hono<CloudEnv>();
    pilotApp.use('*', async (c, next) => {
      c.set('actor', ACTOR);
      c.set('sessionSecret', SESSION_SECRET);
      await next();
    });
    pilotApp.route('/', quotes(pool, makeFakeAmr(), media, QUOTE_SECRET, () => bus));

    const internalApp = internalSuperAgentRoutes(pool, INTERNAL_TOKEN, {
      quoteSecret: QUOTE_SECRET,
      bus,
      media,
      listCloudModels: async () => structuredClone(catalog),
    });

    // 1. Preview & confirm on real PostgreSQL (baseline = 4*20 + 2*10 = 100 -> retakeCap = 20)
    const pRes = await pilotApp.request('http://opentv.test/projects/p1/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c1', expectedRevision: '1', batchId: 'b-pg' }),
    });
    assert.equal(pRes.status, 200);
    const card = (await pRes.json()) as { quoteId: string; baselineCost: string; retakeCap: string };
    assert.equal(card.baselineCost, '100');
    assert.equal(card.retakeCap, '20');

    const cRes = await pilotApp.request(`http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c1', expectedRevision: '1', batchId: 'b-pg' }),
    });
    assert.equal(cRes.status, 200);

    // Verify confirmed_snapshot persisted in PostgreSQL
    const { rows: [confRow] } = await pool.query<{ confirmed_snapshot: ConfirmedQuoteSnapshot | null }>(
      `SELECT confirmed_snapshot FROM tv_quote_confirmations WHERE workspace_id = $1 AND quote_id = $2`,
      [ACTOR.workspaceId, card.quoteId],
    );
    assert.ok(confRow?.confirmed_snapshot);
    assert.equal(confRow!.confirmed_snapshot!.nodes['vid-1']!.references[0]!.blobSha256, anchorSha);

    // 2. Simulate worker writeback updating canvas & bumping revision 1 -> 2
    const writtenGraph = structuredClone(initialGraph);
    Object.assign(writtenGraph.nodes[1]!.data, {
      status: 'completed',
      outputAssets: [{ id: 'vid-out-1', kind: 'video' }],
      takes: [{ id: 't1', orderSeq: 1 }],
      activeOrderSeq: 1,
      activeTakeIndex: 0,
      lastJobId: 'j-done',
    });
    await pool.query(
      `UPDATE tv_canvases SET graph = $2::jsonb, revision = revision + 1
       WHERE workspace_id = $1 AND project_id = 'p1' AND canvas_id = 'c1'`,
      [ACTOR.workspaceId, JSON.stringify(writtenGraph)],
    );

    const ordersCount = async () =>
      Number((await pool.query<{ cnt: string }>('SELECT count(*)::text AS cnt FROM tv_video_orders')).rows[0]!.cnt);
    const beforeRetakes = await ordersCount();

    // 3. Price drift on real PostgreSQL -> 409 QUOTE_CHANGED, 0 new orders
    vidPrice = 30n;
    const priceDriftRes = await pilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/retakes`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          canvasId: 'c1',
          expectedRevision: '1',
          batchId: 'b-pg',
          targetNodeId: 'vid-1',
          requestId: 'pg-req-price',
        }),
      },
    );
    assert.equal(priceDriftRes.status, 409);
    assert.equal(await ordersCount(), beforeRetakes);
    vidPrice = 20n;

    // 4. Anchor asset blob_sha256 mutated in tv_project_assets -> 409 QUOTE_CHANGED, 0 new orders
    await pool.query(
      `UPDATE tv_project_assets SET blob_sha256 = $2 WHERE workspace_id = $1 AND project_id = 'p1' AND asset_id = 'asset-anchor-pg'`,
      [ACTOR.workspaceId, tamperedSha],
    );
    const assetDriftRes = await pilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/retakes`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          canvasId: 'c1',
          expectedRevision: '2',
          batchId: 'b-pg',
          targetNodeId: 'vid-1',
          requestId: 'pg-req-asset',
        }),
      },
    );
    assert.equal(assetDriftRes.status, 409);
    assert.equal(await ordersCount(), beforeRetakes);
    await pool.query(
      `UPDATE tv_project_assets SET blob_sha256 = $2 WHERE workspace_id = $1 AND project_id = 'p1' AND asset_id = 'asset-anchor-pg'`,
      [ACTOR.workspaceId, anchorSha],
    );

    // 5. Post-writeback retake via Pilot (img-1 = 10 credits) AND internal SuperAgent (img-1 = 10 credits) both succeed!
    const pilotRetakeRes = await pilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/retakes`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          canvasId: 'c1',
          expectedRevision: '1',
          batchId: 'b-pg',
          targetNodeId: 'img-1',
          requestId: 'pg-req-pilot-ok',
        }),
      },
    );
    assert.equal(pilotRetakeRes.status, 200);
    assert.equal(await ordersCount(), beforeRetakes + 1);

    const internalRetakeRes = await internalApp.request('http://opentv.test/projects/p1/produce', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-service-token': INTERNAL_TOKEN },
      body: JSON.stringify({
        workspaceId: ACTOR.workspaceId,
        workspaceType: 'personal',
        memberId: ACTOR.memberId,
        projectId: 'p1',
        canvasId: 'c1',
        quoteId: card.quoteId,
        expectedRevision: '2',
        batchId: 'b-pg',
        stage: 'retake',
        targetNodeId: 'img-1',
        requestId: 'pg-req-internal-ok',
      }),
    });
    assert.equal(internalRetakeRes.status, 202);
    assert.equal(await ordersCount(), beforeRetakes + 2);

    const { rows: [budgetRow] } = await pool.query<{ reserved_cost: string }>(
      `SELECT reserved_cost::text FROM tv_quote_confirmations WHERE workspace_id = $1 AND quote_id = $2`,
      [ACTOR.workspaceId, card.quoteId],
    );
    assert.equal(budgetRow!.reserved_cost, '20');
  });

  it('loads live catalog upfront during quote preview/confirm so catalog-default models match /models/estimate and never fail retakes with unit price drift', async () => {
    const dynamicCatalog: CloudCatalogModelEntry[] = [
      makeCatalogEntry('nano-banana-2', 'image', {
        resolutions: ['1K', '2K', '4K'],
        defaultResolution: '2K',
      }),
      makeCatalogEntry('happywan-prime', 'video', {
        resolutions: ['480p', '720p', '1080p'],
        defaultResolution: '480p',
        durations: [5, 10],
        defaultDuration: 5,
      }),
    ];

    const nodes = [
      // Omitted explicit resolution: fallback would use 1K/720p, whereas live catalog defaults to 2K/480p.
      makeNode('img-nb2', 'image', { model: 'opendesign:nano-banana-2', prompt: 'Red apple', batchCount: 4 }),
      makeNode('img-nb2-b', 'image', { model: 'opendesign:nano-banana-2', prompt: 'Blue pear', batchCount: 4 }, { x: 100, y: 0 }),
      makeNode('vid-hwp', 'video', { model: 'opendesign:happywan-prime', prompt: 'Ocean waves', batchCount: 4 }, { x: 200, y: 0 }),
    ];

    // Price depends on resolved resolution (mirroring live AMR pricing/estimate):
    // nano-banana-2: 1K=800, 2K=1200; happywan-prime: 480p=3400, 720p=7001.
    const priceBySpec = (bareModel: string, amrBody: Record<string, unknown> | null): bigint => {
      if (bareModel === 'nano-banana-2') {
        return amrBody?.resolution === '2K' ? 1200n : 800n;
      }
      if (bareModel === 'happywan-prime') {
        return amrBody?.resolution === '480p' ? 3400n : 7001n;
      }
      throw new Error(`Unexpected model ${bareModel}`);
    };

    const f = createQuoteFixture({
      nodes,
      catalog: dynamicCatalog,
      unitPrices: { 'nano-banana-2': 1200n, 'happywan-prime': 3400n },
    });

    // Replace fixture's model-only estimator with a resolution-sensitive AMR estimator.
    let catalogCalls = 0;
    let failCatalog = false;
    const specAwareMedia: QuoteMediaEstimator = {
      async catalog() {
        catalogCalls += 1;
        if (failCatalog) throw new Error('AMR catalog temporarily unavailable');
        return structuredClone(dynamicCatalog);
      },
      prepareEstimate(spec, entry) {
        return prepareMediaEstimateSpec(spec, process.env, entry);
      },
      async estimateUnit(_actor, spec, entry) {
        const prepared = prepareMediaEstimateSpec(spec, process.env, entry);
        return priceBySpec(prepared.bareModel, prepared.amrBody);
      },
      async estimate(_actor, spec, entry) {
        const prepared = prepareMediaEstimateSpec(spec, process.env, entry);
        return priceBySpec(prepared.bareModel, prepared.amrBody) * BigInt(prepared.batchCount);
      },
    };

    const specPilotApp = new Hono<CloudEnv>();
    specPilotApp.use('*', async (c, next) => {
      c.set('actor', ACTOR);
      c.set('sessionSecret', SESSION_SECRET);
      await next();
    });
    specPilotApp.route('/', quotes(f.db, makeFakeAmr(), specAwareMedia, QUOTE_SECRET, () => f.bus));

    const specInternalApp = internalSuperAgentRoutes(f.db, INTERNAL_TOKEN, {
      quoteSecret: QUOTE_SECRET,
      bus: f.bus,
      media: specAwareMedia,
      listCloudModels: async () => structuredClone(dynamicCatalog),
    });

    // 1. Both Pilot quote preview and SuperAgent internal preview price at catalog defaults:
    //    4 * 1200 + 4 * 1200 + 4 * 3400 = 23200 (retakeCap = 4640 >= 1200 + 3400),
    //    NOT un-cataloged fallback 4 * 800 + 4 * 800 + 4 * 7001 = 34404.
    const previewRes = await specPilotApp.request('http://opentv.test/projects/p1/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c1', expectedRevision: '1', batchId: 'b-cat-parity' }),
    });
    assert.equal(previewRes.status, 200);
    const card = (await previewRes.json()) as { quoteId: string; baselineCost: string; retakeCap: string };
    assert.equal(card.baselineCost, '23200');
    assert.equal(card.retakeCap, '4640');

    const internalPreviewRes = await specInternalApp.request('http://opentv.test/projects/p1/quotes/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-service-token': INTERNAL_TOKEN },
      body: JSON.stringify({
        workspaceId: ACTOR.workspaceId,
        workspaceType: 'personal',
        memberId: ACTOR.memberId,
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-cat-parity',
      }),
    });
    assert.equal(internalPreviewRes.status, 200);
    const internalCard = (await internalPreviewRes.json()) as { quoteId: string; baselineCost: string };
    assert.equal(internalCard.baselineCost, '23200');
    assert.equal(internalCard.quoteId, card.quoteId, 'SuperAgent preview quoteId must match Pilot confirm HMAC');

    // 2. Confirm persists matching catalog-resolved unitCredits and estimateBody without calling catalog twice.
    const beforeConfirmCatalogCalls = catalogCalls;
    const confirmRes = await specPilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/confirm`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ canvasId: 'c1', expectedRevision: '1', batchId: 'b-cat-parity' }),
      },
    );
    assert.equal(confirmRes.status, 200);
    assert.equal(catalogCalls - beforeConfirmCatalogCalls, 1, 'confirm should reuse pricingCatalog without redundant catalog call');

    const snapshot = f.state.confirmations.get(card.quoteId)?.confirmedSnapshot;
    assert.ok(snapshot);
    assert.equal(snapshot!.nodes['img-nb2']!.unitCredits, '1200');
    assert.equal(snapshot!.nodes['img-nb2']!.estimateBody?.resolution, '2K');
    assert.equal(snapshot!.nodes['vid-hwp']!.unitCredits, '3400');
    assert.equal(snapshot!.nodes['vid-hwp']!.estimateBody?.resolution, '480p');

    // 3. Post-confirm retakes via Pilot AND SuperAgent pass strict parity verification (zero false 409 unit price drift).
    const retakeImg = await specPilotApp.request(
      `http://opentv.test/projects/p1/quote-confirmations/${card.quoteId}/retakes`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          canvasId: 'c1',
          expectedRevision: '1',
          batchId: 'b-cat-parity',
          targetNodeId: 'img-nb2',
          requestId: 'req-nb2-retake',
        }),
      },
    );
    assert.equal(retakeImg.status, 200);

    const retakeVidInternal = await specInternalApp.request('http://opentv.test/projects/p1/produce', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-service-token': INTERNAL_TOKEN },
      body: JSON.stringify({
        workspaceId: ACTOR.workspaceId,
        workspaceType: 'personal',
        memberId: ACTOR.memberId,
        projectId: 'p1',
        canvasId: 'c1',
        quoteId: card.quoteId,
        expectedRevision: '1',
        batchId: 'b-cat-parity',
        stage: 'retake',
        targetNodeId: 'vid-hwp',
        requestId: 'req-hwp-retake',
      }),
    });
    assert.equal(retakeVidInternal.status, 202);

    // 4. Fail-open: transient catalog outage does not block quoting.
    failCatalog = true;
    const failOpenRes = await specPilotApp.request('http://opentv.test/projects/p1/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c1', expectedRevision: '1', batchId: 'b-cat-failopen', nodeId: 'img-nb2' }),
    });
    assert.equal(failOpenRes.status, 200);
    assert.equal(((await failOpenRes.json()) as { baselineCost: string }).baselineCost, '3200');
  });
});
