import { verifyReceipts } from "../../apps/desktop/tests/regression/ci/receipts.mjs";
import { batch, sampled, extraWindows, edge as isEdge } from "../../apps/desktop/tests/regression/ci/plan.mjs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { installer } from "./package.mjs";

const [suite, out, shard, commit] = process.argv.slice(2);
const platform = process.platform + "-" + process.arch;
const journey = suite === "journey";
const edge = isEdge(suite);
const quick = process.env.GITHUB_EVENT_NAME === "pull_request";
const seed = quick ? 20261226 : Number(process.env.OD_REGRESSION_SEED ?? (parseInt(commit.slice(0, 7), 16) + 1));
if (!Number.isSafeInteger(seed) || seed < 1) throw Error("Invalid regression seed");
const cases = batch(quick);
const extra = extraWindows(suite);
const folder = extra ? "edge/windows" : edge ? suite.replace("-", "/") : journey || suite === "native" ? suite + "/" + (process.platform === "darwin" ? "mac" : "windows") : suite;
const runner = resolve("apps/desktop/tests/regression", folder, extra ? "followup.mjs" : "run.mjs");
const file = join(out, "results.jsonl");
mkdirSync(out, { recursive: true });

function blocked(reason) {
  const kind = sampled(suite) ? "smoke" : suite === "native" ? "journey" : suite;
  writeFileSync(join(out, "expected.json"), JSON.stringify([{ id: suite + ".setup." + platform, suite: kind, platform }]));
  writeFileSync(file, JSON.stringify({ v: 1, id: suite + ".setup." + platform, suite: kind,
    flow: journey ? "install" : "native", axes: { shard }, status: sampled(suite) || suite === "native" ? "not-run" : "blocked", evidence: "simulated",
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
  if (process.env.GITHUB_STEP_SUMMARY && readFileSync(join(out, "replay.txt")).length < 48000)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, "    " + line);
}

async function main() {
  if (!existsSync(runner)) return blocked("Missing " + folder + "/run.mjs");
  const args = [runner, "--out", out, "--shard", shard, "--commit", commit];
  if (extra) args.splice(1, args.length, out, shard, ...(suite === "windows-moves" ? ["moves"] : []));
  else if (sampled(suite)) args.push("--seed", String(seed));
  if (edge) args.push("--cases", String(cases));
  if (suite === "chaos" && !quick) args.push("--soak", "release");
  const history = process.env.HISTORY;
  if (edge && history && existsSync(history + ".json")) {
    const timings = resolve(history + ".json");
    if (suite === "edge-windows") args.push("--timings", timings);
    else process.env.OD_EDGE_TIMINGS = timings;
  }
  if (edge && history && existsSync(history)) {
    if (suite === "edge-windows") args.push("--history", resolve(history));
    if (suite === "edge-mac") process.env.OD_EDGE_HISTORY = resolve(history);
    if (suite === "edge-files") {
      const corpus = join(runner, "..", "failures");
      mkdirSync(corpus, { recursive: true });
      for (const name of readdirSync(history)) if (/^[0-9a-f]{64}\.json$/.test(name))
        copyFileSync(join(history, name), join(corpus, "cached-" + name));
    }
  }
  if (extra || journey || suite === "native" || suite === "edge-windows" || suite === "edge-mac") {
    try {
      if (process.platform === "darwin" && process.env.OD_MAC_BATCH === "1" && !process.env.OD_PACKAGE_PATH) {
        if (journey && !process.env.OD_MAC_DMG) return blocked("Missing shared internal Mac image");
        if (journey) args.push("--dmg", process.env.OD_MAC_DMG);
      } else {
        args.push(...await installer(platform, suite === "native", edge || extra));
      }
      if (journey && process.platform === "darwin" && !process.env.OD_PACKAGE_PATH) args.push("--electron", createRequire(runner)("electron"));
    } catch (error) {
      const code = error.code ?? error.status ?? "error";
      return blocked("Installer setup or digest check failed (" + code + ")");
    }
  }
  const start = Date.now();
  const result = spawnSync(process.execPath, args, { stdio: "inherit",
    env: extra ? { ...process.env, OD_TEST_COMMIT: commit } : process.env });
  if (!existsSync(file) || !readFileSync(file, "utf8").trim()) {
    // Keep the independently generated plan when a child dies before its
    // first row. The aggregator will mark every planned case not-run.
    const plan = join(out, "expected.json");
    if (!existsSync(plan)) return blocked("Runner returned no results");
    if (!existsSync(file)) writeFileSync(file, "");
    if (edge) summarize("not-run", "Runner stopped before its first result");
    writeFileSync(join(out, "runner-failed"), "No results");
    process.exitCode = 1;
    return;
  }
  const rows = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  try {
    if (result.error || result.signal || result.status === null) throw Error("Runner terminated before completion");
    verifyReceipts(out, rows);
  } catch (error) {
    writeFileSync(join(out, "runner-failed"), error.message);
    console.error(error.message);
    process.exitCode = 1;
  }
  if (edge) {
    const expected = join(out, "expected.json");
    const plan = existsSync(expected) ? JSON.parse(readFileSync(expected, "utf8")) : [];
    const ids = new Set(rows.map(row => row.id));
    if (!(plan.cases ?? plan).length || (plan.cases ?? plan).some(c => !ids.has(c.id ?? c))) {
      summarize("not-run", "Incomplete edge case plan or results");
      process.exitCode = 1;
    } else if (result.status !== null) {
      writeFileSync(join(out, "duration.json"), JSON.stringify(Date.now() - start));
    }
    let blockedCount = 0;
    for (const row of rows) {
      if (["pass", "invalid"].includes(row.status)) continue;
      if (row.status !== "fail" && ++blockedCount > 3) continue;
      const trace = join(out, "failures", row.id + ".json");
      const detail = /^[a-z0-9_@.-]+$/i.test(row.id) && existsSync(trace)
        ? JSON.parse(readFileSync(trace, "utf8")) : {};
      const minimal = detail.parts ?? detail.input ?? detail.axes ?? row.minimalRepro;
      summarize(row.id, [row.reason, minimal && JSON.stringify(minimal)].filter(Boolean).join(" "));
    }
  }
  if (journey && process.env.OD_PACKAGE_PATH) {
    if (!rows.some(row => row.evidence === "signed" && row.flow === "install" && row.status === "pass"))
      process.exitCode = 1;
    writeFileSync(join(out, "package.sha256"), process.env.OD_PACKAGE_SHA256);
  }
  if (result.status !== 0 || rows.some(row => row.platform !== platform || row.commit !== commit ||
      (!sampled(suite) && row.suite !== (suite === "native" ? "journey" : suite)) || !["pass", "invalid"].includes(row.status) ||
      (journey && !process.env.OD_PACKAGE_PATH && row.evidence === "signed"))) process.exitCode = 1;
}
await main();
