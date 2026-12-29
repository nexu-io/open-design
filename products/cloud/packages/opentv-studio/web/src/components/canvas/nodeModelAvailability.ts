import {
  accountModality,
  accountVideoMode,
  missingAccountRequirement,
  requiresSpecializedModel,
} from '../../../../../../packages/opentv-shared/account-models.ts';
import { compatibleImageSpec } from '../../../../../../packages/opentv-shared/ark-image.ts';
import {
  compatibleMediaFallback,
  isArkMediaModel,
  isArkProvider,
  KEY_REQUIRED_PRESETS,
  requiresCompatibleKey,
} from '../../../../../../packages/opentv-shared/compatible-provider.ts';
import {
  isModelAvailable,
  matchOpenDesignModel,
  openDesignModelSupportsRequest,
  pickPreferredOpenDesignModel,
  reconcileNodeParamsForModel,
} from '../../../../../../packages/opentv-shared/model-capabilities.ts';
import {
  isLocalCodingAgentIdSupportedForNodeText,
  isLocalCodingAgentModel,
  parseLocalCodingAgentId,
} from '../../../../../../packages/opentv-shared/local-agent-models.ts';
import { findCuratedModel, resolveModelAlias } from '../../../../../../packages/opentv-shared/model-presets.ts';
import {
  connectedImageAssets,
  normalizeAudioMode,
  normalizeImageMode,
  normalizeVideoMode,
  resolveCanvasVideoMode,
} from '../../../../../../packages/opentv-shared/node-validation.ts';
import type {
  AccountStatus,
  CanvasDocument,
  CanvasNode,
  LocalAgentInfo,
  ModelCatalogWarning,
  ModelDescriptor,
  ModelModality,
  ProviderConfig,
} from '../../../../../../packages/opentv-shared/types.ts';
import type { ExpectedVideoSpecs, VideoSpec } from '../../../../../../packages/opentv-shared/workflow-scope.ts';

export type CatalogLoadStatus = 'idle' | 'loading' | 'ready' | 'error';
export type CatalogAvailabilityState = 'loading' | 'error' | 'ready';

export type NodeModelUnavailableKind =
  | 'catalog_pending'
  | 'missing_account_modality'
  | 'missing_account_specialized'
  | 'account_model_not_in_catalog'
  | 'account_model_disabled'
  | 'account_model_mode_unsupported'
  | 'account_sign_in_required'
  | 'byok_model_unavailable'
  | 'model_disabled';

export type NodeModelAvailability =
  | {
      ready: true;
      videoSpec?: VideoSpec;
      catalogState: CatalogAvailabilityState;
    }
  | {
      ready: false;
      catalogState: CatalogAvailabilityState;
      kind: NodeModelUnavailableKind;
      reason: string;
      suggestedModel?: ModelDescriptor;
      canSwitchWorkspace?: boolean;
      requiresSignIn?: boolean;
    };

export interface EvaluateNodeModelAvailabilityInput {
  node: CanvasNode;
  nodeModality: ModelModality;
  modelId?: string;
  currentModel?: ModelDescriptor;
  mappedOpenDesignModel?: ModelDescriptor;
  models: readonly ModelDescriptor[];
  textModels?: readonly ModelDescriptor[];
  selectedTextModelId?: string;
  localAgents?: readonly LocalAgentInfo[];
  providers: readonly ProviderConfig[];
  accountStatus: AccountStatus | null | undefined;
  standalone?: boolean;
  modelsLoaded: boolean;
  modelsStatus?: CatalogLoadStatus;
  modelWarnings: readonly ModelCatalogWarning[];
  isZh: boolean;
}

const MODALITY_ZH: Record<ModelModality, string> = {
  text: '文本',
  image: '图片',
  video: '视频',
  audio: '音频',
};

export function getModalityForNode(type: CanvasNode['type']): ModelModality {
  if (type === 'image') return 'image';
  if (type === 'video') return 'video';
  if (type === 'audio') return 'audio';
  return 'text';
}

export function canQuoteAudioModel(
  { model, providerId }: Pick<CanvasNode['data'], 'model' | 'providerId'>,
  selected: ModelDescriptor,
  models: readonly ModelDescriptor[],
) {
  if (!model || !isModelAvailable(selected) || (providerId && providerId !== selected.providerId)) return false;
  const matches = (item: ModelDescriptor) => item.id === model || item.aliases?.some(alias => alias.toLowerCase() === model.toLowerCase());
  if (model.startsWith('opendesign:')) return selected.providerKind === 'opendesign-account' && selected.id === model;
  if (!matches(selected) && selected.id !== `opendesign:${model}`) return false;
  return Boolean(providerId) || !models.some(item => item.modality === 'audio' && item.providerId !== selected.providerId &&
    isModelAvailable(item) && matches(item));
}

export function resolveAccountCatalogState(params: {
  modelsLoaded: boolean;
  modelsStatus?: CatalogLoadStatus;
  modelWarnings: readonly ModelCatalogWarning[];
  modality: ModelModality;
}): CatalogAvailabilityState {
  const { modelsLoaded, modelsStatus, modelWarnings, modality } = params;
  if (modelsStatus === 'error') return 'error';
  if (modelsStatus === 'loading' || !modelsLoaded) return 'loading';
  const hasFailureWarning = modelWarnings.some((warning) => {
    if (warning.providerId && warning.providerId !== 'opendesign-account') return false;
    return modality === 'text'
      ? warning.code === 'text_catalog_failed' || warning.code === 'missing_runtime_key'
      : warning.code === 'media_catalog_failed';
  });
  return hasFailureWarning ? 'error' : 'ready';
}

export function nodeUsesOpenDesignAccount(
  node: CanvasNode,
  accountStatus: AccountStatus | null | undefined,
  providers: readonly ProviderConfig[],
): boolean {
  if (!accountStatus?.signedIn) return false;
  if (!providers.some((p) => p.kind === 'opendesign-account' && p.enabled)) return false;
  const atlasHasApiKey = providers.some((p) => p.kind === 'atlascloud' && p.enabled && p.hasApiKey);
  if (atlasHasApiKey && !node.data.model?.startsWith('opendesign:')) return false;
  return Boolean(accountModality(node.type, node.data));
}

