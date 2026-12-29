import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { describe, it, type TestContext } from 'node:test';
import { Client, Pool } from 'pg';
import {
  INTERNAL_SERVICE_TOKEN_HEADER,
  type TvCanvasGraphDocument,
} from '../../../../../packages/opentv-contracts/index.ts';
import { createPlaySession, stepPlaySession } from '../../../../../packages/opentv-shared/interactive-engine.ts';
import { createBlankStory } from '../../../../../packages/opentv-shared/interactive-templates.ts';
import { normalizeNodeSettings, normalizeStorySettings } from './internal-interactive-normalize.ts';
import { defaultEstimateNodeCredits, internalSuperAgentRoutes, preserveServerNodeOutputs } from './internal.ts';
import {
  canonicalQuoteNodeScope,
  fingerprint as pilotQuoteFingerprint,
  signQuoteCard,
} from '../pilot/quotes.ts';
import { media as pilotMedia } from '../pilot/media.ts';
import { pilot as openTvPilotRouter } from '../pilot/index.ts';
import { storySchema } from './interactive/schema.ts';
import { jobDiagnosticView, jobResponse, type Transport } from '../workers/gen/queue.ts';
import type { Plan } from '../workers/gen/plan.ts';
import { dispatch as dispatchVideoOrder, inspectDue } from '../workers/gen/orders.ts';
import { writeTake } from '../workers/gen/media.ts';
import type { Amr } from '../auth/amr.ts';
import { migrate } from '../../db/migrate.ts';

