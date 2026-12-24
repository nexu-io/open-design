import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { OutboxEntry } from "@open-design/desktop-core";
import { assertNoSymlinkPath } from "../os-security/handle-guard.js";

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

export class SqliteRecoveryRequiredError extends Error {
  public readonly dbPath: string;

  public constructor(dbPath: string, detail = "Empty or missing main database with non-empty WAL") {
    super(`SQLite recovery required for ${dbPath}: ${detail}`);
    this.name = "SqliteRecoveryRequiredError";
    this.dbPath = dbPath;
  }
}

const CANONICAL_POSITIVE_INT_RE = /^[1-9]\d*$/;
const SQLITE_CORRUPT = 11;
const SQLITE_NOTADB = 26;
const DEFAULT_BUSY_TIMEOUT_MS = 5_000;

interface InspectedDbFiles {
  readonly mainSize: number | null;
  readonly walSize: number | null;
  readonly shmExists: boolean;
}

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

function readAndValidateExistingSchemaMeta(
  db: DatabaseSync,
  readerVersion: number,
): {
  readonly minReaderVersion: number | null;
  readonly writerVersion: number | null;
} {
  const tableRow = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_meta'")
    .get() as { name?: string } | undefined;

  if (tableRow?.name !== "schema_meta") {
    const anyUserTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1")
      .get() as { name?: string } | undefined;
    if (anyUserTable?.name !== undefined) {
      throw new Error("Missing SQLite schema_meta version table on existing database");
    }
    return { minReaderVersion: null, writerVersion: null };
  }

  const readRequiredKey = (key: string): number => {
    const row = db
      .prepare("SELECT value FROM schema_meta WHERE key = ?")
      .get(key) as { value?: unknown } | undefined;
    if (row === undefined) {
      throw new Error(`Incomplete SQLite schema_meta: missing required version key '${key}'`);
    }
    return parseStrictPositiveInt(row.value, key);
  };

  const minReaderVersion = readRequiredKey("min_reader_version");
  if (readerVersion < minReaderVersion) {
    throw new IncompatibleSqliteSchemaError(readerVersion, minReaderVersion);
  }
  const writerVersion = readRequiredKey("writer_version");

  return { minReaderVersion, writerVersion };
}

function applyConnectionPragmas(db: DatabaseSync): void {
  db.exec(`PRAGMA busy_timeout = ${String(DEFAULT_BUSY_TIMEOUT_MS)};`);
  db.exec("PRAGMA secure_delete = ON;");
  db.exec("PRAGMA mmap_size = 0;");
  db.exec("PRAGMA trusted_schema = OFF;");
  db.exec("PRAGMA journal_size_limit = 67108864;");
}

