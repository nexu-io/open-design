// One long-lived main process. Keep an edited owner alive while recycling siblings.
import { app, BrowserWindow, dialog, powerMonitor } from "electron";
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { bootstrapDesktopShell } from "../../../dist/main.js";
import { guardClose, confirmLeave } from "../../../dist/close.js";
import { scheduleUpdates } from "../../../dist/update-schedule.js";

const { OD_SMOKE_ROOT: root, CHAOS_SAMPLES: log, CHAOS_SECONDS, CHAOS_SEED } = process.env;
assert.ok(root && log && Number(CHAOS_SECONDS) > 0);
app.setPath("userData", root);
app.on("window-all-closed", () => {});
dialog.showMessageBoxSync = () => 0;
let seed = +CHAOS_SEED;
const random = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n);
const read = w => w.webContents.executeJavaScript("document.querySelector('textarea').value");
const listeners = obj => obj.eventNames().reduce((n, e) => n + obj.listenerCount(e), 0);
async function run() {
  await app.whenReady();
  const runtime = bootstrapDesktopShell(root);
  const create = async () => {
    const w = new BrowserWindow({ show: false });
    guardClose(w, runtime, () => assert.fail("unexpected discard"));
    scheduleUpdates(w, async () => {}, false);
    await w.loadURL("data:text/html,<textarea autofocus></textarea>");
    await w.webContents.executeJavaScript("document.querySelector('textarea').focus()");
    return w;
  };
  const owner = await create();
  await owner.webContents.insertText("keep");
  const start = performance.now();
  let cycles = 0, next = 0, baseline;
  function sample() {
    const resources = process.getActiveResourcesInfo();
    const row = { ms: Math.round(performance.now() - start), cycles, ...process.memoryUsage(),
      handles: resources.length, timers: resources.filter(k => k === "Timeout").length,
      listeners: listeners(app) + listeners(powerMonitor) + listeners(owner.webContents),
      windows: BrowserWindow.getAllWindows().length, processes: app.getAppMetrics().length };
    appendFileSync(log, JSON.stringify(row) + "\n");
    baseline ??= row;
    assert.equal(row.windows, 1);
    assert.ok(row.listeners <= baseline.listeners + 2 && row.timers <= baseline.timers + 5);
    assert.ok(row.handles <= baseline.handles + 12 && row.heapUsed <= baseline.heapUsed + 128 * 1024 ** 2);
  }
  do {
    const w = await create();
    const value = "sibling-" + cycles;
    await w.webContents.insertText(value);
    for (let i = 0; i < 3; i++) {
      await sleep(random(80));
      if (random(3) === 0) { powerMonitor.emit("suspend"); powerMonitor.emit("resume"); }
      assert.equal(await confirmLeave(random(2) ? w : owner), "cancel");
      assert.equal(await read(owner), "keep");
      assert.equal(await read(w), value);
    }
    await w.webContents.executeJavaScript("document.querySelector('textarea').value = ''");
    assert.equal(await confirmLeave(w), "allow");
    w.destroy();
    await sleep(90 + random(250));
    cycles++;
    if (performance.now() >= next) { sample(); next = performance.now() + 30000; }
  } while (performance.now() - start < +CHAOS_SECONDS * 1000);
  sample();
  owner.destroy();
  assert.equal(runtime.shutdown(), "complete");
  assert.equal(BrowserWindow.getAllWindows().length, 0);
  console.log("PASS soak", cycles);
  app.exit(0);
}
run().catch(e => { console.error(e); app.exit(1); });
