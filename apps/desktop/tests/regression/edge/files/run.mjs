import { emitResult } from "../../ci/receipts.mjs";
import * as storage from "./storage.mjs";
import { sample, property, probe, disk, stream } from "./generate.mjs";
import { audit } from "./audit.mjs";
import { launch } from "./launch.mjs";
import * as fs from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";
import { sandbox, race, collision, orphan, check } from "./probes.mjs";
const { values } = parseArgs({
  options: Object.fromEntries(["out", "shard", "commit", "seed", "cases"].map((k) => [k, { type: "string" }])),
});
const out = resolve(values.out ?? "edge-results");
const commit = values.commit ?? execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const [shard, count] = (values.shard ?? "1/1").split("/").map(Number);
check(
  /^[a-f0-9]{40}$/.test(commit) &&
    Number.isInteger(count) &&
    count <= 256 &&
    Number.isInteger(shard) &&
    shard > 0 &&
    shard <= count,
  "invalid commit or shard",
);
const platform = process.platform + "-" + process.arch;
fs.mkdirSync(join(out, "failures"), { recursive: true });
const rows = join(out, "results.jsonl");
fs.writeFileSync(rows, "");
const seed = Number(values.seed ?? parseInt(commit.slice(0, 7), 16) + 1);
const cases = Number(values.cases ?? 1000);
check(
  Number.isSafeInteger(seed) &&
    seed >= 0 &&
    seed <= 0xffffffff &&
    Number.isInteger(cases) &&
    cases >= 1 &&
    cases <= 10000,
  "invalid seed or cases",
);
const tasks = [];
const keys = new Set();
function test(key, flow, assertion, fn, axes = {}, evidence = "simulated") {
  check(!keys.has(key), "duplicate case");
  keys.add(key);
  const family = key.split("@")[0];
  const feature =
    {
      legacy: "legacy",
      diagnostics: "diagnostics",
      agent: "agent",
      journal: "health",
      update: "update",
      restart: "crash",
      recovery: "rollback",
      instances: "draft",
      switch: "switch",
      login: "browser",
      folders: "folder",
      readonly: "folder",
      "startup.file": "startup",
      "startup.readonly": "startup",
      disk: flow === "download" ? "download" : "storage",
    }[family] ?? (flow === "download" ? "download" : flow === "recover" ? "storage" : undefined);
  const features = feature ? [feature] : [];
  tasks.push({
    key,
    fn,
    assertion,
    evidence,
    identity: { id: "edge.files." + key + "." + platform, flow, suite: "risk", axes, platform, features },
  });
}
test("ownership", "native", "每个文件操作均已登记归属依据和可执行用例", () => audit(keys));
for (const kind of ["swap-parent", "swap-file", "saved"])
  test(kind, "download", "清理保留替换文件、链接目标和用户刚保存的文件", () => sandbox((s) => race(kind, s)));
for (const [key, a, b] of [
  ["case", "a.txt", "A.txt"],
  ["unicode", "é.txt", "é.txt"],
  ["same", "a.txt", "a.txt"],
])
  test(key, "download", "并发发布保留两份下载和原件", () => sandbox((s) => collision(s, a, b)));
test("links", "recover", "清理不穿过目录链接", () => sandbox((s) => orphan(s, "links")));
test("layout", "recover", "中文数据目录重启后两个账号草稿独立", () =>
  sandbox((s) => storage.layout(s, "中文 数据")),
);
for (const [key, flow, assertion] of [
  ["corrupt", "recover", "损坏原库隔离后仍逐字节可读，新库可写且重启保留草稿"],
  ["legacy", "recover", "旧目录内容、时间、属性和目录项不变，离线包完整且拒绝覆盖"],
  ["restart", "recover", "强杀后回收中断更新，重置启动计数后不误报"],
  ["recovery", "recover", "旧恢复通知不会清掉新安装记录"],
  ["instances", "account", "两进程写入的不同草稿都能重新打开"],
  ["diagnostics", "native", "同名诊断导出只有一份成功，保留原有硬链接"],
  ["agent", "native", "仅回收和当前模拟配置相同的备份，保留不同版本"],
  ["journal", "recover", "撤销同意后旧进程不能恢复授权，锁冲突时仍可独立撤销"],
  ["update", "update", "启动回收中断包，含用户文件或链接的目录保留"],
  ["folders", "download", "拒绝失效目录、文件和链接，空间不足有明确分类"],
  ["readonly", "download", "只读目录不被采用且返回权限原因"],
])
  test(key, flow, assertion, () => sandbox(storage[key]));
