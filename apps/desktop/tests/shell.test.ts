import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { bootstrapDesktopShell, loadDistributionManifest } from "../dist/main.js";
import { configureDesktopPaths } from "../dist/startup.js";
import { loopback } from "./update-source.mjs";
import { runDemoSandbox } from "../dist/demo.js";

describe("@open-design/desktop-shell", () => {
  it("validates distributions/opendesign.json and enforces apps/desktop/src/main.ts < 80 lines", () => {
    const manifest = loadDistributionManifest();
    assert.equal(manifest.appId, "io.open-design.desktop");
    assert.equal(manifest.minReleaseVersion, "1.0.0");

    const mainSourcePath = fileURLToPath(new URL("../src/main.ts", import.meta.url));
    const lineCount = readFileSync(mainSourcePath, "utf8").trimEnd().split("\n").length;
    assert.ok(lineCount < 80, `Expected apps/desktop/src/main.ts < 80 lines, got ${String(lineCount)}`);
  });

  it("boots zero-account local demo sandbox cleanly end-to-end", async () => {
    const report = await runDemoSandbox();
    assert.equal(report.distributionId, "opendesign-unified");
    assert.equal(report.hostInfoDenied, true);
    assert.equal(report.legacyContractVersion, "0.27.4");
    assert.equal(report.legacyOfflineExportOk, true);
    assert.equal(report.sqliteJournalMode, "wal");
  });
});

it("keeps unsupported native actions out of the menu", () => {
  const source = readFileSync(new URL("../src/menu.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /checkLocalUpdate|exportDiagnosticBundle|od-update-fixture/);
});

it("never stages updates in the browser profile", async t => {
  const menu = readFileSync(new URL("../src/menu.ts", import.meta.url), "utf8");
  assert.doesNotMatch(menu, /stagingDir: app.getPath\("userData"\)/);

  // Exercise the actual updater with Electron's post-setup paths and real disk I/O.
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "update-layout-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const native = "data:text/javascript," + encodeURIComponent(`
    import { request } from "node:http";
    export const session = { fromPartition: () => ({ webRequest: { onErrorOccurred() {} } }) };
    export const net = { requests: [], request({url}) {
      this.requests.push(url);
      return request(url);
    } };
    export const app = { isReady: () => false, getLocale: () => "en",
      getPath(name) { return this[name]; }, setPath(name, path) { this[name] = path; } };
    export const dialog = { showMessageBox: async () => ({ response: 0 }) };
  `);
  const hooks = registerHooks({
    resolve(name, context, next) {
      return name === "electron" ? { url: native, shortCircuit: true } : next(name, context);
    },
  });
  const { checkForUpdate } = await import("../dist/updater.js").finally(() => hooks.deregister());
  const { app, net } = await import(native);
  app.userData = base;
  const root = configureDesktopPaths(app);
  assert.equal(root, join(base, "unified-v1"));
  const profile = join(root, "profile");
  assert.equal(app.userData, profile);
  assert.equal(app.sessionData, profile);
  const runtime = bootstrapDesktopShell(root);
  t.after(() => runtime.shutdown());
  // Leave a real stage behind in another process. A lookalike alone is not ours.
  const orphan = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { loopback } from "./update-source.mjs";
    import { stageUpdate } from "@open-design/desktop-adapters";
    const feed = await loopback(Buffer.from("previous"), "1.0.0-beta.2");
    const stage = await stageUpdate(feed.source, { platform: "darwin", arch: process.arch, version: "1.0.0-beta.1" },
      process.argv[1], new AbortController().signal, () => true);
    console.log(stage.file);
    feed.close();
  `, root], { cwd: import.meta.dirname, encoding: "utf8", timeout: 10000 });
  assert.equal(orphan.status, 0, orphan.stderr);
  const stale = dirname(orphan.stdout.trim());
  assert.equal(dirname(stale), root);
  assert.ok(existsSync(stale));
  const untouched = mkdtempSync(join(profile, "od-update-"));
  const name = "a".repeat(64) + ".zip";
  writeFileSync(join(untouched, name), "partial");
  const feed = await loopback(Buffer.from("package"), "1.0.0-beta.2");
  t.after(() => feed.close());
  const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, isEnabled: () => true });
  let location = "";
  await checkForUpdate(win, runtime, assert.fail, feed.source,
    { platform: "darwin", arch: process.arch, version: "1.0.0-beta.1" }, async staged => {
      location = realpathSync.native(staged.file);
      return { install: assert.fail, discard: staged.dispose };
    }, false, async () => {});
  assert.equal(net.requests.length, 2, "both manifest and package must use Chromium");
  assert.ok(location);
  assert.equal(dirname(dirname(location)), root);
  assert.equal(existsSync(stale), false);
  assert.equal(readFileSync(join(untouched, name), "utf8"), "partial");
  assert.equal(existsSync(location), false);
});
