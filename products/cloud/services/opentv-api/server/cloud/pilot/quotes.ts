import { createHmac } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  SUBSET_SCOPE_PREFIX,
  TV_QUOTE_MAX_NODES,
  QuoteScopeValidationError,
  canonicalQuoteNodeScope as sharedCanonicalQuoteNodeScope,
  parseQuoteNodeScope as sharedParseQuoteNodeScope,
} from '../../../../../packages/opentv-contracts/quote-scope.ts';
import { creditsToUsd } from '../../../../../packages/opentv-contracts/quote-usd.ts';
import type { WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import type { CanvasEdge, CanvasNode } from '../../../../../packages/opentv-shared/types.ts';
import { digest, type Amr } from '../auth/amr.ts';
import { InvalidGraph, extractUpstreamPromptText, isRenderableEditorNode, isSpeechNode, orderKey, planSteps, type Step } from '../workers/gen/plan.ts';
import { advance, type Transport } from '../workers/gen/queue.ts';
import { checkTvProjectAccess, tvProjectWritableSql } from '../routes/projects/common.ts';
import { cookieHash, Denied, id, revision, router, sameSecret, transaction, verifyWriter } from './access.ts';
import {
  hasAvailableModelsForModality,
  summarizeCatalogModels,
  type CloudAvailableModelsSummary,
  type GuardedMediaModality,
} from './catalog-guard.ts';
import { graphSchema, normalizeCloudMediaModel, prepareMediaEstimateSpec, type CloudCatalogModelEntry, type Media, type PreparedMediaEstimateSpec } from './media.ts';
import { findCatalogModel } from './model-capabilities.ts';
import { resolveKnownLegacyTemplateModelSlug } from './template-models.ts';
import { normalizeBatchCount, priceNodesWithDedup } from './quote-pricing.ts';
import {
  applyConfirmedReferencesToSteps,
  buildConfirmedQuoteSnapshot,
  canonicalizeGraphInputs,
  collectReferencedAssetIds,
  loadProjectAssetDigests,
  loadQuoteProducedAssetIds,
  parseConfirmedQuoteSnapshot,
  verifyCanonicalCanvasUnchanged,
  verifyRetakeNodesParity,
  type ConfirmedQuoteSnapshot,
} from './quote-snapshot.ts';

export { SUBSET_SCOPE_PREFIX };

export const batch = z.strictObject({
  canvasId: id,
  expectedRevision: revision,
  batchId: id,
  nodeId: id.optional(),
  nodeIds: z.array(id).min(1).max(TV_QUOTE_MAX_NODES).optional(),
});
type Batch = z.infer<typeof batch>;
const retake = batch.extend({ requestId: id, targetNodeId: id });
const quotePath = '/projects/:project/quote-confirmations';

const GENERATABLE_QUOTED_NODE_TYPES = new Set(['video', 'image', 'audio', 'text', 'script']);
const NON_BILLABLE_QUOTED_NODE_TYPES = new Set(['editor', 'director', 'note', 'comment', 'group', 'stage3d']);

export function isStaticMediaAnchorNode(node: { type?: unknown; data?: Record<string, unknown> }): boolean {
  if (typeof node.data?.model === 'string' && node.data.model.trim().length > 0) return false;
  const rawKind = String(node.type ?? node.data?.nodeType ?? '').trim().toLowerCase();
  if (rawKind !== 'image' && rawKind !== 'video' && rawKind !== 'audio') return false;
  return Array.isArray(node.data?.outputAssets) && node.data.outputAssets.length > 0;
}

export function isNonBillableQuotedNode(node: { type?: unknown; data?: Record<string, unknown> }): boolean {
  const rawKind = String(node.type ?? node.data?.nodeType ?? '').trim().toLowerCase();
  return (rawKind.length > 0 && NON_BILLABLE_QUOTED_NODE_TYPES.has(rawKind)) || isStaticMediaAnchorNode(node);
}

export function hasPricedModel(node: { type?: unknown; data?: Record<string, unknown> }): boolean {
  if (typeof node.data?.model !== 'string' || node.data.model.trim().length === 0) return false;
  const rawKind = String(node.type ?? node.data?.nodeType ?? '').trim().toLowerCase();
  return !rawKind || GENERATABLE_QUOTED_NODE_TYPES.has(rawKind);
}

const EDITOR_MEDIA_ANCESTOR_KINDS = new Set(['image', 'video', 'audio']);

export function isCanvasNodeCompleted(node: { type?: unknown; data?: Record<string, unknown> }): boolean {
  const data = node.data;
  if (!data || data.stale === true) return false;
  if (data.status === 'running' || data.status === 'queued' || data.status === 'error') return false;
  if (data.status === 'completed') return true;
  if (Array.isArray(data.outputAssets) && data.outputAssets.length > 0) return true;
  return false;
}

/**
 * Classifies `selectedIds` into currently in-flight (`activeNodeIds`), already completed
 * non-stale (`completedNodeIds`), and still unfinished (`unfinishedNodeIds`) sets so
 * dry-run quotes can avoid double-billing overlap (OPEND-8697).
 */
export function classifyNodeOverlap<T extends { id: string; type?: unknown; data?: Record<string, unknown> }>(
  nodes: readonly T[],
  selectedIds: ReadonlySet<string>,
  activeJobNodeIds: ReadonlySet<string>,
): {
  activeNodeIds: string[];
  completedNodeIds: string[];
  unfinishedNodeIds: string[];
} {
  const activeNodeIds: string[] = [];
  const completedNodeIds: string[] = [];
  const unfinishedNodeIds: string[] = [];
  for (const node of nodes) {
    if (!selectedIds.has(node.id)) continue;
    const status = typeof node.data?.status === 'string' ? node.data.status : '';
    if (activeJobNodeIds.has(node.id) || status === 'running' || status === 'queued') {
      activeNodeIds.push(node.id);
    } else if (isCanvasNodeCompleted(node)) {
      completedNodeIds.push(node.id);
    } else {
      unfinishedNodeIds.push(node.id);
    }
  }
  return { activeNodeIds, completedNodeIds, unfinishedNodeIds };
}

/**
 * Counts billable media nodes on the canvas that are neither included in `quotedIds`
 * nor already completed / actively running / queued (OPEND-8762).
 */
export function countRemainingUnfinishedPricedNodes<
  T extends { id: string; type?: unknown; data?: Record<string, unknown> },
>(
  nodes: readonly T[],
  quotedIds: ReadonlySet<string>,
  activeJobNodeIds: ReadonlySet<string>,
): number {
  let remaining = 0;
  for (const node of nodes) {
    if (!hasPricedModel(node)) continue;
    if (quotedIds.has(node.id)) continue;
    const status = typeof node.data?.status === 'string' ? node.data.status : '';
    if (activeJobNodeIds.has(node.id) || status === 'running' || status === 'queued') continue;
    if (isCanvasNodeCompleted(node)) continue;
    remaining += 1;
  }
  return remaining;
}

export async function findActiveCanvasJobNodeIds(
  db: Pool,
  workspaceId: string,
  projectId: string,
  canvasId: string,
): Promise<Set<string>> {
  try {
    const res = await db.query<{ node_id: string }>(
      `SELECT DISTINCT j.node_id
       FROM tv_jobs j
       JOIN tv_dag_runs r ON r.workspace_id = j.workspace_id AND r.run_id = j.run_id
       WHERE r.workspace_id = $1 AND r.project_id = $2 AND r.canvas_id = $3
         AND j.status IN ('queued', 'running')`,
      [workspaceId, projectId, canvasId],
    );
    const out = new Set<string>();
    for (const row of res?.rows ?? []) {
      if (typeof row?.node_id === 'string' && row.node_id) out.add(row.node_id);
    }
    return out;
  } catch {
    return new Set<string>();
  }
}

/**
 * Finds renderable `editor` nodes whose upstream media dependencies are all either already
 * completed (non-stale) or included in `quotedNodeIds` (with at least one upstream media
 * dependency produced by this batch). Aligns final-stage `stage_produce` batches with
 * full-canvas runs so the final stitch runs automatically without a manual click (OPEND-8699).
 */
export function findAutoReadyEditorNodeIds(
  graph: { nodes: readonly CanvasNode[]; edges?: readonly CanvasEdge[] },
  quotedNodeIds: ReadonlySet<string>,
  renderableEditorIds: ReadonlySet<string>,
): string[] {
  if (renderableEditorIds.size === 0 || quotedNodeIds.size === 0) return [];
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, string[]>();
  for (const edge of graph.edges ?? []) {
    if (!edge?.source || !edge?.target) continue;
    const list = incoming.get(edge.target);
    if (list) list.push(edge.source);
    else incoming.set(edge.target, [edge.source]);
  }
  const autoReady: string[] = [];
  for (const editorId of renderableEditorIds) {
    if (quotedNodeIds.has(editorId)) continue;
    const visited = new Set<string>([editorId]);
    const queue = [...(incoming.get(editorId) ?? [])];
    const mediaAncestors: CanvasNode[] = [];
    while (queue.length > 0) {
      const currId = queue.shift()!;
      if (visited.has(currId)) continue;
      visited.add(currId);
      const currNode = byId.get(currId);
      if (!currNode) continue;
      const rawKind = String(currNode.type ?? (currNode.data as Record<string, unknown> | undefined)?.nodeType ?? '')
        .trim()
        .toLowerCase();
      if (EDITOR_MEDIA_ANCESTOR_KINDS.has(rawKind) && hasPricedModel(currNode)) {
        mediaAncestors.push(currNode);
      }
      for (const prev of incoming.get(currId) ?? []) {
        if (!visited.has(prev)) queue.push(prev);
      }
    }
    if (mediaAncestors.length === 0) continue;
    if (!mediaAncestors.some((n) => quotedNodeIds.has(n.id))) continue;
    if (mediaAncestors.every((n) => quotedNodeIds.has(n.id) || isCanvasNodeCompleted(n))) {
      autoReady.push(editorId);
    }
  }
  return autoReady;
}

export function canonicalQuoteNodeScope(
  nodeId: string | undefined,
  nodeIds: readonly string[] | undefined,
  allPricedIds: ReadonlySet<string> | readonly string[],
): string | undefined {
  try {
    return sharedCanonicalQuoteNodeScope(nodeId, nodeIds, allPricedIds);
  } catch (err) {
    if (err instanceof QuoteScopeValidationError) {
      throw new Denied(400, 'INVALID_BATCH', { detail: err.message });
    }
    throw err;
  }
}

export function parseQuoteNodeScope(scope: string | null | undefined): string[] | undefined {
  try {
    return sharedParseQuoteNodeScope(scope);
  } catch (err) {
    if (err instanceof QuoteScopeValidationError) {
      throw new Denied(400, 'INVALID_BATCH', { detail: err.message });
    }
    throw err;
  }
}

/**
 * Computes direct-and-transitive upstream parent dependencies among `selectedIds` over the full
 * original edge list. Intermediate unquoted or reference nodes (e.g. `A -> B -> C` where `B` is
 * unquoted) bridge `A` to `C` instead of severing execution order.
 */
export function computeTransitiveParents(
  edges: readonly Pick<CanvasEdge, 'source' | 'target'>[] | undefined,
  selectedIds: ReadonlySet<string>,
): Map<string, string[]> {
  const incoming = new Map<string, string[]>();
  for (const edge of edges ?? []) {
    if (!edge?.source || !edge?.target) continue;
    let list = incoming.get(edge.target);
    if (!list) {
      list = [];
      incoming.set(edge.target, list);
    }
    list.push(edge.source);
  }
  const parentsByNode = new Map<string, string[]>();
  for (const nodeId of selectedIds) {
    const found = new Set<string>();
    const visited = new Set<string>([nodeId]);
    const queue = [...(incoming.get(nodeId) ?? [])];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (visited.has(curr)) continue;
      visited.add(curr);
      if (selectedIds.has(curr)) {
        found.add(curr);
      } else {
        for (const prev of incoming.get(curr) ?? []) {
          if (!visited.has(prev)) queue.push(prev);
        }
      }
    }
    parentsByNode.set(nodeId, [...found]);
  }
  return parentsByNode;
}

