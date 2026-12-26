import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { installer } from "./package.mjs";

const [suite, out, shard, commit] = process.argv.slice(2);
const platform = process.platform + "-" + process.arch;
const journey = suite === "journey";
const edge = ["edge-windows", "edge-mac", "edge-files"].includes(suite);
const quick = process.env.GITHUB_EVENT_NAME === "pull_request";
const seed = quick ? 20261226 : parseInt(commit.slice(0, 7), 16) + 1;
const cases = quick ? 5 : 100;
const folder = edge ? suite.replace("-", "/") : journey || suite === "native" ? suite + "/" + (process.platform === "darwin" ? "mac" : "windows") : suite;
const runner = resolve("apps/desktop/tests/regression", folder, "run.mjs");
const file = join(out, "results.jsonl");
mkdirSync(out, { recursive: true });

function blocked(reason) {
  const kind = edge ? "smoke" : suite === "native" ? "journey" : suite;
  writeFileSync(join(out, "expected.json"), JSON.stringify([{ id: suite + ".setup." + platform, suite: kind, platform }]));
  writeFileSync(file, JSON.stringify({ v: 1, id: suite + ".setup." + platform, suite: kind,
    flow: journey ? "install" : "native", axes: { shard }, status: edge || suite === "native" ? "not-run" : "blocked", evidence: "simulated",
    platform, commit, ms: 0, attempt: 1, steps: [], reason }) + "\n");
  console.error(reason);
  if (edge) summarize("not-run", reason);
  process.exitCode = 1;
}

function summarize(id, reason) {
  const safe = str => String(str).replace(/(?:https?|file):\S+|\S+@\S+|(?:[A-Za-z]:)?[/\\]\S+/gi, "[redacted]")
    .replace(/[^\p{L}\p{N} ._:=,>-]/gu, " ").slice(0, 600);
  const line = [suite, platform, "seed", seed, "cases", cases, safe(id), safe(reason)].join(" ") + "\n";
  appendFileSync(join(out, "replay.txt"), line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, "    " + line);
}

async function main() {
  if (!existsSync(runner)) return blocked("Missing " + folder + "/run.mjs");
  const args = [runner, "--out", out, "--shard", shard, "--commit", commit];
  if (edge) args.push("--seed", String(seed), "--cases", String(cases));
  if (journey || suite === "native" || suite === "edge-windows" || suite === "edge-mac") {
    try {
      args.push(...await installer(platform, suite === "native", edge));
      if (journey && process.platform === "darwin" && !process.env.OD_PACKAGE_PATH) args.push("--electron", createRequire(runner)("electron"));
    } catch (error) {
      const code = error.code ?? error.status ?? "error";
      return blocked("Installer setup or digest check failed (" + code + ")");
    }
  }
  const result = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (!existsSync(file) || !readFileSync(file, "utf8").trim()) return blocked("Runner returned no results");
  const rows = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  if (edge) {
    const expected = join(out, "expected.json");
    const plan = existsSync(expected) ? JSON.parse(readFileSync(expected, "utf8")) : [];
    const ids = new Set(rows.map(row => row.id));
    if (!(plan.cases ?? plan).length || (plan.cases ?? plan).some(c => !ids.has(c.id ?? c))) {
      summarize("not-run", "Incomplete edge case plan or results");
      process.exitCode = 1;
    }
    for (const row of rows) {
      if (["pass", "invalid"].includes(row.status)) continue;
      const trace = join(out, "failures", row.id + ".json");
      const detail = /^[a-z0-9_.-]+$/i.test(row.id) && existsSync(trace)
        ? JSON.parse(readFileSync(trace, "utf8")) : {};
      const minimal = detail.parts ?? detail.axes ?? row.minimalRepro;
      summarize(row.id, [row.reason, minimal && JSON.stringify(minimal)].filter(Boolean).join(" "));
    }
  }
  if (journey && process.env.OD_PACKAGE_PATH) {
    if (!rows.some(row => row.evidence === "signed" && row.flow === "install" && row.status === "pass"))
      process.exitCode = 1;
    writeFileSync(join(out, "package.sha256"), process.env.OD_PACKAGE_SHA256);
  }
  if (result.status !== 0 || rows.some(row => row.platform !== platform || row.commit !== commit ||
      (!edge && row.suite !== (suite === "native" ? "journey" : suite)) || !["pass", "invalid"].includes(row.status) ||
      (journey && !process.env.OD_PACKAGE_PATH && row.evidence === "signed"))) process.exitCode = 1;
}
await main();
