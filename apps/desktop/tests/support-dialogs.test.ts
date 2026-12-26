import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
  export const powerMonitor = new EventEmitter(), app = new EventEmitter(), dialog = {}, shell = {}, net = {}, BrowserWindow = {}, session = {};
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: electron, shortCircuit: true } : next(name, context);
  },
});
const { app, dialog, powerMonitor, net } = await import(electron);
const { supportMenu } = await import("../dist/support-menu.js");
// Isolate the process-wide startup flag for the two launch scenarios.
const { attachUpdater: attachScheduledUpdater } = await import("../dist/updater.js?schedule");
const { attachUpdater: attachDetachedUpdater } = await import("../dist/updater.js?detached");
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

for (const [name, hint, zh] of [
  ["diagnostics.zip", /already exists/i, false], ["missing/diagnostics.zip", /diagnostics/i, false],
  ["CON.zip", /different file name/i, false], ["aux.zip", /更换文件名/, true],
] as const) {
  it("explains refused diagnostic exports for " + name, async t => {
    const f = fixture(t);
    const path = join(f.root, name);
    const exists = name === "diagnostics.zip";
    if (exists) writeFileSync(path, "preserve");
    const result = Promise.withResolvers<string>();
    dialog.showSaveDialog = async (_win, options) => {
      assert.match(options.title, zh ? /新文件/ : /new file/i);
      return { canceled: false, filePath: path };
    };
    dialog.showErrorBox = (_title, message) => result.resolve(message);
    dialog.showMessageBox = () => result.resolve("unexpected success");
    supportMenu(f.win, zh, f.runtime).find(item => item.label === (zh ? "导出诊断信息" : "Export diagnostics")).click();
    const message = await result.promise;
    assert.doesNotMatch(message, /legacy/i);
    assert.match(message, hint);
    if (exists) assert.equal(readFileSync(path, "utf8"), "preserve");
    else assert.equal(existsSync(path), false);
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
  let visible = false;
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isEnabled: () => true, isMinimized: () => false, isVisible: () => visible,
    show() { visible = true; }, focus() {},
  });
  let checks = 0, notices = 0;
  dialog.showMessageBox = async () => { assert.ok(visible); notices++; };
  t.after(() => win.emit("closed"));
  attachUpdater(win, { dataRootDir: root, getState() { checks++; return { boot: { safeModeActive: true } }; } }, assert.fail);
  win.emit("ready-to-show");
  await tick();
  assert.equal(checks, 0);
  await manualUpdate(win)();
  assert.equal(checks, 1);
  assert.equal(notices, 1);
});

it("explains a detached install failure on the next launch even when checks are disabled", async t => {
  const { desktopOptions } = await import("@open-design/desktop-adapters");
  const { EventEmitter } = await import("node:events");
  const { root, runtime } = fixture(t);
  const notices: string[] = [];
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  const arch = Object.getOwnPropertyDescriptor(process, "arch")!;
  t.after(() => {
    Object.defineProperty(process, "platform", platform);
    Object.defineProperty(process, "arch", arch);
    delete app.isPackaged;
    delete app.getVersion;
    delete app.getLocale;
    delete app.getPath;
  });
  const previous = "1.0.0-beta.9";
  writeFileSync(join(root, "update-recovery.json"), JSON.stringify({
    writerVersion: 1, minReaderVersion: 1, data: { previous, next: "1.0.0-beta.10", pending: true },
  }));
  Object.defineProperty(process, "platform", { value: "win32" });
  Object.defineProperty(process, "arch", { value: "x64" });
  app.getPath = () => join(root, "profile");
  desktopOptions(root).save({ automaticUpdates: false });
  Object.assign(app, { isPackaged: true, getVersion: () => previous, getLocale: () => "zh-CN" });
  const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, isEnabled: () => true, isVisible: () => true });
  dialog.showMessageBox = async (_, options) => {
    notices.push(options.message, ...options.buttons, options.buttons[options.cancelId]);
    return { response: 1 };
  };
  t.after(() => win.emit("closed"));
  attachDetachedUpdater(win, { ...runtime, policy: { ...runtime.policy, disableAutoUpdates: true } }, assert.fail);
  win.emit("ready-to-show");
  await tick();
  assert.deepEqual(notices, ["更新没有装上，当前仍是旧版本，你的内容没有受影响", "重试", "以后再说", "以后再说"]);
});

