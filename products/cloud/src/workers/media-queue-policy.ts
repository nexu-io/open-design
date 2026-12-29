/**
 * Workspace media generation admission, active worker-claim concurrency, and three-phase
 * queue/retry/poll policy (OPEND-7848 & OPEND-7932).
 *
 * - Workspace queue cap (`DEFAULT_QUEUED_CAP_PER_WORKSPACE = 100`) bounds total active jobs per workspace.
 * - Active worker-claim cap (`DEFAULT_RUNNING_CAP_PER_WORKSPACE = 12`) bounds simultaneous active worker
 *   threads (`state = 'running' AND claim_token IS NOT NULL`, i.e. upload/submit/poll-tick/download) per
 *   workspace while Phase 3 cooperative-polling jobs sleeping in BullMQ `delayed` (`claim_token IS NULL`)
 *   hold 0 worker threads, preserving full Plus (20) / Pro & Max (30) / Ultra (100) upstream concurrency.
 */
import { and, eq, isNotNull, ne, sql } from 'drizzle-orm';
import { ProviderError } from '../../gateway/network.ts';
import {
  BALANCE_GATE_ERROR_CODES,
  BILLING_ATTENTION_ERROR_CODES,
  CONCURRENCY_GATE_ERROR_CODES,
  PLAN_GATE_ERROR_CODES,
} from '../../shared/monetization-gate.ts';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import type { MediaGenerateJobName } from '../contracts/jobs.ts';
import type { Database, DbExecutor } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import type { AssetModality } from '../db/schema/blobs-assets.ts';
import { jobs } from '../db/schema/jobs.ts';
import { GatewayError, normalizeGatewayErrorCode } from '../services/model-gateway.ts';

export class MediaJobCancelledError extends Error {
  constructor() {
    super('COMMAND_CANCELLED');
    this.name = 'MediaJobCancelledError';
  }
}

export function isMediaJobCancelledError(error: unknown): boolean {
  return error instanceof MediaJobCancelledError;
}

export const DEFAULT_QUEUED_CAP_PER_WORKSPACE = 100;
export const DEFAULT_RUNNING_CAP_PER_WORKSPACE = 12;
export const DEFAULT_VIDEO_BUSY_QUEUE_WINDOW_MS = 75 * 60_000;
export const DEFAULT_NON_VIDEO_BUSY_QUEUE_WINDOW_MS = 30 * 60_000;
export const DEFAULT_VIDEO_SERVER_BUSY_BUDGET_MS = 10 * 60_000;
export const DEFAULT_NON_VIDEO_SERVER_BUSY_BUDGET_MS = 90_000;
export const DEFAULT_CONCURRENCY_COOLDOWN_MS = 12_000;
export const DEFAULT_CONCURRENCY_POLL_BASE_MS = 10_000;
export const MAX_SINGLE_STEP_RETRY_AFTER_MS = 60_000;
const BUSY_JITTER_RATIO = 0.2;

export const TRANSIENT_SERVER_BUSY_CODES = new Set<string>([
  'rate_limited',
  'rate_limit_exceeded',
  'upstream_rate_limited',
  'server_busy',
  'upstream_capacity_unavailable',
  'provider_concurrency_exceeded',
  'too_many_requests',
  'database_unavailable',
]);

const EXPIRED_CACHED_REFERENCE_CODES = new Set<string>([
  'asset_not_found',
  'asset_expired',
  'reference_not_found',
  'input_not_found',
  'upload_expired',
  'not_found',
]);

export const CLOUD_MEDIA_MODALITY_POLL_TIMEOUT_MS: Readonly<Record<AssetModality, number>> = {
  image: 15 * 60_000,
  audio: 15 * 60_000,
  video: 30 * 60_000,
};

export function resolveCloudMediaPollTimeoutMs(modality: AssetModality): number {
  return CLOUD_MEDIA_MODALITY_POLL_TIMEOUT_MS[modality];
}

