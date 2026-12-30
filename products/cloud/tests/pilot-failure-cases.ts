import { PILOT_MESSAGES } from '../gateway/cloud/pilot/messages.ts';
import type { SuperAgentPilotFailure } from '../shared/super-agent.ts';

const topUp: SuperAgentPilotFailure = { code: 'quota_exceeded', canContinue: false, guidance: 'top_up' };
const upgrade: SuperAgentPilotFailure = { code: 'model_not_entitled', canContinue: false, guidance: 'upgrade' };
const commit = 'shelf_commit_failed';

type FailureCase = {
  reason: string;
  nested?: string;
  message: string;
  category?: string;
  expected?: SuperAgentPilotFailure;
};

const cases: FailureCase[] = [
  { reason: 'quota_exceeded', message: PILOT_MESSAGES.quotaExceeded, category: 'TURN_FAILED', expected: topUp },
  { reason: 'model_not_entitled', message: PILOT_MESSAGES.modelNotEntitled, category: 'MODEL_ERROR', expected: upgrade },
  { reason: 'network', message: PILOT_MESSAGES.temporarilyUnavailable },
  { reason: 'provider_error', message: PILOT_MESSAGES.turnFailedRetry },
  { reason: commit, message: PILOT_MESSAGES.saveUnconfirmed },
];

// Preserve the original recovery actions in both field orders, including when only the diagnostic mentions a commit.
for (const [reason, dedicated, category, expected] of [
  ['auth_failed', PILOT_MESSAGES.authFailed, 'TURN_FAILED'],
  ['model_not_entitled', PILOT_MESSAGES.modelNotEntitled, 'MODEL_ERROR', upgrade],
  ['quota_exceeded', PILOT_MESSAGES.quotaExceeded, 'TURN_FAILED', topUp],
  ['insufficient_balance', PILOT_MESSAGES.quotaExceeded, 'TURN_FAILED', topUp],
  ['rate_limited', PILOT_MESSAGES.rateLimited, 'RATE_LIMITED'],
  ['network', PILOT_MESSAGES.temporarilyUnavailable, 'NETWORK_ERROR'],
  ['no_workspace_access', undefined, 'TURN_FAILED'],
  ['mount_fenced', undefined, 'TURN_FAILED'],
  [' SHELF_COMMIT_FAILED ', undefined, 'TURN_FAILED'],
  [' shelf_commit_failed ', undefined, 'TURN_FAILED'],
  ['SHELF_COMMIT_FAILED', undefined, 'TURN_FAILED'],
] as const) {
  cases.push(
    { reason, nested: commit, message: dedicated ?? PILOT_MESSAGES.saveUnconfirmed, category, expected },
    { reason: commit, nested: reason, message: PILOT_MESSAGES.saveUnconfirmed, category: 'TURN_FAILED' },
    { reason, nested: 'other', message: dedicated ?? PILOT_MESSAGES.turnFailed, category, expected },
    { reason: 'other', nested: reason, message: PILOT_MESSAGES.turnFailed, category: 'TURN_FAILED' },
  );
}

export const failureCases = cases.map((entry, index) => ({ ...entry, id: `failure-${index}` }));

export function failedInput(requestId: string, finalCursor: string | null, id: string) {
  const entry = failureCases.find(item => item.id === id);
  const failed = { requestId, state: 'failed', finalCursor, reason: entry?.reason ?? id };
  if (!entry?.nested) return failed;
  // A revision for one mount cannot establish that the entire turn was committed.
  return {
    ...failed,
    revisions: { 'shelf-1': 'r-1' },
    error: { code: entry.nested, message: 'private diagnostic: shelf_commit_failed', retryable: false },
  };
}
