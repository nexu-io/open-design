import type { Model, Modality } from './gateway.ts';
import { isSfxModel, isSpeechModel } from './audio-kind.ts';
import { isGatewayProvider } from './builtin-providers.ts';
import {
  AMR_VERIFIED_SPEECH_VOICES,
  assertAmrMusicPromptLength,
  FLARE_TOOL_QUALITIES,
  isFlareImage,
  getAmrVerifiedSpeechVoices,
  getAmrVideoAudioFallback,
  hasGenerationImage,
  usesInputImageRatio,
  type GenerationImageInput,
} from './amr-media-contract.ts';
import type { ParameterTier, StandardParameterKey } from '../packages/multimodal-models/src/schema.ts';
import {
  classifyParameterTier,
  mapWireKeyToStandard,
  PRIMARY_STANDARD_KEYS_BY_MODALITY,
} from '../packages/multimodal-models/src/normalize.ts';

export type { ParameterTier, StandardParameterKey };
export { classifyParameterTier, mapWireKeyToStandard, PRIMARY_STANDARD_KEYS_BY_MODALITY };

export type GenerationOption = {
  key: string; label: string; kind: 'choice' | 'number' | 'boolean' | 'text';
  choices?: { value: string | number; label: string; requires?: Record<string, string | number>; previewUrl?: string }[];
  default?: string | number | boolean; min?: number; max?: number; step?: number;
  presentation?: 'ratio' | 'count'; required?: boolean;
  /** Canonical cross-provider parameter key from `@openmotion/multimodal-models`. */
  standardKey?: StandardParameterKey;
  /** Display tier (`primary` quick controls vs collapsible `advanced` parameters). */
  tier?: ParameterTier;
  /** Stable UI ordering index. */
  uiOrder?: number;
  /** Optional provider parameter description for tooltips/help. */
  description?: string;
  /** The choices are suggestions: any other non-empty string is also accepted. */
  allowCustom?: boolean;
};
export type GenerationOptions = { delivery: 'provider' | 'prompt'; fields: GenerationOption[] };

/** Align every `GenerationOption` field with the SSOT canonical key & primary/advanced tier taxonomy. */
export function enrichGenerationOptionsWithSSOT(modality: Modality, options: GenerationOptions): GenerationOptions {
  return {
    delivery: options.delivery,
    fields: options.fields.map((field, index) => {
      const valueType = field.kind === 'choice'
        ? 'enum'
        : field.kind === 'number'
          ? (field.step !== undefined && field.step !== 1 ? 'number' : 'integer')
          : field.kind === 'boolean'
            ? 'boolean'
            : 'string';
      const standardKey = field.standardKey ?? mapWireKeyToStandard(field.key, modality, valueType);
      const tier = field.tier ?? classifyParameterTier(modality, field.key, standardKey, valueType);
      const uiOrder = field.uiOrder ?? index;
      if (field.standardKey === standardKey && field.tier === tier && field.uiOrder === uiOrder) return field;
      return {
        ...field,
        ...(standardKey ? { standardKey } : {}),
        tier,
        uiOrder,
      };
    }),
  };
}
const choice = (key: string, label: string, values: (string | number)[], value?: string | number, presentation?: GenerationOption['presentation']): GenerationOption => ({ key, label, kind: 'choice', choices: values.map(value => ({ value, label: String(value) })), default: value, presentation });
const number = (key: string, label: string, value?: number, min?: number, max?: number, step = 1): GenerationOption => ({ key, label, kind: 'number', default: value, min, max, step });
const toggle = (key: string, label: string, value = false): GenerationOption => ({ key, label, kind: 'boolean', default: value });
const text = (key: string, label: string, required = false): GenerationOption => ({ key, label, kind: 'text', required });

const knownVoiceLabels = new Map<string, string>(
  Object.values(AMR_VERIFIED_SPEECH_VOICES).flat().map(voice => [voice.value, voice.label.split('·')[0].trim()]),
);

/** Resolve a readable voice name for known built-in speech voices (independent of catalogue state). */
export function knownSpeechVoiceName(voiceId: unknown): string | undefined {
  if (typeof voiceId !== 'string' || !voiceId.trim()) return undefined;
  const trimmed = voiceId.trim();
  const matched = knownVoiceLabels.get(trimmed);
  if (matched) return matched;
  const kokoro = trimmed.match(/^([ab])([fm])_(.+)$/i);
  if (kokoro) return kokoro[3].charAt(0).toUpperCase() + kokoro[3].slice(1);
  return undefined;
}

/** Resolve the default built-in voice ID for a speech model ID when no override was supplied. */
export function defaultSpeechVoiceId(modelId?: string): string | undefined {
  if (!modelId) return undefined;
  const bare = modelId.includes(':') ? modelId.slice(modelId.indexOf(':') + 1) : modelId;
  const verified = getAmrVerifiedSpeechVoices(bare);
  if (verified?.length) return verified[0].value;
  if (bare === 'fal-ai/kokoro/american-english') return 'af_heart';
  return undefined;
}
const cloudSpeech = (model: Model) => ['opendesign', 'account'].includes(model.provider) && isSpeechModel(model);
const resolvedCloudSpeechVoices = (model: Model) => getAmrVerifiedSpeechVoices(model.modelId);
/** Parameters a request starts from: the model's saved defaults, and for OpenDesign speech its first verified voice.
 * The voice stays out of `model.defaults`, so Settings never shows or saves it as a user override. */
export function modelDefaults(model: Model): Record<string, unknown> {
  const voice = cloudSpeech(model) ? resolvedCloudSpeechVoices(model)?.[0]?.value : undefined;
  return voice ? { voice, ...model.defaults } : { ...model.defaults };
}

function speechVoiceField(model: Model | undefined): GenerationOption | undefined {
  if (!model) return undefined;
  return (model.generationOptions ?? generationOptions(model, false))?.fields.find(field => field.key === 'voice');
}

function isKnownVoiceChoice(field: GenerationOption, voice: string): boolean {
  return Boolean(voice && (field.choices ?? []).some(choice => String(choice.value) === voice));
}

