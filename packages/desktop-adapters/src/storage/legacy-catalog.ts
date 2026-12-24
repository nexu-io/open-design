import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface LegacyProject {
  readonly id: string;
  readonly name: string;
  readonly external: boolean;
}

export function validProjectId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(id) && !id.endsWith(".") &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(id);
}

// SQLite may initialize -shm even on a read-only WAL connection. Only give
// SQLite a private, checkpointed copy. Never run the old daemon's migrations.
export function readLegacyCatalog(snapshot: Buffer, scratch: string): LegacyProject[] {
  const dir = mkdtempSync(join(scratch, "od-catalog-"));
  try {
    const file = join(dir, "app.sqlite");
    writeFileSync(file, snapshot, { flag: "wx", mode: 0o600 });
    const db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
    try {
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY");
      if (db.prepare("PRAGMA user_version").get()?.user_version !== 0 ||
          db.prepare("PRAGMA quick_check(1)").get()?.quick_check !== "ok" ||
          db.prepare("SELECT type FROM pragma_table_list WHERE schema='main' AND name='projects'").get()?.type !== "table") {
        throw new Error("Invalid catalog");
      }
      const projects: LegacyProject[] = [];
      const rows = db.prepare("SELECT id, name, metadata_json, created_at, updated_at FROM projects LIMIT 1001");
      for (const row of rows.iterate()) {
        const { id, name, metadata_json: metadata } = row;
        if (projects.length >= 1000 || !validProjectId(id) ||
            typeof name !== "string" || !name.trim() || name.length > 1024 ||
            (metadata !== null && typeof metadata !== "string")) throw new Error("Invalid project");
        const info = metadata === null ? {} : JSON.parse(metadata);
        if (!info || typeof info !== "object" || Array.isArray(info)) throw new Error("Invalid metadata");
        projects.push({ id, name, external: info.baseDir != null && info.baseDir !== "" });
      }
      if (new Set(projects.map(p => p.id.toLowerCase())).size !== projects.length) throw new Error("Duplicate id");
      return projects;
    } finally {
      db.close();
    }
  } catch {
    throw new Error("Invalid or unsupported legacy catalog");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
