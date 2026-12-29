/**
 * Fake AMR Billing & Model Gateway contract types and runtime structural validators.
 *
 * Strictly mirrors real AMR contracts verified against
 * `powerformer.net/amr/packages/shared/src/index.ts`.
 */

export type FakeAmrScenarioId =
  | 'B-1' // Paid workspace allow
  | 'B-2' // Daily token limit exceeded (422 + usage_limit_exceeded event)
  | 'B-3' // Insufficient balance (402)
  | 'B-4' // Free workspace denied (403)
  | 'B-5' // Upstream 502/504 failure
  | 'B-6' // Client read timeout / socket destroy
  | 'B-7' // Schema drift (missing schemaVersion / invalid field types)
  | 'B-8'; // Header audit snapshot (verify x-internal-token & no Authorization: Bearer)

export interface DailyQuotaSnapshot {
  limitTokens: number;
  usedTokens: number;
  remainingTokens: number;
  resetsAt: string;
  enforced: boolean;
}

export interface BillingPreflightWindow {
  policyId: string;
  durationSeconds: number;
  resetMode: 'activity_triggered' | 'anchored_recurring';
  usedCredits: string;
  limitCredits: string;
  remainingCredits: string;
  windowStart: string | null;
  resetsAt: string | null;
}

export interface BillingPreflightResponse {
  schemaVersion: 1;
  workspaceId: string;
  workspaceMemberId: string;
  modelId: string | null;
  generatedAt: string;
  fundingSnapshot?: {
    observedAt: string;
    validUntil: string;
  };
  balanceUsd: string;
  codingPlan: {
    workspaceId: string;
    generatedAt: string;
    eligible: boolean;
    tier: 'go' | 'plus' | 'pro' | 'max' | null;
    windows: BillingPreflightWindow[];
  };
  modelCovered: boolean | null;
  funding: 'coding_plan' | 'wallet' | 'gateway';
  fundingCheck?: 'available' | 'insufficient' | 'unknown';
  billingMode?: 'shared';
  taskCheck?: 'ready' | 'requires_recovery' | 'insufficient' | 'model_denied' | 'unknown' | 'task_limit';
  taskCapacity?: {
    running: number;
    limit: number;
    available: boolean;
  } | null;
  /** G-01 additive workspace daily token cap extension. */
  dailyQuota: DailyQuotaSnapshot;
}

export interface WorkspaceUsageSummaryResponse {
  workspaceId: string;
  source: 'doris' | 'postgres';
  summary: {
    totalRequests: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    totalTokens: number;
    activeModelsCount: number;
  };
}

export interface FakeAmrScenarioConfig {
  scenario: FakeAmrScenarioId;
  /** Optional workspace scope; omit to set default global scenario. */
  workspaceId?: string;
  /** Optional HTTP status override (e.g. 502 or 504 for B-5, 200 or 422 for B-2). */
  statusCode?: number;
  /** Which endpoints B-5/B-6 affect (default: 'all'). */
  target?: 'all' | 'preflight' | 'completions';
  /** Retry-after hint in ms for B-5. */
  retryAfterMs?: number;
  /** Read timeout delay in ms for B-6 (default: 5000). */
  delayMs?: number;
  /** Abruptly destroy the socket for B-6 instead of delaying. */
  destroySocket?: boolean;
  /** For B-8: reject requests containing Authorization: Bearer with HTTP 400. */
  rejectBearer?: boolean;
  /** Custom daily quota values (used by B-1 and B-2). */
  dailyQuota?: Partial<DailyQuotaSnapshot>;
  /** Custom balanceUsd (used by B-1/B-3). */
  balanceUsd?: string;
  /** Custom tier (used by B-1). */
  tier?: 'go' | 'plus' | 'pro' | 'max' | null;
  /** Custom assistant reply text for /v1/chat/completions. */
  replyContent?: string;
  /** Token usage returned by /v1/chat/completions. */
  completionTokens?: {
    promptTokens: number;
    completionTokens: number;
  };
}

export interface CapturedAmrRequest {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  hasAuthorizationBearer: boolean;
  hasInternalToken: boolean;
  body: unknown;
  statusCode: number;
  scenario: FakeAmrScenarioId;
}

export interface AmrBillingLedgerEntry {
  requestId: string;
  workspaceId: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  chargedAt: string;
  attempts: number;
  responseId: string;
}

export interface AmrBillingEvent {
  type: 'usage_limit_exceeded';
  workspaceId: string;
  code: 'usage_limit_exceeded';
  timestamp: string;
  dailyQuota: DailyQuotaSnapshot;
  path: string;
}

