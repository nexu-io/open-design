import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { initializeCloud, readCloud, studio } from "../dist/cloud.js";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it, type TestContext } from "node:test";

const native = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export const app = { getLocale: () => "zh-CN" }, net = {}, BrowserWindow = {};
  export const session = { fromPartition: () => ({ webRequest: { onHeadersReceived() {} } }) };
  export const Menu = {}, powerMonitor = {}, dialog = {}, utilityProcess = {}, shell = {}, powerSaveBlocker = {};
  export class Notification extends EventEmitter {
    static isSupported() { return app.supported; }
    constructor(options) { super(); this.options = options; }
    show() { app.notes.push(this); }
    close() { this.closed = true; this.emit("close"); }
  }
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: native, shortCircuit: true } : next(name, context);
  },
});
const { app, net, dialog, utilityProcess, shell, powerSaveBlocker } = await import(native);
const { allDownloads } = await import("../dist/window-downloads.js");
const { attachDownloads } = await import("../dist/downloads.js");
const { confirmDownloads } = await import("../dist/quit.js");
hooks.deregister();

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "downloads-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "export.txt");
  const calls: string[] = [];
  const bars: number[] = [];
  const modes: unknown[] = [];
  const view = { session: new EventEmitter(), getURL: () => "https://open-design.ai/studio/" };
  const win = Object.assign(new EventEmitter(), {
    webContents: view, isDestroyed: () => false, isFocused: () => false, isMinimized: () => true,
    restore: () => calls.push("restore"), show: () => calls.push("show"), focus: () => calls.push("focus"),
    setProgressBar(n: number, options?: unknown) { bars.push(n); modes.push(options); },
  });
  app.getPath = () => join(root, "profile");
  app.notes = [];
  net.isOnline = () => true;
  app.supported = true;
  app.focus = () => {};
  app.getLocale = () => "zh-CN";
  app.dock = { bounce: (mode: string) => calls.push(mode) };
  const reveal = Promise.withResolvers<void>();
  shell.showItemInFolder = (file: string) => { calls.push(file); reveal.resolve(); };
  powerSaveBlocker.start = (type: string) => { calls.push(type); return 0; };
  powerSaveBlocker.stop = (id: number) => calls.push("stop " + id);
  dialog.showErrorBox = () => calls.push("error");
  const runtime = {};
  const downloads = attachDownloads(win as unknown as Electron.BrowserWindow, ["https://assets.open-design.ai"], runtime);
  t.after(() => downloads.disposeFeedback());
  function begin(total = 100, received = 0, url = "blob:https://open-design.ai/id", origin = "https://open-design.ai", name = "export.txt") {
    const item = Object.assign(new EventEmitter(), {
      setSaveDialogOptions(options) { this.dialogOptions = options; },
      getInitiatorOrigin: () => origin, isPaused: () => false, prevented: false, cancelled: false,
      cancel() { this.cancelled = true; },
      getURL: () => url, getFilename: () => name, getSavePath: () => path,
      getTotalBytes: () => total, getReceivedBytes: () => received,
    });
    view.session.emit("will-download", { preventDefault() { item.prevented = true; } }, item, view);
    return item;
  }
  return { runtime, win, downloads, path, begin, bars, calls, modes, revealed: reveal.promise };
}

it("titles native Save As dialogs in the UI language for blob and same-origin exports", t => {
  const { begin } = setup(t);
  assert.equal(begin().dialogOptions.title, "另存为");
  app.getLocale = () => "en-US";
  const asset = begin(100, 0, "https://open-design.ai/studio/motion-api/assets/video");
  assert.equal(asset.dialogOptions.title, "Save As");
});

it("combines bytes, keeps one blocker, handles unknown size, interruption, resume and cancellation", t => {
  const { begin, calls, bars, modes } = setup(t);
  const a = begin(100, 50), b = begin(300, 30, "https://open-design.ai/export");
  assert.equal(bars.at(-1), 0.2);
  b.getTotalBytes = () => 0;
  b.emit("updated", {}, "progressing");
  assert.equal(bars.at(-1), 2);
  assert.deepEqual(modes.at(-1), { mode: "indeterminate" });
  a.emit("done", {}, "cancelled");
  assert.deepEqual(calls, ["prevent-app-suspension"]);
  b.emit("updated", {}, "interrupted");
  assert.equal(bars.at(-1), -1);
  b.emit("updated", {}, "progressing");
  b.getSavePath = () => "";
  b.emit("done", {}, "interrupted");
  assert.deepEqual(calls, ["prevent-app-suspension", "stop 0", "prevent-app-suspension", "stop 0", "error"]);
  assert.equal(bars.at(-1), -1);
  assert.equal(app.notes.length, 0);
});

it("reads notification preferences at completion without interrupting progress or sleep prevention", t => {
  const { begin, calls, bars } = setup(t);
  const item = begin(100, 50);
  assert.equal(bars.at(-1), 0.5);
  assert.deepEqual(calls, ["prevent-app-suspension"]);
  writeFileSync(join(app.getPath("userData"), "..", "preferences.json"), JSON.stringify({
    minReaderVersion: 1, writerVersion: 1, data: { downloadNotifications: false },
  }));
  item.emit("done", {}, "completed");
  assert.equal(app.notes.length, 0);
  assert.equal(bars.at(-1), -1);
  assert.deepEqual(calls, ["prevent-app-suspension", "stop 0"]);
});

