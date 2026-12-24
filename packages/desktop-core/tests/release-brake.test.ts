import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateReleaseBrake } from "../dist/release/brake.js";

const halfHour = 30 * 60_000;
const threeDays = 72 * 60 * 60_000;

function cohort(size: number, successes: number, deferred = false) {
  return Array.from({ length: size }, (_, i) => ({
    releaseId: "desktop-1",
    attemptId: String(i),
    window: deferred ? "on-quit-72h" : "immediate-30m",
    startedAtMs: 0,
    reopenedAtMs: deferred ? 1 : undefined,
    verifiedAtMs: i < successes ? (deferred ? threeDays : halfHour) : undefined,
  }));
}

it("requires enough mature samples and significant evidence for either brake", () => {
  const evaluate = (n: number, ok: number, deferred = false) =>
    evaluateReleaseBrake({ asOfMs: threeDays, attempts: cohort(n, ok, deferred) });
  assert.equal(evaluate(99, 0).immediate30m.status, "insufficient");
  assert.equal(evaluate(100, 97).immediate30m.status, "healthy");
  assert.equal(evaluate(100, 96).immediate30m.status, "watch");
  assert.equal(evaluate(100, 94).brake, true);
  assert.equal(evaluate(199, 0, true).brake, false);
  assert.equal(evaluate(200, 192, true).onQuit72h.status, "healthy");
  assert.equal(evaluate(200, 191, true).onQuit72h.status, "watch");
  assert.equal(evaluate(200, 187, true).brake, true);
});

it("censors unopened installs and waits for complete observation windows", () => {
  const attempts = cohort(204, 200, true);
  attempts[200].reopenedAtMs = undefined;
  attempts[201].reopenedAtMs = threeDays + 1;
  attempts[202].reopenedAtMs = threeDays;
  attempts[202].verifiedAtMs = threeDays + 1;
  attempts[203].startedAtMs = 2;
  attempts[203].reopenedAtMs = 3;
  const result = evaluateReleaseBrake({ asOfMs: threeDays + 1, attempts });
  assert.deepEqual(result.onQuit72h, {
    eligible: 201, verified: 200, pending: 1, unopened: 2, excluded: 0, status: "healthy",
  });
  const pending = evaluateReleaseBrake({ asOfMs: halfHour - 1, attempts: cohort(100, 0) });
  assert.equal(pending.immediate30m.pending, 100);
  assert.equal(pending.brake, false);
});

it("counts fake exclusions as failures and rejects ambiguous release snapshots", () => {
  const attempts = cohort(102, 90).map((row, i) => ({
    ...row, exclusion: i === 100 ? "user_cancelled" : i === 101 ? "network_offline" :
      i >= 90 ? "storage_corrupt" : undefined,
  }));
  const result = evaluateReleaseBrake({ asOfMs: halfHour, attempts });
  assert.equal(result.immediate30m.excluded, 2);
  assert.equal(result.immediate30m.eligible, 100);
  assert.equal(result.brake, true);
  for (const extra of [attempts[0], { ...attempts[0], attemptId: "new", releaseId: "other" },
    { ...attempts[0], attemptId: "new", verifiedAtMs: halfHour + 1 }]) {
    assert.throws(() => evaluateReleaseBrake({ asOfMs: halfHour, attempts: [...attempts, extra] }));
  }
});

it("returns distinct CLI statuses for invalid, insufficient, braking and healthy snapshots", () => {
  const script = fileURLToPath(new URL("../scripts/release-brake.ts", import.meta.url));
  const run = (attempts: unknown[]) => spawnSync(process.execPath, [script], {
    input: JSON.stringify({ asOfMs: threeDays, attempts }), encoding: "utf8",
  });
  assert.equal(run([]).status, 2);
  assert.equal(run(cohort(100, 96)).status, 3);
  assert.equal(run(cohort(100, 90)).status, 1);
  const healthy = run([...cohort(100, 100), ...cohort(200, 200, true)
    .map((row) => ({ ...row, attemptId: "deferred-" + row.attemptId }))]);
  assert.equal(healthy.status, 0);
  assert.equal(JSON.parse(healthy.stdout).brake, false);
});

it("retains the original INV-7 on historical client snapshots", async () => {
  const { checkKernelInvariants, createInitialKernelState } = await import("@open-design/desktop-core");
  const prev = createInitialKernelState();
  for (const [size, verified] of [[100, 96], [200, 191], [101, 0], [201, 0]]) {
    const stats = { installStarted: size, bootVerified: verified };
    const empty = { installStarted: 0, bootVerified: 0 };
    const next = { ...prev, updater: {
      ...prev.updater, immediateCohort30m: size < 200 ? stats : empty,
      onQuitCohort72h: size >= 200 ? stats : empty, autoBrakeTripped: false,
    } };
    const codes = checkKernelInvariants(prev, { type: "NETWORK_STATUS", online: true, monotonicNowMs: 1 },
      next, []).map((v) => v.code);
    assert.deepEqual(codes, ["INV_7_COHORT_BRAKE_NOT_TRIPPED"]);
  }
});
