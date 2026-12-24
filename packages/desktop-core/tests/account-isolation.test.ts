import assert from "node:assert/strict";
import { coordinateKernel } from "../dist/reducer/coordinate-kernel.js";
import { it } from "node:test";
import {
  checkKernelInvariants, createInitialKernelState, reduceOutboxSlice,
  type KernelInput, type OutboxTransition,
} from "@open-design/desktop-core";

const switchTo = (targetAccountId: string | null) =>
  ({ type: "ACCOUNT_SWITCH", targetAccountId, monotonicNowMs: 1 }) as const;
const hydrated = (accountId: string, hydrationId = 1) =>
  ({ type: "SESSION_HYDRATED", hydrationId, outbox: [], accountId, monotonicNowMs: 2 }) as const;
const drain = { type: "SESSION_DRAIN_COMPLETE", monotonicNowMs: 3 } as const;
const link = { type: "DEEPLINK", url: "od://project/private", source: "cold", monotonicNowMs: 3 } as const;
const job = (event: OutboxTransition, outboxId = "shared") =>
  ({ type: "OUTBOX_EVENT", outboxId, event, monotonicNowMs: 4 }) as const;
const start = (accountId: string, id?: string) => job({
  kind: "START", accountId, bindRequestId: id ?? "original", expectedRevision: "1",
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
  s.step(hydrated("b", 2));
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
    const [ready, replay] = coordinateKernel(unchanged, hydrated("b", 2));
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
  assert.deepEqual(s.step(hydrated("c", 2)), [
    { type: "ROUTE_DEEPLINK", url: "od://project/current", ordering: "concurrent" },
  ]);
});

