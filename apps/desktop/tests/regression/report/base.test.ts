import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { desktop, pairwise, combinations, coverage } from "../model/index.ts";
import { exceptions, manifest, merge, result } from "./results.ts";
import { featureMap } from "./view.ts";

const commit = execFileSync("git", ["rev-parse","HEAD"], { encoding: "utf8" }).trim();
const row = result.parse({
  v: 1, id: "draft", suite: "smoke", flow: "project", axes: { feature: "draft" },
  status: "pass", evidence: "simulated", platform: "linux-x64", commit, ms: 0, attempt: 1,
  steps: [{ name: "<b>draft</b>", status: "pass", shot: null, assertion: "draft retained" }],
});
const plan = manifest.parse(["draft"]);
const fail = result.parse({ ...row, status: "fail", reason: "lost draft" });

it("covers every extendible pair deterministically and detects missing witnesses", () => {
  const rows = pairwise();
  assert.deepEqual(rows, pairwise());
  const check = coverage(desktop, rows);
  assert.equal(check.total, 611);
  assert.equal(check.covered, 611);
  assert.deepEqual(check.missing, []);
  assert.equal(check.witnesses.length, 611);
  for (const { pair, row } of check.witnesses)
    assert.ok(Object.entries(pair).every(([k,v]) => rows[row - 1]?.[k] === v));
  assert.ok(coverage(desktop, rows.filter(r => r.theme !== "dark")).missing.length);
  assert.throws(() => coverage(desktop, [{ theme: "dark" }]));
  assert.throws(() => coverage(desktop, [{ ...rows[0], login: "reauth", network: "offline" }]));
});

it("checks feasibility through third-axis constraints against independent small enumeration", () => {
  const values = ["0","1"];
  const model = { axes: { a: values, b: values, c: values },
    exclusions: values.map(c => ({ when: { a: "0", b: "1", c }, reason: "incompatible" })) };
  const all = [...combinations(model)];
  assert.equal(all.length, 6);
  const rows = pairwise(model);
  assert.equal(coverage(model, rows).total, 11);
  for (const x of all) for (const [a,b] of [["a","b"],["b","c"],["a","c"]] as const)
    assert.ok(rows.some(r => r[a] === x[a] && r[b] === x[b]));
  assert.throws(() => pairwise({ ...model, exclusions: [{ when: {}, reason: "  " }] }));
});

it("rejects malformed rows and unsupported evidence", () => {
  for (const bad of [{ ms: -1 }, { attempt: 0 }, { status: "invalid", reason: " " }, { v: 2 },
    { commit: "short" }, { axes: { x: 1 } }, { evidence: "signed" }, { status: "ok" },
    { steps: [{ name: "lost", status: "fail", shot: null }] }])
    assert.equal(result.safeParse({ ...row, ...bad }).success, false);
  assert.throws(() => manifest.parse([]));
  assert.throws(() => exceptions.parse([{ id: row.id, expires: "2026-02-30", reason: "bad date" }]));
  assert.throws(() => exceptions.parse([{ id: row.id, expires: "2026-12-30", reason: "" }]));
});

it("rejects duplicate IDs, gaps and changes in identity across attempts", () => {
  assert.throws(() => merge(plan, [row,row], [], commit));
  assert.throws(() => merge([...plan,...plan], [], [], commit));
  assert.throws(() => merge(plan, [{ ...row, attempt: 2 }], [], commit));
  assert.throws(() => merge(plan, [row,{ ...row, attempt: 2, axes: {} }], [], commit));
  assert.throws(() => merge([{ id: row.id, platform: "win32-x64" }], [row], [], commit));
});

it("keeps failures across retry and distinguishes missing, blocked and invalid", () => {
  const report = merge(manifest.parse(["draft","b","i","m","n"]), [
    { ...row, attempt: 2 }, fail, { ...fail, id: "b", status: "blocked" },
    { ...fail, id: "i", status: "invalid" }, { ...fail, id: "n", status: "not-run" },
  ], [], commit);
  assert.deepEqual(report.counts, { pass: 0, fail: 1, blocked: 1, "not-run": 2, invalid: 1 });
  assert.equal(report.errors.length, 5);
  assert.equal(report.cases[0]?.flaky, true);
  assert.deepEqual(report.cases[0]?.attempts.map(a => a.status), ["fail","pass"]);
  assert.equal(featureMap(report.cases).find(m => m.key === "draft")?.executed.length, 0);
});

