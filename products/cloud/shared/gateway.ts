import type { SignupGrantState } from './signup-grant.ts';
import type { AssetReference, AssetReferenceRole, LibraryGeneration } from './asset-library.ts';
import type { ModelAudioKind } from './audio-kind.ts';
import type { GenerationOptions } from './generation-options.ts';
import { openDesignImageReferenceCap } from './opendesign-models.ts';
import type {
  MediaGenerationAccountPlan,
  MediaGenerationEntrySurface,
  MediaGenerationErrorCode,
  MediaGenerationFailurePhase,
} from '../tracking/tool-fields.ts';
/** Public contract shared by the model gateway, MCP and Studio. Never contains credentials. */
export const modalities = ['image', 'video', 'audio'] as const;
export type Modality = typeof modalities[number];
export { mediaProviders } from './builtin-providers.ts';
/** Built-in media IDs and service-registered compatible connections share one route identity. */
export type ProviderId = string;
export type MediaModalityLimit = {
  max_file_bytes?: number;
  allowed_mime_types?: string[];
};
export type MediaModelLimits = {
  max_file_bytes?: number;
  allowed_mime_types?: string[];
  max_prompt_length?: number;
  motion_max_prompt_length?: number;
  by_modality?: Partial<Record<'image' | 'video' | 'audio', MediaModalityLimit>>;
};
export type Model = {
  id: string; provider: ProviderId; modelId: string; label: string; modality: Modality;
  source: 'builtin' | 'live' | 'custom'; mode: string;
  /** Scoped AMR image catalog access. A grant row has no ordinary funding route. */
  imageAccess?: 'catalog' | 'grant';
  /** Provider-published audio domain (`speech` | `music` | `sfx`) when known from catalog metadata. */
  audioKind?: ModelAudioKind;
  defaults?: Record<string, unknown>; description?: string;
  /** Provider-published routing tags (e.g. `fast`, `budget`, `high_quality`, `multi_reference`, `1080p`, `long_duration`). */
  recommendedCapabilities?: string[];
  /** Cloud: true/false is explicit provider evidence; absent means editing capability is unknown. */
  supportsImageReference?: boolean;
  /** Available only for a reference request pinned to an active signup grant. */
  supportsSignupGrantReference?: boolean;
  /** Most input images the provider accepts: edit references for images, a first frame for video. */
  maxInputImages?: number;
  /** Provider-published native options (durations, resolutions, ratios, quality, sizes) shown during discovery. */
  nativeOptions?: Record<string, unknown>;
  /** Optional model input limits (prompt length, upload byte cap, allowed MIME types). */
  limits?: MediaModelLimits;
  /** Maintained, provider-native controls, shared by Studio and MCP discovery. */
  generationOptions?: GenerationOptions;
};
export type Agent = { id: string; label: string; installed: boolean; authenticated: boolean;
  imageGeneration: boolean; available: boolean; reason: string;
  /** True when local CLI status detection timed out under load instead of reporting a definitive unavailable state. */
  probeTimedOut?: boolean };
/** Advisory hints for signed-in accounts only; absent for signed-out or expired sessions. */
export type AccountMediaEntitlement = {
  mediaEntitlement: 'included' | 'not-included' | 'unknown';
  plan?: string;
  hasBalance?: boolean;
  /** True when post-debt spendable wallet cash (excluding signup-grant-only credit) is positive (ODC-144). */
  hasWalletBalance?: boolean;
  imageResolutionLimits?: import('./image-resolution-cap.ts').ImageResolutionLimits;
  /** Scoped live model IDs, including paid routes and limited grant access. Listing does not imply free usage. */
  entitledModelIds?: string[];
  /** Subset of the live image catalog that requires an active signup grant. */
  signupGrantOnlyModelIds?: string[];
  /** Advisory status of the current workspace's AMR signup gift (no balance amounts). */
  signupGrantState?: SignupGrantState;
  signupGrantExpiresAt?: string;
  signupGrantCoversLite?: boolean;
};
export type ProviderState = { id: ProviderId; label: string; enabled: boolean; configured: boolean;
  available: boolean; credentialSource: 'stored' | 'environment' | 'local-agent' | 'account' | 'none';
  verification: 'unverified' | 'verified' | 'rejected'; reason: string; checkedAt?: number; baseUrl?: string } & Partial<AccountMediaEntitlement>;