/**
 * Plans execution steps for `quotedNodeIds` against the FULL original canvas graph so unpriced
 * reference media / director / editor nodes remain intact for prompt & dependency resolution,
 * and subset quotes preserve transitive `A -> B -> C` ordering.
 */
export function planQuotedSteps(
  graph: { nodes: CanvasNode[]; edges?: CanvasEdge[] },
  quotedNodeIds: ReadonlySet<string>,
  catalog: readonly CloudCatalogModelEntry[] = [],
): Step[] {
  if (!Array.isArray(graph?.nodes) || !Array.isArray(graph.edges ?? [])) {
    throw new InvalidGraph();
  }
  const nodeIds = new Set<string>();
  const incoming = new Map<string, string[]>();
  for (const node of graph.nodes) {
    if (typeof node?.id !== 'string' || !node.id || nodeIds.has(node.id) || !node.data) {
      throw new InvalidGraph();
    }
    nodeIds.add(node.id);
    incoming.set(node.id, []);
  }
  for (const edge of graph.edges ?? []) {
    if (!nodeIds.has(edge?.source) || !nodeIds.has(edge?.target)) {
      throw new InvalidGraph();
    }
    incoming.get(edge.target)!.push(edge.source);
  }

  // Verify the full graph is acyclic before computing transitive dependencies.
  const perm = new Set<string>();
  const temp = new Set<string>();
  const checkAcyclic = (curr: string) => {
    if (perm.has(curr)) return;
    if (temp.has(curr)) throw new InvalidGraph();
    temp.add(curr);
    for (const prev of incoming.get(curr) ?? []) checkAcyclic(prev);
    temp.delete(curr);
    perm.add(curr);
  };
  for (const curr of nodeIds) checkAcyclic(curr);

  const stepById = new Map<string, Step>();
  for (const node of graph.nodes) {
    if (!quotedNodeIds.has(node.id)) continue;
    const [step] = planSteps(graph, node.id, catalog);
    if (!step) throw new InvalidGraph();
    stepById.set(node.id, step);
  }
  if (stepById.size === 0) throw new InvalidGraph();

  const parentsByNode = computeTransitiveParents(graph.edges, quotedNodeIds);
  const ordered: Step[] = [];
  const emitted = new Set<string>();
  const visiting = new Set<string>();
  const emit = (curr: string) => {
    if (emitted.has(curr)) return;
    if (visiting.has(curr)) throw new InvalidGraph();
    visiting.add(curr);
    const parents = parentsByNode.get(curr) ?? [];
    for (const parent of parents) emit(parent);
    visiting.delete(curr);
    emitted.add(curr);
    const step = stepById.get(curr)!;
    ordered.push({ ...step, parents });
  };
  for (const node of graph.nodes) {
    if (stepById.has(node.id)) emit(node.id);
  }
  return ordered;
}

export function isNodeInQuoteScope(scope: string | null | undefined, targetNodeId: string): boolean {
  const ids = parseQuoteNodeScope(scope);
  if (!ids) return true;
  return ids.includes(targetNodeId);
}

// The deployed ledger has no separate batch, fingerprint or run columns.
// The quote key commits to the exact graph version, batch and priced node set.
// A batch's run ID excludes price and member so a second card cannot
// mint a new budget for the same inputs after a price or membership change.
export function fingerprint(
  project: string,
  input: Pick<Batch, 'canvasId' | 'expectedRevision' | 'batchId'> & { nodeId?: string },
  graphText: string,
) {
  return digest(
    JSON.stringify([project, input.canvasId, input.expectedRevision, input.batchId, input.nodeId ?? null, graphText]),
  );
}

interface ConfirmedQuote {
  node_id: string | null;
  batch_id: string | null;
  input_fingerprint: string | null;
  execution_id: string | null;
}

// A valid full batch has a null scope. Undefined always means an invalid confirmation.
export function confirmedQuoteScope(quote: ConfirmedQuote) {
  if (!quote.batch_id || !quote.input_fingerprint || (quote.execution_id !== null &&
      quote.execution_id !== quote.input_fingerprint)) return;
  if (quote.node_id === null) return null;
  if (!quote.node_id) return;
  try {
    return new Set(parseQuoteNodeScope(quote.node_id));
  } catch (error) {
    if (!(error instanceof Denied)) throw error;
  }
}

type QuoteGraph = { nodes: CanvasNode[]; edges?: CanvasEdge[]; aspectRatio?: string };

export function runnableQuoteNodes(graph: QuoteGraph, scope: ReadonlySet<string> | null) {
  const editors = new Set(graph.nodes.filter(n => isRenderableEditorNode(graph, n)).map(n => n.id));
  const allowed = new Set(graph.nodes.filter(n => (!scope || scope.has(n.id)) &&
    (hasPricedModel(n) || editors.has(n.id))).map(n => n.id));
  if (scope) {
    for (const id of findAutoReadyEditorNodeIds(graph, scope, editors)) allowed.add(id);
  }
  return { allowed, editors };
}

