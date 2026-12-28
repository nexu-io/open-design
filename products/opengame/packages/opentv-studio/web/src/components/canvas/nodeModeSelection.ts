import { atlasUpscaler } from '../../../../../../packages/opentv-shared/atlas-upscaler.ts';
import {
  isModelAvailable,
  modelMatchesMediaMode,
  openDesignModelSupportsRequest,
  pickPreferredOpenDesignModel,
  reconcileNodeParamsForModel,
  selectMediaModel,
} from '../../../../../../packages/opentv-shared/model-capabilities.ts';
import { DEFAULT_MODEL_BY_MODALITY } from '../../../../../../packages/opentv-shared/model-defaults.ts';
import { getModelPresentation } from '../../../../../../packages/opentv-shared/model-presentation.ts';
import {
  normalizeAudioMode,
  normalizeImageMode,
  normalizeVideoMode,
} from '../../../../../../packages/opentv-shared/node-validation.ts';
import type {
  AccountStatus,
  CanvasDocument,
  CanvasNode,
  CanvasNodeData,
  ModelDescriptor,
  NodeType,
  ProviderConfig,
} from '../../../../../../packages/opentv-shared/types.ts';

export interface ResolveNodeModeSwitchInput {
  nodeType: NodeType;
  nodeData: CanvasNodeData;
  modeId: string;
  models: readonly ModelDescriptor[];
  providers: readonly ProviderConfig[];
  accountStatus: AccountStatus | null | undefined;
  defaultModels?: Partial<Record<'text' | 'image' | 'video' | 'audio', string>>;
}

const VIDEO_FALLBACK_MODEL_BY_MODE: Record<string, string> = {
  'text-to-video': 'minimax/h3-developer/text-to-video',
  'image-to-video': DEFAULT_MODEL_BY_MODALITY.video,
  'first-last-frame': 'black-forest-labs/flux-3/first-last-frame-to-video',
  'reference-to-video': 'minimax/h3-fast/reference-to-video',
  'video-extend': 'alibaba/happywan/video-extend',
  lipsync: 'veed/lipsync',
  upscale: 'atlascloud/video-upscaler',
};

const IMAGE_FALLBACK_MODEL_BY_MODE: Record<string, string> = {
  'text-to-image': DEFAULT_MODEL_BY_MODALITY.image,
  'image-to-image': 'google/nano-banana-3/edit',
  upscale: 'atlascloud/image-upscaler',
};

function hasAtlasCloudApiKey(providers: readonly ProviderConfig[]): boolean {
  return providers.some(
    (p) => p.kind === 'atlascloud' && p.enabled && Boolean(p.hasApiKey || p.apiKey?.trim()),
  );
}

export function findCurrentModelForNode(
  modality: 'image' | 'video' | 'audio',
  nodeData: Pick<CanvasNodeData, 'model' | 'providerId'>,
  models: readonly ModelDescriptor[],
): ModelDescriptor | undefined {
  const modelId = nodeData.model?.trim();
  if (!modelId) return undefined;
  const modalityModels = models.filter((m) => m.modality === modality);
  const lowerId = modelId.toLowerCase();
  const matches = (m: ModelDescriptor) =>
    m.id === modelId || Boolean(m.aliases?.some((a) => a.toLowerCase() === lowerId));

  if (nodeData.providerId) {
    const scoped = modalityModels.find((m) => m.providerId === nodeData.providerId && matches(m));
    if (scoped) return scoped;
  }
  return modalityModels.find(matches);
}

export function modelSupportsMode(
  model: ModelDescriptor,
  modality: 'image' | 'video' | 'audio',
  normalizedMode: string,
): boolean {
  if (modality === 'image' || modality === 'video') {
    if (atlasUpscaler(model)) return normalizedMode === 'upscale';
    if (model.providerKind === 'opendesign-account') {
      return openDesignModelSupportsRequest(model, modality, { mode: normalizedMode });
    }
    return modelMatchesMediaMode(model, modality, normalizedMode);
  }
  return modelMatchesMediaMode(model, 'audio', normalizedMode);
}

export function isModelReadyForCurrentAccount(
  model: ModelDescriptor,
  providers: readonly ProviderConfig[],
  accountStatus: AccountStatus | null | undefined,
): boolean {
  if (!isModelAvailable(model)) return false;
  if (accountStatus?.signedIn && !hasAtlasCloudApiKey(providers) && model.providerKind === 'atlascloud') {
    return false;
  }
  return true;
}

const STRICT_VIDEO_TASK_MODES = new Set(['video-extend', 'lipsync', 'upscale']);

export function isStrictVideoTaskMode(mode?: string): boolean {
  if (!mode) return false;
  return STRICT_VIDEO_TASK_MODES.has(normalizeVideoMode(mode));
}

