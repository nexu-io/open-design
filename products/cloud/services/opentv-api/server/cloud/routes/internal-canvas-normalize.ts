/**
 * Pure canvas graph & author-operation normalization helpers extracted from `routes/internal.ts`.
 *
 * Keeps node-type alias normalization, flat-field lifting, edge handle normalization, and
 * topological left-to-right auto-layout isolated from HTTP route orchestration.
 */
import {
  CANONICAL_TV_NODE_TYPES,
  type TvCanvasGraphDocument,
} from '../../../../../packages/opentv-contracts/index.ts';

const FLAT_NODE_DATA_FIELDS = [
  'label',
  'title',
  'name',
  'prompt',
  'text',
  'content',
  'script',
  'description',
  'mode',
  'imageMode',
  'videoMode',
  'model',
  'modelId',
  'aspectRatio',
  'duration',
  'durationSec',
  'scriptShots',
  'characterName',
  'voiceId',
] as const;

const NODE_TYPE_ALIASES: Record<string, string> = {
  shot: 'text',
  storyboard: 'text',
  beat: 'text',
  scene: 'text',
  outline: 'text',
  dialogue: 'text',
  prompt: 'text',
  note: 'text',
  narration: 'text',
  caption: 'text',
  character: 'image',
  turnaround: 'image',
  keyframe: 'image',
  frame: 'image',
  poster: 'image',
  still: 'image',
  img: 'image',
  photo: 'image',
  illustration: 'image',
  ref: 'image',
  reference: 'image',
  visual: 'image',
  clip: 'video',
  motion: 'video',
  vid: 'video',
  videoshot: 'video',
  video_shot: 'video',
  animation: 'video',
  movie: 'video',
  cut: 'video',
  film: 'video',
  voice: 'audio',
  voiceover: 'audio',
  tts: 'audio',
  bgm: 'audio',
  sfx: 'audio',
  music: 'audio',
  sound: 'audio',
  narration_audio: 'audio',
  stitch: 'editor',
  timeline: 'editor',
  compose: 'editor',
  montage: 'editor',
  final: 'editor',
  export: 'editor',
  '3d': 'stage3d',
  sculta: 'stage3d',
  stage: 'stage3d',
  blocking: 'stage3d',
};

const CANONICAL_AUTHOR_OPS = new Set([
  'replace_graph',
  'add_node',
  'update_node',
  'delete_node',
  'connect_nodes',
  'disconnect_nodes',
]);

const AUTHOR_OP_ALIASES: Record<string, string> = {
  patch_node: 'update_node',
  edit_node: 'update_node',
  modify_node: 'update_node',
  set_node: 'update_node',
  update_node_data: 'update_node',
  patch_node_data: 'update_node',
  set_node_data: 'update_node',
  upsert_node: 'update_node',
  replace_node: 'update_node',
  update: 'update_node',
  create_node: 'add_node',
  insert_node: 'add_node',
  new_node: 'add_node',
  remove_node: 'delete_node',
  add_edge: 'connect_nodes',
  create_edge: 'connect_nodes',
  insert_edge: 'connect_nodes',
  add_connection: 'connect_nodes',
  connect_node: 'connect_nodes',
  link_nodes: 'connect_nodes',
  link: 'connect_nodes',
  connect: 'connect_nodes',
  remove_edge: 'disconnect_nodes',
  delete_edge: 'disconnect_nodes',
  delete_connection: 'disconnect_nodes',
  remove_connection: 'disconnect_nodes',
  unlink_nodes: 'disconnect_nodes',
  unlink: 'disconnect_nodes',
  disconnect: 'disconnect_nodes',
  set_graph: 'replace_graph',
  update_graph: 'replace_graph',
  put_graph: 'replace_graph',
  save_graph: 'replace_graph',
};

function normalizeOpToken(raw: string): string {
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase();
}

const FIRST_LAST_FRAME_MODES = new Set([
  'first-last-frame',
  'first_last_frame',
  'flf',
  'first-last-frame-to-video',
  'first_last_frame_to_video',
]);