describe('OpenTV Internal SuperAgent Contract #2 Routes & Hardening', () => {
  it('enforces auth, single-write canvas create, author normalization, quote/retake parity with 0 jobs on failure, honest sculta/adapt, canonical interactive stories, and legacy deprecation', async () => {
    const token = 'test-internal-service-token-1234567890';
    const graph: TvCanvasGraphDocument = {
      aspectRatio: '9:16',
      nodes: [
        { id: 'script-1', type: 'script', data: { label: 'Beat 1', prompt: 'Opening beat' } },
        { id: 'shot-1', type: 'video', data: { label: 'Shot 1', prompt: 'Scene 1', durationSec: 5, model: 'happywan-i2v', estimatedCredits: 80 } },
        { id: 'shot-2', type: 'video', data: { label: 'Shot 2', prompt: 'Scene 2', durationSec: 5, model: 'happywan-i2v', estimatedCredits: 20 } },
        { id: 'shot-big', type: 'video', data: { label: 'Shot Big', prompt: 'Scene 3', durationSec: 5, model: 'happywan-i2v', estimatedCredits: 25 } },
      ],
      edges: [{ id: 'e-1', source: 'script-1', target: 'shot-1' }],
    };
    const batchGraph: TvCanvasGraphDocument = {
      aspectRatio: '9:16',
      nodes: [
        { id: 'script-1', type: 'script', data: { label: 'Beat 1', prompt: 'Opening beat' } },
        { id: 'shot-1', type: 'video', data: { label: 'Shot 1', prompt: 'Scene 1', durationSec: 5, model: 'happywan-i2v', estimatedCredits: 80 } },
        { id: 'shot-2', type: 'video', data: { label: 'Shot 2', prompt: 'Scene 2', durationSec: 5, model: 'happywan-i2v', estimatedCredits: 20 } },
      ],
      edges: [{ id: 'e-1', source: 'script-1', target: 'shot-1' }],
    };

    let activeGraph = batchGraph;
    let activeGraphText =
      '{ "edges": [ { "id": "e-1", "source": "script-1", "target": "shot-1" } ], "nodes": [ { "id": "script-1", "data": { "label": "Beat 1", "prompt": "Opening beat" }, "type": "script" }, { "id": "shot-1", "data": { "label": "Shot 1", "model": "happywan-i2v", "prompt": "Scene 1", "durationSec": 5, "estimatedCredits": 80 }, "type": "video" }, { "id": "shot-2", "data": { "label": "Shot 2", "model": "happywan-i2v", "prompt": "Scene 2", "durationSec": 5, "estimatedCredits": 20 }, "type": "video" } ], "aspectRatio": "9:16" }';

    const fp = pilotQuoteFingerprint('p1', { canvasId: 'c1', expectedRevision: '1', batchId: 'b1' }, activeGraphText);
    const expectedTupleHash = createHash('sha256')
      .update(JSON.stringify(['p1', 'c1', '1', 'b1', null, activeGraphText]))
      .digest('hex');
    assert.equal(fp, expectedTupleHash, 'pilot/quotes.ts fingerprint must match canonical 6-tuple SHA-256 over raw graph::text');

    let quoteConfirmedInDb = false;
    let confirmedQuoteNodeId: string | null = null;
    let confirmedQuoteFp = fp;
    let confirmedBaseline = 100n;
    let reservedCost = 0n;
    const insertedJobs: string[] = [];
    const progress: Array<{ runCreatedAt: string }> = [];
    const enqueuedBusJobs: string[] = [];
    let canvasInsertCount = 0;
    let canvasUpdateCount = 0;
    let createdCanvasGraph: Record<string, unknown> | undefined;
    let authoredCanvasGraph: TvCanvasGraphDocument | undefined;
    const interactiveWrites: Array<{ projectId: string; storyId: string }> = [];

    const existingStory = createBlankStory({ projectId: 'p1', storyId: 'story-existing', title: 'Ep 1', aspectRatio: '9:16' });
    existingStory.revision = 'rev-initial';
    existingStory.nodes = [
      {
        id: 'scene-1',
        code: '01',
        title: 'Opening',
        role: 'branch',
        position: { x: 64, y: 64 },
        media: { kind: 'placeholder', durationMs: 8000 },
        choices: [{ id: 'ch-1', label: 'Enter alley', targetNodeId: 'scene-2' }],
        events: [],
      },
      {
        id: 'scene-2',
        code: '02',
        title: 'Ending',
        role: 'ending',
        position: { x: 420, y: 64 },
        media: { kind: 'placeholder', durationMs: 8000 },
        choices: [],
        events: [],
        ending: { id: 'end-1', title: 'Dawn', kind: 'good' },
      },
    ];
    const otherProjStory = createBlankStory({ projectId: 'p-other', storyId: 'story-other-proj', title: 'Other', aspectRatio: '16:9' });
    const interactiveRows = new Map<string, { project_id: string; story_id: string; draft: Record<string, unknown> }>([
      ['story-existing', { project_id: 'p1', story_id: 'story-existing', draft: existingStory as unknown as Record<string, unknown> }],
      ['story-other-proj', { project_id: 'p-other', story_id: 'story-other-proj', draft: otherProjStory as unknown as Record<string, unknown> }],
    ]);

    const adaptDoc = {
      version: 1 as const,
      updatedAt: '2026-12-20T00:00:00.000Z',
      media: {},
      analysis: {
        id: 'an-ready',
        sourceTitle: 'Neon Heist',
        sourceKind: 'story',
        aspectRatio: '9:16' as const,
        createdAt: '2026-12-20T00:00:00.000Z',
        suggestions: [],
      },
      runs: {
        'run-drafted': {
          draft: {
            analysisId: 'an-ready',
            runId: 'run-drafted',
            adaptedTitle: 'Cyber Heist Ep 1',
            recommendedVideoModel: 'happywan-i2v',
            aspectRatio: '9:16' as const,
            shots: [
              { index: 1, title: 'Hook', durationSec: 5, visualPrompt: 'Rainy roof', motionPrompt: 'Slow push-in' },
              { index: 2, title: 'Twist', durationSec: 5, visualPrompt: 'Vault opens', motionPrompt: 'Whip pan' },
            ],
          },
        },
        'run-empty': {},
      },
    };
    const adaptRows = [
      {
        source_id: 'an-ready',
        source_kind: 'story_text',
        source_text: JSON.stringify(adaptDoc),
        blob_sha256: null,
        run_id: 'run-drafted',
        status: 'drafted',
        project_id: null as string | null,
        created_at: new Date('2026-12-20T00:00:00.000Z'),
      },
      {
        source_id: 'an-ready',
        source_kind: 'story_text',
        source_text: JSON.stringify(adaptDoc),
        blob_sha256: null,
        run_id: 'run-empty',
        status: 'analyzed',
        project_id: null as string | null,
        created_at: new Date('2026-12-19T00:00:00.000Z'),
      },
    ];

    let plan: Plan | null = null;
    const mockBus: Transport = {
      client: {
        async publish(_channel: string, body: string) {
          const event = JSON.parse(body);
          if (event.type === 'job:progress') progress.push(event.payload.job);
          return 1;
        },
      } as unknown as Transport['client'],
      queue: {} as unknown as Transport['queue'],
      async save(_ws, _run, saved) { plan = saved; },
      async load() {
        return plan;
      },
      async reserve() {
        return true;
      },
      async release() {
        return 1;
      },
      async enqueue(_ws, jobId) {
        enqueuedBusJobs.push(jobId);
      },
      async close() {},
    };

    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_projects')) {
          return { rows: [{ id: 'p-new', title: String(params[3]), name: String(params[3]), createdAt: new Date() }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_canvases')) {
          canvasInsertCount += 1;
          const rawGraph = params[3];
          createdCanvasGraph = typeof rawGraph === 'string' ? JSON.parse(rawGraph) : (rawGraph as Record<string, unknown>);
          return { rows: [{ id: String(params[2]), revision: '1', graph: createdCanvasGraph }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_canvases') && sql.includes('SET graph = $5::jsonb')) {
          authoredCanvasGraph = JSON.parse(String(params[4])) as TvCanvasGraphDocument;
          return { rows: [{ revision: '2' }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_canvases') && sql.includes('jsonb_set')) {
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_canvases')) {
          canvasUpdateCount += 1;
          return { rows: [{ revision: '2' }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_canvases') && sql.includes('FOR UPDATE')) {
          return {
            rows: [{ canvas_id: 'c1', graph: activeGraph, node_positions: {}, revision: '1' }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM tv_canvases') && sql.includes('FOR SHARE')) {
          return { rows: [{ graph: activeGraph, graph_text: activeGraphText, revision: '1' }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_quote_confirmations') && sql.includes('FOR UPDATE')) {
          if (!quoteConfirmedInDb) return { rows: [], rowCount: 0 };
          return {
            rows: [{
              quote_id: String(params[2]),
              node_id: confirmedQuoteNodeId,
              input_fingerprint: confirmedQuoteFp,
              baseline_cost: String(confirmedBaseline),
              reserved_cost: String(reservedCost),
              execution_id: confirmedQuoteFp,
              auth_user_id: 'auth-u-1',
              session_sha256: 'a'.repeat(64),
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('SELECT session_sha256 FROM tv_auth_sessions')) {
          return { rows: [{ session_sha256: 'a'.repeat(64) }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_dag_runs')) {
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_quote_confirmations SET reserved_cost')) {
          const cost = BigInt(String(params[4]));
          if (cost <= 0n || cost > confirmedBaseline / 5n - reservedCost) return { rows: [], rowCount: 0 };
          reservedCost += cost;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_video_orders')) return { rows: [], rowCount: 1 };
        if (sql.includes('INSERT INTO tv_jobs')) {
          insertedJobs.push(String(params[1]));
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT j.job_id AS id')) {
          assert.match(sql, /r.created_at AS "runCreatedAt"/);
          const rows = insertedJobs.map(id => ({ id, nodeId: 'shot-2', status: 'queued', runCreatedAt: new Date(0) }));
          return { rows, rowCount: rows.length };
        }
        if (sql.includes('SELECT j.job_id')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('FROM tv_adapt_sources s JOIN tv_adapt_runs r')) {
          const sid = String(params[1]);
          const matched = adaptRows.filter(r => r.source_id === sid);
          return { rows: matched, rowCount: matched.length };
        }
        if (sql.includes('SELECT project_id, story_id, draft FROM tv_interactive_stories')) {
          const sid = String(params[1]);
          const row = interactiveRows.get(sid);
          return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
        }
        if (sql.includes('SELECT 1 FROM tv_canvases')) {
          return { rows: [{ '?column?': 1 }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_interactive_stories SET draft=$4')) {
          const proj = String(params[1]);
          const sid = String(params[2]);
          const draft = params[3] as Record<string, unknown>;
          const existing = interactiveRows.get(sid);
          if (!existing || existing.project_id !== proj) return { rows: [], rowCount: 0 };
          interactiveWrites.push({ projectId: proj, storyId: sid });
          interactiveRows.set(sid, { project_id: proj, story_id: sid, draft });
          return { rows: [{ story_id: sid }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_interactive_stories')) {
          const proj = String(params[1]);
          const sid = String(params[2]);
          const draft = params[3] as Record<string, unknown>;
          interactiveWrites.push({ projectId: proj, storyId: sid });
          interactiveRows.set(sid, { project_id: proj, story_id: sid, draft });
          return { rows: [{ story_id: sid }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };

    const mockPool = {
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('j.job_id = ANY')) {
          assert.match(sql, /r.created_at AS "runCreatedAt"/);
          return { rows: [{ id: insertedJobs[0], projectId: 'p', runCreatedAt: new Date(0) }] };
        }
        if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }], rowCount: 1 };
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
        }
        if (sql.includes('SELECT title FROM tv_projects')) {
          return { rows: [{ title: 'Demo TV' }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_canvases')) {
          return { rows: [{ canvas_id: 'c1', graph: activeGraph, graph_text: activeGraphText, revision: '1' }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_quote_confirmations q')) {
          const memberFilter = params[3] as string | null;
          if (!quoteConfirmedInDb || (memberFilter && memberFilter !== 'm-1')) {
            return { rows: [], rowCount: 0 };
          }
          return {
            rows: [{
              quote_id: String(params[2]),
              batch_id: 'b1',
              node_id: confirmedQuoteNodeId,
              input_fingerprint: confirmedQuoteFp,
              baseline_cost: String(confirmedBaseline),
              reserved_cost: String(reservedCost),
              revoked_at: null,
              expires_at: new Date(Date.now() + 3_600_000),
              canvas_id: 'c1',
              revision: '1',
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM tv_adapt_sources s JOIN tv_adapt_runs r')) {
          if (sql.includes('DISTINCT ON')) {
            return { rows: [adaptRows[0]], rowCount: 1 };
          }
          const sid = String(params[1]);
          const matched = adaptRows.filter(r => r.source_id === sid);
          return { rows: matched, rowCount: matched.length };
        }
        if (sql.includes('SELECT story_id, project_id, draft FROM tv_interactive_stories')) {
          const proj = String(params[1]);
          const sid = params[2] as string | null | undefined;
          const matching = [...interactiveRows.values()].filter(r => r.project_id === proj && (!sid || r.story_id === sid));
          return { rows: matching, rowCount: matching.length };
        }
        return { rows: [], rowCount: 0 };
      },
      async connect() {
        return mockClient;
      },
    } as unknown as Pool;

    const app = internalSuperAgentRoutes(mockPool, token, {
      bus: mockBus,
      estimateNodeCredits: defaultEstimateNodeCredits,
    });

    // 0. Production fail-closed pricing: omitting estimateNodeCredits MUST return 503 PRICING_UNAVAILABLE
    const failClosedApp = internalSuperAgentRoutes(mockPool, token);
    const noPricingRes = await failClosedApp.request('/projects/p1/quotes/preview', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b1',
      }),
    });
    assert.equal(noPricingRes.status, 503);
    assert.equal(((await noPricingRes.json()) as { error?: string }).error, 'PRICING_UNAVAILABLE');

    // 1. Unauthorized without x-internal-service-token
    const unauth = await app.request('/health');
    assert.equal(unauth.status, 401);

    // 2. Canvas author rejects AI media output slot writes
    for (const badData of [
      { outputUrl: 'https://forged.example/x.png' },
      { takeHistory: [{ id: 't1', outputAssets: [{ id: 'a1' }] }] },
      { takes: [] },
      { takes: [{ id: 't1', outputAssets: [{ id: 'a1' }] }] },
      { nested: { items: [{ outputAssets: [{ id: 'a2' }] }] } },
    ]) {
      const badAuthor = await app.request('/projects/p1/canvas/author', {
        method: 'POST',
        headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId: 'r1',
          workspaceId: 'ws-1',
          projectId: 'p1',
          expectedRevision: '1',
          graph: { nodes: [{ id: 'n1', type: 'image', data: badData }], edges: [] },
        }),
      });
      assert.equal(badAuthor.status, 400);
    }

    // 2a. Canvas author normalizes legacy image-edit -> image-to-image and end_frame -> last_frame before DB write
    const normAuthorRes = await app.request('/projects/p1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'r-norm',
        workspaceId: 'ws-1',
        projectId: 'p1',
        expectedRevision: '1',
        graph: {
          aspectRatio: '9:16',
          nodes: [
            { id: 'img-1', type: 'image', data: { mode: 'image-edit', prompt: 'Hero start' } },
            { id: 'img-2', type: 'image', data: { mode: 'text-to-image', prompt: 'Hero end' } },
            { id: 'vid-flf', type: 'video', data: { mode: 'first-last-frame', prompt: 'Leap' } },
          ],
          edges: [
            { id: 'e-start', source: 'img-1', target: 'vid-flf', targetHandle: 'first_frame' },
            { id: 'e-end', source: 'img-2', target: 'vid-flf', targetHandle: 'end_frame' },
          ],
        },
      }),
    });
    assert.equal(normAuthorRes.status, 200);
    assert.equal(authoredCanvasGraph?.nodes.find(n => n.id === 'img-1')?.data.mode, 'image-to-image');
    assert.equal(authoredCanvasGraph?.edges.find(e => e.id === 'e-end')?.targetHandle, 'last_frame');

    // 2b. POST /canvases performs ONE single initial DB write (revision 1, 0 updates) with scenario + referenceUrl + initialPrompt
    const createdCanvas = await app.request('/canvases', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'r-create-single-write',
        workspaceId: 'ws-1',
        name: 'Vertical Short',
        aspectRatio: '9:16',
        scenario: 'short-drama',
        initialPrompt: 'Rainy alley chase',
        referenceUrl: 'https://cdn.example.com/ref.mp4',
      }),
    });
    assert.equal(createdCanvas.status, 201);
    const createdBody = (await createdCanvas.json()) as { revision: string };
    assert.equal(createdBody.revision, '1');
    assert.equal(canvasInsertCount, 1);
    assert.equal(canvasUpdateCount, 0, 'POST /canvases must write initial graph in a single DB insert without follow-up updates');
    assert.equal(createdCanvasGraph?.aspectRatio, '9:16');
    assert.equal(createdCanvasGraph?.scenario, 'short-drama');
    assert.equal(createdCanvasGraph?.referenceUrl, 'https://cdn.example.com/ref.mp4');

    // Blocked social URL rejected on POST /canvases in 0ms
    const blockedCreate = await app.request('/canvases', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'r-create-social',
        workspaceId: 'ws-1',
        name: 'Blocked',
        referenceUrl: 'https://www.douyin.com/video/12345',
      }),
    });
    assert.equal(blockedCreate.status, 422);

    // 3. Quote preview matches pilot/quotes.ts HMAC, rejects unpriced nodes in subsets with actionable details, and rejects subset: syntax in external nodeId
    const subsetMissingModelRes = await app.request('/projects/p1/quotes/preview', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b1',
        nodeIds: ['shot-1', 'script-1'],
      }),
    });
    assert.equal(subsetMissingModelRes.status, 400);
    const subsetMissingBody = (await subsetMissingModelRes.json()) as {
      error?: string;
      message?: string;
      unpricedNodeIds?: string[];
    };
    assert.equal(subsetMissingBody.error, 'INVALID_BATCH');
    assert.match(subsetMissingBody.message ?? '', /script-1/);
    assert.deepEqual(subsetMissingBody.unpricedNodeIds, ['script-1']);

    const forgedSubsetNodeIdRes = await app.request('/projects/p1/quotes/preview', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b1',
        nodeId: 'subset:shot-1,shot-2',
      }),
    });
    assert.equal(forgedSubsetNodeIdRes.status, 400);
    assert.equal(((await forgedSubsetNodeIdRes.json()) as { error?: string }).error, 'invalid_input');

    const preview = await app.request('/projects/p1/quotes/preview', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b1',
      }),
    });
    assert.equal(preview.status, 200);
    const quoteCard = (await preview.json()) as {
      quoteId: string;
      baselineCost: string;
      retakeCap: string;
      pricedNodeIds: string[];
      totalCanvasNodeCount?: number;
      pricedNodeLabels?: Record<string, string>;
    };
    assert.equal(quoteCard.baselineCost, '100');
    assert.equal(quoteCard.retakeCap, '20');
    assert.deepEqual(quoteCard.pricedNodeIds, ['shot-1', 'shot-2']);
    assert.equal(quoteCard.totalCanvasNodeCount, 2);
    const expectedSig = signQuoteCard(
      token,
      { workspaceId: 'ws-1', memberId: 'm-1' },
      fp,
      new Map([['shot-1', 80n], ['shot-2', 20n]]),
    );
    assert.equal(quoteCard.quoteId, fp + expectedSig, 'preview quoteId HMAC must exactly match pilot/quotes.ts');
    assert.equal(insertedJobs.length, 0);
    assert.equal(enqueuedBusJobs.length, 0);

    // 4. Unconfirmed produce -> 409, 0 jobs, 0 bus enqueues
    const unconfirmedProduce = await app.request('/projects/p1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'r-prod-1',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b1',
        quoteId: quoteCard.quoteId,
      }),
    });
    assert.equal(unconfirmedProduce.status, 409);
    assert.equal(insertedJobs.length, 0);
    assert.equal(enqueuedBusJobs.length, 0);

    // 5. Server-side retake verification: client-supplied retakeCost is rejected (400), over-cap (80 > 20) -> 409 with 0 jobs,
    //    non-model targetNodeId -> 400 with 0 jobs, mismatched single-node quote target -> 400 with 0 jobs!
    quoteConfirmedInDb = true;

    const clientCostAttempt = await app.request('/projects/p1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'r-retake-forged-cost',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b1',
        quoteId: quoteCard.quoteId,
        stage: 'retake',
        targetNodeId: 'shot-1',
        retakeCost: '1',
      }),
    });
    assert.equal(clientCostAttempt.status, 400, 'client-supplied retakeCost must be rejected by strict schema');

    const overCapRetake = await app.request('/projects/p1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'r-retake-overcap',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b1',
        quoteId: quoteCard.quoteId,
        stage: 'retake',
        targetNodeId: 'shot-1', // server-priced at 80 > 20 retake cap!
      }),
    });
    assert.equal(overCapRetake.status, 409);
    assert.equal(insertedJobs.length, 0);
    assert.equal(enqueuedBusJobs.length, 0);

    const nonModelRetake = await app.request('/projects/p1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'r-retake-non-model',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b1',
        quoteId: quoteCard.quoteId,
        stage: 'retake',
        targetNodeId: 'script-1',
      }),
    });
    assert.equal(nonModelRetake.status, 400);
    assert.equal(insertedJobs.length, 0);
    assert.equal(enqueuedBusJobs.length, 0);

    // Single-node quote persists & returns nodeId and blocks retakes targeting a different node!
    const singleNodeFp = pilotQuoteFingerprint(
      'p1',
      { canvasId: 'c1', expectedRevision: '1', batchId: 'b1', nodeId: 'shot-2' },
      activeGraphText,
    );
    confirmedQuoteNodeId = 'shot-2';
    confirmedQuoteFp = singleNodeFp;
    confirmedBaseline = 100n;

    const singleQuoteLookup = await app.request(`/projects/p1/quotes/${singleNodeFp}?workspaceId=ws-1`, {
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'x-od-member-id': 'm-1' },
    });
    assert.equal(singleQuoteLookup.status, 200);
    assert.equal(((await singleQuoteLookup.json()) as { nodeId?: string }).nodeId, 'shot-2');

    const wrongNodeRetake = await app.request('/projects/p1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'r-retake-wrong-single',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b1',
        quoteId: singleNodeFp,
        stage: 'retake',
        targetNodeId: 'shot-1',
      }),
    });
    assert.equal(wrongNodeRetake.status, 400);
    assert.equal(insertedJobs.length, 0);
    assert.equal(enqueuedBusJobs.length, 0);

    // 6. Valid batch-quote retake within 20% cap (shot-2 priced server-side at 20 <= 20) -> 202, 1 job, 1 enqueue!
    confirmedQuoteNodeId = null;
    confirmedQuoteFp = fp;
    const okRetake = await app.request('/projects/p1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'r-retake-ok',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b1',
        quoteId: quoteCard.quoteId,
        stage: 'retake',
        targetNodeId: 'shot-2',
      }),
    });
    assert.equal(okRetake.status, 202);
    assert.equal(insertedJobs.length, 1);
    assert.equal(enqueuedBusJobs.length, 1);
    assert.equal(progress[0]?.runCreatedAt, new Date(0).toISOString());

    // 7. Honest Sculta 3D endpoints: GET /sculta/health (no projectId, ready: false), non-health -> 501 SCULTA_CLOUD_UNAVAILABLE
    const scultaHealth = await app.request('/sculta/health', {
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token },
    });
    assert.equal(scultaHealth.status, 200);
    assert.deepEqual(await scultaHealth.json(), { ok: true, mode: 'worker-media-offline', ready: false });

    const scultaRender = await app.request('/projects/p1/sculta', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', memberId: 'm-1', subAction: 'render_views', params: {} }),
    });
    assert.equal(scultaRender.status, 501);
    assert.equal(((await scultaRender.json()) as { code?: string }).code, 'SCULTA_CLOUD_UNAVAILABLE');

    // 8. Real adapt_drama endpoints: auth enforcement, real DB list/get/build_workflow, 422 social URL, honest 501 for analyze/draft_script
    const adaptNoMember = await app.request('/projects/p1/adapt', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', subAction: 'list', params: {} }),
    });
    assert.equal(adaptNoMember.status, 400);

    const adaptList = await app.request('/projects/p1/adapt', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', memberId: 'm-1', subAction: 'list', params: {} }),
    });
    assert.equal(adaptList.status, 200);
    assert.equal(((await adaptList.json()) as { sessions: unknown[] }).sessions.length, 1);

    const adaptGetMissing = await app.request('/projects/p1/adapt', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', memberId: 'm-1', subAction: 'get', params: { analysisId: 'an-missing' } }),
    });
    assert.equal(adaptGetMissing.status, 404);

    const adaptBuildMissingDraft = await app.request('/projects/p1/adapt', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        subAction: 'build_workflow',
        params: { analysisId: 'an-ready', runId: 'run-empty' },
      }),
    });
    assert.equal(adaptBuildMissingDraft.status, 422);

    const adaptBuildOk = await app.request('/projects/p1/adapt', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        subAction: 'build_workflow',
        params: { analysisId: 'an-ready', runId: 'run-drafted' },
      }),
    });
    assert.equal(adaptBuildOk.status, 201);
    const builtWorkflow = (await adaptBuildOk.json()) as { workflow: { nodeCount: number; adaptedTitle: string } };
    assert.equal(builtWorkflow.workflow.nodeCount, 2);
    assert.equal(builtWorkflow.workflow.adaptedTitle, 'Cyber Heist Ep 1');

    const adaptSocial = await app.request('/projects/p1/adapt', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        subAction: 'analyze',
        params: { videoUrl: 'https://www.douyin.com/video/73456789' },
      }),
    });
    assert.equal(adaptSocial.status, 422);
    assert.equal(((await adaptSocial.json()) as { code?: string }).code, 'SOCIAL_VIDEO_URL_UNSUPPORTED');

    const adaptAnalyzeHonest = await app.request('/projects/p1/adapt', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        subAction: 'analyze',
        params: { videoUrl: 'https://cdn.example.com/pilot.mp4' },
      }),
    });
    assert.equal(adaptAnalyzeHonest.status, 501);
    assert.equal(((await adaptAnalyzeHonest.json()) as { code?: string }).code, 'ADAPT_ASYNC_SESSION_REQUIRED');

    // 9. Canonical Interactive Story: get/list 0 writes, strict subAction + aspectRatio, storySchema-valid create/update/link_node/import_canvas
    const postGetRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', subAction: 'get', params: { storyId: 'story-existing' } }),
    });
    assert.equal(postGetRes.status, 200);
    const postGetBody = (await postGetRes.json()) as { id?: string; revision?: string; updatedAt?: string };
    assert.equal(postGetBody.id, 'story-existing');
    assert.ok(typeof postGetBody.revision === 'string' && postGetBody.revision.length > 0, 'toStoryGraph must expose revision for live refresh');
    assert.ok(typeof postGetBody.updatedAt === 'string' && postGetBody.updatedAt.length > 0, 'toStoryGraph must expose updatedAt');
    assert.equal(interactiveWrites.length, 0);

    const badSubActionRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', subAction: 'save', params: { storyId: 'story-existing' } }),
    });
    assert.equal(badSubActionRes.status, 400);

    const badAspectRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', subAction: 'create', params: { title: 'Square', aspectRatio: '1:1' } }),
    });
    assert.equal(badAspectRes.status, 400);

    const missingUpdateRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', subAction: 'update', params: { storyId: 'story-missing', title: 'Nope' } }),
    });
    assert.equal(missingUpdateRes.status, 404);

    const conflictUpdateRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', subAction: 'update', params: { storyId: 'story-other-proj', title: 'Hijack' } }),
    });
    assert.equal(conflictUpdateRes.status, 409);

    // Targeted update preserves untouched nodes & validates through canonical storySchema!
    const okUpdateRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', subAction: 'update', params: { storyId: 'story-existing', title: 'Updated Ep 1' } }),
    });
    assert.equal(okUpdateRes.status, 200);
    const updatedPayload = (await okUpdateRes.json()) as { story: Record<string, unknown> };
    const parsedUpdated = storySchema.parse(updatedPayload.story);
    assert.equal(parsedUpdated.title, 'Updated Ep 1');
    assert.equal(parsedUpdated.nodes.length, 2, 'update must preserve untouched nodes');
    assert.equal(parsedUpdated.aspectRatio, '9:16');

    // Create canonical story respecting title & aspectRatio
    const createStoryRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        subAction: 'create',
        params: {
          storyId: 'story-created-1',
          title: 'Neon Fork',
          aspectRatio: '9:16',
          story: {
            startNodeId: 's1',
            nodes: [
              { id: 's1', title: 'Roof', role: 'branch', choices: [{ id: 'c1', label: 'Jump', targetNodeId: 's2' }] },
              { id: 's2', title: 'Escape', role: 'ending', ending: { id: 'end-1', title: 'Free', kind: 'good' } },
            ],
          },
        },
      }),
    });
    assert.equal(createStoryRes.status, 201);
    const createdStory = storySchema.parse(((await createStoryRes.json()) as { story: unknown }).story);
    assert.equal(createdStory.title, 'Neon Fork');
    assert.equal(createdStory.aspectRatio, '9:16');

    // Link story node to canvas node
    const linkRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        subAction: 'link_node',
        params: { storyId: 'story-created-1', nodeId: 's1', canvasId: 'c1' },
      }),
    });
    assert.equal(linkRes.status, 200);
    const linkedBody = (await linkRes.json()) as { canvasNodeId: string; story: unknown };
    assert.ok(linkedBody.canvasNodeId);
    storySchema.parse(linkedBody.story);

    // Import canvas produces a canonical storySchema-valid story
    const importRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        subAction: 'import_canvas',
        params: { canvasId: 'c1', title: 'Imported Cut', aspectRatio: '9:16' },
      }),
    });
    assert.equal(importRes.status, 201);
    const importedBody = (await importRes.json()) as { importedNodes: number; story: unknown };
    assert.equal(importedBody.importedNodes, 3);
    const parsedImported = storySchema.parse(importedBody.story);
    assert.equal(parsedImported.title, 'Imported Cut');
    assert.equal(parsedImported.aspectRatio, '9:16');

    // 10. Legacy /pilot/sessions/:session/turns rejects SuperAgent sessions with 410 LEGACY_TV_TOOLS_DEPRECATED
    const legacyPilotToken = 'p'.repeat(32);
    const legacyApp = openTvPilotRouter(
      mockPool,
      {} as never,
      { OPENTV_PILOT_SERVICE_TOKEN: legacyPilotToken, SESSION_SECRET: 's'.repeat(32) },
    );
    const deprecatedRes = await legacyApp.request('/pilot/sessions/pilot-1/turns', {
      method: 'POST',
      headers: {
        'x-opentv-pilot-service-token': legacyPilotToken,
        'x-opendesign-super-agent': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'tv_get_canvas', arguments: { canvasId: 'c1' } }),
    });
    assert.equal(deprecatedRes.status, 410);
    assert.equal(((await deprecatedRes.json()) as { error?: string }).error, 'LEGACY_TV_TOOLS_DEPRECATED');
    void graph;
  });

  it('normalizes flat LLM canvas_author operations/fields into node.data, auto-generates edge IDs & positions, surfaces issues, and still blocks flat output slots', async () => {
    const token = 't'.repeat(32);
    let revision = 1;
    let storedGraph: { nodes: Array<Record<string, unknown>>; edges: Array<Record<string, unknown>> } = { nodes: [], edges: [] };

    const mockClient = {
      async query(sql: string, params?: unknown[]) {
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
        }
        if (/SELECT canvas_id, graph, node_positions, revision::text FROM tv_canvases/i.test(sql)) {
          return {
            rowCount: 1,
            rows: [{ canvas_id: 'c1', graph: storedGraph, node_positions: {}, revision: String(revision) }],
          };
        }
        if (/UPDATE tv_canvases SET graph/i.test(sql)) {
          storedGraph = JSON.parse(String(params?.[4] ?? '{}'));
          revision += 1;
          return { rowCount: 1, rows: [{ revision: String(revision) }] };
        }
        return { rowCount: 0, rows: [] };
      },
      release() {},
    };
    const mockPool = {
      connect: async () => mockClient,
      query: mockClient.query.bind(mockClient),
    } as unknown as Pool;

    const app = internalSuperAgentRoutes(mockPool, token);

    // 1. Flat add_node + flat node fields + flat connect_nodes without edge.id -> normalized cleanly into data.label & data.prompt!
    const flatRes = await app.request('/projects/p1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-flat-1',
        workspaceId: 'ws-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        operations: [
          { op: 'add_node', node: { id: 'shot-01', type: 'text', label: '镜头1：雨夜开场', text: '赛博雨夜街头，霓虹倒映积水。' } },
          { op: 'add_node', id: 'shot-02', type: 'text', title: '镜头2：对峙特写', content: '黑客苏晚递出加密芯片。' },
          { op: 'connect_nodes', source: 'shot-01', target: 'shot-02' },
        ],
      }),
    });
    assert.equal(flatRes.status, 200);
    const flatBody = (await flatRes.json()) as {
      graph: {
        nodes: Array<{ id: string; position?: { x: number; y: number }; data: Record<string, unknown> }>;
        edges: Array<{ id?: string; source: string; target: string }>;
      };
    };
    assert.equal(flatBody.graph.nodes.length, 2);
    assert.equal(flatBody.graph.nodes[0].data.label, '镜头1：雨夜开场');
    assert.equal(flatBody.graph.nodes[0].data.prompt, '赛博雨夜街头，霓虹倒映积水。');
    assert.equal(flatBody.graph.nodes[1].data.label, '镜头2：对峙特写');
    assert.equal(flatBody.graph.nodes[1].data.prompt, '黑客苏晚递出加密芯片。');
    assert.ok(flatBody.graph.nodes[0].position && flatBody.graph.nodes[1].position);
    assert.notDeepEqual(flatBody.graph.nodes[0].position, flatBody.graph.nodes[1].position);
    assert.equal(flatBody.graph.edges.length, 1);
    assert.ok(flatBody.graph.edges[0].id && flatBody.graph.edges[0].id.startsWith('e-shot-01-shot-02-'));

    // 2. Flat update_node shorthand (using `id` + `text`) updates data.prompt cleanly
    const updateRes = await app.request('/projects/p1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-flat-2',
        workspaceId: 'ws-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '2',
        operations: [{ op: 'update_node', id: 'shot-01', prompt: '更新后的镜头1分镜脚本文本' }],
      }),
    });
    assert.equal(updateRes.status, 200);
    const updatedBody = (await updateRes.json()) as { graph: { nodes: Array<{ id: string; data: Record<string, unknown> }> } };
    assert.equal(updatedBody.graph.nodes[0].data.prompt, '更新后的镜头1分镜脚本文本');

    // 3. Flat forbidden output slot write at top-level node is STILL blocked!
    const badSlotRes = await app.request('/projects/p1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-flat-bad',
        workspaceId: 'ws-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '3',
        operations: [{ op: 'add_node', id: 'sneaky', type: 'image', outputAssets: [{ url: 'https://evil.test/x.png' }] }],
      }),
    });
    assert.equal(badSlotRes.status, 400);
    assert.equal(((await badSlotRes.json()) as { error?: string }).error, 'TV_OUTPUT_SLOT_WRITE_FORBIDDEN');

    // 4. Invalid request surfaces detailed human/LLM-readable `message` alongside `issues`
    const invalidRes = await app.request('/projects/p1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: 'req-bad', workspaceId: 'ws-1', projectId: 'p1', expectedRevision: 'not-a-number' }),
    });
    assert.equal(invalidRes.status, 400);
    const invalidBody = (await invalidRes.json()) as { error?: string; message?: string; issues?: unknown[] };
    assert.equal(invalidBody.error, 'invalid_input');
    assert.match(invalidBody.message ?? '', /expectedRevision/);
    assert.ok(Array.isArray(invalidBody.issues) && invalidBody.issues.length > 0);
  });

  it('normalizes non-canonical LLM node types, preserves aspectRatio, emits actionable INVALID_BATCH hints, and normalizes flexible interactive_story payloads', async () => {
    const token = 't'.repeat(32);
    let revision = 1;
    let storedGraph: Record<string, unknown> = { aspectRatio: '16:9', nodes: [], edges: [] };
    const stories = new Map<string, { project_id: string; story_id: string; draft: Record<string, unknown> }>();

    const mockClient = {
      async query(sql: string, params?: unknown[]) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
        }
        if (/SELECT canvas_id, graph, node_positions, revision::text FROM tv_canvases/i.test(sql)) {
          return {
            rowCount: 1,
            rows: [{ canvas_id: 'c1', graph: storedGraph, node_positions: {}, revision: String(revision) }],
          };
        }
        if (/SELECT graph, graph::text AS graph_text, revision::text FROM tv_canvases/i.test(sql)) {
          return {
            rowCount: 1,
            rows: [{ graph: storedGraph, graph_text: JSON.stringify(storedGraph), revision: String(revision) }],
          };
        }
        if (/UPDATE tv_canvases SET graph/i.test(sql)) {
          storedGraph = JSON.parse(String(params?.[4] ?? '{}'));
          revision += 1;
          return { rowCount: 1, rows: [{ revision: String(revision) }] };
        }
        if (/SELECT story_id FROM tv_interactive_stories/i.test(sql)) {
          const rows = [...stories.values()]
            .filter(r => r.project_id === String(params?.[1] ?? ''))
            .map(r => ({ story_id: r.story_id }));
          return { rowCount: rows.length, rows };
        }
        if (/SELECT project_id, story_id, draft FROM tv_interactive_stories/i.test(sql)) {
          const row = stories.get(String(params?.[1] ?? ''));
          return row ? { rowCount: 1, rows: [row] } : { rowCount: 0, rows: [] };
        }
        if (/UPDATE tv_interactive_stories SET draft=\$4/i.test(sql)) {
          const proj = String(params?.[1] ?? '');
          const sid = String(params?.[2] ?? '');
          const prev = stories.get(sid);
          if (prev && prev.project_id === proj) {
            stories.set(sid, { ...prev, draft: params?.[3] as Record<string, unknown> });
            return { rowCount: 1, rows: [{ story_id: sid }] };
          }
          return { rowCount: 0, rows: [] };
        }
        if (/INSERT INTO tv_interactive_stories/i.test(sql)) {
          const sid = String(params?.[2] ?? '');
          stories.set(sid, { project_id: String(params?.[1] ?? ''), story_id: sid, draft: params?.[3] as Record<string, unknown> });
          return { rowCount: 1, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      },
      release() {},
    };
    const mockPool = {
      connect: async () => mockClient,
      query: mockClient.query.bind(mockClient),
    } as unknown as Pool;

    const app = internalSuperAgentRoutes(mockPool, token, {
      estimateNodeCredits: async node => defaultEstimateNodeCredits(node),
    });

    // 1. Non-canonical node types (`shot`, `character`, `clip`, `voice`) map to canonical React Flow types & preserve canvas aspectRatio
    const authorRes = await app.request('/projects/p1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-norm-1',
        workspaceId: 'ws-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        graph: {
          nodes: [
            { id: 'n1', type: 'shot', title: '分镜1', text: '雨夜开场' },
            { id: 'n2', type: 'character', title: '主角设定', prompt: '赛博侦探' },
            { id: 'n3', type: 'clip', title: '镜头视频', prompt: '慢推镜头', duration: 4.6 },
            { id: 'n4', type: 'voice', title: '旁白', prompt: '低沉旁白' },
          ],
          edges: [{ source: 'n1', target: 'n2' }, { source: 'n2', target: 'n3' }],
        },
      }),
    });
    assert.equal(authorRes.status, 200);
    const authored = (await authorRes.json()) as {
      graph: {
        name?: string;
        aspectRatio?: string;
        nodes: Array<{ id: string; type: string; position?: { x: number; y: number }; data: Record<string, unknown> }>;
      };
    };
    assert.equal(authored.graph.name, 'Canvas 1', 'must preserve default canvas tab name instead of exposing raw UUID');
    assert.equal(authored.graph.aspectRatio, '16:9', 'must preserve existing canvas aspectRatio when omitted');
    assert.deepEqual(
      authored.graph.nodes.map(n => n.type),
      ['text', 'image', 'video', 'audio'],
    );
    assert.equal(authored.graph.nodes[2].data.durationSec, 5);
    assert.ok(
      authored.graph.nodes[0].position!.x < authored.graph.nodes[1].position!.x
      && authored.graph.nodes[1].position!.x < authored.graph.nodes[2].position!.x,
      'DAG auto-layout must arrange connected nodes cleanly left-to-right by topological depth',
    );

    // 1b. Edge `from`/`to`, node `nodeId`, numeric `type`, and `visual`/`videoShot` aliases all normalize cleanly
    const aliasEdgeRes = await app.request('/projects/p1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-norm-edges',
        workspaceId: 'ws-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '2',
        graph: {
          nodes: [
            { nodeId: 'vis-1', type: 'visual', title: '视觉图', prompt: '画面' },
            { id: 'vs-1', type: 'videoShot', title: '视频镜头', prompt: '运动' },
            { id: 'num-1', type: 123, title: '数字类型容错', prompt: '容错文本' },
          ],
          edges: [
            { from: 'vis-1', to: 'vs-1', toHandle: 'first_frame' },
            { fromNodeId: 'vs-1', toNodeId: 'num-1' },
          ],
        },
      }),
    });
    assert.equal(aliasEdgeRes.status, 200);
    const aliasEdgeBody = (await aliasEdgeRes.json()) as {
      graph: {
        nodes: Array<{ id: string; type?: string }>;
        edges: Array<{ source: string; target: string; targetHandle?: string }>;
      };
    };
    assert.deepEqual(
      aliasEdgeBody.graph.nodes.map(n => [n.id, n.type]),
      [['vis-1', 'image'], ['vs-1', 'video'], ['num-1', 'text']],
    );
    assert.equal(aliasEdgeBody.graph.edges[0].source, 'vis-1');
    assert.equal(aliasEdgeBody.graph.edges[0].target, 'vs-1');
    assert.equal(aliasEdgeBody.graph.edges[0].targetHandle, 'first_frame');
    assert.equal(aliasEdgeBody.graph.edges[1].source, 'vs-1');
    assert.equal(aliasEdgeBody.graph.edges[1].target, 'num-1');

    // 2. Quote preview on unpriced canvas returns actionable INVALID_BATCH message explaining data.model
    const unpricedQuoteRes = await app.request('/projects/p1/quotes/preview', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '3',
        batchId: 'b-unpriced',
      }),
    });
    assert.equal(unpricedQuoteRes.status, 400);
    const unpricedBody = (await unpricedQuoteRes.json()) as { error?: string; message?: string };
    assert.equal(unpricedBody.error, 'INVALID_BATCH');
    assert.match(unpricedBody.message ?? '', /data\.model/);

    // 3. Flexible LLM interactive_story payload (top-level nodes, start, type->role, choice.text/next, auto ending)
    const storyRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        subAction: 'create',
        params: {
          title: '雨夜电梯',
          aspectRatio: '9:16',
          start: 's1',
          nodes: [
            {
              id: 's1',
              title: '电梯停电',
              type: 'branch',
              prompt: '昏暗应急灯闪烁',
              choices: [
                { text: '按紧急呼叫', next: 'e1' },
                { text: '撬开电梯门', target: 'e2' },
              ],
            },
            { id: 'e1', title: '救援抵达', type: 'ending' },
            { id: 'e2', title: '坠入井道', type: 'end' },
          ],
        },
      }),
    });
    assert.equal(storyRes.status, 201);
    const createdStory = storySchema.parse(((await storyRes.json()) as { story: unknown }).story);
    assert.equal(createdStory.startNodeId, 's1');
    assert.equal(createdStory.nodes[0].role, 'branch');
    assert.equal(createdStory.nodes[0].visualPrompt, '昏暗应急灯闪烁');
    assert.equal(createdStory.nodes[0].choices[0].label, '按紧急呼叫');
    assert.equal(createdStory.nodes[0].choices[0].targetNodeId, 'e1');
    assert.equal(createdStory.nodes[1].role, 'ending');
    assert.equal(createdStory.nodes[1].ending?.title, '救援抵达');
    assert.equal(createdStory.nodes[2].role, 'ending');
    assert.equal(createdStory.nodes[2].ending?.title, '坠入井道');

    // 4. interactive_story update auto-resolves single story when storyId is omitted, and lists choices when >1 stories exist
    const singleUpdateRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        subAction: 'update',
        params: { title: '雨夜电梯·修订版' },
      }),
    });
    assert.equal(singleUpdateRes.status, 200);
    const updatedStory = storySchema.parse(((await singleUpdateRes.json()) as { story: unknown }).story);
    assert.equal(updatedStory.id, createdStory.id);
    assert.equal(updatedStory.title, '雨夜电梯·修订版');

    // Creating a second story makes storyId ambiguous again -> 400 STORY_ID_REQUIRED with availableStoryIds
    const secondStoryRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        subAction: 'create',
        params: { title: '第二分支', start: 's1', nodes: [{ id: 's1', title: '结局', type: 'ending' }] },
      }),
    });
    assert.equal(secondStoryRes.status, 201);
    const ambiguousUpdateRes = await app.request('/projects/p1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        subAction: 'update',
        params: { title: '歧义更新' },
      }),
    });
    assert.equal(ambiguousUpdateRes.status, 400);
    const ambiguousBody = (await ambiguousUpdateRes.json()) as { error?: string; availableStoryIds?: string[] };
    assert.equal(ambiguousBody.error, 'STORY_ID_REQUIRED');
    assert.equal(ambiguousBody.availableStoryIds?.length, 2);

    // 5. update_node accepts { id, patch: { data: { ... } } } alias cleanly
    const graphNodes = (storedGraph.nodes as Array<{ id: string; data: Record<string, unknown> }>) ?? [];
    const existingNodeId = graphNodes[0]!.id;
    const patchOpRes = await app.request('/projects/p1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-patch-alias-1',
        workspaceId: 'ws-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: String(revision),
        operations: [
          { op: 'update_node', id: existingNodeId, patch: { data: { prompt: 'Updated via patch alias' } } },
        ],
      }),
    });
    assert.equal(patchOpRes.status, 200);
    const updatedNodes = (storedGraph.nodes as Array<{ id: string; data: Record<string, unknown> }>) ?? [];
    const updatedTarget = updatedNodes.find(n => n.id === existingNodeId);
    assert.equal(updatedTarget?.data.prompt, 'Updated via patch alias');
  });

  it('defaults omitted node types to text, supports subset quote lifecycle + retake scoping, surfaces AMR 4xx errors, updates aspectRatio, and serves/instantiates templates', async () => {
    const token = 't'.repeat(32);
    const threePricedGraph: TvCanvasGraphDocument = {
      aspectRatio: '9:16',
      nodes: [
        { id: 'script-1', type: 'script', data: { label: 'Beat 1', prompt: 'Opening beat' } },
        { id: 'shot-1', type: 'video', data: { label: 'Shot 1', prompt: 'Scene 1', durationSec: 5, model: 'happywan-i2v', estimatedCredits: 80 } },
        { id: 'shot-2', type: 'video', data: { label: 'Shot 2', prompt: 'Scene 2', durationSec: 5, model: 'happywan-i2v', estimatedCredits: 20 } },
        { id: 'shot-big', type: 'video', data: { label: 'Shot Big', prompt: 'Scene 3', durationSec: 5, model: 'happywan-i2v', estimatedCredits: 40 } },
      ],
      edges: [{ id: 'e-1', source: 'script-1', target: 'shot-1' }],
    };
    const threePricedGraphText = JSON.stringify(threePricedGraph);
    let activeGraph: TvCanvasGraphDocument = threePricedGraph;
    let activeGraphText = threePricedGraphText;
    let revision = '1';
    let confirmedScope: string | null = null;
    let confirmedFp = '';
    let confirmedBaseline = 0n;
    let reservedCost = 0n;
    const orderedNodes: string[] = [];
    const dispatchedJobs: Array<{ jobId: string; nodeId: string }> = [];
    const savedStories = new Map<string, Record<string, unknown>>();
    let lastCreatedCanvasGraph: Record<string, unknown> | undefined;
    let updatedAspectRatio: string | undefined;

    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
        }
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM tv_internal_canvas_requests')) return { rows: [], rowCount: 0 };
        if (sql.includes('INSERT INTO tv_internal_canvas_requests')) return { rows: [], rowCount: 1 };
        if (sql.includes('INSERT INTO tv_projects')) {
          return { rows: [{ id: 'p-tpl', title: String(params[3]), name: String(params[3]), createdAt: new Date() }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_canvases')) {
          lastCreatedCanvasGraph = JSON.parse(String(params[3])) as Record<string, unknown>;
          return { rows: [{ id: String(params[2]), revision: '1', graph: lastCreatedCanvasGraph }], rowCount: 1 };
        }
        if (sql.includes('SELECT 1 FROM tv_canvases')) {
          return { rows: [{ '?column?': 1 }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_interactive_stories')) {
          savedStories.set(String(params[2]), params[3] as Record<string, unknown>);
          return { rows: [{ story_id: String(params[2]) }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_projects SET title')) {
          return { rows: [{ project_id: String(params[1]), title: String(params[2]) }], rowCount: 1 };
        }
        if (sql.includes('SELECT project_id, title FROM tv_projects')) {
          return { rows: [{ project_id: String(params[1]), title: 'Subset Drama' }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_canvases') && sql.includes('jsonb_set')) {
          updatedAspectRatio = String(params[2]);
          revision = String(Number(revision) + 1);
          return { rows: [{ canvas_id: 'c1', revision }], rowCount: 1 };
        }
        if (sql.includes('SELECT canvas_id, graph, node_positions, revision::text FROM tv_canvases')) {
          return { rows: [{ canvas_id: 'c1', graph: activeGraph, node_positions: {}, revision }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_canvases SET graph = $5::jsonb')) {
          activeGraph = JSON.parse(String(params[4])) as TvCanvasGraphDocument;
          activeGraphText = JSON.stringify(activeGraph);
          revision = String(Number(revision) + 1);
          return { rows: [{ revision }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_canvases') && sql.includes('FOR SHARE')) {
          return { rows: [{ graph: activeGraph, graph_text: activeGraphText, revision }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_quote_confirmations q') && sql.includes('LEFT JOIN tv_dag_runs')) {
          if (!confirmedFp) return { rows: [], rowCount: 0 };
          return {
            rows: [{
              quote_id: String(params[2]),
              batch_id: 'b-subset',
              node_id: confirmedScope,
              input_fingerprint: confirmedFp,
              baseline_cost: String(confirmedBaseline),
              reserved_cost: String(reservedCost),
              revoked_at: null,
              expires_at: new Date(Date.now() + 3600_000),
              canvas_id: 'c1',
              revision,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM tv_quote_confirmations') && sql.includes('FOR UPDATE')) {
          if (!confirmedFp) return { rows: [], rowCount: 0 };
          return {
            rows: [{
              quote_id: String(params[2]),
              node_id: confirmedScope,
              input_fingerprint: confirmedFp,
              baseline_cost: String(confirmedBaseline),
              reserved_cost: String(reservedCost),
              execution_id: confirmedFp,
              auth_user_id: 'auth-u-1',
              session_sha256: 'b'.repeat(64),
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('SELECT session_sha256 FROM tv_auth_sessions')) {
          return { rows: [{ session_sha256: 'b'.repeat(64) }], rowCount: 1 };
        }
        if (sql.includes('SELECT COALESCE(max(o.order_seq)')) {
          return { rows: [{ seq: String(dispatchedJobs.length) }], rowCount: 1 };
        }
        if (sql.includes('SELECT j.job_id')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('INSERT INTO tv_dag_runs')) {
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_quote_confirmations SET reserved_cost')) {
          const cost = BigInt(String(params[4]));
          if (cost <= 0n || cost > confirmedBaseline / 5n - reservedCost) return { rows: [], rowCount: 0 };
          reservedCost += cost;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_video_orders')) orderedNodes.push(String(params[4]));
        if (sql.includes('INSERT INTO tv_jobs')) {
          dispatchedJobs.push({ jobId: String(params[1]), nodeId: String(params[3]) });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_video_orders')) return { rows: [], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };

    const mockPool = {
      connect: async () => mockClient,
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes('FROM tv_canvases')) {
          return { rows: [{ graph: activeGraph, graph_text: activeGraphText, revision }], rowCount: 1 };
        }
        return mockClient.query(sql, params);
      },
    } as unknown as Pool;

    const offlineTemplateFetch: typeof fetch = async () => {
      throw new Error('offline');
    };
    const app = internalSuperAgentRoutes(mockPool, token, {
      estimateNodeCredits: defaultEstimateNodeCredits,
      fetchTemplates: offlineTemplateFetch,
      bus: { save: async () => {}, load: async () => ({ steps: [] }), client: { publish: async () => 1 } } as unknown as Transport,
    });

    // 1. T1-01: Omitted node.type and data.nodeType falls back to canonical 'text' (or 'script' with scriptShots)
    const missingTypeRes = await app.request('/projects/p1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-missing-type',
        workspaceId: 'ws-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        operations: [
          { op: 'add_node', node: { id: 'untyped-note', data: { label: 'Loose Note', prompt: 'Hello' } } },
        ],
      }),
    });
    assert.equal(missingTypeRes.status, 200);
    const missingTypeBody = (await missingTypeRes.json()) as {
      graph: { nodes: Array<{ id: string; type?: string }> };
    };
    assert.equal(missingTypeBody.graph.nodes.find(n => n.id === 'untyped-note')?.type, 'text');

    // Reset activeGraph to 3-priced-node fixture at revision 1 for subset quote lifecycle
    activeGraph = threePricedGraph;
    activeGraphText = threePricedGraphText;
    revision = '1';

    // 2. T1-04: Positive subset quote preview -> confirm -> produce, tamper 409, and subset retake in/out
    const subsetScope = canonicalQuoteNodeScope(undefined, ['shot-2', 'shot-1'], ['shot-1', 'shot-2', 'shot-big']);
    assert.equal(subsetScope, 'subset:shot-1,shot-2');
    assert.equal(canonicalQuoteNodeScope(undefined, ['shot-1', 'shot-2', 'shot-big'], ['shot-1', 'shot-2', 'shot-big']), undefined);
    assert.equal(canonicalQuoteNodeScope(undefined, ['shot-2'], ['shot-1', 'shot-2', 'shot-big']), 'shot-2');

    const subsetPreviewRes = await app.request('/projects/p1/quotes/preview', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-subset',
        nodeIds: ['shot-2', 'shot-1'],
      }),
    });
    assert.equal(subsetPreviewRes.status, 200);
    const subsetCard = (await subsetPreviewRes.json()) as {
      quoteId: string;
      inputFingerprint: string;
      baselineCost: string;
      retakeCap: string;
      nodeId?: string;
      nodeIds?: string[];
      pricedNodeIds: string[];
    };
    assert.equal(subsetCard.nodeId, undefined, 'internal quote preview must never leak subset:... in external nodeId');
    assert.deepEqual(subsetCard.nodeIds, ['shot-1', 'shot-2']);
    assert.equal(subsetCard.baselineCost, '100');
    assert.equal(subsetCard.retakeCap, '20');
    assert.deepEqual(subsetCard.pricedNodeIds, ['shot-1', 'shot-2']);
    const expectedSubsetFp = pilotQuoteFingerprint(
      'p1',
      { canvasId: 'c1', expectedRevision: '1', batchId: 'b-subset', nodeId: 'subset:shot-1,shot-2' },
      threePricedGraphText,
    );
    assert.equal(subsetCard.inputFingerprint, expectedSubsetFp);
    const expectedSubsetSig = signQuoteCard(
      token,
      { workspaceId: 'ws-1', memberId: 'm-1' },
      expectedSubsetFp,
      new Map([['shot-1', 80n], ['shot-2', 20n]]),
    );
    assert.equal(subsetCard.quoteId, expectedSubsetFp + expectedSubsetSig);

    // Simulate human confirmation persisting subset scope in tv_quote_confirmations
    confirmedScope = 'subset:shot-1,shot-2';
    confirmedFp = subsetCard.inputFingerprint;
    confirmedBaseline = 100n;

    // GET quote status must decode subset:shot-1,shot-2 into nodeIds without leaking raw scope in nodeId
    const statusRes = await app.request(
      `/projects/p1/quotes/${subsetCard.quoteId}?workspaceId=ws-1&memberId=m-1`,
      { headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token } },
    );
    assert.equal(statusRes.status, 200);
    const statusCard = (await statusRes.json()) as { nodeId?: string; nodeIds?: string[]; confirmed?: boolean };
    assert.equal(statusCard.confirmed, true);
    assert.equal(statusCard.nodeId, undefined, 'subset quote status must not leak subset:... into nodeId');
    assert.deepEqual(statusCard.nodeIds, ['shot-1', 'shot-2']);

    // Tampered subset on produce -> 409 QUOTE_FINGERPRINT_MISMATCH, 0 jobs
    const tamperedSubsetRes = await app.request('/projects/p1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-tamper-1',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-subset',
        quoteId: subsetCard.quoteId,
        nodeIds: ['shot-1', 'shot-big'],
      }),
    });
    assert.equal(tamperedSubsetRes.status, 409);
    assert.equal(((await tamperedSubsetRes.json()) as { error?: string }).error, 'QUOTE_FINGERPRINT_MISMATCH');
    assert.equal(dispatchedJobs.length, 0);

    // Tampered full batch on subset quote -> 409 QUOTE_FINGERPRINT_MISMATCH, 0 jobs
    const tamperedFullRes = await app.request('/projects/p1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-tamper-full',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-subset',
        quoteId: subsetCard.quoteId,
        nodeIds: ['shot-1', 'shot-2', 'shot-big'],
      }),
    });
    assert.equal(tamperedFullRes.status, 409);
    assert.equal(dispatchedJobs.length, 0);

    assert.deepEqual(orderedNodes, []);

    // Matching subset produce -> 202, dispatches ONLY shot-1 and shot-2
    const okSubsetProduce = await app.request('/projects/p1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-subset-ok',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-subset',
        quoteId: subsetCard.quoteId,
        nodeIds: ['shot-2', 'shot-1'],
      }),
    });
    assert.equal(okSubsetProduce.status, 202);
    assert.deepEqual(
      dispatchedJobs.map(j => j.nodeId),
      ['shot-1', 'shot-2'],
    );

    assert.deepEqual(orderedNodes, ['shot-1', 'shot-2']);

    // Retake outside confirmed subset -> 400 INVALID_RETAKE, 0 new jobs
    const outOfSubsetRetake = await app.request('/projects/p1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-retake-out',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-subset',
        quoteId: subsetCard.quoteId,
        stage: 'retake',
        targetNodeId: 'shot-big',
      }),
    });
    assert.equal(outOfSubsetRetake.status, 400);
    assert.equal(dispatchedJobs.length, 2);

    // Retake inside confirmed subset within 20% cap -> 202, 1 new job for shot-2
    const inSubsetRetake = await app.request('/projects/p1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-retake-in',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-subset',
        quoteId: subsetCard.quoteId,
        stage: 'retake',
        targetNodeId: 'shot-2',
      }),
    });
    assert.equal(inSubsetRetake.status, 202);
    assert.equal(dispatchedJobs.length, 3);
    assert.equal(dispatchedJobs[2].nodeId, 'shot-2');

    // Single-node confirmation applies even when the caller omits the selection.
    confirmedScope = 'shot-1';
    confirmedFp = pilotQuoteFingerprint('p1', {
      canvasId: 'c1', expectedRevision: '1', batchId: 'b-subset', nodeId: confirmedScope,
    }, activeGraphText);
    const produce = (nodeId?: string) => app.request('/projects/p1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-single-' + (nodeId ?? 'default'), workspaceId: 'ws-1', memberId: 'm-1',
        projectId: 'p1', canvasId: 'c1', expectedRevision: '1', batchId: 'b-subset', quoteId: confirmedFp, nodeId,
      }),
    });
    const priorOrders = orderedNodes.length;
    assert.equal((await produce('shot-2')).status, 409);
    assert.equal(dispatchedJobs.length, 3);
    assert.equal(orderedNodes.length, priorOrders);
    assert.equal((await produce()).status, 202);
    assert.deepEqual(dispatchedJobs.slice(3).map(j => j.nodeId), ['shot-1']);
    assert.deepEqual(orderedNodes.slice(priorOrders), ['shot-1']);

    // 3. T1-04: AMR 4xx error passthrough on quotes/preview (e.g. 402 insufficient balance)
    const amr402Pricing = pilotMedia(
      { AMR_API_INTERNAL_URL: 'https://amr.internal.test', AMR_INTERNAL_TOKEN: 'secret-token' },
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'insufficient_balance',
              message: 'Workspace balance is $0.00 at https://secret.internal/pay with Bearer topsecret',
            },
          }),
          { status: 402, headers: { 'content-type': 'application/json' } },
        ),
    );
    const appWithAmr402 = internalSuperAgentRoutes(mockPool, token, {
      estimateNodeCredits: async (node, actor) =>
        amr402Pricing.estimate(
          { workspaceId: actor.workspaceId, memberId: actor.memberId, role: actor.role, appUserId: actor.memberId, writable: true },
          node.data,
        ),
      fetchTemplates: offlineTemplateFetch,
    });
    const amr402Res = await appWithAmr402.request('/projects/p1/quotes/preview', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-402',
        nodeId: 'shot-1',
      }),
    });
    assert.equal(amr402Res.status, 402);
    const amr402Body = (await amr402Res.json()) as { error?: string; code?: string; message?: string };
    assert.equal(amr402Body.code, 'INSUFFICIENT_BALANCE');
    assert.match(amr402Body.message ?? '', /\$0\.00/);
    assert.doesNotMatch(amr402Body.message ?? '', /secret\.internal|topsecret/);

    // 4. T1-05: PATCH /projects/:projectId updates aspectRatio
    const patchAspectRes = await app.request('/projects/p1', {
      method: 'PATCH',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', aspectRatio: '16:9' }),
    });
    assert.equal(patchAspectRes.status, 200);
    const patchAspectBody = (await patchAspectRes.json()) as { aspectRatio?: string; name?: string };
    assert.equal(patchAspectBody.aspectRatio, '16:9');
    assert.equal(updatedAspectRatio, '16:9');

    const aspect4x3Patch = await app.request('/projects/p1', {
      method: 'PATCH',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', aspectRatio: '4:3' }),
    });
    assert.equal(aspect4x3Patch.status, 200);

    const badAspectPatch = await app.request('/projects/p1', {
      method: 'PATCH',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', aspectRatio: '21:9' }),
    });
    assert.equal(badAspectPatch.status, 400);

    // 5. T1-07: GET /templates returns merged builtin workflow + interactive templates and filters by query
    const allTemplatesRes = await app.request('/templates?workspaceId=ws-1&locale=zh-CN', {
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token },
    });
    assert.equal(allTemplatesRes.status, 200);
    const allTemplates = ((await allTemplatesRes.json()) as {
      templates: Array<{ id: string; name: string; kind: 'workflow' | 'interactive'; aspectRatio?: string; nodeCount?: number }>;
    }).templates;
    assert.ok(allTemplates.some(t => t.id === 'tpl-short-drama-9x16' && t.kind === 'workflow'));
    assert.ok(allTemplates.some(t => t.id === 'tpl-comic-changan-16x9' && t.kind === 'workflow'));
    assert.ok(allTemplates.some(t => t.id === 'palace-reborn-vertical' && t.kind === 'interactive'));

    const changanRes = await app.request(`/templates?workspaceId=ws-1&query=${encodeURIComponent('赛博长安')}`, {
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token },
    });
    assert.equal(changanRes.status, 200);
    const changanList = ((await changanRes.json()) as { templates: Array<{ id: string }> }).templates;
    assert.ok(changanList.some(t => t.id === 'tpl-comic-changan-16x9'));

    const palaceRes = await app.request(`/templates?workspaceId=ws-1&query=${encodeURIComponent('金銮惊变')}`, {
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token },
    });
    assert.equal(palaceRes.status, 200);
    const palaceList = ((await palaceRes.json()) as { templates: Array<{ id: string; kind: string }> }).templates;
    assert.ok(palaceList.some(t => t.id === 'palace-reborn-vertical' && t.kind === 'interactive'));

    // 6. T1-07: POST /canvases instantiates workflow template and interactive template via templateId
    const wfCreateRes = await app.request('/canvases', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-tpl-wf',
        workspaceId: 'ws-1',
        name: 'Cyber ChangAn Project',
        templateId: 'tpl-comic-changan-16x9',
      }),
    });
    assert.equal(wfCreateRes.status, 201);
    assert.equal(lastCreatedCanvasGraph?.aspectRatio, '16:9');
    assert.equal(lastCreatedCanvasGraph?.templateId, 'tpl-comic-changan-16x9');
    const createdNodes = lastCreatedCanvasGraph?.nodes;
    assert.ok(Array.isArray(createdNodes) && createdNodes.length >= 8);

    const interactiveCreateRes = await app.request('/canvases', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-tpl-interactive',
        workspaceId: 'ws-1',
        name: 'Palace Reborn Story',
        templateId: 'palace-reborn-vertical',
      }),
    });
    assert.equal(interactiveCreateRes.status, 201);
    const interactiveCreated = (await interactiveCreateRes.json()) as { storyId?: string; templateId?: string };
    assert.equal(interactiveCreated.templateId, 'palace-reborn-vertical');
    assert.ok(interactiveCreated.storyId && savedStories.has(interactiveCreated.storyId));

    const missingTplRes = await app.request('/canvases', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-tpl-missing',
        workspaceId: 'ws-1',
        name: 'Unknown',
        templateId: 'tpl-does-not-exist',
      }),
    });
    assert.equal(missingTplRes.status, 404);
    assert.equal(((await missingTplRes.json()) as { error?: string }).error, 'TEMPLATE_NOT_FOUND');

    // 7. Hardening: POST /quotes/preview rejects empty nodeIds: [] (fail-closed)
    const emptySubsetRes = await app.request('/projects/p1/quotes/preview', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        batchId: 'b-empty-subset',
        nodeIds: [],
      }),
    });
    assert.equal(emptySubsetRes.status, 400);

    // 8. Hardening: POST /canvases checks idempotency BEFORE fetching remote template catalog
    let templateFetchCount = 0;
    const replayDb = {
      async query(sql: string) {
        if (sql.includes('FROM tv_internal_canvas_requests')) {
          return { rows: [{ project_id: 'p-replayed', canvas_id: 'c-replayed', title: 'Existing', revision: '2' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      async connect() {
        throw new Error('should not open transaction on fast replay hit');
      },
    } as unknown as Pool;
    const replayApp = internalSuperAgentRoutes(replayDb, token, {
      fetchTemplates: (async () => {
        templateFetchCount += 1;
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    });
    const replayRes = await replayApp.request('/canvases', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-already-created',
        workspaceId: 'ws-1',
        name: 'Replay Test',
        templateId: 'tpl-comic-changan-16x9',
      }),
    });
    assert.equal(replayRes.status, 200);
    assert.equal(templateFetchCount, 0, 'idempotent POST /canvases replay must skip remote template fetches');

    // 9. Round-2 hardening: POST /produce uses real confirming session_sha256 so workers/gen/orders.dispatch claims the job,
    //    and fails closed with 403 SESSION_REVOKED when no live tv_auth_sessions row exists.
    const realSessionHash = 'c'.repeat(64);
    let sessionRevoked = false;
    const savedPlans = new Map<string, { sessionHash: string; steps: Array<{ nodeId: string; parents: string[]; body: string }> }>();
    const enqueuedJobIds: string[] = [];
    const stagedOrders = new Map<string, {
      workspace_id: string;
      job_id: string;
      run_id: string;
      project_id: string;
      canvas_id: string;
      node_id: string;
      order_seq: string;
      idempotency_key: string;
      request_body_sha256: string;
      status: string;
      task_id: string | null;
      memberId: string;
      role: string;
      wait: number;
    }>();
    const jobStatuses = new Map<string, string>();
    const workerGraph: TvCanvasGraphDocument = {
      aspectRatio: '9:16',
      nodes: [
        { id: 'shot-1', type: 'video', data: { label: 'Shot 1', prompt: 'Hero walks in rain', durationSec: 5, model: 'happywan-i2v', estimatedCredits: 50 } },
      ],
      edges: [],
    };
    const workerGraphText = JSON.stringify(workerGraph);
    const workerFp = pilotQuoteFingerprint('p-w1', { canvasId: 'c-w1', expectedRevision: '1', batchId: 'b-w1' }, workerGraphText);
    const workerQuoteId = createHash('sha256').update('worker-quote').digest('hex');
    const workerClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: 'm-worker-1', visibility: 'team' }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_canvases')) {
          return { rows: [{ graph: workerGraph, graph_text: workerGraphText, revision: '1' }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_quote_confirmations') && sql.includes('FOR UPDATE')) {
          return {
            rows: [{
              quote_id: workerQuoteId,
              node_id: null,
              input_fingerprint: workerFp,
              baseline_cost: '50',
              reserved_cost: '0',
              execution_id: workerFp,
              auth_user_id: 'auth-worker-1',
              session_sha256: realSessionHash,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('SELECT session_sha256 FROM tv_auth_sessions')) {
          if (sessionRevoked) return { rows: [], rowCount: 0 };
          return { rows: [{ session_sha256: realSessionHash }], rowCount: 1 };
        }
        if (sql.includes('SELECT auth_user_id,app_user_id FROM tv_auth_sessions')) {
          if (sessionRevoked || params[0] !== realSessionHash) return { rows: [], rowCount: 0 };
          return { rows: [{ auth_user_id: 'auth-worker-1', app_user_id: 'app-worker-1' }], rowCount: 1 };
        }
        if (sql.includes('SELECT COALESCE(max(o.order_seq)')) {
          return { rows: [{ seq: '0' }], rowCount: 1 };
        }
        if (sql.includes('SELECT j.job_id')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('INSERT INTO tv_dag_runs')) {
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_jobs')) {
          const jid = String(params[1]);
          jobStatuses.set(jid, 'queued');
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_video_orders')) {
          const jid = String(params[1]);
          stagedOrders.set(jid, {
            workspace_id: String(params[0]),
            job_id: jid,
            run_id: String(params[9]),
            project_id: String(params[2]),
            canvas_id: String(params[3]),
            node_id: String(params[4]),
            order_seq: String(params[5]),
            idempotency_key: String(params[6]),
            request_body_sha256: String(params[7]),
            status: 'queued',
            task_id: null,
            memberId: 'm-worker-1',
            role: 'editor',
            wait: 0,
          });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) {
          const ord = stagedOrders.get(String(params[1]));
          return ord ? { rows: [ord], rowCount: 1 } : { rows: [], rowCount: 0 };
        }
        if (sql.includes("AND status='succeeded'")) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("UPDATE tv_jobs SET status='submitting'")) {
          if (sessionRevoked || params[2] !== realSessionHash) return { rows: [], rowCount: 0 };
          jobStatuses.set(String(params[1]), 'submitting');
          return { rows: [{ job_id: String(params[1]) }], rowCount: 1 };
        }
        if (sql.includes("UPDATE tv_video_orders SET status='submitting'")) {
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET') || sql.includes('UPDATE tv_jobs SET')) {
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const workerPool = {
      connect: async () => workerClient,
      query: workerClient.query.bind(workerClient),
    } as unknown as Pool;
    const workerBus = {
      async save(ws: string, runId: string, plan: { sessionHash: string; steps: Array<{ nodeId: string; parents: string[]; body: string }> }) {
        savedPlans.set(`${ws}:${runId}`, plan);
      },
      async load(ws: string, runId: string) {
        return savedPlans.get(`${ws}:${runId}`) ?? null;
      },
      async enqueue(_ws: string, jobId: string) {
        enqueuedJobIds.push(jobId);
      },
      async reserve() { return true; },
      async release() {},
      client: { async publish() {} },
    } as unknown as Transport;
    const workerApp = internalSuperAgentRoutes(workerPool, token, {
      bus: workerBus,
    });

    const produceOkRes = await workerApp.request('/projects/p-w1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-worker-1',
        workspaceId: 'ws-w1',
        memberId: 'm-worker-1',
        role: 'editor',
        projectId: 'p-w1',
        canvasId: 'c-w1',
        expectedRevision: '1',
        batchId: 'b-w1',
        quoteId: workerQuoteId,
      }),
    });
    assert.equal(produceOkRes.status, 202);
    const producedBody = (await produceOkRes.json()) as { executedRunId: string; jobIds: string[] };
    assert.equal(producedBody.jobIds.length, 1);
    const plan = savedPlans.get(`ws-w1:${producedBody.executedRunId}`);
    assert.equal(plan?.sessionHash, realSessionHash, 'dispatch plan must carry confirming user real session_sha256, never digest(quoteId)');

    let amrSubmitted = 0;
    const amrStub = {
      async membership(authUserId: string, wsId: string) {
        assert.equal(authUserId, 'auth-worker-1');
        return { workspaceId: wsId, memberId: 'm-worker-1', appUserId: 'app-worker-1', role: 'editor', writable: true };
      },
      async submit() {
        amrSubmitted += 1;
        return new Response(JSON.stringify({ id: 'task-1', status: 'running' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
      async status() {
        return new Response('{}', { status: 200 });
      },
      async cancel() {
        return new Response('{}', { status: 200 });
      },
    } as unknown as Amr;
    await dispatchVideoOrder(
      workerPool,
      amrStub,
      { bus: workerBus, publish: async () => {} } as unknown as Parameters<typeof dispatchVideoOrder>[2],
      { workspaceId: 'ws-w1', jobId: producedBody.jobIds[0] },
    );
    assert.equal(jobStatuses.get(producedBody.jobIds[0]), 'submitting', 'worker must claim job with real session_sha256');
    assert.equal(amrSubmitted, 1, 'worker must submit claimed order to AMR');

    // When session is revoked, POST /produce fails closed with 403 SESSION_REVOKED and stages 0 jobs.
    sessionRevoked = true;
    const produceRevokedRes = await workerApp.request('/projects/p-w1/produce', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-worker-revoked',
        workspaceId: 'ws-w1',
        memberId: 'm-worker-1',
        role: 'editor',
        projectId: 'p-w1',
        canvasId: 'c-w1',
        expectedRevision: '1',
        batchId: 'b-w1',
        quoteId: workerQuoteId,
      }),
    });
    assert.equal(produceRevokedRes.status, 403);
    assert.equal(((await produceRevokedRes.json()) as { error?: string }).error, 'SESSION_REVOKED');
  });

  it('enforces team visibility and owner-only writes across internal project, canvas, quote, produce, interactive, adapt, and job routes', async () => {
    const token = 'v'.repeat(32);
    const projectsDb = new Map<string, { project_id: string; title: string; owner_member_id: string; visibility: 'private' | 'team' }>([
      ['p-priv', { project_id: 'p-priv', title: 'Alice Private', owner_member_id: 'm-alice', visibility: 'private' }],
      ['p-team', { project_id: 'p-team', title: 'Alice Team', owner_member_id: 'm-alice', visibility: 'team' }],
    ]);
    const canRead = (p: { owner_member_id: string; visibility: 'private' | 'team' }, wsType: string, memberId: string) =>
      wsType !== 'team' || p.owner_member_id === memberId || p.visibility === 'team';

    const client = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          const p = projectsDb.get(String(params[1]));
          if (!p || !canRead(p, String(params[2]), String(params[3]))) return { rows: [], rowCount: 0 };
          return { rows: [{ owner_member_id: p.owner_member_id, visibility: p.visibility }], rowCount: 1 };
        }
        if (sql.includes('SELECT p.project_id, p.title, p.created_at')) {
          const wsType = String(params[2]);
          const memberId = String(params[3]);
          const rows = [...projectsDb.values()]
            .filter(p => canRead(p, wsType, memberId))
            .map(p => ({ project_id: p.project_id, title: p.title, created_at: new Date(), canvas_id: 'c1', graph: { nodes: [], edges: [] }, revision: '1' }));
          return { rows, rowCount: rows.length };
        }
        if (sql.includes('SELECT title FROM tv_projects p')) {
          const p = projectsDb.get(String(params[1]));
          if (!p || !canRead(p, String(params[2]), String(params[3]))) return { rows: [], rowCount: 0 };
          return { rows: [{ title: p.title }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_canvases')) {
          return { rows: [{ canvas_id: 'c1', graph: { nodes: [], edges: [] }, graph_text: '{"nodes":[],"edges":[]}', revision: '1' }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_jobs j JOIN tv_dag_runs r') && sql.includes('count(*)')) {
          return { rows: [{ cnt: '0' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const pool = { connect: async () => client, query: client.query.bind(client) } as unknown as Pool;
    const app = internalSuperAgentRoutes(pool, token, { estimateNodeCredits: defaultEstimateNodeCredits });

    const headersFor = (memberId: string, writable = true) => ({
      [INTERNAL_SERVICE_TOKEN_HEADER]: token,
      'x-od-workspace-id': 'ws-team-1',
      'x-od-workspace-type': 'team',
      'x-od-member-id': memberId,
      'x-od-writable': writable ? '1' : '0',
      'content-type': 'application/json',
    });

    // Bob lists projects -> only p-team
    const listBob = await app.request('/projects?workspaceId=ws-team-1', { headers: headersFor('m-bob') });
    assert.equal(listBob.status, 200);
    assert.deepEqual(((await listBob.json()) as { projects: Array<{ projectId: string }> }).projects.map(p => p.projectId), ['p-team']);

    // Bob reads p-priv -> 404; p-team -> 200
    assert.equal((await app.request('/projects/p-priv/canvas?workspaceId=ws-team-1', { headers: headersFor('m-bob') })).status, 404);
    assert.equal((await app.request('/projects/p-team/canvas?workspaceId=ws-team-1', { headers: headersFor('m-bob') })).status, 200);

    // Bob mutates p-priv -> 404; mutates p-team -> 403
    assert.equal((await app.request('/projects/p-priv', { method: 'PATCH', headers: headersFor('m-bob'), body: JSON.stringify({ workspaceId: 'ws-team-1', title: 'X' }) })).status, 404);
    assert.equal((await app.request('/projects/p-team', { method: 'PATCH', headers: headersFor('m-bob'), body: JSON.stringify({ workspaceId: 'ws-team-1', title: 'X' }) })).status, 403);
    assert.equal((await app.request('/projects/p-priv/canvas/author', { method: 'POST', headers: headersFor('m-bob'), body: JSON.stringify({ requestId: 'r1', workspaceId: 'ws-team-1', projectId: 'p-priv', expectedRevision: '1', graph: { nodes: [], edges: [] } }) })).status, 404);
    assert.equal((await app.request('/projects/p-team/canvas/author', { method: 'POST', headers: headersFor('m-bob'), body: JSON.stringify({ requestId: 'r2', workspaceId: 'ws-team-1', projectId: 'p-team', expectedRevision: '1', graph: { nodes: [], edges: [] } }) })).status, 403);
    assert.equal((await app.request('/projects/p-priv/produce', { method: 'POST', headers: headersFor('m-bob'), body: JSON.stringify({ requestId: 'r3', workspaceId: 'ws-team-1', memberId: 'm-bob', projectId: 'p-priv', canvasId: 'c1', expectedRevision: '1', batchId: 'b1', quoteId: 'a'.repeat(64) }) })).status, 404);
    assert.equal((await app.request('/projects/p-team/produce', { method: 'POST', headers: headersFor('m-bob'), body: JSON.stringify({ requestId: 'r4', workspaceId: 'ws-team-1', memberId: 'm-bob', projectId: 'p-team', canvasId: 'c1', expectedRevision: '1', batchId: 'b1', quoteId: 'a'.repeat(64) }) })).status, 403);
    assert.equal((await app.request('/projects/p-priv/interactive', { method: 'POST', headers: headersFor('m-bob'), body: JSON.stringify({ workspaceId: 'ws-team-1', subAction: 'create', params: { mode: 'blank' } }) })).status, 404);
    assert.equal((await app.request('/projects/p-team/interactive', { method: 'POST', headers: headersFor('m-bob'), body: JSON.stringify({ workspaceId: 'ws-team-1', subAction: 'create', params: { mode: 'blank' } }) })).status, 403);

    // Read-only caller cannot create project (403)
    assert.equal((await app.request('/canvases', { method: 'POST', headers: headersFor('m-alice', false), body: JSON.stringify({ requestId: 'r-ro', workspaceId: 'ws-team-1', name: 'Denied' }) })).status, 403);
  });

  it('OPEND-8533: rejects unavailable sound-effects models during canvas/author and allows deleting legacy broken nodes', async () => {
    const token = 'test-token-opend-8533';
    let persistedGraph: { nodes: Array<{ id: string; type?: string; data: Record<string, unknown> }>; edges: unknown[] } = {
      nodes: [{ id: 'sfx-legacy', type: 'audio', data: { label: 'Legacy SFX', model: 'sound-effects', prompt: 'Boom' } }],
      edges: [],
    };
    let revision = '1';
    let updateCount = 0;

    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_canvases') && sql.includes('FOR UPDATE')) {
          return {
            rows: [{ canvas_id: 'c-1', graph: persistedGraph, node_positions: {}, revision }],
            rowCount: 1,
          };
        }
        if (sql.includes('UPDATE tv_canvases SET graph')) {
          updateCount += 1;
          persistedGraph = JSON.parse(String(params[4]));
          revision = String(Number(revision) + 1);
          return { rows: [{ revision }], rowCount: 1 };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
      release() {},
    };
    const mockPool = {
      query: mockClient.query,
      async connect() {
        return mockClient;
      },
    } as unknown as Pool;

    const app = internalSuperAgentRoutes(mockPool, token, {
      listCloudModels: async () => [
        {
          id: 'opendesign:nano-banana-3',
          name: 'nano-banana-3',
          displayName: 'Nano Banana 3',
          providerId: 'opendesign-account',
          providerKind: 'opendesign-account',
          modality: 'image',
          categories: ['IMAGE'],
          description: '',
          supportedModes: ['text-to-image'],
          source: 'live',
        },
        {
          id: 'opendesign:byteplus-tts-2',
          name: 'byteplus-tts-2',
          displayName: 'BytePlus TTS 2',
          providerId: 'opendesign-account',
          providerKind: 'opendesign-account',
          modality: 'audio',
          audioSubKind: 'tts',
          categories: ['AUDIO'],
          description: '',
          supportedModes: ['text-to-speech'],
          source: 'live',
        },
        {
          id: 'opendesign:elevenlabs-music-v2',
          name: 'elevenlabs-music-v2',
          displayName: 'ElevenLabs Music v2',
          providerId: 'opendesign-account',
          providerKind: 'opendesign-account',
          modality: 'audio',
          audioSubKind: 'music',
          categories: ['AUDIO'],
          description: '',
          supportedModes: ['text-to-music'],
          source: 'live',
        },
      ],
    });

    // 1. Full graph authoring with model="sound-effects" is rejected BEFORE mutating DB
    const badRes = await app.request('/projects/p-1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-8533-bad',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p-1',
        canvasId: 'c-1',
        expectedRevision: '1',
        graph: {
          nodes: [
            { id: 'img-1', type: 'image', data: { label: 'Frame', model: 'nano-banana-3', prompt: 'Hero' } },
            { id: 'sfx-1', type: 'audio', data: { label: 'Sword SFX', model: 'sound-effects', mode: 'text-to-sfx', prompt: 'Sword clash' } },
          ],
          edges: [],
        },
      }),
    });
    assert.equal(badRes.status, 400);
    const badBody = (await badRes.json()) as {
      error?: string;
      message?: string;
      invalidNodes?: Array<{ nodeId: string; model: string }>;
      availableModels?: { audio: { tts: string[]; music: string[]; sfx: string[] } };
    };
    assert.equal(badBody.error, 'UNAVAILABLE_CLOUD_MODEL');
    assert.match(String(badBody.message), /sfx-1/);
    assert.match(String(badBody.message), /byteplus-tts-2/);
    assert.deepEqual(badBody.invalidNodes?.map((n) => n.nodeId), ['sfx-1']);
    assert.deepEqual(badBody.availableModels?.audio.sfx, []);
    assert.equal(updateCount, 0, 'invalid model write must NOT mutate tv_canvases');

    // 2. Incremental delete_node on a legacy canvas with sfx-legacy succeeds cleanly
    const delRes = await app.request('/projects/p-1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-8533-del',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p-1',
        canvasId: 'c-1',
        expectedRevision: '1',
        operations: [{ op: 'delete_node', nodeId: 'sfx-legacy' }],
      }),
    });
    assert.equal(delRes.status, 200);
    assert.equal(updateCount, 1);

    // 3. Authoring with valid live models succeeds cleanly
    const okRes = await app.request('/projects/p-1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-8533-ok',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p-1',
        canvasId: 'c-1',
        expectedRevision: '2',
        graph: {
          nodes: [
            { id: 'img-1', type: 'image', data: { label: 'Frame', model: 'nano-banana-3', prompt: 'Hero' } },
            { id: 'bgm-1', type: 'audio', data: { label: 'BGM', model: 'elevenlabs-music-v2', mode: 'text-to-music', prompt: 'Wuxia score' } },
          ],
          edges: [],
        },
      }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(updateCount, 2);
  });

  it('normalizes interactive_story variables aliases (key/label/default/value) into canonical { id, name, type, initialValue }', async () => {
    const token = 'test-token-interactive-vars';
    const savedStories = new Map<string, Record<string, unknown>>();
    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_interactive_stories') && sql.includes('FOR UPDATE')) {
          const existing = savedStories.get(String(params[1]));
          return { rows: existing ? [{ project_id: 'p-1', story_id: String(params[1]), draft: existing }] : [], rowCount: existing ? 1 : 0 };
        }
        if (sql.includes('INSERT INTO tv_interactive_stories')) {
          const sid = String(params[2]);
          savedStories.set(sid, params[3] as Record<string, unknown>);
          return { rows: [{ story_id: sid }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const mockPool = { query: mockClient.query, async connect() { return mockClient; } } as unknown as Pool;
    const app = internalSuperAgentRoutes(mockPool, token);

    const res = await app.request('/projects/p-1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        subAction: 'create',
        params: {
          storyId: 'story-var-norm',
          title: 'Last Takeout',
          aspectRatio: '9:16',
          story: {
            startNodeId: 's1',
            variables: [
              { key: 'alert', default: 0 },
              { id: 'hasKey', label: 'Key Found', value: false },
              { key: 'trust', defaultValue: '2' },
            ],
            nodes: [
              {
                id: 's1',
                title: 'Door',
                role: 'main',
                choices: [
                  {
                    id: 'c1',
                    label: 'Open',
                    targetNodeId: 'e1',
                    condition: { variable: 'alert', op: '>=', value: 0 },
                    effects: [{ key: 'trust', op: '+=', delta: 1 }],
                  },
                ],
              },
              { id: 'e1', title: 'End', role: 'ending', choices: [], ending: { id: 'end1', title: 'Safe', kind: 'good' } },
            ],
          },
        },
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      story: {
        variables: Array<Record<string, unknown>>;
        nodes: Array<{ choices: Array<{ condition?: { mode: string; clauses: Array<Record<string, unknown>> }; effects?: Array<Record<string, unknown>> }> }>;
      };
    };
    assert.deepEqual(
      body.story.variables.map(v => ({ id: v.id, name: v.name, type: v.type, initialValue: v.initialValue })),
      [
        { id: 'alert', name: 'alert', type: 'number', initialValue: 0 },
        { id: 'hasKey', name: 'Key Found', type: 'boolean', initialValue: false },
        { id: 'trust', name: 'trust', type: 'number', initialValue: 2 },
      ],
    );
    assert.deepEqual(body.story.nodes[0].choices[0].condition, {
      mode: 'all',
      clauses: [{ variableId: 'alert', op: 'gte', value: 0 }],
    });
    assert.deepEqual(body.story.nodes[0].choices[0].effects, [
      { variableId: 'trust', op: 'add', value: 1 },
    ]);

    // Also verify extended interactive condition/effect aliases (varId/variable_id/target/name + object-map shorthand + delta inference)
    const res2 = await app.request('/projects/p-1/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        subAction: 'create',
        params: {
          storyId: 'story-var-norm-ext',
          title: 'Last Takeout 2',
          aspectRatio: '9:16',
          story: {
            startNodeId: 's1',
            variables: [
              { id: 'doorOpen', name: 'Door Open', type: 'boolean', initialValue: false },
              { id: 'resolve', name: 'Resolve', type: 'number', initialValue: 1 },
            ],
            nodes: [
              {
                id: 's1',
                title: 'Door',
                role: 'branch',
                choices: [
                  {
                    id: 'c1',
                    label: 'Map shorthand',
                    targetNodeId: 'e1',
                    condition: { varId: 'doorOpen', value: false },
                    effects: { doorOpen: true, resolve: '+2' },
                  },
                  {
                    id: 'c2',
                    label: 'Extended field aliases + delta',
                    targetNodeId: 'e1',
                    condition: { variable_id: 'resolve', op: '>=', value: 1 },
                    effects: [
                      { target: 'resolve', delta: -1 },
                      { name: 'doorOpen', value: true },
                      { resolve: '+1' },
                    ],
                  },
                ],
              },
              { id: 'e1', title: 'End', role: 'ending', choices: [], ending: { id: 'end1', title: 'Safe', kind: 'good' } },
            ],
          },
        },
      }),
    });
    assert.equal(res2.status, 201);
    const body2 = (await res2.json()) as {
      story: {
        nodes: Array<{ choices: Array<{ condition?: { mode: string; clauses: Array<Record<string, unknown>> }; effects?: Array<Record<string, unknown>> }> }>;
      };
    };
    assert.deepEqual(body2.story.nodes[0].choices[0].condition, {
      mode: 'all',
      clauses: [{ variableId: 'doorOpen', op: 'eq', value: false }],
    });
    assert.deepEqual(body2.story.nodes[0].choices[0].effects, [
      { variableId: 'doorOpen', op: 'set', value: true },
      { variableId: 'resolve', op: 'add', value: 2 },
    ]);
    assert.deepEqual(body2.story.nodes[0].choices[1].condition, {
      mode: 'all',
      clauses: [{ variableId: 'resolve', op: 'gte', value: 1 }],
    });
    assert.deepEqual(body2.story.nodes[0].choices[1].effects, [
      { variableId: 'resolve', op: 'sub', value: 1 },
      { variableId: 'doorOpen', op: 'set', value: true },
      { variableId: 'resolve', op: 'add', value: 1 },
    ]);
  });

  it('normalizes camelCase/kebab-case/synonym canvas_author operations and strips redundant type keys', async () => {
    const token = 't'.repeat(32);
    let revision = 1;
    let storedGraph: { nodes: Array<Record<string, unknown>>; edges: Array<Record<string, unknown>> } = {
      nodes: [{ id: 'n-tts-1', type: 'audio', data: { label: 'VO', model: 'byteplus-tts-2', prompt: 'old' } }],
      edges: [],
    };
    const mockClient = {
      async query(sql: string, params?: unknown[]) {
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
        }
        if (/SELECT canvas_id, graph, node_positions, revision::text FROM tv_canvases/i.test(sql)) {
          return { rowCount: 1, rows: [{ canvas_id: 'c1', graph: storedGraph, node_positions: {}, revision: String(revision) }] };
        }
        if (/UPDATE tv_canvases SET graph/i.test(sql)) {
          storedGraph = JSON.parse(String(params?.[4] ?? '{}'));
          revision += 1;
          return { rowCount: 1, rows: [{ revision: String(revision) }] };
        }
        return { rowCount: 0, rows: [] };
      },
      release() {},
    };
    const mockPool = { connect: async () => mockClient, query: mockClient.query.bind(mockClient) } as unknown as Pool;
    const app = internalSuperAgentRoutes(mockPool, token);

    const res = await app.request('/projects/p1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-camel-ops-1',
        workspaceId: 'ws-1',
        projectId: 'p1',
        canvasId: 'c1',
        expectedRevision: '1',
        operations: [
          { type: 'updateNode', nodeId: 'n-tts-1', data: { prompt: 'new voiceover' } },
          { action: 'add-node', id: 'n-vid-1', type: 'video', label: 'Shot 1', prompt: 'rain' },
          { type: 'addEdge', source: 'n-tts-1', target: 'n-vid-1' },
          { op: 'update_node_data', nodeId: 'n-vid-1', type: 'video', data: { prompt: 'rain updated' } },
        ],
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      graph: { nodes: Array<{ id: string; data: Record<string, unknown> }>; edges: Array<{ source: string; target: string }> };
    };
    assert.equal(body.graph.nodes.find(n => n.id === 'n-tts-1')?.data.prompt, 'new voiceover');
    assert.equal(body.graph.nodes.find(n => n.id === 'n-vid-1')?.data.prompt, 'rain updated');
    assert.equal(body.graph.edges.length, 1);
    assert.equal(body.graph.edges[0].source, 'n-tts-1');
    assert.equal(body.graph.edges[0].target, 'n-vid-1');
  });

  it('OPEND-8595: preserves bound/generated server output slots across full-graph rewrites and surfaces concrete INVALID_GRAPH IDs', async () => {
    const token = 'test-internal-service-token';
    let revision = '1';
    let persistedGraph: Record<string, unknown> = {
      name: 'Product Spot',
      aspectRatio: '9:16',
      nodes: [
        {
          id: 'n-prod-anchor',
          type: 'image',
          position: { x: 100, y: 120 },
          data: {
            label: 'Uploaded Cream Jar',
            status: 'completed',
            stale: false,
            outputAssets: [{ id: 'bound-f018', kind: 'image', relativePath: 'bound-f018.png', source: 'bound_workspace_asset' }],
            takeHistory: [{ id: 'bind-1', outputAssets: [{ id: 'bound-f018' }] }],
            takes: [{ id: 'bind-1', outputAssets: [{ id: 'bound-f018' }] }],
            activeTakeIndex: 0,
          },
        },
        {
          id: 'n-kf-1',
          type: 'image',
          position: { x: 540, y: 120 },
          data: {
            label: 'Shot 1 Keyframe',
            mode: 'image-to-image',
            model: 'nano-banana-3',
            prompt: 'Original macro frost shot',
            status: 'completed',
            stale: false,
            outputAssets: [{ id: 'gen-kf1', kind: 'image', relativePath: 'gen-kf1.png' }],
            takeHistory: [{ id: 'take-1', outputAssets: [{ id: 'gen-kf1' }] }],
            takes: [{ id: 'take-1', outputAssets: [{ id: 'gen-kf1' }] }],
            activeTakeIndex: 0,
            activeOrderSeq: 7,
            lastJobId: 'job-kf1',
            lastCostUsd: 0.04,
          },
        },
        {
          id: 'n-type-shift',
          type: 'image',
          data: {
            label: 'Will Become Video',
            status: 'completed',
            activeOrderSeq: 4,
            takes: [{ id: 'old-take', outputAssets: [{ id: 'old-img' }] }],
            outputAssets: [{ id: 'old-img', kind: 'image', relativePath: 'old-img.png' }],
          },
        },
      ],
      edges: [{ id: 'e-1', source: 'n-prod-anchor', target: 'n-kf-1', targetHandle: 'ref_image' }],
    };

    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_canvases') && sql.includes('FOR UPDATE')) {
          return {
            rows: [{ canvas_id: 'c-1', graph: persistedGraph, node_positions: {}, revision }],
            rowCount: 1,
          };
        }
        if (sql.includes('UPDATE tv_canvases SET graph')) {
          persistedGraph = JSON.parse(String(params[4]));
          revision = String(Number(revision) + 1);
          return { rows: [{ revision }], rowCount: 1 };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
      release() {},
    };
    const mockPool = {
      query: mockClient.query,
      async connect() {
        return mockClient;
      },
    } as unknown as Pool;
    const app = internalSuperAgentRoutes(mockPool, token);

    // 1. Dangling edge + duplicate node ID returns actionable INVALID_GRAPH details
    const badGraphRes = await app.request('/projects/p-1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-8595-bad',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p-1',
        canvasId: 'c-1',
        expectedRevision: '1',
        graph: {
          nodes: [
            { id: 'n-a', type: 'image', data: { label: 'A', prompt: 'p' } },
            { id: 'n-a', type: 'image', data: { label: 'A dup', prompt: 'p' } },
          ],
          edges: [{ source: 'n-a', target: 'n-ghost', targetHandle: null }],
        },
      }),
    });
    assert.equal(badGraphRes.status, 400);
    const badBody = (await badGraphRes.json()) as {
      error?: string;
      message?: string;
      duplicateNodeIds?: string[];
      danglingEdges?: Array<{ source: string; target: string; missingNodeIds: string[] }>;
    };
    assert.equal(badBody.error, 'INVALID_GRAPH');
    assert.deepEqual(badBody.duplicateNodeIds, ['n-a']);
    assert.deepEqual(badBody.danglingEdges?.[0]?.missingNodeIds, ['n-ghost']);
    assert.match(badBody.message ?? '', /n-ghost/);

    // 2. Full-graph rewrite preserves static bound anchor outputAssets (stale: false),
    //    preserves priced node outputAssets/takeHistory (marking stale: true when prompt changes),
    //    and drops stale image outputAssets when n-type-shift changes canonical type image -> video.
    const rewriteRes = await app.request('/projects/p-1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-8595-rewrite',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p-1',
        canvasId: 'c-1',
        expectedRevision: '1',
        graph: {
          aspectRatio: '9:16',
          nodes: [
            {
              id: 'n-prod-anchor',
              type: 'image',
              data: { label: 'Uploaded Cream Jar (Renamed)', resolution: null },
            },
            {
              id: 'n-kf-1',
              type: 'image',
              data: {
                label: 'Shot 1 Keyframe',
                mode: 'image-to-image',
                model: 'nano-banana-3',
                prompt: 'Updated macro frost shot with golden rim light',
              },
            },
            {
              id: 'n-type-shift',
              type: 'video',
              data: {
                label: 'Now Video Shot',
                mode: 'image-to-video',
                model: 'happywan',
                prompt: 'Camera push in',
                durationSec: '2.6',
              },
            },
          ],
          edges: [
            { source: 'n-prod-anchor', target: 'n-kf-1', targetHandle: 'ref_image' },
            { source: 'n-kf-1', target: 'n-type-shift', targetHandle: 'first_frame' },
          ],
        },
      }),
    });
    assert.equal(rewriteRes.status, 200);
    const savedNodes = persistedGraph.nodes as Array<{ id: string; type: string; position?: { x: number; y: number }; data: Record<string, unknown> }>;
    const savedAnchor = savedNodes.find(n => n.id === 'n-prod-anchor')!;
    assert.equal((savedAnchor.data.outputAssets as Array<{ id: string }>)[0]?.id, 'bound-f018');
    assert.equal(savedAnchor.data.status, 'completed');
    assert.equal(savedAnchor.data.stale, false);
    assert.equal('resolution' in savedAnchor.data, false);
    assert.deepEqual(savedAnchor.position, { x: 100, y: 120 });

    const savedKf1 = savedNodes.find(n => n.id === 'n-kf-1')!;
    assert.equal((savedKf1.data.outputAssets as Array<{ id: string }>)[0]?.id, 'gen-kf1');
    assert.deepEqual(savedKf1.data.takes, [{ id: 'take-1', outputAssets: [{ id: 'gen-kf1' }] }]);
    assert.deepEqual(savedKf1.data.takeHistory, [{ id: 'take-1', outputAssets: [{ id: 'gen-kf1' }] }]);
    assert.equal(savedKf1.data.activeOrderSeq, 7, 'activeOrderSeq must survive full-graph rewrites to prevent stale-job overwrites');
    assert.equal(savedKf1.data.lastJobId, 'job-kf1');
    assert.equal(savedKf1.data.stale, true, 'priced node whose prompt changed must be marked stale while keeping paid takeHistory');

    const savedVideo = savedNodes.find(n => n.id === 'n-type-shift')!;
    assert.equal(savedVideo.type, 'video');
    assert.equal(savedVideo.data.outputAssets, undefined, 'type-changed node must not inherit mismatched modality outputAssets');
    assert.equal(savedVideo.data.takes, undefined, 'type-changed node must not inherit mismatched modality takes');
    assert.equal(savedVideo.data.activeOrderSeq, undefined, 'type-changed node must not inherit previous activeOrderSeq');
    assert.equal(savedVideo.data.durationSec, 3, 'numeric-string float durationSec must round to integer 3');

    // 3. update_node with caller-supplied takes: [] is rejected and leaves persisted take history intact
    const clearTakesRes = await app.request('/projects/p-1/canvas/author', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-8595-clear-takes',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        projectId: 'p-1',
        canvasId: 'c-1',
        expectedRevision: revision,
        operations: [{ op: 'update_node', nodeId: 'n-kf-1', data: { takes: [] } }],
      }),
    });
    assert.equal(clearTakesRes.status, 400);
    const clearTakesBody = (await clearTakesRes.json()) as { error?: string; field?: string };
    assert.equal(clearTakesBody.error, 'TV_OUTPUT_SLOT_WRITE_FORBIDDEN');
    assert.equal(clearTakesBody.field, 'takes');
    const persistedKf1AfterReject = (persistedGraph.nodes as Array<{ id: string; data: Record<string, unknown> }>).find(
      n => n.id === 'n-kf-1',
    )!;
    assert.deepEqual(persistedKf1AfterReject.data.takes, [{ id: 'take-1', outputAssets: [{ id: 'gen-kf1' }] }]);

    // 4. Direct defense-in-depth: preserveServerNodeOutputs gives server-owned slots precedence over caller-provided takes: []
    const preserved = preserveServerNodeOutputs(
      [
        {
          id: 'n-kf-1',
          type: 'image',
          data: {
            prompt: 'Old prompt',
            outputAssets: [{ id: 'gen-kf1', kind: 'image', relativePath: 'gen-kf1.png' }],
            takes: [{ id: 'take-1', outputAssets: [{ id: 'gen-kf1' }] }],
            takeHistory: [{ id: 'take-1', outputAssets: [{ id: 'gen-kf1' }] }],
            activeTakeIndex: 0,
          },
        },
      ],
      [
        {
          id: 'n-kf-1',
          type: 'image',
          data: {
            prompt: 'New prompt',
            takes: [],
            takeHistory: [],
            activeTakeIndex: 99,
          },
        },
      ],
    );
    assert.equal(preserved[0].data.prompt, 'New prompt');
    assert.deepEqual(preserved[0].data.takes, [{ id: 'take-1', outputAssets: [{ id: 'gen-kf1' }] }]);
    assert.deepEqual(preserved[0].data.takeHistory, [{ id: 'take-1', outputAssets: [{ id: 'gen-kf1' }] }]);
    assert.equal(preserved[0].data.activeTakeIndex, 0);
  });

  it('OPEND-8872 / OPEND-8873 / OPEND-8874: strips bulky inline SVGs in tool responses, merges update nodes non-destructively, orders multi-story reads by updatedAt DESC, and preserves choiceTrigger/countdown fields', async () => {
    const token = 'test-internal-token-interactive-b';
    const stories = new Map<string, { story_id: string; project_id: string; draft: Record<string, unknown> }>();

    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_interactive_stories') && sql.includes('FOR UPDATE')) {
          const storyId = String(params[1]);
          const row = stories.get(storyId);
          return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
        }
        if (sql.includes('INSERT INTO tv_interactive_stories') || sql.includes('UPDATE tv_interactive_stories SET draft')) {
          const projectId = String(params[1]);
          const storyId = String(params[2]);
          const rawDraft = params[3];
          const draft = (typeof rawDraft === 'string' ? JSON.parse(rawDraft) : structuredClone(rawDraft)) as Record<string, unknown>;
          stories.set(storyId, { story_id: storyId, project_id: projectId, draft });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('FROM tv_interactive_stories')) {
          // Assert OPEND-8873: every multi-story read MUST order by draft->>'updatedAt' DESC NULLS LAST, story_id
          assert.match(
            sql,
            /ORDER BY draft->>'updatedAt' DESC NULLS LAST, story_id/,
            `Interactive story query must order by updatedAt DESC, got SQL: ${sql}`,
          );
          const requestedStoryId = params.length >= 3 && typeof params[2] === 'string' ? params[2] : null;
          let rows = [...stories.values()].filter(r => r.project_id === String(params[1]));
          if (requestedStoryId) {
            rows = rows.filter(r => r.story_id === requestedStoryId);
          }
          rows.sort((a, b) => {
            const ua = String(a.draft.updatedAt ?? '');
            const ub = String(b.draft.updatedAt ?? '');
            if (ua !== ub) return ub.localeCompare(ua);
            return a.story_id.localeCompare(b.story_id);
          });
          if (sql.includes('LIMIT 1')) rows = rows.slice(0, 1);
          return { rows, rowCount: rows.length };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
      release() {},
    };
    const mockPool = {
      query: mockClient.query,
      async connect() {
        return mockClient;
      },
    } as unknown as Pool;
    const app = internalSuperAgentRoutes(mockPool, token);

    // 1. OPEND-8872: create template story -> response omits 248KB inline SVGs while PostgreSQL retains real SVG URLs
    const createTplRes = await app.request('/projects/p-int/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        subAction: 'create',
        params: { mode: 'template', templateId: 'midnight-station', storyId: 'story-a-older' },
      }),
    });
    assert.equal(createTplRes.status, 201);
    const createTplText = await createTplRes.text();
    assert.ok(createTplText.length < 30_000, `Template create response should be compact (<30KB), got ${createTplText.length} bytes`);
    assert.equal(createTplText.includes('data:image/svg+xml'), false, 'Tool response must not embed raw inline SVGs');
    const createTplJson = JSON.parse(createTplText) as {
      story: { coverUrl?: string; nodes: Array<{ id: string; media: { kind: string; url?: string; posterUrl?: string } }> };
    };
    assert.equal(createTplJson.story.coverUrl, '[inline-media-omitted]');
    assert.equal(createTplJson.story.nodes[0].media.url, '[inline-media-omitted]');

    // Verify PostgreSQL still has the full intact template SVG URLs
    const persistedBeforeUpdate = stories.get('story-a-older')!;
    const persistedNodesBefore = persistedBeforeUpdate.draft.nodes as Array<{
      id: string;
      media: { kind: string; url?: string; posterUrl?: string };
      position: { x: number; y: number };
    }>;
    assert.ok(persistedNodesBefore.length >= 6);
    const firstNodeId = persistedNodesBefore[0].id;
    const firstNodeSvgUrl = persistedNodesBefore[0].media.url!;
    assert.ok(firstNodeSvgUrl.startsWith('data:image/svg+xml'));
    const firstNodePosition = { ...persistedNodesBefore[0].position };

    // 2. OPEND-8872 + OPEND-8874: partial `update` with `nodes: [{ id, title, countdownMs, timeoutChoiceId, triggerAtMs }]`
    //    must preserve untouched template scenes, preserve existing storyboard media & position, AND hoist choiceTrigger!
    const updateRes = await app.request('/projects/p-int/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        subAction: 'update',
        params: {
          storyId: 'story-a-older',
          nodes: [
            {
              id: firstNodeId,
              title: 'Edited Opening Scene',
              countdownMs: 6000,
              triggerAtMs: 2500,
              timeoutChoiceId: 'c-timeout',
              timeoutTargetNodeId: persistedNodesBefore[1].id,
              pauseOnPrompt: true,
              media: { kind: 'placeholder', durationMs: 9000 },
            },
          ],
        },
      }),
    });
    assert.equal(updateRes.status, 200);
    const updateBody = (await updateRes.json()) as {
      story: { nodes: Array<{ id: string; title: string; choiceTrigger?: Record<string, unknown> }> };
    };
    assert.equal(updateBody.story.nodes.length, persistedNodesBefore.length, 'Partial update must not delete untouched template nodes');
    assert.equal(updateBody.story.nodes[0].title, 'Edited Opening Scene');
    assert.deepEqual(updateBody.story.nodes[0].choiceTrigger, {
      mode: 'at_time',
      triggerAtMs: 2500,
      countdownMs: 6000,
      timeoutChoiceId: 'c-timeout',
      timeoutTargetNodeId: persistedNodesBefore[1].id,
      pauseOnPrompt: true,
    });

    // Persisted DB node must still retain its original storyboard SVG media & position (and updated durationMs)
    const persistedAfterUpdate = (stories.get('story-a-older')!.draft.nodes as Array<{
      id: string;
      media: { kind: string; url?: string; durationMs: number };
      position: { x: number; y: number };
      choiceTrigger?: Record<string, unknown>;
    }>)[0];
    assert.equal(persistedAfterUpdate.media.kind, 'storyboard');
    assert.equal(persistedAfterUpdate.media.url, firstNodeSvgUrl);
    assert.equal(persistedAfterUpdate.media.durationMs, 9000);
    assert.deepEqual(persistedAfterUpdate.position, firstNodePosition);
    assert.equal(persistedAfterUpdate.choiceTrigger?.countdownMs, 6000);

    // 3. OPEND-8873: Create a second story whose ID sorts AFTER `story-a-older` alphabetically, with a newer updatedAt.
    //    GET /interactive, POST subAction=get, and POST subAction=list MUST return `story-z-newer` first!
    stories.get('story-a-older')!.draft.updatedAt = '2026-01-01T00:00:00.000Z';
    const createSecondRes = await app.request('/projects/p-int/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        subAction: 'create',
        params: {
          storyId: 'story-z-newer',
          title: 'Newer Story',
          story: {
            startNodeId: 's1',
            nodes: [
              {
                id: 's1',
                title: 'Start',
                role: 'branch',
                countdownSec: 5,
                timeoutTargetNodeId: 'e1',
                choices: [{ id: 'c1', label: 'Go', targetNodeId: 'e1' }],
              },
              { id: 'e1', title: 'End', role: 'ending', ending: { id: 'end-1', title: 'Done', kind: 'good' } },
            ],
          },
        },
      }),
    });
    assert.equal(createSecondRes.status, 201);
    const createdSecond = (await createSecondRes.json()) as {
      story: { nodes: Array<{ choiceTrigger?: Record<string, unknown> }> };
    };
    assert.deepEqual(createdSecond.story.nodes[0].choiceTrigger, {
      mode: 'at_end',
      countdownMs: 5000,
      timeoutTargetNodeId: 'e1',
    });

    const getDefaultRes = await app.request('/projects/p-int/interactive?workspaceId=ws-1&memberId=m-1', {
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token },
    });
    assert.equal(getDefaultRes.status, 200);
    assert.equal(((await getDefaultRes.json()) as { id: string }).id, 'story-z-newer');

    const postGetRes = await app.request('/projects/p-int/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', memberId: 'm-1', subAction: 'get', params: {} }),
    });
    assert.equal(postGetRes.status, 200);
    assert.equal(((await postGetRes.json()) as { id: string }).id, 'story-z-newer');

    const postListRes = await app.request('/projects/p-int/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws-1', memberId: 'm-1', subAction: 'list', params: {} }),
    });
    assert.equal(postListRes.status, 200);
    const listedStories = ((await postListRes.json()) as { stories: Array<{ id: string }> }).stories;
    assert.deepEqual(listedStories.map(s => s.id), ['story-z-newer', 'story-a-older']);

    // 4. OPEND-8872 + OPEND-8874 edge cases:
    //    - partial nested `choiceTrigger` patch preserves untouched `triggerAtMs`/`timeoutChoiceId`
    //    - round-tripping `[inline-media-omitted]` on `coverUrl` & `cast[].referenceUrl` restores persisted media cleanly
    stories.get('story-a-older')!.draft.cast = [
      { id: 'cast-1', name: 'Lin Ye', referenceUrl: firstNodeSvgUrl },
    ];
    const nestedPatchRes = await app.request('/projects/p-int/interactive', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-1',
        memberId: 'm-1',
        subAction: 'update',
        params: {
          storyId: 'story-a-older',
          story: {
            coverUrl: '[inline-media-omitted]',
            cast: [{ id: 'cast-1', name: 'Lin Ye Updated', referenceUrl: '[inline-media-omitted]' }],
            nodes: [{ id: firstNodeId, choiceTrigger: { countdownMs: 9500 } }],
          },
        },
      }),
    });
    assert.equal(nestedPatchRes.status, 200);
    const persistedAfterNested = stories.get('story-a-older')!.draft as {
      coverUrl?: string;
      cast?: Array<{ id: string; name: string; referenceUrl?: string }>;
      nodes: Array<{ choiceTrigger?: Record<string, unknown> }>;
    };
    assert.ok(persistedAfterNested.coverUrl?.startsWith('data:image/svg+xml'));
    assert.equal(persistedAfterNested.cast?.[0]?.name, 'Lin Ye Updated');
    assert.equal(persistedAfterNested.cast?.[0]?.referenceUrl, firstNodeSvgUrl);
    assert.deepEqual(persistedAfterNested.nodes[0].choiceTrigger, {
      mode: 'at_time',
      triggerAtMs: 2500,
      countdownMs: 9500,
      timeoutChoiceId: 'c-timeout',
      timeoutTargetNodeId: persistedNodesBefore[1].id,
      pauseOnPrompt: true,
    });

    async function call(subAction: string, params: Record<string, unknown> = {}) {
      const response = await app.request('/projects/p-int/interactive', {
        method: 'POST', headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
        body: JSON.stringify({ workspaceId: 'ws-1', memberId: 'm-1', subAction, params: { storyId: 'cast-test', ...params } }),
      });
      const result = await response.json();
      assert.ok(response.ok, JSON.stringify(result));
      return result;
    }
    await call('create', {
      storyId: 'padded-ids', startNodeId: ' a ', cast: [{ id: ' hero ', name: 'Ada' }],
      nodes: [
        { id: ' a ', characterIds: [' hero '], choices: [{ id: ' c1 ', label: 'Go', targetNodeId: ' b ' }],
          choiceTrigger: { mode: 'at_end', countdownMs: 1000, timeoutChoiceId: ' c1 ', timeoutTargetNodeId: ' b ' } },
        { id: ' b ', role: 'ending' },
      ],
    });
    const saved = await call('get', { storyId: 'padded-ids' });
    const opening = saved.nodes[0];
    assert.equal(saved.startNodeId, 'a');
    assert.equal(opening.id, 'a');
    assert.equal(saved.cast[0].id, 'hero');
    assert.deepEqual(opening.characterIds, ['hero']);
    assert.equal(opening.choices[0].id, 'c1');
    assert.equal(opening.choices[0].targetNodeId, 'b');
    assert.equal(opening.choiceTrigger.timeoutChoiceId, 'c1');
    assert.equal(opening.choiceTrigger.timeoutTargetNodeId, 'b');
    const playable = storySchema.parse(saved);
    const started = createPlaySession(playable, { autoStart: true });
    const ready = stepPlaySession(playable, started, { type: 'clip_end' }).state;
    assert.equal(stepPlaySession(playable, ready, { type: 'timeout' }).state.currentNodeId, 'b');

    // A partial edit must not carry an old, unnormalized destination into the next revision.
    const legacy = stories.get('padded-ids')!;
    const legacyNodes = storySchema.parse(legacy.draft).nodes;
    legacyNodes[0].choices[0].targetNodeId = ' b ';
    legacy.draft.nodes = legacyNodes;
    await call('update', { storyId: 'padded-ids', title: 'New title' });
    assert.equal((await call('get', { storyId: 'padded-ids' })).nodes[0].choices[0].targetNodeId, 'b');

    const created = await call('create', {
      aspectRatio: '9:16', default_branch_mode: 'character_walk', style: 'anime_2d', generateAudio: false,
      characters: [{ name: 'Ada', bio: 'Pilot', portrait: 'https://example.test/portrait' },
        { id: 'char-1', name: 'Ben', assetPath: 'https://example.test/img', imageUrl: 'data:image/svg+xml,invalid' }],
      nodes: [{ id: 'a', characters: ['ada', { name: 'Ada' }, { id: 'char-1' }],
        countdownMs: 3000, countdownSec: 7, timeoutChoice: 'go', choices: [{ id: 'go', label: 'Go', target: 'b' }] },
        { id: 'b', role: 'ending' }],
    });
    assert.deepEqual(created.story.cast, [{ id: 'char-2', name: 'Ada', description: 'Pilot' }, { id: 'char-1', name: 'Ben' }]);
    assert.ok(created.warnings.length >= 2);
    assert.deepEqual(created.story.nodes[0].characterIds, ['char-2', 'char-1']);
    assert.equal(created.story.nodes[0].choiceTrigger.countdownMs, 3000);
    await call('update', { characterList: [{ name: 'Ben' }, { name: ' ADA ', reference_url: 'data:image/png;base64,' + 'A'.repeat(600) }] });
    await call('update', { visualStyle: 'ink and wash', defaultDurationSec: 8 });
    await call('update', { story: { production: { defaultDurationSec: 61, imageModel: 'custom' } },
      nodes: [{ id: 'a', choice_trigger: { countdown_sec: 5 } }] });
    const full = await call('get');
    assert.deepEqual(full.cast.map((member: { id: string }) => member.id), ['char-1', 'char-2']);
    assert.equal(full.cast[1].referenceUrl, '[inline-media-omitted]');
    assert.equal(full.defaultBranchMode, 'character_walk');
    assert.equal(full.aspectRatio, '9:16');
    assert.deepEqual(full.variables, []);
    assert.deepEqual(full.production, { stylePreset: 'anime_2d', stylePrompt: 'ink and wash',
      generateAudio: false, defaultDurationSec: 8, imageModel: 'custom' });
    assert.deepEqual(full.nodes[0].choiceTrigger, { mode: 'at_end', countdownMs: 5000, timeoutChoiceId: 'go' });
    const brief = (await call('list')).stories.find((story: { id: string }) => story.id === 'cast-test');
    for (const key of ['cast', 'production', 'variables', 'aspectRatio', 'defaultBranchMode']) assert.ok(!(key in brief));
    const patch = async (node: Record<string, unknown>) => (await call('update', { nodeId: 'a', node })).story.nodes[0];
    assert.equal((await patch({ countdownMs: -2 })).choiceTrigger.countdownMs, 5000);
    assert.equal((await patch({ countdownSeconds: 0 })).choiceTrigger.countdownMs, undefined);
    assert.equal((await patch({ choiceTrigger: { countdownSec: 4 } })).choiceTrigger.countdownMs, 4000);
    assert.equal((await patch({ choiceTrigger: { countdownMs: null } })).choiceTrigger.countdownMs, undefined);
    assert.deepEqual((await patch({ cast_ids: null })).characterIds, []);
    assert.equal((await patch({ choiceTrigger: null })).choiceTrigger, undefined);
    assert.equal((await call('update', { production: { imageModel: null } })).story.production.imageModel, undefined);
    assert.equal((await call('update', { production: null })).story.production, undefined);
  });

  it('OPEND-8875: POST /canvases instantiating built-in workflow templates adapts models & TTS voices against live catalog', async () => {
    const token = 'test-internal-token-tpl-live';
    let persistedGraph: { nodes: Array<{ id: string; type: string; data: Record<string, unknown> }> } | undefined;
    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.includes('pg_advisory_xact_lock')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('FROM tv_internal_canvas_requests')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('INSERT INTO tv_projects')) {
          return { rows: [{ id: 'p-tpl-live', title: 'Neon Rain' }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_canvases')) {
          persistedGraph = JSON.parse(String(params[3]));
          return { rows: [{ id: 'c-tpl-live', revision: '1' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() {},
    };
    const mockPool = {
      query: mockClient.query,
      async connect() {
        return mockClient;
      },
    } as unknown as Pool;
    const app = internalSuperAgentRoutes(mockPool, token, {
      fetchTemplates: async () => new Response('offline', { status: 503 }),
      listCloudModels: async () => [
        {
          id: 'opendesign:nano-banana-3',
          name: 'Nano Banana 3',
          displayName: 'Nano Banana 3',
          providerId: 'opendesign-account',
          providerKind: 'opendesign-account',
          modality: 'image',
          categories: ['Image'],
          description: '',
          supportedModes: ['text-to-image', 'image-to-image'],
          source: 'live',
        },
        {
          id: 'opendesign:doubao-seedance-2-0-260128',
          name: 'Seedance 2.0',
          displayName: 'Seedance 2.0',
          providerId: 'opendesign-account',
          providerKind: 'opendesign-account',
          modality: 'video',
          categories: ['Video'],
          description: '',
          supportedModes: ['image-to-video'],
          source: 'live',
        },
        {
          id: 'opendesign:byteplus-tts-2',
          name: 'BytePlus TTS 2',
          displayName: 'BytePlus TTS 2',
          providerId: 'opendesign-account',
          providerKind: 'opendesign-account',
          modality: 'audio',
          audioSubKind: 'tts',
          voices: ['zh_female_vv_uranus_bigtts', 'zh_male_nextgen_uranus_bigtts'],
          defaultVoice: 'zh_female_vv_uranus_bigtts',
          categories: ['Audio'],
          description: '',
          supportedModes: ['text-to-speech'],
          source: 'live',
        },
      ],
    });

    const res = await app.request('/canvases', {
      method: 'POST',
      headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req-tpl-live-1',
        workspaceId: 'ws-1',
        memberId: 'm-1',
        name: '霓虹雨夜测试',
        templateId: 'tpl-short-drama-9x16',
      }),
    });
    assert.equal(res.status, 201);
    assert.ok(persistedGraph);
    const clip = persistedGraph!.nodes.find(n => n.id === 'n-clip-1');
    const tts = persistedGraph!.nodes.find(n => n.id === 'n-tts-1');
    assert.equal(clip?.data.model, 'opendesign:doubao-seedance-2-0-260128');
    assert.equal(tts?.data.model, 'opendesign:byteplus-tts-2');
    assert.equal(
      tts?.data.voiceId,
      'zh_male_nextgen_uranus_bigtts',
      'SuperAgent template creation must reconcile TTS voice dynamically against live catalog male voices',
    );
  });
});