// Only new work requires the exact PostgreSQL snapshot used to price the confirmation.
export function confirmedQuoteGraph(
  project: string,
  canvasId: string,
  quote: ConfirmedQuote,
  canvas: { graph: string; revision: string },
  scope: ReadonlySet<string> | null,
) {
  const binding = { canvasId, expectedRevision: canvas.revision, batchId: quote.batch_id!, nodeId: quote.node_id ?? undefined };
  if (fingerprint(project, binding, canvas.graph) !== quote.input_fingerprint) return;
  const graph: QuoteGraph = JSON.parse(canvas.graph);
  if (!Array.isArray(graph?.nodes)) return;
  const { allowed, editors } = runnableQuoteNodes(graph, scope);
  if (scope && [...scope].some(id => !allowed.has(id))) return;
  return { graph, allowed, editors };
}

export function buildQuoteDisplayMetadata(
  allNodes: readonly { id: string; type?: string; data: Record<string, unknown> }[],
  selectedNodes: readonly { id: string; data: Record<string, unknown> }[],
): { pricedNodeLabels?: Record<string, string>; totalCanvasNodeCount: number } {
  const totalCanvasNodeCount = allNodes.filter((n) => hasPricedModel(n)).length;
  const labels: Record<string, string> = {};
  for (const node of selectedNodes) {
    const raw = typeof node.data?.label === 'string' ? node.data.label.trim() : '';
    if (raw && raw !== node.id) {
      labels[node.id] = raw.slice(0, 80);
    }
  }
  return {
    ...(Object.keys(labels).length > 0 ? { pricedNodeLabels: labels } : {}),
    totalCanvasNodeCount: Math.max(totalCanvasNodeCount, selectedNodes.length),
  };
}

const MEDIA_NODE_MODALITIES = new Set<GuardedMediaModality>(['image', 'video', 'audio']);

/**
 * Inspects unpriced media nodes against a workspace's live model catalog so `INVALID_BATCH`
 * never misleads agents into guessing hardcoded models like `nano-banana-3` or `happywan`
 * when no cloud models exist for the required modality in this workspace.
 */
export function inspectUnpricedNodesAgainstCatalog<
  T extends { id: string; type?: unknown; data?: Record<string, unknown> },
>(
  nodes: readonly T[],
  unpricedNodeIds: readonly string[],
  liveCatalog: readonly CloudCatalogModelEntry[] | undefined,
): {
  readonly availableModels?: CloudAvailableModelsSummary;
  readonly unavailableModalities: readonly GuardedMediaModality[];
  readonly availableHint?: string;
} {
  if (!liveCatalog || liveCatalog.length === 0) {
    return { unavailableModalities: [] };
  }
  const availableModels = summarizeCatalogModels(liveCatalog);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const neededModalities = new Set<GuardedMediaModality>();
  for (const nodeId of unpricedNodeIds) {
    const found = byId.get(nodeId);
    if (!found || isNonBillableQuotedNode(found)) continue;
    const rawKind = String(found.type ?? found.data?.nodeType ?? '').trim().toLowerCase();
    if (MEDIA_NODE_MODALITIES.has(rawKind as GuardedMediaModality)) {
      neededModalities.add(rawKind as GuardedMediaModality);
    }
  }
  const unavailableModalities: GuardedMediaModality[] = [];
  const availableParts: string[] = [];
  for (const modality of neededModalities) {
    if (!hasAvailableModelsForModality(modality, availableModels)) {
      unavailableModalities.push(modality);
    } else if (modality === 'image') {
      availableParts.push(`image=[${availableModels.image.slice(0, 8).join(', ')}]`);
    } else if (modality === 'video') {
      availableParts.push(`video=[${availableModels.video.slice(0, 8).join(', ')}]`);
    } else {
      const audioIds = [
        ...availableModels.audio.tts,
        ...availableModels.audio.music,
        ...availableModels.audio.sfx,
      ];
      availableParts.push(`audio=[${audioIds.slice(0, 8).join(', ')}]`);
    }
  }
  return {
    availableModels,
    unavailableModalities,
    ...(availableParts.length > 0 ? { availableHint: `Available workspace models: ${availableParts.join('; ')}.` } : {}),
  };
}

export function selectQuotedNodes<T extends { id: string; data: Record<string, unknown> }>(
  nodes: readonly T[],
  nodeScope?: string,
  renderableEditorIds?: ReadonlySet<string>,
): T[] {
  const scopedIds = parseQuoteNodeScope(nodeScope);
  if (scopedIds) {
    if (!scopedIds.length || scopedIds.length > TV_QUOTE_MAX_NODES) {
      throw new Denied(400, 'INVALID_BATCH', {
        detail: `INVALID_BATCH: Requested node subset is empty or exceeds the ${TV_QUOTE_MAX_NODES}-node batch limit. Select fewer nodes via nodeIds or run in batches.`,
      });
    }
    const byId = new Map<string, T>();
    for (const item of nodes) {
      if (byId.has(item.id)) {
        throw new Denied(400, 'INVALID_BATCH', {
          detail: `INVALID_BATCH: Duplicate node ID "${item.id}" found on canvas.`,
        });
      }
      byId.set(item.id, item);
    }
    const missingNodeIds: string[] = [];
    const unpricedNodeIds: string[] = [];
    const targetSet = new Set(scopedIds);
    for (const requestedId of scopedIds) {
      const found = byId.get(requestedId);
      if (!found) {
        missingNodeIds.push(requestedId);
      } else if (!hasPricedModel(found) && !renderableEditorIds?.has(requestedId)) {
        unpricedNodeIds.push(requestedId);
      }
    }
    if (missingNodeIds.length > 0 || unpricedNodeIds.length > 0) {
      const reasons: string[] = [];
      if (missingNodeIds.length > 0) {
        reasons.push(`node(s) not found on canvas: ${missingNodeIds.join(', ')}`);
      }
      if (unpricedNodeIds.length > 0) {
        reasons.push(
          `node(s) missing data.model: ${unpricedNodeIds.join(', ')} (configure an available cloud model ID from this workspace's model catalog on data.model)`,
        );
      }
      throw new Denied(400, 'INVALID_BATCH', {
        detail: `INVALID_BATCH: ${reasons.join('; ')}.`,
        ...(missingNodeIds.length ? { missingNodeIds } : {}),
        ...(unpricedNodeIds.length ? { unpricedNodeIds } : {}),
      });
    }
    return nodes.filter((n) => targetSet.has(n.id));
  }

  const selected = nodes.filter((n) => hasPricedModel(n));
  if (!selected.length || selected.length > TV_QUOTE_MAX_NODES || new Set(selected.map((n) => n.id)).size !== selected.length) {
    const unpricedNodeIds = nodes.filter((n) => !hasPricedModel(n)).map((n) => n.id);
    const detail =
      nodes.length === 0
        ? 'INVALID_BATCH: Canvas has no nodes. Author priced image/video/audio nodes with data.model first.'
        : selected.length === 0
          ? `INVALID_BATCH: No priced nodes have data.model configured (unpriced nodes: ${unpricedNodeIds.slice(0, 12).join(', ')}). Configure data.model on each image/video/audio node first.`
          : selected.length > TV_QUOTE_MAX_NODES
            ? `INVALID_BATCH: Canvas has ${selected.length} priced nodes, exceeding the maximum batch size of ${TV_QUOTE_MAX_NODES}. Quote a subset via nodeIds.`
            : 'INVALID_BATCH: Duplicate node IDs found in canvas batch.';
    throw new Denied(400, 'INVALID_BATCH', {
      detail,
      ...(selected.length === 0 && unpricedNodeIds.length ? { unpricedNodeIds } : {}),
    });
  }
  return selected;
}

/**
 * Resolves explicit `nodeId` / `nodeIds` against canvas nodes, filtering out
 * non-billable structural/local nodes (e.g. `editor`, `director`, `note`) when
 * mixed with priced media nodes so subset quotes match full-canvas quoting
 * semantics while still rejecting missing IDs and unconfigured media nodes.
 */