export function normalizeCanonicalNodeType(rawType: unknown, data: Record<string, unknown>): string {
  const candidate =
    typeof rawType === 'string' && rawType.trim()
      ? rawType.trim().toLowerCase()
      : typeof data.nodeType === 'string' && data.nodeType.trim()
        ? data.nodeType.trim().toLowerCase()
        : '';
  if (!candidate) {
    return Array.isArray(data.scriptShots) && data.scriptShots.length > 0 ? 'script' : 'text';
  }
  if (CANONICAL_TV_NODE_TYPES.has(candidate)) return candidate;
  const mapped = NODE_TYPE_ALIASES[candidate];
  if (mapped === 'text' && Array.isArray(data.scriptShots) && data.scriptShots.length > 0) {
    return 'script';
  }
  return mapped ?? 'text';
}

export function normalizePositiveDurationSeconds(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.max(1, Math.round(value));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.max(1, Math.round(parsed));
      }
    }
  }
  return undefined;
}

export function normalizeNodeDataFields(
  rawData: Record<string, unknown>,
  nodeId: string,
  nodeType?: string,
): Record<string, unknown> {
  const data: Record<string, unknown> = { ...rawData };
  for (const [key, val] of Object.entries(data)) {
    if (val === null) {
      delete data[key];
    }
  }
  if (typeof data.label !== 'string' || !data.label.trim()) {
    const alias = [data.title, data.name].find(v => typeof v === 'string' && v.trim()) as string | undefined;
    if (alias) {
      data.label = alias.trim();
    } else {
      const kind = typeof nodeType === 'string' && nodeType.trim() ? nodeType.trim() : 'node';
      data.label = `${kind} (${nodeId})`;
    }
  }
  if (typeof data.prompt !== 'string' || !data.prompt.trim()) {
    const textAlias = [data.text, data.content, data.script, data.description].find(
      v => typeof v === 'string' && v.trim(),
    ) as string | undefined;
    if (textAlias) {
      data.prompt = textAlias;
    }
  }
  if ((typeof data.model !== 'string' || !data.model.trim()) && typeof data.modelId === 'string' && data.modelId.trim()) {
    data.model = data.modelId.trim();
  }
  const normalizedDurationSec = normalizePositiveDurationSeconds(data.durationSec);
  const normalizedDurationAlias = normalizePositiveDurationSeconds(data.duration);
  if (normalizedDurationSec !== undefined) {
    data.durationSec = normalizedDurationSec;
  } else if (data.durationSec === undefined && normalizedDurationAlias !== undefined) {
    data.durationSec = normalizedDurationAlias;
  }
  if (normalizedDurationAlias !== undefined) {
    data.duration = normalizedDurationAlias;
  }
  return data;
}

export function ensureNodeLabel<
  T extends { id: string; type?: string; position?: { x: number; y: number }; data?: Record<string, unknown> },
>(node: T): T {
  const raw = node as Record<string, unknown>;
  const data: Record<string, unknown> =
    node.data && typeof node.data === 'object' && !Array.isArray(node.data) ? { ...node.data } : {};
  for (const key of FLAT_NODE_DATA_FIELDS) {
    if (raw[key] !== undefined && data[key] === undefined) {
      data[key] = raw[key];
    }
  }
  const canonicalType = normalizeCanonicalNodeType(node.type, data);
  const normalizedData = normalizeNodeDataFields(data, node.id, canonicalType);
  if (typeof normalizedData.nodeType === 'string') {
    normalizedData.nodeType = canonicalType;
  }
  const cleaned: Record<string, unknown> = {
    ...raw,
    type: canonicalType,
    data: normalizedData,
  };
  for (const key of FLAT_NODE_DATA_FIELDS) {
    delete cleaned[key];
  }
  return cleaned as T;
}

function preprocessAuthorNode(rawNode: unknown): unknown {
  if (!rawNode || typeof rawNode !== 'object' || Array.isArray(rawNode)) return rawNode;
  const rec = rawNode as Record<string, unknown>;
  const id =
    typeof rec.id === 'string' && rec.id.trim()
      ? rec.id
      : typeof rec.nodeId === 'string' && rec.nodeId.trim()
        ? rec.nodeId
        : typeof rec.id === 'number' && Number.isFinite(rec.id)
          ? String(rec.id)
          : undefined;
  const next: Record<string, unknown> = { ...rec };
  if (id !== undefined) next.id = id;
  if (next.type !== undefined && typeof next.type !== 'string') {
    delete next.type;
  }
  if (next.position === null) {
    delete next.position;
  }
  return next;
}