function normalizeVoiceValue(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

/**
 * Resolve the effective speech voice for a model under the active custom-voice policy.
 *
 * When `allowCustom` is false on a model whose `voice` field is a curated choice list,
 * unrecognized custom voice IDs fall back to the model's canonical default preset voice
 * (from `modelDefaults` / `field.default`) instead of passing through or leaving controls
 * unmatched. Models with free-text voice IDs (no curated choice list) keep their value.
 */
export function resolveSpeechVoice(
  model: Model | undefined,
  value: unknown,
  allowCustom: boolean,
): string | undefined {
  const raw = normalizeVoiceValue(value);
  if (!model) return raw || undefined;
  const voiceField = speechVoiceField(model);
  const allowModelCustom = Boolean(allowCustom && voiceField?.allowCustom);

  const defaultVoice = (() => {
    const candidates = [modelDefaults(model).voice, voiceField?.default];
    for (const candidate of candidates) {
      const normalized = normalizeVoiceValue(candidate);
      if (!normalized) continue;
      if (!voiceField || voiceField.kind !== 'choice' || allowModelCustom || isKnownVoiceChoice(voiceField, normalized)) {
        return normalized;
      }
    }
    return undefined;
  })();

  if (!voiceField || voiceField.kind !== 'choice') return raw || defaultVoice;
  if (!raw) return defaultVoice;
  if (isKnownVoiceChoice(voiceField, raw) || allowModelCustom) return raw;
  return defaultVoice;
}

/**
 * Strip an unrecognized custom `voice` parameter when custom voice IDs are disallowed
 * for a model with a curated choice list, preserving all other parameters.
 */
export function sanitizeSpeechVoiceParameters(
  model: Model | undefined,
  parameters: Record<string, unknown> | undefined,
  allowCustom: boolean,
): Record<string, unknown> | undefined {
  if (!parameters || allowCustom || !model || parameters.voice === undefined) return parameters;
  const voiceField = speechVoiceField(model);
  if (!voiceField || voiceField.kind !== 'choice') return parameters;
  const raw = normalizeVoiceValue(parameters.voice);
  if (isKnownVoiceChoice(voiceField, raw)) return parameters;
  const { voice: _dropped, ...rest } = parameters;
  return rest;
}

export { hasGenerationImage, usesInputImageRatio, type GenerationImageInput };

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isOpenDesignMedia = (model: Model) => ['opendesign', 'account'].includes(model.provider);

function publishedStrings(raw: unknown, fallbackFirst = false): { values: string[]; default?: string } | undefined {
  const envelope = isRecord(raw) ? raw : undefined;
  const rawValues = Array.isArray(raw) ? raw : Array.isArray(envelope?.values) ? envelope.values : undefined;
  if (!rawValues) return undefined;
  const values = [...new Set(rawValues.filter((value): value is string => typeof value === 'string').map(value => value.trim()).filter(Boolean))];
  if (!values.length) return undefined;
  const rawDefault = typeof envelope?.default === 'string' ? envelope.default.trim() : undefined;
  const fallback = rawDefault && values.includes(rawDefault)
    ? rawDefault
    : fallbackFirst ? values[0] : undefined;
  return { values, ...(fallback !== undefined ? { default: fallback } : {}) };
}

function publishedDurations(raw: unknown): { values: number[]; default?: number; contiguous: boolean } | undefined {
  const envelope = isRecord(raw) ? raw : undefined;
  const rawValues = Array.isArray(raw) ? raw : Array.isArray(envelope?.values) ? envelope.values : undefined;
  if (!rawValues) return undefined;
  const unique = [...new Set(rawValues.filter((value): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0))];
  if (!unique.length) return undefined;
  // Extract default before sorting since AMR places the default duration first (e.g. [5, 4, 6, ...]).
  // If the server's envelope default was a non-positive sentinel (e.g. -1), align with AMR video.ts (prefer 5s, else first).
  const fallback = typeof envelope?.default === 'number' && unique.includes(envelope.default)
    ? envelope.default
    : typeof envelope?.default === 'number' && envelope.default <= 0
      ? (unique.includes(5) ? 5 : unique[0])
      : unique[0];
  const values = unique.sort((a, b) => a - b);
  const contiguous = values.length > 4 && values.every((v, i) => v === values[0] + i);
  return { values, ...(fallback !== undefined ? { default: fallback } : {}), contiguous };
}

type PublishedImageProfile = { aspect_ratio: string; resolution: string };
type PublishedImageProfiles = {
  profiles: PublishedImageProfile[];
  default?: PublishedImageProfile;
  legacyAliases?: Record<string, PublishedImageProfile>;
};

function parseProfileEnvelope(raw: unknown): PublishedImageProfiles | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.profiles)) return undefined;
  const seen = new Set<string>(), profiles: PublishedImageProfile[] = [];
  for (const item of raw.profiles) {
    if (!isRecord(item) || typeof item.aspect_ratio !== 'string' || !item.aspect_ratio.trim() || typeof item.resolution !== 'string' || !item.resolution.trim()) continue;
    const key = `${item.aspect_ratio}\0${item.resolution}`;
    if (seen.has(key)) continue;
    seen.add(key);
    profiles.push({ aspect_ratio: item.aspect_ratio, resolution: item.resolution });
  }
  if (!profiles.length) return undefined;
  const rawDefault = isRecord(raw.default) ? raw.default : undefined;
  const def = rawDefault && typeof rawDefault.aspect_ratio === 'string' && typeof rawDefault.resolution === 'string'
    ? profiles.find(p => p.aspect_ratio === rawDefault.aspect_ratio && p.resolution === rawDefault.resolution)
    : undefined;
  let legacyAliases: Record<string, PublishedImageProfile> | undefined;
  if (isRecord(raw.legacyAliases)) {
    const aliases: Record<string, PublishedImageProfile> = {};
    for (const [token, target] of Object.entries(raw.legacyAliases)) {
      if (!token.trim() || !isRecord(target) || typeof target.aspect_ratio !== 'string' || typeof target.resolution !== 'string') continue;
      const matched = profiles.find(p => p.aspect_ratio === target.aspect_ratio && p.resolution === target.resolution);
      if (matched) aliases[token] = matched;
    }
    if (Object.keys(aliases).length) legacyAliases = aliases;
  }
  return { profiles, ...(def ? { default: def } : {}), ...(legacyAliases ? { legacyAliases } : {}) };
}

export function exactOperationImageProfiles(model: Model, isEdit = false): PublishedImageProfiles | undefined {
  if (!isOpenDesignMedia(model) || model.modality !== 'image' || !isRecord(model.nativeOptions?.profiles)) return undefined;
  const profiles = model.nativeOptions.profiles;
  return isEdit ? parseProfileEnvelope(profiles.edits) : parseProfileEnvelope(profiles.generations);
}

export function publishedImageProfiles(model: Model, isEdit = false): PublishedImageProfiles | undefined {
  const exact = exactOperationImageProfiles(model, isEdit);
  if (exact || !isEdit || isFlareImage(model)) return exact;
  // Legacy catalogs with a single shared generation envelope omit the edits key entirely.
  const profiles = model.nativeOptions?.profiles;
  return isRecord(profiles) && !Object.hasOwn(profiles, 'edits') ? exactOperationImageProfiles(model) : undefined;
}

/** Only allow duration=-1 when the backend explicitly advertises `supports_auto_duration: true`.
 * Raw `-1` values leaked into `capabilities.durations` (e.g. happywan) are rejected by AMR's positive-int validator. */
export function supportsAutoVideoDuration(model: Model): boolean {
  return model.modality === 'video' && model.nativeOptions?.supports_auto_duration === true;
}

function isFixedSeedreamModel(modelId: string): boolean {
  return /^seedream-5\.(?:0(?:-(?:flash|pro))?|5)$/.test(modelId);
}

/** Shared AMR-aligned check for OpenDesign image `size`, using the exact operation's profile envelope without cross-operation fallback. */
function openDesignImageSizeError(
  model: Model,
  size: unknown,
  opProfiles: PublishedImageProfiles | undefined,
): string | undefined {
  if (typeof size !== 'string' || !size.trim()) {
    return 'parameters.size must be a non-empty string.';
  }
  const publishedSizes = publishedStrings(model.nativeOptions?.sizes);
  if (publishedSizes && !publishedSizes.values.includes(size)) {
    const hint = opProfiles ? ' (or use aspect_ratio and resolution)' : '';
    return `Size ${size} is not supported for ${model.id}. Supported sizes: ${publishedSizes.values.join(', ')}${hint}.`;
  }
  if (opProfiles) {
    if (opProfiles.legacyAliases) {
      if (!Object.hasOwn(opProfiles.legacyAliases, size)) {
        return `Size ${size} is not supported for ${model.id}. Supported sizes: ${Object.keys(opProfiles.legacyAliases).join(', ')} (or use aspect_ratio and resolution).`;
      }
    } else {
      return `Model ${model.id} requires aspect_ratio and resolution instead of legacy size.`;
    }
  }
  if (!publishedSizes && !opProfiles) {
    if (model.modelId === 'seedream-5.0-flash' && !['1K', '1.5K', '2K'].includes(size)) {
      return `Size ${size} is not supported for ${model.id}. Supported sizes: 1K, 1.5K, 2K.`;
    }
    if (isFixedSeedreamModel(model.modelId) && model.modelId !== 'seedream-5.0-flash' && !['1K', '2K'].includes(size)) {
      return `Size ${size} is not supported for ${model.id}. Supported sizes: 1K, 2K.`;
    }
  }
  return undefined;
}

/** Normalize shorthand resolution labels such as "2k" / "4k" to uppercase for consistent UI display. */
export function formatResolutionLabel(text: string): string {
  return /^\d+k$/i.test(text) ? text.toUpperCase() : text;
}

/** Published resolutions valid for a chosen image aspect ratio, when the catalogue publishes profile pairs. */
export function compatibleImageResolutions(model: Model, aspectRatio: unknown, hasInputImage = false): string[] | undefined {
  const envelope = publishedImageProfiles(model, hasInputImage);
  if (!envelope || typeof aspectRatio !== 'string' || !aspectRatio.trim()) return undefined;
  return [...new Set(envelope.profiles.filter(p => p.aspect_ratio === aspectRatio).map(p => p.resolution))];
}

export type CompactImageResolutionGroup = {
  resolutions: string[];
  resolutionsTotal?: number;
  aspectRatios: string[];
  aspectRatiosTotal?: number;
};

export type CompactModelParameterField = {
  key: string;
  kind: GenerationOption['kind'];
  default?: string | number | boolean;
  min?: number;
  max?: number;
  choices?: Array<string | number>;
  choicesTotal?: number;
  requires?: Record<string, Record<string, string | number>>;
};

