import { createHash } from 'node:crypto';
import { builtAdaptationCanvas } from '../../gateway/pilot/tv-adaptation.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type {
  TvCanvasGraphDocument,
  TvInternalCanvasRecord,
  TvInternalInteractiveStoryGraph,
  TvInternalJobRecord,
  TvInternalProduceRequest,
  TvInternalQuoteCard,
  TvInternalQuotePreviewRequest,
} from '../../packages/opentv-contracts/index.ts';
import {
  OPENDESIGN_KERNEL_TOOLS,
  evaluateKernelGates,
  getKernelTool,
  kernelInstructions,
  kernelToolAnnotations,
} from '../../shared/opendesign-kernel-tools.ts';
import { requiresPlatformResolver } from '../../packages/opentv-shared/remake-link.ts';
import { validateInput } from '../../shared/phase1-tools.ts';
import {
  STUDIO_SPECS,
  TV_ADVANCED_ACTION_IDS,
  TV_ADVANCED_ACTIONS_ENV,
  describeStudio,
  getStudioSpec,
  resolveTvAdvancedCapabilities,
  summarizeStudioSpecs,
} from '../../shared/registries/studio-registry.ts';
import { KERNEL_GATE_LIMITS } from '../../shared/registries/types.ts';
import {
  TV_CANVAS_SUMMARY_MAX_BYTES,
  buildCompactTvCanvasSummary,
  inspectTvReferenceUrl,
  isTvAdaptPlatformHost,
} from '../../shared/tv-capabilities.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import {
  LEGACY_CHATTY_TV_TOOL_NAMES,
  canonicalQuoteNodeScope,
  computeTvQuoteFingerprint,
  createHttpPilotTvPort,
  dispatchPilotTvTool,
  mapInternalTvError,
  parseQuoteNodeScopeIds,
  tvActorFromAuth,
  type PilotTvActor,
  type PilotTvPort,
} from '../../gateway/pilot/pilot-tv-kernel.ts';
import { classifyMcpToolError } from '../../src/mcp/tool-timeout.ts';
import { PILOT_TURN_TOOL_NAMES, pilotTurnTools } from '../../src/mcp/pilot-turn-tools.ts';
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

function makePilotAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    workspaceId: 'ws-tv-1',
    userId: 'user-tv-1',
    role: 'editor',
    authMode: 'oidc',
    authMethod: 'pilot_turn',
    effectiveWriteAccess: 'writable',
    scopes: [
      'projects:read',
      'projects:write',
      'assets:read',
      'assets:write',
      'media:generate',
      'exports:write',
      'mcp:tools',
    ],
    pilotTurn: { chatId: 'chat-tv-1', turnId: 'og-turn:chat-tv-1:turn-tv-1' },
    ...overrides,
  };
}