function resolveBoundedInt(
  configured: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  return configured !== undefined && Number.isInteger(configured) && configured >= min && configured <= max
    ? configured
    : fallback;
}

export function resolveQueuedCapPerWorkspace(
  env?: NodeJS.ProcessEnv,
  configuredOverride?: number,
): number {
  return resolveBoundedInt(
    configuredOverride ?? (env ? runtimeEnv.with(env) : runtimeEnv).number('mediaQueuedCap'),
    DEFAULT_QUEUED_CAP_PER_WORKSPACE,
    1,
    1000,
  );
}

export function resolveRunningCapPerWorkspace(
  env?: NodeJS.ProcessEnv,
  configuredOverride?: number,
): number {
  return resolveBoundedInt(
    configuredOverride ?? (env ? runtimeEnv.with(env) : runtimeEnv).number('mediaRunningCap'),
    DEFAULT_RUNNING_CAP_PER_WORKSPACE,
    1,
    100,
  );
}

export function defaultMaxBusyQueueWindowMs(
  modality: AssetModality,
  env?: NodeJS.ProcessEnv,
  configuredVideoOverride?: number,
): number {
  const configured = configuredVideoOverride ?? (env ? runtimeEnv.with(env) : runtimeEnv).number('mediaBusyQueueWindowMs');
  if (modality === 'video') {
    return resolveBoundedInt(configured, DEFAULT_VIDEO_BUSY_QUEUE_WINDOW_MS, 1000, 24 * 60 * 60_000);
  }
  return Math.min(
    resolveBoundedInt(configured, DEFAULT_VIDEO_BUSY_QUEUE_WINDOW_MS, 1000, 24 * 60 * 60_000),
    DEFAULT_NON_VIDEO_BUSY_QUEUE_WINDOW_MS,
  );
}

export function defaultMaxServerBusyBudgetMs(modality: AssetModality): number {
  return modality === 'video'
    ? DEFAULT_VIDEO_SERVER_BUSY_BUDGET_MS
    : DEFAULT_NON_VIDEO_SERVER_BUSY_BUDGET_MS;
}

export function defaultMaxBusyRequeues(modality: AssetModality): number {
  return modality === 'video' ? 10 : 5;
}

export function defaultBusyBaseDelayMs(modality: AssetModality): number {
  return modality === 'video' ? 8_000 : 4_000;
}

function defaultMaxSingleStepDelayMs(modality: AssetModality): number {
  return modality === 'video' ? 60_000 : 30_000;
}

export type CloudBusyClassification = {
  canRequeue: boolean;
  kind?: 'pre_submit_busy' | 'remote_terminal_busy';
  queueReason?: 'concurrency_limit' | 'server_busy';
  retryAfterMs?: number;
};

function isHardNonQueueableErrorCode(code: string): boolean {
  if (!code) return false;
  return (
    PLAN_GATE_ERROR_CODES.has(code)
    || BALANCE_GATE_ERROR_CODES.has(code)
    || code === 'model_limit_exceeded'
    || code === 'unauthorized'
    || code === 'unauthenticated'
    || code === 'forbidden_api_key'
    || code === 'invalid_request'
    || code === 'asset_too_large'
    || code === 'unsupported_media_type'
    || code === 'upstream_timeout'
    || code === 'timeout'
  );
}

