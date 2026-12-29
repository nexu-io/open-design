import { BRAND } from './brand.ts';
import { canvasPortMode, getNodeOutputPorts } from './canvas-ports.ts';
import { hasAnySelectedPreset } from './node-presets.ts';
import { getFrameReferenceConflictModel, isModelAvailable, matchOpenDesignModel, modelMatchesMediaMode } from './model-capabilities.ts';
import { isSeedanceModel } from './compatible-provider.ts';
import { atlasUpscalerForNode, findCuratedModel, resolveModelAlias, validUpscaleSpec } from './model-presets.ts';
import {
  collectCanvasMediaRefs, isWorkflowSource,
  isLocalRelativeMediaPath,
  mediaBaseName,
  mediaHealthKey,
  type ConsumedMediaRef,
  type MediaHealthMap,
  type MediaInputDiagnostic,
  type MediaInputInvalidReason,
  type MediaInputKind,
} from './media-refs.ts';
import type { AssetRef, AssetRole, CanvasDocument, CanvasNode, CanvasNodeData, ModelDescriptor, NodeType, StoryEntity } from './types.ts';

export {
  collectCanvasMediaRefs, isWorkflowSource,
  isLocalRelativeMediaPath,
  mediaHealthKey,
  type ConsumedMediaRef,
  type MediaHealthMap,
  type MediaInputDiagnostic,
  type MediaInputInvalidReason,
  type MediaInputKind,
};

export type NormalizedImageMode = 'text-to-image' | 'image-to-image' | 'upscale';

export type NormalizedVideoMode =
  | 'text-to-video'
  | 'image-to-video'
  | 'first-last-frame'
  | 'reference-to-video'
  | 'video-extend'
  | 'video-to-video'
  | 'upscale'
  | 'lipsync';

export type NormalizedAudioMode =
  | 'text-to-speech'
  | 'text-to-sfx'
  | 'text-to-music';

export type NodeValidationLocale =
  | 'zh-CN'
  | 'en-US'
  | 'ja-JP'
  | 'ko-KR'
  | 'de-DE'
  | 'es-ES'
  | 'fr-FR'
  | 'it-IT'
  | 'pt-BR'
  | 'ru-RU'
  | 'tr-TR';

export type NodeValidationReasonCode =
  | 'text_missing_input'
  | 'script_missing_input'
  | 'director_missing_input'
  | 'image_t2i_missing_prompt'
  | 'image_reference_model_conflict'
  | 'image_i2i_missing_source'
  | 'image_upscale_missing_source'
  | 'upscale_invalid_spec'
  | 'video_t2v_missing_prompt'
  | 'video_i2v_missing_first_frame'
  | 'video_frame_reference_conflict'
  | 'video_flf_missing_frames'
  | 'video_flf_missing_first_frame'
  | 'video_flf_missing_last_frame'
  | 'video_ref_missing_image'
  | 'video_extend_missing_video'
  | 'video_upscale_missing_video'
  | 'video_v2v_missing_video'
  | 'video_lipsync_missing_video_and_audio'
  | 'video_lipsync_missing_video'
  | 'video_lipsync_missing_audio'
  | 'video_lipsync_input_conflict'
  | 'video_lipsync_model_conflict'
  | 'audio_tts_missing_text'
  | 'audio_sfx_missing_prompt'
  | 'audio_bgm_missing_prompt'
  | 'editor_missing_media'
  | 'media_input_cross_project'
  | 'media_input_missing'
  | 'media_input_empty'
  | 'media_input_corrupt';

export interface NodeValidationIssue {
  code: NodeValidationReasonCode;
  message: string;
  nodeId: string;
  nodeType: NodeType;
  mode?: string;
}

export class NodeValidationError extends Error {
  readonly statusCode = 400;
  readonly code?: NodeValidationReasonCode;

  constructor(message: string, code?: NodeValidationReasonCode) {
    super(message);
    this.name = 'NodeValidationError';
    this.code = code;
  }
}

export interface ResolvedNodeValidationInput {
  deferImageModelCheck?: boolean;
  node: CanvasNode;
  models?: readonly ModelDescriptor[];
  videoMode?: NormalizedVideoMode;
  combinedPrompt: string;
  directImageCount: number;
  hasDirectFirstFrame: boolean;
  hasDirectLastFrame: boolean;
  hasExtraReference?: boolean;
  directVideoCount: number;
  directAudioCount: number;
}

const VALIDATION_MESSAGES: Record<
  NodeValidationReasonCode,
  { zh: string; en: string }