for (const scenario of ['worker started', 'enqueue failed', 'worker won the race']) {
  it('editor stitch publishes committed job and run state when ' + scenario, async () => {
    const token = 't'.repeat(32);
    let jobStatus = 'queued', runStatus = 'running', inTransaction = false;
    let jobId = '', runId = '';
    const events: string[] = [];
    const runCreatedAt = new Date('2026-01-01T00:00:00Z');
    const client = {
      async query(sql: string, args: string[] = []) {
        if (sql === 'BEGIN') inTransaction = true;
        if (sql === 'COMMIT' || sql === 'ROLLBACK') inTransaction = false;
        if (sql.includes('FROM tv_projects')) return { rows: [{ owner_member_id: 'm', visibility: 'team' }], rowCount: 1 };
        if (sql.includes('FROM tv_canvases')) return { rows: [{ canvas_id: 'c', revision: '1', graph: {
          nodes: [{ id: 'editor', type: 'editor', data: { editorTimeline: { clips: [{ assetId: 'clip' }] } } }],
        } }] };
        if (sql.includes('FROM tv_project_assets')) return { rows: [{ asset_id: 'clip' }] };
        if (sql.includes('INSERT INTO tv_jobs')) [, jobId, runId] = args;
        if (sql.includes('UPDATE tv_jobs')) {
          if (jobStatus !== 'queued') return { rowCount: 0, rows: [] };
          jobStatus = 'failed';
          return { rowCount: 1, rows: [{ run_id: runId }] };
        }
        if (sql.includes('UPDATE tv_dag_runs')) {
          assert.ok(inTransaction);
          assert.deepEqual(args.slice(0, 2), ['ws', runId]);
          runStatus = 'failed';
        }
        if (sql.includes('FROM tv_jobs j JOIN tv_dag_runs')) {
          assert.equal(inTransaction, false);
          return { rows: [{ id: jobId, nodeId: 'editor', canvasId: 'c', projectId: 'p', runId,
            runCreatedAt, status: jobStatus, errorMessage: 'private media diagnostic' }] };
        }
        return { rows: [] };
      },
      release() {},
    };
    const pool = { ...client, connect: async () => client } as unknown as Pool;
    const bus = {
      async enqueueMedia() {
        if (scenario !== 'enqueue failed') jobStatus = 'running';
        if (scenario !== 'worker started') throw Error('queue unavailable');
      },
      client: { async publish(_channel: string, body: string) { events.push(body); } },
    } as unknown as Transport;
    const app = internalSuperAgentRoutes(pool, token, { bus });
    app.onError((_error, c) => c.json({ error: 'unavailable' }, 500));
    const res = await app.request('/projects/p/canvas/stitch', {
      method: 'POST', headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ workspaceId: 'ws', memberId: 'm', canvasId: 'c' }),
    });
    assert.equal(res.status, scenario === 'worker started' ? 202 : 503, await res.text());
    assert.equal(runStatus, scenario === 'enqueue failed' ? 'failed' : 'running');
    assert.equal(events.length, 1);
    const { job } = JSON.parse(events[0]).payload;
    assert.equal(job.status, scenario === 'enqueue failed' ? 'failed' : 'running');
    assert.equal(job.runCreatedAt, runCreatedAt.toISOString());
    assert.equal(job.errorMessage, null);
  });
}

