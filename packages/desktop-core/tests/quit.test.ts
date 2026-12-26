import assert from "node:assert/strict";
import { it } from "node:test";
import { coordinateKernel } from "../dist/reducer/coordinate-kernel.js";
import {
  checkKernelInvariants, createInitialKernelState, windowCloseAction, type KernelInput,
} from "@open-design/desktop-core";

const request = {
  type: "QUIT_REQUESTED", reason: "auto-update", webContentsIds: [1], monotonicNowMs: 1,
} as const;
const ack = {
  type: "WEBCONTENTS_UNLOAD_ACK", attempt: 1, webContentsId: 1, vetoed: false, monotonicNowMs: 2,
} as const;

it("keeps the install decision through duplicate quits and late vetoes", () => {
  let state = createInitialKernelState();
  const duplicate = { ...request, reason: "user-quit" } as const;
  const inputs: KernelInput[] = [
    request, ack,
    { type: "QUIT_STAGE_COMPLETE", stage: "flush-drafts", attempt: 1, monotonicNowMs: 3 },
    { type: "QUIT_STAGE_COMPLETE", stage: "drain-io", attempt: 1, monotonicNowMs: 4 },
  ];
  for (const input of inputs) {
    [state] = coordinateKernel(state, input);
    const [next, effects] = coordinateKernel(state, duplicate);
    assert.deepEqual(next.quit, state.quit);
    assert.deepEqual(effects, []);
  }
  assert.equal(state.quit.phase, "StopProcesses");
  const broken = { ...state, quit: { ...state.quit, phase: "BeforeUnload" as const, pendingUpdateInstall: false } };
  assert.equal(checkKernelInvariants(state, duplicate, broken, [])[0]?.code, "INV_1_QUIT_REENTERED");
  [state] = coordinateKernel(state, { ...ack, vetoed: true });
  const finish = { type: "QUIT_STAGE_COMPLETE", stage: "stop-processes", attempt: 1, monotonicNowMs: 5 } as const;
  const [done, effects] = coordinateKernel(state, finish);
  assert.deepEqual(effects, [{ type: "QUIT_AND_INSTALL", attempt: 1, installUpdate: true, ordering: "serial" }]);
  assert.deepEqual(coordinateKernel(done, finish), [done, []]);
});

it("aborts safely on timeout or flush failure and ignores stale failures on retry", () => {
  for (const type of ["BEFOREUNLOAD_TIMEOUT", "QUIT_FLUSH_FAILED"] as const) {
    let state = createInitialKernelState();
    for (let attempt = 1; attempt <= 2; attempt++) {
      [state] = coordinateKernel(state, request);
      if (type === "QUIT_FLUSH_FAILED") [state] = coordinateKernel(state, { ...ack, attempt });
      const lateSuccess = type === "BEFOREUNLOAD_TIMEOUT"
        ? { ...ack, attempt: attempt - 1 }
        : { type: "QUIT_STAGE_COMPLETE", stage: "flush-drafts", attempt: attempt - 1, monotonicNowMs: 5 } as const;
      assert.deepEqual(coordinateKernel(state, lateSuccess)[0].quit, state.quit);
      const failure = { type, attempt, monotonicNowMs: 5001 };
      const [stale] = coordinateKernel(state, { ...failure, attempt: attempt - 1 });
      assert.deepEqual(stale.quit, state.quit);
      const [next, effects] = coordinateKernel(state, failure);
      assert.equal(next.quit.phase, "Idle");
      assert.equal(next.quit.pendingUpdateInstall, false);
      assert.deepEqual(effects, []);
      assert.deepEqual(next.session, state.session);
      [state] = coordinateKernel(next, { type: "QUIT_STAGE_COMPLETE", stage: "flush-drafts", attempt, monotonicNowMs: 5002 });
      assert.equal(state.quit.phase, "Idle");
    }
  }
});

const stages = ["flush-drafts", "drain-io", "stop-processes"] as const;

function simulation() {
  let state = createInitialKernelState();
  function step(input: KernelInput) {
    const [next, effects] = coordinateKernel(state, input);
    assert.deepEqual(checkKernelInvariants(state, input, next, effects), []);
    state = next;
    return effects;
  }
  function finish(attempt: number) {
    return stages.flatMap((stage) => step({
      type: "QUIT_STAGE_COMPLETE", stage, attempt, monotonicNowMs: 6000,
    })).filter((effect) => effect.type === "QUIT_AND_INSTALL").map((effect) => effect.installUpdate);
  }
  return { step, finish, get quit() { return state.quit; } };
}

