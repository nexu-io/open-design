import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { installer } from "./package.mjs";

const [suite, out, shard, commit] = process.argv.slice(2);
const platform = process.platform + "-" + process.arch;
const journey = suite === "journey";
const folder = journey || suite === "native" ? suite + "/" + (process.platform === "darwin" ? "mac" : "windows") : suite;
const runner = resolve("apps/desktop/tests/regression", folder, "run.mjs");
const file = join(out, "results.jsonl");
mkdirSync(out, { recursive: true });

function blocked(reason) {
  const kind = suite === "native" ? "journey" : suite;
  writeFileSync(join(out, "expected.json"), JSON.stringify([{ id: suite + ".setup." + platform, suite: kind, platform }]));
  writeFileSync(file, JSON.stringify({ v: 1, id: suite + ".setup." + platform, suite: kind,
    flow: journey ? "install" : "native", axes: { shard }, status: suite === "native" ? "not-run" : "blocked", evidence: "simulated",
    platform, commit, ms: 0, attempt: 1, steps: [], reason }) + "\n");
  console.error(reason);
  process.exitCode = 1;
}

async function main() {
  if (!existsSync(runner)) return blocked("Missing " + folder + "/run.mjs");
  const args = [runner, "--out", out, "--shard", shard, "--commit", commit];
  if (journey || suite === "native") {
    try {
      args.push(...await installer(platform, suite === "native"));
      if (journey && process.platform === "darwin" && !process.env.OD_PACKAGE_PATH) args.push("--electron", createRequire(runner)("electron"));
    } catch (error) {
      const code = error.code ?? error.status ?? "error";
      return blocked("Installer setup or digest check failed (" + code + ")");
    }
  }
  const result = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (!existsSync(file) || !readFileSync(file, "utf8").trim()) return blocked("Runner returned no results");
  const rows = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  if (journey && process.env.OD_PACKAGE_PATH) {
    if (!rows.some(row => row.evidence === "signed" && row.flow === "install" && row.status === "pass"))
      process.exitCode = 1;
    writeFileSync(join(out, "package.sha256"), process.env.OD_PACKAGE_SHA256);
  }
  if (result.status !== 0 || rows.some(row => row.platform !== platform || row.commit !== commit ||
      row.suite !== (suite === "native" ? "journey" : suite) || !["pass", "invalid"].includes(row.status) ||
      (journey && !process.env.OD_PACKAGE_PATH && row.evidence === "signed"))) process.exitCode = 1;
}
await main();
