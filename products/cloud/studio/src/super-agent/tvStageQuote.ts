import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { apiPath } from '../../../shared/public-base';
/**
 * Pure parser, validator, and same-origin confirmation client for TV Studio
 * staged quote cards returned by `stage_produce(dryRun=true)` inside SuperAgent turns.
 */
import type { SuperAgentArtifact, SuperAgentMessage, SuperAgentToolEvent } from '../../../shared/super-agent';
import { requestsTvEpisodeEstimate } from './tvAdaptation';
import {
  parseTvCanvasArtifactUrl,
  readValidTvWorkspaceId,
  tvCanvasEmbedPath,
} from '../../../shared/tv-studio-host';

const TV_QUOTE_ID_RE = /^[0-9a-f]{128}$/;
const TV_REVISION_RE = /^[1-9]\d{0,18}$/;
const TV_NON_NEGATIVE_INT_RE = /^\d+$/;
const TV_SAFE_ID_RE = /^[\w-]{1,128}$/;
const TV_WORKSPACE_HEADER = 'x-od-workspace-id';

export interface TvStageQuoteCardData {
  /** Stable render key for this quote card. */
  id: string;
  /** 128-char hex quoteId (64-char fingerprint + 64-char HMAC). Empty when truncated beyond recovery. */
  quoteId: string;
  projectId?: string;
  canvasId: string;
  expectedRevision: string;
  batchId: string;
  stage?: string;
  baselineCost: string;
  baselineCostUsd?: number;
  fullEstimate?: string;
  fullEstimateUsd?: number;
  retakeCap: string;
  retakeCapUsd?: number;
  retakeCapPercent?: number;
  /** Count of text/script nodes in this batch billed separately by actual LLM token usage. */
  usageBilledTextNodeCount?: number;
  nodeId?: string;
  nodeIds?: string[];
  pricedNodeIds: string[];
  /** Human-readable node labels keyed by nodeId (e.g. `{"n-char-linye": "主角三视图 · 侦探林夜"}`). */
  pricedNodeLabels?: Record<string, string>;
  /** Total billable media nodes on the full canvas, used to distinguish partial-stage vs full-canvas quotes. */
  totalCanvasNodeCount?: number;
  /** Count of billable media nodes neither in this batch nor already completed/running (OPEND-8762). */
  remainingUnfinishedNodeCount?: number;
  /** Quoted node IDs that already have active queued/running jobs on this canvas (OPEND-8697). */
  activeNodeIds?: string[];
  /** Quoted node IDs that are already completed (non-stale) on this canvas (OPEND-8697). */
  completedNodeIds?: string[];
  /** True when every quoted node is already active or covered, so the confirm button must stay disabled. */
  allCovered?: boolean;
  /** True when the quote payload was truncated (e.g., subset `nodeIds` cut off) or lacks `projectId`, so confirmation must fail closed to the canvas. */
  canConfirmInChat: boolean;
  /** True when a later tool call in the same chat already executed this quote. */
  alreadyExecutedInChat: boolean;
  /** Matching TV canvas artifact in the conversation, if present. */
  canvasArtifactId?: string;
  /** Workspace ID embedded in the matching TV canvas artifact URL, if present. */
  canvasWorkspaceId?: string;
}

export interface TvQuoteConfirmRequestBody {
  canvasId: string;
  expectedRevision: string;
  batchId: string;
  nodeId?: string;
  nodeIds?: string[];
}

export type TvQuoteConfirmErrorKind = 'balance' | 'expired_or_conflict' | 'auth' | 'generic';

export type TvQuoteConfirmResult =
  | { ok: true; executedRunId: string }
  | { ok: false; kind: TvQuoteConfirmErrorKind; status: number; code?: string; message: string };

export type TvQuoteRefreshResult =
  | { ok: true; card: TvStageQuoteCardData }
  | { ok: false; kind: TvQuoteConfirmErrorKind; status: number; code?: string; message: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalizeToolName(name: unknown): string {
  if (typeof name !== 'string') return '';
  return name.trim().toLowerCase().replace(/^mcp__(?:(?!__).)+__/, '');
}

function readValidString(value: unknown, pattern: RegExp): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return pattern.test(trimmed) ? trimmed : undefined;
}

function readValidRevision(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    const s = String(value);
    return TV_REVISION_RE.test(s) ? s : undefined;
  }
  return readValidString(value, TV_REVISION_RE);
}

function readValidIdList(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const out: string[] = [];
  for (const item of value) {
    const valid = readValidString(item, TV_SAFE_ID_RE);
    if (!valid) return undefined;
    out.push(valid);
  }
  return out;
}

function readValidNodeLabels(value: unknown): Record<string, string> | undefined {
  const rec = asRecord(value);
  if (!rec) return undefined;
  const out: Record<string, string> = {};
  for (const [key, rawLabel] of Object.entries(rec)) {
    const id = readValidString(key, TV_SAFE_ID_RE);
    if (!id || typeof rawLabel !== 'string') continue;
    const label = rawLabel.trim();
    if (label) out[id] = label.slice(0, 120);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function readValidPositiveInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === 'string' && TV_REVISION_RE.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

function readValidNonNegativeInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && TV_NON_NEGATIVE_INT_RE.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
  }
  return undefined;
}

function readValidNonNegativeNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  }
  return undefined;
}

export function isPartialTvStageQuote(
  card: Pick<TvStageQuoteCardData, 'nodeId' | 'nodeIds' | 'pricedNodeIds' | 'totalCanvasNodeCount'>,
): boolean {
  const count = card.nodeIds?.length || (card.nodeId ? 1 : card.pricedNodeIds.length);
  if (typeof card.totalCanvasNodeCount === 'number' && card.totalCanvasNodeCount > 0 && count > 0) {
    return count < card.totalCanvasNodeCount;
  }
  return Boolean(card.nodeId || (card.nodeIds && card.nodeIds.length > 0));
}

export function formatTvQuoteNodeLabel(
  nodeId: string,
  labels?: Readonly<Record<string, string>>,
): string {
  const label = labels?.[nodeId]?.trim();
  return label || nodeId;
}

function extractClosedJsonString(raw: string, key: string): string | undefined {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`"${escaped}"\\s*:\\s*"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"`).exec(raw);
  if (!match?.[1]) return undefined;
  try {
    const parsed = JSON.parse(`"${match[1]}"`);
    return typeof parsed === 'string' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function extractClosedJsonNumber(raw: string, key: string): number | undefined {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`"${escaped}"\\s*:\\s*(\\d+(?:\\.\\d+)?)\\s*[,}\\n]`).exec(raw);
  if (!match?.[1]) return undefined;
  const num = Number(match[1]);
  return Number.isFinite(num) ? num : undefined;
}

