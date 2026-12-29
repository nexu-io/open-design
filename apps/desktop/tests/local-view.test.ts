import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { registerHooks } from "node:module";
import { it, type TestContext } from "node:test";
import { setImmediate as tick } from "node:timers/promises";

// Exercise the real admission, channel, capability, turn and quit handlers with
// synthetic network evidence, a live Studio identity and an independent grant.
const hooks = registerHooks({
  resolve(name, context, next) {
    let code;
    if (context.parentURL?.endsWith("/local-view.js") && name === "./job-evidence.js") code = `
      export function observeJobs(view, url, partition, admit) {
        queueMicrotask(() => admit({ sender: view, frame: view.mainFrame, url, mainDocument: true,
          headers: [["x-od-desktop-privilege", "studio-v1"]] }));
        return { owns: async () => true, close() {} };
      }`;
    if (context.parentURL?.endsWith("/local-cloud.js") && name === "./local-http.js") code = `
      export const deletedChat = Symbol(), localJson = (...args) => globalThis.localRequest(...args);`;
    if (code) return { url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true };
    return next(name, context);
  },
});
const { setup, cleanDocument, dialog, net, powerSaveBlocker } = await import("./account-fixture.ts");
const { attachLocalAgent } = await import("../dist/local-view.js");
const { runningLocalAgent, stopLocalAgent } = await import("../dist/local-agent.js");
const { drivers } = await import("../dist/local-drivers.js");
hooks.deregister();

const page = "https://apps.open-design.ai/agent";
const target = { turnId: "turn", chatId: "chat" };
const budget = { timeout: 6000 };

async function editor(t: TestContext, virtualLease = false) {
  const f = await setup(t);
  const profile = await f.attempt("A");
  const win = f.window(), view = win.webContents;
  cleanDocument(view);
  await view.loadURL(page);
  const initial = { authenticated: true, user: { id: "A" }, activeWorkspaceId: "w" };
  let identity = initial;
  const requests = [], events = [];
  const stopped = Promise.withResolvers<void>(), started = Promise.withResolvers();
  const grant = { url: "https://open-design.ai/studio/mcp", token: randomUUID(), expiresAt: Date.now() + 60000 };
  globalThis.localRequest = async (url, _headers, signal, body) => {
    signal.throwIfAborted();
    const path = url.split("/").at(-1);
    requests.push(body?.method ?? path);
    if (path === "me") return initial; // The captured cookie still works.
    if (path === "local-turns") return { ...target, instructions: "", mcp: grant };
    if (path === "mcp") return { id: body.id, result: { tools: [{ name: "project", inputSchema: {} }], content: [] } };
    if (path === "events") return { ackSeq: body.events.at(-1).seq };
    if (path === "renew") return { mcp: grant };
    return {};
  };
  net.request = ({ session, url }) => {
    assert.equal(session, profile);
    assert.equal(url, "https://apps.open-design.ai/auth/me");
    return Object.assign(new EventEmitter(), {
      abort() {},
      end() {
        const response = Object.assign(new EventEmitter(), { statusCode: 200 });
        this.emit("response", response);
        response.emit("data", Buffer.from(JSON.stringify(identity)));
        response.emit("end");
        this.emit("close");
      },
    });
  };
  profile.cookies = Object.assign(new EventEmitter(), profile.cookies, {
    get: async () => [{ secure: true, httpOnly: true, value: randomUUID() }],
  });
  let before;
  profile.webRequest.onBeforeRequest = (filter, listener) => {
    before = url => {
      if (filter.urls.some(pattern => url.startsWith(pattern.slice(0, -1))))
        listener({ method: "POST", url }, () => {});
    };
  };
  powerSaveBlocker.start = () => 1;
  powerSaveBlocker.stop = () => stopped.resolve();
  t.mock.method(drivers[0], "start", (input, signal) => {
    started.resolve({ input, signal });
    const done = Promise.withResolvers<void>();
    signal.addEventListener("abort", () => done.resolve());
    return { done: done.promise, stop: done.resolve };
  });
  t.after(async () => {
    await stopLocalAgent(f.runtime);
    win.destroy();
    delete globalThis.localRequest;
  });
  f.runtime.manifest = { ...f.runtime.manifest, localAgentEnabled: true };
  f.runtime.policy = { ...f.runtime.policy, source: "verified-envelopes" };
  const execute = view.executeJavaScriptInIsolatedWorld;
  let closed = 0, probes = 0, read = Promise.withResolvers(), waiting = Promise.withResolvers();
  const replies = new Map();
  view.mainFrame.executeJavaScript = async () => true;
  view.executeJavaScriptInIsolatedWorld = async (world, [{ code }]) => {
    if (code.startsWith("(function receive") || code.endsWith("?.consume()")) return true;
    if (code.endsWith("?.read()")) {
      waiting.resolve();
      return read.promise;
    }
    if (code.endsWith("?.close()")) {
      closed++;
      read.resolve(null);
      read = Promise.withResolvers();
      waiting = Promise.withResolvers();
      return;
    }
    if (code.includes("?.send(")) {
      const message = JSON.parse(code.split("?.send(")[1].slice(0, -1));
      if (message.event) events.push(message.event);
      else replies.get(message.id).resolve(message.reply);
      return;
    }
    return execute(world, [{ code }]);
  };
  view.loadURL = async url => {
    if (url.startsWith("od-close:")) probes++;
    view.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url });
  };
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  const arch = Object.getOwnPropertyDescriptor(process, "arch");
  try {
    Object.defineProperty(process, "platform", { value: "darwin" });
    Object.defineProperty(process, "arch", { value: "arm64" });
    attachLocalAgent(win, f.runtime, () => true);
  } finally {
    Object.defineProperty(process, "platform", platform);
    Object.defineProperty(process, "arch", arch);
  }
  async function invoke(action, input) {
    await waiting.promise;
    waiting = Promise.withResolvers();
    const id = replies.size + 1, reply = Promise.withResolvers();
    replies.set(id, reply);
    read.resolve(JSON.stringify({ id, name: "localAgent.v1." + action, input }));
    read = Promise.withResolvers();
    return reply.promise;
  }
  await view.loadURL(page);
  if (virtualLease) t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.ok((await invoke("start", { engine: "codex", chatId: "chat", requestId: "request", prompt: "hello" })).ok);
  const { input, signal } = await started.promise;
  return { ...f, view, invoke, input, signal, events, requests, stopped: stopped.promise,
    closed: () => closed, probes: () => probes, change(value) { identity = value; },
    post(url) { before?.(url); } };
}

