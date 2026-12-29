// Agent sessions have a single modelId field. Keep the endpoint identity there,
// while passing the original (possibly namespaced) model ID to the provider.
export function agentProviderModelId(providerId: string, model: string): string {
  return 'byok:' + encodeURIComponent(providerId) + ':' + model;
}

export function agentModelRequest(id: string): { providerId?: string; model: string } {
  const match = /^byok:([^:]+):(.+)$/.exec(id);
  if (!match) return { model: id };
  return { providerId: decodeURIComponent(match[1]), model: match[2] };
}
