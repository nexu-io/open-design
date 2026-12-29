import presets from './provider-presets.json' with { type: 'json' };
import type { ProviderDefinition } from './provider-directory.ts';
import { builtInProviders, type MediaProviderId, type ProviderRegistration } from './builtin-providers.ts';

export { mediaProviders, isGatewayProvider, type MediaProviderId, type ProviderRegistration } from './builtin-providers.ts';

export const providerRegistry: ProviderRegistration[] = [
  ...builtInProviders,
  ...(presets as ProviderDefinition[]).map((provider): ProviderRegistration => ({ ...provider, integration: 'compatible', baseUrlEditable: true, reference: 'compatible' })),
];
const byId = new Map(providerRegistry.map(provider => [provider.id, provider]));
export function registeredProvider(id: string) { return byId.get(id); }
export function isMediaProvider(id: string): id is MediaProviderId { return registeredProvider(id)?.integration === 'media'; }
