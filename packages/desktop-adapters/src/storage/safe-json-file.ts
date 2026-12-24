import { randomBytes } from "node:crypto";
import {
  constants as fsConstants,
  closeSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import type { z } from "zod";
import { assertNoSymlinkPath } from "../os-security/handle-guard.js";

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
  readonly maxRenameAttempts?: number | undefined;
}

const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

function sleepSyncMs(delayMs: number): void {
  if (delayMs <= 0) return;
  Atomics.wait(SLEEP_ARRAY, 0, 0, delayMs);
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

    // Validate existing version header before touching disk or creating temp files.
    const existingHeader = this.readExistingHeader();
    mkdirSync(dirname(this.opts.filePath), { recursive: true });
    assertNoSymlinkPath(this.opts.filePath);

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
  }
}
