import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempDisposableSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, it } from "node:test";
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
  const dir = mkdtempDisposableSync(join(tmpdir(), "window-state-"));
  after(() => dir.remove());
  const root = realpathSync.native(dir.path);
  const path = join(root, "window-state.json");
  const attach = createWindowState(root);
  const areas = [primary, external];
  screen.getPrimaryDisplay = () => ({ workArea: areas[0] });
  screen.getAllDisplays = () => areas.map(workArea => ({ workArea }));
  screen.getDisplayMatching = (frame: typeof center) => ({ workArea: frame.x < 0 ? external : primary });
  function open(opener?: Electron.BrowserWindow) {
    const win = Object.assign(new EventEmitter(), {
      bounds: center, max: false, full: false, minimized: false,
      setBounds: (bounds: typeof center) => { win.bounds = bounds; },
      getBounds: () => win.bounds, getNormalBounds: () => win.bounds,
      isFullScreen: () => win.full, isMaximized: () => win.max,
      isMinimized: () => win.minimized, isDestroyed: () => false,
      maximize() { win.max = true; win.emit("maximize"); },
      setFullScreen(value: boolean) { win.full = value; win.emit(value ? "enter-full-screen" : "leave-full-screen"); },
    });
    attach(win, opener);
    win.emit("show");
    return win;
  }
  const disk = () => JSON.parse(readFileSync(path, "utf8")).data;
  return { open, areas, disk, path };
}

it("offsets a new window from its opener and reverses at the work area edge", t => {
  const { open } = fixture();
  const first = open();
  t.after(() => { first.emit("closed"); });
  const second = open(first);
  t.after(() => { second.emit("closed"); });
  assert.deepEqual(second.bounds, { ...center, x: 152, y: 106 });
  first.bounds = { ...large, x: -1920, y: 340 };
  const third = open(first);
  t.after(() => { third.emit("closed"); });
  assert.deepEqual(third.bounds, { ...large, x: -1952, y: 308 });
});

it("opens a visible normal window over a maximized or fullscreen opener", t => {
  const { open } = fixture();
  const first = open();
  t.after(() => { first.emit("closed"); });
  first.bounds = external;
  for (const mode of ["max", "full"] as const) {
    first[mode] = true;
    const next = open(first);
    t.after(() => { next.emit("closed"); });
    assert.equal(next.max || next.full, false);
    assert.ok(next.bounds.x > external.x && next.bounds.y > external.y);
    assert.ok(next.bounds.x + next.bounds.width <= 0 && next.bounds.y + next.bounds.height <= external.height);
    first[mode] = false;
    first.emit("focus");
  }
});

