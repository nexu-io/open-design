import type { CloudCanvas } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import type {
  AspectRatio,
  CanvasDocument,
  CanvasNode,
  CanvasNodeData,
  ProjectMetadata,
} from '../../../../../packages/opentv-shared/types.ts';
import { hasUnconfirmedNodes } from '../store/canvasBase.ts';
import { cloudSignal } from './cloud.ts';
import { canNodeCarryProjectAspectRatio } from '../utils/nodeParamVisibility.ts';

type ProjectKind = ProjectMetadata['kind'];

export type CloudRequest = <T>(path: string, init?: RequestInit) => Promise<T>;
export type CanvasRow = CloudCanvas & { id: string };
export type ProjectRow = Pick<ProjectMetadata, 'id' | 'name' | 'createdAt'> &
  Partial<
    Pick<
      ProjectMetadata,
      | 'kind'
      | 'creationSource'
      | 'aspectRatio'
      | 'description'
      | 'tags'
      | 'totalCostUsd'
      | 'updatedAt'
      | 'activeCanvasId'
      | 'visibility'
      | 'isOwner'
      | 'ownerName'
      | 'ownerAvatarUrl'
    >
  >;

const VALID_ASPECT_RATIOS = new Set<AspectRatio>(['9:16', '16:9', '1:1', '4:3', '3:4', '21:9']);
const VALID_PROJECT_KINDS = new Set<ProjectKind>([
  'short-drama',
  'comic-drama',
  'video',
  'custom',
]);
const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safePosition(
  pos: { x?: unknown; y?: unknown } | null | undefined,
): { x: number; y: number } {
  const x = typeof pos?.x === 'number' && Number.isFinite(pos.x) ? pos.x : 0;
  const y = typeof pos?.y === 'number' && Number.isFinite(pos.y) ? pos.y : 0;
  return { x, y };
}

export function normalizeCanvasNode(
  raw: CanvasNode,
  overridePos?: { x: number; y: number } | null,
): CanvasNode {
  const rawData =
    raw.data && typeof raw.data === 'object' ? (raw.data as CanvasNodeData) : ({} as CanvasNodeData);
  const data: CanvasNodeData =
    'scriptShots' in rawData && rawData.scriptShots !== undefined && !Array.isArray(rawData.scriptShots)
      ? { ...rawData, scriptShots: undefined }
      : { ...rawData };
  return {
    ...raw,
    position: safePosition(overridePos ?? raw.position),
    data,
  };
}

function inferAspectRatioFromDocs(docs: CanvasDocument[]): AspectRatio | undefined {
  for (const doc of docs) {
    const docRatio = (doc as Partial<CanvasDocument> & { aspectRatio?: unknown }).aspectRatio;
    if (typeof docRatio === 'string' && VALID_ASPECT_RATIOS.has(docRatio as AspectRatio)) {
      return docRatio as AspectRatio;
    }
    for (const node of doc.nodes) {
      if (!canNodeCarryProjectAspectRatio(node.type ?? node.data?.nodeType)) continue;
      const ratio = node.data?.aspectRatio;
      if (typeof ratio === 'string' && VALID_ASPECT_RATIOS.has(ratio as AspectRatio)) {
        return ratio as AspectRatio;
      }
    }
  }
  return undefined;
}

function resolveCanvasDisplayName(rawName: unknown, rowId: string, order?: number): string {
  const trimmed = typeof rawName === 'string' ? rawName.trim() : '';
  if (trimmed && trimmed !== rowId && !UUID_LIKE_RE.test(trimmed)) {
    return trimmed;
  }
  return typeof order === 'number' ? `Canvas ${order + 1}` : 'Canvas 1';
}

function inferProjectKindFromDocs(docs: CanvasDocument[]): ProjectKind | undefined {
  for (const doc of docs) {
    const raw = (doc as Partial<CanvasDocument> & { projectKind?: unknown }).projectKind;
    if (typeof raw === 'string' && VALID_PROJECT_KINDS.has(raw as ProjectKind)) {
      return raw as ProjectKind;
    }
  }
  return undefined;
}

