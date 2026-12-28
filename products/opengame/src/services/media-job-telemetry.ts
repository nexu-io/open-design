import { and, eq, inArray, lte } from 'drizzle-orm';
import {
  canonicalV2TurnId,
  normalizeClientApp,
  normalizeStudio,
  normalizeWorkType,
  normalizeWorkspaceType,
  sanitizeV2EntityId,
} from '../../tracking/v2/contract.ts';
import type { V2Caller, V2ClientApp, V2Modality } from '../../tracking/v2/enums.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import type { AuthContext } from '../contracts/auth.ts';
import type { Database } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import { jobs } from '../db/schema/jobs.ts';
import { jobChannel, type RedisEventBus } from '../infra/redis.ts';

export function sanitizeTelemetryIdentifier(raw: string | undefined, fallback: string, maxLen: number): string {
  const cleaned = String(raw || fallback)
    .trim()
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, '_')
    .slice(0, maxLen);
  return cleaned || fallback;
}

export function parseStoredJobCallerAttribution(payload: Record<string, unknown>): {
  caller: V2Caller;
  clientApp: V2ClientApp | undefined;
  attemptNo: number;
} {
  const rawCaller = payload.caller;
  const caller: V2Caller =
    rawCaller === 'user' || rawCaller === 'own_agent' || rawCaller === 'external_client'
      ? rawCaller
      : 'user';
  const clientApp =
    caller === 'external_client' && typeof payload.clientApp === 'string'
      ? normalizeClientApp(payload.clientApp).clientApp
      : undefined;
  const attemptNo =
    typeof payload.attemptNo === 'number' && Number.isInteger(payload.attemptNo) && payload.attemptNo >= 1
      ? payload.attemptNo
      : 1;
  return { caller, clientApp, attemptNo };
}

export function emitUnclaimedMediaJobTelemetry(params: {
  cloudTracking?: CloudTrackingHandle;
  row: typeof jobs.$inferSelect;
  outcome: 'cancelled' | 'stalled_failure';
  nowMs?: number;
  fallbackAuth?: Pick<AuthContext, 'appUserId' | 'userId' | 'externalWorkspaceId' | 'workspaceType' | 'email'>;
}): void {
  const { cloudTracking, row, outcome, fallbackAuth } = params;
  if (!cloudTracking) return;
  const nowMs = params.nowMs ?? Date.now();
  const payload =
    row.inputPayload && typeof row.inputPayload === 'object' && !Array.isArray(row.inputPayload)
      ? (row.inputPayload as Record<string, unknown>)
      : {};
  const rawModality = payload.modality;
  const modality: V2Modality | null =
    rawModality === 'image' || rawModality === 'video' || rawModality === 'audio' || rawModality === '3d'
      ? rawModality
      : null;
  if (!modality) return;

  const { caller, clientApp, attemptNo } = parseStoredJobCallerAttribution(payload);
  const isSynthetic =
    payload.isSynthetic === true ||
    payload.is_synthetic === true ||
    payload.is_synthetic === 1 ||
    payload.is_synthetic === '1';
  const isInternal =
    payload.isInternal === true ||
    payload.is_internal === true ||
    payload.is_internal === 1 ||
    payload.is_internal === '1';
  const attemptQueuedAtMs =
    typeof payload.__attemptQueuedAtMs === 'number' && Number.isFinite(payload.__attemptQueuedAtMs)
      ? payload.__attemptQueuedAtMs
      : row.createdAt.getTime();
  const durationMs = Math.max(0, Math.round(nowMs - attemptQueuedAtMs));
  const queueMs = row.startedAt
    ? Math.max(0, Math.round(row.startedAt.getTime() - attemptQueuedAtMs))
    : durationMs;
  const workId = sanitizeV2EntityId(
    row.projectId ?? (typeof payload.workId === 'string' ? payload.workId : undefined),
  );
  const chatId = sanitizeV2EntityId(typeof payload.chatId === 'string' ? payload.chatId : undefined);
  const turnId = canonicalV2TurnId(typeof payload.turnId === 'string' ? payload.turnId : undefined);
  const capabilityId =
    typeof payload.capabilityId === 'string' && payload.capabilityId.trim()
      ? payload.capabilityId.trim()
      : undefined;
  const modelId =
    typeof payload.modelId === 'string' && payload.modelId.trim() ? payload.modelId.trim() : 'unknown';
  const modelProvider =
    typeof payload.modelProvider === 'string' && payload.modelProvider.trim()
      ? payload.modelProvider.trim()
      : 'opendesign_gateway';

  cloudTracking.trackGenerationFinished(
    {
      accountId:
        (typeof payload.accountId === 'string' && payload.accountId.trim()) ||
        (typeof payload.appUserId === 'string' && payload.appUserId.trim()) ||
        (typeof payload.externalUserId === 'string' && payload.externalUserId.trim()) ||
        fallbackAuth?.appUserId ||
        fallbackAuth?.userId,
      workspaceId:
        (typeof payload.externalWorkspaceId === 'string' && payload.externalWorkspaceId.trim()) ||
        fallbackAuth?.externalWorkspaceId ||
        null,
      workspaceType: normalizeWorkspaceType(
        typeof payload.workspaceType === 'string'
          ? payload.workspaceType
          : (fallbackAuth?.workspaceType ?? 'personal'),
      ),
      ...(fallbackAuth?.email !== undefined ? { email: fallbackAuth.email ?? null } : {}),
      studio: normalizeStudio(
        typeof payload.studio === 'string'
          ? payload.studio
          : workId
            ? 'motion'
            : caller === 'own_agent'
              ? 'super_agent'
              : 'none',
      ),
      workType: normalizeWorkType(
        typeof payload.workType === 'string' ? payload.workType : workId ? 'motion' : 'none',
      ),
      surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
      traceId:
        (typeof payload.traceId === 'string' && payload.traceId.trim()) || row.requestId || row.id,
      ...(isSynthetic ? { isSynthetic: true } : {}),
      ...(isInternal ? { isInternal: true } : {}),
    },
    {
      generation_id: row.id,
      attempt_no: attemptNo,
      modality,
      model_id: modelId,
      model_provider: modelProvider,
      ...(capabilityId ? { capability_id: capabilityId } : {}),
      billing_route: payload.billingRoute === 'byok' ? 'byok' : 'platform',
      caller,
      ...(clientApp ? { client_app: clientApp } : {}),
      outcome: outcome === 'cancelled' ? 'cancelled' : 'failure',
      ...(outcome === 'stalled_failure'
        ? {
            failure_stage: row.savePending ? 'save' : 'queue',
            failure_code: 'internal_error',
            failure_category: 'infra',
          }
        : {}),
      duration_ms: durationMs,
      queue_ms: queueMs,
      ...(workId ? { work_id: workId } : {}),
      ...(chatId ? { chat_id: chatId } : {}),
      ...(turnId ? { turn_id: turnId } : {}),
    },
  );
}

