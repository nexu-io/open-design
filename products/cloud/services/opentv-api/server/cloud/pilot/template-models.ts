import { reconcileSpeechVoiceForCatalog } from '../../../../../packages/opentv-shared/speech-voices.ts';
import type { CanvasNode, WorkflowTemplate } from '../../../../../packages/opentv-shared/types.ts';
import { normalizeCloudMediaModel, resolveCloudModelAliases, type CloudCatalogModelEntry } from './media.ts';

/**
 * Explicit template-only family mappings from legacy desktop / Prism / LibTV template model IDs
 * to ordered preferred cloud AMR model slugs. Kept strictly separate from `DEFAULT_CLOUD_MODEL_ALIASES`
 * so runtime billing/quoting (`normalizeCloudMediaModel`) never silently swaps user-chosen models.
 */
export const CLOUD_TEMPLATE_MODEL_FAMILY_MAP: Readonly<Record<string, readonly string[]>> = {
  // Audio / TTS
  'google/gemini-2.5-flash-tts': ['byteplus-tts-2', 'elevenlabs-v3'],
  'gemini-2.5-flash-tts': ['byteplus-tts-2', 'elevenlabs-v3'],
  'byteplus-tts-2': ['byteplus-tts-2', 'elevenlabs-v3'],

  // Image families (Seedream / GPT Image / Nano Banana / LibTV / Nebula / Midjourney)
  'doubao-seedream-5-5': ['seedream-5.5', 'seedream-5.0-pro', 'nano-banana-3'],
  'doubao-seedream-5.0-pro': ['seedream-5.0-pro', 'seedream-5.5', 'nano-banana-3'],
  'doubao-seedream-5-0-pro': ['seedream-5.0-pro', 'seedream-5.5', 'nano-banana-3'],
  'seedream-5': ['seedream-5.0', 'seedream-5.0-flash', 'nano-banana-3'],
  'gpt-image-2.5-sunburst': ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2'],
  'gpt-image-2.5-flare': ['gpt-image-2.6-flare', 'gpt-image-2'],
  'nano-banana': ['nano-banana-3', 'nano-banana-2', 'gpt-image-2.6-flare'],
  'nano-banana-2.1': ['nano-banana-2', 'nano-banana-3', 'gpt-image-2.6-flare'],
  'nano-banana-pro': ['nano-banana-3', 'nano-banana-2', 'gpt-image-2.6-flare'],
  'tamar-google-gemini-pro': ['nano-banana-3', 'nano-banana-2', 'gpt-image-2.6-flare'],
  'libtv/image': ['nano-banana-3', 'seedream-5.5', 'gpt-image-2.6-flare'],
  'lib-image-2': ['nano-banana-3', 'seedream-5.5', 'gpt-image-2.6-flare'],
  'lib-image-2.5-s': ['nano-banana-3', 'seedream-5.5', 'gpt-image-2.6-flare'],
  'nebula-ultra': ['nano-banana-3', 'seedream-5.5', 'gpt-image-2.6-flare'],
  'nebula-2-flash': ['nano-banana-2-lite', 'nano-banana-3', 'seedream-5.0-flash'],
  'midjourney-v7': ['nano-banana-3', 'seedream-5.5', 'gpt-image-2.6-flare'],

  // Video families (Seedance / Star-Video / Wan / Kling / Hailuo / LibTV / Upscalers)
  'doubao-seedance-2-0': ['doubao-seedance-2-0-260128', 'doubao-seedance-2-5-260628', 'happywan'],
  'seedance-2.5': ['doubao-seedance-2-5-260628', 'doubao-seedance-2-5-flash-261115', 'happywan'],
  'doubao-seedance-pro': ['doubao-seedance-2-5-260628', 'doubao-seedance-2-0-260128', 'happywan'],
  'star-video2.5': ['doubao-seedance-2-5-260628', 'happywan', 'minimax-h3'],
  'star-video2.5-draft': ['doubao-seedance-2-5-flash-261115', 'happywan', 'minimax-h3'],
  'star-video2.5-flash': ['doubao-seedance-2-5-flash-261115', 'happywan', 'minimax-h3'],
  'star-video2': ['doubao-seedance-2-0-260128', 'happywan', 'minimax-h3'],
  'star-video2-fast': ['doubao-seedance-2-0-fast-260128', 'happywan', 'minimax-h3'],
  'wanx3.0': ['wan3.0-video', 'wan-2.7', 'happywan'],
  'wan3.0': ['wan3.0-video', 'wan-2.7', 'happywan'],
  'kling-video-o3': ['kling-4.0', 'kling-4.5-preview', 'happywan'],
  'kling-v3-omni': ['kling-4.0', 'kling-4.5-preview', 'happywan'],
  'minimax-hailuo-2.3': ['minimax-h3', 'happywan'],
  'hailuo-2.3': ['minimax-h3', 'happywan'],
  'libtv/video': ['happywan', 'minimax-h3', 'doubao-seedance-2-5-260628'],
  'happy-horse-1': ['happywan', 'minimax-h3', 'doubao-seedance-2-5-260628'],
  'topaz-video-upscaler': ['happywan', 'minimax-h3', 'wan3.0-video'],
};

