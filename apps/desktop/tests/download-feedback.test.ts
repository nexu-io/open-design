import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
const { app, dialog, utilityProcess, shell, powerSaveBlocker } = await import(native);
const { attachDownloads } = await import("../dist/downloads.js");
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
  app.supported = true;
  app.focus = () => {};
  app.getLocale = () => "zh-CN";
  app.dock = { bounce: (mode: string) => calls.push(mode) };
  shell.showItemInFolder = (file: string) => calls.push(file);
  powerSaveBlocker.start = (type: string) => { calls.push(type); return 0; };
  powerSaveBlocker.stop = (id: number) => calls.push("stop " + id);
  dialog.showErrorBox = () => calls.push("error");
  const downloads = attachDownloads(win as unknown as Electron.BrowserWindow, ["https://assets.open-design.ai"]);
  function begin(total = 100, received = 0, url = "blob:https://open-design.ai/id", origin = "https://open-design.ai") {
    const item = Object.assign(new EventEmitter(), {
      setSaveDialogOptions(options) { this.dialogOptions = options; },
      getInitiatorOrigin: () => origin, isPaused: () => false, prevented: false, cancelled: false,
      cancel() { this.cancelled = true; },
      getURL: () => url, getFilename: () => "export.txt", getSavePath: () => path,
      getTotalBytes: () => total, getReceivedBytes: () => received,
    });
    view.session.emit("will-download", { preventDefault() { item.prevented = true; } }, item, view);
    return item;
  }
  return { win, downloads, path, begin, bars, calls, modes };
}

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
  b.emit("done", {}, "interrupted");
  assert.deepEqual(calls, ["prevent-app-suspension", "stop 0", "prevent-app-suspension", "stop 0"]);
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

it("bounces once, only notifies in background and safely restores a moved download", t => {
  const { win, path, begin, calls } = setup(t);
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
  assert.deepEqual(calls.slice(-4), ["restore", "show", "focus", path]);
});

it("shares feedback with save, releases on cancel or failure and reveals the published copy", async t => {
  const { path, begin, downloads, calls, bars } = setup(t);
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
        if (!code) writeFileSync(data.path, "bytes");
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

it("reveals a completed download when clicked in Windows Action Center after timeout", t => {
  const { begin, path, calls } = setup(t);
  writeFileSync(path, "saved");
  begin().emit("done", {}, "completed");
  const note = app.notes[0];
  note.emit("close", { reason: "timedOut" });
  note.emit("click");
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
  await Promise.resolve();
  assert.equal(item.cancelled, true);
  assert.equal(downloads.directCount, 1);
  item.emit("done", {}, "cancelled");
  assert.equal(downloads.directCount, 0);
});

it("suggests the same local directory for Chromium and copy saves and warns on fallback", async t => {
  const { desktopOptions } = await import("@open-design/desktop-adapters");
  const { begin, downloads, path } = setup(t);
  const root = join(path, "..");
  const file = desktopOptions(root);
  file.save({ directory: root });
  assert.equal(begin().dialogOptions.defaultPath, path);
  let suggested;
  dialog.showSaveDialog = async (_, options) => { suggested = options.defaultPath; return { canceled: true }; };
  begin(1, 0, "https://assets.open-design.ai/file");
  await downloads.pending;
  assert.equal(suggested, path);
  let warnings = 0;
  dialog.showMessageBox = async () => { warnings++; };
  file.save({ directory: path });
  assert.equal(begin().dialogOptions.defaultPath, join(app.getPath("downloads"), "export.txt"));
  assert.equal(warnings, 1);
});
