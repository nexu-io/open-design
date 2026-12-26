// Real Chromium history and CSS with a loopback origin and simulated Mac attachment.
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { once } from "node:events";
import { app, BrowserWindow } from "electron";
import { attachStudio, studio } from "../dist/studio.js";

setTimeout(() => app.exit(1), 15000).unref();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { partition: "footer-test" } });
  const view = win.webContents;
  const server = createServer((req, res) => {
    if (req.url.endsWith("/blank")) return res.writeHead(204).end();
    if (req.url.endsWith("/export")) {
      return res.writeHead(200, { "Content-Disposition": "attachment; filename=example.txt" }).end("fixture");
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end('<div class="om-capability-index" style="content-visibility:auto">Footer</div>');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = "http://127.0.0.1:" + server.address().port + "/studio/";
  const current = view.getURL.bind(view);
  view.getURL = () => current().replace(local, studio);
  let ready = 0;
  view.on("dom-ready", () => ready++);
  const on = view.on.bind(view);
  view.on = (name, handler) => name === "will-navigate"
    ? on(name, event => handler({ url: event.url.replace(local, studio), isMainFrame: event.isMainFrame,
      initiator: event.initiator, preventDefault: () => event.preventDefault() }))
    : on(name, handler);
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  try { attachStudio(win, false, assert.fail); }
  finally { Object.defineProperty(process, "platform", platform); }
  view.on = on;
  const visibility = () => view.executeJavaScript("getComputedStyle(document.querySelector('.om-capability-index')).contentVisibility");
  const results = [];
  for (const mode of ["normal", "download", "204"]) {
    ready = 0;
    await view.loadURL(local);
    const before = current();
    if (mode === "download") {
      const started = once(view.session, "will-download");
      view.session.once("will-download", event => event.preventDefault());
      await view.executeJavaScript(`{
        const a = document.createElement("a");
        a.href = "/studio/export";
        document.body.appendChild(a);
        a.click();
      }`);
      await started;
    } else if (mode === "204") {
      await view.loadURL(local + "blank").catch(error => assert.ok(["ERR_FAILED", "ERR_ABORTED"].includes(error.code)));
    }
    assert.equal(current(), before);
    const states = [await visibility()];
    for (const path of ["auth/login", "editor/p"]) {
      const moved = once(view, "did-navigate-in-page");
      await view.executeJavaScript('history.pushState(null, "", "/studio/' + path + '")');
      await moved;
      states.push(await visibility());
    }
    console.log(mode, ready, states);
    assert.equal(ready, 1);
    results.push(states);
  }
  for (const states of results) assert.deepEqual(states, ["visible", "auto", "visible"]);
  console.log("PASS Studio footer after normal, download and 204 responses");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
