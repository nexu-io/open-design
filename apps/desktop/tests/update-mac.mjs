// Two existing signed, stapled beta ZIPs. Never launch via LaunchServices.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { rmSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { locateUpdateBackup, prepareMacUpdate, stageUpdate } from "@open-design/desktop-adapters";
import { loadDistributionManifest } from "../dist/main.js";
import { appId } from "../dist/next-identity.js";
import { githubStage } from "./update-github.mjs";
import { failThreeStarts } from "./update-failed-starts.mjs";
import { loopback } from "./update-source.mjs";

assert.equal(process.platform, "darwin");
const [oldZip, current, newZip, version, scenario] = process.argv.slice(2);
assert.ok(scenario === undefined || scenario === "--fail-before-window");
assert.ok(oldZip && current && newZip && version);
const temp = realpathSync(tmpdir());
assert.ok(!temp.split("/").includes("Applications"));
const root = mkdtempSync(join(temp, "od-mac-upgrade-"));
process.on("exit", () => rmSync(root, { recursive: true, force: true }));
const home = join(root, "home");
mkdirSync(home);
const env = {
  HOME: home, CFFIXED_USER_HOME: home, TMPDIR: root, PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
  USER: process.env.USER, LOGNAME: process.env.LOGNAME,
};
const installed = join(root, "OpenDesign.app");
const data = join(root, "smoke-profile/unified-v1");
// Use a fresh Node process per verified bundle so module caching cannot
// silently substitute the earlier build after the swap.
function drafts(bundle, directory, mode) {
  execFileSync(process.execPath, ["--input-type=module", "-e", String.raw`
    import assert from "node:assert/strict";
    import { pathToFileURL } from "node:url";
    const [, entry, root, mode] = process.argv;
    const { bootstrapDesktopShell } = await import(pathToFileURL(entry));
    let gui;
    if (mode === "safe") {
      const { readFileSync, statSync } = await import("node:fs");
      const { join, dirname } = await import("node:path");
      const { armStartup } = await import(new URL("startup.js", pathToFileURL(entry)));
      const app = process.argv[4];
      const manifest = path => JSON.parse(readFileSync(join(path, "Contents/Resources/app/package.json"), "utf8"));
      const saved = JSON.parse(readFileSync(join(root, "update-recovery.json"), "utf8")).data;
      assert.match(saved.folder, /^\.od-rollback-[A-Za-z0-9]{6}$/);
      const backup = join(dirname(app), saved.folder, "OpenDesign.app");
      assert.equal(saved.next, process.argv[5]);
      assert.equal(saved.previous, process.argv[6]);
      assert.equal(manifest(app).version, saved.next);
      assert.equal(manifest(backup).version, saved.previous);
      assert.equal(statSync(app, { bigint: true }).ino.toString(), saved.nextInode);
      assert.equal(statSync(backup, { bigint: true }).ino.toString(), saved.previousInode);
      const startup = armStartup(root, saved.next);
      assert.equal(startup.crashes, 3);
      gui = { startup, route: assert.fail };
    }
    const runtime = bootstrapDesktopShell(root, undefined, gui);
    if (mode === "safe") assert.equal(runtime.getState().boot.safeModeActive, true);
    const draft = { draftId: "upgrade", revision: 1, payloadJson: '"offline"', updatedAtMs: 1234 };
    const newer = { draftId: "newer", revision: 1, payloadJson: '"new text"', updatedAtMs: 5678 };
    if (mode === "old") runtime.shellStore.saveDraft(draft);
    else assert.deepEqual(runtime.shellStore.getDraft("upgrade"), draft);
    if (mode === "new") runtime.shellStore.saveDraft(newer);
    if (mode === "read-copy") assert.deepEqual(runtime.shellStore.getDraft("newer"), newer);
    assert.equal(runtime.shutdown(), "complete");
  `, join(bundle, "Contents/Resources/app/dist/main.js"), directory, mode, bundle, version, current],
  { env, cwd: root, timeout: 30000, stdio: "inherit" });
}
function launch(bundle, expected, restart, cwd = root) {
  const pkg = JSON.parse(readFileSync(join(bundle, "Contents/Resources/app/package.json"), "utf8"));
  assert.equal(pkg.version, expected);
  execFileSync(join(bundle, "Contents/MacOS/OpenDesign"), [
    "--internal-install-smoke", ...(restart ? ["--smoke-restart"] : []),
  ], { env: { ...env, HOME: cwd === root ? home : cwd, CFFIXED_USER_HOME: cwd === root ? home : cwd }, cwd, timeout: 90000, stdio: "ignore" });
  assert.ok(statSync(join(cwd, restart ? "restart.png" : "installed.png")).size > 1024);
}
execFileSync("/usr/bin/ditto", ["-x", "-k", realpathSync(oldZip), root], { env });
const bytes = readFileSync(newZip);
const server = await loopback(bytes, version);
try {
  const local = await stageUpdate(server.source, { version: current, platform: "darwin", arch: process.arch },
    root, new AbortController().signal, () => true);
  assert.ok(local, "Expected a newer same-architecture beta");
  await local.dispose();
  const staged = await githubStage(root, bytes, { version: current, platform: "darwin", arch: process.arch }, version);
  const prepared = await prepareMacUpdate(staged.file, staged.item, installed, current,
    loadDistributionManifest().signing.appleTeamId, appId, data);
  await staged.dispose();
  launch(installed, current, false);
  drafts(installed, data, "old");
  await prepared.install();
  if (scenario === "--fail-before-window") {
    failThreeStarts(data, version, () => spawnSync(join(installed, "Contents/MacOS/OpenDesign"),
      ["--internal-install-smoke", "--smoke-restart"], { env, cwd: root, timeout: 90000, encoding: "utf8" }));
    assert.ok(!readdirSync(root).includes("restart.png"));
    drafts(installed, data, "safe");
    console.log("PASS fourth process entered safe mode, verified both versions, record and original draft");
  } else {
    launch(installed, version, true);
    drafts(installed, data, "new");
  }
  const previous = readdirSync(root).find(name => name.startsWith(".od-rollback-"));
  assert.ok(previous);
  const recovered = await locateUpdateBackup({
    platform: process.platform, arch: process.arch, version, dataRoot: data,
    execPath: join(installed, "Contents/MacOS/OpenDesign"), identifier: appId,
    team: loadDistributionManifest().signing.appleTeamId,
  }, new AbortController().signal);
  assert.equal(recovered?.path, join(root, previous, "OpenDesign.app"));
  assert.equal(recovered.previous, current);
  const isolated = mkdtempSync(join(root, "old-launch-"));
  const previousCopy = join(isolated, "OpenDesign.app");
  execFileSync("/usr/bin/ditto", [recovered.path, previousCopy], { env });
  launch(previousCopy, current, false, isolated);
  console.log("PASS previous app launched after exchange with a separate empty profile");
  if (!scenario) {
    const copy = join(root, "isolated-copy");
    cpSync(data, copy, { recursive: true, errorOnExist: true, force: false });
    drafts(previousCopy, copy, "read-copy");
    console.log("PASS previous build read both drafts on a copy");
  }
  console.log("PASS verified exchange", current, "->", version, "draft restored and previous build located");
} finally { server.close(); }
