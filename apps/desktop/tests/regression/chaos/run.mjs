import { parseArgs } from "node:util";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import electron from "electron";
import { generation, verifyGeneration, shrink } from "./model.mjs";

const { values } = parseArgs({ options: Object.fromEntries(
  ["out", "shard", "commit", "seed", "cases", "soak", "only", "replay"].map(k => [k, { type: "string" }])) });
const out = resolve(values.out ?? "chaos-results");
const commit = values.commit ?? execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const platform = process.platform + "-" + process.arch;
const seed = Number(values.seed ?? 20261226), cases = Number(values.cases ?? 8);
const [part, total] = (values.shard ?? "1/1").split("/").map(Number);
assert.match(commit, /^[a-f0-9]{40}$/);
assert.ok(Number.isSafeInteger(seed) && Number.isSafeInteger(cases) && cases > 0);
assert.ok(Number.isInteger(part) && Number.isInteger(total) && part >= 1 && part <= total);
const seconds = { quick: 0, release: 900, long: 7200 }[values.soak ?? "quick"];
assert.ok(Number.isInteger(seconds));
mkdirSync(out, { recursive: true });
const tests = fileURLToPath(new URL("../../", import.meta.url));
const plan = [];
function add(name, flow, assertion, run, evidence = "electron", index = seed) {
  const axes = { fixture: "simulated", scenario: name, seed: String(index) };
  const id = ["chaos", platform, name, index].join("-");
  plan.push({ meta: { id, suite: "smoke", platform, flow, axes }, assertion, evidence, run });
}

function launch(root, script, args = [], extra = {}, timeout = 45000) {
  return new Promise(resolve => {
    const flags = ["--user-data-dir=" + root, "--disable-background-networking", "--no-proxy-server",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"];
    if (process.platform === "linux" && process.env.CHAOS_NO_SANDBOX === "1") flags.push("--no-sandbox");
    const child = spawn(electron, [...flags, join(tests, script + ".mjs"), ...args], {
      env: { ...process.env, OD_SMOKE_ROOT: root, ...extra }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", expired = false;
    const timer = setTimeout(() => { expired = true; child.kill("SIGKILL"); }, timeout);
    child.stdout.on("data", chunk => { stdout = (stdout + chunk).slice(-8192); });
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8192); });
    child.on("error", () => { stderr = "spawn failed"; });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const location = stderr.match(/([\w-]+\.m?js:\d+:\d+)/)?.[1] ?? "";
      const failure = stdout.match(/^FAIL ([\w.-]+)/m)?.[1];
      resolve({ code, signal, stdout, reason: expired ? "timeout" : failure ??
        (code === 0 && /^PASS /m.test(stdout) ? "" : "exit-" + (signal ?? code) + "-" + location) });
    });
  });
}
async function isolated(fn) {
  const root = mkdtempSync(join(tmpdir(), "od-chaos-"));
  try { return await fn(root); }
  finally { await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); }
}
async function check(...args) {
  const result = await launch(...args);
  if (result.reason) throw Error(result.reason);
}
for (const [name, flow, script, mode, assertion] of [
  ["switch", "account", "account-switch", "switch", "Account B cannot see A's storage and switching back restores A"],
  ["refresh", "login", "account-switch", "reauth", "Refresh preserves dirty editors and keeps expired sessions isolated"],
  ["download-switch", "account", "account-switch", "download", "Declining a switch keeps the editor and active download"],
  ["project", "project", "project-windows", "continue", "Duplicate project reuses owner and both drafts receive quit consent"],
  ["update", "update", "project-windows", "update", "Either dirty editor vetoes install before WAL flush and window retirement"],
  ["offline", "recover", "studio-recovery", "", "Reconnect preserves unsent text and submits one recovery request"],
  ["resume", "download", "download-resume", "", "Resumed native and worker bytes match or changed resource is cancelled"],
  ["flush", "quit", "quit-flush", "throw", "WAL exception returns editor to idle before successful retry"],
]) add(name, flow, assertion, () => isolated(root => check(root, script + "-smoke", mode ? [mode] : [])));

for (let i = 0; i < cases; i++) {
  const index = seed + i;
  add("generate", "generate", "Exactly one outbox start, at most one upload commit and successful binding for the owner", async () => {
    const trace = generation(index);
    try { assert.equal(verifyGeneration(trace), "SUCCEEDED"); }
    catch (e) {
      const minimal = await shrink(trace, async candidate => {
        try { verifyGeneration(candidate); return false; } catch (err) { return err.message === e.message; }
      });
      writeFileSync(join(out, "generate-" + index + ".json"), JSON.stringify(minimal));
      throw e;
    }
  }, "simulated", index);
}
if (seconds) add("soak-" + seconds, "native", "Sibling churn preserves text, releases windows, bounds listeners, timers, active resources and heap and exits cleanly",
  () => isolated(root => check(root, "regression/chaos/soak", [], { CHAOS_SECONDS: String(seconds), CHAOS_SEED: String(seed),
    CHAOS_SAMPLES: join(out, "samples.jsonl") }, (seconds + 90) * 1000)));

const selected = plan.filter(({ meta }, i) => (!values.only || values.only.split(",").includes(meta.axes.scenario)) && i % total === part - 1);
assert.ok(selected.length, "empty shard");
writeFileSync(join(out, "expected.json"), JSON.stringify(selected.map(x => x.meta), null, 2), { flag: "wx" });
for (const { meta, assertion, run, evidence } of selected) {
  const start = performance.now();
  let reason;
  try { await run(); } catch (error) {
    reason = String(error.message).split("\n")[0].replace(/[^\w. -]/g, "").slice(0, 120) || "assertion failed";
    if (error.code && error.code !== "ERR_ASSERTION") reason = error.code;
    process.exitCode = 1;
  }
  const status = reason ? "fail" : "pass";
  const row = { ...meta, v: 1, commit, evidence, ms: Math.round(performance.now() - start), attempt: 1, status, reason,
    steps: [{ name: meta.axes.scenario, status, shot: null, assertion }] };
  appendFileSync(join(out, "results.jsonl"), JSON.stringify(row) + "\n");
  console.log(meta.id, status, row.ms, reason ?? "");
}
