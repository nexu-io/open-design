import { type LibraryFileLocation } from '../services/shelf-asset-store.ts';

export function parseLocation(raw: unknown): LibraryFileLocation | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = raw as Record<string, unknown>;
  if (typeof value.projectId !== 'string' || typeof value.path !== 'string' || typeof value.revision !== 'string') return undefined;
  if (typeof value.size !== 'number' || !Number.isSafeInteger(value.size) || value.size < 0) return undefined;
  return {
    projectId: value.projectId,
    path: value.path,
    revision: value.revision,
    ...(typeof value.etag === 'string' ? { etag: value.etag } : {}),
    size: value.size,
  };
}
