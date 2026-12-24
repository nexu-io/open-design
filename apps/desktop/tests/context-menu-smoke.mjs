// Run with Electron after building, with OD_SMOKE_ROOT set to an empty directory.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, Menu, session, shell } from "electron";
import { attachContextMenu, configureSpelling } from "../dist/context-menu.js";
import { attachDownloads } from "../dist/downloads.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
configureSpelling();
let downloads = 0;
app.on("session-created", profile => {
  profile.on("spellcheck-dictionary-download-begin", () => downloads++);
  profile.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (_, done) => done({ cancel: true }));
});
app.whenReady().then(async () => {
  const profile = session.fromPartition("persist:menu-test");
  const html = `<base href="https://open-design.ai/studio/"><style>*{margin:0}body>*{display:block;width:200px;height:40px}</style>
    <textarea>edit me</textarea>
    <a href="https://example.org/">external</a>
    <a href="/studio/project">internal</a>
    <a href="/pricing?plan=pro&code=discard">pricing</a>
    <a oncontextmenu="event.preventDefault()" href="https://example.org/">custom</a>
    <canvas></canvas><img src="https://open-design.ai/test.svg"><p>select me</p>`;
  const server = createServer((req, res) => {
    if (req.url === "/test.svg") {
      res.setHeader("Content-Type", "image/svg+xml");
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>');
    } else {
      res.setHeader("Content-Type", "text/html");
      res.end(html);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = "http://127.0.0.1:" + server.address().port + "/";
  profile.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, ({ url }, done) => {
    if (url === "https://open-design.ai/test.svg") done({ redirectURL: local + "test.svg" });
    else done({ cancel: !url.startsWith(local) });
  });
  const win = new BrowserWindow({ webPreferences: { session: profile } });
  const view = win.webContents;
  attachDownloads(win, []);
  attachContextMenu(win, false, []);
  let menu;
  Menu.prototype.popup = function () { menu = this.items.filter(item => item.type !== "separator"); };
  const opened = [];
  shell.openExternal = async url => { opened.push(url); };
  await view.loadURL(local);
  // Substitute only the top-level source URL as in payment-smoke.mjs.
  view.getURL = () => "https://open-design.ai/studio/";
  win.focus();
  await delay(150);
  const rightClick = async (index, expectMenu = true) => {
    menu = undefined;
    const { x, y } = await view.executeJavaScript(`(() => {
      const r = document.body.children[${index}].getBoundingClientRect();
      return {x: Math.round(r.left + 10), y: Math.round(r.top + 10)};
    })()`);
    const ready = expectMenu ? once(view, "context-menu", { signal: AbortSignal.timeout(3000) }) : undefined;
    for (const type of ["mouseDown", "mouseUp"]) view.sendInputEvent({ type, button: "right", x, y, clickCount: 1 });
    if (ready) await ready;
    else await delay(150);
    return menu?.map(item => item.label) ?? [];
  };
  assert.deepEqual(await rightClick(0), ["Undo", "Redo", "Cut", "Copy", "Paste", "Paste as Plain Text", "Select All"]);
  assert.equal(profile.spellCheckerEnabled, process.platform === "darwin");
  assert.deepEqual(await rightClick(1), ["Copy Link", "Open in Browser"]);
  menu[1].click();
  assert.deepEqual(await rightClick(2), ["Copy Link"]);
  assert.deepEqual(await rightClick(3), ["Copy Link", "Open in Browser"]);
  menu[1].click();
  assert.deepEqual(opened, ["https://example.org/", "https://open-design.ai/pricing?plan=pro"]);
  assert.deepEqual(await rightClick(4, false), []);
  assert.deepEqual(await rightClick(5, false), []);
  assert.deepEqual(await rightClick(6), ["Copy Image", "Save Image As…"]);
  const saved = once(profile, "will-download", { signal: AbortSignal.timeout(3000) });
  let allowed = false;
  profile.once("will-download", event => {
    allowed = !event.defaultPrevented;
    event.preventDefault();
  });
  menu[1].click();
  const [, , source] = await saved;
  assert.equal(source, view);
  assert.equal(allowed, false); // Final HTTP URL denied by attachDownloads.
  await view.executeJavaScript("getSelection().selectAllChildren(document.querySelector('p'))");
  assert.deepEqual(await rightClick(7), ["Copy"]);
  assert.equal(downloads, 0);
  server.close();
  win.destroy();
  assert.equal(view.listenerCount("context-menu"), 0);
  console.log("PASS context menu: edit, links, pricing, preventDefault, canvas, redirected download denied, selection, no dictionary downloads, cleanup");
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
