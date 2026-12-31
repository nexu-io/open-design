/**
 * Single source of truth for monetization gate semantics, structured error codes,
 * error-to-gate classification, Super Agent error regexes, and preflight account
 * media entitlement resolution.
 *
 * Pure module: zero UI, zero DOM, zero IO — shared directly by gateway, server, Super Agent, and Studio.
 */
import type { Model, ProviderState } from './gateway.ts';

export type MonetizationGateKind = 'plan' | 'balance' | 'concurrency' | 'resolution';

export type MonetizationGateReason =
  | 'plan_not_included'
  | 'insufficient_balance'
  | 'quota_exceeded'
  | 'billing_past_due'
  | 'concurrency_limit'
  | 'high_resolution';

export interface MonetizationGateClassification {
  kind: MonetizationGateKind;
  reason: MonetizationGateReason;
}

export interface NormalizedMonetizationError {
  status?: number;
  code?: string;
  message: string;
}

export interface ClassifyMonetizationGateOptions {
  /**
   * Optional route provider ID (e.g. `account`, `opendesign`, `fal`, `wavespeed`).
   * When present and not an OpenDesign provider (`account` or `opendesign`), OpenDesign
   * monetization gates are suppressed so BYOK billing/plan/quota errors never open an OpenDesign paywall.
   */
  provider?: string | null;
}

/** Clear, actionable preflight message when a signed-in account's plan excludes multimodal generation. */
export const ACCOUNT_NOT_ENTITLED_MESSAGE =
  'Multimodal generation requires OpenDesign Plus or above; upgrade your plan or configure an available provider.';

export function accountNotEntitledMessage(options?: { codexHint?: boolean }): string {
  return options?.codexHint
    ? 'Multimodal generation requires OpenDesign Plus or above; upgrade your plan, configure an available provider, or explicitly select codex:image-generation.'
    : ACCOUNT_NOT_ENTITLED_MESSAGE;
}

export const PLAN_GATE_ERROR_CODES: ReadonlySet<string> = new Set<string>([
  'account_not_entitled',
  'plan_not_entitled',
  'tier_model_not_entitled', 'signup_grant_restricted',
  'signup_grant_required',
  'signup_grant_unsupported_operation',
  'tier_request_kind_not_entitled',
  'model_access_denied',
  'plan_required',
  'upgrade_required',
  'media_not_included',
  'entitlement_required',
  'plus_required',
]);

export const BILLING_ATTENTION_ERROR_CODES: ReadonlySet<string> = new Set<string>([
  'billing_past_due',
  'subscription_past_due',
  'payment_method_required',
]);

export const BALANCE_GATE_ERROR_CODES: ReadonlySet<string> = new Set<string>([
  'balance_low',
  'insufficient_balance',
  'insufficient_credits',
  'credits_exhausted',
  'signup_grant_exhausted',
  'signup_grant_expired',
  'signup_grant_insufficient',
  'signup_grant_unavailable',
  'quota_exceeded',
  ...BILLING_ATTENTION_ERROR_CODES,
]);

// Explicit account/workspace limits only. Supplier capacity errors and bare 429s are separate.
export const CONCURRENCY_GATE_CODE_LIST = [
  'concurrency_limit',
  'concurrency_limit_exceeded',
  'media_concurrency_limit_exceeded',
  'model_limit_exceeded',
  'video_concurrency_limit_exceeded',
  'image_concurrency_limit_exceeded',
  'audio_concurrency_limit_exceeded',
  'model_concurrency_limit_exceeded',
  'too_many_concurrent_tasks',
  'tier_limit_exceeded',
] as const;

export const CONCURRENCY_GATE_ERROR_CODES: ReadonlySet<string> = new Set(CONCURRENCY_GATE_CODE_LIST);

/** Resolves the AMR plan concurrency slot cap for a normalized OpenDesign subscription tier. */
export function resolvePlanConcurrencySlotCap(plan: string | null | undefined): number {
  const normalized = (plan ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'free' || normalized === 'team_basic') return 3;
  if (normalized === 'go' || normalized === 'team_go') return 10;
  if (normalized === 'plus' || normalized === 'team_plus') return 20;
  if (
    normalized === 'ultra'
    || normalized === 'team_ultra'
    || normalized === 'enterprise'
    || normalized === 'team_enterprise'
  ) {
    return 100;
  }
  return 30;
}