it('returns the same safe rejected settings from chat job status and list', async () => {
  const token = 'test-internal-service-token-1234567890';
  const message = 'Audio unavailable. Available options include On / Off. Adjust the settings and request a new quote.';
  const row = { job_id: 'job', run_id: 'run', node_id: 'shot-1', project_id: 'p', canvas_id: 'c',
    status: 'failed', error_code: 'QUOTE_SPEC_UNAVAILABLE', error_message: message };
  const app = internalSuperAgentRoutes({ query: async (sql: string) => {
    assert.match(sql, /j\.error_code, j\.error_message/);
    return { rows: [row] };
  } } as unknown as Pool, token);
  const read = async (url: string) => {
    const response = await app.request(url, { headers: {
      [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'x-od-workspace-id': 'workspace', 'x-od-member-id': 'member',
    } });
    assert.equal(response.status, 200);
    return response.json();
  };
  const detail = await read('/jobs/job');
  assert.deepEqual((await read('/jobs')).jobs, [detail]);
  assert.equal(detail.errorCode, row.error_code);
  assert.equal(detail.errorMessage, message);
  row.error_message = 'private provider diagnostic';
  assert.doesNotMatch((await read('/jobs/job')).errorMessage, /private/);
  row.error_code = 'unrelated';
  assert.equal((await read('/jobs/job')).errorMessage, undefined);
});

describe('confirmed conversation production', () => {
  function fixture(scope?: string, revokeDuringEstimate = false) {
    const graph = {
      nodes: [
        { id: 'ref', type: 'image', data: { outputAssets: [{ id: 'portrait.png' }] } },
        { id: 'shot', type: 'video', data: { model: 'opendesign:clip', prompt: 'Rain', generateAudio: false, outputAssets: [{ id: 'rain.mp4' }] } },
        { id: 'voice', type: 'audio', data: { model: 'google/gemini-2.5-flash-tts', dialogueText: 'Hello', mode: 'tts', outputAssets: [{ id: 'hello.wav' }] } },
        { id: 'edit', type: 'editor', data: { subtitles: [{ startSec: 0, endSec: 1, text: 'Hello' }] } },
      ],
      edges: [
        { source: 'ref', target: 'shot' },
        { source: 'shot', target: 'edit' },
        { source: 'voice', target: 'edit' },
      ],
    };
    const request = {
      workspaceId: 'ws', memberId: 'member', projectId: 'project', canvasId: 'canvas',
      expectedRevision: '1', batchId: 'batch', quoteId: 'a'.repeat(64), requestId: 'request',
    };
    const jobs: Array<{
      job_id: string;
      node_id: string;
      has_order: boolean;
      status: string;
      pending_hash?: string;
      modality?: string;
      prior_attempt?: boolean;
    }> = [];
    const faults = { failSave: false, activeOrder: false, voice: 'narrator' };
    const orders: Array<{ node: string; modality: unknown; hash: unknown }> = [];
    const plans: Plan[] = [];
    const tickets: string[] = [];
    const stitches: unknown[] = [];
    const estimates: unknown[] = [];
    const reserved: string[] = [];
    const calls: string[] = [];
    let confirmed = true;
    const result = (rows: unknown[]) => ({ rows, rowCount: rows.length });
    const client = {
      async query(sql: string, p: unknown[] = []) {
        const graphText = JSON.stringify(graph);
        const fp = pilotQuoteFingerprint('project', { ...request, nodeId: scope }, graphText);
        if (sql.includes('FROM tv_projects')) return result([{ owner_member_id: 'member', visibility: 'team' }]);
        if (sql.includes('FROM tv_canvases')) return result([{ graph, graph_text: graphText, revision: '1' }]);
        if (sql.includes('FROM tv_quote_confirmations')) return result(confirmed ? [{
          quote_id: request.quoteId, node_id: scope, input_fingerprint: fp, execution_id: fp,
          baseline_cost: '100', reserved_cost: '0', session_sha256: 'b'.repeat(64),
        }] : []);
        if (sql.includes('FROM tv_auth_sessions')) return result([{ session_sha256: 'b'.repeat(64), auth_user_id: 'auth', app_user_id: 'app' }]);
        if (sql.includes('SELECT j.job_id AS id')) return result(jobs.map(j => ({ id: j.job_id, nodeId: j.node_id, status: j.status })));
        if (sql.includes('SELECT j.job_id')) {
          return result(jobs.map(j => ({
            ...j,
            pending_hash: j.status === 'queued' || j.status === 'failed' ? j.pending_hash : null,
          })));
        }
        if (sql.includes('UPDATE tv_quote_confirmations')) reserved.push(String(p[4]));
        if (sql.includes('INSERT INTO tv_jobs')) jobs.push({ job_id: String(p[1]), node_id: String(p[3]), has_order: false, status: 'queued' });
        if (sql.includes("UPDATE tv_jobs SET status = 'queued'") && sql.includes('GENERATION_PLAN_MISSING')) {
          jobs.find(job => job.job_id === p[1])!.status = 'queued';
        }
        if (sql.includes('INSERT INTO tv_video_orders')) {
          if (faults.activeOrder && p[12] !== 'user_confirmed_regenerate') return result([]);
          const job = jobs.find(j => j.job_id === p[1])!;
          job.has_order = true;
          job.pending_hash = String(p[7]);
          job.modality = String(p[10]);
          orders.push({ node: job.node_id, modality: p[10], hash: p[7] });
        }
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) {
          const order = orders.find(o => o.node === 'edit')!;
          return result([{ ...request, job_id: p[1], node_id: order.node, request_body_sha256: order.hash,
            project_id: 'project', canvas_id: 'canvas', role: 'editor', status: 'queued' }]);
        }
        if (sql.includes('GROUP BY node_id')) {
          return result(jobs.filter(j => (p[2] as string[]).includes(j.node_id) && j.status === 'succeeded'));
        }
        return result([{}]);
      },
      release() {},
    };
    const pool = { ...client, connect: async () => client } as unknown as Pool;
    const bus = {
      save: async (_ws: string, _id: string, plan: Plan) => {
        if (faults.failSave) throw new Error('Simulated Redis outage');
        plans.push(plan);
      },
      load: async () => plans.at(-1),
      enqueue: async (_ws: string, id: string) => { tickets.push(id); },
      enqueueMedia: async (job: unknown) => { stitches.push(job); },
      reserve: async () => true, release: async () => 1, client: { publish: async () => 1 },
    } as unknown as Transport;
    const token = 'local-test-service-only';
    const app = internalSuperAgentRoutes(pool, token, {
      bus,
      listCloudModels: async () => {
        calls.push('catalog');
        return [{ id: 'elevenlabs-v3', modality: 'audio', voices: [faults.voice] }] as import('../pilot/media.ts').CloudCatalogModelEntry[];
      },
      estimateNodeCredits: async node => {
        if (revokeDuringEstimate) confirmed = false;
        estimates.push(node.data.batchCount);
        return BigInt(Number(node.data.batchCount ?? 1) * 10);
      },
    });
    const produce = (extra = {}) => app.request('/projects/project/produce', {
      method: 'POST', headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ ...request, ...extra }),
    });
    const runEditor = () => dispatchVideoOrder(pool, {
      membership: async () => ({ ...request, appUserId: 'app', role: 'editor', writable: true }),
      submit: async () => { calls.push('submit'); return Response.json({ id: 'unexpected', status: 'running' }); },
    } as unknown as Amr, { bus, publish: async () => {} } as unknown as Parameters<typeof dispatchVideoOrder>[2],
    { workspaceId: 'ws', jobId: jobs.find(j => j.node_id === 'edit')!.job_id });
    return { graph, jobs, orders, plans, tickets, stitches, estimates, reserved, calls, produce, runEditor, faults,
      revoke: () => { confirmed = false; } };
  }

  for (const repair of [false, true]) {
    it(`${repair ? 'repairs' : 'creates'} a local stitch with its full dependencies and never submits it to AMR`, async () => {
      const f = fixture();
      if (repair) {
        for (const id of ['shot', 'voice', 'edit']) {
          f.jobs.push({ node_id: id, job_id: id, has_order: id !== 'edit', status: 'running' });
        }
        f.jobs[2]!.status = 'queued';
      }
      assert.equal((await f.produce()).status, 202);
      const steps = f.plans[0]!.steps;
      const edit = steps.find(s => s.nodeId === 'edit')!;
      assert.equal(f.tickets.includes(f.jobs.find(j => j.node_id === 'edit')!.job_id), false);
      assert.deepEqual(new Set(edit.parents), new Set(['shot', 'voice']));
      assert.equal(edit.modality, 'editor');
      assert.deepEqual(edit.editorInputs, { videoNodeIds: ['shot'], audioNodeIds: ['voice'], subtitles: [{ start: 0, end: 1000, text: 'Hello' }] });
      const shot = steps.find(s => s.nodeId === 'shot')!;
      assert.equal(shot.mediaInputs?.[0]?.sourceNodeId, 'ref');
      assert.equal(JSON.parse(shot.body).generate_audio, false);
      const voice = steps.find(s => s.nodeId === 'voice')!;
      assert.deepEqual(JSON.parse(voice.body), { model: 'elevenlabs-v3', voice: 'narrator', parameters: { text: 'Hello' } });
      for (const order of f.orders) {
        const step = steps.find(s => s.nodeId === order.node)!;
        assert.equal(order.modality, step.modality);
        assert.equal(order.hash, createHash('sha256').update(step.body).digest('hex'));
      }
      await f.runEditor();
      assert.deepEqual(f.stitches, []);
      for (const job of f.jobs) if (job.node_id !== 'edit') job.status = 'succeeded';
      await f.runEditor();
      assert.equal(f.stitches.length, 1);
      assert.ok(!f.calls.includes('submit'));
      assert.equal((await f.produce()).status, 202);
      assert.equal(f.orders.length, repair ? 1 : 3);
      assert.equal(f.plans.length, 1);
    });
  }

  for (const swept of [false, true]) {
    it(`restores the original retake after a failed plan save ${swept ? 'after' : 'before'} reconciliation`, async () => {
      const f = fixture();
      const request = { stage: 'retake', targetNodeId: 'shot' };
      f.faults.failSave = true;
      assert.equal((await f.produce(request)).status, 503);
      assert.equal(f.orders.length, 1);
      assert.deepEqual(f.tickets, []);
      const job = f.jobs[0]!;
      if (swept) job.status = 'failed';
      f.faults.failSave = false;
      assert.equal((await f.produce(request)).status, 202);
      assert.equal((await f.produce(request)).status, 202);
      assert.deepEqual(f.tickets, [job.job_id]);
      assert.deepEqual(f.reserved, ['10']);
      assert.deepEqual(f.estimates, [1]);
      assert.equal(f.orders.length, 1);
      assert.equal(f.plans.length, 1);
      assert.equal(createHash('sha256').update(f.plans[0]!.steps[0]!.body).digest('hex'), job.pending_hash);
    });
  }

  it('accepts a queued retry with its original plan but never revives a reconciled attempt', async () => {
    const f = fixture('shot');
    f.graph.edges.length = 0;
    assert.equal((await f.produce()).status, 202);
    const job = f.jobs[0]!;
    job.prior_attempt = true;
    assert.equal((await f.produce()).status, 202);
    job.status = 'failed';
    assert.equal((await f.produce()).status, 409);
    assert.equal(job.status, 'failed');
    assert.equal(f.orders.length, 1);
    assert.equal(f.plans.length, 1);
    assert.deepEqual(f.tickets, [job.job_id]);
  });

  it('never reconstructs a changed order, a previous attempt, or an already submitted job', async () => {
    for (const state of ['changed', 'attempted', 'running']) {
      const f = fixture('shot');
      f.graph.edges.length = 0;
      assert.equal((await f.produce()).status, 202);
      const job = f.jobs[0]!;
      f.plans.length = 0;
      f.tickets.length = 0;
      if (state === 'changed') job.pending_hash = '0'.repeat(64);
      if (state === 'attempted') job.prior_attempt = true;
      if (state === 'running') {
        job.status = 'running';
        delete job.pending_hash;
      }
      assert.equal((await f.produce()).status, state === 'running' ? 202 : 409);
      assert.equal(f.orders.length, 1);
      assert.deepEqual([f.plans, f.tickets], [[], []]);
    }
  });

  it('gives a new confirmation its own order despite a prior active run and deduplicates replays', async () => {
    const f = fixture('shot');
    f.graph.edges.length = 0;
    f.faults.activeOrder = true;
    assert.equal((await f.produce()).status, 202);
    assert.equal((await f.produce()).status, 202);
    assert.equal(f.orders.length, 1);
    assert.equal(f.tickets.length, 1);
  });

  it('accepts an editor-only confirmation with an explicit node ID and skips the catalog', async () => {
    const f = fixture('edit');
    assert.equal((await f.produce({ nodeId: 'edit' })).status, 202);
    assert.deepEqual(f.orders.map(o => o.modality), ['editor']);
    await f.runEditor();
    assert.equal(f.stitches.length, 1);
    assert.deepEqual(f.calls, []);
  });

  it('retains an explicitly staged editor even if it is not automatically ready', async () => {
    const f = fixture('shot');
    Object.assign(f.graph.nodes[2]!.data, { stale: true });
    for (const id of ['shot', 'edit']) {
      f.jobs.push({ job_id: id, node_id: id, has_order: false, status: 'queued' });
    }
    assert.equal((await f.produce({ nodeIds: ['shot', 'edit'] })).status, 202);
    assert.deepEqual(f.orders.map(o => o.modality), ['video', 'editor']);
    assert.deepEqual(f.tickets, ['shot']);
    assert.deepEqual(f.plans[0]!.steps.find(step => step.nodeId === 'edit')!.parents, ['shot']);
  });

  it('keeps the pending voice request unchanged when repairing another order after a catalog change', async () => {
    const f = fixture();
    assert.equal((await f.produce()).status, 202);
    const voice = f.plans[0]!.steps.find(s => s.nodeId === 'voice')!;
    const missing = f.jobs.find(job => job.node_id === 'shot')!;
    missing.has_order = false;
    delete missing.pending_hash;
    f.faults.voice = 'different';
    assert.equal((await f.produce()).status, 202);
    assert.equal(f.plans[1]!.steps.find(s => s.nodeId === 'voice')!.body, voice.body);
    assert.equal(f.orders.at(-1)!.node, 'shot');
  });

  it('reserves and dispatches only one output on a multi-output retake', async () => {
    const f = fixture();
    Object.assign(f.graph.nodes[1]!.data, { batchCount: 4 });
    assert.equal((await f.produce({ stage: 'retake', targetNodeId: 'shot' })).status, 202);
    assert.equal((await f.produce({ stage: 'retake', targetNodeId: 'shot' })).status, 202);
    assert.deepEqual(f.estimates, [1]);
    assert.deepEqual(f.reserved, ['10']);
    assert.equal(f.orders.length, 1);
    assert.equal(f.orders[0]!.modality, 'video');
    assert.equal(f.plans[0]!.steps.length, 1);
    const step = f.plans[0]!.steps[0]!;
    assert.equal(step.batchCount ?? 1, 1);
    assert.equal(step.mediaInputs?.[0]?.sourceNodeId, 'ref');
    assert.equal(JSON.parse(step.body).generate_audio, false);
  });

  it('uses the planned speech model, voice and dialogue for a single retake order', async () => {
    const f = fixture();
    const request = { stage: 'retake', targetNodeId: 'voice' };
    assert.equal((await f.produce(request)).status, 202);
    f.faults.voice = 'different';
    assert.equal((await f.produce(request)).status, 202);
    assert.equal(f.plans.length, 1);
    assert.equal(f.plans[0]!.steps.length, 1);
    const step = f.plans[0]!.steps[0]!;
    assert.equal(step.nodeId, 'voice');
    assert.equal(step.modality, 'audio');
    assert.deepEqual(JSON.parse(step.body), {
      model: 'elevenlabs-v3', voice: 'narrator', parameters: { text: 'Hello' },
    });
    assert.deepEqual(f.orders, [{
      node: step.nodeId, modality: step.modality, hash: createHash('sha256').update(step.body).digest('hex'),
    }]);
    assert.deepEqual(f.tickets, [f.jobs[0]!.job_id]);
    assert.deepEqual(f.reserved, ['10']);
  });

  it('keeps image output settings and static references on a single-node repair', async () => {
    const f = fixture('ref');
    f.graph.edges.length = 0;
    Object.assign(f.graph.nodes[0]!.data, {
      model: 'opendesign:picture', prompt: 'Fog', aspectRatio: '9:16',
      inputAssets: [{ kind: 'image', id: 'source.png' }],
    });
    f.jobs.push({ job_id: 'frame', node_id: 'ref', has_order: false, status: 'queued' });
    assert.equal((await f.produce({ nodeId: 'ref' })).status, 202);
    assert.deepEqual(f.tickets, ['frame']);
    assert.deepEqual(f.orders.map(order => order.modality), ['image']);
    const step = f.plans[0]!.steps[0]!;
    assert.deepEqual(step.staticAssets, [{ assetId: 'source', role: 'reference' }]);
    assert.equal(JSON.parse(step.body).model, 'picture');
    assert.equal(JSON.parse(step.body).output.aspect_ratio, '9:16');
  });

  it('rechecks confirmation after pricing and before reserving a retake', async () => {
    const f = fixture('shot', true);
    const result = await f.produce({ stage: 'retake', targetNodeId: 'shot' });
    assert.equal(result.status, 409);
    assert.deepEqual(f.estimates, [1]);
    assert.deepEqual([f.jobs, f.orders, f.tickets, f.plans, f.reserved], [[], [], [], [], []]);
  });

  it('repairs only the missing output of a confirmed pair and keeps the shared parent step', async () => {
    const f = fixture();
    Object.assign(f.graph.nodes[1]!.data, { batchCount: 2 });
    for (const id of ['shot', 'shot', 'voice', 'edit']) {
      const missing = f.jobs.length === 1;
      f.jobs.push({ node_id: id, job_id: String(f.jobs.length), has_order: !missing, status: missing ? 'queued' : 'running' });
    }
    assert.equal((await f.produce()).status, 202);
    assert.deepEqual(f.orders.map(order => order.modality), ['video']);
    assert.deepEqual(f.tickets, ['1']);
    assert.equal(f.plans[0]!.steps.find(step => step.nodeId === 'shot')?.batchCount, 2);
    assert.ok(f.plans[0]!.steps.find(step => step.nodeId === 'edit')?.parents.includes('shot'));
  });

  it('rejects unconfirmed, out-of-scope and surplus work before staging or dispatch', async () => {
    for (const kind of ['missing', 'retake', 'foreign', 'surplus', 'missing-parent', 'invalid-graph']) {
      const f = fixture('shot');
      if (kind === 'missing') f.revoke();
      if (kind === 'invalid-graph') f.graph.edges.push({ source: 'shot', target: 'shot' });
      if (['foreign', 'surplus', 'missing-parent'].includes(kind)) {
        if (kind !== 'missing-parent') f.jobs.push({ node_id: 'shot', job_id: 'first', has_order: false, status: 'queued' });
        f.jobs.push({ node_id: kind === 'foreign' ? 'voice' : kind === 'surplus' ? 'shot' : 'edit', job_id: 'second', has_order: false, status: 'queued' });
      }
      const response = await f.produce(kind === 'retake' ? { stage: 'retake', targetNodeId: 'voice' } : {});
      assert.ok([400, 409].includes(response.status), kind);
      assert.deepEqual([f.orders, f.tickets, f.plans, f.stitches, f.estimates, f.reserved], [[], [], [], [], [], []], kind);
      assert.ok(!f.calls.includes('submit'), kind);
      if (kind !== 'invalid-graph') assert.deepEqual(f.calls, [], kind);
    }
  });
});

