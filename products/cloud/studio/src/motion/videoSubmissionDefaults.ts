import type { GenerationJob, Model } from '../../../shared/gateway';
import {
  generationOptions,
  resolveGenerationParameters,
  supportsAutoVideoDuration,
  usesInputImageRatio,
  type GenerationImageInput,
  type GenerationOption,
} from '../../../shared/generation-options';

function isValidVideoOptionValue(model: Model, field: GenerationOption, candidate: unknown): boolean {
  if (field.key === 'duration' && candidate === -1 && supportsAutoVideoDuration(model)) return true;
  if (field.kind === 'choice') {
    return Boolean(field.choices?.some(choice => choice.value === candidate))
      || Boolean(field.allowCustom && typeof candidate === 'string' && candidate.trim());
  }
  if (field.kind === 'number') {
    return typeof candidate === 'number' && Number.isFinite(candidate)
      && (field.step !== 1 || Number.isInteger(candidate))
      && (field.min === undefined || candidate >= field.min)
      && (field.max === undefined || candidate <= field.max);
  }
  if (field.kind === 'boolean') return typeof candidate === 'boolean';
  if (field.kind === 'text') return typeof candidate === 'string' && Boolean(candidate.trim());
  return false;
}

/** Validate a structured draft parameter value against the active model schema. */
export function isValidDraftOptionValue(
  model: Model,
  field: GenerationOption,
  val: unknown,
  allowedResolutions?: string[],
): boolean {
  if (field.key === 'duration' && val === -1 && supportsAutoVideoDuration(model)) return true;
  if (field.kind === 'choice') {
    const inChoices = Boolean(field.choices?.some(choice => choice.value === val))
      || Boolean(field.allowCustom && typeof val === 'string' && val.trim());
    return inChoices && (field.key !== 'resolution' || !allowedResolutions || allowedResolutions.includes(String(val)));
  }
  if (field.kind === 'boolean') return typeof val === 'boolean';
  if (field.kind === 'number') {
    return typeof val === 'number' && Number.isFinite(val)
      && (field.step !== 1 || Number.isInteger(val))
      && (field.min === undefined || val >= field.min)
      && (field.max === undefined || val <= field.max);
  }
  return field.kind === 'text' && typeof val === 'string';
}

/**
 * Fill displayed video parameter defaults (WYSIWYS) so untouched controls submit the exact
 * valid values rendered in Video Studio without overriding explicit overrides, saved valid
 * model defaults, first-frame ratio suppression, or reference-video auto duration (-1).
 */
export function applyVideoDisplayedDefaults(
  model: Model,
  parameters: Record<string, unknown>,
  resolved: Record<string, unknown>,
  input: GenerationImageInput,
) {
  if (model.modality !== 'video') return;
  const fields = (model.generationOptions ?? generationOptions(model, false))?.fields;
  if (!fields?.length) return;
  const suppressRatio = usesInputImageRatio(model, input, parameters);
  const constraints = Object.assign(
    {},
    ...fields.map(field => field.choices?.find(choice => choice.value === (parameters[field.key] ?? resolved[field.key]))?.requires),
  ) as Record<string, string | number>;
  for (const field of fields) {
    if (field.key === 'seed' || field.presentation === 'count') continue;
    if (suppressRatio && field.key === 'ratio') continue;
    if (parameters[field.key] !== undefined) continue;
    const candidate = resolved[field.key] ?? field.default;
    if (candidate === undefined) continue;
    if (constraints[field.key] !== undefined && constraints[field.key] !== candidate) continue;
    if (!isValidVideoOptionValue(model, field, candidate)) continue;
    if (field.kind === 'choice') {
      const requires = field.choices?.find(choice => choice.value === candidate)?.requires;
      if (requires && Object.entries(requires).some(([reqKey, reqVal]) => (parameters[reqKey] ?? resolved[reqKey]) !== reqVal)) continue;
    }
    parameters[field.key] = candidate;
  }
}