export interface FakeAmrState {
  defaultScenario: FakeAmrScenarioConfig;
  workspaceScenarios: Record<string, FakeAmrScenarioConfig>;
  counts: {
    preflight: number;
    summary: number;
    completions: number;
    outboundTotal: number;
    chargedLedgerEntries: number;
    replayedRequestIds: number;
  };
  requests: CapturedAmrRequest[];
  ledger: AmrBillingLedgerEntry[];
  events: AmrBillingEvent[];
  headerViolations: Array<{
    requestId: string;
    path: string;
    timestamp: string;
    authorizationHeader: string;
  }>;
  usageByWorkspace: Record<
    string,
    {
      totalRequests: number;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      totalTokens: number;
      models: string[];
    }
  >;
}

export interface ContractValidationResult {
  valid: boolean;
  errors: string[];
}

export interface FakeAmrBillingServer {
  readonly port: number;
  readonly baseUrl: string;
  setScenario(config: FakeAmrScenarioConfig): void;
  getState(): FakeAmrState;
  reset(): void;
  close(): Promise<void>;
}

const VALID_TIERS = new Set(['go', 'plus', 'pro', 'max']);
const VALID_FUNDING = new Set(['coding_plan', 'wallet', 'gateway']);
const VALID_FUNDING_CHECK = new Set(['available', 'insufficient', 'unknown']);
const VALID_TASK_CHECK = new Set([
  'ready',
  'requires_recovery',
  'insufficient',
  'model_denied',
  'unknown',
  'task_limit',
]);
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const DECIMAL_STRING_RE = /^-?\d+(\.\d+)?$/;
const DIGITS_RE = /^\d+$/;
const POSITIVE_DIGITS_RE = /^[1-9]\d*$/;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Runtime structural validator mirroring `billingPreflightResponseSchema`
 * from `powerformer.net/amr/packages/shared/src/index.ts` plus G-01 `dailyQuota`.
 */
