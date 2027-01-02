/**
 * Structured Loki JSON logging and bounded error/turn-failure classifiers
 * shared across Odi Personal Agent and Bot Channels (`api` + `worker-channels`).
 *
 * High-cardinality identifiers (`channel_id`, `workspace_id`, `job_id`, `delivery_id`,
 * `error_code`, `reason`) belong exclusively in structured JSON logs for Loki, NEVER
 * in Prometheus labels.
 */

import { classifyChannelError, type ChannelErrorCode } from '../../shared/channel-error-catalog/index.ts';
import type {
  V2FailureCategory,
  V2TurnFailureCode,
  V2TurnFailureStage,
} from '../../tracking/v2/enums.ts';
import { policyRejectionFailure } from '../../tracking/v2/policy-rejection.ts';
import {
  normalizeChannelBotTestReason,
  type ChannelBotTestReason,
  type ChannelTurnJobFailureCode,
  type ChannelTurnJobOutcome,
} from '../observability/metrics.ts';

export type ChannelLogLevel = 'info' | 'warn' | 'error';

export type ChannelLogComponent =
  | 'worker-channels'
  | 'channels-router'
  | 'channels-bridge'
  | 'channels-service'
  | 'channels-crypto'
  | 'odi-runtime';

export interface ChannelStructuredLogFields {
  readonly component: ChannelLogComponent;
  readonly event: string;
  readonly platform?: string;
  readonly channel_id?: string;
  readonly workspace_id?: string;
  readonly job_id?: string;
  readonly delivery_id?: string;
  readonly error_code?: string;
  readonly reason?: string;
  readonly operation?: string;
  readonly outcome?: string;
  readonly failure_code?: string;
  readonly attempts?: number;
  readonly status?: number;
  readonly duration_ms?: number;
}

/** Emits a single-line structured JSON log for Loki without raw user prompts or secrets. */
export function logChannelStructured(
  level: ChannelLogLevel,
  fields: ChannelStructuredLogFields,
): void {
  const record: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== null && value !== '') {
      record[key] = value;
    }
  }
  const line = JSON.stringify(record);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

function extractRawErrorInfo(error: unknown): {
  code?: string;
  detailCode?: string;
  billingCode?: string;
  httpStatus?: number;
  message?: string;
} {
  if (!error || typeof error !== 'object') {
    return typeof error === 'string' && error.trim() ? { message: error.trim() } : {};
  }
  const rec = error as Record<string, unknown>;
  const details =
    rec.details && typeof rec.details === 'object' && !Array.isArray(rec.details)
      ? (rec.details as Record<string, unknown>)
      : undefined;
  const code = typeof rec.code === 'string' && rec.code.trim() ? rec.code.trim() : undefined;
  const detailCode =
    typeof details?.errorCode === 'string' && details.errorCode.trim()
      ? details.errorCode.trim()
      : typeof rec.errorCode === 'string' && rec.errorCode.trim()
        ? rec.errorCode.trim()
        : undefined;
  const billingCode =
    typeof details?.billingCode === 'string' && details.billingCode.trim()
      ? details.billingCode.trim()
      : undefined;
  const httpStatus =
    typeof details?.httpStatus === 'number' && Number.isFinite(details.httpStatus)
      ? details.httpStatus
      : typeof rec.status === 'number' && Number.isFinite(rec.status)
        ? rec.status
        : undefined;
  const message = typeof rec.message === 'string' && rec.message.trim() ? rec.message.trim() : undefined;
  return { code, detailCode, billingCode, httpStatus, message };
}

export interface ClassifiedOdiTurnFailure {
  readonly stage: V2TurnFailureStage;
  readonly code: V2TurnFailureCode;
  readonly category: V2FailureCategory;
  readonly errorCode: string;
}

const EXPECTED_PRETURN_REJECTION_CODES = new Set([
  'CHAT_BUSY',
  'PROJECT_AGENT_ACTIVE',
  'CONCURRENCY_LIMITED',
  'WORKSPACE_WRITE_FORBIDDEN',
  'DEPLOY_OWNER_ONLY',
  'PAIRING_REQUIRED',
  'PAIRING_EXPIRED',
  'ATTACHMENT_UNSUPPORTED_IN_PHASE1',
  'CHANNEL_ACCESS_REVOKED',
]);

/**
 * Returns true for expected pre-turn rejections (concurrency conflict, access denied,
 * pairing required, unsupported attachment, access revoked) that must NOT pollute
 * Tracking v2 `turn_finished(outcome='failure')` / Shield NS-1.
 */
export function isExpectedPreTurnRejectionError(
  error: unknown,
  options?: { platform?: string },
): boolean {
  const info = extractRawErrorInfo(error);
  for (const raw of [info.detailCode, info.billingCode, info.code]) {
    if (raw && EXPECTED_PRETURN_REJECTION_CODES.has(raw.trim().toUpperCase())) {
      return true;
    }
  }
  const classified = classifyChannelError({
    code: info.detailCode ?? info.billingCode ?? info.code,
    httpStatus: info.httpStatus,
    platform: options?.platform,
    rawMessage: info.message,
    error,
  });
  return EXPECTED_PRETURN_REJECTION_CODES.has(classified.code);
}