> = {
  text_missing_input: {
    zh: '文本节点缺少有效输入，请先填写正文/提示词、选择预设或连接有内容的上游节点。',
    en: 'Text node is missing valid input. Enter text/prompt, choose a preset, or connect an upstream node with content.',
  },
  script_missing_input: {
    zh: '剧本节点缺少有效输入，请先填写故事创意/提示词或连接有内容的上游节点。',
    en: 'Script node is missing valid input. Enter a story prompt or connect an upstream text node.',
  },
  director_missing_input: {
    zh: '导演节点缺少有效输入，请先填写剧情创意/提示词或连接有内容的上游节点。',
    en: 'Director node is missing valid input. Enter a story prompt or connect an upstream text node.',
  },
  image_t2i_missing_prompt: {
    zh: '文生图模式缺少有效提示词，请输入画面描述或连接上游文本节点。',
    en: 'Text-to-image requires a prompt or an upstream text node.',
  },
  image_reference_model_conflict: {
    zh: '当前模型只支持文生图。请改用支持图生图的模型，或移除参考图。',
    en: 'This model only accepts text. Choose an image editing model or remove the reference image.',
  },
  image_i2i_missing_source: {
    zh: '图生图需要连接上游图片节点或上传原图。',
    en: 'Image-to-image requires an upstream image node or an uploaded source image.',
  },
  image_upscale_missing_source: {
    zh: '图片高清放大需要连接上游图片节点或上传原图。',
    en: 'Image upscale requires an upstream image node or an uploaded source image.',
  },
  upscale_invalid_spec: {
    zh: '高清放大不支持当前规格，请重新选择放大倍率或输出分辨率。',
    en: 'Unsupported upscale setting. Select a supported scale or output resolution.',
  },
  video_t2v_missing_prompt: {
    zh: '文生视频模式缺少有效提示词，请输入画面描述或连接上游文本节点。',
    en: 'Text-to-video requires a prompt or an upstream text node.',
  },
  video_i2v_missing_first_frame: {
    zh: '首帧生视频需要连接上游图片节点或上传首帧图片。',
    en: 'Image-to-video requires an upstream image node or an uploaded first-frame image.',
  },
  video_frame_reference_conflict: {
    zh: '图生视频不支持首帧或尾帧与参考图混用。请移除多余参考图、关闭角色一致性参考，或切换到多参考图模式（如 Magi-2 的全能参考）。',
    en: 'cannot mix first or last frames with reference images. Remove extra images, disable character references, or use reference-to-video (e.g. Magi-2).',
  },
  video_flf_missing_frames: {
    zh: '首尾帧模式需要提供首帧和尾帧图片，请连接上游图片节点或上传首尾帧。',
    en: 'First-last-frame mode requires both first and last frame images.',
  },
  video_flf_missing_first_frame: {
    zh: '首尾帧模式缺少首帧图片，请补充连接或上传首帧图片。',
    en: 'First-last-frame mode is missing the first frame image.',
  },
  video_flf_missing_last_frame: {
    zh: '首尾帧模式缺少尾帧图片，请提供首帧和尾帧两张图片。',
    en: 'First-last-frame mode is missing the last frame image. Provide both first and last frames.',
  },
  video_ref_missing_image: {
    zh: '全能参考视频模式需要连接上游图片节点或上传参考图。',
    en: 'Reference-to-video requires an upstream image node or an uploaded reference image.',
  },
  video_extend_missing_video: {
    zh: '视频续写模式需要连接上游视频节点或上传源视频。',
    en: 'Video extend requires an upstream video node or an uploaded source video.',
  },
  video_upscale_missing_video: {
    zh: '视频超分模式需要连接上游视频节点或上传源视频。',
    en: 'Video upscale requires an upstream video node or an uploaded source video.',
  },
  video_v2v_missing_video: {
    zh: '视频重绘模式需要连接上游视频节点或上传源视频。',
    en: 'Video-to-video requires an upstream video node or an uploaded source video.',
  },
  video_lipsync_missing_video_and_audio: {
    zh: 'Lip-Sync 模式需要上游同时连接视频片段与音频/配音节点。',
    en: 'Lip-Sync requires both a source video and an audio track.',
  },
  video_lipsync_missing_video: {
    zh: 'Lip-Sync 模式缺少源视频，请连接上游视频节点或上传视频。',
    en: 'Lip-Sync is missing a source video.',
  },
  video_lipsync_missing_audio: {
    zh: 'Lip-Sync 模式缺少音频，请连接上游音频/配音节点或上传音频。',
    en: 'Lip-Sync is missing an audio track.',
  },
  video_lipsync_input_conflict: {
    zh: '唇形同步有多路输入。请断开多余连线或移除多余素材，只保留一个视频和一条配音。',
    en: 'Lip-Sync has multiple inputs. Disconnect extra sources or remove extra assets to keep one video and one audio track.',
  },
  video_lipsync_model_conflict: {
    zh: '当前模型与唇形同步模式不匹配。请选择支持唇形同步的模型，避免丢失配音。',
    en: 'The selected model conflicts with Lip-Sync mode. Choose a Lip-Sync model to keep the audio track.',
  },
  audio_tts_missing_text: {
    zh: '配音模式缺少有效台词，请输入台词/提示词或连接上游文本节点。',
    en: 'Text-to-speech requires dialogue text, a prompt, or an upstream text node.',
  },
  audio_sfx_missing_prompt: {
    zh: '音效生成模式缺少有效描述，请输入音效提示词或连接上游文本节点。',
    en: 'SFX mode requires a sound effect prompt or an upstream text node.',
  },
  audio_bgm_missing_prompt: {
    zh: '背景音乐模式缺少有效描述，请输入音乐提示词或连接上游文本节点。',
    en: 'Music/BGM mode requires a music prompt or an upstream text node.',
  },
  editor_missing_media: {
    zh: '剪辑器节点缺少上游视频或图片片段。',
    en: 'Editor node requires at least one upstream video or image clip.',
  },
  media_input_cross_project: {
    zh: `这个工具只能使用当前项目的素材。请在 ${BRAND.displayName} 中将跨项目引用的素材复制到当前项目，改用副本后重试。`,
    en: `This tool cannot use media from another project. In ${BRAND.displayName}, copy the media into the current project, select the copy and try again.`,
  },
  media_input_missing: {
    zh: '上游输入素材文件不存在或已被移走，请重新上传或替换有效素材后重试。',
    en: 'An upstream input media file is missing on disk. Re-upload or replace it before running.',
  },
  media_input_empty: {
    zh: '上游输入素材为空文件（0 字节），请替换为有效素材后重试。',
    en: 'An upstream input media file is empty (0 bytes). Replace it with a valid file before running.',
  },
  media_input_corrupt: {
    zh: '上游输入素材已损坏或无法解码，请替换为有效素材后重试。',
    en: 'An upstream input media file is corrupted or unreadable. Replace it with a valid file before running.',
  },
};

export function formatMediaInputDiagnostics(
  diagnostics: readonly MediaInputDiagnostic[],
  locale: NodeValidationLocale = 'zh-CN',
): {
  code: 'media_input_cross_project' | 'media_input_missing' | 'media_input_empty' | 'media_input_corrupt';
  message: string;
} {
  if (diagnostics.some(item => item.reason === 'cross_project')) {
    const code = 'media_input_cross_project';
    const { zh, en } = VALIDATION_MESSAGES[code];
    return { code, message: zh + ' ' + en };
  }
  const kindLabelZh: Record<MediaInputKind, string> = {
    image: '图片',
    video: '视频',
    audio: '音频',
  };
  const kindLabelEn: Record<MediaInputKind, string> = {
    image: 'image',
    video: 'video',
    audio: 'audio',
  };

  const hasCorrupt = diagnostics.some(
    (d) => d.reason === 'corrupt' || d.reason === 'wrong_kind' || d.reason === 'unreadable',
  );
  const hasEmpty = diagnostics.some((d) => d.reason === 'empty');
  const code: 'media_input_missing' | 'media_input_empty' | 'media_input_corrupt' =
    diagnostics.length === 1
      ? diagnostics[0].reason === 'empty'
        ? 'media_input_empty'
        : diagnostics[0].reason === 'missing'
          ? 'media_input_missing'
          : 'media_input_corrupt'
      : hasCorrupt
        ? 'media_input_corrupt'
        : hasEmpty
          ? 'media_input_empty'
          : 'media_input_missing';

  if (diagnostics.length === 0) {
    return { code, message: validationMessage(code, locale) };
  }

  if (diagnostics.length === 1) {
    const diag = diagnostics[0];
    const label = diag.name?.trim() || mediaBaseName(diag.relativePath) || diag.relativePath;
    if (locale !== 'zh-CN') {
      const kindEn = kindLabelEn[diag.kind];
      const fileWord = diag.kind === 'audio' ? 'audio file' : kindEn;
      switch (diag.reason) {
        case 'empty':
          return {
            code,
            message: `Input ${kindEn} "${label}" is empty (0 bytes). Replace it with a valid ${fileWord} before running.`,
          };
        case 'missing':
          return {
            code,
            message: `Input ${kindEn} "${label}" is missing on disk. Re-upload or replace it with a valid ${fileWord} before running.`,
          };
        case 'wrong_kind':
          return {
            code,
            message: `Input ${kindEn} "${label}" is not a valid ${fileWord}. Replace it with a valid ${fileWord} before running.`,
          };
        case 'corrupt':
        case 'unreadable':
          return {
            code,
            message: `Input ${kindEn} "${label}" is corrupted or undecodable. Replace it with a valid ${fileWord} before running.`,
          };
      }
    }
    const kindZh = kindLabelZh[diag.kind];
    switch (diag.reason) {
      case 'empty':
        return {
          code,
          message: `输入${kindZh}「${label}」为空文件（0 字节），无法用于当前节点，请替换为有效${kindZh}后重试。`,
        };
      case 'missing':
        return {
          code,
          message:
            diag.kind === 'image'
              ? `输入图片「${label}」原图文件不存在或已被移走，请重新上传或替换为有效图片后重试。`
              : `输入${kindZh}「${label}」文件不存在或已被移走，请重新上传或替换为有效${kindZh}后重试。`,
        };
      case 'wrong_kind':
        return {
          code,
          message: `输入${kindZh}「${label}」不是有效的${kindZh}文件（无法解码对应媒体流），请替换为有效${kindZh}后重试。`,
        };
      case 'corrupt':
      case 'unreadable':
        return {
          code,
          message: `输入${kindZh}「${label}」已损坏或无法解码，无法用于当前节点，请替换为有效${kindZh}后重试。`,
        };
    }
  }

  const parts = diagnostics.map((diag) => {
    const label = diag.name?.trim() || mediaBaseName(diag.relativePath) || diag.relativePath;
    if (locale !== 'zh-CN') {
      const reasonText =
        diag.reason === 'empty'
          ? 'empty 0 bytes'
          : diag.reason === 'missing'
            ? 'missing'
            : diag.reason === 'wrong_kind'
              ? `not a valid ${kindLabelEn[diag.kind]}`
              : 'corrupted/undecodable';
      return `${kindLabelEn[diag.kind]} "${label}" (${reasonText})`;
    }
    const reasonText =
      diag.reason === 'empty'
        ? '空文件 0 字节'
        : diag.reason === 'missing'
          ? '文件不存在'
          : diag.reason === 'wrong_kind'
            ? `非有效${kindLabelZh[diag.kind]}`
            : '已损坏或无法解码';
    return `${kindLabelZh[diag.kind]}「${label}」（${reasonText}）`;
  });

  return {
    code,
    message:
      locale !== 'zh-CN'
        ? `Invalid input media — replace before running: ${parts.join(', ')}.`
        : `以下输入素材无效，请先替换后再运行：${parts.join('、')}。`,
  };
}

