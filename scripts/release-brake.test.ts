import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateReleaseBrake } from "./release/brake.ts";

const halfHour = 30 * 60_000;
const threeDays = 72 * 60 * 60_000;

function cohort(size: number, successes: number, deferred = false) {
  return Array.from({ length: size }, (_, i) => ({
    releaseId: "desktop-1",
    attemptId: String(i),
    window: deferred ? "on-quit-72h" : "immediate-30m",
    startedAtMs: 0,
    reopenedAtMs: deferred ? 1 : undefined,
    verifiedAtMs: i < successes ? (deferred ? halfHour + 1 : halfHour) : undefined,
  }));
}

it("preserves both original INV-7 thresholds at and around the sample floors", () => {
  for (const [deferred, size, boundary] of [[false, 100, 97], [true, 200, 192]] as const) {
    for (const [n, verified, expected] of [
      [size - 1, 0, false], [size, boundary - 1, true], [size, boundary, false],
      [size + 1, 0, true], [size * 10, boundary * 10 - 1, true],
    ] as const) {
      const result = evaluateReleaseBrake({ asOfMs: threeDays, attempts: cohort(n, verified, deferred) });
      assert.equal(result.brake, expected, `${verified}/${n}`);
      assert.equal((deferred ? result.onQuit72h : result.immediate30m).status,
        n < size ? "insufficient" : expected ? "brake" : "healthy");
    }
  }
});

it("independently checks INV-7 for mixed cohorts using integer arithmetic", () => {
  for (const fast of [99, 100, 101, 400]) {
    for (const slow of [199, 200, 201, 500]) {
      for (const missed of [0, 4, 9, 21]) {
        const attempts = [...cohort(fast, fast - missed), ...cohort(slow, slow - missed, true)
          .map((row) => ({ ...row, attemptId: "slow-" + row.attemptId }))];
        const result = evaluateReleaseBrake({ asOfMs: threeDays, attempts });
        const mustBrake = (fast >= 100 && 100 * missed > 3 * fast) ||
          (slow >= 200 && 100 * missed > 4 * slow);
        assert.equal(result.brake, mustBrake);
      }
    }
  }
});

it("separates the reopen window from the verification grace period", () => {
  const attempts = cohort(200, 200, true).map((row) => ({
    ...row, reopenedAtMs: threeDays - 5000, verifiedAtMs: threeDays + 5000,
  }));
  const pending = evaluateReleaseBrake({ asOfMs: threeDays + 60_000, attempts });
  assert.equal(pending.onQuit72h.pending, 200);
  assert.equal(pending.brake, false);
  const mature = evaluateReleaseBrake({ asOfMs: threeDays + halfHour, attempts });
  assert.equal(mature.onQuit72h.verified, 200);
  assert.equal(mature.brake, false);
  for (const delay of [halfHour, halfHour + 1]) {
    const result = evaluateReleaseBrake({ asOfMs: threeDays + delay,
      attempts: attempts.map((row) => ({ ...row, reopenedAtMs: threeDays, verifiedAtMs: threeDays + delay })),
    });
    assert.equal(result.brake, delay > halfHour);
  }
});

it("censors unopened installs and waits for complete observation windows", () => {
  const attempts = cohort(204, 200, true);
  attempts[200]!.reopenedAtMs = undefined;
  attempts[201]!.reopenedAtMs = threeDays + 1;
  attempts[202]!.reopenedAtMs = threeDays;
  attempts[202]!.verifiedAtMs = threeDays + 1;
  attempts[203]!.startedAtMs = threeDays;
  attempts[203]!.reopenedAtMs = undefined;
  const result = evaluateReleaseBrake({ asOfMs: threeDays + halfHour, attempts });
  assert.deepEqual(result.onQuit72h, {
    eligible: 201, verified: 201, pending: 1, unopened: 2, excluded: 0, status: "healthy",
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
  const script = fileURLToPath(new URL("./release/release-brake.ts", import.meta.url));
  const run = (attempts: unknown[]) => spawnSync(process.execPath, [script], {
    input: JSON.stringify({ asOfMs: threeDays, attempts }), encoding: "utf8",
  });
  assert.equal(run([]).status, 2);
  assert.equal(run(cohort(99, 0)).status, 3);
  assert.equal(run(cohort(100, 96)).status, 1);
  const healthy = run([...cohort(100, 100), ...cohort(200, 200, true)
    .map((row) => ({ ...row, attemptId: "deferred-" + row.attemptId }))]);
  assert.equal(healthy.status, 0);
  assert.equal(JSON.parse(healthy.stdout).brake, false);
});
