import assert from "node:assert/strict";
import { reduceOutboxSlice } from "@open-design/desktop-core";

export function rng(seed) {
  return n => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * n);
}

// Remove chunks first, then individual operations to a fixed point. Preserve the failure class.
export async function shrink(trace, reproduces) {
  let size = Math.ceil(trace.length / 2);
  while (size > 0) {
    let changed = false;
    for (let i = 0; i < trace.length; i += size) {
      const candidate = trace.slice(0, i).concat(trace.slice(i + size));
      if (candidate.length && await reproduces(candidate)) {
        trace = candidate;
        changed = true;
        break;
      }
    }
    if (!changed) size = Math.floor(size / 2);
  }
  return trace;
}

const events = ["START", "VERIFIED_ON_DISK", "UPLOAD_INIT", "UPLOAD_COMMIT_STARTED", "UPLOAD_COMMIT_202", "FINALIZED", "BIND_OK"];
const phases = ["EXECUTING", "VERIFIED_ON_DISK", "UPLOADING", "COMMITTING", "FINALIZING", "BINDING", "SUCCEEDED"];
export function generation(seed) {
  const random = rng(seed);
  const trace = [];
  for (const kind of events) {
    trace.push({ kind });
    for (let j = random(5) + 1; j; --j) {
      trace.push({ kind: events[random(events.length)], fault: ["foreign", "stale", "duplicate"][random(3)] });
    }
    trace.push({ kind, fault: "duplicate" });
  }
  return trace;
}

export function verifyGeneration(trace) {
  let state = { entries: {} }, step = -1, starts = 0, commits = 0;
  for (const { kind, fault } of trace) {
    const event = { kind, accountId: fault === "foreign" ? "B" : "A", expectedRevision: "r",
      bindRequestId: "request", uploadId: fault === "stale" ? "old" : "upload" };
    // Deliver only late callbacks from other accounts or uploads, never a different valid initializer.
    if (fault === "foreign" && step < 0 || fault === "stale" && ![3, 4, 5].includes(events.indexOf(kind))) continue;
    const before = step;
    const index = events.indexOf(kind);
    if (!["foreign", "stale"].includes(fault) && (index === step + 1 || index === 4 && step === 2)) step = index;
    const [next, writes] = reduceOutboxSlice(state, { type: "OUTBOX_EVENT", outboxId: "job", event });
    state = next;
    assert.equal(state.entries.job?.phase, phases[step], "outbox phase");
    if (step < 0) continue;
    assert.equal(state.entries.job.accountId, "A", "account isolation");
    if (step !== before) assert.equal(writes.length, 1, "missing transition");
    for (const write of writes) {
      assert.equal(write.entry.bindRequestId, "request");
      if (write.entry.phase === "EXECUTING") starts++;
      if (write.entry.phase === "COMMITTING") commits++;
    }
    assert.equal(starts, 1, "duplicate submission");
    assert.ok(commits <= 1, "duplicate upload commit");
  }
  return phases[step];
}

export function operations(seed) {
  const random = rng(seed);
  const actions = ["open", "input", "clear", "close", "quit", "switch", "refresh", "reload", "link",
    "minimize", "fullscreen", "sleep", "offline", "ipc", "generate", "download", "update"];
  const sequence = [];
  while (actions.length) sequence.push(actions.splice(random(actions.length), 1)[0]);
  for (let i = 0; i < 10; i++) sequence.push(sequence[random(sequence.length)]);
  return sequence.map(op => [op, random(65536), random(25)]);
}