it("bounces once, only notifies in background and safely restores a moved download", async t => {
  const { revealed, win, path, begin, calls } = setup(t);
  win.isFocused = () => true;
  begin().emit("done", {}, "completed");
  assert.equal(app.notes.length, 0);
  win.isFocused = () => false;
  begin().emit("done", {}, "completed");
  assert.deepEqual(app.notes[0].options, { title: "下载完成", body: "export.txt" });
  app.notes[0].emit("click");
  assert.deepEqual(calls.slice(-3), ["restore", "show", "focus"]);
  assert.equal(calls.filter(value => value === "informational").length, 1);
  writeFileSync(path, "");
  begin().emit("done", {}, "completed");
  app.notes[1].emit("click");
  await revealed;
  assert.deepEqual(calls.slice(-4), ["restore", "show", "focus", path]);
});

it("shares feedback with save, releases on cancel or failure and reveals the published copy", async t => {
  const { revealed, path, begin, downloads, calls, bars } = setup(t);
  const save = () => { begin(0, 0, "https://assets.open-design.ai/file"); return downloads.pending; };
  dialog.showSaveDialog = async () => ({ canceled: true });
  await save();
  assert.deepEqual(calls, []);
  assert.deepEqual(bars, []);
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
  let code = 1;
  utilityProcess.fork = () => {
    const child = Object.assign(new EventEmitter(), {
      postMessage(data: { path: string }) {
        child.emit("message", { received: 10, total: 100 });
        if (!code) {
          writeFileSync(data.path, "bytes");
          child.emit("message", { result: "completed" });
        }
        child.emit("exit", code);
      },
    });
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
  await save();
  assert.deepEqual(calls.slice(-2), ["stop 0", "error"]);
  assert.equal(bars.at(-1), -1);
  assert.equal(app.notes.length, 0);
  code = 0;
  writeFileSync(path, "old");
  let prompts = 0;
  dialog.showMessageBox = async () => { prompts++; return { response: 1 }; };
  const direct = begin(300, 90);
  await save();
  assert.equal(prompts, 1);
  assert.ok(bars.includes(0.25));
  assert.equal(bars.at(-1), 0.3);
  app.notes[0].emit("click");
  await revealed;
  assert.equal(calls.at(-1), path.replace(".txt", " (1).txt"));
  direct.emit("done", {}, "cancelled");
  assert.equal(bars.at(-1), -1);
  assert.equal(calls.at(-1), "stop 0");
});

for (const mode of ["closed", "quit"]) {
  it(mode + " clears active transfers once and ignores late completion and stale clicks", t => {
    const { win, begin, downloads, calls, bars } = setup(t);
    begin().emit("done", {}, "completed");
    const item = begin();
    if (mode === "quit") downloads.disposeFeedback();
    const beforeClose = bars.length;
    win.isDestroyed = () => true;
    win.emit("closed");
    assert.equal(bars.length, beforeClose);
    assert.equal(item.cancelled, true);
    assert.equal(app.notes[0].closed, true);
    const count = calls.length;
    item.emit("updated", {}, "progressing");
    item.emit("done", {}, "completed");
    app.notes[0].emit("click");
    assert.equal(calls.length, count);
    assert.equal(calls.at(-1), "stop 0");
    assert.equal(bars.at(-1), mode === "quit" ? -1 : 0);
    assert.equal(app.notes.length, 1);
  });
}

it("offers resume immediately and rechecks resumability after the choice", async t => {
  const { begin, calls } = setup(t);
  let resumable = true, resumed = 0, prompts = 0;
  const item = Object.assign(begin(), { canResume: () => resumable, resume() { resumed++; } });
  dialog.showMessageBox = async () => { prompts++; return { response: 0 }; };
  item.emit("updated", {}, "interrupted");
  item.emit("updated", {}, "interrupted");
  resumable = false;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(prompts, 1);
  assert.equal(resumed, 0);
  assert.equal(item.cancelled, true);
  assert.equal(calls.at(-1), "error");
});

it("waits offline, resumes once online and cancels a later interruption", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { begin, downloads } = setup(t);
  net.isOnline = () => false;
  let resumed = 0, response = 0;
  const item = Object.assign(begin(), { canResume: () => true, resume() {
    resumed++;
    this.emit("updated", {}, "progressing");
  } });
  dialog.showMessageBox = async () => ({ response });
  item.emit("updated", {}, "interrupted");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(resumed, 0);
  net.isOnline = () => true;
  t.mock.timers.tick(1000);
  assert.equal(resumed, 1);
  response = 1;
  item.emit("updated", {}, "interrupted");
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(item.cancelled);
  item.emit("done", {}, "cancelled");
  assert.equal(downloads.directCount, 0);
});

it("reports terminal interruptions even without an updated event", async t => {
  const { begin, calls, downloads } = setup(t);
  const reported = Promise.withResolvers<void>();
  dialog.showErrorBox = () => { calls.push("error"); reported.resolve(); };
  begin().emit("done", {}, "interrupted");
  await reported.promise;
  assert.equal(calls.at(-1), "error");
  assert.equal(downloads.directCount, 0);
});

