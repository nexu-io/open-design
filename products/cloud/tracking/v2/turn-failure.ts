export const V2_TURN_FAILURE_STAGES = [
  'runtime_start',
  'model',
  'tool',
  'delivery',
  'timeout',
] as const;
export type V2TurnFailureStage = (typeof V2_TURN_FAILURE_STAGES)[number];

export const V2_TURN_FAILURE_CODES = [
  'insufficient_balance',
  'entitlement_required',
  'rate_limited',
  'sandbox_start_failed',
  'runtime_unavailable',
  'model_error',
  'model_timeout',
  'context_overflow',
  'tool_execution_failed',
  'delivery_failed',
  'shelf_commit_failed',
  'policy_blocked', 'input_policy_rejected', 'output_policy_rejected',
  'timeout',
  'internal_error',
  'unknown_error',
] as const;
export type V2TurnFailureCode = (typeof V2_TURN_FAILURE_CODES)[number];
