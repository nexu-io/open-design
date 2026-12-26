import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { discover, manifest } from "../smoke/registry.mjs";

const runners = {
  "ubuntu-latest": "linux-x64", "macos-15": "darwin-arm64",
  "macos-15-intel": "darwin-x64", "windows-2025": "win32-x64",
};
const [root, out, commit] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const read = file => JSON.parse(readFileSync(file, "utf8"));
const plan = [], excluded = [], inputs = [], errors = [], flaky = new Set();
const signed = {
  "darwin-arm64": process.env.SIGNED_ARM64, "darwin-x64": process.env.SIGNED_INTEL,
  "win32-x64": process.env.SIGNED_WINDOWS,
};
const failed = new Set(), passed = new Set();
const cases = discover();
const replays = [];
for (const [runner, platform] of Object.entries(runners)) {
  const smoke = manifest(cases, platform);
  excluded.push(...smoke.excluded);
  const edge = platform === "linux-x64" ? "edge-files" : platform === "win32-x64" ? "edge-windows" : "edge-mac";
  for (const suite of ["smoke", "risk", "pairs", "journey", "native", edge]) {
    if ((suite === "journey" || suite === "native") && platform === "linux-x64") continue;
    const folder = "regression-data-" + runner + "-" + suite;
    const dir = join(root, folder);
    const file = join(dir, "results.jsonl");
    const replay = join(dir, "replay.txt");
    if (suite === edge && existsSync(replay))
      replays.push(...readFileSync(replay, "utf8").trim().split("\n").map(line => "    " + line));
    const expected = join(dir, "expected.json");
    const raw = existsSync(expected) ? read(expected) : [];
    const list = suite === "smoke" ? smoke.expected : raw.cases ?? raw;
    if (!list.length || !existsSync(expected) || !existsSync(file)) errors.push("Missing plan or results for " + folder);
    if (suite === "risk" && list.length !== 144) errors.push("Incomplete risk matrix on " + platform);
    if (list.length) plan.push(...list);
    else plan.push({ id: folder + ".missing", suite: suite === edge ? "smoke" : suite === "native" ? "journey" : suite, platform });
    if (!existsSync(file)) continue;
    if (existsSync(join(dir, "runner-failed"))) errors.push("Runner failed in " + folder);
    if (suite === "journey" && signed[platform]) {
      const digest = join(dir, "package.sha256");
      if (!/^[a-f0-9]{64}$/.test(signed[platform]) || !existsSync(digest) ||
          readFileSync(digest, "utf8").trim() !== signed[platform]) errors.push("Signed package mismatch on " + platform);
    }
    const ids = new Set(list.map(c => c.id ?? c));
    const rows = readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(s => JSON.parse(s));
    const applicable = [];
    const mutex = new Map((suite === "smoke" ? smoke.excluded : []).map(c => [c.id, c.reason]));
    for (const row of rows) {
      if ((suite !== edge && row.suite !== (suite === "native" ? "journey" : suite)) || row.platform !== platform || row.commit !== commit) errors.push("Mismatched " + folder);
      // Incompatible host/fixture pairs are still displayed. Never accept a runtime skip as an exclusion.
      if (mutex.has(row.id) && row.status === "invalid" && mutex.get(row.id) === row.reason) {
        mutex.delete(row.id);
        continue;
      }
      if (!ids.has(row.id)) errors.push("Unplanned case " + row.id);
      if (row.status === "fail") failed.add(row.id);
      if (row.status === "pass") passed.add(row.id);
      if (failed.has(row.id) && passed.has(row.id)) flaky.add(row.id);
      applicable.push(JSON.stringify(row));
    }
    for (const id of mutex.keys()) errors.push("Missing platform disposition " + id);
    const selected = join(dir, "applicable.jsonl");
    writeFileSync(selected, applicable.join("\n") + "\n");
    inputs.push("--results", selected);
  }
}
const expected = join(out, "expected.json");
writeFileSync(expected, JSON.stringify(plan));
writeFileSync(join(out, "excluded.json"), JSON.stringify(excluded));
const report = resolve(import.meta.dirname, "../report/run.mjs");
function aggregate(mode, args) {
  return spawnSync(process.execPath, [report, mode, "--out", out, "--shard", "1/1",
    "--commit", commit, "--expected", expected,
    ...(process.env.OD_PREVIOUS ? ["--previous", process.env.OD_PREVIOUS] : []), ...args], { stdio: "inherit" }).status;
}
if (aggregate("report", ["--results", root]) !== 0 || !existsSync(join(out, "index.html")))
  throw Error("Report generation failed");
const gate = aggregate("gate", inputs);
const summary = read(join(out, "report.json"));
const features = read(join(out, "features.json"));
const gaps = features.filter(f => !f.executed.length).map(f => f.key);
const counts = Object.entries(summary.counts).map(([key, n]) => key + " " + n).join(" · ");
if (gate !== 0) errors.push(...read(join(out, "gate.json")).errors);
const coverage = read(join(out, "feature-coverage.json"));
const missingFeatures = new Set(coverage.missing.map(row => row.feature));
if (!process.env.OD_PREVIOUS) errors.push("Missing previous desktop-next-v* release tag");
const changes = process.env.OD_PREVIOUS ? read(join(out, "changes.json")).changes : [];
const added = changes.filter(change => change.kind === "added");
const witnessed = added.filter(change => !missingFeatures.has(change.key) &&
  features.some(f => f.key === change.key && f.executed.length));
const lines = ["## Desktop regression since " + (process.env.OD_PREVIOUS || "unknown release"),
  "New features with assertion evidence " + (process.env.OD_PREVIOUS ? witnessed.length + "/" + added.length : "baseline unavailable"),
  "New features without full evidence " + (added.filter(c => !witnessed.includes(c)).map(c => c.key).join(", ") || "none"),
  counts, ...replays,
  "Failed cases " + ([...failed].slice(0, 30).join(", ") || "none"),
  "Features exercised " + (features.length - gaps.length) + "/" + features.length,
  "Uncovered features " + (gaps.join(", ") || "none"),
  "Unstable cases " + ([...flaky].join(", ") || "none"),
  "Gate issues " + errors.length, ...errors.slice(0, 30).map(e => "- " + e)];
writeFileSync(join(out, "summary.md"), lines.join("\n\n") + "\n");
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, readFileSync(join(out, "summary.md")));
if (gate !== 0 || errors.length) process.exitCode = 1;
