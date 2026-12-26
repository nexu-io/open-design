import { lstatSync, unlinkSync } from "node:fs";
import { constants, open } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { z } from "zod";
import { SafeJsonFile } from "../storage/safe-json-file.js";
import { isUpdateVersion } from "./feed.js";

const version = z.string().max(48).refine(isUpdateVersion);
const macRecovery = z.strictObject({
  pending: z.literal(true).optional(),
  previous: version, next: version,
  folder: z.string().regex(/^\.od-rollback-[A-Za-z0-9]{6}$/),
  previousInode: z.string().regex(/^\d{1,20}$/), nextInode: z.string().regex(/^\d{1,20}$/),
});
interface Recovery {
  previous: string;
  next: string;
  folder: string;
  previousInode: string;
  nextInode: string;
}
const recovery = z.union([macRecovery, z.strictObject({ previous: version, next: version, pending: z.literal(true) })]);

function record(root: string, cleanup = false) {
  const filePath = join(root, "update-recovery.json");
  const file = new SafeJsonFile({
    filePath, schema: recovery, currentReaderVersion: 1, currentWriterVersion: 1, lockTimeoutMs: cleanup ? 50 : 500, maxRenameAttempts: cleanup ? 1 : 25,
  });
  return { filePath, file };
}

// SafeJsonFile syncs the bytes before rename. Persist the directory entry
// before allowing the exchange helper to run.
export async function saveRecovery(root: string, data: Recovery): Promise<void> {
  const { file } = record(root);
  const directory = await open(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    file.write({ ...data, pending: true });
    await directory.sync();
  } finally { await directory.close(); }
}

function identity(root: string): string | undefined {
  const { filePath } = record(root);
  const entry = lstatSync(filePath, { throwIfNoEntry: false, bigint: true });
  if (!entry?.isFile() || entry.size > 4096 || (process.getuid && entry.uid !== BigInt(process.getuid()))) return;
  // Every install replaces the file atomically, even for a retry of the same version.
  return [entry.dev, entry.ino, entry.birthtimeNs, entry.mtimeNs].join("-");
}

function readRecord(root: string) {
  const id = identity(root);
  if (!id) return;
  const saved = record(root).file.read();
  if (saved?.writerVersion !== 1) return;
  return { id, data: saved.data };
}

export function loadRecovery(root: string): Recovery | undefined {
  const data = readRecord(root)?.data;
  if (data && "folder" in data) return data;
}

interface UpdateAttempt {
  previous: string;
  next: string;
  acknowledge(): Promise<void>;
}

// Store only an acknowledgement, never a second source of update or backup
// data. The existing profile directory can remain writable when the parent
// rejects deletes or a sharing violation prevents replacement of the record.
function receipt(root: string) {
  return new SafeJsonFile({
    filePath: join(root, "profile", "update-notice.json"), schema: z.string().max(128),
    currentReaderVersion: 1, currentWriterVersion: 1, lockTimeoutMs: 50, maxRenameAttempts: 1,
  });
}

function clearAttempt(root: string, id: string): void {
  const current = readRecord(root);
  if (current?.id !== id || !current.data.pending) return;
  const { file, filePath } = record(root, true);
  const { pending, ...backup } = current.data;
  if ("folder" in backup) file.write(backup);
  else unlinkSync(filePath);
}

function busy(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "EBUSY" || (process.platform === "win32" && (code === "EPERM" || code === "EACCES"));
}

async function acknowledge(root: string, id: string): Promise<void> {
  for (const wait of [0, 25, 75]) {
    if (wait) await delay(wait);
    try {
      // A dialog or retry timer may outlive the original attempt.
      clearAttempt(root, id);
      return;
    } catch (error) {
      if (!busy(error)) break;
    }
  }
  for (const wait of [0, 25]) {
    if (wait) await delay(wait);
    try {
      if (identity(root) === id) receipt(root).write(id);
      return;
    } catch (error) {
      if (!busy(error)) break;
    }
  }
  console.warn("Unable to persist update notice acknowledgement");
}

export function readUpdateAttempt(root: string): UpdateAttempt | undefined {
  try {
    const saved = readRecord(root);
    if (!saved?.data.pending) return;
    const { id, data } = saved;
    try {
      if (receipt(root).read()?.data === id) {
        // Restore the legacy backup shape once the lock is released.
        try { clearAttempt(root, id); } catch { /* Keep the receipt. */ }
        return;
      }
    } catch { /* A damaged receipt cannot hide a pending failure. */ }
    return { previous: data.previous, next: data.next, acknowledge: () => acknowledge(root, id) };
  } catch { return; } // Missing, unreadable or newer records must never block startup.
}

export class UpdateInstallFailure extends Error {
  readonly acknowledge: () => Promise<void>;
  constructor(cause: unknown, acknowledge: () => Promise<void>) {
    super("Update installation failed", { cause });
    this.acknowledge = acknowledge;
  }
}

function currentIdentity(root: string): string | undefined {
  try { return identity(root); } catch { return; }
}

export async function handOffUpdate(
  root: string, previous: string, next: string, platform: "darwin" | "win32", install: () => Promise<void>,
): Promise<void> {
  const before = currentIdentity(root);
  // Mac writes the same marker together with its verified bundle identities.
  if (platform === "win32") record(root).file.write({ previous, next, pending: true });
  try { await install(); }
  catch (error) {
    // Bind the acknowledgement to this handoff even when a sharing
    // violation prevents opening its contents during shutdown.
    const id = currentIdentity(root);
    if (id && id !== before) throw new UpdateInstallFailure(error, () => acknowledge(root, id));
    throw error;
  }
}