export function projectDocument(row: ProjectRow, docs: CanvasDocument[] = []): ProjectMetadata {
  const aspectRatio: AspectRatio =
    row.aspectRatio && VALID_ASPECT_RATIOS.has(row.aspectRatio)
      ? row.aspectRatio
      : inferAspectRatioFromDocs(docs) ?? '9:16';
  const kind: ProjectKind =
    row.kind && VALID_PROJECT_KINDS.has(row.kind)
      ? row.kind
      : inferProjectKindFromDocs(docs) ?? 'short-drama';
  const resolvedActiveCanvasId =
    row.activeCanvasId && (!docs.length || docs.some((doc) => doc.id === row.activeCanvasId))
      ? row.activeCanvasId
      : docs[0]?.id || '';
  return {
    rootDir: '',
    totalCostUsd: 0,
    updatedAt: row.updatedAt ?? row.createdAt,
    ...row,
    kind,
    aspectRatio,
    activeCanvasId: resolvedActiveCanvasId,
    canvases: docs.map(({ id, name, updatedAt, nodes }, order) => ({
      id,
      name: resolveCanvasDisplayName(name, id, order),
      updatedAt,
      order,
      nodeCount: Array.isArray(nodes) ? nodes.length : 0,
      file: '',
    })),
  };
}

export function canvasDocument(projectId: string, row: CanvasRow, order?: number): CanvasDocument {
  const graph = (row.graph && typeof row.graph === 'object' ? row.graph : {}) as Partial<CanvasDocument>;
  const now = new Date().toISOString();
  const rawNodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  const rawEdges = Array.isArray(graph.edges) ? graph.edges : [];
  const positions = row.nodePositions && typeof row.nodePositions === 'object' ? row.nodePositions : {};
  return {
    ...graph,
    id: row.id,
    projectId,
    revision: row.revision,
    name: resolveCanvasDisplayName(graph.name, row.id, order),
    createdAt: graph.createdAt ?? now,
    updatedAt: now,
    edges: rawEdges.filter((edge): edge is CanvasDocument['edges'][number] => Boolean(edge && typeof edge === 'object')),
    nodes: rawNodes
      .filter((node): node is CanvasNode => Boolean(node && typeof node === 'object'))
      .map((node) => normalizeCanvasNode(node, positions[node.id])),
  };
}

export function createdProject(data: { project: ProjectRow; canvas: CanvasRow }) {
  const canvas = canvasDocument(data.project.id, data.canvas, 0);
  return { project: projectDocument(data.project, [canvas]), canvas, draftScope: undefined };
}

// Never let a whole-graph write put stale drag coordinates back into the database.
function structure(doc: CanvasDocument) {
  const { id: _id, revision: _revision, projectId: _project, createdAt: _created,
    updatedAt: _updated, nodes, viewport: _viewport, ...fields } = doc;
  return { ...fields, nodes: nodes.map(({ position: _position, ...node }) => node) };
}

export async function writeCloudCanvas(request: CloudRequest, doc: CanvasDocument, base?: CanvasDocument) {
  const path = '/projects/' + encodeURIComponent(doc.projectId) + '/canvases/' + encodeURIComponent(doc.id);
  const signal = cloudSignal();
  const graph = structure(doc);
  const before = new Map(base?.nodes.map(node => [node.id, safePosition(node.position)]));
  const positions = Object.fromEntries(doc.nodes.flatMap(({ id, position }) => {
    const safe = safePosition(position);
    const old = before.get(id);
    return old?.x === safe.x && old.y === safe.y ? [] : [[id, safe]];
  }));
  let revision = doc.revision;
  if (!revision || (base && (base.id !== doc.id || base.projectId !== doc.projectId || base.revision !== revision))) {
    throw new Error('Canvas save requires a matching revision');
  }
  if (!base || JSON.stringify(structure(base)) !== JSON.stringify(graph)) {
    const ids = new Set(doc.nodes.map(node => node.id));
    const deletedNodeIds = base?.nodes.filter(node => !ids.has(node.id)).map(node => node.id);
    const saved = await request<CanvasRow>(path, {
      method: 'PUT', body: JSON.stringify({ revision, graph, deletedNodeIds }), signal,
    });
    signal?.throwIfAborted();
    if (saved.id !== doc.id || !saved.revision || BigInt(saved.revision) < BigInt(revision) ||
        hasUnconfirmedNodes({ ...doc, revision: saved.revision }, canvasDocument(doc.projectId, saved))) {
      throw new Error('Canvas save did not acknowledge the submitted nodes');
    }
    revision = saved.revision;
  }
  if (Object.keys(positions).length) {
    signal?.throwIfAborted();
    // PATCH acknowledges positions only. A different returned revision belongs
    // to a concurrent structural editor and must not become our next PUT base.
    await request(path + '/positions', { method: 'PATCH', body: JSON.stringify({ positions }), signal });
  }
  return { ...doc, revision };
}
