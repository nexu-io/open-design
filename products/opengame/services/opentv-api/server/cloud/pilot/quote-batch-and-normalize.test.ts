import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import type { CloudEnv } from '../auth/session.ts';
import type { Amr } from '../auth/amr.ts';
import type { Transport } from '../workers/gen/queue.ts';
import { Denied } from './access.ts';
import { isNonBillableQuotedNode, isStaticMediaAnchorNode, quotes, resolveQuoteBatchSelection } from './quotes.ts';
import { prepareMediaEstimateSpec } from './media.ts';
import { buildCloudVideoBody, planSteps } from '../workers/gen/plan.ts';
import { ensureNodeLabel, preprocessAuthorRequestBody } from '../routes/internal-canvas-normalize.ts';

test('OPEND-8556: resolveQuoteBatchSelection filters non-billable editor/director nodes out of mixed subset nodeIds', () => {
  const nodes = [
    { id: 'n-img', type: 'image', data: { label: 'Hero', model: 'opendesign:nano-banana-3' } },
    { id: 'n-vid', type: 'video', data: { label: 'Shot 1', model: 'opendesign:happywan' } },
    { id: 'n-vo', type: 'audio', data: { label: 'VO 1', model: 'opendesign:byteplus-tts-2' } },
    { id: 'n-edit', type: 'editor', data: { label: 'Final Stitch' } },
    { id: 'n-dir', type: 'director', data: { label: 'Director' } },
  ];

  assert.equal(isNonBillableQuotedNode(nodes[3]), true);
  assert.equal(isNonBillableQuotedNode(nodes[4]), true);
  assert.equal(isNonBillableQuotedNode(nodes[0]), false);

  // Mixed subset including an editor node skips n-edit without rejecting it for missing data.model
  const subset = resolveQuoteBatchSelection(nodes, { nodeIds: ['n-vid', 'n-vo', 'n-edit'] });
  assert.deepEqual(
    subset.selected.map(n => n.id),
    ['n-vid', 'n-vo'],
  );
  assert.deepEqual(subset.skippedNonBillableIds, ['n-edit']);
  assert.equal(subset.nodeScope, 'subset:n-vid,n-vo');

  // When remaining priced nodes cover all priced nodes on the canvas, canonical scope collapses to full-canvas (undefined)
  const fullWithEditor = resolveQuoteBatchSelection(nodes, { nodeIds: ['n-img', 'n-vid', 'n-vo', 'n-edit', 'n-dir'] });
  assert.equal(fullWithEditor.nodeScope, undefined);
  assert.deepEqual(
    fullWithEditor.selected.map(n => n.id),
    ['n-img', 'n-vid', 'n-vo'],
  );
  assert.deepEqual(fullWithEditor.skippedNonBillableIds, ['n-edit', 'n-dir']);
});

test('OPEND-8556: resolveQuoteBatchSelection rejects editor-only subsets with actionable non-billable message and still rejects unconfigured media nodes', () => {
  const nodes = [
    { id: 'n-img', type: 'image', data: { label: 'Hero', model: 'opendesign:nano-banana-3' } },
    { id: 'n-vo-missing', type: 'audio', data: { label: 'VO missing model' } },
    { id: 'n-edit', type: 'editor', data: { label: 'Final Stitch' } },
  ];

  // Editor-only subset explains clearly that editor nodes are non-billable (never suggests nano-banana-3)
  assert.throws(
    () => resolveQuoteBatchSelection(nodes, { nodeIds: ['n-edit'] }),
    (err: unknown) => {
      assert.ok(err instanceof Denied);
      assert.equal(err.status, 400);
      assert.equal(err.message, 'INVALID_BATCH');
      assert.match(err.detail ?? '', /non-billable structural\/editor/i);
      assert.doesNotMatch(err.detail ?? '', /nano-banana-3/);
      return true;
    },
  );

  // Audio/image/video node without data.model is STILL rejected cleanly
  assert.throws(
    () => resolveQuoteBatchSelection(nodes, { nodeIds: ['n-img', 'n-vo-missing', 'n-edit'] }),
    (err: unknown) => {
      assert.ok(err instanceof Denied);
      assert.equal(err.status, 400);
      assert.equal(err.message, 'INVALID_BATCH');
      assert.deepEqual(err.unpricedNodeIds, ['n-vo-missing']);
      assert.match(err.detail ?? '', /missing data\.model: n-vo-missing/);
      return true;
    },
  );

  // Unknown node ID is STILL rejected cleanly
  assert.throws(
    () => resolveQuoteBatchSelection(nodes, { nodeIds: ['n-img', 'ghost-id', 'n-edit'] }),
    (err: unknown) => {
      assert.ok(err instanceof Denied);
      assert.equal(err.status, 400);
      assert.deepEqual(err.missingNodeIds, ['ghost-id']);
      return true;
    },
  );
});

