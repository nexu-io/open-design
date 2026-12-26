import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  opendirSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { z } from "zod";
import { getLegacyStableNamespaces } from "./index.js";
import {
  classifyFsError,
  LegacyAdapterError,
  readLegacyCatalog,
  UNSAFE_TEXT_CHARS_RE,
  validProjectId,
  WINDOWS_RESERVED_DEVICE_RE,
  type LegacyProject,
  type SkippedLegacyProject,
} from "../storage/legacy-catalog.js";

const MiB = 1024 * 1024;
const MAX_CATALOG_BYTES = 64 * MiB;
const MAX_FILE_BYTES = 64 * MiB;
const MAX_TOTAL_BYTES = 128 * MiB;
const MAX_PACKAGE_BYTES = 192 * MiB;
const MAX_FILES = 4096;
const MAX_SKIPPED_ENTRIES = 65_536;
const MAX_DEPTH = 32;
const MAX_SEGMENT_UTF8_BYTES = 255;
const MAX_REL_PATH_CHARS = 240;
const MAX_REL_PATH_UTF8_BYTES = 240;
const MAX_SNAPSHOT_ATTEMPTS = 3;
const SNAPSHOT_RETRY_DELAY_MS = 25;

const SUPPORTED_LEGACY_VERSION = /^0\.27\.(0|[1-9]\d*)$/;
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

const digest = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

function getErrnoCode(err: unknown): string | undefined {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

// Windows may expand an 8.3 name or correct casing anywhere in a local
// path. Compare every directory identity, including ancestors: matching just
// the leaf would also accept a junction leading to the same directory.
function sameWindowsDirectories(raw: string, real: string): boolean {
  if (!/^[a-z]:\\/i.test(raw) || !/^[a-z]:\\/i.test(real) ||
      raw.slice(0, 3).toUpperCase() !== real.slice(0, 3).toUpperCase()) return false;
  const parts = raw.slice(3).split("\\");
  const resolved = real.slice(3).split("\\");
  if (parts.length !== resolved.length) return false;
  let left = raw.slice(0, 3);
  let right = real.slice(0, 3);
  try {
    for (const [index, part] of parts.entries()) {
      if (!part || /[/:]|[. ]$/.test(part)) return false;
      left = join(left, part);
      right = join(right, resolved[index]!);
      const a = lstatSync(left, { bigint: true });
      const b = lstatSync(right, { bigint: true });
      if (!a.isDirectory() || !b.isDirectory() || a.isSymbolicLink() || b.isSymbolicLink() ||
          a.ino === 0n || a.dev !== b.dev || a.ino !== b.ino) return false;
    }
    return true;
  } catch {
    // fail-open: leave the legacy data untouched when directory identity cannot be verified.
    return false;
  }
}

function isCanonicalPathMatch(rawPath: string, realPath: string): boolean {
  if (realPath === rawPath) return true;
  if (process.platform === "win32") return sameWindowsDirectories(rawPath, realPath);
  return (
    process.platform === "darwin" &&
    (rawPath === "/var" ||
      rawPath.startsWith("/var/") ||
      rawPath === "/tmp" ||
      rawPath.startsWith("/tmp/")) &&
    realPath === "/private" + rawPath
  );
}

function sleepSync(ms: number): void {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

function stripTrailingSeparators(input: string): string {
  let out = input;
  while (out.length > 1 && (out.endsWith("/") || out.endsWith("\\"))) {
    // Preserve Windows drive root such as C:\
    if (out.length === 3 && /^[A-Za-z]:[\\/]$/.test(out)) break;
    out = out.slice(0, -1);
  }
  return out;
}

function canonicalizeProductRoot(productRoot: string): string {
  if (!isAbsolute(productRoot)) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy directory");
  }
  const clean = stripTrailingSeparators(productRoot);
  let stat;
  try {
    stat = lstatSync(clean, { bigint: true });
  } catch (err) {
    const classified = classifyFsError(err, "inspecting legacy root");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy directory");
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy directory");
  }
  let real: string;
  try {
    real = realpathSync.native(clean);
  } catch {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy directory");
  }
  if (isCanonicalPathMatch(clean, real)) return real;
  throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy directory");
}

function directory(dirPath: string, opts?: { missingAsActive?: boolean }): string {
  if (!isAbsolute(dirPath)) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy directory");
  }
  let stat;
  try {
    stat = lstatSync(dirPath, { bigint: true });
  } catch (err) {
    if (opts?.missingAsActive && getErrnoCode(err) === "ENOENT") {
      throw new LegacyAdapterError(
        "LEGACY_CLIENT_ACTIVE",
        "Changed project: directory removed during export; 请先退出旧客户端",
      );
    }
    const classified = classifyFsError(err, "inspecting legacy directory");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy directory");
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy directory");
  }
  let real: string;
  try {
    real = realpathSync.native(dirPath);
  } catch (err) {
    if (getErrnoCode(err) === "ENOENT") {
      throw new LegacyAdapterError(
        "LEGACY_CLIENT_ACTIVE",
        "Changed directory during read; 请先退出旧客户端",
      );
    }
    const classified = classifyFsError(err, "inspecting legacy directory");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy directory");
  }
  if (real !== dirPath) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy directory");
  }
  return dirPath;
}