const testDatabaseUrl = process.env.OPENTV_TEST_DATABASE_URL;
async function postgresProduction(t: TestContext, options: {
  graph?: TvCanvasGraphDocument;
  scope?: string;
  catalog?: import('../pilot/media.ts').CloudCatalogModelEntry[];
  beforeCatalog?: () => Promise<void>;
  beforeSave?: () => Promise<void>;
} = {}) {
  const schema = 'produce_' + randomUUID().replaceAll('-', '');
  const admin = new Client({ connectionString: testDatabaseUrl });
  await admin.connect();
  const pool = new Pool({ connectionString: testDatabaseUrl, options: `-c search_path=${schema}` });
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  });
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.query(`SET search_path TO ${schema}`);
  await migrate(admin);
  const request = {
    workspaceId: 'ws', memberId: 'member', projectId: 'project', canvasId: 'canvas',
    expectedRevision: '1', batchId: 'batch', quoteId: 'a'.repeat(64), requestId: 'request',
  };
  const graph = options.graph ?? {
    nodes: [{ id: 'shot', type: 'video', data: { model: 'opendesign:clip', prompt: 'Rain', durationSec: 5 } }],
    edges: [],
  };
  await pool.query(`INSERT INTO tv_projects (workspace_id, project_id, owner_member_id, title)
    VALUES ('ws', 'project', 'member', 'Test')`);
  const { rows: [canvas] } = await pool.query(`INSERT INTO tv_canvases (workspace_id, project_id, canvas_id, graph)
    VALUES ('ws', 'project', 'canvas', $1) RETURNING graph::text AS text`, [graph]);
  const runId = pilotQuoteFingerprint(request.projectId, { ...request, nodeId: options.scope }, canvas.text);
  const session = 'b'.repeat(64);
  await pool.query(`INSERT INTO tv_auth_sessions (session_sha256, auth_user_id, app_user_id, workspace_id, expires_at)
    VALUES ($1, 'auth', 'app', 'ws', now() + interval '1 hour')`, [session]);
  await pool.query(`INSERT INTO tv_quote_confirmations (workspace_id, project_id, quote_id, member_id,
    baseline_cost, expires_at, batch_id, input_fingerprint, execution_id, auth_user_id, session_sha256, node_id)
    VALUES ('ws', 'project', $1, 'member', 100, now() + interval '1 hour', 'batch', $2, $2, 'auth', $3, $4)`,
    [request.quoteId, runId, session, options.scope]);
  const tickets: string[] = [];
  const state: { plan?: Plan } = {};
  const bus = {
    save: async (_ws: string, _run: string, value: Plan) => { await options.beforeSave?.(); state.plan = value; },
    load: async () => state.plan,
    enqueue: async (_ws: string, id: string) => { tickets.push(id); },
    reserve: async () => true, release: async () => 1, client: { publish: async () => 1 },
  } as unknown as Transport;
  const token = randomUUID();
  const app = internalSuperAgentRoutes(pool, token, {
    bus, listCloudModels: async () => { await options.beforeCatalog?.(); return options.catalog ?? []; },
    estimateNodeCredits: async () => 10n,
  });
  const produce = (extra = {}) => app.request('/projects/project/produce', {
    method: 'POST', headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token, 'content-type': 'application/json' },
    body: JSON.stringify({ ...request, ...extra }),
  });
  const submit = t.mock.fn(async () => Response.json({ task_id: 'paid-task', status: 'running' }));
  const dispatch = (jobId: string) => dispatchVideoOrder(pool, {
    membership: async () => ({ ...request, appUserId: 'app', role: 'editor', writable: true }), submit,
  } as unknown as Amr, { bus } as Parameters<typeof dispatchVideoOrder>[2], { workspaceId: 'ws', jobId });
  const ledger = async () => (await pool.query(`
    SELECT job_id, order_seq, idempotency_key, request_body_sha256, reserved_cost
    FROM tv_video_orders CROSS JOIN tv_quote_confirmations
    WHERE modality IS DISTINCT FROM 'editor' ORDER BY job_id, order_seq`)).rows;
  const retake = () => produce({ stage: 'retake', targetNodeId: 'shot' });
  return { pool, request, bus, tickets, state, produce, retake, dispatch, submit, ledger };
}

