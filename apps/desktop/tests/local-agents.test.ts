import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { endpoint } from "@open-design/desktop-adapters";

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

function setup(ready = () => true, attach = attachLocalAgents) {
  const state = {
    boot: { safeModeActive: false }, quit: { phase: "Idle" },
    session: { phase: "Active", activeAccountId: "A", hydrationId: 1 },
  };
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isEnabled: () => true, webContents: new EventEmitter(),
  });
  const runtime = { getState: () => state, dataRootDir: tmpdir() };
  return { state, win, attach: () => attach(win, true, runtime, ready) };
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

it("ignores disabled parents only after confirmation and still stops on account change or quit", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const cli = "data:text/javascript," + encodeURIComponent(`
    import { dialog } from "${fixture}";
    export * from "${import.meta.resolve("@open-design/desktop-adapters")}";
    export const findAgent = agent => agent === "codex" ? { agent } : undefined;
    export const invocation = (_, key) => [key];
    export const runAgent = (_, home, cwd, key, signal) => dialog.run(key, signal);
    export const agentPaths = () => ({ home: dialog.root, codex: dialog.root + "/config.toml" });
    export const recoveryWarning = () => undefined;
  `);
  const loader = registerHooks({
    resolve(name, context, next) {
      if (name === "electron") return { url: fixture, shortCircuit: true };
      if (name === "@open-design/desktop-adapters") return { url: cli, shortCircuit: true };
      return next(name, context);
    },
  });
  const agents = await import("../dist/agent-connect.js?modal").finally(() => loader.deregister());
  dialog.root = mkdtempSync(join(tmpdir(), "agent-modal-"));
  for (const stage of ["check", "add", "login", "remove", "account", "quit", "close", "safe mode"]) {
    const f = setup(undefined, agents.attachLocalAgents);
    const started = Promise.withResolvers<AbortSignal>();
    const finish = Promise.withResolvers<void>();
    let command;
    let connected = stage === "login" || stage === "remove";
    let result;
    dialog.showMessageBox = async (_, options) => {
      if (options.buttons.length === 1) result = options.detail;
      return { response: stage === "remove" && options.buttons.length === 3 ? 2 : 1 };
    };
    dialog.run = async (key, signal) => {
      if (key === "get") return connected
        ? JSON.stringify({ name: "opendesign", transport: { type: "streamable_http", url: endpoint } }) : "";
      if (key === "version" && stage !== "check") return "1.0.0";
      if (key === "help") return "login";
      if (key === "add") connected = true;
      if (key === "remove" && stage !== "remove") {
        connected = false; // Compensating remove after an interrupted add.
        return "";
      }
      command = key;
      started.resolve(signal);
      await finish.promise;
      signal.throwIfAborted();
      if (key === "remove") connected = false;
      return "";
    };
    const pending = f.attach()[0].click();
    try {
      const signal = await Promise.race([started.promise, pending.then(() => assert.fail("command did not start"))]);
      assert.equal(command, stage === "check" ? "version" : ["login", "remove"].includes(stage) ? stage : "add");
      f.win.isEnabled = () => false;
      t.mock.timers.tick(100);
      assert.equal(signal.aborted, stage === "check", stage);
      if (stage === "account") f.state.session.activeAccountId = "B";
      if (stage === "quit") f.state.quit.phase = "FlushDrafts";
      if (stage === "close") f.win.emit("close");
      if (stage === "safe mode") f.state.boot.safeModeActive = true;
      t.mock.timers.tick(100);
      const success = ["add", "login", "remove"].includes(stage);
      assert.equal(signal.aborted, !success, stage);
      f.win.isEnabled = () => true;
      finish.resolve();
      await pending;
      assert.equal(connected, stage === "add" || stage === "login", stage);
      if (success) assert.match(result, stage === "remove" ? /已移除/ : /已连接/);
      else assert.equal(result, undefined, stage);
    } finally {
      finish.resolve();
      f.win.emit("closed");
      await pending;
    }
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