export type CompactModelParameterSummary = {
  operation: 'generate' | 'edit';
  fields: CompactModelParameterField[];
  resolutionGroups?: CompactImageResolutionGroup[];
  resolutionGroupsTotal?: number;
  editFields?: CompactModelParameterField[];
  editResolutionGroups?: CompactImageResolutionGroup[];
};

const COMPACT_DEFAULT_CHOICES_CAP = 12;
const COMPACT_DEFAULT_MAX_GROUPS = 4;
const COMPACT_DEFAULT_MAX_RATIOS_PER_GROUP = 8;
const COMPACT_DEFAULT_MAX_RESOLUTIONS_PER_GROUP = 6;

/**
 * Group ratios sharing the same resolutions. Preserve compact uniform schemas for legacy callers.
 */
export function compactImageProfileConstraints(
  model: Model,
  hasInputImage = false,
  options?: { maxGroups?: number; maxRatiosPerGroup?: number; maxResolutionsPerGroup?: number },
): { groups: CompactImageResolutionGroup[]; groupsTotal: number } | undefined {
  const envelope = publishedImageProfiles(model, hasInputImage);
  if (!envelope?.profiles.length) return undefined;
  if (!usesPublishedGeometry(model, envelope) && openDesignImageFields(model, hasInputImage)) return undefined;
  const byRatio = new Map<string, Set<string>>();

  for (const profile of envelope.profiles) {
    const set = byRatio.get(profile.aspect_ratio) ?? new Set<string>();
    set.add(profile.resolution);
    byRatio.set(profile.aspect_ratio, set);
  }
  if (!isFlareImage(model)) {
    const resolutions = new Set(envelope.profiles.map(profile => profile.resolution));
    if ([...byRatio.values()].every(values => values.size === resolutions.size)) return undefined;
  }
  // Canonicalize each resolution set (sorted, deduplicated) before grouping so identical sets always collapse.
  const grouped = new Map<string, { resolutions: string[]; aspectRatios: string[] }>();
  for (const [ratio, resSet] of byRatio.entries()) {
    const resolutions = [...resSet].sort((a, b) => a.localeCompare(b));
    const key = resolutions.join('|');
    const bucket = grouped.get(key) ?? { resolutions, aspectRatios: [] };
    bucket.aspectRatios.push(ratio);
    grouped.set(key, bucket);
  }
  const maxGroups = options?.maxGroups ?? COMPACT_DEFAULT_MAX_GROUPS;
  const maxRatiosPerGroup = options?.maxRatiosPerGroup ?? COMPACT_DEFAULT_MAX_RATIOS_PER_GROUP;
  const maxResolutionsPerGroup = options?.maxResolutionsPerGroup ?? COMPACT_DEFAULT_MAX_RESOLUTIONS_PER_GROUP;
  const allGroups = [...grouped.values()].map(bucket => ({
    resolutions: bucket.resolutions.slice(0, maxResolutionsPerGroup),
    ...(bucket.resolutions.length > maxResolutionsPerGroup ? { resolutionsTotal: bucket.resolutions.length } : {}),
    aspectRatios: bucket.aspectRatios.slice(0, maxRatiosPerGroup),
    ...(bucket.aspectRatios.length > maxRatiosPerGroup ? { aspectRatiosTotal: bucket.aspectRatios.length } : {}),
  }));
  return {
    groups: allGroups.slice(0, maxGroups),
    groupsTotal: allGroups.length,
  };
}

function compactFieldsFromSchema(schema: GenerationOptions, maxChoices: number): CompactModelParameterField[] {
  return schema.fields.map(field => {
    const entry: CompactModelParameterField = {
      key: field.key,
      kind: field.kind,
    };
    if (field.default !== undefined) entry.default = field.default;
    if (field.min !== undefined) entry.min = field.min;
    if (field.max !== undefined) entry.max = field.max;
    if (Array.isArray(field.choices) && field.choices.length > 0) {
      const sliced = field.choices.slice(0, maxChoices);
      entry.choices = sliced.map(c => (c && typeof c === 'object' ? c.value : c)) as Array<string | number>;
      if (field.choices.length > maxChoices) entry.choicesTotal = field.choices.length;
      const reqMap: Record<string, Record<string, string | number>> = {};
      for (const c of sliced) {
        if (c && typeof c === 'object' && c.requires && Object.keys(c.requires).length > 0) {
          reqMap[String(c.value)] = { ...c.requires };
        }
      }
      if (Object.keys(reqMap).length > 0) entry.requires = reqMap;
    }
    return entry;
  });
}

/**
 * Single source of truth for compact, operation-aware model parameter discovery shared by MCP media_use and capability_discover.
 */
export function compactModelParameterSummary(
  model: Model | undefined,
  options?: {
    hasInputImage?: boolean;
    includeEditDiff?: boolean;
    maxChoices?: number;
    maxGroups?: number;
    maxRatiosPerGroup?: number;
    maxResolutionsPerGroup?: number;
  },
): CompactModelParameterSummary | undefined {
  if (!model) return undefined;
  const hasInputImage = Boolean(options?.hasInputImage);
  const built = generationOptions(model, hasInputImage);
  const schema = built?.fields?.length ? built : model.generationOptions;
  if (!schema?.fields?.length) return undefined;
  const maxChoices = options?.maxChoices ?? COMPACT_DEFAULT_CHOICES_CAP;
  const fields = compactFieldsFromSchema(schema, maxChoices);
  const constraintOpts = {
    maxGroups: options?.maxGroups ?? COMPACT_DEFAULT_MAX_GROUPS,
    maxRatiosPerGroup: options?.maxRatiosPerGroup ?? COMPACT_DEFAULT_MAX_RATIOS_PER_GROUP,
    maxResolutionsPerGroup: options?.maxResolutionsPerGroup ?? COMPACT_DEFAULT_MAX_RESOLUTIONS_PER_GROUP,
  };
  const primaryConstraints = compactImageProfileConstraints(model, hasInputImage, constraintOpts);
  let editFields: CompactModelParameterField[] | undefined;
  let editResolutionGroups: CompactImageResolutionGroup[] | undefined;
  if (!hasInputImage && options?.includeEditDiff) {
    const editBuilt = generationOptions(model, true);
    if (editBuilt?.fields?.length) {
      const candidateEditFields = compactFieldsFromSchema(editBuilt, maxChoices);
      if (JSON.stringify(candidateEditFields) !== JSON.stringify(fields)) {
        editFields = candidateEditFields;
      }
    }
    const editConstraints = compactImageProfileConstraints(model, true, constraintOpts);
    if (editConstraints && JSON.stringify(editConstraints.groups) !== JSON.stringify(primaryConstraints?.groups ?? [])) {
      editResolutionGroups = editConstraints.groups;
    } else if (!editConstraints && primaryConstraints) {
      // An absent edit profile must never inherit generation-only choices.
      editResolutionGroups = [];
    }
  }
  return {
    operation: hasInputImage ? 'edit' : 'generate',
    fields,
    ...(primaryConstraints ? { resolutionGroups: primaryConstraints.groups } : {}),
    ...(primaryConstraints && primaryConstraints.groupsTotal > primaryConstraints.groups.length
      ? { resolutionGroupsTotal: primaryConstraints.groupsTotal }
      : {}),
    ...(editFields ? { editFields } : {}),
    ...(editResolutionGroups ? { editResolutionGroups } : {}),
  };
}

function usesPublishedGeometry(model: Model, imageProfiles: PublishedImageProfiles | undefined): boolean {
  return Boolean(imageProfiles && (isFlareImage(model) || new Set(imageProfiles.profiles.map(p => p.aspect_ratio)).size > 1));
}

function seedreamSizes(model: Model): { values: string[]; default: string } {
  const published = publishedStrings(model.nativeOptions?.sizes);
  if (published) return { values: published.values, default: published.default ?? published.values[0] };
  const values = model.modelId === 'seedream-5.0-flash' ? ['1K', '1.5K', '2K'] : ['1K', '2K'];
  return { values, default: '1K' };
}

/** Reject unsupported geometry/output fields on fixed-shape OpenDesign image models BEFORE any profile
 * auto-completion or pair-required checks so callers never receive contradictory error messages.
 * Defers to live catalogue `profiles` once the backend publishes multi-ratio output profiles for a model. */