/**
 * Generic transport/tool wrapper codes that carry no specific refusal semantics of their own,
 * allowing free-text fallback heuristics to inspect the message. Any other explicit code
 * (e.g. `ACCOUNT_SIGNED_OUT`, `KEY_REJECTED`, `PAID_GENERATION_FORBIDDEN`, `CONTENT_BLOCKED`,
 * `OPTIONS_INVALID`) is treated as authoritative and never falls through to paywall heuristics.
 */
const GENERIC_WRAPPER_ERROR_CODES: ReadonlySet<string> = new Set<string>([
  'tool_failed',
  'provider_error',
  'capability_unavailable',
  'remote_failed',
  'upstream_request_failed',
  'error',
  'unknown',
]);

function codeWordPattern(codes: ReadonlySet<string>): string {
  return [...codes].map(code => `\\b${code}\\b`).join('|');
}

/** Shared monetization text matchers derived directly from the canonical code sets above. */
export const PLAN_ENTITLEMENT_ERROR_RE = new RegExp(
  `${codeWordPattern(PLAN_GATE_ERROR_CODES)}|requires OpenDesign Plus|plan does not include|not included in your plan|upgrade to (?:OpenDesign )?Plus|upgrade your plan`,
  'i',
);

export const BILLING_ATTENTION_ERROR_RE = new RegExp(
  `${codeWordPattern(BILLING_ATTENTION_ERROR_CODES)}|billing past due|subscription past due|payment method required|billing needs attention`,
  'i',
);

export const LOW_BALANCE_ERROR_RE = new RegExp(
  `${codeWordPattern(BALANCE_GATE_ERROR_CODES)}|balance is too low|low[_ ]balance|insufficient[_ ]balance|insufficient[_ ]credits|insufficient[_ ]quota|insufficient[_ ]funds|not enough credits|not enough balance|credits exhausted|out of credits|quota depleted|quota exhausted|quota exceeded|weekly quota|free quota|free credits|payment required|billing past due|billing needs attention|\\b402\\b`,
  'i',
);

const BALANCE_EXHAUSTED_TEXT_RE = new RegExp(
  `${codeWordPattern(BALANCE_GATE_ERROR_CODES)}|balance is too low|low[_ ]balance|insufficient[_ ]balance|insufficient[_ ]credits|insufficient[_ ]quota|insufficient[_ ]funds|not enough credits|not enough balance|credits exhausted|out of credits|quota depleted|quota exhausted|quota exceeded|weekly quota|free quota|free credits|payment required|\\bhttp\\s*402\\b|\\bstatus\\s*402\\b|\\b402\\s+payment\\b`,
  'i',
);

export const CONCURRENCY_LIMIT_ERROR_RE = new RegExp(
  `${codeWordPattern(CONCURRENCY_GATE_ERROR_CODES)}|concurrency limit|concurrent tasks? limit`,
  'i',
);

const HTTP_403_PLAN_TEXT_RE = /\bopendesign plus\b|\bplus plan\b|\bupgrade\b|\bentitlement\b/i;

/** True when `providerId` is an OpenDesign-managed billing/entitlement route (`account` or `opendesign`). */
export function isOpenDesignMonetizationProvider(providerId: string | null | undefined): boolean {
  return providerId === 'account' || providerId === 'opendesign';
}

/**
 * True when an error code represents a structured auth or monetization gate refusal
 * that HTTP routes must preserve verbatim in JSON responses.
 */
export function isStructuredGateErrorCode(code: string): boolean {
  const normalized = code.trim().toLowerCase();
  if (!normalized) return false;
  return normalized === 'account_signed_out'
    || PLAN_GATE_ERROR_CODES.has(normalized)
    || BALANCE_GATE_ERROR_CODES.has(normalized)
    || CONCURRENCY_GATE_ERROR_CODES.has(normalized);
}

