/**
 * AMR Workspace Billing Preflight gate for cloud Odi Brain turns.
 *
 * Enforces the production AMR billing preflight contract:
 * - Cloud internal-token endpoint (when owner AMR identity is resolved):
 *   `GET /api/internal/billing/summary/{appUserId}?workspaceId={externalWorkspaceId}`
 * - Legacy fallback (unit tests without an identity resolver):
 *   `GET /api/v1/workspaces/{workspaceId}/billing/preflight`
 * - Auth: `x-internal-token` ONLY (NEVER `Authorization: Bearer`)
 * - 401 -> `BILLING_SERVICE_UNAUTHENTICATED` (NEVER `QUOTA_EXCEEDED`)
 * - 403 -> `BILLING_WORKSPACE_FORBIDDEN` (0 LLM calls)
 * - 422 (`usage_limit_exceeded`) / 402 (insufficient balance) -> circuit-break
 *   with 0 LLM calls and emit structured `onPreflightBlocked` alert callback
 * - 5xx / timeout / transport error -> strictly 0 retries, fail closed with
 *   `SERVICE_UNAVAILABLE` and preserved `requestId`
 */
import { randomUUID } from 'node:crypto';
import { CloudError, type CloudErrorCode } from '../contracts/errors.ts';
import type {
  PersonalAgentBrainPort,
  PersonalAgentBrainSummarizeRequest,
  PersonalAgentBrainTurnRequest,
  PersonalAgentBrainTurnResult,
  PersonalAgentOwner,
} from './types.ts';

export type BillingDailyQuota = {
  usedTokens?: number;
  limitTokens?: number;
  remainingTokens?: number;
  resetsAt?: string;
  enforced?: boolean;
  used?: number;
  limit?: number;
  remaining?: number;
};

export type BillingErrorCode =
  | 'BILLING_DAILY_LIMIT_EXCEEDED'
  | 'BILLING_INSUFFICIENT_CREDITS'
  | 'BILLING_WORKSPACE_FORBIDDEN'
  | 'BILLING_RATE_LIMITED'
  | 'BILLING_SERVICE_UNAUTHENTICATED'
  | 'BILLING_SERVICE_UNAVAILABLE'
  | 'BILLING_PREFLIGHT_REJECTED';

export type AmrBillingOwnerIdentity = {
  appUserId: string;
  externalWorkspaceId: string;
  amrWorkspaceMemberId?: string;
  amrWorkspaceRole?: string;
  amrWorkspaceLifecycleState?: string;
  effectiveWriteAccess?: string;
};

export type BillingPreflightResult = {
  allowed: boolean;
  status: number;
  code?: string;
  errorCode?: BillingErrorCode;
  message?: string;
  requestId: string;
  dailyQuota?: BillingDailyQuota;
  plan?: string;
};

export type BillingPreflightBlockedEvent = {
  workspaceId: string;
  ownerId: string;
  requestId: string;
  status: number;
  code: string;
  errorCode: BillingErrorCode;
  reason:
    | 'free_tier_blocked'
    | 'daily_limit_exceeded'
    | 'insufficient_balance'
    | 'rate_limited'
    | 'service_unauthenticated'
    | 'upstream_error'
    | 'rejected';
  result: BillingPreflightResult;
};

export type PreflightWorkspaceBillingInput = {
  baseUrl: string;
  workspaceId: string;
  ownerIdentity?: AmrBillingOwnerIdentity | null;
  internalToken?: string;
  requestId?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
};

export type AmrGatedBrainPortDeps = {
  inner: PersonalAgentBrainPort;
  amrBaseUrl: string;
  internalToken: string;
  fetchImpl?: typeof fetch;
  preflightTimeoutMs?: number;
  resolveOwnerIdentity?: (owner: PersonalAgentOwner) => Promise<AmrBillingOwnerIdentity | null>;
  onPreflightBlocked?: (event: BillingPreflightBlockedEvent) => void;
};

const WORKSPACE_FORBIDDEN_CODES = new Set([
  'free_tier_not_allowed',
  'workspace_billing_scope_forbidden',
  'workspace_billing_scope_locked',
  'workspace_billing_scope_not_supported',
]);