interface ReadFileSnapshot {
  readonly bytes: Buffer;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly sha256: string;
}

function readRegularFile(
  filePath: string,
  limit: number,
  opts?: { missingAsActive?: boolean },
): ReadFileSnapshot {
  let stat;
  try {
    stat = lstatSync(filePath, { bigint: true });
  } catch (err) {
    if (opts?.missingAsActive && getErrnoCode(err) === "ENOENT") {
      throw new LegacyAdapterError(
        "LEGACY_CLIENT_ACTIVE",
        "Changed file: removed during read; 请先退出旧客户端",
      );
    }
    const classified = classifyFsError(err, "reading legacy file");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe file");
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe file");
  }
  if (stat.nlink === 0n) {
    throw new LegacyAdapterError(
      "LEGACY_CLIENT_ACTIVE",
      "Changed file: unlinked during read; 请先退出旧客户端",
    );
  }
  if (stat.nlink !== 1n) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe file");
  }
  let real: string;
  try {
    real = realpathSync.native(filePath);
  } catch (err) {
    if (getErrnoCode(err) === "ENOENT") {
      throw new LegacyAdapterError(
        "LEGACY_CLIENT_ACTIVE",
        "Changed file: removed during read; 请先退出旧客户端",
      );
    }
    const classified = classifyFsError(err, "reading legacy file");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe file");
  }
  if (real !== filePath) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe file");
  }
  if (stat.size > BigInt(limit)) {
    throw new LegacyAdapterError("SIZE_LIMIT", "Size limit");
  }
  const expectedBytes = Number(stat.size);
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
  } catch (err) {
    const code = getErrnoCode(err);
    if (code === "ENOENT") {
      throw new LegacyAdapterError(
        "LEGACY_CLIENT_ACTIVE",
        "Changed file: removed during read; 请先退出旧客户端",
      );
    }
    if (code === "ELOOP") {
      throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe file");
    }
    const classified = classifyFsError(err, "reading legacy file");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("TEMP_IO_ERROR", "Storage I/O error while reading legacy file");
  }
  try {
    const current = fstatSync(fd, { bigint: true });
    if (
      !current.isFile() ||
      current.dev !== stat.dev ||
      current.ino !== stat.ino ||
      current.size !== stat.size
    ) {
      throw new LegacyAdapterError("LEGACY_CLIENT_ACTIVE", "Changed file; 请先退出旧客户端");
    }
    const bytes = Buffer.alloc(expectedBytes);
    let offset = 0;
    while (offset < expectedBytes) {
      const count = readSync(fd, bytes, offset, expectedBytes - offset, offset);
      if (count === 0) {
        throw new LegacyAdapterError("LEGACY_CLIENT_ACTIVE", "Truncated file; 请先退出旧客户端");
      }
      offset += count;
    }
    const after = fstatSync(fd, { bigint: true });
    if (after.size !== stat.size || after.mtimeNs !== stat.mtimeNs) {
      throw new LegacyAdapterError("LEGACY_CLIENT_ACTIVE", "Changed file; 请先退出旧客户端");
    }
    return {
      bytes,
      dev: stat.dev,
      ino: stat.ino,
      size: stat.size,
      mtimeNs: stat.mtimeNs,
      sha256: digest(bytes),
    };
  } catch (err) {
    if (err instanceof LegacyAdapterError) throw err;
    if (getErrnoCode(err) === "ENOENT") {
      throw new LegacyAdapterError(
        "LEGACY_CLIENT_ACTIVE",
        "Changed file: removed during read; 请先退出旧客户端",
      );
    }
    const classified = classifyFsError(err, "reading legacy file");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("TEMP_IO_ERROR", "Storage I/O error while reading legacy file");
  } finally {
    closeSync(fd);
  }
}

function readOptionalSidecar(filePath: string): ReadFileSnapshot | null {
  let stat;
  try {
    stat = lstatSync(filePath, { bigint: true, throwIfNoEntry: false });
  } catch (err) {
    const classified = classifyFsError(err, "inspecting legacy database sidecar");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy database sidecar");
  }
  if (stat === undefined) return null;
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy database sidecar");
  }
  if (stat.nlink === 0n) {
    throw new LegacyAdapterError(
      "LEGACY_CLIENT_ACTIVE",
      "Legacy database sidecar removed during read; 请先退出旧客户端",
    );
  }
  if (stat.nlink !== 1n) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy database sidecar");
  }
  let real: string;
  try {
    real = realpathSync.native(filePath);
  } catch (err) {
    if (getErrnoCode(err) === "ENOENT") {
      throw new LegacyAdapterError(
        "LEGACY_CLIENT_ACTIVE",
        "Legacy database sidecar removed during read; 请先退出旧客户端",
      );
    }
    const classified = classifyFsError(err, "inspecting legacy database sidecar");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy database sidecar");
  }
  if (real !== filePath) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy database sidecar");
  }
  if (stat.size === 0n) {
    return {
      bytes: Buffer.alloc(0),
      dev: stat.dev,
      ino: stat.ino,
      size: 0n,
      mtimeNs: stat.mtimeNs,
      sha256: digest(Buffer.alloc(0)),
    };
  }
  return readRegularFile(filePath, MAX_CATALOG_BYTES, { missingAsActive: true });
}