function isPlainTextOrManualScript(node: CanvasNode): boolean {
  const mode = (node.data.mode ?? '').trim().toLowerCase();
  if (node.type === 'text' && !node.data.model?.trim() && mode !== 'llm') return true;
  if (node.type === 'script' && mode === 'manual' && (node.data.scriptShots?.length ?? 0) > 0) {
    return true;
  }
  return false;
}

function providerSatisfiesNodeWithoutAccount(
  node: CanvasNode,
  modelId: string | undefined,
  currentModel: ModelDescriptor | undefined,
  providers: readonly ProviderConfig[],
): boolean {
  if (!modelId) return false;
  if (isLocalVideoModelId(modelId)) return true;
  if (isLocalCodingAgentModel(modelId, node.data.providerId)) return true;
  if (
    (node.type === 'text' || node.type === 'script' || node.type === 'director') &&
    !modelId.startsWith('opendesign:') &&
    hasConfiguredCompatibleTextProvider(providers)
  ) {
    return true;
  }
  if (currentModel && currentModel.providerKind !== 'opendesign-account' && isModelAvailable(currentModel)) {
    const provider = providers.find((p) => p.id === currentModel.providerId);
    if (provider?.enabled) return true;
  }
  // During a refresh the model list may be empty. Use the same prefix and bare
  // Ark model routing as the credential check, even on canvases without a pin.
  const target = resolveExplicitByokTarget({ node, nodeModality: getModalityForNode(node.type), modelId, providers });
  if (target) return isByokProviderConfigured(target.provider);
  const providerId = node.data.providerId || currentModel?.providerId;
  return isByokProviderConfigured(providers.find(p => p.id === providerId));
}

export function shouldShowCatalogErrorNotice(params: {
  node: CanvasNode;
  availability: NodeModelAvailability;
  accountStatus: AccountStatus | null | undefined;
  providers: readonly ProviderConfig[];
  modelId?: string;
  currentModel?: ModelDescriptor;
  modelsStatus?: CatalogLoadStatus;
}): boolean {
  const { node, availability, accountStatus, providers, modelId, currentModel, modelsStatus } = params;
  if (availability.catalogState !== 'error') return false;
  if (!availability.ready) return availability.kind === 'catalog_pending';
  if (node.type === 'editor' || node.type === 'stage3d' || isPlainTextOrManualScript(node)) {
    return false;
  }
  const effectiveModelId = modelId ?? node.data.model;
  if (effectiveModelId?.startsWith('opendesign:')) return true;
  if (providerSatisfiesNodeWithoutAccount(node, effectiveModelId, currentModel, providers)) return false;
  return modelsStatus === 'error' || nodeUsesOpenDesignAccount(node, accountStatus, providers);
}

function isLocalVideoModelId(modelId: string): boolean {
  const lower = modelId.trim().toLowerCase();
  return lower.startsWith('local/') || lower.startsWith('local-') || lower === 'minimax-h3-local';
}

function byokModelMatchesNodeMode(
  model: ModelDescriptor,
  node: CanvasNode,
  modality: ModelModality,
): boolean {
  if (!model.supportedModes?.length) return true;
  if (modality === 'audio') {
    const requested = normalizeAudioMode(node.data.mode, node.data.audioTrackKind, node.data.model);
    return model.supportedModes.some((sm) => normalizeAudioMode(sm) === requested);
  }
  if (modality === 'image') {
    if (!node.data.mode) return true;
    const requested = normalizeImageMode(node.data.mode);
    return model.supportedModes.some((sm) => normalizeImageMode(sm) === requested);
  }
  if (modality === 'video') {
    if (!node.data.mode) return true;
    const requested = normalizeVideoMode(node.data.mode);
    return model.supportedModes.some((sm) => normalizeVideoMode(sm) === requested);
  }
  return true;
}

function pickAvailableByokModel(
  models: readonly ModelDescriptor[],
  node: CanvasNode,
  modality: ModelModality,
  opts?: { excludeModelId?: string; requireModeMatch?: boolean },
): ModelDescriptor | undefined {
  const available = models.filter(
    (m) =>
      m.modality === modality &&
      m.providerKind !== 'opendesign-account' &&
      isModelAvailable(m) &&
      (!opts?.excludeModelId || m.id !== opts.excludeModelId),
  );
  if (available.length === 0) return undefined;
  const matchingMode = available.find((m) => byokModelMatchesNodeMode(m, node, modality));
  if (matchingMode) return matchingMode;
  return opts?.requireModeMatch ? undefined : available[0];
}

function hasConfiguredCompatibleTextProvider(providers: readonly ProviderConfig[]): boolean {
  return providers.some((p) => {
    if (p.kind !== 'openai-compatible' || !p.enabled || !p.baseUrl?.trim()) return false;
    if (requiresCompatibleKey(p.id, p.baseUrl) && !p.hasApiKey && !p.apiKey?.trim()) return false;
    return true;
  });
}

function isByokProviderConfigured(provider: ProviderConfig | undefined): boolean {
  if (!provider || !provider.enabled || provider.kind === 'opendesign-account') return false;
  if (provider.kind === 'local-video') return true;
  if (provider.kind === 'openai-compatible') {
    if (!provider.baseUrl?.trim()) return false;
    if (requiresCompatibleKey(provider.id, provider.baseUrl) && !provider.hasApiKey && !provider.apiKey?.trim()) {
      return false;
    }
    return true;
  }
  return Boolean(provider.hasApiKey || provider.apiKey?.trim());
}

function resolveProviderDisplayName(
  providerId: string,
  provider: ProviderConfig | undefined,
  isZh: boolean,
): string {
  const rawName = provider?.name?.trim();
  if (isArkProvider(providerId, provider?.baseUrl ?? '')) {
    if (!rawName || rawName === 'Volcengine Ark') {
      return isZh ? '火山方舟（Volcengine Ark）' : 'Volcengine Ark';
    }
    return rawName;
  }
  if (rawName) return rawName;
  if (providerId === 'atlascloud') return 'AtlasCloud';
  if (providerId === 'fal') return 'fal.ai';
  if (providerId === 'wavespeed') return 'WaveSpeedAI';
  if (providerId === 'openai') return 'OpenAI';
  if (providerId === 'openrouter') return 'OpenRouter';
  if (providerId === 'gemini') return 'Gemini';
  if (providerId === 'deepseek') return 'DeepSeek';
  if (providerId === 'new-api') return 'New API';
  return providerId;
}

