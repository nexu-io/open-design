import { randomBytes } from "node:crypto";
import { link, lstat, open, readlink, realpath, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, parse, resolve, sep } from "node:path";
import { crc32 } from "node:zlib";
import { downloadName, type KernelState } from "@open-design/desktop-core";
import { count, shellVersion, summaryJson } from "./summary.js";
import type { HardenedSqliteStore } from "../storage/sqlite-store.js";

export interface ExportDiagnosticBundleOptions {
  readonly signal?: AbortSignal | undefined;
}

interface DirectoryIdentity {
  readonly normalized: string;
  readonly real: string;
  readonly dev: bigint;
  readonly ino: bigint;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    signal.throwIfAborted();
  }
}

async function isAllowedSystemSymlink(segmentPath: string): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  if (segmentPath !== "/var" && segmentPath !== "/tmp") return false;
  const target = await readlink(segmentPath);
  const expected = segmentPath === "/var" ? "private/var" : "private/tmp";
  return target === expected || target === `/${expected}`;
}

async function assertSafeParentDirectory(rawDir: string): Promise<DirectoryIdentity> {
  if (!isAbsolute(rawDir) || rawDir.includes("\0") || rawDir.split(/[\\/]/).includes("..")) {
    throw new Error("Invalid diagnostic bundle parent directory");
  }
  const normalized = resolve(rawDir);
  const { root } = parse(normalized);
  const remainder = normalized.slice(root.length);
  const parts = remainder.length > 0 ? remainder.split(sep).filter(Boolean) : [];
  let current = root;
  for (const part of parts) {
    current = current === root ? `${root}${part}` : join(current, part);
    const st = await lstat(current);
    if (st.isSymbolicLink()) {
      if (!(await isAllowedSystemSymlink(current))) {
        throw new Error("Symlink rejected in diagnostic bundle parent path");
      }
    } else if (!st.isDirectory()) {
      throw new Error("Invalid diagnostic bundle parent directory");
    }
  }
  const finalStat = await lstat(normalized, { bigint: true });
  if (finalStat.isSymbolicLink() || !finalStat.isDirectory()) {
    throw new Error("Invalid diagnostic bundle parent directory");
  }
  return {
    normalized,
    real: await realpath(normalized),
    dev: finalStat.dev,
    ino: finalStat.ino,
  };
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
  options?: ExportDiagnosticBundleOptions,
): Promise<void> {
  const signal = options?.signal;
  throwIfAborted(signal);

  if (
    typeof filePath !== "string" ||
    filePath.length === 0 ||
    filePath.includes("\0") ||
    !isAbsolute(filePath) ||
    filePath.endsWith("/") ||
    filePath.endsWith("\\") ||
    filePath.split(/[\\/]/).includes("..")
  ) {
    throw new Error("Diagnostic bundle path must be an absolute file path");
  }

  // A native picker can return a typed name. Never silently rewrite a chosen path.
  const { base } = parse(filePath);
  if (downloadName(base) !== base) throw Object.assign(Error("Invalid file name"), { code: "INVALID_FILENAME" });
  const targetPath = resolve(filePath);
  const parentDir = dirname(targetPath);
  const parentIdentity = await assertSafeParentDirectory(parentDir);

  let targetExists = false;
  try {
    await lstat(targetPath);
    targetExists = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  if (targetExists) {
    throw Object.assign(new Error(`EEXIST: file already exists, open '${targetPath}'`), {
      code: "EEXIST",
    });
  }

  throwIfAborted(signal);

  // Build a closed summary. Never serialize a state subtree, DB row, log or error string.
  const { boot, outbox, quit } = state;
  const report = {
    schemaVersion: 1,
    platform: process.platform,
    arch: process.arch,
    node: process.versions.node,
    electron: process.versions.electron ?? null,
    shell: shellVersion(boot.shellVersion),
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
  const sanitizedJson = summaryJson(report);
  const bytes = diagnosticZip(Buffer.from(sanitizedJson, "utf8"));

  throwIfAborted(signal);

  const tmpPath = join(parentIdentity.normalized, `.diagnostics-${randomBytes(12).toString("hex")}.tmp`);
  const file = await open(tmpPath, "wx", 0o600);
  try {
    try {
      throwIfAborted(signal);
      await file.writeFile(bytes, signal !== undefined ? { signal } : undefined);
      throwIfAborted(signal);
      await file.sync();
    } finally {
      await file.close();
    }
    throwIfAborted(signal);
    const currentParent = await assertSafeParentDirectory(parentDir);
    if (
      currentParent.dev !== parentIdentity.dev ||
      currentParent.ino !== parentIdentity.ino ||
      currentParent.real !== parentIdentity.real
    ) {
      throw new Error("Diagnostic bundle parent directory changed during export");
    }
    throwIfAborted(signal);
    await link(tmpPath, targetPath);
  } finally {
    try {
      const currentParent = await assertSafeParentDirectory(parentDir);
      if (
        currentParent.dev === parentIdentity.dev &&
        currentParent.ino === parentIdentity.ino &&
        currentParent.real === parentIdentity.real
      ) {
        await unlink(tmpPath).catch(() => {});
      }
    } catch {
      // Never unlink across a swapped parent directory.
    }
  }
}
