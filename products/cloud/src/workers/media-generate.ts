import { generationThumbnails } from './generation-thumbnails.ts';
import { preserveReferenceDimensions } from '../services/vela-reference.ts';
import { generationFailureDetails, isLibraryLimit, persistedGenerationRejection, type TerminalMediaJobError } from './media-job-failure.ts';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { and, eq, isNull, or } from 'drizzle-orm';
import { MAX_MEDIA_BYTES, ProviderError, mediaType } from '../../gateway/network.ts';
import type { AssetReference } from '../../shared/asset-library.ts';
import { AUDIO_SAVE_PENDING_MESSAGE } from '../../shared/gateway.ts';
import { normalizeClientApp, normalizeStudio, normalizeWorkType, normalizeWorkspaceType, sanitizeV2EntityId, sanitizeV2UpstreamErrorCode } from '../../tracking/v2/contract.ts';
import type { V2FailureCategory, V2GenerationFailureCode, V2GenerationFailureStage, V2Modality } from '../../tracking/v2/enums.ts';
import { mediaSubmissionFailure } from '../../tracking/v2/media-failure.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { defaultVisibilityForWorkspace } from '../auth/resource-visibility.ts';
import {
  GatewayError,
  hasSpendableWalletBalance,
  isFundedFreeWorkspace,
  type GatewayTaskOutput,
  type GatewayTaskPollResult,
  type GatewayUploadedInput,
} from '../services/model-gateway.ts';
import {
  clearMediaBalanceCircuit,
  isWalletInsufficientBalanceCode,
  tripMediaBalanceCircuit,
  type MediaBalanceCircuitRedis,
} from '../services/media-balance-circuit.ts';
import type { McpRecoveryReporter } from '../services/mcp-recovery-reporter.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { JobProgressEvent } from '../contracts/events.ts';
import { readRetrySaveRequestId, type MediaGenerateJobName, type MediaGeneratePayloadMap } from '../contracts/jobs.ts';
import type { StoragePort } from '../contracts/storage.ts';
import {
  applyWorkspaceBlobRefDeltas,
  normalizeBlobRefDeltas,
  registerUnreferencedWorkspaceBlobs,
  withBlobGcRetry,
  type BlobRefDelta,
} from '../db/cas.ts';
import type { Database, DbExecutor } from '../db/client.ts';
import { DEFAULT_LIBRARY_QUOTA_SETTINGS } from '../services/library-quota-config.ts';
import { hasLibraryCopyReservation, lockWorkspaceLibraryQuota, refreshLibraryCopyReservation, refreshWorkerQuotaReservation, resolveWorkerLibraryQuotaLimit, settleLibraryQuotaReservation, type LibraryQuotaGuard } from '../services/library-quota-ledger.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { workspaces } from '../db/schema/auth.ts';
import { assets, assetVersions, type AssetModality } from '../db/schema/blobs-assets.ts';
import { jobs } from '../db/schema/jobs.ts';
import { extractRejectedField, sanitizeLogErrorMessage, type Logger } from '../infra/logger.ts';
import { currentProductId } from '../../shared/product-identity.ts';
import {
  normalizeProductLabel,
  recordMediaAssetPersist,
  recordMediaSavePendingRetry,
} from '../observability/metrics.ts';
import { cancelChannel, jobChannel, type RedisEventBus } from '../infra/redis.ts';
import { workspaceBlobKey } from '../infra/storage.ts';
import type { ThumbnailFormat } from '../services/image-thumbnail.ts';
import { MAX_RECEIPT_RECOVERIES, saveSubmissionCheckpoint } from './media-submission-checkpoint.ts';
import {
  deterministicUuid,
  isShelfFileBytesLimit,
  locationColumns,
  readLibraryBuffer,
  SHELF_MAX_FILE_BYTES,
  uploadLocalFileToWorkspaceBlob,
  type LibraryFileLocation,
  type LibraryFileStore,
} from '../services/shelf-asset-store.ts';
import { commitLocalFileToLibrary } from '../services/shelf-library-shards.ts';
import {
  claimOrTakeOverMediaJob,
  markMediaInFlight,
  isLegacyMcpJob,
  parseMediaGenerationInput,
  tryCooperativeMediaBusyRequeue,
  yieldCooperativeMediaPoll,
  type ParsedGenerationInput,
} from './media-claim-lifecycle.ts';
import type { GatewayCallContext, PlatformModelGateway } from './media-worker-gateway.ts';
import {
  computeCloudPerReferenceBudget,
  prepareCloudMediaReferenceForUpload,
} from './media-reference-upload.ts';
import { jobSubmissionInput, preflightJobReferences } from './media-job-submission.ts';
import { classifyMediaGenerationFailure, mediaFailureDetails, type MediaFailureContext } from './media-generate-failure.ts';
import {
  defaultGenerateThumbnailBuffer,
  normalizeSdrPngFileIfApplicable,
  probeMediaFile,
  type ProbedMediaInfo,
} from './media-ingest.ts';
import {
  createMediaDownloadSemaphore,
  DEFAULT_BALANCE_CIRCUIT_TTL_MS,
  DEFAULT_CONCURRENCY_COOLDOWN_MS,
  DEFAULT_CONCURRENCY_PROBE_TTL_MS,
  DEFAULT_COOPERATIVE_POLL_INTERVAL_MS,
  DEFAULT_MEDIA_DOWNLOAD_CONCURRENCY,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_STALE_CLAIM_TIMEOUT_MS,
  isMediaJobCancelledError,
  MediaJobCancelledError,
  resolveCloudMediaPollTimeoutMs,
  type BalanceCircuitBlock,
  type MediaDownloadSemaphore,
  type MediaQueueCoordinationStore,
} from './media-queue-coordination.ts';
import {
  buildSavePendingRetryJobId,
  buildSavePendingRetryMatchWhere,
  classifyBalanceCircuitTrigger,
  classifyPreSubmitBusyError,
  classifyRemoteTerminalBusyError,
  isExpiredCachedReferenceSubmitError,
  resolveRunningCapPerWorkspace,
  type CloudBusyClassification,
  type ExpectedSavePendingRetryMatch,
} from './media-queue-policy.ts';
import {
  attemptSavePendingRetryRequeue,
  cleanupUncommittedShelfLocations,
  ensurePersistedSavePendingRetryDelivery,
} from './media-save-pending.ts';
export { buildSavePendingRetryJobId };
export { classifyMediaGenerationFailure } from './media-generate-failure.ts';
export {
  CLOUD_MEDIA_MODALITY_POLL_TIMEOUT_MS,
  createMediaDownloadSemaphore,
  DEFAULT_MEDIA_DOWNLOAD_CONCURRENCY,
  InMemoryMediaQueueCoordinationStore,
  RedisMediaQueueCoordinationStore,
  resolveCloudMediaPollTimeoutMs,
  type BalanceCircuitBlock,
  type MediaDownloadSemaphore,
  type MediaQueueCoordinationStore,
} from './media-queue-coordination.ts';
export type { GatewayCallContext, GatewaySubmitInput, PlatformModelGateway } from './media-worker-gateway.ts';
export type { GatewayTaskOutput, GatewayTaskPollResult, GatewayUploadedInput } from '../services/model-gateway.ts';
export interface MediaGenerateDeps {
  readonly db: Database;
  readonly storage: StoragePort;
  readonly eventBus: Pick<RedisEventBus, 'publish' | 'subscribe'>;
  readonly logger: Logger;
  readonly workerId: string;
  readonly gateway: PlatformModelGateway;
  readonly libraryQuota?: LibraryQuotaGuard;
  readonly libraryQuotaHardBlockEnabled?: boolean;
  readonly libraryQuotaReservationTtlSec?: number;
  readonly libraryQuotaLimitBytes?: number;
  readonly libraryQuotaFailOpen?: boolean;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly balanceCircuitRedis?: MediaBalanceCircuitRedis;
  readonly mcpRecovery?: McpRecoveryReporter;
  readonly pollIntervalMs?: number;
  readonly maxPollMs?: number;
  readonly tmpBaseDir?: string;
  readonly probeMedia?: (filePath: string, modality: AssetModality) => Promise<ProbedMediaInfo>;
  readonly generateThumbnailBuffer?: (
    filePath: string,
    media: ProbedMediaInfo,
    options: { width: number; format?: ThumbnailFormat },
  ) => Promise<Buffer | null>;
  readonly library?: LibraryFileStore | null;
  readonly applyBlobDeltas?: typeof applyWorkspaceBlobRefDeltas;
  readonly registerUnreferencedBlobs?: typeof registerUnreferencedWorkspaceBlobs;
  readonly delayJob?: (delayMs: number) => Promise<void>;
  readonly promoteToInFlightPriority?: () => Promise<void>;
  readonly coordination?: MediaQueueCoordinationStore;
  readonly downloadSemaphore?: MediaDownloadSemaphore;
  readonly staleClaimTimeoutMs?: number;
  readonly maxConcurrencyQueueWindowMs?: number;
  readonly concurrencyCooldownMs?: number;
  readonly balanceCircuitTtlMs?: number;
  /**
   * Schedules a delayed `retry_save_generation` job for automatic background `savePending`
   * persistence recovery without re-invoking upstream generation. Falls back to `delayJob`
   * when omitted.
   */
  readonly scheduleSavePendingRetry?: (params: {
    jobId: string;
    workspaceId: string;
    saveRetryCount: number;
    saveRetryCycle?: number;
    saveRetryToken?: string;
    delayMs: number;
    claimToken: string;
  }) => Promise<void>;
  readonly savePendingRetryDelaysMs?: readonly number[];
  readonly product?: string;
  readonly surface?: string;
  readonly maxBusyRequeues?: number;
  readonly maxBusyQueueWindowMs?: number;
  readonly videoBusyQueueWindowMs?: number;
  readonly maxRunningPerWorkspace?: number;
  readonly busyBaseDelayMs?: number;
  readonly jitterUnit?: () => number;
}
const defaultProcessDownloadSemaphore = createMediaDownloadSemaphore(DEFAULT_MEDIA_DOWNLOAD_CONCURRENCY);
const MAX_TRANSIENT_POLL_ERRORS = 5;
const MAX_UNKNOWN_VIDEO_RECHECKS = 2;
function requireLibrary(deps: Pick<MediaGenerateDeps, 'library'>): LibraryFileStore {
  if (!deps.library) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Library files need Shelf, which is not configured for this worker', {
      status: 503,
    });
  }
  return deps.library;
}

export const DEFAULT_SAVE_PENDING_RETRY_DELAYS_MS: readonly number[] = [2_000, 10_000, 30_000];

class ClaimTokenLostError extends Error {
  constructor() {
    super('CLAIM_TOKEN_LOST');
    this.name = 'ClaimTokenLostError';
  }
}

/**
 * Determines whether a Step 5 (`savePending`) asset persistence failure is eligible for
 * automatic background retry. User cancellations, lost fencing tokens, and deterministic
 * client/validation 4xx errors (other than 408/429) are non-retryable.
 */
