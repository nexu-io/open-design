/**
 * Failure and upstream error classification helpers for Cloud Pilot media tracking (OPEND-7848).
 */
import { sanitizeDiagnosticErrorSummary } from '../../../shared/cloud-tracking-bridge.ts';
import { isMediaValidation422, MEDIA_VALIDATION_CODES } from '../../../shared/gateway.ts';
import { CONCURRENCY_GATE_ERROR_CODES } from '../../../shared/monetization-gate.ts';
import { sanitizeV2UpstreamErrorCode } from '../../../tracking/v2/contract.ts';
import type {
  V2FailureCategory,
  V2GenerationFailureCode,
  V2GenerationFailureStage,
  V2Outcome,
} from '../../../tracking/v2/enums.ts';
import { mediaSubmissionFailure } from '../../../tracking/v2/media-failure.ts';
import { policyRejectionFailure, type PolicyRejectionPhase } from '../../../tracking/v2/policy-rejection.ts';
import {
  PAID_MEDIA_APPROVAL_ERROR_CODES,
  classifyPaidMediaApprovalError,
} from './approval-errors.ts';

export { sanitizeDiagnosticErrorSummary as sanitizePilotDiagnosticErrorSummary };

const AMR_MEDIA_ERROR_RE = /\[media_error:([a-z0-9_]+)\]/i;
const BRACKET_CODE_RE = /\[code=([a-z0-9_.-]+)\]/i;
const LEADING_STRUCTURED_CODE_RE = /^(?:\[media_error:[a-z0-9_]+\]\s*)?([a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?=\s*[:([]|$)/i;
const PLAIN_TEXT_HTTP_STATUS_RE = /\b(?:http(?:[_\s:]+|(?:\s+status)?\s*[:=]?\s*)|status(?:\s+code)?\s*[:=]\s*)([45]\d{2})\b/i;
const HARNESS_TOOL_ABORT_RE =
  /<harness>\s*(?:\[error\]\s*)?(?:tool\s+[\w.:-]+\s+was\s+(?:aborted|cancell?ed)|(?:the\s+operation|request|execution|tool\s+call)\s+was\s+(?:aborted|cancell?ed)|(?:aborted|cancell?ed)\b)|\btool\s+[\w.:-]+\s+was\s+(?:aborted|cancell?ed)\b|\b(?:the\s+operation|request|execution|tool\s+call)\s+was\s+(?:aborted|cancell?ed)\b/i;
const GENERIC_ABORT_TOKEN_RE = /\b(?:abort_?error|err_aborted)\b/i;
const NEGATED_OR_PEER_ABORT_RE = /\b(?:(?:not|never)\s+(?:been\s+)?(?:aborted|cancell?ed)|(?:aborted|reset)\s+by\s+peer)\b/i;
const TOOL_VALIDATION_TEXT_RE = /\bvalidation\s+failed\s+for\s+tool\b/i;
const TOP_LEVEL_PROMPT_GUIDANCE_RE = /\bpass\b[^\n]{0,80}\bin\s+top-level\s+prompt\b/i;
const CAPABILITY_REF_RANGE_RE = /\bcapability\s+[\w-]+\s+requires\s+\d+\.\.\d+\s+reference\b/i;
const NOT_ENTITLED_TEXT_RE = /\bnot\s+entitled\b/i;

function isPlainTextToolAbort(rawErrorText: string, lower: string): boolean {
  if (!rawErrorText) return false;
  // Never misclassify AbortSignal timeouts, schema validation, peer resets, or negated phrases as cancellation.
  if (lower.includes('timed out') || lower.includes('timeout')) return false;
  if (TOOL_VALIDATION_TEXT_RE.test(rawErrorText)) return false;
  if (NEGATED_OR_PEER_ABORT_RE.test(rawErrorText)) return false;
  return HARNESS_TOOL_ABORT_RE.test(rawErrorText) || GENERIC_ABORT_TOKEN_RE.test(rawErrorText);
}

function isPlainTextGuardCancelled(lower: string): boolean {
  return (
    lower.includes('paid media generation paused for human confirmation') ||
    lower.includes('paid media generation was declined') ||
    lower.includes('paid media confirmation was cancelled') ||
    lower.includes('paid media confirmation was superseded') ||
    lower.includes('blocked standalone media generation outside the tv canvas')
  );
}

const PILOT_LOCAL_ONLY_ERROR_CODES = new Set([
  'outbound_host_denied', 'paid_generation_forbidden', 'paid_media_forbidden',
  ...PAID_MEDIA_APPROVAL_ERROR_CODES,
  'storage_failed', 'media_save_failed', 'project_write_failed', 'write_failed', 'blob_write_failed',
  'media_target_unverified', 'media_api_disabled', 'aborted', 'cancelled', 'canceled',
]);
const PILOT_WRAPPER_ERROR_CODES = new Set([
  'capability_run_failed', 'job_read_failed', 'job_write_failed', 'tool_failed', 'error', 'unknown', 'unknown_error',
]);
const GENERIC_UPSTREAM_WRAPPER_CODES = new Set([
  'remote_task_failed', 'provider_error', 'media_unavailable', 'upstream_error',
]);
const PILOT_INTERNAL_ERROR_CODES = new Set([...PILOT_LOCAL_ONLY_ERROR_CODES, ...PILOT_WRAPPER_ERROR_CODES]);
const ENTITLEMENT_INFRA_UNAVAILABLE_TEXT_RE =
  /\b(?:service|check|server|backend|upstream|authority|wallet|grants)\s+(?:is\s+)?(?:temporarily\s+)?unavailable\b/i;

const BACKEND_INFRA_UNAVAILABLE_CODES = new Set([
  'runtime_authority_unavailable', 'api_wallet_admission_unavailable', 'benefit_grants_unavailable',
  'wallet_unavailable', 'wallet_admission_unavailable', 'billing_unavailable', 'billing_service_unavailable',
  'entitlement_unavailable', 'entitlement_check_unavailable', 'grant_service_unavailable', 'signup_grant_service_unavailable',
  'workspace_task_lease_unavailable', 'paid_media_quote_unavailable', 'media_submit_unconfirmed',
  'media_execution_unknown', 'audio_outcome_unknown',
  'media_unavailable', 'catalog_unavailable', 'generation_queue_unavailable', 'media_worker_unavailable',
  'pricing_unavailable', 'auth_unavailable', 'identity_unavailable', 'agent_turn_check_unavailable',
  'exact_price_required', 'generation_dispatch_failed',
]);
const BACKEND_INFRA_UNAVAILABLE_TEXT_RE = new RegExp(`\\b(?:${[...BACKEND_INFRA_UNAVAILABLE_CODES].join('|')})\\b`, 'i');

const BACKEND_INFRA_INTERNAL_CODES = new Set([
  'media_api_disabled', 'database_unavailable', 'redis_unavailable', 'invalid_amr',
  'media_upstream_auth_failed', 'unauthorized', 'unauthenticated', 'forbidden_api_key',
  'api_key_invalid', 'invalid_api_key', 'internal_token_invalid', 'outbound_host_denied',
]);

const BALANCE_FAILURE_CODES = new Set([
  'insufficient_balance', 'insufficient_quota', 'insufficient_credits', 'credits_exhausted',
  'balance_low', 'insufficient_funds', 'payment_required', 'quota_exceeded',
  'billing_past_due', 'subscription_past_due', 'payment_method_required',
  'signup_grant_exhausted', 'signup_grant_expired', 'signup_grant_insufficient', 'signup_grant_unavailable',
]);

const LIBRARY_LIMIT_CODES = new Set(['library_quota_exceeded', 'library_storage_limit']);

const ENTITLEMENT_FAILURE_CODES = new Set([
  'paid_generation_forbidden', 'tier_model_not_entitled', 'tier_request_kind_not_entitled',
  'signup_grant_required', 'signup_grant_restricted', 'model_access_denied',
  'account_not_entitled', 'plan_not_entitled', 'not_entitled', 'model_not_entitled',
  'plan_required', 'upgrade_required', 'media_not_included', 'entitlement_required',
  'plus_required', 'no_entitled_media_models', 'media_forbidden', ...LIBRARY_LIMIT_CODES,
  'workspace_forbidden', 'workspace_frozen', 'workspace_locked', 'workspace_read_only',
  'account_frozen', 'account_banned',
]);

const RISK_POLICY_CODES = new Set([
  'risk_control_blocked', 'risk_blocked', 'anti_abuse_blocked',
  'abuse_blocked', 'account_risk_blocked', 'fraud_blocked', 'trust_safety_blocked',
]);

const INVALID_INPUT_CODES = new Set([
  'invalid_request', 'invalid_parameters', 'invalid_input', 'invalid_filename',
  'invalid_argument', 'invalid_arguments', 'invalid_batch', 'invalid_batch_count',
  'invalid_prompt', 'missing_prompt', ...MEDIA_VALIDATION_CODES,
  'capability_model_incompatible', 'media_request_invalid', 'media_client_error',
  'media_conflict', 'quote_confirmation_required', 'reference_image_not_found',
  'asset_too_large', 'reference_too_large', 'reference_invalid_format',
  'unsupported_media_type', 'media_model_not_found', 'model_not_found',
  'invalid_model', 'unknown_model', 'capability_not_found',
]);

const USER_RATE_LIMIT_CODES = new Set([
  ...CONCURRENCY_GATE_ERROR_CODES,
  'tenant_concurrency', 'workspace_concurrency',
]);

const UPSTREAM_RATE_LIMIT_CODES = new Set([
  'provider_concurrency_exceeded', 'upstream_rate_limited', 'rate_limited',
  'rate_limit_exceeded', 'media_rate_limited', 'too_many_requests',
]);

const UPSTREAM_PROVIDER_CODES = new Set([
  'provider_error', 'provider_failed', 'provider_unavailable', 'model_unavailable',
  'upstream_error', 'upstream_failed', 'upstream_unavailable',
  'forbidden', 'upstream_forbidden', 'upstream_provider_forbidden',
  'remote_task_failed', 'remote_failed', 'task_failed', 'generation_failed', 'inference_failed',
  'bad_gateway', 'media_upstream_invalid', 'service_unavailable', 'temporarily_unavailable',
  'downstream_unavailable', 'internal_error', 'internal_server_error',
  'safety_system_unavailable', 'moderation_service_unavailable',
]);

function asNestedRecord(obj: Record<string, unknown> | null, key: string): Record<string, unknown> | null {
  if (!obj) return null;
  const value = obj[key];
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function readPilotRecordString(obj: Record<string, unknown> | null, key: string): string | undefined {
  if (!obj) return undefined;
  const val = obj[key];
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function readHttpStatus(obj: Record<string, unknown> | null, rawErrorText = ''): number | undefined {
  const details = asNestedRecord(obj, 'details');
  const nestedError = asNestedRecord(obj, 'error');
  for (const raw of [obj?.httpStatus, obj?.status, obj?.statusCode, details?.status, nestedError?.status]) {
    if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 400 && raw <= 599) {
      return raw;
    }
  }
  if (rawErrorText) {
    const matched = PLAIN_TEXT_HTTP_STATUS_RE.exec(rawErrorText.slice(0, 1024))?.[1];
    if (matched) {
      const parsed = Number.parseInt(matched, 10);
      if (Number.isInteger(parsed) && parsed >= 400 && parsed <= 599) {
        return parsed;
      }
    }
  }
  return undefined;
}

function readExplicitStage(obj: Record<string, unknown> | null): V2GenerationFailureStage | undefined {
  const raw = (readPilotRecordString(obj, 'failureStage') ?? readPilotRecordString(obj, 'stage') ?? '').toLowerCase();
  if (raw === 'save' || raw === 'saving') return 'save';
  if (raw === 'download' || raw === 'downloading') return 'download';
  if (raw === 'validation') return 'validation';
  if (raw === 'queue' || raw === 'enqueue') return 'queue';
  if (raw === 'upstream' || raw === 'generate' || raw === 'generating') return 'upstream';
  return undefined;
}

function isSpecificPilotCode(code: string): boolean {
  return !PILOT_WRAPPER_ERROR_CODES.has(code) && !GENERIC_UPSTREAM_WRAPPER_CODES.has(code)
    && !['internal_error', 'service_unavailable', 'media_conflict', 'version_conflict', 'http_409', 'http_503'].includes(code);
}

function extractLeadingTextCode(rawErrorText: string): string | undefined {
  if (!rawErrorText) return undefined;
  const trimmed = rawErrorText.trim();
  const bracketCandidate = BRACKET_CODE_RE.exec(trimmed.slice(0, 1024))?.[1];
  if (bracketCandidate) {
    return sanitizeV2UpstreamErrorCode(bracketCandidate);
  }
  const candidate = LEADING_STRUCTURED_CODE_RE.exec(trimmed)?.[1];
  if (candidate) return sanitizeV2UpstreamErrorCode(candidate);
  // A media_error marker can itself carry a concrete code instead of a wrapper category.
  const marker = AMR_MEDIA_ERROR_RE.exec(trimmed);
  if (marker?.index === 0 && marker[1].includes('_')) {
    const code = sanitizeV2UpstreamErrorCode(marker[1]);
    if (code && isSpecificPilotCode(code)) return code;
  }
  return undefined;
}

function extractStructuredCodes(record: Record<string, unknown> | null): {
  primaryCode?: string;
  explicitUpstreamCode?: string;
  allCodes: string[];
} {
  const details = asNestedRecord(record, 'details');
  const nestedError = asNestedRecord(record, 'error');
  const primaryRaw =
    readPilotRecordString(record, 'errorCode')
    ?? readPilotRecordString(record, 'code')
    ?? readPilotRecordString(record, 'error_code');
  const upstreamRaw =
    readPilotRecordString(record, 'upstreamErrorCode')
    ?? readPilotRecordString(record, 'upstreamCode')
    ?? readPilotRecordString(record, 'upstream_error_code')
    ?? readPilotRecordString(details, 'upstreamErrorCode')
    ?? readPilotRecordString(details, 'upstreamCode')
    ?? readPilotRecordString(details, 'legacyCode')
    ?? readPilotRecordString(nestedError, 'upstreamCode')
    ?? readPilotRecordString(nestedError, 'code')
    ?? readPilotRecordString(nestedError, 'error_code');
  const primaryCode = sanitizeV2UpstreamErrorCode(primaryRaw);
  const explicitUpstreamCode = sanitizeV2UpstreamErrorCode(upstreamRaw);
  const seen = new Set<string>();
  const allCodes: string[] = [];
  for (const raw of [
    upstreamRaw,
    primaryRaw,
    readPilotRecordString(details, 'errorCode'),
    readPilotRecordString(details, 'code'),
  ]) {
    const clean = sanitizeV2UpstreamErrorCode(raw);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      allCodes.push(clean);
    }
  }
  return { primaryCode, explicitUpstreamCode, allCodes };
}

// Pilot can wrap the response as a job error, a JSON body, or a tool error string.
// Use the same evidence for both failure_code and upstream_error_code.
function pilotSubmissionFailure(
  record: Record<string, unknown> | null,
  codes: readonly string[],
  leadingTextCode: string | undefined,
  rawErrorText: string,
) {
  const error = asNestedRecord(record, 'error');
  const details = asNestedRecord(record, 'details');
  const body = asNestedRecord(record, 'body') ?? asNestedRecord(error, 'body') ?? asNestedRecord(details, 'body');
  const structured = mediaSubmissionFailure(
    ...codes, error?.code, error?.errorCode, error?.error_code, record?.error,
    details?.legacyCode, details?.upstream_error_code, error?.upstreamErrorCode,
    asNestedRecord(body, 'error')?.code, body?.error, body?.code, body?.error_code,
    record?.errorCategory, record?.category,
  );
  if (structured) return structured;
  // Only scan prose when neither structured fields nor the leading code identifies the failure.
  if (codes.some(isSpecificPilotCode)) return undefined;
  if (leadingTextCode && isSpecificPilotCode(leadingTextCode)) return mediaSubmissionFailure(leadingTextCode);
  for (const text of [record?.body, error?.body, details?.body, rawErrorText, error?.message, record?.errorMessage]) {
    if (typeof text !== 'string') continue;
    const match = /\b(?:upstream_request_state_unknown|request_state_unknown|server_busy)\b/i.exec(text.slice(0, 4096));
    if (match) return mediaSubmissionFailure(match[0]);
  }
}

function resolvePaidMediaApprovalError(
  outputObj: Record<string, unknown> | null,
  rawErrorText: string,
  allCodes: readonly string[],
  leadingTextCode: string | undefined,
) {
  const direct = classifyPaidMediaApprovalError(outputObj, rawErrorText);
  if (direct) return direct;
  for (const code of [...allCodes, ...(leadingTextCode ? [leadingTextCode] : [])]) {
    const matched = classifyPaidMediaApprovalError({ code });
    if (matched) return matched;
  }
  return undefined;
}

export function extractPilotUpstreamErrorCode(
  record: Record<string, unknown> | null,
  httpStatus?: number,
  rawErrorText = '',
): string | undefined {
  const { primaryCode, explicitUpstreamCode, allCodes } = extractStructuredCodes(record);
  const leadingTextCode = extractLeadingTextCode(rawErrorText);
  if (
    (primaryCode && PILOT_LOCAL_ONLY_ERROR_CODES.has(primaryCode))
    || allCodes.some((c) => PILOT_LOCAL_ONLY_ERROR_CODES.has(c))
    || (leadingTextCode && PILOT_LOCAL_ONLY_ERROR_CODES.has(leadingTextCode))
    || resolvePaidMediaApprovalError(record, rawErrorText, allCodes, leadingTextCode)
  ) {
    return undefined;
  }
  const submission = pilotSubmissionFailure(record, allCodes, leadingTextCode, rawErrorText);
  if (submission) return submission.failureCode;
  if (explicitUpstreamCode && !PILOT_INTERNAL_ERROR_CODES.has(explicitUpstreamCode)) {
    return explicitUpstreamCode;
  }
  if (
    leadingTextCode
    && !PILOT_INTERNAL_ERROR_CODES.has(leadingTextCode)
    && (!primaryCode || PILOT_WRAPPER_ERROR_CODES.has(primaryCode) || GENERIC_UPSTREAM_WRAPPER_CODES.has(primaryCode))
  ) {
    return leadingTextCode;
  }
  for (const code of allCodes) {
    if (!PILOT_INTERNAL_ERROR_CODES.has(code)) {
      return code;
    }
  }
  if (leadingTextCode && !PILOT_INTERNAL_ERROR_CODES.has(leadingTextCode)) {
    return leadingTextCode;
  }
  const status = httpStatus ?? readHttpStatus(record, rawErrorText);
  if (status !== undefined) {
    return sanitizeV2UpstreamErrorCode(`http_${status}`);
  }
  return undefined;
}

export function classifyPilotMediaFailure(
  outputObj: Record<string, unknown> | null,
  rawErrorText: string,
  policyPhase: PolicyRejectionPhase = 'result',
): {
  outcome: V2Outcome;
  failureStage?: V2GenerationFailureStage;
  failureCode?: V2GenerationFailureCode;
  failureCategory?: V2FailureCategory;
} {
  const lower = rawErrorText.toLowerCase();
  const httpStatus = readHttpStatus(outputObj, rawErrorText);
  const explicitStage = readExplicitStage(outputObj);
  const explicitCategory = (
    readPilotRecordString(outputObj, 'errorCategory') ??
    readPilotRecordString(outputObj, 'category') ??
    AMR_MEDIA_ERROR_RE.exec(rawErrorText)?.[1] ??
    ''
  ).toLowerCase();
  const { primaryCode, explicitUpstreamCode, allCodes } = extractStructuredCodes(outputObj);
  const leadingTextCode = extractLeadingTextCode(rawErrorText);
  const codeSet = new Set<string>(allCodes);
  if (leadingTextCode) codeSet.add(leadingTextCode);
  const explicitCode = primaryCode ?? leadingTextCode ?? '';
  const hasAnyCode = (targets: ReadonlySet<string>): boolean => {
    for (const code of codeSet) {
      if (targets.has(code)) return true;
    }
    return false;
  };
  const is5xx = httpStatus !== undefined && httpStatus >= 500;
  const isTimeoutSignal =
    explicitCategory === 'timeout'
    || [...codeSet].some((c) => c.includes('timeout'))
    || httpStatus === 408
    || httpStatus === 504
    || lower.includes('timed out')
    || lower.includes('timeout');

  if (
    explicitCategory === 'aborted' ||
    explicitCategory === 'cancelled' ||
    explicitCategory === 'canceled' ||
    codeSet.has('aborted') ||
    codeSet.has('cancelled') ||
    codeSet.has('canceled') ||
    isPlainTextGuardCancelled(lower)
  ) {
    return { outcome: 'cancelled' };
  }

  // OPEND-8434: Hard-isolate interactive paid-media approval & per-turn policy outcomes
  // BEFORE plain-text aborts, `permission_denied`, or infra availability, because Pilot wraps
  // them with `[media_error:permission_denied]` and they are NOT missing-plan entitlement errors.
  const approvalError = resolvePaidMediaApprovalError(outputObj, rawErrorText, allCodes, leadingTextCode);
  if (approvalError) {
    if (approvalError.kind === 'approval_declined' || approvalError.kind === 'approval_cancelled') {
      return { outcome: 'cancelled' };
    }
    if (approvalError.kind === 'approval_expired') {
      return { outcome: 'failure', failureStage: 'validation', failureCode: 'timeout', failureCategory: 'user' };
    }
    if (approvalError.kind === 'approval_unavailable') {
      return { outcome: 'failure', failureStage: 'upstream', failureCode: 'upstream_error', failureCategory: 'infra' };
    }
    if (approvalError.kind === 'policy_forbidden') {
      return { outcome: 'failure', failureStage: 'validation', failureCode: 'policy_blocked', failureCategory: 'user' };
    }
  }

  // Plain-text Harness tool aborts only apply when no concrete non-cancel structured error/status is present.
  const hasConcreteStructuredError =
    Boolean(explicitCategory) ||
    [...codeSet].some((c) => !PILOT_INTERNAL_ERROR_CODES.has(c)) ||
    httpStatus !== undefined;
  if (!hasConcreteStructuredError && isPlainTextToolAbort(rawErrorText, lower)) {
    return { outcome: 'cancelled' };
  }

  if (
    codeSet.has('reference_image_read_failed') ||
    explicitCategory === 'reference_image_read_failed' ||
    lower.includes('reference_image_read_failed')
  ) {
    return { outcome: 'failure', failureStage: 'validation', failureCode: 'storage_failed', failureCategory: 'infra' };
  }

  // Workspace asset library quota exhaustion is a user plan limit, not an infra storage failure.
  if (hasAnyCode(LIBRARY_LIMIT_CODES)) {
    return {
      outcome: 'failure',
      failureStage: explicitStage ?? 'save',
      failureCode: 'entitlement_required',
      failureCategory: 'user',
    };
  }

  // Storage / sandbox filesystem save failures (e.g., EACCES / EXDEV / ENOSPC / cross-mount rename).
  if (
    explicitStage === 'save' ||
    lower.includes('eacces') ||
    lower.includes('exdev') ||
    lower.includes('enospc') ||
    lower.includes('erofs') ||
    lower.includes('failed to create assets directory') ||
    lower.includes('cross-mount') ||
    lower.includes('storage_failed') ||
    codeSet.has('media_save_failed') ||
    codeSet.has('project_write_failed') ||
    codeSet.has('write_failed') ||
    codeSet.has('storage_failed') ||
    codeSet.has('blob_write_failed') ||
    explicitCode.includes('storage') ||
    explicitCode.includes('write_failed')
  ) {
    return { outcome: 'failure', failureStage: 'save', failureCode: 'storage_failed', failureCategory: 'infra' };
  }

  // Pilot pre-submit mount verification failures (`media_target_unverified`) are tagged with
  // `category: "permission_denied"`, but represent a Pilot-local mount verification fault rather than
  // a user plan entitlement denial. Save-stage occurrences are already classified above as `save/storage_failed`.
  if (
    codeSet.has('media_target_unverified') ||
    lower.includes('could not verify the original writable project')
  ) {
    return {
      outcome: 'failure',
      failureStage: explicitStage ?? 'validation',
      failureCode: 'internal_error',
      failureCategory: 'infra',
    };
  }

  // Download failures take precedence over free-text HTTP 403 / permission_denied on signed URLs.
  if (
    explicitStage === 'download' ||
    codeSet.has('download_failed') ||
    codeSet.has('media_download_failed') ||
    codeSet.has('output_download_failed') ||
    (lower.includes('download') && (lower.includes('failed') || lower.includes('rejected') || lower.includes('error')))
  ) {
    return { outcome: 'failure', failureStage: 'download', failureCode: 'download_failed', failureCategory: 'infra' };
  }

  const submission = pilotSubmissionFailure(outputObj, allCodes, leadingTextCode, rawErrorText);
  if (submission) return { outcome: 'failure', failureStage: explicitStage ?? 'upstream', ...submission };

  // Control-plane / runtime-authority / wallet-admission / benefit-grants / media service outages
  // MUST run before HTTP 402 / balance / entitlement substring heuristics (e.g.
  // `api_wallet_admission_unavailable` can carry HTTP 402, and `entitlement_check_unavailable`
  // contains "entitlement").
  if (
    hasAnyCode(BACKEND_INFRA_UNAVAILABLE_CODES) ||
    BACKEND_INFRA_UNAVAILABLE_CODES.has(explicitCategory) ||
    BACKEND_INFRA_UNAVAILABLE_TEXT_RE.test(rawErrorText) ||
    lower.includes('runtime authority unavailable')
  ) {
    return { outcome: 'failure', failureStage: explicitStage ?? 'upstream', failureCode: 'upstream_error', failureCategory: 'infra' };
  }

  if (
    hasAnyCode(BACKEND_INFRA_INTERNAL_CODES) ||
    BACKEND_INFRA_INTERNAL_CODES.has(explicitCategory) ||
    httpStatus === 401
  ) {
    return { outcome: 'failure', failureStage: explicitStage ?? 'upstream', failureCode: 'internal_error', failureCategory: 'infra' };
  }

  // Explicit tool schema validation harness errors must never be misattributed to entitlement or policy.
  if (TOOL_VALIDATION_TEXT_RE.test(rawErrorText)) {
    return { outcome: 'failure', failureStage: 'validation', failureCode: 'invalid_input', failureCategory: 'product' };
  }

  if (
    explicitCategory === 'insufficient_quota' ||
    explicitCategory === 'quota' ||
    hasAnyCode(BALANCE_FAILURE_CODES) ||
    httpStatus === 402 ||
    (!is5xx && !isTimeoutSignal && (
      lower.includes('insufficient_quota') ||
      lower.includes('insufficient balance') ||
      lower.includes('account balance is insufficient') ||
      lower.includes('insufficient credits') ||
      lower.includes('not enough credits') ||
      lower.includes('out of credits') ||
      lower.includes('credits exhausted') ||
      lower.includes('balance is too low') ||
      lower.includes('quota_exceeded') ||
      lower.includes('quota exceeded') ||
      lower.includes('billing_past_due') ||
      lower.includes('billing past due') ||
      lower.includes('subscription past due') ||
      lower.includes('payment method required') ||
      lower.includes('signup_grant_exhausted') ||
      lower.includes('signup_grant_expired') ||
      lower.includes('signup_grant_insufficient') ||
      lower.includes('signup_grant_unavailable')
    ))
  ) {
    return { outcome: 'failure', failureStage: 'upstream', failureCode: 'insufficient_balance', failureCategory: 'user' };
  }

  if (
    codeSet.has('signup_grant_unsupported_operation') ||
    lower.includes('signup_grant_unsupported_operation') ||
    codeSet.has('unavailable_cloud_model')
  ) {
    return { outcome: 'failure', failureStage: 'validation', failureCode: 'entitlement_required', failureCategory: 'user' };
  }

  // Content-policy & risk-control rejections precede generic `invalid_parameters`/`invalid_request` (aligned with `worker-media`).
  const policyCode = policyRejectionFailure({
    codes: [...codeSet, explicitCategory],
    text: rawErrorText,
    phase: policyPhase,
  });
  if (policyCode) {
    return { outcome: 'failure', failureStage: 'upstream', failureCode: policyCode, failureCategory: 'policy' };
  }
  if (hasAnyCode(RISK_POLICY_CODES) || RISK_POLICY_CODES.has(explicitCategory)) {
    return { outcome: 'failure', failureStage: 'upstream', failureCode: 'policy_blocked', failureCategory: 'policy' };
  }

  // Explicit structured or free-text account/plan entitlement denials (guarded against 5xx, timeouts, and infra-unavailable prose).
  if (
    explicitCategory === 'permission_denied' ||
    hasAnyCode(ENTITLEMENT_FAILURE_CODES) ||
    (!is5xx && !isTimeoutSignal && !ENTITLEMENT_INFRA_UNAVAILABLE_TEXT_RE.test(lower) && (
      lower.includes('permission_denied') ||
      lower.includes('paid_generation_forbidden') ||
      lower.includes('tier_model_not_entitled') ||
      lower.includes('tier_request_kind_not_entitled') ||
      lower.includes('plan_not_entitled') ||
      lower.includes('plan_required') ||
      lower.includes('signup_grant_required') ||
      lower.includes('signup_grant_restricted') ||
      lower.includes('model_access_denied') ||
      lower.includes('entitlement') ||
      lower.includes('currently entitled for this account') ||
      lower.includes('no media generation models are currently entitled') ||
      lower.includes('no entitled model is currently available') ||
      lower.includes('not available for this account') ||
      NOT_ENTITLED_TEXT_RE.test(rawErrorText)
    ))
  ) {
    return { outcome: 'failure', failureStage: 'upstream', failureCode: 'entitlement_required', failureCategory: 'user' };
  }

  if (codeSet.has('unsupported_modality') || explicitCategory === 'unsupported_modality') {
    return { outcome: 'failure', failureStage: 'validation', failureCode: 'unsupported_modality', failureCategory: 'product' };
  }

  if (
    explicitCategory === 'invalid_parameters' ||
    explicitCategory === 'invalid_request' ||
    explicitCategory === 'invalid_input' ||
    hasAnyCode(INVALID_INPUT_CODES) ||
    isMediaValidation422(httpStatus, explicitUpstreamCode ?? explicitCode) ||
    lower.includes('invalid_parameters') ||
    lower.includes('asset_too_large') ||
    lower.includes('reference_too_large') ||
    lower.includes('unsupported_media_type') ||
    lower.includes('reference_image_not_found') ||
    lower.includes('invalid_filename') ||
    lower.includes('parameter validation failed') ||
    lower.includes('unpublished output profile') ||
    lower.includes('output: does not match any allowed combination') ||
    lower.includes('is not supported for aspect_ratio') ||
    lower.includes('capability_model_incompatible') ||
    lower.includes('does not support capability') ||
    lower.includes('is not available for capability') ||
    lower.includes('requires a non-empty prompt') ||
    lower.includes('prompt is required') ||
    lower.includes('pass sound effect description in top-level prompt') ||
    lower.includes('cannot combine output with aspect_ratio or resolution') ||
    lower.includes('cannot combine size with aspect_ratio or resolution') ||
    lower.includes('requires both aspect_ratio and resolution') ||
    (lower.includes('accepts at most') && (lower.includes('reference image') || lower.includes('input image'))) ||
    TOP_LEVEL_PROMPT_GUIDANCE_RE.test(rawErrorText) ||
    CAPABILITY_REF_RANGE_RE.test(rawErrorText)
  ) {
    return { outcome: 'failure', failureStage: 'validation', failureCode: 'invalid_input', failureCategory: 'product' };
  }

  if (
    explicitStage === 'queue' ||
    codeSet.has('queue_full') ||
    codeSet.has('media_queue_full') ||
    codeSet.has('queue_overflow')
  ) {
    return { outcome: 'failure', failureStage: 'queue', failureCode: 'queue_full', failureCategory: 'infra' };
  }

  if (
    hasAnyCode(USER_RATE_LIMIT_CODES) ||
    USER_RATE_LIMIT_CODES.has(explicitCategory) ||
    explicitCode.includes('tier_limit') ||
    lower.includes('tier_limit')
  ) {
    return { outcome: 'failure', failureStage: 'upstream', failureCode: 'rate_limited', failureCategory: 'user' };
  }

  if (
    hasAnyCode(UPSTREAM_RATE_LIMIT_CODES) ||
    httpStatus === 429 ||
    lower.includes('provider_concurrency') ||
    lower.includes('rate_limit') ||
    lower.includes('too many requests')
  ) {
    return { outcome: 'failure', failureStage: 'upstream', failureCode: 'rate_limited', failureCategory: 'upstream' };
  }

  if (isTimeoutSignal) {
    return { outcome: 'failure', failureStage: 'upstream', failureCode: 'upstream_timeout', failureCategory: 'upstream' };
  }

  if (
    UPSTREAM_PROVIDER_CODES.has(explicitCategory) ||
    hasAnyCode(UPSTREAM_PROVIDER_CODES) ||
    is5xx ||
    httpStatus === 403 ||
    lower.includes('econnreset') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('socket hang up') ||
    lower.includes('fetch failed') ||
    lower.includes('bad gateway') ||
    lower.includes('service unavailable')
  ) {
    return { outcome: 'failure', failureStage: 'upstream', failureCode: 'upstream_error', failureCategory: 'upstream' };
  }

  if (httpStatus === 400 || httpStatus === 413 || httpStatus === 422) {
    return { outcome: 'failure', failureStage: 'validation', failureCode: 'invalid_input', failureCategory: 'product' };
  }

  return { outcome: 'failure', failureStage: explicitStage ?? 'upstream', failureCode: 'unknown_error', failureCategory: 'product' };
}
