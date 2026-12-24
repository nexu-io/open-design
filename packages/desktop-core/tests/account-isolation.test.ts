import assert from "node:assert/strict";
import { it } from "node:test";
import {
  checkKernelInvariants, coordinateKernel, createInitialKernelState, reduceOutboxSlice,
  type KernelInput, type OutboxTransition,
} from "@open-design/desktop-core";

const switchTo = (targetAccountId: string | null) =>
  ({ type: "ACCOUNT_SWITCH", targetAccountId, monotonicNowMs: 1 }) as const;
const hydrated = (accountId: string) =>
  ({ type: "SESSION_HYDRATED", accountId, monotonicNowMs: 2 }) as const;
const drain = { type: "SESSION_DRAIN_COMPLETE", monotonicNowMs: 3 } as const;
const link = { type: "DEEPLINK", url: "od://project/private", source: "cold", monotonicNowMs: 3 } as const;
const job = (event: OutboxTransition, outboxId = "shared") =>
  ({ type: "OUTBOX_EVENT", outboxId, event, monotonicNowMs: 4 }) as const;
const start = (accountId: string, id?: string) => job({
  kind: "START", accountId, bindRequestId: "original", expectedRevision: "1",
}, id);

function simulation() {
  let state = createInitialKernelState();
  function step(input: KernelInput) {
    const [next, effects] = coordinateKernel(state, input);
    assert.deepEqual(checkKernelInvariants(state, input, next, effects), []);
    state = next;
    return effects;
  }
  step(switchTo("a"));
  step(hydrated("a"));
  return { step, get state() { return state; } };
}

it("unloads account work and rejects late callbacks even after an ID is reused", () => {
  const s = simulation();
  s.step(start("a"));
  const old = s.state.outbox.entries.shared!;
  s.step(switchTo("b"));
  const late = job({ kind: "VERIFIED_ON_DISK", accountId: "a" });
  assert.deepEqual(s.step(late), []);
  s.step(drain);
  assert.deepEqual(Object.keys(s.state.outbox.entries), []);
  s.step(hydrated("b"));
  assert.deepEqual(s.step(late), []);
  assert.deepEqual(s.step(start("a")), []);
  s.step(start("b"));
  assert.deepEqual(s.step(late), []);
  assert.equal(s.state.outbox.entries.shared?.phase, "EXECUTING");
  assert.equal(s.state.outbox.entries.shared?.accountId, "b");
  assert.equal(old.accountId, "a");
  assert.equal(s.step(job({ kind: "VERIFIED_ON_DISK", accountId: "b" }))[0]?.type, "PERSIST_OUTBOX");
});

it("never overwrites another owner's interrupted job or progresses it in safe mode", () => {
  const s = simulation();
  s.step(start("a"));
  s.step(job({ kind: "SIMULATED_KILL_9", accountId: "a" }));
  const outbox = s.state.outbox;
  assert.deepEqual(reduceOutboxSlice(outbox, start("b")), [outbox, []]);
  for (let i = 0; i < 3; i++) s.step({ type: "BOOT_CRASH_BEFORE_GUI", monotonicNowMs: 5 });
  assert.deepEqual(s.step(job({ kind: "VERIFIED_ON_DISK", accountId: "a" })), []);
  assert.equal(s.state.outbox, outbox);
});

it("drops deferred links on logout or a changed hydration target and ignores stale hydration", () => {
  for (const logout of [true, false]) {
    let [state] = coordinateKernel(createInitialKernelState(), switchTo("a"));
    [state] = coordinateKernel(state, link);
    if (logout) [state] = coordinateKernel(state, switchTo(null));
    [state] = coordinateKernel(state, switchTo("b"));
    assert.deepEqual(state.session.deferredDeepLinks, []);
    const [unchanged, effects] = coordinateKernel(state, hydrated("a"));
    assert.equal(unchanged.session, state.session);
    assert.deepEqual(effects, []);
    const [ready, replay] = coordinateKernel(unchanged, hydrated("b"));
    assert.equal(ready.session.activeAccountId, "b");
    assert.deepEqual(replay, []);
  }
});

it("discards the prior drain target's queue and replays only the current target's links", () => {
  const s = simulation();
  s.step(switchTo("b"));
  s.step(link);
  s.step(switchTo("c"));
  s.step(drain);
  s.step({ ...link, url: "od://project/current" });
  assert.deepEqual(s.step(hydrated("c")), [
    { type: "ROUTE_DEEPLINK", url: "od://project/current", ordering: "concurrent" },
  ]);
});

it("requires a fresh bind request ID and persists it together with the revision", () => {
  const s = simulation();
  s.step(start("a"));
  s.step(job({ kind: "VERIFIED_ON_DISK", accountId: "a" }));
  s.step(job({ kind: "UPLOAD_INIT", accountId: "a", uploadId: "upload" }));
  for (const kind of ["UPLOAD_COMMIT_202", "FINALIZED", "BIND_409_CONFLICT"] as const) {
    s.step(job({ kind, accountId: "a" }));
  }
  const rebind = (nextBindRequestId: string) => job({
    kind: "USER_REBIND", accountId: "a", nextRevision: "2", nextBindRequestId,
  });
  for (const id of ["", " ", "original"]) assert.deepEqual(s.step(rebind(id)), []);
  const [effect] = s.step(rebind("fresh"));
  assert.equal(effect?.type, "PERSIST_OUTBOX");
  if (effect?.type === "PERSIST_OUTBOX") {
    assert.equal(effect.entry.bindRequestId, "fresh");
    assert.equal(effect.entry.expectedRevision, "2");
    assert.equal(effect.entry.phase, "BINDING");
  }
  assert.deepEqual(s.step(rebind("fresh")), []);
});

it("supports outbox IDs that coincide with inherited object keys", () => {
  const s = simulation();
  for (const id of ["constructor", "toString", "__proto__"]) {
    assert.equal(s.step(start("a", id))[0]?.type, "PERSIST_OUTBOX");
    assert.ok(Object.hasOwn(s.state.outbox.entries, id));
    assert.equal(s.state.outbox.entries[id]?.phase, "EXECUTING");
  }
});

it("preserves an in-flight 409 in safe mode without permitting a new bind", () => {
  const s = simulation();
  s.step(start("a"));
  s.step(job({ kind: "VERIFIED_ON_DISK", accountId: "a" }));
  s.step(job({ kind: "UPLOAD_INIT", accountId: "a", uploadId: "upload" }));
  s.step(job({ kind: "UPLOAD_COMMIT_202", accountId: "a" }));
  s.step(job({ kind: "FINALIZED", accountId: "a" }));
  for (let i = 0; i < 3; i++) s.step({ type: "BOOT_CRASH_BEFORE_GUI", monotonicNowMs: 5 });
  assert.equal(s.state.boot.safeModeActive, true);
  const [effect] = s.step(job({ kind: "BIND_409_CONFLICT", accountId: "a" }));
  assert.equal(effect?.type, "PERSIST_OUTBOX");
  assert.equal(s.state.outbox.entries.shared?.phase, "NEEDS_RESOLUTION");
  assert.equal(s.state.outbox.entries.shared?.localArtifactRetained, true);
  assert.deepEqual(s.step(job({
    kind: "USER_REBIND", accountId: "a", nextRevision: "2", nextBindRequestId: "new",
  })), []);
});