function extractClosedJsonStringArray(raw: string, key: string): { present: boolean; closed: boolean; values?: string[] } {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const keyMatch = new RegExp(`"${escaped}"\\s*:\\s*\\[`).exec(raw);
  if (!keyMatch) return { present: false, closed: false };
  const startIdx = keyMatch.index + keyMatch[0].length - 1;
  const endIdx = raw.indexOf(']', startIdx);
  if (endIdx === -1) return { present: true, closed: false };
  const slice = raw.slice(startIdx, endIdx + 1);
  try {
    const parsed = JSON.parse(slice);
    const values = readValidIdList(parsed);
    return values ? { present: true, closed: true, values } : { present: true, closed: false };
  } catch {
    return { present: true, closed: false };
  }
}

function extractProjectIdFromInput(inputPreview?: string): string | undefined {
  if (!inputPreview) return undefined;
  try {
    const parsed = asRecord(JSON.parse(inputPreview));
    if (parsed) {
      const params = asRecord(parsed.params);
      return (
        readValidString(parsed.projectId, TV_SAFE_ID_RE)
        ?? readValidString(parsed.id, TV_SAFE_ID_RE)
        ?? readValidString(params?.projectId, TV_SAFE_ID_RE)
      );
    }
  } catch {
    // Fall through to closed-field regex extraction when inputPreview is truncated.
  }
  return (
    readValidString(extractClosedJsonString(inputPreview, 'projectId'), TV_SAFE_ID_RE)
    ?? readValidString(extractClosedJsonString(inputPreview, 'id'), TV_SAFE_ID_RE)
  );
}

function extractStageFromInput(inputPreview?: string): string | undefined {
  if (!inputPreview) return undefined;
  try {
    const parsed = asRecord(JSON.parse(inputPreview));
    const params = asRecord(parsed?.params);
    if (typeof params?.stage === 'string' && params.stage.trim()) return params.stage.trim();
  } catch {
    // Fallback below.
  }
  const stage = extractClosedJsonString(inputPreview, 'stage')?.trim();
  return stage || undefined;
}

function extractWorkspaceIdFromCanvasUrl(url?: string | null): string | undefined {
  const embedPath = tvCanvasEmbedPath(url);
  if (!embedPath) return undefined;
  const qIndex = embedPath.indexOf('?');
  if (qIndex === -1) return undefined;
  const params = new URLSearchParams(embedPath.slice(qIndex + 1));
  return readValidTvWorkspaceId(params.get('workspaceId'));
}

function findMatchingTvArtifact(
  canvasId: string,
  artifacts: readonly SuperAgentArtifact[] | undefined,
): { artifactId?: string; projectId?: string; workspaceId?: string } {
  if (!canvasId || !artifacts?.length) return {};
  for (const artifact of artifacts) {
    if (artifact.kind !== 'web' || !artifact.url) continue;
    const parsed = parseTvCanvasArtifactUrl(artifact.url);
    if (!parsed || parsed.canvasId !== canvasId) continue;
    const workspaceId = extractWorkspaceIdFromCanvasUrl(artifact.url);
    return { artifactId: artifact.id, projectId: parsed.projectId, workspaceId };
  }
  return {};
}

/**
 * Parses a TV `stage_produce` dry-run quote card from a persisted `SuperAgentToolEvent`.
 * Fails closed (`canConfirmInChat = false`) whenever `outputPreview` truncates subset `nodeIds`
 * or any strict confirmation field cannot be verified.
 */
