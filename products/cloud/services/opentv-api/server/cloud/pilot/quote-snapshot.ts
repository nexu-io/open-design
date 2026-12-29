import type { Pool, PoolClient } from 'pg';
import type { CanvasEdge, CanvasNode } from '../../../../../packages/opentv-shared/types.ts';
import { digest } from '../auth/amr.ts';
import type { PreparedMediaEstimateSpec } from './media.ts';
import { resolveNodeOutputAssetId } from '../workers/gen/media.ts';
import type { Step, StepMediaInput, StepMediaRole, StepModality, StepStaticAsset } from '../workers/gen/plan.ts';

export type QuoteSnapshotGraph = {
  nodes: readonly CanvasNode[];
  edges?: readonly CanvasEdge[];
  aspectRatio?: string;
  [key: string]: unknown;
};

export interface ProjectAssetDigest {
  blobSha256: string | null;
  remoteCdnUrl: string | null;
}

export interface ConfirmedReferenceBinding {
  kind: 'dynamic' | 'static';
  sourceNodeId?: string;
  /** Bound project asset ID at quote confirmation time (`null` when produced later within this batch). */
  assetId: string | null;
  role: StepMediaRole;
  blobSha256?: string | null;
  remoteCdnUrl?: string | null;
}

export interface ConfirmedEffectiveSpec {
  resolution?: string;
  aspectRatio?: string;
  duration?: number;
  audio?: boolean | string;
  voice?: string;
  mode?: string;
}

export interface ConfirmedNodeSnapshot {
  nodeId: string;
  modality: StepModality;
  model: string;
  /** Confirmed per-unit credits (integer string). */
  unitCredits: string;
  batchCount: number;
  estimateBody: Record<string, unknown> | null;
  stepBodySha256: string;
  effectiveSpec: ConfirmedEffectiveSpec;
  references: ConfirmedReferenceBinding[];
}

export interface ConfirmedQuoteSnapshot {
  version: 1;
  projectId: string;
  canvasId: string;
  expectedRevision: string;
  batchId: string;
  nodeScope: string | null;
  /** All execution node IDs authorized by this confirmation (priced + auto-ready editors). */
  executionNodeIds: string[];
  /** SHA-256 over the canonical authored graph inputs (excluding worker writebacks on `executionNodeIds`). */
  canonicalInputsSha256: string;
  nodes: Record<string, ConfirmedNodeSnapshot>;
}

export type QuoteParityMismatchReason =
  | 'node_not_confirmed'
  | 'modality_changed'
  | 'model_changed'
  | 'spec_changed'
  | 'price_changed'
  | 'reference_changed'
  | 'plan_changed';

export type QuoteParityResult =
  | { ok: true; boundSteps: Step[] }
  | { ok: false; reason: QuoteParityMismatchReason; nodeId: string; detail: string };

/**
 * Exact runtime writeback keys mutated on a quoted node by `writeTake`, `writeTextTake`,
 * `writeNodeFailure`, and job status transitions. Stripped ONLY on `mutableOutputNodeIds`
 * (the confirmed execution set) so authored inputs, edges, and non-quoted static anchor
 * outputs remain strictly immutable across post-writeback retakes.
 */
const WORKER_WRITEBACK_DATA_KEYS = new Set([
  'status',
  'outputAssets',
  'takes',
  'takeHistory',
  'activeOrderSeq',
  'activeTakeIndex',
  'lastJobId',
  'errorCode',
  'errorMessage',
  'outputText',
  'stale',
  'staleReason',
  'staleSince',
]);

function stableSortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableSortValue);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = stableSortValue(v);
    }
    return out;
  }
  return value;
}

export function stableJson(value: unknown): string {
  return JSON.stringify(stableSortValue(value));
}

/**
 * Normalizes a canvas graph to its authored input state by stripping ONLY worker writeback
 * fields on nodes within `mutableOutputNodeIds`. Any user edit to prompts, models, parameters,
 * edges, node lists, or non-quoted anchor assets changes the resulting canonical JSON.
 */
