import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync, linkSync, mkdirSync, mkdtempSync, symlinkSync, truncateSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openLegacy027, verifyOffline } from "../../desktop-adapters/dist/legacy/offline.js";

function fixture(t: TestContext, namespace = "release-stable-win") {
  const base = mkdtempSync(join(realpathSync(tmpdir()), "旧版 rehearsal "));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const product = join(base, "Open Design");
  const data = join(product, "namespaces", namespace, "data");
  const folder = join(data, "projects", "p.1");
  mkdirSync(join(folder, "子 目录"), { recursive: true });
  const db = join(data, "app.sqlite");
  execFileSync("sqlite3", ["-batch", "-init", devNull, db], { input: `
    PRAGMA journal_mode=WAL;
    CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, skill_id TEXT,
      design_system_id TEXT, pending_prompt TEXT, metadata_json TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    INSERT INTO projects VALUES ('p.1','作品 A',NULL,NULL,'private',NULL,1,2),
      ('p-2','Linked',NULL,NULL,NULL,'{"baseDir":"/outside"}',1,2);
  ` });
  writeFileSync(join(folder, "子 目录", "图 片.png"), Buffer.from([0, 255, 2]));
  writeFileSync(join(folder, ".env"), "omit-me");
  writeFileSync(join(data, "handoff-receipt.json"), '{"path":"../user-data"}');
  function hash() {
    const h = createHash("sha256");
    for (const name of readdirSync(data, { recursive: true, withFileTypes: true })) {
      h.update(join(name.parentPath, name.name));
      if (name.isFile()) h.update(readFileSync(join(name.parentPath, name.name)));
    }
    return h.digest("hex");
  }
  return { base, product, data, folder, db, hash, open: () => openLegacy027(product, namespace, "0.27.4") };
}

for (const ns of ["release-stable", "release-stable-intel", "release-stable-win"]) {
  test(ns + " preserves the synthetic tree across a program replacement", t => {
    const f = fixture(t, ns);
    const win = ns.endsWith("win");
    const install = win ? join(f.base, "Programs", "Open Design")
      : join(f.base, "Applications", "Open Design.app", "Contents", "MacOS");
    mkdirSync(install, { recursive: true });
    const program = join(install, win ? "Open Design.exe" : "Open Design");
    const staged = join(f.base, "staged");
    writeFileSync(staged, "1.0.0");
    writeFileSync(program, "0.27.4");
    const before = f.hash();
    const view = f.open();
    assert.deepEqual(view.projects.map(p => p.name), ["作品 A", "Linked"]);
    assert.throws(() => view.exportProject("p-2"), /Unavailable/);
    const pkg = view.exportProject("p.1");
    const output = join(f.base, "离线 包.json");
    writeFileSync(output, pkg.bytes, { flag: "wx", mode: 0o600 });
    assert.ok(verifyOffline(readFileSync(output), pkg.sha256));
    const files = JSON.parse(pkg.bytes.toString()).files;
    assert.equal(files.length, 1);
    assert.equal(files[0].path, "子 目录/图 片.png");
    assert.deepEqual(Buffer.from(files[0].base64, "base64"), Buffer.from([0, 255, 2]));
    assert.doesNotMatch(pkg.bytes.toString(), /private|omit-me|outside/);
    assert.equal(before, f.hash());
    // Isolated failure drill only. The real preflight must block this replacement.
    copyFileSync(staged, program);
    assert.equal(readFileSync(program, "utf8"), "1.0.0");
    assert.ok(verifyOffline(readFileSync(output), pkg.sha256));
    assert.equal(f.open().exportProject("p.1").sha256, pkg.sha256);
    assert.equal(before, f.hash());
    assert.equal(verifyOffline(Buffer.concat([pkg.bytes, Buffer.of(0)]), pkg.sha256), false);
  });
}

test("reject unsupported versions and receipt-derived namespaces", t => {
  const f = fixture(t);
  const before = f.hash();
  for (const version of ["", "0.28.0", "0.27.x", "1.0.0"]) {
    assert.throws(() => openLegacy027(f.product, "release-stable-win", version), /Unsupported/);
  }
  assert.throws(() => openLegacy027(f.product, "../user-data", "0.27.4"), /namespace/);
  assert.equal(f.hash(), before);
});

for (const [reason, setup] of Object.entries({
  corrupt: (db: string) => truncateSync(db, 200),
  future: (db: string) => sql(db, "PRAGMA user_version=42"),
  journal: (db: string) => writeFileSync(db + "-journal", "busy"),
  wal: (db: string) => writeFileSync(db + "-wal", "pending"),
  metadata: (db: string) => sql(db, "UPDATE projects SET metadata_json='{'"),
  traversal: (db: string) => sql(db, "UPDATE projects SET id='../outside' WHERE id='p.1'"),
  view: (db: string) => sql(db, "ALTER TABLE projects RENAME TO old; CREATE VIEW projects AS SELECT * FROM old"),
})) {
  test("reject " + reason + " without changing any original bytes", t => {
    const f = fixture(t);
    setup(f.db);
    const before = f.hash();
    assert.throws(f.open, /Invalid|Uncheckpointed/);
    assert.equal(f.hash(), before);
  });
}

function sql(db: string, query: string) {
  return execFileSync("sqlite3", ["-batch", "-init", devNull, db, query], { encoding: "utf8" });
}

test("match the old query and refuse a stale catalog after listing", t => {
  const f = fixture(t);
  const view = f.open();
  assert.deepEqual(view.projects.map(p => p.id + "|" + p.name).sort(),
    sql(f.db, "SELECT id,name FROM projects ORDER BY id").trim().split(/\r?\n/));
  sql(f.db, "UPDATE projects SET name='changed'");
  assert.throws(() => view.exportProject("p.1"), /Changed catalog/);
});

test("bound sparse file and database reads before allocation", t => {
  const f = fixture(t);
  const file = join(f.folder, "large.bin");
  writeFileSync(file, "");
  truncateSync(file, 2 ** 32);
  assert.throws(() => f.open().exportProject("p.1"), /Size limit/);
  truncateSync(f.db, 2 ** 32);
  assert.throws(f.open, /Size limit/);
});

test("reject links, alias roots and non-members", t => {
  const f = fixture(t);
  const view = f.open();
  assert.throws(() => view.exportProject("../user-data"), /Unavailable/);
  const alias = join(f.base, "alias");
  symlinkSync(f.product, alias, "junction");
  assert.throws(() => openLegacy027(alias, "release-stable-win", "0.27.4"), /Unsafe/);
  symlinkSync(f.data, join(f.folder, "redirect"), "junction");
  assert.throws(() => view.exportProject("p.1"), /Unsafe/);
  linkSync(f.db, join(f.base, "other"));
  assert.throws(f.open, /Unsafe/);
});

test("verify structure and individual hashes even with a recomputed envelope hash", t => {
  const pkg = fixture(t).open().exportProject("p.1");
  for (const patch of [{ path: "../bad" }, { base64: "AAAA" }, { sha256: "" }, { path: "NUL.txt" }]) {
    const bundle = JSON.parse(pkg.bytes.toString());
    Object.assign(bundle.files[0], patch);
    const bytes = Buffer.from(JSON.stringify(bundle));
    assert.equal(verifyOffline(bytes, createHash("sha256").update(bytes).digest("hex")), false);
  }
});
