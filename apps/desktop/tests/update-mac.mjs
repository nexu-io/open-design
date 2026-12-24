// Two existing signed, stapled beta ZIPs. Never launch via LaunchServices.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, renameSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareMacUpdate, stageUpdate } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell, loadDistributionManifest } from "../dist/main.js";
import { appId } from "../dist/next-identity.js";
import { githubStage } from "./update-github.mjs";
import { loopback } from "./update-source.mjs";

assert.equal(process.platform, "darwin");
const [oldZip, current, newZip, version] = process.argv.slice(2);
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
function launch(bundle, expected, restart) {
  const pkg = JSON.parse(readFileSync(join(bundle, "Contents/Resources/app/package.json"), "utf8"));
  assert.equal(pkg.version, expected);
  execFileSync(join(bundle, "Contents/MacOS/OpenDesign"), [
    "--internal-install-smoke", ...(restart ? ["--smoke-restart"] : []),
  ], { env, cwd: root, timeout: 90000, stdio: "ignore" });
  assert.ok(statSync(join(root, restart ? "restart.png" : "installed.png")).size > 1024);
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
    loadDistributionManifest().signing.appleTeamId, appId);
  await staged.dispose();
  launch(installed, current, false);
  const old = bootstrapDesktopShell(data);
  const draft = { draftId: "upgrade", revision: 1, payloadJson: '"offline"', updatedAtMs: 1234 };
  old.shellStore.saveDraft(draft);
  assert.equal(old.shutdown(), "complete");
  await prepared.install();
  launch(installed, version, true);
  const updated = bootstrapDesktopShell(data);
  assert.deepEqual(updated.shellStore.getDraft("upgrade"), draft);
  assert.equal(updated.shutdown(), "complete");
  const previous = readdirSync(root).find(name => name.startsWith(".od-rollback-"));
  assert.ok(previous);
  renameSync(join(root, "installed.png"), join(root, "first.png"));
  launch(join(root, previous, "OpenDesign.app"), current, false);
  console.log("PASS verified exchange", current, "->", version, "draft restored and previous build launched");
} finally { server.close(); }