for (const mode of ["file", "readonly"])
  test("startup." + mode, "recover", "数据目录不可用时提示原因与下一步，不泄露完整路径", () =>
    sandbox((s) => storage.startup(s, mode)),
  );
for (const [mode, flow, assertion] of [
  ["save", "download", "另存及并发保存保留原件，临时目录回收，重置下载位置"],
  ["concurrent", "download", "两窗口同名下载同时改目录，原目录内有两份完整文件"],
  ["login", "login", "失败登录清临时分区，其他分区数据不变"],
  ["switch", "account", "切换后账号隔离，旧草稿与用户文件保留"],
])
  test(
    mode,
    flow,
    assertion,
    () => sandbox((s) => launch(s, mode)),
    { backend: "local", dialogs: "simulated" },
    "electron",
  );
for (const [key, reason] of Object.entries({
  unc: "需要一次性 UNC 共享",
  mapped: "需要映射盘",
  shortname: "需要启用 8.3 的 NTFS 卷",
  cloud: "没有云盘占位文件提供程序",
  full: "无独立限额卷，容量预检另测",
  removable: "无可安全拔出的测试卷",
  sharing: "无独占持有句柄的操作系统夹具",
  factory: "beta.4 无整库恢复出厂入口",
}))
  test(key, "native", reason, () => ({ blocked: reason }));
