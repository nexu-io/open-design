import type {
  LocalAgentArtifact,
  LocalAgentProviderId,
  LocalAgentToolCall,
  NormalizedAgentEvent,
} from "@open-design/bridge-contract";

export type LocalAgentTurnPhase = "idle" | "running" | "awaiting_approval" | "aborting";

export interface LocalAgentTurnState {
  readonly phase: LocalAgentTurnPhase;
  readonly sessionId: string | null;
  readonly turnId: string | null;
  readonly messageId: string | null;
  readonly providerId: LocalAgentProviderId | null;
  readonly providerThreadId: string | null;
  readonly text: string;
  readonly reasoning: string;
  readonly toolCalls: readonly LocalAgentToolCall[];
  readonly artifacts: readonly LocalAgentArtifact[];
  readonly pendingApprovalId: string | null;
  readonly lastPreviewUrl: string | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

export function createInitialLocalAgentTurnState(): LocalAgentTurnState {
  return Object.freeze({
    phase: "idle",
    sessionId: null,
    turnId: null,
    messageId: null,
    providerId: null,
    providerThreadId: null,
    text: "",
    reasoning: "",
    toolCalls: [],
    artifacts: [],
    pendingApprovalId: null,
    lastPreviewUrl: null,
    errorCode: null,
    errorMessage: null,
  });
}

export function reduceLocalAgentEvent(
  state: LocalAgentTurnState,
  event: NormalizedAgentEvent,
): LocalAgentTurnState {
  switch (event.type) {
    case "turn.started":
      return {
        phase: "running",
        sessionId: event.sessionId,
        turnId: event.turnId,
        messageId: event.messageId,
        providerId: event.providerId,
        providerThreadId: event.providerThreadId ?? state.providerThreadId,
        text: "",
        reasoning: "",
        toolCalls: [],
        artifacts: [],
        pendingApprovalId: null,
        lastPreviewUrl: state.lastPreviewUrl,
        errorCode: null,
        errorMessage: null,
      };
    case "text.delta":
      if (state.turnId !== event.turnId) return state;
      return { ...state, text: state.text + event.delta };
    case "reasoning.delta":
      if (state.turnId !== event.turnId) return state;
      return { ...state, reasoning: state.reasoning + event.delta };
    case "tool.started": {
      if (state.turnId !== event.turnId) return state;
      const existing = state.toolCalls.find((item) => item.callId === event.callId);
      const nextCall: LocalAgentToolCall = {
        callId: event.callId,
        name: event.name,
        status: existing?.status === "completed" || existing?.status === "failed" ? existing.status : "running",
        ...(event.category !== undefined
          ? { category: event.category }
          : existing?.category !== undefined
            ? { category: existing.category }
            : {}),
        ...(event.command !== undefined
          ? { command: event.command }
          : existing?.command !== undefined
            ? { command: existing.command }
            : {}),
        ...(event.argsSummary !== undefined
          ? { argsSummary: event.argsSummary }
          : existing?.argsSummary !== undefined
            ? { argsSummary: existing.argsSummary }
            : {}),
        ...(event.route !== undefined
          ? { route: event.route }
          : existing?.route !== undefined
            ? { route: existing.route }
            : {}),
        ...(event.providerId !== undefined
          ? { providerId: event.providerId }
          : existing?.providerId !== undefined
            ? { providerId: existing.providerId }
            : {}),
        ...(event.startedAtMs !== undefined
          ? { startedAtMs: event.startedAtMs }
          : existing?.startedAtMs !== undefined
            ? { startedAtMs: existing.startedAtMs }
            : {}),
        ...(existing?.resultSummary !== undefined ? { resultSummary: existing.resultSummary } : {}),
        ...(existing?.exitCode !== undefined ? { exitCode: existing.exitCode } : {}),
        ...(existing?.studioUrl !== undefined ? { studioUrl: existing.studioUrl } : {}),
        ...(existing?.finishedAtMs !== undefined ? { finishedAtMs: existing.finishedAtMs } : {}),
      };
      return {
        ...state,
        toolCalls: existing
          ? state.toolCalls.map((item) => (item.callId === event.callId ? nextCall : item))
          : [...state.toolCalls, nextCall],
      };
    }
    case "tool.completed": {
      if (state.turnId !== event.turnId) return state;
      const hasExisting = state.toolCalls.some((item) => item.callId === event.callId);
      const updated = hasExisting
        ? state.toolCalls.map((item) =>
            item.callId === event.callId
              ? {
                  ...item,
                  ...(event.name !== undefined ? { name: event.name } : {}),
                  ...(event.category !== undefined ? { category: event.category } : {}),
                  ...(event.command !== undefined ? { command: event.command } : {}),
                  ...(event.exitCode !== undefined ? { exitCode: event.exitCode } : {}),
                  status: event.ok ? ("completed" as const) : ("failed" as const),
                  ...(event.summary !== undefined ? { resultSummary: event.summary } : {}),
                  ...(event.route !== undefined ? { route: event.route } : {}),
                  ...(event.providerId !== undefined ? { providerId: event.providerId } : {}),
                  ...(event.studioUrl !== undefined ? { studioUrl: event.studioUrl } : {}),
                  ...(event.finishedAtMs !== undefined ? { finishedAtMs: event.finishedAtMs } : {}),
                }
              : item,
          )
        : [
            ...state.toolCalls,
            {
              callId: event.callId,
              name: event.name ?? "tool",
              ...(event.category !== undefined ? { category: event.category } : {}),
              ...(event.command !== undefined ? { command: event.command } : {}),
              ...(event.exitCode !== undefined ? { exitCode: event.exitCode } : {}),
              status: event.ok ? ("completed" as const) : ("failed" as const),
              ...(event.summary !== undefined ? { resultSummary: event.summary } : {}),
              ...(event.route !== undefined ? { route: event.route } : {}),
              ...(event.providerId !== undefined ? { providerId: event.providerId } : {}),
              ...(event.studioUrl !== undefined ? { studioUrl: event.studioUrl } : {}),
              ...(event.finishedAtMs !== undefined ? { finishedAtMs: event.finishedAtMs } : {}),
            },
          ];
      const artifacts = event.artifact
        ? [...state.artifacts.filter((a) => a.id !== event.artifact!.id), event.artifact]
        : state.artifacts;
      return {
        ...state,
        toolCalls: updated,
        artifacts,
        lastPreviewUrl: event.studioUrl ?? state.lastPreviewUrl,
      };
    }
    case "preview.ready":
      if (state.turnId !== event.turnId) return state;
      return {
        ...state,
        lastPreviewUrl: event.studioUrl,
        artifacts: [
          ...state.artifacts.filter((a) => a.projectId !== event.projectId || a.kind !== "studio"),
          {
            id: `studio:${event.studio}:${event.projectId}`,
            kind: "studio",
            title: event.title ?? `${event.studio.toUpperCase()} Studio`,
            studio: event.studio,
            projectId: event.projectId,
            studioUrl: event.studioUrl,
            route: "cloud-mcp",
          },
        ],
      };
    case "approval.requested":
      if (state.turnId !== event.turnId) return state;
      return { ...state, phase: "awaiting_approval", pendingApprovalId: event.approvalId };
    case "turn.completed":
      if (state.turnId !== event.turnId) return state;
      return {
        ...state,
        phase: "idle",
        pendingApprovalId: null,
        toolCalls: state.toolCalls.map((item) =>
          item.status === "running" ? { ...item, status: "completed" as const } : item,
        ),
      };
    case "turn.failed":
      if (state.turnId !== event.turnId) return state;
      return {
        ...state,
        phase: "idle",
        pendingApprovalId: null,
        toolCalls: state.toolCalls.map((item) =>
          item.status === "running" ? { ...item, status: "failed" as const } : item,
        ),
        errorCode: event.code,
        errorMessage: event.message,
      };
  }
}

export function requestLocalAgentAbort(state: LocalAgentTurnState): LocalAgentTurnState {
  if (state.phase !== "running" && state.phase !== "awaiting_approval") return state;
  return { ...state, phase: "aborting" };
}

/**
 * Pure circuit-breaker rule: any desktop account transition, session drain, or sign-out
 * MUST immediately terminate in-flight local agent runs and revoke in-memory relay nonces.
 */
export function shouldAbortLocalAgentOnSessionChange(input: {
  readonly previousAccountId: string | null;
  readonly nextAccountId: string | null;
  readonly nextSessionPhase: "SignedOut" | "Hydrating" | "Active" | "Draining";
}): boolean {
  if (
    input.nextSessionPhase === "Draining" ||
    input.nextSessionPhase === "SignedOut" ||
    input.nextSessionPhase === "Hydrating"
  ) {
    return true;
  }
  return input.previousAccountId !== input.nextAccountId;
}
