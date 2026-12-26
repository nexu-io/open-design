import assert from "node:assert/strict";
import { test } from "node:test";
import { discover, manifest } from "./regression/smoke/registry.mjs";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { matrix, batch, runners, extensions } from "./regression/ci/plan.mjs";
import { remember } from "./regression/ci/history.mjs";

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
  const support = cases.filter(c => c.name === "support");
  assert.deepEqual(support.find(c => c.mode === "--renderer-crash").stages,
    [["--quit-before-paint", "--renderer-crash", "--recovery-paint"]]);
  assert.deepEqual(support.find(c => c.mode === "--crash-recovery").stages, [["--crash-recovery"]]);
  assert.ok(cases.some(c => c.name === "project-windows" && c.mode === "preview"));
  assert.equal(ids.size, 4 * cases.length);
});


test("PR samples stay small and full coverage schedules native file cases and pending suites", () => {
  const quick = matrix(true);
  assert.equal(batch(true), 5);
  assert.equal(batch(false), 1000);
  assert.equal(quick.find(job => job.suite === "risk")?.shard, "1/5");
  assert.equal(quick.length, 6);
  assert.deepEqual(quick.filter(job => job.suite === "audit-static").map(job => job.os), ["ubuntu-latest"]);
  assert.ok(!quick.some(job => extensions.includes(job.suite)));
  const jobs = matrix(false);
  assert.ok(!jobs.some(job => job.suite === "audit-static"));
  assert.equal(new Set(jobs.map(job => job.artifact)).size, jobs.length);
  assert.ok(jobs.length <= 256);
  for (const os of Object.keys(runners)) {
    for (const suite of ["edge-files", ...extensions])
      assert.ok(jobs.some(job => job.os === os && job.suite === suite));
  }
  assert.throws(() => matrix(false, { "macos-15-edge-mac": -1 }), /timing/);
});

test("observed costs resize the next run and preserve original and minimized failure inputs", t => {
  const dir = mkdtempSync(join(tmpdir(), "edge-history-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = "macos-15-edge-mac";
  const jobs = matrix(false, { [key]: 1 }).filter(j => j.key === key);
  assert.equal(jobs.length, 1);
  const lane = join(dir, jobs[0].artifact);
  mkdirSync(join(lane, "failures"), { recursive: true });
  writeFileSync(join(lane, "duration.json"), "1600000");
  writeFileSync(join(lane, "timings.json"), '{"copy":234}');
  writeFileSync(join(lane, "failures", "sample.json"), JSON.stringify({
    action: "rename", parts: ["zh"], original: ["zh", "emoji"], reason: "redacted",
  }));
  writeFileSync(join(lane, "failures", "seeds.json"), '[["previous",1000]]');
  const history = join(dir, "history");
  remember(dir, jobs, history);
  const rates = JSON.parse(readFileSync(join(history, "timing-profile.json"), "utf8"));
  assert.deepEqual(matrix(false, rates).filter(j => j.key === key).map(j => j.shard), ["1/2", "2/2"]);
  assert.equal(readdirSync(join(history, key)).length, 2);
  assert.equal(JSON.parse(readFileSync(join(history, key + ".json"), "utf8")).copy, 234);
  remember(dir, jobs, history);
  assert.equal(readdirSync(join(history, key)).length, 2);
});