/** Normalizes heterogeneous Error, HTTP response, job failure, and string inputs into a single shape. */
export function normalizeMonetizationError(error: unknown): NormalizedMonetizationError | null {
  if (typeof error === 'string') {
    const message = error.trim();
    return message ? { message } : null;
  }
  if (!error || typeof error !== 'object') return null;
  const candidate = error as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    errorCode?: unknown;
    message?: unknown;
  };
  const status = typeof candidate.status === 'number'
    ? candidate.status
    : typeof candidate.statusCode === 'number'
      ? candidate.statusCode
      : undefined;
  const code = typeof candidate.code === 'string' && candidate.code.trim()
    ? candidate.code.trim()
    : typeof candidate.errorCode === 'string' && candidate.errorCode.trim()
      ? candidate.errorCode.trim()
      : undefined;
  const message = typeof candidate.message === 'string' ? candidate.message.trim() : '';
  if (status === undefined && !code && !message) return null;
  return { status, code, message };
}

function resolveBalanceReason(
  code: string,
  lowerMessage: string,
): Extract<MonetizationGateReason, 'billing_past_due' | 'quota_exceeded' | 'insufficient_balance'> {
  if (BILLING_ATTENTION_ERROR_CODES.has(code) || BILLING_ATTENTION_ERROR_RE.test(lowerMessage)) {
    return 'billing_past_due';
  }
  if (code === 'quota_exceeded' || lowerMessage.includes('quota')) {
    return 'quota_exceeded';
  }
  return 'insufficient_balance';
}

function isBalanceExhaustedMessage(message: string): boolean {
  return (
    BILLING_ATTENTION_ERROR_RE.test(message)
    || BALANCE_EXHAUSTED_TEXT_RE.test(message)
    || message.includes('balance is too low')
    || message.includes('insufficient balance')
    || message.includes('insufficient credits')
    || message.includes('credits exhausted')
    || message.includes('out of credits')
    || message.includes('quota depleted')
    || message.includes('quota exceeded')
    || (message.includes('balance') && message.includes('top up'))
  );
}

/**
 * Classifies an API, gateway, or job error into an orthogonal monetization gate.
 *
 * Precedence:
 * 1. Provider & HTTP guards: non-OpenDesign BYOK providers, 5xx outages, and 401 auth errors never open a paywall.
 * 2. Authoritative structured error codes (`plan`, `balance`, `concurrency`, plus `RATE_LIMITED` when message explicitly cites concurrency or HTTP 402 / exhausted quota).
 * 3. HTTP 402 fallback (after structured gate codes).
 * 4. Free-text fallback — runs ONLY when no structured code is present or the code is a generic wrapper.
 */
export function classifyMonetizationGateError(
  error: unknown,
  options: ClassifyMonetizationGateOptions = {},
): MonetizationGateClassification | null {
  if (options.provider && !isOpenDesignMonetizationProvider(options.provider)) return null;

  const normalized = normalizeMonetizationError(error);
  if (!normalized) return null;

  const { status } = normalized;
  const code = (normalized.code ?? '').toLowerCase();
  const message = normalized.message.toLowerCase();

  // 1. Hard guards: never open a paywall on transient 5xx outages or 401 auth failures.
  if (status !== undefined && (status >= 500 || status === 401)) return null;

  // 2. Authoritative structured error codes take strict precedence over HTTP status and free text.
  if (code && PLAN_GATE_ERROR_CODES.has(code)) {
    return { kind: 'plan', reason: 'plan_not_included' };
  }
  if (code && BALANCE_GATE_ERROR_CODES.has(code)) {
    return { kind: 'balance', reason: resolveBalanceReason(code, message) };
  }
  if (code && CONCURRENCY_GATE_ERROR_CODES.has(code)) {
    return { kind: 'concurrency', reason: 'concurrency_limit' };
  }
  // Telemetry normalizes tier/media concurrency rejections (and some HTTP 402 quota errors, OPEND-6984)
  // to `RATE_LIMITED`; classify concurrency or explicit 402/quota exhaustion before returning null.
  if (code === 'rate_limited') {
    if (CONCURRENCY_LIMIT_ERROR_RE.test(message)) {
      return { kind: 'concurrency', reason: 'concurrency_limit' };
    }
    if (status === 402 || isBalanceExhaustedMessage(message)) {
      return { kind: 'balance', reason: resolveBalanceReason(code, message) };
    }
    return null;
  }

  // 3. HTTP 402 Payment Required fallback (after structured codes so e.g. concurrency codes keep priority).
  if (status === 402) {
    return { kind: 'balance', reason: resolveBalanceReason(code, message) };
  }

  // 4. Explicit non-gate structured codes are authoritative and must not fall through to message heuristics.
  if (code && !GENERIC_WRAPPER_ERROR_CODES.has(code)) return null;

  // 5. Free-text fallback when structured error codes are absent or generic wrappers.
  if (isBalanceExhaustedMessage(message)) {
    return { kind: 'balance', reason: resolveBalanceReason(code, message) };
  }

  if (CONCURRENCY_LIMIT_ERROR_RE.test(message)) {
    return { kind: 'concurrency', reason: 'concurrency_limit' };
  }

  if (
    PLAN_ENTITLEMENT_ERROR_RE.test(message)
    || (status === 403 && HTTP_403_PLAN_TEXT_RE.test(message))
  ) {
    return { kind: 'plan', reason: 'plan_not_included' };
  }

  return null;
}

