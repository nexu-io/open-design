import type { ModelDescriptor } from './types.ts';
import { isLocalCodingAgentModel } from './local-agent-models.ts';

export type ModelTagTone = 'new' | 'hot' | 'value' | 'fast' | 'audio' | 'alpha';

export interface ModelTagBadge {
  id: string;
  labelZh: string;
  labelEn: string;
  tone: ModelTagTone;
}

export type VideoAudioCapability = 'toggle' | 'always-on' | 'unsupported';

export interface ModelPresentationMeta {
  tags: ModelTagBadge[];
  estimatedSeconds: number;
  etaLabel: string;
  summaryZh: string;
  summaryEn: string;
  supportsTransparentBg: boolean;
  audioCapability: VideoAudioCapability;
  powerCredits?: number;
}

const ALWAYS_ON_AUDIO_SLUGS = new Set(['magi-2', 'wan-2.7']);
const NATIVE_AUDIO_SLUGS = new Set([
  'doubao-seedance-2-5-260628',
  'doubao-seedance-2-5-flash-261115',
  'doubao-seedance-2-0',
  'seedance-2.5',
  'seedance-2.5-flash',
  'seedance-2.0',
  'magi-2',
  'wan-2.7',
  'happywan',
]);

function normalizeToken(model: Pick<ModelDescriptor, 'id' | 'name' | 'displayName'>): string {
  return `${model.id} ${model.name} ${model.displayName}`.toLowerCase();
}

function bareSlug(modelId: string): string {
  return modelId.trim().replace(/^(opendesign|fal|wavespeed):/i, '').toLowerCase();
}

export function supportsModelTransparentBackground(model?: Pick<ModelDescriptor, 'id' | 'name' | 'displayName' | 'modality'> | null): boolean {
  if (!model || model.modality !== 'image') return false;
  const token = normalizeToken(model);
  return (
    /seedream[- ]5[.-]5/.test(token) ||
    /gpt[- ]image[- ]2/.test(token) ||
    /nano[- ]banana[- ]3/.test(token)
  );
}

export function getVideoAudioCapability(model?: Pick<ModelDescriptor, 'id' | 'name' | 'displayName' | 'modality' | 'supportsAudioOutput'> | null): VideoAudioCapability {
  if (!model || model.modality !== 'video') return 'unsupported';
  const slug = bareSlug(model.id);
  const token = normalizeToken(model);
  if (ALWAYS_ON_AUDIO_SLUGS.has(slug) || /\bmagi-2\b|\bwan[- ]2\.7\b/.test(token)) {
    return 'always-on';
  }
  if (
    model.supportsAudioOutput ||
    NATIVE_AUDIO_SLUGS.has(slug) ||
    /seedance[- ]2|happywan|veo[- ]3|kling[- ]3|kling[- ]4|h3|hailuo/.test(token)
  ) {
    return 'toggle';
  }
  return 'unsupported';
}

export function estimateModelSeconds(model: Pick<ModelDescriptor, 'id' | 'name' | 'displayName' | 'modality' | 'estimatedSeconds' | 'categories'>): number {
  if (typeof model.estimatedSeconds === 'number' && Number.isFinite(model.estimatedSeconds) && model.estimatedSeconds > 0) {
    return Math.round(model.estimatedSeconds);
  }
  const token = normalizeToken(model);
  const isFast = /\b(flash|fast|highspeed|lite|mini|turbo|lightning)\b/.test(token) ||
    model.categories.some((c) => /fast/i.test(c));

  switch (model.modality) {
    case 'image':
      if (/upscal/.test(token)) return 15;
      if (isFast) return 10;
      return 20;
    case 'video':
      if (/upscal/.test(token)) return 30;
      if (/lipsync/.test(token)) return 40;
      if (isFast || /happywan/.test(token)) return 45;
      if (/seedance[- ]2\.5|magi[- ]2|kling[- ]4|pro|ultra|max/.test(token)) return 75;
      return 60;
    case 'audio':
      if (/music|bgm/.test(token)) return 25;
      return 8;
    case 'text':
    default:
      return 5;
  }
}

