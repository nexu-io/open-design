import {
  accountCandidates,
  accountModality,
  matchAccountPreset,
  missingAccountModelMessage,
  missingAccountRequirement,
  requiresSpecializedModel,
  resolveUnsupportedMediaFallback,
  templateReferenceCount,
} from '../../../../packages/opentv-shared/account-models.ts';
import { isArkProvider, missingArkKey, requiresCompatibleKey } from '../../../../packages/opentv-shared/compatible-provider.ts';
import { compatibleImageSpec } from '../../../../packages/opentv-shared/ark-image.ts';
import {
  canonicalizeAudioRequest,
  getSpeechVoices,
  inferModeFromModelId,
  isModelAvailable,
  openDesignModelSupportsRequest,
  pickPreferredOpenDesignModel,
  reconcileNodeParamsForModel,
  resolveSpeechVoice,
  speechVoicePatch,
  speechVoiceState,
} from '../../../../packages/opentv-shared/model-capabilities.ts';
import { CURATED_MODELS, findCuratedModel, resolveModelAlias } from '../../../../packages/opentv-shared/model-presets.ts';
import type { CanvasDocument, CanvasNode, CanvasNodeData, ModelDescriptor, ModelModality, NodeType, ProviderConfig } from '../../../../packages/opentv-shared/types.ts';
import { mediaRequest, missingMediaModel, type MediaRequest } from '../providers/media-model.ts';
import type { ProviderService } from '../providers/store.ts';

export interface BlockedNode {
  nodeId: string;
  label: string;
  modality: ModelModality;
  reason: string;
}

async function loadMedia(service: ProviderService, providers: ProviderConfig[], inputs: Partial<CanvasNodeData>[], account?: ModelDescriptor[]) {
  const requests: MediaRequest[] = [];
  for (const data of inputs) {
    if (data?.type !== 'image' && data?.type !== 'video' && data?.type !== 'audio') continue;
    const request = mediaRequest(providers, data.type, data.model, data.providerId);
    if (request) requests.push(request);
  }
  return service.mediaCatalog(requests, undefined, account);
}

export async function normalizeCanvasMedia(service: ProviderService, nodes: CanvasNode[]) {
  const legacy = nodes.filter(({ type, data }) => ['image', 'video', 'audio'].includes(type) &&
    typeof data.model === 'string' && data.model.includes('/') && !findCuratedModel(data.model) &&
    (!data.providerId || data.model.startsWith(`${data.providerId}/`)));
  if (!legacy.length) return;
  const providers = await service.listProviders();
  const prefixed = legacy.flatMap(({ type, data }) => {
    const request = mediaRequest(providers, type, data.model, data.providerId);
    return request?.prefix ? [{ type, data, request }] : [];
  });
  const select = await service.mediaCatalog(prefixed.map(item => item.request));
  for (const { type, data, request } of prefixed) {
    const match = select(type, request);
    if (!match.conflict) Object.assign(data, { providerId: match.providerId, model: match.model });
  }
}

