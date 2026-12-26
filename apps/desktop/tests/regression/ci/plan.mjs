import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const runners = {
  "ubuntu-latest": "linux-x64", "macos-15": "darwin-arm64",
  "macos-15-intel": "darwin-x64", "windows-2025": "win32-x64",
};
export const extensions = ["env", "upgrade", "chaos", "input", "audit"];
export const edge = suite => suite.startsWith("edge-");
export const extraWindows = suite => ["windows-recovery", "windows-moves"].includes(suite);
export const sampled = suite => edge(suite) || extensions.includes(suite) || extraWindows(suite);
export const batch = quick => quick ? 5 : 1000;
const file = "timing-profile.json";
const read = path => JSON.parse(readFileSync(path, "utf8"));
const profile = folder => existsSync(join(folder, file)) ? read(join(folder, file)) : {};

// Estimate wall time for one random draw including baseline seeds, fixed
// checks and shrinking. Reserve 15 minutes for checkout and package setup.
export function matrix(quick, rates = {}) {
  const jobs = [];
  for (const [os, platform] of Object.entries(runners)) {
    const linux = os === "ubuntu-latest";
    const suites = quick ? (linux ? ["smoke", "risk", "edge-files", "audit-static"] : [])
      : ["smoke", "risk", "pairs", "edge-files", ...extensions];
    if (!linux && !quick) suites.push("journey", "native");
    if (!linux && !(quick && os === "macos-15-intel"))
      suites.push(os === "windows-2025" ? "edge-windows" : "edge-mac");
    if (!quick && os === "windows-2025") suites.push("windows-recovery", "windows-moves");
    for (const suite of suites) {
      const key = os + "-" + suite;
      const estimate = rates[key] ?? (suite === "edge-windows" ? 18000 : suite === "edge-mac" ? 9000 : 200);
      if (!Number.isFinite(estimate) || estimate <= 0) throw Error("Invalid timing for " + key);
      const parts = extraWindows(suite) ? (suite === "windows-moves" ? 8 : 4) : !quick && edge(suite) ? Math.min(24, Math.ceil(estimate * batch(false) / 1800000)) : 1;
      for (let i = 1; i <= parts; i++) jobs.push({
        os, platform, suite, key, shard: quick && suite === "risk" ? "1/5" : i + "/" + parts,
        artifact: "regression-data-" + key + (parts === 1 ? "" : "-" + i + "-of-" + parts),
      });
    }
  }
  return jobs;
}

export function schedule(dir, quick, output = process.env.GITHUB_OUTPUT) {
  mkdirSync(dir, { recursive: true });
  const jobs = matrix(quick, profile(dir));
  writeFileSync(join(dir, "jobs.json"), JSON.stringify(jobs));
  const independent = jobs.filter(job => !job.os.startsWith("macos-"));
  appendFileSync(output, "jobs=" + JSON.stringify(independent) + "\n");
}
