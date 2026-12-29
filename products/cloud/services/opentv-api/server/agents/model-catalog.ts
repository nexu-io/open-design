import { isModelAvailable } from '../../../../packages/opentv-shared/model-capabilities.ts';
import type { ProviderService } from '../providers/store.ts';
import { nativeModelSummary } from './model-context.ts';
import type { ModelDescriptor, ModelModality, UserSettingsConfig } from '../../../../packages/opentv-shared/types.ts';

// Rank only the filtered catalog, before applying a tool limit. Provider catalogs
// are cached, and their own isDefault flag is distinct from the user's settings.
export function rankAgentModels(models: ModelDescriptor[], defaults: UserSettingsConfig['defaultModels']) {
  const rank = (m: ModelDescriptor) => !isModelAvailable(m) ? 2 : defaults?.[m.modality] === m.id ? 0 : 1;
  return models.toSorted((a, b) => rank(a) - rank(b)).map(m => ({
    ...m, ...(rank(m) === 0 ? { isUserDefault: true } : {}),
  }));
}

export async function listNativeModels(providers: ProviderService, args: Record<string, unknown>) {
  const providerId = typeof args.providerId === 'string' ? args.providerId : undefined;
  const models = (await providers.listModels({
    providerId,
    modality: args.modality as ModelModality | undefined,
    query: typeof args.query === 'string' ? args.query : undefined,
  })).filter(isModelAvailable);
  const ranked = rankAgentModels(models, await providers.getConfiguredModelDefaults());
  return ranked.slice(0, 30).map(m => ({ ...nativeModelSummary(m), isUserDefault: m.isUserDefault }));
}
