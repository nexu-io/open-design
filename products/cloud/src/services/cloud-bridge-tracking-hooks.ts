import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { sanitizeLogErrorMessage, type Logger } from '../infra/logger.ts';
import {
  sanitizeDiagnosticErrorSummary,
  type CloudBridgeExportFinishedEvent,
  type CloudBridgeGenerationFinishedEvent,
  type CloudTrackingBridgeActor,
} from '../../shared/cloud-tracking-bridge.ts';

const MAX_LOGGED_FAILURE_KEYS_PER_TRACKER = 2048;
const loggedFailureKeysByTracker = new WeakMap<CloudTrackingHandle, Set<string>>();

function rememberLoggedFailureKey(cloudTracking: CloudTrackingHandle, key: string): boolean {
  let seen = loggedFailureKeysByTracker.get(cloudTracking);
  if (!seen) {
    seen = new Set<string>();
    loggedFailureKeysByTracker.set(cloudTracking, seen);
  }
  if (seen.has(key)) return false;
  if (seen.size >= MAX_LOGGED_FAILURE_KEYS_PER_TRACKER) {
    const oldest = seen.values().next().value;
    if (oldest !== undefined) seen.delete(oldest);
  }
  seen.add(key);
  return true;
}

function sanitizeMediaFailureLogSummary(raw: string | undefined): string | undefined {
  const preRedacted = sanitizeDiagnosticErrorSummary(raw, 240);
  return preRedacted ? sanitizeLogErrorMessage(preRedacted, 240) : undefined;
}

/**
 * Forwards Cloud Pilot built-in media terminal events (`pilot:*`) from `opengame-api` into
 * Tracking v2 + Prometheus (`opengame_media_generation_finished_total`) and emits a structured
 * `media_generation_finished_failure` log on failures so APE/Loki can drill down without PII.
 *
 * Non-overlapping with `opengame-worker-media`, which tracks `/api/media/generate` BullMQ `jobs`
 * under UUID `generation_id`s.
 */
export function forwardCloudBridgeGenerationFinished(
  cloudTracking: CloudTrackingHandle,
  actor: CloudTrackingBridgeActor,
  event: CloudBridgeGenerationFinishedEvent,
  logger?: Pick<Logger, 'warn' | 'error'>,
): void {
  const surface = event.surface ?? (event.caller === 'external_client' ? 'external_mcp' : 'cloud_web');
  const traceId = event.traceId ?? actor.traceId ?? event.turnId ?? event.generationId;
  const accepted = cloudTracking.trackGenerationFinished(
    {
      accountId: actor.accountId,
      workspaceId: actor.externalWorkspaceId,
      workspaceType: actor.workspaceType,
      email: actor.email ?? null,
      studio: event.studio,
      workType: event.workType,
      surface,
      traceId,
      ...(actor.isSynthetic ? { isSynthetic: true } : {}),
    },
    {
      generation_id: event.generationId,
      attempt_no: event.attemptNo,
      modality: event.modality,
      model_id: event.modelId,
      model_provider: event.modelProvider,
      ...(event.capabilityId ? { capability_id: event.capabilityId } : {}),
      billing_route: event.billingRoute,
      caller: event.caller,
      ...(event.clientApp ? { client_app: event.clientApp } : {}),
      outcome: event.outcome,
      ...(event.failureStage ? { failure_stage: event.failureStage } : {}),
      ...(event.failureCode ? { failure_code: event.failureCode } : {}),
      ...(event.failureCategory ? { failure_category: event.failureCategory } : {}),
      ...(event.upstreamErrorCode ? { upstream_error_code: event.upstreamErrorCode } : {}),
      duration_ms: event.durationMs,
      ...(event.queueMs !== undefined ? { queue_ms: event.queueMs } : {}),
      ...(event.workId ? { work_id: event.workId } : {}),
      ...(event.chatId ? { chat_id: event.chatId } : {}),
      ...(event.turnId ? { turn_id: event.turnId } : {}),
    },
    event.occurredAt ? { occurredAt: event.occurredAt } : undefined,
  );

  if (
    logger &&
    event.outcome === 'failure' &&
    rememberLoggedFailureKey(cloudTracking, `${event.generationId}:${event.attemptNo}`)
  ) {
    const errorSummary = sanitizeMediaFailureLogSummary(event.diagnosticErrorSummary);
    const trackingDropped = cloudTracking.isEnabled() && !accepted;
    const isHighSeverity =
      !actor.isSynthetic &&
      (trackingDropped ||
        event.failureCode === 'unknown_error' ||
        event.failureCode === 'internal_error' ||
        event.failureCategory === 'infra' ||
        event.failureCategory === 'upstream');
    const level = isHighSeverity ? 'error' : 'warn';
    logger[level]('media_generation_finished_failure', {
      event: 'media_generation_finished_failure',
      surface,
      studio: event.studio,
      caller: event.caller,
      billing_route: event.billingRoute,
      outcome: event.outcome,
      failure_category: event.failureCategory ?? 'unknown',
      failure_code: event.failureCode ?? 'unknown_error',
      failure_stage: event.failureStage ?? 'other',
      ...(event.upstreamErrorCode ? { upstream_error_code: event.upstreamErrorCode } : {}),
      model_id: event.modelId,
      model_provider: event.modelProvider,
      ...(event.capabilityId ? { capability_id: event.capabilityId } : {}),
      modality: event.modality,
      generation_id: event.generationId,
      attempt_no: event.attemptNo,
      ...(event.chatId ? { chat_id: event.chatId } : {}),
      ...(event.turnId ? { turn_id: event.turnId } : {}),
      trace_id: traceId,
      duration_ms: event.durationMs,
      ...(errorSummary ? { error_summary: errorSummary } : {}),
      ...(trackingDropped ? { tracking_dropped: true } : {}),
      ...(actor.isSynthetic ? { is_synthetic: true } : {}),
    });
  }
}

export function forwardCloudBridgeExportFinished(
  cloudTracking: CloudTrackingHandle,
  actor: CloudTrackingBridgeActor,
  event: CloudBridgeExportFinishedEvent,
): void {
  cloudTracking.trackExportFinished(
    {
      accountId: actor.accountId,
      workspaceId: actor.externalWorkspaceId,
      workspaceType: actor.workspaceType,
      email: actor.email ?? null,
      studio: event.studio,
      workType: event.workType,
      surface: event.caller === 'external_client' ? 'external_mcp' : 'cloud_web',
      traceId: actor.traceId ?? event.exportId,
    },
    {
      export_id: event.exportId,
      attempt_no: event.attemptNo,
      work_id: event.workId,
      format: event.format,
      ...(event.hasManualEdit !== undefined ? { has_manual_edit: event.hasManualEdit } : {}),
      ...(event.chatId ? { chat_id: event.chatId } : {}),
      caller: event.caller,
      ...(event.clientApp ? { client_app: event.clientApp } : {}),
      outcome: event.outcome,
      ...(event.failureStage ? { failure_stage: event.failureStage } : {}),
      ...(event.failureCode ? { failure_code: event.failureCode } : {}),
      ...(event.failureCategory ? { failure_category: event.failureCategory } : {}),
      duration_ms: event.durationMs,
    },
    event.occurredAt ? { occurredAt: event.occurredAt } : undefined,
  );
}
