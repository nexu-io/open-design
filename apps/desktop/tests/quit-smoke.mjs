// Run one mode per Electron process to keep app lifecycle listeners isolated.
import { app, powerMonitor, dialog } from "electron";
import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachQuit } from "../dist/quit.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.whenReady().then(async () => {
  const mode = process.argv.at(-1);
  const runtime = bootstrapDesktopShell(process.env.OD_SMOKE_ROOT);
  const win = new EventEmitter();
  win.webContents = Object.assign(new EventEmitter(), {
    id: 10, session: {
      flushStorageData() { if (mode === "throw") throw new Error("flush failed"); },
      cookies: { flushStore: () => mode === "stall" ? new Promise(() => {}) : Promise.resolve() },
    },
  });
  let stopped = 0;
  const child = Object.assign(new EventEmitter(), {
    pid: 2147483647, kill() { stopped++; this.emit("exit"); },
  });
  const children = new Set([child]);
  const exit = app.exit.bind(app);
  const done = Promise.withResolvers();
  app.quit = () => done.resolve(0);
  app.exit = code => done.resolve(code);
  dialog.showErrorBox = () => {};
  const timer = setTimeout(() => done.reject(new Error("shutdown deadline exceeded")), 4500);
  try {
    attachQuit(win, runtime, { children, closing: false });
    const event = { preventDefault() {} };
    if (mode === "power") powerMonitor.emit("shutdown", event);
    else if (mode === "windows") {
      win.emit("query-session-end", event);
      win.emit("session-end", event);
    } else {
      app.emit("will-quit", event);
      app.emit("will-quit", event);
    }
    if (mode === "power" || mode === "windows") assert.equal(runtime.getState().quit.reason, "os-session-end");
    const code = await done.promise;
    assert.equal(stopped, 1);
    assert.equal(runtime.getState().quit.phase, "Terminated");
    assert.equal(code, ["stall", "throw"].includes(mode) ? 1 : 0);
    console.log("PASS shutdown", mode);
    exit(0);
  } catch (error) {
    console.error(error);
    exit(1);
  } finally {
    clearTimeout(timer);
  }
});
