import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generate, minimize, unavailable, signed } from "./plan.mjs";
import { sandbox } from "./sandbox.mjs";
import { staging } from "./staging.mjs";

const { values } = parseArgs({ options: Object.fromEntries(
  ["out","commit","seed","cases","shard"].map(name => [name, { type: "string" }])) });
const { out, commit, seed = commit, cases = "12", shard = "1/1" } = values;
assert(out && /^[a-f0-9]{40}$/.test(commit) && /^\d+$/.test(cases) && Number(cases) <= 10000);
const [index, total] = shard.split("/").map(Number);
assert(/^\d+\/\d+$/.test(shard) && index > 0 && index <= total);
const failures = join(out, "failures");
mkdirSync(failures, { recursive: true });
const history = [join(import.meta.dirname, "failures"), failures].filter(existsSync);
const platform = process.platform + "-" + process.arch;
const hosted = process.platform === "darwin" && process.env.GITHUB_ACTIONS === "true" &&
  process.env.RUNNER_ENVIRONMENT === "github-hosted" && process.env.ImageOS === "macos15";
const plan = generate(seed, Number(cases), history).flatMap(c => {
  const targets = c.family === "risk" || process.platform === "darwin" ? [platform] : ["darwin-arm64", "darwin-x64"];
  return targets.map(p => {
    const flow = c.action === "reinstall" ? "uninstall" :
      ["dmg", "home", "system", "overwrite", "image", "case-sensitive"].includes(c.action) ? "install" : "update";
    return { id: "edge.mac." + c.key + "." + p, suite: c.family, flow, platform: p,
      axes: { action: c.action, pathParts: c.parts.join(",") } };
  });
}).filter((_, i) => i % total === index - 1);
writeFileSync(join(out, "expected.json"), JSON.stringify(plan, null, 2));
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
  let status = "pass", reason, assertion, evidence = "simulated";
  try {
    if (Object.hasOwn(unavailable, action)) reason = unavailable[action];
    else if (row.suite === "journey" && !hosted) reason = "Requires GitHub-hosted macOS 15 on the target architecture.";
    else if (row.suite === "journey" && !existsSync(join(import.meta.dirname, "native.mjs"))) reason = "Missing native harness.";
    else if (row.suite === "journey" && action !== "full" && !process.env.OD_MAC_DMG) reason = "Missing internal DMG.";
    else if (signed.includes(action) && !(process.env.OD_MAC_NEW_ZIP && process.env.OD_MAC_SHA256)) reason = "Missing verified beta.2 DMG or beta.3 ZIP.";
    if (reason) status = "blocked";
    else {
      const fn = row.suite === "risk" ? staging : (await import("./native.mjs")).native;
      assertion = await sandbox(parts, b => fn(action, b));
      if (row.suite === "journey" && action !== "full") evidence = signed.includes(action) ? "signed" : "packaged";
    }
  } catch (error) {
    status = error.blocked ? "blocked" : "fail";
    reason = error.blocked ? error.message : error.message === "sentinel changed" ? error.message :
      (error.code ?? error.name) + " at " + (error.stack?.match(/(sandbox|native|staging|signed)\.mjs:\d+/)?.[0] ?? "fixture");
  }
  return { v: 1, ...row, commit, status, evidence, ms: Date.now() - start, reason,
    steps: [{ name: action, status, assertion, shot: null }] };
}
for (const row of plan) {
  const { action, pathParts } = row.axes;
  const parts = pathParts ? pathParts.split(",") : [];
  function save(result) {
    const attempt = (attempts.get(row.id) ?? 0) + 1;
    attempts.set(row.id, attempt);
    appendFileSync(file, JSON.stringify({ ...result, attempt }) + "\n");
  }
  const first = await run(row, parts);
  save(first);
  if (first.status !== "fail") continue;
  process.exitCode = 1;
  const retry = await run(row, parts);
  save(retry);
  const minimal = retry.reason === first.reason ? await minimize(parts, async p => {
    const result = await run(row, p);
    return result.status === "fail" && result.reason === first.reason;
  }) : parts;
  writeFileSync(join(failures, row.id + ".json"), JSON.stringify({ action, parts: minimal, original: parts,
    flaky: retry.status === "pass", reason: first.reason, commit }, null, 2));
}
