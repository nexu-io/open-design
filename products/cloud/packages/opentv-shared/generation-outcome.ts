export const SETTLED_MEDIA_PERSIST_FAILED = 'SETTLED_MEDIA_PERSIST_FAILED';

export function isSettledTransferPending(errorCode: unknown, status?: string): boolean {
  if (typeof errorCode !== 'string') return false;
  if (errorCode.trim().toLowerCase() !== SETTLED_MEDIA_PERSIST_FAILED.toLowerCase()) return false;
  return !status || ['running', 'submitting', 'cancelling'].includes(status);
}

// Older workers persisted the last transport/receipt error on timeout. Do not
// infer uncertainty from arbitrary provider text or from a confirmed task failure.
const unconfirmed = new Set([
  'generation_result_unconfirmed', 'request_state_unknown', 'order_not_found_upstream',
  'upstream_request_state_unknown', 'upstream_idempotency_key_reused',
  'upstream_timeout', 'upstream_request_failed', 'upstream_task_timeout', 'text_completion_timeout',
  'invalid_upstream_response', 'invalid_upstream_task', 'invalid_upstream_status', 'generation_persist_failed',
]);

export function isInspectableVideoFailure(code?: string | null): boolean {
  return code === 'UPSTREAM_REQUEST_STATE_UNKNOWN' || code === 'request_state_unknown'
    || code === 'UPSTREAM_IDEMPOTENCY_KEY_REUSED' || code === 'idempotency_key_reused';
}

export function isUnconfirmedGeneration(value: unknown, status = 'failed'): boolean {
  if (typeof value !== 'string') return false;
  const code = value.trim().toLowerCase();
  if (code === SETTLED_MEDIA_PERSIST_FAILED.toLowerCase()) return false;
  // Only reconciliation writes an error on an active generation. The next
  // successful inspection clears it without marking the node as failed.
  if (status !== 'failed') return !!code && ['submitting', 'running', 'cancelling'].includes(status);
  return unconfirmed.has(code) || /^upstream_http_(404|408|409|5\d\d)$/.test(code);
}