function assertUnsupportedFixedOpenDesignImageParameters(
  model: Model,
  resolved: Record<string, unknown>,
  imageProfiles: PublishedImageProfiles | undefined,
  opProfiles: PublishedImageProfiles | undefined,
  hasInputImage = false,
): boolean {
  if (!isOpenDesignMedia(model) || model.modality !== 'image' || usesPublishedGeometry(model, imageProfiles)) return false;
  if (/^gpt-image-2\.6-/.test(model.modelId)) {
    const unsupported = ['output', 'aspect_ratio', 'resolution', 'size', 'image_size', 'ratio'].filter(key => resolved[key] !== undefined);
    if (unsupported.length) {
      const qualities = imageQuality(model)!.values.join('|');
      const hint = qualities ? `quality (${qualities}) and ` : '';
      throw new Error(`Model ${model.id} does not support ${unsupported.join(', ')}. Supported parameters: ${hint}optional background ("transparent").`);
    }
    return true;
  }
  if (isFixedSeedreamModel(model.modelId)) {
    const allowsBackground = publishedBackgroundValues(model, hasInputImage) !== undefined;
    const unsupportedKeys = allowsBackground
      ? ['output', 'aspect_ratio', 'resolution', 'image_size', 'ratio']
      : ['output', 'aspect_ratio', 'resolution', 'background', 'image_size', 'ratio'];
    const unsupported = unsupportedKeys.filter(key => resolved[key] !== undefined);
    if (unsupported.length) {
      const sizes = seedreamSizes(model).values.join('|');
      const suffix = allowsBackground ? ' and optional background ("transparent")' : '';
      throw new Error(`Model ${model.id} does not support ${unsupported.join(', ')}. Supported parameters: size (${sizes})${suffix}.`);
    }
    if (resolved.size !== undefined) {
      const sizeError = openDesignImageSizeError(model, resolved.size, opProfiles);
      if (sizeError) throw new Error(sizeError);
    }
    return true;
  }
  return false;
}

/** Fail-fast check for unsupported geometry/output fields and legacy size aliases on OpenDesign image models before queueing remote jobs. */
function assertOpenDesignImageParameters(
  model: Model,
  resolved: Record<string, unknown>,
  imageProfiles: PublishedImageProfiles | undefined,
  opProfiles: PublishedImageProfiles | undefined,
  hasInputImage = false,
) {
  if (!isOpenDesignMedia(model) || model.modality !== 'image') return;
  if (
    resolved.background === 'transparent'
    && typeof resolved.output_format === 'string'
    && /^jpe?g$/i.test(resolved.output_format.trim())
  ) {
    throw new Error('Transparent background cannot be combined with JPEG output format; use PNG or omit output_format.');
  }
  if (assertUnsupportedFixedOpenDesignImageParameters(model, resolved, imageProfiles, opProfiles, hasInputImage)) return;
  if (resolved.output !== undefined) {
    const out = resolved.output;
    const extraKeys = isRecord(out) ? Object.keys(out).filter(key => key !== 'aspect_ratio' && key !== 'resolution') : [];
    if (!isRecord(out) || extraKeys.length > 0 || typeof out.aspect_ratio !== 'string' || !out.aspect_ratio.trim()
      || typeof out.resolution !== 'string' || !out.resolution.trim()) {
      throw new Error('parameters.output must be an object with non-empty aspect_ratio and resolution strings.');
    }
    if (imageProfiles && !imageProfiles.profiles.some(p => p.aspect_ratio === out.aspect_ratio && p.resolution === out.resolution)) {
      const available = imageProfiles.profiles.filter(p => p.aspect_ratio === out.aspect_ratio);
      const choices = (available.length ? available : imageProfiles.profiles).map(p => `${p.aspect_ratio}/${p.resolution}`).join(', ');
      throw new Error(`Output profile ${out.aspect_ratio} / ${out.resolution} is not available for ${model.id} (available: ${choices}).`);
    }
  }
  if (resolved.size !== undefined) {
    const sizeError = openDesignImageSizeError(model, resolved.size, opProfiles);
    if (sizeError) throw new Error(sizeError);
  }
}

/** Resolve defaults without carrying a text-to-video ratio into a first-frame request,
 * and complete published OpenDesign image (aspect_ratio, resolution) output profile pairs. */
