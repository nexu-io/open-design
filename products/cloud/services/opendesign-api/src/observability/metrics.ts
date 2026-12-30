import * as promClient from 'prom-client';
import { CloudError } from '../contracts/errors.js';
import { ExternalMcpError } from '../contracts/external-mcp.js';

const METRIC_PREFIX = 'opendesign_cloud_api';

export const DRAFT_LOSS_REASONS = [
  'reconciliation_required',
  'lost_authority',
  'quarantined',
  'other',
] as const;
export type DraftLossReason = (typeof DRAFT_LOSS_REASONS)[number];

export const PROJECT_SAVE_OPERATIONS = [
  'snapshot',
  'restore',
  'agent_change',
  'internal_save',
  'internal_commit',
] as const;
export type ProjectSaveOperation = (typeof PROJECT_SAVE_OPERATIONS)[number];

export const PROJECT_SAVE_OUTCOMES = ['success', 'failed', 'client_error'] as const;
export type ProjectSaveOutcome = (typeof PROJECT_SAVE_OUTCOMES)[number];

export const PROJECT_SAVE_FAILURE_CODES = [
  'none',
  'revision_conflict',
  'project_busy',
  'reconciliation_required',
  'shelf_unavailable',
  'service_unavailable',
  'payload_too_large',
  'internal_error',
  'other',
] as const;
export type ProjectSaveFailureCode = (typeof PROJECT_SAVE_FAILURE_CODES)[number];

export const VERSION_REGISTER_SOURCES = [
  'manual',
  'visual',
  'restore',
  'agent',
  'internal',
  'other',
] as const;
export type VersionRegisterSource = (typeof VERSION_REGISTER_SOURCES)[number];

export const VERSION_REGISTER_OUTCOMES = [
  'registered',
  'idempotent_replay',
  'conflict',
  'failed',
] as const;
export type VersionRegisterOutcome = (typeof VERSION_REGISTER_OUTCOMES)[number];

export const VERSION_REGISTER_FAILURE_CODES = [
  'none',
  'revision_conflict',
  'project_busy',
  'shelf_unavailable',
  'db_error',
  'internal_error',
  'other',
] as const;
export type VersionRegisterFailureCode = (typeof VERSION_REGISTER_FAILURE_CODES)[number];

const TRACKING_V2_OUTCOMES = ['sent', 'skipped', 'failed'] as const;
type TrackingV2Outcome = (typeof TRACKING_V2_OUTCOMES)[number];

export const DESIGN_EXPORT_FORMATS = ['html', 'zip', 'internal'] as const;
export type DesignExportFormat = (typeof DESIGN_EXPORT_FORMATS)[number];

export const DESIGN_EXPORT_OUTCOMES = ['success', 'aborted', 'failed'] as const;
export type DesignExportOutcome = (typeof DESIGN_EXPORT_OUTCOMES)[number];

export const DESIGN_EXPORT_FAILURE_CODES = [
  'none',
  'client_aborted',
  'stream_error',
  'shelf_unavailable',
  'not_found',
  'internal_error',
  'other',
] as const;
export type DesignExportFailureCode = (typeof DESIGN_EXPORT_FAILURE_CODES)[number];

export const PUBLIC_SHARE_ACCESS_SURFACES = [
  'visitor',
  'meta',
  'asset',
  'comments',
  'shell',
] as const;
export type PublicShareAccessSurface = (typeof PUBLIC_SHARE_ACCESS_SURFACES)[number];

export const PUBLIC_SHARE_ACCESS_OUTCOMES = [
  'success',
  'blocked_stopped',
  'not_found',
  'failed',
] as const;
export type PublicShareAccessOutcome = (typeof PUBLIC_SHARE_ACCESS_OUTCOMES)[number];

export const PUBLIC_SHARE_ACCESS_FAILURE_CODES = [
  'none',
  'publication_stopped',
  'not_found',
  'shelf_unavailable',
  'internal_error',
  'other',
] as const;
export type PublicShareAccessFailureCode = (typeof PUBLIC_SHARE_ACCESS_FAILURE_CODES)[number];

