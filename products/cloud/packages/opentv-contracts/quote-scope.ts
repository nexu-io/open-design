/**
 * Single source of truth for canonical internal quote node scope encoding/parsing
 * shared byte-for-byte between `services/opentv-api` (`pilot/quotes.ts`) and
 * OpenGame MCP (`gateway/pilot/pilot-tv-kernel.ts`).
 *
 * Canonical encoding rules:
 * - Full canvas batch (or omitted scope): `undefined` (serialized as `null` in fingerprint tuple)
 * - Single node: raw `nodeId`
 * - Strict multi-node subset (`2 <= k < full`): `"subset:" + sortedUnique.join(",")`
 */

export const SUBSET_SCOPE_PREFIX = 'subset:' as const;
export const TV_QUOTE_NODE_ID_RE = /^[\w-]{1,128}$/;
export const TV_QUOTE_MAX_NODES = 500;
export const TV_MAX_BATCH_COUNT = 4;

export class QuoteScopeValidationError extends Error {
  readonly field: 'nodeId' | 'nodeIds';
  readonly reason: 'invalid_format' | 'invalid_combination';

  constructor(
    message: string,
    field: 'nodeId' | 'nodeIds',
    reason: 'invalid_format' | 'invalid_combination' = 'invalid_format',
  ) {
    super(message);
    this.name = 'QuoteScopeValidationError';
    this.field = field;
    this.reason = reason;
  }
}

export function canonicalQuoteNodeScope(
  nodeId: string | undefined,
  nodeIds: readonly string[] | undefined,
  allPricedIds: ReadonlySet<string> | readonly string[],
): string | undefined {
  let trimmedNodeId: string | undefined;
  if (nodeId !== undefined) {
    if (typeof nodeId !== 'string' || !TV_QUOTE_NODE_ID_RE.test(nodeId.trim())) {
      throw new QuoteScopeValidationError(
        'INVALID_BATCH: nodeId must be a valid single node ID (1-128 word/hyphen characters).',
        'nodeId',
        'invalid_format',
      );
    }
    trimmedNodeId = nodeId.trim();
  }

  let sortedUnique: string[] = [];
  if (nodeIds !== undefined) {
    if (!Array.isArray(nodeIds) || nodeIds.length === 0) {
      throw new QuoteScopeValidationError(
        'INVALID_BATCH: nodeIds must be a non-empty array of node IDs; omit nodeIds to quote the full canvas.',
        'nodeIds',
        'invalid_format',
      );
    }
    if (nodeIds.length > TV_QUOTE_MAX_NODES) {
      throw new QuoteScopeValidationError(
        `INVALID_BATCH: nodeIds cannot exceed ${TV_QUOTE_MAX_NODES} entries.`,
        'nodeIds',
        'invalid_format',
      );
    }
    const cleaned: string[] = [];
    for (const value of nodeIds) {
      if (typeof value !== 'string' || !TV_QUOTE_NODE_ID_RE.test(value.trim())) {
        throw new QuoteScopeValidationError(
          'INVALID_BATCH: Every entry in nodeIds must be a valid node ID (1-128 word/hyphen characters).',
          'nodeIds',
          'invalid_format',
        );
      }
      cleaned.push(value.trim());
    }
    sortedUnique = [...new Set(cleaned)].sort();
  }

  if (trimmedNodeId && sortedUnique.length > 0) {
    if (sortedUnique.length !== 1 || sortedUnique[0] !== trimmedNodeId) {
      throw new QuoteScopeValidationError(
        'INVALID_BATCH: nodeId and nodeIds cannot specify conflicting node scopes.',
        'nodeIds',
        'invalid_combination',
      );
    }
    return trimmedNodeId;
  }

  if (trimmedNodeId) return trimmedNodeId;
  if (sortedUnique.length === 0) return undefined;
  if (sortedUnique.length === 1) return sortedUnique[0];

  const pricedSet = allPricedIds instanceof Set ? allPricedIds : new Set(allPricedIds);
  const matchesFullBatch =
    pricedSet.size > 0
    && sortedUnique.length === pricedSet.size
    && sortedUnique.every((item) => pricedSet.has(item));
  if (matchesFullBatch) return undefined;
  return `${SUBSET_SCOPE_PREFIX}${sortedUnique.join(',')}`;
}

export function parseQuoteNodeScope(scope: string | null | undefined): string[] | undefined {
  if (scope === null || scope === undefined || scope === '') return undefined;
  if (scope.startsWith(SUBSET_SCOPE_PREFIX)) {
    const rawParts = scope.slice(SUBSET_SCOPE_PREFIX.length).split(',');
    if (rawParts.length === 0 || rawParts.some((part) => !TV_QUOTE_NODE_ID_RE.test(part.trim()))) {
      throw new QuoteScopeValidationError(
        'INVALID_BATCH: Malformed subset quote scope; every node ID must match 1-128 word/hyphen characters.',
        'nodeIds',
        'invalid_format',
      );
    }
    return [...new Set(rawParts.map((part) => part.trim()))].sort();
  }
  if (!TV_QUOTE_NODE_ID_RE.test(scope)) {
    throw new QuoteScopeValidationError(
      'INVALID_BATCH: Malformed quote nodeId; must match 1-128 word/hyphen characters.',
      'nodeId',
      'invalid_format',
    );
  }
  return [scope];
}
