import { isExcludedFromBrakeDenominator } from "@open-design/bridge-contract";
import { z } from "zod";

const timestamp = z.int().nonnegative();
const snapshot = z.strictObject({
  asOfMs: timestamp,
  attempts: z.array(z.strictObject({
    releaseId: z.string().trim().min(1),
    attemptId: z.string().trim().min(1),
    window: z.enum(["immediate-30m", "on-quit-72h"]),
    startedAtMs: timestamp,
    reopenedAtMs: timestamp.optional(),
    verifiedAtMs: timestamp.optional(),
    exclusion: z.string().optional(),
  })).min(1),
});

interface Counts {
  eligible: number;
  verified: number;
  pending: number;
  unopened: number;
  excluded: number;
}

function counts(): Counts {
  return { eligible: 0, verified: 0, pending: 0, unopened: 0, excluded: 0 };
}

type Decision = Counts & { status: "insufficient" | "healthy" | "brake" };

function decide(stats: Counts, minimum: number, target: number): Decision {
  const { eligible: n, verified } = stats;
  if (n < minimum) return { ...stats, status: "insufficient" };
  return { ...stats, status: verified / n < target ? "brake" : "healthy" };
}

export interface ReleaseDecision {
  releaseId: string;
  immediate30m: Decision;
  onQuit72h: Decision;
  brake: boolean;
}

// One complete snapshot per release, one row per install attempt. Missing
// verification is a failure only after a full observation window.
export function evaluateReleaseBrake(raw: unknown): ReleaseDecision {
  const { asOfMs, attempts } = snapshot.parse(raw);
  const releaseId = attempts[0]!.releaseId;
  const seen = new Set<string>();
  const immediate = counts();
  const onQuit = counts();
  for (const row of attempts) {
    const { attemptId, startedAtMs, reopenedAtMs, verifiedAtMs, exclusion } = row;
    const deferred = row.window === "on-quit-72h";
    if (row.releaseId !== releaseId || seen.has(attemptId)) throw new Error("Mixed or duplicate cohort");
    seen.add(attemptId);
    if (startedAtMs > asOfMs ||
        (reopenedAtMs !== undefined && (reopenedAtMs < startedAtMs || reopenedAtMs > asOfMs)) ||
        (verifiedAtMs !== undefined && (verifiedAtMs < (reopenedAtMs ?? startedAtMs) ||
          verifiedAtMs > asOfMs || (deferred && reopenedAtMs === undefined) || exclusion !== undefined))) {
      throw new Error("Inconsistent install timeline");
    }
    const stats = deferred ? onQuit : immediate;
    if (isExcludedFromBrakeDenominator(exclusion)) {
      stats.excluded++;
      continue;
    }
    const graceMs = 30 * 60_000;
    const reopenDeadline = startedAtMs + 72 * 60 * 60_000;
    if (deferred && (reopenedAtMs === undefined || reopenedAtMs > reopenDeadline)) {
      if (asOfMs < reopenDeadline) stats.pending++;
      else stats.unopened++;
      continue;
    }
    const verifyDeadline = (deferred ? reopenedAtMs! : startedAtMs) + graceMs;
    if (asOfMs < verifyDeadline || (deferred && asOfMs < reopenDeadline)) {
      stats.pending++;
      continue;
    }
    stats.eligible++;
    if (verifiedAtMs !== undefined && verifiedAtMs <= verifyDeadline) stats.verified++;
  }
  const immediate30m = decide(immediate, 100, 0.97);
  const onQuit72h = decide(onQuit, 200, 0.96);
  return { releaseId, immediate30m, onQuit72h,
    brake: immediate30m.status === "brake" || onQuit72h.status === "brake" };
}
