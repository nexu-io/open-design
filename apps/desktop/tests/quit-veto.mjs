import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow } from "electron";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachQuit } from "../dist/quit.js";
import { observeDialogs } from "./quit-dialog.mjs";

const mode = process.argv.at(-1);
assert.ok(["force", "force-edit", "discard-edit", "ordinary"].includes(mode));
const force = mode.startsWith("force");
app.commandLine.appendSwitch("lang", "en-US");
setTimeout(() => { console.error("quit deadline", mode); app.exit(2); }, 15000).unref();
app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(app.getPath("userData"));
  const win = new BrowserWindow({ show: true });
  const view = win.webContents;
  attachQuit(win, runtime, { directCount: 0, children: new Set(), closing: false, disposeFeedback() {} });
  const { prompts, notices, cancelled } = observeDialogs(force ? "force" : "leave");
  await win.loadURL('data:text/html,<textarea autofocus oninput="if(event.isTrusted)document.title=this.value"></textarea>');
  if (view.isLoadingMainFrame()) await once(view, "did-stop-loading");
  const read = () => view.executeJavaScript("document.querySelector('textarea').value");
  async function type(value) {
    await view.insertText(value);
    assert.equal(await view.executeJavaScript("document.title"), await read());
    assert.ok((await read()).endsWith(value));
  }
  assert.ok(await view.executeJavaScript("document.activeElement === document.querySelector('textarea')"));
  let witnessed = false, hung = false, writes = 0;
  if (!force) await type("draft");
  const run = view.executeJavaScriptInIsolatedWorld.bind(view);
  view.executeJavaScriptInIsolatedWorld = async (world, scripts, ...args) => {
    const code = scripts[0].code;
    if (force && code.startsWith("window.editRevision") && watching && !hung) {
      // The clean probe has subscribed to edits. Stall the actual renderer
      // before its final revision reply, after the queued keystroke arrives.
      if (mode === "force-edit") await type("late");
      hung = true;
      await view.executeJavaScript("const deadline = performance.now()+6500; while(performance.now()<deadline) {}");
    }
    if (code.startsWith("window.watchLeave")) watching = true;
    const result = await run(world, scripts, ...args);
    if (code.startsWith("window.watchLeave") && result === true) witnessed = true;
    return result;
  };
  let watching = false;
  const flush = view.session.cookies.flushStore.bind(view.session.cookies);
  view.session.cookies.flushStore = async () => {
    writes++;
    if (mode === "discard-edit") await type("-late");
    if (mode === "ordinary") await win.loadURL("data:text/html,<p>replacement</p>");
    await flush();
  };
  app.once("quit", (_, code) => {
    if (force && hung && (mode === "force" || witnessed) && code === 0 && win.isDestroyed()
      && runtime.getState().quit.phase === "Terminated" && writes === 1 && prompts.length === 1 && !notices.length)
      console.log("PASS", mode);
  });
  app.quit();
  if (force) return;
  while (!notices.length) await delay(10);
  await delay(100);
  assert.equal(prompts.length, 1);
  assert.deepEqual(notices, [cancelled]);
  assert.equal(writes, 1);
  assert.ok(!win.isDestroyed() && win.isEnabled());
  assert.equal(runtime.getState().quit.phase, "Idle");
  if (mode === "discard-edit") {
    assert.ok(witnessed);
    assert.equal(await read(), "draft-late");
  } else assert.equal(await view.executeJavaScript("document.body.innerText"), "replacement");
  console.log("PASS", mode);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(2); });
