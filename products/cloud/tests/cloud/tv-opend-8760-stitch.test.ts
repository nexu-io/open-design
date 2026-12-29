import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  INTERNAL_SERVICE_TOKEN_HEADER,
  OPENTV_INTERNAL_PREFIX,
  type TvCanvasGraphDocument,
  type TvInternalEditorStitchRequest,
  type TvInternalEditorStitchResponse,
  type TvInternalQuoteCard,
  type TvInternalQuotePreviewRequest,
} from '../../packages/opentv-contracts/index.ts';
import { isForbiddenPost402TvToolCall } from '../../gateway/cloud/pilot/tv-policy.ts';
import { validateInput } from '../../shared/phase1-tools.ts';
import { getStudioSpec } from '../../shared/registries/studio-registry.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import { createHttpPilotTvPort } from '../../src/mcp/pilot-tv-kernel.ts';
import { McpToolDispatcher } from '../../src/mcp/tool-dispatcher.ts';

function makeCloudConfig(): AppConfig {
  return parseConfig({
    APP_PRODUCT: 'opengame',
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: 'https://cloud.opendesign.test',
    AUTH_MODE: 'oidc',
    PAT_AUTH_ENABLED: 'true',
    OIDC_ISSUER: 'https://idp.example.test',
    OIDC_CLIENT_ID: 'opendesign-cloud',
    SESSION_SECRET: '0'.repeat(32),
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
  });
}

function makeAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    workspaceId: 'ws-e2e-8760',
    userId: 'user-e2e-8760',
    role: 'editor',
    authMode: 'oidc',
    authMethod: 'pilot_turn',
    effectiveWriteAccess: 'writable',
    scopes: ['projects:read', 'projects:write', 'media:generate', 'mcp:tools'],
    pilotTurn: { chatId: 'chat-8760', turnId: 'turn-8760' },
    ...overrides,
  };
}

