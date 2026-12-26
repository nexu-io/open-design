// Verify packaged titles and editor state across an offline panel lifecycle.
import { app, BrowserWindow, dialog } from "electron";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { bootstrapDesktopShell } from "../dist/main.js";
import { displayName, internalName } from "../dist/next-identity.js";
import { guardClose } from "../dist/close.js";

const root = process.env.OD_SMOKE_ROOT;
if (process.platform === "win32") {
  // Mirror the internal build's resources layout without modifying stock Electron.
  copyFileSync(new URL("../../../packaging/internal/icons/icon.png", import.meta.url), join(root, "icon.png"));
  process.resourcesPath = root;
}
app.setPath("appData", root);
app.setName(internalName);
mkdirSync(join(root, "dist"));
copyFileSync(new URL("../../../packaging/internal/internal.mjs", import.meta.url), join(root, "internal.mjs"));
copyFileSync(new URL("../dist/next-identity.js", import.meta.url), join(root, "dist/next-identity.js"));
writeFileSync(join(root, "dist/electron.js"), "");
await import(pathToFileURL(join(root, "internal.mjs")));
const exit = app.exit.bind(app);
app.whenReady().then(async () => {
  const exits = [];
  app.exit = code => exits.push(code);
  const runtime = bootstrapDesktopShell(root);
  const editor = new BrowserWindow({ show: false });
  await editor.loadURL("data:text/html,<textarea>edited</textarea>");
  guardClose(editor, runtime, () => assert.fail("must retain editor"));
  const offline = new BrowserWindow({ parent: editor, show: false });
  await offline.loadURL("data:text/html,<title>Offline</title>offline");
  for (const win of [editor, offline]) {
    assert.equal(win.getTitle(), displayName);
    assert.equal(await win.webContents.executeJavaScript("getComputedStyle(document.body, '::before').content"), "none");
  }
  offline.destroy();
  await delay(100);
  assert.deepEqual(exits, []);
  assert.equal(editor.getTitle(), displayName);
  await editor.webContents.executeJavaScript("document.querySelector('textarea').value='still editable';window.onbeforeunload=()=>false;true", true);
  let prompts = 0;
  dialog.showMessageBoxSync = () => { prompts++; return 0; };
  editor.close();
  await delay(250);
  assert.equal(prompts, 1);
  assert.equal(await editor.webContents.executeJavaScript("document.querySelector('textarea').value"), "still editable");
  runtime.appScope.dispose();
  console.log("PASS packaged titles, no banner and editor retained after closing offline panel");
  exit(0);
}).catch(error => { console.error(error); exit(1); });