export function resolveGenerationParameters(model: Model, parameters: Record<string, unknown>, input: GenerationImageInput = false): Record<string, unknown> {
  const hasInputImage = hasGenerationImage(input);
  const resolved = { ...modelDefaults(model), ...parameters };
  if (isOpenDesignMedia(model) && model.modality === 'image') {
    // Reapply saved pair values only when they match the requested side in the active profile below.
    const sizing = ['size', 'output', 'aspect_ratio', 'resolution'];
    if (sizing.some(key => parameters[key] !== undefined)) {
      for (const key of sizing) if (parameters[key] === undefined) delete resolved[key];
    }
    const quality = imageQuality(model);
    if (quality && parameters.quality === undefined && !quality.values.some(value => value === resolved.quality)) {
      delete resolved.quality;
    }
  }
  if (usesInputImageRatio(model, input, parameters)) {
    // An explicit fixed ratio is a conflicting instruction, not a default to silently replace.
    if (parameters.ratio !== undefined && parameters.ratio !== 'adaptive') throw new Error('First-frame video follows the input image ratio. Remove parameters.ratio or set it to "adaptive".');
    if (resolved.ratio !== 'adaptive') delete resolved.ratio;
  }
  if (isOpenDesignMedia(model) && model.modality === 'video') {
    const ratios = publishedStrings(model.nativeOptions?.ratios, true);
    if (resolved.ratio !== undefined && parameters.ratio === undefined) {
      if (typeof resolved.ratio !== 'string' || !resolved.ratio.trim() || (ratios && !ratios.values.includes(resolved.ratio))) {
        delete resolved.ratio;
      }
    }
    const resolutions = publishedStrings(model.nativeOptions?.resolutions, true);
    if (resolved.resolution !== undefined && parameters.resolution === undefined) {
      if (typeof resolved.resolution !== 'string' || !resolved.resolution.trim() || (resolutions && !resolutions.values.includes(resolved.resolution))) {
        delete resolved.resolution;
      }
    }
    const durations = publishedDurations(model.nativeOptions?.durations);
    const optionDurations = !durations
      ? model.generationOptions?.fields
          .find(field => field.key === 'duration' && field.kind === 'choice')
          ?.choices?.map(choice => choice.value)
          .filter((value): value is number => typeof value === 'number')
      : undefined;
    const allowedDurations = durations?.values ?? (optionDurations?.length ? optionDurations : undefined);
    const autoAllowed = resolved.duration === -1 && supportsAutoVideoDuration(model);
    if (resolved.duration !== undefined && parameters.duration === undefined && !autoAllowed) {
      const validBasic = typeof resolved.duration === 'number' && Number.isInteger(resolved.duration) && resolved.duration > 0;
      if (!validBasic || (allowedDurations && !allowedDurations.includes(resolved.duration as number))) {
        delete resolved.duration;
      }
    }
  }
  if (isOpenDesignMedia(model) && model.modality === 'audio' && !isSpeechModel(model) && !isSfxModel(model)) {
    // Let an explicit per-request duration or music_length_ms override a saved default of the other unit
    // instead of triggering a false conflict when both are not supplied together.
    if (parameters.music_length_ms !== undefined && parameters.duration === undefined) {
      delete resolved.duration;
    } else if (parameters.duration !== undefined && parameters.music_length_ms === undefined) {
      delete resolved.music_length_ms;
    }
  }
  const isEdit = hasInputImage || (Array.isArray(resolved.images) && resolved.images.length > 0);
  const imageProfiles = publishedImageProfiles(model, isEdit);
  const opImageProfiles = exactOperationImageProfiles(model, isEdit);
  if (isOpenDesignMedia(model) && model.modality === 'image') {
    if (resolved.size !== undefined && parameters.size === undefined && openDesignImageSizeError(model, resolved.size, opImageProfiles)) {
      delete resolved.size;
    }
    // Validate fixed-shape models (gpt-image-2.6-*, seedream-5.0-flash, seedream-5.5) first so unsupported
    // aspect_ratio/resolution/size inputs never fall through to contradictory pair-required or profile-completion errors.
    if (assertUnsupportedFixedOpenDesignImageParameters(model, resolved, imageProfiles, opImageProfiles, isEdit)) {
      if (
        resolved.background === 'transparent'
        && typeof resolved.output_format === 'string'
        && /^jpe?g$/i.test(resolved.output_format.trim())
      ) {
        throw new Error('Transparent background cannot be combined with JPEG output format; use PNG or omit output_format.');
      }
      return resolved;
    }
    if (resolved.size !== undefined && resolved.output !== undefined) throw new Error('Cannot combine size with output.');
    if (imageProfiles && (resolved.aspect_ratio !== undefined || resolved.resolution !== undefined)) {
      if (resolved.size !== undefined) throw new Error('Cannot combine size with aspect_ratio or resolution.');
      if (resolved.output !== undefined) throw new Error('Cannot combine output with aspect_ratio or resolution.');
      if (resolved.aspect_ratio !== undefined) {
        const validRatio = typeof resolved.aspect_ratio === 'string' && imageProfiles.profiles.some(p => p.aspect_ratio === resolved.aspect_ratio);
        if (!validRatio) {
          if (parameters.aspect_ratio !== undefined) {
            const availableRatios = [...new Set(imageProfiles.profiles.map(p => p.aspect_ratio))].join(', ');
            throw new Error(`Aspect ratio ${String(resolved.aspect_ratio)} is not available for this model (available: ${availableRatios}).`);
          }
          delete resolved.aspect_ratio;
        }
      }
      if (resolved.resolution !== undefined) {
        const validRes = typeof resolved.resolution === 'string' && imageProfiles.profiles.some(p => p.resolution === resolved.resolution);
        if (!validRes) {
          if (parameters.resolution !== undefined) {
            const availableResolutions = (compatibleImageResolutions(model, resolved.aspect_ratio, isEdit)
              ?? [...new Set(imageProfiles.profiles.map(p => p.resolution))]).join(', ');
            throw new Error(`Resolution ${String(resolved.resolution)} is not available for ${model.id} (available: ${availableResolutions}).`);
          }
          delete resolved.resolution;
        }
      }
      const hasRatio = resolved.aspect_ratio !== undefined, hasResolution = resolved.resolution !== undefined;
      if (hasRatio && hasResolution) {
        if (!imageProfiles.profiles.some(p => p.aspect_ratio === resolved.aspect_ratio && p.resolution === resolved.resolution)) {
          if (parameters.aspect_ratio !== undefined || parameters.resolution !== undefined) {
            const availableForRatio = [...new Set(imageProfiles.profiles.filter(p => p.aspect_ratio === resolved.aspect_ratio).map(p => p.resolution))].join(', ');
            throw new Error(`Resolution ${String(resolved.resolution)} is not available for aspect ratio ${String(resolved.aspect_ratio)}${availableForRatio ? ` (available: ${availableForRatio})` : ''}.`);
          }
          delete resolved.aspect_ratio;
          delete resolved.resolution;
        }
      } else if (hasRatio) {
        const matching = imageProfiles.profiles.filter(p => p.aspect_ratio === resolved.aspect_ratio);
        const preferred = matching.find(p => p.resolution === model.defaults?.resolution)
          ?? matching.find(p => p.resolution === imageProfiles.default?.resolution) ?? matching[0];
        if (preferred) resolved.resolution = preferred.resolution;
      } else if (hasResolution) {
        const matching = imageProfiles.profiles.filter(p => p.resolution === resolved.resolution);
        const preferred = matching.find(p => p.aspect_ratio === model.defaults?.aspect_ratio)
          ?? matching.find(p => p.aspect_ratio === imageProfiles.default?.aspect_ratio) ?? matching[0];
        if (preferred) resolved.aspect_ratio = preferred.aspect_ratio;
      }
    } else if (!imageProfiles && (resolved.aspect_ratio !== undefined || resolved.resolution !== undefined)) {
      if (resolved.size !== undefined) throw new Error('Cannot combine size with aspect_ratio or resolution.');
      if (resolved.output !== undefined) throw new Error('Cannot combine output with aspect_ratio or resolution.');
      if (typeof resolved.aspect_ratio !== 'string' || !resolved.aspect_ratio.trim() || typeof resolved.resolution !== 'string' || !resolved.resolution.trim()) {
        throw new Error(model.provider === 'account'
          ? 'OpenDesign account image requests require both aspect_ratio and resolution together.'
          : 'OpenDesign Cloud image requests require both aspect_ratio and resolution together, or an explicit output object.');
      }
    }
    assertOpenDesignImageParameters(model, resolved, imageProfiles, opImageProfiles, isEdit);
  }
  return resolved;
}

function sortResolutions(values: string[]): string[] {
  return values
    .map((value, idx) => {
      const match = /^(\d+)p$/i.exec(value);
      return { value, idx, rank: match ? Number(match[1]) : Number.POSITIVE_INFINITY };
    })
    .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
    .map(item => item.value);
}

function parseAudioBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (['true', 'on', 'with_audio', 'yes', '1'].includes(normalized)) return true;
  if (['false', 'off', 'without_audio', 'no', '0'].includes(normalized)) return false;
  return undefined;
}

function publishedAudioValues(raw: unknown): { values: boolean[]; default?: boolean } | undefined {
  if (isRecord(raw) && raw.const !== undefined) {
    const parsed = parseAudioBoolean(raw.const);
    return parsed !== undefined ? { values: [parsed], default: parsed } : undefined;
  }
  if (isRecord(raw) && Array.isArray(raw.enum)) {
    const values = [...new Set(raw.enum.map(parseAudioBoolean).filter((v): v is boolean => v !== undefined))];
    if (!values.length) return undefined;
    const def = parseAudioBoolean(raw.default);
    return { values, ...(def !== undefined ? { default: def } : {}) };
  }
  const envelope = publishedStrings(raw, true);
  if (!envelope) return undefined;
  const values = [...new Set(envelope.values.map(parseAudioBoolean).filter((v): v is boolean => v !== undefined))];
  if (!values.length) return undefined;
  const def = envelope.default !== undefined ? parseAudioBoolean(envelope.default) : undefined;
  return { values, ...(def !== undefined ? { default: def } : {}) };
}

function publishedAudioToggle(model: Model): { default: boolean } | undefined {
  const published = publishedAudioValues(model.nativeOptions?.audio);
  if (published) {
    return published.values.length >= 2 ? { default: published.default ?? true } : undefined;
  }
  if (getAmrVideoAudioFallback(model.modelId) === 'toggle_on') return { default: true };
  return undefined;
}

/**
 * Published AMR `capabilities.parameters.background` enum values valid for the current image operation
 * (`image_generations` or `image_edits`). Falls back to `['auto', 'opaque', 'transparent']` for
 * `gpt-image-2.6-*` when `capabilities.parameters.background` is absent.
 */
function publishedBackgroundValues(model: Model, hasInputImage: boolean): string[] | undefined {
  const params = isRecord(model.nativeOptions?.parameters) ? model.nativeOptions.parameters : undefined;
  const bg = isRecord(params?.background) ? params.background : undefined;
  if (bg) {
    const rawValues = Array.isArray(bg.values) ? bg.values : Array.isArray(bg.enum) ? bg.enum : undefined;
    const values = rawValues
      ? [...new Set(rawValues.filter((item): item is string => typeof item === 'string').map(item => item.trim()).filter(Boolean))]
      : [];
    if (!values.length) return undefined;
    const ops = Array.isArray(bg.operations) ? bg.operations : undefined;
    if (ops) {
      const currentOp = hasInputImage ? 'image_edits' : 'image_generations';
      if (!ops.includes(currentOp)) return undefined;
    }
    return values;
  }
  return /^gpt-image-2\.6-/.test(model.modelId) ? ['auto', 'opaque', 'transparent'] : undefined;
}

/**
 * Whether an OpenDesign image model supports general transparent background output in the Studio UI.
 * Reads live AMR `capabilities.parameters.background` first (e.g. `seedream-5.5`, `nano-banana-3`,
 * `gpt-image-2.6-*`), requiring `image_generations` support so edit-only alpha-preserving models
 * (`seedream-5.0-flash`/`pro`, which reject opaque inputs) do not advertise a broken general toggle.
 * Falls back to `gpt-image-2.6-*` when `capabilities.parameters.background` is absent.
 */
