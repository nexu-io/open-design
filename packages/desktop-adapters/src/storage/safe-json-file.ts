import { randomBytes } from "node:crypto";
import {
  constants as fsConstants,
  closeSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import type { z } from "zod";
import { assertNoSymlinkPath } from "../os-security/handle-guard.js";
import { sleepSyncMs, withFileLock } from "./file-lock.js";

export interface VersionedJsonEnvelope<T> {
  readonly minReaderVersion: number;
  readonly writerVersion: number;
  readonly data: T;
}

export interface SafeJsonFileOptions<T> {
  readonly filePath: string;
  readonly schema: z.ZodType<T>;
  readonly currentReaderVersion: number;
  readonly currentWriterVersion: number;
  readonly lockTimeoutMs?: number | undefined;
  /** Only for replaceable preferences. Unreadable files and future readers still fail closed. */
  readonly replaceMalformedHeader?: boolean | undefined;
  readonly maxRenameAttempts?: number | undefined;
}

const DEFAULT_JSON_LOCK_TIMEOUT_MS = 5_000;

function resolveJsonLockPath(filePath: string): string {
  return join(dirname(filePath), `.${basename(filePath)}.od-lock`);
}

/**
 * Band 1 (storage): SafeJsonFile primitive for Pre-Ready state files.
 * Enforces lstatSync symlink rejection (including dangling and intermediate symlinks),
 * exclusive O_NOFOLLOW unpredictable temp+rename with bounded EPERM/EBUSY backoff,
 * and (minReaderVersion, writerVersion) downgrade safety.
 */
export class SafeJsonFile<T> {
  private readonly opts: SafeJsonFileOptions<T>;

  public constructor(opts: SafeJsonFileOptions<T>) {
    this.opts = opts;
  }

  public read(): VersionedJsonEnvelope<T> | null {
    // Always reject symlinked target (including dangling symlinks) or symlinked ancestors BEFORE opening.
    assertNoSymlinkPath(this.opts.filePath);

    let stat: ReturnType<typeof lstatSync>;
    try {
      stat = lstatSync(this.opts.filePath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
        return null;
      }
      throw err;
    }

    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`Refusing symlinked or non-regular Pre-Ready JSON file: ${this.opts.filePath}`);
    }

    const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
    const fd = openSync(this.opts.filePath, flags);
    let content: string;
    try {
      const fdStat = fstatSync(fd);
      if (!fdStat.isFile()) {
        throw new Error(`Pre-Ready JSON target is not a regular file: ${this.opts.filePath}`);
      }
      content = readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }

    const raw = JSON.parse(content) as {
      minReaderVersion?: unknown;
      writerVersion?: unknown;
      data?: unknown;
    };

    if (
      typeof raw.minReaderVersion !== "number" ||
      !Number.isSafeInteger(raw.minReaderVersion) ||
      raw.minReaderVersion < 1 ||
      typeof raw.writerVersion !== "number" ||
      !Number.isSafeInteger(raw.writerVersion) ||
      raw.writerVersion < 1
    ) {
      throw new Error("Missing or invalid (minReaderVersion, writerVersion) header");
    }

    if (this.opts.currentReaderVersion < raw.minReaderVersion) {
      throw new Error(
        `Incompatible storage schema: reader=${String(this.opts.currentReaderVersion)} < minReaderVersion=${String(raw.minReaderVersion)}`,
      );
    }

    const data = this.opts.schema.parse(raw.data);
    return {
      minReaderVersion: raw.minReaderVersion,
      writerVersion: raw.writerVersion,
      data,
    };
  }

  private readExistingHeader(): {
    readonly minReaderVersion: number;
    readonly writerVersion: number;
  } | null {
    assertNoSymlinkPath(this.opts.filePath);

    let stat: ReturnType<typeof lstatSync>;
    try {
      stat = lstatSync(this.opts.filePath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
        return null;
      }
      throw err;
    }

    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`Refusing symlinked or non-regular Pre-Ready JSON file: ${this.opts.filePath}`);
    }

    const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
    const fd = openSync(this.opts.filePath, flags);
    let content: string;
    try {
      const fdStat = fstatSync(fd);
      if (!fdStat.isFile()) {
        throw new Error(`Pre-Ready JSON target is not a regular file: ${this.opts.filePath}`);
      }
      content = readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }

    let raw: {
      minReaderVersion?: unknown;
      writerVersion?: unknown;
    };
    try {
      raw = JSON.parse(content) as {
        minReaderVersion?: unknown;
        writerVersion?: unknown;
      };
    } catch {
      if (this.opts.replaceMalformedHeader) return null;
      throw new Error("Malformed Pre-Ready JSON file: unable to validate version header");
    }

    if (
      raw === null ||
      typeof raw !== "object" ||
      typeof raw.minReaderVersion !== "number" ||
      !Number.isSafeInteger(raw.minReaderVersion) ||
      raw.minReaderVersion < 1 ||
      typeof raw.writerVersion !== "number" ||
      !Number.isSafeInteger(raw.writerVersion) ||
      raw.writerVersion < 1
    ) {
      if (this.opts.replaceMalformedHeader &&
          !(typeof raw?.minReaderVersion === "number" && raw.minReaderVersion > this.opts.currentReaderVersion)) {
        return null;
      }
      throw new Error("Missing or invalid (minReaderVersion, writerVersion) header");
    }

    if (this.opts.currentReaderVersion < raw.minReaderVersion) {
      throw new Error(
        `Incompatible storage schema: reader=${String(this.opts.currentReaderVersion)} < minReaderVersion=${String(raw.minReaderVersion)}`,
      );
    }

    return {
      minReaderVersion: raw.minReaderVersion,
      writerVersion: raw.writerVersion,
    };
  }

  public write(data: T, minReaderVersion = 1): VersionedJsonEnvelope<T> {
    if (!Number.isSafeInteger(minReaderVersion) || minReaderVersion < 1) {
      throw new Error("minReaderVersion must be a positive safe integer");
    }
    const validated = this.opts.schema.parse(data);

    // Reject symlinks before touching directories or creating lock/temp files.
    assertNoSymlinkPath(this.opts.filePath);
    mkdirSync(dirname(this.opts.filePath), { recursive: true });
    assertNoSymlinkPath(this.opts.filePath);

    return withFileLock(
      resolveJsonLockPath(this.opts.filePath),
      this.opts.lockTimeoutMs ?? DEFAULT_JSON_LOCK_TIMEOUT_MS,
      () => {
        const existingHeader = this.readExistingHeader();
        const effectiveMinReader =
          existingHeader !== null
            ? Math.max(existingHeader.minReaderVersion, minReaderVersion)
            : minReaderVersion;
        const effectiveWriter =
          existingHeader !== null
            ? Math.max(existingHeader.writerVersion, this.opts.currentWriterVersion)
            : this.opts.currentWriterVersion;

        const envelope: VersionedJsonEnvelope<T> = {
          minReaderVersion: effectiveMinReader,
          writerVersion: effectiveWriter,
          data: validated,
        };

        const tempPath = `${this.opts.filePath}.${String(process.pid)}.${randomBytes(8).toString("hex")}.tmp`;
        const tempFlags =
          fsConstants.O_WRONLY |
          fsConstants.O_CREAT |
          fsConstants.O_EXCL |
          (fsConstants.O_NOFOLLOW ?? 0);
        const fd = openSync(tempPath, tempFlags, 0o600);
        try {
          writeFileSync(fd, `${JSON.stringify(envelope, null, 2)}\n`, "utf8");
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }

        const attempts = Math.max(1, this.opts.maxRenameAttempts ?? 25);
        let lastError: unknown;
        for (let attempt = 0; attempt < attempts; attempt += 1) {
          try {
            const latestHeader = this.readExistingHeader();
            if (
              latestHeader !== null &&
              (latestHeader.minReaderVersion > envelope.minReaderVersion ||
                latestHeader.writerVersion > envelope.writerVersion)
            ) {
              throw new Error(
                `Concurrent storage schema upgrade detected: refusing to lower version (${String(latestHeader.minReaderVersion)}, ${String(latestHeader.writerVersion)})`,
              );
            }
            renameSync(tempPath, this.opts.filePath);
            return envelope;
          } catch (err: unknown) {
            lastError = err;
            const code = (err as NodeJS.ErrnoException | null)?.code;
            if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") {
              break;
            }
            if (attempt + 1 < attempts) {
              sleepSyncMs(Math.min(250, 25 * (attempt + 1)));
            }
          }
        }

        try {
          unlinkSync(tempPath);
        } catch {
          // Best-effort temp cleanup.
        }
        throw lastError;
      },
    );
  }

  /**
   * Atomically creates the file ONLY if it does not yet exist, never overwriting an existing file.
   * If another writer wins the creation race, re-reads and returns the winner's validated envelope.
   */
  public writeIfMissing(data: T, minReaderVersion = 1): VersionedJsonEnvelope<T> {
    if (!Number.isSafeInteger(minReaderVersion) || minReaderVersion < 1) {
      throw new Error("minReaderVersion must be a positive safe integer");
    }
    const validated = this.opts.schema.parse(data);

    assertNoSymlinkPath(this.opts.filePath);
    mkdirSync(dirname(this.opts.filePath), { recursive: true });
    assertNoSymlinkPath(this.opts.filePath);

    return withFileLock(
      resolveJsonLockPath(this.opts.filePath),
      this.opts.lockTimeoutMs ?? DEFAULT_JSON_LOCK_TIMEOUT_MS,
      () => {
        const existing = this.read();
        if (existing !== null) {
          return existing;
        }

        const envelope: VersionedJsonEnvelope<T> = {
          minReaderVersion,
          writerVersion: this.opts.currentWriterVersion,
          data: validated,
        };

        const tempPath = `${this.opts.filePath}.${String(process.pid)}.${randomBytes(8).toString("hex")}.tmp`;
        const tempFlags =
          fsConstants.O_WRONLY |
          fsConstants.O_CREAT |
          fsConstants.O_EXCL |
          (fsConstants.O_NOFOLLOW ?? 0);
        const fd = openSync(tempPath, tempFlags, 0o600);
        try {
          writeFileSync(fd, `${JSON.stringify(envelope, null, 2)}\n`, "utf8");
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }

        try {
          try {
            linkSync(tempPath, this.opts.filePath);
            return envelope;
          } catch (err: unknown) {
            const code = (err as NodeJS.ErrnoException | null)?.code;
            if (code === "EEXIST") {
              const winner = this.read();
              if (winner !== null) {
                return winner;
              }
              throw err;
            }
            if (code === "EXDEV" || code === "ENOSYS" || code === "ENOTSUP" || code === "EPERM") {
              const winner = this.read();
              if (winner !== null) {
                return winner;
              }
              renameSync(tempPath, this.opts.filePath);
              return envelope;
            }
            throw err;
          }
        } finally {
          try {
            unlinkSync(tempPath);
          } catch {
            // Best-effort temp cleanup (also expected when renameSync fallback moved tempPath).
          }
        }
      },
    );
  }
}
