import type { KernelEffect, KernelInput, QuitState, SliceResult } from "./types.js";

const CONSENT_TIMEOUT_MS = 5_000;

// Only a local close chooses a window disposition. Explicit quit, restart
// and session end always go through the process shutdown state machine.
export function windowCloseAction(platform: string, editors: number): "close" | "hide" | "quit" {
  if (editors > 1) return "close";
  return platform === "darwin" ? "hide" : "quit";
}

export function reduceQuitSlice(
  state: QuitState,
  input: KernelInput,
  activeAccountId: string | null,
): SliceResult<QuitState> {
  const { attempt, osDeadlineMs } = state;
  if ((input.type === "WEBCONTENTS_UNLOAD_ACK" || input.type === "QUIT_STAGE_COMPLETE" ||
       input.type === "BEFOREUNLOAD_TIMEOUT" || input.type === "QUIT_FLUSH_FAILED") &&
      input.attempt !== attempt) return [state, []];

  switch (input.type) {
    case "QUIT_REQUESTED": {
      const os = input.reason === "os-session-end";
      if (state.phase === "Terminated") return [state, []];
      if (state.phase !== "Idle") {
        if (!os || osDeadlineMs !== null) return [state, []];
        if (state.phase !== "BeforeUnload") {
          // Re-arm the running timer concurrently. Never queue behind or repeat the stage.
          return [
            { ...state, osDeadlineMs: input.monotonicNowMs + 3_000 },
            [{
              type: "TIGHTEN_QUIT_DEADLINE", attempt, phase: state.phase,
              deadlineMs: input.monotonicNowMs + 1_000, ordering: "concurrent",
            }],
          ];
        }
      }
      const pendingUpdateInstall = input.reason === "auto-update";

      if (input.reason === "os-session-end" || input.webContentsIds.length === 0) {
        const budgetMs = input.reason === "os-session-end" ? 1_000 : 2_000;
        return [
          {
            attempt: attempt + 1,
            consentDeadlineMs: null,
            osDeadlineMs: os ? input.monotonicNowMs + 3_000 : null,
            phase: "FlushDrafts",
            reason: input.reason,
            pendingWebContentsIds: [],
            vetoedByWebContentsId: null,
            pendingUpdateInstall,
          },
          [{ type: "FLUSH_SQLITE", attempt: attempt + 1, accountId: activeAccountId, budgetMs, ordering: "serial" }],
        ];
      }

      const uniqueIds = [...new Set(input.webContentsIds)];
      return [
        {
          attempt: attempt + 1,
          consentDeadlineMs: input.monotonicNowMs + CONSENT_TIMEOUT_MS,
          osDeadlineMs: null,
          phase: "BeforeUnload",
          reason: input.reason,
          pendingWebContentsIds: uniqueIds,
          vetoedByWebContentsId: null,
          pendingUpdateInstall,
        },
        [
          {
            type: "ASK_WEBCONTENTS_BEFOREUNLOAD",
            attempt: attempt + 1,
            webContentsIds: uniqueIds,
            timeoutMs: CONSENT_TIMEOUT_MS,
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
            attempt,
            consentDeadlineMs: null,
            osDeadlineMs: null,
            phase: "Idle",
            reason: null,
            pendingWebContentsIds: [],
            vetoedByWebContentsId: input.webContentsId,
            pendingUpdateInstall: false,
          },
          [],
        ];
      }

      // A delayed watchdog cannot turn expired consent into a successful flush.
      if (state.consentDeadlineMs === null || input.monotonicNowMs >= state.consentDeadlineMs) {
        return [state, []];
      }
      const remaining = state.pendingWebContentsIds.filter((id) => id !== input.webContentsId);
      if (remaining.length > 0) {
        return [{ ...state, pendingWebContentsIds: remaining }, []];
      }

      return [
        { ...state, consentDeadlineMs: null, phase: "FlushDrafts", pendingWebContentsIds: [] },
        [{ type: "FLUSH_SQLITE", attempt, accountId: activeAccountId, budgetMs: 2_000, ordering: "serial" }],
      ];
    }

    case "BEFOREUNLOAD_TIMEOUT":
    case "QUIT_FLUSH_FAILED": {
      const expected = input.type === "BEFOREUNLOAD_TIMEOUT" ? "BeforeUnload" : "FlushDrafts";
      if (state.phase !== expected) return [state, []];
      // Missing consent or durability must never be treated as success.
      return [{
        ...state, consentDeadlineMs: null, osDeadlineMs: null, phase: "Idle", reason: null, pendingWebContentsIds: [],
        pendingUpdateInstall: false,
      }, []];
    }

    case "QUIT_AGENT_CLEANUP":
      if (input.attempt !== attempt || state.phase !== "StopProcesses" ||
          input.settled === true || !state.pendingUpdateInstall) return [state, []];
      return [{ ...state, pendingUpdateInstall: false }, []];

    case "QUIT_STAGE_COMPLETE": {
      const osBudget = osDeadlineMs === null ? null
        : Math.max(0, Math.min(1_000, osDeadlineMs - input.monotonicNowMs));
      if (input.stage === "flush-drafts" && state.phase === "FlushDrafts") {
        return [
          { ...state, phase: "DrainIo" },
          [{ type: "DRAIN_IO", attempt, budgetMs: osBudget ?? 3_000, ordering: "serial" }],
        ];
      }
      if (input.stage === "drain-io" && state.phase === "DrainIo") {
        return [
          { ...state, phase: "StopProcesses" },
          [{ type: "STOP_PROCESSES", attempt, budgetMs: osBudget ?? 4_000, ordering: "serial" }],
        ];
      }
      if (input.stage === "stop-processes" && state.phase === "StopProcesses") {
        return [
          { ...state, phase: "Terminated" },
          [{ type: "QUIT_AND_INSTALL", attempt, installUpdate: state.pendingUpdateInstall, ordering: "serial" }],
        ];
      }
      return [state, []];
    }

    default:
      return [state, []];
  }
}