function validationMessage(
  code: NodeValidationReasonCode,
  locale: NodeValidationLocale,
): string {
  const entry = VALIDATION_MESSAGES[code];
  return locale !== 'zh-CN' ? entry.en : entry.zh;
}

export function imageReferenceModelError(
  model: ModelDescriptor,
  mode?: string,
  locale: NodeValidationLocale = 'zh-CN',
): string | undefined {
  if (model.modality === 'image' && normalizeImageMode(mode, model.id) !== 'upscale' &&
      model.supportedModes?.length === 1 && model.supportedModes[0] === 'text-to-image' &&
      !model.supportsReferenceImages) {
    return validationMessage('image_reference_model_conflict', locale);
  }
}

export function videoFrameReferenceError(
  modelId?: string,
  model?: ModelDescriptor,
  locale: NodeValidationLocale = 'zh-CN',
): string | undefined {
  const name = getFrameReferenceConflictModel(resolveModelAlias(modelId ?? ''), model);
  if (name) return `${name} ${validationMessage('video_frame_reference_conflict', locale)}`;
}

function parseExplicitImageMode(mode?: string): NormalizedImageMode | undefined {
  const modeLower = (mode ?? '').trim().toLowerCase();
  if (!modeLower) return undefined;
  if (
    modeLower === 'upscale' ||
    modeLower === 'image-upscale' ||
    modeLower === 'image_upscale'
  ) {
    return 'upscale';
  }
  if (
    modeLower === 'image-to-image' ||
    modeLower === 'image_to_image' ||
    modeLower === 'edit' ||
    modeLower === 'multi_ref_i2i' ||
    modeLower === 'i2i' ||
    modeLower === 'inpaint'
  ) {
    return 'image-to-image';
  }
  if (
    modeLower === 'text-to-image' ||
    modeLower === 'text_to_image' ||
    modeLower === 't2i'
  ) {
    return 'text-to-image';
  }
  return undefined;
}

export function normalizeImageMode(
  mode?: string,
  model?: string,
): NormalizedImageMode {
  const explicitMode = parseExplicitImageMode(mode);
  const modelLower = resolveModelAlias(model ?? '').toLowerCase();

  // Specialized image models cannot be downgraded to text-to-image by a stale default mode.
  if (modelLower.includes('upscal')) {
    return explicitMode === 'image-to-image' ? 'image-to-image' : 'upscale';
  }
  if (
    /\/edit(?:$|[-_/])/.test(modelLower) ||
    modelLower.includes('image-to-image') ||
    modelLower.includes('image_to_image')
  ) {
    return explicitMode === 'upscale' ? 'upscale' : 'image-to-image';
  }

  return explicitMode ?? 'text-to-image';
}

function parseExplicitVideoMode(mode?: string): NormalizedVideoMode | undefined {
  const modeLower = (mode ?? '').trim().toLowerCase();
  if (!modeLower) return undefined;
  if (
    modeLower === 'lipsync' ||
    modeLower === 'lip-sync' ||
    modeLower === 'lip_sync'
  ) {
    return 'lipsync';
  }
  if (
    modeLower === 'upscale' ||
    modeLower === 'video-upscale' ||
    modeLower === 'video_upscale'
  ) {
    return 'upscale';
  }
  if (
    modeLower === 'extend' ||
    modeLower === 'video-extend' ||
    modeLower === 'video_extend'
  ) {
    return 'video-extend';
  }
  if (
    modeLower === 'video-to-video' ||
    modeLower === 'video_to_video' ||
    modeLower === 'v2v'
  ) {
    return 'video-to-video';
  }
  if (
    modeLower === 'first-last-frame' ||
    modeLower === 'first_last_frame' ||
    modeLower === 'first-last-frame-to-video' ||
    modeLower === 'first_last_frame_to_video' ||
    modeLower === 'flf'
  ) {
    return 'first-last-frame';
  }
  if (
    modeLower === 'reference-to-video' ||
    modeLower === 'reference_to_video' ||
    modeLower === 'ref2v'
  ) {
    return 'reference-to-video';
  }
  if (
    modeLower === 'image-to-video' ||
    modeLower === 'image_to_video' ||
    modeLower === 'i2v'
  ) {
    return 'image-to-video';
  }
  if (
    modeLower === 'text-to-video' ||
    modeLower === 'text_to_video' ||
    modeLower === 't2v'
  ) {
    return 'text-to-video';
  }
  return undefined;
}

export function normalizeVideoMode(
  mode?: string,
  model?: string,
  hasDirectImage?: boolean,
): NormalizedVideoMode {
  const explicitMode = parseExplicitVideoMode(mode);
  const resolvedModelId = resolveModelAlias(model ?? '');
  const modelLower = resolvedModelId.toLowerCase();
  const curated = resolvedModelId ? findCuratedModel(resolvedModelId) : undefined;
  const modelSupportsI2V =
    Boolean(curated?.supportedModes?.includes('image-to-video')) ||
    modelLower.includes('ref2va');

  // Unambiguous specialized models enforce their required mode even if node.data.mode holds a stale default.
  if (modelLower.includes('lipsync')) return 'lipsync';
  if (modelLower.includes('video-upscaler') || modelLower.includes('upscal')) {
    return 'upscale';
  }
  if (modelLower.includes('video-extend')) return 'video-extend';
  if (modelLower.includes('video-to-video')) return 'video-to-video';
  if (
    modelLower.includes('reference-to-video') ||
    modelLower.includes('ref2v')
  ) {
    return explicitMode === 'image-to-video' && modelSupportsI2V
      ? 'image-to-video'
      : 'reference-to-video';
  }
  if (modelLower.includes('first-last-frame')) {
    return explicitMode === 'image-to-video' && modelSupportsI2V
      ? 'image-to-video'
      : 'first-last-frame';
  }

  if (explicitMode) {
    // Default new video nodes start with mode='image-to-video'; if user picks a dedicated T2V model, honor T2V.
    if (explicitMode === 'image-to-video' && modelLower.includes('text-to-video')) {
      return 'text-to-video';
    }
    return explicitMode;
  }

  if (modelLower.includes('image-to-video')) return 'image-to-video';
  if (modelLower.includes('text-to-video')) return 'text-to-video';

  return hasDirectImage ? 'image-to-video' : 'text-to-video';
}

