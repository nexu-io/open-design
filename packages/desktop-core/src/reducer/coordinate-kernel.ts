import { reduceBootSlice } from "./boot.js";
import { reduceOutboxSlice } from "./outbox.js";
import { reduceQuitSlice } from "./quit.js";
import { reduceSessionSlice } from "./session.js";
import {
  assertNever,
  type KernelEffect,
  type KernelInput,
  type KernelState,
} from "./types.js";
import { reduceUpdaterSlice } from "./updater.js";

const CLOCK_SKEW_ALERT_THRESHOLD_MS = 5 * 60 * 1_000;

/**
 * Top-level pure coordinator composing 5 zero-cross-import slice reducers.
 * Hard priority arbitration: SafeMode > Quit(Stopping) > AccountSwitch(Draining) > Normal.
 */
export function coordinateKernel(
  state: Readonly<KernelState>,
  input: KernelInput,
): readonly [Readonly<KernelState>, readonly KernelEffect[]] {
  const nextMonotonicMs = Math.max(state.lastMonotonicMs, input.monotonicNowMs);

  // Hard Priority 1: Once terminated, ignore all further inputs.
  if (state.quit.phase === "Terminated") {
    return [state, []];
  }

  // Hard Priority 2: After consent, suppress new work while outstanding I/O drains.
  const isQuitting =
    state.quit.phase === "FlushDrafts" ||
    state.quit.phase === "DrainIo" ||
    state.quit.phase === "StopProcesses";
  if (
    isQuitting &&
    (input.type === "ACCOUNT_SWITCH" || input.type === "DEEPLINK" ||
      input.type === "SESSION_DRAIN_COMPLETE" || input.type === "SESSION_HYDRATED" ||
      input.type === "POWER_RESUMED" || input.type === "UPDATE_FEED_SEEN" ||
      (input.type === "OUTBOX_EVENT" && input.event.kind === "START"))
  ) {
    return [{ ...state, lastMonotonicMs: nextMonotonicMs }, []];
  }

  // Hard Priority 3: SafeMode suppresses update feeds & non-essential deep links until user recovers.
  if (state.boot.safeModeActive && input.type === "UPDATE_FEED_SEEN") {
    return [{ ...state, lastMonotonicMs: nextMonotonicMs }, []];
  }

  switch (input.type) {
    case "BOOT_PRE_READY":
    case "BOOT_CRASH_BEFORE_GUI":
    case "BOOT_GUI_HEALTHY": {
      const [boot, effects] = reduceBootSlice(state.boot, input);
      return [{ ...state, boot, lastMonotonicMs: nextMonotonicMs }, effects];
    }

    case "DEEPLINK":
    case "ACCOUNT_SWITCH":
    case "SESSION_DRAIN_COMPLETE":
    case "SESSION_HYDRATED":
    case "NETWORK_STATUS":
    case "DRAFT_FLUSHED": {
      const [session, effects] = reduceSessionSlice(state.session, input);
      return [{ ...state, session, lastMonotonicMs: nextMonotonicMs }, effects];
    }

    case "QUIT_REQUESTED":
    case "WEBCONTENTS_UNLOAD_ACK":
    case "BEFOREUNLOAD_TIMEOUT":
    case "QUIT_FLUSH_FAILED":
    case "QUIT_STAGE_COMPLETE": {
      const [quit, effects] = reduceQuitSlice(
        state.quit, { ...input, monotonicNowMs: nextMonotonicMs }, state.session.activeAccountId,
      );
      return [{ ...state, quit, lastMonotonicMs: nextMonotonicMs }, effects];
    }

    case "OUTBOX_EVENT": {
      // Hard Priority 4: Block starting new account-scoped outbox work while Draining or SafeMode.
      if (
        input.event.kind === "START" &&
        (state.boot.safeModeActive ||
          state.session.phase === "Draining" ||
          state.session.activeAccountId !== input.event.accountId)
      ) {
        return [{ ...state, lastMonotonicMs: nextMonotonicMs }, []];
      }
      const [outbox, effects] = reduceOutboxSlice(state.outbox, input);
      return [{ ...state, outbox, lastMonotonicMs: nextMonotonicMs }, effects];
    }

    case "POWER_RESUMED": {
      const clockSkewDetected =
        Math.abs(input.clockSkewMs) >= CLOCK_SKEW_ALERT_THRESHOLD_MS;
      const hasUploading = Object.values(state.outbox.entries).some(
        (entry) => entry.phase === "UPLOADING",
      );
      const effects: KernelEffect[] = [
        {
          type: "RECONCILE_AFTER_WAKE",
          refreshPolicy: true,
          resetStaleUploads: hasUploading && input.sleepDurationMs >= 15_000,
          ordering: "concurrent",
        },
      ];
      return [
        {
          ...state,
          lastMonotonicMs: nextMonotonicMs,
          clockSkewDetected,
        },
        effects,
      ];
    }

    case "UPDATE_FEED_SEEN": {
      const [updater, effects] = reduceUpdaterSlice(state.updater, input);
      return [{ ...state, updater, lastMonotonicMs: nextMonotonicMs }, effects];
    }

    default:
      return assertNever(input);
  }
}
