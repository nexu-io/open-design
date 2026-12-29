import type {
  AspectRatio,
  AssetRef,
  CanvasDocument,
  CanvasNode,
  CanvasNodeData,
  StoryEntity,
} from '../../../../../opentv-shared/types.ts';

export type ImageNodeRole = 'character' | 'scene' | 'keyframe' | 'general';

export type AspectRatioSource = 'node' | 'canvas' | 'default';

export interface EffectiveAspectRatioResolution {
  targetRatio: AspectRatio;
  source: AspectRatioSource;
}

export interface AspectRatioMismatch {
  expected: AspectRatio;
  actual: string;
  width: number;
  height: number;
}

export interface ScriptToAnchorViolation {
  targetRole: 'character' | 'scene';
}

export type CanvasAuditIssueKind =
  | 'script_to_anchor_edge'
  | 'aspect_ratio_mismatch'
  | 'keyframe_missing_anchor_ref';

export type CanvasAuditSeverity = 'error' | 'warning';

export interface CanvasAuditIssue {
  id: string;
  kind: CanvasAuditIssueKind;
  severity: CanvasAuditSeverity;
  nodeId: string;
  nodeLabel: string;
  edgeId?: string;
  sourceNodeId?: string;
  sourceNodeLabel?: string;
  targetRole?: 'character' | 'scene';
  expectedAspect?: AspectRatio;
  actualAspect?: string;
  width?: number;
  height?: number;
  missingKind?: 'anchor' | 'character' | 'scene';
}

export interface CanvasAuditSummary {
  issues: CanvasAuditIssue[];
  errorCount: number;
  warningCount: number;
}

type ConcreteAspectRatio = Exclude<AspectRatio, 'auto'>;

const CONCRETE_ASPECT_RATIOS: Readonly<Record<ConcreteAspectRatio, number>> = {
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
  '4:3': 4 / 3,
  '3:4': 3 / 4,
  '21:9': 21 / 9,
  '2.39:1': 2.39,
  '3:2': 3 / 2,
  '2:3': 2 / 3,
};

const CONCRETE_ASPECT_RATIO_ENTRIES = Object.entries(CONCRETE_ASPECT_RATIOS) as ReadonlyArray<
  [ConcreteAspectRatio, number]
>;

const MISMATCH_LOG_TOLERANCE = 0.12;

const KEYFRAME_ID_RE = /(?:^|[_-])(k\d+|kf\d*|keyframe\d*|shot[_-]?\d+|s\d+[_-]?k\d*|frame\d*)(?:$|[_-])/i;
const KEYFRAME_LABEL_RE = /(?:keyframe|shot\s*\d+|关键帧|分镜图|首帧|尾帧|镜头\s*\d+|镜\d+)/i;
const CHARACTER_ID_RE = /(?:^|[_-])(char|character|cast|hero|protagonist|role|actor|avatar|turnaround)(?:$|[_-\d])/i;
const CHARACTER_LABEL_RE = /(?:character|turnaround|cast|portrait\s*sheet|char\s*sheet|角色|三视图|定妆|人设|人物设定|主角)/i;
const SCENE_ID_RE = /(?:^|[_-])(scene|env|environment|location|bg|backdrop|setting|world)(?:$|[_-\d])/i;
const SCENE_LABEL_RE = /(?:scene\s*anchor|scene\s*sheet|environment|location\s*ref|场景设定|场景锚点|环境设定|背景设定|主场景)/i;

function isConcreteAspectRatio(value: unknown): value is ConcreteAspectRatio {
  return typeof value === 'string' && value in CONCRETE_ASPECT_RATIOS;
}

function formatMeasuredAspectRatio(width: number, height: number): string {
  const ratio = width / height;
  if (ratio >= 1) {
    const rounded = Math.round(ratio * 100) / 100;
    return `${Number.isInteger(rounded) ? rounded : Number(rounded.toFixed(2))}:1`;
  }
  const inverse = Math.round((height / width) * 100) / 100;
  return `1:${Number.isInteger(inverse) ? inverse : Number(inverse.toFixed(2))}`;
}

function inferActualAspectLabel(
  width: number,
  height: number,
  targetRatio: ConcreteAspectRatio,
): string {
  const actualNumeric = width / height;
  let bestLabel: ConcreteAspectRatio = CONCRETE_ASPECT_RATIO_ENTRIES[0][0];
  let bestDiff = Math.abs(Math.log(actualNumeric / CONCRETE_ASPECT_RATIO_ENTRIES[0][1]));
  for (let i = 1; i < CONCRETE_ASPECT_RATIO_ENTRIES.length; i++) {
    const [label, ratio] = CONCRETE_ASPECT_RATIO_ENTRIES[i];
    const diff = Math.abs(Math.log(actualNumeric / ratio));
    if (diff < bestDiff) {
      bestLabel = label;
      bestDiff = diff;
    }
  }
  if (bestLabel !== targetRatio && bestDiff <= MISMATCH_LOG_TOLERANCE) {
    return bestLabel;
  }
  return formatMeasuredAspectRatio(width, height);
}

