import { KEY_REQUIRED_PRESETS } from './compatible-provider.ts';
import { DEFAULT_MODEL_BY_MODALITY } from './model-defaults.ts';
import { atlasUpscaler } from './atlas-upscaler.ts';
import { canUseBuiltInVoice, speechSelection, type SpeechData } from './speech-selection.ts';
import type {
  AspectRatio,
  CanvasNodeData,
  ModelDescriptor,
  ModelModality,
  ModelOutputProfile,
  NodeType,
  ProviderConfig,
} from './types.ts';

export {
  extractCatalogSpeechVoices,
  findSpeechVoiceMetadata,
  getSpeechVoiceMetadata,
  getSpeechVoices,
  normalizeSpeechVoiceMetadata,
  resolveSpeechVoice,
  speechVoiceLabel,
  speechVoiceState,
  voiceOptionId,
} from './speech-voices.ts';

const DEFAULT_VIDEO_DURATIONS = [4, 5, 8, 10];
const DEFAULT_VIDEO_RESOLUTIONS = ['480p', '720p', '1080p'];
const DEFAULT_IMAGE_RESOLUTIONS = ['1K', '2K', '4K'];
export const NODE_RESOLUTIONS = ['480p', '720p', '1080p', '1k', '1.5k', '2k', '3k', '4k', '1K', '1.5K', '2K', '3K', '4K'] as const;
const DEFAULT_ASPECT_RATIOS: AspectRatio[] = ['auto', '9:16', '16:9', '1:1'];
const COMMON_ASPECT_ORDER = ['auto', '9:16', '16:9', '1:1', '3:4', '4:3', '2:3', '3:2', '4:5', '5:4', '21:9', '9:21'];

export function isModelAvailable(
  model?: Pick<ModelDescriptor, 'available'> | null,
): boolean {
  return model != null && model.available !== false;
}

const EXCLUSIVE_FRAME_MODELS = new Map([
  ['opendesign:happywan', 'HappyWan'],
  ['alibaba/happywan/image-to-video', 'HappyWan'],
  ['opendesign:magi-2', 'Magi-2'],
  ['sand-ai/magi-2/image-to-video', 'Magi-2'],
]);

export function getFrameReferenceConflictModel(modelId?: string, model?: ModelDescriptor): string | undefined {
  const known = EXCLUSIVE_FRAME_MODELS.get(modelId?.trim() ?? '');
  if (known) return known;
  const limit = model?.capabilities?.maxInputImages;
  if (limit !== undefined && limit <= 1) return model?.displayName || modelId;
  return undefined;
}

export function isVideoResolution(res?: string): boolean {
  return Boolean(res && /^\d+p$/i.test(res.trim()));
}

export function normalizeImageResolution(res?: string): string | undefined {
  if (!res) return undefined;
  const trimmed = res.trim();
  if (!trimmed || isVideoResolution(trimmed)) return undefined;
  const match = /^(\d+(?:\.\d+)?)k$/i.exec(trimmed);
  if (match) return `${match[1]}K`;
  return trimmed;
}

export function getActiveImageProfiles(
  model?: ModelDescriptor,
  mode?: string,
): { profiles: ModelOutputProfile[]; defaultProfile?: ModelOutputProfile } {
  const caps = model?.capabilities;
  if (!caps) return { profiles: [] };
  const isEdit = mode === 'image-to-image' || mode === 'edit' || mode === 'multi_ref_i2i';
  if (isEdit && caps.imageEditProfiles?.length) {
    return {
      profiles: caps.imageEditProfiles,
      defaultProfile: caps.defaultImageEditProfile ?? caps.defaultImageProfile,
    };
  }
  if (caps.imageProfiles?.length) {
    return {
      profiles: caps.imageProfiles,
      defaultProfile: caps.defaultImageProfile,
    };
  }
  return { profiles: [] };
}

function sortAspectRatios(ratios: string[]): string[] {
  const unique = Array.from(new Set(ratios.filter(Boolean)));
  return unique.sort((a, b) => {
    const ia = COMMON_ASPECT_ORDER.indexOf(a);
    const ib = COMMON_ASPECT_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });
}

export function getAllowedAspectRatios(
  nodeType: NodeType,
  model?: ModelDescriptor,
  mode?: string,
): string[] {
  if (nodeType === 'audio') return [];
  if (nodeType === 'image') {
    const { profiles } = getActiveImageProfiles(model, mode);
    if (profiles.length > 0) {
      const ratios = profiles.map((p) => p.aspectRatio);
      return sortAspectRatios(['auto', ...ratios]);
    }
    if (model?.capabilities?.aspectRatios?.length) {
      const mapped = model.capabilities.aspectRatios.map((r) => (r === 'adaptive' ? 'auto' : r));
      return sortAspectRatios(mapped);
    }
    return [...DEFAULT_ASPECT_RATIOS];
  }
  if (nodeType === 'video') {
    if (model?.capabilities?.aspectRatios?.length) {
      const mapped = model.capabilities.aspectRatios.map((r) => (r === 'adaptive' ? 'auto' : r));
      return sortAspectRatios(mapped);
    }
    return [...DEFAULT_ASPECT_RATIOS];
  }
  return [...DEFAULT_ASPECT_RATIOS];
}

export function getAllowedResolutions(
  nodeType: NodeType,
  model?: ModelDescriptor,
  aspectRatio?: string,
  mode?: string,
): string[] {
  if (atlasUpscaler(model)) return model?.capabilities?.resolutions ?? [];
  if (nodeType === 'image') {
    const { profiles } = getActiveImageProfiles(model, mode);
    if (profiles.length > 0) {
      const filtered =
        aspectRatio && aspectRatio !== 'auto'
          ? profiles.filter((p) => p.aspectRatio === aspectRatio)
          : profiles;
      const source = filtered.length > 0 ? filtered : profiles;
      const unique = Array.from(new Set(source.map((p) => p.resolution)));
      if (unique.length > 0) return unique;
    }
    if (model?.capabilities?.resolutions?.length) {
      return Array.from(new Set(model.capabilities.resolutions));
    }
    return [...DEFAULT_IMAGE_RESOLUTIONS];
  }
  if (nodeType === 'video') {
    if (model?.capabilities?.resolutions?.length) {
      return Array.from(new Set(model.capabilities.resolutions));
    }
    return [...DEFAULT_VIDEO_RESOLUTIONS];
  }
  return [];
}