function parseExplicitAudioMode(mode?: string): NormalizedAudioMode | undefined {
  const modeLower = (mode ?? '').trim().toLowerCase();
  if (!modeLower) return undefined;
  if (
    modeLower === 'text-to-sfx' ||
    modeLower === 'text_to_sfx' ||
    modeLower === 'sfx' ||
    modeLower === 'text-to-sound-effects' ||
    modeLower === 'sound-effects'
  ) {
    return 'text-to-sfx';
  }
  if (
    modeLower === 'text-to-music' ||
    modeLower === 'text_to_music' ||
    modeLower === 'bgm' ||
    modeLower === 'music'
  ) {
    return 'text-to-music';
  }
  if (
    modeLower === 'text-to-speech' ||
    modeLower === 'text_to_speech' ||
    modeLower === 'tts' ||
    modeLower === 'voiceover'
  ) {
    return 'text-to-speech';
  }
  return undefined;
}

export function normalizeAudioMode(
  mode?: string,
  audioTrackKind?: CanvasNodeData['audioTrackKind'],
  model?: string,
): NormalizedAudioMode {
  const explicitMode = parseExplicitAudioMode(mode);
  const modelLower = resolveModelAlias(model ?? '').toLowerCase();

  if (modelLower.includes('sfx') || modelLower.includes('sound-effects')) {
    return 'text-to-sfx';
  }
  if (modelLower.includes('music')) {
    return 'text-to-music';
  }

  if (explicitMode) return explicitMode;

  if (audioTrackKind === 'sfx') return 'text-to-sfx';
  if (audioTrackKind === 'bgm') return 'text-to-music';
  if (audioTrackKind === 'voiceover') return 'text-to-speech';

  return 'text-to-speech';
}

function explicitAudioDialogue(data: CanvasNodeData): string | undefined {
  const { mode, audioTrackKind, model, dialogueText } = data;
  return dialogueText?.trim() && normalizeAudioMode(mode, audioTrackKind, model) === 'text-to-speech'
    ? dialogueText
    : undefined;
}

export function audioEditorPrompt(data: CanvasNodeData): string {
  return explicitAudioDialogue(data) ?? data.prompt ?? '';
}

export function applyNodeOverrides(
  node: CanvasNode,
  overrides?: Record<string, unknown>,
): CanvasNode {
  if (!overrides) return node;
  const definedPatch: Record<string, unknown> = {};
  let hasAny = false;
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) {
      definedPatch[key] = value;
      hasAny = true;
    }
  }
  if (!hasAny) return node;
  const data = { ...node.data, ...definedPatch };
  if (node.type === 'audio' && normalizeAudioMode(data.mode, data.audioTrackKind, data.model) === 'text-to-speech') {
    const voice = definedPatch.voiceId ?? definedPatch.speakerVoice;
    if (typeof voice === 'string') {
      data.voiceId = data.speakerVoice = voice.trim();
      data.voiceSource = voice.trim() ? 'selected' : 'unconfirmed';
      if (data.voiceId && data.previousVoice?.voiceId === data.voiceId) data.previousVoice = undefined;
    }
    if (typeof definedPatch.dialogueText === 'string' && definedPatch.prompt === undefined) {
      data.prompt = definedPatch.dialogueText;
    } else if (typeof definedPatch.prompt === 'string' && definedPatch.dialogueText === undefined && data.dialogueText?.trim()) {
      data.dialogueText = definedPatch.prompt;
    }
  }
  return { ...node, data };
}

export function resolveFirstLastFrameEntries<
  T extends { key: string; role?: AssetRole; targetHandle?: string },
>(entries: readonly T[]): { firstFrame?: T; lastFrame?: T } {
  if (entries.length === 0) return {};

  const handleFirst = entries.find((entry) => entry.targetHandle === 'first_frame');
  const handleLast = entries.find((entry) => entry.targetHandle === 'last_frame');

  // Only legacy handles (absent or 'in') and local inputAssets (no handle) participate in
  // implicit first/last frame fallback; semantic 'ref_image' and unknown handles never do.
  const legacyEntries = entries.filter(
    (entry) => !entry.targetHandle || entry.targetHandle === 'in',
  );

  const dedupeByKey = (list: readonly T[]): T[] => {
    const out: T[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      if (!seen.has(item.key)) {
        seen.add(item.key);
        out.push(item);
      }
    }
    return out;
  };

  const uniqueLegacy = dedupeByKey(legacyEntries);

  const explicitRoleEnd = legacyEntries.find((entry) => entry.role === 'end_frame');
  const explicitRoleFirst = uniqueLegacy.find((entry) => entry.role === 'first_frame');

  const endBoundaryKey = (handleLast ?? explicitRoleEnd)?.key;
  const firstFrame =
    handleFirst ??
    explicitRoleFirst ??
    uniqueLegacy.find((entry) => entry.key !== endBoundaryKey);

  const roleEndAfterFirst = legacyEntries.find(
    (entry) =>
      entry.role === 'end_frame' &&
      entry !== firstFrame &&
      (entry.key !== firstFrame?.key || firstFrame?.role === 'first_frame'),
  );

  const lastFrame =
    handleLast ??
    roleEndAfterFirst ??
    (firstFrame
      ? uniqueLegacy.find((entry) => entry.key !== firstFrame.key)
      : undefined);

  return { firstFrame, lastFrame };
}

