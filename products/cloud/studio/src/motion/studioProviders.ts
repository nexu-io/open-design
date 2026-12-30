import { builtInProviders } from '../../../shared/builtin-providers';

let providers = builtInProviders;

export function studioProviders() {
  return providers;
}

/** Only local runtimes need compatible BYOK presets for picker labels and ordering. */
export async function loadStudioProviders(cloud: boolean) {
  if (!cloud) providers = (await import('../../../shared/provider-registry')).providerRegistry;
}
