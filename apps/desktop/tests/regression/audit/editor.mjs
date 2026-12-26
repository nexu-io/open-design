// Isolated Electron process, with the same frame preload as unsent-smoke.
import { app, BrowserWindow, dialog } from "electron";
import { createServer } from "node:http";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { attachStudio, studio } from "../../../dist/studio.js";
import { guardClose, confirmLeave } from "../../../dist/close.js";
import { hasUnsent } from "../../../dist/unsent.js";
import { bootstrapDesktopShell } from "../../../dist/main.js";
import { openAccountWindows } from "../../../dist/account-windows.js";

const root = process.env.OD_AUDIT_ROOT;
if (!root || !app.commandLine.hasSwitch("user-data-dir")) throw Error("Missing isolated profile");
app.on("window-all-closed", () => {});
setTimeout(() => app.exit(90), 18000).unref();
const mode = process.argv.at(-1);
async function exercise() {
  await app.whenReady();
  const runtime = bootstrapDesktopShell(root);
  let prompts = 0;
  dialog.showMessageBoxSync = () => { prompts++; return 1; }; // cancel startup retry
  if (mode === "profile") {
    writeFileSync(join(root, "studio-profiles.json"), "{", { flag: "wx" });
    for (let n = 0; n < 2; n++) {
      let reached = false;
      try {
        await openAccountWindows(root, runtime, () => { reached = true; throw Error("window boundary"); });
      } catch { /* A startup dialog or fresh window is required even on the second attempt. */ }
      if (reached || prompts) return 0;
    }
    return 14;
  }
  dialog.showMessageBoxSync = () => { prompts++; return 0; }; // never grant discard
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  const view = win.webContents;
  const run = code => view.executeJavaScript(code, true);
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(req.url === "/studio/editor/one"
      ? '<textarea></textarea><a target="_blank" href="' + studio + 'settings/help">Help</a>' : '<p>Help</p>');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = "http://127.0.0.1:" + server.address().port + "/studio/";
  // Match project-windows-smoke: keep all actual traffic on loopback.
  view.session.webRequest.onBeforeRequest({ urls: ["https://*/*","http://*/*"] },
    ({ url }, done) => done({ cancel: !url.startsWith(local) }));
  const current = view.getURL.bind(view), load = view.loadURL.bind(view);
  view.getURL = () => current().replace(local, studio);
  view.loadURL = url => load(url.replace(studio, local));
  const seen = Promise.withResolvers();
  const original = view.setWindowOpenHandler.bind(view);
  view.setWindowOpenHandler = handler => original(details => {
    if (details.url === studio + "settings/help") seen.resolve();
    return handler(details);
  });
  attachStudio(win, false, () => {});
  guardClose(win, runtime, () => win.destroy());
  await view.loadURL(studio + "editor/one");
  if (mode === "shadow") await run(`const host = document.body.appendChild(document.createElement("div"));
    host.attachShadow({mode:"open"}).append(document.querySelector("textarea")); true`);
  await run(`const field = () => ${mode === "shadow" ? "host.shadowRoot" : "document"}.querySelector("textarea"); field().focus()`);
  await view.insertText("草稿-42");
  if (!await run('field().value === "草稿-42"')) return 91;
  if (mode === "popup") {
    if (!await hasUnsent(view)) return 92;
    const committed = once(view, "did-navigate");
    await run('document.querySelector("a").click(); true');
    await seen.promise;
    await Promise.race([committed, delay(1500)]);
    if (view.getURL() !== studio + "editor/one") return 11;
    return await run('field().value === "草稿-42"') ? 0 : 11;
  }
  if (mode === "conversation") await run('window.onbeforeunload = event => { event.preventDefault(); event.returnValue = true; }; true');
  if (mode === "remount" || mode === "conversation") {
    if (!await hasUnsent(view)) return 92;
    await run('const fresh = field().cloneNode(); fresh.value = field().value; field().replaceWith(fresh); fresh.focus()');
  }
  if (!await run('field().value === "草稿-42" && field().checkVisibility()')) return 93;
  const decision = await confirmLeave(win);
  return decision === "cancel" && prompts && await run('field().value === "草稿-42"') ? 0 : mode === "shadow" ? 13 : 12;
}
exercise().then(code => { if (!code) console.log("PASS " + mode); app.exit(code); }, error => {
  console.error(error.name, error.code ?? "fixture"); app.exit(99);
});
