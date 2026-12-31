import { activeSignupGrant, defaultSignupGrantImageModel, signupGrantImageModel, signupGrantSupportsImage, type SignupGrantOffer, type SignupGrantUsage } from '../../../shared/signup-grant';
import { capabilitySupportsModel, findCapability, type CapabilityDefinition } from '../../../shared/capability-registry';
import { hasFreeWalletMediaAccess, requiresImageSignupGrant, isModelRunnableOnProvider, modelReferenceLimit, type Modality, type Model, type ProviderState } from '../../../shared/gateway';
import { modelCapabilities } from '../../../shared/model-capabilities';
import { imageFeatures } from '../../../shared/image-features';
import { videoFeatures } from '../../../shared/video-features';
import { isFeatureScene, sceneFeature, sceneVideoFeature, supportsScene, type StudioDestination, type StudioScene } from './creativeStudios';
import type { loadGateway } from './gatewayClient';
import { generationAccountPrompt, isOpenDesignProvider, isUnifiedCloudGateway, modelFamilyLabel, providerRank, providerReady, studioModelRank, withOpenDesignModels } from './imageMenuModels';
import { hubIdForModelSpec, isModelHubId, matchesModelHubText, prefersModelHubText, type ModelHubId } from './modelHubMeta';

/**
 * Picks the highest-priority live backend model matching a ModelHub for an optional scene.
 * Strictly reads from `models` returned by the gateway — returns `undefined` when no matching
 * model is present so callers never force-select an unavailable model.
 */
export function selectModelForHub(
  hubId: string,
  models: readonly Model[],
  scene?: StudioScene,
  providers: readonly ProviderState[] = [],
): Model | undefined {
  if (!isModelHubId(hubId) || !models.length) return undefined;
  const availableProviders = new Set(
    providers
      .filter(item => item.available && (item.mediaEntitlement !== 'not-included' || hasFreeWalletMediaAccess(item)))
      .map(item => item.id),
  );
  const matches = models.filter(model =>
    (!scene || supportsScene(model, scene))
    && matchesModelHubText(hubId, [model.id, model.modelId, model.label]),
  );
  if (!matches.length) return undefined;
  return [...matches].sort((a, b) =>
    (hubId === 'nano-banana-3'
      ? Number(isModelRunnableOnProvider(b, providers)) - Number(isModelRunnableOnProvider(a, providers))
      : 0)
    || Number(prefersModelHubText(hubId, [b.id, b.modelId, b.label])) - Number(prefersModelHubText(hubId, [a.id, a.modelId, a.label]))
    || Number(availableProviders.has(b.provider)) - Number(availableProviders.has(a.provider))
    || Number(isOpenDesignProvider(b.provider)) - Number(isOpenDesignProvider(a.provider))
    || providerRank(a.provider) - providerRank(b.provider)
    || studioModelRank(a) - studioModelRank(b)
    || modelFamilyLabel(a).localeCompare(modelFamilyLabel(b)),
  )[0];
}

/** Whether a signed-out or locked local catalog will synthesize an OpenDesign preview model for `hubId`. */
export function hasOpenDesignPreviewForHub(
  hubId: string,
  catalog: Awaited<ReturnType<typeof loadGateway>> | undefined,
  scene?: StudioScene,
): boolean {
  if (!catalog || catalog.mode) return false;
  const providers = catalog.status.providers;
  const accountPrompt = generationAccountPrompt(providers);
  if (!accountPrompt && (providerReady(providers, 'opendesign') || providerReady(providers, 'account'))) return false;
  const previewModels = withOpenDesignModels(catalog.models, providers, accountPrompt === 'upgrade');
  return Boolean(selectModelForHub(hubId, previewModels, scene, providers));
}

