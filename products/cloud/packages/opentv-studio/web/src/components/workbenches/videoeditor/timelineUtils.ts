import { buildAssetUrl, isExpiredSignedAssetUrl, isExpiringSignedAssetUrl, isExternalAssetUrl, localAssetLocation, timelineThumbnailUrl } from '../../../../../../../packages/opentv-shared/asset-urls.ts';
import { extractNodeSubtitleCues } from '../../../utils/editorSubtitles.ts';
import { classifyImageNodeRole } from '../../canvas/canvasGuardrails.ts';
import type {
  AspectRatio,
  AssetRef,
  CanvasDocument,
  CanvasNode,
  EditorFilterPreset,
  EditorSubtitleItem,
  EditorTimelineClip,
  EditorTimelineState,
  EditorTrackKind,
  EditorTransitionType,
} from '../../../../../../../packages/opentv-shared/types.ts';

export type EditorQuickTemplate = 'montage' | 'talking-head' | 'drama-batch';

export type SyncTimelineResult =
  | {
      status: 'synced';
      timeline: EditorTimelineState;
      visualCount: number;
      audioCount: number;
      subtitleCount: number;
    }
  | { status: 'upstream-unfinished'; missingCount: number }
  | { status: 'empty' };

export type MediaTarget = 'video' | 'audio-vo' | 'audio-bgm';

export function matchesMediaTarget(kind: AssetRef['kind'], target: MediaTarget | null): boolean {
  if (!target) return kind === 'image' || kind === 'video' || kind === 'audio';
  return target === 'video' ? kind === 'image' || kind === 'video' : kind === 'audio';
}

const BGM_ROLE_ALIASES = new Set(['bgm', 'music', 'score']);
const SFX_ROLE_ALIASES = new Set(['sfx', 'sound-effect', 'sound-effects', 'sound_effect', 'sound_effects']);

export function resolveMediaTrack(
  asset: Pick<AssetRef, 'kind' | 'role'>,
  target: MediaTarget | null,
  hint?: EditorTrackKind,
): EditorTrackKind {
  if (asset.kind !== 'audio') return 'video';
  if (target === 'audio-vo') return target;
  const normalizedRole = typeof asset.role === 'string' ? asset.role.trim().toLowerCase() : '';
  if (hint === 'audio-sfx' || SFX_ROLE_ALIASES.has(normalizedRole)) return 'audio-sfx';
  if (target === 'audio-bgm' || hint === 'audio-bgm' || BGM_ROLE_ALIASES.has(normalizedRole)) {
    return 'audio-bgm';
  }
  return 'audio-vo';
}

/**
 * Updates the project-wide Keep Clip Audio toggle without overwriting per-clip `keepAudio`
 * flags so re-enabling restores native-audio vs silent-clip intent on hybrid canvases.
 */
export function setTimelineKeepClipAudio(
  timeline: EditorTimelineState,
  enabled: boolean,
): EditorTimelineState {
  return {
    ...timeline,
    keepClipAudio: enabled,
    ...(timeline.packaging?.keepClipAudio !== undefined
      ? { packaging: { ...timeline.packaging, keepClipAudio: enabled } }
      : {}),
  };
}

/**
 * Resolves effective clip audio retention for preview/UI parity: explicit project-level
 * `keepClipAudio: false` acts as a master mute without destroying per-clip `keepAudio`.
 */
export function resolveEffectiveClipKeepAudio(
  clip: Pick<EditorTimelineClip, 'keepAudio'>,
  timeline: Pick<EditorTimelineState, 'keepClipAudio' | 'packaging'>,
): boolean | undefined {
  const globalKeep = timeline.packaging?.keepClipAudio ?? timeline.keepClipAudio;
  if (globalKeep === false) return false;
  return clip.keepAudio ?? globalKeep;
}


export interface ActiveVideoFrameState {
  activeClip: EditorTimelineClip | null;
  outgoingClip: EditorTimelineClip | null;
  transitionType: EditorTransitionType;
  transitionProgress: number;
}

export interface ActiveClipsSnapshot {
  video: ActiveVideoFrameState;
  audioClips: EditorTimelineClip[];
  subtitles: EditorSubtitleItem[];
}

export const DEFAULT_IMAGE_DURATION_SEC = 3;
export const DEFAULT_VIDEO_DURATION_SEC = 5;
export const DEFAULT_AUDIO_DURATION_SEC = 4;
export const MIN_TIMELINE_DURATION_SEC = 5;
export const MIN_CLIP_DURATION_SEC = 0.2;
export const MIN_TIMELINE_PX_PER_SEC = 6;
export const MAX_TIMELINE_PX_PER_SEC = 600;
export const DEFAULT_TIMELINE_PX_PER_SEC = 72;

const VALID_TRANSITIONS = new Set<EditorTransitionType>([
  'none',
  'fade',
  'dissolve',
  'wipeleft',
  'wiperight',
  'slideleft',
]);

export function roundSec(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1000) / 1000;
}