/**
 * Classifies an Odi or external-channel turn failure into the closed Tracking v2
 * `turn_finished` taxonomy (`failure_stage`, `failure_code`, `failure_category`).
 */
export function classifyOdiOrChannelTurnFailure(
  error: unknown,
  options?: { platform?: string; stageHint?: V2TurnFailureStage },
): ClassifiedOdiTurnFailure {
  const info = extractRawErrorInfo(error);
  const classified = classifyChannelError({
    code: info.detailCode ?? info.billingCode ?? info.code,
    httpStatus: info.httpStatus,
    platform: options?.platform,
    rawMessage: info.message,
    error,
  });

  const policyCode = policyRejectionFailure({
    codes: [info.detailCode, info.billingCode, info.code, classified.code],
    text: info.message,
  });
  if (policyCode) {
    return {
      stage: options?.stageHint ?? 'model',
      code: policyCode,
      category: 'policy',
      errorCode: classified.code,
    };
  }

  switch (classified.code) {
    case 'BILLING_INSUFFICIENT_CREDITS':
      return {
        stage: 'model',
        code: 'insufficient_balance',
        category: 'user',
        errorCode: classified.code,
      };
    case 'BILLING_DAILY_LIMIT_EXCEEDED':
    case 'WORKSPACE_WRITE_FORBIDDEN':
    case 'DEPLOY_OWNER_ONLY':
      return {
        stage: 'model',
        code: 'policy_blocked',
        category: 'policy',
        errorCode: classified.code,
      };
    case 'BILLING_WORKSPACE_FORBIDDEN':
    case 'MODEL_NOT_ENTITLED':
      return {
        stage: 'model',
        code: 'entitlement_required',
        category: 'user',
        errorCode: classified.code,
      };
    case 'RATE_LIMITED':
    case 'CONCURRENCY_LIMITED':
      return {
        stage: 'model',
        code: 'rate_limited',
        category: 'user',
        errorCode: classified.code,
      };
    case 'TURN_TIMEOUT':
      return {
        stage: 'timeout',
        code: 'timeout',
        category: 'infra',
        errorCode: classified.code,
      };
    case 'CONTEXT_OVERFLOW':
      return {
        stage: 'model',
        code: 'context_overflow',
        category: 'upstream',
        errorCode: classified.code,
      };
    case 'BILLING_SERVICE_UNAVAILABLE':
    case 'PILOT_AUTH_UNAVAILABLE':
    case 'CHANNEL_ENCRYPTION_UNAVAILABLE':
      return {
        stage: 'runtime_start',
        code: 'runtime_unavailable',
        category: 'infra',
        errorCode: classified.code,
      };
    case 'CLOUD_MODEL_AUTH_FAILED':
    case 'BILLING_SERVICE_UNAUTHENTICATED':
    case 'AMR_SESSION_REQUIRED':
      return {
        stage: 'model',
        code: 'model_error',
        category: 'upstream',
        errorCode: classified.code,
      };
    default: {
      if (options?.stageHint === 'delivery') {
        return {
          stage: 'delivery',
          code: 'delivery_failed',
          category: 'upstream',
          errorCode: classified.code,
        };
      }
      if (info.httpStatus && info.httpStatus >= 500) {
        return {
          stage: options?.stageHint ?? 'model',
          code: 'model_error',
          category: 'upstream',
          errorCode: classified.code,
        };
      }
      return {
        stage: options?.stageHint ?? 'model',
        code: 'internal_error',
        category: 'infra',
        errorCode: classified.code,
      };
    }
  }
}

/**
 * Classifies a terminal channel turn-job error into bounded Prometheus labels
 * for `opengame_channel_turnjob_terminal_total`.
 */