/** Hydrate a possibly stripped persisted job model with live catalog capabilities/defaults when available. */
function hydrateModelForDefaults(model: Model, catalogModels?: readonly Model[]): Model {
  const live = catalogModels?.find(entry => entry.id === model.id);
  if (!live) return model;
  return {
    ...live,
    ...model,
    nativeOptions: model.nativeOptions ?? live.nativeOptions,
    generationOptions: model.generationOptions ?? live.generationOptions,
    defaults: model.defaults ?? live.defaults,
  };
}

/**
 * Resolve a video submission's parameters by preserving all explicit parameters and valid saved
 * model defaults, then filling any missing displayed defaults (WYSIWYS) without overriding
 * first-frame ratio suppression or explicit auto duration (-1).
 */
export function resolveVideoSubmissionParameters(
  model: Model | undefined,
  parameters: Record<string, unknown> | undefined,
  input: GenerationImageInput = false,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...parameters };
  if (!model || model.modality !== 'video') return next;
  let resolved: Record<string, unknown>;
  try {
    resolved = resolveGenerationParameters(model, next, input);
  } catch {
    // fail-open: preserve explicit parameters so downstream validation surfaces the exact error
    return next;
  }
  applyVideoDisplayedDefaults(model, next, resolved, input);
  return next;
}

/** Return true when an error represents an intentional abort (e.g. workspace switch). */
export function isAbortError(error: unknown): boolean {
  return (error instanceof Error || error instanceof DOMException) && error.name === 'AbortError';
}

/**
 * Return true when explicit video parameters already carry duration, resolution, and either
 * ratio/aspect_ratio or a first-frame anchor (so a non-Abort catalog outage won't send an
 * incomplete payload).
 */
export function hasCompleteExplicitVideoParameters(
  parameters: Record<string, unknown> | undefined,
  hasFirstFrameInput = false,
): boolean {
  if (!parameters) return false;
  const hasDuration = parameters.duration !== undefined || parameters.num_frames !== undefined;
  const hasResolution = parameters.resolution !== undefined;
  if (!hasDuration || !hasResolution) return false;
  if (hasFirstFrameInput) return true;
  if (parameters.ratio !== undefined || parameters.aspect_ratio !== undefined) return true;
  return Array.isArray(parameters.images)
    && parameters.images.some(item => Boolean(item) && typeof item === 'object' && ((item as { role?: unknown }).role === 'first_frame' || (item as { role?: unknown }).role === 'last_frame'));
}

/** Abort when the active workspace epoch changed or an AbortSignal/unmount aborted the flow. */
export function assertRetryEpoch(accountEpoch: number, getEpoch: () => number, aborted = false): void {
  if (aborted || getEpoch() !== accountEpoch) {
    throw new DOMException('The active workspace changed.', 'AbortError');
  }
}

/**
 * Hydrate a historical job's model metadata from cache or live catalog and backfill missing
 * displayed video defaults without swallowing AbortError or sending incomplete retries on outage.
 */
export async function resolveRetryVideoParameters(options: {
  model: Model;
  modality: Model['modality'];
  parameters: Record<string, unknown>;
  references: readonly { role?: string }[];
  hasFirstFrameInput: boolean;
  cachedModels: readonly Model[];
  getEpoch: () => number;
  signal?: AbortSignal;
  loadCatalogModels: () => Promise<readonly Model[] | undefined>;
}): Promise<Record<string, unknown>> {
  const { model, modality, parameters, references, hasFirstFrameInput, cachedModels, getEpoch, signal, loadCatalogModels } = options;
  const accountEpoch = getEpoch();
  assertRetryEpoch(accountEpoch, getEpoch, signal?.aborted);
  if (modality !== 'video') return parameters;
  let retryModel = hydrateModelForDefaults(model, cachedModels);
  if (!retryModel.nativeOptions && !retryModel.generationOptions) {
    try {
      const liveModels = await loadCatalogModels();
      assertRetryEpoch(accountEpoch, getEpoch, signal?.aborted);
      if (liveModels) {
        retryModel = hydrateModelForDefaults(model, liveModels);
        if (!retryModel.nativeOptions && !retryModel.generationOptions && !hasCompleteExplicitVideoParameters(parameters, hasFirstFrameInput)) {
          throw new Error(`Model ${model.id} metadata is unavailable to resolve required video parameters.`);
        }
      }
    } catch (error) {
      if (isAbortError(error) || signal?.aborted || getEpoch() !== accountEpoch) {
        throw isAbortError(error) ? error : new DOMException('The active workspace changed.', 'AbortError');
      }
      if (!hasCompleteExplicitVideoParameters(parameters, hasFirstFrameInput)) throw error;
    }
  }
  assertRetryEpoch(accountEpoch, getEpoch, signal?.aborted);
  return resolveVideoSubmissionParameters(retryModel, parameters, references);
}