export function isUnifiedCloudGateway(
  providers: readonly Pick<ProviderState, 'id' | 'credentialSource'>[] | undefined,
): boolean {
  return providers?.length === 1 && providers[0].id === 'opendesign' && providers[0].credentialSource === 'environment';
}

export function needsUnifiedCloudMediaUpgrade(
  providers: readonly Pick<ProviderState, 'id' | 'available' | 'credentialSource' | 'mediaEntitlement'>[] | undefined,
): boolean {
  const provider = providers?.[0];
  return isUnifiedCloudGateway(providers) && provider?.available === false && provider.mediaEntitlement === 'not-included';
}

/** True when the signed-in OpenDesign account provider is confirmed on a plan without bundled media. */
export function isAccountPlanNotIncluded(
  providers: readonly Pick<ProviderState, 'id' | 'available' | 'mediaEntitlement'>[] | undefined,
): boolean {
  const account = providers?.find(provider => provider.id === 'account');
  return Boolean(account?.available && account.mediaEntitlement === 'not-included');
}

/** True when at least one OpenDesign route (`account` or `opendesign`) is ready with media entitlement included or unknown. */
export function hasReadyOpenDesignMediaProvider(
  providers: readonly Pick<ProviderState, 'id' | 'available' | 'mediaEntitlement'>[] | undefined,
): boolean {
  return Boolean(providers?.some(
    provider => isOpenDesignMonetizationProvider(provider.id)
      && provider.available
      && provider.mediaEntitlement !== 'not-included',
  ));
}

/**
 * Resolves whether the targeted model (or empty available set) is blocked by a signed-in
 * OpenDesign account whose plan excludes multimodal generation (`mediaEntitlement === 'not-included'`).
 *
 * Honors per-model live entitlements (`entitledModelIds`, e.g. Go-entitled MAGI-2).
 */
export function isAccountMediaPlanBlocked(options: {
  providers: readonly Pick<ProviderState, 'id' | 'available' | 'mediaEntitlement' | 'entitledModelIds'>[] | undefined;
  activeModel?: Pick<Model, 'id' | 'provider'>;
  hasAvailableModel: boolean;
}): boolean {
  if (!isAccountPlanNotIncluded(options.providers)) return false;
  const account = options.providers?.find(provider => provider.id === 'account');
  if (options.activeModel?.provider === 'account') {
    return !account?.entitledModelIds?.includes(options.activeModel.id);
  }
  return !options.hasAvailableModel;
}

/**
 * Advisory preflight prompt for the OpenDesign account provider in menus and remix drawing flows.
 */
export function resolveAccountMediaPrompt(
  providers: readonly Pick<ProviderState, 'id' | 'available' | 'configured' | 'mediaEntitlement'>[],
): 'sign-in' | 'upgrade' | undefined {
  const account = providers.find(provider => provider.id === 'account');
  if (!account) return undefined;
  if (account.available) return account.mediaEntitlement === 'not-included' ? 'upgrade' : undefined;
  const cloud = providers.find(provider => provider.id === 'opendesign');
  if (cloud && !cloud.configured && !cloud.available) return 'sign-in';
  return undefined;
}