export type GatewayStatus = { providers: ProviderState[]; agents: Agent[];
  routes: Partial<Record<Modality, string>>;
  capabilities: { modality: Modality; available: boolean; modelIds: string[]; selectedModelId?: string }[];
  consoleUrl?: string };
export type GenerateInput = { modality: Modality; prompt: string; model?: string;
  mode?: string;
  projectId?: string; parameters?: Record<string, unknown>; idempotencyKey?: string;
  capabilityId?: string; capabilityOptions?: Record<string, unknown>;
  /** Workspace assets can be generated without creating or selecting a film project. */
  library?: LibraryGeneration;
  /** Project-relative input image. Supported only by explicitly capable adapters. */
  referenceAsset?: string;
  /** Reserved for editor consumers. Recorded only; does not silently edit a composition. */
  usage?: { compositionId?: string; elementId?: string; property?: string } };
export type GeneratedAsset = { path: string; mimeType: string; bytes: number; available?: boolean };
export type GenerationJob = { id: string; projectId?: string; library?: LibraryGeneration & { assetId: string; createNew?: boolean }; libraryAssets?: { assetId: string; versionId: string }[]; state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  imageReferences?: (AssetReference & { isVideo?: boolean })[];
  /** New generation results also belong to the local workspace library. */
  saveToLibrary?: boolean;
  /** Existing outputs are eligible for retry_save without another generation. */
  savePending?: boolean;
  providerOrigin?: string;
  providerRevision?: string;
  modality: Modality; prompt: string; model: Model; parameters: Record<string, unknown>;
  capabilityId?: string; capabilityOptions?: Record<string, unknown>;
  usage?: GenerateInput['usage']; idempotencyKey?: string; requestHash: string;
  reference?: { path: string; sha256: string; mimeType: string; bytes: number; role?: AssetReferenceRole };
  /** Every snapshotted input image in submission order; `reference` remains the first one for older readers. */
  references?: { path: string; sha256: string; mimeType: string; bytes: number; role?: AssetReferenceRole }[];
  /** Provider result metadata kept with the job, such as speech timestamps. */
  result?: Record<string, unknown>;
  /** Cloud confirmed failure/cancellation; polling cannot recover this task. */
  remoteTerminal?: boolean;
  /** Earliest timestamp (ms) when a cooled-down queued job may be claimed again. */
  nextAttemptAt?: number;
  /** Number of automatic bounded requeues after confirmed server-busy / rate-limit rejections. */
  busyRequeueCount?: number;
  /** Structured reason why a job is currently waiting in `queued` / `queued_busy`. */
  queueReason?: 'concurrency_limit' | 'server_busy';
  /** Effective plan/account concurrency cap observed when the job entered concurrency queueing. */
  concurrencyLimit?: number;
  /** Timestamp (ms) when the current bounded busy-requeue window started. */
  busyRequeueStartedAt?: number;
  /** Cumulative busy-attempt execution + backoff delay (ms) consumed by this job's own server-busy retries (excludes local queue wait behind other jobs). */
  busyRequeueBudgetMs?: number;
  /** Timestamp (ms) when the current queued interval started (for accurate multi-requeue queue_wait_ms telemetry). */
  queuedSinceAt?: number;
  /** Accumulated pure queued wait duration (ms) across claims in the current attempt. */
  queueWaitAccumMs?: number;
  /** Rotated submission idempotency key used after a confirmed retryable terminal remote task so AMR creates a fresh task while X-OpenMotion-Job-Id stays job.id. */
  submitIdempotencyKey?: string;
  /** Original account image transfer; signed URLs and credentials are never persisted. */
  download?: { assetId: string; receivedBytes: number; totalBytes: number };
  createdAt: number; updatedAt: number; startedAt?: number; workerPid?: number;
  phase: string; error?: string; errorCode?: string; retryable?: boolean; remoteId?: string; assets: GeneratedAsset[];
  /** Internal telemetry metadata; never contains credentials, prompts or user content. */
  attemptKind?: 'initial' | 'resume' | 'retry_save';
  telemetryRequestId?: string;
  attemptId?: string;
  attemptCount?: number;
  attemptCreatedAt?: number;
  entrySurface?: MediaGenerationEntrySurface;
  accountPlan?: MediaGenerationAccountPlan;
  lastErrorCode?: MediaGenerationErrorCode;
  lastFailurePhase?: MediaGenerationFailurePhase;
  trackingHost?: { host_agent: string; host_agent_source: string; mcp_client_name?: string; mcp_client_version?: string } };

