import { randomUUID } from 'node:crypto';
import { getCloudTrackingBridge } from './cloud-tracking-context.ts';
import {
  designExportFormatToV2ExportFormat,
  designScenarioToV2WorkType,
} from '../shared/cloud-tracking-bridge.ts';
import type { DesignExportFormat } from '../shared/design-project.ts';
import type {
  V2ExportFailureCode,
  V2ExportFailureStage,
  V2FailureCategory,
} from '../tracking/v2/enums.ts';

interface TrackedDesignExportInput {
  format?: DesignExportFormat | string;
  versionId?: string | null;
  filePath?: string | null;
  outputPath?: string;
}

interface TrackedDesignExportService<
  TResult extends { filename: string; mime: string; data: Buffer; projectRevision: string; scenario: string },
  TSaved extends { exportId: string },
> {
  get(id: string): Promise<{ scenario: string }>;
  exportProject(
    id: string,
    input: { format: DesignExportFormat; versionId?: string | null; filePath?: string | null },
  ): Promise<TResult>;
  saveExportRecord(
    projectId: string,
    exported: { filename: string; mime: string; data: Buffer; projectRevision?: string | null },
    meta: {
      format: DesignExportFormat;
      versionId?: string | null;
      projectRevision?: string | null;
      filePath?: string | null;
      outputPath?: string;
    },
  ): Promise<TSaved>;
}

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
  if (code === 'INVALID_ARGUMENT' || code === 'NOT_FOUND') {
    return { failureStage: 'validation', failureCode: 'invalid_project', failureCategory: 'user' };
  }
  if (code === 'AUTH_REQUIRED') {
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

function emitDesignExportFinished(input: {
  dataDirectory: string;
  exportId?: string;
  workId: string;
  scenario?: string | null;
  format?: string;
  startedMs: number;
  outcome: 'success' | 'failure';
  error?: unknown;
}): void {
  const bridge = getCloudTrackingBridge(input.dataDirectory);
  if (!bridge?.hooks.onExportFinished) return;
  const failure = input.outcome === 'failure'
    ? classifyDesignExportFailure(input.error, input.format)
    : undefined;
  void Promise.resolve(bridge.hooks.onExportFinished(bridge.actor, {
    exportId: input.exportId || randomUUID(),
    attemptNo: 1,
    workId: input.workId,
    workType: designScenarioToV2WorkType(input.scenario),
    studio: 'design',
    format: designExportFormatToV2ExportFormat(input.format),
    caller: bridge.actor.caller ?? 'user',
    ...(bridge.actor.clientApp ? { clientApp: bridge.actor.clientApp } : {}),
    ...(bridge.actor.chatId ? { chatId: bridge.actor.chatId } : {}),
    outcome: input.outcome,
    ...failure,
    durationMs: Math.max(0, Date.now() - input.startedMs),
  })).catch(() => {
    // fail-open: best-effort export_finished analytics must never break export responses
  });
}

export async function runTrackedDesignExport<
  TResult extends { filename: string; mime: string; data: Buffer; projectRevision: string; scenario: string },
  TSaved extends { exportId: string },
>(
  dataDirectory: string,
  service: TrackedDesignExportService<TResult, TSaved>,
  projectId: string,
  input: TrackedDesignExportInput,
  saveRecord: true,
): Promise<{ exported: TResult; saved: TSaved }>;
export async function runTrackedDesignExport<
  TResult extends { filename: string; mime: string; data: Buffer; projectRevision: string; scenario: string },
  TSaved extends { exportId: string },
>(
  dataDirectory: string,
  service: TrackedDesignExportService<TResult, TSaved>,
  projectId: string,
  input: TrackedDesignExportInput,
  saveRecord: boolean,
): Promise<{ exported: TResult; saved: TSaved | null }>;
export async function runTrackedDesignExport<
  TResult extends { filename: string; mime: string; data: Buffer; projectRevision: string; scenario: string },
  TSaved extends { exportId: string },
>(
  dataDirectory: string,
  service: TrackedDesignExportService<TResult, TSaved>,
  projectId: string,
  input: TrackedDesignExportInput,
  saveRecord: boolean,
): Promise<{ exported: TResult; saved: TSaved | null }> {
  const startedMs = Date.now();
  const format = typeof input.format === 'string' ? input.format : undefined;
  try {
    const exported = await service.exportProject(projectId, {
      format: input.format as DesignExportFormat,
      versionId: input.versionId,
      filePath: input.filePath,
    });
    const saved = saveRecord
      ? await service.saveExportRecord(projectId, exported, {
          format: input.format as DesignExportFormat,
          versionId: input.versionId,
          projectRevision: exported.projectRevision,
          filePath: input.filePath,
          ...(input.outputPath ? { outputPath: input.outputPath } : {}),
        })
      : null;
    emitDesignExportFinished({
      dataDirectory,
      exportId: saved?.exportId,
      workId: projectId,
      scenario: exported.scenario,
      format,
      startedMs,
      outcome: 'success',
    });
    return { exported, saved };
  } catch (err) {
    const fallbackProject = await service.get(projectId).catch(() => {
      // fail-open: best-effort fallback scenario lookup for export failure telemetry
      return null;
    });
    emitDesignExportFinished({
      dataDirectory,
      workId: projectId,
      scenario: fallbackProject?.scenario,
      format,
      startedMs,
      outcome: 'failure',
      error: err,
    });
    throw err;
  }
}