/**
 * Resolves ONLY explicitly known legacy desktop/Prism/LibTV template model IDs (e.g. `libtv/image`,
 * `star-video2.5`, `nebula-ultra`) stored in historical pre-migration canvases to a valid cloud
 * AMR model slug (OPEND-8454). Never remaps valid cloud models or arbitrary unknown model names.
 */
export function resolveKnownLegacyTemplateModelSlug(
  rawModel: string,
  liveCatalog?: readonly CloudCatalogModelEntry[],
): string | undefined {
  const bareLower = rawModel.trim().replace(/^opendesign:/, '').toLowerCase();
  const candidates = CLOUD_TEMPLATE_MODEL_FAMILY_MAP[bareLower];
  if (!candidates?.length) return undefined;
  if (liveCatalog?.length) {
    const liveByBare = new Map<string, string>();
    for (const entry of liveCatalog) {
      if (typeof entry?.id !== 'string') continue;
      const slug = entry.id.trim().replace(/^opendesign:/, '');
      if (slug) liveByBare.set(slug.toLowerCase(), slug);
    }
    for (const candidate of candidates) {
      const hit = liveByBare.get(candidate.toLowerCase());
      if (hit) return hit;
    }
  }
  return candidates[0];
}

const CLOUD_MODALITY_DEFAULT_PREFERENCE = {
  image: ['nano-banana-3', 'seedream-5.5', 'gpt-image-2.6-flare', 'gpt-image-2'],
  video: ['happywan', 'minimax-h3', 'doubao-seedance-2-5-260628', 'wan3.0-video'],
  audioTts: ['byteplus-tts-2', 'elevenlabs-v3'],
  audioMusic: ['elevenlabs-music-v2'],
  audioSfx: ['byteplus-tts-2', 'elevenlabs-v3'],
} as const;

const NON_ADAPTED_NODE_TYPES = new Set(['text', 'script', 'director', 'editor', 'stage3d']);

export interface AdaptCanvasNodesOptions {
  /**
   * When true (default for Prism community templates and imported desktop bundles), any media
   * model not present in the workspace's authorized live catalog (or not already `opendesign:*`
   * when offline) is rebound to the preferred cloud model of the same modality so "Run All"
   * never fails with AMR `400 invalid_request`.
   */
  fallbackUnknownModels?: boolean;
}

