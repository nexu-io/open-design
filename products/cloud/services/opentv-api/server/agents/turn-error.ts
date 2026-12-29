import { safeRechargeUrl, type LinkBilling } from '../../../../packages/opentv-shared/link-billing.ts';

export class AgentTurnError extends Error {
  code: string;
  linkStatus?: number;
  details?: { resetAt?: string | number; rechargeUrl?: string };

  get billing(): LinkBilling | undefined {
    if (this.code !== 'insufficient_balance' && this.code !== 'tier_limit_exceeded') return;
    const reset = this.details?.resetAt;
    const date = typeof reset === 'number' ? new Date(reset < 1e12 ? reset * 1000 : reset) : undefined;
    return {
      code: this.code,
      resetAt: typeof reset === 'string' ? reset : date && Number.isFinite(date.getTime()) ? date.toISOString() : undefined,
      rechargeUrl: safeRechargeUrl(this.details?.rechargeUrl),
    };
  }

  constructor(code: string, message: string, details?: AgentTurnError['details']) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
