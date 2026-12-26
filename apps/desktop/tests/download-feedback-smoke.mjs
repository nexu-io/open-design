// Run with Electron and a fresh OD_SMOKE_ROOT. No network access.
import { app, BrowserWindow, dialog, powerSaveBlocker, session } from "electron";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { downloadPath } from "../dist/native-options.js";
import { attachDownloads } from "../dist/downloads.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.whenReady().then(async () => {
  const profile = session.fromPartition("download-smoke");
  const win = new BrowserWindow({ show: false, webPreferences: { session: profile } });
  await win.loadURL("data:text/html,<html></html>");
  // Substitute only the Studio origin. Chromium owns the blob, bytes and lifecycle.
  win.webContents.getURL = () => "https://open-design.ai/studio/";
  let opaque = true;
  profile.on("will-download", (_, item) => {
    const url = item.getURL();
    assert.ok(url.startsWith("blob:null/"));
    if (!opaque) item.getInitiatorOrigin = () => "https://open-design.ai";
    item.getURL = () => url.replace("blob:null/", "blob:https://open-design.ai/");
  });
  const bars = [], ids = [];
  const set = win.setProgressBar.bind(win);
  win.setProgressBar = (value, options) => { bars.push(value); set(value, options); };
  const start = powerSaveBlocker.start.bind(powerSaveBlocker);
  powerSaveBlocker.start = type => {
    const id = start(type);
    ids.push(id);
    assert.ok(powerSaveBlocker.isStarted(id));
    return id;
  };
  win.isFocused = () => true; // Keep the host's notification center quiet.
  const getPath = app.getPath.bind(app);
  const notices = [];
  dialog.showMessageBox = async (_, options) => { notices.push(options.message); return { response: 0 }; };
  app.getPath = key => {
    if (["downloads", "documents", "home"].includes(key)) throw Error("Missing known folder");
    return getPath(key);
  };
  assert.equal(downloadPath(win, "export.txt"), "export.txt");
  assert.equal(notices.length, 1);
  app.getPath = key => key === "documents" ? process.env.OD_SMOKE_ROOT :
    key === "downloads" ? "" : getPath(key);
  assert.equal(downloadPath(win, "export.txt"), join(process.env.OD_SMOKE_ROOT, "export.txt"));
  assert.equal(notices.length, 1);
  app.getPath = getPath;
  const downloads = attachDownloads(win, []);
  const trigger = () => win.webContents.executeJavaScript(`
    (() => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(["local export"]));
      a.download = "export.txt";
      a.click();
    })();
  `, true);
  const blocked = once(profile, "will-download");
  await trigger();
  const [event] = await blocked;
  assert.ok(event.defaultPrevented);
  assert.deepEqual(ids, []);
  assert.deepEqual(bars, []);
  console.log("PASS Chromium opaque initiator blocked before feedback");
  opaque = false;
  for (const cancel of [false, true]) {
    const path = join(process.env.OD_SMOKE_ROOT, cancel ? "cancel.txt" : "saved.txt");
    const done = Promise.withResolvers();
    profile.once("will-download", (_, item) => {
      assert.equal(downloads.directCount, 1);
      item.setSavePath(path);
      once(item, "done").then(([, state]) => done.resolve(state));
      if (cancel) item.cancel();
    });
    await trigger();
    assert.equal(await done.promise, cancel ? "cancelled" : "completed");
    assert.equal(downloads.directCount, 0);
    if (!cancel) assert.equal(readFileSync(path, "utf8"), "local export");
    assert.equal(ids.length, cancel ? 2 : 1);
    assert.equal(powerSaveBlocker.isStarted(ids.at(-1)), false);
    assert.equal(bars.at(-1), -1);
    console.log("PASS Chromium blob", cancel ? "cancelled" : "completed", "bar cleared, blocker released");
  }
  win.destroy();
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