export function validateResolvedNodeInputs(
  input: ResolvedNodeValidationInput,
  locale: NodeValidationLocale = 'zh-CN',
): NodeValidationIssue | null {
  const { node } = input;
  const trimmedPrompt = input.combinedPrompt.trim();

  const makeIssue = (
    code: NodeValidationReasonCode,
    mode?: string,
  ): NodeValidationIssue => ({
    code,
    message: validationMessage(code, locale),
    nodeId: node.id,
    nodeType: node.type,
    ...(mode ? { mode } : {}),
  });

  const upscaler = atlasUpscalerForNode(node.type, node.data, input.models);
  if (upscaler && !validUpscaleSpec(upscaler, node.data.resolution, node.data.outscale)) {
    return makeIssue('upscale_invalid_spec', 'upscale');
  }

  switch (node.type) {
    case 'text': {
      if (!trimmedPrompt) {
        return makeIssue('text_missing_input');
      }
      return null;
    }
    case 'script': {
      const modeLower = (node.data.mode ?? '').trim().toLowerCase();
      if (modeLower === 'manual' && (node.data.scriptShots?.length ?? 0) > 0) {
        return null;
      }
      if (!trimmedPrompt) {
        return makeIssue('script_missing_input', modeLower || undefined);
      }
      return null;
    }
    case 'director': {
      if (!trimmedPrompt) {
        return makeIssue('director_missing_input');
      }
      return null;
    }
    case 'image': {
      const imageMode = normalizeImageMode(node.data.mode, node.data.model);
      if (!input.deferImageModelCheck && input.directImageCount > 0 && imageMode !== 'upscale' && node.data.model) {
        const resolved = resolveModelAlias(node.data.model);
        const current = input.models?.find(m => m.modality === 'image' && (m.id === node.data.model || m.id === resolved) &&
          (!node.data.providerId || m.providerId === node.data.providerId));
        // Legacy canvases can pin an unconfigured Atlas preset that routes to an account model.
        const mapped = input.models && !isModelAvailable(current) && (!node.data.providerId || node.data.providerId === 'atlascloud')
          ? matchOpenDesignModel(node.data.model, resolved, 'image',
              input.models.filter(m => m.providerKind === 'opendesign-account'), { mode: imageMode })
          : undefined;
        const model = mapped ?? current ?? findCuratedModel(resolved);
        if (model && (mapped || !node.data.providerId || model.providerId === node.data.providerId) &&
            imageReferenceModelError(model, imageMode, locale)) {
          return makeIssue('image_reference_model_conflict', imageMode);
        }
      }
      if (imageMode === 'text-to-image') {
        if (!trimmedPrompt) {
          return makeIssue('image_t2i_missing_prompt', imageMode);
        }
        return null;
      }
      if (imageMode === 'image-to-image') {
        if (input.directImageCount < 1) {
          return makeIssue('image_i2i_missing_source', imageMode);
        }
        return null;
      }
      if (imageMode === 'upscale') {
        if (input.directImageCount < 1) {
          return makeIssue('image_upscale_missing_source', imageMode);
        }
        return null;
      }
      return null;
    }
    case 'video': {
      const videoMode = input.videoMode ?? normalizeVideoMode(
        node.data.mode,
        node.data.model,
        input.directImageCount > 0,
      );
      if (videoMode === 'text-to-video') {
        if (!trimmedPrompt) {
          return makeIssue('video_t2v_missing_prompt', videoMode);
        }
        return null;
      }
      if (
        (videoMode === 'image-to-video' || videoMode === 'first-last-frame') &&
        input.hasDirectFirstFrame && input.hasExtraReference
      ) {
        const message = videoFrameReferenceError(node.data.model, undefined, locale);
        if (message) return { ...makeIssue('video_frame_reference_conflict', videoMode), message };
      }
      if (videoMode === 'image-to-video') {
        if (!input.hasDirectFirstFrame) {
          return makeIssue('video_i2v_missing_first_frame', videoMode);
        }
        return null;
      }
      if (videoMode === 'first-last-frame') {
        if (!input.hasDirectFirstFrame && !input.hasDirectLastFrame) {
          return makeIssue('video_flf_missing_frames', videoMode);
        }
        if (!input.hasDirectFirstFrame) {
          return makeIssue('video_flf_missing_first_frame', videoMode);
        }
        if (!input.hasDirectLastFrame) {
          return makeIssue('video_flf_missing_last_frame', videoMode);
        }
        return null;
      }
      if (videoMode === 'reference-to-video') {
        if (input.directImageCount < 1) {
          return makeIssue('video_ref_missing_image', videoMode);
        }
        return null;
      }
      if (videoMode === 'video-extend') {
        if (input.directVideoCount < 1) {
          return makeIssue('video_extend_missing_video', videoMode);
        }
        return null;
      }
      if (videoMode === 'upscale') {
        if (input.directVideoCount < 1) {
          return makeIssue('video_upscale_missing_video', videoMode);
        }
        return null;
      }
      if (videoMode === 'video-to-video') {
        if (input.directVideoCount < 1) {
          return makeIssue('video_v2v_missing_video', videoMode);
        }
        return null;
      }
      if (videoMode === 'lipsync') {
        if (input.directVideoCount > 1 || input.directAudioCount > 1) {
          return makeIssue('video_lipsync_input_conflict', videoMode);
        }
        if (input.directVideoCount < 1 && input.directAudioCount < 1) {
          return makeIssue('video_lipsync_missing_video_and_audio', videoMode);
        }
        if (input.directVideoCount < 1) {
          return makeIssue('video_lipsync_missing_video', videoMode);
        }
        if (input.directAudioCount < 1) {
          return makeIssue('video_lipsync_missing_audio', videoMode);
        }
        return null;
      }
      return null;
    }
    case 'audio': {
      const audioMode = normalizeAudioMode(
        node.data.mode,
        node.data.audioTrackKind,
        node.data.model,
      );
      if (audioMode === 'text-to-speech') {
        const dialogueText = (node.data.dialogueText ?? '').trim();
        if (!dialogueText && !trimmedPrompt) {
          return makeIssue('audio_tts_missing_text', audioMode);
        }
        return null;
      }
      if (audioMode === 'text-to-sfx') {
        if (!trimmedPrompt) {
          return makeIssue('audio_sfx_missing_prompt', audioMode);
        }
        return null;
      }
      if (audioMode === 'text-to-music') {
        if (!trimmedPrompt) {
          return makeIssue('audio_bgm_missing_prompt', audioMode);
        }
        return null;
      }
      return null;
    }
    case 'editor': {
      if (input.directVideoCount < 1 && input.directImageCount < 1) {
        return makeIssue('editor_missing_media');
      }
      return null;
    }
    case 'stage3d':
      return null;
  }
}

function hasAnyVisualPreset(node: CanvasNode): boolean {
  return hasAnySelectedPreset(node.data.presets);
}

function hasConsistencyPrompt(
  canvas: CanvasDocument | undefined,
  node: CanvasNode,
  entities?: readonly StoryEntity[],
): boolean {
  const lock = canvas?.consistencyLock;
  if (!lock?.locked || (node.type !== 'image' && node.type !== 'video')) {
    return false;
  }
  if (lock.stylePrompt?.trim() || lock.styleId || lock.paletteId) {
    return true;
  }
  const characterIds = lock.characterIds ?? [];
  if (characterIds.length === 0) return false;
  if (!entities) return true;
  const entityById = new Map(entities.map((entity) => [entity.id, entity]));
  return characterIds.some((charId) => {
    const entity = entityById.get(charId);
    if (entity) return Boolean(entity.visualPrompt?.trim());
    // Non-entity IDs may reference a MaterialPreset character snippet.
    return true;
  });
}

export function getOrderedIncomingEntries(
  canvas: CanvasDocument | undefined,
  nodeId: string,
): Array<{ edge: CanvasDocument['edges'][number]; source: CanvasNode }> {
  if (!canvas) return [];
  const byId = new Map(canvas.nodes.map((n) => [n.id, n]));
  return canvas.edges
    .filter((edge) => edge.target === nodeId)
    .map((edge) => ({ edge, source: byId.get(edge.source) }))
    .filter(
      (entry): entry is { edge: CanvasDocument['edges'][number]; source: CanvasNode } =>
        Boolean(entry.source),
    )
    .sort((a, b) => {
      const dy = a.source.position.y - b.source.position.y;
      if (Math.abs(dy) > 20) return dy;
      const dx = a.source.position.x - b.source.position.x;
      if (dx !== 0) return dx;
      return a.edge.id.localeCompare(b.edge.id);
    });
}

export function upstreamTextParts(
  entries: readonly { source: CanvasNode }[],
  planned?: ReadonlySet<string>,
): string[] {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const { source } of entries) {
    if (source.type !== 'text' && source.type !== 'script' && source.type !== 'director') continue;
    if (seen.has(source.id)) continue;
    seen.add(source.id);
    const text = source.data.outputText?.trim() || source.data.prompt?.trim();
    if (text) parts.push(text);
    else if (planned?.has(source.id)) parts.push(`__planned_text__:${source.id}`);
  }
  return parts;
}

export function audioGenerationPrompt(node: CanvasNode, canvas?: CanvasDocument, combinedPrompt?: string): string {
  const dialogue = explicitAudioDialogue(node.data);
  if (dialogue) return dialogue.trim();
  if (combinedPrompt !== undefined) return combinedPrompt;
  const upstream = upstreamTextParts(getOrderedIncomingEntries(canvas, node.id));
  return [node.data.prompt?.trim(), ...upstream].filter(Boolean).join('\n\n');
}

function assetEntryKey(ref: AssetRef): string {
  return ref.relativePath?.trim() || '';
}

