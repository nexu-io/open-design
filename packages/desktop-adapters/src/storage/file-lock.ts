import { randomBytes } from "node:crypto";
import {
  constants as fsConstants,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { assertNoSymlinkPath } from "../os-security/handle-guard.js";

const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));
const STALE_UNPARSEABLE_LOCK_GRACE_MS = 2_000;
const heldLockPaths = new Set<string>();

export function sleepSyncMs(delayMs: number): void {
  if (delayMs <= 0) return;
  Atomics.wait(SLEEP_ARRAY, 0, 0, delayMs);
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "EPERM") {
      return true;
    }
    return false;
  }
}

function isLockFileStale(lockPath: string): boolean {
  let st: ReturnType<typeof lstatSync>;
  try {
    st = lstatSync(lockPath);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
      return false;
    }
    throw err;
  }

  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Refusing symlinked or non-regular storage lock file: ${lockPath}`);
  }

  let content = "";
  try {
    const fd = openSync(lockPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    try {
      const fdStat = fstatSync(fd);
      if (!fdStat.isFile()) {
        throw new Error(`Storage lock target is not a regular file: ${lockPath}`);
      }
      content = readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT") {
      return false;
    }
    if (code === "ELOOP") {
      throw new Error(`Refusing symlinked storage lock file: ${lockPath}`);
    }
    throw err;
  }

  try {
    const parsed = JSON.parse(content) as { pid?: unknown };
    if (typeof parsed.pid === "number" && Number.isSafeInteger(parsed.pid) && parsed.pid > 0) {
      return !isProcessAlive(parsed.pid);
    }
  } catch {
    // Fall through to age-based stale check in case holder just created the lock file.
  }

  return Date.now() - st.mtimeMs > STALE_UNPARSEABLE_LOCK_GRACE_MS;
}

function tryReclaimStaleLock(lockPath: string): void {
  const reclaimPath = `${lockPath}.reclaim`;
  assertNoSymlinkPath(reclaimPath);

  let reclaimFd: number;
  try {
    reclaimFd = openSync(
      reclaimPath,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0),
      0o600,
    );
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "EEXIST") {
      try {
        if (isLockFileStale(reclaimPath)) {
          unlinkSync(reclaimPath);
        }
      } catch {
        // Ignore concurrent reclaim cleanup races.
      }
      return;
    }
    if (code === "ELOOP") {
      throw new Error(`Refusing symlinked storage reclaim lock file: ${reclaimPath}`);
    }
    throw err;
  }

  try {
    try {
      writeFileSync(
        reclaimFd,
        JSON.stringify({ pid: process.pid, createdAtMs: Date.now() }),
        "utf8",
      );
    } finally {
      closeSync(reclaimFd);
    }

    if (isLockFileStale(lockPath)) {
      try {
        unlinkSync(lockPath);
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException | null)?.code !== "ENOENT") {
          throw err;
        }
      }
    }
  } finally {
    try {
      unlinkSync(reclaimPath);
    } catch {
      // Best-effort reclaim lock cleanup.
    }
  }
}

function releaseLockFile(lockPath: string, expectedDev: bigint, expectedIno: bigint): void {
  try {
    const st = lstatSync(lockPath, { bigint: true });
    if (!st.isSymbolicLink() && st.dev === expectedDev && st.ino === expectedIno) {
      unlinkSync(lockPath);
    }
  } catch {
    // Ignore ENOENT or secondary cleanup errors.
  }
}

/**
 * Band 1 (storage): Synchronous cross-process file lock using O_CREAT | O_EXCL | O_NOFOLLOW
 * with race-safe dead-PID stale lock reclamation.
 */
export function withFileLock<T>(lockPath: string, timeoutMs: number, fn: () => T): T {
  const canonicalKey = resolve(lockPath);
  if (heldLockPaths.has(canonicalKey)) {
    throw new Error(`Re-entrant storage lock detected: ${lockPath}`);
  }

  assertNoSymlinkPath(lockPath);
  mkdirSync(dirname(lockPath), { recursive: true });
  assertNoSymlinkPath(lockPath);

  const boundedTimeoutMs = Number.isFinite(timeoutMs) ? Math.max(0, Math.floor(timeoutMs)) : 0;
  const deadlineMs = performance.now() + boundedTimeoutMs;
  const createFlags =
    fsConstants.O_WRONLY |
    fsConstants.O_CREAT |
    fsConstants.O_EXCL |
    (fsConstants.O_NOFOLLOW ?? 0);

  let attempt = 0;
  while (true) {
    let fd: number;
    try {
      fd = openSync(lockPath, createFlags, 0o600);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === "ELOOP") {
        throw new Error(`Refusing symlinked storage lock file: ${lockPath}`);
      }
      if (code !== "EEXIST") {
        throw err;
      }

      if (isLockFileStale(lockPath)) {
        tryReclaimStaleLock(lockPath);
        continue;
      }

      const remainingMs = deadlineMs - performance.now();
      if (remainingMs <= 0) {
        throw new Error(
          `Storage lock busy (timed out after ${String(boundedTimeoutMs)}ms): ${lockPath}`,
        );
      }
      attempt += 1;
      const delayMs = Math.min(25, Math.max(1, Math.floor(remainingMs)), 2 + (attempt % 10) * 2);
      sleepSyncMs(delayMs);
      continue;
    }

    let myDev: bigint;
    let myIno: bigint;
    try {
      const stat = fstatSync(fd, { bigint: true });
      myDev = stat.dev;
      myIno = stat.ino;
      writeFileSync(
        fd,
        JSON.stringify({
          pid: process.pid,
          token: randomBytes(8).toString("hex"),
          createdAtMs: Date.now(),
        }),
        "utf8",
      );
    } catch (err: unknown) {
      closeSync(fd);
      try {
        unlinkSync(lockPath);
      } catch {
        // Ignore cleanup failure.
      }
      throw err;
    }
    closeSync(fd);

    heldLockPaths.add(canonicalKey);
    try {
      return fn();
    } finally {
      heldLockPaths.delete(canonicalKey);
      releaseLockFile(lockPath, myDev, myIno);
    }
  }
}
