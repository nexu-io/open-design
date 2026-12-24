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
    approvals++;
  });
  await view.loadURL("data:text/html,<textarea>edited</textarea>");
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
  } else if (mode === "trusted") {
    await view.executeJavaScript(`window.addEventListener("beforeunload", e => {
      if (e.isTrusted) { e.preventDefault(); e.returnValue = "unsaved"; }
    }); true`, true);
  } else {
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
  win.close();
  await delay(150);
  assert.equal(prompts, 1, mode + " must offer cancellation");
  assert.equal(win.isDestroyed(), false);
  assert.equal(runtime.getState().quit.phase, "Idle");
  assert.equal(approvals, 0);
  if (mode === "trusted") assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "edited");
  app.quit();
  await delay(200);
  assert.equal(prompts, 2);
  assert.equal(approvals, 1, mode + " must honor discard");
  assert.ok(win.isDestroyed());
  assert.equal(runtime.getState().quit.phase, "FlushDrafts");
  runtime.appScope.dispose();
  console.log("PASS close consent", mode);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
