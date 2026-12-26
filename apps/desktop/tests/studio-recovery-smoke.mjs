// Real Chromium navigation and connection refusal. Translate only the loopback fixture origin.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { app, BrowserWindow, dialog, net, powerMonitor } from "electron";
import { trackEdits } from "../dist/unsent.js";
import { attachMenuNavigation } from "../dist/menu-navigation.js";
import { attachStudio, studio } from "../dist/studio.js";

assert.ok(app.commandLine.hasSwitch("user-data-dir"));
setTimeout(() => app.exit(1), 20000).unref();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { partition: "reconnect" } });
  const view = win.webContents;
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    res.writeHead(req.url.endsWith("denied") ? 403 : 200, { "Content-Type": "text/html" });
    res.end("<textarea></textarea>");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = "http://127.0.0.1:" + server.address().port + "/studio/";
  view.session.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] },
    ({ url }, done) => done({ cancel: !url.startsWith(local) }));
  const load = view.loadURL.bind(view);
  const on = view.on.bind(view);
  const current = view.getURL.bind(view);
  view.getURL = () => current().replace(local, studio);
  view.loadURL = url => load(url.replace(studio, local));
  view.on = (name, handler) => {
    if (name === "did-navigate") return on(name, (e, url, ...rest) => handler(e, url.replace(local, studio), ...rest));
    if (name === "did-fail-load") return on(name, (e, code, text, url, ...rest) =>
      handler(e, code, text, url.replace(local, studio), ...rest));
    return on(name, handler);
  };
  trackEdits(view);
  attachStudio(win, false, assert.fail);
  view.on = on;
  const navigate = attachMenuNavigation(win, false, () => true);
  dialog.showMessageBoxSync = () => 1;
  const project = studio + "project/p_1";
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  const recovery = () => new Promise(resolve => {
    function loaded() {
      if (!view.getURL().startsWith("data:")) return;
      view.off("did-finish-load", loaded);
      resolve();
    }
    on("did-finish-load", loaded);
  });
  // A date failure forbids automatic retry. Menu reload starts a fresh chain.
  const datePage = recovery();
  view.emit("did-fail-load", {}, -201, "", project + "?private=fixture#state", true);
  await datePage;
  assert.match(await view.executeJavaScript("document.body.innerText"), /system date/);
  const failure = once(view, "did-fail-load");
  const offlinePage = recovery();
  navigate("reload");
  assert.equal((await failure)[1], -102);
  await offlinePage;
  assert.match(view.getURL(), /^data:/);
  assert.doesNotMatch(decodeURIComponent(view.getURL()), /private|p_1/);
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const restored = once(view, "did-finish-load");
  powerMonitor.emit("resume");
  await restored;
  assert.deepEqual(requests, ["/studio/project/p_1"]);
  await view.executeJavaScript("document.querySelector('textarea').value='unsent'");
  // Keep a real document and the offline child alive for two interval checks.
  const offlineChecks = Promise.withResolvers();
  let checks = 0;
  const isOnline = net.isOnline;
  net.isOnline = () => {
    if (++checks === 2) offlineChecks.resolve();
    return false;
  };
  await offlineChecks.promise;
  const [panel] = win.getChildWindows();
  assert.ok(panel);
  const closed = once(panel, "closed");
  net.isOnline = isOnline;
  powerMonitor.emit("resume");
  await closed;
  assert.deepEqual(requests, ["/studio/project/p_1"]);
  assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "unsent");
  // Exercise Chromium's real anchor navigation. Disable automatic retries so
  // only a click can restore the project, even on the interval boundary.
  net.isOnline = () => false;
  const missed = [];
  for (const code of [-130, -201, -106]) {
    const page = recovery();
    view.emit("did-fail-load", {}, code, "", project + "?private#state", true);
    await page;
    const count = requests.length;
    const back = once(view, "did-finish-load", { signal: AbortSignal.timeout(1500) });
    await view.executeJavaScript("document.querySelector('a').click()");
    try { await back; } catch (error) {
      if (error.name !== "AbortError") throw error;
      missed.push(code);
      continue;
    }
    assert.equal(view.getURL(), project);
    assert.deepEqual(requests.slice(count), ["/studio/project/p_1"]);
    console.log("PASS recovery button", code);
  }
  net.isOnline = isOnline;
  assert.deepEqual(missed, [], "Retry did not load the project");
  const denied = once(view, "did-stop-loading");
  await view.loadURL(studio + "project/denied").catch(error => assert.equal(error.code, "ERR_ABORTED"));
  await denied;
  assert.match(await view.executeJavaScript("document.body.innerText"), /may not have access/);
  powerMonitor.emit("resume");
  assert.equal(view.isLoadingMainFrame(), false);
  console.log("PASS menu retry after date failure, -102, resume, one project request, unsent text across two offline checks, HTTP 403 stopped");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
