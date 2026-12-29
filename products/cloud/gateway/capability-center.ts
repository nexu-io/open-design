import { readFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { ToolInputError, parseDryRunFlag } from '../shared/tool-input-error.ts';
import { isGameRuntimeKitCatalogId } from '../shared/game-runtime-kit.ts';
import {
  get3dSpendBudgetStore,
  set3dSpendBudgetStore,
  type Reserve3dSpendSlotInput,
  type Reserve3dSpendSlotResult,
  type Spend3dBudgetStore,
} from '../shared/spend-3d-budget.ts';
export {
  get3dSpendBudgetStore,
  set3dSpendBudgetStore,
  type Reserve3dSpendSlotInput,
  type Reserve3dSpendSlotResult,
  type Spend3dBudgetStore,
};
import type { OmTracking } from '../shared/tracking.ts';
import type { HostContext } from '../tracking/host.ts';
import type {
  MediaGenerationEntrySurface,
  MediaGenerationMode,
  MediaGenerationPipelineStep,
} from '../tracking/tool-fields.ts';
import type { WorkspaceStore } from '../workspace.ts';
import { assetMediaUrl, type AssetReference, type AssetVersion, type LibraryAsset } from '../shared/asset-library.ts';
import { isModelRunnableOnProvider, mediaProviders, modelReferenceLimit, type Modality, type Model, type ProviderState } from '../shared/gateway.ts';
import { compareModelsByDefaultPriority, defaultGatewayProviderRank } from '../shared/opendesign-models.ts';
import {
  assertOpenDesignMediaRequestParameters,
  compactModelParameterSummary,
  imageToolModel,
  generationOptions,
  resolveGenerationParameters,
  validateGenerationOptions,
  videoAudioAlwaysOn,
} from '../shared/generation-options.ts';
import {
  buildCapabilityParameters,
  buildCapabilityPrompt,
  capabilityControlSchema,
  capabilitySupportsModel,
  checkCapabilityGenerateInput,
  imageToolReferenceRange,
  imageReferenceHint,
  missingCapabilityPromptMessage,
  findCapability,
  listCapabilitiesForChannel,
  resolveCapabilityCatalog,
  resolveCapabilityOptions,
  validateCapabilityOptions,
  type CapabilityCostTier,
  type CapabilityDefinition,
  type CapabilityOverride,
} from '../shared/capability-registry.ts';
import { videoFeatureParameters, type VideoFeatureId } from '../shared/video-features.ts';
import { atomicAssetJson, AssetLibrary, assetHash } from './asset-library.ts';
import { assetOperation, waitForGenerationJobs } from './asset-operations.ts';
import { paidGenerationForbiddenError, readWorkspacePaidGenerationPolicy } from './settings-storage.ts';
import { brandKitOperation } from './brand-kit-operation.ts';
import { brandKitsFor } from './brand-kits.ts';
import {
  builtinCapabilityScripts,
  type CapabilityScriptContext,
  type CapabilityScriptHandler,
  type CapabilityScriptOutput,
  type CapabilityScriptStage,
  type CapabilityScriptTelemetryMeta,
} from './capability-scripts.ts';
import {
  classifyRejectionError,
  createStageTimingTracker,
  extractRequestReferenceMeta,
  isMediaTelemetryModality,
  isScriptPreflightError,
  recordMediaGenerationRejected,
  recordMediaGenerationReplayed,
  recordMediaGenerationRequested,
  recordMediaGenerationResult,
  recordMediaGenerationSubmitted,
  recordPreGatewayRejection,
  sanitizeScriptTelemetryAttribution,
  scriptProviderTrackingMeta,
  spatialKindForCapability,
} from './media-telemetry.ts';
import { balanceLowTopupForJob, busyQueueGuidanceForJob, codexCircuitRejectionFields, codexRecoveryHandoffForJob, mediaUse, type McpChannel } from './media-use.ts';
import { pickMediaAttributionFields, pickMediaContextArgs, resolveMediaStudioContext } from './media-studio-context.ts';
import { canAutoRouteCodex } from './connections.ts';
import {
  discoverOpenDesign3d,
  discoverOpenDesignSpatial,
  discoverOpenDesignWorld,
  filterGlbCompatible3dOperations,
  preflightOpenDesign3dRequest,
  selectCompatible3dModel,
  type OpenDesign3dDiscovery,
} from './opendesign-3d.ts';
import { gatewayFor } from './service.ts';
import { transcriptOperation } from './transcript-operations.ts';
import { transcriptsFor } from './transcription.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import { DEFAULT_MEDIA_RUNTIME_WAIT_MS, requireLibraryMediaRuntime } from './asset-probe.ts';

export type { CapabilityScriptContext, CapabilityScriptHandler, CapabilityScriptOutput };

export type CapabilityProgressEvent = {
  conversationId: string;
  requestId: string;
  capabilityId: string;
  modality: 'image' | 'audio' | 'video' | '3d';
  stage: CapabilityScriptStage | 'saving';
  pipelineStep?: string;
  progress?: number;
};

type CapabilityProgressListener = (event: CapabilityProgressEvent) => void;
const capabilityProgressListeners = new Map<string, Set<CapabilityProgressListener>>();

export function subscribeCapabilityProgress(
  conversationId: string,
  listener: CapabilityProgressListener,
): () => void {
  let set = capabilityProgressListeners.get(conversationId);
  if (!set) {
    set = new Set();
    capabilityProgressListeners.set(conversationId, set);
  }
  set.add(listener);
  return () => {
    const existing = capabilityProgressListeners.get(conversationId);
    if (!existing) return;
    existing.delete(listener);
    if (existing.size === 0) capabilityProgressListeners.delete(conversationId);
  };
}

function emitCapabilityProgress(event: CapabilityProgressEvent) {
  const listeners = capabilityProgressListeners.get(event.conversationId);
  if (!listeners?.size) return;
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // Progress notifications are best-effort and must never fail capability execution.
    }
  }
}

const scriptExecutors = new Map<string, CapabilityScriptHandler>();

export function registerCapabilityScriptExecutor(scriptId: string, handler: CapabilityScriptHandler) {
  scriptExecutors.set(scriptId, handler);
}

export function unregisterCapabilityScriptExecutor(scriptId: string) {
  scriptExecutors.delete(scriptId);
}

function resolveScriptExecutor(scriptId: string): CapabilityScriptHandler | undefined {
  return scriptExecutors.get(scriptId) ?? builtinCapabilityScripts[scriptId];
}

// ==================== PLUGGABLE REMOTE HOT-CONFIG HOOK ====================
export type CapabilityRemoteConfigFetcher = () => Promise<readonly CapabilityOverride[]>;

let remoteConfigFetcher: CapabilityRemoteConfigFetcher | undefined;

/**
 * Extension hook for OpenDesign Cloud / AMR remote capability directory.
 * Registering a fetcher (or setting `APP_CAPABILITY_CONFIG_URL`) enables
 * zero-release capability hot-swapping and soft-deprecation cached per workspace.
 */
export function setCapabilityRemoteConfigFetcher(fetcher: CapabilityRemoteConfigFetcher | undefined) {
  remoteConfigFetcher = fetcher;
}

// ==================== PLUGGABLE SPEND QUOTE ESTIMATOR HOOK ====================
export type CapabilityQuote = {
  capabilityId: string;
  costTier: CapabilityCostTier;
  requiresExplicitApproval: boolean;
  estimatedCredits: number | null;
  currency: string | null;
  quoteSource: 'static-policy' | 'cloud-quote';
  selectedModel?: string | null;
};

export type CapabilityQuoteContext = {
  store: WorkspaceStore;
  capability?: CapabilityDefinition;
  modality?: Modality;
  model?: Model;
  options: Record<string, unknown>;
  parameters: Record<string, unknown>;
  referenceCount: number;
};

export type CapabilityQuoteEstimator = (ctx: CapabilityQuoteContext) => Promise<CapabilityQuote>;

let customQuoteEstimator: CapabilityQuoteEstimator | undefined;

/**
 * Extension hook for AMR real-time billing / credit estimation.
 * Defaults to static tier policy until the cloud billing quote API is wired in.
 */
export function registerCapabilityQuoteEstimator(estimator: CapabilityQuoteEstimator | undefined) {
  customQuoteEstimator = estimator;
}

async function estimateCapabilityQuote(ctx: CapabilityQuoteContext): Promise<CapabilityQuote> {
  if (customQuoteEstimator) return customQuoteEstimator(ctx);
  const modality = ctx.capability?.modality ?? ctx.modality ?? ctx.model?.modality;
  const costTier: CapabilityCostTier = ctx.capability?.costTier ?? (modality === 'video' ? 'medium' : 'low');
  const requiresExplicitApproval = ctx.capability?.requiresExplicitApproval ?? (ctx.capability?.executor.kind !== 'service');
  return {
    capabilityId: ctx.capability?.id ?? 'raw-model',
    costTier,
    requiresExplicitApproval,
    estimatedCredits: null,
    currency: null,
    quoteSource: 'static-policy',
    selectedModel: ctx.model?.id ?? null,
  };
}

const overrideFilename = 'capabilities-override.json';
const remoteCacheFilename = 'capabilities-remote-cache.json';