function ensureWalJournalMode(db: DatabaseSync): string {
  const currentRow = db.prepare("PRAGMA journal_mode;").get() as { journal_mode?: string } | undefined;
  const currentMode = String(currentRow?.journal_mode ?? "").toLowerCase();
  if (currentMode === "wal") {
    return "wal";
  }
  try {
    const row = db.prepare("PRAGMA journal_mode = WAL;").get() as { journal_mode?: string } | undefined;
    return String(row?.journal_mode ?? "wal").toLowerCase();
  } catch {
    db.exec("PRAGMA journal_mode = TRUNCATE;");
    return "truncate";
  }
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
  assertNoSymlinkPath(dbPath);
  assertNoSymlinkPath(`${dbPath}-wal`);
  assertNoSymlinkPath(`${dbPath}-shm`);
  const dir = dirname(dbPath);
  const name = basename(dbPath);
  const quarantineDir = join(dir, `quarantine-${String(Date.now())}-${randomBytes(4).toString("hex")}`);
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

function statRegularOrNull(filePath: string): number | null {
  try {
    const st = lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Refusing symlinked or non-regular SQLite path: ${filePath}`);
    }
    return st.size;
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

function inspectDbFiles(dbPath: string): InspectedDbFiles {
  assertNoSymlinkPath(dbPath);
  assertNoSymlinkPath(`${dbPath}-wal`);
  assertNoSymlinkPath(`${dbPath}-shm`);
  const mainSize = statRegularOrNull(dbPath);
  const walSize = statRegularOrNull(`${dbPath}-wal`);
  const shmSize = statRegularOrNull(`${dbPath}-shm`);
  return {
    mainSize,
    walSize,
    shmExists: shmSize !== null,
  };
}

/**
 * Preflights an existing non-empty database strictly read-only without mutating main, -wal, or -shm.
 * When -wal or -shm is present, probes via a disposable directory (hardlink with copy fallback) so
 * SQLite's WAL-index recovery never mutates the original -shm or checkpoints the original -wal.
 */
function preflightExistingDb(
  dbPath: string,
  files: InspectedDbFiles,
  readerVersion: number,
): "ok" | "corrupt" {
  let probeDir: string | null = null;
  let targetPath = dbPath;

  if (files.walSize !== null || files.shmExists) {
    try {
      probeDir = mkdtempSync(join(dirname(dbPath), ".od-sqlite-probe-"));
      targetPath = join(probeDir, basename(dbPath));
      linkSync(dbPath, targetPath);
      if (files.walSize !== null) {
        linkSync(`${dbPath}-wal`, `${targetPath}-wal`);
      }
    } catch {
      if (probeDir !== null) {
        try {
          rmSync(probeDir, { recursive: true, force: true });
        } catch {
          // Ignore cleanup failure before fallback.
        }
      }
      probeDir = mkdtempSync(join(tmpdir(), "od-sqlite-probe-"));
      targetPath = join(probeDir, basename(dbPath));
      copyFileSync(dbPath, targetPath);
      if (files.walSize !== null) {
        copyFileSync(`${dbPath}-wal`, `${targetPath}-wal`);
      }
    }
  }

  let roDb: DatabaseSync | null = null;
  try {
    roDb = new DatabaseSync(targetPath, { readOnly: true, timeout: DEFAULT_BUSY_TIMEOUT_MS });
    roDb.exec(`PRAGMA busy_timeout = ${String(DEFAULT_BUSY_TIMEOUT_MS)};`);
    if (!verifyIntegrityOrDetectCorruption(roDb)) {
      return "corrupt";
    }
    readAndValidateExistingSchemaMeta(roDb, readerVersion);
    return "ok";
  } catch (err: unknown) {
    if (isSqliteCorruptionError(err)) {
      return "corrupt";
    }
    throw err;
  } finally {
    if (roDb !== null) {
      try {
        roDb.close();
      } catch {
        // Ignore secondary close error.
      }
    }
    if (probeDir !== null) {
      try {
        rmSync(probeDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of disposable probe directory.
      }
    }
  }
}

/**
 * Band 1 (storage): Only module in the repository allowed to import `node:sqlite` (enforced by guard.ts F2).
 * Supports read-only zero-mutation preflight, transactional (minReaderVersion, writerVersion) downgrade safety,
 * empty-main+WAL recovery protection, busy-safe integrity checks, symlink rejection, and lossless quarantine-<ts>/.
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

    const files = inspectDbFiles(dbPath);
    if ((files.mainSize === null || files.mainSize === 0) && files.walSize !== null && files.walSize > 0) {
      throw new SqliteRecoveryRequiredError(dbPath);
    }

    let quarantinedFromPath: string | null = null;
    if (files.mainSize !== null && files.mainSize > 0) {
      const verdict = preflightExistingDb(dbPath, files, readerVersion);
      if (verdict === "corrupt") {
        quarantinedFromPath = quarantineCorruptDb(dbPath);
      }
    }

    mkdirSync(dirname(dbPath), { recursive: true });

    const isFreshDb = files.mainSize === null || files.mainSize === 0 || quarantinedFromPath !== null;
    const db = new DatabaseSync(dbPath, { timeout: DEFAULT_BUSY_TIMEOUT_MS });
    let inTransaction = false;
    try {
      applyConnectionPragmas(db);
      let journalMode = isFreshDb ? ensureWalJournalMode(db) : "";

      // Acquire write lock before re-reading versions, migrating, and writing schema_meta atomically.
      db.exec("BEGIN IMMEDIATE;");
      inTransaction = true;

      const existingMeta = readAndValidateExistingSchemaMeta(db, readerVersion);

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

      // Additive forward-compatible column for writerVersion >= 2 (v(prev) v1 reader safely ignores it).
      if (writerVersion >= 2) {
        const cols = db.prepare("PRAGMA table_info(canvas_drafts);").all() as { name?: string }[];
        if (!cols.some((col) => col.name === "metadata_json")) {
          db.exec("ALTER TABLE canvas_drafts ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';");
        }
      }

      const effectiveMinReader = Math.max(existingMeta.minReaderVersion ?? minReaderVersion, minReaderVersion);
      const effectiveWriter = Math.max(existingMeta.writerVersion ?? writerVersion, writerVersion);

      db.prepare(
        `INSERT INTO schema_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      ).run("min_reader_version", String(effectiveMinReader));
      db.prepare(
        `INSERT INTO schema_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      ).run("writer_version", String(effectiveWriter));

      db.exec("COMMIT;");
      inTransaction = false;

      if (!isFreshDb) {
        journalMode = ensureWalJournalMode(db);
      }

      return new HardenedSqliteStore(db, {
        dbPath,
        journalMode,
        quarantinedFromPath,
        minReaderVersion: effectiveMinReader,
        writerVersion: effectiveWriter,
      });
    } catch (err: unknown) {
      if (inTransaction) {
        try {
          db.exec("ROLLBACK;");
        } catch {
          // Ignore secondary rollback error.
        }
      }
      try {
        db.close();
      } catch {
        // Ignore secondary close error.
      }
      throw err;
    }
  }

  public upsertOutbox(entry: OutboxEntry, expectedRowVersion: number, nowMs: number = Date.now()): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const old = this.getOutbox(entry.outboxId);
      if (old && old.accountId !== entry.accountId) throw new Error("Outbox account mismatch");
      if (!Number.isSafeInteger(entry.rowVersion) || entry.rowVersion !== expectedRowVersion + 1 ||
          expectedRowVersion !== (old?.rowVersion ?? 0)) {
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

  public checkpointWal(budgetMs?: number): {
    readonly busy: number;
    readonly log: number;
    readonly checkpointed: number;
  } {
    if (budgetMs === undefined) {
      const row = this.db.prepare("PRAGMA wal_checkpoint(TRUNCATE);").get() as Record<string, unknown> | undefined;
      return {
        busy: Number(row?.["busy"] ?? 0),
        log: Number(row?.["log"] ?? 0),
        checkpointed: Number(row?.["checkpointed"] ?? 0),
      };
    }

    const totalBudgetMs = Number.isFinite(budgetMs) ? Math.max(0, Math.floor(budgetMs)) : 0;
    const reserveMs =
      totalBudgetMs <= 50 ? 0 : Math.min(200, Math.max(120, Math.floor(totalBudgetMs * 0.15)));
    const deadlineMs = performance.now() + Math.max(0, totalBudgetMs - reserveMs);

    try {
      let last = { busy: 1, log: 0, checkpointed: 0 };
      while (true) {
        const remainingMs = deadlineMs - performance.now();
        const sliceMs =
          remainingMs <= 0 ? 0 : Math.min(150, Math.max(1, Math.floor(remainingMs / 2)));
        this.db.exec(`PRAGMA busy_timeout = ${String(sliceMs)};`);
        const row = this.db.prepare("PRAGMA wal_checkpoint(TRUNCATE);").get() as Record<string, unknown> | undefined;
        last = {
          busy: Number(row?.["busy"] ?? 0),
          log: Number(row?.["log"] ?? 0),
          checkpointed: Number(row?.["checkpointed"] ?? 0),
        };
        if (last.busy === 0 || sliceMs === 0 || performance.now() >= deadlineMs) {
          return last;
        }
      }
    } finally {
      try {
        this.db.exec(`PRAGMA busy_timeout = ${String(DEFAULT_BUSY_TIMEOUT_MS)};`);
      } catch {
        // Ignore restore error if database is already closed.
      }
    }
  }

  public queryPragma(name: "journal_mode" | "secure_delete" | "mmap_size" | "trusted_schema" | "busy_timeout"): string {
    const row = this.db.prepare(`PRAGMA ${name};`).get() as Record<string, unknown> | undefined;
    return row === undefined ? "" : String(Object.values(row)[0] ?? "");
  }

  public close(): void {
    this.db.close();
  }
}
