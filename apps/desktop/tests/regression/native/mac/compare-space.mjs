// Run both product revisions against the same AppKit settings and Electron binary.
import { app, BrowserWindow, screen } from "electron";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdirSync, readFileSync } from "node:fs";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

const { OD_DIST, OD_SAMPLE } = process.env;
const root = resolve(process.env.RUNNER_TEMP, OD_SAMPLE);
mkdirSync(root);
app.setPath("userData", root);
app.on("window-all-closed", () => {});
const state = OD_DIST ? await import(pathToFileURL(join(OD_DIST, "window-state.js"))) : null;
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 740, height: 495 });
  state?.createWindowState(root)(win);
  win.show();
  await win.loadURL("data:text/html,<textarea>preserve</textarea>");
  await delay(900);
  if (win.isMaximized()) win.unmaximize();
  await delay(500);
  win.setBounds({ x:40, y:65, width:740, height:495 });
  await delay(900);
  const trace = label => console.log(label, JSON.stringify({ frame:win.getBounds(), zoom:win.isMaximized(), full:win.isFullScreen(),
    saved: state ? JSON.parse(readFileSync(join(root, "window-state.json"))).data : null }));
  trace("initial");
  assert.equal(win.getBounds().width,740);
  assert(!win.isMaximized());
  for (const event of ["maximize","unmaximize","enter-full-screen","leave-full-screen"])
    win.on(event, () => trace(event));
  for (const full of [true,false]) {
    const done = once(win, full ? "enter-full-screen" : "leave-full-screen", {signal:AbortSignal.timeout(12000)});
    win.setFullScreen(full);
    await done;
    await delay(full ? 700 : 1500);
    trace(full ? "entered" : "restored");
    assert.equal(win.isFullScreen(),full);
    if (full) assert.equal(win.getBounds().width, screen.getPrimaryDisplay().bounds.width);
  }
  assert.equal(await win.webContents.executeJavaScript("document.querySelector('textarea').value"),"preserve");
  assert.equal(win.getBounds().width,740);
  assert.equal(win.getBounds().height,495);
  assert(!win.isMaximized());
  console.log("PASS " + OD_SAMPLE);
  app.exit(0);
}).catch(e => { console.error(e.name, e.code, e.actual, e.expected); app.exit(1); });