/** Build the AssetsPage retry request payload after hydrating missing displayed video defaults. */
export async function buildRetryAssetRequest(
  job: GenerationJob,
  cachedModels: readonly Model[],
  getEpoch: () => number,
  loadCatalogModels: () => Promise<readonly Model[] | undefined>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const accountEpoch = getEpoch();
  assertRetryEpoch(accountEpoch, getEpoch, signal?.aborted);
  const references = job.library?.references ?? job.imageReferences?.map(({ assetId, versionId, role }) => ({ assetId, versionId, role })) ?? [];
  const hasFirstFrameInput = references.some(ref => ref.role === 'first_frame' || ref.role === 'last_frame')
    || (references.length === 1 && !references[0]?.role);
  const parameters = await resolveRetryVideoParameters({
    model: job.model,
    modality: job.modality,
    parameters: job.parameters,
    references,
    hasFirstFrameInput,
    cachedModels,
    getEpoch,
    signal,
    loadCatalogModels,
  });
  assertRetryEpoch(accountEpoch, getEpoch, signal?.aborted);
  return {
    action: 'generate',
    requestId: crypto.randomUUID(),
    modality: job.modality,
    prompt: job.prompt,
    model: job.model.id,
    mode: job.model.mode,
    parameters,
    ...(job.capabilityId ? { capabilityId: job.capabilityId } : {}),
    ...(job.capabilityOptions ? { capabilityOptions: job.capabilityOptions } : {}),
    ...(job.library && !job.library.createNew ? { assetId: job.library.assetId, parentVersionId: job.library.parentVersionId } : {}),
    references,
  };
}

type MediaGeneratorVideoControls = {
  ratio: string;
  ratioOptions: string[];
  duration: number;
  ratioOverridden?: boolean;
  durationOverridden?: boolean;
  durationChoices?: number[];
  durationMin?: number;
  durationMax?: number;
  durationStep?: number;
};

const DEFAULT_GENERATOR_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'];

/**
 * Compute the exact Shape and Duration values/constraints rendered by MediaGenerator so
 * displayed controls match the submitted payload for saved model.defaults and model bounds.
 */
