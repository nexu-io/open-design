import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { it } from "node:test";
import { attachJobReturn } from "../dist/job-return.js";
import { mediaOutcome } from "@open-design/desktop-adapters";

it("coalesces focus, unlock and resume only in the original live document", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const power = new EventEmitter();
  const win = Object.assign(new EventEmitter(), { isFocused: () => focused, isDestroyed: () => false });
  let focused = false, signals = 0;
  const stop = attachJobReturn(win, power, () => signals++);
  power.emit("lock-screen");
  power.emit("resume");
  t.mock.timers.tick(1000);
  assert.equal(signals, 0);
  focused = true;
  win.emit("focus");
  power.emit("unlock-screen");
  power.emit("resume");
  t.mock.timers.tick(500);
  assert.equal(signals, 1);
  win.emit("blur");
  win.emit("focus");
  t.mock.timers.tick(500);
  assert.equal(signals, 2);
  power.emit("resume");
  stop();
  t.mock.timers.tick(500);
  assert.equal(signals, 2);
  assert.deepEqual([power.eventNames(), win.eventNames()], [[], []]);
});

it("corroborates only direct, saved image or video results for the tracked execution", () => {
  const job = { id: "abc", modality: "video", state: "completed", updatedAt: 3, libraryAssets: [{ assetId: "a", versionId: "b" }] };
  const id = "opengame/video/abc";
  assert.equal(mediaOutcome({ jobs: [job] }, id), "SUCCEEDED");
  assert.equal(mediaOutcome({ job: { ...job, state: "failed" } }, id), "FAILED");
  for (const patch of [{ id: "other" }, { modality: "image" }]) {
    assert.equal(mediaOutcome({ job: { ...job, ...patch } }, id), undefined);
  }
  for (const patch of [{ savePending: true }, { libraryAssets: [] },
    { libraryAssets: [{}] }, { library: { conversationId: "agent" } }, { state: "running" }]) {
    assert.equal(mediaOutcome({ job: { ...job, ...patch } }, id), null);
  }
  assert.equal(mediaOutcome({ jobs: [job, job] }, id), null);
  assert.equal(mediaOutcome({ job: { ...job, modality: "audio" } }, "opengame/audio/abc"), null);
});

it("requires positive Chromium network evidence, including explicit cache and worker flags", async () => {
  const { networkReply } = await import("../dist/job-evidence.js");
  const response = { securityState: "secure", remoteIPAddress: "127.0.0.1", status: 200,
    fromDiskCache: false, fromServiceWorker: false };
  assert.ok(networkReply(response));
  for (const patch of [{ fromDiskCache: true }, { fromDiskCache: undefined }, { fromServiceWorker: true },
    { fromServiceWorker: undefined }, { fromPrefetchCache: true }, { securityState: "unknown" },
    { remoteIPAddress: undefined }, { status: 304 }]) assert.equal(networkReply({ ...response, ...patch }), false);
});

const saved = { id: "render", modality: "image", state: "completed", updatedAt: 3, libraryAssets: [{ assetId: "a", versionId: "b" }] };
const completed = { jobId: "opengame/image/render", state: "SUCCEEDED", seq: 1 };
const query = JSON.stringify({ name: "openmotion_assets_use", channel: "gui", arguments: { action: "jobs" } });
const invalid = ["null", "[]", "42", '"jobs"', "true", "false", "{}", "bad"];

async function observer(t, { track = true, rechecking } = {}) {
  const { observeJobs } = await import("../dist/job-evidence.js");
  const url = "https://open-design.ai/studio/create/text-to-image";
  const api = "https://open-design.ai/studio/motion-api/phase1/call";
  const frame = { id: "main", loaderId: "doc" };
  const response = { securityState: "secure", remoteIPAddress: "127.0.0.1", status: 200,
    fromDiskCache: false, fromServiceWorker: false };
  const bodies = new Map();
  let requests = 0, reads = 0;
  const client = Object.assign(new EventEmitter(), {
    attach() {}, isAttached: () => false,
    async sendCommand(name, params) {
      if (name === "Page.getFrameTree") return { frameTree: { frame } };
      if (name === "Network.getResponseBody") { reads++; return bodies.get(params.requestId); }
    },
  });
  const view = Object.assign(new EventEmitter(), { debugger: client, isDestroyed: () => false, mainFrame: {} });
  const evidence = observeJobs(view, url, "studio", () => {}, () => assert.fail("unexpected revocation"), rechecking);
  t.after(() => evidence.close());
  function emit(name, data) {
    client.emit("message", {}, "Network." + name, { frameId: frame.id, loaderId: "doc", ...data });
  }
  const doc = { requestId: "doc", type: "Document" };
  emit("requestWillBeSent", { ...doc, request: { url, method: "GET" } });
  emit("responseReceived", { ...doc, response: { ...response, url, mimeType: "text/html",
    headers: { "X-OD-Desktop-Privilege": "studio-v1" } } });
  await Promise.resolve();
  assert.ok(await evidence.owns());
  if (track) evidence.track(completed.jobId);
  function start(postData = query) {
    const fetch = { requestId: "fetch-" + ++requests, type: "Fetch" };
    emit("requestWillBeSent", { ...fetch, request: { method: "POST", url: api, postData } });
    return async (body = JSON.stringify({ job: saved })) => {
      bodies.set(fetch.requestId, typeof body === "string" ? { body } : body);
      emit("responseReceived", { ...fetch, response: { ...response, url: api, mimeType: "application/json" } });
      emit("loadingFinished", fetch);
      await Promise.resolve();
    };
  }
  return {
    evidence, start,
    track: () => evidence.track(completed.jobId),
    reads: () => reads,
    confirm: () => evidence.confirm(completed),
    exchange: (postData, result) => start(postData)(result),
  };
}

