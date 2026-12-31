import { randomUUID } from 'node:crypto';
import { and, eq, isNull, lte, sql } from 'drizzle-orm';
import type { V2BillingRoute, V2Caller } from '../../tracking/v2/enums.ts';
import { CloudError } from '../contracts/errors.ts';
import type { JobProgressEvent } from '../contracts/events.ts';
import type { MediaGenerateJobName } from '../contracts/jobs.ts';
import type { Database, DbExecutor } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import type { AssetModality } from '../db/schema/blobs-assets.ts';
import { jobs } from '../db/schema/jobs.ts';
import type { Logger } from '../infra/logger.ts';
import { claimInterruptedSubmission, type SubmissionCheckpoint } from './media-submission-checkpoint.ts';
import type { LibraryFileLocation } from '../services/shelf-asset-store.ts';
import { parseLocation } from './media-location.ts';
import type { MediaQueueCoordinationStore } from './media-queue-coordination.ts';
import {
  buildSavePendingRetryMatchWhere,
  claimMediaJobWithRunningCap,
  computeBusyRequeueDelayMs,
  computeConcurrencyRequeueDelayMs,
  countWorkspaceRunningMediaJobs,
  defaultMaxBusyQueueWindowMs,
  defaultMaxBusyRequeues,
  defaultMaxServerBusyBudgetMs,
  extractQueuedSavePendingRetry,
  matchesExpectedSavePendingRetry,
  type CloudBusyClassification,
  type ExpectedSavePendingRetryMatch,
  type PersistedSavePendingRetry,
} from './media-queue-policy.ts';

export interface UploadedReferenceRecord {
  readonly remoteAssetId: string;
  readonly role?: 'first_frame' | 'last_frame' | 'reference';
}

export interface ParsedGenerationInput {
  requireSignupGrant?: boolean;
  preserveVideoParameters?: true;
  modality: AssetModality;
  mode: 'text-to-image' | 'text-to-video' | 'image-to-video' | 'text-to-audio' | 'text-to-speech';
  modelId: string;
  prompt: string;
  parameters: Record<string, unknown>;
  assetId?: string;
  assetName: string;
  parentVersionId?: string;
  references: Array<{
    assetId: string;
    versionId: string;
    sha256: string;
    mimeType: string;
    role?: 'first_frame' | 'last_frame' | 'reference';
    location?: LibraryFileLocation;
  }>;
  externalWorkspaceId?: string;
  externalUserId?: string;
  appUserId?: string;
  ownerUserId?: string;
  accountId?: string;
  amrWorkspaceMemberId?: string;
  amrWorkspaceRole?: 'owner' | 'admin' | 'member';
  amrWorkspaceLifecycleState?: string;
  workspaceType?: 'personal' | 'team' | 'none';
  attemptNo: number;
  modelProvider: string;
  capabilityId?: string;
  billingRoute: V2BillingRoute;
  caller: V2Caller;
  clientApp?: string;
  studio?: string;
  workType?: string;
  workId?: string;
  chatId?: string;
  turnId?: string;
  traceId?: string;
  submitIdempotencyKey?: string;
  busyQueueReason?: 'concurrency_limit' | 'server_busy';
  busyRequeueCount: number;
  serverBusyBudgetMs: number;
  concurrencyRequeueCount: number;
  busyWindowStartedAt?: number;
  pollAttempts: number;
  transientPollErrors: number;
  uploadGeneration: number;
  attemptQueuedAtMs?: number;
  savePendingRetryCount: number;
  savePendingRetryToken?: string;
  isSynthetic: boolean;
  isInternal: boolean;
  surface?: string;
  cachedUploadedInputs: UploadedReferenceRecord[];
}

export function isLegacyMcpJob(raw: Record<string, unknown>): boolean {
  // Pilot also used these MCP surfaces. Preserve the settings without inferring caller identity.
  return raw.caller === undefined && raw.preserveVideoParameters === undefined
    && (raw.entrySurface === 'mcp_media_use' || raw.entrySurface === 'mcp_assets_use');
}

