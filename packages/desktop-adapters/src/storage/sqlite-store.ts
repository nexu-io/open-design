import { existsSync, mkdirSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { OutboxEntry } from "@open-design/desktop-core";

// Checked under BEGIN IMMEDIATE against the actual row, never effect timestamps.
// Rebinding is a separate edge that requires a newly claimed request ID.
const forwardEdges: Record<OutboxEntry["phase"], readonly OutboxEntry["phase"][]> = {
  EXECUTING: ["INTERRUPTED_RETRYABLE", "VERIFIED_ON_DISK"],
  INTERRUPTED_RETRYABLE: ["EXECUTING", "VERIFIED_ON_DISK"],
  VERIFIED_ON_DISK: ["UPLOADING"],
  UPLOADING: ["UPLOADING", "COMMITTING", "FINALIZING"],
  COMMITTING: ["FINALIZING"],
  FINALIZING: ["BINDING"],
  BINDING: ["SUCCEEDED", "NEEDS_RESOLUTION"],
  SUCCEEDED: [],
  NEEDS_RESOLUTION: [],
};

export class StaleOutboxWriteError extends Error {}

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

function runQuickCheck(db: DatabaseSync): boolean {
  try {
    const row = db.prepare("PRAGMA quick_check(1);").get() as Record<string, unknown> | undefined;
    const verdict = row === undefined ? "" : String(Object.values(row)[0] ?? "");
    return verdict.toLowerCase() === "ok";
  } catch {
    return false;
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

function readMetaNumber(db: DatabaseSync, key: string): number | null {
  const row = db
    .prepare("SELECT value FROM schema_meta WHERE key = ?")
    .get(key) as { value?: string } | undefined;
  if (row?.value === undefined) return null;
  const parsed = Number(row.value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * Band 1 (storage): Only module in the repository allowed to import `node:sqlite` (enforced by guard.ts F2).
 * Supports (minReaderVersion, writerVersion) downgrade safety and lossless quarantine-<ts>/ recovery.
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

    mkdirSync(dirname(dbPath), { recursive: true });
    let quarantinedFromPath: string | null = null;
    let db: DatabaseSync;

    try {
      db = new DatabaseSync(dbPath);
      if (!runQuickCheck(db)) {
        db.close();
        quarantinedFromPath = quarantineCorruptDb(dbPath);
        db = new DatabaseSync(dbPath);
      }
    } catch {
      quarantinedFromPath = quarantineCorruptDb(dbPath);
      db = new DatabaseSync(dbPath);
    }

    const journalMode = applyHardenedPragmas(db);
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS outbox_entries (
        outbox_id TEXT PRIMARY KEY,
        row_version INTEGER NOT NULL DEFAULT 1,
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

    const existingMinReader = readMetaNumber(db, "min_reader_version");
    const existingWriter = readMetaNumber(db, "writer_version");

    if (existingMinReader !== null && readerVersion < existingMinReader) {
      db.close();
      throw new IncompatibleSqliteSchemaError(readerVersion, existingMinReader);
    }

    // Existing rows start at generation one. Zero is reserved for an absent row.
    const outboxColumns = db.prepare("PRAGMA table_info(outbox_entries)").all();
    if (!outboxColumns.some(column => column["name"] === "row_version")) {
      db.exec("ALTER TABLE outbox_entries ADD COLUMN row_version INTEGER NOT NULL DEFAULT 1");
    }

    // Backfill current keys from existing stores without rewriting their job rows.
    db.exec(`
      CREATE TABLE IF NOT EXISTS outbox_bind_requests (
        account_id TEXT NOT NULL, bind_request_id TEXT NOT NULL, outbox_id TEXT NOT NULL,
        PRIMARY KEY(account_id, bind_request_id)
      );
      CREATE INDEX IF NOT EXISTS bind_history ON outbox_bind_requests(account_id, outbox_id);
      INSERT OR IGNORE INTO outbox_bind_requests(account_id, bind_request_id, outbox_id)
        SELECT account_id, bind_request_id, outbox_id FROM outbox_entries;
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

  public upsertOutbox(entry: OutboxEntry, expectedRowVersion: number, nowMs: number = Date.now()): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const old = this.getOutbox(entry.outboxId);
      if (old && old.accountId !== entry.accountId) throw new Error("Outbox account mismatch");
      if (!Number.isSafeInteger(entry.rowVersion) || entry.rowVersion !== expectedRowVersion + 1 ||
          expectedRowVersion !== (old?.rowVersion ?? 0) || (!old && entry.phase !== "EXECUTING")) {
        throw new StaleOutboxWriteError("Stale outbox request cannot overwrite committed progress");
      }
      if (old && old.uploadId !== null && old.uploadId !== entry.uploadId) {
        throw new StaleOutboxWriteError("Cannot overwrite committed upload progress");
      }
      if (old && old.bindRequestId === entry.bindRequestId) {
        if (old.expectedRevision !== entry.expectedRevision) throw new Error("Bind request revision mismatch");
        if (!forwardEdges[old.phase].includes(entry.phase)) {
          throw new StaleOutboxWriteError("Cannot overwrite committed outbox progress");
        }
      } else {
        if (old && (old.phase !== "NEEDS_RESOLUTION" || entry.phase !== "BINDING")) {
          throw new StaleOutboxWriteError("Unexpected bind request change");
        }
        const claimed = this.db.prepare(
          "INSERT OR IGNORE INTO outbox_bind_requests(account_id, bind_request_id, outbox_id) VALUES (?, ?, ?)",
        ).run(entry.accountId, entry.bindRequestId, entry.outboxId);
        if (!claimed.changes) throw new Error("Reused bind request");
      }
      this.writeOutbox(entry, expectedRowVersion, nowMs);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private writeOutbox(entry: OutboxEntry, expectedRowVersion: number, nowMs: number): void {
    const values = [
      entry.phase, entry.jobState, entry.uploadId, entry.bindRequestId, entry.expectedRevision,
      entry.localArtifactRetained ? 1 : 0, nowMs, entry.outboxId, entry.accountId,
    ];
    const result = expectedRowVersion === 0
      ? this.db.prepare(
          `INSERT INTO outbox_entries (
             phase, job_state, upload_id, bind_request_id, expected_revision,
             local_artifact_retained, updated_at_ms, outbox_id, account_id, row_version
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
           ON CONFLICT(outbox_id) DO NOTHING`,
        ).run(...values)
      : this.db.prepare(
          `UPDATE outbox_entries SET
             phase = ?, job_state = ?, upload_id = ?, bind_request_id = ?, expected_revision = ?,
             local_artifact_retained = ?, updated_at_ms = ?, row_version = row_version + 1
           WHERE outbox_id = ? AND account_id = ? AND row_version = ?`,
        ).run(...values, expectedRowVersion);
    if (result.changes !== 1) throw new StaleOutboxWriteError("Stale outbox progress");
  }

  public loadOutbox(accountId: string): readonly OutboxEntry[] {
    const ids = this.db.prepare("SELECT outbox_id FROM outbox_entries WHERE account_id = ?").all(accountId);
    return ids.map(row => this.getOutbox(String(row["outbox_id"]))!);
  }

  public getOutbox(outboxId: string): OutboxEntry | null {
    const row = this.db
      .prepare(
        `SELECT outbox_id, account_id, row_version, phase, job_state, upload_id,
                bind_request_id, expected_revision, local_artifact_retained
         FROM outbox_entries WHERE outbox_id = ?`,
      )
      .get(outboxId) as Record<string, unknown> | undefined;
    if (row === undefined) return null;
    const previousBindRequestIds = this.db.prepare(
      `SELECT bind_request_id FROM outbox_bind_requests
       WHERE account_id = ? AND outbox_id = ? AND bind_request_id <> ? ORDER BY rowid`,
    ).all(String(row["account_id"]), outboxId, String(row["bind_request_id"]))
      .map(prior => String(prior["bind_request_id"]));
    return {
      ...(previousBindRequestIds.length ? { previousBindRequestIds } : {}),
      rowVersion: Number(row["row_version"]),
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
           updated_at_ms = excluded.updated_at_ms`,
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