export function clampNum(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function normalizeTimelineAspectRatio(
  aspectRatio?: AspectRatio,
): EditorTimelineState['aspectRatio'] {
  if (
    aspectRatio === '16:9' ||
    aspectRatio === '9:16' ||
    aspectRatio === '1:1' ||
    aspectRatio === '4:3'
  ) {
    return aspectRatio;
  }
  return '9:16';
}

export function sortNodesLeftToRight(nodes: CanvasNode[]): CanvasNode[] {
  return [...nodes].sort((a, b) => {
    const dx = a.position.x - b.position.x;
    if (Math.abs(dx) > 10) return dx;
    const dy = a.position.y - b.position.y;
    if (dy !== 0) return dy;
    return a.id.localeCompare(b.id);
  });
}

const MUSIC_MODEL_RE = /(?:^|[-_/:])(?:music|suno|udio)(?:[-_/.]|$)/i;
const SFX_MODEL_RE = /sfx|sound[-_]?effect/i;

export function resolveAudioTrackKind(
  node: Pick<CanvasNode, 'data'>,
  asset?: Pick<AssetRef, 'role'>,
): Exclude<EditorTrackKind, 'video'> {
  const data = (node.data ?? {}) as Record<string, unknown>;
  const trackKind = String(data.audioTrackKind ?? data.trackKind ?? data.kind ?? '').trim().toLowerCase();
  const nodeRole = typeof data.role === 'string' ? data.role.trim().toLowerCase() : '';
  const assetRole = typeof asset?.role === 'string' ? asset.role.trim().toLowerCase() : '';
  const mode = typeof data.mode === 'string' ? data.mode.trim().toLowerCase() : '';
  const model = typeof data.model === 'string' ? data.model.trim() : '';

  if (
    BGM_ROLE_ALIASES.has(trackKind) ||
    BGM_ROLE_ALIASES.has(nodeRole) ||
    BGM_ROLE_ALIASES.has(assetRole) ||
    mode === 'text-to-music' ||
    (model && MUSIC_MODEL_RE.test(model))
  ) {
    return 'audio-bgm';
  }
  if (
    SFX_ROLE_ALIASES.has(trackKind) ||
    SFX_ROLE_ALIASES.has(nodeRole) ||
    SFX_ROLE_ALIASES.has(assetRole) ||
    mode === 'text-to-sfx' ||
    mode === 'sfx' ||
    (model && SFX_MODEL_RE.test(model))
  ) {
    return 'audio-sfx';
  }
  return 'audio-vo';
}

function getNodeVisualAssets(node: CanvasNode): AssetRef[] {
  if (node.type === 'video' || node.type === 'editor') {
    const outs = (node.data.outputAssets ?? []).filter((a) => a.kind === 'video');
    if (outs.length > 0) return outs;
    return (node.data.outputAssets ?? []).filter((a) => a.kind === 'image');
  }
  if (node.type === 'image' || node.type === 'stage3d') {
    return (node.data.outputAssets ?? []).filter((a) => a.kind === 'image');
  }
  return [];
}

function getNodeAudioAssets(node: CanvasNode): AssetRef[] {
  if (node.type !== 'audio') return [];
  return (node.data.outputAssets ?? []).filter((a) => a.kind === 'audio');
}

/**
 * Finds a static image keyframe/poster associated with a video node (either attached in
 * `inputAssets` or produced by a directly connected upstream `image`/`stage3d` node) so the
 * video editor media bin and preview monitor avoid black boxes while `<video>` metadata loads
 * (OPEND-8704).
 */
export function findUpstreamPosterAsset(
  canvas: Pick<CanvasDocument, 'nodes' | 'edges'> | null | undefined,
  nodeId: string | undefined,
): AssetRef | undefined {
  if (!canvas?.nodes?.length || !nodeId) return undefined;
  const node = canvas.nodes.find((n) => n.id === nodeId);
  if (!node) return undefined;
  const directInputImage = (node.data.inputAssets ?? []).find(
    (a) => a.kind === 'image' && Boolean(a.relativePath || a.url),
  );
  if (directInputImage) return directInputImage;

  const edges = canvas.edges ?? [];
  const nodeById = new Map(canvas.nodes.map((n) => [n.id, n]));
  for (const edge of edges) {
    if (edge.target !== nodeId) continue;
    const src = nodeById.get(edge.source);
    if (!src || (src.type !== 'image' && src.type !== 'stage3d')) continue;
    const img = (src.data.outputAssets ?? []).find(
      (a) => a.kind === 'image' && Boolean(a.relativePath || a.url),
    );
    if (img) return img;
  }
  return undefined;
}

const BGM_LABEL_RE = /(?:^|[\s·_-])(?:bgm|background\s*music)(?:$|[\s·_-])|配乐|背景音乐/i;

function readVoDialogueText(node: Pick<CanvasNode, 'data'>): string {
  const data = (node.data ?? {}) as Record<string, unknown>;
  for (const candidate of [data.dialogueText, data.text, data.prompt]) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return '';
}

export function importSubtitlesFromCanvas(
  canvas?: Pick<CanvasDocument, 'nodes' | 'edges'> | null,
  existingClips?: readonly EditorTimelineClip[],
): EditorSubtitleItem[] {
  if (!canvas?.nodes?.length) return [];
  const scriptNodes = sortNodesLeftToRight(
    canvas.nodes.filter(
      (n) => n.type === 'script' && Array.isArray(n.data.scriptShots) && n.data.scriptShots.length > 0,
    ),
  );
  const subtitles: EditorSubtitleItem[] = [];
  let cursor = 0;

  for (const node of scriptNodes) {
    const shots = [...(node.data.scriptShots ?? [])].sort((a, b) => a.index - b.index);
    for (const shot of shots) {
      const dur = Math.max(0.5, shot.durationSec || DEFAULT_VIDEO_DURATION_SEC);
      const dialogue = (shot.dialogue ?? '').trim();
      if (dialogue.length > 0) {
        subtitles.push({
          id: `sub-${node.id}-${shot.id}`,
          startSec: roundSec(cursor),
          endSec: roundSec(cursor + Math.max(0.6, dur - 0.15)),
          text: dialogue,
        });
      }
      cursor = roundSec(cursor + dur);
    }
  }
  if (subtitles.length > 0) return subtitles;

  // Fallback (OPEND-8699): derive timed subtitles from voiceover audio nodes (aligned to
  // existing A1 voiceover clip timing when available, or sequential audio durations).
  const voNodes = sortNodesLeftToRight(
    canvas.nodes.filter((n) => n.type === 'audio' && resolveAudioTrackKind(n) === 'audio-vo'),
  );
  if (voNodes.length === 0) return [];
  const voClipByNodeId = new Map<string, EditorTimelineClip>();
  for (const clip of existingClips ?? []) {
    if (clip.track === 'audio-vo' && clip.sourceNodeId && !voClipByNodeId.has(clip.sourceNodeId)) {
      voClipByNodeId.set(clip.sourceNodeId, clip);
    }
  }

  let voCursor = 0;
  for (const node of voNodes) {
    const dialogue = readVoDialogueText(node);
    const matchedClip = voClipByNodeId.get(node.id);
    const assetDur = getNodeAudioAssets(node)[0]?.durationSec;
    const dur = Math.max(
      0.5,
      matchedClip?.durationSec
        ?? (assetDur && assetDur > 0 ? assetDur : undefined)
        ?? (node.data.durationSec && node.data.durationSec > 0 ? node.data.durationSec : DEFAULT_AUDIO_DURATION_SEC),
    );
    const startSec = matchedClip ? matchedClip.startSec : voCursor;
    if (dialogue.length > 0) {
      subtitles.push({
        id: `sub-vo-${node.id}`,
        startSec: roundSec(startSec),
        endSec: roundSec(startSec + Math.max(0.5, dur - 0.1)),
        text: dialogue,
      });
    }
    voCursor = roundSec(startSec + dur);
  }
  return subtitles;
}

/**
 * Reconciles legacy persisted `editorTimeline` payloads when reopening older projects:
 * - OPEND-8708: moves misclassified BGM clips from `audio-vo` (A1) onto `audio-bgm` (A2) starting
 *   at 0s so background music plays concurrently instead of extending total timeline duration.
 * - OPEND-8699: hydrates empty `subtitles` from `editorNode.data` or upstream canvas script/VO nodes.
 */
export function reconcileSavedEditorTimeline(
  saved: EditorTimelineState,
  editorNode?: Pick<CanvasNode, 'id' | 'data'> | null,
  canvas?: Pick<CanvasDocument, 'nodes' | 'edges'> | null,
): EditorTimelineState {
  const nodeById = new Map((canvas?.nodes ?? []).map((n) => [n.id, n]));
  const hasExplicitBgmTrack = saved.clips.some((c) => c.track === 'audio-bgm');

  let bgmCursor = 0;
  let clipsChanged = false;
  const reconciledClips = saved.clips.map((clip) => {
    if (clip.track !== 'audio-vo' || clip.kind !== 'audio') return clip;
    const sourceNode = clip.sourceNodeId ? nodeById.get(clip.sourceNodeId) : undefined;
    const shouldBeBgm = sourceNode
      ? resolveAudioTrackKind(sourceNode) === 'audio-bgm'
      : !hasExplicitBgmTrack && BGM_LABEL_RE.test(clip.label ?? '');
    if (!shouldBeBgm) return clip;
    clipsChanged = true;
    const startSec = roundSec(bgmCursor);
    bgmCursor = roundSec(bgmCursor + clip.durationSec);
    return {
      ...clip,
      track: 'audio-bgm' as const,
      startSec,
      volume: clip.volume === 1 ? 0.25 : clip.volume,
    };
  });

  let subtitles = saved.subtitles ?? [];
  const needsIds = subtitles.some(cue => !cue.id);
  if (needsIds) {
    subtitles = subtitles.map((cue, index) => cue.id ? cue : { ...cue, id: `sub-node-${index + 1}` });
  }
  let subtitlesChanged = false;
  if (subtitles.length === 0) {
    const fromNode = extractNodeSubtitleCues(editorNode?.data);
    const hydrated = fromNode.length > 0 ? fromNode : importSubtitlesFromCanvas(canvas, reconciledClips);
    if (hydrated.length > 0) {
      subtitles = hydrated;
      subtitlesChanged = true;
    }
  }

  // Match cloud precedence. Explicit nulls suppress inherited cards after a save.
  const inherited = editorNode?.data.packaging;
  if (!clipsChanged && !subtitlesChanged && !needsIds && !inherited) return saved;
  return {
    ...saved,
    ...(inherited && { packaging: { ...inherited, ...saved.packaging } }),
    clips: reconciledClips,
    subtitles,
    ...(subtitlesChanged ? { burnSubtitles: true } : {}),
  };
}

export function countReconciledEditorSubtitles(
  editorNode?: Pick<CanvasNode, 'id' | 'data'> | null,
  canvas?: Pick<CanvasDocument, 'nodes' | 'edges'> | null,
): number {
  const direct = extractNodeSubtitleCues(editorNode?.data);
  if (direct.length > 0) return direct.length;
  return importSubtitlesFromCanvas(canvas, editorNode?.data.editorTimeline?.clips).length;
}

// A probe can finish after preview metadata or a manual edit. Only resize an
// untouched placeholder, even if the preview has already filled in its length.
export function applySourceDuration(
  clip: EditorTimelineClip,
  sourceDurationSec: number,
  initial: EditorTimelineClip = clip,
): EditorTimelineClip {
  const speed = clampNum(clip.speed ?? 1, 0.5, 2);
  const fallback = clip.kind === 'audio' ? DEFAULT_AUDIO_DURATION_SEC : DEFAULT_VIDEO_DURATION_SEC;
  const untouched = (clip.trimStartSec ?? 0) === 0 &&
    (clip.trimEndSec === undefined || Math.abs(clip.trimEndSec - clip.durationSec * speed) < 0.05) &&
    initial.durationSec === fallback &&
    (clip.sourceDurationSec === undefined
      ? clip.durationSec === initial.durationSec
      : clip.trimEndSec === clip.sourceDurationSec);
  if (!untouched) return { ...clip, sourceDurationSec };
  return {
    ...clip, sourceDurationSec, trimEndSec: sourceDurationSec,
    durationSec: roundSec(Math.max(MIN_CLIP_DURATION_SEC, sourceDurationSec / speed)),
  };
}

// Keep this bookkeeping local to the open editor. A duration can change twice
// (preview metadata, then probe), and edits may return to the exact default.
export function createDurationReconciler(initial: EditorTimelineClip[]) {
  const originals = new Map(initial.map(c => [c.id, c]));
  const trimmed = new Set<string>();
  const follows = new Map<string, string>();
  const last = new Map<EditorTrackKind, EditorTimelineClip>();
  for (const clip of [...initial].sort((a, b) => a.startSec - b.startSec)) {
    const previous = last.get(clip.track);
    if (previous?.sourceNodeId && clip.sourceNodeId &&
        roundSec(previous.startSec + previous.durationSec) === clip.startSec) {
      follows.set(clip.id, previous.id);
    }
    last.set(clip.track, clip);
  }

  function recordEdits(before: EditorTimelineClip[], after: EditorTimelineClip[]) {
    if (before === after) return;
    const beforeById = new Map(before.map(c => [c.id, c]));
    for (const clip of after) {
      const old = beforeById.get(clip.id);
      if (!old) continue;
      if (old.startSec !== clip.startSec || old.track !== clip.track) follows.delete(clip.id);
      if (old.durationSec !== clip.durationSec || old.trimStartSec !== clip.trimStartSec ||
          old.trimEndSec !== clip.trimEndSec || old.speed !== clip.speed) trimmed.add(clip.id);
    }
  }

  function reconcile(clips: EditorTimelineClip[], durationFor: (clip: EditorTimelineClip) => number | undefined) {
    const byId = new Map(clips.map((clip, index) => [clip.id, index]));
    const updated = clips.map(clip => {
      const sourceDurationSec = durationFor(clip);
      if (!sourceDurationSec) return clip;
      if (trimmed.has(clip.id)) return { ...clip, sourceDurationSec };
      return applySourceDuration(clip, sourceDurationSec, originals.get(clip.id));
    });
    // Walk original links in time order so a correction propagates down a
    // contiguous run, stopping at gaps, overlaps and manually positioned clips.
    for (const [id, previousId] of follows) {
      const i = byId.get(id);
      const prev = byId.get(previousId);
      if (i === undefined || prev === undefined || clips[i].track !== clips[prev].track ||
          clips[i].startSec !== roundSec(clips[prev].startSec + clips[prev].durationSec)) continue;
      const startSec = roundSec(updated[prev].startSec + updated[prev].durationSec);
      if (startSec !== clips[i].startSec) updated[i] = { ...updated[i], startSec };
    }
    return updated;
  }

  return { recordEdits, reconcile };
}

function isEligibleStandaloneSourceNode(
  node: CanvasNode,
  editorNodeId: string,
  canvas: Pick<CanvasDocument, 'nodes' | 'edges' | 'consistencyLock'> | null | undefined,
): boolean {
  if (node.id === editorNodeId || node.type === 'editor') return false;
  if (node.type === 'image') {
    const role = classifyImageNodeRole(node, canvas);
    if (role === 'character' || role === 'scene') return false;
  }
  return getNodeVisualAssets(node).length > 0 || getNodeAudioAssets(node).length > 0;
}

export function buildInitialTimelineFromCanvas(
  editorNodeId: string,
  canvas: CanvasDocument | null | undefined,
  projectId?: string | null,
  fallbackAspectRatio?: AspectRatio,
): EditorTimelineState {
  const nodes = canvas?.nodes ?? [];
  const edges = canvas?.edges ?? [];
  const editorNode = nodes.find((n) => n.id === editorNodeId);

  const upstreamIds = new Set(
    edges.filter((e) => e.target === editorNodeId).map((e) => e.source),
  );

  const wiredNodes = sortNodesLeftToRight(
    nodes.filter(
      (n) =>
        n.id !== editorNodeId &&
        upstreamIds.has(n.id) &&
        (getNodeVisualAssets(n).length > 0 || getNodeAudioAssets(n).length > 0),
    ),
  );

  // Preserve multi-episode isolation: when upstream nodes are explicitly wired to this editor,
  // never fall back to pulling unrelated episodes or anchor sheets from the rest of the canvas.
  const sourceNodes =
    upstreamIds.size > 0
      ? wiredNodes
      : sortNodesLeftToRight(
          nodes.filter((n) => isEligibleStandaloneSourceNode(n, editorNodeId, canvas)),
        );

  const clips: EditorTimelineClip[] = [];
  let videoCursor = 0;
  let voCursor = 0;
  let bgmCursor = 0;
  let sfxCursor = 0;
  let clipCounter = 0;

  const hasAudioSource = sourceNodes.some((n) => getNodeAudioAssets(n).length > 0);
  const hasNativeAudioVideo = sourceNodes.some(
    (n) => n.type === 'video' && n.data.generateAudio === true && getNodeVisualAssets(n).length > 0,
  );

  for (const node of sourceNodes) {
    const visualAssets = getNodeVisualAssets(node);
    for (const asset of visualAssets) {
      clipCounter += 1;
      const isVideo = asset.kind === 'video';
      const rawDuration = isVideo
        ? (asset.durationSec && asset.durationSec > 0
            ? asset.durationSec
            : node.data.durationSec && node.data.durationSec > 0
              ? node.data.durationSec
              : DEFAULT_VIDEO_DURATION_SEC)
        : (node.data.durationSec && node.data.durationSec > 0
            ? node.data.durationSec
            : DEFAULT_IMAGE_DURATION_SEC);
      const durationSec = roundSec(Math.max(MIN_CLIP_DURATION_SEC, rawDuration));
      const rawThumbUrl = projectId ? buildAssetUrl(projectId, asset) : asset.url;
      const thumbUrl = rawThumbUrl && !isExpiringSignedAssetUrl(rawThumbUrl) ? rawThumbUrl : undefined;
      const isNativeSpeechClip = isVideo && node.type === 'video' && node.data.generateAudio === true;
      const perClipAudio = isNativeSpeechClip
        ? { keepAudio: true, speechAudio: true }
        : isVideo && hasAudioSource && hasNativeAudioVideo
          ? { keepAudio: false }
          : {};

      clips.push({
        id: `clip-${node.id}-${clipCounter}`,
        label: node.data.label || asset.name || `Clip ${clipCounter}`,
        track: 'video',
        assetPath: asset.relativePath,
        kind: isVideo ? 'video' : 'image',
        startSec: roundSec(videoCursor),
        durationSec,
        sourceDurationSec: isVideo && asset.durationSec && asset.durationSec > 0 ? roundSec(asset.durationSec) : undefined,
        trimStartSec: 0,
        trimEndSec: durationSec,
        speed: 1,
        volume: 1,
        muted: false,
        ...perClipAudio,
        brightness: 0,
        contrast: 1,
        saturation: 1,
        filterPreset: 'none',
        transitionIn: 'none',
        transitionDurationSec: 0.5,
        sourceNodeId: node.id,
        ...(asset.sourceProjectId ? { sourceProjectId: asset.sourceProjectId } : {}),
        ...(thumbUrl ? { thumbnailUrl: thumbUrl } : {}),
      });
      videoCursor = roundSec(videoCursor + durationSec);
    }

    const audioAssets = getNodeAudioAssets(node);
    for (const asset of audioAssets) {
      clipCounter += 1;
      const track = resolveAudioTrackKind(node, asset);
      const rawDuration =
        asset.durationSec && asset.durationSec > 0
          ? asset.durationSec
          : node.data.durationSec && node.data.durationSec > 0
            ? node.data.durationSec
            : DEFAULT_AUDIO_DURATION_SEC;
      const durationSec = roundSec(Math.max(MIN_CLIP_DURATION_SEC, rawDuration));
      const rawNodeStart = (node.data as Record<string, unknown>).startSec;
      const explicitStart =
        typeof rawNodeStart === 'number' && Number.isFinite(rawNodeStart) && rawNodeStart >= 0
          ? roundSec(rawNodeStart)
          : undefined;

      let startSec = 0;
      if (track === 'audio-vo') {
        startSec = explicitStart ?? voCursor;
        voCursor = roundSec(Math.max(voCursor, startSec + durationSec));
      } else if (track === 'audio-bgm') {
        startSec = explicitStart ?? bgmCursor;
        bgmCursor = roundSec(Math.max(bgmCursor, startSec + durationSec));
      } else {
        startSec = explicitStart ?? sfxCursor;
        sfxCursor = roundSec(Math.max(sfxCursor, startSec + durationSec));
      }

      clips.push({
        id: `clip-${node.id}-${clipCounter}`,
        label: node.data.label || asset.name || `Audio ${clipCounter}`,
        track,
        assetPath: asset.relativePath,
        kind: 'audio',
        startSec: roundSec(startSec),
        durationSec,
        sourceDurationSec: asset.durationSec && asset.durationSec > 0 ? roundSec(asset.durationSec) : undefined,
        trimStartSec: 0,
        trimEndSec: durationSec,
        speed: 1,
        volume: track === 'audio-bgm' ? 0.25 : track === 'audio-sfx' ? 0.8 : 1,
        muted: false,
        sourceNodeId: node.id,
        ...(asset.sourceProjectId ? { sourceProjectId: asset.sourceProjectId } : {}),
      });
    }
  }

  const nodeSubtitles = extractNodeSubtitleCues(editorNode?.data);
  const subtitles = nodeSubtitles.length > 0 ? nodeSubtitles : importSubtitlesFromCanvas(canvas, clips);
  const lastRendered = editorNode?.data.outputAssets?.find((a) => a.kind === 'video');
  const defaultKeepClipAudio =
    typeof editorNode?.data.keepClipAudio === 'boolean'
      ? editorNode.data.keepClipAudio
      : (!hasAudioSource || hasNativeAudioVideo);

  return {
    ...(editorNode?.data.packaging && { packaging: editorNode.data.packaging }),
    aspectRatio: normalizeTimelineAspectRatio(editorNode?.data.aspectRatio ?? fallbackAspectRatio),
    fps: editorNode?.data.fps && editorNode.data.fps > 0 ? editorNode.data.fps : 24,
    resolution: editorNode?.data.resolution === '1080p' ? '1080p' : '720p',
    clips,
    subtitles,
    burnSubtitles: subtitles.length > 0,
    keepClipAudio: defaultKeepClipAudio,
    ...(lastRendered?.relativePath ? { lastRenderedAssetPath: lastRendered.relativePath } : {}),
  };
}

/**
 * Rebuilds timeline clips from upstream canvas nodes while preserving user-configured
 * timeline settings (aspectRatio, resolution, fps, subtitle style, keepClipAudio).
 * Strictly honors multi-episode isolation when the editor node has wired upstream edges.
 */
export function syncTimelineFromCanvas(
  current: EditorTimelineState,
  editorNodeId: string,
  canvas: CanvasDocument | null | undefined,
  projectId?: string | null,
  fallbackAspectRatio?: AspectRatio,
): SyncTimelineResult {
  const nodes = canvas?.nodes ?? [];
  const edges = canvas?.edges ?? [];
  const upstreamIds = new Set(
    edges.filter((e) => e.target === editorNodeId).map((e) => e.source),
  );

  if (upstreamIds.size > 0) {
    const wiredMediaNodes = nodes.filter(
      (n) =>
        n.id !== editorNodeId &&
        upstreamIds.has(n.id) &&
        (n.type === 'video' ||
          n.type === 'image' ||
          n.type === 'audio' ||
          n.type === 'stage3d' ||
          n.type === 'editor'),
    );
    const pendingWiredMediaNodes = wiredMediaNodes.filter(
      (n) => getNodeVisualAssets(n).length === 0 && getNodeAudioAssets(n).length === 0,
    );
    if (pendingWiredMediaNodes.length > 0) {
      return {
        status: 'upstream-unfinished',
        missingCount: pendingWiredMediaNodes.length,
      };
    }
    if (wiredMediaNodes.length === 0) {
      const otherUpstreamCount = [...upstreamIds].filter((id) => id !== editorNodeId).length;
      if (otherUpstreamCount > 0) {
        return {
          status: 'upstream-unfinished',
          missingCount: otherUpstreamCount,
        };
      }
    }
  }

  const rebuilt = buildInitialTimelineFromCanvas(
    editorNodeId,
    canvas,
    projectId,
    current.aspectRatio ?? fallbackAspectRatio,
  );
  if (rebuilt.clips.length === 0) {
    return { status: 'empty' };
  }

  const mergedSubtitles = current.subtitles.length > 0 ? current.subtitles : rebuilt.subtitles;
  const synced: EditorTimelineState = {
    ...current,
    aspectRatio: current.aspectRatio ?? normalizeTimelineAspectRatio(fallbackAspectRatio),
    clips: rebuilt.clips,
    subtitles: mergedSubtitles,
    burnSubtitles:
      current.burnSubtitles !== undefined
        ? current.burnSubtitles
        : mergedSubtitles.length > 0,
  };

  return {
    status: 'synced',
    timeline: synced,
    visualCount: synced.clips.filter((c) => c.track === 'video').length,
    audioCount: synced.clips.filter((c) => c.track !== 'video').length,
    subtitleCount: synced.subtitles.length,
  };
}

/**
 * Applies a real, schema-backed quick editing preset without overriding the declared aspect ratio.
 */
export function applyEditorQuickTemplate(
  base: EditorTimelineState,
  template: EditorQuickTemplate,
  options: { defaultSubtitleText: string },
): EditorTimelineState {
  if (template === 'montage') {
    const compacted = rippleCompactVideoTrack(base.clips);
    let seenFirstVideo = false;
    const clips = compacted.map((c) => {
      if (c.track !== 'video') return c;
      const filterPreset: EditorFilterPreset =
        !c.filterPreset || c.filterPreset === 'none' ? 'vivid' : c.filterPreset;
      if (!seenFirstVideo) {
        seenFirstVideo = true;
        return { ...c, filterPreset };
      }
      return {
        ...c,
        filterPreset,
        transitionIn: 'dissolve' as const,
        transitionDurationSec: 0.5,
      };
    });
    return {
      ...base,
      clips,
      keepClipAudio: true,
    };
  }

  if (template === 'talking-head') {
    const subtitles: EditorSubtitleItem[] =
      base.subtitles.length > 0
        ? base.subtitles.map((cue) => ({ ...cue, style: 'vivid' as const }))
        : [
            {
              id: `sub-tpl-${Date.now().toString(36)}`,
              startSec: 0,
              endSec: 2.5,
              text: options.defaultSubtitleText,
              style: 'vivid' as const,
            },
          ];
    const clips = base.clips.map((c) =>
      c.track === 'audio-bgm'
        ? { ...c, volume: Math.min(c.volume ?? 0.25, 0.2) }
        : c,
    );
    return {
      ...base,
      clips,
      subtitles,
      burnSubtitles: true,
      defaultSubtitleStyle: 'vivid',
    };
  }

  // 'drama-batch'
  const hasVoiceoverTrack = base.clips.some((c) => c.track === 'audio-vo');
  const hasNativeAudioClip = base.clips.some((c) => c.track === 'video' && c.keepAudio === true);
  let seenFirstVideo = false;
  const clips = base.clips.map((c) => {
    if (c.track !== 'video') return c;
    const graded = { ...c, filterPreset: 'cinema' as const };
    if (!seenFirstVideo) {
      seenFirstVideo = true;
      return graded;
    }
    return {
      ...graded,
      transitionIn: 'fade' as const,
      transitionDurationSec: 0.4,
    };
  });
  const subtitles = base.subtitles.map((cue) => ({ ...cue, style: 'cinema' as const }));
  return {
    ...base,
    clips,
    subtitles,
    burnSubtitles: true,
    defaultSubtitleStyle: 'cinema',
    keepClipAudio: hasVoiceoverTrack && !hasNativeAudioClip ? false : base.keepClipAudio,
  };
}

export function computeTimelineDuration(
  timeline: Pick<EditorTimelineState, 'clips' | 'subtitles'>,
): number {
  let maxEnd = MIN_TIMELINE_DURATION_SEC;
  for (const clip of timeline.clips) {
    const end = clip.startSec + clip.durationSec;
    if (Number.isFinite(end) && end > maxEnd) {
      maxEnd = end;
    }
  }
  for (const sub of timeline.subtitles) {
    if (Number.isFinite(sub.endSec) && sub.endSec > maxEnd) {
      maxEnd = sub.endSec;
    }
  }
  return roundSec(maxEnd);
}

export function splitClipAtTime(
  clips: EditorTimelineClip[],
  clipId: string,
  splitSec: number,
): EditorTimelineClip[] {
  const index = clips.findIndex((c) => c.id === clipId);
  if (index === -1) return clips;

  const target = clips[index];
  const minHalf = 0.1;
  if (
    !Number.isFinite(splitSec) ||
    splitSec <= target.startSec + minHalf ||
    splitSec >= target.startSec + target.durationSec - minHalf
  ) {
    return clips;
  }

  const speed = clampNum(target.speed ?? 1, 0.5, 2.0);
  const leftDuration = roundSec(splitSec - target.startSec);
  const rightDuration = roundSec(target.durationSec - leftDuration);
  const baseTrimStart = Math.max(0, target.trimStartSec ?? 0);
  const splitSourcePoint = roundSec(baseTrimStart + leftDuration * speed);
  const originalTrimEnd =
    target.trimEndSec !== undefined
      ? target.trimEndSec
      : roundSec(baseTrimStart + target.durationSec * speed);

  const leftClip: EditorTimelineClip = {
    ...target,
    durationSec: leftDuration,
    trimStartSec: baseTrimStart,
    trimEndSec: splitSourcePoint,
  };

  const rightClip: EditorTimelineClip = {
    ...target,
    id: `${target.id}-s${Math.round(splitSec * 100)}`,
    startSec: roundSec(splitSec),
    durationSec: rightDuration,
    trimStartSec: splitSourcePoint,
    trimEndSec: Math.max(splitSourcePoint + minHalf * speed, originalTrimEnd),
    transitionIn: 'none',
  };

  return [
    ...clips.slice(0, index),
    leftClip,
    rightClip,
    ...clips.slice(index + 1),
  ];
}

export function rippleCompactVideoTrack(
  clips: EditorTimelineClip[],
): EditorTimelineClip[] {
  const videoWithIndex = clips
    .map((clip, idx) => ({ clip, idx }))
    .filter((item) => item.clip.track === 'video')
    .sort((a, b) => a.clip.startSec - b.clip.startSec || a.idx - b.idx);

  const compactedMap = new Map<string, EditorTimelineClip>();
  let cursor = 0;
  for (const { clip } of videoWithIndex) {
    const dur = Math.max(MIN_CLIP_DURATION_SEC, clip.durationSec);
    compactedMap.set(clip.id, {
      ...clip,
      startSec: roundSec(cursor),
    });
    cursor = roundSec(cursor + dur);
  }

  return clips.map((clip) => compactedMap.get(clip.id) ?? clip);
}

type SubtitleState = Pick<EditorTimelineState, 'subtitles' | 'burnSubtitles'>;

function visibleSubtitles(timeline: SubtitleState): EditorSubtitleItem[] {
  if (timeline.burnSubtitles === false) return [];
  return timeline.subtitles.filter((sub) => sub.text.trim().length > 0);
}

export function buildExportTimeline(timeline: EditorTimelineState): EditorTimelineState {
  const subtitles = visibleSubtitles(timeline);
  return {
    ...timeline,
    clips: rippleCompactVideoTrack(timeline.clips),
    subtitles,
    // Avoid falling back to script subtitles when all editor cues are blank.
    burnSubtitles: subtitles.length > 0,
  };
}

export function findActiveClipsAtTime(
  timeline: Pick<EditorTimelineState, 'clips'> & SubtitleState,
  t: number,
): ActiveClipsSnapshot {
  const safeT = Number.isFinite(t) ? Math.max(0, t) : 0;
  const videoClips = timeline.clips
    .filter((c) => c.track === 'video')
    .sort((a, b) => a.startSec - b.startSec);

  let activeIdx = -1;
  for (let i = 0; i < videoClips.length; i++) {
    const c = videoClips[i];
    if (safeT >= c.startSec && safeT < c.startSec + c.durationSec) {
      activeIdx = i;
    }
  }

  let videoState: ActiveVideoFrameState = {
    activeClip: null,
    outgoingClip: null,
    transitionType: 'none',
    transitionProgress: 0,
  };

  if (activeIdx >= 0) {
    const activeClip = videoClips[activeIdx];
    const prevClip = activeIdx > 0 ? videoClips[activeIdx - 1] : null;
    const rawTrans = activeClip.transitionIn ?? 'none';
    const hasTransition =
      prevClip !== null &&
      rawTrans !== 'none' &&
      VALID_TRANSITIONS.has(rawTrans);

    if (hasTransition && prevClip) {
      const reqDur = activeClip.transitionDurationSec ?? 0.5;
      const transDur = Math.max(
        0.1,
        Math.min(reqDur, prevClip.durationSec * 0.45, activeClip.durationSec * 0.45),
      );
      const elapsed = safeT - activeClip.startSec;
      if (elapsed >= 0 && elapsed < transDur) {
        videoState = {
          activeClip,
          outgoingClip: prevClip,
          transitionType: rawTrans,
          transitionProgress: clampNum(elapsed / transDur, 0, 1),
        };
      } else {
        videoState = {
          activeClip,
          outgoingClip: null,
          transitionType: 'none',
          transitionProgress: 0,
        };
      }
    } else {
      videoState = {
        activeClip,
        outgoingClip: null,
        transitionType: 'none',
        transitionProgress: 0,
      };
    }
  }

  const audioClips = timeline.clips.filter(
    (c) =>
      c.track !== 'video' &&
      c.muted !== true &&
      safeT >= c.startSec &&
      safeT < c.startSec + c.durationSec,
  );

  const subtitles = visibleSubtitles(timeline).filter(
    (sub) => safeT >= sub.startSec && safeT < sub.endSec,
  );

  return {
    video: videoState,
    audioClips,
    subtitles,
  };
}

export function getPreviewCssFilter(
  clip: Partial<
    Pick<
      EditorTimelineClip,
      'filterPreset' | 'brightness' | 'contrast' | 'saturation'
    >
  >,
): string {
  const parts: string[] = [];
  const preset: EditorFilterPreset = clip.filterPreset ?? 'none';

  switch (preset) {
    case 'noir':
      parts.push('grayscale(1)', 'contrast(1.15)');
      break;
    case 'cinema':
      parts.push('contrast(1.08)', 'saturate(0.92)');
      break;
    case 'warm':
      parts.push('sepia(0.18)', 'saturate(1.14)', 'brightness(1.02)');
      break;
    case 'cool':
      parts.push('contrast(1.04)', 'saturate(1.06)', 'hue-rotate(-12deg)');
      break;
    case 'vivid':
      parts.push('contrast(1.08)', 'saturate(1.28)');
      break;
    case 'none':
    default:
      break;
  }

  if (
    clip.brightness !== undefined &&
    Number.isFinite(clip.brightness) &&
    clip.brightness !== 0
  ) {
    const cssBrightness = clampNum(1 + clip.brightness, 0.1, 2);
    parts.push(`brightness(${cssBrightness.toFixed(3)})`);
  }

  if (
    clip.contrast !== undefined &&
    Number.isFinite(clip.contrast) &&
    clip.contrast !== 1
  ) {
    const cssContrast = clampNum(clip.contrast, 0.1, 3);
    parts.push(`contrast(${cssContrast.toFixed(3)})`);
  }

  if (
    clip.saturation !== undefined &&
    Number.isFinite(clip.saturation) &&
    clip.saturation !== 1
  ) {
    const cssSaturation = clampNum(clip.saturation, 0, 3);
    parts.push(`saturate(${cssSaturation.toFixed(3)})`);
  }

  return parts.length > 0 ? parts.join(' ') : 'none';
}

export function formatTimecode(sec: number, fps = 24): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const totalWholeSec = Math.floor(safe);
  const mins = Math.floor(totalWholeSec / 60);
  const secs = totalWholeSec % 60;
  const safeFps = Math.max(1, Math.round(fps));
  const frames = Math.min(safeFps - 1, Math.floor((safe - totalWholeSec) * safeFps));
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(frames).padStart(2, '0')}`;
}

export function pxPerSecToZoomSlider(pxPerSec: number): number {
  const clamped = clampNum(pxPerSec, MIN_TIMELINE_PX_PER_SEC, MAX_TIMELINE_PX_PER_SEC);
  const ratio =
    Math.log(clamped / MIN_TIMELINE_PX_PER_SEC) /
    Math.log(MAX_TIMELINE_PX_PER_SEC / MIN_TIMELINE_PX_PER_SEC);
  return Math.round(clampNum(ratio * 100, 0, 100));
}

export function zoomSliderToPxPerSec(sliderVal: number): number {
  const ratio = clampNum(sliderVal, 0, 100) / 100;
  const raw =
    MIN_TIMELINE_PX_PER_SEC *
    Math.pow(MAX_TIMELINE_PX_PER_SEC / MIN_TIMELINE_PX_PER_SEC, ratio);
  return clampNum(Math.round(raw * 10) / 10, MIN_TIMELINE_PX_PER_SEC, MAX_TIMELINE_PX_PER_SEC);
}

export function computeZoomedPxPerSec(currentPxPerSec: number, wheelDeltaY: number): number {
  const safeCurrent = clampNum(currentPxPerSec, MIN_TIMELINE_PX_PER_SEC, MAX_TIMELINE_PX_PER_SEC);
  if (!Number.isFinite(wheelDeltaY) || wheelDeltaY === 0) return safeCurrent;
  const factor = clampNum(Math.exp(-wheelDeltaY * 0.0025), 0.75, 1.35);
  return clampNum(
    Math.round(safeCurrent * factor * 10) / 10,
    MIN_TIMELINE_PX_PER_SEC,
    MAX_TIMELINE_PX_PER_SEC,
  );
}

export function computeActualContentEndSec(
  timeline: Pick<EditorTimelineState, 'clips' | 'subtitles'>,
): number {
  let maxEnd = 0;
  for (const clip of timeline.clips) {
    const end = clip.startSec + clip.durationSec;
    if (Number.isFinite(end) && end > maxEnd) {
      maxEnd = end;
    }
  }
  for (const sub of timeline.subtitles) {
    if (Number.isFinite(sub.endSec) && sub.endSec > maxEnd) {
      maxEnd = sub.endSec;
    }
  }
  return roundSec(maxEnd);
}

export function computeFitPxPerSec(contentSpanSec: number, viewportWidthPx: number): number {
  const safeSpan = Math.max(0.3, Number.isFinite(contentSpanSec) ? contentSpanSec : 0) * 1.15;
  const availWidth = Math.max(240, (Number.isFinite(viewportWidthPx) ? viewportWidthPx : 720) - 48);
  return clampNum(
    Math.round((availWidth / safeSpan) * 10) / 10,
    MIN_TIMELINE_PX_PER_SEC,
    MAX_TIMELINE_PX_PER_SEC,
  );
}

const RULER_TICK_CANDIDATES: ReadonlyArray<{ majorSec: number; minorDivisions: number }> = [
  { majorSec: 0.1, minorDivisions: 2 },
  { majorSec: 0.2, minorDivisions: 2 },
  { majorSec: 0.5, minorDivisions: 5 },
  { majorSec: 1, minorDivisions: 5 },
  { majorSec: 2, minorDivisions: 4 },
  { majorSec: 5, minorDivisions: 5 },
  { majorSec: 10, minorDivisions: 5 },
  { majorSec: 15, minorDivisions: 3 },
  { majorSec: 30, minorDivisions: 3 },
  { majorSec: 60, minorDivisions: 4 },
  { majorSec: 120, minorDivisions: 4 },
  { majorSec: 300, minorDivisions: 5 },
];

export function computeRulerTickStep(pxPerSec: number): {
  majorSec: number;
  minorDivisions: number;
} {
  const safePx = Math.max(1, Number.isFinite(pxPerSec) ? pxPerSec : DEFAULT_TIMELINE_PX_PER_SEC);
  for (const candidate of RULER_TICK_CANDIDATES) {
    if (candidate.majorSec * safePx >= 72) {
      return candidate;
    }
  }
  return RULER_TICK_CANDIDATES[RULER_TICK_CANDIDATES.length - 1];
}

export function formatRulerTime(sec: number, majorSec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  if (majorSec < 1) {
    const tenths = Math.round(safe * 10);
    const totalWholeSec = Math.floor(tenths / 10);
    const frac = tenths % 10;
    const mins = Math.floor(totalWholeSec / 60);
    const secs = totalWholeSec % 60;
    return `${mins}:${String(secs).padStart(2, '0')}.${frac}`;
  }
  const whole = Math.round(safe);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const SPLIT_TRACK_PRIORITY: Readonly<Record<EditorTrackKind, number>> = {
  video: 0,
  'audio-vo': 1,
  'audio-bgm': 2,
  'audio-sfx': 3,
};

export function findSplittableClipAtTime(
  clips: EditorTimelineClip[],
  playheadSec: number,
  selectedClipId?: string | null,
): EditorTimelineClip | null {
  if (!Number.isFinite(playheadSec) || clips.length === 0) return null;
  const minHalf = 0.1;
  const isSplittable = (c: EditorTimelineClip): boolean =>
    playheadSec > c.startSec + minHalf &&
    playheadSec < c.startSec + c.durationSec - minHalf;

  if (selectedClipId) {
    const selected = clips.find((c) => c.id === selectedClipId);
    if (selected && isSplittable(selected)) {
      return selected;
    }
  }

  const candidates = clips.filter(isSplittable);
  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      (SPLIT_TRACK_PRIORITY[a.track] ?? 9) - (SPLIT_TRACK_PRIORITY[b.track] ?? 9) ||
      a.startSec - b.startSec,
  );
  return candidates[0];
}

export function parseAspectNumeric(aspectRatio: string): number {
  const [wRaw, hRaw] = aspectRatio.split(':').map(Number);
  if (Number.isFinite(wRaw) && Number.isFinite(hRaw) && wRaw > 0 && hRaw > 0) {
    return wRaw / hRaw;
  }
  return 16 / 9;
}

export function resolveTimelineClipMediaCandidates(
  projectId: string | null | undefined,
  clip: Pick<EditorTimelineClip, 'assetPath' | 'thumbnailUrl' | 'sourceProjectId'>,
  resolveUrl: (
    projectId: string | null | undefined,
    ref: string | Pick<AssetRef, 'relativePath' | 'url' | 'sourceProjectId'>,
  ) => string = (pid, ref) => buildAssetUrl(pid, ref),
): string[] {
  const assetUrl = clip.assetPath
    ? resolveUrl(projectId, {
        relativePath: clip.assetPath,
        ...(clip.sourceProjectId ? { sourceProjectId: clip.sourceProjectId } : {}),
      })
    : '';
  const thumbnail = timelineThumbnailUrl(clip);
  if (!thumbnail) return assetUrl ? [assetUrl] : [];
  const expiringThumb = isExpiringSignedAssetUrl(thumbnail);
  // Drop already-expired cloud presigned URLs persisted on legacy timeline clips so
  // playback never wastes a load attempt on a guaranteed 403.
  if (expiringThumb && isExpiredSignedAssetUrl(thumbnail)) {
    return assetUrl ? [assetUrl] : [];
  }
  const thumbUrl = resolveUrl(projectId, thumbnail);
  const thumbOwner = localAssetLocation({ relativePath: '', url: thumbnail }).sourceProjectId;
  // Never prioritize a short-lived cloud presigned thumbnail ahead of a freshly signed assetUrl.
  const preferThumb = (!expiringThumb && isExternalAssetUrl(thumbnail)) || (thumbOwner && thumbOwner !== projectId);
  const ordered = preferThumb ? [thumbUrl, assetUrl] : [assetUrl, thumbUrl];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const url of ordered) {
    if (url && !seen.has(url)) {
      seen.add(url);
      out.push(url);
    }
  }
  return out;
}

export function computeClipTargetTime(
  clip: Pick<EditorTimelineClip, 'startSec' | 'trimStartSec' | 'speed'>,
  playheadSec: number,
  mediaDurationSec?: number,
): number {
  const speed = clampNum(clip.speed ?? 1, 0.5, 2.0);
  const raw = Math.max(0, (clip.trimStartSec ?? 0) + (playheadSec - clip.startSec) * speed);
  if (mediaDurationSec !== undefined && Number.isFinite(mediaDurationSec) && mediaDurationSec > 0.05) {
    return Math.min(Math.max(0, mediaDurationSec - 0.02), raw);
  }
  return raw;
}

const BARE_UUID_MEDIA_EXT_RE = /^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.(?:mp4|mov|webm|png|jpe?g|webp|mp3|wav|m4a|aac|ogg)$/i;

/**
 * Normalizes asset paths for export-signature comparison so bare UUIDs and `<uuid>.<ext>`
 * resolve identically while preserving directory prefixes like `remote/v-xxx.mp4`.
 */
export function normalizeTimelineAssetPathForSignature(rawPath: string | undefined): string {
  if (!rawPath) return '';
  const trimmed = rawPath.trim().replace(/^\/+/, '').replace(/^assets\//, '');
  if (!trimmed) return '';
  const withoutQuery = trimmed.split(/[?#]/)[0] ?? trimmed;
  if (withoutQuery.includes('/')) return withoutQuery;
  return withoutQuery.replace(BARE_UUID_MEDIA_EXT_RE, '$1').toLowerCase();
}

/**
 * Canonical, PG-JSONB key-order-independent signature of every timeline field
 * that affects the stitched video output.
 */
export function computeExportSignature(t: EditorTimelineState): string {
  const pkg = t.packaging;
  const canonicalPackaging = pkg
    ? {
        titleCard: pkg.titleCard
          ? {
              title: pkg.titleCard.title,
              episode: pkg.titleCard.episode ?? null,
              subtitle: pkg.titleCard.subtitle ?? null,
              startSec: pkg.titleCard.startSec ?? null,
              durationSec: pkg.titleCard.durationSec ?? null,
              style: pkg.titleCard.style ?? null,
            }
          : null,
        endingCard: pkg.endingCard
          ? {
              text: pkg.endingCard.text,
              subtitle: pkg.endingCard.subtitle ?? null,
              durationSec: pkg.endingCard.durationSec ?? null,
              style: pkg.endingCard.style ?? null,
            }
          : null,
        subtitlePreset: pkg.subtitlePreset ?? null,
        keepClipAudio: pkg.keepClipAudio ?? null,
        duckBgm: pkg.duckBgm ?? null,
        targetLufs: pkg.targetLufs ?? null,
        vignette: pkg.vignette ?? null,
        speakerStyles: pkg.speakerStyles
          ? Object.keys(pkg.speakerStyles)
              .sort()
              .map((k) => ({
                speaker: k,
                tag: pkg.speakerStyles?.[k]?.tag ?? null,
                color: pkg.speakerStyles?.[k]?.color ?? null,
              }))
          : null,
      }
    : null;
  return JSON.stringify({
    v: 1,
    aspectRatio: t.aspectRatio,
    resolution: t.resolution,
    fps: t.fps,
    keepClipAudio: t.keepClipAudio !== false,
    burnSubtitles: t.burnSubtitles !== false,
    defaultSubtitleStyle: t.defaultSubtitleStyle ?? null,
    packaging: canonicalPackaging,
    clips: (t.clips ?? []).map((c) => ({
      id: c.id,
      track: c.track,
      kind: c.kind,
      assetPath: normalizeTimelineAssetPathForSignature(c.assetPath),
      sourceProjectId: c.sourceProjectId ?? null,
      startSec: c.startSec,
      durationSec: c.durationSec,
      trimStartSec: c.trimStartSec ?? null,
      trimEndSec: c.trimEndSec ?? null,
      speed: c.speed ?? null,
      volume: c.volume ?? null,
      muted: Boolean(c.muted),
      keepAudio: c.keepAudio ?? null,
      speechAudio: c.speechAudio ?? null,
      brightness: c.brightness ?? null,
      contrast: c.contrast ?? null,
      saturation: c.saturation ?? null,
      filterPreset: c.filterPreset ?? null,
      transitionIn: c.transitionIn ?? null,
      transitionDurationSec: c.transitionDurationSec ?? null,
    })),
    subtitles: (t.subtitles ?? []).map((s) => ({
      id: s.id,
      startSec: s.startSec,
      endSec: s.endSec,
      text: s.text,
      style: s.style ?? null,
    })),
  });
}

export function resolveReusableExportAsset(
  timeline: EditorTimelineState,
  currentSignature: string,
  latestRender: AssetRef | null | undefined,
  editorNode: Pick<CanvasNode, 'data'> | null | undefined,
  fallbackTitle: string,
): AssetRef | undefined {
  if (!timeline.lastRenderedSignature || timeline.lastRenderedSignature !== currentSignature) {
    return undefined;
  }
  const targetPath = timeline.lastRenderedAssetPath?.trim();
  if (!targetPath) return undefined;
  const targetNorm = normalizeTimelineAssetPathForSignature(targetPath);

  if (latestRender && normalizeTimelineAssetPathForSignature(latestRender.relativePath) === targetNorm) {
    return latestRender;
  }
  const nodeOutput = editorNode?.data.outputAssets?.find(
    (a) => normalizeTimelineAssetPathForSignature(a.relativePath) === targetNorm,
  );
  if (nodeOutput) return nodeOutput;

  return {
    id: targetPath,
    relativePath: targetPath,
    kind: 'video',
    name: `${fallbackTitle || 'final'}.mp4`,
    createdAt: '',
  };
}
