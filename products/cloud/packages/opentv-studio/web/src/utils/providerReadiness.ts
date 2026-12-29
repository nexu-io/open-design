import type { AccountStatus, CanvasNode, ModelDescriptor, ProviderConfig } from '../../../../../packages/opentv-shared/types.ts';
import { isArkProvider, isArkVideoModel, missingArkKey, requiresCompatibleKey } from '../../../../../packages/opentv-shared/compatible-provider.ts';
import { isLocalCodingAgentModel } from '../../../../../packages/opentv-shared/local-agent-models.ts';

const LOCAL_ONLY_NODE_TYPES = new Set<CanvasNode['type']>([
  'editor',
  'stage3d',
]);

export function isOpenDesignAccountEnabled(
  accountStatus: AccountStatus | null | undefined,
  providers: readonly ProviderConfig[],
): boolean {
  if (!accountStatus?.signedIn) return false;
  const odProvider = providers.find((p) => p.kind === 'opendesign-account');
  return odProvider ? odProvider.enabled : true;
}

export function isLocalOnlyNode(node: CanvasNode): boolean {
  if (LOCAL_ONLY_NODE_TYPES.has(node.type)) return true;
  if (
    node.type === 'text' &&
    !node.data.model?.trim() &&
    (node.data.mode ?? '').trim().toLowerCase() !== 'llm'
  ) {
    return true;
  }
  if (
    node.type === 'script' &&
    (node.data.mode ?? '').trim().toLowerCase() === 'manual' &&
    (node.data.scriptShots?.length ?? 0) > 0
  ) {
    return true;
  }
  if (
    (node.type === 'text' || node.type === 'script' || node.type === 'director') &&
    isLocalCodingAgentModel(node.data.model, node.data.providerId)
  ) {
    return true;
  }
  return false;
}

function isRemoteByokReady(provider: ProviderConfig): boolean {
  if (!provider.enabled) return false;
  if (provider.kind === 'opendesign-account') return false;
  if (provider.kind === 'local-video' || provider.kind === 'local-agent') return false;
  if (provider.kind === 'openai-compatible' && !requiresCompatibleKey(provider.id, provider.baseUrl)) {
    return Boolean(provider.baseUrl?.trim());
  }
  return Boolean(provider.hasApiKey || provider.apiKey?.trim());
}

function isArkCompatibleVideoReady(
  provider: ProviderConfig,
  node?: CanvasNode,
  models?: readonly ModelDescriptor[],
): boolean {
  const baseUrl = provider.baseUrl?.trim();
  if (!baseUrl) return false;
  if (!provider.hasApiKey && !provider.apiKey?.trim()) return false;
  const nodeModel = node?.data.model?.trim();
  if (nodeModel && isArkVideoModel(provider.id, baseUrl, nodeModel)) return true;
  if (
    provider.customModels?.some(
      (model) => model.modality === 'video' && isArkVideoModel(provider.id, baseUrl, model.id),
    )
  ) {
    return true;
  }
  if (
    models?.some(
      (model) =>
        model.providerId === provider.id &&
        model.modality === 'video' &&
        model.available !== false &&
        isArkVideoModel(provider.id, baseUrl, model.id),
    )
  ) {
    return true;
  }
  return false;
}

function providerCoversNodeType(
  nodeType: CanvasNode['type'],
  provider: ProviderConfig,
  node?: CanvasNode,
  models?: readonly ModelDescriptor[],
): boolean {
  if (!isRemoteByokReady(provider)) return false;
  // OpenAI-compatible endpoints only support video generation for Ark Seedance endpoints (OPEND-7131 / OPEND-7156).
  if (nodeType === 'video' && provider.kind === 'openai-compatible') {
    return isArkCompatibleVideoReady(provider, node, models);
  }
  // Media-only providers (fal / wavespeed) do not support text/script/director LLM runs.
  if (
    (nodeType === 'text' || nodeType === 'script' || nodeType === 'director') &&
    (provider.kind === 'fal' || provider.kind === 'wavespeed')
  ) {
    return false;
  }
  return true;
}

export function hasConfiguredRemoteProvider(
  accountStatus: AccountStatus | null | undefined,
  providers: readonly ProviderConfig[],
): boolean {
  if (isOpenDesignAccountEnabled(accountStatus, providers)) return true;
  return providers.some(isRemoteByokReady);
}

export function setupProvider(node: CanvasNode | undefined, providers: readonly ProviderConfig[]) {
  if (!node) return;
  const model = node.data.model?.trim() ?? '';
  const prefix = model.split('/')[0];
  const providerId = node.data.providerId?.trim() || (model.includes('/') && isArkProvider(prefix, '') ? prefix : undefined);
  if (missingArkKey(providers, node.type, model, providerId)) return 'Volcengine Ark';
  if (model.startsWith('fal:')) return 'fal.ai';
  if (model.startsWith('wavespeed:')) return 'WaveSpeed';
  if (node.type === 'video' && /^minimax\/h3/.test(model) && (!providerId || providerId === 'atlascloud')) return 'AtlasCloud';
}