export function resolveQuoteBatchSelection<T extends { id: string; type?: unknown; data: Record<string, unknown> }>(
  nodes: readonly T[],
  input: { nodeId?: string; nodeIds?: readonly string[] },
): {
  nodeScope: string | undefined;
  selected: T[];
  skippedNonBillableIds: string[];
} {
  const allPricedIds = new Set(nodes.filter(hasPricedModel).map((n) => n.id));
  if (input.nodeId !== undefined && input.nodeIds !== undefined) {
    // Delegate conflict error to the canonical scope validator.
    canonicalQuoteNodeScope(input.nodeId, input.nodeIds, allPricedIds);
  }
  const hasExplicit = input.nodeId !== undefined || input.nodeIds !== undefined;
  if (!hasExplicit) {
    const nodeScope = canonicalQuoteNodeScope(undefined, undefined, allPricedIds);
    return { nodeScope, selected: selectQuotedNodes(nodes, nodeScope), skippedNonBillableIds: [] };
  }

  const byId = new Map<string, T>();
  for (const item of nodes) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }

  const rawIds = input.nodeIds !== undefined ? [...input.nodeIds] : [input.nodeId!];
  const remainingIds: string[] = [];
  const skippedNonBillableIds: string[] = [];
  for (const requestedId of rawIds) {
    const found = byId.get(requestedId);
    if (found && isNonBillableQuotedNode(found)) {
      if (!skippedNonBillableIds.includes(requestedId)) {
        skippedNonBillableIds.push(requestedId);
      }
    } else {
      remainingIds.push(requestedId);
    }
  }

  if (remainingIds.length === 0 && skippedNonBillableIds.length > 0) {
    throw new Denied(400, 'INVALID_BATCH', {
      detail: `INVALID_BATCH: node(s) ${skippedNonBillableIds.join(', ')} are non-billable structural/editor or already-bound static asset nodes and do not require a media quote (omit them from nodeIds or run stitch directly).`,
      unpricedNodeIds: skippedNonBillableIds,
    });
  }

  const effectiveNodeId = input.nodeIds === undefined ? remainingIds[0] : undefined;
  const effectiveNodeIds = input.nodeIds !== undefined ? remainingIds : undefined;
  const nodeScope = canonicalQuoteNodeScope(effectiveNodeId, effectiveNodeIds, allPricedIds);
  const selected = selectQuotedNodes(nodes, nodeScope);
  return { nodeScope, selected, skippedNonBillableIds };
}

export function signQuoteCard(
  secret: string,
  actor: Pick<WorkspaceActor, 'workspaceId' | 'memberId'>,
  inputFingerprint: string,
  costs: ReadonlyMap<string, bigint>,
): string {
  return createHmac('sha256', secret)
    .update(
      JSON.stringify([
        'quote-v1',
        actor.workspaceId,
        actor.memberId,
        inputFingerprint,
        [...costs].map(([key, v]) => [key, String(v)]),
      ]),
    )
    .digest('hex');
}

export type QuoteMediaEstimator = Pick<Media, 'estimate'> &
  Partial<Pick<Media, 'prepareEstimate' | 'estimateUnit' | 'catalog'>>;

/**
 * Resolves upstream text/script/director prompt content for audio nodes that do not
 * carry their own inline `dialogueText`/`prompt`/`text`. Shared between quote preview
 * (`routes/internal.ts`) and quote confirm (`pilot/quotes.ts`) so both compute identical
 * TTS unit prices and HMAC quote IDs (OPEND-8758).
 */
export function resolveAudioEstimateTextForGraph(
  graph: {
    nodes: readonly { id: string; type?: string; data?: Record<string, unknown> }[];
    edges?: readonly { source?: string; target?: string }[];
  },
  item: { id: string; type?: string; data?: Record<string, unknown> },
): string | undefined {
  const rawKind = String(item.type ?? item.data?.nodeType ?? '').trim().toLowerCase();
  if (rawKind !== 'audio') return undefined;
  const own = [item.data?.dialogueText, item.data?.prompt, item.data?.text]
    .find((v): v is string => typeof v === 'string' && v.trim().length > 0);
  if (own) return undefined;
  const graphNodesById = new Map(graph.nodes.map((n) => [n.id, n]));
  const parts: string[] = [];
  for (const edge of graph.edges ?? []) {
    if (edge?.target !== item.id || !edge.source) continue;
    const src = graphNodesById.get(edge.source);
    if (!src) continue;
    const srcKind = String(src.type ?? (src.data as Record<string, unknown> | undefined)?.nodeType ?? '').trim().toLowerCase();
    if (srcKind !== 'text' && srcKind !== 'script' && srcKind !== 'director') continue;
    const text = extractUpstreamPromptText((src.data ?? {}) as Record<string, unknown>);
    if (text) parts.push(text);
  }
  return parts.length > 0 ? parts.join('\n') : undefined;
}

/**
 * Single source of truth for pricing a selected batch of canvas nodes using AMR `Media`.
 * Used identically by both `POST /api/internal/opentv/projects/:id/quotes/preview` and
 * `POST /api/opentv/projects/:id/quote-confirmations/:quote/confirm` so preview and confirm
 * never drift on legacy template model mapping, upstream TTS text, or live catalog retries
 * (OPEND-8758).
 */
/**
 * Shared predicate for whether a canvas node requires live AMR catalog metadata
 * (image/video/audio capabilities, defaults, or voices) during quote pricing and
 * post-confirm verification. Centralizing this keeps preview, confirm, retake,
 * `runs.ts`, and interactive generation in lockstep, including typeless priced nodes.
 */
export function nodeNeedsMediaCatalog(
  item: { type?: string; data?: Record<string, unknown> },
): boolean {
  if (isSpeechNode(item as CanvasNode)) return true;
  const kind = String(item.type ?? item.data?.nodeType ?? '').trim().toLowerCase();
  if (kind === 'image' || kind === 'video' || kind === 'audio') return true;
  return kind === '' && hasPricedModel(item);
}

export async function priceSelectedCanvasNodes<
  T extends { id: string; type?: string; data: Record<string, unknown> },
>(
  graph: {
    nodes: readonly { id: string; type?: string; data?: Record<string, unknown> }[];
    edges?: readonly { source?: string; target?: string }[];
  },
  rawSelected: readonly T[],
  media: QuoteMediaEstimator,
  actor: WorkspaceActor,
  options?: { catalog?: readonly CloudCatalogModelEntry[] },
): Promise<{
  costs: Map<string, bigint>;
  unitCosts: Map<string, bigint>;
  baseline: bigint;
  pricedSelected: T[];
  specs: Map<string, PreparedMediaEstimateSpec>;
  catalog?: CloudCatalogModelEntry[];
}> {
  const needsLegacyResolution = rawSelected.some(
    (item) => typeof item.data?.model === 'string' && resolveKnownLegacyTemplateModelSlug(item.data.model) !== undefined,
  );
  // Load live catalog upfront whenever billable media nodes are present so quote preview,
  // confirmation snapshots, retakes, and `/models/estimate` resolve identical catalog defaults
  // (e.g. defaultResolution / defaultDuration / capabilities.audio) instead of pricing against
  // un-cataloged fallbacks during quote preview and failing parity checks with 409 QUOTE_CHANGED.
  const needsMediaCatalog = needsLegacyResolution || rawSelected.some(nodeNeedsMediaCatalog);
  let liveCatalog: CloudCatalogModelEntry[] | undefined = options?.catalog ? [...options.catalog] : undefined;
  let catalogLoaded = options?.catalog !== undefined;
  let catalogAttempts = options?.catalog !== undefined ? 1 : 0;
  let catalogInFlight: Promise<CloudCatalogModelEntry[] | undefined> | undefined;
  const loadLiveCatalog = async (): Promise<CloudCatalogModelEntry[] | undefined> => {
    if (catalogLoaded) return liveCatalog;
    if (catalogInFlight) return catalogInFlight;
    // Allow one retry after a failed upfront load (e.g. transient catalog hiccup recovered
    // by the time estimateUnit catches a validation error) while bounding total calls to 2.
    if (catalogAttempts >= 2) return liveCatalog;
    catalogAttempts += 1;
    if (typeof media.catalog === 'function') {
      catalogInFlight = media.catalog(actor)
        .then((loaded) => {
          liveCatalog = loaded;
          catalogLoaded = true;
          return loaded;
        })
        .catch(() => undefined)
        .finally(() => {
          catalogInFlight = undefined;
        });
      return catalogInFlight;
    }
    catalogLoaded = true;
    return liveCatalog;
  };
  if (needsMediaCatalog && !catalogLoaded) {
    await loadLiveCatalog();
  }
  const pricedSelected = needsLegacyResolution
    ? rawSelected.map((item) => {
        if (typeof item.data?.model !== 'string') return item;
        const mapped = resolveKnownLegacyTemplateModelSlug(item.data.model, liveCatalog);
        return mapped ? { ...item, data: { ...item.data, model: `opendesign:${mapped}` } } : item;
      })
    : [...rawSelected];
  const catalogForNode = (item: { type?: string; data?: Record<string, unknown> }) => {
    const rawModel = typeof item.data?.model === 'string' ? item.data.model : '';
    if (!rawModel || !liveCatalog?.length) return undefined;
    const bare = normalizeCloudMediaModel(rawModel);
    const rawKind = String(item.type ?? item.data?.nodeType ?? '').trim().toLowerCase();
    const mod = rawKind === 'image' || rawKind === 'video' || rawKind === 'audio' ? rawKind : undefined;
    return findCatalogModel(liveCatalog, bare, mod);
  };
  const specs = new Map<string, PreparedMediaEstimateSpec>();
  const pricing = await priceNodesWithDedup(pricedSelected, {
    getCacheKey: (item) => {
      const upstreamText = resolveAudioEstimateTextForGraph(graph, item);
      const payload = {
        ...item.data,
        ...(item.type ? { nodeType: item.type } : {}),
        ...(upstreamText ? { prompt: upstreamText } : {}),
      };
      const catalogEntry = catalogForNode(item);
      const prepared =
        typeof media.prepareEstimate === 'function'
          ? media.prepareEstimate(payload, catalogEntry)
          : prepareMediaEstimateSpec(payload, process.env, catalogEntry);
      specs.set(item.id, prepared);
      return {
        key: prepared.cacheKey,
        batchCount: prepared.batchCount,
        zeroCost: prepared.modality === 'text',
      };
    },
    estimateUnit: async (item) => {
      const upstreamText = resolveAudioEstimateTextForGraph(graph, item);
      const unitPayload = {
        ...item.data,
        ...(item.type ? { nodeType: item.type } : {}),
        ...(upstreamText ? { prompt: upstreamText } : {}),
        batchCount: 1,
      };
      const callEstimate = (entry?: CloudCatalogModelEntry) =>
        typeof media.estimateUnit === 'function'
          ? media.estimateUnit(actor, unitPayload, entry)
          : media.estimate(actor, unitPayload, entry);
      const initialEntry = catalogForNode(item);
      try {
        return await callEstimate(initialEntry);
      } catch (err) {
        if (
          !initialEntry &&
          typeof media.catalog === 'function' &&
          err instanceof Denied &&
          err.status !== 402 &&
          err.status !== 403
        ) {
          await loadLiveCatalog();
          const resolvedEntry = catalogForNode(item);
          if (resolvedEntry?.capabilities) {
            const refreshedSpec =
              typeof media.prepareEstimate === 'function'
                ? media.prepareEstimate(
                    { ...item.data, ...(item.type ? { nodeType: item.type } : {}), ...(upstreamText ? { prompt: upstreamText } : {}) },
                    resolvedEntry,
                  )
                : prepareMediaEstimateSpec(
                    { ...item.data, ...(item.type ? { nodeType: item.type } : {}), ...(upstreamText ? { prompt: upstreamText } : {}) },
                    process.env,
                    resolvedEntry,
                  );
            specs.set(item.id, refreshedSpec);
            return await callEstimate(resolvedEntry);
          }
        }
        throw err;
      }
    },
  });
  return { ...pricing, pricedSelected, specs, catalog: liveCatalog };
}