function resolvePreferredCloudModel(
  rawModel: string,
  nodeType: string,
  mode: string | undefined,
  aliases: Record<string, string>,
  liveCatalog: readonly CloudCatalogModelEntry[] | undefined,
  liveByBare: ReadonlyMap<string, CloudCatalogModelEntry>,
  fallbackUnknownModels: boolean,
  env: NodeJS.ProcessEnv,
): string {
  const trimmed = rawModel.trim();
  if (!trimmed) return trimmed;
  const nt = nodeType.trim().toLowerCase();
  if (nt === 'text' || nt === 'script') return normalizeCloudMediaModel(trimmed, env);
  if (NON_ADAPTED_NODE_TYPES.has(nt)) return trimmed;

  const bareLower = trimmed.replace(/^opendesign:/, '').toLowerCase();
  const aliasBare = aliases[bareLower];
  const familyCandidates = CLOUD_TEMPLATE_MODEL_FAMILY_MAP[bareLower];
  const wantedModality: 'image' | 'video' | 'audio' | undefined =
    nt === 'image' || nt === 'video' || nt === 'audio' ? nt : undefined;
  const wantedAudioSubKind: 'tts' | 'music' | 'sfx' | undefined =
    wantedModality === 'audio'
      ? mode?.includes('music')
        ? 'music'
        : mode?.includes('sfx')
          ? 'sfx'
          : 'tts'
      : undefined;

  const pickFirstLive = (slugs: readonly string[]): string | undefined => {
    if (!liveCatalog?.length) return undefined;
    for (const slug of slugs) {
      const hit = liveByBare.get(slug.toLowerCase());
      if (hit) return hit.id;
    }
    return undefined;
  };

  const pickModalityFallback = (): string | undefined => {
    if (!wantedModality) return undefined;
    const preferred =
      wantedModality === 'image'
        ? CLOUD_MODALITY_DEFAULT_PREFERENCE.image
        : wantedModality === 'video'
          ? CLOUD_MODALITY_DEFAULT_PREFERENCE.video
          : wantedAudioSubKind === 'music'
            ? CLOUD_MODALITY_DEFAULT_PREFERENCE.audioMusic
            : wantedAudioSubKind === 'sfx'
              ? CLOUD_MODALITY_DEFAULT_PREFERENCE.audioSfx
              : CLOUD_MODALITY_DEFAULT_PREFERENCE.audioTts;

    if (liveCatalog && liveCatalog.length > 0) {
      const preferredLive = pickFirstLive(preferred);
      if (preferredLive) return preferredLive;
      const anyLive = liveCatalog.find(
        (entry) =>
          entry.modality === wantedModality
          && (!wantedAudioSubKind || !entry.audioSubKind || entry.audioSubKind === wantedAudioSubKind),
      );
      if (anyLive) return anyLive.id;
    }
    return `opendesign:${preferred[0]}`;
  };

  // 1. Exact match in the workspace's live authorized catalog (raw slug or direct alias).
  const directCandidates = [aliasBare, bareLower].filter((v): v is string => Boolean(v));
  const liveDirect = pickFirstLive(directCandidates);
  if (liveDirect) return liveDirect;

  // 2. Known desktop/Prism family mapping -> prefer first authorized live model, else deterministic default.
  if (familyCandidates && familyCandidates.length > 0) {
    const liveFamily = pickFirstLive(familyCandidates);
    if (liveFamily) return liveFamily;
    if (liveCatalog && liveCatalog.length > 0) {
      return pickModalityFallback() ?? `opendesign:${familyCandidates[0]}`;
    }
    return `opendesign:${familyCandidates[0]}`;
  }

  // 3. Known alias when catalog is offline.
  if (aliasBare) {
    if (liveCatalog && liveCatalog.length > 0) {
      return pickModalityFallback() ?? `opendesign:${aliasBare}`;
    }
    return `opendesign:${aliasBare}`;
  }

  // 4. Unknown third-party / legacy template model not in live catalog -> rebind to cloud default
  // when fallbackUnknownModels is enabled (Prism templates, extracted bundles, imported projects).
  if (fallbackUnknownModels && wantedModality) {
    const isAlreadyCloudPrefixed = trimmed.startsWith('opendesign:');
    if (liveCatalog && liveCatalog.length > 0) {
      // Live catalog is authoritative: model was not found in step 1, so rebind cleanly.
      return pickModalityFallback() ?? trimmed;
    }
    if (!isAlreadyCloudPrefixed) {
      return pickModalityFallback() ?? trimmed;
    }
  }

  // 5. Preserve already-cloud or specialized identifiers when not falling back.
  return trimmed;
}

/**
 * Rebinds desktop / Prism / third-party media model IDs on canvas nodes to cloud-authorized
 * `opendesign:*` model IDs. Returns the original array reference when no node changes.
 */
