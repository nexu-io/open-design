import { compatibleMediaFallback } from './compatible-provider.ts';
import {
  canonicalizeVideoMode,
  isModelAvailable,
  matchOpenDesignModel,
  openDesignModelSupportsRequest,
  pickPreferredOpenDesignModel,
  reconcileNodeParamsForModel,
  speechVoicePatch,
} from './model-capabilities.ts';
import { findCuratedModel, resolveModelAlias } from './model-presets.ts';
import { isWorkflowSource, normalizeAudioMode, normalizeImageMode, normalizeVideoMode } from './node-validation.ts';
import type { CanvasDocument, CanvasNode, CanvasNodeData, ModelDescriptor, ModelModality, NodeType, ProviderConfig } from './types.ts';

export const FALLBACK_IMAGE_MODEL_PRESET = 'openai/gpt-image-2.6-flare/text-to-image';
export const FALLBACK_IMAGE_EDIT_MODEL_PRESET = 'google/nano-banana-3/edit';
export const FALLBACK_VIDEO_MODEL_PRESET = 'alibaba/happywan/image-to-video';
export const FALLBACK_VIDEO_T2V_MODEL_PRESET = 'alibaba/happywan/text-to-video';
export const FALLBACK_VIDEO_REF_MODEL_PRESET = 'alibaba/happywan/reference-to-video';

export function missingAccountModelMessage(
  modality: ModelModality | 'specialized',
  zh: boolean,
  missingProvider?: string | { name: string; disabled?: boolean },
): string {
  const provider =
    typeof missingProvider === 'string'
      ? { name: missingProvider, disabled: false }
      : missingProvider;
  if (modality === 'specialized') {
    if (provider?.name) {
      if (provider.disabled) {
        return zh
          ? `当前 OpenDesign 账号没有与此模式匹配的模型，且 ${provider.name} 渠道已停用。可以换一个可用模型，或在设置里启用 ${provider.name}。`
          : `No OpenDesign model matches this mode and ${provider.name} is disabled. Switch to an available model or re-enable ${provider.name} in Settings.`;
      }
      return zh
        ? `当前 OpenDesign 账号没有与此模式匹配的模型，且尚未配置 ${provider.name} API Key。可以换一个可用模型，或在设置里配置 ${provider.name} API Key。`
        : `No OpenDesign model matches this mode and ${provider.name} has no API key configured. Switch to an available model or configure a ${provider.name} API key in Settings.`;
    }
    return zh
      ? '当前 OpenDesign 账号没有与此模式匹配的模型。可以换一个可用模型，或在设置里配置自带 Key。'
      : 'No OpenDesign model matches this mode. Switch to an available model or configure your own API key in Settings.';
  }
  const label = { text: '文本', image: '图片', video: '视频', audio: '音频' }[modality];
  if (provider?.name) {
    if (provider.disabled) {
      return zh
        ? `当前 OpenDesign 账号没有可用的${label}模型，且 ${provider.name} 渠道已停用。可以换一个可用模型，或在设置里启用 ${provider.name}。`
        : `Your OpenDesign account has no available ${modality} models and ${provider.name} is disabled. Switch to an available model or re-enable ${provider.name} in Settings.`;
    }
    return zh
      ? `当前 OpenDesign 账号没有可用的${label}模型，且尚未配置 ${provider.name} API Key。可以换一个可用模型，或在设置里配置 ${provider.name} API Key。`
      : `Your OpenDesign account has no available ${modality} models and ${provider.name} has no API key configured. Switch to an available model or configure a ${provider.name} API key in Settings.`;
  }
  return zh
    ? `当前 OpenDesign 账号没有可用的${label}模型。可以换一个可用模型，或在设置里配置自带 Key。`
    : `Your OpenDesign account has no available ${modality} models. Switch to an available model or configure your own API key in Settings.`;
}

export function isLocalModelId(modelId: string): boolean {
  const lower = modelId.trim().toLowerCase();
  return lower.startsWith('local/') || lower.startsWith('local-') || lower === 'minimax-h3-local';
}

function isNonAccountModelId(modelId: string): boolean {
  const trimmed = modelId.trim();
  return isLocalModelId(trimmed) || /^(?:fal:|wavespeed:)/i.test(trimmed);
}

// Plain text and manually authored shots don't need inference. Leave other providers' pins alone.
export function accountModality(type: NodeType, data: Partial<CanvasNodeData>): ModelModality | undefined {
  if (type === 'editor' || type === 'stage3d') return;
  if (type === 'text' && !data.model && data.mode !== 'llm') return;
  if (type === 'script' && data.mode === 'manual' && data.scriptShots?.length) return;
  if (data.providerId && !['atlascloud', 'opendesign-account'].includes(data.providerId)) return;
  if (isNonAccountModelId(data.model ?? '')) return;
  return type === 'script' || type === 'director' ? 'text' : type;
}