export interface DeferredQuoteMedia {
  catalog?: QuoteMediaEstimator['catalog'];
  estimate?: QuoteMediaEstimator['estimate'];
  estimateUnit?: QuoteMediaEstimator['estimateUnit'];
  prepareEstimate?: QuoteMediaEstimator['prepareEstimate'];
}

export interface DeferredQuoteVerification {
  catalog?: readonly CloudCatalogModelEntry[];
  unitCosts?: ReadonlyMap<string, bigint>;
  specs?: ReadonlyMap<string, PreparedMediaEstimateSpec>;
}

export async function resolveDeferredQuoteVerification(
  graph: {
    nodes: readonly { id: string; type?: string; data?: Record<string, unknown> }[];
    edges?: readonly { source?: string; target?: string }[];
  },
  pricedNodes: readonly CanvasNode[],
  media: DeferredQuoteMedia | undefined,
  actor: WorkspaceActor,
  options: { needsCatalog: boolean; needsPricing: boolean },
): Promise<DeferredQuoteVerification> {
  const catalog = options.needsCatalog && typeof media?.catalog === 'function'
    ? await media.catalog(actor)
    : [];
  let unitCosts: ReadonlyMap<string, bigint> | undefined;
  let specs: ReadonlyMap<string, PreparedMediaEstimateSpec> | undefined;
  if (options.needsPricing && media && (typeof media.estimate === 'function' || typeof media.estimateUnit === 'function')) {
    const estimator: QuoteMediaEstimator = {
      estimate: media.estimate ?? media.estimateUnit!,
      ...(media.estimateUnit ? { estimateUnit: media.estimateUnit } : {}),
      ...(media.prepareEstimate ? { prepareEstimate: media.prepareEstimate } : {}),
      ...(media.catalog ? { catalog: media.catalog } : {}),
    };
    const livePricing = await priceSelectedCanvasNodes(
      graph,
      pricedNodes.map((n) => ({
        id: n.id,
        type: n.type,
        data: (n.data ?? {}) as Record<string, unknown>,
      })),
      estimator,
      actor,
      { catalog },
    );
    unitCosts = livePricing.unitCosts;
    specs = livePricing.specs;
  }
  return { catalog, unitCosts, specs };
}

