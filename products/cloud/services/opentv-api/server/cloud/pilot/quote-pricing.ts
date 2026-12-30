import { TV_MAX_BATCH_COUNT } from '../../../../../packages/opentv-contracts/quote-scope.ts';
import { Denied } from './access.ts';

export const DEFAULT_QUOTE_PRICING_CONCURRENCY = 6;

export interface QuoteableNode {
  id: string;
  type?: string;
  data: Record<string, unknown>;
}

export interface NodePricingResult {
  costs: Map<string, bigint>;
  /** Exact per-unit credits per node (before multiplying by batchCount). */
  unitCosts: Map<string, bigint>;
  baseline: bigint;
  /** Number of unique AMR pricing lookups performed (diagnostics & testing). */
  uniqueEstimates: number;
}

/**
 * Validates and normalizes `node.data.batchCount` (integer 1..TV_MAX_BATCH_COUNT).
 * Rejects out-of-range or non-integer values with a structured 400 error.
 */
export function normalizeBatchCount(raw: unknown): number {
  if (raw === undefined || raw === null) return 1;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > TV_MAX_BATCH_COUNT) {
    throw new Denied(400, 'INVALID_BATCH_COUNT', {
      detail: `batchCount must be an integer between 1 and ${TV_MAX_BATCH_COUNT}.`,
    });
  }
  return raw;
}

export class NodePricingDenied extends Denied {
  readonly nodeId: string;
  readonly model: string;
  constructor(
    status: Denied['status'],
    code: string,
    nodeId: string,
    model: string,
    extra?: ConstructorParameters<typeof Denied>[2],
  ) {
    super(status, code, extra);
    this.nodeId = nodeId;
    this.model = model;
  }
}

const NON_RETRYABLE_PRICING_ERROR_CODES = new Set([
  'UNAVAILABLE_CLOUD_MODEL', 'MEDIA_FORBIDDEN', 'TIER_MODEL_NOT_ENTITLED',
  'TIER_REQUEST_KIND_NOT_ENTITLED', 'MODEL_ACCESS_DENIED', 'PLAN_NOT_ENTITLED',
  'ACCOUNT_NOT_ENTITLED', 'PLAN_REQUIRED', 'UPGRADE_REQUIRED', 'ENTITLEMENT_REQUIRED',
  'SIGNUP_GRANT_REQUIRED', 'SIGNUP_GRANT_RESTRICTED', 'SIGNUP_GRANT_UNSUPPORTED_OPERATION',
  'INSUFFICIENT_BALANCE', 'INSUFFICIENT_CREDITS', 'CREDITS_EXHAUSTED',
  'QUOTA_EXCEEDED', 'BILLING_PAST_DUE', 'MODEL_UNAVAILABLE',
]);

function isNonRetryableWorkspacePricingError(error: Denied): boolean {
  if (error.status === 402 || error.status === 403) return true;
  return NON_RETRYABLE_PRICING_ERROR_CODES.has(error.message.trim().toUpperCase());
}

/**
 * Enriches an upstream pricing `Denied` error with the offending node ID and model so users
 * and agents receive an actionable message instead of an opaque `invalid_request`.
 */
export function enrichNodePricingError(node: QuoteableNode, error: unknown): unknown {
  if (!(error instanceof Denied)) return error;
  if (error instanceof NodePricingDenied) return error;
  const model = typeof node.data?.model === 'string' ? node.data.model.trim() : '';
  const nodeType = typeof node.type === 'string' && node.type.trim() ? node.type.trim() : 'node';
  if (error.detail && error.detail.includes(node.id)) {
    return new NodePricingDenied(error.status, error.message, node.id, model, {
      detail: error.detail,
      ...(error.missingNodeIds ? { missingNodeIds: error.missingNodeIds } : {}),
      ...(error.unpricedNodeIds ? { unpricedNodeIds: error.unpricedNodeIds } : {}),
      ...(error.requiredUsd !== undefined ? { requiredUsd: error.requiredUsd } : {}),
    });
  }

  const baseDetail = error.detail?.trim();
  const isNonRetryableAvailability = isNonRetryableWorkspacePricingError(error);
  const isInvalidModelOrParams =
    !isNonRetryableAvailability
    && (
      error.status === 400
      || error.status === 404
      || error.status === 422
      || error.message === 'EXACT_PRICE_REQUIRED'
    );

  const detail = isNonRetryableAvailability
    ? `Node "${node.id}" (${nodeType}${model ? `, model="${model}"` : ''}) cannot be priced in this workspace${baseDetail ? `: ${baseDetail}` : ` (${error.message})`}. Do not retry automatically by guessing other model IDs; inform the user to check workspace plan entitlement or credits.`
    : isInvalidModelOrParams && model
      ? `Node "${node.id}" (${nodeType}, model="${model}") cannot be priced in cloud${baseDetail ? `: ${baseDetail}` : ''}. Switch to an available cloud model and retry.`
      : `${error.message}: Failed to price node "${node.id}" (${nodeType}${model ? `, model="${model}"` : ''})${baseDetail ? ` (${baseDetail})` : ''}.`;

  return new NodePricingDenied(error.status, error.message, node.id, model, {
    detail,
    ...(error.missingNodeIds ? { missingNodeIds: error.missingNodeIds } : {}),
    ...(error.unpricedNodeIds ? { unpricedNodeIds: error.unpricedNodeIds } : {}),
    ...(error.requiredUsd !== undefined ? { requiredUsd: error.requiredUsd } : {}),
  });
}