async function readOverrideFile(file: string): Promise<CapabilityOverride[]> {
  try {
    const raw = JSON.parse(await readFile(file, 'utf8'));
    return Array.isArray(raw) ? raw : Array.isArray(raw?.overrides) ? raw.overrides : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export async function syncCapabilityRemoteConfig(store: WorkspaceStore): Promise<CapabilityDefinition[]> {
  const root = (store.workspaceStore ?? store).directory;
  const remoteUrl = runtimeEnv.raw('capabilityConfigUrl');
  let fetched: readonly CapabilityOverride[] | undefined;
  if (remoteConfigFetcher) {
    fetched = await remoteConfigFetcher();
  } else if (remoteUrl) {
    const res = await fetch(remoteUrl, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`Remote capability config HTTP ${res.status}`);
    const data = await res.json();
    fetched = Array.isArray(data) ? data : Array.isArray(data?.overrides) ? data.overrides : [];
  }
  if (fetched) {
    await atomicAssetJson(path.join(root, remoteCacheFilename), {
      syncedAt: Date.now(),
      overrides: fetched,
    });
  }
  return loadCapabilityCatalog(store);
}

export async function loadCapabilityCatalog(store: WorkspaceStore): Promise<CapabilityDefinition[]> {
  const root = (store.workspaceStore ?? store).directory;
  const [remoteCached, localPinned] = await Promise.all([
    readOverrideFile(path.join(root, remoteCacheFilename)),
    readOverrideFile(path.join(root, overrideFilename)),
  ]);
  return resolveCapabilityCatalog([...remoteCached, ...localPinned]);
}

export async function saveCapabilityOverrides(store: WorkspaceStore, overrides: readonly CapabilityOverride[]) {
  const root = (store.workspaceStore ?? store).directory;
  await atomicAssetJson(path.join(root, overrideFilename), { overrides });
  return loadCapabilityCatalog(store);
}

function recommendedModelFor(capability: CapabilityDefinition): string | undefined {
  if (capability.executor.kind === 'prompt-preset' || capability.executor.kind === 'dedicated-model') {
    return capability.executor.recommendedModel;
  }
  return undefined;
}

function preferredModelsFor(capability: CapabilityDefinition): readonly string[] | undefined {
  if (capability.executor.kind === 'prompt-preset' || capability.executor.kind === 'dedicated-model') {
    return capability.executor.models;
  }
  return undefined;
}

function selectCompatibleModels(
  capability: CapabilityDefinition,
  models: readonly Model[],
  providers: readonly ProviderState[],
  referenceCount = capability.input.minReferences,
  options: { allowCodex?: boolean; channel?: 'gui' | 'mcp' } = {},
): Model[] {
  const recId = recommendedModelFor(capability);
  const preferredModelIds = preferredModelsFor(capability);
  const allowCodex = options.allowCodex !== false;
  const matches = models.filter(model => {
    if (!allowCodex && model.provider === 'codex') return false;
    if (!isModelRunnableOnProvider(model, providers)) return false;
    if (!capabilitySupportsModel(capability, model)) return false;
    if (options.channel === 'mcp' && model.modality === 'image') {
      return referenceCount <= imageToolReferenceRange(capability, model).max;
    }
    if (referenceCount >= 1 && (model.modality === 'image' || model.modality === 'video') && modelReferenceLimit(model) < referenceCount) return false;
    return true;
  });
  return (options.channel === 'mcp' ? matches.map(imageToolModel) : matches).sort((a, b) =>
    compareModelsByDefaultPriority(a, b, {
      capabilityId: capability.id,
      recommendedModelId: recId,
      preferredModelIds,
      providerRank: defaultGatewayProviderRank,
    }),
  );
}

function selectAutoModelForRequest(
  cap: CapabilityDefinition,
  compatible: readonly Model[],
  routeId: string | undefined,
  options: {
    explicitMode?: string;
    parameters?: Record<string, unknown>;
    capabilityOptions?: Record<string, unknown>;
    referenceCount?: number; references?: AssetReference[];
    prompt?: string;
  } = {},
): Model | undefined {
  const routedModel = cap.executor.kind === 'model' ? compatible.find(m => m.id === routeId) : undefined;
  const candidates = routedModel
    ? [routedModel, ...compatible.filter(m => m.id !== routedModel.id)]
    : compatible;
  if (!candidates.length) return undefined;

  const explicitParams = options.parameters && typeof options.parameters === 'object' && !Array.isArray(options.parameters)
    ? options.parameters
    : {};
  const executorMode =
    cap.executor.kind === 'model' || cap.executor.kind === 'prompt-preset' || cap.executor.kind === 'dedicated-model'
      ? cap.executor.mode
      : undefined;
  const requestedMode = options.explicitMode ?? executorMode;
  const hasExplicitParams = Object.keys(explicitParams).length > 0;
  const hasInputImage = (options.referenceCount ?? 0) > 0;
  if (!hasExplicitParams && !options.explicitMode) return candidates[0];

  const capOptions = options.capabilityOptions ?? {};
  const effectivePrompt = options.prompt ?? 'quote';
  return candidates.find(candidate => {
    if (requestedMode && ['account', 'opendesign'].includes(candidate.provider) && candidate.mode !== requestedMode) {
      return false;
    }
    if (!hasExplicitParams) return true;
    try {
      const candidateModel: Model = requestedMode ? { ...candidate, mode: requestedMode } : candidate;
      const videoPresetParams: Record<string, unknown> =
        cap.id === 'camera-control' || cap.id === 'multi-shot'
          ? videoFeatureParameters(cap.id as VideoFeatureId, candidateModel)
          : {};
      if (cap.executor.kind === 'prompt-preset' && cap.executor.forceAudio && !videoAudioAlwaysOn(candidateModel)) {
        const audioField = (candidateModel.generationOptions ?? generationOptions(candidateModel))?.fields.find(
          field => field.key === 'generate_audio' || field.key === 'audio',
        );
        videoPresetParams[audioField?.key ?? 'generate_audio'] = true;
      }
      const merged = buildCapabilityParameters(cap, capOptions, { ...videoPresetParams, ...explicitParams });
      const resolved = resolveGenerationParameters(candidateModel, merged, options.references ?? hasInputImage);
      validateGenerationOptions(candidateModel, resolved, hasInputImage, candidateModel.generationOptions);
      assertOpenDesignMediaRequestParameters(candidateModel, resolved, effectivePrompt);
      if (candidateModel.provider === 'opendesign' && hasInputImage && resolved.images !== undefined) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }) ?? candidates[0];
}

type ScriptTelemetryAttribution = {
  providerKind?: 'builtin' | 'custom' | 'account' | 'agent';
  routeChannel?: 'amr_account' | 'amr_opendesign' | 'byok_builtin' | 'byok_agent' | 'byok_custom';
  modelProvider?: string;
  modelId?: string;
  generationMode?: MediaGenerationMode;
  accountPlan?: 'free' | 'go' | 'plus' | 'pro' | 'team' | 'enterprise' | 'unknown';
};

type ScriptReceipt = {
  inputHash: string;
  assetId: string;
  jobId?: string;
  workerPid?: number;
  status?: 'pending' | 'completed';
  versionId?: string;
  telemetry?: ScriptTelemetryAttribution;
};

function isPidAlive(pid?: number): boolean {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

type ScriptExecutionResult = {
  capabilityId: string;
  executorKind: 'script';
  costTier: CapabilityCostTier;
  asset: LibraryAsset;
  version: AssetVersion;
  mediaUrl: string;
  result?: Record<string, unknown>;
  _telemetry?: ScriptTelemetryAttribution;
};

type InFlightScriptRun = {
  jobId: string;
  promise: Promise<ScriptExecutionResult>;
  submitted: boolean;
};

const inFlightScriptRuns = new Map<string, InFlightScriptRun>();

// ==================== ATOMIC WEIGHTED 3D SPEND SLOT GUARD ====================
export const DEFAULT_3D_BUDGET_CAP_UNITS = 3;
const MAX_3D_BUDGET_SCOPES = 512;

export type Spend3dWeightInfo = {
  units: number;
  operation: string;
  capabilityId: string;
};

export type Spend3dBudgetCapResponse = {
  ok: false;
  applied: false;
  blocked: true;
  recoverable: true;
  retrySafe: true;
  status: 'budget_cap_reached';
  code: 'BUDGET_3D_CAP_REACHED';
  capabilityId: string;
  operation: string;
  budget: {
    usedUnits: number;
    requestedUnits: number;
    projectedUnits: number;
    capUnits: number;
    remainingUnits: number;
    scopeId: string;
  };
  message: string;
  fallback: {
    recommended: readonly ['opengame-kits', 'procedural-pbr'];
    guidance: string;
  };
};

export type CapabilityRunOptions = {
  budgetScopeId?: string;
  sessionId?: string;
  trackingContext?: string;
  budget3dCapUnits?: number;
  enforce3dBudget?: boolean;
  allowOverCap?: boolean;
  preReserved?: boolean;
};

type Spend3dSlotEntry = {
  units: number;
  committed: boolean;
  operation: string;
  capabilityId: string;
  reservedAt: number;
};

type Spend3dScopeLedger = {
  usedUnits: number;
  slots: Map<string, Spend3dSlotEntry>;
  updatedAt: number;
};

const spend3dLedgerByScope = new Map<string, Spend3dScopeLedger>();

function spend3dScopeKey(workspaceDir: string, scopeId: string): string {
  return `${workspaceDir}::${scopeId}`;
}

export function hasExplicitEnv3dBudgetCap(env: Record<string, string | undefined> = process.env): boolean {
  const raw = runtimeEnv.with(env).get('budgetCap3dUnits');
  if (!raw) return false;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0;
}

export function resolve3dBudgetCapUnits(
  explicitCap?: number,
  env: Record<string, string | undefined> = process.env,
): number {
  if (typeof explicitCap === 'number' && Number.isFinite(explicitCap) && explicitCap >= 0) {
    return Math.floor(explicitCap);
  }
  const raw = runtimeEnv.with(env).get('budgetCap3dUnits');
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed);
    }
  }
  return DEFAULT_3D_BUDGET_CAP_UNITS;
}

export function resolve3dBudgetScopeId(
  args: { conversationId?: unknown; projectId?: unknown } | null | undefined,
  options?: { budgetScopeId?: string; sessionId?: string; trackingContext?: string },
): string | undefined {
  const conv = typeof args?.conversationId === 'string' && args.conversationId.trim()
    ? args.conversationId.trim()
    : undefined;
  if (conv) return `conv:${conv}`;
  const explicit = options?.budgetScopeId?.trim() || options?.sessionId?.trim() || options?.trackingContext?.trim();
  if (explicit) return explicit.includes(':') ? explicit : `session:${explicit}`;
  const proj = typeof args?.projectId === 'string' && args.projectId.trim()
    ? args.projectId.trim()
    : undefined;
  if (proj) return `project:${proj}`;
  return undefined;
}

/**
 * Compute weighted 3D spend units synchronously from capability run arguments:
 * - `rig_retarget` (explicit or implied via animation / animated rigPreset) = 3 units (base + rig + retarget)
 * - `rig` / `retarget` = 1 unit
 * - static 3D (`text_to_model`, `image_to_model`, `multiview_to_model`, post-process, `3d-world`) = 1 unit
 * - `dryRun: true` or non-3D capabilities = 0 units
 */
export function compute3dSpendWeight(args: Record<string, unknown> | null | undefined): Spend3dWeightInfo {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { units: 0, operation: '', capabilityId: '' };
  }
  const capabilityId = typeof args.capabilityId === 'string' ? args.capabilityId.trim() : '';
  if (args.dryRun === true) {
    return { units: 0, operation: 'dry_run', capabilityId };
  }
  if (capabilityId !== '3d-asset' && capabilityId !== '3d-world') {
    return { units: 0, operation: '', capabilityId };
  }
  const params = args.parameters && typeof args.parameters === 'object' && !Array.isArray(args.parameters)
    ? args.parameters as Record<string, unknown>
    : {};
  const options = args.options && typeof args.options === 'object' && !Array.isArray(args.options)
    ? args.options as Record<string, unknown>
    : {};

  if (capabilityId === '3d-world') {
    const op = (typeof params.operation === 'string' && params.operation.trim())
      || (typeof options.operation === 'string' && options.operation.trim())
      || 'auto';
    return { units: 1, operation: op, capabilityId };
  }

  const explicitParamOp = typeof params.operation === 'string' && params.operation.trim()
    ? params.operation.trim()
    : undefined;
  const optionOp = typeof options.operation === 'string' && options.operation.trim()
    ? options.operation.trim()
    : 'auto';
  const rigPreset = typeof options.rigPreset === 'string' ? options.rigPreset.trim() : undefined;
  const rigOnlyPreset = rigPreset === 'mixamo-only';
  const hasRigPresetAnimation = Boolean(rigPreset && rigPreset !== 'none' && !rigOnlyPreset);
  const hasParamAnimation = Boolean(
    (typeof params.animation === 'string' && params.animation.trim())
    || (Array.isArray(params.animations) && params.animations.some((v: unknown) => typeof v === 'string' && v.trim().length > 0))
    || (typeof options.animation === 'string' && options.animation.trim() && options.animation !== 'none'),
  );
  const hasRetargetAnimation = hasRigPresetAnimation || hasParamAnimation;
  const rawOp = explicitParamOp ?? optionOp;

  if (rawOp === 'rig_retarget') {
    return { units: 3, operation: 'rig_retarget', capabilityId };
  }
  if (rawOp === 'retarget') {
    return { units: 1, operation: 'retarget', capabilityId };
  }
  if (rawOp === 'rig') {
    return hasRetargetAnimation
      ? { units: 3, operation: 'rig_retarget', capabilityId }
      : { units: 1, operation: 'rig', capabilityId };
  }
  const isUpgradeableBaseOp = rawOp === 'auto' || rawOp === 'text_to_model' || rawOp === 'image_to_model';
  if (isUpgradeableBaseOp) {
    if (hasRetargetAnimation) return { units: 3, operation: 'rig_retarget', capabilityId };
    if (rigOnlyPreset) return { units: 1, operation: 'rig', capabilityId };
    return { units: 1, operation: rawOp === 'auto' ? 'static_3d' : rawOp, capabilityId };
  }
  return { units: 1, operation: rawOp, capabilityId };
}

/**
 * Synchronously and atomically reserve weighted 3D spend units for `(workspaceDir, scopeId, requestId)`.
 * Must be invoked BEFORE any async suspension so concurrent calls cannot race past `capUnits`.
 */
export function reserve3dSpendSlot(input: Reserve3dSpendSlotInput): Reserve3dSpendSlotResult {
  const key = spend3dScopeKey(input.workspaceDir, input.scopeId);
  const existing = spend3dLedgerByScope.get(key);
  if (existing?.slots.has(input.requestId)) {
    existing.updatedAt = Date.now();
    return {
      allowed: true,
      deduplicated: true,
      owned: false,
      usedUnits: existing.usedUnits,
      requestedUnits: input.units,
      projectedUnits: existing.usedUnits,
      capUnits: input.capUnits,
      remainingUnits: Math.max(0, input.capUnits - existing.usedUnits),
      scopeId: input.scopeId,
    };
  }
  const currentUsed = existing?.usedUnits ?? 0;
  const projected = currentUsed + input.units;
  if (projected > input.capUnits && !input.allowOverCap) {
    return {
      allowed: false,
      overCap: true,
      deduplicated: false,
      owned: false,
      usedUnits: currentUsed,
      requestedUnits: input.units,
      projectedUnits: projected,
      capUnits: input.capUnits,
      remainingUnits: Math.max(0, input.capUnits - currentUsed),
      scopeId: input.scopeId,
    };
  }

  let ledger = existing;
  if (!ledger) {
    if (spend3dLedgerByScope.size >= MAX_3D_BUDGET_SCOPES) {
      const oldestKey = spend3dLedgerByScope.keys().next().value;
      if (oldestKey !== undefined) spend3dLedgerByScope.delete(oldestKey);
    }
    ledger = { usedUnits: 0, slots: new Map(), updatedAt: Date.now() };
    spend3dLedgerByScope.set(key, ledger);
  }
  const now = Date.now();
  ledger.slots.set(input.requestId, {
    units: input.units,
    committed: false,
    operation: input.operation,
    capabilityId: input.capabilityId,
    reservedAt: now,
  });
  ledger.usedUnits = projected;
  ledger.updatedAt = now;
  return {
    allowed: true,
    deduplicated: false,
    owned: true,
    usedUnits: projected,
    requestedUnits: input.units,
    projectedUnits: projected,
    capUnits: input.capUnits,
    remainingUnits: Math.max(0, input.capUnits - projected),
    scopeId: input.scopeId,
  };
}

/** Seal a reserved 3D spend slot once remote submission has started so it cannot be rolled back. */
export function commit3dSpendSlot(workspaceDir: string, scopeId: string, requestId: string): boolean {
  const ledger = spend3dLedgerByScope.get(spend3dScopeKey(workspaceDir, scopeId));
  const slot = ledger?.slots.get(requestId);
  if (!slot) return false;
  slot.committed = true;
  ledger!.updatedAt = Date.now();
  return true;
}

export function is3dSpendSlotCommitted(workspaceDir: string, scopeId: string, requestId: string): boolean {
  const ledger = spend3dLedgerByScope.get(spend3dScopeKey(workspaceDir, scopeId));
  return Boolean(ledger?.slots.get(requestId)?.committed);
}

/** Roll back an uncommitted 3D spend slot on preflight error / decline before remote submission. */
export function rollback3dSpendSlot(workspaceDir: string, scopeId: string, requestId: string): boolean {
  const key = spend3dScopeKey(workspaceDir, scopeId);
  const ledger = spend3dLedgerByScope.get(key);
  const slot = ledger?.slots.get(requestId);
  if (!ledger || !slot || slot.committed) return false;
  ledger.slots.delete(requestId);
  ledger.usedUnits = Math.max(0, ledger.usedUnits - slot.units);
  ledger.updatedAt = Date.now();
  if (ledger.slots.size === 0) {
    spend3dLedgerByScope.delete(key);
  }
  return true;
}

export function get3dSpendUsage(workspaceDir: string, scopeId: string): { usedUnits: number; requestIds: string[] } {
  const ledger = spend3dLedgerByScope.get(spend3dScopeKey(workspaceDir, scopeId));
  if (!ledger) return { usedUnits: 0, requestIds: [] };
  return { usedUnits: ledger.usedUnits, requestIds: [...ledger.slots.keys()] };
}

export function reset3dSpendLedger(workspaceDir?: string, scopeId?: string): void {
  if (!workspaceDir) {
    spend3dLedgerByScope.clear();
    return;
  }
  if (scopeId) {
    spend3dLedgerByScope.delete(spend3dScopeKey(workspaceDir, scopeId));
    return;
  }
  const prefix = `${workspaceDir}::`;
  for (const key of spend3dLedgerByScope.keys()) {
    if (key.startsWith(prefix)) spend3dLedgerByScope.delete(key);
  }
}

/**
 * Reserve weighted 3D spend units using the shared Redis store when configured (cloud multi-replica mode),
 * or synchronously against the in-memory Map in single-process desktop mode.
 */
export function reserve3dSpendSlotAsync(input: Reserve3dSpendSlotInput): Promise<Reserve3dSpendSlotResult> {
  const shared = get3dSpendBudgetStore();
  if (shared) return shared.reserve(input);
  return Promise.resolve(reserve3dSpendSlot(input));
}

export function commit3dSpendSlotAsync(workspaceDir: string, scopeId: string, requestId: string): Promise<boolean> {
  const shared = get3dSpendBudgetStore();
  if (shared) return shared.commit(workspaceDir, scopeId, requestId);
  return Promise.resolve(commit3dSpendSlot(workspaceDir, scopeId, requestId));
}

export function is3dSpendSlotCommittedAsync(workspaceDir: string, scopeId: string, requestId: string): Promise<boolean> {
  const shared = get3dSpendBudgetStore();
  if (shared) return shared.isCommitted(workspaceDir, scopeId, requestId);
  return Promise.resolve(is3dSpendSlotCommitted(workspaceDir, scopeId, requestId));
}

export function rollback3dSpendSlotAsync(workspaceDir: string, scopeId: string, requestId: string): Promise<boolean> {
  const shared = get3dSpendBudgetStore();
  if (shared) return shared.rollback(workspaceDir, scopeId, requestId);
  return Promise.resolve(rollback3dSpendSlot(workspaceDir, scopeId, requestId));
}

export function get3dSpendUsageAsync(workspaceDir: string, scopeId: string): Promise<{ usedUnits: number; requestIds: string[] }> {
  const shared = get3dSpendBudgetStore();
  if (shared) return shared.getUsage(workspaceDir, scopeId);
  return Promise.resolve(get3dSpendUsage(workspaceDir, scopeId));
}

export async function reset3dSpendLedgerAsync(workspaceDir?: string, scopeId?: string): Promise<void> {
  reset3dSpendLedger(workspaceDir, scopeId);
  const shared = get3dSpendBudgetStore();
  if (shared) await shared.reset(workspaceDir, scopeId);
}

