import { isExcludedFromBrakeDenominator } from "@open-design/bridge-contract";
import type {
  CohortWindowStats,
  KernelEffect,
  KernelInput,
  SliceResult,
  UpdaterState,
} from "./types.js";

const IMMEDIATE_30M_MIN_SAMPLE = 100;
const IMMEDIATE_30M_THRESHOLD = 0.97;
const ON_QUIT_72H_MIN_SAMPLE = 200;
const ON_QUIT_72H_THRESHOLD = 0.96;

function updateCohortStats(
  stats: CohortWindowStats,
  outcome: "boot_verified" | "failed" | "excluded",
  subcode: string | undefined,
): CohortWindowStats {
  // Anti-cheat: only user_cancelled and network_offline may be excluded from denominator.
  if (outcome === "excluded" && isExcludedFromBrakeDenominator(subcode)) {
    return { ...stats, excludedCount: stats.excludedCount + 1 };
  }
  if (outcome === "boot_verified") {
    return {
      ...stats,
      installStarted: stats.installStarted + 1,
      bootVerified: stats.bootVerified + 1,
    };
  }
  return {
    ...stats,
    installStarted: stats.installStarted + 1,
  };
}

function evaluateDualWindowBrake(
  immediate30m: CohortWindowStats,
  onQuit72h: CohortWindowStats,
): string | null {
  if (
    immediate30m.installStarted >= IMMEDIATE_30M_MIN_SAMPLE &&
    immediate30m.bootVerified / immediate30m.installStarted < IMMEDIATE_30M_THRESHOLD
  ) {
    return "immediate_30m_cohort_below_97pct";
  }
  if (
    onQuit72h.installStarted >= ON_QUIT_72H_MIN_SAMPLE &&
    onQuit72h.bootVerified / onQuit72h.installStarted < ON_QUIT_72H_THRESHOLD
  ) {
    return "on_quit_72h_cohort_below_96pct";
  }
  return null;
}

export function reduceUpdaterSlice(
  state: UpdaterState,
  input: KernelInput,
): SliceResult<UpdaterState> {
  switch (input.type) {
    case "UPDATE_FEED_SEEN": {
      const effectiveArch: "arm64" | "x64" =
        state.runningUnderArm64Translation && input.arm64MigrationEnabled
          ? "arm64"
          : state.currentArch;
      const crossArchDeltaAllowed = effectiveArch === state.currentArch;

      if (!input.listedInReleasesJson) {
        const next: UpdaterState = {
          ...state,
          arm64MigrationEnabled: input.arm64MigrationEnabled,
          effectiveArch,
          crossArchDeltaAllowed,
          manifestPendingVersion: input.version,
        };
        return [
          next,
          [{ type: "REFRESH_RELEASES_ENVELOPE", pendingVersion: input.version, ordering: "concurrent" }],
        ];
      }

      return [
        {
          ...state,
          arm64MigrationEnabled: input.arm64MigrationEnabled,
          effectiveArch,
          crossArchDeltaAllowed,
          manifestPendingVersion: null,
        },
        [],
      ];
    }

    case "UPDATE_COHORT_SAMPLE": {
      const immediateCohort30m =
        input.window === "immediate-30m"
          ? updateCohortStats(state.immediateCohort30m, input.outcome, input.subcode)
          : state.immediateCohort30m;
      const onQuitCohort72h =
        input.window === "on-quit-72h"
          ? updateCohortStats(state.onQuitCohort72h, input.outcome, input.subcode)
          : state.onQuitCohort72h;

      const reason = evaluateDualWindowBrake(immediateCohort30m, onQuitCohort72h);
      const autoBrakeTripped = state.autoBrakeTripped || reason !== null;
      const brakeReason = state.brakeReason ?? reason;

      const effects: KernelEffect[] =
        !state.autoBrakeTripped && reason !== null
          ? [{ type: "TRIP_UPDATE_AUTO_BRAKE", reason, ordering: "serial" }]
          : [];

      return [
        {
          ...state,
          immediateCohort30m,
          onQuitCohort72h,
          autoBrakeTripped,
          brakeReason,
        },
        effects,
      ];
    }

    default:
      return [state, []];
  }
}