function isFramePort(handle?: string | null): boolean {
  return handle === 'first_frame' || handle === 'last_frame';
}

export function connectedImageAssets(source: CanvasNode, targetType: NodeType, handle?: string): AssetRef[] | undefined {
  const { outputAssets, inputAssets, stage3d } = source.data;
  if (source.type === 'image') {
    if (outputAssets?.length) return outputAssets;
    const inputs = inputAssets ?? [];
    return targetType === 'video' && isFramePort(handle) ? inputs.filter(ref => ref.role !== 'reference') : inputs;
  }
  if (source.type !== 'stage3d' || (targetType !== 'video' && targetType !== 'image' && targetType !== 'editor')) return;
  if (outputAssets?.length) return outputAssets;
  if (targetType !== 'video') return;
  const cameras = stage3d?.cameras ?? [];
  const camera = cameras.find(pin => pin.id === stage3d?.activeCameraId) ?? cameras[0];
  if (camera?.lastCapturePath) {
    return [{ id: camera.id, kind: 'image', name: camera.label, relativePath: camera.lastCapturePath, createdAt: '' }];
  }
}

export function resolveCanvasVideoMode(canvas: CanvasDocument | undefined, node: CanvasNode, hasImage = false) {
  const { mode, model, inputAssets } = node.data;
  const seedance = isSeedanceModel(model ?? '');
  const expectsFrame = !hasImage && !parseExplicitVideoMode(mode) && (
    (seedance && inputAssets?.some(asset => asset.kind === 'image')) ||
    getOrderedIncomingEntries(canvas, node.id).some(({ source, edge }) =>
      isFramePort(edge.targetHandle) || (seedance && getNodeOutputPorts(source.type).some(port => port.channel === 'image')))
  );
  return normalizeVideoMode(mode, model, hasImage || expectsFrame);
}

export function lipsyncConflictIssue(node: CanvasNode, locale: NodeValidationLocale = 'zh-CN'): NodeValidationIssue {
  const code = 'video_lipsync_input_conflict';
  return { code, message: validationMessage(code, locale), nodeId: node.id, nodeType: node.type, mode: 'lipsync' };
}

export function lipsyncInputConflict(
  canvas: CanvasDocument | undefined,
  node: CanvasNode,
  locale: NodeValidationLocale = 'zh-CN',
  plannedUpstreamNodeIds?: ReadonlySet<string>,
): NodeValidationIssue | null {
  if (node.type !== 'video' || canvasPortMode(node) !== 'lipsync') return null;
  const counts = { video: 0, audio: 0 };
  for (const asset of node.data.inputAssets ?? []) {
    if (asset.kind === 'video' || asset.kind === 'audio') counts[asset.kind]++;
  }
  const sources = new Set(canvas?.edges.filter(edge => edge.target === node.id).map(edge => edge.source));
  for (const source of canvas?.nodes ?? []) {
    if (!sources.has(source.id)) continue;
    const kind = source.type === 'editor' ? 'video' : source.type;
    if (kind !== 'video' && kind !== 'audio') continue;
    if (plannedUpstreamNodeIds?.has(source.id)) {
      counts[kind]++;
      continue;
    }
    const { outputAssets, inputAssets } = source.data;
    const assets = outputAssets?.length ? outputAssets : inputAssets ?? [];
    counts[kind] += Math.max(1, assets.filter(asset => asset.kind === kind).length);
  }
  if (counts.video > 1 || counts.audio > 1) return lipsyncConflictIssue(node, locale);
  const model = node.data.model && findCuratedModel(node.data.model);
  if (normalizeVideoMode(node.data.mode, node.data.model) !== 'lipsync' ||
    (model && !modelMatchesMediaMode(model, 'video', 'lipsync'))) {
    const code = 'video_lipsync_model_conflict';
    return { code, message: validationMessage(code, locale), nodeId: node.id, nodeType: node.type, mode: 'lipsync' };
  }
  return null;
}