// Take one snapshot before entering a canvas mutation. Never run or change existing nodes.
export async function loadGraphModels(
  service: ProviderService,
  inputs: Partial<CanvasNodeData>[] = [],
  opts: { allowFallbackOnly?: boolean } = {},
) {
  const providers = await service.listProviders();
  const hasOpenDesignProvider = providers.some(p => p.kind === 'opendesign-account' && p.enabled);
  const atlasHasKey = providers.some(p => p.kind === 'atlascloud' && p.enabled && p.hasApiKey);
  const wantsOpenDesignPin = inputs.some(
    data => typeof data?.model === 'string' && data.model.trim().startsWith('opendesign:'),
  );
  const signedIn =
    hasOpenDesignProvider && (!atlasHasKey || wantsOpenDesignPin)
      ? (await service.getAccountStatus()).signedIn
      : false;
  const account = !atlasHasKey && hasOpenDesignProvider && signedIn;
  const loadAccountCatalog = account || (hasOpenDesignProvider && signedIn && wantsOpenDesignPin);
  if (!loadAccountCatalog && !inputs.length && !opts.allowFallbackOnly) return;
  const { models, warnings } = opts.allowFallbackOnly
    ? await service.listModelsWithWarnings()
    : loadAccountCatalog
      ? await service.listModelsWithWarnings({ providerId: 'opendesign-account' })
      : { models: [], warnings: [] };
  const hasCatalogFailureForModality = (modality: ModelModality) =>
    warnings.some(
      w =>
        (w.code === 'provider_catalog_failed' ||
          (modality === 'text' ? w.code === 'text_catalog_failed' : w.code === 'media_catalog_failed')) &&
        (!w.modality || w.modality === modality),
    );
  const select = await loadMedia(service, providers, inputs, loadAccountCatalog ? models : undefined);
  const defaults = account ? (await service.getUserSettings()).defaultModels : undefined;

  function bind(type: NodeType, data: Partial<CanvasNodeData>, allowAlternative = true, allowUnsupportedExternal = false) {
    if (type === 'audio' && data.providerId) {
      const provider = providers.find(item => item.id === data.providerId);
      if (provider?.kind === 'openai-compatible' || isArkProvider(data.providerId, '')) {
        const request = mediaRequest(providers, type, data.model, data.providerId);
        const entry = request && select(type, request).entry;
        if (isModelAvailable(entry) && entry) {
          if (getSpeechVoices(entry).length) Object.assign(data, reconcileNodeParamsForModel(type, data, entry));
        } else if (isArkProvider(data.providerId, provider?.baseUrl ?? '') || entry?.available === false) {
          data.model = undefined;
        }
        return;
      }
    }
    if (!account) {
      if (
        allowUnsupportedExternal &&
        allowAlternative &&
        (type === 'image' || type === 'video') &&
        !hasCatalogFailureForModality(type)
      ) {
        const fallback = resolveUnsupportedMediaFallback(type, data, {
          models,
          providers,
          signedIn,
          allowAtlasCloudProvider: true,
        });
        if (fallback) Object.assign(data, fallback);
      }
      return;
    }
    const modality = accountModality(type, data);
    if (!modality) return;
    const candidates = accountCandidates(models, modality, data);
    const requested = data.model?.trim() ?? '';
    // Never silently replace an explicit opendesign:* pin if missing from the current workspace catalog.
    if (requested.startsWith('opendesign:')) {
      const exact = candidates.find(
        m => m.id === requested || m.aliases?.some(alias => alias.toLowerCase() === requested.toLowerCase()),
      );
      if (!exact) return;
      Object.assign(data, { model: exact.id, providerId: exact.providerId });
      if (type === 'audio' && exact.categories.includes('TEXT-TO-SPEECH') && !getSpeechVoices(exact).length) return;
      Object.assign(data, reconcileNodeParamsForModel(type, data, exact));
      return;
    }
    const match = modality === 'audio' && !allowAlternative
      ? candidates.find(model => model.id === requested && model.providerId === data.providerId)
      : matchAccountPreset(requested, modality, candidates, data.mode);
    // Only substitute a different family for new Atlas presets (or unsupported template models when allowed),
    // and never substitute from an incomplete/stale catalog when a provider/media catalog warning is active.
    if (!match && (!allowAlternative || requiresSpecializedModel(data) || hasCatalogFailureForModality(modality))) return;
    if (!match && requested && (modality === 'audio' || (!allowUnsupportedExternal && data.providerId !== 'atlascloud' && !findCuratedModel(requested)))) return;
    const target =
      match ??
      (modality === 'image' || modality === 'video'
        ? pickPreferredOpenDesignModel(modality, candidates, {
            preferredModelId: defaults?.[modality],
            mode: data.mode,
          })
        : candidates.find(m => m.id === defaults?.[modality]) ??
          candidates.find(m => m.isDefault) ??
          candidates[0]);
    if (!target) return;
    Object.assign(data, { model: target.id, providerId: target.providerId });
    if (!match && target.id !== requested && typeof data.label === 'string' && data.label.trim()) {
      const suffixRe = /\s*[·・-]\s*(?:MiniMax\s+H3(?:\s*Dev)?|H3(?:\s*Dev)?|HappyWan|Magi-?2|Seedance(?:\s*2\.5(?:\s*Flash)?)?|Nano\s*Banana\s*\d?)$/i;
      if (suffixRe.test(data.label)) {
        data.label = data.label.replace(suffixRe, ` · ${target.displayName}`);
      }
    }
    if (type === 'audio' && target.categories.includes('TEXT-TO-SPEECH') && !getSpeechVoices(target).length) return;
    Object.assign(data, reconcileNodeParamsForModel(type, data, target));
  }

  function bindTemplate(canvas: Pick<CanvasDocument, 'nodes' | 'edges'>) {
    let changed = false;
    for (const node of canvas.nodes) {
      const { type, data } = node;
      if (type !== 'image' && type !== 'video' && type !== 'audio') continue;
      const referenceCount = templateReferenceCount(canvas, node);
      if (type === 'audio' || referenceCount > 1) {
        if (hasCatalogFailureForModality(type)) continue;
        const patch = resolveUnsupportedMediaFallback(type, data, {
          models, providers, signedIn, referenceCount, allowAtlasCloudProvider: true,
        });
        if (patch) {
          Object.assign(data, patch);
          changed = true;
        }
      } else {
        const { model, providerId } = data;
        bind(type, data, true, true);
        if (data.model !== model || data.providerId !== providerId) changed = true;
      }
    }
    return changed;
  }

  function report(nodes: CanvasNode[]) {
    const blockedNodes: BlockedNode[] = [];
    function checkVoice(nodeId: string, data: CanvasNodeData, model: ModelDescriptor) {
      if (model.modality !== 'audio' || !model.categories.includes('TEXT-TO-SPEECH')) return;
      if (speechVoiceState(model, data).blocked) {
        blockedNodes.push({
          nodeId, label: data.label, modality: 'audio',
          reason: 'Choose a supported voice for this shot before generating. 请为本镜选择可用音色后再生成。',
        });
      }
    }
    for (const { id, type, data } of nodes) {
      const request = (type === 'image' || type === 'video' || type === 'audio') && mediaRequest(providers, type, data.model, data.providerId);
      if (request) {
        const media = select(type, request);
        if (!isModelAvailable(media.entry)) {
          // For signed-in OpenDesign accounts with a bare (provider-less) template image/video model,
          // let unresolved preset/template models fall through to the OpenDesign catalog guidance below.
          if (account && type !== 'audio' && !request.providerId && !request.prefix) {
            // fall through to account catalog reporting
          } else {
          const targetProviderId = media.providerId ?? request.providerId;
          const targetProvider = targetProviderId
            ? providers.find(provider => provider.id === targetProviderId)
            : undefined;
          const isArkAudio = type === 'audio' && isArkProvider(targetProviderId ?? '', targetProvider?.baseUrl ?? '');
          const compatNeedsKey =
            !isArkAudio &&
            targetProvider?.kind === 'openai-compatible' &&
            requiresCompatibleKey(targetProvider.id, targetProvider.baseUrl ?? '');
          const missingCompatKey = Boolean(compatNeedsKey && !targetProvider?.hasApiKey);
          const disabledCompat = Boolean(!isArkAudio && targetProvider?.kind === 'openai-compatible' && !targetProvider.enabled && !missingCompatKey);
          blockedNodes.push({
            nodeId: id,
            label: data.label,
            modality: type as ModelModality,
            reason: missingArkKey(providers, type, media.model, media.providerId)
              ? '请在模型供应商设置中启用火山方舟（Volcengine Ark）并配置 API Key。'
              : missingCompatKey && targetProvider
                ? `${targetProvider.name} API key is missing. 请在模型供应商设置中启用 ${targetProvider.name} 并配置 API Key。`
                : disabledCompat && targetProvider
                  ? `${targetProvider.name} is disabled. 请在模型供应商设置中启用 ${targetProvider.name}。`
                  : missingMediaModel(media.providerId, type, media.model),
          });
          continue;
          }
        } else if (type === 'audio' && media.entry) {
          checkVoice(id, data, media.entry);
          continue;
        } else if (type === 'image' && media.entry?.providerKind === 'openai-compatible') {
          const baseUrl = providers.find(provider => provider.id === media.providerId)?.baseUrl ?? '';
          const { error } = compatibleImageSpec(media.entry.providerId, baseUrl, media.entry, data);
          if (error) blockedNodes.push({ nodeId: id, label: data.label, modality: type, reason: error });
          continue;
        } else {
          continue;
        }
      }
      const modality = accountModality(type, data);
      if (!modality) continue;
      const requestedModel = data.model?.trim() ?? '';
      if (requestedModel.startsWith('opendesign:') && loadAccountCatalog) {
        const warning = warnings.find(w =>
          modality === 'text' ? w.code !== 'media_catalog_failed' : w.code === 'media_catalog_failed',
        );
        if (warning) continue;
        const exact = models.find(
          m =>
            m.providerKind === 'opendesign-account' &&
            (m.id === requestedModel ||
              m.aliases?.some(alias => alias.toLowerCase() === requestedModel.toLowerCase())),
        );
        if (!exact || exact.modality !== modality || !isModelAvailable(exact)) {
          const candidates = accountCandidates(models, modality, data);
          if (!candidates.length) {
            blockedNodes.push({
              nodeId: id,
              label: data.label,
              modality,
              reason: missingAccountModelMessage(modality, false),
            });
          } else {
            const suggestionsEn = candidates.slice(0, 3).map(m => `${m.displayName} (${m.id})`).join(', ');
            const suggestionsZh = candidates.slice(0, 3).map(m => `${m.displayName} (${m.id})`).join('、');
            blockedNodes.push({
              nodeId: id,
              label: data.label,
              modality,
              reason: `Model "${requestedModel}" is not available in the current OpenDesign workspace catalog (available: ${suggestionsEn}). Switch to an available model or switch workspaces. 当前 OpenDesign 工作区目录不含模型「${requestedModel}」，请改选可用模型（如 ${suggestionsZh}）或切换有权限的工作区。`,
            });
          }
          continue;
        }
        if (
          modality !== 'text' &&
          !openDesignModelSupportsRequest(exact, modality, {
            mode: data.mode,
            audioTrackKind: data.audioTrackKind,
            allowUnadvertisedImageModes: true,
          })
        ) {
          blockedNodes.push({
            nodeId: id,
            label: data.label,
            modality,
            reason: missingAccountModelMessage('specialized', false),
          });
        } else if (type === 'audio') {
          checkVoice(id, data, exact);
        }
        continue;
      }
      if (!account) continue;
      const missing = missingAccountRequirement(modality, data, models, providers);
      if (!missing) {
        if (requestedModel && !requestedModel.startsWith('opendesign:')) {
          const candidates = accountCandidates(models, modality, data);
          if (
            !matchAccountPreset(requestedModel, modality, candidates, data.mode) &&
            !providers.some(
              (p) =>
                p.enabled &&
                p.kind === 'openai-compatible' &&
                Boolean(p.baseUrl?.trim()) &&
                (!requiresCompatibleKey(p.id, p.baseUrl ?? '') || Boolean(p.hasApiKey)),
            )
          ) {
            const suggestionsEn = candidates.slice(0, 3).map((m) => `${m.displayName} (${m.id})`).join(', ');
            const suggestionsZh = candidates.slice(0, 3).map((m) => `${m.displayName} (${m.id})`).join('、');
            blockedNodes.push({
              nodeId: id,
              label: data.label,
              modality,
              reason: candidates.length
                ? `Model "${requestedModel}" is not available in the current OpenDesign workspace catalog (available: ${suggestionsEn}). Switch to an available OpenDesign model or configure an AtlasCloud API key in Settings. 当前 OpenDesign 账号目录不含模型「${requestedModel}」且尚未配置 AtlasCloud API Key，请切换为可用模型（如 ${suggestionsZh}）或前往设置配置 AtlasCloud 密钥。`
                : missingAccountModelMessage(modality, false),
            });
          }
        }
        continue;
      }
      const warning = warnings.find(w => modality === 'text' ? w.code !== 'media_catalog_failed' : w.code === 'media_catalog_failed');
      const explicitMissingProvider =
        data.providerId && data.providerId !== 'opendesign-account'
          ? providers.find(provider => provider.id === data.providerId && (!provider.enabled || !provider.hasApiKey))
          : undefined;
      blockedNodes.push({
        nodeId: id,
        label: data.label,
        modality,
        reason:
          warning?.message ??
          missingAccountModelMessage(
            missing,
            false,
            explicitMissingProvider
              ? { name: explicitMissingProvider.name, disabled: !explicitMissingProvider.enabled && Boolean(explicitMissingProvider.hasApiKey) }
              : undefined,
          ),
      });
    }
    return blockedNodes.length ? { blockedNodes } : {};
  }
  return { bind, bindTemplate, report, select };
}