it("retry requests one manual check, later suppresses the startup check and success stays quiet", async t => {
  const { startupUpdate } = await import("../dist/updater.js");
  const { root, win } = fixture(t);
  app.getLocale = () => "en";
  app.getPath = () => join(root, "profile");
  t.after(() => { delete app.getLocale; delete app.getPath; });
  const previous = "1.0.0-beta.9", next = "1.0.0-beta.10";
  for (const [version, response, expected] of [
    [previous, 0, [true]], [previous, 1, []], [next, 0, [false]], ["1.0.0-beta.11", 1, []],
  ] as const) {
    writeFileSync(join(root, "update-recovery.json"), JSON.stringify({
      writerVersion: 1, minReaderVersion: 1, data: { previous, next, pending: true },
    }));
    let prompts = 0;
    dialog.showMessageBox = async (_, options) => {
      prompts++;
      assert.deepEqual(options.buttons, ["Retry", "Later"]);
      assert.equal(options.message.includes("previous version"), version === previous);
      return { response };
    };
    const calls: boolean[] = [];
    const check = async manual => { calls.push(manual); };
    await startupUpdate(win, root, version, check);
    assert.deepEqual(calls, expected);
    await startupUpdate(win, root, version, check);
    assert.deepEqual(calls, [...expected, false]);
    assert.equal(prompts, Number(version !== next));
  }
});

for (const mode of ["blocked cleanup", "busy receipt", "temporary lock", "destroyed", "dialog rejected", "closed during dialog"]) {
  it("keeps the update notice until shown and acknowledges once under " + mode, async t => {
    const { startupUpdate } = await import("../dist/updater.js");
    const { chmodSync, existsSync, mkdirSync } = await import("node:fs");
    const { root, win } = fixture(t);
    const previous = "1.0.0-beta.9";
    const path = join(root, "update-recovery.json");
    mkdirSync(join(root, "profile"), { recursive: true });
    const save = () => writeFileSync(path, JSON.stringify({
      writerVersion: 1, minReaderVersion: 1, data: { previous, next: "1.0.0-beta.10", pending: true },
    }));
    save();
    app.getLocale = () => "en";
    app.getPath = () => join(root, "profile");
    t.after(() => { delete app.getLocale; delete app.getPath; });
    let shown = 0, checks = 0, destroyed = mode === "destroyed", first = true;
    win.isDestroyed = () => destroyed;
    dialog.showMessageBox = async () => {
      if (first && mode === "dialog rejected") throw Error("no dialog");
      if (first && mode === "closed during dialog") destroyed = true;
      if (!destroyed) shown++;
      return { response: 1 };
    };
    const launch = () => startupUpdate(win, root, previous, async () => { checks++; });
    const blocked = mode === "blocked cleanup" || mode === "temporary lock" || mode === "busy receipt";
    if (mode === "busy receipt") {
      const { SafeJsonFile } = await import("@open-design/desktop-adapters");
      const write = SafeJsonFile.prototype.write;
      let busy = true;
      t.mock.method(SafeJsonFile.prototype, "write", function (data) {
        if (busy && typeof data === "string") {
          busy = false;
          throw Object.assign(Error("Storage lock busy"), { code: "EBUSY" });
        }
        return write.call(this, data);
      });
    }
    const denied = blocked && mode !== "temporary lock";
    if (mode === "temporary lock") {
      // chmod produces a permanent EACCES on POSIX. Model a single sharing
      // violation, then let the retry remove the real handoff.
      const { default: fs } = await import("node:fs");
      const { syncBuiltinESMExports } = await import("node:module");
      const unlink = fs.unlinkSync;
      let busy = true;
      t.mock.method(fs, "unlinkSync", file => {
        if (busy && file === path) {
          busy = false;
          throw Object.assign(Error("Sharing violation"), { code: "EBUSY" });
        }
        return unlink(file);
      });
      syncBuiltinESMExports();
      t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    }
    if (denied && (process.platform === "win32" || process.getuid?.() === 0)) return t.skip("requires POSIX permissions");
    if (denied) chmodSync(root, 0o500);
    try {
      await launch().catch(error => assert.match(error.message, /no dialog/));
      assert.equal(shown, Number(blocked));
      assert.equal(checks, 0);
      if (mode === "temporary lock") assert.equal(existsSync(path), false);
      first = destroyed = false;
      await launch();
      assert.equal(shown, 1);
      await launch();
      assert.equal(shown, 1);
      assert.equal(checks, blocked ? 2 : 1);
    } finally { if (denied) chmodSync(root, 0o700); }
    save();
    await launch();
    assert.equal(shown, 2, "another attempt at the same version has its own notice");
  });
}

