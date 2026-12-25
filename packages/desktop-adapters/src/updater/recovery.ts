import { lstatSync, unlinkSync } from "node:fs";
import { constants, open } from "node:fs/promises";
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

function record(root: string) {
  const filePath = join(root, "update-recovery.json");
  const file = new SafeJsonFile({
    filePath, schema: recovery, currentReaderVersion: 1, currentWriterVersion: 1, lockTimeoutMs: 500,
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

function readRecord(root: string) {
  const { file, filePath } = record(root);
  const entry = lstatSync(filePath, { throwIfNoEntry: false });
  if (!entry?.isFile() || entry.size > 4096 || (process.getuid && entry.uid !== process.getuid())) return;
  const saved = file.read();
  if (saved?.writerVersion === 1) return saved.data;
}

export function loadRecovery(root: string): Recovery | undefined {
  const data = readRecord(root);
  if (data && "folder" in data) return data;
}

// The single-instance shell consumes the attempt before any new check.
// Keep the original Mac backup evidence available for later safe-mode launches.
export function takeUpdateAttempt(root: string): { previous: string; next: string } | undefined {
  try {
    const data = readRecord(root);
    if (!data?.pending) return;
    const { file, filePath } = record(root);
    const { pending, ...attempt } = data;
    if ("folder" in attempt) file.write(attempt);
    else unlinkSync(filePath);
    return { previous: attempt.previous, next: attempt.next };
  } catch { return; } // Unreadable or newer records must never block startup.
}

export async function handOffUpdate(
  root: string, previous: string, next: string, platform: "darwin" | "win32", install: () => Promise<void>,
): Promise<void> {
  // Mac writes the same marker together with its verified bundle identities.
  if (platform === "win32") record(root).file.write({ previous, next, pending: true });
  try { await install(); }
  catch (error) {
    // quit already reports synchronous install failures before exiting.
    takeUpdateAttempt(root);
    throw error;
  }
}
