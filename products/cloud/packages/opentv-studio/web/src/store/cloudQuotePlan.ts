import { TV_MAX_BATCH_COUNT, TV_QUOTE_MAX_NODES } from '../../../../../packages/opentv-contracts/quote-scope.ts';
import {
  findDownstreamNodeIds,
  getStaleNodeIds,
  isRenderableEditorNode,
} from '../../../../../packages/opentv-shared/canvas-graph.ts';
import type { CanvasDocument, CanvasNode, WorkflowJob } from '../../../../../packages/opentv-shared/types.ts';
import type { WorkflowScope } from '../../../../../packages/opentv-shared/workflow-scope.ts';
import { canvasBase } from './canvasBase.ts';
import { ApiError } from '../api/job-poll.ts';
import type { CloudQuoteBatch, CloudQuoteCard } from '../api/cloudJobs.ts';

/** Re-exported from packages/opentv-contracts/quote-scope.ts as the single source of truth. */
export const TV_CLOUD_QUOTE_MAX_NODES = TV_QUOTE_MAX_NODES;
export const TV_CLOUD_CREDITS_PER_USD = 10_000;

const USD_TWO_DECIMALS = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'negative',
});

/**
 * Format a USD amount strictly with two decimal places (`0` → `$0.00`, `18.166` → `$18.17`).
 * Positive amounts below half a cent read `<$0.01` so paid calls never appear free.
 */
export function formatUsdTwoDecimals(usd: number): string {
  if (!Number.isFinite(usd)) return '';
  if (usd > 0 && usd < 0.005) return `<${USD_TWO_DECIMALS.format(0.01)}`;
  return USD_TWO_DECIMALS.format(Object.is(usd, -0) ? 0 : usd);
}

/**
 * Convert raw cloud quote credits (`10,000 credits = $1`) to a two-decimal USD string.
 */
export function formatCloudCreditsAsUsd(raw: string | number): string {
  if (typeof raw === 'string' && raw.trim() === '') return '';
  const credits = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(credits) || credits < 0) return typeof raw === 'string' ? raw : '';
  return formatUsdTwoDecimals(credits / TV_CLOUD_CREDITS_PER_USD);
}

const GENERATABLE_QUOTED_NODE_TYPES = new Set(['video', 'image', 'audio', 'text', 'script']);

export function hasCloudPricedModel(node: Pick<CanvasNode, 'type' | 'data'>): boolean {
  if (typeof node.data?.model !== 'string' || node.data.model.trim().length === 0) return false;
  return GENERATABLE_QUOTED_NODE_TYPES.has(node.type);
}

// Mirror the inputs consumed by prepareMediaEstimateSpec and resolveAudioEstimateTextForGraph.
// Positions, signed URLs and unrelated nodes are not part of a node's quote.
export function dockPricingKey(canvas: CanvasDocument, node: CanvasNode) {
  const d = node.data;
  const speech = node.type === 'audio';
  const ownText = speech && [d.dialogueText, d.prompt, d.text].some(v => typeof v === 'string' && v.trim());
  const refs = (assets: typeof d.inputAssets) => assets?.map(a => [a.id, a.kind, a.role, a.durationSec]);
  const parents = new Map(canvas.nodes.map(n => [n.id, n]));
  const inputs = canvas.edges.flatMap<unknown[]>(edge => {
    if (edge.target !== node.id) return [];
    const source = parents.get(edge.source);
    if (!source) return [];
    const data = source.data;
    if (speech) {
      if (ownText || !['text', 'script', 'director'].includes(source.type)) return [];
      return [[source.id, source.type, data.outputText, data.prompt, data.scriptShots]];
    }
    if (!['image', 'stage3d', 'video', 'editor'].includes(source.type)) return [];
    return [[source.id, source.type, edge.sourceHandle, edge.targetHandle,
      refs(data.outputAssets), refs(data.inputAssets), data.durationSec]];
  });
  return JSON.stringify([
    node.type, d.model, d.mode, d.resolution, d.aspectRatio, d.durationSec ?? d.duration,
    d.generateAudio, d.batchCount, d.inputImages, d.inputVideoSeconds, refs(d.inputAssets),
    speech && [d.dialogueText, d.prompt, d.text], inputs,
  ]);
}