export const SHARE_STOP_SURFACES = ['visitor', 'meta', 'asset', 'comments'] as const;
export type ShareStopSurface = (typeof SHARE_STOP_SURFACES)[number];

export const SHARE_STOP_OUTCOMES = ['enforced', 'leaked'] as const;
export type ShareStopOutcome = (typeof SHARE_STOP_OUTCOMES)[number];

export const SHARE_STOP_STATUS_CODES = ['404', '410', '200', 'other'] as const;
export type ShareStopStatusCode = (typeof SHARE_STOP_STATUS_CODES)[number];

const DRAFT_LOSS_REASON_SET = new Set<string>(DRAFT_LOSS_REASONS);
const PROJECT_SAVE_OPERATION_SET = new Set<string>(PROJECT_SAVE_OPERATIONS);
const PROJECT_SAVE_OUTCOME_SET = new Set<string>(PROJECT_SAVE_OUTCOMES);
const PROJECT_SAVE_FAILURE_CODE_SET = new Set<string>(PROJECT_SAVE_FAILURE_CODES);
const VERSION_REGISTER_SOURCE_SET = new Set<string>(VERSION_REGISTER_SOURCES);
const VERSION_REGISTER_OUTCOME_SET = new Set<string>(VERSION_REGISTER_OUTCOMES);
const VERSION_REGISTER_FAILURE_CODE_SET = new Set<string>(VERSION_REGISTER_FAILURE_CODES);
const DESIGN_EXPORT_FORMAT_SET = new Set<string>(DESIGN_EXPORT_FORMATS);
const DESIGN_EXPORT_OUTCOME_SET = new Set<string>(DESIGN_EXPORT_OUTCOMES);
const DESIGN_EXPORT_FAILURE_CODE_SET = new Set<string>(DESIGN_EXPORT_FAILURE_CODES);
const PUBLIC_SHARE_ACCESS_SURFACE_SET = new Set<string>(PUBLIC_SHARE_ACCESS_SURFACES);
const PUBLIC_SHARE_ACCESS_OUTCOME_SET = new Set<string>(PUBLIC_SHARE_ACCESS_OUTCOMES);
const PUBLIC_SHARE_ACCESS_FAILURE_CODE_SET = new Set<string>(PUBLIC_SHARE_ACCESS_FAILURE_CODES);
const SHARE_STOP_SURFACE_SET = new Set<string>(SHARE_STOP_SURFACES);
const SHARE_STOP_OUTCOME_SET = new Set<string>(SHARE_STOP_OUTCOMES);
const SHARE_STOP_STATUS_CODE_SET = new Set<string>(SHARE_STOP_STATUS_CODES);

function boundLabel(value: string | undefined, allowed: ReadonlySet<string>, fallback = 'other'): string {
  if (!value) return fallback;
  const normalized = value.trim().toLowerCase();
  return allowed.has(normalized) ? normalized : fallback;
}

export function isNotImplementedError(error: unknown): boolean {
  if (error instanceof CloudError) return error.status === 501;
  if (error && typeof error === 'object' && 'status' in error && (error as { status?: unknown }).status === 501) {
    return true;
  }
  return false;
}

function isPgDatabaseError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code);
}

export function classifyProjectSaveError(
  error: unknown,
): { outcome: ProjectSaveOutcome; failureCode: ProjectSaveFailureCode } | null {
  if (isNotImplementedError(error)) return null;
  if (error instanceof ExternalMcpError) {
    switch (error.failure.error.code) {
      case 'PROJECT_BUSY':
        return { outcome: 'client_error', failureCode: 'project_busy' };
      case 'RECONCILIATION_REQUIRED':
        return { outcome: 'failed', failureCode: 'reconciliation_required' };
      case 'REQUEST_CONFLICT':
        return { outcome: 'client_error', failureCode: 'other' };
      default:
        return { outcome: 'failed', failureCode: 'other' };
    }
  }
  if (error instanceof CloudError) {
    switch (error.code) {
      case 'REVISION_CONFLICT':
        return { outcome: 'client_error', failureCode: 'revision_conflict' };
      case 'PROJECT_BUSY':
        return { outcome: 'client_error', failureCode: 'project_busy' };
      case 'PAYLOAD_TOO_LARGE':
        return { outcome: 'client_error', failureCode: 'payload_too_large' };
      case 'SHELF_UNAVAILABLE':
        return { outcome: 'failed', failureCode: 'shelf_unavailable' };
      case 'SERVICE_UNAVAILABLE':
      case 'AUTH_UNAVAILABLE':
        return { outcome: 'failed', failureCode: 'service_unavailable' };
      default:
        return error.status >= 500
          ? { outcome: 'failed', failureCode: 'internal_error' }
          : { outcome: 'client_error', failureCode: 'other' };
    }
  }
  return { outcome: 'failed', failureCode: 'internal_error' };
}