export function canonicalizeGraphInputs(
  graph: QuoteSnapshotGraph,
  mutableOutputNodeIds: ReadonlySet<string>,
): Record<string, unknown> {
  const { nodes = [], edges = [], ...rest } = graph;
  const canonicalNodes = nodes.map((node) => {
    const rawData = (node.data && typeof node.data === 'object' ? node.data : {}) as Record<string, unknown>;
    if (!mutableOutputNodeIds.has(node.id)) {
      return stableSortValue({ ...node, data: rawData });
    }
    const strippedData: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawData)) {
      if (WORKER_WRITEBACK_DATA_KEYS.has(k)) continue;
      if (v !== undefined) strippedData[k] = v;
    }
    return stableSortValue({ ...node, data: strippedData });
  });
  return stableSortValue({
    ...rest,
    nodes: canonicalNodes,
    edges,
  }) as Record<string, unknown>;
}

export function computeCanonicalInputsSha256(
  projectId: string,
  canvasId: string,
  batchId: string,
  nodeScope: string | null | undefined,
  graph: QuoteSnapshotGraph,
  mutableOutputNodeIds: ReadonlySet<string>,
): string {
  return digest(
    stableJson([
      'quote-inputs-v1',
      projectId,
      canvasId,
      batchId,
      nodeScope ?? null,
      canonicalizeGraphInputs(graph, mutableOutputNodeIds),
    ]),
  );
}

export function extractEffectiveSpecFromStep(
  step: Step,
  estimateBody?: Record<string, unknown> | null,
): {
  model: string;
  effectiveSpec: ConfirmedEffectiveSpec;
} {
  if (step.modality === 'editor') {
    return { model: 'editor', effectiveSpec: {} };
  }
  let parsed: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(step.body);
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      parsed = raw as Record<string, unknown>;
    }
  } catch {
    return { model: '', effectiveSpec: {} };
  }

  const model = typeof parsed.model === 'string' ? parsed.model.trim() : '';
  const output = parsed.output && typeof parsed.output === 'object' && !Array.isArray(parsed.output)
    ? (parsed.output as Record<string, unknown>)
    : undefined;
  const params = parsed.parameters && typeof parsed.parameters === 'object' && !Array.isArray(parsed.parameters)
    ? (parsed.parameters as Record<string, unknown>)
    : undefined;

  const resolution =
    typeof parsed.resolution === 'string'
      ? parsed.resolution
      : typeof output?.resolution === 'string'
        ? output.resolution
        : typeof estimateBody?.resolution === 'string'
          ? estimateBody.resolution
          : undefined;
  const aspectRatio =
    typeof parsed.ratio === 'string'
      ? parsed.ratio
      : typeof output?.aspect_ratio === 'string'
        ? output.aspect_ratio
        : typeof estimateBody?.ratio === 'string'
          ? estimateBody.ratio
          : undefined;
  const rawDuration =
    typeof parsed.duration === 'number'
      ? parsed.duration
      : typeof params?.duration_seconds === 'number'
        ? params.duration_seconds
        : typeof estimateBody?.duration === 'number'
          ? estimateBody.duration
          : undefined;
  const audio =
    typeof parsed.generate_audio === 'boolean'
      ? parsed.generate_audio
      : typeof parsed.audio === 'boolean' || typeof parsed.audio === 'string'
        ? (parsed.audio as boolean | string)
        : typeof estimateBody?.audio === 'boolean' || typeof estimateBody?.audio === 'string'
          ? (estimateBody.audio as boolean | string)
          : undefined;
  const voice = typeof parsed.voice === 'string' ? parsed.voice : undefined;

  return {
    model,
    effectiveSpec: {
      ...(resolution !== undefined ? { resolution } : {}),
      ...(aspectRatio !== undefined ? { aspectRatio } : {}),
      ...(rawDuration !== undefined ? { duration: rawDuration } : {}),
      ...(audio !== undefined ? { audio } : {}),
      ...(voice !== undefined ? { voice } : {}),
      ...(step.mode ? { mode: step.mode } : {}),
    },
  };
}

export function collectReferencedAssetIds(
  graph: QuoteSnapshotGraph,
  steps: readonly Step[],
): string[] {
  const nodeDataById = new Map<string, Record<string, unknown>>();
  for (const node of graph.nodes) {
    if (node?.id && node.data && typeof node.data === 'object') {
      nodeDataById.set(node.id, node.data as Record<string, unknown>);
    }
  }
  const ids = new Set<string>();
  for (const step of steps) {
    for (const input of step.mediaInputs ?? []) {
      const resolved = resolveNodeOutputAssetId(nodeDataById.get(input.sourceNodeId));
      if (resolved?.assetId) ids.add(resolved.assetId);
    }
    for (const asset of step.staticAssets ?? []) {
      if (asset.assetId) ids.add(asset.assetId);
    }
  }
  return [...ids];
}