export interface NodeMediaInputSummary {
  imageCount: number;
  videoCount: number;
  audioCount: number;
}

export function countNodeMediaInputs(
  canvas: CanvasDocument | undefined,
  node: CanvasNode,
): NodeMediaInputSummary {
  let imageCount = 0;
  let videoCount = 0;
  let audioCount = 0;

  for (const asset of node.data.inputAssets ?? []) {
    if (asset.kind === 'image') imageCount += 1;
    else if (asset.kind === 'video') videoCount += 1;
    else if (asset.kind === 'audio') audioCount += 1;
  }

  if (canvas) {
    const byId = new Map(canvas.nodes.map((n) => [n.id, n]));
    for (const edge of canvas.edges) {
      if (edge.target !== node.id) continue;
      const source = byId.get(edge.source);
      if (!source) continue;
      if (source.type === 'image' || source.type === 'stage3d') imageCount += 1;
      else if (source.type === 'video' || source.type === 'editor') videoCount += 1;
      else if (source.type === 'audio') audioCount += 1;
    }
  }

  return { imageCount, videoCount, audioCount };
}

const GENERATION_MODE_LABELS: Record<string, { zh: string; en: string }> = {
  'text-to-video': { zh: '文生视频', en: 'Text to Video' },
  'image-to-video': { zh: '首帧生视频', en: 'First Frame' },
  'first-last-frame': { zh: '首尾帧', en: 'First & Last' },
  'reference-to-video': { zh: '全能参考', en: 'Reference' },
  'video-to-video': { zh: '视频编辑', en: 'Video Edit' },
  'video-extend': { zh: '视频续写', en: 'Extend' },
  lipsync: { zh: '唇形同步', en: 'Lip-Sync' },
  upscale: { zh: '高清放大', en: 'Upscale' },
  'text-to-image': { zh: '文生图', en: 'Text to Image' },
  'image-to-image': { zh: '参考编辑', en: 'Image Edit' },
  'text-to-speech': { zh: '语音配音', en: 'Voiceover' },
  'text-to-sfx': { zh: '场景音效', en: 'SFX' },
  'text-to-music': { zh: '背景音乐', en: 'BGM' },
};

export function getGenerationModeLabel(modeId: string, isZh: boolean): string {
  const entry = GENERATION_MODE_LABELS[modeId];
  if (entry) return isZh ? entry.zh : entry.en;
  return modeId;
}

export interface VideoModelSelectionPlan {
  compatible: boolean;
  currentMode: string;
  targetMode: string;
  modeChanged: boolean;
  incompatibilityNote?: string;
  switchActionLabel?: string;
  toastMessage?: string;
}

