import assert from "node:assert/strict";
import { it } from "node:test";
import * as core from "@open-design/desktop-core";
import { coordinateKernel } from "../dist/reducer/coordinate-kernel.js";

const quit = { type: "QUIT_REQUESTED", reason: "auto-update", webContentsIds: [], monotonicNowMs: 10 } as const;
const stages = (["flush-drafts", "drain-io", "stop-processes"] as const).map(stage =>
  ({ type: "QUIT_STAGE_COMPLETE", stage, attempt: 1, monotonicNowMs: 11 } as const));
const login = (accountId: string) => [
  { type: "ACCOUNT_SWITCH", targetAccountId: accountId, monotonicNowMs: 1 },
  { type: "SESSION_HYDRATED", outbox: [], accountId, monotonicNowMs: 2 },
] as const;
const job = (kind: core.OutboxTransition["kind"]) => ({
  type: "OUTBOX_EVENT", outboxId: "ob_1", monotonicNowMs: 3,
  event: { kind, accountId: "a", bindRequestId: "r", expectedRevision: "1", uploadId: "u",
    nextRevision: "2", nextBindRequestId: "r2" },
} as const);
const binding = [...login("a"), ...(["START", "VERIFIED_ON_DISK", "UPLOAD_INIT",
  "UPLOAD_COMMIT_STARTED", "UPLOAD_COMMIT_202", "FINALIZED"] as const).map(job)];
function replay(inputs: readonly core.KernelInput[]) {
  return core.replaySymbolicTrace({ schemaVersion: 1, incidentId: "shutdown", description: "", inputs });
}

it("replays a completion once after cancellation in either delivery order", () => {
  for (const drain of [true, false]) {
    const prefix = [...(drain ? login("a") : []), login("b")[0], quit];
    const complete = drain ? { type: "SESSION_DRAIN_COMPLETE", monotonicNowMs: 12 } as const : login("b")[1];
    const fail = { type: "QUIT_FLUSH_FAILED", attempt: 1, monotonicNowMs: 13 } as const;
    const control = replay([...prefix, fail, complete]);
    const delayed = replay([...prefix, complete, complete, fail]);
    assert.equal(control.finalPrefixState.session.phase, drain ? "Hydrating" : "Active");
    assert.deepEqual(delayed.finalPrefixState.session, control.finalPrefixState.session);
    assert.deepEqual(delayed.prefixEffects, control.prefixEffects);
    assert.equal(replay([...prefix, complete, ...stages]).finalPrefixState.deferredCompletion, null);
  }
});

it("blocks user rebind throughout stopping while still accepting in-flight conflicts", () => {
  for (let i = 0; i < 3; i++) {
    const prefix = [...binding, quit, ...stages.slice(0, i), job("BIND_409_CONFLICT")];
    const before = replay(prefix);
    const after = replay([...prefix, job("USER_REBIND")]);
    assert.equal(after.finalPrefixState.outbox.entries.ob_1.phase, "NEEDS_RESOLUTION");
    assert.deepEqual(after.prefixEffects, before.prefixEffects);
  }
});

it("M22 enforces the 5000 ms watchdog even if consent wins the timer race", () => {
  const [asked, effects] = coordinateKernel(core.createInitialKernelState(), { ...quit, webContentsIds: [1] });
  assert.equal(effects[0].timeoutMs, 5000);
  for (const elapsed of [4999, 5000, 5001]) {
    const monotonicNowMs = quit.monotonicNowMs + elapsed;
    const ack = { type: "WEBCONTENTS_UNLOAD_ACK", attempt: 1, webContentsId: 1, vetoed: false, monotonicNowMs } as const;
    const timeout = { type: "BEFOREUNLOAD_TIMEOUT", attempt: 1, monotonicNowMs } as const;
    const [next] = coordinateKernel(asked, ack);
    assert.equal(next.quit.phase, elapsed < 5000 ? "FlushDrafts" : "BeforeUnload");
    if (elapsed < 5000) continue;
    for (const order of [[ack, timeout], [timeout, ack]]) {
      const result = replay([{ ...quit, webContentsIds: [1] }, ...order, ...stages]);
      assert.equal(result.finalPrefixState.quit.phase, "Idle");
      assert.ok(!result.prefixEffects.some(e => e.type === "QUIT_AND_INSTALL"));
    }
  }
});

it("M23 preserves the original request, revision and upload in every committed write", () => {
  const writes = replay(binding).prefixEffects.filter(e => e.type === "PERSIST_OUTBOX").slice(-3);
  assert.deepEqual(writes.map(e => e.entry.phase), ["COMMITTING", "FINALIZING", "BINDING"]);
  for (const { entry } of writes) {
    assert.deepEqual([entry.bindRequestId, entry.expectedRevision, entry.uploadId], ["r", "1", "u"]);
  }
});

it("hands the persisted binding to the next process without consuming late 409s", () => {
  const conflict = job("BIND_409_CONFLICT");
  const { finalPrefixState: done, prefixEffects } = replay([...binding, quit, ...stages, conflict]);
  const lastWrite = prefixEffects.filter(e => e.type === "PERSIST_OUTBOX").at(-1);
  assert.equal(done.terminatedOutbox.entries.ob_1, lastWrite.entry);
  const [ignored, none] = coordinateKernel(done, conflict);
  assert.equal(ignored, done);
  assert.deepEqual(none, []);
  const fresh = { ...replay(login("a")).finalPrefixState, outbox: done.terminatedOutbox };
  const [next, writes] = coordinateKernel(fresh, conflict);
  core.assertKernelInvariants(fresh, conflict, next, writes);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].entry.phase, "NEEDS_RESOLUTION");
  assert.equal(writes[0].entry.localArtifactRetained, true);
  core.runSeededDst(1, 194, 3006);
});

it("exposes only the dispatcher for public kernel transitions", () => {
  assert.equal(typeof core.dispatchKernel, "function");
  assert.equal(Object.hasOwn(core, "coordinateKernel"), false);
});