export function isRetryableSavePendingError(error: unknown): boolean {
  if (isMediaJobCancelledError(error)) return false;
  if (error instanceof ClaimTokenLostError) return false;
  if (isCloudError(error)) {
    const status = error.status;
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
      return false;
    }
    return true;
  }
  if (error instanceof GatewayError || error instanceof ProviderError) {
    const status = error.status;
    if (typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429) {
      return false;
    }
    return true;
  }
  return true;
}
async function delayWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new MediaJobCancelledError();
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new MediaJobCancelledError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    timer.unref();
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function isModelWalletBlock(block: BalanceCircuitBlock): boolean {
  // Account-wide quota and past-due blocks can carry a generic 402 code.
  return !block.accountWide && isWalletInsufficientBalanceCode(block.errorCode);
}

async function walletBlockResolved(
  { gateway, logger }: Pick<MediaGenerateDeps, 'gateway' | 'logger'>,
  ctx: GatewayCallContext,
  block: BalanceCircuitBlock,
): Promise<boolean> {
  if (!isModelWalletBlock(block)) return false;
  if (!ctx.externalWorkspaceId?.trim() || !gateway.getBillingSummary) return false;
  // A top-up may have cleared the API circuit while this model block is still live.
  // Keep the block for other jobs unless they independently confirm spendable wallet funds.
  const billing = await gateway.getBillingSummary(ctx, { refresh: true }).catch(() => {
    if (!ctx.signal.aborted) logger.warn('Wallet refresh failed during media cooldown', { workspaceId: ctx.workspaceId });
    return null;
  });
  ctx.signal.throwIfAborted();
  if (!billing || billing.unavailable || billing.hasWalletBalance !== true) return false;
  return billing.mediaEntitlement === 'included' || isFundedFreeWorkspace(billing);
}