interface CapturedCatalogState {
  readonly main: ReadFileSnapshot;
  readonly wal: ReadFileSnapshot | null;
  readonly journal: ReadFileSnapshot | null;
  readonly catalogSha256: string;
}

function computeCatalogDigest(
  main: ReadFileSnapshot,
  wal: ReadFileSnapshot | null,
  journal: ReadFileSnapshot | null,
): string {
  const hasWal = wal !== null && wal.size > 0n;
  const hasJournal = journal !== null && journal.size > 0n;
  if (!hasWal && !hasJournal) {
    return main.sha256;
  }
  const h = createHash("sha256");
  h.update("main\0");
  h.update(main.sha256);
  h.update("\0wal\0");
  h.update(hasWal ? wal!.sha256 : "none");
  h.update("\0journal\0");
  h.update(hasJournal ? journal!.sha256 : "none");
  return h.digest("hex");
}

function captureCatalogState(
  root: string,
  opts?: { missingMainAsActive?: boolean },
): CapturedCatalogState {
  const missingAsActive = opts?.missingMainAsActive === true;
  const dir = directory(root, { missingAsActive });
  const file = join(dir, "app.sqlite");
  const main = readRegularFile(file, MAX_CATALOG_BYTES, { missingAsActive });
  const wal = readOptionalSidecar(file + "-wal");
  const journal = readOptionalSidecar(file + "-journal");
  return {
    main,
    wal,
    journal,
    catalogSha256: computeCatalogDigest(main, wal, journal),
  };
}

function sameFileSnapshot(a: ReadFileSnapshot | null, b: ReadFileSnapshot | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mtimeNs === b.mtimeNs &&
    a.sha256 === b.sha256
  );
}

function sameCatalogState(a: CapturedCatalogState, b: CapturedCatalogState): boolean {
  return (
    sameFileSnapshot(a.main, b.main) &&
    sameFileSnapshot(a.wal, b.wal) &&
    sameFileSnapshot(a.journal, b.journal)
  );
}

interface Entry {
  readonly path: string;
  readonly sha256: string;
  readonly base64: string;
}

interface PinnedFileMeta {
  readonly absPath: string;
  readonly relPath: string;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly sha256: string;
}

