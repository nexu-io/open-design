import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { claudeStatus, configuration, connectedConfig, readConfig, reconcileClaude } from "../dist/agent-config.js";
import { codexStatus, findAgent } from "../dist/agent-cli.js";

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

function setup() {
  const state = {
    boot: { safeModeActive: false }, quit: { phase: "Idle" },
    session: { phase: "Active", activeAccountId: "A", hydrationId: 1 },
  };
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isEnabled: () => true, webContents: new EventEmitter(),
  });
  const runtime = { getState: () => state, dataRootDir: tmpdir() };
  return { state, win, attach: () => attachLocalAgents(win, true, runtime, () => true) };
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

it("rejects unsafe profile roots and linked or shared configuration", async () => {
  for (const home of ["/", "/etc", "/home/..", "\\\\host\\share"]) {
    assert.equal(await findAgent("codex", home), undefined);
  }
  const root = mkdtempSync(join(tmpdir(), "agent-"));
  const file = join(root, "config");
  writeFileSync(file, "{}");
  linkSync(file, file + "-link");
  assert.throws(() => readConfig(file));
  mkdirSync(join(root, "directory"));
  assert.throws(() => readConfig(join(root, "directory")));
  symlinkSync(root, join(root, "alias"), "junction");
  assert.throws(() => readConfig(join(root, "alias", "other")));
});

it("preserves original bytes and file absence on rollback and disconnect", () => {
  for (const agent of ["codex", "claude"] as const) {
    for (const before of [undefined, agent === "codex" ? '# keep\r\nmodel = "x"' :
      '{ "nested":{"mcpServers":{}}, "mcpServers" : { "other": {"url":"x"} }, "n":1.00 }\r\n']) {
      const root = mkdtempSync(join(tmpdir(), "agent-"));
      const path = join(root, "config");
      if (before !== undefined) writeFileSync(path, before);
      const config = configuration(agent, path, root);
      const undo = config.install();
      if (process.platform !== "win32") assert.equal(statSync(config.backup).mode & 0o777, 0o600);
      if (agent === "claude") assert.equal(claudeStatus(readConfig(path)), "connected");
      undo();
      assert.equal(readConfig(path), before);
      config.install();
      const next = configuration(agent, path, root);
      assert.equal(next.owned, true);
      next.restore();
      assert.equal(readConfig(path), before);
      assert.equal(readConfig(next.backup), undefined);
    }
  }
});

it("refuses collisions, malformed JSON, duplicate keys and concurrent edits", () => {
  assert.equal(codexStatus('{"name":"opendesign","transport":{"url":"elsewhere"}}'), "conflict");
  for (const text of ['{"mcpServers":{"opendesign":{}}}', '[]', '{', '{"mcpServers":{},"mcpServers":{}}']) {
    assert.throws(() => connectedConfig("claude", text));
  }
  const root = mkdtempSync(join(tmpdir(), "agent-"));
  const path = join(root, "config");
  const undo = configuration("claude", path, root).install();
  const after = readFileSync(path, "utf8");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(after), migrationVersion: 15 }));
  reconcileClaude(path, after);
  const connected = configuration("claude", path, root);
  writeFileSync(path, '{"changed":true}');
  assert.throws(() => reconcileClaude(path, after));
  assert.throws(undo);
  assert.throws(connected.restore);
  assert.equal(readConfig(path), '{"changed":true}');
  assert.equal(configuration("claude", path, root).owned, false);
});
