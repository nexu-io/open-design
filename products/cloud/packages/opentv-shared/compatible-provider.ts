import type { ModelModality, ProviderConfig } from './types.ts';

export const KEY_REQUIRED_PRESETS = new Set(['openrouter', 'openai', 'gemini', 'deepseek', 'new-api', 'volcengine-ark']);

const seedanceId = /^(?:doubao-)?seedance(?:[-.]|$)/i;

export function isSeedanceModel(model: string): boolean {
  return model.trim().replace(/^opendesign:/i, '').split('/').some(part => seedanceId.test(part));
}

export function isArkProvider(providerId: string, baseUrl: string): boolean {
  const endpoint = URL.parse(baseUrl);
  return /^(?:volcengine-)?ark(?:-|$)/i.test(providerId) ||
    Boolean(endpoint && /^ark\.[\w-]+\.volces\.com$/i.test(endpoint.hostname));
}

export function requiresCompatibleKey(id: string, baseUrl = ''): boolean {
  return KEY_REQUIRED_PRESETS.has(id) || isArkProvider(id, baseUrl);
}

export function isArkMediaModel(type: string, model: string): boolean {
  return (type === 'video' && /^doubao-seedance-/i.test(model)) ||
    (type === 'image' && /^doubao-seedream-/i.test(model));
}

export function missingArkKey(
  providers: readonly ProviderConfig[], type: string, model: string, providerId?: string,
): boolean {
  const pinned = providers.find(provider => provider.id === providerId);
  if (providerId && !isArkProvider(providerId, pinned?.baseUrl ?? '')) return false;
  if (!isArkMediaModel(type, model) && !(providerId && (type === 'image' || type === 'video'))) return false;
  return !providers.some(provider => provider.kind === 'openai-compatible' && provider.enabled &&
    (!providerId || provider.id === providerId) && provider.baseUrl?.trim() &&
    isArkProvider(provider.id, provider.baseUrl) && (provider.hasApiKey || provider.apiKey?.trim()));
}

export function isArkVideoModel(providerId: string, baseUrl: string, model: string): boolean {
  // A catalog prefix or a provider path identifies the family for canvas
  // validation, but does not make that ID a native Ark model.
  return seedanceId.test(model) && isArkProvider(providerId, baseUrl);
}

// Never send an explicit account or explicitly pinned provider+model request to a different endpoint.
export function compatibleMediaFallback(
  providers: readonly ProviderConfig[],
  modality: ModelModality,
  model?: string,
  providerId?: string,
): ProviderConfig | undefined {
  if (modality !== 'image' && modality !== 'audio') return;
  if (model?.startsWith('opendesign:')) return;
  if (providerId && (providerId !== 'atlascloud' || Boolean(model?.trim()))) return;
  return providers.find(p => {
    if (p.kind !== 'openai-compatible' || !p.enabled || !p.baseUrl?.trim()) return false;
    if (requiresCompatibleKey(p.id, p.baseUrl) && !p.hasApiKey && !p.apiKey?.trim()) return false;
    if (modality === 'audio' && isArkProvider(p.id, p.baseUrl)) return false;
    return Boolean((modality === 'image' ? p.defaultImageModel : p.defaultAudioModel)?.trim());
  });
}