test('OPEND-8556: preprocessAuthorRequestBody lifts targetHandle/sourceHandle cleanly on connect_nodes and strips extras on disconnect_nodes', () => {
  const out = preprocessAuthorRequestBody({
    operations: [
      // 1. Nested edge + top-level targetHandle (previously leaked targetHandle to strictObject)
      {
        op: 'connect_nodes',
        edge: { source: 'kf-1', target: 'shot-1' },
        targetHandle: 'first_frame',
        sourceHandle: 'out',
        label: 'start',
      },
      // 2. Flat sourceNodeId / targetNodeId + targetHandle (previously missed sourceNodeId/targetNodeId)
      {
        op: 'connect',
        sourceNodeId: 'kf-2',
        targetNodeId: 'shot-1',
        targetHandle: 'last_frame',
      },
      // 3. disconnect_nodes with extra targetHandle + alias keys
      {
        op: 'disconnect',
        sourceNodeId: 'kf-1',
        targetNodeId: 'shot-1',
        targetHandle: 'first_frame',
      },
    ],
  }) as { operations: Array<Record<string, unknown>> };

  assert.deepEqual(out.operations[0], {
    op: 'connect_nodes',
    edge: {
      source: 'kf-1',
      target: 'shot-1',
      sourceHandle: 'out',
      targetHandle: 'first_frame',
      label: 'start',
    },
  });
  assert.equal('targetHandle' in out.operations[0], false);

  assert.deepEqual(out.operations[1], {
    op: 'connect_nodes',
    edge: {
      source: 'kf-2',
      target: 'shot-1',
      targetHandle: 'last_frame',
    },
  });
  assert.equal('targetHandle' in out.operations[1], false);

  assert.deepEqual(out.operations[2], {
    op: 'disconnect_nodes',
    source: 'kf-1',
    target: 'shot-1',
  });
  assert.equal('targetHandle' in out.operations[2], false);
});

test('preprocessAuthorRequestBody lifts type/action op aliases cleanly without clobbering flat add_node node.type', () => {
  const out = preprocessAuthorRequestBody({
    operations: [
      { type: 'update_node', nodeId: 'shot-1', data: { prompt: 'Updated prompt' } },
      { type: 'add_edge', source: 'img-1', target: 'shot-1', targetHandle: 'first_frame' },
      { action: 'delete_node', nodeId: 'old-1' },
      { op: 'add_node', id: 'img-2', type: 'image', label: 'Hero', prompt: 'Neon rain' },
    ],
  }) as { operations: Array<Record<string, unknown>> };

  assert.deepEqual(out.operations[0], {
    op: 'update_node',
    nodeId: 'shot-1',
    data: { prompt: 'Updated prompt' },
  });
  assert.equal('type' in out.operations[0], false);

  assert.deepEqual(out.operations[1], {
    op: 'connect_nodes',
    edge: { source: 'img-1', target: 'shot-1', targetHandle: 'first_frame' },
  });
  assert.equal('type' in out.operations[1], false);

  assert.deepEqual(out.operations[2], { op: 'delete_node', nodeId: 'old-1' });
  assert.equal('action' in out.operations[2], false);

  assert.equal(out.operations[3].op, 'add_node');
  assert.equal((out.operations[3].node as { type?: string }).type, 'image');
});