it('replays queued PostgreSQL orders with task_id or uncertain_since only while the original plan exists',
  { skip: !testDatabaseUrl }, async t => {
    const { pool, request, bus, tickets, state, produce } = await postgresProduction(t);
    assert.equal((await produce()).status, 202);
    assert.equal(tickets.length, 1);
    const [jobId] = tickets;
    const original = state.plan;
    assert.ok(original);
    const submit = t.mock.fn(async () => Response.json({ error: { code: 'rate_limit_exceeded' } },
      { status: 429, headers: { 'Retry-After': '30' } }));
    const api = {
      membership: async () => ({ ...request, appUserId: 'app', role: 'editor', writable: true }), submit,
    } as unknown as Amr;
    await dispatchVideoOrder(pool, api, { bus } as Parameters<typeof dispatchVideoOrder>[2],
      { workspaceId: request.workspaceId, jobId });
    assert.equal(submit.mock.callCount(), 1);
    const orders = async () => (await pool.query(`SELECT job_id, status, task_id, uncertain_since, inspect_at,
      idempotency_key FROM tv_video_orders`)).rows;
    for (const marker of ['uncertain_since', 'task_id']) {
      await t.test(marker, async () => {
        // The 429 leaves only uncertain_since. Exercise a known task ID independently.
        if (marker === 'task_id') {
          await pool.query(`UPDATE tv_video_orders SET task_id = 'known', uncertain_since = NULL WHERE job_id = $1`, [jobId]);
        }
        const before = await orders();
        assert.equal(before.length, 1);
        assert.equal(before[0].status, 'queued');
        assert.ok(before[0][marker]);
        assert.equal(before[0][marker === 'task_id' ? 'uncertain_since' : 'task_id'], null);
        state.plan = original;
        const replay = await produce();
        assert.equal(replay.status, 202);
        assert.deepEqual((await replay.json() as { jobIds: string[] }).jobIds, [jobId]);
        state.plan = undefined;
        const missing = await produce();
        assert.equal(missing.status, 409);
        assert.equal((await missing.json() as { error: string }).error, 'INVALID_GENERATION_PLAN');
        assert.equal(state.plan, undefined);
        assert.deepEqual(await orders(), before);
        assert.deepEqual(tickets, [jobId]);
        assert.equal(submit.mock.callCount(), 1);
      });
    }
  });

