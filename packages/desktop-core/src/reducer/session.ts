import type { KernelEffect, KernelInput, SessionState, SliceResult } from "./types.js";

const MAX_DEFERRED_DEEPLINKS = 16;

export function reduceSessionSlice(
  state: SessionState,
  input: KernelInput,
): SliceResult<SessionState> {
  switch (input.type) {
    case "ACCOUNT_SWITCH": {
      if (
        (state.phase === "Active" || state.phase === "OfflineReadOnly") &&
        state.activeAccountId === input.targetAccountId
      ) {
        return [state, []];
      }

      const deferredDeepLinks = input.targetAccountId !== null && input.targetAccountId === state.pendingAccountId
        ? state.deferredDeepLinks : [];
      if (state.phase === "Draining" || state.phase === "Switching") {
        return [{ ...state, pendingAccountId: input.targetAccountId, deferredDeepLinks }, []];
      }

      if (state.activeAccountId !== null) {
        const next: SessionState = {
          ...state,
          phase: "Draining",
          deferredDeepLinks,
          pendingAccountId: input.targetAccountId,
        };
        const effects: KernelEffect[] = [
          { type: "FLUSH_SQLITE", attempt: null, accountId: state.activeAccountId, budgetMs: 2_000, ordering: "serial" },
          { type: "REVOKE_ACCOUNT_SCOPE", accountId: state.activeAccountId, ordering: "serial" },
        ];
        return [next, effects];
      }

      if (input.targetAccountId === null) {
        return [{ ...state, phase: "SignedOut", pendingAccountId: null, deferredDeepLinks: [] }, []];
      }

      const next: SessionState = {
        ...state,
        phase: "Hydrating",
        hydrationId: state.hydrationId + 1,
        deferredDeepLinks,
        pendingAccountId: input.targetAccountId,
      };
      return [next, [{ type: "HYDRATE_ACCOUNT", hydrationId: next.hydrationId, accountId: input.targetAccountId, ordering: "serial" }]];
    }

    case "SESSION_DRAIN_COMPLETE": {
      if (state.phase !== "Draining") return [state, []];
      const effects: KernelEffect[] = [{ type: "CLEAR_SESSION_PARTITIONS", ordering: "serial" }];
      if (state.pendingAccountId !== null) {
        effects.push({
          type: "HYDRATE_ACCOUNT",
          hydrationId: state.hydrationId + 1,
          accountId: state.pendingAccountId,
          ordering: "serial",
        });
        return [
          {
            ...state,
            phase: "Hydrating",
            hydrationId: state.hydrationId + 1,
            activeAccountId: null,
          },
          effects,
        ];
      }
      return [
        {
          ...state,
          phase: "SignedOut",
          deferredDeepLinks: [],
          activeAccountId: null,
          pendingAccountId: null,
        },
        effects,
      ];
    }

    case "SESSION_HYDRATED": {
      if (state.phase !== "Hydrating" || state.pendingAccountId === null ||
          input.accountId !== state.pendingAccountId || input.hydrationId !== state.hydrationId) {
        return [state, []];
      }
      const replayEffects: KernelEffect[] = state.deferredDeepLinks.map((url) => ({
        type: "ROUTE_DEEPLINK",
        url,
        ordering: "concurrent",
      }));
      return [
        {
          ...state,
          phase: "Active",
          activeAccountId: state.pendingAccountId,
          pendingAccountId: null,
          deferredDeepLinks: [],
        },
        replayEffects,
      ];
    }

    case "NETWORK_STATUS": {
      if (state.phase === "Active" && !input.online) {
        // Offline NEVER signs out the user.
        return [{ ...state, phase: "OfflineReadOnly" }, []];
      }
      if (state.phase === "OfflineReadOnly" && input.online) {
        return [{ ...state, phase: "Active" }, []];
      }
      return [state, []];
    }

    case "DEEPLINK": {
      if (
        state.phase === "Draining" ||
        state.phase === "Switching" ||
        state.phase === "Hydrating"
      ) {
        const nextQueue =
          state.deferredDeepLinks.length >= MAX_DEFERRED_DEEPLINKS
            ? [...state.deferredDeepLinks.slice(1), input.url]
            : [...state.deferredDeepLinks, input.url];
        return [{ ...state, deferredDeepLinks: nextQueue }, []];
      }
      return [state, [{ type: "ROUTE_DEEPLINK", url: input.url, ordering: "concurrent" }]];
    }

    case "DRAFT_FLUSHED": {
      const key = `${input.accountId}:${input.draftId}`;
      const prevRev = state.flushedDraftRevisions[key] ?? 0;
      const nextRev = Math.max(prevRev, input.revision);
      if (nextRev === prevRev) return [state, []];
      return [
        {
          ...state,
          flushedDraftRevisions: {
            ...state.flushedDraftRevisions,
            [key]: nextRev,
          },
        },
        [],
      ];
    }

    default:
      return [state, []];
  }
}