for (const [reason, identity] of [
  ["sign-out", { authenticated: false }],
  ["workspace switch", { authenticated: true, user: { id: "A" }, activeWorkspaceId: "other" }],
]) it("blocks tools and stops after Studio " + reason + " even with a valid saved cookie", budget, async t => {
  const f = await editor(t);
  const before = [...f.requests];
  f.change(identity);
  await assert.rejects(f.input.mcp.call("project", {}));
  await f.stopped;
  assert.ok(f.signal.aborted);
  assert.deepEqual(f.requests, before);
});

it("rechecks the live Studio account before renewing an idle turn", budget, async t => {
  const f = await editor(t, true);
  const before = [...f.requests];
  f.change({ authenticated: false });
  t.mock.timers.tick(15000);
  await tick();
  assert.ok(f.signal.aborted);
  await f.stopped;
  assert.deepEqual(f.requests, before);
});

for (const url of [
  "https://apps.open-design.ai/auth/logout",
  "https://apps.open-design.ai/api/account/workspaces/switch",
  "https://open-design.ai/studio/motion-api/account/workspaces/switch",
]) it("revokes the detached turn immediately on " + url, budget, async t => {
  const f = await editor(t);
  await f.view.loadURL(page);
  const before = [...f.requests];
  f.post(url);
  assert.ok(f.signal.aborted);
  await f.stopped;
  assert.deepEqual(f.requests, before);
});

it("does not flush events or finish with a removed session cookie", budget, async t => {
  const f = await editor(t);
  const before = [...f.requests];
  f.input.event({ type: "message.complete", text: "pending" });
  f.view.session.cookies.emit("changed", {}, { name: "om_session" }, "explicit", true);
  await f.stopped;
  assert.deepEqual(f.requests, before);
  await t.waitFor(async () => assert.deepEqual(await readdir(join(f.runtime.dataRootDir, "codex-chats")), []));
});

it("keeps a turn on ordinary reload and lets the new document replay and stop", budget, async t => {
  const f = await editor(t);
  f.input.event({ type: "message.complete", text: "before reload" });
  await f.view.loadURL(page);
  assert.equal(f.closed(), 1);
  const replay = await f.invoke("replay", { ...target, afterSeq: 0 });
  assert.equal(replay.data.events.at(-1).event.text, "before reload");
  assert.ok((await f.invoke("stop", target)).ok);
  await f.stopped;
});

it("keeps the same bridge, live events and Stop after Keep working", budget, async t => {
  const f = await editor(t);
  const asked = Promise.withResolvers<void>();
  dialog.showMessageBoxSync = (_, options) => {
    if (options.buttons[1] !== "Stop and quit") return 1;
    asked.resolve();
    return 0;
  };
  f.quit();
  // Studio polls replay independently of the native confirmation dialog.
  const polling = f.invoke("replay", { ...target, afterSeq: 0 });
  await asked.promise;
  await tick();
  assert.equal(f.probes(), 1);
  assert.equal(f.runtime.getState().quit.phase, "Idle");
  assert.ok(runningLocalAgent(f.runtime));
  assert.equal(f.closed(), 0);
  assert.equal((await polling).ok, false);
  f.input.event({ type: "message.complete", text: "still connected" });
  assert.equal(f.events.at(-1).event.text, "still connected");
  assert.ok((await f.invoke("stop", target)).ok);
  await f.stopped;
  assert.equal(f.requests.at(-1), "finish");
  await f.view.loadURL("od-close://local/forged");
  assert.equal(f.closed(), 1);
});