function safeName(name: string): boolean {
  return (
    name.length > 0 &&
    Buffer.byteLength(name, "utf8") <= MAX_SEGMENT_UTF8_BYTES &&
    !name.startsWith(".") &&
    !UNSAFE_TEXT_CHARS_RE.test(name) &&
    !/[\\/:*?"<>|]|[ .]$/.test(name) &&
    !WINDOWS_RESERVED_DEVICE_RE.test(name)
  );
}

function validateRelativePath(relPath: string): boolean {
  if (
    relPath.length === 0 ||
    relPath.length > MAX_REL_PATH_CHARS ||
    Buffer.byteLength(relPath, "utf8") > MAX_REL_PATH_UTF8_BYTES
  ) {
    return false;
  }
  const parts = relPath.split("/");
  if (parts.length > MAX_DEPTH + 1) return false;
  return parts.every(safeName);
}

function resolveProjectFolder(dataRoot: string, projectId: string): string {
  const projectsPath = join(dataRoot, "projects");
  let projectsStat;
  try {
    projectsStat = lstatSync(projectsPath, { bigint: true, throwIfNoEntry: false });
  } catch (err) {
    const classified = classifyFsError(err, "inspecting legacy projects directory");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe legacy directory");
  }
  if (projectsStat === undefined) {
    throw new LegacyAdapterError("PROJECT_FOLDER_MISSING", "Legacy projects directory not found");
  }
  const projectsRoot = directory(projectsPath);

  let entries;
  try {
    entries = readdirSync(projectsRoot, { withFileTypes: true });
  } catch (err) {
    if (getErrnoCode(err) === "ENOENT") {
      throw new LegacyAdapterError("PROJECT_FOLDER_MISSING", "Legacy projects directory not found");
    }
    const classified = classifyFsError(err, "listing legacy projects directory");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError(
      "TEMP_IO_ERROR",
      "Storage I/O error while listing legacy projects directory",
    );
  }
  const exact = entries.find((entry) => entry.name === projectId);
  let matchedName: string;
  if (exact !== undefined) {
    matchedName = exact.name;
  } else {
    const lowerTarget = projectId.toLowerCase();
    const ciMatches = entries.filter((entry) => entry.name.toLowerCase() === lowerTarget);
    if (ciMatches.length === 0) {
      throw new LegacyAdapterError("PROJECT_FOLDER_MISSING", "Legacy project folder not found");
    }
    if (ciMatches.length > 1) {
      throw new LegacyAdapterError("PATH_CONFLICT", "Ambiguous case-variant legacy project folders");
    }
    matchedName = ciMatches[0]!.name;
  }

  return directory(join(projectsRoot, matchedName), { missingAsActive: true });
}

function openCheckedDir(folder: string, missingAsActive: boolean) {
  const checked = directory(folder, { missingAsActive });
  try {
    return opendirSync(checked);
  } catch (err) {
    if (getErrnoCode(err) === "ENOENT") {
      throw new LegacyAdapterError(
        "LEGACY_CLIENT_ACTIVE",
        "Changed project: directory removed during export; 请先退出旧客户端",
      );
    }
    const classified = classifyFsError(err, "reading legacy project directory");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError(
      "TEMP_IO_ERROR",
      "Storage I/O error while reading legacy project directory",
    );
  }
}

function readNextDirEntry(dir: ReturnType<typeof opendirSync>) {
  try {
    return dir.readSync();
  } catch (err) {
    if (getErrnoCode(err) === "ENOENT") {
      throw new LegacyAdapterError(
        "LEGACY_CLIENT_ACTIVE",
        "Changed project: directory modified during export; 请先退出旧客户端",
      );
    }
    const classified = classifyFsError(err, "reading legacy project directory");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError(
      "TEMP_IO_ERROR",
      "Storage I/O error while reading legacy project directory",
    );
  }
}

function collect(root: string): { entries: Entry[]; pinned: PinnedFileMeta[] } {
  const entries: Entry[] = [];
  const pinned: PinnedFileMeta[] = [];
  const seenPaths = new Set<string>();
  const seenFolders = new Map<string, string>();
  let remaining = MAX_TOTAL_BYTES;
  let budget = MAX_FILES;
  let skippedBudget = MAX_SKIPPED_ENTRIES;

  function walk(folder: string, prefix: string, depth: number): void {
    if (depth > MAX_DEPTH) {
      throw new LegacyAdapterError("DEPTH_LIMIT", "Depth limit");
    }
    const dir = openCheckedDir(folder, true);
    try {
      for (let item; (item = readNextDirEntry(dir)); ) {
        const name = item.name;
        if (name.startsWith(".") || (item.isDirectory() && name.toLowerCase() === "node_modules")) {
          if (--skippedBudget < 0) {
            throw new LegacyAdapterError("ENTRY_LIMIT", "Skipped entry limit");
          }
          continue;
        }
        if (--budget < 0) {
          throw new LegacyAdapterError("ENTRY_LIMIT", "Entry limit");
        }
        if (!safeName(name)) {
          throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe name");
        }
        const relPath = prefix + name;
        const absPath = join(folder, name);
        if (item.isDirectory()) {
          if (
            relPath.length >= MAX_REL_PATH_CHARS ||
            Buffer.byteLength(relPath, "utf8") >= MAX_REL_PATH_UTF8_BYTES
          ) {
            throw new LegacyAdapterError("UNSAFE_PATH", "Relative path length limit exceeded");
          }
          const normDir = relPath.normalize("NFC").toLowerCase();
          const prevDir = seenFolders.get(normDir);
          if (seenPaths.has(normDir) || (prevDir !== undefined && prevDir !== relPath)) {
            throw new LegacyAdapterError("PATH_CONFLICT", "Case or Unicode directory conflict");
          }
          seenFolders.set(normDir, relPath);
          walk(absPath, relPath + "/", depth + 1);
        } else {
          if (!validateRelativePath(relPath)) {
            throw new LegacyAdapterError("UNSAFE_PATH", "Relative path length limit exceeded");
          }
          const normFile = relPath.normalize("NFC").toLowerCase();
          if (seenPaths.has(normFile) || seenFolders.has(normFile)) {
            throw new LegacyAdapterError("PATH_CONFLICT", "Case or Unicode filename conflict");
          }
          seenPaths.add(normFile);
          const snap = readRegularFile(absPath, Math.min(remaining, MAX_FILE_BYTES), {
            missingAsActive: true,
          });
          remaining -= snap.bytes.length;
          entries.push({
            path: relPath,
            sha256: snap.sha256,
            base64: snap.bytes.toString("base64"),
          });
          pinned.push({
            absPath,
            relPath,
            dev: snap.dev,
            ino: snap.ino,
            size: snap.size,
            mtimeNs: snap.mtimeNs,
            sha256: snap.sha256,
          });
        }
      }
    } finally {
      dir.closeSync();
    }
  }

  walk(root, "", 0);
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { entries, pinned };
}

function hashFileChunked(filePath: string, expected: PinnedFileMeta): boolean {
  let stat;
  try {
    stat = lstatSync(filePath, { bigint: true });
  } catch (err) {
    if (getErrnoCode(err) === "ENOENT") return false;
    const classified = classifyFsError(err, "verifying legacy project file");
    if (classified !== null) throw classified;
    return false;
  }
  if (
    stat.isSymbolicLink() ||
    !stat.isFile() ||
    stat.nlink !== 1n ||
    stat.dev !== expected.dev ||
    stat.ino !== expected.ino ||
    stat.size !== expected.size ||
    stat.mtimeNs !== expected.mtimeNs
  ) {
    return false;
  }
  let real: string;
  try {
    real = realpathSync.native(filePath);
  } catch (err) {
    if (getErrnoCode(err) === "ENOENT") return false;
    const classified = classifyFsError(err, "verifying legacy project file");
    if (classified !== null) throw classified;
    return false;
  }
  if (real !== filePath) {
    return false;
  }
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
  } catch (err) {
    const code = getErrnoCode(err);
    if (code === "ENOENT" || code === "ELOOP") return false;
    const classified = classifyFsError(err, "verifying legacy project file");
    if (classified !== null) throw classified;
    return false;
  }
  try {
    const cur = fstatSync(fd, { bigint: true });
    if (
      !cur.isFile() ||
      cur.dev !== expected.dev ||
      cur.ino !== expected.ino ||
      cur.size !== expected.size
    ) {
      return false;
    }
    const h = createHash("sha256");
    const chunk = Buffer.allocUnsafe(64 * 1024);
    let total = 0;
    const expectedLen = Number(expected.size);
    while (total < expectedLen) {
      const toRead = Math.min(chunk.length, expectedLen - total);
      const n = readSync(fd, chunk, 0, toRead, total);
      if (n === 0) return false;
      h.update(chunk.subarray(0, n));
      total += n;
    }
    const after = fstatSync(fd, { bigint: true });
    if (after.size !== expected.size || after.mtimeNs !== expected.mtimeNs) return false;
    return h.digest("hex") === expected.sha256;
  } catch (err) {
    if (getErrnoCode(err) === "ENOENT") return false;
    const classified = classifyFsError(err, "verifying legacy project file");
    if (classified !== null) throw classified;
    return false;
  } finally {
    closeSync(fd);
  }
}