it("ignores unrelated JSON without reading its response or interrupting the next job confirmation", async t => {
  const f = await observer(t);
  for (const raw of invalid) await f.exchange(raw);
  assert.equal(f.reads(), 0);
  for (const raw of invalid) await f.exchange(query, raw);
  await f.exchange(query);
  assert.equal(f.reads(), invalid.length + 1);
  assert.ok(await f.confirm());
});

it("drops stale completion on conflicting rows but preserves it across unrelated outcomes", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [update, expected] of [
    [{ job: { ...saved, updatedAt: 4, savePending: true } }, false],
    [{ jobs: [saved, saved] }, false],
    [{ job: { ...saved, id: "another" } }, true],
  ]) {
    const f = await observer(t);
    await f.exchange(query);
    await f.exchange(query, JSON.stringify(update));
    const confirmation = f.confirm();
    t.mock.timers.tick(60_000);
    assert.equal(await confirmation, expected);
  }
  const f = await observer(t);
  await f.exchange(query, JSON.stringify({ job: { ...saved, state: "running" } }));
  const confirmation = f.confirm();
  await f.exchange(query);
  assert.ok(await confirmation);
});

it("skips malformed channel envelopes and continues reading the same authorized port", async () => {
  const { attachJobChannel } = await import("../dist/job-channel.js");
  const messages = [...invalid, JSON.stringify({ id: 7, input: completed })];
  const inputs = [];
  const view = {
    mainFrame: { executeJavaScript: async () => true },
    executeJavaScriptInIsolatedWorld: async (_, [{ code }]) => code.endsWith("?.read()") ? messages.shift() : true,
    isDestroyed: () => false,
  };
  const port = { generation: "g", valid: () => true,
    async invoke(_view, _frame, _generation, input) { inputs.push(input); return { ok: true }; } };
  await new Promise(resolve => attachJobChannel(view, port, resolve));
  assert.deepEqual(inputs, [completed]);
});

const nextTurn = () => new Promise(resolve => setImmediate(resolve));

it("retains an early status through rechecking when registration comes on a later event loop turn", async t => {
  const gate = Promise.withResolvers();
  let checking = gate.promise;
  const f = await observer(t, { track: false, rechecking: () => checking });
  await f.exchange(query);
  checking = undefined;
  gate.resolve();
  await nextTurn();
  assert.equal(f.reads(), 0);
  f.track();
  await nextTurn();
  assert.equal(f.reads(), 1);
  assert.equal(await f.confirm(), true);
  assert.equal(await f.confirm(), false);
});

it("handles a saved result arriving before registration, even with a different job active", async t => {
  for (const other of [false, true]) {
    const f = await observer(t, { track: false });
    if (other) f.evidence.track("opengame/video/other");
    await f.exchange(query);
    await nextTurn();
    f.track();
    assert.equal(await f.confirm(), true);
  }
});

it("does not let an earlier request arriving last replace a newer saved result", async t => {
  const f = await observer(t);
  const slow = f.start();
  await f.exchange(query);
  await slow(result("failed", 2));
  assert.equal(await f.confirm(), true);
});

it("ignores an earlier debugger body read that resolves after a newer status", async t => {
  const f = await observer(t);
  const slow = Promise.withResolvers();
  await f.exchange(query, slow.promise);
  await f.exchange(query);
  slow.resolve({ body: JSON.stringify({ job: { ...saved, updatedAt: 2, savePending: true } }) });
  await nextTurn();
  assert.equal(await f.confirm(), true);
});

it("does not regress completion to running or to an older server revision", async t => {
  for (const patch of [{ state: "running" }, { state: "failed", updatedAt: 1 }]) {
    const f = await observer(t);
    await f.exchange(query, JSON.stringify({ job: { ...saved, updatedAt: 3 } }));
    await f.exchange(query, JSON.stringify({ job: { ...saved, ...patch } }));
    assert.equal(await f.confirm(), true);
  }
});

