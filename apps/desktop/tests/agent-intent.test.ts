import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { it } from "node:test";
import { attachAgentIntent, isAgentIntent } from "../dist/agent-intent.js";

const root = "https://open-design.ai/studio/";
const setup = root + "mcp-setup";
const settings = root + "settings/mcp";

it("accepts only literal Studio MCP routes and recognized client hints", () => {
  for (const url of [settings, setup, setup + "/codex?setup=manual", setup + "/claude",
    setup + "?host=codex", settings + "?host=claude#help"]) assert.ok(isAgentIntent(url), url);
  for (const url of [
    "http://open-design.ai/studio/mcp-setup", "https://apps.open-design.ai/studio/mcp-setup",
    "https://open-design.ai.example/studio/settings/mcp", "https://u:p@open-design.ai/studio/mcp-setup",
    "https://open-design.ai:443/studio/mcp-setup", "https://open-design.ai:8080/studio/mcp-setup",
    "https://open-design.ai@somewhere.test/studio/mcp-setup", "https://open-design.ai/mcp-setup",
    settings + "/", setup + "/cursor", setup + "/codex/other", setup + "/%63odex", setup + "/../mcp-setup",
    settings + "/codex", setup + "?host=other", setup + "?client=custom", setup + "?host=claude&host=codex",
    root + "explore#/studio/mcp-setup", root + "mcp-setup%2fcodex", root + "unknown",
  ]) assert.equal(isAgentIntent(url), false, url);
});

function fixture() {
  const state = { session: { phase: "Active", activeAccountId: "A" }, boot: { safeModeActive: false },
    quit: { phase: "Idle" } };
  const runtime = { getState: () => state };
  let url = root, enabled = true, ready = true;
  const view = Object.assign(new EventEmitter(), { getURL: () => url });
  const win = Object.assign(new EventEmitter(), { webContents: view, isDestroyed: () => false, isEnabled: () => enabled });
  let count = 0, dismiss: () => void, current: () => boolean;
  const bind = () => attachAgentIntent(win, runtime, () => ready, async (cancel, fresh) => {
    count++;
    dismiss = cancel;
    current = fresh;
  });
  bind();
  return {
    state, win, view, bind, count: () => count, dismiss: () => dismiss(), current: () => current(),
    enable: value => enabled = value, allow: value => ready = value,
    visit(next: string, main = true) {
      if (main) url = next;
      view.emit("did-navigate-in-page", {}, next, main);
    },
    load(next: string) { url = next; view.emit("did-navigate", {}, next, 200, "OK"); },
  };
}

it("ignores stale and child events, repeated SPA visits and rapid re-entry", () => {
  const f = fixture();
  f.visit(setup, false);
  f.view.emit("did-navigate", {}, setup);
  assert.equal(f.count(), 0);
  f.visit(setup);
  f.visit(setup + "?host=claude");
  f.load(settings);
  assert.equal(f.count(), 1);
  assert.ok(f.current());
  f.visit(root);
  assert.equal(f.current(), false);
  f.visit(setup);
  assert.equal(f.count(), 1);
});

it("keeps cancellation across replacement windows sharing the runtime", () => {
  const f = fixture();
  f.load(settings);
  assert.equal(f.count(), 1);
  f.dismiss();
  f.win.emit("closed");
  assert.equal(f.view.listenerCount("did-navigate-in-page"), 0);
  f.bind();
  f.visit(setup);
  assert.equal(f.count(), 1);
});

it("requires an active desktop account, ready window, normal boot and idle quit", () => {
  for (const invalidate of [
    f => f.state.session.phase = "SignedOut", f => f.state.session.phase = "Draining",
    f => f.state.session.activeAccountId = null, f => f.state.boot.safeModeActive = true,
    f => f.state.quit.phase = "Terminated", f => f.enable(false), f => f.allow(false),
  ]) {
    const f = fixture();
    invalidate(f);
    f.visit(setup);
    assert.equal(f.count(), 0);
  }
});