export function classifyVersionRegisterError(
  error: unknown,
): { outcome: VersionRegisterOutcome; failureCode: VersionRegisterFailureCode } | null {
  if (isNotImplementedError(error)) return null;
  if (error instanceof ExternalMcpError) {
    switch (error.failure.error.code) {
      case 'PROJECT_BUSY':
        return { outcome: 'failed', failureCode: 'project_busy' };
      case 'REQUEST_CONFLICT':
        return { outcome: 'conflict', failureCode: 'other' };
      default:
        return { outcome: 'failed', failureCode: 'other' };
    }
  }
  if (error instanceof CloudError) {
    switch (error.code) {
      case 'REVISION_CONFLICT':
        return { outcome: 'conflict', failureCode: 'revision_conflict' };
      case 'CONFLICT':
        return { outcome: 'conflict', failureCode: 'other' };
      case 'PROJECT_BUSY':
        return { outcome: 'failed', failureCode: 'project_busy' };
      case 'SHELF_UNAVAILABLE':
        return { outcome: 'failed', failureCode: 'shelf_unavailable' };
      default:
        return error.status >= 500
          ? { outcome: 'failed', failureCode: 'internal_error' }
          : { outcome: 'failed', failureCode: 'other' };
    }
  }
  if (isPgDatabaseError(error)) {
    return { outcome: 'failed', failureCode: 'db_error' };
  }
  return { outcome: 'failed', failureCode: 'internal_error' };
}

export function classifyDesignExportError(
  error: unknown,
  context: { aborted?: boolean; headersSent?: boolean } = {},
): { outcome: DesignExportOutcome; failureCode: DesignExportFailureCode } | null {
  if (isNotImplementedError(error)) return null;
  if (context.aborted) {
    return { outcome: 'aborted', failureCode: 'client_aborted' };
  }
  if (context.headersSent) {
    return { outcome: 'failed', failureCode: 'stream_error' };
  }
  if (error instanceof CloudError) {
    switch (error.code) {
      case 'SHELF_UNAVAILABLE':
        return { outcome: 'failed', failureCode: 'shelf_unavailable' };
      case 'NOT_FOUND':
      case 'PROJECT_NOT_FOUND':
      case 'VERSION_NOT_FOUND':
        return { outcome: 'failed', failureCode: 'not_found' };
      default:
        return error.status >= 500
          ? { outcome: 'failed', failureCode: 'internal_error' }
          : { outcome: 'failed', failureCode: 'other' };
    }
  }
  return { outcome: 'failed', failureCode: 'internal_error' };
}

export interface DesignBackendMetricsOptions {
  readonly isSynthetic?: () => boolean;
}

export interface DesignBackendMetrics {
  recordDraftLossConfirmed(reason: DraftLossReason | string): void;
  recordProjectSave(params: {
    operation: ProjectSaveOperation | string;
    outcome: ProjectSaveOutcome | string;
    failureCode?: ProjectSaveFailureCode | string;
  }): void;
  recordVersionRegister(params: {
    source: VersionRegisterSource | string;
    outcome: VersionRegisterOutcome | string;
    failureCode?: VersionRegisterFailureCode | string;
  }): void;
  recordTrackingV2Event(params: { eventName: 'export_finished'; outcome: TrackingV2Outcome }): void;
  recordDesignExport(params: {
    format: DesignExportFormat | string;
    outcome: DesignExportOutcome | string;
    failureCode?: DesignExportFailureCode | string;
  }): void;
  recordPublicShareAccess(params: {
    surface: PublicShareAccessSurface | string;
    outcome: PublicShareAccessOutcome | string;
    failureCode?: PublicShareAccessFailureCode | string;
  }): void;
  recordShareStopEnforcement(params: {
    surface: ShareStopSurface | string;
    statusCode: number | ShareStopStatusCode | string;
    outcome?: ShareStopOutcome | string;
  }): ShareStopOutcome | null;
}

