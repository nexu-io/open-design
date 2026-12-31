/**
 * Deterministic, read-only TV Studio verifiers (`canvas_audit` & `interactive_audit`).
 *
 * Pure analysis with zero side effects, zero network I/O, and zero paid calls.
 * Respects `tests/opentv-architecture-boundary.test.ts` (imports pure types from
 * `packages/opentv-contracts` only).
 */
import {
  CANONICAL_TV_NODE_TYPES,
  type TvCanvasGraphDocument,
  type TvCanvasGraphEdge,
  type TvCanvasGraphNode,
  type TvInternalInteractiveScene,
  type TvInternalInteractiveStoryGraph,
  type TvInternalModelCapabilityHint,
} from '../../packages/opentv-contracts/index.ts';

export type TvAuditSeverity = 'error' | 'warning';

export interface TvAuditIssue {
  readonly code: string;
  readonly severity: TvAuditSeverity;
  readonly message: string;
  readonly fixHint: string;
  readonly nodeId?: string;
  readonly edgeId?: string;
  readonly choiceId?: string;
}

export type TvModelCapabilityHint = TvInternalModelCapabilityHint;

export interface TvCanvasAuditOptions {
  readonly targetAspectRatio?: string;
  readonly maxDurationSec?: number;
  readonly maxShotDurationSec?: number;
  readonly knownModels?: readonly TvModelCapabilityHint[];
}

export interface TvCanvasAuditReport {
  readonly studio: 'tv';
  readonly verifier: 'canvas_audit';
  readonly passed: boolean;
  readonly summary: string;
  readonly stats: {
    readonly nodeCount: number;
    readonly edgeCount: number;
    readonly visualNodeCount: number;
    readonly videoShotCount: number;
    readonly totalVideoDurationSec: number;
    readonly targetAspectRatio?: string;
    readonly maxDurationSec?: number;
    readonly errorCount: number;
    readonly warningCount: number;
  };
  readonly issues: readonly TvAuditIssue[];
}

export interface TvInteractiveAuditReport {
  readonly studio: 'tv';
  readonly verifier: 'interactive_audit';
  readonly passed: boolean;
  readonly summary: string;
  readonly stats: {
    readonly totalScenes: number;
    readonly endingCount: number;
    readonly reachableSceneCount: number;
    readonly unreachableSceneCount: number;
    readonly reachableEndingCount: number;
    readonly deadEndCount: number;
    readonly errorCount: number;
    readonly warningCount: number;
  };
  readonly reachableSceneIds: readonly string[];
  readonly unreachableSceneIds: readonly string[];
  readonly reachableEndingIds: readonly string[];
  readonly deadEndSceneIds: readonly string[];
  readonly issues: readonly TvAuditIssue[];
}

const DEFAULT_MAX_SHOT_DURATION_SEC = 60;

export { CANONICAL_TV_NODE_TYPES };

const BGM_OR_SFX_TRACK_KINDS = new Set([
  'bgm',
  'music',
  'sfx',
  'sound-effects',
  'sound_effects',
  'sound-effect',
  'ambience',
  'ambient',
  'foley',
  'score',
]);

const BGM_OR_SFX_MODES = new Set([
  'text-to-music',
  'music',
  'bgm',
  'text-to-sfx',
  'sfx',
  'sound-effects',
  'sound_effects',
  'sound-effect',
]);

const VOICEOVER_TRACK_KINDS = new Set(['voiceover', 'dialogue', 'tts', 'speech', 'narration']);
const VOICEOVER_MODES = new Set(['text-to-speech', 'tts', 'voiceover', 'speech']);
const BGM_OR_SFX_MODEL_RE = /(?:suno|udio|music|sfx|sound[-_]?effect)/i;
const VOICEOVER_MODEL_RE = /(?:tts|speech|cosyvoice|f5[-_]?tts|elevenlabs|fish[-_]?audio)/i;
const HAN_CHAR_RE = /\p{Script=Han}/u;
const ENGLISH_STAGE_DIRECTIVE_RE = /(?:\[|\()\s*[a-zA-Z][a-zA-Z\s,.:;'"!?-]{1,}\s*(?:\]|\))/;
const ENGLISH_TTS_INSTRUCTION_RE = /\b(?:voiceover|narrator|dialogue|speak|read|whisper|tone|emotion|style|speed|pause|calm|angry|sad|excited)\s*[:：]/i;
const ENGLISH_MULTIWORD_PROSE_RE = /\b(?:[a-z]{2,}|[A-Z][a-z]+|[A-Z]{4,})(?:['’][a-z]+)?(?:\s+[a-zA-Z]{2,}(?:['’][a-z]+)?){1,}\b/;
const ZH_BRACKETED_STAGE_CUE_RE =
  /[（([【]\s*[^）)\]】\n]{0,40}(?:男声|女声|童声|老者声?|少女声?|青年声?|播音腔|说书腔?|说书|旁白|画外音|内心独白|独白|气声|轻声|低声|颤声|哭腔|嘶哑|沙哑|低沉|苍老|语速|慢速|停顿|气口|留白|混响|压低声音|耳语)[^）)\]】\n]{0,40}[）)\]】]/;
const ZH_COLON_STAGE_HEADER_RE =
  /(?:^|\n)\s*(?:[-*•]\s*|\d+[.、)）]\s*)?(?![^。！？：:\n]{0,45}(?:我|你|他|她|它|这(?:个|道|阵)|那(?:个|道|阵)|一(?:个|道|阵|声)|有(?:个|一道|一阵)|某(?:个|道)|传来|传出|响起|飘来|冒出|发出|听见|听到|看见|看到|模仿|门外|窗外|屋外|电话里|耳机里|听筒里|对讲机里|身后|背后|楼上|楼下|说道|说着|说了|问道|问着|喊道|喊着|叫道|叫着|笑道|答道|回答|回应|开口|催促|提醒|警告))[^。！？：:\n]{0,10}(?:男声|女声|童声|老者声?|少女声?|青年声?|播音腔|说书腔?|语速(?:缓慢|放慢|偏慢|加快|极慢)?|气口留白|慢速朗读|配音风格|音色要求|声线|情绪指导|舞台指导|旁白|画外音|内心独白)(?![^。！？：:\n]{0,32}(?:说道|说着|说了|问道|问着|喊道|喊着|叫道|叫着|笑道|答道|回答|回应|开口|[说问喊叫笑叹答道](?=[：:])))[^。！？：:\n]{0,28}[：:]\s*\S/;
const ZH_SENTENCE_STAGE_HEADER_RE =
  /(?:^|\n)\s*(?![^。！？\n]{0,8}(?:我|你|他|她|它|我们|你们|他们|听见|听到|看见|觉得|记得))[^。！？\n]{0,36}(?:(?:语速(?:缓慢|放慢|偏慢|加快|极慢)|气口留白|不播音腔|播音腔|配音风格|音色要求|舞台指导|慢速朗读)|(?:男声|女声|童声|老者声?|少女声?|青年声?)[^。！？\n]{0,18}(?:说书|旁白|语速|慢速|缓慢|气口|留白|混响|低沉|苍老|沙哑|气声|播音腔)|(?:说书|旁白|低沉|苍老|沙哑|气声)[^。！？\n]{0,18}(?:男声|女声|童声|老者声?|少女声?|青年声?))[^。！？\n]{0,24}(?:[。]|\n)\s*\S/;
const UNIVERSAL_EN_STAGE_CUE_RE =
  /(?:^|\n)\s*(?:(?:\[|\()\s*(?:whisper(?:ing)?|calm|angry|sad|excited|slow(?:ly)?|softly|narrator|voiceover|deep\s+voice|old\s+man|young\s+woman|female\s+voice|male\s+voice|reverb|pause)[^\])\n]{0,40}(?:\]|\))|(?:voiceover|narrator|tone|emotion|style|voice|delivery)\s*(?:\([^)\n]{1,30}\))?\s*[:：])\s*\S/i;

const IMAGE_MODEL_RE = /(?:nano[-_ ]?banana|gpt[-_ ]?image|seedream|imagen|ideogram|midjourney|recraft|flux[-_ ]?(?:pro|dev|schnell|kontext|2)|sdxl|dall[-_ ]?e|qwen[-_ ]?image)/i;
const VIDEO_MODEL_RE = /(?:happywan|wan[-_ ]?2|kling|runway|gen[-_ ]?[34]|sora|veo|hailuo|magi[-_ ]?2|seedance|vidu|luma|pika|minimax[-_ ]?(?:video|h3)|flux[-_ ]?3[-_ ]?(?:flf|first|video)|pixverse)/i;
const AUDIO_MODEL_RE = /(?:suno|udio|elevenlabs|minimax[-_ ]?(?:speech|audio|music)|tts|whisper|fish[-_ ]?audio|cosyvoice|f5[-_ ]?tts)/i;
const LIPSYNC_MODEL_RE = /(?:lipsync|lip[-_ ]?sync|sync[-_ ]?labs|latentsync|musetalk|hedra|heygen|omnihuman|kling[-_ ]?lip|wav2lip)/i;
const TEXT_ONLY_IMAGE_MODEL_RE = /(?:text[-_ ]?only|t2i[-_ ]?only|imagen[-_ ]?3[-_ ]?fast|\/text[-_ ]?to[-_ ]?image$)/i;

const CASTING_ROLE_VALUES = new Set([
  'character',
  'cast',
  'casting',
  'turnaround',
  'character_sheet',
  'character-sheet',
]);
const NON_KEYFRAME_ROLE_VALUES = new Set([
  'scene',
  'prop',
  'style',
  'background',
  'location',
  'product',
  'environment',
]);
const SCENE_ANCHOR_ROLE_VALUES = new Set(['scene', 'background', 'location', 'environment']);
const VISUAL_ANCHOR_ROLE_VALUES = new Set([...CASTING_ROLE_VALUES, ...NON_KEYFRAME_ROLE_VALUES]);
const KEYFRAME_ROLE_VALUES = new Set(['keyframe', 'shot', 'panel', 'frame', 'storyboard']);
const CASTING_NODE_ID_RE = /(?:^|[-_])(?:char|cast|turnaround|character[-_]?sheet)(?:[-_]|$)/i;
const SHOT_KEYFRAME_ID_RE = /^(?:shot|kf|keyframe|panel|frame)[-_]/i;
const CASTING_LABEL_RE =
  /(?:三视图|角色设定|角色参考|定妆|turnaround|character\s*(?:sheet|ref|reference|cast|anchor)|casting\s*sheet)/i;
const CASTING_PROMPT_RE = /(?:character\s+turnaround|turnaround\s+(?:reference\s+)?sheet|角色三视图)/i;

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function nodeTypeOf(node: TvCanvasGraphNode): string {
  return (str(node.type) || str(node.data?.nodeType) || 'unknown').toLowerCase();
}

