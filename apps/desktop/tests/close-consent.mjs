// One isolated Electron process per mode. Dialog choices are the only native UI substitution.
import { app, BrowserWindow, dialog } from "electron";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { bootstrapDesktopShell } from "../dist/main.js";
import { guardClose } from "../dist/close.js";

const mode = process.argv.at(-1);
app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(process.env.OD_SMOKE_ROOT);
  const win = new BrowserWindow({ show: false });
  const view = win.webContents;
  let approvals = 0, prompts = 0;
  guardClose(win, runtime, until => {
    assert.ok(until > performance.now());
    approvals++; win.destroy();
  });
  await view.loadURL("data:text/html,<textarea>edited</textarea>");
  const originalUrl = view.getURL();
  if (mode === "loading") {
    const server = createServer((_, response) => {
      response.writeHead(200, { "Content-Type": "text/html" });
      response.write("<textarea>edited</textarea>");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const committed = once(view, "did-navigate");
    void view.loadURL("http://127.0.0.1:" + server.address().port).catch(() => {});
    await committed;
    assert.ok(view.isLoadingMainFrame());
  } else if (mode === "crashed") {
    const gone = once(view, "render-process-gone");
    view.forcefullyCrashRenderer();
    await gone;
    assert.ok(view.isCrashed());
  } else if (mode === "frame" || mode === "dirty-frame") {
    await view.loadURL("data:text/html,<iframe></iframe>");
    assert.equal(view.mainFrame.frames.length, 1);
    if (mode === "dirty-frame") await view.mainFrame.frames[0].executeJavaScript("window.onbeforeunload = () => false; true", true);
  } else if (mode === "empty") {
    await view.executeJavaScript("window.onbeforeunload = () => ''; true", true);
  } else if (mode === "prevent") {
    await view.executeJavaScript("window.addEventListener('beforeunload', e => e.preventDefault()); true", true);
  } else if (mode === "trusted" || mode === "slow600" || mode === "slow1400") {
    const ms = mode === "trusted" ? 0 : Number(mode.slice(4));
    await view.executeJavaScript(`window.addEventListener("beforeunload", e => {
      if (!e.isTrusted) return;
      const end = performance.now() + ${ms};
      while (performance.now() < end) {}
      document.title = "trusted";
      e.preventDefault();
      e.returnValue = "unsaved";
    }); true`, true);
  } else if (mode !== "clean") {
    await view.executeJavaScript("window.onbeforeunload = () => false; true", true);
  }
  dialog.showMessageBoxSync = (_, options) => {
    assert.equal(options.defaultId, 0);
    assert.equal(options.cancelId, 0);
    prompts++;
    if (prompts === 1) return options.cancelId;
    if (mode === "human") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5100);
    return 1;
  };
  if (["clean", "frame", "dirty-frame"].includes(mode) && view.isLoadingMainFrame()) await once(view, "did-stop-loading");
  if (mode === "clean") assert.equal(view.isLoadingMainFrame(), false);
  win.close();
  const wait = mode.startsWith("slow") ? Number(mode.slice(4)) + 250 : 250;
  await delay(wait);
  if (mode === "clean" || mode === "frame") {
    assert.equal(prompts, 0, "clean page must close without prompting");
    assert.equal(approvals, 1);
    assert.ok(win.isDestroyed());
    assert.equal(runtime.getState().quit.phase, "FlushDrafts");
    runtime.appScope.dispose();
    console.log("PASS close consent", mode, prompts);
    return app.exit(0);
  }
  assert.equal(prompts, 1, mode + " must offer cancellation");
  assert.equal(win.isDestroyed(), false);
  assert.equal(runtime.getState().quit.phase, "Idle");
  assert.equal(approvals, 0);
  if (mode === "trusted" || mode.startsWith("slow")) {
    assert.equal(view.getURL(), originalUrl);
    assert.equal(view.navigationHistory.length(), 1);
    assert.equal(await view.executeJavaScript("document.title"), "trusted");
    assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "edited");
  }
  const closed = once(win, "closed");
  app.quit();
  assert.equal(prompts, 1, "before-quit must return before opening a dialog");
  assert.ok(!win.isDestroyed());
  // The blocking human prompt can outlast an already scheduled timer.
  // Give the post-dialog renderer revision check one turn to complete.
  await Promise.race([closed, delay(mode === "human" ? 5100 + 2000 : wait)]);
  assert.equal(prompts, 2);
  assert.equal(approvals, 1, mode + " must honor discard");
  assert.ok(win.isDestroyed());
  assert.equal(runtime.getState().quit.phase, "FlushDrafts");
  runtime.appScope.dispose();
  console.log("PASS close consent", mode, "one prompt per attempt");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
