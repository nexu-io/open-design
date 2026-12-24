// Run with Electron, a fresh OD_SMOKE_ROOT and a desktop window manager.
import { app, BrowserWindow } from "electron";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createWindowState } from "../dist/window-state.js";

const root = process.env.OD_SMOKE_ROOT;
app.setPath("userData", root);
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const disk = () => JSON.parse(readFileSync(join(root, "window-state.json"), "utf8")).data;
  function open(attach) {
    const win = new BrowserWindow({ show: false });
    attach(win);
    return win;
  }
  const attach = createWindowState(root);
  const first = open(attach);
  first.show();
  await delay(400);
  console.log("default", first.getBounds());
  first.setBounds({ x: 90, y: 80, width: 900, height: 640 });
  await delay(100);
  const normal = first.getBounds();
  assert.equal(normal.width, 900);
  const next = open(attach);
  first.destroy();
  next.show();
  await delay(500);
  console.log("replacement", next.getBounds());
  assert.deepEqual(next.getBounds(), normal);
  const panel = new BrowserWindow({ parent: next, width: 400, height: 300 });
  panel.close();
  next.close();
  assert.deepEqual(disk().bounds, normal);
  for (const mode of ["maximized", "fullscreen"]) {
    const win = open(createWindowState(root));
    win.show();
    await delay(500);
    assert.deepEqual(win.getBounds(), normal);
    if (mode === "maximized") win.maximize();
    else win.setFullScreen(true);
    await delay(1200);
    win.close();
    console.log(mode, disk());
    assert.equal(disk()[mode], true);
    assert.deepEqual(disk().bounds, normal);
    const reopened = open(createWindowState(root));
    reopened.show();
    await delay(1200);
    assert.ok(mode === "maximized" ? reopened.isMaximized() : reopened.isFullScreen());
    if (mode === "maximized") reopened.unmaximize();
    else reopened.setFullScreen(false);
    await delay(1200);
    console.log("restored", reopened.getBounds());
    assert.deepEqual(reopened.getBounds(), normal);
    reopened.close();
  }
  const last = open(createWindowState(root));
  last.show();
  await delay(400);
  const final = { ...normal, x: 140, y: 120 };
  last.setBounds(final);
  await delay(80);
  app.once("before-quit", event => event.preventDefault());
  app.quit();
  assert.deepEqual(disk().bounds, final);
  console.log("quit before debounce", disk().bounds);
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
