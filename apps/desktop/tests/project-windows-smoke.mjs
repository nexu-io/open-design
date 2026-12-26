// Run with Electron and a fresh --user-data-dir. Only the loopback Studio fixture is reachable.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import { app, BrowserWindow, dialog, Menu, shell } from "electron";
import { deriveAccountKey } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../dist/main.js";
import { openAccountWindows } from "../dist/account-windows.js";
import { installMenu } from "../dist/menu.js";
import { attachStudio, installStudioPermissions, studio } from "../dist/studio.js";
import { attachQuit } from "../dist/quit.js";
import { allDownloads } from "../dist/window-downloads.js";

const exit = app.exit.bind(app);
dialog.showErrorBox = (_, message) => { console.error(message); exit(1); };
let phase = "startup";
setTimeout(() => { console.error("Project windows timed out", phase); exit(1); }, process.argv.includes("mac-editor") ? 65000 : 20000).unref();

app.whenReady().then(async () => {
  const root = app.getPath("userData");
  const mode = process.argv.at(-1);
  assert.ok(app.commandLine.hasSwitch("user-data-dir"), "Use an isolated --user-data-dir");
  const profiles = join(root, "studio-profiles.json");
  assert.equal(existsSync(profiles), mode === "reopen");
  const runtime = bootstrapDesktopShell(root);
  const windows = [];
  const reads = [];
  const prompts = [];
  let choice = 0;
  dialog.showMessageBoxSync = win => { prompts.push(win.id); return choice; };
  if (mode !== "mac-editor") dialog.showMessageBox = async () => { console.error("Unexpected notice"); exit(1); };
  const destination = studio + "editor/two?temporary=1#selection";
  let popupSeen;
  const server = createServer((req, res) => {
    if (req.url.endsWith("auth/me") || req.url.endsWith("api/projects")) {
      reads.push(req.url);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(req.url.endsWith("auth/me") ? { authenticated: true, user: { id: "fixture" } }
        : { projects: [{ id: "two" }] }));
    } else if (req.url === "/studio/editor/one") {
      res.setHeader("Content-Type", "text/html").end(`
        <style>body{margin:0}a,button{display:block;width:140px;height:50px}</style>
        <a href="${destination}" target="_blank" rel="noreferrer">Open</a>
        <button onclick="window.open('${destination}')">Open again</button>
        <iframe srcdoc="<p>Preview</p>"></iframe>`);
    } else res.setHeader("Content-Type", "text/html").end("<textarea autofocus></textarea>");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = "http://127.0.0.1:" + server.address().port + "/studio/";
  let signIn;
  const create = (profile, login, ready) => {
    signIn = login;
    if (!windows.length) {
      profile.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] },
        ({ url }, done) => done({ cancel: !url.startsWith(local) }));
      const register = profile.registerPreloadScript.bind(profile);
      const loopback = patterns => patterns?.map(pattern => pattern.replace(studio, "http://127.0.0.1/studio/"));
      profile.registerPreloadScript = options => register({
        ...options, matches: loopback(options.matches), excludeMatches: loopback(options.excludeMatches),
      });
      const fetch = profile.fetch.bind(profile);
      profile.fetch = (url, options) => fetch(url.replace(studio, local), options);
    }
    const win = new BrowserWindow({ show: false, webPreferences: { session: profile } });
    const view = win.webContents;
    const handle = view.setWindowOpenHandler.bind(view);
    view.setWindowOpenHandler = handler => handle(details => {
      const url = details.referrer.url.replace(new URL(local).origin, new URL(studio).origin);
      const decision = handler({ ...details, referrer: { ...details.referrer, url } });
      popupSeen?.resolve();
      return decision;
    });
    const load = view.loadURL.bind(view);
    const current = view.getURL.bind(view);
    const on = view.on.bind(view);
    view.loadURL = url => load(url.replace(studio, local));
    view.getURL = () => current().replace(local, studio);
    view.on = (name, handler) => name === "did-navigate" || name === "did-navigate-in-page"
      ? on(name, (event, url, ...args) => handler(event, url.replace(local, studio), ...args))
      : on(name, handler);
    if (mode === "mac-editor") {
      bind(runtime, win, ready);
      state(win);
    }
    installStudioPermissions(view);
    windows.push(win);
    installMenu(win, login, false, [], ready, [], runtime);
    return { win, open: attachStudio(win, false, login) };
  };
  const finished = Promise.withResolvers();
  app.quit = () => finished.resolve();
  const quit = () => app.emit("before-quit", { preventDefault() {} });
  const edit = async win => {
    await win.webContents.executeJavaScript("document.querySelector('textarea').focus()");
    await win.webContents.insertText("draft");
  };
  if (mode === "update") {
    const group = { editors: new Map(), switching: false, closingOne: false };
    const totals = allDownloads(group.editors, runtime);
    let upgrade;
    for (let i = 0; i < 2; ++i) {
      const win = new BrowserWindow({ show: false });
      windows.push(win);
      group.editors.set(win, { directCount: 0, saveCount: 0, children: new Set(), disposeFeedback() {} });
      win.once("closed", () => group.editors.delete(win));
      upgrade = attachQuit(win, runtime, totals, undefined, group);
      await win.loadURL("data:text/html,<textarea></textarea>");
      await edit(win);
    }
    const fresh = async () => () => {};
    const checkpoint = runtime.shellStore.checkpointWal.bind(runtime.shellStore);
    let flushed = false;
    runtime.shellStore.checkpointWal = budget => {
      assert.ok(windows.every(win => !win.isDestroyed()));
      flushed = true;
      return checkpoint(budget);
    };
    let blocked = 0;
    dialog.showMessageBox = async () => { blocked++; };
    group.editors.get(windows[0]).directCount = 1;
    assert.equal(await upgrade(assert.fail, fresh, false), false);
    assert.equal(blocked, 1);
    assert.deepEqual(prompts, []);
    group.editors.get(windows[0]).directCount = 0;
    assert.equal(await upgrade(assert.fail, fresh, false), false);
    for (const win of windows) {
      assert.ok(windows.every(editor => editor.isEnabled() && !editor.isDestroyed()));
      assert.deepEqual(prompts, [], "updates never offer to discard drafts");
      assert.equal(await upgrade(assert.fail, fresh, false), false);
      assert.equal(await win.webContents.executeJavaScript("document.querySelector('textarea').value"), "draft");
      await win.webContents.executeJavaScript("document.querySelector('textarea').value = ''");
    }
    let installed = false;
    assert.equal(await upgrade(async () => {
      assert.ok(flushed && windows.every(win => win.isDestroyed()));
      installed = true;
    }, fresh, false), true);
    await finished.promise;
    assert.ok(installed);
    assert.deepEqual(prompts, []);
    console.log("PASS either project draft vetoed update, both clean and WAL flushed before install");
    return exit(0);
  }

  const { attachLinks } = await import("../dist/deep-links.js");
  const { createWindowState } = await import("../dist/window-state.js");
  const hidden = mode === "hidden-editor";
  const bind = mode === "mac-editor" && attachLinks(false, "opendesign-next");
  const state = mode === "mac-editor" && createWindowState(root);
  if (!hidden && mode !== "reopen" && mode !== "mac-editor") writeFileSync(profiles, JSON.stringify({
    writerVersion: 1, minReaderVersion: 1, data: {
      guest: crypto.randomUUID(), owner: deriveAccountKey("fixture"), active: "fixture",
    },
  }));
  await openAccountWindows(root, runtime, create);
  const [first] = windows;
  phase = "home load";
  await once(first.webContents, "did-finish-load");
  const click = id => Menu.getApplicationMenu().getMenuItemById(id).click();
  if (hidden || mode === "mac-editor") {
    choice = 1;
    await verifyMacEditor(first, click, signIn, runtime, hidden);
    assert.deepEqual(windows, [first]);
    return exit(0);
  }
  if (mode === "reopen") {
    assert.equal(first.webContents.getURL(), studio);
    assert.deepEqual(reads, []);
    const resumed = once(first.webContents, "did-finish-load");
    click("continue-project");
    await resumed;
    assert.deepEqual(reads, ["/studio/auth/me", "/studio/api/projects"]);
    assert.equal(first.webContents.getURL(), studio + "editor/two");
    console.log("PASS fresh process started at home and revalidated the previous project on demand");
    quit();
    await finished.promise;
    return exit(0);
  }
  phase = "first editor load";
  await first.loadURL(studio + "editor/one");
  const source = first.webContents;
  const popup = async y => {
    phase = "activate source " + (y ?? "preview");
    await focus(first);
    await source.executeJavaScript("new Promise(resolve => requestAnimationFrame(resolve))");
    phase = "popup " + (y ?? "preview");
    popupSeen = Promise.withResolvers();
    if (y) {
      for (const type of ["mouseDown", "mouseUp"]) source.sendInputEvent({ type, x: 20, y, button: "left", clickCount: 1 });
    } else {
      await source.mainFrame.frames[0].executeJavaScript(`window.open('${destination}'); true`, true);
    }
    await popupSeen.promise;
    // Drain the isolated click check scheduled by the popup handler.
    await source.executeJavaScriptInIsolatedWorld(999, [{ code: "true" }]);
  };
  phase = "capture first editor";
  await source.capturePage();
  if (mode === "preview") {
    const root = studio + "api/projects/one/";
    const opened = [];
    shell.openExternal = async url => { opened.push(url); };
    await source.executeJavaScript(`
      document.body.insertAdjacentHTML("beforeend","<textarea></textarea>");
      window.addEventListener("beforeunload", () => { window.unloading = true; });
      true`);
    await edit(first);
    for (const [file, target] of [["raw/preview.html", "_self"], ["powered/index.html", "_blank"],
      ["raw?path=notes.html", "_blank"], ["powered/slides.html", "_self"]]) {
      await source.executeJavaScript(`Object.assign(document.querySelector("a"),
        { href: "${root + file}#discard", target: "${target}" }); true`);
      await popup(20);
      assert.equal(opened.at(-1), root + file);
    }
    for (const [file, action] of [["raw/demo.html", "window.open"], ["powered/demo.html", "location.assign"]]) {
      await source.executeJavaScript(`document.querySelector("button").onclick = () => ${action}("${root + file}"); true`);
      await popup(70);
      assert.equal(opened.at(-1), root + file);
    }
    assert.equal(opened.length, 6);
    assert.equal(await source.executeJavaScript("!!window.unloading"), false);
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    assert.equal(source.getURL(), studio + "editor/one");
    assert.equal(await source.executeJavaScript("document.querySelector('textarea').value"), "draft");
    console.log("PASS raw and powered same-tab links, new tabs and button used browser and retained editor draft");
    return exit(0);
  }
  await popup();
  assert.equal(windows.length, 1, "a preview cannot spawn a project editor");
  await popup(20);
  const second = windows[1];
  assert.ok(second && first !== second);
  if (second.webContents.isLoading()) await once(second.webContents, "did-stop-loading");
  assert.equal(second.webContents.getURL(), studio + "editor/two");
  await popup();
  assert.ok(first.isFocused(), "a preview cannot focus an existing project editor");
  const reused = once(second, "focus");
  await popup(70);
  phase = "existing editor focus";
  await reused;
  assert.equal(windows.length, 2);
  assert.ok(second.isFocused());
  console.log("PASS main-frame clicks opened and focused a clean project URL, preview popups ignored");
  assert.equal(first.webContents.getURL(), studio + "editor/one");
  await edit(second);
  const draft = () => second.webContents.executeJavaScript("document.querySelector('textarea').value");
  for (const method of ["pushState", "replaceState"]) {
    await focus(second);
    // Let Chromium finish activating the source before driving the next SPA navigation.
    await second.webContents.executeJavaScript("new Promise(resolve => requestAnimationFrame(resolve))");
    const focused = once(first, "focus");
    const restored = Promise.withResolvers();
    second.webContents.on("did-navigate-in-page", (_, url) => {
      if (url.endsWith("/two")) restored.resolve();
    });
    second.webContents.once("did-finish-load", restored.resolve);
    await second.webContents.executeJavaScript(`history.${method}({}, '', '/studio/editor/one')`);
    phase = "duplicate " + method;
    await Promise.all([focused, restored.promise]);
    assert.deepEqual([await draft(), second.webContents.getURL(), prompts], ["draft", studio + "editor/two", []]);
    assert.ok(first.isFocused());
    console.log("PASS duplicate", method, "focused owner and retained the live draft");
  }
  await focus(second);
  const cancelled = Promise.withResolvers();
  const respond = dialog.showMessageBoxSync;
  dialog.showMessageBoxSync = win => { cancelled.resolve(); return respond(win); };
  const pauses = [];
  runtime.reports = { pause: state => pauses.push(state) };
  second.close();
  quit();
  phase = "local cancellation";
  await cancelled.promise;
  await tick();
  runtime.reports = undefined;
  assert.deepEqual(pauses, []);
  assert.equal(runtime.getState().quit.phase, "Idle");
  dialog.showMessageBoxSync = respond;
  assert.deepEqual(prompts.splice(0), [second.id]);
  assert.equal(await draft(), "draft");
  console.log("PASS quit during local cancellation kept the draft and left reporting active");
  const mac = process.platform === "darwin";
  const closingId = first.id;
  if (mac) {
    phase = "prepare two distinct drafts";
    await focus(first);
    await source.executeJavaScript('document.body.insertAdjacentHTML("beforeend", "<textarea></textarea>")');
    await edit(first);
    await source.insertText("-discard");
    assert.equal(await source.executeJavaScript("document.querySelector('textarea').value"), "draft-discard");
    assert.equal(await draft(), "draft");
    choice = 1;
  }
  first.close();
  await once(first, "closed");
  if (mac) assert.deepEqual(prompts.splice(0), [closingId]);
  assert.equal(await second.webContents.executeJavaScript("document.querySelector('textarea').value"), "draft");
  console.log("PASS popup created two editors, duplicate reused its owner, first close retained sibling draft");
  async function focus(win) {
    phase = "activate editor " + windows.indexOf(win);
    if (process.platform === "darwin") app.focus({ steal: true });
    if (win.isFocused()) return;
    if (process.platform === "darwin") {
      // AppKit may still be dismissing the close sheet. Verify the actual key
      // window after the sheet drains, even if focus changed between events.
      const { setTimeout: delay } = await import("node:timers/promises");
      for (let i = 0; i < 40 && !win.isEnabled(); i++) await delay(50);
      assert.ok(win.isEnabled(), "editor stayed disabled after cancellation");
      win.show();
      win.focus();
      for (let i = 0; i < 40 && !win.isFocused(); i++) await delay(50);
      assert.ok(win.isFocused(), "editor did not regain keyboard focus");
    } else {
      const focused = once(win, "focus");
      if (win.isVisible()) win.focus();
      else win.show();
      await focused;
    }
  }
  async function afterClose(win, expected) {
    if (!mac) return focus(win);
    // Never bring the survivor forward here. A key window can still have
    // an unfocused renderer, and targeted input alone can hide that defect.
    phase = "natural keyboard focus after discard";
    const { setTimeout: delay } = await import("node:timers/promises");
    const view = win.webContents;
    const ready = async () => win.isEnabled() && win.isFocused() && view.isFocused()
      && await view.executeJavaScript("document.hasFocus() && document.activeElement === document.querySelector('textarea')", false);
    for (let n = 0; n < 40 && !await ready(); n++) await delay(50);
    assert.ok(await ready(), "surviving editor did not regain text input after discard");
    if (expected === undefined) return;
    const read = () => view.executeJavaScript("document.querySelector('textarea').value", false);
    assert.equal(await read(), expected);
    view.sendInputEvent({ type: "char", keyCode: "x" });
    for (let n = 0; n < 20 && await read() === expected; n++) await delay(25);
    assert.equal(await read(), expected + "x", "first character lost after discard");
  }
  await afterClose(second, "draft");
  click("new-window");
  phase = "load third window";
  const third = windows[2];
  await once(third.webContents, "did-finish-load");
  assert.equal(third.webContents.getURL(), studio);
  choice = 1;
  phase = "close second window";
  second.close();
  await once(second, "closed");
  await tick();
  await afterClose(third);
  if (mode === "continue") {
    const resumed = once(third.webContents, "did-finish-load");
    click("continue-project");
    await resumed;
    assert.deepEqual(reads, ["/studio/auth/me", "/studio/api/projects"]);
    assert.equal(third.webContents.getURL(), studio + "editor/two");
    console.log("PASS File > New Window and Continue Last Project with identity and catalog checks");
  }
  await tick();
  click("new-window");
  phase = "load fourth window";
  const fourth = windows[3];
  await once(fourth.webContents, "did-finish-load");
  if (mode === "slow-clean") {
    for (const editor of [third, fourth]) {
      const view = editor.webContents;
      const execute = view.executeJavaScriptInIsolatedWorld.bind(view);
      view.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
        if (scripts[0].code === "window.closeDecision") await new Promise(resolve => setTimeout(resolve, 2700));
        return execute(world, scripts);
      };
    }
    prompts.length = 0;
    quit();
    await finished.promise;
    assert.equal(prompts.length, 0);
    assert.ok(third.isDestroyed() && fourth.isDestroyed());
    return exit(0);
  }
  await edit(third);
  const ids = [third.id];
  if (mode === "slow") {
    dialog.showMessageBoxSync = win => {
      if (win === third) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5100);
      return respond(win);
    };
  } else {
    await edit(fourth);
    ids.push(fourth.id);
  }
  phase = "final quit";
  prompts.length = 0;
  quit();
  await finished.promise;
  await tick();
  assert.deepEqual(prompts, ids);
  assert.ok(windows.every(win => win.isDestroyed()));
  console.log(mode === "slow" ? "PASS slow discard in first editor did not prompt the clean sibling"
    : "PASS quit checked both drafts and retired both windows");
  exit(0);
}).catch(error => { console.error(error); exit(1); });

