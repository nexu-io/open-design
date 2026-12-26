// Use an isolated Electron profile. No network, installer or login-item writes.
import { app, BrowserWindow, dialog } from "electron";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { bootstrapDesktopShell } from "../dist/main.js";
import { guardClose } from "../dist/close.js";
import { preferencesMenu } from "../dist/preferences.js";
import { confirmDownloads } from "../dist/quit.js";
import { desktopOptions } from "@open-design/desktop-adapters";
import { options, useChinese } from "../dist/native-options.js";

const root = process.env.OD_SMOKE_ROOT;
mkdirSync(join(root, "profile"));
app.setPath("userData", join(root, "profile"));
app.getLoginItemSettings = () => ({ status: "not-registered" });
app.setLoginItemSettings = assert.fail;
app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(root);
  const win = new BrowserWindow({ show: false });
  app.getLocale = () => "zh-CN";
  desktopOptions(root).save({ language: "en" });
  const initial = useChinese();
  let question;
  dialog.showMessageBoxSync = (_, options) => { question = options; return 0; };
  assert.equal(confirmDownloads(win, { directCount: 1 }), false);
  assert.equal(question.message, "1 download still pending.");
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
  // The folder probe is asynchronous and has its own 750ms deadline.
  for (let n = 0; n < 100 && options().directory === null; n++) await delay(10);
  assert.deepEqual(options(), { language: initial ? "en" : "zh", directory: root,
    automaticUpdates: false, confirmQuit: false });
  assert.equal(useChinese(), initial);
  folders[1].click();
  assert.equal(options().directory, null);
  console.log("PASS download quit prompt uses desktop language, language deferred, automatic check disabled, folder selection and reset");

  let approvals = 0;
  let restarting = false;
  guardClose(win, runtime, () => approvals++, undefined, {
    restarting: () => restarting,
  });
  await win.loadURL("data:text/html,<textarea autofocus></textarea>");
  await win.webContents.executeJavaScript("document.querySelector('textarea').focus()");
  await win.webContents.insertText("draft");
  const prompts = [];
  let draft = 0, quit = 1;
  dialog.showMessageBoxSync = (_, { message }) => {
    const ordinary = message.includes("OpenDesign");
    prompts.push(ordinary ? "ordinary" : "draft");
    const choice = ordinary ? quit : draft;
    if (choice === -1) throw Error("closed");
    return choice;
  };
  async function retained(expected) {
    await delay(200);
    assert.deepEqual(prompts.splice(0), expected);
    assert.equal(runtime.getState().quit.phase, "Idle");
    assert.equal(approvals, 0);
    assert.ok(win.isEnabled(), "cancelled quit must restore input");
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('textarea').value"), "draft");
  }
  win.close();
  await retained(["draft"]);
  confirm.click();
  assert.equal(options().confirmQuit, true);
  for ([draft, quit] of [[0, 1], [-1, 1], [1, 0], [1, -1]]) {
    app.quit();
    await retained(draft === 1 ? ["draft", "ordinary"] : ["draft"]);
  }
  win.close();
  await retained(["draft", "ordinary"]);
  draft = 0;
  restarting = true;
  app.quit();
  await retained(["draft"]);
  restarting = false;
  draft = quit = 1;
  app.quit();
  await delay(200);
  assert.deepEqual(prompts.splice(0), ["draft", "ordinary"]);
  assert.equal(approvals, 1);
  assert.equal(runtime.getState().quit.phase, "FlushDrafts");
  console.log("PASS draft first, cancellation and errors retain text, restart skips ordinary consent, both accept");
  // A failed flush returns the same window to the user. Simulate a slow
  // answer on a clean page and require fresh renderer consent, once.
  const attempt = runtime.getState().quit.attempt;
  runtime.dispatch({ type: "QUIT_FLUSH_FAILED", attempt, monotonicNowMs: Math.round(performance.now()) });
  await win.loadURL("data:text/html,<p>clean</p>");
  if (win.webContents.isLoadingMainFrame()) await once(win.webContents, "did-stop-loading");
  const approved = Promise.withResolvers();
  dialog.showMessageBoxSync = (_, { message }) => {
    prompts.push(message.includes("OpenDesign") ? "ordinary" : "draft");
    if (prompts.length === 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5100);
    approved.resolve();
    return 1;
  };
  win.close();
  await approved.promise;
  await delay(350);
  assert.deepEqual(prompts, ["ordinary"]);
  assert.equal(runtime.getState().quit.attempt, attempt + 2);
  assert.equal(approvals, 2);
  console.log("PASS slow ordinary consent refreshes the clean renderer check without repeating the dialog");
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