async function price(
  db: Pool,
  media: QuoteMediaEstimator,
  secret: string,
  actor: WorkspaceActor,
  project: string,
  input: Batch,
) {
  const access = await checkTvProjectAccess(db, actor, project);
  if (access === 'hidden') throw new Denied(404, 'PROJECT_NOT_FOUND');
  if (!actor.writable || access !== 'writable') throw new Denied(403, 'FORBIDDEN');
  const {
    rows: [canvas],
  } = await db.query(
    `SELECT graph::text, revision::text FROM tv_canvases
    WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3`,
    [actor.workspaceId, project, input.canvasId],
  );
  if (!canvas || canvas.revision !== input.expectedRevision) throw new Denied(409, 'REVISION_CONFLICT');
  const parsed = graphSchema.parse(JSON.parse(canvas.graph));
  const { nodes } = parsed;
  const fullGraph = JSON.parse(canvas.graph) as { nodes: CanvasNode[]; edges?: CanvasEdge[] };
  const renderableEditorIds = new Set(
    fullGraph.nodes.filter((n) => isRenderableEditorNode(fullGraph, n)).map((n) => n.id),
  );
  const allPricedIds = new Set(nodes.filter(hasPricedModel).map((n) => n.id));
  const hasConflictingScope =
    input.nodeId !== undefined &&
    input.nodeIds !== undefined &&
    !(input.nodeIds.length === 1 && input.nodeIds[0] === input.nodeId);
  const requestedIds =
    input.nodeIds !== undefined
      ? input.nodeIds
      : input.nodeId !== undefined
        ? [input.nodeId]
        : undefined;
  const isFullCanvasEditorsOnly =
    !requestedIds &&
    allPricedIds.size === 0 &&
    renderableEditorIds.size > 0 &&
    renderableEditorIds.size <= TV_QUOTE_MAX_NODES;
  const isExplicitEditorsOnly =
    !hasConflictingScope &&
    requestedIds !== undefined &&
    requestedIds.length > 0 &&
    requestedIds.length <= TV_QUOTE_MAX_NODES &&
    requestedIds.every((requestedId) => renderableEditorIds.has(requestedId));
  const isEditorOnlyBatch = isFullCanvasEditorsOnly || isExplicitEditorsOnly;

  const batchSelection = isEditorOnlyBatch
    ? (() => {
        const allRunnableScopeIds = new Set([...allPricedIds, ...renderableEditorIds]);
        const editorScope = isFullCanvasEditorsOnly
          ? undefined
          : canonicalQuoteNodeScope(input.nodeId, input.nodeIds, allRunnableScopeIds);
        const editorSelected = editorScope
          ? selectQuotedNodes(nodes, editorScope, renderableEditorIds)
          : nodes.filter((n) => renderableEditorIds.has(n.id));
        if (!editorScope && new Set(editorSelected.map((n) => n.id)).size !== editorSelected.length) {
          throw new Denied(400, 'INVALID_BATCH', {
            detail: 'INVALID_BATCH: Duplicate node IDs found in canvas batch.',
          });
        }
        return {
          nodeScope: editorScope,
          selected: editorSelected,
          skippedNonBillableIds: [] as string[],
        };
      })()
    : await (async () => {
        try {
          return resolveQuoteBatchSelection(nodes, { nodeId: input.nodeId, nodeIds: input.nodeIds });
        } catch (error) {
          if (error instanceof Denied && error.message === 'INVALID_BATCH' && error.unpricedNodeIds?.length && typeof media.catalog === 'function') {
            const inspection = inspectUnpricedNodesAgainstCatalog(nodes, error.unpricedNodeIds, await media.catalog(actor).catch(() => undefined));
            if (inspection.unavailableModalities.length > 0) {
              throw new Denied(403, 'UNAVAILABLE_CLOUD_MODEL', {
                detail: `UNAVAILABLE_CLOUD_MODEL: No cloud ${inspection.unavailableModalities.join('/')} models are currently available in this workspace (unpriced nodes: ${error.unpricedNodeIds.slice(0, 12).join(', ')}). Do not retry by guessing model IDs; inform the user that cloud media generation is unavailable in this workspace.`,
                unpricedNodeIds: error.unpricedNodeIds,
              });
            }
          }
          throw error;
        }
      })();
  const nodeScope = batchSelection.nodeScope;
  const rawSelected = batchSelection.selected;
  const skippedNonBillableIds = batchSelection.skippedNonBillableIds;
  const pricing = isEditorOnlyBatch
    ? {
        costs: new Map<string, bigint>(rawSelected.map((item) => [item.id, 0n])),
        unitCosts: new Map<string, bigint>(rawSelected.map((item) => [item.id, 0n])),
        baseline: 0n,
        pricedSelected: [...rawSelected],
        specs: new Map<string, PreparedMediaEstimateSpec>(),
        catalog: undefined as CloudCatalogModelEntry[] | undefined,
      }
    : await priceSelectedCanvasNodes(fullGraph, rawSelected, media, actor);
  const { costs, unitCosts, baseline, pricedSelected, specs, catalog: pricingCatalog } = pricing;
  const autoReadyEditors = nodeScope
    ? findAutoReadyEditorNodeIds(fullGraph, new Set(costs.keys()), renderableEditorIds)
    : [];
  const extraEditorNodeIds = !nodeScope
    ? [...renderableEditorIds].filter((editorId) => !costs.has(editorId))
    : [
        ...new Set([
          ...skippedNonBillableIds.filter((editorId) => renderableEditorIds.has(editorId) && !costs.has(editorId)),
          ...autoReadyEditors,
        ]),
      ];
  const activeJobNodeIds = await findActiveCanvasJobNodeIds(db, actor.workspaceId, project, input.canvasId);
  const overlap = classifyNodeOverlap(nodes, new Set(costs.keys()), activeJobNodeIds);
  const remainingUnfinishedNodeCount = countRemainingUnfinishedPricedNodes(
    nodes,
    new Set(costs.keys()),
    activeJobNodeIds,
  );
  const inputFingerprint = fingerprint(
    project,
    {
      canvasId: input.canvasId,
      expectedRevision: input.expectedRevision,
      batchId: input.batchId,
      ...(nodeScope ? { nodeId: nodeScope } : {}),
    },
    canvas.graph,
  );
  const signature = signQuoteCard(secret, actor, inputFingerprint, costs);
  const scopedIds = parseQuoteNodeScope(nodeScope);
  const displayMeta = buildQuoteDisplayMetadata(nodes, pricedSelected);
  const retakeCap = baseline / 5n;
  let usageBilledTextNodeCount = 0;
  for (const spec of specs.values()) {
    if (spec.modality === 'text') usageBilledTextNodeCount += 1;
  }
  const card = {
    quoteId: inputFingerprint + signature,
    inputFingerprint,
    baselineCost: String(baseline),
    baselineCostUsd: creditsToUsd(baseline),
    retakeCap: String(retakeCap),
    retakeCapUsd: creditsToUsd(retakeCap),
    ...(usageBilledTextNodeCount > 0 ? { usageBilledTextNodeCount } : {}),
    canvasId: input.canvasId,
    expectedRevision: input.expectedRevision,
    batchId: input.batchId,
    ...(scopedIds && scopedIds.length === 1 ? { nodeId: scopedIds[0] } : {}),
    ...(scopedIds && scopedIds.length > 1 ? { nodeIds: scopedIds } : {}),
    pricedNodeIds: [...costs.keys()],
    totalCanvasNodeCount: displayMeta.totalCanvasNodeCount,
    remainingUnfinishedNodeCount,
    ...(displayMeta.pricedNodeLabels ? { pricedNodeLabels: displayMeta.pricedNodeLabels } : {}),
    ...(overlap.activeNodeIds.length > 0 ? { activeNodeIds: overlap.activeNodeIds } : {}),
    ...(overlap.completedNodeIds.length > 0 ? { completedNodeIds: overlap.completedNodeIds } : {}),
  };
  return { card, costs, unitCosts, specs, pricingCatalog, extraEditorNodeIds, graphText: canvas.graph as string, nodeScope };
}

