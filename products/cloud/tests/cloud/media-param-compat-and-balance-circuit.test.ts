import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { accountPaths, modelsGeneratePath } from '../../gateway/account-paths.ts';
import { externalMediaTools } from '../../shared/external-media-mcp.ts';
import { assetUseTool } from '../../shared/cloud-asset-tools.ts';
import type { Model } from '../../shared/gateway.ts';
import { InMemoryAuthCache, InMemoryAuthStore } from '../../src/auth/index.ts';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import { CloudError, isCloudError } from '../../src/contracts/errors.ts';
import type { Database } from '../../src/db/client.ts';
import { jobs } from '../../src/db/schema/jobs.ts';
import { createApiApp, type ApiEventBusPort, type ApiQueuesPort } from '../../src/entrypoints/api.ts';
import { serializeJob } from '../../src/entrypoints/media-job-response.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { InMemoryMcpSessionStore } from '../../src/mcp/index.ts';
import {
  completeImageOutputProfile,
  normalizeImageParameters,
  normalizeImagePixelSize,
} from '../../src/services/image-profile-compat.ts';
import {
  MEDIA_BALANCE_CIRCUIT_TTL_MS,
  clearMediaBalanceCircuit,
  isInsufficientBalanceError,
  isMediaBalanceCircuitOpen,
  resetMediaBalanceCircuitForTests,
  tripMediaBalanceCircuit,
  type MediaBalanceCircuitRedis,
} from '../../src/services/media-balance-circuit.ts';
import {
  extractInvalidInputTrackingFields,
  runMediaGenerationPreflight,
  validateCatalogModelExists,
  validateImageProfileWithGuidance,
  validateImageReferencesWithGuidance,
} from '../../src/services/media-preflight-guidance.ts';
import { GatewayError, type PlatformModelGateway } from '../../src/services/model-gateway.ts';
import { generateDeterministicPng, MockModelGateway } from '../../src/services/mock-model-adapter.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import type { WelcomeBootstrapService } from '../../src/services/welcome-bootstrap.ts';
import { classifyMediaGenerationFailure } from '../../src/workers/media-generate-failure.ts';
import { processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { validateV2Event } from '../../tracking/v2/contract.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';
import { InMemoryStorage, JID_A, PID_A, WID_A } from './worker-media-fixtures.ts';

const SILENT_LOGGER = createLogger({ level: 'error', sink: () => {} });
const PLACEHOLDER_SECRET = 's'.repeat(32);
const MODELS_JOBS_BASE_PATH = modelsGeneratePath.replace(/\/generate$/, '/jobs');

function makeCatalog(): Model[] {
  return [
    {
      id: 'opendesign:seedream-5.5', provider: 'opendesign', modelId: 'seedream-5.5',
      label: 'Seedream 5.5', modality: 'image', mode: 'text-to-image', source: 'live', maxInputImages: 1,
      nativeOptions: { profiles: { generations: { default: { aspect_ratio: '1:1', resolution: '2K' }, profiles: [{ aspect_ratio: '1:1', resolution: '2K' }] } } },
    },
    {
      id: 'opendesign:seedream-5.5-fixed-size', provider: 'opendesign', modelId: 'seedream-5.5-fixed-size',
      label: 'Seedream 5.5 Fixed Size', modality: 'image', mode: 'text-to-image', source: 'live', maxInputImages: 0,
      nativeOptions: { sizes: ['1K', '2K'] },
    },
    {
      id: 'opendesign:seedream-5.0-flash', provider: 'opendesign', modelId: 'seedream-5.0-flash',
      label: 'Seedream 5.0 Flash', modality: 'image', mode: 'text-to-image', source: 'live', maxInputImages: 4,
      nativeOptions: {
        profiles: {
          generations: {
            default: { aspect_ratio: '1:1', resolution: '2K' },
            profiles: [
              { aspect_ratio: '1:1', resolution: '1K' }, { aspect_ratio: '1:1', resolution: '2K' },
              { aspect_ratio: '16:9', resolution: '1K' }, { aspect_ratio: '16:9', resolution: '2K' },
              { aspect_ratio: '9:16', resolution: '2K' }, { aspect_ratio: '3:2', resolution: '2K' },
              { aspect_ratio: '2:3', resolution: '2K' },
            ],
            legacyAliases: {
              '1024x1024': { aspect_ratio: '1:1', resolution: '1K' },
              '1920x1080': { aspect_ratio: '16:9', resolution: '2K' },
            },
          },
          edits: {
            default: { aspect_ratio: '16:9', resolution: '1K' },
            profiles: [{ aspect_ratio: '16:9', resolution: '1K' }, { aspect_ratio: '1:1', resolution: '1K' }],
          },
        },
      },
    },
    {
      id: 'opendesign:gpt-image-2.6-flare', provider: 'opendesign', modelId: 'gpt-image-2.6-flare',
      label: 'GPT Image 2.6 Flare', modality: 'image', mode: 'text-to-image', source: 'live', maxInputImages: 6,
      nativeOptions: {
        profiles: {
          generations: {
            default: { aspect_ratio: '16:9', resolution: '1K' },
            profiles: [
              { aspect_ratio: '16:9', resolution: '1K' }, { aspect_ratio: '16:9', resolution: '2K' },
              { aspect_ratio: '1:1', resolution: '1K' },
            ],
          },
        },
      },
    },
    {
      id: 'opendesign:nano-banana-4-lite', provider: 'opendesign', modelId: 'nano-banana-4-lite',
      label: 'Nano Banana 4 Lite', modality: 'image', mode: 'text-to-image', source: 'live', maxInputImages: 2,
      nativeOptions: {
        profiles: {
          generations: {
            default: { aspect_ratio: '1:1', resolution: '1K' },
            profiles: [{ aspect_ratio: '1:1', resolution: '1K' }, { aspect_ratio: '16:9', resolution: '1K' }],
          },
        },
      },
    },
  ];
}

class FakeSharedRedis implements MediaBalanceCircuitRedis {
  readonly store = new Map<string, { value: string; expiresAt: number }>();
  readonly setCalls: Array<{ key: string; value: string; ttlSec: number }> = [];
  failNext = false;
  nowMs = 1_700_000_000_000;

  async get(key: string): Promise<string | null> {
    if (this.failNext) throw new Error('redis_unavailable');
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.nowMs) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, _expiryMode: 'EX', ttlSec: number): Promise<'OK'> {
    if (this.failNext) throw new Error('redis_unavailable');
    this.setCalls.push({ key, value, ttlSec });
    this.store.set(key, { value, expiresAt: this.nowMs + ttlSec * 1000 });
    return 'OK';
  }

  async del(...keys: string[]): Promise<number> {
    if (this.failNext) throw new Error('redis_unavailable');
    let removed = 0;
    for (const key of keys) {
      if (this.store.delete(key)) removed += 1;
    }
    return removed;
  }
}

