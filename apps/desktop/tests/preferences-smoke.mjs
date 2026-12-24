// Run in Electron with OD_SMOKE_ROOT pointing at an empty temporary directory.
import { app, BrowserWindow, dialog, Menu } from "electron";
import assert from "node:assert/strict";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachQuit } from "../dist/quit.js";
import { preferencesMenu, downloadNotificationsEnabled, hardwareAccelerationEnabled } from "../dist/preferences.js";

const root = process.env.OD_SMOKE_ROOT;
mkdirSync(join(root, "profile"));
app.setPath("userData", join(root, "profile"));
app.getLoginItemSettings = () => ({ status: "not-registered", executableWillLaunchAtLogin: false });
app.setLoginItemSettings = () => assert.fail("must not register");
const file = join(root, "preferences.json");
assert.equal(hardwareAccelerationEnabled(), true);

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
  let feedbackDisposals = 0;
  attachQuit(win, runtime, { children: new Set(), closing: false, disposeFeedback() { feedbackDisposals++; } }, {
    async settle() {}, resume: resumed.resolve,
  });
  await win.loadURL("data:text/html,<textarea autofocus></textarea>");
  await win.webContents.executeJavaScript("document.querySelector('textarea').focus()");
  await win.webContents.insertText("unsent");
  let warnings = 0;
  dialog.showMessageBox = async () => { warnings++; return { response: 0 }; };
  const backups = () => readdirSync(root).filter(name => name.startsWith("preferences.json.corrupt-"));
  const original = readFileSync(file);
  const toggle = preferencesMenu(win, false, false).submenu.items[2];
  const corrupt = ["{", "", "{}", '{"minReaderVersion":1,"writerVersion":1,"data":null}'];
  for (const text of corrupt) {
    writeFileSync(file, text);
    assert.equal(downloadNotificationsEnabled(), true);
    toggle.checked = true;
    toggle.click();
    assert.equal(downloadNotificationsEnabled(), false);
    assert.equal(warnings, 0);
    assert.ok(backups().some(name => readFileSync(join(root, name), "utf8") === text));
  }
  const future = ['{"minReaderVersion":2}', '{"minReaderVersion":1,"writerVersion":2,"data":null}',
    '{"minReaderVersion":1,"writerVersion":2,"data":{}}'];
  for (const text of future) {
    writeFileSync(file, text);
    toggle.checked = true;
    toggle.click();
    await tick();
    assert.equal(toggle.checked, true);
    assert.equal(readFileSync(file, "utf8"), text);
  }
  assert.equal(warnings, future.length);
  if (process.platform !== "win32") {
    const target = join(root, "other");
    renameSync(file, target);
    writeFileSync(target, "{");
    symlinkSync(target, file);
    toggle.click();
    await tick();
    assert.equal(warnings, future.length + 1);
    assert.equal(lstatSync(file).isSymbolicLink(), true);
    assert.equal(readFileSync(target, "utf8"), "{");
    renameSync(file, file + ".link");
  }
  assert.equal(backups().length, corrupt.length);
  writeFileSync(file, original);
  console.log("PASS repair", corrupt.length, "corrupt files, preserve future versions and links");
  const locked = preferencesMenu(win, true, true);
  assert.equal(locked.label, "桌面选项");
  assert.equal(locked.submenu.items[1].enabled, false);
  assert.equal(locked.submenu.items[1].checked, false);
  const prefs = preferencesMenu(win, false, false);
  assert.equal(prefs.label, "Desktop Options");
  Menu.setApplicationMenu(Menu.buildFromTemplate([prefs]));
  const [, gpu, notify] = prefs.submenu.items;
  assert.equal(gpu.checked, false);
  assert.equal(notify.checked, true);
  const pending = Promise.withResolvers();
  let sheets = 0;
  dialog.showMessageBox = () => { sheets++; return pending.promise; };
  win.setEnabled(false);
  gpu.click();
  notify.click();
  assert.equal(gpu.checked, false);
  assert.equal(notify.checked, true);
  assert.equal(sheets, 0);
  assert.deepEqual(readFileSync(file), original);
  win.setEnabled(true);
  gpu.click();
  assert.equal(sheets, 1);
  notify.click();
  gpu.click();
  assert.equal(sheets, 1);
  assert.equal(gpu.checked, true);
  assert.equal(notify.checked, true);
  assert.equal(downloadNotificationsEnabled(), true);
  win.setEnabled(false);
  pending.resolve({ response: 1 });
  await tick();
  assert.equal(runtime.getState().quit.phase, "Idle");
  win.setEnabled(true);
  dialog.showMessageBox = async () => ({ response: 0 });
  gpu.click();
  await tick();
  assert.equal(hardwareAccelerationEnabled(), false);
  assert.equal(runtime.getState().quit.phase, "Idle");
  console.log("PASS disabled window, pending dialog, stale restart response and Later");
  notify.click();
  assert.equal(downloadNotificationsEnabled(), false);
  let prompts = 0;
  dialog.showMessageBox = async (_, options) => {
    assert.ok(options.buttons.includes("Restart now"));
    return { response: 1 };
  };
  dialog.showMessageBoxSync = (_, options) => {
    assert.match(options.message, /unsent/);
    return prompts++ === 0 ? 0 : 1;
  };
  let launches = 0;
  app.relaunch = options => {
    assert.deepEqual(options, app.isPackaged ? { args: [] } : {});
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
    assert.equal(feedbackDisposals, 1);
    console.log("PASS preferences pre-ready, defaults, notification toggle, unsent cancel, relaunches", launches);
  });
  if (restart) gpu.click();
  else app.quit();
}).catch(error => { console.error(error); app.exit(1); });
