import type { KernelInput, SliceResult, UpdaterState } from "./types.js";

// An opaque origin serializes as "null" and cannot establish same-origin
// access, even if the parent origin also serializes as "null".
export function needsPreviewWarning(parent: string, children: readonly string[], hasEditableText: boolean): boolean {
  return hasEditableText || children.some(child => !child || child === "null" || child !== parent);
}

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

// A writable local data volume is eligible too. Only the system Applications
// directory may be root-owned. The installed bundle must always be ours.
export function canUpdateInPlace(location: {
  translocated: boolean; inDownloads: boolean; foreignHome: boolean;
  local: boolean; readOnly: boolean; diskImage: boolean; sameVolume: boolean;
  writable: boolean; systemApplications: boolean;
  user: bigint | undefined; parentOwner: bigint; bundleOwner: bigint;
}): boolean {
  return location.translocated === false && location.inDownloads === false && location.foreignHome === false &&
    location.local === true && location.readOnly === false && location.diskImage === false &&
    location.sameVolume === true && location.writable === true && location.user !== undefined &&
    location.bundleOwner === location.user && (location.parentOwner === location.user ||
      (location.systemApplications === true && location.parentOwner === 0n));
}

// A different installation may have replaced both versions since handoff.
export function updateOutcome(previous: string, next: string, running: string): "installed" | "unchanged" | "different" {
  if (running === next) return "installed";
  return running === previous ? "unchanged" : "different";
}
