import { existsSync, lstatSync, mkdirSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { OutboxEntry } from "@open-design/desktop-core";
import { assertNoSymlinkPath } from "../os-security/handle-guard.js";

export interface SqliteOpenOptions {
  readonly readerVersion?: number | undefined;
  readonly writerVersion?: number | undefined;
  readonly minReaderVersion?: number | undefined;
}

export interface SqliteOpenReport {
  readonly dbPath: string;
  readonly journalMode: string;
  readonly quarantinedFromPath: string | null;
  readonly minReaderVersion: number;
  readonly writerVersion: number;
}

export interface PersistedDraftRecord {
  readonly draftId: string;
  readonly revision: number;
  readonly payloadJson: string;
  readonly updatedAtMs: number;
}

export class IncompatibleSqliteSchemaError extends Error {
  public readonly readerVersion: number;
  public readonly requiredMinReaderVersion: number;

  public constructor(readerVersion: number, requiredMinReaderVersion: number) {
    super(
      `Incompatible SQLite schema: readerVersion=${String(readerVersion)} < minReaderVersion=${String(requiredMinReaderVersion)}`,
    );
    this.name = "IncompatibleSqliteSchemaError";
    this.readerVersion = readerVersion;
    this.requiredMinReaderVersion = requiredMinReaderVersion;
  }
}

const CANONICAL_POSITIVE_INT_RE = /^[1-9]\d*$/;
const SQLITE_CORRUPT = 11;
const SQLITE_NOTADB = 26;

function isSqliteCorruptionError(err: unknown): boolean {
  if (err === null || typeof err !== "object") return false;
  const candidate = err as { errcode?: unknown; message?: unknown };
  if (typeof candidate.errcode === "number") {
    const primary = candidate.errcode & 0xff;
    if (primary === SQLITE_CORRUPT || primary === SQLITE_NOTADB) {
      return true;
    }
  }
  if (typeof candidate.message === "string") {
    return /file is not a database|database disk image is malformed/i.test(candidate.message);
  }
  return false;
}

function parseStrictPositiveInt(raw: unknown, key: string): number {
  if (typeof raw !== "string" || !CANONICAL_POSITIVE_INT_RE.test(raw)) {
    throw new Error(`Malformed schema_meta.${key}: expected positive integer string`);
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`Malformed schema_meta.${key}: out-of-range integer`);
  }
  return parsed;
}

function readExistingSchemaMeta(db: DatabaseSync): {
  readonly minReaderVersion: number | null;
  readonly writerVersion: number | null;
} {
  const tableRow = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_meta'")
    .get() as { name?: string } | undefined;
  if (tableRow?.name !== "schema_meta") {
    return { minReaderVersion: null, writerVersion: null };
  }

  const readKey = (key: string): number | null => {
    const row = db
      .prepare("SELECT value FROM schema_meta WHERE key = ?")
      .get(key) as { value?: unknown } | undefined;
    if (row === undefined) return null;
    return parseStrictPositiveInt(row.value, key);
  };

  return {
    minReaderVersion: readKey("min_reader_version"),
    writerVersion: readKey("writer_version"),
  };
}

function applyHardenedPragmas(db: DatabaseSync): string {
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA secure_delete = ON;");
  db.exec("PRAGMA mmap_size = 0;");
  db.exec("PRAGMA trusted_schema = OFF;");
  db.exec("PRAGMA journal_size_limit = 67108864;");
  let journalMode = "wal";
  try {
    const row = db.prepare("PRAGMA journal_mode = WAL;").get() as { journal_mode?: string } | undefined;
    journalMode = String(row?.journal_mode ?? "wal").toLowerCase();
  } catch {
    db.exec("PRAGMA journal_mode = TRUNCATE;");
    journalMode = "truncate";
  }
  return journalMode;
}

/**
 * Runs PRAGMA quick_check(1) AFTER busy_timeout is armed.
 * Returns false ONLY on confirmed SQLite corruption (SQLITE_CORRUPT / SQLITE_NOTADB or non-"ok" verdict).
 * Propagates SQLITE_BUSY / SQLITE_LOCKED / IO errors so healthy locked DBs are NEVER quarantined.
 */
function verifyIntegrityOrDetectCorruption(db: DatabaseSync): boolean {
  try {
    const row = db.prepare("PRAGMA quick_check(1);").get() as Record<string, unknown> | undefined;
    const verdict = row === undefined ? "" : String(Object.values(row)[0] ?? "");
    return verdict.toLowerCase() === "ok";
  } catch (err: unknown) {
    if (isSqliteCorruptionError(err)) {
      return false;
    }
    throw err;
  }
}

function quarantineCorruptDb(dbPath: string): string {
  const dir = dirname(dbPath);
  const name = basename(dbPath);
  const quarantineDir = join(dir, `quarantine-${String(Date.now())}`);
  mkdirSync(quarantineDir, { recursive: true });
  const quarantinedMain = join(quarantineDir, name);
  for (const suffix of ["", "-wal", "-shm"]) {
    const candidate = `${dbPath}${suffix}`;
    if (existsSync(candidate)) {
      renameSync(candidate, join(quarantineDir, `${name}${suffix}`));
    }
  }
  return quarantinedMain;
}