const SERVICE_UNAUTH_CODES = new Set([
  'unauthenticated',
  'unauthorized',
  'invalid_internal_token',
  'missing_workspace_context',
]);

function toFiniteCreditNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function resolveBillingErrorCode(status: number, code?: string): BillingErrorCode {
  if (status === 401 || (code && SERVICE_UNAUTH_CODES.has(code))) {
    return 'BILLING_SERVICE_UNAUTHENTICATED';
  }
  if (status === 422 || code === 'usage_limit_exceeded') return 'BILLING_DAILY_LIMIT_EXCEEDED';
  if (status === 402 || code === 'insufficient_balance') return 'BILLING_INSUFFICIENT_CREDITS';
  if (status === 403 || (code && WORKSPACE_FORBIDDEN_CODES.has(code))) {
    return 'BILLING_WORKSPACE_FORBIDDEN';
  }
  if (status === 429) return 'BILLING_RATE_LIMITED';
  if (status >= 500 || code === 'billing_preflight_unavailable' || code === 'billing_upstream_error') {
    return 'BILLING_SERVICE_UNAVAILABLE';
  }
  return 'BILLING_PREFLIGHT_REJECTED';
}

function classifyBlockReason(status: number, code?: string): BillingPreflightBlockedEvent['reason'] {
  if (status === 401 || (code && SERVICE_UNAUTH_CODES.has(code))) return 'service_unauthenticated';
  if (status === 422 || code === 'usage_limit_exceeded') return 'daily_limit_exceeded';
  if (status === 402 || code === 'insufficient_balance') return 'insufficient_balance';
  if (status === 403 || (code && WORKSPACE_FORBIDDEN_CODES.has(code))) return 'free_tier_blocked';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'upstream_error';
  return 'rejected';
}