for (const vetoed of [false, true]) {
  it(`Q1 rejects untagged ACK (veto=${vetoed}) after a timed out prompt`, () => {
    const s = simulation();
    s.step({ ...request, reason: "user-quit" });
    s.step({ type: "BEFOREUNLOAD_TIMEOUT", attempt: 1, monotonicNowMs: 5001 });
    s.step({ ...request, monotonicNowMs: 5002 });
    // Simulate a legacy runtime sender bypassing the TypeScript contract.
    s.step({ type: "WEBCONTENTS_UNLOAD_ACK", webContentsId: 1, vetoed, monotonicNowMs: 5003 } as KernelInput);
    s.step({ ...ack, vetoed: !vetoed, attempt: 2, monotonicNowMs: 5004 });
    assert.deepEqual(s.finish(2), vetoed ? [true] : []);
  });
}

it("Q2 rejects untagged flush completion before a fresh failure", () => {
  const s = simulation();
  s.step({ ...request, reason: "user-quit", webContentsIds: [] });
  s.step({ type: "QUIT_FLUSH_FAILED", attempt: 1, monotonicNowMs: 2 });
  s.step({ ...request, webContentsIds: [], monotonicNowMs: 3 });
  s.step({ type: "QUIT_STAGE_COMPLETE", stage: "flush-drafts", monotonicNowMs: 4 } as KernelInput);
  s.step({ type: "QUIT_FLUSH_FAILED", attempt: 2, monotonicNowMs: 5 });
  assert.deepEqual(s.finish(2), []);
  assert.equal(s.quit.phase, "Idle");
});

for (const depth of [0, 1, 2, 3]) {
  it(`Q3 limits OS takeover at depth ${depth} without restarting work`, () => {
    const s = simulation();
    s.step(request);
    if (depth) s.step({ ...ack, attempt: 1 });
    for (const stage of stages.slice(0, Math.max(0, depth - 1))) {
      s.step({ type: "QUIT_STAGE_COMPLETE", stage, attempt: 1, monotonicNowMs: 3 });
    }
    const takeover = { ...request, reason: "os-session-end", monotonicNowMs: 100 } as const;
    const effects = s.step(takeover);
    const attempt = depth ? 1 : 2;
    assert.deepEqual(s.step({ ...takeover, monotonicNowMs: 200 }), []);
    const remaining = stages.slice(Math.max(0, depth - 1)).flatMap((stage, i) => s.step({
      type: "QUIT_STAGE_COMPLETE", stage, attempt, monotonicNowMs: 2800 + i * 300,
    }));
    const budgets = remaining.flatMap((effect) => "budgetMs" in effect ? [effect.budgetMs] : []);
    assert.ok(budgets.reduce((sum, ms) => sum + ms, 0) <= 300);
    assert.equal(s.quit.osDeadlineMs, 3100);
    assert.equal(effects.length, 1);
    assert.equal(effects[0]?.type, depth ? "TIGHTEN_QUIT_DEADLINE" : "FLUSH_SQLITE");
    assert.ok([...effects, ...remaining].every((e) => "attempt" in e && e.attempt === attempt));
    assert.deepEqual(remaining.at(-1), {
      type: "QUIT_AND_INSTALL", installUpdate: depth > 0, attempt, ordering: "serial",
    });
  });
}

it("rejects missing or stale attempt numbers at every live stage", () => {
  const s = simulation();
  const [ask] = s.step(request);
  assert.equal(ask?.type, "ASK_WEBCONTENTS_BEFOREUNLOAD");
  assert.equal(ask?.attempt, 1);
  const [flush] = s.step(ack);
  assert.equal(flush?.type, "FLUSH_SQLITE");
  assert.equal(flush?.attempt, 1);
  for (const stage of stages) {
    const before = s.quit;
    const event = { type: "QUIT_STAGE_COMPLETE", stage, monotonicNowMs: 3 } as const;
    assert.deepEqual(s.step(event as KernelInput), []);
    assert.deepEqual(s.step({ ...event, attempt: 0 }), []);
    assert.equal(s.quit, before);
    s.step({ ...event, attempt: 1 });
  }
  assert.equal(s.quit.phase, "Terminated");
});

it("keeps outstanding windows pending when an empty duplicate quit arrives", () => {
  const s = simulation();
  s.step({ ...request, webContentsIds: [1, 2] });
  s.step(ack);
  assert.deepEqual(s.step({ ...request, reason: "user-quit", webContentsIds: [] }), []);
  assert.deepEqual(s.quit.pendingWebContentsIds, [2]);
  s.step({ ...ack, webContentsId: 2, vetoed: true });
  assert.equal(s.quit.phase, "Idle");
  assert.deepEqual(s.finish(1), []);
});

