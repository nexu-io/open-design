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

  // Hard Priority 2: After consent, suppress new work while outstanding I/O drains.
  const isQuitting =
    state.quit.phase === "FlushDrafts" ||
    state.quit.phase === "DrainIo" ||
    state.quit.phase === "StopProcesses";
  // Only a failed flush can return to Idle. Hold a matching, one-shot completion
  // until then. No account switch can change the target during this barrier.
  if (state.quit.phase === "FlushDrafts" && !state.deferredCompletion &&
      ((input.type === "SESSION_DRAIN_COMPLETE" && state.session.phase === "Draining") ||
       (input.type === "SESSION_HYDRATED" && state.session.phase === "Hydrating" &&
        (!("accountId" in input) || input.accountId === state.session.pendingAccountId)))) {
    return [{ ...state, lastMonotonicMs: nextMonotonicMs,
      deferredCompletion: { attempt: state.quit.attempt, target: state.session.pendingAccountId, input } }, []];
  }
  if (
    isQuitting &&
    (input.type === "ACCOUNT_SWITCH" || input.type === "DEEPLINK" ||
      input.type === "SESSION_DRAIN_COMPLETE" || input.type === "SESSION_HYDRATED" ||
      input.type === "POWER_RESUMED" || input.type === "UPDATE_FEED_SEEN" ||
      (input.type === "OUTBOX_EVENT" && (input.event.kind === "START" || input.event.kind === "USER_REBIND")))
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
    case "BEFOREUNLOAD_TIMEOUT":
    case "QUIT_FLUSH_FAILED":
    case "QUIT_AGENT_CLEANUP":
    case "QUIT_STAGE_COMPLETE": {
      const [quit, effects] = reduceQuitSlice(
        state.quit, { ...input, monotonicNowMs: nextMonotonicMs }, state.session.activeAccountId,
      );
      // The last PERSIST_OUTBOX already owns the durable copy. Transfer the
      // entire projection unchanged and retire this process's callback targets.
      if (quit.phase === "Terminated") {
        return [{ ...state, quit, lastMonotonicMs: nextMonotonicMs, deferredCompletion: null,
          terminatedOutbox: state.outbox, outbox: { entries: {} } }, effects];
      }
      return [{ ...state, quit, lastMonotonicMs: nextMonotonicMs,
        deferredCompletion: quit.phase === "DrainIo" ? null : state.deferredCompletion }, effects];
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

    case "UPDATE_FEED_SEEN": {
      const [updater, effects] = reduceUpdaterSlice(state.updater, input);
      return [{ ...state, updater, lastMonotonicMs: nextMonotonicMs }, effects];
    }

    default:
      return assertNever(input);
  }
}

/** Run one external input and any cancellation follow-up as separate transitions. */
export function dispatchKernel(
  state: Readonly<KernelState>,
  input: KernelInput,
  observe?: (prev: KernelState, input: KernelInput, next: KernelState, effects: readonly KernelEffect[]) => void,
): readonly [Readonly<KernelState>, readonly KernelEffect[]] {
  const [next, effects] = coordinateKernel(state, input);
  observe?.(state, input, next, effects);
  const pending = next.deferredCompletion;
  if (!pending || next.quit.phase !== "Idle") return [next, effects];
  const ready = { ...next, deferredCompletion: null };
  if (pending.attempt !== next.quit.attempt || pending.target !== next.session.pendingAccountId) {
    return [ready, effects];
  }
  const [resumed, followUp] = coordinateKernel(ready, pending.input);
  observe?.(ready, pending.input, resumed, followUp);
  return [resumed, [...effects, ...followUp]];
}