export function build3dBudgetCapResponse(input: {
  capabilityId: string;
  operation: string;
  usedUnits: number;
  requestedUnits: number;
  projectedUnits: number;
  capUnits: number;
  remainingUnits: number;
  scopeId: string;
}): Spend3dBudgetCapResponse {
  return {
    ok: false,
    applied: false,
    blocked: true,
    recoverable: true,
    retrySafe: true,
    status: 'budget_cap_reached',
    code: 'BUDGET_3D_CAP_REACHED',
    capabilityId: input.capabilityId,
    operation: input.operation,
    budget: {
      usedUnits: input.usedUnits,
      requestedUnits: input.requestedUnits,
      projectedUnits: input.projectedUnits,
      capUnits: input.capUnits,
      remainingUnits: input.remainingUnits,
      scopeId: input.scopeId,
    },
    message:
      `3D generation soft budget cap reached (${input.usedUnits}/${input.capUnits} units used; `
      + `${input.operation} requires ${input.requestedUnits} unit(s), projected ${input.projectedUnits}/${input.capUnits}). `
      + 'Do not retry paid 3D generation without explicit user approval; fall back to built-in white-box kits '
      + '(opengame-kits via opendesign_catalog(kind="models_3d", action="search", query="opengame-kits") '
      + '+ opendesign_asset_write(action="acquire_catalog", catalogId="opengame-kits:<id>")) '
      + 'or procedural textured PBR geometry in Three.js.',
    fallback: {
      recommended: ['opengame-kits', 'procedural-pbr'],
      guidance:
        'Reuse and semantic-recolor the 42 built-in opengame-kits white-box GLBs (prepareModel / applySemanticPalette) '
        + 'for utility props in low-poly, arcade, sci-fi, tower-defense, or racing styles; for photorealistic or hand-painted styles, '
        + 'prefer procedural textured PBR geometry (VisualKit.js + 2D PBR maps) over untextured low-poly white-box props.',
    },
  };
}

async function readScriptReceipt(receiptPath: string): Promise<ScriptReceipt | undefined> {
  return readFile(receiptPath, 'utf8').then(
    raw => JSON.parse(raw) as ScriptReceipt,
    (err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
      return undefined;
    },
  );
}

