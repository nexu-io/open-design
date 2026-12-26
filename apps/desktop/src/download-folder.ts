import { boundedProbe } from "./storage-check.js";
import { access, constants, lstat, readlink } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";

// Match the local-folder policy without running a mount lookup on the UI thread.
async function check(path: string): Promise<boolean> {
  if (!isAbsolute(path) || /^[/\\]{2}/.test(path) ||
      (process.platform === "win32" && !/^[a-z]:[/\\]/i.test(path))) return false;
  const target = resolve(path);
  for (let part = target; ; part = dirname(part)) {
    const stat = await lstat(part);
    if (part === target && !stat.isDirectory()) return false;
    if (stat.isSymbolicLink() && !(process.platform === "darwin" &&
        (part === "/var" || part === "/tmp") && await readlink(part) === "private" + part)) return false;
    if (dirname(part) === part) break;
  }
  await access(path, constants.W_OK | constants.X_OK);
  return true;
}

const inspect = boundedProbe(check);
type FolderResult = "verified" | "unavailable" | "unchecked";
const pending = new Map<string, Promise<FolderResult>>();
let verified: string | undefined;
let latest: string | undefined;
let fallback: { path: string; status: "unchecked" | "unavailable" } | undefined;

// Commit the successful selection after saving it. A focus event may have
// started a refresh of the previous preference while the picker was open.
export function selectedFolder(path: string | null): void {
  verified = latest = path ?? undefined;
  fallback = undefined;
}

export function probeFolder(path: string): Promise<FolderResult> {
  const active = pending.get(path);
  if (active) return active;
  const work = inspect(path);
  if (!work) {
    if (verified === path) verified = undefined;
    fallback = { path, status: "unchecked" };
    return Promise.resolve("unchecked");
  }
  latest = path;
  const result = work.catch((error: NodeJS.ErrnoException) => {
    // A transient or unknown failure does not prove the folder is unusable.
    return ["ENOENT", "ENOTDIR", "EACCES", "EPERM", "EROFS"].includes(error.code ?? "") ? false : undefined;
  }).then<FolderResult>(ok => {
    pending.delete(path);
    const status = ok === undefined ? "unchecked" : ok ? "verified" : "unavailable";
    if (latest === path) {
      if (ok) verified = path;
      fallback = status === "verified" ? undefined : { path, status };
    }
    if (!ok && verified === path) verified = undefined;
    return status;
  });
  pending.set(path, result);
  return result;
}

// Chromium reads Save As options synchronously during will-download.
export function folderStatus(path: string): FolderResult | "checking" {
  if (verified === path) return "verified";
  if (fallback?.path === path) return fallback.status;
  return pending.has(path) ? "checking" : "unchecked";
}