function verifyProjectTreeStable(root: string, pinned: readonly PinnedFileMeta[]): void {
  const seenRel = new Set<string>();
  const pinnedByRel = new Map(pinned.map((p) => [p.relPath, p]));

  function walkCheck(folder: string, prefix: string, depth: number): void {
    if (depth > MAX_DEPTH) {
      throw new LegacyAdapterError(
        "LEGACY_CLIENT_ACTIVE",
        "Changed project: directory depth changed during export; 请先退出旧客户端",
      );
    }
    const dir = openCheckedDir(folder, true);
    try {
      for (let item; (item = readNextDirEntry(dir)); ) {
        const name = item.name;
        if (name.startsWith(".") || (item.isDirectory() && name.toLowerCase() === "node_modules")) {
          continue;
        }
        const relPath = prefix + name;
        const absPath = join(folder, name);
        if (item.isDirectory()) {
          walkCheck(absPath, relPath + "/", depth + 1);
        } else {
          const expected = pinnedByRel.get(relPath);
          if (expected === undefined || !hashFileChunked(absPath, expected)) {
            throw new LegacyAdapterError(
              "LEGACY_CLIENT_ACTIVE",
              "Changed project: files modified during export; 请先退出旧客户端",
            );
          }
          seenRel.add(relPath);
        }
      }
    } finally {
      dir.closeSync();
    }
  }

  walkCheck(root, "", 0);
  if (seenRel.size !== pinned.length) {
    throw new LegacyAdapterError(
      "LEGACY_CLIENT_ACTIVE",
      "Changed project: files removed during export; 请先退出旧客户端",
    );
  }
}

const JSON_NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/**
 * Strict RFC 8259 recursive-descent validator ensuring NO duplicate keys exist
 * in any JSON object at any nesting level (including Unicode-escaped duplicates).
 * Value strings are scanned in-place with zero allocation; only object keys are decoded.
 */