it("keeps a rejected handoff pending when the quit error box itself fails", async t => {
  const { root } = fixture(t);
  const { reportInstallFailure } = await import("../dist/updater.js");
  const { UpdateInstallFailure, readUpdateAttempt } = await import("@open-design/desktop-adapters");
  app.getLocale = () => "en";
  app.getPath = () => join(root, "profile");
  t.after(() => { delete app.getLocale; delete app.getPath; });
  writeFileSync(join(root, "update-recovery.json"), JSON.stringify({
    writerVersion: 1, minReaderVersion: 1, data: { previous: "1.0.0-beta.9", next: "1.0.0-beta.10", pending: true },
  }));
  const failure = new UpdateInstallFailure(Error("spawn failed"), readUpdateAttempt(root)!.acknowledge);
  assert.ok(readUpdateAttempt(root));
  dialog.showErrorBox = () => { throw Error("no error box"); };
  await assert.rejects(reportInstallFailure(failure), /no error box/);
  assert.ok(readUpdateAttempt(root));
  dialog.showErrorBox = () => {};
  await reportInstallFailure(failure);
  assert.equal(readUpdateAttempt(root), undefined);
});

it("keeps an unfinished update in safe mode until a normal launch can retry", async t => {
  const { startupUpdate } = await import("../dist/updater.js");
  const { root, win } = fixture(t);
  app.getLocale = () => "en";
  app.getPath = () => join(root, "profile");
  t.after(() => { delete app.getLocale; delete app.getPath; });
  const previous = "1.0.0-beta.9", next = "1.0.0-beta.10";
  const file = join(root, "update-recovery.json");
  const saved = JSON.stringify({ writerVersion: 1, minReaderVersion: 1, data: { previous, next, pending: true } });
  writeFileSync(file, saved);
  const prompts = [], checks = [];
  dialog.showMessageBox = async (_, options) => { prompts.push(options); return { response: 0 }; };
  const check = async manual => { checks.push(manual); };
  await startupUpdate(win, root, previous, check, () => true);
  assert.deepEqual(prompts[0].buttons, ["OK"]);
  assert.match(prompts[0].message, /restart normally/i);
  assert.equal(readFileSync(file, "utf8"), saved);
  assert.deepEqual(checks, []);
  await startupUpdate(win, root, previous, check);
  assert.deepEqual(prompts[1].buttons, ["Retry", "Later"]);
  assert.deepEqual(checks, [true]);
});

it("defers offline startup, coalesces wake events and retires the window timer", async t => {
  const { EventEmitter } = await import("node:events");
  const { root } = fixture(t);
  const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, isEnabled: () => true, isVisible: () => true });
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  t.after(() => {
    win.emit("closed");
    Object.defineProperty(process, "platform", platform);
    for (const name of ["isPackaged", "getVersion", "getPath"]) delete app[name];
  });
  Object.defineProperty(process, "platform", { value: "darwin" });
  Object.assign(app, { isPackaged: true, getVersion: () => "1.0.0-beta.4", getPath: () => join(root, "profile") });
  let online = false, checks = 0;
  net.isOnline = () => online;
  // Count real check entry, stopping at the safe-mode gate before network I/O.
  attachScheduledUpdater(win, { dataRootDir: root, getState() {
    checks++;
    return { boot: { safeModeActive: true } };
  } }, assert.fail);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  win.emit("ready-to-show");
  await tick();
  assert.equal(checks, 0);
  online = true;
  t.mock.timers.tick(30000);
  await tick();
  assert.equal(checks, 1);
  powerMonitor.emit("suspend");
  t.mock.timers.tick(300 * 60000);
  powerMonitor.emit("resume");
  powerMonitor.emit("resume");
  t.mock.timers.tick(29999);
  assert.equal(checks, 1);
  t.mock.timers.tick(1);
  await tick();
  assert.equal(checks, 2);
  t.mock.timers.tick(256 * 60000);
  assert.equal(checks, 3);
  win.emit("closed");
  assert.equal(powerMonitor.listenerCount("resume"), 0);
  t.mock.timers.tick(300 * 60000);
  assert.equal(checks, 3);
});