export function accountCandidates(
  models: ModelDescriptor[],
  modality: ModelModality,
  data?: Partial<CanvasNodeData>,
) {
  const candidates = models.filter(m =>
    m.providerKind === 'opendesign-account' && m.modality === modality && isModelAvailable(m));
  if (modality !== 'audio' || !data) return candidates;
  const hasRole = data.mode || data.audioTrackKind || data.dialogueText || data.voiceId || data.speakerVoice;
  if (!hasRole && data.model) return candidates;
  const mode = normalizeAudioMode(data.mode, data.audioTrackKind, data.model);
  const matching = candidates.filter(model => model.categories.includes(mode.toUpperCase()) ||
    model.supportedModes?.includes(mode) ||
    (mode === 'text-to-sfx' && model.supportedModes?.includes('text-to-sound-effects')));
  return matching.length || hasRole ? matching : candidates;
}

export function matchAccountPreset(model: string, modality: ModelModality, candidates: ModelDescriptor[], mode?: string) {
  const resolved = resolveModelAlias(model);
  const videoMode = modality === 'video' ? accountVideoMode(mode, resolved) : undefined;
  const request = videoMode === 'video-extend' || videoMode === 'video-to-video' ? { mode: videoMode } : undefined;
  return matchOpenDesignModel(model, resolved, modality, candidates, request);
}

export function accountVideoMode(mode: string | undefined, resolvedModel: string) {
  const explicit = canonicalizeVideoMode(mode);
  return !explicit && resolvedModel.endsWith('/video-extend') ? 'video-to-video' : explicit;
}

function isSpecializedMode(mode: string): boolean {
  const videoMode = normalizeVideoMode(mode);
  return videoMode === 'lipsync' || videoMode === 'upscale' || videoMode === 'video-extend' ||
    normalizeImageMode(mode) === 'upscale';
}

export function requiresSpecializedModel(data: Partial<CanvasNodeData>): boolean {
  if (data.mode && isSpecializedMode(data.mode)) return true;
  const preset = data.model && findCuratedModel(data.model);
  if (!preset) return false;
  // The image upscaler also advertises image-to-image as its input format.
  if (preset.categories.includes('IMAGE-UPSCALE')) return true;
  const modes = preset.supportedModes;
  return Boolean(modes?.length && modes.every(isSpecializedMode));
}

export function missingAccountRequirement(
  modality: ModelModality,
  data: Partial<CanvasNodeData>,
  models: ModelDescriptor[],
  providers: ProviderConfig[],
) {
  const candidates = accountCandidates(models, modality, data);
  if (requiresSpecializedModel(data) && !matchAccountPreset(data.model ?? '', modality, candidates, data.mode)) {
    return 'specialized';
  }
  if (candidates.length || compatibleMediaFallback(providers, modality, data.model, data.providerId)) return;
  return modality;
}

// Legacy templates use "in" even for multiple image sources. Explicit modes
// and a dedicated end frame retain their authored semantics.
export function templateReferenceCount(canvas: Pick<CanvasDocument, 'nodes' | 'edges'>, node: CanvasNode) {
  if (node.type !== 'video' || node.data.mode || requiresSpecializedModel(node.data)) return 0;
  const images = node.data.inputAssets?.filter(ref => ref.kind === 'image') ?? [];
  const edges = canvas.edges.filter(edge => edge.target === node.id);
  if (edges.some(edge => edge.targetHandle === 'last_frame') || images.some(ref => ref.role === 'end_frame')) return 0;
  const incoming = new Set(edges.map(edge => edge.source));
  const sources = canvas.nodes.filter(n => incoming.has(n.id) && (n.type === 'image' || n.type === 'stage3d'));
  return sources.reduce((count, source) => count + (isWorkflowSource(canvas, source)
    ? source.data.outputAssets!.filter(ref => ref.kind === 'image' && ref.relativePath?.trim()).length : 1), images.length);
}

/**
 * Resolves an automatic fallback patch when a media node carries a template or external
 * model that is not supported by the current catalog:
 * - Image -> GPT Image 2.6 (`opendesign:gpt-image-2.6-flare` or `openai/gpt-image-2.6-flare/*`)
 * - Video -> a model supporting the required reference count, otherwise HappyWan
 * - Audio -> a matching speech, music or sound effects model
 *
 * Explicitly pinned `opendesign:*` models, explicit BYOK provider pins, local models, and
 * specialized modes (upscale / lipsync / video-extend) are left untouched.
 */