/**
 * True when a Free-plan unified OpenDesign gateway provider is unlocked for pay-as-you-go
 * media generation via positive spendable wallet balance (ODC-144 / OPEND-8625).
 */
export function hasFreeWalletMediaAccess(
  provider: (Pick<ProviderState, 'id' | 'available'> & Partial<Pick<ProviderState, 'credentialSource' | 'plan' | 'mediaEntitlement' | 'hasWalletBalance'>>) | undefined,
): boolean {
  if (!provider?.available) return false;
  if (provider.id !== 'opendesign' || provider.credentialSource !== 'environment') return false;
  if (provider.mediaEntitlement !== 'not-included') return false;
  return provider.plan?.trim().toLowerCase() === 'free' && provider.hasWalletBalance === true;
}

type RunnableModel = Pick<Model, 'id' | 'provider'> & Partial<Pick<Model, 'source' | 'modality' | 'imageAccess'>>;
type RunnableProvider = Pick<ProviderState, 'id' | 'available' | 'mediaEntitlement' | 'entitledModelIds'>
  & Partial<Pick<ProviderState, 'hasWalletBalance' | 'plan' | 'credentialSource' | 'signupGrantState' | 'signupGrantExpiresAt' | 'signupGrantOnlyModelIds'>>;

export function requiresImageSignupGrant(model: RunnableModel, provider: RunnableProvider): boolean {
  if (model.imageAccess === 'grant') return true;
  if (provider.signupGrantOnlyModelIds) return provider.signupGrantOnlyModelIds.includes(model.id);
  // Older status payloads listed scoped grants without separate funding metadata.
  return !hasFreeWalletMediaAccess(provider) && model.imageAccess !== 'catalog' && provider.mediaEntitlement === 'not-included'
    && provider.plan !== 'go' && provider.signupGrantState !== undefined && Boolean(provider.entitledModelIds?.includes(model.id));
}

export function isModelRunnableOnProvider(model: RunnableModel, providers: readonly RunnableProvider[]): boolean {
  const provider = providers.find(item => item.id === model.provider);
  if (!provider?.available) return false;
  const hosted = model.provider === 'opendesign' && provider.credentialSource === 'environment';
  // A local OpenDesign BYOK credential can also come from the environment.
  if ((model.modality === 'image' || model.imageAccess || provider.signupGrantOnlyModelIds?.includes(model.id))
    && hosted && provider.mediaEntitlement !== undefined) {
    if (model.source !== 'live') return false;
    const grantOnly = requiresImageSignupGrant(model, provider);
    const legacyIncluded = !provider.signupGrantOnlyModelIds && !grantOnly
      && (provider.mediaEntitlement === 'included' || hasFreeWalletMediaAccess(provider));
    if (!legacyIncluded && !provider.entitledModelIds?.includes(model.id)) return false;
    if (!grantOnly) return true;
    return provider.signupGrantState === 'active'
      && (provider.signupGrantExpiresAt === undefined || Date.parse(provider.signupGrantExpiresAt) > Date.now());
  }
  // Go's scoped list can include paid video and audio. Never authorize a same-ID preview.
  if (hosted && provider.plan === 'go' && model.modality !== 'image') {
    return model.source === 'live' && Boolean(provider.entitledModelIds?.includes(model.id));
  }
  if (hasFreeWalletMediaAccess(provider)) return model.source === 'live';
  const accountBilled = model.provider === 'account' || hosted;
  if (!accountBilled || provider.mediaEntitlement !== 'not-included') return true;
  return Boolean(provider.entitledModelIds?.includes(model.id));
}
/** Effective adapter input contract, shared by service validation and existing Studio controls. */
export function modelReferenceLimit(model: Model): number {
  if (model.modality === 'image' && model.supportsImageReference) {
    if (model.maxInputImages === 0 || model.nativeOptions?.max_input_images === 0) return 0;
    if (model.provider === 'codex') return 1;
    const cap = ['opendesign', 'account'].includes(model.provider) ? openDesignImageReferenceCap(model.modelId) : undefined;
    // Earlier Cloud syncs persisted a synthetic maxInputImages: 1 when nativeOptions omitted max_input_images.
    const syntheticCloudFallback = model.provider === 'opendesign' && model.maxInputImages === 1
      && Boolean(model.nativeOptions) && !(Number.isInteger(model.nativeOptions?.max_input_images) && (model.nativeOptions!.max_input_images as number) > 0);
    const declared = syntheticCloudFallback ? undefined : model.maxInputImages;
    // OpenDesign catalogues without an explicit max_input_images fall back to the registry default (unknown models stay at 1).
    // Explicit server-published limits always win so backend upgrades take effect without a client release.
    return declared ?? cap ?? 1;
  }
  if (model.modality === 'video') {
    if (['opendesign', 'account'].includes(model.provider)) {
      const nativeMax = Number.isInteger(model.nativeOptions?.max_input_images) && (model.nativeOptions!.max_input_images as number) > 0
        ? model.nativeOptions!.max_input_images as number
        : undefined;
      return Math.max(model.maxInputImages ?? 0, nativeMax ?? 0);
    }
    return Math.min(model.maxInputImages ?? 0, 1);
  }
  return 0;
}
/** True when an account media job supports resuming an existing remote task. */
export function accountResumableMedia(job: GenerationJob): boolean {
  return job.model.provider === 'account' && ['image', 'video', 'audio'].includes(job.modality);
}