export function getAllowedDurations(model?: ModelDescriptor): number[] {
  const durations = model?.capabilities?.durations;
  if (durations && durations.length > 0) {
    return Array.from(new Set(durations.filter((d) => Number.isFinite(d) && d > 0))).sort((a, b) => a - b);
  }
  return [...DEFAULT_VIDEO_DURATIONS];
}

function voiceFields(voiceId?: string, voiceSource?: SpeechData['voiceSource']) {
  return { voiceId, speakerVoice: voiceId, voiceSource };
}

// A shot keeps its own previous model and voice. Changing a model never consents to replacing a voice.
export function speechVoicePatch(current: SpeechData, patch: SpeechData, model?: ModelDescriptor): SpeechData {
  const next = { ...current, ...patch };
  const mode = canonicalizeAudioRequest(next.mode, next.audioTrackKind);
  const changed = current.model !== next.model || current.providerId !== next.providerId;
  const old = current.speakerVoice?.trim() || current.voiceId?.trim();
  const explicit = (patch.speakerVoice ?? patch.voiceId)?.trim();
  const prior = current.previousVoice;
  const nonSpeech = mode === 'text-to-sfx' || mode === 'text-to-music';
  const backup: SpeechData['previousVoice'] = (changed || nonSpeech) && old && current.model && old !== prior?.voiceId ? {
    model: current.model, providerId: current.providerId, voiceId: old,
    source: current.voiceSource === 'default' ? 'default' : 'selected',
  } : prior;
  if (nonSpeech) return { previousVoice: backup, ...voiceFields() };
  const restore = changed && prior && prior.model === next.model && prior.providerId === next.providerId ? prior : undefined;
  if (!changed && !explicit && next.voiceSource === 'built-in' && canUseBuiltInVoice(model)) {
    return { previousVoice: prior, ...voiceFields(undefined, 'built-in') };
  }
  const voice = explicit ?? restore?.voiceId ?? old ?? prior?.voiceId;
  const source = explicit !== undefined ? (voice ? 'selected' : 'unconfirmed')
    : restore?.source ?? (old ? current.voiceSource : prior?.source);
  // Confirming a carried ID binds it to the new endpoint. A different prior voice
  // stays available for restoration, and switching again requires fresh consent.
  const previousVoice = explicit && explicit === backup?.voiceId ? undefined : backup;
  const selected = speechSelection(model, { ...next, previousVoice, ...voiceFields(voice, source) });
  return { previousVoice, ...voiceFields(selected.voice, selected.source ?? source) };
}

export function findResolutionMatch(allowed: string[], candidate?: string): string | undefined {
  if (!candidate) return undefined;
  const exact = allowed.find((r) => r === candidate);
  if (exact) return exact;
  const lower = candidate.trim().toLowerCase();
  return allowed.find((r) => r.trim().toLowerCase() === lower);
}

export function pickClosestDuration(allowed: number[], candidate?: number, defaultDuration?: number): number {
  if (allowed.length === 0) return candidate ?? defaultDuration ?? 5;
  if (candidate !== undefined && allowed.includes(candidate)) return candidate;
  if (defaultDuration !== undefined && allowed.includes(defaultDuration)) return defaultDuration;
  if (candidate !== undefined) {
    // Pick nearest supported value, preferring <= candidate on ties so we never exceed tier caps
    let best = allowed[0];
    let bestDiff = Math.abs(allowed[0] - candidate);
    for (const val of allowed) {
      const diff = Math.abs(val - candidate);
      if (diff < bestDiff || (diff === bestDiff && val < best)) {
        best = val;
        bestDiff = diff;
      }
    }
    return best;
  }
  return allowed[0];
}

type NodeModelParams = Pick<CanvasNodeData, 'aspectRatio' | 'resolution' | 'durationSec'> & SpeechData;

export function reconcileNodeParamsForModel(
  nodeType: NodeType,
  current: NodeModelParams & Pick<CanvasNodeData, 'mode'>,
  model?: ModelDescriptor,
): NodeModelParams {
  const patch: NodeModelParams = {};
  if (nodeType === 'audio' && model) {
    const { voice: value, source, conflict } = speechSelection(model, current);
    if (conflict) return patch;
    if (value && (value !== current.voiceId || value !== current.speakerVoice || source !== current.voiceSource)) {
      return voiceFields(value, source);
    }
  }
  if (nodeType !== 'image' && nodeType !== 'video') return patch;
  if (atlasUpscaler(model)) return patch;

  const caps = model?.capabilities;
  if (nodeType === 'image' && caps?.strictImageSize && (
    (current.resolution && !caps.resolutions?.includes(current.resolution.toUpperCase())) ||
    (current.aspectRatio && !caps.aspectRatios?.includes(current.aspectRatio))
  )) {
    return patch;
  }
  const allowedRatios = getAllowedAspectRatios(nodeType, model, current.mode);

  let effectiveRatio: string | undefined = current.aspectRatio;
  if (allowedRatios.length > 0 && effectiveRatio && !allowedRatios.includes(effectiveRatio)) {
    const defRatioRaw =
      nodeType === 'image'
        ? getActiveImageProfiles(model, current.mode).defaultProfile?.aspectRatio ?? caps?.defaultAspectRatio
        : caps?.defaultAspectRatio;
    const defRatio = defRatioRaw === 'adaptive' ? 'auto' : defRatioRaw;
    const nextRatio = (defRatio && allowedRatios.includes(defRatio) ? defRatio : allowedRatios[0]) as AspectRatio;
    patch.aspectRatio = nextRatio;
    effectiveRatio = nextRatio;
  }

  if (nodeType === 'image') {
    const { profiles, defaultProfile } = getActiveImageProfiles(model, current.mode);
    const allowedRes = getAllowedResolutions('image', model, effectiveRatio, current.mode);
    const normalizedCurrent = normalizeImageResolution(current.resolution);
    const matchedRes = findResolutionMatch(allowedRes, normalizedCurrent);

    if (matchedRes) {
      if (current.resolution !== matchedRes) {
        patch.resolution = matchedRes;
      }
    } else if (
      allowedRes.length > 0 &&
      (profiles.length > 0 ||
        caps?.resolutions?.length ||
        model?.providerKind === 'opendesign-account' ||
        isVideoResolution(current.resolution) ||
        !current.resolution)
    ) {
      const preferredDefault =
        findResolutionMatch(allowedRes, defaultProfile?.resolution) ??
        findResolutionMatch(allowedRes, caps?.defaultResolution) ??
        allowedRes[0];
      if (preferredDefault && current.resolution !== preferredDefault) {
        patch.resolution = preferredDefault;
      }
    }
    return patch;
  }

  // Video node
  if (caps?.resolutions?.length) {
    const allowedRes = getAllowedResolutions('video', model);
    const matchedRes = findResolutionMatch(allowedRes, current.resolution);
    if (matchedRes) {
      if (current.resolution !== matchedRes) {
        patch.resolution = matchedRes;
      }
    } else {
      const nextRes = findResolutionMatch(allowedRes, caps.defaultResolution) ?? allowedRes[0];
      if (nextRes && current.resolution !== nextRes) {
        patch.resolution = nextRes;
      }
    }
  }

  if (caps?.durations?.length) {
    const allowedDurations = getAllowedDurations(model);
    if (current.durationSec === undefined || !allowedDurations.includes(current.durationSec)) {
      const nextDur =
        caps.defaultDuration !== undefined && allowedDurations.includes(caps.defaultDuration)
          ? caps.defaultDuration
          : pickClosestDuration(allowedDurations, current.durationSec, caps.defaultDuration);
      if (nextDur !== current.durationSec) {
        patch.durationSec = nextDur;
      }
    }
  }

  return patch;
}

