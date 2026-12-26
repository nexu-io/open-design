import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, type TestContext } from "node:test";
import {
  LegacyAdapterError,
  openLegacy027,
  verifyOffline,
  writeOfflinePackageAtomic,
} from "@open-design/desktop-adapters";

/**
 * Closed-client 0.27.x recovery & offline export real tests (zero mocks, real disk + node:sqlite).
 * Rehearsal notes:
 * - Synthesizes 0.27.4 directory layout (`<productRoot>/namespaces/<ns>/data/{app.sqlite,projects/<id>}`)
 *   inside private temporary sandboxes only; never reads real user legacy data.
 * - Verifies byte-for-byte zero mutation of original legacy directories (including `-wal`, `-shm`, mtimes).
 * - Failure drills overwrite only a synthetic executable marker in an isolated temp tree; real installer
 *   preflight must block or guide existing 0.27.x installations.
 */

const SCHEMA_027 = `
  PRAGMA journal_mode=WAL;
  CREATE TABLE projects(
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    skill_id TEXT,
    design_system_id TEXT,
    pending_prompt TEXT,
    metadata_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
`;

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function hashTree(rootDir: string): string {
  const h = createHash("sha256");
  const walk = (dir: string, prefix: string): void => {
    const names = readdirSync(dir).sort();
    for (const name of names) {
      const full = join(dir, name);
      const rel = prefix + name;
      const st = lstatSync(full, { bigint: true });
      h.update("ENTRY\0");
      h.update(rel);
      h.update("\0");
      if (st.isSymbolicLink()) {
        h.update("LNK\0");
        h.update(readlinkSync(full));
        h.update("\0");
      } else if (st.isDirectory()) {
        h.update("DIR\0");
        walk(full, rel + "/");
      } else if (st.isFile()) {
        h.update(`FILE\0${String(st.size)}\0${String(st.mtimeNs)}\0`);
        h.update(readFileSync(full));
        h.update("\0");
      } else {
        h.update("OTHER\0");
      }
    }
  };
  walk(rootDir, "");
  return h.digest("hex");
}