function sampleCanvasGraph(): TvCanvasGraphDocument {
  return {
    aspectRatio: '9:16',
    maxDurationSec: 30,
    nodes: [
      { id: 'script-1', type: 'script', data: { label: 'Opening Beat', prompt: 'Rainy neon alley opening' } },
      { id: 'img-hero', type: 'image', data: { label: 'Hero Keyframe', prompt: 'Cyberpunk detective in rain', aspectRatio: '9:16', model: 'nano-banana-3' } },
      { id: 'vid-shot1', type: 'video', data: { label: 'Shot 1', mode: 'image-to-video', prompt: 'Slow push-in', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
      { id: 'ed-final', type: 'editor', data: { label: 'Final Cut', aspectRatio: '9:16' } },
    ],
    edges: [
      { id: 'e1', source: 'script-1', target: 'img-hero' },
      { id: 'e2', source: 'img-hero', target: 'vid-shot1', targetHandle: 'first_frame' },
      { id: 'e3', source: 'vid-shot1', target: 'ed-final' },
    ],
  };
}

function createMockTvPort(initialGraph: TvCanvasGraphDocument = sampleCanvasGraph()) {
  const calls = {
    createProject: 0,
    updateProjectMeta: 0,
    listTemplates: 0,
    authorCanvas: 0,
    previewQuote: 0,
    getQuoteStatus: 0,
    executeStageProduce: 0,
    adaptDrama: 0,
    sculta3d: 0,
    interactiveStory: 0,
    getInteractiveStory: 0,
    listInteractiveStories: 0,
    cancelJob: 0,
  };
  let lastCreateInput: Record<string, unknown> | undefined;
  let lastUpdateMetaInput: Record<string, unknown> | undefined;
  let lastGetCanvasInput: { projectId: string; canvasId?: string } | undefined;
  let lastProduceInput: TvInternalProduceRequest | undefined;
  let canvas: TvInternalCanvasRecord = {
    projectId: 'tv-proj-1',
    canvasId: 'canvas-1',
    name: 'Neon Rain Ep 1',
    revision: '3',
    aspectRatio: '9:16',
    graph: structuredClone(initialGraph),
    embedPath: '/opentv-app/projects/tv-proj-1/canvas/canvas-1?cloud=1&embed=studio',
  };
  const quotes = new Map<string, TvInternalQuoteCard>();
  let story: TvInternalInteractiveStoryGraph = {
    id: 'story-1',
    projectId: 'tv-proj-1',
    title: 'Neon Fork',
    startNodeId: 's1',
    nodes: [
      { id: 's1', role: 'start', choices: [{ id: 'c1', targetNodeId: 'e1' }] },
      { id: 'e1', role: 'ending', ending: { id: 'end-1', title: 'Dawn', kind: 'good' } },
    ],
  };
  const jobs = new Map<string, TvInternalJobRecord>([
    ['job-1', { jobId: 'job-1', runId: 'run-1', projectId: 'tv-proj-1', canvasId: 'canvas-1', nodeId: 'vid-shot1', status: 'queued' }],
  ]);

  const port: PilotTvPort = {
    async listProjects() {
      return {
        projects: [
          {
            projectId: canvas.projectId,
            canvasId: canvas.canvasId,
            name: canvas.name,
            revision: canvas.revision,
            aspectRatio: canvas.aspectRatio,
            nodeCount: canvas.graph.nodes.length,
            edgeCount: canvas.graph.edges.length,
            embedPath: canvas.embedPath,
          },
        ],
        nextCursor: null,
      };
    },
    async getCanvas(_actor, input) {
      lastGetCanvasInput = structuredClone(input);
      return structuredClone({ ...canvas, projectId: input.projectId, ...(input.canvasId ? { canvasId: input.canvasId } : {}) });
    },
    async createProject(_actor, input) {
      calls.createProject += 1;
      lastCreateInput = structuredClone(input);
      return {
        projectId: 'tv-proj-new',
        canvasId: 'canvas-new',
        name: input.name,
        revision: '1',
        embedPath: '/opentv-app/projects/tv-proj-new/canvas/canvas-new?cloud=1&embed=studio',
      };
    },
    async updateProjectMeta(_actor, input) {
      calls.updateProjectMeta += 1;
      lastUpdateMetaInput = structuredClone(input);
      if (input.title) canvas.name = input.title;
      if (input.aspectRatio) canvas.aspectRatio = input.aspectRatio;
      return {
        projectId: input.projectId,
        name: canvas.name,
        aspectRatio: canvas.aspectRatio,
      };
    },
    async listTemplates(_actor, query) {
      calls.listTemplates += 1;
      const all = [
        {
          id: 'tpl-short-drama-9x16',
          kind: 'workflow' as const,
          name: 'Urban Suspense Short Drama',
          description: '9:16 vertical short drama starter workflow',
          category: 'short-drama',
          aspectRatio: '9:16',
          tags: ['short-drama', 'vertical'],
          nodeCount: 12,
        },
        {
          id: 'tpl-comic-changan-16x9',
          kind: 'workflow' as const,
          name: 'Changan Motion Comic',
          description: '16:9 stylized guofeng motion comic workflow',
          category: 'comic-drama',
          aspectRatio: '16:9',
          tags: ['comic', 'guofeng'],
          nodeCount: 10,
        },
      ];
      const q = query?.query?.trim().toLowerCase();
      return {
        templates: q
          ? all.filter(item => `${item.id} ${item.name} ${item.description} ${item.category}`.toLowerCase().includes(q))
          : all,
      };
    },
    async authorCanvas(_actor, input) {
      calls.authorCanvas += 1;
      if (input.graph) {
        canvas = {
          ...canvas,
          revision: String(Number(canvas.revision) + 1),
          graph: structuredClone(input.graph),
        };
      } else {
        canvas = {
          ...canvas,
          revision: String(Number(canvas.revision) + 1),
        };
      }
      return {
        requestId: input.requestId,
        projectId: input.projectId,
        canvasId: input.canvasId ?? canvas.canvasId,
        revision: canvas.revision,
        nodeCount: canvas.graph.nodes.length,
        edgeCount: canvas.graph.edges.length,
        embedPath: canvas.embedPath,
        graph: structuredClone(canvas.graph),
      };
    },
    async previewQuote(_actor, input: TvInternalQuotePreviewRequest) {
      calls.previewQuote += 1;
      const allPricedIds = canvas.graph.nodes
        .filter(n => ['image', 'video', 'audio'].includes(String(n.type ?? '').toLowerCase()))
        .map(n => n.id);
      const effectiveNodeScope = canonicalQuoteNodeScope(input.nodeId, input.nodeIds, allPricedIds);
      const pricedNodeIds = input.nodeId
        ? [input.nodeId]
        : input.nodeIds?.length
          ? [...new Set(input.nodeIds)].sort()
          : allPricedIds;
      const baseline = input.stage === 'retake' && input.nodeId === 'vid-shot1' ? 15n : 100n;
      const fp = computeTvQuoteFingerprint({
        projectId: input.projectId,
        canvasId: input.canvasId,
        expectedRevision: input.expectedRevision,
        batchId: input.batchId,
        nodeId: effectiveNodeScope,
        graph: canvas.graph,
        ...(typeof canvas.rawGraphText === 'string' ? { rawGraphText: canvas.rawGraphText } : {}),
      });
      const scopedIds = parseQuoteNodeScopeIds(effectiveNodeScope);
      const card: TvInternalQuoteCard = {
        quoteId: `${fp}sig1234`,
        inputFingerprint: fp,
        baselineCost: String(baseline),
        retakeCap: String(baseline / 5n),
        reservedCost: '0',
        confirmed: false,
        canvasId: input.canvasId,
        expectedRevision: input.expectedRevision,
        batchId: input.batchId,
        ...(scopedIds && scopedIds.length === 1 ? { nodeId: scopedIds[0] } : {}),
        ...(scopedIds && scopedIds.length > 1 ? { nodeIds: scopedIds } : {}),
        pricedNodeIds,
      };
      return card;
    },
    async getQuoteStatus(_actor, input) {
      calls.getQuoteStatus += 1;
      return quotes.get(input.quoteId) ?? null;
    },
    async executeStageProduce(_actor, input: TvInternalProduceRequest) {
      calls.executeStageProduce += 1;
      lastProduceInput = structuredClone(input);
      return {
        executedRunId: `run-${input.requestId}`,
        quoteId: input.quoteId,
        projectId: input.projectId,
        canvasId: input.canvasId,
        revision: input.expectedRevision,
        stage: input.stage,
        jobIds: ['job-exec-1'],
        ...(input.stage === 'retake' ? { retake: true } : {}),
      };
    },
    async adaptDrama(_actor, input) {
      calls.adaptDrama += 1;
      return { analysisId: 'an-1', status: 'queued', received: input.subAction };
    },
    async sculta3d(_actor, input) {
      calls.sculta3d += 1;
      return { ok: true, zeroGpu: true, subAction: input.subAction };
    },
    async interactiveStory(_actor, input) {
      calls.interactiveStory += 1;
      return { ok: true, saved: true, storyId: story.id, subAction: input.subAction, story: structuredClone(story) };
    },
    async getInteractiveStory() {
      calls.getInteractiveStory += 1;
      return structuredClone(story);
    },
    async listInteractiveStories() {
      calls.listInteractiveStories += 1;
      return { stories: [structuredClone(story)] };
    },
    async listJobs() {
      return { jobs: [...jobs.values()] };
    },
    async getJob(_actor, input) {
      return jobs.get(input.jobId) ?? null;
    },
    async cancelJob(_actor, input) {
      calls.cancelJob += 1;
      const existing = jobs.get(input.jobId)!;
      const updated = { ...existing, status: 'cancelled' };
      jobs.set(input.jobId, updated);
      return updated;
    },
  };

  return {
    port,
    calls,
    quotes,
    getCanvas: () => canvas,
    setCanvas: (next: TvInternalCanvasRecord) => {
      canvas = next;
    },
    setStory: (next: TvInternalInteractiveStoryGraph) => {
      story = next;
    },
    getLastCreateInput() {
      return lastCreateInput;
    },
    getLastUpdateMetaInput() {
      return lastUpdateMetaInput;
    },
    getLastGetCanvasInput() {
      return lastGetCanvasInput;
    },
    getLastProduceInput() {
      return lastProduceInput;
    },
  };
}

describe('TV Studio 15-Core Kernel Contract, Registry & Coupled Feature Flag', () => {
  it('keeps base tool count strictly <= 15, zero oneOf, +10% budget limits, and intact Game/Design/Motion schemas', () => {
    assert.equal(OPENDESIGN_KERNEL_TOOLS.length, 15);
    assert.equal(KERNEL_GATE_LIMITS.maxBaseTools, 15);
    assert.equal(KERNEL_GATE_LIMITS.maxTotalPayloadBytes, 31540);
    assert.equal(KERNEL_GATE_LIMITS.maxSingleToolBytes, 5000);

    const gates = evaluateKernelGates(OPENDESIGN_KERNEL_TOOLS, kernelInstructions());
    assert.equal(gates.ok, true, JSON.stringify(gates.violations));
    assert.equal(gates.baseToolCount, 15);
    assert.ok(gates.totalPayloadBytes < 28_672, `Kernel v2 payload (${gates.totalPayloadBytes} B) must remain strictly < 28,672 B`);
    assert.ok(gates.maxSingleToolBytes <= 5000);

    // Shared OPENDESIGN_KERNEL_TOOLS schema accepts numeric TV revisions ("3") AND 64-hex revisions without oneOf
    const studioActionSchema = getKernelTool('opendesign_studio_action')!.inputSchema;
    assert.doesNotThrow(() =>
      validateInput(studioActionSchema, {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'canvas_author',
        requestId: 'req-num-rev',
        params: { expectedRevision: '3', operations: [{ op: 'delete_node', nodeId: 'n1' }] },
      }),
    );
    assert.doesNotThrow(() =>
      validateInput(studioActionSchema, {
        studio: 'motion',
        projectId: 'm-proj-1',
        action: 'canvas',
        requestId: 'req-hex-rev',
        params: { expectedRevision: 'a'.repeat(64) },
      }),
    );

    // Pilot turn surface keeps strictly 11 workspace tools and NEVER exposes legacy 12 chatty tv_* tools.
    const pilotTools = pilotTurnTools();
    assert.equal(pilotTools.length, 11);
    const pilotGates = evaluateKernelGates(pilotTools);
    assert.equal(pilotGates.ok, true, JSON.stringify(pilotGates.violations));
    for (const legacyTv of LEGACY_CHATTY_TV_TOOL_NAMES) {
      assert.equal(PILOT_TURN_TOOL_NAMES.has(legacyTv), false, `Legacy tool ${legacyTv} must not be exposed`);
      assert.equal(OPENDESIGN_KERNEL_TOOLS.some(t => t.name === legacyTv), false);
    }

    // Verify studio: 'tv' is accepted across all 8 required base tools.
    for (const toolName of [
      'opendesign_project_read',
      'opendesign_project_write',
      'opendesign_studio_action',
      'opendesign_verify',
      'opendesign_job_read',
      'opendesign_job_write',
      'opendesign_present',
    ]) {
      const def = OPENDESIGN_KERNEL_TOOLS.find(t => t.name === toolName)!;
      const studioEnum = ((def.inputSchema.properties as Record<string, { enum?: string[] }>).studio)?.enum ?? [];
      assert.ok(studioEnum.includes('tv'), `${toolName} must include studio="tv"`);
      assert.ok(studioEnum.includes('game') && studioEnum.includes('design') && studioEnum.includes('motion'));
    }
  });

  it('registers tvStudioSpec with exact 6 actions, 2 read-only verifiers, honest create/projectWrite surface, and SSOT APP_TV_ADVANCED_ACTIONS flag', () => {
    assert.deepEqual(STUDIO_SPECS.map(s => s.id), ['game', 'design', 'motion', 'tv']);
    const tvSpec = getStudioSpec('tv');
    assert.ok(tvSpec);
    assert.deepEqual(Object.keys(tvSpec.actions), [
      'canvas_author',
      'bind_node_asset',
      'stage_produce',
      'adapt_drama',
      'sculta_3d',
      'interactive_story',
    ]);
    assert.deepEqual(Object.keys(tvSpec.verifiers), ['canvas_audit', 'interactive_audit']);
    assert.equal(tvSpec.verifiers.canvas_audit.readOnly, true);
    assert.equal(tvSpec.verifiers.interactive_audit.readOnly, true);
    assert.deepEqual(tvSpec.projectWriteActions, ['create', 'update_meta']);

    // TV createConfigSchema advertises templateId and interactive_story aspectRatio excludes 1:1
    const tvCreateProps = (tvSpec.createConfigSchema.properties as Record<string, unknown>);
    assert.equal('templateId' in tvCreateProps, true, 'TV createConfigSchema must advertise supported templateId');
    const interactiveArEnum = (
      (tvSpec.actions.interactive_story.inputSchema.properties as Record<string, { enum?: string[] }>).aspectRatio
    )?.enum;
    assert.deepEqual(interactiveArEnum, ['9:16', '16:9']);

    // Default when unset aligns with cloudFeatures (Sculta3D: false)
    assert.equal(TV_ADVANCED_ACTIONS_ENV, 'APP_TV_ADVANCED_ACTIONS');
    const unsetCaps = resolveTvAdvancedCapabilities({});
    assert.equal(unsetCaps.allEnabled, false);
    assert.deepEqual(unsetCaps.enabled, ['adapt_drama', 'interactive_story']);
    assert.deepEqual(unsetCaps.disabled, ['sculta_3d']);
    assert.equal(resolveTvAdvancedCapabilities({ [TV_ADVANCED_ACTIONS_ENV]: 'all' }).allEnabled, true);
    assert.deepEqual(resolveTvAdvancedCapabilities({ [TV_ADVANCED_ACTIONS_ENV]: 'all' }).enabled, [...TV_ADVANCED_ACTION_IDS]);

    // All disabled when '0'/'false'/'off'/'none'
    const allOff = resolveTvAdvancedCapabilities({ [TV_ADVANCED_ACTIONS_ENV]: '0' });
    assert.equal(allOff.allEnabled, false);
    assert.deepEqual(allOff.enabled, []);
    assert.deepEqual(allOff.disabled, ['adapt_drama', 'sculta_3d', 'interactive_story']);

    // Subset parsing
    const subset = resolveTvAdvancedCapabilities({ [TV_ADVANCED_ACTIONS_ENV]: 'adapt_drama, interactive_story' });
    assert.deepEqual(subset.enabled, ['adapt_drama', 'interactive_story']);
    assert.deepEqual(subset.disabled, ['sculta_3d']);

    // summarizeStudioSpecs & describeStudio reflect flag state cleanly
    const offSummary = summarizeStudioSpecs({ [TV_ADVANCED_ACTIONS_ENV]: 'false' }).find(s => s.id === 'tv')!;
    assert.deepEqual(offSummary.actions, ['canvas_author', 'bind_node_asset', 'stage_produce']);
    assert.deepEqual(offSummary.disabledActions, ['adapt_drama', 'sculta_3d', 'interactive_story']);

    const described = describeStudio('tv', { [TV_ADVANCED_ACTIONS_ENV]: 'sculta_3d' })!;
    const scultaMeta = described.actions.find(a => a.id === 'sculta_3d') as { enabled?: boolean; featureFlag?: string };
    const adaptMeta = described.actions.find(a => a.id === 'adapt_drama') as { enabled?: boolean };
    assert.equal(scultaMeta.featureFlag, TV_ADVANCED_ACTIONS_ENV);
    assert.equal(scultaMeta.enabled, true);
    assert.equal(adaptMeta.enabled, false);

    // Annotations mark stage_produce dryRun/quote as read-only and paid execution as destructive
    assert.equal(
      kernelToolAnnotations('opendesign_studio_action', { studio: 'tv', action: 'stage_produce', params: { dryRun: true } })?.readOnlyHint,
      true,
    );
    assert.equal(
      kernelToolAnnotations('opendesign_studio_action', { studio: 'tv', action: 'stage_produce', params: { subAction: 'quote' } })?.readOnlyHint,
      true,
    );
    assert.equal(
      kernelToolAnnotations('opendesign_studio_action', { studio: 'tv', action: 'stage_produce', params: { subAction: 'execute', quoteId: 'q1' } })?.readOnlyHint,
      false,
    );
  });

  it('clamps Compact Turn Canvas Summary strictly to <= 250 UTF-8 bytes even with huge multibyte inputs', () => {
    const huge = buildCompactTvCanvasSummary({
      projectId: '超级长的项目标识-'.repeat(20),
      canvasId: '画布编号-'.repeat(20),
      revision: '999999999999',
      aspectRatio: '9:16',
      stage: 'production',
      nodeCount: 48,
      edgeCount: 64,
      readyCount: 12,
      pendingQuoteId: 'q-'.repeat(30),
      activeJobs: 5,
    });
    assert.ok(huge.byteLength <= TV_CANVAS_SUMMARY_MAX_BYTES, `Expected <= 250 bytes, got ${huge.byteLength}`);
    assert.equal(Buffer.byteLength(huge.summaryText, 'utf8'), huge.byteLength);
  });
});

describe('Cloud TV Kernel Bridge: Read Projections, Safety & Billing Redlines', () => {
  it('serves <=250B compact summary and 1-hop neighborhood reads without dumping full canvas JSON, and rejects legacy tv_* tools', async () => {
    const mock = createMockTvPort();
    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: mock.port });
    const auth = makePilotAuth();

    // Legacy 12 chatty tv_* tools MUST return 404 on SuperAgent Pilot turns
    for (const legacyTool of LEGACY_CHATTY_TV_TOOL_NAMES) {
      const res = await dispatcher.dispatch(legacyTool, {}, { auth, supportsMcpAppsUi: false });
      assert.equal(res.isError, true, `${legacyTool} must fail`);
      assert.equal((res.structuredContent?.error as { status?: number })?.status, 404);
    }

    // Summary read without nodeId
    const summaryRes = await dispatcher.dispatch(
      'opendesign_project_read',
      { action: 'get', studio: 'tv', projectId: 'tv-proj-1' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(summaryRes.isError, true, JSON.stringify(summaryRes.structuredContent));
    const summaryBody = summaryRes.structuredContent as Record<string, any>;
    assert.equal(summaryBody.view, 'summary');
    assert.ok(Buffer.byteLength(summaryBody.compactSummary, 'utf8') <= 250);
    assert.equal(summaryBody.graph, undefined, 'Summary read must not dump full raw graph JSON');
    assert.equal(summaryBody.nodeIndex.length, 4);

    // 1-hop neighborhood read for `img-hero`: direct upstream is `script-1`, direct downstream is `vid-shot1`,
    // and 2-hop node `ed-final` MUST be excluded!
    const hopRes = await dispatcher.dispatch(
      'opendesign_project_read',
      { action: 'get', studio: 'tv', projectId: 'tv-proj-1', nodeId: 'img-hero' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(hopRes.isError, true, JSON.stringify(hopRes.structuredContent));
    const hopBody = hopRes.structuredContent as Record<string, any>;
    assert.equal(hopBody.view, 'one_hop');
    assert.equal(hopBody.targetNode.id, 'img-hero');
    assert.equal(hopBody.upstreamEdges.length, 1);
    assert.equal(hopBody.downstreamEdges.length, 1);
    const neighborIds = (hopBody.neighbors as Array<{ id: string }>).map(n => n.id).sort();
    assert.deepEqual(neighborIds, ['script-1', 'vid-shot1']);
    assert.equal(neighborIds.includes('ed-final'), false, '2-hop nodes must not appear in 1-hop read');
    assert.ok(Buffer.byteLength(hopBody.compactSummary, 'utf8') <= 250);

    // opendesign_present returns Studio-compatible TV canvas web artifact
    const presentRes = await dispatcher.dispatch(
      'opendesign_present',
      { target: 'artifact', studio: 'tv', projectId: 'tv-proj-1' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(presentRes.isError, true, JSON.stringify(presentRes.structuredContent));
    const presentBody = presentRes.structuredContent as Record<string, any>;
    assert.equal(presentBody.artifact.kind, 'web');
    assert.match(presentBody.artifact.url, /\/opentv-app\/projects\/tv-proj-1\/canvas\/canvas-1\?cloud=1&embed=studio$/);
  });

  it('HARD GUARD: canvas_author rejects AI-generated media output slots with 0 backend/paid calls, while allowing prompts and user-uploaded reference assets', async () => {
    const mock = createMockTvPort();
    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: mock.port });
    const auth = makePilotAuth();

    const forbiddenPayloads = [
      { graph: { nodes: [{ id: 'img-1', type: 'image', data: { prompt: 'hero', outputUrl: 'https://cdn.example/fake.png' } }], edges: [] } },
      { graph: { nodes: [{ id: 'vid-1', type: 'video', data: { prompt: 'shot', outputAssets: [{ id: 'a1', kind: 'video' }] } }], edges: [] } },
      { graph: { nodes: [{ id: 'vid-2', type: 'video', data: { prompt: 'shot', takeHistory: [{ id: 'take-1', outputAssets: [{ id: 'a1', kind: 'video' }] }] } }], edges: [] } },
      { graph: { nodes: [{ id: 'vid-takes', type: 'video', data: { prompt: 'shot', takes: [] } }], edges: [] } },
      { graph: { nodes: [{ id: 'vid-3', type: 'video', data: { prompt: 'shot', activeTakeIndex: 0, lastJobId: 'job-fake', lastCostUsd: 0.42 } }], edges: [] } },
      { graph: { nodes: [{ id: 'scr-1', type: 'script', data: { prompt: 'scene', outputText: 'forged output text' } }], edges: [] } },
      { graph: { nodes: [{ id: 'vid-4', type: 'video', data: { prompt: 'shot', meta: { history: [{ outputAssets: [{ id: 'nested-a1' }] }] } } }], edges: [] } },
      { operations: [{ op: 'update_node', nodeId: 'img-hero', data: { status: 'completed' } }] },
      { operations: [{ op: 'update_node', nodeId: 'img-hero', data: { takes: [] } }] },
      { operations: [{ op: 'update_node', nodeId: 'img-hero', data: { activeTakeId: 'take-forged' } }] },
      { operations: [{ op: 'add_node', node: { id: 'aud-1', type: 'audio', data: { audioUrl: 'https://cdn.example/fake.mp3' } } }] },
    ];

    for (const badPayload of forbiddenPayloads) {
      const res = await dispatcher.dispatch(
        'opendesign_studio_action',
        {
          studio: 'tv',
          projectId: 'tv-proj-1',
          action: 'canvas_author',
          requestId: 'req-bad-output',
          params: { expectedRevision: '3', ...badPayload },
        },
        { auth, supportsMcpAppsUi: false },
      );
      assert.equal(res.isError, true, `Expected forbidden output slot write to fail: ${JSON.stringify(badPayload)}`);
      assert.equal((res.structuredContent?.error as { code?: string })?.code, 'TV_OUTPUT_SLOT_WRITE_FORBIDDEN');
    }

    // Zero backend authoring or paid production calls occurred!
    assert.equal(mock.calls.authorCanvas, 0);
    assert.equal(mock.calls.executeStageProduce, 0);

    // Allowed authoring: structure, prompts, edges, and user-uploaded reference assets succeed cleanly!
    const validRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'canvas_author',
        requestId: 'req-good-author',
        params: {
          expectedRevision: '3',
          graph: {
            ...sampleCanvasGraph(),
            nodes: [
              ...sampleCanvasGraph().nodes,
              {
                id: 'img-ref',
                type: 'image',
                data: {
                  label: 'Uploaded Character Ref',
                  prompt: 'Maintain costume continuity',
                  aspectRatio: '9:16',
                  referenceAssets: [{ assetId: 'asset-upload-1', source: 'upload' }],
                  uploadedAssetIds: ['asset-upload-1'],
                },
              },
            ],
          },
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(validRes.isError, true, JSON.stringify(validRes.structuredContent));
    assert.equal(mock.calls.authorCanvas, 1);
    assert.equal(mock.calls.executeStageProduce, 0);

    // Strict per-studio revision format: TV rejects 64-hex expectedRevision; top-level canvasId works on canvas_audit
    const badHexRevRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'canvas_author',
        requestId: 'req-bad-hex-rev',
        params: { expectedRevision: 'a'.repeat(64), graph: sampleCanvasGraph() },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(badHexRevRes.isError, true);
    assert.equal(mock.calls.authorCanvas, 1);

    const topCanvasAudit = await dispatcher.dispatch(
      'opendesign_verify',
      { studio: 'tv', projectId: 'tv-proj-1', canvasId: 'canvas-top-level', verifier: 'canvas_audit' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(topCanvasAudit.isError, true, JSON.stringify(topCanvasAudit.structuredContent));
    assert.equal(mock.getLastGetCanvasInput()?.canvasId, 'canvas-top-level');

    // Honest project_write surface: create forwards scenario & referenceUrl, rejects templateId, and unsupported actions return 400 UNSUPPORTED_ACTION
    const createOk = await dispatcher.dispatch(
      'opendesign_project_write',
      {
        action: 'create',
        studio: 'tv',
        requestId: 'req-create-meta',
        title: 'Neon Episode',
        scenario: 'short-drama',
        aspectRatio: '9:16',
        referenceUrl: 'https://cdn.example.com/ref.mp4',
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(createOk.isError, true, JSON.stringify(createOk.structuredContent));
    assert.equal(mock.getLastCreateInput()?.scenario, 'short-drama');
    assert.equal(mock.getLastCreateInput()?.referenceUrl, 'https://cdn.example.com/ref.mp4');

    const createWithTemplate = await dispatcher.dispatch(
      'opendesign_project_write',
      {
        action: 'create',
        studio: 'tv',
        requestId: 'req-create-tpl',
        title: 'Short Drama From Template',
        templateId: 'tpl-short-drama-9x16',
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(createWithTemplate.isError, true, JSON.stringify(createWithTemplate.structuredContent));
    assert.equal(mock.getLastCreateInput()?.templateId, 'tpl-short-drama-9x16');

    for (const unsupportedAction of ['duplicate', 'archive', 'restore', 'set_status', 'restore_version']) {
      const badActionRes = await dispatcher.dispatch(
        'opendesign_project_write',
        {
          action: unsupportedAction,
          studio: 'tv',
          projectId: 'tv-proj-1',
          requestId: `req-unsup-${unsupportedAction}`,
        },
        { auth, supportsMcpAppsUi: false },
      );
      assert.equal(badActionRes.isError, true, `${unsupportedAction} must fail for TV`);
      assert.equal((badActionRes.structuredContent?.error as { status?: number })?.status, 400);
      assert.equal((badActionRes.structuredContent?.error as { code?: string })?.code, 'UNSUPPORTED_ACTION');
    }
  });

  it('inherits the confirmed production batch and scope but still binds the live graph and revision', async () => {
    const graph = sampleCanvasGraph();
    graph.nodes.push({ id: 'shot_v1', type: 'video', data: { prompt: 'Push in', model: 'happywan-i2v' } });
    const mock = createMockTvPort(graph);
    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: mock.port });
    const auth = makePilotAuth();
    let request = 0;
    const produce = (params: Record<string, unknown>) => dispatcher.dispatch(
      'opendesign_studio_action',
      { studio: 'tv', action: 'stage_produce', projectId: 'tv-proj-1', requestId: `req-inherit-${++request}`, params },
      { auth, supportsMcpAppsUi: false },
    );
    const preview = await produce({ dryRun: true, stage: 'production', nodeIds: ['shot_v1'] });
    assert.notEqual(preview.isError, true, JSON.stringify(preview.structuredContent));
    const { quote } = preview.structuredContent as { quote: TvInternalQuoteCard };
    assert.equal(quote.batchId, 'stage-production');
    mock.quotes.set(quote.quoteId, { ...quote, confirmed: true });
    const execution = { dryRun: false, canvasId: 'canvas-1', expectedRevision: '3', quoteId: quote.quoteId };
    const result = await produce(execution);
    assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
    assert.equal(mock.getLastProduceInput()?.batchId, quote.batchId);
    assert.equal(mock.getLastProduceInput()?.nodeId, 'shot_v1');
    assert.equal(mock.getLastProduceInput()?.nodeIds, undefined);

    const reject = async (overrides: Record<string, unknown>, dimension: string) => {
      const response = await produce({ ...execution, ...overrides });
      const { error } = response.structuredContent as { error: { code: string; message: string } };
      assert.equal(error.code, 'QUOTE_FINGERPRINT_MISMATCH');
      assert.match(error.message, new RegExp(dimension));
      assert.equal(mock.calls.executeStageProduce, 1);
    };
    await reject({ stage: 'casting' }, 'batchId');
    await reject({ batch: { id: 'other' } }, 'batchId');
    await reject({ nodeIds: ['img-hero'] }, 'nodeIds');
    await reject({ batchId: 'other', nodeIds: ['img-hero'] }, 'batchId.*nodeIds');
    await reject({ canvasId: 'canvas-2' }, 'canvasId');
    await reject({ expectedRevision: '4' }, 'expectedRevision');
    const original = mock.getCanvas();
    mock.setCanvas({ ...original, revision: '4' });
    await reject({}, 'expectedRevision');
    await reject({ expectedRevision: '4' }, 'expectedRevision');
    const mutated = structuredClone(original);
    mutated.graph.nodes.find(n => n.id === 'shot_v1')!.data.prompt = 'Different shot';
    mock.setCanvas(mutated);
    await reject({}, 'canvas_inputs');
  });

  it('forwards inherited multi-node scopes from both decoded and legacy confirmations', async () => {
    const graph = sampleCanvasGraph();
    graph.nodes.push({ id: 'extra', type: 'video', data: { prompt: 'Pull back', model: 'happywan-i2v' } });
    const mock = createMockTvPort(graph);
    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: mock.port });
    const auth = makePilotAuth();
    const nodeIds = ['img-hero', 'vid-shot1'];
    const args = { studio: 'tv', action: 'stage_produce', projectId: 'tv-proj-1', canvasId: 'canvas-1' };
    const preview = await dispatcher.dispatch('opendesign_studio_action', {
      ...args, params: { dryRun: true, nodeIds, batchId: 'custom' },
    }, { auth, supportsMcpAppsUi: false });
    const { quote } = preview.structuredContent as { quote: TvInternalQuoteCard };
    for (const legacy of [false, true]) {
      mock.quotes.set(quote.quoteId, {
        ...quote, confirmed: true, ...(legacy ? { nodeIds: undefined, nodeId: 'subset:img-hero,vid-shot1' } : {}),
      });
      const result = await dispatcher.dispatch('opendesign_studio_action', {
        ...args, requestId: `req-legacy-${legacy}`, params: { dryRun: false, quoteId: quote.quoteId, expectedRevision: '3' },
      }, { auth, supportsMcpAppsUi: false });
      assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
      assert.equal(mock.getLastProduceInput()?.batchId, 'custom');
      assert.deepEqual(mock.getLastProduceInput()?.nodeIds, nodeIds);
      assert.equal(mock.getLastProduceInput()?.nodeId, undefined);
    }
  });

  it('HARD GUARD: stage_produce enforces dryRun quote preview, human confirmation, fingerprint binding, and <=20% retake cap with 0 paid calls on any violation', async () => {
    const mock = createMockTvPort();
    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: mock.port });
    const auth = makePilotAuth();

    // 1. Quote preview via dryRun=true -> 0 paid calls
    const quoteRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        params: {
          dryRun: true,
          canvasId: 'canvas-1',
          expectedRevision: '3',
          batchId: 'stage-keyframes',
          stage: 'keyframes',
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(quoteRes.isError, true, JSON.stringify(quoteRes.structuredContent));
    const quoteCard = (quoteRes.structuredContent as { quote: TvInternalQuoteCard; queuedJobs: number; confirmationRequired: boolean });
    assert.equal(quoteCard.queuedJobs, 0);
    assert.equal(quoteCard.confirmationRequired, true);
    assert.equal(quoteCard.quote.baselineCost, '100');
    assert.equal(quoteCard.quote.retakeCap, '20');
    assert.equal(mock.calls.previewQuote, 1);
    assert.equal(mock.calls.executeStageProduce, 0);

    // 2. Missing quoteId -> blocked, 0 paid calls
    const noQuoteRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        requestId: 'req-no-quote',
        params: { subAction: 'execute', canvasId: 'canvas-1', expectedRevision: '3', batchId: 'stage-keyframes' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(noQuoteRes.isError, true);
    assert.equal((noQuoteRes.structuredContent?.error as { code?: string })?.code, 'QUOTE_CONFIRMATION_REQUIRED');
    assert.equal(mock.calls.executeStageProduce, 0);

    // 3. Self-confirm / auto-allow bypass attempts -> blocked immediately, 0 paid calls
    for (const bypassField of ['autoConfirm', 'autoAllow', 'bypassConfirmation', 'skipConfirmation']) {
      const bypassRes = await dispatcher.dispatch(
        'opendesign_studio_action',
        {
          studio: 'tv',
          projectId: 'tv-proj-1',
          action: 'stage_produce',
          requestId: `req-bypass-${bypassField}`,
          params: {
            subAction: 'execute',
            canvasId: 'canvas-1',
            expectedRevision: '3',
            batchId: 'stage-keyframes',
            quoteId: quoteCard.quote.quoteId,
            [bypassField]: true,
          },
        },
        { auth, supportsMcpAppsUi: false },
      );
      assert.equal(bypassRes.isError, true, `${bypassField} must be rejected`);
      assert.equal((bypassRes.structuredContent?.error as { code?: string })?.code, 'TV_CONFIRMATION_BYPASS_FORBIDDEN');
    }
    assert.equal(mock.calls.executeStageProduce, 0);

    // 4. Unconfirmed quoteId (not yet confirmed by human) -> blocked, 0 paid calls
    mock.quotes.set(quoteCard.quote.quoteId, { ...quoteCard.quote, confirmed: false });
    const unconfirmedRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        requestId: 'req-unconfirmed',
        params: {
          subAction: 'execute',
          canvasId: 'canvas-1',
          expectedRevision: '3',
          batchId: 'stage-keyframes',
          quoteId: quoteCard.quote.quoteId,
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(unconfirmedRes.isError, true);
    assert.equal((unconfirmedRes.structuredContent?.error as { code?: string })?.code, 'QUOTE_CONFIRMATION_REQUIRED');
    assert.equal(mock.calls.executeStageProduce, 0);

    // 5. Expired quote -> blocked, 0 paid calls
    mock.quotes.set(quoteCard.quote.quoteId, {
      ...quoteCard.quote,
      confirmed: true,
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const expiredRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        requestId: 'req-expired',
        params: {
          subAction: 'execute',
          canvasId: 'canvas-1',
          expectedRevision: '3',
          batchId: 'stage-keyframes',
          quoteId: quoteCard.quote.quoteId,
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(expiredRes.isError, true);
    assert.equal((expiredRes.structuredContent?.error as { code?: string })?.code, 'QUOTE_EXPIRED');
    assert.equal(mock.calls.executeStageProduce, 0);

    // 6. Fingerprint mismatch after canvas graph mutation -> blocked, 0 paid calls
    const originalCanvas = mock.getCanvas();
    const mutatedCanvas = structuredClone(originalCanvas);
    mutatedCanvas.graph.nodes[0].data.prompt = 'Tampered prompt after confirmation';
    mock.setCanvas(mutatedCanvas);
    mock.quotes.set(quoteCard.quote.quoteId, {
      ...quoteCard.quote,
      confirmed: true,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    const staleFpRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        requestId: 'req-stale-fp',
        params: {
          subAction: 'execute',
          canvasId: 'canvas-1',
          expectedRevision: '3',
          batchId: 'stage-keyframes',
          quoteId: quoteCard.quote.quoteId,
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(staleFpRes.isError, true);
    assert.equal((staleFpRes.structuredContent?.error as { code?: string })?.code, 'QUOTE_FINGERPRINT_MISMATCH');
    assert.equal(mock.calls.executeStageProduce, 0);

    // Restore matching canvas -> valid human-confirmed quoteId succeeds!
    mock.setCanvas(originalCanvas);
    const okExec = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        requestId: 'req-confirmed-ok',
        params: {
          subAction: 'execute',
          canvasId: 'canvas-1',
          expectedRevision: '3',
          batchId: 'stage-keyframes',
          quoteId: quoteCard.quote.quoteId,
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(okExec.isError, true, JSON.stringify(okExec.structuredContent));
    assert.equal(mock.calls.executeStageProduce, 1);

    // 7. Retake locks stage='retake' even when params.stage is set, drops client retakeCost & extra previewQuote round-trip!
    const previewCountBeforeRetake = mock.calls.previewQuote;
    const okRetake = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        requestId: 'req-retake-ok',
        params: {
          subAction: 'retake',
          stage: 'keyframes',
          canvasId: 'canvas-1',
          expectedRevision: '3',
          batchId: 'stage-keyframes',
          quoteId: quoteCard.quote.quoteId,
          targetNodeId: 'vid-shot1',
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(okRetake.isError, true, JSON.stringify(okRetake.structuredContent));
    assert.equal(mock.calls.executeStageProduce, 2);
    assert.equal(mock.calls.previewQuote, previewCountBeforeRetake, 'retake must NOT perform an extra client-side previewQuote round-trip');
    assert.equal(mock.getLastProduceInput()?.stage, 'retake', 'isRetake must always force stage="retake" regardless of params.stage');
    assert.equal('retakeCost' in (mock.getLastProduceInput() ?? {}), false, 'pilot-tv-kernel must never send client-supplied retakeCost');
    assert.equal(mock.getLastProduceInput()?.nodeId, undefined, 'batch-quote retake must keep quote-level nodeId undefined');
    assert.equal(mock.getLastProduceInput()?.targetNodeId, 'vid-shot1');

    // 7b. Retake passing params.nodeId (without params.targetNodeId) against a batch quote must NOT break fingerprint!
    const okRetakeViaNodeId = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        requestId: 'req-retake-via-nodeid',
        params: {
          subAction: 'retake',
          canvasId: 'canvas-1',
          expectedRevision: '3',
          batchId: 'stage-keyframes',
          quoteId: quoteCard.quote.quoteId,
          nodeId: 'vid-shot1',
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(okRetakeViaNodeId.isError, true, JSON.stringify(okRetakeViaNodeId.structuredContent));
    assert.equal(mock.calls.executeStageProduce, 3);
    assert.equal(mock.getLastProduceInput()?.nodeId, undefined);
    assert.equal(mock.getLastProduceInput()?.targetNodeId, 'vid-shot1');

    // 7c. PostgreSQL rawGraphText fingerprint parity (PG jsonb::text spacing differs from canonicalTvGraphJson)
    const pgFormattedRawGraphText = '{ "aspectRatio": "9:16", "edges": [], "nodes": [ { "id": "vid-shot1" } ] }';
    mock.setCanvas({ ...originalCanvas, rawGraphText: pgFormattedRawGraphText });
    const pgPreview = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        params: {
          dryRun: true,
          canvasId: 'canvas-1',
          expectedRevision: '3',
          batchId: 'stage-pg-parity',
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(pgPreview.isError, true, JSON.stringify(pgPreview.structuredContent));
    const pgCard = (pgPreview.structuredContent as { quote: TvInternalQuoteCard }).quote;
    assert.equal(
      pgCard.inputFingerprint,
      computeTvQuoteFingerprint({
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        expectedRevision: '3',
        batchId: 'stage-pg-parity',
        graph: originalCanvas.graph,
        rawGraphText: pgFormattedRawGraphText,
      }),
    );
    mock.quotes.set(pgCard.quoteId, {
      ...pgCard,
      confirmed: true,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    const pgExec = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        requestId: 'req-pg-parity-ok',
        params: {
          subAction: 'execute',
          canvasId: 'canvas-1',
          expectedRevision: '3',
          batchId: 'stage-pg-parity',
          quoteId: pgCard.quoteId,
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(pgExec.isError, true, JSON.stringify(pgExec.structuredContent));
    assert.equal(mock.calls.executeStageProduce, 4);
    mock.setCanvas(originalCanvas);

    // 8. Retake with exhausted retake budget (reservedCost=20, cap=20, remaining=0) or non-model target -> blocked locally with 0 additional paid calls!
    mock.quotes.set(quoteCard.quote.quoteId, {
      ...quoteCard.quote,
      confirmed: true,
      reservedCost: '20',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    const overCapRetake = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        requestId: 'req-retake-overcap',
        params: {
          subAction: 'retake',
          canvasId: 'canvas-1',
          expectedRevision: '3',
          batchId: 'stage-keyframes',
          quoteId: quoteCard.quote.quoteId,
          targetNodeId: 'vid-shot1',
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(overCapRetake.isError, true);
    assert.equal((overCapRetake.structuredContent?.error as { code?: string })?.code, 'RETAKE_BUDGET_EXCEEDED');
    assert.equal(mock.calls.executeStageProduce, 4, 'Exhausted retake cap must make 0 additional paid calls');

    // 8b. Retake targeting a non-model node (script-1) -> blocked locally with 0 additional paid calls
    mock.quotes.set(quoteCard.quote.quoteId, {
      ...quoteCard.quote,
      confirmed: true,
      reservedCost: '0',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    const nonModelRetake = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        requestId: 'req-retake-non-model',
        params: {
          subAction: 'retake',
          canvasId: 'canvas-1',
          expectedRevision: '3',
          batchId: 'stage-keyframes',
          quoteId: quoteCard.quote.quoteId,
          targetNodeId: 'script-1',
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(nonModelRetake.isError, true);
    assert.equal(mock.calls.executeStageProduce, 4, 'Non-model targetNodeId retake must make 0 additional paid calls');
  });

  it('HARD GUARD: deterministically intercepts anti-bot social URLs in 0ms and blocks direct adaptation URLs', async () => {
    const socialUrls = [
      ['douyin', 'https://v.douyin.com/iRNB5x3/'],
      ['douyin', 'https://www.douyin.com/video/7345678901234567890'],
      ['xiaohongshu', 'https://www.xiaohongshu.com/explore/65a1b2c3d4e5f6'],
      ['xiaohongshu', 'http://xhslink.com/a/abc123'],
      ['bilibili', 'https://www.bilibili.com/video/BV1xx411c7mD'],
      ['bilibili', 'https://b23.tv/abcdefg'],
      ['youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
      ['youtube', 'https://youtu.be/dQw4w9WgXcQ'],
      ['tiktok', 'https://www.tiktok.com/@creator/video/7345678901234567890'],
      ['tiktok', 'https://vm.tiktok.com/ZM8xyz/'],
    ] as const;

    const mock = createMockTvPort();
    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: mock.port });
    const auth = makePilotAuth();

    for (const [expectedPlatform, url] of socialUrls) {
      const check = inspectTvReferenceUrl(url, { videoOnly: true });
      assert.equal(check.allowed, false);
      assert.equal(check.code, 'SOCIAL_VIDEO_URL_UNSUPPORTED');
      assert.equal(check.platform, expectedPlatform);
      assert.equal(check.actionRequired, 'upload_local_mp4');
      assert.match(check.message, /upload.*mp4/i);

      const res = await dispatcher.dispatch(
        'opendesign_studio_action',
        {
          studio: 'tv',
          projectId: 'tv-proj-1',
          action: 'adapt_drama',
          params: { subAction: 'analyze', videoUrl: url },
        },
        { auth, supportsMcpAppsUi: false },
      );
      assert.equal(res.isError, true, 'An adaptation URL must be intercepted');
      assert.doesNotMatch(JSON.stringify(res.structuredContent), /direct public|provide_direct_media_url/i);
      assert.equal((res.structuredContent?.error as { code?: string })?.code, 'SOCIAL_VIDEO_URL_UNSUPPORTED');
    }

    // Also intercepts social URL on opendesign_project_write(studio="tv", referenceUrl=...)
    const writeRes = await dispatcher.dispatch(
      'opendesign_project_write',
      {
        action: 'create',
        studio: 'tv',
        requestId: 'req-social-create',
        title: 'Blocked Social Link',
        referenceUrl: 'https://www.douyin.com/video/123456789',
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(writeRes.isError, true);
    assert.equal((writeRes.structuredContent?.error as { code?: string })?.code, 'SOCIAL_VIDEO_URL_UNSUPPORTED');
    assert.equal(mock.calls.adaptDrama, 0);
    assert.equal(mock.calls.createProject, 0);

    // Other TV actions still accept direct media URLs.
    const directUrl = 'https://cdn.example.com/dramas/pilot-ep1.mp4';
    const directCheck = inspectTvReferenceUrl(directUrl, { videoOnly: true });
    assert.equal(directCheck.allowed, true);
    const directAdapt = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'adapt_drama',
        params: { subAction: 'analyze', videoUrl: directUrl },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(directAdapt.isError, true);
    assert.equal(mock.calls.adaptDrama, 0);
  });

  it('enforces SSOT APP_TV_ADVANCED_ACTIONS flag at runtime dispatch without breaking core actions', async () => {
    const mock = createMockTvPort();
    const auth = makePilotAuth();

    // Default unset env disables sculta_3d while allowing adapt_drama and interactive_story
    await assert.rejects(
      () =>
        dispatchPilotTvTool(
          'opendesign_studio_action',
          { studio: 'tv', projectId: 'tv-proj-1', action: 'sculta_3d', params: { subAction: 'health' } },
          auth,
          mock.port,
          { env: {} },
        ),
      /TV_ADVANCED_ACTION_DISABLED/,
    );
    assert.equal(mock.calls.sculta3d, 0);

    // Disable all 3 advanced actions
    const envOff = { [TV_ADVANCED_ACTIONS_ENV]: '0' };
    for (const advAction of ['adapt_drama', 'sculta_3d', 'interactive_story']) {
      await assert.rejects(
        () =>
          dispatchPilotTvTool(
            'opendesign_studio_action',
            { studio: 'tv', projectId: 'tv-proj-1', action: advAction, params: { subAction: 'get' } },
            auth,
            mock.port,
            { env: envOff },
          ),
        /TV_ADVANCED_ACTION_DISABLED/,
      );
    }
    assert.equal(mock.calls.adaptDrama, 0);
    assert.equal(mock.calls.sculta3d, 0);
    assert.equal(mock.calls.interactiveStory, 0);

    // Subset enables only sculta_3d
    const envSubset = { [TV_ADVANCED_ACTIONS_ENV]: 'sculta_3d' };
    const scultaOk = await dispatchPilotTvTool(
      'opendesign_studio_action',
      { studio: 'tv', projectId: 'tv-proj-1', action: 'sculta_3d', params: { subAction: 'health' } },
      auth,
      mock.port,
      { env: envSubset },
    );
    assert.equal(scultaOk.result.zeroGpu, true);
    assert.equal(mock.calls.sculta3d, 1);

    // Interactive story rejects unsupported 1:1 aspect ratio at kernel boundary
    await assert.rejects(
      () =>
        dispatchPilotTvTool(
          'opendesign_studio_action',
          { studio: 'tv', projectId: 'tv-proj-1', action: 'interactive_story', params: { subAction: 'create', aspectRatio: '1:1' } },
          auth,
          mock.port,
          { env: {} },
        ),
      /9:16.*16:9/,
    );

    // Subset parses comma, semicolon, and whitespace delimiters identically to PR 2
    const semiSubset = resolveTvAdvancedCapabilities({ [TV_ADVANCED_ACTIONS_ENV]: 'adapt_drama; sculta_3d' });
    assert.deepEqual(semiSubset.enabled, ['adapt_drama', 'sculta_3d']);
    assert.deepEqual(semiSubset.disabled, ['interactive_story']);

    // Read-only interactive_story get & list must NOT invoke write mutation port.interactiveStory
    const getStory = await dispatchPilotTvTool(
      'opendesign_studio_action',
      { studio: 'tv', projectId: 'tv-proj-1', action: 'interactive_story', params: { subAction: 'get' } },
      auth,
      mock.port,
    );
    assert.equal((getStory.result.story as { id: string }).id, 'story-1');
    const listStories = await dispatchPilotTvTool(
      'opendesign_studio_action',
      { studio: 'tv', projectId: 'tv-proj-1', action: 'interactive_story', params: { subAction: 'list' } },
      auth,
      mock.port,
    );
    assert.equal((listStories.result.stories as unknown[]).length, 1);
    assert.equal(mock.calls.getInteractiveStory, 1);
    assert.equal(mock.calls.listInteractiveStories, 1);
    assert.equal(mock.calls.interactiveStory, 0, 'get/list must never invoke write mutation endpoint');
  });

  it('sends Contract ② internal HTTP headers, scenario/referenceUrl, GET /sculta/health, and project-scoped adapt paths via createHttpPilotTvPort', async () => {
    const seen: Array<{ url: string; method: string; token: string | null; body?: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);
      const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      seen.push({
        url,
        method: init?.method ?? 'GET',
        token: headers.get('x-internal-service-token'),
        body: parsedBody,
      });
      const payload = url.includes('/canvases')
        ? { projectId: 'p-new', canvasId: 'c-new', name: 'Pilot', revision: '1', embedPath: '/opentv-app/projects/p-new/canvas/c-new?cloud=1&embed=studio' }
        : url.includes('/sculta/health')
          ? { ok: true, mode: 'worker-media-offline', ready: false }
          : url.includes('/adapt')
            ? { sessions: [] }
            : url.includes('list=1')
              ? { stories: [] }
              : { projects: [], nextCursor: null };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const httpPort = createHttpPilotTvPort({
      baseUrl: 'http://opentv-api.internal:4173',
      serviceToken: 'svc-secret-token-12345678901234567890',
      fetchImpl: mockFetch,
    });
    const actor: PilotTvActor = { workspaceId: 'ws-1', memberId: 'm-1', role: 'editor', writable: true };
    const listed = await httpPort.listProjects(actor, { limit: 10 });
    assert.deepEqual(listed.projects, []);
    await httpPort.createProject(actor, {
      requestId: 'req-ar',
      name: 'Vertical Drama',
      aspectRatio: '9:16',
      scenario: 'short-drama',
      referenceUrl: 'https://cdn.example.com/ref.mp4',
    });
    await httpPort.listInteractiveStories?.(actor, { projectId: 'p-new' });
    await httpPort.sculta3d?.(actor, { subAction: 'health', params: {} });
    await httpPort.adaptDrama?.(actor, { projectId: 'p-new', subAction: 'list', params: {} });

    assert.equal(seen.length, 5);
    assert.equal(seen[0].url, 'http://opentv-api.internal:4173/api/internal/opentv/projects?workspaceId=ws-1&limit=10');
    assert.equal(seen[0].token, 'svc-secret-token-12345678901234567890');
    assert.equal(seen[1].method, 'POST');
    assert.equal((seen[1].body as { aspectRatio?: string }).aspectRatio, '9:16');
    assert.equal((seen[1].body as { scenario?: string }).scenario, 'short-drama');
    assert.equal((seen[1].body as { referenceUrl?: string }).referenceUrl, 'https://cdn.example.com/ref.mp4');
    assert.equal(seen[2].method, 'GET');
    assert.equal(seen[2].url, 'http://opentv-api.internal:4173/api/internal/opentv/projects/p-new/interactive?workspaceId=ws-1&list=1');
    assert.equal(seen[3].method, 'GET');
    assert.equal(seen[3].url, 'http://opentv-api.internal:4173/api/internal/opentv/sculta/health');
    assert.equal(seen[4].method, 'POST');
    assert.equal(seen[4].url, 'http://opentv-api.internal:4173/api/internal/opentv/projects/p-new/adapt');
  });

  it('surfaces structured invalid_input issues and currentRevision from opentv-api errors', async () => {
    const httpPort = createHttpPilotTvPort({
      baseUrl: 'http://opentv-api.internal:4173',
      serviceToken: 'test-opentv-error-token-00000000',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            error: 'invalid_input',
            issues: [{ path: 'operations.0.node', message: 'Required' }],
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        ),
    });
    const actor: PilotTvActor = { workspaceId: 'ws-1', memberId: 'm-1', role: 'editor', writable: true };
    await assert.rejects(
      () => httpPort.authorCanvas(actor, {
        requestId: 'req-err-1',
        workspaceId: 'ws-1',
        projectId: 'p1',
        expectedRevision: '1',
        operations: [{ op: 'add_node' }],
      }),
      (err: Error) => err.message.includes('operations.0.node: Required'),
    );
  });

  it('audits each saved story revision without another read, generation or a second write', async () => {
    const mock = createMockTvPort();
    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: mock.port });
    const auth = makePilotAuth();
    const write = (subAction: string) => dispatcher.dispatch(
      'opendesign_studio_action',
      { studio: 'tv', projectId: 'tv-proj-1', action: 'interactive_story', params: { subAction } },
      { auth, supportsMcpAppsUi: false },
    );
    for (const subAction of ['create', 'replace', 'update', 'link_node', 'import_canvas']) {
      const result = await write(subAction);
      assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
      assert.equal((result.structuredContent?.audit as { passed: boolean }).passed, true);
    }
    mock.setStory({
      id: 'story-1', projectId: 'tv-proj-1', title: 'Incomplete', startNodeId: 's1',
      nodes: [{ id: 's1', role: 'start', choices: [{ id: 'c1', targetNodeId: 'missing' }] }],
    });
    const draft = await write('update');
    assert.notEqual(draft.isError, true);
    assert.equal(draft.structuredContent?.saved, true);
    const audit = draft.structuredContent?.audit as { passed: boolean; issues: { code: string }[] };
    assert.equal(audit.passed, false);
    assert.ok(audit.issues.some(issue => issue.code === 'broken_choice_target'));
    assert.equal(mock.calls.interactiveStory, 6);
    assert.equal(mock.calls.getInteractiveStory, 0);
    assert.equal(mock.calls.executeStageProduce, 0);
  });

  it('prevents multi-step error waterfalls on canvas_author, stage_produce(dryRun), and interactive_story', async () => {
    const mock = createMockTvPort();
    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: mock.port });
    const auth = makePilotAuth();

    // 1. canvas_author reports ALL missing fields + canonical example in one shot (no 3-step waterfall)
    const missingAll = await dispatcher.dispatch(
      'opendesign_studio_action',
      { studio: 'tv', projectId: 'tv-proj-1', action: 'canvas_author', params: {} },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(missingAll.isError, true);
    const missingMsg = String((missingAll.structuredContent?.error as { message?: string })?.message ?? '');
    assert.match(missingMsg, /requestId/);
    assert.match(missingMsg, /expectedRevision/);
    assert.match(missingMsg, /params\.graph or non-empty params\.operations/);
    assert.match(missingMsg, /Example:/);

    // 2. canvas_author accepts params.requestId fallback and numeric expectedRevision
    const ergonomicAuthor = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'canvas_author',
        params: {
          requestId: 'req-inside-params',
          expectedRevision: 3,
          graph: sampleCanvasGraph(),
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(ergonomicAuthor.isError, true, JSON.stringify(ergonomicAuthor.structuredContent));
    assert.equal(mock.calls.authorCanvas, 1);

    // 3. stage_produce(dryRun=true) resolves omitted canvasId & expectedRevision and coerces numeric batchId
    const ergonomicQuote = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        params: {
          dryRun: true,
          batchId: 123,
          batch: { nodeIds: ['img-hero', 'vid-shot1'] },
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(ergonomicQuote.isError, true, JSON.stringify(ergonomicQuote.structuredContent));
    const qBody = ergonomicQuote.structuredContent as { queuedJobs: number; quote: TvInternalQuoteCard };
    assert.equal(qBody.queuedJobs, 0);
    assert.equal(qBody.quote.canvasId, 'canvas-1');
    assert.equal(qBody.quote.batchId, '123');
    assert.equal(mock.calls.executeStageProduce, 0);

    const invalidStory = await dispatcher.dispatch(
      'opendesign_studio_action',
      { studio: 'tv', projectId: 'tv-proj-1', action: 'interactive_story', params: { subAction: 'unknown' } },
      { auth, supportsMcpAppsUi: false },
    );
    const hint = String((invalidStory.structuredContent?.error as { message?: string })?.message);
    for (const key of ['cast', 'description', 'referenceAssetPath', 'production', 'stylePrompt', 'stylePreset',
      'defaultBranchMode', 'characterIds', 'choiceTrigger', 'countdownMs', 'timeoutChoiceId']) {
      assert.ok(hint.includes(key), key);
    }

    // 4. interactive_story accepts params.mode="create" and infers create when story/nodes supplied without subAction
    const modeCreate = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'interactive_story',
        params: { mode: 'create', title: 'Rainy Elevator', aspectRatio: '9:16', nodes: [{ id: 'n1', title: 'Start' }] },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(modeCreate.isError, true, JSON.stringify(modeCreate.structuredContent));
    assert.equal((modeCreate.structuredContent as { subAction?: string }).subAction, 'create');
    assert.equal(mock.calls.interactiveStory, 1);

    const inferredCreate = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'interactive_story',
        params: { story: { title: 'Elevator Fork', start: 'n1', nodes: [{ id: 'n1', title: 'Start' }] } },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(inferredCreate.isError, true, JSON.stringify(inferredCreate.structuredContent));
    assert.equal((inferredCreate.structuredContent as { subAction?: string }).subAction, 'create');
    assert.equal(mock.calls.interactiveStory, 2);

    // 5. opendesign_catalog serves studio="tv" skills & Tier-3 references cleanly without validation errors
    const tvSkillsList = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'tv', kind: 'skills', action: 'list' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(tvSkillsList.isError, true, JSON.stringify(tvSkillsList.structuredContent));
    assert.equal((tvSkillsList.structuredContent as { studio?: string; total?: number }).studio, 'tv');
    assert.equal((tvSkillsList.structuredContent as { total?: number }).total, 1);

    const tvSkillDoc = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'tv', kind: 'skills', action: 'get', id: 'tv', referencePath: 'references/interactive-drama.md' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(tvSkillDoc.isError, true, JSON.stringify(tvSkillDoc.structuredContent));
    assert.match(String((tvSkillDoc.structuredContent as { content?: string }).content ?? ''), /interactive/i);

    // 6. opendesign_catalog(kind="skills", action="get", id="tv") works even without explicit studio
    const tvSkillAuto = await dispatcher.dispatch(
      'opendesign_catalog',
      { kind: 'skills', action: 'get', id: 'tv' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(tvSkillAuto.isError, true, JSON.stringify(tvSkillAuto.structuredContent));
    assert.equal((tvSkillAuto.structuredContent as { studio?: string }).studio, 'tv');

    // 7. stage_produce(dryRun=true) normalizes cosmetic stage aliases (e.g. "preview") safely
    const aliasStageQuote = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        params: { dryRun: true, stage: 'preview' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(aliasStageQuote.isError, true, JSON.stringify(aliasStageQuote.structuredContent));
    assert.equal((aliasStageQuote.structuredContent as { queuedJobs?: number }).queuedJobs, 0);
  });

  it('T1-04 / T1-07: supports subset stage_produce with canonicalQuoteNodeScope, redacts internal env vars, scans prompts for social URLs, and forwards update_meta(aspectRatio) + HTTP templates', async () => {
    // 1. canonicalQuoteNodeScope & parseQuoteNodeScopeIds parity (byte-aligned with services/opentv-api pilot/quotes.ts)
    assert.equal(canonicalQuoteNodeScope(undefined, undefined, ['a', 'b', 'c']), undefined);
    assert.equal(canonicalQuoteNodeScope(undefined, ['a', 'b', 'c'], ['a', 'b', 'c']), undefined);
    assert.equal(canonicalQuoteNodeScope(undefined, ['b'], ['a', 'b', 'c']), 'b');
    assert.equal(canonicalQuoteNodeScope('a', undefined, ['a', 'b', 'c']), 'a');
    assert.equal(canonicalQuoteNodeScope('a', ['a'], ['a', 'b', 'c']), 'a');
    assert.throws(() => canonicalQuoteNodeScope('a', ['b', 'c'], ['a', 'b', 'c']), /INVALID_BATCH/);
    assert.equal(canonicalQuoteNodeScope(undefined, ['c', 'a', 'c'], ['a', 'b', 'c']), 'subset:a,c');
    assert.deepEqual(parseQuoteNodeScopeIds('subset:a,c'), ['a', 'c']);
    assert.deepEqual(parseQuoteNodeScopeIds('vid-1'), ['vid-1']);
    assert.equal(parseQuoteNodeScopeIds(undefined), undefined);

    // 2. Subset stage_produce: dryRun -> confirm -> execute with nodeIds (never sends subset:... as nodeId)
    const threePricedGraph: TvCanvasGraphDocument = {
      aspectRatio: '9:16',
      nodes: [
        { id: 'img-hero', type: 'image', data: { label: 'Hero', aspectRatio: '9:16', prompt: 'Hero', model: 'nano-banana-3' } },
        { id: 'img-scene', type: 'image', data: { label: 'Scene', aspectRatio: '9:16', prompt: 'Scene', model: 'nano-banana-3' } },
        { id: 'vid-shot1', type: 'video', data: { label: 'Shot 1', mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, prompt: 'Push', model: 'happywan-i2v' } },
      ],
      edges: [{ id: 'e1', source: 'img-hero', target: 'vid-shot1', targetHandle: 'first_frame' }],
    };
    const mock = createMockTvPort(threePricedGraph);
    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: mock.port });
    const auth = makePilotAuth();

    // Direct "subset:..." in params.nodeId is rejected with 0 backend calls
    const rawSubsetNodeId = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        params: { dryRun: true, nodeId: 'subset:img-hero,vid-shot1' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(rawSubsetNodeId.isError, true);
    assert.equal(mock.calls.previewQuote, 0);
    assert.equal(mock.calls.executeStageProduce, 0);

    // Subset dryRun preview
    const subsetDryRun = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        params: {
          dryRun: true,
          batchId: 'batch-sub-1',
          nodeIds: ['vid-shot1', 'img-hero'],
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(subsetDryRun.isError, true, JSON.stringify(subsetDryRun.structuredContent));
    const quoteCard = (subsetDryRun.structuredContent as { quote: TvInternalQuoteCard }).quote;
    assert.equal(quoteCard.nodeId, undefined, 'subset quote preview card must not expose internal subset:... in nodeId');
    assert.deepEqual(quoteCard.nodeIds, ['img-hero', 'vid-shot1']);
    assert.equal(mock.calls.executeStageProduce, 0);

    // Confirm quote (DB persists canonical internal scope "subset:img-hero,vid-shot1" in tv_quote_confirmations.node_id)
    mock.quotes.set(quoteCard.quoteId, {
      ...quoteCard,
      confirmed: true,
      nodeId: 'subset:img-hero,vid-shot1',
    });
    const subsetExec = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        action: 'stage_produce',
        requestId: 'req-sub-exec-1',
        params: {
          subAction: 'execute',
          quoteId: quoteCard.quoteId,
          batchId: 'batch-sub-1',
          expectedRevision: '3',
          nodeIds: ['img-hero', 'vid-shot1'],
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(subsetExec.isError, true, JSON.stringify(subsetExec.structuredContent));
    assert.equal(mock.calls.executeStageProduce, 1);
    assert.deepEqual(mock.getLastProduceInput()?.nodeIds, ['img-hero', 'vid-shot1']);
    assert.equal(mock.getLastProduceInput()?.nodeId, undefined, 'external produce request must never send subset:... in nodeId');

    // Tampered subset fails with 409 QUOTE_FINGERPRINT_MISMATCH and 0 additional paid calls
    const tamperedSubset = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        action: 'stage_produce',
        requestId: 'req-sub-tamper-1',
        params: {
          subAction: 'execute',
          quoteId: quoteCard.quoteId,
          batchId: 'batch-sub-1',
          expectedRevision: '3',
          nodeIds: ['img-hero', 'img-scene'],
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(tamperedSubset.isError, true);
    assert.equal((tamperedSubset.structuredContent?.error as { status?: number })?.status, 409);
    assert.equal(mock.calls.executeStageProduce, 1);

    // Retake inside subset succeeds; retake outside subset fails with 0 additional paid calls
    const retakeInside = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        action: 'stage_produce',
        requestId: 'req-sub-retake-ok',
        params: {
          subAction: 'execute',
          stage: 'retake',
          quoteId: quoteCard.quoteId,
          batchId: 'batch-sub-1',
          expectedRevision: '3',
          nodeId: 'vid-shot1',
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(retakeInside.isError, true, JSON.stringify(retakeInside.structuredContent));
    assert.equal(mock.calls.executeStageProduce, 2);

    const retakeOutside = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        action: 'stage_produce',
        requestId: 'req-sub-retake-bad',
        params: {
          subAction: 'execute',
          stage: 'retake',
          quoteId: quoteCard.quoteId,
          batchId: 'batch-sub-1',
          expectedRevision: '3',
          nodeId: 'img-scene',
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(retakeOutside.isError, true);
    assert.equal(
      (retakeOutside.structuredContent?.error as { details?: { legacyCode?: string } })?.details?.legacyCode,
      'INVALID_RETAKE',
    );
    assert.equal(mock.calls.executeStageProduce, 2);

    // nodeId is the retake target. Explicit nodeIds must still identify the entire confirmed scope.
    for (const nodeIds of [['vid-shot1'], ['img-scene', 'vid-shot1'], ['vid-shot1', 'img-hero']]) {
      const matches = nodeIds.includes('img-hero');
      const retake = await dispatcher.dispatch(
        'opendesign_studio_action',
        {
          studio: 'tv', projectId: 'tv-proj-1', canvasId: 'canvas-1', action: 'stage_produce',
          requestId: `req-retake-scope-${nodeIds.join('-')}`,
          params: {
            subAction: 'retake', quoteId: quoteCard.quoteId, expectedRevision: '3', nodeId: 'vid-shot1', nodeIds,
          },
        },
        { auth, supportsMcpAppsUi: false },
      );
      if (matches) {
        assert.notEqual(retake.isError, true, JSON.stringify(retake.structuredContent));
        assert.equal(mock.calls.executeStageProduce, 3);
      } else {
        assert.equal(retake.isError, true);
        const { error } = retake.structuredContent as { error: { code: string; message: string } };
        assert.equal(error.code, 'QUOTE_FINGERPRINT_MISMATCH');
        assert.match(error.message, /nodeIds/);
        assert.equal(mock.calls.executeStageProduce, 2);
      }
    }

    // 3. TV_ADVANCED_ACTION_DISABLED redacts APP_TV_ADVANCED_ACTIONS and gives Sculta fallback hint
    const scultaDisabled = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'sculta_3d',
        params: { subAction: 'compile' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(scultaDisabled.isError, true);
    const serializedDisabled = JSON.stringify(scultaDisabled.structuredContent);
    assert.equal(serializedDisabled.includes('APP_TV_ADVANCED_ACTIONS'), false, `internal env var leaked: ${serializedDisabled}`);
    assert.match(serializedDisabled, /multi-angle/i);

    // 4. Anti-scrape 0ms scan catches social links embedded in create.prompt & adapt_drama.storyText without false-matching plain brand words
    const callsBeforeSocial = mock.calls.createProject + mock.calls.adaptDrama;
    const blockedPrompt = await dispatcher.dispatch(
      'opendesign_project_write',
      {
        action: 'create',
        studio: 'tv',
        requestId: 'req-social-prompt',
        prompt: '请帮我二创这个抖音视频 https://v.douyin.com/iR123456/ 做成都市悬疑短剧',
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(blockedPrompt.isError, true);
    assert.equal(
      (blockedPrompt.structuredContent?.error as { details?: { legacyCode?: string } })?.details?.legacyCode,
      'SOCIAL_VIDEO_URL_UNSUPPORTED',
    );

    const blockedStory = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'adapt_drama',
        params: { subAction: 'analyze', storyText: '参考视频在 b23.tv/abc987 请拆解分镜' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(blockedStory.isError, true);
    assert.equal(
      (blockedStory.structuredContent?.error as { details?: { legacyCode?: string } })?.details?.legacyCode,
      'SOCIAL_VIDEO_URL_UNSUPPORTED',
    );
    assert.equal(mock.calls.createProject + mock.calls.adaptDrama, callsBeforeSocial, 'blocked social links must execute 0 backend calls');

    // Plain Chinese brand mention without a URL must NOT trigger false positive
    const plainPromptOk = await dispatcher.dispatch(
      'opendesign_project_write',
      {
        action: 'create',
        studio: 'tv',
        requestId: 'req-plain-brand',
        prompt: '帮我制作一个抖音风格的竖屏悬疑短剧前3秒钩子',
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(plainPromptOk.isError, true, JSON.stringify(plainPromptOk.structuredContent));

    // 5. update_meta forwards aspectRatio and rejects unsupported aspect ratios
    const metaOk = await dispatcher.dispatch(
      'opendesign_project_write',
      {
        action: 'update_meta',
        studio: 'tv',
        projectId: 'tv-proj-1',
        title: 'Renamed Drama',
        aspectRatio: '16:9',
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(metaOk.isError, true, JSON.stringify(metaOk.structuredContent));
    assert.equal(mock.getLastUpdateMetaInput()?.aspectRatio, '16:9');

    const metaBadAr = await dispatcher.dispatch(
      'opendesign_project_write',
      {
        action: 'update_meta',
        studio: 'tv',
        projectId: 'tv-proj-1',
        aspectRatio: '21:9',
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(metaBadAr.isError, true);

    // 6. createHttpPilotTvPort sends GET /templates, templateId on create, and PATCH aspectRatio on updateProjectMeta
    const recordedRequests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    const httpPort = createHttpPilotTvPort({
      baseUrl: 'http://127.0.0.1:4999',
      serviceToken: 'secret-test',
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        recordedRequests.push({ url: String(url), method, body });
        if (String(url).includes('/templates')) {
          return new Response(JSON.stringify({ templates: [{ id: 'tpl-1', kind: 'workflow', name: 'Starter' }] }), { status: 200 });
        }
        return new Response(JSON.stringify({ projectId: 'p1', canvasId: 'c1', name: 'T', revision: '1', embedPath: '/tv' }), { status: 200 });
      }) as typeof fetch,
    });
    const actor: PilotTvActor = { workspaceId: 'ws-1', memberId: 'u-1', role: 'editor', writable: true };
    const tplRes = await httpPort.listTemplates!(actor, { query: 'drama', locale: 'zh-CN' });
    assert.equal(tplRes.templates.length, 1);
    assert.match(recordedRequests[0].url, /\/api\/internal\/opentv\/templates\?workspaceId=ws-1&locale=zh-CN&query=drama$/);
    await httpPort.createProject(actor, { requestId: 'r-http-1', name: 'Drama', templateId: 'tpl-1' });
    assert.equal(recordedRequests[1].body?.templateId, 'tpl-1');
    await httpPort.updateProjectMeta!(actor, { projectId: 'p1', title: 'New Title', aspectRatio: '9:16', canvasId: 'c1' });
    assert.equal(recordedRequests[2].method, 'PATCH');
    assert.equal(recordedRequests[2].body?.aspectRatio, '9:16');
    assert.equal(recordedRequests[2].body?.canvasId, 'c1');

    // 7. Hardening: fail-closed on empty/non-array nodeIds, social URL boundary/delimiters, and cyclic payloads
    const emptyNodeIdsRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        params: { dryRun: true, canvasId: 'canvas-1', expectedRevision: '3', batchId: 'b-empty', nodeIds: [] },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(emptyNodeIdsRes.isError, true);

    const nonArrayNodeIdsRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'stage_produce',
        params: { dryRun: true, canvasId: 'canvas-1', expectedRevision: '3', batchId: 'b-str', nodeIds: 'img-char' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(nonArrayNodeIdsRes.isError, true);

    for (const bypassPrompt of [
      '请参考 //v.douyin.com/abc1234/ 拍一条短剧',
      '视频链接:v.douyin.com/abc1234/',
      'url=v.douyin.com/abc1234/',
      '参考（v.douyin.com/abc1234/）',
      '参考【youtu.be/dQw4w9WgXcQ】',
    ]) {
      const blocked = await dispatcher.dispatch(
        'opendesign_project_write',
        { action: 'create', studio: 'tv', requestId: `req-bypass-${bypassPrompt.length}`, prompt: bypassPrompt },
        { auth, supportsMcpAppsUi: false },
      );
      assert.equal(blocked.isError, true, `must block social URL bypass: ${bypassPrompt}`);
    }

    for (const safePrompt of [
      'Make a documentary about youtube.community creators',
      'Brand story for tiktok.company design system',
      'Compare youtube.com.evil.org domain spoofing',
    ]) {
      const allowed = await dispatcher.dispatch(
        'opendesign_project_write',
        { action: 'create', studio: 'tv', requestId: `req-safe-${safePrompt.length}`, prompt: safePrompt },
        { auth, supportsMcpAppsUi: false },
      );
      assert.notEqual(allowed.isError, true, `must NOT false-match lookalike domain: ${safePrompt}`);
    }

    // Sentence-ending ASCII punctuation after bare social domain must still be blocked
    for (const punctuated of [
      'Please adapt youtube.com.',
      'Check tiktok.com! Then remake it',
      'Reference bilibili.com?',
    ]) {
      const blocked = await dispatcher.dispatch(
        'opendesign_project_write',
        { action: 'create', studio: 'tv', requestId: `req-punct-${punctuated.length}`, prompt: punctuated },
        { auth, supportsMcpAppsUi: false },
      );
      assert.equal(blocked.isError, true, `must block punctuated social URL: ${punctuated}`);
      assert.equal((blocked.structuredContent?.error as Record<string, unknown> | undefined)?.code, 'SOCIAL_VIDEO_URL_UNSUPPORTED');
    }
  });

  it('propagates verified AMR workspace role, workspaceType, and memberId in tvActorFromAuth while preserving writable caps', () => {
    const ownerPilot = tvActorFromAuth(
      makePilotAuth({
        externalWorkspaceId: 'amr-ws-99',
        workspaceType: 'team',
        amrWorkspaceMemberId: 'amr-mem-42',
        amrWorkspaceRole: 'owner',
        role: 'editor',
        effectiveWriteAccess: 'writable',
      }),
    );
    assert.deepEqual(ownerPilot, {
      workspaceId: 'amr-ws-99',
      workspaceType: 'team',
      memberId: 'amr-mem-42',
      role: 'owner',
      writable: true,
    });

    const readOnlyMember = tvActorFromAuth(
      makePilotAuth({
        externalWorkspaceId: 'amr-ws-99',
        amrWorkspaceMemberId: 'amr-mem-77',
        amrWorkspaceRole: 'member',
        role: 'editor',
        effectiveWriteAccess: 'read_only',
      }),
    );
    assert.deepEqual(readOnlyMember, {
      workspaceId: 'amr-ws-99',
      workspaceType: 'personal',
      memberId: 'amr-mem-77',
      role: 'member',
      writable: false,
    });
  });

  it('OPEND-8040: pilotTurnKernelTools exposes typed params properties on opendesign_studio_action and canvas_author resolves omitted revision/requestId & shorthand nodes', async () => {
    const { pilotTurnKernelTools } = await import('../../src/mcp/pilot-game-kernel.ts');
    const studioActionTool = pilotTurnKernelTools.find(t => t.name === 'opendesign_studio_action');
    assert.ok(studioActionTool, 'opendesign_studio_action must be present in pilotTurnKernelTools');
    const paramsSchema = (studioActionTool.inputSchema.properties as Record<string, Record<string, unknown>>).params;
    assert.equal(paramsSchema?.type, 'object');
    assert.equal(paramsSchema?.additionalProperties, true);
    const paramProps = paramsSchema?.properties as Record<string, unknown> | undefined;
    assert.ok(paramProps && typeof paramProps === 'object', 'params.properties must be declared so LLMs populate canvas_author fields');
    assert.ok('expectedRevision' in paramProps);
    assert.ok('graph' in paramProps);
    assert.ok('operations' in paramProps);

    const mock = createMockTvPort();
    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: mock.port });
    const auth = makePilotAuth();

    // First-turn authoring with graph only (omitted requestId & expectedRevision) auto-resolves live revision & deterministic requestId
    const graphOnly = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'canvas_author',
        params: { graph: sampleCanvasGraph() },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(graphOnly.isError, true, JSON.stringify(graphOnly.structuredContent));
    assert.equal(mock.calls.authorCanvas, 1);

    // Shorthand params.nodes + params.edges without graph wrapper or requestId/expectedRevision
    const shorthand = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'canvas_author',
        params: {
          aspectRatio: '9:16',
          nodes: [
            { id: 's1', type: 'script', data: { label: 'Opening', prompt: 'Neon rain over harbor' } },
            { id: 'i1', type: 'image', data: { label: 'Hero', prompt: 'Cinematic keyframe', model: 'nano-banana-3' } },
          ],
          edges: [{ id: 'e1', source: 's1', target: 'i1' }],
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(shorthand.isError, true, JSON.stringify(shorthand.structuredContent));
    assert.equal(mock.calls.authorCanvas, 2);

    // HARD GUARD still fires with 0 backend calls on shorthand params.nodes containing outputAssets
    const forbidden = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'canvas_author',
        params: {
          nodes: [{ id: 'i-forged', type: 'image', data: { label: 'Forged', outputAssets: [{ id: 'fake' }] } }],
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(forbidden.isError, true);
    assert.equal((forbidden.structuredContent?.error as { code?: string })?.code, 'TV_OUTPUT_SLOT_WRITE_FORBIDDEN');
    assert.equal(mock.calls.authorCanvas, 2);
  });

  it('OPEND-8555: bind_node_asset bridges OpenGame workspace library assets into OpenTV when OpenTV returns WORKSPACE_ASSET_NOT_FOUND', async () => {
    const mock = createMockTvPort();
    const libAssetId = '98019cb9-b54c-40d0-a111-222222222222';
    const ingestedAssetId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const sha = 'f'.repeat(64);

    let bindAttempts = 0;
    let ingestCalls = 0;
    let readBytesCalls = 0;

    const portWithBridge: PilotTvPort = {
      ...mock.port,
      bindNodeAsset: async (_actor, input) => {
        bindAttempts += 1;
        if (input.assetId !== ingestedAssetId) {
          throw new CloudError('NOT_FOUND', 'Referenced asset was not found in this workspace.', {
            status: 404,
            applied: false,
            details: { legacyCode: 'WORKSPACE_ASSET_NOT_FOUND' },
          });
        }
        assert.equal(input.assetId, ingestedAssetId);
        assert.equal(input.blobSha256, undefined);
        assert.equal(input.name, 'product_F018.png');
        return {
          projectId: input.projectId,
          canvasId: input.canvasId,
          nodeId: input.nodeId,
          revision: '4',
          assetId: ingestedAssetId,
          kind: 'image',
          activeTakeIndex: 0,
          embedPath: `/opentv-app/projects/${input.projectId}/canvas/${input.canvasId}?cloud=1&embed=studio`,
        };
      },
      ingestProjectAsset: async (_actor, input) => {
        ingestCalls += 1;
        assert.equal(input.projectId, 'tv-proj-1');
        assert.equal(input.filename, 'product_F018.png');
        assert.equal(input.expectedSha256, sha);
        assert.deepEqual(Buffer.from(input.bytes), pngBytes);
        return {
          projectId: input.projectId,
          assetId: ingestedAssetId,
          blobSha256: sha,
          kind: 'image',
          sizeBytes: pngBytes.byteLength,
          deduplicated: false,
        };
      },
    };

    const dispatcher = new McpToolDispatcher(makeCloudConfig(), {
      pilotTv: portWithBridge,
      assets: {
        handleAssetsUse: async () => ({}),
        readAssetBytes: async (_auth, input) => {
          readBytesCalls += 1;
          if (input.assetId !== libAssetId) {
            throw new CloudError('ASSET_NOT_FOUND', 'Asset not found', { status: 404 });
          }
          return {
            assetId: libAssetId,
            versionId: 'ver-1',
            filename: 'product_F018.png',
            mimeType: 'image/png',
            sha256: sha,
            sizeBytes: pngBytes.byteLength,
            bytes: pngBytes,
          };
        },
      },
    });

    const auth = makePilotAuth();

    // 1. Workspace library asset UUID (even with .png suffix) bridges cleanly and binds in one tool call
    const res = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        action: 'bind_node_asset',
        params: {
          nodeId: 'img-hero',
          assetId: `${libAssetId}.png`,
          expectedRevision: '3',
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(res.isError, true, JSON.stringify(res.structuredContent));
    assert.equal(bindAttempts, 2);
    assert.equal(readBytesCalls, 1);
    assert.equal(ingestCalls, 1);
    assert.equal((res.structuredContent as { assetId?: string }).assetId, ingestedAssetId);

    // 2. Non-existent UUID in both OpenTV and OpenGame preserves clean 404 WORKSPACE_ASSET_NOT_FOUND
    const missingRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        action: 'bind_node_asset',
        params: {
          nodeId: 'img-hero',
          assetId: '11111111-1111-4111-8111-111111111111',
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(missingRes.isError, true);
    assert.equal((missingRes.structuredContent?.error as { status?: number })?.status, 404);
    assert.equal(ingestCalls, 1);

    // 3. External URL still rejected at 0ms before touching OpenTV or OpenGame asset reader
    const extRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        action: 'bind_node_asset',
        params: {
          nodeId: 'img-hero',
          assetId: 'https://evil.example/a.png',
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(extRes.isError, true);
    assert.equal((extRes.structuredContent?.error as { code?: string })?.code, 'TV_UNVERIFIED_EXTERNAL_ASSET_FORBIDDEN');
    assert.equal(ingestCalls, 1);
  });

  it('infers omitted studio on opendesign_studio_action & opendesign_verify and returns actionable hints for catalog/import/duplicate friction', async () => {
    const { inferPilotToolStudio, pilotTurnKernelTools } = await import('../../src/mcp/pilot-game-kernel.ts');

    // 1. Unit checks for deterministic studio inference (never overrides explicit studio, ignores opendesign_project_write)
    assert.equal(inferPilotToolStudio('opendesign_studio_action', { action: 'canvas_author' }).studio, 'tv');
    assert.equal(inferPilotToolStudio('opendesign_studio_action', { studio: '', action: 'canvas_author' }).studio, 'tv');
    assert.equal(inferPilotToolStudio('opendesign_studio_action', { studio: null, action: 'canvas_author' }).studio, 'tv');
    assert.equal(inferPilotToolStudio('opendesign_studio_action', { studio: '  ', action: 'bind_node_asset' }).studio, 'tv');
    assert.equal(inferPilotToolStudio('opendesign_studio_action', { action: 'canvas' }).studio, 'motion');
    assert.equal(inferPilotToolStudio('opendesign_studio_action', { action: 'capture_cover' }).studio, 'game');
    assert.equal(inferPilotToolStudio('opendesign_verify', { verifier: 'canvas_audit' }).studio, 'tv');
    assert.equal(inferPilotToolStudio('opendesign_verify', { verifier: 'lint' }).studio, 'motion');
    assert.equal(inferPilotToolStudio('opendesign_verify', { verifier: 'validate' }).studio, 'game');
    assert.equal(inferPilotToolStudio('opendesign_studio_action', { studio: 'game', action: 'canvas_author' }).studio, 'game');
    assert.equal(inferPilotToolStudio('opendesign_project_write', { action: 'create' }).studio, undefined);
    // OPEND-8630: Motion-only file tools default omitted/blank studio to "motion" while preserving explicit studio.
    assert.equal(inferPilotToolStudio('opendesign_file_write', { action: 'write', projectId: 'm1' }).studio, 'motion');
    assert.equal(inferPilotToolStudio('opendesign_file_write', { studio: '', action: 'write', projectId: 'm1' }).studio, 'motion');
    assert.equal(inferPilotToolStudio('opendesign_file_read', { projectId: 'm1' }).studio, 'motion');
    assert.equal(inferPilotToolStudio('opendesign_file_write', { studio: 'design', action: 'write', projectId: 'd1' }).studio, 'design');

    // 2. Schema exposes studio as optional on opendesign_studio_action, opendesign_verify, opendesign_file_read & opendesign_file_write
    const studioActionTool = pilotTurnKernelTools.find(t => t.name === 'opendesign_studio_action')!;
    const verifyTool = pilotTurnKernelTools.find(t => t.name === 'opendesign_verify')!;
    const fileReadTool = pilotTurnKernelTools.find(t => t.name === 'opendesign_file_read')!;
    const fileWriteTool = pilotTurnKernelTools.find(t => t.name === 'opendesign_file_write')!;
    const studioActionRequired = Array.isArray(studioActionTool.inputSchema.required)
      ? (studioActionTool.inputSchema.required as string[])
      : [];
    const verifyRequired = Array.isArray(verifyTool.inputSchema.required)
      ? (verifyTool.inputSchema.required as string[])
      : [];
    const fileReadRequired = Array.isArray(fileReadTool.inputSchema.required)
      ? (fileReadTool.inputSchema.required as string[])
      : [];
    const fileWriteRequired = Array.isArray(fileWriteTool.inputSchema.required)
      ? (fileWriteTool.inputSchema.required as string[])
      : [];
    assert.ok(!studioActionRequired.includes('studio'));
    assert.ok(!verifyRequired.includes('studio'));
    assert.ok(!fileReadRequired.includes('studio'));
    assert.ok(!fileWriteRequired.includes('studio'));
    assert.match(fileWriteTool.description, /projectId/);
    const paramProps = (studioActionTool.inputSchema.properties as Record<string, Record<string, unknown>>).params.properties as Record<string, unknown>;
    assert.ok('subAction' in paramProps);
    assert.ok('storyId' in paramProps);

    // 3. End-to-end dispatch without studio on opendesign_studio_action(canvas_author) and opendesign_verify(canvas_audit)
    const mock = createMockTvPort();
    const dispatcher = new McpToolDispatcher(makeCloudConfig(), {
      pilotTv: mock.port,
      assets: {
        async handleAssetsUse(_auth: unknown, input: { assetId?: string }) {
          return {
            asset: {
              assetId: input.assetId,
              currentVersionId: 'ver-1',
            },
          };
        },
      } as never,
      importAssets: {
        async importItems() {
          throw new CloudError('PROJECT_NOT_FOUND', 'Project tv-proj-1 was not found in this workspace.', {
            status: 404,
            applied: false,
          });
        },
      } as never,
    });
    const auth = makePilotAuth();

    const authoredWithoutStudio = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        projectId: 'tv-proj-1',
        action: 'canvas_author',
        params: { graph: sampleCanvasGraph() },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(authoredWithoutStudio.isError, true, JSON.stringify(authoredWithoutStudio.structuredContent));
    assert.equal(mock.calls.authorCanvas, 1);

    const auditedWithoutStudio = await dispatcher.dispatch(
      'opendesign_verify',
      {
        projectId: 'tv-proj-1',
        verifier: 'canvas_audit',
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(auditedWithoutStudio.isError, true, JSON.stringify(auditedWithoutStudio.structuredContent));

    const authoredWithBlankStudioAndSnakeCase = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: '  ',
        project_id: 'tv-proj-1',
        action: 'canvas_author',
        params: { graph: sampleCanvasGraph() },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(
      authoredWithBlankStudioAndSnakeCase.isError,
      true,
      JSON.stringify(authoredWithBlankStudioAndSnakeCase.structuredContent),
    );
    assert.equal(mock.calls.authorCanvas, 2);

    const missingProjectIdTvHint = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        action: 'canvas_author',
        params: { graph: sampleCanvasGraph() },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(missingProjectIdTvHint.isError, true);
    const missingProjectIdMsg = (missingProjectIdTvHint.structuredContent?.error as { message?: string })?.message ?? '';
    assert.match(missingProjectIdMsg, /studio:\s*"tv"/);
    assert.doesNotMatch(missingProjectIdMsg, /search_game_props/);

    const invalidTypeTvHint = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        action: 'canvas_author',
        projectId: 12345,
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(invalidTypeTvHint.isError, true);
    const invalidTypeMsg = (invalidTypeTvHint.structuredContent?.error as { message?: string })?.message ?? '';
    assert.match(invalidTypeMsg, /"studio":"tv"/);
    assert.doesNotMatch(invalidTypeMsg, /search_game_props/);

    // 4. opendesign_catalog(studio="tv", kind="craft") returns valid TV kinds + read_skill hint
    const badCatalog = await dispatcher.dispatch(
      'opendesign_catalog',
      { studio: 'tv', kind: 'craft', action: 'list' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(badCatalog.isError, true);
    const badCatalogMsg = (badCatalog.structuredContent?.error as { message?: string })?.message ?? '';
    assert.match(badCatalogMsg, /Valid kinds for studio="tv": templates, skills/);
    assert.match(badCatalogMsg, /read_skill/);

    // 5. opendesign_asset_write(import) 404 on a TV projectId appends bind_node_asset hint
    const badImport = await dispatcher.dispatch(
      'opendesign_asset_write',
      {
        action: 'import',
        assetId: '22222222-2222-4222-8222-222222222222',
        requestId: 'req-import-tv',
        params: { projectId: 'tv-proj-1' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(badImport.isError, true);
    const badImportMsg = (badImport.structuredContent?.error as { message?: string })?.message ?? '';
    assert.match(badImportMsg, /bind_node_asset/);

    // 6. opendesign_project_write(studio="tv", action="duplicate") appends template-clone hint
    const badDup = await dispatcher.dispatch(
      'opendesign_project_write',
      {
        studio: 'tv',
        action: 'duplicate',
        projectId: 'tv-proj-1',
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(badDup.isError, true);
    const badDupMsg = (badDup.structuredContent?.error as { message?: string })?.message ?? '';
    assert.match(badDupMsg, /action="create"/);
  });

  it('OPEND-8595: binds active chat uploadId with strict chatId isolation, blocks dryRun:null billing bypass, aligns static-anchor quote fingerprints, and serves prompt-free 105-node summaries', async () => {
    const mock = createMockTvPort();
    const chatUploadId = '77777777-8888-4999-8aaa-bbbbbbbbbbbb';
    const otherChatUploadId = 'cccccccc-dddd-4eee-8fff-000000000000';
    const ingestedAssetId = '12121212-3434-4567-89ab-cdef01234567';
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

    let ingestCalls = 0;
    let executeProduceCalls = 0;
    let getQuoteStatusCalls = 0;

    // Build a 105-node canvas containing 1 static bound upload anchor + 104 priced nodes with verbose prompts
    const bigNodes = [
      {
        id: 'n-prod-anchor',
        type: 'image',
        data: {
          label: 'Uploaded F018 Cream',
          status: 'completed',
          outputAssets: [{ id: ingestedAssetId, kind: 'image', relativePath: `${ingestedAssetId}.png` }],
        },
      },
      ...Array.from({ length: 104 }, (_, idx) => ({
        id: `n-shot-${idx + 1}`,
        type: idx % 2 === 0 ? 'image' : 'video',
        data: {
          label: `Shot ${idx + 1}`,
          mode: idx % 2 === 0 ? 'image-to-image' : 'image-to-video',
          model: idx % 2 === 0 ? 'nano-banana-3' : 'happywan',
          aspectRatio: '9:16',
          durationSec: idx % 2 === 0 ? undefined : 3,
          prompt: `Detailed camera choreography prompt for shot ${idx + 1} `.repeat(5),
        },
      })),
    ];
    const bigCanvasGraph = {
      aspectRatio: '9:16',
      nodes: bigNodes,
      edges: [{ id: 'e-ref-1', source: 'n-prod-anchor', target: 'n-shot-1', targetHandle: 'ref_image' }, { id: 'e-ff-2', source: 'n-shot-1', target: 'n-shot-2', targetHandle: 'first_frame' }],
    };

    const { computeTvQuoteFingerprint } = await import('../../gateway/pilot/pilot-tv-kernel.ts');
    const { runTvCanvasAudit } = await import('../../gateway/pilot/pilot-tv-verifiers.ts');

    // Confirmed quote fingerprint computed for subset ['n-shot-1'] (after filtering static anchor 'n-prod-anchor')
    const expectedSubsetFingerprint = computeTvQuoteFingerprint({
      projectId: 'tv-proj-1',
      canvasId: 'canvas-1',
      expectedRevision: '5',
      batchId: 'stage-keyframes',
      nodeId: 'n-shot-1',
      graph: bigCanvasGraph as never,
    });
    const expectedMultiSubsetFingerprint = computeTvQuoteFingerprint({
      projectId: 'tv-proj-1',
      canvasId: 'canvas-1',
      expectedRevision: '5',
      batchId: 'stage-keyframes',
      nodeId: 'subset:n-shot-1,n-shot-2',
      graph: bigCanvasGraph as never,
    });
    let lastProduceInput: { nodeId?: string; nodeIds?: string[] } | undefined;

    const customPort: PilotTvPort = {
      ...mock.port,
      getCanvas: async () => ({
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        name: '105-Node Commercial',
        revision: '5',
        aspectRatio: '9:16',
        graph: bigCanvasGraph as never,
        embedPath: '/opentv-app/projects/tv-proj-1/canvas/canvas-1?cloud=1&embed=studio',
      }),
      ingestProjectAsset: async (_actor, input) => {
        ingestCalls += 1;
        assert.deepEqual(Buffer.from(input.bytes), pngBytes);
        return {
          projectId: input.projectId,
          assetId: ingestedAssetId,
          blobSha256: input.expectedSha256 ?? 'a'.repeat(64),
          kind: 'image',
          sizeBytes: pngBytes.byteLength,
          deduplicated: false,
        };
      },
      bindNodeAsset: async (_actor, input) => {
        if (input.assetId !== ingestedAssetId) {
          throw new CloudError('NOT_FOUND', 'Referenced asset was not found in this workspace.', {
            status: 404,
            applied: false,
            details: { legacyCode: 'WORKSPACE_ASSET_NOT_FOUND' },
          });
        }
        return {
          projectId: input.projectId,
          canvasId: input.canvasId,
          nodeId: input.nodeId,
          revision: '5',
          assetId: ingestedAssetId,
          kind: 'image',
          activeTakeIndex: 0,
          embedPath: `/opentv-app/projects/${input.projectId}/canvas/${input.canvasId}?cloud=1&embed=studio`,
        };
      },
      getQuoteStatus: async (_actor, input) => {
        getQuoteStatusCalls += 1;
        if (input.quoteId === 'q-confirmed-multi') {
          return {
            quoteId: input.quoteId,
            inputFingerprint: expectedMultiSubsetFingerprint,
            baselineCost: '100',
            retakeCap: '20',
            reservedCost: '0',
            confirmed: true,
            canvasId: 'canvas-1',
            expectedRevision: '5',
            batchId: 'stage-keyframes',
            nodeIds: ['n-shot-1', 'n-shot-2'],
            pricedNodeIds: ['n-shot-1', 'n-shot-2'],
          };
        }
        return {
          quoteId: input.quoteId,
          inputFingerprint: expectedSubsetFingerprint,
          baselineCost: '50',
          retakeCap: '10',
          reservedCost: '0',
          confirmed: true,
          canvasId: 'canvas-1',
          expectedRevision: '5',
          batchId: 'stage-keyframes',
          nodeId: 'n-shot-1',
          pricedNodeIds: ['n-shot-1'],
        };
      },
      executeStageProduce: async (_actor, input) => {
        executeProduceCalls += 1;
        lastProduceInput = { nodeId: input.nodeId, nodeIds: input.nodeIds };
        return {
          executedRunId: 'run-8595',
          quoteId: input.quoteId,
          projectId: input.projectId,
          canvasId: input.canvasId,
          revision: input.expectedRevision,
          jobIds: ['job-shot-1'],
        };
      },
    };

    const dispatcher = new McpToolDispatcher(makeCloudConfig(), {
      pilotTv: customPort,
      assets: {
        handleAssetsUse: async () => ({}),
        readAssetBytes: async () => {
          throw new CloudError('ASSET_NOT_FOUND', 'Not in library yet', { status: 404, applied: false });
        },
      },
      pilotGames: {
        callGameTool: async () => ({}),
        createGame: async () => ({}) as never,
        createDesign: async () => ({}) as never,
        listGames: async () => ({}),
        listDesigns: async () => ({}),
        getGameVersions: async () => ({}),
        getDesign: async () => ({}),
        applyDesignSystem: async () => ({}) as never,
        indexGameAssets: async () => ({}),
        readChatUploadBytes: async (claims, input) => {
          assert.equal(claims.chatId, 'chat-tv-1');
          if (input.uploadId === otherChatUploadId) {
            throw new CloudError('FORBIDDEN', 'Uploaded file belongs to another conversation.', {
              status: 403,
              applied: false,
            });
          }
          if (input.uploadId !== chatUploadId) {
            throw new CloudError('NOT_FOUND', 'Upload not found', { status: 404, applied: false });
          }
          return {
            uploadId: chatUploadId,
            filename: 'F018.png',
            mimeType: 'image/png',
            sizeBytes: pngBytes.byteLength,
            bytes: pngBytes,
          };
        },
      },
    });

    const pilotAuth = makePilotAuth();

    // 1. Direct params.uploadId binds in 1 call with 0 opendesign_asset_read calls (even with expectedRevision: null stripped)
    const directUploadBind = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        action: 'bind_node_asset',
        params: { nodeId: 'n-prod-anchor', uploadId: chatUploadId, expectedRevision: null },
      },
      { auth: pilotAuth, supportsMcpAppsUi: false },
    );
    assert.notEqual(directUploadBind.isError, true, JSON.stringify(directUploadBind.structuredContent));
    assert.equal(ingestCalls, 1);

    // 2. Fallback when model passes chat uploadId inside params.assetId while library indexing is still pending
    const fallbackUploadBind = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        action: 'bind_node_asset',
        params: { nodeId: 'n-prod-anchor', assetId: chatUploadId },
      },
      { auth: pilotAuth, supportsMcpAppsUi: false },
    );
    assert.notEqual(fallbackUploadBind.isError, true, JSON.stringify(fallbackUploadBind.structuredContent));
    assert.equal(ingestCalls, 2);

    // 3. Cross-conversation uploadId -> 403 FORBIDDEN with 0 additional ingestProjectAsset calls
    const crossChatRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        action: 'bind_node_asset',
        params: { nodeId: 'n-prod-anchor', uploadId: otherChatUploadId },
      },
      { auth: pilotAuth, supportsMcpAppsUi: false },
    );
    assert.equal(crossChatRes.isError, true);
    assert.equal((crossChatRes.structuredContent?.error as { status?: number })?.status, 403);
    assert.equal(ingestCalls, 2, 'cross-chat uploadId must invoke ingestProjectAsset 0 times');

    // 4. Non-Pilot external PAT caller passing uploadId -> 403 FORBIDDEN with 0 ingestProjectAsset calls
    const patAuth: AuthContext = {
      ...pilotAuth,
      authMethod: 'pat',
      pilotTurn: undefined,
    };
    await assert.rejects(
      () =>
        dispatchPilotTvTool(
          'opendesign_studio_action',
          {
            studio: 'tv',
            projectId: 'tv-proj-1',
            canvasId: 'canvas-1',
            action: 'bind_node_asset',
            params: { nodeId: 'n-prod-anchor', uploadId: chatUploadId },
          },
          patAuth,
          customPort,
          {
            readChatUploadBytes: async () => {
              throw new Error('must not be called without active Pilot chatId');
            },
          },
        ),
      (err: unknown) => err instanceof CloudError && err.status === 403,
    );
    assert.equal(ingestCalls, 2);

    // 5. Billing hard guard: { dryRun: null, quoteId } MUST fail validation with 0 downstream quote/produce calls
    const nullDryRunRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        requestId: 'req-null-dryrun',
        action: 'stage_produce',
        params: {
          dryRun: null,
          quoteId: 'q-confirmed',
          expectedRevision: '5',
          batchId: 'stage-keyframes',
        },
      },
      { auth: pilotAuth, supportsMcpAppsUi: false },
    );
    assert.equal(nullDryRunRes.isError, true);
    assert.equal(getQuoteStatusCalls, 0, 'dryRun:null must be blocked before reading quote status');
    assert.equal(executeProduceCalls, 0, 'dryRun:null must never slip into live paid execution');

    // 6. Paid stage_produce(dryRun=false, nodeIds=['n-prod-anchor', 'n-shot-1']) filters static anchor for exact fingerprint parity
    const paidSubsetRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        requestId: 'req-paid-subset',
        action: 'stage_produce',
        params: {
          dryRun: false,
          quoteId: 'q-confirmed',
          expectedRevision: '5',
          batchId: 'stage-keyframes',
          nodeIds: ['n-prod-anchor', 'n-shot-1'],
        },
      },
      { auth: pilotAuth, supportsMcpAppsUi: false },
    );
    assert.notEqual(paidSubsetRes.isError, true, JSON.stringify(paidSubsetRes.structuredContent));
    assert.equal(executeProduceCalls, 1);
    assert.equal(lastProduceInput?.nodeId, 'n-shot-1');
    assert.equal(
      lastProduceInput?.nodeIds,
      undefined,
      'single-node mixed static-anchor submission must send only nodeId and never unfiltered nodeIds',
    );

    // 6b. Multi-node mixed static-anchor submission forwards only filtered priced nodeIds
    const paidMultiSubsetRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        canvasId: 'canvas-1',
        requestId: 'req-paid-multi-subset',
        action: 'stage_produce',
        params: {
          dryRun: false,
          quoteId: 'q-confirmed-multi',
          expectedRevision: '5',
          batchId: 'stage-keyframes',
          nodeIds: ['n-prod-anchor', 'n-shot-1', 'n-shot-2'],
        },
      },
      { auth: pilotAuth, supportsMcpAppsUi: false },
    );
    assert.notEqual(paidMultiSubsetRes.isError, true, JSON.stringify(paidMultiSubsetRes.structuredContent));
    assert.equal(executeProduceCalls, 2);
    assert.equal(lastProduceInput?.nodeId, undefined);
    assert.deepEqual(lastProduceInput?.nodeIds, ['n-shot-1', 'n-shot-2']);

    // 7. Tri-modal static bound anchors (no prompt, no model, outputAssets bound) + string durationSec pass runTvCanvasAudit
    const auditReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'anc-img', type: 'image', data: { label: 'Product Photo', outputAssets: [{ id: 'a1' }] } },
        { id: 'anc-vid', type: 'video', data: { label: 'Gameplay Capture', aspectRatio: '9:16', durationSec: '2.5', outputAssets: [{ id: 'a2' }] } },
        { id: 'anc-aud', type: 'audio', data: { label: 'Brand Jingle', outputAssets: [{ id: 'a3' }] } },
        { id: 'ed-1', type: 'editor', data: { label: 'Final Cut', aspectRatio: '9:16' } },
      ],
      edges: [
        { source: 'anc-vid', target: 'ed-1' },
        { source: 'anc-aud', target: 'ed-1' },
      ],
    });
    assert.equal(auditReport.passed, true, JSON.stringify(auditReport.issues));
    assert.equal(auditReport.stats.totalVideoDurationSec, 3);

    // 8. 105-node summary view returns all 105 nodes with model & durationSec preserved and zero promptPreview bloat
    const summaryRead = await dispatcher.dispatch(
      'opendesign_project_read',
      { studio: 'tv', action: 'get', projectId: 'tv-proj-1' },
      { auth: pilotAuth, supportsMcpAppsUi: false },
    );
    assert.notEqual(summaryRead.isError, true);
    const nodeIndex = (summaryRead.structuredContent as { nodeIndex: Array<Record<string, unknown>> }).nodeIndex;
    assert.equal(nodeIndex.length, 105);
    assert.equal('promptPreview' in nodeIndex[1], false);
    assert.equal(nodeIndex[1].model, 'nano-banana-3');
    assert.equal(nodeIndex[2].durationSec, 3);
    assert.equal(nodeIndex[104].id, 'n-shot-104');
  });

  it('OPEND-8749/8750 E2E: canvas_audit inherits project record.aspectRatio when graph omits it, blocks polluted anchors, and passes cleanly after incremental repair before dry-run quoting', async () => {
    const auth = makePilotAuth();
    let revisionNum = 1;
    let liveGraph: TvCanvasGraphDocument = { nodes: [], edges: [] };
    const projectAspectRatio = '16:9';

    const e2ePort: PilotTvPort = {
      ...createMockTvPort().port,
      async getCanvas() {
        return {
          projectId: 'tv-proj-e2e',
          canvasId: 'canvas-e2e',
          name: 'Widescreen Suspense Ep 1',
          revision: String(revisionNum),
          aspectRatio: projectAspectRatio,
          graph: structuredClone(liveGraph),
          embedPath: '/opentv-app/projects/tv-proj-e2e/canvas/canvas-e2e?cloud=1&embed=studio',
        };
      },
      async authorCanvas(_actor, input) {
        if (input.graph) {
          liveGraph = structuredClone(input.graph);
        } else if (input.operations?.length) {
          for (const op of input.operations) {
            if (op.op === 'disconnect_nodes' && op.edgeId) {
              liveGraph.edges = liveGraph.edges.filter(e => e.id !== op.edgeId);
            } else if (op.op === 'connect_nodes' && op.edge) {
              liveGraph.edges.push(op.edge);
            } else if (op.op === 'update_node' && op.nodeId && op.data) {
              const found = liveGraph.nodes.find(n => n.id === op.nodeId);
              if (found) found.data = { ...found.data, ...op.data };
            }
          }
        }
        revisionNum += 1;
        return {
          requestId: input.requestId,
          projectId: input.projectId,
          canvasId: input.canvasId ?? 'canvas-e2e',
          revision: String(revisionNum),
          nodeCount: liveGraph.nodes.length,
          edgeCount: liveGraph.edges.length,
          graph: structuredClone(liveGraph),
          embedPath: '/opentv-app/projects/tv-proj-e2e/canvas/canvas-e2e?cloud=1&embed=studio',
        };
      },
      async previewQuote(_actor, input) {
        return {
          quoteId: 'q-e2e-anchors',
          projectId: input.projectId,
          canvasId: input.canvasId,
          expectedRevision: input.expectedRevision,
          batchId: input.batchId,
          inputFingerprint: 'fp-e2e',
          baselineCost: '400',
          retakeCap: '80',
          maxCost: '480',
          currency: 'credits',
          pricedNodeIds: input.nodeIds ?? ['char-lead', 'scene-harbor'],
          confirmed: false,
        };
      },
    };

    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: e2ePort });

    // 1. Author flawed widescreen drama graph (omits graph.aspectRatio & node aspectRatio, pollutes anchors with script, mixes TTS stage cue, leaves scene anchor orphan)
    const authored = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-e2e',
        canvasId: 'canvas-e2e',
        requestId: 'req-e2e-1',
        action: 'canvas_author',
        params: {
          expectedRevision: '1',
          graph: {
            nodes: [
              { id: 'scr-1', type: 'script', data: { label: 'Ep 1', prompt: 'Harbor confrontation at dawn.' } },
              { id: 'char-lead', type: 'image', data: { label: 'Lead Sheet', role: 'character', aspectRatio: '16:9', prompt: 'Neutral turnaround', model: 'nano-banana-3' } },
              { id: 'scene-harbor', type: 'image', data: { label: 'Harbor Pier', role: 'scene', aspectRatio: '16:9', prompt: 'Misty pier at dawn', model: 'nano-banana-3' } },
              { id: 'kf-1', type: 'image', data: { label: 'Shot 1 KF', mode: 'image-to-image', prompt: 'Lead poised at pier edge', model: 'nano-banana-3' } },
              { id: 'vid-1', type: 'video', data: { label: 'Shot 1', mode: 'image-to-video', durationSec: 4, generateAudio: false, prompt: 'Steps forward through mist', model: 'happywan-i2v' } },
              { id: 'vo-1', type: 'audio', data: { label: 'Shot 1 VO', audioTrackKind: 'voiceover', dialogueText: '（低沉男声，慢速）天亮之前，把证据交出来。', model: 'tts-v2' } },
              { id: 'ed-1', type: 'editor', data: { label: 'Final Cut', aspectRatio: '16:9', subtitles: [{ startSec: 0.3, endSec: 3.2, text: '天亮之前，把证据交出来。' }] } },
            ],
            edges: [
              { id: 'e-bad-char', source: 'scr-1', target: 'char-lead' },
              { id: 'e-bad-scene', source: 'scr-1', target: 'scene-harbor' },
              { id: 'e-char-kf1', source: 'char-lead', target: 'kf-1', targetHandle: 'ref_image' },
              { id: 'e-kf1-v1', source: 'kf-1', target: 'vid-1', targetHandle: 'first_frame' },
              { id: 'e-v1-ed', source: 'vid-1', target: 'ed-1' },
              { id: 'e-vo-ed', source: 'vo-1', target: 'ed-1' },
            ],
          },
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(authored.isError, true, JSON.stringify(authored.structuredContent));

    // 2. Run canvas_audit without params.targetAspectRatio -> inherits record.aspectRatio ('16:9') and flags all 4 defect categories
    const auditBefore = await dispatcher.dispatch(
      'opendesign_verify',
      { studio: 'tv', projectId: 'tv-proj-e2e', canvasId: 'canvas-e2e', verifier: 'canvas_audit' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(auditBefore.isError, true);
    const beforeReport = auditBefore.structuredContent as {
      passed: boolean;
      stats: { targetAspectRatio?: string; errorCount: number; warningCount: number };
      issues: Array<{ code: string; nodeId?: string; severity: string }>;
    };
    assert.equal(beforeReport.passed, false);
    assert.equal(beforeReport.stats.targetAspectRatio, '16:9');
    const beforeCodes = new Set(beforeReport.issues.map(i => i.code));
    assert.ok(beforeCodes.has('script_anchor_pollution'));
    assert.ok(beforeCodes.has('missing_node_aspect_ratio'));
    assert.ok(beforeCodes.has('voiceover_stage_direction'));
    assert.ok(beforeCodes.has('unlinked_scene_reference'));

    // 3. Apply incremental repair via canvas_author
    const repaired = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-e2e',
        canvasId: 'canvas-e2e',
        requestId: 'req-e2e-2',
        action: 'canvas_author',
        params: {
          expectedRevision: '2',
          operations: [
            { op: 'disconnect_nodes', edgeId: 'e-bad-char' },
            { op: 'disconnect_nodes', edgeId: 'e-bad-scene' },
            { op: 'connect_nodes', edge: { id: 'e-scene-kf1', source: 'scene-harbor', target: 'kf-1', targetHandle: 'ref_image' } },
            { op: 'update_node', nodeId: 'kf-1', data: { aspectRatio: '16:9' } },
            { op: 'update_node', nodeId: 'vid-1', data: { aspectRatio: '16:9' } },
            { op: 'update_node', nodeId: 'vo-1', data: { dialogueText: '天亮之前，把证据交出来。' } },
          ],
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(repaired.isError, true, JSON.stringify(repaired.structuredContent));

    // 4. Re-audit -> 0 errors and 0 warnings, then dry-run anchor stage quote succeeds at 0 spend
    const auditAfter = await dispatcher.dispatch(
      'opendesign_verify',
      { studio: 'tv', projectId: 'tv-proj-e2e', canvasId: 'canvas-e2e', verifier: 'canvas_audit' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(auditAfter.isError, true);
    const afterReport = auditAfter.structuredContent as {
      passed: boolean;
      stats: { errorCount: number; warningCount: number };
      issues: unknown[];
    };
    assert.equal(afterReport.passed, true, JSON.stringify(afterReport.issues));
    assert.equal(afterReport.stats.errorCount, 0);
    assert.equal(afterReport.stats.warningCount, 0, JSON.stringify(afterReport.issues));

    const dryQuote = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-e2e',
        canvasId: 'canvas-e2e',
        action: 'stage_produce',
        params: { dryRun: true, stage: 'casting', nodeIds: ['char-lead', 'scene-harbor'] },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(dryQuote.isError, true, JSON.stringify(dryQuote.structuredContent));
    const quoteResult = dryQuote.structuredContent as { dryRun: boolean; queuedJobs: number; confirmationRequired: boolean };
    assert.equal(quoteResult.dryRun, true);
    assert.equal(quoteResult.queuedJobs, 0);
    assert.equal(quoteResult.confirmationRequired, true);
  });

  it('OPEND-9236: opendesign_verify(canvas_audit) fetches live model capabilities via PilotTvPort and enforces maxInputImages/durations over HTTP', async () => {
    const auth = makePilotAuth();
    const requestedUrls: string[] = [];
    const graphWithCapViolations = {
      aspectRatio: '9:16',
      nodes: [
        { id: 'c1', type: 'image', data: { role: 'character', aspectRatio: '9:16', prompt: 'Lead A', model: 'img-m' } },
        { id: 'c2', type: 'image', data: { role: 'character', aspectRatio: '9:16', prompt: 'Lead B', model: 'img-m' } },
        { id: 's1', type: 'image', data: { role: 'scene', aspectRatio: '9:16', prompt: 'Hall', model: 'img-m' } },
        { id: 'v1', type: 'video', data: { mode: 'reference-to-video', aspectRatio: '9:16', durationSec: 12, generateAudio: true, prompt: 'Confrontation', model: 'vid-cap-2' } },
      ],
      edges: [
        { id: 'e1', source: 'c1', target: 'v1', targetHandle: 'ref_image' },
        { id: 'e2', source: 'c2', target: 'v1', targetHandle: 'ref_image' },
        { id: 'e3', source: 's1', target: 'v1', targetHandle: 'ref_image' },
      ],
    };

    const httpPort = createHttpPilotTvPort({
      baseUrl: 'http://127.0.0.1:4999',
      serviceToken: 'secret-cap-test',
      fetchImpl: (async (url: string | URL | Request) => {
        const strUrl = String(url);
        requestedUrls.push(strUrl);
        if (strUrl.includes('/models')) {
          return new Response(
            JSON.stringify({
              models: [
                {
                  id: 'opendesign:vid-cap-2',
                  modality: 'video',
                  supportedModes: ['text-to-video', 'image-to-video', 'reference-to-video'],
                  maxInputImages: 2,
                  supportedDurations: [5, 10],
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            projectId: 'tv-cap-1',
            canvasId: 'canvas-cap-1',
            name: 'Cap Audit',
            revision: '1',
            aspectRatio: '9:16',
            embedPath: '/opentv-app/project/tv-cap-1',
            graph: graphWithCapViolations,
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    const { result } = await dispatchPilotTvTool(
      'opendesign_verify',
      { studio: 'tv', projectId: 'tv-cap-1', verifier: 'canvas_audit' },
      auth,
      httpPort,
    );
    const report = result as {
      passed: boolean;
      issues: Array<{ code: string; nodeId?: string; severity: string }>;
    };
    assert.ok(requestedUrls.some(u => /\/internal\/opentv\/models\?workspaceId=/.test(u)), 'canvas_audit must fetch live model capabilities');
    assert.equal(report.passed, false);
    assert.ok(report.issues.some(i => i.code === 'input_images_exceeded' && i.nodeId === 'v1'), JSON.stringify(report.issues));
    assert.ok(report.issues.some(i => i.code === 'unsupported_shot_duration' && i.nodeId === 'v1'), JSON.stringify(report.issues));

    // Fail-open: when /models is temporarily unavailable (503), canvas_audit still runs deterministic checks.
    const degradedPort = createHttpPilotTvPort({
      baseUrl: 'http://127.0.0.1:4999',
      serviceToken: 'secret-cap-test',
      fetchImpl: (async (url: string | URL | Request) => {
        if (String(url).includes('/models')) {
          return new Response(JSON.stringify({ error: 'CATALOG_UNAVAILABLE' }), { status: 503 });
        }
        return new Response(
          JSON.stringify({
            projectId: 'tv-cap-1',
            canvasId: 'canvas-cap-1',
            name: 'Cap Audit',
            revision: '1',
            aspectRatio: '9:16',
            embedPath: '/opentv-app/project/tv-cap-1',
            graph: graphWithCapViolations,
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });
    const degraded = await dispatchPilotTvTool(
      'opendesign_verify',
      { studio: 'tv', projectId: 'tv-cap-1', verifier: 'canvas_audit' },
      auth,
      degradedPort,
    );
    assert.equal((degraded.result as { verifier: string }).verifier, 'canvas_audit');
  });

  it('presents interactive branching dramas via explicit storyId, auto-falls back on seed-only canvases, and guards invalid/missing storyIds', async () => {
    const seedOnlyGraph: TvCanvasGraphDocument = {
      aspectRatio: '9:16',
      nodes: [
        { id: 'node-initial-prompt', type: 'text', data: { label: 'Initial Brief', prompt: 'Suspense interactive drama' } },
      ],
      edges: [],
    };
    const mock = createMockTvPort(seedOnlyGraph);
    mock.port.getInteractiveStory = async (_actor, input) => {
      if (input.storyId && input.storyId !== 'story-midnight-1') return null;
      return {
        id: 'story-midnight-1',
        projectId: input.projectId,
        title: 'Midnight Elevator',
        revision: 'rev-ig-2',
        sourceCanvasId: 'canvas-1',
        updatedAt: '2026-12-23T13:00:00.000Z',
        startNodeId: 's1',
        nodes: [
          { id: 's1', title: 'Lobby', role: 'branch', choices: [{ id: 'c1', label: 'Enter', targetNodeId: 'e1' }] },
          { id: 'e1', title: 'Dawn', role: 'ending', ending: { id: 'end-1', title: 'Dawn', kind: 'good' } },
        ],
      };
    };
    mock.port.listInteractiveStories = async (_actor, input) => ({
      stories: [
        {
          id: 'story-midnight-1',
          projectId: input.projectId,
          title: 'Midnight Elevator',
          revision: 'rev-ig-2',
          sourceCanvasId: 'canvas-1',
          updatedAt: '2026-12-23T13:00:00.000Z',
          startNodeId: 's1',
          nodes: [
            { id: 's1', title: 'Lobby', role: 'branch', choices: [{ id: 'c1', label: 'Enter', targetNodeId: 'e1' }] },
            { id: 'e1', title: 'Dawn', role: 'ending', ending: { id: 'end-1', title: 'Dawn', kind: 'good' } },
          ],
        },
      ],
    });
    mock.port.interactiveStory = async (_actor, input) => ({
      projectId: input.projectId,
      storyId: 'story-midnight-1',
      saved: true,
      story: {
        id: 'story-midnight-1',
        projectId: input.projectId,
        title: 'Midnight Elevator',
        revision: 'rev-ig-2',
        sourceCanvasId: 'canvas-1',
        startNodeId: 's1',
        nodes: [],
      },
    });

    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: mock.port });
    const auth = makePilotAuth();

    // 1. interactive_story write returns embedPath pointing to the interactive workbench
    const createdStory = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        projectId: 'tv-proj-1',
        action: 'interactive_story',
        params: {
          subAction: 'create',
          title: 'Midnight Elevator',
          aspectRatio: '9:16',
          story: {
            startNodeId: 's1',
            nodes: [
              { id: 's1', title: 'Lobby', role: 'branch', choices: [{ id: 'c1', label: 'Enter', targetNodeId: 'e1' }] },
              { id: 'e1', title: 'Dawn', role: 'ending', ending: { id: 'end-1', title: 'Dawn', kind: 'good' } },
            ],
          },
        },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(createdStory.isError, true, JSON.stringify(createdStory.structuredContent));
    assert.equal(
      (createdStory.structuredContent as { embedPath?: string }).embedPath,
      '/opentv-app/projects/tv-proj-1/interactive/canvas-1?cloud=1&embed=studio&story=story-midnight-1&rev=rev-ig-2',
    );

    // 2. Explicit storyId presents interactive artifact with revision & interactive embedPath
    const explicitPresent = await dispatcher.dispatch(
      'opendesign_present',
      { target: 'artifact', studio: 'tv', projectId: 'tv-proj-1', storyId: 'story-midnight-1' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(explicitPresent.isError, true, JSON.stringify(explicitPresent.structuredContent));
    const explicitBody = explicitPresent.structuredContent as {
      storyId?: string;
      revision?: string;
      embedPath?: string;
      artifact?: { id?: string; kind?: string; subtitle?: string; revision?: string; url?: string };
    };
    assert.equal(explicitBody.storyId, 'story-midnight-1');
    assert.equal(explicitBody.revision, 'rev-ig-2');
    assert.equal(explicitBody.artifact?.id, 'tv-interactive:tv-proj-1:story-midnight-1');
    assert.equal(explicitBody.artifact?.kind, 'web');
    assert.equal(explicitBody.artifact?.subtitle, 'TV Interactive Story');
    assert.equal(explicitBody.artifact?.revision, 'rev-ig-2');
    assert.match(explicitBody.embedPath ?? '', /^\/opentv-app\/projects\/tv-proj-1\/interactive\/canvas-1\?.*story=story-midnight-1/);

    // 3. Omitting storyId & canvasId on a seed-only canvas (`node-initial-prompt`) auto-presents the interactive story
    const fallbackPresent = await dispatcher.dispatch(
      'opendesign_present',
      { target: 'artifact', studio: 'tv', projectId: 'tv-proj-1' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(fallbackPresent.isError, true, JSON.stringify(fallbackPresent.structuredContent));
    assert.equal(
      (fallbackPresent.structuredContent as { artifact?: { id?: string } }).artifact?.id,
      'tv-interactive:tv-proj-1:story-midnight-1',
    );

    // 4. Non-regression: when canvas has authored nodes, omitting storyId still presents the canvas
    mock.setCanvas({ ...mock.getCanvas(), graph: sampleCanvasGraph() });
    const authoredCanvasPresent = await dispatcher.dispatch(
      'opendesign_present',
      { target: 'artifact', studio: 'tv', projectId: 'tv-proj-1' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(authoredCanvasPresent.isError, true, JSON.stringify(authoredCanvasPresent.structuredContent));
    assert.equal(
      (authoredCanvasPresent.structuredContent as { artifact?: { id?: string } }).artifact?.id,
      'tv:tv-proj-1:canvas-1',
    );

    // 5. Missing storyId -> 404 NOT_FOUND; invalid storyId format -> rejected; workspace_surface + storyId -> rejected
    const missingStory = await dispatcher.dispatch(
      'opendesign_present',
      { target: 'artifact', studio: 'tv', projectId: 'tv-proj-1', storyId: 'story-missing' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(missingStory.isError, true);
    assert.equal((missingStory.structuredContent?.error as { code?: string })?.code, 'NOT_FOUND');

    const badStory = await dispatcher.dispatch(
      'opendesign_present',
      { target: 'artifact', studio: 'tv', projectId: 'tv-proj-1', storyId: '../escape' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(badStory.isError, true);

    const surfaceWithStory = await dispatcher.dispatch(
      'opendesign_present',
      { target: 'workspace_surface', surface: 'templates', storyId: 'story-midnight-1' },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(surfaceWithStory.isError, true);
  });
});

describe('Super Agent short-drama conversation', () => {
  const auth = makePilotAuth({ authUserId: 'auth-1', appUserId: 'app-1', amrWorkspaceMemberId: 'member-1' });
  const ids = { analysisId: 'source-1', runId: 'run-1' };
  const videoUrl = 'https://www.bilibili.com/video/BV1vLtj65EvB';
  const args = (params: Record<string, unknown>) => ({ studio: 'tv', action: 'adapt_drama', params });

  it('routes a source, decision, script and canvas through the same TV tool without production', async () => {
    const called: string[] = [];
    const requests: Record<string, unknown>[] = [];
    const analysis = { id: ids.analysisId, sourceTitle: '演示', logline: '情节'.repeat(1800), suggestions: [{ id: 'q' }, { id: 'r' }] };
    const draft = { ...ids, revision: 3, shots: [{ index: 1, durationSec: 12 }, { index: 2, durationSec: 18 }] };
    const port = createHttpPilotTvPort({
      baseUrl: 'https://tv.internal', serviceToken: 'service',
      fetchImpl: async (url, init) => {
        assert.equal(new URL(String(url)).pathname, '/api/internal/opentv/adapt');
        const headers = new Headers(init?.headers);
        assert.equal(headers.get('x-od-pilot-turn-id'), 'og-turn:chat-tv-1:turn-tv-1');
        assert.equal(headers.get('x-od-auth-user-id'), 'auth-1');
        assert.equal(headers.get('x-od-app-user-id'), 'app-1');
        assert.equal(headers.get('x-od-member-id'), 'member-1');
        assert.equal(headers.has('cookie'), false);
        assert.equal(headers.has('authorization'), false);
        const { subAction, params } = JSON.parse(String(init?.body));
        called.push(subAction);
        requests.push(params);
        if (subAction === 'get') return Response.json({ analysis, activeRunId: ids.runId, runStatus: 'analyzed', status: 'succeeded' });
        if (subAction === 'build_workflow') return Response.json({
          ...ids, status: 'succeeded', workflow: {
            ...draft, projectId: 'proj-1', canvasId: 'canvas-1', adaptedTitle: 'The letter', nodeCount: 2,
            shots: draft.shots.map(shot => ({ ...shot, dialogue: '一段很长的对白'.repeat(8000) })),
          },
        });
        if (subAction === 'status' && params.jobId === 'job-failed') return Response.json({
          ...ids, status: 'failed', kind: 'adapt_draft_script', jobId: params.jobId, errorCode: 'ADAPT_DIALOGUE_TIMING_CONFLICT',
        });
        if (subAction === 'status') return Response.json({
          analysis, ...ids, jobId: params.jobId, status: 'succeeded', ...(params.jobId === 'job-b' ? { draft } : {}),
        });
        const writing = subAction === 'draft_script';
        return Response.json({ ...ids, status: 'queued', kind: writing ? 'adapt_draft_script' : 'adapt_analyze', jobId: writing ? 'job-b' : 'job-a' });
      },
    });
    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: port });
    const send = async (params: Record<string, unknown>) => {
      const res = await dispatcher.dispatch('opendesign_studio_action', args(params), { auth, supportsMcpAppsUi: false });
      assert.notEqual(res.isError, true, JSON.stringify(res.structuredContent));
      assert.doesNotMatch(JSON.stringify(res.structuredContent), /auth-1|app-1|turn-tv-1/);
      return res.structuredContent as Record<string, unknown>;
    };
    const storyText = 'A train arrives carrying a letter from the future.';
    const start = await send({ subAction: 'analyze', storyText });
    assert.equal(start.status, 'queued');
    assert.equal(start.background, true);
    assert.match(String(start.nextStep), /Do not poll, resubmit/);
    assert.equal(requests[0].storyText, storyText);
    const done = await send({ subAction: 'status', ...ids, jobId: start.jobId });
    assert.match(JSON.stringify(done).slice(0, 300), /"phase":"analysis"/);
    assert.equal(done.runId, ids.runId);
    assert.equal(done.directionOrder, 'q,r');
    assert.match(String(done.nextStep), /Honor the current user selection without asking again/);
    assert.equal(done.background, undefined);
    const resume = await send({ subAction: 'get', analysisId: ids.analysisId });
    assert.equal(resume.runId, ids.runId);
    assert.equal(resume.status, 'succeeded');
    const writing = await send({ subAction: 'draft_script', ...ids, customDirection: '从妹妹的角度重写', targetDurationSec: 30 });
    assert.equal(writing.background, true);
    assert.equal(requests[3].targetDurationSec, 30);
    assert.equal(requests[3].customDirection, '从妹妹的角度重写');
    const ready = await send({ subAction: 'status', ...ids, jobId: writing.jobId });
    assert.match(JSON.stringify(ready).slice(0, 300), /"phase":"draft","revision":3/);
    assert.match(String(ready.nextStep), /60 seconds per episode/);
    assert.match(String(ready.nextStep), /expectedDraftRevision/);
    const canvas = await send({ subAction: 'build_workflow', ...ids, expectedDraftRevision: ready.revision });
    assert.equal(requests[5].expectedDraftRevision, 3);
    assert.equal(canvas.nextStep, undefined);
    assert.equal(canvas.phase, 'workflow');
    assert.equal(ready.savedDurationSec, 30);
    assert.equal(canvas.savedDurationSec, ready.savedDurationSec);
    assert.ok(Buffer.byteLength(JSON.stringify(canvas)) < 2400);
    assert.equal((canvas.workflow as Record<string, unknown>).shotCount, 2);
    assert.equal(builtAdaptationCanvas(canvas)?.id, 'tv:proj-1:canvas-1');
    assert.equal(builtAdaptationCanvas(canvas)?.title, 'The letter');
    assert.equal(canvas.revision, ready.revision);
    assert.equal(canvas.canvasId, 'canvas-1');
    assert.equal(canvas.embedPath, '/opentv-app/projects/proj-1/canvas/canvas-1?cloud=1&embed=studio');
    const conflict = await send({ subAction: 'status', ...ids, jobId: 'job-failed' });
    assert.match(String(conflict.nextStep), /dialogue did not fit/);
    assert.match(String(conflict.nextStep), /explicitly requests a retry.*draft_script once.*without asking again/);
    assert.match(String(conflict.nextStep), /Do not poll, resubmit/);
    assert.deepEqual(called, ['analyze', 'status', 'get', 'draft_script', 'status', 'build_workflow', 'status']);
  });

  it('binds only a verified video in the active chat and verifies the transferred bytes', async () => {
    const uploadId = 'a-video';
    const bytes = Buffer.from('chat video bytes');
    const digest = createHash('sha256').update(bytes).digest('hex');
    const seen: string[] = [];
    const port = createHttpPilotTvPort({
      baseUrl: 'https://tv.internal', serviceToken: 'service',
      fetchImpl: async (url, init) => {
        const path = new URL(String(url)).pathname;
        seen.push(path);
        if (path.endsWith('/ingest')) {
          const headers = new Headers(init?.headers);
          assert.equal(headers.get('x-od-pilot-turn-id'), 'og-turn:chat-tv-1:turn-tv-1');
          assert.equal(headers.get('x-od-asset-sha256'), digest);
          assert.deepEqual(init?.body, bytes);
          return Response.json({ blobSha256: digest });
        }
        assert.deepEqual(JSON.parse(String(init?.body)).params, { subAction: 'analyze', blobSha256: digest });
        return Response.json({ ...ids, jobId: 'job-1', status: 'queued' });
      },
    });
    const video = { uploadId, filename: 'test.mp4', sizeBytes: bytes.length, mimeType: 'video/mp4', bytes };
    const invoke = (actor: AuthContext, mimeType = video.mimeType) => dispatchPilotTvTool('opendesign_studio_action',
      args({ subAction: 'analyze', uploadId }), actor, port, {
        readChatUploadBytes: async (ctx, input) => {
          assert.equal(ctx.pilotTurn?.chatId, 'chat-tv-1');
          assert.equal(input.uploadId, uploadId);
          return { ...video, mimeType };
        },
      });
    await assert.rejects(invoke(makePilotAuth()), /verified Pilot/);
    await assert.rejects(invoke(auth, 'image/png'), /Attach a video/);
    assert.deepEqual(seen, []);
    const uploaded = await invoke(auth);
    assert.equal(uploaded.result.status, 'queued');
    assert.deepEqual(seen, ['/api/internal/opentv/adapt/ingest', '/api/internal/opentv/adapt']);
  });

  it('rejects platform pages and direct sources even in verified Pilot conversations', async () => {
    const mock = createMockTvPort();
    const pages = ['www.bilibili.com', 'b23.tv', 'douyin.com', 'youtu.be', 'm.youtube.com', 'xiaohongshu.com', 'xhslink.com', 'tiktok.com'];
    const blockedOnly = ['bilivideo.com', 'iesdouyin.com', 'douyinvod.com', 'xhscdn.com', 'youtube-nocookie.com', 'tiktokv.com'];
    const submit = (videoUrl: string) =>
      dispatchPilotTvTool('opendesign_studio_action', args({ subAction: 'analyze', videoUrl }), auth, mock.port);
    for (const host of [...pages, ...blockedOnly]) {
      const url = new URL(`https://${host}/video/123`);
      assert.equal(inspectTvReferenceUrl(url.href).allowed, false, host);
      assert.equal(isTvAdaptPlatformHost(host), requiresPlatformResolver(url), host);
      await assert.rejects(submit(url.href), host);
    }
    for (const host of ['notbilibili.com', 'youtube.com.example.org', 'b23.tv.']) {
      assert.equal(isTvAdaptPlatformHost(host), false, host);
    }
    await assert.rejects(submit('https://x.com/example/status/123'));
    await assert.rejects(submit('https://x.com/example'));
    const direct = 'https://media.example.com/clip.mp4';
    for (const params of [{ videoUrl: direct }, { referenceUrl: direct }, { sourceUrl: direct }, { storyText: direct }]) {
      await assert.rejects(dispatchPilotTvTool('opendesign_studio_action', args({ subAction: 'analyze', ...params }), auth, mock.port));
    }
    assert.equal(mock.calls.adaptDrama, 0);
  });

  it('gives the same upload-only guidance for nested references and top-level prompts', async () => {
    const mock = createMockTvPort();
    const story = { subAction: 'analyze', storyText: 'The train is late.' };
    for (const request of [
      args({ ...story, notes: { description: 'Adapt ' + videoUrl } }),
      args({ ...story, notes: { videoUrl: 'https://cdn.example.com/file.mp4' } }),
      { ...args(story), prompt: 'Adapt ' + videoUrl },
    ]) {
      await assert.rejects(dispatchPilotTvTool('opendesign_studio_action', request, auth, mock.port), error => {
        assert.ok(error instanceof CloudError);
        assert.match(error.message, /Upload a local video/);
        assert.doesNotMatch(JSON.stringify(error.details), /direct_public_mp4_url/);
        return true;
      });
    }
    assert.equal(mock.calls.adaptDrama, 0);
  });

  it('does not expand platform imports to nested prompts, credentials, unverified sessions or other actions', async () => {
    const mock = createMockTvPort();
    for (const [actor, params] of [
      [makePilotAuth(), { subAction: 'analyze', videoUrl, authUserId: 'auth-1', appUserId: 'app-1' }],
      [auth, { subAction: 'analyze', videoUrl: videoUrl.replace('www.', 'user:pass@www.') }],
      [auth, { subAction: 'analyze', videoUrl, title: videoUrl }],
      [auth, { subAction: 'analyze', storyText: videoUrl }],
      [auth, { subAction: 'analyze', videoUrl: 'https://127.0.0.1/video.mp4' }],
      [auth, { subAction: 'analyze', videoUrl, uploadId: 'second' }],
      [makePilotAuth({ scopes: ['mcp:tools', 'projects:write'] }), { subAction: 'analyze', blobSha256: 'c'.repeat(64) }],
      [auth, { subAction: 'draft_script', videoUrl }],
    ] as const) {
      await assert.rejects(dispatchPilotTvTool('opendesign_studio_action', args(params), actor, mock.port));
    }
    assert.equal(mock.calls.adaptDrama, 0);
  });

  it('SHD-1074: maps UNAVAILABLE_CLOUD_MODEL and entitlement/balance errors out of invalid_arguments and forwards x-od-app-user-id', async () => {
    for (const status of [400, 403]) {
      const err = mapInternalTvError(status, {
        error: 'UNAVAILABLE_CLOUD_MODEL',
        code: 'UNAVAILABLE_CLOUD_MODEL',
        retryable: false,
        unavailableModalities: ['image', 'video'],
        message: 'UNAVAILABLE_CLOUD_MODEL: No cloud image/video models are currently available in this workspace.',
      });
      assert.equal(err.code, 'CLOUD_MODEL_UNAVAILABLE');
      assert.equal(err.retryable, false);
      assert.equal(err.details?.legacyCode, 'UNAVAILABLE_CLOUD_MODEL');
      assert.deepEqual(err.details?.unavailableModalities, ['image', 'video']);
      assert.deepEqual(classifyMcpToolError(err, 'product'), { code: 'forbidden', category: 'user' });
    }

    // Fixable HTTP 400 UNAVAILABLE_CLOUD_MODEL when workspace HAS available models stays INVALID_ARGUMENT (not retryable=false)
    const fixableSlug = mapInternalTvError(400, {
      error: 'UNAVAILABLE_CLOUD_MODEL',
      code: 'UNAVAILABLE_CLOUD_MODEL',
      invalidNodes: [{ nodeId: 'sfx-1', nodeType: 'audio', reason: 'capability_not_model' }],
      availableModels: { image: ['nano-banana-3'], video: ['happywan'], audio: { tts: ['byteplus-tts-2'], music: [], sfx: [] } },
      message: 'UNAVAILABLE_CLOUD_MODEL: Node "sfx-1" is not a valid cloud model ID.',
    });
    assert.equal(fixableSlug.code, 'INVALID_ARGUMENT');
    assert.equal(fixableSlug.retryable, undefined);
    assert.deepEqual(classifyMcpToolError(fixableSlug, 'product'), { code: 'invalid_arguments', category: 'product' });

    // Rolling-deploy safe: legacy HTTP 400 UNAVAILABLE_CLOUD_MODEL with empty availableModels still maps to CLOUD_MODEL_UNAVAILABLE
    const legacyEmpty = mapInternalTvError(400, {
      error: 'UNAVAILABLE_CLOUD_MODEL',
      code: 'UNAVAILABLE_CLOUD_MODEL',
      invalidNodes: [{ nodeId: 'img-1', nodeType: 'image', reason: 'unavailable_model' }],
      availableModels: { image: [], video: [], audio: { tts: [], music: [], sfx: [] } },
      message: 'UNAVAILABLE_CLOUD_MODEL: No cloud image models are currently available in this workspace.',
    });
    assert.equal(legacyEmpty.code, 'CLOUD_MODEL_UNAVAILABLE');
    assert.equal(legacyEmpty.retryable, false);
    assert.deepEqual(classifyMcpToolError(legacyEmpty, 'product'), { code: 'forbidden', category: 'user' });

    const balErr = mapInternalTvError(402, { error: 'INSUFFICIENT_BALANCE', message: 'Insufficient credits' });
    assert.equal(balErr.code, 'INSUFFICIENT_BALANCE');
    assert.equal(balErr.retryable, false);
    assert.deepEqual(classifyMcpToolError(balErr, 'product'), { code: 'insufficient_balance', category: 'user' });

    // Defensive fallback if an older caller wraps non-retryable UNAVAILABLE_CLOUD_MODEL under INVALID_ARGUMENT
    const wrapped = new CloudError('INVALID_ARGUMENT', 'UNAVAILABLE_CLOUD_MODEL', {
      status: 400,
      retryable: false,
      details: { legacyCode: 'UNAVAILABLE_CLOUD_MODEL', unavailableModalities: ['image'] },
    });
    assert.deepEqual(classifyMcpToolError(wrapped, 'product'), { code: 'forbidden', category: 'user' });

    // tvActorFromAuth + createHttpPilotTvPort propagates x-od-app-user-id even without adapt_drama pilotIdentity
    let capturedAppUserId: string | null = null;
    const httpPort = createHttpPilotTvPort({
      baseUrl: 'http://opentv.internal',
      serviceToken: 'svc-tok',
      fetchImpl: async (_url, init) => {
        capturedAppUserId = new Headers(init?.headers).get('x-od-app-user-id');
        return new Response(JSON.stringify({ models: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });
    const actor = tvActorFromAuth(makePilotAuth({ appUserId: 'app-user-9269' }));
    assert.equal(actor.appUserId, 'app-user-9269');
    await httpPort.listModelCapabilities!(actor);
    assert.equal(capturedAppUserId, 'app-user-9269');
  });

  it('OPEND-9230: stage_produce(dryRun=true) returns two-decimal USD fields and token-billing display note for text-only batches', async () => {
    const graph = sampleCanvasGraph();
    const mock = createMockTvPort(graph);
    const basePreview = mock.port.previewQuote;
    mock.port.previewQuote = async (actor, req) => {
      const card = await basePreview(actor, req);
      if (req.nodeId === 'txt_only') {
        return {
          ...card,
          baselineCost: '0',
          baselineCostUsd: 0,
          retakeCap: '0',
          retakeCapUsd: 0,
          usageBilledTextNodeCount: 1,
          pricedNodeIds: ['txt_only'],
        };
      }
      return {
        ...card,
        baselineCost: '181660',
        baselineCostUsd: 18.166,
        retakeCap: '36332',
        retakeCapUsd: 3.6332,
      };
    };

    const dispatcher = new McpToolDispatcher(makeCloudConfig(), { pilotTv: mock.port });
    const auth = makePilotAuth();

    const paidRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        action: 'stage_produce',
        projectId: 'tv-proj-1',
        requestId: 'req-9230-paid',
        params: { dryRun: true, stage: 'production' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(paidRes.isError, true, JSON.stringify(paidRes.structuredContent));
    const paidPayload = paidRes.structuredContent as Record<string, unknown>;
    assert.equal(paidPayload.estimatedCostUsd, 18.166);
    assert.equal(paidPayload.estimatedCostFormatted, '$18.17');
    assert.equal(paidPayload.retakeCapUsd, 3.6332);
    assert.equal(paidPayload.retakeCapFormatted, '$3.63');
    assert.match(String(paidPayload.pricingDisplayNote), /\$18\.17/);
    assert.match(String(paidPayload.pricingDisplayNote), /never raw credits integers/i);
    assert.equal((paidPayload.quote as TvInternalQuoteCard).baselineCostUsd, 18.166);
    assert.equal((paidPayload.quote as TvInternalQuoteCard).retakeCapUsd, 3.6332);

    const textRes = await dispatcher.dispatch(
      'opendesign_studio_action',
      {
        studio: 'tv',
        action: 'stage_produce',
        projectId: 'tv-proj-1',
        requestId: 'req-9230-text',
        params: { dryRun: true, nodeId: 'txt_only' },
      },
      { auth, supportsMcpAppsUi: false },
    );
    assert.notEqual(textRes.isError, true, JSON.stringify(textRes.structuredContent));
    const textPayload = textRes.structuredContent as Record<string, unknown>;
    assert.equal(textPayload.estimatedCostUsd, 0);
    assert.equal(textPayload.estimatedCostFormatted, 'Billed by actual token usage');
    assert.equal(textPayload.usageBilledTextNodeCount, 1);
    assert.match(String(textPayload.pricingDisplayNote), /actual LLM token usage/i);
  });
});