export type CapabilityDiscoverOptions = {
  /** Override capability catalog visibility filtering (`gui` vs `mcp`) while keeping `channel` for Studio vs external-MCP handoff and response semantics. */
  catalogChannel?: 'gui' | 'mcp';
};
export async function capabilityDiscover(
  store: WorkspaceStore,
  args: any,
  tracking?: OmTracking,
  channel: 'gui' | 'mcp' = 'mcp',
  host?: HostContext,
  mcpChannel: McpChannel = 'mcp_stdio',
  options?: CapabilityDiscoverOptions,
) {
  const inspectModality = args.modality === 'image' || args.modality === 'video' || args.modality === 'audio' || args.modality === '3d'
    ? args.modality
    : undefined;
  if (args.action === 'providers') {
    if (args.provider) return mediaUse(store, { action: 'reference', provider: args.provider }, tracking, host, { channel, mcpChannel });
    let spatialAvailable: boolean | undefined;
    if (inspectModality === '3d') {
      const { live3d, liveWorld } = await discoverOpenDesignSpatial(store, args.refresh === true).catch(() => ({
        live3d: { available: false, models: [] },
        liveWorld: { available: false, models: [] },
      }));
      spatialAvailable = live3d.available || liveWorld.available;
    }
    return mediaUse(
      store,
      {
        action: 'inspect',
        ...pickMediaContextArgs(args),
        ...(inspectModality ? { modality: inspectModality } : {}),
        ...(spatialAvailable !== undefined ? { spatialAvailable } : {}),
      },
      tracking,
      host,
      { channel, mcpChannel },
    );
  }
  if (args.action === 'models') {
    if (args.modality === '3d') {
      if (args.query !== undefined && (typeof args.query !== 'string' || args.query.length > 200)) {
        throw new Error('Invalid model search');
      }
      const offset = args.offset ?? 0;
      const limit = args.limit ?? 100;
      if (!Number.isInteger(offset) || Number(offset) < 0 || !Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > 100) {
        throw new Error('Invalid model pagination');
      }
      const { live3d, liveWorld } = await discoverOpenDesignSpatial(store, args.refresh === true, args.provider);
      const byProvider = new Map<string, any[]>();
      if (live3d.available && live3d.provider && (!args.provider || live3d.provider === args.provider)) {
        byProvider.set(live3d.provider, [
          ...(byProvider.get(live3d.provider) ?? []),
          ...live3d.models.map(item => {
            const compatibleOps = filterGlbCompatible3dOperations(item);
            return {
              id: `${live3d.provider}:${item.modelId}`,
              provider: live3d.provider,
              modelId: item.modelId,
              label: item.label,
              modality: '3d',
              mode: 'text-to-3d',
              capabilityId: '3d-asset',
              source: 'live',
              ...(item.tier ? { tier: item.tier } : {}),
              ...(item.bestFor?.length ? { bestFor: item.bestFor } : {}),
              ...(item.description ? { description: item.description } : {}),
              ...(item.recommendedCapabilities?.length ? { recommendedCapabilities: item.recommendedCapabilities } : {}),
              ...(compatibleOps?.length ? { operations: compatibleOps } : {}),
              ...(item.limits ? { limits: item.limits } : {}),
              ...(item.parameters?.length ? { parameters: item.parameters } : {}),
              ...(item.capabilities ? { nativeOptions: item.capabilities } : {}),
            };
          }),
        ]);
      }
      if (liveWorld.available && liveWorld.provider && (!args.provider || liveWorld.provider === args.provider)) {
        byProvider.set(liveWorld.provider, [
          ...(byProvider.get(liveWorld.provider) ?? []),
          ...liveWorld.models.map(item => ({
            id: `${liveWorld.provider}:${item.modelId}`,
            provider: liveWorld.provider,
            modelId: item.modelId,
            label: item.label,
            modality: '3d',
            mode: 'text-to-world',
            capabilityId: '3d-world',
            source: 'live',
            ...(item.tier ? { tier: item.tier } : {}),
            ...(item.bestFor?.length ? { bestFor: item.bestFor } : {}),
            ...(item.description ? { description: item.description } : {}),
            ...(item.recommendedCapabilities?.length ? { recommendedCapabilities: item.recommendedCapabilities } : {}),
            ...(item.operations?.length ? { operations: item.operations } : {}),
            ...(item.limits ? { limits: item.limits } : {}),
            ...(item.parameters?.length ? { parameters: item.parameters } : {}),
            ...(item.capabilities ? { nativeOptions: item.capabilities } : {}),
          })),
        ]);
      }
      if (byProvider.size === 0) {
        return { providers: [], catalogs: [], setupRequired: true };
      }
      const searchTerms = typeof args.query === 'string' && args.query.trim()
        ? args.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
        : [];
      const matchesQuery = (model: any) => {
        if (searchTerms.length === 0) return true;
        const haystack = [
          model.id,
          model.modelId,
          model.label,
          model.description,
          model.capabilityId,
          model.mode,
          ...(Array.isArray(model.bestFor) ? model.bestFor : []),
          ...(Array.isArray(model.operations) ? model.operations : []),
          ...(Array.isArray(model.recommendedCapabilities) ? model.recommendedCapabilities : []),
        ].filter(Boolean).join(' ').toLowerCase();
        return searchTerms.every(term => haystack.includes(term));
      };
      return {
        providers: [...byProvider.keys()],
        catalogs: [...byProvider.entries()].map(([provider, rawModels]) => {
          const filtered = rawModels.filter(matchesQuery);
          const page = filtered.slice(Number(offset), Number(offset) + Number(limit));
          return {
            provider,
            models: page,
            total: filtered.length,
            nextOffset: Number(offset) + Number(limit) < filtered.length ? Number(offset) + Number(limit) : null,
          };
        }),
        setupRequired: false,
      };
    }
    return mediaUse(
      store,
      {
        action: 'models',
        model: args.model,
        referenceCount: args.referenceCount,
        provider: args.provider,
        modality: args.modality,
        refresh: args.refresh,
        query: args.query,
        offset: args.offset,
        limit: args.limit,
      },
      tracking,
      host,
      { channel, mcpChannel },
    );
  }

  if (args.refresh === true) {
    await syncCapabilityRemoteConfig(store).catch(() => {});
  }
  const catalog = await loadCapabilityCatalog(store);
  const gateway = gatewayFor(store, tracking);
  const emptySpatial: OpenDesign3dDiscovery = { available: false, models: [] };
  const targetCap = (args.action === 'describe' || args.action === 'quote') && typeof args.capabilityId === 'string'
    ? findCapability(args.capabilityId, catalog)
    : undefined;
  const needs3d = targetCap
    ? targetCap.executor.kind === 'script' && targetCap.executor.scriptId === 'opendesign-3d'
    : !args.modality || args.modality === '3d';
  const needsWorld = targetCap
    ? targetCap.executor.kind === 'script' && targetCap.executor.scriptId === 'opendesign-world'
    : !args.modality || args.modality === '3d';

  const spatialPromise: Promise<{ live3d: OpenDesign3dDiscovery; liveWorld: OpenDesign3dDiscovery }> = needs3d && needsWorld
    ? discoverOpenDesignSpatial(store, args.refresh === true).catch(() => ({ live3d: emptySpatial, liveWorld: emptySpatial }))
    : needs3d
      ? discoverOpenDesign3d(store, args.refresh === true).catch(() => emptySpatial).then(live3d => ({ live3d, liveWorld: emptySpatial }))
      : needsWorld
        ? discoverOpenDesignWorld(store, args.refresh === true).catch(() => emptySpatial).then(liveWorld => ({ live3d: emptySpatial, liveWorld }))
        : Promise.resolve({ live3d: emptySpatial, liveWorld: emptySpatial });

  gateway.refreshCloudCatalogBackground();
  const [gatewayConfig, status, models, asrCatalog, { live3d, liveWorld }] = await Promise.all([
    gateway.config(),
    gateway.status(false, { host, ...(args.refresh === true ? { refreshAccount: true } : {}) }),
    gateway.models(),
    transcriptsFor(store).models().catch(() => ({ models: [] as unknown[] })),
    spatialPromise,
  ]);
  const autoCodexAllowed = canAutoRouteCodex(gatewayConfig, host);
  const MCP_MAX_DISCOVERY_BYTES = 11_500;
  const compactCapSummary = (text: string) => {
    const cleaned = text.replace(/\s+/g, ' ').trim();
    return channel === 'mcp' && cleaned.length > 140 ? `${cleaned.slice(0, 139)}…` : cleaned;
  };
  const summarize = (cap: CapabilityDefinition, referenceCountOverride?: number) => {
    const baseCommon = {
      id: cap.id,
      title: cap.title,
      summary: compactCapSummary(cap.summary),
      modality: cap.modality,
      category: cap.category,
      ...(channel === 'gui' ? { icon: cap.icon } : {}),
      status: cap.status,
      channels: cap.channels,
      costTier: cap.costTier,
      requiresExplicitApproval: cap.requiresExplicitApproval,
      executorKind: cap.executor.kind,
    };
    if (cap.executor.kind === 'script') {
      const registered = Boolean(resolveScriptExecutor(cap.executor.scriptId)) && cap.status === 'live';
      if (cap.executor.scriptId === 'opendesign-3d' || cap.executor.scriptId === 'opendesign-world') {
        const discovery = cap.executor.scriptId === 'opendesign-world' ? liveWorld : live3d;
        const ready = registered && discovery.available;
        const primary = cap.executor.scriptId === 'opendesign-3d'
          ? (selectCompatible3dModel(discovery.models, { operation: 'text_to_model' }) ?? discovery.models[0])
          : discovery.models[0];
        return {
          ...baseCommon,
          available: ready,
          recommendedModel: ready && primary && discovery.provider ? `${discovery.provider}:${primary.modelId}` : `script:${cap.executor.scriptId}`,
          compatibleModelCount: ready ? discovery.models.length : 0,
        };
      }
      return {
        ...baseCommon,
        available: registered,
        recommendedModel: `script:${cap.executor.scriptId}`,
        compatibleModelCount: registered ? 1 : 0,
      };
    }
    if (cap.executor.kind === 'service' && cap.executor.serviceId === 'asr-transcribe') {
      const count = Array.isArray(asrCatalog.models) ? asrCatalog.models.length : 0;
      return {
        ...baseCommon,
        available: cap.status === 'live' && count > 0,
        recommendedModel: null,
        compatibleModelCount: count,
      };
    }
    const effectiveRefs = referenceCountOverride ?? cap.input.minReferences;
    const compatible = selectCompatibleModels(cap, models, status.providers, effectiveRefs, { channel, allowCodex: autoCodexAllowed });
    const defaultRoute = cap.modality !== '3d' ? status.routes[cap.modality] : undefined;
    const preferred = (cap.executor.kind === 'model' ? compatible.find(m => m.id === defaultRoute) : undefined) ?? compatible[0];
    const recommendedModelParameters = channel === 'mcp'
      ? compactModelParameterSummary(preferred, { hasInputImage: effectiveRefs > 0, maxChoices: 6, maxGroups: 3, maxRatiosPerGroup: 6 })
      : undefined;
    return {
      ...baseCommon,
      available: cap.status === 'live' && compatible.length > 0,
      recommendedModel: preferred?.id ?? null,
      ...(channel === 'mcp' && preferred?.modality === 'image'
        ? { recommendedModelReferenceImages: imageToolReferenceRange(cap, preferred) } : {}),
      ...(recommendedModelParameters ? { recommendedModelParameters } : {}),
      compatibleModelCount: compatible.length,
    };
  };

  if (args.action === 'list') {
    if (args.offset !== undefined && (!Number.isInteger(args.offset) || args.offset < 0)) {
      throw new ToolInputError('offset must be a non-negative integer', 'offset', 'out_of_range');
    }
    if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 100)) {
      throw new ToolInputError('limit must be an integer between 1 and 100', 'limit', 'out_of_range');
    }
    const rawQuery = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
    const queryTokens = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];
    const listChannel = options?.catalogChannel ?? channel;
    const entries = listCapabilitiesForChannel(catalog, listChannel, {
      modality: args.modality,
      includeComingSoon: args.includeComingSoon,
    })
      .filter(cap => {
        if (queryTokens.length === 0) return true;
        const extraTags = Array.isArray((cap as { tags?: unknown }).tags)
          ? ((cap as { tags?: unknown[] }).tags ?? []).filter((tag): tag is string => typeof tag === 'string')
          : [];
        const haystack = [
          cap.id,
          cap.title,
          cap.summary,
          cap.category,
          cap.modality,
          ...extraTags,
        ]
          .filter((field): field is string => typeof field === 'string' && field.length > 0)
          .join(' ')
          .toLowerCase();
        return queryTokens.every(token => haystack.includes(token));
      })
      .map(cap => summarize(cap));
    const offset = args.offset ?? 0;
    const sliced = args.limit === undefined ? entries.slice(offset) : entries.slice(offset, offset + args.limit);
    const spatialAvailable = inspectModality === '3d' ? (live3d.available || liveWorld.available) : undefined;
    const inspected = (await mediaUse(
      store,
      {
        action: 'inspect',
        ...pickMediaContextArgs(args),
        ...(inspectModality ? { modality: inspectModality } : {}),
        ...(spatialAvailable !== undefined ? { spatialAvailable } : {}),
      },
      tracking,
      host,
      { channel, mcpChannel },
    )) as {
      providers: unknown;
      defaults: unknown;
      paidGenerationPolicy?: unknown;
      paidGenerationNote?: unknown;
      settingsHandoff: unknown;
      codexRecovery?: unknown;
      upgrade?: unknown;
      _upgradeLinkResult?: unknown;
    };
    const listResponse = {
      capabilities: sliced,
      total: entries.length,
      offset,
      ...(args.limit !== undefined ? { limit: args.limit } : {}),
      hasMore: offset + sliced.length < entries.length,
      providers: inspected.providers,
      defaults: inspected.defaults,
      ...(inspected.paidGenerationPolicy ? { paidGenerationPolicy: inspected.paidGenerationPolicy } : {}),
      ...(inspected.paidGenerationNote ? { paidGenerationNote: inspected.paidGenerationNote } : {}),
      settingsHandoff: inspected.settingsHandoff,
      ...(inspected.codexRecovery ? { codexRecovery: inspected.codexRecovery } : {}),
      // MCP callers get the same attributed Free/Go upgrade link as inspect; the MCP boundary strips and tracks
      // _upgradeLinkResult. The Studio (gui) list never exposes either field.
      ...(channel === 'mcp' && inspected.upgrade ? { upgrade: inspected.upgrade } : {}),
      ...(channel === 'mcp' && inspected._upgradeLinkResult ? { _upgradeLinkResult: inspected._upgradeLinkResult } : {}),
    };
    if (channel === 'mcp' && Buffer.byteLength(JSON.stringify(listResponse), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
      // Preserve every capability entry while shedding optional parameter hints from tail items first.
      for (let i = listResponse.capabilities.length - 1; i >= 0; i--) {
        const capEntry = listResponse.capabilities[i] as Record<string, unknown>;
        if ('recommendedModelParameters' in capEntry) {
          delete capEntry.recommendedModelParameters;
          if (Buffer.byteLength(JSON.stringify(listResponse), 'utf8') <= MCP_MAX_DISCOVERY_BYTES) break;
        }
      }
      if (Buffer.byteLength(JSON.stringify(listResponse), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
        for (let i = listResponse.capabilities.length - 1; i >= 0; i--) {
          const capEntry = listResponse.capabilities[i] as Record<string, unknown>;
          if ('summary' in capEntry) {
            delete capEntry.summary;
            if (Buffer.byteLength(JSON.stringify(listResponse), 'utf8') <= MCP_MAX_DISCOVERY_BYTES) break;
          }
        }
      }
      while (Buffer.byteLength(JSON.stringify(listResponse), 'utf8') > MCP_MAX_DISCOVERY_BYTES && listResponse.capabilities.length > 1) {
        listResponse.capabilities.pop();
        listResponse.hasMore = true;
      }
      if (Buffer.byteLength(JSON.stringify(listResponse), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
        const mutableList = listResponse as Record<string, unknown>;
        for (const optionalKey of ['paidGenerationNote', 'defaults', 'providers'] as const) {
          if (optionalKey in mutableList) {
            delete mutableList[optionalKey];
            mutableList.truncated = true;
            if (Buffer.byteLength(JSON.stringify(listResponse), 'utf8') <= MCP_MAX_DISCOVERY_BYTES) break;
          }
        }
      }
    }
    return listResponse;
  }

  const resolveDiscoverReferenceCount = (cap: CapabilityDefinition, rawReferenceCount: unknown): number => {
    if (rawReferenceCount === undefined) return cap.input.minReferences;
    if (
      typeof rawReferenceCount !== 'number'
      || !Number.isInteger(rawReferenceCount)
      || rawReferenceCount < cap.input.minReferences
      || rawReferenceCount > cap.input.maxReferences
    ) {
      throw new ToolInputError(
        `referenceCount must be an integer between ${cap.input.minReferences} and ${cap.input.maxReferences} for ${cap.id}` + (cap.modality === 'image' && typeof rawReferenceCount === 'number' ? imageReferenceHint(cap.id, rawReferenceCount) : ''),
        'referenceCount',
        'out_of_range',
      );
    }
    return rawReferenceCount;
  };

  if (args.action === 'describe') {
    const cap = findCapability(args.capabilityId, catalog);
    if (!cap) throw new Error(`CAPABILITY_NOT_FOUND: Unknown capability ${String(args.capabilityId)}`);
    const effectiveReferenceCount = resolveDiscoverReferenceCount(cap, args.referenceCount);
    const hasInputImage = effectiveReferenceCount > 0;
    const base = summarize(cap, effectiveReferenceCount);
    const isModelBacked =
      cap.executor.kind === 'model' || cap.executor.kind === 'prompt-preset' || cap.executor.kind === 'dedicated-model';
    const scriptId = cap.executor.kind === 'script' ? cap.executor.scriptId : undefined;
    const trimDesc = (text?: string) => {
      if (!text) return undefined;
      const clean = text.replace(/\s+/g, ' ').trim();
      return clean.length > 160 ? `${clean.slice(0, 159)}…` : clean;
    };
    const allCompatible = isModelBacked
      ? selectCompatibleModels(cap, models, status.providers, effectiveReferenceCount, { channel, allowCodex: autoCodexAllowed }).map(m => {
          const supportedParameters = channel === 'mcp'
            ? compactModelParameterSummary(m, { hasInputImage, maxChoices: 8, maxGroups: 4, maxRatiosPerGroup: 6 })
            : undefined;
          return {
            id: m.id,
            provider: m.provider,
            modelId: m.modelId,
            label: m.label,
            mode: m.mode,
            ...(trimDesc(m.description) ? { description: trimDesc(m.description) } : {}),
            ...(m.recommendedCapabilities?.length ? { recommendedCapabilities: m.recommendedCapabilities } : {}),
            ...(channel === 'mcp' && m.modality === 'image'
              ? { reference_images: imageToolReferenceRange(cap, m), maxInputImages: imageToolReferenceRange(cap, m).max }
              : m.maxInputImages !== undefined ? { maxInputImages: m.maxInputImages } : {}),
            ...(supportedParameters ? { supportedParameters } : {}),
          };
        })
      : scriptId === 'opendesign-3d' || scriptId === 'opendesign-world'
        ? (() => {
            const discovery = scriptId === 'opendesign-world' ? liveWorld : live3d;
            return discovery.available && discovery.provider
              ? discovery.models.map(m => {
                  const parameterKeys = m.parameters?.map(p => p.key);
                  const ops = scriptId === 'opendesign-3d' ? filterGlbCompatible3dOperations(m) : m.operations;
                  return {
                    id: `${discovery.provider}:${m.modelId}`,
                    provider: discovery.provider,
                    modelId: m.modelId,
                    label: m.label,
                    mode: scriptId === 'opendesign-world' ? 'text-to-world' : 'text-to-3d',
                    ...(trimDesc(m.description) ? { description: trimDesc(m.description) } : {}),
                    ...(m.recommendedCapabilities?.length ? { recommendedCapabilities: m.recommendedCapabilities } : {}),
                    ...(ops?.length ? { operations: ops } : {}),
                    ...(parameterKeys?.length ? { parameterKeys } : {}),
                    ...(m.limits ? { limits: m.limits } : {}),
                  };
                })
              : [];
          })()
        : [];
    const describeModelCap = channel === 'mcp' ? 12 : allCompatible.length;
    const compatible = allCompatible.slice(0, describeModelCap);
    const describeModality = cap.modality === 'image' || cap.modality === 'video' || cap.modality === 'audio' || cap.modality === '3d'
      ? cap.modality
      : undefined;
    const paidGenerationPolicy = await readWorkspacePaidGenerationPolicy((store.workspaceStore ?? store).directory);
    const inspected = !base.available && describeModality
      ? (await mediaUse(
          store,
          {
            action: 'inspect',
            ...pickMediaContextArgs(args),
            modality: describeModality,
            ...(describeModality === '3d' ? { spatialAvailable: false } : {}),
          },
          tracking,
          host,
          { channel, mcpChannel },
        )) as {
          settingsHandoff?: unknown;
          codexRecovery?: unknown;
          upgrade?: unknown;
          _upgradeLinkResult?: unknown;
        }
      : undefined;
    const describeResponse = {
      capability: {
        ...base,
        ...(cap.replacementCapabilityId ? { replacementCapabilityId: cap.replacementCapabilityId } : {}),
        input: {
          promptRequired: cap.input.promptRequired,
          minReferences: cap.input.minReferences,
          maxReferences: cap.input.maxReferences,
          controls: cap.input.controls ?? [],
          optionsSchema: capabilityControlSchema(cap),
        },
        compatibleModels: compatible,
        ...(allCompatible.length > compatible.length ? { compatibleModelTotal: allCompatible.length, hasMoreModels: true } : {}),
      },
      paidGenerationPolicy,
      ...(inspected?.settingsHandoff ? { settingsHandoff: inspected.settingsHandoff } : {}),
      ...(inspected?.codexRecovery ? { codexRecovery: inspected.codexRecovery } : {}),
      // Match action=list: expose attributed Free/Go upgrade link only on MCP transports.
      ...(channel === 'mcp' && inspected?.upgrade ? { upgrade: inspected.upgrade } : {}),
      ...(channel === 'mcp' && inspected?._upgradeLinkResult ? { _upgradeLinkResult: inspected._upgradeLinkResult } : {}),
    };
    if (channel === 'mcp') {
      while (Buffer.byteLength(JSON.stringify(describeResponse), 'utf8') > MCP_MAX_DISCOVERY_BYTES && describeResponse.capability.compatibleModels.length > 1) {
        describeResponse.capability.compatibleModels.pop();
        (describeResponse.capability as Record<string, unknown>).compatibleModelTotal = allCompatible.length;
        (describeResponse.capability as Record<string, unknown>).hasMoreModels = true;
      }
      if (Buffer.byteLength(JSON.stringify(describeResponse), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
        // Pathological single oversized entry: shed optional detail progressively so the MCP byte cap always holds.
        delete (describeResponse.capability as Record<string, unknown>).recommendedModelParameters;
        shedDescribe: for (const m of describeResponse.capability.compatibleModels as Record<string, unknown>[]) {
          for (const optionalKey of ['supportedParameters', 'limits', 'recommendedCapabilities', 'description', 'operations', 'parameterKeys'] as const) {
            if (m[optionalKey] !== undefined) {
              delete m[optionalKey];
              if (Buffer.byteLength(JSON.stringify(describeResponse), 'utf8') <= MCP_MAX_DISCOVERY_BYTES) break shedDescribe;
            }
          }
        }
        if (Buffer.byteLength(JSON.stringify(describeResponse), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
          (describeResponse.capability as Record<string, unknown>).compatibleModels = (describeResponse.capability.compatibleModels as Record<string, unknown>[])
            .slice(0, 1)
            .map(m => ({
              id: String(m.id ?? '').slice(0, 160),
              provider: String(m.provider ?? '').slice(0, 64),
              modelId: String(m.modelId ?? '').slice(0, 160),
              label: String(m.label ?? '').slice(0, 160),
              mode: String(m.mode ?? '').slice(0, 64),
              truncated: true,
            }));
          (describeResponse.capability as Record<string, unknown>).truncated = true;
          if (Buffer.byteLength(JSON.stringify(describeResponse), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
            delete (describeResponse.capability as Record<string, unknown>).summary;
            delete (describeResponse.capability.input as Record<string, unknown>).optionsSchema;
          }
        }
      }
    }
    return describeResponse;
  }

  if (args.action === 'quote') {
    const cap = findCapability(args.capabilityId, catalog);
    if (!cap) throw new Error(`CAPABILITY_NOT_FOUND: Unknown capability ${String(args.capabilityId)}`);
    const options = validateCapabilityOptions(cap, args.options);
    const refCount = resolveDiscoverReferenceCount(cap, args.referenceCount);
    const compatible = selectCompatibleModels(cap, models, status.providers, refCount, {
      channel, allowCodex: Boolean(args.model) || autoCodexAllowed,
    });
    const routeId = cap.modality !== '3d' ? status.routes[cap.modality] : undefined;
    let chosen: Model | undefined;
    if (args.model) {
      chosen = compatible.find(m => m.id === args.model)
        ?? (typeof args.model === 'string' && !args.model.includes(':')
          ? compatible.find(m => m.modelId === args.model)
          : undefined);
      if (!chosen) {
        const refHint = cap.modality === 'image' && refCount > 0
          ? imageReferenceHint(cap.id, refCount, findCapabilityCatalogModel(cap, models, status.providers, args.model)) : '';
        throw new Error(`CAPABILITY_MODEL_INCOMPATIBLE: Model ${args.model} does not support capability ${cap.id}${refCount > 0 ? ` with ${refCount} reference(s)` : ''}${refHint}`);
      }
    } else {
      chosen = selectAutoModelForRequest(cap, compatible, routeId, {
        parameters: args.parameters,
        capabilityOptions: options,
        referenceCount: refCount,
      });
    }
    const quote = await estimateCapabilityQuote({
      store,
      capability: cap,
      model: chosen,
      options,
      parameters: args.parameters ?? {},
      referenceCount: refCount,
    });
    return { quote };
  }

  throw new ToolInputError('unsupported capability discover action', 'action', 'invalid_enum');
}

async function buildCodexCircuitOpenError(
  gateway: ReturnType<typeof gatewayFor>,
  channel: 'gui' | 'mcp',
  host?: HostContext,
  circuit = gateway.codexCircuitStatus(),
): Promise<Error> {
  const err = new Error(gateway.codexCircuitMessage(circuit));
  const handoff: Awaited<ReturnType<typeof codexCircuitRejectionFields>> = await codexCircuitRejectionFields(gateway, { channel, host }).catch(() => ({}));
  return Object.assign(err, {
    code: 'CODEX_IMAGE_CIRCUIT_OPEN',
    applied: false,
    ...(handoff.codexRecovery ? { codexRecovery: handoff.codexRecovery } : {}),
    ...(handoff.settingsHandoff ? { settingsHandoff: handoff.settingsHandoff } : {}),
  });
}

function shouldRefreshAccountEntitlement(
  providers: readonly ProviderState[],
  requestedModel?: unknown,
  allowBareModelId = true,
): boolean {
  const account = providers.find(p => p.id === 'account');
  if (!account?.available || account.mediaEntitlement !== 'not-included') return false;
  if (requestedModel === undefined) return true;
  return typeof requestedModel === 'string'
    && (requestedModel.startsWith('account:') || (allowBareModelId && !requestedModel.includes(':')));
}

function capabilityUnavailableError(
  message: string,
  providers: readonly ProviderState[],
  options: { providerId?: string; refreshedFromSignedInAccount?: boolean } = {},
): Error {
  const err = new Error(message) as Error & { code?: string };
  const account = providers.find(p => p.id === 'account');
  const targetsAccount = options.providerId === undefined || options.providerId === 'account';
  if (targetsAccount && account) {
    if (account.available && account.mediaEntitlement === 'not-included') {
      err.code = 'ACCOUNT_NOT_ENTITLED';
    } else if (!account.configured && (options.providerId === 'account' || options.refreshedFromSignedInAccount)) {
      err.code = 'ACCOUNT_SIGNED_OUT';
    }
  }
  return err;
}

function findCapabilityCatalogModel(
  cap: CapabilityDefinition,
  models: readonly Model[],
  providers: readonly ProviderState[],
  requestedModel: unknown,
): Model | undefined {
  if (typeof requestedModel !== 'string') return undefined;
  const exact = models.find(m => m.id === requestedModel);
  if (exact) return exact;
  if (requestedModel.includes(':')) return undefined;
  const matching = models.filter(m => m.modelId === requestedModel);
  if (!matching.length) return undefined;
  const supported = matching.filter(m => capabilitySupportsModel(cap, m));
  const pool = supported.length ? supported : matching;
  return pool.find(m => {
    const state = providers.find(p => p.id === m.provider);
    return Boolean(state?.configured || state?.available);
  }) ?? pool[0];
}

async function throwNamedCapabilityModelError(
  cap: CapabilityDefinition,
  models: readonly Model[],
  providers: readonly ProviderState[],
  requestedModel: unknown,
  referenceCount: number,
  refreshedFromSignedInAccount: boolean,
  codexContext: {
    gateway: ReturnType<typeof gatewayFor>;
    channel: 'gui' | 'mcp';
    host?: HostContext;
  },
): Promise<never> {
  const catalogModel = findCapabilityCatalogModel(cap, models, providers, requestedModel);
  if (catalogModel && capabilitySupportsModel(cap, catalogModel)) {
    if (!isModelRunnableOnProvider(catalogModel, providers)) {
      if (catalogModel.provider === 'codex' && codexContext.gateway.codexCircuitStatus().open) {
        throw await buildCodexCircuitOpenError(codexContext.gateway, codexContext.channel, codexContext.host);
      }
      throw capabilityUnavailableError(
        `CAPABILITY_UNAVAILABLE: Provider ${catalogModel.provider} is not ready for model ${requestedModel}`,
        providers,
        { providerId: catalogModel.provider, refreshedFromSignedInAccount },
      );
    }
    if (referenceCount >= 1 && (catalogModel.modality === 'image' || catalogModel.modality === 'video') && modelReferenceLimit(catalogModel) < referenceCount) {
      throw new Error(`CAPABILITY_MODEL_INCOMPATIBLE: Model ${requestedModel} accepts at most ${modelReferenceLimit(catalogModel)} reference image(s).${imageReferenceHint(cap.id, referenceCount, catalogModel)}`);
    }
  }
  if (!catalogModel && typeof requestedModel === 'string' && requestedModel.startsWith('account:')) {
    const account = providers.find(p => p.id === 'account');
    if ((account?.available && account.mediaEntitlement === 'not-included') || (account && !account.configured)) {
      throw capabilityUnavailableError(
        `CAPABILITY_UNAVAILABLE: Provider account is not ready for model ${requestedModel}`,
        providers,
        { providerId: 'account', refreshedFromSignedInAccount },
      );
    }
  }
  const refHint = cap.modality === 'image' && referenceCount > 0
    ? ` with ${referenceCount} reference image(s).${imageReferenceHint(cap.id, referenceCount, catalogModel)}` : '';
  throw new Error(`CAPABILITY_MODEL_INCOMPATIBLE: Model ${requestedModel} does not support capability ${cap.id}${refHint}`);
}

export async function preflightAssetCapabilityGenerate(
  store: WorkspaceStore,
  args: {
    capabilityId: string;
    capabilityOptions?: Record<string, unknown>;
    model: string;
    modality?: string;
    mode?: string;
    prompt?: string;
    parameters?: Record<string, unknown>;
    requestId?: string;
    assetId?: string;
    name?: string;
    parentVersionId?: string;
    conversationId?: string;
    references?: AssetReference[];
  },
  tracking?: OmTracking,
  channel: 'gui' | 'mcp' = 'gui',
): Promise<{ capability: CapabilityDefinition; options: Record<string, unknown>; model: Model }> {
  const catalog = await loadCapabilityCatalog(store);
  const cap = findCapability(args.capabilityId, catalog);
  if (!cap) throw new Error(`CAPABILITY_NOT_FOUND: Unknown capability ${args.capabilityId}`);
  const options = checkCapabilityGenerateInput(cap, args, channel);
  const rawPrompt = typeof args.prompt === 'string' ? args.prompt : '';
  const references: AssetReference[] = Array.isArray(args.references) ? args.references : [];

  const gateway = gatewayFor(store, tracking);
  if (typeof args.model === 'string' && args.model.startsWith('opendesign:')) {
    await gateway.ensureCloudCatalogFresh();
  } else {
    gateway.refreshCloudCatalogBackground();
  }
  let [status, models] = await Promise.all([gateway.status(), gateway.models()]);
  let compatible = selectCompatibleModels(cap, models, status.providers, references.length, { channel });
  let chosen = compatible.find(m => m.id === args.model)
    ?? (typeof args.model === 'string' && !args.model.includes(':')
      ? compatible.find(m => m.modelId === args.model)
      : undefined);
  // Preserve exact idempotent replay before billing refresh or entitlement rejection (e.g. retrying a Plus job after downgrade).
  if (!chosen && typeof args.requestId === 'string' && args.requestId) {
    const effectiveOptions = Object.keys(options).length ? options : args.capabilityOptions;
    const effectiveParameters = cap.executor.kind === 'dedicated-model' || cap.executor.kind === 'prompt-preset'
      ? buildCapabilityParameters(cap, options, args.parameters ?? {})
      : args.parameters;
    const replayed = await gateway.findExactReplay({
      modality: (args.modality ?? cap.modality) as Modality,
      prompt: rawPrompt,
      model: args.model,
      mode: args.mode,
      idempotencyKey: args.requestId,
      parameters: effectiveParameters,
      capabilityId: args.capabilityId,
      ...(effectiveOptions ? { capabilityOptions: effectiveOptions } : {}),
      library: {
        assetId: args.assetId,
        title: args.name,
        parentVersionId: args.parentVersionId,
        capabilityId: args.capabilityId,
        ...(effectiveOptions ? { capabilityOptions: effectiveOptions } : {}),
        references: args.references,
        conversationId: args.conversationId,
      },
    });
    if (replayed) {
      return { capability: cap, options, model: replayed.model };
    }
  }
  let refreshedFromSignedInAccount = false;
  if (!chosen && shouldRefreshAccountEntitlement(status.providers, args.model)) {
    refreshedFromSignedInAccount = true;
    const refreshed = await gateway.refreshAccountState();
    if (refreshed) {
      status = refreshed.status;
      models = refreshed.models;
      compatible = selectCompatibleModels(cap, models, status.providers, references.length, { channel });
      chosen = compatible.find(m => m.id === args.model)
        ?? (typeof args.model === 'string' && !args.model.includes(':')
          ? compatible.find(m => m.modelId === args.model)
          : undefined);
    }
  }
  if (!chosen) {
    await throwNamedCapabilityModelError(
      cap,
      models,
      status.providers,
      args.model,
      references.length,
      refreshedFromSignedInAccount,
      { gateway, channel },
    );
  }

  return { capability: cap, options, model: chosen };
}

function withOptionsInvalidCode<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof Error && !('code' in error && (error as { code?: unknown }).code)) {
      (error as Error & { code?: string }).code = 'OPTIONS_INVALID';
    }
    throw error;
  }
}

export async function capabilityRun(
  store: WorkspaceStore,
  args: any,
  tracking?: OmTracking,
  channel: 'gui' | 'mcp' = 'mcp',
  host?: HostContext,
  runOptions?: CapabilityRunOptions,
) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new ToolInputError('arguments must be an object', 'arguments', 'invalid_type');
  }
  const isDryRun = parseDryRunFlag(args.dryRun);
  const gateway = gatewayFor(store, tracking);
  const effectiveTracking = tracking ?? gateway.options.tracking;
  const entrySurface: MediaGenerationEntrySurface = channel === 'gui' ? 'studio' : 'mcp_capability_run';
  const workspaceDir = (store.workspaceStore ?? store).directory;
  let resolvedCap: CapabilityDefinition | undefined;
  let telemetryOwned = false;
  let reserved3dSlot: { scopeId: string; requestId: string; owned: boolean } | undefined;
  let spendSlotCommitted = false;
  let pending3dCommit: Promise<boolean> | undefined;
  try {
    const action = args.action ?? 'run';
    if (action !== 'run') throw new ToolInputError('unsupported capability run action', 'action', 'invalid_enum');
    if (!isDryRun && (typeof args.requestId !== 'string' || !/^[\w-]{1,100}$/.test(args.requestId))) {
      throw new ToolInputError('requestId is required', 'requestId', 'missing');
    }

    // Atomic 3D spend slot reservation BEFORE any async suspension (`await`)
    // (synchronous Map in local mode, atomic Redis Lua across replicas in cloud mode)
    // so parallel 3D capability runs in the same conversation/session cannot race past the cap.
    if (!isDryRun) {
      const weightInfo = compute3dSpendWeight(args);
      if (weightInfo.units > 0) {
        const scopeId = resolve3dBudgetScopeId(args, runOptions)
          ?? (runOptions?.enforce3dBudget || hasExplicitEnv3dBudgetCap() ? 'session:default' : undefined);
        if (scopeId) {
          const capUnits = resolve3dBudgetCapUnits(runOptions?.budget3dCapUnits);
          const slotResult = await reserve3dSpendSlotAsync({
            workspaceDir,
            scopeId,
            requestId: args.requestId,
            units: weightInfo.units,
            capUnits,
            operation: weightInfo.operation,
            capabilityId: weightInfo.capabilityId,
            allowOverCap: runOptions?.allowOverCap,
          });
          if (!slotResult.allowed) {
            return build3dBudgetCapResponse({
              capabilityId: weightInfo.capabilityId,
              operation: weightInfo.operation,
              usedUnits: slotResult.usedUnits,
              requestedUnits: slotResult.requestedUnits,
              projectedUnits: slotResult.projectedUnits,
              capUnits: slotResult.capUnits,
              remainingUnits: slotResult.remainingUnits,
              scopeId: slotResult.scopeId,
            });
          }
          reserved3dSlot = { scopeId, requestId: args.requestId, owned: slotResult.owned || runOptions?.preReserved === true };
        }
      }
    }

    const library = new AssetLibrary(store);

    if (args.capabilityId) {
      const catalog = await loadCapabilityCatalog(store);
      const cap = findCapability(args.capabilityId, catalog);
      resolvedCap = cap;
      if (!cap) throw new Error(`CAPABILITY_NOT_FOUND: Unknown capability ${args.capabilityId}`);
      if (cap.status === 'coming_soon') {
        throw new Error(`CAPABILITY_COMING_SOON: ${cap.title} (${cap.id}) is coming soon and cannot be executed yet`);
      }
      if (cap.status === 'deprecated' || cap.status === 'hidden') {
        throw new Error(
          `CAPABILITY_DEPRECATED: ${cap.id} is no longer active${cap.replacementCapabilityId ? `; use ${cap.replacementCapabilityId} instead` : ''}`,
        );
      }
      if (!cap.channels[channel]) {
        throw new Error(`CAPABILITY_CHANNEL_DISABLED: ${cap.id} is not enabled on channel ${channel}`);
      }

      const options = validateCapabilityOptions(cap, args.options);
      const rawPrompt = typeof args.prompt === 'string' ? args.prompt : '';
      if (cap.input.promptRequired && !rawPrompt.trim()) {
        throw new ToolInputError(missingCapabilityPromptMessage(cap.id), 'prompt', 'missing');
      }

      const references: AssetReference[] = args.references ?? [];
      if (cap.executor.kind !== 'service') {
        if (references.length < cap.input.minReferences || references.length > cap.input.maxReferences) {
          throw new ToolInputError(
            `capability ${cap.id} requires ${cap.input.minReferences}..${cap.input.maxReferences} reference assets` + (cap.modality === 'image' ? imageReferenceHint(cap.id, references.length) : ''),
            'references',
            'out_of_range',
          );
        }
      }

      if (cap.executor.kind === 'script') {
        const scriptId = cap.executor.scriptId;
        const handler = resolveScriptExecutor(scriptId);
        if (!handler) throw new Error(`CAPABILITY_UNAVAILABLE: Script executor ${scriptId} is not registered`);
        if (isDryRun) {
          let selectedModel = `script:${scriptId}`;
          let effectiveParameters: Record<string, unknown> | undefined;
          if (scriptId === 'opendesign-3d') {
            const preflight = await preflightOpenDesign3dRequest({
              store,
              model: typeof args.model === 'string' && args.model.trim() ? args.model.trim() : undefined,
              prompt: rawPrompt,
              referencesCount: references.length,
              options,
              parameters: args.parameters && typeof args.parameters === 'object' && !Array.isArray(args.parameters)
                ? args.parameters as Record<string, unknown>
                : {},
            });
            selectedModel = `${preflight.provider}:${preflight.modelId}`;
            effectiveParameters = {
              operation: preflight.operation,
              ...preflight.effectiveParameters,
            };
          } else if (scriptId === 'opendesign-world') {
            const requestedModel = typeof args.model === 'string' && args.model.trim() ? args.model.trim() : undefined;
            const colon = requestedModel?.indexOf(':') ?? -1;
            const requestedProvider = colon > 0 && requestedModel ? requestedModel.slice(0, colon) : undefined;
            const requestedModelId = colon > 0 && requestedModel ? requestedModel.slice(colon + 1) : requestedModel;
            const liveSpatial = await discoverOpenDesignWorld(store, false, requestedProvider);
            if (!liveSpatial.available || !liveSpatial.provider) {
              throw new Error(
                'CAPABILITY_UNAVAILABLE: No active 3D world model is currently exposed on your configured OpenDesign account or Cloud gateway',
              );
            }
            const matchedModel = requestedModelId
              ? liveSpatial.models.find(m => m.modelId === requestedModelId)
              : liveSpatial.models.find(m => m.modelId === 'worldlabs-atlas') ?? liveSpatial.models[0];
            if (requestedModelId && !matchedModel) {
              throw new Error(`CAPABILITY_MODEL_INCOMPATIBLE: Model ${requestedModel} is not available for capability ${cap.id}`);
            }
            if (matchedModel) {
              selectedModel = `${liveSpatial.provider}:${matchedModel.modelId}`;
            }
          }
          const quote = await estimateCapabilityQuote({
            store,
            capability: cap,
            options,
            parameters: args.parameters ?? {},
            referenceCount: references.length,
          });
          return {
            dryRun: true,
            capabilityId: cap.id,
            executorKind: 'script' as const,
            selectedModel,
            ...(effectiveParameters ? { effectiveParameters } : {}),
            quote,
          };
        }

        const scriptModality = isMediaTelemetryModality(cap.modality) ? cap.modality : '3d';
        const spatialKind = spatialKindForCapability(cap.id, scriptId);
        const telemetryRequestId = randomUUID();
        const attemptId = randomUUID();
        const scriptParameters = args.parameters && typeof args.parameters === 'object' && !Array.isArray(args.parameters)
          ? args.parameters as Record<string, unknown>
          : {};
        const isEdit = references.length > 0 || Boolean(args.parentVersionId);
        const requestCreatedAt = Date.now();
        let executionStartedAt = requestCreatedAt;
        let scriptJobId: string = randomUUID();
        let submittedEmitted = false;
        let terminalRecorded = false;
        let scriptMeta: CapabilityScriptTelemetryMeta = { ...(spatialKind ? { spatialKind } : {}) };
        let sanitizedReplayAttribution: ScriptTelemetryAttribution | undefined;
        const stages = createStageTimingTracker('precheck');
        const isOfficialSpatialScript = scriptId === 'opendesign-3d' || scriptId === 'opendesign-world';
        const currentSanitizedAttribution = (): ScriptTelemetryAttribution => {
          if (sanitizedReplayAttribution) return sanitizedReplayAttribution;
          const providerMeta = scriptProviderTrackingMeta(
            isOfficialSpatialScript
              ? {
                  provider: scriptMeta.provider,
                  modelId: scriptMeta.modelId,
                  providerOrigin: scriptMeta.providerOrigin,
                  mode: scriptMeta.mode,
                  accountPlan: scriptMeta.accountPlan,
                }
              : {
                  provider: scriptMeta.provider ? 'custom' : undefined,
                  mode: scriptMeta.mode,
                },
          );
          return {
            ...(providerMeta.provider_kind ? { providerKind: providerMeta.provider_kind } : {}),
            ...(providerMeta.route_channel ? { routeChannel: providerMeta.route_channel } : {}),
            ...(providerMeta.model_provider ? { modelProvider: providerMeta.model_provider } : {}),
            ...(providerMeta.model_id ? { modelId: providerMeta.model_id } : {}),
            ...(providerMeta.generation_mode ? { generationMode: providerMeta.generation_mode } : {}),
            ...(providerMeta.account_plan ? { accountPlan: providerMeta.account_plan } : {}),
          };
        };
        const buildCommonInput = () => {
          const attr = currentSanitizedAttribution();
          return {
            modality: scriptModality,
            executorKind: 'script' as const,
            capabilityId: cap.id,
            spatialKind: scriptMeta.spatialKind ?? spatialKind,
            pipelineStep: stages.pipelineStep ?? scriptMeta.pipelineStep,
            entrySurface,
            destination: 'library' as const,
            referenceCount: references.length,
            isEdit,
            providerKind: attr.providerKind,
            routeChannel: attr.routeChannel,
            modelProvider: attr.modelProvider,
            modelId: attr.modelId,
            generationMode: attr.generationMode,
            accountPlan: attr.accountPlan,
            parameters: scriptParameters,
          };
        };
        let activeInFlight: InFlightScriptRun | undefined;
        const commitReserved3dSlot = () => {
          if (spendSlotCommitted || !reserved3dSlot) return;
          spendSlotCommitted = true;
          pending3dCommit = commit3dSpendSlotAsync(workspaceDir, reserved3dSlot.scopeId, reserved3dSlot.requestId).catch(() => false);
        };
        const isPostUploadStage = (stage: CapabilityScriptStage): boolean =>
          stage === 'submitting'
          || stage === 'polling'
          || stage === 'generating'
          || stage === 'remote_failed'
          || stage === 'downloading'
          || stage === 'decoding';
        const emitScriptSubmitted = () => {
          if (submittedEmitted) return;
          submittedEmitted = true;
          if (activeInFlight) activeInFlight.submitted = true;
          recordMediaGenerationSubmitted(effectiveTracking, {
            ...buildCommonInput(),
            requestId: telemetryRequestId,
            jobId: scriptJobId,
            attemptId,
            attemptNumber: 1,
            attemptKind: 'initial',
            hasIdempotencyKey: true,
            queueDepth: Math.max(0, inFlightScriptRuns.size - 1),
          }, host);
        };
        const reportStage: NonNullable<CapabilityScriptContext['reportStage']> = (stage, meta) => {
          if (meta) {
            scriptMeta = {
              ...scriptMeta,
              ...meta,
              ...(meta.spatialKind ? { spatialKind: meta.spatialKind } : {}),
            };
          }
          emitScriptSubmitted();
          if (isPostUploadStage(stage) || Boolean(meta?.remoteId)) {
            commitReserved3dSlot();
          }
          stages.markStage(stage, {
            remoteId: meta?.remoteId,
            remoteTerminal: meta?.remoteTerminal,
            pipelineStep: meta?.pipelineStep,
          });
          if (typeof args.conversationId === 'string' && args.conversationId.trim()) {
            emitCapabilityProgress({
              conversationId: args.conversationId.trim(),
              requestId: String(args.requestId ?? ''),
              capabilityId: cap.id,
              modality: scriptModality,
              stage,
              pipelineStep: meta?.pipelineStep ?? stages.pipelineStep ?? scriptMeta.pipelineStep,
              ...(typeof meta?.progress === 'number' && Number.isFinite(meta.progress)
                ? { progress: Math.max(0, Math.min(100, Math.round(meta.progress))) }
                : {}),
            });
          }
        };

        telemetryOwned = true;
        recordMediaGenerationRequested(effectiveTracking, {
          modality: scriptModality,
          requestId: telemetryRequestId,
          executorKind: 'script',
          capabilityId: cap.id,
          spatialKind,
          entrySurface,
          destination: 'library',
          referenceCount: references.length,
          isEdit,
          hasIdempotencyKey: true,
        }, host);

        let reservation:
          | { kind: 'replayed'; jobId: string; telemetry?: ScriptTelemetryAttribution; result: ScriptExecutionResult & { replayed: true } }
          | { kind: 'wait'; jobId: string; inFlight: InFlightScriptRun }
          | {
              kind: 'run';
              jobId: string;
              targetAssetId: string;
              inFlightEntry: InFlightScriptRun;
              gate: Promise<ScriptExecutionResult>;
              resolveInFlight: (value: ScriptExecutionResult) => void;
              rejectInFlight: (reason?: unknown) => void;
            };
        const normalizedModel = typeof args.model === 'string' && args.model.trim() ? args.model.trim() : undefined;
        const inputHash = assetHash({
          capabilityId: cap.id,
          ...(normalizedModel ? { model: normalizedModel } : {}),
          prompt: rawPrompt,
          options,
          parameters: scriptParameters,
          assetId: args.assetId ?? null,
          parentVersionId: args.parentVersionId ?? null,
          references,
        });
        const receiptPath = path.join(library.root, 'requests', `${assetHash(`script:${args.requestId}`)}.json`);
        const workspaceLock = store.workspaceStore ?? store;

        try {
          await library.validateGeneration({
            assetId: args.assetId,
            title: args.name,
            parentVersionId: args.parentVersionId,
            capabilityId: cap.id,
            capabilityOptions: Object.keys(options).length ? options : undefined,
            references,
            conversationId: args.conversationId,
          });
          const workspacePaidPolicy = await readWorkspacePaidGenerationPolicy((store.workspaceStore ?? store).directory);
          reservation = await workspaceLock.lock(async () => {
            const existingReceipt = await readScriptReceipt(receiptPath);
            if (existingReceipt) {
              if (existingReceipt.inputHash !== inputHash) {
                throw new Error('REQUEST_ID_CONFLICT: requestId was already used with different capability inputs');
              }
              const saved = await library.get(existingReceipt.assetId).catch(() => undefined);
              const priorVersion = saved?.versions.find(v => v.requestId === args.requestId);
              if (saved && priorVersion) {
                const replayJobId = existingReceipt.jobId ?? saved.id;
                return {
                  kind: 'replayed' as const,
                  jobId: replayJobId,
                  telemetry: sanitizeScriptTelemetryAttribution(existingReceipt.telemetry),
                  result: {
                    capabilityId: cap.id,
                    executorKind: 'script' as const,
                    costTier: cap.costTier,
                    asset: saved,
                    version: priorVersion,
                    mediaUrl: assetMediaUrl(saved.id, priorVersion.id),
                    ...(priorVersion.result ? { result: priorVersion.result } : {}),
                    replayed: true as const,
                  },
                };
              }
              if (existingReceipt.status === 'pending') {
                const inFlight = inFlightScriptRuns.get(receiptPath);
                if (inFlight) {
                  return { kind: 'wait' as const, jobId: existingReceipt.jobId ?? inFlight.jobId, inFlight };
                }
                if (existingReceipt.workerPid && existingReceipt.workerPid !== process.pid && isPidAlive(existingReceipt.workerPid)) {
                  throw new Error('REQUEST_IN_PROGRESS: requestId is already being executed by another active process');
                }
              }
            }
            if (workspacePaidPolicy === 'forbid') {
              throw paidGenerationForbiddenError();
            }
            const targetAssetId = existingReceipt?.assetId ?? args.assetId ?? crypto.randomUUID();
            // Always mint a fresh jobId for a new run (even when recovering an abandoned pending receipt after a crash).
            const runJobId = scriptJobId;
            await atomicAssetJson(receiptPath, {
              inputHash,
              assetId: targetAssetId,
              jobId: runJobId,
              workerPid: process.pid,
              status: 'pending',
            } satisfies ScriptReceipt);
            let resolveInFlight!: (value: ScriptExecutionResult) => void;
            let rejectInFlight!: (reason?: unknown) => void;
            const gate = new Promise<ScriptExecutionResult>((resolve, reject) => {
              resolveInFlight = resolve;
              rejectInFlight = reject;
            });
            gate.catch(() => {});
            const inFlightEntry: InFlightScriptRun = { jobId: runJobId, promise: gate, submitted: false };
            inFlightScriptRuns.set(receiptPath, inFlightEntry);
            return {
              kind: 'run' as const,
              jobId: runJobId,
              targetAssetId,
              inFlightEntry,
              gate,
              resolveInFlight,
              rejectInFlight,
            };
          });
        } catch (error) {
          if (pending3dCommit) await pending3dCommit;
          if (!spendSlotCommitted && reserved3dSlot?.owned) {
            await rollback3dSpendSlotAsync(workspaceDir, reserved3dSlot.scopeId, reserved3dSlot.requestId).catch(err => {
  console.warn('[budget3d] capability rollback failed:', err instanceof Error ? err.message : String(err));
  return false;
});
          }
          const { reason, category } = classifyRejectionError(error);
          recordMediaGenerationRejected(effectiveTracking, {
            ...buildCommonInput(),
            requestId: telemetryRequestId,
            hasIdempotencyKey: true,
            reason,
            category,
          }, host);
          throw error;
        }

        if (reservation.kind === 'replayed') {
          if (reserved3dSlot?.owned) {
            await rollback3dSpendSlotAsync(workspaceDir, reserved3dSlot.scopeId, reserved3dSlot.requestId).catch(err => {
  console.warn('[budget3d] capability rollback failed:', err instanceof Error ? err.message : String(err));
  return false;
});
          }
          if (reservation.telemetry) sanitizedReplayAttribution = reservation.telemetry;
          recordMediaGenerationReplayed(effectiveTracking, {
            ...buildCommonInput(),
            requestId: telemetryRequestId,
            jobId: reservation.jobId,
            existingJobState: 'completed',
          }, host);
          return reservation.result;
        }
        if (reservation.kind === 'wait') {
          try {
            const completed = await reservation.inFlight.promise;
            if (completed._telemetry) sanitizedReplayAttribution = completed._telemetry;
            recordMediaGenerationReplayed(effectiveTracking, {
              ...buildCommonInput(),
              requestId: telemetryRequestId,
              jobId: reservation.jobId,
              existingJobState: 'completed',
            }, host);
            const { _telemetry: _, ...publicCompleted } = completed;
            return { ...publicCompleted, replayed: true };
          } catch (error) {
            const classified = classifyRejectionError(error);
            // Once the primary in-flight script has entered execution (`submitted=true`), it owns the
            // authoritative media_generation_result failure; classify the duplicate waiter as REQUEST_IN_PROGRESS
            // rather than re-interpreting the primary's runtime error (e.g. HTTP 415/500) as a waiter preflight error.
            const { reason, category } = reservation.inFlight.submitted || classified.reason === 'PREFLIGHT_FAILED'
              ? { reason: 'REQUEST_IN_PROGRESS' as const, category: 'client_validation' as const }
              : classified;
            recordMediaGenerationRejected(effectiveTracking, {
              ...buildCommonInput(),
              requestId: telemetryRequestId,
              hasIdempotencyKey: true,
              reason,
              category,
            }, host);
            throw error;
          }
        }

        activeInFlight = reservation.inFlightEntry;
        scriptJobId = reservation.jobId;
        try {
          // Pure GLB 3D asset scripts (`opendesign-3d`) inspect/store GLB in pure JS and do not require FFmpeg/FFprobe.
          const scriptNeedsMediaRuntime = cap.executor.scriptId !== 'opendesign-3d' && cap.id !== '3d-asset';
          if (scriptNeedsMediaRuntime) {
            await requireLibraryMediaRuntime({
              waitForPreparationMs: gateway.options.mediaRuntimeWaitMs ?? DEFAULT_MEDIA_RUNTIME_WAIT_MS,
              retryScope: 'new_request',
            });
          }
          const resolvedRefs = await Promise.all(
            references.map(async ref => {
              const item = await library.resolve(ref);
              return { assetId: ref.assetId, versionId: ref.versionId, filename: item.filename };
            }),
          );
          executionStartedAt = Date.now();
          const output = await handler({
            store,
            capability: cap,
            requestId: args.requestId,
            ...(normalizedModel ? { model: normalizedModel } : {}),
            prompt: rawPrompt,
            options,
            parameters: scriptParameters,
            references: resolvedRefs,
            reportStage,
          });
          stages.markStage('saving');
          if (typeof args.conversationId === 'string' && args.conversationId.trim()) {
            emitCapabilityProgress({
              conversationId: args.conversationId.trim(),
              requestId: String(args.requestId ?? ''),
              capabilityId: cap.id,
              modality: scriptModality,
              stage: 'saving',
              pipelineStep: stages.pipelineStep ?? scriptMeta.pipelineStep,
            });
          }
          let prepared: Awaited<ReturnType<AssetLibrary['prepare']>> | undefined;
          let finalResult: (ScriptExecutionResult & { replayed?: boolean }) | undefined;
          try {
            prepared = await library.prepare(output.sourcePath);
            const committedTelemetry = currentSanitizedAttribution();
            const committed = await workspaceLock.lock(async () => {
              const latestReceipt = await readScriptReceipt(receiptPath);
              if (latestReceipt && latestReceipt.inputHash !== inputHash) {
                throw new Error('REQUEST_ID_CONFLICT: requestId was already used with different capability inputs');
              }
              if (latestReceipt) {
                const saved = await library.get(latestReceipt.assetId).catch(() => undefined);
                const priorVersion = saved?.versions.find(v => v.requestId === args.requestId);
                if (saved && priorVersion) {
                  return {
                    asset: saved,
                    version: priorVersion,
                    replayed: true,
                    jobId: latestReceipt.jobId ?? saved.id,
                    telemetry: sanitizeScriptTelemetryAttribution(latestReceipt.telemetry),
                  };
                }
              }
              const asset = await library.addLocked(prepared!, {
                assetId: args.assetId,
                createId: latestReceipt?.assetId ?? reservation.targetAssetId,
                name: args.name || output.name || cap.title,
                expectedModality: cap.modality === '3d' ? undefined : cap.modality,
                version: {
                  source: 'generated',
                  prompt: rawPrompt || cap.title,
                  model: `script:${cap.executor.kind === 'script' ? cap.executor.scriptId : cap.id}`,
                  parameters: scriptParameters,
                  capabilityId: cap.id,
                  ...(Object.keys(options).length ? { capabilityOptions: options } : {}),
                  references,
                  parentVersionId: args.parentVersionId,
                  requestId: args.requestId,
                  requestHash: inputHash,
                  conversationId: args.conversationId,
                  ...(output.result ? { result: output.result } : {}),
                },
              });
              const version = asset.versions.find(v => v.requestId === args.requestId) ?? asset.versions[asset.versions.length - 1];
              await atomicAssetJson(receiptPath, {
                inputHash,
                assetId: asset.id,
                jobId: scriptJobId,
                status: 'completed',
                versionId: version.id,
                ...(Object.keys(committedTelemetry).length ? { telemetry: committedTelemetry } : {}),
              } satisfies ScriptReceipt);
              return { asset, version, replayed: false, jobId: scriptJobId, telemetry: committedTelemetry };
            });
            try {
              await output.onCommitted?.();
            } catch {
              // Best-effort post-commit hook must not fail a committed asset.
            }
            const doneAt = Date.now();
            const finalTimings = stages.finish(doneAt);
            const outputBytes = typeof output.result?.bytes === 'number' && Number.isFinite(output.result.bytes)
              ? output.result.bytes
              : prepared?.bytes;
            if (committed.replayed && !submittedEmitted) {
              if (!spendSlotCommitted && reserved3dSlot?.owned) {
                await rollback3dSpendSlotAsync(workspaceDir, reserved3dSlot.scopeId, reserved3dSlot.requestId).catch(err => {
  console.warn('[budget3d] capability rollback failed:', err instanceof Error ? err.message : String(err));
  return false;
});
              }
              if (committed.telemetry) sanitizedReplayAttribution = committed.telemetry;
              terminalRecorded = true;
              recordMediaGenerationReplayed(effectiveTracking, {
                ...buildCommonInput(),
                requestId: telemetryRequestId,
                jobId: committed.jobId,
                existingJobState: 'completed',
              }, host);
            } else {
              commitReserved3dSlot();
              emitScriptSubmitted();
              terminalRecorded = true;
              recordMediaGenerationResult(effectiveTracking, {
                ...buildCommonInput(),
                jobId: scriptJobId,
                requestId: telemetryRequestId,
                attemptId,
                attemptNumber: 1,
                attemptKind: 'initial',
                jobState: 'completed',
                assetCount: 1,
                durationMs: doneAt - executionStartedAt,
                queueWaitMs: Math.max(0, executionStartedAt - requestCreatedAt),
                endToEndMs: doneAt - requestCreatedAt,
                ...finalTimings,
                hasRemoteId: stages.hasRemoteId || typeof output.result?.taskId === 'string',
                remoteTaskId: stages.remoteId ?? (typeof output.result?.taskId === 'string' ? output.result.taskId : undefined),
                providerOrigin: scriptMeta.providerOrigin,
                totalOutputBytes: outputBytes,
              }, host);
            }
            const publicResult: ScriptExecutionResult = {
              capabilityId: cap.id,
              executorKind: 'script',
              costTier: cap.costTier,
              asset: committed.asset,
              version: committed.version,
              mediaUrl: assetMediaUrl(committed.asset.id, committed.version.id),
              ...(committed.version.result ? { result: committed.version.result } : {}),
            };
            reservation.resolveInFlight({ ...publicResult, _telemetry: committed.telemetry });
            finalResult = committed.replayed ? { ...publicResult, replayed: true } : publicResult;
          } finally {
            if (prepared) await rm(prepared.file, { force: true }).catch(() => {});
            // Best-effort temp cleanup (including sync throws) must never convert a committed asset into a failed call or double-emit telemetry.
            try {
              await output.cleanup?.();
            } catch {
              // Ignore cleanup failures after commit or error handling.
            }
          }
          if (pending3dCommit) await pending3dCommit;
          return finalResult;
        } catch (error) {
          if (pending3dCommit) await pending3dCommit;
          if (!spendSlotCommitted && reserved3dSlot?.owned) {
            await rollback3dSpendSlotAsync(workspaceDir, reserved3dSlot.scopeId, reserved3dSlot.requestId).catch(err => {
  console.warn('[budget3d] capability rollback failed:', err instanceof Error ? err.message : String(err));
  return false;
});
          }
          if (!terminalRecorded) {
            terminalRecorded = true;
            if (!submittedEmitted && isScriptPreflightError(error)) {
              const { reason, category } = classifyRejectionError(error);
              recordMediaGenerationRejected(effectiveTracking, {
                ...buildCommonInput(),
                requestId: telemetryRequestId,
                hasIdempotencyKey: true,
                reason,
                category,
              }, host);
            } else {
              emitScriptSubmitted();
              const failedAt = Date.now();
              const finalTimings = stages.finish(failedAt);
              const failurePhase = stages.activeStage === 'remote_task' || stages.remoteTerminal
                ? 'remote_task'
                : stages.activeStage === 'precheck'
                  ? 'submitting'
                  : stages.activeStage;
              recordMediaGenerationResult(effectiveTracking, {
                ...buildCommonInput(),
                jobId: scriptJobId,
                requestId: telemetryRequestId,
                attemptId,
                attemptNumber: 1,
                attemptKind: 'initial',
                jobState: 'failed',
                assetCount: 0,
                durationMs: failedAt - executionStartedAt,
                queueWaitMs: Math.max(0, executionStartedAt - requestCreatedAt),
                endToEndMs: failedAt - requestCreatedAt,
                ...finalTimings,
                remoteTerminal: stages.remoteTerminal ? true : undefined,
                hasRemoteId: stages.hasRemoteId,
                remoteTaskId: stages.remoteId,
                providerOrigin: scriptMeta.providerOrigin,
                isResumable: false,
                savePending: false,
                failurePhase,
                cause: error,
              }, host);
            }
          }
          await workspaceLock.lock(async () => {
            const latestReceipt = await readScriptReceipt(receiptPath).catch(() => undefined);
            if (latestReceipt?.status === 'pending' && latestReceipt.inputHash === inputHash && latestReceipt.jobId === scriptJobId) {
              const saved = await library.get(latestReceipt.assetId).catch(() => undefined);
              if (!saved?.versions.some(v => v.requestId === args.requestId)) {
                await rm(receiptPath, { force: true }).catch(() => {});
              }
            }
          }).catch(() => {});
          reservation.rejectInFlight(error);
          throw error;
        } finally {
          if (inFlightScriptRuns.get(receiptPath)?.promise === reservation.gate) {
            inFlightScriptRuns.delete(receiptPath);
          }
        }
      }

      if (cap.executor.kind === 'service' && cap.executor.serviceId === 'asr-transcribe') {
        telemetryOwned = true;
        let sourcePath = args.sourcePath;
        if (!sourcePath && references.length === 1) {
          sourcePath = (await library.resolve(references[0])).filename;
        }
        if (!sourcePath) {
          throw new ToolInputError('sourcePath or 1 audio/video asset reference is required for asr-transcribe', 'sourcePath', 'missing');
        }
        if (isDryRun) {
          if (args.language !== undefined && (typeof args.language !== 'string' || !/^(auto|[a-z]{2,3})$/.test(args.language))) {
            throw new Error('Choose an ISO language code or auto');
          }
          const asrCatalog = await transcriptsFor(store).models();
          const asrModel = asrCatalog.models.find(item => item.id === (args.model ?? asrCatalog.defaultModel));
          if (!asrModel) {
            throw new Error('CAPABILITY_UNAVAILABLE: Configure an enabled transcription model in Settings > Model providers');
          }
          const quote = await estimateCapabilityQuote({
            store,
            capability: cap,
            options,
            parameters: args.parameters ?? {},
            referenceCount: references.length,
          });
          return {
            dryRun: true,
            capabilityId: cap.id,
            executorKind: 'service' as const,
            selectedModel: asrModel.id,
            quote: { ...quote, selectedModel: quote.selectedModel ?? asrModel.id },
          };
        }
        const submitted = await transcriptOperation(store, {
          command: 'submit',
          projectId: args.projectId ?? 'project',
          sourcePath,
          requestId: args.requestId,
          model: args.model,
          language: args.language,
          parameters: args.parameters,
        });
        return {
          capabilityId: cap.id,
          executorKind: 'service' as const,
          costTier: cap.costTier,
          ...submitted,
        };
      }

      if (cap.modality === '3d') {
        throw new Error(`CAPABILITY_UNAVAILABLE: No 3D executor is configured for ${cap.id}`);
      }

      const gatewayConfig = await gateway.config();
      const configuredRoute = !args.model ? gatewayConfig.routes[cap.modality] : undefined;
      const targetsOpenDesign = typeof args.model === 'string'
        ? args.model.startsWith('opendesign:')
        : Boolean(configuredRoute?.startsWith('opendesign:'));
      if (targetsOpenDesign) {
        await gateway.ensureCloudCatalogFresh();
      } else {
        gateway.refreshCloudCatalogBackground();
      }
      const executorMode =
        cap.executor.kind === 'model' || cap.executor.kind === 'prompt-preset' || cap.executor.kind === 'dedicated-model'
          ? cap.executor.mode
          : undefined;
      const requestedMode = args.mode ?? executorMode;
      const buildNamedSubmitInput = (candidateModel: Model) => {
        const videoPresetParams: Record<string, unknown> =
          cap.id === 'camera-control' || cap.id === 'multi-shot'
            ? videoFeatureParameters(cap.id as VideoFeatureId, candidateModel)
            : {};
        if (cap.executor.kind === 'prompt-preset' && cap.executor.forceAudio && !videoAudioAlwaysOn(candidateModel)) {
          const audioField = (candidateModel.generationOptions ?? generationOptions(candidateModel))?.fields.find(
            field => field.key === 'generate_audio' || field.key === 'audio',
          );
          videoPresetParams[audioField?.key ?? 'generate_audio'] = true;
        }
        const mergedParameters = buildCapabilityParameters(cap, options, { ...videoPresetParams, ...(args.parameters ?? {}) });
        const effectivePrompt =
          cap.executor.kind === 'dedicated-model'
            ? rawPrompt.trim() || cap.title
            : buildCapabilityPrompt(cap.id, rawPrompt, options, catalog);
        return {
          mergedParameters,
          effectivePrompt,
          submitInput: {
            modality: cap.modality as Modality,
            prompt: effectivePrompt,
            model: candidateModel.id,
            mode: requestedMode ?? candidateModel.mode,
            idempotencyKey: args.requestId,
            parameters: mergedParameters,
            capabilityId: cap.id,
            ...(Object.keys(options).length ? { capabilityOptions: options } : {}),
            library: {
              assetId: args.assetId,
              title: args.name,
              parentVersionId: args.parentVersionId,
              capabilityId: cap.id,
              ...(Object.keys(options).length ? { capabilityOptions: options } : {}),
              references,
              conversationId: args.conversationId,
            },
          },
        };
      };
      const replayNamedJob = async (submitInput: ReturnType<typeof buildNamedSubmitInput>['submitInput']) => {
        telemetryOwned = true;
        const job = await gateway.submit(submitInput, host, { entrySurface });
        const replayQuote = await estimateCapabilityQuote({
          store,
          capability: cap,
          model: job.model,
          options,
          parameters: job.parameters,
          referenceCount: references.length,
        });
        return {
          capabilityId: cap.id,
          executorKind: cap.executor.kind,
          selectedModel: job.model.id,
          costTier: cap.costTier,
          quote: replayQuote,
          job,
          ...busyQueueGuidanceForJob(job, Date.now(), gateway.effectiveNextAttemptAt(job)),
          next: { tool: 'openmotion_job_manage', action: 'status', jobId: job.id },
        };
      };

      let [status, models] = await Promise.all([gateway.status(false, { host }), gateway.models()]);
      const autoCodexAllowed = canAutoRouteCodex(gatewayConfig, host);
      const selectNamedModel = () => {
        const compatible = selectCompatibleModels(cap, models, status.providers, references.length, {
          channel, allowCodex: Boolean(args.model) || autoCodexAllowed,
        });
        if (args.model) {
          return compatible.find(m => m.id === args.model)
            ?? (typeof args.model === 'string' && !args.model.includes(':')
              ? compatible.find(m => m.modelId === args.model)
              : undefined);
        }
        const routeId = status.routes[cap.modality];
        return selectAutoModelForRequest(cap, compatible, routeId, {
          explicitMode: typeof args.mode === 'string' ? args.mode : undefined,
          parameters: args.parameters,
          capabilityOptions: options,
          referenceCount: references.length, references,
          prompt: typeof args.prompt === 'string' ? args.prompt : '',
        });
      };
      let chosen = selectNamedModel();
      // Preserve exact idempotent replay before billing refresh or entitlement rejection (e.g. retrying a Plus job after downgrade).
      if (!isDryRun && !chosen && typeof args.requestId === 'string' && args.requestId) {
        const matchingJobs = (await gateway.listJobs()).filter(
          job => job.idempotencyKey === args.requestId
            && job.capabilityId === cap.id
            && Boolean(job.library)
            && job.library?.conversationId === args.conversationId,
        );
        for (const candidateJob of matchingJobs) {
          if (
            typeof args.model === 'string'
            && candidateJob.model.id !== args.model
            && (args.model.includes(':') || candidateJob.model.modelId !== args.model)
          ) {
            continue;
          }
          const candidateResolved: Model = requestedMode ? { ...candidateJob.model, mode: requestedMode } : candidateJob.model;
          const { submitInput } = buildNamedSubmitInput(candidateResolved);
          if (await gateway.findExactReplay(submitInput)) {
            return replayNamedJob(submitInput);
          }
        }
      }
      let refreshedFromSignedInAccount = false;
      if (!chosen && shouldRefreshAccountEntitlement(status.providers, args.model)) {
        refreshedFromSignedInAccount = true;
        const refreshed = await gateway.refreshAccountState(host);
        if (refreshed) {
          status = refreshed.status;
          models = refreshed.models;
          chosen = selectNamedModel();
        }
      }
      if (!chosen && args.model) {
        await throwNamedCapabilityModelError(
          cap,
          models,
          status.providers,
          args.model,
          references.length,
          refreshedFromSignedInAccount,
          { gateway, channel, host },
        );
      }
      if (!chosen) {
        const codexCircuit = gateway.codexCircuitStatus();
        const codexAgentAvailable = Boolean(status.agents.find(a => a.id === 'codex')?.available);
        const codexEnabled = gatewayConfig.providers.codex?.enabled !== false;
        if (cap.modality === 'image' && codexCircuit.open && codexEnabled && codexAgentAvailable && autoCodexAllowed) {
          throw await buildCodexCircuitOpenError(gateway, channel, host, codexCircuit);
        }
        if (cap.modality === 'image' && codexEnabled && codexAgentAvailable && !autoCodexAllowed) {
          throw capabilityUnavailableError(
            `CAPABILITY_UNAVAILABLE: No configured provider/model is ready for capability ${cap.id}. Sign in to OpenDesign Plus, configure an available provider, or explicitly specify model: "codex:image-generation".`,
            status.providers,
            { refreshedFromSignedInAccount },
          );
        }
        throw capabilityUnavailableError(
          `CAPABILITY_UNAVAILABLE: No configured provider/model is ready for capability ${cap.id}`,
          status.providers,
          { refreshedFromSignedInAccount },
        );
      }

      if (args.mode !== undefined) {
        if (!['text-to-image', 'text-to-video', 'image-to-video', 'text-to-audio', 'text-to-speech'].includes(args.mode)) {
          throw new ToolInputError('Unsupported generation mode', 'mode', 'invalid_enum');
        }
        if (
          args.mode !== `text-to-${cap.modality}`
          && !(cap.modality === 'video' && args.mode === 'image-to-video')
          && !(cap.modality === 'audio' && args.mode === 'text-to-speech')
        ) {
          throw new ToolInputError('Generation mode does not match modality', 'mode', 'invalid_enum');
        }
      }
      if (
        ['account', 'opendesign'].includes(chosen.provider)
        && requestedMode
        && requestedMode !== chosen.mode
        && !(cap.modality === 'video' && requestedMode === 'image-to-video' && chosen.mode === 'text-to-video')
      ) {
        throw new Error(`CAPABILITY_MODEL_INCOMPATIBLE: Generation mode ${requestedMode} does not match the selected ${chosen.provider === 'account' ? 'account' : 'Cloud'} model`);
      }
      const resolvedModel: Model = requestedMode ? { ...chosen, mode: requestedMode } : chosen;
      const { mergedParameters, effectivePrompt, submitInput } = buildNamedSubmitInput(resolvedModel);
      if (!isDryRun && await gateway.findExactReplay(submitInput)) {
        return replayNamedJob(submitInput);
      }
      const resolvedParameters = withOptionsInvalidCode(() => {
        const resolved = resolveGenerationParameters(resolvedModel, mergedParameters, references);
        validateGenerationOptions(resolvedModel, resolved, references.length > 0, resolvedModel.generationOptions);
        return resolved;
      });
      withOptionsInvalidCode(() => {
        assertOpenDesignMediaRequestParameters(resolvedModel, resolvedParameters, effectivePrompt);
      });
      if (resolvedModel.provider === 'opendesign' && references.length > 0 && resolvedParameters.images !== undefined) {
        throw new Error('Choose pinned references or parameters.images for Cloud input');
      }

      const quote = await estimateCapabilityQuote({
        store,
        capability: cap,
        model: resolvedModel,
        options,
        parameters: resolvedParameters,
        referenceCount: references.length,
      });
      if (isDryRun) {
        return {
          dryRun: true,
          capabilityId: cap.id,
          executorKind: cap.executor.kind,
          selectedModel: resolvedModel.id,
          mode: resolvedModel.mode,
          effectiveParameters: resolvedParameters,
          quote,
        };
      }

      telemetryOwned = true;
      const job = await gateway.submit(submitInput, host, { entrySurface });
      return {
        capabilityId: cap.id,
        executorKind: cap.executor.kind,
        selectedModel: job.model.id,
        costTier: cap.costTier,
        quote,
        job,
        ...busyQueueGuidanceForJob(job, Date.now(), gateway.effectiveNextAttemptAt(job)),
        next: { tool: 'openmotion_job_manage', action: 'status', jobId: job.id },
      };
    }

    // Raw model fallback when no dedicated capabilityId is specified
    if (!args.model) throw new ToolInputError('capabilityId or model is required', 'capabilityId', 'missing');
    if (args.modality !== 'image' && args.modality !== 'video' && args.modality !== 'audio') {
      throw new ToolInputError('modality must be image, video, or audio when calling by raw model', 'modality', args.modality ? 'invalid_enum' : 'missing');
    }
    const rawModality = args.modality as Modality;
    if (typeof args.prompt !== 'string' || !args.prompt.trim()) {
      throw new ToolInputError('prompt is required when calling by raw model', 'prompt', 'missing');
    }
    if (args.mode !== undefined) {
      if (!['text-to-image', 'text-to-video', 'image-to-video', 'text-to-audio', 'text-to-speech'].includes(args.mode)) {
        throw new ToolInputError('Unsupported generation mode', 'mode', 'invalid_enum');
      }
      if (
        args.mode !== `text-to-${rawModality}`
        && !(rawModality === 'video' && args.mode === 'image-to-video')
        && !(rawModality === 'audio' && args.mode === 'text-to-speech')
      ) {
        throw new ToolInputError('Generation mode does not match modality', 'mode', 'invalid_enum');
      }
    }
    if (isDryRun) {
      if (typeof args.model === 'string' && args.model.startsWith('opendesign:')) {
        await gateway.ensureCloudCatalogFresh();
      }
      let [status, models] = await Promise.all([gateway.status(false, { host }), gateway.models()]);
      if (!models.some(m => m.id === args.model && m.modality === rawModality) && models.some(m => m.id === args.model)) {
        throw new Error(`CAPABILITY_MODEL_INCOMPATIBLE: Model ${args.model} does not match modality ${rawModality}`);
      }
      let chosen: Model | undefined;
      try {
        chosen = await gateway.resolveSubmitModel(typeof args.model === 'string' ? args.model : undefined, rawModality, args.mode);
      } catch {
        chosen = undefined;
      }
      let refreshedFromSignedInAccount = false;
      if ((!chosen || !isModelRunnableOnProvider(chosen, status.providers)) && shouldRefreshAccountEntitlement(status.providers, args.model, false)) {
        refreshedFromSignedInAccount = true;
        const refreshed = await gateway.refreshAccountState(host);
        if (refreshed) {
          status = refreshed.status;
          models = refreshed.models;
          try {
            chosen = await gateway.resolveSubmitModel(typeof args.model === 'string' ? args.model : undefined, rawModality, args.mode);
          } catch {
            chosen = undefined;
          }
        }
      }
      if (!chosen || !isModelRunnableOnProvider(chosen, status.providers)) {
        const requestedProvider = typeof args.model === 'string' && args.model.includes(':')
          ? args.model.slice(0, args.model.indexOf(':'))
          : 'unknown';
        if ((chosen?.provider === 'codex' || requestedProvider === 'codex') && gateway.codexCircuitStatus().open) {
          throw await buildCodexCircuitOpenError(gateway, channel, host);
        }
        throw capabilityUnavailableError(
          `CAPABILITY_UNAVAILABLE: Selected model ${args.model} is unavailable; configure an available provider or choose a different model`,
          status.providers,
          { providerId: chosen?.provider ?? requestedProvider, refreshedFromSignedInAccount },
        );
      }
      if (
        ['account', 'opendesign'].includes(chosen.provider)
        && args.mode
        && args.mode !== chosen.mode
        && !(rawModality === 'video' && args.mode === 'image-to-video' && chosen.mode === 'text-to-video')
      ) {
        throw new Error(`CAPABILITY_MODEL_INCOMPATIBLE: Generation mode ${args.mode} does not match the selected ${chosen.provider === 'account' ? 'account' : 'Cloud'} model`);
      }
      if (channel === 'mcp') chosen = imageToolModel(chosen);
      const resolvedModel: Model = args.mode ? { ...chosen, mode: args.mode } : chosen;
      const rawRefs: AssetReference[] = Array.isArray(args.references) ? args.references : [];
      const rawParams = args.parameters && typeof args.parameters === 'object' && !Array.isArray(args.parameters)
        ? args.parameters as Record<string, unknown>
        : {};
      const resolvedParameters = withOptionsInvalidCode(() => {
        const resolved = resolveGenerationParameters(resolvedModel, rawParams, rawRefs);
        validateGenerationOptions(resolvedModel, resolved, rawRefs.length > 0, resolvedModel.generationOptions);
        assertOpenDesignMediaRequestParameters(resolvedModel, resolved, args.prompt);
        return resolved;
      });
      const referenceLimit = modelReferenceLimit(resolvedModel);
      if (rawRefs.length && resolvedModel.provider === 'opendesign' && resolvedModel.modality === 'image' && resolvedModel.supportsImageReference === undefined) {
        throw new Error('Image editing capability is unknown. Sync Cloud models before using references.');
      }
      if (rawRefs.length && !referenceLimit) {
        throw new Error(rawModality === 'video'
          ? 'This video model does not accept an input image. Choose a video model with maxInputImages, or remove the reference.'
          : 'This model does not support asset references. Choose an image model that supports editing, or remove the reference.');
      }
      if (rawRefs.length > referenceLimit) {
        throw new Error(`This model accepts at most ${referenceLimit} input image${referenceLimit === 1 ? '' : 's'}`);
      }
      if (resolvedModel.provider === 'opendesign' && rawRefs.length && resolvedParameters.images !== undefined) {
        throw new Error('Choose pinned references or parameters.images for Cloud input');
      }
      const quote = await estimateCapabilityQuote({
        store,
        modality: rawModality,
        model: resolvedModel,
        options: {},
        parameters: resolvedParameters,
        referenceCount: rawRefs.length,
      });
      return {
        dryRun: true,
        executorKind: 'model' as const,
        selectedModel: resolvedModel.id,
        modality: rawModality,
        mode: resolvedModel.mode,
        effectiveParameters: resolvedParameters,
        quote,
      };
    }
    telemetryOwned = true;
    const job = await gateway.submit({
      modality: rawModality,
      prompt: args.prompt,
      model: args.model,
      mode: args.mode,
      idempotencyKey: args.requestId,
      parameters: args.parameters,
      library: {
        assetId: args.assetId,
        title: args.name,
        parentVersionId: args.parentVersionId,
        references: args.references,
        conversationId: args.conversationId,
      },
    }, host, { entrySurface });
    return {
      executorKind: 'model' as const,
      selectedModel: job.model.id,
      job,
      ...busyQueueGuidanceForJob(job, Date.now(), gateway.effectiveNextAttemptAt(job)),
      next: { tool: 'openmotion_job_manage', action: 'status', jobId: job.id },
    };
  } catch (error) {
    if (pending3dCommit) await pending3dCommit;
    if (!spendSlotCommitted && reserved3dSlot?.owned) {
      await rollback3dSpendSlotAsync(workspaceDir, reserved3dSlot.scopeId, reserved3dSlot.requestId).catch(err => {
  console.warn('[budget3d] capability rollback failed:', err instanceof Error ? err.message : String(err));
  return false;
});
    }
    if (!isDryRun && !telemetryOwned) {
      const cap = resolvedCap ?? (typeof args.capabilityId === 'string' ? findCapability(args.capabilityId) : undefined);
      if (cap?.executor.kind !== 'service') {
        const resolvedModality = isMediaTelemetryModality(cap?.modality)
          ? cap.modality
          : isMediaTelemetryModality(args.modality) ? args.modality : undefined;
        if (resolvedModality) {
          const { reason, category } = classifyRejectionError(error);
          const { referenceCount, isEdit } = extractRequestReferenceMeta(args);
          recordPreGatewayRejection(effectiveTracking, {
            modality: resolvedModality,
            executorKind: cap?.executor.kind === 'script' ? 'script' : 'gateway',
            capabilityId: typeof args.capabilityId === 'string' ? args.capabilityId : undefined,
            spatialKind: spatialKindForCapability(cap?.id),
            entrySurface,
            destination: 'library',
            referenceCount,
            isEdit,
            hasIdempotencyKey: typeof args.requestId === 'string' && args.requestId.length > 0,
            parameters: args.parameters && typeof args.parameters === 'object' && !Array.isArray(args.parameters) ? args.parameters : undefined,
            reason,
            category,
          }, host);
        }
      }
    }
    if (error instanceof Error && error.message.startsWith('CODEX_IMAGE_CIRCUIT_OPEN:') && !('codexRecovery' in error)) {
      const gateway = gatewayFor(store, effectiveTracking);
      const handoff: Awaited<ReturnType<typeof codexCircuitRejectionFields>> = await codexCircuitRejectionFields(gateway, { channel, host }).catch(() => ({}));
      Object.assign(error, {
        code: 'CODEX_IMAGE_CIRCUIT_OPEN',
        applied: false,
        ...(handoff.codexRecovery ? { codexRecovery: handoff.codexRecovery } : {}),
        ...(handoff.settingsHandoff ? { settingsHandoff: handoff.settingsHandoff } : {}),
      });
    }
    throw error;
  }
}

