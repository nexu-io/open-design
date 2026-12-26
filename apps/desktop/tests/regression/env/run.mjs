import { emitResult } from "../ci/receipts.mjs";
import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { values: args } = parseArgs({ options: Object.fromEntries(
  ["out", "shard", "commit", "seed", "cases", "plan-platform"].map(key => [key, { type: "string" }])) });
const [part, total] = (args.shard ?? "1/1").split("/").map(Number);
const count = Number(args.cases ?? 24);
let seed = Number(args.seed ?? 20261226);
if (!args.out || !/^[a-f0-9]{40}$/.test(args.commit) || !/^\d+\/\d+$/.test(args.shard ?? "1/1") ||
    part < 1 || part > total || !Number.isSafeInteger(seed) || !Number.isSafeInteger(count) || count < 0)
  throw Error("Expected --out DIR --commit SHA [--shard 1/1 --seed N --cases N]");
const planning = args["plan-platform"];
const platform = planning ?? process.platform + "-" + process.arch;
if (!["linux-x64", "win32-x64", "darwin-arm64", "darwin-x64"].includes(platform))
  throw Error("Unsupported environment platform");
const os = platform.split("-")[0];
const variant = process.env.OD_ENV_VARIANT ?? platform;
const plan = [];
function add(name, flow, axes, assertion, run, evidence = "simulated") {
  const id = "env:" + name + "@" + variant;
  plan.push({ row: { id, suite: "smoke", flow, platform, axes }, assertion, run, evidence });
}
const pick = values => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return values[Math.floor(seed / 2 ** 32 * values.length)];
};
const minimized = new Map();
function login(axes) {
  const probe = input => {
    const child = spawnSync(process.execPath, [join(import.meta.dirname, "login.mjs"), JSON.stringify(input)],
      { timeout: 9000, encoding: "utf8" });
    return !child.error && !child.signal && child.status === 0 && child.stdout.trim() === "PASS login" ? null : child.error ? "Login probe timeout or unavailable" :
      child.stdout.match(/Missing guidance for [a-z0-9-]+/)?.[0] ?? "Login outcome assertion failed";
  };
  const reason = probe(axes);
  if (!reason) return;
  const known = minimized.get(reason);
  if (known && Object.keys(known).every(key => known[key] === axes[key])) return reason + " " + JSON.stringify(known);
  let minimal = axes;
  for (const key of Object.keys(axes)) {
    const candidate = { ...minimal };
    delete candidate[key];
    if (probe(candidate) === reason) minimal = candidate;
  }
  minimized.set(reason, minimal);
  return reason + " " + JSON.stringify(minimal);
}
const faults = ["ok", "no-browser", "proxy-auth", "root", "date", "portal", "dns", "firewall", "ipv6-only", "refused"];
function addLogin(name, axes) {
  add(name, "login", axes, axes.fault === "ok" ?
    "Occupied port avoided, callback accepted and expected account verified" :
    "No account accepted, client foregrounded with relevant guidance and retry/cancel", () => login(axes));
}
for (const fault of faults) addLogin(fault, { fault });
for (const browser of ["safari", "chrome"]) addLogin(browser, { browser, fault: "ok" });
for (const clock of ["dst-start", "dst-end"]) addLogin(clock, { clock, zone: "America/Los_Angeles", fault: "ok" });
for (let i = 0; i < count; i++) addLogin("seed-" + (args.seed ?? 20261226) + "-" + i, {
  fault: pick(faults.slice(0, -1)), language: pick(["zh", "en"]),
  zone: pick(["America/Los_Angeles", "Asia/Kathmandu", "UTC"]), clock: pick(["dst-end", "dst-start", "normal"]),
});
(await import("./update.mjs")).register(add);
if (os === "win32") (await import("./windows.mjs")).register(add);
if (os !== "linux") (await import("./native.mjs")).register(add);
if (os !== "linux") (await import("./native.mjs")).network(add);
if (os === "linux") (await import("./remote.mjs")).register(add);
if (os === "linux") (await import("./remote.mjs")).installerContract(add);
const selected = plan.filter((_, index) => index % total === part - 1);
if (!selected.length) throw Error("Empty shard");
mkdirSync(args.out, { recursive: true });
writeFileSync(join(args.out, "expected.json"), JSON.stringify(selected.map(test => test.row), null, 2));
// A cancelled machine must leave a visible gap in the aggregate report.
if (planning) process.exit(0);
const file = join(args.out, "results.jsonl");
writeFileSync(file, "");
for (const { row, assertion, run, evidence } of selected) {
  const start = performance.now();
  let reason;
  try { reason = await run(); } catch { reason = "Fixture execution failed"; }
  const status = reason ? "fail" : "pass";
  const result = { ...row, v: 1, commit: args.commit, attempt: 1, status, evidence,
    ms: Math.round(performance.now() - start), reason: reason || undefined,
    steps: [{ name: row.flow, assertion, status, shot: null }] };
  emitResult(file, result);
  console.log(row.id, status, reason ?? "");
  if (reason) process.exitCode = 1;
}