export async function loadProjectAssetDigests(
  db: Pick<Pool, 'query'> | Pick<PoolClient, 'query'>,
  workspaceId: string,
  projectId: string,
  assetIds: readonly string[],
): Promise<Map<string, ProjectAssetDigest>> {
  const unique = [...new Set(assetIds.filter((id) => typeof id === 'string' && id.length > 0))];
  const map = new Map<string, ProjectAssetDigest>();
  if (unique.length === 0) return map;
  const res = await db.query<{
    asset_id: string;
    blob_sha256: string | null;
    remote_cdn_url: string | null;
  }>(
    `SELECT asset_id, blob_sha256, remote_cdn_url
     FROM tv_project_assets
     WHERE workspace_id = $1 AND project_id = $2 AND asset_id = ANY($3::text[])`,
    [workspaceId, projectId, unique],
  );
  for (const row of res?.rows ?? []) {
    if (typeof row?.asset_id === 'string' && row.asset_id) {
      map.set(row.asset_id, {
        blobSha256: typeof row.blob_sha256 === 'string' && row.blob_sha256 ? row.blob_sha256 : null,
        remoteCdnUrl: typeof row.remote_cdn_url === 'string' && row.remote_cdn_url ? row.remote_cdn_url : null,
      });
    }
  }
  return map;
}

export async function loadQuoteProducedAssetIds(
  db: Pick<Pool, 'query'> | Pick<PoolClient, 'query'>,
  workspaceId: string,
  quoteId: string,
  executionId: string | null | undefined,
): Promise<Set<string>> {
  const res = await db.query<{ job_id: string }>(
    `SELECT DISTINCT j.job_id
     FROM tv_jobs j
     LEFT JOIN tv_video_orders o ON o.workspace_id = j.workspace_id AND o.job_id = j.job_id
     WHERE j.workspace_id = $1
       AND (($2::text IS NOT NULL AND j.run_id = $2) OR o.quote_id = $3)`,
    [workspaceId, executionId ?? null, quoteId],
  );
  const out = new Set<string>();
  for (const row of res?.rows ?? []) {
    if (typeof row?.job_id === 'string' && row.job_id) out.add(row.job_id);
  }
  return out;
}

export function resolveStepReferences(
  graph: QuoteSnapshotGraph,
  step: Step,
  assetDigests: ReadonlyMap<string, ProjectAssetDigest>,
): ConfirmedReferenceBinding[] {
  const nodeDataById = new Map<string, Record<string, unknown>>();
  for (const node of graph.nodes) {
    if (node?.id && node.data && typeof node.data === 'object') {
      nodeDataById.set(node.id, node.data as Record<string, unknown>);
    }
  }
  const refs: ConfirmedReferenceBinding[] = [];
  for (const input of step.mediaInputs ?? []) {
    const resolved = resolveNodeOutputAssetId(nodeDataById.get(input.sourceNodeId));
    const assetId = resolved?.assetId ?? null;
    const digestInfo = assetId ? assetDigests.get(assetId) : undefined;
    refs.push({
      kind: 'dynamic',
      sourceNodeId: input.sourceNodeId,
      assetId,
      role: input.role,
      ...(digestInfo ? { blobSha256: digestInfo.blobSha256, remoteCdnUrl: digestInfo.remoteCdnUrl } : {}),
    });
  }
  for (const asset of step.staticAssets ?? []) {
    const digestInfo = assetDigests.get(asset.assetId);
    refs.push({
      kind: 'static',
      assetId: asset.assetId,
      role: asset.role,
      ...(digestInfo
        ? { blobSha256: digestInfo.blobSha256, remoteCdnUrl: digestInfo.remoteCdnUrl }
        : asset.expectedSha256
          ? { blobSha256: asset.expectedSha256, remoteCdnUrl: null }
          : {}),
    });
  }
  return refs;
}

