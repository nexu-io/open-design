import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { verify } from "./regression/package.mjs";

test("installer evidence is bound to the exact digest and contained path", async t => {
  const root = mkdtempSync(join(tmpdir(), "regression-digest-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, "stage");
  mkdirSync(folder);
  const path = "sample file";
  writeFileSync(join(folder, path), "reviewed");
  writeFileSync(join(root, path), "reviewed");
  const sha256 = createHash("sha256").update("reviewed").digest("hex");
  await verify(folder, { path, sha256 });
  await assert.rejects(verify(folder, { path: "../" + path, sha256 }), /outside/);
  await assert.rejects(verify(folder, { path, sha256: "" }), /SHA-256/);
  writeFileSync(join(folder, path), "replaced");
  await assert.rejects(verify(folder, { path, sha256 }), /mismatch/);
});

test("edge lanes record missing runners and replayable failures", t => {
  const cwd = mkdtempSync(join(tmpdir(), "edge-probe-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const runner = join(import.meta.dirname, "regression/run.mjs");
  const invoke = (event: string) => spawnSync(process.execPath, [runner, "edge-files", event, "1/1", "a".repeat(40)],
    { cwd, env: { ...process.env, GITHUB_EVENT_NAME: event } });
  assert.equal(invoke("push").status, 1);
  assert.equal(JSON.parse(readFileSync(join(cwd, "push/results.jsonl"), "utf8")).status, "not-run");
  const dir = join(cwd, "apps/desktop/tests/regression/edge/files");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "run.mjs"), `
    import { writeFileSync } from "node:fs";
    const arg = k => process.argv[process.argv.indexOf("--" + k) + 1];
    const row = { id: "shrink", status: "fail", reason: "open then close " + arg("seed") + " " + arg("cases") };
    writeFileSync(arg("out") + "/results.jsonl", JSON.stringify(row));
    writeFileSync(arg("out") + "/expected.json", JSON.stringify([row.id]));
  `);
  assert.equal(invoke("pull_request").status, 1);
  assert.match(readFileSync(join(cwd, "pull_request/replay.txt"), "utf8"), /open then close 20261226 5/);
  assert.equal(invoke("workflow_call").status, 1);
  assert.match(readFileSync(join(cwd, "workflow_call/replay.txt"), "utf8"), /open then close 178956971 1000$/m);
});