export async function preflightWorkspaceBilling(
  input: PreflightWorkspaceBillingInput,
): Promise<BillingPreflightResult> {
  const controller = new AbortController();
  const timeoutMs = input.timeoutMs ?? 15_000;
  const timer = setTimeout(() => controller.abort(new Error('AMR billing preflight timed out')), timeoutMs);
  timer.unref?.();
  const onParentAbort = () => controller.abort(input.signal?.reason);
  if (input.signal) {
    if (input.signal.aborted) controller.abort(input.signal.reason);
    else input.signal.addEventListener('abort', onParentAbort, { once: true });
  }

  const requestId = input.requestId?.trim() || randomUUID();
  const appUserId = input.ownerIdentity?.appUserId?.trim();
  const externalWorkspaceId = input.ownerIdentity?.externalWorkspaceId?.trim() || input.workspaceId;
  const useInternalSummary = Boolean(appUserId);

  try {
    const cleanBase = input.baseUrl.replace(/\/+$/, '');
    const url = useInternalSummary
      ? `${cleanBase}/api/internal/billing/summary/${encodeURIComponent(appUserId!)}?workspaceId=${encodeURIComponent(externalWorkspaceId)}`
      : `${cleanBase}/api/v1/workspaces/${encodeURIComponent(input.workspaceId)}/billing/preflight`;
    // Strictly single request (0 retries) and strictly `x-internal-token` (never Authorization: Bearer).
    const response = await (input.fetchImpl ?? fetch)(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'x-request-id': requestId,
        ...(input.internalToken ? { 'x-internal-token': input.internalToken } : {}),
      },
    });
    const rawText = await response.text();
    let payload: Record<string, unknown> = {};
    try {
      const parsed: unknown = rawText ? JSON.parse(rawText) : {};
      const isObject = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
      payload = response.ok && !useInternalSummary && !isObject ? {} : (parsed as Record<string, unknown>);
    } catch (parseErr) {
      // Non-JSON error body is handled using HTTP status semantics below.
      void parseErr;
      payload = {};
    }

    const errObj = payload.error && typeof payload.error === 'object'
      ? (payload.error as Record<string, unknown>)
      : undefined;
    let code = typeof errObj?.code === 'string'
      ? errObj.code
      : typeof payload.code === 'string'
        ? payload.code
        : typeof payload.error === 'string'
          ? payload.error
          : undefined;
    let message = typeof errObj?.message === 'string'
      ? errObj.message
      : typeof payload.message === 'string'
        ? payload.message
        : undefined;
    const quota = payload.dailyQuota && typeof payload.dailyQuota === 'object'
      ? (payload.dailyQuota as BillingDailyQuota)
      : undefined;

    let status = response.status;
    // Admit only on an explicit signal: `allowed: true`, or a funding check that reports available funds.
    // The internal summary recomputes this below.
    let allowed = response.ok && (
      payload.allowed === true
      || (payload.allowed === undefined && code === undefined && payload.fundingCheck === 'available')
    );
    let plan: string | undefined = typeof payload.plan === 'string' ? payload.plan : undefined;

    if (response.ok && useInternalSummary) {
      const totalAvailableCreditsUsd = toFiniteCreditNumber(payload.totalAvailableCreditsUsd);
      const balanceUsd = toFiniteCreditNumber(payload.balanceUsd);
      const signupGrant = payload.signupGrant && typeof payload.signupGrant === 'object'
        ? (payload.signupGrant as Record<string, unknown>)
        : undefined;
      const signupGrantActive = signupGrant?.status === 'active';
      allowed = totalAvailableCreditsUsd > 0 || balanceUsd > 0 || signupGrantActive;
      if (!allowed) {
        status = 402;
        code = code ?? 'insufficient_balance';
        message = message ?? 'Workspace balance is insufficient for this request.';
      }
      if (!plan) {
        if (typeof payload.membershipTier === 'string' && payload.membershipTier.trim()) {
          plan = payload.membershipTier.trim();
        } else if (Object.hasOwn(payload, 'membershipTier') && payload.membershipTier === null) {
          plan = 'free';
        }
      }
    } else if (response.ok) {
      // Handle HTTP 200 structured denial payloads (enforced daily quota exhausted or insufficient funding/task balance).
      const remaining = quota?.remainingTokens ?? quota?.remaining;
      if (quota?.enforced && typeof remaining === 'number' && remaining <= 0) {
        allowed = false;
        status = 422;
        code = code ?? 'usage_limit_exceeded';
        message = message ?? 'Workspace daily usage limit exceeded.';
      } else if (payload.fundingCheck === 'insufficient' || payload.taskCheck === 'insufficient') {
        allowed = false;
        status = 402;
        code = code ?? 'insufficient_balance';
        message = message ?? 'Workspace balance is insufficient for this request.';
      } else if (!allowed) {
        if (code === 'usage_limit_exceeded') status = 422;
        else if (code === 'insufficient_balance') status = 402;
        else if (payload.allowed === false) status = 403;
        else {
          // Empty, non-JSON or unrecognized 2xx body: the balance is unknown, so fail closed.
          status = 502;
          code = 'billing_upstream_error';
          message = 'AMR billing preflight returned an unrecognized response.';
        }
      }
    }

    const errorCode = allowed ? undefined : resolveBillingErrorCode(status, code);
    return {
      allowed,
      status,
      requestId,
      ...(code ? { code } : {}),
      ...(errorCode ? { errorCode } : {}),
      ...(message ? { message } : {}),
      ...(quota ? { dailyQuota: quota } : {}),
      ...(plan ? { plan } : {}),
    };
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', onParentAbort);
  }
}

