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
  for (const patch of [{ id: "other" }, { modality: "image" }, { savePending: true }, { libraryAssets: [] },
    { libraryAssets: [{}] }, { library: { conversationId: "agent" } }, { state: "running" }]) {
    assert.equal(mediaOutcome({ job: { ...job, ...patch } }, id), undefined);
  }
  assert.equal(mediaOutcome({ jobs: [job, job] }, id), undefined);
  assert.equal(mediaOutcome({ job: { ...job, modality: "audio" } }, "opengame/audio/abc"), undefined);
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