export function classifyPreSubmitBusyError(error: unknown): CloudBusyClassification {
  if (!error || typeof error !== 'object') return { canRequeue: false };
  if ((error instanceof Error && error.name === 'TimeoutError') || isMediaJobCancelledError(error)) {
    return { canRequeue: false };
  }
  const outcomeUnknown =
    error instanceof GatewayError
      ? error.outcomeUnknown
      : (error as { outcomeUnknown?: unknown }).outcomeUnknown === true;
  if (outcomeUnknown) return { canRequeue: false };

  const status =
    error instanceof GatewayError
      ? error.status
      : error instanceof ProviderError
        ? error.status
        : typeof (error as { status?: unknown }).status === 'number'
          ? (error as { status: number }).status
          : undefined;
  if (status === 408 || status === 504) return { canRequeue: false };

  const rawCode =
    error instanceof GatewayError
      ? error.code
      : typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : '';
  const rawUpstream =
    error instanceof GatewayError
      ? (error.upstreamCode ?? '')
      : error instanceof ProviderError
        ? (error.upstreamCode ?? '')
        : '';
  const code = rawCode ? normalizeGatewayErrorCode(rawCode) : '';
  const upstream = rawUpstream ? normalizeGatewayErrorCode(rawUpstream) : '';

  if (isHardNonQueueableErrorCode(code) || isHardNonQueueableErrorCode(upstream)) {
    return { canRequeue: false };
  }

  const retryAfterMs =
    error instanceof GatewayError && typeof error.retryAfterMs === 'number' && error.retryAfterMs > 0
      ? error.retryAfterMs
      : undefined;
  if (retryAfterMs !== undefined && retryAfterMs > MAX_SINGLE_STEP_RETRY_AFTER_MS) {
    return { canRequeue: false };
  }

  const isConcurrency =
    (code !== '' && CONCURRENCY_GATE_ERROR_CODES.has(code))
    || (upstream !== '' && CONCURRENCY_GATE_ERROR_CODES.has(upstream));
  const isBusy =
    isConcurrency
    || TRANSIENT_SERVER_BUSY_CODES.has(code)
    || TRANSIENT_SERVER_BUSY_CODES.has(upstream)
    || status === 429;
  if (!isBusy) return { canRequeue: false };

  return {
    canRequeue: true,
    kind: 'pre_submit_busy',
    queueReason: isConcurrency ? 'concurrency_limit' : 'server_busy',
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  };
}

export function classifyRemoteTerminalBusyError(pollError: {
  readonly code: string;
  readonly retryable?: boolean;
  readonly outcomeUnknown?: boolean;
  readonly upstreamCode?: string;
  readonly retryAfterMs?: number;
}): CloudBusyClassification {
  if (pollError.outcomeUnknown) return { canRequeue: false };
  const code = pollError.code ? normalizeGatewayErrorCode(pollError.code) : '';
  const upstream = pollError.upstreamCode ? normalizeGatewayErrorCode(pollError.upstreamCode) : '';
  if (isHardNonQueueableErrorCode(code) || isHardNonQueueableErrorCode(upstream)) {
    return { canRequeue: false };
  }
  const retryAfterMs =
    typeof pollError.retryAfterMs === 'number' && pollError.retryAfterMs > 0
      ? pollError.retryAfterMs
      : undefined;
  if (retryAfterMs !== undefined && retryAfterMs > MAX_SINGLE_STEP_RETRY_AFTER_MS) {
    return { canRequeue: false };
  }
  const isConcurrency =
    (code !== '' && CONCURRENCY_GATE_ERROR_CODES.has(code))
    || (upstream !== '' && CONCURRENCY_GATE_ERROR_CODES.has(upstream));
  const isProviderConcurrency =
    (code === 'provider_concurrency_exceeded' || upstream === 'provider_concurrency_exceeded')
    && pollError.retryable !== false;
  const isRetryableServerBusy =
    isProviderConcurrency
    || (
      pollError.retryable === true
      && (TRANSIENT_SERVER_BUSY_CODES.has(code) || TRANSIENT_SERVER_BUSY_CODES.has(upstream))
    );
  if (!isConcurrency && !isRetryableServerBusy) {
    return { canRequeue: false };
  }
  return {
    canRequeue: true,
    kind: 'remote_terminal_busy',
    queueReason: isConcurrency ? 'concurrency_limit' : 'server_busy',
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  };
}

