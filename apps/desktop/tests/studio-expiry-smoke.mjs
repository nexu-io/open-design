// Run under Electron with a fresh OD_SMOKE_ROOT. Only a loopback fixture is reachable.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { app, BrowserWindow } from "electron";
import { attachStudio, resumeExpiredStudio, studio } from "../dist/studio.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
let stage = "initial navigation";
setTimeout(() => { console.error("Timeout during", stage); app.exit(1); }, 20000).unref();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { partition: "expiry-test" } });
  const view = win.webContents;
  const project = studio + "project/p_1";
  let signedIn = false, logins = 0;
  const server = createServer((req, res) => {
    const editor = signedIn && req.url === "/studio/project/p_1";
    res.writeHead(editor ? 200 : 401, { "Content-Type": "text/html" });
    res.end(editor ? "<textarea></textarea>" : "Expired");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = "http://127.0.0.1:" + server.address().port + "/studio/";
  view.session.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] },
    ({ url }, done) => done({ cancel: !url.startsWith(local) }));
  // Translate only the fixture origin. Chromium supplies frame events and HTTP status.
  const load = view.loadURL.bind(view);
  const on = view.on.bind(view);
  view.loadURL = url => load(url.replace(studio, local));
  view.on = (name, handler) => name === "did-navigate"
    ? on(name, (event, url, ...args) => handler(event, url.replace(local, studio), ...args))
    : on(name, handler);
  const clicked = Promise.withResolvers();
  attachStudio(win, false, () => { logins++; clicked.resolve(); });
  view.on = on;
  const stopped = once(view, "did-stop-loading");
  void view.loadURL(project + "?private=fixture").catch(() => {});
  await stopped;
  assert.match(view.getURL(), /^data:/);
  assert.match(await view.executeJavaScript("document.body.innerText"), /session has expired/);
  const expiredPage = view.getURL();
  stage = "manual reload";
  const reloaded = once(view, "did-stop-loading");
  view.reload();
  await reloaded;
  assert.equal(view.getURL(), expiredPage);
  assert.equal(logins, 0);
  stage = "sign-in click";
  await view.executeJavaScript("document.querySelector('a').click()");
  await clicked.promise;
  // A prevented navigation need not start a load or emit did-stop-loading.
  if (view.isLoadingMainFrame()) await once(view, "did-stop-loading");
  stage = "project restore";
  signedIn = true;
  const restored = once(view, "did-finish-load");
  resumeExpiredStudio(view);
  await restored;
  assert.equal(view.getURL(), local + "project/p_1");
  assert.equal(await view.executeJavaScript(`
    document.querySelector("textarea").value = "unsent";
    fetch("/studio/api/fixture").then(response => response.status)
  `), 401);
  resumeExpiredStudio(view);
  assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "unsent");
  assert.equal(view.getURL(), local + "project/p_1");
  assert.equal(logins, 1);
  console.log("PASS Studio document recovery and live editor API 401 passed");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