export function resolveVideoModelSelectionPlan({
  model,
  currentMode: rawCurrentMode,
  media,
  isZh,
}: {
  model: ModelDescriptor;
  currentMode: string;
  media: NodeMediaInputSummary;
  isZh: boolean;
}): VideoModelSelectionPlan {
  const currentMode = normalizeVideoMode(rawCurrentMode);
  if (modelSupportsMode(model, 'video', currentMode)) {
    return {
      compatible: true,
      currentMode,
      targetMode: currentMode,
      modeChanged: false,
    };
  }

  let priorities: string[];
  if (media.videoCount > 0) {
    priorities = [
      'video-to-video',
      'video-extend',
      'lipsync',
      'upscale',
      'reference-to-video',
      'image-to-video',
      'first-last-frame',
      'text-to-video',
    ];
  } else if (media.imageCount >= 2) {
    priorities = [
      'first-last-frame',
      'image-to-video',
      'reference-to-video',
      'text-to-video',
      'video-to-video',
      'video-extend',
      'lipsync',
      'upscale',
    ];
  } else if (media.imageCount === 1) {
    priorities = [
      'image-to-video',
      'first-last-frame',
      'reference-to-video',
      'text-to-video',
      'video-to-video',
      'video-extend',
      'lipsync',
      'upscale',
    ];
  } else if (
    currentMode === 'reference-to-video' ||
    currentMode === 'first-last-frame' ||
    currentMode === 'image-to-video'
  ) {
    priorities = [
      'image-to-video',
      'first-last-frame',
      'reference-to-video',
      'text-to-video',
      'video-to-video',
      'video-extend',
      'lipsync',
      'upscale',
    ];
  } else if (currentMode === 'video-to-video') {
    priorities = [
      'video-extend',
      'image-to-video',
      'first-last-frame',
      'reference-to-video',
      'text-to-video',
      'lipsync',
      'upscale',
    ];
  } else {
    priorities = [
      'image-to-video',
      'first-last-frame',
      'reference-to-video',
      'video-to-video',
      'video-extend',
      'lipsync',
      'upscale',
      'text-to-video',
    ];
  }

  const targetMode =
    priorities.find(
      (candidate) => candidate !== currentMode && modelSupportsMode(model, 'video', candidate),
    ) ??
    (model.supportedModes?.[0] ? normalizeVideoMode(model.supportedModes[0]) : currentMode);

  const currentLabel = getGenerationModeLabel(currentMode, isZh);
  const targetLabel = getGenerationModeLabel(targetMode, isZh);
  const switchActionLabel = isZh ? `切为${targetLabel}` : `Use ${targetLabel}`;

  let incompatibilityNote: string;
  let toastMessage: string;

  if (targetMode === 'image-to-video' && media.imageCount === 1) {
    incompatibilityNote = isZh
      ? `不支持${currentLabel}，可将当前图片用作首帧`
      : `${currentLabel} unsupported; uses current image as first frame`;
    toastMessage = isZh
      ? `已切换至 ${model.displayName} 并改为「${targetLabel}」，当前图片已作为首帧`
      : `Switched to ${model.displayName} (${targetLabel}); current image is now the first frame`;
  } else if (targetMode === 'image-to-video' && media.imageCount >= 2) {
    incompatibilityNote = isZh
      ? `不支持${currentLabel}，仅支持单张首帧`
      : `${currentLabel} unsupported; supports a single first frame`;
    toastMessage = isZh
      ? `已切换至 ${model.displayName} 并改为「${targetLabel}」，首张图片已作为首帧`
      : `Switched to ${model.displayName} (${targetLabel}); first image assigned as first frame`;
  } else if (targetMode === 'first-last-frame' && media.imageCount >= 2) {
    incompatibilityNote = isZh
      ? `不支持${currentLabel}，可将当前图片用作首尾帧`
      : `${currentLabel} unsupported; uses current images as first & last frames`;
    toastMessage = isZh
      ? `已切换至 ${model.displayName} 并改为「${targetLabel}」，已按顺序分配首尾帧`
      : `Switched to ${model.displayName} (${targetLabel}); images assigned in order`;
  } else if (targetMode === 'first-last-frame' && media.imageCount === 1) {
    incompatibilityNote = isZh
      ? `不支持${currentLabel}，当前图片作首帧（需补尾帧）`
      : `${currentLabel} unsupported; sets current image as first frame (add last frame)`;
    toastMessage = isZh
      ? `已切换至 ${model.displayName} 并改为「${targetLabel}」，当前图片已作为首帧`
      : `Switched to ${model.displayName} (${targetLabel}); current image set as first frame`;
  } else if (targetMode === 'text-to-video' && (media.imageCount > 0 || media.videoCount > 0)) {
    incompatibilityNote = isZh
      ? `不支持${currentLabel}，切为文生视频后将不使用当前素材`
      : `${currentLabel} unsupported; Text to Video ignores current media`;
    toastMessage = isZh
      ? `已切换至 ${model.displayName} 并改为「${targetLabel}」，当前素材不会参与生成`
      : `Switched to ${model.displayName} (${targetLabel}); connected media will not be used`;
  } else {
    incompatibilityNote = isZh
      ? `不支持${currentLabel}，需切换为${targetLabel}`
      : `${currentLabel} unsupported; requires ${targetLabel}`;
    toastMessage = isZh
      ? `已切换至 ${model.displayName} 并改为「${targetLabel}」`
      : `Switched to ${model.displayName} (${targetLabel})`;
  }

  return {
    compatible: false,
    currentMode,
    targetMode,
    modeChanged: targetMode !== currentMode,
    incompatibilityNote,
    switchActionLabel,
    toastMessage,
  };
}

export function buildModeSwitchAutoModelToast({
  nodeType,
  modeId,
  previousModelId,
  previousModel,
  nextModelId,
  nextProviderId,
  models,
  isZh,
}: {
  nodeType: NodeType;
  modeId: string;
  previousModelId?: string;
  previousModel?: ModelDescriptor;
  nextModelId?: string;
  nextProviderId?: string;
  models: readonly ModelDescriptor[];
  isZh: boolean;
}): string | undefined {
  if (nodeType !== 'image' && nodeType !== 'video' && nodeType !== 'audio') return undefined;
  if (!nextModelId || !previousModelId || nextModelId === previousModelId) return undefined;

  const normalizedMode =
    nodeType === 'video'
      ? normalizeVideoMode(modeId)
      : nodeType === 'image'
        ? normalizeImageMode(modeId)
        : normalizeAudioMode(modeId);
  const nextModel = findCurrentModelForNode(
    nodeType,
    { model: nextModelId, providerId: nextProviderId },
    models,
  );
  const prevName = previousModel?.displayName ?? previousModelId;
  const nextName = nextModel?.displayName ?? nextModelId;
  const modeLabel = getGenerationModeLabel(normalizedMode, isZh);

  if (previousModel && modelSupportsMode(previousModel, nodeType, normalizedMode)) {
    return isZh
      ? `已切换到「${modeLabel}」并匹配可用模型 ${nextName}`
      : `Switched to ${modeLabel} with ${nextName}`;
  }
  return isZh
    ? `「${prevName}」不支持${modeLabel}，已自动切换至 ${nextName}`
    : `"${prevName}" does not support ${modeLabel}; switched to ${nextName}`;
}

