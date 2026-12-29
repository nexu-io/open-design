import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, lstat, mkdir, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { OmTracking } from '../shared/tracking.ts';
import { WorkspaceStore } from '../workspace.ts';
import { accountResumableMedia, isModelRunnableOnProvider, legacyRemoteTerminal, modelReferenceLimit, resumableJob, mediaProviders, modalities, type Agent, type GenerateInput, type GenerationJob, type GatewayStatus, type Model, type Modality, type ProviderId, type ProviderState } from '../shared/gateway.ts';
import { builtinModels, discoverModels, modelKey, providerIds, providerLabels, validModelId } from './catalog.ts';
import { detectAgents, generateCodexImage } from './agents.ts';
import { boundedUpstreamCode, downloadMedia, mediaType, publicProviderFetch, ProviderError, retryRead, withErrorMeta, type Fetcher } from './network.ts';
import { providerAdapters, waveSpeedModels } from './providers.ts';
import { cloudModels, productionApi } from './opendesign.ts';
import { defaultGatewayProviderRank, sortModelsWithinProviders } from '../shared/opendesign-models.ts';
import { ProviderConnections, canAutoRouteCodex, type GatewayConfig } from './connections.ts';
import { isGatewayProvider, isMediaProvider, registeredProvider } from '../shared/provider-registry.ts';
import { compatibleProvider } from './compatible.ts';
import { OpenDesignAccount } from './account.ts';
import {
  BALANCE_GATE_ERROR_CODES,
  CONCURRENCY_GATE_ERROR_CODES,
  PLAN_GATE_ERROR_CODES,
  resolvePlanConcurrencySlotCap,
} from '../shared/monetization-gate.ts';
import { renameWithWinRetry, retryBusyFs } from '../shared/fs-retry.ts';
import { accountMediaState } from './account-media.ts';
import { AssetLibrary } from './asset-library.ts';
import { paidGenerationForbiddenError, readWorkspacePaidGenerationPolicy } from './settings-storage.ts';
import {
  checkPreQueueMediaRuntime,
  DEFAULT_MEDIA_RUNTIME_WAIT_MS,
  modalityRequiresMediaRuntime,
  requireLibraryMediaRuntime,
} from './asset-probe.ts';
import { assertOpenDesignMediaRequestParameters, generationOptions, imageToolModel, resolveGenerationParameters, validateGenerationOptions } from '../shared/generation-options.ts';
import { loadRegistry, toOpenMotionGenerationOptions } from '../packages/multimodal-models/src/query.ts';
import { audioAssetTitle, classifyAudioKind } from '../shared/audio-kind.ts';
import {
  LOCAL_ADAPTER_MAX_REFERENCE_BYTES,
  MAX_ASSET_BYTES,
  OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES,
} from '../shared/asset-limits.ts';
import { OPEN_DESIGN_SOURCE_LIMIT_MESSAGE } from './reference-upload.ts';
import { ensureTransparentBackgroundFallback } from './transparent-background-fallback.ts';
import { rankSearchResults } from '../shared/fuzzy-search.ts';
import { type HostContext } from '../tracking/host.ts';
import {
  extractErrorSource,
  extractHttpStatus,
  extractUpstreamErrorCode,
  mediaGenerationError,
  mediaGenerationModes,
  normalizeAccountPlan,
  normalizeCancelPhase,
  safeCapabilityId,
  type MediaGenerationAccountPlan,
  type MediaGenerationCancelPhase,
  type MediaGenerationCancelSource,
  type MediaGenerationDestination,
  type MediaGenerationEntrySurface,
  type MediaGenerationErrorCode,
  type MediaGenerationFailurePhase,
  type MediaGenerationMode,
  type MediaGenerationRejectionCategory,
  type MediaGenerationRejectionReason,
  type MediaGenerationUpstreamErrorCode,
} from '../tracking/tool-fields.ts';
import {
  clampMs,
  classifyRejectionError,
  extractRequestReferenceMeta,
  createStageTimingTracker,
  generationTrackingFields,
  jobTrackingHost,
  normalizeTrackingHost,
  providerTrackingMeta,
  recordMediaGenerationRejected,
  recordMediaGenerationReplayed,
  recordMediaGenerationRequested,
  recordMediaGenerationResult,
  recordMediaGenerationRetryRejected,
  recordMediaGenerationRetryStarted,
  recordMediaGenerationSubmitted,
  resolveResultErrorFields,
  type LiveTimings,
} from './media-telemetry.ts';

type SubmitTrackingOptions = { entrySurface?: MediaGenerationEntrySurface };
type CancelTrackingOptions = { source?: MediaGenerationCancelSource };
type ResultTelemetry = LiveTimings & {
  cause?: unknown;
  structuredErrorCode?: string;
  failurePhase?: MediaGenerationFailurePhase;
  phaseBeforeCancel?: MediaGenerationCancelPhase;
  lastActivePhase?: MediaGenerationCancelPhase;
  cancelSource?: MediaGenerationCancelSource;
  cancelWaitMs?: number;
  totalOutputBytes?: number;
  previousErrorCode?: MediaGenerationErrorCode;
  previousFailurePhase?: MediaGenerationFailurePhase;
};

/** Queued input-image snapshot; the first keeps its historical name for older jobs. */
const referenceFile = (index: number, mimeType: string) => (index ? `reference-${index}.` : 'reference.') + (mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1]);

/** Modality-specific generation timeouts with generous headroom so slow downloads never abort paid outputs. */
export const DEFAULT_MODALITY_TIMEOUT_MS: Readonly<Record<string, number>> = {
  image: 15 * 60_000,
  audio: 15 * 60_000,
  '3d': 15 * 60_000,
  mesh: 15 * 60_000,
  model3d: 15 * 60_000,
  world: 15 * 60_000,
  video: 30 * 60_000,
};

export function resolveModalityTimeoutMs(
  modalityKind: string,
  overrides?: { modalityTimeoutsMs?: Partial<Record<string, number>>; jobTimeoutMs?: number },
  env: NodeJS.ProcessEnv = process.env,
): number {
  const key = String(modalityKind || '').trim().toLowerCase();
  const explicitOverride = overrides?.modalityTimeoutsMs?.[key];
  if (typeof explicitOverride === 'number' && Number.isFinite(explicitOverride) && explicitOverride > 0) {
    return Math.floor(explicitOverride);
  }
  if (typeof overrides?.jobTimeoutMs === 'number' && Number.isFinite(overrides.jobTimeoutMs) && overrides.jobTimeoutMs > 0) {
    return Math.floor(overrides.jobTimeoutMs);
  }
  const envKey = key === '3d' || key === 'mesh' || key === 'model3d' || key === 'world'
    ? 'OPENMOTION_GENERATION_TIMEOUT_3D_MS'
    : `OPENMOTION_GENERATION_TIMEOUT_${key.toUpperCase()}_MS`;
  const envSpecific = Number(env[envKey]);
  if (Number.isFinite(envSpecific) && envSpecific > 0) return Math.floor(envSpecific);
  const envGlobal = Number(env.OPENMOTION_GENERATION_TIMEOUT_MS);
  if (Number.isFinite(envGlobal) && envGlobal > 0) return Math.floor(envGlobal);
  return DEFAULT_MODALITY_TIMEOUT_MS[key] ?? DEFAULT_MODALITY_TIMEOUT_MS.image;
}

type Options = {
  tracking?: OmTracking; fetcher?: Fetcher; detect?: () => Promise<Agent[]>;
  codex?: typeof generateCodexImage; download?: typeof downloadMedia;
  pollMs?: number; maxConcurrentJobs?: number; maxQueueDepth?: number;
  rateLimitBackoffMs?: number; maxBusyRequeues?: number;
  maxBusyRequeueWindowMs?: number; jitterRandom?: () => number;
  now?: () => number;
  agentProbeGraceMs?: number; agentNegativeCacheTtlMs?: number;
  cloudCatalogTtlMs?: number; mediaRuntimeWaitMs?: number;
  codexCircuitCooldownMs?: number;
  modalityTimeoutsMs?: Partial<Record<string, number>>;
  jobTimeoutMs?: number;
};
// Verified against AMR prod `public.membership_entitlements.concurrency_limit`:
// free = 3, go = 10, plus = 20, pro = 30, max = 30.
// Paid OpenDesign tiers stay capped at 4 (2x faster than the legacy cap of 2);
// free or unconfirmed account tiers stay capped at 3 across all concurrent account jobs
// so local batches queue cleanly instead of colliding with the 3-slot free-tier limit.
// Other providers (local Codex CLI and BYOK APIs without verified higher concurrency limits) remain capped at 2.
const DEFAULT_MAX_CONCURRENT_JOBS = 4;
const DEFAULT_MAX_CONCURRENT_FREE_ACCOUNT_JOBS = 3;
const DEFAULT_MAX_CONCURRENT_OTHER_JOBS = 2;
const KNOWN_PAID_ACCOUNT_PLANS = new Set([
  'go',
  'plus',
  'pro',
  'max',
  'ultra',
  'team',
  'enterprise',
  'team_go',
  'team_plus',
  'team_pro',
  'team_max',
  'team_ultra',
  'team_enterprise',
]);
// Game asset batches routinely enqueue dozens of images and audio cues at once while active workers stay bounded by concurrency slots.
export const DEFAULT_MAX_QUEUE_DEPTH = 100;
const MAX_CONFIGURED_QUEUE_DEPTH = 500;
const DEFAULT_RATE_LIMIT_BACKOFF_MS = 3_000;
const MAX_RATE_LIMIT_BACKOFF_MS = 30_000;
const MAX_RETRY_AFTER_COOLDOWN_MS = 60_000;
const BUSY_BACKOFF_JITTER_RATIO = 0.25;
// Preserve full 0..+25% positive jitter headroom even when an explicit Retry-After reaches the 60s policy cap.
const MAX_JITTERED_COOLDOWN_MS = Math.round(MAX_RETRY_AFTER_COOLDOWN_MS * (1 + BUSY_BACKOFF_JITTER_RATIO));
const DEFAULT_MAX_BUSY_REQUEUES = 8;
const MAX_CONFIGURED_BUSY_REQUEUES = 12;
const DEFAULT_MAX_BUSY_REQUEUE_WINDOW_MS = 180_000;
const MAX_CONFIGURED_BUSY_REQUEUE_WINDOW_MS = 600_000;
const LANE_THROTTLE_IDLE_TTL_MS = 60_000;
const AGENT_CACHE_AVAILABLE_TTL_MS = 30_000;
const DEFAULT_AGENT_NEGATIVE_CACHE_TTL_MS = 3_000;
const CODEX_PRECHECK_NEGATIVE_COOLDOWN_MS = 2_000;
const DEFAULT_AGENT_PROBE_GRACE_MS = 120_000;
const DEFAULT_CLOUD_CATALOG_TTL_MS = 5 * 60_000;
/** Bump whenever parsed Cloud media model fields change so upgraded installs refresh stale caches once automatically. */
const CLOUD_CATALOG_SCHEMA_VERSION = 4;
const CLOUD_MISS_RECHECK_COOLDOWN_MS = 30_000;
const DEFAULT_CODEX_CIRCUIT_COOLDOWN_MS = 10 * 60_000;
const CODEX_CIRCUIT_IMMEDIATE_TRIP_CODES = new Set<string>([
  'codex_proxy_auth_required',
  'codex_auth_required',
  'codex_forbidden',
  'codex_tool_unsupported',
]);
const CODEX_CIRCUIT_CONSECUTIVE_TRIP_CODES = new Set<string>([
  'timeout',
  'codex_exit_nonzero',
  'codex_empty_output',
  'codex_network_error',
  'codex_sandbox_error',
]);
export type CodexCircuitState = {
  open: boolean;
  consecutiveFailures: number;
  lastFailureCode?: MediaGenerationUpstreamErrorCode;
  openedAt?: number;
  cooldownUntil?: number;
};
const BUSY_UPSTREAM_CODES = new Set([
  'server_busy',
  'upstream_capacity_unavailable',
  'upstream_rate_limited',
  'provider_concurrency_exceeded',
  'rate_limited',
  'rate_limit_exceeded',
  'too_many_requests',
  'tier_limit_exceeded',
  'video_concurrency_limit_exceeded',
  ...CONCURRENCY_GATE_ERROR_CODES,
]);
const isOpenDesignConcurrencyProvider = (provider: string) => provider === 'opendesign' || provider === 'account';
const jobLane = (job: Pick<GenerationJob, 'model' | 'modality'>) => `${job.model.provider}:${job.modality}`;
type LaneThrottleState = {
  consecutiveHits: number;
  cooldownUntil: number;
  maxConcurrent: number;
  triggeredAt: number;
  triggeredAfterSeq: number;
};
type SavedOutput = { path: string; mimeType: string; bytes: number; sha256: string };
const saveUnavailable = 'SAVE_NOT_AVAILABLE: retained outputs are missing, changed or unreadable; no model request was made';
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const uuid = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id);
function alive(pid?: number) { try { if (!pid) return false; process.kill(pid, 0); return true; } catch { return false; } }
async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return await retryBusyFs(
      async () => JSON.parse(await readFile(file, 'utf8')) as T,
      { retrySyntaxError: true },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return fallback;
    throw Object.assign(new Error('Model gateway data is unreadable', { cause: error }), {
      code: 'LOCAL_STORAGE_UNREADABLE',
      errorSource: 'local' as const,
    });
  }
}
async function atomic(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
    await renameWithWinRetry(temp, file);
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}
function providerId(value: unknown): asserts value is ProviderId {
  if (!providerIds.includes(value as ProviderId)) throw new Error('Unknown model provider');
}
function modality(value: unknown): asserts value is Modality {
  if (!modalities.includes(value as Modality)) throw new Error('modality must be image, video or audio');
}
function parameters(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value) || JSON.stringify(value).length > 64_000) throw new Error('parameters must be an object under 64 KB');
  if (Object.keys(value).some(key => /^(?:model|prompt|api[_-]?key|authorization|webhook_url|__proto__|constructor|prototype)$/i.test(key))) throw new Error('parameters contains a reserved field');
  return value as Record<string, unknown>;
}

function resolveRegistryGenerationOptions(model: Model) {
  const builtinOrMeasured = generationOptions(model);
  if (builtinOrMeasured) return builtinOrMeasured;
  if (model.provider === 'opendesign' || model.provider === 'account') return undefined;
  try {
    const registry = loadRegistry();
    const endpoint = registry.endpoints[model.id];
    if (!endpoint || endpoint.modality !== model.modality || endpoint.schemaQuality === 'catalog-metadata' || !endpoint.parameters.length) {
      return undefined;
    }
    return toOpenMotionGenerationOptions(endpoint);
  } catch {
    return undefined;
  }
}

export async function installProjectOutputFile(
  snapshot: string,
  target: string,
  expected: { bytes: number; sha256: string },
  linkFn: typeof link = link,
  fsOps: {
    lstat?: typeof lstat;
    open?: typeof open;
    noFollowFlag?: number;
  } = {},
) {
  const lstatFn = fsOps.lstat ?? lstat;
  const openFn = fsOps.open ?? open;
  const noFollowFlag = fsOps.noFollowFlag ?? (constants.O_NOFOLLOW ?? 0);
  const nonBlockFlag = constants.O_NONBLOCK ?? 0;

  const verifyExistingTarget = async () => {
    const before = await lstatFn(target, { bigint: true });
    if (before.isSymbolicLink() || !before.isFile()) {
      throw Object.assign(
        new Error('Project output is a symbolic link or non-regular file; refusing to accept it'),
        { code: 'ELOOP' },
      );
    }
    const existing = await openFn(target, constants.O_RDONLY | noFollowFlag | nonBlockFlag);
    try {
      const opened = await existing.stat({ bigint: true });
      const after = await lstatFn(target, { bigint: true });
      if (after.isSymbolicLink() || !after.isFile()) {
        throw Object.assign(
          new Error('Project output is a symbolic link or non-regular file; refusing to accept it'),
          { code: 'ELOOP' },
        );
      }
      if (
        !opened.isFile()
        || before.dev !== opened.dev
        || before.ino !== opened.ino
        || after.dev !== opened.dev
        || after.ino !== opened.ino
      ) {
        throw new Error('Project output changed during verification; refusing to accept it');
      }
      if (opened.size !== BigInt(expected.bytes) || hash(await existing.readFile()) !== expected.sha256) {
        throw new Error('Project output changed; refusing to overwrite it');
      }
    } finally {
      await existing.close();
    }
  };
  const writeExclusiveNoLink = async () => {
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await openFn(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollowFlag, 0o666);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        await verifyExistingTarget();
        return;
      }
      throw error;
    }
    try {
      const payload = await readFile(snapshot);
      await handle.writeFile(payload);
    } catch (writeError) {
      await handle.close().catch(() => {});
      await rm(target, { force: true }).catch(() => {});
      throw writeError;
    }
    await handle.close();
  };
  const isNoHardlinkCode = (code?: string) => code === 'EPERM' || code === 'ENOSYS' || code === 'ENOTSUP';
  try {
    await linkFn(snapshot, target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') {
      await verifyExistingTarget();
    } else if (code === 'EXDEV') {
      // Stage onto the target filesystem first, then hardlink atomically so a crash/ENOSPC mid-copy
      // can never leave a truncated file at `target` that permanently breaks retry_save.
      const staged = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
      try {
        await copyFile(snapshot, staged);
        try {
          await linkFn(staged, target);
        } catch (stageError) {
          const stageCode = (stageError as NodeJS.ErrnoException).code;
          if (stageCode === 'EEXIST') {
            await verifyExistingTarget();
          } else if (isNoHardlinkCode(stageCode)) {
            await writeExclusiveNoLink();
          } else {
            throw stageError;
          }
        }
      } finally {
        await rm(staged, { force: true });
      }
    } else if (isNoHardlinkCode(code)) {
      await writeExclusiveNoLink();
    } else {
      throw error;
    }
  }
}

