import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { prepareUpdate, readUpdateAttempt } from "../dist/index.js";

it("records only confirmed Windows handoffs and consumes each detached attempt once", async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "handoff-")));
  const record = join(root, "update-recovery.json");
  const previous = "1.0.0-beta.9", next = "1.0.0-beta.10";
  const original = process.env.SystemRoot;
  t.after(() => {
    if (original === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = original;
    childProcess.execFile = originalExec;
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  });
  process.env.SystemRoot = root;
  let fail = false, launches = 0;
  const originalExec = childProcess.execFile;
  childProcess.execFile = (...args) => args.at(-1)(null, "", "");
  t.mock.method(childProcess, "spawn", () => {
    launches++;
    assert.deepEqual(JSON.parse(readFileSync(record, "utf8")).data, { previous, next, pending: true });
    const helper = Object.assign(new EventEmitter(), { unref() {} });
    queueMicrotask(() => fail ? helper.emit("error", Error("spawn failed")) : helper.emit("spawn"));
    return helper;
  });
  syncBuiltinESMExports();
  const target = { platform: "win32", arch: "x64", version: previous };
  const prepare = () => prepareUpdate({
    file: join(root, "Setup.exe"), item: { ...target, version: next }, async dispose() {},
  }, target, { dataRoot: root }, new AbortController().signal);
  await (await prepare()).discard();
  assert.equal(existsSync(record), false);
  mkdirSync(record);
  await assert.rejects((await prepare()).install(), /non-regular|not a regular file/);
  assert.equal(launches, 0);
  rmSync(record, { recursive: true });
  fail = true;
  await assert.rejects((await prepare()).install(), /spawn failed/);
  assert.equal(readUpdateAttempt(root), undefined);
  fail = false;
  for (let i = 0; i < 2; i++) {
    await (await prepare()).install();
    const attempt = readUpdateAttempt(root)!;
    assert.deepEqual([attempt.previous, attempt.next], [previous, next]);
    await attempt.acknowledge();
    assert.equal(existsSync(record), false);
    assert.equal(readUpdateAttempt(root), undefined);
  }
  assert.equal(launches, 3);
  for (const bad of ["{", " ".repeat(4097), JSON.stringify({
    minReaderVersion: 1, writerVersion: 2, data: { previous, next, pending: true },
  })]) {
    writeFileSync(record, bad);
    assert.equal(readUpdateAttempt(root), undefined);
    assert.equal(readFileSync(record, "utf8"), bad);
  }
});

it("does not repeat a rejected helper launch after real read-only cleanup failure", async t => {
  if (process.platform === "win32" || process.getuid?.() === 0) return t.skip("requires POSIX permissions");
  const { chmodSync, unlinkSync } = await import("node:fs");
  const { handOffUpdate } = await import("../dist/updater/recovery.js");
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "locked-update-")));
  mkdirSync(join(root, "profile"));
  const path = join(root, "update-recovery.json");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  try {
    await assert.rejects(handOffUpdate(root, "1.0.0-beta.9", "1.0.0-beta.10", "win32", async () => {
      chmodSync(root, 0o500);
      assert.throws(() => unlinkSync(path), { code: "EACCES" });
      throw Error("spawn failed");
    }), /spawn failed/);
    assert.ok(existsSync(path));
  } finally { chmodSync(root, 0o700); }
  assert.equal(readUpdateAttempt(root), undefined, "already reported at quit");
});