export function savedDockQuote(canvas: CanvasDocument, node: CanvasNode, key = dockPricingKey(canvas, node)) {
  const base = canvasBase(canvas);
  if (!canvas.revision || !base || !hasCloudPricedModel(node) || !canvas.nodes.includes(node)) return;
  if (base !== canvas) {
    const original = base.nodes.find(n => n.id === node.id);
    if (!original || dockPricingKey(base, original) !== key) return;
  }
  return { canvasId: canvas.id, expectedRevision: canvas.revision, nodeId: node.id };
}

export function cloudDockLabel(
  total: { saved: boolean; credits?: string; usd?: number },
  unitCredits: number | undefined,
  count: number,
  estimate: string,
  unitCostUsd?: number,
): string {
  if (total.saved) {
    if (typeof total.usd === 'number' && Number.isFinite(total.usd) && total.usd >= 0) {
      return formatUsdTwoDecimals(total.usd);
    }
    return total.credits === undefined ? '' : formatCloudCreditsAsUsd(total.credits);
  }
  if (typeof unitCostUsd === 'number' && Number.isFinite(unitCostUsd) && unitCostUsd >= 0) {
    return `${estimate} ${formatUsdTwoDecimals(unitCostUsd * count)}`;
  }
  return unitCredits === undefined ? '' : `${estimate} ${formatCloudCreditsAsUsd(unitCredits * count)}`;
}

function isCompletedAndFresh(node: CanvasNode, staleIds: ReadonlySet<string>): boolean {
  if (node.data.status !== 'completed' || node.data.stale === true || staleIds.has(node.id)) {
    return false;
  }
  if (node.type === 'text' || node.type === 'script') {
    return Boolean(
      node.data.outputText?.trim() ||
        (node.data.scriptShots && node.data.scriptShots.length > 0) ||
        (node.data.outputAssets && node.data.outputAssets.length > 0),
    );
  }
  return Boolean(node.data.outputAssets && node.data.outputAssets.length > 0);
}

export type CloudQuotePlan =
  | {
      kind: 'ready';
      nodeId?: string;
      nodeIds?: string[];
      targetIds: string[];
      skippedCompletedCount: number;
      skippedUnpricedCount: number;
    }
  | {
      kind: 'all_completed';
      allPricedIds: string[];
    }
  | {
      kind: 'too_many';
      count: number;
      max: number;
    }
  | {
      kind: 'empty';
      reason: 'no_runnable_nodes' | 'no_priced_nodes';
    };