function hasNoDuplicateJsonKeys(text: string): boolean {
  let i = 0;
  const len = text.length;

  function skipWs(): void {
    while (i < len) {
      const ch = text.charCodeAt(i);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
        i += 1;
      } else {
        break;
      }
    }
  }

  function scanStringToken(decodeKey: boolean): string | boolean {
    if (i >= len || text.charCodeAt(i) !== 0x22) return false;
    const start = i;
    i += 1;
    while (i < len) {
      const ch = text.charCodeAt(i);
      if (ch === 0x22) {
        i += 1;
        if (!decodeKey) return true;
        try {
          return JSON.parse(text.slice(start, i)) as string;
        } catch {
          return false;
        }
      }
      if (ch === 0x5c) {
        i += 2;
        if (i > len) return false;
        continue;
      }
      if (ch < 0x20) return false;
      i += 1;
    }
    return false;
  }

  function parseValue(depth: number): boolean {
    if (depth > 16) return false;
    skipWs();
    if (i >= len) return false;
    const ch = text.charCodeAt(i);
    if (ch === 0x7b) {
      // '{'
      i += 1;
      skipWs();
      if (i < len && text.charCodeAt(i) === 0x7d) {
        i += 1;
        return true;
      }
      const seenKeys = new Set<string>();
      while (true) {
        skipWs();
        const key = scanStringToken(true);
        if (typeof key !== "string" || seenKeys.has(key)) return false;
        seenKeys.add(key);
        skipWs();
        if (i >= len || text.charCodeAt(i) !== 0x3a) return false; // ':'
        i += 1;
        if (!parseValue(depth + 1)) return false;
        skipWs();
        if (i >= len) return false;
        const sepChar = text.charCodeAt(i);
        if (sepChar === 0x7d) {
          i += 1;
          return true;
        }
        if (sepChar !== 0x2c) return false; // ','
        i += 1;
      }
    }
    if (ch === 0x5b) {
      // '['
      i += 1;
      skipWs();
      if (i < len && text.charCodeAt(i) === 0x5d) {
        i += 1;
        return true;
      }
      while (true) {
        if (!parseValue(depth + 1)) return false;
        skipWs();
        if (i >= len) return false;
        const sepChar = text.charCodeAt(i);
        if (sepChar === 0x5d) {
          i += 1;
          return true;
        }
        if (sepChar !== 0x2c) return false;
        i += 1;
      }
    }
    if (ch === 0x22) {
      return scanStringToken(false) === true;
    }
    if (text.startsWith("true", i)) {
      i += 4;
      return true;
    }
    if (text.startsWith("false", i)) {
      i += 5;
      return true;
    }
    if (text.startsWith("null", i)) {
      i += 4;
      return true;
    }
    JSON_NUMBER_RE.lastIndex = i;
    const numMatch = JSON_NUMBER_RE.exec(text);
    if (numMatch === null) return false;
    i += numMatch[0].length;
    return true;
  }

  if (!parseValue(0)) return false;
  skipWs();
  return i === len;
}

const OfflineProjectSchema = z
  .object({
    id: z.string().refine(validProjectId),
    name: z
      .string()
      .min(1)
      .max(1024)
      .refine((s) => s.trim().length > 0 && !UNSAFE_TEXT_CHARS_RE.test(s)),
    external: z.literal(false),
  })
  .strict();

const OfflineFileEntrySchema = z
  .object({
    path: z.string().min(1).max(MAX_REL_PATH_CHARS),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    base64: z.string(),
  })
  .strict();

const OfflinePackageSchema = z
  .object({
    format: z.literal("od-project-v1"),
    version: z.string().regex(SUPPORTED_LEGACY_VERSION),
    project: OfflineProjectSchema,
    files: z.array(OfflineFileEntrySchema).max(MAX_FILES),
  })
  .strict();

export interface OfflinePackage {
  readonly bytes: Buffer;
  readonly sha256: string;
}

