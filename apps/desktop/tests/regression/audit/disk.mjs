import assert from "node:assert/strict";
import fs, { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { z } from "zod";
import {
  HardenedSqliteStore as Store, resolveAccountDbPath, exportDiagnosticBundle, initializeDesktopDataLayout,
  SafeJsonFile, desktopOptions, verifyOffline, writeOfflinePackageAtomic,
} from "@open-design/desktop-adapters";
import { armStartup, initialState } from "../../../dist/startup.js";
import { folderStatus, probeFolder, selectedFolder } from "../../../dist/download-folder.js";
import { boundedProbe, checkDestination } from "../../../dist/storage-check.js";
import { healthBudget, admitFault, retryHealth } from "@open-design/desktop-core";

export function inject(changes, fn) {
  // Only within this isolated worker. The files, locks and SQLite store stay real.
  const original = Object.fromEntries(Object.keys(changes).map(k => [k, fs[k]]));
  try {
    Object.assign(fs, changes); syncBuiltinESMExports();
    return fn(original);
  } finally { Object.assign(fs, original); syncBuiltinESMExports(); }
}
export const fault = code => Object.assign(Error("injected"), { code });
const digest = b => createHash("sha256").update(b).digest("hex");
function pack(paths) {
  const files = paths.map((path, i) => {
    const data = Buffer.from("画板-" + i);
    return { path, base64: data.toString("base64"), sha256: digest(data) };
  });
  const bytes = Buffer.from(JSON.stringify({ format: "od-project-v1", version: "0.27.1",
    project: { name: "演示", id: "fixture", external: false }, files }));
  return { bytes, sha256: digest(bytes) };
}
export const draft = (revision, text, updatedAtMs = 123) => ({
  draftId: "shared", revision, payloadJson: JSON.stringify({ text }), updatedAtMs,
});
export function db(path, fn, options) {
  const store = Store.open(path, options);
  try { return fn(store); } finally { store.close(); }
}
export function json(root) {
  return new SafeJsonFile({ filePath: join(root, "state.json"), schema: z.string(),
    currentReaderVersion: 1, currentWriterVersion: 1, maxRenameAttempts: 3 });
}

export async function disk(key, root) {
  const file = join(root, "data.sqlite");
  const path = join(root, "desktop-options.json");
  const contents = () => readFileSync(path, "utf8");
  const names = () => readdirSync(root);
  const original = draft(1, "旧文");
  const read = store => store.getDraft("shared");
  const version = "1.0.0-beta.4";
  switch (key) {
    case "accounts": {
      const fileOf = id => resolveAccountDbPath(root, id);
      for (const id of ["A","a"]) db(fileOf(id), s => s.saveDraft(draft(1, id)));
      for (const id of ["A","a"]) assert.deepEqual(db(fileOf(id), read), draft(1, id));
      return;
    }
    case "late-draft":
      db(file, s => {
        s.saveDraft(original); s.saveDraft(draft(3, "新文", 50)); s.saveDraft(draft(2, "迟到", 500));
      });
      assert.deepEqual(db(file, read), draft(3, "新文"));
      return;
    case "conflict":
      db(file, s => {
        s.saveDraft(original);
        assert.throws(() => s.saveDraft(draft(1, "冲突")), /conflict/);
      });
      assert.deepEqual(db(file, read), original);
      return;
    case "wal":
      writeFileSync(file + "-wal", "unsynced");
      assert.throws(() => Store.open(file), { name: "SqliteRecoveryRequiredError" });
      assert.equal(readFileSync(file + "-wal", "utf8"), "unsynced");
      assert.ok(!fs.existsSync(file));
      return;
    case "future-db": {
      const v2 = { readerVersion: 2, minReaderVersion: 2, writerVersion: 2 };
      db(file, s => s.saveDraft(original), v2);
      assert.throws(() => Store.open(file), { name: "IncompatibleSqliteSchemaError" });
      assert.deepEqual(db(file, read, v2), original);
      return;
    }
    case "save-race": case "privacy": {
      const store = Store.open(file);
      const target = join(root, "导出 诊断.zip");
      const state = initialState(version, 0);
      state.session.activeAccountId = "private-fixture";
      try {
        store.saveDraft(original);
        const save = () => exportDiagnosticBundle(target, state, store);
        if (key === "save-race") {
          const results = await Promise.allSettled([save(), save()]);
          assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
          assert.equal(results.find(r => r.status === "rejected").reason.code, "EEXIST");
        } else await save();
        const bytes = readFileSync(target);
        const start = 30 + bytes.readUInt16LE(26);
        const body = bytes.subarray(start, start + bytes.readUInt32LE(18));
        assert.equal(crc32(body), bytes.readUInt32LE(14));
        assert.equal(JSON.parse(body).schemaVersion, 1);
        for (const text of ["private-fixture", root, "旧文"]) assert.ok(!bytes.includes(text));
        assert.ok(!names().some(name => name.endsWith(".tmp")));
      } finally { store.close(); }
      return;
    }
    case "history": case "legacy": case "publish-race": {
      const pkg = pack(["é.png"]);
      assert.ok(verifyOffline(pkg.bytes, pkg.sha256));
      if (key === "history") {
        const mixed = pack(["é.png", "e\u0301.png"]);
        assert.equal(verifyOffline(mixed.bytes, mixed.sha256), false);
        return;
      }
      const target = join(root, "export.json");
      const create = () => writeFileSync(target, "original", { flag: "wx" });
      if (key === "legacy") {
        create(); assert.throws(() => writeOfflinePackageAtomic(target, pkg), { code: "PATH_CONFLICT" });
      } else {
        const rename = fs.renameSync;
        let raced = false;
        inject({
          linkSync() { throw fault("EPERM"); },
          renameSync(from, to) {
            if (to === target) { create(); raced = true; }
            rename(from, to);
          },
        }, () => {
          try { writeOfflinePackageAtomic(target, pkg); }
          catch (error) { if (!raced) assert.ok(["TEMP_IO_ERROR","PATH_CONFLICT","PERMISSION_DENIED"].includes(error.code)); }
        });
        if (!raced) assert.ok(!fs.existsSync(target) || readFileSync(target).equals(pkg.bytes));
        else assert.equal(readFileSync(target, "utf8"), "original");
        return;
      }
      assert.equal(readFileSync(target, "utf8"), "original");
      return;
    }
    case "fsync": case "retry": case "exhaust": {
      json(root).write("before");
      let calls = 0;
      const rename = fs.renameSync;
      const changes = key === "fsync" ? { fsyncSync() { calls++; throw fault("ENOSPC"); } } : {
        renameSync(...args) {
          if (++calls < 3 || key === "exhaust") throw fault("EBUSY");
          rename(...args);
        },
      };
      const save = () => inject(changes, () => json(root).write("after"));
      if (key === "retry") save();
      else assert.throws(save, { code: key === "fsync" ? "ENOSPC" : "EBUSY" });
      assert.equal(calls, key === "fsync" ? 1 : 3);
      assert.equal(json(root).read().data, key === "retry" ? "after" : "before");
      assert.equal(names().filter(n => n.endsWith(".tmp")).length, 0);
      json(root).write("next");
      assert.equal(json(root).read().data, "next");
      return;
    }
    case "folder": {
      const dir = join(root, "新 目录"); mkdirSync(dir);
      const old = probeFolder(root);
      selectedFolder(dir);
      assert.equal(await old, "verified");
      assert.equal(folderStatus(dir), "verified");
      return;
    }
    case "capacity":
      assert.deepEqual(await Promise.all([1, Number.MAX_SAFE_INTEGER].map(n => checkDestination(root, n))), [undefined,"full"]);
      return;
    case "probe": {
      const latch = Promise.withResolvers();
      const probe = boundedProbe(async p => { await latch.promise; return p; });
      const first = probe("one"), second = probe("two");
      assert.equal(probe("one"), first);
      assert.equal(probe("three"), undefined);
      assert.deepEqual(await Promise.all([first, second]), [undefined, undefined]);
      assert.equal(probe("three"), undefined);
      latch.resolve(); await new Promise(resolve => setImmediate(resolve));
      assert.equal(await probe("three"), "three");
      return;
    }
    case "unicode": {
      const dir = join(root, "新 版 [100%] e\u0301 📁");
      const { paths } = initializeDesktopDataLayout(dir);
      desktopOptions(dir).save({ language: "zh", directory: dir });
      assert.deepEqual(initializeDesktopDataLayout(dir).paths, paths);
      assert.equal(desktopOptions(dir).read().directory, dir);
      assert.equal(desktopOptions(dir).read().language, "zh");
      return;
    }
    case "options": {
      const newer = JSON.stringify({ minReaderVersion: 1, writerVersion: 2, data: { unknown: "keep" } });
      writeFileSync(path, newer);
      assert.throws(() => desktopOptions(root).save({ language: "en" }));
      assert.equal(contents(), newer);
      return;
    }
    case "corrupt":
      writeFileSync(path, "{");
      assert.equal(desktopOptions(root).read().language, "system");
      assert.equal(contents(), "{");
      desktopOptions(root).save({ language: "zh" });
      assert.equal(desktopOptions(root).read().language, "zh");
      assert.equal(readFileSync(join(root, names().find(s => s.startsWith("desktop-options.json.corrupt-"))), "utf8"), "{");
      return;
    case "cold": case "sentinel": {
      for (let i = 0; i < 3; i++) assert.equal(armStartup(root, version).crashes, i);
      const next = armStartup(root, key === "cold" ? version : "1.0.0-beta.5");
      assert.equal(initialState(version, next.crashes).boot.safeModeActive, key === "cold");
      next.clear();
      assert.equal(armStartup(root, version).crashes, 0);
      return;
    }
    case "budget": {
      const first = admitFault(healthBudget(86400001), version, "renderer.oom");
      assert.ok(first);
      assert.equal(admitFault(healthBudget(1, first), version, "renderer.oom"), undefined);
      assert.deepEqual([1,2,3].map(attempt => retryHealth(503, attempt, 0)), [1000,2000,undefined]);
      return;
    }
    default: throw Error("Unknown disk case");
  }
}