export function classifyBalanceCircuitTrigger(error: unknown): {
  errorCode: string;
  errorMessage: string;
  accountWide: boolean;
} | null {
  if (!error || typeof error !== 'object') return null;
  const rawCode =
    error instanceof GatewayError
      ? error.code
      : typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : '';
  const rawUpstream =
    error instanceof GatewayError
      ? (error.upstreamCode ?? '')
      : error instanceof ProviderError
        ? (error.upstreamCode ?? '')
        : '';
  const normalizedCode = rawCode ? normalizeGatewayErrorCode(rawCode) : '';
  const normalizedUpstream = rawUpstream ? normalizeGatewayErrorCode(rawUpstream) : '';
  const matched =
    (BALANCE_GATE_ERROR_CODES.has(rawCode.toLowerCase()) && rawCode.toLowerCase())
    || (BALANCE_GATE_ERROR_CODES.has(rawUpstream.toLowerCase()) && rawUpstream.toLowerCase())
    || (BALANCE_GATE_ERROR_CODES.has(normalizedCode) && normalizedCode)
    || (BALANCE_GATE_ERROR_CODES.has(normalizedUpstream) && normalizedUpstream)
    || '';
  if (!matched || matched.startsWith('signup_grant_')) return null;
  const accountWide =
    BILLING_ATTENTION_ERROR_CODES.has(rawCode.toLowerCase())
    || BILLING_ATTENTION_ERROR_CODES.has(rawUpstream.toLowerCase())
    || normalizedCode === 'billing_past_due'
    || normalizedUpstream === 'billing_past_due'
    || rawCode.toLowerCase() === 'quota_exceeded'
    || rawUpstream.toLowerCase() === 'quota_exceeded';
  return {
    errorCode: normalizedCode || matched,
    errorMessage: error instanceof Error && error.message ? error.message : 'Insufficient balance',
    accountWide,
  };
}

export function isExpiredCachedReferenceSubmitError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if ('outcomeUnknown' in error && error.outcomeUnknown === true) return false;
  const status =
    error instanceof GatewayError
      ? error.status
      : error instanceof ProviderError
        ? error.status
        : typeof (error as { status?: unknown }).status === 'number'
          ? (error as { status: number }).status
          : undefined;
  if (status === 404 || status === 410) return true;
  const rawCode =
    error instanceof GatewayError
      ? error.code.toLowerCase()
      : typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code.toLowerCase()
        : '';
  const rawUpstream =
    error instanceof GatewayError
      ? (error.upstreamCode ?? '').toLowerCase()
      : error instanceof ProviderError
        ? (error.upstreamCode ?? '').toLowerCase()
        : '';
  return EXPIRED_CACHED_REFERENCE_CODES.has(rawCode) || EXPIRED_CACHED_REFERENCE_CODES.has(rawUpstream);
}

export function computeConcurrencyRequeueDelayMs(params: {
  retryAfterMs?: number;
  baseDelayMs?: number;
  jitterUnit?: () => number;
}): number {
  const unitRaw = params.jitterUnit ? params.jitterUnit() : Math.random();
  const unit = Number.isFinite(unitRaw) ? Math.min(1, Math.max(0, unitRaw)) : 0.5;
  if (params.retryAfterMs !== undefined && params.retryAfterMs > 0) {
    const capped = Math.min(params.retryAfterMs, MAX_SINGLE_STEP_RETRY_AFTER_MS);
    return Math.max(10, Math.round(capped * (1 + unit * BUSY_JITTER_RATIO)));
  }
  const base = Math.min(
    DEFAULT_CONCURRENCY_POLL_BASE_MS,
    Math.max(10, params.baseDelayMs ?? DEFAULT_CONCURRENCY_POLL_BASE_MS),
  );
  return Math.max(10, Math.round(base * (1 + (unit * 2 - 1) * BUSY_JITTER_RATIO)));
}