export function verifyOffline(bytes: Buffer, expectedSha256: string): boolean {
  if (
    bytes.length > MAX_PACKAGE_BYTES ||
    !/^[0-9a-f]{64}$/.test(expectedSha256) ||
    digest(bytes) !== expectedSha256
  ) {
    return false;
  }
  try {
    const text = UTF8_STRICT.decode(bytes);
    if (!hasNoDuplicateJsonKeys(text)) return false;
    const raw: unknown = JSON.parse(text);
    const parsed = OfflinePackageSchema.safeParse(raw);
    if (!parsed.success) return false;

    const { files } = parsed.data;
    const paths = new Set<string>();
    const folders = new Map<string, string>();
    let remaining = MAX_TOTAL_BYTES;

    for (const entry of files) {
      if (!validateRelativePath(entry.path)) return false;
      const normPath = entry.path.normalize("NFC").toLowerCase();
      if (paths.has(normPath) || folders.has(normPath)) return false;

      // Validate all parent folder prefixes for file/dir collision AND case/NFC variant collision
      const origParts = entry.path.split("/");
      for (let depth = 1; depth < origParts.length; depth++) {
        const origParent = origParts.slice(0, depth).join("/");
        const normParent = origParent.normalize("NFC").toLowerCase();
        if (paths.has(normParent)) return false;
        const existingOrig = folders.get(normParent);
        if (existingOrig !== undefined && existingOrig !== origParent) return false;
        folders.set(normParent, origParent);
      }

      paths.add(normPath);
      const content = Buffer.from(entry.base64, "base64");
      remaining -= content.length;
      if (
        remaining < 0 ||
        content.length > MAX_FILE_BYTES ||
        content.toString("base64") !== entry.base64 ||
        digest(content) !== entry.sha256
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Atomically persists a verified OfflinePackage to `targetPath` without
 * overwriting any existing file or following symlinks:
 * write sibling temp file (0600) -> fsync -> re-read & verifyOffline -> atomic link/rename.
 * On any error (including ENOSPC), deletes the temporary file and classifies disk-full cleanly.
 */
export function writeOfflinePackageAtomic(targetPath: string, pkg: OfflinePackage): void {
  if (!verifyOffline(pkg.bytes, pkg.sha256)) {
    throw new LegacyAdapterError("INVALID_PACKAGE", "Refusing to write invalid offline package");
  }
  if (!isAbsolute(targetPath) || targetPath.endsWith("/") || targetPath.endsWith("\\")) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Export target path must be an absolute file path");
  }
  const parentDir = dirname(targetPath);
  const cleanParent = stripTrailingSeparators(parentDir);
  let parentStat;
  try {
    parentStat = lstatSync(cleanParent, { bigint: true });
  } catch (err) {
    const classified = classifyFsError(err, "preparing offline export directory");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("UNSAFE_PATH", "Export target directory is unavailable");
  }
  if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Export target directory must not be a symlink");
  }
  let canonicalParent: string;
  try {
    canonicalParent = realpathSync.native(cleanParent);
  } catch (err) {
    const classified = classifyFsError(err, "preparing offline export directory");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("UNSAFE_PATH", "Export target directory is unavailable");
  }
  if (!isCanonicalPathMatch(cleanParent, canonicalParent)) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Export target directory must not traverse symlinks");
  }
  const fileName = basename(targetPath);
  if (!fileName || fileName === "." || fileName === "..") {
    throw new LegacyAdapterError("UNSAFE_PATH", "Invalid export target filename");
  }
  const canonicalTarget = join(canonicalParent, fileName);
  let existingTarget;
  try {
    existingTarget = lstatSync(canonicalTarget, { throwIfNoEntry: false });
  } catch (err) {
    const classified = classifyFsError(err, "checking offline export target");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("UNSAFE_PATH", "Export target path is unavailable");
  }
  if (existingTarget !== undefined) {
    throw new LegacyAdapterError("PATH_CONFLICT", "Export target file already exists");
  }

  const tmpPath = join(canonicalParent, `.od-offline-${randomBytes(8).toString("hex")}.tmp`);
  let fd: number | null = null;
  try {
    fd = openSync(
      tmpPath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
      0o600,
    );
    let offset = 0;
    while (offset < pkg.bytes.length) {
      const written = writeSync(fd, pkg.bytes, offset, pkg.bytes.length - offset);
      if (written <= 0) {
        throw new LegacyAdapterError("DISK_FULL", "Short write while writing offline export package");
      }
      offset += written;
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = null;

    const reread = readFileSync(tmpPath);
    if (!verifyOffline(reread, pkg.sha256)) {
      throw new LegacyAdapterError("INVALID_PACKAGE", "Offline export verification failed after write");
    }

    try {
      linkSync(tmpPath, canonicalTarget);
      unlinkSync(tmpPath);
    } catch (linkErr) {
      const linkCode =
        linkErr && typeof linkErr === "object" && "code" in linkErr
          ? (linkErr as { code?: unknown }).code
          : undefined;
      if (linkCode === "EEXIST") {
        throw new LegacyAdapterError("PATH_CONFLICT", "Export target file already exists");
      }
      if (linkCode === "EPERM" || linkCode === "ENOSYS" || linkCode === "EXDEV") {
        if (lstatSync(canonicalTarget, { throwIfNoEntry: false }) !== undefined) {
          throw new LegacyAdapterError("PATH_CONFLICT", "Export target file already exists");
        }
        renameSync(tmpPath, canonicalTarget);
      } else {
        throw linkErr;
      }
    }
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close errors during cleanup.
      }
      fd = null;
    }
    rmSync(tmpPath, { force: true });
    if (err instanceof LegacyAdapterError) throw err;
    const classified = classifyFsError(err, "writing offline export package");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("TEMP_IO_ERROR", "Failed to write offline export package");
  }
}

export interface LegacyView {
  readonly projects: readonly LegacyProject[];
  readonly skipped: readonly SkippedLegacyProject[];
  readonly catalogSha256: string;
  exportProject(id: string): OfflinePackage;
}