export function buildConfirmedQuoteSnapshot(input: {
  projectId: string;
  canvasId: string;
  expectedRevision: string;
  batchId: string;
  nodeScope: string | null | undefined;
  graph: QuoteSnapshotGraph;
  steps: readonly Step[];
  unitCosts: ReadonlyMap<string, bigint>;
  specs: ReadonlyMap<string, PreparedMediaEstimateSpec>;
  assetDigests: ReadonlyMap<string, ProjectAssetDigest>;
}): ConfirmedQuoteSnapshot {
  const executionNodeIds = input.steps.map((s) => s.nodeId);
  const mutableSet = new Set(executionNodeIds);
  const canonicalInputsSha256 = computeCanonicalInputsSha256(
    input.projectId,
    input.canvasId,
    input.batchId,
    input.nodeScope,
    input.graph,
    mutableSet,
  );
  const nodes: Record<string, ConfirmedNodeSnapshot> = {};
  for (const step of input.steps) {
    const spec = input.specs.get(step.nodeId);
    const { model, effectiveSpec } = extractEffectiveSpecFromStep(step, spec?.amrBody);
    const unitCredits = input.unitCosts.get(step.nodeId) ?? 0n;
    const modality: StepModality = step.modality ?? 'video';
    nodes[step.nodeId] = {
      nodeId: step.nodeId,
      modality,
      model: spec?.bareModel ?? model,
      unitCredits: String(unitCredits),
      batchCount: step.batchCount ?? spec?.batchCount ?? 1,
      estimateBody: spec ? spec.amrBody : null,
      stepBodySha256: digest(step.body),
      effectiveSpec,
      references: resolveStepReferences(input.graph, step, input.assetDigests),
    };
  }
  return {
    version: 1,
    projectId: input.projectId,
    canvasId: input.canvasId,
    expectedRevision: input.expectedRevision,
    batchId: input.batchId,
    nodeScope: input.nodeScope ?? null,
    executionNodeIds,
    canonicalInputsSha256,
    nodes,
  };
}

export function parseConfirmedQuoteSnapshot(raw: unknown): ConfirmedQuoteSnapshot | undefined {
  if (!raw) return undefined;
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  const rec = obj as Record<string, unknown>;
  if (
    rec.version !== 1
    || typeof rec.projectId !== 'string'
    || typeof rec.canvasId !== 'string'
    || typeof rec.expectedRevision !== 'string'
    || typeof rec.batchId !== 'string'
    || typeof rec.canonicalInputsSha256 !== 'string'
    || !Array.isArray(rec.executionNodeIds)
    || !rec.nodes
    || typeof rec.nodes !== 'object'
    || Array.isArray(rec.nodes)
  ) {
    return undefined;
  }
  return rec as unknown as ConfirmedQuoteSnapshot;
}

export function verifyCanonicalCanvasUnchanged(
  snapshot: ConfirmedQuoteSnapshot,
  graph: QuoteSnapshotGraph,
): boolean {
  const actual = computeCanonicalInputsSha256(
    snapshot.projectId,
    snapshot.canvasId,
    snapshot.batchId,
    snapshot.nodeScope,
    graph,
    new Set(snapshot.executionNodeIds),
  );
  return actual === snapshot.canonicalInputsSha256;
}

export function applyConfirmedReferencesToStep(
  step: Step,
  confirmedNode: ConfirmedNodeSnapshot | undefined,
  liveReferences?: readonly ConfirmedReferenceBinding[],
): Step {
  if (!confirmedNode) return step;
  const dynamicRefs = confirmedNode.references.filter((r) => r.kind === 'dynamic');
  const staticRefs = confirmedNode.references.filter((r) => r.kind === 'static');
  const liveDynamicRefs = (liveReferences ?? []).filter((r) => r.kind === 'dynamic');
  const liveStaticRefs = (liveReferences ?? []).filter((r) => r.kind === 'static');

  const mediaInputs: StepMediaInput[] | undefined = step.mediaInputs?.map((input, idx) => {
    const conf = dynamicRefs[idx];
    const live = liveDynamicRefs[idx];
    const expectedAssetId = conf?.assetId ?? live?.assetId ?? input.expectedAssetId;
    const expectedSha256 = conf?.blobSha256 ?? live?.blobSha256 ?? input.expectedSha256;
    return {
      ...input,
      ...(expectedAssetId ? { expectedAssetId } : {}),
      ...(expectedSha256 ? { expectedSha256 } : {}),
    };
  });

  const staticAssets: StepStaticAsset[] | undefined = step.staticAssets?.map((asset, idx) => {
    const conf = staticRefs[idx];
    const live = liveStaticRefs[idx];
    const expectedSha256 = conf?.blobSha256 ?? live?.blobSha256 ?? asset.expectedSha256;
    return {
      ...asset,
      ...(expectedSha256 ? { expectedSha256 } : {}),
    };
  });

  return {
    ...step,
    ...(mediaInputs ? { mediaInputs } : {}),
    ...(staticAssets ? { staticAssets } : {}),
  };
}

