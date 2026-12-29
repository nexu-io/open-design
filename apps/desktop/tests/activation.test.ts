import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { activationRequest } from "@open-design/desktop-adapters";

const electron = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export const app = new EventEmitter();
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: electron, shortCircuit: true } : next(name, context);
  },
});
const { app } = await import(electron);
const { attachLinks } = await import("../dist/deep-links.js");
hooks.deregister();
const scheme = "opendesign-next";
const open = scheme + "://open";

it("compares a single raw activation without URL normalization or flag stripping", () => {
  for (const name of [scheme, scheme + "-test"]) {
    const url = name + "://open";
    assert.equal(activationRequest([], name), "plain");
    for (const args of [[url], ["--", url], [url + "/"]]) assert.equal(activationRequest(args, name), "open");
    for (const args of [["--"], ["--", "--", url], ["--inspect", url], [url, url], [url, ""],
      [url + "/project"], [url + "?"], [url + "#"], [url + ":80"], [url + "/.."], [url + "\n"],
      [name + "://%6fpen"], [name + "://user@open"], [name + "://OPEN"], ["od://studio/project/p"],
      ["opendesign://open"], ["openmotion://open"], [name === scheme ? scheme + "-test://open" : open]]) {
      assert.equal(activationRequest(args, name), "reject");
    }
  }
  assert.equal(activationRequest(["od://open"], "od"), "reject");
});

it("coalesces cold requests, ignores invalid launches and never replays across a switch or quit", t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.after(() => app.removeAllListeners());
  const state = { boot: { safeModeActive: false }, quit: { phase: "Idle" }, session: { phase: "Active" } };
  const calls: string[] = [];
  const bind = attachLinks(true, scheme);
  const send = url => app.emit("open-url", { preventDefault() {} }, url);
  const second = (...args) => app.emit("second-instance", {}, ["desktop", ...args]);
  const create = () => {
    const win = Object.assign(new EventEmitter(), {
      isDestroyed: () => false, isEnabled: () => true, isMinimized: () => true,
      restore: () => calls.push("restore"), show: () => calls.push("show"), focus: () => calls.push("focus"),
      webContents: new EventEmitter(), loadURL: assert.fail,
    });
    bind({ getState: () => state }, win, () => true);
    return win;
  };
  send(open);
  const first = create();
  second(open);
  assert.deepEqual(calls, []);
  first.emit("ready-to-show");
  send(open);
  assert.deepEqual(calls.splice(0), ["restore", "show", "focus"]);
  now += 1001;
  send(open);
  assert.deepEqual(calls, []);
  first.webContents.emit("before-input-event", {}, { type: "keyDown" });
  second("od://studio/project/test");
  second(open, "--extra");
  app.emit("second-instance", {}, ["desktop"], "", { activation: "reject" });
  send(open + "?project=1");
  state.boot.safeModeActive = true;
  send(open);
  state.boot.safeModeActive = false;
  state.quit.phase = "BeforeUnload";
  send(open);
  state.quit.phase = "Idle";
  state.session.phase = "Draining";
  send(open);
  first.emit("closed");
  const next = create();
  send(open);
  state.session.phase = "Active";
  next.emit("ready-to-show");
  assert.deepEqual(calls, []);
  second("--", open);
  assert.deepEqual(calls.splice(0), ["restore", "show", "focus"]);
  now += 1001;
  send(open);
  assert.deepEqual(calls, []);
  next.webContents.emit("before-mouse-event", {}, { type: "mouseDown" });
  send(open);
  assert.deepEqual(calls.splice(0), ["restore", "show", "focus"]);
  second();
  assert.deepEqual(calls, ["restore", "show", "focus"]);
});

