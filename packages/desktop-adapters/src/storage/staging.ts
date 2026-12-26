import { closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readSync, rmdirSync, unlinkSync, writeFileSync, type BigIntStats } from "node:fs";
import { basename, dirname, join, toNamespacedPath } from "node:path";
import { assertNoSymlinkPath } from "../os-security/handle-guard.js";

// Keep the full Windows file index. A filesystem without stable IDs cannot
// prove ownership. Birth time also distinguishes recycled inode numbers.
function identity(stat: BigIntStats): string {
  if (!stat.ino) throw Error("Missing file identity");
  return [stat.dev, stat.ino, stat.birthtimeNs].join("/");
}

export function directoryId(stat: BigIntStats): string {
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error("Invalid staging directory");
  return identity(stat);
}

export function fileId(stat: BigIntStats): string {
  if (!stat.isFile()) throw Error("Invalid staging file");
  return identity(stat);
}

const marker = ".od-owner";
const stat = (path: string) => lstatSync(path, { bigint: true });
const currentDirectoryId = (dir: string) => directoryId(stat(dir));

// Node's mkdtemp passes a raw prefix to CreateDirectoryW. Keep the extended
// form local to that call so comparisons and receipts use the caller's path.
export function createSiblingDirectory(prefix: string): string {
  return join(dirname(prefix), basename(mkdtempSync(toNamespacedPath(prefix))));
}

// Only for private local staging under the app's instance / DB open lock.
// A receipt is compared as bytes. Never take a deletion path from disk.
export function createPrivateStage(prefix: string): {
  readonly dir: string;
  add(name: string, id: string): void;
  seal(): void;
  dispose(): void;
} {
  assertNoSymlinkPath(dirname(prefix));
  const dir = createSiblingDirectory(prefix);
  const id = currentDirectoryId(dir);
  const files = new Map<string, string>();
  return {
    dir,
    add(name, pinned) {
      if (name !== basename(name) || name === marker || files.has(marker) || files.has(name)) throw Error("Invalid staging entry");
      files.set(name, pinned);
    },
    seal() {
      if (currentDirectoryId(dir) !== id) throw Error("Staging directory changed");
      const fd = openSync(join(dir, marker), "wx", 0o600);
      try {
        const stamp = fileId(fstatSync(fd, { bigint: true }));
        const contents = receipt(dir, id, files, stamp, process.pid);
        files.set(marker, stamp);
        writeFileSync(fd, contents);
      } finally { closeSync(fd); }
    },
    dispose() { remove(dir, id, files); },
  };
}

function receipt(dir: string, id: string, files: Map<string, string>, stamp: string, pid: number): string {
  return pid + "\n" + JSON.stringify([basename(dir), id, [...files].sort(), stamp]);
}

function remove(dir: string, id: string, files: Map<string, string>): void {
  assertNoSymlinkPath(dir);
  for (const [name, pinned] of files) {
    if (currentDirectoryId(dir) !== id) return;
    const path = join(dir, name);
    const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!current) continue;
    if (fileId(current) !== pinned) return;
    unlinkSync(path);
  }
  if (currentDirectoryId(dir) === id) rmdirSync(dir);
}

export function reclaimStage(dir: string, names: readonly string[]): void {
  assertNoSymlinkPath(dir);
  const id = currentDirectoryId(dir);
  const path = join(dir, marker);
  const entry = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!entry?.isFile() || entry.size > 4096n || entry.nlink !== 1n) return;
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let text: string;
  try {
    if (fileId(fstatSync(fd, { bigint: true })) !== fileId(entry)) return;
    const buffer = Buffer.alloc(4097);
    const length = readSync(fd, buffer);
    if (length !== Number(entry.size)) return;
    text = buffer.toString("utf8", 0, length);
  } finally { closeSync(fd); }
  const pid = Number(text.split("\n", 1)[0]);
  if (!Number.isSafeInteger(pid) || pid < 1) return;
  try { process.kill(pid, 0); return; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") return; }
  const files = new Map<string, string>();
  for (const name of names) {
    const current = lstatSync(join(dir, name), { bigint: true, throwIfNoEntry: false });
    if (current) files.set(name, fileId(current));
  }
  if (text !== receipt(dir, id, files, fileId(entry), pid)) return;
  files.set(marker, fileId(entry));
  remove(dir, id, files);
}
