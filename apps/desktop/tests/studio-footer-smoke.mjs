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
  const server = createServer((_, res) => {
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
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  try { attachStudio(win, false, assert.fail); }
  finally { Object.defineProperty(process, "platform", platform); }
  await view.loadURL(local);
  const visibility = () => view.executeJavaScript("getComputedStyle(document.querySelector('.om-capability-index')).contentVisibility");
  const states = [await visibility()];
  for (const path of ["auth/login", "editor/p"]) {
    const moved = once(view, "did-navigate-in-page");
    await view.executeJavaScript('history.pushState(null, "", "/studio/' + path + '")');
    await moved;
    states.push(await visibility());
  }
  console.log({ ready, states });
  assert.equal(ready, 1);
  assert.deepEqual(states, ["visible", "auto", "visible"]);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
