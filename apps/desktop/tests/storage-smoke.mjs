// Linux Electron, isolated temporary profile, loopback only. No real disk exhaustion.
import { app, BrowserWindow, dialog, utilityProcess } from "electron";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { checkDestination } from "../dist/storage-check.js";
import { attachDownloads } from "../dist/downloads.js";
import { bootstrapDesktopShell } from "../dist/main.js";
import { openAccountWindows } from "../dist/account-windows.js";
import { attachQuit, confirmDownloads } from "../dist/quit.js";
import { desktopOptions } from "@open-design/desktop-adapters";

const root = mkdtempSync(join(tmpdir(), "storage-smoke-"));
app.once("quit", () => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, "profile"));
app.setPath("userData", join(root, "profile"));
desktopOptions(root).save({ language: "en" });
const server = createServer((req, res) => {
  if (req.url === "/full") res.setHeader("content-length", String(Number.MAX_SAFE_INTEGER));
  res.setHeader("connection", "close");
  res.end("export");
});
app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(root);
  let attempts = 0;
  dialog.showMessageBoxSync = options => {
    assert.match(options.detail, /permission/);
    assert.equal(options.cancelId, 1);
    return attempts++;
  };
  chmodSync(root, 0o500);
  try { await assert.rejects(openAccountWindows(root, runtime, assert.fail), { code: "ERR_SQLITE_ERROR", errcode: 14 }); }
  finally { chmodSync(root, 0o700); }
  assert.equal(attempts, 2);

  console.log("PASS first profile write denied, retry and quit");
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const win = new BrowserWindow({ show: false });
  const view = win.webContents;
  view.getURL = () => "https://open-design.ai/studio/";
  win.isFocused = () => true;
  const downloads = attachDownloads(win, ["https://assets.open-design.ai"], runtime);
  attachQuit(win, runtime, downloads);
  await win.loadURL("data:text/html,<p>export</p>");
  const fork = utilityProcess.fork;
  const denied = join(root, "denied");
  mkdirSync(denied, { mode: 0o500 });
  const errors = [];
  dialog.showErrorBox = () => errors.push("unexpected error");
  const begin = () => view.session.emit("will-download", { preventDefault() {} }, {
    getURL: () => "https://assets.open-design.ai/file", getInitiatorOrigin: () => "https://open-design.ai",
    getFilename: () => "export",
  }, view);
  const release = Promise.withResolvers();
  const cleaned = Promise.withResolvers();
  const removeEmpty = fs.rmdir;
  const stalledDirectory = Promise.withResolvers();
  let stalled = false;
  fs.rmdir = async path => {
    if (stalled) return removeEmpty(path);
    stalled = true;
    stalledDirectory.resolve(path);
    await release.promise;
    try { await removeEmpty(path); }
    finally { cleaned.resolve(); }
  };
  syncBuiltinESMExports();
  // Hold both diagnostic slots across the real worker retries to a writable disk.
  const access = fs.access;
  const offline = [join(root, "offline-a"), join(root, "offline-b")];
  const reconnect = Promise.withResolvers();
  const settled = Promise.withResolvers();
  let outstanding = 0;
  fs.access = async (path, ...args) => {
    if (!offline.includes(path)) return access(path, ...args);
    outstanding++;
    await reconnect.promise;
    try { return await access(path, ...args); }
    finally { if (!--outstanding) settled.resolve(); }
  };
  syncBuiltinESMExports();
  for (let i = 0; i < 6; i++) await Promise.all(offline.map(path => checkDestination(path, 1)));
  assert.equal(outstanding, 2);
  for (const [mode, target, reason] of [
    ["full", join(root, "large"), "Not enough space"],
    ["readonly", join(root, "simulated-readonly"), "read-only"],
    ["denied", join(denied, "export"), "No permission"],
  ]) {
    let output = join(root, mode + ".txt");
    const paths = [target, output];
    const prompts = [];
    dialog.showSaveDialog = async () => {
      const filePath = paths.shift();
      if (mode === "readonly" && filePath === target) throw Object.assign(Error(), { code: "EROFS" });
      return { canceled: !filePath, filePath };
    };
    dialog.showMessageBox = async (_, options) => {
      prompts.push(options.message);
      if (mode === "full") {
        output = join(await stalledDirectory.promise, "retry.txt");
        paths[0] = output;
      }
      return { response: prompts.length === 1 ? 0 : 1 };
    };
    utilityProcess.fork = (...args) => {
      const child = fork(...args);
      const post = child.postMessage.bind(child);
      const url = "http://127.0.0.1:" + server.address().port + (paths.length ? "/full" : "/ok");
      child.postMessage = data => post({ ...data, url });
      return child;
    };
    begin();
    dialog.showMessageBoxSync = () => 0;
    assert.equal(confirmDownloads(win, downloads), false);
    assert.equal(confirmDownloads(win, downloads, true), false);
    await downloads.pending;
    if (mode === "full") {
      assert.ok(stalled);
      assert.equal(readFileSync(output, "utf8"), "export");
      release.resolve();
      await cleaned.promise;
      console.log("PASS nested retry published before late cleanup");
    }
    assert.deepEqual(errors, []);
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].includes(reason), mode + " " + prompts[0]);
    assert.equal(readFileSync(output, "utf8"), "export");
    console.log("PASS", mode, prompts[0], "retry saved 6 bytes, wait retained export");
  }
  reconnect.resolve();
  await settled.promise;
  await new Promise(resolve => setImmediate(resolve));
  fs.access = access;
  syncBuiltinESMExports();
  console.log("PASS Save As completed while both diagnostic slots were occupied");
  chmodSync(denied, 0o700);
  server.close();
  utilityProcess.fork = fork;
  const mount = join(root, "disconnected");
  const selected = process.argv.at(-1) === "selected";
  if (!selected) desktopOptions(root).save({ directory: mount });
  const stat = fs.lstat;
  let probes = 0;
  fs.lstat = (path, ...args) => {
    if (path !== mount) return stat(path, ...args);
    probes++;
    return new Promise(() => {});
  };
  syncBuiltinESMExports();
  const start = performance.now();
  const exit = app.exit.bind(app);
  const timer = setTimeout(() => exit(1), selected ? 6000 : 3000);
  const waited = Promise.withResolvers();
  let questions = 0;
  dialog.showMessageBoxSync = (_, options) => {
    if (options.buttons[1] === "Discard and leave") return 1;
    assert.match(options.message, /1 download/);
    assert.equal(options.defaultId, 0);
    if (!questions++) waited.resolve();
    return questions - 1;
  };
  dialog.showSaveDialog = selected ? async () => ({ canceled: false, filePath: mount }) : assert.fail;
  begin();
  if (!selected) assert.equal(probes, 1);
  win.close();
  await waited.promise;
  assert.equal(downloads.saveCount, 1);
  assert.equal(probes, 1);
  assert.equal(runtime.getState().quit.phase, "Idle");
  // A never-settling lstat after selection must hit the existing stop budget.
  if (selected) {
    app.exit = code => {
      assert.equal(questions, 2);
      assert.equal(code, 1);
      assert.equal(runtime.getState().quit.phase, "Terminated");
      clearTimeout(timer);
      console.log("PASS selected path stalled, confirmed quit reached stop deadline", Math.round(performance.now() - start), "ms");
      exit(0);
    };
    app.quit();
    return;
  }
  app.once("will-quit", () => {
    assert.equal(runtime.getState().quit.phase, "Terminated");
    assert.equal(questions, 2);
    clearTimeout(timer);
    writeSync(1, `PASS stalled mount, wait on close, cancel on quit ${Math.round(performance.now() - start)} ms\n`);
  });
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
