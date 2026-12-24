// Run with Electron and a fresh OD_SMOKE_ROOT. No native teardown may race the probe.
import { app, BrowserWindow, dialog } from "electron";
import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { bootstrapDesktopShell } from "../dist/main.js";
import { guardClose } from "../dist/close.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(process.env.OD_SMOKE_ROOT);
  const win = new BrowserWindow({ show: false });
  const view = win.webContents;
  let approvals = 0, prompts = 0;
  guardClose(win, runtime, () => { approvals++; win.destroy(); });
  dialog.showMessageBoxSync = (_, options) => { prompts++; return options.cancelId; };
  await view.loadURL("data:text/html,<textarea>edited</textarea>");
  await view.executeJavaScript(`window.onbeforeunload = () => {
    const until = performance.now() + 5300;
    while (performance.now() < until) {}
    return null;
  }; true`, true);
  win.close();
  app.quit();
  await delay(5500);
  assert.ok(!win.isDestroyed());
  assert.equal(runtime.getState().quit.phase, "Idle");
  assert.equal(approvals, 0);
  assert.equal(prompts, 1);
  assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "edited");
  console.log("PASS stale allow after timeout retains the editor");

  const execute = view.executeJavaScriptInIsolatedWorld;
  for (const probe of [async () => undefined, async () => { throw new Error("disconnected"); }]) {
    view.executeJavaScriptInIsolatedWorld = probe;
    win.close();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!win.isDestroyed());
    assert.equal(runtime.getState().quit.phase, "Idle");
    assert.equal(approvals, 0);
  }
  assert.equal(prompts, 3);
  view.executeJavaScriptInIsolatedWorld = execute;
  await view.executeJavaScript("window.onbeforeunload = null");
  const closed = once(win, "closed");
  win.close();
  await closed;
  assert.equal(prompts, 3);
  assert.equal(approvals, 1);
  console.log("PASS unknown and rejected probes retain the window until clean close");
  runtime.appScope.dispose();
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
