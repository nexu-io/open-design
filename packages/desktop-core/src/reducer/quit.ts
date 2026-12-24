import type { KernelEffect, KernelInput, QuitState, SliceResult } from "./types.js";

export function reduceQuitSlice(
  state: QuitState,
  input: KernelInput,
  activeAccountId: string | null,
): SliceResult<QuitState> {
  // Old symbolic traces omit attempt. Live callbacks can echo the attempt
  // captured when the effect was dispatched, including successful replies.
  if ("attempt" in input && input.attempt !== state.attempt) return [state, []];
  switch (input.type) {
    case "QUIT_REQUESTED": {
      // Only an OS shutdown can preempt the cancellable prompt. Once flushing,
      // never restart a stage or replace the accepted install decision.
      if (state.phase !== "Idle" &&
          !(state.phase === "BeforeUnload" && input.reason === "os-session-end")) {
        return [state, []];
      }
      const pendingUpdateInstall = input.reason === "auto-update";

      if (input.reason === "os-session-end" || input.webContentsIds.length === 0) {
        const budgetMs = input.reason === "os-session-end" ? 1_000 : 2_000;
        return [
          {
            attempt: state.attempt + 1,
            phase: "FlushDrafts",
            reason: input.reason,
            pendingWebContentsIds: [],
            vetoedByWebContentsId: null,
            pendingUpdateInstall,
          },
          [{ type: "FLUSH_SQLITE", accountId: activeAccountId, budgetMs, ordering: "serial" }],
        ];
      }

      const uniqueIds = [...new Set(input.webContentsIds)];
      return [
        {
          attempt: state.attempt + 1,
          phase: "BeforeUnload",
          reason: input.reason,
          pendingWebContentsIds: uniqueIds,
          vetoedByWebContentsId: null,
          pendingUpdateInstall,
        },
        [
          {
            type: "ASK_WEBCONTENTS_BEFOREUNLOAD",
            webContentsIds: uniqueIds,
            timeoutMs: 5_000,
            ordering: "concurrent",
          },
        ],
      ];
    }

    case "WEBCONTENTS_UNLOAD_ACK": {
      if (state.phase !== "BeforeUnload") return [state, []];
      if (!state.pendingWebContentsIds.includes(input.webContentsId)) return [state, []];

      if (input.vetoed) {
        // Any veto unconditionally aborts shutdown AND pending auto-update install.
        return [
          {
            attempt: state.attempt,
            phase: "Idle",
            reason: null,
            pendingWebContentsIds: [],
            vetoedByWebContentsId: input.webContentsId,
            pendingUpdateInstall: false,
          },
          [],
        ];
      }

      const remaining = state.pendingWebContentsIds.filter((id) => id !== input.webContentsId);
      if (remaining.length > 0) {
        return [{ ...state, pendingWebContentsIds: remaining }, []];
      }

      return [
        { ...state, phase: "FlushDrafts", pendingWebContentsIds: [] },
        [{ type: "FLUSH_SQLITE", accountId: activeAccountId, budgetMs: 2_000, ordering: "serial" }],
      ];
    }

    case "BEFOREUNLOAD_TIMEOUT":
    case "QUIT_FLUSH_FAILED": {
      const expected = input.type === "BEFOREUNLOAD_TIMEOUT" ? "BeforeUnload" : "FlushDrafts";
      if (state.phase !== expected) return [state, []];
      // Missing consent or durability must never be treated as success.
      return [{
        ...state, phase: "Idle", reason: null, pendingWebContentsIds: [],
        pendingUpdateInstall: false,
      }, []];
    }

    case "QUIT_STAGE_COMPLETE": {
      const fastBudget = state.reason === "os-session-end";
      if (input.stage === "flush-drafts" && state.phase === "FlushDrafts") {
        return [
          { ...state, phase: "DrainIo" },
          [{ type: "DRAIN_IO", budgetMs: fastBudget ? 1_000 : 3_000, ordering: "serial" }],
        ];
      }
      if (input.stage === "drain-io" && state.phase === "DrainIo") {
        return [
          { ...state, phase: "StopProcesses" },
          [{ type: "STOP_PROCESSES", budgetMs: fastBudget ? 1_000 : 4_000, ordering: "serial" }],
        ];
      }
      if (input.stage === "stop-processes" && state.phase === "StopProcesses") {
        return [
          { ...state, phase: "Terminated" },
          [{ type: "QUIT_AND_INSTALL", installUpdate: state.pendingUpdateInstall, ordering: "serial" }],
        ];
      }
      return [state, []];
    }

    default:
      return [state, []];
  }
}
