// Run with Electron, a fresh OD_SMOKE_ROOT and a desktop window manager.
import { app, BrowserWindow } from "electron";
import { once } from "node:events";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createWindowState } from "../dist/window-state.js";

const root = process.env.OD_SMOKE_ROOT;
app.setPath("userData", root);
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const mac = process.platform === "darwin";
  const transition = async (win, event, action, settle = 1200) => {
    console.log("waiting for", event);
    const done = mac && once(win, event, { signal: AbortSignal.timeout(9000) });
    action();
    if (done) {
      await done;
      // AppKit may still be moving the window between Spaces after the event.
      if (event.includes("full-screen")) await delay(500);
    }
    else await delay(settle);
  };
  const disk = () => JSON.parse(readFileSync(join(root, "window-state.json"), "utf8")).data;
  function open(attach) {
    const win = new BrowserWindow({ show: false });
    attach(win);
    return win;
  }
  writeFileSync(join(root, "window-state.json"), "{");
  const attach = createWindowState(root);
  const first = open(attach);
  first.show();
  await delay(400);
  console.log("default", first.getBounds());
  const frame = { x: 90, y: 80, width: mac ? 800 : 900, height: mac ? 530 : 540 };
  first.setBounds(frame);
  await delay(100);
  const normal = first.getBounds();
  assert.equal(normal.width, frame.width);
  if (mac) assert.deepEqual(normal, frame);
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
    const zoom = mode === "maximized";
    const event = zoom ? "maximize" : "enter-full-screen";
    await transition(win, event, () => zoom ? win.maximize() : win.setFullScreen(true));
    win.close();
    console.log(mode, disk());
    assert.equal(disk()[mode], true);
    assert.deepEqual(disk().bounds, normal);
    const reopened = open(createWindowState(root));
    await transition(reopened, event, () => reopened.show());
    assert.ok(mode === "maximized" ? reopened.isMaximized() : reopened.isFullScreen());
    await transition(reopened, zoom ? "unmaximize" : "leave-full-screen",
      () => zoom ? reopened.unmaximize() : reopened.setFullScreen(false));
    console.log("restored", reopened.getBounds());
    assert.deepEqual(reopened.getBounds(), normal);
    reopened.close();
  }
  const stacked = open(createWindowState(root));
  stacked.show();
  await delay(400);
  await transition(stacked, "maximize", () => stacked.maximize(), 150);
  await transition(stacked, "enter-full-screen", () => stacked.setFullScreen(true));
  stacked.close();
  assert.deepEqual(disk(), { bounds: normal, maximized: true, fullscreen: true });
  const zoomed = open(createWindowState(root));
  await transition(zoomed, "enter-full-screen", () => zoomed.show());
  assert.ok(zoomed.isFullScreen());
  await transition(zoomed, "leave-full-screen", () => zoomed.setFullScreen(false));
  if (mac && !zoomed.isMaximized()) await once(zoomed, "maximize", { signal: AbortSignal.timeout(3000) });
  assert.ok(zoomed.isMaximized());
  await transition(zoomed, "unmaximize", () => zoomed.unmaximize(), 600);
  console.log("stacked restore", zoomed.getBounds());
  assert.deepEqual(zoomed.getBounds(), normal);
  zoomed.close();
  const last = open(createWindowState(root));
  last.show();
  await delay(400);
  const final = { ...normal, x: 105, y: 105 };
  last.setBounds(final);
  await delay(80);
  app.once("before-quit", event => event.preventDefault());
  app.quit();
  assert.deepEqual(disk().bounds, final);
  console.log("PASS quit before debounce", disk().bounds);
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