export function applyConfirmedReferencesToSteps(
  steps: readonly Step[],
  snapshot: ConfirmedQuoteSnapshot,
): Step[] {
  return steps.map((step) => applyConfirmedReferencesToStep(step, snapshot.nodes[step.nodeId]));
}

export function verifyConfirmedNodesParity(input: {
  snapshot: ConfirmedQuoteSnapshot;
  graph: QuoteSnapshotGraph;
  steps: readonly Step[];
  assetDigests: ReadonlyMap<string, ProjectAssetDigest>;
  liveUnitCosts?: ReadonlyMap<string, bigint>;
  liveSpecs?: ReadonlyMap<string, PreparedMediaEstimateSpec>;
  /** Asset IDs produced by jobs belonging to this confirmed quote (validates intra-batch outputs on retake). */
  quoteProducedAssetIds?: ReadonlySet<string>;
  /** When true, skip strict stepBodySha256 check for `editor` nodes (pure 0-credit local stitch). */
  allowEditorSkip?: boolean;
  /** Internal flag used by `verifyRetakeNodesParity` when validating the canonical pre-writeback step body. */
  skipReferences?: boolean;
}): QuoteParityResult {
  const { snapshot, graph, steps, assetDigests, liveUnitCosts, liveSpecs, quoteProducedAssetIds } = input;
  const executionNodeIdSet = new Set(snapshot.executionNodeIds);
  const boundSteps: Step[] = [];

  for (const step of steps) {
    const confirmed = snapshot.nodes[step.nodeId];
    if (!confirmed) {
      return {
        ok: false,
        reason: 'node_not_confirmed',
        nodeId: step.nodeId,
        detail: `Node "${step.nodeId}" is not in the confirmed quote snapshot.`,
      };
    }

    const modality: StepModality = step.modality ?? 'video';
    if (modality !== confirmed.modality) {
      return {
        ok: false,
        reason: 'modality_changed',
        nodeId: step.nodeId,
        detail: `Node "${step.nodeId}" modality changed after quote confirmation (${confirmed.modality} -> ${modality}).`,
      };
    }

    if (modality === 'editor' && input.allowEditorSkip) {
      boundSteps.push(step);
      continue;
    }

    const liveSpec = liveSpecs?.get(step.nodeId);
    const { model: stepModel, effectiveSpec } = extractEffectiveSpecFromStep(
      step,
      liveSpec ? liveSpec.amrBody : confirmed.estimateBody,
    );
    const liveModel = liveSpec?.bareModel ?? stepModel;
    if (liveModel !== confirmed.model) {
      return {
        ok: false,
        reason: 'model_changed',
        nodeId: step.nodeId,
        detail: `Node "${step.nodeId}" model changed after quote confirmation (${confirmed.model} -> ${liveModel}).`,
      };
    }

    if (stableJson(effectiveSpec) !== stableJson(confirmed.effectiveSpec)) {
      return {
        ok: false,
        reason: 'spec_changed',
        nodeId: step.nodeId,
        detail: `Node "${step.nodeId}" effective generation specs changed after quote confirmation.`,
      };
    }

    if (liveSpec !== undefined && stableJson(liveSpec.amrBody) !== stableJson(confirmed.estimateBody)) {
      return {
        ok: false,
        reason: 'spec_changed',
        nodeId: step.nodeId,
        detail: `Node "${step.nodeId}" pricing specification changed after quote confirmation.`,
      };
    }

    if (digest(step.body) !== confirmed.stepBodySha256) {
      return {
        ok: false,
        reason: 'plan_changed',
        nodeId: step.nodeId,
        detail: `Node "${step.nodeId}" planned execution body changed after quote confirmation.`,
      };
    }

    if (liveUnitCosts !== undefined && liveUnitCosts.has(step.nodeId)) {
      const liveUnit = liveUnitCosts.get(step.nodeId)!;
      if (liveUnit !== BigInt(confirmed.unitCredits)) {
        return {
          ok: false,
          reason: 'price_changed',
          nodeId: step.nodeId,
          detail: `Node "${step.nodeId}" unit price changed after quote confirmation (${confirmed.unitCredits} -> ${String(liveUnit)} credits).`,
        };
      }
    }

    const liveRefs = resolveStepReferences(graph, step, assetDigests);
    if (!input.skipReferences) {
      if (liveRefs.length !== confirmed.references.length) {
        return {
          ok: false,
          reason: 'reference_changed',
          nodeId: step.nodeId,
          detail: `Node "${step.nodeId}" reference count changed after quote confirmation.`,
        };
      }
      for (let i = 0; i < confirmed.references.length; i++) {
        const confRef = confirmed.references[i]!;
        const liveRef = liveRefs[i]!;
        if (
          confRef.kind !== liveRef.kind
          || confRef.sourceNodeId !== liveRef.sourceNodeId
          || confRef.role !== liveRef.role
        ) {
          return {
            ok: false,
            reason: 'reference_changed',
            nodeId: step.nodeId,
            detail: `Node "${step.nodeId}" reference binding topology changed after quote confirmation.`,
          };
        }
        const isIntraBatchDynamic =
          confRef.kind === 'dynamic'
          && typeof confRef.sourceNodeId === 'string'
          && executionNodeIdSet.has(confRef.sourceNodeId);
        const isQuoteProduced =
          isIntraBatchDynamic
          && liveRef.assetId !== null
          && Boolean(quoteProducedAssetIds?.has(liveRef.assetId));

        if (isQuoteProduced) {
          continue;
        }
        if (confRef.assetId !== null) {
          if (liveRef.assetId !== confRef.assetId) {
            return {
              ok: false,
              reason: 'reference_changed',
              nodeId: step.nodeId,
              detail: `Node "${step.nodeId}" reference asset changed (${confRef.assetId} -> ${liveRef.assetId ?? 'none'}).`,
            };
          }
          if (confRef.blobSha256 && liveRef.blobSha256 !== confRef.blobSha256) {
            return {
              ok: false,
              reason: 'reference_changed',
              nodeId: step.nodeId,
              detail: `Node "${step.nodeId}" reference asset content changed after quote confirmation.`,
            };
          }
          if (confRef.remoteCdnUrl && liveRef.remoteCdnUrl !== confRef.remoteCdnUrl) {
            return {
              ok: false,
              reason: 'reference_changed',
              nodeId: step.nodeId,
              detail: `Node "${step.nodeId}" reference asset URL changed after quote confirmation.`,
            };
          }
        } else if (liveRef.assetId !== null) {
          return {
            ok: false,
            reason: 'reference_changed',
            nodeId: step.nodeId,
            detail: `Node "${step.nodeId}" upstream asset "${liveRef.assetId}" was not produced by this confirmed quote.`,
          };
        }
      }
    }

    boundSteps.push(applyConfirmedReferencesToStep(step, confirmed, liveRefs));
  }

  return { ok: true, boundSteps };
}

