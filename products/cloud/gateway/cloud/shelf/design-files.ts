/**
 * Shelf storage for cloud Design Studio projects (OPEND-6489). Each design project's files are one Shelf project, as
 * a game's are; the project's record in PostgreSQL names it. A version is the Shelf revision its files were saved at,
 * so its files are read back from Shelf by revision and nothing is copied aside.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { DesignFileStore, StoredDesignProject } from '../../../src/contracts/design-store.ts';
import { DesignError, designFile, isDesignProjectPath, type DesignAssetReader } from '../../../design-projects.ts';
import { isShelfFileBytesLimit } from '../../../shared/asset-limits.ts';
import { listShelfFilesAt, loadShelfSdk, readRecordedShelfFile, type ShelfClient } from '../../shelf/client.ts';

/** The Shelf create request ID of a design project: one Shelf project per design project, however often it is retried. */
function designShelfRequestId(ownerKey: string, projectId: string): string {
  return `og-design:${ownerKey}:${projectId}`;
}

function designError(error: unknown): unknown {
  if (!(error instanceof loadShelfSdk().ShelfError)) return error;
  if (error.code === 'conflict') return new DesignError('VERSION_CONFLICT', 'The design project changed since it was read; reload and try again');
  if (error.code === 'not_found') return new DesignError('NOT_FOUND', 'Design project files were not found');
  if (error.code === 'too_large') return new DesignError('INVALID_ARGUMENT', 'The design project exceeds the storage size or file count limit', 413);
  if (error.code === 'invalid_path') return new DesignError('INVALID_ARGUMENT', 'Unsupported design file path');
  return new DesignError('UNSUPPORTED', 'Design project storage is unavailable; try again', 503);
}

const shelfProject = (project: StoredDesignProject): string => {
  if (!project.shelfProjectId) throw new DesignError('NOT_FOUND', `Design project ${project.id} has no stored files`);
  return project.shelfProjectId;
};

export function shelfDesignFiles(options: { client: ShelfClient; ownerKey: string }): DesignFileStore {
  const { client, ownerKey } = options;
  const shelf = async <T>(call: () => Promise<T>): Promise<T> => {
    try { return await call(); } catch (error) { throw designError(error); }
  };
  const snapshotOf = (revision: string, files: { path: string; size: number; etag: string }[]) => ({
    revision,
    // Shelf's etag identifies the file's content, as the desktop's SHA-256 does.
    files: files.filter(file => isDesignProjectPath(file.path)).map(file => designFile(file.path, file.size, file.etag)),
  });
  const puts = (files: ReadonlyMap<string, Buffer>) => [...files].map(([path, body]) => ({ path, body }));
  return {
    async snapshot(project) {
      const { revision, files } = await shelf(() => listShelfFilesAt(client, shelfProject(project)));
      return snapshotOf(revision, files);
    },

    async revision(project) {
      return (await shelf(() => client.getRevision({ projectId: shelfProject(project) }))).revision;
    },

    async read(project, filePath, version) {
      if (version && !version.revision) return null;
      try {
        const result = await client.read({ projectId: shelfProject(project), path: filePath, ...(version?.revision ? { revision: version.revision } : {}) });
        return result.status === 'ok' ? Buffer.from(result.body) : null;
      } catch (error) {
        if (error instanceof loadShelfSdk().ShelfError && (error.code === 'not_found' || error.code === 'invalid_path')) return null;
        throw designError(error);
      }
    },

    async create(project, files) {
      const created = await shelf(() => client.createProject({
        requestId: designShelfRequestId(ownerKey, project.id), title: project.title, files: puts(files),
      }));
      return { shelfProjectId: created.projectId };
    },

    async commit(project, change) {
      const requestId = `og-design-commit:${createHash('sha256').update(`${ownerKey}\n${change.requestKey}`).digest('hex')}`;
      const result = await shelf(() => client.commit({
        projectId: shelfProject(project), requestId, baseRevision: change.basis,
        puts: puts(change.puts), deletes: [...change.deletes],
      }));
      // List the whole project at the committed revision: the commit result need not name unchanged files.
      const listed = await shelf(() => listShelfFilesAt(client, shelfProject(project), undefined, result.revision));
      return snapshotOf(listed.revision, listed.files);
    },

    // A Shelf revision keeps its files; the version only records it.
    retain: async (_project, snapshot) => ({ revision: snapshot.revision }),

    // Shelf keeps no project deletion; the record that names the files is removed, so nothing reaches them.
    remove: async () => {},

    directory: () => undefined,
  };
}

/** A library version's file in Shelf, as the asset library hands it out; null when there is no such version. */
type LibraryVersionFileOf = (assetId: string, versionId: string) => Promise<{
  filename: string;
  sizeBytes: number;
  shelf: { projectId: string; path: string; revision: string; etag?: string };
} | null>;

/**
 * Reads library assets placed in a cloud design from the person's library in Shelf (OPEND-6489). The bytes are read
 * only when the import asks, after it checked the version's size and type.
 */
export function shelfDesignAssets(options: { client: ShelfClient; versionFile: LibraryVersionFileOf }): DesignAssetReader {
  const unavailable = (error: unknown): unknown => {
    if (error instanceof DesignError) return error;
    if ((error as { status?: unknown }).status === 404) return new DesignError('NOT_FOUND', 'Workspace asset not found');
    if (isShelfFileBytesLimit(error)) {
      return new DesignError('INVALID_ARGUMENT', 'Workspace asset exceeds the 100 MB attachment limit', 413);
    }
    return new DesignError('UNSUPPORTED', 'The asset library is unavailable; try again', 503);
  };
  return async ({ assetId, versionId }) => {
    const file = await options.versionFile(assetId, versionId).catch((error: unknown) => { throw unavailable(error); });
    if (!file) return null;
    return {
      name: path.parse(file.filename).name,
      versionId,
      filename: file.filename,
      sizeBytes: file.sizeBytes,
      async read() {
        try {
          const read = await readRecordedShelfFile(options.client, file.shelf);
          if (read.status !== 'ok') throw new DesignError('NOT_FOUND', 'Workspace asset not found');
          return Buffer.from(read.body);
        } catch (error) {
          if (error instanceof loadShelfSdk().ShelfError && error.code === 'not_found') throw new DesignError('NOT_FOUND', 'Workspace asset not found');
          throw unavailable(error);
        }
      },
    };
  };
}
