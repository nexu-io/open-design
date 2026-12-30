import type { SuperAgentPilotFailure } from '../shared/super-agent.ts';
import type { SuperAgentErrorAttribution, SuperAgentFailedStage } from '../tracking/tool-fields.ts';
import type { SuperAgentErrorCode } from '../tracking/tool-field-enums.ts';
import type {
  V2FailureCategory,
  V2TurnFailureCode,
  V2TurnFailureStage,
} from '../tracking/v2/enums.ts';
import { classifySuperAgentTurnFailure } from './super-agent-turn-failure.ts';

export type ClassifiedV2TurnFailure = {
  stage: V2TurnFailureStage;
  code: V2TurnFailureCode;
  category: V2FailureCategory;
};

/** Attaches a structured failure code to a Pilot error string or Error without mutating existing error codes. */
export function pilotFailureWithCode(error: string | Error, code?: string): string | Error {
  if (!code) return error;
  if (typeof error === 'string') return Object.assign(new Error(error), { code });
  if ('code' in error && error.code) return error;
  return Object.assign(new Error(error.message, { cause: error }), { code });
}

/** Resolves the turn failure stage while ensuring mid-turn failures after model/tool progress are attributed to `turn`. */
export function resolveSuperAgentFailedStage(input: {
  turnOutcome: 'completed' | 'failed' | 'cancelled';
  activeStage: SuperAgentFailedStage;
  errorCode?: SuperAgentErrorCode;
  turnToolCallCount: number;
  turnChangedFileCount: number;
  capturedTurnMessages: readonly { role: string }[];
}): SuperAgentFailedStage | undefined {
  if (input.turnOutcome !== 'failed') return undefined;
  const hasTurnExecutionProgress =
    input.turnToolCallCount > 0
    || input.turnChangedFileCount > 0
    || input.capturedTurnMessages.some(m => m.role === 'assistant' || m.role === 'reasoning' || m.role === 'tool');
  const observedStage: SuperAgentFailedStage =
    hasTurnExecutionProgress
    && (input.activeStage === 'resolve'
      || input.activeStage === 'spawn'
      || input.activeStage === 'initialize'
      || input.activeStage === 'session')
      ? 'turn'
      : input.activeStage;
  if (input.errorCode === 'RUNTIME_UNAVAILABLE') {
    return observedStage === 'resolve' || observedStage === 'spawn' ? 'resolve' : observedStage;
  }
  if (input.errorCode === 'SPAWN_FAILED') {
    return observedStage === 'resolve' || observedStage === 'spawn' || observedStage === 'initialize'
      ? 'spawn'
      : observedStage;
  }
  return observedStage;
}

/** Maps turn-end attribution, Pilot reason codes, and stage into V2 failure stage/code/category dimensions. */
export function classifySuperAgentV2TurnFailure(input: {
  failedStage?: SuperAgentFailedStage;
  errorAttribution?: SuperAgentErrorAttribution;
  isTimeout: boolean;
  turnToolFailureCount: number;
  pilotFailure?: SuperAgentPilotFailure;
  pilotReason?: string;
  pilotTerminalCode?: string;
  rawError?: string;
}): ClassifiedV2TurnFailure {
  return classifySuperAgentTurnFailure({
    errorCode: input.errorAttribution?.error_code,
    errorDetail: input.errorAttribution?.error_detail,
    errorDomain: input.errorAttribution?.error_domain,
    pilotFailureCode: input.pilotFailure?.code,
    pilotTerminalCode: input.pilotTerminalCode,
    pilotReason: input.pilotReason,
    failedStage: input.failedStage,
    isTimeout: input.isTimeout,
    toolFailureCount: input.turnToolFailureCount,
    rawError: input.rawError,
  });
}

function normalizeLogModelId(modelId: string | null | undefined): string | null {
  if (typeof modelId !== 'string') return null;
  const trimmed = modelId.trim();
  return trimmed ? trimmed.slice(0, 128) : null;
}

