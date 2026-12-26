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
const pending = new Map<string, Promise<boolean>>();
let verified: string | undefined;
let latest: string | undefined;
export function probeFolder(path: string): Promise<boolean> {
  const active = pending.get(path);
  if (active) return active;
  const work = inspect(path);
  if (!work) {
    if (verified === path) verified = undefined;
    return Promise.resolve(false);
  }
  latest = path;
  const result = work.catch(() => false).then(ok => {
    pending.delete(path);
    if (ok && latest === path) verified = path;
    if (!ok && verified === path) verified = undefined;
    return ok ?? false;
  });
  pending.set(path, result);
  return result;
}

// Chromium reads Save As options synchronously during will-download.
export function folderStatus(path: string): "verified" | "checking" | "unavailable" {
  if (verified === path) return "verified";
  return pending.has(path) ? "checking" : "unavailable";
}