function createPosthogCapture() {
  const events: Array<{ event: string; uuid?: string; distinct_id?: string; properties: Record<string, unknown> }> = [];
  const fetchFn: typeof fetch = async (_url, init) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as {
      batch?: Array<{ event: string; uuid?: string; distinct_id?: string; properties: Record<string, unknown> }>;
    };
    if (Array.isArray(parsed.batch)) events.push(...parsed.batch);
    return new Response(JSON.stringify({ status: 1 }), { status: 200 });
  };
  return { events, fetchFn };
}

function makeJobRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = new Date();
  return {
    id: JID_A, workspaceId: WID_A, projectId: null, kind: 'media_generate',
    state: 'queued', stage: 'queued', progress: 0, claimToken: null, workerId: null,
    remoteId: null, remoteTerminal: false, savePending: false, failureStage: null,
    errorCode: null, errorMessage: null, requestId: null, idempotencyKey: null, requestHash: '',
    inputPayload: {
      modality: 'image', mode: 'text-to-image', modelId: 'seedream-5.0-flash',
      prompt: 'Test prompt', parameters: { aspect_ratio: '1:1', resolution: '1K' },
    },
    resultJson: null, createdAt: now, updatedAt: now, startedAt: null, terminalAt: null,
    ...overrides,
  };
}

function createLightweightCloudApi(options: {
  catalog?: Model[];
  balanceCircuitRedis?: MediaBalanceCircuitRedis;
  initialJobs?: Array<typeof jobs.$inferSelect>;
  onBillingSummary?: () => Promise<Record<string, unknown>>;
} = {}) {
  const catalog = options.catalog ?? makeCatalog();
  const jobRows: Array<typeof jobs.$inferSelect> = [...(options.initialJobs ?? [])];
  const enqueuedMedia: unknown[] = [];

  const db = {
    select(fields?: Record<string, unknown>) {
      let targetTable: unknown;
      const promise = Promise.resolve().then(() =>
        fields && 'count' in fields ? [{ count: 0 }] : targetTable === jobs ? [...jobRows] : [],
      );
      const chain = Object.assign(promise, {
        from(t: unknown) { targetTable = t; return chain; },
        innerJoin() { return chain; },
        leftJoin() { return chain; },
        where() { return chain; },
        orderBy() { return chain; },
        limit() { return chain; },
        offset() { return chain; },
        for() { return chain; },
      });
      return chain;
    },
    insert(table: unknown) {
      return {
        values(values: Record<string, unknown>) {
          const row = makeJobRow({ id: typeof values.id === 'string' ? values.id : randomUUID(), ...values }) as unknown as typeof jobs.$inferSelect;
          if (table === jobs) jobRows.push(row);
          const result = Promise.resolve([row]);
          return Object.assign(result, {
            onConflictDoNothing: () => ({ returning: () => result }),
            onConflictDoUpdate: () => ({ returning: () => result }),
            returning: () => result,
          });
        },
      };
    },
    update() {
      return { set: () => ({ where: () => ({ returning: () => Promise.resolve([]) }) }) };
    },
    delete() {
      return { where: () => Promise.resolve([]) };
    },
    execute: async () => [],
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(db),
  } as unknown as Database;

  const gateway = new MockModelGateway();
  let billingSummaryCalls = 0;
  Object.assign(gateway, {
    listMediaModels: async () => catalog,
    getBillingSummary: async () => {
      billingSummaryCalls += 1;
      if (options.onBillingSummary) return options.onBillingSummary();
      return { plan: 'plus', mediaEntitlement: 'included', hasBalance: true };
    },
  });

  const queues = {
    mediaIngest: { add: async () => undefined },
    mediaGenerate: { add: async () => undefined },
    renderExport: { add: async () => undefined, getJob: async () => null },
    blobGc: { add: async () => undefined },
    enqueueMediaGenerate: async (payload: unknown) => { enqueuedMedia.push(payload); },
    enqueueMediaIngest: async () => undefined,
    enqueueRenderExport: async () => undefined,
    enqueueBlobGc: async () => undefined,
  } as unknown as ApiQueuesPort;

  const eventBus = {
    publish: async () => 0,
    subscribe: async () => async () => undefined,
  } as unknown as ApiEventBusPort;

  const config = parseConfig({
    NODE_ENV: 'test',
    AUTH_MODE: 'dev',
    PAT_AUTH_ENABLED: 'true',
    DEV_PAT: `om_pat_devlocal_${PLACEHOLDER_SECRET.slice(0, 24)}`,
    MODEL_GATEWAY_MODE: 'mock',
    DEV_WORKSPACE_ID: WID_A,
    SESSION_SECRET: PLACEHOLDER_SECRET,
    PREVIEW_TOKEN_SECRET: PLACEHOLDER_SECRET,
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
  });

  const welcomeBootstrap = {
    ensureWelcomeProject: async () => ({ created: false, projectId: PID_A }),
  } as unknown as WelcomeBootstrapService;

  const { app } = createApiApp({
    config,
    db,
    storage: new InMemoryStorage(),
    queues,
    eventBus,
    authStore: new InMemoryAuthStore(),
    authCache: new InMemoryAuthCache(),
    gateway,
    mcpSessionStore: new InMemoryMcpSessionStore(),
    welcomeBootstrap,
    logger: SILENT_LOGGER,
    library: new FakeLibraryFileStore(),
    balanceCircuitRedis: options.balanceCircuitRedis,
    resolveActiveAgentTurn: async () => null,
  });

  async function connectMcp() {
    let id = 0;
    let sessionId: string | null = null;
    const rpc = (method: string, params: Record<string, unknown>) =>
      app.request('/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.DEV_PAT}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      });
    const init = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'compat-test-agent', version: '1.0.0' },
    });
    assert.equal(init.status, 200);
    sessionId = init.headers.get('mcp-session-id');
    assert.ok(sessionId);
    return async (name: string, args: Record<string, unknown>) => {
      const res = await rpc('tools/call', { name, arguments: args });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { result: Record<string, unknown> };
      return body.result;
    };
  }

  return { app, jobRows, enqueuedMedia, getBillingSummaryCalls: () => billingSummaryCalls, connectMcp };
}

