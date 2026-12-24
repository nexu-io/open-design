import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { flushStore } from "../dist/shutdown.js";
import { bootstrapDesktopShell } from "../dist/main.js";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "shell-runtime-"));
  const runtime = bootstrapDesktopShell(root);
  t.after(() => {
    runtime.appScope.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  return runtime;
}

it("rejects cyclic structured-clone input with a canonical error", async t => {
  const runtime = fixture(t);
  const rawInput: Record<string, unknown> = {};
  rawInput.self = rawInput;
  const result = await runtime.transport.dispatch("host.info", {
    caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "fixture", docGeneration: 1 },
    origin: "https://apps.open-design.ai", pathname: "/", edgePrivilegeHeader: "studio-v1",
    accountId: null, workspaceId: null, isPrivilegedView: false, isMainFrame: true,
    safeMode: false, sessionPhase: "SignedOut", rawInput, monotonicNowMs: 1,
  }, runtime.policy);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "INVALID_INPUT");
});

it("finishes shutdown before cleanup and permits repeated calls", t => {
  const runtime = fixture(t);
  let atCleanup;
  runtime.appScope.addCleanup(() => { atCleanup = runtime.getState().quit.phase; });
  runtime.shutdown();
  assert.equal(runtime.getState().quit.phase, "Terminated");
  assert.equal(atCleanup, "Terminated");
  assert.doesNotThrow(() => runtime.shutdown());
});

it("normalizes envelope resolution failures before returning to the caller", async t => {
  const runtime = fixture(t);
  let invoke;
  runtime.transport.bindIpcMain({
    handle(_channel, listener) { invoke = listener; },
    removeHandler() {},
  }, () => { throw new TypeError("invalid payload"); });
  const result = await invoke({}, {});
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "INVALID_INPUT");
});

it("rejects cycles before resolving the IPC envelope", async t => {
  const runtime = fixture(t);
  let invoke;
  let calls = 0;
  runtime.transport.bindIpcMain({
    handle(_channel, listener) { invoke = listener; },
    removeHandler() {},
  }, () => { calls++; throw new Error("unexpected envelope"); });
  const payload = [];
  payload.push(payload);
  const result = await invoke({}, structuredClone(payload));
  assert.equal(result.error.code, "INVALID_INPUT");
  assert.equal(calls, 0);
});

it("completes cleanup once even when the shutdown checkpoint fails", t => {
  const runtime = fixture(t);
  let cleanups = 0;
  runtime.appScope.addCleanup(() => { cleanups++; });
  runtime.shellStore.checkpointWal = _budget => { throw new Error("busy"); };
  assert.equal(runtime.shutdown(), "failed");
  runtime.shutdown("os-session-end");
  assert.equal(runtime.getState().quit.phase, "Terminated");
  assert.equal(cleanups, 1);
});

it("passes the remaining system budget and reports a busy checkpoint", t => {
  const runtime = fixture(t);
  let budget;
  runtime.shellStore.checkpointWal = ms => { budget = ms; return { busy: 1 }; };
  assert.equal(runtime.shutdown("os-session-end"), "busy");
  assert.ok(budget > 0 && budget <= 1000);
  assert.equal(runtime.getState().quit.phase, "Terminated");
});

it("reports a completed checkpoint within the ordinary budget", t => {
  const runtime = fixture(t);
  let budget;
  runtime.shellStore.checkpointWal = ms => { budget = ms; return { busy: 0 }; };
  assert.equal(runtime.shutdown(), "complete");
  assert.ok(budget > 0 && budget <= 2000);
});

it("skips the checkpoint if browser storage exhausted the flush budget", t => {
  const runtime = fixture(t);
  let called = false;
  runtime.shellStore.checkpointWal = () => { called = true; return { busy: 0 }; };
  assert.equal(flushStore(runtime, performance.now() - 1), "busy");
  assert.equal(called, false);
});

function sessionFixture(t: TestContext) {
  const runtime = fixture(t);
  let time = runtime.getState().lastMonotonicMs;
  const send = input => runtime.dispatch({ ...input, monotonicNowMs: ++time });
  return { runtime, send };
}

it("resumes the switch from A to B after a no-window quit fails to flush", async t => {
  const { runtime, send } = sessionFixture(t);
  const [loadA] = send({ type: "ACCOUNT_SWITCH", targetAccountId: "A" });
  await runtime.runAccountEffect(loadA);
  assert.equal(runtime.getState().session.activeAccountId, "A");
  send({ type: "ACCOUNT_SWITCH", targetAccountId: "B" });
  send({ type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [] });
  const { attempt } = runtime.getState().quit;
  assert.deepEqual(send({ type: "SESSION_DRAIN_COMPLETE" }), []);
  const effects = send({ type: "QUIT_FLUSH_FAILED", attempt });
  assert.equal(runtime.getState().quit.phase, "Idle");
  assert.equal(runtime.getState().session.phase, "Hydrating");
  assert.deepEqual(effects.filter(e => e.type === "HYDRATE_ACCOUNT").map(e => e.accountId), ["B"]);
  assert.equal(runtime.getState().deferredCompletion, null);
  await runtime.runAccountEffect(effects.find(e => e.type === "HYDRATE_ACCOUNT"));
  assert.equal(runtime.getState().session.phase, "Active");
  assert.equal(runtime.getState().session.activeAccountId, "B");
});