const MODE_SEGMENTS = new Set([
  'text-to-image',
  'image-to-image',
  'edit',
  'text-to-video',
  'image-to-video',
  'first-last-frame-to-video',
  'reference-to-video',
  'video-extend',
  'text-to-speech',
  'text-to-sound-effects',
  'text-to-music',
  'tts',
  'i2v',
  't2v',
  't2i',
  'i2i',
]);

function normalizeModelSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/^opendesign:/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function extractCoreModelSlug(modelId: string): string {
  const clean = modelId.trim().replace(/^opendesign:/i, '');
  const parts = clean.split('/').filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return normalizeModelSlug(parts[0]);
  const last = parts[parts.length - 1].toLowerCase();
  if (parts.length >= 3 && MODE_SEGMENTS.has(last)) {
    return normalizeModelSlug(parts[parts.length - 2]);
  }
  if (parts.length === 2 && !MODE_SEGMENTS.has(last)) {
    return normalizeModelSlug(parts[1]);
  }
  return normalizeModelSlug(parts[parts.length - 1]);
}

function stripVersionSuffixTokens(slug: string): string {
  return slug
    .replace(/-preview$/, '')
    .replace(/-\d{6}$/, '')
    .replace(/^doubao-/, '');
}

export interface OpenDesignCapabilityRequest {
  mode?: string;
  audioTrackKind?: 'voiceover' | 'bgm' | 'sfx';
  /**
   * When true (used for explicitly pinned `opendesign:*` IDs), allow standard multi-image
   * modes (`image-to-image`, `image-to-video`, `first-last-frame`, `reference-to-video`) if
   * the catalog row omitted `max_input_images`, while still strictly enforcing specialized
   * modes (`upscale`, `lipsync`, `video-extend`, `video-to-video`), audio sub-modalities,
   * and explicit `maxInputImages` caps.
   */
  allowUnadvertisedImageModes?: boolean;
}

type CanonicalOpenDesignMode =
  | 'text-to-image'
  | 'image-to-image'
  | 'upscale'
  | 'text-to-video'
  | 'image-to-video'
  | 'first-last-frame'
  | 'reference-to-video'
  | 'video-extend'
  | 'video-to-video'
  | 'lipsync'
  | 'text-to-speech'
  | 'text-to-sfx'
  | 'text-to-music';

export function canonicalizeImageMode(mode?: string): CanonicalOpenDesignMode | undefined {
  const lower = (mode ?? '').trim().toLowerCase();
  if (!lower) return undefined;
  if (lower === 'upscale' || lower === 'image-upscale' || lower === 'image_upscale') return 'upscale';
  if (
    lower === 'image-to-image' ||
    lower === 'image_to_image' ||
    lower === 'edit' ||
    lower === 'multi_ref_i2i' ||
    lower === 'i2i' ||
    lower === 'inpaint'
  ) {
    return 'image-to-image';
  }
  if (lower === 'text-to-image' || lower === 'text_to_image' || lower === 't2i') return 'text-to-image';
  return undefined;
}

export function canonicalizeVideoMode(mode?: string): CanonicalOpenDesignMode | undefined {
  const lower = (mode ?? '').trim().toLowerCase();
  if (!lower) return undefined;
  if (lower === 'lipsync' || lower === 'lip-sync' || lower === 'lip_sync') return 'lipsync';
  if (lower === 'upscale' || lower === 'video-upscale' || lower === 'video_upscale') return 'upscale';
  if (lower === 'extend' || lower === 'video-extend' || lower === 'video_extend') return 'video-extend';
  if (lower === 'video-to-video' || lower === 'video_to_video' || lower === 'v2v') return 'video-to-video';
  if (
    lower === 'first-last-frame' ||
    lower === 'first_last_frame' ||
    lower === 'first-last-frame-to-video' ||
    lower === 'first_last_frame_to_video' ||
    lower === 'flf'
  ) {
    return 'first-last-frame';
  }
  if (
    lower === 'reference-to-video' ||
    lower === 'reference_to_video' ||
    lower === 'ref2v'
  ) {
    return 'reference-to-video';
  }
  if (lower === 'image-to-video' || lower === 'image_to_video' || lower === 'i2v') return 'image-to-video';
  if (lower === 'text-to-video' || lower === 'text_to_video' || lower === 't2v') return 'text-to-video';
  return undefined;
}

