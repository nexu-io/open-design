// Run one mode per Electron process to keep app lifecycle listeners isolated.
import { app, powerMonitor, dialog, utilityProcess } from "electron";
import { fileURLToPath } from "node:url";
import { EventEmitter, once } from "node:events";
import assert from "node:assert/strict";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachQuit } from "../dist/quit.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.whenReady().then(async () => {
  const mode = process.argv.at(-1);
  const runtime = bootstrapDesktopShell(process.env.OD_SMOKE_ROOT);
  const budgets = [];
  const finishes = [];
  runtime.reports = {
    pause() {},
    async finish(clean) { finishes.push(clean); return true; },
  };
  runtime.shellStore.checkpointWal = budget => {
    budgets.push(budget);
    if (mode === "checkpoint-failure") throw new Error("checkpoint failed");
    return { busy: mode === "busy" ? 1 : 0 };
  };
  let disposals = 0;
  runtime.appScope.addCleanup(() => { disposals++; });
  const upgrading = mode.startsWith("upgrade");
  const hold = new Promise(() => {});
  const win = new EventEmitter();
  win.webContents = Object.assign(new EventEmitter(), {
    id: 10, isDestroyed: () => true, session: {
      flushStorageData() { if (mode === "throw") throw new Error("flush failed"); },
      cookies: { flushStore: () => mode === "stall" || mode === "upgrade-drain" ? hold : Promise.resolve() },
    },
  });
  let stopped = 0;
  const child = Object.assign(new EventEmitter(), {
    pid: 2147483647, kill() { stopped++; this.emit("exit"); },
  });
  const children = new Set([child]);
  let stubbornExited = false;
  if (mode === "upgrade-stop") {
    const stubborn = utilityProcess.fork(fileURLToPath(new URL("./ignore-term.mjs", import.meta.url)), [], { env: {} });
    await once(stubborn, "message");
    stubborn.once("exit", () => { stubbornExited = true; });
    children.add(stubborn);
  }
  const exit = app.exit.bind(app);
  const done = Promise.withResolvers();
  app.quit = () => done.resolve(0);
  app.exit = code => done.resolve(code);
  dialog.showErrorBox = () => {};
  const timer = setTimeout(() => done.reject(new Error("shutdown deadline exceeded")), 4500);
  try {
    let feedbackDisposals = 0;
    attachQuit(win, runtime, { children, closing: false, pending: upgrading ? hold : undefined, disposeFeedback() { feedbackDisposals++; } });
    const event = { preventDefault() {} };
    if (mode === "power") powerMonitor.emit("shutdown", event);
    else if (mode === "windows") {
      win.emit("query-session-end", event);
      win.emit("session-end", event);
    } else {
      app.emit("will-quit", event);
      app.emit("will-quit", event);
    }
    if (upgrading) {
      await new Promise(resolve => setTimeout(resolve, 125));
      assert.equal(runtime.getState().quit.phase, mode === "upgrade-drain" ? "DrainIo" : "StopProcesses");
      powerMonitor.emit("shutdown", event);
      powerMonitor.emit("shutdown", event);
    }
    if (mode === "power" || mode === "windows") assert.equal(runtime.getState().quit.reason, "os-session-end");
    if (upgrading) assert.ok(runtime.getState().quit.osDeadlineMs > 0);
    const code = await done.promise;
    assert.equal(budgets.length, 1);
    assert.ok(budgets[0] > 0 && budgets[0] <= (["power", "windows"].includes(mode) ? 1000 : 2000));
    assert.equal(stopped, 1);
    if (mode === "upgrade-stop") assert.equal(stubbornExited, true);
    assert.equal(disposals, 1);
    assert.equal(feedbackDisposals, 1);
    assert.equal(runtime.getState().quit.phase, "Terminated");
    assert.equal(code, upgrading || ["stall", "throw", "checkpoint-failure", "busy"].includes(mode) ? 1 : 0);
    assert.deepEqual(finishes, [code === 0]);
    console.log("PASS shutdown", mode);
    exit(0);
  } catch (error) {
    console.error(error);
    exit(1);
  } finally {
    clearTimeout(timer);
  }
});
