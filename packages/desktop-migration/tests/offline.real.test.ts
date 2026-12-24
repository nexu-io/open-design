import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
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
  const folder = join(data, "projects", "p-1");
  mkdirSync(join(folder, "子 目录"), { recursive: true });
  const db = join(data, "app.sqlite");
  execFileSync("sqlite3", ["-batch", "-init", devNull, db], { input: `
    PRAGMA journal_mode=WAL;
    CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, skill_id TEXT,
      design_system_id TEXT, pending_prompt TEXT, metadata_json TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    INSERT INTO projects VALUES ('p-1','作品 A',NULL,NULL,'private',NULL,1,2),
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
    const program = join(f.base, ns.endsWith("win") ? "Open Design.exe" : "Open Design.app");
    writeFileSync(program, "0.27.4");
    const before = f.hash();
    const view = f.open();
    assert.deepEqual(view.projects.map(p => p.name), ["作品 A", "Linked"]);
    assert.throws(() => view.exportProject("p-2"), /Unavailable/);
    const pkg = view.exportProject("p-1");
    const output = join(f.base, "离线 包.json");
    writeFileSync(output, pkg.bytes, { flag: "wx", mode: 0o600 });
    assert.ok(verifyOffline(readFileSync(output), pkg.sha256));
    const files = JSON.parse(pkg.bytes.toString()).files;
    assert.equal(files.length, 1);
    assert.equal(files[0].path, "子 目录/图 片.png");
    assert.deepEqual(Buffer.from(files[0].base64, "base64"), Buffer.from([0, 255, 2]));
    assert.doesNotMatch(pkg.bytes.toString(), /private|omit-me|outside/);
    assert.equal(before, f.hash());
    writeFileSync(program, "1.0.0");
    assert.equal(f.open().exportProject("p-1").sha256, pkg.sha256);
    assert.equal(before, f.hash());
    assert.equal(verifyOffline(Buffer.concat([pkg.bytes, Buffer.of(0)]), pkg.sha256), false);
  });
}