export function estimateRunPowerCredits(costUsd?: number, explicitPower?: number): number | undefined {
  if (typeof explicitPower === 'number' && Number.isFinite(explicitPower) && explicitPower > 0) {
    return Math.max(1, Math.round(explicitPower));
  }
  if (typeof costUsd !== 'number' || !Number.isFinite(costUsd) || costUsd <= 0) {
    return undefined;
  }
  return Math.max(1, Math.round(costUsd * 250));
}

function resolveModelSummaries(model: ModelDescriptor): { zh: string; en: string } {
  if (model.providerKind === 'local-agent' || isLocalCodingAgentModel(model.id, model.providerId)) {
    const customDesc = model.description?.trim();
    return {
      zh: customDesc || `通过本机已安装的 ${model.displayName} 执行剧本拆解与文本生成`,
      en: customDesc || `Run script breakdown & text generation via local ${model.displayName}`,
    };
  }
  const token = normalizeToken(model);
  if (/seedream[- ]5[.-]5/.test(token)) {
    return {
      zh: '真实质感生图，支持稳定编辑、原生透明背景',
      en: 'Photoreal generation with stable editing & native transparent background',
    };
  }
  if (/seedream[- ]5/.test(token)) {
    return {
      zh: '高性价比中文理解与角色一致性出图',
      en: 'High-value character-consistent image generation',
    };
  }
  if (/nano[- ]banana[- ]3/.test(token)) {
    return {
      zh: '高精度中文图文理解、角色三视图与一致性编辑',
      en: 'Crisp character turnarounds, multi-angle shots & consistent edits',
    };
  }
  if (/nano[- ]banana/.test(token)) {
    return {
      zh: '快速分镜概念图与动漫漫剧风格生成',
      en: 'Fast storyboard keyframes & stylized illustration',
    };
  }
  if (/gpt[- ]image[- ]2\.6.*sunburst/.test(token)) {
    return {
      zh: '细节丰富的插画级封面、质感光影与透明抠图',
      en: 'High-detail cover art, dramatic lighting & transparent backgrounds',
    };
  }
  if (/gpt[- ]image[- ]2\.6.*flare/.test(token)) {
    return {
      zh: '精准文字排版渲染、海报视觉与透明背景生成',
      en: 'Accurate typography, poster craft & transparent backgrounds',
    };
  }
  if (/gpt[- ]image[- ]2\.5/.test(token)) {
    return {
      zh: '极速低价分镜草图与批量创意探索',
      en: 'Ultra-budget rapid storyboard prototyping',
    };
  }
  if (/kling[- ]image/.test(token)) {
    return {
      zh: '影视写实人像光影与多参考融合生图',
      en: 'Cinematic photoreal portraits & multi-reference fusion',
    };
  }
  if (/h3[- ]image.*highspeed/.test(token)) {
    return {
      zh: '极速出图模式，适合快速筛选分镜与人物设定',
      en: 'High-speed generation for rapid storyboard iteration',
    };
  }
  if (/h3[- ]image/.test(token)) {
    return {
      zh: '均衡写实人像与短剧剧照质感出图',
      en: 'Balanced photoreal stills for short-drama scenes',
    };
  }
  if (/upscal/.test(token)) {
    return {
      zh: '高清超分精绘，保留锐利材质细节与边缘质感',
      en: 'High-definition upscaling preserving crisp micro-textures',
    };
  }
  if (/seedance[- ]2\.5.*flash/.test(token)) {
    return {
      zh: '高速生成 480P/720P 电影视频，支持原生声画同步',
      en: 'Fast 480P/720P video generation with native synchronized audio',
    };
  }
  if (/seedance[- ]2\.5/.test(token)) {
    return {
      zh: '旗舰级 1080P 影视运镜与原生音画同步视频',
      en: 'Flagship 1080P cinematic video with native audio',
    };
  }
  if (/magi[- ]2/.test(token)) {
    return {
      zh: '1080P 电影级全能参考与内置原生声效视频',
      en: '1080P omni-reference cinematic video with built-in audio',
    };
  }
  if (/wan[- ]2\.7/.test(token)) {
    return {
      zh: '720P/1080P 流畅运镜与稳定声画同步视频',
      en: 'Smooth 720P/1080P motion with synchronized audio',
    };
  }
  if (/wan[- ]2\.5.*extend/.test(token)) {
    return {
      zh: '自然延展既有镜头，保持画面与动作连贯',
      en: 'Seamless clip extension with consistent motion',
    };
  }
  if (/gemini[- ]omni.*extend/.test(token)) {
    return {
      zh: '多模态视频续写，自然延长镜头并带原生音频',
      en: 'Multimodal clip extension with native audio',
    };
  }
  if (/gemini[- ]omni/.test(token)) {
    return {
      zh: '原生多模态音画同步视频生成，支持快速迭代',
      en: 'Native multimodal video with synchronized audio',
    };
  }
  if (/happywan.*extend/.test(token)) {
    return {
      zh: '1/10 成本自然续写视频镜头，支持原生音频',
      en: '1/10-cost seamless video extension with native audio',
    };
  }
  if (/happywan/.test(token)) {
    return {
      zh: '1/10 成本影视级物理运动与多模式视频生成',
      en: '1/10-cost cinematic video with fluid physical motion',
    };
  }
  if (/kling[- ]4|kling[- ]3/.test(token)) {
    return {
      zh: '高动态动作张力与稳定首尾帧镜头调度',
      en: 'High-dynamic action & steady first/last-frame camera control',
    };
  }
  if (/h3/.test(token)) {
    return {
      zh: '1/10 成本短剧主力视频模型，支持快速迭代出片',
      en: '1/10-cost workhorse video model for rapid short-drama cuts',
    };
  }
  const fallback = model.description?.trim() ?? '';
  return {
    zh: fallback || `${model.displayName} 生成模型`,
    en: fallback || `${model.displayName} generation model`,
  };
}

