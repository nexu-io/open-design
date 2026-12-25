// Use an isolated Electron profile. No network, installer or login-item writes.
import { app, BrowserWindow, dialog } from "electron";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { bootstrapDesktopShell } from "../dist/main.js";
import { guardClose } from "../dist/close.js";
import { preferencesMenu } from "../dist/preferences.js";
import { options, useChinese } from "../dist/native-options.js";

const root = process.env.OD_SMOKE_ROOT;
mkdirSync(join(root, "profile"));
app.setPath("userData", join(root, "profile"));
app.getLoginItemSettings = () => ({ status: "not-registered" });
app.setLoginItemSettings = assert.fail;
app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(root);
  const win = new BrowserWindow({ show: false });
  const initial = useChinese();
  const menu = preferencesMenu(win, false, false).submenu.items;
  const find = label => menu.find(item => item.label.startsWith(label));
  const language = find("Desktop language").submenu.items;
  const auto = find("Automatically");
  const confirm = find("Confirm before");
  const folders = find("Download location").submenu.items;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] });
  dialog.showMessageBox = async () => ({ response: 0 });
  language[initial ? 2 : 1].click();
  auto.click();
  folders[0].click();
  await delay(30);
  assert.deepEqual(options(), { language: initial ? "en" : "zh", directory: root,
    automaticUpdates: false, confirmQuit: false });
  assert.equal(useChinese(), initial);
  folders[1].click();
  assert.equal(options().directory, null);
  console.log("PASS language deferred, automatic check disabled, folder selection and reset");

  let approvals = 0;
  guardClose(win, runtime, () => approvals++);
  await win.loadURL("data:text/html,<textarea autofocus></textarea>");
  await win.webContents.executeJavaScript("document.querySelector('textarea').focus()");
  await win.webContents.insertText("draft");
  const prompts = [];
  let choice = 1;
  dialog.showMessageBoxSync = (_, { message }) => {
    const ordinary = message.includes("OpenDesign");
    prompts.push(ordinary ? "ordinary" : "draft");
    if (choice === -1) throw Error("closed");
    return ordinary ? choice : 0;
  };
  win.close();
  await delay(200);
  assert.deepEqual(prompts.splice(0), ["draft"]);
  confirm.click();
  assert.equal(options().confirmQuit, true);
  for (choice of [0, -1, 1]) {
    app.quit();
    await delay(200);
    assert.deepEqual(prompts.splice(0), choice === 1 ? ["ordinary", "draft"] : ["ordinary"]);
    assert.equal(runtime.getState().quit.phase, "Idle");
    assert.equal(approvals, 0);
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('textarea').value"), "draft");
  }
  console.log("PASS default off, ordinary cancel, dialog failure and independent draft veto");
  writeFileSync(join(root, "desktop-options.json"), '{"writerVersion":2,"minReaderVersion":2,"data":{}}');
  auto.click();
  assert.equal(auto.checked, true);
  await delay(20);
  language[2].click();
  assert.equal(language[0].checked, true);
  console.log("PASS menu rollback when a newer file refuses writes");
  runtime.appScope.dispose();
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
