import { emitResult } from "../../ci/receipts.mjs";
import { knownLimit } from "./limitations.mjs";
import { advisory } from "./advisory.mjs";
import { release } from "node:os";
import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { policy } from "./policy.mjs";
import { saveError } from "./evidence.mjs";
import { distribute, generate, minimize, unavailable, signed, locations } from "./plan.mjs";
import { sandbox } from "./sandbox.mjs";
import { staging } from "./staging.mjs";

const { values } = parseArgs({ options: Object.fromEntries(
  ["out","commit","seed","cases","shard"].map(name => [name, { type: "string" }])) });
const { out, commit, seed = commit, cases = "1000", shard = "1/1" } = values;
assert(out && /^[a-f0-9]{40}$/.test(commit) && /^\d+$/.test(cases) && Number(cases) <= 10000);
const [index, total] = shard.split("/").map(Number);
assert(/^\d+\/\d+$/.test(shard) && index > 0 && index <= total);
const failures = join(out, "failures");
mkdirSync(failures, { recursive: true });
const history = [join(import.meta.dirname, "failures"), failures, process.env.OD_EDGE_HISTORY].filter(Boolean).filter(existsSync);
if (index === 1 && !process.env.OD_EDGE_ONLY) writeFileSync(join(out, "advisory.json"), JSON.stringify(await advisory()));
const platform = process.platform + "-" + process.arch;
const hosted = process.platform === "darwin" && process.env.GITHUB_ACTIONS === "true" &&
  process.env.RUNNER_ENVIRONMENT === "github-hosted" && release().startsWith("24.");
const seeds = new Map();
for (const dir of history) {
  const saved = join(dir, "seeds.json");
  if (existsSync(saved)) for (const [key, count] of JSON.parse(readFileSync(saved))) {
    assert(typeof key === "string" && Number.isInteger(count) && count >= 0 && count <= 10000);
    seeds.set(key, Math.max(seeds.get(key) ?? 0, count));
  }
}
for (const key of seed.split(",")) seeds.set(key, Math.max(seeds.get(key) ?? 0, Number(cases)));
const corpus = new Map();
for (const [key, count] of seeds) {
  for (const entry of generate(key, count, history)) corpus.set(entry.key, entry);
}
writeFileSync(join(failures, "seeds.json"), JSON.stringify([...seeds]));
const all = [...corpus.values()].flatMap(c => {
  const targets = c.family === "risk" || process.platform === "darwin" ? [platform] : ["darwin-arm64", "darwin-x64"];
  return targets.map(p => {
    const flow = c.action === "reinstall" ? "uninstall" :
      ["dmg", "home", "system", "overwrite", "image", "case-sensitive"].includes(c.action) ? "install" : "update";
    return { id: "edge.mac." + c.key + "." + p, suite: c.family, flow, platform: p,
      axes: { action: c.action, pathParts: c.parts.join(",") } };
  });
});
const timings = process.env.OD_EDGE_TIMINGS ? JSON.parse(readFileSync(process.env.OD_EDGE_TIMINGS)) : {};
const selected = (process.env.OD_EDGE_ONLY || undefined)?.split(",");
const filtered = selected ? all.filter(row => (selected.includes(row.axes.action) || selected.includes(row.id)) &&
  (process.env.OD_EDGE_MINIMAL !== "1" || !row.axes.pathParts)) : all;
assert(filtered.length, "Empty edge selection");
const plan = distribute(filtered, total, timings)[index - 1];
if (index === 1 && !process.env.OD_EDGE_ONLY) writeFileSync(join(out, "policy.json"), JSON.stringify(policy(seed, Number(cases) >= 1000 ? 100000 : 500)));
writeFileSync(join(out, "expected.json"), JSON.stringify(plan, null, 2));
writeFileSync(join(out, "seeds.json"), JSON.stringify({ seed, cases, shard }));
const file = join(out, "results.jsonl");
appendFileSync(file, "");
const attempts = new Map();
for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
  const row = JSON.parse(line);
  assert.equal(row.commit, commit);
  attempts.set(row.id, row.attempt);
}