function createWorkerJobHarness(row: Record<string, unknown>) {
  const exec: Record<string, unknown> = {
    select: (fields?: Record<string, unknown>) => {
      const resolved = fields && 'count' in fields
        ? [{ count: 0 }]
        : [{ state: row.state, claimToken: row.claimToken, externalWorkspaceId: WID_A, workspaceType: 'personal' }];
      const chain = Object.assign(
        Promise.resolve(resolved),
        {
          from: () => chain, innerJoin: () => chain, leftJoin: () => chain,
          where: () => chain, orderBy: () => chain, limit: () => chain, for: () => chain,
        },
      );
      return chain;
    },
    execute: async () => [],
    insert: () => ({
      values(values: Record<string, unknown>) {
        const created = { id: randomUUID(), ...values };
        const res = Promise.resolve([created]);
        return Object.assign(res, {
          onConflictDoNothing: () => ({ returning: () => res }),
          onConflictDoUpdate: () => ({ returning: () => res }),
          returning: () => res,
        });
      },
    }),
    update: (table: unknown) => ({
      set(patch: Record<string, unknown>) {
        const apply = () => {
          if (table !== jobs) return [{ id: row.id }];
          if (patch.stage === 'claiming' && typeof patch.claimToken === 'string' && row.state !== 'queued') return [];
          Object.assign(row, patch);
          return [{ ...row }];
        };
        return {
          where() {
            const p = Promise.resolve().then(apply);
            return Object.assign(p, { returning: () => p });
          },
        };
      },
    }),
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(exec),
  };
  return exec as unknown as Database;
}