it("keeps only eight recent response IDs for five seconds and clears them on document retirement", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const f = await observer(t, { track: false });
  await f.exchange(query);
  for (let i = 0; i < 8; i++) await f.exchange(query, JSON.stringify({ jobs: [] }));
  assert.equal(f.reads(), 0);
  f.track();
  await nextTurn();
  assert.equal(f.reads(), 8);
  const expired = f.confirm();
  now += 60_000;
  t.mock.timers.tick(60_000);
  assert.equal(await expired, false);
  for (const mode of ["expiry", "reset", "close"]) {
    const g = await observer(t, { track: false });
    await g.exchange(query);
    if (mode === "expiry") {
      now += 5000;
      t.mock.timers.tick(5000);
    } else if (mode === "reset") {
      g.evidence.reset();
      assert.ok(await g.evidence.owns());
    } else g.evidence.close();
    g.track();
    await nextTurn();
    assert.equal(g.reads(), 0);
  }
});

it("does not reuse a response across an identity reset or a retired tracking slot", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const mode of ["reset", "forget"]) {
    const f = await observer(t);
    const body = Promise.withResolvers();
    await f.exchange(query, body.promise);
    const old = f.confirm();
    if (mode === "reset") {
      f.evidence.reset();
      assert.ok(await f.evidence.owns());
    } else f.evidence.forget(completed.jobId);
    f.track();
    body.resolve({ body: JSON.stringify({ job: saved }) });
    await nextTurn();
    assert.equal(await old, false);
    const next = f.confirm();
    t.mock.timers.tick(60_000);
    assert.equal(await next, false);
  }
});

it("locks a confirmed terminal even if an older read stalls past the confirmation deadline", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await observer(t);
  const stale = Promise.withResolvers();
  await f.exchange(query, stale.promise);
  await f.exchange(query);
  const first = f.confirm();
  t.mock.timers.tick(60_000);
  assert.equal(await first, true);
  stale.resolve({ body: JSON.stringify({ job: { ...saved, state: "running" } }) });
  await nextTurn();
  assert.equal(await f.confirm(), false);
});

const result = (state, updatedAt) => JSON.stringify({ job: { ...saved, state, updatedAt } });

it("confirms the newer terminal once when a later query returns old progress first", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [state, expected] of [["completed", "SUCCEEDED"], ["failed", "FAILED"]]) {
    for (const delayedBody of [false, true]) {
      const f = await observer(t);
      const finish = f.start(), body = Promise.withResolvers();
      if (delayedBody) await finish(body.promise);
      await f.exchange(query, result("running", 2));
      await nextTurn();
      const confirmed = f.evidence.confirm({ ...completed, state: expected });
      t.mock.timers.tick(5001);
      await nextTurn();
      if (delayedBody) body.resolve({ body: result(state, 3) });
      else await finish(result(state, 3));
      assert.equal(await confirmed, true);
      assert.equal(await f.evidence.confirm({ ...completed, state: expected }), false);
    }
  }
});

it("confirms immediately despite stalled queries and excludes another execution's status", async t => {
  const f = await observer(t);
  const other = JSON.stringify({ name: "openmotion_assets_use", channel: "gui", arguments: { action: "status", jobId: "other" } });
  await f.exchange(other, result("failed", 4));
  assert.equal(f.reads(), 0);
  f.start(other);
  await f.exchange(query, Promise.withResolvers().promise);
  await f.exchange(query, result("completed", 3));
  await f.exchange(query, Promise.withResolvers().promise);
  await nextTurn();
  assert.equal(await Promise.race([f.confirm(), nextTurn().then(() => "blocked")]), true);
  assert.equal(await f.confirm(), false);
});

it("does not read or confirm history without an active registration", async t => {
  const f = await observer(t, { track: false });
  await f.exchange(query, result("completed", 3));
  await nextTurn();
  assert.equal(f.reads(), 0);
  assert.equal(await f.confirm(), false);
});

it("holds an observed same-revision conflict until a fresh poll or expiry", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const state of ["SUCCEEDED", "FAILED"]) for (const resolved of [true, false]) {
    const f = await observer(t);
    await f.exchange(query, result("completed", 3));
    await f.exchange(query, result("failed", 3));
    await nextTurn();
    const confirmation = f.evidence.confirm({ ...completed, state });
    await f.exchange(query, result("running", 3));
    await f.exchange(query, result(state === "SUCCEEDED" ? "completed" : "failed", 3));
    t.mock.timers.tick(2500);
    assert.equal(await Promise.race([confirmation, nextTurn().then(() => "pending")]), "pending");
    if (resolved) await f.exchange(query, result(state === "SUCCEEDED" ? "completed" : "failed", 4));
    else t.mock.timers.tick(57_500);
    assert.equal(await confirmation, resolved);
    assert.equal(await f.confirm(), false);
  }
});

it("ignores invalid revisions without confirming a terminal or losing the known floor", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const updatedAt of [undefined, null, "4", -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(mediaOutcome({ job: { ...saved, updatedAt } }, completed.jobId), undefined);
    for (const floor of [false, true]) {
      const f = await observer(t);
      if (floor) await f.exchange(query, result("running", 3));
      await f.exchange(query, result("completed", updatedAt));
      if (floor) await f.exchange(query, result("completed", 2));
      await nextTurn();
      const confirmation = f.confirm();
      t.mock.timers.tick(60_000);
      assert.equal(await confirmation, false);
    }
  }
});
