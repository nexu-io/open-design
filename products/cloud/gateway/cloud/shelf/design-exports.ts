/**
 * Shelf storage for the saved exports of cloud design projects (OPEND-6489). Each design project keeps its exports in
 * one Shelf project of their own, created with its first export, so exports never become versions of the design and
 * never enter the Agent's view of its files. PostgreSQL indexes each export with the revision its bytes were saved at.
 */
import { extname } from 'node:path';
import type { DesignExportIndex, DesignExportStore } from '../../../src/contracts/design-store.ts';
import { DesignError } from '../../../design-projects.ts';
import { loadShelfSdk, type ShelfClient } from '../../shelf/client.ts';

/** The Shelf create request ID of a design project's exports: one Shelf project per design project, however often retried. */
function exportsShelfRequestId(ownerKey: string, projectId: string): string {
  return `og-design-exports:${ownerKey}:${projectId}`;
}

function storageError(error: unknown): unknown {
  if (!(error instanceof loadShelfSdk().ShelfError)) return error;
  if (error.code === 'too_large') return new DesignError('INVALID_ARGUMENT', 'The export exceeds the storage size limit', 413);
  return new DesignError('UNSUPPORTED', 'Design export storage is unavailable; try again', 503);
}

export function shelfDesignExports(options: { client: ShelfClient; ownerKey: string; index: DesignExportIndex }): DesignExportStore {
  const { client, ownerKey, index } = options;
  const shelf = async <T>(call: () => Promise<T>): Promise<T> => {
    try { return await call(); } catch (error) { throw storageError(error); }
  };
  const bytesOf = async (entry: Awaited<ReturnType<DesignExportIndex['read']>>) => {
    if (!entry) return null;
    try {
      const result = await client.read({ projectId: entry.shelf.projectId, path: entry.shelf.path, revision: entry.shelf.revision });
      return result.status === 'ok' ? { record: entry.record, data: Buffer.from(result.body) } : null;
    } catch (error) {
      if (error instanceof loadShelfSdk().ShelfError && error.code === 'not_found') return null;
      throw storageError(error);
    }
  };
  return {
    async save(project, record, data) {
      const projectId = project.exportsShelfProjectId ?? (await shelf(() => client.createProject({
        requestId: exportsShelfRequestId(ownerKey, project.id), title: `${project.title} exports`,
      }))).projectId;
      // Each export is its own file, so exports saved at the same time do not conflict. The download takes its name
      // from the record; the Shelf path stays within the characters every Shelf path accepts.
      const path = `${record.exportId}${extname(record.filename).replace(/[^.a-z0-9]/gi, '').toLowerCase()}`;
      const committed = await shelf(() => client.commit({
        projectId, requestId: `og-design-export:${ownerKey}:${record.exportId}`, puts: [{ path, body: data, contentType: record.mime }],
      }));
      await index.add({ record, shelf: { projectId, path, revision: committed.revision } });
      return { exportsShelfProjectId: projectId };
    },

    read: async exportId => bytesOf(await index.read(exportId)),

    latest: async (projectId, format) => bytesOf(await index.latest(projectId, format)),

    // Shelf keeps no project deletion; the index rows that name the files are removed, so nothing reaches them.
    removeProject: project => index.removeProject(project.id),
  };
}
