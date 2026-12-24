import { randomBytes } from "node:crypto";
import { constants as fsConstants, closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

/**
 * Band 0 (os-security): Opaque 128-bit derived handle pinning (dev, ino, size, mtimeMs)
 * with O_NOFOLLOW + fstat(fd) verification to defeat t0 -> t1 symlink/junction TOCTOU swaps.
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
}

export function resolveSafeFilePath(filePath: string, allowedRootDir: string): string {
  if (!isAbsolute(filePath) || !isAbsolute(allowedRootDir)) {
    throw new Error("Paths must be absolute");
  }
  const canonicalRoot = realpathSync(allowedRootDir);
  const resolvedTarget = resolve(filePath);
  const stat = lstatSync(resolvedTarget);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error("Target must be a regular non-symlink file");
  }
  const canonicalTarget = realpathSync(resolvedTarget);
  const rel = relative(canonicalRoot, canonicalTarget);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error("Path escapes approved root directory");
  }
  return canonicalTarget;
}

export function issueScopedFileHandle(req: IssueHandleRequest): ScopedHandleRecord {
  const canonicalPath = resolveSafeFilePath(req.filePath, req.allowedRootDir);
  const stat = lstatSync(canonicalPath, { bigint: true });
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error("Cannot issue handle for symlink or non-file");
  }
  return Object.freeze({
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
}

/**
 * Opens a previously issued handle using O_NOFOLLOW and verifies fstat(fd) (dev, ino)
 * matches the pinned identity captured at handle issuance.
 */
export function readPinnedHandleBytes(handle: ScopedHandleRecord, nowMs: number): Buffer {
  if (nowMs > handle.expiresAtMs) {
    throw new Error("Handle expired");
  }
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
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