it("rejects opaque and foreign initiators before either download path", t => {
  const { begin, calls, bars, downloads } = setup(t);
  dialog.showSaveDialog = () => calls.push("save");
  for (const url of ["https://open-design.ai/export", "blob:https://open-design.ai/id", "https://assets.open-design.ai/file"]) {
    for (const origin of ["null", "", "https://other.invalid"]) {
      assert.ok(begin(100, 0, url, origin).prevented);
    }
  }
  assert.equal(downloads.pending, undefined);
  assert.deepEqual(calls, []);
  assert.deepEqual(bars, []);
});

it("serializes eight saves, reports overflow and continues after failures", async t => {
  const { begin, downloads, calls } = setup(t);
  let prompts = 0;
  const gate = Promise.withResolvers<{ canceled: boolean }>();
  dialog.showSaveDialog = async () => {
    prompts++;
    if (prompts === 1) return gate.promise;
    if (prompts === 2) throw Error("expired");
    return { canceled: true };
  };
  for (let i = 0; i < 9; i++) begin(0, 0, "https://assets.open-design.ai/" + i);
  assert.equal(prompts, 1);
  gate.resolve({ canceled: true });
  await downloads.pending;
  assert.equal(prompts, 8);
  assert.deepEqual(calls, ["error", "error"]);
  assert.equal(downloads.pending, undefined);
});

it("forgets queued saves on account reset", async t => {
  const { begin, downloads } = setup(t);
  let prompts = 0;
  dialog.showSaveDialog = async () => { prompts++; return { canceled: true }; };
  for (let i = 0; i < 3; i++) begin(0, 0, "https://assets.open-design.ai/" + i);
  downloads.disposeFeedback();
  await downloads.pending;
  assert.equal(prompts, 1);
});

it("preserves direct progress throughout both save prompts", async t => {
  const { begin, path, downloads, bars, calls } = setup(t);
  writeFileSync(path, "original");
  const direct = begin(100, 60);
  const before = bars.slice();
  const save = Promise.withResolvers<{ canceled: boolean; filePath: string }>();
  dialog.showSaveDialog = () => save.promise;
  let prompts = 0;
  dialog.showMessageBox = async () => { prompts++; return { response: 0 }; };
  begin(0, 0, "https://assets.open-design.ai/file");
  assert.deepEqual(bars, before);
  save.resolve({ canceled: false, filePath: path });
  await downloads.pending;
  assert.equal(prompts, 1);
  assert.deepEqual(bars, before);
  assert.deepEqual(calls, ["prevent-app-suspension"]);
  direct.emit("done", {}, "cancelled");
});

it("clamps per-item bytes and retries failed blocker release independently of the progress bar", t => {
  const { begin, bars, downloads } = setup(t);
  const a = begin(100, 200), b = begin(100, -1);
  assert.equal(bars.at(-1), 0.5);
  a.getReceivedBytes = () => NaN;
  a.emit("updated", {}, "progressing");
  assert.equal(bars.at(-1), 0);
  b.getTotalBytes = () => Infinity;
  b.emit("updated", {}, "progressing");
  assert.equal(bars.at(-1), 2);
  let attempts = 0;
  powerSaveBlocker.stop = () => { if (++attempts === 1) throw Error("unavailable"); };
  a.emit("done", {}, "cancelled");
  b.emit("done", {}, "cancelled");
  assert.equal(bars.at(-1), -1);
  downloads.disposeFeedback();
  assert.equal(attempts, 2);
});

it("retires notifications and interrupted items while allowing reuse of the same window", t => {
  const { begin, downloads, calls } = setup(t);
  app.getLocale = () => "en";
  begin().emit("done", {}, "completed");
  assert.equal(app.notes[0].options.title, "Download complete");
  const old = begin();
  old.emit("updated", {}, "interrupted");
  downloads.disposeFeedback();
  assert.ok(old.cancelled);
  const before = calls.slice();
  old.emit("updated", {}, "progressing");
  old.emit("done", {}, "completed");
  app.notes[0].emit("click");
  assert.deepEqual(calls, before);
  begin().emit("done", {}, "completed");
  assert.equal(app.notes.length, 2);
  app.supported = false;
  begin().emit("done", {}, "completed");
  assert.equal(app.notes.length, 2);
});

it("reveals a completed download when clicked in Windows Action Center after timeout", async t => {
  const { revealed, begin, path, calls } = setup(t);
  writeFileSync(path, "saved");
  begin().emit("done", {}, "completed");
  const note = app.notes[0];
  note.emit("close", { reason: "timedOut" });
  note.emit("click");
  await revealed;
  assert.deepEqual(calls.slice(-4), ["restore", "show", "focus", path]);
});

it("removes timed-out Windows notifications on account reset and ignores late clicks", t => {
  const { begin, downloads, calls } = setup(t);
  begin().emit("done", {}, "completed");
  const note = app.notes[0];
  note.emit("close", { reason: "timedOut" });
  downloads.disposeFeedback();
  assert.equal(note.closed, true);
  const before = calls.slice();
  note.emit("click");
  assert.deepEqual(calls, before);
});