export function canonicalizeAudioRequest(
  mode?: string,
  audioTrackKind?: 'voiceover' | 'bgm' | 'sfx',
): CanonicalOpenDesignMode | undefined {
  const lower = (mode ?? '').trim().toLowerCase();
  if (
    lower.includes('music') ||
    lower.includes('bgm') ||
    audioTrackKind === 'bgm'
  ) {
    return 'text-to-music';
  }
  if (
    lower.includes('sfx') ||
    lower.includes('sound') ||
    audioTrackKind === 'sfx'
  ) {
    return 'text-to-sfx';
  }
  if (
    lower.includes('speech') ||
    lower.includes('tts') ||
    lower.includes('voiceover') ||
    audioTrackKind === 'voiceover'
  ) {
    return 'text-to-speech';
  }
  return undefined;
}

function canonicalizeRequestedMode(
  modality: ModelModality,
  request?: OpenDesignCapabilityRequest,
): CanonicalOpenDesignMode | undefined {
  if (!request) return undefined;
  if (modality === 'image') return canonicalizeImageMode(request.mode);
  if (modality === 'video') return canonicalizeVideoMode(request.mode);
  if (modality === 'audio') return canonicalizeAudioRequest(request.mode, request.audioTrackKind);
  return undefined;
}

function openDesignSupportedModes(model: ModelDescriptor, modality: ModelModality): Set<CanonicalOpenDesignMode> {
  const supported = new Set<CanonicalOpenDesignMode>();
  const add = (mode: CanonicalOpenDesignMode | undefined) => {
    if (mode) supported.add(mode);
  };
  for (const raw of model.supportedModes ?? []) {
    if (modality === 'image') add(canonicalizeImageMode(raw));
    else if (modality === 'video') add(canonicalizeVideoMode(raw));
    else if (modality === 'audio') add(canonicalizeAudioRequest(raw));
  }
  const categories = new Set(model.categories.map((c) => c.toUpperCase().replace(/_/g, '-')));
  if (modality === 'image') {
    if (categories.has('IMAGE-UPSCALE') || categories.has('UPSCALE')) supported.add('upscale');
    if (categories.has('IMAGE-TO-IMAGE') || categories.has('IMAGE-EDIT') || categories.has('EDIT')) {
      supported.add('image-to-image');
    }
    if (model.supportsReferenceImages || (model.capabilities?.maxInputImages ?? 0) > 0) {
      supported.add('image-to-image');
    }
    if (categories.has('TEXT-TO-IMAGE')) supported.add('text-to-image');
  } else if (modality === 'video') {
    if (categories.has('LIP-SYNC') || categories.has('LIPSYNC')) supported.add('lipsync');
    if (categories.has('VIDEO-UPSCALE') || categories.has('UPSCALE')) supported.add('upscale');
    if (categories.has('VIDEO-EXTEND')) supported.add('video-extend');
    if (categories.has('VIDEO-TO-VIDEO')) supported.add('video-to-video');
    if (categories.has('FIRST-LAST-FRAME')) supported.add('first-last-frame');
    if (categories.has('REFERENCE-TO-VIDEO')) supported.add('reference-to-video');
    if (categories.has('TEXT-TO-VIDEO')) supported.add('text-to-video');
    if (categories.has('IMAGE-TO-VIDEO')) supported.add('image-to-video');
    if (model.supportsFirstLastFrame) supported.add('first-last-frame');
    if (model.supportsReferenceImages) {
      supported.add('image-to-video');
      if (!model.supportedModes?.length) {
        supported.add('reference-to-video');
      }
    }
    if ((model.capabilities?.maxInputImages ?? 0) > 0) supported.add('image-to-video');
    if ((model.capabilities?.maxInputImages ?? 0) >= 2) supported.add('first-last-frame');
  } else if (modality === 'audio') {
    if (categories.has('TEXT-TO-SPEECH') || categories.has('VOICEOVER')) supported.add('text-to-speech');
    if (categories.has('TEXT-TO-MUSIC') || categories.has('BGM')) supported.add('text-to-music');
    if (categories.has('TEXT-TO-SFX') || categories.has('FOLEY')) supported.add('text-to-sfx');
  }
  const inferred = inferModeFromModelId(modality, model.id);
  if (inferred) {
    if (modality === 'image') add(canonicalizeImageMode(inferred));
    else if (modality === 'video') add(canonicalizeVideoMode(inferred));
    else if (modality === 'audio') add(canonicalizeAudioRequest(inferred));
  }
  return supported;
}

/**
 * Verifies that an OpenDesign model actually supports a requested generation mode /
 * audio track kind (checking supportedModes, categories, capability flags, and model-id hints).
 * Returns true when no mode/audioTrackKind constraint is supplied.
 */
export function openDesignModelSupportsRequest(
  model: ModelDescriptor,
  modality: ModelModality,
  request?: OpenDesignCapabilityRequest,
): boolean {
  const requested = canonicalizeRequestedMode(modality, request);
  if (!requested) return true;
  const supported = openDesignSupportedModes(model, modality);
  if (requested === 'video-extend') {
    return model.capabilities?.supportsOmniReferenceExtend === true && supported.has('video-to-video');
  }
  if (requested === 'video-to-video') {
    return supported.has('video-extend') || supported.has('video-to-video');
  }
  if (supported.has(requested)) return true;
  if (request?.allowUnadvertisedImageModes) {
    const maxInputImages = model.capabilities?.maxInputImages;
    if (
      modality === 'video' &&
      (requested === 'first-last-frame' ||
        requested === 'reference-to-video' ||
        requested === 'image-to-video')
    ) {
      if (maxInputImages === undefined) return true;
      return requested === 'first-last-frame' ? maxInputImages >= 2 : maxInputImages >= 1;
    }
    if (modality === 'image' && requested === 'image-to-image') {
      return maxInputImages === undefined || maxInputImages >= 1;
    }
  }
  return false;
}