export function resolveNodeModeSwitchPatch({
  nodeType,
  nodeData,
  modeId,
  models,
  providers,
  accountStatus,
  defaultModels,
}: ResolveNodeModeSwitchInput): Partial<CanvasNodeData> {
  if (nodeType === 'audio') {
    const targetMode = normalizeAudioMode(modeId);
    const audioTrackKind: CanvasNodeData['audioTrackKind'] =
      targetMode === 'text-to-sfx'
        ? 'sfx'
        : targetMode === 'text-to-music'
          ? 'bgm'
          : 'voiceover';
    const patch: Partial<CanvasNodeData> = { mode: targetMode, audioTrackKind };

    const currentModel = findCurrentModelForNode('audio', nodeData, models);
    let targetModel =
      currentModel &&
      isModelReadyForCurrentAccount(currentModel, providers, accountStatus) &&
      modelSupportsMode(currentModel, 'audio', targetMode)
        ? currentModel
        : undefined;

    if (!targetModel) {
      const matching = models.filter(
        (m) => m.modality === 'audio' && modelSupportsMode(m, 'audio', targetMode),
      );
      const picked = selectMediaModel(
        matching,
        [...providers],
        accountStatus?.signedIn,
        'audio',
        defaultModels?.audio,
        targetMode,
      );
      patch.model = picked?.id;
      patch.providerId = picked?.providerId;
      targetModel = picked;
    }

    if (targetMode !== 'text-to-speech' || !targetModel) {
      patch.voiceId = undefined;
      patch.speakerVoice = undefined;
    } else {
      Object.assign(
        patch,
        reconcileNodeParamsForModel('audio', { ...nodeData, ...patch }, targetModel),
      );
    }

    return patch;
  }

  if (nodeType === 'image' || nodeType === 'video') {
    const modality = nodeType;
    const targetMode =
      nodeType === 'image' ? normalizeImageMode(modeId) : normalizeVideoMode(modeId);
    const patch: Partial<CanvasNodeData> = { mode: targetMode };

    const currentModel = findCurrentModelForNode(modality, nodeData, models);
    const modalityModels = models.filter((m) => m.modality === modality);
    const atlasHasKey = hasAtlasCloudApiKey(providers);
    const odEnabled = Boolean(
      accountStatus?.signedIn &&
        providers.some((p) => p.kind === 'opendesign-account' && p.enabled),
    );
    const preferOpenDesign =
      odEnabled && (!atlasHasKey || currentModel?.providerKind === 'opendesign-account');

    let targetModel =
      currentModel &&
      isModelReadyForCurrentAccount(currentModel, providers, accountStatus) &&
      modelSupportsMode(currentModel, modality, targetMode)
        ? currentModel
        : undefined;

    if (!targetModel) {
      let picked: ModelDescriptor | undefined;
      if (preferOpenDesign) {
        picked = pickPreferredOpenDesignModel(
          modality,
          modalityModels.filter((m) => m.providerKind === 'opendesign-account'),
          {
            mode: targetMode,
            preferredModelId: defaultModels?.[modality],
          },
        );
      }
      if (!picked) {
        const modeMatching = modalityModels.filter((m) =>
          modelSupportsMode(m, modality, targetMode),
        );
        picked = selectMediaModel(
          modeMatching,
          [...providers],
          accountStatus?.signedIn,
          modality,
          defaultModels?.[modality],
          targetMode,
        );
      }

      if (picked) {
        patch.model = picked.id;
        patch.providerId = picked.providerId;
        targetModel = picked;
      } else {
        const fallbackId =
          nodeType === 'video'
            ? VIDEO_FALLBACK_MODEL_BY_MODE[targetMode]
            : IMAGE_FALLBACK_MODEL_BY_MODE[targetMode];
        if (fallbackId) {
          patch.model = fallbackId;
          patch.providerId = 'atlascloud';
          targetModel = modalityModels.find((m) => m.id === fallbackId);
        }
      }
    }

    if (targetModel) {
      Object.assign(
        patch,
        reconcileNodeParamsForModel(nodeType, { ...nodeData, ...patch }, targetModel),
      );
      if (nodeType === 'video') {
        const audioCap = getModelPresentation(targetModel).audioCapability;
        if (audioCap === 'always-on') {
          patch.generateAudio = true;
        } else if (audioCap === 'unsupported') {
          patch.generateAudio = false;
        }
      }
    }

    return patch;
  }

  return { mode: modeId };
}