function asMetadataRecord(node: Pick<CanvasNode, 'data'>): Record<string, unknown> {
  return (node.data && typeof node.data === 'object'
    ? node.data
    : {}) as unknown as Record<string, unknown>;
}

/**
 * Resolves the concrete target aspect ratio declared on the canvas or project.
 * Canvas-level `aspectRatio` takes precedence over `projectAspectRatio`.
 */
export function resolveCanvasTargetAspectRatio(
  canvas?: (Partial<CanvasDocument> & { aspectRatio?: AspectRatio }) | null,
  projectAspectRatio?: AspectRatio,
): AspectRatio | undefined {
  const canvasRatio = (canvas as (Partial<CanvasDocument> & { aspectRatio?: unknown }) | null | undefined)
    ?.aspectRatio;
  if (isConcreteAspectRatio(canvasRatio)) {
    return canvasRatio;
  }
  if (isConcreteAspectRatio(projectAspectRatio)) {
    return projectAspectRatio;
  }
  return undefined;
}

/**
 * Resolves the effective aspect ratio for a node.
 * Preserves explicit `'auto'` on the node as `source: 'node'` so Auto stays selectable
 * and is never falsely flagged as a mismatch. Only inherits `canvas.aspectRatio ?? projectAspectRatio`
 * when `nodeData.aspectRatio` is unset (`undefined` or empty).
 */
export function resolveEffectiveNodeAspectRatio(
  nodeData: Pick<CanvasNodeData, 'aspectRatio'> | null | undefined,
  canvasAspectRatio?: AspectRatio,
  projectAspectRatio?: AspectRatio,
): EffectiveAspectRatioResolution {
  const raw = typeof nodeData?.aspectRatio === 'string' ? nodeData.aspectRatio.trim() : '';
  if (raw === 'auto' || isConcreteAspectRatio(raw)) {
    return { targetRatio: raw as AspectRatio, source: 'node' };
  }
  if (isConcreteAspectRatio(canvasAspectRatio)) {
    return { targetRatio: canvasAspectRatio, source: 'canvas' };
  }
  if (isConcreteAspectRatio(projectAspectRatio)) {
    return { targetRatio: projectAspectRatio, source: 'canvas' };
  }
  return { targetRatio: '9:16', source: 'default' };
}

/**
 * Compares rendered output pixel dimensions against a concrete target aspect ratio.
 * Returns null when target is `'auto'` or dimensions are unavailable.
 */
export function detectAspectRatioMismatch(params: {
  targetRatio?: AspectRatio;
  width?: number;
  height?: number;
}): AspectRatioMismatch | null {
  const { targetRatio, width, height } = params;
  if (!isConcreteAspectRatio(targetRatio)) return null;
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  const expectedNumeric = CONCRETE_ASPECT_RATIOS[targetRatio];
  const actualNumeric = width / height;
  if (Math.abs(Math.log(actualNumeric / expectedNumeric)) <= MISMATCH_LOG_TOLERANCE) {
    return null;
  }
  const actual = inferActualAspectLabel(width, height, targetRatio);
  return {
    expected: targetRatio,
    actual,
    width: Math.round(width),
    height: Math.round(height),
  };
}

/**
 * Classifies an image node into `'character' | 'scene' | 'keyframe' | 'general'`.
 * Explicit metadata and entity/consistencyLock bindings take precedence, followed by
 * shot-keyframe guards, followed by cautious ID/label heuristics.
 */
