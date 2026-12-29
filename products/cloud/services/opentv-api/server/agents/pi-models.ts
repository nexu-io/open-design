import { KEY_REQUIRED_PRESETS } from '../../../../packages/opentv-shared/compatible-provider.ts';
import { DEFAULT_MODEL_BY_MODALITY } from '../../../../packages/opentv-shared/model-defaults.ts';
import { agentModelRequest } from '../../../../packages/opentv-shared/agent-model-id.ts';
import { AgentTurnError } from './turn-error.ts';
import { getBuiltinModels, getBuiltinProviders } from '@earendil-works/pi-ai/providers/all';
import { SwitchError } from '../agent-models/error.ts';
import { createLink } from '../agent-models/link.ts';
import { isLinkTextOutputModel, linkRoot, parseUpstreamAvailability } from '../providers/link.ts';
import { DEFAULT_ATLASCLOUD_BASE_URL } from '../providers/atlascloud.ts';
import { appendTextPath } from '../providers/text-url.ts';
import { getAgentLinkProfile } from '../providers/opendesign.ts';
import type { ProviderService } from '../providers/store.ts';
import type { AgentModelInfo, AgentModelSource } from './pi-contract.ts';

type LinkModel = Awaited<ReturnType<ReturnType<typeof createLink>['loadCatalog']>>['data'][number];

const catalog = new Map(getBuiltinProviders()
  .flatMap((provider) => getBuiltinModels(provider))
  .map((model) => [model.id, model]));
function modelInfo(row: LinkModel): AgentModelInfo {
  const known = catalog.get(row.id) ?? catalog.get(row.id.split('/').at(-1)!) ?? catalog.get(row.name ?? '');
  const input = row.architecture?.input_modalities ?? known?.input ?? ['text'];
  return {
    id: row.id,
    name: row.name || known?.name || row.id,
    contextWindow: row.context_length ?? known?.contextWindow ?? 32768,
    maxTokens: row.max_completion_tokens ?? known?.maxTokens ?? 4096,
    reasoning: row.supports_reasoning ?? known?.reasoning ?? false,
    input: input.includes('image') ? ['text', 'image'] : ['text'],
    isDefault: row.default === true,
  };
}

// One source per turn. Bind the URL and credential to the same profile snapshot.
export function createVelaModelSource(profile = getAgentLinkProfile()): AgentModelSource {
  const link = createLink(() => profile);
  return {
    id: 'opentv-vela',
    async workspaceId() { return (await profile)?.workspaceId; },
    async apiKey() { return (await profile)?.runtimeKey || undefined; },
    async baseUrl() {
      try {
        const url = (await profile)?.linkBaseUrl;
        return url && linkRoot(url) + '/v1';
      } catch {
        throw new SwitchError('link_failed');
      }
    },
    async listModels(signal) {
      if (!(await profile)?.runtimeKey) throw new AgentTurnError('not_signed_in', 'Sign in to OpenDesign.');
      const { data } = await link.loadCatalog(signal);
      return data.filter((row) => isLinkTextOutputModel(row) && parseUpstreamAvailability(row).available)
        .map(modelInfo);
    },
  };
}

async function compatibleSources(providers: ProviderService): Promise<AgentModelSource[]> {
  const configs = await providers.listProviders();
  return configs.filter((p) => p.enabled &&
    ((p.kind === 'atlascloud' && p.hasApiKey) || (p.kind === 'openai-compatible' && p.baseUrl && (p.hasApiKey || !KEY_REQUIRED_PRESETS.has(p.id)))))
    .map((p) => {
      const base = p.baseUrl || DEFAULT_ATLASCLOUD_BASE_URL;
      return {
        id: 'opentv-byok-' + p.id,
        providerId: p.id,
        async listModels(signal?: AbortSignal) {
          const rows = await providers.listModels({ providerId: p.id, modality: 'text', signal });
          const models = rows.filter(row => row.available !== false).map((row) => modelInfo({
            id: row.id, name: row.displayName, default: row.id === p.defaultTextModel,
          }));
          if (p.defaultTextModel && !rows.some(row => row.id === p.defaultTextModel)) {
            models.unshift(modelInfo({ id: p.defaultTextModel, default: true }));
          }
          return models;
        },
        async baseUrl() { return appendTextPath(new URL(base), p.kind === 'atlascloud' ? 'v1' : '').href; },
        apiKey: () => providers.getAgentProviderApiKey(p),
      };
    });
}

export async function selectAgentModel(
  providers: ProviderService, requested: string, signal: AbortSignal,
  account?: AgentModelSource,
) {
  const { providerId, model } = agentModelRequest(requested);
  const automatic = !requested || requested === DEFAULT_MODEL_BY_MODALITY.text;
  const explicitAccount = requested.startsWith('opendesign:');
  if (automatic || explicitAccount) account ??= createVelaModelSource(providers.getAgentLinkProfile('turn'));
  const signedIn = (automatic || explicitAccount) && Boolean(await account?.apiKey());
  const unavailable = () => new AgentTurnError('model_unavailable', 'Select an available model and provider.');
  // Explicit selections never fall through to another endpoint. A legacy bare
  // model can still resolve to a single local source, but never by list order.
  if (!explicitAccount && (requested || !signedIn)) {
    const matches = [];
    for (const source of await compatibleSources(providers)) {
      if (providerId && source.providerId !== providerId) continue;
      signal.throwIfAborted();
      const choices = await source.listModels(signal).catch(() => {
        signal.throwIfAborted();
        if (providerId) throw unavailable();
        return [];
      });
      if (!requested && choices.length) return { source, model: choices.find((m) => m.isDefault) ?? choices[0] };
      const selected = choices.find((m) => m.id === model);
      if (selected) matches.push({ source, model: selected });
    }
    if (matches.length === 1) return matches[0];
    if (!automatic || matches.length > 1) throw unavailable();
  }
  if (!signedIn || !account) throw new AgentTurnError('not_signed_in', 'Sign in to OpenDesign.');
  const models = await account.listModels(signal).catch(() => {
    signal.throwIfAborted();
    throw new AgentTurnError('model_unavailable', 'Cannot load the account model catalog.');
  });
  const accountId = requested.replace(/^opendesign:/, '');
  const match = models.find((m) => m.id === accountId);
  if (!match && !automatic) throw unavailable();
  const selected = match ?? models.find((m) => m.isDefault) ?? models[0];
  if (!selected) throw unavailable();
  return { source: account, model: selected };
}
