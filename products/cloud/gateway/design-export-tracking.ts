import { getCloudTrackingBridge } from './cloud-tracking-context.ts';
import { designExportFinished, type DesignExportResult } from '../shared/design-export-tracking.ts';
import type { DesignExportFormat } from '../shared/design-project.ts';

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

function emitDesignExportFinished(input: DesignExportResult & { dataDirectory: string }): void {
  const bridge = getCloudTrackingBridge(input.dataDirectory);
  if (!bridge?.hooks.onExportFinished) return;
  void Promise.resolve(bridge.hooks.onExportFinished(bridge.actor, designExportFinished(input, bridge.actor))).catch(() => {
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
