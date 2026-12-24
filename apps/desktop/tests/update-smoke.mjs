// Real Electron, Chromium profile, reducer and WAL. Substitute the OS installer and dialog choices.
import { app, BrowserWindow, dialog } from "electron";
import { EventEmitter } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachQuit } from "../dist/quit.js";
import { attachUpdater, checkForUpdate } from "../dist/updater.js";
import { loopback } from "./update-source.mjs";

const root = process.env.OD_SMOKE_ROOT;
app.setPath("userData", root);
const marker = join(root, "installed");
const old = "1.0.0-beta.9", next = "1.0.0-beta.10";
const draft = { draftId: "editor", revision: 1, payloadJson: '"saved text"', updatedAtMs: 1234 };
app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(root);
  if (process.argv.includes("--restart")) {
    assert.equal(await readFile(marker, "utf8"), next);
    assert.deepEqual(runtime.shellStore.getDraft("editor"), draft);
    console.log("PASS restart", next, "SQLite draft restored");
    runtime.shutdown();
    return app.exit(0);
  }
  const win = new BrowserWindow({ show: false });
  const child = new EventEmitter();
  let stopped = false, disposed = false, installed = false, prompts = 0, decisions = 0;
  Object.assign(child, { pid: 2147483647, kill() { stopped = true; child.emit("exit"); } });
  runtime.appScope.addCleanup(() => { disposed = true; });
  const quit = attachQuit(win, runtime, { closing: false, children: new Set([child]) });
  const listeners = win.listenerCount("ready-to-show");
  attachUpdater(win, runtime, quit);
  assert.equal(win.listenerCount("ready-to-show"), listeners);
  const view = win.webContents;
  await view.loadURL("data:text/html,<textarea></textarea>");
  await view.executeJavaScript("document.querySelector('textarea').focus()");
  await view.insertText("unsent text");
  runtime.shellStore.saveDraft(draft);
  const feed = await loopback(Buffer.from(next), next);
  const target = { platform: "darwin", arch: process.arch, version: old };
  const check = () => checkForUpdate(win, runtime, quit, feed.source, target, async staged => {
    assert.equal(await readFile(staged.file, "utf8"), next);
    return {
      discard: staged.dispose,
      async install() {
        assert.ok(win.isDestroyed() && stopped && disposed);
        assert.equal(runtime.getState().quit.phase, "Terminated");
        assert.equal(runtime.getState().quit.reason, "auto-update");
        await writeFile(marker, next, { flag: "wx" });
        await staged.dispose();
        installed = true;
      },
    };
  });
  dialog.showMessageBox = async () => ({ response: decisions++ === 0 ? 0 : 1 });
  dialog.showMessageBoxSync = () => { prompts++; return 0; };
  dialog.showErrorBox = () => app.exit(1);
  const state = runtime.getState();
  for (const blocked of [
    { ...runtime, getState: () => ({ ...state, boot: { ...state.boot, safeModeActive: true } }) },
    { ...runtime, policy: { ...runtime.policy, disableAutoUpdates: true } },
  ]) {
    await checkForUpdate(win, blocked, quit, feed.source, target, () => assert.fail("blocked"));
  }
  assert.equal(feed.requests(), 0);
  console.log("PASS safe mode and managed disable issued zero requests");
  await check();
  assert.equal(decisions, 1);
  assert.equal(prompts, 0);
  await check();
  assert.equal(prompts, 1);
  assert.equal(runtime.getState().quit.pendingUpdateInstall, false);
  assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "unsent text");
  assert.ok(!installed && !stopped);
  console.log("PASS Later and unsent veto retain editor and old version");
  await view.executeJavaScript("document.querySelector('textarea').value = ''");
  const checkpoint = runtime.shellStore.checkpointWal.bind(runtime.shellStore);
  runtime.shellStore.checkpointWal = () => { throw Error("disk full"); };
  await check();
  assert.equal(prompts, 2);
  assert.equal(runtime.getState().quit.phase, "Idle");
  assert.ok(!installed && !stopped && !win.isDestroyed());
  console.log("PASS WAL failure cancels installation");
  runtime.shellStore.checkpointWal = checkpoint;
  app.once("quit", () => {
    assert.ok(installed);
    console.log("PASS Electron", process.versions.electron, old, "->", next, "after stop and disposal");
  });
  await check();
  feed.close();
}).catch(error => { console.error(error); app.exit(1); });
