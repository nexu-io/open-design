// Real Chromium navigation and connection refusal. Translate only the loopback fixture origin.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { app, BrowserWindow, powerMonitor } from "electron";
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
  view.loadURL = url => load(url.replace(studio, local));
  view.on = (name, handler) => {
    if (name === "did-navigate") return on(name, (e, url, ...rest) => handler(e, url.replace(local, studio), ...rest));
    if (name === "did-fail-load") return on(name, (e, code, text, url, ...rest) =>
      handler(e, code, text, url.replace(local, studio), ...rest));
    return on(name, handler);
  };
  attachStudio(win, false, assert.fail);
  view.on = on;
  const project = studio + "project/p_1";
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  const failure = once(view, "did-fail-load");
  const recovery = new Promise(resolve => {
    function loaded() {
      if (!view.getURL().startsWith("data:")) return;
      view.off("did-finish-load", loaded);
      resolve();
    }
    on("did-finish-load", loaded);
  });
  await assert.rejects(view.loadURL(project + "?private=fixture#state"), error => ["ERR_ABORTED", "ERR_CONNECTION_REFUSED"].includes(error.code));
  assert.equal((await failure)[1], -102);
  await recovery;
  assert.match(view.getURL(), /^data:/);
  assert.doesNotMatch(decodeURIComponent(view.getURL()), /private|p_1/);
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const restored = once(view, "did-finish-load");
  powerMonitor.emit("resume");
  await restored;
  assert.deepEqual(requests, ["/studio/project/p_1"]);
  await view.executeJavaScript("document.querySelector('textarea').value='unsent'");
  powerMonitor.emit("resume");
  assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "unsent");
  const denied = once(view, "did-stop-loading");
  await view.loadURL(studio + "project/denied").catch(error => assert.equal(error.code, "ERR_ABORTED"));
  await denied;
  assert.match(await view.executeJavaScript("document.body.innerText"), /may not have access/);
  powerMonitor.emit("resume");
  assert.equal(view.isLoadingMainFrame(), false);
  console.log("PASS disconnected server -102, resume, canonical project, unsent editor retained and HTTP 403 stopped");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
