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
  const job = { id: "abc", modality: "video", state: "completed", libraryAssets: [{ assetId: "a", versionId: "b" }] };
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

const saved = { id: "render", modality: "image", state: "completed", libraryAssets: [{ assetId: "a", versionId: "b" }] };
const completed = { jobId: "opengame/image/render", state: "SUCCEEDED", seq: 1 };
const query = JSON.stringify({ name: "openmotion_assets_use", channel: "gui", arguments: { action: "jobs" } });
const invalid = ["null", "[]", "42", '"jobs"', "true", "false", "{}", "bad"];

async function observer(t) {
  const { observeJobs } = await import("../dist/job-evidence.js");
  const url = "https://open-design.ai/studio/create/text-to-image";
  const api = "https://open-design.ai/studio/motion-api/phase1/call";
  const frame = { id: "main", loaderId: "doc" };
  const response = { securityState: "secure", remoteIPAddress: "127.0.0.1", status: 200,
    fromDiskCache: false, fromServiceWorker: false };
  let body, reads = 0;
  const client = Object.assign(new EventEmitter(), {
    attach() {}, isAttached: () => false,
    async sendCommand(name) {
      if (name === "Page.getFrameTree") return { frameTree: { frame } };
      if (name === "Network.getResponseBody") { reads++; return { body }; }
    },
  });
  const view = Object.assign(new EventEmitter(), { debugger: client, isDestroyed: () => false, mainFrame: {} });
  const evidence = observeJobs(view, url, "studio", () => {}, () => assert.fail("unexpected revocation"));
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
  evidence.track(completed.jobId);
  return {
    reads: () => reads,
    confirm: () => evidence.confirm(completed),
    async exchange(postData, result = JSON.stringify({ job: saved })) {
      body = result;
      const fetch = { requestId: "fetch", type: "Fetch" };
      emit("requestWillBeSent", { ...fetch, request: { method: "POST", url: api, postData } });
      emit("responseReceived", { ...fetch, response: { ...response, url: api, mimeType: "application/json" } });
      emit("loadingFinished", fetch);
      await Promise.resolve();
    },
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
    [{ job: { ...saved, savePending: true } }, false],
    [{ jobs: [saved, saved] }, false],
    [{ job: { ...saved, id: "another" } }, true],
  ]) {
    const f = await observer(t);
    await f.exchange(query);
    await f.exchange(query, JSON.stringify(update));
    const confirmation = f.confirm();
    t.mock.timers.tick(1000);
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
