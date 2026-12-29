import { isArkProvider } from '../../../../packages/opentv-shared/compatible-provider.ts';
import { matchOpenDesignModel } from '../../../../packages/opentv-shared/model-capabilities.ts';
import { findCuratedModel } from '../../../../packages/opentv-shared/model-presets.ts';
import type { ModelDescriptor, ProviderConfig } from '../../../../packages/opentv-shared/types.ts';

export interface MediaRequest {
  model: string;
  providerId?: string;
  prefix?: string;
}

export function mediaRequest(providers: ProviderConfig[], modality: string, model?: string, providerId?: string): MediaRequest | undefined {
  const compatible = (id: string) => isArkProvider(id, '') || providers.some(p => p.kind === 'openai-compatible' && p.id === id);
  const raw = typeof model === 'string' ? model.trim() : '';
  if (!raw && !(modality === 'audio' && providerId && compatible(providerId))) return;
  const slash = raw.indexOf('/');
  const first = slash > 0 ? raw.slice(0, slash) : '';
  const prefix = first && compatible(first) ? first : undefined;
  if (!providerId || !compatible(providerId)) {
    if (providerId && providerId !== 'atlascloud' && providerId !== 'opendesign-account' && !prefix) return;
    if (findCuratedModel(raw)?.modality === modality || /^(local\/|opendesign:|fal:|wavespeed:)/.test(raw)) return;
  }
  return { model: raw, providerId, prefix };
}

export function matchMedia(models: ModelDescriptor[], modality: string, request: MediaRequest, incomplete = false, account: ModelDescriptor[] = []) {
  const { model, providerId, prefix } = request;
  if (!providerId && incomplete) return { model, providerId, entry: undefined, conflict: false };
  const candidates = models.filter(entry => entry.modality === modality && (!providerId || entry.providerId === providerId));
  const exact = candidates.filter(entry => entry.id === model);
  if (!exact.length && prefix && !models.some(item => item.id === model && (!providerId || item.providerId === providerId))) {
    const bare = model.slice(prefix.length + 1);
    const entry = candidates.find(item => item.providerId === prefix && item.id === bare);
    return { entry, model: bare, providerId: prefix, conflict: !bare || Boolean(providerId && providerId !== prefix) };
  }
  const matches = exact.length ? exact : candidates.filter(entry => entry.aliases?.some(alias => alias.toLowerCase() === model.toLowerCase()));
  let entry = matches.length === 1 ? matches[0] : undefined;
  if (!matches.length && !prefix && account.length) {
    entry = account.find(item => item.modality === modality && item.id === `opendesign:${model}`);
    if (!entry && modality === 'audio' && model === 'elevenlabs/v3/text-to-speech') {
      entry = matchOpenDesignModel(model, model, modality, account);
    }
  }
  return { entry, model: entry?.id ?? model, providerId: entry?.providerId ?? providerId, conflict: false };
}

export function missingMediaModel(providerId: string | undefined, modality: string, model: string) {
  const provider = providerId ? `Provider "${providerId}"` : 'The current catalog';
  if (modality === 'audio') return `${provider} has no available TTS model${model ? ` for "${model}"` : ''}. 当前渠道无法合成此配音，请选择支持 TTS 的可用模型。`;
  return `${provider} does not support ${modality} model "${model}". 请在对应渠道中选择可用模型。`;
}