export function validateBillingPreflightContract(
  payload: unknown,
  options?: { requireDailyQuota?: boolean },
): ContractValidationResult {
  const errors: string[] = [];
  if (!isPlainObject(payload)) {
    return { valid: false, errors: ['payload must be an object'] };
  }
  if (payload.schemaVersion !== 1) errors.push('schemaVersion must equal 1');
  if (typeof payload.workspaceId !== 'string' || payload.workspaceId.length === 0) {
    errors.push('workspaceId must be a non-empty string');
  }
  if (typeof payload.workspaceMemberId !== 'string' || payload.workspaceMemberId.length === 0) {
    errors.push('workspaceMemberId must be a non-empty string');
  }
  if (payload.modelId !== null && (typeof payload.modelId !== 'string' || payload.modelId.length === 0)) {
    errors.push('modelId must be string or null');
  }
  if (typeof payload.generatedAt !== 'string' || !ISO_DATETIME_RE.test(payload.generatedAt)) {
    errors.push('generatedAt must be an ISO UTC datetime string');
  }
  if (payload.fundingSnapshot !== undefined) {
    if (
      !isPlainObject(payload.fundingSnapshot)
      || typeof payload.fundingSnapshot.observedAt !== 'string'
      || !ISO_DATETIME_RE.test(payload.fundingSnapshot.observedAt)
      || typeof payload.fundingSnapshot.validUntil !== 'string'
      || !ISO_DATETIME_RE.test(payload.fundingSnapshot.validUntil)
    ) {
      errors.push('fundingSnapshot must contain valid ISO observedAt and validUntil');
    }
  }
  if (typeof payload.balanceUsd !== 'string' || !DECIMAL_STRING_RE.test(payload.balanceUsd)) {
    errors.push('balanceUsd must be a decimal string');
  }
  if (!isPlainObject(payload.codingPlan)) {
    errors.push('codingPlan must be an object');
  } else {
    const cp = payload.codingPlan;
    if (typeof cp.workspaceId !== 'string' || cp.workspaceId.length === 0) {
      errors.push('codingPlan.workspaceId must be a non-empty string');
    }
    if (typeof cp.generatedAt !== 'string' || !ISO_DATETIME_RE.test(cp.generatedAt)) {
      errors.push('codingPlan.generatedAt must be an ISO UTC datetime string');
    }
    if (typeof cp.eligible !== 'boolean') errors.push('codingPlan.eligible must be boolean');
    if (cp.tier !== null && (typeof cp.tier !== 'string' || !VALID_TIERS.has(cp.tier))) {
      errors.push('codingPlan.tier must be go|plus|pro|max|null');
    }
    if (!Array.isArray(cp.windows)) {
      errors.push('codingPlan.windows must be an array');
    } else {
      for (const [idx, win] of cp.windows.entries()) {
        if (!isPlainObject(win)) {
          errors.push(`codingPlan.windows[${idx}] must be an object`);
          continue;
        }
        if (typeof win.policyId !== 'string' || win.policyId.length === 0) {
          errors.push(`codingPlan.windows[${idx}].policyId invalid`);
        }
        if (typeof win.durationSeconds !== 'number' || !Number.isInteger(win.durationSeconds) || win.durationSeconds <= 0) {
          errors.push(`codingPlan.windows[${idx}].durationSeconds must be positive int`);
        }
        if (win.resetMode !== 'activity_triggered' && win.resetMode !== 'anchored_recurring') {
          errors.push(`codingPlan.windows[${idx}].resetMode invalid`);
        }
        if (typeof win.usedCredits !== 'string' || !DIGITS_RE.test(win.usedCredits)) {
          errors.push(`codingPlan.windows[${idx}].usedCredits must be digit string`);
        }
        if (typeof win.limitCredits !== 'string' || !POSITIVE_DIGITS_RE.test(win.limitCredits)) {
          errors.push(`codingPlan.windows[${idx}].limitCredits must be positive digit string`);
        }
        if (typeof win.remainingCredits !== 'string' || !DIGITS_RE.test(win.remainingCredits)) {
          errors.push(`codingPlan.windows[${idx}].remainingCredits must be digit string`);
        }
      }
    }
  }
  if (payload.modelCovered !== null && typeof payload.modelCovered !== 'boolean') {
    errors.push('modelCovered must be boolean or null');
  }
  if (typeof payload.funding !== 'string' || !VALID_FUNDING.has(payload.funding)) {
    errors.push('funding must be coding_plan|wallet|gateway');
  }
  if (
    payload.fundingCheck !== undefined
    && (typeof payload.fundingCheck !== 'string' || !VALID_FUNDING_CHECK.has(payload.fundingCheck))
  ) {
    errors.push('fundingCheck must be available|insufficient|unknown');
  }
  if (payload.billingMode !== undefined && payload.billingMode !== 'shared') {
    errors.push('billingMode must be shared');
  }
  if (
    payload.taskCheck !== undefined
    && (typeof payload.taskCheck !== 'string' || !VALID_TASK_CHECK.has(payload.taskCheck))
  ) {
    errors.push('taskCheck invalid');
  }
  if (payload.taskCapacity !== undefined && payload.taskCapacity !== null) {
    if (
      !isPlainObject(payload.taskCapacity)
      || typeof payload.taskCapacity.running !== 'number'
      || typeof payload.taskCapacity.limit !== 'number'
      || typeof payload.taskCapacity.available !== 'boolean'
    ) {
      errors.push('taskCapacity invalid');
    }
  }
  if (options?.requireDailyQuota || payload.dailyQuota !== undefined) {
    if (!isPlainObject(payload.dailyQuota)) {
      errors.push('dailyQuota must be an object');
    } else {
      const dq = payload.dailyQuota;
      if (typeof dq.limitTokens !== 'number' || dq.limitTokens < 0) errors.push('dailyQuota.limitTokens invalid');
      if (typeof dq.usedTokens !== 'number' || dq.usedTokens < 0) errors.push('dailyQuota.usedTokens invalid');
      if (typeof dq.remainingTokens !== 'number' || dq.remainingTokens < 0) {
        errors.push('dailyQuota.remainingTokens invalid');
      }
      if (typeof dq.resetsAt !== 'string' || !ISO_DATETIME_RE.test(dq.resetsAt)) {
        errors.push('dailyQuota.resetsAt must be ISO UTC datetime');
      }
      if (typeof dq.enforced !== 'boolean') errors.push('dailyQuota.enforced must be boolean');
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Runtime structural validator mirroring `workspaceUsageSummaryResponseSchema`.
 */
export function validateUsageSummaryContract(payload: unknown): ContractValidationResult {
  const errors: string[] = [];
  if (!isPlainObject(payload)) {
    return { valid: false, errors: ['payload must be an object'] };
  }
  if (typeof payload.workspaceId !== 'string' || payload.workspaceId.length === 0) {
    errors.push('workspaceId must be non-empty string');
  }
  if (payload.source !== 'doris' && payload.source !== 'postgres') {
    errors.push('source must be doris|postgres');
  }
  if (!isPlainObject(payload.summary)) {
    errors.push('summary must be an object');
  } else {
    const fields = [
      'totalRequests',
      'inputTokens',
      'outputTokens',
      'cacheReadTokens',
      'cacheWriteTokens',
      'totalTokens',
      'activeModelsCount',
    ] as const;
    for (const field of fields) {
      const v = payload.summary[field];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
        errors.push(`summary.${field} must be non-negative int`);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function nextUtcMidnightIso(now = new Date()): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0));
  return next.toISOString();
}