it("offers the interrupted file even without done, and never cancels a resumed transfer", async t => {
  const { begin, downloads, bars } = setup(t);
  const item = Object.assign(begin(), { canResume: () => true, resume() { this.emit("updated", {}, "progressing"); } });
  item.emit("updated", {}, "interrupted");
  assert.equal(bars.at(-1), -1);
  assert.equal(downloads.directCount, 1);
  const choice = Promise.withResolvers<{ response: number }>();
  dialog.showMessageBox = (_: unknown, options: Electron.MessageBoxOptions) => {
    assert.match(options.detail!, /export.txt/);
    assert.deepEqual(options.buttons, ["稍后处理", "取消下载", "继续下载"]);
    return choice.promise;
  };
  assert.ok(downloads.offerInterruptedDownload());
  item.resume();
  choice.resolve({ response: 1 });
  await choice.promise;
  assert.equal(item.cancelled, false);
  assert.equal(downloads.offerInterruptedDownload(), false);
  item.emit("updated", {}, "interrupted");
  assert.ok(downloads.offerInterruptedDownload());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(item.cancelled, true);
  assert.equal(downloads.directCount, 1);
  item.emit("done", {}, "cancelled");
  assert.equal(downloads.directCount, 0);
});

it("serializes interrupted downloads and drops stale prompts", async t => {
  const { begin, downloads } = setup(t);
  const gate = Promise.withResolvers<{ response: number }>();
  let calls = 0;
  dialog.showMessageBox = () => { calls++; return gate.promise; };
  const items = [begin(), begin(), begin()];
  for (const item of items) item.emit("updated", {}, "interrupted");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  items[1].emit("done", {}, "cancelled");
  gate.resolve({ response: 1 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
  assert.ok(items[0].cancelled && items[2].cancelled);
  downloads.disposeFeedback();
});

it("keeps the interrupted asset pending until explicit cancellation", async t => {
  const { begin, path, downloads, calls } = setup(t);
  let saves = 0;
  const choice = Promise.withResolvers<{ response: number }>();
  const asked = Promise.withResolvers<Electron.MessageBoxOptions>();
  dialog.showSaveDialog = async () => ({ canceled: ++saves > 1, filePath: path });
  dialog.showMessageBox = (_, options) => { asked.resolve(options); return choice.promise; };
  utilityProcess.fork = () => {
    const child = Object.assign(new EventEmitter(), { postMessage() { child.emit("message", { result: "interrupted" }); child.emit("exit", 0); } });
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
  begin(0, 0, "https://assets.open-design.ai/1");
  const options = await Promise.race([asked.promise, downloads.pending]);
  assert.deepEqual(options?.buttons, ["重新下载", "取消下载"]);
  assert.equal(options?.defaultId, 0);
  assert.equal(options?.cancelId, 1);
  assert.equal(saves, 1);
  choice.resolve({ response: 1 });
  await downloads.pending;
  assert.equal(saves, 1);
  assert.ok(!calls.includes("error"));
});

it("suggests the same local directory for Chromium and copy saves and warns on fallback", async t => {
  const { desktopOptions } = await import("@open-design/desktop-adapters");
  const { begin, downloads, path, win } = setup(t);
  const root = join(path, "..");
  const { probeFolder } = await import("../dist/download-folder.js");
  const file = desktopOptions(root);
  file.save({ directory: root });
  await probeFolder(root);
  assert.equal(begin().dialogOptions.defaultPath, path);
  let suggested;
  dialog.showSaveDialog = async (_, options) => { suggested = options.defaultPath; return { canceled: true }; };
  begin(1, 0, "https://assets.open-design.ai/file");
  await downloads.pending;
  assert.equal(suggested, path);
  let warnings = 0;
  const parents = [];
  const notices = [];
  dialog.showMessageBox = async (parent, options) => { warnings++; parents.push(parent); notices.push(options); };
  file.save({ directory: path });
  assert.equal(begin().dialogOptions.defaultPath, join(app.getPath("downloads"), "export.txt"));
  assert.equal(warnings, 1);
  assert.match(notices[0].message, /正在检查/);
  begin(1, 0, "https://assets.open-design.ai/file");
  await downloads.pending;
  assert.equal(warnings, 2);
  assert.equal(notices[1].type, "warning");
  mkdirSync(path);
  await probeFolder(path);
  assert.equal(begin().dialogOptions.defaultPath, join(path, "export.txt"));
  await probeFolder(path);
  rmSync(path, { recursive: true });
  await probeFolder(path);
  begin();
  assert.equal(warnings, 3);
  file.save({ directory: join(root, "missing") });
  begin();
  assert.equal(warnings, 4);
  assert.deepEqual(parents, [win, win, win, win]);
});

it("requires both a completed message and a clean exit before publishing a download", async t => {
  const { begin, path, downloads, calls } = setup(t);
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
  for (const [result, code] of [[undefined, 0], ["failed", 0], ["completed", 1], ["interrupted", 2]]) {
    utilityProcess.fork = () => {
      const child = Object.assign(new EventEmitter(), {
        postMessage(data) {
          writeFileSync(data.path, "partial");
          if (result) child.emit("message", { result });
          child.emit("exit", code);
        },
      });
      queueMicrotask(() => child.emit("spawn"));
      return child;
    };
    begin(1, 0, "https://assets.open-design.ai/file");
    await downloads.pending;
    assert.equal(existsSync(path), false);
    assert.equal(calls.pop(), "error");
  }
});

it("keeps download consent responsive while the configured volume stalls", async t => {
  const { desktopOptions } = await import("@open-design/desktop-adapters");
  const { default: fs } = await import("node:fs");
  const { syncBuiltinESMExports } = await import("node:module");
  const { begin, downloads, path, win } = setup(t);
  desktopOptions(join(path, "..")).save({ directory: path });
  const pending = Promise.withResolvers<never>();
  const asyncStat = fs.promises.lstat;
  t.mock.method(fs.promises, "lstat", (target, ...args) => target === path ? pending.promise : asyncStat(target, ...args));
  const original = fs.lstatSync;
  t.mock.method(fs, "lstatSync", (target, ...args) => {
    if (target === path) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
    return original(target, ...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  dialog.showMessageBox = async () => ({ response: 0 });
  const start = performance.now();
  begin();
  begin(1, 0, "https://assets.open-design.ai/file");
  assert.equal(downloads.saveCount, 1);
  assert.equal(downloads.directCount, 1);
  dialog.showMessageBoxSync = (_, options) => { assert.equal(options.defaultId, 0); return 0; };
  assert.equal(confirmDownloads(win, downloads), false);
  assert.equal(confirmDownloads(win, downloads, true), false);
  assert.ok(performance.now() - start < 400, "slow mount blocked consent");
  dialog.showSaveDialog = assert.fail;
  downloads.disposeFeedback();
  await downloads.pending;
  assert.ok(performance.now() - start < 2000);
  pending.reject(Error("disconnected"));
});

for (const [reason, message] of [["full", "空间不足"], ["readonly", "只读"], ["denied", "无权"]]) {
  it("retries " + reason + " at a new destination before the next queued export", async t => {
    const { begin, downloads, calls, path } = setup(t);
    const targets = [path, path + ".copy"];
    const order: string[] = [];
    dialog.showSaveDialog = async () => {
      const filePath = targets.shift();
      return { canceled: !filePath, filePath };
    };
    dialog.showMessageBox = async (_, options) => {
      assert.ok(options.message.includes(message));
      assert.match(options.buttons[0], /另存为/);
      assert.equal(options.cancelId, 1);
      assert.equal(downloads.saveCount, 2);
      return { response: 0 };
    };
    utilityProcess.fork = () => {
      const child = Object.assign(new EventEmitter(), { postMessage(data) {
        order.push(data.url);
        if (order.length === 1) child.emit("message", { result: "failed", reason });
        else {
          writeFileSync(data.path, "ok");
          child.emit("message", { result: "completed" });
        }
        child.emit("exit", 0);
      } });
      setImmediate(() => child.emit("spawn"));
      return child;
    };
    const first = "https://assets.open-design.ai/1";
    begin(1, 0, first);
    begin(1, 0, "https://assets.open-design.ai/2");
    await downloads.pending;
    assert.deepEqual(order, [first, first]);
    assert.ok(!calls.includes("error") && !existsSync(path) && existsSync(path + ".copy"));
    assert.equal(downloads.saveCount, 0);
  });
}

it("explains a verified space shortage on a terminal Chromium interruption", async t => {
  const { begin } = setup(t);
  const notice = Promise.withResolvers<string>();
  dialog.showErrorBox = (_, message) => notice.resolve(message);
  begin(Number.MAX_SAFE_INTEGER).emit("done", {}, "interrupted");
  assert.match(await notice.promise, /空间不足.*重新导出.*其他位置/);
});

it("drops a notification reveal if the account changes during the path lookup", async t => {
  const { begin, downloads, calls, path } = setup(t);
  const { default: fs } = await import("node:fs/promises");
  const { syncBuiltinESMExports } = await import("node:module");
  const gate = Promise.withResolvers<void>();
  t.mock.method(fs, "access", () => gate.promise);
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  writeFileSync(path, "saved");
  begin().emit("done", {}, "completed");
  app.notes[0].emit("click");
  downloads.suspend();
  gate.resolve();
  await gate.promise;
  downloads.disposeFeedback();
  assert.ok(!calls.includes(path));
});

for (const retry of [true, false]) it((retry ? "retries" : "cancels") +
    " a full export while late cleanup preserves a nested retry and removes only empty directories", async t => {
  const { default: fs } = await import("node:fs/promises");
  const { syncBuiltinESMExports } = await import("node:module");
  const { begin, downloads, path, runtime } = setup(t);
  const replacement = allDownloads(new Map(), runtime);
  const release = Promise.withResolvers<void>();
  const removed = Promise.withResolvers<void>();
  const original = fs.rm;
  const removeEmpty = fs.rmdir;
  const parts: string[] = [];
  const warnings: unknown[][] = [];
  t.mock.method(console, "warn", (...args) => warnings.push(args));
  let stalled = false;
  t.mock.method(fs, "rm", async (target, options) => {
    if (stalled) return original(target, options);
    stalled = true;
    await release.promise;
    await original(target, options);
    if (options?.recursive) removed.resolve();
  });
  t.mock.method(fs, "rmdir", async target => {
    try { await removeEmpty(target); }
    finally { if (target === dirname(parts[0])) removed.resolve(); }
  });
  syncBuiltinESMExports();
  t.after(() => { release.resolve(); t.mock.restoreAll(); syncBuiltinESMExports(); });
  const targets = [path, path + ".next"];
  let prompts = 0;
  const suggestions: string[] = [];
  dialog.showSaveDialog = async (_, options) => {
    suggestions.push(options.defaultPath);
    return { canceled: false, filePath: targets.shift() };
  };
  dialog.showMessageBox = async (_, options) => {
    assert.match(options.message, /空间不足/);
    assert.equal(warnings.length, 0);
    if (retry) targets.unshift(join(dirname(parts[0]), "retry.txt"));
    prompts++;
    return { response: retry ? 0 : 1 };
  };
  utilityProcess.fork = () => {
    const child = Object.assign(new EventEmitter(), { postMessage(data) {
      parts.push(data.path);
      writeFileSync(data.path, data.url.endsWith("/1") ? "first" : "second");
      child.emit("message", parts.length === 1 ? { result: "failed", reason: "full" } : { result: "completed" });
      child.emit("exit", 0);
    } });
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
  begin(1, 0, "https://assets.open-design.ai/1");
  begin(1, 0, "https://assets.open-design.ai/2");
  let timer;
  try {
    await Promise.race([downloads.pending, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("cleanup blocked the queue")), 1600);
    })]);
    assert.equal(prompts, 1);
    assert.equal(downloads.saveCount, 0);
    assert.ok(stalled && existsSync(parts[0]));
    assert.ok(replacement.pending, "the 250ms queue deadline must not release update admission");
    assert.equal(new Set(parts).size, retry ? 3 : 2);
    // The Chinese prompt must not set the retry flag on either fresh save.
    const normal = join(app.getPath("downloads"), "export.txt");
    assert.deepEqual(suggestions, retry ? [normal, "export.txt", normal] : [normal, normal]);
    assert.equal(existsSync(path), false);
    assert.deepEqual(warnings, [["Download cleanup failed", "timeout"]]);
  } finally {
    clearTimeout(timer);
    release.resolve();
    if (stalled) await removed.promise;
  }
  await replacement.pending;
  assert.equal(replacement.pending, undefined);
  assert.equal(existsSync(parts[0]), false);
  const directory = dirname(parts[0]);
  if (retry) {
    assert.equal(await fs.readFile(join(directory, "retry.txt"), "utf8"), "first");
    assert.deepEqual(await fs.readdir(directory), ["retry.txt"]);
  } else assert.equal(existsSync(directory), false);
  for (const part of parts.slice(1)) assert.equal(existsSync(dirname(part)), false);
  assert.equal(await fs.readFile(path + ".next", "utf8"), "second");
});

it("reports only the cleanup category when publication succeeded", async t => {
  const { default: fs } = await import("node:fs/promises");
  const { syncBuiltinESMExports } = await import("node:module");
  const { begin, downloads, path, calls } = setup(t);
  const warnings: unknown[][] = [];
  t.mock.method(console, "warn", (...args) => warnings.push(args));
  t.mock.method(fs, "rm", async target => { throw Object.assign(Error(target), { code: "EACCES" }); });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
  dialog.showMessageBox = assert.fail;
  utilityProcess.fork = () => {
    const child = Object.assign(new EventEmitter(), { postMessage(data) {
      writeFileSync(data.path, "published");
      child.emit("message", { result: "completed" });
      child.emit("exit", 0);
    } });
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
  begin(1, 0, "https://assets.open-design.ai/1");
  await downloads.pending;
  assert.deepEqual(warnings, [["Download cleanup failed", "denied"]]);
  assert.ok(!calls.includes("error"));
  assert.equal(await fs.readFile(path, "utf8"), "published");
});

it("distinguishes an unknown folder probe failure from a confirmed missing folder", async t => {
  const { default: fs } = await import("node:fs/promises");
  const { syncBuiltinESMExports } = await import("node:module");
  const { probeFolder, folderStatus, selectedFolder } = await import("../dist/download-folder.js");
  const { path } = setup(t);
  selectedFolder(path);
  let code = "EIO";
  t.mock.method(fs, "lstat", async () => { throw Object.assign(Error(), { code }); });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.equal(await probeFolder(path), "unchecked");
  assert.equal(folderStatus(path), "unchecked");
  code = "ENOENT";
  assert.equal(await probeFolder(path), "unavailable");
  assert.equal(folderStatus(path), "unavailable");
});

it("bounds folder probes, recovers after timeout and ignores older completions", async t => {
  const { default: fs } = await import("node:fs/promises");
  const { syncBuiltinESMExports } = await import("node:module");
  const { probeFolder, folderStatus } = await import("../dist/download-folder.js");
  const { path } = setup(t);
  const recent = path + ".new";
  mkdirSync(path);
  mkdirSync(recent);
  const stat = fs.lstat;
  const release = Promise.withResolvers<void>();
  let probes = 0;
  t.mock.method(fs, "lstat", async target => {
    if (target === path || target === recent) {
      probes++;
      if (probes === 1) await release.promise;
    }
    return stat(target);
  });
  syncBuiltinESMExports();
  t.after(() => { release.resolve(); t.mock.restoreAll(); syncBuiltinESMExports(); });
  const older = probeFolder(path);
  assert.equal(probeFolder(path), older);
  const newer = probeFolder(recent);
  assert.equal(await probeFolder(join(path, "..")), "unchecked");
  assert.equal(await newer, "verified");
  release.resolve();
  assert.equal(await older, "verified");
  assert.equal(folderStatus(recent), "verified");
  assert.equal(probes, 2);
  const stuck = Promise.withResolvers<void>();
  t.mock.method(fs, "lstat", async target => {
    if (target === path && ++probes === 3) { await stuck.promise; throw Error("offline"); }
    return stat(target);
  });
  syncBuiltinESMExports();
  assert.equal(await probeFolder(path), "unchecked");
  assert.equal(folderStatus(path), "unchecked");
  assert.equal(await probeFolder(path), "unchecked");
  stuck.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await probeFolder(path), "verified");
  assert.equal(folderStatus(path), "verified");
});

it("shares timed-out destination I/O with the folder budget until access and statfs settle", async t => {
  const { default: fs } = await import("node:fs/promises");
  const { syncBuiltinESMExports } = await import("node:module");
  const { checkDestination } = await import("../dist/storage-check.js");
  const { probeFolder } = await import("../dist/download-folder.js");
  const { path } = setup(t);
  const root = dirname(path);
  const held = Promise.withResolvers<void>();
  const calls: string[] = [];
  t.mock.method(fs, "access", async target => {
    calls.push(target);
    if (target === path) await held.promise;
  });
  t.mock.method(fs, "statfs", async () => {
    await held.promise;
    return { bavail: 5, bsize: 1 };
  });
  syncBuiltinESMExports();
  t.after(() => { held.resolve(); t.mock.restoreAll(); syncBuiltinESMExports(); });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (let i = 0; i < 6; i++) {
    const checks = [checkDestination(path, i), checkDestination(root, i)];
    await Promise.resolve();
    t.mock.timers.tick(751);
    assert.deepEqual(await Promise.all(checks), [undefined, undefined]);
  }
  assert.deepEqual(calls, [path, root]);
  assert.equal(await probeFolder(root), "unchecked");
  held.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await Promise.all([checkDestination(root, 5), checkDestination(root, 6)]), [undefined, "full"]);
  assert.equal(calls.length, 3);
  assert.equal(await probeFolder(root), "verified");
});

it("keeps a newly selected folder verified across a concurrent focus refresh of the previous folder", async t => {
  const { nativeOptions, downloadPath } = await import("../dist/native-options.js");
  const { desktopOptions } = await import("@open-design/desktop-adapters");
  const { probeFolder } = await import("../dist/download-folder.js");
  const { default: fs } = await import("node:fs/promises");
  const { syncBuiltinESMExports } = await import("node:module");
  const { win, path } = setup(t);
  const old = dirname(path);
  desktopOptions(old).save({ directory: old });
  mkdirSync(path);
  const checking = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const stat = fs.lstat;
  t.mock.method(fs, "lstat", async target => {
    if (target === path) { checking.resolve(); await release.promise; }
    return stat(target);
  });
  syncBuiltinESMExports();
  t.after(() => { release.resolve(); t.mock.restoreAll(); syncBuiltinESMExports(); });
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  dialog.showMessageBox = async () => ({ response: 0 });
  const menu = nativeOptions(win, false, () => true, assert.fail);
  const choosing = menu.find(item => item.label === "Download location").submenu[0].click();
  await checking.promise;
  win.emit("focus");
  await probeFolder(old);
  release.resolve();
  await choosing;
  assert.equal(desktopOptions(old).read().directory, path);
  assert.equal(downloadPath(win, "new.txt"), join(path, "new.txt"));
});

it("checks search permission along with write access before reporting a destination usable", async t => {
  const { default: fs } = await import("node:fs/promises");
  const { syncBuiltinESMExports } = await import("node:module");
  const { checkDestination } = await import("../dist/storage-check.js");
  t.mock.method(fs, "access", async (_, mode) => {
    if (mode & fs.constants.X_OK) throw Object.assign(Error(), { code: "EACCES" });
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.equal(await checkDestination(tmpdir(), 1), "denied");
});

for (const zh of [true, false]) it("keeps both save dialogs open when folder checks are busy " + (zh ? "zh" : "en"), async t => {
  const { nativeOptions } = await import("../dist/native-options.js");
  const { desktopOptions } = await import("@open-design/desktop-adapters");
  const { checkDestination } = await import("../dist/storage-check.js");
  const { folderStatus, probeFolder } = await import("../dist/download-folder.js");
  const { default: fs } = await import("node:fs/promises");
  const { syncBuiltinESMExports } = await import("node:module");
  const { win, begin, downloads, path } = setup(t);
  app.getLocale = () => zh ? "zh-CN" : "en";
  const root = dirname(path);
  const file = desktopOptions(root);
  file.save({ directory: root });
  mkdirSync(path);
  const held = Promise.withResolvers<void>();
  const access = fs.access;
  t.mock.method(fs, "access", async (target, mode) => {
    if (target === path + "1" || target === path + "2") await held.promise;
    return access(target, mode);
  });
  syncBuiltinESMExports();
  t.after(() => { held.resolve(); t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.equal(await probeFolder(root), "verified");
  const busy = [checkDestination(path + "1", 1), checkDestination(path + "2", 1)];
  const notices: string[] = [];
  dialog.showMessageBox = async (_, options) => { notices.push(options.message); };
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  const menu = nativeOptions(win, zh, () => true, message => notices.push(message));
  const choose = menu.find(item => item.label === (zh ? "下载位置" : "Download location")).submenu[0].click;
  const fallback = join(app.getPath("downloads"), "export.txt");
  assert.equal(begin().dialogOptions.defaultPath, fallback);
  let suggested;
  dialog.showSaveDialog = async (_, options) => { suggested = options.defaultPath; return { canceled: true }; };
  begin(1, 0, "https://assets.open-design.ai/file");
  await downloads.pending;
  assert.equal(suggested, fallback);
  await choose();
  assert.equal(file.read().directory, root);
  assert.match(notices[0], zh ? /暂时无法检查下载目录/ : /unable to check the download folder/i);
  assert.match(notices[1], zh ? /稍后重试/ : /try again later/i);
  assert.match(notices[1], zh ? /这次可以用另存为选位置/ : /use Save As to choose.*this time/i);
  assert.equal(notices.length, 2);
  assert.equal(folderStatus(path), "unchecked");
  held.resolve();
  await Promise.all(busy);
  await choose();
  assert.equal(file.read().directory, path);
  assert.equal(folderStatus(path), "verified");
  assert.equal(begin().dialogOptions.defaultPath, join(path, "export.txt"));
  begin(1, 0, "https://assets.open-design.ai/file");
  await downloads.pending;
  assert.equal(suggested, join(path, "export.txt"));
  assert.equal(notices.length, 2);
});

for (const result of ["failed", "completed"])
for (const replacement of ["file", "directory", "parent link"]) it("preserves a replaced download " + replacement + " during cleanup after " + result, async t => {
  const { renameSync, readFileSync, linkSync, symlinkSync } = await import("node:fs");
  const { begin, downloads, path } = setup(t);
  let part: string;
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
  utilityProcess.fork = () => {
    const child = Object.assign(new EventEmitter(), { postMessage(data) {
      part = data.path;
      writeFileSync(part, "original");
      if (replacement === "parent link") {
        const directory = dirname(part);
        renameSync(directory, directory + ".old");
        mkdirSync(directory + ".user");
        writeFileSync(join(directory + ".user", "part"), "replacement");
        symlinkSync(directory + ".user", directory, "junction");
      } else if (replacement === "directory") {
        const directory = dirname(part);
        renameSync(directory, directory + ".old");
        mkdirSync(directory);
        linkSync(join(directory + ".old", "part"), part);
      } else {
        renameSync(part, part + ".old");
        writeFileSync(part, "replacement");
      }
      child.emit("message", { result });
      child.emit("exit", 0);
    } });
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
  begin(1, 0, "https://assets.open-design.ai/file");
  await downloads.pending;
  assert.equal(readFileSync(part!, "utf8"), replacement === "directory" ? "original" : "replacement");
  assert.equal(existsSync(path), false);
});

it("truncates download names at grapheme boundaries and trims the new Windows tail", t => {
  const { begin } = setup(t);
  for (const name of ["x".repeat(55) + "." + "y".repeat(185), "x".repeat(239) + ".  xxx",
    "x".repeat(235) + "👩‍💻.png", "x".repeat(235) + "é.pdf", "👩‍💻".repeat(60) + ".zip"]) {
    const leaf = begin(1, 0, undefined, undefined, name).dialogOptions.defaultPath.split(/[\\/]/).at(-1);
    assert.ok(Buffer.byteLength(leaf) <= 240 && leaf.length <= 240);
    assert.doesNotMatch(leaf, /[. ]$/);
    if (/\.[a-z]{3}$/.test(name)) {
      assert.ok(leaf.endsWith(name.slice(-4)));
      assert.match(leaf.slice(0, -4), /^(?:x|👩‍💻|é)+$/u);
    }
  }
});

it("admits only exact same-origin HTTP downloads initiated by local Studio", t => {
  const { win, begin, downloads } = setup(t);
  const root = realpathSync(dirname(app.getPath("userData")));
  t.after(() => initializeCloud(root, true));
  for (const id of ["production", "test", "local"] as const) {
    readCloud(root, false).save!(id);
    initializeCloud(root, false);
    win.webContents.getURL = () => studio;
    const origin = new URL(studio).origin;
    for (const base of ["http://127.0.0.1:5173/", "http://localhost:5173/", "http://user@127.0.0.1:5173/",
      "http://127.1:5173/", "http://127.0.0.1:5174/", "http://example.org/"]) {
      const item = begin(100, 0, base + "export", origin);
      assert.equal(item.prevented, base !== studio);
      if (base === studio) {
        assert.equal(downloads.directCount, 1);
        item.emit("done", {}, "cancelled");
        assert.equal(begin(100, 0, base + "export", "http://127.0.0.1:5174").prevented, true);
      }
      assert.equal(downloads.directCount, 0);
    }
  }
});