export function resolveCloudQuoteScope(
  canvas: Pick<CanvasDocument, 'nodes' | 'edges'>,
  scope: WorkflowScope,
  options?: { rerunCompleted?: boolean },
): CloudQuotePlan {
  const byId = new Map<string, CanvasNode>();
  for (const node of canvas.nodes) byId.set(node.id, node);

  if ('nodeIds' in scope) {
    const uniqueNodes: CanvasNode[] = [];
    const seen = new Set<string>();
    for (const id of scope.nodeIds) {
      if (seen.has(id)) continue;
      const found = byId.get(id);
      if (found) {
        seen.add(id);
        uniqueNodes.push(found);
      }
    }
    if (uniqueNodes.length === 0) {
      return { kind: 'empty', reason: 'no_runnable_nodes' };
    }

    const runnable = uniqueNodes.filter(
      (node) => hasCloudPricedModel(node) || isRenderableEditorNode(canvas, node),
    );
    const skippedUnpricedCount = uniqueNodes.length - runnable.length;
    if (runnable.length === 0) {
      return { kind: 'empty', reason: 'no_runnable_nodes' };
    }
    if (runnable.length > TV_CLOUD_QUOTE_MAX_NODES) {
      return { kind: 'too_many', count: runnable.length, max: TV_CLOUD_QUOTE_MAX_NODES };
    }
    if (runnable.length === 1) {
      return {
        kind: 'ready',
        nodeId: runnable[0].id,
        targetIds: [runnable[0].id],
        skippedCompletedCount: 0,
        skippedUnpricedCount,
      };
    }
    return {
      kind: 'ready',
      nodeIds: runnable.map((n) => n.id),
      targetIds: runnable.map((n) => n.id),
      skippedCompletedCount: 0,
      skippedUnpricedCount,
    };
  }

  // Whole-canvas run: default to incremental unrun/stale priced nodes plus renderable editor nodes.
  const allPriced = canvas.nodes.filter(hasCloudPricedModel);
  const renderableEditors = canvas.nodes.filter((n) => isRenderableEditorNode(canvas, n));
  if (allPriced.length === 0) {
    if (renderableEditors.length === 0) {
      return { kind: 'empty', reason: 'no_runnable_nodes' };
    }
    if (renderableEditors.length > TV_CLOUD_QUOTE_MAX_NODES) {
      return { kind: 'too_many', count: renderableEditors.length, max: TV_CLOUD_QUOTE_MAX_NODES };
    }
    if (renderableEditors.length === 1) {
      return {
        kind: 'ready',
        nodeId: renderableEditors[0].id,
        targetIds: [renderableEditors[0].id],
        skippedCompletedCount: 0,
        skippedUnpricedCount: 0,
      };
    }
    return {
      kind: 'ready',
      nodeIds: renderableEditors.map((n) => n.id),
      targetIds: renderableEditors.map((n) => n.id),
      skippedCompletedCount: 0,
      skippedUnpricedCount: 0,
    };
  }

  if (options?.rerunCompleted) {
    if (allPriced.length > TV_CLOUD_QUOTE_MAX_NODES) {
      return { kind: 'too_many', count: allPriced.length, max: TV_CLOUD_QUOTE_MAX_NODES };
    }
    return {
      kind: 'ready',
      targetIds: [...allPriced, ...renderableEditors].map((n) => n.id),
      skippedCompletedCount: 0,
      skippedUnpricedCount: 0,
    };
  }

  const staleIds = new Set(getStaleNodeIds(canvas.nodes));
  const pendingPriced = allPriced.filter((node) => !isCompletedAndFresh(node, staleIds));
  const skippedCompletedCount = allPriced.length - pendingPriced.length;
  const downstreamOfPending = new Set(
    findDownstreamNodeIds(
      canvas.edges,
      pendingPriced.map((n) => n.id),
    ),
  );
  const pendingEditors = renderableEditors.filter(
    (editor) => !isCompletedAndFresh(editor, staleIds) || downstreamOfPending.has(editor.id),
  );

  if (pendingPriced.length === 0 && pendingEditors.length === 0) {
    return { kind: 'all_completed', allPricedIds: allPriced.map((n) => n.id) };
  }

  const combinedPending = [...pendingPriced, ...pendingEditors];
  if (combinedPending.length > TV_CLOUD_QUOTE_MAX_NODES) {
    return { kind: 'too_many', count: combinedPending.length, max: TV_CLOUD_QUOTE_MAX_NODES };
  }
  if (skippedCompletedCount === 0 && pendingEditors.length === renderableEditors.length) {
    // Full-canvas quote lets the backend queue all priced nodes and all renderable editor nodes automatically.
    return {
      kind: 'ready',
      targetIds: combinedPending.map((n) => n.id),
      skippedCompletedCount: 0,
      skippedUnpricedCount: 0,
    };
  }
  if (combinedPending.length === 1) {
    return {
      kind: 'ready',
      nodeId: combinedPending[0].id,
      targetIds: [combinedPending[0].id],
      skippedCompletedCount,
      skippedUnpricedCount: 0,
    };
  }
  return {
    kind: 'ready',
    nodeIds: combinedPending.map((n) => n.id),
    targetIds: combinedPending.map((n) => n.id),
    skippedCompletedCount,
    skippedUnpricedCount: 0,
  };
}

function shortModelName(model?: string): string {
  if (!model) return '';
  const cleaned = model.replace(/^opendesign:/, '').trim();
  const parts = cleaned.split('/');
  return parts[parts.length - 1] || cleaned;
}

const MAX_LISTED_NODES = 8;