/**
 * Prices a batch of canvas nodes with canonical spec deduplication and bounded worker-pool
 * concurrency, then multiplies each node's unit credit cost by its validated `batchCount` (1..4).
 *
 * Guarantees:
 * - Identical pricing specs issue at most ONE upstream estimate call per quote request.
 * - Worker-pool concurrency (default 6) avoids head-of-line blocking on slow models.
 * - Returned `costs` map preserves the original `items` order for deterministic HMAC signatures.
 */
export async function priceNodesWithDedup<T extends QuoteableNode>(
  items: readonly T[],
  options: {
    getCacheKey: (node: T) => { key: string; batchCount: number; zeroCost?: boolean };
    estimateUnit: (representative: T) => Promise<bigint>;
    concurrency?: number;
  },
): Promise<NodePricingResult> {
  const concurrency = Math.max(1, Math.min(16, Math.floor(options.concurrency ?? DEFAULT_QUOTE_PRICING_CONCURRENCY)));

  interface SpecGroup {
    key: string;
    representative: T;
    zeroCost: boolean;
  }

  const nodeSpecs: Array<{ node: T; key: string; batchCount: number }> = [];
  const groups: SpecGroup[] = [];
  const seenKeys = new Map<string, SpecGroup>();

  for (const node of items) {
    let spec: { key: string; batchCount: number; zeroCost?: boolean };
    try {
      spec = options.getCacheKey(node);
    } catch (error) {
      throw enrichNodePricingError(node, error);
    }
    nodeSpecs.push({ node, key: spec.key, batchCount: spec.batchCount });
    if (!seenKeys.has(spec.key)) {
      const group: SpecGroup = { key: spec.key, representative: node, zeroCost: Boolean(spec.zeroCost) };
      seenKeys.set(spec.key, group);
      groups.push(group);
    }
  }

  const unitCosts = new Map<string, bigint>();
  const billableGroups: SpecGroup[] = [];
  for (const group of groups) {
    if (group.zeroCost) {
      unitCosts.set(group.key, 0n);
    } else {
      billableGroups.push(group);
    }
  }

  if (billableGroups.length > 0) {
    let cursor = 0;
    let failedIndex = Number.POSITIVE_INFINITY;
    let failedError: unknown;
    let hasFailed = false;
    const workerCount = Math.min(concurrency, billableGroups.length);

    const runWorker = async () => {
      while (true) {
        if (hasFailed) return;
        const idx = cursor++;
        if (idx >= billableGroups.length) return;
        const group = billableGroups[idx];
        try {
          const unitCost = await options.estimateUnit(group.representative);
          if (unitCost < 0n) {
            throw new Denied(409, 'EXACT_PRICE_REQUIRED', {
              detail: `Node "${group.representative.id}" returned negative exact price.`,
            });
          }
          unitCosts.set(group.key, unitCost);
        } catch (error) {
          const enriched = enrichNodePricingError(group.representative, error);
          if (!hasFailed || idx < failedIndex) {
            hasFailed = true;
            failedIndex = idx;
            failedError = enriched;
          }
          return;
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    if (hasFailed) {
      throw failedError;
    }
  }

  const costs = new Map<string, bigint>();
  const unitCostsByNode = new Map<string, bigint>();
  let baseline = 0n;
  for (const entry of nodeSpecs) {
    const unit = unitCosts.get(entry.key) ?? 0n;
    const total = unit * BigInt(entry.batchCount);
    costs.set(entry.node.id, total);
    unitCostsByNode.set(entry.node.id, unit);
    baseline += total;
  }

  return {
    costs,
    unitCosts: unitCostsByNode,
    baseline,
    uniqueEstimates: billableGroups.length,
  };
}