function normalizedModeOf(node: TvCanvasGraphNode): string {
  return (
    str(node.data?.mode)
    || str(node.data?.videoMode)
    || str(node.data?.imageMode)
    || str(node.data?.audioMode)
    || ''
  ).toLowerCase();
}

function lookupModelHint(
  modelId: string,
  hints: ReadonlyMap<string, TvModelCapabilityHint>,
): TvModelCapabilityHint | undefined {
  const exact = modelId.trim().toLowerCase();
  if (!exact) return undefined;
  return hints.get(exact) ?? hints.get(exact.replace(/^opendesign:/, ''));
}

function inferModelModality(modelId: string, hints: ReadonlyMap<string, TvModelCapabilityHint>): 'image' | 'video' | 'audio' | undefined {
  const hint = lookupModelHint(modelId, hints);
  if (hint?.modality && hint.modality !== '3d') return hint.modality;
  if (AUDIO_MODEL_RE.test(modelId)) return 'audio';
  if (VIDEO_MODEL_RE.test(modelId)) return 'video';
  if (IMAGE_MODEL_RE.test(modelId)) return 'image';
  return undefined;
}

function hasNonEmptyAssetRef(data: Record<string, unknown>, keys: readonly string[]): boolean {
  for (const key of keys) {
    const val = data[key];
    if (typeof val === 'string' && val.trim().length > 0) return true;
    if (Array.isArray(val) && val.length > 0) return true;
    if (val && typeof val === 'object' && !Array.isArray(val) && Object.keys(val as Record<string, unknown>).length > 0) {
      return true;
    }
  }
  return false;
}

function hasPromptOrText(data: Record<string, unknown>): boolean {
  return Boolean(
    str(data.prompt)
    || str(data.text)
    || str(data.dialogueText)
    || str(data.dialogue)
    || str(data.script)
    || str(data.visualPrompt)
    || str(data.motionPrompt),
  );
}

function isSceneAnchorNode(
  node: TvCanvasGraphNode,
  directorShotImageIds: ReadonlySet<string>,
  feedsVideoOrTimeline: boolean,
): boolean {
  if (nodeTypeOf(node) !== 'image') return false;
  const data = node.data ?? {};
  const role = str(data.role).toLowerCase();
  if (KEYFRAME_ROLE_VALUES.has(role)) return false;
  if (SCENE_ANCHOR_ROLE_VALUES.has(role) || str(data.entityKind).toLowerCase() === 'scene') return true;
  // Adapted scenes can have only a label. A shot that mentions the set is still a shot.
  if (directorShotImageIds.has(node.id) || str(data.stage).toLowerCase() === 'keyframes' || feedsVideoOrTimeline) return false;
  return str(data.imageScenarioId) === 'scene-concept-sheet'
    || /场景(?:设定|参考|锚点)|(?:scene|environment)\s*(?:concept|sheet|ref|anchor)/i.test(str(data.label))
    || (!SHOT_KEYFRAME_ID_RE.test(node.id) && /(?:^|[-_])scene[-_](?:anchor|sheet|ref)(?:[-_]|$)/i.test(node.id));
}

function isCharacterTurnaroundNode(
  node: TvCanvasGraphNode,
  lockedCharNodeIds: ReadonlySet<string>,
  directorShotImageIds: ReadonlySet<string>,
  feedsVideoOrTimeline: boolean,
): boolean {
  if (nodeTypeOf(node) !== 'image') return false;
  const data = (node.data && typeof node.data === 'object' ? node.data : {}) as Record<string, unknown>;
  const role = str(data.role).toLowerCase();
  if (NON_KEYFRAME_ROLE_VALUES.has(role) || KEYFRAME_ROLE_VALUES.has(role)) {
    return false;
  }
  const hasExplicitCastingMetadata =
    lockedCharNodeIds.has(node.id)
    || CASTING_ROLE_VALUES.has(role)
    || str(data.stage).toLowerCase() === 'casting'
    || str(data.entityKind).toLowerCase() === 'character';
  if (hasExplicitCastingMetadata) {
    return true;
  }
  // Heuristic ID/label/prompt checks must never misclassify an actual shot keyframe
  // (e.g. "shot-1-char-reveal" or "kf-char-1" feeding a video first_frame / editor).
  if (
    directorShotImageIds.has(node.id)
    || str(data.stage).toLowerCase() === 'keyframes'
    || feedsVideoOrTimeline
  ) {
    return false;
  }
  return (
    /turnaround|character/i.test(str(data.imageScenarioId))
    || (!SHOT_KEYFRAME_ID_RE.test(node.id) && CASTING_NODE_ID_RE.test(node.id))
    || CASTING_LABEL_RE.test(str(data.label))
    || CASTING_PROMPT_RE.test(str(data.prompt))
  );
}

/**
 * Deterministic read-only TV canvas wiring audit (`canvas_audit`).
 * Inspects dangling edges, broken node references, missing reference media inputs,
 * unlinked character turnaround sheets, model/mode compatibility, aspect ratio drift,
 * and duration budgets.
 */