it("centers invalid or unavailable frames and fits a small primary work area", () => {
  const { open, areas, path } = fixture();
  for (const bounds of [null, { ...center, x: 4000 }, { ...center, y: 0 }, { ...center, width: 320 },
    { ...center, height: 20 }, { ...center, x: "10" }]) {
    writeFileSync(path, bounds ? JSON.stringify({ minReaderVersion: 1, writerVersion: 1,
      data: { bounds, maximized: false, fullscreen: false } }) : "{");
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

it("retains normal bounds when native fullscreen and maximized frames replace them", async () => {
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
  assert.ok(next.full && !next.max);
  // The native flags can change before the Space transition completes.
  next.full = false;
  next.emit("unmaximize");
  next.emit("leave-full-screen");
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(next.max);
  assert.deepEqual(next.bounds, center);
  next.emit("closed");
});

const normal = { x: 90, y: 80, width: 900, height: 640 };

it("backs up truncated, empty, headerless and invalid preferences on the next save", () => {
  const { open, path, disk } = fixture();
  for (const raw of ["{", "", "null", "{}", '{"minReaderVersion":1,"writerVersion":1,"data":{}}']) {
    writeFileSync(path, raw);
    const win = open();
    assert.deepEqual(win.bounds, center);
    win.bounds = normal;
    win.emit("close");
    win.emit("closed");
    assert.deepEqual(disk().bounds, normal);
    assert.ok(readdirSync(dirname(path)).some(name =>
      name.startsWith("window-state.json.corrupt-") && readFileSync(join(dirname(path), name), "utf8") === raw));
    const reopened = open();
    assert.deepEqual(reopened.bounds, normal);
    reopened.emit("closed");
  }
});

it("leaves future versions and symlinks untouched during recovery", () => {
  const { open, path } = fixture();
  for (const raw of ['{"minReaderVersion":2,"writerVersion":2}', '{"minReaderVersion":2}']) {
    writeFileSync(path, raw);
    const win = open();
    win.emit("close");
    win.emit("closed");
    assert.equal(readFileSync(path, "utf8"), raw);
  }
  const link = fixture();
  writeFileSync(path, "{");
  symlinkSync(path, link.path);
  const win = link.open();
  win.emit("close");
  win.emit("closed");
  assert.equal(realpathSync.native(link.path), path);
  assert.equal(readFileSync(path, "utf8"), "{");
});

it("keeps snapped, slightly overhanging and spanning frames through work area changes", () => {
  const { open, areas } = fixture();
  for (const frame of [
    { x: -7, y: 24, width: 974, height: 907 },
    { ...center, x: 241 },
    { x: -540, y: 80, width: 1200, height: 800 },
    { x: 40, y: 24, width: 1360, height: 900 },
  ]) {
    const first = open();
    first.bounds = frame;
    first.emit("close");
    first.emit("closed");
    const win = open();
    assert.deepEqual(win.bounds, frame);
    areas[0] = { ...primary, height: 896 };
    screen.emit("display-metrics-changed");
    assert.deepEqual(win.bounds, frame);
    win.emit("closed");
    areas[0] = primary;
  }
});

it("clamps oversize frames on a reachable screen and respects platform minimum width", () => {
  const { open } = fixture();
  const win = open();
  win.bounds = { ...center, width: 1800 };
  screen.emit("display-metrics-changed");
  assert.deepEqual(win.bounds, { ...center, width: primary.width, x: primary.x });
  win.bounds = { ...normal, width: 600 };
  screen.emit("display-metrics-changed");
  assert.deepEqual(win.bounds, process.platform === "darwin" ? center : { ...normal, width: 600 });
  win.emit("closed");
});

it("samples geometry immediately before minimize, maximize and nested fullscreen", () => {
  const { open, disk } = fixture();
  const win = open();
  win.bounds = normal;
  win.emit("move");
  win.minimized = true;
  win.bounds = primary;
  win.emit("close");
  assert.deepEqual(disk().bounds, normal);
  win.minimized = false;
  win.bounds = large;
  win.emit("resize");
  win.bounds = external;
  win.maximize();
  win.getNormalBounds = () => external;
  win.bounds = { ...external, height: external.height + 24 };
  win.setFullScreen(true);
  win.emit("close");
  assert.deepEqual(disk(), { bounds: large, maximized: true, fullscreen: true });
  win.emit("closed");
});

it("rechecks the normal frame on unplug for both account handoff and cold restore", () => {
  for (const handoff of [true, false]) {
    for (const mode of ["maximized", "fullscreen", "minimized"]) {
      const { open, areas, disk } = fixture();
      const win = open();
      win.bounds = large;
      win.emit("move");
      if (mode === "maximized") win.maximize();
      if (mode === "fullscreen") win.setFullScreen(true);
      if (mode === "minimized") win.minimized = true;
      win.emit("close");
      assert.deepEqual(disk().bounds, large);
      areas.pop();
      screen.emit("display-removed");
      if (!handoff) win.emit("closed");
      const next = open();
      if (handoff) win.emit("closed");
      assert.equal(next.max, mode === "maximized");
      assert.equal(next.full, mode === "fullscreen");
      next.max = false;
      next.emit("unmaximize");
      next.setFullScreen(false);
      assert.deepEqual(next.bounds, center);
      next.emit("closed");
    }
  }
});

it("corrects a small Linux decoration offset only on the first return to normal bounds", async () => {
  const { open } = fixture();
  const first = open();
  first.bounds = normal;
  first.emit("move");
  first.maximize();
  first.setFullScreen(true);
  first.emit("close");
  first.emit("closed");
  const restored = open();
  restored.setFullScreen(false);
  await delay(80);
  assert.ok(restored.max);
  const shifted = { ...normal, x: normal.x + 1, y: normal.y + 18 };
  restored.max = false;
  restored.emit("unmaximize");
  restored.bounds = shifted;
  restored.emit("move");
  await delay(80);
  assert.deepEqual(restored.bounds, process.platform === "linux" ? normal : shifted);
  restored.bounds = shifted;
  restored.emit("move");
  await delay(80);
  assert.deepEqual(restored.bounds, shifted);
  restored.emit("closed");
});