/**
 * Matches a requested (typically curated/AtlasCloud) model ID or alias to its equivalent
 * model in the currently signed-in OpenDesign catalog.
 *
 * Returns undefined when no equivalent OpenDesign model exists (e.g. `minimax/h3-developer`),
 * rather than silently falling back to an unrelated model.
 */
export function matchOpenDesignModel(
  rawId: string,
  resolvedId: string,
  modality: ModelModality,
  odModels: ModelDescriptor[],
  request?: OpenDesignCapabilityRequest,
): ModelDescriptor | undefined {
  const candidates = odModels.filter((m) => m.modality === modality && isModelAvailable(m));
  if (candidates.length === 0) return undefined;

  const queries = Array.from(new Set([rawId, resolvedId].map((s) => s.trim()).filter(Boolean)));
  if (queries.length === 0) return undefined;
  const constraint = modality === 'video' && !request?.mode && queries.some(id => /\/video-extend$/i.test(id))
    ? { mode: 'video-extend' }
    : request;
  const accept = (model: ModelDescriptor | undefined): ModelDescriptor | undefined =>
    model && openDesignModelSupportsRequest(model, modality, constraint) ? model : undefined;

  // 1. Direct exact ID match (`opendesign:<slug>` or bare `<slug>`).
  for (const q of queries) {
    const qLower = q.toLowerCase();
    const direct = candidates.find(
      (m) => m.id.toLowerCase() === qLower || m.id.toLowerCase() === `opendesign:${qLower}`,
    );
    if (direct) {
      const accepted = accept(direct);
      if (accepted) return accepted;
    }
  }

  // 2. Normalized core slug match (e.g. `google/nano-banana-3/text-to-image` -> `nano-banana-3`).
  const coreSlugs = Array.from(new Set(queries.map(extractCoreModelSlug).filter(Boolean)));
  for (const slug of coreSlugs) {
    const exactSlug = candidates.find((m) => normalizeModelSlug(m.id) === slug);
    if (exactSlug) {
      const accepted = accept(exactSlug);
      if (accepted) return accepted;
    }
  }

  // 3. Stripped-suffix family match (e.g. `seedance-2.5` -> `doubao-seedance-2-5-260628`,
  //    `kling-4.5` -> `kling-4-5-preview`). Prefer non-flash/non-lite unless requested.
  for (const slug of coreSlugs) {
    const wantsFlash = slug.includes('flash');
    const wantsLite = slug.includes('lite');
    const wantsPro = slug.includes('pro');
    const slugStripped = stripVersionSuffixTokens(slug);
    const familyMatches = candidates.filter((m) => {
      const mSlug = normalizeModelSlug(m.id);
      const mStripped = stripVersionSuffixTokens(mSlug);
      return mStripped === slugStripped || (slugStripped.length >= 5 && mStripped.startsWith(`${slugStripped}-`));
    });
    if (familyMatches.length > 0) {
      familyMatches.sort((a, b) => {
        const aSlug = normalizeModelSlug(a.id);
        const bSlug = normalizeModelSlug(b.id);
        const score = (s: string) =>
          (s.includes('flash') === wantsFlash ? 0 : 2) +
          (s.includes('lite') === wantsLite ? 0 : 2) +
          (s.includes('pro') === wantsPro ? 0 : 1) +
          s.length * 0.01;
        return score(aSlug) - score(bSlug);
      });
      for (const candidate of familyMatches) {
        const accepted = accept(candidate);
        if (accepted) return accepted;
      }
    }
  }

  // 4. Audio sub-modality mapping (SFX / Music / default generic TTS).
  if (modality === 'audio') {
    const joined = queries.join(' ').toLowerCase();
    if (
      joined.includes('sfx') ||
      joined.includes('sound-effect') ||
      joined.includes('sound_effect') ||
      joined.includes('sound-generation') ||
      joined.includes('foley')
    ) {
      return accept(candidates.find((m) => m.categories.includes('TEXT-TO-SFX') || m.id.includes('sound')));
    }
    if (joined.includes('music') || joined.includes('bgm')) {
      return accept(candidates.find((m) => m.categories.includes('TEXT-TO-MUSIC') || m.id.includes('music')));
    }
    if (
      joined.includes('gemini-2.5-flash-tts') ||
      joined.includes('text-to-speech') ||
      joined.includes('-tts') ||
      joined.includes('speech') ||
      joined.includes('elevenlabs/v') ||
      joined.includes('elevenlabs-v') ||
      (joined.includes('byteplus') && !joined.includes('isolation'))
    ) {
      if (joined.includes('elevenlabs')) {
        return accept(
          candidates.find((m) => m.id.includes('elevenlabs') && m.categories.includes('TEXT-TO-SPEECH')) ??
          candidates.find((m) => m.categories.includes('TEXT-TO-SPEECH')),
        );
      }
      if (joined.includes('byteplus')) {
        return accept(
          candidates.find((m) => m.id.includes('byteplus') && m.categories.includes('TEXT-TO-SPEECH')) ??
          candidates.find((m) => m.categories.includes('TEXT-TO-SPEECH')),
        );
      }
      return accept(candidates.find((m) => m.categories.includes('TEXT-TO-SPEECH')));
    }
  }

  return undefined;
}

export interface PreferredOpenDesignModelOptions {
  preferredModelId?: string;
  mode?: string;
  audioTrackKind?: 'voiceover' | 'bgm' | 'sfx';
  hasFirstFrame?: boolean;
  hasLastFrame?: boolean;
  hasReferenceImages?: boolean;
  hasVideoInput?: boolean;
}

