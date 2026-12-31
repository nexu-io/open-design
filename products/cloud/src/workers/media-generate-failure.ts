import { CONCURRENCY_GATE_ERROR_CODES } from '../../shared/monetization-gate.ts';
import { extractInvalidInputTrackingFields } from '../services/media-preflight-guidance.ts';
import { normalizeGatewayErrorCode, OUTCOME_UNKNOWN_CODES, type GatewayError } from '../services/model-gateway.ts';
import type { V2FailureCategory, V2GenerationFailureCode, V2GenerationFailureStage } from '../../tracking/v2/enums.ts';
import { mediaSubmissionFailure } from '../../tracking/v2/media-failure.ts';
import { policyRejectionFailure, type PolicyRejectionPhase } from '../../tracking/v2/policy-rejection.ts';

const WORKER_INFRA_UNAVAILABLE_CODES = new Set([
  'RUNTIME_AUTHORITY_UNAVAILABLE', 'API_WALLET_ADMISSION_UNAVAILABLE', 'BENEFIT_GRANTS_UNAVAILABLE',
  'WALLET_UNAVAILABLE', 'WALLET_ADMISSION_UNAVAILABLE', 'BILLING_UNAVAILABLE', 'BILLING_SERVICE_UNAVAILABLE',
  'ENTITLEMENT_UNAVAILABLE', 'ENTITLEMENT_CHECK_UNAVAILABLE', 'GRANT_SERVICE_UNAVAILABLE', 'SIGNUP_GRANT_SERVICE_UNAVAILABLE',
  'WORKSPACE_TASK_LEASE_UNAVAILABLE', 'PAID_MEDIA_QUOTE_UNAVAILABLE', 'MEDIA_SUBMIT_UNCONFIRMED',
  'MEDIA_EXECUTION_UNKNOWN', 'AUDIO_OUTCOME_UNKNOWN',
  'MEDIA_UNAVAILABLE', 'CATALOG_UNAVAILABLE', 'GENERATION_QUEUE_UNAVAILABLE', 'MEDIA_WORKER_UNAVAILABLE',
  'PRICING_UNAVAILABLE', 'AUTH_UNAVAILABLE', 'IDENTITY_UNAVAILABLE', 'AGENT_TURN_CHECK_UNAVAILABLE',
  'EXACT_PRICE_REQUIRED', 'GENERATION_DISPATCH_FAILED',
]);

const WORKER_INFRA_INTERNAL_CODES = new Set([
  'DATABASE_UNAVAILABLE', 'REDIS_UNAVAILABLE', 'INVALID_AMR', 'MEDIA_UPSTREAM_AUTH_FAILED',
  'UNAUTHORIZED', 'UNAUTHENTICATED', 'FORBIDDEN_API_KEY', 'API_KEY_INVALID',
  'INTERNAL_TOKEN_INVALID', 'OUTBOUND_HOST_DENIED', 'MEDIA_API_DISABLED',
]);

const WORKER_RISK_POLICY_CODES = new Set([
  'RISK_CONTROL_BLOCKED', 'RISK_BLOCKED', 'ANTI_ABUSE_BLOCKED',
  'ABUSE_BLOCKED', 'ACCOUNT_RISK_BLOCKED', 'FRAUD_BLOCKED', 'TRUST_SAFETY_BLOCKED',
]);

const WORKER_ENTITLEMENT_CODES = new Set([
  'MEDIA_FORBIDDEN', 'PLUS_REQUIRED', 'MEDIA_NOT_INCLUDED', 'MEDIA_TIER_NOT_INCLUDED', 'NO_ENTITLED_MEDIA_MODELS',
  'LIBRARY_QUOTA_EXCEEDED', 'LIBRARY_STORAGE_LIMIT',
  'WORKSPACE_FORBIDDEN', 'WORKSPACE_FROZEN', 'WORKSPACE_LOCKED', 'WORKSPACE_READ_ONLY',
  'ACCOUNT_FROZEN', 'ACCOUNT_BANNED',
]);

const WORKER_QUEUE_FULL_CODES = new Set(['QUEUE_FULL', 'MEDIA_QUEUE_FULL', 'QUEUE_OVERFLOW']);

const WORKER_INVALID_INPUT_CODES = new Set([
  'UNSUPPORTED_MEDIA_TYPE', 'ASSET_TOO_LARGE', 'MEDIA_CLIENT_ERROR',
  'MEDIA_CONFLICT', 'QUOTE_CONFIRMATION_REQUIRED',
  'REFERENCE_IMAGE_NOT_FOUND', 'CAPABILITY_NOT_FOUND', 'PROMPT_TOO_LONG',
]);