interface ExplicitByokTarget {
  providerId: string;
  provider?: ProviderConfig;
  kind: 'atlascloud' | 'fal' | 'wavespeed' | 'ark' | 'openai-compatible' | 'unknown';
  strictProvider: boolean;
}

function resolveExplicitByokTarget(params: {
  node: CanvasNode;
  nodeModality: ModelModality;
  modelId?: string;
  providers: readonly ProviderConfig[];
  currentModelUsesConfiguredByok?: boolean;
}): ExplicitByokTarget | undefined {
  const { node, nodeModality, modelId, providers, currentModelUsesConfiguredByok } = params;
  const rawProviderId = node.data.providerId?.trim() || '';
  const explicitModel = node.data.model?.trim() || '';
  const effectiveModel = explicitModel || (rawProviderId ? '' : (modelId?.trim() ?? ''));

  if (explicitModel.startsWith('opendesign:') || (!rawProviderId && effectiveModel.startsWith('opendesign:'))) {
    return undefined;
  }
  if (effectiveModel && isLocalVideoModelId(effectiveModel)) return undefined;
  if (isLocalCodingAgentModel(effectiveModel, rawProviderId)) return undefined;
  if (rawProviderId === 'opendesign-account') return undefined;

  if (/^fal:/i.test(effectiveModel)) {
    const provider = providers.find((p) => p.id === 'fal' || p.kind === 'fal');
    return { providerId: provider?.id ?? 'fal', provider, kind: 'fal', strictProvider: true };
  }
  if (/^wavespeed:/i.test(effectiveModel)) {
    const provider = providers.find((p) => p.id === 'wavespeed' || p.kind === 'wavespeed');
    return { providerId: provider?.id ?? 'wavespeed', provider, kind: 'wavespeed', strictProvider: true };
  }
  // If an unpinned model already resolved to a configured BYOK relay (e.g. OPEND-7178 full relay ID), preserve it.
  if (!rawProviderId && currentModelUsesConfiguredByok) {
    return undefined;
  }
  if (!rawProviderId && nodeModality !== 'text' && effectiveModel.includes('/')) {
    const prefix = effectiveModel.slice(0, effectiveModel.indexOf('/'));
    if (isArkProvider(prefix, '')) {
      const provider = providers.find((p) => p.id === prefix);
      return { providerId: prefix, provider, kind: 'ark', strictProvider: true };
    }
  }

  if (rawProviderId) {
    const provider = providers.find((p) => p.id === rawProviderId);
    if (provider?.kind === 'opendesign-account' || provider?.kind === 'local-video') {
      return undefined;
    }
    if (provider?.kind === 'atlascloud' || rawProviderId === 'atlascloud') {
      return { providerId: rawProviderId, provider, kind: 'atlascloud', strictProvider: false };
    }
    if (provider?.kind === 'fal' || rawProviderId === 'fal') {
      return { providerId: rawProviderId, provider, kind: 'fal', strictProvider: true };
    }
    if (provider?.kind === 'wavespeed' || rawProviderId === 'wavespeed') {
      return { providerId: rawProviderId, provider, kind: 'wavespeed', strictProvider: true };
    }
    if (isArkProvider(rawProviderId, provider?.baseUrl ?? '')) {
      return { providerId: rawProviderId, provider, kind: 'ark', strictProvider: true };
    }
    if (provider?.kind === 'openai-compatible' || KEY_REQUIRED_PRESETS.has(rawProviderId)) {
      return { providerId: rawProviderId, provider, kind: 'openai-compatible', strictProvider: true };
    }
    return { providerId: rawProviderId, provider, kind: 'unknown', strictProvider: true };
  }

  if (effectiveModel && isArkMediaModel(node.type, effectiveModel)) {
    const arkProviders = providers.filter(
      (p) => p.kind === 'openai-compatible' && isArkProvider(p.id, p.baseUrl ?? ''),
    );
    const configuredArk = arkProviders.find((p) => isByokProviderConfigured(p));
    const arkProvider = configuredArk ?? arkProviders[0];
    return {
      providerId: arkProvider?.id ?? 'volcengine-ark',
      provider: arkProvider,
      kind: 'ark',
      strictProvider: false,
    };
  }

  return undefined;
}