export async function jobManage(
  store: WorkspaceStore,
  args: any,
  tracking?: OmTracking,
  channel: 'gui' | 'mcp' = 'mcp',
  host?: HostContext,
  mcpChannel: McpChannel = 'mcp_stdio',
  emitUpgradeLinkResult = true,
  signal?: AbortSignal,
) {
  const gateway = gatewayFor(store, tracking);
  if (args.action === 'list') {
    const cap = typeof args.limit === 'number' ? Math.max(1, Math.min(100, args.limit)) : 100;
    const jobs = (await gateway.listJobs(args.projectId))
      .filter(job => !args.conversationId || job.library?.conversationId === args.conversationId)
      .slice(0, cap);
    return { jobs };
  }
  if (args.action === 'wait_all') {
    return waitForGenerationJobs(store, gateway, args, {
      requireLibrary: false,
      channel,
      mcpChannel,
      tracking,
      host,
      emitUpgradeLinkResult,
      signal,
    });
  }
  if (args.action === 'status' || args.action === 'cancel' || args.action === 'retry_save' || args.action === 'resume') {
    const job = await gateway.getJob(args.jobId);
    if (args.projectId && job.projectId !== args.projectId) {
      throw new Error('GENERATION_NOT_FOUND: job does not belong to this project');
    }
    if ((args.action === 'retry_save' || args.action === 'resume') && !args.requestId) {
      const err = new ToolInputError('requestId is required', 'requestId', 'missing');
      gateway.recordRetryRejection(job, args.action, err);
      throw err;
    }
    if (args.action === 'resume') return { job: await gateway.resume(job.id, args.requestId) };
    if (args.action === 'retry_save') return { job: await gateway.retrySave(job.id) };
    if (args.action === 'cancel') return { job: await gateway.cancel(job.id, { source: 'mcp' }) };
    const studioCtx = resolveMediaStudioContext(store, args, { ...(job.projectId ? { projectId: job.projectId } : {}), defaultStudioId: job.projectId ? 'motion' : 'assets' });
    const handoffOptions = { channel, mcpChannel, studioId: studioCtx.studioId, ...pickMediaAttributionFields(studioCtx), directory: (store.workspaceStore ?? store).directory, tracking, host, emitUpgradeLinkResult };
    const busyFields = busyQueueGuidanceForJob(job, Date.now(), gateway.effectiveNextAttemptAt(job));
    const topupFields = await balanceLowTopupForJob(gateway, job, handoffOptions);
    if (Object.keys(topupFields).length > 0) return { job, ...busyFields, ...topupFields };
    const codexRecoveryFields = await codexRecoveryHandoffForJob(gateway, job, handoffOptions);
    return { job, ...busyFields, ...codexRecoveryFields };
  }
  throw new ToolInputError('unsupported job manage action', 'action', 'invalid_enum');
}