function preprocessAuthorEdge(rawEdge: unknown): unknown {
  if (!rawEdge || typeof rawEdge !== 'object' || Array.isArray(rawEdge)) return rawEdge;
  const rec = rawEdge as Record<string, unknown>;
  const source = [rec.source, rec.from, rec.fromNodeId, rec.fromId, rec.sourceNodeId].find(
    v => typeof v === 'string' && v.trim().length > 0,
  ) as string | undefined;
  const target = [rec.target, rec.to, rec.toNodeId, rec.toId, rec.targetNodeId].find(
    v => typeof v === 'string' && v.trim().length > 0,
  ) as string | undefined;
  const sourceHandle =
    typeof rec.sourceHandle === 'string'
      ? rec.sourceHandle
      : typeof rec.fromHandle === 'string'
        ? rec.fromHandle
        : undefined;
  const targetHandle =
    typeof rec.targetHandle === 'string'
      ? rec.targetHandle
      : typeof rec.toHandle === 'string'
        ? rec.toHandle
        : undefined;
  const cleaned: Record<string, unknown> = {
    ...rec,
    ...(source ? { source } : {}),
    ...(target ? { target } : {}),
    ...(sourceHandle !== undefined ? { sourceHandle } : {}),
    ...(targetHandle !== undefined ? { targetHandle } : {}),
  };
  for (const optionalKey of ['id', 'sourceHandle', 'targetHandle', 'label']) {
    if (cleaned[optionalKey] === null) {
      delete cleaned[optionalKey];
    }
  }
  for (const aliasKey of ['from', 'fromNodeId', 'fromId', 'sourceNodeId', 'to', 'toNodeId', 'toId', 'targetNodeId', 'fromHandle', 'toHandle']) {
    delete cleaned[aliasKey];
  }
  return cleaned;
}

function preprocessAuthorGraph(rawGraph: unknown): unknown {
  if (!rawGraph || typeof rawGraph !== 'object' || Array.isArray(rawGraph)) return rawGraph;
  const rec = rawGraph as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {
    ...rec,
    ...(Array.isArray(rec.nodes) ? { nodes: rec.nodes.map(preprocessAuthorNode) } : {}),
    ...(Array.isArray(rec.edges) ? { edges: rec.edges.map(preprocessAuthorEdge) } : {}),
  };
  for (const optionalKey of ['aspectRatio', 'targetDurationSec', 'maxDurationSec', 'consistencyLock']) {
    if (cleaned[optionalKey] === null) {
      delete cleaned[optionalKey];
    }
  }
  const normTargetDur = normalizePositiveDurationSeconds(cleaned.targetDurationSec);
  if (typeof cleaned.targetDurationSec === 'string' && normTargetDur !== undefined) {
    cleaned.targetDurationSec = normTargetDur;
  }
  const normMaxDur = normalizePositiveDurationSeconds(cleaned.maxDurationSec);
  if (typeof cleaned.maxDurationSec === 'string' && normMaxDur !== undefined) {
    cleaned.maxDurationSec = normMaxDur;
  }
  return cleaned;
}

