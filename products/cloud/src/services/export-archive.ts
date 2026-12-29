import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { assets, assetVersions } from '../db/schema/blobs-assets.ts';
import { jobs } from '../db/schema/jobs.ts';
import type { MediaIngestPayloadMap } from '../contracts/jobs.ts';
import { deterministicUuid } from './shelf-asset-store.ts';

/**
 * Saving a finished cloud export to the asset library (OPEND-6767). Each export has one `media_ingest` job whose ID
 * derives from the export job; the media worker reads the rendered file and saves it as a `render` library version
 * that records the source project and the frozen project version. The render worker requests the save when an export
 * completes, and the export API requests it again to retry a failed save or to save an older export.
 */

/** Queues the media worker job; the API, Studio and render worker queue services all fit. */
export interface ExportArchiveQueue {
  enqueueMediaIngest(name: 'export_archive', payload: MediaIngestPayloadMap['export_archive']): Promise<unknown>;
}

export type ExportArchiveState = 'queued' | 'running' | 'completed' | 'failed';

/** Whether an export's video is in the asset library, as the export API reports it. */
export interface ExportArchiveStatus {
  state: ExportArchiveState;
  assetId?: string;
  versionId?: string;
  errorCode?: string;
  errorMessage?: string;
  updatedAt: number;
}

/** The `media_ingest` job that saves an export to the library; a repeated request finds the same job. */
export function exportArchiveJobId(exportJobId: string): string {
  return deterministicUuid(`${exportJobId}:archive`);
}

type ArchiveJobRow = Pick<
  typeof jobs.$inferSelect,
  'id' | 'state' | 'resultJson' | 'errorCode' | 'errorMessage' | 'updatedAt'
>;

function toStatus(row: ArchiveJobRow): ExportArchiveStatus {
  const state: ExportArchiveState =
    row.state === 'completed' || row.state === 'failed' || row.state === 'running' ? row.state : 'queued';
  const result = (row.resultJson ?? {}) as Record<string, unknown>;
  return {
    state,
    ...(state === 'completed' && typeof result.assetId === 'string' ? { assetId: result.assetId } : {}),
    ...(state === 'completed' && typeof result.versionId === 'string' ? { versionId: result.versionId } : {}),
    ...(state === 'failed' && row.errorCode ? { errorCode: row.errorCode } : {}),
    ...(state === 'failed' && row.errorMessage ? { errorMessage: row.errorMessage } : {}),
    updatedAt: row.updatedAt.getTime(),
  };
}

const archiveColumns = {
  id: jobs.id,
  state: jobs.state,
  resultJson: jobs.resultJson,
  errorCode: jobs.errorCode,
  errorMessage: jobs.errorMessage,
  updatedAt: jobs.updatedAt,
  inputPayload: jobs.inputPayload,
};

/**
 * Which save of the export this is. Each save after the saved version was deleted or trashed gets new library asset
 * and version IDs, because the earlier ones remain bound to their Shelf commits (and a trashed asset can be restored).
 */
export function exportArchiveGeneration(inputPayload: unknown): number {
  const generation = (inputPayload as { saveGeneration?: unknown } | null)?.saveGeneration;
  return typeof generation === 'number' && Number.isInteger(generation) && generation > 0 ? generation : 0;
}

/** The save status of each listed export that has one; exports never saved are absent. */
export async function loadExportArchives(
  db: Database,
  workspaceId: string,
  exportJobIds: readonly string[],
  durationsByVersion?: Map<string, number>,
): Promise<Map<string, ExportArchiveStatus>> {
  const byArchiveId = new Map(exportJobIds.map((id) => [exportArchiveJobId(id), id]));
  const statuses = new Map<string, ExportArchiveStatus>();
  if (byArchiveId.size === 0) return statuses;
  const rows = await db
    .select(archiveColumns)
    .from(jobs)
    .where(and(eq(jobs.workspaceId, workspaceId), eq(jobs.kind, 'media_ingest'), inArray(jobs.id, [...byArchiveId.keys()])));
  const present = await presentVersionIds(db, workspaceId, rows, durationsByVersion);
  for (const row of rows) {
    const exportJobId = byArchiveId.get(row.id);
    if (!exportJobId) continue;
    // A completed save whose asset version was deleted or moved to the Trash no longer counts as saved, so it can be
    // saved again.
    if (row.state === 'completed' && !present.has(savedVersionId(row) ?? '')) continue;
    statuses.set(exportJobId, toStatus(row));
  }
  return statuses;
}

function savedVersionId(row: ArchiveJobRow): string | undefined {
  const result = (row.resultJson ?? {}) as Record<string, unknown>;
  return typeof result.versionId === 'string' ? result.versionId : undefined;
}

/**
 * The saved asset versions of completed archive rows that are still in the library. A version whose asset is in the
 * Trash does not count: the library list hides it, so the export offers saving again rather than a link to nothing.
 */