async function run(row, parts) {
  const { action } = row.axes;
  const start = Date.now();
  let status = "pass", reason, assertion, evidence = "simulated", phase = "fixture";
  const diagnostics = join(out, "diagnostics", row.id, String(Date.now()));
  const phases = [];
  const observe = name => {
    phases.push(name);
    phase = name;
    console.log("EDGE_PHASE", row.id, phase);
  };
  try {
    if (Object.hasOwn(unavailable, action) && !hosted) reason = unavailable[action];
    else if (row.suite === "journey" && !hosted) reason = "Requires GitHub-hosted macOS 15 on the target architecture.";
    else if (row.suite === "journey" && !locations.includes(action) && !["invalid","dialog","quarantine"].includes(action) && !Object.hasOwn(unavailable, action) && !signed.includes(action) && !process.env.OD_MAC_DMG) reason = "Missing internal DMG.";
    else if (action === "quarantine" && !(process.env.OD_MAC_BETA2_DMG && process.env.OD_MAC_BETA2_SHA256)) reason = "Missing verified beta.2 DMG.";
    else if (signed.includes(action) && !(process.env.OD_MAC_NEW_ZIP && process.env.OD_MAC_NEW_SHA256 && process.env.OD_MAC_BETA2_DMG && process.env.OD_MAC_BETA2_SHA256)) reason = "Missing verified beta.2 DMG or beta.3 ZIP.";
    if (reason) status = "blocked";
    else {
      const fn = row.suite === "risk" ? staging : (await import("./native.mjs")).native;
      assertion = await sandbox(parts, b => fn(action, { ...b, observe, diagnostics }), action);
      if (action === "dialog") evidence = "electron";
      else if (row.suite === "journey" && !locations.includes(action) && action !== "invalid") evidence = signed.includes(action) || action === "quarantine" ? "signed" : "packaged";
    }
  } catch (error) {
    const tool = error.blocked ? undefined : saveError(diagnostics, error);
    if (phases.length && row.suite === "journey") evidence = signed.includes(action) ? "signed" : "packaged";
    status = error.blocked ? "blocked" : "fail";
    reason = error.blocked ? error.message : error.message === "sentinel changed" ? error.message :
      (tool ? tool + "-" : "") + (error.code ?? error.name) + " during " + phase + " at " + (error.stack?.match(/(sandbox|native|staging|signed)\.mjs:\d+/)?.[0] ?? phase);
  }
  const log = ["launch.log", "sample.log"].map(name => join(diagnostics, name))
    .filter(existsSync).map(file => readFileSync(file, "utf8")).join("\n");
  const limitation = status === "fail" && knownLimit(action, parts, reason, log);
  if (limitation) reason = "Known limitation — " + limitation + " (" + reason + ")";
  if (status === "pass" && ((action === "only-install" && ["punctuation", "backslash"].includes(parts.join(","))) ||
      (action === "only-home" && ["symbols", "caret"].includes(parts.join(","))))) {
    console.log("::notice::Previously limited Mac path now passes " + row.id);
  }
  return { v: 1, ...row, commit, status, evidence, ms: Date.now() - start, reason, phases, knownLimitation: limitation || undefined,
    steps: [{ name: action, status, assertion, shot: null }] };
}
const until = Date.now() + Number(process.env.OD_EDGE_BUDGET ?? 86400) * 1000;
const shrunk = new Map();
const seen = new Set();
const firstOfKind = [], rest = [];
for (const row of plan) {
  (seen.has(row.axes.action) ? rest : firstOfKind).push(row);
  seen.add(row.axes.action);
}
for (const row of [...firstOfKind, ...rest.reverse()]) {
  const { action, pathParts } = row.axes;
  const parts = pathParts ? pathParts.split(",") : [];
  function save(result) {
    const attempt = (attempts.get(row.id) ?? 0) + 1;
    attempts.set(row.id, attempt);
    // The log is a second recovery stream when cancellation prevents artifact upload.
    console.log("EDGE_RESULT", JSON.stringify({ ...result, attempt }));
    emitResult(file, { ...result, attempt });
  }
  if (Date.now() > until) {
    save({ v: 1, ...row, commit, status: "not-run", reason: "Runner time budget reached", evidence: "simulated", ms: 0, steps: [] });
    process.exitCode = 1;
    continue;
  }
  const first = await run(row, parts);
  save(first);
  timings[row.id] = first.ms;
  if (first.status !== "fail") continue;
  const failureFile = join(failures, row.id + ".json");
  writeFileSync(failureFile, JSON.stringify({ seed, action, parts, reason: first.reason, commit, minimization: "pending" }));
  process.exitCode = 1;
  if (process.env.OD_EDGE_ONCE === "1") {
    writeFileSync(failureFile, JSON.stringify({ seed, action, parts, reason: first.reason, commit, minimization: "fixed probe" }));
    continue;
  }
  const retry = await run(row, parts);
  save(retry);
  const minimal = retry.reason === first.reason ? await minimize(parts, async p => {
    const key = JSON.stringify([action, p, first.reason]);
    if (!shrunk.has(key)) {
      const result = await run(row, p);
      shrunk.set(key, result.status === "fail" && result.reason === first.reason);
    }
    return shrunk.get(key);
  }) : parts;
  writeFileSync(failureFile, JSON.stringify({ seed, action, parts: minimal, original: parts,
    flaky: retry.status === "pass", reason: first.reason, commit }, null, 2));
}

writeFileSync(join(out, "timings.json"), JSON.stringify(timings));