function formatExplicitByokReason(params: {
  target: ExplicitByokTarget;
  nodeModality: ModelModality;
  modelLabel?: string;
  hasOtherWorkspaceModels?: boolean;
  isZh: boolean;
}): string {
  const { target, nodeModality, modelLabel, hasOtherWorkspaceModels, isZh } = params;
  const { provider } = target;
  const providerName = resolveProviderDisplayName(target.providerId, provider, isZh);

  if (target.kind === 'unknown') {
    return isZh
      ? `当前节点指定的供应商「${providerName}」未配置或已移除，请在设置中配置该供应商或换一个可用模型。`
      : `Provider "${providerName}" specified by this node is not configured. Configure it in Settings or switch to an available model.`;
  }

  const needsKey =
    target.kind === 'atlascloud' ||
    target.kind === 'fal' ||
    target.kind === 'wavespeed' ||
    target.kind === 'ark' ||
    requiresCompatibleKey(target.providerId, provider?.baseUrl ?? '');
  const hasKey = Boolean(provider && (provider.hasApiKey || provider.apiKey?.trim()));
  const isDisabledWithKey = Boolean(provider && !provider.enabled && (!needsKey || hasKey));

  if (!target.strictProvider) {
    if (modelLabel) {
      if (isDisabledWithKey) {
        return isZh
          ? `当前模型「${modelLabel}」不在当前 OpenDesign 工作区目录中，且 ${providerName} 渠道已停用。请在设置中启用 ${providerName} 或切换其他可用模型。`
          : `Model "${modelLabel}" is not available in your current OpenDesign workspace catalog and ${providerName} is disabled. Re-enable ${providerName} in Settings or switch to an available model.`;
      }
      return isZh
        ? `当前模型「${modelLabel}」不在当前 OpenDesign 工作区目录中，且尚未配置 ${providerName} API Key。`
        : `Model "${modelLabel}" is not available in your current OpenDesign workspace catalog and ${providerName} has no API key configured.`;
    }
    if (hasOtherWorkspaceModels) {
      if (isDisabledWithKey) {
        return isZh
          ? `当前节点指定的 ${providerName} 渠道已停用，且当前 OpenDesign 工作区没有与此模式匹配的模型。请在设置中启用 ${providerName} 或切换其他可用模型。`
          : `This node is bound to ${providerName}, which is disabled, and no OpenDesign model in this workspace matches this mode. Re-enable ${providerName} in Settings or switch models.`;
      }
      return isZh
        ? `当前节点指定的 ${providerName} 尚未配置 API Key，且当前 OpenDesign 工作区没有与此模式匹配的模型。`
        : `This node is bound to ${providerName}, which has no API key configured, and no OpenDesign model in this workspace matches this mode.`;
    }
    if (isDisabledWithKey) {
      return isZh
        ? `当前节点指定的 ${providerName} 渠道已停用，且当前 OpenDesign 工作区没有可用的${MODALITY_ZH[nodeModality]}模型。请在设置中启用 ${providerName}。`
        : `This node is bound to ${providerName}, which is disabled, and your current OpenDesign workspace has no available ${nodeModality} models. Re-enable ${providerName} in Settings.`;
    }
    return isZh
      ? `当前节点指定的 ${providerName} 尚未配置 API Key，且当前 OpenDesign 工作区没有可用的${MODALITY_ZH[nodeModality]}模型。`
      : `This node is bound to ${providerName}, which has no API key configured, and your current OpenDesign workspace has no available ${nodeModality} models.`;
  }

  if (needsKey && !hasKey) {
    if (modelLabel) {
      return isZh
        ? `当前模型「${modelLabel}」尚未配置 ${providerName} API Key，请配置自带 Key 或换一个可用模型。`
        : `Model "${modelLabel}" requires a ${providerName} API key. Configure your own API key in Settings or switch to an available model.`;
    }
    return isZh
      ? `当前节点指定的 ${providerName} 尚未配置 API Key，请配置自带 Key 或换一个可用模型。`
      : `This node requires a ${providerName} API key. Configure your own API key in Settings or switch to an available model.`;
  }

  if (provider && !provider.enabled) {
    if (modelLabel) {
      return isZh
        ? `当前模型「${modelLabel}」所属的 ${providerName} 渠道已停用，请在设置中启用 ${providerName} 或换一个可用模型。`
        : `${providerName} is disabled for model "${modelLabel}". Re-enable ${providerName} in Settings or switch to an available model.`;
    }
    return isZh
      ? `当前节点指定的 ${providerName} 渠道已停用，请在设置中启用 ${providerName} 或换一个可用模型。`
      : `${providerName} is disabled for this node. Re-enable ${providerName} in Settings or switch to an available model.`;
  }

  if (provider?.kind === 'openai-compatible' && !provider.baseUrl?.trim()) {
    if (modelLabel) {
      return isZh
        ? `当前模型「${modelLabel}」所属的 ${providerName} 尚未配置接口地址（Base URL），请在设置中补全配置或换一个可用模型。`
        : `${providerName} is missing a base URL for model "${modelLabel}". Configure it in Settings or switch to an available model.`;
    }
    return isZh
      ? `当前节点指定的 ${providerName} 尚未配置接口地址（Base URL），请在设置中补全配置或换一个可用模型。`
      : `${providerName} is missing a base URL for this node. Configure it in Settings or switch to an available model.`;
  }

  return isZh
    ? `当前节点指定的 ${providerName} 尚未配置 API Key，请配置自带 Key 或换一个可用模型。`
    : `This node requires a ${providerName} API key. Configure your own API key in Settings or switch to an available model.`;
}

export function resolveMappedOpenDesignModel(params: {
  node: CanvasNode;
  nodeModality: ModelModality;
  modelId?: string;
  currentModel?: ModelDescriptor;
  odModelsForModality: readonly ModelDescriptor[];
  providers: readonly ProviderConfig[];
  accountStatus: AccountStatus | null | undefined;
}): ModelDescriptor | undefined {
  const { node, nodeModality, modelId, currentModel, odModelsForModality, providers, accountStatus } = params;
  if (!accountStatus?.signedIn || !modelId || nodeModality === 'text') return undefined;
  if (!providers.some((p) => p.kind === 'opendesign-account' && p.enabled)) return undefined;
  const atlasHasApiKey = providers.some((p) => p.kind === 'atlascloud' && p.enabled && p.hasApiKey);
  if (atlasHasApiKey) return undefined;
  if (currentModel?.providerKind === 'openai-compatible') return undefined;
  if (
    isLocalVideoModelId(modelId) ||
    isLocalCodingAgentModel(modelId, node.data.providerId) ||
    /^(?:fal:|wavespeed:)/i.test(modelId) ||
    (node.data.providerId && !['atlascloud', 'opendesign-account'].includes(node.data.providerId)) ||
    (node.data.providerId === 'atlascloud' &&
      !modelId.startsWith('opendesign:') &&
      Boolean(node.data.takeHistory?.some((take) => take.providerId === 'atlascloud')))
  ) {
    return undefined;
  }
  if (modelId.startsWith('opendesign:')) {
    return odModelsForModality.find(
      (m) => m.id === modelId || m.aliases?.some((alias) => alias.toLowerCase() === modelId.toLowerCase()),
    );
  }
  const resolved = resolveModelAlias(modelId);
  return matchOpenDesignModel(
    modelId,
    resolved,
    nodeModality,
    odModelsForModality as ModelDescriptor[],
    {
      mode: nodeModality === 'video' ? accountVideoMode(node.data.mode, resolved) : node.data.mode,
      audioTrackKind: node.data.audioTrackKind,
    },
  );
}

