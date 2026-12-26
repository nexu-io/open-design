import { emitResult } from "../ci/receipts.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import electron from "electron";
import { discover, expectedPasses } from "../smoke/registry.mjs";
import { verdict } from "../smoke/verdict.mjs";
const registered = discover();
import { checkChildren } from "./children.mjs";
import { operations, generation, verifyGeneration, shrink } from "./model.mjs";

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
      env: { ...process.env, ...(script.endsWith("/resume") ? { TMPDIR: root, TEMP: root, TMP: root } : {}), OD_SMOKE_ROOT: root, ...extra }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", expired = false;
    const timer = setTimeout(() => { expired = true; child.kill("SIGKILL"); }, timeout);
    child.stdout.on("data", chunk => { stdout = (stdout + chunk).slice(-8192); });
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8192); });
    child.on("error", () => { stderr = "spawn failed"; });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const location = stderr.match(/([\w-]+\.m?js:\d+:\d+)/)?.[1] ?? "";
      const stage = [...stdout.matchAll(/^PASS ([a-zA-Z-]+)(?: ([a-zA-Z-]+))?/gm)].at(-1);
      const checkpoint = stage ? [stage[1], stage[2]].filter(Boolean).join("-") : "startup";
      if (stdout.includes("OBSERVED deferred-enable")) console.log("Deferred editor re-enable after checkpoint failure");
      if (code && script === "project-windows-smoke") console.log("Project check stopped after", checkpoint, location,
        stderr.includes("AssertionError") ? "assertion" : "exit");
      if (stdout.includes("WITNESS retained")) console.log("Trusted edit retained after leave check");
      const observed = stdout.includes("WITNESS trusted edit") && /late draft lost|editor destroyed with late input/.test(stderr);
      const stages = [...stdout.matchAll(/^PASS (worker|native) (partial|ignored|changed)/gm)].map(m => m[1] + "." + m[2]);
      const failure = observed ? "trusted-edit-lost" :
        stderr.includes("trusted input not witnessed") ? "input-not-witnessed" : stdout.match(/^FAIL ([\w.-]+)/m)?.[1];
      const smoke = registered.find(c => c.name + "-smoke" === script && c.mode === (args[0] || "default"));
      const count = smoke ? expectedPasses(smoke, 0, process.platform) : script.endsWith("/resume") ? 6 : 1;
      resolve({ code, signal, stdout, expired, reason: expired ? "timeout" + (stages.length ? "-after-" + stages.at(-1) : "") : failure ??
        (code === 0 && !signal ? verdict({stdout}, count) : "exit-" + (signal ?? code) + "-" + location) });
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
  if ([sequenceTest, processTest].includes(args[1])) await checkChildren(args[0]);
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
]) add(name, flow, assertion, () => isolated(root => check(root, name === "resume" ? "regression/chaos/resume" : script + "-smoke", mode ? [mode] : [], {}, name === "resume" ? 150000 : 45000)));

const sequenceTest = "regression/chaos/sequence";
for (const [name, flow, actions, assertion] of [
  ...["quit", "update", "switch"].filter(k => values.only?.split(",").includes("cancel-" + k)).map(k =>
    ["cancel-" + k, k === "switch" ? "account" : k, ["open", "cancel-" + k],
      "Cancelling " + k + " releases editor locks, preserves drafts and accepts typing in both windows within 7s"]),
  ["quota", "quit", ["open", "full", "slow", "input", "quit"], "After ENOSPC both visible editors accept typing without residual sheets at 7s and survive a busy checkpoint"],
  ["feed", "update", ["open", "input", "update", "update", "update", "update", "quit"], "Two windows plus double clicks issue one request per failure; 5xx, oversized, malformed and stalled feeds never reach installation"],
  ["handoff", "account", ["open", "switch", "open", "input", "refresh", "switch", "quit", "ipc", "reload"], "Concurrent login, refresh, reversed IPC and duplicate quit keep the new owner's draft"],
]) add(name, flow, assertion, () => isolated(root => {
  const extra = { CHAOS_TRACE: JSON.stringify(actions.map((op, i) => [op, i, 0])) };
  if (name === "quota" || name.startsWith("cancel-")) {
    extra.CHAOS_QUOTA = join(out, name + ".jsonl");
    if (process.platform === "darwin") {
      extra.CHAOS_SHEETS = join(root, "sheets.node");
      const headers = resolve(dirname(process.execPath), "../include/node");
      execFileSync("clang", ["-bundle", "-undefined", "dynamic_lookup", "-fobjc-arc", "-fblocks", "-framework", "Cocoa",
        "-I" + headers, fileURLToPath(new URL("./sheets.m", import.meta.url)), "-o", extra.CHAOS_SHEETS]);
    }
  }
  return check(root, sequenceTest, [], extra);
}));

