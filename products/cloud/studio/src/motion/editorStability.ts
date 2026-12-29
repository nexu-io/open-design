import {
  isEditorFailureCode, isEditorSaveMode, isEditorStatus, isEditorStudio, isSaveAbort,
  type EditorDraftLostContext, type EditorSaveFailureCode, type EditorSaveMode, type EditorStabilityStudio,
} from '../../../shared/editor-stability.ts';
import { readTrackingRuntimeConfigFromDocument } from '../../../shared/tracking-runtime-config.ts';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { browserRequest } from './diagnosticRequests';
import { captureTracertEvent } from './tracertClient';
import { isBrowserTrackingSuppressed } from './tracking';

const STABILITY_SIGNAL_ENDPOINT = '/cloud-api/tracking/stability-signal';
const reportedSaveErrors = new WeakSet<object>();

export type { EditorSaveFailureCode, EditorSaveMode, EditorStabilityStudio };

function createEventId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // fail-open: fall back to a local random ID when Web Crypto is unavailable
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function markEditorSaveFailureReported(error: unknown): void {
  if (error && typeof error === 'object') reportedSaveErrors.add(error);
}

export function wasEditorSaveFailureReported(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && reportedSaveErrors.has(error));
}

export function extractEditorSaveStatusCode(error: unknown): number | undefined {
  for (let depth = 0; depth < 8 && error && typeof error === 'object'; depth++) {
    const rec = error as Record<string, unknown>;
    for (const key of ['statusCode', 'status', 'status_code']) {
      const val = rec[key];
      if (isEditorStatus(val)) return val;
    }
    error = rec.cause;
  }
  return undefined;
}

export function classifyEditorSaveErrorCode(
  statusCode?: number | null,
  explicitCode?: string | null,
  error?: unknown,
): EditorSaveFailureCode {
  if (isEditorFailureCode(explicitCode)) return explicitCode;
  if (statusCode === 409) return 'CONFLICT';
  if (statusCode === 401) return 'UNAUTHORIZED';
  if (statusCode === 403) return 'FORBIDDEN';
  if (statusCode === 404) return 'NOT_FOUND';
  if (statusCode === 423) return 'LOCKED';
  if (statusCode === 429) return 'RATE_LIMITED';
  if (typeof statusCode === 'number' && statusCode >= 500) return 'SERVER_ERROR';
  if (typeof statusCode === 'number' && statusCode >= 400) return 'REQUEST_REJECTED';
  if (error instanceof Error && (error.name === 'StudioSaveNetworkError' || error.name === 'TypeError')) {
    return 'NETWORK_ERROR';
  }
  return 'UNKNOWN';
}

function isStabilityBeaconSuppressed(): boolean {
  if (isBrowserTrackingSuppressed()) return true;
  try {
    return (
      typeof navigator !== 'undefined' &&
      (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true
    );
  } catch {
    // fail-open: treat inaccessible navigator privacy flags as unset
    return false;
  }
}

function sendEditorDraftLostSignal(context: EditorDraftLostContext): void {
  if (!getCachedCloudDisklessMode() || isStabilityBeaconSuppressed() || typeof globalThis.fetch !== 'function') return;
  try {
    void browserRequest(STABILITY_SIGNAL_ENDPOINT, {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signal: 'editor_draft_lost', context }),
    }).catch(() => {
      // fail-open: stability beacon is best-effort and must never disturb editor flows
    });
  } catch {
    // fail-open: stability telemetry must never interrupt editor operations
  }
}

export interface EditorSaveFailedInput {
  readonly studio: EditorStabilityStudio;
  readonly saveMode: EditorSaveMode;
  readonly statusCode?: number | null;
  readonly errorCode?: string | null;
  readonly error?: unknown;
  readonly unsavedChangesLost: boolean;
}

/**
 * Reports privacy-safe `editor_save_failed` diagnostics to Lens and, strictly for confirmed
 * lost drafts (`unsavedChangesLost === true`), increments the single-event P0 Prometheus counter.
 */
export function reportEditorSaveFailed(input: EditorSaveFailedInput): void {
  try {
    if (!isEditorStudio(input.studio) || !isEditorSaveMode(input.saveMode) || isSaveAbort(input.error)) return;
    const rawStatus = input.statusCode ?? extractEditorSaveStatusCode(input.error);
    const statusCode = isEditorStatus(rawStatus) ? rawStatus : null;
    const lost = input.unsavedChangesLost === true;
    const fields = {
      studio: input.studio,
      save_mode: input.saveMode,
      error_code: classifyEditorSaveErrorCode(statusCode, input.errorCode, input.error),
      status_code: statusCode,
      unsaved_changes_lost: lost,
      client_build_sha: readTrackingRuntimeConfigFromDocument()?.appCommit ?? null,
    };
    if (lost) sendEditorDraftLostSignal({ ...fields, unsaved_changes_lost: true });
    captureTracertEvent('editor_save_failed', {
      ...fields,
      stability_module: 'work_load',
    }, { eventId: createEventId(), occurredAt: new Date() });
  } catch {
    // fail-open: save-failure telemetry must never break editor recovery
  }
}