function subsetGraph(batchCount = 1, completed = true): TvCanvasGraphDocument {
  return {
    nodes: [
      { id: 'shot', type: 'video', data: { model: 'opendesign:clip', prompt: 'Rain', batchCount } },
      { id: 'other', type: 'video', data: { model: 'opendesign:clip', prompt: 'Sun',
        ...(completed ? { outputAssets: [{ id: 'sun.mp4' }] } : { status: 'idle' }) } },
      { id: 'edit', type: 'editor', data: {} },
    ],
    edges: [{ id: 'a', source: 'shot', target: 'edit' }, { id: 'b', source: 'other', target: 'edit' }],
  };
}

it('settles ambiguous PostgreSQL video orders once and skips the dependent editor', { skip: !testDatabaseUrl }, async t => {
  for (const direct of [true, false]) {
    const f = await postgresProduction(t, { graph: subsetGraph(), scope: 'shot' });
    assert.equal((await f.produce()).status, 202);
    const [shot] = f.tickets;
    const released: string[] = [];
    const removed: string[] = [];
    f.bus.release = async (_ws, job) => released.push(job);
    f.bus.queue = { remove: async (id: string) => removed.push(id) } as unknown as Transport['queue'];
    const submit = t.mock.fn(async () => direct
      ? Response.json({ error: 'request_state_unknown', task_id: 'vwt_original' }, { status: 409 })
      : Response.json({ status: 'queued', task_id: 'vwt_original' }, { status: 202 }));
    const inspect = t.mock.fn(async () => Response.json({
      task_id: 'vwt_original', status: 'running', phase: 'needs_reconciliation',
    }));
    const api = {
      membership: async () => ({ ...f.request, appUserId: 'app', role: 'editor', writable: true }),
      submit, inspect,
    } as unknown as Amr;
    const services = { bus: f.bus } as Parameters<typeof dispatchVideoOrder>[2];
    const ticket = { workspaceId: 'ws', jobId: shot };
    const before = await f.ledger();
    await dispatchVideoOrder(f.pool, api, services, ticket);
    await f.pool.query('UPDATE tv_video_orders SET inspect_at = now()');
    assert.equal(await inspectDue(f.pool, api, services), direct ? 0 : 1);
    await dispatchVideoOrder(f.pool, api, services, ticket);
    assert.equal(await inspectDue(f.pool, api, services), 0);
    const jobs = (await f.pool.query(jobDiagnosticView + ' ORDER BY j.node_id', ['ws'])).rows.map(jobResponse);
    assert.deepEqual(jobs.map(job => [job.nodeId, job.status]), [['edit', 'skipped_upstream_failed'], ['shot', 'failed']]);
    assert.equal(jobs[1].upstreamTaskId, 'vwt_original');
    assert.equal(jobs[1].upstreamStatus, 'needs_reconciliation');
    assert.equal(jobs[1].errorCode, 'UPSTREAM_REQUEST_STATE_UNKNOWN');
    const { rows: [canvas] } = await f.pool.query('SELECT graph FROM tv_canvases');
    assert.equal(canvas.graph.nodes[0].data.errorCode, jobs[1].errorCode);
    assert.equal((await f.pool.query('SELECT status FROM tv_dag_runs')).rows[0].status, 'failed');
    assert.equal(submit.mock.callCount(), 1);
    assert.equal(inspect.mock.callCount(), direct ? 0 : 1);
    assert.deepEqual(released, [shot]);
    assert.equal(removed.length, 1);
    assert.deepEqual(f.tickets, [shot]);
    assert.deepEqual(await f.ledger(), before);
  }
});

it('commits the paid take and asset in PostgreSQL after video cancellation is refused', { skip: !testDatabaseUrl }, async t => {
  for (const outcome of ['not_found', 'not_cancellable'] as const) {
    const f = await postgresProduction(t);
    assert.equal((await f.produce()).status, 202);
    const [job] = f.tickets;
    await f.dispatch(job);
    await f.pool.query("UPDATE tv_jobs SET status = 'cancelling'");
    await f.pool.query("UPDATE tv_video_orders SET status = 'cancelling', inspect_at = now()");
    const sha = 'c'.repeat(64);
    const cancel = t.mock.fn(async () => outcome);
    const api = { inspect: async () => Response.json({ task_id: 'paid-task', status: 'succeeded' }) } as unknown as Amr;
    const services = { bus: f.bus, media: { cancel, save: async () => ({ sha, size: 123 }) } };
    assert.equal(await inspectDue(f.pool, api, services), 1);
    assert.equal(await inspectDue(f.pool, api, services), 0);
    assert.equal(cancel.mock.callCount(), 1);
    assert.equal(f.submit.mock.callCount(), 1);
    const { rows } = await f.pool.query(`SELECT j.status, o.status AS order_status, a.blob_sha256
      FROM tv_jobs j JOIN tv_video_orders o USING (workspace_id, job_id)
      JOIN tv_project_assets a ON a.workspace_id=j.workspace_id AND a.asset_id=j.job_id`);
    assert.deepEqual(rows, [{ status: 'succeeded', order_status: 'succeeded', blob_sha256: sha }]);
    const { rows: [canvas] } = await f.pool.query('SELECT graph FROM tv_canvases');
    assert.deepEqual(canvas.graph.nodes[0].data.takes.map((take: { id: string }) => take.id), [job]);
  }
});

it('adds only the newly ready editor to a paid PostgreSQL subset on replay', { skip: !testDatabaseUrl }, async t => {
  const f = await postgresProduction(t, { graph: subsetGraph(), scope: 'shot' });
  assert.equal((await f.produce()).status, 202);
  const [shot] = f.tickets;
  const before = await f.ledger();
  assert.equal(before.length, 1);
  assert.equal(before[0].reserved_cost, '0');
  // Model a confirmation that staged the priced subset without the optional editor.
  await f.pool.query("DELETE FROM tv_video_orders WHERE node_id = 'edit'");
  await f.pool.query("DELETE FROM tv_jobs WHERE node_id = 'edit'");
  f.state.plan!.steps = f.state.plan!.steps.filter(step => step.nodeId !== 'edit');
  const replay = await f.produce();
  assert.equal(replay.status, 202);
  const ids = (await replay.json() as { jobIds: string[] }).jobIds;
  assert.equal(ids.length, 2);
  assert.ok(ids.includes(shot));
  assert.deepEqual(f.state.plan!.steps.find(step => step.nodeId === 'edit')?.parents, ['shot']);
  await f.dispatch(shot);
  assert.equal((await f.produce()).status, 202);
  await f.dispatch(shot);
  assert.equal(f.submit.mock.callCount(), 1);
  assert.deepEqual(await f.ledger(), before);
  assert.equal((await f.pool.query("SELECT * FROM tv_video_orders WHERE modality = 'editor'")).rowCount, 1);
});

