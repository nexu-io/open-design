import { trackingPolicy } from './content-policy.ts';

declare const __OPENTV_MAIN_PROCESS__: boolean;

export function structuredTrackingError(error: unknown): string | undefined {
  if (error instanceof Error && error.name === 'NodeValidationError') {
    return 'validation';
  }
  if (error && typeof error === 'object') {
    const rec = error as {
      code?: unknown;
      status?: unknown;
      statusCode?: unknown;
      linkStatus?: unknown;
      authExpired?: unknown;
      billing?: { code?: unknown };
    };
    const billingCode = typeof rec.billing?.code === 'string' ? rec.billing.code.toLowerCase() : '';
    const errCode = typeof rec.code === 'string' ? rec.code.toLowerCase() : '';
    const status = typeof rec.status === 'number' ? rec.status : typeof rec.statusCode === 'number' ? rec.statusCode : undefined;
    if (billingCode === 'insufficient_balance' || errCode === 'insufficient_balance' || status === 402) {
      return 'insufficient_balance';
    }
    if (billingCode === 'tier_limit_exceeded' || errCode === 'tier_limit_exceeded') {
      return 'tier_limit_exceeded';
    }
    if (rec.authExpired === true || errCode === 'not_signed_in' || errCode === 'auth_error' || status === 401) {
      return 'auth_expired';
    }
    if (errCode === 'aborted' || errCode === 'cancelled') return 'cancelled';
    // AgentTurnError uses rate_limited for both 429 and 503 but retains the HTTP status.
    const httpStatus = status ?? rec.linkStatus;
    if (typeof httpStatus === 'number' && Number.isInteger(httpStatus) && httpStatus >= 500 && httpStatus < 600) {
      return 'server_error';
    }
    if (errCode === 'rate_limited' || status === 429) return 'rate_limit';
    if (typeof __OPENTV_MAIN_PROCESS__ === 'undefined' || !__OPENTV_MAIN_PROCESS__) {
      const policy = trackingPolicy(error);
      if (policy) return policy;
    }
    if (status === 403) return 'tier_limit_exceeded';
  }
  return undefined;
}