export function inferModeFromModelId(modality: ModelModality, modelId?: string): string | undefined {
  const lower = (modelId ?? '').trim().toLowerCase();
  if (!lower) return undefined;
  if (modality === 'image') {
    if (lower.includes('upscaler') || lower.includes('upscale')) return 'upscale';
    if (lower.endsWith('/edit') || lower.includes('image-to-image') || lower.includes('i2i')) {
      return 'image-to-image';
    }
    if (lower.includes('text-to-image') || lower.includes('t2i')) return 'text-to-image';
    return undefined;
  }
  if (modality === 'video') {
    if (lower.includes('lipsync') || lower.includes('lip-sync')) return 'lipsync';
    if (lower.includes('upscaler') || lower.includes('upscale')) return 'upscale';
    if (lower.includes('video-extend') || lower.includes('extend')) return 'video-extend';
    if (lower.includes('first-last-frame') || lower.includes('first_last')) return 'first-last-frame';
    if (lower.includes('reference-to-video') || lower.includes('ref2v')) return 'reference-to-video';
    if (lower.includes('text-to-video') || lower.includes('t2v')) return 'text-to-video';
    if (lower.includes('image-to-video') || lower.includes('i2v')) return 'image-to-video';
    return undefined;
  }
  if (modality === 'audio') {
    if (lower.includes('music')) return 'text-to-music';
    if (
      lower.includes('sfx') ||
      lower.includes('sound-effects') ||
      lower.includes('sound_effects') ||
      lower.includes('sound-generation') ||
      (lower.includes('sound') && !lower.includes('soundtrack'))
    ) {
      return 'text-to-sound-effects';
    }
    if (lower.includes('tts') || lower.includes('speech')) return 'text-to-speech';
    return undefined;
  }
  return undefined;
}

/**
 * Picks the best available OpenDesign model for a given modality and optional generation mode.
 * Returns undefined when no compatible available OpenDesign model exists for a strict sub-modality
 * (e.g. BGM/SFX requested when the catalog only has TTS, or video lipsync/upscale).
 */
export function pickPreferredOpenDesignModel(
  modality: ModelModality,
  odModels: ModelDescriptor[],
  opts: PreferredOpenDesignModelOptions = {},
): ModelDescriptor | undefined {
  const available = odModels.filter((m) => m.modality === modality && isModelAvailable(m));
  if (available.length === 0) return undefined;

  if (modality === 'text') {
    return (
      (opts.preferredModelId ? available.find((m) => m.id === opts.preferredModelId) : undefined) ??
      available.find((m) => m.isDefault) ??
      available[0]
    );
  }

  if (modality === 'image') {
    const imageMode = canonicalizeImageMode(opts.mode);
    if (imageMode === 'upscale') {
      const upscaleCapable = available.filter((m) =>
        openDesignModelSupportsRequest(m, 'image', { mode: 'upscale' }),
      );
      if (upscaleCapable.length === 0) return undefined;
      return (
        (opts.preferredModelId ? upscaleCapable.find((m) => m.id === opts.preferredModelId) : undefined) ??
        upscaleCapable[0]
      );
    }
    const wantsEdit = imageMode === 'image-to-image' || Boolean(opts.hasReferenceImages);
    let pool = available;
    if (wantsEdit) {
      const editCapable = available.filter((m) =>
        openDesignModelSupportsRequest(m, 'image', { mode: 'image-to-image' }),
      );
      if (editCapable.length === 0) return undefined;
      pool = editCapable;
    }
    return (
      (opts.preferredModelId ? pool.find((m) => m.id === opts.preferredModelId) : undefined) ??
      pool.find((m) => m.id === 'opendesign:gpt-image-2.6-flare') ??
      pool.find((m) => m.id === 'opendesign:gpt-image-2.6-sunburst') ??
      matchOpenDesignModel('', 'openai/gpt-image-2.6-flare/text-to-image', 'image', pool) ??
      matchOpenDesignModel('', 'google/nano-banana-3/text-to-image', 'image', pool) ??
      pool.find((m) => m.isDefault) ??
      pool[0]
    );
  }

  if (modality === 'video') {
    const videoMode = canonicalizeVideoMode(opts.mode);
    if (videoMode === 'lipsync') {
      const lipsyncCapable = available.filter((m) =>
        openDesignModelSupportsRequest(m, 'video', { mode: 'lipsync' }),
      );
      if (lipsyncCapable.length === 0) return undefined;
      return (
        (opts.preferredModelId ? lipsyncCapable.find((m) => m.id === opts.preferredModelId) : undefined) ??
        lipsyncCapable[0]
      );
    }
    if (videoMode === 'upscale') {
      const upscaleCapable = available.filter((m) =>
        openDesignModelSupportsRequest(m, 'video', { mode: 'upscale' }),
      );
      if (upscaleCapable.length === 0) return undefined;
      return (
        (opts.preferredModelId ? upscaleCapable.find((m) => m.id === opts.preferredModelId) : undefined) ??
        upscaleCapable[0]
      );
    }

    const explicitFirstLast = videoMode === 'first-last-frame';
    const explicitV2V = videoMode === 'video-to-video' || videoMode === 'video-extend';
    const explicitRef2V = videoMode === 'reference-to-video';
    const explicitI2V = videoMode === 'image-to-video';
    const explicitT2V = videoMode === 'text-to-video';
    const hasExplicitVideoMode =
      explicitFirstLast || explicitV2V || explicitRef2V || explicitI2V || explicitT2V;

    const wantsFirstLast = explicitFirstLast || (!hasExplicitVideoMode && Boolean(opts.hasLastFrame));
    const wantsV2V = explicitV2V || (!hasExplicitVideoMode && Boolean(opts.hasVideoInput));
    const wantsRef2V = explicitRef2V;
    const wantsI2V = explicitI2V || (!hasExplicitVideoMode && Boolean(opts.hasFirstFrame));
    const wantsT2V = explicitT2V;

    let pool = available;
    if (wantsFirstLast) {
      const capable = available.filter((m) =>
        openDesignModelSupportsRequest(m, 'video', { mode: 'first-last-frame' }),
      );
      if (capable.length === 0) return undefined;
      pool = capable;
    } else if (wantsV2V) {
      const capable = available.filter((m) =>
        openDesignModelSupportsRequest(m, 'video', { mode: videoMode ?? 'video-to-video' }),
      );
      if (capable.length === 0) {
        if (explicitV2V) return undefined;
      } else {
        pool = capable;
      }
    } else if (wantsRef2V) {
      const capable = available.filter((m) =>
        openDesignModelSupportsRequest(m, 'video', { mode: 'reference-to-video' }),
      );
      if (capable.length === 0) return undefined;
      pool = capable;
    } else if (wantsI2V) {
      const capable = available.filter((m) =>
        openDesignModelSupportsRequest(m, 'video', { mode: 'image-to-video' }),
      );
      if (capable.length > 0) pool = capable;
    } else if (wantsT2V) {
      const capable = available.filter((m) =>
        openDesignModelSupportsRequest(m, 'video', { mode: 'text-to-video' }),
      );
      if (capable.length > 0) pool = capable;
    }

    return (
      (opts.preferredModelId ? pool.find((m) => m.id === opts.preferredModelId) : undefined) ??
      pool.find((m) => m.id === 'opendesign:happywan') ??
      pool.find((m) => m.id === 'opendesign:magi-2') ??
      pool.find((m) => m.isDefault) ??
      pool[0]
    );
  }

  // audio
  const audioMode = canonicalizeAudioRequest(opts.mode, opts.audioTrackKind);
  if (audioMode === 'text-to-music') {
    const musicPool = available.filter((m) =>
      openDesignModelSupportsRequest(m, 'audio', { mode: 'text-to-music' }),
    );
    if (musicPool.length === 0) return undefined;
    return (
      (opts.preferredModelId ? musicPool.find((m) => m.id === opts.preferredModelId) : undefined) ??
      musicPool.find((m) => m.isDefault) ??
      musicPool[0]
    );
  }

  if (audioMode === 'text-to-sfx') {
    const sfxPool = available.filter((m) =>
      openDesignModelSupportsRequest(m, 'audio', { mode: 'text-to-sfx' }),
    );
    if (sfxPool.length === 0) return undefined;
    return (
      (opts.preferredModelId ? sfxPool.find((m) => m.id === opts.preferredModelId) : undefined) ??
      sfxPool.find((m) => m.isDefault) ??
      sfxPool[0]
    );
  }

  const wantsTts = audioMode === 'text-to-speech';
  const ttsPool = available.filter((m) =>
    openDesignModelSupportsRequest(m, 'audio', { mode: 'text-to-speech' }),
  );
  if (wantsTts && ttsPool.length === 0) return undefined;
  const pool = ttsPool.length > 0 ? ttsPool : available;
  return (
    (opts.preferredModelId ? pool.find((m) => m.id === opts.preferredModelId) : undefined) ??
    pool.find((m) => m.isDefault) ??
    pool[0]
  );
}

