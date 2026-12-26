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
assert.ok(app.commandLine.hasSwitch("user-data-dir"), "Use an isolated --user-data-dir");
const root = app.getPath("userData");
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
  if (view.isLoadingMainFrame()) await once(view, "did-stop-loading");
  win.focus();
  if (!win.isFocused()) await once(win, "focus");
  view.focus();
  await view.executeJavaScript(field + ".focus()");
  assert.equal(await view.executeJavaScript(field + ".ownerDocument.activeElement === " + field), true);
  await view.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
  if (mode === "unresponsive") {
    let prompts = 0;
    win.off("closed", lost);
    dialog.showMessageBoxSync = (_, options) => {
      assert.match(options.message, /not responding.*unsent text|窗口没有响应.*未发送内容/);
      assert.equal(options.cancelId, 0);
      prompts++;
      return 1;
    };
    app.once("quit", () => {
      assert.equal(prompts, 1);
      assert.equal(runtime.getState().quit.phase, "Terminated");
      console.log("PASS unresponsive");
    });
    void view.executeJavaScript("const end = performance.now() + 15000; while (performance.now() < end) {}").catch(error => { if (!win.isDestroyed()) console.error(error); });
    return win.close();
  }
  const typed = Promise.withResolvers();

  async function type() {
    view.sendInputEvent({ type: "char", keyCode: "x" });
    // Chromium can defer page-title-updated during navigation or while disabled.
    for (let i = 0; i < 100 && await view.mainFrame.executeJavaScript("document.title") !== "x"; i++) await delay(10);
    assert.equal(await view.mainFrame.executeJavaScript("document.title"), "x");
    typed.resolve();
    console.log("WITNESS trusted edit");
  }
  if (mode === "flush") {
    // A queued input can arrive even after the native window is locked.
    view.session.cookies.flushStore = type;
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
