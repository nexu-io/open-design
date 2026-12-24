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
  export const dialog = {}, utilityProcess = {}, shell = {}, powerSaveBlocker = {};
  export class Notification extends EventEmitter {
    static isSupported() { return true; }
    constructor(options) { super(); this.options = options; }
    show() { app.notes.push(this); }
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
  const view = { session: new EventEmitter(), getURL: () => "https://open-design.ai/studio/" };
  const win = Object.assign(new EventEmitter(), {
    webContents: view, isDestroyed: () => false, isFocused: () => false, isMinimized: () => true,
    restore: () => calls.push("restore"), show: () => calls.push("show"), focus: () => calls.push("focus"),
    setProgressBar: (n: number) => bars.push(n),
  });
  app.notes = [];
  app.dock = { bounce: (mode: string) => calls.push(mode) };
  shell.showItemInFolder = (file: string) => calls.push(file);
  powerSaveBlocker.start = (type: string) => { calls.push(type); return 0; };
  powerSaveBlocker.stop = (id: number) => calls.push("stop " + id);
  dialog.showErrorBox = () => calls.push("error");
  const downloads = attachDownloads(win as unknown as Electron.BrowserWindow, ["https://assets.open-design.ai"]);
  function begin(total = 100, received = 0, url = "blob:https://open-design.ai/id") {
    const item = Object.assign(new EventEmitter(), {
      getURL: () => url, getFilename: () => "export.txt", getSavePath: () => path,
      getTotalBytes: () => total, getReceivedBytes: () => received,
    });
    view.session.emit("will-download", { preventDefault() {} }, item, view);
    return item;
  }
  return { win, downloads, path, begin, bars, calls };
}

it("combines bytes, keeps one blocker, handles unknown size, interruption, resume and cancellation", t => {
  const { begin, calls, bars } = setup(t);
  const a = begin(100, 50), b = begin(300, 30, "https://open-design.ai/export");
  assert.equal(bars.at(-1), 0.2);
  b.getTotalBytes = () => 0;
  b.emit("updated", {}, "progressing");
  assert.equal(bars.at(-1), 2);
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
  assert.equal(calls.filter(value => value === "informational").length, 2);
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
  assert.deepEqual(calls, ["prevent-app-suspension", "stop 0"]);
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
  dialog.showMessageBox = async () => ({ response: 1 });
  const direct = begin(300, 90);
  await save();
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
    win.emit("closed");
    const count = calls.length;
    item.emit("updated", {}, "progressing");
    item.emit("done", {}, "completed");
    app.notes[0].emit("click");
    assert.equal(calls.length, count);
    assert.equal(calls.at(-1), "stop 0");
    assert.equal(bars.at(-1), -1);
    assert.equal(app.notes.length, 1);
  });
}