export function modelMatchesMediaMode(
  model: ModelDescriptor,
  modality: 'image' | 'video' | 'audio',
  mode: string,
): boolean {
  const normalized = mode.trim().toLowerCase();
  if (!normalized) return true;
  const modes = (model.supportedModes ?? []).map((s) => s.toLowerCase().replace(/_/g, '-'));
  const cats = (model.categories ?? []).map((c) => c.toUpperCase().replace(/_/g, '-'));

  if (modality === 'image') {
    if (normalized === 'upscale') {
      return modes.includes('upscale') || cats.includes('IMAGE-UPSCALE') || cats.includes('UPSCALE');
    }
    if (normalized === 'image-to-image' || normalized === 'edit' || normalized === 'multi_ref_i2i') {
      return (
        modes.includes('image-to-image') ||
        modes.includes('edit') ||
        cats.includes('IMAGE-TO-IMAGE') ||
        cats.includes('EDIT') ||
        model.supportsReferenceImages === true
      );
    }
    if (normalized === 'text-to-image') {
      return modes.includes('text-to-image') || cats.includes('TEXT-TO-IMAGE');
    }
    return true;
  }

  if (modality === 'video') {
    if (normalized === 'first-last-frame' || normalized === 'first_last_frame') {
      return (
        model.supportsFirstLastFrame === true ||
        modes.includes('first-last-frame') ||
        modes.includes('first-last-frame-to-video') ||
        cats.includes('FIRST-LAST-FRAME')
      );
    }
    if (
      normalized === 'reference-to-video' ||
      normalized === 'reference_to_video' ||
      normalized === 'ref2v'
    ) {
      return (
        modes.includes('reference-to-video') ||
        cats.includes('REFERENCE-TO-VIDEO') ||
        model.supportsReferenceImages === true
      );
    }
    if (normalized === 'lipsync' || normalized === 'lip-sync' || normalized === 'lip_sync') {
      return modes.includes('lipsync') || cats.includes('LIP-SYNC');
    }
    if (
      normalized === 'video-extend' ||
      normalized === 'extend' ||
      normalized === 'video_extend'
    ) {
      if (model.providerKind === 'opendesign-account') {
        return openDesignModelSupportsRequest(model, 'video', { mode: normalized });
      }
      return modes.includes('video-extend') || cats.includes('VIDEO-EXTEND');
    }
    if (normalized === 'upscale') {
      return modes.includes('upscale') || cats.includes('VIDEO-UPSCALE') || cats.includes('UPSCALE');
    }
    if (normalized === 'video-to-video' || normalized === 'video_to_video' || normalized === 'v2v') {
      return modes.includes('video-to-video') || cats.includes('VIDEO-TO-VIDEO');
    }
    if (normalized === 'text-to-video') {
      return modes.includes('text-to-video') || cats.includes('TEXT-TO-VIDEO');
    }
    if (normalized === 'image-to-video') {
      return modes.includes('image-to-video') || cats.includes('IMAGE-TO-VIDEO');
    }
    return true;
  }

  // audio
  if (normalized === 'text-to-music') {
    return modes.includes('text-to-music') || cats.includes('TEXT-TO-MUSIC');
  }
  if (normalized === 'text-to-sfx' || normalized === 'text-to-sound-effects') {
    return (
      modes.includes('text-to-sfx') ||
      modes.includes('text-to-sound-effects') ||
      cats.includes('TEXT-TO-SFX')
    );
  }
  if (normalized === 'text-to-speech') {
    return modes.includes('text-to-speech') || cats.includes('TEXT-TO-SPEECH');
  }
  return true;
}

const GENERIC_DEFAULT_MODES = new Set([
  '',
  'text-to-image',
  'image-to-video',
  'text-to-speech',
]);

const SPECIALIZED_MEDIA_MODES = new Set([
  'lipsync',
  'lip-sync',
  'lip_sync',
  'video-extend',
  'extend',
  'video_extend',
  'upscale',
]);