test('OPEND-8595: static bound media anchors without data.model skip billing in quotes and whole-canvas planSteps while unbound media still requires model', () => {
  const staticProductAnchor = {
    id: 'n-prod-anchor',
    type: 'image',
    data: {
      label: 'Uploaded Cream Jar',
      outputAssets: [{ id: 'bound-f018', kind: 'image', relativePath: 'bound-f018.png' }],
      status: 'completed',
    },
  };
  const pricedKeyframe = {
    id: 'n-kf-1',
    type: 'image',
    data: {
      label: 'Hero Keyframe',
      mode: 'image-to-image',
      model: 'opendesign:nano-banana-3',
      prompt: 'Luxury cream jar on wet obsidian',
    },
  };
  const pricedVideo = {
    id: 'n-shot-1',
    type: 'video',
    data: {
      label: 'Macro Push-In',
      mode: 'image-to-video',
      model: 'opendesign:happywan',
      prompt: 'Slow macro push-in',
      durationSec: '2.5',
      resolution: null,
    },
  };

  assert.equal(isStaticMediaAnchorNode(staticProductAnchor), true);
  assert.equal(isNonBillableQuotedNode(staticProductAnchor), true);
  assert.equal(isStaticMediaAnchorNode(pricedKeyframe), false);

  // Full-canvas quote skips staticProductAnchor at 0 credits without throwing INVALID_BATCH
  const fullSelection = resolveQuoteBatchSelection([staticProductAnchor, pricedKeyframe, pricedVideo], {});
  assert.equal(fullSelection.nodeScope, undefined);
  assert.deepEqual(
    fullSelection.selected.map(n => n.id),
    ['n-kf-1', 'n-shot-1'],
  );

  // Subset quote containing [n-prod-anchor, n-kf-1] filters out staticProductAnchor cleanly
  const subsetSelection = resolveQuoteBatchSelection([staticProductAnchor, pricedKeyframe, pricedVideo], {
    nodeIds: ['n-prod-anchor', 'n-kf-1'],
  });
  assert.equal(subsetSelection.nodeScope, 'n-kf-1');
  assert.deepEqual(subsetSelection.skippedNonBillableIds, ['n-prod-anchor']);
  assert.deepEqual(
    subsetSelection.selected.map(n => n.id),
    ['n-kf-1'],
  );

  // Whole-canvas planSteps skips staticProductAnchor while wiring it as reference input to n-kf-1 and normalizing "2.5" -> 3s
  const steps = planSteps({
    nodes: [staticProductAnchor as never, pricedKeyframe as never, pricedVideo as never],
    edges: [
      { id: 'e1', source: 'n-prod-anchor', target: 'n-kf-1', targetHandle: 'ref_image' },
      { id: 'e2', source: 'n-kf-1', target: 'n-shot-1', targetHandle: 'first_frame' },
    ],
  });
  assert.deepEqual(
    steps.map(s => s.nodeId),
    ['n-kf-1', 'n-shot-1'],
  );
  assert.equal(steps[0].mediaInputs?.[0]?.sourceNodeId, 'n-prod-anchor');
  assert.equal(JSON.parse(steps[1].body).duration, 3);
});

test('OPEND-8595: durationSec float/string rounding and optional null cleanup stay consistent across write, estimate, and buildCloudVideoBody', () => {
  const normalizedNode = ensureNodeLabel({
    id: 'shot-1',
    type: 'video',
    data: {
      label: 'Hook',
      model: 'happywan',
      prompt: 'Macro frost thaw',
      durationSec: '2.5',
      resolution: null,
      voiceId: null,
    },
  });
  assert.equal(normalizedNode.data.durationSec, 3);
  assert.equal('resolution' in normalizedNode.data, false);
  assert.equal('voiceId' in normalizedNode.data, false);

  const estimated = prepareMediaEstimateSpec({
    model: 'happywan',
    nodeType: 'video',
    durationSec: '2.5',
    resolution: null,
    aspectRatio: null,
  });
  assert.equal(estimated.amrBody?.duration, 3);

  const videoBody = buildCloudVideoBody(
    'happywan',
    'Macro frost thaw',
    { durationSec: '2.5', resolution: null, aspectRatio: '9:16' },
    false,
  );
  assert.equal(videoBody.duration, 3);
  assert.equal('resolution' in videoBody, false);
});

