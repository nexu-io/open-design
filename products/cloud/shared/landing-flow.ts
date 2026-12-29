export const landingFlowId = 'landing-prompt-to-studio';
export const terminalPath = 'flows/terminal';
export const operationPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const revisionPattern = /^\d{1,40}$/;
const landingReasons = ['included', 'full', 'bucket'] as const;
export const outcomes = {
  ok: 'restored', attachments_skipped: 'partial', expired: 'expired', kept_existing: 'conflict', not_found: 'failed',
  owner_mismatch: 'failed', read_failed: 'failed', save_failed: 'failed', unknown: 'failed',
} as const;
export type ReasonCode = keyof typeof outcomes;
export type AutoSend = 'sent' | 'failed' | 'skipped' | 'unknown';

export function landingRollout(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const { flowId, variant, operationRef, reason, revision, autoSend } = raw as Record<string, unknown>;
  const choice = landingReasons.find(value => value === reason);
  if (!choice || flowId !== landingFlowId || variant !== 'new' ||
      typeof operationRef !== 'string' || !operationPattern.test(operationRef) ||
      typeof revision !== 'string' || !revisionPattern.test(revision)) return;
  return { flowId, variant, operationRef, reason: choice, revision, autoSend: autoSend === true } as const;
}
