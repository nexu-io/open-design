import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { it } from "node:test";

const fixture = "data:text/javascript," + encodeURIComponent(`
  export const app = { isPackaged: false }, dialog = {}, io = {};
  export const userInfo = () => ({ homedir: io.home });
  export const lstat = path => io.stat(path);
`);
async function load(url: string) {
  const hooks = registerHooks({
    resolve(name, context, next) {
      return context.parentURL === url && ["electron", "node:fs/promises", "node:os"].includes(name)
        ? { url: fixture, shortCircuit: true } : next(name, context);
    },
  });
  try { return (await import(url)).attachLocalAgents; }
  finally { hooks.deregister(); }
}
const { app, dialog, io } = await import(fixture);
const attach = await load(new URL("../dist/local-agents.js", import.meta.url).href);
const home = process.platform === "win32" ? "C:\\Users\\fixture" : "/home/fixture";
const directory = { isSymbolicLink: () => false, isDirectory: () => true, isFile: () => false };

function setup() {
  const state = {
    boot: { safeModeActive: false }, quit: { phase: "Idle" },
    session: { phase: "Active", activeAccountId: "A", hydrationId: 1 },
  };
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isEnabled: () => true, webContents: new EventEmitter(),
  });
  const runtime = { getState: () => state };
  const messages = [], calls: string[] = [];
  app.isPackaged = false;
  io.home = home;
  io.stat = (path: string) => { calls.push(path); return directory; };
  dialog.showMessageBox = async (_, options) => { messages.push(options); return { response: 1 }; };
  const click = () => attach(win, true, runtime, true)[0].click;
  return { win, runtime, messages, state, calls, click };
}

it("refuses defaults, packaged overrides and safe mode without listeners", () => {
  const { win, runtime, state } = setup();
  assert.deepEqual(attach(win, false, runtime), []);
  app.isPackaged = true;
  assert.deepEqual(attach(win, false, runtime, true), []);
  app.isPackaged = false;
  state.boot.safeModeActive = true;
  assert.deepEqual(attach(win, false, runtime, true), []);
  assert.deepEqual(win.eventNames(), []);
  assert.deepEqual(win.webContents.eventNames(), []);
});

it("rejects unsafe roots before lstat and never passes OS errors to the dialog", async () => {
  for (const root of ["/", "/etc", "/home/..", "\\\\host\\share", "\\\\?\\C:\\Users\\x", "\\\\.\\disk"]) {
    const { click, messages, calls } = setup();
    io.home = root;
    await click()();
    assert.equal(calls.length, 0);
    assert.equal(messages[1].detail.match(/无法确认/g).length, 6);
  }
  const { click, messages } = setup();
  io.stat = () => { throw Error("private-path"); };
  await click()();
  assert.ok(!JSON.stringify(messages).includes("private-path"));
  assert.equal(messages[1].detail.match(/无法确认/g).length, 6);
});

it("stops at a linked profile ancestor and rejects hard links and non-directories", async () => {
  const { click, messages, calls } = setup();
  io.stat = path => { calls.push(path); return { isSymbolicLink: () => true }; };
  await click()();
  assert.equal(new Set(calls).size, 1);
  assert.equal(messages[1].detail.match(/无法确认/g).length, 6);
  const second = setup();
  io.stat = path => {
    if (path.endsWith(".claude")) throw { code: "ENOENT" };
    if (path.endsWith(".json") || path.endsWith(".cursor")) {
      return { ...directory, isFile: () => true, isDirectory: () => false, nlink: 2 };
    }
    return directory;
  };
  await second.click()();
  assert.match(second.messages[1].detail, /Claude Code — 无法确认.*Codex — 发现痕迹.*Cursor — 无法确认/s);
  assert.ok(second.messages.every(m => m.noLink));
});

it("cancels before I/O, serializes clicks and invalidates pending confirmations", async () => {
  const { click, messages, calls, win } = setup();
  const run = click();
  dialog.showMessageBox = async () => ({ response: 0 });
  await run();
  dialog.showMessageBox = async (_, options) => { messages.push(options); return { response: 1 }; };
  const first = run();
  const second = run();
  win.webContents.emit("did-navigate");
  await Promise.all([first, second]);
  assert.equal(messages.length, 1);
  assert.equal(calls.length, 0);
  win.emit("closed");
  assert.equal(win.webContents.listenerCount("did-navigate"), 0);
});

it("blocks global menu clicks during shutdown or drain and drops stale scan results", async () => {
  for (const change of [
    f => f.state.quit.phase = "FlushDrafts",
    f => f.state.session.phase = "Draining",
    f => f.state.boot.safeModeActive = true,
    f => f.win.isEnabled = () => false,
    f => f.win.isDestroyed = () => true,
    f => f.state.session.activeAccountId = "B",
    f => f.state.session.hydrationId++,
    f => f.win.emit("closed"),
  ]) {
    const f = setup();
    const run = f.click();
    io.stat = path => { f.calls.push(path); change(f); return directory; };
    await run();
    assert.equal(f.messages.length, 1);
    assert.equal(f.calls.length, 1);
    if (f.state.quit.phase !== "Idle" || f.state.session.phase === "Draining" ||
        f.state.boot.safeModeActive || !f.win.isEnabled() || f.win.isDestroyed()) {
      await run();
      assert.equal(f.messages.length, 1);
    }
  }
});

it("bounds a stalled probe and schedules no further work after timeout", async () => {
  const { click, messages, calls } = setup();
  const pending = Promise.withResolvers();
  io.stat = path => { calls.push(path); return pending.promise; };
  await click()();
  assert.equal(messages[1].detail.match(/无法确认/g).length, 6);
  pending.resolve(directory);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
});