export function findPreferredTemplateModel(
  models: readonly Model[],
  templateModelSpec?: string,
  scene?: StudioScene,
  providers: readonly ProviderState[] = [],
): Model | undefined {
  if (!templateModelSpec || !models.length) return undefined;
  if (templateModelSpec.startsWith('hub:')) {
    return selectModelForHub(templateModelSpec.slice(4), models, scene, providers);
  }
  const exact = models.find(model => model.id === templateModelSpec);
  if (exact) return exact;
  const matches = models.filter(model => model.modelId === templateModelSpec);
  if (matches.length) {
    return matches.sort((a, b) =>
      Number(isModelRunnableOnProvider(b, providers)) - Number(isModelRunnableOnProvider(a, providers))
      || providerRank(a.provider) - providerRank(b.provider)
      || a.id.localeCompare(b.id),
    )[0];
  }
  const hubId: ModelHubId | undefined = hubIdForModelSpec(templateModelSpec);
  return hubId ? selectModelForHub(hubId, models, scene, providers) : undefined;
}

/**
 * Resolves eligible models for Studio scenes and ordinary Assets library generation.
 * Every scene matches models dynamically by modality and declared capabilities (`supportsScene`)
 * without static model-ID allowlists, so newly published OpenDesign models appear automatically.
 * With two or more image references, models that accept fewer drop out (e.g. Seedream 5.5 accepts 1).
 */