export class ModelGateway {
  store: WorkspaceStore;
  options: Options;
  root: string;
  connections: ProviderConnections;
  account: OpenDesignAccount;
  active = new Map<string, { controller: AbortController; done: Promise<void>; snapshotTimings?: () => LiveTimings; provider: ProviderId; lane: string; claimSeq: number }>();
  private cloudFailure?: { identity: string; time: number };
  private cloudReads = new Map<string, Promise<{ warning?: string; lockTimeoutError?: unknown }>>();
  private cloudCatalogVersion = 0;
  private catalogRevision = 0;
  get catalogVersion(): number { return this.catalogRevision; }
  private detecting?: Promise<Agent[]>;
  private agentCache?: { time: number; ttlMs: number; agents: Agent[] };
  private lastCodexPrecheckNegativeAt = 0;
  private lastAvailableAgents = new Map<string, { time: number; agent: Agent }>();
  private codexCircuit: {
    consecutiveFailures: number;
    lastFailureCode?: MediaGenerationUpstreamErrorCode;
    lastFailureAt?: number;
    openedAt?: number;
    cooldownUntil?: number;
  } = { consecutiveFailures: 0 };
  private codexCircuitGeneration = 0;
  private laneThrottle = new Map<string, LaneThrottleState>();
  private claimSeq = 0;
  private retryTickTimer?: ReturnType<typeof setTimeout>;
  private retryTickTargetAt?: number;
  private tickPromise?: Promise<void>;
  private ticking = false;
  private closed = false;
  private closing = new AbortController();
  private jobUpdateListeners = new Set<(job: GenerationJob) => void>();
  constructor(store: WorkspaceStore, options: Options = {}) {
    this.store = store; this.options = options; this.root = path.join(store.directory, 'model-gateway');
    this.connections = new ProviderConnections(store, options.fetcher ?? publicProviderFetch);
    this.account = new OpenDesignAccount(store.directory);
  }
  subscribeJobUpdates(listener: (job: GenerationJob) => void): () => void {
    this.jobUpdateListeners.add(listener);
    return () => {
      this.jobUpdateListeners.delete(listener);
    };
  }
  private notifyJobUpdate(job: GenerationJob) {
    if (!this.jobUpdateListeners.size) return;
    const snapshot = structuredClone(job);
    for (const listener of this.jobUpdateListeners) {
      try {
        listener(snapshot);
      } catch {
        // Job update listeners are best-effort observers and must never affect persistence.
      }
    }
  }
  private maxQueueDepth(): number {
    const configured = this.options.maxQueueDepth;
    if (typeof configured !== 'number' || !Number.isFinite(configured)) return DEFAULT_MAX_QUEUE_DEPTH;
    return Math.max(1, Math.min(MAX_CONFIGURED_QUEUE_DEPTH, Math.floor(configured)));
  }
  private rateLimitBackoffMs(): number {
    const configured = this.options.rateLimitBackoffMs;
    if (typeof configured !== 'number' || !Number.isFinite(configured)) return DEFAULT_RATE_LIMIT_BACKOFF_MS;
    return Math.max(10, Math.min(MAX_RATE_LIMIT_BACKOFF_MS, Math.floor(configured)));
  }
  private maxBusyRequeues(): number {
    const configured = this.options.maxBusyRequeues;
    if (typeof configured !== 'number' || !Number.isFinite(configured)) return DEFAULT_MAX_BUSY_REQUEUES;
    return Math.max(0, Math.min(MAX_CONFIGURED_BUSY_REQUEUES, Math.floor(configured)));
  }
  private maxBusyRequeueWindowMs(): number {
    const configured = this.options.maxBusyRequeueWindowMs;
    if (typeof configured !== 'number' || !Number.isFinite(configured)) return DEFAULT_MAX_BUSY_REQUEUE_WINDOW_MS;
    return Math.max(0, Math.min(MAX_CONFIGURED_BUSY_REQUEUE_WINDOW_MS, Math.floor(configured)));
  }
  private clockNow(): number {
    return (this.options.now ?? Date.now)();
  }
  private jitterUnit(): number {
    const raw = (this.options.jitterRandom ?? Math.random)();
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0.5;
    return Math.max(0, Math.min(1, raw));
  }
  /** Effective next wake timestamp for a queued_busy job, accounting for later lane-wide cooldown extensions. */
  effectiveNextAttemptAt(
    job: Pick<GenerationJob, 'state' | 'phase' | 'nextAttemptAt' | 'model' | 'modality'>,
    now = this.clockNow(),
  ): number | undefined {
    if (job.state !== 'queued' || job.phase !== 'queued_busy') return job.nextAttemptAt;
    const lane = jobLane(job);
    const throttle = this.getActiveLaneThrottle(lane, now);
    const laneCooldown = throttle && throttle.cooldownUntil > now ? throttle.cooldownUntil : undefined;
    if (typeof job.nextAttemptAt === 'number' && Number.isFinite(job.nextAttemptAt)) {
      return laneCooldown !== undefined ? Math.max(job.nextAttemptAt, laneCooldown) : job.nextAttemptAt;
    }
    return laneCooldown;
  }
  private accountConcurrencyCap(job?: Pick<GenerationJob, 'accountPlan'>): number {
    const maxTotal = Math.max(1, Math.min(20, this.options.maxConcurrentJobs ?? DEFAULT_MAX_CONCURRENT_JOBS));
    const dynamicLimit = this.account.concurrencyLimit();
    if (dynamicLimit !== undefined && Number.isFinite(dynamicLimit) && dynamicLimit >= 1) {
      return Math.min(maxTotal, Math.floor(dynamicLimit));
    }
    const livePlan = this.account.knownPlan();
    const jobPlan = typeof job?.accountPlan === 'string' ? job.accountPlan.trim().toLowerCase() : '';
    // Prefer the live billing plan over a persisted job snapshot so downgraded accounts cap at 3 immediately,
    // and only raise to maxTotal for explicitly known paid tiers (leaving 'free', 'unknown', and empty at 3).
    const effectivePlan = livePlan || jobPlan;
    const isConfirmedPaid = KNOWN_PAID_ACCOUNT_PLANS.has(effectivePlan);
    return isConfirmedPaid ? maxTotal : Math.min(maxTotal, DEFAULT_MAX_CONCURRENT_FREE_ACCOUNT_JOBS);
  }
  /**
   * Account/plan concurrency cap persisted on concurrency-queued jobs for UI display,
   * kept separate from the local worker scheduler cap (`defaultLaneConcurrency`).
   */
  private reportedAccountConcurrencyLimit(job?: Pick<GenerationJob, 'accountPlan'>): number | undefined {
    const dynamicLimit = this.account.concurrencyLimit();
    if (dynamicLimit !== undefined && Number.isFinite(dynamicLimit) && dynamicLimit >= 1) {
      return Math.floor(dynamicLimit);
    }
    const livePlan = this.account.knownPlan();
    const jobPlan = typeof job?.accountPlan === 'string' ? job.accountPlan.trim().toLowerCase() : '';
    const effectivePlan = livePlan || jobPlan;
    if (!effectivePlan || effectivePlan === 'unknown') return undefined;
    if (effectivePlan === 'free' || effectivePlan === 'team_basic' || KNOWN_PAID_ACCOUNT_PLANS.has(effectivePlan)) {
      return resolvePlanConcurrencySlotCap(effectivePlan);
    }
    return undefined;
  }
  private defaultLaneConcurrency(provider: ProviderId, job?: Pick<GenerationJob, 'accountPlan'>): number {
    const maxTotal = Math.max(1, Math.min(20, this.options.maxConcurrentJobs ?? DEFAULT_MAX_CONCURRENT_JOBS));
    if (provider === 'account') return this.accountConcurrencyCap(job);
    return isOpenDesignConcurrencyProvider(provider) ? maxTotal : Math.min(maxTotal, DEFAULT_MAX_CONCURRENT_OTHER_JOBS);
  }
  private getActiveLaneThrottle(lane: string, now: number): LaneThrottleState | undefined {
    const throttle = this.laneThrottle.get(lane);
    if (!throttle) return undefined;
    if (now >= throttle.cooldownUntil && now - Math.max(throttle.triggeredAt, throttle.cooldownUntil) > LANE_THROTTLE_IDLE_TTL_MS) {
      this.laneThrottle.delete(lane);
      return undefined;
    }
    return throttle;
  }
  private recordLaneBackpressure(job: Pick<GenerationJob, 'model' | 'modality'>, claimSeq: number, retryAfterMs?: number, now = this.clockNow()): number {
    const lane = jobLane(job);
    const existing = this.getActiveLaneThrottle(lane, now);
    const sameWave = Boolean(existing && claimSeq <= existing.triggeredAfterSeq);
    const consecutiveHits = existing ? (sameWave ? existing.consecutiveHits : Math.min(existing.consecutiveHits + 1, 8)) : 1;
    const baseBackoff = this.rateLimitBackoffMs();
    const expBackoff = Math.min(baseBackoff * (2 ** (consecutiveHits - 1)), MAX_RATE_LIMIT_BACKOFF_MS);
    const unit = this.jitterUnit();
    // Apply ±25% jitter to exponential backoff to break multi-client retry synchronization.
    const jitteredExp = Math.max(
      10,
      Math.min(MAX_JITTERED_COOLDOWN_MS, Math.round(expBackoff * (1 + (unit * 2 - 1) * BUSY_BACKOFF_JITTER_RATIO))),
    );
    // Cap lane-wide Retry-After input at MAX_RETRY_AFTER_COOLDOWN_MS (60s) so an outlier header cannot
    // freeze the entire lane indefinitely, while preserving full 0..+25% positive jitter headroom
    // up to MAX_JITTERED_COOLDOWN_MS (75s). Jobs whose explicit Retry-After exceeds the 60s policy
    // cap are refused automatic requeue by classifyBusyFailure so we never retry earlier than requested.
    const cappedRetryAfter = retryAfterMs !== undefined
      ? Math.min(retryAfterMs, MAX_RETRY_AFTER_COOLDOWN_MS)
      : undefined;
    const jitteredRetryAfter = cappedRetryAfter !== undefined
      ? Math.min(MAX_JITTERED_COOLDOWN_MS, Math.round(cappedRetryAfter * (1 + unit * BUSY_BACKOFF_JITTER_RATIO)))
      : undefined;
    const delayMs = jitteredRetryAfter !== undefined ? Math.max(jitteredExp, jitteredRetryAfter) : jitteredExp;
    const cooldownUntil = Math.max(existing?.cooldownUntil ?? 0, now + delayMs);
    this.laneThrottle.set(lane, {
      consecutiveHits,
      cooldownUntil,
      maxConcurrent: 1,
      triggeredAt: sameWave && existing ? existing.triggeredAt : now,
      triggeredAfterSeq: sameWave && existing ? existing.triggeredAfterSeq : this.claimSeq,
    });
    return cooldownUntil;
  }
  private recordLaneSuccess(job: Pick<GenerationJob, 'model' | 'modality' | 'accountPlan'>, claimSeq: number) {
    const lane = jobLane(job);
    const throttle = this.laneThrottle.get(lane);
    if (!throttle) return;
    // Only relax backpressure after a job claimed under the throttled regime succeeds,
    // so an already-in-flight job from the prior burst wave cannot clear a fresh cooldown.
    if (claimSeq <= throttle.triggeredAfterSeq) return;
    const defaultCap = this.defaultLaneConcurrency(job.model.provider, job);
    if (throttle.consecutiveHits <= 1 || throttle.maxConcurrent + 1 >= defaultCap) {
      this.laneThrottle.delete(lane);
      return;
    }
    throttle.consecutiveHits = Math.max(1, throttle.consecutiveHits - 1);
    throttle.maxConcurrent = Math.min(defaultCap, throttle.maxConcurrent + 1);
    throttle.cooldownUntil = 0;
    throttle.triggeredAt = Date.now();
    throttle.triggeredAfterSeq = this.claimSeq;
  }
  private classifyBusyFailure(
    job: Pick<GenerationJob, 'model' | 'providerOrigin'>,
    error: unknown,
    current: Pick<GenerationJob, 'remoteId' | 'remoteTerminal' | 'attemptKind'>,
  ): {
    isBusy: boolean;
    canRequeue: boolean;
    kind?: 'pre_submit_busy' | 'remote_terminal_busy';
    queueReason?: 'concurrency_limit' | 'server_busy';
    retryAfterMs?: number;
  } {
    const errorSource = extractErrorSource(error);
    if (errorSource === 'download' || errorSource === 'storage') {
      return { isBusy: false, canRequeue: false };
    }
    const status = extractHttpStatus(error);
    const extractStructuredUpstreamCode = (candidate: unknown): string | undefined => {
      if (!candidate || typeof candidate !== 'object') return undefined;
      const record = candidate as { upstreamCode?: unknown; errorCode?: unknown; code?: unknown };
      if (typeof record.upstreamCode === 'string' && record.upstreamCode.trim()) {
        return boundedUpstreamCode(record.upstreamCode.trim())?.toLowerCase();
      }
      if (typeof record.errorCode === 'string' && record.errorCode.trim()) {
        return boundedUpstreamCode(record.errorCode.trim())?.toLowerCase();
      }
      if (
        typeof record.code === 'string'
        && record.code.trim()
        && !/^(?:E[A-Z0-9_]+|ERR_[A-Z0-9_]+|UND_ERR_[A-Z0-9_]+)$/.test(record.code.trim())
      ) {
        return boundedUpstreamCode(record.code.trim())?.toLowerCase();
      }
      return undefined;
    };
    const rawUpstreamCode =
      extractStructuredUpstreamCode(error)
      ?? (error && typeof error === 'object' ? extractStructuredUpstreamCode((error as { cause?: unknown }).cause) : undefined);
    const retryable = error && typeof error === 'object' ? (error as { retryable?: unknown }).retryable === true : false;
    const rawRetryAfter = error && typeof error === 'object' ? (error as { retryAfterMs?: unknown }).retryAfterMs : undefined;
    const retryAfterMs = typeof rawRetryAfter === 'number' && Number.isFinite(rawRetryAfter) && rawRetryAfter > 0
      ? rawRetryAfter
      : undefined;
    const retryAfterExceedsPolicy = retryAfterMs !== undefined && retryAfterMs > MAX_RETRY_AFTER_COOLDOWN_MS;
    const isHardNonQueueable = Boolean(
      rawUpstreamCode
      && (
        rawUpstreamCode === 'model_limit_exceeded'
        || PLAN_GATE_ERROR_CODES.has(rawUpstreamCode)
        || BALANCE_GATE_ERROR_CODES.has(rawUpstreamCode)
      ),
    );
    const isConcurrencyCode = !isHardNonQueueable && Boolean(rawUpstreamCode && CONCURRENCY_GATE_ERROR_CODES.has(rawUpstreamCode));
    const isProviderConcurrency = !isHardNonQueueable && rawUpstreamCode === 'provider_concurrency_exceeded';
    const explicitNotRetryable = error && typeof error === 'object' && (error as { retryable?: unknown }).retryable === false;
    const isBusyCode = !isHardNonQueueable && Boolean(rawUpstreamCode && (BUSY_UPSTREAM_CODES.has(rawUpstreamCode) || isConcurrencyCode));
    const isPreSubmitBusy = !current.remoteId && !isHardNonQueueable
      && ((status === 429 && (!rawUpstreamCode || isBusyCode)) || (status === 503 && isBusyCode)
        || ((isConcurrencyCode || isProviderConcurrency) && (status === undefined || status === 429 || status === 503)));
    const isRemoteTerminalBusy = Boolean(current.remoteTerminal && isBusyCode
      && (retryable || isConcurrencyCode || (isProviderConcurrency && !explicitNotRetryable)));
    const isBusy = isPreSubmitBusy
      || (Boolean(current.remoteTerminal) && isBusyCode)
      || (!isHardNonQueueable && status === 429 && (!rawUpstreamCode || isBusyCode));
    // Never auto-requeue explicit recovery attempts (`resume` must only poll the original task,
    // never submit a fresh paid generation), custom third-party Cloud origins whose idempotency
    // semantics are not controlled by official AMR (`productionApi`), or responses whose explicit
    // server Retry-After exceeds our single-step cooldown policy cap.
    const isInitialAttempt = !current.attemptKind || current.attemptKind === 'initial';
    const isOfficialOpenDesign = job.model.provider === 'account'
      || (job.model.provider === 'opendesign' && job.providerOrigin === productionApi);
    const canRequeue = isInitialAttempt
      && isOfficialOpenDesign
      && !retryAfterExceedsPolicy
      && (isPreSubmitBusy || isRemoteTerminalBusy);
    return {
      isBusy,
      canRequeue,
      kind: isRemoteTerminalBusy ? 'remote_terminal_busy' : isPreSubmitBusy ? 'pre_submit_busy' : undefined,
      ...(isBusy ? { queueReason: isConcurrencyCode ? 'concurrency_limit' : 'server_busy' } : {}),
      retryAfterMs,
    };
  }
  private scheduleRetryTick(targetAt: number) {
    if (this.closed) return;
    if (this.retryTickTimer && this.retryTickTargetAt !== undefined && this.retryTickTargetAt <= targetAt) return;
    if (this.retryTickTimer) clearTimeout(this.retryTickTimer);
    this.retryTickTargetAt = targetAt;
    const delayMs = Math.max(10, targetAt - this.clockNow());
    const timer = setTimeout(() => {
      this.retryTickTimer = undefined;
      this.retryTickTargetAt = undefined;
      if (!this.closed) void this.tick().catch(() => {});
    }, delayMs);
    timer.unref?.();
    this.retryTickTimer = timer;
  }
  private codexCircuitCooldownMs(): number {
    const configured = this.options.codexCircuitCooldownMs;
    if (typeof configured !== 'number' || !Number.isFinite(configured)) return DEFAULT_CODEX_CIRCUIT_COOLDOWN_MS;
    return Math.max(10, Math.min(60 * 60_000, Math.floor(configured)));
  }
  codexCircuitStatus(now = this.clockNow()): CodexCircuitState {
    if (this.codexCircuit.cooldownUntil !== undefined && now >= this.codexCircuit.cooldownUntil) {
      this.codexCircuit = { consecutiveFailures: 0 };
      return { open: false, consecutiveFailures: 0 };
    }
    const open = Boolean(this.codexCircuit.cooldownUntil !== undefined && now < this.codexCircuit.cooldownUntil);
    return {
      open,
      consecutiveFailures: this.codexCircuit.consecutiveFailures,
      ...(this.codexCircuit.lastFailureCode ? { lastFailureCode: this.codexCircuit.lastFailureCode } : {}),
      ...(this.codexCircuit.openedAt !== undefined ? { openedAt: this.codexCircuit.openedAt } : {}),
      ...(this.codexCircuit.cooldownUntil !== undefined ? { cooldownUntil: this.codexCircuit.cooldownUntil } : {}),
    };
  }
  codexCircuitMessage(circuit = this.codexCircuitStatus()): string {
    if (!circuit.open) {
      return 'CODEX_IMAGE_CIRCUIT_OPEN: Local Codex image generation was paused while this job was queued. The cooldown has ended; you can retry or switch to OpenDesign Plus / another image provider.';
    }
    const remainingMs = circuit.cooldownUntil !== undefined ? Math.max(0, circuit.cooldownUntil - this.clockNow()) : this.codexCircuitCooldownMs();
    const remainingMinutes = Math.max(1, Math.ceil(remainingMs / 60_000));
    const immediate = Boolean(circuit.lastFailureCode && CODEX_CIRCUIT_IMMEDIATE_TRIP_CODES.has(circuit.lastFailureCode));
    const causeText = immediate
      ? `a local Codex environment error (${circuit.lastFailureCode})`
      : circuit.lastFailureCode
        ? `repeated failures (${circuit.lastFailureCode})`
        : 'repeated failures';
    return `CODEX_IMAGE_CIRCUIT_OPEN: Local Codex image generation is paused due to ${causeText} (${remainingMinutes}m cooldown). Sign in to OpenDesign Plus, configure an available provider, or fix local Codex and recheck providers to resume.`;
  }
  private codexCircuitError(circuit = this.codexCircuitStatus()): Error {
    return withErrorMeta(new Error(this.codexCircuitMessage(circuit)), {
      upstreamCode: 'codex_circuit_open',
      errorSource: 'local',
    });
  }
  resetCodexCircuit(): void {
    this.codexCircuit = { consecutiveFailures: 0 };
    this.codexCircuitGeneration++;
  }
  private recordCodexFailure(
    cause: unknown,
    failurePhase?: MediaGenerationFailurePhase,
    dispatchGeneration?: number,
  ): CodexCircuitState | undefined {
    // Ignore failures from jobs dispatched before an explicit reset/recheck or successful recovery,
    // so stale in-flight attempts cannot re-open a freshly reset breaker.
    if (dispatchGeneration !== undefined && dispatchGeneration !== this.codexCircuitGeneration) {
      return undefined;
    }
    const now = this.clockNow();
    const prior = this.codexCircuitStatus(now);
    const upstreamCode = extractUpstreamErrorCode(cause)
      ?? (mediaGenerationError(cause, failurePhase) === 'TIMEOUT' ? 'timeout' : undefined);
    if (!upstreamCode || upstreamCode === 'codex_circuit_open') return undefined;
    if (prior.open) return undefined;
    if (CODEX_CIRCUIT_IMMEDIATE_TRIP_CODES.has(upstreamCode)) {
      this.codexCircuit = {
        consecutiveFailures: prior.consecutiveFailures + 1,
        lastFailureCode: upstreamCode,
        lastFailureAt: now,
        openedAt: now,
        cooldownUntil: now + this.codexCircuitCooldownMs(),
      };
      return this.codexCircuitStatus(now);
    }
    if (CODEX_CIRCUIT_CONSECUTIVE_TRIP_CODES.has(upstreamCode)) {
      const windowExpired = this.codexCircuit.lastFailureAt !== undefined
        && now - this.codexCircuit.lastFailureAt > this.codexCircuitCooldownMs();
      const baseCount = windowExpired ? 0 : prior.consecutiveFailures;
      const nextCount = baseCount + 1;
      if (nextCount >= 2) {
        this.codexCircuit = {
          consecutiveFailures: nextCount,
          lastFailureCode: upstreamCode,
          lastFailureAt: now,
          openedAt: now,
          cooldownUntil: now + this.codexCircuitCooldownMs(),
        };
        return this.codexCircuitStatus(now);
      }
      this.codexCircuit = {
        consecutiveFailures: nextCount,
        lastFailureCode: upstreamCode,
        lastFailureAt: now,
      };
      return undefined;
    }
    // Non-breaker failures (e.g. content_policy_violation, rate_limit_exceeded, insufficient_balance)
    // prove Codex reached the service and break any streak of consecutive runtime failures.
    if (prior.consecutiveFailures > 0) {
      this.codexCircuit = { consecutiveFailures: 0 };
    }
    return undefined;
  }
  private async failQueuedCodexJobsLocked(circuit: CodexCircuitState, existingJobs?: GenerationJob[]): Promise<void> {
    if (!circuit.open) return;
    const jobs = existingJobs ?? await this.listJobs();
    const circuitError = this.codexCircuitError(circuit);
    const failedAt = this.clockNow();
    for (const queued of jobs) {
      if (queued.state !== 'queued' || queued.model.provider !== 'codex' || this.active.has(queued.id)) continue;
      // Data-safety invariant: never cancel or delete work directories of retained-output `retry_save` jobs,
      // which do not invoke Codex and hold the only copy of an already-generated image.
      if (queued.attemptKind === 'retry_save' || queued.savePending) continue;
      queued.state = 'failed';
      queued.phase = 'failed';
      queued.savePending = false;
      delete queued.nextAttemptAt;
      queued.updatedAt = failedAt;
      queued.error = circuitError.message.slice(0, 500);
      await this.saveResult(queued, { cause: circuitError, failurePhase: 'precheck' });
      await rm(path.join(this.root, 'work', queued.id), { recursive: true, force: true }).catch(() => {});
    }
  }
  config(): Promise<GatewayConfig> { return this.connections.gatewayConfig(); }
  private credential(id: ProviderId) { return this.connections.resolveCredential(id); }
  async configureProvider(id: unknown, input: Record<string, unknown>) {
    if (typeof id !== 'string') throw new Error('Unknown model provider');
    await this.connections.configure(id, input);
    this.lastCodexPrecheckNegativeAt = 0;
    if (id === 'codex') this.resetCodexCircuit();
    return this.status();
  }
  private cloudOrigin() { return this.connections.baseUrl('opendesign'); }
  private async requireCloudCredentials() {
    const ctx = await this.cloudContext();
    const saved = (await this.connections.gatewayConfig()).providers.opendesign ?? {};
    const rejected = Boolean(ctx.key && saved.keyHash === hash(ctx.key) && saved.verification === 'rejected');
    if (!ctx.key || saved.enabled === false || !ctx.baseUrl || rejected) throw new Error('Provider is no longer available');
    return ctx;
  }
  private startAgentDetection(): Promise<Agent[]> {
    if (!this.detecting) {
      this.detecting = (this.options.detect ?? detectAgents)().then(detected => {
        const resolvedAt = Date.now();
        const graceMs = this.options.agentProbeGraceMs ?? DEFAULT_AGENT_PROBE_GRACE_MS;
        const negTtlMs = this.options.agentNegativeCacheTtlMs ?? DEFAULT_AGENT_NEGATIVE_CACHE_TTL_MS;
        let usedShortTtl = false;
        const effective = detected.map(agent => {
          if (agent.available) {
            if (agent.id === 'codex') this.lastCodexPrecheckNegativeAt = 0;
            this.lastAvailableAgents.set(agent.id, { time: resolvedAt, agent });
            return agent;
          }
          if (agent.probeTimedOut) {
            usedShortTtl = true;
            const prior = this.lastAvailableAgents.get(agent.id);
            const activeJob = [...this.active.values()].some(entry => entry.provider === agent.id);
            if (prior && (resolvedAt - prior.time < graceMs || activeJob)) {
              return prior.agent;
            }
            return agent;
          }
          // Definitive non-timeout unavailability (logged out, uninstalled, feature disabled):
          // clear prior availability immediately so genuine sign-out is never masked.
          this.lastAvailableAgents.delete(agent.id);
          if (agent.installed && agent.id === 'codex') usedShortTtl = true;
          return agent;
        });
        this.agentCache = {
          time: resolvedAt,
          ttlMs: usedShortTtl ? negTtlMs : AGENT_CACHE_AVAILABLE_TTL_MS,
          agents: effective,
        };
        return effective;
      }).finally(() => { this.detecting = undefined; });
    }
    return this.detecting;
  }
  async agents(refresh = false, options: { staleWhileRevalidate?: boolean; preserveCircuit?: boolean } = {}) {
    if (refresh && !options.preserveCircuit) {
      this.resetCodexCircuit();
    }
    const now = Date.now();
    if (!refresh && this.agentCache) {
      const age = now - this.agentCache.time;
      if (age < this.agentCache.ttlMs) return this.agentCache.agents;
      // When Codex is logged out or recently timed out, keep non-Codex job starts and
      // Studio polling non-blocking by returning the cached list while refreshing in background.
      if (options.staleWhileRevalidate && age < AGENT_CACHE_AVAILABLE_TTL_MS) {
        void this.startAgentDetection().catch(() => {});
        return this.agentCache.agents;
      }
    }
    return this.startAgentDetection();
  }
  /** Bind private catalogue metadata to its effective credential, origin and configuration generation. */
  private async cloudContext() {
    const key = (await this.credential('opendesign')).key, baseUrl = await this.cloudOrigin();
    const state = (await this.config()).providers.opendesign;
    return { key, baseUrl, identity: key && baseUrl && state?.enabled !== false ? hash(JSON.stringify([baseUrl, key, state?.catalogRevision])) : undefined };
  }
  private cloudCatalogTtlMs(): number {
    const configured = this.options.cloudCatalogTtlMs;
    return typeof configured === 'number' && Number.isFinite(configured) && configured >= 0
      ? configured
      : DEFAULT_CLOUD_CATALOG_TTL_MS;
  }
  private async readCloudCatalogFile(): Promise<{ identity?: string; models?: Model[]; fetchedAt?: number; schemaVersion?: number }> {
    return readJson<{ identity?: string; models?: Model[]; fetchedAt?: number; schemaVersion?: number }>(path.join(this.root, 'cloud-catalog.json'), {});
  }
  private isCloudCatalogFresh(cached: { identity?: string; models?: Model[]; fetchedAt?: number; schemaVersion?: number }, identity: string, now = Date.now()): boolean {
    return cached.identity === identity
      && cached.schemaVersion === CLOUD_CATALOG_SCHEMA_VERSION
      && Array.isArray(cached.models)
      && typeof cached.fetchedAt === 'number'
      && Number.isFinite(cached.fetchedAt)
      && cached.fetchedAt > 0
      && now - cached.fetchedAt < this.cloudCatalogTtlMs();
  }
  private isCloudFailureCoolingDown(identity: string, now = Date.now()): boolean {
    return Boolean(this.cloudFailure?.identity === identity && now - this.cloudFailure.time < 30_000);
  }
  private async cachedCloudModels(expectedContext?: { identity?: string }): Promise<Model[]> {
    const context = expectedContext ?? await this.cloudContext();
    const cached = await this.readCloudCatalogFile();
    return context.identity && cached.identity === context.identity && Array.isArray(cached.models) && (await this.cloudContext()).identity === context.identity ? cached.models : [];
  }
  private async invalidateCloudCatalogModel(modelId: string, expectedIdentity?: string): Promise<void> {
    if (!expectedIdentity) return;
    await this.store.lock(async () => {
      const context = await this.cloudContext();
      if (this.closed || !context.identity || context.identity !== expectedIdentity) return;
      const cached = await this.readCloudCatalogFile();
      if (cached.identity !== expectedIdentity || !Array.isArray(cached.models)) return;
      // Bump version so an older in-flight syncCloudModels() cannot overwrite this eviction.
      this.cloudCatalogVersion++;
      const filtered = cached.models.filter(model => model.id !== modelId);
      if (filtered.length !== cached.models.length) this.catalogRevision++;
      await atomic(path.join(this.root, 'cloud-catalog.json'), {
        identity: expectedIdentity,
        schemaVersion: CLOUD_CATALOG_SCHEMA_VERSION,
        models: filtered,
        fetchedAt: 0,
      });
    });
  }
  private async syncCloudModels(
    refresh: boolean,
    options: { respectFailureCooldown?: boolean; throwOnLockTimeout?: boolean } = {},
  ): Promise<string | undefined> {
    if (this.closed) return;
    const context = await this.store.lock(() => this.cloudContext());
    if (!context.identity || this.closed) return;
    const cached = await this.readCloudCatalogFile();
    if (!refresh && this.isCloudCatalogFresh(cached, context.identity)) return;
    if ((!refresh || options.respectFailureCooldown) && this.isCloudFailureCoolingDown(context.identity)) {
      return 'OpenDesign Cloud catalogue unavailable; sync models to retry';
    }
    const current = this.cloudReads.get(context.identity);
    if (current) {
      const shared = await current;
      if (options.throwOnLockTimeout && shared.lockTimeoutError) throw shared.lockTimeoutError;
      return shared.warning;
    }
    const startVersion = this.cloudCatalogVersion;
    const read = (async (): Promise<{ warning?: string; lockTimeoutError?: unknown }> => {
      try {
        const models = await cloudModels(context.baseUrl!, context.key, this.options.fetcher ?? publicProviderFetch, this.closing.signal);
        if (this.closed) return {};
        await this.store.lock(async () => {
          const latestContext = await this.cloudContext();
          if (this.closed || this.cloudCatalogVersion !== startVersion || latestContext.identity !== context.identity) return;
          const prev = await this.readCloudCatalogFile();
          const changed = prev.identity !== context.identity || !Array.isArray(prev.models) || JSON.stringify(prev.models) !== JSON.stringify(models);
          await atomic(path.join(this.root, 'cloud-catalog.json'), {
            identity: context.identity,
            schemaVersion: CLOUD_CATALOG_SCHEMA_VERSION,
            models,
            fetchedAt: Date.now(),
          });
          if (changed) this.catalogRevision++;
          this.cloudFailure = undefined;
        });
        return {};
      } catch (error) {
        const warning = 'OpenDesign Cloud catalogue unavailable; only cached models for the current connection and built-in models are shown';
        if (classifyRejectionError(error).reason === 'WORKSPACE_LOCK_TIMEOUT') {
          return { warning, lockTimeoutError: error };
        }
        const latestContext = await this.cloudContext().catch(() => ({ identity: undefined }));
        if (this.closed || latestContext.identity !== context.identity) return {};
        this.cloudFailure = { identity: context.identity, time: Date.now() };
        return { warning };
      }
    })();
    this.cloudReads.set(context.identity, read);
    try {
      const result = await read;
      if (options.throwOnLockTimeout && result.lockTimeoutError) throw result.lockTimeoutError;
      return result.warning;
    } finally {
      this.cloudReads.delete(context.identity);
    }
  }
  /** Refresh OpenDesign Cloud's cached model catalogue when stale (or when official AMR has not synced yet). */
  async ensureCloudCatalogFresh(
    refresh = false,
    options: { throwOnLockTimeout?: boolean } = {},
  ): Promise<string | undefined> {
    const context = await this.store.lock(() => this.cloudContext());
    if (!context.identity) return;
    if (!refresh && context.baseUrl !== productionApi) {
      const cached = await this.readCloudCatalogFile();
      if (cached.identity !== context.identity || !Array.isArray(cached.models)) return;
    }
    return this.syncCloudModels(refresh, options);
  }
  /** Non-blocking stale-while-revalidate refresh for general discovery paths that must never stall on Cloud I/O. */
  refreshCloudCatalogBackground(): void {
    if (!this.closed) void this.ensureCloudCatalogFresh().catch(() => {});
  }
  /** Resolve a requested model ID for both `submit()` and `capabilityRun(dryRun: true)` using one authoritative rule. */
  async resolveSubmitModel(
    selected: string | undefined,
    kind: Modality,
    mode?: string,
    cloudCtx?: { identity?: string; baseUrl?: string },
  ): Promise<Model | undefined> {
    let model = (await this.models()).find(m => m.id === selected && m.modality === kind);
    if (model || typeof selected !== 'string') return model;
    const colon = selected.indexOf(':');
    const provider = colon > 0 ? mediaProviders.find(id => id === selected.slice(0, colon)) : undefined;
    const modelId = colon > 0 ? selected.slice(colon + 1) : '';
    if (!provider) return undefined;
    validModelId(modelId);
    const effectiveCloud = cloudCtx ?? await this.store.lock(() => this.cloudContext());
    if (provider === 'opendesign' && effectiveCloud.identity && effectiveCloud.baseUrl === productionApi) {
      const cached = await this.readCloudCatalogFile();
      const hasSyncedCatalog = cached.identity === effectiveCloud.identity && Array.isArray(cached.models);
      if (
        (!hasSyncedCatalog || !cached.fetchedAt || Date.now() - cached.fetchedAt >= CLOUD_MISS_RECHECK_COOLDOWN_MS)
        && !this.isCloudFailureCoolingDown(effectiveCloud.identity)
      ) {
        await this.syncCloudModels(true, { respectFailureCooldown: true, throwOnLockTimeout: true });
        model = (await this.models()).find(m => m.id === selected && m.modality === kind);
        if (model) return model;
      }
      // Official AMR is authoritative for opendesign:* models; never fabricate an ad-hoc custom row even if discovery failed.
      return undefined;
    }
    return { id: selected, provider, modelId, label: modelId, modality: kind, mode: mode ?? `text-to-${kind}`, source: 'custom' };
  }
  async models(): Promise<Model[]> {
    const cached = await readJson<Model[]>(path.join(this.root, 'catalog.json'), []);
    const overrides = await this.connections.modelOverrides();
    const rawCustom = (await this.config()).customModels, compatible = await this.connections.mediaModels(), account = await this.account.mediaModels();
    // Read bound Cloud rows last: no asynchronous work may revive them after this identity check.
    const cloudCtx = await this.cloudContext();
    const cloud = await this.cachedCloudModels(cloudCtx);
    const officialCloud = Boolean(cloudCtx.identity && cloudCtx.baseUrl === productionApi);
    const custom = officialCloud
      ? rawCustom.filter(model => model.provider !== 'opendesign' || cloud.some(row => row.id === model.id) || builtinModels.some(row => row.id === model.id))
      : rawCustom;
    return [...new Map([...builtinModels, ...cached.filter(model => model.provider !== 'opendesign'), ...cloud, ...custom, ...compatible, ...account].map(model => [model.id, model])).values()].map(model => {
      const live = cloud.find(row => row.id === model.id);
      const merged = {
        ...model,
        ...overrides[model.id],
        ...(live ? {
          modality: live.modality,
          mode: live.mode,
          ...(live.audioKind ? { audioKind: live.audioKind } : {}),
          supportsImageReference: live.supportsImageReference,
          maxInputImages: live.maxInputImages,
          nativeOptions: live.nativeOptions,
          ...(live.limits ? { limits: live.limits } : {}),
          ...(live.description ? { description: live.description } : {}),
          ...(live.recommendedCapabilities?.length ? { recommendedCapabilities: live.recommendedCapabilities } : {}),
        } : {}),
      };
      const normalized = ['opendesign', 'account'].includes(merged.provider) && merged.modality === 'image' && merged.supportsImageReference
        ? { ...merged, maxInputImages: modelReferenceLimit(merged) }
        : merged;
      return { ...normalized, generationOptions: resolveRegistryGenerationOptions(normalized) };
    });
  }
  async listModels(input: { model?: unknown; provider?: unknown; modality?: unknown; query?: unknown; refresh?: unknown; offset?: unknown; limit?: unknown } = {}) {
    if (input.provider !== undefined && input.provider !== 'account' && !providerIds.includes(input.provider as string) && !(await this.connections.list()).some(p => p.id === input.provider)) throw new Error('Unknown model provider');
    if (input.modality !== undefined) modality(input.modality);
    if (input.query !== undefined && (typeof input.query !== 'string' || input.query.length > 200)) throw new Error('Invalid model search');
    if (input.refresh !== undefined && typeof input.refresh !== 'boolean') throw new Error('refresh must be boolean');
    const warnings: string[] = [];
    if (input.provider === 'opendesign' || (input.refresh === true && !input.provider)) {
      const warning = await this.syncCloudModels(input.refresh === true);
      if (warning) warnings.push(warning);
    } else if (!input.provider) {
      // General discovery never blocks on a pending Cloud network read, while still refreshing stale caches asynchronously.
      this.refreshCloudCatalogBackground();
    }
    if (input.refresh && input.provider === 'account') await this.account.models(true);
    if (input.refresh && typeof input.provider === 'string' && input.provider !== 'account' && !providerIds.includes(input.provider)) await this.connections.sync(input.provider);
    if (input.refresh) {
      const selected = mediaProviders.filter(id => id !== 'opendesign').filter(id => !input.provider || input.provider === id);
      const discovered = await Promise.all(selected.map(async id => {
        try {
          if (id === 'wavespeed') {
            const key = (await this.credential(id)).key;
            return key ? await waveSpeedModels(key, this.options.fetcher ?? fetch) : [];
          }
          return await discoverModels(id, String(input.query ?? ''), this.options.fetcher ?? fetch);
        }
        catch { warnings.push(`${providerLabels[id]} catalogue unavailable; showing cached and built-in models`); return []; }
      }));
      await this.store.lock(async () => {
        const cached = await readJson<Model[]>(path.join(this.root, 'catalog.json'), []);
        const merged = [...new Map([...cached.filter(model => model.provider !== 'opendesign'), ...discovered.flat()].map(model => [model.id, model])).values()].slice(-5000);
        await atomic(path.join(this.root, 'catalog.json'), merged);
      });
    }
    const query = String(input.query ?? '').trim();
    const scoped = (await this.models()).filter(model => (!input.model || input.model === model.id || input.model === model.modelId) && (!input.provider || model.provider === input.provider) && (!input.modality || model.modality === input.modality));
    const all = query
      ? rankSearchResults(scoped, query, model => ({
          id: model.modelId,
          title: model.label,
          subtitle: model.provider,
          description: model.description,
          tags: [model.modality, model.mode, model.provider, ...(model.recommendedCapabilities ?? [])],
          aliases: [model.id],
        })).map(result => result.item)
      : sortModelsWithinProviders(scoped);
    const offset = input.offset ?? 0, limit = input.limit ?? 100;
    if (!Number.isInteger(offset) || Number(offset) < 0 || !Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > 100) throw new Error('Invalid model pagination');
    return { models: all.slice(Number(offset), Number(offset) + Number(limit)), total: all.length,
      nextOffset: Number(offset) + Number(limit) < all.length ? Number(offset) + Number(limit) : null, warnings,
      catalogVersion: this.catalogRevision, catalogRefreshing: this.cloudReads.size > 0 };
  }
  async registerModel(input: { provider?: unknown; modelId?: unknown; label?: unknown; modality?: unknown; mode?: unknown; defaults?: unknown }) {
    providerId(input.provider); validModelId(input.modelId); modality(input.modality);
    if (input.provider === 'codex') throw new Error('Codex exposes its built-in image model only');
    if (typeof input.label !== 'string' || !input.label.trim() || input.label.length > 180) throw new Error('A model label is required');
    if (typeof input.mode !== 'string' || !/^[a-z-]{3,60}$/.test(input.mode)) throw new Error('A generation mode is required');
    const model: Model = { id: modelKey(input.provider, input.modelId), provider: input.provider, modelId: input.modelId, label: input.label.trim(),
      modality: input.modality, mode: input.mode, source: 'custom', defaults: parameters(input.defaults) };
    await this.connections.saveMediaModel(model);
    return { model };
  }
  async setRoute(kind: unknown, modelId: unknown) {
    modality(kind);
    if (modelId !== null && !(await this.models()).some(m => m.id === modelId && m.modality === kind)) throw new Error('Route must select a model of the same modality');
    await this.connections.setDefault(kind, modelId as string | null);
    return this.status();
  }
  async status(refreshAgents = false, options: { refreshAccount?: boolean; host?: HostContext } = {}): Promise<GatewayStatus> {
    if (refreshAgents) this.resetCodexCircuit();
    const accountSummary = this.account.summary(options.refreshAccount === true);
    const [config, agents, models, account] = await Promise.all([
      this.config(), this.agents(refreshAgents, { staleWhileRevalidate: !refreshAgents }),
      // A billing refresh can sync newly entitled models before we calculate media capabilities.
      options.refreshAccount ? accountSummary.then(() => this.models()) : this.models(),
      accountSummary,
    ]);
    const codexCircuit = this.codexCircuitStatus();
    const providers: ProviderState[] = await Promise.all(providerIds.map(async id => {
      const saved = config.providers[id] ?? {};
      const enabled = saved.enabled !== false;
      if (id === 'codex') {
        const agent = agents.find(a => a.id === id);
        const paused = enabled && !!agent?.available && codexCircuit.open;
        return {
          id,
          label: providerLabels[id],
          enabled,
          configured: !!agent?.authenticated,
          available: enabled && !!agent?.available && !codexCircuit.open,
          credentialSource: 'local-agent',
          verification: 'unverified',
          reason: !enabled ? 'Disabled' : paused ? this.codexCircuitMessage(codexCircuit) : agent?.reason ?? 'Not detected',
        };
      }
      const credentials = await this.credential(id);
      const definition = registeredProvider(id)!;
      const baseUrl = definition.baseUrlEditable ? await this.connections.baseUrl(id) : undefined;
      const active = !!credentials.key;
      const verification = credentials.key && saved.keyHash === hash(credentials.key) ? saved.verification ?? 'unverified' : 'unverified';
      return { id, label: providerLabels[id], enabled: active && enabled, configured: !!credentials.key, available: active && enabled && (!definition.baseUrlEditable || !!baseUrl) && verification !== 'rejected',
        ...(definition.baseUrlEditable ? { baseUrl: baseUrl ?? '' } : {}),
        credentialSource: credentials.source, verification, checkedAt: saved.checkedAt,
        reason: !active ? 'API key required' : !enabled ? 'Disabled' : definition.baseUrlEditable && !baseUrl ? `${definition.label} API origin required` : verification === 'rejected' ? 'Credentials or permissions rejected; update the key' : verification === 'verified' ? 'A generation request succeeded with this key' : 'Configured; availability and quota are checked when generating' };
    }));
    providers.push(...await this.connections.states());
    const accountMedia = accountMediaState(account);
    const fallbackNotIncludedPlan = account.state === 'signed-in' && accountMedia.mediaEntitlement === 'unknown'
      ? await this.account.confirmedNotIncludedPlan()
      : undefined;
    const effectiveAccountMedia = fallbackNotIncludedPlan
      ? { ...accountMedia, mediaEntitlement: 'not-included' as const }
      : accountMedia;
    const entitledAccountModelIds = account.state === 'signed-in' && effectiveAccountMedia.mediaEntitlement === 'not-included'
      ? await this.account.entitledLiveMediaModelIds(fallbackNotIncludedPlan ?? effectiveAccountMedia.plan)
      : [];
    providers.push({
      id: 'account', label: registeredProvider('account')!.label,
      enabled: account.state === 'signed-in', configured: account.state === 'signed-in', available: account.state === 'signed-in',
      credentialSource: 'account', verification: 'unverified',
      ...effectiveAccountMedia,
      ...(entitledAccountModelIds.length ? { entitledModelIds: entitledAccountModelIds } : {}),
    });
    const autoCodexAllowed = canAutoRouteCodex(config, options.host);
    const entitledAccountModelSet = new Set(entitledAccountModelIds);
    const defaultImageRank = (model: Model) => {
      if (model.provider === 'account') {
        const confirmed = effectiveAccountMedia.mediaEntitlement === 'included'
          || entitledAccountModelSet.has(model.id);
        return confirmed ? defaultGatewayProviderRank('account') : 3;
      }
      return defaultGatewayProviderRank(model.provider);
    };
    const capabilities = modalities.map(kind => {
      const runnable = sortModelsWithinProviders(
        models.filter(model => model.modality === kind && isModelRunnableOnProvider(model, providers)),
      );
      const baseAutoSelectable = autoCodexAllowed
        ? runnable
        : runnable.filter(model => model.provider !== 'codex');
      const autoSelectable = kind === 'image'
        ? [...baseAutoSelectable].sort(
          (a, b) => defaultImageRank(a) - defaultImageRank(b),
        )
        : baseAutoSelectable;
      const routed = config.routes[kind];
      const staleOpenDesignProvider = routed?.startsWith('account:')
        ? 'account'
        : routed?.startsWith('opendesign:')
          ? 'opendesign'
          : undefined;
      const staleOpenDesignRoute = Boolean(
        staleOpenDesignProvider
        && !runnable.some(m => m.id === routed)
        && runnable.some(m => m.provider === staleOpenDesignProvider),
      );
      const selected = routed && !staleOpenDesignRoute
        ? runnable.find(m => m.id === routed)
        : (staleOpenDesignRoute ? autoSelectable.find(m => m.provider === staleOpenDesignProvider && m.mode.startsWith('text-to-')) ?? autoSelectable.find(m => m.provider === staleOpenDesignProvider) : undefined)
          ?? autoSelectable.find(m => m.mode.startsWith('text-to-'))
          ?? autoSelectable[0];
      return {
        modality: kind,
        available: autoSelectable.length > 0,
        modelIds: autoSelectable.map(m => m.id),
        selectedModelId: selected?.id,
      };
    });
    return { providers, agents, routes: config.routes, capabilities };
  }
  async getJob(id: unknown) {
    if (!uuid(id)) throw new Error('Invalid generation job ID');
    const job = await readJson<GenerationJob | null>(path.join(this.root, 'jobs', id + '.json'), null);
    if (!job) throw new Error('Generation job not found');
    // Jobs preserve their original output paths. Studio can subsequently rename/delete files.
    for (const asset of job.assets) {
      const target = job.library ? await this.store.safePath(asset.path, new AssetLibrary(this.store).root)
        : await this.store.safePath(asset.path, this.store.projectDirectoryFor(job.projectId!));
      asset.available = await lstat(target).then(info => info.isFile() && !info.isSymbolicLink(), () => false);
    }
    return job;
  }
  async listJobs(projectId?: string) {
    const names = await readdir(path.join(this.root, 'jobs')).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return []; throw error; });
    const jobs = await Promise.all(names.filter(name => uuid(name.slice(0, -5)) && name.endsWith('.json')).map(name => this.getJob(name.slice(0, -5))));
    return jobs.filter(job => !projectId || job.projectId === projectId).sort((a, b) => b.createdAt - a.createdAt);
  }
  private async saveJob(job: GenerationJob) {
    await atomic(path.join(this.root, 'jobs', job.id + '.json'), job);
    this.notifyJobUpdate(job);
  }
  private async saveResult(job: GenerationJob, details: ResultTelemetry = {}) {
    if (job.state === 'queued' || job.state === 'running') throw new Error('Expected a terminal generation job');
    const attemptStart = job.startedAt ?? job.attemptCreatedAt ?? job.createdAt;
    const durationMs = clampMs(job.updatedAt - attemptStart);
    const queueWaitMs = job.startedAt !== undefined
      ? clampMs(job.queueWaitAccumMs !== undefined ? job.queueWaitAccumMs : job.startedAt - (job.attemptCreatedAt ?? job.createdAt))
      : undefined;
    const endToEndMs = clampMs(job.updatedAt - job.createdAt);
    const failurePhase: MediaGenerationFailurePhase | undefined = job.state === 'completed'
      ? undefined
      : details.failurePhase
        ?? (job.state === 'cancelled' ? 'cancelled'
          : job.phase === 'interrupted' ? 'interrupted'
            : job.phase === 'save_unavailable' ? 'save_unavailable'
              : job.phase === 'save_failed' ? 'saving'
                : 'submitting');
    const cause = details.cause ?? job.error;
    const baseFields = generationTrackingFields(job);
    const { errorCode } = resolveResultErrorFields({
      jobState: job.state,
      cause,
      failurePhase,
      fallbackPhase: job.phase,
      providerKind: baseFields.provider_kind,
      routeChannel: baseFields.route_channel,
    });
    const previousErrorCode = details.previousErrorCode ?? (job.attemptKind && job.attemptKind !== 'initial' ? job.lastErrorCode : undefined);
    const previousFailurePhase = details.previousFailurePhase ?? (job.attemptKind && job.attemptKind !== 'initial' ? job.lastFailurePhase : undefined);
    if (errorCode) job.lastErrorCode = errorCode;
    if (failurePhase) job.lastFailurePhase = failurePhase;
    const exposedErrorCode = details.structuredErrorCode ?? errorCode;
    if (job.state === 'failed' && exposedErrorCode) job.errorCode = exposedErrorCode;
    else delete job.errorCode;
    await this.saveJob(job);
    const totalOutputBytes = details.totalOutputBytes !== undefined
      ? details.totalOutputBytes
      : job.state === 'completed' && job.assets.length
        ? job.assets.reduce((sum, asset) => sum + Math.max(0, Math.round(asset.bytes || 0)), 0)
        : undefined;
    recordMediaGenerationResult(this.options.tracking, {
      modality: job.modality,
      executorKind: 'gateway',
      providerKind: baseFields.provider_kind,
      routeChannel: baseFields.route_channel,
      modelProvider: baseFields.model_provider,
      modelId: baseFields.model_id,
      capabilityId: baseFields.capability_id,
      entrySurface: baseFields.entry_surface,
      destination: baseFields.destination,
      generationMode: baseFields.generation_mode,
      audioKind: baseFields.audio_kind,
      referenceCount: baseFields.reference_count,
      isEdit: baseFields.is_edit,
      accountPlan: baseFields.account_plan,
      parameters: job.parameters,
      jobId: job.id,
      requestId: job.telemetryRequestId,
      attemptId: job.attemptId,
      attemptNumber: job.attemptCount,
      attemptKind: job.attemptKind ?? 'initial',
      jobState: job.state,
      assetCount: Math.max(job.assets.length, job.libraryAssets?.length ?? 0),
      durationMs,
      queueWaitMs,
      endToEndMs,
      uploadMs: details.uploadMs,
      remoteMs: details.remoteMs,
      downloadMs: details.downloadMs,
      saveMs: details.saveMs,
      cancelWaitMs: details.cancelWaitMs,
      reconnectedCount: details.reconnectedCount,
      remoteTerminal: typeof job.remoteTerminal === 'boolean' ? job.remoteTerminal : undefined,
      hasRemoteId: Boolean(job.remoteId),
      remoteTaskId: job.remoteId,
      providerOrigin: job.model.provider === 'account' ? productionApi : job.providerOrigin,
      isResumable: job.state === 'failed' ? resumableJob(job) : undefined,
      savePending: job.state !== 'completed' ? Boolean(job.savePending) : undefined,
      totalOutputBytes,
      failurePhase,
      phaseBeforeCancel: details.phaseBeforeCancel,
      lastActivePhase: details.lastActivePhase,
      cancelSource: details.cancelSource,
      cause,
      previousErrorCode,
      previousFailurePhase,
    }, jobTrackingHost(job));
  }
  private requestHashFor(input: GenerateInput, projectId: string | undefined, params: Record<string, unknown>): string {
    return hash(JSON.stringify({ projectId, library: input.library, model: input.model ?? null, modality: input.modality, prompt: input.prompt, parameters: params, mode: input.mode, usage: input.usage, ...(input.referenceAsset ? { referenceAsset: input.referenceAsset } : {}) }));
  }
  private inIdempotencyScope(job: GenerationJob, input: GenerateInput, projectId: string | undefined): boolean {
    if (Boolean(job.library) !== Boolean(input.library)) return false;
    if (!input.library) return job.projectId === projectId;
    const libraryConversationId = input.library.conversationId;
    const jobConversationId = job.library?.conversationId;
    if (libraryConversationId || jobConversationId) {
      return jobConversationId === libraryConversationId;
    }
    return true;
  }
  async findExactReplay(input: GenerateInput): Promise<GenerationJob | undefined> {
    if (typeof input.idempotencyKey !== 'string' || !/^[\w-]{1,100}$/.test(input.idempotencyKey)) return undefined;
    let params: Record<string, unknown>;
    try { params = parameters(input.parameters); } catch { return undefined; }
    const projectId = input.library ? undefined : input.projectId ?? this.store.projectCatalog().activeId;
    const requestHash = this.requestHashFor(input, projectId, params);
    const jobs = await this.listJobs();
    return jobs.find(j => j.idempotencyKey === input.idempotencyKey && this.inIdempotencyScope(j, input, projectId) && j.requestHash === requestHash);
  }
  /**
   * Refresh account billing and models once on demand, returning `{ status, models }` atomically.
   * On unexpected errors, returns `undefined` so callers keep the last confirmed Free/Go restriction.
   */
  async refreshAccountState(host?: HostContext): Promise<{ status: GatewayStatus; models: Model[] } | undefined> {
    try {
      const status = await this.status(false, { refreshAccount: true, host });
      const models = await this.models();
      return { status, models };
    } catch {
      return undefined;
    }
  }
  private async resolveSubmitPlan(
    input: GenerateInput,
    cloudCtx: { identity?: string; baseUrl?: string },
    host?: HostContext,
    prefetched?: { status: GatewayStatus; models?: Model[] },
  ) {
    const status = prefetched?.status ?? await this.status(false, { host });
    const accountProvider = status.providers.find(p => p.id === 'account');
    const resolvedAccountPlan = normalizeAccountPlan(accountProvider?.plan);
    const capability = status.capabilities.find(c => c.modality === input.modality);
    const routed = status.routes[input.modality];
    const staleOpenDesignRoute = Boolean(
      routed
      && (routed.startsWith('account:') || routed.startsWith('opendesign:'))
      && !capability?.modelIds.includes(routed)
      && capability?.selectedModelId,
    );
    const selected = input.model
      ?? (staleOpenDesignRoute ? capability?.selectedModelId : routed)
      ?? capability?.selectedModelId;
    let model = await this.resolveSubmitModel(selected, input.modality, input.mode, cloudCtx);
    // When no model was explicitly passed and the default model serves a different operation
    // (e.g. speech default when submitting music, or music BYOK when submitting text-to-speech),
    // pick the first runnable model matching input.mode (preferring the same provider first).
    if (
      input.model === undefined
      && input.mode
      && model
      && model.mode !== input.mode
      && capability?.modelIds.length
    ) {
      const allModels = prefetched?.models ?? await this.models();
      const byId = new Map(allModels.map(item => [item.id, item]));
      const matchingSameProvider = capability.modelIds
        .map(id => byId.get(id))
        .find(candidate => candidate && candidate.provider === model!.provider && candidate.mode === input.mode);
      const matchingAny = matchingSameProvider
        ?? capability.modelIds
          .map(id => byId.get(id))
          .find(candidate => candidate && candidate.mode === input.mode);
      if (matchingAny) model = matchingAny;
    }
    return { status, accountProvider, resolvedAccountPlan, model };
  }
  async submit(input: GenerateInput, host?: HostContext, meta?: SubmitTrackingOptions): Promise<GenerationJob> {
    if (!input || typeof input !== 'object') throw new Error('Generation input required');
    modality(input.modality);
    const validHost = normalizeTrackingHost(host);
    const requestedCap = safeCapabilityId(input.capabilityId ?? input.library?.capabilityId);
    const requestId = randomUUID();
    const entrySurface: MediaGenerationEntrySurface = meta?.entrySurface ?? 'unknown';
    const destination: MediaGenerationDestination = input.library ? 'library' : 'project';
    const { referenceCount: rawRefCount, isEdit } = extractRequestReferenceMeta(input);
    const hasIdempotencyKey = typeof input.idempotencyKey === 'string' && input.idempotencyKey.length > 0;
    const requestedMode = typeof input.mode === 'string' && (mediaGenerationModes as readonly string[]).includes(input.mode)
      ? input.mode as MediaGenerationMode : undefined;
    recordMediaGenerationRequested(this.options.tracking, {
      modality: input.modality,
      requestId,
      executorKind: 'gateway',
      capabilityId: requestedCap,
      entrySurface,
      destination,
      generationMode: requestedMode,
      referenceCount: rawRefCount,
      isEdit,
      hasIdempotencyKey,
    }, validHost);
    let resolvedModel: Model | undefined;
    let resolvedCloudOrigin: string | undefined;
    let resolvedAccountPlan: MediaGenerationAccountPlan | undefined;
    let rejection: { reason: MediaGenerationRejectionReason; category: MediaGenerationRejectionCategory } | undefined;
    const failSubmit = (
      reason: MediaGenerationRejectionReason,
      category: MediaGenerationRejectionCategory,
      message: string,
      code?: string,
    ): never => {
      rejection = { reason, category };
      const err = new Error(message) as Error & { code?: string };
      if (code) err.code = code;
      throw err;
    };
    try {
      if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 20_000) failSubmit('INVALID_PROMPT', 'client_validation', 'Prompt must contain 1–20000 characters');
      let params: Record<string, unknown>;
      try { params = parameters(input.parameters); } catch (error) { rejection = { reason: 'INVALID_PARAMETERS', category: 'client_validation' }; throw error; }
      if (input.library && input.projectId) failSubmit('INVALID_DESTINATION', 'client_validation', 'Choose either an asset library or a project destination');
      const library = new AssetLibrary(this.store);
      if (input.library?.references !== undefined && !Array.isArray(input.library.references)) failSubmit('REFERENCE_UNREADABLE', 'reference_invalid', 'Asset references must be an array');
      if (input.referenceAsset !== undefined && (typeof input.referenceAsset !== 'string' || !input.referenceAsset || input.referenceAsset.length > 1024)) failSubmit('REFERENCE_UNREADABLE', 'reference_invalid', 'Invalid reference image path');
      if (input.idempotencyKey !== undefined && (typeof input.idempotencyKey !== 'string' || !/^[\w-]{1,100}$/.test(input.idempotencyKey))) failSubmit('INVALID_IDEMPOTENCY_KEY', 'client_validation', 'Invalid idempotency key');
      if (input.usage && (typeof input.usage !== 'object' || Object.entries(input.usage).some(([key, value]) => !['compositionId', 'elementId', 'property'].includes(key) || typeof value !== 'string' || value.length > 240))) failSubmit('INVALID_USAGE', 'client_validation', 'Invalid editor usage context');
      // Snapshot OpenDesign Cloud identity and configured compatible providers once under store.lock
      // (only configured secrets are read; never iterates unconfigured presets).
      const { cloudCtx, preCompatible } = await this.store.lock(async () => ({
        cloudCtx: await this.cloudContext(),
        preCompatible: await this.connections.configuredSnapshots(),
      }));
      resolvedCloudOrigin = cloudCtx.baseUrl;
      const cloudIdentity = cloudCtx.identity;
      const gatewayConfig = await this.config();
      const configuredRoute = input.model === undefined ? gatewayConfig.routes[input.modality] : undefined;
      const targetsOpenDesign = typeof input.model === 'string'
        ? input.model.startsWith('opendesign:')
        : Boolean(configuredRoute?.startsWith('opendesign:'));
      if (cloudIdentity && targetsOpenDesign) {
        await this.ensureCloudCatalogFresh(false, { throwOnLockTimeout: true });
      }
      let resolved: Awaited<ReturnType<ModelGateway['resolveSubmitPlan']>>;
      try {
        resolved = await this.resolveSubmitPlan(input, cloudCtx, validHost);
      } catch (error) {
        const classified = classifyRejectionError(error);
        rejection = classified.reason === 'WORKSPACE_LOCK_TIMEOUT'
          ? classified
          : { reason: 'MODEL_UNAVAILABLE', category: 'client_validation' };
        throw error;
      }
      const explicitAccountModel = typeof input.model === 'string' && input.model.startsWith('account:');
      const targetsAccount = resolved.model?.provider === 'account'
        || explicitAccountModel
        || (input.model === undefined && !resolved.model);
      const blockedByCachedAccountEntitlement = Boolean(
        targetsAccount
        && resolved.accountProvider?.available
        && resolved.accountProvider.mediaEntitlement === 'not-included'
        && (!resolved.model || !isModelRunnableOnProvider(resolved.model, resolved.status.providers)),
      );
      // Refresh account billing at most once outside store.lock before rejecting so newly upgraded users succeed
      // immediately, while preserving last confirmed Free/Go restrictions if the refresh fails transiently.
      if (blockedByCachedAccountEntitlement && !(hasIdempotencyKey && await this.findExactReplay(input))) {
        const refreshed = await this.refreshAccountState(validHost);
        if (refreshed) {
          try {
            resolved = await this.resolveSubmitPlan(input, cloudCtx, validHost, refreshed);
          } catch {
            // Keep the last confirmed cached entitlement state on unexpected re-resolution errors.
          }
        }
      }
      const { status, accountProvider } = resolved;
      resolvedAccountPlan = resolved.resolvedAccountPlan;
      let model = resolved.model;
      // All MCP generation tools share the defaults and validation advertised by discovery.
      if (model && entrySurface.startsWith('mcp_')) model = imageToolModel(model);
      resolvedModel = model;
      if (input.mode !== undefined && !['text-to-image', 'text-to-video', 'image-to-video', 'text-to-audio', 'text-to-speech'].includes(input.mode)) failSubmit('INVALID_MODE', 'client_validation', 'Unsupported generation mode');
      if (
        input.mode
        && input.mode !== `text-to-${input.modality}`
        && !(input.modality === 'video' && input.mode === 'image-to-video')
        && !(input.modality === 'audio' && input.mode === 'text-to-speech')
      ) failSubmit('INVALID_MODE', 'client_validation', 'Generation mode does not match modality');
      // Account and Cloud catalogues select distinct operations for speech and other audio,
      // while video models with catalog mode `text-to-video` also accept `image-to-video`.
      if (
        model
        && ['account', 'opendesign'].includes(model.provider)
        && input.mode
        && input.mode !== model.mode
        && !(input.modality === 'video' && input.mode === 'image-to-video' && model.mode === 'text-to-video')
      ) failSubmit('INVALID_MODE', 'client_validation', `Generation mode does not match the selected ${model.provider === 'account' ? 'account' : 'Cloud'} model`);
      if (model && input.mode) {
        const nextAudioKind = input.mode === 'text-to-speech'
          ? 'speech' as const
          : input.mode === 'text-to-audio' && model.audioKind === 'speech'
            ? undefined
            : model.audioKind;
        model = { ...model, mode: input.mode, ...(nextAudioKind ? { audioKind: nextAudioKind } : { audioKind: undefined }) };
        if (!nextAudioKind) delete model.audioKind;
        resolvedModel = model;
      }
      const projectId = input.library ? undefined : input.projectId ?? this.store.projectCatalog().activeId;
      const requestHash = this.requestHashFor(input, projectId, params);
      const compatibleModel = model && model.provider !== 'account' && !isGatewayProvider(model.provider) ? model : undefined;
      const preCompatState = compatibleModel ? preCompatible.get(compatibleModel.provider) : undefined;
      const compatibleOrigin = preCompatState?.baseUrl;
      const compatibleRevision = preCompatState?.revision;
      const compatibleKeyHash = preCompatState?.keyHash;
      const preProviderAvailable = Boolean(model && status.providers.find(p => p.id === model.provider)?.available);
      const workspacePaidPolicy = await readWorkspacePaidGenerationPolicy(this.store.directory);
      if (modalityRequiresMediaRuntime(input.modality) && preProviderAvailable && workspacePaidPolicy !== 'forbid') {
        const replayHit = await this.findExactReplay(input);
        if (!replayHit) {
          try {
            await checkPreQueueMediaRuntime();
          } catch (error) {
            rejection = classifyRejectionError(error);
            throw error;
          }
        }
      }
      return await this.store.lock(async () => {
        if (!input.library) {
          if (!this.store.projectCatalog().projects.some(p => p.id === projectId)) failSubmit('PROJECT_NOT_FOUND', 'project_missing', 'Project not found');
          const entry = await this.store.safePath('index.html', this.store.projectDirectoryFor(projectId!));
          await lstat(entry).catch(() => { failSubmit('PROJECT_NOT_OPEN', 'project_missing', 'Open a project before generating media'); });
        }
        const jobs = await this.listJobs();
        const matchingKeyJobs = input.idempotencyKey
          ? jobs.filter(j => j.idempotencyKey === input.idempotencyKey && this.inIdempotencyScope(j, input, projectId))
          : [];
        const exactMatch = matchingKeyJobs.find(j => j.requestHash === requestHash);
        const conflict = exactMatch ? undefined : matchingKeyJobs[0];
        if (conflict) {
          const canRecover = conflict.savePending === true || resumableJob(conflict);
          const recoveryHint = canRecover
            ? `Recover job ${conflict.id} (${conflict.state}) via ${conflict.savePending ? 'retry_save' : 'resume'} or check its status; only use a new unique requestId for a deliberately new generation.`
            : `Check job ${conflict.id} (${conflict.state}) status if retrying; use a new unique requestId (e.g. a fresh UUID) for a different prompt, edit, or variant.`;
          failSubmit(
            'IDEMPOTENCY_CONFLICT',
            'client_validation',
            `REQUEST_ID_CONFLICT: requestId "${input.idempotencyKey}" already belongs to job ${conflict.id} (${conflict.state}) with different inputs. ${recoveryHint}`,
          );
        }
        const previous = exactMatch;
        if (previous) {
          const prevFields = generationTrackingFields(previous);
          recordMediaGenerationReplayed(this.options.tracking, {
            modality: previous.modality,
            executorKind: 'gateway',
            providerKind: prevFields.provider_kind,
            routeChannel: prevFields.route_channel,
            modelProvider: prevFields.model_provider,
            modelId: prevFields.model_id,
            capabilityId: prevFields.capability_id,
            // Attribute the replay to the calling surface and host so per-surface funnels conserve requested = submitted + rejected + replayed.
            entrySurface,
            destination: prevFields.destination,
            generationMode: prevFields.generation_mode,
            audioKind: prevFields.audio_kind,
            referenceCount: prevFields.reference_count,
            isEdit: prevFields.is_edit,
            accountPlan: prevFields.account_plan,
            parameters: previous.parameters,
            requestId,
            jobId: previous.id,
            existingJobState: previous.state,
          }, validHost);
          return previous;
        }
        if (workspacePaidPolicy === 'forbid') {
          rejection = { reason: 'PAID_GENERATION_FORBIDDEN', category: 'commercial_gate' };
          throw paidGenerationForbiddenError();
        }
        const providerState = model ? status.providers.find(p => p.id === model.provider) : undefined;
        // Re-check live Codex circuit state inside store.lock so a submit that read an older
        // pre-lock status() snapshot can never enqueue a new Codex job after the circuit opened.
        if (model?.provider === 'codex') {
          const liveCircuit = this.codexCircuitStatus();
          if (liveCircuit.open) {
            failSubmit('CODEX_CIRCUIT_OPEN', 'provider_unavailable', this.codexCircuitMessage(liveCircuit), 'CODEX_IMAGE_CIRCUIT_OPEN');
          }
        }
        if (!model || !isModelRunnableOnProvider(model, status.providers)) {
          const explicitOtherProvider = typeof input.model === 'string' && input.model.includes(':') && !explicitAccountModel
            ? input.model.slice(0, input.model.indexOf(':')) : undefined;
          const explicitOtherState = explicitOtherProvider ? status.providers.find(p => p.id === explicitOtherProvider) : undefined;
          const codexCircuit = this.codexCircuitStatus();
          const codexAgentAvailable = Boolean(status.agents.find(a => a.id === 'codex')?.available);
          const codexEnabled = gatewayConfig.providers.codex?.enabled !== false;
          const targetsPausedCodex = codexCircuit.open
            && codexEnabled
            && (model?.provider === 'codex'
              || explicitOtherProvider === 'codex'
              || (input.model === undefined && input.modality === 'image' && codexAgentAvailable && canAutoRouteCodex(gatewayConfig, validHost)));
          if (targetsPausedCodex) {
            failSubmit('CODEX_CIRCUIT_OPEN', 'provider_unavailable', this.codexCircuitMessage(codexCircuit), 'CODEX_IMAGE_CIRCUIT_OPEN');
          }
          const skippedCrossHostCodex = input.model === undefined
            && !model
            && input.modality === 'image'
            && codexEnabled
            && codexAgentAvailable
            && !canAutoRouteCodex(gatewayConfig, validHost);
          const unavailableMessage = skippedCrossHostCodex
            ? 'Selected model is unavailable; sign in to OpenDesign Plus, configure an available provider, or explicitly select codex:image-generation'
            : 'Selected model is unavailable; configure an available provider or choose a different model';
          const targetedAccount = model?.provider === 'account' || explicitAccountModel || (input.model === undefined && !model);
          if (targetedAccount && accountProvider) {
            if (accountProvider.mediaEntitlement === 'not-included') {
              failSubmit(
                'ACCOUNT_NOT_ENTITLED',
                'commercial_gate',
                unavailableMessage,
                'ACCOUNT_NOT_ENTITLED',
              );
            }
            if (!accountProvider.configured) {
              failSubmit(
                'ACCOUNT_SIGNED_OUT',
                'commercial_gate',
                unavailableMessage,
                'ACCOUNT_SIGNED_OUT',
              );
            }
          }
          const effectiveState = providerState ?? explicitOtherState;
          if (effectiveState?.verification === 'rejected') failSubmit('KEY_REJECTED', 'auth_credential', unavailableMessage);
          if (effectiveState && !effectiveState.configured) failSubmit('PROVIDER_NOT_CONFIGURED', 'provider_unavailable', unavailableMessage);
          failSubmit('MODEL_UNAVAILABLE', 'provider_unavailable', unavailableMessage);
        }
        if (model.provider === 'opendesign' && (await this.cloudContext()).identity !== cloudIdentity) failSubmit('CONFIG_CHANGED', 'config_changed', 'Cloud configuration changed; reload models before generating');
        if (compatibleModel) {
          const liveOrigin = await this.connections.baseUrl(compatibleModel.provider);
          const liveRevision = await this.connections.identity(compatibleModel.provider);
          const liveKey = (await this.credential(compatibleModel.provider)).key;
          const liveKeyHash = liveKey ? hash(liveKey) : undefined;
          const liveSavedKeyHash = await this.connections.keyHash(compatibleModel.provider);
          const liveModel = (await this.connections.mediaModels()).find(entry => entry.id === compatibleModel.id);
          const liveProviderAvailable = (await this.connections.states()).find(p => p.id === compatibleModel.provider)?.available;
          if (
            !liveProviderAvailable
            || !liveModel
            || liveModel.modality !== compatibleModel.modality
            || liveOrigin !== compatibleOrigin
            || liveRevision !== compatibleRevision
            || !liveKeyHash
            || liveKeyHash !== compatibleKeyHash
            || (liveSavedKeyHash && liveKeyHash !== liveSavedKeyHash)
            || JSON.stringify(liveModel.defaults ?? {}) !== JSON.stringify(compatibleModel.defaults ?? {})
          ) {
            failSubmit('CONFIG_CHANGED', 'config_changed', 'Provider or model configuration changed; reload models before generating');
          }
        }
        const referenceCount = (input.library?.references?.length ?? 0) + (input.referenceAsset ? 1 : 0);
        let resolvedParameters: Record<string, unknown>;
        try {
          resolvedParameters = resolveGenerationParameters(model, params, input.library?.references ?? Boolean(input.referenceAsset));
          validateGenerationOptions(model, resolvedParameters, referenceCount > 0, model.generationOptions);
          assertOpenDesignMediaRequestParameters(model, resolvedParameters, input.prompt);
        } catch (error) {
          rejection = { reason: 'OPTIONS_INVALID', category: 'client_validation' };
          if (error instanceof Error && !('code' in error && (error as { code?: unknown }).code)) {
            (error as Error & { code?: string }).code = 'OPTIONS_INVALID';
          }
          throw error;
        }
        // The project-direct referenceAsset route stays image-only.
        const referenceLimit = input.referenceAsset && input.modality !== 'image' ? 0 : modelReferenceLimit(model);
        if (referenceCount && model.provider === 'opendesign' && model.modality === 'image' && model.supportsImageReference === undefined) failSubmit('REFERENCE_UNSUPPORTED', 'reference_invalid', 'Image editing capability is unknown. Sync Cloud models before using references.');
        if (referenceCount && !referenceLimit) {
          const builtinByok = ['atlascloud', 'fal', 'wavespeed'].includes(model.provider);
          const message = builtinByok
            ? (input.modality === 'video'
                ? `Built-in ${providerLabels[model.provider]} adapter does not accept an input image via local asset references; pass a public image URL in parameters per the model schema, or choose an OpenDesign Account/Cloud video model.`
                : `Selected ${providerLabels[model.provider]} model does not support reference image uploads via local asset references; pass a public image URL in parameters per the model schema, or choose an OpenDesign Account/Cloud/Codex model.`)
            : (input.modality === 'video'
                ? 'This video model does not accept an input image. Choose a video model with maxInputImages, or remove the reference.'
                : input.referenceAsset
                  ? 'Selected model does not support reference image editing'
                  : 'This model does not support asset references. Choose an image model that supports editing, or remove the reference.');
          failSubmit('REFERENCE_UNSUPPORTED', 'reference_invalid', message);
        }
        if (referenceCount > referenceLimit) failSubmit('REFERENCE_LIMIT_EXCEEDED', 'reference_invalid', `This model accepts at most ${referenceLimit} input image${referenceLimit === 1 ? '' : 's'}`);
        if (input.modality === 'video' && input.library?.references?.length) {
          const videoRefs = input.library.references;
          const firstFrames = videoRefs.filter(item => item.role === 'first_frame').length;
          const lastFrames = videoRefs.filter(item => item.role === 'last_frame').length;
          const referenceImages = videoRefs.filter(item => item.role !== 'first_frame' && item.role !== 'last_frame').length;
          if (firstFrames > 1) failSubmit('REFERENCE_CONFLICT', 'reference_invalid', 'At most one first_frame image is allowed.');
          if (lastFrames > 1) failSubmit('REFERENCE_CONFLICT', 'reference_invalid', 'At most one last_frame image is allowed.');
          if (lastFrames > 0 && firstFrames === 0) failSubmit('REFERENCE_CONFLICT', 'reference_invalid', 'An end frame requires a first frame.');
          if ((firstFrames > 0 || lastFrames > 0) && referenceImages > 0) failSubmit('REFERENCE_CONFLICT', 'reference_invalid', 'First and end frames cannot be combined with reference images.');
          if (lastFrames > 0 && referenceLimit < 2) failSubmit('REFERENCE_UNSUPPORTED', 'reference_invalid', 'This video model supports only a first frame and does not accept an end frame.');
        }
        if (referenceCount && input.referenceAsset && input.library) failSubmit('REFERENCE_CONFLICT', 'reference_invalid', 'Choose library references or a project referenceAsset');
        if (model.provider === 'opendesign' && referenceCount && resolvedParameters.images !== undefined) failSubmit('REFERENCE_CONFLICT', 'reference_invalid', 'Choose pinned references or parameters.images for Cloud input');
        if (input.library) {
          try { await library.validateGeneration(input.library); }
          catch (error) { rejection = { reason: 'LIBRARY_INVALID', category: 'client_validation' }; throw error; }
        }
        if (input.library?.assetId) {
          let existingAsset: Awaited<ReturnType<AssetLibrary['get']>>;
          try { existingAsset = await library.get(input.library.assetId); }
          catch (error) { rejection = { reason: 'LIBRARY_INVALID', category: 'client_validation' }; throw error; }
          if (existingAsset.modality !== input.modality) failSubmit('LIBRARY_INVALID', 'client_validation', 'Asset versions must have the same media type');
        }
        const activeQueueDepth = jobs.filter(j => j.state === 'queued' || j.state === 'running').length;
        const queueLimit = this.maxQueueDepth();
        if (activeQueueDepth >= queueLimit) failSubmit('QUEUE_FULL', 'queue_full', `Generation queue is full (${queueLimit} jobs). Nothing was submitted or charged; check existing jobs and retry once a slot opens.`);
        const storedParameters = model.mode === 'text-to-speech' && typeof resolvedParameters.voice === 'string' && !params.voice
          ? { ...params, voice: resolvedParameters.voice }
          : params;
        const attemptId = randomUUID();
        const now = this.clockNow();
        const job: GenerationJob = { id: randomUUID(), saveToLibrary: true, ...(input.library ? { library: { ...input.library, createNew: !input.library.assetId, assetId: input.library.assetId ?? randomUUID() } } : { projectId }), state: 'queued', modality: input.modality, prompt: input.prompt.trim(), model,
          ...(model.provider === 'account' ? { providerOrigin: (await this.account.readLocalSessionState()).identity } : model.provider === 'opendesign' ? { providerOrigin: await this.cloudOrigin() }
            : compatibleModel ? { providerOrigin: compatibleOrigin } : {}),
          ...(compatibleModel ? { providerRevision: compatibleRevision } : {}),
          parameters: storedParameters,
          ...(input.capabilityId ?? input.library?.capabilityId ? { capabilityId: input.capabilityId ?? input.library?.capabilityId } : {}),
          ...(input.capabilityOptions ?? input.library?.capabilityOptions ? { capabilityOptions: input.capabilityOptions ?? input.library?.capabilityOptions } : {}),
          usage: input.usage, idempotencyKey: input.idempotencyKey, requestHash,
          createdAt: now, updatedAt: now, attemptCreatedAt: now, queuedSinceAt: now, queueWaitAccumMs: 0, phase: 'queued', assets: [],
          attemptKind: 'initial', telemetryRequestId: requestId, attemptId, attemptCount: 1, entrySurface,
          ...(model.provider === 'account' && resolvedAccountPlan ? { accountPlan: resolvedAccountPlan } : {}),
          ...(validHost ? { trackingHost: validHost } : {}) };
        const work = path.join(this.root, 'work', job.id);
        try {
          const sources: { asset?: { assetId: string; versionId: string; role?: 'first_frame' | 'last_frame' | 'reference' }; projectPath?: string }[] = input.referenceAsset ? [{ projectPath: input.referenceAsset }]
            : (input.library?.references ?? []).map(asset => ({ asset }));
          const openDesignUpload = ['account', 'opendesign'].includes(model.provider);
          const maxReferenceBytes = openDesignUpload ? OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES : LOCAL_ADAPTER_MAX_REFERENCE_BYTES;
          for (const [index, item] of sources.entries()) {
            let reference: Awaited<ReturnType<AssetLibrary['resolve']>> | undefined;
            let source: string;
            let info: Awaited<ReturnType<typeof lstat>>;
            try {
              reference = item.asset ? await library.resolve(item.asset) : undefined;
              source = reference?.filename ?? await this.store.safePath(item.projectPath!, this.store.projectDirectoryFor(projectId!));
              info = await lstat(source);
            } catch (error) {
              rejection = { reason: 'REFERENCE_UNREADABLE', category: 'reference_invalid' };
              throw error;
            }
            if (!info.isFile() || info.isSymbolicLink()) failSubmit('REFERENCE_UNREADABLE', 'reference_invalid', openDesignUpload ? 'Reference image must be a local file under 30 MiB' : 'Reference image must be a local file under 20 MB');
            if (info.size > maxReferenceBytes) failSubmit('REFERENCE_TOO_LARGE', 'reference_invalid', openDesignUpload ? OPEN_DESIGN_SOURCE_LIMIT_MESSAGE : 'Reference image must be a local file under 20 MB');
            const bytes = await readFile(source);
            let media: ReturnType<typeof mediaType>;
            try { media = mediaType(bytes, 'image'); } catch (error) { rejection = { reason: 'REFERENCE_INVALID_FORMAT', category: 'reference_invalid' }; throw error; }
            if (bytes.length > maxReferenceBytes) failSubmit('REFERENCE_TOO_LARGE', 'reference_invalid', openDesignUpload ? OPEN_DESIGN_SOURCE_LIMIT_MESSAGE : 'Reference image exceeds 20 MB');
            if (!['png', 'jpg', 'webp'].includes(media.extension)) failSubmit('REFERENCE_INVALID_FORMAT', 'reference_invalid', 'Use a PNG, JPEG or WebP reference image');
            if (reference && hash(bytes) !== reference.version.sha256) failSubmit('REFERENCE_UNREADABLE', 'reference_invalid', 'Reference asset bytes have changed');
            const snapshot = {
              path: item.projectPath ?? `asset:${item.asset!.assetId}/${item.asset!.versionId}`,
              sha256: hash(bytes),
              mimeType: media.mimeType,
              bytes: bytes.length,
              ...(item.asset?.role ? { role: item.asset.role } : {}),
            };
            (job.references ??= []).push(snapshot); job.reference ??= snapshot;
            await mkdir(work, { recursive: true, mode: 0o700 });
            await writeFile(path.join(work, referenceFile(index, media.mimeType)), bytes, { flag: 'wx', mode: 0o600 });
          }
          await this.saveJob(job);
          const subFields = generationTrackingFields(job);
          recordMediaGenerationSubmitted(this.options.tracking, {
            modality: job.modality,
            executorKind: 'gateway',
            providerKind: subFields.provider_kind,
            routeChannel: subFields.route_channel,
            modelProvider: subFields.model_provider,
            modelId: subFields.model_id,
            capabilityId: subFields.capability_id,
            entrySurface: subFields.entry_surface,
            destination: subFields.destination,
            generationMode: subFields.generation_mode,
            audioKind: subFields.audio_kind,
            referenceCount: subFields.reference_count,
            isEdit: subFields.is_edit,
            accountPlan: subFields.account_plan,
            parameters: job.parameters,
            requestId,
            jobId: job.id,
            attemptId,
            attemptNumber: 1,
            attemptKind: 'initial',
            hasIdempotencyKey,
            queueDepth: activeQueueDepth,
          }, jobTrackingHost(job));
          return job;
        } catch (error) { await rm(work, { recursive: true, force: true }); throw error; }
      });
    } catch (error) {
      const { reason, category } = rejection ?? classifyRejectionError(error);
      const modelMeta = resolvedModel
        ? providerTrackingMeta(resolvedModel, resolvedModel.provider === 'opendesign' ? resolvedCloudOrigin : undefined)
        : undefined;
      recordMediaGenerationRejected(this.options.tracking, {
        modality: input.modality,
        executorKind: 'gateway',
        requestId,
        hasIdempotencyKey,
        reason,
        category,
        entrySurface,
        destination,
        capabilityId: requestedCap,
        providerKind: modelMeta?.provider_kind,
        routeChannel: modelMeta?.route_channel,
        modelProvider: modelMeta?.model_provider,
        modelId: modelMeta?.model_id,
        generationMode: modelMeta?.generation_mode ?? requestedMode,
        audioKind: modelMeta?.audio_kind,
        referenceCount: rawRefCount,
        isEdit,
        accountPlan: resolvedModel?.provider === 'account' ? resolvedAccountPlan : undefined,
        parameters: input.parameters && typeof input.parameters === 'object' && !Array.isArray(input.parameters)
          ? input.parameters as Record<string, unknown> : undefined,
        cause: error,
      }, validHost);
      throw error;
    }
  }
  recordRetryRejection(job: GenerationJob, attemptKind: 'resume' | 'retry_save', error: unknown) {
    const fields = generationTrackingFields(job);
    const { reason, category } = classifyRejectionError(error);
    recordMediaGenerationRetryRejected(this.options.tracking, {
      modality: job.modality,
      executorKind: 'gateway',
      providerKind: fields.provider_kind,
      routeChannel: fields.route_channel,
      modelProvider: fields.model_provider,
      modelId: fields.model_id,
      capabilityId: fields.capability_id,
      entrySurface: fields.entry_surface,
      destination: fields.destination,
      generationMode: fields.generation_mode,
      audioKind: fields.audio_kind,
      referenceCount: fields.reference_count,
      isEdit: fields.is_edit,
      accountPlan: fields.account_plan,
      parameters: job.parameters,
      jobId: job.id,
      requestId: job.telemetryRequestId,
      attemptKind,
      reason,
      category,
    }, jobTrackingHost(job));
  }
  async resume(id: unknown, requestId: unknown) {
    if (typeof requestId !== 'string' || !/^[\w-]{1,100}$/.test(requestId)) {
      const err = new Error('A stable requestId is required');
      const job = await this.getJob(id).catch(() => undefined);
      if (job) this.recordRetryRejection(job, 'resume', err);
      throw err;
    }
    const peek = await this.getJob(id).catch(() => undefined);
    let recordedRejection = false;
    try {
      // Best-effort warm-up: finish any legacy account adoption (`adopt.lock`) and schedule pending revocations
      // before acquiring `workspace.lock`; authoritative credential/state checks happen inside the lock.
      if (peek?.model.provider === 'account') {
        await this.account.summary(false).catch(() => {});
      }
      return await this.store.lock(async () => {
        const job = await this.getJob(id);
        try {
          if (!(job.model.provider === 'opendesign' || accountResumableMedia(job)) || !job.remoteId || !/^[a-zA-Z0-9_-]{1,180}$/.test(job.remoteId)) throw new Error('Only an existing Cloud or account media task can be resumed');
          if (['queued', 'running', 'completed'].includes(job.state)) return job;
          if (!resumableJob(job)) throw new Error(job.savePending ? 'Use retry_save for retained local outputs' : 'This task cannot be resumed');
          if (job.projectId && !this.store.projectCatalog().projects.some(project => project.id === job.projectId)) throw new Error('Project not found');
          if (job.model.provider === 'account') {
            const localAccount = await this.account.readLocalSessionState();
            if (job.providerOrigin !== localAccount.identity) throw new Error('Account changed; the original task was not resumed');
            if (!localAccount.signedIn) throw new Error('Provider is no longer available');
          } else {
            if (job.providerOrigin !== await this.cloudOrigin()) throw new Error('Provider API origin changed; the original task was not resumed');
            await this.requireCloudCredentials();
          }
          const queueLimit = this.maxQueueDepth();
          if ((await this.listJobs()).filter(item => ['queued', 'running'].includes(item.state)).length >= queueLimit) throw new Error(`Generation queue is full (${queueLimit} jobs). This resume did not start; the original remote task is unchanged. Retry resume for job ${job.id} once a slot opens.`);
        } catch (error) {
          this.recordRetryRejection(job, 'resume', error);
          recordedRejection = true;
          throw error;
        }
        const now = this.clockNow();
        job.state = 'queued'; job.phase = 'resuming'; job.attemptKind = 'resume';
        job.attemptCount = (job.attemptCount ?? 1) + 1; job.attemptId = randomUUID(); job.attemptCreatedAt = now;
        job.queuedSinceAt = now; job.queueWaitAccumMs = 0;
        delete job.startedAt; delete job.workerPid; delete job.nextAttemptAt;
        job.updatedAt = now; delete job.error; delete job.errorCode; delete job.retryable;
        await this.saveJob(job);
        const retryFields = generationTrackingFields(job);
        recordMediaGenerationRetryStarted(this.options.tracking, {
          modality: job.modality,
          executorKind: 'gateway',
          providerKind: retryFields.provider_kind,
          routeChannel: retryFields.route_channel,
          modelProvider: retryFields.model_provider,
          modelId: retryFields.model_id,
          capabilityId: retryFields.capability_id,
          entrySurface: retryFields.entry_surface,
          destination: retryFields.destination,
          generationMode: retryFields.generation_mode,
          audioKind: retryFields.audio_kind,
          referenceCount: retryFields.reference_count,
          isEdit: retryFields.is_edit,
          accountPlan: retryFields.account_plan,
          parameters: job.parameters,
          jobId: job.id,
          requestId: job.telemetryRequestId,
          attemptId: job.attemptId,
          attemptNumber: job.attemptCount,
          attemptKind: 'resume',
          previousErrorCode: job.lastErrorCode,
          previousFailurePhase: job.lastFailurePhase,
        }, jobTrackingHost(job));
        return job;
      });
    } catch (error) {
      if (!recordedRejection && peek) {
        this.recordRetryRejection(peek, 'resume', error);
      }
      throw error;
    }
  }
  async cancel(id: unknown, options?: CancelTrackingOptions) {
    const job = await this.store.lock(async () => {
      const job = await this.getJob(id);
      // A queued recovery has no worker for this attempt; its PID may belong to a prior attempt.
      if (job.state === 'queued') delete job.workerPid;
      if (job.state === 'queued' || job.state === 'running') {
        const phaseBeforeCancel = normalizeCancelPhase(job.phase);
        const liveTimings = job.state === 'running' ? this.active.get(job.id)?.snapshotTimings?.() : undefined;
        const attemptBusyRequeues = !job.attemptKind || job.attemptKind === 'initial' ? (job.busyRequeueCount ?? 0) : 0;
        const reconnectedCount = (liveTimings?.reconnectedCount ?? 0) + attemptBusyRequeues;
        const now = this.clockNow();
        job.state = 'cancelled'; job.phase = 'cancelled'; delete job.nextAttemptAt; delete job.queuedSinceAt; job.updatedAt = now;
        await this.saveResult(job, {
          ...liveTimings,
          ...(reconnectedCount ? { reconnectedCount } : {}),
          failurePhase: 'cancelled',
          phaseBeforeCancel,
          lastActivePhase: phaseBeforeCancel,
          cancelSource: options?.source ?? 'unknown',
          cancelWaitMs: clampMs(now - (job.attemptCreatedAt ?? job.createdAt)),
        });
      }
      return job;
    });
    const worker = this.active.get(job.id);
    worker?.controller.abort();
    if (job.state === 'cancelled' && !job.savePending && !worker && !alive(job.workerPid)) await rm(path.join(this.root, 'work', job.id), { recursive: true, force: true });
    return job;
  }
  private async savedOutputs(job: GenerationJob): Promise<SavedOutput[]> {
    try {
      const files = JSON.parse(await readFile(path.join(this.root, 'work', job.id, 'outputs.json'), 'utf8'));
      if (!Array.isArray(files) || !files.length || files.some((file, index) => !file
        || !new RegExp(`^assets/generated/${job.id}-${index + 1}\\.[a-z0-9]+$`).test(file.path)
        || !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.bytes) || file.bytes <= 0 || file.bytes > MAX_ASSET_BYTES
        || typeof file.mimeType !== 'string' || !file.mimeType.startsWith(job.modality + '/'))) throw new Error(saveUnavailable);
      return files;
    } catch (error) {
      if (error instanceof SyntaxError || ['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code!)) throw new Error(saveUnavailable);
      throw error;
    }
  }
  private async prepareOutput(library: AssetLibrary, file: SavedOutput, dir: string) {
    let snapshot: Awaited<ReturnType<AssetLibrary['prepare']>> | undefined;
    const source = path.join(dir, path.basename(file.path));
    try {
      snapshot = await library.prepare(await this.store.safePath(path.basename(file.path), dir), { retryScope: 'retry_save' });
      if (snapshot.sha256 !== file.sha256 || snapshot.bytes !== file.bytes || snapshot.media.mimeType !== file.mimeType) throw new Error(saveUnavailable);
      return snapshot;
    } catch (error) {
      if (snapshot) await rm(snapshot.file, { force: true });
      if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code!) && (error as NodeJS.ErrnoException & { path?: string }).path === source
        || error instanceof Error && /not readable|could not be decoded|Unsupported media type|Asset must be a file|符号链接/.test(error.message)) throw new Error(saveUnavailable);
      throw error;
    }
  }
  async retrySave(id: unknown) {
    const original = await this.getJob(id);
    if (['completed', 'queued', 'running'].includes(original.state)) return original;
    try {
      const library = new AssetLibrary(this.store);
      for (const file of await this.savedOutputs(original)) {
        const snapshot = await this.prepareOutput(library, file, path.join(this.root, 'work', original.id));
        await rm(snapshot.file, { force: true });
      }
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('SAVE_NOT_AVAILABLE:')) {
        this.recordRetryRejection(original, 'retry_save', error);
        throw error;
      }
      return this.store.lock(async () => {
        const job = await this.getJob(id);
        if (['completed', 'queued', 'running'].includes(job.state)) return job;
        // Cancellation is final for this route: report that nothing was saved, but keep the job cancelled.
        if (job.state === 'cancelled') {
          this.recordRetryRejection(job, 'retry_save', error);
          throw error;
        }
        const alreadyFailed = job.state === 'failed';
        // Keep Cloud-terminal provenance before the error text is replaced.
        if (legacyRemoteTerminal(job)) job.remoteTerminal = true;
        job.state = 'failed'; job.phase = 'save_unavailable'; job.savePending = false; job.error = error.message; job.updatedAt = Date.now();
        if (alreadyFailed) {
          await this.saveJob(job);
          this.recordRetryRejection(job, 'retry_save', error);
        } else {
          await this.saveResult(job, { cause: error, failurePhase: 'save_unavailable' });
        }
        throw error;
      });
    }
    return this.store.lock(async () => {
      const job = await this.getJob(id);
      if (['completed', 'queued', 'running'].includes(job.state)) return job;
      const now = this.clockNow();
      job.savePending = true; job.state = 'queued'; job.phase = 'saving'; job.attemptKind = 'retry_save';
      job.attemptCount = (job.attemptCount ?? 1) + 1; job.attemptId = randomUUID(); job.attemptCreatedAt = now;
      job.queuedSinceAt = now; job.queueWaitAccumMs = 0;
      delete job.startedAt; delete job.workerPid; delete job.nextAttemptAt;
      job.updatedAt = now; delete job.error; delete job.errorCode; delete job.retryable;
      await this.saveJob(job);
      const retryFields = generationTrackingFields(job);
      recordMediaGenerationRetryStarted(this.options.tracking, {
        modality: job.modality,
        executorKind: 'gateway',
        providerKind: retryFields.provider_kind,
        routeChannel: retryFields.route_channel,
        modelProvider: retryFields.model_provider,
        modelId: retryFields.model_id,
        capabilityId: retryFields.capability_id,
        entrySurface: retryFields.entry_surface,
        destination: retryFields.destination,
        generationMode: retryFields.generation_mode,
        audioKind: retryFields.audio_kind,
        referenceCount: retryFields.reference_count,
        isEdit: retryFields.is_edit,
        accountPlan: retryFields.account_plan,
        parameters: job.parameters,
        jobId: job.id,
        requestId: job.telemetryRequestId,
        attemptId: job.attemptId,
        attemptNumber: job.attemptCount,
        attemptKind: 'retry_save',
        previousErrorCode: job.lastErrorCode,
        previousFailurePhase: job.lastFailurePhase,
      }, jobTrackingHost(job));
      return job;
    });
  }
  async tick() {
    if (this.ticking || this.closed) return;
    this.ticking = true;
    const runTick = (async () => {
      try {
        if (this.closed) return;
        if (!(await this.listJobs()).some(job => job.state === 'queued' || job.state === 'running' && !alive(job.workerPid))) return;
        if (this.closed) return;
        const { claimed, earliestWakeAt } = await this.store.lock(async () => {
          if (this.closed) return { claimed: [] as GenerationJob[], earliestWakeAt: undefined as number | undefined };
          const jobs = await this.listJobs();
          for (const job of jobs.filter(j => j.state === 'running' && !alive(j.workerPid))) {
            const lastActivePhase = normalizeCancelPhase(job.phase);
            const attemptBusyRequeues = !job.attemptKind || job.attemptKind === 'initial' ? (job.busyRequeueCount ?? 0) : 0;
            job.savePending = !!job.savePending || await lstat(path.join(this.root, 'work', job.id, 'outputs.json')).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
            job.state = 'failed'; job.phase = job.savePending ? 'save_failed' : 'interrupted'; job.error = job.savePending ? 'Saving was interrupted. Local outputs are retained; retry_save saves them without another model request.' : 'Worker stopped; request was not automatically resubmitted. Check provider history before retrying.'; if (resumableJob(job) && job.model.provider === 'opendesign') job.error += ' Check the original Cloud task with action=resume without paying again.'; job.updatedAt = this.clockNow();
            await this.saveResult(job, {
              failurePhase: job.savePending ? 'saving' : 'interrupted',
              lastActivePhase,
              ...(attemptBusyRequeues ? { reconnectedCount: attemptBusyRequeues } : {}),
            });
            if (!job.savePending && !(job.model.provider === 'account' && resumableJob(job))) await rm(path.join(this.root, 'work', job.id), { recursive: true, force: true });
          }
          if (this.closed) return { claimed: [] as GenerationJob[], earliestWakeAt: undefined as number | undefined };
          const now = this.clockNow();
          const codexCircuit = this.codexCircuitStatus(now);
          if (codexCircuit.open) {
            await this.failQueuedCodexJobsLocked(codexCircuit, jobs);
          }
          const running = jobs.filter(j => j.state === 'running');
          const maxTotal = Math.max(1, Math.min(20, this.options.maxConcurrentJobs ?? DEFAULT_MAX_CONCURRENT_JOBS));
          const maxOther = Math.min(maxTotal, DEFAULT_MAX_CONCURRENT_OTHER_JOBS);
          let totalSlots = Math.max(0, maxTotal - running.length);
          let otherSlots = Math.max(0, maxOther - running.filter(j => !isOpenDesignConcurrencyProvider(j.model.provider)).length);
          let runningAccount = running.filter(j => j.model.provider === 'account').length;
          const runningByLane = new Map<string, number>();
          for (const job of running) {
            const lane = jobLane(job);
            runningByLane.set(lane, (runningByLane.get(lane) ?? 0) + 1);
          }
          // Group queued jobs by (provider, modality) lane in FIFO order and schedule across
          // least-loaded ready lanes so a burst in one modality never starves other modalities.
          const laneBuckets = new Map<string, GenerationJob[]>();
          let earliestWakeAt: number | undefined;
          const noteWake = (at: number) => {
            if (earliestWakeAt === undefined || at < earliestWakeAt) earliestWakeAt = at;
          };
          for (const job of jobs.filter(j => j.state === 'queued' && !this.active.has(j.id)).reverse()) {
            if (typeof job.nextAttemptAt === 'number' && job.nextAttemptAt > now) {
              noteWake(job.nextAttemptAt);
              continue;
            }
            const lane = jobLane(job);
            const bucket = laneBuckets.get(lane);
            if (bucket) bucket.push(job);
            else laneBuckets.set(lane, [job]);
          }
          const next: GenerationJob[] = [];
          while (totalSlots > 0) {
            let chosenLane: string | undefined;
            let chosenRunning = Infinity;
            let chosenCreatedAt = Infinity;
            for (const [lane, bucket] of laneBuckets) {
              if (!bucket.length) continue;
              const candidate = bucket[0];
              const isOpenDesign = isOpenDesignConcurrencyProvider(candidate.model.provider);
              if (!isOpenDesign && otherSlots <= 0) continue;
              const accountCap = candidate.model.provider === 'account' ? this.accountConcurrencyCap(candidate) : undefined;
              if (accountCap !== undefined && runningAccount >= accountCap) continue;
              const throttle = this.getActiveLaneThrottle(lane, now);
              if (throttle && throttle.cooldownUntil > now) {
                noteWake(throttle.cooldownUntil);
                continue;
              }
              const defaultCap = accountCap ?? (isOpenDesign ? maxTotal : maxOther);
              const laneCap = throttle ? Math.min(throttle.maxConcurrent, defaultCap) : defaultCap;
              const inLane = runningByLane.get(lane) ?? 0;
              if (inLane >= laneCap) continue;
              if (inLane < chosenRunning || (inLane === chosenRunning && candidate.createdAt < chosenCreatedAt)) {
                chosenLane = lane;
                chosenRunning = inLane;
                chosenCreatedAt = candidate.createdAt;
              }
            }
            if (!chosenLane) break;
            const job = laneBuckets.get(chosenLane)!.shift()!;
            next.push(job);
            totalSlots--;
            if (!isOpenDesignConcurrencyProvider(job.model.provider)) otherSlots--;
            if (job.model.provider === 'account') runningAccount++;
            runningByLane.set(chosenLane, (runningByLane.get(chosenLane) ?? 0) + 1);
          }
          if (this.closed) return { claimed: [] as GenerationJob[], earliestWakeAt: undefined as number | undefined };
          for (const job of next) {
            const claimNow = this.clockNow();
            const queuedFrom = job.queuedSinceAt ?? job.attemptCreatedAt ?? job.createdAt;
            job.queueWaitAccumMs = (job.queueWaitAccumMs ?? 0) + Math.max(0, claimNow - queuedFrom);
            delete job.queuedSinceAt;
            job.state = 'running';
            job.phase = 'starting';
            job.startedAt = claimNow;
            job.updatedAt = claimNow;
            job.workerPid = process.pid;
            delete job.nextAttemptAt;
            await this.saveJob(job);
          }
          return { claimed: next, earliestWakeAt };
        });
        if (!this.closed && earliestWakeAt !== undefined) this.scheduleRetryTick(earliestWakeAt);
        for (const job of claimed) {
          const controller = new AbortController();
          const claimSeq = ++this.claimSeq;
          const entry: { controller: AbortController; done: Promise<void>; snapshotTimings?: () => LiveTimings; provider: ProviderId; lane: string; claimSeq: number } = {
            controller,
            done: Promise.resolve(),
            provider: job.model.provider,
            lane: jobLane(job),
            claimSeq,
          };
          this.active.set(job.id, entry);
          let requeuedAt: number | undefined;
          entry.done = this.run(job, controller, entry, claimSeq).then(wakeAt => {
            requeuedAt = wakeAt;
          }, () => {
            // A storage failure must not become an unhandled rejection or retry a paid request.
            console.error(`Model gateway could not persist job ${job.id}; check local data storage`);
          }).finally(() => {
            this.active.delete(job.id);
            if (!this.closed && requeuedAt !== undefined) this.scheduleRetryTick(requeuedAt);
          });
        }
      } finally {
        this.ticking = false;
        this.tickPromise = undefined;
      }
    })();
    this.tickPromise = runTick;
    return runTick;
  }
  private async run(job: GenerationJob, controller: AbortController, activeEntry?: { snapshotTimings?: () => LiveTimings }, claimSeq = 0): Promise<number | undefined> {
    const dir = path.join(this.root, 'work', job.id);
    let key = '';
    let jobCloudIdentity: string | undefined;
    let codexDispatchGeneration: number | undefined;
    let remoteAttemptStartedAt: number | undefined;
    let retained = !!job.savePending;
    let requeuedAt: number | undefined;
    const priorErrorCode = job.attemptKind && job.attemptKind !== 'initial' ? job.lastErrorCode : undefined;
    const priorFailurePhase = job.attemptKind && job.attemptKind !== 'initial' ? job.lastFailurePhase : undefined;
    const stages = createStageTimingTracker(retained ? 'saving' : 'precheck');
    if (activeEntry) {
      activeEntry.snapshotTimings = () => stages.snapshot();
    }
    const jobTimeoutMs = resolveModalityTimeoutMs(job.modality, this.options);
    const timeoutError = Object.assign(
      new Error(`Generation timed out after ${Math.round(jobTimeoutMs / 1000)}s (${job.modality})`),
      { code: 'GENERATION_TIMED_OUT' as const, upstreamCode: 'timeout', retryable: false },
    );
    const downloadTimeoutError = Object.assign(
      new Error(`Download timed out after ${Math.round(jobTimeoutMs / 1000)}s (${job.modality})`),
      { code: 'GENERATION_TIMED_OUT' as const, upstreamCode: 'timeout', retryable: false },
    );
    let timeout = setTimeout(() => controller.abort(timeoutError), jobTimeoutMs);
    let downloadBudgetReset = false;
    const resetTimeoutForDownload = () => {
      if (downloadBudgetReset || controller.signal.aborted) return;
      downloadBudgetReset = true;
      clearTimeout(timeout);
      timeout = setTimeout(() => controller.abort(downloadTimeoutError), jobTimeoutMs);
    };
    let checking = false;
    let cancelPollFailures = 0;
    const cancelPoll = setInterval(() => {
      if (checking) return; checking = true;
      void this.getJob(job.id).then(
        latest => {
          cancelPollFailures = 0;
          if (latest.state === 'cancelled') controller.abort();
        },
        error => {
          const missing = error instanceof Error && error.message === 'Generation job not found';
          cancelPollFailures++;
          if (missing || cancelPollFailures >= 5) {
            controller.abort(new Error('Worker interrupted: cancel status poll failed', { cause: error }));
          }
        },
      ).finally(() => { checking = false; });
    }, 500);
    const verifyDispatchLocked = async (): Promise<{ key: string; cloudIdentity?: string }> => {
      if (job.model.provider === 'opendesign') {
        const ctx = await this.requireCloudCredentials();
        if (job.providerOrigin !== ctx.baseUrl) throw new Error('Provider API origin changed; the queued task was not submitted');
        return { key: ctx.key, cloudIdentity: ctx.identity };
      }
      if (job.model.provider !== 'account' && !isGatewayProvider(job.model.provider)) {
        const available = (await this.connections.states()).find(p => p.id === job.model.provider)?.available;
        const liveKey = (await this.credential(job.model.provider)).key;
        const savedKeyHash = await this.connections.keyHash(job.model.provider);
        const baseUrl = await this.connections.baseUrl(job.model.provider);
        const revision = await this.connections.identity(job.model.provider);
        const models = await this.connections.mediaModels();
        if (!available || !liveKey) throw new Error('Provider is no longer available');
        if (job.providerOrigin !== baseUrl) throw new Error('Provider API origin changed; the queued task was not submitted');
        const liveKeyHash = hash(liveKey);
        if (
          (savedKeyHash && liveKeyHash !== savedKeyHash)
          || job.providerRevision !== revision
          || !models.some(model => model.id === job.model.id && model.modality === job.modality)
        ) {
          throw new Error('Provider or model configuration changed; the queued task was not submitted');
        }
        return { key: liveKey };
      }
      if (isMediaProvider(job.model.provider)) {
        const cred = await this.credential(job.model.provider);
        const saved = (await this.connections.gatewayConfig()).providers[job.model.provider] ?? {};
        const rejected = Boolean(cred.key && saved.keyHash === hash(cred.key) && saved.verification === 'rejected');
        if (!cred.key || saved.enabled === false || rejected) throw new Error('Provider is no longer available');
        return { key: cred.key };
      }
      if (job.model.provider === 'codex') {
        const enabled = (await this.connections.gatewayConfig()).providers.codex?.enabled !== false;
        if (!enabled) throw new Error('Provider is no longer available');
        const circuit = this.codexCircuitStatus();
        if (circuit.open) throw this.codexCircuitError(circuit);
        return { key: '' };
      }
      return { key: (await this.credential(job.model.provider)).key };
    };
    const progress = async (phase: string, remoteId?: string, download?: GenerationJob['download']) => {
      if (phase === 'downloading') resetTimeoutForDownload();
      const now = Date.now();
      await this.store.lock(async () => {
        const current = await this.getJob(job.id);
        if (current.state !== 'running') { controller.abort(); return; }
        // Re-verify provider availability and bound credentials atomically inside the final pre-request lock
        // so a disable or rotation completing before progress('submitting'|'uploading') (or codex 'generating')
        // aborts before the adapter issues its first outbound request.
        if (!current.remoteId && !remoteId && (phase === 'submitting' || phase === 'uploading' || (job.model.provider === 'codex' && phase === 'generating'))) {
          const verified = await verifyDispatchLocked();
          if (verified.key !== key) throw new Error('Provider or model configuration changed; the queued task was not submitted');
        }
        current.phase = phase; delete current.queueReason; if (remoteId) { current.remoteId = remoteId; job.remoteId = remoteId; } if (download) current.download = download;
        if (phase === 'remote_failed') current.remoteTerminal = true;
        current.updatedAt = now; await this.saveJob(current);
      });
      stages.markStage(phase, {
        isAgentProvider: job.model.provider === 'codex',
        remoteId: remoteId ?? job.remoteId,
        now,
      });
    };
    try {
      retained ||= await lstat(path.join(dir, 'outputs.json')).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
      let files = retained ? await this.savedOutputs(job) : null;
      if (!files) {
        stages.setActiveStage('precheck');
        let codexPrecheckProbed = false;
        const assertProviderAvailable = async () => {
          if (job.projectId && !this.store.projectCatalog().projects.some(project => project.id === job.projectId)) throw new Error('Project not found');
          if (job.model.provider === 'codex') {
            const circuit = this.codexCircuitStatus();
            if (circuit.open) throw this.codexCircuitError(circuit);
          }
          const cacheTimeBeforeStatus = this.agentCache?.time ?? 0;
          const provider = (await this.status()).providers.find(p => p.id === job.model.provider);
          let providerAvailable = Boolean(provider?.available);
          // For queued Codex jobs, if status() returned a cached negative hit (not a fresh
          // cold-start probe that just completed), force at most one fresh probe per job
          // (coalesced by startAgentDetection and rate-limited across doomed queue drains)
          // so transient unavailability or a just-completed login does not fast-fail queued jobs.
          if (!providerAvailable && job.model.provider === 'codex' && provider?.enabled !== false) {
            const circuit = this.codexCircuitStatus();
            if (circuit.open) throw this.codexCircuitError(circuit);
            const statusRanFreshProbe = (this.agentCache?.time ?? 0) > cacheTimeBeforeStatus;
            const now = Date.now();
            if (statusRanFreshProbe) {
              const refreshedCodex = this.agentCache?.agents.find(agent => agent.id === 'codex');
              providerAvailable = Boolean(refreshedCodex?.available);
              if (!providerAvailable) {
                this.lastCodexPrecheckNegativeAt = this.agentCache?.time ?? now;
              }
            } else if (!codexPrecheckProbed && now - this.lastCodexPrecheckNegativeAt >= CODEX_PRECHECK_NEGATIVE_COOLDOWN_MS) {
              codexPrecheckProbed = true;
              const freshCodex = (await this.agents(true, { preserveCircuit: true })).find(agent => agent.id === 'codex');
              providerAvailable = Boolean(freshCodex?.available);
              if (!providerAvailable) {
                this.lastCodexPrecheckNegativeAt = this.agentCache?.time ?? Date.now();
              }
            }
          }
          if (!providerAvailable) {
            if (job.model.provider === 'account') {
              throw new Error('OpenDesign account sign-in was rejected or signed out; sign in again');
            }
            throw new Error('Provider is no longer available');
          }
        };
        await assertProviderAvailable();
        if (job.model.provider !== 'account' && !isGatewayProvider(job.model.provider) && job.modality === 'audio') {
          const effectiveParams = { ...job.model.defaults, ...job.parameters };
          if (typeof effectiveParams.voice !== 'string' || !effectiveParams.voice.trim()) {
            throw withErrorMeta(new Error('Choose a voice in parameters.voice'), { upstreamCode: 'invalid_request', errorSource: 'local' });
          }
        }
        if (modalityRequiresMediaRuntime(job.modality)) {
          await requireLibraryMediaRuntime({
            signal: controller.signal,
            waitForPreparationMs: this.options.mediaRuntimeWaitMs ?? DEFAULT_MEDIA_RUNTIME_WAIT_MS,
            retryScope: 'new_request',
          });
        }
        controller.signal.throwIfAborted();
        // Always re-verify provider availability right at the submission boundary (closes wait-window disable races).
        await assertProviderAvailable();
        controller.signal.throwIfAborted();
        await mkdir(dir, { recursive: true, mode: 0o700 });
        // Validate provider availability, credentials, saved keyHash, origin, revision, and model modality
        // atomically under store.lock after status(), runtime probe, and mkdir (and re-verified inside
        // progress('submitting'|'uploading'|codex 'generating') immediately before the first outbound request).
        const dispatch = await this.store.lock(() => verifyDispatchLocked());
        key = dispatch.key;
        if (dispatch.cloudIdentity !== undefined) jobCloudIdentity = dispatch.cloudIdentity;
        if (job.model.provider === 'codex') codexDispatchGeneration = this.codexCircuitGeneration;
        let buffers: Buffer[];
        const inputs = (job.references ?? (job.reference ? [job.reference] : [])).map((item, index) => ({
          file: path.join(dir, referenceFile(index, item.mimeType)),
          mimeType: item.mimeType,
          bytes: item.bytes,
          ...(item.role ? { role: item.role } : {}),
        }));
        const reference = inputs[0]?.file;
        const willUploadReferences = !job.remoteId && inputs.length > 0 && job.modality !== 'audio'
          && (job.model.provider === 'opendesign' || job.model.provider === 'account');
        stages.setActiveStage(job.model.provider === 'codex'
          ? 'generating'
          : job.remoteId ? 'polling' : willUploadReferences ? 'uploading' : 'submitting');
        if (!willUploadReferences) stages.startRemoteDirect();
        remoteAttemptStartedAt = this.clockNow();
        const keepResult = async (data: Record<string, unknown>, remoteTerminal = false) => {
          if (!data || Object.getPrototypeOf(data) !== Object.prototype || JSON.stringify(data).length > 2_000_000) return;
          const redact = (value: unknown): unknown => typeof value === 'string' ? key ? value.replaceAll(key, '[redacted]') : value
            : Array.isArray(value) ? value.map(redact) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, item]) => [key ? name.replaceAll(key, '[redacted]') : name, redact(item)])) : value;
          const clean = redact(data) as Record<string, unknown>;
          if (JSON.stringify(clean).length > 2_000_000) return;
          await this.store.lock(async () => { const current = await this.getJob(job.id); if (current.state !== 'running') return; current.result = clean; if (remoteTerminal) current.remoteTerminal = true; current.updatedAt = Date.now(); await this.saveJob(current); });
        };
        if (job.model.provider === 'account') {
          buffers = await this.account.generate(job, dir, controller.signal, progress, reference, inputs, keepResult);
        } else if (job.model.provider === 'codex') {
          await progress('generating');
          const imageOptions = { ...job.model.defaults, ...job.parameters };
          buffers = [await (this.options.codex ?? generateCodexImage)(job.prompt + (Object.keys(imageOptions).length ? '\nImage options: ' + JSON.stringify(imageOptions) : ''), dir, controller.signal, reference)];
          this.resetCodexCircuit();
        } else {
          const adapter = isMediaProvider(job.model.provider) ? providerAdapters[job.model.provider] : compatibleProvider;
          const urls = await adapter.generate(job, { key, baseUrl: job.providerOrigin, fetcher: this.options.fetcher ?? fetch, signal: controller.signal, progress, pollMs: this.options.pollMs, references: inputs, result: keepResult });
          await this.connections.verifyKey(job.model.provider, key, 'verified', job.providerOrigin);
          await progress('downloading');
          buffers = [];
          for (const url of urls) buffers.push(Buffer.isBuffer(url) ? url : await retryRead(() => (this.options.download ?? downloadMedia)(url, controller.signal), controller.signal, 5, () => progress('reconnecting'), () => progress('downloading')));
        }
        stages.markStage('decoding');
        files = [];
        if (!buffers.length) throw new Error('Provider returned no media');
        for (const [i, rawBytes] of buffers.entries()) {
          // TODO(OPEND-5839): remove once AMR /api/v1/media/images/edits forwards `background: "transparent"`.
          const bytes = await ensureTransparentBackgroundFallback(job, rawBytes);
          const media = mediaType(bytes, job.modality), filename = `${job.id}-${i + 1}.${media.extension}`;
          // This path has no committed output manifest. Replace a prior worker's unfinished result,
          // while keeping the separately verified image download and checkpoint available for recovery.
          await rm(path.join(dir, filename), { force: true });
          await writeFile(path.join(dir, filename), bytes, { flag: 'wx', mode: 0o600 });
          files.push({ path: `assets/generated/${filename}`, mimeType: media.mimeType, bytes: bytes.length, sha256: hash(bytes) });
        }
        await atomic(path.join(dir, 'outputs.json'), files);
        retained = true;
      }
      stages.markStage('saving');
      await this.store.lock(async () => {
        const current = await this.getJob(job.id); current.savePending = true;
        if (current.state === 'running') current.phase = 'saving';
        current.updatedAt = Date.now(); await this.saveJob(current);
      });
      controller.signal.throwIfAborted();
      const library = new AssetLibrary(this.store);
      const prepared: Awaited<ReturnType<AssetLibrary['prepare']>>[] = [];
      try {
        for (const file of files) prepared.push(await this.prepareOutput(library, file, dir));
        await this.store.lock(async () => {
          const current = await this.getJob(job.id); if (current.state !== 'running') return;
          current.libraryAssets = [];
          for (const [index, file] of files.entries()) {
            controller.signal.throwIfAborted();
            const digest = hash(`${job.id}:${index}`);
            const targetId = job.library && (!index || !job.library.createNew) ? job.library.assetId : `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
            const existing = await library.get(targetId).catch(error => { if (error.message !== 'ASSET_NOT_FOUND') throw error; return undefined; });
            const asset = await library.addLocked(prepared[index], { assetId: existing?.id, createId: targetId,
              name: job.library?.title || (job.modality === 'audio' ? audioAssetTitle(job.prompt) : job.prompt.replace(/\s+/g, ' ').trim().slice(0, 80)), expectedModality: job.modality,
              version: { source: 'generated', prompt: job.prompt, model: job.model.id, parameters: job.parameters,
                ...(job.capabilityId ?? job.library?.capabilityId ? { capabilityId: job.capabilityId ?? job.library?.capabilityId } : {}),
                ...(job.capabilityOptions ?? job.library?.capabilityOptions ? { capabilityOptions: job.capabilityOptions ?? job.library?.capabilityOptions } : {}),
                references: job.library?.references ?? [],
                ...(job.modality === 'audio' ? { audioKind: classifyAudioKind(job.model.id, job.model.mode, 'generated', `${job.model.modelId} ${job.model.label}`, job.model.audioKind) } : {}),
                parentVersionId: job.library?.parentVersionId, jobId: job.id, requestId: `${job.id}-${index}`, requestHash: file.sha256, conversationId: job.library?.conversationId, result: current.result } });
            const version = asset.versions.find(v => v.requestId === `${job.id}-${index}`)!;
            current.libraryAssets.push({ assetId: asset.id, versionId: version.id });
            current.updatedAt = Date.now(); await this.saveJob(current);
          }
          if (job.projectId) {
            if (!this.store.projectCatalog().projects.some(p => p.id === job.projectId)) throw new Error('Target project no longer exists; outputs remain in the asset library');
            for (const [index, file] of files.entries()) {
              controller.signal.throwIfAborted();
              const target = await this.store.safePath(file.path, this.store.projectDirectoryFor(job.projectId));
              await mkdir(path.dirname(target), { recursive: true });
              const snapshot = path.join(dir, `project-${randomUUID()}`);
              try {
                const { filename } = await library.resolve(current.libraryAssets[index], true);
                await copyFile(filename, snapshot);
                await installProjectOutputFile(snapshot, target, { bytes: file.bytes, sha256: file.sha256 });
              } finally { await rm(snapshot, { force: true }); }
              current.assets[index] = { path: file.path, mimeType: file.mimeType, bytes: file.bytes };
            }
          }
          const doneAt = this.clockNow();
          const finalTimings = stages.finish(doneAt);
          const totalOutputBytes = files.reduce((sum, f) => sum + f.bytes, 0);
          const attemptBusyRequeues = !current.attemptKind || current.attemptKind === 'initial' ? (current.busyRequeueCount ?? 0) : 0;
          const reconnectedCount = (finalTimings.reconnectedCount ?? 0) + attemptBusyRequeues;
          current.state = 'completed'; current.phase = 'completed'; current.savePending = false; delete current.error; delete current.retryable; delete current.nextAttemptAt; delete current.queuedSinceAt; delete current.queueReason; current.updatedAt = doneAt;
          await this.saveResult(current, {
            ...finalTimings,
            ...(reconnectedCount ? { reconnectedCount } : {}),
            totalOutputBytes,
            previousErrorCode: priorErrorCode,
            previousFailurePhase: priorFailurePhase,
          });
          this.recordLaneSuccess(job, claimSeq);
          retained = false;
        });
      } finally { await Promise.all(prepared.map(file => rm(file.file, { force: true }))); }
    } catch (error) {
      // Snapshot abort state immediately before awaiting verifyKey / lock so a later gateway.close()
      // cannot overwrite a job that already timed out or failed with an upstream HTTP error.
      const abortedAtCatch = controller.signal.aborted;
      const abortReason = controller.signal.reason;
      // Only mark an API key rejected on confirmed API credential rejections (HTTP 401 or explicit 403 unauthorized) —
      // never on CDN/content download 403, presigned storage PUT 403, model/plan entitlement 403, or empty/unknown 403.
      if (
        error instanceof ProviderError
        && error.errorSource !== 'download'
        && error.errorSource !== 'storage'
        && (error.status === 401 || (error.status === 403 && extractUpstreamErrorCode(error) === 'unauthorized'))
      ) {
        await this.connections.verifyKey(job.model.provider, key, 'rejected', job.providerOrigin);
      }
      // If official AMR confirms the model itself is unknown/unavailable (not e.g. edits unsupported),
      // evict it from the local cache scoped to this job's exact credential/account identity.
      if (
        !abortedAtCatch
        && (error as { status?: number; invalidReason?: string; errorSource?: string })?.status === 400
        && (error as { errorSource?: string })?.errorSource !== 'local'
        && extractUpstreamErrorCode(error) === 'invalid_request'
        && (error as { invalidReason?: string })?.invalidReason === 'model_unavailable'
      ) {
        if (job.model.provider === 'opendesign' && job.providerOrigin === productionApi && jobCloudIdentity) {
          await this.invalidateCloudCatalogModel(job.model.id, jobCloudIdentity).catch(() => {});
        } else if (job.model.provider === 'account') {
          const removed = await this.account.invalidateMediaModel(job.model.modelId, job.providerOrigin).catch(() => false);
          if (removed) this.catalogRevision++;
        }
      }
      await this.store.lock(async () => {
        const current = await this.getJob(job.id); if (current.state !== 'running') return;
        const now = this.clockNow();
        const busy = this.classifyBusyFailure(job, error, current);
        const cooldownUntil = busy.isBusy && !abortedAtCatch
          ? this.recordLaneBackpressure(job, claimSeq, busy.retryAfterMs, now)
          : undefined;
        const maxWindowMs = this.maxBusyRequeueWindowMs();
        // Account for THIS job's own remote server-busy attempt duration plus the scheduled backoff delay,
        // excluding local precheck/runtime warmup and local queue wait spent behind unrelated earlier jobs
        // on a throttled lane, and verify the projected total stays strictly within maxWindowMs.
        const attemptRunMs = remoteAttemptStartedAt !== undefined ? Math.max(0, now - remoteAttemptStartedAt) : 0;
        const plannedDelayMs = cooldownUntil !== undefined ? Math.max(0, cooldownUntil - now) : 0;
        const projectedBusyBudgetMs = (current.busyRequeueBudgetMs ?? 0) + attemptRunMs + plannedDelayMs;
        const withinBusyWindow = maxWindowMs > 0 && projectedBusyBudgetMs <= maxWindowMs;
        // Safe bounded auto-requeue ONLY for confirmed OpenDesign/Account rate-limit or
        // server-busy rejections where no unconfirmed paid work could be duplicated.
        if (
          busy.canRequeue
          && cooldownUntil !== undefined
          && !this.closed
          && !abortedAtCatch
          && !retained
          && (current.busyRequeueCount ?? 0) < this.maxBusyRequeues()
          && withinBusyWindow
        ) {
          current.state = 'queued';
          current.phase = 'queued_busy';
          current.queueReason = busy.queueReason ?? 'server_busy';
          const planCap = job.model.provider === 'account' && current.queueReason === 'concurrency_limit'
            ? this.reportedAccountConcurrencyLimit(current)
            : undefined;
          if (planCap !== undefined) {
            current.concurrencyLimit = planCap;
          } else {
            delete current.concurrencyLimit;
          }
          current.busyRequeueCount = (current.busyRequeueCount ?? 0) + 1;
          current.busyRequeueStartedAt ??= now;
          current.busyRequeueBudgetMs = projectedBusyBudgetMs;
          current.queuedSinceAt = now;
          current.nextAttemptAt = cooldownUntil;
          delete current.startedAt;
          delete current.workerPid;
          delete current.error;
          delete current.errorCode;
          delete current.retryable;
          if (busy.kind === 'remote_terminal_busy') {
            delete current.remoteId;
            delete current.remoteTerminal;
            delete current.result;
            current.submitIdempotencyKey = randomUUID();
          }
          current.updatedAt = now;
          await this.saveJob(current);
          requeuedAt = cooldownUntil;
          return;
        }
        const failedAt = this.clockNow();
        const finalTimings = stages.finish(failedAt);
        const unavailable = error instanceof Error && error.message.startsWith('SAVE_NOT_AVAILABLE:');
        const cause = abortedAtCatch && abortReason instanceof Error ? abortReason : error;
        const timedOutByWorker = abortedAtCatch
          && abortReason instanceof Error
          && (abortReason as { code?: unknown }).code === 'GENERATION_TIMED_OUT';
        const timedOut = timedOutByWorker
          || (cause instanceof Error && (cause as { code?: unknown }).code === 'GENERATION_TIMED_OUT');
        const interruptedByShutdown = (abortedAtCatch && abortReason instanceof Error && /^Worker (stopped|interrupted)\b/i.test(abortReason.message))
          || (error instanceof Error && /^Worker (stopped|interrupted)\b/i.test(error.message));
        current.state = 'failed';
        current.phase = unavailable ? 'save_unavailable' : retained ? 'save_failed' : interruptedByShutdown ? 'interrupted' : 'failed';
        current.savePending = retained && !unavailable;
        if (timedOut) {
          // Keep live remote Cloud/account tasks resumable so callers can re-attach without paying again;
          // only non-resumable timed-out jobs without retained local outputs mark retryable=false.
          if (resumableJob({ ...current, retryable: undefined })) {
            delete current.retryable;
          } else {
            current.retryable = Boolean(current.savePending);
          }
        } else if (typeof (cause as { retryable?: unknown })?.retryable === 'boolean') {
          current.retryable = (cause as { retryable: boolean }).retryable;
        } else {
          delete current.retryable;
        }
        delete current.nextAttemptAt;
        delete current.queuedSinceAt;
        current.updatedAt = failedAt;
        const failurePhase: MediaGenerationFailurePhase = unavailable
          ? 'save_unavailable'
          : interruptedByShutdown
            ? 'interrupted'
            : retained || stages.activeStage === 'saving'
              ? 'saving'
              : stages.activeStage === 'remote_task' || current.remoteTerminal
                ? 'remote_task'
                : stages.activeStage;
        const timeoutPhaseLabel = failurePhase === 'saving'
          ? 'Saving'
          : abortReason === downloadTimeoutError
            ? 'Download'
            : 'Generation';
        let message = timedOutByWorker
          ? `${timeoutPhaseLabel} timed out after ${Math.round(jobTimeoutMs / 1000)}s (${job.modality}); no automatic retry was made`
          : abortedAtCatch
            ? 'Generation stopped or timed out; no automatic retry was made'
            : error instanceof Error
              ? error.message
              : 'Generation failed';
        if (key) message = message.replaceAll(key, '[redacted]');
        if (resumableJob(current) && current.model.provider === 'opendesign') message += ' Check the original Cloud task with action=resume without paying again.';
        current.error = message.slice(0, 500);
        const attemptBusyRequeues = !current.attemptKind || current.attemptKind === 'initial' ? (current.busyRequeueCount ?? 0) : 0;
        const reconnectedCount = (finalTimings.reconnectedCount ?? 0) + attemptBusyRequeues;
        await this.saveResult(current, {
          cause,
          ...(timedOut ? { structuredErrorCode: 'GENERATION_TIMED_OUT' } : {}),
          failurePhase,
          ...finalTimings,
          ...(reconnectedCount ? { reconnectedCount } : {}),
          previousErrorCode: priorErrorCode,
          previousFailurePhase: priorFailurePhase,
        });
        if (
          current.model.provider === 'codex'
          && !interruptedByShutdown
          && !retained
          && current.attemptKind !== 'retry_save'
          && failurePhase !== 'saving'
          && failurePhase !== 'save_unavailable'
        ) {
          const openedCircuit = this.recordCodexFailure(cause, failurePhase, codexDispatchGeneration);
          if (openedCircuit) {
            await this.failQueuedCodexJobsLocked(openedCircuit);
          }
        }
      });
    } finally {
      clearTimeout(timeout); clearInterval(cancelPoll);
      const current = await this.getJob(job.id);
      const keepDownload = current.model.provider === 'account' && (current.modality === 'image' || current.modality === 'audio') && resumableJob(current);
      if (!retained && !keepDownload && current.state !== 'queued') await rm(dir, { recursive: true, force: true });
    }
    return requeuedAt;
  }
  async close() {
    this.closed = true;
    this.closing.abort();
    if (this.retryTickTimer) {
      clearTimeout(this.retryTickTimer);
      this.retryTickTimer = undefined;
      this.retryTickTargetAt = undefined;
    }
    this.account.close();
    // Wait for any in-flight tick() to finish claiming or exiting before aborting active workers,
    // so no worker can start after close() resolves.
    if (this.tickPromise) await this.tickPromise.catch(() => {});
    const shutdownError = new Error('Worker stopped: gateway closed');
    for (const task of this.active.values()) task.controller.abort(shutdownError);
    await Promise.allSettled([...this.active.values()].map(task => task.done));
    if (this.cloudReads.size > 0) {
      let drainTimer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled([...this.cloudReads.values()]),
        new Promise<void>(resolve => {
          drainTimer = setTimeout(resolve, 1_000);
          drainTimer.unref?.();
        }),
      ]);
      if (drainTimer) clearTimeout(drainTimer);
    }
  }
}
const gateways = new WeakMap<WorkspaceStore, ModelGateway>();
export function gatewayFor(store: WorkspaceStore, tracking?: OmTracking) {
  store = store.workspaceStore ?? store;
  let gateway = gateways.get(store);
  if (!gateway) {
    gateway = new ModelGateway(store, { tracking });
    gateways.set(store, gateway);
  } else if (tracking) {
    gateway.options.tracking = tracking;
  }
  return gateway;
}
