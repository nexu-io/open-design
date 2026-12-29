import type { Model } from '../../../shared/gateway';
import type { SignupGrantModel } from '../../../shared/signup-grant';
import { compatibleImageResolutions, generationOptions } from '../../../shared/generation-options';
import { isOpenDesignProvider } from './imageMenuModels';

export function defaultProfileResolution(allowed: string[], preferred: unknown) {
  return typeof preferred === 'string' && allowed.includes(preferred) ? preferred : allowed[0];
}

/** Fill the visible output profile before validation. Explicit output and size use separate provider contracts. */
export function applyImageProfileDefaults(model: Model, parameters: Record<string, unknown>, hasInputImage: boolean) {
  if (model.modality !== 'image' || !['opendesign', 'account'].includes(model.provider)) return;
  const effective = { ...model.defaults, ...parameters };
  if (effective.output !== undefined || effective.size !== undefined) return;
  const isEdit = hasInputImage || (Array.isArray(effective.images) && effective.images.length > 0);
  const fields = ((isEdit ? generationOptions(model, true) : undefined) ?? model.generationOptions ?? generationOptions(model))?.fields;
  const ratioField = fields?.find(field => field.key === 'aspect_ratio');
  const resolutionField = fields?.find(field => field.key === 'resolution');
  if (!ratioField || !resolutionField) return;
  const ratio = effective.aspect_ratio ?? ratioField.default;
  const allowed = compatibleImageResolutions(model, ratio, isEdit);
  // A resolution-only JSON request may target a different ratio. Let the catalogue resolve that pair.
  if (parameters.aspect_ratio === undefined && typeof parameters.resolution === 'string' && allowed && !allowed.includes(parameters.resolution)) return;
  if (ratio !== undefined) parameters.aspect_ratio = ratio;
  const preferredResolution = effective.resolution ?? resolutionField.default;
  const resolution = allowed ? defaultProfileResolution(allowed, preferredResolution) : preferredResolution;
  if (resolution !== undefined) parameters.resolution ??= resolution;
}

export function studioDefaultValues(model?: Model, currentGrantModel?: SignupGrantModel): Record<string, unknown> | undefined {
  if (currentGrantModel?.parameters) {
    const defaults = Object.fromEntries(Object.entries(currentGrantModel.parameters).map(([key, rule]) => [key, rule.defaultValue]));
    const resolution = model?.generationOptions?.fields.find(field => field.key === 'resolution');
    if (defaults.size && resolution) {
      const { size, ...rest } = defaults;
      const choice = resolution.choices?.find(option => String(option.value).toLowerCase() === size.toLowerCase());
      return { ...rest, resolution: choice?.value ?? size };
    }
    return defaults;
  }
  if (!model || model.defaults?.quality !== undefined || !isOpenDesignProvider(model.provider) || !model.modelId.startsWith('gpt-image-2.6-')) return undefined;
  const qualityField = model.generationOptions?.fields.find(field => field.key === 'quality');
  return qualityField?.choices?.some(choice => choice.value === 'medium') ? { quality: 'medium' } : undefined;
}