it("requires a fresh bind request ID and persists it together with the revision", () => {
  const s = simulation();
  s.step(start("a"));
  s.step(job({ kind: "VERIFIED_ON_DISK", accountId: "a" }));
  s.step(job({ kind: "UPLOAD_INIT", accountId: "a", uploadId: "upload" }));
  for (const kind of ["UPLOAD_COMMIT_202", "FINALIZED", "BIND_409_CONFLICT"] as const) {
    s.step(progress(kind));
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
  s.step(progress("UPLOAD_COMMIT_202"));
  s.step(progress("FINALIZED"));
  for (let i = 0; i < 3; i++) s.step({ type: "BOOT_CRASH_BEFORE_GUI", monotonicNowMs: 5 });
  assert.equal(s.state.boot.safeModeActive, true);
  const [effect] = s.step(progress("BIND_409_CONFLICT"));
  assert.equal(effect?.type, "PERSIST_OUTBOX");
  assert.equal(s.state.outbox.entries.shared?.phase, "NEEDS_RESOLUTION");
  assert.equal(s.state.outbox.entries.shared?.localArtifactRetained, true);
  assert.deepEqual(s.step(job({
    kind: "USER_REBIND", accountId: "a", nextRevision: "2", nextBindRequestId: "new",
  })), []);
});

const progress = (kind: OutboxTransition["kind"], bindRequestId = "original", uploadId = "upload", accountId = "a") =>
  job({ kind, accountId, bindRequestId, uploadId });
const rebind = (nextBindRequestId: string, nextRevision = "2") =>
  job({ kind: "USER_REBIND", accountId: "a", nextBindRequestId, nextRevision });
const steps = ["VERIFIED_ON_DISK", "UPLOAD_INIT", "UPLOAD_COMMIT_STARTED", "UPLOAD_COMMIT_202", "FINALIZED"] as const;
function binding() {
  const s = simulation();
  s.step(start("a"));
  for (const kind of steps) s.step(progress(kind));
  return s;
}

it("restores seven durable phases before accepting an A-B-A duplicate START", () => {
  for (const [i, phase] of ["VERIFIED_ON_DISK", "UPLOADING", "COMMITTING", "FINALIZING",
    "BINDING", "NEEDS_RESOLUTION", "SUCCEEDED"].entries()) {
    const s = simulation();
    s.step(start("a"));
    for (const kind of steps.slice(0, i + 1)) s.step(progress(kind));
    if (i > 4) s.step(progress(i === 5 ? "BIND_409_CONFLICT" : "BIND_OK"));
    const entry = s.state.outbox.entries.shared!;
    assert.equal(entry.phase, phase);
    s.step(switchTo("b"));
    s.step(drain);
    s.step({ ...hydrated("b", 2), outbox: [entry] });
    assert.equal(s.state.session.phase, "Hydrating");
    s.step(hydrated("b", 2));
    s.step(switchTo("a"));
    s.step(drain);
    s.step({ ...hydrated("a", 3), outbox: [entry, entry] });
    assert.equal(s.state.session.phase, "Hydrating");
    s.step({ ...hydrated("a", 3), outbox: [entry] });
    assert.deepEqual(s.step(start("a")), []);
    assert.deepEqual(s.state.outbox.entries.shared, entry);
  }
});

it("makes COMMITTING durable and ignores stale upload responses", () => {
  const s = simulation();
  s.step(start("a"));
  s.step(progress("VERIFIED_ON_DISK"));
  s.step(progress("UPLOAD_INIT"));
  assert.deepEqual(s.step(progress("UPLOAD_COMMIT_202", "original", "old")), []);
  assert.equal(s.step(progress("UPLOAD_COMMIT_STARTED"))[0]?.entry.phase, "COMMITTING");
  assert.deepEqual(s.step(progress("SIMULATED_KILL_9")), []);
  assert.deepEqual(s.step(progress("UPLOAD_COMMIT_202", "original", "old")), []);
  s.step(progress("UPLOAD_COMMIT_202"));
  assert.deepEqual(s.step(progress("FINALIZED", "original", "old")), []);
  assert.equal(s.state.outbox.entries.shared.phase, "FINALIZING");
});

it("keeps stale OK and 409 callbacks out of a fresh bind", () => {
  const s = binding();
  s.step(progress("BIND_409_CONFLICT"));
  s.step(rebind("second"));
  for (const kind of ["BIND_OK", "BIND_409_CONFLICT"] as const) assert.deepEqual(s.step(progress(kind)), []);
  assert.equal(s.step(progress("BIND_OK", "second"))[0]?.entry.phase, "SUCCEEDED");
});

it("never reuses prior or sibling keys, even after a second conflict", () => {
  const s = binding();
  s.step(job({ ...start("a").event, bindRequestId: "sibling" }, "another"));
  s.step(progress("BIND_409_CONFLICT"));
  s.step(rebind("second"));
  s.step(progress("BIND_409_CONFLICT", "second"));
  for (const id of ["original", "sibling", "second"]) assert.deepEqual(s.step(rebind(id, "3")), []);
  assert.deepEqual(s.step(rebind("third", " ")), []);
  assert.equal(s.step(rebind("third", "3"))[0]?.entry.bindRequestId, "third");
});

it("distinguishes a foreign 409 from a current conflict without weakening either oracle", () => {
  const s = binding();
  const before = s.state;
  const foreign = progress("BIND_409_CONFLICT", "original", "upload", "b");
  assert.deepEqual(s.step(foreign), []);
  const current = progress("BIND_409_CONFLICT");
  assert.ok(checkKernelInvariants(before, current, before, []).some(v => v.code === "INV_4_409_NOT_NEEDS_RESOLUTION"));
  const effects = s.step(current);
  assert.ok(checkKernelInvariants(before, foreign, s.state, effects).some(v => v.code === "INV_2_FOREIGN_PROGRESS"));
});

it("accepts only a same-key same-revision retry after an interrupted execution", () => {
  const s = simulation();
  s.step(start("a"));
  s.step(progress("SIMULATED_KILL_9"));
  assert.deepEqual(s.step(job({ ...start("a").event, expectedRevision: "v2" })), []);
  assert.deepEqual(s.step(job({ ...start("a").event, bindRequestId: "changed" })), []);
  assert.equal(s.step(start("a"))[0]?.entry.phase, "EXECUTING");
});

it("L3 accepts a hydration exactly once when the target changes from A to B and back", () => {
  const [first, effects] = coordinateKernel(createInitialKernelState(), switchTo("a"));
  const old = effects[0];
  assert.equal(old?.type, "HYDRATE_ACCOUNT");
  const [other] = coordinateKernel(first, switchTo("b"));
  const [pending, requests] = coordinateKernel(other, switchTo("a"));
  const current = requests[0];
  assert.equal(current?.type, "HYDRATE_ACCOUNT");
  assert.notEqual(current.hydrationId, old.hydrationId);
  const [queued] = coordinateKernel(pending, link);
  for (const hydrationId of [undefined, old.hydrationId, current.hydrationId + 1]) {
    const [ignored, none] = coordinateKernel(queued, { ...hydrated("a"), hydrationId });
    assert.equal(ignored.session, queued.session);
    assert.equal(ignored.outbox, queued.outbox);
    assert.deepEqual(none, []);
  }
  const fresh = { ...hydrated("a"), hydrationId: current.hydrationId };
  const [active, routes] = coordinateKernel(queued, fresh);
  assert.equal(active.session.phase, "Active");
  assert.equal(routes.length, 1);
  const [duplicate, none] = coordinateKernel(active, fresh);
  assert.equal(duplicate.session, active.session);
  assert.equal(duplicate.outbox, active.outbox);
  assert.deepEqual(none, []);
});
