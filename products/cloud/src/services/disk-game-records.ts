import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { GameReadersByOwner, StoredGameRecord } from '../contracts/game-store.ts';
import { cloudDataDir, cloudDataKey, listCloudDataOwners, type CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import { resolveSafeDiskFile } from './game-play-service.ts';

/**
 * People's games as files in the cloud data directory (`<dataDir>/ws/<workspace>/u/<user>/games/<id>/game.json`),
 * for a deployment without Shelf. With Shelf the api reads them from PostgreSQL instead (OPEND-6399). Symlinks are
 * not followed out of a person's directory.
 */
export function diskGameRecords(dataDir: string): GameReadersByOwner {
  const root = path.resolve(dataDir);

  /** The person's games folder, or null when it is missing or leaves the data directory. */
  const gamesDir = async (owner: CloudDataOwner): Promise<string | null> => {
    const dir = path.join(cloudDataDir(root, owner), 'games');
    try {
      const info = await lstat(dir);
      if (info.isSymbolicLink() || !info.isDirectory()) return null;
      const relative = path.relative(await realpath(root), await realpath(dir));
      return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? dir : null;
    } catch {
      return null;
    }
  };

  const read = async (owner: CloudDataOwner, gameId: string): Promise<StoredGameRecord | null> => {
    try {
      const file = await resolveSafeDiskFile(cloudDataDir(root, owner), `games/${gameId}/game.json`);
      return file ? JSON.parse(await readFile(file, 'utf8')) as StoredGameRecord : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  };

  return {
    forOwner: owner => ({
      read: gameId => read(owner, gameId),
      async ids() {
        const dir = await gamesDir(owner);
        if (!dir) return [];
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
        return entries.filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name);
      },
    }),
    async ownersOf(gameId) {
      const owners = (await listCloudDataOwners(root)).sort((a, b) => cloudDataKey(a).localeCompare(cloudDataKey(b)));
      const found: CloudDataOwner[] = [];
      for (const owner of owners) if (await read(owner, gameId)) found.push(owner);
      return found;
    },
  };
}
