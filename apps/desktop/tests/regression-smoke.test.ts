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
  assert.deepEqual(matrix(false, rates).filter(j => j.key === key).map(j => j.shard), ["1/3", "2/3", "3/3"]);
  assert.equal(readdirSync(join(history, key)).length, 2);
  assert.equal(JSON.parse(readFileSync(join(history, key + ".json"), "utf8")).copy, 234);
  remember(dir, jobs, history);
  assert.equal(readdirSync(join(history, key)).length, 2);
});

test("candidate overview retains the first failure, missing rows and unsupported input", async t => {
  const { overview } = await import("./regression/ci/overview.mjs");
  const dir = mkdtempSync(join(tmpdir(), "overview-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const folder = join(dir, "input");
  mkdirSync(folder);
  const commit = "a".repeat(40), platform = "linux-x64";
  const rows = [
    { id: "a", status: "fail", attempt: 1, reason: "wrong-content <script>" },
    { id: "a", status: "pass", attempt: 2 },
    { id: "b", status: "blocked", attempt: 1, reason: "已知限制 · 暂不支持 Shadow DOM 编辑器" },
    { id: "c", status: "blocked", attempt: 1, reason: "SUID sandbox" },
    { id: "d", status: "pass", attempt: 1 },
  ];
  writeFileSync(join(folder, "expected.json"), JSON.stringify(["a", "b", "c", "d", "e"]));
  writeFileSync(join(folder, "results.jsonl"), rows.map(r => JSON.stringify({ ...r, commit, platform })).join("\n"));
  const totals = overview(dir, dir, commit, [{ suite: "input", os: "ubuntu-latest", platform, artifact: "input" }]);
  assert.deepEqual(totals, { pass: 1, fail: 1, blocked: 2, "not-run": 1, invalid: 0 });
  const data = JSON.parse(readFileSync(join(dir, "triage.json"), "utf8"));
  assert.equal(data.flaky, 1);
  assert.deepEqual(data.items.map((rows: unknown[]) => rows.length), [1, 1, 1, 1]);
  assert.doesNotMatch(readFileSync(join(dir, "overview.html"), "utf8"), /<script>/);
});

test("an interim overview separates outstanding jobs from missing final results", async t => {
  const { overview } = await import("./regression/ci/overview.mjs");
  const dir = mkdtempSync(join(tmpdir(), "pending-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const jobs = [{ suite: "audit", os: "ubuntu-latest", platform: "linux-x64", artifact: "audit" }];
  const commit = "b".repeat(40);
  const interim = overview(dir, dir, commit, jobs, { pending: ["audit"] });
  assert.equal(interim["not-run"], 0);
  assert.match(readFileSync(join(dir, "overview.html"), "utf8"), /进行中快照/);
  assert.equal(overview(dir, dir, commit, jobs)["not-run"], 1);
});

test("only recognized editor and Mac path limitations are attributed to known limitations", async () => {
  const { classify } = await import("./regression/ci/overview.mjs");
  const remount = { id: "smoke:audit@remount-linux-x64", status: "fail", reason: "editor (exit 12)" };
  assert.equal(classify(remount)[0], 3);
  assert.notEqual(classify({ ...remount, reason: "timeout" })[0], 3);
  assert.equal(classify({ reason: "Known limitation — Node ESM rejects encoded backslashes" })[0], 3);
  assert.equal(classify({ reason: "Known limitation — Chromium cannot initialize the Mac sandbox" })[0], 3);
  assert.notEqual(classify({ reason: "launch-SIGTRAP" })[0], 3);
});

test("a timed out real child fails even after printing its full PASS quota", async () => {
  const { launch, verdict } = await import("./regression/smoke/verdict.mjs");
  const result = await launch(process.execPath, ["-e",
    'console.log("PASS start"); setInterval(() => {}, 1000)'], {}, 1000);
  assert.equal(result.stdout.trim(), "PASS start");
  assert.equal(verdict(result, 1), "timeout");
});

test("zero exit with missing PASS or a misleading stderr line cannot satisfy the registered count", async () => {
  const { launch, verdict } = await import("./regression/smoke/verdict.mjs");
  const result = await launch(process.execPath, ["-e",
    'console.log("PASS first"); console.error("PASS second"); process.exitCode=0'], {}, 5000);
  assert.equal(result.error, "");
  assert.equal(verdict(result, 2), "PASS count 1 expected 2");
  assert.equal(verdict({ stdout: "", error: "" }, 1), "PASS count 0 expected 1");
  assert.equal(verdict({ stdout: "PASS one\nPASS two\n", error: "" }, 1), "PASS count 2 expected 1");
  assert.equal(verdict({ stdout: "PASS one\n", error: "SIGTERM" }, 1), "SIGTERM");
});

test("structured PASS receipts must match the registered case, attempt and total", async t => {
  const { emitResult, verifyReceipts } = await import("./regression/ci/receipts.mjs");
  const dir = mkdtempSync(join(tmpdir(), "receipts-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const rows = ["first", "second"].map(id => ({ id, status: "pass", attempt: 1 }));
  writeFileSync(join(dir, "expected.json"), JSON.stringify(rows));
  emitResult(join(dir, "results.jsonl"), rows[0]);
  assert.throws(() => verifyReceipts(dir, rows), /Missing PASS/);
  assert.throws(() => verifyReceipts(dir, rows.slice(0,1)), /incomplete/);
  emitResult(join(dir, "results.jsonl"), rows[1]);
  verifyReceipts(dir, rows);
  writeFileSync(join(dir, "passes.log"), "PASS 1 first\nPASS 1 first\n");
  assert.throws(() => verifyReceipts(dir, rows), /Duplicate/);
});

test("file probes register every nested login and download assertion before EDGE_OK", async () => {
  const { expectedMarkers } = await import("./regression/edge/files/launch.mjs");
  assert.equal(expectedMarkers("login").length, 14);
  assert.equal(expectedMarkers("save").length, 6);
  assert.equal(expectedMarkers("save").at(-1), "PASS EDGE_OK");
  assert.deepEqual(expectedMarkers("switch"), ["PASS real Studio account menu switch"]);
});

test("release quit repetitions stay contiguous, unique and independently witnessed", () => {
  for (const platform of Object.values(runners)) {
    const samples = discover(undefined, platform).filter(c => c.release);
    assert.equal(samples.length, platform === "win32-x64" ? 140 : 80);
    const groups = Map.groupBy(samples, c => c.mode.replace(/-\d+$/, ""));
    for (const [mode, entries] of groups) {
      const count = entries[0].windowsOnly ? 20 : 10;
      assert.deepEqual(entries.map(c => c.mode), Array.from({ length: count }, (_, i) => mode + "-" + (i + 1)));
      assert.ok(entries.every(c => c.marker?.startsWith("PASS ") && c.stages.length === 1));
    }
  }
});