export function classifyChannelTurnJobFailure(
  error: unknown,
  options?: { platform?: string; isCancelled?: boolean; isDeliveryError?: boolean },
): {
  readonly outcome: ChannelTurnJobOutcome;
  readonly failureCode: ChannelTurnJobFailureCode;
  readonly errorCode: string;
} {
  if (options?.isCancelled) {
    return {
      outcome: 'cancelled',
      failureCode: 'user_cancelled',
      errorCode: 'USER_CANCELLED',
    };
  }
  const info = extractRawErrorInfo(error);
  const classified = classifyChannelError({
    code: info.detailCode ?? info.billingCode ?? info.code,
    httpStatus: info.httpStatus,
    platform: options?.platform,
    rawMessage: info.message,
    error,
  });

  if (options?.isDeliveryError) {
    return {
      outcome: 'failed',
      failureCode: 'delivery_failed',
      errorCode: classified.code,
    };
  }

  const policyCode = policyRejectionFailure({
    codes: [info.detailCode, info.billingCode, info.code, classified.code],
    text: info.message,
  });
  if (policyCode) {
    return {
      outcome: 'failed',
      failureCode: 'policy_blocked',
      errorCode: classified.code,
    };
  }

  switch (classified.code) {
    case 'BILLING_INSUFFICIENT_CREDITS':
      return { outcome: 'failed', failureCode: 'insufficient_balance', errorCode: classified.code };
    case 'BILLING_DAILY_LIMIT_EXCEEDED':
      return { outcome: 'failed', failureCode: 'daily_limit_exceeded', errorCode: classified.code };
    case 'BILLING_WORKSPACE_FORBIDDEN':
    case 'MODEL_NOT_ENTITLED':
    case 'WORKSPACE_WRITE_FORBIDDEN':
    case 'DEPLOY_OWNER_ONLY':
    case 'CONCURRENCY_LIMITED':
      return { outcome: 'failed', failureCode: 'policy_blocked', errorCode: classified.code };
    case 'TURN_TIMEOUT':
      return { outcome: 'timeout', failureCode: 'timeout', errorCode: classified.code };
    case 'BILLING_SERVICE_UNAVAILABLE':
    case 'PILOT_AUTH_UNAVAILABLE':
    case 'CLOUD_MODEL_AUTH_FAILED':
    case 'BILLING_SERVICE_UNAUTHENTICATED':
    case 'AMR_SESSION_REQUIRED':
    case 'RATE_LIMITED':
    case 'CONTEXT_OVERFLOW':
      return { outcome: 'failed', failureCode: 'upstream_error', errorCode: classified.code };
    default:
      if (info.httpStatus && info.httpStatus >= 500) {
        return { outcome: 'failed', failureCode: 'upstream_error', errorCode: classified.code };
      }
      return { outcome: 'failed', failureCode: 'internal_error', errorCode: classified.code };
  }
}

export function classifyChannelBotTestErrorReason(
  errorCode?: string | null,
  rawError?: string | null,
): ChannelBotTestReason {
  if (errorCode) {
    const mapped = normalizeChannelBotTestReason(errorCode);
    if (mapped !== 'other') return mapped;
  }
  if (rawError) {
    if (/time[d\s_-]*out|abort/i.test(rawError)) return 'timeout';
    if (/invalid|unauth|token|secret|credential/i.test(rawError)) return 'invalid_credentials';
    if (/5\d\d|fetch|network|econn|upstream|unavailable/i.test(rawError)) return 'upstream_error';
  }
  return 'other';
}

const PERMANENT_GATEWAY_CREDENTIAL_ERROR_CODES: ReadonlySet<ChannelErrorCode> = new Set([
  'FEISHU_INVALID_CREDENTIALS',
  'FEISHU_BOT_NOT_ENABLED',
  'DISCORD_INVALID_TOKEN',
  'DISCORD_INTENTS_REQUIRED',
  'SLACK_APP_TOKEN_INVALID',
  'SLACK_BOT_TOKEN_INVALID',
]);

const TRANSIENT_GATEWAY_ERROR_PATTERN =
  /\b(?:429|500|502|503|504)\b|rate\s*limit(?:ed)?|ratelimited|too\s+many\s+requests|time[d\s_-]*out|econnreset|econnrefused|etimedout|enotfound|fetch\s+failed|network\s+error|service[_\s]+unavailable|temporarily[_\s]+unavailable/i;

export interface PermanentGatewayCredentialError {
  readonly errorCode: ChannelErrorCode;
  readonly reason: string;
}

/**
 * Identifies permanent single-tenant gateway credential/config errors (invalid app_id/secret,
 * bot disabled, revoked/invalid bot/app token, missing privileged intents) so persistent
 * transports fail fast instead of looping forever and polluting platform-wide gateway alerts.
 */
export function classifyPermanentGatewayCredentialError(
  error: unknown,
  options?: { platform?: string; httpStatus?: number | null },
): PermanentGatewayCredentialError | null {
  const info = extractRawErrorInfo(error);
  const httpStatus = options?.httpStatus ?? info.httpStatus;
  if (httpStatus !== undefined && httpStatus !== null && (httpStatus === 408 || httpStatus === 429 || httpStatus >= 500)) {
    return null;
  }
  const classified = classifyChannelError({
    code: info.detailCode ?? info.billingCode ?? info.code,
    httpStatus: httpStatus ?? undefined,
    platform: options?.platform,
    rawMessage: info.message,
    error,
  });
  if (!PERMANENT_GATEWAY_CREDENTIAL_ERROR_CODES.has(classified.code)) {
    return null;
  }
  if (
    classified.confidence !== 'explicit'
    && info.message
    && TRANSIENT_GATEWAY_ERROR_PATTERN.test(info.message)
  ) {
    return null;
  }
  return {
    errorCode: classified.code,
    reason: (info.message ?? classified.code).slice(0, 160),
  };
}
