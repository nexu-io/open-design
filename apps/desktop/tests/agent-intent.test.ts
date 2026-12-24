import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { it } from "node:test";
import { attachAgentIntent, isAgentIntent } from "../dist/agent-intent.js";

const root = "https://open-design.ai/studio/";
const live = root + "mcp/";
const setup = root + "mcp-setup";
const settings = root + "settings/mcp";

it("accepts only literal Studio MCP routes and recognized client hints", () => {
  for (const url of [live, live + "?host=codex", live + "#x",
    settings, settings + "/", setup, setup + "/", setup + "/codex?setup=manual", setup + "/claude",
    setup + "?host=codex", settings + "?host=claude#help"]) assert.ok(isAgentIntent(url), url);
  for (const url of [
    "http://open-design.ai/studio/mcp-setup", "https://apps.open-design.ai/studio/mcp-setup",
    "https://open-design.ai.example/studio/settings/mcp", "https://u:p@open-design.ai/studio/mcp-setup",
    "https://open-design.ai:443/studio/mcp-setup", "https://open-design.ai:8080/studio/mcp-setup",
    "https://open-design.ai@somewhere.test/studio/mcp-setup", "https://open-design.ai/mcp-setup",
    root + "mcp", root + "mcp?host=codex", live + "x", live + "/", live + "../settings",
    "https://other.test/studio/mcp/", "https://open-design.ai:443/studio/mcp/",
    "https://open-design.ai:8080/studio/mcp/", "https://u:p@open-design.ai/studio/mcp/",
    live + "?host=other", live + "?host=codex&client=claude",
    settings + "//", setup + "//", setup + "/codex/", setup + "/cursor", setup + "/codex/other", setup + "/%63odex", setup + "/../mcp-setup",
    settings + "/codex", setup + "?host=other", setup + "?client=custom", setup + "?host=claude&host=codex",
    setup + "/claude?host=codex", setup + "?CLIENT=evil", settings + "?Host=claude",
    root + "explore#/studio/mcp-setup", root + "mcp-setup%2fcodex", root + "unknown",
  ]) assert.equal(isAgentIntent(url), false, url);
});

function fixture() {
  const state = { session: { phase: "Active", activeAccountId: "A" }, boot: { safeModeActive: false },
    quit: { phase: "Idle" } };
  const runtime = { getState: () => state };
  let url = root, enabled = true, ready = true;
  const view = Object.assign(new EventEmitter(), { mainFrame: {}, getURL: () => url });
  const win = Object.assign(new EventEmitter(), { webContents: view, isDestroyed: () => false, isEnabled: () => enabled });
  let count = 0, dismiss: () => void, current: () => boolean;
  const bind = () => attachAgentIntent(win, runtime, () => ready, async intent => {
    count++;
    dismiss = intent.answered;
    current = intent.current;
    intent.shown();
  });
  bind();
  return {
    state, win, view, bind, count: () => count, dismiss: () => dismiss(), current: () => current(),
    enable: value => enabled = value, allow: value => ready = value,
    visit(next: string, main = true) {
      if (main) url = next;
      view.emit("did-navigate-in-page", {}, next, main);
    },
    load(next: string, status = 200, initiator: unknown = view.mainFrame) {
      view.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, initiator });
      url = next;
      view.emit("did-navigate", {}, next, status, "fixture");
    },
  };
}

it("ignores stale and child events, repeated SPA visits and rapid re-entry", () => {
  const f = fixture();
  f.visit(setup, false);
  f.view.emit("did-navigate", {}, setup);
  assert.equal(f.count(), 0);
  f.visit(setup);
  assert.equal(f.count(), 1);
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

it("does not consume a visit while busy or signed out", () => {
  const f = fixture();
  f.allow(false);
  f.visit(setup);
  f.allow(true);
  f.state.session.phase = "SignedOut";
  f.visit(settings);
  assert.equal(f.count(), 0);
  f.state.session.phase = "Active";
  f.visit(setup + "/codex");
  assert.equal(f.count(), 1);
});

it("requires a successful document before admitting full or in-page events", () => {
  for (const code of [-1, 0, 199, 400, 401, 403, 404, 500, NaN]) {
    const f = fixture();
    f.load(setup, code);
    f.visit(settings);
    assert.equal(f.count(), 0);
    f.load(settings, 200);
    assert.equal(f.count(), 1);
  }
});

it("rejects child-initiated top loads and unattributed popup forwarding, including route normalization", () => {
  for (const source of [{}, null]) {
    const f = fixture();
    f.load(setup, 200, source);
    f.visit(setup + "?host=claude");
    assert.equal(f.count(), 0);
    f.visit(root);
    f.visit(settings);
    assert.equal(f.count(), 1);
  }
});

it("suppresses repeat prompts after a non-cancel answer, including a fresh window", () => {
  const f = fixture();
  f.visit(setup);
  f.dismiss();
  f.win.emit("closed");
  assert.equal(f.view.listenerCount("did-start-navigation"), 0);
  f.bind();
  f.load(settings);
  assert.equal(f.count(), 1);
});