export function parseTvStageQuoteFromToolEvent(
  toolEvent: SuperAgentToolEvent | undefined,
  artifacts?: readonly SuperAgentArtifact[],
  confirmedQuoteIds?: ReadonlySet<string>,
): TvStageQuoteCardData | null {
  if (!toolEvent || toolEvent.status !== 'completed') return null;
  const cleanTool = normalizeToolName(toolEvent.tool);
  if (cleanTool !== 'opendesign_studio_action' && cleanTool !== 'stage_produce') return null;
  const rawOutput = typeof toolEvent.outputPreview === 'string' ? toolEvent.outputPreview.trim() : '';
  if (!rawOutput) return null;

  // Quick prefilter before JSON parsing.
  if (!rawOutput.includes('"stage_produce"') || !rawOutput.includes('"quoteId"')) return null;

  const inputStage = extractStageFromInput(toolEvent.inputPreview);
  const inputProjectId = extractProjectIdFromInput(toolEvent.inputPreview);

  // 1. Preferred path: full untruncated JSON parse.
  try {
    const root = asRecord(JSON.parse(rawOutput));
    if (
      root
      && root.studio === 'tv'
      && root.action === 'stage_produce'
      && root.dryRun === true
      && root.confirmationRequired !== false
      && root.alreadyCovered !== true
      && root.estimateOnly !== true
    ) {
      const quote = asRecord(root.quote);
      if (!quote || quote.alreadyCovered === true) return null;
      const quoteId = readValidString(quote.quoteId, TV_QUOTE_ID_RE);
      const canvasId = readValidString(quote.canvasId, TV_SAFE_ID_RE);
      const expectedRevision = readValidRevision(quote.expectedRevision);
      const batchId = readValidString(quote.batchId, TV_SAFE_ID_RE);
      const baselineCost = readValidString(quote.baselineCost, TV_NON_NEGATIVE_INT_RE);
      const baselineCostUsd = readValidNonNegativeNumber(quote.baselineCostUsd);
      const retakeCap = readValidString(quote.retakeCap, TV_NON_NEGATIVE_INT_RE);
      const retakeCapUsd = readValidNonNegativeNumber(quote.retakeCapUsd);
      const usageBilledTextNodeCount = readValidNonNegativeInt(
        quote.usageBilledTextNodeCount ?? root.usageBilledTextNodeCount,
      );
      if (!quoteId || !canvasId || !expectedRevision || !batchId || !baselineCost || !retakeCap) {
        return null;
      }

      const rawNodeId = quote.nodeId !== undefined ? readValidString(quote.nodeId, TV_SAFE_ID_RE) : undefined;
      const rawNodeIds = quote.nodeIds !== undefined ? readValidIdList(quote.nodeIds) : undefined;
      // Reject malformed nodeId / nodeIds cleanly.
      if (quote.nodeId !== undefined && !rawNodeId) return null;
      if (quote.nodeIds !== undefined && !rawNodeIds) return null;

      const pricedNodeIds = readValidIdList(quote.pricedNodeIds)
        ?? (rawNodeIds ? [...rawNodeIds] : rawNodeId ? [rawNodeId] : []);
      const pricedNodeLabels = readValidNodeLabels(quote.pricedNodeLabels);
      const totalCanvasNodeCount = readValidPositiveInt(quote.totalCanvasNodeCount);
      const remainingUnfinishedNodeCount = readValidNonNegativeInt(quote.remainingUnfinishedNodeCount);
      const activeNodeIds = readValidIdList(quote.activeNodeIds);
      const completedNodeIds = readValidIdList(quote.completedNodeIds);
      const overlapIds = new Set([...(activeNodeIds ?? []), ...(completedNodeIds ?? [])]);
      const allCovered =
        pricedNodeIds.length > 0
        && (activeNodeIds?.length ?? 0) > 0
        && pricedNodeIds.every((id) => overlapIds.has(id));
      const artifactMatch = findMatchingTvArtifact(canvasId, artifacts);
      const projectId =
        readValidString(root.projectId, TV_SAFE_ID_RE)
        ?? readValidString(quote.projectId, TV_SAFE_ID_RE)
        ?? inputProjectId
        ?? artifactMatch.projectId;
      const retakeCapPercent =
        typeof root.retakeCapPercent === 'number' && Number.isFinite(root.retakeCapPercent)
          ? root.retakeCapPercent
          : 20;
      const alreadyConfirmed = quote.confirmed === true || Boolean(confirmedQuoteIds?.has(quoteId));

      return {
        id: quoteId,
        quoteId,
        projectId,
        canvasId,
        expectedRevision,
        batchId,
        stage: (typeof quote.stage === 'string' && quote.stage.trim()) || inputStage,
        baselineCost,
        ...(baselineCostUsd !== undefined ? { baselineCostUsd } : {}),
        retakeCap,
        ...(retakeCapUsd !== undefined ? { retakeCapUsd } : {}),
        retakeCapPercent,
        ...(usageBilledTextNodeCount && usageBilledTextNodeCount > 0 ? { usageBilledTextNodeCount } : {}),
        ...(rawNodeId && !rawNodeIds ? { nodeId: rawNodeId } : {}),
        ...(rawNodeIds && rawNodeIds.length > 1 ? { nodeIds: rawNodeIds } : rawNodeIds?.length === 1 ? { nodeId: rawNodeIds[0] } : {}),
        pricedNodeIds,
        ...(pricedNodeLabels ? { pricedNodeLabels } : {}),
        ...(totalCanvasNodeCount !== undefined ? { totalCanvasNodeCount } : {}),
        ...(remainingUnfinishedNodeCount !== undefined ? { remainingUnfinishedNodeCount } : {}),
        ...(activeNodeIds?.length ? { activeNodeIds } : {}),
        ...(completedNodeIds?.length ? { completedNodeIds } : {}),
        ...(allCovered ? { allCovered: true } : {}),
        canConfirmInChat: Boolean(projectId) && !allCovered,
        alreadyExecutedInChat: alreadyConfirmed,
        canvasArtifactId: artifactMatch.artifactId,
        canvasWorkspaceId: artifactMatch.workspaceId,
      };
    }
    return null;
  } catch {
    // Continue to strict truncated fallback below.
  }

  // 2. Truncated outputPreview fallback (previewJson caps at 2,400 chars).
  // Require explicit tv + stage_produce + dryRun: true signals and respect suppression flags.
  if (
    extractClosedJsonString(rawOutput, 'studio') !== 'tv'
    || extractClosedJsonString(rawOutput, 'action') !== 'stage_produce'
    || !/"dryRun"\s*:\s*true\b/.test(rawOutput)
    || /"confirmationRequired"\s*:\s*false\b/.test(rawOutput)
    || /"alreadyCovered"\s*:\s*true\b/.test(rawOutput)
    || /"estimateOnly"\s*:\s*true\b/.test(rawOutput)
  ) {
    return null;
  }

  const quoteId = readValidString(extractClosedJsonString(rawOutput, 'quoteId'), TV_QUOTE_ID_RE);
  const canvasId = readValidString(extractClosedJsonString(rawOutput, 'canvasId'), TV_SAFE_ID_RE);
  const expectedRevision = readValidRevision(extractClosedJsonString(rawOutput, 'expectedRevision'));
  const batchId = readValidString(extractClosedJsonString(rawOutput, 'batchId'), TV_SAFE_ID_RE);
  const baselineCost = readValidString(extractClosedJsonString(rawOutput, 'baselineCost'), TV_NON_NEGATIVE_INT_RE);
  const baselineCostUsd = readValidNonNegativeNumber(extractClosedJsonNumber(rawOutput, 'baselineCostUsd'));
  const retakeCap = readValidString(extractClosedJsonString(rawOutput, 'retakeCap'), TV_NON_NEGATIVE_INT_RE);
  const retakeCapUsd = readValidNonNegativeNumber(extractClosedJsonNumber(rawOutput, 'retakeCapUsd'));
  const usageBilledTextNodeCount = readValidNonNegativeInt(extractClosedJsonNumber(rawOutput, 'usageBilledTextNodeCount'));
  if (!canvasId || !baselineCost) return null;

  const nodeIdsInfo = extractClosedJsonStringArray(rawOutput, 'nodeIds');
  const pricedInfo = extractClosedJsonStringArray(rawOutput, 'pricedNodeIds');
  const nodeIdRaw = extractClosedJsonString(rawOutput, 'nodeId');
  const nodeId = nodeIdRaw ? readValidString(nodeIdRaw, TV_SAFE_ID_RE) : undefined;
  const retakeCapPercent = extractClosedJsonNumber(rawOutput, 'retakeCapPercent') ?? 20;
  const totalCanvasNodeCount = readValidPositiveInt(extractClosedJsonNumber(rawOutput, 'totalCanvasNodeCount'));
  const remainingUnfinishedNodeCount = readValidNonNegativeInt(
    extractClosedJsonNumber(rawOutput, 'remainingUnfinishedNodeCount'),
  );

  // Fail closed if `nodeIds` appeared but was truncated (cannot reconstruct HMAC scope safely),
  // or if any mandatory strict confirm field is missing.
  const subsetTruncated = nodeIdsInfo.present && !nodeIdsInfo.closed;
  const artifactMatch = findMatchingTvArtifact(canvasId, artifacts);
  const projectId = inputProjectId ?? artifactMatch.projectId;
  const hasCompleteConfirmFields = Boolean(
    quoteId
    && expectedRevision
    && batchId
    && retakeCap
    && projectId
    && !subsetTruncated,
  );
  const parsedNodeIds = nodeIdsInfo.closed ? nodeIdsInfo.values : undefined;

  return {
    id: quoteId ?? `${canvasId}:${batchId ?? toolEvent.callId}`,
    quoteId: quoteId ?? '',
    projectId,
    canvasId,
    expectedRevision: expectedRevision ?? '',
    batchId: batchId ?? '',
    stage: inputStage,
    baselineCost,
    ...(baselineCostUsd !== undefined ? { baselineCostUsd } : {}),
    retakeCap: retakeCap ?? '0',
    ...(retakeCapUsd !== undefined ? { retakeCapUsd } : {}),
    retakeCapPercent,
    ...(usageBilledTextNodeCount && usageBilledTextNodeCount > 0 ? { usageBilledTextNodeCount } : {}),
    ...(nodeId && !parsedNodeIds ? { nodeId } : {}),
    ...(parsedNodeIds && parsedNodeIds.length > 1 ? { nodeIds: parsedNodeIds } : parsedNodeIds?.length === 1 ? { nodeId: parsedNodeIds[0] } : {}),
    pricedNodeIds: pricedInfo.closed && pricedInfo.values
      ? pricedInfo.values
      : parsedNodeIds ?? (nodeId ? [nodeId] : []),
    ...(totalCanvasNodeCount !== undefined ? { totalCanvasNodeCount } : {}),
    ...(remainingUnfinishedNodeCount !== undefined ? { remainingUnfinishedNodeCount } : {}),
    canConfirmInChat: hasCompleteConfirmFields,
    alreadyExecutedInChat: Boolean(quoteId && confirmedQuoteIds?.has(quoteId)),
    canvasArtifactId: artifactMatch.artifactId,
    canvasWorkspaceId: artifactMatch.workspaceId,
  };
}