export async function bindNewNodeModel(
  service: ProviderService,
  nodeType: NodeType,
  dataPatch: Partial<CanvasNodeData>,
  options: { autoSelectVoice?: boolean; signal?: AbortSignal },
) {
  const routing = await loadGraphModels(service, [{ ...dataPatch, type: nodeType }]);
  const binding = await service.resolveNodeModelBinding({
    graphMedia: routing?.select,
    nodeType,
    model: typeof dataPatch.model === 'string' ? dataPatch.model : undefined,
    providerId: typeof dataPatch.providerId === 'string' ? dataPatch.providerId : undefined,
    mode: typeof dataPatch.mode === 'string' ? dataPatch.mode : undefined,
    audioTrackKind: audioTrackForBinding(dataPatch),
    aspectRatio: dataPatch.aspectRatio,
    resolution: dataPatch.resolution,
    durationSec: dataPatch.durationSec,
    generateAudio: dataPatch.generateAudio,
    imageInputCount: dataPatch.inputAssets?.filter(asset => asset.kind === 'image').length,
    hasFirstFrame: dataPatch.inputAssets?.some(asset => asset.kind === 'image' && asset.role !== 'reference' && asset.role !== 'end_frame'),
    hasLastFrame: dataPatch.inputAssets?.some(asset => asset.kind === 'image' && asset.role === 'end_frame'),
    hasReferenceImages: dataPatch.inputAssets?.some(asset => asset.kind === 'image' && asset.role === 'reference'),
  });
  if (binding.clearModel) {
    dataPatch.model = undefined;
    dataPatch.providerId = undefined;
  } else {
    if (binding.model !== undefined) dataPatch.model = binding.model;
    if (binding.providerId !== undefined) dataPatch.providerId = binding.providerId;
    if (binding.reconciledParams) Object.assign(dataPatch, binding.reconciledParams);
  }
  if (nodeType === 'audio' && (binding.model || binding.providerId)) routing?.bind(nodeType, dataPatch, false);
  if (options.autoSelectVoice && nodeType === 'audio' &&
      canonicalizeAudioRequest(dataPatch.mode, dataPatch.audioTrackKind) === 'text-to-speech') {
    const { model } = await service.resolveModel(dataPatch.model, 'audio', dataPatch.providerId, options.signal, {
      mode: dataPatch.mode, audioTrackKind: dataPatch.audioTrackKind,
    });
    const voice = selectQuickVoice(model, dataPatch);
    if (voice && !dataPatch.voiceId && !dataPatch.speakerVoice) {
      Object.assign(dataPatch, { voiceId: voice, speakerVoice: voice, voiceSource: 'default' });
    }
  }
  return routing;
}

