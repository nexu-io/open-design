import { link, lstat, mkdtemp, open, rm, rmdir, type FileHandle } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { BigIntStats } from "node:fs";

// On Windows bigint preserves the full volume/file ID. Include creation time
// for recycled IDs. A volume returning no file ID cannot authorize deletion.
function downloadIdentity(stat: BigIntStats): string | undefined {
  return stat.ino === 0n ? undefined : [stat.dev, stat.ino, stat.birthtimeNs].join("/");
}

// A retry can save into this directory while the previous cleanup is stalled.
// Remove only this attempt's part and let the filesystem enforce emptiness.
export interface DownloadPart { path: string; directoryId: string; fileId: string }

async function matches(path: string, id: string | undefined, directory = false): Promise<boolean> {
  if (!id) return false;
  const stat = await lstat(path, { bigint: true });
  return (directory ? stat.isDirectory() : stat.isFile()) && downloadIdentity(stat) === id;
}

export async function removePart(part: DownloadPart): Promise<void> {
  if (!await ownsPart(part)) return;
  const { path, directoryId } = part;
  await rm(path, { force: true });
  if (!await matches(dirname(path), directoryId, true)) return;
  try { await rmdir(dirname(path)); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "ENOENT") throw error;
  }
}

export async function createDownloadPart(destination: string): Promise<DownloadPart> {
  const directory = await mkdtemp(join(dirname(destination), ".od-download-"));
  const stat = await lstat(directory, { bigint: true });
  const directoryId = downloadIdentity(stat);
  if (!stat.isDirectory() || !directoryId) throw Error("Unverified download directory");
  const path = join(directory, "part");
  const handle = await open(path, "wx", 0o600);
  try {
    const fileId = downloadIdentity(await handle.stat({ bigint: true }));
    if (!fileId) throw Error("Unverified download file");
    return { path, directoryId, fileId };
  } finally { await handle.close(); }
}

async function ownsPart({ path, directoryId, fileId }: DownloadPart): Promise<boolean> {
  return await matches(dirname(path), directoryId, true) && await matches(path, fileId);
}

export async function openDownloadPart(part: DownloadPart, offset: number): Promise<FileHandle> {
  if (!await ownsPart(part)) throw Error("Download changed");
  const handle = await open(part.path, "r+");
  try {
    const stat = await handle.stat({ bigint: true });
    if (stat.nlink !== 1n || stat.size !== BigInt(offset) || downloadIdentity(stat) !== part.fileId) {
      throw Error("Download file changed");
    }
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export async function publishDownload(part: DownloadPart, destination: string): Promise<void> {
  if (!await ownsPart(part)) throw Error("Download changed");
  await link(part.path, destination);
}
