import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import {
  link,
  lstat,
  mkdtemp,
  open,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  statfs,
  unlink,
} from "node:fs/promises";
import { get } from "node:http";
import { isAbsolute, join, parse, resolve, sep } from "node:path";
import { z } from "zod";

const version = z.string().regex(/^[1-9]\d{0,5}(?:\.(?:0|[1-9]\d{0,5})){2}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const manifestSchema = z.strictObject({
  version,
  sha256: digest,
  size: z.int().positive().max(8 * 1024 * 1024),
});

export type LocalUpdatePhase = "checking" | "discovered" | "downloading" | "verifying";

export interface LocalUpdateOptions {
  readonly port: number;
  readonly stagingDir: string;
  readonly currentVersion: string;
  // Supplied by the native test harness independently of the HTTP response.
  readonly expectedVersion: string;
  readonly expectedSha256: string;
  readonly onPhase?: (phase: LocalUpdatePhase) => void;
  readonly signal?: AbortSignal | undefined;
}

export type LocalUpdateResult =
  | { readonly phase: "up-to-date" }
  | { readonly phase: "awaiting-install"; readonly version: string; readonly filePath: string };

interface DirectoryIdentity {
  readonly normalized: string;
  readonly real: string;
  readonly dev: bigint;
  readonly ino: bigint;
}

interface InFlightEntry {
  readonly controller: AbortController;
  readonly promise: Promise<LocalUpdateResult>;
  waiters: number;
}

const inFlightDownloads = new Map<string, InFlightEntry>();
const LOCK_WAIT_TIMEOUT_MS = 5_000;
const CORRUPT_LOCK_GRACE_MS = 2_000;
const LOCK_MAX_AGE_MS = 60_000;

function toAbortError(signal?: AbortSignal): Error {
  return signal?.reason instanceof Error
    ? signal.reason
    : Object.assign(new Error("Local update aborted"), { name: "AbortError" });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    signal.throwIfAborted();
  }
}

function delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  return new Promise((resolvePromise, rejectPromise) => {
    const onAbort = () => {
      clearTimeout(timer);
      rejectPromise(toAbortError(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolvePromise();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function isAllowedSystemSymlink(segmentPath: string): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  if (segmentPath !== "/var" && segmentPath !== "/tmp") return false;
  const target = await readlink(segmentPath);
  const expected = segmentPath === "/var" ? "private/var" : "private/tmp";
  return target === expected || target === `/${expected}`;
}

async function assertSafeDirectory(rawDir: string): Promise<DirectoryIdentity> {
  if (typeof rawDir !== "string" || rawDir.length === 0 || rawDir.includes("\0")) {
    throw new Error("Invalid staging directory");
  }
  if (!isAbsolute(rawDir) || rawDir.split(/[\\/]/).includes("..")) {
    throw new Error("Invalid staging directory");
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
        throw new Error("Symlink rejected in staging directory path");
      }
    } else if (!st.isDirectory()) {
      throw new Error("Invalid staging directory");
    }
  }
  const finalStat = await lstat(normalized, { bigint: true });
  if (finalStat.isSymbolicLink() || !finalStat.isDirectory()) {
    throw new Error("Invalid staging directory");
  }
  return {
    normalized,
    real: await realpath(normalized),
    dev: finalStat.dev,
    ino: finalStat.ino,
  };
}

async function assertUnchangedDirectory(expected: DirectoryIdentity): Promise<void> {
  const current = await assertSafeDirectory(expected.normalized);
  if (current.dev !== expected.dev || current.ino !== expected.ino || current.real !== expected.real) {
    throw new Error("Staging directory changed during update");
  }
}

function readFixture(
  port: number,
  path: "/latest.json" | "/package.bin",
  limit: number,
  callerSignal?: AbortSignal,
): Promise<Buffer> {
  throwIfAborted(callerSignal);
  const timeoutSignal = AbortSignal.timeout(5_000);
  const combinedSignal =
    callerSignal !== undefined ? AbortSignal.any([timeoutSignal, callerSignal]) : timeoutSignal;
  return new Promise((resolvePromise, reject) => {
    let settled = false;
    const finishResolve = (buf: Buffer) => {
      if (settled) return;
      settled = true;
      combinedSignal.removeEventListener("abort", onAbort);
      resolvePromise(buf);
    };
    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      combinedSignal.removeEventListener("abort", onAbort);
      reject(err);
    };
    const request = get(
      {
        hostname: "127.0.0.1",
        port,
        path,
        agent: false,
        signal: combinedSignal,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let length = 0;
        res.on("error", finishReject);
        if (res.statusCode !== 200) {
          res.destroy();
          finishReject(new Error("Unexpected local update status"));
          return;
        }
        res.on("data", (chunk: Buffer) => {
          length += chunk.length;
          if (length > limit) {
            res.destroy(new Error("Local update exceeds size limit"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => finishResolve(Buffer.concat(chunks)));
      },
    );
    const onAbort = () => {
      const err = toAbortError(combinedSignal);
      request.destroy(err);
      finishReject(err);
    };
    combinedSignal.addEventListener("abort", onAbort, { once: true });
    request.on("error", finishReject);
  });
}

function isPidAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function isLockFileStale(lockPath: string, mtimeMs: number): Promise<boolean> {
  let rawText: string;
  try {
    rawText = await readFile(lockPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    return Date.now() - mtimeMs >= CORRUPT_LOCK_GRACE_MS;
  }
  try {
    const raw = JSON.parse(rawText) as { pid?: unknown; createdAtMs?: unknown };
    const pidOk = typeof raw.pid === "number" && isPidAlive(raw.pid);
    const ageOk =
      typeof raw.createdAtMs === "number" &&
      Number.isFinite(raw.createdAtMs) &&
      Date.now() - raw.createdAtMs <= LOCK_MAX_AGE_MS;
    return !pidOk || !ageOk;
  } catch {
    return Date.now() - mtimeMs >= CORRUPT_LOCK_GRACE_MS;
  }
}

async function acquireStagingLock(
  stagingId: DirectoryIdentity,
  lockName: string,
  signal?: AbortSignal,
): Promise<() => Promise<void>> {
  const lockPath = join(stagingId.normalized, lockName);
  const deadlineMs = Date.now() + LOCK_WAIT_TIMEOUT_MS;
  for (;;) {
    throwIfAborted(signal);
    await assertUnchangedDirectory(stagingId);
    const tmpLockPath = join(stagingId.normalized, `.lock-tmp-${randomBytes(8).toString("hex")}`);
    let ownDev = 0n;
    let ownIno = 0n;
    let linked = false;
    try {
      const fh = await open(tmpLockPath, "wx", 0o600);
      try {
        await fh.writeFile(JSON.stringify({ pid: process.pid, createdAtMs: Date.now() }));
        const st = await fh.stat({ bigint: true });
        ownDev = st.dev;
        ownIno = st.ino;
      } finally {
        await fh.close();
      }
      await assertUnchangedDirectory(stagingId);
      await link(tmpLockPath, lockPath);
      linked = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
    } finally {
      await unlink(tmpLockPath).catch(() => {});
    }

    if (linked) {
      return async () => {
        try {
          await assertUnchangedDirectory(stagingId);
          const currentStat = await lstat(lockPath, { bigint: true }).catch(() => null);
          if (
            currentStat !== null &&
            !currentStat.isSymbolicLink() &&
            currentStat.dev === ownDev &&
            currentStat.ino === ownIno
          ) {
            await unlink(lockPath).catch(() => {});
          }
        } catch {
          // Never unlink across a swapped staging directory.
        }
      };
    }

    const lockStat = await lstat(lockPath, { bigint: true }).catch(() => null);
    if (lockStat === null) continue;
    if (lockStat.isSymbolicLink() || !lockStat.isFile()) {
      throw new Error("Invalid staging lockfile");
    }
    const stale = await isLockFileStale(lockPath, Number(lockStat.mtimeMs));
    if (stale) {
      await assertUnchangedDirectory(stagingId);
      const beforeUnlink = await lstat(lockPath, { bigint: true }).catch(() => null);
      if (
        beforeUnlink !== null &&
        !beforeUnlink.isSymbolicLink() &&
        beforeUnlink.dev === lockStat.dev &&
        beforeUnlink.ino === lockStat.ino
      ) {
        await unlink(lockPath).catch(() => {});
      }
      continue;
    }
    if (Date.now() >= deadlineMs) {
      throw new Error("Timed out waiting for staging lock");
    }
    await delayWithAbort(25, signal);
  }
}

function hasOtherInFlightForStaging(stagingReal: string, currentFlightKey: string): boolean {
  const prefix = `${stagingReal}\0`;
  for (const key of inFlightDownloads.keys()) {
    if (key !== currentFlightKey && key.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

async function cleanupOrphanStagingEntries(
  stagingId: DirectoryIdentity,
  ownLockName: string,
  currentFlightKey: string,
): Promise<void> {
  await assertUnchangedDirectory(stagingId);
  const entries = await readdir(stagingId.normalized);
  let hasOtherActiveLock = hasOtherInFlightForStaging(stagingId.real, currentFlightKey);

  if (!hasOtherActiveLock) {
    for (const name of entries) {
      if (!name.startsWith(".lock-") || name === ownLockName || name.startsWith(".lock-tmp-")) {
        continue;
      }
      const otherLockPath = join(stagingId.normalized, name);
      const st = await lstat(otherLockPath).catch(() => null);
      if (st === null || st.isSymbolicLink() || !st.isFile()) continue;
      if (!(await isLockFileStale(otherLockPath, st.mtimeMs))) {
        hasOtherActiveLock = true;
        break;
      }
    }
  }

  for (const name of entries) {
    if (!name.startsWith(".staging-") && !name.startsWith(".lock-tmp-")) continue;
    await assertUnchangedDirectory(stagingId);
    const entryPath = join(stagingId.normalized, name);
    const st = await lstat(entryPath).catch(() => null);
    if (st === null || st.isSymbolicLink()) continue;
    const ageMs = Date.now() - st.mtimeMs;
    if (name.startsWith(".staging-")) {
      if (!st.isDirectory()) continue;
      if (hasOtherActiveLock && ageMs < LOCK_MAX_AGE_MS) continue;
      await rm(entryPath, { recursive: true, force: true }).catch(() => {});
    } else if (name.startsWith(".lock-tmp-")) {
      if (!st.isFile()) continue;
      if (hasOtherActiveLock && ageMs < CORRUPT_LOCK_GRACE_MS) continue;
      await unlink(entryPath).catch(() => {});
    }
  }
}

async function inspectExistingStaging(
  targetDir: string,
  expectedSize: number,
  expectedSha256: string,
): Promise<"missing" | "verified" | "incomplete"> {
  let dirStat;
  try {
    dirStat = await lstat(targetDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw error;
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error("Invalid staging target");
  }
  const targetFile = join(targetDir, "package.bin");
  let fileStat;
  try {
    fileStat = await lstat(targetFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "incomplete";
    throw error;
  }
  if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
    throw new Error("Invalid staged package");
  }
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  const fh = await open(targetFile, flags);
  try {
    const fdStat = await fh.stat();
    if (!fdStat.isFile()) throw new Error("Invalid staged package");
    if (fdStat.size !== expectedSize) return "incomplete";
    const existingBytes = await fh.readFile();
    if (
      existingBytes.length === expectedSize &&
      createHash("sha256").update(existingBytes).digest("hex") === expectedSha256
    ) {
      return "verified";
    }
    return "incomplete";
  } finally {
    await fh.close();
  }
}

async function stageReleaseSingleFlight(params: {
  readonly port: number;
  readonly stagingId: DirectoryIdentity;
  readonly feed: { readonly version: string; readonly sha256: string; readonly size: number };
  readonly onPhase?: ((phase: LocalUpdatePhase) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<LocalUpdateResult> {
  const { port, stagingId, feed, onPhase, signal } = params;
  const releaseKey = `${feed.version}-${feed.sha256.slice(0, 12)}`;
  const targetDir = join(stagingId.normalized, releaseKey);
  const filePath = join(targetDir, "package.bin");
  const flightKey = `${stagingId.real}\0${String(port)}\0${releaseKey}`;

  throwIfAborted(signal);
  let entry = inFlightDownloads.get(flightKey);
  if (entry === undefined) {
    const controller = new AbortController();
    const lockName = `.lock-${releaseKey}`;
    const work = (async (): Promise<LocalUpdateResult> => {
      const releaseLock = await acquireStagingLock(
        stagingId,
        lockName,
        controller.signal,
      );
      try {
        await assertUnchangedDirectory(stagingId);
        await cleanupOrphanStagingEntries(stagingId, lockName, flightKey);
        const existing = await inspectExistingStaging(targetDir, feed.size, feed.sha256);
        if (existing === "verified") {
          return { phase: "awaiting-install", version: feed.version, filePath };
        }
        if (existing === "incomplete") {
          await assertUnchangedDirectory(stagingId);
          const staleStat = await lstat(targetDir);
          if (staleStat.isSymbolicLink() || !staleStat.isDirectory()) {
            throw new Error("Invalid staging target");
          }
          await rm(targetDir, { recursive: true, force: true });
        }

        const fsStats = await statfs(stagingId.normalized, { bigint: true });
        if (fsStats.bavail * fsStats.bsize < BigInt(Math.max(600 * 1024 * 1024, feed.size * 3))) {
          throw new Error("Insufficient staging space");
        }

        onPhase?.("downloading");
        const bytes = await readFixture(port, "/package.bin", feed.size, controller.signal);
        onPhase?.("verifying");
        if (
          bytes.length !== feed.size ||
          createHash("sha256").update(bytes).digest("hex") !== feed.sha256
        ) {
          throw new Error("Local update verification failed");
        }

        await assertUnchangedDirectory(stagingId);
        throwIfAborted(controller.signal);

        const tempDir = await mkdtemp(join(stagingId.normalized, ".staging-"));
        let committed = false;
        try {
          const tempFile = join(tempDir, "package.bin");
          const file = await open(tempFile, "wx", 0o600);
          try {
            await file.writeFile(bytes, { signal: controller.signal });
            await file.sync();
          } finally {
            await file.close();
          }
          await assertUnchangedDirectory(stagingId);
          throwIfAborted(controller.signal);
          await rename(tempDir, targetDir);
          committed = true;
        } finally {
          if (!committed) {
            await rm(tempDir, { recursive: true, force: true }).catch(() => {});
          }
        }
        return { phase: "awaiting-install", version: feed.version, filePath };
      } finally {
        await releaseLock();
      }
    })();

    entry = { controller, promise: work, waiters: 0 };
    inFlightDownloads.set(flightKey, entry);
    const cleanup = () => {
      if (inFlightDownloads.get(flightKey) === entry) {
        inFlightDownloads.delete(flightKey);
      }
    };
    work.then(cleanup, cleanup);
  }

  entry.waiters += 1;
  const activeEntry = entry;
  return new Promise<LocalUpdateResult>((resolvePromise, rejectPromise) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      activeEntry.waiters -= 1;
      const abortError = toAbortError(signal);
      if (activeEntry.waiters <= 0) {
        if (inFlightDownloads.get(flightKey) === activeEntry) {
          inFlightDownloads.delete(flightKey);
        }
        activeEntry.controller.abort(abortError);
        void activeEntry.promise.then(
          () => rejectPromise(abortError),
          () => rejectPromise(abortError),
        );
        return;
      }
      rejectPromise(abortError);
    };
    if (signal !== undefined) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    activeEntry.promise.then(
      (result) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        activeEntry.waiters -= 1;
        resolvePromise(result);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        activeEntry.waiters -= 1;
        rejectPromise(error);
      },
    );
  });
}

/** Loopback-only test rehearsal with inert bytes. Not a production updater. */
export async function checkLocalUpdate(options: LocalUpdateOptions): Promise<LocalUpdateResult> {
  const { stagingDir, onPhase, signal } = options;
  throwIfAborted(signal);
  const port = z.int().min(1).max(65535).parse(options.port);
  const expectedVersion = version.parse(options.expectedVersion);
  const expectedSha256 = digest.parse(options.expectedSha256);
  const current = version.parse(options.currentVersion).split(".").map(Number);
  onPhase?.("checking");
  const raw = await readFixture(port, "/latest.json", 4096, signal);
  const feed = manifestSchema.parse(JSON.parse(raw.toString("utf8")));
  if (feed.version !== expectedVersion || feed.sha256 !== expectedSha256) {
    throw new Error("Local release pin mismatch");
  }
  const target = feed.version.split(".").map(Number);
  const delta = target.map((part, index) => part - current[index]!).find((part) => part !== 0);
  if (delta === undefined || delta < 0) return { phase: "up-to-date" };
  onPhase?.("discovered");

  const stagingId = await assertSafeDirectory(stagingDir);
  return stageReleaseSingleFlight({ port, stagingId, feed, onPhase, signal });
}
