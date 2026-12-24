import assert from "node:assert/strict";
import { it } from "node:test";
import {
  checkKernelInvariants, coordinateKernel, createInitialKernelState, type KernelInput,
} from "@open-design/desktop-core";

const request = {
  type: "QUIT_REQUESTED", reason: "auto-update", webContentsIds: [1], monotonicNowMs: 1,
} as const;
const ack = {
  type: "WEBCONTENTS_UNLOAD_ACK", webContentsId: 1, vetoed: false, monotonicNowMs: 2,
} as const;

it("keeps the install decision through duplicate quits and late vetoes", () => {
  let state = createInitialKernelState();
  const duplicate = { ...request, reason: "user-quit" } as const;
  const inputs: KernelInput[] = [
    request, ack,
    { type: "QUIT_STAGE_COMPLETE", stage: "flush-drafts", monotonicNowMs: 3 },
    { type: "QUIT_STAGE_COMPLETE", stage: "drain-io", monotonicNowMs: 4 },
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
  const finish = { type: "QUIT_STAGE_COMPLETE", stage: "stop-processes", monotonicNowMs: 5 } as const;
  const [done, effects] = coordinateKernel(state, finish);
  assert.deepEqual(effects, [{ type: "QUIT_AND_INSTALL", installUpdate: true, ordering: "serial" }]);
  assert.deepEqual(coordinateKernel(done, finish), [done, []]);
});

it("aborts safely on timeout or flush failure and ignores stale failures on retry", () => {
  for (const type of ["BEFOREUNLOAD_TIMEOUT", "QUIT_FLUSH_FAILED"] as const) {
    let state = createInitialKernelState();
    for (let attempt = 1; attempt <= 2; attempt++) {
      [state] = coordinateKernel(state, request);
      if (type === "QUIT_FLUSH_FAILED") [state] = coordinateKernel(state, ack);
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
      [state] = coordinateKernel(next, { type: "QUIT_STAGE_COMPLETE", stage: "flush-drafts", monotonicNowMs: 5002 });
      assert.equal(state.quit.phase, "Idle");
    }
  }
});
