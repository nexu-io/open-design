import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { tmpdir } from "node:os";

const fixture = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from 'node:events';
  export const app = new EventEmitter(), dialog = {};
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: fixture, shortCircuit: true } : next(name, context);
  },
});
const { attachLocalAgents } = await import("../dist/agent-connect.js");
hooks.deregister();
const { dialog } = await import(fixture);

function setup(ready = () => true) {
  const state = {
    boot: { safeModeActive: false }, quit: { phase: "Idle" },
    session: { phase: "Active", activeAccountId: "A", hydrationId: 1 },
  };
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isEnabled: () => true, webContents: new EventEmitter(),
  });
  const runtime = { getState: () => state, dataRootDir: tmpdir() };
  return { state, win, attach: () => attachLocalAgents(win, true, runtime, ready) };
}

it("blocks safe mode, draining, disabled windows and pending quits", async () => {
  const f = setup();
  f.state.boot.safeModeActive = true;
  assert.deepEqual(f.attach(), []);
  assert.deepEqual(f.win.eventNames(), []);
  f.state.boot.safeModeActive = false;
  let prompts = 0;
  dialog.showMessageBox = async () => { prompts++; return { response: 0 }; };
  const run = f.attach()[0].click;
  f.state.quit.phase = "FlushDrafts";
  await run();
  f.state.quit.phase = "Idle";
  f.state.session.phase = "Draining";
  await run();
  f.state.session.phase = "Active";
  f.win.isEnabled = () => false;
  await run();
  assert.equal(prompts, 0);
  f.win.emit("closed");
});

it("serializes prompts, defaults to cancel and invalidates stale confirmations", async () => {
  for (const change of [
    f => f.state.session.activeAccountId = "B", f => f.state.session.hydrationId++,
    f => f.win.emit("close"), f => f.win.webContents.emit("did-navigate"), f => f.state.boot.safeModeActive = true,
  ]) {
    const f = setup();
    let prompts = 0;
    dialog.showMessageBox = async (_, options) => {
      assert.equal(options.cancelId, 0);
      assert.equal(options.defaultId, 0);
      assert.ok(options.noLink);
      prompts++;
      change(f);
      return { response: 1 };
    };
    const run = f.attach()[0].click;
    await Promise.all([run(), run()]);
    assert.equal(prompts, 1);
    f.win.emit("closed");
    assert.equal(f.win.webContents.listenerCount("did-navigate"), 0);
  }
});

it("aborts a pending modal when login begins even if Windows disabled its parent", { timeout: 5000 }, async () => {
  let ready = true;
  const f = setup(() => ready);
  const opened = Promise.withResolvers<AbortSignal>();
  dialog.showMessageBox = async (_, { signal }) => {
    f.win.isEnabled = () => false;
    opened.resolve(signal);
    await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    return { response: 0 };
  };
  const pending = f.attach()[0].click();
  const signal = await opened.promise;
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(signal.aborted, false);
  ready = false;
  await pending;
  assert.ok(signal.aborted);
  f.win.emit("closed");
});

it("aborts an open Studio prompt on SPA exit without suppressing the next session window", { timeout: 5000 }, async () => {
  const f = setup();
  let url = "https://open-design.ai/studio/mcp-setup";
  Object.assign(f.win.webContents, { getURL: () => url });
  const opened = Promise.withResolvers<AbortSignal>();
  const done = Promise.withResolvers<void>();
  dialog.showMessageBox = async (_, { signal }) => {
    opened.resolve(signal);
    await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    done.resolve();
    return { response: 0 };
  };
  f.attach();
  f.win.webContents.emit("did-navigate-in-page", {}, url, true);
  const signal = await opened.promise;
  url = "https://open-design.ai/studio/explore";
  f.win.webContents.emit("did-navigate-in-page", {}, url, true);
  assert.ok(signal.aborted);
  await done.promise;
  await new Promise(resolve => setImmediate(resolve));
  f.win.emit("closed");
  const next = Promise.withResolvers<void>();
  dialog.showMessageBox = async () => { next.resolve(); return { response: 1 }; };
  f.attach();
  url = "https://open-design.ai/studio/settings/mcp";
  f.win.webContents.emit("did-navigate-in-page", {}, url, true);
  await next.promise;
  f.win.emit("closed");
});