async function writeGatewayOutputToFile(
  gateway: PlatformModelGateway,
  callCtx: GatewayCallContext,
  output: GatewayTaskOutput,
  destPath: string,
): Promise<{ bytes: number; sha256: string }> {
  if (output.inlineBytes && output.inlineBytes.byteLength > 0) {
    if (output.inlineBytes.byteLength > MAX_MEDIA_BYTES) {
      throw new CloudError('INVALID_ARGUMENT', 'Generated media output exceeds byte limit', { status: 413 });
    }
    await writeFile(destPath, output.inlineBytes);
    return {
      bytes: output.inlineBytes.byteLength,
      sha256: createHash('sha256').update(output.inlineBytes).digest('hex'),
    };
  }
  const webStream = await gateway.downloadOutput(callCtx, output);
  const nodeStream = Readable.fromWeb(webStream as Parameters<typeof Readable.fromWeb>[0]);
  const digest = createHash('sha256');
  let bytes = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buf.byteLength;
      if (bytes > MAX_MEDIA_BYTES) {
        callback(new CloudError('INVALID_ARGUMENT', 'Generated media output exceeds byte limit', { status: 413 }));
        return;
      }
      digest.update(buf);
      callback(null, buf);
    },
  });
  await pipeline(nodeStream, limiter, createWriteStream(destPath, { mode: 0o600 }));
  return { bytes, sha256: digest.digest('hex') };
}
async function defaultProbeGeneratedMedia(filePath: string, modality: AssetModality): Promise<ProbedMediaInfo> {
  try {
    return await probeMediaFile(filePath);
  } catch {
    // fail-open: fallback to deterministic magic-byte inspection when ffprobe is unavailable in minimal test environments.
    const bytes = await readFile(filePath);
    const detected = mediaType(bytes, modality);
    return {
      modality,
      mimeType: detected.mimeType,
      extension: detected.extension,
      sizeBytes: bytes.byteLength,
    };
  }
}
export async function processMediaGenerateJob<K extends MediaGenerateJobName>(
  deps: MediaGenerateDeps,
  name: K,
  payload: MediaGeneratePayloadMap[K],
): Promise<Record<string, unknown>> {
  const { jobId, workspaceId } = payload;
  const claimToken = randomUUID();
  const retrySave = name === 'retry_save_generation';
  const workDir = path.join(deps.tmpBaseDir ?? os.tmpdir(), `om-gen-${jobId}-${claimToken}`);
  const abortController = new AbortController();
  const pollIntervalMs =
    deps.pollIntervalMs ?? (deps.delayJob ? DEFAULT_COOPERATIVE_POLL_INTERVAL_MS : DEFAULT_POLL_INTERVAL_MS);
  const downloadSemaphore = deps.downloadSemaphore ?? defaultProcessDownloadSemaphore;
  const staleClaimTimeoutMs = deps.staleClaimTimeoutMs ?? DEFAULT_STALE_CLAIM_TIMEOUT_MS;
  const concurrencyCooldownMs = deps.concurrencyCooldownMs ?? DEFAULT_CONCURRENCY_COOLDOWN_MS;
  const balanceCircuitTtlMs = deps.balanceCircuitTtlMs ?? DEFAULT_BALANCE_CIRCUIT_TTL_MS;
  const runningCap = deps.maxRunningPerWorkspace ?? resolveRunningCapPerWorkspace();
  const settleGenerationReservation = (executor: DbExecutor, state: 'committed' | 'released') => deps.libraryQuotaHardBlockEnabled
    ? settleLibraryQuotaReservation(executor, workspaceId, `generation:${jobId}`, state)
    : Promise.resolve();
  let unsubscribeCancel: (() => Promise<void>) | null = null;
  let claimedJob: typeof jobs.$inferSelect | null = null;
  let claimedFromRunning = false;
  let terminalHandled = false;
  let savePending = retrySave;
  let currentStage: V2GenerationFailureStage = 'upstream';
  let pollTimedOut = false;
  let parsedModality: AssetModality | null = null;
  let parsedSpec: ParsedGenerationInput | null = null;
  let rawInputRecord: Record<string, unknown> = {};
  let remoteId: string | null = null;
  let receiptForResume: string | null = null;
  let currentSaveRetryCount = 0;
  let pollFailureResultJson: Record<string, unknown> | null = null;
  let pollFailedNonRetryable = false;
  let pgCommitted = false;
  let claimTokenLost = false;
  let placements: Array<{ assetId: string; versionId: string }> = [];
  const locations: Array<LibraryFileLocation | null> = [];
  const s3FallbackOutputs: Array<{ localPath: string; delta: BlobRefDelta }> = [];
  let resolvedLibrary: LibraryFileStore | null = null;
  let actorUserId: string | undefined;
  let resolvedExternalWorkspaceId: string | null = null;
  let resolvedWorkspaceType: 'personal' | 'team' | 'none' = 'personal';
  let terminalResultTracked = false;
  const startedRunMs = Date.now();
  const savePendingRetryDelays = deps.savePendingRetryDelaysMs ?? DEFAULT_SAVE_PENDING_RETRY_DELAYS_MS;
  const resolveMetricContext = () => ({
    product: deps.product ?? currentProductId(),
    surface: deps.surface ?? parsedSpec?.surface,
    isSynthetic: parsedSpec?.isSynthetic ?? false,
    isInternal: parsedSpec?.isInternal ?? false,
  });

  // Set when AMR refused the synchronous submit call, so a policy refusal there is an input rejection.
  let submitRefused = false;
  const classifyGenerationFailure = (
    rawCode?: string,
    stage?: string,
    upstreamCode?: string,
  ): {
    failureStage: V2GenerationFailureStage;
    failureCode: V2GenerationFailureCode;
    failureCategory: V2FailureCategory;
  } => classifyMediaGenerationFailure(rawCode, stage, savePending, { upstreamCode, policyPhase: submitRefused ? 'submit' : 'result' });

  const handleConfirmedBalanceFailure = async (
    rawCode: string | undefined,
    upstreamCode: string | undefined,
    options: { outcomeUnknown?: boolean; retryable?: boolean; callCtx?: GatewayCallContext },
  ): Promise<void> => {
    // Exclude resumed/stale jobs, signup-grant-only jobs, uncertain outcomes, transient retryable failures,
    // and non-wallet failures (quota, past-due, entitlement restrictions).
    if (name === 'resume_generation' || !parsedSpec || parsedSpec.requireSignupGrant || options.outcomeUnknown || options.retryable) {
      return;
    }
    if (!isWalletInsufficientBalanceCode(rawCode) && !isWalletInsufficientBalanceCode(upstreamCode)) return;

    const jobCreatedAtMs = claimedJob?.createdAt?.getTime() ?? 0;
    const isExternalMcpJob = parsedSpec.caller === 'external_client';
    if (resolvedExternalWorkspaceId && deps.mcpRecovery && jobCreatedAtMs > 0) {
      // fail-open: keep the confirmed balance refusal effective if the recovery history is unavailable.
      const stale = await deps.mcpRecovery.isStaleJobForRound(resolvedExternalWorkspaceId, jobCreatedAtMs).catch(() => false);
      if (stale) return;
    }

    await tripMediaBalanceCircuit(workspaceId, { redis: deps.balanceCircuitRedis });
    if (!isExternalMcpJob || !resolvedExternalWorkspaceId || !deps.mcpRecovery) return;

    const observedAtMs = Date.now();
    // fail-open: an unreadable round cannot establish a repeated refusal. Use the first-refusal path.
    const alreadyBlocked = await deps.mcpRecovery.hasActiveBlockedRound(resolvedExternalWorkspaceId).catch(() => false);
    if (!alreadyBlocked) {
      // fail-open: recovery notifications must not replace the original failure after the circuit trips.
      await deps.mcpRecovery.reportBlocked(resolvedExternalWorkspaceId, observedAtMs, { jobCreatedAtMs }).catch(() => {});
      return;
    }
    // Only report `still_402` after verifying positive post-debt wallet balance for the same workspace and pool.
    if (options.callCtx && deps.gateway.getBillingSummary) {
      // fail-open: skip the repeated refusal report unless the refreshed balance is available.
      const billing = await deps.gateway.getBillingSummary(options.callCtx, { refresh: true }).catch(() => null);
      if (hasSpendableWalletBalance(billing)) {
        // fail-open: a failed follow-up notification must not obscure the original balance refusal.
        await deps.mcpRecovery.reportStill402(resolvedExternalWorkspaceId, observedAtMs, { jobCreatedAtMs }).catch(() => {});
      }
    }
  };

  const upstreamTrackingCode = (upstreamCode?: string, gatewayCode?: string) =>
    mediaSubmissionFailure(upstreamCode, gatewayCode)?.failureCode ?? upstreamCode;

  const emitMediaResult = (
    jobState: 'completed' | 'failed' | 'cancelled',
    _assetCount: number,
    failure?: MediaFailureContext,
  ) => {
    if (terminalResultTracked || !parsedModality) return;
    terminalResultTracked = true;
    const spec = parsedSpec;
    const outcome = jobState === 'completed' ? 'success' : jobState === 'cancelled' ? 'cancelled' : 'failure';
    const safeUpstreamCode =
      outcome !== 'success' ? sanitizeV2UpstreamErrorCode(failure?.upstreamErrorCode) : undefined;
    const failInfo =
      outcome === 'failure'
        ? classifyGenerationFailure(failure?.errorCode, failure?.stage, safeUpstreamCode)
        : undefined;
    const createdAtMs = claimedJob?.createdAt ? claimedJob.createdAt.getTime() : startedRunMs;
    const queuedAtMs = spec?.attemptQueuedAtMs ?? createdAtMs;
    const effectiveStartMs = claimedJob?.startedAt ? claimedJob.startedAt.getTime() : startedRunMs;
    const queueMs = Math.max(0, Math.round(effectiveStartMs - queuedAtMs));
    const durationMs = Math.max(0, Math.round(Date.now() - queuedAtMs));
    const caller = spec?.caller ?? 'user';
    if (outcome === 'failure' && failInfo?.failureCode === 'invalid_input') {
      const rejectedField = extractRejectedField(failure?.error);
      const mcpCallerSource =
        caller === 'external_client' ? 'external_mcp' : caller === 'own_agent' ? 'internal_pilot' : undefined;
      deps.logger.warn('media_generation_invalid_input', {
        event: 'invalid_input',
        product: normalizeProductLabel(currentProductId()),
        caller,
        ...(mcpCallerSource ? { caller_source: mcpCallerSource } : {}),
        route: caller === 'external_client' ? '/mcp' : '/worker/media-generate',
        job_id: jobId, model_id: spec?.modelId ?? 'unknown', modality: parsedModality,
        failure_code: 'invalid_input',
        ...(rejectedField ? { rejected_field: rejectedField } : {}),
        error_message: sanitizeLogErrorMessage(failure?.error ?? failure?.errorMessage ?? failure?.errorCode ?? 'invalid_input'),
        duration_ms: durationMs,
        ...(spec?.traceId ? { trace_id: spec.traceId } : {}),
      });
    }

    if (!deps.cloudTracking) return;
    const clientApp =
      caller === 'external_client' ? normalizeClientApp(spec?.clientApp).clientApp : undefined;
    const attemptNo = Math.max(1, spec?.attemptNo ?? 1);
    const workId = sanitizeV2EntityId(claimedJob?.projectId ?? spec?.workId ?? undefined);
    const chatId = sanitizeV2EntityId(spec?.chatId);
    const turnId = sanitizeV2EntityId(spec?.turnId);
    const v2Modality: V2Modality = parsedModality;
    deps.cloudTracking.trackGenerationFinished(
      {
        accountId: actorUserId,
        workspaceId: resolvedExternalWorkspaceId,
        workspaceType: resolvedWorkspaceType,
        studio: normalizeStudio(
          spec?.studio ?? (workId ? 'motion' : caller === 'own_agent' ? 'super_agent' : 'none'),
        ),
        workType: normalizeWorkType(spec?.workType ?? (workId ? 'motion' : 'none')),
        surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
        traceId: spec?.traceId ?? claimedJob?.requestId ?? jobId,
        // Worker job payloads intentionally do not persist user email; internal matching uses the
        // stored appUserId/accountId/externalUserId plus the non-PII `isInternal` marker decided at submit.
        // Synthetic probes are marked in the payload.
        ...(spec?.isSynthetic ? { isSynthetic: true } : {}),
        ...(spec?.isInternal ? { isInternal: true } : {}),
      },
      {
        generation_id: jobId,
        attempt_no: attemptNo,
        modality: v2Modality,
        model_id: spec?.modelId ?? 'unknown',
        model_provider: spec?.modelProvider ?? 'opendesign_gateway',
        ...(spec?.capabilityId ? { capability_id: spec.capabilityId } : {}),
        billing_route: spec?.billingRoute ?? 'platform',
        caller,
        ...(clientApp ? { client_app: clientApp } : {}),
        outcome,
        ...(failInfo
          ? {
              failure_stage: failInfo.failureStage,
              failure_code: failInfo.failureCode,
              failure_category: failInfo.failureCategory,
            }
          : {}),
        ...(safeUpstreamCode ? { upstream_error_code: safeUpstreamCode } : {}),
        ...(failInfo && mediaFailureDetails(failInfo.failureCode, failure)),
        duration_ms: durationMs,
        queue_ms: queueMs,
        ...(workId ? { work_id: workId } : {}),
        ...(chatId ? { chat_id: chatId } : {}),
        ...(turnId ? { turn_id: turnId } : {}),
      },
    );
  };
  const publishProgress = async (
    state: JobProgressEvent['state'],
    stage: string,
    progress: number,
    extra: Partial<JobProgressEvent> = {},
  ) => {
    const event: JobProgressEvent = {
      jobId,
      workspaceId,
      projectId: claimedJob?.projectId ?? null,
      kind: 'media_generate',
      state,
      stage,
      progress,
      ts: Date.now(),
      ...extra,
    };
    await deps.eventBus.publish(jobChannel(jobId), event).catch(() => {
      // fail-open: best-effort SSE progress broadcast.
    });
  };
  const registerUncommittedS3FallbackBlobs = async (): Promise<void> => {
    if (pgCommitted || s3FallbackOutputs.length === 0) return;
    const blobs = s3FallbackOutputs.splice(0, s3FallbackOutputs.length).map((entry) => entry.delta);
    const register = deps.registerUnreferencedBlobs ?? registerUnreferencedWorkspaceBlobs;
    await register(deps.db, workspaceId, blobs).catch(() => {
      // fail-open: best-effort zero-ref CAS registration so blob GC can reclaim uncommitted fallback uploads.
    });
  };
  const cleanupUncommittedLibraryLocations = async (): Promise<void> => {
    await registerUncommittedS3FallbackBlobs();
    if (pgCommitted || claimTokenLost || locations.length === 0 || !resolvedLibrary) return;
    await cleanupUncommittedShelfLocations({
      db: deps.db,
      library: resolvedLibrary,
      workspaceId,
      claimToken,
      placements,
      locations,
      onRemovalError: deps.libraryQuotaHardBlockEnabled
        ? (index) => deps.logger.warn('Failed to remove uncommitted generation output', { jobId, index })
        : undefined,
    });
  };
  const expectedSaveRetry: ExpectedSavePendingRetryMatch | undefined = retrySave
    ? (() => {
        const retryPayload = payload as MediaGeneratePayloadMap['retry_save_generation'];
        return {
          expectedSaveRetryCount:
            typeof retryPayload.saveRetryCount === 'number'
            && Number.isInteger(retryPayload.saveRetryCount)
            && retryPayload.saveRetryCount >= 0
              ? retryPayload.saveRetryCount
              : 0,
          ...(typeof retryPayload.saveRetryCycle === 'number'
          && Number.isInteger(retryPayload.saveRetryCycle)
          && retryPayload.saveRetryCycle >= 1
            ? { expectedSaveRetryCycle: retryPayload.saveRetryCycle }
            : {}),
          ...(typeof retryPayload.saveRetryToken === 'string' && retryPayload.saveRetryToken.trim().length > 0
            ? { expectedSaveRetryToken: retryPayload.saveRetryToken.trim() }
            : {}),
        };
      })()
    : undefined;
  try {
    const claimOutcome = await claimOrTakeOverMediaJob({
      db: deps.db,
      jobId,
      workspaceId,
      name,
      workerId: deps.workerId,
      claimToken,
      runningCap,
      staleClaimTimeoutMs,
      expectedSaveRetry,
      rejectSavePendingQueued: Boolean(deps.scheduleSavePendingRetry),
      canDeferPollWakeup: Boolean(deps.delayJob) && !retrySave,
    });
    if (claimOutcome.kind === 'skipped') {
      const recoveredToFailed = claimOutcome.pendingSaveRetry && deps.scheduleSavePendingRetry
        ? await ensurePersistedSavePendingRetryDelivery({
            db: deps.db, scheduleSavePendingRetry: deps.scheduleSavePendingRetry, logger: deps.logger,
            jobId, workspaceId, pending: claimOutcome.pendingSaveRetry, savePendingRetryDelays,
            defaultDelayMs: DEFAULT_SAVE_PENDING_RETRY_DELAYS_MS[0],
            publishFailed: (errorCode, errorMessage) =>
              publishProgress('failed', 'failed', 0, { errorCode, errorMessage, remoteTerminal: false }),
          })
        : false;
      deps.logger.info('Skipping ineligible media-generate job', { jobId, workspaceId, name, recoveredToFailed });
      // fail-open: skip handling must not fail because cleanup could not reach the ledger.
      if (claimOutcome.terminal === true || recoveredToFailed) await settleGenerationReservation(deps.db, 'released').catch(() => {});
      return { skipped: true, jobId };
    }
    if (claimOutcome.kind === 'submission_leased') {
      await deps.delayJob!(claimOutcome.delayMs);
      return { jobId, state: 'running', deferredBySubmissionLease: true, delayMs: claimOutcome.delayMs };
    }
    if (claimOutcome.kind === 'poll_cap_exceeded') {
      const unitRaw = deps.jitterUnit ? deps.jitterUnit() : Math.random();
      const unit = Number.isFinite(unitRaw) ? Math.min(1, Math.max(0, unitRaw)) : 0.5;
      const deferMs = Math.max(10, Math.round(Math.min(pollIntervalMs, 1_000) * (0.8 + unit * 0.4)));
      await deps.delayJob!(deferMs);
      terminalHandled = true;
      return { jobId, state: 'polling', stage: claimOutcome.row.stage ?? 'generating', remoteId: claimOutcome.row.remoteId, deferredByRunningCap: true, delayMs: deferMs };
    }
    if (claimOutcome.kind === 'crashed_pre_submit') {
      const crashedRow = claimOutcome.row;
      claimedJob = crashedRow;
      // fail-open: cleanup must not hide the crashed-job error.
      await settleGenerationReservation(deps.db, 'released').catch(() => {});
      try {
        const crashedSpec = parseMediaGenerationInput((crashedRow.inputPayload ?? {}) as Record<string, unknown>);
        parsedSpec = crashedSpec;
        parsedModality = crashedSpec.modality;
        actorUserId = crashedSpec.appUserId ?? crashedSpec.accountId ?? crashedSpec.externalUserId;
        resolvedExternalWorkspaceId = crashedSpec.externalWorkspaceId ?? null;
        resolvedWorkspaceType = normalizeWorkspaceType(crashedSpec.workspaceType ?? 'personal');
      } catch {
        // fail-open: best-effort telemetry enrichment for malformed crashed job payload.
      }
      await publishProgress('failed', 'failed', 0, {
        errorCode: 'request_state_unknown',
        errorMessage: claimOutcome.message,
        remoteTerminal: false,
      });
      emitMediaResult('failed', 0, { errorCode: 'request_state_unknown', stage: 'upstream' });
      terminalHandled = true;
      throw new GatewayError('request_state_unknown', claimOutcome.message, {
        outcomeUnknown: true,
        retryable: false,
      });
    }
    claimedJob = claimOutcome.row;
    claimedFromRunning = claimOutcome.kind === 'claimed';
    savePending = retrySave || Boolean(claimedJob.savePending);
    const retrySaveRequestId = retrySave ? readRetrySaveRequestId(claimedJob.resultJson) : null;
    unsubscribeCancel = await deps.eventBus.subscribe(cancelChannel(jobId), () => {
      abortController.abort(new MediaJobCancelledError());
    });
    const spec = parseMediaGenerationInput((claimedJob.inputPayload ?? {}) as Record<string, unknown>);
    parsedSpec = spec;
    parsedModality = spec.modality;
    currentSaveRetryCount = spec.savePendingRetryCount;
    actorUserId = spec.appUserId ?? spec.accountId ?? spec.externalUserId;
    resolvedExternalWorkspaceId = spec.externalWorkspaceId ?? null;
    resolvedWorkspaceType = normalizeWorkspaceType(spec.workspaceType ?? 'personal');
    if (!resolvedExternalWorkspaceId && (deps.cloudTracking?.isEnabled() || deps.mcpRecovery)) {
      try {
        const query = deps.db
          .select({
            externalWorkspaceId: workspaces.externalWorkspaceId,
            workspaceType: workspaces.workspaceType,
          })
          .from(workspaces)
          .where(eq(workspaces.id, workspaceId));
        const rows = typeof query?.limit === 'function' ? await query.limit(1) : await query;
        const ws = Array.isArray(rows) ? rows[0] : undefined;
        if (ws) {
          resolvedExternalWorkspaceId = ws.externalWorkspaceId ?? null;
          resolvedWorkspaceType = normalizeWorkspaceType(ws.workspaceType);
        }
      } catch {
        // fail-open: best-effort workspace lookup for telemetry and recovery enrichment.
      }
    }
    let activeSubmitIdempotencyKey = spec.submitIdempotencyKey ?? jobId;
    const callCtx: GatewayCallContext = {
      // Older queued jobs have no pin. A saved SDK receipt must still be recovered.
      mediaSdkEnabled: claimedJob.inputPayload?.__velaRoute === 'sdk',
      workspaceId,
      externalWorkspaceId: resolvedExternalWorkspaceId ?? undefined,
      externalUserId: spec.externalUserId,
      appUserId: spec.appUserId,
      amrWorkspaceMemberId: spec.amrWorkspaceMemberId,
      amrWorkspaceRole: spec.amrWorkspaceRole,
      amrWorkspaceLifecycleState: spec.amrWorkspaceLifecycleState,
      signal: abortController.signal,
      get idempotencyKey() {
        return activeSubmitIdempotencyKey;
      },
    };
    const balanceActorId = spec.accountId ?? spec.appUserId ?? spec.externalUserId ?? 'anon';
    const finishClaimedCancellation = async (acceptedId: string | null) => {
      const cancelNow = new Date();
      const cancelled = await deps.db
        .update(jobs)
        .set(
          asUpdate(jobs, {
            state: 'cancelled',
            stage: 'cancelled',
            ...(acceptedId ? { remoteId: acceptedId } : {}),
            savePending: false,
            workerId: null,
            claimToken: null,
            terminalAt: cancelNow,
            updatedAt: cancelNow,
          }),
        )
        .where(and(
          eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.claimToken, claimToken),
          eq(jobs.state, 'cancelling'),
          acceptedId ? or(isNull(jobs.remoteId), eq(jobs.remoteId, acceptedId)) : undefined,
        ))
        .returning({ id: jobs.id });
      if (!cancelled.length) {
        terminalHandled = true;
        throw new ClaimTokenLostError();
      }
      await publishProgress('cancelled', 'cancelled', 0);
      emitMediaResult('cancelled', 0);
      // fail-open: cleanup must not hide the cancellation result.
      await settleGenerationReservation(deps.db, 'released').catch(() => {});
      terminalHandled = true;
      return { jobId, state: 'cancelled' as const, ...(acceptedId ? { remoteId: acceptedId } : {}) };
    };
    if (claimOutcome.kind === 'claimed' && claimedJob.state === 'cancelling' && !claimOutcome.recovering) {
      return await finishClaimedCancellation(claimedJob.remoteId);
    }
    const recordBalanceCircuitIfApplicable = async (err: unknown) => {
      if (spec.billingRoute !== 'platform' || spec.requireSignupGrant || !deps.coordination) return;
      const trigger = classifyBalanceCircuitTrigger(err);
      if (!trigger) return;
      await deps.coordination.setBalanceBlock({
        workspaceId,
        actorId: balanceActorId,
        ...(trigger.accountWide ? {} : { modality: spec.modality, modelId: spec.modelId }),
        errorCode: trigger.errorCode,
        errorMessage: trigger.errorMessage,
        ttlMs: balanceCircuitTtlMs,
      });
      await deps.coordination.clearConcurrencyCooldown(workspaceId, spec.modality);
    };
    rawInputRecord =
      claimedJob.inputPayload && typeof claimedJob.inputPayload === 'object' && !Array.isArray(claimedJob.inputPayload)
        ? { ...(claimedJob.inputPayload as Record<string, unknown>) }
        : {};
    delete rawInputRecord.__velaSubmission;
    let uploadedInputsSnapshot: GatewayUploadedInput[] = [...spec.cachedUploadedInputs];
    const tryCooperativeBusyRequeue = (
      busy: CloudBusyClassification,
      options?: { fromPacingGate?: boolean; countAsUpstreamBusyRequeue?: boolean },
    ) =>
      tryCooperativeMediaBusyRequeue({
        busy,
        fromPacingGate: options?.fromPacingGate,
        countAsUpstreamBusyRequeue: options?.countAsUpstreamBusyRequeue,
        claimedFromRunning,
        delayJob: deps.delayJob,
        isGenerateMedia: name === 'generate_media',
        savePending,
        aborted: abortController.signal.aborted,
        spec,
        maxConcurrencyQueueWindowMs: deps.maxConcurrencyQueueWindowMs,
        maxBusyRequeues: deps.maxBusyRequeues,
        maxBusyQueueWindowMs: deps.maxBusyQueueWindowMs,
        videoBusyQueueWindowMs: deps.videoBusyQueueWindowMs,
        busyBaseDelayMs: deps.busyBaseDelayMs,
        jitterUnit: deps.jitterUnit,
        concurrencyCooldownMs,
        coordination: deps.coordination,
        activeSubmitIdempotencyKey,
        rawInputRecord,
        uploadedInputsSnapshot,
        db: deps.db,
        jobId,
        workspaceId,
        workerId: deps.workerId,
        claimToken,
        logger: deps.logger,
        publishProgress,
        onCancelled: () => emitMediaResult('cancelled', 0),
        onSettledYield: () => {
          terminalHandled = true;
        },
    });
    const releaseCancelledResult = async (result: Record<string, unknown>) => {
      if (result.state === 'cancelled') await settleGenerationReservation(deps.db, 'released').catch(() => { /* fail-open: cancellation cleanup is best effort. */ });
      return result;
    };
    if (claimOutcome.kind === 'cap_exceeded') {
      const requeued = await tryCooperativeBusyRequeue(
        { canRequeue: true, kind: 'pre_submit_busy', queueReason: 'server_busy' },
        { countAsUpstreamBusyRequeue: false },
      );
      if (requeued) return releaseCancelledResult(requeued);
      throw new GatewayError(
        'server_busy',
        `Workspace active worker running media cap (${runningCap}) wait window exceeded`,
        { status: 429, retryable: false },
      );
    }
    remoteId =
      claimedJob.remoteId
      ?? (name === 'resume_generation' ? (payload as MediaGeneratePayloadMap['resume_generation']).remoteId : null);
    const needsReceipt = !remoteId;
    let checkpointed = Boolean(claimOutcome.recovering);
    if (claimOutcome.recovering) {
      const saved = claimOutcome.recovering;
      if (saved.attemptNo === spec.attemptNo && saved.accountId === spec.accountId
        && saved.idempotencyKey === activeSubmitIdempotencyKey) {
        try {
          // A cancellation stops generation and polling, but the receipt for an
          // already submitted paid request still needs one bounded lookup.
          const lookup = { ...callCtx, signal: AbortSignal.timeout(30_000) };
          remoteId = await deps.gateway.recoverTask?.(lookup, {
            jobId, modality: spec.modality, modelId: spec.modelId, requireSignupGrant: spec.requireSignupGrant,
          }, saved) ?? null;
        } catch {
          deps.logger.warn('Unable to initialize media receipt recovery', { jobId, workspaceId });
        }
      }
      // A successful lookup must reach the same claim-fenced receipt write as a live submission,
      // even if the cancellation event arrived while the lookup was in flight.
      if (!remoteId) {
        if (claimedJob.state === 'cancelling') return await finishClaimedCancellation(null);
        callCtx.signal.throwIfAborted();
        throw new GatewayError('request_state_unknown', undefined, { outcomeUnknown: true, retryable: false });
      }
    }
    if (name === 'generate_media' && !savePending && !remoteId) {
      const estimate = deps.libraryQuota?.settings.generationEstimateBytes[spec.modality] ?? DEFAULT_LIBRARY_QUOTA_SETTINGS.generationEstimateBytes[spec.modality];
      const allowed = await refreshWorkerQuotaReservation(deps.db, deps.libraryQuota, workspaceId, `generation:${jobId}`, estimate, deps.libraryQuotaReservationTtlSec, deps.libraryQuotaHardBlockEnabled, deps.libraryQuotaLimitBytes, deps.libraryQuotaFailOpen);
      if (!allowed) throw new CloudError('LIBRARY_QUOTA_EXCEEDED', 'Generation library quota is full', { status: 413 });
    }
    const maxPollMs = deps.maxPollMs ?? resolveCloudMediaPollTimeoutMs(spec.modality);
    let uploadGeneration = spec.uploadGeneration;
    if (!remoteId) {
      if (
        name === 'generate_media'
        && !savePending
        && spec.billingRoute === 'platform'
        && !spec.requireSignupGrant
        && deps.coordination
      ) {
        const balanceScope = {
          workspaceId,
          actorId: balanceActorId,
          modality: spec.modality,
          modelId: spec.modelId,
        };
        let balanceBlock = await deps.coordination.getBalanceBlock(balanceScope);
        if (balanceBlock && await walletBlockResolved(deps, callCtx, balanceBlock)) {
          // A concurrent worker can record an account restriction while AMR refreshes the wallet.
          const latest = await deps.coordination.getBalanceBlock(balanceScope);
          callCtx.signal.throwIfAborted();
          balanceBlock = latest && isModelWalletBlock(latest) ? null : latest;
        }
        if (balanceBlock) {
          submitRefused = true;
          throw new GatewayError(balanceBlock.errorCode, balanceBlock.errorMessage, {
            status: 402,
            upstreamCode: balanceBlock.errorCode,
            retryable: false,
          });
        }
      }
      if (name === 'generate_media' && !savePending && deps.delayJob && deps.coordination) {
        const cooldownUntilMs = await deps.coordination.getConcurrencyCooldownUntil(workspaceId, spec.modality);
        if (cooldownUntilMs !== null) {
          const paced = await tryCooperativeBusyRequeue(
            { canRequeue: true, kind: 'pre_submit_busy', queueReason: 'concurrency_limit' },
            { fromPacingGate: true },
          );
          if (paced) return releaseCancelledResult(paced);
        } else if (
          spec.busyQueueReason === 'concurrency_limit'
          && spec.references.length > 0
          && uploadedInputsSnapshot.length < spec.references.length
          && deps.coordination.tryAcquireConcurrencyProbe
        ) {
          const acquired = await deps.coordination.tryAcquireConcurrencyProbe(workspaceId, spec.modality);
          if (!acquired) {
            const paced = await tryCooperativeBusyRequeue(
              {
                canRequeue: true,
                kind: 'pre_submit_busy',
                queueReason: 'concurrency_limit',
                retryAfterMs: DEFAULT_CONCURRENCY_PROBE_TTL_MS,
              },
              { fromPacingGate: true },
            );
            if (paced) return releaseCancelledResult(paced);
          }
        }
      }
      const recordSubmitRefusal = (error: unknown): never => {
        submitRefused = error instanceof GatewayError && !error.outcomeUnknown;
        if (submitRefused && spec.preserveVideoParameters && (spec.caller === 'external_client' || isLegacyMcpJob(rawInputRecord))
          && error instanceof GatewayError && error.code === 'invalid_request' && error.status === 400 && error.invalidParams?.includes('ratio')) {
          error.message += ' For a first-frame image, use adaptive or omit ratio. Request a new quote and confirm it with the user before resubmitting.';
        }
        throw error;
      };
      let retriedExpiredUploads = false;
      while (!remoteId) {
        let usedCachedUploads = false;
        try {
          const uploadedInputs: GatewayUploadedInput[] = [];
          if (spec.references.length > 0 && uploadedInputsSnapshot.length === spec.references.length) {
            usedCachedUploads = true;
            uploadedInputs.push(...uploadedInputsSnapshot);
          } else {
            if (callCtx.mediaSdkEnabled && uploadedInputsSnapshot.length < spec.references.length) {
              usedCachedUploads = uploadedInputsSnapshot.length > 0;
              await preflightJobReferences(deps.gateway, callCtx, jobId, spec, uploadedInputsSnapshot).catch(recordSubmitRefusal);
            }
            await publishProgress('running', 'uploading', 10);
            for (const [index, ref] of spec.references.entries()) {
              if (abortController.signal.aborted) throw new MediaJobCancelledError();
              const cached = uploadedInputsSnapshot[index];
              if (cached && cached.remoteAssetId) {
                usedCachedUploads = true;
                uploadedInputs.push(cached);
                continue;
              }
              currentStage = 'download';
              const bytes = ref.location
                ? await readLibraryBuffer(requireLibrary(deps), ref.location, MAX_MEDIA_BYTES)
                : await deps.storage.getObjectBuffer(workspaceBlobKey(workspaceId, ref.sha256), MAX_MEDIA_BYTES);
              if (callCtx.signal.aborted) throw new MediaJobCancelledError();
              currentStage = 'upstream';
              const uploadKey =
                uploadGeneration > 0 ? `${jobId}-upload-g${uploadGeneration}-${index}` : `${jobId}-upload-${index}`;
              const softBudgetBytes = computeCloudPerReferenceBudget(spec.references.length);
              const preserveDimensions = callCtx.mediaSdkEnabled && preserveReferenceDimensions(spec, ref.role);
              const preparedRef = await prepareCloudMediaReferenceForUpload({
                bytes,
                mimeType: ref.mimeType,
                softBudgetBytes,
                deferNativeCompression: callCtx.mediaSdkEnabled,
                preserveDimensions,
                logger: deps.logger,
                jobId,
              });
              const uploaded = await deps.gateway.uploadReference(callCtx, {
                bytes: preparedRef.bytes,
                mimeType: preparedRef.mimeType,
                idempotencyKey: uploadKey,
                ...(callCtx.mediaSdkEnabled ? { softBudgetBytes, preserveDimensions } : {}),
                ...(callCtx.mediaSdkEnabled && preparedRef.compressed ? { alreadyAdapted: true } : {}),
              });
              const entry: GatewayUploadedInput = {
                remoteAssetId: uploaded.remoteAssetId,
                ...(ref.role ? { role: ref.role } : {}),
              };
              uploadedInputs.push(entry);
              uploadedInputsSnapshot = [...uploadedInputs];
            }
            if (uploadedInputs.length > 0) {
              rawInputRecord.__cachedUploadedInputs = uploadedInputs;
            }
          }
          currentStage = 'upstream';
          await publishProgress('running', 'submitting', 20);
          const submitted = await deps.gateway.submitTask(callCtx, jobSubmissionInput(jobId, spec, uploadedInputs), async key => {
            callCtx.signal.throwIfAborted();
            await saveSubmissionCheckpoint(
              { db: deps.db, jobId, workspaceId, claimToken },
              rawInputRecord,
              activeSubmitIdempotencyKey,
              { ...key, attemptNo: spec.attemptNo, accountId: spec.accountId },
            );
            checkpointed = true;
            callCtx.signal.throwIfAborted();
          }).catch(recordSubmitRefusal);
          remoteId = submitted.remoteTaskId;
        } catch (submitErr) {
          if (
            currentStage === 'upstream'
            && usedCachedUploads
            && !retriedExpiredUploads
            && spec.references.length > 0
            && isExpiredCachedReferenceSubmitError(submitErr)
          ) {
            submitRefused = false;
            retriedExpiredUploads = true;
            uploadGeneration += 1;
            uploadedInputsSnapshot = [];
            delete rawInputRecord.__cachedUploadedInputs;
            activeSubmitIdempotencyKey = randomUUID();
            rawInputRecord.__uploadGeneration = uploadGeneration;
            rawInputRecord.__submitIdempotencyKey = activeSubmitIdempotencyKey;
            continue;
          }
          if (currentStage === 'upstream') {
            await recordBalanceCircuitIfApplicable(submitErr);
            const requeued = await tryCooperativeBusyRequeue(classifyPreSubmitBusyError(submitErr));
            if (requeued) return releaseCancelledResult(requeued);
          }
          throw submitErr;
        }
      }
    }
    if (needsReceipt) {
      const submittedNow = new Date();
      const persistedDeadline = new Date(submittedNow.getTime() + maxPollMs);
      rawInputRecord.__pollAttempts = 0;
      rawInputRecord.__transientPollErrors = 0;
      const receiptId = remoteId;
      const persistReceipt = () => deps.db
        .update(jobs)
        .set(
          asUpdate(jobs, {
            remoteId,
            stage: 'submitted',
            progress: 25,
            deadlineAt: persistedDeadline,
            ...(checkpointed || uploadedInputsSnapshot.length > 0 || uploadGeneration > 0
              ? {
                  inputPayload: {
                    ...rawInputRecord,
                    ...(uploadedInputsSnapshot.length > 0 ? { __cachedUploadedInputs: uploadedInputsSnapshot } : {}),
                  },
                }
              : {}),
            updatedAt: submittedNow,
          }),
        )
        .where(and(
          eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.claimToken, claimToken),
          // Cancellation may commit while the upstream POST is still in flight.
          checkpointed ? and(
            or(eq(jobs.state, 'running'), eq(jobs.state, 'cancelling')),
            or(isNull(jobs.remoteId), eq(jobs.remoteId, receiptId)),
          ) : undefined,
        ))
        .returning({ id: jobs.id, state: jobs.state });
      let persisted;
      try {
        persisted = await persistReceipt();
      } catch (error) {
        if (!checkpointed) throw error;
        // An interrupted write may already have committed. Repeat only this fenced
        // update, never the upstream request, accepting the same receipt on replay.
        try {
          persisted = await persistReceipt();
        } catch (retryError) {
          // Keep the checkpoint until the receipt is durable. If the retry budget
          // runs out, retain the accepted ID for an explicit resume without a POST.
          if (claimedJob.state === 'cancelling' || callCtx.signal.aborted) {
            // Persist the ID atomically with cancellation. If this write also fails,
            // leave the checkpoint for takeover instead of finalizing without an ID.
            terminalHandled = true;
            return await finishClaimedCancellation(receiptId);
          }
          receiptForResume = receiptId;
          const recoveries = claimOutcome.recovering?.recoveries ?? 0;
          if (!deps.delayJob || recoveries >= MAX_RECEIPT_RECOVERIES) throw retryError;
          deps.logger.warn('Deferring media receipt persistence after database errors', { jobId, workspaceId, recoveries });
          await deps.delayJob(staleClaimTimeoutMs);
          terminalHandled = true;
          return { jobId, state: 'running', deferredBySubmissionLease: true, delayMs: staleClaimTimeoutMs };
        }
      }
      if (persisted.length === 0) {
        // A newer owner or a different receipt must not be finalized by this attempt.
        terminalHandled = true;
        throw new ClaimTokenLostError();
      }
      if (persisted[0].state === 'cancelling') return await finishClaimedCancellation(receiptId);
      claimedJob = { ...claimedJob, remoteId, deadlineAt: persistedDeadline };
      await markMediaInFlight(deps, workspaceId, spec.modality, jobId);
      await publishProgress('running', 'submitted', 25);
    } else if (claimedJob.remoteId !== remoteId || !claimedJob.deadlineAt) {
      const nextDeadline = claimedJob.deadlineAt ?? new Date(Date.now() + maxPollMs);
      await deps.db
        .update(jobs)
        .set(
          asUpdate(jobs, {
            remoteId,
            stage: claimedJob.stage && claimedJob.stage !== 'claiming' ? claimedJob.stage : 'polling',
            deadlineAt: nextDeadline,
            updatedAt: new Date(),
          }),
        )
        .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.claimToken, claimToken)));
      claimedJob = { ...claimedJob, remoteId, deadlineAt: nextDeadline };
    }
    const pollDeadline =
      claimedJob.deadlineAt instanceof Date ? claimedJob.deadlineAt.getTime() : Date.now() + maxPollMs;
    const useCooperativePollYield = Boolean(deps.delayJob) && !retrySave;
    let pollResult: GatewayTaskPollResult | null = null;
    let transientErrors = spec.transientPollErrors;
    let unknownVideoRechecks = spec.modality === 'video' ? spec.pollAttempts : 0;
    let localPollTicks = 0;
    while (Date.now() < pollDeadline) {
      if (abortController.signal.aborted) {
        throw new MediaJobCancelledError();
      }
      if (!useCooperativePollYield && localPollTicks > 0) {
        await delayWithSignal(pollIntervalMs, abortController.signal);
        if (Date.now() >= pollDeadline) break;
      }
      localPollTicks += 1;
      try {
        pollResult = await deps.gateway.pollTask(callCtx, {
          modality: spec.modality,
          remoteTaskId: remoteId,
        });
      } catch (pollErr) {
        if (abortController.signal.aborted) throw new MediaJobCancelledError();
        if (isLibraryLimit(pollErr) || transientErrors + 1 >= MAX_TRANSIENT_POLL_ERRORS) throw pollErr;
        pollResult = null;
      }
      // The video may already be paid for. Recheck only this remote task,
      // keeping the deadline and the read budget across worker wakeups.
      const recheck = !retrySave && spec.modality === 'video' && Boolean(remoteId) && pollResult?.remoteTaskId === remoteId
        && pollResult.status === 'failed' && pollResult.error?.outcomeUnknown
        && (pollResult.error.code === 'request_state_unknown' || pollResult.error.code === 'media_execution_unknown')
        && unknownVideoRechecks < MAX_UNKNOWN_VIDEO_RECHECKS
        && Date.now() + Math.max(10, pollIntervalMs) < pollDeadline;
      if (!pollResult || recheck) {
        if (recheck) rawInputRecord.__pollAttempts = ++unknownVideoRechecks;
        transientErrors += 1;
        const reconnectProgress = Math.min(80, Math.max(Number(claimedJob.progress ?? 25), 25) + 3);
        if (useCooperativePollYield) {
          const remainingMs = pollDeadline - Date.now();
          if (remainingMs <= 0) break;
          const yielded = await yieldCooperativeMediaPoll({
            delayJob: deps.delayJob,
            db: deps.db,
            jobId,
            workspaceId,
            workerId: deps.workerId,
            claimToken,
            remoteId,
            pollDeadline,
            nextStage: 'reconnecting',
            nextProgress: reconnectProgress,
            prevTransientErrors: spec.transientPollErrors,
            nextTransientErrors: transientErrors,
            delayMs: Math.max(10, Math.min(pollIntervalMs, remainingMs)),
            rawInputRecord,
            uploadedInputsSnapshot,
            logger: deps.logger,
            publishProgress,
            onCancelled: () => emitMediaResult('cancelled', 0),
            onSettledYield: () => {
              terminalHandled = true;
            },
          });
          if (yielded) return releaseCancelledResult(yielded);
        }
        await publishProgress('running', 'reconnecting', reconnectProgress);
        continue;
      }
      transientErrors = 0;
      if (pollResult.status === 'succeeded') {
        await deps.coordination?.clearConcurrencyCooldown(workspaceId, spec.modality);
        break;
      }
      const outcomeUnknown = Boolean(pollResult.error?.outcomeUnknown);
      const unknownAudio = spec.modality === 'audio' && pollResult.error?.code === 'audio_outcome_unknown';
      const remoteTerminal = !outcomeUnknown || unknownAudio;
      if (pollResult.status === 'cancelled') {
        await deps.coordination?.clearConcurrencyCooldown(workspaceId, spec.modality);
        const errorCode = pollResult.error?.code ?? 'REMOTE_TASK_CANCELLED';
        const errorMessage = pollResult.error?.message ?? `Upstream generation task cancelled (${errorCode})`;
        let userCancelled: boolean = abortController.signal.aborted;
        if (!userCancelled) {
          try {
            const stateQuery = deps.db
              .select({ state: jobs.state })
              .from(jobs)
              .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.claimToken, claimToken)));
            const stateRows = typeof stateQuery?.limit === 'function' ? await stateQuery.limit(1) : await stateQuery;
            const currentRow = Array.isArray(stateRows) ? (stateRows[0] as { state?: unknown } | undefined) : undefined;
            if (currentRow?.state === 'cancelling' || currentRow?.state === 'cancelled') {
              userCancelled = true;
            }
          } catch {
            // fail-open: fall back to abort signal alone if state check fails.
          }
        }
        const terminalNow = new Date();
        await deps.db
          .update(jobs)
          .set(
            asUpdate(jobs, {
              state: 'cancelled',
              stage: 'cancelled',
              remoteTerminal,
              savePending: false,
              failureStage: 'generating',
              errorCode,
              errorMessage,
              workerId: null,
              claimToken: null,
              resultJson: pollResult.error ? { error: pollResult.error } : null,
              terminalAt: terminalNow,
              updatedAt: terminalNow,
            }),
          )
          .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.claimToken, claimToken)));
        await publishProgress('cancelled', 'cancelled', 0, {
          errorCode,
          errorMessage,
          remoteTerminal,
        });
        if (userCancelled || abortController.signal.aborted) {
          emitMediaResult('cancelled', 0);
        } else {
          emitMediaResult('failed', 0, {
            errorCode,
            stage: 'upstream',
            upstreamErrorCode: upstreamTrackingCode(pollResult.error?.upstreamCode, errorCode),
            errorMessage,
            outcomeUnknown,
          });
          if (savePending) {
            const metricCtx = resolveMetricContext();
            const persistFailInfo = classifyGenerationFailure(errorCode, 'upstream', pollResult.error?.upstreamCode);
            if (currentSaveRetryCount >= 1) {
              recordMediaSavePendingRetry({
                attempt: currentSaveRetryCount,
                outcome: 'failed',
                ...metricCtx,
              });
            }
            recordMediaAssetPersist({
              outcome: 'failed_exhausted',
              failureCode: persistFailInfo.failureCode,
              ...metricCtx,
            });
          }
        }
        await settleGenerationReservation(deps.db, 'released').catch(() => { /* fail-open: terminal cleanup is best effort. */ });
        terminalHandled = true;
        return { jobId, state: 'cancelled', remoteId };
      }

      if (pollResult.status === 'failed') {
        // A later busy response cannot prove the earlier ambiguous attempt was unbilled.
        if (pollResult.error && unknownVideoRechecks === 0) {
          const requeued = await tryCooperativeBusyRequeue(classifyRemoteTerminalBusyError(pollResult.error));
          if (requeued) return releaseCancelledResult(requeued);
        }
        await deps.coordination?.clearConcurrencyCooldown(workspaceId, spec.modality);
        const errorCode = pollResult.error?.code ?? 'REMOTE_TASK_FAILED';
        const errorMessage = savePending && unknownAudio
          ? AUDIO_SAVE_PENDING_MESSAGE
          : pollResult.error?.message ?? `Upstream generation task failed (${errorCode})`;
        const pollFailedError = new GatewayError(errorCode, errorMessage, {
          retryable: pollResult.error?.retryable,
          outcomeUnknown,
          upstreamCode: pollResult.error?.upstreamCode,
        });
        await recordBalanceCircuitIfApplicable(pollFailedError);
        if (savePending) {
          // Generation already succeeded and entered savePending recovery: preserve manual save recovery
          // semantics and account for retry/persist metrics via the unified catch path (respecting cancel races).
          pollFailureResultJson = pollResult.error ? { error: { ...pollResult.error, message: errorMessage } } : null;
          pollFailedNonRetryable = !pollResult.error?.retryable && !outcomeUnknown;
          throw pollFailedError;
        }
        const terminalNow = new Date();
        const updatedFailed = await deps.db
          .update(jobs)
          .set(
            asUpdate(jobs, {
              state: 'failed',
              stage: 'failed',
              remoteTerminal,
              savePending: outcomeUnknown && savePending,
              failureStage: outcomeUnknown && savePending ? 'saving' : 'generating',
              errorCode,
              errorMessage,
              workerId: null,
              claimToken: null,
              resultJson: pollResult.error ? { error: pollResult.error } : null,
              terminalAt: terminalNow,
              updatedAt: terminalNow,
            }),
          )
          .where(
            and(
              eq(jobs.id, jobId),
              eq(jobs.workspaceId, workspaceId),
              eq(jobs.claimToken, claimToken),
              eq(jobs.state, 'running'),
            ),
          )
          .returning();

        if (updatedFailed.length === 0) {
          const updatedCancelled = await deps.db
            .update(jobs)
            .set(
              asUpdate(jobs, {
                state: 'cancelled',
                stage: 'cancelled',
                savePending: false,
                workerId: null,
                claimToken: null,
                terminalAt: terminalNow,
                updatedAt: terminalNow,
              }),
            )
            .where(
              and(
                eq(jobs.id, jobId),
                eq(jobs.workspaceId, workspaceId),
                eq(jobs.claimToken, claimToken),
                eq(jobs.state, 'cancelling'),
              ),
            )
            .returning();
          if (updatedCancelled.length > 0) {
            await publishProgress('cancelled', 'cancelled', 0);
            emitMediaResult('cancelled', 0);
            terminalHandled = true;
            return releaseCancelledResult({ jobId, state: 'cancelled', remoteId });
          }
        } else {
          if (!spec.requireSignupGrant && classifyGenerationFailure(errorCode, 'upstream', pollResult.error?.upstreamCode).failureCode === 'insufficient_balance') {
            await tripMediaBalanceCircuit(workspaceId, { redis: deps.balanceCircuitRedis });
          }
          await publishProgress('failed', 'failed', 0, {
            errorCode,
            errorMessage,
            remoteTerminal,
          });
          emitMediaResult('failed', 0, {
            errorCode,
            stage: 'upstream',
            upstreamErrorCode: upstreamTrackingCode(pollResult.error?.upstreamCode, errorCode),
            errorMessage,
            outcomeUnknown,
          });
          await handleConfirmedBalanceFailure(errorCode, pollResult.error?.upstreamCode, {
            outcomeUnknown,
            retryable: pollResult.error?.retryable,
            callCtx,
          });
        }
        await settleGenerationReservation(deps.db, 'released').catch(() => { /* fail-open: terminal cleanup is best effort. */ });
        terminalHandled = true;
        throw new GatewayError(errorCode, errorMessage, {
          retryable: pollResult.error?.retryable,
          outcomeUnknown,
          upstreamCode: pollResult.error?.upstreamCode,
        });
      }

      // A submitted video can have a receipt before the provider confirms acceptance.
      // Keep polling that ID without presenting reconciliation as rendering progress.
      const awaitingConfirmation = spec.modality === 'video' && pollResult.awaitingConfirmation === true
        && (pollResult.status === 'pending' || pollResult.status === 'running');
      const nextStage = awaitingConfirmation ? 'awaiting_confirmation' : 'generating';
      const baseProgress = Math.max(Number(claimedJob.progress ?? 25), 25);
      const nextProgress = awaitingConfirmation ? baseProgress : Math.min(80, Math.max(30, baseProgress + 5));
      if (useCooperativePollYield) {
        const remainingMs = pollDeadline - Date.now();
        if (remainingMs <= 0) break;
        const yielded = await yieldCooperativeMediaPoll({
          delayJob: deps.delayJob,
          db: deps.db,
          jobId,
          workspaceId,
          workerId: deps.workerId,
          claimToken,
          remoteId,
          pollDeadline,
          nextStage,
          nextProgress,
          prevTransientErrors: spec.transientPollErrors,
          nextTransientErrors: 0,
          delayMs: Math.max(10, Math.min(pollIntervalMs, remainingMs)),
          rawInputRecord,
          uploadedInputsSnapshot,
          logger: deps.logger,
          publishProgress,
          onCancelled: () => emitMediaResult('cancelled', 0),
          onSettledYield: () => {
            terminalHandled = true;
          },
        });
        if (yielded) return releaseCancelledResult(yielded);
      }
      // Inline polling normally emits only SSE. Persist confirmation transitions too
      // so workflow runs reading the job row see the same stage as live subscribers.
      if (!useCooperativePollYield && spec.modality === 'video' &&
          awaitingConfirmation !== (claimedJob.stage === 'awaiting_confirmation')) {
        try {
          await deps.db.update(jobs)
            .set(asUpdate(jobs, { stage: nextStage, progress: nextProgress, updatedAt: new Date() }))
            .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId),
              eq(jobs.claimToken, claimToken), eq(jobs.state, 'running')));
        } catch (error) {
          // A progress-only write must not abandon a potentially paid remote task.
          deps.logger.warn('Could not persist video confirmation stage', { jobId, stage: nextStage, error });
        }
      }
      claimedJob = { ...claimedJob, stage: nextStage, progress: nextProgress };
      await publishProgress('running', nextStage, nextProgress);
    }

    if (!pollResult || pollResult.status !== 'succeeded') {
      pollTimedOut = true;
      throw new CloudError(
        'SERVICE_UNAVAILABLE',
        retrySave
          ? 'Timed out retrieving upstream media result; use retry_save to retry saving'
          : 'Upstream media generation timed out; use resume to continue polling',
        { status: 504 },
      );
    }

    const outputs = pollResult.outputs ?? [];
    if (outputs.length === 0) {
      throw new GatewayError('provider_error', 'Upstream generation completed without media outputs', {
        status: 502,
      });
    }

    // Shelf keys both the path and the write receipt by version. A rejected claim may still
    // be deleting its files when another claim commits, so only reuse IDs within that claim.
    const versionSeed = deps.libraryQuotaHardBlockEnabled ? claimToken : jobId;
    placements = outputs.map((_item, index) => ({
      assetId: index === 0 && spec.assetId ? spec.assetId : deterministicUuid(`${jobId}:asset:${index}`),
      versionId: deterministicUuid(`${versionSeed}:version:${index}`),
    }));
    const preparedOutputs: Array<{ sha256: string; sizeBytes: number; probed: ProbedMediaInfo }> = [];
    const thumbnails = generationThumbnails(deps, workspaceId);

    await downloadSemaphore.run(async () => {
      currentStage = 'download';
      await mkdir(workDir, { recursive: true, mode: 0o700 });
      await publishProgress('running', 'downloading', 85);

      const probeFn = deps.probeMedia ?? defaultProbeGeneratedMedia;
      const thumbFn =
        deps.generateThumbnailBuffer
        ?? ((file: string, media: ProbedMediaInfo, opts: { width: number; format?: ThumbnailFormat }) =>
          defaultGenerateThumbnailBuffer(file, media, opts));

      const downloadedFiles: Array<{
        localPath: string;
        sha256: string;
        sizeBytes: number;
        probed: ProbedMediaInfo;
      }> = [];

      for (const [index, output] of outputs.entries()) {
        if (abortController.signal.aborted) throw new MediaJobCancelledError();
        const localPath = path.join(workDir, `output-${index}.bin`);
        const written = await writeGatewayOutputToFile(deps.gateway, callCtx, output, localPath);
        const probed = await probeFn(localPath, spec.modality);
        const normalized = await normalizeSdrPngFileIfApplicable(localPath, probed.mimeType, written.sha256);
        const sha256 = normalized.sha256;
        await thumbnails.prepare(localPath, sha256, probed, thumbFn);
        downloadedFiles.push({ localPath, sha256, sizeBytes: normalized.sizeBytes, probed });
      }

      savePending = true;
      currentStage = 'save';
      await publishProgress('running', 'saving', 92);

      // Files go to the workspace's Shelf library project (with shard rollover, OPEND-7848) before the PG transaction.
      // Single files exceeding Shelf's per-file blob cap fall back to the workspace S3 CAS store so paid large videos
      // (e.g. 45s 1080p outputs > 100 MiB, OPEND-9284) are preserved and streamed cleanly without data loss.
      const library = requireLibrary(deps);
      resolvedLibrary = library;
      const persistOutputToS3Fallback = async (
        item: (typeof downloadedFiles)[number],
        index: number,
        reason: 'exceeds_shelf_max_file_bytes' | 'shelf_file_bytes_limit',
      ) => {
        const blobKey = workspaceBlobKey(workspaceId, item.sha256);
        await uploadLocalFileToWorkspaceBlob(
          deps.storage,
          blobKey,
          item.localPath,
          item.sizeBytes,
          item.probed.mimeType,
        );
        locations.push(null);
        s3FallbackOutputs.push({
          localPath: item.localPath,
          delta: {
            sha256: item.sha256,
            delta: 1,
            sizeBytes: item.sizeBytes,
            mimeType: item.probed.mimeType,
            s3Key: blobKey,
            metadata: {
              modality: item.probed.modality,
              mimeType: item.probed.mimeType,
              ...(item.probed.width !== undefined ? { width: item.probed.width } : {}),
              ...(item.probed.height !== undefined ? { height: item.probed.height } : {}),
              ...(item.probed.durationSec !== undefined ? { durationSec: item.probed.durationSec } : {}),
              ...(item.probed.fps !== undefined ? { fps: item.probed.fps } : {}),
              ...(item.probed.codec ? { codec: item.probed.codec } : {}),
              ...(item.probed.audioCodec ? { audioCodec: item.probed.audioCodec } : {}),
              ...(item.probed.hasAudio !== undefined ? { hasAudio: item.probed.hasAudio } : {}),
              ...(item.probed.hasVideo !== undefined ? { hasVideo: item.probed.hasVideo } : {}),
            },
          },
        });
        deps.logger.info('media_generate_library_s3_fallback', {
          jobId,
          workspaceId,
          versionId: placements[index].versionId,
          sizeBytes: item.sizeBytes,
          reason,
        });
      };
      for (const [index, item] of downloadedFiles.entries()) {
        if (item.sizeBytes > SHELF_MAX_FILE_BYTES) {
          await persistOutputToS3Fallback(item, index, 'exceeds_shelf_max_file_bytes');
        } else {
          try {
            locations.push(
              await commitLocalFileToLibrary({
                library,
                workspaceId,
                assetId: placements[index].assetId,
                versionId: placements[index].versionId,
                filename: `media.${item.probed.extension}`,
                filePath: item.localPath,
                sha256: item.sha256,
                sizeBytes: item.sizeBytes,
                contentType: item.probed.mimeType,
                requestId: `og-library-put:${placements[index].versionId}:${claimToken}`,
              }),
            );
          } catch (saveError) {
            if (!isShelfFileBytesLimit(saveError)) throw saveError;
            await persistOutputToS3Fallback(item, index, 'shelf_file_bytes_limit');
          }
        }
        preparedOutputs.push({ sha256: item.sha256, sizeBytes: item.sizeBytes, probed: item.probed });
      }
    });
    const totalOutputBytes = preparedOutputs.reduce((sum, item) => sum + item.sizeBytes, 0);
    let generationCommitLimit = deps.libraryQuotaLimitBytes;
    const generationRequestId = `generation:${jobId}`;
    if (deps.libraryQuotaHardBlockEnabled && generationCommitLimit === undefined && deps.libraryQuota && !(await hasLibraryCopyReservation(deps.db, workspaceId, jobId, generationRequestId))) {
      generationCommitLimit = await resolveWorkerLibraryQuotaLimit(deps.db, deps.libraryQuota, workspaceId) ?? undefined;
    }

    const referencesJson: AssetReference[] = spec.references.map((r) => ({
      assetId: r.assetId,
      versionId: r.versionId,
      ...(r.role ? { role: r.role } : {}),
    }));

    const commitOnce = () => deps.db.transaction(async (tx) => {
      const currentRows = await tx
        .select({ state: jobs.state, claimToken: jobs.claimToken })
        .from(jobs)
        .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId)))
        .for('update')
        .limit(1);

      if (currentRows.length === 0 || currentRows[0].claimToken !== claimToken) {
        throw new ClaimTokenLostError();
      }
      if (currentRows[0].state === 'cancelling' || currentRows[0].state === 'cancelled' || abortController.signal.aborted) {
        const cancelNow = new Date();
        await tx
          .update(jobs)
          .set(
            asUpdate(jobs, {
              state: 'cancelled',
              stage: 'cancelled',
              savePending: false,
              workerId: null,
              claimToken: null,
              terminalAt: cancelNow,
              updatedAt: cancelNow,
            }),
          )
          .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.claimToken, claimToken)));
        return { cancelled: true, libraryAssets: [] };
      }

      const commitNow = new Date();
      const [wsMeta] = await tx
        .select({ workspaceType: workspaces.workspaceType, ownerUserId: workspaces.ownerUserId })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
        .limit(1);
      const defaultVisibility = defaultVisibilityForWorkspace(
        wsMeta?.workspaceType === 'team' ? 'team' : 'personal',
      );
      const resolvedOwnerUserId =
        spec.ownerUserId ?? (wsMeta?.workspaceType !== 'team' ? wsMeta?.ownerUserId ?? null : null);
      const libraryAssets: Array<{ assetId: string; versionId: string; sha256: string }> = [];
      if (deps.libraryQuotaHardBlockEnabled) {
        await lockWorkspaceLibraryQuota(tx, workspaceId);
        const generationAllowed = await refreshLibraryCopyReservation(tx, workspaceId, jobId, totalOutputBytes, deps.libraryQuotaReservationTtlSec, generationCommitLimit, true, deps.libraryQuotaFailOpen, generationRequestId);
        if (!generationAllowed) throw new CloudError('LIBRARY_QUOTA_EXCEEDED', 'Generation library quota is full', { status: 413 });
      }
      if (s3FallbackOutputs.length > 0) {
        const applyDeltas = deps.applyBlobDeltas ?? applyWorkspaceBlobRefDeltas;
        await applyDeltas(tx, workspaceId, normalizeBlobRefDeltas(s3FallbackOutputs.map((entry) => entry.delta)));
      }

      for (const [index, item] of preparedOutputs.entries()) {
        let assetId: string | undefined = placements[index].assetId;
        const found = await tx
          .select({ id: assets.id })
          .from(assets)
          .where(and(eq(assets.id, assetId), eq(assets.workspaceId, workspaceId)))
          .for('update')
          .limit(1);
        if (found.length === 0) {
          if (index === 0 && spec.assetId) assetId = deterministicUuid(`${jobId}:asset:${index}`);
          await tx.insert(assets).values(
            asInsert(assets, {
              id: assetId,
              workspaceId,
              ownerUserId: resolvedOwnerUserId,
              ownerMemberId: spec.amrWorkspaceMemberId ?? null,
              visibility: defaultVisibility,
              name: preparedOutputs.length > 1 ? `${spec.assetName} (${index + 1})` : spec.assetName,
              modality: item.probed.modality,
              trashed: false,
              trashedAt: null,
              createdAt: commitNow,
              updatedAt: commitNow,
            }),
          );
        }

        const versionId = placements[index].versionId;
        const shelfLocation = locations[index];
        await tx.insert(assetVersions).values(
          asInsert(assetVersions, {
            id: versionId,
            workspaceId,
            assetId,
            source: 'generated',
            filename: `media.${item.probed.extension}`,
            displayName: spec.assetName,
            sha256: item.sha256,
            sizeBytes: item.sizeBytes,
            mimeType: item.probed.mimeType,
            width: item.probed.width ?? null,
            height: item.probed.height ?? null,
            durationSec: item.probed.durationSec ?? null,
            prompt: spec.prompt,
            model: `opendesign:${spec.modelId}`,
            parameters: spec.parameters,
            references: referencesJson,
            parentVersionId: index === 0 ? spec.parentVersionId ?? null : null,
            jobId,
            providerResult: pollResult?.metadata ?? null,
            ...(shelfLocation ? locationColumns(shelfLocation) : {}),
            createdAt: commitNow,
          }),
        );

        await tx
          .update(assets)
          .set(asUpdate(assets, { currentVersionId: versionId, updatedAt: commitNow }))
          .where(and(eq(assets.id, assetId), eq(assets.workspaceId, workspaceId)));

        libraryAssets.push({ assetId, versionId, sha256: item.sha256 });
      }

      const resultJson = {
        remoteId,
        libraryAssets,
        ...(pollResult?.metadata ? { providerResult: pollResult.metadata } : {}),
        ...(retrySaveRequestId ? { retrySaveRequestId } : {}),
      };

      await tx
        .update(jobs)
        .set(
          asUpdate(jobs, {
            state: 'completed',
            stage: 'completed',
            progress: 100,
            savePending: false,
            failureStage: null,
            errorCode: null,
            errorMessage: null,
            workerId: null,
            claimToken: null,
            resultJson,
            terminalAt: commitNow,
            updatedAt: commitNow,
          }),
        )
        .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.claimToken, claimToken)));
      await settleGenerationReservation(tx, 'committed');

      return { cancelled: false, libraryAssets };
    });

    let commitAttempt = 0;
    const committedResult: {
      cancelled: boolean;
      libraryAssets: Array<{ assetId: string; versionId: string; sha256: string }>;
    } = s3FallbackOutputs.length > 0
      ? await withBlobGcRetry(async () => {
          if (commitAttempt > 0) {
            for (const entry of s3FallbackOutputs) {
              await uploadLocalFileToWorkspaceBlob(
                deps.storage,
                entry.delta.s3Key!,
                entry.localPath,
                entry.delta.sizeBytes!,
                entry.delta.mimeType!,
              );
            }
          }
          commitAttempt += 1;
          return commitOnce();
        })
      : await commitOnce();

    if (committedResult.cancelled) {
      await settleGenerationReservation(deps.db, 'released');
      await cleanupUncommittedLibraryLocations();
      await publishProgress('cancelled', 'cancelled', 0);
      emitMediaResult('cancelled', 0);
      return { jobId, state: 'cancelled' };
    }
    pgCommitted = true;

    if (deps.libraryQuotaHardBlockEnabled) await thumbnails.publish(jobId);
    const finalPayload = { remoteId, libraryAssets: committedResult.libraryAssets };
    const metricCtx = resolveMetricContext();
    if (currentSaveRetryCount >= 1) {
      recordMediaSavePendingRetry({
        attempt: currentSaveRetryCount,
        outcome: 'recovered',
        ...metricCtx,
      });
    }
    recordMediaAssetPersist({
      outcome: retrySave || currentSaveRetryCount >= 1 ? 'retry_recovered' : 'succeeded',
      failureCode: 'none',
      ...metricCtx,
    });
    if (!spec.requireSignupGrant) await clearMediaBalanceCircuit(workspaceId, { redis: deps.balanceCircuitRedis });
    await publishProgress('completed', 'completed', 100, { resultJson: finalPayload });
    emitMediaResult('completed', committedResult.libraryAssets.length);
    return { jobId, state: 'completed', ...finalPayload };
  } catch (error) {
    if (error instanceof ClaimTokenLostError) {
      claimTokenLost = true;
    }
    let persistedRejection: TerminalMediaJobError | undefined;
    if (claimedJob && !terminalHandled) {
      // Finish partial uncommitted Shelf cleanup while holding `claimToken` (before cancelled/queued/failed transitions).
      await cleanupUncommittedLibraryLocations();
      const isCancelled = abortController.signal.aborted || isMediaJobCancelledError(error);
      const now = new Date();
      if (isCancelled) {
        try {
          await deps.db
            .update(jobs)
            .set(
              asUpdate(jobs, {
                state: 'cancelled',
                stage: 'cancelled',
                savePending: false,
                failureStage: null,
                workerId: null,
                claimToken: null,
                terminalAt: now,
                updatedAt: now,
              }),
            )
            .where(
              and(
                eq(jobs.id, jobId),
                eq(jobs.workspaceId, workspaceId),
                claimedFromRunning ? eq(jobs.claimToken, claimToken) : eq(jobs.state, 'queued'),
              ),
            );
        } catch {
          // fail-open: best-effort terminal persistence during cancellation.
        }
        // fail-open: cancellation must not fail because cleanup could not reach the ledger.
        await settleGenerationReservation(deps.db, 'released').catch(() => {});
        await publishProgress('cancelled', 'cancelled', 0);
        emitMediaResult('cancelled', 0);
      } else {
        const stageAtFailure = currentStage as V2GenerationFailureStage;
        const isSavePersistenceStage = savePending && (stageAtFailure === 'save' || retrySave);
        const canScheduleSavePendingRetry =
          isSavePersistenceStage
          && !pollFailedNonRetryable
          && Boolean(remoteId)
          && isRetryableSavePendingError(error)
          && Boolean(deps.scheduleSavePendingRetry || deps.delayJob)
          && currentSaveRetryCount < savePendingRetryDelays.length;

        let failedScheduleExpectedRetry: ExpectedSavePendingRetryMatch | null = null;
        let failedScheduleRestoredInputPayload: Record<string, unknown> | null = null;

        if (canScheduleSavePendingRetry) {
          const requeueResult = await attemptSavePendingRetryRequeue({
            db: deps.db,
            logger: deps.logger,
            workerId: deps.workerId,
            jobId,
            workspaceId,
            claimToken,
            now,
            rawInputRecord,
            currentSaveRetryCount,
            retryCycle: parsedSpec?.attemptNo ?? 1,
            savePendingRetryDelays,
            defaultDelayMs: DEFAULT_SAVE_PENDING_RETRY_DELAYS_MS[0],
            scheduleSavePendingRetry: deps.scheduleSavePendingRetry,
            delayJob: deps.delayJob,
            metricCtx: resolveMetricContext(),
          });
          if (requeueResult.kind === 'cancelled') {
            // fail-open: cancellation must not fail because cleanup could not reach the ledger.
            await settleGenerationReservation(deps.db, 'released').catch(() => {});
            await publishProgress('cancelled', 'cancelled', 0);
            emitMediaResult('cancelled', 0);
            terminalHandled = true;
            return { jobId, state: 'cancelled' };
          }
          if (requeueResult.kind === 'requeued') {
            await publishProgress('queued', 'saving', 92, { nextAttemptAt: requeueResult.nextAttemptAt });
            terminalHandled = true;
            return {
              jobId,
              state: 'requeued',
              stage: 'saving',
              savePending: true,
              saveRetryCount: requeueResult.nextSaveRetryCount,
              delayMs: requeueResult.delayMs,
            };
          }
          failedScheduleExpectedRetry = requeueResult.failedScheduleExpectedRetry;
          failedScheduleRestoredInputPayload = requeueResult.failedScheduleRestoredInputPayload;
        }

        const { errorCode, errorMessage, rawUpstreamCode, ...details } = generationFailureDetails(error);
        let finalizedState: 'failed' | 'cancelled' | null = null;
        try {
          const terminalFailureCondition = claimedFromRunning
            ? failedScheduleExpectedRetry
              ? or(
                  and(eq(jobs.claimToken, claimToken), eq(jobs.state, 'running')),
                  and(
                    eq(jobs.state, 'queued'),
                    isNull(jobs.claimToken),
                    buildSavePendingRetryMatchWhere(failedScheduleExpectedRetry),
                  ),
                )
              : and(eq(jobs.claimToken, claimToken), eq(jobs.state, 'running'))
            : eq(jobs.state, 'queued');
          const updatedFailed = await deps.db
            .update(jobs)
            .set(
              asUpdate(jobs, {
                state: 'failed',
                stage: 'failed',
                failureStage: savePending ? 'saving' : 'generate',
                savePending,
                errorCode,
                errorMessage,
                ...details,
                ...(receiptForResume ? { remoteId: receiptForResume, remoteTerminal: false } : {}),
                ...(savePending ? {} : { workerId: null, claimToken: null }),
                ...(failedScheduleRestoredInputPayload ? { inputPayload: failedScheduleRestoredInputPayload } : {}),
                ...(pollFailureResultJson ? { resultJson: pollFailureResultJson } : {}),
                terminalAt: now,
                updatedAt: now,
              }),
            )
            .where(
              and(
                eq(jobs.id, jobId),
                eq(jobs.workspaceId, workspaceId),
                terminalFailureCondition,
              ),
            )
            .returning();
          if (updatedFailed.length > 0) {
            finalizedState = 'failed';
          } else {
            const updatedCancelled = await deps.db
              .update(jobs)
              .set(
                asUpdate(jobs, {
                  state: 'cancelled',
                  stage: 'cancelled',
                  savePending: false,
                  workerId: null,
                  claimToken: null,
                  terminalAt: now,
                  updatedAt: now,
                }),
              )
              .where(
                and(
                  eq(jobs.id, jobId),
                  eq(jobs.workspaceId, workspaceId),
                  claimedFromRunning
                    ? and(eq(jobs.claimToken, claimToken), eq(jobs.state, 'cancelling'))
                    : eq(jobs.state, 'cancelling'),
                ),
              )
              .returning();
            if (updatedCancelled.length > 0) {
              finalizedState = 'cancelled';
            }
          }
        } catch {
          // fail-open: best-effort terminal persistence during failure handling.
        }
        if (finalizedState === 'failed' || finalizedState === 'cancelled') {
          // fail-open: reservation cleanup must not hide the original generation failure.
          await settleGenerationReservation(deps.db, 'released').catch(() => {});
        }
        if (finalizedState === 'cancelled') {
          await publishProgress('cancelled', 'cancelled', 0);
          emitMediaResult('cancelled', 0);
          return { jobId, state: 'cancelled' };
        }
        if (finalizedState === 'failed') {
          persistedRejection = persistedGenerationRejection(error, name === 'generate_media' && submitRefused);
          await publishProgress('failed', 'failed', 0, {
            errorCode,
            errorMessage,
            remoteTerminal: false,
          });
          const finalCode = pollTimedOut ? 'UPSTREAM_TIMEOUT' : errorCode;
          await handleConfirmedBalanceFailure(finalCode, rawUpstreamCode, {
            outcomeUnknown: error instanceof GatewayError ? Boolean(error.outcomeUnknown) : false,
            retryable: error instanceof GatewayError ? Boolean(error.retryable) : false,
            callCtx: parsedSpec
              ? {
                  workspaceId,
                  externalWorkspaceId: resolvedExternalWorkspaceId ?? undefined,
                  externalUserId: parsedSpec.externalUserId,
                  appUserId: parsedSpec.appUserId,
                  amrWorkspaceMemberId: parsedSpec.amrWorkspaceMemberId,
                  amrWorkspaceRole: parsedSpec.amrWorkspaceRole,
                  amrWorkspaceLifecycleState: parsedSpec.amrWorkspaceLifecycleState,
                  signal: abortController.signal,
                }
              : undefined,
          });
          emitMediaResult('failed', 0, {
            errorCode: finalCode,
            stage: currentStage,
            // A local crash or worker cap has no upstream response to attribute.
            upstreamErrorCode: claimedFromRunning && error instanceof GatewayError && error.status !== undefined
              ? upstreamTrackingCode(rawUpstreamCode, error.code)
              : rawUpstreamCode,
            gateway: error instanceof GatewayError ? error : undefined,
            errorMessage,
            error,
          });
          if (isSavePersistenceStage) {
            const metricCtx = resolveMetricContext();
            const persistFailInfo = classifyGenerationFailure(finalCode, currentStage, rawUpstreamCode);
            if (currentSaveRetryCount >= 1) {
              recordMediaSavePendingRetry({
                attempt: currentSaveRetryCount,
                outcome: 'failed',
                ...metricCtx,
              });
            }
            recordMediaAssetPersist({
              outcome: 'failed_exhausted',
              failureCode: persistFailInfo.failureCode,
              ...metricCtx,
            });
          }
        }
      }
    }
    throw persistedRejection ?? error;
  } finally {
    await cleanupUncommittedLibraryLocations();
    // fail-open: best-effort listener cleanup must not interrupt removal of the worker's temporary files.
    if (unsubscribeCancel) await unsubscribeCancel().catch(() => {});
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