export function createDesignBackendMetrics(
  registry: promClient.Registry,
  options: DesignBackendMetricsOptions = {},
): DesignBackendMetrics {
  const isSynthetic = options.isSynthetic ?? (() => false);

  const draftLossConfirmedTotal = new promClient.Counter({
    name: `${METRIC_PREFIX}_draft_loss_confirmed_total`,
    help: 'Total confirmed backend Design draft loss / persistence integrity anomaly events (single event P0).',
    labelNames: ['reason', 'stability_module'] as const,
    registers: [registry],
  });

  const projectSaveTotal = new promClient.Counter({
    name: `${METRIC_PREFIX}_project_save_total`,
    help: 'Total Design backend project save operations by operation, outcome, and failure code.',
    labelNames: ['operation', 'outcome', 'failure_code', 'stability_module'] as const,
    registers: [registry],
  });

  const versionRegisterTotal = new promClient.Counter({
    name: `${METRIC_PREFIX}_version_register_total`,
    help: 'Total Design project version registration outcomes by source and failure code.',
    labelNames: ['source', 'outcome', 'failure_code', 'stability_module'] as const,
    registers: [registry],
  });

  const trackingV2EventsTotal = new promClient.Counter({
    name: `${METRIC_PREFIX}_tracking_v2_events_total`,
    help: 'Tracking v2 delivery outcomes for standalone Design exports.',
    labelNames: ['event_name', 'outcome'] as const,
    registers: [registry],
  });

  const designExportTotal = new promClient.Counter({
    name: `${METRIC_PREFIX}_design_export_total`,
    help: 'Total Design file export operations (HTML/ZIP/internal) by format, outcome, and failure code.',
    labelNames: ['format', 'outcome', 'failure_code', 'stability_module'] as const,
    registers: [registry],
  });

  const publicShareAccessTotal = new promClient.Counter({
    name: `${METRIC_PREFIX}_public_share_access_total`,
    help: 'Total Design public share access outcomes by surface and failure code.',
    labelNames: ['surface', 'outcome', 'failure_code', 'stability_module'] as const,
    registers: [registry],
  });

  const shareStopEnforcementTotal = new promClient.Counter({
    name: `${METRIC_PREFIX}_share_stop_enforcement_total`,
    help: 'Total stopped-publication enforcement checks (404/410 enforced vs non-404/410 leaked P0).',
    labelNames: ['surface', 'outcome', 'status_code', 'stability_module'] as const,
    registers: [registry],
  });

  // Pre-initialize single-event P0 counters with 0 so Prometheus increase(...[5m])
  // reliably detects the very first 0 -> 1 transition instead of missing cold-start series.
  for (const outcome of TRACKING_V2_OUTCOMES) {
    trackingV2EventsTotal.inc({ event_name: 'export_finished', outcome }, 0);
  }
  for (const reason of DRAFT_LOSS_REASONS) {
    draftLossConfirmedTotal.inc({ reason, stability_module: 'work_load' }, 0);
  }
  for (const surface of SHARE_STOP_SURFACES) {
    for (const statusCode of ['200', 'other'] as const) {
      shareStopEnforcementTotal.inc(
        { surface, outcome: 'leaked', status_code: statusCode, stability_module: 'export_share' },
        0,
      );
    }
    for (const statusCode of ['404', '410'] as const) {
      shareStopEnforcementTotal.inc(
        { surface, outcome: 'enforced', status_code: statusCode, stability_module: 'export_share' },
        0,
      );
    }
  }

  return {
    recordDraftLossConfirmed(reason) {
      if (isSynthetic()) return;
      draftLossConfirmedTotal.inc({
        reason: boundLabel(reason, DRAFT_LOSS_REASON_SET, 'other'),
        stability_module: 'work_load',
      });
    },

    recordProjectSave({ operation, outcome, failureCode }) {
      if (isSynthetic()) return;
      const normalizedOutcome = boundLabel(outcome, PROJECT_SAVE_OUTCOME_SET, 'other');
      projectSaveTotal.inc({
        operation: boundLabel(operation, PROJECT_SAVE_OPERATION_SET, 'other'),
        outcome: normalizedOutcome,
        failure_code: boundLabel(
          failureCode ?? (normalizedOutcome === 'success' ? 'none' : 'other'),
          PROJECT_SAVE_FAILURE_CODE_SET,
          'other',
        ),
        stability_module: 'work_load',
      });
    },

    recordVersionRegister({ source, outcome, failureCode }) {
      if (isSynthetic()) return;
      const normalizedOutcome = boundLabel(outcome, VERSION_REGISTER_OUTCOME_SET, 'other');
      const defaultFailure = normalizedOutcome === 'registered' || normalizedOutcome === 'idempotent_replay'
        ? 'none'
        : 'other';
      versionRegisterTotal.inc({
        source: boundLabel(source, VERSION_REGISTER_SOURCE_SET, 'other'),
        outcome: normalizedOutcome,
        failure_code: boundLabel(failureCode ?? defaultFailure, VERSION_REGISTER_FAILURE_CODE_SET, 'other'),
        stability_module: 'work_load',
      });
    },

    recordTrackingV2Event({ eventName, outcome }) {
      if (isSynthetic()) return;
      trackingV2EventsTotal.inc({
        event_name: eventName === 'export_finished' ? eventName : 'other',
        outcome: TRACKING_V2_OUTCOMES.includes(outcome) ? outcome : 'failed',
      });
    },

    recordDesignExport({ format, outcome, failureCode }) {
      if (isSynthetic()) return;
      const normalizedOutcome = boundLabel(outcome, DESIGN_EXPORT_OUTCOME_SET, 'other');
      designExportTotal.inc({
        format: boundLabel(format, DESIGN_EXPORT_FORMAT_SET, 'other'),
        outcome: normalizedOutcome,
        failure_code: boundLabel(
          failureCode ?? (normalizedOutcome === 'success' ? 'none' : 'other'),
          DESIGN_EXPORT_FAILURE_CODE_SET,
          'other',
        ),
        stability_module: 'export_share',
      });
    },

    recordPublicShareAccess({ surface, outcome, failureCode }) {
      if (isSynthetic()) return;
      const normalizedOutcome = boundLabel(outcome, PUBLIC_SHARE_ACCESS_OUTCOME_SET, 'other');
      publicShareAccessTotal.inc({
        surface: boundLabel(surface, PUBLIC_SHARE_ACCESS_SURFACE_SET, 'other'),
        outcome: normalizedOutcome,
        failure_code: boundLabel(
          failureCode ?? (normalizedOutcome === 'success' ? 'none' : 'other'),
          PUBLIC_SHARE_ACCESS_FAILURE_CODE_SET,
          'other',
        ),
        stability_module: 'export_share',
      });
    },

    recordShareStopEnforcement({ surface, statusCode, outcome }) {
      if (isSynthetic()) return null;
      const rawStatus = typeof statusCode === 'number' ? String(statusCode) : String(statusCode ?? '').trim();
      const boundedStatus = boundLabel(rawStatus, SHARE_STOP_STATUS_CODE_SET, 'other');
      const derivedOutcome: ShareStopOutcome = boundedStatus === '404' || boundedStatus === '410'
        ? 'enforced'
        : 'leaked';
      const normalizedOutcome = outcome !== undefined
        ? boundLabel(outcome, SHARE_STOP_OUTCOME_SET, derivedOutcome)
        : derivedOutcome;
      shareStopEnforcementTotal.inc({
        surface: boundLabel(surface, SHARE_STOP_SURFACE_SET, 'other'),
        outcome: normalizedOutcome,
        status_code: boundedStatus,
        stability_module: 'export_share',
      });
      return normalizedOutcome as ShareStopOutcome;
    },
  };
}