function formatMissingModalityReason(
  missing: ModelModality | 'specialized',
  isZh: boolean,
): string {
  if (missing === 'specialized') {
    return isZh
      ? '当前 OpenDesign 账号或工作区没有与此模式匹配的模型。可以换一个可用模型、切换有权限的工作区，或在设置里配置自带 Key。'
      : 'No OpenDesign model in this workspace matches this mode. Switch to an available model, switch workspaces, or configure your own API key in Settings.';
  }
  return isZh
    ? `当前 OpenDesign 账号没有可用的${MODALITY_ZH[missing]}模型。可以换一个可用模型、切换有权限的工作区，或在设置里配置自带 Key。`
    : `Your OpenDesign account has no available ${missing} models in this workspace. Switch to an available model, switch workspaces, or configure your own API key in Settings.`;
}

export function evaluateNodeModelAvailability(
  input: EvaluateNodeModelAvailabilityInput,
): NodeModelAvailability {
  const {
    node,
    nodeModality,
    modelId,
    currentModel,
    mappedOpenDesignModel,
    models,
    textModels = [],
    selectedTextModelId,
    localAgents,
    providers,
    accountStatus,
    standalone = true,
    modelsLoaded,
    modelsStatus,
    modelWarnings,
    isZh,
  } = input;

  const catalogState = resolveAccountCatalogState({
    modelsLoaded,
    modelsStatus,
    modelWarnings,
    modality: nodeModality,
  });

  if (node.type === 'editor' || node.type === 'stage3d' || isPlainTextOrManualScript(node)) {
    return { ready: true, catalogState };
  }

  const channel = providers.find((item) => item.id === node.data.providerId);
  if (node.type === 'image' && currentModel?.providerKind === 'openai-compatible' && isModelAvailable(currentModel)) {
    const baseUrl = providers.find(item => item.id === currentModel.providerId)?.baseUrl ?? '';
    const { error } = compatibleImageSpec(currentModel.providerId, baseUrl, currentModel, node.data);
    if (error) return { ready: false, catalogState, kind: 'model_disabled', reason: error };
  }
  if (node.type === 'audio' && isArkProvider(node.data.providerId ?? '', channel?.baseUrl ?? '')) {
    return {
      ready: false,
      catalogState,
      kind: 'model_disabled',
      reason: isZh
        ? '火山方舟当前没有可用的语音合成（TTS）模型。台词已保留，请选择支持配音的渠道和模型。'
        : 'Volcengine Ark has no compatible TTS model. Your dialogue is saved. Select a speech provider and model.',
    };
  }

  const signedIn = Boolean(accountStatus?.signedIn);
  const confirmedSignedOut = accountStatus != null && !accountStatus.signedIn && !accountStatus.error;
  const odProvider = providers.find((p) => p.kind === 'opendesign-account');
  const odEnabled = signedIn && Boolean(odProvider?.enabled);
  const atlasHasApiKey = providers.some((p) => p.kind === 'atlascloud' && p.enabled && p.hasApiKey);
  const canSwitchWorkspace = Boolean(
    standalone && signedIn && (accountStatus?.workspaces?.length ?? 0) > 1,
  );
  const odModelsForModality = models.filter(
    (m) => m.providerKind === 'opendesign-account' && m.modality === nodeModality && isModelAvailable(m),
  );

  const pickSuggestedModel = (opts?: {
    includeByokFallback?: boolean;
    requireModeMatch?: boolean;
  }): ModelDescriptor | undefined => {
    if (nodeModality === 'text') {
      return (
        textModels.find((m) => m.id === selectedTextModelId && m.id !== modelId && isModelAvailable(m)) ??
        textModels.find((m) => m.id !== modelId && isModelAvailable(m)) ??
        odModelsForModality.find((m) => m.id !== modelId)
      );
    }
    const odPool = odModelsForModality.filter((m) => m.id !== modelId);
    const odPicked = pickPreferredOpenDesignModel(nodeModality, odPool, {
      mode: node.data.mode,
      audioTrackKind: node.data.audioTrackKind,
    });
    if (odPicked) return odPicked;
    const hasModeConstraint = Boolean(node.data.mode || node.data.audioTrackKind);
    const odFallback = odPool[0];
    if (
      odFallback &&
      (!hasModeConstraint ||
        openDesignModelSupportsRequest(odFallback, nodeModality, {
          mode: node.data.mode,
          audioTrackKind: node.data.audioTrackKind,
        }))
    ) {
      return odFallback;
    }
    if (opts?.includeByokFallback) {
      return pickAvailableByokModel(models, node, nodeModality, {
        excludeModelId: modelId,
        requireModeMatch: opts.requireModeMatch || hasModeConstraint,
      });
    }
    return undefined;
  };

  const localAgentId = parseLocalCodingAgentId(modelId, node.data.providerId);
  if (localAgentId) {
    const matchedAgent = localAgents?.find(
      (a) => a.id.toLowerCase() === localAgentId.toLowerCase(),
    );
    if (!isLocalCodingAgentIdSupportedForNodeText(localAgentId, matchedAgent)) {
      return {
        ready: false,
        catalogState: 'ready',
        kind: 'model_disabled',
        suggestedModel: pickSuggestedModel({ includeByokFallback: true }),
        reason: isZh
          ? `本地 Coding Agent「${matchedAgent?.label ?? localAgentId}」暂不支持节点只读文本运行，请切换为 Codex / Claude Code / Antigravity 等受支持的本地 Agent 或其他模型。`
          : `Local Coding Agent "${matchedAgent?.label ?? localAgentId}" does not support read-only node text execution. Switch to a supported local agent (such as Codex, Claude Code, or Antigravity) or another model.`,
      };
    }
    if (!localAgents || localAgents.length === 0) {
      return { ready: true, catalogState };
    }
    if (matchedAgent?.installed) {
      return { ready: true, catalogState: 'ready' };
    }
    return {
      ready: false,
      catalogState: 'ready',
      kind: 'model_disabled',
      suggestedModel: pickSuggestedModel({ includeByokFallback: true }),
      reason: isZh
        ? `本地 Coding Agent「${matchedAgent?.label ?? localAgentId}」未安装或暂不可用，请在设置中检查本地 Agent 或切换为其他可用模型。`
        : `Local Coding Agent "${matchedAgent?.label ?? localAgentId}" is not installed or unavailable. Check Local Agents in Settings or switch to another model.`,
    };
  }

  // 1. Confirmed workspace/account modality or specialized-mode gap (HTTP 200 catalog only).
  const acctModality = accountModality(node.type, node.data);
  const currentModelProvider = currentModel
    ? providers.find((p) => p.id === currentModel.providerId)
    : undefined;
  const currentModelUsesConfiguredByok = Boolean(
    currentModel &&
      currentModel.providerKind !== 'opendesign-account' &&
      currentModelProvider?.enabled &&
      (isModelAvailable(currentModel) ||
        (currentModelProvider.kind === 'openai-compatible' &&
          hasConfiguredCompatibleTextProvider([currentModelProvider]))),
  );
  const hasConfiguredCompatibleText =
    acctModality === 'text' && hasConfiguredCompatibleTextProvider(providers);
  const explicitByok = resolveExplicitByokTarget({
    node,
    nodeModality,
    modelId,
    providers,
    currentModelUsesConfiguredByok,
  });
  const skipOpenDesignModalityForByok =
    !node.data.model?.startsWith('opendesign:') &&
    (currentModelUsesConfiguredByok || hasConfiguredCompatibleText || Boolean(explicitByok));
  if (
    odEnabled &&
    catalogState === 'ready' &&
    !skipOpenDesignModalityForByok &&
    !(atlasHasApiKey && !node.data.model?.startsWith('opendesign:'))
  ) {
    if (acctModality) {
      const missing = missingAccountRequirement(
        acctModality,
        node.data,
        models as ModelDescriptor[],
        providers as ProviderConfig[],
      );
      if (missing) {
        const suggestedModel =
          missing !== 'specialized' && node.data.model?.startsWith('opendesign:')
            ? pickAvailableByokModel(models, node, nodeModality, {
                excludeModelId: modelId,
                requireModeMatch: true,
              })
            : undefined;
        return {
          ready: false,
          catalogState: 'ready',
          kind: missing === 'specialized' ? 'missing_account_specialized' : 'missing_account_modality',
          reason: formatMissingModalityReason(missing, isZh),
          suggestedModel,
          canSwitchWorkspace,
        };
      }
    }
  }

  if (modelId && isLocalVideoModelId(modelId)) {
    return { ready: true, catalogState };
  }
  if (!modelId && !explicitByok) {
    return { ready: true, catalogState };
  }

  // 2. Explicit `opendesign:*` pinned models across audio, image, video, and text.
  if (!explicitByok && modelId?.startsWith('opendesign:')) {
    const modelLabel = currentModel?.displayName ?? modelId;
    if (!signedIn) {
      // Never falsely lock during cold-start bootstrap or transient account probe errors.
      if (!confirmedSignedOut) {
        return {
          ready: true,
          catalogState: accountStatus == null ? 'loading' : 'error',
        };
      }
      return {
        ready: false,
        catalogState,
        kind: 'account_sign_in_required',
        requiresSignIn: true,
        reason: isZh
          ? `当前模型「${modelLabel}」需要登录 OpenDesign 账号后才能运行。`
          : `Model "${modelLabel}" requires signing in to OpenDesign first.`,
      };
    }
    if (odProvider && !odProvider.enabled) {
      return {
        ready: false,
        catalogState,
        kind: 'account_model_disabled',
        suggestedModel: pickSuggestedModel({ includeByokFallback: true }),
        reason: isZh
          ? `当前模型「${modelLabel}」所属 OpenDesign 渠道已停用，请在设置中启用或切换其他可用模型。`
          : `OpenDesign is disabled for model "${modelLabel}". Re-enable OpenDesign in Settings or switch to another model.`,
      };
    }
    // Strictly distinguish loading / transient catalog error from confirmed unavailable.
    if (catalogState !== 'ready') {
      return { ready: true, catalogState };
    }
    const odEntry = models.find(
      (m) =>
        m.providerKind === 'opendesign-account' &&
        m.modality === nodeModality &&
        (m.id === modelId || m.aliases?.some((alias) => alias.toLowerCase() === modelId.toLowerCase())),
    );
    if (odEntry && !isModelAvailable(odEntry)) {
      return {
        ready: false,
        catalogState: 'ready',
        kind: 'account_model_disabled',
        suggestedModel: pickSuggestedModel({ includeByokFallback: true }),
        canSwitchWorkspace,
        reason: isZh
          ? `当前工作区中的模型「${odEntry.displayName}」暂不可用${odEntry.disabledReason ? `（${odEntry.disabledReason}）` : ''}。请切换为其他可用模型、切换有权限的工作区，或在设置里配置自带 Key。`
          : `Model "${odEntry.displayName}" is currently unavailable in this workspace${odEntry.disabledReason ? ` (${odEntry.disabledReason})` : ''}. Switch to an available model, switch workspaces, or configure your own API key in Settings.`,
      };
    }
    if (!odEntry) {
      return {
        ready: false,
        catalogState: 'ready',
        kind: 'account_model_not_in_catalog',
        suggestedModel: pickSuggestedModel({ includeByokFallback: true }),
        canSwitchWorkspace,
        reason: isZh
          ? `当前工作区的 OpenDesign 目录中不含模型「${modelLabel}」。可以换一个可用模型、切换有权限的工作区，或在设置里配置自带 Key。`
          : `Model "${modelLabel}" is not available in the current OpenDesign workspace catalog. Switch to an available model, switch workspaces, or configure your own API key in Settings.`,
      };
    }
    const declaresCapabilities =
      odEntry.categories.length > 0 || (odEntry.supportedModes?.length ?? 0) > 0;
    if (
      nodeModality !== 'text' &&
      declaresCapabilities &&
      !openDesignModelSupportsRequest(odEntry, nodeModality, {
        mode: node.data.mode,
        audioTrackKind: node.data.audioTrackKind,
        allowUnadvertisedImageModes: true,
      })
    ) {
      const modeLabel = node.data.mode || node.data.audioTrackKind || nodeModality;
      return {
        ready: false,
        catalogState: 'ready',
        kind: 'account_model_mode_unsupported',
        suggestedModel: pickSuggestedModel({ includeByokFallback: true, requireModeMatch: true }),
        canSwitchWorkspace,
        reason: isZh
          ? `当前模型「${odEntry.displayName}」不支持「${modeLabel}」模式。可以换一个可用模型、切换模式，或在设置里配置自带 Key。`
          : `Model "${odEntry.displayName}" does not support "${modeLabel}". Switch to a compatible model, change the mode, or configure your own API key in Settings.`,
      };
    }
    return { ready: true, catalogState: 'ready' };
  }

  // 3. Non-credential-gated model marked unavailable.
  const currentModelDisabledReason = currentModel?.disabledReason ?? '';
  const isCredentialGatedByokModel = Boolean(
    currentModel &&
      currentModel.providerKind !== 'opendesign-account' &&
      currentModel.providerKind !== 'local-video' &&
      (['atlascloud', 'fal', 'wavespeed'].includes(currentModel.providerKind) ||
        (currentModel.providerKind === 'openai-compatible' &&
          (!currentModelDisabledReason || /API key/i.test(currentModelDisabledReason)) &&
          (!isByokProviderConfigured(currentModelProvider) ||
            /API key is missing/i.test(currentModelDisabledReason)))),
  );
  if (currentModel && !isModelAvailable(currentModel) && !isCredentialGatedByokModel) {
    return {
      ready: false,
      catalogState,
      kind: 'model_disabled',
      suggestedModel: pickSuggestedModel({ includeByokFallback: true }),
      reason: isZh
        ? `当前模型「${currentModel.displayName}」暂不可用${currentModel.disabledReason ? `（${currentModel.disabledReason}）` : ''}，请切换为其他可用模型。`
        : `Model "${currentModel.displayName}" is currently unavailable${currentModel.disabledReason ? ` (${currentModel.disabledReason})` : ''}. Switch to an available model.`,
    };
  }

  // 4. Credential-gated / explicitly bound BYOK models (AtlasCloud / Fal / WaveSpeed / Ark / OpenAI-compatible).
  const target: ExplicitByokTarget | undefined =
    explicitByok ??
    (() => {
      const fallbackProviderId = currentModel?.providerId || 'atlascloud';
      const fallbackProvider = providers.find((p) => p.id === fallbackProviderId);
      if (!fallbackProvider || fallbackProvider.kind === 'local-video' || fallbackProvider.kind === 'opendesign-account') {
        return undefined;
      }
      if (fallbackProvider.kind === 'atlascloud') {
        return { providerId: fallbackProvider.id, provider: fallbackProvider, kind: 'atlascloud', strictProvider: false };
      }
      if (fallbackProvider.kind === 'fal' || fallbackProvider.kind === 'wavespeed') {
        return { providerId: fallbackProvider.id, provider: fallbackProvider, kind: fallbackProvider.kind, strictProvider: true };
      }
      if (fallbackProvider.kind === 'openai-compatible') {
        return {
          providerId: fallbackProvider.id,
          provider: fallbackProvider,
          kind: isArkProvider(fallbackProvider.id, fallbackProvider.baseUrl ?? '') ? 'ark' : 'openai-compatible',
          strictProvider: true,
        };
      }
      return undefined;
    })();

  if (!target || isByokProviderConfigured(target.provider)) {
    return { ready: true, catalogState };
  }

  if (odEnabled) {
    const explicitModel = node.data.model?.trim() || '';
    const displayModelId = explicitModel || (!node.data.providerId ? modelId : undefined);
    const modelLabel =
      currentModel?.displayName ??
      (displayModelId ? (findCuratedModel(displayModelId)?.displayName ?? displayModelId) : undefined);

    // Explicit non-AtlasCloud BYOK providers, and AtlasCloud nodes that already produced
    // AtlasCloud BYOK takes, never silently fall back to OpenDesign credits.
    const hadPriorAtlasCloudTake =
      target.kind === 'atlascloud' &&
      node.data.providerId === 'atlascloud' &&
      !explicitModel.startsWith('opendesign:') &&
      Boolean(node.data.takeHistory?.some((take) => take.providerId === 'atlascloud'));
    if (target.strictProvider || hadPriorAtlasCloudTake) {
      return {
        ready: false,
        catalogState,
        kind: 'byok_model_unavailable',
        suggestedModel: pickSuggestedModel({ includeByokFallback: true }),
        canSwitchWorkspace: false,
        reason: hadPriorAtlasCloudTake
          ? isZh
            ? modelLabel
              ? `当前模型「${modelLabel}」此前使用 AtlasCloud 自备密钥运行，当前密钥已清空。为避免未经确认切换到平台计费，请重新填写 AtlasCloud API Key，或手动切换到 OpenDesign 云端模型。`
              : `该节点此前使用 AtlasCloud 自备密钥运行，当前密钥已清空。为避免未经确认切换到平台计费，请重新填写 AtlasCloud API Key，或手动切换到 OpenDesign 云端模型。`
            : modelLabel
              ? `Model "${modelLabel}" previously ran with your AtlasCloud BYOK key, which is now missing. Re-enter your AtlasCloud API key or explicitly switch to an OpenDesign Cloud model to avoid unexpected platform billing.`
              : `This node previously ran with your AtlasCloud BYOK key, which is now missing. Re-enter your AtlasCloud API key or explicitly switch to an OpenDesign Cloud model to avoid unexpected platform billing.`
          : formatExplicitByokReason({
              target,
              nodeModality,
              modelLabel,
              isZh,
            }),
      };
    }

    // Do not falsely lock normal preset AtlasCloud or bare Ark nodes while workspace catalog is loading or failed.
    if (catalogState !== 'ready') {
      return { ready: true, catalogState };
    }
    if (mappedOpenDesignModel) {
      return { ready: true, catalogState: 'ready' };
    }
    if (target.kind === 'atlascloud') {
      if (
        !odModelsForModality.length &&
        compatibleMediaFallback(providers, nodeModality, explicitModel || undefined, node.data.providerId)
      ) {
        return { ready: true, catalogState: 'ready' };
      }
      if (
        nodeModality === 'text' &&
        (odModelsForModality.length > 0 || hasConfiguredCompatibleTextProvider(providers))
      ) {
        return { ready: true, catalogState: 'ready' };
      }
      if (!explicitModel && odModelsForModality.length > 0 && !requiresSpecializedModel(node.data)) {
        const hasModeConstraint = Boolean(node.data.mode || node.data.audioTrackKind);
        const odSupported = hasModeConstraint
          ? pickPreferredOpenDesignModel(nodeModality, odModelsForModality, {
              mode: node.data.mode,
              audioTrackKind: node.data.audioTrackKind,
            })
          : odModelsForModality[0];
        if (odSupported) {
          return { ready: true, catalogState: 'ready' };
        }
      }
    }
    return {
      ready: false,
      catalogState: 'ready',
      kind: 'byok_model_unavailable',
      suggestedModel: pickSuggestedModel({ includeByokFallback: true }),
      canSwitchWorkspace,
      reason: formatExplicitByokReason({
        target,
        nodeModality,
        modelLabel,
        hasOtherWorkspaceModels: odModelsForModality.length > 0,
        isZh,
      }),
    };
  }
  return { ready: true, catalogState };
}

