import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { discover, tests, incompatible, smokeId, manifest } from "./registry.mjs";

const { values: { out, shard, commit, only } } = parseArgs({ options: {
  out: { type: "string" }, shard: { type: "string" }, commit: { type: "string" }, only: { type: "string" },
} });
const [part, count] = (shard ?? "").split("/").map(Number);
if (!out || !/^[a-f0-9]{40}$/.test(commit) || !/^[1-9]\d*\/[1-9]\d*$/.test(shard) || part > count)
  throw Error("Expected --out DIR --shard i/n (one-based) --commit SHA");
const cases = discover().filter((c, i) => only ? c.name === only : i % count === part - 1);
if (!cases.length) throw Error("Empty smoke selection");
mkdirSync(out, { recursive: true });
const results = join(out, "results.jsonl");
writeFileSync(results, "", { flag: "wx" });
const linux = process.platform === "linux";
const windows = process.platform === "win32";
const intelMac = process.platform === "darwin" && process.arch === "x64";
const flags = linux ? ["--no-sandbox", "--disable-gpu"] : intelMac ? ["--disable-gpu"] : [];
const platform = process.platform + "-" + process.arch;
const { expected, excluded } = manifest(cases, platform);
writeFileSync(join(out, "expected.json"), JSON.stringify(expected));
writeFileSync(join(out, "excluded.json"), JSON.stringify(excluded));
// Use the shared catalog in integrated trees. Standalone smoke logs retain
// fixture and mode selectors so the report can resolve them after collection.
const catalog = new URL("../model/features.ts", import.meta.url);
const featureKeys = existsSync(catalog) ? (await import(catalog)).featureKeys : null;
const electron = (await import("electron")).default;
const inherited = ["PATH", "SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "DISPLAY", "XAUTHORITY",
  "LD_LIBRARY_PATH", "XDG_DATA_DIRS", "LANG", "LC_ALL", "REAL_CODEX", "REAL_CLAUDE"];
function environment(base, root) {
  const home = join(base, "home");
  mkdirSync(join(home, "Downloads"), { recursive: true });
  const env = Object.fromEntries(inherited.filter(k => process.env[k]).map(k => [k, process.env[k]]));
  return { ...env, TMPDIR: base, TMP: base, TEMP: base, HOME: home, USERPROFILE: home,
    APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home,
    CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"),
    OD_SMOKE_ROOT: root, ELECTRON_BIN: electron, OD_FRAME: join(base, "frame.png") };
}
function sanitize(str) {
  return str.replaceAll("\\", "/").replace(/(?:https?|file|data|blob|od-fixture):\S+/gi, "[url]")
    .replace(/(?:[A-Za-z]:)?\/[^\s'"]+/g, "[path]").replace(/\S+@\S+/g, "[account]")
    .replace(/\b[\da-f-]{24,}\b/gi, "[id]").replace(/(?:cookie|token|authorization|account|password|secret).*$/gim, "[private]");
}
function launch(bin, args, env, timeout) {
  return new Promise(resolveRun => {
    const child = spawn(bin, args, { env, detached: !windows, stdio: ["ignore", "pipe", "pipe"] });
    let output = "", error = "";
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", chunk => { output = (output + chunk).slice(-256000); });
    child.on("error", e => { error = e.code; });
    const timer = setTimeout(() => {
      error = "timeout";
      if (!child.pid) return;
      if (windows) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
      else { try { process.kill(-child.pid, "SIGKILL"); } catch { /* already exited */ } }
    }, timeout);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolveRun({ output, error: error || (code === 0 ? "" : signal || "exit " + code) });
    });
  });
}
async function run(c) {
  const id = smokeId(c, platform);
  const start = Date.now();
  const steps = [];
  const row = { v: 1, id, suite: "smoke", flow: c.flow, axes: { fixture: c.name, mode: c.mode,
    services: "local substitutes", sandbox: linux ? "disabled" : "default" },
    evidence: "electron", platform, commit, attempt: 1, steps };
  if (featureKeys) row.features = [...featureKeys(row)];
  const invalid = incompatible(c, platform);
  if (invalid) return { ...row, status: "invalid", reason: invalid, ms: 0 };
  if (linux && !process.env.DISPLAY || c.name === "local-agents" &&
      ![process.env.REAL_CODEX, process.env.REAL_CLAUDE].every(p => p && existsSync(p)))
    return { ...row, status: "blocked", reason: "Missing isolated display or native CLI fixtures", ms: 0 };
  const base = realpathSync(mkdtempSync(join(tmpdir(), "od-smoke-")));
  let reason;
  try {
    const root = join(base, "profile");
    mkdirSync(root);
    const env = environment(base, root);
    const file = join(tests, c.file);
    let host = electron;
    if (windows && c.name === "offline-label") {
      // The packaged entry reads the icon from Electron's read-only resourcesPath.
      // Stage a disposable runtime with the same icon as packaging/internal/build.mjs.
      const runtime = join(base, "runtime");
      cpSync(dirname(electron), runtime, { recursive: true });
      copyFileSync(join(tests, "../../../packaging/internal/icons/icon.png"), join(runtime, "resources/icon.png"));
      host = join(runtime, basename(electron));
    }
    env.OD_FIXTURE = file;
    env.OD_CAPTURE_AFTER = String(c.timeout - 1500);
    if (flags.length && c.node && c.file.endsWith("-smoke.mjs")) {
      env.ELECTRON_BIN = join(base, "launch");
      env.OD_BIN = electron;
      writeFileSync(env.ELECTRON_BIN, '#!/bin/sh\nexec "$OD_BIN" ' + flags.join(" ") + ' "$@"\n', { mode: 0o700 });
    }
    for (const [index, stage] of c.stages.entries()) {
      rmSync(env.OD_FRAME, { force: true });
      const args = c.node ? [file, ...(c.file === "account-restart.mjs" ? [electron] : []), ...flags]
        : [...flags, "--user-data-dir=" + root, "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
          join(import.meta.dirname, "capture.mjs"), ...(c.name === "jobs" ? [root] : stage)];
      const { output, error } = await launch(c.node ? process.execPath : host, args, env, c.timeout);
      const markers = [c.marker ?? "PASS", ...(index === 0 ? Object.values(c.helpers ?? {}) : [])];
      const missing = markers.find(marker => !output.includes(marker));
      reason = error || (missing && "Missing assertion output " + missing);
      const log = id + "." + index + ".log";
      writeFileSync(join(out, log), sanitize(output));
      let shot = null;
      if (reason && existsSync(env.OD_FRAME)) {
        shot = id + ".png";
        copyFileSync(env.OD_FRAME, join(out, shot));
      }
      const checks = output.split(/\r?\n/).filter(line => /^PASS |^204 1 |^quit before debounce |API 401 passed|AssertionError/.test(line));
      const assertion = checks.length ? sanitize(checks.join(" · ")).slice(0, 1000) : undefined;
      steps.push({ name: log, status: reason ? "fail" : "pass", shot, assertion });
      if (reason) break;
    }
  } catch (e) { reason = sanitize(e.message); }
  finally { rmSync(base, { recursive: true, force: true, maxRetries: 5 }); }
  return { ...row, ms: Date.now() - start, ...(reason ? { status: "fail", reason } : { status: "pass" }) };
}
for (const c of cases) {
  const row = await run(c);
  appendFileSync(results, JSON.stringify(row) + "\n");
  console.log(row.id, row.status, row.ms, row.reason ?? "");
  if (!["pass", "invalid"].includes(row.status)) process.exitCode = 1;
}
