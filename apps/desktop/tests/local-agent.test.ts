import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { it, type TestContext } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { CodexUnavailable, exportDiagnosticBundle } from "@open-design/desktop-adapters";
import { LocalEvents } from "../dist/local-events.js";

const fake = "data:text/javascript," + encodeURIComponent(`
  export * from "${import.meta.resolve("@open-design/desktop-adapters")}";
  export const startCodexWorker = (...args) => globalThis.fixtureWorker(...args);
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "@open-design/desktop-adapters" && context.parentURL?.endsWith("/codex-turns.js"))
      return { url: fake, shortCircuit: true };
    return next(name, context);
  },
});
const { setup, dialog } = await import("./account-fixture.ts");
const { localActions, runningCodex, stopStudioCodex, detachLocalPort } = await import("../dist/local-agent.js");
const { localCapabilities } = await import("../dist/local-capabilities.js");
hooks.deregister();

const input = { chatId: "chat", requestId: "request", prompt: "test" };
const target = { chatId: "chat", turnId: "turn" };
const budget = { timeout: 6000 };
async function fixture(t: TestContext, mode = "normal") {
  const f = await setup(t);
  const profile = await f.attempt("A");
  profile.cookies = Object.assign(new EventEmitter(), profile.cookies);
  const token = randomUUID(), messages = [], events = [], results = [];
  const closed = Promise.withResolvers<void>(), ready = Promise.withResolvers<void>();
  const reserve = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let receive, prompts = 0, creations = 0;
  globalThis.fixtureWorker = async (_home, signal, onMessage) => {
    if (mode === "missing") throw new CodexUnavailable();
    receive = onMessage;
    signal.addEventListener("abort", () => closed.resolve());
    return { cwd: "isolated", closed: closed.promise, send: msg => messages.push(msg),
      async request(method, params) {
        messages.push({ method, params });
        if (method === "getAuthStatus") return { authMethod: mode === "signed-out" ? null : "chatgpt" };
        if (method === "thread/start") return { thread: { id: "thread" } };
        if (method === "turn/start") ready.resolve();
        return {};
      } };
  };
  const port = {
    profile, account: "A", workspace: "w", hydration: f.state().hydrationId, valid: () => true,
    push: event => events.push(event),
    async ask() { prompts++; return mode !== "cancel"; },
    cloud: {
      async verify() {},
      async create() {
        creations++;
        reserve.resolve();
        if (mode === "late") await release.promise;
        return { turnId: "turn", instructions: "use tools", skills: ["skill"], mcp: { token, expiresAt: Date.now() + 60000 } };
      },
      async list() { return []; },
      async save(batch) { return batch.at(-1).seq; },
      async finish(status) { results.push(status); },
    },
  };
  const actions = localActions(f.runtime, port);
  t.after(async () => { await stopStudioCodex(f.runtime); delete globalThis.fixtureWorker; });
  return { ...f, actions, port, events, messages, token, results, reserve, release,
    counts: () => [prompts, creations], ready: ready.promise, closed: closed.promise, crash: closed.resolve,
    receive: value => receive(value) };
}

it("requires the privileged Studio frame and a live account even for a signed policy", budget, async t => {
  const f = await fixture(t, "cancel");
  const transport = localCapabilities(f.runtime, f.port);
  const envelope = {
    caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "t", docGeneration: 1 },
    origin: "https://apps.open-design.ai", pathname: "/agent", edgePrivilegeHeader: "studio-v1",
    isMainFrame: true, isPrivilegedView: true, safeMode: false, sessionPhase: "Active",
    accountId: "A", workspaceId: "w", rawInput: input, monotonicNowMs: 1,
  };
  const verified = { ...f.runtime.policy, source: "verified-envelopes" };
  const call = (change, policy = verified) => transport.dispatch("localAgent.v1.start", { ...envelope, ...change }, policy);
  assert.equal((await call({}, f.runtime.policy)).ok, false);
  for (const change of [{ isMainFrame: false }, { origin: "https://open-design.ai", pathname: "/studio/" },
    { edgePrivilegeHeader: null }, { accountId: "B" }, { workspaceId: "x" }, { safeMode: true }, { sessionPhase: "SignedOut" }, { sessionPhase: "OfflineReadOnly" },
    { rawInput: { ...input, cwd: "/" } }, { rawInput: { ...input, chatId: "../other" } },
    { caller: { kind: "local-agent", agentId: "codex" } }]) assert.equal((await call(change)).ok, false);
  assert.deepEqual(f.counts(), [0, 0]);
  assert.equal((await call({})).ok, false);
  assert.deepEqual(f.counts(), [1, 0]);
});

for (const mode of ["missing", "signed-out", "crash"]) it("finishes failed on " + mode, budget, async t => {
  const f = await fixture(t, mode);
  await f.actions.start(input);
  if (mode === "crash") { await f.ready; f.crash(); }
  await tick();
  assert.deepEqual(f.results, ["failed"]);
  assert.equal(runningCodex(f.runtime), false);
  assert.equal(f.events.at(-1).event.error, mode === "missing" ? "CODEX_NOT_INSTALLED" :
    mode === "signed-out" ? "CODEX_SIGNED_OUT" : "Local Codex failed");
});

for (const reason of ["switch", "logout", "quit", "stop"]) it("stops and finishes once on " + reason, budget, async t => {
  const f = await fixture(t);
  const first = await f.actions.start(input);
  await f.ready;
  assert.deepEqual(await f.actions.start(input), first);
  assert.deepEqual(f.counts(), [1, 1]);
  const other = localActions(f.runtime, { ...f.port, account: "B" });
  await assert.rejects(other.stop(target));
  await assert.rejects(other.replay({ ...target, afterSeq: 0 }));
  await assert.rejects(other.start(input));
  if (reason === "switch") {
    await f.attempt("B", "open", async () => { assert.deepEqual(f.results, ["stopped"]); });
    assert.equal(f.state().activeAccountId, "B");
  } else if (reason === "logout") {
    f.port.profile.cookies.emit("changed", {}, { name: "om_session" });
  } else if (reason === "quit") {
    dialog.showMessageBoxSync = (_, options) => options.buttons[1] === "Stop and quit" ? 0 : 1;
    f.quit();
    await tick();
    assert.equal(runningCodex(f.runtime), true);
    dialog.showMessageBoxSync = () => 1;
    f.quit();
    assert.equal(await f.exited, 0);
  } else await f.actions.stop(target);
  await f.closed;
  await tick();
  assert.deepEqual(f.results, ["stopped"]);
});

it("finishes a reservation returned after logout without starting Codex", budget, async t => {
  const f = await fixture(t, "late");
  const starting = assert.rejects(f.actions.start(input));
  await f.reserve.promise;
  f.port.profile.cookies.emit("changed", {}, { name: "om_session" });
  f.release.resolve();
  await starting;
  assert.deepEqual(f.results, ["stopped"]);
  assert.deepEqual(f.messages, []);
});

it("keeps the turn across reload, binds approvals to the turn and excludes the credential from diagnostics", budget, async t => {
  const f = await fixture(t);
  await f.actions.start(input);
  await f.ready;
  detachLocalPort(f.runtime, f.port);
  f.receive({ id: 42, method: "item/commandExecution/requestApproval", params: { threadId: "thread", command: "pwd" } });
  await tick();
  assert.ok(!f.messages.some(msg => msg.id === 42));
  const next = localActions(f.runtime, { ...f.port });
  const replay = await next.replay({ ...target, afterSeq: 1 });
  assert.deepEqual(replay.events.map(row => row.seq), [2]);
  const decision = { ...target, approvalId: replay.pending.approvalId, allow: false };
  await assert.rejects(next.approve({ ...decision, turnId: "different" }));
  await next.approve(decision);
  await tick();
  assert.deepEqual(f.messages.at(-1), { id: 42, result: { decision: "decline" } });
  await assert.rejects(next.approve(decision));
  const zip = join(f.runtime.dataRootDir, "diagnostics.zip");
  await exportDiagnosticBundle(zip, f.runtime.getState(), f.runtime.shellStore);
  assert.ok(!readFileSync(zip).includes(f.token));
  assert.ok(!JSON.stringify([f.messages, f.events, replay]).includes(f.token));
  await next.stop(target);
});

it("retries unacknowledged sequence numbers and rejects oversized or excessive events", budget, async () => {
  const batches = [];
  const buffer = new LocalEvents("turn", { async save(events) {
    batches.push(events.map(e => e.seq));
    if (batches.length === 1) throw Error("offline");
    if (batches.length === 2) return 1;
    return events.at(-1).seq;
  } }, () => {}, assert.fail);
  buffer.add({ type: "thread.started" });
  buffer.add({ type: "turn.completed" });
  assert.ok(await buffer.close(2000));
  assert.deepEqual(batches, [[1, 2], [1, 2], [2]]);
  const limited = new LocalEvents("turn", { async save(events) { return events.at(-1).seq; } }, () => {}, assert.fail);
  assert.throws(() => limited.add({ type: "message.complete", text: "x".repeat(65536) }));
  assert.throws(() => { for (let n = 0; n < 65; n++) limited.add({ type: "tool.started" }); });
  await limited.close(500);
});