export function formatCloudQuoteSummary(
  canvas: Pick<CanvasDocument, 'nodes'>,
  card: CloudQuoteCard,
  meta: {
    targetIds: string[];
    skippedCompletedCount: number;
    skippedUnpricedCount: number;
  },
  locale: string,
): string {
  const isZh = locale === 'zh-CN';
  const nodeById = new Map(canvas.nodes.map((n) => [n.id, n]));
  const baseIds =
    card.pricedNodeIds && card.pricedNodeIds.length > 0
      ? card.pricedNodeIds
      : card.nodeIds && card.nodeIds.length > 0
        ? card.nodeIds
        : card.nodeId
          ? [card.nodeId]
          : meta.targetIds;
  const baseSet = new Set(baseIds);
  const extraEditors = meta.targetIds.filter(
    (id) => !baseSet.has(id) && nodeById.get(id)?.type === 'editor',
  );
  const ids = extraEditors.length > 0 ? [...baseIds, ...extraEditors] : baseIds;

  const baselineUsdValue =
    typeof card.baselineCostUsd === 'number' && Number.isFinite(card.baselineCostUsd) && card.baselineCostUsd >= 0
      ? card.baselineCostUsd
      : Number(card.baselineCost) / TV_CLOUD_CREDITS_PER_USD;
  const retakeCapUsdValue =
    typeof card.retakeCapUsd === 'number' && Number.isFinite(card.retakeCapUsd) && card.retakeCapUsd >= 0
      ? card.retakeCapUsd
      : Number(card.retakeCap) / TV_CLOUD_CREDITS_PER_USD;
  const baselineUsd =
    typeof card.baselineCostUsd === 'number' && Number.isFinite(card.baselineCostUsd) && card.baselineCostUsd >= 0
      ? formatUsdTwoDecimals(card.baselineCostUsd)
      : formatCloudCreditsAsUsd(card.baselineCost);
  const retakeCapUsd =
    typeof card.retakeCapUsd === 'number' && Number.isFinite(card.retakeCapUsd) && card.retakeCapUsd >= 0
      ? formatUsdTwoDecimals(card.retakeCapUsd)
      : formatCloudCreditsAsUsd(card.retakeCap);
  const usageBilledTextCount =
    typeof card.usageBilledTextNodeCount === 'number'
    && Number.isSafeInteger(card.usageBilledTextNodeCount)
    && card.usageBilledTextNodeCount > 0
      ? card.usageBilledTextNodeCount
      : baselineUsdValue === 0
        && ids.length > 0
        && ids.every((id) => {
          const type = nodeById.get(id)?.type;
          return type === 'text' || type === 'script';
        })
        ? ids.length
        : 0;
  const isTokenBilledOnly = usageBilledTextCount > 0 && baselineUsdValue === 0;
  const hasMixedTokenBilledText = usageBilledTextCount > 0 && baselineUsdValue > 0;
  const lines: string[] = [];
  if (isZh) {
    lines.push(
      isTokenBilledOnly
        ? `本次将运行 ${ids.length} 个节点 · 按实际 token 用量计费`
        : `本次将运行 ${ids.length} 个节点 · 预计消耗 ${baselineUsd}`,
    );
    if (retakeCapUsdValue > 0) {
      lines.push(`重拍上限：${retakeCapUsd}`);
    }
    if (hasMixedTokenBilledText) {
      lines.push(`另含 ${usageBilledTextCount} 个文本节点，将按实际 token 用量单独计费`);
    }
    if (meta.skippedCompletedCount > 0) {
      lines.push(`已自动跳过 ${meta.skippedCompletedCount} 个已完成且未变更节点`);
    }
    if (meta.skippedUnpricedCount > 0) {
      lines.push(`已忽略 ${meta.skippedUnpricedCount} 个无需计费的参考/说明节点`);
    }
  } else {
    lines.push(
      isTokenBilledOnly
        ? `Running ${ids.length} node${ids.length === 1 ? '' : 's'} · Billed by actual token usage`
        : `Running ${ids.length} node${ids.length === 1 ? '' : 's'} · Estimated ${baselineUsd}`,
    );
    if (retakeCapUsdValue > 0) {
      lines.push(`Retake cap: ${retakeCapUsd}`);
    }
    if (hasMixedTokenBilledText) {
      lines.push(
        `Includes ${usageBilledTextCount} text node${usageBilledTextCount === 1 ? '' : 's'} billed separately by actual token usage`,
      );
    }
    if (meta.skippedCompletedCount > 0) {
      lines.push(`Skipped ${meta.skippedCompletedCount} completed unchanged node(s)`);
    }
    if (meta.skippedUnpricedCount > 0) {
      lines.push(`Ignored ${meta.skippedUnpricedCount} unpriced reference node(s)`);
    }
  }

  const previewNodes = ids.slice(0, MAX_LISTED_NODES).map((id) => {
    const node = nodeById.get(id);
    const label = (node?.data.label || id).trim();
    const model = shortModelName(node?.data.model);
    return model ? `• ${label} (${model})` : `• ${label}`;
  });
  if (previewNodes.length > 0) {
    lines.push('');
    lines.push(...previewNodes);
    if (ids.length > MAX_LISTED_NODES) {
      const rest = ids.length - MAX_LISTED_NODES;
      lines.push(isZh ? `… 以及其余 ${rest} 个节点` : `… and ${rest} more node(s)`);
    }
  }

  lines.push('');
  lines.push(isZh ? '确认后开始本批次生成。' : 'Confirm to start this batch.');
  return lines.join('\n');
}