async function presentVersionIds(db: Database, workspaceId: string, rows: readonly ArchiveJobRow[], durationsByVersion?: Map<string, number>): Promise<Set<string>> {
  const ids = rows.filter((row) => row.state === 'completed').map(savedVersionId).filter((id): id is string => Boolean(id));
  if (ids.length === 0) return new Set();
  const found = await db
    .select({ id: assetVersions.id, durationSec: assetVersions.durationSec })
    .from(assetVersions)
    .innerJoin(assets, and(eq(assets.id, assetVersions.assetId), eq(assets.workspaceId, workspaceId)))
    .where(and(eq(assetVersions.workspaceId, workspaceId), inArray(assetVersions.id, ids), eq(assets.trashed, false)));
  if (durationsByVersion) {
    for (const { id, durationSec } of found) {
      if (durationSec && Number.isFinite(durationSec) && durationSec > 0) durationsByVersion.set(id, durationSec);
    }
  }
  return new Set(found.map((row) => row.id));
}

/**
 * Starts saving a completed export to the library, or reports the save already done. A failed save, or one whose
 * saved asset version was since deleted or moved to the Trash, starts again;
 * a queued or running one is queued again under the same queue job ID, which the queue keeps to one run. The caller
 * checks that the export is completed and that the user may write.
 */
export async function requestExportArchive(
  deps: { db: Database; queues: ExportArchiveQueue },
  input: { workspaceId: string; exportJobId: string },
): Promise<ExportArchiveStatus> {
  const archiveJobId = exportArchiveJobId(input.exportJobId);
  const now = new Date();
  const created = await deps.db
    .insert(jobs)
    .values(
      asInsert(jobs, {
        id: archiveJobId,
        workspaceId: input.workspaceId,
        // No projectId: project pages list a project's queued media_ingest jobs as pending imports, and this save is
        // not an import into the project. The export link lives in inputPayload.
        projectId: null,
        kind: 'media_ingest',
        state: 'queued',
        stage: 'export_archive',
        progress: 0,
        inputPayload: { exportJobId: input.exportJobId },
        createdAt: now,
        updatedAt: now,
      }),
    )
    .onConflictDoNothing({ target: jobs.id })
    .returning({ id: jobs.id });

  const [row] = await deps.db
    .select(archiveColumns)
    .from(jobs)
    .where(and(eq(jobs.id, archiveJobId), eq(jobs.workspaceId, input.workspaceId)))
    .limit(1);
  if (!row) throw new Error(`Export archive job ${archiveJobId} is missing`);
  const saved = row.state === 'completed' && (await presentVersionIds(deps.db, input.workspaceId, [row])).size > 0;
  if (saved) return toStatus(row);
  // Exports exceeding the asset library size limit cannot succeed on retry; keep the permanent failure state.
  // A save Shelf refused under its storage limit (LIBRARY_STORAGE_LIMIT) starts again below: the worker does not retry
  // it, so this request is how a save resumes once the limit changes (OPEND-6960).
  if (row.state === 'failed' && row.errorCode === 'ASSET_TOO_LARGE') return toStatus(row);

  let current: ArchiveJobRow = row;
  // A failed save starts again under the same IDs; a completed one whose asset version was deleted or trashed starts a
  // new save.
  // An existing queued or running save is queued again in case its queue job was lost, and its timestamp marks the
  // new request.
  if (created.length === 0) {
    const resave = row.state === 'completed';
    const restart = row.state === 'failed' || row.state === 'cancelled' || resave;
    const [reset] = await deps.db
      .update(jobs)
      .set(
        asUpdate(jobs, restart ? {
          ...(resave
            ? { inputPayload: { exportJobId: input.exportJobId, saveGeneration: exportArchiveGeneration(row.inputPayload) + 1 } }
            : {}),
          state: 'queued',
          stage: 'export_archive',
          progress: 0,
          failureStage: null,
          errorCode: null,
          errorMessage: null,
          resultJson: null,
          terminalAt: null,
          updatedAt: now,
        } : { updatedAt: now }),
      )
      .where(and(eq(jobs.id, archiveJobId), eq(jobs.workspaceId, input.workspaceId), eq(jobs.state, row.state)))
      .returning(archiveColumns);
    if (reset) {
      current = reset;
    } else {
      // Another request reset or finished it first; report what is stored now.
      const [latest] = await deps.db
        .select(archiveColumns)
        .from(jobs)
        .where(and(eq(jobs.id, archiveJobId), eq(jobs.workspaceId, input.workspaceId)))
        .limit(1);
      if (latest) current = latest;
    }
  }

  await deps.queues.enqueueMediaIngest('export_archive', {
    jobId: archiveJobId,
    workspaceId: input.workspaceId,
    exportJobId: input.exportJobId,
  });
  return toStatus(current);
}