/**
 * Maps a media generation failure (gateway code, job stage, upstream code) onto the closed
 * `generation_finished` failure stage, code and category.
 */
export function classifyMediaGenerationFailure(
  rawCode?: string,
  stage?: string,
  savePending = false,
  options?: { upstreamCode?: string; policyPhase?: PolicyRejectionPhase },
): {
  failureStage: V2GenerationFailureStage;
  failureCode: V2GenerationFailureCode;
  failureCategory: V2FailureCategory;
} {
  const code = normalizeGatewayErrorCode(rawCode ?? '').toUpperCase();
  const upstreamUpper = options?.upstreamCode ? normalizeGatewayErrorCode(options.upstreamCode).toUpperCase() : '';
  const codes = upstreamUpper && upstreamUpper !== code ? [code, upstreamUpper] : [code];
  const has = (set: ReadonlySet<string>) => codes.some((c) => c !== '' && set.has(c));
  const hasMatch = (predicate: (c: string) => boolean) => codes.some((c) => c !== '' && predicate(c));
  const explicitStage: V2GenerationFailureStage | null =
    stage === 'saving' || stage === 'save'
      ? 'save'
      : stage === 'downloading' || stage === 'download'
        ? 'download'
        : stage === 'validation'
          ? 'validation'
          : stage === 'enqueue' || stage === 'queue'
            ? 'queue'
            : stage === 'upstream' || stage === 'generate' || stage === 'generating'
              ? 'upstream'
              : null;
  const mappedStage: V2GenerationFailureStage = explicitStage ?? (savePending ? 'save' : 'upstream');

  const submission = mediaSubmissionFailure(options?.upstreamCode, rawCode);
  if (submission) return { failureStage: mappedStage, ...submission };

  if (has(WORKER_INFRA_UNAVAILABLE_CODES)) {
    return { failureStage: mappedStage, failureCode: 'upstream_error', failureCategory: 'infra' };
  }
  if (has(WORKER_INFRA_INTERNAL_CODES) || hasMatch((c) => c.includes('API_KEY'))) {
    return { failureStage: mappedStage, failureCode: 'internal_error', failureCategory: 'infra' };
  }

  const policyCode = policyRejectionFailure({
    codes: [code, rawCode, options?.upstreamCode, upstreamUpper],
    phase: options?.policyPhase,
  });
  if (policyCode) return { failureStage: mappedStage, failureCode: policyCode, failureCategory: 'policy' };
  if (has(WORKER_RISK_POLICY_CODES)) {
    return { failureStage: mappedStage, failureCode: 'policy_blocked', failureCategory: 'policy' };
  }
  if (hasMatch((c) => c === 'UNSUPPORTED_MODALITY')) {
    return { failureStage: 'validation', failureCode: 'unsupported_modality', failureCategory: 'product' };
  }
  if (hasMatch((c) => c.includes('MODEL_NOT_FOUND') || c.includes('INVALID_MODEL') || c.includes('UNKNOWN_MODEL'))) {
    return { failureStage: 'validation', failureCode: 'invalid_input', failureCategory: 'product' };
  }
  if (
    hasMatch((c) =>
      c === 'QUOTA_EXCEEDED' ||
      c === 'INSUFFICIENT_QUOTA' ||
      c === 'BILLING_PAST_DUE' ||
      c === 'SIGNUP_GRANT_EXHAUSTED' ||
      c === 'SIGNUP_GRANT_EXPIRED' ||
      c === 'SIGNUP_GRANT_INSUFFICIENT' ||
      c === 'SIGNUP_GRANT_UNAVAILABLE' ||
      c.includes('BALANCE') ||
      c.includes('CREDIT') ||
      c.includes('INSUFFICIENT_FUNDS') ||
      c.includes('PAYMENT_REQUIRED'),
    )
  ) {
    return { failureStage: mappedStage, failureCode: 'insufficient_balance', failureCategory: 'user' };
  }
  if (hasMatch((c) => c === 'SIGNUP_GRANT_UNSUPPORTED_OPERATION' || c === 'UNAVAILABLE_CLOUD_MODEL')) {
    return { failureStage: 'validation', failureCode: 'entitlement_required', failureCategory: 'user' };
  }
  if (
    has(WORKER_ENTITLEMENT_CODES) ||
    hasMatch((c) =>
      c.includes('ENTITLEMENT') ||
      c.includes('NOT_ENTITLED') ||
      c.includes('TIER_MODEL_NOT_ENTITLED') ||
      c.includes('TIER_REQUEST_KIND_NOT_ENTITLED') ||
      c.includes('MODEL_ACCESS_DENIED') ||
      c.includes('PLAN_REQUIRED') ||
      c.includes('UPGRADE') ||
      c.includes('SIGNUP_GRANT'),
    )
  ) {
    return { failureStage: mappedStage, failureCode: 'entitlement_required', failureCategory: 'user' };
  }
  if (has(WORKER_QUEUE_FULL_CODES)) {
    return { failureStage: 'queue', failureCode: 'queue_full', failureCategory: 'infra' };
  }
  if (
    hasMatch((c) =>
      c.includes('TIER_LIMIT') ||
      c.includes('VIDEO_CONCURRENCY_LIMIT') ||
      c.includes('TENANT_CONCURRENCY') ||
      c.includes('WORKSPACE_CONCURRENCY') ||
      CONCURRENCY_GATE_ERROR_CODES.has(c.toLowerCase()) ||
      c === 'MODEL_LIMIT_EXCEEDED',
    )
  ) {
    return { failureStage: mappedStage, failureCode: 'rate_limited', failureCategory: 'user' };
  }
  if (
    hasMatch((c) =>
      c.includes('PROVIDER_CONCURRENCY') ||
      c.includes('UPSTREAM_RATE_LIMIT') ||
      c.includes('RATE_LIMIT') ||
      c.includes('TOO_MANY') ||
      c === 'HTTP_429',
    )
  ) {
    return { failureStage: mappedStage, failureCode: 'rate_limited', failureCategory: 'upstream' };
  }
  if (hasMatch((c) => c.includes('TIMEOUT') || c === 'HTTP_408' || c === 'HTTP_504')) {
    return {
      failureStage: mappedStage,
      failureCode: mappedStage === 'upstream' ? 'upstream_timeout' : 'timeout',
      failureCategory: mappedStage === 'upstream' ? 'upstream' : 'infra',
    };
  }
  if (hasMatch((c) => c.includes('STORAGE'))) {
    return { failureStage: mappedStage, failureCode: 'storage_failed', failureCategory: 'infra' };
  }
  if (mappedStage === 'download') {
    return { failureStage: 'download', failureCode: 'download_failed', failureCategory: 'infra' };
  }
  if (mappedStage === 'save') {
    return { failureStage: 'save', failureCode: 'storage_failed', failureCategory: 'infra' };
  }
  if (hasMatch((c) => c === 'MEDIA_UPSTREAM_INVALID')) {
    return { failureStage: 'upstream', failureCode: 'upstream_error', failureCategory: 'upstream' };
  }
  if (hasMatch((c) => c.includes('INVALID')) || has(WORKER_INVALID_INPUT_CODES)) {
    return { failureStage: 'validation', failureCode: 'invalid_input', failureCategory: 'product' };
  }
  return {
    failureStage: mappedStage,
    failureCode: mappedStage === 'upstream' ? 'upstream_error' : 'internal_error',
    failureCategory: mappedStage === 'upstream' ? 'upstream' : 'infra',
  };
}