function extractBodyDetail(body: unknown): { code?: string; detail?: string; requiredUsd?: number } {
  if (!body || typeof body !== 'object') return {};
  const record = body as Record<string, unknown>;
  const code =
    typeof record.error === 'string'
      ? record.error
      : typeof record.code === 'string'
        ? record.code
        : undefined;
  const detail =
    typeof record.detail === 'string'
      ? record.detail
      : typeof record.message === 'string'
        ? record.message
        : undefined;
  const billing = record.billing && typeof record.billing === 'object'
    ? (record.billing as Record<string, unknown>)
    : undefined;
  const rawRequired = record.requiredUsd ?? billing?.requiredUsd;
  const requiredUsd =
    typeof rawRequired === 'number' && Number.isFinite(rawRequired) && rawRequired > 0
      ? rawRequired
      : undefined;
  return { code, detail, requiredUsd };
}

export function formatCloudQuoteError(
  error: unknown,
  locale: string,
  fallback: { changed: string; failed: string },
): string {
  const isZh = locale === 'zh-CN';
  if (error instanceof ApiError) {
    const { code, detail, requiredUsd } = extractBodyDetail(error.body);
    if (error.status === 409) {
      if (code === 'BATCH_ALREADY_CONFIRMED') {
        return isZh ? '该批次已确认提交，请勿重复运行。' : 'This batch was already confirmed.';
      }
      if (code === 'QUOTE_EXPIRED') {
        return isZh ? '报价已过期，请重新发起运行获取最新报价。' : 'The quote expired. Request a new quote.';
      }
      return fallback.changed;
    }
    if (error.status === 402) {
      const amount = requiredUsd !== undefined ? formatUsdTwoDecimals(requiredUsd) : '';
      if (amount) {
        return isZh
          ? `可用余额不足（本次需 ${amount}），本次未提交生成，请充值后重试。`
          : `Insufficient balance (${amount} required). No generation was submitted.`;
      }
      return isZh
        ? '可用余额不足，本次未提交生成，请充值后重试。'
        : 'Insufficient balance. No generation was submitted.';
    }
    if (code?.toUpperCase() === 'UNAVAILABLE_CLOUD_MODEL') {
      return isZh
        ? '当前工作区暂无可用的云端生成模型，请检查套餐权益或联系管理员。'
        : 'No cloud generation models are currently available in this workspace. Check workspace plan entitlement or contact an administrator.';
    }
    if (error.status === 401 || error.status === 403) {
      return isZh
        ? '当前登录已失效或无操作权限，请重新登录后重试。'
        : 'Your session expired or lacks permission. Please sign in and retry.';
    }
    if (error.status === 429) {
      return isZh
        ? '当前并发请求较多，请稍后再试。'
        : 'Too many concurrent requests. Please wait a moment and retry.';
    }
    if (error.status === 502 || error.status === 503 || error.status === 504) {
      return isZh
        ? '云端报价服务暂时繁忙或超时，请缩小选中节点范围后重试。'
        : 'Cloud quote service timed out or is temporarily busy. Try running fewer nodes.';
    }
    const rawDetail = (detail || error.message || '').trim();
    if (rawDetail && !/^HTTP \d+$/.test(rawDetail)) {
      if (/missing data\.model/i.test(rawDetail)) {
        return isZh
          ? '所选节点中有未配置模型的节点，请先选择生成模型后再运行。'
          : 'One or more selected nodes are missing a configured model. Select a model and retry.';
      }
      if (/exceeding the maximum batch size|exceeds the \d+-node batch limit/i.test(rawDetail)) {
        return isZh
          ? `单次批量运行最多支持 ${TV_CLOUD_QUOTE_MAX_NODES} 个节点，请框选部分节点分批运行。`
          : `Cloud batch runs support up to ${TV_CLOUD_QUOTE_MAX_NODES} nodes at a time. Select a smaller subset.`;
      }
      if (/batchCount/i.test(rawDetail)) {
        return isZh
          ? `云端单节点生成数量仅支持 1–${TV_MAX_BATCH_COUNT}，请调整后重试。`
          : `Cloud quoting supports a batch count of 1–${TV_MAX_BATCH_COUNT} per node. Adjust and retry.`;
      }
    }
  }
  if (error instanceof Error && error.name === 'TimeoutError') {
    return isZh
      ? '云端报价请求超时，请框选部分节点分批运行。'
      : 'Cloud quote request timed out. Try selecting fewer nodes.';
  }
  return fallback.failed;
}

