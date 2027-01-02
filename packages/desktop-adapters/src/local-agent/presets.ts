import type {
  ByokMediaModality,
  ByokMediaProviderId,
  ByokTextProtocol,
  LocalAgentModelOption,
} from "@open-design/bridge-contract";

export interface ByokTextProviderPreset {
  readonly id: string;
  readonly label: string;
  readonly protocol: ByokTextProtocol;
  readonly defaultBaseUrl: string;
  readonly defaultModel: string;
  readonly requiresApiKey: boolean;
  readonly recommendedModels: readonly LocalAgentModelOption[];
}

export interface ByokMediaProviderPreset {
  readonly providerId: ByokMediaProviderId;
  readonly label: string;
  readonly defaultBaseUrl: string;
  readonly defaultModel: string;
  readonly defaultModelsByModality?: Partial<Record<ByokMediaModality, string>>;
  readonly modalities: readonly ByokMediaModality[];
  readonly authStyle: "bearer" | "key" | "x-goog-api-key" | "xi-api-key";
  readonly visibility: "primary" | "legacy";
  readonly legacyNote: string;
}

export const BYOK_TEXT_PROVIDER_PRESETS: readonly ByokTextProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    protocol: "openai",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-5",
    requiresApiKey: true,
    recommendedModels: [
      { id: "gpt-5", label: "GPT-5" },
      { id: "gpt-5-mini", label: "GPT-5 Mini" },
      { id: "gpt-4.1", label: "GPT-4.1" },
    ],
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    protocol: "anthropic",
    defaultBaseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-5",
    requiresApiKey: true,
    recommendedModels: [
      { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
      { id: "claude-opus-4-1", label: "Claude Opus 4.1" },
      { id: "claude-3-7-sonnet-latest", label: "Claude 3.7 Sonnet" },
    ],
  },
  {
    id: "minimax",
    label: "MiniMax",
    protocol: "openai",
    defaultBaseUrl: "https://api.minimax.io/v1",
    defaultModel: "MiniMax-M4",
    requiresApiKey: true,
    recommendedModels: [
      { id: "MiniMax-M4", label: "MiniMax M4" },
      { id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash" },
      { id: "MiniMax-M1", label: "MiniMax M1" },
    ],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    protocol: "openai",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "anthropic/claude-sonnet-4.5",
    requiresApiKey: true,
    recommendedModels: [
      { id: "anthropic/claude-sonnet-4.5", label: "Claude Sonnet 4.5" },
      { id: "openai/gpt-5", label: "OpenAI GPT-5" },
      { id: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro" },
    ],
  },
  {
    id: "kimi",
    label: "Kimi (Moonshot)",
    protocol: "openai",
    defaultBaseUrl: "https://api.moonshot.cn/v1",
    defaultModel: "kimi-k3.1-pro",
    requiresApiKey: true,
    recommendedModels: [
      { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro" },
      { id: "kimi-k3.2-flash", label: "Kimi K3.2 Flash" },
      { id: "kimi-k2.7-code", label: "Kimi K2.7 Code" },
    ],
  },
  {
    id: "zhipu",
    label: "Zhipu GLM",
    protocol: "openai",
    defaultBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-4-flash",
    requiresApiKey: true,
    recommendedModels: [
      { id: "glm-4-flash", label: "GLM-4 Flash" },
      { id: "glm-4.5-air", label: "GLM-4.5 Air" },
      { id: "glm-5", label: "GLM-5" },
    ],
  },
  {
    id: "siliconflow",
    label: "SiliconFlow",
    protocol: "openai",
    defaultBaseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "deepseek-ai/DeepSeek-V3",
    requiresApiKey: true,
    recommendedModels: [
      { id: "deepseek-ai/DeepSeek-V3", label: "DeepSeek V3" },
      { id: "Qwen/Qwen2.5-72B-Instruct", label: "Qwen 2.5 72B" },
    ],
  },
  {
    id: "google-ai-studio",
    label: "Google Gemini",
    protocol: "google",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-2.5-pro",
    requiresApiKey: true,
    recommendedModels: [
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
    ],
  },
  {
    id: "volcengine",
    label: "Volcengine Ark (Doubao)",
    protocol: "openai",
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    defaultModel: "doubao-seed-2-1-pro-260915",
    requiresApiKey: true,
    recommendedModels: [
      { id: "doubao-seed-2-1-pro-260915", label: "Doubao Seed 2.1 Pro" },
      { id: "doubao-seed-2-1-lite-260915", label: "Doubao Seed 2.1 Lite" },
      { id: "deepseek-v4-1-flash-261214", label: "Ark DeepSeek V4.1 Flash" },
    ],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    protocol: "openai",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    requiresApiKey: true,
    recommendedModels: [
      { id: "deepseek-chat", label: "DeepSeek V3" },
      { id: "deepseek-reasoner", label: "DeepSeek R1" },
    ],
  },
  {
    id: "ollama",
    label: "Ollama (Local)",
    protocol: "ollama",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "qwen3:32b",
    requiresApiKey: false,
    recommendedModels: [
      { id: "qwen3:32b", label: "Qwen3 32B" },
      { id: "llama3.3:70b", label: "Llama 3.3 70B" },
    ],
  },
  {
    id: "custom-openai",
    label: "Custom OpenAI-Compatible",
    protocol: "openai",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-5",
    requiresApiKey: true,
    recommendedModels: [],
  },
];

/**
 * Curated multimodal BYOK catalog:
 * - `visibility: "primary"` (6 providers): live-verified or core OpenAI/Google/OpenRouter slots shown in Settings.
 * - `visibility: "legacy"` (8 providers): kept solely for seamless read-only migration from Open Design 0.27.x;
 *   hidden from Settings unless the user already has a migrated/configured key for that slot.
 */
export const BYOK_MEDIA_PROVIDER_PRESETS: readonly ByokMediaProviderPreset[] = [
  {
    providerId: "minimax",
    label: "MiniMax (Image / Audio / Hailuo)",
    defaultBaseUrl: "https://api.minimax.io/v1",
    defaultModel: "image-01",
    defaultModelsByModality: {
      audio: "speech-02-turbo",
      video: "MiniMax-Hailuo-02",
    },
    modalities: ["image", "audio", "video"],
    authStyle: "bearer",
    visibility: "primary",
    legacyNote: "International default (api.minimax.io); China keys can use https://api.minimax.chat/v1.",
  },
  {
    providerId: "volcengine",
    label: "Volcengine Ark (Seedream / Seedance)",
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    defaultModel: "doubao-seedream-4-0-20260415",
    defaultModelsByModality: {
      video: "doubao-seedance-1-0-pro-250528",
    },
    modalities: ["image", "video"],
    authStyle: "bearer",
    visibility: "primary",
    legacyNote: "Supports Ark Seedream image generation and Seedance async video tasks.",
  },
  {
    providerId: "openai",
    label: "OpenAI (Image / TTS)",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-image-1",
    defaultModelsByModality: {
      audio: "gpt-4o-mini-tts",
    },
    modalities: ["image", "audio"],
    authStyle: "bearer",
    visibility: "primary",
    legacyNote: "Supports OpenAI Images and Audio Speech endpoints (video generation is not enabled).",
  },
  {
    providerId: "openrouter",
    label: "OpenRouter (Multimodal)",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "google/gemini-2.5-flash-image-preview",
    modalities: ["image"],
    authStyle: "bearer",
    visibility: "primary",
    legacyNote: "Chat completions image generation via OpenRouter modalities.",
  },
  {
    providerId: "nanobanana",
    label: "Google Gemini (Image / Veo)",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-2.5-flash-image-preview",
    defaultModelsByModality: {
      video: "veo-2.0-generate-001",
    },
    modalities: ["image", "video"],
    authStyle: "x-goog-api-key",
    visibility: "primary",
    legacyNote: "Supports Google Gemini native image output and Veo video endpoints.",
  },
  {
    providerId: "custom-image",
    label: "Custom OpenAI-Compatible Image",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-image-1",
    modalities: ["image"],
    authStyle: "bearer",
    visibility: "primary",
    legacyNote: "Any OpenAI-compatible /images/generations endpoint (e.g. SiliconFlow, custom gateways).",
  },
  {
    providerId: "grok",
    label: "xAI Grok (Aurora / Imagine)",
    defaultBaseUrl: "https://api.x.ai/v1",
    defaultModel: "grok-2-image",
    modalities: ["image"],
    authStyle: "bearer",
    visibility: "legacy",
    legacyNote: "Legacy 0.27.x xAI Grok image adapter (video is not enabled).",
  },
  {
    providerId: "imagerouter",
    label: "ImageRouter",
    defaultBaseUrl: "https://api.imagerouter.io/v1",
    defaultModel: "openai/gpt-image-1",
    modalities: ["image"],
    authStyle: "bearer",
    visibility: "legacy",
    legacyNote: "Legacy 0.27.x ImageRouter gateway adapter (image only).",
  },
  {
    providerId: "fal",
    label: "fal.ai (Flux / Kling / Video / Audio)",
    defaultBaseUrl: "https://queue.fal.run",
    defaultModel: "fal-ai/flux/schnell",
    modalities: ["image", "video", "audio"],
    authStyle: "key",
    visibility: "legacy",
    legacyNote: "Legacy 0.27.x fal.ai queue adapter.",
  },
  {
    providerId: "leonardo",
    label: "Leonardo AI",
    defaultBaseUrl: "https://cloud.leonardo.ai/api/rest/v1",
    defaultModel: "b24e16ff-06e3-43eb-8d33-4416c2d75876",
    modalities: ["image"],
    authStyle: "bearer",
    visibility: "legacy",
    legacyNote: "Legacy 0.27.x Leonardo adapter.",
  },
  {
    providerId: "elevenlabs",
    label: "ElevenLabs (TTS / SFX)",
    defaultBaseUrl: "https://api.elevenlabs.io/v1",
    defaultModel: "eleven_multilingual_v2",
    modalities: ["audio"],
    authStyle: "xi-api-key",
    visibility: "legacy",
    legacyNote: "Legacy 0.27.x ElevenLabs TTS adapter.",
  },
  {
    providerId: "fishaudio",
    label: "Fish Audio (TTS)",
    defaultBaseUrl: "https://api.fish.audio/v1",
    defaultModel: "speech-1.6",
    modalities: ["audio"],
    authStyle: "bearer",
    visibility: "legacy",
    legacyNote: "Legacy 0.27.x Fish Audio TTS adapter.",
  },
  {
    providerId: "senseaudio",
    label: "SenseAudio (TTS / Voice)",
    defaultBaseUrl: "https://api.senseaudio.cn/v1",
    defaultModel: "senseaudio-tts-v1",
    modalities: ["audio"],
    authStyle: "bearer",
    visibility: "legacy",
    legacyNote: "Legacy 0.27.x SenseAudio adapter.",
  },
  {
    providerId: "aihubmix",
    label: "AIHubMix (Multimodal Gateway)",
    defaultBaseUrl: "https://aihubmix.com/v1",
    defaultModel: "gpt-image-1",
    defaultModelsByModality: {
      audio: "gpt-4o-mini-tts",
    },
    modalities: ["image", "audio"],
    authStyle: "bearer",
    visibility: "legacy",
    legacyNote: "Legacy 0.27.x AIHubMix image and speech gateway adapter (video is not enabled).",
  },
];

export const BYOK_MEDIA_PRESET_MAP: ReadonlyMap<ByokMediaProviderId, ByokMediaProviderPreset> = new Map(
  BYOK_MEDIA_PROVIDER_PRESETS.map((preset) => [preset.providerId, preset]),
);

export const BYOK_TEXT_PRESET_MAP: ReadonlyMap<string, ByokTextProviderPreset> = new Map(
  BYOK_TEXT_PROVIDER_PRESETS.map((preset) => [preset.id, preset]),
);

export function getMediaPreset(providerId: ByokMediaProviderId): ByokMediaProviderPreset {
  return BYOK_MEDIA_PRESET_MAP.get(providerId) ?? BYOK_MEDIA_PROVIDER_PRESETS[0]!;
}
