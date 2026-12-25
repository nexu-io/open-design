import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { it } from "node:test";
import { trackMainWindows } from "../dist/window-health.js";

it("tracks only the first show and accepts confirmed crashes in replacement account windows", () => {
  const facts = [];
  const reports = { record: fact => facts.push(fact) };
  const track = trackMainWindows(reports);
  const window = () => Object.assign(new EventEmitter(), { webContents: new EventEmitter() });
  const first = window();
  assert.equal(track(first), reports);
  first.emit("ready-to-show");
  assert.deepEqual(facts, []);
  first.emit("show");
  first.emit("show");
  const replacement = window();
  assert.equal(track(replacement), undefined);
  replacement.emit("show");
  for (const reason of ["abnormal-exit", "killed", "clean-exit", "launch-failed"]) {
    replacement.webContents.emit("render-process-gone", {}, { reason });
  }
  assert.deepEqual(facts, ["shown"]);
  for (const reason of ["crashed", "oom"]) replacement.webContents.emit("render-process-gone", {}, { reason });
  assert.deepEqual(facts, ["shown", "window-crash", "window-crash"]);
  const disabled = window();
  assert.equal(trackMainWindows()(disabled), undefined);
  assert.equal(disabled.webContents.listenerCount("render-process-gone"), 0);
});