const DEFINITE_PRE_CHARGE_CONFIRM_STATUSES = new Set([400, 401, 402, 403, 404, 409, 422]);

/**
 * Returns true only when an HTTP error from `/quote-confirmations/:quoteId/confirm`
 * deterministically rejected the request before committing a new paid run (or reported
 * `409 BATCH_ALREADY_CONFIRMED`). Network drops, timeouts, 429s, and 5xx responses may
 * occur after the server committed the batch, so callers must never prompt a fresh retry.
 */
export function isDefinitePreChargeConfirmRejection(error: unknown): boolean {
  return error instanceof ApiError && DEFINITE_PRE_CHARGE_CONFIRM_STATUSES.has(error.status);
}

export interface CloudQuoteCopy {
  changed: string;
  failed: string;
  confirmUncertain: string;
  jobsRefreshFailed: string;
  noRunnableNodes: string;
  tooManyNodes: (count: number, max: number) => string;
  allCompletedConfirm: (count: number) => string;
}

export interface ExecuteCloudQuoteRunDeps {
  locale: string;
  copy: CloudQuoteCopy;
  signal: AbortSignal;
  getCanvas: () => CanvasDocument | undefined;
  getJobs: () => readonly WorkflowJob[];
  stillOnCanvas: (doc?: CanvasDocument) => boolean;
  hasUnsavedChanges: () => boolean;
  requestConfirmation: (message: string) => Promise<boolean>;
  pushToast: (message: string, tone: 'info' | 'success' | 'warning' | 'error') => void;
  applyOverrides?: (canvas: CanvasDocument, nodeId: string) => Promise<boolean>;
  prepareCanvas: (projectId: string, canvasId: string) => Promise<string | undefined>;
  refreshRemoteCanvas?: (projectId: string, canvasId: string, discard?: boolean) => void;
  quoteBatch: (
    projectId: string,
    batch: CloudQuoteBatch,
    signal: AbortSignal,
    approve: (card: CloudQuoteCard) => Promise<boolean>,
  ) => Promise<{ executedRunId: string } | undefined>;
  listJobs: (projectId: string) => Promise<WorkflowJob[]>;
  confirmCloudRun?: (runId: string) => void;
  updateJob: (job: WorkflowJob) => void;
  replaceJobsSnapshot?: (projectId: string, jobs: WorkflowJob[]) => void;
  createBatchId?: () => string;
}