export function parseMediaGenerationInput(raw: Record<string, unknown>): ParsedGenerationInput {
  const modalityRaw = raw.modality;
  if (modalityRaw !== 'image' && modalityRaw !== 'video' && modalityRaw !== 'audio') {
    throw new CloudError('INVALID_ARGUMENT', `Invalid generation modality: ${String(modalityRaw)}`, { status: 400 });
  }
  const modeRaw = raw.mode;
  const mode: ParsedGenerationInput['mode'] =
    modeRaw === 'text-to-image'
    || modeRaw === 'text-to-video'
    || modeRaw === 'image-to-video'
    || modeRaw === 'text-to-audio'
    || modeRaw === 'text-to-speech'
      ? modeRaw
      : modalityRaw === 'image'
        ? 'text-to-image'
        : modalityRaw === 'video'
          ? 'text-to-video'
          : 'text-to-audio';
  const modelId = typeof raw.modelId === 'string' && raw.modelId.trim() ? raw.modelId.trim() : '';
  if (!modelId) {
    throw new CloudError('INVALID_ARGUMENT', 'Generation job is missing modelId', { status: 400 });
  }
  const prompt = typeof raw.prompt === 'string' ? raw.prompt : '';
  const parameters =
    raw.parameters && typeof raw.parameters === 'object' && !Array.isArray(raw.parameters)
      ? (raw.parameters as Record<string, unknown>)
      : {};
  const assetName =
    typeof raw.assetName === 'string' && raw.assetName.trim()
      ? raw.assetName.trim().slice(0, 200)
      : typeof raw.title === 'string' && raw.title.trim()
        ? raw.title.trim().slice(0, 200)
        : `Generated ${modalityRaw}`;
  const nonNegInt = (v: unknown, fallback = 0): number =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : fallback;
  const posNum = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
  const trimmedStr = (v: unknown): string | undefined =>
    typeof v === 'string' && v.trim() ? v.trim() : undefined;
  const rawRefs = Array.isArray(raw.references) ? raw.references : [];
  const references = rawRefs
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .filter(
      (entry) =>
        typeof entry.assetId === 'string'
        && typeof entry.versionId === 'string'
        && typeof entry.sha256 === 'string'
        && typeof entry.mimeType === 'string',
    )
    .map((entry) => ({
      assetId: entry.assetId as string,
      versionId: entry.versionId as string,
      sha256: entry.sha256 as string,
      mimeType: entry.mimeType as string,
      role:
        entry.role === 'first_frame' || entry.role === 'last_frame' || entry.role === 'reference'
          ? (entry.role as 'first_frame' | 'last_frame' | 'reference')
          : undefined,
      location: parseLocation(entry.location),
    }));

  if (raw.requireSignupGrant === true && (references.length !== rawRefs.length
    || (raw.references !== undefined && !Array.isArray(raw.references)))) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid signup image reference in queued job.', { status: 400 });
  }

  return {
    ...(raw.requireSignupGrant === true ? { requireSignupGrant: true } : {}),
    ...(modalityRaw === 'video' && (raw.caller === 'external_client' || raw.preserveVideoParameters === true || isLegacyMcpJob(raw))
      ? { preserveVideoParameters: true } : {}),
    modality: modalityRaw,
    mode,
    modelId,
    prompt,
    parameters,
    assetId: typeof raw.assetId === 'string' ? raw.assetId : undefined,
    assetName,
    parentVersionId: typeof raw.parentVersionId === 'string' ? raw.parentVersionId : undefined,
    references,
    externalWorkspaceId: typeof raw.externalWorkspaceId === 'string' ? raw.externalWorkspaceId : undefined,
    externalUserId: typeof raw.externalUserId === 'string' ? raw.externalUserId : undefined,
    appUserId: typeof raw.appUserId === 'string' ? raw.appUserId : undefined,
    ownerUserId:
      typeof raw.ownerUserId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.ownerUserId)
        ? raw.ownerUserId
        : undefined,
    accountId: typeof raw.accountId === 'string' ? raw.accountId : undefined,
    amrWorkspaceMemberId: typeof raw.amrWorkspaceMemberId === 'string' ? raw.amrWorkspaceMemberId : undefined,
    amrWorkspaceRole:
      raw.amrWorkspaceRole === 'owner' || raw.amrWorkspaceRole === 'admin' || raw.amrWorkspaceRole === 'member'
        ? raw.amrWorkspaceRole
        : undefined,
    amrWorkspaceLifecycleState:
      typeof raw.amrWorkspaceLifecycleState === 'string' ? raw.amrWorkspaceLifecycleState : undefined,
    workspaceType:
      raw.workspaceType === 'personal' || raw.workspaceType === 'team' || raw.workspaceType === 'none'
        ? raw.workspaceType
        : undefined,
    attemptNo: typeof raw.attemptNo === 'number' && Number.isInteger(raw.attemptNo) && raw.attemptNo >= 1 ? raw.attemptNo : 1,
    modelProvider: trimmedStr(raw.modelProvider) ?? 'opendesign_gateway',
    capabilityId: trimmedStr(raw.capabilityId),
    billingRoute: raw.billingRoute === 'byok' ? 'byok' : 'platform',
    caller: raw.caller === 'user' || raw.caller === 'own_agent' || raw.caller === 'external_client' ? raw.caller : 'user',
    clientApp: typeof raw.clientApp === 'string' ? raw.clientApp : undefined,
    studio: typeof raw.studio === 'string' ? raw.studio : undefined,
    workType: typeof raw.workType === 'string' ? raw.workType : undefined,
    workId: typeof raw.workId === 'string' ? raw.workId : undefined,
    chatId: typeof raw.chatId === 'string' ? raw.chatId : undefined,
    turnId: typeof raw.turnId === 'string' ? raw.turnId : undefined,
    traceId: typeof raw.traceId === 'string' ? raw.traceId : undefined,
    submitIdempotencyKey: trimmedStr(raw.__submitIdempotencyKey),
    busyQueueReason:
      raw.__busyQueueReason === 'concurrency_limit' || raw.__busyQueueReason === 'server_busy'
        ? raw.__busyQueueReason
        : undefined,
    busyRequeueCount: nonNegInt(raw.__busyRequeueCount),
    serverBusyBudgetMs: typeof raw.__serverBusyBudgetMs === 'number' && Number.isFinite(raw.__serverBusyBudgetMs) && raw.__serverBusyBudgetMs >= 0 ? raw.__serverBusyBudgetMs : 0,
    concurrencyRequeueCount: nonNegInt(raw.__concurrencyRequeueCount),
    busyWindowStartedAt: posNum(raw.__busyWindowStartedAt),
    pollAttempts: nonNegInt(raw.__pollAttempts),
    transientPollErrors: nonNegInt(raw.__transientPollErrors),
    uploadGeneration: nonNegInt(raw.__uploadGeneration),
    attemptQueuedAtMs: posNum(raw.__attemptQueuedAtMs),
    savePendingRetryCount: nonNegInt(raw.__savePendingRetryCount),
    savePendingRetryToken: trimmedStr(raw.__savePendingRetryToken),
    isSynthetic:
      raw.isSynthetic === true
      || raw.is_synthetic === true
      || raw.is_synthetic === 1
      || raw.is_synthetic === '1',
    isInternal:
      raw.isInternal === true
      || raw.is_internal === true
      || raw.is_internal === 1
      || raw.is_internal === '1',
    surface: trimmedStr(raw.surface),
    cachedUploadedInputs: Array.isArray(raw.__cachedUploadedInputs)
      ? raw.__cachedUploadedInputs
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
          .filter((entry) => typeof entry.remoteAssetId === 'string' && entry.remoteAssetId.trim().length > 0)
          .map((entry) => ({
            remoteAssetId: (entry.remoteAssetId as string).trim(),
            ...(entry.role === 'first_frame' || entry.role === 'last_frame' || entry.role === 'reference'
              ? { role: entry.role }
              : {}),
          }))
      : [],
  };
}