export function classifyImageNodeRole(
  node: CanvasNode,
  canvas?: Pick<CanvasDocument, 'nodes' | 'edges' | 'consistencyLock'> | null,
  entities?: ReadonlyArray<StoryEntity>,
): ImageNodeRole {
  if (node.type !== 'image') return 'general';

  const meta = asMetadataRecord(node);
  const role = typeof meta.role === 'string' ? meta.role.trim().toLowerCase() : '';
  const stage = typeof meta.stage === 'string' ? meta.stage.trim().toLowerCase() : '';
  const entityKind = typeof meta.entityKind === 'string' ? meta.entityKind.trim().toLowerCase() : '';

  if (
    role === 'character' ||
    role === 'character-anchor' ||
    role === 'character_anchor' ||
    role === 'character_sheet' ||
    role === 'turnaround' ||
    entityKind === 'character'
  ) {
    return 'character';
  }
  if (
    role === 'scene' ||
    role === 'scene-anchor' ||
    role === 'scene_anchor' ||
    role === 'environment' ||
    role === 'location' ||
    entityKind === 'location' ||
    entityKind === 'scene'
  ) {
    return 'scene';
  }

  if (entities?.length) {
    const matchedEntity = entities.find((e) => e.refNodeId === node.id);
    if (matchedEntity?.kind === 'character') return 'character';
    if (matchedEntity?.kind === 'scene') return 'scene';
  }

  const lock = canvas?.consistencyLock;
  if (lock?.characterIds?.includes(node.id)) return 'character';

  if (
    role === 'keyframe' ||
    role === 'shot' ||
    role === 'first_frame' ||
    role === 'last_frame' ||
    stage === 'keyframes' ||
    stage === 'keyframe' ||
    stage === 'shots'
  ) {
    return 'keyframe';
  }

  const edges = canvas?.edges ?? [];
  const nodeById = new Map((canvas?.nodes ?? []).map((n) => [n.id, n]));
  const feedsVideoOrEditor = edges.some((edge) => {
    if (edge.source !== node.id) return false;
    const tgt = nodeById.get(edge.target);
    if (!tgt) return false;
    if (tgt.type === 'editor') return true;
    if (tgt.type === 'video') {
      const h = (edge.targetHandle ?? '').trim().toLowerCase();
      return !h || h === 'in' || h === 'first_frame' || h === 'last_frame' || h === 'image';
    }
    return false;
  });

  const idText = node.id.trim();
  const labelText = (node.data?.label ?? '').trim();

  if (KEYFRAME_ID_RE.test(idText) || KEYFRAME_LABEL_RE.test(labelText)) {
    return 'keyframe';
  }

  if (CHARACTER_ID_RE.test(idText) || CHARACTER_LABEL_RE.test(labelText)) {
    return 'character';
  }
  if (SCENE_ID_RE.test(idText) || SCENE_LABEL_RE.test(labelText)) {
    return 'scene';
  }

  if (feedsVideoOrEditor) {
    return 'keyframe';
  }

  return 'general';
}

/**
 * Returns a violation descriptor if wiring `sourceNode -> targetNode` directly connects
 * a `script` node into a `character` or `scene` anchor image node.
 */
export function getScriptToAnchorViolation(
  sourceNode: CanvasNode | undefined,
  targetNode: CanvasNode | undefined,
  canvas?: Pick<CanvasDocument, 'nodes' | 'edges' | 'consistencyLock'> | null,
  entities?: ReadonlyArray<StoryEntity>,
): ScriptToAnchorViolation | null {
  if (!sourceNode || !targetNode) return null;
  if (sourceNode.type !== 'script' || targetNode.type !== 'image') return null;
  const targetRole = classifyImageNodeRole(targetNode, canvas, entities);
  if (targetRole === 'character' || targetRole === 'scene') {
    return { targetRole };
  }
  return null;
}

function resolvePrimaryOutputDimensions(
  node: CanvasNode,
): { width: number; height: number } | null {
  const outputs = node.data?.outputAssets ?? [];
  const primary: AssetRef | undefined =
    node.type === 'video' || node.type === 'editor'
      ? outputs.find((a) => a.kind === 'video') ?? outputs[0]
      : outputs.find((a) => a.kind === 'image') ?? outputs[0];
  if (
    primary &&
    typeof primary.width === 'number' &&
    typeof primary.height === 'number' &&
    primary.width > 0 &&
    primary.height > 0
  ) {
    return { width: primary.width, height: primary.height };
  }
  return null;
}

/**
 * Runs a fast O(N+E) deterministic structural audit over a canvas document:
 * 1. `script_to_anchor_edge` (error): script wired directly into a character/scene anchor image.
 * 2. `aspect_ratio_mismatch` (warning): completed visual output pixels mismatch effective ratio.
 * 3. `keyframe_missing_anchor_ref` (warning): shot keyframe missing upstream character/scene anchor
 *    when the canvas defines anchors (upstream `stage3d` satisfies `'scene'` coverage).
 */
