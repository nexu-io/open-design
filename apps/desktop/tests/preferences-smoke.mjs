// Run in Electron with OD_SMOKE_ROOT pointing at an empty temporary directory.
import { app, BrowserWindow, dialog, Menu } from "electron";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachQuit } from "../dist/quit.js";
import { preferencesMenu, downloadNotificationsEnabled, hardwareAccelerationEnabled } from "../dist/preferences.js";

const root = process.env.OD_SMOKE_ROOT;
app.setPath("userData", root);
app.getLoginItemSettings = () => ({ status: "not-registered", executableWillLaunchAtLogin: false });
app.setLoginItemSettings = () => assert.fail("must not register");
const file = join(root, "preferences.json");
assert.equal(hardwareAccelerationEnabled(), true);
writeFileSync(file, "{");
assert.equal(downloadNotificationsEnabled(), true);
writeFileSync(file, JSON.stringify({
  minReaderVersion: 1, writerVersion: 1, data: { hardwareAcceleration: false, downloadNotifications: "false" },
}));
assert.equal(app.isReady(), false);
if (!hardwareAccelerationEnabled()) app.disableHardwareAcceleration();
assert.equal(downloadNotificationsEnabled(), true);

app.whenReady().then(async () => {
  assert.equal(app.isHardwareAccelerationEnabled(), false);
  const restart = process.argv.at(-1) === "restart";
  const runtime = bootstrapDesktopShell(root);
  const win = new BrowserWindow({ show: false });
  const resumed = Promise.withResolvers();
  attachQuit(win, runtime, { children: new Set(), closing: false }, {
    async settle() {}, resume: resumed.resolve,
  });
  await win.loadURL("data:text/html,<textarea autofocus></textarea>");
  await win.webContents.executeJavaScript("document.querySelector('textarea').focus()");
  await win.webContents.insertText("unsent");
  const locked = preferencesMenu(win, true, true);
  assert.equal(locked.submenu.items[1].enabled, false);
  const prefs = preferencesMenu(win, false, false);
  Menu.setApplicationMenu(Menu.buildFromTemplate([prefs]));
  const [, gpu, notify] = prefs.submenu.items;
  assert.equal(gpu.checked, false);
  assert.equal(notify.checked, true);
  notify.click();
  assert.equal(downloadNotificationsEnabled(), false);
  let prompts = 0;
  dialog.showMessageBoxSync = (_, options) => {
    if (options.buttons.includes("Restart now")) return 1;
    assert.match(options.message, /unsent/);
    return prompts++ === 0 ? 0 : 1;
  };
  let launches = 0;
  app.relaunch = () => {
    assert.equal(runtime.getState().quit.phase, "Terminated");
    assert.equal(win.isDestroyed(), true);
    launches++;
  };
  gpu.click();
  await resumed.promise;
  assert.equal(launches, 0);
  assert.equal(hardwareAccelerationEnabled(), true);
  assert.equal(downloadNotificationsEnabled(), false);
  assert.equal(await win.webContents.executeJavaScript("document.querySelector('textarea').value"), "unsent");
  app.once("quit", (_, code) => {
    assert.equal(code, 0);
    assert.equal(prompts, 2);
    assert.equal(launches, Number(restart));
    console.log("PASS preferences pre-ready, defaults, notification toggle, unsent cancel, relaunches", launches);
  });
  if (restart) gpu.click();
  else app.quit();
}).catch(error => { console.error(error); app.exit(1); });