test('quotes resolves upstream text for empty TTS pricing and sets user_confirmed_regenerate on batchCount > 1 and overlapping re-runs', async () => {
  const graph = {
    nodes: [
      { id: 'txt-1', type: 'text', position: { x: 0, y: 0 }, data: { model: 'deepseek-v4.1-flash', prompt: 'Hello upstream dialogue prompt' } },
      { id: 'aud-1', type: 'audio', position: { x: 200, y: 0 }, data: { model: 'opendesign:elevenlabs-v3', mode: 'text-to-speech', prompt: '' } },
      { id: 'img-b2', type: 'image', position: { x: 0, y: 200 }, data: { model: 'opendesign:nano-banana-3', batchCount: 2, prompt: 'Neon owl' } },
    ],
    edges: [{ id: 'e1', source: 'txt-1', target: 'aud-1', targetHandle: 'prompt' }],
  };
  const estimatePayloads: Array<Record<string, unknown>> = [];
  const insertedOrders: Array<{ nodeId: string; retryReason: unknown; fallback: boolean }> = [];
  let simulatedOverlapOnce = true;

  const client = {
    async query(sql: string, params: unknown[] = []) {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (sql.includes('FROM tv_projects')) {
        return { rows: [{ owner_member_id: 'm1', visibility: 'private' }], rowCount: 1 };
      }
      if (sql.includes('SELECT graph::text, revision::text FROM tv_canvases')) {
        return { rows: [{ graph: JSON.stringify(graph), revision: '3' }], rowCount: 1 };
      }
      if (sql.includes('SELECT auth_user_id FROM tv_auth_sessions')) {
        return { rows: [{ auth_user_id: 'auth-1' }], rowCount: 1 };
      }
      if (sql.includes('FROM tv_canvases c') && sql.includes('FOR SHARE OF c')) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO tv_quote_confirmations')) return { rows: [], rowCount: 1 };
      if (sql.includes('SELECT 1 FROM tv_quote_confirmations')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
      if (sql.includes('INSERT INTO tv_dag_runs')) return { rows: [], rowCount: 1 };
      if (sql.includes('INSERT INTO tv_jobs')) return { rows: [], rowCount: 4 };
      if (sql.includes('SELECT job_id, node_id FROM tv_jobs')) {
        return {
          rows: [
            { job_id: 'j-txt-1', node_id: 'txt-1' },
            { job_id: 'j-aud-1', node_id: 'aud-1' },
            { job_id: 'j-img-1', node_id: 'img-b2' },
            { job_id: 'j-img-2', node_id: 'img-b2' },
          ],
          rowCount: 4,
        };
      }
      if (sql.includes('COALESCE(max(order_seq), 0)')) return { rows: [{ seq: '10' }], rowCount: 1 };
      if (sql.includes('INSERT INTO tv_video_orders')) {
        const nodeId = String(params[3]);
        const isFallback = sql.includes("'user_confirmed_regenerate','queued'");
        const retryReason = isFallback ? 'user_confirmed_regenerate' : params[12];
        // Simulate an existing active order conflicting with aud-1's first insert
        if (nodeId === 'aud-1' && !isFallback && simulatedOverlapOnce) {
          simulatedOverlapOnce = false;
          return { rows: [], rowCount: 0 };
        }
        insertedOrders.push({ nodeId, retryReason, fallback: isFallback });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('SELECT 1 FROM tv_dag_runs') || sql.includes('FROM tv_jobs j JOIN tv_dag_runs r')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  };
  const db = { connect: async () => client, query: client.query.bind(client) } as unknown as Pool;
  const amr = {
    membership: async () => ({ workspaceId: 'ws1', memberId: 'm1', role: 'owner', appUserId: 'u1', writable: true, workspaceType: 'personal' as const }),
  } as unknown as Amr;
  const bus = {
    save: async () => {},
    load: async () => null,
    client: { publish: async () => 1 },
    queue: { remove: async () => 0 },
    enqueue: async () => {},
  } as unknown as Transport;
  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    c.set('actor', { workspaceId: 'ws1', memberId: 'm1', role: 'owner', appUserId: 'u1', writable: true, workspaceType: 'personal' });
    await next();
  });
  app.route('/', quotes(
    db,
    amr,
    {
      estimate: async (_actor, payload) => {
        estimatePayloads.push(payload as Record<string, unknown>);
        return 10n;
      },
      catalog: async () => [],
    },
    'test-secret-key',
    () => bus,
  ));

  const body = { canvasId: 'c1', expectedRevision: '3', batchId: 'b1' };
  const headers = { 'Content-Type': 'application/json', Cookie: '__Host-opentv=session-token-123' };
  const qRes = await app.request('/projects/p1/quote-confirmations', { method: 'POST', headers, body: JSON.stringify(body) });
  assert.equal(qRes.status, 200);
  const card = (await qRes.json()) as { quoteId: string };
  const audPayload = estimatePayloads.find(p => p.nodeType === 'audio');
  assert.equal(audPayload?.prompt, 'Hello upstream dialogue prompt', 'empty TTS node must inherit upstream text for quote estimate');

  const cRes = await app.request(`/projects/p1/quote-confirmations/${encodeURIComponent(card.quoteId)}/confirm`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  assert.equal(cRes.status, 200);

  const imgOrders = insertedOrders.filter(o => o.nodeId === 'img-b2');
  assert.equal(imgOrders.length, 2, 'batchCount=2 must stage both orders');
  assert.equal(imgOrders[0].retryReason, null);
  assert.equal(imgOrders[1].retryReason, 'user_confirmed_regenerate');

  const audOrder = insertedOrders.find(o => o.nodeId === 'aud-1');
  assert.ok(audOrder, 'overlapping active order must fall back to user_confirmed_regenerate instead of leaving orphan queued job');
  assert.equal(audOrder!.fallback, true);
  assert.equal(audOrder!.retryReason, 'user_confirmed_regenerate');
});