export function videoSettingChanges(nodes: CanvasNode[], specs: ExpectedVideoSpecs) {
  const changes: string[] = [];
  for (const { id, data } of nodes) {
    const next = specs[id];
    if (!next) continue;
    const duration = data.durationSec ?? 5;
    const resolution = data.resolution ?? '720p';
    if (duration === next.durationSec && resolution.toLowerCase() === next.resolution.toLowerCase()) continue;
    changes.push(`${data.label || data.title || id} · ${duration}s ${resolution} → ${next.durationSec}s ${next.resolution}`);
  }
  return changes;
}

export function confirmVideoSettings(nodes: CanvasNode[], specs: ExpectedVideoSpecs, isZh: boolean, confirm: (message: string) => Promise<boolean>) {
  const changes = videoSettingChanges(nodes, specs);
  if (!changes.length) return true;
  const message = isZh
    ? '当前模型不支持原视频规格。确定使用以下规格运行，或取消后在节点参数中重新选择。'
    : 'The current model no longer supports these video settings. Confirm to run with the changes below, or cancel to choose settings in the node.';
  return confirm([message, ...changes].join('\n'));
}

export function evaluateCanvasNodeAvailability(params: {
  canvas?: CanvasDocument;
  plannedNodeIds?: ReadonlySet<string>;
  preferredVideoModelId?: string;
  forExecution?: boolean;
  node: CanvasNode;
  models: readonly ModelDescriptor[];
  textModels?: readonly ModelDescriptor[];
  selectedTextModelId?: string;
  localAgents?: readonly LocalAgentInfo[];
  providers: readonly ProviderConfig[];
  accountStatus: AccountStatus | null | undefined;
  standalone?: boolean;
  modelsLoaded: boolean;
  modelsStatus?: CatalogLoadStatus;
  modelWarnings: readonly ModelCatalogWarning[];
  isZh: boolean;
}): NodeModelAvailability {
  const { node, models, textModels, selectedTextModelId, providers, accountStatus } = params;
  const nodeModality = getModalityForNode(node.type);
  const modelId = node.data.model || (nodeModality === 'text' ? selectedTextModelId : undefined);
  const currentModel = modelId
    ? models.find(
        (m) =>
          m.modality === nodeModality &&
          (!node.data.providerId || m.providerId === node.data.providerId) &&
          (m.id === modelId || m.aliases?.some((alias) => alias.toLowerCase() === modelId.toLowerCase())),
      )
    : undefined;
  const odModelsForModality = models.filter(
    (m) => m.providerKind === 'opendesign-account' && m.modality === nodeModality && isModelAvailable(m),
  );
  const mappedOpenDesignModel = resolveMappedOpenDesignModel({
    node,
    nodeModality,
    modelId,
    currentModel,
    odModelsForModality,
    providers,
    accountStatus,
  });

  const result = evaluateNodeModelAvailability({
    ...params,
    nodeModality,
    modelId,
    currentModel,
    mappedOpenDesignModel,
    textModels,
    selectedTextModelId,
  });
  if (params.forExecution && result.ready && node.type === 'video') {
    let model = mappedOpenDesignModel ?? currentModel;
    if (!modelId?.trim() && (nodeUsesOpenDesignAccount(node, accountStatus, providers) ||
        node.data.providerId === 'opendesign-account')) {
      const { canvas, plannedNodeIds } = params;
      const hasImage = node.data.inputAssets?.some(asset => asset.kind === 'image') ||
        canvas?.edges.some(edge => {
          if (edge.target !== node.id) return false;
          const source = canvas.nodes.find(item => item.id === edge.source);
          if (!source) return false;
          const assets = connectedImageAssets(source, 'video', edge.targetHandle?.trim());
          return assets && (plannedNodeIds?.has(source.id) || assets.some(asset => asset.kind === 'image'));
        });
      model = pickPreferredOpenDesignModel('video', odModelsForModality, {
        preferredModelId: params.preferredVideoModelId,
        mode: resolveCanvasVideoMode(params.canvas, node, hasImage),
      });
    }
    // Match the executor defaults before checking the account catalog.
    const durationSec = node.data.durationSec ?? 5;
    const resolution = node.data.resolution ?? '720p';
    // A configured BYOK route can share an alias with an account model.
    const patch = model?.providerKind === 'opendesign-account' &&
      !providerSatisfiesNodeWithoutAccount(node, modelId, currentModel, providers)
      ? reconcileNodeParamsForModel('video', { durationSec, resolution }, model)
      : {};
    result.videoSpec = { durationSec: patch.durationSec ?? durationSec, resolution: patch.resolution ?? resolution };
  }
  // Keep inspection/editing available during refresh. Only dispatch needs a verified catalog.
  if (!params.forExecution || !result.ready || result.catalogState === 'ready' ||
      node.type === 'editor' || node.type === 'stage3d' || isPlainTextOrManualScript(node) ||
      providerSatisfiesNodeWithoutAccount(node, modelId, currentModel, providers)) return result;
  const needsCatalog = modelId?.startsWith('opendesign:') || node.data.providerId === 'opendesign-account' ||
    nodeUsesOpenDesignAccount(node, accountStatus, providers);
  if (!needsCatalog) return result;
  const loading = result.catalogState === 'loading';
  return {
    ready: false,
    catalogState: result.catalogState,
    kind: 'catalog_pending',
    reason: params.isZh
      ? loading ? '正在检查可用模型，请稍后运行。' : '未能加载模型列表，请刷新后重试。'
      : loading ? 'Checking available models. Try again shortly.' : 'Unable to load models. Refresh and try again.',
  };
}