/** Emits a structured warning log capturing raw, Pilot, stage, and final V2 attribution fields for failed turns. */
function logSuperAgentTurnFailure(input: {
  chatId: string;
  turnId: string | null;
  engine: string;
  runtimeId: string;
  modelId: string | null;
  pilotRequestId?: string;
  pilotReason?: string;
  pilotFailureCode?: string;
  pilotTerminalCode?: string;
  errorAttribution?: SuperAgentErrorAttribution;
  activeStage: SuperAgentFailedStage;
  failedStage?: SuperAgentFailedStage;
  toolCallCount: number;
  v2Failure: ClassifiedV2TurnFailure;
  error?: string;
}): void {
  console.warn('[super-agent] Turn failed', {
    chatId: input.chatId,
    turnId: input.turnId,
    engine: input.engine,
    runtimeId: input.runtimeId,
    modelId: normalizeLogModelId(input.modelId),
    pilotRequestId: input.pilotRequestId ?? null,
    pilotReason: input.pilotReason ?? null,
    pilotFailureCode: input.pilotFailureCode ?? null,
    pilotTerminalCode: input.pilotTerminalCode ?? null,
    rawErrCode: input.errorAttribution?.error_code ?? null,
    errorDetail: input.errorAttribution?.error_detail ?? null,
    errorDomain: input.errorAttribution?.error_domain ?? null,
    activeStage: input.activeStage,
    failedStage: input.failedStage ?? null,
    toolCallCount: input.toolCallCount,
    v2FailureStage: input.v2Failure.stage,
    v2FailureCode: input.v2Failure.code,
    v2FailureCategory: input.v2Failure.category,
    errorSummary: input.error ? input.error.slice(0, 300) : null,
  });
}

/** Resolves stage + V2 failure attribution for a finished turn and logs structured context on failure. */
export function resolveSuperAgentTurnFailureTelemetry(input: {
  turnOutcome: 'completed' | 'failed' | 'cancelled';
  activeStage: SuperAgentFailedStage;
  turnToolCallCount: number;
  turnToolFailureCount: number;
  turnChangedFileCount: number;
  capturedTurnMessages: readonly { role: string }[];
  errorAttribution?: SuperAgentErrorAttribution;
  isTimeout: boolean;
  pilotFailure?: SuperAgentPilotFailure;
  pilotReason?: string;
  pilotTerminalCode?: string;
  chatId: string;
  turnId: string | null;
  engine: string;
  runtimeId: string;
  modelId: string | null;
  pilotRequestId?: string;
  error?: string;
  rawError?: string;
}): {
  failedStage?: SuperAgentFailedStage;
  v2Outcome: 'success' | 'cancelled' | 'failure';
  v2FailureStage?: V2TurnFailureStage;
  v2FailureCode?: V2TurnFailureCode;
  v2FailureCategory?: V2FailureCategory;
} {
  const failedStage = resolveSuperAgentFailedStage({
    turnOutcome: input.turnOutcome,
    activeStage: input.activeStage,
    errorCode: input.errorAttribution?.error_code,
    turnToolCallCount: input.turnToolCallCount,
    turnChangedFileCount: input.turnChangedFileCount,
    capturedTurnMessages: input.capturedTurnMessages,
  });
  const v2Outcome =
    input.turnOutcome === 'completed' ? 'success' : input.turnOutcome === 'cancelled' ? 'cancelled' : 'failure';
  if (v2Outcome !== 'failure') return { failedStage, v2Outcome };
  const v2Failure = classifySuperAgentV2TurnFailure({
    failedStage,
    errorAttribution: input.errorAttribution,
    isTimeout: input.isTimeout,
    turnToolFailureCount: input.turnToolFailureCount,
    pilotFailure: input.pilotFailure,
    pilotReason: input.pilotReason,
    pilotTerminalCode: input.pilotTerminalCode,
    rawError: input.rawError,
  });
  logSuperAgentTurnFailure({
    chatId: input.chatId,
    turnId: input.turnId,
    engine: input.engine,
    runtimeId: input.runtimeId,
    modelId: normalizeLogModelId(input.modelId),
    pilotRequestId: input.pilotRequestId,
    pilotReason: input.pilotReason,
    pilotFailureCode: input.pilotFailure?.code,
    pilotTerminalCode: input.pilotTerminalCode,
    errorAttribution: input.errorAttribution,
    activeStage: input.activeStage,
    failedStage,
    toolCallCount: input.turnToolCallCount,
    v2Failure,
    error: input.error,
  });
  return {
    failedStage,
    v2Outcome,
    v2FailureStage: v2Failure.stage,
    v2FailureCode: v2Failure.code,
    v2FailureCategory: v2Failure.category,
  };
}
