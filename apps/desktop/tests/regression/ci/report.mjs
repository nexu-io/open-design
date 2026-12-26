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
const failed = new Set();
const cases = discover();
for (const [runner, platform] of Object.entries(runners)) {
  const smoke = manifest(cases, platform);
  excluded.push(...smoke.excluded);
  for (const suite of ["smoke", "risk", "pairs", "journey", "native"]) {
    if ((suite === "journey" || suite === "native") && platform === "linux-x64") continue;
    const folder = "regression-data-" + runner + "-" + suite;
    const dir = join(root, folder);
    const file = join(dir, "results.jsonl");
    const expected = join(dir, "expected.json");
    const raw = existsSync(expected) ? read(expected) : [];
    const list = suite === "smoke" ? smoke.expected : raw.cases ?? raw;
    if (!list.length || !existsSync(expected) || !existsSync(file)) errors.push("Missing plan or results for " + folder);
    if (suite === "risk" && list.length !== 144) errors.push("Incomplete risk matrix on " + platform);
    if (list.length) plan.push(...list);
    else plan.push({ id: folder + ".missing", suite: suite === "native" ? "journey" : suite, platform });
    if (!existsSync(file)) continue;
    const ids = new Set(list.map(c => c.id ?? c));
    const rows = readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(s => JSON.parse(s));
    const applicable = [];
    const mutex = new Map((suite === "smoke" ? smoke.excluded : []).map(c => [c.id, c.reason]));
    for (const row of rows) {
      if ((suite !== "native" && row.suite !== suite) || row.platform !== platform || row.commit !== commit) errors.push("Mismatched " + folder);
      // Incompatible host/fixture pairs are still displayed. Never accept a runtime skip as an exclusion.
      if (mutex.has(row.id) && row.status === "invalid" && mutex.get(row.id) === row.reason) {
        mutex.delete(row.id);
        continue;
      }
      if (!ids.has(row.id)) errors.push("Unplanned case " + row.id);
      if (row.status === "fail") failed.add(row.id);
      if (row.status === "pass" && failed.has(row.id)) flaky.add(row.id);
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
    "--commit", commit, "--expected", expected, ...args], { stdio: "inherit" }).status;
}
if (aggregate("report", ["--results", root]) !== 0 || !existsSync(join(out, "index.html")))
  throw Error("Report generation failed");
const gate = aggregate("gate", inputs);
const summary = read(join(out, "report.json"));
const features = read(join(out, "features.json"));
const gaps = features.filter(f => !f.executed.length).map(f => f.key);
const counts = Object.entries(summary.counts).map(([key, n]) => key + " " + n).join(" · ");
if (gate !== 0) errors.push(...read(join(out, "gate.json")).errors);
const lines = ["## Desktop regression", counts,
  "Features exercised " + (features.length - gaps.length) + "/" + features.length,
  "Uncovered features " + (gaps.join(", ") || "none"),
  "Unstable cases " + ([...flaky].join(", ") || "none"),
  "Gate issues " + errors.length, ...errors.slice(0, 30).map(e => "- " + e)];
writeFileSync(join(out, "summary.md"), lines.join("\n\n") + "\n");
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, readFileSync(join(out, "summary.md")));
if (gate !== 0 || errors.length) process.exitCode = 1;
