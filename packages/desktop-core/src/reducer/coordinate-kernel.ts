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

  // Reject obsolete reads before they can publish rows or occupy the quit replay slot.
  if (state.quit.phase !== "Terminated" && input.type === "SESSION_HYDRATED" &&
      (state.session.phase !== "Hydrating" || input.hydrationId !== state.session.hydrationId)) {
    return [{ ...state, lastMonotonicMs: nextMonotonicMs }, []];
  }

  // Hard Priority 1: Once terminated, ignore all further inputs.
  if (state.quit.phase === "Terminated") {
    return [state, []];
  }

  // Hard Priority 2: Active non-Idle shutdown suppresses new account switches & non-recovery deep links.
  const isQuitting =
    state.quit.phase === "FlushDrafts" ||
    state.quit.phase === "DrainIo" ||
    state.quit.phase === "StopProcesses";
  if (
    isQuitting &&
    (input.type === "ACCOUNT_SWITCH" || input.type === "DEEPLINK")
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
      if (input.type === "SESSION_HYDRATED" && state.session.phase === "Hydrating" &&
          input.accountId === state.session.pendingAccountId) {
        // Publish only after a complete, owner-checked read, including on A -> B -> A.
        const rows = input.outbox;
        if (!Array.isArray(rows) || rows.some(row => !row || row.accountId !== input.accountId) ||
            new Set(rows.map(row => row.outboxId)).size !== rows.length) {
          return [{ ...state, lastMonotonicMs: nextMonotonicMs }, []];
        }
        const entries = Object.fromEntries(rows.map(row => [row.outboxId, row]));
        const [session, effects] = reduceSessionSlice(state.session, input);
        return [{ ...state, session, outbox: { entries }, lastMonotonicMs: nextMonotonicMs }, effects];
      }
      const [session, effects] = reduceSessionSlice(state.session, input);
      // Durable records stay in the owning account's store. Remove the in-memory
      // projection as soon as its scope is revoked, before the next hydration.
      const outbox = session.phase === "Draining" && state.session.phase !== "Draining"
        ? { entries: {} } : state.outbox;
      return [{ ...state, session, outbox, lastMonotonicMs: nextMonotonicMs }, effects];
    }

    case "QUIT_REQUESTED":
    case "WEBCONTENTS_UNLOAD_ACK":
    case "QUIT_STAGE_COMPLETE": {
      const [quit, effects] = reduceQuitSlice(state.quit, input, state.session.activeAccountId);
      return [{ ...state, quit, lastMonotonicMs: nextMonotonicMs }, effects];
    }

    case "OUTBOX_EVENT": {
      // Carry the dispatching account on every callback, including retries.
      // Safe mode still records a crash or an already-issued bind conflict.
      // Neither action starts new work. INV-4 requires retaining the artifact.
      const recovery = input.event.kind === "SIMULATED_KILL_9" || input.event.kind === "BIND_409_CONFLICT";
      if (input.event.accountId !== state.session.activeAccountId ||
          state.session.activeAccountId === null || state.session.phase === "Draining" ||
          (state.boot.safeModeActive && !recovery)) {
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

    case "UPDATE_COHORT_SAMPLE":
    case "UPDATE_FEED_SEEN": {
      const [updater, effects] = reduceUpdaterSlice(state.updater, input);
      return [{ ...state, updater, lastMonotonicMs: nextMonotonicMs }, effects];
    }

    default:
      return assertNever(input);
  }
}
