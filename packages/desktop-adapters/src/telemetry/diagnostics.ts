import { open, unlink } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import type { KernelState } from "@open-design/desktop-core";
import type { HardenedSqliteStore } from "../storage/sqlite-store.js";

function count(value: number): number | null {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Native save action only. The shell supplies a new file path, never a renderer argument. */
export async function exportDiagnosticBundle(
  filePath: string,
  state: Readonly<KernelState>,
  store: HardenedSqliteStore,
): Promise<void> {
  // Build a closed summary. Never serialize a state subtree, DB row, log or error string.
  const { boot, outbox, quit } = state;
  const report = {
    schemaVersion: 1,
    platform: process.platform,
    arch: process.arch,
    node: process.versions.node,
    electron: process.versions.electron ?? null,
    shell: /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(boot.shellVersion) ? boot.shellVersion : null,
    safeMode: boot.safeModeActive === true,
    guiReady: boot.guiReady === true,
    bootCrashes: count(boot.consecutiveBootCrashes),
    pendingUpdateInstall: quit.pendingUpdateInstall === true,
    outboxEntries: Object.keys(outbox.entries).length,
    queuedTelemetry: count(store.countTelemetryEvents()),
    wal: store.openReport.journalMode === "wal",
    quarantined: store.openReport.quarantinedFromPath !== null,
    writerVersion: count(store.openReport.writerVersion),
  };
  const bytes = gzipSync(JSON.stringify(report));
  const file = await open(filePath, "wx", 0o600);
  try {
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
  } catch (error) {
    await unlink(filePath).catch(() => {});
    throw error;
  }
}