for (const scenario of ["safe mode", "browser sign-in"]) {
  it(`restores a minimized window on plain relaunch but ignores links during ${scenario}`, t => {
    t.after(() => app.removeAllListeners());
    const state = { boot: { safeModeActive: scenario === "safe mode" }, quit: { phase: "Idle" },
      session: { phase: "SignedOut" } };
    const calls: string[] = [];
    let destroyed = false;
    const win = Object.assign(new EventEmitter(), {
      isDestroyed: () => destroyed, isEnabled: () => true, isMinimized: () => true,
      restore: () => calls.push("restore"), show: () => calls.push("show"), focus: () => calls.push("focus"),
      webContents: new EventEmitter(), loadURL: assert.fail,
    });
    const bind = attachLinks(false, scheme);
    const launch = (activation: "open" | "plain") => app.emit("second-instance", {}, ["desktop"], "", { activation });
    // A relaunch before the first window binds must retain its original kind.
    launch("plain");
    launch("open");
    bind({ getState: () => state }, win, () => scenario !== "browser sign-in");
    win.emit("ready-to-show");
    assert.deepEqual(calls.splice(0), ["restore", "show", "focus"]);
    launch("open");
    app.emit("open-url", { preventDefault() {} }, open);
    assert.deepEqual(calls, []);
    launch("plain");
    assert.deepEqual(calls.splice(0), ["restore", "show", "focus"]);
    state.quit.phase = "BeforeUnload";
    launch("plain");
    state.quit.phase = "Idle";
    destroyed = true;
    launch("plain");
    assert.deepEqual(calls, []);
  });
}

it("keeps valid cold and pending protocol opens out of the startup gate", t => {
  t.after(() => app.removeAllListeners());
  const cold = new AbortController();
  attachLinks(true, scheme, () => cold.abort());
  assert.ok(cold.signal.aborted);
  const waiting = new AbortController();
  attachLinks(false, scheme, () => waiting.abort());
  app.emit("open-url", { preventDefault() {} }, open + "?invalid");
  assert.ok(!waiting.signal.aborted);
  app.emit("second-instance", {}, ["desktop", open]);
  assert.ok(waiting.signal.aborted);
});

it("raises a Windows browser login return and flashes only until focused", async t => {
  const { revealEditor } = await import("../dist/editor-visibility.js");
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  t.after(() => Object.defineProperty(process, "platform", platform));
  const calls: string[] = [];
  let focused = false;
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isAlwaysOnTop: () => false,
    setAlwaysOnTop: (on: boolean) => calls.push(on ? "pin" : "unpin"),
    isMinimized: () => true, restore: () => calls.push("restore"), show: () => calls.push("show"),
    moveTop: () => calls.push("raise"), focus: () => calls.push("focus"), isFocused: () => focused,
    flashFrame: (on: boolean) => calls.push(on ? "flash" : "stop"),
  });
  revealEditor(win, "login");
  assert.deepEqual(calls, ["restore", "pin", "show", "raise", "focus", "unpin", "flash"]);
  focused = true;
  win.emit("focus");
  assert.equal(calls.at(-1), "stop");
  calls.length = 0;
  revealEditor(win, "login");
  assert.deepEqual(calls, ["restore", "pin", "show", "raise", "focus", "unpin"]);

  calls.length = 0;
  revealEditor({ ...win, isAlwaysOnTop: () => true }, "login");
  assert.deepEqual(calls, ["restore", "show", "raise", "focus"]);

  calls.length = 0;
  revealEditor(win);
  assert.deepEqual(calls, ["restore", "show", "focus"]);

  calls.length = 0;
  let closed = false;
  revealEditor({
    ...win, focus() { closed = true; }, isDestroyed: () => closed,
    isFocused() { assert.fail("queried a destroyed window"); },
  }, "login");
  assert.deepEqual(calls, ["restore", "pin", "show", "raise"]);

  calls.length = 0;
  const failing = { ...win, focus() { throw new Error("focus failed"); } };
  assert.throws(() => revealEditor(failing, "login"), /focus failed/);
  assert.deepEqual(calls, ["restore", "pin", "show", "raise", "unpin"]);
});
