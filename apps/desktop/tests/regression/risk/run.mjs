// Each shard owns its output directory. A restart reuses only its own case profile.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import electron from "electron";

const { values } = parseArgs({ options: {
  out: { type: "string" }, commit: { type: "string" }, shard: { type: "string", default: "1/1" },
} });
const [index, count] = values.shard.split("/").map(Number);
if (!values.out || !/^[a-f0-9]{40}$/.test(values.commit) || !/^[1-9]\d*\/[1-9]\d*$/.test(values.shard) ||
    index > count || count > 144) throw Error("Expected --out DIR --commit SHA --shard i/n (one-based)");
const output = resolve(values.out);
mkdirSync(output, { recursive: true });
const results = join(output, "results.jsonl");
const prior = new Map();
if (existsSync(results)) for (const line of readFileSync(results, "utf8").split("\n").filter(Boolean)) {
  const row = JSON.parse(line);
  prior.set(row.id, Math.max(row.attempt, prior.get(row.id) ?? 0));
}
const flows = { idle: "project", download: "download", update: "update", switch: "account", quit: "quit", jobs: "generate" };
const matrix = [];
for (const login of ["valid", "expired", "reauth", "switched"])
  for (const windows of ["1", "2", "3"])
    for (const draft of ["none", "unsent"])
      for (const activity of Object.keys(flows)) matrix.push({ login, windows, draft, activity });

function alive(pid) {
  try { process.kill(-pid, 0); return true; }
  catch (error) { if (error.code === "ESRCH") return false; throw error; }
}
async function launch(root, axes, restart, deadline) {
  const linux = process.platform === "linux";
  const flags = linux ? ["--no-sandbox", "--disable-gpu", ...(!process.env.DISPLAY ? ["--ozone-platform=headless"] : [])] : [];
  const child = spawn(electron, [...flags, "--user-data-dir=" + join(root, "profile"), join(import.meta.dirname, "case.mjs")], {
    detached: linux, stdio: "ignore",
    env: { ...process.env, HOME: root, XDG_CONFIG_HOME: root, XDG_CACHE_HOME: root,
      OD_RISK: JSON.stringify({ root, axes, restart }) },
  });
  const timer = setTimeout(() => {
    if (child.pid && linux) process.kill(-child.pid, "SIGKILL");
    else child.kill("SIGKILL");
  }, Math.max(1, deadline - Date.now()));
  const code = await new Promise(resolve => {
    child.once("error", () => resolve(-1));
    child.once("close", resolve);
  });
  clearTimeout(timer);
  if (linux && child.pid) {
    for (let i = 0; i < 30 && alive(child.pid); ++i) await delay(50);
    if (alive(child.pid)) {
      process.kill(-child.pid, "SIGKILL");
      return "Electron process group did not drain";
    }
  }
  if (code !== 0) return Date.now() >= deadline ? "case timed out" : "Electron exited without completing";
  if (!existsSync(join(root, restart ? "reopened" : "complete"))) return "missing completion checkpoint";
}

for (const [i, axes] of matrix.entries()) {
  if (i % count !== index - 1) continue;
  const id = "risk-" + Object.values(axes).join("-");
  const started = Date.now();
  const root = mkdtempSync(join(tmpdir(), "od-risk-"));
  const log = join(root, "steps");
  let reason, steps = [];
  try {
    reason = await launch(root, axes, false, started + 22000);
    if (!reason && axes.activity === "update" && axes.draft === "none")
      reason = await launch(root, axes, true, started + 22000);
    if (existsSync(log)) steps = readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line));
    if (steps.at(-1)?.status === "fail") reason = steps.at(-1).name;
    if (!steps.length) reason ??= "Electron failed before the first checkpoint";
  } catch { reason = "runner or fixture error"; }
  finally { rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
  const status = reason ? steps.length ? "fail" : "blocked" : "pass";
  if (reason) process.exitCode = 1;
  const ms = Date.now() - started;
  appendFileSync(results, JSON.stringify({ v: 1, id, suite: "risk", flow: flows[axes.activity], axes,
    status, evidence: "electron", platform: process.platform + "-" + process.arch, commit: values.commit,
    ms, attempt: (prior.get(id) ?? 0) + 1, steps, reason }) + "\n");
  console.log(id, status, ms, reason ?? "");
}