// Host-side read-only inspector for legacy 0.27.x namespaces. Never mutates
// original legacy files or reads legacy Electron profiles or handoff receipts.
export function openLegacy027(productRoot: string, namespace: string, version: string): LegacyView {
  if (typeof version !== "string" || !SUPPORTED_LEGACY_VERSION.test(version)) {
    throw new LegacyAdapterError("UNSUPPORTED_VERSION", "Unsupported legacy version");
  }
  const allowedNamespaces = getLegacyStableNamespaces();
  if (!allowedNamespaces.includes(namespace)) {
    throw new LegacyAdapterError("UNKNOWN_NAMESPACE", "Unknown namespace");
  }

  const canonicalProduct = canonicalizeProductRoot(productRoot);
  const namespacesDir = directory(join(canonicalProduct, "namespaces"));
  const namespaceDir = directory(join(namespacesDir, namespace));
  const root = directory(join(namespaceDir, "data"));

  let scratch: string;
  try {
    scratch = realpathSync.native(tmpdir());
  } catch (err) {
    const classified = classifyFsError(err, "resolving temporary directory");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("TEMP_IO_ERROR", "Unable to access temporary directory");
  }

  const rel = relative(canonicalProduct, scratch);
  if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)) {
    throw new LegacyAdapterError("UNSAFE_PATH", "Unsafe scratch");
  }

  let catalogResult: { readonly projects: readonly LegacyProject[]; readonly skipped: readonly SkippedLegacyProject[] } | null =
    null;
  let baselineState: CapturedCatalogState | null = null;

  for (let attempt = 0; attempt < MAX_SNAPSHOT_ATTEMPTS; attempt++) {
    let before: CapturedCatalogState | null = null;
    try {
      before = captureCatalogState(root);
      const snapshotBefore = before;
      const result = readLegacyCatalog(
        {
          main: snapshotBefore.main.bytes,
          wal: snapshotBefore.wal && snapshotBefore.wal.size > 0n ? snapshotBefore.wal.bytes : null,
          journal:
            snapshotBefore.journal && snapshotBefore.journal.size > 0n
              ? snapshotBefore.journal.bytes
              : null,
        },
        scratch,
        () => {
          const afterCopy = captureCatalogState(root, { missingMainAsActive: true });
          if (!sameCatalogState(snapshotBefore, afterCopy)) {
            throw new LegacyAdapterError(
              "LEGACY_CLIENT_ACTIVE",
              "Legacy database changed during copy; 请先退出旧客户端",
            );
          }
        },
      );
      const afterRead = captureCatalogState(root, { missingMainAsActive: true });
      if (!sameCatalogState(snapshotBefore, afterRead)) {
        throw new LegacyAdapterError(
          "LEGACY_CLIENT_ACTIVE",
          "Legacy database changed while reading; 请先退出旧客户端",
        );
      }
      catalogResult = result;
      baselineState = snapshotBefore;
      break;
    } catch (err) {
      let activeRace = err instanceof LegacyAdapterError && err.code === "LEGACY_CLIENT_ACTIVE";
      if (
        !activeRace &&
        before !== null &&
        err instanceof LegacyAdapterError &&
        err.code === "CORRUPT_CATALOG"
      ) {
        try {
          const afterErr = captureCatalogState(root, { missingMainAsActive: true });
          if (!sameCatalogState(before, afterErr)) {
            activeRace = true;
          }
        } catch (checkErr) {
          if (checkErr instanceof LegacyAdapterError && checkErr.code === "LEGACY_CLIENT_ACTIVE") {
            activeRace = true;
          }
        }
      }
      if (activeRace) {
        if (attempt + 1 < MAX_SNAPSHOT_ATTEMPTS) {
          sleepSync(SNAPSHOT_RETRY_DELAY_MS);
          continue;
        }
        throw new LegacyAdapterError(
          "LEGACY_CLIENT_ACTIVE",
          "Legacy client is actively writing to the database; 请先退出旧客户端",
        );
      }
      throw err;
    }
  }

  if (catalogResult === null || baselineState === null) {
    throw new LegacyAdapterError(
      "LEGACY_CLIENT_ACTIVE",
      "Legacy client is actively writing to the database; 请先退出旧客户端",
    );
  }

  const frozenBaseline = baselineState;
  const projects = Object.freeze(catalogResult.projects.map((p) => Object.freeze({ ...p })));
  const skipped = Object.freeze(catalogResult.skipped.map((s) => Object.freeze({ ...s })));
  const catalogSha256 = frozenBaseline.catalogSha256;

  function checkCatalogUnchanged(): void {
    let current: CapturedCatalogState;
    try {
      current = captureCatalogState(root, { missingMainAsActive: true });
    } catch (err) {
      if (err instanceof LegacyAdapterError && err.code === "LEGACY_CLIENT_ACTIVE") {
        throw new LegacyAdapterError(
          "LEGACY_CLIENT_ACTIVE",
          "Changed catalog: legacy database was modified; 请先退出旧客户端",
        );
      }
      throw err;
    }
    if (!sameCatalogState(frozenBaseline, current)) {
      throw new LegacyAdapterError(
        "LEGACY_CLIENT_ACTIVE",
        "Changed catalog: legacy database was modified; 请先退出旧客户端",
      );
    }
  }

  return {
    projects,
    skipped,
    catalogSha256,
    exportProject(id: string): OfflinePackage {
      const project = projects.find((p) => p.id === id);
      if (!project || project.external) {
        throw new LegacyAdapterError("UNAVAILABLE_PROJECT", "Unavailable project");
      }
      checkCatalogUnchanged();
      const folder = resolveProjectFolder(root, project.id);
      const { entries, pinned } = collect(folder);
      verifyProjectTreeStable(folder, pinned);

      const bytes = Buffer.from(
        JSON.stringify({
          format: "od-project-v1",
          version,
          project,
          files: entries,
        }),
      );
      const sha256 = digest(bytes);
      if (!verifyOffline(bytes, sha256)) {
        throw new LegacyAdapterError("INVALID_PACKAGE", "Invalid offline package");
      }
      checkCatalogUnchanged();
      return { bytes, sha256 };
    },
  };
}
