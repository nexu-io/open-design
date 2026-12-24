import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const native = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export const app = new EventEmitter(), screen = new EventEmitter(), powerMonitor = new EventEmitter();
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: native, shortCircuit: true } : next(name, context);
  },
});
const { app, screen, powerMonitor } = await import(native);
const { createWindowState } = await import("../dist/window-state.js");
hooks.deregister();

const primary = { x: 0, y: 24, width: 1440, height: 900 };
const center = { x: 120, y: 74, width: 1200, height: 800 };
const external = { x: -2560, y: 0, width: 2560, height: 1440 };
const large = { x: -2400, y: 80, width: 1920, height: 1100 };

function fixture() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "window-state-")));
  const path = join(root, "window-state.json");
  const attach = createWindowState(root);
  const areas = [primary, external];
  screen.getPrimaryDisplay = () => ({ workArea: areas[0] });
  screen.getAllDisplays = () => areas.map(workArea => ({ workArea }));
  function open() {
    const win = Object.assign(new EventEmitter(), {
      bounds: center, max: false, full: false,
      setBounds: (bounds: typeof center) => { win.bounds = bounds; },
      getBounds: () => win.bounds, getNormalBounds: () => win.bounds,
      isFullScreen: () => win.full, isMaximized: () => win.max,
      isMinimized: () => false, isDestroyed: () => false,
      maximize() { win.max = true; },
      setFullScreen(value: boolean) { win.full = value; },
    });
    attach(win);
    win.emit("show");
    return win;
  }
  const disk = () => JSON.parse(readFileSync(path, "utf8")).data;
  return { open, areas, disk, path };
}

it("centers invalid or unavailable frames and fits a small primary work area", () => {
  const { open, areas, path } = fixture();
  for (const bounds of [null, { ...center, x: 4000 }, { ...center, y: 0 }, { ...center, width: 320 },
    { ...center, height: 20 }, { ...center, width: 1800 }, { ...center, x: "10" }]) {
    writeFileSync(path, bounds ? JSON.stringify({ minReaderVersion: 1, writerVersion: 1,
      data: { bounds, maximized: true, fullscreen: true } }) : "{");
    const win = open();
    assert.deepEqual(win.bounds, center);
    assert.equal(win.max || win.full, false);
    win.emit("closed");
  }
  areas[0] = { ...primary, width: 1024, height: 700 };
  const small = open();
  assert.deepEqual(small.bounds, areas[0]);
  small.emit("closed");
});

it("keeps a large negative-coordinate display, then repairs unplug and scaling changes", () => {
  const { open, areas, disk } = fixture();
  const first = open();
  first.bounds = large;
  first.emit("close");
  first.emit("closed");
  assert.deepEqual(disk().bounds, large);
  const win = open();
  assert.deepEqual(win.bounds, large);
  areas.pop();
  screen.emit("display-removed");
  assert.deepEqual(win.bounds, center);
  win.max = true;
  areas[0] = { ...primary, width: 980, height: 600 };
  screen.emit("display-metrics-changed");
  win.max = false;
  win.emit("unmaximize");
  assert.deepEqual(win.bounds, areas[0]);
  win.emit("closed");
  assert.equal(screen.listenerCount("display-removed"), 0);
  assert.equal(app.listenerCount("before-quit"), 0);
  assert.equal(powerMonitor.listenerCount("shutdown"), 0);
});

it("hands off live geometry before debounce and never lets a retired window overwrite it", async () => {
  const { open, disk, path } = fixture();
  const old = open();
  old.bounds = large;
  old.emit("move");
  const next = open();
  assert.deepEqual(next.bounds, large);
  old.emit("closed");
  next.bounds = { ...large, x: -2300 };
  next.emit("move");
  next.emit("resize");
  assert.equal(existsSync(path), false);
  await delay(400);
  assert.deepEqual(disk().bounds, next.bounds);
  next.bounds = center;
  next.emit("move");
  app.emit("before-quit");
  assert.deepEqual(disk().bounds, center);
  next.emit("closed");
});

it("retains normal bounds when native fullscreen and maximized frames replace them", () => {
  const { open, disk } = fixture();
  const win = open();
  win.max = true;
  win.bounds = primary;
  win.emit("maximize");
  powerMonitor.emit("shutdown");
  assert.deepEqual(disk(), { bounds: center, maximized: true, fullscreen: false });
  win.full = true;
  win.emit("query-session-end");
  win.emit("closed");
  const next = open();
  assert.deepEqual(next.bounds, center);
  assert.ok(next.max && next.full);
  next.emit("closed");
});