export function resolveMediaGeneratorVideoControls(
  model: Model | undefined,
  ratio: string,
  duration: number,
  options: { ratioTouched: boolean; durationTouched: boolean; extra?: Record<string, unknown> },
): MediaGeneratorVideoControls {
  // Keep non-video (audio/image) placement and shape controls strictly independent of Advanced JSON.
  if (!model || model.modality !== 'video') {
    return { ratio, ratioOptions: DEFAULT_GENERATOR_RATIOS, duration };
  }
  const extra = options.extra;
  const extraRatio = typeof extra?.ratio === 'string' && extra.ratio.trim()
    ? extra.ratio.trim()
    : typeof extra?.aspect_ratio === 'string' && extra.aspect_ratio.trim()
      ? extra.aspect_ratio.trim()
      : undefined;
  const extraPositiveDuration = typeof extra?.duration === 'number' && Number.isFinite(extra.duration) && extra.duration > 0
    ? extra.duration
    : undefined;
  const fields = (model.generationOptions ?? generationOptions(model, false))?.fields ?? [];
  const ratioField = fields.find(field => field.key === 'ratio' || field.key === 'aspect_ratio');
  const durationField = fields.find(field => field.key === 'duration');
  const defaults = resolveVideoSubmissionParameters(model, {}, false);

  const baseRatioOptions = ratioField?.kind === 'choice' && ratioField.choices?.length
    ? ratioField.choices.map(choice => String(choice.value))
    : DEFAULT_GENERATOR_RATIOS;
  const defaultRatio = typeof defaults.ratio === 'string'
    ? defaults.ratio
    : typeof defaults.aspect_ratio === 'string'
      ? defaults.aspect_ratio
      : undefined;
  let effectiveRatio = ratio;
  if (extraRatio !== undefined) {
    effectiveRatio = extraRatio;
  } else if (!options.ratioTouched) {
    if (defaultRatio && baseRatioOptions.includes(defaultRatio)) effectiveRatio = defaultRatio;
    else if (!baseRatioOptions.includes(effectiveRatio)) effectiveRatio = baseRatioOptions[0] ?? effectiveRatio;
  }
  const ratioOptions = effectiveRatio && !baseRatioOptions.includes(effectiveRatio)
    ? [...baseRatioOptions, effectiveRatio]
    : baseRatioOptions;

  const durationChoices = durationField?.kind === 'choice' && durationField.choices?.length
    ? durationField.choices.map(choice => Number(choice.value)).filter(value => Number.isFinite(value) && value > 0)
    : undefined;
  const positiveFieldDefault = typeof durationField?.default === 'number' && Number.isFinite(durationField.default) && durationField.default > 0
    ? durationField.default
    : undefined;
  const positiveResolvedDefault = typeof defaults.duration === 'number' && Number.isFinite(defaults.duration) && defaults.duration > 0
    ? defaults.duration
    : undefined;
  const positiveFallbackDuration = positiveResolvedDefault ?? positiveFieldDefault ?? durationChoices?.[0] ?? (durationField?.min && durationField.min > 0 ? durationField.min : undefined);

  let effectiveDuration = duration;
  if (extraPositiveDuration !== undefined) {
    effectiveDuration = extraPositiveDuration;
  } else if (!options.durationTouched && durationField) {
    // Ignore non-positive saved defaults (e.g. -1 auto duration) for positive placement controls;
    // reference-video auto duration (-1) is explicitly carried via Advanced JSON.
    let savedPositiveDuration: number | undefined;
    try {
      const resolvedSaved = resolveGenerationParameters(model, {}, false);
      if (
        typeof resolvedSaved.duration === 'number'
        && resolvedSaved.duration > 0
        && isValidVideoOptionValue(model, durationField, resolvedSaved.duration)
      ) {
        savedPositiveDuration = resolvedSaved.duration;
      }
    } catch {
      // fail-open: fall back to positive model default below
    }
    if (savedPositiveDuration !== undefined) {
      effectiveDuration = savedPositiveDuration;
    } else if (!(effectiveDuration > 0 && isValidVideoOptionValue(model, durationField, effectiveDuration))) {
      effectiveDuration = positiveFallbackDuration ?? effectiveDuration;
    }
  }

  const effectiveDurationChoices = durationChoices?.length && durationChoices.includes(effectiveDuration)
    ? durationChoices
    : undefined;

  return {
    ratio: effectiveRatio,
    ratioOptions,
    duration: effectiveDuration,
    ...(extraRatio !== undefined ? { ratioOverridden: true } : {}),
    ...(extraPositiveDuration !== undefined ? { durationOverridden: true } : {}),
    ...(effectiveDurationChoices ? { durationChoices: effectiveDurationChoices } : {}),
    ...(durationField?.kind === 'number'
      ? { durationMin: durationField.min, durationMax: durationField.max, durationStep: durationField.step ?? 1 }
      : {}),
  };
}
