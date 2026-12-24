import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

export type LegacyErrorCode =
  | "UNSUPPORTED_VERSION"
  | "UNKNOWN_NAMESPACE"
  | "UNSAFE_PATH"
  | "SIZE_LIMIT"
  | "ENTRY_LIMIT"
  | "DEPTH_LIMIT"
  | "PATH_CONFLICT"
  | "LEGACY_CLIENT_ACTIVE"
  | "DISK_FULL"
  | "TEMP_IO_ERROR"
  | "CORRUPT_CATALOG"
  | "UNSUPPORTED_SCHEMA"
  | "UNAVAILABLE_PROJECT"
  | "PROJECT_FOLDER_MISSING"
  | "INVALID_PACKAGE";

export class LegacyAdapterError extends Error {
  readonly code: LegacyErrorCode;

  constructor(code: LegacyErrorCode, message: string) {
    super(message);
    this.name = "LegacyAdapterError";
    this.code = code;
  }
}

export interface LegacyProject {
  readonly id: string;
  readonly name: string;
  readonly external: boolean;
}

export type SkippedLegacyReason =
  | "invalid_id"
  | "invalid_name"
  | "invalid_metadata"
  | "invalid_timestamps"
  | "duplicate_id"
  | "project_limit_exceeded";

export interface SkippedLegacyProject {
  readonly rowIndex: number;
  readonly reason: SkippedLegacyReason;
}

export interface LegacyCatalogSnapshot {
  readonly main: Buffer;
  readonly wal: Buffer | null;
  readonly journal: Buffer | null;
}

export interface LegacyCatalogResult {
  readonly projects: readonly LegacyProject[];
  readonly skipped: readonly SkippedLegacyProject[];
}

export const WINDOWS_RESERVED_DEVICE_RE: RegExp =
  /^(con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(\.|$)/i;

export const UNSAFE_TEXT_CHARS_RE: RegExp =
  /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufffd]/;

const MAX_PROJECTS = 1000;
const MAX_SCAN_ROWS = 100_000;

const WAL_MAGIC_LE = Buffer.from([0x37, 0x7f, 0x06, 0x82]);
const WAL_MAGIC_BE = Buffer.from([0x37, 0x7f, 0x06, 0x83]);
const JOURNAL_MAGIC = Buffer.from([0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7]);

export function validProjectId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    /^[A-Za-z0-9._-]{1,128}$/.test(id) &&
    !id.startsWith(".") &&
    !id.endsWith(".") &&
    !WINDOWS_RESERVED_DEVICE_RE.test(id)
  );
}

export function classifyFsError(err: unknown, context: string): LegacyAdapterError | null {
  if (err instanceof LegacyAdapterError) return err;
  const errno =
    err && typeof err === "object" && "code" in err ? (err as { code?: unknown }).code : undefined;
  const errcode =
    err && typeof err === "object" && "errcode" in err
      ? (err as { errcode?: unknown }).errcode
      : undefined;
  const msg = err instanceof Error ? err.message : String(err);

  if (
    errno === "ENOSPC" ||
    errno === "EDQUOT" ||
    errcode === 13 ||
    /database or disk is full|ENOSPC/i.test(msg)
  ) {
    return new LegacyAdapterError("DISK_FULL", `Disk full while ${context} (ENOSPC)`);
  }
  if (
    errno === "EACCES" ||
    errno === "EPERM" ||
    errno === "EROFS" ||
    errno === "EMFILE" ||
    errno === "ENFILE" ||
    errno === "EIO"
  ) {
    return new LegacyAdapterError("TEMP_IO_ERROR", `Storage I/O error while ${context} (${String(errno)})`);
  }
  return null;
}

function hasValidWalHeader(wal: Buffer): boolean {
  if (wal.length < 32) return false;
  const head = wal.subarray(0, 4);
  return head.equals(WAL_MAGIC_LE) || head.equals(WAL_MAGIC_BE);
}

function hasValidJournalHeader(journal: Buffer): boolean {
  if (journal.length < 28) return false;
  return journal.subarray(0, 8).equals(JOURNAL_MAGIC);
}

interface TableInfoRow {
  readonly name?: unknown;
  readonly type?: unknown;
  readonly pk?: unknown;
}

