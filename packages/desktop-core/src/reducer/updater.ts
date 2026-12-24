import type { KernelInput, SliceResult, UpdaterState } from "./types.js";

// Only an explicitly idle snapshot permits an update to interrupt the session.
export function canRestartForUpdate(work: {
  direct: number | undefined;
  children: number | undefined;
  saving: boolean | undefined;
  connecting: boolean | undefined;
  changing: boolean | undefined;
}): boolean {
  return work.direct === 0 && work.children === 0 && work.saving === false &&
    work.connecting === false && work.changing === false;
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

    default:
      return [state, []];
  }
}
