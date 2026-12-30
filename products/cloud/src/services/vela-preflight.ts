import { createLogger } from '../infra/logger.ts';
import { GatewayError, normalizeGatewayErrorCode } from './model-gateway.ts';

type Candidate = {
  readonly model: string;
  readonly parameters: Readonly<Record<string, string | number>>;
  readonly provisional: boolean;
};

export type VelaBlock = {
  readonly code: string;
  readonly action: 'upgrade' | 'topup';
  readonly alternatives: readonly Candidate[];
  readonly upgradeUrl?: string;
  readonly rechargeUrl?: string;
};

export type PreflightEvent = {
  operation: string;
  outcome: 'blocked' | 'passed' | 'provisional';
  alternativeCount: number;
  reason?: string;
};

const logger = createLogger();
const reasons = new Set([
  'insufficient_balance', 'insufficient_credits', 'balance_insufficient', 'credits_exhausted',
  'balance_low', 'quota_exceeded', 'signup_grant_exhausted', 'tier_model_not_entitled',
  'tier_request_kind_not_entitled', 'tier_not_entitled', 'media_tier_not_included',
  'model_not_entitled', 'model_access_denied', 'entitlement_required', 'plan_not_entitled',
  'plan_required', 'upgrade_required', 'signup_grant_restricted', 'signup_grant_unsupported_operation',
]);

/** The SDK emits one final event, excluding individual recommendation probes. */
export function observePreflight(event: PreflightEvent): void {
  if (!/^(images\.(generations|edits)|(videos|3d|worlds)\.tasks|audio\.(speech|music|generations|sound-effects))$/.test(event.operation)
    || !['blocked', 'passed', 'provisional'].includes(event.outcome)) return;
  logger.info('Vela media preflight', {
    operation: event.operation,
    outcome: event.outcome,
    alternativeCount: Number.isInteger(event.alternativeCount) ? Math.max(0, Math.min(3, event.alternativeCount)) : 0,
    ...(event.reason && reasons.has(event.reason) ? { reason: event.reason } : {}),
  });
}

function safeCandidates(candidates: readonly Candidate[]): Candidate[] {
  if (!Array.isArray(candidates)) return [];
  return candidates.slice(0, 3).flatMap((candidate: Candidate) => {
    if (!candidate || typeof candidate.model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,179}$/.test(candidate.model)
      || typeof candidate.provisional !== 'boolean' || !candidate.parameters
      || typeof candidate.parameters !== 'object' || Array.isArray(candidate.parameters)) return [];
    const entries = Object.entries(candidate.parameters);
    // Reject the whole suggestion if a change cannot be safely represented.
    if (entries.some(([key, value]) => !['size', 'resolution', 'output.resolution', 'quality'].includes(key)
      || !(typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,32}$/.test(value) || typeof value === 'number' && Number.isFinite(value)))) return [];
    return [{ model: candidate.model, parameters: Object.fromEntries(entries), provisional: candidate.provisional }];
  });
}

export type BillingGuidance = (code: string) => {
  action: VelaBlock['action'];
  upgradeUrl: string;
  rechargeUrl?: string;
} | undefined;

export function blockedPreflight(block: VelaBlock, guidanceFor?: BillingGuidance): GatewayError {
  const { action, code } = block;
  if (!reasons.has(code) || (action !== 'topup' && action !== 'upgrade')) {
    return new GatewayError('provider_error', 'Invalid Vela preflight response.', { status: 502 });
  }
  // Only the trusted SDK helper bound to the active workspace may produce links.
  const guidance = guidanceFor?.(code);
  const links: Pick<VelaBlock, 'upgradeUrl' | 'rechargeUrl'> = guidance?.action === action ? {
    upgradeUrl: guidance.upgradeUrl,
    ...(action === 'topup' && guidance.rechargeUrl ? { rechargeUrl: guidance.rechargeUrl } : {}),
  } : {};
  const preflight = { action, code, ...links, alternatives: safeCandidates(block.alternatives) };
  const destination = links.rechargeUrl ?? links.upgradeUrl;
  const instruction = action === 'topup' ? 'Top up your balance' : 'Upgrade your plan or review the suggested settings';
  return new GatewayError(normalizeGatewayErrorCode(code),
    `Generation was not submitted. ${instruction}${destination ? ' at ' + destination : ''}. Confirm any changes before retrying.`, {
      status: action === 'topup' ? 402 : 403, upstreamCode: code, retryable: false, preflight,
    });
}