export interface MediaFailureContext {
  errorMessage?: string;
  error?: unknown;
  errorCode?: string;
  stage?: string;
  upstreamErrorCode?: string;
  gateway?: Pick<GatewayError, 'invalidParams' | 'invalidReason' | 'outcomeUnknown'>;
  outcomeUnknown?: boolean;
}

/** Only structured diagnostics belong in the terminal event. Never spread the original error. */
export function mediaFailureDetails(failureCode: V2GenerationFailureCode, failure: MediaFailureContext = {}) {
  const { gateway, errorCode } = failure;
  if (failureCode === 'invalid_input') {
    const fallback = extractInvalidInputTrackingFields(errorCode);
    return {
      error_code: fallback.errorCode,
      invalid_field: gateway?.invalidParams?.[0] ?? fallback.invalidField,
      error_reason: gateway?.invalidReason ?? fallback.errorReason,
    };
  }
  const submission = mediaSubmissionFailure(failureCode);
  if (submission) return { error_code: submission.failureCode };
  const code = errorCode?.toLowerCase();
  if (code && (OUTCOME_UNKNOWN_CODES.has(code) || code === 'idempotency_key_reused')) {
    return { error_code: code };
  }
  return gateway?.outcomeUnknown || failure.outcomeUnknown ? { error_code: 'request_state_unknown' } : {};
}