const STALLED_FINALIZE_FRESH_CLAIM_GUARD_MS = 60_000;

export async function finalizeStalledMediaGenerateRow(params: {
  db: Database;
  eventBus: Pick<RedisEventBus, 'publish'>;
  cloudTracking?: CloudTrackingHandle;
  jobId: string;
  workspaceId: string;
  error: unknown;
}): Promise<void> {
  const { db, eventBus, cloudTracking, jobId, workspaceId, error } = params;
  if (!jobId || !workspaceId) return;
  const failNow = new Date();
  const staleCutoff = new Date(failNow.getTime() - STALLED_FINALIZE_FRESH_CLAIM_GUARD_MS);
  const errorMessage =
    error instanceof Error && error.message
      ? error.message.slice(0, 500)
      : 'Media worker stalled before task completion';

  // Only finalize genuinely stale rows (`updatedAt <= staleCutoff`). Never bypass the 60s
  // freshness guard on `claimToken IS NULL`, because healthy 4s cooperative-poll sleep gaps and
  // freshly enqueued `resume` / `retry_save` recoveries both hold `claimToken = null` with a
  // fresh `updatedAt`; preserve `savePending` so paid outputs remain recoverable via `retry_save`.
  const existingQuery = db
    .select()
    .from(jobs)
    .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId)));
  const existingRows =
    typeof existingQuery?.limit === 'function' ? await existingQuery.limit(1) : await existingQuery;
  const candidate = Array.isArray(existingRows) ? existingRows[0] : undefined;
  if (
    !candidate
    || !['queued', 'running', 'cancelling'].includes(candidate.state)
    || !(candidate.updatedAt instanceof Date)
    || candidate.updatedAt.getTime() > staleCutoff.getTime()
  ) {
    return;
  }

  const preserveSavePending = Boolean(candidate.savePending && candidate.remoteId);
  const nextRemoteTerminal = preserveSavePending ? Boolean(candidate.remoteTerminal) : false;
  const settledRows = await db
    .update(jobs)
    .set(
      asUpdate(jobs, {
        state: 'failed',
        stage: 'failed',
        failureStage: preserveSavePending ? 'saving' : 'generate',
        savePending: preserveSavePending,
        remoteTerminal: nextRemoteTerminal,
        errorCode: 'WORKER_STALLED',
        errorMessage,
        ...(preserveSavePending ? {} : { workerId: null, claimToken: null }),
        terminalAt: failNow,
        updatedAt: failNow,
      }),
    )
    .where(
      and(
        eq(jobs.id, jobId),
        eq(jobs.workspaceId, workspaceId),
        inArray(jobs.state, ['queued', 'running', 'cancelling']),
        lte(jobs.updatedAt, staleCutoff),
      ),
    )
    .returning();

  const settled = settledRows[0];
  if (!settled) return;
  await eventBus
    .publish(jobChannel(jobId), {
      jobId,
      workspaceId,
      projectId: settled.projectId ?? null,
      kind: 'media_generate',
      state: 'failed',
      stage: 'failed',
      progress: 0,
      errorCode: 'WORKER_STALLED',
      errorMessage,
      remoteTerminal: nextRemoteTerminal,
      ts: failNow.getTime(),
    })
    .catch(() => {
      // fail-open: best-effort SSE progress broadcast after PG terminal state is committed.
    });

  emitUnclaimedMediaJobTelemetry({
    cloudTracking,
    row: settled,
    outcome: 'stalled_failure',
    nowMs: failNow.getTime(),
  });
}
