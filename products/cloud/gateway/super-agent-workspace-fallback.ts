import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { listShelfFiles, type ShelfClient } from './cloud/shelf/client.ts';

export type BarePathResolution =
  | { kind: 'found'; relPath: string; targetReal?: string; rootReal?: string }
  | { kind: 'ambiguous' }
  | { kind: 'missing' };

export function isBareVisibleFilename(relPath: string): boolean {
  return Boolean(relPath && !relPath.includes('/') && !relPath.startsWith('.'));
}

/**
 * Resolves a bare filename (e.g. `bf01_hero_poster.png` clicked from a chat reply table) against a
 * Shelf project only when a single visible (non-dot) file has that exact basename.
 */
export async function resolveBareShelfFilename(
  runShelf: <T>(work: (shelf: ShelfClient) => Promise<T>) => Promise<T>,
  shelfProjectId: string,
  basename: string,
): Promise<BarePathResolution> {
  if (!isBareVisibleFilename(basename)) return { kind: 'missing' };
  const files = await runShelf(shelf => listShelfFiles(shelf, shelfProjectId));
  const matches = files.filter(file => {
    const segments = file.path.split('/');
    if (segments.some(seg => !seg || seg.startsWith('.'))) return false;
    return segments[segments.length - 1] === basename;
  });
  if (matches.length === 0) return { kind: 'missing' };
  if (matches.length > 1) return { kind: 'ambiguous' };
  return { kind: 'found', relPath: matches[0].path };
}

/**
 * Resolves a bare filename on a local disk root by checking `assets/<basename>` directly without a
 * recursive directory walk.
 */
export async function resolveBareDiskAssetFilename(
  rootDir: string,
  basename: string,
  isWithinRoot: (relative: string) => boolean,
): Promise<BarePathResolution> {
  if (!isBareVisibleFilename(basename)) return { kind: 'missing' };
  let rootReal: string;
  let targetReal: string;
  let st: Awaited<ReturnType<typeof lstat>>;
  try {
    rootReal = await realpath(rootDir);
    targetReal = await realpath(path.join(rootReal, 'assets', basename));
    st = await lstat(targetReal);
  } catch {
    // fail-open: missing local assets/<basename> keeps standard FILE_NOT_FOUND semantics.
    return { kind: 'missing' };
  }
  const relative = path.relative(rootReal, targetReal);
  if (!relative || !isWithinRoot(relative) || !st.isFile()) return { kind: 'missing' };
  return { kind: 'found', relPath: `assets/${basename}`, rootReal, targetReal };
}
