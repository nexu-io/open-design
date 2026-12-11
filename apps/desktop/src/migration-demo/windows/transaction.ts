import { randomUUID, createHash } from "node:crypto";
import { existsSync, fsyncSync, closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { entryIds, isShortcut, plannedEntries, recoverableEntry, sameEntry, type Entries, type Entry, type EntryId } from "./entrances.js";

export type Digests = Record<string, string>;
export interface WindowsHost {
  // Native adapter operates only on the fixed, isolated PoC entrance IDs.
  read(id: EntryId): Entry;
  write(id: EntryId, value: Entry, expected: Entry, mode: "forward" | "restore"): void;
  assertEligible(): void;
  assertIdle(): void;
  installStage(version: "old" | "next", target: string): void;
  launchAndVerify(version: "old" | "next", slot: string): void;
}
export interface Journal {
  schema: 1;
  transaction: string;
  phase: string;
  history: { phase: string; at: string }[];
  before: Entries;
  after: Entries;
  intents: EntryId[];
  oldFiles: Digests;
  nextFiles: Digests;
}
export function readJson<T>(path: string): T { return JSON.parse(readFileSync(path, "utf8")) as T; }
export function durableJson(path: string, value: unknown): void {
  const temp = path + "." + randomUUID() + ".new";
  const fd = openSync(temp, "wx");
  try {
    try { writeFileSync(fd, JSON.stringify(value, null, 2) + "\n"); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temp, path);
    syncParent(path);
  } finally { rmSync(temp, { force: true }); }
}
function syncParent(path: string) {
  // Win32 Node cannot open directories for fsync. File sync + rename is the
  // PoC boundary; actual NTFS power-loss durability needs machine validation.
  if (process.platform !== "win32") {
    const fd = openSync(dirname(path), "r");
    try { fsyncSync(fd); } finally { closeSync(fd); }
  }
}
function safeDirectory(path: string) {
  if (!lstatSync(path).isDirectory() || realpathSync(path) !== path) throw new Error("Unsafe fixture directory");
}
function move(from: string, to: string) {
  safeDirectory(from);
  if (existsSync(to)) throw new Error("Occupied fixture destination");
  renameSync(from, to);
  syncParent(from);
  syncParent(to);
}
export const digest = (bytes: Buffer) => createHash("sha512").update(bytes).digest("hex");
export function verifyFiles(root: string, files: Digests) {
  safeDirectory(root);
  const names = readdirSync(root).sort();
  if (JSON.stringify(names) !== JSON.stringify(Object.keys(files).sort())) throw new Error("Unexpected payload layout");
  for (const name of names) {
    const file = join(root, name);
    if (!lstatSync(file).isFile() || realpathSync(file) !== file || digest(readFileSync(file)) !== files[name]) throw new Error("Payload digest mismatch");
  }
}
export function fixturePaths(root: string) {
  return { root, active: join(root, "active"), stage: join(root, "stage"), backup: join(root, "old-backup"),
    retained: join(root, "next-retained"), journal: join(root, "transaction.json"), lock: join(root, "helper.lock") };
}
export type Paths = ReturnType<typeof fixturePaths>;
function phase(paths: Paths, journal: Journal, name: string) {
  journal.phase = name;
  journal.history.push({ phase: name, at: new Date().toISOString() });
  durableJson(paths.journal, journal);
}
const readEntries = (host: WindowsHost): Entries => Object.fromEntries(entryIds.map(k => [k, host.read(k)])) as Entries;
function verifyEntries(host: WindowsHost, expected: Entries) {
  for (const id of entryIds) if (!sameEntry(host.read(id), expected[id])) throw new Error("Entrance readback mismatch: " + id);
}
// Exclusive helper lock, including restore. On abrupt helper death, refuse
// to steal the lock: an operator on the disposable VM must verify it is dead
// before removing the lock directory. No PID-based automatic lock stealing.
export function withLock<T>(paths: Paths, action: () => T): T {
  mkdirSync(paths.lock);
  try {
    writeFileSync(join(paths.lock, "owner.json"), JSON.stringify({ pid: process.pid }), { flag: "wx" });
    return action();
  } finally { rmSync(paths.lock, { recursive: true, force: true }); }
}

function restoreLocked(paths: Paths, host: WindowsHost, journal: Journal, reopen: boolean) {
  host.assertIdle();
  // Eligibility is a forward-only gate. If a protected default/machine
  // handler appeared mid-commit, compensate our own HKCU entries without
  // touching that external state. Actual foreign HKCU owners still block.
  // Check all touched entrances before moving files. Never overwrite a new
  // foreign owner (e.g. another openmotion registration) during compensation.
  for (const id of journal.intents) {
    if (!recoverableEntry(host.read(id), journal.before[id], journal.after[id])) throw new Error("Entrance owner changed: " + id);
  }
  phase(paths, journal, "restoring");
  if (existsSync(paths.backup)) {
    verifyFiles(paths.backup, journal.oldFiles);
    if (existsSync(paths.active)) move(paths.active, paths.retained);
    move(paths.backup, paths.active);
  }
  verifyFiles(paths.active, journal.oldFiles);
  for (const id of [...journal.intents].reverse()) {
    phase(paths, journal, "restore-intent:" + id);
    const current = host.read(id);
    if (!recoverableEntry(current, journal.before[id], journal.after[id])) throw new Error("Entrance owner changed: " + id);
    if (!sameEntry(current, journal.before[id])) host.write(id, journal.before[id], current, "restore");
    if (!sameEntry(host.read(id), journal.before[id])) throw new Error("Restore readback mismatch: " + id);
    phase(paths, journal, "restore-done:" + id);
  }
  verifyEntries(host, journal.before);
  if (reopen) host.launchAndVerify("old", paths.active);
  phase(paths, journal, "restored");
}
export function restore(paths: Paths, host: WindowsHost, windowsSlot: string, oldFiles: Digests, nextFiles: Digests) {
  return withLock(paths, () => {
    const journal = readJson<Journal>(paths.journal);
    if (journal.schema !== 1 || JSON.stringify(journal.oldFiles) !== JSON.stringify(oldFiles) ||
        JSON.stringify(journal.nextFiles) !== JSON.stringify(nextFiles)) throw new Error("Unknown or mismatched journal");
    const before = plannedEntries(windowsSlot, "old", journal.before.startMenu !== null, journal.before.desktop !== null);
    const after = plannedEntries(windowsSlot, "next", journal.before.startMenu !== null, journal.before.desktop !== null);
    for (const id of entryIds) {
      if (!sameEntry(journal.before[id], before[id]) || !sameEntry(journal.after[id], after[id])) throw new Error("Invalid journal entrance");
      const original = journal.before[id];
      if (isShortcut(id) && original !== null && !("bytes" in original && original.bytes)) throw new Error("Missing journal shortcut backup");
    }
    if (new Set(journal.intents).size !== journal.intents.length || journal.intents.some(id => !entryIds.includes(id) || sameEntry(before[id], after[id]))) {
      throw new Error("Invalid journal write intents");
    }
    restoreLocked(paths, host, journal, true);
  });
}

export function takeover(paths: Paths, host: WindowsHost, windowsSlot: string, oldFiles: Digests, nextFiles: Digests) {
  return withLock(paths, () => {
    if (existsSync(paths.journal) || existsSync(paths.backup) || existsSync(paths.stage) || existsSync(paths.retained)) throw new Error("One transaction per fixture");
    host.assertEligible();
    host.assertIdle();
    verifyFiles(paths.active, oldFiles);
    const before = readEntries(host);
    const expectedOld = plannedEntries(windowsSlot, "old", before.startMenu !== null, before.desktop !== null);
    for (const id of entryIds) {
      if (!sameEntry(before[id], expectedOld[id])) throw new Error("Unexpected original entrance: " + id);
      const original = before[id];
      if (isShortcut(id) && original !== null && !("bytes" in original && original.bytes)) throw new Error("Missing shortcut backup");
    }
    const after = plannedEntries(windowsSlot, "next", before.startMenu !== null, before.desktop !== null);
    const journal: Journal = { schema: 1, transaction: randomUUID(), phase: "", history: [], before, after, intents: [], oldFiles, nextFiles };
    phase(paths, journal, "confirmed-upgrade-only");
    try {
      phase(paths, journal, "stage-intent");
      host.installStage("next", paths.stage);
      verifyFiles(paths.stage, nextFiles);
      phase(paths, journal, "staged");
      host.assertEligible();
      host.assertIdle();
      verifyFiles(paths.active, oldFiles);
      verifyEntries(host, before);
      phase(paths, journal, "backup-intent");
      move(paths.active, paths.backup);
      phase(paths, journal, "backup-created");
      phase(paths, journal, "replace-intent");
      move(paths.stage, paths.active);
      phase(paths, journal, "slot-replaced");
      for (const id of entryIds) {
        if (sameEntry(before[id], after[id])) continue;
        const current = host.read(id);
        if (!sameEntry(current, before[id])) throw new Error("Entrance changed: " + id);
        journal.intents.push(id);
        phase(paths, journal, "write-intent:" + id);
        host.write(id, after[id], current, "forward");
        if (!sameEntry(host.read(id), after[id])) throw new Error("Entrance readback mismatch: " + id);
        phase(paths, journal, "write-done:" + id);
      }
      verifyFiles(paths.active, nextFiles);
      verifyEntries(host, after);
      phase(paths, journal, "launch-intent");
      host.launchAndVerify("next", paths.active);
      phase(paths, journal, "committed");
    } catch (error) {
      phase(paths, journal, "failed");
      restoreLocked(paths, host, journal, true);
      throw error;
    }
  });
}
