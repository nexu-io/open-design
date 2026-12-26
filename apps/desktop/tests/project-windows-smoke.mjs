// Run with Electron and a fresh --user-data-dir. Only the loopback Studio fixture is reachable.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import { app, BrowserWindow, dialog, Menu } from "electron";
import { deriveAccountKey } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../dist/main.js";
import { openAccountWindows } from "../dist/account-windows.js";
import { installMenu } from "../dist/menu.js";
import { attachStudio, studio } from "../dist/studio.js";
import { attachQuit } from "../dist/quit.js";
import { allDownloads } from "../dist/window-downloads.js";

const exit = app.exit.bind(app);
let phase = "startup";
setTimeout(() => {
  console.error("Project windows timed out", phase);
  exit(1);
}, 20000).unref();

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
  dialog.showMessageBox = async () => { console.error("Unexpected notice"); exit(1); };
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
  const create = (profile, login, ready) => {
    if (!windows.length) {
      profile.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] },
        ({ url }, done) => done({ cancel: !url.startsWith(local) }));
      const register = profile.registerPreloadScript.bind(profile);
      profile.registerPreloadScript = options => register(options.matches
        ? { ...options, matches: ["http://127.0.0.1/studio/*"] } : options);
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
    const totals = allDownloads(group.editors);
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

  if (mode !== "reopen") writeFileSync(profiles, JSON.stringify({
    writerVersion: 1, minReaderVersion: 1, data: {
      guest: crypto.randomUUID(), owner: deriveAccountKey("fixture"), active: "fixture",
    },
  }));
  await openAccountWindows(root, runtime, create);
  const [first] = windows;
  phase = "home load";
  await once(first.webContents, "did-finish-load");
  const click = id => Menu.getApplicationMenu().getMenuItemById(id).click();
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
    const target = studio + "api/projects/one/raw?path=preview.html#part";
    await source.executeJavaScript(`document.querySelector("button").onclick = () => window.open("${target}");
      document.body.insertAdjacentHTML("beforeend","<textarea></textarea>");true`);
    await edit(first);
    await popup(70);
    const preview = windows[1];
    assert.ok(preview && preview !== first);
    if (preview.webContents.isLoading()) await once(preview.webContents, "did-stop-loading");
    assert.equal(preview.webContents.getURL(), target);
    assert.equal(preview.webContents.session, source.session);
    assert.equal(source.getURL(), studio + "editor/one");
    assert.equal(await source.executeJavaScript("document.querySelector('textarea').value"), "draft");
    console.log("PASS preview opened with the same session and retained the editor draft");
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
  first.close();
  await once(first, "closed");
  assert.equal(await second.webContents.executeJavaScript("document.querySelector('textarea').value"), "draft");
  console.log("PASS popup created two editors, duplicate reused its owner, first close retained sibling draft");
  async function focus(win) {
    if (win.isFocused()) return;
    const focused = once(win, "focus");
    if (win.isVisible()) win.focus();
    else win.show();
    await focused;
  }
  await focus(second);
  click("new-window");
  const third = windows[2];
  await once(third.webContents, "did-finish-load");
  assert.equal(third.webContents.getURL(), studio);
  choice = 1;
  second.close();
  await once(second, "closed");
  await tick();
  await focus(third);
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
  const fourth = windows[3];
  await once(fourth.webContents, "did-finish-load");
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
