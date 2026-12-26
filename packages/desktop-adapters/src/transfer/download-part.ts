import { constants, link, lstat, mkdtemp, open, rm, rmdir, type FileHandle } from "node:fs/promises";
import { basename, dirname, join, toNamespacedPath } from "node:path";
import { directoryId, fileId } from "../storage/staging.js";

export interface DownloadPart { readonly path: string; readonly directoryId: string; readonly fileId: string }

// Only the creator can publish or remove. The worker receives a structured
// clone, which can reopen the pinned file but cannot authorize deletion.
const issued = new WeakSet<DownloadPart>();

async function sameDirectory(part: DownloadPart): Promise<boolean> {
  const current = await lstat(dirname(part.path), { bigint: true });
  return current.isDirectory() && directoryId(current) === part.directoryId;
}

async function matches(part: DownloadPart): Promise<boolean> {
  if (!await sameDirectory(part)) return false;
  const file = await lstat(part.path, { bigint: true });
  return file.isFile() && fileId(file) === part.fileId;
}

async function ownsPart(part: DownloadPart): Promise<boolean> {
  return issued.has(part) && matches(part);
}

export async function createDownloadPart(destination: string): Promise<DownloadPart> {
  const parent = dirname(destination);
  const directory = join(parent, basename(await mkdtemp(toNamespacedPath(join(parent, ".od-download-")))));
  const owner = directoryId(await lstat(directory, { bigint: true }));
  const path = join(directory, "part");
  const handle = await open(path, "wx", 0o600);
  try {
    const part = Object.freeze({ path, directoryId: owner, fileId: fileId(await handle.stat({ bigint: true })) });
    issued.add(part);
    return part;
  } finally { await handle.close(); }
}

export async function openDownloadPart(part: DownloadPart, offset: number): Promise<FileHandle> {
  if (!await matches(part)) throw Error("Download changed");
  const handle = await open(part.path, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await handle.stat({ bigint: true });
    if (stat.nlink !== 1n || stat.size !== BigInt(offset) || fileId(stat) !== part.fileId) throw Error("Download changed");
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

// A retry can save into this directory while the previous cleanup is stalled.
// Remove only this attempt's part and let the filesystem enforce emptiness.
export async function removePart(part: DownloadPart): Promise<void> {
  if (!await ownsPart(part)) return;
  const { path } = part;
  await rm(path, { force: true });
  if (!await sameDirectory(part)) return;
  try { await rmdir(dirname(path)); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "ENOENT") throw error;
  }
}

export async function publishDownload(part: DownloadPart, destination: string): Promise<void> {
  if (!await ownsPart(part)) throw Error("Download changed");
  await link(part.path, destination);
}
