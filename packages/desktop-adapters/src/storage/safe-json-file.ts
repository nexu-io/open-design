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
  /** Read-only compatibility for an older layout reader. Writes still reject future writers. */
  readonly allowCompatibleWriter?: boolean;
  readonly maxRenameAttempts?: number | undefined;
}

const DEFAULT_JSON_LOCK_TIMEOUT_MS = 5_000;

function resolveJsonLockPath(filePath: string): string {
  return join(dirname(filePath), `.${basename(filePath)}.od-lock`);
}

export class JsonStorageError extends Error {
  readonly kind: "corrupt" | "future";
  readonly filePath: string;
  constructor(kind: "corrupt" | "future", filePath: string) {
    super(kind === "future" ? "Incompatible storage schema version" : "Malformed Pre-Ready JSON file");
    this.kind = kind;
    this.filePath = filePath;
  }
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

  private decode(allowCompatibleWriter = false): VersionedJsonEnvelope<unknown> | null {
    // Always reject symlinked target (including dangling symlinks) or symlinked ancestors BEFORE opening.
    assertNoSymlinkPath(this.opts.filePath);

    const stat = lstatSync(this.opts.filePath, { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isFile()) throw new Error("Refusing symlinked or non-regular Pre-Ready JSON file");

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

    let raw: Partial<VersionedJsonEnvelope<unknown>> | null;
    try { raw = JSON.parse(content); }
    catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new JsonStorageError("corrupt", this.opts.filePath);
    }
    const { minReaderVersion, writerVersion, data } = raw ?? {};
    const newer = typeof writerVersion === "number" && writerVersion > this.opts.currentWriterVersion;
    if ((typeof minReaderVersion === "number" && minReaderVersion > this.opts.currentReaderVersion) ||
        (newer && !allowCompatibleWriter)) {
      throw new JsonStorageError("future", this.opts.filePath);
    }
    if (typeof minReaderVersion !== "number" || !Number.isSafeInteger(minReaderVersion) || minReaderVersion < 1 ||
        typeof writerVersion !== "number" || !Number.isSafeInteger(writerVersion) || writerVersion < 1) {
      throw new JsonStorageError(newer ? "future" : "corrupt", this.opts.filePath);
    }
    return { minReaderVersion, writerVersion, data };
  }

  public read(): VersionedJsonEnvelope<T> | null {
    const raw = this.decode(this.opts.allowCompatibleWriter);
    if (!raw) return null;
    const parsed = this.opts.schema.safeParse(raw.data);
    if (!parsed.success) throw new JsonStorageError(
      raw.writerVersion > this.opts.currentWriterVersion ? "future" : "corrupt", this.opts.filePath);
    return { ...raw, data: parsed.data };
  }

  // Recheck under the same lock used by writers. A changed, valid, newer or
  // unreadable file is never moved, even after an earlier read failed.
  public quarantineCorrupt(): void {
    const { filePath } = this.opts;
    assertNoSymlinkPath(filePath);
    withFileLock(resolveJsonLockPath(filePath), this.opts.lockTimeoutMs ?? DEFAULT_JSON_LOCK_TIMEOUT_MS, () => {
      const before = lstatSync(filePath, { bigint: true });
      try { this.read(); }
      catch (error) {
        if (!(error instanceof JsonStorageError) || error.kind !== "corrupt") throw error;
        assertNoSymlinkPath(filePath);
        const current = lstatSync(filePath, { bigint: true });
        if (!current.isFile() || before.dev !== current.dev || before.ino !== current.ino ||
            before.mtimeNs !== current.mtimeNs || before.size !== current.size) throw Error("JSON file changed");
        renameSync(filePath, filePath + ".corrupt-" + randomBytes(16).toString("hex"));
        return;
      }
      throw Error("Preserve valid or newer file");
    });
  }

  private readExistingHeader(): VersionedJsonEnvelope<unknown> | null {
    try { return this.decode(); }
    catch (error) {
      if (this.opts.replaceMalformedHeader && error instanceof JsonStorageError && error.kind === "corrupt") return null;
      throw error;
    }
  }

  public write(data: T, minReaderVersion = 1): VersionedJsonEnvelope<T> {
    return this.persist(data, minReaderVersion, "replace");
  }

  /** If another writer wins creation, return its validated envelope. */
  public writeIfMissing(data: T, minReaderVersion = 1): VersionedJsonEnvelope<T> {
    return this.persist(data, minReaderVersion, "create");
  }

  private persist(data: T, minReaderVersion: number, mode: "create" | "replace"): VersionedJsonEnvelope<T> {
    if (!Number.isSafeInteger(minReaderVersion) || minReaderVersion < 1) {
      throw new Error("minReaderVersion must be a positive safe integer");
    }
    const { filePath, schema, currentWriterVersion, lockTimeoutMs } = this.opts;
    const validated = schema.parse(data);
    assertNoSymlinkPath(filePath);
    mkdirSync(dirname(filePath), { recursive: true });
    assertNoSymlinkPath(filePath);

    return withFileLock(resolveJsonLockPath(filePath), lockTimeoutMs ?? DEFAULT_JSON_LOCK_TIMEOUT_MS, () => {
      if (mode === "create") {
        const existing = this.read();
        if (existing) return existing;
      } else {
        const header = this.readExistingHeader();
        minReaderVersion = Math.max(header?.minReaderVersion ?? 1, minReaderVersion);
      }
      const envelope = { minReaderVersion, writerVersion: currentWriterVersion, data: validated };
      const temp = `${filePath}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
      const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0);
      const fd = openSync(temp, flags, 0o600);
      let moved = false;
      try {
        try {
          writeFileSync(fd, `${JSON.stringify(envelope, null, 2)}\n`, "utf8");
          fsyncSync(fd);
        } finally { closeSync(fd); }

        if (mode === "create") {
          try { linkSync(temp, filePath); return envelope; }
          catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (!code || !["EEXIST", "EXDEV", "ENOSYS", "ENOTSUP", "EPERM"].includes(code)) throw error;
            const winner = this.read();
            if (winner) return winner;
            if (code === "EEXIST") throw error;
            // Volumes without hard links rely on the cross-process writer lock.
            renameSync(temp, filePath);
          }
        } else {
          const attempts = Math.max(1, this.opts.maxRenameAttempts ?? 25);
          for (let attempt = 1; ; attempt++) {
            try {
              const current = this.readExistingHeader();
              if (current && current.minReaderVersion > minReaderVersion) throw new JsonStorageError("future", filePath);
              renameSync(temp, filePath);
              break;
            } catch (error) {
              const code = (error as NodeJS.ErrnoException).code;
              if (attempt >= attempts || !code || !["EPERM", "EBUSY", "EACCES"].includes(code)) throw error;
              sleepSyncMs(Math.min(250, 25 * attempt));
            }
          }
        }
        moved = true;
        return envelope;
      } finally {
        if (!moved) {
          try { unlinkSync(temp); } catch { /* Best-effort temporary file cleanup. */ }
        }
      }
    });
  }
}
