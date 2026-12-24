import { open, unlink } from "node:fs/promises";
import { crc32 } from "node:zlib";
import type { KernelState } from "@open-design/desktop-core";
import type { HardenedSqliteStore } from "../storage/sqlite-store.js";

function count(value: number): number | null {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// ZIP32 STORE, one fixed member, no host paths, timestamps or extra fields.
// The central directory repeats the local CRC and sizes (PKWARE APPNOTE 4.3).
function diagnosticZip(data: Buffer): Buffer {
  const name = Buffer.from("diagnostics.json");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x21, 12); // DOS epoch, 1980-01-01
  local.writeUInt32LE(crc32(data), 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  local.copy(central, 6, 4);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + data.length, 16);
  return Buffer.concat([local, name, data, central, name, end]);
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
    shell: typeof boot.shellVersion === "string" && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(boot.shellVersion) ? boot.shellVersion : null,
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
  const bytes = diagnosticZip(Buffer.from(JSON.stringify(report)));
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
