/**
 * Workspace Shelf library shard management and shared streaming upload helpers (OPEND-7848).
 *
 * Shelf enforces per-project quotas (`project_bytes` and `project_files`). Rather than letting a
 * workspace's asset library get permanently stuck on `LIBRARY_STORAGE_LIMIT`, we transparently roll
 * over to a new shard project while retaining all historical shard IDs for safe asset deletions.
 */
import { readFile } from 'node:fs/promises';
import { and, eq, isNull } from 'drizzle-orm';
import type { ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import { CloudError } from '../contracts/errors.ts';
import type { Database } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import { workspaces } from '../db/schema/auth.ts';
import type { LibraryFileLocation, LibraryFileStore } from './shelf-asset-store.ts';

/** Quota reasons that represent project-wide limits and can be recovered by sharding. */
export const PROJECT_QUOTA_REASONS = new Set<string>(['project_bytes', 'project_files']);

/** Returns true only when Shelf rejected a write due to a project-wide file or byte quota. */
export function isRolloverQuotaReason(reason: unknown): boolean {
  return typeof reason === 'string' && PROJECT_QUOTA_REASONS.has(reason);
}

/** Deterministic Shelf create request ID for a workspace's Nth library shard (`0` preserves legacy ID). */
export function libraryShardRequestId(workspaceId: string, shardIndex: number): string {
  return shardIndex <= 0 ? `og-library:${workspaceId}` : `og-library:${workspaceId}:${shardIndex}`;
}

/** Audit-friendly Shelf scopePath for a workspace library shard. */
export function libraryShardScopePath(workspaceId: string, shardIndex: number): string {
  return `og-library/${workspaceId}/${shardIndex}`;
}

/** Merges raw DB shard lists and extra project IDs into a deduplicated, insertion-ordered array. */
export function mergeLibraryShardIds(raw: unknown, ...ids: Array<string | null | undefined>): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    merged.push(trimmed);
  };
  if (Array.isArray(raw)) {
    for (const entry of raw) add(entry);
  }
  for (const id of ids) add(id);
  return merged;
}

export interface WorkspaceLibraryShardsState {
  activeProjectId: string | null;
  shardProjectIds: string[];
}

/** Loads the workspace's active library project ID and complete list of known shard project IDs. */
export async function loadWorkspaceLibraryShards(
  db: Database,
  workspaceId: string,
): Promise<WorkspaceLibraryShardsState> {
  const [row] = await db
    .select({
      projectId: workspaces.libraryShelfProjectId,
      shardProjectIds: workspaces.libraryShelfShardProjectIds,
    })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  if (!row) throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace not found', { status: 403 });
  const activeProjectId = row.projectId ?? null;
  return {
    activeProjectId,
    shardProjectIds: mergeLibraryShardIds(row.shardProjectIds, activeProjectId),
  };
}

/** Returns true if `projectId` belongs to the workspace's active library project or any historical shard. */
export async function workspaceOwnsLibraryProject(
  db: Database,
  workspaceId: string,
  projectId: string,
): Promise<boolean> {
  if (!projectId) return false;
  const state = await loadWorkspaceLibraryShards(db, workspaceId);
  return state.shardProjectIds.includes(projectId);
}

/** Resolves the workspace's active library project, creating shard 0 idempotently on first use. */
export async function resolveOrCreateLibraryProject(params: {
  db: Database;
  shelf: ShelfClient;
  workspaceId: string;
}): Promise<string> {
  const { db, shelf, workspaceId } = params;
  const current = await loadWorkspaceLibraryShards(db, workspaceId);
  if (current.activeProjectId) return current.activeProjectId;

  const created = await shelf.createProject({
    requestId: libraryShardRequestId(workspaceId, 0),
    title: 'Workspace library',
    scopePath: libraryShardScopePath(workspaceId, 0),
  });
  const shardList = mergeLibraryShardIds(current.shardProjectIds, created.projectId);
  const query = db
    .update(workspaces)
    .set(
      asUpdate(workspaces, {
        libraryShelfProjectId: created.projectId,
        libraryShelfShardProjectIds: shardList,
      }),
    )
    .where(and(eq(workspaces.id, workspaceId), isNull(workspaces.libraryShelfProjectId)));
  const updated =
    typeof (query as { returning?: unknown }).returning === 'function'
      ? await (query as unknown as { returning: (cols: unknown) => Promise<Array<{ projectId?: string | null }>> }).returning({
          projectId: workspaces.libraryShelfProjectId,
        })
      : await (query as unknown as Promise<unknown>).then(() => [{ projectId: created.projectId }]);
  if (Array.isArray(updated) && updated.length > 0 && updated[0]?.projectId) {
    return updated[0].projectId;
  }
  const latest = await loadWorkspaceLibraryShards(db, workspaceId);
  return latest.activeProjectId ?? created.projectId;
}

/**
 * Rotates a full library shard to a fresh shard project using PG CAS so concurrent workers do not
 * leak orphan empty shards.
 */
