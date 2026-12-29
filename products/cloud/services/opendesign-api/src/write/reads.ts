import type { ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { readProject, type CollabDeps, type ProjectRef } from '../collab/projects.js';
import { CloudError } from '../contracts/errors.js';
import type { DesignVersionRecord } from '../db/types.js';
import { mapShelfErrorToCloudError, type ShelfClient } from '../shelf/client.js';
import { normalizeManifestDigests } from '../shelf/digest.js';

type ReadDeps = CollabDeps & { shelf: Pick<ShelfClient, 'readFileStream'> };

function parameter(query: URLSearchParams, key: string) {
  const values = query.getAll(key);
  if (values.length > 1 || (values.length && !values[0]?.trim())) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid ' + key);
  }
  return values[0];
}

export async function listProjectVersions(deps: ReadDeps, ref: ProjectRef, query: URLSearchParams) {
  const limit = parameter(query, 'limit') ?? '100';
  if (!/^[1-9]\d*$/.test(limit) || Number(limit) > 100) {
    throw new CloudError('INVALID_ARGUMENT', 'Expected a limit between 1 and 100');
  }
  await readProject(deps, ref);
  const { rows } = await deps.db.query<DesignVersionRecord>(`
    SELECT version_id, project_id, shelf_revision, source, label, summary,
           restored_from_version_id, request_id, created_by_app_user_id, created_by_member_id,
           files_manifest, created_at
      FROM design_project_versions WHERE project_id = $1
     ORDER BY CAST(shelf_revision AS BIGINT) DESC, created_at DESC LIMIT $2`, [ref.projectId, Number(limit)]);
  return rows.map(row => ({ ...row, files_manifest: normalizeManifestDigests(row.files_manifest) }));
}

export async function streamProjectFile(
  deps: ReadDeps, ref: ProjectRef, query: URLSearchParams, res: ServerResponse,
) {
  const path = parameter(query, 'filePath');
  if (!path || /[\\:\x00-\x1f\x7f]/.test(path) ||
      path.split('/').some(part => !part.trim() || part === '.' || part === '..')) {
    throw new CloudError('INVALID_ARGUMENT', 'Expected a relative file path');
  }
  const versionId = parameter(query, 'versionId');
  const { row } = await readProject(deps, ref);
  // Pin the manifest and the stream to the same revision even if a save races this read.
  const { rows: [version] } = await deps.db.query<Pick<DesignVersionRecord, 'shelf_revision' | 'files_manifest'>>(
    `SELECT shelf_revision, files_manifest FROM design_project_versions
      WHERE project_id = $1 AND ${versionId ? 'version_id' : 'shelf_revision'} = $2`,
    [ref.projectId, versionId ?? row.head_revision],
  );
  if (!version) throw new CloudError('NOT_FOUND', 'Version not found');
  const file = version.files_manifest.find(entry => entry.path === path);
  if (!file) throw new CloudError('NOT_FOUND', 'File not found');

  if (res.destroyed) return;
  const controller = new AbortController();
  const abort = () => { if (!res.writableFinished) controller.abort(); };
  res.once('close', abort);
  const revision = version.shelf_revision;
  try {
    const result = await deps.shelf.readFileStream({
      projectId: row.shelf_project_id, path, revision, signal: controller.signal,
    });
    if (result.status !== 'ok' || result.revision !== revision) {
      if (result.status === 'ok') await result.stream.cancel();
      throw new CloudError('SHELF_UNAVAILABLE', 'Unexpected file revision');
    }
    const type = file.contentType || result.contentType || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': /^[\x20-\x7e]+$/.test(type) ? type : 'application/octet-stream',
      'Cache-Control': 'private, no-store, no-transform',
      'X-Design-Revision': revision,
      // Project HTML and SVG must not execute with the application's origin.
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'X-Content-Type-Options': 'nosniff',
    });
    await pipeline(result.stream, res, { signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) return;
    throw mapShelfErrorToCloudError(error, { historicalRevision: revision !== row.head_revision });
  } finally {
    res.off('close', abort);
  }
}