async function queue(
  client: PoolClient,
  actor: WorkspaceActor,
  project: string,
  input: Batch,
  runId: string,
  nodeIds: string[],
  nodeBatchCounts?: ReadonlyMap<string, number>,
) {
  const created = await client.query(
    `INSERT INTO tv_dag_runs (workspace_id,project_id,canvas_id,run_id,revision)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
    [actor.workspaceId, project, input.canvasId, runId, input.expectedRevision],
  );
  if (created.rowCount) {
    const expandedNodeIds: string[] = [];
    for (const nodeId of nodeIds) {
      const count = nodeBatchCounts?.get(nodeId) ?? 1;
      for (let i = 0; i < count; i++) {
        expandedNodeIds.push(nodeId);
      }
    }
    await client.query(
      `INSERT INTO tv_jobs (workspace_id,job_id,run_id,node_id,amr_workspace_member_id,amr_workspace_role)
      SELECT $1,gen_random_uuid()::text,$2,node_id,$3,$4 FROM unnest($5::text[]) AS node_id`,
      [actor.workspaceId, runId, actor.memberId, actor.role, expandedNodeIds],
    );
  }
  return Boolean(created.rowCount);
}

export function quoteBatchCounts(graph: QuoteGraph, selected: { has(id: string): boolean }) {
  const counts = new Map<string, number>();
  for (const node of graph.nodes) {
    if (!selected.has(node.id)) continue;
    const rawKind = String(node.type ?? (node.data as Record<string, unknown>)?.nodeType ?? '').trim().toLowerCase();
    if (rawKind === 'image' || rawKind === 'video' || rawKind === 'audio') {
      counts.set(node.id, normalizeBatchCount((node.data as Record<string, unknown>)?.batchCount));
    }
  }
  return counts;
}

type OrderJob = { job_id: string; node_id: string };

export async function stageOrders(
  client: PoolClient,
  actor: WorkspaceActor,
  project: string,
  input: Pick<Batch, 'canvasId' | 'batchId'>,
  quote: string,
  runId: string,
  steps: Step[],
  lockedJobs?: readonly OrderJob[],
) {
  const jobRows = lockedJobs ?? (await client.query<OrderJob>(
    `SELECT job_id, node_id FROM tv_jobs WHERE workspace_id=$1 AND run_id=$2`,
    [actor.workspaceId, runId],
  )).rows;
  if (!jobRows.length) return 0;
  const byNode = new Map<string, string[]>();
  for (const row of jobRows) {
    const list = byNode.get(row.node_id);
    if (list) list.push(row.job_id);
    else byNode.set(row.node_id, [row.job_id]);
  }
  const latest = await client.query<{ seq: string }>(
    `SELECT COALESCE(max(order_seq), 0)::text AS seq FROM tv_video_orders
     WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3`,
    [actor.workspaceId, project, input.canvasId],
  );
  let seq = BigInt(latest.rows[0]?.seq ?? '0');
  let inserted = 0;
  for (const step of steps) {
    const jobIds = byNode.get(step.nodeId);
    if (!jobIds?.length) continue;
    for (let idx = 0; idx < jobIds.length; idx++) {
      const jobId = jobIds[idx]!;
      const orderSeq = String(++seq);
      const retryReason = idx > 0 ? 'user_confirmed_regenerate' : null;
      const bodyDigest = digest(step.body);
      const key = orderKey(actor.workspaceId, jobId, orderSeq);
      let res = await client.query(
        `INSERT INTO tv_video_orders(workspace_id,project_id,canvas_id,node_id,job_id,order_seq,
           idempotency_key,request_body_sha256,quote_id,execution_id,batch_id,modality,retry_reason,status,inspect_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'queued',now())
         ON CONFLICT DO NOTHING`,
        [
          actor.workspaceId, project, input.canvasId, step.nodeId, jobId, orderSeq,
          key, bodyDigest, quote, runId, input.batchId, step.modality ?? 'video', retryReason,
        ],
      );
      // If a separate earlier run still holds an active order on the same (node_id, request_body_sha256),
      // this newly confirmed quote/retake must still stage its own order instead of leaving an orphan queued job.
      if (!res.rowCount && retryReason === null) {
        res = await client.query(
          `INSERT INTO tv_video_orders(workspace_id,project_id,canvas_id,node_id,job_id,order_seq,
             idempotency_key,request_body_sha256,quote_id,execution_id,batch_id,modality,retry_reason,status,inspect_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'user_confirmed_regenerate','queued',now())
           ON CONFLICT DO NOTHING`,
          [
            actor.workspaceId, project, input.canvasId, step.nodeId, jobId, orderSeq,
            key, bodyDigest, quote, runId, input.batchId, step.modality ?? 'video',
          ],
        );
      }
      if (res.rowCount) inserted++;
    }
  }
  return inserted;
}

export function quotes(
  db: Pool,
  amr: Amr,
  media: QuoteMediaEstimator,
  secret: string,
  getBus?: () => Transport | null,
) {
  return router()
    .post(quotePath, async (c) => {
      cookieHash(c);
      const input = batch.parse(await c.req.json());
      const { card } = await price(db, media, secret, c.get('actor'), id.parse(c.req.param('project')), input);
      return c.json(card);
    })
    .post(`${quotePath}/:quote/:action`, async (c) => {
      const { project, quote, action } = c.req.param();
      if (action !== 'confirm' && action !== 'retakes') return c.notFound();
      const actor = c.get('actor');
      const sessionHash = cookieHash(c);
      const body = await c.req.json();
      const order = action === 'retakes' ? retake.parse(body) : undefined;
      const input = order ?? batch.parse(body);
      const { workspaceId, memberId } = actor;

      // OPEND-8891: Post-writeback retakes verify against the persisted confirmed_snapshot
      // (canonical inputs + model + effective specs + unit price + bound references) so
      // worker writebacks do not spuriously reject valid retakes while any drift stops with 409.
      if (order) {
        const access = await checkTvProjectAccess(db, actor, project);
        if (access === 'hidden') throw new Denied(404, 'PROJECT_NOT_FOUND');
        if (!actor.writable || access !== 'writable') throw new Denied(403, 'FORBIDDEN');
        const { rows: [existingQuote] } = await db.query<{
          batch_id: string | null;
          node_id: string | null;
          input_fingerprint: string | null;
          execution_id: string | null;
          confirmed_snapshot: unknown;
        }>(
          `SELECT batch_id, node_id, input_fingerprint, execution_id, confirmed_snapshot
           FROM tv_quote_confirmations
           WHERE workspace_id=$1 AND quote_id=$2 AND project_id=$3 AND member_id=$4
             AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
          [workspaceId, quote, project, memberId],
        );
        const confirmedSnapshot = parseConfirmedQuoteSnapshot(existingQuote?.confirmed_snapshot);
        if (confirmedSnapshot) {
          if (
            existingQuote?.batch_id !== order.batchId
            || confirmedSnapshot.canvasId !== order.canvasId
            || confirmedSnapshot.projectId !== project
          ) {
            throw new Denied(409, 'QUOTE_CHANGED', { detail: 'Retake request does not match confirmed quote scope.' });
          }
          const confirmedNode = confirmedSnapshot.nodes[order.targetNodeId];
          if (!confirmedNode || confirmedNode.modality === 'editor') {
            throw new Denied(400, 'INVALID_RETAKE');
          }
          const { rows: [liveCanvas] } = await db.query<{ graph: string; revision: string }>(
            `SELECT graph::text, revision::text FROM tv_canvases
             WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3`,
            [workspaceId, project, order.canvasId],
          );
          if (!liveCanvas) throw new Denied(409, 'REVISION_CONFLICT');
          if (
            liveCanvas.revision !== order.expectedRevision
            && confirmedSnapshot.expectedRevision !== order.expectedRevision
          ) {
            throw new Denied(409, 'REVISION_CONFLICT');
          }
          const liveGraph = JSON.parse(liveCanvas.graph) as { nodes: CanvasNode[]; edges?: CanvasEdge[]; aspectRatio?: string };
          if (!verifyCanonicalCanvasUnchanged(confirmedSnapshot, liveGraph)) {
            throw new Denied(409, 'QUOTE_CHANGED', {
              detail: 'Canvas inputs changed after quote confirmation. Request a new quote.',
            });
          }
          const targetNode = liveGraph.nodes.find((n) => n.id === order.targetNodeId);
          if (!targetNode) throw new Denied(400, 'INVALID_RETAKE');

          const session = await db.query(
            `SELECT auth_user_id FROM tv_auth_sessions WHERE workspace_id=$1 AND app_user_id=$2 AND session_sha256=$3
              AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
            [workspaceId, actor.appUserId, sessionHash],
          );
          if (!session.rowCount) throw new Denied(403, 'SESSION_REVOKED');
          await verifyWriter(amr, session.rows[0].auth_user_id, actor);

          const needsSpeech = isSpeechNode(targetNode);
          const needsMediaCatalog = nodeNeedsMediaCatalog(targetNode);
          const catalog = needsMediaCatalog && media.catalog
            ? (needsSpeech ? await media.catalog(actor) : await media.catalog(actor).catch(() => []))
            : [];

          const unitTargetNode = {
            ...targetNode,
            data: { ...(targetNode.data as Record<string, unknown>), batchCount: 1 },
          };
          const unitGraph = {
            ...liveGraph,
            nodes: liveGraph.nodes.map((n) => (n.id === targetNode.id ? (unitTargetNode as CanvasNode) : n)),
          };
          const livePricing = await priceSelectedCanvasNodes(
            liveGraph,
            [{ id: unitTargetNode.id, type: unitTargetNode.type, data: unitTargetNode.data }],
            media,
            actor,
            { catalog },
          );
          const effectiveCatalog = livePricing.catalog ?? catalog;
          const liveRetakeSteps = planSteps(unitGraph, order.targetNodeId, effectiveCatalog);
          // Compare planned step body against canonical pre-writeback inputs so completed intra-batch
          // upstream text outputs do not break stepBodySha256 while live specs/prices are checked strictly.
          const canonicalUnitGraph = canonicalizeGraphInputs(
            unitGraph,
            new Set(confirmedSnapshot.executionNodeIds),
          ) as { nodes: CanvasNode[]; edges?: CanvasEdge[]; aspectRatio?: string };
          const canonicalRetakeSteps = planSteps(canonicalUnitGraph, order.targetNodeId, effectiveCatalog);
          const assetDigests = await loadProjectAssetDigests(
            db,
            workspaceId,
            project,
            collectReferencedAssetIds(liveGraph, liveRetakeSteps),
          );
          const executionNodeIdSet = new Set(confirmedSnapshot.executionNodeIds);
          const needsProducedLookup = confirmedNode.references.some(
            (r) => r.kind === 'dynamic' && typeof r.sourceNodeId === 'string' && executionNodeIdSet.has(r.sourceNodeId),
          );
          const quoteProducedAssetIds = needsProducedLookup
            ? await loadQuoteProducedAssetIds(db, workspaceId, quote, existingQuote?.execution_id)
            : undefined;

          const liveCheck = verifyRetakeNodesParity({
            snapshot: confirmedSnapshot,
            liveGraph,
            liveSteps: liveRetakeSteps,
            canonicalGraph: canonicalUnitGraph,
            canonicalSteps: canonicalRetakeSteps,
            assetDigests,
            liveUnitCosts: livePricing.unitCosts,
            liveSpecs: livePricing.specs,
            quoteProducedAssetIds,
          });
          if (!liveCheck.ok) {
            throw new Denied(409, 'QUOTE_CHANGED', { detail: liveCheck.detail });
          }

          const dispatchRef: { current: { runId: string; steps: Step[] } | null } = { current: null };
          const retakeCost = BigInt(confirmedNode.unitCredits);
          const retakeResult = await transaction(db, async (client) => {
            const wsType = actor.workspaceType ?? 'personal';
            const current = await client.query(
              `SELECT 1 FROM tv_canvases c
              JOIN tv_projects p ON p.workspace_id = c.workspace_id AND p.project_id = c.project_id
              JOIN tv_auth_sessions s ON s.workspace_id = c.workspace_id
              WHERE c.workspace_id=$1 AND c.project_id=$2 AND c.canvas_id=$3 AND c.revision=$4 AND c.graph::text=$5
              AND ${tvProjectWritableSql('p.', '$8', '$9')}
              AND s.session_sha256=$6 AND s.app_user_id=$7 AND s.revoked_at IS NULL
              AND s.expires_at>clock_timestamp() FOR SHARE OF c`,
              [workspaceId, project, order.canvasId, liveCanvas.revision, liveCanvas.graph, sessionHash, actor.appUserId, wsType, memberId],
            );
            if (!current.rowCount) throw new Denied(409, 'REVISION_CONFLICT');
            const scope = [workspaceId, quote, project, memberId];
            const runId = digest(JSON.stringify(['retake', quote, order.requestId]));
            if (await queue(client, actor, project, { ...order, expectedRevision: liveCanvas.revision }, runId, [order.targetNodeId])) {
              const reserved = await client.query(
                `UPDATE tv_quote_confirmations SET reserved_cost=reserved_cost+$5
                WHERE workspace_id=$1 AND quote_id=$2 AND project_id=$3 AND member_id=$4
                  AND revoked_at IS NULL AND expires_at>clock_timestamp()
                  AND $5::bigint>=0 AND ($5::bigint=0 OR $5<=baseline_cost/5-reserved_cost)`,
                [...scope, retakeCost],
              );
              if (!reserved.rowCount) throw new Denied(409, 'RETAKE_BUDGET_EXCEEDED');
              if (await stageOrders(client, actor, project, order, quote, runId, liveCheck.boundSteps)) {
                dispatchRef.current = { runId, steps: liveCheck.boundSteps };
              }
            } else {
              const prior = await client.query(
                'SELECT 1 FROM tv_jobs WHERE workspace_id=$1 AND run_id=$2 AND node_id=$3',
                [workspaceId, runId, order.targetNodeId],
              );
              if (!prior.rowCount) throw new Denied(409, 'REQUEST_ID_CONFLICT');
            }
            return { executedRunId: runId };
          });
          const dispatchPlan = dispatchRef.current;
          if (dispatchPlan && getBus) {
            const bus = getBus();
            if (bus) {
              await bus.save(workspaceId, dispatchPlan.runId, { sessionHash, steps: dispatchPlan.steps });
              await advance(db, bus, workspaceId, dispatchPlan.runId);
            }
          }
          return c.json(retakeResult);
        }
      }

      const { card, costs, unitCosts, specs, pricingCatalog, extraEditorNodeIds, graphText, nodeScope } = await price(db, media, secret, actor, project, input);
      if (!sameSecret(quote, card.quoteId)) throw new Denied(409, 'QUOTE_CHANGED');
      const session = await db.query(
        `SELECT auth_user_id FROM tv_auth_sessions WHERE workspace_id=$1 AND app_user_id=$2 AND session_sha256=$3
          AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
        [workspaceId, actor.appUserId, sessionHash],
      );
      if (!session.rowCount) throw new Denied(403, 'SESSION_REVOKED');
      await verifyWriter(amr, session.rows[0].auth_user_id, actor);
      const parsedGraph = JSON.parse(graphText) as { nodes: CanvasNode[]; edges?: CanvasEdge[]; aspectRatio?: string };
      // Resolve dynamic catalog metadata (image output profiles, video capabilities, speech voices)
      // once per confirmation or retake, before taking any database locks.
      const needsSpeech = parsedGraph.nodes.some(node =>
        (order ? node.id === order.targetNodeId : costs.has(node.id)) && isSpeechNode(node));
      const catalog = pricingCatalog ?? (needsSpeech && media.catalog
        ? await media.catalog(actor)
        : []);
      const executionNodeIds = [...costs.keys(), ...extraEditorNodeIds];
      let confirmedSnapshot: ConfirmedQuoteSnapshot | undefined;
      let boundConfirmSteps: Step[] | undefined;
      if (!order) {
        try {
          const plannedSteps = planQuotedSteps(parsedGraph, new Set(executionNodeIds), catalog);
          const assetDigests = await loadProjectAssetDigests(
            db,
            workspaceId,
            project,
            collectReferencedAssetIds(parsedGraph, plannedSteps),
          );
          confirmedSnapshot = buildConfirmedQuoteSnapshot({
            projectId: project,
            canvasId: input.canvasId,
            expectedRevision: input.expectedRevision,
            batchId: input.batchId,
            nodeScope,
            graph: parsedGraph,
            steps: plannedSteps,
            unitCosts,
            specs,
            assetDigests,
          });
          boundConfirmSteps = applyConfirmedReferencesToSteps(plannedSteps, confirmedSnapshot);
        } catch (err) {
          if (getBus) throw err;
          // Legacy unit tests without getBus may confirm synthetic graphs with partial node metadata.
        }
      }
      const dispatchRef: { current: { runId: string; steps: Step[] } | null } = { current: null };
      const result = await transaction(db, async (client) => {
        // No network calls under row locks. Recheck the snapshot and project write access after pricing.
        const wsType = actor.workspaceType ?? 'personal';
        const current = await client.query(
          `SELECT 1 FROM tv_canvases c
          JOIN tv_projects p ON p.workspace_id = c.workspace_id AND p.project_id = c.project_id
          JOIN tv_auth_sessions s ON s.workspace_id = c.workspace_id
          WHERE c.workspace_id=$1 AND c.project_id=$2 AND c.canvas_id=$3 AND c.revision=$4 AND c.graph::text=$5
          AND ${tvProjectWritableSql('p.', '$8', '$9')}
          AND s.session_sha256=$6 AND s.app_user_id=$7 AND s.revoked_at IS NULL
          AND s.expires_at>clock_timestamp() FOR SHARE OF c`,
          [workspaceId, project, input.canvasId, input.expectedRevision, graphText, sessionHash, actor.appUserId, wsType, memberId],
        );
        if (!current.rowCount) throw new Denied(409, 'REVISION_CONFLICT');
        const scope = [workspaceId, quote, project, memberId];
        if (order) {
          const cost = costs.get(order.targetNodeId);
          if (cost === undefined) throw new Denied(400, 'INVALID_RETAKE');
          const runId = digest(JSON.stringify(['retake', quote, order.requestId]));
          // Insert and reserve in one transaction. A replay never consumes budget twice.
          if (await queue(client, actor, project, input, runId, [order.targetNodeId])) {
            const reserved = await client.query(
              `UPDATE tv_quote_confirmations SET reserved_cost=reserved_cost+$5
              WHERE workspace_id=$1 AND quote_id=$2 AND project_id=$3 AND member_id=$4
                AND revoked_at IS NULL AND expires_at>clock_timestamp()
                AND $5::bigint>=0 AND ($5::bigint=0 OR $5<=baseline_cost/5-reserved_cost)`,
              [...scope, cost],
            );
            if (!reserved.rowCount) throw new Denied(409, 'RETAKE_BUDGET_EXCEEDED');
            const retakeSteps = planSteps(parsedGraph, order.targetNodeId, catalog);
            if (await stageOrders(client, actor, project, input, quote, runId, retakeSteps)) {
              dispatchRef.current = { runId, steps: retakeSteps };
            }
          } else {
            const prior = await client.query(
              'SELECT 1 FROM tv_jobs WHERE workspace_id=$1 AND run_id=$2 AND node_id=$3',
              [workspaceId, runId, order.targetNodeId],
            );
            if (!prior.rowCount) throw new Denied(409, 'REQUEST_ID_CONFLICT');
          }
          return { executedRunId: runId };
        }
        const inserted = await client.query(
          `INSERT INTO tv_quote_confirmations
          (workspace_id,quote_id,project_id,member_id,baseline_cost,expires_at,batch_id,input_fingerprint,execution_id,auth_user_id,node_id,session_sha256,confirmed_snapshot)
          VALUES ($1,$2,$3,$4,$5,clock_timestamp()+interval '1 hour',$6,$7,$8,$9,$10,$11,$12::jsonb) ON CONFLICT DO NOTHING`,
          [...scope, card.baselineCost, input.batchId, card.inputFingerprint, card.inputFingerprint, session.rows[0].auth_user_id, nodeScope ?? null, sessionHash, confirmedSnapshot ? JSON.stringify(confirmedSnapshot) : null],
        );
        const confirmed = await client.query(
          `SELECT 1 FROM tv_quote_confirmations WHERE workspace_id=$1
          AND quote_id=$2 AND project_id=$3 AND member_id=$4 AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE`,
          scope,
        );
        if (!confirmed.rowCount) throw new Denied(409, 'QUOTE_EXPIRED');
        const nodeBatchCounts = quoteBatchCounts(parsedGraph, costs);
        if (
          inserted.rowCount &&
          !(await queue(client, actor, project, input, card.inputFingerprint, executionNodeIds, nodeBatchCounts))
        ) {
          throw new Denied(409, 'BATCH_ALREADY_CONFIRMED');
        }
        if (inserted.rowCount && getBus) {
          const quotedSteps = boundConfirmSteps ?? planQuotedSteps(parsedGraph, new Set(executionNodeIds), catalog);
          if (quotedSteps.length > 0 && await stageOrders(client, actor, project, input, quote, card.inputFingerprint, quotedSteps)) {
            dispatchRef.current = { runId: card.inputFingerprint, steps: quotedSteps };
          }
        }
        return { executedRunId: card.inputFingerprint };
      });
      const dispatchPlan = dispatchRef.current;
      if (dispatchPlan && getBus) {
        const bus = getBus();
        if (bus) {
          await bus.save(workspaceId, dispatchPlan.runId, { sessionHash, steps: dispatchPlan.steps });
          await advance(db, bus, workspaceId, dispatchPlan.runId);
        }
      }
      return c.json(result);
    });
}
