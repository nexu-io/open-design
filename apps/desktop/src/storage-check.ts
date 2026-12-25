import { access, constants, statfs } from "node:fs/promises";
import { storageFailure, type StorageFailure } from "./storage-errors.js";

// Chromium reports "interrupted" and SQLite CANTOPEN can mask a filesystem
// error. Report only a condition we can verify without creating a probe file.
export async function checkDestination(directory: string, bytes: number): Promise<StorageFailure | undefined> {
  async function check(): Promise<StorageFailure | undefined> {
    try {
      await access(directory, constants.W_OK);
      const stats = await statfs(directory);
      if (stats.bavail * stats.bsize < Math.max(1, bytes)) return "full";
    } catch (error) { return storageFailure(error); }
  }
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 750); });
  try { return await Promise.race([check(), timeout]); }
  finally { clearTimeout(timer); }
}