function validate027ProjectsSchema(db: DatabaseSync): { hasMetadataJson: boolean } {
  const userVersionRow = db.prepare("PRAGMA user_version").get() as { user_version?: unknown } | undefined;
  if (userVersionRow?.user_version !== 0) {
    throw new LegacyAdapterError("UNSUPPORTED_SCHEMA", "Unsupported legacy catalog user_version");
  }

  const integrityRow = db.prepare("PRAGMA integrity_check(1)").get() as
    | { integrity_check?: unknown }
    | undefined;
  if (integrityRow?.integrity_check !== "ok") {
    throw new LegacyAdapterError("CORRUPT_CATALOG", "Corrupt legacy catalog: failed integrity_check");
  }

  const tableRow = db
    .prepare("SELECT type FROM pragma_table_list WHERE schema='main' AND name='projects'")
    .get() as { type?: unknown } | undefined;
  if (tableRow?.type !== "table") {
    throw new LegacyAdapterError("UNSUPPORTED_SCHEMA", "Missing or non-table legacy projects relation");
  }

  const masterRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='projects'")
    .get() as { sql?: unknown } | undefined;
  if (typeof masterRow?.sql !== "string" || /^\s*CREATE\s+VIRTUAL\s+TABLE\b/i.test(masterRow.sql)) {
    throw new LegacyAdapterError("UNSUPPORTED_SCHEMA", "Unsupported virtual projects table");
  }

  const cols = db.prepare("PRAGMA table_info(projects)").all() as TableInfoRow[];
  const byName = new Map<string, { type: string; pk: number }>();
  for (const col of cols) {
    if (typeof col.name === "string") {
      byName.set(col.name, {
        type: typeof col.type === "string" ? col.type.trim().toUpperCase() : "",
        pk: typeof col.pk === "number" ? col.pk : 0,
      });
    }
  }

  const requiredColumns: readonly { name: string; expectedType: "TEXT" | "INTEGER"; requirePk?: boolean }[] = [
    { name: "id", expectedType: "TEXT", requirePk: true },
    { name: "name", expectedType: "TEXT" },
    { name: "skill_id", expectedType: "TEXT" },
    { name: "design_system_id", expectedType: "TEXT" },
    { name: "pending_prompt", expectedType: "TEXT" },
    { name: "created_at", expectedType: "INTEGER" },
    { name: "updated_at", expectedType: "INTEGER" },
  ];

  for (const req of requiredColumns) {
    const col = byName.get(req.name);
    if (!col || col.type !== req.expectedType || (req.requirePk && col.pk !== 1)) {
      throw new LegacyAdapterError("UNSUPPORTED_SCHEMA", "Unsupported legacy projects schema");
    }
  }

  const metadataCol = byName.get("metadata_json");
  if (metadataCol !== undefined && metadataCol.type !== "TEXT") {
    throw new LegacyAdapterError("UNSUPPORTED_SCHEMA", "Unsupported legacy metadata_json column type");
  }

  return { hasMetadataJson: metadataCol !== undefined };
}

function openReadOnlyImmutable(file: string): DatabaseSync {
  const db = new DatabaseSync(`${pathToFileURL(file).href}?immutable=1`, {
    readOnly: true,
    allowExtension: false,
  });
  db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY");
  return db;
}

/**
 * Band 1 (`storage/` — sole `node:sqlite` chokepoint):
 * Writes snapshot bytes (main DB + optional non-empty WAL/journal, NEVER `-shm`)
 * into a private 0700 temp directory, optionally verifies source stability via
 * `afterCopyVerify`, recovers WAL/journal strictly on the private copy if needed,
 * reopens the copy read-only (`?immutable=1` + `PRAGMA query_only=ON`), runs
 * `PRAGMA integrity_check(1)` and 0.27.x schema verification, and isolates
 * malformed project rows instead of poisoning the whole catalog.
 */
