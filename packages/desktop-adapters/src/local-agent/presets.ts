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
  readonly modalities: readonly ByokMediaModality[];
  readonly authStyle: "bearer" | "key" | "x-goog-api-key" | "xi-api-key";
  readonly legacyNote: string;
}

export const BYOK_TEXT_PROVIDER_PRESETS: readonly ByokTextProviderPreset[] = [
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
    defaultModel: "doubao-seed-1-6-250615",
    requiresApiKey: true,
    recommendedModels: [
      { id: "doubao-seed-1-6-250615", label: "Doubao Seed 1.6" },
      { id: "deepseek-v3-250324", label: "Ark DeepSeek V3" },
    ],
  },
  {
    id: "aihubmix",
    label: "AIHubMix",
    protocol: "aihubmix",
    defaultBaseUrl: "https://aihubmix.com/v1",
    defaultModel: "gpt-5",
    requiresApiKey: true,
    recommendedModels: [
      { id: "gpt-5", label: "GPT-5" },
      { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
    ],
  },
  {
    id: "azure",
    label: "Azure OpenAI",
    protocol: "azure",
    defaultBaseUrl: "https://your-resource.openai.azure.com",
    defaultModel: "gpt-4.1",
    requiresApiKey: true,
    recommendedModels: [{ id: "gpt-4.1", label: "Deployment gpt-4.1" }],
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
 * Clean catalog of all 14 legacy Open Design 0.27.x multimodal BYOK providers.
 */
export const BYOK_MEDIA_PROVIDER_PRESETS: readonly ByokMediaProviderPreset[] = [
  {
    providerId: "openai",
    label: "OpenAI (Image / TTS / Sora)",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-image-1",
    modalities: ["image", "audio", "video"],
    authStyle: "bearer",
    legacyNote: "Supports OpenAI Images, Audio Speech, and Sora video endpoints.",
  },
  {
    providerId: "volcengine",
    label: "Volcengine Ark (Seedream / Seedance)",
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    defaultModel: "doubao-seedream-3-0-t2i-250415",
    modalities: ["image", "video"],
    authStyle: "bearer",
    legacyNote: "Supports Ark Seedream image generation and Seedance async video tasks.",
  },
  {
    providerId: "grok",
    label: "xAI Grok (Aurora / Imagine)",
    defaultBaseUrl: "https://api.x.ai/v1",
    defaultModel: "grok-2-image",
    modalities: ["image", "video"],
    authStyle: "bearer",
    legacyNote: "Supports xAI Grok image and video generation APIs.",
  },
  {
    providerId: "nanobanana",
    label: "Google Gemini / Imagen (NanoBanana)",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-2.5-flash-image-preview",
    modalities: ["image", "video"],
    authStyle: "x-goog-api-key",
    legacyNote: "Supports Google Gemini native image output and Veo video endpoints.",
  },
  {
    providerId: "imagerouter",
    label: "ImageRouter",
    defaultBaseUrl: "https://api.imagerouter.io/v1",
    defaultModel: "openai/gpt-image-1",
    modalities: ["image", "video"],
    authStyle: "bearer",
    legacyNote: "Aggregated multi-vendor image/video gateway.",
  },
  {
    providerId: "openrouter",
    label: "OpenRouter (Multimodal)",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "google/gemini-2.5-flash-image-preview",
    modalities: ["image"],
    authStyle: "bearer",
    legacyNote: "Chat completions image generation via OpenRouter modalities.",
  },
  {
    providerId: "custom-image",
    label: "Custom OpenAI-Compatible Image",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-image-1",
    modalities: ["image"],
    authStyle: "bearer",
    legacyNote: "Any custom endpoint implementing /images/generations.",
  },
  {
    providerId: "fal",
    label: "fal.ai (Flux / Kling / Video / Audio)",
    defaultBaseUrl: "https://queue.fal.run",
    defaultModel: "fal-ai/flux/schnell",
    modalities: ["image", "video", "audio"],
    authStyle: "key",
    legacyNote: "Queue-backed Flux, Kling, Veo, and audio generation.",
  },
  {
    providerId: "leonardo",
    label: "Leonardo AI",
    defaultBaseUrl: "https://cloud.leonardo.ai/api/rest/v1",
    defaultModel: "b24e16ff-06e3-43eb-8d33-4416c2d75876",
    modalities: ["image"],
    authStyle: "bearer",
    legacyNote: "Leonardo Phoenix / Lightning async generation.",
  },
  {
    providerId: "minimax",
    label: "MiniMax (Hailuo / T2A / Image)",
    defaultBaseUrl: "https://api.minimax.chat/v1",
    defaultModel: "image-01",
    modalities: ["image", "video", "audio"],
    authStyle: "bearer",
    legacyNote: "Supports MiniMax image-01, Hailuo video, and speech-02 TTS.",
  },
  {
    providerId: "elevenlabs",
    label: "ElevenLabs (TTS / SFX)",
    defaultBaseUrl: "https://api.elevenlabs.io/v1",
    defaultModel: "eleven_multilingual_v2",
    modalities: ["audio"],
    authStyle: "xi-api-key",
    legacyNote: "High-fidelity TTS and sound-effects synthesis.",
  },
  {
    providerId: "fishaudio",
    label: "Fish Audio (TTS)",
    defaultBaseUrl: "https://api.fish.audio/v1",
    defaultModel: "speech-1.6",
    modalities: ["audio"],
    authStyle: "bearer",
    legacyNote: "Fish Audio multilingual text-to-speech.",
  },
  {
    providerId: "senseaudio",
    label: "SenseAudio (TTS / Voice)",
    defaultBaseUrl: "https://api.senseaudio.cn/v1",
    defaultModel: "senseaudio-tts-v1",
    modalities: ["audio"],
    authStyle: "bearer",
    legacyNote: "SenseAudio speech synthesis endpoint.",
  },
  {
    providerId: "aihubmix",
    label: "AIHubMix (Multimodal Gateway)",
    defaultBaseUrl: "https://aihubmix.com/v1",
    defaultModel: "gpt-image-1",
    modalities: ["image", "audio", "video"],
    authStyle: "bearer",
    legacyNote: "Unified OpenAI-compatible multimodal gateway.",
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
