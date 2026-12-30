import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import { TV_MAX_BATCH_COUNT, TV_QUOTE_MAX_NODES } from '../../../../../packages/opentv-contracts/quote-scope.ts';
import type { WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import type { CanvasNode } from '../../../../../packages/opentv-shared/types.ts';
import type { Amr } from '../auth/amr.ts';
import type { CloudEnv } from '../auth/session.ts';
import { planSteps } from '../workers/gen/plan.ts';
import { advance, type JobView, type Transport } from '../workers/gen/queue.ts';
import {
  media as pilotMedia,
  normalizeCloudCatalogRow,
  prepareMediaEstimateSpec,
  type CloudCatalogModelEntry,
} from './media.ts';
import { NodePricingDenied, priceNodesWithDedup } from './quote-pricing.ts';
import { quotes, selectQuotedNodes } from './quotes.ts';
import { adaptCanvasNodesForCloud, resolveKnownLegacyTemplateModelSlug } from './template-models.ts';

const ACTOR: WorkspaceActor = {
  appUserId: 'u-1',
  workspaceId: 'ws-1',
  memberId: 'm-1',
  role: 'owner',
  writable: true,
};

const LIVE_CATALOG: CloudCatalogModelEntry[] = [
  {
    id: 'opendesign:nano-banana-3',
    name: 'Nano Banana 3',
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
    id: 'opendesign:seedream-5.5',
    name: 'Seedream 5.5',
    displayName: 'Seedream 5.5',
    providerId: 'opendesign-account',
    providerKind: 'opendesign-account',
    modality: 'image',
    categories: ['IMAGE'],
    description: '',
    supportedModes: ['text-to-image'],
    source: 'live',
  },
  {
    id: 'opendesign:doubao-seedance-2-5-260628',
    name: 'Seedance 2.5',
    displayName: 'Seedance 2.5',
    providerId: 'opendesign-account',
    providerKind: 'opendesign-account',
    modality: 'video',
    categories: ['VIDEO'],
    description: '',
    supportedModes: ['image-to-video'],
    source: 'live',
  },
  {
    id: 'opendesign:happywan',
    name: 'HappyWan',
    displayName: 'HappyWan',
    providerId: 'opendesign-account',
    providerKind: 'opendesign-account',
    modality: 'video',
    categories: ['VIDEO'],
    description: '',
    supportedModes: ['image-to-video'],
    source: 'live',
  },
  {
    id: 'opendesign:wan3.0-video',
    name: 'Wan 3.0',
    displayName: 'Wan 3.0',
    providerId: 'opendesign-account',
    providerKind: 'opendesign-account',
    modality: 'video',
    categories: ['VIDEO'],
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
    categories: ['AUDIO'],
    description: '',
    supportedModes: ['text-to-speech'],
    source: 'live',
  },
];

describe('OPEND-8396: Large canvas quote deduplication, bounded concurrency & 500-node cap', () => {
  it('deduplicates 120 identical-spec nodes into 2 AMR estimate calls and preserves deterministic costs', async () => {
    const nodes: Array<{ id: string; type: string; data: Record<string, unknown> }> = [];
    for (let i = 0; i < 60; i++) {
      nodes.push({
        id: `img-${i}`,
        type: 'image',
        data: { model: 'opendesign:nano-banana-3', aspectRatio: '9:16', resolution: '1K', prompt: `Shot ${i}` },
      });
    }
    for (let i = 0; i < 60; i++) {
      nodes.push({
        id: `vid-${i}`,
        type: 'video',
        data: { model: 'opendesign:happywan', aspectRatio: '9:16', resolution: '720p', durationSec: 5, prompt: `Motion ${i}` },
      });
    }

    assert.equal(TV_QUOTE_MAX_NODES, 500);
    assert.equal(selectQuotedNodes(nodes).length, 120);

    let amrCalls = 0;
    const fakeFetch: typeof fetch = async (_url, init) => {
      amrCalls += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
      const credits = body.model === 'happywan' ? 20 : 5;
      return new Response(JSON.stringify({ exact: true, range: false, credits }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const mediaApi = pilotMedia(
      { AMR_API_INTERNAL_URL: 'https://amr.internal', AMR_INTERNAL_TOKEN: 'secret-token' },
      fakeFetch,
    );

    const result = await priceNodesWithDedup(nodes, {
      getCacheKey: (n) => {
        const prepared = mediaApi.prepareEstimate({ ...n.data, nodeType: n.type });
        return { key: prepared.cacheKey, batchCount: prepared.batchCount, zeroCost: prepared.modality === 'text' };
      },
      estimateUnit: (n) => mediaApi.estimateUnit(ACTOR, { ...n.data, nodeType: n.type, batchCount: 1 }),
    });

    assert.equal(amrCalls, 2, '120 nodes across 2 specs must trigger exactly 2 AMR estimate calls');
    assert.equal(result.uniqueEstimates, 2);
    assert.equal(result.baseline, BigInt(60 * 5 + 60 * 20));
    assert.deepEqual([...result.costs.keys()].slice(0, 3), ['img-0', 'img-1', 'img-2']);
  });

  it('retries transient 503 once on AMR pricing/estimate before succeeding', async () => {
    let attempts = 0;
    const fakeFetch: typeof fetch = async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(JSON.stringify({ error: 'temporarily_unavailable' }), { status: 503 });
      }
      return new Response(JSON.stringify({ exact: true, range: false, credits: 12 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const mediaApi = pilotMedia(
      { AMR_API_INTERNAL_URL: 'https://amr.internal', AMR_INTERNAL_TOKEN: 'secret-token' },
      fakeFetch,
    );
    const cost = await mediaApi.estimate(ACTOR, { model: 'opendesign:nano-banana-3', nodeType: 'image' });
    assert.equal(attempts, 2);
    assert.equal(cost, 12n);
  });
});

describe('OPEND-8454: Prism/desktop template model adaptation & actionable pricing errors', () => {
  it('rebinds all legacy Prism/LibTV template models (白骨借皮 / 赛博修仙 / 机械纪元) to authorized cloud models', () => {
    const rawNodes: CanvasNode[] = [
      { id: 'n1', type: 'image', position: { x: 0, y: 0 }, data: { nodeType: 'image', label: 'Img1', model: 'libtv/image', status: 'completed' } },
      { id: 'n2', type: 'image', position: { x: 0, y: 0 }, data: { nodeType: 'image', label: 'Img2', model: 'nebula-ultra', status: 'completed' } },
      { id: 'n3', type: 'image', position: { x: 0, y: 0 }, data: { nodeType: 'image', label: 'Img3', model: 'doubao-seedream-5-5', status: 'completed' } },
      { id: 'n4', type: 'video', position: { x: 0, y: 0 }, data: { nodeType: 'video', label: 'Vid1', model: 'star-video2.5', status: 'completed' } },
      { id: 'n5', type: 'video', position: { x: 0, y: 0 }, data: { nodeType: 'video', label: 'Vid2', model: 'wanx3.0', status: 'completed' } },
      { id: 'n6', type: 'video', position: { x: 0, y: 0 }, data: { nodeType: 'video', label: 'Vid3', model: 'topaz-video-upscaler', status: 'completed' } },
      { id: 'n7', type: 'video', position: { x: 0, y: 0 }, data: { nodeType: 'video', label: 'Vid4', model: 'unknown-future-vendor/v9', status: 'completed' } },
      { id: 'n8', type: 'editor', position: { x: 0, y: 0 }, data: { nodeType: 'editor', label: 'Editor', status: 'completed' } },
    ];

    const adapted = adaptCanvasNodesForCloud(rawNodes, LIVE_CATALOG, {}, { fallbackUnknownModels: true });
    assert.equal(adapted[0].data.model, 'opendesign:nano-banana-3');
    assert.equal(adapted[1].data.model, 'opendesign:nano-banana-3');
    assert.equal(adapted[2].data.model, 'opendesign:seedream-5.5');
    assert.equal(adapted[3].data.model, 'opendesign:doubao-seedance-2-5-260628');
    assert.equal(adapted[4].data.model, 'opendesign:wan3.0-video');
    assert.equal(adapted[5].data.model, 'opendesign:happywan');
    assert.equal(adapted[6].data.model, 'opendesign:happywan', 'unknown third-party model falls back to authorized cloud model');
    assert.equal(adapted[7].data.model, undefined, 'editor node remains unpriced');
  });

  it('OPEND-8875: adaptCanvasNodesForCloud dynamically reconciles stale or cross-provider TTS voices against live catalog voices', () => {
    const liveWithAudio: CloudCatalogModelEntry[] = [
      ...LIVE_CATALOG,
      {
        id: 'opendesign:byteplus-tts-2',
        name: 'BytePlus TTS 2',
        displayName: 'BytePlus TTS 2',
        providerId: 'opendesign-account',
        providerKind: 'opendesign-account',
        modality: 'audio',
        audioSubKind: 'tts',
        voices: ['zh_female_vv_uranus_bigtts', 'zh_male_m191_uranus_bigtts', 'zh_female_xiaohe_uranus_bigtts'],
        defaultVoice: 'zh_female_vv_uranus_bigtts',
        categories: ['Audio'],
        description: '',
        supportedModes: ['text-to-speech'],
        source: 'live',
      },
    ];
    const ttsNodes: CanvasNode[] = [
      {
        id: 'tts-stale-male',
        type: 'audio',
        position: { x: 0, y: 0 },
        data: {
          nodeType: 'audio',
          label: 'Male VO',
          model: 'byteplus-tts-2',
          mode: 'text-to-speech',
          voiceId: 'zh_male_retired_uranus_bigtts',
          speakerVoice: 'zh_male_retired_uranus_bigtts',
          status: 'idle',
        } as CanvasNode['data'],
      },
      {
        id: 'tts-legacy-gemini',
        type: 'audio',
        position: { x: 0, y: 0 },
        data: {
          nodeType: 'audio',
          label: 'Legacy Gemini VO',
          model: 'google/gemini-2.5-flash-tts',
          mode: 'text-to-speech',
          voiceId: 'Puck',
          status: 'idle',
        } as CanvasNode['data'],
      },
      {
        id: 'tts-valid',
        type: 'audio',
        position: { x: 0, y: 0 },
        data: {
          nodeType: 'audio',
          label: 'Valid VO',
          model: 'opendesign:byteplus-tts-2',
          mode: 'text-to-speech',
          voiceId: 'zh_female_xiaohe_uranus_bigtts',
          status: 'idle',
        } as CanvasNode['data'],
      },
    ];
    const adapted = adaptCanvasNodesForCloud(ttsNodes, liveWithAudio);
    assert.equal(adapted[0].data.model, 'opendesign:byteplus-tts-2');
    assert.equal((adapted[0].data as Record<string, unknown>).voiceId, 'zh_male_m191_uranus_bigtts');
    assert.equal((adapted[0].data as Record<string, unknown>).speakerVoice, 'zh_male_m191_uranus_bigtts');
    assert.equal(adapted[1].data.model, 'opendesign:byteplus-tts-2');
    assert.equal((adapted[1].data as Record<string, unknown>).voiceId, 'zh_male_m191_uranus_bigtts');
    assert.equal((adapted[2].data as Record<string, unknown>).voiceId, 'zh_female_xiaohe_uranus_bigtts');
  });

  it('remaps historical saved canvases containing legacy libtv/image & star-video2.5 in quotes and planSteps while refusing unknown models like sound-effects', async () => {
    assert.equal(resolveKnownLegacyTemplateModelSlug('libtv/image', LIVE_CATALOG), 'nano-banana-3');
    assert.equal(resolveKnownLegacyTemplateModelSlug('star-video2.5', LIVE_CATALOG), 'doubao-seedance-2-5-260628');
    assert.equal(resolveKnownLegacyTemplateModelSlug('sound-effects', LIVE_CATALOG), undefined);
    assert.equal(resolveKnownLegacyTemplateModelSlug('opendesign:nano-banana-3', LIVE_CATALOG), undefined);

    const legacyGraph = {
      nodes: [
        { id: 'img-old', type: 'image', position: { x: 0, y: 0 }, data: { label: 'Old', model: 'libtv/image', prompt: 'hero' } },
        { id: 'vid-old', type: 'video', position: { x: 300, y: 0 }, data: { label: 'OldV', model: 'star-video2.5', prompt: 'pan', durationSec: 5 } },
      ] as unknown as CanvasNode[],
      edges: [{ id: 'e1', source: 'img-old', target: 'vid-old' }],
    };

    const steps = planSteps(legacyGraph, undefined, LIVE_CATALOG);
    assert.equal(JSON.parse(steps[0].body).model, 'nano-banana-3');
    assert.equal(JSON.parse(steps[1].body).model, 'doubao-seedance-2-5-260628');

    const pricedModels: string[] = [];
    const fakeDb = {
      async query(sql: string) {
        if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
          return { rows: [{ owner_member_id: ACTOR.memberId, visibility: 'team' }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_canvases')) {
          return { rows: [{ graph: JSON.stringify(legacyGraph), revision: '1' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
    } as unknown as Pool;
    const fakeMedia = {
      async catalog() {
        return LIVE_CATALOG;
      },
      prepareEstimate(spec: unknown) {
        return prepareMediaEstimateSpec(spec);
      },
      async estimateUnit(_actor: WorkspaceActor, spec: Record<string, unknown>) {
        pricedModels.push(String(spec.model));
        return 10n;
      },
      async estimate(_actor: WorkspaceActor, spec: Record<string, unknown>) {
        pricedModels.push(String(spec.model));
        return 10n;
      },
    };
    const app = new Hono<CloudEnv>();
    app.use('*', async (c, next) => {
      c.set('actor', ACTOR);
      c.set('sessionSecret', 'sess-secret-legacy');
      await next();
    });
    app.route('/', quotes(fakeDb, {} as Amr, fakeMedia, 'quote-secret-123'));

    const res = await app.request('http://opentv.test/projects/p-old/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c-old', expectedRevision: '1', batchId: 'b-old' }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(pricedModels.sort(), ['opendesign:doubao-seedance-2-5-260628', 'opendesign:nano-banana-3']);
  });

  it('enriches AMR 400 invalid_request with offending nodeId and model name', async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: 'INVALID_REQUEST', message: 'invalid_request' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    const mediaApi = pilotMedia(
      { AMR_API_INTERNAL_URL: 'https://amr.internal', AMR_INTERNAL_TOKEN: 'secret-token' },
      fakeFetch,
    );

    await assert.rejects(
      () =>
        priceNodesWithDedup(
          [{ id: 'node-legacy-1', type: 'image', data: { model: 'libtv/image' } }],
          {
            getCacheKey: (n) => {
              const prepared = prepareMediaEstimateSpec({ ...n.data, nodeType: n.type });
              return { key: prepared.cacheKey, batchCount: prepared.batchCount };
            },
            estimateUnit: (n) => mediaApi.estimateUnit(ACTOR, { ...n.data, nodeType: n.type, batchCount: 1 }),
          },
        ),
      (err: unknown) => {
        assert.ok(err instanceof NodePricingDenied);
        assert.equal(err.status, 400);
        assert.equal(err.nodeId, 'node-legacy-1');
        assert.equal(err.model, 'libtv/image');
        assert.match(err.detail ?? '', /node-legacy-1/);
        assert.match(err.detail ?? '', /libtv\/image/);
        return true;
      },
    );
  });
});

describe('OPEND-8400: Multi-take batchCount (1-4) pricing, job expansion & DAG fan-in', () => {
  it('prices batchCount 2 and 4 with a single shared AMR call and multiplies credits accurately', async () => {
    let amrCalls = 0;
    const fakeFetch: typeof fetch = async () => {
      amrCalls += 1;
      return new Response(JSON.stringify({ exact: true, range: false, credits: 10 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const mediaApi = pilotMedia(
      { AMR_API_INTERNAL_URL: 'https://amr.internal', AMR_INTERNAL_TOKEN: 'secret-token' },
      fakeFetch,
    );

    const nodes = [
      { id: 'img-x1', type: 'image', data: { model: 'opendesign:nano-banana-3', batchCount: 1 } },
      { id: 'img-x2', type: 'image', data: { model: 'opendesign:nano-banana-3', batchCount: 2 } },
      { id: 'img-x4', type: 'image', data: { model: 'opendesign:nano-banana-3', batchCount: 4 } },
    ];

    const res = await priceNodesWithDedup(nodes, {
      getCacheKey: (n) => {
        const prepared = mediaApi.prepareEstimate({ ...n.data, nodeType: n.type });
        return { key: prepared.cacheKey, batchCount: prepared.batchCount };
      },
      estimateUnit: (n) => mediaApi.estimateUnit(ACTOR, { ...n.data, nodeType: n.type, batchCount: 1 }),
    });

    assert.equal(amrCalls, 1, 'batchCount 1, 2, 4 with identical spec must share 1 AMR estimate');
    assert.equal(res.costs.get('img-x1'), 10n);
    assert.equal(res.costs.get('img-x2'), 20n);
    assert.equal(res.costs.get('img-x4'), 40n);
    assert.equal(res.baseline, 70n);

    // Rejects batchCount > TV_MAX_BATCH_COUNT
    assert.throws(() => prepareMediaEstimateSpec({ model: 'opendesign:nano-banana-3', batchCount: TV_MAX_BATCH_COUNT + 1 }));
  });

  it('expands batchCount=3 into 3 jobs/orders on quote confirm and advances downstream only after all parent takes settle', async () => {
    const graph = {
      nodes: [
        {
          id: 'img-1',
          type: 'image',
          position: { x: 0, y: 0 },
          data: { label: 'Hero', model: 'opendesign:nano-banana-3', prompt: 'Hero shot', batchCount: 3 },
        },
        {
          id: 'vid-1',
          type: 'video',
          position: { x: 300, y: 0 },
          data: { label: 'Motion', model: 'opendesign:happywan', prompt: 'Animate', durationSec: 5 },
        },
      ],
      edges: [{ id: 'e1', source: 'img-1', target: 'vid-1' }],
    } as { nodes: CanvasNode[]; edges: Array<{ id: string; source: string; target: string }> };

    const steps = planSteps(graph);
    assert.equal(steps[0].nodeId, 'img-1');
    assert.equal(steps[0].batchCount, 3);
    assert.equal(steps[1].nodeId, 'vid-1');
    assert.equal(steps[1].batchCount, undefined);

    // Confirm quote creates 3 jobs for img-1 + 1 job for vid-1 = 4 jobs and 4 orders
    const createdJobs: Array<{ job_id: string; node_id: string; status: JobView['status'] }> = [];
    const createdOrders: Array<{ job_id: string; node_id: string; order_seq: string; idempotency_key: string }> = [];
    const graphText = JSON.stringify(graph);
    let jobSeq = 0;

    const queryImpl = async (sql: string, params: unknown[] = []) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
        return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
      }
      if (sql.includes('SELECT graph::text, revision::text FROM tv_canvases')) {
        return { rows: [{ graph: graphText, revision: '1' }], rowCount: 1 };
      }
      if (sql.includes('SELECT auth_user_id FROM tv_auth_sessions')) {
        return { rows: [{ auth_user_id: 'auth-1' }], rowCount: 1 };
      }
      if (sql.includes('SELECT 1 FROM tv_canvases c') && sql.includes('JOIN tv_auth_sessions')) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO tv_quote_confirmations')) return { rows: [], rowCount: 1 };
      if (sql.includes('SELECT 1 FROM tv_quote_confirmations')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
      if (sql.includes('INSERT INTO tv_dag_runs')) return { rows: [], rowCount: 1 };
      if (sql.includes('INSERT INTO tv_jobs')) {
        const nodeIds = params[4] as string[];
        for (const nid of nodeIds) {
          createdJobs.push({ job_id: `job-${++jobSeq}`, node_id: nid, status: 'queued' });
        }
        return { rows: [], rowCount: nodeIds.length };
      }
      if (sql.includes('SELECT job_id, node_id FROM tv_jobs')) {
        return { rows: createdJobs.map((j) => ({ job_id: j.job_id, node_id: j.node_id })), rowCount: createdJobs.length };
      }
      if (sql.includes('SELECT COALESCE(max(order_seq)')) {
        return { rows: [{ seq: String(createdOrders.length) }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO tv_video_orders')) {
        createdOrders.push({
          job_id: String(params[4]),
          node_id: String(params[3]),
          order_seq: String(params[5]),
          idempotency_key: String(params[6]),
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('SELECT 1 FROM tv_dag_runs')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
      if (sql.includes('FROM tv_jobs j JOIN tv_dag_runs r')) {
        return {
          rows: createdJobs.map((j) => ({
            id: j.job_id,
            runId: 'run-1',
            projectId: 'p-1',
            canvasId: 'c-1',
            nodeId: j.node_id,
            status: j.status,
          })),
          rowCount: createdJobs.length,
        };
      }
      if (sql.includes('UPDATE tv_dag_runs SET status=')) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    };
    const db = { query: queryImpl, async connect() { return { query: queryImpl, release() {} }; } } as unknown as Pool;

    const enqueued: string[] = [];
    let savedPlan: { sessionHash: string; steps: typeof steps } | null = null;
    const bus = {
      client: { async publish() { return 1; } },
      queue: { async remove() {} },
      async save(_ws: string, _run: string, plan: { sessionHash: string; steps: typeof steps }) { savedPlan = plan; },
      async load() { return savedPlan; },
      async enqueue(_ws: string, jobId: string) { enqueued.push(jobId); },
      async reserve() { return true; },
      async release() { return 1; },
      async close() {},
    } as unknown as Transport;

    const amr = {
      async membership() { return ACTOR; },
    } as unknown as Amr;

    const fakeFetch: typeof fetch = async (_u, init) => {
      const b = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
      return new Response(JSON.stringify({ exact: true, range: false, credits: b.model === 'happywan' ? 25 : 10 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const mediaApi = pilotMedia(
      { AMR_API_INTERNAL_URL: 'https://amr.internal', AMR_INTERNAL_TOKEN: 'secret-token' },
      fakeFetch,
    );

    const app = new Hono<CloudEnv>();
    app.use('*', async (c, next) => {
      c.set('actor', ACTOR);
      c.set('sessionSecret', 'session-secret-xyz');
      await next();
    });
    app.route('/', quotes(db, amr, mediaApi, 'quote-secret-123', () => bus));

    const batchPayload = { canvasId: 'c-1', expectedRevision: '1', batchId: 'b-multi' };
    const previewRes = await app.request('http://opentv.test/projects/p-1/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(batchPayload),
    });
    assert.equal(previewRes.status, 200);
    const card = (await previewRes.json()) as { quoteId: string; baselineCost: string };
    assert.equal(card.baselineCost, String(3 * 10 + 25), 'baseline must include 3 takes of img-1 + 1 take of vid-1');

    const confirmRes = await app.request(
      `http://opentv.test/projects/p-1/quote-confirmations/${encodeURIComponent(card.quoteId)}/confirm`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(batchPayload),
      },
    );
    assert.equal(confirmRes.status, 200);
    assert.equal(createdJobs.filter((j) => j.node_id === 'img-1').length, 3);
    assert.equal(createdJobs.filter((j) => j.node_id === 'vid-1').length, 1);
    assert.equal(createdOrders.length, 4);
    assert.equal(new Set(createdOrders.map((o) => o.idempotency_key)).size, 4, 'every take order must have a unique idempotency key');
    assert.equal(enqueued.length, 3, 'all 3 img-1 takes enqueue immediately; vid-1 waits');

    // Only 1 of 3 takes finished -> vid-1 must still wait for remaining 2 in-flight takes
    createdJobs[0].status = 'succeeded';
    enqueued.length = 0;
    await advance(db, bus, 'ws-1', 'run-1');
    assert.equal(enqueued.includes(createdJobs[3].job_id), false, 'vid-1 must wait while sibling img-1 takes are in-flight');

    // All 3 takes settled (2 succeeded, 1 failed) -> vid-1 now advances!
    createdJobs[1].status = 'succeeded';
    createdJobs[2].status = 'failed';
    enqueued.length = 0;
    await advance(db, bus, 'ws-1', 'run-1');
    assert.equal(enqueued.includes(createdJobs[3].job_id), true, 'vid-1 advances once all parent takes settle with >= 1 succeeded');
  });
});

describe('OPEND-8364: Catalog non-TV modality filtering & video estimate audio capability parity', () => {
  it('excludes 3D mesh and unknown AMR modalities (e.g. Hunyuan 3D 3.6) instead of misclassifying them as image', () => {
    assert.equal(
      normalizeCloudCatalogRow({ id: 'hunyuan-3d-3.6', display_name: 'Hunyuan 3D 3.6', kind: '3d' }, {}),
      null,
    );
    assert.equal(
      normalizeCloudCatalogRow({ id: 'hunyuan-3d-3.6', display_name: 'Hunyuan 3D 3.6' }, {}),
      null,
    );
    assert.equal(
      normalizeCloudCatalogRow({ id: 'future-gaussian-v1', kind: 'mesh' }, {}),
      null,
    );
    assert.equal(
      normalizeCloudCatalogRow({ id: 'future-4d-gen', kind: '4d' }, {}),
      null,
    );
    assert.equal(
      normalizeCloudCatalogRow({ id: 'unknown-modality-model', kind: 'experimental_cad' }, {}),
      null,
    );

    const validImage = normalizeCloudCatalogRow({ id: 'nano-banana-3', kind: 'image' }, {});
    assert.equal(validImage?.modality, 'image');
    assert.equal(validImage?.id, 'opendesign:nano-banana-3');

    const legacyImageNoKind = normalizeCloudCatalogRow({ id: 'seedream-5.5' }, {});
    assert.equal(legacyImageNoKind?.modality, 'image');

    const validVideo = normalizeCloudCatalogRow({ id: 'happywan', kind: 'video' }, {});
    assert.equal(validVideo?.modality, 'video');
  });

  it('aligns prepareMediaEstimateSpec video audio parameter with live catalog capabilities.audio', () => {
    // Model with audio unsupported (e.g. wan-2.7 / kling-4.5-preview) omits `audio` even when generateAudio is set
    const noAudioEst = prepareMediaEstimateSpec(
      { model: 'opendesign:wan-2.7', nodeType: 'video', durationSec: 5, resolution: '720p', generateAudio: true },
      {},
      { capabilities: { audio: { values: [] } } },
    );
    assert.equal(noAudioEst.amrBody?.audio, undefined);

    // Always-on audio model (e.g. magi-2) omits `audio: "off"` when generateAudio is false, keeps `audio: "on"` when true
    const alwaysOnOff = prepareMediaEstimateSpec(
      { model: 'opendesign:magi-2', nodeType: 'video', durationSec: 5, generateAudio: false },
      {},
      { capabilities: { audio: { values: ['on'], default: 'on' } } },
    );
    assert.equal(alwaysOnOff.amrBody?.audio, undefined);

    const alwaysOnTrue = prepareMediaEstimateSpec(
      { model: 'opendesign:magi-2', nodeType: 'video', durationSec: 5, generateAudio: true },
      {},
      { capabilities: { audio: { values: ['on'], default: 'on' } } },
    );
    assert.equal(alwaysOnTrue.amrBody?.audio, 'on');

    // Realistic AMR rows omit `capabilities.audio` altogether — SSOT bare-model fallback must still align with execution
    const realisticNoAudioCap = { capabilities: { resolutions: ['720p', '1080p'], durations: [5, 10] } };
    assert.equal(
      prepareMediaEstimateSpec(
        { model: 'opendesign:wan-2.7', nodeType: 'video', durationSec: 5, resolution: '720p', generateAudio: true },
        {},
        realisticNoAudioCap,
      ).amrBody?.audio,
      undefined,
    );
    assert.equal(
      prepareMediaEstimateSpec(
        { model: 'opendesign:kling-4.5-preview', nodeType: 'video', durationSec: 5, resolution: '1080p', generateAudio: false },
        {},
        realisticNoAudioCap,
      ).amrBody?.audio,
      undefined,
    );
    assert.equal(
      prepareMediaEstimateSpec(
        { model: 'opendesign:magi-2', nodeType: 'video', durationSec: 5, generateAudio: false },
        {},
        realisticNoAudioCap,
      ).amrBody?.audio,
      undefined,
    );
    assert.equal(
      prepareMediaEstimateSpec(
        { model: 'opendesign:magi-2', nodeType: 'video', durationSec: 5, generateAudio: true },
        {},
        realisticNoAudioCap,
      ).amrBody?.audio,
      'on',
    );

    // Offline/no-capabilities fallback preserves existing generateAudio -> audio mapping for standard models
    const fallbackEst = prepareMediaEstimateSpec(
      { model: 'opendesign:happywan', nodeType: 'video', durationSec: 5, generateAudio: false },
      {},
    );
    assert.equal(fallbackEst.amrBody?.audio, 'off');
  });

  it('SHD-1074: forwards x-vela-workspace-id and x-vela-product-app-user-id, filters enabled=false rows, and avoids retry prompts on entitlement/balance errors', async () => {
    const seenHeaders: Array<Record<string, string>> = [];
    const fakeFetch: typeof fetch = async (url, init) => {
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      seenHeaders.push(headers);
      if (String(url).includes('models')) {
        return new Response(
          JSON.stringify({
            models: [
              { model: 'nano-banana-3', kind: 'image', enabled: true },
              { model: 'disabled-img', kind: 'image', enabled: false },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ code: 'TIER_MODEL_NOT_ENTITLED', message: 'Upgrade required' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    };

    const mediaApi = pilotMedia(
      { AMR_API_INTERNAL_URL: 'https://amr.internal', AMR_INTERNAL_TOKEN: 'secret-token' },
      fakeFetch,
    );
    const catalog = await mediaApi.catalog(ACTOR);
    assert.equal(seenHeaders[0]['x-vela-workspace-id'], ACTOR.workspaceId);
    assert.equal(seenHeaders[0]['x-vela-product-app-user-id'], ACTOR.appUserId);
    assert.equal(catalog.some((m) => m.id === 'opendesign:nano-banana-3'), true);
    assert.equal(catalog.some((m) => m.id === 'opendesign:disabled-img'), false);

    await assert.rejects(
      () =>
        priceNodesWithDedup(
          [{ id: 'img-ent', type: 'image', data: { model: 'opendesign:nano-banana-3' } }],
          {
            getCacheKey: (n) => {
              const p = prepareMediaEstimateSpec({ ...n.data, nodeType: n.type });
              return { key: p.cacheKey, batchCount: p.batchCount };
            },
            estimateUnit: (n) => mediaApi.estimateUnit(ACTOR, { ...n.data, nodeType: n.type, batchCount: 1 }),
          },
        ),
      (err: unknown) => {
        assert.ok(err instanceof NodePricingDenied);
        assert.equal(err.status, 403);
        assert.match(err.detail ?? '', /Do not retry automatically/);
        assert.doesNotMatch(err.detail ?? '', /Switch to an available cloud model and retry/);
        return true;
      },
    );
  });
});

describe('OPEND-9230: USD fields on quotes, GET /quotes/:quoteId, text-only token billing, and 402 requiredUsd', () => {
  it('emits baselineCostUsd, retakeCapUsd, and usageBilledTextNodeCount on quote-confirmations and GET /quotes/:quoteId', async () => {
    const graph = {
      nodes: [
        { id: 'txt-1', type: 'text', position: { x: 0, y: 0 }, data: { model: 'gemini-3.8-flash', prompt: 'Write outline' } },
        { id: 'img-1', type: 'image', position: { x: 200, y: 0 }, data: { model: 'opendesign:nano-banana-3', prompt: 'Hero frame' } },
      ],
      edges: [],
    };
    const graphText = JSON.stringify(graph);
    const queryImpl = async (sql: string) => {
      if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
        return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
      }
      if (sql.includes('SELECT graph::text, revision::text FROM tv_canvases')) {
        return { rows: [{ graph: graphText, revision: '1' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    const db = { query: queryImpl, async connect() { return { query: queryImpl, release() {} }; } } as unknown as Pool;
    const amr = { async membership() { return ACTOR; } } as unknown as Amr;
    const fakeFetch: typeof fetch = async (input) => {
      if (String(input).includes('/v1/media/models')) {
        return new Response(JSON.stringify({ models: [{ id: 'nano-banana-3', kind: 'image' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ exact: true, range: false, credits: 181_660 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const mediaApi = pilotMedia(
      { AMR_API_INTERNAL_URL: 'https://amr.internal', AMR_INTERNAL_TOKEN: 'secret-token' },
      fakeFetch,
    );
    const app = new Hono<CloudEnv>();
    app.use('*', async (c, next) => {
      c.set('actor', ACTOR);
      c.set('sessionSecret', 'session-secret-xyz');
      await next();
    });
    app.route('/', quotes(db, amr, mediaApi, 'test-secret'));

    // 1. Mixed batch (1 image + 1 text node)
    const mixedRes = await app.request('http://opentv.test/projects/p-1/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c-1', expectedRevision: '1', batchId: 'mixed-1' }),
    });
    assert.equal(mixedRes.status, 200);
    const mixedCard = (await mixedRes.json()) as {
      baselineCost: string;
      baselineCostUsd: number;
      retakeCap: string;
      retakeCapUsd: number;
      usageBilledTextNodeCount?: number;
    };
    assert.equal(mixedCard.baselineCost, '181660');
    assert.equal(mixedCard.baselineCostUsd, 18.166);
    assert.equal(mixedCard.retakeCap, '36332');
    assert.equal(mixedCard.retakeCapUsd, 3.6332);
    assert.equal(mixedCard.usageBilledTextNodeCount, 1);

    // 2. Text-only batch -> baselineCostUsd = 0, usageBilledTextNodeCount = 1
    const textRes = await app.request('http://opentv.test/projects/p-1/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c-1', expectedRevision: '1', batchId: 'text-only', nodeId: 'txt-1' }),
    });
    assert.equal(textRes.status, 200);
    const textCard = (await textRes.json()) as {
      baselineCost: string;
      baselineCostUsd: number;
      retakeCapUsd: number;
      usageBilledTextNodeCount?: number;
    };
    assert.equal(textCard.baselineCost, '0');
    assert.equal(textCard.baselineCostUsd, 0);
    assert.equal(textCard.retakeCapUsd, 0);
    assert.equal(textCard.usageBilledTextNodeCount, 1);

    // 3. Media-only batch -> omits usageBilledTextNodeCount
    const mediaRes = await app.request('http://opentv.test/projects/p-1/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c-1', expectedRevision: '1', batchId: 'media-only', nodeId: 'img-1' }),
    });
    assert.equal(mediaRes.status, 200);
    const mediaCard = (await mediaRes.json()) as {
      baselineCostUsd: number;
      retakeCapUsd: number;
      usageBilledTextNodeCount?: number;
    };
    assert.equal(mediaCard.baselineCostUsd, 18.166);
    assert.equal(mediaCard.retakeCapUsd, 3.6332);
    assert.equal(mediaCard.usageBilledTextNodeCount, undefined);

    // 4. GET /quotes/:quoteId returns USD fields alongside legacy snake_case columns
    const { quotes: quoteStatusRouter } = await import('../routes/pilot/index.ts');
    const quoteStatusDb = {
      async query() {
        return {
          rows: [{
            quote_id: 'q-123',
            project_id: 'p-1',
            batch_id: 'b-1',
            execution_id: 'exec-1',
            baseline_cost: '181660',
            reserved_cost: '4000',
            expires_at: new Date().toISOString(),
          }],
        };
      },
    } as unknown as Pool;
    const statusApp = new Hono<CloudEnv>();
    statusApp.use('*', async (c, next) => {
      c.set('actor', ACTOR);
      await next();
    });
    statusApp.route('/quotes', quoteStatusRouter(quoteStatusDb));
    const statusRes = await statusApp.request('http://opentv.test/quotes/q-123');
    assert.equal(statusRes.status, 200);
    const statusRow = (await statusRes.json()) as {
      baseline_cost: string;
      baselineCostUsd: number;
      retakeCap: string;
      retakeCapUsd: number;
      reservedCostUsd: number;
    };
    assert.equal(statusRow.baseline_cost, '181660');
    assert.equal(statusRow.baselineCostUsd, 18.166);
    assert.equal(statusRow.retakeCap, '36332');
    assert.equal(statusRow.retakeCapUsd, 3.6332);
    assert.equal(statusRow.reservedCostUsd, 0.4);
  });

  it('extracts structured requiredUsd on cloud media 402 errors without raw Required credits text', async () => {
    const { extractRequiredUsdFromError, replaceRequiredCreditsWithUsd } = await import(
      '../../../../../packages/opentv-contracts/quote-usd.ts'
    );
    assert.equal(extractRequiredUsdFromError('Insufficient credits (Required credits: 181660)'), 18.166);
    assert.equal(extractRequiredUsdFromError('Insufficient credits (Required credits: 12,345)'), 1.2345);
    assert.equal(extractRequiredUsdFromError('Insufficient balance (Required: $1,234.56)'), 1234.56);
    assert.equal(extractRequiredUsdFromError('', { error: { required_credits: 40 } }), 0.004);
    assert.equal(extractRequiredUsdFromError('', { requiredUsd: 2.5 }), 2.5);
    assert.equal(
      replaceRequiredCreditsWithUsd('Insufficient balance (Required credits: 181660)'),
      'Insufficient balance (Required: $18.17)',
    );
    assert.equal(
      replaceRequiredCreditsWithUsd('Insufficient balance (Required credits: 12,345)'),
      'Insufficient balance (Required: $1.23)',
    );

    const fakeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'INSUFFICIENT_BALANCE',
            message: 'Insufficient balance (Required credits: 181660)',
            required_credits: 181660,
          },
        }),
        { status: 402, headers: { 'content-type': 'application/json' } },
      );
    const mediaApi = pilotMedia(
      { AMR_API_INTERNAL_URL: 'https://amr.internal', AMR_INTERNAL_TOKEN: 'secret-token' },
      fakeFetch,
    );
    // Verify requiredUsd survives enrichNodePricingError / NodePricingDenied through POST /quote-confirmations
    const graphText = JSON.stringify({
      nodes: [{ id: 'img-1', type: 'image', position: { x: 0, y: 0 }, data: { model: 'opendesign:nano-banana-3' } }],
      edges: [],
    });
    const queryImpl = async (sql: string) => {
      if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
        return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
      }
      if (sql.includes('SELECT graph::text, revision::text FROM tv_canvases')) {
        return { rows: [{ graph: graphText, revision: '1' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    const db = { query: queryImpl, async connect() { return { query: queryImpl, release() {} }; } } as unknown as Pool;
    const amr = { async membership() { return ACTOR; } } as unknown as Amr;
    const app = new Hono<CloudEnv>();
    app.use('*', async (c, next) => {
      c.set('actor', ACTOR);
      c.set('sessionSecret', 'session-secret-xyz');
      await next();
    });
    app.route('/', quotes(db, amr, mediaApi, 'test-secret'));

    const res402 = await app.request('http://opentv.test/projects/p-1/quote-confirmations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvasId: 'c-1', expectedRevision: '1', batchId: 'b-402' }),
    });
    assert.equal(res402.status, 402);
    const body402 = (await res402.json()) as { error?: string; message?: string; requiredUsd?: number };
    assert.equal(body402.error, 'INSUFFICIENT_BALANCE');
    assert.equal(body402.requiredUsd, 18.166);
    assert.match(body402.message ?? '', /Required: \$18\.17/);
    assert.doesNotMatch(body402.message ?? '', /Required credits/i);
  });
});