export function runTvCanvasAudit(
  canvas: TvCanvasGraphDocument,
  options: TvCanvasAuditOptions = {},
): TvCanvasAuditReport {
  const issues: TvAuditIssue[] = [];
  const nodes = Array.isArray(canvas?.nodes) ? canvas.nodes : [];
  const edges = Array.isArray(canvas?.edges) ? canvas.edges : [];

  const modelHints = new Map<string, TvModelCapabilityHint>();
  for (const hint of options.knownModels ?? []) {
    const exactKey = hint.id.trim().toLowerCase();
    if (!exactKey) continue;
    modelHints.set(exactKey, hint);
    const bareKey = exactKey.replace(/^opendesign:/, '');
    if (bareKey && !modelHints.has(bareKey)) {
      modelHints.set(bareKey, hint);
    }
  }

  // 1. Index nodes, flag duplicate IDs, check empty canvas and canonical node types.
  const nodeById = new Map<string, TvCanvasGraphNode>();
  for (const node of nodes) {
    if (!node || typeof node.id !== 'string' || !node.id.trim()) {
      issues.push({
        code: 'invalid_node_id',
        severity: 'error',
        message: 'Canvas contains a node with a missing or empty id.',
        fixHint: 'Assign every node a unique non-empty string id.',
      });
      continue;
    }
    if (nodeById.has(node.id)) {
      issues.push({
        code: 'duplicate_node_id',
        severity: 'error',
        nodeId: node.id,
        message: `Duplicate node id "${node.id}" found in canvas graph.`,
        fixHint: `Ensure every node has a unique id and remove or rename duplicate "${node.id}".`,
      });
      continue;
    }
    nodeById.set(node.id, node);
    const resolvedType = nodeTypeOf(node);
    if (!CANONICAL_TV_NODE_TYPES.has(resolvedType)) {
      issues.push({
        code: 'invalid_node_type',
        severity: 'error',
        nodeId: node.id,
        message: `Node "${node.id}" has unsupported type "${resolvedType}".`,
        fixHint: 'Use one of the 8 canonical OpenTV node types: text, script, image, video, audio, director, editor, stage3d.',
      });
    }
  }

  if (nodes.length === 0) {
    issues.push({
      code: 'empty_canvas',
      severity: 'error',
      message: 'Canvas graph is empty (0 nodes).',
      fixHint: 'Author canvas nodes (script, image, video, audio, editor) via canvas_author before auditing or quoting.',
    });
  }

  const productionMediaNodeCount = [...nodeById.values()].filter(n => {
    const t = nodeTypeOf(n);
    return t === 'image' || t === 'video';
  }).length;
  if (nodeById.size > 0 && productionMediaNodeCount === 0) {
    issues.push({
      code: 'no_production_media_nodes',
      severity: 'warning',
      message: 'Canvas contains no image or video production nodes (text/planning-only canvas).',
      fixHint: 'Add image and/or video nodes with valid models before quoting paid production, or keep as a planning storyboard.',
    });
  }

  const hasChineseCanvasContext = [...nodeById.values()].some(n => {
    const d = (n.data && typeof n.data === 'object' ? n.data : {}) as Record<string, unknown>;
    return [d.label, d.prompt, d.text, d.dialogueText, d.dialogue, d.script]
      .some(v => typeof v === 'string' && HAN_CHAR_RE.test(v));
  });

  // 2. Validate edges (dangling endpoints, self-loops, duplicates) and build incoming/outgoing adjacency.
  const incomingByTarget = new Map<string, Array<{ edge: TvCanvasGraphEdge; sourceNode: TvCanvasGraphNode }>>();
  const outgoingBySource = new Map<string, Array<{ edge: TvCanvasGraphEdge; targetNode: TvCanvasGraphNode }>>();
  const seenEdges = new Set<string>();

  edges.forEach((edge, idx) => {
    const edgeId = str(edge?.id) || `edge-${idx}`;
    const sourceId = str(edge?.source);
    const targetId = str(edge?.target);
    const sourceNode = nodeById.get(sourceId);
    const targetNode = nodeById.get(targetId);

    if (!sourceNode) {
      issues.push({
        code: 'dangling_edge_source',
        severity: 'error',
        edgeId,
        message: `Edge "${edgeId}" references missing source node "${sourceId}".`,
        fixHint: `Remove edge "${edgeId}" or reconnect its source to an existing node.`,
      });
    }
    if (!targetNode) {
      issues.push({
        code: 'dangling_edge_target',
        severity: 'error',
        edgeId,
        message: `Edge "${edgeId}" references missing target node "${targetId}".`,
        fixHint: `Remove edge "${edgeId}" or reconnect its target to an existing node.`,
      });
    }
    if (sourceId && targetId && sourceId === targetId) {
      issues.push({
        code: 'self_loop_edge',
        severity: 'error',
        edgeId,
        nodeId: sourceId,
        message: `Edge "${edgeId}" creates a self-loop on node "${sourceId}".`,
        fixHint: `Remove the self-loop edge on "${sourceId}".`,
      });
      return;
    }
    if (!sourceNode || !targetNode) return;

    const dedupeKey = `${sourceId}=>${targetId}:${str(edge.sourceHandle)}:${str(edge.targetHandle)}`;
    if (seenEdges.has(dedupeKey)) {
      issues.push({
        code: 'duplicate_edge',
        severity: 'warning',
        edgeId,
        nodeId: targetId,
        message: `Duplicate edge from "${sourceId}" to "${targetId}".`,
        fixHint: `Remove redundant duplicate edge "${edgeId}".`,
      });
    } else {
      seenEdges.add(dedupeKey);
    }

    const list = incomingByTarget.get(targetId) ?? [];
    list.push({ edge, sourceNode });
    incomingByTarget.set(targetId, list);

    const outList = outgoingBySource.get(sourceId) ?? [];
    outList.push({ edge, targetNode });
    outgoingBySource.set(sourceId, outList);
  });

  // 3. Validate canvas-level consistencyLock node references and collect locked casting node IDs.
  const lockedCharNodeIds = new Set<string>();
  if (canvas?.consistencyLock && typeof canvas.consistencyLock === 'object') {
    const lock = canvas.consistencyLock as Record<string, unknown>;
    const singleRefKeys = ['characterSheetNodeId', 'turnaroundNodeId', 'styleRefNodeId'];
    for (const key of singleRefKeys) {
      const refId = str(lock[key]);
      if (refId && !nodeById.has(refId)) {
        issues.push({
          code: 'broken_node_ref',
          severity: 'error',
          message: `consistencyLock.${key} references missing node "${refId}".`,
          fixHint: `Update consistencyLock.${key} to an existing character or reference node id.`,
        });
      } else if (refId && (key === 'characterSheetNodeId' || key === 'turnaroundNodeId')) {
        lockedCharNodeIds.add(refId);
      }
    }
    for (const arrKey of ['entityNodeIds', 'refNodeIds', 'characterNodeIds']) {
      for (const rawId of asArray(lock[arrKey])) {
        const refId = str(rawId);
        if (refId && !nodeById.has(refId)) {
          issues.push({
            code: 'broken_node_ref',
            severity: 'error',
            message: `consistencyLock.${arrKey} references missing node "${refId}".`,
            fixHint: `Remove missing node "${refId}" from consistencyLock.${arrKey}.`,
          });
        } else if (refId && arrKey === 'characterNodeIds') {
          lockedCharNodeIds.add(refId);
        }
      }
    }
  }

  const isFrameAcceptingVideoMode = (videoMode: string): boolean =>
    !videoMode
    || videoMode === 'image-to-video'
    || videoMode === 'i2v'
    || videoMode === 'first-last-frame'
    || videoMode === 'flf';

  const isReferenceHandle = (handle: unknown): boolean => /ref|character|style/i.test(str(handle));

  const isReferenceConsumerEdge = (edge: TvCanvasGraphEdge, targetNode: TvCanvasGraphNode): boolean => {
    const targetType = nodeTypeOf(targetNode);
    if (targetType === 'video') {
      const targetMode = normalizedModeOf(targetNode);
      return !isFrameAcceptingVideoMode(targetMode) || isReferenceHandle(edge.targetHandle);
    }
    if (targetType === 'image' && normalizedModeOf(targetNode) !== 'upscale') {
      return true;
    }
    return false;
  };

  const feedsTimelineOrVideoFrame = (nodeId: string, visited = new Set<string>()): boolean => {
    if (visited.has(nodeId)) return false;
    visited.add(nodeId);
    return (outgoingBySource.get(nodeId) ?? []).some(({ edge, targetNode }) => {
      const targetType = nodeTypeOf(targetNode);
      if (targetType === 'editor' || targetType === 'stitch') return true;
      if (targetType === 'video') {
        const targetMode = normalizedModeOf(targetNode);
        return isFrameAcceptingVideoMode(targetMode) && !isReferenceHandle(edge.targetHandle);
      }
      if (targetType === 'image' && normalizedModeOf(targetNode) === 'upscale') {
        return feedsTimelineOrVideoFrame(targetNode.id, visited);
      }
      return false;
    });
  };

  // Collect director-bound shot keyframe IDs first so heuristic casting detection never misclassifies them.
  const directorShotImageIds = new Set<string>();
  for (const node of nodeById.values()) {
    const data = (node.data && typeof node.data === 'object' ? node.data : {}) as Record<string, unknown>;
    if (Array.isArray(data.scriptShots)) {
      for (const shot of data.scriptShots) {
        if (!shot || typeof shot !== 'object') continue;
        const imgRef = str((shot as Record<string, unknown>).imageNodeId);
        if (imgRef && nodeById.has(imgRef)) {
          directorShotImageIds.add(imgRef);
        }
      }
    }
  }

  // Classify character turnaround / casting nodes and explicit scene anchors.
  const castingNodes: TvCanvasGraphNode[] = [];
  const castingNodeIds = new Set<string>();
  const sceneAnchorNodes: TvCanvasGraphNode[] = [];
  const sceneAnchorNodeIds = new Set<string>();
  for (const node of nodeById.values()) {
    const feedsFrame = feedsTimelineOrVideoFrame(node.id);
    if (isCharacterTurnaroundNode(node, lockedCharNodeIds, directorShotImageIds, feedsFrame)) {
      castingNodes.push(node);
      castingNodeIds.add(node.id);
    } else if (!feedsFrame && isSceneAnchorNode(node, directorShotImageIds, feedsFrame)) {
      sceneAnchorNodes.push(node);
      sceneAnchorNodeIds.add(node.id);
    }
  }

  const isPureTurnaroundSheet = (nodeId: string): boolean =>
    castingNodeIds.has(nodeId) && !feedsTimelineOrVideoFrame(nodeId);

  // 4. Determine canonical target aspect ratio for drift checking.
  const visualNodes = [...nodeById.values()].filter(n =>
    ['image', 'video', 'editor', 'stage3d'].includes(nodeTypeOf(n)),
  );
  const explicitTargetRatio = str(options.targetAspectRatio) || str(canvas?.aspectRatio);
  let targetAspectRatio = explicitTargetRatio;
  if (!targetAspectRatio) {
    const counts = new Map<string, number>();
    for (const n of visualNodes) {
      if (isPureTurnaroundSheet(n.id)) continue;
      const ar = str(n.data?.aspectRatio);
      if (ar && ar.toLowerCase() !== 'auto') {
        counts.set(ar, (counts.get(ar) ?? 0) + 1);
      }
    }
    let bestRatio = '';
    let bestCount = 0;
    for (const [ar, count] of counts.entries()) {
      if (count > bestCount) {
        bestRatio = ar;
        bestCount = count;
      }
    }
    targetAspectRatio = bestRatio;
  }

  const maxShotDurationSec =
    typeof options.maxShotDurationSec === 'number' && options.maxShotDurationSec > 0
      ? options.maxShotDurationSec
      : DEFAULT_MAX_SHOT_DURATION_SEC;
  const maxDurationSec =
    typeof options.maxDurationSec === 'number' && options.maxDurationSec > 0
      ? options.maxDurationSec
      : typeof canvas?.maxDurationSec === 'number' && canvas.maxDurationSec > 0
        ? canvas.maxDurationSec
        : undefined;

  let videoShotCount = 0;
  let totalVideoDurationSec = 0;

  // 5. Inspect every node for broken refs, missing inputs, model/mode compatibility, aspect drift, and duration.
  for (const node of nodeById.values()) {
    const data = (node.data && typeof node.data === 'object' ? node.data : {}) as Record<string, unknown>;
    const type = nodeTypeOf(node);
    const mode = normalizedModeOf(node);
    const incoming = incomingByTarget.get(node.id) ?? [];

    // 5a. Broken node references inside node data.
    const singleRefKeys = ['sourceNodeId', 'firstFrameNodeId', 'lastFrameNodeId', 'audioNodeId', 'videoNodeId', 'characterSheetNodeId'];
    for (const key of singleRefKeys) {
      const refId = str(data[key]);
      if (refId && !nodeById.has(refId)) {
        issues.push({
          code: 'broken_node_ref',
          severity: 'error',
          nodeId: node.id,
          message: `Node "${node.id}" data.${key} references missing node "${refId}".`,
          fixHint: `Update data.${key} on "${node.id}" to point to an existing node.`,
        });
      }
    }
    for (const arrKey of ['referenceNodeIds', 'clipNodeIds', 'inputNodeIds']) {
      for (const rawId of asArray(data[arrKey])) {
        const refId = str(rawId);
        if (refId && !nodeById.has(refId)) {
          issues.push({
            code: 'broken_node_ref',
            severity: 'error',
            nodeId: node.id,
            message: `Node "${node.id}" data.${arrKey} references missing node "${refId}".`,
            fixHint: `Remove or fix missing reference "${refId}" in data.${arrKey}.`,
          });
        }
      }
    }
    if (Array.isArray(data.scriptShots)) {
      for (const shot of data.scriptShots) {
        if (!shot || typeof shot !== 'object') continue;
        const shotObj = shot as Record<string, unknown>;
        for (const shotRefKey of ['imageNodeId', 'videoNodeId', 'audioNodeId']) {
          const refId = str(shotObj[shotRefKey]);
          if (refId && !nodeById.has(refId)) {
            issues.push({
              code: 'broken_node_ref',
              severity: 'error',
              nodeId: node.id,
              message: `Director node "${node.id}" scriptShot.${shotRefKey} references missing node "${refId}".`,
              fixHint: `Re-bind or remove broken ${shotRefKey} "${refId}" in "${node.id}".`,
            });
          }
        }
      }
    }

    // Helper classifications for incoming edges.
    const incomingVisuals = incoming.filter(item => ['image', 'stage3d'].includes(nodeTypeOf(item.sourceNode)));
    const incomingVideos = incoming.filter(item => nodeTypeOf(item.sourceNode) === 'video');
    const incomingAudios = incoming.filter(item => nodeTypeOf(item.sourceNode) === 'audio');
    const incomingTexts = incoming.filter(item => ['text', 'script', 'director'].includes(nodeTypeOf(item.sourceNode)));

    const hasFirstFrameEdge = incomingVisuals.some(item => str(item.edge.targetHandle).toLowerCase() === 'first_frame');
    const hasLastFrameEdge = incomingVisuals.some(item => str(item.edge.targetHandle).toLowerCase() === 'last_frame');
    const legacyEndFrameEdges = incomingVisuals.filter(item => str(item.edge.targetHandle).toLowerCase() === 'end_frame');
    const legacyFallbackVisuals = incomingVisuals.filter(item => {
      const handle = str(item.edge.targetHandle).toLowerCase();
      return !handle || handle === 'in';
    });
    const hasExtraRefEdge = incomingVisuals.some(item => /ref|character|style/i.test(str(item.edge.targetHandle)));

    const hasUploadedImage = hasNonEmptyAssetRef(data, [
      'referenceAssets',
      'uploadedAssetIds',
      'sourceAssetId',
      'firstFrameAssetId',
      'imageAssetId',
      'inputAssetIds',
    ]);
    const hasUploadedFirstFrame = hasNonEmptyAssetRef(data, [
      'firstFrameAssetId',
      'sourceAssetId',
      'imageAssetId',
      'uploadedAssetIds',
      'inputAssetIds',
    ]);
    const hasDirectFirstFrame =
      hasFirstFrameEdge
      || legacyFallbackVisuals.length > 0
      || hasUploadedFirstFrame;
    const hasUploadedLastFrame = hasNonEmptyAssetRef(data, ['lastFrameAssetId', 'endFrameAssetId']);
    const hasUploadedVideo = hasNonEmptyAssetRef(data, ['sourceVideoAssetId', 'videoAssetId']);
    const hasUploadedAudio = hasNonEmptyAssetRef(data, ['sourceAudioAssetId', 'audioAssetId']);
    const hasRefImageInput = incomingVisuals.length > 0 || hasUploadedImage;
    const hasPrompt = hasPromptOrText(data) || incomingTexts.length > 0;
    const hasBoundOutputMedia = Array.isArray(data.outputAssets) && data.outputAssets.length > 0;

    // 5b. Missing reference media / prompt inputs per node type & mode.
    if (type === 'image') {
      const imageRole = str(data.role).toLowerCase();
      const isExplicitVisualAnchor = VISUAL_ANCHOR_ROLE_VALUES.has(imageRole) || isPureTurnaroundSheet(node.id);
      // A legacy scene inferred only from its label should warn, not block
      // a build. Explicit anchors retain the pre-spend validation policy.
      const inferredScene = !isExplicitVisualAnchor && sceneAnchorNodeIds.has(node.id) && hasPromptOrText(data);
      if (isExplicitVisualAnchor || inferredScene) {
        const scriptOrDirectorEdges = incoming.filter(item => {
          if (inferredScene && ['prompt', 'text'].includes(str(item.edge.targetHandle).toLowerCase())) return false;
          const srcType = nodeTypeOf(item.sourceNode);
          return srcType === 'script' || srcType === 'director';
        });
        for (const polluted of scriptOrDirectorEdges) {
          issues.push({
            code: 'script_anchor_pollution',
            severity: inferredScene ? 'warning' : 'error',
            nodeId: node.id,
            ...(str(polluted.edge.id) ? { edgeId: str(polluted.edge.id) } : {}),
            message: `Visual anchor "${node.id}" receives an incoming edge from ${nodeTypeOf(polluted.sourceNode)} node "${polluted.sourceNode.id}", which injects full script prose into the anchor prompt.`,
            fixHint: `Disconnect "${polluted.sourceNode.id}" -> "${node.id}" and keep "${node.id}" self-contained with its own visual anchor prompt.`,
          });
        }
      }
      if (mode === 'image-edit') {
        issues.push({
          code: 'non_canonical_mode',
          severity: 'error',
          nodeId: node.id,
          message: `Image node "${node.id}" uses non-canonical mode "image-edit", which OpenTV runtime does not recognize as an edit mode.`,
          fixHint: `Change data.mode on "${node.id}" from "image-edit" to canonical "image-to-image".`,
        });
      }
      if (mode === 'image-to-image' || mode === 'image-edit' || mode === 'i2i' || mode === 'edit' || mode === 'upscale') {
        if (!hasRefImageInput) {
          issues.push({
            code: 'missing_reference_media',
            severity: 'error',
            nodeId: node.id,
            message: `Image node "${node.id}" (${mode}) is missing a source/reference image input.`,
            fixHint: mode === 'image-edit'
              ? `Connect an upstream image/stage3d node or attach a user-uploaded reference asset to "${node.id}", and use canonical mode "image-to-image".`
              : `Connect an upstream image/stage3d node or attach a user-uploaded reference asset to "${node.id}".`,
          });
        }
      } else {
        if ((mode === 'text-to-image' || mode === 'text_to_image' || mode === 't2i') && hasRefImageInput) {
          issues.push({
            code: 'model_mode_incompatible',
            severity: 'error',
            nodeId: node.id,
            message: `Image node "${node.id}" uses text-only mode "${mode}" while receiving reference image input.`,
            fixHint: `Change "${node.id}" data.mode to canonical "image-to-image" with a reference-capable image model, or remove the reference image input.`,
          });
        }
        if (!hasPrompt && !hasBoundOutputMedia) {
          issues.push({
            code: 'missing_prompt_or_input',
            severity: 'error',
            nodeId: node.id,
            message: `Image node "${node.id}" (${mode || 'text-to-image'}) is missing a prompt or upstream text/script input.`,
            fixHint: `Provide data.prompt on "${node.id}" or connect an upstream script/text node.`,
          });
        }
      }
    } else if (type === 'video') {
      videoShotCount += 1;
      if (mode === 'image-to-video' || mode === 'i2v') {
        if (!hasDirectFirstFrame) {
          issues.push({
            code: 'missing_reference_media',
            severity: 'error',
            nodeId: node.id,
            message: hasExtraRefEdge
              ? `Video node "${node.id}" (image-to-video) only receives reference image edge(s) and is missing a direct first-frame image input.`
              : `Video node "${node.id}" (image-to-video) is missing a first-frame image input.`,
            fixHint: hasExtraRefEdge
              ? `Connect a shot keyframe to "${node.id}" via targetHandle "first_frame" (and remove ref_image edges), or switch "${node.id}" mode to "reference-to-video".`
              : `Connect an upstream keyframe image node or attach a first-frame uploaded asset to "${node.id}".`,
          });
        }
      } else if (mode === 'first-last-frame' || mode === 'flf') {
        for (const item of legacyEndFrameEdges) {
          issues.push({
            code: 'invalid_target_handle',
            severity: 'error',
            nodeId: node.id,
            ...(str(item.edge.id) ? { edgeId: str(item.edge.id) } : {}),
            message: `Video node "${node.id}" (first-last-frame) uses legacy targetHandle "end_frame", which OpenTV runtime ignores.`,
            fixHint: `Replace targetHandle "end_frame" with canonical "last_frame" on the edge into "${node.id}".`,
          });
        }
        const hasFirst =
          hasFirstFrameEdge
          || legacyFallbackVisuals.length >= 1
          || hasNonEmptyAssetRef(data, ['firstFrameAssetId', 'sourceAssetId']);
        const hasLast =
          hasLastFrameEdge
          || legacyFallbackVisuals.length >= 2
          || (hasFirstFrameEdge && legacyFallbackVisuals.length >= 1)
          || hasUploadedLastFrame;
        if (!hasFirst || (!hasLast && legacyEndFrameEdges.length === 0)) {
          issues.push({
            code: 'missing_reference_media',
            severity: 'error',
            nodeId: node.id,
            message: `Video node "${node.id}" (first-last-frame) requires both first-frame and last-frame image inputs.`,
            fixHint: `Connect start ("first_frame") and end ("last_frame") keyframe image nodes (or attach firstFrameAssetId and lastFrameAssetId) to "${node.id}".`,
          });
        }
      } else if (mode === 'reference-to-video' || mode === 'ref2v' || mode === 'r2v') {
        if (!hasRefImageInput) {
          issues.push({
            code: 'missing_reference_media',
            severity: 'error',
            nodeId: node.id,
            message: `Video node "${node.id}" (reference-to-video) is missing a reference image input.`,
            fixHint: `Connect an upstream character/keyframe image node or attach referenceAssets to "${node.id}".`,
          });
        }
      } else if (mode === 'video-extend' || mode === 'extend' || mode === 'video-to-video' || mode === 'v2v' || mode === 'upscale') {
        if (incomingVideos.length === 0 && !hasUploadedVideo) {
          issues.push({
            code: 'missing_reference_media',
            severity: 'error',
            nodeId: node.id,
            message: `Video node "${node.id}" (${mode}) is missing an upstream or uploaded source video.`,
            fixHint: `Connect an upstream video node or attach sourceVideoAssetId to "${node.id}".`,
          });
        }
      } else if (mode === 'lipsync') {
        const hasVid = incomingVideos.length > 0 || hasUploadedVideo;
        const hasAud = incomingAudios.length > 0 || hasUploadedAudio;
        if (!hasVid || !hasAud) {
          issues.push({
            code: 'missing_reference_media',
            severity: 'error',
            nodeId: node.id,
            message: `Video node "${node.id}" (lipsync) requires both a source video and an audio track.`,
            fixHint: `Connect both an upstream video node and an audio/TTS node to "${node.id}".`,
          });
        }
      } else if (!hasPrompt && !hasRefImageInput && !hasBoundOutputMedia) {
        issues.push({
          code: 'missing_prompt_or_input',
          severity: 'error',
          nodeId: node.id,
          message: `Video node "${node.id}" (${mode || 'text-to-video'}) is missing a prompt or upstream input.`,
          fixHint: `Provide data.prompt on "${node.id}" or connect an upstream script/image node.`,
        });
      }
    } else if (type === 'audio') {
      if (!hasPrompt && !hasBoundOutputMedia) {
        issues.push({
          code: 'missing_prompt_or_input',
          severity: 'error',
          nodeId: node.id,
          message: `Audio node "${node.id}" is missing text/dialogue/prompt input.`,
          fixHint: `Set data.dialogueText or data.prompt on "${node.id}", or connect an upstream script node.`,
        });
      }

      // Chinese voiceover purity check (BC_007): strictly scoped to voiceover/TTS nodes, never BGM/SFX prompts.
      const trackKind = (
        str(data.audioTrackKind)
        || str(data.trackKind)
        || str(data.kind)
        || str(data.role)
      ).toLowerCase();
      const audioModelLower = str(data.model).toLowerCase();
      const audioHint = audioModelLower ? modelHints.get(audioModelLower) : undefined;
      const hintAudioSubKind = audioHint?.audioSubKind;
      const isBgmOrSfx =
        BGM_OR_SFX_TRACK_KINDS.has(trackKind)
        || BGM_OR_SFX_MODES.has(mode)
        || hintAudioSubKind === 'music'
        || hintAudioSubKind === 'sfx'
        || (
          hintAudioSubKind !== 'tts'
          && !VOICEOVER_TRACK_KINDS.has(trackKind)
          && !VOICEOVER_MODES.has(mode)
          && !str(data.dialogueText)
          && !str(data.dialogue)
          && BGM_OR_SFX_MODEL_RE.test(audioModelLower)
        );
      const isVoiceoverNode =
        !isBgmOrSfx
        && (
          hintAudioSubKind === 'tts'
          || VOICEOVER_TRACK_KINDS.has(trackKind)
          || VOICEOVER_MODES.has(mode)
          || Boolean(str(data.dialogueText) || str(data.dialogue))
          || VOICEOVER_MODEL_RE.test(audioModelLower)
        );
      if (isVoiceoverNode) {
        const spokenText = str(data.dialogueText) || str(data.dialogue) || str(data.text) || str(data.prompt);
        const declaredLang = (str(data.language) || str(data.lang) || str(data.locale)).toLowerCase();
        const voiceIdLower = str(data.voiceId).toLowerCase();
        const labelText = str(data.label);
        const hasHanInSpoken = HAN_CHAR_RE.test(spokenText);
        const explicitNonChineseNode =
          (Boolean(declaredLang) && !/^zh(?:[-_]|$)/i.test(declaredLang))
          || /^(?:en|english|ja|jp|ko|fr|es|de)[-_]/i.test(voiceIdLower)
          || /\benglish\b|英文|英语|日文|日语|韩文|韩语/i.test(labelText);
        const explicitChineseNode =
          /^zh(?:[-_]|$)/i.test(declaredLang)
          || /^zh[-_]/i.test(voiceIdLower)
          || (HAN_CHAR_RE.test(labelText) && !explicitNonChineseNode);
        // Flag mixed Chinese+English lines on the same voiceover track, or an explicitly Chinese
        // voiceover node written in English. Never false-flag intentionally English tracks on a bilingual canvas.
        const isChineseVoiceoverTrack =
          hasHanInSpoken
          || (!explicitNonChineseNode && explicitChineseNode);
        let flaggedVoiceoverLanguageMixed = false;
        if (
          isChineseVoiceoverTrack
          && spokenText
          && (
            ENGLISH_STAGE_DIRECTIVE_RE.test(spokenText)
            || ENGLISH_TTS_INSTRUCTION_RE.test(spokenText)
            || ENGLISH_MULTIWORD_PROSE_RE.test(spokenText)
          )
        ) {
          flaggedVoiceoverLanguageMixed = true;
          issues.push({
            code: 'voiceover_language_mixed',
            severity: 'warning',
            nodeId: node.id,
            message: `Voiceover/TTS node "${node.id}" mixes English dialogue or stage directions into a Chinese voiceover context.`,
            fixHint: `Keep spoken text on "${node.id}" (data.dialogueText/data.prompt) in pure Chinese without English directives or mixed English lines.`,
          });
        }
        if (
          spokenText
          && (
            ZH_BRACKETED_STAGE_CUE_RE.test(spokenText)
            || ZH_COLON_STAGE_HEADER_RE.test(spokenText)
            || ZH_SENTENCE_STAGE_HEADER_RE.test(spokenText)
            || (!flaggedVoiceoverLanguageMixed && UNIVERSAL_EN_STAGE_CUE_RE.test(spokenText))
          )
        ) {
          issues.push({
            code: 'voiceover_stage_direction',
            severity: 'warning',
            nodeId: node.id,
            message: `Voiceover/TTS node "${node.id}" embeds voice, tone, or acting directions inside spoken text, which TTS models may read aloud.`,
            fixHint: `Keep only speakable dialogue or narration in data.dialogueText/data.prompt on "${node.id}"; apply voice selection via structured voice fields only when live capability discovery exposes them.`,
          });
        }
        // Provider-agnostic voice-ID language mismatch advisory check (no hardcoded provider allowlists).
        const voiceIdMismatchForChinese =
          hasHanInSpoken
          && (
            /^(?:en|english|ja|jp|ko|fr|es|de)[-_]/i.test(voiceIdLower)
            || /[_-](?:en|ja|ko)$/i.test(voiceIdLower)
            || (Boolean(declaredLang) && !/^zh(?:[-_]|$)/i.test(declaredLang))
          );
        const voiceIdMismatchForEnglish =
          !hasHanInSpoken
          && Boolean(spokenText)
          && ENGLISH_MULTIWORD_PROSE_RE.test(spokenText)
          && (/^zh[-_]/i.test(voiceIdLower) || /[_-]zh$/i.test(voiceIdLower));
        if (voiceIdMismatchForChinese || voiceIdMismatchForEnglish) {
          issues.push({
            code: 'voiceover_voice_language_mismatch',
            severity: 'warning',
            nodeId: node.id,
            message: voiceIdMismatchForChinese
              ? `Voiceover/TTS node "${node.id}" pairs Chinese spoken text with non-Chinese voice/locale setting "${str(data.voiceId) || declaredLang}".`
              : `Voiceover/TTS node "${node.id}" pairs English spoken text with Chinese voice "${str(data.voiceId)}".`,
            fixHint: `Select a live voice matching the spoken language on "${node.id}", or prefer native audio-video generation for single-shot speech and inner monologue.`,
          });
        }
      }
    } else if (type === 'editor' || type === 'stitch') {
      const clipRefs = asArray(data.clipNodeIds).filter(id => typeof id === 'string' && nodeById.has(id));
      if (incomingVideos.length === 0 && incomingVisuals.length === 0 && clipRefs.length === 0) {
        issues.push({
          code: 'missing_reference_media',
          severity: 'error',
          nodeId: node.id,
          message: `Editor/stitch node "${node.id}" has no connected video or image clips.`,
          fixHint: `Connect at least one upstream video or image node into "${node.id}".`,
        });
      }
    }

    // 5c. Model / mode compatibility checks.
    const modelId = str(data.model);
    if (modelId && (type === 'image' || type === 'video' || type === 'audio')) {
      const hint = lookupModelHint(modelId, modelHints);
      const inferredModality = inferModelModality(modelId, modelHints);
      if (inferredModality && inferredModality !== type) {
        issues.push({
          code: 'model_mode_incompatible',
          severity: 'error',
          nodeId: node.id,
          message: `Node "${node.id}" (${type}) is configured with ${inferredModality} model "${modelId}".`,
          fixHint: `Select a ${type}-capable model from live capability discovery for "${node.id}".`,
        });
      }
      if (hint?.supportedModes?.length && mode && !hint.supportedModes.map(m => m.toLowerCase()).includes(mode)) {
        issues.push({
          code: 'model_mode_incompatible',
          severity: 'error',
          nodeId: node.id,
          message: `Model "${modelId}" on node "${node.id}" does not support mode "${mode}".`,
          fixHint: `Switch "${node.id}" to a supported mode (${hint.supportedModes.join(', ')}) or pick a compatible model.`,
        });
      }
      if (
        type === 'image'
        && hasRefImageInput
        && (
          hint?.supportsImageReference === false
          || (hint?.supportsImageReference !== true && TEXT_ONLY_IMAGE_MODEL_RE.test(modelId))
        )
      ) {
        issues.push({
          code: 'model_mode_incompatible',
          severity: 'error',
          nodeId: node.id,
          message: `Text-only image model "${modelId}" on node "${node.id}" cannot accept reference images.`,
          fixHint: `Choose an image-editing/reference-capable model or remove the reference image from "${node.id}".`,
        });
      }
      if (type === 'video' && mode === 'lipsync' && !LIPSYNC_MODEL_RE.test(modelId) && !(hint?.supportedModes?.includes('lipsync'))) {
        issues.push({
          code: 'model_mode_incompatible',
          severity: 'error',
          nodeId: node.id,
          message: `Model "${modelId}" on node "${node.id}" is not a lipsync-compatible model.`,
          fixHint: `Select a lipsync-capable model for "${node.id}" or change its mode.`,
        });
      }
      if (type === 'video' && (mode === 'first-last-frame' || mode === 'flf') && hint?.supportsFirstLastFrame === false) {
        issues.push({
          code: 'model_mode_incompatible',
          severity: 'error',
          nodeId: node.id,
          message: `Model "${modelId}" on node "${node.id}" does not support first-last-frame mode.`,
          fixHint: `Switch to a first-last-frame capable video model or use image-to-video mode.`,
        });
      }
      if (
        (type === 'image' || type === 'video')
        && typeof hint?.maxInputImages === 'number'
        && hint.maxInputImages >= 0
      ) {
        const distinctVisualSources = new Set(incomingVisuals.map(item => item.sourceNode.id));
        if (distinctVisualSources.size > hint.maxInputImages) {
          issues.push({
            code: 'input_images_exceeded',
            severity: 'error',
            nodeId: node.id,
            message: `Node "${node.id}" connects ${distinctVisualSources.size} visual reference inputs, exceeding model "${modelId}" limit (${hint.maxInputImages}).`,
            fixHint: `Reduce connected reference images on "${node.id}" to <= ${hint.maxInputImages} (prioritizing participating character anchors) or choose a higher-capacity model.`,
          });
        }
      }
      if (
        type === 'video'
        && Array.isArray(hint?.supportedDurations)
        && hint.supportedDurations.length > 0
        && data.durationSec !== undefined
        && data.durationSec !== null
      ) {
        const parsedDur = Number(data.durationSec);
        if (Number.isFinite(parsedDur) && parsedDur > 0 && !hint.supportedDurations.includes(Math.round(parsedDur))) {
          issues.push({
            code: 'unsupported_shot_duration',
            severity: 'warning',
            nodeId: node.id,
            message: `Video node "${node.id}" durationSec (${Math.round(parsedDur)}s) is not in model "${modelId}" advertised durations (${hint.supportedDurations.join(', ')}s).`,
            fixHint: `Align durationSec on "${node.id}" to a supported duration (${hint.supportedDurations.join(', ')}s) so quoting and execution match.`,
          });
        }
      }
    }

    const modelHintForVideo = modelId ? lookupModelHint(modelId, modelHints) : undefined;
    if (
      type === 'video'
      && (mode === 'image-to-video' || mode === 'i2v' || mode === 'first-last-frame' || mode === 'flf')
      && hasExtraRefEdge
      && modelHintForVideo?.supportsMultiRefWithFrames !== true
    ) {
      const hasAnyFrameInput = hasDirectFirstFrame || hasLastFrameEdge || legacyEndFrameEdges.length > 0;
      issues.push({
        code: 'frame_reference_conflict',
        severity: 'error',
        nodeId: node.id,
        message: hasAnyFrameInput
          ? `Video node "${node.id}" mixes first/last frame handles with extra reference image handles in "${mode}" mode.`
          : `Video node "${node.id}" uses reference image handle(s) in "${mode}" mode without a first-frame input.`,
        fixHint: hasAnyFrameInput
          ? `Use reference-to-video mode for multi-reference inputs, or keep only first/last frame edges on "${node.id}".`
          : `Connect a shot keyframe via "first_frame" (and remove ref_image edges), or switch "${node.id}" mode to "reference-to-video".`,
      });
    }

    // 5d. Aspect ratio drift & missing explicit aspect ratio checks (landscape turnaround sheets and static bound uploads exempt).
    if (['image', 'video', 'editor', 'stage3d'].includes(type) && !isPureTurnaroundSheet(node.id)) {
      const nodeAspect = str(data.aspectRatio);
      if (targetAspectRatio && nodeAspect && nodeAspect.toLowerCase() !== 'auto' && nodeAspect !== targetAspectRatio) {
        issues.push({
          code: 'aspect_ratio_drift',
          severity: 'error',
          nodeId: node.id,
          message: `Node "${node.id}" aspectRatio "${nodeAspect}" drifts from canvas target "${targetAspectRatio}".`,
          fixHint: `Align "${node.id}" data.aspectRatio to "${targetAspectRatio}" before spending credits.`,
        });
      } else if (
        explicitTargetRatio
        && explicitTargetRatio.toLowerCase() !== 'auto'
        && (type === 'image' || type === 'video')
        && !(hasBoundOutputMedia && !modelId)
        && (!nodeAspect || (type === 'image' && nodeAspect.toLowerCase() === 'auto'))
      ) {
        issues.push({
          code: 'missing_node_aspect_ratio',
          severity: 'warning',
          nodeId: node.id,
          message: `Node "${node.id}" (${type}) omits an explicit aspectRatio while the canvas targets "${explicitTargetRatio}".`,
          fixHint: `Set data.aspectRatio="${explicitTargetRatio}" on "${node.id}" so generation does not silently fall back to a default aspect ratio.`,
        });
      }
    }

    // 5e. Duration budget checks.
    if (data.durationSec !== undefined && data.durationSec !== null) {
      const rawDur = data.durationSec;
      const dur =
        typeof rawDur === 'number'
          ? rawDur
          : typeof rawDur === 'string' && /^\d+(?:\.\d+)?$/.test(rawDur.trim())
            ? Number(rawDur.trim())
            : Number.NaN;
      if (!Number.isFinite(dur) || dur <= 0) {
        issues.push({
          code: 'invalid_duration',
          severity: 'error',
          nodeId: node.id,
          message: `Node "${node.id}" has invalid durationSec (${String(rawDur)}).`,
          fixHint: `Set a positive finite durationSec on "${node.id}".`,
        });
      } else {
        const roundedDur = Math.max(1, Math.round(dur));
        if (type === 'video' && roundedDur > maxShotDurationSec) {
          issues.push({
            code: 'shot_duration_exceeded',
            severity: 'error',
            nodeId: node.id,
            message: `Video shot "${node.id}" duration (${roundedDur}s) exceeds per-shot limit (${maxShotDurationSec}s).`,
            fixHint: `Split "${node.id}" into shorter shots (<= ${maxShotDurationSec}s) or use video-extend.`,
          });
        }
        if (type === 'video') {
          totalVideoDurationSec += roundedDur;
        }
      }
    }
  }

  // 6. Total duration budget check.
  if (maxDurationSec !== undefined && totalVideoDurationSec > maxDurationSec) {
    issues.push({
      code: 'duration_budget_exceeded',
      severity: 'error',
      message: `Total video shot duration (${Number(totalVideoDurationSec.toFixed(2))}s) exceeds canvas duration budget (${maxDurationSec}s).`,
      fixHint: `Trim shot durations or remove redundant clips so total runtime stays <= ${maxDurationSec}s.`,
    });
  }

  // 7. Character turnaround & explicit scene anchor -> downstream shot keyframe reference wiring audit.
  const collectShotKeyframes = (): TvCanvasGraphNode[] =>
    [...nodeById.values()].filter(node => {
      if (nodeTypeOf(node) !== 'image') return false;
      if (castingNodeIds.has(node.id) || sceneAnchorNodeIds.has(node.id)) return false;
      if (normalizedModeOf(node) === 'upscale') return false;
      const data = (node.data && typeof node.data === 'object' ? node.data : {}) as Record<string, unknown>;
      const role = str(data.role).toLowerCase();
      if (NON_KEYFRAME_ROLE_VALUES.has(role)) return false;
      if (
        directorShotImageIds.has(node.id)
        || KEYFRAME_ROLE_VALUES.has(role)
        || str(data.stage).toLowerCase() === 'keyframes'
      ) {
        return true;
      }
      if (feedsTimelineOrVideoFrame(node.id)) {
        return true;
      }
      const outgoing = outgoingBySource.get(node.id) ?? [];
      if (outgoing.length > 0 && outgoing.every(({ edge, targetNode }) => isReferenceConsumerEdge(edge, targetNode))) {
        return false;
      }
      const incoming = incomingByTarget.get(node.id) ?? [];
      return incoming.some(({ sourceNode }) => ['director', 'script'].includes(nodeTypeOf(sourceNode)));
    });

  const sharedKeyframeNodes = castingNodes.length > 0 || sceneAnchorNodes.length > 0 ? collectShotKeyframes() : [];

  if (castingNodes.length > 0) {
    const keyframeNodes = sharedKeyframeNodes;
    const keyframeNodeIds = new Set(keyframeNodes.map(n => n.id));

    const castingFeedsDownstreamVisual = (castNodeId: string): boolean => {
      const visited = new Set<string>([castNodeId]);
      const queue: string[] = [castNodeId];
      while (queue.length > 0) {
        const curId = queue.shift()!;
        for (const { targetNode } of outgoingBySource.get(curId) ?? []) {
          if (keyframeNodeIds.has(targetNode.id)) return true;
          const targetType = nodeTypeOf(targetNode);
          if (targetType === 'video') {
            const vMode = normalizedModeOf(targetNode);
            if (vMode === 'reference-to-video' || vMode === 'ref2v' || vMode === 'r2v') return true;
          }
          if (!visited.has(targetNode.id) && targetType === 'image') {
            visited.add(targetNode.id);
            queue.push(targetNode.id);
          }
        }
      }
      return false;
    };

    const orphanCastingNodes = castingNodes.filter(c => !castingFeedsDownstreamVisual(c.id));
    const linkedCastingCount = castingNodes.length - orphanCastingNodes.length;

    if (keyframeNodes.length > 0) {
      const hasUpstreamCastingVisual = (startNodeId: string): boolean => {
        const visited = new Set<string>([startNodeId]);
        const queue: string[] = [startNodeId];
        while (queue.length > 0) {
          const curId = queue.shift()!;
          for (const { sourceNode } of incomingByTarget.get(curId) ?? []) {
            if (castingNodeIds.has(sourceNode.id)) return true;
            if (!visited.has(sourceNode.id) && ['image', 'stage3d'].includes(nodeTypeOf(sourceNode))) {
              visited.add(sourceNode.id);
              queue.push(sourceNode.id);
            }
          }
        }
        return false;
      };

      const hasUploadedImageRef = (node: TvCanvasGraphNode): boolean => {
        const data = (node.data && typeof node.data === 'object' ? node.data : {}) as Record<string, unknown>;
        return hasNonEmptyAssetRef(data, [
          'referenceAssets',
          'uploadedAssetIds',
          'sourceAssetId',
          'firstFrameAssetId',
          'imageAssetId',
          'inputAssetIds',
        ]);
      };

      const unlinkedKeyframes = keyframeNodes.filter(
        kf => !hasUpstreamCastingVisual(kf.id) && !hasUploadedImageRef(kf),
      );
      const linkedKeyframeCount = keyframeNodes.length - unlinkedKeyframes.length;
      const castingIdList = castingNodes.map(c => `"${c.id}"`).join(', ');

      // Only escalate to blocking error when NO casting anchor feeds either keyframes or Ref2V videos.
      if (linkedKeyframeCount === 0 && linkedCastingCount === 0 && unlinkedKeyframes.length > 0) {
        for (const kf of unlinkedKeyframes) {
          issues.push({
            code: 'unlinked_character_reference',
            severity: 'error',
            nodeId: kf.id,
            message: `Shot keyframe "${kf.id}" lacks an explicit incoming reference edge from canvas character turnaround node(s) (${castingIdList}).`,
            fixHint: `Wire the participating character turnaround node(s) (${castingIdList}) to "${kf.id}" via a "ref_image" edge and set "${kf.id}" to mode "image-to-image" with a reference-capable image model before quoting.`,
          });
        }
      } else if (orphanCastingNodes.length > 0 && unlinkedKeyframes.length > 0) {
        const unlinkedKfList = unlinkedKeyframes.map(kf => `"${kf.id}"`).join(', ');
        for (const castNode of orphanCastingNodes) {
          issues.push({
            code: 'unlinked_character_reference',
            severity: 'error',
            nodeId: castNode.id,
            message: `Character turnaround node "${castNode.id}" is not wired to any downstream shot keyframe while unlinked keyframe(s) exist (${unlinkedKfList}).`,
            fixHint: `Connect "${castNode.id}" to its participating shot keyframe node(s) via "ref_image" edges (mode "image-to-image") before quoting.`,
          });
        }
      } else {
        for (const kf of unlinkedKeyframes) {
          issues.push({
            code: 'keyframe_missing_character_ref',
            severity: 'warning',
            nodeId: kf.id,
            message: `Shot keyframe "${kf.id}" has no incoming character turnaround reference edge; verify whether this shot is intentionally characterless.`,
            fixHint: `If a recurring character appears in "${kf.id}", connect their turnaround node via "ref_image" and set mode "image-to-image".`,
          });
        }
      }
    } else if (videoShotCount > 0 && linkedCastingCount === 0) {
      // Zero-keyframe Ref2V canvas where NO character anchor is wired to any reference-to-video node.
      const hasRef2vVideo = [...nodeById.values()].some(n => {
        if (nodeTypeOf(n) !== 'video') return false;
        const m = normalizedModeOf(n);
        return m === 'reference-to-video' || m === 'ref2v' || m === 'r2v';
      });
      if (hasRef2vVideo) {
        for (const castNode of orphanCastingNodes) {
          issues.push({
            code: 'unlinked_character_reference',
            severity: 'error',
            nodeId: castNode.id,
            message: `Character anchor "${castNode.id}" is not wired to any downstream reference-to-video shot on this canvas.`,
            fixHint: `Connect "${castNode.id}" to its participating reference-to-video node(s) via "ref_image" edges before quoting.`,
          });
        }
      }
    }
  }

  if (sceneAnchorNodes.length > 0 && (sharedKeyframeNodes.length > 0 || videoShotCount > 0)) {
    const keyframeNodeIds = new Set(sharedKeyframeNodes.map(n => n.id));
    const sceneFeedsDownstreamVisual = (anchorId: string): boolean => {
      const visited = new Set<string>([anchorId]);
      const queue: string[] = [anchorId];
      while (queue.length > 0) {
        const curId = queue.shift()!;
        for (const { targetNode } of outgoingBySource.get(curId) ?? []) {
          if (keyframeNodeIds.has(targetNode.id)) return true;
          const targetType = nodeTypeOf(targetNode);
          if (targetType === 'video') {
            const vMode = normalizedModeOf(targetNode);
            if (vMode === 'reference-to-video' || vMode === 'ref2v' || vMode === 'r2v') return true;
          }
          if (!visited.has(targetNode.id) && targetType === 'image') {
            visited.add(targetNode.id);
            queue.push(targetNode.id);
          }
        }
      }
      return false;
    };

    for (const sceneNode of sceneAnchorNodes) {
      if (!sceneFeedsDownstreamVisual(sceneNode.id)) {
        issues.push({
          code: 'unlinked_scene_reference',
          severity: 'warning',
          nodeId: sceneNode.id,
          message: `Scene anchor "${sceneNode.id}" is not wired to any downstream shot keyframe or reference-to-video node.`,
          fixHint: `Connect "${sceneNode.id}" to its participating shot keyframe node(s) via "ref_image" edges (mode "image-to-image") to keep location geometry and lighting consistent.`,
        });
      }
    }
  }

  const errorCount = issues.filter(i => i.severity === 'error').length;
  const warningCount = issues.filter(i => i.severity === 'warning').length;
  const passed = errorCount === 0;

  return {
    studio: 'tv',
    verifier: 'canvas_audit',
    passed,
    summary: passed
      ? `Canvas audit passed (${nodeById.size} nodes, ${edges.length} edges, ${warningCount} warning(s)).`
      : `Canvas audit failed with ${errorCount} error(s) and ${warningCount} warning(s).`,
    stats: {
      nodeCount: nodeById.size,
      edgeCount: edges.length,
      visualNodeCount: visualNodes.length,
      videoShotCount,
      totalVideoDurationSec: Number(totalVideoDurationSec.toFixed(2)),
      ...(targetAspectRatio ? { targetAspectRatio } : {}),
      ...(maxDurationSec !== undefined ? { maxDurationSec } : {}),
      errorCount,
      warningCount,
    },
    issues,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Read-Only Interactive Story Verifier (`interactive_audit`)
// ---------------------------------------------------------------------------

interface OutgoingTransition {
  readonly targetId: string;
  readonly kind: 'choice' | 'next' | 'event' | 'timeout';
  readonly choiceId?: string;
}

function isEndingScene(scene: TvInternalInteractiveScene): boolean {
  return scene.role === 'ending' || Boolean(scene.ending);
}

function isCanonicalId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id === id.trim();
}

function collectSceneTransitions(scene: TvInternalInteractiveScene): OutgoingTransition[] {
  const out: OutgoingTransition[] = [];
  if (Array.isArray(scene.choices)) {
    for (const choice of scene.choices) {
      if (choice) out.push({ targetId: choice.targetNodeId ?? '', kind: 'choice', choiceId: choice.id });
    }
  }
  if (typeof scene.nextNodeId === 'string' && scene.nextNodeId) {
    out.push({ targetId: scene.nextNodeId, kind: 'next' });
  }
  const timer = scene.choiceTrigger;
  if ((timer?.countdownMs ?? 0) > 0 && timer?.timeoutTargetNodeId) {
    out.push({ targetId: timer.timeoutTargetNodeId, kind: 'timeout', choiceId: timer.timeoutChoiceId });
  }
  if (Array.isArray(scene.events)) {
    for (const ev of scene.events) {
      if (!ev || typeof ev !== 'object') continue;
      for (const targetKey of ['targetNodeId', 'successTargetNodeId', 'failTargetNodeId'] as const) {
        const target = ev[targetKey];
        if (typeof target === 'string' && target) {
          out.push({ targetId: target, kind: 'event', choiceId: ev.id });
        }
      }
      if (typeof ev.hotspot?.targetNodeId === 'string' && ev.hotspot.targetNodeId) {
        out.push({ targetId: ev.hotspot.targetNodeId, kind: 'event', choiceId: ev.id });
      }
      if (typeof ev.qte?.successTargetNodeId === 'string' && ev.qte.successTargetNodeId) {
        out.push({ targetId: ev.qte.successTargetNodeId, kind: 'event', choiceId: ev.id });
      }
      if (typeof ev.qte?.failTargetNodeId === 'string' && ev.qte.failTargetNodeId) {
        out.push({ targetId: ev.qte.failTargetNodeId, kind: 'event', choiceId: ev.id });
      }
      if (Array.isArray(ev.branches)) {
        for (const branch of ev.branches) {
          if (branch && typeof branch.targetNodeId === 'string' && branch.targetNodeId) {
            out.push({ targetId: branch.targetNodeId, kind: 'event', choiceId: branch.id ?? ev.id });
          }
        }
      }
    }
  }
  return out;
}

/**
 * Deterministic read-only interactive drama graph audit (`interactive_audit`).
 * Verifies start-scene reachability, dead-end branches, orphan scenes,
 * broken choice target IDs, missing endings, and inescapable cycles.
 */
export function runTvInteractiveAudit(story: TvInternalInteractiveStoryGraph): TvInteractiveAuditReport {
  const issues: TvAuditIssue[] = [];
  const scenes = Array.isArray(story?.nodes) ? story.nodes : [];
  const sceneById = new Map<string, TvInternalInteractiveScene>();
  const castIds = new Set<string>();
  for (const member of story?.cast ?? []) {
    if (!isCanonicalId(member.id)) {
      issues.push({
        code: 'invalid_cast_id', severity: 'error', message: 'A character has an empty or untrimmed id.',
        fixHint: 'Use a non-empty character id without surrounding whitespace.',
      });
      continue;
    }
    if (castIds.has(member.id)) issues.push({
      code: 'duplicate_cast_id', severity: 'error',
      message: `Multiple characters share the id "${member.id}".`,
      fixHint: 'Give each character a unique id and update the affected scenes.',
    });
    castIds.add(member.id);
  }

  // 1. Index scenes and flag duplicates.
  for (const scene of scenes) {
    if (!scene || !isCanonicalId(scene.id)) {
      issues.push({
        code: 'invalid_scene_id',
        severity: 'error',
        message: 'Interactive story contains a scene with a missing, empty or untrimmed id.',
        fixHint: 'Assign every scene a unique non-empty id.',
      });
      continue;
    }
    if (sceneById.has(scene.id)) {
      issues.push({
        code: 'duplicate_scene_id',
        severity: 'error',
        nodeId: scene.id,
        message: `Duplicate scene id "${scene.id}" found in interactive story.`,
        fixHint: `Ensure every scene has a unique id and remove duplicate "${scene.id}".`,
      });
      continue;
    }
    sceneById.set(scene.id, scene);
  }

  // 2. Check start scene.
  const startId = story?.startNodeId;
  const hasValidStart = Boolean(startId && sceneById.has(startId));
  if (!hasValidStart) {
    issues.push({
      code: 'missing_start_scene',
      severity: 'error',
      message: startId
        ? `Start scene "${startId}" does not exist in story nodes.`
        : 'Interactive story is missing startNodeId.',
      fixHint: 'Set startNodeId to the id of the opening scene.',
    });
  }

  // 3. Collect outgoing transitions, validate choice targets, and build adjacency maps.
  const validOutgoing = new Map<string, string[]>();
  const reverseAdj = new Map<string, string[]>();
  const endingIds: string[] = [];

  for (const scene of sceneById.values()) {
    if (isEndingScene(scene)) {
      endingIds.push(scene.id);
    }
    for (const choice of scene.choices ?? []) {
      if (!isCanonicalId(choice.id)) issues.push({
        code: 'invalid_choice_id', severity: 'error', nodeId: scene.id,
        message: 'A choice has an empty or untrimmed id.',
        fixHint: 'Use a non-empty choice id without surrounding whitespace.',
      });
    }
    const timer = scene.choiceTrigger;
    if (timer && (timer.countdownMs ?? 0) > 0) {
      const choice = timer.timeoutChoiceId && scene.choices?.find(item => item.id === timer.timeoutChoiceId);
      // Only visible decisions start a countdown. A hidden, locked choice may never appear.
      if (timer.timeoutChoiceId && !choice) {
        issues.push({
          code: 'invalid_timeout_choice', severity: 'error', nodeId: scene.id, choiceId: timer.timeoutChoiceId,
          message: 'The timeout choice does not exist in this scene.',
          fixHint: 'Select a timeoutChoiceId from this scene’s choices.',
        });
      } else if ((!choice || choice.condition) && !timer.timeoutTargetNodeId) {
        issues.push({
          code: 'missing_timeout_target', severity: 'error', nodeId: scene.id,
          message: 'The countdown has no guaranteed destination.',
          fixHint: 'Provide an unconditional timeout choice or set timeoutTargetNodeId as a fallback.',
        });
      } else if (!scene.choices?.some(item => !item.condition || item.lockedMode !== 'hidden')) {
        issues.push({
          code: 'countdown_without_choices', severity: 'error', nodeId: scene.id,
          message: 'The countdown needs at least one visible choice.',
          fixHint: 'Keep a choice visible even when locked, or disable the countdown and use nextNodeId.',
        });
      }
    } else if ([timer?.timeoutChoiceId, timer?.timeoutTargetNodeId].some(id => id != null && id !== id.trim())) {
      // Disabled destinations need not resolve, but stored IDs must still be canonical.
      issues.push({
        code: 'invalid_timeout_id', severity: 'error', nodeId: scene.id,
        message: 'A disabled timer contains an untrimmed destination id.',
        fixHint: 'Remove surrounding whitespace from timeoutChoiceId and timeoutTargetNodeId.',
      });
    }
    for (const id of scene.characterIds ?? []) {
      if (!castIds.has(id)) issues.push({
        code: 'invalid_character_ref', severity: 'error', nodeId: scene.id,
        message: `Character "${id}" is missing from the cast.`,
        fixHint: 'Use a character ID from the story cast.',
      });
    }
    const transitions = collectSceneTransitions(scene);
    const targets: string[] = [];
    for (const tr of transitions) {
      if (!tr.targetId || !sceneById.has(tr.targetId)) {
        issues.push({
          code: 'broken_choice_target',
          severity: 'error',
          nodeId: scene.id,
          ...(tr.choiceId ? { choiceId: tr.choiceId } : {}),
          message: `Scene "${scene.id}" has a ${tr.kind} transition pointing to missing target "${tr.targetId || '<empty>'}".`,
          fixHint: `Update the targetNodeId on scene "${scene.id}" to reference an existing scene id.`,
        });
        continue;
      }
      targets.push(tr.targetId);
      const rev = reverseAdj.get(tr.targetId) ?? [];
      rev.push(scene.id);
      reverseAdj.set(tr.targetId, rev);
    }
    validOutgoing.set(scene.id, targets);
  }

  // 4. Missing endings check.
  if (endingIds.length === 0) {
    issues.push({
      code: 'missing_endings',
      severity: 'error',
      message: 'Interactive story has no ending scenes (role="ending").',
      fixHint: 'Mark at least one terminal scene with role="ending" so players can complete the story.',
    });
  }

  // 5. BFS reachability from start scene.
  const reachable = new Set<string>();
  if (hasValidStart) {
    const queue: string[] = [startId];
    reachable.add(startId);
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      for (const nextId of validOutgoing.get(current) ?? []) {
        if (!reachable.has(nextId)) {
          reachable.add(nextId);
          queue.push(nextId);
        }
      }
    }
  }

  // 6. Reverse BFS from all endings to detect inescapable cycles.
  const canReachEnding = new Set<string>(endingIds);
  {
    const queue: string[] = [...endingIds];
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      for (const prevId of reverseAdj.get(current) ?? []) {
        if (!canReachEnding.has(prevId)) {
          canReachEnding.add(prevId);
          queue.push(prevId);
        }
      }
    }
  }

  const unreachableSceneIds: string[] = [];
  const deadEndSceneIds: string[] = [];

  for (const scene of sceneById.values()) {
    const ending = isEndingScene(scene);
    const outgoing = validOutgoing.get(scene.id) ?? [];

    if (hasValidStart && !reachable.has(scene.id)) {
      unreachableSceneIds.push(scene.id);
      issues.push({
        code: ending ? 'unreachable_ending' : 'orphan_scene',
        severity: 'error',
        nodeId: scene.id,
        message: ending
          ? `Ending scene "${scene.id}" is unreachable from start scene "${startId}".`
          : `Orphan scene "${scene.id}" is unreachable from start scene "${startId}".`,
        fixHint: `Connect an incoming choice or transition leading to "${scene.id}", or remove the unused scene.`,
      });
    }

    if (!ending && outgoing.length === 0) {
      deadEndSceneIds.push(scene.id);
      issues.push({
        code: 'dead_end_branch',
        severity: 'error',
        nodeId: scene.id,
        message: `Non-ending scene "${scene.id}" is a dead-end branch with zero valid outgoing choices or transitions.`,
        fixHint: `Add outgoing choices/nextNodeId on "${scene.id}", or mark "${scene.id}" as role="ending".`,
      });
    } else if (hasValidStart && reachable.has(scene.id) && !ending && endingIds.length > 0 && !canReachEnding.has(scene.id)) {
      issues.push({
        code: 'inescapable_cycle',
        severity: 'error',
        nodeId: scene.id,
        message: `Reachable scene "${scene.id}" cannot reach any ending scene (trapped in a loop or dead branch).`,
        fixHint: `Add a choice or path from "${scene.id}" (or its branch) that leads to an ending scene.`,
      });
    }

    // 7. Timing bounds within scene media duration (when durationMs is specified).
    const durationMs = typeof scene.media?.durationMs === 'number' && Number.isFinite(scene.media.durationMs) && scene.media.durationMs > 0
      ? scene.media.durationMs
      : undefined;
    if (durationMs !== undefined) {
      const triggerAtMs = scene.choiceTrigger?.triggerAtMs;
      if (typeof triggerAtMs === 'number' && Number.isFinite(triggerAtMs) && (triggerAtMs < 0 || triggerAtMs > durationMs)) {
        issues.push({
          code: 'timing_out_of_bounds',
          severity: 'error',
          nodeId: scene.id,
          message: `Scene "${scene.id}" choiceTrigger.triggerAtMs (${triggerAtMs}) is outside [0, ${durationMs}].`,
          fixHint: `Clamp choiceTrigger.triggerAtMs on scene "${scene.id}" within [0, ${durationMs}].`,
        });
      }
    }

    // 8. Stage interaction coordinates & choice references.
    const choiceIds = new Set((scene.choices ?? []).map(c => c.id).filter(Boolean));
    const interaction = scene.branchInteraction;
    if (interaction) {
      const checkPct = (val: unknown, label: string) => {
        if (typeof val === 'number' && (!Number.isFinite(val) || val < 0 || val > 100)) {
          issues.push({
            code: 'invalid_interaction',
            severity: 'error',
            nodeId: scene.id,
            message: `Scene "${scene.id}" has out-of-range ${label} (${val}); expected 0..100.`,
            fixHint: `Adjust ${label} on scene "${scene.id}" to stay within 0..100.`,
          });
        }
      };
      const checkRadius = (val: unknown, label: string) => {
        if (typeof val === 'number' && (!Number.isFinite(val) || val <= 0 || val > 45)) {
          issues.push({
            code: 'invalid_interaction',
            severity: 'error',
            nodeId: scene.id,
            message: `Scene "${scene.id}" has invalid ${label} (${val}); expected (0, 45].`,
            fixHint: `Set ${label} on scene "${scene.id}" strictly inside (0, 45].`,
          });
        }
      };
      if (interaction.actor) {
        checkPct(interaction.actor.startX, 'branchInteraction.actor.startX');
        checkPct(interaction.actor.startY, 'branchInteraction.actor.startY');
      }
      if (interaction.dropTarget) {
        checkPct(interaction.dropTarget.xPct, 'branchInteraction.dropTarget.xPct');
        checkPct(interaction.dropTarget.yPct, 'branchInteraction.dropTarget.yPct');
        checkRadius(interaction.dropTarget.radiusPct, 'branchInteraction.dropTarget.radiusPct');
      }
      if (Array.isArray(interaction.zones)) {
        for (const zone of interaction.zones) {
          if (!zone) continue;
          checkPct(zone.xPct, 'branchInteraction.zone.xPct');
          checkPct(zone.yPct, 'branchInteraction.zone.yPct');
          checkRadius(zone.radiusPct, 'branchInteraction.zone.radiusPct');
          if (zone.choiceId && !choiceIds.has(zone.choiceId)) {
            issues.push({
              code: 'invalid_interaction',
              severity: 'error',
              nodeId: scene.id,
              choiceId: zone.choiceId,
              message: `Scene "${scene.id}" interaction zone references missing choiceId "${zone.choiceId}".`,
              fixHint: `Bind each interaction zone on scene "${scene.id}" to an existing choiceId.`,
            });
          }
        }
      }
    }

    // 9. Timed events: timing bounds, hotspot geometry, and condition_route fallback guard.
    if (Array.isArray(scene.events)) {
      for (const ev of scene.events) {
        if (!ev) continue;
        if (durationMs !== undefined) {
          if (typeof ev.triggerAtMs === 'number' && Number.isFinite(ev.triggerAtMs) && (ev.triggerAtMs < 0 || ev.triggerAtMs > durationMs)) {
            issues.push({
              code: 'timing_out_of_bounds',
              severity: 'error',
              nodeId: scene.id,
              message: `Scene "${scene.id}" event "${ev.id ?? ev.kind ?? 'event'}" triggerAtMs (${ev.triggerAtMs}) is outside [0, ${durationMs}].`,
              fixHint: `Clamp event triggerAtMs on scene "${scene.id}" within [0, ${durationMs}].`,
            });
          }
          if (
            typeof ev.endAtMs === 'number'
            && Number.isFinite(ev.endAtMs)
            && (ev.endAtMs < 0 || ev.endAtMs > durationMs || (typeof ev.triggerAtMs === 'number' && ev.endAtMs < ev.triggerAtMs))
          ) {
            issues.push({
              code: 'timing_out_of_bounds',
              severity: 'error',
              nodeId: scene.id,
              message: `Scene "${scene.id}" event "${ev.id ?? ev.kind ?? 'event'}" endAtMs (${ev.endAtMs}) is invalid for duration ${durationMs}ms.`,
              fixHint: `Ensure endAtMs on scene "${scene.id}" satisfies triggerAtMs <= endAtMs <= ${durationMs}.`,
            });
          }
        }
        if (ev.hotspot) {
          const { xPct, yPct, widthPct, heightPct } = ev.hotspot;
          const invalidRect =
            (typeof xPct === 'number' && (!Number.isFinite(xPct) || xPct < 0 || xPct > 100))
            || (typeof yPct === 'number' && (!Number.isFinite(yPct) || yPct < 0 || yPct > 100))
            || (typeof widthPct === 'number' && (!Number.isFinite(widthPct) || widthPct <= 0 || widthPct > 100))
            || (typeof heightPct === 'number' && (!Number.isFinite(heightPct) || heightPct <= 0 || heightPct > 100));
          if (invalidRect) {
            issues.push({
              code: 'invalid_interaction',
              severity: 'error',
              nodeId: scene.id,
              message: `Scene "${scene.id}" hotspot event "${ev.id ?? 'hotspot'}" has out-of-range coordinates or dimensions.`,
              fixHint: `Keep hotspot xPct/yPct within 0..100 and widthPct/heightPct within (0, 100].`,
            });
          }
        }
        if (ev.kind === 'condition_route' && Array.isArray(ev.branches) && ev.branches.length > 0) {
          // Match interactive-engine.ts: isFallback wins unconditionally, and evaluateCondition
          // returns true for missing conditions or empty 'all' clauses, but false for empty 'any' clauses.
          const hasFallback = ev.branches.some((branch) => {
            if (!branch) return false;
            if (branch.isFallback) return true;
            if (!branch.condition) return true;
            return (
              branch.condition.mode !== 'any'
              && Array.isArray(branch.condition.clauses)
              && branch.condition.clauses.length === 0
            );
          });
          if (!hasFallback) {
            issues.push({
              code: 'missing_condition_fallback',
              severity: 'warning',
              nodeId: scene.id,
              message: `Scene "${scene.id}" condition_route event "${ev.id ?? 'condition_route'}" has no unguarded fallback branch.`,
              fixHint: `Add a fallback branch (isFallback: true or unguarded) on scene "${scene.id}" so playback never stalls.`,
            });
          }
        }
      }
    }
  }

  const reachableEndingIds = endingIds.filter(id => reachable.has(id));
  if (hasValidStart && endingIds.length > 0 && reachableEndingIds.length === 0) {
    issues.push({
      code: 'no_reachable_ending',
      severity: 'error',
      message: `Start scene "${startId}" cannot reach any of the ${endingIds.length} ending scene(s).`,
      fixHint: 'Ensure at least one valid choice path connects the opening scene to an ending.',
    });
  }

  const errorCount = issues.filter(i => i.severity === 'error').length;
  const warningCount = issues.filter(i => i.severity === 'warning').length;
  const passed = errorCount === 0;

  return {
    studio: 'tv',
    verifier: 'interactive_audit',
    passed,
    summary: passed
      ? `Interactive story audit passed (${sceneById.size} scenes, ${reachableEndingIds.length}/${endingIds.length} reachable endings).`
      : `Interactive story audit failed with ${errorCount} error(s) and ${warningCount} warning(s).`,
    stats: {
      totalScenes: sceneById.size,
      endingCount: endingIds.length,
      reachableSceneCount: reachable.size,
      unreachableSceneCount: unreachableSceneIds.length,
      reachableEndingCount: reachableEndingIds.length,
      deadEndCount: deadEndSceneIds.length,
      errorCount,
      warningCount,
    },
    reachableSceneIds: [...reachable],
    unreachableSceneIds,
    reachableEndingIds,
    deadEndSceneIds,
    issues,
  };
}