/** Collects quoteIds that were already executed by a non-dryRun `stage_produce` call in the chat. */
export function collectExecutedTvQuoteIds(messages: readonly SuperAgentMessage[] | undefined): Set<string> {
  const executed = new Set<string>();
  if (!messages?.length) return executed;
  for (const message of messages) {
    const ev = message.toolEvent;
    if (!ev || ev.status !== 'completed') continue;
    const cleanTool = normalizeToolName(ev.tool);
    if (cleanTool !== 'opendesign_studio_action' && cleanTool !== 'stage_produce') continue;
    const raw = typeof ev.outputPreview === 'string' ? ev.outputPreview.trim() : '';
    if (!raw || !raw.includes('"stage_produce"') || raw.includes('"dryRun": true')) continue;
    try {
      const parsed = asRecord(JSON.parse(raw));
      if (parsed?.studio === 'tv' && parsed.action === 'stage_produce' && parsed.dryRun !== true) {
        const qid = readValidString(parsed.quoteId, TV_QUOTE_ID_RE);
        if (qid) executed.add(qid);
      }
    } catch {
      const qid = readValidString(extractClosedJsonString(raw, 'quoteId'), TV_QUOTE_ID_RE);
      if (qid && !/"dryRun"\s*:\s*true\b/.test(raw)) executed.add(qid);
    }
  }
  return executed;
}

/** Check a per-shot breakdown against the original signed quote. Never merge scopes or synthesize a price. */
function matchesEpisodeBreakdown([full, ...shots]: TvStageQuoteCardData[]): boolean {
  if (!full || full.nodeId || full.nodeIds || !full.canConfirmInChat || full.alreadyExecutedInChat ||
      shots.length < 2 || shots.length !== full.totalCanvasNodeCount || shots.length !== full.pricedNodeIds.length) return false;
  const remaining = new Set(full.pricedNodeIds);
  let total = 0n;
  for (const shot of shots) {
    if (!shot.canConfirmInChat || shot.alreadyExecutedInChat || shot.canvasWorkspaceId !== full.canvasWorkspaceId ||
        shot.projectId !== full.projectId || shot.canvasId !== full.canvasId || shot.expectedRevision !== full.expectedRevision ||
        shot.batchId !== full.batchId || shot.stage !== full.stage || shot.totalCanvasNodeCount !== full.totalCanvasNodeCount ||
        !shot.nodeId || !/^shot-[1-9]\d*$/.test(shot.nodeId) || shot.pricedNodeIds.length !== 1 ||
        shot.pricedNodeIds[0] !== shot.nodeId || !remaining.delete(shot.nodeId)) return false;
    total += BigInt(shot.baselineCost);
  }
  return total === BigInt(full.baselineCost);
}

/**
 * Builds a canonical deduplication scope key for a TV stage quote card.
 * Quotes covering distinct node subsets stay independent even when they share the
 * default `batchId` (`stage-default`), while re-quotes for the exact same scope
 * deduplicate to the latest revision.
 */
function buildTvQuoteScopeKey(card: TvStageQuoteCardData): string {
  const targetNodeIds = card.nodeIds?.length
    ? card.nodeIds
    : card.nodeId
      ? [card.nodeId]
      : card.pricedNodeIds;
  const canonicalNodes = [...new Set(targetNodeIds)].sort();
  const nodeScope = canonicalNodes.length > 0
    ? `nodes:${canonicalNodes.join(',')}`
    : card.canConfirmInChat
      ? 'full'
      : `quote:${card.id}`;
  return `${card.canvasId}:${card.batchId || card.id}:${nodeScope}`;
}

/**
 * Extracts deduplicated TV stage quote cards for a turn, keeping only the latest
 * revision per `(canvasId, batchId, canonical node scope)`.
 */
