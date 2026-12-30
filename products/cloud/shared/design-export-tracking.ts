import { randomUUID } from 'node:crypto';
import {
  designExportFormatToV2ExportFormat,
  designScenarioToV2WorkType,
} from './cloud-tracking-bridge.ts';
import type { CloudBridgeExportFinishedEvent, CloudTrackingBridgeActor } from './cloud-tracking-bridge.ts';
import type { V2ExportFinishedProps } from '../tracking/v2/contract.ts';
import type {
  V2ExportFailureCode,
  V2ExportFailureStage,
  V2FailureCategory,
} from '../tracking/v2/enums.ts';

function classifyDesignExportFailure(
  error: unknown,
  format?: string,
): {
  failureStage: V2ExportFailureStage;
  failureCode: V2ExportFailureCode;
  failureCategory: V2FailureCategory;
} {
  const maybeCode = error instanceof Error ? (error as Error & { code?: unknown }).code : undefined;
  const code = typeof maybeCode === 'string' ? maybeCode : undefined;
  if (code === 'INVALID_ARGUMENT' || code === 'NOT_FOUND' || code === 'PROJECT_NOT_FOUND'
    || code === 'VERSION_NOT_FOUND' || code === 'REVISION_GC_PURGED' || code === 'PAYLOAD_TOO_LARGE') {
    return { failureStage: 'validation', failureCode: 'invalid_project', failureCategory: 'user' };
  }
  if (code === 'AUTH_REQUIRED' || code === 'UNAUTHORIZED' || code === 'FORBIDDEN'
    || code === 'WORKSPACE_FORBIDDEN' || code === 'INSUFFICIENT_SCOPE') {
    return { failureStage: 'validation', failureCode: 'entitlement_required', failureCategory: 'user' };
  }
  if (code === 'UNSUPPORTED') {
    return { failureStage: 'validation', failureCode: 'render_failed', failureCategory: 'product' };
  }
  const normalized = (format ?? '').trim().toLowerCase();
  const isVisual = normalized === 'pdf' || normalized === 'png' || normalized === 'pptx';
  return isVisual
    ? { failureStage: 'render', failureCode: 'render_failed', failureCategory: 'infra' }
    : { failureStage: 'package', failureCode: 'package_failed', failureCategory: 'infra' };
}

export interface DesignExportResult {
  exportId?: string;
  workId: string;
  scenario?: string | null;
  format?: string;
  startedMs: number;
  finishedMs?: number;
  outcome: 'success' | 'failure' | 'cancelled';
  error?: unknown;
}

export function designExportFinished(
  input: DesignExportResult,
  actor?: Pick<CloudTrackingBridgeActor, 'caller' | 'clientApp' | 'chatId'>,
): CloudBridgeExportFinishedEvent {
  const failure = input.outcome === 'failure'
    ? classifyDesignExportFailure(input.error, input.format)
    : undefined;
  return {
    exportId: input.exportId || randomUUID(),
    attemptNo: 1,
    workId: input.workId,
    workType: designScenarioToV2WorkType(input.scenario),
    studio: 'design',
    format: designExportFormatToV2ExportFormat(input.format),
    caller: actor?.caller ?? 'user',
    ...(actor?.clientApp ? { clientApp: actor.clientApp } : {}),
    ...(actor?.chatId ? { chatId: actor.chatId } : {}),
    outcome: input.outcome,
    ...failure,
    durationMs: Math.max(0, (input.finishedMs ?? Date.now()) - input.startedMs),
  };
}

export function exportFinishedProps(event: CloudBridgeExportFinishedEvent): V2ExportFinishedProps {
  return {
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
  };
}