it("activates a hydrated account exactly once after quit cancellation", async t => {
  const { runtime, send } = sessionFixture(t);
  const [loadB] = send({ type: "ACCOUNT_SWITCH", targetAccountId: "B" });
  send({ type: "DEEPLINK", url: "od://project/fixture" });
  send({ type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [] });
  const { attempt } = runtime.getState().quit;
  assert.deepEqual(await runtime.runAccountEffect(loadB), []);
  assert.equal(runtime.getState().session.phase, "Hydrating");
  const failure = { type: "QUIT_FLUSH_FAILED", attempt };
  const effects = send(failure);
  const { quit, session, deferredCompletion } = runtime.getState();
  assert.equal(quit.phase, "Idle");
  assert.equal(session.phase, "Active");
  assert.equal(session.activeAccountId, "B");
  assert.equal(deferredCompletion, null);
  assert.deepEqual(effects.map(e => e.url), ["od://project/fixture"]);
  assert.deepEqual(send(failure), []);
});

it("finishes sign-out once after quit cancellation without reloading an account", async t => {
  const { runtime, send } = sessionFixture(t);
  const [loadA] = send({ type: "ACCOUNT_SWITCH", targetAccountId: "A" });
  await runtime.runAccountEffect(loadA);
  send({ type: "ACCOUNT_SWITCH", targetAccountId: null });
  send({ type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [] });
  const { attempt } = runtime.getState().quit;
  assert.deepEqual(send({ type: "SESSION_DRAIN_COMPLETE" }), []);
  assert.equal(runtime.getState().session.phase, "Draining");
  const failure = { type: "QUIT_FLUSH_FAILED", attempt };
  assert.deepEqual(send(failure).map(e => e.type), ["CLEAR_SESSION_PARTITIONS"]);
  const { quit, session, deferredCompletion } = runtime.getState();
  assert.equal(quit.phase, "Idle");
  assert.equal(session.phase, "SignedOut");
  assert.equal(session.activeAccountId, null);
  assert.equal(session.pendingAccountId, null);
  assert.equal(deferredCompletion, null);
  assert.deepEqual(send(failure), []);
});

it("keeps the original hydration ID when two reads for the same account finish out of order", async t => {
  const { runtime, send } = sessionFixture(t);
  const request = () => send({ type: "ACCOUNT_SWITCH", targetAccountId: "A" })[0];
  const first = request();
  const second = request();
  assert.notEqual(first.hydrationId, second.hydrationId);
  const late = Promise.withResolvers();
  const load = runtime.shellStore.loadOutbox.bind(runtime.shellStore);
  runtime.shellStore.loadOutbox = () => late.promise;
  const delayed = runtime.runAccountEffect(first);
  runtime.shellStore.loadOutbox = load;
  await runtime.runAccountEffect(second);
  assert.equal(runtime.getState().session.activeAccountId, "A");
  late.resolve([{ accountId: "A", outboxId: "obsolete" }]);
  await delayed;
  assert.deepEqual(runtime.getState().outbox.entries, {});
  assert.equal(runtime.getState().session.hydrationId, second.hydrationId);
});

for (const rejectedStart of [false, true]) {
  it("reconciles a stale " + (rejectedStart ? "START rejection" : "progress write") + " from SQLite", async t => {
    const { runtime, send } = sessionFixture(t);
    const [load] = send({ type: "ACCOUNT_SWITCH", targetAccountId: "A" });
    await runtime.runAccountEffect(load);
    const job = kind => send({ type: "OUTBOX_EVENT", outboxId: "job", event: {
      kind, accountId: "A", bindRequestId: "r1", expectedRevision: "1",
    } })[0];
    const start = job("START");
    if (!rejectedStart) await runtime.runAccountEffect(start);
    const pending = rejectedStart ? start : job("VERIFIED_ON_DISK");
    const prior = rejectedStart ? 0 : start.entry.rowVersion;
    const saved = { ...start.entry, rowVersion: prior + 1, phase: "VERIFIED_ON_DISK" };
    runtime.shellStore.upsertOutbox(saved, prior);
    const advanced = { ...saved, rowVersion: saved.rowVersion + 1, phase: "UPLOADING", uploadId: "upload" };
    runtime.shellStore.upsertOutbox(advanced, saved.rowVersion);
    if (rejectedStart) await assert.rejects(runtime.runAccountEffect(pending), { reloadedOutbox: advanced });
    else await runtime.runAccountEffect(pending);
    assert.deepEqual(runtime.getState().outbox.entries.job, advanced);
    assert.deepEqual(runtime.shellStore.getOutbox("job"), advanced);
    assert.equal(job("VERIFIED_ON_DISK"), undefined);
  });
}

it("does not relabel a superseded read while the newer hydration is pending", async t => {
  const { runtime, send } = sessionFixture(t);
  const request = () => send({ type: "ACCOUNT_SWITCH", targetAccountId: "A" })[0];
  const first = request();
  const second = request();
  await runtime.runAccountEffect(first);
  assert.equal(runtime.getState().session.phase, "Hydrating");
  assert.equal(runtime.getState().session.hydrationId, second.hydrationId);
  await runtime.runAccountEffect(second);
  assert.equal(runtime.getState().session.activeAccountId, "A");
});

it("does not publish a rejected write from the previous account after revocation", async t => {
  const { runtime, send } = sessionFixture(t);
  const [load] = send({ type: "ACCOUNT_SWITCH", targetAccountId: "A" });
  await runtime.runAccountEffect(load);
  const [start] = send({ type: "OUTBOX_EVENT", outboxId: "job", event: {
    kind: "START", accountId: "A", bindRequestId: "r1", expectedRevision: "1",
  } });
  runtime.shellStore.upsertOutbox({ ...start.entry, phase: "VERIFIED_ON_DISK" }, 0);
  const pending = runtime.runAccountEffect(start);
  send({ type: "ACCOUNT_SWITCH", targetAccountId: "B" });
  await assert.rejects(pending, /Stale outbox request cannot overwrite committed progress/);
  assert.deepEqual(runtime.getState().outbox.entries, {});
});