export function computeBusyRequeueDelayMs(params: {
  modality: AssetModality;
  requeueIndex: number;
  retryAfterMs?: number;
  baseDelayMs?: number;
  jitterUnit?: () => number;
}): number {
  const base = params.baseDelayMs ?? defaultBusyBaseDelayMs(params.modality);
  const maxStep = defaultMaxSingleStepDelayMs(params.modality);
  const exp = Math.min(maxStep, base * (2 ** Math.max(0, params.requeueIndex - 1)));
  const unitRaw = params.jitterUnit ? params.jitterUnit() : Math.random();
  const unit = Number.isFinite(unitRaw) ? Math.min(1, Math.max(0, unitRaw)) : 0.5;
  const jitteredExp = Math.max(10, Math.round(exp * (1 + (unit * 2 - 1) * BUSY_JITTER_RATIO)));
  if (params.retryAfterMs !== undefined && params.retryAfterMs > 0) {
    const cappedRetryAfter = Math.min(params.retryAfterMs, MAX_SINGLE_STEP_RETRY_AFTER_MS);
    const jitteredRetryAfter = Math.round(cappedRetryAfter * (1 + unit * BUSY_JITTER_RATIO));
    return Math.max(jitteredExp, jitteredRetryAfter);
  }
  return jitteredExp;
}

/**
 * Counts actively claimed `running` `media_generate` jobs (`claim_token IS NOT NULL`) in the
 * workspace excluding the caller's job ID. Cooperative Phase 3 jobs sleeping in BullMQ `delayed`
 * (`claim_token IS NULL`) hold zero worker execution slots and are excluded.
 */
export async function countWorkspaceRunningMediaJobs(
  db: DbExecutor,
  workspaceId: string,
  excludeJobId: string,
): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(jobs)
    .where(
      and(
        eq(jobs.workspaceId, workspaceId),
        eq(jobs.kind, 'media_generate'),
        eq(jobs.state, 'running'),
        isNotNull(jobs.claimToken),
        ne(jobs.id, excludeJobId),
      ),
    );
  if (!Array.isArray(rows) || rows.length === 0) return 0;
  const first = rows[0] as Record<string, unknown> | undefined;
  if (first && typeof first.count === 'number' && Number.isFinite(first.count)) {
    return Math.max(0, first.count);
  }
  return rows.filter((entry) => {
    const rec = entry as { id?: unknown; state?: unknown; claimToken?: unknown } | undefined;
    return typeof rec?.id === 'string' && rec.id !== excludeJobId && rec.state === 'running' && rec.claimToken != null;
  }).length;
}

export type MediaClaimResult =
  | { kind: 'claimed'; job: typeof jobs.$inferSelect }
  | { kind: 'skipped' }
  | { kind: 'cap_exceeded'; job: typeof jobs.$inferSelect };

export interface ExpectedSavePendingRetryMatch {
  readonly expectedSaveRetryCount: number;
  readonly expectedSaveRetryCycle?: number;
  readonly expectedSaveRetryToken?: string;
}

export interface PersistedSavePendingRetry {
  readonly saveRetryCount: number;
  readonly saveRetryCycle: number;
  readonly saveRetryToken: string;
}

export function buildSavePendingRetryJobId(
  jobId: string,
  saveRetryCycle: number,
  saveRetryCount: number,
): string {
  return `${jobId}__auto_save_retry__c${saveRetryCycle}__${saveRetryCount}`;
}

export function readPersistedSavePendingRetry(rawInputPayload: unknown): PersistedSavePendingRetry | null {
  const raw =
    rawInputPayload && typeof rawInputPayload === 'object' && !Array.isArray(rawInputPayload)
      ? (rawInputPayload as Record<string, unknown>)
      : {};
  const saveRetryCount =
    typeof raw.__savePendingRetryCount === 'number'
    && Number.isInteger(raw.__savePendingRetryCount)
    && raw.__savePendingRetryCount >= 1
      ? raw.__savePendingRetryCount
      : 0;
  const saveRetryToken =
    typeof raw.__savePendingRetryToken === 'string' && raw.__savePendingRetryToken.trim().length > 0
      ? raw.__savePendingRetryToken.trim()
      : '';
  if (saveRetryCount < 1 || !saveRetryToken) return null;
  const saveRetryCycle =
    typeof raw.attemptNo === 'number' && Number.isInteger(raw.attemptNo) && raw.attemptNo >= 1
      ? raw.attemptNo
      : 1;
  return { saveRetryCount, saveRetryCycle, saveRetryToken };
}