export function creationModels(
  gateway: Awaited<ReturnType<typeof loadGateway>> | undefined,
  modality: Modality,
  modelId?: string | null,
  destination?: StudioDestination,
  referenceCount = 0,
  templateModelId?: string,
  signupGrant?: SignupGrantUsage,
  guestGrant?: SignupGrantOffer,
  preferEndFrame = false,
) {
  const providers = gateway?.status.providers ?? [];
  const scene = destination?.scene;
  const feature = scene && sceneFeature(scene);
  const videoFeature = scene && sceneVideoFeature(scene);
  const activeCap = scene ? findCapability(feature ?? videoFeature ?? scene.id, gateway?.capabilities) : undefined;
  const strictCapabilityFilter = Boolean(activeCap && (activeCap.executor.kind === 'dedicated-model' || (scene && 'capabilityId' in scene)));
  const featureScene = isFeatureScene(scene);
  const mediaStudio = destination?.studio.id === 'design' || destination?.studio.id === 'cinema';
  const accountPrompt = mediaStudio ? generationAccountPrompt(providers) : undefined;
  // Every Studio scene follows the live gateway catalog without static model-ID allowlists; flagship rank orders display only.
  // Keep unconfigured third-party BYOK presets out of Studio pickers unless that provider is ready or explicitly pinned.
  const previewLocalSetup = scene && !gateway?.mode && !(featureScene && isUnifiedCloudGateway(providers));
  const catalogModels = gateway && (previewLocalSetup ? withOpenDesignModels(gateway.models, providers, accountPrompt === 'upgrade') : gateway.models);
  const listed = (catalogModels ?? []).filter(model => model.modality === modality
    && (!scene || isOpenDesignProvider(model.provider) || (model.provider === 'codex' && model.modelId === 'image-generation') || providerReady(providers, model.provider) || model.id === modelId)
    && (!scene || supportsScene(model, scene))
    && (!strictCapabilityFilter || !activeCap || capabilitySupportsModel(activeCap, model))
    && (!featureScene || isOpenDesignProvider(model.provider)))
    .sort((a, b) => providerRank(a.provider) - providerRank(b.provider)
      || (scene ? studioModelRank(a) - studioModelRank(b) || modelFamilyLabel(a).localeCompare(modelFamilyLabel(b)) : 0));
  // When nothing takes every reference, keep the list so the page can explain the limit instead of offering setup.
  const fitting = referenceCount >= 2 && modality === 'image' ? listed.filter(model => modelReferenceLimit(model) >= referenceCount) : listed;
  // Keep the chosen hub model visible when attached references exceed its limits; the composer
  // validates the references rather than switching a restored draft to another model.
  const compatible = fitting.length && templateModelId !== 'hub:nano-banana-3' ? fitting : listed;
  const grant = scene?.id === 'text-to-image' ? activeSignupGrant(signupGrant) : undefined;
  const hosted = providers.find(provider => provider.id === 'opendesign' && provider.credentialSource === 'environment'
    && provider.mediaEntitlement !== undefined);
  // Older status responses have no scoped model list. Only then may the active
  // account grant supplement a live catalog with no ordinary access.
  const legacyGrant = hosted && !hosted.entitledModelIds && !hosted.signupGrantOnlyModelIds
    && hosted.signupGrantState === undefined && hosted.mediaEntitlement === 'not-included';
  const liveGrantModels = compatible.filter(model => model.provider === 'opendesign' && model.source === 'live'
    && signupGrantImageModel(grant, model.modelId)
    && (isModelRunnableOnProvider(model, providers) || (legacyGrant && !model.imageAccess)));
  const usesLiveOpenDesignCatalog = Boolean(grant) || gateway?.mode === 'opendesign';
  const available = compatible.filter(model => {
    if (liveGrantModels.includes(model)) return true;
    if (usesLiveOpenDesignCatalog && model.provider === 'opendesign' && model.source !== 'live') return false;
    return isModelRunnableOnProvider(model, providers);
  });

  // Older hosted links carry the desktop account prefix through sign-in.
  // Keep the exact variant and use the same eligibility checks as the picker.
  const hostedId = usesLiveOpenDesignCatalog && modelId?.startsWith('account:')
    ? 'opendesign:' + modelId.slice('account:'.length) : undefined;
  const pinned = modelId ? compatible.find(model => model.id === modelId) ?? compatible.find(model => {
    if (!hostedId || model.id !== hostedId || model.provider !== 'opendesign') return false;
    if (!providers.length && model.source === 'builtin') return true;
    return scene?.id === 'text-to-image' && model.source === 'live' && available.includes(model);
  }) : undefined;
  const capRecommended = activeCap && (activeCap.executor.kind === 'prompt-preset' || activeCap.executor.kind === 'dedicated-model')
    ? activeCap.executor.recommendedModel
    : undefined;
  const recommendedId = capRecommended ?? (feature ? imageFeatures[feature].recommended : videoFeature ? videoFeatures[videoFeature].recommended : undefined);
  const recommended = (models: typeof listed) => recommendedId ? models.find(model => model.modelId === recommendedId) : undefined;
  const accountPreviews = accountPrompt ? compatible.filter(model => model.provider === 'account') : [];
  const liveIds = new Set(gateway?.models.map(model => model.id));
  const templateMatch = (models: Model[], allowPreviewPlaceholders = false) => templateModelId
    ? findPreferredTemplateModel(
      allowPreviewPlaceholders ? models : models.filter(model => liveIds.has(model.id)),
      templateModelId,
      scene,
      providers,
    )
    : undefined;
  const nb3Hub = templateModelId === 'hub:nano-banana-3';

  const grantDefault = defaultSignupGrantImageModel(grant ?? guestGrant);
  const grantPreferred = grantDefault && (guestGrant ? compatible : liveGrantModels).find(model =>
    model.provider === 'opendesign' && (model.modelId === grantDefault.modelId || model.modelId === grantDefault.publicModelId));
  const allowScenePlaceholders = Boolean(previewLocalSetup && !providerReady(providers, 'opendesign') && !providerReady(providers, 'account'));
  // Only ordinary included workspaces retain the composer's explicit fallback
  // notice. A scoped grant or unknown access must stay in the requested family.
  const grantHub = nb3Hub && grant?.models.some(rule => rule.requestKind === 'image_generations'
    && matchesModelHubText('nano-banana-3', [rule.modelId, rule.publicModelId]));
  const grantChoices = nb3Hub ? available.filter(model => liveGrantModels.includes(model)
    || (model.provider === 'opendesign' && hosted && requiresImageSignupGrant(model, hosted))) : [];
  const hubGrantModel = nb3Hub && grantPreferred && matchesModelHubText('nano-banana-3', [grantPreferred.modelId])
    ? grantPreferred : nb3Hub ? templateMatch(grantChoices) : undefined;
  const strictHub = nb3Hub && (hosted?.mediaEntitlement !== 'included' || grantHub || hubGrantModel);
  const defaultModel = strictHub ? hubGrantModel ?? (grantHub ? undefined : templateMatch(available) ?? templateMatch(compatible))
    : templateMatch(available) ?? grantPreferred ?? recommended(available)
      ?? available.find(model => model.id === gateway?.status.routes[modality]) ?? available[0]
      ?? templateMatch(accountPreviews, true) ?? recommended(accountPreviews) ?? accountPreviews[0]
      ?? (scene ? templateMatch(compatible) ?? templateMatch(compatible, allowScenePlaceholders) ?? recommended(compatible) ?? compatible[0] : undefined);
  // The home frame tool needs two slots. Keep the provider, explicit picks and template routes intact.
  const automatic = preferEndFrame && scene?.id === 'image-to-video' && !templateModelId && defaultModel
    && !modelCapabilities(defaultModel).video.lastFrame && (activeCap?.input.maxReferences ?? Infinity) >= 2
    ? (providers.length ? available : compatible).find(model =>
        model.provider === defaultModel.provider && modelCapabilities(model).video.lastFrame) ?? defaultModel
    : defaultModel;
  const staleCloudPreviewPin = Boolean(
    modelId
    && !pinned
    && usesLiveOpenDesignCatalog
    && modelId.startsWith('opendesign:')
    && hubIdForModelSpec(modelId) !== 'nano-banana-3'
    && !compatible.some(model => model.id === modelId)
    && automatic,
  );
  const preferred = pinned ?? (modelId && !featureScene && !staleCloudPreviewPin ? undefined : automatic);
  const selected = available.find(model => model.id === preferred?.id);
  const choices = scene ? compatible : available;
  // Funding is a model property even if attaching a reference filtered out its text-only offer.
  const image = preferred?.provider === 'opendesign' && preferred.source === 'live' && preferred.modality === 'image' ? preferred : undefined;
  const grantOnly = Boolean(image && (image.imageAccess === 'grant' || (hosted && requiresImageSignupGrant(image, hosted))));
  const rule = image && signupGrantImageModel(grant, image.modelId);
  const grantLimit = rule?.imageToImage ? (signupGrantSupportsImage(rule, 1) ? 1 : 0) : grantOnly ? 0 : Infinity;
  return { available, selected, choices, compatible, preferred, automatic, accountPrompt, grantOnly, grantLimit };
}