it("enforces expiry, scope and commit even when excepted", () => {
  const rule = { id: row.id, expires: "2026-12-26", reason: "fixture repair", status: "fail" as const };
  assert.equal(merge(plan, [fail], [rule], commit, rule.expires).errors.length, 0);
  assert.ok(merge(plan, [fail], [rule], commit, "2026-12-27").errors.length);
  assert.ok(merge(plan, [], [rule], commit, rule.expires).errors.length);
  assert.ok(merge(plan, [fail], [rule], "b".repeat(40), rule.expires).errors.length);
});

it("merges offline screenshots from separate shards and exercises gate exit codes", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "regression-"));
  const out = dir.path;
  const expected = join(out, "expected.json");
  const file = join(out, "results.jsonl");
  const other = join(out, "two", "results.jsonl");
  mkdirSync(join(out, "two"));
  const run = (mode: string, source = out) => spawnSync(process.execPath, [join(import.meta.dirname, "run.mjs"),
    mode, "--out", out, "--commit", commit, "--results", source, "--expected", expected],
    { timeout: 10000, encoding: "utf8" }).status;
  writeFileSync(expected, JSON.stringify(["draft","b"]));
  writeFileSync(file, JSON.stringify(row));
  assert.equal(run("gate"), 1);
  writeFileSync(other, "bad");
  assert.equal(run("gate"), 2);
  writeFileSync(other, JSON.stringify(row));
  assert.equal(run("gate"), 2);
  writeFileSync(other, JSON.stringify({ ...row, id: "b", commit: "b".repeat(40) }));
  assert.equal(run("gate"), 1);
  const withShot = (shot: string) => JSON.stringify({ ...row, id: "b", steps: [{ ...row.steps[0], shot }] });
  writeFileSync(other, withShot("../shot.png"));
  assert.equal(run("gate"), 2);
  writeFileSync(other, withShot("shot.png"));
  writeFileSync(join(out, "two", "shot.png"), Buffer.from("89504e470d0a1a0a", "hex"));
  assert.equal(run("gate"), 1); // Two rows cannot stand in for the full product.
  assert.equal(run("report"), 0);
  assert.equal(run("gate", join(out, "merged.jsonl")), 1);
  const page = readFileSync(join(out, "index.html"), "utf8");
  assert.ok(page.includes("data:image/png;base64,"));
  assert.ok(page.includes("&lt;b&gt;draft&lt;/b&gt;"));
  assert.ok(!page.includes("${copy."));
});

it("links reviewed scenarios without counting a whole flow or simulated parity as covered", () => {
  const sample = merge([], [
    { ...row, id: "risk-1", suite: "risk", evidence: "electron", axes: { draft: "unsent", activity: "jobs" } },
    { ...row, id: "pairs-001-menu", suite: "pairs", axes: {} },
    { ...row, id: "mac.launch", suite: "journey", axes: {}, platform: "darwin-x64", features: ["first"] },
    { ...row, id: "smoke-test", axes: { fixture: "window-theme" } },
  ], [], commit);
  const map = featureMap(sample.cases);
  for (const key of ["draft","generate","context","launch","theme"])
    assert.equal(map.find(m => m.key === key)?.executed.length, 1);
  assert.equal(map.find(m => m.key === "first")?.gaps.length, 3);
  assert.equal(map.find(m => m.key === "windows")?.executed.length, 0);
});

it("enumerates the complete risk projection without traversing the full desktop model", async () => {
  const { riskModel } = await import("../model/index.ts");
  const rows = [...combinations(riskModel)];
  assert.equal(new Set(rows.map(r => "risk-" + Object.values(r).join("-"))).size, 144);
  assert.equal(coverage(riskModel, rows).missing.length, 0);
});
