import { randomBytes } from "node:crypto";
import {
  constants as fsConstants,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  HANDLE_OPS,
  type DisposableScope,
  type HandleOpFlag,
  type ScopedHandleBinding,
} from "@open-design/desktop-core";

/**
 * Band 0 (os-security): Opaque 128-bit derived handle pinning (dev, ino, size, mtimeMs)
 * with segment-by-segment symlink rejection, sensitive root blocking, DisposableScope revocation,
 * and O_NOFOLLOW + fstat(fd) verification to defeat t0 -> t1 TOCTOU swaps.
 */
export interface ScopedHandleRecord {
  readonly handleId: string;
  readonly canonicalPath: string;
  readonly accountId: string;
  readonly workspaceId: string;
  readonly origin: string;
  readonly docGeneration: number;
  readonly exportable: boolean;
  readonly pinnedDev: bigint;
  readonly pinnedIno: bigint;
  readonly pinnedSize: bigint;
  readonly pinnedMtimeMs: number;
  readonly expiresAtMs: number;
}

export interface IssueHandleRequest {
  readonly filePath: string;
  readonly allowedRootDir: string;
  readonly accountId: string;
  readonly workspaceId: string;
  readonly origin: string;
  readonly docGeneration: number;
  readonly exportable: boolean;
  readonly ttlMs: number;
  readonly nowMs: number;
  readonly scope?: DisposableScope | undefined;
  readonly opsMask?: number | undefined;
}

interface HandleRuntimeState {
  revoked: boolean;
  readonly opsMask: number;
}

const handleStates = new WeakMap<ScopedHandleRecord, HandleRuntimeState>();
const MAX_PINNED_HANDLE_BYTES = 64n * 1024n * 1024n;

function isDarwinSystemRootSymlink(absPath: string): boolean {
  if (process.platform !== "darwin") return false;
  if (absPath !== "/var" && absPath !== "/tmp") return false;
  try {
    const linkTarget = readlinkSync(absPath);
    return (
      (absPath === "/var" && linkTarget === "private/var") ||
      (absPath === "/tmp" && linkTarget === "private/tmp")
    );
  } catch {
    return false;
  }
}

/**
 * Rejects symlinks (including dangling symlinks) on the target path itself AND any existing ancestor
 * directory, allowing only macOS built-in `/var -> private/var` and `/tmp -> private/tmp` ancestors.
 */
