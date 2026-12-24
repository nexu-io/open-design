import { constants, lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { SafeJsonFile } from "../storage/safe-json-file.js";
import { isUpdateVersion } from "./feed.js";

const version = z.string().max(48).refine(isUpdateVersion);
const recovery = z.strictObject({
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
    file.write(data);
    await directory.sync();
  } finally { await directory.close(); }
}

export async function loadRecovery(root: string): Promise<Recovery | undefined> {
  const { file, filePath } = record(root);
  const entry = await lstat(filePath);
  if (!entry.isFile() || entry.size > 4096 || entry.uid !== process.getuid?.()) return;
  const saved = file.read();
  if (saved?.writerVersion === 1) return saved.data;
}
