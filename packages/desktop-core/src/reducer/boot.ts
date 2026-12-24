import type { BootState, KernelEffect, KernelInput, SliceResult } from "./types.js";

const SAFE_MODE_CRASH_THRESHOLD = 3;

export function reduceBootSlice(state: BootState, input: KernelInput): SliceResult<BootState> {
  switch (input.type) {
    case "BOOT_PRE_READY": {
      const fingerprintChanged =
        input.shellVersion !== state.shellVersion ||
        input.gpuFingerprintHash !== state.gpuFingerprintHash;
      const consecutiveBootCrashes = fingerprintChanged ? 0 : Math.max(0, input.crashCountOnDisk);
      const safeModeActive = consecutiveBootCrashes >= SAFE_MODE_CRASH_THRESHOLD;
      const next: BootState = {
        shellVersion: input.shellVersion,
        gpuFingerprintHash: input.gpuFingerprintHash,
        consecutiveBootCrashes,
        safeModeActive,
        guiReady: false,
      };
      const effects: KernelEffect[] = safeModeActive
        ? [{ type: "ENTER_SAFE_MODE", ordering: "serial" }]
        : [];
      return [next, effects];
    }

    case "BOOT_CRASH_BEFORE_GUI": {
      if (state.guiReady) return [state, []];
      const consecutiveBootCrashes = state.consecutiveBootCrashes + 1;
      const safeModeActive =
        state.safeModeActive || consecutiveBootCrashes >= SAFE_MODE_CRASH_THRESHOLD;
      const next: BootState = {
        ...state,
        consecutiveBootCrashes,
        safeModeActive,
      };
      const effects: KernelEffect[] =
        safeModeActive && !state.safeModeActive
          ? [{ type: "ENTER_SAFE_MODE", ordering: "serial" }]
          : [];
      return [next, effects];
    }

    case "BOOT_GUI_HEALTHY": {
      // Headless runs NEVER reset the crash sentinel counter.
      if (input.headless) {
        return [state, []];
      }
      const next: BootState = {
        ...state,
        guiReady: true,
        consecutiveBootCrashes: 0,
      };
      return [next, [{ type: "CLEAR_BOOT_SENTINEL", ordering: "serial" }]];
    }

    default:
      return [state, []];
  }
}