describe('OPEND-8056 & OPEND-8135: Image param compat, preflight guidance, cross-Pod 60s balance circuit & tracking', () => {
  it('1. converts published aliases and supported legacy pixel sizes (x/×/spaces), guards 0x0, deletes size, separates edits vs generations, and matches adapter wire params', async () => {
    const catalog = makeCatalog();
    const flash = catalog.find((m) => m.modelId === 'seedream-5.0-flash')!;
    const fixed = catalog.find((m) => m.modelId === 'seedream-5.5')!;

    const alias1 = normalizeImagePixelSize(flash, { size: ' 1024 × 1024 ' });
    assert.deepEqual(alias1, { aspect_ratio: '1:1', resolution: '1K' });
    assert.equal('size' in alias1, false);

    assert.equal(normalizeImagePixelSize(flash, { size: '1920x1080' }).aspect_ratio, '16:9');
    assert.deepEqual(normalizeImagePixelSize(flash, { size: '1280X720' }), { aspect_ratio: '16:9', resolution: '1K' });
    assert.deepEqual(normalizeImagePixelSize(flash, { size: '1080×1920' }), { aspect_ratio: '9:16', resolution: '2K' });
    assert.deepEqual(normalizeImagePixelSize(flash, { size: '2048x2048' }), { aspect_ratio: '1:1', resolution: '2K' });
    for (const size of ['1536x1024', '1024x1536', '1792x1024', '16x9']) {
      assert.deepEqual(normalizeImagePixelSize(flash, { size }), { size });
    }
    assert.deepEqual(normalizeImagePixelSize(flash, { size: '1920x1080' }, true), { size: '1920x1080' });

    const zeroSize = normalizeImagePixelSize(flash, { size: '0x0' });
    assert.equal(zeroSize.size, '0x0');
    assert.equal(zeroSize.aspect_ratio, undefined);

    const noSilentCrop = normalizeImagePixelSize(fixed, { size: '1920x1080' });
    assert.equal(noSilentCrop.size, '1920x1080');
    assert.equal(noSilentCrop.aspect_ratio, undefined);

    assert.deepEqual(normalizeImageParameters(flash, { aspect_ratio: '16:9' }, false), { aspect_ratio: '16:9', resolution: '2K' });
    assert.deepEqual(normalizeImageParameters(flash, { aspect_ratio: '16:9' }, true), { aspect_ratio: '16:9', resolution: '1K' });

    const sentBodies: Array<Record<string, unknown>> = [];
    const gw = new OpenDesignModelGateway({
      apiUrl: 'https://api.opendesign.test',
      linkUrl: 'https://link.opendesign.test',
      internalToken: PLACEHOLDER_SECRET,
      fetcher: async (_url, init) => {
        sentBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({ task_id: 'task-wire-1', status: 'queued' }), { status: 200 });
      },
    });
    gw.listMediaModels = async () => catalog;
    const gwCtx = { workspaceId: WID_A, appUserId: 'usr-1' };
    await gw.submitTask(gwCtx, { jobId: randomUUID(), modality: 'image', mode: 'text-to-image', modelId: 'seedream-5.0-flash', prompt: 'A', inputs: [], parameters: { size: '1920x1080' } });
    await gw.submitTask(gwCtx, { jobId: randomUUID(), modality: 'image', mode: 'text-to-image', modelId: 'seedream-5.0-flash', prompt: 'B', inputs: [], parameters: { aspect_ratio: '16:9' } });
    await gw.submitTask(gwCtx, { jobId: randomUUID(), modality: 'image', mode: 'text-to-image', modelId: 'seedream-5.0-flash', prompt: 'C', inputs: [], parameters: { output: { aspect_ratio: '16:9' } } });
    await gw.submitTask(gwCtx, { jobId: randomUUID(), modality: 'image', mode: 'text-to-image', modelId: flash.modelId, prompt: 'D', inputs: [], parameters: { size: '1280x720' } });
    assert.equal(sentBodies.length, 4);
    assert.deepEqual(sentBodies[3].output, { aspect_ratio: '16:9', resolution: '1K' });
    assert.equal(sentBodies[3].size, undefined);
    for (const body of sentBodies.slice(0, 3)) {
      assert.deepEqual(body.output, { aspect_ratio: '16:9', resolution: '2K' });
      assert.equal(body.size, undefined);
    }
  });

  it('normalizes legacy pixels only for a published pair and leaves SDK validation strict', () => {
    const catalog = makeCatalog();
    const flash = catalog.find((model) => model.modelId === 'seedream-5.0-flash')!;
    const preflight = (size: string, sdk = false) => runMediaGenerationPreflight({
      modelForValidation: flash, matchedCatalogModel: flash, catalogModels: catalog,
      parameters: { size }, prompt: 'A flower', resolvedRefs: [], sdkMode: sdk ? 'submit' : undefined,
    });
    assert.deepEqual(preflight('1280x720'), { aspect_ratio: '16:9', resolution: '1K' });
    assert.throws(() => preflight('1280x720', true), /Size 1280x720 is not supported/);
    for (const [size, ratio] of [['2816x1584', '16:9'], ['1584×2816', '9:16']] as const) {
      assert.deepEqual(preflight(size), { aspect_ratio: ratio, resolution: '2K' });
      assert.throws(() => preflight(size, true), /is not supported/);
    }
    // Store covers and wide banners still send the legacy 1600×900 preset.
    for (const size of ['1600x900', '1600×900']) {
      assert.deepEqual(preflight(size), { aspect_ratio: '16:9', resolution: '1K' });
      assert.throws(() => preflight(size, true), /is not supported/);
    }
    assert.deepEqual(preflight('1920x1080', true), { size: '1920x1080' });
    // A matching ratio alone must not select a different tier or rescue arbitrary dimensions.
    for (const size of ['720x1280', '16x9']) {
      assert.throws(() => preflight(size), /is not supported/);
    }
    const published = { aspect_ratio: '16:9', resolution: '4K' };
    const explicitAlias = { aspect_ratio: '16:9', resolution: '2K' };
    const custom = { ...flash, nativeOptions: { profiles: { generations: {
      profiles: [published, explicitAlias, { aspect_ratio: '16:9', resolution: '1K' }],
      legacyAliases: { '1280x720': explicitAlias },
    } } } };
    assert.deepEqual(normalizeImagePixelSize(custom, { size: '1280x720' }), explicitAlias);
    assert.deepEqual(normalizeImagePixelSize(custom, { size: '3840x2160' }), published);
    const higherTierOnly = { ...flash, nativeOptions: { profiles: { generations: { profiles: [published] } } } };
    assert.deepEqual(normalizeImagePixelSize(higherTierOnly, { size: '1600x900' }), { size: '1600x900' });
    const conflicting = { size: '1280x720', resolution: '2K' };
    assert.deepEqual(normalizeImagePixelSize(flash, conflicting), conflicting);
  });

  it('2. completes half-specified aspect_ratio/resolution (flat and nested output), preserving model.defaults before catalog fallback', () => {
    const flash = makeCatalog().find((m) => m.modelId === 'seedream-5.0-flash')!;
    const flare = makeCatalog().find((m) => m.modelId === 'gpt-image-2.6-flare')!;

    assert.deepEqual(completeImageOutputProfile(flash, { aspect_ratio: '1:1' }), { aspect_ratio: '1:1', resolution: '2K' });
    assert.deepEqual(completeImageOutputProfile(flare, { aspect_ratio: '16:9' }), { aspect_ratio: '16:9', resolution: '1K' });
    assert.deepEqual(completeImageOutputProfile(flare, { resolution: '1K' }), { aspect_ratio: '16:9', resolution: '1K' });
    assert.deepEqual(completeImageOutputProfile(flare, { output: { aspect_ratio: '16:9' } }), { output: { aspect_ratio: '16:9', resolution: '1K' } });
    assert.deepEqual(completeImageOutputProfile(flash, { output: { resolution: '2K' } }), { output: { aspect_ratio: '1:1', resolution: '2K' } });

    // Preserve saved model.defaults on half-specified input (both directions)
    const flashSavedRatio: Model = { ...flash, defaults: { aspect_ratio: '16:9' } };
    assert.deepEqual(completeImageOutputProfile(flashSavedRatio, { resolution: '2K' }), { aspect_ratio: '16:9', resolution: '2K' });
    const flareSavedRes: Model = { ...flare, defaults: { resolution: '2K' } };
    assert.deepEqual(completeImageOutputProfile(flareSavedRes, { aspect_ratio: '16:9' }), { aspect_ratio: '16:9', resolution: '2K' });
    // Unsupported saved-default + requested-side combination safely falls back to a valid catalog profile
    const flareIncompatibleRatio: Model = { ...flare, defaults: { aspect_ratio: '1:1' } };
    assert.deepEqual(completeImageOutputProfile(flareIncompatibleRatio, { resolution: '2K' }), { aspect_ratio: '16:9', resolution: '2K' });
    const flareIncompatibleRes: Model = { ...flare, defaults: { resolution: '2K' } };
    assert.deepEqual(completeImageOutputProfile(flareIncompatibleRes, { aspect_ratio: '1:1' }), { aspect_ratio: '1:1', resolution: '1K' });
    // Explicit pixel size must not be overridden by older model.defaults
    const flashSavedBoth: Model = { ...flash, defaults: { aspect_ratio: '1:1', resolution: '1K' } };
    assert.deepEqual(normalizeImageParameters(flashSavedBoth, { size: '1920x1080' }), { aspect_ratio: '16:9', resolution: '2K' });
  });

  it('3. synchronously rejects out-of-bounds ratio/size and reference caps with HTTP 400 + legal specs + live alternative models', async () => {
    const catalog = makeCatalog();
    const fixed = catalog.find((m) => m.modelId === 'seedream-5.5')!;
    const fixedSize = catalog.find((m) => m.modelId === 'seedream-5.5-fixed-size')!;

    assert.throws(
      () => validateImageProfileWithGuidance({ model: fixed, parameters: { aspect_ratio: '16:9' }, hasInputs: false, refCount: 0, catalogModels: catalog }),
      (err: unknown) => {
        assert.ok(isCloudError(err));
        assert.equal(err.status, 400);
        assert.equal(err.details?.rejectedField, 'aspect_ratio');
        assert.deepEqual(err.details?.supportedAspectRatios, ['1:1']);
        const suggested = err.details?.suggestedModels as Array<{ modelId: string }>;
        assert.ok(suggested.some((m) => m.modelId === 'seedream-5.0-flash'));
        assert.ok(suggested.some((m) => m.modelId === 'gpt-image-2.6-flare'));
        assert.match(err.message, /never silently cropped/i);
        return true;
      },
    );

    const pixelOnlyModel: Model = {
      id: 'opendesign:signup-image', provider: 'opendesign', modelId: 'signup-image',
      label: 'Signup Image', modality: 'image', mode: 'text-to-image', source: 'live', maxInputImages: 0,
      nativeOptions: { sizes: ['1024x1024'] },
    };
    assert.doesNotThrow(() =>
      validateImageProfileWithGuidance({ model: pixelOnlyModel, parameters: { size: '1024x1024' }, hasInputs: false, refCount: 0, catalogModels: catalog }),
    );
    assert.throws(
      () => validateImageProfileWithGuidance({ model: fixedSize, parameters: { size: '1920x1080' }, hasInputs: false, refCount: 0, catalogModels: catalog }),
      (err: unknown) => {
        assert.ok(isCloudError(err));
        assert.equal(err.status, 400);
        assert.equal(err.details?.rejectedField, 'size');
        assert.deepEqual(err.details?.supportedSizes, ['1K', '2K']);
        const suggested = err.details?.suggestedModels as Array<{ modelId: string }> | undefined;
        assert.ok(suggested?.some((m) => m.modelId === 'seedream-5.0-flash'));
        return true;
      },
    );

    assert.throws(
      () => validateImageReferencesWithGuidance({ model: fixed, refCount: 3, catalogModels: catalog }),
      (err: unknown) => {
        assert.ok(isCloudError(err));
        assert.equal(err.status, 400);
        assert.equal(err.details?.rejectedField, 'references');
        assert.equal(err.details?.maxReferences, 1);
        const suggested = err.details?.suggestedModels as Array<{ modelId: string }>;
        assert.ok(suggested.some((m) => m.modelId === 'seedream-5.0-flash'));
        assert.ok(suggested.some((m) => m.modelId === 'gpt-image-2.6-flare'));
        assert.ok(!suggested.some((m) => m.modelId === 'nano-banana-4-lite'));
        return true;
      },
    );

    resetMediaBalanceCircuitForTests();
    const { app, enqueuedMedia } = createLightweightCloudApi({ catalog });
    const res = await app.request(modelsGeneratePath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modality: 'image', model: 'opendesign:seedream-5.5', prompt: 'Wide cinema frame', parameters: { aspect_ratio: '16:9' } }),
    });
    assert.equal(res.status, 400);
    assert.equal(enqueuedMedia.length, 0);
    const body = (await res.json()) as { code: string; details: Record<string, unknown> };
    assert.equal(body.code, 'INVALID_ARGUMENT');
    assert.equal(body.details.rejectedField, 'aspect_ratio');
    assert.ok(Array.isArray(body.details.suggestedModels) && body.details.suggestedModels.length > 0);
  });

  it('4. blocks invalid/legacy model names pre-queue with live suggestions and classifies MODEL_NOT_FOUND as product invalid_input with zero circuit side effect', async () => {
    resetMediaBalanceCircuitForTests();
    const catalog = makeCatalog();

    assert.throws(
      () => validateCatalogModelExists({ modelId: 'nano-banana-3-lite', modality: 'image', catalogModels: catalog, requireSignupGrant: true, signupGrantModelIds: ['nano-banana-4-lite'] }),
      (err: unknown) => {
        assert.ok(isCloudError(err));
        assert.equal(err.status, 400);
        assert.equal(err.details?.rejectedField, 'model');
        assert.equal(err.details?.errorCode, 'unknown_model');
        const suggested = err.details?.suggestedModels as Array<{ modelId: string }>;
        assert.ok(suggested.some((m) => m.modelId === 'nano-banana-4-lite'));
        assert.deepEqual(err.details?.signupGrantModels, ['nano-banana-4-lite']);
        assert.match(err.message, /nano-banana-4-lite/);
        return true;
      },
    );

    assert.doesNotThrow(() => validateCatalogModelExists({ modelId: 'nano-banana-3-lite', modality: 'image', catalogModels: [] }));

    for (const code of ['MODEL_NOT_FOUND', 'INVALID_MODEL', 'UNKNOWN_MODEL']) {
      assert.deepEqual(classifyMediaGenerationFailure(code), { failureStage: 'validation', failureCode: 'invalid_input', failureCategory: 'product' });
    }

    assert.deepEqual(classifyMediaGenerationFailure('INSUFFICIENT_BALANCE'), { failureStage: 'upstream', failureCode: 'insufficient_balance', failureCategory: 'user' });
    assert.equal(await isMediaBalanceCircuitOpen(WID_A), false);
  });

  it('5. enforces cross-Pod 60s balance circuit via shared Redis (zero ledger RPC on healthy path, fail-open fallback, worker trip/clear, billing refresh & TTL recovery)', async () => {
    resetMediaBalanceCircuitForTests();
    const sharedRedis = new FakeSharedRedis();
    let hasBalance = false;
    const api = createLightweightCloudApi({
      balanceCircuitRedis: sharedRedis,
      onBillingSummary: async () => ({ plan: 'plus', mediaEntitlement: 'included', hasBalance }),
    });

    const healthyRes = await api.app.request(modelsGeneratePath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modality: 'image', model: 'opendesign:seedream-5.0-flash', prompt: 'Healthy forest', parameters: { size: '1920x1080' } }),
    });
    assert.equal(healthyRes.status, 202);
    assert.equal(api.getBillingSummaryCalls(), 0);
    assert.equal(api.enqueuedMedia.length, 1);

    const failedJobRow = makeJobRow({ id: JID_A });
    const balanceFailGateway: PlatformModelGateway = Object.assign(new MockModelGateway(), {
      submitTask: async () => { throw new GatewayError('INSUFFICIENT_BALANCE', 'Not enough credits', { status: 402, retryable: false }); },
      pollTask: async () => ({
        remoteTaskId: 'rem-fail',
        status: 'failed' as const,
        error: { code: 'INSUFFICIENT_BALANCE', message: 'Not enough credits', retryable: false },
      }),
      listMediaModels: async () => makeCatalog(),
    });
    await assert.rejects(() =>
      processMediaGenerateJob(
        {
          db: createWorkerJobHarness(failedJobRow), storage: new InMemoryStorage(),
          eventBus: { publish: async () => 0, subscribe: async () => async () => undefined },
          workerId: 'worker-pod-1', gateway: balanceFailGateway, logger: SILENT_LOGGER,
          library: new FakeLibraryFileStore(), balanceCircuitRedis: sharedRedis,
        },
        'generate_media',
        { jobId: JID_A, workspaceId: WID_A },
      ),
    );
    assert.equal(failedJobRow.state, 'failed');
    assert.equal(sharedRedis.setCalls.length, 1);
    assert.equal(sharedRedis.setCalls[0].ttlSec, 60);

    // Separate API Pod (cleared local Map, reading shared Redis) -> sync HTTP 402 + MCP 402
    resetMediaBalanceCircuitForTests();
    const httpRejected = await api.app.request(modelsGeneratePath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modality: 'image', model: 'opendesign:seedream-5.0-flash', prompt: 'Blocked by circuit' }),
    });
    assert.equal(httpRejected.status, 402);
    assert.equal(api.enqueuedMedia.length, 1);
    const httpBody = (await httpRejected.json()) as { retryable: boolean; error: string; details: Record<string, unknown> };
    assert.equal(httpBody.retryable, false);
    assert.match(httpBody.error, /stop retrying/i);
    assert.match(String(httpBody.details.topupUrl), /^https:\/\//);
    assert.equal((httpBody.details.topup as Record<string, unknown>).url, httpBody.details.topupUrl);

    const callMcp = await api.connectMcp();
    const mcpRejected = (await callMcp(externalMediaTools[1].name, {
      action: 'generate', requestId: 'req-circuit-blocked', model: 'opendesign:seedream-5.0-flash', modality: 'image', prompt: 'Blocked via MCP',
    })) as { isError: boolean; structuredContent: { error: Record<string, unknown> } };
    assert.equal(mcpRejected.isError, true);
    assert.equal(mcpRejected.structuredContent.error.status, 402);
    assert.equal(mcpRejected.structuredContent.error.stopBatch, true);
    assert.equal(mcpRejected.structuredContent.error.retryable, false);
    const mcpDetails = mcpRejected.structuredContent.error.details as Record<string, unknown>;
    assert.equal(mcpDetails.retryable, false);
    assert.match(String(mcpDetails.topupUrl), /^https:\/\//);
    assert.match(String(mcpDetails.instruction), /stop retrying/i);

    // Billing refresh confirming hasBalance=true clears the circuit across pods
    hasBalance = true;
    const summaryRes = await api.app.request(accountPaths.summary);
    assert.equal(summaryRes.status, 200);
    assert.equal(await isMediaBalanceCircuitOpen(WID_A, { redis: sharedRedis }), false);

    // Redis outage falls back fail-open to local Map + TTL expiry restores access
    await tripMediaBalanceCircuit(WID_A, { redis: sharedRedis, now: 1_000 });
    sharedRedis.failNext = true;
    assert.equal(await isMediaBalanceCircuitOpen(WID_A, { redis: sharedRedis, now: 30_000 }), true);
    assert.equal(await isMediaBalanceCircuitOpen(WID_A, { redis: sharedRedis, now: 1_000 + MEDIA_BALANCE_CIRCUIT_TTL_MS + 1 }), false);
    sharedRedis.failNext = false;

    // Worker completion clears circuit
    await tripMediaBalanceCircuit(WID_A, { redis: sharedRedis, now: Date.now() });
    assert.equal(await isMediaBalanceCircuitOpen(WID_A, { redis: sharedRedis }), true);
    const pngBytes = generateDeterministicPng('recovered.png');
    const okJobId = randomUUID();
    const okJobRow = makeJobRow({ id: okJobId });
    const okGateway: PlatformModelGateway = Object.assign(new MockModelGateway(), {
      submitTask: async () => ({ remoteTaskId: 'rem-ok' }),
      pollTask: async () => ({
        remoteTaskId: 'rem-ok',
        status: 'succeeded' as const,
        outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png' }],
      }),
      downloadOutput: async () => { throw new Error('inlineBytes path used'); },
      listMediaModels: async () => makeCatalog(),
    });
    await processMediaGenerateJob(
      {
        db: createWorkerJobHarness(okJobRow), storage: new InMemoryStorage(),
        eventBus: { publish: async () => 0, subscribe: async () => async () => undefined },
        workerId: 'worker-pod-1', gateway: okGateway, logger: SILENT_LOGGER,
        library: new FakeLibraryFileStore(), balanceCircuitRedis: sharedRedis, pollIntervalMs: 1,
      },
      'generate_media',
      { jobId: okJobId, workspaceId: WID_A },
    );
    assert.equal(okJobRow.state, 'completed');
    assert.equal(await isMediaBalanceCircuitOpen(WID_A, { redis: sharedRedis }), false);
    await clearMediaBalanceCircuit(WID_A, { redis: sharedRedis });
  });

  it('keeps grant submission failures, poll failures and success isolated from the paid balance circuit', async (t) => {
    resetMediaBalanceCircuitForTests();
    t.after(resetMediaBalanceCircuitForTests);
    const redis = new FakeSharedRedis();
    for (const outcome of ['submit-denied', 'poll-denied', 'success']) {
      const row = makeJobRow();
      Object.assign(row.inputPayload as Record<string, unknown>, { requireSignupGrant: true });
      const gateway = Object.assign(new MockModelGateway(), {
        submitTask: async () => {
          if (outcome === 'submit-denied') throw new GatewayError('INSUFFICIENT_BALANCE', 'No grant', { status: 402 });
          return { remoteTaskId: 'grant-only' };
        },
        pollTask: async () => outcome === 'success'
          ? { remoteTaskId: 'grant-only', status: 'succeeded' as const,
              outputs: [{ inlineBytes: generateDeterministicPng('grant.png'), mimeType: 'image/png' }] }
          : { remoteTaskId: 'grant-only', status: 'failed' as const,
              error: { code: 'INSUFFICIENT_BALANCE', message: 'No grant', retryable: false } },
        listMediaModels: async () => makeCatalog(),
      });
      if (outcome === 'success') await tripMediaBalanceCircuit(WID_A, { redis });
      const run = processMediaGenerateJob({
        db: createWorkerJobHarness(row), storage: new InMemoryStorage(),
        eventBus: { publish: async () => 0, subscribe: async () => async () => undefined },
        workerId: 'grant-worker', gateway, logger: SILENT_LOGGER,
        library: new FakeLibraryFileStore(), balanceCircuitRedis: redis, pollIntervalMs: 1,
      }, 'generate_media', { jobId: JID_A, workspaceId: WID_A });
      if (outcome === 'success') await run;
      else await assert.rejects(run);
      assert.equal(row.state, outcome === 'success' ? 'completed' : 'failed');
      assert.equal(await isMediaBalanceCircuitOpen(WID_A, { redis }), outcome === 'success', outcome);
    }
  });

  it('replays an accepted request during the balance cooldown without re-enqueueing or masking a payload conflict', async () => {
    resetMediaBalanceCircuitForTests();
    const api = createLightweightCloudApi();
    const call = await api.connectMcp();
    const args = {
      action: 'generate', requestId: 'req-circuit-replay', model: 'opendesign:seedream-5.0-flash',
      modality: 'image', prompt: 'Original request',
    };
    const original = await call(externalMediaTools[1].name, args);
    assert.equal(original.isError, undefined);
    const [row] = api.jobRows;
    Object.assign(row, { state: 'failed', errorCode: 'insufficient_balance' });
    await tripMediaBalanceCircuit(WID_A);
    try {
      const replay = await call(externalMediaTools[1].name, args);
      assert.equal(replay.isError, true);
      assert.partialDeepStrictEqual(replay.structuredContent, {
        replayed: true, job: { jobId: row.id, state: 'failed' }, error: { retryable: false, stopBatch: true },
      });
      const conflict = await call(externalMediaTools[1].name, { ...args, prompt: 'Changed request' });
      assert.partialDeepStrictEqual(conflict.structuredContent, { error: { code: 'REQUEST_ID_CONFLICT' } });
      assert.equal(api.enqueuedMedia.length, 1);
    } finally {
      resetMediaBalanceCircuitForTests();
    }
  });

  it('6. returns retryable=false, clickable attributed topup link & stop instruction on failed insufficient_balance job status (HTTP + MCP) and documents compat in MCP schemas', async () => {
    resetMediaBalanceCircuitForTests();
    const now = new Date();
    const failedRow = makeJobRow({
      id: JID_A, state: 'failed', stage: 'generating', remoteTerminal: true, failureStage: 'upstream',
      errorCode: 'INSUFFICIENT_BALANCE', errorMessage: 'Insufficient credits', startedAt: now, terminalAt: now,
      inputPayload: { modality: 'image', mode: 'text-to-image', modelId: 'seedream-5.0-flash', prompt: 'Hi', caller: 'external_client' },
    }) as unknown as typeof jobs.$inferSelect;

    assert.equal(isInsufficientBalanceError('INSUFFICIENT_BALANCE'), true);
    assert.equal(isInsufficientBalanceError('INVALID_ARGUMENT'), false);

    const serialized = serializeJob(failedRow);
    assert.equal(serialized.retryable, false);
    assert.match(String(serialized.topupUrl), /^https:\/\//);
    assert.match(String(serialized.guidance), /stop retrying/i);
    assert.equal((serialized.topup as Record<string, unknown>).url, serialized.topupUrl);

    const api = createLightweightCloudApi({ initialJobs: [failedRow] });
    const httpRes = await api.app.request(`${MODELS_JOBS_BASE_PATH}/${JID_A}`);
    assert.equal(httpRes.status, 200);
    const httpJob = (await httpRes.json()) as { job: Record<string, unknown> };
    assert.equal(httpJob.job.retryable, false);
    assert.match(String(httpJob.job.topupUrl), /^https:\/\//);

    const callMcp = await api.connectMcp();
    const mcpStatus = (await callMcp(externalMediaTools[1].name, { action: 'status', jobId: JID_A })) as {
      isError?: boolean;
      structuredContent: Record<string, unknown>;
    };
    assert.equal(mcpStatus.isError, true);
    assert.partialDeepStrictEqual(mcpStatus.structuredContent.error, {
      code: 'insufficient_balance', retryable: false, stopBatch: true,
    });
    assert.equal(mcpStatus.structuredContent.retryable, false);
    assert.match(String(mcpStatus.structuredContent.topupUrl), /^https:\/\//);
    assert.match(String(mcpStatus.structuredContent.guidance), /stop retrying/i);
    assert.ok(mcpStatus.structuredContent.topup);

    const assetsDesc = externalMediaTools[1].description;
    assert.match(assetsDesc, /aspect_ratio/i);
    assert.match(assetsDesc, /1024x1024/);
    assert.match(assetsDesc, /maxInputImages/);
    assert.match(assetsDesc, /signup-grant/i);
    assert.match(String(assetUseTool.inputSchema.properties.parameters.description), /aspect_ratio/i);
    assert.match(String(assetUseTool.inputSchema.properties.parameters.description), /1024x1024/);
    assert.match(String(assetUseTool.inputSchema.properties.references.description), /maxInputImages/);
  });

  it('7. emits valid Tracking v2 generation_finished with structured error_code, invalid_field & error_reason on preflight and worker invalid_input failures', async () => {
    const { events, fetchFn } = createPosthogCapture();
    const dropped: Array<{ reason: string; detail: unknown }> = [];
    const cloudTracking = createCloudTracking(
      '2.2.0',
      {
        APP_TRACKING_ENABLED: '1',
        APP_TRACKING_ENV: 'test',
        APP_POSTHOG_TOKEN: ['phc', PLACEHOLDER_SECRET.slice(0, 16)].join('_'),
      },
      {
        posthogFetch: fetchFn,
        onDroppedEvent: (reason, detail) => dropped.push({ reason, detail }),
      },
    );

    const catalog = makeCatalog();
    assert.throws(() =>
      runMediaGenerationPreflight({
        modelForValidation: {
          id: 'opendesign:nano-banana-3-lite', provider: 'opendesign', modelId: 'nano-banana-3-lite',
          label: 'nano-banana-3-lite', modality: 'image', mode: 'text-to-image', source: 'live',
        },
        matchedCatalogModel: undefined, catalogModels: catalog, parameters: {}, prompt: 'A banana', resolvedRefs: [],
        tracking: {
          cloudTracking, actorUserId: 'usr-1', externalWorkspaceId: WID_A, workspaceType: 'personal',
          studio: 'motion', workType: 'motion', caller: 'external_client', clientApp: 'cursor',
          modelId: 'nano-banana-3-lite', modality: 'image',
        },
      }),
    );

    const flash = catalog[2];
    const preflight = (size: string) => runMediaGenerationPreflight({
      modelForValidation: flash, matchedCatalogModel: flash, catalogModels: catalog,
      parameters: { size }, prompt: 'A flower', resolvedRefs: [], requireSignupGrant: true,
      signup: {
        consoleUrl: 'https://example.test',
        rule: {
          publicModelId: flash.modelId, requestKind: 'image_generations',
          parameters: { size: { defaultValue: '1K', allowedValues: ['1K'] } },
        },
      },
      tracking: {
        cloudTracking, actorUserId: 'usr-1', externalWorkspaceId: WID_A, workspaceType: 'personal',
        studio: 'motion', workType: 'motion', caller: 'external_client', clientApp: 'cursor',
        modelId: flash.modelId, modality: 'image',
      },
    });
    assert.deepEqual(preflight('1024x1024'), { aspect_ratio: '1:1', resolution: '1K' });
    assert.throws(() => preflight('2048x2048'), /size: 1K/);

    const workerJobId = randomUUID();
    const workerRow = makeJobRow({
      id: workerJobId,
      inputPayload: {
        modality: 'image', mode: 'text-to-image', modelId: 'nano-banana-3-lite',
        prompt: 'Hi', parameters: {}, appUserId: 'usr-1', caller: 'external_client', clientApp: 'cursor',
      },
    });
    const modelNotFoundGateway: PlatformModelGateway = Object.assign(new MockModelGateway(), {
      submitTask: async () => { throw new GatewayError('MODEL_NOT_FOUND', 'Unknown model', { status: 400, retryable: false }); },
      pollTask: async () => ({
        remoteTaskId: 'rem-unknown',
        status: 'failed' as const,
        error: { code: 'MODEL_NOT_FOUND', message: 'Unknown model', retryable: false },
      }),
      listMediaModels: async () => catalog,
    });
    await assert.rejects(() =>
      processMediaGenerateJob(
        {
          db: createWorkerJobHarness(workerRow), storage: new InMemoryStorage(),
          eventBus: { publish: async () => 0, subscribe: async () => async () => undefined },
          workerId: 'worker-pod-1', gateway: modelNotFoundGateway, logger: SILENT_LOGGER,
          library: new FakeLibraryFileStore(), cloudTracking,
        },
        'generate_media',
        { jobId: workerJobId, workspaceId: WID_A },
      ),
    );

    await cloudTracking.flush();
    await cloudTracking.shutdown();
    assert.deepEqual(dropped, []);
    const finishedEvents = events.filter((e) => e.event === 'generation_finished');
    assert.equal(finishedEvents.length, 3);
    const restrictions = finishedEvents.filter(event => event.properties.error_code === 'signup_grant_restricted');
    assert.equal(restrictions.length, 1);
    for (const evt of finishedEvents) {
      const record = Object.fromEntries(Object.entries(evt.properties).filter(([k]) => !k.startsWith('$')));
      const validation = validateV2Event(record);
      assert.equal(validation.ok, true, JSON.stringify(validation));
      assert.equal(evt.properties.outcome, 'failure');
      assert.equal(evt.properties.failure_stage, 'validation');
      if (evt === restrictions[0]) {
        assert.equal(evt.properties.failure_code, 'entitlement_required');
        assert.equal(evt.properties.failure_category, 'user');
        assert.equal(evt.properties.invalid_field, undefined);
        continue;
      }
      assert.equal(evt.properties.failure_code, 'invalid_input');
      assert.equal(evt.properties.failure_category, 'product');
      assert.equal(evt.properties.error_code, 'unknown_model');
      assert.equal(evt.properties.invalid_field, 'model');
      assert.equal(evt.properties.error_reason, 'model_not_in_catalog');
    }

    assert.deepEqual(
      extractInvalidInputTrackingFields(
        new CloudError('INVALID_ARGUMENT', 'bad', {
          status: 400,
          details: { rejectedField: 'references', errorCode: 'reference_count_exceeded', errorReason: 'reference_limit_exceeded' },
        }),
      ),
      { errorCode: 'reference_count_exceeded', invalidField: 'references', errorReason: 'reference_limit_exceeded' },
    );
  });
});

it('MCP Flare discovery publishes executable choices and rejects cross-product pairs before queueing', async () => {
  const model = makeCatalog().find(m => m.modelId === 'gpt-image-2.6-flare')!;
  model.nativeOptions = {
    ...model.nativeOptions,
    quality: { values: ['high', 'medium', 'low'], default: 'high' },
    profiles: {
      generations: { profiles: [
        { aspect_ratio: '16:9', resolution: '2K' }, { aspect_ratio: '9:16', resolution: '2K' },
        { aspect_ratio: '3:2', resolution: '1K' }, { aspect_ratio: '3:2', resolution: '1K' },
      ] },
    },
  };
  model.supportsImageReference = true;
  const api = createLightweightCloudApi({ catalog: [model] });
  const call = await api.connectMcp();
  const listing = await call(externalMediaTools[0].name, { action: 'models', query: model.modelId });
  const { models } = listing.structuredContent as { models: Model[] };
  assert.deepEqual(models[0].generationOptions?.fields.find(f => f.key === 'quality')?.choices?.map(c => c.value), ['low', 'medium']);
  assert.doesNotMatch(JSON.stringify(models), /"high"/);
  assert.partialDeepStrictEqual(models[0], {
    reference_images: { 'text-to-image': { max: 0 }, 'shot-image': { max: 0 }, 'image-edit': { min: 1, max: 6 } },
    supportedParameters: {
      resolutionGroups: [
        { aspectRatios: ['16:9', '9:16'], resolutions: ['2K'] },
        { aspectRatios: ['3:2'], resolutions: ['1K'] },
      ],
      editResolutionGroups: [],
    },
  });
  const generate = (parameters: Record<string, unknown>) => call(externalMediaTools[1].name, {
    action: 'generate', model: model.id, modality: 'image', requestId: randomUUID(), prompt: 'A mug', parameters,
  });
  for (const [aspect_ratio, resolution, legal] of [['16:9', '1K', '2K'], ['9:16', '1K', '2K'], ['3:2', '2K', '1K'], ['3:2', '3K', '1K']]) {
    for (const parameters of [{ aspect_ratio, resolution }, { output: { aspect_ratio, resolution } }]) {
      const rejected = await generate(parameters);
      assert.equal(rejected.isError, true);
      const { error } = rejected.structuredContent as { error: { message: string; details: Record<string, unknown> } };
      assert.match(error.message, new RegExp('Supported resolutions for ' + aspect_ratio + ': ' + legal));
      assert.deepEqual(error.details.supportedResolutions, [legal]);
    }
  }
  const badQuality = await generate({ quality: 'high' });
  assert.equal(badQuality.isError, true);
  assert.match(JSON.stringify(badQuality.structuredContent), /allowed: low, medium/);
  assert.equal(api.enqueuedMedia.length, 0);
  const accepted = await generate({ quality: 'medium', output: { aspect_ratio: '16:9', resolution: '2K' } });
  assert.equal(accepted.isError, undefined);
  assert.equal(api.enqueuedMedia.length, 1);
});

it('Flare preflight respects reference capabilities, missing edit profiles and explicit edit denial', () => {
  const model = makeCatalog().find(m => m.modelId === 'gpt-image-2.6-flare')!;
  model.supportsImageReference = true;
  const preflight = (capabilityId: string, parameters = {}, resolvedRefs = [{ modality: 'image' }]) => runMediaGenerationPreflight({
    modelForValidation: model, matchedCatalogModel: model, catalogModels: [model], parameters,
    toolRequest: { capabilityId }, resolvedRefs, prompt: 'A mug',
  });
  assert.throws(() => preflight('image-edit', {}, []), (error: unknown) =>
    isCloudError(error) && error.details?.errorCode === 'reference_required' && error.details.minReferences === 1);
  assert.throws(() => preflight('image-blend'), (error: unknown) =>
    isCloudError(error) && error.details?.errorCode === 'reference_required' && error.details.minReferences === 2);
  assert.throws(() => preflight('text-to-image'), (error: unknown) =>
    isCloudError(error) && error.details?.errorCode === 'reference_count_exceeded' && error.details.maxReferences === 0);
  for (const id of ['text-to-image', 'shot-image']) assert.throws(() => preflight(id), /0\.\.0.*image-edit/);
  assert.throws(() => preflight('image-edit', { output: { aspect_ratio: '16:9', resolution: '2K' } }), /does not support output/);
  assert.doesNotThrow(() => preflight('image-edit'));
  assert.throws(() => preflight('image-edit', { quality: 'high' }), /Omit parameters.quality/);
  model.nativeOptions = {
    quality: { values: ['medium', 'high'], default: 'high' },
    profiles: { edits: { profiles: [{ aspect_ratio: '4:5', resolution: '1K' }] } },
  };
  assert.doesNotThrow(() => preflight('image-edit', { quality: 'medium', output: { aspect_ratio: '4:5', resolution: '1K' } }));
  assert.throws(() => preflight('image-edit', { quality: 'low' }), /allowed: medium/);
  assert.throws(() => preflight('image-edit', { output: { aspect_ratio: '4:5', resolution: '2K' } }), /Supported resolutions for 4:5: 1K/);
  model.nativeOptions = { edits: false };
  assert.throws(() => preflight('image-edit'), /does not accept reference images/);
});
