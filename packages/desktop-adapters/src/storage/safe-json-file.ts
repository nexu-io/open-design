import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import type { z } from "zod";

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

function assertNotSymlinkIfExists(filePath: string): void {
  if (!existsSync(filePath)) return;
  const stat = lstatSync(filePath);
  if (stat.isSymbolicLink()) {
    throw new Error(`Refusing symlinked Pre-Ready JSON file: ${filePath}`);
  }
}

/**
 * Band 1 (storage): SafeJsonFile primitive for Pre-Ready state files.
 * Enforces lstatSync symlink rejection, atomic temp+rename with EPERM retry,
 * and (minReaderVersion, writerVersion) downgrade safety.
 */
export class SafeJsonFile<T> {
  private readonly opts: SafeJsonFileOptions<T>;

  public constructor(opts: SafeJsonFileOptions<T>) {
    this.opts = opts;
  }

  public read(): VersionedJsonEnvelope<T> | null {
    if (!existsSync(this.opts.filePath)) return null;
    assertNotSymlinkIfExists(this.opts.filePath);

    const raw = JSON.parse(readFileSync(this.opts.filePath, "utf8")) as {
      minReaderVersion?: unknown;
      writerVersion?: unknown;
      data?: unknown;
    };

    if (
      typeof raw.minReaderVersion !== "number" ||
      typeof raw.writerVersion !== "number"
    ) {
      throw new Error("Missing (minReaderVersion, writerVersion) header");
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

  public write(data: T, minReaderVersion = 1): VersionedJsonEnvelope<T> {
    const validated = this.opts.schema.parse(data);
    mkdirSync(dirname(this.opts.filePath), { recursive: true });
    assertNotSymlinkIfExists(this.opts.filePath);

    const envelope: VersionedJsonEnvelope<T> = {
      minReaderVersion,
      writerVersion: this.opts.currentWriterVersion,
      data: validated,
    };

    const tempPath = `${this.opts.filePath}.${String(process.pid)}.tmp`;
    writeFileSync(tempPath, `${JSON.stringify(envelope, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });

    const attempts = this.opts.maxRenameAttempts ?? 5;
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        assertNotSymlinkIfExists(this.opts.filePath);
        renameSync(tempPath, this.opts.filePath);
        return envelope;
      } catch (err: unknown) {
        lastError = err;
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") {
          break;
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