function assertDbPathSafe(dbPath: string): boolean {
  assertNoSymlinkPath(dbPath);
  assertNoSymlinkPath(`${dbPath}-wal`);
  assertNoSymlinkPath(`${dbPath}-shm`);
  try {
    const st = lstatSync(dbPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Refusing symlinked or non-regular SQLite path: ${dbPath}`);
    }
    return true;
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
      return false;
    }
    throw err;
  }
}

/**
 * Band 1 (storage): Only module in the repository allowed to import `node:sqlite` (enforced by guard.ts F2).
 * Supports read-before-mutate (minReaderVersion, writerVersion) downgrade safety, busy-safe integrity checks,
 * symlink rejection, and lossless quarantine-<ts>/ recovery on genuine corruption.
 * NEVER imports Band 2 (`telemetry/`).
 */
export class HardenedSqliteStore {
  private readonly db: DatabaseSync;
  public readonly openReport: SqliteOpenReport;

  private constructor(db: DatabaseSync, openReport: SqliteOpenReport) {
    this.db = db;
    this.openReport = openReport;
  }

  public static open(dbPath: string, options?: SqliteOpenOptions): HardenedSqliteStore {
    const readerVersion = options?.readerVersion ?? 1;
    const writerVersion = options?.writerVersion ?? 1;
    const minReaderVersion = options?.minReaderVersion ?? 1;

    if (
      !Number.isSafeInteger(readerVersion) ||
      readerVersion < 1 ||
      !Number.isSafeInteger(writerVersion) ||
      writerVersion < 1 ||
      !Number.isSafeInteger(minReaderVersion) ||
      minReaderVersion < 1
    ) {
      throw new Error("SQLite schema version options must be positive safe integers");
    }

    const existed = assertDbPathSafe(dbPath);
    mkdirSync(dirname(dbPath), { recursive: true });

    let quarantinedFromPath: string | null = null;
    let db: DatabaseSync | null = null;

    try {
      db = new DatabaseSync(dbPath);
      // Arm busy_timeout BEFORE quick_check(1) so transient locks wait instead of misclassifying as corrupt.
      db.exec("PRAGMA busy_timeout = 5000;");
      if (!verifyIntegrityOrDetectCorruption(db)) {
        db.close();
        db = null;
        quarantinedFromPath = quarantineCorruptDb(dbPath);
        db = new DatabaseSync(dbPath);
        db.exec("PRAGMA busy_timeout = 5000;");
      }
    } catch (err: unknown) {
      if (db !== null) {
        try {
          db.close();
        } catch {
          // Ignore secondary close error.
        }
        db = null;
      }
      if (isSqliteCorruptionError(err)) {
        quarantinedFromPath = quarantineCorruptDb(dbPath);
        db = new DatabaseSync(dbPath);
        db.exec("PRAGMA busy_timeout = 5000;");
      } else {
        throw err;
      }
    }

    // Check schema_meta BEFORE mutating journal_mode or executing any CREATE TABLE DDL,
    // leaving future/incompatible/malformed databases byte-identical on refusal.
    let existingMinReader: number | null = null;
    let existingWriter: number | null = null;
    if (existed && quarantinedFromPath === null) {
      try {
        const existingMeta = readExistingSchemaMeta(db);
        existingMinReader = existingMeta.minReaderVersion;
        existingWriter = existingMeta.writerVersion;
        if (existingMinReader !== null && readerVersion < existingMinReader) {
          throw new IncompatibleSqliteSchemaError(readerVersion, existingMinReader);
        }
      } catch (err: unknown) {
        db.close();
        throw err;
      }
    }

    const journalMode = applyHardenedPragmas(db);
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS outbox_entries (
        outbox_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        phase TEXT NOT NULL,
        job_state TEXT NOT NULL,
        upload_id TEXT,
        bind_request_id TEXT NOT NULL,
        expected_revision TEXT NOT NULL,
        local_artifact_retained INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS canvas_drafts (
        draft_id TEXT PRIMARY KEY,
        revision INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS telemetry_outbox (
        event_id TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL
      );
    `);

    const effectiveMinReader = Math.max(existingMinReader ?? minReaderVersion, minReaderVersion);
    const effectiveWriter = Math.max(existingWriter ?? writerVersion, writerVersion);

    db.prepare(
      `INSERT INTO schema_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run("min_reader_version", String(effectiveMinReader));
    db.prepare(
      `INSERT INTO schema_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run("writer_version", String(effectiveWriter));

    // Additive forward-compatible column for writerVersion >= 2 (v(prev) v1 reader safely ignores it).
    if (writerVersion >= 2) {
      const cols = db.prepare("PRAGMA table_info(canvas_drafts);").all() as { name?: string }[];
      if (!cols.some((col) => col.name === "metadata_json")) {
        db.exec("ALTER TABLE canvas_drafts ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';");
      }
    }

    return new HardenedSqliteStore(db, {
      dbPath,
      journalMode,
      quarantinedFromPath,
      minReaderVersion: effectiveMinReader,
      writerVersion: effectiveWriter,
    });
  }

  public upsertOutbox(entry: OutboxEntry, nowMs: number = Date.now()): void {
    const existing = this.db
      .prepare("SELECT account_id FROM outbox_entries WHERE outbox_id = ?")
      .get(entry.outboxId) as { account_id?: string } | undefined;
    if (existing !== undefined && existing.account_id !== entry.accountId) {
      throw new Error(
        `Refusing cross-account outbox overwrite for '${entry.outboxId}'`,
      );
    }

    this.db
      .prepare(
        `INSERT INTO outbox_entries (
           outbox_id, account_id, phase, job_state, upload_id,
           bind_request_id, expected_revision, local_artifact_retained, updated_at_ms
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(outbox_id) DO UPDATE SET
           phase = excluded.phase,
           job_state = excluded.job_state,
           upload_id = excluded.upload_id,
           bind_request_id = excluded.bind_request_id,
           expected_revision = excluded.expected_revision,
           local_artifact_retained = excluded.local_artifact_retained,
           updated_at_ms = excluded.updated_at_ms`,
      )
      .run(
        entry.outboxId,
        entry.accountId,
        entry.phase,
        entry.jobState,
        entry.uploadId,
        entry.bindRequestId,
        entry.expectedRevision,
        entry.localArtifactRetained ? 1 : 0,
        nowMs,
      );
  }

  public getOutbox(outboxId: string): OutboxEntry | null {
    const row = this.db
      .prepare(
        `SELECT outbox_id, account_id, phase, job_state, upload_id,
                bind_request_id, expected_revision, local_artifact_retained
         FROM outbox_entries WHERE outbox_id = ?`,
      )
      .get(outboxId) as Record<string, unknown> | undefined;
    if (row === undefined) return null;
    return {
      outboxId: String(row["outbox_id"]),
      accountId: String(row["account_id"]),
      phase: String(row["phase"]) as OutboxEntry["phase"],
      jobState: String(row["job_state"]) as OutboxEntry["jobState"],
      uploadId: row["upload_id"] === null ? null : String(row["upload_id"]),
      bindRequestId: String(row["bind_request_id"]),
      expectedRevision: String(row["expected_revision"]),
      localArtifactRetained: Number(row["local_artifact_retained"]) === 1,
    };
  }

  public saveDraft(record: PersistedDraftRecord): void {
    this.db
      .prepare(
        `INSERT INTO canvas_drafts (draft_id, revision, payload_json, updated_at_ms)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(draft_id) DO UPDATE SET
           revision = CASE WHEN excluded.revision >= canvas_drafts.revision THEN excluded.revision ELSE canvas_drafts.revision END,
           payload_json = CASE WHEN excluded.revision >= canvas_drafts.revision THEN excluded.payload_json ELSE canvas_drafts.payload_json END,
           updated_at_ms = CASE WHEN excluded.revision >= canvas_drafts.revision THEN MAX(excluded.updated_at_ms, canvas_drafts.updated_at_ms) ELSE canvas_drafts.updated_at_ms END`,
      )
      .run(record.draftId, record.revision, record.payloadJson, record.updatedAtMs);
  }

  public getDraft(draftId: string): PersistedDraftRecord | null {
    const row = this.db
      .prepare(
        `SELECT draft_id, revision, payload_json, updated_at_ms FROM canvas_drafts WHERE draft_id = ?`,
      )
      .get(draftId) as Record<string, unknown> | undefined;
    if (row === undefined) return null;
    return {
      draftId: String(row["draft_id"]),
      revision: Number(row["revision"]),
      payloadJson: String(row["payload_json"]),
      updatedAtMs: Number(row["updated_at_ms"]),
    };
  }

  public enqueueTelemetryEvent(eventId: string, payloadJson: string, createdAtMs: number = Date.now()): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO telemetry_outbox (event_id, payload_json, created_at_ms) VALUES (?, ?, ?)`,
      )
      .run(eventId, payloadJson, createdAtMs);
  }

  public countTelemetryEvents(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS cnt FROM telemetry_outbox").get() as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  public checkpointWal(): { readonly busy: number; readonly log: number; readonly checkpointed: number } {
    const row = this.db.prepare("PRAGMA wal_checkpoint(TRUNCATE);").get() as Record<string, unknown> | undefined;
    return {
      busy: Number(row?.["busy"] ?? 0),
      log: Number(row?.["log"] ?? 0),
      checkpointed: Number(row?.["checkpointed"] ?? 0),
    };
  }

  public queryPragma(name: "journal_mode" | "secure_delete" | "mmap_size" | "trusted_schema" | "busy_timeout"): string {
    const row = this.db.prepare(`PRAGMA ${name};`).get() as Record<string, unknown> | undefined;
    return row === undefined ? "" : String(Object.values(row)[0] ?? "");
  }

  public close(): void {
    this.db.close();
  }
}