export function resolveUnsupportedMediaFallback(
  type: NodeType,
  data: Partial<CanvasNodeData>,
  opts: {
    models: readonly ModelDescriptor[];
    providers: readonly ProviderConfig[];
    signedIn: boolean;
    referenceCount?: number;
    /** When true (template import), also rebind bare/unpinned unsupported presets when AtlasCloud has no key. */
    allowAtlasCloudProvider?: boolean;
  },
): Partial<CanvasNodeData> | undefined {
  if (type !== 'image' && type !== 'video' && type !== 'audio') return undefined;
  const requested = data.model?.trim() ?? '';
  if (!requested) return undefined;
  if (requested.startsWith('opendesign:')) return undefined;
  if (isNonAccountModelId(requested)) return undefined;
  if (opts.providers.some(p => p.kind === 'openai-compatible' && requested.startsWith(`${p.id}/`))) return;
  if (data.takeHistory?.some(take => take.providerId === 'atlascloud')) return;
  if (data.providerId) {
    if (!opts.allowAtlasCloudProvider || data.providerId !== 'atlascloud') return undefined;
  }
  if (requiresSpecializedModel(data)) return undefined;

  const modality = type;
  const referenceCount = opts.referenceCount ?? 0;
  const inferReferences = type === 'video' && !data.mode && referenceCount > 1;
  const mode = inferReferences ? 'reference-to-video' : type === 'audio'
    ? normalizeAudioMode(data.mode, data.audioTrackKind, requested) : data.mode;
  const resolved = resolveModelAlias(requested);
  const odEnabled =
    opts.signedIn && opts.providers.some((p) => p.kind === 'opendesign-account' && p.enabled);
  const atlasHasKey = opts.providers.some(
    (p) => p.kind === 'atlascloud' && p.enabled && Boolean(p.hasApiKey || p.apiKey?.trim()),
  );

  // Preserve valid, enabled non-OpenDesign BYOK / compatible-provider models before account fallback.
  const hasMatchingAvailableByok = opts.models.some((m) => {
    if (m.modality !== modality || m.providerKind === 'opendesign-account' || !isModelAvailable(m)) {
      return false;
    }
    const matchesId =
      m.id === requested ||
      m.id === resolved ||
      m.aliases?.some((a) => a.toLowerCase() === requested.toLowerCase());
    if (!matchesId) return false;
    const provider = opts.providers.find((p) => p.id === m.providerId);
    if (!provider || !provider.enabled) return false;
    if (provider.kind === 'atlascloud') return Boolean(provider.hasApiKey || provider.apiKey?.trim());
    return true;
  });
  if (hasMatchingAvailableByok) return undefined;

  if (odEnabled && (!atlasHasKey || type === 'audio')) {
    const odCandidates = accountCandidates(opts.models as ModelDescriptor[], modality, data)
      .filter(m => !inferReferences || (openDesignModelSupportsRequest(m, 'video', { mode }) &&
        (m.capabilities?.maxInputImages ?? Infinity) >= referenceCount));
    if (odCandidates.length === 0) return undefined;
    const match = matchAccountPreset(requested, modality, odCandidates, mode);
    if (type !== 'audio' && !inferReferences && match) return undefined;
    const target = match ?? pickPreferredOpenDesignModel(modality, odCandidates, { mode });
    if (!target) return undefined;
    const patch: Partial<CanvasNodeData> = { model: target.id, providerId: target.providerId };
    if (type === 'audio') {
      if (data.voiceId && data.speakerVoice && data.voiceId !== data.speakerVoice) return undefined;
      return { ...patch, ...speechVoicePatch(data, { ...patch, mode }, target) };
    }
    if (inferReferences) patch.mode = mode;
    Object.assign(patch, reconcileNodeParamsForModel(modality, { ...data, ...patch }, target));
    return patch;
  }

  if (type === 'audio' || findCuratedModel(resolved)) return undefined;
  const inCatalog = opts.models.some(
    (m) =>
      m.modality === modality &&
      (m.id === requested ||
        m.id === resolved ||
        m.aliases?.some((a) => a.toLowerCase() === requested.toLowerCase())),
  );
  if (inCatalog) return undefined;

  let fallbackId: string | undefined;
  if (modality === 'image') {
    const imgMode = data.mode ? normalizeImageMode(data.mode) : undefined;
    if (imgMode === 'image-to-image') {
      const liveGptEdit = opts.models.find(
        (m) => m.modality === 'image' && m.id === 'openai/gpt-image-2.6-flare/edit',
      );
      fallbackId = liveGptEdit?.id ?? FALLBACK_IMAGE_EDIT_MODEL_PRESET;
    } else {
      fallbackId = FALLBACK_IMAGE_MODEL_PRESET;
    }
  } else {
    const vidMode = mode ? normalizeVideoMode(mode) : undefined;
    if (vidMode === 'video-to-video') {
      const liveHappywanV2V = opts.models.find(
        (m) =>
          m.modality === 'video' &&
          (m.id === 'alibaba/happywan/video-edit' || m.supportedModes?.includes('video-to-video')),
      );
      fallbackId = liveHappywanV2V?.id;
    } else {
      fallbackId =
        vidMode === 'text-to-video'
          ? FALLBACK_VIDEO_T2V_MODEL_PRESET
          : vidMode === 'reference-to-video'
            ? FALLBACK_VIDEO_REF_MODEL_PRESET
            : FALLBACK_VIDEO_MODEL_PRESET;
    }
  }
  if (!fallbackId) return undefined;
  const target =
    opts.models.find((m) => m.id === fallbackId) ?? findCuratedModel(fallbackId);
  if (!target) return undefined;
  const patch: Partial<CanvasNodeData> = { model: target.id };
  if (inferReferences) patch.mode = mode;
  Object.assign(patch, reconcileNodeParamsForModel(modality, { ...data, ...patch }, target));
  return patch;
}