export function getModelPresentation(model: ModelDescriptor): ModelPresentationMeta {
  const token = normalizeToken(model);
  const tags: ModelTagBadge[] = [];

  const pushTag = (tag: ModelTagBadge) => {
    if (tags.length < 2 && !tags.some((t) => t.id === tag.id)) {
      tags.push(tag);
    }
  };

  if (model.providerKind === 'local-agent' || isLocalCodingAgentModel(model.id, model.providerId)) {
    pushTag({ id: 'local-agent', labelZh: '本地 Agent', labelEn: 'Local Agent', tone: 'hot' });
  }

  if (
    /seedream[- ]5[.-]5|gpt[- ]image[- ]2\.6|kling[- ]image[- ]4|kling[- ]4|magi[- ]2|seedance[- ]2\.5|happywan/.test(token) ||
    model.featured
  ) {
    if (/seedream[- ]5[.-]5|gpt[- ]image[- ]2\.6|kling[- ]image[- ]4|kling[- ]4|magi[- ]2|seedance[- ]2\.5-flash/.test(token)) {
      pushTag({ id: 'new', labelZh: '上新', labelEn: 'New', tone: 'new' });
    } else if (/seedance[- ]2\.5|wan[- ]2\.7|nano[- ]banana[- ]3|happywan/.test(token)) {
      pushTag({ id: 'hot', labelZh: '热门', labelEn: 'Popular', tone: 'hot' });
    }
  }

  if (model.costTier === 'budget-10x') {
    pushTag({ id: 'value', labelZh: '1/10价', labelEn: '1/10 Cost', tone: 'value' });
  }

  if (/\b(flash|fast|highspeed|lite|mini|turbo)\b/.test(token) || model.categories.some((c) => /fast/i.test(c))) {
    pushTag({ id: 'fast', labelZh: '高速', labelEn: 'Fast', tone: 'fast' });
  }

  const audioCapability = getVideoAudioCapability(model);
  if (model.modality === 'video' && audioCapability !== 'unsupported') {
    pushTag({ id: 'audio', labelZh: '原生音频', labelEn: 'Audio', tone: 'audio' });
  }

  const supportsTransparentBg = supportsModelTransparentBackground(model);
  if (supportsTransparentBg) {
    pushTag({ id: 'alpha', labelZh: '透明背景', labelEn: 'Alpha', tone: 'alpha' });
  }

  const estimatedSeconds = estimateModelSeconds(model);
  const summaries = resolveModelSummaries(model);
  const powerCredits = estimateRunPowerCredits(model.priceUsd, model.powerCost);

  return {
    tags,
    estimatedSeconds,
    etaLabel: `${estimatedSeconds}s`,
    summaryZh: summaries.zh,
    summaryEn: summaries.en,
    supportsTransparentBg,
    audioCapability,
    powerCredits,
  };
}