export function extractTurnTvStageQuotes(
  workItems: readonly SuperAgentMessage[],
  artifacts: readonly SuperAgentArtifact[] | undefined,
  executedQuoteIds: ReadonlySet<string>,
  user?: SuperAgentMessage,
): TvStageQuoteCardData[] {
  const byScope = new Map<string, TvStageQuoteCardData>();
  const estimates = new Map<string, { cost: string; costUsd?: number; ids: Set<string> }>();
  let breakdown: TvStageQuoteCardData[] = [];
  for (const item of workItems) {
    const parsed = parseTvStageQuoteFromToolEvent(item.toolEvent, artifacts, executedQuoteIds);
    if (!parsed) {
      // An estimate is context only. Never convert one into an actionable quote.
      const event = item.toolEvent;
      if (event?.status === 'completed' && event.outputPreview?.includes('"estimateOnly"')
        && ['opendesign_studio_action', 'stage_produce'].includes(normalizeToolName(event.tool))) {
        try {
          const result = asRecord(JSON.parse(event.outputPreview));
          const quote = asRecord(result?.quote);
          const cost = readValidString(quote?.baselineCost, TV_NON_NEGATIVE_INT_RE);
          const costUsd = readValidNonNegativeNumber(quote?.baselineCostUsd ?? result?.estimatedCostUsd);
          const ids = readValidIdList(quote?.pricedNodeIds);
          const project = extractProjectIdFromInput(event.inputPreview);
          if (result?.studio === 'tv' && result.action === 'stage_produce' && result.dryRun === true
            && result.estimateOnly === true && result.confirmationRequired === false && project
            && quote && !quote.nodeId && !quote.nodeIds && cost && ids && new Set(ids).size === quote.totalCanvasNodeCount) {
            estimates.set(JSON.stringify([project, quote.canvasId, quote.expectedRevision]), {
              cost,
              ...(costUsd !== undefined ? { costUsd } : {}),
              ids: new Set(ids),
            });
          }
        } catch { /* Clipped estimates are not reliable totals. */ }
      }
      if (item.toolEvent && ['opendesign_studio_action', 'stage_produce', 'adapt_drama'].includes(normalizeToolName(item.toolEvent.tool))) {
        breakdown = [];
      }
      continue;
    }
    const scopeKey = buildTvQuoteScopeKey(parsed);
    byScope.delete(scopeKey);
    byScope.set(scopeKey, parsed);
    if (!parsed.nodeId) breakdown = [parsed];
    else if (breakdown.length) breakdown.push(parsed);
  }
  const full = breakdown[0];
  if (full && matchesEpisodeBreakdown(breakdown) && requestsTvEpisodeEstimate(user, workItems, full)) {
    // Keep the single signed estimate only for its exact, verified breakdown.
    for (const shot of breakdown.slice(1)) byScope.delete(buildTvQuoteScopeKey(shot));
    const key = buildTvQuoteScopeKey(full);
    byScope.delete(key);
    byScope.set(key, full);
  }
  return [...byScope.values()].map(card => {
    const estimate = estimates.get(JSON.stringify([card.projectId, card.canvasId, card.expectedRevision]));
    return estimate && isPartialTvStageQuote(card) && estimate.ids.size === card.totalCanvasNodeCount
      && card.pricedNodeIds.length && card.pricedNodeIds.every(id => estimate.ids.has(id))
      && BigInt(estimate.cost) >= BigInt(card.baselineCost)
      ? {
          ...card,
          fullEstimate: estimate.cost,
          ...(estimate.costUsd !== undefined ? { fullEstimateUsd: estimate.costUsd } : {}),
        }
      : card;
  });
}

/**
 * Builds the exact `z.strictObject` payload accepted by
 * `POST /api/opentv/projects/:project/quote-confirmations/:quoteId/confirm`.
 */
export function buildTvQuoteConfirmRequestBody(card: TvStageQuoteCardData): TvQuoteConfirmRequestBody {
  const body: TvQuoteConfirmRequestBody = {
    canvasId: card.canvasId,
    expectedRevision: card.expectedRevision,
    batchId: card.batchId,
  };
  if (card.nodeIds && card.nodeIds.length > 1) {
    body.nodeIds = card.nodeIds;
  } else if (card.nodeId) {
    body.nodeId = card.nodeId;
  }
  return body;
}

export function resolveTvQuoteWorkspaceId(
  card: Pick<TvStageQuoteCardData, 'canvasWorkspaceId'>,
  accountWorkspaceId?: string | null,
): string | undefined {
  return readValidTvWorkspaceId(card.canvasWorkspaceId) ?? readValidTvWorkspaceId(accountWorkspaceId);
}

const confirmedTvQuoteKeys = new Set<string>();
const pendingTvQuoteStatusRequests = new Map<string, Promise<'confirmed' | 'unconfirmed' | 'unknown'>>();
const pendingTvCanvasLiveRequests = new Map<string, Promise<Record<string, unknown> | null>>();

function tvQuoteCacheKey(workspaceId: string, quoteId: string): string {
  return `${workspaceId}:${quoteId}`;
}

export function isTvQuoteConfirmedCached(quoteId: string, workspaceId?: string | null): boolean {
  const validWorkspaceId = readValidTvWorkspaceId(workspaceId);
  if (!validWorkspaceId || !TV_QUOTE_ID_RE.test(quoteId)) return false;
  return confirmedTvQuoteKeys.has(tvQuoteCacheKey(validWorkspaceId, quoteId));
}

export function resetTvQuoteConfirmationCacheForTest(): void {
  confirmedTvQuoteKeys.clear();
  pendingTvQuoteStatusRequests.clear();
  pendingTvCanvasLiveRequests.clear();
}

export type TvQuoteLiveCanvasInspection =
  | { kind: 'all_covered'; activeNodeIds: string[]; completedNodeIds: string[]; liveRevision?: string }
  | { kind: 'revision_stale'; activeNodeIds: string[]; completedNodeIds: string[]; liveRevision: string }
  | { kind: 'ready'; labels?: Record<string, string>; activeNodeIds: string[]; completedNodeIds: string[]; liveRevision?: string }
  | { kind: 'unknown' };

const BILLABLE_CANVAS_NODE_TYPES = new Set(['image', 'video', 'audio', 'text', 'script']);

function isBillableLiveNode(node: Record<string, unknown>): boolean {
  const data = asRecord(node.data);
  if (!data || typeof data.model !== 'string' || !data.model.trim()) return false;
  const rawKind = String(node.type ?? data.nodeType ?? '').trim().toLowerCase();
  return !rawKind || BILLABLE_CANVAS_NODE_TYPES.has(rawKind);
}

/**
 * Inspects the live TV canvas state for an unconfirmed quote card so historical or stale cards
 * immediately downgrade to `'all_covered'` (preventing double-billing, OPEND-8697) or
 * `'revision_stale'` (surfacing the 1-click Refresh quote recovery button, OPEND-8758).
 */