export function extractQueuedSavePendingRetry(
  row: { state?: unknown; claimToken?: unknown; savePending?: unknown; remoteId?: unknown; inputPayload?: unknown } | undefined,
): PersistedSavePendingRetry | undefined {
  if (!row || row.state !== 'queued' || row.claimToken !== null || row.savePending !== true || !row.remoteId) {
    return undefined;
  }
  return readPersistedSavePendingRetry(row.inputPayload) ?? undefined;
}

export function matchesExpectedSavePendingRetry(
  rawInputPayload: unknown,
  expected: ExpectedSavePendingRetryMatch,
): boolean {
  const raw =
    rawInputPayload && typeof rawInputPayload === 'object' && !Array.isArray(rawInputPayload)
      ? (rawInputPayload as Record<string, unknown>)
      : {};
  const actualCount =
    typeof raw.__savePendingRetryCount === 'number'
    && Number.isInteger(raw.__savePendingRetryCount)
    && raw.__savePendingRetryCount >= 0
      ? raw.__savePendingRetryCount
      : 0;
  if (actualCount !== expected.expectedSaveRetryCount) return false;

  if (expected.expectedSaveRetryCycle !== undefined) {
    const actualCycle =
      typeof raw.attemptNo === 'number' && Number.isInteger(raw.attemptNo) && raw.attemptNo >= 1
        ? raw.attemptNo
        : 1;
    if (actualCycle !== expected.expectedSaveRetryCycle) return false;
  }

  const actualToken =
    typeof raw.__savePendingRetryToken === 'string' && raw.__savePendingRetryToken.trim().length > 0
      ? raw.__savePendingRetryToken.trim()
      : null;
  if (expected.expectedSaveRetryToken !== undefined) {
    if (actualToken !== expected.expectedSaveRetryToken) return false;
  } else if (expected.expectedSaveRetryCount === 0) {
    if (actualToken !== null) return false;
  }
  return true;
}

export function buildSavePendingRetryMatchWhere(expected: ExpectedSavePendingRetryMatch) {
  return and(
    sql`COALESCE(${jobs.inputPayload}->>'__savePendingRetryCount', '0') = ${String(expected.expectedSaveRetryCount)}`,
    expected.expectedSaveRetryCycle !== undefined
      ? sql`COALESCE(${jobs.inputPayload}->>'attemptNo', '1') = ${String(expected.expectedSaveRetryCycle)}`
      : undefined,
    expected.expectedSaveRetryToken !== undefined
      ? sql`(${jobs.inputPayload}->>'__savePendingRetryToken') = ${expected.expectedSaveRetryToken}`
      : expected.expectedSaveRetryCount === 0
        ? sql`(${jobs.inputPayload}->>'__savePendingRetryToken') IS NULL`
        : undefined,
  );
}

/**
 * Atomically reserves a per-workspace active worker-execution slot (`claim_token IS NOT NULL`)
 * together with claiming a `queued` job.
 */