function preprocessAuthorOperation(rawOp: unknown): unknown {
  if (!rawOp || typeof rawOp !== 'object' || Array.isArray(rawOp)) return rawOp;
  const rawRec = rawOp as Record<string, unknown>;
  const hasExplicitOp = typeof rawRec.op === 'string' && rawRec.op.trim().length > 0;
  let opSourceKey: 'op' | 'action' | 'type' | null = null;
  let rawOpName = '';
  if (hasExplicitOp) {
    opSourceKey = 'op';
    rawOpName = normalizeOpToken(rawRec.op as string);
  } else if (typeof rawRec.action === 'string' && rawRec.action.trim()) {
    opSourceKey = 'action';
    rawOpName = normalizeOpToken(rawRec.action);
  } else if (typeof rawRec.type === 'string' && rawRec.type.trim()) {
    const candidate = normalizeOpToken(rawRec.type);
    if (CANONICAL_AUTHOR_OPS.has(candidate) || Object.hasOwn(AUTHOR_OP_ALIASES, candidate)) {
      opSourceKey = 'type';
      rawOpName = candidate;
    }
  }
  const canonicalOp = CANONICAL_AUTHOR_OPS.has(rawOpName)
    ? rawOpName
    : Object.hasOwn(AUTHOR_OP_ALIASES, rawOpName)
      ? AUTHOR_OP_ALIASES[rawOpName]
      : rawRec.op;
  const rec: Record<string, unknown> = opSourceKey && opSourceKey !== 'op'
    ? (() => {
        const copy: Record<string, unknown> = { ...rawRec, op: canonicalOp };
        delete copy[opSourceKey];
        return copy;
      })()
    : canonicalOp !== rawRec.op
      ? { ...rawRec, op: canonicalOp }
      : rawRec;
  const op = rec.op;
  if (op === 'replace_graph' && rec.graph) {
    return { op: 'replace_graph', graph: preprocessAuthorGraph(rec.graph) };
  }
  if (op === 'add_node') {
    if (rec.node) {
      return { op: 'add_node', node: preprocessAuthorNode(rec.node) };
    }
    if (typeof rec.id === 'string' || typeof rec.nodeId === 'string') {
      const { op: _op, ...rest } = rec;
      return { op: 'add_node', node: preprocessAuthorNode(rest) };
    }
  }
  if (op === 'update_node') {
    const nodeObj = rec.node && typeof rec.node === 'object' && !Array.isArray(rec.node)
      ? (rec.node as Record<string, unknown>)
      : undefined;
    const nodeId = typeof rec.nodeId === 'string'
      ? rec.nodeId
      : typeof rec.id === 'string'
        ? rec.id
        : typeof rec.node_id === 'string'
          ? rec.node_id
          : typeof nodeObj?.id === 'string'
            ? nodeObj.id
            : undefined;
    const patchCandidate = [rec.patch, rec.updates, rec.fields].find(
      v => v && typeof v === 'object' && !Array.isArray(v),
    ) as Record<string, unknown> | undefined;
    const unwrappedPatch =
      patchCandidate?.data && typeof patchCandidate.data === 'object' && !Array.isArray(patchCandidate.data)
        ? (patchCandidate.data as Record<string, unknown>)
        : patchCandidate;
    const rawData = rec.data && typeof rec.data === 'object' && !Array.isArray(rec.data)
      ? (rec.data as Record<string, unknown>)
      : unwrappedPatch
        ? unwrappedPatch
        : nodeObj?.data && typeof nodeObj.data === 'object' && !Array.isArray(nodeObj.data)
          ? (nodeObj.data as Record<string, unknown>)
          : undefined;
    const patch: Record<string, unknown> = rawData ? { ...rawData } : {};
    for (const key of FLAT_NODE_DATA_FIELDS) {
      if (rec[key] !== undefined && patch[key] === undefined) patch[key] = rec[key];
      if (nodeObj?.[key] !== undefined && patch[key] === undefined) patch[key] = nodeObj[key];
    }
    const position =
      (nodeObj?.position && typeof nodeObj.position === 'object' && !Array.isArray(nodeObj.position)
        ? nodeObj.position
        : rec.position && typeof rec.position === 'object' && !Array.isArray(rec.position)
          ? rec.position
          : undefined);
    if (nodeId && (Object.keys(patch).length > 0 || position)) {
      return {
        op: 'update_node',
        nodeId,
        ...(Object.keys(patch).length > 0 ? { data: patch } : {}),
        ...(position ? { node: { id: nodeId, position, data: {} } } : {}),
      };
    }
  }
  if (op === 'delete_node') {
    const targetId = [rec.nodeId, rec.id, rec.node_id].find(v => typeof v === 'string' && v.trim()) as string | undefined;
    if (targetId) return { op: 'delete_node', nodeId: targetId };
  }
  if (op === 'connect_nodes') {
    const rawEdge = rec.edge && typeof rec.edge === 'object' && !Array.isArray(rec.edge)
      ? (rec.edge as Record<string, unknown>)
      : undefined;
    const mergedEdgeCandidate: Record<string, unknown> = {
      ...(rawEdge ?? {}),
      ...(rawEdge?.source === undefined && rec.source !== undefined ? { source: rec.source } : {}),
      ...(rawEdge?.from === undefined && rec.from !== undefined ? { from: rec.from } : {}),
      ...(rawEdge?.fromNodeId === undefined && rec.fromNodeId !== undefined ? { fromNodeId: rec.fromNodeId } : {}),
      ...(rawEdge?.fromId === undefined && rec.fromId !== undefined ? { fromId: rec.fromId } : {}),
      ...(rawEdge?.sourceNodeId === undefined && rec.sourceNodeId !== undefined ? { sourceNodeId: rec.sourceNodeId } : {}),
      ...(rawEdge?.target === undefined && rec.target !== undefined ? { target: rec.target } : {}),
      ...(rawEdge?.to === undefined && rec.to !== undefined ? { to: rec.to } : {}),
      ...(rawEdge?.toNodeId === undefined && rec.toNodeId !== undefined ? { toNodeId: rec.toNodeId } : {}),
      ...(rawEdge?.toId === undefined && rec.toId !== undefined ? { toId: rec.toId } : {}),
      ...(rawEdge?.targetNodeId === undefined && rec.targetNodeId !== undefined ? { targetNodeId: rec.targetNodeId } : {}),
      ...(rawEdge?.id === undefined && typeof rec.id === 'string' ? { id: rec.id } : {}),
      ...(rawEdge?.id === undefined && typeof rec.edgeId === 'string' ? { id: rec.edgeId } : {}),
      ...(rawEdge?.sourceHandle === undefined && typeof rec.sourceHandle === 'string'
        ? { sourceHandle: rec.sourceHandle }
        : rawEdge?.sourceHandle === undefined && typeof rec.fromHandle === 'string'
          ? { sourceHandle: rec.fromHandle }
          : {}),
      ...(rawEdge?.targetHandle === undefined && typeof rec.targetHandle === 'string'
        ? { targetHandle: rec.targetHandle }
        : rawEdge?.targetHandle === undefined && typeof rec.toHandle === 'string'
          ? { targetHandle: rec.toHandle }
          : {}),
      ...(rawEdge?.label === undefined && typeof rec.label === 'string' ? { label: rec.label } : {}),
    };
    const normalizedEdge = preprocessAuthorEdge(mergedEdgeCandidate) as Record<string, unknown>;
    if (rawEdge || (typeof normalizedEdge.source === 'string' && typeof normalizedEdge.target === 'string')) {
      return { op: 'connect_nodes', edge: normalizedEdge };
    }
  }
  if (op === 'disconnect_nodes') {
    const rawEdge = rec.edge && typeof rec.edge === 'object' && !Array.isArray(rec.edge)
      ? (rec.edge as Record<string, unknown>)
      : undefined;
    const edgeId = [rec.edgeId, rec.id, rawEdge?.id].find(v => typeof v === 'string' && v.trim()) as string | undefined;
    const source = [
      rec.source, rec.from, rec.fromNodeId, rec.fromId, rec.sourceNodeId,
      rawEdge?.source, rawEdge?.from, rawEdge?.fromNodeId, rawEdge?.fromId, rawEdge?.sourceNodeId,
    ].find(v => typeof v === 'string' && v.trim()) as string | undefined;
    const target = [
      rec.target, rec.to, rec.toNodeId, rec.toId, rec.targetNodeId,
      rawEdge?.target, rawEdge?.to, rawEdge?.toNodeId, rawEdge?.toId, rawEdge?.targetNodeId,
    ].find(v => typeof v === 'string' && v.trim()) as string | undefined;
    if (edgeId || (source && target)) {
      return {
        op: 'disconnect_nodes',
        ...(edgeId ? { edgeId } : {}),
        ...(source ? { source } : {}),
        ...(target ? { target } : {}),
      };
    }
  }
  return rec;
}

