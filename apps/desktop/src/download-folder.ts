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

// A timeout cannot cancel libuv filesystem calls. Share the outstanding
// operation so repeated exports to a disconnected mount don't fill the pool.
const pending = new Map<string, Promise<boolean>>();
let verified: string | undefined;
export function probeFolder(path: string): Promise<boolean> {
  const active = pending.get(path);
  if (active) return active;
  let timer: NodeJS.Timeout;
  const timeout = new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), 750); });
  const work = check(path).catch(() => {
    // fail-open: suggest the system folder if this directory cannot be checked.
    return false;
  }).finally(() => pending.delete(path));
  const result = Promise.race([work, timeout]).then(ok => {
    clearTimeout(timer);
    if (ok) verified = path;
    else if (verified === path) verified = undefined;
    return ok;
  });
  pending.set(path, result);
  return result;
}

// Chromium reads Save As options synchronously during will-download.
export function verifiedFolder(path: string): boolean {
  return verified === path;
}