it('rejects a missing copy in an existing PostgreSQL subset group', { skip: !testDatabaseUrl }, async t => {
  const f = await postgresProduction(t, { graph: subsetGraph(2), scope: 'shot' });
  assert.equal((await f.produce()).status, 202);
  assert.equal(f.tickets.length, 2);
  await f.pool.query('DELETE FROM tv_video_orders WHERE job_id = $1', [f.tickets[0]]);
  await f.pool.query('DELETE FROM tv_jobs WHERE job_id = $1', [f.tickets[0]]);
  const before = await f.ledger();
  const replay = await f.produce();
  assert.equal(replay.status, 409);
  assert.equal((await replay.json() as { error: string }).error, 'BATCH_MISMATCH');
  assert.deepEqual(await f.ledger(), before);
  assert.equal(f.submit.mock.callCount(), 0);
});

it('restores an unsent INVALID_GENERATION_PLAN PostgreSQL retake without reserving twice',
  { skip: !testDatabaseUrl }, async t => {
    const f = await postgresProduction(t);
    assert.equal((await f.retake()).status, 202);
    const [job] = f.tickets;
    const before = await f.ledger();
    assert.equal(before.length, 1);
    assert.equal(before[0].reserved_cost, '10');
    f.state.plan = undefined;
    await f.pool.query("UPDATE tv_jobs SET status = 'failed', error_code = 'INVALID_GENERATION_PLAN'");
    await f.pool.query("UPDATE tv_video_orders SET status = 'failed'");
    assert.equal((await f.retake()).status, 202);
    assert.deepEqual(f.tickets, [job, job]);
    assert.equal((await f.retake()).status, 202);
    await f.dispatch(job);
    await f.dispatch(job);
    assert.equal(f.submit.mock.callCount(), 1);
    assert.deepEqual(await f.ledger(), before);
  });

it('never revives a failed PostgreSQL plan with prior submission evidence or a changed hash',
  { skip: !testDatabaseUrl }, async t => {
    const f = await postgresProduction(t);
    assert.equal((await f.retake()).status, 202);
    await f.pool.query("UPDATE tv_jobs SET status = 'failed', error_code = 'INVALID_GENERATION_PLAN'");
    await f.pool.query("UPDATE tv_video_orders SET status = 'failed'");
    for (const marker of ['task_id', 'uncertain_since', 'changed hash', 'prior order']) {
      await t.test(marker, async () => {
        await f.pool.query(`UPDATE tv_video_orders SET task_id = $1, uncertain_since = $2`,
          [marker === 'task_id' ? 'known' : null, marker === 'uncertain_since' ? new Date() : null]);
        if (marker === 'prior order') {
          await f.pool.query(`INSERT INTO tv_video_orders
            SELECT (jsonb_populate_record(NULL::tv_video_orders, to_jsonb(o) ||
              '{"order_seq":2,"idempotency_key":"retry"}')).* FROM tv_video_orders o`);
        }
        const [order] = await f.ledger();
        if (marker === 'changed hash') {
          await f.pool.query("UPDATE tv_video_orders SET request_body_sha256 = repeat('0', 64)");
        }
        const before = await f.ledger();
        const replay = await f.retake();
        assert.equal(replay.status, 409);
        assert.equal((await replay.json() as { error: string }).error, 'INVALID_GENERATION_PLAN');
        assert.deepEqual(await f.ledger(), before);
        if (marker === 'changed hash') {
          await f.pool.query('UPDATE tv_video_orders SET request_body_sha256 = $1', [order.request_body_sha256]);
        }
        assert.equal((await f.pool.query("SELECT * FROM tv_video_orders WHERE status <> 'failed'")).rowCount, 0);
        assert.equal(f.tickets.length, 1);
        assert.equal(f.submit.mock.callCount(), 0);
      });
    }
  });

it('returns a retryable error while the winning PostgreSQL producer fails to publish its paid plan',
  { skip: !testDatabaseUrl, timeout: 10_000 }, async t => {
    const reading = Promise.withResolvers<void>();
    const saving = Promise.withResolvers<void>();
    const follow = Promise.withResolvers<void>();
    const fail = Promise.withResolvers<void>();
    let catalogs = 0;
    let saves = 0;
    const f = await postgresProduction(t, {
      beforeCatalog: async () => {
        if (++catalogs !== 1) return;
        reading.resolve();
        await follow.promise;
      },
      beforeSave: async () => {
        if (++saves !== 1) return;
        saving.resolve();
        await fail.promise;
        throw new Error('Simulated plan store outage');
      },
    });
    const follower = f.retake();
    await reading.promise;
    const winner = f.retake();
    await saving.promise;
    const before = await f.ledger();
    follow.resolve();
    const result = await follower;
    fail.resolve();
    assert.equal((await winner).status, 503);
    assert.equal(result.status, 503);
    assert.equal((await result.json() as { error: string }).error, 'GENERATION_QUEUE_UNAVAILABLE');
    assert.equal(f.state.plan, undefined);
    assert.deepEqual(f.tickets, []);
    assert.equal(before.length, 1);
    assert.equal(before[0].reserved_cost, '10');
    assert.equal((await f.retake()).status, 202);
    assert.equal((await f.retake()).status, 202);
    assert.deepEqual(f.tickets, [before[0].job_id]);
    await f.dispatch(f.tickets[0]);
    await f.dispatch(f.tickets[0]);
    assert.equal(f.submit.mock.callCount(), 1);
    assert.deepEqual(await f.ledger(), before);
  });

it('serializes batchCount=2 image completions and safely replays a worker after an acknowledgement loss',
  { skip: !testDatabaseUrl }, async t => {
    const f = await postgresProduction(t, { graph: {
      nodes: [{ id: 'shot', type: 'image', data: { batchCount: 2 } }], edges: [],
    } });
    await f.pool.query(`INSERT INTO tv_dag_runs (workspace_id, project_id, canvas_id, run_id, revision)
      VALUES ('ws', 'project', 'canvas', 'batch', 1)`);
    await f.pool.query(`INSERT INTO tv_jobs (workspace_id, job_id, run_id, node_id, amr_workspace_member_id, amr_workspace_role)
      VALUES ('ws', 'first', 'batch', 'shot', 'member', 'editor'), ('ws', 'second', 'batch', 'shot', 'member', 'editor')`);
    async function complete(job: string, seq: string) {
      const client = await f.pool.connect();
      try {
        await writeTake(client, 'ws', job, seq, undefined, 'image');
      } finally {
        client.release();
      }
    }
    await Promise.all([complete('first', '1'), complete('second', '2')]);
    await complete('first', '1');
    const { rows: [canvas] } = await f.pool.query('SELECT graph FROM tv_canvases');
    const data = canvas.graph.nodes[0].data;
    assert.deepEqual(data.takeHistory.map((take: { id: string }) => take.id).sort(), ['first', 'second']);
    assert.deepEqual(data.takes, data.takeHistory);
    assert.equal(data.outputAssets[0].id, 'second');
  });

it('replays a PostgreSQL subset after a sibling worker writes its completed take',
  { skip: !testDatabaseUrl }, async t => {
    const f = await postgresProduction(t, { graph: subsetGraph(1, false), scope: 'shot' });
    assert.equal((await f.produce()).status, 202);
    assert.deepEqual(f.state.plan?.steps.map(step => step.nodeId), ['shot']);
    const [shot] = f.tickets;
    await f.dispatch(shot);
    const before = await f.ledger();
    assert.equal(before.length, 1);
    const client = await f.pool.connect();
    try {
      await client.query(`INSERT INTO tv_dag_runs (workspace_id, project_id, canvas_id, run_id, revision)
        VALUES ('ws', 'project', 'canvas', 'sibling', 1)`);
      await client.query(`INSERT INTO tv_jobs (workspace_id, job_id, run_id, node_id, amr_workspace_member_id,
        amr_workspace_role, status) VALUES ('ws', 'other-job', 'sibling', 'other', 'member', 'editor', 'succeeded')`);
      await writeTake(client, 'ws', 'other-job', '2');
    } finally {
      client.release();
    }
    const replay = await f.produce();
    assert.equal(replay.status, 202);
    const { jobIds } = await replay.json() as { jobIds: string[] };
    assert.equal(jobIds.length, 2);
    assert.ok(jobIds.includes(shot));
    assert.deepEqual(f.state.plan?.steps.find(step => step.nodeId === 'edit')?.parents, ['shot']);
    assert.equal((await f.produce()).status, 202);
    assert.equal((await f.pool.query("SELECT * FROM tv_video_orders WHERE modality = 'editor'")).rowCount, 1);
    await f.dispatch(shot);
    assert.equal(f.submit.mock.callCount(), 1);
    assert.deepEqual(await f.ledger(), before);
  });

for (const fault of ['lost', 'mismatched']) {
  it(`repairs a ${fault} PostgreSQL retake plan after dispatch records INVALID_GENERATION_PLAN`,
    { skip: !testDatabaseUrl }, async t => {
      const f = await postgresProduction(t);
      assert.equal((await f.retake()).status, 202);
      const [job] = f.tickets;
      const before = await f.ledger();
      assert.equal(before.length, 1);
      assert.equal(before[0].reserved_cost, '10');
      if (fault === 'lost') f.state.plan = undefined;
      else f.state.plan!.steps[0].body = '{}';
      await f.dispatch(job);
      assert.equal(f.submit.mock.callCount(), 0);
      assert.equal((await f.pool.query('SELECT error_code FROM tv_jobs')).rows[0].error_code, 'INVALID_GENERATION_PLAN');
      const replay = await f.retake();
      assert.equal(replay.status, 202);
      assert.deepEqual((await replay.json() as { jobIds: string[] }).jobIds, [job]);
      assert.equal((await f.retake()).status, 202);
      assert.deepEqual(f.tickets, [job, job]);
      await f.dispatch(job);
      await f.dispatch(job);
      assert.equal(f.submit.mock.callCount(), 1);
      assert.deepEqual(await f.ledger(), before);
    });
}

it('rejects edited PostgreSQL inputs even after a worker records a plan failure',
  { skip: !testDatabaseUrl }, async t => {
    const f = await postgresProduction(t);
    assert.equal((await f.retake()).status, 202);
    const before = await f.ledger();
    f.state.plan = undefined;
    await f.dispatch(f.tickets[0]);
    await f.pool.query(`UPDATE tv_canvases SET graph = jsonb_set(graph, '{nodes,0,data,prompt}', '"Changed"')`);
    const changed = await f.retake();
    assert.equal(changed.status, 409);
    assert.equal((await changed.json() as { error: string }).error, 'REVISION_CONFLICT');
    assert.deepEqual(await f.ledger(), before);
    assert.equal(f.submit.mock.callCount(), 0);
    assert.equal(f.tickets.length, 1);
  });

it('keeps the confirmed duration and reservation when a repaired produce retake is rejected',
  { skip: !testDatabaseUrl }, async t => {
    const f = await postgresProduction(t, { catalog: [{
      id: 'clip', name: 'clip', displayName: 'Clip', modality: 'video', capabilities: { durations: [5, 8] },
      providerId: 'opendesign-account', providerKind: 'opendesign-account', source: 'live',
      categories: [], description: '', supportedModes: [],
    }] });
    assert.equal((await f.retake()).status, 202);
    const [job] = f.tickets;
    const before = await f.ledger();
    assert.equal(before.length, 1);
    assert.equal(before[0].reserved_cost, '10');
    const original = f.state.plan!.steps[0];
    assert.equal(JSON.parse(original.body).duration, 5);
    f.state.plan = undefined;
    await f.dispatch(job);
    assert.equal(f.submit.mock.callCount(), 0);
    assert.equal((await f.retake()).status, 202);
    assert.deepEqual(f.tickets, [job, job]);
    assert.deepEqual(f.state.plan!.steps[0], { ...original, batchCount: original.batchCount });
    f.submit.mock.mockImplementation(async () => Response.json({
      error: { code: 'invalid_request', message: 'private diagnostic; supported durations: 8, 12' },
    }, { status: 400 }));
    await f.dispatch(job);
    await f.dispatch(job);
    assert.equal(f.submit.mock.callCount(), 1);
    assert.deepEqual(await f.ledger(), before);
    const { rows: [row] } = await f.pool.query(
      `SELECT j.status, j.error_code, j.error_message, c.graph->'nodes'->0->'data' AS data
       FROM tv_jobs j CROSS JOIN tv_canvases c WHERE j.job_id = $1`, [job]);
    assert.equal(row.status, 'failed');
    assert.equal(row.error_code, 'QUOTE_SPEC_UNAVAILABLE');
    assert.equal(row.error_message, 'Duration unavailable. Available options include 8s. Adjust the settings and request a new quote.');
    assert.equal(row.data.errorCode, row.error_code);
    assert.equal(row.data.errorMessage, row.error_message);
    assert.equal(row.data.durationSec, 5);
  });

it('clears both timeout destinations when disabling a countdown', () => {
  const previous = createBlankStory({ projectId: 'p' }).nodes[0];
  previous.choiceTrigger = { mode: 'at_time', triggerAtMs: 10, countdownMs: 500, timeoutChoiceId: 'old', timeoutTargetNodeId: 'gone' };
  for (const patch of [{ countdownSec: 0 }, { choiceTrigger: { countdownMs: null } }]) {
    assert.deepEqual(normalizeNodeSettings(patch, [], previous).choiceTrigger, { mode: 'at_time', triggerAtMs: 10 });
  }
});

it('preserves both characters and reserves future explicit ids when a cast id repeats', () => {
  const cast = [
    { id: 'lead', name: 'Ada', description: 'Pilot', referenceAssetPath: 'a.png' },
    { id: 'lead', name: 'Ben', description: 'Chef', referenceAssetPath: 'b.png' },
    { id: 'char-1', name: 'Cam' },
  ];
  const warnings: string[] = [];
  const normalized = normalizeStorySettings({ cast }, undefined, warnings).cast!;
  assert.deepEqual(normalized.map(m => m.id), ['lead', 'char-2', 'char-1']);
  assert.deepEqual(normalized.map(({ name, description, referenceAssetPath }) => [name, description, referenceAssetPath]),
    cast.map(m => [m.name, m.description, m.referenceAssetPath]));
  assert.match(warnings.join(' '), /duplicate.*lead.*char-2/i);
  assert.deepEqual(normalizeNodeSettings({ characters: ['lead', 'Ben'] }, normalized).characterIds, ['lead', 'char-2']);
  assert.deepEqual(normalizeStorySettings({ cast }, { ...createBlankStory({ projectId: 'p' }), cast: normalized }, []).cast, normalized);
});

it('OPEND-9236: GET /models returns live model capability hints and fails open when no catalog loader is wired', async () => {
  const token = 'svc-models-test';
  const mockPool = { query: async () => ({ rows: [] }) } as unknown as Pool;
  const appWithCatalog = internalSuperAgentRoutes(mockPool, token, {
    listCloudModels: async () => [
      {
        id: 'gemini-3.8-flash',
        name: 'Gemini',
        displayName: 'Gemini',
        providerId: 'opendesign-account',
        providerKind: 'opendesign-account',
        modality: 'text',
        categories: ['LLM'],
        description: '',
        supportedModes: ['chat'],
        source: 'live',
      },
      {
        id: 'opendesign:seedance-2.0',
        name: 'Seedance 2.0',
        displayName: 'Seedance 2.0',
        providerId: 'opendesign-account',
        providerKind: 'opendesign-account',
        modality: 'video',
        categories: ['VIDEO'],
        description: '',
        supportedModes: ['text-to-video', 'image-to-video', 'first-last-frame', 'reference-to-video'],
        capabilities: { maxInputImages: 9, durations: [5, 10] },
        source: 'live',
      },
      {
        id: 'opendesign:t2v-only',
        name: 'T2V Only',
        displayName: 'T2V Only',
        providerId: 'opendesign-account',
        providerKind: 'opendesign-account',
        modality: 'video',
        categories: ['VIDEO'],
        description: '',
        supportedModes: ['text-to-video'],
        capabilities: { maxInputImages: 0 },
        source: 'live',
      },
      {
        id: 'opendesign:img-t2i-only',
        name: 'Image T2I',
        displayName: 'Image T2I',
        providerId: 'opendesign-account',
        providerKind: 'opendesign-account',
        modality: 'image',
        categories: ['IMAGE'],
        description: '',
        supportedModes: ['text-to-image'],
        capabilities: { edits: false, maxInputImages: 0 },
        source: 'live',
      },
    ],
  });

  const res = await appWithCatalog.request('/models?workspaceId=ws_test_1', {
    headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token },
  });
  assert.equal(res.status, 200);
  const body = await res.json() as { models: Array<Record<string, unknown>> };
  assert.equal(body.models.length, 3, 'text models must be excluded from media capability hints');
  assert.deepEqual(body.models[0], {
    id: 'opendesign:seedance-2.0',
    modality: 'video',
    supportedModes: ['text-to-video', 'image-to-video', 'first-last-frame', 'reference-to-video'],
    maxInputImages: 9,
    supportedDurations: [5, 10],
    supportsFirstLastFrame: true,
  });
  assert.deepEqual(body.models[1], {
    id: 'opendesign:t2v-only',
    modality: 'video',
    supportedModes: ['text-to-video'],
    maxInputImages: 0,
    supportsFirstLastFrame: false,
  });
  assert.deepEqual(body.models[2], {
    id: 'opendesign:img-t2i-only',
    modality: 'image',
    supportedModes: ['text-to-image'],
    maxInputImages: 0,
    supportsImageReference: false,
  });

  const appNoCatalog = internalSuperAgentRoutes(mockPool, token);
  const emptyRes = await appNoCatalog.request('/models?workspaceId=ws_test_1', {
    headers: { [INTERNAL_SERVICE_TOKEN_HEADER]: token },
  });
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(await emptyRes.json(), { models: [] });
});

it('SHD-1074: returns non-retryable 403 UNAVAILABLE_CLOUD_MODEL on empty workspace catalog for canvas_author and quotes/preview instead of misleading INVALID_BATCH hints', async () => {
  const token = 'test-internal-service-token-shd-1074';
  const unpricedGraph = {
    nodes: [
      { id: 'img-1', type: 'image', data: { label: 'Shot 1', prompt: 'Dawn skyline' } },
      { id: 'vid-1', type: 'video', data: { label: 'Motion 1', prompt: 'Slow pan' } },
    ],
    edges: [{ id: 'e1', source: 'img-1', target: 'vid-1' }],
  };
  const seenActors: Array<{ role: string; appUserId?: string }> = [];
  const fakeQuery = async (sql: string) => {
    if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
      return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
    }
    if (sql.includes('FROM tv_canvases')) {
      return { rows: [{ canvas_id: 'c1', graph: unpricedGraph, graph_text: JSON.stringify(unpricedGraph), node_positions: {}, revision: '1' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };
  const mockDb = {
    query: fakeQuery,
    async connect() { return { query: fakeQuery, release() {} }; },
  } as unknown as Pool;
  const textOnly = [{
    id: 'gemini-3.8-flash', name: 'Gemini', displayName: 'Gemini',
    providerId: 'opendesign-account' as const, providerKind: 'opendesign-account' as const,
    modality: 'text' as const, categories: ['LLM'], description: '', supportedModes: ['chat'], source: 'live' as const,
  }];
  const app = internalSuperAgentRoutes(mockDb, token, {
    listCloudModels: async (actor) => {
      seenActors.push({ role: actor.role, appUserId: actor.appUserId });
      return textOnly;
    },
  });
  const headers = {
    [INTERNAL_SERVICE_TOKEN_HEADER]: token,
    'content-type': 'application/json',
    'x-od-member-role': 'owner',
    'x-od-app-user-id': 'app-user-1074',
  };

  // 1. Quote preview on unpriced nodes when workspace has no image/video models returns 403 UNAVAILABLE_CLOUD_MODEL (not INVALID_BATCH suggesting nano-banana-3/happywan)
  const previewRes = await app.request('/projects/p1/quotes/preview', {
    method: 'POST',
    headers,
    body: JSON.stringify({ workspaceId: 'ws-1', memberId: 'm-1', projectId: 'p1', canvasId: 'c1', expectedRevision: '1', batchId: 'b-1' }),
  });
  assert.equal(previewRes.status, 403);
  const previewBody = (await previewRes.json()) as { error?: string; retryable?: boolean; unavailableModalities?: string[]; message?: string };
  assert.equal(previewBody.error, 'UNAVAILABLE_CLOUD_MODEL');
  assert.equal(previewBody.retryable, false);
  assert.deepEqual(previewBody.unavailableModalities, ['image', 'video']);
  assert.doesNotMatch(previewBody.message ?? '', /nano-banana-3|happywan/);

  // 2. canvas_author with model="nano-banana-3" against empty-media catalog returns 403 UNAVAILABLE_CLOUD_MODEL with retryable=false
  const authorRes = await app.request('/projects/p1/canvas/author', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      requestId: 'req-1074', workspaceId: 'ws-1', memberId: 'm-1', projectId: 'p1', canvasId: 'c1', expectedRevision: '1',
      graph: { nodes: [{ id: 'img-1', type: 'image', data: { label: 'Shot', prompt: 'Dawn', model: 'nano-banana-3' } }], edges: [] },
    }),
  });
  assert.equal(authorRes.status, 403);
  const authorBody = (await authorRes.json()) as { error?: string; retryable?: boolean; unavailableModalities?: string[] };
  assert.equal(authorBody.error, 'UNAVAILABLE_CLOUD_MODEL');
  assert.equal(authorBody.retryable, false);
  assert.deepEqual(authorBody.unavailableModalities, ['image']);
  assert.deepEqual(seenActors[0], { role: 'owner', appUserId: 'app-user-1074' });

  // 3. Static bound media anchor without data.model stays 400 INVALID_BATCH even on empty-media catalog
  unpricedGraph.nodes.push({
    id: 'static-anchor',
    type: 'image',
    data: { label: 'Uploaded Ref', prompt: '', outputAssets: [{ id: 'asset-1', kind: 'image' }] } as unknown as { label: string; prompt: string },
  });
  const staticRes = await app.request('/projects/p1/quotes/preview', {
    method: 'POST',
    headers,
    body: JSON.stringify({ workspaceId: 'ws-1', memberId: 'm-1', projectId: 'p1', canvasId: 'c1', expectedRevision: '1', batchId: 'b-static', nodeId: 'static-anchor' }),
  });
  assert.equal(staticRes.status, 400);
  assert.equal(((await staticRes.json()) as { error?: string }).error, 'INVALID_BATCH');
});