export function assertNoSymlinkPath(targetPath: string): void {
  const absTarget = resolve(targetPath);
  let current = absTarget;
  while (true) {
    try {
      const stat = lstatSync(current);
      if (stat.isSymbolicLink()) {
        if (current === absTarget || !isDarwinSystemRootSymlink(current)) {
          throw Object.assign(new Error(`Refusing symlink in path: ${current}`), { code: "ELOOP" });
        }
      }
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        throw err;
      }
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

function getSensitiveRoots(): readonly string[] {
  const home = homedir();
  const userSensitive = [
    join(home, ".ssh"),
    join(home, ".gnupg"),
    join(home, ".aws"),
    join(home, ".kube"),
  ];
  if (process.platform === "win32") {
    const systemRoot = process.env["SystemRoot"] ?? "C:\\Windows";
    return [systemRoot, "C:\\ProgramData\\Microsoft", ...userSensitive].map((p) =>
      resolve(p).toLowerCase(),
    );
  }
  return [
    "/etc",
    "/private/etc",
    "/System",
    "/proc",
    "/sys",
    "/dev",
    "/boot",
    "/root",
    "/private/var/db",
    ...userSensitive,
  ].map((p) => resolve(p));
}

function isWithinDirectory(candidatePath: string, rootDir: string): boolean {
  const lhs = process.platform === "win32" ? candidatePath.toLowerCase() : candidatePath;
  const rhs = process.platform === "win32" ? rootDir.toLowerCase() : rootDir;
  const rel = relative(rhs, lhs);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function assertNotSensitiveRoot(canonicalPath: string): void {
  for (const sensitive of getSensitiveRoots()) {
    if (isWithinDirectory(canonicalPath, sensitive)) {
      throw new Error(`Refusing access to sensitive root directory: ${canonicalPath}`);
    }
  }
}

function isStrictlyInside(rootDir: string, targetPath: string): string | null {
  const rel = relative(rootDir, targetPath);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return null;
  }
  return rel;
}

export function resolveSafeFilePath(filePath: string, allowedRootDir: string): string {
  if (!isAbsolute(filePath) || !isAbsolute(allowedRootDir)) {
    throw new Error("Paths must be absolute");
  }

  const resolvedRoot = resolve(allowedRootDir);
  assertNoSymlinkPath(resolvedRoot);
  const rootStat = lstatSync(resolvedRoot);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error("Approved root must be a regular non-symlink directory");
  }

  const canonicalRoot = realpathSync(resolvedRoot);
  assertNotSensitiveRoot(canonicalRoot);

  const resolvedTarget = resolve(filePath);
  const relFromResolved = isStrictlyInside(resolvedRoot, resolvedTarget);
  const relFromCanonical = relFromResolved === null ? isStrictlyInside(canonicalRoot, resolvedTarget) : null;
  const rel = relFromResolved ?? relFromCanonical;
  if (rel === null) {
    throw new Error("Path escapes approved root directory");
  }

  // Segment-by-segment lstatSync walk from canonicalRoot rejecting any intermediate or leaf symlink.
  const segments = rel.split(sep).filter((part) => part.length > 0);
  if (segments.length === 0) {
    throw new Error("Target must be a regular non-symlink file");
  }

  let current = canonicalRoot;
  for (let i = 0; i < segments.length; i += 1) {
    current = join(current, segments[i]!);
    const st = lstatSync(current);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing symlink component in path: ${current}`);
    }
    const isLeaf = i === segments.length - 1;
    if (isLeaf) {
      if (!st.isFile()) {
        throw new Error("Target must be a regular non-symlink file");
      }
    } else if (!st.isDirectory()) {
      throw new Error("Intermediate path component is not a directory");
    }
  }

  const canonicalTarget = realpathSync(current);
  if (isStrictlyInside(canonicalRoot, canonicalTarget) === null) {
    throw new Error("Path escapes approved root directory");
  }
  assertNotSensitiveRoot(canonicalTarget);
  return canonicalTarget;
}

export function issueScopedFileHandle(req: IssueHandleRequest): ScopedHandleRecord {
  if (!Number.isFinite(req.nowMs) || !Number.isFinite(req.ttlMs) || req.ttlMs <= 0) {
    throw new Error("Handle nowMs and ttlMs must be finite positive numbers");
  }
  if (req.scope !== undefined && req.scope.isDisposed) {
    throw new Error("Cannot issue handle into a disposed scope");
  }
  const opsMask = req.opsMask ?? HANDLE_OPS.READ;
  if (!Number.isSafeInteger(opsMask) || opsMask <= 0) {
    throw new Error("Handle opsMask must be a positive bitmask");
  }

  const canonicalPath = resolveSafeFilePath(req.filePath, req.allowedRootDir);
  const stat = lstatSync(canonicalPath, { bigint: true });
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error("Cannot issue handle for symlink or non-file");
  }

  const record: ScopedHandleRecord = Object.freeze({
    handleId: `hdl_${randomBytes(16).toString("hex")}`,
    canonicalPath,
    accountId: req.accountId,
    workspaceId: req.workspaceId,
    origin: req.origin,
    docGeneration: req.docGeneration,
    exportable: req.exportable,
    pinnedDev: stat.dev,
    pinnedIno: stat.ino,
    pinnedSize: stat.size,
    pinnedMtimeMs: Number(stat.mtimeMs),
    expiresAtMs: req.nowMs + req.ttlMs,
  });

  const runtimeState: HandleRuntimeState = { revoked: false, opsMask };
  handleStates.set(record, runtimeState);
  if (req.scope !== undefined) {
    req.scope.addCleanup(() => {
      runtimeState.revoked = true;
    });
  }

  return record;
}

/**
 * Opens a previously issued handle using O_NOFOLLOW and verifies scope liveness, caller binding,
 * expiry, and fstat(fd) (dev, ino, size, mtimeMs) matching the pinned snapshot captured at issuance.
 */
export function readPinnedHandleBytes(
  handle: ScopedHandleRecord,
  nowMs: number,
  callerBinding?: ScopedHandleBinding,
  requiredOp: HandleOpFlag = HANDLE_OPS.READ,
): Buffer {
  if (!Number.isFinite(nowMs) || nowMs >= handle.expiresAtMs) {
    throw new Error("Handle expired");
  }
  if (!Number.isSafeInteger(requiredOp) || requiredOp <= 0) {
    throw new Error("Invalid handle operation mask");
  }

  const runtimeState = handleStates.get(handle);
  if (runtimeState === undefined) {
    throw new Error("Handle unknown or unissued");
  }
  if (runtimeState.revoked) {
    throw new Error("Handle revoked");
  }
  if ((runtimeState.opsMask & requiredOp) !== requiredOp) {
    throw new Error("Handle operation forbidden");
  }

  if (callerBinding !== undefined) {
    if (
      handle.accountId !== callerBinding.accountId ||
      handle.workspaceId !== callerBinding.workspaceId ||
      handle.origin !== callerBinding.origin ||
      handle.docGeneration !== callerBinding.docGeneration
    ) {
      throw new Error("Handle caller binding mismatch");
    }
  }

  assertNoSymlinkPath(handle.canonicalPath);
  assertNotSensitiveRoot(handle.canonicalPath);

  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  const fd = openSync(handle.canonicalPath, flags);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile()) {
      throw new Error("Handle target is no longer a regular file");
    }
    if (stat.dev !== handle.pinnedDev || stat.ino !== handle.pinnedIno) {
      throw new Error("Handle TOCTOU violation: (dev, ino) mismatch");
    }
    if (stat.size !== handle.pinnedSize || Number(stat.mtimeMs) !== handle.pinnedMtimeMs) {
      throw new Error("Handle snapshot violation: (size, mtimeMs) changed");
    }
    if (stat.size > MAX_PINNED_HANDLE_BYTES) {
      throw new Error("Handle file exceeds maximum pinned read size");
    }
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
