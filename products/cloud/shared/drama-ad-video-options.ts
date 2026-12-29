import { modelReferenceLimit, type Model } from './gateway.ts';
import { generationOptions } from './generation-options.ts';

export function supportsDramaReference(model: Model): boolean {
  if (model.maxInputImages === 0 || model.nativeOptions?.max_input_images === 0) return false;
  const roles = model.nativeOptions?.image_roles;
  if (Array.isArray(roles) && roles.length) {
    return roles.some(role => role === 'reference' || role === 'reference_image');
  }
  if (model.maxInputImages === undefined && model.nativeOptions?.max_input_images === undefined) return true;
  return modelReferenceLimit(model) > 1;
}

type DramaDurations = { min: number; max: number; step: number } | { choices: number[] };

/** Missing limits leave the script alone. An explicitly automatic-only model
 * cannot promise any exact duration, even when its default happens to be 5. */
export function dramaDurations(model: Model, hasInputs = true): DramaDurations | undefined {
  const native = model.nativeOptions?.durations;
  const values = native && typeof native === 'object' && 'values' in native && !Array.isArray(native)
    ? native.values : native;
  if (Array.isArray(values) && values.length && values.every(v => v === -1)) return { choices: [] };
  const field = generationOptions(model, hasInputs)?.fields.find(f => f.key === 'duration')
    ?? model.generationOptions?.fields.find(f => f.key === 'duration');
  if (!field) return undefined;
  if (field.kind === 'number') {
    const min = field.min ?? 1;
    const step = field.step && field.step > 0 ? field.step : 1;
    const max = field.max === undefined ? Infinity : min + Math.floor((field.max - min) / step) * step;
    return max >= min ? { min, max, step } : { choices: [] };
  }
  const choices = [...new Set((field.choices ?? [])
    .map(c => Number(c.value))
    .filter(v => Number.isFinite(v) && v > 0))].sort((a, b) => a - b);
  return { choices };
}

export function snapVideoDurationToModel(
  targetSec: number,
  model: Model | undefined,
  hasInputs: boolean,
): { readonly paramDuration?: number; readonly effectiveSec: number } | undefined {
  if (!Number.isFinite(targetSec) || targetSec <= 0) return undefined;
  const target = Math.round(targetSec);
  const durations = model && dramaDurations(model, hasInputs);
  if (!durations) return { effectiveSec: target };
  if ('choices' in durations) {
    const chosen = durations.choices.find(value => value >= target) ?? durations.choices.at(-1);
    return chosen === undefined ? undefined : { paramDuration: chosen, effectiveSec: chosen };
  }
  const { min, max, step } = durations;
  const snapped = Math.min(max, min + Math.max(0, Math.round((target - min) / step)) * step);
  return { paramDuration: snapped, effectiveSec: snapped };
}

/** Use the same signed-in catalog and duration grid for planning and submission. */
export function maxDramaClipSeconds(model: Model | undefined, hasInputs = true): number | undefined {
  if (!model || model.modality !== 'video') return undefined;
  const durations = dramaDurations(model, hasInputs);
  if (!durations) return undefined;
  const max = 'choices' in durations ? durations.choices.at(-1) : durations.max;
  return max !== undefined && Number.isFinite(max) && max >= 4 ? Math.floor(max) : undefined;
}