export async function claimMediaJobWithRunningCap(params: {
  db: Database;
  jobId: string;
  workspaceId: string;
  name: MediaGenerateJobName;
  workerId: string;
  claimToken: string;
  runningCap: number;
  expectedSaveRetry?: ExpectedSavePendingRetryMatch;
  rejectSavePendingQueued?: boolean;
  now?: Date;
}): Promise<MediaClaimResult> {
  const now = params.now ?? new Date();
  const retrySave = params.name === 'retry_save_generation';
  const expectedSaveRetry: ExpectedSavePendingRetryMatch | undefined = retrySave
    ? (params.expectedSaveRetry ?? { expectedSaveRetryCount: 0 })
    : undefined;
  const enforceRunningCap = params.name === 'generate_media' && params.runningCap > 0;

  const isEligibleQueuedRow = (row: typeof jobs.$inferSelect | undefined): row is typeof jobs.$inferSelect =>
    Boolean(
      row
      && (row.state === undefined || row.state === 'queued')
      && row.remoteId == null
      && (!params.rejectSavePendingQueued || row.savePending !== true),
    );

  const findQueuedFallback = async (tx: DbExecutor): Promise<MediaClaimResult> => {
    const rows = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, params.jobId), eq(jobs.workspaceId, params.workspaceId), eq(jobs.state, 'queued')))
      .limit(1);
    return isEligibleQueuedRow(rows[0]) ? { kind: 'cap_exceeded', job: rows[0] } : { kind: 'skipped' };
  };

  const executeClaim = async (tx: DbExecutor): Promise<MediaClaimResult> => {
    if (enforceRunningCap) {
      if (typeof (tx as { execute?: unknown }).execute === 'function') {
        await (tx as { execute: (q: unknown) => Promise<unknown> }).execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${params.workspaceId}, 7848))`,
        );
      }
      const activeClaimCount = await countWorkspaceRunningMediaJobs(tx, params.workspaceId, params.jobId);
      if (activeClaimCount >= params.runningCap) {
        const queuedRows = await tx
          .select()
          .from(jobs)
          .where(and(eq(jobs.id, params.jobId), eq(jobs.workspaceId, params.workspaceId), eq(jobs.state, 'queued')))
          .limit(1);
        const queuedRow = queuedRows[0];
        if (!queuedRow || (queuedRow.state !== undefined && queuedRow.state !== 'queued')) {
          return { kind: 'skipped' };
        }
        if (queuedRow.remoteId == null) {
          return { kind: 'cap_exceeded', job: queuedRow };
        }
      }
    }

    const claimedRows = await tx
      .update(jobs)
      .set(
        asUpdate(jobs, {
          state: 'running',
          stage: 'claiming',
          progress: 5,
          workerId: params.workerId,
          claimToken: params.claimToken,
          ...(retrySave ? { failureStage: null, errorCode: null, errorMessage: null, terminalAt: null } : {}),
          startedAt: now,
          updatedAt: now,
        }),
      )
      .where(
        and(
          eq(jobs.id, params.jobId),
          eq(jobs.workspaceId, params.workspaceId),
          eq(jobs.state, 'queued'),
          retrySave
            ? and(
                eq(jobs.savePending, true),
                isNotNull(jobs.remoteId),
                expectedSaveRetry ? buildSavePendingRetryMatchWhere(expectedSaveRetry) : undefined,
              )
            : params.rejectSavePendingQueued
              ? eq(jobs.savePending, false)
              : undefined,
          enforceRunningCap
            ? sql`(${jobs.remoteId} IS NOT NULL OR (SELECT count(*) FROM ${jobs} AS og_running WHERE og_running.workspace_id = ${params.workspaceId} AND og_running.kind = 'media_generate' AND og_running.state = 'running' AND og_running.claim_token IS NOT NULL AND og_running.id <> ${params.jobId}) < ${params.runningCap})`
            : undefined,
        ),
      )
      .returning();

    if (claimedRows.length === 0) {
      return enforceRunningCap ? findQueuedFallback(tx) : { kind: 'skipped' };
    }
    return { kind: 'claimed', job: claimedRows[0]! };
  };

  if (typeof (params.db as { transaction?: unknown }).transaction === 'function') {
    return params.db.transaction(executeClaim);
  }
  return executeClaim(params.db);
}
