import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { armStartup } from "../dist/startup.js";
import { bootstrapDesktopShell } from "../dist/main.js";

// Stub only native dialogs and app events. Exercise the kernel and on-disk exports.
const electron = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export const app = new EventEmitter(), dialog = {}, shell = {}, net = {}, BrowserWindow = {}, session = {};
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: electron, shortCircuit: true } : next(name, context);
  },
});
const { app, dialog } = await import(electron);
const { supportMenu } = await import("../dist/support-menu.js");
hooks.deregister();

function fixture(t: TestContext) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "native-dialogs-")));
  const runtime = bootstrapDesktopShell(root, undefined, { startup: armStartup(root, "test") });
  const win = { isDestroyed: () => false, loadURL: assert.fail };
  t.after(() => {
    runtime.appScope.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, runtime, win };
}

for (const exists of [true, false]) {
  it(`diagnostics explain ${exists ? "refused overwrite" : "write failure"} without legacy instructions`, async t => {
    const f = fixture(t);
    const path = join(f.root, exists ? "diagnostics.zip" : "missing/diagnostics.zip");
    if (exists) writeFileSync(path, "preserve");
    let title = "";
    dialog.showSaveDialog = async (_win, options) => {
      title = options.title;
      return { canceled: false, filePath: path };
    };
    const failure = Promise.withResolvers<string>();
    dialog.showErrorBox = (_title, message) => failure.resolve(message);
    supportMenu(f.win, false, f.runtime).find(item => item.label === "Export diagnostics").click();
    const message = await failure.promise;
    assert.match(title, /new file/i);
    assert.doesNotMatch(message, /legacy/i);
    assert.match(message, exists ? /already exists/i : /diagnostics/i);
    if (exists) assert.equal(readFileSync(path, "utf8"), "preserve");
  });
}

it("only attaches startup and Help checks for packaged, bounded beta versions", async t => {
  const { attachUpdater, manualUpdate, updateTarget } = await import("../dist/updater.js");
  const { EventEmitter } = await import("node:events");
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  const arch = Object.getOwnPropertyDescriptor(process, "arch")!;
  t.after(() => {
    Object.defineProperty(process, "platform", platform);
    Object.defineProperty(process, "arch", arch);
    delete app.isPackaged;
    delete app.getVersion;
  });
  Object.defineProperty(process, "platform", { value: "darwin" });
  Object.defineProperty(process, "arch", { value: "arm64" });
  app.isPackaged = true;
  for (const version of ["1.0.0-alpha.0", "1.0.0", "1.0.0-beta.01", "1.0.0-beta.1000000", "1.0.0-beta.999"]) {
    app.getVersion = () => version;
    const win = new EventEmitter();
    const enabled = version === "1.0.0-beta.999";
    assert.equal(updateTarget()?.version, enabled ? version : undefined);
    for (const zh of [true, false]) {
      const entries = supportMenu(win, zh, {});
      assert.equal(entries.some(item => /检查更新|Check for updates/.test(item.label)), enabled);
    }
    attachUpdater(win, {}, assert.fail);
    assert.equal(win.listenerCount("ready-to-show"), Number(enabled));
    assert.equal(Boolean(manualUpdate(win)), enabled);
  }
});

it("skips the startup check when disabled while a manual click still reaches policy checks", async t => {
  const { attachUpdater, manualUpdate } = await import("../dist/updater.js");
  const { desktopOptions } = await import("@open-design/desktop-adapters");
  const { EventEmitter } = await import("node:events");
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "update-options-")));
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  const arch = Object.getOwnPropertyDescriptor(process, "arch")!;
  t.after(() => {
    Object.defineProperty(process, "platform", platform);
    Object.defineProperty(process, "arch", arch);
    for (const name of ["isPackaged", "getVersion", "getLocale", "getPath"]) delete app[name];
    rmSync(root, { recursive: true, force: true });
  });
  Object.defineProperty(process, "platform", { value: "darwin" });
  Object.defineProperty(process, "arch", { value: "arm64" });
  Object.assign(app, { isPackaged: true, getVersion: () => "1.0.0-beta.3",
    getPath: () => join(root, "profile"), getLocale: () => "en" });
  desktopOptions(root).save({ automaticUpdates: false });
  const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, isEnabled: () => true });
  let checks = 0, notices = 0;
  dialog.showMessageBox = async () => { notices++; };
  attachUpdater(win, { getState() { checks++; return { boot: { safeModeActive: true } }; } }, assert.fail);
  win.emit("ready-to-show");
  await tick();
  assert.equal(checks, 0);
  await manualUpdate(win)();
  assert.equal(checks, 1);
  assert.equal(notices, 1);
});
