import { emitResult } from "../ci/receipts.mjs";
import { parseArgs } from "node:util";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { once } from "node:events";
import electron from "electron";
import { generate } from "./matrix.mjs";
import { verify } from "./verify.mjs";

const { values: { out, shard = "1/1", commit } } = parseArgs({
  options: { out: { type: "string" }, shard: { type: "string" }, commit: { type: "string" } },
});
const [part, total] = shard.split("/").map(Number);
if (!out || !/^[a-f0-9]{40}$/.test(commit) || !/^[1-9]\d*\/[1-9]\d*$/.test(shard) || part > total)
  throw Error("Expected --out DIR --commit SHA --shard i/n (one-based)");
const dir = resolve(out);
mkdirSync(dir, { recursive: true });
const rows = generate();
const results = join(dir, "results.jsonl");
writeFileSync(results, "", { flag: "wx" });
writeFileSync(join(dir, "plan.json"), JSON.stringify({ ...verify(rows), rows }));
const flags = process.env.OD_PAIRS_ISOLATED_LINUX === "1" && process.platform === "linux"
  ? ["--no-sandbox", "--disable-gpu"] : [];
const flows = { login:"login", project:"project", generate:"generate", menu:"native", settings:"native",
  download:"download", update:"update", link:"native", network:"recover", crash:"recover", restart:"recover" };
const assertions = {
  login: "Expected account, theme, window count and initial draft are visible",
  link: "Opening the link preserves the current editor draft",
  project: "The intended project opens with the original draft",
  generate: "Exactly one generation request was submitted",
  menu: "Editable context menu labels and ordering match the selected language",
  settings: "Desktop preferences use the selected language and saved values",
  download: "Storage checks and saved bytes match the selected destination scenario",
  update: "One local feed request yields the localized update notice",
  network: "The requested project recovers without duplicate submission or sibling draft loss",
  crash: "The local recovery view exposes the localized retry action",
  restart: "Safe mode, persisted draft and reopened editor match the saved state",
};
const platform = process.platform + "-" + process.arch;
const nativeOnly = ["mac-accessibility-crash","dock-taskbar","notification-center"];
const rowId = i => "pairs-" + String(i + 1).padStart(3, "0");
const selected = [...rows.entries()].filter(([i]) => i % total === part - 1);
const features = { login:["browser","theme"], generate:["generate"], menu:["context"],
  download:["download","folder"], update:["update"], link:["links"], crash:["health"], restart:["draft"] };
const expected = selected.flatMap(([i,axes]) => Object.entries(flows).map(([name,flow]) => ({
  id:rowId(i) + "-" + name + "." + platform, suite:"pairs", flow, axes, platform,
  features:features[name] ?? (name==="project" && axes.entry==="resume" ? ["resume"] :
    name==="network" && axes.network!=="online" ? ["offline"] : []),
})));
if (part===1) for (const feature of nativeOnly) {
  expected.push({ id:"pairs-" + feature + "." + platform, suite:"pairs", flow:"native", axes:{feature}, platform });
}
writeFileSync(join(dir,"expected.json"),JSON.stringify(expected,null,2));
writeFileSync(join(dir,"exclusions.json"),"[]\n");
function record(row) {
  emitResult(results, { v:1, suite:"pairs", evidence:"simulated",
    platform, commit, attempt:1, ...row, id:row.id + "." + platform });
  if (["fail","blocked"].includes(row.status)) process.exitCode = 1;
}

async function launch(root, id, axes, phase) {
  const child = spawn(electron, [...flags, "--user-data-dir=" + root, join(import.meta.dirname, "scenario.mjs")], {
    env: { ...process.env, OD_PAIR: JSON.stringify({ root, id, axes, phase, dir }) },
    stdio: "ignore", detached: process.platform !== "win32",
  });
  let expired = false;
  const timeout = setTimeout(() => {
    expired = true;
    if (process.platform === "win32") child.kill();
    else { try { process.kill(-child.pid, "SIGKILL"); } catch { /* already exited */ } }
  }, 35000);
  try {
    const [code, signal] = await once(child, "exit");
    return !expired && !signal && code === 0 && readFileSync(join(root, phase + ".done"), "utf8") === "PASS " + phase;
  }
  catch { return false; }
  finally { clearTimeout(timeout); }
}
async function run(axes, i) {
  const id = rowId(i);
  const root = mkdtempSync(join(realpathSync(tmpdir()), "od-pair-"));
  try {
    const ok = await launch(root, id, axes, "exercise");
    const restarted = ok && await launch(root, id, axes, "restart");
    let state = {};
    try { state = JSON.parse(readFileSync(join(root, "steps.json"), "utf8")); } catch { /* launch failure */ }
    for (const [name, flow] of Object.entries(flows)) {
      const step = state[name];
      const complete = name === "restart" ? restarted : ok;
      const status = complete ? step?.status ?? "fail" : "fail";
      const reason = step?.reason ?? (existsSync(join(root, "failure.txt")) ? readFileSync(join(root, "failure.txt"), "utf8") : ok && !restarted ? "Restart failed or timed out" : "Electron launch, timeout or prior step failure");
      const extra = (name === "network" ? ["disconnected","offline"] : name === "restart" ? ["safe"] : [])
        .map(key => ({ name:key, status:"pass", shot:id + "-" + key + ".png" }))
        .filter(s => existsSync(join(dir,s.shot)));
      record({ id:id + "-" + name, axes, flow, status, ms:step?.ms ?? 0,
        steps:[...extra,{ name:"Electron " + name + " · local Studio/account/generation, simulated OS inputs" +
          (flags.length ? " · 未启用系统沙箱" : ""), status, assertion:step && assertions[name], shot:step?.shot ?? null }],
        ...(status === "pass" ? {} : { reason }) });
    }
  } finally { rmSync(root, { recursive:true, force:true, maxRetries:3 }); }
}
for (const [i, axes] of selected) await run(axes, i);
if (part === 1) for (const feature of nativeOnly) {
  record({ id:"pairs-" + feature, flow:"native", axes:{ feature }, status:"not-run", ms:0,
    reason:"Requires native packaged journey", steps:[{ name:feature, status:"not-run", shot:null }] });
}
