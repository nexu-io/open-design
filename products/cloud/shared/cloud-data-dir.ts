/**
 * Where one person's cloud data lives on the server data disk (OPEND-6094).
 *
 * In the cloud a person only sees their own games, conversations and files, in a personal
 * workspace and in a team workspace alike; a team shares quota, not content. The data disk
 * therefore holds one directory per workspace and user:
 *
 *   <APP_DATA_DIR>/ws/<workspaceId>/u/<userId>/
 *
 * Everything that reads or writes that data goes through this module, so the rule is not
 * repeated: the cloud bridge picks the directory for a request, and play looks a game up in it.
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';

/** The workspace and user a piece of cloud data belongs to, as the signed-in session names them. */
export type CloudDataOwner = { workspaceId: string; userId: string };

const OWNER_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Both IDs are the UUIDs the cloud account tables use; anything else never becomes a path. */
export function isCloudDataOwner(owner: { workspaceId?: unknown; userId?: unknown }): owner is CloudDataOwner {
  return typeof owner.workspaceId === 'string' && OWNER_ID.test(owner.workspaceId)
    && typeof owner.userId === 'string' && OWNER_ID.test(owner.userId);
}

/** A stable key for one owner; also the directory relative to the data disk, with `/` separators. */
export function cloudDataKey(owner: CloudDataOwner): string {
  if (!isCloudDataOwner(owner)) throw new Error('Invalid cloud data owner');
  return `ws/${owner.workspaceId.toLowerCase()}/u/${owner.userId.toLowerCase()}`;
}

/** The directory that holds one owner's games, conversations and uploads. */
export function cloudDataDir(dataDir: string, owner: CloudDataOwner): string {
  return path.join(path.resolve(dataDir), ...cloudDataKey(owner).split('/'));
}

/**
 * Names the data directory `dir` (a workspace store directory) for keys that must be unique per directory,
 * such as Shelf create request IDs: its path under the data disk when `dataDir` holds it (`ws/<workspace>/u/<user>`
 * in the cloud), its folder name otherwise.
 */
export function dataDirKey(dir: string, dataDir: string | undefined): string {
  const relative = dataDir ? path.relative(path.resolve(dataDir), path.resolve(dir)) : '';
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative)
    ? relative.split(path.sep).join('/')
    : path.basename(dir);
}

/** Every owner that has a directory on the data disk. */
export async function listCloudDataOwners(dataDir: string): Promise<CloudDataOwner[]> {
  const root = path.join(path.resolve(dataDir), 'ws');
  const names = (dir: string) => readdir(dir, { withFileTypes: true })
    .then(entries => entries.filter(entry => entry.isDirectory()).map(entry => entry.name))
    .catch(() => [] as string[]);
  const owners: CloudDataOwner[] = [];
  for (const workspaceId of await names(root)) {
    for (const userId of await names(path.join(root, workspaceId, 'u'))) {
      const owner = { workspaceId, userId };
      if (isCloudDataOwner(owner)) owners.push(owner);
    }
  }
  return owners;
}
