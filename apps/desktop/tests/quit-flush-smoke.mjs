import { app, BrowserWindow, dialog } from "electron";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachQuit } from "../dist/quit.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
const exit = app.exit.bind(app);
app.whenReady().then(async () => {
  const mode = process.argv.at(-1);
  const runtime = bootstrapDesktopShell(process.env.OD_SMOKE_ROOT);
  const win = new BrowserWindow({ show: false });
  const events = [], destroyed = [];
  const dispatch = runtime.dispatch;
  runtime.dispatch = input => { events.push(input.type); return dispatch(input); };
  runtime.shellStore.checkpointWal = () => {
    destroyed.push(win.isDestroyed());
    if (mode === "throw" && destroyed.length === 1) throw new Error("disk");
    return { busy: Number(destroyed.length === 1) };
  };
  const done = Promise.withResolvers();
  app.exit = code => done.resolve(code);
  app.quit = () => runtime.getState().quit.phase === "Terminated" ? done.resolve(0) : app.emit("will-quit", { preventDefault() {} });
  let choices = 0;
  dialog.showMessageBoxSync = (_, options) => {
    choices++;
    assert.equal(options.defaultId, 0);
    assert.equal(runtime.getState().quit.phase, "Idle");
    return mode === "retry" ? 1 : mode === "discard" ? 2 : 0;
  };
  let disposed = 0;
  const downloads = { directCount: 0, children: new Set(), closing: false, disposeFeedback() { disposed++; } };
  const quit = attachQuit(win, runtime, downloads);
  await win.loadURL("data:text/html,<textarea>draft</textarea>");
  await delay(50);
  let installed = false;
  assert.equal(await quit(async () => { installed = true; }, assert.fail), false);
  assert.equal(choices, 0, "updates never offer to discard unsaved data");
  assert.ok(win.isEnabled() && !win.isDestroyed());
  assert.equal(runtime.getState().quit.phase, "Idle");
  assert.deepEqual(destroyed.splice(0), [false]);
  win.close();
  await delay(350);
  assert.equal(destroyed[0], false, "WAL must run before window destruction");
  assert.equal(events.filter(e => e === "QUIT_FLUSH_FAILED").length, 1);
  assert.equal(choices, 1);
  if (mode !== "retry" && mode !== "discard") {
    assert.equal(runtime.getState().quit.phase, "Idle");
    assert.equal(downloads.closing, false);
    assert.equal(disposed, 0);
    assert.equal(win.isEnabled(), true);
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('textarea').value"), "draft");
    await delay(50);
    win.close();
  }
  assert.equal(await done.promise, 0);
  assert.equal(installed, false);
  assert.ok(win.isDestroyed());
  assert.equal(disposed, 1);
  assert.equal(runtime.getState().quit.phase, "Terminated");
  assert.deepEqual(destroyed, mode === "discard" ? [false] : [false, false]);
  console.log("PASS flush before destroy", mode);
  exit(0);
}).catch(error => { console.error(error); exit(1); });