function isCoveredByRemoteProviderForNode(
  node: CanvasNode,
  accountStatus: AccountStatus | null | undefined,
  providers: readonly ProviderConfig[],
  models?: readonly ModelDescriptor[],
): boolean {
  const signedIn = isOpenDesignAccountEnabled(accountStatus, providers);
  if (setupProvider(node, providers) === 'Volcengine Ark') {
    const { model, providerId } = node.data;
    const useAccount = signedIn && !providerId && !providers.some(provider => provider.kind === 'atlascloud' && isRemoteByokReady(provider));
    return Boolean(models?.some(entry => entry.modality === node.type && entry.available !== false &&
      (!providerId || entry.providerId === providerId) &&
      (entry.providerKind === 'opendesign-account' ? useAccount && entry.id === `opendesign:${model}` :
        entry.id === model && providers.some(provider => provider.id === entry.providerId && isRemoteByokReady(provider)))));
  }
  if (signedIn) return true;
  return providers.some((provider) => providerCoversNodeType(node.type, provider, node, models));
}

function isCoveredByLocalVideoProvider(
  node: CanvasNode,
  providers: readonly ProviderConfig[],
): boolean {
  if (node.type !== 'video' && node.type !== 'image') return false;
  const modelId = node.data.model?.trim().toLowerCase();
  const providerId = node.data.providerId?.trim().toLowerCase();
  return providers.some((provider) => {
    if (!provider.enabled || provider.kind !== 'local-video') return false;
    if (providerId === provider.id.toLowerCase()) return true;
    if (!modelId) return false;
    // Local H3 accepts local/* IDs as well as short aliases from listLocalVideoModels.
    if (modelId.startsWith('local/') || modelId.startsWith('local-') || modelId === 'minimax-h3-local') {
      return true;
    }
    return provider.customModels?.some((model) =>
      model.id.toLowerCase() === modelId || model.aliases?.some((alias) => alias.toLowerCase() === modelId),
    );
  });
}

export function needsProviderSetupForNode(
  node: CanvasNode | undefined,
  accountStatus: AccountStatus | null | undefined,
  providers: readonly ProviderConfig[],
  bootstrapped: boolean,
  models?: readonly ModelDescriptor[],
): boolean {
  if (!bootstrapped || !node) return false;
  if (isLocalOnlyNode(node)) return false;
  if (providers.length === 0 || !accountStatus) return false;
  if (isCoveredByRemoteProviderForNode(node, accountStatus, providers, models)) return false;
  if (isCoveredByLocalVideoProvider(node, providers)) return false;
  return true;
}

export function needsProviderSetupForWorkflow(
  nodes: readonly CanvasNode[],
  nodeIds: readonly string[] | undefined,
  accountStatus: AccountStatus | null | undefined,
  providers: readonly ProviderConfig[],
  bootstrapped: boolean,
  models?: readonly ModelDescriptor[],
  onBlocked?: (node: CanvasNode) => void,
): boolean {
  if (!bootstrapped) return false;
  if (providers.length === 0 || !accountStatus) return false;

  const targetSet = nodeIds && nodeIds.length > 0 ? new Set(nodeIds) : null;
  const targetNodes = targetSet ? nodes.filter((node) => targetSet.has(node.id)) : nodes;
  const aiNodes = targetNodes.filter((node) => !isLocalOnlyNode(node));
  if (aiNodes.length === 0) return false;

  const blocked = aiNodes.find(
    (node) =>
      !isCoveredByRemoteProviderForNode(node, accountStatus, providers, models) &&
      !isCoveredByLocalVideoProvider(node, providers),
  );
  if (blocked) onBlocked?.(blocked);
  return Boolean(blocked);
}

export function needsProviderSetupForAgent(
  agentId: string | undefined,
  accountStatus: AccountStatus | null | undefined,
  providers: readonly ProviderConfig[],
  bootstrapped: boolean,
): boolean {
  if (!bootstrapped) return false;
  if (providers.length === 0 || !accountStatus) return false;
  const normalized = (agentId ?? '').trim().toLowerCase();
  const isBuiltInAgent =
    !normalized ||
    normalized === 'opentv-native' ||
    normalized === 'builtin' ||
    normalized === 'native';
  if (!isBuiltInAgent) return false;
  if (isOpenDesignAccountEnabled(accountStatus, providers)) return false;
  return !providers.some((provider) => providerCoversNodeType('text', provider));
}