export async function inspectTvStageQuoteLiveState(
  card: Pick<TvStageQuoteCardData, 'projectId' | 'canvasId' | 'expectedRevision' | 'pricedNodeIds' | 'nodeId' | 'nodeIds'>,
  workspaceId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TvQuoteLiveCanvasInspection> {
  const validWorkspaceId = readValidTvWorkspaceId(workspaceId);
  if (!validWorkspaceId || !card.projectId || !card.canvasId) return { kind: 'unknown' };
  const cacheKey = `${validWorkspaceId}:${card.projectId}:${card.canvasId}`;
  const useSharedCache = fetchImpl === fetch;

  const loadCanvas = async (): Promise<Record<string, unknown> | null> => {
    try {
      const url = `/api/opentv/projects/${encodeURIComponent(card.projectId!)}/canvases/${encodeURIComponent(card.canvasId)}`;
      const res = await fetchImpl(apiPath(url), {
        method: 'GET',
        credentials: 'include',
        headers: { [TV_WORKSPACE_HEADER]: validWorkspaceId },
      });
      if (!res.ok) return null;
      return asRecord(await res.json().catch(() => null));
    } catch {
      return null;
    }
  };

  let canvasData: Record<string, unknown> | null;
  if (useSharedCache) {
    let inflight = pendingTvCanvasLiveRequests.get(cacheKey);
    if (!inflight) {
      inflight = loadCanvas().finally(() => {
        pendingTvCanvasLiveRequests.delete(cacheKey);
      });
      pendingTvCanvasLiveRequests.set(cacheKey, inflight);
    }
    canvasData = await inflight;
  } else {
    canvasData = await loadCanvas();
  }
  if (!canvasData) return { kind: 'unknown' };

  const liveRevision = readValidRevision(canvasData.revision);
  const graph = asRecord(canvasData.graph);
  const rawNodes = Array.isArray(graph?.nodes)
    ? graph.nodes
    : Array.isArray(canvasData.nodes)
      ? canvasData.nodes
      : [];
  const byId = new Map<string, Record<string, unknown>>();
  const billableIds: string[] = [];
  for (const item of rawNodes) {
    const rec = asRecord(item);
    const id = typeof rec?.id === 'string' && rec.id.trim() ? rec.id.trim() : '';
    if (!id || !rec) continue;
    byId.set(id, rec);
    if (isBillableLiveNode(rec)) billableIds.push(id);
  }

  const targetIds = card.pricedNodeIds.length > 0
    ? card.pricedNodeIds
    : card.nodeIds?.length
      ? card.nodeIds
      : card.nodeId
        ? [card.nodeId]
        : billableIds;

  const activeNodeIds: string[] = [];
  const completedNodeIds: string[] = [];
  let unfinishedCount = 0;
  let matchedCount = 0;
  for (const id of targetIds) {
    const node = byId.get(id);
    if (!node) continue;
    matchedCount += 1;
    const data = asRecord(node.data);
    const status = typeof data?.status === 'string' ? data.status.toLowerCase() : '';
    if (status === 'running' || status === 'queued') {
      activeNodeIds.push(id);
    } else if (
      data?.stale !== true
      && status !== 'error'
      && (
        status === 'completed'
        || status === 'done'
        || status === 'succeeded'
        || (Array.isArray(data?.outputAssets) && data.outputAssets.length > 0)
      )
    ) {
      completedNodeIds.push(id);
    } else {
      unfinishedCount += 1;
    }
  }

  if (matchedCount > 0 && matchedCount === targetIds.length && unfinishedCount === 0) {
    return { kind: 'all_covered', activeNodeIds, completedNodeIds, liveRevision };
  }
  if (card.expectedRevision && liveRevision && liveRevision !== card.expectedRevision) {
    return { kind: 'revision_stale', activeNodeIds, completedNodeIds, liveRevision };
  }
  const labels: Record<string, string> = {};
  if (liveRevision === card.expectedRevision) {
    for (const id of targetIds) {
      const label = asRecord(byId.get(id)?.data)?.label;
      if (typeof label === 'string' && label.trim() && label.trim() !== id) labels[id] = label.trim().slice(0, 80);
    }
  }
  return { kind: 'ready', activeNodeIds, completedNodeIds, liveRevision,
    ...(Object.keys(labels).length ? { labels } : {}) };
}

function getQuote(id: string, workspace: string, request: typeof fetch, signal?: AbortSignal) {
  return request(apiPath(`/api/opentv/quotes/${encodeURIComponent(id)}`), {
    method: 'GET', credentials: 'include', headers: { [TV_WORKSPACE_HEADER]: workspace },
    ...(signal ? { signal } : {}),
  });
}

// A refresh issues a new ID without editing the original chat message. Store a lookup
// reference only in this tab. Never restore a payable request from browser storage.
function receiptKey(workspace: string, card: TvStageQuoteCardData) {
  return `tv:receipt:${workspace}:${card.projectId}:${card.quoteId}`;
}

export function rememberTvQuoteRefresh(workspace: string, original: TvStageQuoteCardData, confirmed: TvStageQuoteCardData) {
  if (original.quoteId === confirmed.quoteId) return;
  const { quoteId, batchId, retakeCap, retakeCapUsd, remainingUnfinishedNodeCount, usageBilledTextNodeCount } = confirmed;
  try {
    writeStorage('session', receiptKey(workspace, original), JSON.stringify({
      quoteId,
      batchId,
      retakeCap,
      ...(retakeCapUsd !== undefined ? { retakeCapUsd } : {}),
      remainingUnfinishedNodeCount,
      ...(usageBilledTextNodeCount && usageBilledTextNodeCount > 0 ? { usageBilledTextNodeCount } : {}),
    }));
  } catch { /* A disabled storage area must not interrupt a successful confirmation. */ }
}

export async function readTvQuoteRefresh(workspace: string, original: TvStageQuoteCardData) {
  let ref: Record<string, unknown> | null;
  try {
    ref = asRecord(JSON.parse(readStorage('session', receiptKey(workspace, original)) ?? 'null'));
  } catch { return null; }
  const id = readValidString(ref?.quoteId, TV_QUOTE_ID_RE);
  if (!id || !ref || !readValidTvWorkspaceId(workspace)) return null;
  try {
    const response = await getQuote(id, workspace, fetch);
    const row = response.ok && asRecord(await response.json());
    if (!row || row.project_id !== original.projectId || row.quote_id !== id || row.batch_id !== ref.batchId) return 'unknown';
    const baselineCost = readValidString(row.baseline_cost, TV_NON_NEGATIVE_INT_RE);
    if (!baselineCost) return 'unknown';
    const baselineCostUsd = readValidNonNegativeNumber(row.baselineCostUsd);
    const retakeCapUsd = readValidNonNegativeNumber(row.retakeCapUsd ?? ref.retakeCapUsd);
    const usageBilledTextNodeCount = readValidNonNegativeInt(ref.usageBilledTextNodeCount);
    return {
      ...original,
      quoteId: id,
      baselineCost,
      baselineCostUsd,
      fullEstimate: undefined,
      fullEstimateUsd: undefined,
      remainingUnfinishedNodeCount: readValidNonNegativeInt(ref.remainingUnfinishedNodeCount),
      retakeCap: readValidString(row.retakeCap ?? ref.retakeCap, TV_NON_NEGATIVE_INT_RE) ?? '0',
      retakeCapUsd,
      ...(usageBilledTextNodeCount && usageBilledTextNodeCount > 0 ? { usageBilledTextNodeCount } : { usageBilledTextNodeCount: undefined }),
      alreadyExecutedInChat: true,
      canConfirmInChat: false,
    };
  } catch { return 'unknown'; }
}

/** Checks server-side quote confirmation status via `GET /api/opentv/quotes/:quoteId`. */
export async function fetchTvQuoteConfirmationStatus(
  quoteId: string,
  workspaceId: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<'confirmed' | 'unconfirmed' | 'unknown'> {
  const validWorkspaceId = readValidTvWorkspaceId(workspaceId);
  if (!TV_QUOTE_ID_RE.test(quoteId) || !validWorkspaceId) return 'unknown';

  const useSharedCache = fetchImpl === fetch;
  const cacheKey = tvQuoteCacheKey(validWorkspaceId, quoteId);
  if (useSharedCache) {
    if (confirmedTvQuoteKeys.has(cacheKey)) return 'confirmed';
    const existing = pendingTvQuoteStatusRequests.get(cacheKey);
    if (existing) return existing;
  }

  const runRequest = async (): Promise<'confirmed' | 'unconfirmed' | 'unknown'> => {
    try {
      const response = await getQuote(quoteId, validWorkspaceId, fetchImpl, useSharedCache ? undefined : signal);
      if (response.status === 200) {
        if (useSharedCache) confirmedTvQuoteKeys.add(cacheKey);
        return 'confirmed';
      }
      if (response.status === 404) return 'unconfirmed';
      return 'unknown';
    } catch {
      return 'unknown';
    }
  };

  if (!useSharedCache) return runRequest();
  const promise = runRequest().finally(() => {
    pendingTvQuoteStatusRequests.delete(cacheKey);
  });
  pendingTvQuoteStatusRequests.set(cacheKey, promise);
  return promise;
}

/** Confirms a TV stage quote card via the same-origin OpenTV API, immediately enqueueing canvas execution. */
export async function confirmTvStageQuote(
  card: TvStageQuoteCardData,
  workspaceId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TvQuoteConfirmResult> {
  if (!card.canConfirmInChat || !card.projectId || !TV_QUOTE_ID_RE.test(card.quoteId)) {
    return { ok: false, kind: 'generic', status: 400, message: 'Quote details are incomplete.' };
  }
  const validWorkspaceId = readValidTvWorkspaceId(workspaceId);
  if (!validWorkspaceId) {
    return { ok: false, kind: 'auth', status: 403, message: 'Workspace context is unavailable.' };
  }
  const url =
    `/api/opentv/projects/${encodeURIComponent(card.projectId)}`
    + `/quote-confirmations/${encodeURIComponent(card.quoteId)}/confirm`;
  try {
    const response = await fetchImpl(apiPath(url), {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        [TV_WORKSPACE_HEADER]: validWorkspaceId,
      },
      body: JSON.stringify(buildTvQuoteConfirmRequestBody(card)),
    });
    const text = await response.text().catch(() => '');
    let payload: Record<string, unknown> | null = null;
    if (text) {
      try {
        payload = asRecord(JSON.parse(text));
      } catch {
        payload = null;
      }
    }
    if (response.ok) {
      if (fetchImpl === fetch) {
        confirmedTvQuoteKeys.add(tvQuoteCacheKey(validWorkspaceId, card.quoteId));
      }
      const executedRunId = typeof payload?.executedRunId === 'string' ? payload.executedRunId : card.quoteId.slice(0, 64);
      return { ok: true, executedRunId };
    }
    const rawCode =
      (typeof payload?.code === 'string' && payload.code)
      || (typeof payload?.error === 'string' && payload.error)
      || '';
    const upperCode = rawCode.toUpperCase();
    const detail =
      (typeof payload?.message === 'string' && payload.message)
      || (typeof payload?.detail === 'string' && payload.detail)
      || rawCode
      || `HTTP ${response.status}`;

    if (response.status === 402 || upperCode.includes('INSUFFICIENT_BALANCE') || upperCode.includes('PAYMENT_REQUIRED')) {
      return { ok: false, kind: 'balance', status: response.status, code: rawCode || 'INSUFFICIENT_BALANCE', message: detail };
    }
    if (
      response.status === 409
      && (upperCode.includes('REVISION_CONFLICT') || upperCode.includes('QUOTE_CHANGED') || upperCode.includes('QUOTE_EXPIRED'))
    ) {
      return { ok: false, kind: 'expired_or_conflict', status: response.status, code: rawCode, message: detail };
    }
    if (response.status === 409 && upperCode.includes('BATCH_ALREADY_CONFIRMED')) {
      if (fetchImpl === fetch) {
        confirmedTvQuoteKeys.add(tvQuoteCacheKey(validWorkspaceId, card.quoteId));
      }
      return { ok: true, executedRunId: card.quoteId.slice(0, 64) };
    }
    if (upperCode === 'UNAVAILABLE_CLOUD_MODEL') {
      return { ok: false, kind: 'generic', status: response.status, code: rawCode || 'UNAVAILABLE_CLOUD_MODEL', message: detail };
    }
    if (response.status === 401 || response.status === 403 || upperCode.includes('SESSION')) {
      return { ok: false, kind: 'auth', status: response.status, code: rawCode || undefined, message: detail };
    }
    return { ok: false, kind: 'generic', status: response.status, code: rawCode || undefined, message: detail };
  } catch (err) {
    return {
      ok: false,
      kind: 'generic',
      status: 0,
      message: err instanceof Error ? err.message : 'Network error while confirming quote.',
    };
  }
}

/**
 * Refreshes a stale/conflicting TV stage quote card in-place against the live canvas revision
 * via `GET /api/opentv/projects/:project/canvases/:canvasId` +
 * `POST /api/opentv/projects/:project/quote-confirmations` (OPEND-8758).
 */
export async function refreshTvStageQuote(
  card: TvStageQuoteCardData,
  workspaceId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TvQuoteRefreshResult> {
  if (!card.projectId || !card.canvasId) {
    return { ok: false, kind: 'generic', status: 400, message: 'Quote project/canvas context is incomplete.' };
  }
  const validWorkspaceId = readValidTvWorkspaceId(workspaceId);
  if (!validWorkspaceId) {
    return { ok: false, kind: 'auth', status: 403, message: 'Workspace context is unavailable.' };
  }
  try {
    const canvasUrl = `/api/opentv/projects/${encodeURIComponent(card.projectId)}/canvases/${encodeURIComponent(card.canvasId)}`;
    const canvasRes = await fetchImpl(apiPath(canvasUrl), {
      method: 'GET',
      credentials: 'include',
      headers: { [TV_WORKSPACE_HEADER]: validWorkspaceId },
    });
    if (!canvasRes.ok) {
      const kind: TvQuoteConfirmErrorKind =
        canvasRes.status === 401 || canvasRes.status === 403 ? 'auth' : 'generic';
      return {
        ok: false,
        kind,
        status: canvasRes.status,
        message: `Could not read latest canvas revision (HTTP ${canvasRes.status}).`,
      };
    }
    const canvasData = asRecord(await canvasRes.json().catch(() => null));
    const latestRevision = readValidRevision(canvasData?.revision);
    if (!latestRevision) {
      return { ok: false, kind: 'generic', status: 500, message: 'Canvas revision is missing from server response.' };
    }

    const baseBatch = (card.batchId || 'stage').replace(/-r[a-z0-9]+$/i, '').slice(0, 96) || 'stage';
    const nextBatchId = `${baseBatch}-r${Date.now().toString(36)}`;
    const quoteBody: TvQuoteConfirmRequestBody = {
      canvasId: card.canvasId,
      expectedRevision: latestRevision,
      batchId: nextBatchId,
      ...(card.nodeIds && card.nodeIds.length > 1
        ? { nodeIds: card.nodeIds }
        : card.nodeId
          ? { nodeId: card.nodeId }
          : {}),
    };
    const quoteUrl = `/api/opentv/projects/${encodeURIComponent(card.projectId)}/quote-confirmations`;
    const quoteRes = await fetchImpl(apiPath(quoteUrl), {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        [TV_WORKSPACE_HEADER]: validWorkspaceId,
      },
      body: JSON.stringify(quoteBody),
    });
    const text = await quoteRes.text().catch(() => '');
    let payload: Record<string, unknown> | null = null;
    if (text) {
      try {
        payload = asRecord(JSON.parse(text));
      } catch {
        payload = null;
      }
    }
    if (!quoteRes.ok || !payload) {
      const rawCode =
        (typeof payload?.code === 'string' && payload.code)
        || (typeof payload?.error === 'string' && payload.error)
        || '';
      const detail =
        (typeof payload?.message === 'string' && payload.message)
        || (typeof payload?.detail === 'string' && payload.detail)
        || rawCode
        || `HTTP ${quoteRes.status}`;
      const upperCode = rawCode.toUpperCase();
      const kind: TvQuoteConfirmErrorKind =
        upperCode === 'UNAVAILABLE_CLOUD_MODEL'
          ? 'generic'
          : quoteRes.status === 401 || quoteRes.status === 403
            ? 'auth'
            : quoteRes.status === 402
              ? 'balance'
              : quoteRes.status === 409
                ? 'expired_or_conflict'
                : 'generic';
      return { ok: false, kind, status: quoteRes.status, code: rawCode || undefined, message: detail };
    }

    const quoteId = readValidString(payload.quoteId, TV_QUOTE_ID_RE);
    const baselineCost = readValidString(payload.baselineCost, TV_NON_NEGATIVE_INT_RE);
    const baselineCostUsd = readValidNonNegativeNumber(payload.baselineCostUsd);
    const retakeCap = readValidString(payload.retakeCap, TV_NON_NEGATIVE_INT_RE);
    const retakeCapUsd = readValidNonNegativeNumber(payload.retakeCapUsd);
    const usageBilledTextNodeCount = readValidNonNegativeInt(payload.usageBilledTextNodeCount);
    const expectedRevision = readValidRevision(payload.expectedRevision) ?? latestRevision;
    const batchId = readValidString(payload.batchId, TV_SAFE_ID_RE) ?? nextBatchId;
    if (!quoteId || !baselineCost || !retakeCap) {
      return { ok: false, kind: 'generic', status: 500, message: 'Refreshed quote payload was incomplete.' };
    }
    const rawNodeId = payload.nodeId !== undefined ? readValidString(payload.nodeId, TV_SAFE_ID_RE) : undefined;
    const rawNodeIds = payload.nodeIds !== undefined ? readValidIdList(payload.nodeIds) : undefined;
    const pricedNodeIds = readValidIdList(payload.pricedNodeIds)
      ?? (rawNodeIds ? [...rawNodeIds] : rawNodeId ? [rawNodeId] : card.pricedNodeIds);
    const pricedNodeLabels = readValidNodeLabels(payload.pricedNodeLabels) ?? card.pricedNodeLabels;
    const totalCanvasNodeCount = readValidPositiveInt(payload.totalCanvasNodeCount) ?? card.totalCanvasNodeCount;
    const remainingUnfinishedNodeCount = readValidNonNegativeInt(payload.remainingUnfinishedNodeCount);
    const activeNodeIds = readValidIdList(payload.activeNodeIds);
    const completedNodeIds = readValidIdList(payload.completedNodeIds);

    return {
      ok: true,
      card: {
        ...card,
        id: quoteId,
        quoteId,
        expectedRevision,
        batchId,
        fullEstimate: undefined,
        fullEstimateUsd: undefined,
        baselineCost,
        baselineCostUsd,
        retakeCap,
        retakeCapUsd,
        usageBilledTextNodeCount: usageBilledTextNodeCount && usageBilledTextNodeCount > 0 ? usageBilledTextNodeCount : undefined,
        ...(rawNodeId && !rawNodeIds ? { nodeId: rawNodeId, nodeIds: undefined } : {}),
        ...(rawNodeIds && rawNodeIds.length > 1
          ? { nodeIds: rawNodeIds, nodeId: undefined }
          : rawNodeIds?.length === 1
            ? { nodeId: rawNodeIds[0], nodeIds: undefined }
            : {}),
        pricedNodeIds,
        ...(pricedNodeLabels ? { pricedNodeLabels } : {}),
        ...(totalCanvasNodeCount !== undefined ? { totalCanvasNodeCount } : {}),
        ...(remainingUnfinishedNodeCount !== undefined ? { remainingUnfinishedNodeCount } : {}),
        activeNodeIds,
        completedNodeIds,
        allCovered: payload.alreadyCovered === true ? true : undefined,
        canConfirmInChat: payload.alreadyCovered === true ? false : true,
        alreadyExecutedInChat: false,
      },
    };
  } catch (err) {
    return {
      ok: false,
      kind: 'generic',
      status: 0,
      message: err instanceof Error ? err.message : 'Network error while refreshing quote.',
    };
  }
}