export function collectConsumedNodeMediaRefs(
  canvas: CanvasDocument | undefined,
  node: CanvasNode,
  options: {
    overrides?: Record<string, unknown>;
    plannedUpstreamNodeIds?: ReadonlySet<string>;
    entities?: readonly StoryEntity[];
  } = {},
): ConsumedMediaRef[] {
  const effectiveNode = applyNodeOverrides(node, options.overrides);
  if (
    effectiveNode.type !== 'image' &&
    effectiveNode.type !== 'video' &&
    effectiveNode.type !== 'editor'
  ) {
    return [];
  }

  const incomingEntries = getOrderedIncomingEntries(canvas, effectiveNode.id);
  const planned = options.plannedUpstreamNodeIds;
  const imageEntries: Array<{
    key: string;
    sourceProjectId?: string;
    label: string;
    role?: AssetRole;
    targetHandle?: string;
    planned?: boolean;
  }> = [];
  const videoEntries: Array<{ key: string; sourceProjectId?: string; label: string; planned?: boolean }> = [];
  const audioEntries: Array<{ key: string; sourceProjectId?: string; label: string; planned?: boolean }> = [];
  const seenVideoKeys = new Set<string>();
  const seenAudioKeys = new Set<string>();

  const refLabel = (ref: AssetRef) => ref.name?.trim() || mediaBaseName(ref.relativePath);

  for (const { edge, source: up } of incomingEntries) {
    if (!up?.data) continue;
    const targetHandle = edge.targetHandle?.trim() || undefined;
    const willRunUpstream = Boolean(planned?.has(up.id));
    const imageAssets = connectedImageAssets(up, effectiveNode.type, targetHandle);
    if (imageAssets) {
      if (willRunUpstream) {
        imageEntries.push({
          key: `__planned_image__:${up.id}`,
          label: up.data.label || up.id,
          targetHandle,
          planned: true,
        });
      } else {
        for (const ref of imageAssets) {
          if (ref.kind !== 'image' || !assetEntryKey(ref)) continue;
          imageEntries.push({
            key: assetEntryKey(ref),
            sourceProjectId: ref.sourceProjectId, label: refLabel(ref),
            role: ref.role,
            targetHandle,
          });
        }
      }
    }
    if (up.type === 'video' || up.type === 'editor') {
      if (willRunUpstream) {
        const key = `__planned_video__:${up.id}`;
        if (!seenVideoKeys.has(key)) {
          seenVideoKeys.add(key);
          videoEntries.push({ key, label: up.data.label || up.id, planned: true });
        }
      } else {
        const refs = (
          up.data.outputAssets?.length
            ? up.data.outputAssets
            : up.data.inputAssets ?? []
        ).filter((r) => r.kind === 'video' && Boolean(assetEntryKey(r)));
        for (const ref of refs) {
          const key = `${up.id}:${ref.id}:${ref.relativePath}`;
          if (!seenVideoKeys.has(key)) {
            seenVideoKeys.add(key);
            videoEntries.push({ key: assetEntryKey(ref), sourceProjectId: ref.sourceProjectId, label: refLabel(ref) });
          }
        }
      }
    }
    if (up.type === 'audio') {
      if (willRunUpstream) {
        const key = `__planned_audio__:${up.id}`;
        if (!seenAudioKeys.has(key)) {
          seenAudioKeys.add(key);
          audioEntries.push({ key, label: up.data.label || up.id, planned: true });
        }
      } else {
        const refs = (
          up.data.outputAssets?.length
            ? up.data.outputAssets
            : up.data.inputAssets ?? []
        ).filter((r) => r.kind === 'audio' && Boolean(assetEntryKey(r)));
        for (const ref of refs) {
          const key = `${up.id}:${ref.id}:${ref.relativePath}`;
          if (!seenAudioKeys.has(key)) {
            seenAudioKeys.add(key);
            audioEntries.push({ key: assetEntryKey(ref), sourceProjectId: ref.sourceProjectId, label: refLabel(ref) });
          }
        }
      }
    }
  }

  for (const ownRef of effectiveNode.data.inputAssets ?? []) {
    const key = assetEntryKey(ownRef);
    if (!key) continue;
    if (ownRef.kind === 'image') {
      imageEntries.push({ key, sourceProjectId: ownRef.sourceProjectId, label: refLabel(ownRef), role: ownRef.role });
    } else if (ownRef.kind === 'video') {
      videoEntries.push({ key, sourceProjectId: ownRef.sourceProjectId, label: refLabel(ownRef) });
    } else if (ownRef.kind === 'audio') {
      audioEntries.push({ key, sourceProjectId: ownRef.sourceProjectId, label: refLabel(ownRef) });
    }
  }

  const consistencyImageEntries: Array<{ key: string; sourceProjectId?: string; label: string }> = [];
  const lock = canvas?.consistencyLock;
  if (lock?.locked && (effectiveNode.type === 'image' || effectiveNode.type === 'video')) {
    const entitiesById = new Map((options.entities ?? []).map((e) => [e.id, e]));
    const nodesById = new Map((canvas?.nodes ?? []).map((n) => [n.id, n]));
    for (const charId of lock.characterIds ?? []) {
      const entity = entitiesById.get(charId);
      if (!entity) continue;
      if (entity.refAssetPath && isLocalRelativeMediaPath(entity.refAssetPath)) {
        consistencyImageEntries.push({
          key: entity.refAssetPath.trim(),
          label: entity.name?.trim() || mediaBaseName(entity.refAssetPath),
        });
      }
      if (entity.refNodeId && !planned?.has(entity.refNodeId)) {
        const refNode = nodesById.get(entity.refNodeId);
        for (const out of refNode?.data?.outputAssets ?? []) {
          if (out.kind === 'image' && assetEntryKey(out)) {
            consistencyImageEntries.push({
              key: assetEntryKey(out),
              sourceProjectId: out.sourceProjectId, label: refLabel(out),
            });
          }
        }
      }
    }
  }

  const consumed: ConsumedMediaRef[] = [];
  const seen = new Set<string>();
  const push = (kind: MediaInputKind, relativePath: string | undefined, label: string, sourceProjectId?: string) => {
    if (!relativePath || !isLocalRelativeMediaPath(relativePath)) return;
    const dedupeKey = JSON.stringify([sourceProjectId, kind, relativePath]);
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    consumed.push({ kind, relativePath: relativePath.trim(), label, ...(sourceProjectId ? { sourceProjectId } : {}) });
  };

  if (effectiveNode.type === 'image') {
    const imageMode = normalizeImageMode(effectiveNode.data.mode, effectiveNode.data.model);
    for (const img of imageEntries) {
      if (!img.planned) push('image', img.key, img.label, img.sourceProjectId);
    }
    if (imageMode !== 'upscale') {
      for (const img of consistencyImageEntries) {
        push('image', img.key, img.label, img.sourceProjectId);
      }
    }
    return consumed;
  }

  if (effectiveNode.type === 'video') {
    const { firstFrame, lastFrame } = resolveFirstLastFrameEntries(imageEntries);
    const videoMode = resolveCanvasVideoMode(canvas, effectiveNode, imageEntries.length > 0);
    if (videoMode === 'text-to-video') return [];
    const usesVideoInput =
      videoMode === 'lipsync' ||
      videoMode === 'upscale' ||
      videoMode === 'video-extend' ||
      videoMode === 'video-to-video';
    if (usesVideoInput) {
      const firstVideo = videoEntries[0];
      if (firstVideo && !firstVideo.planned) {
        push('video', firstVideo.key, firstVideo.label, firstVideo.sourceProjectId);
      }
    }
    if (videoMode === 'lipsync') {
      const firstAudio = audioEntries[0];
      if (firstAudio && !firstAudio.planned) {
        push('audio', firstAudio.key, firstAudio.label, firstAudio.sourceProjectId);
      }
      return consumed;
    }
    if (videoMode === 'upscale' || videoMode === 'video-extend') {
      return consumed;
    }
    if ((videoMode === 'image-to-video' || videoMode === 'first-last-frame') && firstFrame && !firstFrame.planned) {
      push('image', firstFrame.key, firstFrame.label, firstFrame.sourceProjectId);
    }
    if (videoMode === 'first-last-frame' && lastFrame && !lastFrame.planned) {
      push('image', lastFrame.key, lastFrame.label, lastFrame.sourceProjectId);
    }
    for (const img of consistencyImageEntries) {
      push('image', img.key, img.label, img.sourceProjectId);
    }
    for (const img of imageEntries) {
      if (!img.planned) push('image', img.key, img.label, img.sourceProjectId);
    }
    return consumed;
  }

  // The editor interleaves connected stills and videos in spatial order.
  for (const vid of videoEntries) {
    if (!vid.planned) push('video', vid.key, vid.label, vid.sourceProjectId);
  }
  for (const img of imageEntries) {
    if (!img.planned) push('image', img.key, img.label, img.sourceProjectId);
  }
  for (const aud of audioEntries) {
    if (!aud.planned) push('audio', aud.key, aud.label, aud.sourceProjectId);
  }
  return consumed;
}

export function validateCanvasNodeMediaHealth(
  canvas: CanvasDocument | undefined,
  node: CanvasNode,
  options: {
    overrides?: Record<string, unknown>;
    locale?: NodeValidationLocale;
    plannedUpstreamNodeIds?: ReadonlySet<string>;
    entities?: readonly StoryEntity[];
    mediaHealth?: MediaHealthMap;
  } = {},
): NodeValidationIssue | null {
  const health = options.mediaHealth;
  if (!health) return null;
  const effectiveNode = applyNodeOverrides(node, options.overrides);
  const consumed = collectConsumedNodeMediaRefs(canvas, effectiveNode, {
    plannedUpstreamNodeIds: options.plannedUpstreamNodeIds,
    entities: options.entities,
  });
  if (consumed.length === 0) return null;

  const invalid: MediaInputDiagnostic[] = [];
  for (const ref of consumed) {
    const diag = health[mediaHealthKey(ref.kind, ref.relativePath)];
    if (diag) {
      invalid.push({
        ...diag,
        name: diag.name?.trim() || ref.label,
      });
    }
  }
  if (invalid.length === 0) return null;

  const { code, message } = formatMediaInputDiagnostics(invalid, options.locale ?? 'zh-CN');
  return {
    code,
    message,
    nodeId: effectiveNode.id,
    nodeType: effectiveNode.type,
    ...(effectiveNode.data.mode ? { mode: effectiveNode.data.mode } : {}),
  };
}