export function adaptCanvasNodesForCloud(
  nodes: readonly CanvasNode[],
  liveCatalog?: readonly CloudCatalogModelEntry[],
  env: NodeJS.ProcessEnv = process.env,
  opts: AdaptCanvasNodesOptions = {},
): CanvasNode[] {
  if (!Array.isArray(nodes) || nodes.length === 0) return nodes as CanvasNode[];
  const aliases = resolveCloudModelAliases(env);
  const liveByBare = new Map<string, CloudCatalogModelEntry>();
  if (liveCatalog) {
    for (const entry of liveCatalog) {
      liveByBare.set(entry.id.replace(/^opendesign:/, '').toLowerCase(), entry);
    }
  }
  const fallbackUnknownModels = opts.fallbackUnknownModels ?? false;

  let changed = false;
  const adapted = nodes.map((node) => {
    const rawData = node.data as unknown as Record<string, unknown> | undefined;
    if (!rawData || typeof rawData.model !== 'string' || !rawData.model.trim()) return node;
    const nodeType = String(node.type ?? rawData.nodeType ?? '');
    const mode = typeof rawData.mode === 'string' ? rawData.mode.toLowerCase() : undefined;
    const nextModel = resolvePreferredCloudModel(
      rawData.model,
      nodeType,
      mode,
      aliases,
      liveCatalog,
      liveByBare,
      fallbackUnknownModels,
      env,
    );

    let voicePatch: Record<string, string> | undefined;
    const isTtsNode =
      nodeType.trim().toLowerCase() === 'audio'
      && (!mode || (!mode.includes('music') && !mode.includes('sfx')));
    if (isTtsNode && liveByBare.size > 0) {
      const nextBareLower = nextModel.trim().replace(/^opendesign:/, '').toLowerCase();
      const liveEntry = liveByBare.get(nextBareLower);
      const spokenSample = [rawData.dialogueText, rawData.prompt, rawData.text]
        .find((v): v is string => typeof v === 'string' && v.trim().length > 0);
      const preferredLanguage = spokenSample && /\p{Script=Han}/u.test(spokenSample) ? 'zh' : undefined;
      if (liveEntry?.voices?.length) {
        for (const key of ['voiceId', 'speakerVoice', 'voice'] as const) {
          const current = typeof rawData[key] === 'string' ? rawData[key].trim() : '';
          if (!current) continue;
          const reconciled = reconcileSpeechVoiceForCatalog(current, liveEntry.voices, liveEntry.defaultVoice, preferredLanguage);
          if (reconciled && reconciled !== current) {
            voicePatch ??= {};
            voicePatch[key] = reconciled;
          }
        }
      }
    }

    if (nextModel === rawData.model && !voicePatch) return node;
    changed = true;
    return {
      ...node,
      data: {
        ...node.data,
        ...(nextModel !== rawData.model ? { model: nextModel } : {}),
        ...(voicePatch ?? {}),
      },
    };
  });
  return changed ? adapted : (nodes as CanvasNode[]);
}

/**
 * Adapts a built-in or Prism workflow template to cloud-native `opendesign:*` model IDs.
 * Built-in templates preserve specialized models unless mapped; Prism community templates
 * additionally rebind any unsupported third-party model to an authorized cloud model.
 */
export function adaptWorkflowTemplateForCloud(
  template: WorkflowTemplate,
  liveCatalog?: readonly CloudCatalogModelEntry[],
  env: NodeJS.ProcessEnv = process.env,
  opts: AdaptCanvasNodesOptions = {},
): WorkflowTemplate {
  if (!Array.isArray(template.nodes) || template.nodes.length === 0) return template;
  const fallbackUnknownModels = opts.fallbackUnknownModels ?? (template.source === 'prism' || !template.builtin);
  const adaptedNodes = adaptCanvasNodesForCloud(template.nodes, liveCatalog, env, {
    fallbackUnknownModels,
  });
  return adaptedNodes === template.nodes ? template : { ...template, nodes: adaptedNodes };
}
