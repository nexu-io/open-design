// Delay a real clean reply or a replacement response and witness trusted input.
import { app, BrowserWindow, dialog } from "electron";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachQuit } from "../dist/quit.js";
import { navigateEditor } from "../dist/close.js";

const mode = process.argv.at(-1);
const root = process.env.OD_SMOKE_ROOT;
app.setPath("userData", root);
app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(root);
  const win = new BrowserWindow({ show: true });
  const view = win.webContents;
  attachQuit(win, runtime, { directCount: 0, children: new Set(), closing: false, disposeFeedback() {} });
  dialog.showMessageBoxSync = () => 0;
  const lost = () => app.exit(1);
  win.once("closed", lost);
  const held = Promise.withResolvers(), release = Promise.withResolvers();
  let loading = false;
  const server = createServer(async (req, res) => {
    if (loading && req.url === "/") { held.resolve(); await release.promise; }
    res.setHeader("Content-Type", "text/html");
    res.end(mode === "iframe" && req.url === "/" ? '<iframe src="/inner"></iframe>' :
      '<textarea autofocus oninput="if(event.isTrusted) top.document.title=this.value"></textarea>');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  await win.loadURL("http://127.0.0.1:" + server.address().port + "/");
  const field = (mode === "iframe" ? "frames[0]." : "") + "document.querySelector('textarea')";
  win.focus();
  view.focus();
  await view.executeJavaScript(field + ".focus()");
  const typed = Promise.withResolvers();
  view.on("page-title-updated", (_, title) => { if (title === "x") typed.resolve(); });
  async function type() {
    view.sendInputEvent({ type: "char", keyCode: "x" });
    await typed.promise;
    console.log("WITNESS trusted edit");
  }
  if (mode === "flush") {
    // A queued input can arrive even after the native window is locked.
    view.session.cookies.flushStore = async () => {
      view.sendInputEvent({ type: "char", keyCode: "x" });
      // Chromium can defer page-title-updated while the native window is disabled.
      while (await view.executeJavaScript("document.title") !== "x") await delay(10);
      console.log("WITNESS trusted edit");
      typed.resolve();
    };
    win.close();
    await typed.promise;
    while (runtime.getState().quit.phase !== "Idle") await delay(10);
    assert.ok(win.isEnabled());
  } else if (mode === "quit") {
    let reads = 0;
    const run = view.executeJavaScriptInIsolatedWorld.bind(view);
    view.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
      const result = await run(world, scripts);
      if (world === 999 && scripts[0].code.includes("hasUnsent") && ++reads === 2) await type();
      return result;
    };
    win.close();
    await typed.promise;
    while (runtime.getState().quit.phase !== "Idle") await delay(10);
    assert.ok(win.isEnabled());
  } else {
    loading = true;
    const pending = navigateEditor(win, () => true, () => view.reload());
    await held.promise;
    if (mode === "inpage") await view.mainFrame.executeJavaScript("history.replaceState({}, '', '?v=2')");
    await type();
    release.resolve();
    assert.equal(await pending, false);
  }
  assert.equal(await view.executeJavaScript(field + ".value"), "x");
  win.off("closed", lost);
  console.log("PASS", mode);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(2); });
