// Run with Electron and a fresh OD_SMOKE_ROOT. Only the loopback fixture is reachable.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { setImmediate as tick } from "node:timers/promises";
import { app, BrowserWindow, dialog, Menu } from "electron";
import { desktopMenu } from "../dist/desktop-menu.js";
import { installMenu } from "../dist/menu.js";
import { guardClose } from "../dist/close.js";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachStudio, recoveryPage, studio } from "../dist/studio.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  const view = win.webContents;
  const server = createServer((_, res) => res.setHeader("Content-Type", "text/html").end("<textarea></textarea>"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = "http://127.0.0.1:" + server.address().port + "/studio/";
  view.session.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] },
    ({ url }, done) => done({ cancel: !url.startsWith(local) }));
  // Translate the fixture origin at the Electron boundary. Chromium owns
  // the actual entries, traversal, preload, beforeunload and reload.
  let base = studio;
  const load = view.loadURL.bind(view);
  const current = view.getURL.bind(view);
  const history = view.navigationHistory;
  const entry = history.getEntryAtIndex.bind(history);
  view.loadURL = url => load(url.replace(base, local));
  view.getURL = () => current().replace(local, base);
  history.getEntryAtIndex = index => {
    const item = entry(index);
    return item && { ...item, url: item.url.replace(local, base) };
  };
  const runtime = bootstrapDesktopShell(process.env.OD_SMOKE_ROOT);
  const consent = Promise.withResolvers();

  attachStudio(win, false, () => {});
  let ready = true;
  installMenu(win, () => {}, false, [], () => ready);
  guardClose(win, runtime, () => consent.resolve(), () => consent.reject(Error("Clean close cancelled")));
  const click = id => Menu.getApplicationMenu().getMenuItemById(id).click();
  let prompts = 0, discard = false;
  let prompted;
  dialog.showMessageBoxSync = (_, options) => {
    prompts++;
    prompted?.resolve();
    return discard ? 1 : options.cancelId;
  };
  const go = async (id, path) => {
    if (view.isLoadingMainFrame()) await once(view, "did-stop-loading");
    const loaded = once(view, "did-finish-load");
    click(id);
    await loaded;
    assert.equal(view.getURL(), base + path);
    await tick();
  };
  base = "https://apps.open-design.ai/";
  await win.loadURL(base + "editor/p1");
  await go("new", "explore");
  await go("settings", "settings/general");
  await go("help", "settings/help");
  base = studio;
  await win.loadURL(studio);
  // Exercise both native role actions even on Linux. AppKit key dispatch
  // and its injected full-screen row still need a physical Mac check.
  for (const zh of [false, true]) {
    const template = desktopMenu("darwin", zh, () => {}, () => {}, [], []);
    const display = Menu.buildFromTemplate(template[3].submenu).items;
    const zoom = display.filter(item => item.role === "zoomin");
    assert.deepEqual(zoom.map(item => item.visible), [true, false]);
    assert.equal(zoom[1].acceleratorWorksWhenHidden, true);
    const level = view.getZoomLevel();
    for (const [index, item] of zoom.entries()) {
      item.click({}, win, view);
      await tick();
      assert.equal(view.getZoomLevel(), level + (index + 1) * 0.5);
    }
    view.setZoomLevel(level);
  }
  console.log("PASS both macOS zoom roles in English and Chinese with one visible item");
  await view.executeJavaScript("history.pushState({}, '', 'explore')");
  for (const [id, path] of [["back", ""], ["forward", "explore"]]) {
    const moved = once(view, "did-navigate-in-page");
    click(id);
    await moved;
    await tick();
    assert.equal(view.getURL(), base + path);
    assert.equal(view.listenerCount("will-prevent-unload"), 0);
  }
  await win.loadURL(studio);
  await go("new", "explore");
  await go("settings", "settings/general");
  await go("back", "explore");
  await go("forward", "settings/general");
  await go("back", "explore");
  assert.equal(prompts, 0);
  await view.executeJavaScript("document.querySelector('textarea').focus()");
  await view.insertText("draft");
  for (const id of ["new", "settings", "back", "forward", "reload", "help"]) {
    prompted = Promise.withResolvers();
    const before = prompts;
    click(id);
    click(id);
    await prompted.promise;
    await tick();
    assert.equal(prompts, before + 1);
    assert.equal(view.getURL(), studio + "explore");
    assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "draft");
  }
  const mac = process.platform === "darwin";
  const ignored = [];
  const ignore = view.setIgnoreMenuShortcuts.bind(view);
  view.setIgnoreMenuShortcuts = value => { ignored.push(value); ignore(value); };
  const input = modifiers => view.emit("before-input-event", { preventDefault: () => assert.fail("unexpected interception") },
    { type: "keyDown", key: ",", alt: false, control: false, meta: false, ...modifiers });
  for (const reset of [() => view.emit("blur"), () => win.emit("blur"),
    () => view.emit("before-mouse-event", {}, { type: "mouseDown" }),
    () => view.executeJavaScript("history.pushState({}, '', location.href)")]) {
    input({ isComposing: true, meta: mac, control: !mac });
    if (!mac) assert.equal(ignored.at(-1), true);
    await reset();
    assert.equal(ignored.at(-1), false);
  }
  input({ alt: true, control: true });
  input({ meta: !mac, control: mac });
  assert.equal(ignored.at(-1), false);
  if (mac) assert.ok(!ignored.includes(true));
  await view.executeJavaScript("window.onkeydown = () => { document.title = 'unexpected'; }; true");
  prompted = Promise.withResolvers();
  view.sendInputEvent({ type: "keyDown", keyCode: ",", modifiers: [mac ? "meta" : "control"] });
  await prompted.promise;
  await tick();
  assert.equal(await view.executeJavaScript("document.title"), "");
  assert.equal(view.getURL(), studio + "explore");
  ready = false;
  click("reload");
  await tick();
  assert.equal(prompts, 7);
  ready = true;
  discard = true;
  await view.executeJavaScript("window.onbeforeunload = () => false; true", true);
  await go("reload", "explore");
  assert.equal(prompts, 8);
  assert.equal(view.listenerCount("will-prevent-unload"), 0);
  await go("help", "settings/help");
  await win.loadURL(recoveryPage(false));
  await go("reload", "");
  for (const forbidden of [recoveryPage(false), studio + "auth/login", "data:text/html,Signing%20in"]) {
    await win.loadURL(forbidden);
    await win.loadURL(studio);
    await view.executeJavaScript("document.querySelector('textarea').focus()");
    await view.insertText("draft");
    click("back");
    await tick();
    await view.executeJavaScript("true");
    assert.equal(prompts, 8);
    assert.equal(view.getURL(), studio);
  }
  await win.loadURL(studio);
  discard = false;
  await view.executeJavaScript(`window.onbeforeunload = () => {
    console.log("menu probe entered beforeunload");
    const until = performance.now() + 300;
    while (performance.now() < until) {}
  }; true`, true);
  const entered = Promise.withResolvers();
  view.on("console-message", event => {
    if (event.message === "menu probe entered beforeunload") entered.resolve();
  });
  let started = false;
  const probing = once(view, "did-start-navigation").then(([event]) => {
    started = true;
    return event;
  });
  click("new");
  await entered.promise;
  assert.equal(started, false);
  win.close();
  const navigation = await probing;
  assert.ok(navigation.url.startsWith("od-close:"));
  await consent.promise;
  assert.equal(prompts, 8);
  assert.equal(view.getURL(), studio);
  console.log("PASS both Studio origins, shortcut reset, clean close during a 300ms unload probe");
  server.close();
  win.destroy();
  console.log("PASS Studio routes, history, 6 draft cancellations + Ctrl-comma, discard + reload, offline retry and history barriers");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