export function validateCanvasNodeInputs(
  canvas: CanvasDocument | undefined,
  node: CanvasNode,
  options: {
    overrides?: Record<string, unknown>;
    locale?: NodeValidationLocale;
    plannedUpstreamNodeIds?: ReadonlySet<string>;
    entities?: readonly StoryEntity[];
    models?: readonly ModelDescriptor[];
    mediaHealth?: MediaHealthMap;
  } = {},
): NodeValidationIssue | null {
  const effectiveNode = applyNodeOverrides(node, options.overrides);
  const conflict = lipsyncInputConflict(canvas, effectiveNode, options.locale, options.plannedUpstreamNodeIds);
  if (conflict) return conflict;

  const incomingEntries = getOrderedIncomingEntries(canvas, effectiveNode.id);
  const planned = options.plannedUpstreamNodeIds;

  const promptParts = upstreamTextParts(incomingEntries, planned);
  if (effectiveNode.data.prompt?.trim()) promptParts.unshift(effectiveNode.data.prompt.trim());

  const imageEntries: Array<{ key: string; role?: AssetRole; targetHandle?: string }> = [];
  const seenVideoKeys = new Set<string>();
  const seenAudioKeys = new Set<string>();
  let directVideoCount = 0;
  let directAudioCount = 0;

  for (const { edge, source: up } of incomingEntries) {
    if (!up?.data) continue;
    const targetHandle = edge.targetHandle?.trim() || undefined;
    const willRunUpstream = Boolean(planned?.has(up.id));
    const imageAssets = connectedImageAssets(up, effectiveNode.type, targetHandle);
    if (imageAssets) {
      if (willRunUpstream) {
        imageEntries.push({ key: `__planned_image__:${up.id}`, targetHandle });
      } else {
        for (const ref of imageAssets) {
          if (ref.kind !== 'image' || !assetEntryKey(ref)) continue;
          imageEntries.push({ key: assetEntryKey(ref), role: ref.role, targetHandle });
        }
      }
    }
    if (up.type === 'video' || up.type === 'editor') {
      if (willRunUpstream) {
        const key = `__planned_video__:${up.id}`;
        if (!seenVideoKeys.has(key)) {
          seenVideoKeys.add(key);
          directVideoCount += 1;
        }
      } else {
        const refs = (
          up.data.outputAssets?.length
            ? up.data.outputAssets
            : up.data.inputAssets ?? []
        ).filter((r) => r.kind === 'video' && Boolean(assetEntryKey(r)));
        for (const ref of refs) {
          const key = `${up.id}:${ref.id}:${ref.relativePath}`;
          if (!seenVideoKeys.has(key)) {
            seenVideoKeys.add(key);
            directVideoCount += 1;
          }
        }
      }
    }
    if (up.type === 'audio') {
      if (willRunUpstream) {
        const key = `__planned_audio__:${up.id}`;
        if (!seenAudioKeys.has(key)) {
          seenAudioKeys.add(key);
          directAudioCount += 1;
        }
      } else {
        const refs = (
          up.data.outputAssets?.length
            ? up.data.outputAssets
            : up.data.inputAssets ?? []
        ).filter((r) => r.kind === 'audio' && Boolean(assetEntryKey(r)));
        for (const ref of refs) {
          const key = `${up.id}:${ref.id}:${ref.relativePath}`;
          if (!seenAudioKeys.has(key)) {
            seenAudioKeys.add(key);
            directAudioCount += 1;
          }
        }
      }
    }
  }

  for (const ownRef of effectiveNode.data.inputAssets ?? []) {
    const key = assetEntryKey(ownRef);
    if (!key) continue;
    if (ownRef.kind === 'image') {
      imageEntries.push({ key, role: ownRef.role });
    } else if (ownRef.kind === 'video') {
      directVideoCount += 1;
    } else if (ownRef.kind === 'audio') {
      directAudioCount += 1;
    }
  }

  if (effectiveNode.type !== 'audio' && hasAnyVisualPreset(effectiveNode)) {
    promptParts.push('__preset__');
  }
  if (hasConsistencyPrompt(canvas, effectiveNode, options.entities)) {
    promptParts.push('__consistency__');
  }

  const { firstFrame, lastFrame } = resolveFirstLastFrameEntries(imageEntries);
  const videoMode = effectiveNode.type === 'video'
    ? resolveCanvasVideoMode(canvas, effectiveNode, imageEntries.length > 0) : undefined;

  const resolvedIssue = validateResolvedNodeInputs(
    {
      node: effectiveNode,
      models: options.models,
      videoMode,
      combinedPrompt: promptParts.join('\n\n'),
      directImageCount: imageEntries.length,
      hasDirectFirstFrame: Boolean(firstFrame),
      hasDirectLastFrame: Boolean(lastFrame),
      hasExtraReference: imageEntries.some(({ key }) =>
        key !== firstFrame?.key && (videoMode !== 'first-last-frame' || key !== lastFrame?.key)),
      directVideoCount,
      directAudioCount,
    },
    options.locale ?? 'zh-CN',
  );
  if (resolvedIssue) return resolvedIssue;

  return validateCanvasNodeMediaHealth(canvas, effectiveNode, {
    locale: options.locale,
    plannedUpstreamNodeIds: options.plannedUpstreamNodeIds,
    entities: options.entities,
    mediaHealth: options.mediaHealth,
  });
}

export function formatWorkflowValidationIssue(
  issue: NodeValidationIssue,
  node: CanvasNode,
  totalNodes: number,
  locale: NodeValidationLocale = 'zh-CN',
): NodeValidationIssue {
  if (totalNodes <= 1) return issue;
  const label = node.data.label?.trim() || node.id;
  return {
    ...issue,
    message:
      locale !== 'zh-CN'
        ? `Node "${label}": ${issue.message}`
        : `节点「${label}」：${issue.message}`,
  };
}

export function* workflowInputIssues(
  canvas: CanvasDocument | undefined,
  nodeIds?: readonly string[],
  locale: NodeValidationLocale = 'zh-CN',
  entities?: readonly StoryEntity[],
  models?: readonly ModelDescriptor[],
  mediaHealth?: MediaHealthMap,
) {
  if (!canvas) return;
  const targetSet = nodeIds && nodeIds.length > 0 ? new Set(nodeIds) : undefined;
  const nodes = canvas.nodes.filter(n => (!targetSet || targetSet.has(n.id)) && !isWorkflowSource(canvas, n));
  if (nodes.length === 0) return;

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const n of nodes) {
    inDegree.set(n.id, 0);
    outgoing.set(n.id, []);
  }
  for (const edge of canvas.edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
    outgoing.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const levels: CanvasNode[][] = [];
  let queue = nodes.filter((n) => (inDegree.get(n.id) ?? 0) === 0);
  let visited = 0;
  while (queue.length > 0) {
    levels.push(queue);
    visited += queue.length;
    const nextQueue: CanvasNode[] = [];
    for (const n of queue) {
      for (const targetId of outgoing.get(n.id) ?? []) {
        const deg = (inDegree.get(targetId) ?? 1) - 1;
        inDegree.set(targetId, deg);
        if (deg === 0) {
          const target = nodeMap.get(targetId);
          if (target) nextQueue.push(target);
        }
      }
    }
    queue = nextQueue;
  }

  if (visited < nodes.length) {
    // Let backend cycle check report the graph cycle error.
    return;
  }

  const completedInEarlierLevels = new Set<string>();
  for (const level of levels) {
    for (const node of level) {
      const issue = validateCanvasNodeInputs(canvas, node, {
        locale,
        plannedUpstreamNodeIds: completedInEarlierLevels,
        entities,
        models,
        mediaHealth,
      });
      if (issue) yield { issue, node, totalNodes: nodes.length, locale };
    }
    for (const node of level) {
      completedInEarlierLevels.add(node.id);
    }
  }
}

export function validateCanvasWorkflowInputs(...args: Parameters<typeof workflowInputIssues>): NodeValidationIssue | null {
  for (const { issue, node, totalNodes, locale } of workflowInputIssues(...args)) {
    return formatWorkflowValidationIssue(issue, node, totalNodes, locale);
  }
  return null;
}