/**
 * Maximum number of reference images the user can attach in a Studio scene.
 * Feature scenes (e.g. Image blend, 2 to 5 references) cap attachments to the best available
 * (or compatible) model's limit clamped by the feature/capability rule — even before provider setup.
 */
export function attachableReferenceLimit(
  resolved: ReturnType<typeof creationModels>,
  scene?: StudioScene,
  capabilities?: readonly CapabilityDefinition[],
): number {
  const feature = scene && sceneFeature(scene);
  const videoFeature = scene && sceneVideoFeature(scene);
  const activeCap = scene ? findCapability(feature ?? videoFeature ?? scene.id, capabilities) : undefined;
  const featureMax = feature ? imageFeatures[feature].maxReferences : undefined;
  const capMax = scene?.id === 'text-to-video' ? undefined : activeCap?.input.maxReferences;
  const ceiling = Math.min(
    resolved.grantLimit, featureMax ?? Infinity,
    capMax ?? Infinity,
  );
  if (isFeatureScene(scene)) {
    const pool = resolved.available.length ? resolved.available : resolved.compatible;
    if (!pool.length) return Number.isFinite(ceiling) ? ceiling : 1;
    const best = pool.reduce((max, model) => Math.max(max, modelReferenceLimit(model)), 0);
    return Math.min(best, ceiling);
  }
  const activeModel = resolved.selected ?? resolved.preferred;
  const limit = activeModel ? modelReferenceLimit(activeModel) : 1;
  return Math.min(limit, ceiling);
}