function supportsPublishedTransparentBackground(model: Model, hasInputImage: boolean): boolean {
  const params = isRecord(model.nativeOptions?.parameters) ? model.nativeOptions.parameters : undefined;
  const bg = isRecord(params?.background) ? params.background : undefined;
  if (bg) {
    const values = publishedBackgroundValues(model, hasInputImage);
    if (!values || !values.includes('transparent')) return false;
    const ops = Array.isArray(bg.operations) ? bg.operations : undefined;
    if (!ops) return true;
    return ops.includes('image_generations');
  }
  return /^gpt-image-2\.6-/.test(model.modelId);
}

/** Whether an OpenDesign Cloud/account video model permanently generates native audio with no toggle. */
export function videoAudioAlwaysOn(model: Model): boolean {
  if (!isOpenDesignMedia(model) || model.modality !== 'video') return false;
  const published = publishedAudioValues(model.nativeOptions?.audio);
  if (published) return published.values.length === 1 && published.values[0] === true;
  return getAmrVideoAudioFallback(model.modelId) === 'always_on';
}

/** Whether an OpenDesign Cloud/account video model enables native audio when `generate_audio` is omitted. */
export function defaultVideoAudioEnabled(model: Model): boolean {
  return isOpenDesignMedia(model) && model.modality === 'video'
    && (publishedAudioToggle(model)?.default === true || videoAudioAlwaysOn(model));
}

const qualityChoiceOrder = ['low', 'medium', 'high'] as const;

function sortQualityValues(values: string[]): string[] {
  return [...values].sort((a, b) => {
    const ia = qualityChoiceOrder.indexOf(a as (typeof qualityChoiceOrder)[number]);
    const ib = qualityChoiceOrder.indexOf(b as (typeof qualityChoiceOrder)[number]);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return 0;
  });
}

function imageQuality(model: Model) {
  const published = publishedStrings(model.nativeOptions?.quality);
  if (published) return { ...published, values: sortQualityValues(published.values) };
  if (isFlareImage(model) && model.nativeOptions?.quality !== undefined) return { values: [], default: undefined };
  // Studio previews without a live catalog retain the provider choices. Tool models always project an explicit quality envelope.
  if (model.modelId.startsWith('gpt-image-2.6-')) return { values: [...qualityChoiceOrder], default: 'low' };
  return undefined;
}

/** Project the provider catalog onto the tool runtime without changing direct AMR or queued jobs. */
export function imageToolModel(model: Model): Model {
  if (!isFlareImage(model)) return model;
  const published = publishedStrings(model.nativeOptions?.quality);
  const values = FLARE_TOOL_QUALITIES.filter(value => published?.values.includes(value));
  const fallback = values.find(value => value === published?.default) ?? values[0];
  const nativeOptions = { ...model.nativeOptions, quality: { values, default: fallback } };
  const defaults = { ...model.defaults };
  if (!values.some(value => value === defaults.quality)) delete defaults.quality;
  // Saved geometry belongs to a specific operation. Advertise only the live profile defaults.
  for (const key of ['size', 'aspect_ratio', 'resolution', 'output']) delete defaults[key];
  const projected = { ...model, nativeOptions, defaults };
  return { ...projected, generationOptions: generationOptions(projected) };
}

/** Transitional fallback for fixed-shape OpenDesign image models whose native ADR 0005 catalog omits
 * transparent background or output profiles. Fixed models omit geometry controls. */
function openDesignImageFields(model: Model, hasInputImage = false): GenerationOption[] | undefined {
  if (/^gpt-image-2\.6-/.test(model.modelId)) {
    const quality = imageQuality(model)!;
    return [
      ...(quality.values.length ? [choice('quality', 'Quality', quality.values, quality.default ?? quality.values[0])] : []),
      { ...choice('background', 'Background', []), choices: [{ value: 'transparent', label: 'Transparent' }] },
    ];
  }
  if (isFixedSeedreamModel(model.modelId)) {
    const sizes = seedreamSizes(model);
    const fixed: GenerationOption[] = [choice('size', 'Resolution', sizes.values, sizes.default)];
    if (supportsPublishedTransparentBackground(model, hasInputImage)) {
      fixed.push({ ...choice('background', 'Background', []), choices: [{ value: 'transparent', label: 'Transparent' }] });
    }
    return fixed;
  }
  return undefined;
}

/** Exact endpoint profiles, checked 2026-11-15. Sources: docs/generation-options.md.
 * An unknown catalogue model deliberately gets no guessed schema. */