export async function rolloverLibraryProject(params: {
  db: Database;
  shelf: ShelfClient;
  workspaceId: string;
  failedProjectId: string;
}): Promise<{ projectId: string; rolledOverByPeer: boolean }> {
  const { db, shelf, workspaceId, failedProjectId } = params;
  const fresh = await loadWorkspaceLibraryShards(db, workspaceId);
  if (fresh.activeProjectId && fresh.activeProjectId !== failedProjectId) {
    return { projectId: fresh.activeProjectId, rolledOverByPeer: true };
  }

  const existingShards = mergeLibraryShardIds(fresh.shardProjectIds, failedProjectId);
  const nextShardIndex = existingShards.length;
  const created = await shelf.createProject({
    requestId: libraryShardRequestId(workspaceId, nextShardIndex),
    title: `Workspace library (shard ${nextShardIndex})`,
    scopePath: libraryShardScopePath(workspaceId, nextShardIndex),
  });
  const nextShards = mergeLibraryShardIds(existingShards, created.projectId);

  const query = db
    .update(workspaces)
    .set(
      asUpdate(workspaces, {
        libraryShelfProjectId: created.projectId,
        libraryShelfShardProjectIds: nextShards,
      }),
    )
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.libraryShelfProjectId, failedProjectId)));
  const updated =
    typeof (query as { returning?: unknown }).returning === 'function'
      ? await (query as unknown as { returning: (cols: unknown) => Promise<Array<{ projectId?: string | null }>> }).returning({
          projectId: workspaces.libraryShelfProjectId,
        })
      : await (query as unknown as Promise<unknown>).then(() => [{ projectId: created.projectId }]);

  if (Array.isArray(updated) && updated.length > 0 && updated[0]?.projectId) {
    return { projectId: updated[0].projectId, rolledOverByPeer: false };
  }
  const winner = await loadWorkspaceLibraryShards(db, workspaceId);
  return { projectId: winner.activeProjectId ?? created.projectId, rolledOverByPeer: true };
}

export interface ShelfErrorInfo {
  code?: string;
  quotaReason?: string;
}

/**
 * Executes a library commit against the active shard, rolling over once if Shelf rejects the commit
 * due to a project-level quota (`project_bytes` or `project_files`).
 */
export async function commitWithShardRollover<T>(params: {
  db: Database;
  shelf: ShelfClient;
  workspaceId: string;
  cache: Map<string, string>;
  getActiveProjectId: () => Promise<string>;
  getShelfErrorInfo: (error: unknown) => ShelfErrorInfo;
  toCloudFailure: (error: unknown) => Error;
  commitFn: (projectId: string) => Promise<T>;
}): Promise<T> {
  let projectId: string | undefined;
  try {
    projectId = await params.getActiveProjectId();
    return await params.commitFn(projectId);
  } catch (error) {
    // Resolve failures belong to the same stable CloudError boundary, but cannot
    // trigger rollover because no write-quota rejection has occurred.
    if (!projectId) throw params.toCloudFailure(error);
    const info = params.getShelfErrorInfo(error);
    if (info.code !== 'too_large' || !isRolloverQuotaReason(info.quotaReason)) {
      throw params.toCloudFailure(error);
    }
    params.cache.delete(params.workspaceId);
    let rolled: { projectId: string; rolledOverByPeer: boolean };
    try {
      rolled = await rolloverLibraryProject({
        db: params.db,
        shelf: params.shelf,
        workspaceId: params.workspaceId,
        failedProjectId: projectId,
      });
    } catch (rolloverError) {
      throw params.toCloudFailure(rolloverError);
    }
    if (!rolled.projectId || rolled.projectId === projectId) {
      throw params.toCloudFailure(error);
    }
    params.cache.set(params.workspaceId, rolled.projectId);
    try {
      return await params.commitFn(rolled.projectId);
    } catch (retryError) {
      throw params.toCloudFailure(retryError);
    }
  }
}

/**
 * Shared helper for streaming a local file to `LibraryFileStore.putFile` when available, falling
 * back to `LibraryFileStore.put` for mocks/stores without `putFile`.
 */
export async function commitLocalFileToLibrary(params: {
  library: Pick<LibraryFileStore, 'put' | 'putFile'>;
  workspaceId: string;
  assetId: string;
  versionId: string;
  filename: string;
  filePath: string;
  sha256: string;
  sizeBytes: number;
  contentType: string;
  requestId?: string;
}): Promise<LibraryFileLocation> {
  if (params.library.putFile) {
    return params.library.putFile({
      workspaceId: params.workspaceId,
      assetId: params.assetId,
      versionId: params.versionId,
      filename: params.filename,
      filePath: params.filePath,
      sha256: params.sha256,
      sizeBytes: params.sizeBytes,
      contentType: params.contentType,
      ...(params.requestId ? { requestId: params.requestId } : {}),
    });
  }
  return params.library.put({
    workspaceId: params.workspaceId,
    assetId: params.assetId,
    versionId: params.versionId,
    filename: params.filename,
    body: await readFile(params.filePath),
    contentType: params.contentType,
    ...(params.requestId ? { requestId: params.requestId } : {}),
  });
}