/** Stable input rejections can also arrive without HTTP status on a terminal task. */
export const MEDIA_VALIDATION_CODES: ReadonlySet<string> = new Set([
  'invalid_request', 'string_too_long', 'string_too_short', 'prompt_too_long', 'validation_error',
  'validation_failed', 'schema_validation_failed', 'request_validation_error', 'unprocessable_entity', 'http_422',
]);

// A generic wrapper must not hide a 422. Specific policy, quota and uncertain
// outcome codes keep their own handling even on an unexpected HTTP status.
export function isMediaValidation422(status?: number, code?: string): boolean {
  return status === 422 && (!code || [
    'provider_error', 'upstream_error', 'remote_task_failed', 'invalid_request',
    'invalid_parameters', 'invalid_parameter', 'invalid_input', 'invalid_argument',
    'invalid_prompt', 'missing_prompt', 'bad_request',
  ].includes(code));
}

export const AUDIO_SAVE_PENDING_MESSAGE =
  'Original task checked. The result is ready but could not be saved. Retry saving.';
export const SETTLED_AUDIO_MESSAGE =
  'The original task has ended without a confirmed audio result. Generate again to create a new request.';

/** A failed audio task can be settled even when the provider cannot confirm its output. */
export function settledCloudAudio(job: {
  model: Pick<Model, 'provider'>;
  state: string; modality: unknown; errorCode?: string | null; result?: unknown; savePending?: boolean;
}): boolean {
  if (job.model.provider !== 'opendesign' || job.modality !== 'audio' || job.savePending || (job.state !== 'failed' && job.state !== 'cancelled')) return false;
  const error = (job.result as { error?: { code?: unknown } } | undefined)?.error;
  return (job.errorCode ?? error?.code) === 'audio_outcome_unknown';
}

/** Local eligibility; the service additionally rechecks project, origin and credentials. */
export function resumableJob(job: GenerationJob): boolean {
  return (job.model.provider === 'opendesign' || accountResumableMedia(job))
    && typeof job.remoteId === 'string' && /^[a-zA-Z0-9_-]{1,180}$/.test(job.remoteId)
    && job.state === 'failed' && !job.savePending && !job.remoteTerminal
    && !settledCloudAudio(job)
    && !confirmedRemoteTerminal(job)
    && job.retryable !== false
    && !legacyRemoteTerminal(job);
}
function confirmedRemoteTerminal(job: GenerationJob): boolean {
  const err = job.result && typeof job.result === 'object' && !Array.isArray(job.result)
    ? (job.result as { error?: unknown }).error
    : undefined;
  return Boolean(err && typeof err === 'object' && !Array.isArray(err) && (err as { outcomeUnknown?: unknown }).outcomeUnknown === false);
}
/** Earlier adapters recorded a Cloud-confirmed failure/cancellation only in the error message. */
export function legacyRemoteTerminal(job: GenerationJob): boolean {
  return /^OpenDesign Cloud task (failed|cancelled)\b|^Account media task failed[.:]/.test(job.error ?? '');
}