export async function executeCloudQuoteRun(
  deps: ExecuteCloudQuoteRunDeps,
  scope: WorkflowScope,
): Promise<void> {
  const canvas = deps.getCanvas();
  if (!canvas || deps.signal.aborted) return;

  let plan = resolveCloudQuoteScope(canvas, scope);
  if (plan.kind === 'all_completed') {
    const confirmed = await deps.requestConfirmation(
      deps.copy.allCompletedConfirm(plan.allPricedIds.length),
    );
    if (!confirmed || deps.signal.aborted || !deps.stillOnCanvas(canvas)) return;
    const latestCanvas = deps.getCanvas();
    if (!latestCanvas || !deps.stillOnCanvas(latestCanvas)) return;
    plan = resolveCloudQuoteScope(latestCanvas, scope, { rerunCompleted: true });
  }
  if (plan.kind === 'too_many') {
    deps.pushToast(deps.copy.tooManyNodes(plan.count, plan.max), 'warning');
    return;
  }
  if (plan.kind === 'empty') {
    deps.pushToast(deps.copy.noRunnableNodes, 'warning');
    return;
  }
  if (plan.kind !== 'ready') return;

  const { projectId, id: canvasId } = canvas;
  const targetSet = new Set(plan.targetIds);
  const targetEditorIds = new Set(
    canvas.nodes.filter((n) => n.type === 'editor' && targetSet.has(n.id)).map((n) => n.id),
  );
  const active = () =>
    deps.getJobs().some((j) => {
      if (j.projectId !== projectId || j.canvasId !== canvasId || j.finishedAt) return false;
      if (!targetSet.size) return true;
      if (j.nodeId) return targetSet.has(j.nodeId);
      // Canvas-level jobs (no nodeId, e.g. stitch) only block targeted runs if this batch includes an editor node.
      return j.kind === 'stitch' && targetEditorIds.size > 0;
    });
  if (active()) return;

  let confirmDispatched = false;
  let run: { executedRunId: string } | undefined;
  try {
    if (plan.nodeId && deps.applyOverrides) {
      if (!(await deps.applyOverrides(canvas, plan.nodeId))) return;
    }
    const expectedRevision = await deps.prepareCanvas(projectId, canvasId);
    if (!expectedRevision || deps.signal.aborted) return;
    const current = deps.getCanvas();
    if (!current || !deps.stillOnCanvas(current)) return;
    const batch: CloudQuoteBatch = {
      canvasId,
      expectedRevision,
      batchId: deps.createBatchId ? deps.createBatchId() : crypto.randomUUID(),
      ...(plan.nodeId ? { nodeId: plan.nodeId } : {}),
      ...(plan.nodeIds ? { nodeIds: plan.nodeIds } : {}),
    };
    const readyPlan = plan;
    run = await deps.quoteBatch(projectId, batch, deps.signal, async (card) => {
      if (!deps.stillOnCanvas(current) || active()) return false;
      const summary = formatCloudQuoteSummary(
        current,
        card,
        {
          targetIds: readyPlan.targetIds,
          skippedCompletedCount: readyPlan.skippedCompletedCount,
          skippedUnpricedCount: readyPlan.skippedUnpricedCount,
        },
        deps.locale,
      );
      if (!(await deps.requestConfirmation(summary))) return false;
      if (!deps.stillOnCanvas(current) || active() || deps.hasUnsavedChanges()) {
        deps.pushToast(deps.copy.changed, 'warning');
        return false;
      }
      if (!deps.signal.aborted) {
        confirmDispatched = true;
      }
      return true;
    });
  } catch (error) {
    if (deps.signal.aborted) return;
    if (confirmDispatched && !isDefinitePreChargeConfirmRejection(error)) {
      try {
        const refreshed = await deps.listJobs(projectId);
        if (deps.replaceJobsSnapshot) {
          deps.replaceJobsSnapshot(projectId, refreshed);
        } else {
          for (const job of refreshed) {
            deps.updateJob(job);
          }
        }
      } catch {
        // fail-open: SSE or manual refresh can still reconcile job state
      }
      deps.pushToast(deps.copy.confirmUncertain, 'warning');
      return;
    }
    if (error instanceof ApiError && error.status === 409) {
      const { code } = extractBodyDetail(error.body);
      if (code !== 'BATCH_ALREADY_CONFIRMED' && code !== 'QUOTE_EXPIRED') {
        deps.refreshRemoteCanvas?.(projectId, canvasId, true);
      }
      deps.pushToast(
        formatCloudQuoteError(error, deps.locale, {
          changed: deps.copy.changed,
          failed: confirmDispatched ? deps.copy.confirmUncertain : deps.copy.failed,
        }),
        'warning',
      );
      return;
    }
    deps.pushToast(
      formatCloudQuoteError(error, deps.locale, {
        changed: deps.copy.changed,
        failed: confirmDispatched ? deps.copy.confirmUncertain : deps.copy.failed,
      }),
      'error',
    );
    return;
  }

  if (run && !deps.signal.aborted) {
    try {
      deps.confirmCloudRun?.(run.executedRunId);
      const refreshed = await deps.listJobs(projectId);
      if (deps.replaceJobsSnapshot) {
        deps.replaceJobsSnapshot(projectId, refreshed);
      } else {
        for (const job of refreshed) {
          deps.updateJob(job);
        }
      }
    } catch {
      // fail-open: run was already confirmed; surface check-Jobs guidance instead of a retryable quote failure
      if (!deps.signal.aborted) {
        deps.pushToast(deps.copy.jobsRefreshFailed, 'warning');
      }
    }
  }
}