// Exercise the exact filesystem primitive on nested links independently of system installers.
const ownership = JSON.parse(fs.readFileSync(new URL("./ownership.json", import.meta.url)));
for (const [path, rule] of Object.entries(ownership)) {
  const file = resolve(import.meta.dirname, "../../../../../..", path);
  if (!fs.existsSync(file)) continue; // The ownership check reports removed sources.
  const source = fs.readFileSync(file, "utf8");
  let index = 0;
  for (const match of source.matchAll(/\b(rmSync|rm)\([^;]*?recursive:\s*true[^;]*?\);/g)) {
    index++;
    const key = "recursive." + path.split("/").at(-1).split(".")[0] + "." + index;
    test(
      key,
      "native",
      "递归删除原语保留嵌套目录链接指向的外部文件",
      () => sandbox((s) => storage.recursive(s, match[1])),
      { sourceFile: path, primitive: match[1], ownerTest: rule.test },
    );
  }
}
const corpus = new URL("./failures/", import.meta.url);
const previous = join(out, "failures", "replay.json");
const replay = fs.existsSync(previous) ? JSON.parse(fs.readFileSync(previous)) : {};
for (const file of fs
  .readdirSync(corpus)
  .filter((f) => f.endsWith(".json"))
  .sort()) {
  const regressions = JSON.parse(fs.readFileSync(new URL(file, corpus)));
  for (const [key, { raw, family, index }] of Object.entries(regressions)) {
    const fn = family === "disk" ? (s) => disk(s, index) : property;
    test("history." + file.slice(0, -5) + "." + key, "download", "历史最小输入可安全保存", () => probe(fn, raw));
  }
}
for (const [key, { raw, family, index }] of Object.entries(replay)) {
  check(/^[a-z0-9-]+$/.test(key) && typeof raw === "string" && raw.length < 10000, "bad replay input");
  const fn = family === "disk" ? (s) => disk(s, index) : property;
  test("history.local." + key, "download", "上次失败的生成输入可安全保存", () => probe(fn, raw));
}
for (const current of new Set([20261226, seed])) {
  const next = stream(current);
  const total = current === seed ? cases : 5;
  for (let i = 0; i < total; i++) {
    const axes = { seed: String(current), sample: String(i) };
    const raw = sample(next);
    test(
      "disk@" + current + "." + i,
      i % 2 ? "download" : "recover",
      i % 2 ? "并发保存两份且原件不变" : i % 20 === 2 ? "恢复跳过非备份文件" : "设置和草稿跨重启保留",
      () => probe((text) => disk(text, i), raw),
      axes,
    );
    for (let j = 0; j < 100; j++) {
      const name = sample(next);
      test(
        "name@" + current + "." + i + "." + j,
        "download",
        "文件名合法且幂等，保留字符，账号路径隔离",
        () => probe(property, name),
        { ...axes, draw: String(j) },
      );
    }
  }
}
// All shards use identical estimates. Override with a frozen timing profile from a previous run.
const timings = process.env.OD_EDGE_TIMINGS ? JSON.parse(fs.readFileSync(process.env.OD_EDGE_TIMINGS)) : null;
const costs = Array(count).fill(0);
const selected = tasks.filter(({ key, evidence }) => {
  const group = key.split("@")[0];
  if (process.env.OD_EDGE_FILES_NO_NAMES === "1" && group === "name") return false;
  const weight = timings?.[group] ?? (evidence === "electron" ? 2500 : ({name: 0.01, disk: 6, journal: 750}[group] ?? 10));
  check(Number.isFinite(weight) && weight > 0, "invalid timing weight");
  const eligible = evidence === "electron" ? costs.slice(0, 3) : costs;
  const slot = eligible.indexOf(Math.min(...eligible));
  costs[slot] += weight;
  return slot === shard - 1;
});
const times = new Map();
const history = { ...replay };
fs.writeFileSync(join(out, "expected.json"), JSON.stringify(selected.map((t) => t.identity)));
const totals = { pass: 0, fail: 0, blocked: 0, "not-run": 0, invalid: 0 };
for (const { key, fn, identity, assertion, evidence } of selected) {
  const start = performance.now();
  let status = "pass",
    reason,
    timer;
  try {
    const r = await Promise.race([
      fn(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("timeout")), 60000);
      }),
    ]);
    if (r?.blocked) {
      status = "blocked";
      reason = r.blocked;
    }
  } catch (e) {
    status = "fail";
    reason = String(e.code ?? e.message).replace(/\.od-download-[\w-]{6}/g, ".od-download-RANDOM");
    if (reason.includes(process.cwd()) || /(?:[A-Za-z]:\\|\/(?:home|Users|private|tmp)\/)/.test(reason))
      reason = "unexpected filesystem error";
    reason = reason.split("\n")[0].slice(0, 180);
    fs.writeFileSync(
      join(out, "failures", identity.id + ".json"),
      JSON.stringify({ key, axes: identity.axes, reason, input: e.input }),
    );
    if (e.input !== undefined && !key.startsWith("history.")) {
      const family = key.split("@")[0];
      const signature = family + "-" + Buffer.from(reason).toString("hex").slice(0, 32);
      if (!history[signature] || history[signature].raw.length > e.input.length)
        history[signature] = { family, raw: e.input, index: Number(identity.axes.sample ?? 0) };
    }
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
  }
  const group = key.split("@")[0];
  const t = times.get(group) ?? { ms: 0, n: 0 };
  t.ms += performance.now() - start;
  t.n++;
  times.set(group, t);
  totals[status]++;
  emitResult(rows, {
      v: 1,
      ...identity,
      commit,
      evidence: status === "blocked" ? "simulated" : evidence,
      status,
      reason,
      ms: Math.round(performance.now() - start),
      attempt: 1,
      steps: [{ name: key, status, shot: null, assertion }],
    });
}
if (shard === 1) {
  const advice = [];
  for (const kind of ["probe", "stage"]) advice.push({ kind, synthetic: await sandbox((s) => orphan(s, kind)) });
  fs.writeFileSync(join(out, "advisory.json"), JSON.stringify(advice));
}
fs.writeFileSync(
  join(out, "timings.json"),
  JSON.stringify(Object.fromEntries([...times].map(([k, t]) => [k, Math.max(0.01, t.ms / t.n)]))),
);
fs.writeFileSync(join(out, "failures", "replay.json"), JSON.stringify(history, null, 2) + "\n");
console.log(totals);