export type ClaimMediaJobOutcome =
  | { kind: 'claimed'; row: typeof jobs.$inferSelect; recovering?: SubmissionCheckpoint }
  | { kind: 'submission_leased'; delayMs: number }
  | { kind: 'cap_exceeded'; row: typeof jobs.$inferSelect }
  | { kind: 'poll_cap_exceeded'; row: typeof jobs.$inferSelect }
  | { kind: 'skipped'; terminal?: boolean; pendingSaveRetry?: PersistedSavePendingRetry }
  | { kind: 'crashed_pre_submit'; row: typeof jobs.$inferSelect; message: string };

export async function claimOrTakeOverMediaJob(params: {
  db: Database;
  jobId: string;
  workspaceId: string;
  name: MediaGenerateJobName;
  workerId: string;
  claimToken: string;
  runningCap: number;
  staleClaimTimeoutMs: number;
  expectedSaveRetry?: ExpectedSavePendingRetryMatch;
  rejectSavePendingQueued?: boolean;
  canDeferPollWakeup?: boolean;
  now?: Date;
}): Promise<ClaimMediaJobOutcome> {
  const { db, jobId, workspaceId, name, workerId, claimToken, runningCap, staleClaimTimeoutMs } = params;
  const now = params.now ?? new Date();
  const retrySave = name === 'retry_save_generation';
  const expectedSaveRetry: ExpectedSavePendingRetryMatch | undefined = retrySave
    ? (params.expectedSaveRetry ?? { expectedSaveRetryCount: 0 })
    : undefined;

  const queuedClaim = await claimMediaJobWithRunningCap({
    db, jobId, workspaceId, name, workerId, claimToken, runningCap, expectedSaveRetry,
    rejectSavePendingQueued: params.rejectSavePendingQueued, now,
  });
  if (queuedClaim.kind === 'claimed') return { kind: 'claimed', row: queuedClaim.job };
  if (queuedClaim.kind === 'cap_exceeded') return { kind: 'cap_exceeded', row: queuedClaim.job };

  const readCandidate = async () => {
    if (typeof db.select !== 'function') return undefined;
    const retryQuery = db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId)));
    const retryRows = typeof retryQuery?.limit === 'function' ? await retryQuery.limit(1) : await retryQuery;
    return Array.isArray(retryRows) ? (retryRows[0] as typeof jobs.$inferSelect | undefined) : undefined;
  };
  const isStale = (row: typeof jobs.$inferSelect) =>
    row.claimToken !== null
    && row.updatedAt instanceof Date
    && now.getTime() - row.updatedAt.getTime() >= staleClaimTimeoutMs;
  const snapshot = await readCandidate();
  if (
    !snapshot
    || typeof snapshot.id !== 'string'
    || (snapshot.state !== 'running' && snapshot.state !== 'cancelling')
  ) {
    const pendingSaveRetry = extractQueuedSavePendingRetry(snapshot);
    return {
      kind: 'skipped',
      terminal: snapshot?.state === 'cancelled' || snapshot?.state === 'failed',
      ...(pendingSaveRetry ? { pendingSaveRetry } : {}),
    };
  }

  if (retrySave && (!snapshot.savePending || !snapshot.remoteId)) {
    return { kind: 'skipped' };
  }
  if (retrySave && expectedSaveRetry && !matchesExpectedSavePendingRetry(snapshot.inputPayload, expectedSaveRetry)) {
    return { kind: 'skipped' };
  }

  // SQL now() retains sub-millisecond precision on cancellation. Wait through
  // the last partial millisecond before testing the stale cutoff in PostgreSQL.
  if (snapshot.state === 'cancelling' && snapshot.claimToken && snapshot.updatedAt instanceof Date
    && params.canDeferPollWakeup && snapshot.updatedAt.getTime() + staleClaimTimeoutMs >= now.getTime()) {
    return { kind: 'submission_leased', delayMs: Math.max(10, snapshot.updatedAt.getTime() + staleClaimTimeoutMs - now.getTime()) };
  }

  let candidate = snapshot;
  if (!snapshot.remoteId) {
    const stale = isStale(snapshot);
    const outcome = await claimInterruptedSubmission(params, snapshot, now, stale);
    if (outcome) return outcome;
    if (!stale) return { kind: 'skipped' };
    // The owner may have persisted an ID or yielded to polling since our read.
    const latest = await readCandidate();
    if (!latest?.remoteId) {
      return { kind: 'skipped' };
    }
    candidate = latest;
  }

  if (candidate.state !== 'running' && candidate.state !== 'cancelling') return { kind: 'skipped' };
  const isUnlockedPollWakeup = !retrySave && candidate.claimToken === null && Boolean(candidate.remoteId);
  if ((isUnlockedPollWakeup || isStale(candidate)) && candidate.remoteId) {
    const nextStage = candidate.stage && candidate.stage !== 'claiming' ? candidate.stage : retrySave ? 'saving' : 'polling';
    const buildClaimPatch = (state: 'running' | 'cancelling') =>
      asUpdate(jobs, {
        state,
        stage: nextStage,
        progress: Math.max(Number(candidate.progress ?? 0), 25),
        workerId,
        claimToken,
        startedAt: candidate.startedAt ?? now,
        updatedAt: now,
      });
    const enforcePollCap = isUnlockedPollWakeup && candidate.state === 'running' && Boolean(params.canDeferPollWakeup) && runningCap > 0;
    if (enforcePollCap) {
      const resolveCappedFallback = async (tx: DbExecutor): Promise<ClaimMediaJobOutcome> => {
        if (typeof tx.select !== 'function') return { kind: 'skipped' };
        const q = tx.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId)));
        const rows = typeof q?.limit === 'function' ? await q.limit(1) : await q;
        const latest = Array.isArray(rows) ? (rows[0] as typeof jobs.$inferSelect | undefined) : undefined;
        if (latest?.state === 'cancelling' && latest.claimToken === null) {
          const cancelledClaim = await tx
            .update(jobs)
            .set(buildClaimPatch('cancelling'))
            .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.state, 'cancelling'), isNull(jobs.claimToken)))
            .returning();
          return cancelledClaim.length > 0 ? { kind: 'claimed', row: cancelledClaim[0]! } : { kind: 'skipped' };
        }
        return latest?.state === 'running' && latest.claimToken === null
          ? { kind: 'poll_cap_exceeded', row: latest }
          : { kind: 'skipped' };
      };
      const claimUnlockedWithCap = async (tx: DbExecutor): Promise<ClaimMediaJobOutcome> => {
        if (typeof (tx as { execute?: unknown }).execute === 'function') {
          await (tx as { execute: (q: unknown) => Promise<unknown> }).execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 7848))`,
          );
        }
        const activeClaims = await countWorkspaceRunningMediaJobs(tx, workspaceId, jobId);
        if (activeClaims >= runningCap) {
          return resolveCappedFallback(tx);
        }
        const claimed = await tx
          .update(jobs)
          .set(buildClaimPatch('running'))
          .where(
            and(
              eq(jobs.id, jobId),
              eq(jobs.workspaceId, workspaceId),
              eq(jobs.state, 'running'),
              isNull(jobs.claimToken),
              sql`(SELECT count(*) FROM ${jobs} AS og_running WHERE og_running.workspace_id = ${workspaceId} AND og_running.kind = 'media_generate' AND og_running.state = 'running' AND og_running.claim_token IS NOT NULL AND og_running.id <> ${jobId}) < ${runningCap}`,
            ),
          )
          .returning();
        return claimed.length > 0 ? { kind: 'claimed', row: claimed[0]! } : resolveCappedFallback(tx);
      };
      return typeof (db as { transaction?: unknown }).transaction === 'function'
        ? db.transaction(claimUnlockedWithCap)
        : claimUnlockedWithCap(db);
    }

    const claimedRows = await db
      .update(jobs)
      .set(buildClaimPatch(candidate.state))
      .where(
        and(
          eq(jobs.id, jobId),
          eq(jobs.workspaceId, workspaceId),
          eq(jobs.state, candidate.state),
          eq(jobs.remoteId, candidate.remoteId),
          // Recheck expiry in PostgreSQL. A JS Date loses sub-millisecond lease
          // precision, and a heartbeat after the read must prevent takeover.
          candidate.claimToken !== null
            ? lte(jobs.updatedAt, new Date(now.getTime() - staleClaimTimeoutMs))
            : eq(jobs.updatedAt, candidate.updatedAt),
          candidate.claimToken === null ? isNull(jobs.claimToken) : eq(jobs.claimToken, candidate.claimToken),
          retrySave && expectedSaveRetry ? buildSavePendingRetryMatchWhere(expectedSaveRetry) : undefined,
        ),
      )
      .returning();
    if (claimedRows.length > 0) {
      return { kind: 'claimed', row: claimedRows[0]! };
    }
  }

  return { kind: 'skipped' };
}

export async function tryCooperativeMediaBusyRequeue(params: {
  busy: CloudBusyClassification;
  fromPacingGate?: boolean;
  countAsUpstreamBusyRequeue?: boolean;
  claimedFromRunning: boolean;
  delayJob?: (delayMs: number) => Promise<void>;
  isGenerateMedia: boolean;
  savePending: boolean;
  aborted: boolean;
  spec: ParsedGenerationInput;
  maxConcurrencyQueueWindowMs?: number;
  maxBusyRequeues?: number;
  maxBusyQueueWindowMs?: number;
  videoBusyQueueWindowMs?: number;
  busyBaseDelayMs?: number;
  jitterUnit?: () => number;
  concurrencyCooldownMs: number;
  coordination?: MediaQueueCoordinationStore;
  activeSubmitIdempotencyKey: string;
  rawInputRecord: Record<string, unknown>;
  uploadedInputsSnapshot: UploadedReferenceRecord[];
  db: Database;
  jobId: string;
  workspaceId: string;
  workerId: string;
  claimToken: string;
  logger: Logger;
  publishProgress: (
    state: JobProgressEvent['state'],
    stage: string,
    progress: number,
    extra?: Partial<JobProgressEvent>,
  ) => Promise<void>;
  onCancelled: () => void;
  onSettledYield: () => void;
}): Promise<Record<string, unknown> | null> {
  const { busy, delayJob, isGenerateMedia, savePending, aborted, spec, claimedFromRunning } = params;
  if (!busy.canRequeue || !delayJob || !isGenerateMedia || savePending || aborted) {
    return null;
  }

  const countAsUpstream = params.countAsUpstreamBusyRequeue ?? true;
  const resolvedQueueReason = busy.queueReason ?? 'server_busy';
  const isPhase1ConcurrencyWait = resolvedQueueReason === 'concurrency_limit';
  const isWaitWindowYield = isPhase1ConcurrencyWait || !countAsUpstream;
  const nowMs = Date.now();
  const busyWindowStartedAt = spec.busyWindowStartedAt ?? nowMs;
  const elapsedInWaitWindowMs = Math.max(0, nowMs - busyWindowStartedAt);

  let delayMs: number;
  let nextBusyRequeueCount = spec.busyRequeueCount;
  let nextServerBusyBudgetMs = spec.serverBusyBudgetMs;
  let nextConcurrencyRequeueCount = spec.concurrencyRequeueCount;

  if (isWaitWindowYield) {
    if (isPhase1ConcurrencyWait) {
      nextConcurrencyRequeueCount = spec.concurrencyRequeueCount + 1;
    }
    const maxWaitWindowMs =
      params.maxConcurrencyQueueWindowMs
      ?? params.maxBusyQueueWindowMs
      ?? defaultMaxBusyQueueWindowMs(spec.modality, undefined, params.videoBusyQueueWindowMs);
    delayMs = isPhase1ConcurrencyWait
      ? computeConcurrencyRequeueDelayMs({
          retryAfterMs: busy.retryAfterMs,
          baseDelayMs: params.busyBaseDelayMs,
          jitterUnit: params.jitterUnit,
        })
      : computeBusyRequeueDelayMs({
          modality: spec.modality,
          requeueIndex: 1,
          retryAfterMs: busy.retryAfterMs,
          baseDelayMs: params.busyBaseDelayMs,
          jitterUnit: params.jitterUnit,
        });
    if (maxWaitWindowMs <= 0 || elapsedInWaitWindowMs + delayMs > maxWaitWindowMs) {
      return null;
    }
    if (isPhase1ConcurrencyWait && !params.fromPacingGate && params.coordination) {
      const cooldownTtl =
        busy.retryAfterMs !== undefined && busy.retryAfterMs > 0
          ? Math.min(busy.retryAfterMs, params.concurrencyCooldownMs)
          : params.concurrencyCooldownMs;
      await params.coordination.setConcurrencyCooldown(params.workspaceId, spec.modality, cooldownTtl);
    }
  } else {
    nextBusyRequeueCount = spec.busyRequeueCount + 1;
    const maxRequeues = params.maxBusyRequeues ?? defaultMaxBusyRequeues(spec.modality);
    if (nextBusyRequeueCount > maxRequeues) return null;
    delayMs = computeBusyRequeueDelayMs({
      modality: spec.modality,
      requeueIndex: nextBusyRequeueCount,
      retryAfterMs: busy.retryAfterMs,
      baseDelayMs: params.busyBaseDelayMs,
      jitterUnit: params.jitterUnit,
    });
    const maxServerBusyMs = params.maxBusyQueueWindowMs ?? defaultMaxServerBusyBudgetMs(spec.modality);
    nextServerBusyBudgetMs = spec.serverBusyBudgetMs + delayMs;
    if (maxServerBusyMs <= 0 || nextServerBusyBudgetMs > maxServerBusyMs) return null;
  }

  const nextSubmitKey =
    busy.kind === 'remote_terminal_busy' ? randomUUID() : params.activeSubmitIdempotencyKey;
  const requeueNow = new Date();
  const nextAttemptAt = requeueNow.getTime() + delayMs;
  const nextInputPayload: Record<string, unknown> = {
    ...params.rawInputRecord,
    __busyRequeueCount: nextBusyRequeueCount,
    __serverBusyBudgetMs: nextServerBusyBudgetMs,
    __concurrencyRequeueCount: nextConcurrencyRequeueCount,
    __busyWindowStartedAt: busyWindowStartedAt,
    __busyQueueReason: resolvedQueueReason,
    __busyNextAttemptAt: nextAttemptAt,
    __submitIdempotencyKey: nextSubmitKey,
    ...(params.uploadedInputsSnapshot.length > 0 ? { __cachedUploadedInputs: params.uploadedInputsSnapshot } : {}),
  };

  delete nextInputPayload.__velaSubmission;
  const updatedQueued = await params.db
    .update(jobs)
    .set(
      asUpdate(jobs, {
        state: 'queued',
        stage: 'queued_busy',
        progress: 0,
        remoteId: null,
        remoteTerminal: false,
        savePending: false,
        failureStage: null,
        errorCode: null,
        errorMessage: null,
        workerId: null,
        claimToken: null,
        deadlineAt: null,
        startedAt: null,
        inputPayload: nextInputPayload,
        updatedAt: requeueNow,
      }),
    )
    .where(
      and(
        eq(jobs.id, params.jobId),
        eq(jobs.workspaceId, params.workspaceId),
        claimedFromRunning
          ? and(eq(jobs.claimToken, params.claimToken), eq(jobs.state, 'running'))
          : eq(jobs.state, 'queued'),
      ),
    )
    .returning({ id: jobs.id });

  if (updatedQueued.length === 0) {
    const updatedCancelled = await params.db
      .update(jobs)
      .set(
        asUpdate(jobs, {
          state: 'cancelled',
          stage: 'cancelled',
          savePending: false,
          workerId: null,
          claimToken: null,
          terminalAt: requeueNow,
          updatedAt: requeueNow,
        }),
      )
      .where(
        and(
          eq(jobs.id, params.jobId),
          eq(jobs.workspaceId, params.workspaceId),
          claimedFromRunning
            ? and(eq(jobs.claimToken, params.claimToken), eq(jobs.state, 'cancelling'))
            : eq(jobs.state, 'cancelling'),
        ),
      )
      .returning({ id: jobs.id });
    if (updatedCancelled.length > 0) {
      await params.publishProgress('cancelled', 'cancelled', 0);
      params.onCancelled();
      params.onSettledYield();
      return { jobId: params.jobId, state: 'cancelled' };
    }
    if (!claimedFromRunning) {
      params.onSettledYield();
      return { skipped: true, jobId: params.jobId };
    }
    return null;
  }

  try {
    await delayJob(delayMs);
  } catch {
    if (claimedFromRunning) {
      try {
        await params.db
          .update(jobs)
          .set(
            asUpdate(jobs, {
              state: 'running',
              stage: 'claiming',
              workerId: params.workerId,
              claimToken: params.claimToken,
              updatedAt: new Date(),
            }),
          )
          .where(
            and(
              eq(jobs.id, params.jobId),
              eq(jobs.workspaceId, params.workspaceId),
              eq(jobs.state, 'queued'),
              isNull(jobs.claimToken),
            ),
          );
      } catch (rollbackErr) {
        params.logger.warn('Failed to reclaim job after BullMQ delay failure', {
          jobId: params.jobId,
          error: rollbackErr,
        });
      }
    }
    return null;
  }

  await params.publishProgress('queued', 'queued_busy', 0, {
    queueReason: resolvedQueueReason,
    nextAttemptAt,
  });
  params.onSettledYield();
  return {
    jobId: params.jobId,
    state: 'requeued',
    stage: 'queued_busy',
    queueReason: resolvedQueueReason,
    delayMs,
    requeueCount: isPhase1ConcurrencyWait ? nextConcurrencyRequeueCount : nextBusyRequeueCount,
  };
}

export async function yieldCooperativeMediaPoll(params: {
  delayJob?: (delayMs: number) => Promise<void>;
  db: Database;
  jobId: string;
  workspaceId: string;
  workerId: string;
  claimToken: string;
  remoteId: string;
  pollDeadline: number;
  nextStage: 'generating' | 'reconnecting' | 'awaiting_confirmation';
  nextProgress: number;
  prevTransientErrors: number;
  nextTransientErrors: number;
  delayMs: number;
  rawInputRecord: Record<string, unknown>;
  uploadedInputsSnapshot: UploadedReferenceRecord[];
  logger: Logger;
  publishProgress: (
    state: JobProgressEvent['state'],
    stage: string,
    progress: number,
    extra?: Partial<JobProgressEvent>,
  ) => Promise<void>;
  onCancelled: () => void;
  onSettledYield: () => void;
}): Promise<Record<string, unknown> | null> {
  if (!params.delayJob) return null;
  const yieldNow = new Date();
  const shouldWritePayload = params.nextTransientErrors !== params.prevTransientErrors;
  const yielded = await params.db
    .update(jobs)
    .set(
      asUpdate(jobs, {
        state: 'running',
        stage: params.nextStage,
        progress: params.nextProgress,
        deadlineAt: new Date(params.pollDeadline),
        workerId: null,
        claimToken: null,
        ...(shouldWritePayload
          ? {
              inputPayload: {
                ...params.rawInputRecord,
                __transientPollErrors: params.nextTransientErrors,
                ...(params.uploadedInputsSnapshot.length > 0
                  ? { __cachedUploadedInputs: params.uploadedInputsSnapshot }
                  : {}),
              },
            }
          : {}),
        updatedAt: yieldNow,
      }),
    )
    .where(
      and(
        eq(jobs.id, params.jobId),
        eq(jobs.workspaceId, params.workspaceId),
        eq(jobs.claimToken, params.claimToken),
        eq(jobs.state, 'running'),
      ),
    )
    .returning({ id: jobs.id });

  if (yielded.length === 0) {
    const cancelledMidPoll = await params.db
      .update(jobs)
      .set(
        asUpdate(jobs, {
          state: 'cancelled',
          stage: 'cancelled',
          savePending: false,
          workerId: null,
          claimToken: null,
          terminalAt: yieldNow,
          updatedAt: yieldNow,
        }),
      )
      .where(
        and(
          eq(jobs.id, params.jobId),
          eq(jobs.workspaceId, params.workspaceId),
          eq(jobs.claimToken, params.claimToken),
          eq(jobs.state, 'cancelling'),
        ),
      )
      .returning({ id: jobs.id });
    if (cancelledMidPoll.length > 0) {
      await params.publishProgress('cancelled', 'cancelled', 0);
      params.onCancelled();
      params.onSettledYield();
      return { jobId: params.jobId, state: 'cancelled', remoteId: params.remoteId };
    }
    params.onSettledYield();
    return { jobId: params.jobId, skipped: true, reason: 'claim_lost' };
  }

  try {
    await params.delayJob(params.delayMs);
  } catch (delayErr) {
    try {
      await params.db
        .update(jobs)
        .set(
          asUpdate(jobs, {
            state: 'running',
            stage: params.nextStage,
            workerId: params.workerId,
            claimToken: params.claimToken,
            updatedAt: new Date(),
          }),
        )
        .where(
          and(
            eq(jobs.id, params.jobId),
            eq(jobs.workspaceId, params.workspaceId),
            eq(jobs.state, 'running'),
            isNull(jobs.claimToken),
          ),
        );
    } catch (rollbackErr) {
      params.logger.warn('Failed to reclaim running claim after poll delay failure', {
        jobId: params.jobId,
        error: rollbackErr,
      });
    }
    throw delayErr;
  }

  await params.publishProgress('running', params.nextStage, params.nextProgress);
  params.onSettledYield();
  return {
    jobId: params.jobId,
    state: 'polling',
    stage: params.nextStage,
    remoteId: params.remoteId,
    progress: params.nextProgress,
    delayMs: params.delayMs,
  };
}

/** Update queue hints only after the remote task ID is durably recorded. */
export async function markMediaInFlight(
  deps: { coordination?: MediaQueueCoordinationStore; promoteToInFlightPriority?: () => Promise<void>; logger: Logger },
  workspaceId: string, modality: AssetModality, jobId: string,
): Promise<void> {
  try {
    await deps.coordination?.clearConcurrencyProbe?.(workspaceId, modality);
  } catch {
    // The probe also expires by TTL.
    deps.logger.warn('Failed to clear media concurrency probe', { jobId, workspaceId });
  }
  try {
    await deps.promoteToInFlightPriority?.();
  } catch {
    // The accepted task remains recoverable at its previous priority.
    deps.logger.warn('Failed to promote in-flight media job', { jobId, workspaceId });
  }
}
