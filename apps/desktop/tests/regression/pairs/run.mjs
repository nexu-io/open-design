import { parseArgs } from "node:util";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  appendFileSync(results, JSON.stringify({ v:1, suite:"pairs", evidence:"simulated",
    platform, commit, attempt:1, ...row, id:row.id + "." + platform }) + "\n");
  if (["fail","blocked"].includes(row.status)) process.exitCode = 1;
}

async function launch(root, id, axes, phase) {
  const child = spawn(electron, [...flags, "--user-data-dir=" + root, join(import.meta.dirname, "scenario.mjs")], {
    env: { ...process.env, OD_PAIR: JSON.stringify({ root, id, axes, phase, dir }) },
    stdio: "ignore", detached: process.platform !== "win32",
  });
  const timeout = setTimeout(() => {
    if (process.platform === "win32") child.kill();
    else { try { process.kill(-child.pid, "SIGKILL"); } catch { /* already exited */ } }
  }, 35000);
  try { return (await once(child, "exit"))[0] === 0; }
  catch { return false; }
  finally { clearTimeout(timeout); }
}
async function run(axes, i) {
  const id = rowId(i);
  const root = mkdtempSync(join(tmpdir(), "od-pair-"));
  try {
    const ok = await launch(root, id, axes, "exercise");
    const restarted = ok && await launch(root, id, axes, "restart");
    let state = {};
    try { state = JSON.parse(readFileSync(join(root, "steps.json"), "utf8")); } catch { /* launch failure */ }
    for (const [name, flow] of Object.entries(flows)) {
      const step = state[name];
      const status = step?.status ?? "blocked";
      const reason = step?.reason ?? (ok && !restarted ? "Restart failed or timed out" : "Electron launch, timeout or prior step failure");
      const extra = (name === "network" ? ["disconnected","offline"] : name === "restart" ? ["safe"] : [])
        .map(key => ({ name:key, status:"pass", shot:id + "-" + key + ".png" }))
        .filter(s => existsSync(join(dir,s.shot)));
      record({ id:id + "-" + name, axes, flow, status, ms:step?.ms ?? 0,
        steps:[...extra,{ name:"Electron " + name + " · local Studio/account/generation, simulated OS inputs" +
          (flags.length ? " · 未启用系统沙箱" : ""), status, shot:step?.shot ?? null }],
        ...(status === "pass" ? {} : { reason }) });
    }
  } finally { rmSync(root, { recursive:true, force:true, maxRetries:3 }); }
}
for (const [i, axes] of selected) await run(axes, i);
if (part === 1) for (const feature of nativeOnly) {
  record({ id:"pairs-" + feature, flow:"native", axes:{ feature }, status:"not-run", ms:0,
    reason:"Requires native packaged journey", steps:[{ name:feature, status:"not-run", shot:null }] });
}