export function preprocessAuthorRequestBody(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const rec = raw as Record<string, unknown>;
  return {
    ...rec,
    ...(rec.graph !== undefined ? { graph: preprocessAuthorGraph(rec.graph) } : {}),
    ...(Array.isArray(rec.operations) ? { operations: rec.operations.map(preprocessAuthorOperation) } : {}),
  };
}

export function assignDefaultDagPositions<
  N extends { id: string; position?: { x: number; y: number } },
  E extends { source: string; target: string },
>(nodes: N[], edges: E[]): N[] {
  if (!nodes.some(n => !n.position)) return nodes;
  const idSet = new Set(nodes.map(n => n.id));
  const parents = new Map<string, string[]>();
  for (const n of nodes) parents.set(n.id, []);
  for (const e of edges) {
    if (idSet.has(e.source) && idSet.has(e.target) && e.source !== e.target) {
      parents.get(e.target)!.push(e.source);
    }
  }
  const depthMemo = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (id: string): number => {
    const cached = depthMemo.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let maxParent = -1;
    for (const p of parents.get(id) ?? []) {
      maxParent = Math.max(maxParent, depthOf(p));
    }
    visiting.delete(id);
    const d = maxParent + 1;
    depthMemo.set(id, d);
    return d;
  };
  const colRows = new Map<number, number>();
  return nodes.map(n => {
    if (n.position) return n;
    const col = depthOf(n.id);
    const row = colRows.get(col) ?? 0;
    colRows.set(col, row + 1);
    return {
      ...n,
      position: {
        x: 120 + col * 440,
        y: 120 + row * 380,
      },
    };
  });
}