async function verifyMacEditor(win, click, signIn, runtime, portable) {
  // Exercise only the Mac close/menu policy on Linux. AppKit sheets and
  // Space transitions stay in the native mac-editor run.
  function macAction(run) {
    if (!portable) return run();
    const original = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { ...original, value: "darwin" });
    try { return run(); }
    finally { Object.defineProperty(process, "platform", original); }
  }
  const { setEditorFullScreen } = await import("../dist/editor-visibility.js");
  const { confirmRevealBackup } = await import("../dist/updater.js");
  const { setTimeout: delay } = await import("node:timers/promises");
  const view = win.webContents;
  async function hide() {
    // AppKit emits hide while entering and leaving a Space, even when
    // isVisible() stays true. Observe the application ordering the window out.
    const hidden = Promise.withResolvers();
    const original = win.hide;
    win.hide = () => {
      original.call(win);
      hidden.resolve();
    };
    try {
      macAction(() => win.close());
      await hidden.promise;
      assert.ok(!win.isDestroyed() && !win.isVisible());
    } finally { win.hide = original; }
  }
  for (const [id, path] of [["new", "explore"], ["settings", "settings/general"], ["help", "settings/help"]]) {
    await hide();
    const loaded = once(view, "did-finish-load");
    macAction(() => click(id));
    await loaded;
    assert.equal(view.getURL(), studio + path);
    assert.ok(win.isVisible());
    console.log("PASS hidden menu", id);
  }
  if (!portable) {
    const stop = new AbortController();
    await hide();
    const began = once(win, "sheet-begin"), ended = once(win, "sheet-end");
    const prompt = confirmRevealBackup(win, "fixture", false, stop.signal);
    await began;
    assert.ok(win.isVisible());
    stop.abort();
    await ended;
    assert.equal(await prompt, false);
    console.log("PASS visible update recovery sheet and cancellation");
  }

  // The verified response is local. The browser uses a real loopback callback.
  app.on("session-created", profile => {
    profile.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !url.startsWith("http://127.0.0.1:") }));
    profile.fetch = async url => {
      if (url.endsWith("/exchange")) {
        await profile.cookies.set({ url: studio, name: "om_session", value: "fixture", httpOnly: true, secure: true, path: "/studio" });
        return Response.json({ ok: true, user: { id: "A" }, workspaceId: "W" });
      }
      return Response.json({ authenticated: true, user: { id: "A" }, activeWorkspaceId: "W" });
    };
  });
  const tab = new BrowserWindow({ show: false, webPreferences: { partition: "browser-fixture" } });
  for (const slow of portable ? [false] : [false, true]) {
    const launched = Promise.withResolvers();
    shell.openExternal = async raw => launched.resolve(new URL(raw));
    signIn();
    const start = await launched.promise;
    await hide();
    if (slow) {
      await once(win, "sheet-begin");
      assert.ok(win.isVisible());
    }
    const target = new URL(start.searchParams.get("redirect_uri"));
    target.searchParams.set("code", "fixture");
    target.searchParams.set("state", start.searchParams.get("state"));
    const dismissed = slow && once(win, "sheet-end");
    const shown = !slow && once(win, "show");
    await tab.loadURL(target.href);
    await Promise.all([dismissed, shown]);
    for (let i = 0; i < 100 && (view.getURL() !== studio || view.isLoading()); i++) await delay(50);
    assert.ok(win.isVisible());
    assert.equal(view.getURL(), studio);
    assert.equal(runtime.getState().session.activeAccountId, "A");
    console.log("PASS hidden login callback, native waiting sheet", slow);
  }
  tab.destroy();
  if (portable) return;
  for (const mode of ["normal", "entering", "zoomed"]) {
    win.setBounds({ x: 80, y: 70, width: 800, height: 530 });
    if (mode === "zoomed") win.maximize();
    await delay(400);
    const events = [];
    for (const event of ["enter-full-screen", "leave-full-screen"]) win.once(event, () => events.push(event));
    const entered = once(win, "enter-full-screen");
    setEditorFullScreen(win, true);
    if (mode !== "entering") await entered;
    await hide();
    assert.deepEqual(events, ["enter-full-screen", "leave-full-screen"]);
    if (mode === "zoomed") assert.ok(win.isMaximized());
    app.emit("activate");
    await delay(700);
    assert.ok(win.isVisible() && !win.isFullScreen());
    if (mode === "zoomed") assert.ok(win.isMaximized());
    await view.executeJavaScript("document.querySelector('textarea').focus()");
    await view.insertText(mode);
    assert.ok((await view.executeJavaScript("document.querySelector('textarea').value")).includes(mode));
    console.log("PASS fullscreen hide, activate and edit", mode);
  }
}