for (const [entry, flow, sibling] of [
  ["refresh", "login"], ["menu", "project"], ["switch", "account"], ["close", "quit", true],
  ["retry", "recover", true], ["auto", "recover", true], ["duplicate", "project", true], ["update", "update"],
]) {
  const name = "late-" + entry;
  const actions = sibling ? ["open", name] : [name];
  add(name, flow, "Trusted text entered after the leave check is retained or editing is disabled until navigation settles",
    () => isolated(root => check(root, sequenceTest, [], { CHAOS_TRACE: JSON.stringify(actions.map(op => [op, 0, 0])) })));
}

const processTest = "regression/chaos/process";
const jitter = { CHAOS_JITTER: String(50 + Math.abs(seed % 151)) };
for (const fault of ["gpu", "network", "renderer"]) {
  add(fault, "recover", "Killed " + fault + " process recovers, committed draft readable, normal exit",
    () => isolated(root => check(root, processTest, [fault], jitter)));
}
add("main", "recover", "SIGKILL after durable commit permits relaunch with the same profile, lock and draft",
  () => isolated(async root => {
    const crash = await launch(root, processTest, ["main"], jitter);
    assert.ok(existsSync(join(root, "chaos-committed")));
    assert.ok(!crash.expired);
    assert.ok(crash.signal === "SIGKILL" || process.platform === "win32" && crash.code !== 0 && crash.reason !== "timeout");
    await checkChildren(root);
    await check(root, processTest, ["restart"]);
  }));
add("dual", "native", "Second launch forwards to the sole editor without changing its draft; the lock is reusable after exit",
  () => isolated(async root => {
    const first = launch(root, processTest, ["dual"], jitter, 30000);
    const deadline = performance.now() + 10000;
    while (!existsSync(join(root, "chaos-ready")) && performance.now() < deadline) await delay(20);
    const second = existsSync(join(root, "chaos-ready")) ? await launch(root, processTest, ["secondary"], {}, 15000) : undefined;
    const owner = await first;
    if (owner.reason || second?.reason !== "") throw Error(owner.reason || second?.reason || "missing owner");
    await checkChildren(root);
    await check(root, processTest, ["restart"]);
  }));

for (let i = 0; i < cases; i++) {
  const index = seed + i;
  add("sequence", "project", "Every action preserves expected owner, DOM text, window count, downloaded bytes and idle quit state before a clean exit", async () => {
    const trace = values.replay ? JSON.parse(readFileSync(values.replay, "utf8")) : operations(index);
    const replay = steps => isolated(async root => {
      const result = await launch(root, sequenceTest, [], { CHAOS_TRACE: JSON.stringify(steps) });
      if (!result.reason) await checkChildren(root);
      return result;
    });
    const first = await replay(trace);
    if (!first.reason) return;
    const path = join(out, "sequence-" + index + ".json");
    writeFileSync(path, JSON.stringify(trace));
    if (first.reason !== "timeout" && !values.replay) {
      const until = performance.now() + 90000;
      const minimal = await shrink(trace, async candidate => performance.now() < until && (await replay(candidate)).reason === first.reason);
      writeFileSync(join(out, "minimal-" + index + ".json"), JSON.stringify(minimal));
    }
    throw Error(first.reason);
  }, "electron", index);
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
  emitResult(join(out, "results.jsonl"), row);
  console.log(meta.id, status, row.ms, reason ?? "");
}
