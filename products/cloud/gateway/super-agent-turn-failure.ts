import type { V2FailureCategory, V2TurnFailureCode, V2TurnFailureStage } from '../tracking/v2/enums.ts';
import { policyRejectionFailure } from '../tracking/v2/policy-rejection.ts';

export interface SuperAgentTurnFailureSignals {
  /** Closed `superAgentError` code from the error attribution. */
  readonly errorCode?: string;
  readonly errorDetail?: string;
  readonly errorDomain?: string;
  readonly pilotFailureCode?: string;
  readonly pilotReason?: string;
  readonly pilotTerminalCode?: string;
  readonly failedStage?: string;
  readonly isTimeout: boolean;
  readonly toolFailureCount: number;
  /** Raw failure text, read only for content-policy identifiers. */
  readonly rawError?: string;
}

export interface SuperAgentTurnFailure {
  readonly stage: V2TurnFailureStage;
  readonly code: V2TurnFailureCode;
  readonly category: V2FailureCategory;
}

const PILOT_MODEL_OR_UPSTREAM_REASONS = new Set([
  'model_error',
  'model_not_found',
  'no_model',
  'model_unavailable',
  'unknown_model',
  'bad_request',
  'auth_failed',
  'turn_limit',
]);

const PILOT_UPSTREAM_NETWORK_REASONS = new Set([
  'upstream_unavailable',
  'stream_error',
  'worker_retry',
  'network',
]);

/** Maps a failed turn onto the closed `turn_finished` failure stage, code and category. */
export function classifySuperAgentTurnFailure(signals: SuperAgentTurnFailureSignals): SuperAgentTurnFailure {
  const rawErrCode = (signals.errorCode ?? '').toUpperCase();
  const rawErrDetail = (signals.errorDetail ?? '').toLowerCase();
  const pilotReason = (signals.pilotReason ?? '').toLowerCase();
  if (signals.pilotTerminalCode === 'SHELF_COMMIT_FAILED') {
    return { stage: 'delivery', code: 'shelf_commit_failed', category: 'infra' };
  }
  if (signals.errorDetail === 'quota_exhausted' || rawErrCode === 'RATE_LIMITED') {
    return {
      stage: 'model',
      code: signals.errorDetail === 'quota_exhausted' ? 'insufficient_balance' : 'rate_limited',
      category: 'user',
    };
  }
  // Pilot can reject the plan before the first progress event advances the stage.
  if (signals.pilotFailureCode === 'model_not_entitled' || rawErrDetail === 'model_account_unsupported') {
    return { stage: 'model', code: 'entitlement_required', category: 'user' };
  }
  // Content-policy refusals can also arrive before any progress, so they win over the runtime-start fallback.
  const policyCode = policyRejectionFailure({
    codes: [signals.pilotFailureCode, signals.errorCode, signals.errorDetail],
    text: signals.rawError,
  });
  if (policyCode) return { stage: 'model', code: policyCode, category: 'policy' };
  if (rawErrCode === 'CONTEXT_LIMIT' || rawErrDetail === 'model_context_limit') {
    return { stage: 'model', code: 'context_overflow', category: 'upstream' };
  }
  if (signals.isTimeout || rawErrCode === 'TIMEOUT') return { stage: 'timeout', code: 'timeout', category: 'infra' };
  if (rawErrCode.includes('ENTITLEMENT') || rawErrCode.includes('PLAN')) {
    return { stage: 'model', code: 'entitlement_required', category: 'user' };
  }
  const isModelOrUpstreamFailure =
    rawErrCode === 'MODEL_ERROR'
    || (rawErrCode === 'NETWORK_ERROR'
      && (signals.errorDomain === 'external_upstream' || PILOT_UPSTREAM_NETWORK_REASONS.has(pilotReason)))
    || PILOT_MODEL_OR_UPSTREAM_REASONS.has(pilotReason);
  if (isModelOrUpstreamFailure) {
    return { stage: 'model', code: 'model_error', category: 'upstream' };
  }
  const failedStage = signals.failedStage;
  if (
    failedStage === 'resolve'
    || failedStage === 'spawn'
    || failedStage === 'initialize'
    || rawErrCode === 'RUNTIME_UNAVAILABLE'
    || rawErrCode === 'SPAWN_FAILED'
  ) {
    return {
      stage: 'runtime_start',
      code: rawErrCode === 'RUNTIME_UNAVAILABLE' ? 'runtime_unavailable' : 'sandbox_start_failed',
      category: 'infra',
    };
  }
  if (signals.toolFailureCount > 0 && failedStage !== 'turn') {
    return { stage: 'tool', code: 'tool_execution_failed', category: 'product' };
  }
  return { stage: 'model', code: 'model_error', category: 'upstream' };
}
