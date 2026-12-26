import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { sqlitePath } from "./sqlite-path.js";
import { isAsyncFunction } from "node:util/types";
import { assertNoSymlinkPath } from "../os-security/handle-guard.js";

const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));
const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;
let heldLockPath: string | undefined;

export function sleepSyncMs(delayMs: number): void {
  if (delayMs <= 0) return;
  Atomics.wait(SLEEP_ARRAY, 0, 0, delayMs);
}

/**
 * Keep the dedicated database (even if empty) at a stable path. SQLite owns
 * the lock for the transaction lifetime, including release on process death.
 * Never open or remove the legacy PID files. Nested acquisitions must follow
 * strictly increasing canonical database paths to avoid circular waits.
 */
export function withFileLock<T>(
  lockPath: string,
  timeoutMs: number,
  fn: () => T & (T extends PromiseLike<unknown> ? never : unknown),
): T {
  if (isAsyncFunction(fn)) throw new TypeError("Storage lock callback must be synchronous");

  const budget = Number.isFinite(timeoutMs) ? Math.max(0, Math.floor(timeoutMs)) : 0;
  const deadline = performance.now() + budget;
  const dbPath = resolve(`${lockPath}.sqlite`);
  assertNoSymlinkPath(dbPath);
  mkdirSync(dirname(dbPath), { recursive: true });
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = dbPath + suffix;
    assertNoSymlinkPath(path);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw new Error(`Refusing non-regular storage lock file: ${path}`);
  }

  using db = new DatabaseSync(sqlitePath(dbPath));
  const key = realpathSync.native(dbPath);
  const previous = heldLockPath;
  if (previous !== undefined && key <= previous) {
    throw new Error(`Re-entrant or out-of-order storage lock: ${lockPath}`);
  }

  // SQLite takes a signed 32-bit timeout. Zero still allows one immediate attempt.
  const remaining = Math.max(0, Math.min(0x7fffffff, Math.ceil(deadline - performance.now())));
  const timeoutMessage = `Storage lock busy (timed out after ${String(budget)}ms): ${lockPath}`;
  db.exec(`PRAGMA busy_timeout = ${String(remaining)};`);
  try {
    db.exec("BEGIN EXCLUSIVE;");
  } catch (err) {
    const code = (err as { errcode?: number }).errcode;
    const primary = typeof code === "number" ? code & 0xff : undefined;
    if (primary === SQLITE_BUSY || primary === SQLITE_LOCKED) {
      throw Object.assign(new Error(timeoutMessage, { cause: err }), { code: "EBUSY" });
    }
    throw err;
  }

  heldLockPath = key;
  try {
    // SQLite counts requested sleep time. Scheduling can delay a successful retry.
    if (budget > 0 && performance.now() >= deadline) throw Object.assign(new Error(timeoutMessage), { code: "EBUSY" });
    const result = fn();
    if (typeof (result as { then?: unknown } | null)?.then === "function") {
      throw new TypeError("Storage lock callback must be synchronous");
    }
    return result;
  } finally {
    heldLockPath = previous;
    db.exec("ROLLBACK;");
  }
}
