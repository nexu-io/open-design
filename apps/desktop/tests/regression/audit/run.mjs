import { emitResult } from "../ci/receipts.mjs";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { native, ranked } from "./plan.mjs";
import { rules } from "./checks.mjs";
import { sequence } from "./random.mjs";

const { values } = parseArgs({ options: Object.fromEntries(
  ["out","shard","commit","seed","cases"].map(k => [k, { type: "string" }])) });
const { out, shard = "1/1", seed = "20261226", cases = "32", commit } = values;
const [part, total] = shard.split("/").map(Number);
if (!out || !/^[0-9a-f]{40}$/.test(commit ?? "") || !/^[1-9]\d*\/[1-9]\d*$/.test(shard) ||
    part > total || !Number.isSafeInteger(total) || !/^\d{1,16}$/.test(seed) ||
    !/^\d+$/.test(cases) || +cases > 10000) throw Error("Expected --out DIR --shard i/n --commit SHA --seed N --cases N");

const platform = process.platform + "-" + process.arch;
const controls = [
  ["conversation", "quit", "对话页挂载 beforeunload 后，重建输入框仍会询问且取消后文字保留"],
  ["restore", "native", "不支持硬链接时，首次创建设置不会覆盖并发恢复的文件", ["restore"]],
];
const generated = Array.from({ length: +cases }, (_, i) =>
  ["sequence-" + seed + "-" + i, "native", "每次保存、故障和重开后，读回的设置都与最近成功版本相同", sequence(seed, i)]);
const staticCases = Object.entries(rules).map(([id, assertion]) => ["check-" + id, "native", assertion]);
const plan = [...ranked, ...controls, ...(native[process.platform] ?? []), ...staticCases, ...generated]
  .filter((_, i) => i % total === part - 1);
if (!plan.length) throw Error("Empty shard");
const identity = ([key, flow, , ops]) => ({
  id: "smoke:audit@" + key + "-" + platform, flow, suite: "smoke", platform,
  axes: { probe: key, services: "local substitutes", ...(ops && { operations: ops.join(",") }) },
});
mkdirSync(out, { recursive: true });
const results = join(out, "results.jsonl");
writeFileSync(join(out, "expected.json"), JSON.stringify(plan.map(identity), null, 2), { flag: "wx" });
writeFileSync(results, "", { flag: "wx" });
const linux = process.platform === "linux";
const inherited = ["PATH","SystemRoot","WINDIR","COMSPEC","PATHEXT","ProgramFiles","ProgramData","PSModulePath","PROCESSOR_ARCHITECTURE","NUMBER_OF_PROCESSORS","DISPLAY","XAUTHORITY","LD_LIBRARY_PATH","XDG_DATA_DIRS","LANG","LC_ALL"];
const base = Object.fromEntries(inherited.filter(k => process.env[k]).map(k => [k, process.env[k]]));
const editor = ["popup","remount","shadow","conversation","profile"];
const binary = plan.some(([key]) => editor.includes(key)) ? (await import("electron")).default : "";
let failures = 0;
for (const test of plan) {
  const [key, flow, assertion, ops] = test;
  const gui = editor.includes(key);
  const begin = performance.now();
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "od-audit-")));
  try {
    const args = gui ? [...(linux ? ["--no-sandbox","--disable-gpu"] : []),
      "--user-data-dir=" + join(root, "user"), join(import.meta.dirname, "editor.mjs"), key]
      : [join(import.meta.dirname, "child.mjs"), key, root, flow, ...(ops ? [ops.join(",")] : [])];
    const env = { ...base, OD_AUDIT_ROOT: root, HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
      XDG_CONFIG_HOME: root, XDG_CACHE_HOME: root, TMPDIR: root, TMP: root, TEMP: root };
    const child = spawnSync(gui ? binary : process.execPath, args,
      { timeout: flow === "install" ? 40000 : gui ? 30000 : 20000, killSignal: "SIGKILL", env, encoding: "utf8", windowsHide: true });
    const clean = !child.error && !child.signal;
    const unsupported = clean && ((key === "shadow" && [0, 13].includes(child.status)) ||
      (key === "remount" && child.status === 12));
    const markers = child.stdout?.split(/\r?\n/).filter(line => line.startsWith("PASS ")) ?? [];
    const status = unsupported ? "blocked" : clean && child.status === 0 && markers.length === 1 &&
      markers[0] === "PASS " + key ? "pass" : "fail";
    const row = { v: 1, ...identity(test), status, evidence: gui ? "electron" : "simulated", commit,
      ms: Math.round(performance.now() - begin), attempt: 1, steps: [{ name: key, status, shot: null, assertion }] };
    if (unsupported) row.reason = key === "remount" ? "已知限制 · 同值新输入框需要网页离开保护" : "已知限制 · 暂不支持 Shadow DOM 编辑器";
    if (status === "fail") {
      failures++;
      let detail = child.error?.code ?? child.signal ?? (child.status === 0 ? "missing or duplicate PASS" : "exit " + child.status);
      if (!gui && child.status === 1 && child.stdout?.startsWith("{")) {
        const info = JSON.parse(child.stdout);
        detail = info.failure + (info.location ? " " + info.location : "");
        if (info.sample) {
          detail += " minimal=" + info.sample.join(",");
          appendFileSync(join(out, "replay.jsonl"), JSON.stringify({ id: row.id, seed, ops, ...info }) + "\n");
        }
      }
      row.reason = assertion + " (" + detail + ")";
      console.log(key, detail);
    }
    emitResult(results, row);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
}
console.log(platform, plan.length, "cases,", failures, "failures");
if (failures) process.exitCode = 1;