function buildContract2Harness() {
  const token = 't'.repeat(32);
  const projectId = 'proj-drama-8760';
  const canvasId = 'canvas-drama-8760';
  const revision = '19';

  const nodes: TvCanvasGraphDocument['nodes'] = [
    { id: 'ed_ep1', type: 'editor', position: { x: 1200, y: 100 }, data: { label: 'Episode 1 Final Cut', activeOrderSeq: 5 } },
    { id: 'ed_ep2', type: 'editor', position: { x: 1200, y: 500 }, data: { label: 'Episode 2 Final Cut', activeOrderSeq: 4 } },
    { id: 'ed_lonely', type: 'editor', position: { x: 1200, y: 900 }, data: { label: 'Disconnected Editor' } },
    { id: 'mesh_3d', type: '3d', position: { x: 100, y: 900 }, data: { label: '3D Prop', model: 'tripo-v2' } },
    { id: 'disguised_ed', type: 'editor', position: { x: 300, y: 900 }, data: { label: 'Disguised', model: 'happywan' } },
    { id: 'mismatch_ed', type: 'video', position: { x: 500, y: 900 }, data: { label: 'Mismatch', nodeType: 'editor' } },
    { id: 'dir_plan', type: 'director', position: { x: 50, y: 50 }, data: { label: 'Director Plan' } },
  ];
  const edges: TvCanvasGraphDocument['edges'] = [];

  for (const ep of [1, 2]) {
    const editorId = `ed_ep${ep}`;
    for (let s = 1; s <= 6; s += 1) {
      const imgId = `img_ep${ep}_${s}`;
      const vidId = `vid_ep${ep}_${s}`;
      const audId = `aud_ep${ep}_${s}`;
      nodes.push(
        {
          id: imgId,
          type: 'image',
          data: { label: `KF ${ep}-${s}`, model: 'nano-banana-3', status: 'completed', outputAssets: [{ id: `a-img-${ep}-${s}`, kind: 'image' }] },
        },
        {
          id: vidId,
          type: 'video',
          data: { label: `Shot ${ep}-${s}`, shotIndex: s, model: 'happywan', status: 'completed', outputAssets: [{ id: `a-vid-${ep}-${s}`, kind: 'video' }] },
        },
        {
          id: audId,
          type: 'audio',
          data: { label: `VO ${ep}-${s}`, shotIndex: s, model: 'byteplus-tts', status: 'completed', outputAssets: [{ id: `a-aud-${ep}-${s}`, kind: 'audio' }] },
        },
      );
      edges.push(
        { id: `e-i-${vidId}`, source: imgId, target: vidId, targetHandle: 'first_frame' },
        { id: `e-v-${vidId}`, source: vidId, target: editorId },
        { id: `e-a-${audId}`, source: audId, target: editorId },
      );
    }
  }

  const graph: TvCanvasGraphDocument = { aspectRatio: '9:16', nodes, edges };
  const activeEditorJobs = new Map<string, string>();
  const stitchRequests: TvInternalEditorStitchRequest[] = [];
  const quoteRequests: TvInternalQuotePreviewRequest[] = [];
  let produceRouteHits = 0;
  let stitchRouteHits = 0;
  let jobCounter = 0;

  const tvPort = createHttpPilotTvPort({
    baseUrl: 'http://opentv-internal.test',
    serviceToken: token,
    fetchImpl: async (input, init) => {
      const reqUrl = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url);
      assert.ok(reqUrl.pathname.startsWith(OPENTV_INTERNAL_PREFIX), `Unexpected internal path: ${reqUrl.pathname}`);
      const headers = new Headers(init?.headers);
      assert.equal(headers.get(INTERNAL_SERVICE_TOKEN_HEADER), token);
      const subPath = reqUrl.pathname.slice(OPENTV_INTERNAL_PREFIX.length);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (method === 'GET' && subPath === `/projects/${projectId}/canvas`) {
        return new Response(
          JSON.stringify({
            projectId,
            canvasId,
            name: 'Short Drama 8760',
            revision,
            graph,
            embedPath: `/opentv-app/projects/${projectId}/canvas/${canvasId}?cloud=1&embed=studio`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (method === 'POST' && subPath === `/projects/${projectId}/quotes/preview`) {
        const body = JSON.parse(String(init?.body ?? '{}')) as TvInternalQuotePreviewRequest;
        quoteRequests.push(body);
        const card: TvInternalQuoteCard = {
          quoteId: '2'.repeat(64),
          inputFingerprint: '3'.repeat(64),
          baselineCost: '185169',
          retakeCap: '37033',
          reservedCost: '0',
          confirmed: false,
          canvasId,
          expectedRevision: revision,
          batchId: body.batchId ?? 'stage-default',
          pricedNodeIds: nodes.filter(n => n.type === 'image' || n.type === 'video' || n.type === 'audio').map(n => n.id),
          completedNodeIds: nodes.filter(n => n.type === 'image' || n.type === 'video' || n.type === 'audio').map(n => n.id),
          alreadyCovered: true,
          readyEditorNodeIds: ['ed_ep1', 'ed_ep2'],
        };
        return new Response(JSON.stringify(card), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (method === 'POST' && subPath === `/projects/${projectId}/canvas/stitch`) {
        stitchRouteHits += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as TvInternalEditorStitchRequest;
        stitchRequests.push(body);
        const editorNodeIds = body.nodeIds?.length ? body.nodeIds : body.nodeId ? [body.nodeId] : ['ed_ep1', 'ed_ep2'];
        const jobs = editorNodeIds.map(nodeId => {
          const existing = activeEditorJobs.get(nodeId);
          if (existing) {
            return { jobId: existing, nodeId, status: 'queued', reused: true };
          }
          jobCounter += 1;
          const jobId = `job-stitch-${jobCounter}`;
          activeEditorJobs.set(nodeId, jobId);
          return { jobId, nodeId, status: 'queued', reused: false };
        });
        const runId = `run-${jobCounter}`;
        const resp: TvInternalEditorStitchResponse = {
          jobId: jobs[0].jobId,
          runId,
          executedRunId: runId,
          projectId,
          canvasId: body.canvasId ?? canvasId,
          nodeId: jobs[0].nodeId,
          revision,
          status: 'queued',
          stage: 'stitch',
          zeroCredit: true,
          costCredits: '0',
          editorNodeIds,
          jobIds: jobs.map(j => j.jobId),
          jobs,
          embedPath: `/opentv-app/projects/${projectId}/canvas/${canvasId}?cloud=1&embed=studio`,
        };
        return new Response(JSON.stringify(resp), { status: 202, headers: { 'Content-Type': 'application/json' } });
      }

      if (method === 'POST' && subPath === `/projects/${projectId}/produce`) {
        produceRouteHits += 1;
        return new Response(JSON.stringify({ error: 'UNEXPECTED_PAID_PRODUCE' }), { status: 500 });
      }

      return new Response(JSON.stringify({ error: `UNHANDLED_${method}_${subPath}` }), { status: 404 });
    },
  });

  const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: tvPort });

  return {
    dispatcher,
    projectId,
    canvasId,
    revision,
    activeEditorJobs,
    stitchRequests,
    quoteRequests,
    getProduceRouteHits: () => produceRouteHits,
    getStitchRouteHits: () => stitchRouteHits,
  };
}

describe('OPEND-8760 Unified MCP Kernel + Contract 2 /canvas/stitch + Policy', () => {
  it('resolves all 5 OPEND-8760 trigger paths cleanly at 0 credits without quote deadlock or false billing', async () => {
    const h = buildContract2Harness();
    const auth = makeAuth();

    // Verify studio-registry.ts strict inputSchema accepts stitchOnly=true (additionalProperties: false)
    const stageProduceSchema = getStudioSpec('tv')!.actions.stage_produce.inputSchema;
    assert.doesNotThrow(() =>
      validateInput(stageProduceSchema, { stitchOnly: true, nodeIds: ['ed_ep1', 'ed_ep2'] }),
    );

    // Path 1: Quoting ed_ep1/ed_ep2 -> 0-credit preview, confirmationRequired=false, 0 calls to /quotes/preview
    const path1 = await h.dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: h.projectId,
        action: 'stage_produce',
        params: { dryRun: true, nodeIds: ['ed_ep1', 'ed_ep2'] },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(path1.isError, true, JSON.stringify(path1.structuredContent));
    const p1Body = path1.structuredContent as {
      confirmationRequired: boolean;
      zeroCredit: boolean;
      editorOnly: boolean;
      costCredits: string;
      editorNodeIds: string[];
      advisory: string;
    };
    assert.equal(p1Body.confirmationRequired, false);
    assert.equal(p1Body.zeroCredit, true);
    assert.equal(p1Body.editorOnly, true);
    assert.equal(p1Body.costCredits, '0');
    assert.deepEqual(p1Body.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.match(p1Body.advisory, /subAction="stitch"/);
    assert.equal(h.quoteRequests.length, 0);

    // Disconnected editor preview fails fast with EDITOR_NO_VIDEO_CLIPS instead of false success
    const disconnectedDryRun = await h.dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: h.projectId,
        action: 'stage_produce',
        params: { dryRun: true, nodeId: 'ed_lonely' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(disconnectedDryRun.isError, true);
    assert.equal((disconnectedDryRun.structuredContent?.error as { code?: string })?.code, 'EDITOR_NO_VIDEO_CLIPS');

    // Path 3a: Quoting with empty nodeIds + stage="stitch" -> 0-credit editor preview (NEVER re-quotes 36 paid nodes!)
    const path3Quote = await h.dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: h.projectId,
        action: 'stage_produce',
        params: { dryRun: true, stage: 'stitch', nodeIds: [] },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(path3Quote.isError, true, JSON.stringify(path3Quote.structuredContent));
    assert.equal((path3Quote.structuredContent as { editorOnly?: boolean }).editorOnly, true);
    assert.deepEqual((path3Quote.structuredContent as { editorNodeIds?: string[] }).editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.equal((path3Quote.structuredContent as { costCredits?: string }).costCredits, '0');
    assert.equal(h.quoteRequests.length, 0);

    // Path 3b: Non-stitch empty nodeIds -> explicit ToolInputError hinting subAction="stitch"
    const path3NonStitch = await h.dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: h.projectId,
        action: 'stage_produce',
        params: { dryRun: true, nodeIds: [] },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(path3NonStitch.isError, true);
    assert.match(
      (path3NonStitch.structuredContent?.error as { message?: string } | undefined)?.message ?? '',
      /subAction="stitch"/,
    );

    // Full-canvas quote when all 36 paid nodes are completed appends readyEditorNodeIds stitch hint
    const coveredQuote = await h.dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: h.projectId,
        action: 'stage_produce',
        params: { dryRun: true },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(coveredQuote.isError, true);
    const coveredBody = coveredQuote.structuredContent as {
      alreadyCovered?: boolean;
      confirmationRequired?: boolean;
      readyEditorNodeIds?: string[];
      advisory?: string;
    };
    assert.equal(coveredBody.alreadyCovered, true);
    assert.equal(coveredBody.confirmationRequired, false);
    assert.deepEqual(coveredBody.readyEditorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.match(coveredBody.advisory ?? '', /subAction="stitch"/);

    // Path 5a: Direct dispatch of single ed_ep1 without quoteId, expectedRevision, canvasId, or subAction="stitch"
    const path5Single = await h.dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: h.projectId,
        action: 'stage_produce',
        params: { nodeId: 'ed_ep1' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(path5Single.isError, true, JSON.stringify(path5Single.structuredContent));
    const p5Body = path5Single.structuredContent as unknown as TvInternalEditorStitchResponse & { subAction: string };
    assert.equal(p5Body.subAction, 'stitch');
    assert.equal(p5Body.zeroCredit, true);
    assert.equal(p5Body.costCredits, '0');
    assert.deepEqual(p5Body.editorNodeIds, ['ed_ep1']);
    assert.equal(h.stitchRequests[0]?.nodeId, 'ed_ep1');
    assert.equal(h.stitchRequests[0]?.requestId, undefined, 'Omitted requestId must NOT synthesize a revision-locked ID');
    assert.equal(h.stitchRequests[0]?.expectedRevision, h.revision);

    // Path 5b: Direct multi-editor dispatch nodeIds=['ed_ep1','ed_ep2'] without quoteId (gap in #1802!)
    const path5Multi = await h.dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: h.projectId,
        action: 'stage_produce',
        params: { nodeIds: ['ed_ep1', 'ed_ep2'] },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(path5Multi.isError, true, JSON.stringify(path5Multi.structuredContent));
    const p5MultiBody = path5Multi.structuredContent as unknown as TvInternalEditorStitchResponse;
    assert.deepEqual(p5MultiBody.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.deepEqual(h.stitchRequests[1]?.nodeIds, ['ed_ep1', 'ed_ep2']);
    assert.equal(p5MultiBody.jobs?.find(j => j.nodeId === 'ed_ep1')?.reused, true);
    assert.equal(p5MultiBody.jobs?.find(j => j.nodeId === 'ed_ep2')?.reused, false);

    // Path 2: Direct dispatch via subAction="stitch" & stage alias "final" (omitting nodeIds/canvasId/expectedRevision/quoteId)
    h.activeEditorJobs.clear();
    const path2 = await h.dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: h.projectId,
        action: 'stage_produce',
        params: { stage: 'final' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(path2.isError, true, JSON.stringify(path2.structuredContent));
    const p2Body = path2.structuredContent as unknown as TvInternalEditorStitchResponse;
    assert.equal(p2Body.costCredits, '0');
    assert.deepEqual(p2Body.editorNodeIds, ['ed_ep1', 'ed_ep2']);

    // Path 4: stitchOnly=true works even for writer auth WITHOUT media:generate scope
    h.activeEditorJobs.clear();
    const path4 = await h.dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: h.projectId,
        action: 'stage_produce',
        requestId: 'req-stitch-only-flag',
        params: { stitchOnly: true },
      },
      { auth: makeAuth({ scopes: ['projects:read', 'projects:write', 'mcp:tools'] }), supportsMcpAppsUi: false },
    );
    assert.notEqual(path4.isError, true, JSON.stringify(path4.structuredContent));
    const p4Body = path4.structuredContent as unknown as TvInternalEditorStitchResponse;
    assert.equal(p4Body.costCredits, '0');
    assert.deepEqual(p4Body.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.equal(h.stitchRequests[3]?.requestId, 'req-stitch-only-flag');
    assert.equal(h.getStitchRouteHits(), 4);
    assert.equal(h.getProduceRouteHits(), 0, 'Zero calls to paid /produce across all 5 OPEND-8760 paths');
  });

  it('HARD BILLING & SECURITY GUARD: any billable/mixed/disguised node via MCP stitch hard-fails with QUOTE_CONFIRMATION_REQUIRED and 0 paid/stitch calls', async () => {
    const h = buildContract2Harness();
    const auth = makeAuth();

    const blockedCases: Array<{ label: string; params: Record<string, unknown>; expectedCode: string }> = [
      { label: 'mixed editor + video via subAction=stitch', params: { subAction: 'stitch', nodeIds: ['ed_ep1', 'vid_ep1_1'] }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'mixed editor + image via stitchOnly', params: { stitchOnly: true, nodeIds: ['ed_ep1', 'img_ep1_1'] }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'mixed editor + audio via stage=stitch', params: { stage: 'stitch', nodeIds: ['ed_ep1', 'aud_ep1_1'] }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'single 3d node via subAction=stitch', params: { subAction: 'stitch', nodeId: 'mesh_3d' }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'single video node via subAction=stitch', params: { subAction: 'stitch', nodeId: 'vid_ep1_1' }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'single video node without quoteId', params: { nodeId: 'vid_ep1_1' }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'disguised editor with data.model via stage=final', params: { stage: 'final', nodeId: 'disguised_ed' }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'type/data.nodeType mismatch via subAction=stitch', params: { subAction: 'stitch', nodeId: 'mismatch_ed' }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'retake without quoteId', params: { subAction: 'retake', nodeId: 'ed_ep1' }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'retake combined with stitchOnly without quoteId', params: { subAction: 'retake', stitchOnly: true, nodeId: 'ed_ep1' }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'bare execute without quoteId', params: { subAction: 'execute' }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'autoConfirm bypass attempt on stitch', params: { subAction: 'stitch', autoConfirm: true }, expectedCode: 'TV_CONFIRMATION_BYPASS_FORBIDDEN' },
      { label: 'non-editor director node via subAction=stitch', params: { subAction: 'stitch', nodeId: 'dir_plan' }, expectedCode: 'INVALID_STITCH_TARGET' },
      { label: 'stale expectedRevision on stitch', params: { subAction: 'stitch', expectedRevision: '18' }, expectedCode: 'REVISION_CONFLICT' },
    ];

    for (const tc of blockedCases) {
      const res = await h.dispatcher.dispatch(
        'opendesign_studio_action',
        {
          studio: 'tv',
          projectId: h.projectId,
          action: 'stage_produce',
          params: tc.params,
        },
        { auth, supportsMcpAppsUi: false },
      );
      assert.equal(res.isError, true, `${tc.label} must fail`);
      const errCode = (res.structuredContent?.error as { code?: string })?.code;
      assert.equal(errCode, tc.expectedCode, `${tc.label} expected ${tc.expectedCode}, got ${errCode}`);
    }

    // Read-only workspace cannot trigger stitch
    const roRes = await h.dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: h.projectId,
        action: 'stage_produce',
        params: { subAction: 'stitch', nodeId: 'ed_ep1' },
      },
      { auth: makeAuth({ effectiveWriteAccess: 'read_only' }), supportsMcpAppsUi: false },
    );
    assert.equal(roRes.isError, true);

    assert.equal(h.getProduceRouteHits(), 0, 'Paid /produce route must be called 0 times');
    assert.equal(h.getStitchRouteHits(), 0, 'Internal /canvas/stitch route must be called 0 times for all MCP-rejected calls');
  });

  it('PR #1811 [P2]: dryRun=true with explicit stitch intent strictly rejects billable/mixed/disguised targets (0 previewQuote calls) while preserving non-stitch mixed quotes', async () => {
    const h = buildContract2Harness();
    const auth = makeAuth();

    const blockedDryRunStitchCases: Array<{ label: string; params: Record<string, unknown>; expectedCode: string }> = [
      { label: 'dryRun + subAction=stitch + mixed editor/video', params: { dryRun: true, subAction: 'stitch', nodeIds: ['ed_ep1', 'vid_ep1_1'] }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'dryRun + stage=stitch + single video', params: { dryRun: true, stage: 'stitch', nodeId: 'vid_ep1_1' }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'dryRun + stitchOnly=true + disguised model editor', params: { dryRun: true, stitchOnly: true, nodeId: 'disguised_ed' }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'dryRun + stage=final + type/nodeType mismatch', params: { dryRun: true, stage: 'final', nodeId: 'mismatch_ed' }, expectedCode: 'QUOTE_CONFIRMATION_REQUIRED' },
      { label: 'dryRun + subAction=stitch + structural director node', params: { dryRun: true, subAction: 'stitch', nodeId: 'dir_plan' }, expectedCode: 'INVALID_STITCH_TARGET' },
      { label: 'dryRun + subAction=stitch + missing node', params: { dryRun: true, subAction: 'stitch', nodeId: 'ed_missing' }, expectedCode: 'EDITOR_NODE_NOT_FOUND' },
    ];

    for (const tc of blockedDryRunStitchCases) {
      const res = await h.dispatcher.dispatch(
        'opendesign_studio_action',
        {
          studio: 'tv',
          projectId: h.projectId,
          action: 'stage_produce',
          params: tc.params,
        },
        { auth, supportsMcpAppsUi: false },
      );
      assert.equal(res.isError, true, `${tc.label} must fail`);
      const errCode = (res.structuredContent?.error as { code?: string })?.code;
      assert.equal(errCode, tc.expectedCode, `${tc.label} expected ${tc.expectedCode}, got ${errCode}`);
    }
    assert.equal(h.quoteRequests.length, 0, 'Explicit stitch-intent dryRun rejections must make 0 calls to /quotes/preview');

    // Normal non-stitch dryRun with mixed editor + paid video STILL calls /quotes/preview normally!
    const normalMixed = await h.dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: h.projectId,
        action: 'stage_produce',
        params: { dryRun: true, nodeIds: ['ed_ep1', 'vid_ep1_1'] },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(normalMixed.isError, true);
    assert.equal(h.quoteRequests.length, 1, 'Normal non-stitch mixed dryRun must still route to /quotes/preview');

    // PR #1811 [P2]: dryRun=true with subAction="stitch" + conflicting non-stitch stage (e.g. "production")
    // MUST let explicit stitch intent override stage and route to 0-credit stitch preview (0 /quotes/preview calls).
    const conflictingStage = await h.dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: h.projectId,
        action: 'stage_produce',
        params: { dryRun: true, subAction: 'stitch', stage: 'production' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(conflictingStage.isError, true, 'subAction=stitch + stage=production dryRun should succeed as 0-credit stitch preview');
    assert.equal(conflictingStage.structuredContent?.confirmationRequired, false);
    assert.equal(conflictingStage.structuredContent?.editorOnly, true);
    assert.equal(conflictingStage.structuredContent?.costCredits, '0');
    assert.deepEqual(conflictingStage.structuredContent?.editorNodeIds, ['ed_ep1', 'ed_ep2']);
    assert.equal(h.quoteRequests.length, 1, 'subAction=stitch + stage=production dryRun must make 0 additional /quotes/preview calls');
  });

  it('aligns tv-policy post-402 circuit breaker to permit 0-credit stitch without quoteId while still blocking paid stage_produce', () => {
    for (const params of [
      { subAction: 'stitch' },
      { stage: 'stitch' },
      { stage: 'final' },
      { stage: 'edit' },
      { stage: 'assembly' },
      { stitchOnly: true },
    ]) {
      assert.deepEqual(
        isForbiddenPost402TvToolCall('opendesign_studio_action', {
          studio: 'tv',
          action: 'stage_produce',
          params,
        }),
        { forbidden: false },
        `0-credit stitch (${JSON.stringify(params)}) must be permitted after 402`,
      );
    }

    for (const params of [
      { subAction: 'execute', quoteId: 'q-1' },
      { subAction: 'stitch', quoteId: 'q-1' },
      { subAction: 'retake', targetNodeId: 'vid_1' },
      { subAction: 'retake', stitchOnly: true },
      { stage: 'retake', stitchOnly: true },
      { stage: 'production' },
    ]) {
      assert.deepEqual(
        isForbiddenPost402TvToolCall('opendesign_studio_action', {
          studio: 'tv',
          action: 'stage_produce',
          params,
        }),
        { forbidden: true, reason: 'paid_stage_produce_after_402' },
        `Paid stage_produce (${JSON.stringify(params)}) must remain blocked after 402`,
      );
    }
  });
});