export function readLegacyCatalog(
  snapshot: LegacyCatalogSnapshot,
  scratch: string,
  afterCopyVerify?: () => void,
): LegacyCatalogResult {
  if (
    snapshot.main.length < 100 ||
    snapshot.main.toString("latin1", 0, 16) !== "SQLite format 3\0"
  ) {
    throw new LegacyAdapterError("CORRUPT_CATALOG", "Invalid legacy SQLite database header");
  }

  const hasWal = snapshot.wal !== null && snapshot.wal.length > 0;
  const hasJournal = snapshot.journal !== null && snapshot.journal.length > 0;
  if (hasWal && !hasValidWalHeader(snapshot.wal!)) {
    throw new LegacyAdapterError("CORRUPT_CATALOG", "Corrupt legacy WAL sidecar header");
  }
  if (hasJournal && !hasValidJournalHeader(snapshot.journal!)) {
    throw new LegacyAdapterError("CORRUPT_CATALOG", "Corrupt legacy rollback journal header");
  }

  let dir: string | null = null;
  try {
    dir = mkdtempSync(join(scratch, "od-catalog-"));
    try {
      chmodSync(dir, 0o700);
    } catch {
      // Best-effort on platforms where chmod semantics differ.
    }

    const file = join(dir, "app.sqlite");
    writeFileSync(file, snapshot.main, { flag: "wx", mode: 0o600 });
    if (hasWal) {
      writeFileSync(file + "-wal", snapshot.wal!, { flag: "wx", mode: 0o600 });
    }
    if (hasJournal) {
      writeFileSync(file + "-journal", snapshot.journal!, { flag: "wx", mode: 0o600 });
    }

    if (afterCopyVerify !== undefined) {
      try {
        afterCopyVerify();
      } catch (verifyErr) {
        if (verifyErr instanceof LegacyAdapterError) throw verifyErr;
        const classified = classifyFsError(verifyErr, "verifying legacy catalog stability");
        if (classified !== null) throw classified;
        throw new LegacyAdapterError(
          "LEGACY_CLIENT_ACTIVE",
          "Legacy database changed during copy; 请先退出旧客户端",
        );
      }
    }

    if (hasWal || hasJournal) {
      const recoveryDb = new DatabaseSync(file, { readOnly: false, allowExtension: false });
      try {
        recoveryDb.exec("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY");
        if (hasWal) {
          recoveryDb.exec("PRAGMA wal_checkpoint(TRUNCATE)");
        } else {
          recoveryDb.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get();
        }
      } finally {
        recoveryDb.close();
      }
      rmSync(file + "-wal", { force: true });
      rmSync(file + "-shm", { force: true });
      rmSync(file + "-journal", { force: true });
    }

    const db = openReadOnlyImmutable(file);
    try {
      const { hasMetadataJson } = validate027ProjectsSchema(db);
      const sql = hasMetadataJson
        ? "SELECT id, name, metadata_json, created_at, updated_at FROM projects"
        : "SELECT id, name, NULL AS metadata_json, created_at, updated_at FROM projects";
      const stmt = db.prepare(sql);

      const candidates: { rowIndex: number; project: LegacyProject }[] = [];
      const skipped: SkippedLegacyProject[] = [];
      let rowIndex = 0;
      let limitRecorded = false;

      for (const rawRow of stmt.iterate()) {
        rowIndex += 1;
        if (rowIndex > MAX_SCAN_ROWS) {
          if (!limitRecorded) {
            skipped.push({ rowIndex, reason: "project_limit_exceeded" });
            limitRecorded = true;
          }
          break;
        }
        const row = rawRow as Record<string, unknown>;
        const id = row["id"];
        const name = row["name"];
        const metadata = row["metadata_json"];
        const createdAt = row["created_at"];
        const updatedAt = row["updated_at"];

        if (!validProjectId(id)) {
          skipped.push({ rowIndex, reason: "invalid_id" });
          continue;
        }
        if (
          typeof name !== "string" ||
          !name.trim() ||
          name.length > 1024 ||
          UNSAFE_TEXT_CHARS_RE.test(name)
        ) {
          skipped.push({ rowIndex, reason: "invalid_name" });
          continue;
        }
        if (
          typeof createdAt !== "number" ||
          !Number.isSafeInteger(createdAt) ||
          typeof updatedAt !== "number" ||
          !Number.isSafeInteger(updatedAt)
        ) {
          skipped.push({ rowIndex, reason: "invalid_timestamps" });
          continue;
        }
        if (metadata !== null && metadata !== undefined && typeof metadata !== "string") {
          skipped.push({ rowIndex, reason: "invalid_metadata" });
          continue;
        }

        let external = false;
        if (typeof metadata === "string") {
          try {
            const parsed: unknown = JSON.parse(metadata);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
              skipped.push({ rowIndex, reason: "invalid_metadata" });
              continue;
            }
            const baseDir = (parsed as Record<string, unknown>)["baseDir"];
            external = baseDir != null && baseDir !== "";
          } catch {
            skipped.push({ rowIndex, reason: "invalid_metadata" });
            continue;
          }
        }

        if (candidates.length >= MAX_PROJECTS) {
          if (!limitRecorded) {
            skipped.push({ rowIndex, reason: "project_limit_exceeded" });
            limitRecorded = true;
          }
          continue;
        }

        candidates.push({ rowIndex, project: { id, name, external } });
      }

      const idCounts = new Map<string, number>();
      for (const item of candidates) {
        const key = item.project.id.toLowerCase();
        idCounts.set(key, (idCounts.get(key) ?? 0) + 1);
      }

      const projects: LegacyProject[] = [];
      for (const item of candidates) {
        if ((idCounts.get(item.project.id.toLowerCase()) ?? 0) > 1) {
          skipped.push({ rowIndex: item.rowIndex, reason: "duplicate_id" });
          continue;
        }
        projects.push(item.project);
      }

      return { projects, skipped };
    } finally {
      db.close();
    }
  } catch (err) {
    if (err instanceof LegacyAdapterError) throw err;
    const classified = classifyFsError(err, "reading legacy catalog");
    if (classified !== null) throw classified;
    throw new LegacyAdapterError("CORRUPT_CATALOG", "Invalid or unsupported legacy catalog");
  } finally {
    if (dir !== null) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
