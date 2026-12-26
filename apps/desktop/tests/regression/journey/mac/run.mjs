import { emitResult } from "../../ci/receipts.mjs";
import { expected, editorAxes } from "./expected.mjs";
import { checkIdentity, checkProfile, checkDigest, observed } from "./checks.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: Object.fromEntries(
  ["out", "shard", "commit", "dmg", "electron", "new-zip", "new-version", "sha256", "new-sha256", "new-dmg", "old-version", "online-version"].map(key => [key, { type: "string" }])) });
const { commit, shard = "1/1" } = values;
assert.match(commit, /^[a-f0-9]{40}$/);
assert.match(shard, /^[1-9]\d*\/[1-9]\d*$/);
const [index, count] = shard.split("/").map(Number);
assert(index <= count);
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const file = join(out, "results.jsonl");
appendFileSync(file, "");
// One stateful chain per physical runner. Never split its profile across shards.
if (index !== 1) process.exit(0);
const platform = process.platform + "-" + process.arch;
assert(["darwin-x64", "darwin-arm64"].includes(platform), "A native Mac runner is required");
const mode = values["new-dmg"] ? "replace" : values["online-version"] ? "feed" : "standard";
const pair = mode !== "standard";
if (pair) {
  assert(values.sha256 && values["old-version"]);
  assert(mode !== "replace" || (values["new-sha256"] && values["new-version"]));
}
const plan = expected(platform, mode);
const cases = Object.fromEntries(plan.map(item => [item.id.split(".").at(-2), item]));
writeFileSync(join(out, "expected.json"), JSON.stringify(plan, null, 2) + "\n");
function usesStudio(name) {
  return !["mount", "copy", "launch", "upgrade", "restart", "continue", "uninstall"].includes(name);
}
const previous = readFileSync(file, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
const attempt = 1 + Math.max(0, ...previous.filter(r => r.id === plan[0].id).map(r => r.attempt));
const prefix = (pair ? mode + "-" : "") + platform + "-" + attempt;
const shots = join(out, prefix);
mkdirSync(shots);
const root = mkdtempSync(join(realpathSync(tmpdir()), "od-journey-"));
const mount = join(root, "OpenDesign");
const apps = join(root, "Applications");
const bundle = join(apps, "OpenDesign.app");
const contents = join(bundle, "Contents");
const packaged = join(contents, "Resources/app");
const dmg = values.dmg ?? process.env.OD_MAC_DMG;
const exec = (tool, ...args) => execFileSync(tool, args, {
  encoding: "utf8", timeout: 90000, killSignal: "SIGKILL", stdio: "pipe",
}).trim();
let signed = false, mounted = false, guest, signing = "unknown";
const rows = new Map();
function record(name, status, reason, ms = 0, evidence = "packaged") {
  assert(Object.hasOwn(cases, name) && !rows.has(name));
  const shot = existsSync(join(shots, name + ".png")) ? prefix + "/" + name + ".png" : null;
  if (status === "pass" && !shot) {
    status = "blocked";
    reason = "Missing screenshot. Check Screen Recording and Finder automation access.";
  }
  const row = { v: 1, ...cases[name],
    axes: pair ? { arch: process.arch, signing: "developer-id", backend: mode,
      from: values["old-version"], to: values["new-version"] ?? values["online-version"] } :
      { ...(usesStudio(name) || name === "continue" ? editorAxes(name) : {}), arch: process.arch, signing, backend: (usesStudio(name) || name === "continue" || name === "upgrade") ? "loopback" : "offline" },
    status, evidence, commit, ms, attempt, steps: [{ name, status, shot }], reason };
  if (status === "pass") row.steps[0].assertion = observed(name, row.axes);
  if (status === "fail" && name === "retry") row.steps[0].assertion = reason;
  rows.set(name, row);
  emitResult(file, row);
  console.log(name, status, reason ?? "");
  if (status === "fail") process.exitCode = 1;
}
function finder(folder, name) {
  // Capture only the test folder. Do not fall back to a screen grab.
  const script = `on run argv
    set dir to POSIX file (item 1 of argv) as alias
    tell application "Finder"
      set w to make new Finder window to dir
      try
        set toolbar visible of w to false
        set statusbar visible of w to false
        set pathbar visible of w to false
        set bounds of w to {80, 80, 770, 500}
        update dir
        delay 1
        do shell script "screencapture -x -o -l " & (id of w) & " " & quoted form of (item 2 of argv)
      on error
        close w
        error "capture unavailable"
      end try
      close w
    end tell
  end run`;
  try { exec("osascript", "-e", script, folder, join(shots, name + ".png")); }
  catch { console.log(name, "Finder capture unavailable"); }
}
function step(name, fn) {
  const start = Date.now();
  try {
    fn();
    record(name, "pass", undefined, Date.now() - start, signed ? "signed" : "packaged");
    return true;
  } catch (e) {
    record(name, "fail", name + " check failed (" + (e.signal || e.status || "assertion") + ")", Date.now() - start);
    return false;
  }
}
const home = join(root, "home");
mkdirSync(home);
mkdirSync(apps);
const env = { HOME: home, CFFIXED_USER_HOME: home, TMPDIR: root, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
function launch(restart) {
  execFileSync(join(contents, "MacOS/OpenDesign"), ["--internal-install-smoke", ...(restart ? ["--smoke-restart"] : [])],
    { cwd: root, env, timeout: 90000, killSignal: "SIGKILL", stdio: "pipe" });
  const png = join(root, restart ? "restart.png" : "installed.png");
  assert(readFileSync(png).length > 1024);
  copyFileSync(png, join(shots, restart ? "restart.png" : "launch.png"));
  const { data } = JSON.parse(readFileSync(join(root, "smoke-profile/unified-v1/studio-profiles.json")));
  guest = checkProfile(data, guest);
}
function offlineEntry() {
  const entry = join(packaged, "internal.mjs");
  if (!existsSync(entry)) return false;
  const pkg = JSON.parse(readFileSync(join(packaged, "package.json")));
  const source = readFileSync(entry, "utf8");
  const reviewed = readFileSync(new URL("../../../../../../packaging/internal/internal.mjs", import.meta.url), "utf8");
  const beta = reviewed.replace(/const notice = process\.platform[^;]+;/, "const notice = '测试版 · Beta';");
  return pkg.main === "internal.mjs" && pkg.name === "opendesign-next-test" &&
    (source === reviewed || source === beta);
}
function verify(appPath, version) {
    const location = join(appPath, "Contents");
    const plist = join(location, "Info.plist");
    const id = exec("plutil", "-extract", "CFBundleIdentifier", "raw", "-o", "-", plist);
    checkIdentity(id);
    assert(exec("lipo", "-archs", join(location, "MacOS/OpenDesign")).split(" ").includes(process.arch === "x64" ? "x86_64" : "arm64"));
    exec("codesign", "--verify", "--deep", "--strict", appPath);
    const display = spawnSync("codesign", ["-dv", appPath], { encoding: "utf8", timeout: 15000 });
    assert.equal(display.status, 0);
    const info = display.stderr;
    const verified = !info.includes("Signature=adhoc");
    if (pair) assert(verified);
    if (verified) {
      exec("codesign", "--verify", "--strict", "--deep", "-R", '=anchor apple generic and identifier "io.open-design.desktop.next.test" and certificate leaf[subject.OU] = "236R69AWW2"', appPath);
      assert(info.includes("TeamIdentifier=236R69AWW2"));
      exec("spctl", "--assess", "--type", "execute", appPath);
    }
    if (version) assert.equal(JSON.parse(readFileSync(join(location, "Resources/app/package.json"))).version, version);
    return verified;
}

function upgradePair() {
  if (!step("upgrade", () => {
    if (mode === "replace") {
      const image = realpathSync(values["new-dmg"]);
      checkDigest(readFileSync(image), values["new-sha256"]);
      exec("hdiutil", "attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mount, image);
      mounted = true;
      const candidate = join(mount, "OpenDesign.app");
      assert.equal(realpathSync(candidate), candidate);
      verify(candidate, values["new-version"]);
      renameSync(bundle, join(root, "previous.app"));
      exec("ditto", candidate, bundle);
      exec("hdiutil", "detach", mount);
      mounted = false;
    } else {
      execFileSync(process.execPath, [join(import.meta.dirname, "online.mjs"), bundle,
        join(root, "smoke-profile/unified-v1"), values["online-version"]],
        { env, cwd: root, timeout: 240000, killSignal: "SIGKILL", stdio: "pipe" });
    }
    verify(bundle, values["new-version"] ?? values["online-version"]);
    finder(apps, "upgrade");
  })) return;
  if (!offlineEntry()) return record("restart", "blocked", "Unreviewed updated entry.", 0, "signed");
  step("restart", () => launch(true));
}

function journey() {
  if (!dmg) return record("mount", "blocked", "Supply a trusted OpenDesign DMG with --dmg", 0, "simulated");
  if (!step("mount", () => {
    const expected = values.sha256 ?? process.env.OD_MAC_SHA256;
    if (expected !== undefined) {
      checkDigest(readFileSync(dmg), expected);
    }
    exec("hdiutil", "attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mount, realpathSync(dmg));
    mounted = true;
    assert.equal(realpathSync(join(mount, "OpenDesign.app")), join(mount, "OpenDesign.app"));
    if (pair) signed = verify(join(mount, "OpenDesign.app"), values["old-version"]);
    finder(mount, "mount");
  })) return;
  if (!step("copy", () => {
    exec("ditto", join(mount, "OpenDesign.app"), bundle);
    exec("hdiutil", "detach", mount);
    mounted = false;
    signed = verify(bundle, values["old-version"]);
    signing = signed ? "developer-id" : "ad-hoc";
    finder(apps, "copy");
  })) return;
  if (!offlineEntry()) {
    record("launch", "blocked", "No verified offline entry for this build. See manual checklist.");
    return;
  }
  if (!step("launch", () => launch(false))) return;
  if (pair) return upgradePair();
  const complete = !signed && interactive("login");
  if (signed) {
    for (const name of Object.keys(cases).filter(usesStudio)) {
      record(name, "blocked", "Signed app has no local Studio override. Follow the manual checklist.", 0, "signed");
    }
    if (values["new-zip"] && values["new-version"]) {
      step("upgrade", () => {
        execFileSync(process.execPath, [join(import.meta.dirname, "upgrade.mjs"), bundle,
          resolve(values["new-zip"]), values["new-version"], join(root, "smoke-profile/unified-v1")],
          { env, cwd: root, timeout: 240000, killSignal: "SIGKILL", stdio: "pipe" });
        finder(apps, "upgrade");
      });
    }
    record("continue", "blocked", "Signed smoke profile has no authenticated project.", 0, "signed");
  }
  if (!rows.has("upgrade")) record("upgrade", "blocked", "A trusted signed upgrade pair is required.", 0,
    signed ? "signed" : "packaged");
  if (!offlineEntry()) record("restart", "blocked", "Updated app lacks a reviewed offline entry.");
  else if (step("restart", () => launch(true)) && complete) interactive("continue");
}
function interactive(phase) {
  const host = values.electron ?? process.env.OD_MAC_ELECTRON;
  if (!host) {
    record(phase, "blocked", "Supply stock Electron for isolated fixture with --electron");
    return false;
  }
  const result = spawnSync(resolve(host), [join(import.meta.dirname, "editor.mjs"),
    "--user-data-dir=" + join(root, "editor-profile")], {
    cwd: root, timeout: 240000, killSignal: "SIGKILL", stdio: "ignore",
    env: { ...env, OD_PHASE: phase, OD_SHOTS: shots, OD_DIST: join(packaged, "dist") },
  });
  const log = join(root, phase + ".jsonl");
  const entries = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
  const started = entries.findLast(row => row.start);
  const current = started?.name ?? phase;
  const start = started?.start ?? Date.now();
  const failed = result.error || result.signal || result.status !== 0 || entries.filter(row => row.name === current && row.status).length !== 1;
  for (const row of entries) {
    if (row.status && !(failed && row.name === current)) {
      record(row.name, row.status, row.reason, row.ms, "electron");
    }
  }
  if (failed) {
    const { line, kind, point } = entries.at(-1) ?? {};
    const detail = kind ? " " + kind + " " + point : "";
    const reason = "Fixture failed at " + current + detail + (line ? " editor.mjs line " + line : " (exit " + (result.signal ?? result.status) + ")");
    record(current, "fail", reason, Date.now() - start, "electron");
    return false;
  }
  return true;
}
try { journey(); }
finally {
  for (const name of Object.keys(cases)) {
    if (name !== "uninstall" && !rows.has(name)) record(name, "not-run", "Previous prerequisite unavailable");
  }
  if (!mounted && !existsSync(bundle)) {
    rmSync(root, { recursive: true });
    record("uninstall", "not-run", "No app was installed", 0, "simulated");
  } else step("uninstall", () => {
    if (mounted) exec("hdiutil", "detach", mount);
    rmSync(bundle, { recursive: true, force: true });
    assert(!existsSync(bundle));
    if (rows.get("copy")?.status === "pass") finder(apps, "uninstall");
    rmSync(root, { recursive: true });
    assert(!existsSync(root));
  });
}