export function generationOptions(model: Model, hasInputImage = false): GenerationOptions | undefined {
  const endpoint = `${model.provider}:${model.modelId}`;
  if (endpoint === 'codex:image-generation' && model.modality === 'image') return enrichGenerationOptionsWithSSOT('image', { delivery: 'prompt', fields: [
    choice('aspect_ratio', 'Aspect ratio', ['1:1', '4:3', '3:4', '16:9', '9:16'], undefined, 'ratio'),
    choice('background', 'Background', ['opaque', 'transparent']),
  ] });
  let fields: GenerationOption[] | undefined;
  if (endpoint === 'atlascloud:google/nano-banana-2/text-to-image' && model.modality === 'image') fields = [
    choice('aspect_ratio', 'Aspect ratio', ['1:1', '3:2', '2:3', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'], undefined, 'ratio'),
    choice('resolution', 'Resolution', ['1k', '2k', '4k']), choice('output_format', 'Output format', ['default', 'png', 'jpeg']),
    choice('thinking_level', 'Thinking level', ['default', 'minimal', 'high']), toggle('enable_web_search', 'Web search'), number('seed', 'Seed', -1),
  ];
  if (endpoint === 'atlascloud:bytedance/seedance-2.0/text-to-video' && model.modality === 'video') fields = [
    choice('ratio', 'Aspect ratio', ['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9'], undefined, 'ratio'),
    { ...choice('resolution', 'Resolution', []), choices: ['480p', '720p', '720p-SR', '1080p', '1080p-SR', '1440p-SR', '4k'].map(value => ({ value, label: value, ...(value === '4k' ? { requires: { ratio: '16:9' } } : {}) })) },
    choice('duration', 'Duration (seconds)', [-1, ...Array.from({ length: 12 }, (_, i) => i + 4)], 5),
    toggle('generate_audio', 'Generate audio', true), choice('bitrate_mode', 'Bitrate', ['standard', 'high']), number('seed', 'Seed'),
  ];
  if (endpoint === 'atlascloud:suno/chirp-v4' && model.modality === 'audio') fields = [toggle('instrumental', 'Instrumental only'), choice('vocal_gender', 'Vocal gender', ['Male', 'Female'])];
  if (endpoint === 'fal:fal-ai/flux/schnell' && model.modality === 'image') fields = [
    { ...choice('image_size', 'Image size', [], 'landscape_4_3', 'ratio'), choices: [
      ['square_hd', '1:1 HD'], ['square', '1:1'], ['portrait_4_3', '3:4'], ['portrait_16_9', '9:16'], ['landscape_4_3', '4:3'], ['landscape_16_9', '16:9'],
    ].map(([value, label]) => ({ value, label })) },
    { ...number('num_images', 'Output count', 1, 1, 4), presentation: 'count' }, choice('output_format', 'Output format', ['jpeg', 'png'], 'jpeg'), number('seed', 'Seed'),
  ];
  if (endpoint === 'fal:fal-ai/wan/v2.2-a14b/text-to-video' && model.modality === 'video') fields = [
    choice('aspect_ratio', 'Aspect ratio', ['16:9', '9:16', '1:1'], '16:9', 'ratio'), choice('resolution', 'Resolution', ['480p', '580p', '720p'], '720p'),
    number('num_frames', 'Frames', 81, 17, 161), number('frames_per_second', 'Frames per second', 16, 4, 60),
    toggle('enable_prompt_expansion', 'Expand prompt'), text('negative_prompt', 'Negative prompt'), number('seed', 'Seed'),
  ];
  if (endpoint === 'fal:fal-ai/kokoro/american-english' && model.modality === 'audio') fields = [
    choice('voice', 'Speech voice', ['af_heart', 'af_alloy', 'af_aoede', 'af_bella', 'af_jessica', 'af_kore', 'af_nicole', 'af_nova', 'af_river', 'af_sarah', 'af_sky', 'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael', 'am_onyx', 'am_puck', 'am_santa'], 'af_heart'),
    number('speed', 'Speech speed', 1, undefined, undefined, 0.1),
  ];
  if (endpoint === 'fal:fal-ai/elevenlabs/sound-effects/v2' && model.modality === 'audio') fields = [
    number('duration_seconds', 'Duration (seconds)', undefined, 0.5, 22, 0.5),
    toggle('loop', 'Seamless loop'),
  ];
  // Transitional AMR audio_sound_effects contract (ADR 0005 returns `capabilities: {}`).
  if (isOpenDesignMedia(model) && model.modality === 'audio' && isSfxModel(model)) fields = [
    number('duration_seconds', 'Duration (seconds)', undefined, 0.5, 30, 0.5),
    toggle('loop', 'Seamless loop'),
    number('prompt_influence', 'Prompt influence', 0.3, 0, 1, 0.05),
  ];
  const publishedForFixed = isOpenDesignMedia(model) && model.modality === 'image' ? publishedImageProfiles(model, hasInputImage) : undefined;
  const fixedImageFields = isOpenDesignMedia(model) && model.modality === 'image' && !usesPublishedGeometry(model, publishedForFixed)
    ? openDesignImageFields(model, hasInputImage)
    : undefined;
  if (fixedImageFields) fields = fixedImageFields;
  // Cloud and account image models publish output profile pairs (`profiles`), legacy `sizes`, and optional `quality`.
  else if (isOpenDesignMedia(model) && model.modality === 'image') {
    const imageFields: GenerationOption[] = [];
    const profiles = publishedForFixed;
    if (profiles) {
      const ratios = [...new Set(profiles.profiles.map(p => p.aspect_ratio))];
      const resolutions = [...new Set(profiles.profiles.map(p => p.resolution))];
      if (ratios.length) imageFields.push(choice('aspect_ratio', 'Aspect ratio', ratios, profiles.default?.aspect_ratio, 'ratio'));
      if (resolutions.length) imageFields.push(choice('resolution', 'Resolution', resolutions, profiles.default?.resolution));
    } else {
      const sizes = publishedStrings(model.nativeOptions?.sizes);
      if (sizes) {
        const resolutionTiers = sizes.values.every(value => /^\d+(?:\.\d+)?K$/i.test(value));
        imageFields.push(choice('size', resolutionTiers ? 'Resolution' : 'Image size', sizes.values, sizes.default));
      }
    }
    const quality = isFlareImage(model) ? imageQuality(model) : publishedStrings(model.nativeOptions?.quality);
    if (quality?.values.length) imageFields.push(choice('quality', 'Quality', sortQualityValues(quality.values), quality.default));
    if (supportsPublishedTransparentBackground(model, hasInputImage)) {
      imageFields.push({ ...choice('background', 'Background', []), choices: [{ value: 'transparent', label: 'Transparent' }] });
    }
    if (imageFields.length) fields = imageFields;
  }
  // Cloud and account video models publish allowed ratios, resolutions and integer durations via `capabilities`.
  if (isOpenDesignMedia(model) && model.modality === 'video') {
    const videoFields: GenerationOption[] = [];
    const ratios = publishedStrings(model.nativeOptions?.ratios, true);
    if (ratios) videoFields.push(choice('ratio', 'Aspect ratio', ratios.values, ratios.default, 'ratio'));
    const resolutions = publishedStrings(model.nativeOptions?.resolutions, true);
    if (resolutions) videoFields.push(choice('resolution', 'Resolution', sortResolutions(resolutions.values), resolutions.default));
    const durations = publishedDurations(model.nativeOptions?.durations);
    if (durations) {
      videoFields.push(
        durations.contiguous
          ? number('duration', 'Duration (seconds)', durations.default, durations.values[0], durations.values.at(-1)!, 1)
          : choice('duration', 'Duration (seconds)', durations.values, durations.default),
      );
    }
    const audio = publishedAudioToggle(model);
    if (audio) videoFields.push(toggle('generate_audio', 'Generate audio', audio.default));
    if (videoFields.length) fields = videoFields;
  }
  // Speech models use verified voices from `shared/amr-media-contract.ts` (unknown speech models fall back to a required Voice ID input).
  if (cloudSpeech(model)) { const voices = resolvedCloudSpeechVoices(model); fields = [voices ? { key: 'voice', label: 'Speech voice', kind: 'choice', choices: voices, default: voices[0].value, allowCustom: true } : text('voice', 'Voice ID', true)]; }
  // Transitional AMR audio_music contract (ADR 0005 returns `capabilities: {}`).
  // Both account (`--duration`) and Cloud API (`duration` -> `music_length_ms`) accept whole-second music durations.
  // Dedicated sound-effects models (e.g. elevenlabs-sound-v3) use /audio/sound-effects with duration_seconds/loop/prompt_influence instead.
  if (isOpenDesignMedia(model) && model.modality === 'audio' && !isSpeechModel(model) && !isSfxModel(model)) {
    const isElevenLabsMusic = /^elevenlabs-music/i.test(model.modelId);
    if (model.provider === 'opendesign' && model.modelId === 'elevenlabs-music-v2') {
      fields = [number('music_length_ms', 'Duration (seconds)', undefined, 3_000, 300_000, 1_000)];
    } else {
      fields = [isElevenLabsMusic
        ? number('duration', 'Duration (seconds)', undefined, 3, 300)
        : number('duration', 'Duration (seconds)', undefined, 1)];
    }
  }
  // OpenAI-compatible audio endpoints (`compatibleProvider` in gateway/service.ts) require a non-empty `voice` for all audio models.
  if (model.modality === 'audio' && model.provider !== 'account' && !isGatewayProvider(model.provider)) {
    fields = [text('voice', 'Voice ID', true)];
  }
  return fields ? enrichGenerationOptionsWithSSOT(model.modality, { delivery: 'provider', fields }) : undefined;
}

function formatInvalidOptionError(field: GenerationOption): string {
  const base = `Invalid ${field.label}: ${field.key}`;
  if (field.kind === 'choice' && field.choices?.length) {
    return `${base} (allowed: ${field.choices.map(c => String(c.value)).join(', ')})`;
  }
  if (field.kind === 'boolean') return `${base} (expected boolean)`;
  if (field.kind === 'text') return `${base} (expected non-empty string)`;
  if (field.kind === 'number') {
    const typeLabel = field.step === 1 ? 'integer' : 'number';
    if (field.min !== undefined && field.max !== undefined) return `${base} (expected ${typeLabel} between ${field.min} and ${field.max})`;
    if (field.min !== undefined) return `${base} (expected ${typeLabel} >= ${field.min})`;
    if (field.max !== undefined) return `${base} (expected ${typeLabel} <= ${field.max})`;
    return `${base} (expected ${typeLabel})`;
  }
  return base;
}

export function musicWireParameters(parameters: Record<string, unknown>): Record<string, unknown> {
  const { duration, ...rest } = parameters;
  return typeof duration === 'number' && rest.music_length_ms === undefined
    ? { ...rest, music_length_ms: Math.round(duration * 1000) }
    : parameters;
}

function validateMusicLength(model: Model, parameters: Record<string, unknown>) {
  const { duration, music_length_ms: ms } = parameters;
  if (duration !== undefined) {
    if (typeof duration !== 'number' || !Number.isInteger(duration) || duration < 1) {
      throw new Error('Invalid Duration: duration must be a positive integer.');
    }
    if (/^elevenlabs-music/i.test(model.modelId) && (duration < 3 || duration > 300)) {
      throw new Error('Invalid Duration: duration must be between 3 and 300 seconds.');
    }
    if (ms !== undefined) throw new Error('Cannot combine duration with music_length_ms for music generation.');
  }
  if (ms === undefined) return;
  if (typeof ms !== 'number' || !Number.isInteger(ms) || ms <= 0) {
    throw new Error('Invalid Music length: music_length_ms (expected positive integer milliseconds).');
  }
  if (/^elevenlabs-music/i.test(model.modelId) && (ms < 3_000 || ms > 300_000)) {
    throw new Error('Invalid Music length: music_length_ms (expected integer milliseconds between 3000 and 300000).');
  }
}

/** Validate maintained fields; preserve the advanced provider-native escape hatch. */
export function validateGenerationOptions(
  model: Model,
  parameters: Record<string, unknown>,
  hasInputImage = false,
  resolvedOptions?: GenerationOptions,
) {
  const isEdit = hasInputImage || (Array.isArray(parameters.images) && parameters.images.length > 0);
  const schema = generationOptions(model, isEdit) ?? resolvedOptions ?? model.generationOptions;
  if (isFlareImage(model) && parameters.quality !== undefined && !imageQuality(model)?.values.length) {
    throw new Error(`Model ${model.id} has no supported quality values. Omit parameters.quality.`);
  }
  if (isOpenDesignMedia(model) && model.modality === 'audio' && !isSpeechModel(model) && !isSfxModel(model)) {
    validateMusicLength(model, parameters);
  }
  for (const field of schema?.fields ?? []) {
    const value = parameters[field.key];
    if (value === undefined) {
      if (field.required) {
        if (field.key === 'voice' && model.modality === 'audio' && model.provider !== 'account' && !isGatewayProvider(model.provider)) {
          throw new Error(`${field.label} is required (set parameters.voice, e.g. "alloy" or your provider's voice ID)`);
        }
        throw new Error(`${field.label} is required`);
      }
      continue;
    }
    // fal also accepts custom dimensions; the quick picker is only a subset.
    if (field.key === 'image_size' && value && typeof value === 'object' && !Array.isArray(value)) {
      const { width, height } = value as Record<string, unknown>;
      if ([width, height].every(n => typeof n === 'number' && Number.isInteger(n) && n > 0)) continue;
    }
    if (field.allowCustom && typeof value === 'string' && value.trim() && !field.choices?.some(c => c.value === value)) continue;
    // Allow auto duration (-1) only when the backend explicitly advertises supports_auto_duration.
    if (field.key === 'duration' && value === -1 && supportsAutoVideoDuration(model)) {
      continue;
    }
    // UI exposes only the "transparent" toggle for OpenDesign image models, while API/MCP callers may
    // send any AMR-published background enum value (e.g. "auto", "opaque", "transparent").
    if (field.key === 'background' && isOpenDesignMedia(model) && model.modality === 'image') {
      const allowedBackgrounds = publishedBackgroundValues(model, isEdit);
      if (allowedBackgrounds) {
        if (typeof value === 'string' && allowedBackgrounds.includes(value)) continue;
        throw new Error(`Invalid ${field.label}: ${field.key} (allowed: ${allowedBackgrounds.join(', ')})`);
      }
    }
    const valid = field.kind === 'choice' ? field.choices?.some(c => c.value === value)
      : field.kind === 'boolean' ? typeof value === 'boolean'
      : field.kind === 'text' ? typeof value === 'string' && (!field.required || !!value.trim())
      : typeof value === 'number' && Number.isFinite(value) && (field.step !== 1 || Number.isInteger(value)) && (field.min === undefined || value >= field.min) && (field.max === undefined || value <= field.max);
    if (!valid) throw new Error(formatInvalidOptionError(field));
    const requires = field.choices?.find(c => c.value === value)?.requires;
    if (requires) for (const [key, required] of Object.entries(requires)) {
      if (parameters[key] !== required) throw new Error(`${field.label} ${value} requires ${key} ${required}`);
    }
  }
  if (videoAudioAlwaysOn(model) && parameters.generate_audio === false) {
    throw new Error(`Model ${model.id} permanently generates native audio and does not support generate_audio=false.`);
  }
  const imageProfiles = publishedImageProfiles(model, isEdit);
  const opImageProfiles = exactOperationImageProfiles(model, isEdit);
  assertOpenDesignImageParameters(model, parameters, imageProfiles, opImageProfiles, isEdit);
  if (imageProfiles && typeof parameters.aspect_ratio === 'string' && typeof parameters.resolution === 'string') {
    if (!imageProfiles.profiles.some(p => p.aspect_ratio === parameters.aspect_ratio && p.resolution === parameters.resolution)) {
      const availableForRatio = [...new Set(imageProfiles.profiles.filter(p => p.aspect_ratio === parameters.aspect_ratio).map(p => p.resolution))].join(', ');
      throw new Error(`Resolution ${parameters.resolution} is not available for aspect ratio ${parameters.aspect_ratio}${availableForRatio ? ` (available: ${availableForRatio})` : ''}.`);
    }
  }
}

/** Validate OpenDesign (account + Cloud) request-level media guards shared by pre-queue `submit()`, dry-run preflight, and both adapters. */
export function assertOpenDesignMediaRequestParameters(
  model: Model,
  resolvedParameters: Record<string, unknown>,
  prompt: string,
): void {
  if (!isOpenDesignMedia(model)) return;
  const audio = model.modality === 'audio';
  if (audio) assertAmrMusicPromptLength(model.modelId, prompt);
  const speech = audio && isSpeechModel(model);
  const music = audio && !speech;
  const soundEffects = music && isSfxModel(model);
  if (model.provider === 'account' && resolvedParameters.images !== undefined) {
    throw new Error('Account reference images must use pinned references');
  }
  if (
    model.modality === 'image'
    && Array.isArray(resolvedParameters.images)
    && resolvedParameters.images.length > 0
    && (model.maxInputImages === 0 || model.nativeOptions?.max_input_images === 0)
  ) {
    throw new Error(`Model ${model.id} does not accept reference images (max_input_images is 0).`);
  }
  if (music && resolvedParameters.voice !== undefined) {
    throw new Error(
      model.provider === 'account'
        ? 'Unsupported account model parameter: voice is only supported for speech models'
        : 'Unsupported model parameter: voice is only supported for speech models',
    );
  }
  if (soundEffects) {
    if (prompt.trim().length > 450) {
      throw new Error('Sound effects prompt must be at most 450 characters');
    }
    const wrongDurationKeys = ['duration', 'music_length_ms'].filter(key => resolvedParameters[key] !== undefined);
    if (wrongDurationKeys.length) {
      throw new Error(`Model ${model.id} uses parameters.duration_seconds (0.5–30), not ${wrongDurationKeys.join(', ')}.`);
    }
  }
  if (music && !soundEffects) {
    if (!prompt.trim()) {
      throw new Error('Music generation requires a non-empty prompt');
    }
    if (resolvedParameters.duration_seconds !== undefined) {
      throw new Error(`Model ${model.id} uses parameters.duration (seconds) or parameters.music_length_ms, not duration_seconds.`);
    }
    validateMusicLength(model, resolvedParameters);
  }
  if (speech && (typeof resolvedParameters.voice !== 'string' || !resolvedParameters.voice.trim())) {
    throw new Error(model.provider === 'account' ? 'Choose a voice in parameters.voice' : 'Choose a provider voice ID in parameters.voice');
  }
  if (model.modality === 'video') {
    if (resolvedParameters.aspect_ratio !== undefined) {
      throw new Error('OpenDesign video models use parameters.ratio (not aspect_ratio).');
    }
    if (resolvedParameters.duration_seconds !== undefined) {
      throw new Error('OpenDesign video models use parameters.duration (integer seconds), not duration_seconds.');
    }
    if (resolvedParameters.generate_audio !== undefined && typeof resolvedParameters.generate_audio !== 'boolean') {
      throw new Error(
        model.provider === 'account'
          ? 'Invalid account model parameter: generate_audio must be boolean'
          : 'Invalid model parameter: generate_audio must be boolean',
      );
    }
    if (videoAudioAlwaysOn(model) && resolvedParameters.generate_audio === false) {
      throw new Error(`Model ${model.id} permanently generates native audio and does not support generate_audio=false.`);
    }
    if (resolvedParameters.ratio !== undefined && (typeof resolvedParameters.ratio !== 'string' || !resolvedParameters.ratio.trim())) {
      throw new Error(
        model.provider === 'account'
          ? 'Invalid account model parameter: ratio must be a non-empty string'
          : 'Invalid model parameter: ratio must be a non-empty string',
      );
    }
    if (resolvedParameters.resolution !== undefined && (typeof resolvedParameters.resolution !== 'string' || !resolvedParameters.resolution.trim())) {
      throw new Error(
        model.provider === 'account'
          ? 'Invalid account model parameter: resolution must be a non-empty string'
          : 'Invalid model parameter: resolution must be a non-empty string',
      );
    }
    if (resolvedParameters.duration !== undefined) {
      const autoAllowed = resolvedParameters.duration === -1 && supportsAutoVideoDuration(model);
      if (!autoAllowed && (typeof resolvedParameters.duration !== 'number' || !Number.isInteger(resolvedParameters.duration) || resolvedParameters.duration <= 0)) {
        throw new Error(
          model.provider === 'account'
            ? 'Invalid account model parameter: duration must be a positive integer'
            : 'Invalid model parameter: duration must be a positive integer',
        );
      }
    }
  }
}
