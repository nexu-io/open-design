import { test } from "node:test";
import assert from "node:assert/strict";
import { generation, operations, shrink, verifyGeneration } from "./model.mjs";

test("seeds replay the same operations, targets, delays and outbox interleavings", () => {
  for (let seed = 0; seed < 5000; seed++) {
    const events = generation(seed);
    assert.deepEqual(events, generation(seed));
    assert.equal(verifyGeneration(events), "SUCCEEDED");
  }
  assert.deepEqual(operations(12), operations(12));
  assert.notDeepEqual(operations(12), operations(13));
  assert.equal(new Set(operations(12).map(([name]) => name)).size, 17);
});

test("minimization retains ordered preconditions, not just the terminal action", async () => {
  const trace = ["link", "type", "clear", "switch", "reload", "type", "link"];
  const reproduces = async candidate => candidate.includes("type") && candidate.indexOf("type") < candidate.indexOf("reload");
  assert.deepEqual(await shrink(trace, reproduces), ["type", "reload"]);
});

test("late foreign success cannot advance a locally binding job", () => {
  const path = ["START", "VERIFIED_ON_DISK", "UPLOAD_INIT", "UPLOAD_COMMIT_STARTED", "UPLOAD_COMMIT_202", "FINALIZED"];
  const trace = path.map(kind => ({ kind }));
  trace.push({ kind: "BIND_OK", fault: "foreign" });
  assert.equal(verifyGeneration(trace), "BINDING");
  trace.push({ kind: "BIND_OK" });
  assert.equal(verifyGeneration(trace), "SUCCEEDED");
});