export function auditCanvasGraph(
  canvas: Pick<CanvasDocument, 'nodes' | 'edges' | 'consistencyLock'> & { aspectRatio?: AspectRatio } | null | undefined,
  options: {
    projectAspectRatio?: AspectRatio;
    entities?: ReadonlyArray<StoryEntity>;
  } = {},
): CanvasAuditSummary {
  if (!canvas?.nodes?.length) {
    return { issues: [], errorCount: 0, warningCount: 0 };
  }

  const issues: CanvasAuditIssue[] = [];
  const nodes = canvas.nodes;
  const edges = canvas.edges ?? [];
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const canvasTargetAspect = resolveCanvasTargetAspectRatio(canvas, options.projectAspectRatio);

  const roleByNodeId = new Map<string, ImageNodeRole>();
  let hasCharacterAnchor = false;
  let hasSceneAnchor = false;
  for (const node of nodes) {
    if (node.type === 'image') {
      const role = classifyImageNodeRole(node, canvas, options.entities);
      roleByNodeId.set(node.id, role);
      if (role === 'character') hasCharacterAnchor = true;
      if (role === 'scene') hasSceneAnchor = true;
    }
  }

  // 1. Polluted script -> anchor edges
  for (const edge of edges) {
    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);
    const violation = getScriptToAnchorViolation(src, tgt, canvas, options.entities);
    if (violation && src && tgt) {
      issues.push({
        id: `script-anchor:${edge.id}`,
        kind: 'script_to_anchor_edge',
        severity: 'error',
        nodeId: tgt.id,
        nodeLabel: tgt.data?.label || tgt.id,
        edgeId: edge.id,
        sourceNodeId: src.id,
        sourceNodeLabel: src.data?.label || src.id,
        targetRole: violation.targetRole,
      });
    }
  }

  // 2. Aspect ratio mismatches on completed visual nodes (skipping explicit 'auto')
  for (const node of nodes) {
    if (node.type !== 'image' && node.type !== 'video' && node.type !== 'editor') continue;
    const dims = resolvePrimaryOutputDimensions(node);
    if (!dims) continue;
    const effective = resolveEffectiveNodeAspectRatio(
      node.type === 'editor' && node.data?.editorTimeline?.aspectRatio
        ? { aspectRatio: node.data.editorTimeline.aspectRatio }
        : node.data,
      canvasTargetAspect,
      options.projectAspectRatio,
    );
    const mismatch = detectAspectRatioMismatch({
      targetRatio: effective.targetRatio,
      width: dims.width,
      height: dims.height,
    });
    if (mismatch) {
      issues.push({
        id: `aspect-mismatch:${node.id}`,
        kind: 'aspect_ratio_mismatch',
        severity: 'warning',
        nodeId: node.id,
        nodeLabel: node.data?.label || node.id,
        expectedAspect: mismatch.expected,
        actualAspect: mismatch.actual,
        width: mismatch.width,
        height: mismatch.height,
      });
    }
  }

  // 3. Keyframe missing upstream anchor reference (only when canvas actually defines anchors)
  if (hasCharacterAnchor || hasSceneAnchor) {
    const incomingByTarget = new Map<string, CanvasNode[]>();
    for (const edge of edges) {
      const src = nodeById.get(edge.source);
      if (!src) continue;
      const list = incomingByTarget.get(edge.target) ?? [];
      list.push(src);
      incomingByTarget.set(edge.target, list);
    }

    for (const node of nodes) {
      if (node.type !== 'image') continue;
      if (roleByNodeId.get(node.id) !== 'keyframe') continue;

      const hasUploadedImageRef = (node.data?.inputAssets ?? []).some((a) => a.kind === 'image');
      if (hasUploadedImageRef) continue;

      const incoming = incomingByTarget.get(node.id) ?? [];
      let linkedCharacter = false;
      let linkedScene = false;
      let linkedVisualRef = false;

      for (const src of incoming) {
        if (src.type === 'stage3d') {
          linkedScene = true;
          linkedVisualRef = true;
          continue;
        }
        if (src.type === 'image') {
          linkedVisualRef = true;
          const srcRole = roleByNodeId.get(src.id);
          if (srcRole === 'character') linkedCharacter = true;
          else if (srcRole === 'scene') linkedScene = true;
        }
      }

      if (linkedVisualRef) {
        // Keyframe already has a wired visual reference; only warn if it completely lacks any visual anchor.
        continue;
      }

      const missingKind: 'anchor' | 'character' | 'scene' =
        hasCharacterAnchor && hasSceneAnchor
          ? !linkedCharacter && !linkedScene
            ? 'anchor'
            : !linkedCharacter
              ? 'character'
              : 'scene'
          : hasCharacterAnchor
            ? 'character'
            : 'scene';

      issues.push({
        id: `keyframe-anchor:${node.id}`,
        kind: 'keyframe_missing_anchor_ref',
        severity: 'warning',
        nodeId: node.id,
        nodeLabel: node.data?.label || node.id,
        missingKind,
      });
    }
  }

  let errorCount = 0;
  let warningCount = 0;
  for (const issue of issues) {
    if (issue.severity === 'error') errorCount += 1;
    else warningCount += 1;
  }

  return { issues, errorCount, warningCount };
}