it("blocks new jobs, session callbacks, update feeds and wake work after consent", () => {
  const initial = createInitialKernelState();
  for (const phase of ["FlushDrafts", "DrainIo", "StopProcesses"] as const) {
    const state = {
      ...initial,
      quit: { ...initial.quit, phase, attempt: 1 },
      session: { ...initial.session, phase: "Active" as const, activeAccountId: "a" },
    };
    const events: KernelInput[] = [
      { type: "OUTBOX_EVENT", outboxId: "late", event: {
        kind: "START", accountId: "a", bindRequestId: "r", expectedRevision: "1",
      }, monotonicNowMs: 1 },
      { type: "POWER_RESUMED", sleepDurationMs: 30_000, clockSkewMs: 500_000, monotonicNowMs: 1 },
      { type: "UPDATE_FEED_SEEN", version: "2", listedInReleasesJson: false,
        arm64MigrationEnabled: false, monotonicNowMs: 1 },
      { type: "SESSION_DRAIN_COMPLETE", monotonicNowMs: 1 },
      { type: "SESSION_HYDRATED", accountId: "b", monotonicNowMs: 1 },
    ];
    for (const input of events) {
      const before = input.type === "SESSION_DRAIN_COMPLETE" || input.type === "SESSION_HYDRATED"
        ? { ...state, session: {
          ...state.session, pendingAccountId: "b", deferredDeepLinks: ["od://project"],
          phase: input.type === "SESSION_DRAIN_COMPLETE" ? "Draining" as const : "Hydrating" as const,
        } } : state;
      const [next, effects] = coordinateKernel(before, input);
      assert.deepEqual(effects, [], input.type);
      assert.deepEqual({ ...next, deferredCompletion: null }, { ...before, lastMonotonicMs: 1 });
      assert.deepEqual(checkKernelInvariants(before, input, next, effects), []);
    }
  }
});

it("detects install intent changes at acceptance and every successful stage", () => {
  for (const reason of ["auto-update", "user-quit"] as const) {
    let state = createInitialKernelState();
    const inputs: KernelInput[] = [{ ...request, reason }, ack, ...stages.map((stage) => ({
      type: "QUIT_STAGE_COMPLETE" as const, stage, attempt: 1, monotonicNowMs: 3,
    }))];
    for (const input of inputs) {
      const [next, effects] = coordinateKernel(state, input);
      const flipped = { ...next, quit: { ...next.quit, pendingUpdateInstall: !next.quit.pendingUpdateInstall } };
      assert.ok(checkKernelInvariants(state, input, flipped, effects)
        .some((v) => v.code === "INV_1_INSTALL_INTENT"), input.type);
      state = next;
    }
  }
});

it("checks stale vetoes separately from current vetoes and cancels multi-window timeouts", () => {
  const [state] = coordinateKernel(createInitialKernelState(), { ...request, webContentsIds: [1, 2] });
  const veto = { ...ack, vetoed: true };
  const missing = { ...veto, attempt: undefined };
  const [unchanged, ignored] = coordinateKernel(state, missing);
  assert.equal(unchanged.quit, state.quit);
  assert.deepEqual(checkKernelInvariants(state, missing, unchanged, ignored), []);
  const [cancelled] = coordinateKernel(state, veto);
  assert.equal(checkKernelInvariants(state, veto, state, [])[0]?.code, "INV_1_VETO_NOT_ABORTED");
  assert.equal(checkKernelInvariants(state, { ...veto, attempt: 0 }, cancelled, [])[0]?.code, "INV_1_STALE_QUIT");
  const [timedOut] = coordinateKernel(state, { type: "BEFOREUNLOAD_TIMEOUT", attempt: 1, monotonicNowMs: 5001 });
  assert.equal(timedOut.quit.phase, "Idle");
  assert.equal(timedOut.quit.pendingUpdateInstall, false);
});

for (const settled of [false, true]) {
  it(`requires agent cleanup before installing (settled=${settled})`, () => {
    const s = simulation();
    s.step(request);
    s.step(ack);
    const cleanup = { type: "QUIT_AGENT_CLEANUP", attempt: 1, settled, monotonicNowMs: 5 } as const;
    s.step(cleanup);
    assert.ok(s.quit.pendingUpdateInstall);
    for (const stage of ["flush-drafts", "drain-io"] as const) {
      s.step({ type: "QUIT_STAGE_COMPLETE", stage, attempt: 1, monotonicNowMs: 6 });
    }
    s.step({ ...cleanup, attempt: 0, settled: false });
    assert.ok(s.quit.pendingUpdateInstall);
    s.step(cleanup);
    s.step({ ...cleanup, settled: true });
    assert.equal(s.quit.pendingUpdateInstall, settled);
    assert.deepEqual(s.finish(1), [settled]);
  });
}

it("keeps the last Mac editor alive without changing sibling or Windows closes", () => {
  for (const platform of ["darwin", "win32", "linux"]) {
    assert.equal(windowCloseAction(platform, 2), "close");
    assert.equal(windowCloseAction(platform, 1), platform === "darwin" ? "hide" : "quit");
  }
});