type ProviderSelectionInfo = Pick<ProviderConfig, 'kind' | 'enabled' | 'hasApiKey'> &
  Partial<Pick<ProviderConfig, 'id' | 'apiKey' | 'baseUrl'>>;

function hasCredentialedNonAtlasProvider(
  model: ModelDescriptor,
  providers: ProviderSelectionInfo[],
): boolean {
  if (model.providerKind === 'opendesign-account' || model.providerKind === 'atlascloud') {
    return false;
  }
  return providers.some((p) => {
    if (!p.enabled) return false;
    const matchesProvider = p.id ? p.id === model.providerId : p.kind === model.providerKind;
    if (!matchesProvider) return false;
    if (p.kind === 'local-video') return true;
    if (p.kind === 'fal' || p.kind === 'wavespeed') {
      return Boolean(p.hasApiKey || p.apiKey?.trim());
    }
    if (p.kind === 'openai-compatible') {
      if (!p.baseUrl?.trim()) return false;
      return !(p.id && KEY_REQUIRED_PRESETS.has(p.id)) || Boolean(p.hasApiKey || p.apiKey?.trim());
    }
    return false;
  });
}

function pickFromScopedPool(
  scoped: ModelDescriptor[],
  modality: 'image' | 'video' | 'audio',
  isGenericMode: boolean,
  preferred?: string,
): ModelDescriptor | undefined {
  if (scoped.length === 0) return undefined;
  if (preferred) {
    const found = scoped.find((m) => m.id === preferred);
    if (found) return found;
  }
  if (isGenericMode) {
    const defaultModel = scoped.find((m) => m.id === DEFAULT_MODEL_BY_MODALITY[modality]);
    if (defaultModel) return defaultModel;
  }
  return scoped.find((m) => m.featured) ?? scoped[0];
}

export function selectMediaModel(
  models: ModelDescriptor[],
  providers: ProviderSelectionInfo[],
  signedIn: boolean | undefined,
  modality: 'image' | 'video' | 'audio',
  preferred?: string,
  mode?: string,
): ModelDescriptor | undefined {
  const atlasHasKey = providers.some(
    (p) => p.kind === 'atlascloud' && p.enabled && Boolean(p.hasApiKey || p.apiKey?.trim()),
  );
  const allModalityModels = models.filter((m) => m.modality === modality);
  const availablePool = allModalityModels.filter(isModelAvailable);
  const normalizedMode = (mode ?? '').trim().toLowerCase();
  const isGenericMode = GENERIC_DEFAULT_MODES.has(normalizedMode);
  const isSpecialized = SPECIALIZED_MEDIA_MODES.has(normalizedMode);

  if (signedIn && !atlasHasKey) {
    const odModels = availablePool.filter((m) => m.providerKind === 'opendesign-account');
    if (odModels.length > 0) {
      const modeMatches = normalizedMode
        ? odModels.filter((m) => modelMatchesMediaMode(m, modality, normalizedMode))
        : odModels;
      if (!(isSpecialized && modeMatches.length === 0)) {
        const scoped = modeMatches.length > 0 ? modeMatches : odModels;

        if (preferred) {
          const exactPreferred = scoped.find((m) => m.id === preferred);
          if (exactPreferred) return exactPreferred;
          const matchedPreferred = matchOpenDesignModel(
            preferred,
            isGenericMode ? DEFAULT_MODEL_BY_MODALITY[modality] : preferred,
            modality,
            scoped,
          );
          if (matchedPreferred) return matchedPreferred;
        }

        if (isGenericMode) {
          const matchedDefault = matchOpenDesignModel(
            '',
            DEFAULT_MODEL_BY_MODALITY[modality],
            modality,
            scoped,
          );
          if (matchedDefault) return matchedDefault;
        }

        if (modality === 'video') {
          const happywan = scoped.find((m) => m.id === 'opendesign:happywan');
          if (happywan) return happywan;
        }
        if (modality === 'audio' && isGenericMode) {
          const tts = scoped.find((m) => m.categories.includes('TEXT-TO-SPEECH'));
          if (tts) return tts;
        }
        return scoped.find((m) => m.isDefault) ?? scoped[0];
      }
    }

    // Keep signed-in / no-AtlasCloud selection scoped to OpenDesign or other providers with
    // real credentials — never fall back to keyless AtlasCloud curated presets when odModels is empty.
    const credentialedOther = availablePool.filter((m) => hasCredentialedNonAtlasProvider(m, providers));
    if (credentialedOther.length > 0) {
      const otherMatches = normalizedMode
        ? credentialedOther.filter((m) => modelMatchesMediaMode(m, modality, normalizedMode))
        : credentialedOther;
      if (otherMatches.length > 0) {
        return pickFromScopedPool(otherMatches, modality, isGenericMode, preferred);
      }
      if (!isSpecialized) {
        return pickFromScopedPool(credentialedOther, modality, isGenericMode, preferred);
      }
    }

    if (!isSpecialized) {
      return undefined;
    }

    // Specialized modes without an OpenDesign match only select a matching specialized preset so
    // missingAccountRequirement() surfaces 'specialized' guidance instead of binding a general model.
    const specializedAvailable = availablePool.filter((m) =>
      modelMatchesMediaMode(m, modality, normalizedMode),
    );
    const specializedMatches =
      specializedAvailable.length > 0
        ? specializedAvailable
        : allModalityModels.filter(
            (m) =>
              m.providerKind !== 'opendesign-account' &&
              modelMatchesMediaMode(m, modality, normalizedMode),
          );
    return pickFromScopedPool(specializedMatches, modality, isGenericMode, preferred);
  }

  const pool = availablePool.length > 0 ? availablePool : allModalityModels;
  const modeMatches = normalizedMode
    ? pool.filter((m) => modelMatchesMediaMode(m, modality, normalizedMode))
    : pool;
  if (isSpecialized && modeMatches.length === 0) {
    return undefined;
  }
  const scoped = modeMatches.length > 0 ? modeMatches : pool;
  return pickFromScopedPool(scoped, modality, isGenericMode, preferred);
}