// Only a new, one-shot voiceover opts into using the first choice when the
// catalog has no default. Never replace an explicit ID or reconfirm an old take.
export function selectQuickVoice(model: ModelDescriptor, data: Partial<CanvasNodeData>): string | undefined {
  const state = speechVoiceState(model, data);
  if (state.needsConfirmation) return undefined;
  if (state.requested && state.blocked && state.voices.length) {
    throw new Error(`Unsupported voice "${state.requested}" for ${model.id}. Supported voices: ${state.voices.join(', ')}`);
  }
  return state.voice ?? (!state.requested ? resolveSpeechVoice(model, state.voices[0]) : undefined);
}

export function audioTrackForBinding(data: Record<string, unknown>): CanvasNodeData['audioTrackKind'] {
  const role = data.audioTrackKind;
  if (role === 'voiceover' || role === 'bgm' || role === 'sfx') return role;
  if (!data.mode && (data.dialogueText || data.voiceId || data.speakerVoice)) return 'voiceover';
}

export function modelUpdateModes(
  node: CanvasNode,
  patch: Pick<CanvasNodeData, 'model' | 'mode' | 'audioTrackKind'>,
) {
  const { mode, audioTrackKind, model } = patch;
  if (node.type === 'audio' && (mode || audioTrackKind || (model !== undefined && model !== node.data.model))) {
    return { mode: mode?.trim() || canonicalizeAudioRequest(undefined, audioTrackKind), audioTrackKind };
  }
  return { mode: mode ?? node.data.mode, audioTrackKind: audioTrackKind ?? node.data.audioTrackKind };
}

