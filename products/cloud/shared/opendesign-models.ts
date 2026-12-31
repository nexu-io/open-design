import { NB3_LITE_MODEL } from './signup-grant.ts';
import type { Modality } from './gateway.ts';
import { getAmrImageReferenceCap } from './amr-media-contract.ts';

/**
 * Models served by an OpenDesign API key, in menu order. Source: the "OpenDesign API multimodal model list"
 * (2026-11-17). The live Cloud catalogue still decides capabilities once a key is configured.
 */
// Preview only, checked against AMR's public input schema on 2026-12-09.
const nb3LitePreview = {
  sizes: ['1K'],
  profiles: {
    generations: {
      profiles: ['1:1', '3:2', '2:3', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '4:1', '1:4', '8:1', '1:8']
        .map(aspect_ratio => ({ aspect_ratio, resolution: '1K' })),
      default: { aspect_ratio: '1:1', resolution: '1K' },
    },
  },
};
export const openDesignModels: readonly { modelId: string; label: string; modality: Modality; mode: string; placeholder?: boolean; nativeOptions?: Record<string, unknown> }[] = [
  { modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare', modality: 'image', mode: 'text-to-image' },
  { modelId: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst', modality: 'image', mode: 'text-to-image' },
  { modelId: 'seedream-5.5', label: 'Seedream 5.5', modality: 'image', mode: 'text-to-image' },
  { modelId: 'seedream-5.0-flash', label: 'Seedream 5.0 Flash', modality: 'image', mode: 'text-to-image' },
  { modelId: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5', modality: 'video', mode: 'text-to-video' },
  { modelId: 'doubao-seedance-2-6-261215', label: 'Seedance 2.6', modality: 'video', mode: 'text-to-video' },
  { modelId: 'magi-2', label: 'Magi-2', modality: 'video', mode: 'text-to-video', placeholder: false },
  { modelId: 'doubao-seedance-2-5-flash-261115', label: 'Seedance 2.5 Flash', modality: 'video', mode: 'text-to-video' },
  { modelId: 'wan-2.7', label: 'Wan 2.7', modality: 'video', mode: 'text-to-video' },
  { modelId: 'elevenlabs-v3', label: 'ElevenLabs V3', modality: 'audio', mode: 'text-to-speech' },
  { modelId: 'byteplus-tts-2', label: 'BytePlus Seed Speech', modality: 'audio', mode: 'text-to-speech' },
  // The Cloud catalogue does not list its music model yet, so discovery would otherwise show no music.
  { modelId: 'elevenlabs-music-v2', label: 'ElevenLabs Music V2', modality: 'audio', mode: 'text-to-audio' },
  { modelId: 'elevenlabs-sound-v3', label: 'ElevenLabs SFX V3', modality: 'audio', mode: 'text-to-audio' },
  { modelId: 'elevenlabs-sound-effects-v3', label: 'ElevenLabs Sound Effects v3', modality: 'audio', mode: 'text-to-audio' },
  { modelId: NB3_LITE_MODEL, label: 'Nano Banana 3 Lite', modality: 'image', mode: 'text-to-image', placeholder: false, nativeOptions: nb3LitePreview },
];

export const flagshipImageFamilies = [
  /^gpt-image-2[.-]6(?:-|$)/,
  /^seedream-5[.-]5$/,
  /^nano-banana-2[.-]1$/,
  /^nano-banana-2(?:[.-]0)?$/,
  /^gpt-image-2(?:[.-]0)?$/,
  /^seedream-5[.-]0-pro$/,
  /^seedream-5[.-]0-flash$/,
  /^seedream-5[.-]0$/,
  /^nano-banana-2-lite$/,
];
const flagshipImageLabels = ['GPT Image 2.6', 'Seedream 5.5', 'Nano Banana 2.1', 'Nano Banana 2', 'GPT Image 2', 'Seedream 5.0 Pro', 'Seedream 5.0 Flash', 'Seedream 5.0', 'Nano Banana 2 Lite'];

export function flagshipImageLabel(name: string) {
  const family = flagshipImageFamilies.findIndex(pattern => pattern.test(name));
  const label = flagshipImageLabels[family];
  if (family !== 0) return label;
  const variant = name.match(/(?:-|\.)6-(.+)$/)?.[1];
  return variant ? label + ' ' + variant.split('-').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(' ') : label;
}

const KNOWN_OPENDESIGN_MODEL_LABELS: Record<string, string> = {
  'nano-banana-3': 'Nano Banana 3',
  'nano-banana-3-pro': 'Nano Banana 3 Pro',
  'nano-banana-3-lite': 'Nano Banana 3 Lite',
};

export const openDesignModelLabel = (modelId: string) =>
  openDesignModels.find(model => model.modelId === modelId)?.label
  ?? KNOWN_OPENDESIGN_MODEL_LABELS[modelId.trim().toLowerCase()]
  ?? flagshipImageLabel(modelId.trim().toLowerCase());

/**
 * Compact top-tier fallback ranking (Plan A: speed + production stability + cost) used ONLY when
 * neither the user (Settings route) nor the caller (`model`) specifies a model and no capability
 * preset pins a dedicated model.
 *
 * Only the top 2–3 workhorse models per modality are listed here; there is no full catalog table
 * or legacy model blacklist to maintain. All other current and newly onboarded models stay in
 * discovery with their server-published `description`, `recommendedCapabilities`, and
 * `maxInputImages` so agents can choose specialized or newly launched models directly.
 */
const DEFAULT_TEXT_TO_IMAGE_ORDER: readonly string[] = [
  'seedream-5.0-flash',
  'seedream-5.5',
  'gpt-image-2.6-flare',
];

const DEFAULT_IMAGE_EDIT_ORDER: readonly string[] = [
  'seedream-5.0-flash',
  'gpt-image-2.6-flare',
  'gpt-image-2.6-sunburst',
];

const DEFAULT_VIDEO_ORDER: readonly string[] = [
  'doubao-seedance-2-5-flash-261115',
  'magi-2',
  'doubao-seedance-2-5-260628',
];

const DEFAULT_SPEECH_ORDER: readonly string[] = [
  'elevenlabs-v3',
  'byteplus-tts-2',
];

const DEFAULT_AUDIO_ORDER: readonly string[] = [
  'elevenlabs-music-v2',
  'elevenlabs-sound-v3',
  'elevenlabs-sound-effects-v3',
];

// Unified audio order for modality-level fallback (`status()` / `listModels()`) so speech models
// stay ahead of music/SFX instead of tying at rank 0 and falling back to lexicographical sort.
const DEFAULT_COMBINED_AUDIO_ORDER: readonly string[] = [
  ...DEFAULT_SPEECH_ORDER,
  ...DEFAULT_AUDIO_ORDER,
];

const IMAGE_EDIT_CAPABILITY_IDS = new Set(['image-edit', 'remove-background', 'image-blend', 'relight', 'character']);
const SPEECH_CAPABILITY_IDS = new Set(['speech', 'voice-clone', 'voice-changer', 'dubbing']);

const UNRANKED_MODEL_RANK = Number.MAX_SAFE_INTEGER;

export function defaultGatewayProviderRank(providerId: string): number {
  if (providerId === 'account') return 0;
  if (providerId === 'opendesign') return 1;
  return 2;
}

export function defaultModelPriorityRank(
  model: { modelId: string; modality: Modality | string; mode?: string },
  capabilityId?: string,
): number {
  const id = model.modelId;
  let order: readonly string[] | undefined;
  if (model.modality === 'image') {
    order = capabilityId && IMAGE_EDIT_CAPABILITY_IDS.has(capabilityId)
      ? DEFAULT_IMAGE_EDIT_ORDER
      : DEFAULT_TEXT_TO_IMAGE_ORDER;
  } else if (model.modality === 'video') {
    order = DEFAULT_VIDEO_ORDER;
  } else if (model.modality === 'audio') {
    if (capabilityId) {
      order = SPEECH_CAPABILITY_IDS.has(capabilityId) || model.mode === 'text-to-speech'
        ? DEFAULT_SPEECH_ORDER
        : DEFAULT_AUDIO_ORDER;
    } else {
      order = DEFAULT_COMBINED_AUDIO_ORDER;
    }
  }
  if (order) {
    const idx = order.indexOf(id);
    if (idx !== -1) return idx;
  }
  return UNRANKED_MODEL_RANK;
}

export function compareModelsByDefaultPriority<T extends { id: string; provider: string; modelId: string; modality: Modality | string; mode?: string }>(
  a: T,
  b: T,
  options: {
    capabilityId?: string;
    recommendedModelId?: string;
    preferredModelIds?: readonly string[];
    providerRank?: (providerId: string) => number;
  } = {},
): number {
  if (options.recommendedModelId) {
    const aRec = a.modelId === options.recommendedModelId ? 0 : 1;
    const bRec = b.modelId === options.recommendedModelId ? 0 : 1;
    if (aRec !== bRec) return aRec - bRec;
  }
  const rankProvider = options.providerRank ?? defaultGatewayProviderRank;
  const pDiff = rankProvider(a.provider) - rankProvider(b.provider);
  if (pDiff !== 0) return pDiff;
  if (options.preferredModelIds?.length) {
    const aIdx = options.preferredModelIds.indexOf(a.modelId);
    const bIdx = options.preferredModelIds.indexOf(b.modelId);
    const aRank = aIdx === -1 ? Number.MAX_SAFE_INTEGER : aIdx;
    const bRank = bIdx === -1 ? Number.MAX_SAFE_INTEGER : bIdx;
    if (aRank !== bRank) return aRank - bRank;
  }
  const mDiff = defaultModelPriorityRank(a, options.capabilityId) - defaultModelPriorityRank(b, options.capabilityId);
  if (mDiff !== 0) return mDiff;
  return a.id.localeCompare(b.id);
}

/**
 * Reorder models by Plan A priority strictly *in place* within each provider's existing array slots,
 * preserving exact row-by-row interleaving across providers (so cached BYOK rows cannot push built-in
 * models out of paginated windows like Super Agent's 80-row slice, and local Codex / working BYOK
 * keep their exact precedence in `status()` and `listModels()`).
 */
export function sortModelsWithinProviders<T extends { id: string; provider: string; modelId: string; modality: Modality | string; mode?: string }>(
  models: readonly T[],
): T[] {
  const buckets = new Map<string, { indices: number[]; items: T[] }>();
  models.forEach((model, index) => {
    // Only reorder OpenDesign/account catalogues; keep BYOK/local provider rows in their exact original positions.
    if (model.provider !== 'account' && model.provider !== 'opendesign') return;
    let bucket = buckets.get(model.provider);
    if (!bucket) {
      bucket = { indices: [], items: [] };
      buckets.set(model.provider, bucket);
    }
    bucket.indices.push(index);
    bucket.items.push(model);
  });
  const result = [...models];
  for (const { indices, items } of buckets.values()) {
    if (items.length <= 1) continue;
    const originalPos = new Map(items.map((item, idx) => [item, idx]));
    const sorted = [...items].sort((a, b) => {
      const mDiff = defaultModelPriorityRank(a) - defaultModelPriorityRank(b);
      if (mDiff !== 0) return mDiff;
      return (originalPos.get(a) ?? 0) - (originalPos.get(b) ?? 0);
    });
    indices.forEach((slot, i) => {
      result[slot] = sorted[i];
    });
  }
  return result;
}

/** Consolidated in `shared/amr-media-contract.ts` (measured OpenDesign `/images/edits` reference caps). */
export const openDesignImageReferenceCap = (modelId: string) => getAmrImageReferenceCap(modelId);
