import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { discover, manifest } from "./regression/smoke/registry.mjs";

test("unregistered scripts and missing launcher helpers stop discovery", () => {
  const files = readdirSync(import.meta.dirname);
  assert.throws(() => discover([...files, "unregistered-smoke.mjs"]), /unregistered-smoke/);
  for (const helper of ["login-smoke.mjs", "download-smoke.mjs", "update-restart.mjs"]) {
    assert.throws(() => discover(files.filter(name => name !== helper)), new RegExp(helper));
  }
});

test("shards retain unique platform IDs, stateful steps and explicit platform exclusions", () => {
  const cases = discover();
  const ids = new Set();
  for (const platform of ["linux-x64", "darwin-arm64", "darwin-x64", "win32-x64"]) {
    const { expected, excluded } = manifest(cases, platform);
    assert.equal(expected.length + excluded.length, cases.length);
    for (const row of excluded) assert.ok(row.reason.trim());
    for (const row of [...expected, ...excluded]) {
      assert.ok(row.id.endsWith("." + platform));
      assert.ok(!ids.has(row.id));
      ids.add(row.id);
    }
  }
  assert.deepEqual(cases.find(c => c.name === "project-windows" && c.mode === "continue").stages, [["continue"], ["reopen"]]);
  assert.equal(ids.size, 4 * cases.length);
});
