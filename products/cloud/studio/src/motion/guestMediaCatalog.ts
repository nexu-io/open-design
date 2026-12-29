import type { Model } from '../../../shared/gateway';
import type { SignupGrantOffer } from '../../../shared/signup-grant';
import { generationOptions } from '../../../shared/generation-options';
import { buildOpenDesignPreviewModels } from '../../../shared/opendesign-preview-catalog';
import type { loadGateway } from './gatewayClient';

/** Public model descriptions for the creation form. Account routes and entitlements come from the live gateway after login. */
export const guestMediaCatalog: Awaited<ReturnType<typeof loadGateway>> = {
  mode: 'opendesign',
  status: { providers: [], agents: [], routes: {}, capabilities: [] },
  models: buildOpenDesignPreviewModels(),
};


/** Supplement public previews with newly configured aliases without marking them runnable. */
export function withGuestSignupGrantModels(models: Model[], offer?: SignupGrantOffer): Model[] {
  if (!offer?.enabled) return models;
  const configured = offer.models.flatMap(rule => {
    if (rule.requestKind !== 'image_generations') return [];
    const modelId = rule.modelId ?? rule.publicModelId;
    if (models.some(model => model.provider === 'opendesign' && model.modelId === modelId)) return [];
    const nativeOptions = Object.fromEntries(Object.entries(rule.parameters ?? {}).map(([key, parameter]) =>
      [key === 'size' ? 'sizes' : key, { values: parameter.allowedValues, default: parameter.defaultValue }]));
    const model: Model = {
      id: 'opendesign:' + modelId, modelId, provider: 'opendesign', label: modelId,
      modality: 'image', mode: 'text-to-image', source: 'builtin', nativeOptions,
    };
    return [{ ...model, generationOptions: generationOptions(model) }];
  });
  return [...configured, ...models];
}
