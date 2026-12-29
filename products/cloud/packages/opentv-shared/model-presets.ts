import { atlasUpscalerId } from './atlas-upscaler.ts';
import type { CanvasNodeData, CostTier, ModelDescriptor, ModelModality, NodeType } from './types.ts';

export const CURATED_MODELS: ModelDescriptor[] = [
  // ======================== TEXT / DIRECTOR / CODING ========================
  {
    id: 'openai/gpt-6.3-astra-codex',
    name: 'GPT 6.3 Astra Codex',
    displayName: 'GPT 6.3 Astra Codex',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'text',
    categories: ['LLM', 'AGENT', 'TOOL_CALLING'],
    description: 'Flagship coding & workflow orchestration LLM with fast structured tool calling.',
    costTier: 'standard',
    priceUsd: 0.75,
    priceUnit: '1m-tokens',
    priceLabel: '$0.75/1M tok',
    supportedModes: ['chat', 'director'],
    aliases: ['gpt-6.3-astra', 'gpt-6.3-astra-codex', 'astra-codex'],
    featured: true,
  },
  {
    id: 'openai/gpt-6.2-astra',
    name: 'GPT 6.2 Astra',
    displayName: 'GPT 6.2 Astra',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'text',
    categories: ['LLM', 'AGENT'],
    description: 'Balanced creative writing and script direction model.',
    costTier: 'standard',
    priceUsd: 0.6,
    priceUnit: '1m-tokens',
    priceLabel: '$0.60/1M tok',
    supportedModes: ['chat', 'director'],
    aliases: ['gpt-6.2-astra', 'astra'],
  },
  {
    id: 'deepseek-ai/deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    displayName: 'DeepSeek V4.1 Flash',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'text',
    categories: ['LLM', 'FAST', 'CHINESE'],
    description: 'Ultra-low-cost Chinese & English script/storyboard LLM (~1/10 cost).',
    costTier: 'budget-10x',
    priceUsd: 0.14,
    priceUnit: '1m-tokens',
    priceLabel: '$0.14/1M tok',
    supportedModes: ['chat', 'director'],
    aliases: ['deepseek-v4.1', 'deepseek-v4.1-flash', 'deepseek-flash'],
    featured: true,
  },
  {
    id: 'deepseek-ai/deepseek-v4-pro',
    name: 'DeepSeek V4 Pro',
    displayName: 'DeepSeek V4 Pro',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'text',
    categories: ['LLM', 'REASONING', 'CHINESE'],
    description: 'Deep reasoning model for multi-episode drama bibles and plot arcs.',
    costTier: 'standard',
    priceUsd: 0.55,
    priceUnit: '1m-tokens',
    priceLabel: '$0.55/1M tok',
    supportedModes: ['chat', 'director'],
    aliases: ['deepseek-v4-pro'],
  },
  {
    id: 'anthropic/claude-sonnet-5.5-aws',
    name: 'Claude Sonnet 5.5',
    displayName: 'Claude Sonnet 5.5',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'text',
    categories: ['LLM', 'AGENT', 'TOOL_CALLING'],
    description: 'High-precision narrative & MCP workflow architect.',
    costTier: 'flagship',
    priceUsd: 3.0,
    priceUnit: '1m-tokens',
    priceLabel: '$3.00/1M tok',
    supportedModes: ['chat', 'director'],
    aliases: ['claude-sonnet-5.5', 'sonnet-5.5'],
    featured: true,
  },
  {
    id: 'google/gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    displayName: 'Gemini 3.8 Flash',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'text',
    categories: ['LLM', 'MULTIMODAL', 'FAST'],
    description: 'Fast multimodal reasoning and visual prompt crafting.',
    costTier: 'budget-10x',
    priceUsd: 0.15,
    priceUnit: '1m-tokens',
    priceLabel: '$0.15/1M tok',
    supportedModes: ['chat', 'director'],
    aliases: ['gemini-3.8-flash'],
  },
  {
    id: 'xiaomi/mimo-v2.6-pro',
    name: 'MiMo V2.6 Pro',
    displayName: 'MiMo V2.6 Pro',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'text',
    categories: ['LLM', 'CHINESE'],
    description: 'Fast Chinese short-drama dialogue and beat generator.',
    costTier: 'budget-10x',
    priceUsd: 0.2,
    priceUnit: '1m-tokens',
    priceLabel: '$0.20/1M tok',
    supportedModes: ['chat', 'director'],
    aliases: ['mimo-v2.6-pro'],
  },

  // ======================== IMAGE GENERATION ========================
  {
    id: 'google/nano-banana-3/text-to-image',
    name: 'Nano Banana 3',
    displayName: 'Nano Banana 3',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'image',
    categories: ['TEXT-TO-IMAGE', 'KEYFRAME', 'COMIC'],
    description: 'Crisp anime, comic & cinematic keyframes at 1/5 flagship cost.',
    costTier: 'budget-10x',
    priceUsd: 0.017,
    priceUnit: 'image',
    priceLabel: '$0.017/张',
    supportedModes: ['text-to-image'],
    defaultParams: { aspect_ratio: '9:16' },
    aliases: ['nano-banana-3', 'nanobanana3'],
    featured: true,
  },
  {
    id: 'google/nano-banana-3/edit',
    name: 'Nano Banana 3 Edit',
    displayName: 'Nano Banana 3 Edit',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'image',
    categories: ['IMAGE-TO-IMAGE', 'EDIT', 'CHARACTER-CONSISTENCY'],
    description: 'Consistent character sheet & multi-angle shot editing from reference.',
    costTier: 'budget-10x',
    priceUsd: 0.017,
    priceUnit: 'image',
    priceLabel: '$0.017/张',
    supportedModes: ['image-to-image'],
    defaultParams: { aspect_ratio: '9:16' },
    supportsReferenceImages: true,
    aliases: ['nano-banana-3-edit'],
    featured: true,
  },
  {
    id: 'google/nano-banana-2/text-to-image',
    name: 'Nano Banana 2',
    displayName: 'Nano Banana 2',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'image',
    categories: ['TEXT-TO-IMAGE'],
    description: 'Fast stylized storyboard frame generator.',
    costTier: 'budget-10x',
    priceUsd: 0.015,
    priceUnit: 'image',
    priceLabel: '$0.015/张',
    supportedModes: ['text-to-image'],
    defaultParams: { aspect_ratio: '9:16' },
    aliases: ['nano-banana-2'],
  },
  {
    id: 'openai/gpt-image-2.5-flare/text-to-image',
    name: 'GPT Image 2.5 Flare',
    displayName: 'GPT Image 2.5 Flare',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'image',
    categories: ['TEXT-TO-IMAGE', 'BUDGET'],
    description: 'Ultra-budget rapid storyboard & comic panel prototyping ($0.003/img).',
    costTier: 'budget-10x',
    priceUsd: 0.003,
    priceUnit: 'image',
    priceLabel: '$0.003/张',
    supportedModes: ['text-to-image'],
    defaultParams: { aspect_ratio: '9:16' },
    aliases: ['gpt-image-2.5', 'gpt-image-2.5-flare'],
    featured: true,
  },
  {
    id: 'openai/gpt-image-2.6-flare/text-to-image',
    name: 'GPT Image 2.6 Flare',
    displayName: 'GPT Image 2.6 Flare',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'image',
    categories: ['TEXT-TO-IMAGE', 'POSTER'],
    description: 'Rich text rendering and dramatic lighting for posters and panels.',
    costTier: 'standard',
    priceUsd: 0.02,
    priceUnit: 'image',
    priceLabel: '$0.020/张',
    supportedModes: ['text-to-image'],
    defaultParams: { aspect_ratio: '9:16' },
    aliases: ['gpt-image-2.6', 'gpt-image-2.6-flare'],
    featured: true,
  },
  {
    id: 'openai/gpt-image-2.6-sunburst/text-to-image',
    name: 'GPT Image 2.6 Sunburst',
    displayName: 'GPT Image 2.6 Sunburst',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'image',
    categories: ['TEXT-TO-IMAGE', 'HIGH-QUALITY'],
    description: 'High-detail cinematic illustration & cover art.',
    costTier: 'standard',
    priceUsd: 0.03,
    priceUnit: 'image',
    priceLabel: '$0.030/张',
    supportedModes: ['text-to-image'],
    defaultParams: { aspect_ratio: '9:16' },
    aliases: ['gpt-image-2.6-sunburst'],
  },
  {
    id: 'minimax/h3-image/text-to-image',
    name: 'MiniMax H3 Image',
    displayName: 'MiniMax H3 Image',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'image',
    categories: ['TEXT-TO-IMAGE'],
    description: 'Balanced photorealistic & short-drama character stills.',
    costTier: 'budget-10x',
    priceUsd: 0.021,
    priceUnit: 'image',
    priceLabel: '$0.021/张',
    supportedModes: ['text-to-image'],
    defaultParams: { aspect_ratio: '9:16' },
    aliases: ['h3-image'],
  },
  {
    id: 'minimax/h3-image-highspeed/text-to-image',
    name: 'MiniMax H3 Image Highspeed',
    displayName: 'MiniMax H3 Image Highspeed',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'image',
    categories: ['TEXT-TO-IMAGE', 'FAST'],
    description: 'High-speed film keyframe generation.',
    costTier: 'standard',
    priceUsd: 0.033,
    priceUnit: 'image',
    priceLabel: '$0.033/张',
    supportedModes: ['text-to-image'],
    defaultParams: { aspect_ratio: '9:16' },
    aliases: ['h3-image-highspeed'],
  },
  {
    id: 'bytedance/seedream-v5.0-flash/text-to-image',
    name: 'Seedream 5.0 Flash',
    displayName: 'Seedream 5.0 Flash',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'image',
    categories: ['TEXT-TO-IMAGE', 'CHINESE'],
    description: 'Eastern aesthetics, guofeng & modern urban drama visuals.',
    costTier: 'standard',
    priceUsd: 0.025,
    priceUnit: 'image',
    priceLabel: '$0.025/张',
    supportedModes: ['text-to-image'],
    defaultParams: { aspect_ratio: '9:16' },
    aliases: ['seedream-5.0', 'seedream'],
  },
  {
    id: 'qwen-image-3.0/text-to-image',
    name: 'Qwen Image 3.0',
    displayName: 'Qwen Image 3.0',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'image',
    categories: ['TEXT-TO-IMAGE', 'CHINESE'],
    description: 'Strong Chinese typography and comic panel composition.',
    costTier: 'budget-10x',
    priceUsd: 0.015,
    priceUnit: 'image',
    priceLabel: '$0.015/张',
    supportedModes: ['text-to-image'],
    defaultParams: { aspect_ratio: '9:16' },
    aliases: ['qwen-image-3.0'],
  },

  // ======================== VIDEO GENERATION ========================
  {
    id: 'minimax/h3-developer/image-to-video',
    name: 'MiniMax H3 Developer (I2V)',
    displayName: 'H3 Developer · 1/10价',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'BUDGET-10X'],
    description: 'Ultra-affordable image-to-video ($0.015/s vs $0.125/s Seedance 2.5).',
    costTier: 'budget-10x',
    priceUsd: 0.015,
    priceUnit: 'second',
    priceLabel: '$0.015/s',
    supportedModes: ['image-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    aliases: ['h3-dev', 'h3-developer'],
    featured: true,
  },
  {
    id: 'minimax/h3-developer/text-to-video',
    name: 'MiniMax H3 Developer (T2V)',
    displayName: 'H3 Developer T2V',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['TEXT-TO-VIDEO', 'BUDGET-10X'],
    description: 'Ultra-affordable text-to-video prototyping ($0.015/s).',
    costTier: 'budget-10x',
    priceUsd: 0.015,
    priceUnit: 'second',
    priceLabel: '$0.015/s',
    supportedModes: ['text-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    aliases: ['h3-developer-t2v'],
  },
  {
    id: 'minimax/h3-max-turbo/image-to-video',
    name: 'MiniMax H3 Max Turbo',
    displayName: 'H3-Highspeed / Max Turbo',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'BUDGET-10X', 'FAST'],
    description: 'Fast, crisp I2V motion at ~1/5 cost ($0.024/s).',
    costTier: 'budget-10x',
    priceUsd: 0.024,
    priceUnit: 'second',
    priceLabel: '$0.024/s',
    supportedModes: ['image-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    aliases: ['h3-highspeed', 'h3-max-turbo'],
    featured: true,
  },
  {
    id: 'minimax/h3/image-to-video',
    name: 'MiniMax H3',
    displayName: 'MiniMax H3',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'BUDGET-10X'],
    description: 'Reliable cinematic I2V with strong subject stability ($0.038/s).',
    costTier: 'budget-10x',
    priceUsd: 0.038,
    priceUnit: 'second',
    priceLabel: '$0.038/s',
    supportedModes: ['image-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    aliases: ['h3'],
    featured: true,
  },
  {
    id: 'minimax/h3-fast/image-to-video',
    name: 'MiniMax H3 Fast',
    displayName: 'MiniMax H3 Fast',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'FAST'],
    description: 'Low-latency image-to-video generation ($0.044/s).',
    costTier: 'budget-10x',
    priceUsd: 0.044,
    priceUnit: 'second',
    priceLabel: '$0.044/s',
    supportedModes: ['image-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    aliases: ['h3-fast'],
  },
  {
    id: 'minimax/h3-max/image-to-video',
    name: 'MiniMax H3 Max',
    displayName: 'MiniMax H3 Max',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'FIRST-LAST-FRAME'],
    description: 'Higher fidelity H3 model with first/last frame control ($0.048/s).',
    costTier: 'standard',
    priceUsd: 0.048,
    priceUnit: 'second',
    priceLabel: '$0.048/s',
    supportedModes: ['image-to-video', 'first-last-frame'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '1080p' },
    supportsFirstLastFrame: true,
    aliases: ['h3-max'],
  },
  {
    id: 'alibaba/happywan/image-to-video',
    name: 'Alibaba HappyWan (I2V)',
    displayName: 'HappyWan · 1/3价',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'FIRST-LAST-FRAME', 'BUDGET-10X', 'AUDIO-SYNC'],
    description: 'Expressive character acting, first/last frame & native audio support ($0.045/s).',
    costTier: 'budget-10x',
    priceUsd: 0.045,
    priceUnit: 'second',
    priceLabel: '$0.045/s',
    supportedModes: ['image-to-video', 'first-last-frame'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    supportsAudioOutput: true,
    supportsFirstLastFrame: true,
    aliases: ['happywan'],
    featured: true,
  },
  {
    id: 'alibaba/happywan/text-to-video',
    name: 'Alibaba HappyWan (T2V)',
    displayName: 'HappyWan T2V',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['TEXT-TO-VIDEO', 'BUDGET-10X'],
    description: 'Direct text-to-video with dynamic camera motion ($0.045/s).',
    costTier: 'budget-10x',
    priceUsd: 0.045,
    priceUnit: 'second',
    priceLabel: '$0.045/s',
    supportedModes: ['text-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    aliases: ['happywan-t2v'],
  },
  {
    id: 'alibaba/happywan/reference-to-video',
    name: 'Alibaba HappyWan (Ref2V)',
    displayName: 'HappyWan Ref2V',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['REFERENCE-TO-VIDEO', 'CHARACTER-CONSISTENCY'],
    description: 'Reference-guided character video generation ($0.045/s).',
    costTier: 'budget-10x',
    priceUsd: 0.045,
    priceUnit: 'second',
    priceLabel: '$0.045/s',
    supportedModes: ['reference-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    supportsReferenceImages: true,
    aliases: ['happywan-ref'],
  },
  {
    id: 'alibaba/happywan-prime/image-to-video',
    name: 'Alibaba HappyWan Prime',
    displayName: 'HappyWan Prime',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'STANDARD'],
    description: 'Enhanced HappyWan with sharper detail and fluid motion ($0.065/s).',
    costTier: 'standard',
    priceUsd: 0.065,
    priceUnit: 'second',
    priceLabel: '$0.065/s',
    supportedModes: ['image-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '1080p' },
    aliases: ['happywan-prime'],
  },
  {
    id: 'sand-ai/magi-2/image-to-video',
    name: 'Sand AI MAGI-2 (I2V)',
    displayName: 'MAGI-2',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'LONG-MOTION'],
    description: 'High-coherence cinematic camera & physics model ($0.080/s).',
    costTier: 'standard',
    priceUsd: 0.08,
    priceUnit: 'second',
    priceLabel: '$0.080/s',
    supportedModes: ['image-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    aliases: ['magi2', 'magi-2'],
    featured: true,
  },
  {
    id: 'sand-ai/magi-2/text-to-video',
    name: 'Sand AI MAGI-2 (T2V)',
    displayName: 'MAGI-2 T2V',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['TEXT-TO-VIDEO'],
    description: 'MAGI-2 direct text-to-video ($0.080/s).',
    costTier: 'standard',
    priceUsd: 0.08,
    priceUnit: 'second',
    priceLabel: '$0.080/s',
    supportedModes: ['text-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    aliases: ['magi2-t2v'],
  },
  {
    id: 'sand-ai/magi-2/reference-to-video',
    name: 'Sand AI MAGI-2 (Ref2V)',
    displayName: 'MAGI-2 Ref2V',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['REFERENCE-TO-VIDEO'],
    description: 'MAGI-2 reference-to-video ($0.080/s).',
    costTier: 'standard',
    priceUsd: 0.08,
    priceUnit: 'second',
    priceLabel: '$0.080/s',
    supportedModes: ['reference-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    supportsReferenceImages: true,
    aliases: ['magi2-ref'],
  },
  {
    id: 'kwaivgi/kling-v3.0-std/image-to-video',
    name: 'Kling 3.0 Std',
    displayName: 'Kling 3.0 Std',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'STANDARD'],
    description: 'Kling 3.0 standard quality for expressive drama scenes ($0.071/s).',
    costTier: 'standard',
    priceUsd: 0.071,
    priceUnit: 'second',
    priceLabel: '$0.071/s',
    supportedModes: ['image-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    aliases: ['kling-std', 'kling-v3.0-std'],
  },
  {
    id: 'kwaivgi/kling-v3.0-pro/image-to-video',
    name: 'Kling 3.0 Pro',
    displayName: 'Kling 3.0 Pro',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'FIRST-LAST-FRAME', 'STANDARD'],
    description: 'Pro-grade Kling motion & first/last frame interpolation ($0.095/s).',
    costTier: 'standard',
    priceUsd: 0.095,
    priceUnit: 'second',
    priceLabel: '$0.095/s',
    supportedModes: ['image-to-video', 'first-last-frame'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '1080p' },
    supportsFirstLastFrame: true,
    aliases: ['kling4.5', 'kling-4.5', 'kling3', 'kling-3.0', 'kling-v3.0-pro'],
    featured: true,
  },
  {
    id: 'kwaivgi/kling-video-o3-4k/image-to-video',
    name: 'Kling O3 4K',
    displayName: 'Kling O3 4K · 旗舰',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'FLAGSHIP', '4K'],
    description: 'Ultra-HD 4K cinematic video flagship ($0.357/s).',
    costTier: 'flagship',
    priceUsd: 0.357,
    priceUnit: 'second',
    priceLabel: '$0.357/s',
    supportedModes: ['image-to-video', 'first-last-frame'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '4k' },
    supportsFirstLastFrame: true,
    aliases: ['kling-o3-4k'],
  },
  {
    id: 'bytedance/seedance-2.0-mini/image-to-video',
    name: 'Seedance 2.0 Mini',
    displayName: 'Seedance 2.0 Mini',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'BUDGET-10X'],
    description: 'Compact Seedance model for smooth fast clips ($0.045/s).',
    costTier: 'budget-10x',
    priceUsd: 0.045,
    priceUnit: 'second',
    priceLabel: '$0.045/s',
    supportedModes: ['image-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    aliases: ['seedance-2.0', 'seedance-mini'],
  },
  {
    id: 'bytedance/seedance-2.5-flash/image-to-video',
    name: 'Seedance 2.5 Flash',
    displayName: 'Seedance 2.5 Flash',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'FLAGSHIP', 'AUDIO-SYNC'],
    description: 'Fast flagship Seedance 2.5 with audio-video sync ($0.117/s).',
    costTier: 'flagship',
    priceUsd: 0.117,
    priceUnit: 'second',
    priceLabel: '$0.117/s',
    supportedModes: ['image-to-video', 'first-last-frame'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '1080p', generate_audio: true },
    supportsAudioOutput: true,
    supportsFirstLastFrame: true,
    aliases: ['seedance-2.5-flash'],
  },
  {
    id: 'bytedance/seedance-2.5/image-to-video',
    name: 'Seedance 2.5',
    displayName: 'Seedance 2.5 · 旗舰',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['IMAGE-TO-VIDEO', 'FLAGSHIP', 'AUDIO-SYNC'],
    description: 'Flagship Seedance 2.5 reference benchmark ($0.125/s).',
    costTier: 'flagship',
    priceUsd: 0.125,
    priceUnit: 'second',
    priceLabel: '$0.125/s',
    supportedModes: ['image-to-video', 'first-last-frame'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '1080p', generate_audio: true },
    supportsAudioOutput: true,
    supportsFirstLastFrame: true,
    aliases: ['seedance', 'seedance-2.5'],
    featured: true,
  },
  {
    id: 'veed/lipsync',
    name: 'VEED Lip-Sync',
    displayName: 'VEED Lip-Sync · 对口型',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['LIP-SYNC', 'AVATAR'],
    description: 'Fast budget lip-sync driving video/portrait mouth motion from dialogue audio ($0.013).',
    costTier: 'budget-10x',
    priceUsd: 0.013,
    priceUnit: 'request',
    priceLabel: '$0.013/次',
    supportedModes: ['lipsync'],
    supportsAudioOutput: true,
    aliases: ['lipsync', 'veed-lipsync'],
    featured: true,
  },
  {
    id: 'sync/lipsync-v3',
    name: 'Sync Lip-Sync V3',
    displayName: 'Sync Lip-Sync V3 · 精修',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['LIP-SYNC', 'FLAGSHIP'],
    description: 'Studio-grade facial & lip synchronization for close-up drama shots ($0.22).',
    costTier: 'flagship',
    priceUsd: 0.22,
    priceUnit: 'request',
    priceLabel: '$0.220/次',
    supportedModes: ['lipsync'],
    supportsAudioOutput: true,
    aliases: ['lipsync-v3', 'sync-lipsync'],
  },
  {
    id: 'atlascloud/image-upscaler',
    capabilities: { outscales: [2, 3, 4] },
    name: 'AtlasCloud Image Upscaler',
    displayName: 'Image Upscaler · 图片超分',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'image',
    categories: ['IMAGE-UPSCALE', 'IMAGE-TO-IMAGE'],
    description: 'High-clarity image upscaling and detail restoration ($0.01/img).',
    costTier: 'budget-10x',
    priceUsd: 0.01,
    priceUnit: 'image',
    priceLabel: '$0.010/张',
    supportedModes: ['upscale', 'image-to-image'],
    supportsReferenceImages: true,
    aliases: ['upscale-image', 'image-upscaler'],
    featured: true,
  },
  {
    id: 'atlascloud/video-upscaler',
    capabilities: { resolutions: ['1080p', '2k'], defaultResolution: '1080p' },
    name: 'AtlasCloud Video Upscaler',
    displayName: 'Video Upscaler · 视频超分',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['VIDEO-UPSCALE'],
    description: 'Crisp temporal video upscaling to 1080p or 2K ($0.018).',
    costTier: 'budget-10x',
    priceUsd: 0.018,
    priceUnit: 'request',
    priceLabel: '$0.018/次',
    supportedModes: ['upscale'],
    aliases: ['upscale-video', 'video-upscaler'],
    featured: true,
  },
  {
    id: 'alibaba/happywan/video-extend',
    name: 'Alibaba HappyWan Video Extend',
    displayName: 'HappyWan · 视频续写',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['VIDEO-EXTEND', 'BUDGET-10X'],
    description: 'Seamless shot extension continuing camera & character momentum ($0.045/s).',
    costTier: 'budget-10x',
    priceUsd: 0.045,
    priceUnit: 'second',
    priceLabel: '$0.045/s',
    supportedModes: ['video-extend'],
    defaultParams: { duration: 5 },
    aliases: ['extend', 'video-extend', 'happywan-extend'],
    featured: true,
  },
  {
    id: 'alibaba/wan-2.5/video-extend',
    name: 'Alibaba Wan 2.5 Video Extend',
    displayName: 'Wan 2.5 · 视频续写',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['VIDEO-EXTEND', 'STANDARD'],
    description: 'Wan 2.5 temporal video continuation ($0.052/s).',
    costTier: 'standard',
    priceUsd: 0.052,
    priceUnit: 'second',
    priceLabel: '$0.052/s',
    supportedModes: ['video-extend'],
    defaultParams: { duration: 5 },
    aliases: ['wan-extend'],
  },
  {
    id: 'minimax/h3-fast/reference-to-video',
    name: 'MiniMax H3 Fast (Ref2V)',
    displayName: 'H3 Fast Ref2V · 角色参考',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['REFERENCE-TO-VIDEO', 'CHARACTER-CONSISTENCY', 'BUDGET-10X'],
    description: 'Character-consistent reference-to-video generation ($0.044/s).',
    costTier: 'budget-10x',
    priceUsd: 0.044,
    priceUnit: 'second',
    priceLabel: '$0.044/s',
    supportedModes: ['reference-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16', resolution: '720p' },
    supportsReferenceImages: true,
    aliases: ['ref2v', 'h3-ref2v'],
    featured: true,
  },
  {
    id: 'black-forest-labs/flux-3/first-last-frame-to-video',
    name: 'FLUX 3 First-Last Frame',
    displayName: 'FLUX 3 · 首尾帧生视频',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'video',
    categories: ['FIRST-LAST-FRAME', 'IMAGE-TO-VIDEO', 'FLAGSHIP'],
    description: 'Precision start-to-end keyframe interpolation video ($0.17).',
    costTier: 'flagship',
    priceUsd: 0.17,
    priceUnit: 'request',
    priceLabel: '$0.170/次',
    supportedModes: ['first-last-frame', 'image-to-video'],
    defaultParams: { duration: 5, aspect_ratio: '9:16' },
    supportsFirstLastFrame: true,
    aliases: ['first-last', 'flux3-first-last'],
    featured: true,
  },

  // ======================== AUDIO / TTS / MUSIC / SFX ========================
  {
    id: 'google/gemini-2.5-flash-tts',
    name: 'Gemini 2.5 Flash TTS',
    displayName: 'Gemini 2.5 Flash TTS',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'audio',
    categories: ['TEXT-TO-SPEECH', 'VOICEOVER'],
    description: 'Fast expressive Chinese & English character dialogue TTS.',
    costTier: 'budget-10x',
    priceUsd: 0.004,
    priceUnit: 'request',
    priceLabel: '$0.004/次',
    supportedModes: ['text-to-speech'],
    aliases: ['gemini-tts', 'gemini-2.5-flash-tts'],
    featured: true,
  },
  {
    id: 'google/gemini-3.1-flash-tts',
    name: 'Gemini 3.1 Flash TTS',
    displayName: 'Gemini 3.1 Flash TTS',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'audio',
    categories: ['TEXT-TO-SPEECH', 'VOICEOVER'],
    description: 'Next-gen emotional voice acting & dramatic pacing.',
    costTier: 'budget-10x',
    priceUsd: 0.006,
    priceUnit: 'request',
    priceLabel: '$0.006/次',
    supportedModes: ['text-to-speech'],
    aliases: ['gemini-3.1-flash-tts'],
  },
  {
    id: 'alibaba/qwen-audio-3.1-tts-flash/text-to-speech',
    name: 'Qwen Audio 3.1 TTS Flash',
    displayName: 'Qwen Audio 3.1 TTS',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'audio',
    categories: ['TEXT-TO-SPEECH', 'CHINESE'],
    description: 'Natural Mandarin/Cantonese & emotional drama voiceover.',
    costTier: 'budget-10x',
    priceUsd: 0.003,
    priceUnit: 'request',
    priceLabel: '$0.003/次',
    supportedModes: ['text-to-speech'],
    aliases: ['qwen-tts'],
    featured: true,
  },
  {
    id: 'elevenlabs/v4-turbo/text-to-speech',
    name: 'ElevenLabs V4 Turbo TTS',
    displayName: 'ElevenLabs V4 Turbo',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'audio',
    categories: ['TEXT-TO-SPEECH', 'MULTILINGUAL'],
    description: 'Studio-grade multilingual voiceover.',
    costTier: 'standard',
    priceUsd: 0.015,
    priceUnit: 'request',
    priceLabel: '$0.015/次',
    supportedModes: ['text-to-speech'],
    aliases: ['elevenlabs-tts'],
  },
  {
    id: 'elevenlabs/sfx-v3/text-to-sound-effects',
    name: 'ElevenLabs SFX V3',
    displayName: 'ElevenLabs SFX V3',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'audio',
    categories: ['TEXT-TO-SFX', 'FOLEY'],
    description: 'Rain, footsteps, thunder, sword clash & scene ambiance SFX.',
    costTier: 'budget-10x',
    priceUsd: 0.01,
    priceUnit: 'request',
    priceLabel: '$0.010/次',
    supportedModes: ['text-to-sfx'],
    aliases: ['sfx-v3', 'elevenlabs-sfx'],
    featured: true,
  },
  {
    id: 'elevenlabs/music-v2.5/text-to-music',
    name: 'ElevenLabs Music V2.5',
    displayName: 'ElevenLabs Music V2.5',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'audio',
    categories: ['TEXT-TO-MUSIC', 'BGM'],
    description: 'Cinematic underscore and emotional drama background music.',
    costTier: 'standard',
    priceUsd: 0.025,
    priceUnit: 'request',
    priceLabel: '$0.025/首',
    supportedModes: ['text-to-music'],
    aliases: ['elevenlabs-music'],
  },
  {
    id: 'minimax/music-3.0',
    name: 'MiniMax Music 3.0',
    displayName: 'MiniMax Music 3.0',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'audio',
    categories: ['TEXT-TO-MUSIC', 'BGM'],
    description: 'High-impact drama & guofeng instrumental/vocal soundtrack.',
    costTier: 'budget-10x',
    priceUsd: 0.018,
    priceUnit: 'request',
    priceLabel: '$0.018/首',
    supportedModes: ['text-to-music'],
    aliases: ['minimax-music', 'music-3.0'],
  },
  {
    id: 'bytedance/seed-audio-1.5/text-to-audio',
    name: 'Seed Audio 1.5',
    displayName: 'Seed Audio 1.5',
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality: 'audio',
    categories: ['TEXT-TO-SFX', 'TEXT-TO-MUSIC'],
    description: 'Versatile scene soundscape & SFX generator.',
    costTier: 'budget-10x',
    priceUsd: 0.012,
    priceUnit: 'request',
    priceLabel: '$0.012/次',
    supportedModes: ['text-to-sfx', 'text-to-music'],
    aliases: ['seed-audio'],
  },
];

export { DEFAULT_MODEL_BY_MODALITY } from './model-defaults.ts';

export const MODEL_ALIASES: Record<string, string> = /* @__PURE__ */ (() => {
  const map: Record<string, string> = {
    happywan: 'alibaba/happywan/image-to-video',
    h3: 'minimax/h3/image-to-video',
    'h3-dev': 'minimax/h3-developer/image-to-video',
    'h3-developer': 'minimax/h3-developer/image-to-video',
    'h3-highspeed': 'minimax/h3-max-turbo/image-to-video',
    magi2: 'sand-ai/magi-2/image-to-video',
    'kling4.5': 'kwaivgi/kling-v3.0-pro/image-to-video',
    'kling-4.5': 'kwaivgi/kling-v3.0-pro/image-to-video',
    seedance: 'bytedance/seedance-2.5/image-to-video',
    'nano-banana-3': 'google/nano-banana-3/text-to-image',
    'gpt-image-2.6': 'openai/gpt-image-2.6-flare/text-to-image',
    'gpt-6.3-astra': 'openai/gpt-6.3-astra-codex',
    lipsync: 'veed/lipsync',
    'upscale-image': 'atlascloud/image-upscaler',
    'upscale-video': 'atlascloud/video-upscaler',
    extend: 'alibaba/happywan/video-extend',
    ref2v: 'minimax/h3-fast/reference-to-video',
    'first-last': 'black-forest-labs/flux-3/first-last-frame-to-video',
  };
  for (const model of CURATED_MODELS) {
    if (model.aliases) {
      for (const alias of model.aliases) {
        map[alias.toLowerCase()] = model.id;
      }
    }
  }
  return map;
})();

// Approximate pricing reference mapping for OpenDesign AMR / Link model IDs.
const OPENDESIGN_COST_MODEL_MAP: Record<string, string> = {
  'doubao-seedance-2-5-260628': 'bytedance/seedance-2.5/image-to-video',
  'doubao-seedance-2-5-flash-261115': 'bytedance/seedance-2.5-flash/image-to-video',
  'kling-4.5-preview': 'kwaivgi/kling-v3.0-pro/image-to-video',
  'seedream-5.0-flash': 'bytedance/seedream-v5.0-flash/text-to-image',
  'seedream-5.0-pro': 'bytedance/seedream-v5.0-flash/text-to-image',
  'seedream-5.5': 'bytedance/seedream-v5.0-flash/text-to-image',
  'gpt-image-2': 'openai/gpt-image-2.6-flare/text-to-image',
};

export function resolveModelAlias(idOrAlias: string): string {
  const trimmed = idOrAlias.trim();
  if (!trimmed) return trimmed;
  const direct = CURATED_MODELS.find((m) => m.id === trimmed);
  if (direct) return direct.id;
  return MODEL_ALIASES[trimmed.toLowerCase()] ?? trimmed;
}

export function findCuratedModel(idOrAlias: string): ModelDescriptor | undefined {
  const resolved = resolveModelAlias(idOrAlias);
  return CURATED_MODELS.find((model) => model.id === resolved);
}

export function atlasUpscalerForNode(
  type: NodeType,
  data: Pick<CanvasNodeData, 'model' | 'providerId' | 'mode'>,
  models?: readonly ModelDescriptor[],
) {
  const id = atlasUpscalerId(type, data);
  if (!id) return;
  return models?.find(model => model.id === id && model.providerKind === 'atlascloud') ?? findCuratedModel(id);
}

export function validUpscaleSpec(model: ModelDescriptor, resolution: unknown, outscale?: unknown): boolean {
  if (model.modality === 'image') {
    return resolution === undefined && (model.capabilities?.outscales ?? []).some(scale => scale === (outscale ?? 2));
  }
  const target = resolution ?? '1080p';
  return typeof target === 'string' && Boolean(model.capabilities?.resolutions?.some(
    value => value.toLowerCase() === target.trim().toLowerCase(),
  ));
}

export function findPricingModel(idOrAlias: string): ModelDescriptor | undefined {
  const trimmed = idOrAlias.trim();
  const bare = trimmed.startsWith('opendesign:') ? trimmed.slice('opendesign:'.length).trim() : trimmed;
  const direct = findCuratedModel(bare);
  if (direct) return direct;
  const costMapped = OPENDESIGN_COST_MODEL_MAP[bare.toLowerCase()];
  return costMapped ? CURATED_MODELS.find((m) => m.id === costMapped) : undefined;
}

function positiveFinite(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function isLiteModelId(id: string): boolean {
  return /-lite(?:$|\/)/i.test(id.trim());
}

type GenerationQuantity = { durationSec?: number; count?: number; charCount?: number; totalTokens?: number; resolution?: string };
type PricedModel = Pick<ModelDescriptor, 'modality' | 'priceUsd' | 'priceUnit' | 'priceUsdByResolution' | 'capabilities'> & { id?: string };

export function audioPriceUnit(raw: string) {
  const unit = raw.toLowerCase().replace(/[\s,_-]/g, '').replace(/^per/, '');
  if (/^(?:1k|1000)char(?:acter)?s?$/.test(unit)) return '1k-chars';
  if (/^char(?:acter)?s?$/.test(unit)) return 'character';
  if (/^(?:s|sec(?:ond)?s?)$/.test(unit)) return 'second';
  if (/^(?:audio)?min(?:ute)?s?$/.test(unit)) return 'minute';
  if (/^(?:task|run|request)$/.test(unit)) return 'request';
}

export function audioPrice(priceUsd: number, unit: string): Pick<ModelDescriptor, 'priceUsd' | 'priceUnit'> {
  const priceUnit = audioPriceUnit(unit);
  if (!priceUnit || !Number.isFinite(priceUsd) || priceUsd <= 0) return {};
  return priceUnit === 'minute' ? { priceUsd: priceUsd / 60, priceUnit: 'second' } : { priceUsd, priceUnit };
}

export function quoteModelGenerationCostUsd(
  model: PricedModel,
  opts: GenerationQuantity = {},
): number | undefined {
  const { priceUnit, modality, priceUsdByResolution, capabilities } = model;
  const resolution = (opts.resolution ?? capabilities?.defaultResolution)?.trim().toLowerCase();
  const checkSpec = priceUsdByResolution || (model.id && isLiteModelId(model.id));
  if (checkSpec && resolution && capabilities?.resolutions?.length &&
      !capabilities.resolutions.some(value => value.toLowerCase() === resolution)) return;
  const priceUsd = priceUsdByResolution && resolution ? priceUsdByResolution[resolution] : model.priceUsd;
  if (priceUsd === undefined || !Number.isFinite(priceUsd) || priceUsd <= 0) return;
  const count = Math.max(1, positiveFinite(opts.count, 1));
  let quantity = count;
  switch (priceUnit) {
    case 'character':
    case '1k-chars':
      if (opts.charCount === undefined || !Number.isSafeInteger(opts.charCount) || opts.charCount <= 0) return;
      quantity *= opts.charCount / (priceUnit === '1k-chars' ? 1000 : 1);
      break;
    case 'second':
      if (checkSpec && capabilities?.durations?.length && opts.durationSec !== undefined &&
          !capabilities.durations.includes(opts.durationSec)) return;
      quantity *= positiveFinite(opts.durationSec, modality === 'video' ? capabilities?.defaultDuration ?? 5 : 0);
      break;
    case '1m-tokens':
      if (modality !== 'text') return;
      quantity *= Math.max(500, positiveFinite(opts.totalTokens, 2000)) / 1_000_000;
      break;
    case 'image':
      if (modality !== 'image') return;
      break;
    case 'request':
      break;
    default:
      return;
  }
  const cost = priceUsd * quantity;
  if (!Number.isFinite(cost) || cost <= 0) return;
  if (modality === 'audio') return Number(cost.toPrecision(12));
  return Number(cost.toFixed(priceUnit === '1m-tokens' ? 5 : 4));
}

export function computeEstimatedCostUsd(modelId: string, opts: GenerationQuantity = {}): number {
  const model = findPricingModel(modelId);
  return model ? quoteModelGenerationCostUsd(model, opts) ?? 0 : 0;
}

export function estimateModelGenerationCostUsd(
  model: PricedModel & Pick<ModelDescriptor, 'id' | 'providerKind'>,
  opts: GenerationQuantity & { actualCostUsd?: number } = {},
): number {
  if (typeof opts.actualCostUsd === 'number' && Number.isFinite(opts.actualCostUsd) && opts.actualCostUsd >= 0) {
    return Number(opts.actualCostUsd.toFixed(5));
  }
  if (model.modality === 'audio' || model.priceUsd !== undefined || model.priceUnit !== undefined || isLiteModelId(model.id)) {
    return quoteModelGenerationCostUsd(model, opts) ?? 0;
  }

  const fromCurated = computeEstimatedCostUsd(model.id, opts);
  if (fromCurated > 0) return fromCurated;

  if (model.providerKind === 'opendesign-account') {
    const count = Math.max(1, positiveFinite(opts.count, 1));
    switch (model.modality) {
      case 'video':
        return Number((0.045 * positiveFinite(opts.durationSec, 5) * count).toFixed(4));
      case 'image':
        return Number((0.02 * count).toFixed(4));
      case 'text': {
        const tokens = Math.max(500, positiveFinite(opts.totalTokens, 2000));
        return Number(((0.5 / 1_000_000) * tokens * count).toFixed(5));
      }
    }
  }
  return 0;
}

export const FLAGSHIP_VIDEO_BENCHMARK_USD_PER_SEC = 0.125; // Seedance 2.5 baseline

export function getCostSavingsBadge(tier: CostTier, priceUsd?: number, modality?: ModelModality): string | undefined {
  if (tier === 'budget-10x') {
    if (modality === 'video' && priceUsd && priceUsd <= 0.025) return '1/5~1/10 价';
    return '高性价比';
  }
  if (tier === 'flagship') return '旗舰';
  return undefined;
}