export function createAmrGatedBrainPort(deps: AmrGatedBrainPortDeps): PersonalAgentBrainPort {
  async function assertPreflight(
    owner: PersonalAgentOwner,
    requestId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const { workspaceId, ownerId } = owner;
    let ownerIdentity: AmrBillingOwnerIdentity | null | undefined;
    if (deps.resolveOwnerIdentity) {
      try {
        ownerIdentity = await deps.resolveOwnerIdentity(owner);
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'AMR identity lookup failed.';
        throw new CloudError('SERVICE_UNAVAILABLE', msg, {
          status: 503,
          retryable: false,
          details: {
            billingGate: 'amr_preflight',
            billingCode: 'billing_preflight_unavailable',
            errorCode: 'BILLING_SERVICE_UNAVAILABLE' satisfies BillingErrorCode,
            httpStatus: 503,
            requestId,
          },
        });
      }
      if (!ownerIdentity) {
        const blockedResult: BillingPreflightResult = {
          allowed: false,
          status: 403,
          code: 'workspace_billing_scope_forbidden',
          errorCode: 'BILLING_WORKSPACE_FORBIDDEN',
          message: 'Workspace membership or AMR billing identity could not be verified.',
          requestId,
        };
        deps.onPreflightBlocked?.({
          workspaceId,
          ownerId,
          requestId,
          status: 403,
          code: 'workspace_billing_scope_forbidden',
          errorCode: 'BILLING_WORKSPACE_FORBIDDEN',
          reason: 'free_tier_blocked',
          result: blockedResult,
        });
        throw new CloudError('FORBIDDEN', blockedResult.message!, {
          status: 403,
          retryable: false,
          details: {
            billingGate: 'amr_preflight',
            billingCode: 'workspace_billing_scope_forbidden',
            errorCode: 'BILLING_WORKSPACE_FORBIDDEN' satisfies BillingErrorCode,
            httpStatus: 403,
            requestId,
          },
        });
      }
    }

    let result: BillingPreflightResult;
    try {
      result = await preflightWorkspaceBilling({
        baseUrl: deps.amrBaseUrl,
        workspaceId,
        ownerIdentity,
        internalToken: deps.internalToken,
        requestId,
        fetchImpl: deps.fetchImpl,
        timeoutMs: deps.preflightTimeoutMs,
        signal,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'AMR billing preflight request failed.';
      throw new CloudError('SERVICE_UNAVAILABLE', msg, {
        status: 503,
        retryable: false,
        details: {
          billingGate: 'amr_preflight',
          billingCode: 'billing_preflight_unavailable',
          errorCode: 'BILLING_SERVICE_UNAVAILABLE' satisfies BillingErrorCode,
          httpStatus: 503,
          requestId,
        },
      });
    }

    if (result.allowed) {
      return;
    }

    const status = result.status >= 400 && result.status < 600 ? result.status : 403;
    const billingCode = result.code ?? (
      status === 401
        ? 'unauthenticated'
        : status === 422
          ? 'usage_limit_exceeded'
          : status === 402
            ? 'insufficient_balance'
            : status === 403
              ? 'free_tier_not_allowed'
              : status >= 500
                ? 'billing_upstream_error'
                : 'billing_preflight_rejected'
    );
    const errorCode = resolveBillingErrorCode(status, billingCode);

    deps.onPreflightBlocked?.({
      workspaceId,
      ownerId,
      requestId: result.requestId,
      status,
      code: billingCode,
      errorCode,
      reason: classifyBlockReason(status, billingCode),
      result: { ...result, errorCode },
    });

    const errCode: CloudErrorCode = status === 401
      ? 'UNAUTHORIZED'
      : status === 403
        ? 'FORBIDDEN'
        : status === 429
          ? 'RATE_LIMITED'
          : status >= 500
            ? 'SERVICE_UNAVAILABLE'
            : 'QUOTA_EXCEEDED';

    throw new CloudError(
      errCode,
      result.message || billingCode || `Workspace billing preflight rejected (${status}).`,
      {
        status,
        retryable: false,
        details: {
          billingGate: 'amr_preflight',
          billingCode,
          errorCode,
          httpStatus: status,
          requestId: result.requestId,
          ...(result.dailyQuota ? { dailyQuota: result.dailyQuota } : {}),
          ...(result.plan ? { plan: result.plan } : {}),
        },
      },
    );
  }

  return {
    async runTurn(req: PersonalAgentBrainTurnRequest): Promise<PersonalAgentBrainTurnResult | null> {
      const requestId = req.requestId?.trim() || randomUUID();
      await assertPreflight(req.owner, requestId, req.signal);
      return deps.inner.runTurn({ ...req, requestId });
    },
    ...(deps.inner.summarize
      ? {
          async summarize(req: PersonalAgentBrainSummarizeRequest): Promise<string | null> {
            const requestId = req.requestId?.trim() || randomUUID();
            await assertPreflight(req.owner, requestId, req.signal);
            return deps.inner.summarize!({ ...req, requestId });
          },
        }
      : {}),
    ...(deps.inner.resetSession ? { resetSession: deps.inner.resetSession } : {}),
    ...(deps.inner.close ? { close: deps.inner.close } : {}),
  };
}
