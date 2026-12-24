// Run with Electron and a fresh OD_SMOKE_ROOT. Only the loopback fixture is reachable.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { setImmediate as tick } from "node:timers/promises";
import { app, BrowserWindow, dialog, Menu } from "electron";
import { installMenu } from "../dist/menu.js";
import { trackEdits } from "../dist/unsent.js";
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
  const load = view.loadURL.bind(view);
  const current = view.getURL.bind(view);
  const history = view.navigationHistory;
  const entry = history.getEntryAtIndex.bind(history);
  view.loadURL = url => load(url.replace(studio, local));
  view.getURL = () => current().replace(local, studio);
  history.getEntryAtIndex = index => {
    const item = entry(index);
    return item && { ...item, url: item.url.replace(local, studio) };
  };
  trackEdits(view);
  attachStudio(win, false, () => {});
  let ready = true;
  installMenu(win, () => {}, false, [], () => ready);
  const click = id => Menu.getApplicationMenu().getMenuItemById(id).click();
  let prompts = 0, discard = false;
  let prompted;
  dialog.showMessageBoxSync = (_, options) => {
    prompts++;
    prompted?.resolve();
    return discard ? 1 : options.cancelId;
  };
  const go = async (id, path) => {
    const loaded = once(view, "did-finish-load");
    click(id);
    await loaded;
    assert.equal(view.getURL(), studio + path);
    await tick();
  };
  await win.loadURL(studio);
  await view.executeJavaScript("history.pushState({}, '', 'explore')");
  for (const [id, path] of [["back", ""], ["forward", "explore"]]) {
    const moved = once(view, "did-navigate-in-page");
    click(id);
    await moved;
    await tick();
    assert.equal(view.getURL(), studio + path);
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
  for (const modifier of [{ isComposing: true }, { alt: true }]) {
    view.emit("before-input-event", { preventDefault: () => assert.fail("IME or AltGr intercepted") },
      { type: "keyDown", key: ",", control: true, ...modifier });
  }
  await view.executeJavaScript("window.onkeydown = () => { document.title = 'unexpected'; }; true");
  prompted = Promise.withResolvers();
  view.sendInputEvent({ type: "keyDown", keyCode: ",", modifiers: ["control"] });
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
  server.close();
  win.destroy();
  console.log("PASS Studio routes, history, 6 draft cancellations + Ctrl-comma, discard + reload, offline retry and history barriers");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