function runSql(dbPath: string, sql: string): void {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

function createFixture(t: TestContext, namespace = "release-stable-win") {
  const base = mkdtempSync(join(realpathSync.native(tmpdir()), "旧版 rehearsal "));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const product = join(base, "Open Design");
  const data = join(product, "namespaces", namespace, "data");
  const folder = join(data, "projects", "p.1");
  mkdirSync(join(folder, "子 目录"), { recursive: true });
  const db = join(data, "app.sqlite");
  runSql(
    db,
    `${SCHEMA_027}
     INSERT INTO projects VALUES ('p.1','作品 A',NULL,NULL,'private',NULL,1000,2000),
       ('p-2','Linked',NULL,NULL,NULL,'{"baseDir":"/outside"}',1000,2000);`,
  );
  writeFileSync(join(folder, "子 目录", "图 片.png"), Buffer.from([0, 255, 2]));
  writeFileSync(join(folder, ".env"), "omit-me");
  writeFileSync(join(data, "handoff-receipt.json"), '{"path":"../user-data"}');

  return {
    base,
    product,
    data,
    folder,
    db,
    hash: () => hashTree(data),
    open: () => openLegacy027(product, namespace, "0.27.4"),
  };
}

describe("@open-design/desktop-adapters legacy 0.27.x offline recovery (real disk + node:sqlite)", () => {
  it("accepts Windows directory aliases but rejects ancestor junctions", { skip: process.platform !== "win32" }, t => {
    const f = createFixture(t);
    const before = f.hash();
    const inspect = (path: string) => openLegacy027(path, "release-stable-win", "0.27.4");
    const alias = join(f.base, "OPEN DESIGN");
    const view = inspect(alias);
    assert.equal(view.projects.length, 2);
    const output = join(f.base.toUpperCase(), "export.json");
    writeOfflinePackageAtomic(output, view.exportProject("p.1"));
    assert.ok(existsSync(output));
    const link = join(f.base, "redirect");
    symlinkSync(f.base, link, "junction");
    assert.throws(() => inspect(join(link, "Open Design")), /Unsafe legacy directory/);
    assert.equal(f.hash(), before);
  });

  for (const ns of ["release-stable", "release-stable-intel", "release-stable-win"]) {
    it(`${ns} preserves the synthetic tree across a program replacement and atomic export`, (t) => {
      const f = createFixture(t, ns);
      const win = ns.endsWith("win");
      const install = win
        ? join(f.base, "Programs", "Open Design")
        : join(f.base, "Applications", "Open Design.app", "Contents", "MacOS");
      mkdirSync(install, { recursive: true });
      const program = join(install, win ? "Open Design.exe" : "Open Design");
      const staged = join(f.base, "staged");
      writeFileSync(staged, "1.0.0");
      writeFileSync(program, "0.27.4");

      const before = f.hash();
      const view = f.open();
      assert.deepEqual(
        view.projects.map((p) => p.name),
        ["作品 A", "Linked"],
      );
      assert.equal(view.skipped.length, 0);
      assert.throws(() => view.exportProject("p-2"), /Unavailable/);

      const pkg = view.exportProject("p.1");
      const output = join(f.base, "离线 包.json");
      writeOfflinePackageAtomic(output, pkg);
      assert.equal(verifyOffline(readFileSync(output), pkg.sha256), true);

      const files = JSON.parse(pkg.bytes.toString("utf8")).files as {
        path: string;
        base64: string;
      }[];
      assert.equal(files.length, 1);
      assert.equal(files[0]?.path, "子 目录/图 片.png");
      assert.deepEqual(Buffer.from(files[0]!.base64, "base64"), Buffer.from([0, 255, 2]));
      assert.doesNotMatch(pkg.bytes.toString("utf8"), /private|omit-me|outside/);
      assert.equal(f.hash(), before);

      // Isolated failure drill only. The real preflight must block this replacement.
      copyFileSync(staged, program);
      assert.equal(readFileSync(program, "utf8"), "1.0.0");
      assert.equal(verifyOffline(readFileSync(output), pkg.sha256), true);
      assert.equal(f.open().exportProject("p.1").sha256, pkg.sha256);
      assert.equal(f.hash(), before);
      assert.equal(verifyOffline(Buffer.concat([pkg.bytes, Buffer.of(0)]), pkg.sha256), false);
    });
  }

  it("rejects unsupported versions and receipt-derived namespaces without touching legacy files", (t) => {
    const f = createFixture(t);
    const before = f.hash();
    for (const version of ["", "0.28.0", "0.27.x", "1.0.0"]) {
      assert.throws(() => openLegacy027(f.product, "release-stable-win", version), /Unsupported/);
    }
    assert.throws(() => openLegacy027(f.product, "../user-data", "0.27.4"), /namespace/);
    assert.equal(f.hash(), before);
  });

  it("reads strictly read-only 0555 data/ + 0444 app.sqlite without creating -shm/-wal in original dir", (t) => {
    const f = createFixture(t, "release-stable");
    const before = f.hash();
    chmodSync(f.db, 0o444);
    chmodSync(f.data, 0o555);
    try {
      const view = f.open();
      assert.equal(view.projects.length, 2);
      const pkg = view.exportProject("p.1");
      assert.equal(verifyOffline(pkg.bytes, pkg.sha256), true);
      assert.equal(f.hash(), before);
    } finally {
      chmodSync(f.data, 0o755);
      chmodSync(f.db, 0o644);
    }
  });

  it("P0-1: recovers committed rows from non-empty -wal left by SIGKILL crash without mutating original tree", async (t) => {
    const f = createFixture(t, "release-stable");
    // Spawn a real child process that commits a row in WAL mode without checkpointing, then SIGKILL it.
    const child = spawn(
      process.execPath,
      [
        "-e",
        `
        import { DatabaseSync } from "node:sqlite";
        const db = new DatabaseSync(process.argv[1]);
        db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
        db.exec("INSERT INTO projects VALUES ('p.wal','WAL Crash Row',NULL,NULL,NULL,NULL,3000,4000);");
        process.stdout.write("READY\\n");
        setInterval(() => {}, 10000);
      `,
        f.db,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );

    await new Promise<void>((resolve, reject) => {
      child.stdout.on("data", (chunk: Buffer) => {
        if (chunk.toString("utf8").includes("READY")) resolve();
      });
      child.on("error", reject);
      child.on("exit", (code) => reject(new Error(`Child exited early: ${String(code)}`)));
    });
    child.kill("SIGKILL");
    await new Promise<void>((resolve) => child.on("exit", () => resolve()));

    const walStat = lstatSync(f.db + "-wal");
    assert.ok(walStat.size > 0, "expected non-empty -wal after SIGKILL");

    const before = f.hash();
    const view = f.open();
    assert.ok(
      view.projects.some((p) => p.id === "p.wal" && p.name === "WAL Crash Row"),
      "must recover committed WAL row",
    );
    assert.equal(f.hash(), before, "original data/ including -wal/-shm must be 100% unmodified");

    // Also test mid-commit crash: append 500 garbage bytes simulating truncated trailing WAL frame.
    const origWal = readFileSync(f.db + "-wal");
    writeFileSync(f.db + "-wal", Buffer.concat([origWal, Buffer.alloc(500, 0xaa)]));
    const beforeTrunc = f.hash();
    const viewTrunc = f.open();
    assert.ok(
      viewTrunc.projects.some((p) => p.id === "p.wal" && p.name === "WAL Crash Row"),
      "must recover committed WAL rows even with truncated trailing frame",
    );
    assert.equal(f.hash(), beforeTrunc, "original data/ must stay byte-identical");
  });

  it("P0-1: retries on concurrent WAL writes and reports '请先退出旧客户端' when legacy client stays active", async (t) => {
    const f = createFixture(t, "release-stable");
    // Spawn a continuous writer modifying the legacy DB rapidly.
    const writer = spawn(
      process.execPath,
      [
        "-e",
        `
        import { DatabaseSync } from "node:sqlite";
        const db = new DatabaseSync(process.argv[1]);
        db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
        const stmt = db.prepare("UPDATE projects SET updated_at = ? WHERE id = 'p.1'");
        let n = 1;
        process.stdout.write("WRITING\\n");
        setInterval(() => {
          stmt.run(10000 + (n++));
        }, 1);
      `,
        f.db,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    t.after(() => {
      try {
        writer.kill("SIGKILL");
      } catch {
        // already dead
      }
    });

    await new Promise<void>((resolve, reject) => {
      writer.stdout.on("data", (chunk: Buffer) => {
        if (chunk.toString("utf8").includes("WRITING")) resolve();
      });
      writer.on("error", reject);
    });

    // Wait briefly so writes are actively landing in -wal
    await new Promise((r) => setTimeout(r, 20));

    let sawActiveError = false;
    for (let i = 0; i < 15; i++) {
      try {
        const v = f.open();
        // If open happened between 1ms ticks, exporting right after should see changed catalog
        await new Promise((r) => setTimeout(r, 15));
        v.exportProject("p.1");
      } catch (err) {
        if (
          err instanceof LegacyAdapterError &&
          err.code === "LEGACY_CLIENT_ACTIVE" &&
          err.message.includes("请先退出旧客户端")
        ) {
          sawActiveError = true;
          break;
        }
        throw err;
      }
    }
    assert.equal(sawActiveError, true, "expected LEGACY_CLIENT_ACTIVE with 请先退出旧客户端");
  });

  it("rejects corrupt DB, corrupt WAL/journal garbage, future user_version, views, FTS5, and unknown schemas", (t) => {
    const cases: Record<string, (dbPath: string) => void> = {
      corruptTruncated: (db) => truncateSync(db, 200),
      futureUserVersion: (db) => runSql(db, "PRAGMA user_version=42"),
      corruptJournal: (db) => writeFileSync(db + "-journal", "busy"),
      corruptWal: (db) => writeFileSync(db + "-wal", "pending"),
      viewMasquerade: (db) =>
        runSql(db, "ALTER TABLE projects RENAME TO old; CREATE VIEW projects AS SELECT * FROM old"),
      fts5VirtualTable: (db) =>
        runSql(
          db,
          "DROP TABLE projects; CREATE VIRTUAL TABLE projects USING fts5(id, name, skill_id, design_system_id, pending_prompt, metadata_json, created_at, updated_at);",
        ),
      unknownForeignSchema: (db) => {
        rmSync(db, { force: true });
        rmSync(db + "-wal", { force: true });
        rmSync(db + "-shm", { force: true });
        runSql(
          db,
          `CREATE TABLE projects(id TEXT, name TEXT, metadata_json TEXT, created_at TEXT, updated_at BLOB);
           INSERT INTO projects VALUES ('p.1','Foreign',NULL,'not-an-int',X'DEADBEEF');`,
        );
      },
    };

    for (const [label, setup] of Object.entries(cases)) {
      const f = createFixture(t, "release-stable");
      setup(f.db);
      const before = f.hash();
      assert.throws(
        () => f.open(),
        (err: unknown) =>
          err instanceof LegacyAdapterError &&
          (err.code === "CORRUPT_CATALOG" || err.code === "UNSUPPORTED_SCHEMA"),
        `expected rejection for case ${label}`,
      );
      assert.equal(f.hash(), before, `case ${label} must not mutate original files`);
    }
  });

  it("P1-5: catches corrupted secondary index via PRAGMA integrity_check(1)", (t) => {
    const f = createFixture(t, "release-stable");
    const db = new DatabaseSync(f.db);
    db.exec("PRAGMA journal_mode=DELETE; CREATE INDEX idx_projects_name ON projects(name);");
    for (let i = 0; i < 40; i++) {
      db.exec(
        `INSERT INTO projects VALUES ('p.idx.${i}','IndexName_${String(i).padStart(3, "0")}',NULL,NULL,NULL,NULL,1000,2000);`,
      );
    }
    db.close();

    const raw = readFileSync(f.db);
    const needle = Buffer.from("IndexName_020");
    const first = raw.indexOf(needle);
    const second = raw.indexOf(needle, first + needle.length);
    assert.ok(second > first, "expected secondary index occurrence");
    raw[second + 5] ^= 0x01;
    writeFileSync(f.db, raw);

    const before = f.hash();
    assert.throws(
      () => f.open(),
      (err: unknown) => err instanceof LegacyAdapterError && err.code === "CORRUPT_CATALOG",
    );
    assert.equal(f.hash(), before);
  });

  it("P1-3: isolates single malformed/traversal/duplicate/overflow rows without poisoning valid projects", (t) => {
    const f = createFixture(t, "release-stable");
    runSql(
      f.db,
      `INSERT INTO projects VALUES
        ('p.badmeta','BadMeta',NULL,NULL,NULL,'{broken',1000,2000),
        ('p.blank','   ',NULL,NULL,NULL,NULL,1000,2000),
        ('../outside','Traversal',NULL,NULL,NULL,NULL,1000,2000),
        ('.hidden','LeadingDot',NULL,NULL,NULL,NULL,1000,2000),
        ('..foo','DoubleDot',NULL,NULL,NULL,NULL,1000,2000),
        ('p.badts','BadTs',NULL,NULL,NULL,NULL,'not-int',2000),
        ('DupCase','Dup1',NULL,NULL,NULL,NULL,1000,2000),
        ('dupcase','Dup2',NULL,NULL,NULL,NULL,1000,2000);`,
    );

    const view = f.open();
    assert.deepEqual(
      view.projects.map((p) => p.id),
      ["p.1", "p-2"],
    );
    const reasons = view.skipped.map((s) => s.reason);
    assert.ok(reasons.includes("invalid_metadata"));
    assert.ok(reasons.includes("invalid_name"));
    assert.ok(reasons.includes("invalid_id"));
    assert.ok(reasons.includes("invalid_timestamps"));
    assert.ok(reasons.includes("duplicate_id"));
    assert.throws(() => view.exportProject("../outside"), /Unavailable/);
    assert.throws(() => view.exportProject(".hidden"), /Unavailable/);

    const pkg = view.exportProject("p.1");
    assert.equal(verifyOffline(pkg.bytes, pkg.sha256), true);

    // >1000 projects: returns 1000 valid projects and records project_limit_exceeded without throwing.
    const fMany = createFixture(t, "release-stable");
    const db = new DatabaseSync(fMany.db);
    db.exec("BEGIN");
    const ins = db.prepare(
      "INSERT INTO projects VALUES (?, ?, NULL, NULL, NULL, NULL, 1000, 2000)",
    );
    for (let i = 0; i < 1005; i++) {
      ins.run(`proj-${i}`, `Project ${i}`);
    }
    db.exec("COMMIT");
    db.close();
    const viewMany = fMany.open();
    assert.equal(viewMany.projects.length, 1000);
    assert.ok(viewMany.skipped.some((s) => s.reason === "project_limit_exceeded"));
  });

  it("P1-3: supports older 0.27.x catalogs without metadata_json, skips node_modules symlinks, handles casing & missing folder", (t) => {
    // 1. Pre-metadata_json 0.27.x database
    const fOld = createFixture(t, "release-stable");
    rmSync(fOld.db, { force: true });
    rmSync(fOld.db + "-wal", { force: true });
    rmSync(fOld.db + "-shm", { force: true });
    runSql(
      fOld.db,
      `CREATE TABLE projects(
         id TEXT PRIMARY KEY, name TEXT NOT NULL, skill_id TEXT,
         design_system_id TEXT, pending_prompt TEXT,
         created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
       );
       INSERT INTO projects VALUES ('p.1','Legacy Pre-Metadata',NULL,NULL,NULL,1000,2000);`,
    );
    const oldView = fOld.open();
    assert.equal(oldView.projects.length, 1);
    assert.equal(oldView.projects[0]?.external, false);
    assert.equal(verifyOffline(oldView.exportProject("p.1").bytes, oldView.exportProject("p.1").sha256), true);

    // 2. pnpm symlink inside node_modules is skipped; dotfiles > 4096 do not blow entry budget
    const f = createFixture(t, "release-stable");
    mkdirSync(join(f.folder, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(f.base, "outside.txt"), "secret");
    symlinkSync(join(f.base, "outside.txt"), join(f.folder, "node_modules", "pkg", "link.txt"));
    const dotDir = join(f.folder, "dots");
    mkdirSync(dotDir, { recursive: true });
    for (let i = 0; i < 4200; i++) {
      writeFileSync(join(dotDir, `.skip-${i}`), "x");
    }
    const pkg = f.open().exportProject("p.1");
    assert.equal(verifyOffline(pkg.bytes, pkg.sha256), true);
    assert.doesNotMatch(pkg.bytes.toString("utf8"), /node_modules|outside|skip-/);

    // 3. Case-insensitive FS folder casing mismatch (ProjMixed in DB vs projmixed on disk)
    runSql(
      f.db,
      "INSERT INTO projects VALUES ('ProjMixed','MixedCase',NULL,NULL,NULL,NULL,1000,2000);",
    );
    mkdirSync(join(f.data, "projects", "projmixed"), { recursive: true });
    writeFileSync(join(f.data, "projects", "projmixed", "hello.txt"), "hi");
    const mixedPkg = f.open().exportProject("ProjMixed");
    assert.equal(verifyOffline(mixedPkg.bytes, mixedPkg.sha256), true);

    // 4. Missing project folder throws sanitized error without leaking absolute path
    runSql(
      f.db,
      "INSERT INTO projects VALUES ('p.missing','MissingFolder',NULL,NULL,NULL,NULL,1000,2000);",
    );
    assert.throws(
      () => f.open().exportProject("p.missing"),
      (err: unknown) => {
        assert.ok(err instanceof LegacyAdapterError);
        assert.equal(err.code, "PROJECT_FOLDER_MISSING");
        assert.equal(err.message.includes(f.base), false, "must not leak raw legacy path");
        return true;
      },
    );

    // 5. Trailing slash on productRoot works, while symlink alias still fails closed
    const withSlash = openLegacy027(f.product + "/", "release-stable", "0.27.4");
    assert.ok(withSlash.projects.length >= 1);
  });

  it("P1-3: exports 17 MiB+ file and still bounds 4 GiB sparse files & DBs before allocation", (t) => {
    const f = createFixture(t, "release-stable");
    writeFileSync(join(f.folder, "design-17m.bin"), Buffer.alloc(17 * 1024 * 1024, 0x42));
    const pkg = f.open().exportProject("p.1");
    assert.equal(verifyOffline(pkg.bytes, pkg.sha256), true);

    // 4 GiB sparse file must fail BEFORE allocation
    const sparse = join(f.folder, "huge.bin");
    writeFileSync(sparse, "");
    truncateSync(sparse, 2 ** 32);
    assert.throws(
      () => f.open().exportProject("p.1"),
      (err: unknown) => err instanceof LegacyAdapterError && err.code === "SIZE_LIMIT",
    );

    truncateSync(f.db, 2 ** 32);
    assert.throws(
      () => f.open(),
      (err: unknown) => err instanceof LegacyAdapterError && err.code === "SIZE_LIMIT",
    );
  });

  it("P1-2: verifyOffline rejects overlong paths/names, extra fields, bad UTF-8, control/RLO chars, duplicate keys, COM superscripts, and dir case conflicts", (t) => {
    const f = createFixture(t, "release-stable");
    const pkg = f.open().exportProject("p.1");
    const baseObj = JSON.parse(pkg.bytes.toString("utf8")) as {
      format: string;
      version: string;
      project: Record<string, unknown>;
      files: Record<string, unknown>[];
    };

    const verifyJson = (obj: unknown): boolean => {
      const b = Buffer.from(JSON.stringify(obj), "utf8");
      return verifyOffline(b, sha256(b));
    };

    // 1. Overlong 10,000-char single filename (>255 UTF-8 bytes)
    const overlongName = structuredClone(baseObj);
    overlongName.files[0]!["path"] = "a".repeat(10_000) + ".txt";
    assert.equal(verifyJson(overlongName), false);

    // 2. Overlong nested relative path (>240 chars)
    const overlongPath = structuredClone(baseObj);
    overlongPath.files[0]!["path"] = Array.from({ length: 14 }, (_, i) => `dir_${String(i).padStart(2, "0")}_segment_padding`).join("/") + "/f.txt";
    assert.equal(verifyJson(overlongPath), false);

    // 3. Extra/injected fields on root, project, and files[0]
    for (const mutated of [
      { ...structuredClone(baseObj), injected: true },
      (() => {
        const o = structuredClone(baseObj);
        o.project["baseDir"] = "/etc/passwd";
        return o;
      })(),
      (() => {
        const o = structuredClone(baseObj);
        o.project["pending_prompt"] = "leaked";
        return o;
      })(),
      (() => {
        const o = structuredClone(baseObj);
        o.files[0]!["symlink"] = "/etc/shadow";
        return o;
      })(),
      (() => {
        const o = structuredClone(baseObj);
        o.files[0]!["mode"] = 0o4755;
        return o;
      })(),
    ]) {
      assert.equal(verifyJson(mutated), false);
    }

    // 4. Invalid UTF-8 bytes (0xFF 0xFE)
    const rawBuf = Buffer.from(pkg.bytes.toString("utf8").replace("作品 A", "XX_BAD"), "utf8");
    const pos = rawBuf.indexOf(Buffer.from("XX"));
    rawBuf[pos] = 0xff;
    rawBuf[pos + 1] = 0xfe;
    assert.equal(verifyOffline(rawBuf, sha256(rawBuf)), false);

    // 5. Control / ANSI / RLO / DEL chars in project.name and entry.path
    for (const badChar of ["\u0000", "\x1b[31m", "\u202e", "\u007f"]) {
      const badName = structuredClone(baseObj);
      badName.project["name"] = `Good${badChar}Name`;
      assert.equal(verifyJson(badName), false);

      const badPath = structuredClone(baseObj);
      badPath.files[0]!["path"] = `safe${badChar}file.txt`;
      assert.equal(verifyJson(badPath), false);
    }

    // 6. Duplicate JSON keys (literal & Unicode-escaped)
    const dupLiteral = Buffer.from(
      `{"format":"od-project-v1","version":"0.27.4","project":{"id":"p.1","name":"Good","external":false},"files":[{"path":"../../etc/passwd","sha256":"${"0".repeat(64)}","base64":""}],"files":[]}`,
      "utf8",
    );
    assert.equal(verifyOffline(dupLiteral, sha256(dupLiteral)), false);

    const dupEscaped = Buffer.from(
      `{"format":"od-project-v1","version":"0.27.4","project":{"id":"p.1","name":"Good","external":false},"\\u0066iles":[{"path":"../../etc/passwd","sha256":"${"0".repeat(64)}","base64":""}],"files":[]}`,
      "utf8",
    );
    assert.equal(verifyOffline(dupEscaped, sha256(dupEscaped)), false);

    // 7. Windows superscript device names (COM¹, LPT²) & standard NUL.txt
    for (const devName of ["COM\u00b9.txt", "COM\u00b2.txt", "LPT\u00b3.txt", "NUL.txt"]) {
      const devObj = structuredClone(baseObj);
      devObj.files[0]!["path"] = devName;
      assert.equal(verifyJson(devObj), false);
    }

    // 8. Directory case conflict (Dir/a.txt + dir/b.txt)
    const dirCase = structuredClone(baseObj);
    dirCase.files = [
      { ...baseObj.files[0]!, path: "Dir/a.txt" },
      { ...baseObj.files[0]!, path: "dir/b.txt" },
    ];
    assert.equal(verifyJson(dirCase), false);

    // 9. Standard structural / hash tamper checks
    for (const patch of [{ path: "../bad" }, { base64: "AAAA" }, { sha256: "" }]) {
      const tampered = structuredClone(baseObj);
      Object.assign(tampered.files[0]!, patch);
      assert.equal(verifyJson(tampered), false);
    }

    // 10. P1-3: UTF-8 BOM prefix must be rejected (matches RFC 8259 / JSON.parse)
    const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), pkg.bytes]);
    assert.equal(verifyOffline(withBom, sha256(withBom)), false, "UTF-8 BOM package must be rejected");
  });

  it("P1-1: concurrent WAL writes, checkpoint -wal deletion, project file deletion, and EACCES never leak raw errors/paths or misclassify", async (t) => {
    // 1. Large WAL continuous writer: every LEGACY_CLIENT_ACTIVE must retry & include '请先退出旧客户端'
    {
      const f = createFixture(t, "release-stable");
      const db = new DatabaseSync(f.db);
      db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE pad(id INTEGER PRIMARY KEY, b BLOB);");
      const ins = db.prepare("INSERT INTO pad(b) VALUES (?)");
      const big = Buffer.alloc(200_000, 0x33);
      for (let i = 0; i < 20; i++) ins.run(big);
      db.close();

      const writer = spawn(
        process.execPath,
        [
          "-e",
          `
          import { DatabaseSync } from "node:sqlite";
          const db = new DatabaseSync(process.argv[1]);
          db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
          const stmt = db.prepare("UPDATE pad SET b = ? WHERE id = 1");
          const b1 = Buffer.alloc(50_000, 0x41);
          const b2 = Buffer.alloc(50_000, 0x42);
          let n = 0;
          process.stdout.write("READY\\n");
          const iv = setInterval(() => {
            try { stmt.run((n++ & 1) ? b1 : b2); } catch {}
          }, 2);
          setTimeout(() => clearInterval(iv), 8000);
        `,
          f.db,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      t.after(() => {
        try {
          writer.kill("SIGKILL");
        } catch {
          // already dead
        }
      });
      await new Promise<void>((resolve, reject) => {
        writer.stdout.on("data", (d: Buffer) => {
          if (d.toString("utf8").includes("READY")) resolve();
        });
        writer.on("error", reject);
      });

      let sawActive = 0;
      for (let i = 0; i < 12; i++) {
        try {
          f.open();
        } catch (err) {
          assert.ok(err instanceof LegacyAdapterError, `expected LegacyAdapterError, got ${String(err)}`);
          assert.equal(err.code, "LEGACY_CLIENT_ACTIVE", `unexpected code ${err.code}: ${err.message}`);
          assert.ok(
            err.message.includes("请先退出旧客户端"),
            `missing Chinese guidance: ${err.message}`,
          );
          assert.equal(err.message.includes(f.base), false, "must not leak path");
          sawActive += 1;
        }
      }
      assert.ok(sawActive > 0, "expected at least one LEGACY_CLIENT_ACTIVE hit");
      writer.kill("SIGKILL");
      await new Promise<void>((resolve) => writer.on("exit", () => resolve()));
    }

    // 2. Checkpoint/-wal deletion race: never raw ENOENT, never CORRUPT_CATALOG, never UNSAFE_PATH
    {
      const f = createFixture(t, "release-stable");
      const writer = spawn(
        process.execPath,
        [
          "-e",
          `
          import { DatabaseSync } from "node:sqlite";
          const p = process.argv[1];
          process.stdout.write("READY\\n");
          const end = Date.now() + 4000;
          let n = 0;
          while (Date.now() < end) {
            const db = new DatabaseSync(p);
            db.exec("PRAGMA journal_mode=WAL;");
            db.prepare("UPDATE projects SET updated_at = ? WHERE id = 'p.1'").run(1000 + (++n));
            db.close();
          }
        `,
          f.db,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      t.after(() => {
        try {
          writer.kill("SIGKILL");
        } catch {
          // already dead
        }
      });
      await new Promise<void>((resolve, reject) => {
        writer.stdout.on("data", (d: Buffer) => {
          if (d.toString("utf8").includes("READY")) resolve();
        });
        writer.on("error", reject);
      });

      for (let i = 0; i < 120; i++) {
        try {
          f.open();
        } catch (err) {
          assert.ok(err instanceof LegacyAdapterError, `expected LegacyAdapterError, got ${String(err)}`);
          assert.equal(err.code, "LEGACY_CLIENT_ACTIVE", `unexpected code ${err.code}: ${err.message}`);
          assert.ok(
            err.message.includes("请先退出旧客户端"),
            `missing Chinese guidance: ${err.message}`,
          );
          assert.equal(err.message.includes(f.base), false, "must not leak path");
        }
      }
      writer.kill("SIGKILL");
      await new Promise<void>((resolve) => writer.on("exit", () => resolve()));
    }

    // 3. Concurrent project file create/delete race: never raw ENOENT or UNSAFE_PATH
    {
      const f = createFixture(t, "release-stable");
      const view = f.open();
      const target = join(f.folder, "ephemeral.bin");
      const writer = spawn(
        process.execPath,
        [
          "-e",
          `
          import { unlinkSync, writeFileSync } from "node:fs";
          const p = process.argv[1];
          const payload = Buffer.alloc(50_000, 0x44);
          process.stdout.write("READY\\n");
          const end = Date.now() + 3000;
          while (Date.now() < end) {
            try { writeFileSync(p, payload); } catch {}
            try { unlinkSync(p); } catch {}
          }
        `,
          target,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      t.after(() => {
        try {
          writer.kill("SIGKILL");
        } catch {
          // already dead
        }
      });
      await new Promise<void>((resolve, reject) => {
        writer.stdout.on("data", (d: Buffer) => {
          if (d.toString("utf8").includes("READY")) resolve();
        });
        writer.on("error", reject);
      });

      for (let i = 0; i < 150; i++) {
        try {
          const pkg = view.exportProject("p.1");
          assert.equal(verifyOffline(pkg.bytes, pkg.sha256), true);
        } catch (err) {
          assert.ok(err instanceof LegacyAdapterError, `expected LegacyAdapterError, got ${String(err)}`);
          assert.equal(err.code, "LEGACY_CLIENT_ACTIVE", `unexpected code ${err.code}: ${err.message}`);
          assert.ok(
            err.message.includes("请先退出旧客户端"),
            `missing Chinese guidance: ${err.message}`,
          );
          assert.equal(err.message.includes(f.base), false, "must not leak path");
        }
      }
      writer.kill("SIGKILL");
      await new Promise<void>((resolve) => writer.on("exit", () => resolve()));
    }

    // 4. Unreadable (chmod 0000) file and subdirectory throw sanitized TEMP_IO_ERROR without leaking path
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      const f = createFixture(t, "release-stable");
      const view = f.open();
      const lockedFile = join(f.folder, "locked.bin");
      writeFileSync(lockedFile, "secret");
      chmodSync(lockedFile, 0o000);
      try {
        assert.throws(
          () => view.exportProject("p.1"),
          (err: unknown) => {
            assert.ok(err instanceof LegacyAdapterError, `expected LegacyAdapterError, got ${String(err)}`);
            assert.equal(err.code, "TEMP_IO_ERROR");
            assert.equal(err.message.includes(f.base), false, "must not leak raw path");
            return true;
          },
        );
      } finally {
        chmodSync(lockedFile, 0o644);
        rmSync(lockedFile, { force: true });
      }

      const lockedDir = join(f.folder, "locked-dir");
      mkdirSync(lockedDir);
      chmodSync(lockedDir, 0o000);
      try {
        assert.throws(
          () => view.exportProject("p.1"),
          (err: unknown) => {
            assert.ok(err instanceof LegacyAdapterError, `expected LegacyAdapterError, got ${String(err)}`);
            assert.equal(err.code, "TEMP_IO_ERROR");
            assert.equal(err.message.includes(f.base), false, "must not leak raw path");
            return true;
          },
        );
      } finally {
        chmodSync(lockedDir, 0o755);
        rmSync(lockedDir, { recursive: true, force: true });
      }
    }
  });

  it("P1-2: writeOfflinePackageAtomic rejects symlinked ancestor directories and trailing slash paths", (t) => {
    const f = createFixture(t, "release-stable");
    const pkg = f.open().exportProject("p.1");

    // 1. Symlinked ancestor: sym-dir -> victim, target = sym-dir/sub/out.json
    const victim = join(f.base, "victim");
    mkdirSync(join(victim, "sub"), { recursive: true });
    const symAncestor = join(f.base, "sym-dir");
    symlinkSync(victim, symAncestor);
    const viaAncestor = join(symAncestor, "sub", "out.json");
    assert.throws(
      () => writeOfflinePackageAtomic(viaAncestor, pkg),
      (err: unknown) => err instanceof LegacyAdapterError && err.code === "UNSAFE_PATH",
    );
    assert.equal(existsSync(join(victim, "sub", "out.json")), false, "must not write through symlink ancestor");

    // 2. Trailing slash on targetPath must be rejected
    const slashTarget = join(f.base, "trailing-slash.json") + "/";
    assert.throws(
      () => writeOfflinePackageAtomic(slashTarget, pkg),
      (err: unknown) => err instanceof LegacyAdapterError && err.code === "UNSAFE_PATH",
    );
    assert.equal(existsSync(join(f.base, "trailing-slash.json")), false, "must not write file for trailing-slash path");
  });

  it("rejects symlinks, hardlinks, alias roots, and non-member export IDs", (t) => {
    const f = createFixture(t, "release-stable-win");
    const view = f.open();
    assert.throws(() => view.exportProject("../user-data"), /Unavailable/);

    const alias = join(f.base, "alias");
    symlinkSync(f.product, alias, "junction");
    assert.throws(() => openLegacy027(alias, "release-stable-win", "0.27.4"), /Unsafe/);

    symlinkSync(f.data, join(f.folder, "redirect"), "junction");
    assert.throws(() => view.exportProject("p.1"), /Unsafe/);
    rmSync(join(f.folder, "redirect"), { force: true });

    // Symlinked -wal sidecar must be rejected
    symlinkSync(f.db, f.db + "-wal");
    assert.throws(() => f.open(), /Unsafe/);
    rmSync(f.db + "-wal", { force: true });

    // Hardlinked DB (nlink > 1) must be rejected
    linkSync(f.db, join(f.base, "other"));
    assert.throws(() => f.open(), /Unsafe/);
  });

  it("P1-4: classifies read-only TMPDIR without leaking paths and rejects existing target in writeOfflinePackageAtomic", (t) => {
    const f = createFixture(t, "release-stable");
    const pkg = f.open().exportProject("p.1");

    // Atomic write refuses to overwrite existing file
    const out = join(f.base, "export.json");
    writeOfflinePackageAtomic(out, pkg);
    assert.throws(
      () => writeOfflinePackageAtomic(out, pkg),
      (err: unknown) => err instanceof LegacyAdapterError && err.code === "PATH_CONFLICT",
    );

    // Read-only TMPDIR throws sanitized TEMP_IO_ERROR without leaking raw path
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      const roTmp = join(f.base, "ro-tmp");
      mkdirSync(roTmp, { mode: 0o500 });
      const prevTmp = process.env["TMPDIR"];
      process.env["TMPDIR"] = roTmp;
      try {
        assert.throws(
          () => f.open(),
          (err: unknown) => {
            assert.ok(err instanceof LegacyAdapterError);
            assert.equal(err.code, "TEMP_IO_ERROR");
            assert.equal(err.message.includes(roTmp), false, "must not leak raw TMPDIR path");
            return true;
          },
        );
      } finally {
        if (prevTmp === undefined) delete process.env["TMPDIR"];
        else process.env["TMPDIR"] = prevTmp;
        chmodSync(roTmp, 0o700);
      }
    }
  });

  it("P1-4: reports DISK_FULL (ENOSPC) distinctly and leaves zero partial files on real 1 MiB RAM disk", (t) => {
    if (process.platform !== "darwin") {
      t.skip("macOS hdiutil RAM disk test only runs on darwin");
      return;
    }

    // Create a tiny 1 MiB HFS+ RAM disk (2048 512-byte sectors)
    const devRes = spawnSync("hdiutil", ["attach", "-nomount", "ram://2048"], { encoding: "utf8" });
    if (devRes.status !== 0) {
      t.skip("hdiutil ramdisk unavailable in this environment");
      return;
    }
    const device = devRes.stdout.trim();
    const mountDir = mkdtempSync(join(realpathSync.native(tmpdir()), "od-ramdisk-"));
    try {
      execFileSync("newfs_hfs", ["-v", "ODTiny", device], { stdio: "ignore" });
      execFileSync("mount", ["-t", "hfs", device, mountDir], { stdio: "ignore" });

      // 1. Test writeOfflinePackageAtomic ENOSPC cleanup
      const f = createFixture(t, "release-stable");
      writeFileSync(join(f.folder, "payload.bin"), Buffer.alloc(1024 * 1024, 0x55));
      const bigPkg = f.open().exportProject("p.1");
      const targetOnTinyDisk = join(mountDir, "export-enospc.json");

      assert.throws(
        () => writeOfflinePackageAtomic(targetOnTinyDisk, bigPkg),
        (err: unknown) => err instanceof LegacyAdapterError && err.code === "DISK_FULL",
      );
      assert.equal(existsSync(targetOnTinyDisk), false, "must not leave target file on ENOSPC");
      const leftovers = readdirSync(mountDir).filter(
        (n) => n.startsWith(".od-offline-") || n === "export-enospc.json",
      );
      assert.deepEqual(leftovers, [], "must clean up temporary partial files on ENOSPC");

      // 2. Test readLegacyCatalog ENOSPC classification (DB > 1 MiB copied into tiny TMPDIR)
      const fBigDb = createFixture(t, "release-stable");
      const db = new DatabaseSync(fBigDb.db);
      const pad = "x".repeat(500);
      db.exec("BEGIN");
      const ins = db.prepare(
        "INSERT INTO projects VALUES (?, ?, ?, NULL, NULL, NULL, 1000, 2000)",
      );
      for (let i = 0; i < 2500; i++) {
        ins.run(`pad-${i}`, `Name ${i}`, pad);
      }
      db.exec("COMMIT");
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      db.close();
      assert.ok(lstatSync(fBigDb.db).size > 1024 * 1024, "expected >1 MiB DB for ENOSPC test");

      const beforeBigDb = fBigDb.hash();
      const prevTmp = process.env["TMPDIR"];
      process.env["TMPDIR"] = mountDir;
      try {
        assert.throws(
          () => fBigDb.open(),
          (err: unknown) => err instanceof LegacyAdapterError && err.code === "DISK_FULL",
        );
      } finally {
        if (prevTmp === undefined) delete process.env["TMPDIR"];
        else process.env["TMPDIR"] = prevTmp;
      }
      assert.equal(fBigDb.hash(), beforeBigDb, "original DB must remain untouched on ENOSPC");
      const catalogLeftovers = readdirSync(mountDir).filter((n) => n.startsWith("od-catalog-"));
      assert.deepEqual(catalogLeftovers, [], "temp catalog dir must be cleaned up on ENOSPC");
    } finally {
      spawnSync("umount", ["-f", mountDir]);
      spawnSync("hdiutil", ["detach", "-force", device]);
      rmSync(mountDir, { recursive: true, force: true });
    }
  });
});