export async function assetManage(
  store: WorkspaceStore,
  args: any,
  importProject?: (input: any, options?: { receiptName: string; reusePinnedContent: boolean }) => Promise<any>,
  origin?: string,
  tracking?: OmTracking,
) {
  if (args.action === 'brand_kit') {
    return brandKitOperation(brandKitsFor((store.workspaceStore ?? store).directory), args.brandKit, origin ?? '');
  }
  if (args.action === 'search_models') {
    const { searchModels } = await import('./model-catalog.ts');
    return searchModels(args.query, args.dimension, args.cursor);
  }
  if (args.action === 'acquire_model' && isGameRuntimeKitCatalogId(args.id)) {
    const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : undefined;
    if (!projectId) {
      throw new ToolInputError(
        'projectId is required when installing a built-in game-kit:* runtime kit.',
        'projectId',
        'missing',
      );
    }
    const { gameProjectsFor } = await import('../game-projects.ts');
    return gameProjectsFor((store.workspaceStore ?? store).directory).installRuntimeKits(projectId, [args.id]);
  }
  if (['present_asset', 'browse_models', 'acquire_model'].includes(args.action)) {
    const { superAgentConversations } = await import('./super-agent.ts');
    const conversations = superAgentConversations(store, tracking);
    if (args.action === 'browse_models') return conversations.openModelCatalog(args.conversationId, args.query, args.dimension);
    if (args.action === 'acquire_model') return conversations.acquireModel(args.conversationId, args.id);
    return conversations.presentAsset(args.conversationId, args);
  }
  if (['list', 'get', 'read', 'import', 'update', 'import_to_project'].includes(args.action)) {
    return assetOperation(store, args, importProject, tracking);
  }
  throw new ToolInputError('unsupported asset manage action', 'action', 'invalid_enum');
}
