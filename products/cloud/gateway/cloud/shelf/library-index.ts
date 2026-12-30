/**
 * The cloud library as conversation code sees it (OPEND-6234).
 *
 * The library index lives in the api process (`AssetLibraryService`). The cloud bridge registers one `LibraryAccess`
 * per workspace store directory, already bound to that store's workspace, so conversation code can report a game's
 * media after a turn and a conversation upload after it is written, and find the file of a library asset the user
 * attached, without knowing the workspace ID. Without a registration (the local app) none of this happens.
 */
import type { ShelfFileEntry } from './client.ts';

export type LibraryIndexInput = {
  projectId: string;
  revision: string;
  files: readonly (ShelfFileEntry & { displayName?: string })[];
  checkJobId?: string;
  checkPath?: string;
  /**
   * `game` for files of a game's project; `upload` for files a user attached in a conversation; `generated` for what
   * the Agent made in a conversation's outputs project (OPEND-6755).
   */
  source: 'game' | 'upload' | 'generated';
  game?: { id: string; title: string };
};

export type ShelfIndexReceipt =
  | { path: string; status: 'confirmed'; assetId: string; versionId: string }
  | { path: string; status: 'pending'; jobId: string }
  | { path: string; status: 'failed'; reason: 'invalid_media' | 'version_unavailable' | 'worker_failed' | 'not_media' | 'deleted' };

export type LibraryIndexer = (input: LibraryIndexInput) => Promise<unknown>;

/**
 * A library version's file in Shelf; reads are pinned to `revision`, or to the latest one when Shelf pruned it and the
 * file there still has `etag` (`readRecordedShelfFile`).
 */
export type LibraryVersionFile = {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  shelf: { projectId: string; path: string; revision: string; etag?: string };
};

export type LibraryAccess = {
  index: LibraryIndexer;
  /** Let the media worker index a conversation once Pilot releases its writable mount. */
  queueCancelledOutputs(projectId: string): Promise<void>;
  /** The Shelf file of a version of this workspace's library; null when there is none or it is not in Shelf. */
  versionFile(assetId: string, versionId: string): Promise<LibraryVersionFile | null>;
};

const registered = new Map<string, LibraryAccess>();

export function setLibraryAccess(directory: string, access: LibraryAccess | undefined): void {
  if (access) registered.set(directory, access);
  else registered.delete(directory);
}

export function libraryAccessFor(directory: string): LibraryAccess | undefined {
  return registered.get(directory);
}

/** The folder of a game's project whose images, audio and video the library lists. */
export const GAME_MEDIA_DIR = 'assets/';

export function gameMediaFiles(files: readonly ShelfFileEntry[]): ShelfFileEntry[] {
  return files.filter(file => file.path.startsWith(GAME_MEDIA_DIR));
}