export function verifyRetakeNodesParity(input: {
  snapshot: ConfirmedQuoteSnapshot;
  liveGraph: QuoteSnapshotGraph;
  liveSteps: readonly Step[];
  canonicalGraph: QuoteSnapshotGraph;
  canonicalSteps: readonly Step[];
  assetDigests: ReadonlyMap<string, ProjectAssetDigest>;
  liveUnitCosts?: ReadonlyMap<string, bigint>;
  liveSpecs?: ReadonlyMap<string, PreparedMediaEstimateSpec>;
  quoteProducedAssetIds?: ReadonlySet<string>;
  allowEditorSkip?: boolean;
}): QuoteParityResult {
  const canonicalParity = verifyConfirmedNodesParity({
    snapshot: input.snapshot,
    graph: input.canonicalGraph,
    steps: input.canonicalSteps,
    assetDigests: input.assetDigests,
    liveUnitCosts: input.liveUnitCosts,
    liveSpecs: input.liveSpecs,
    quoteProducedAssetIds: input.quoteProducedAssetIds,
    allowEditorSkip: input.allowEditorSkip,
    skipReferences: true,
  });
  if (!canonicalParity.ok) return canonicalParity;

  const liveAdjustedNodes = { ...input.snapshot.nodes };
  for (const step of input.liveSteps) {
    const existingConf = liveAdjustedNodes[step.nodeId];
    if (existingConf) {
      liveAdjustedNodes[step.nodeId] = { ...existingConf, stepBodySha256: digest(step.body) };
    }
  }
  return verifyConfirmedNodesParity({
    snapshot: { ...input.snapshot, nodes: liveAdjustedNodes },
    graph: input.liveGraph,
    steps: input.liveSteps,
    assetDigests: input.assetDigests,
    liveUnitCosts: input.liveUnitCosts,
    liveSpecs: input.liveSpecs,
    quoteProducedAssetIds: input.quoteProducedAssetIds,
    allowEditorSkip: input.allowEditorSkip,
  });
}
