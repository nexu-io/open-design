import type { Model } from './gateway.ts';
import { resolveGenerationParameters, usesInputImageRatio, validateGenerationOptions } from './generation-options.ts';

/** Studio selections must honor the same first-frame and published model contract as the gateway. */
export function prepareScenarioMediaParameters(model: Model, parameters: Record<string, unknown>, hasInputImage: boolean) {
  const requested = { ...parameters };
  const input = model.modality === 'video' && hasInputImage ? [{ role: 'first_frame' }] : hasInputImage;
  if (usesInputImageRatio(model, input, requested)) {
    delete requested.ratio;
    delete requested.aspect_ratio;
  }
  const resolved = resolveGenerationParameters(model, requested, input);
  validateGenerationOptions(model, resolved, hasInputImage);
  return resolved;
}