/**
 * Single-layer deterministic normalization applied immediately before persisting
 * authored graphs:
 * - Normalizes legacy image mode `image-edit` -> canonical `image-to-image` on image nodes.
 * - Normalizes legacy edge target handle `end_frame` -> canonical `last_frame` on `first-last-frame` video nodes.
 */
export function normalizeAuthorGraph(graph: TvCanvasGraphDocument): TvCanvasGraphDocument {
  const firstLastFrameVideoIds = new Set<string>();
  const canvasAspectRatio =
    typeof graph.aspectRatio === 'string' && graph.aspectRatio.trim()
      ? graph.aspectRatio.trim()
      : undefined;
  const nodes = graph.nodes.map(node => {
    const labeled = ensureNodeLabel(node);
    const data = { ...labeled.data };
    const type = String(labeled.type ?? data.nodeType ?? '').trim().toLowerCase();
    if (type === 'image') {
      if (typeof data.mode === 'string' && data.mode.trim().toLowerCase() === 'image-edit') {
        data.mode = 'image-to-image';
      }
      if (typeof data.imageMode === 'string' && data.imageMode.trim().toLowerCase() === 'image-edit') {
        data.imageMode = 'image-to-image';
      }
      // Inherit canvas aspect ratio onto image nodes that omit an explicit ratio (OPEND-8741).
      if (canvasAspectRatio && (typeof data.aspectRatio !== 'string' || !data.aspectRatio.trim())) {
        data.aspectRatio = canvasAspectRatio;
      }
    } else if (type === 'video') {
      const mode = String(data.mode ?? data.videoMode ?? '').trim().toLowerCase();
      if (FIRST_LAST_FRAME_MODES.has(mode)) {
        firstLastFrameVideoIds.add(labeled.id);
      }
      // Inherit canvas aspect ratio onto video nodes that omit an explicit ratio (OPEND-8741).
      if (canvasAspectRatio && (typeof data.aspectRatio !== 'string' || !data.aspectRatio.trim())) {
        data.aspectRatio = canvasAspectRatio;
      }
    }
    return { ...labeled, data };
  });

  const edges = graph.edges.map((edge, idx) => {
    const withId =
      typeof edge.id === 'string' && edge.id.trim()
        ? edge
        : { ...edge, id: `e-${edge.source}-${edge.target}-${idx}` };
    if (
      firstLastFrameVideoIds.has(withId.target)
      && typeof withId.targetHandle === 'string'
      && withId.targetHandle.trim().toLowerCase() === 'end_frame'
    ) {
      return { ...withId, targetHandle: 'last_frame' };
    }
    return withId;
  });

  return { ...graph, nodes, edges };
}