export type AudioModelSource = Partial<Pick<ProviderService, 'listModels'>>;

export async function prepareAudioModelUpdate(
  service: AudioModelSource,
  getCanvas: () => Promise<CanvasDocument>,
  nodeId: string,
  patch: Partial<CanvasNodeData>,
): Promise<{ canvasId?: string; models: ModelDescriptor[] }> {
  if (patch.model === undefined && patch.providerId === undefined && patch.activeTakeIndex === undefined) return { models: [] };
  const canvas = await getCanvas();
  const node = canvas.nodes.find(node => node.id === nodeId);
  const models = node?.type === 'audio' && service.listModels
    ? await service.listModels({ modality: 'audio', providerId: patch.providerId }).catch(() => [])
    : [];
  return { canvasId: canvas.id, models };
}

export function reconcileAudioNodeModelUpdate(
  current: Partial<CanvasNodeData>,
  patch: Partial<CanvasNodeData>,
  models: readonly ModelDescriptor[],
): void {
  const selected = patch.activeTakeIndex === undefined ? undefined
    : (patch.takeHistory ?? current.takeHistory)?.[patch.activeTakeIndex];
  const take = selected && (!selected.modelId || selected.modelId === (patch.model ?? current.model)) &&
    (!selected.providerId || selected.providerId === (patch.providerId ?? current.providerId)) ? selected : undefined;
  if (take && patch.model === current.model && !patch.providerId) patch.providerId = current.providerId;
  const role = take?.outputAssets?.[0]?.role;
  const requestedMode = canonicalizeAudioRequest(patch.mode, patch.audioTrackKind);
  const takeMode = role === 'voiceover' || role === 'bgm' || role === 'sfx' ? canonicalizeAudioRequest(undefined, role) : undefined;
  const voice = patch.voiceId ?? patch.speakerVoice ?? (requestedMode && takeMode && requestedMode !== takeMode ? undefined : take?.voiceId);
  if (typeof voice === 'string' || take) patch.voiceId = patch.speakerVoice = voice ?? '';
  const cleared = Object.hasOwn(patch, 'model') && patch.model === undefined;
  const modelChanged = patch.model !== undefined && patch.model !== current.model;
  const providerChanged = patch.providerId !== undefined && patch.providerId !== current.providerId;
  if (!cleared && !modelChanged && !providerChanged && !take && !requestedMode && voice === undefined) return;

  const id = resolveModelAlias(patch.model ?? current.model ?? '');
  const matches = models.filter(model => (!patch.providerId || model.providerId === patch.providerId) &&
    (model.id === id || model.aliases?.some(alias => alias.toLowerCase() === id.toLowerCase())));
  const target = matches.find(model => model.providerId === current.providerId) ?? matches[0] ??
    CURATED_MODELS.find(model => model.id === id && (!patch.providerId || model.providerId === patch.providerId));
  if (modelChanged && patch.providerId === undefined) {
    patch.providerId = target?.providerId ?? (id.startsWith('opendesign:') ? 'opendesign-account' : current.providerId);
  }
  let mode = requestedMode ?? takeMode;
  if (!mode && (modelChanged || providerChanged)) {
    const supported = target && ['text-to-music', 'text-to-sfx', 'text-to-speech']
      .filter(candidate => openDesignModelSupportsRequest(target, 'audio', { mode: candidate }));
    mode = canonicalizeAudioRequest(supported?.length === 1 ? supported[0] : inferModeFromModelId('audio', id));
  }
  if (mode) {
    patch.mode = mode;
    patch.audioTrackKind = mode === 'text-to-music' ? 'bgm' : mode === 'text-to-sfx' ? 'sfx' : 'voiceover';
  }
  Object.assign(patch, speechVoicePatch(current, patch, target));
}
