import { isCloudWebMode } from './entitlementModalBus';
import { generationOptions } from '../../../shared/generation-options';
import { hasFreeWalletMediaAccess, isModelRunnableOnProvider, requiresImageSignupGrant, type Model, type ProviderState } from '../../../shared/gateway';
import { studioProviders } from './studioProviders';
import { openDesignImageReferenceCap, openDesignModelLabel, openDesignModels } from '../../../shared/opendesign-models';
import { openDesignVideoModels, videoModelBadge, videoModelLabel } from '../../../shared/video-features';
import { supportsScene, studioScenes, type StudioScene } from './creativeStudios';

export const imageScene = studioScenes.find(scene => scene.id === 'text-to-image')!;
export const editImageScene = studioScenes.find(scene => scene.id === 'image-edit')!;

const flagshipFamilies = [
  /^gpt-image-2[.-]6(?:-|$)/,
  /^seedream-5[.-]5$/,
  /^nano-banana-2[.-]1$/,
  /^nano-banana-2(?:[.-]0)?$/,
  /^gpt-image-2(?:[.-]0)?$/,
  /^seedream-5[.-]0-pro$/,
  /^seedream-5[.-]0-flash$/,
  /^seedream-5[.-]0$/,
  /^nano-banana-2-lite$/,
];
const flagshipLabels = ['GPT Image 2.6', 'Seedream 5.5', 'Nano Banana 2.1', 'Nano Banana 2', 'GPT Image 2', 'Seedream 5.0 Pro', 'Seedream 5.0 Flash', 'Seedream 5.0', 'Nano Banana 2 Lite'];
const normalize = (name: string) => name.trim().toLowerCase().replace(/\s+/g, '-');
function modelName(model: Model) {
  const parts = model.modelId.split('/');
  return normalize(parts.find(part => flagshipFamilies.some(family => family.test(normalize(part)))) ?? model.label);
}
function familyIndex(model: Model) {
  if (model.modality !== 'image') return flagshipFamilies.length;
  const index = flagshipFamilies.findIndex(family => family.test(modelName(model)));
  return index < 0 ? flagshipFamilies.length : index;
}
export function imageModelLabel(model: Model) {
  const family = familyIndex(model);
  const label = flagshipLabels[family];
  if (!label) return model.label;
  if (family !== 0) return label;
  const variant = modelName(model).match(/(?:-|\.)6-(.+)$/)?.[1];
  return variant ? label + ' ' + variant.split('-').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(' ') : label;
}
export function imageModelBadge(model: Model) {
  if (model.modality === 'video') return videoModelBadge(model);
  return ['New', 'New', 'Popular', 'Popular', 'Popular'][familyIndex(model)];
}
export function isOpenDesignProvider(providerId: string) {
  return providerId === 'account' || providerId === 'opendesign';
}
export function isUnifiedCloudGateway(providers: readonly ProviderState[] | undefined): boolean {
  return Boolean(
    providers?.length
    && providers.every(provider => provider.id === 'opendesign' && provider.credentialSource === 'environment'),
  );
}
export function hasIncludedMediaAccess(providers: readonly ProviderState[] | undefined): boolean {
  return Boolean(providers?.some(provider => provider.id === 'opendesign' && provider.credentialSource === 'environment'
    && provider.available && (provider.mediaEntitlement === 'included' || hasFreeWalletMediaAccess(provider))));
}
export function needsUnifiedCloudMediaUpgrade(providers: readonly ProviderState[] | undefined): boolean {
  const provider = providers?.[0];
  return isUnifiedCloudGateway(providers) && provider?.available === false && provider.mediaEntitlement === 'not-included';
}
export function providerDisplayName(providerId: string, providers: ProviderState[] = []) {
  return providers.find(provider => provider.id === providerId)?.label ?? studioProviders().find(provider => provider.id === providerId)?.label ?? providerId;
}

/** OpenDesign account first on Web Cloud, OpenDesign Cloud (API key) first in local/BYOK mode.
 * CreationModelPicker lifts a ready OpenDesign route ahead of an unready one while keeping OpenDesign first. */
const desktopOpenDesignOrder = ['opendesign', 'account'];
const cloudOpenDesignOrder = ['account', 'opendesign'];
export function providerRank(providerId: string) {
  const openDesignOrder = isCloudWebMode() ? cloudOpenDesignOrder : desktopOpenDesignOrder;
  const openDesign = openDesignOrder.indexOf(providerId);
  if (openDesign >= 0) return openDesign;
  const providerRegistry = studioProviders();
  const index = providerRegistry.findIndex(provider => provider.id === providerId);
  return openDesignOrder.length + (index < 0 ? providerRegistry.length : index);
}
export const providerReady = (providers: ProviderState[], providerId: string) => providers.some(provider => provider.id === providerId && provider.available);

export function generationAccountPrompt(providers: ProviderState[]): 'sign-in' | 'upgrade' | undefined {
  const account = providers.find(provider => provider.id === 'account');
  if (!account) return;
  if (account.available) return account.mediaEntitlement === 'not-included' ? 'upgrade' : undefined;
  const cloud = providers.find(provider => provider.id === 'opendesign');
  if (cloud && !cloud.configured && !cloud.available) return 'sign-in';
}

/** The same model served by several providers is one choice; providers are picked after the model. */
export type ModelFamily = { key: string; label: string; variants: Model[]; representative: Model; ready: boolean };
export const modelFamilyLabel = (model: Model) => {
  const label = model.label.trim();
  const knownFromLabel = label ? openDesignModelLabel(label) : undefined;
  if (knownFromLabel) return knownFromLabel;
  if (isOpenDesignProvider(model.provider)) {
    if (label && label !== model.modelId.trim()) return label;
    const known = openDesignModelLabel(model.modelId);
    if (known) return known;
  }
  const knownFromId = openDesignModelLabel(model.modelId);
  if (knownFromId && (!label || label === model.modelId.trim())) return knownFromId;
  return model.modality === 'image' ? imageModelLabel(model) : model.modality === 'video' ? videoModelLabel(model) : model.label;
};
export const modelFamilyKey = (model: Model) => model.modality + ':' + normalize(
  model.modality === 'image' && familyIndex(model) < flagshipFamilies.length
    ? imageModelLabel(model)
    : modelFamilyLabel(model),
);

/** Preset OpenDesign image models highlighted as free-available after sign-in. */
export function isFreeAfterSignInImageModel(model: Pick<Model, 'modality' | 'provider' | 'modelId' | 'label'>): boolean {
  if (model.modality !== 'image' || !isOpenDesignProvider(model.provider)) return false;
  const id = normalize(model.modelId);
  if (id === 'gpt-image-2.6-flare' || id === 'seedream-5.0-flash') return true;
  const label = modelFamilyLabel(model as Model);
  return /gpt image 2\.6 flare/i.test(label) || /seedream 5\.0 flash/i.test(label);
}

export type ImageModelTier = 'free' | 'plus' | 'pro';

/** Entitlement tier for OpenDesign image models: free trial models, Plus-covered models, and Pro-only models. */
export function openDesignImageModelTier(model: Pick<Model, 'modality' | 'provider' | 'modelId' | 'label'>): ImageModelTier | null {
  if (model.modality !== 'image' || !isOpenDesignProvider(model.provider)) return null;
  if (isFreeAfterSignInImageModel(model)) return 'free';
  const id = normalize(model.modelId);
  if (id === 'seedream-5.5') return 'pro';
  const label = modelFamilyLabel(model as Model);
  if (/seedream 5\.5/i.test(label)) return 'pro';
  return 'plus';
}

/** Choose a provider variant: keep the current provider when it is ready, otherwise the first ready one in provider order. */
export function preferredVariant(variants: Model[], providers: ProviderState[], providerId?: string) {
  const ready = (model: Model) => providerReady(providers, model.provider);
  return variants.find(model => model.provider === providerId && ready(model)) ?? variants.find(ready)
    ?? variants.find(model => model.provider === providerId) ?? variants[0];
}

export function modelFamilies(models: Model[], providers: ProviderState[]): ModelFamily[] {
  const groups = new Map<string, Model[]>();
  for (const model of [...models].sort((a, b) => providerRank(a.provider) - providerRank(b.provider))) {
    const key = modelFamilyKey(model);
    groups.set(key, [...groups.get(key) ?? [], model]);
  }
  return [...groups].map(([key, variants]) => {
    const representative = preferredVariant(variants, providers);
    return { key, label: modelFamilyLabel(representative), variants, representative, ready: providerReady(providers, representative.provider) };
  }).sort((a, b) => Number(b.ready) - Number(a.ready)
    || familyIndex(a.representative) - familyIndex(b.representative)
    || Number(isOpenDesignProvider(b.representative.provider)) - Number(isOpenDesignProvider(a.representative.provider))
    || a.label.localeCompare(b.label));
}

/** Before the OpenDesign key or sign-in is set up its models still open and ask for setup; afterwards the live catalogue decides. */
export function withOpenDesignModels(models: Model[], providers: ProviderState[], previewLockedAccount = false): Model[] {
  const known = new Set(models.map(model => model.id));
  const missing = (['opendesign', 'account'] as const).filter(provider => !providerReady(providers, provider) || (previewLockedAccount && provider === 'account')).flatMap(provider =>
    openDesignModels.filter(model => model.placeholder !== false && !known.has(provider + ':' + model.modelId)).map((model): Model => {
      const placeholder: Model = { id: provider + ':' + model.modelId, provider, modelId: model.modelId, label: model.label, modality: model.modality, mode: model.mode, source: 'builtin' };
      // Image entries can edit and OpenDesign video entries accept a first frame, so reference-based scenes list them before setup too.
      const cap = model.modality === 'image' ? openDesignImageReferenceCap(model.modelId) : undefined;
      const video = model.modality === 'video' ? openDesignVideoModels.find(entry => entry.modelId === model.modelId) : undefined;
      if (cap) Object.assign(placeholder, { supportsImageReference: true, maxInputImages: cap });
      else if (model.modality === 'video') {
        Object.assign(placeholder, {
          maxInputImages: 1,
          ...(video ? {
            ...video.preview,
            nativeOptions: {
              ...video.preview?.nativeOptions,
              resolutions: {
                values: [...video.resolutions],
                default: video.resolutions.includes('720p') ? '720p' : video.resolutions[0],
              },
              ratios: {
                values: [...video.ratios],
                default: video.ratios[0] ?? '16:9',
              },
              durations: {
                default: video.durations.default,
                values: Array.from(
                  { length: video.durations.max - video.durations.min + 1 },
                  (_, index) => video.durations.min + index,
                ),
              },
            },
          } : {}),
        });
      }
      const options = generationOptions(placeholder);
      return options ? { ...placeholder, generationOptions: options } : placeholder;
    }));
  return [...models, ...missing];
}

/** Sort priority for flagship models in menus and Studio pickers (ordering only — never hides live gateway models). */
const menuOrder = [...openDesignModels.map(model => model.modelId), 'image-generation'];
export const menuRank = (model: Model) => menuOrder.indexOf(model.provider === 'codex' ? model.modelId : isOpenDesignProvider(model.provider) ? model.modelId : '');
export function studioModelRank(model: Model): number {
  if (model.modality === 'image') return familyIndex(model);
  const rank = menuRank(model);
  return rank >= 0 ? rank : menuOrder.length;
}
export function menuFamilies(models: Model[], providers: ProviderState[]) {
  const visible = models.filter(model =>
    isOpenDesignProvider(model.provider)
    || (model.provider === 'codex' && model.modelId === 'image-generation')
    || providerReady(providers, model.provider),
  );
  return modelFamilies(visible, providers)
    .sort((a, b) => studioModelRank(a.representative) - studioModelRank(b.representative)
      || Number(b.ready) - Number(a.ready)
      || Number(isOpenDesignProvider(b.representative.provider)) - Number(isOpenDesignProvider(a.representative.provider))
      || a.label.localeCompare(b.label));
}

export function generationMenuModels(models: Model[], providers: ProviderState[], scene: StudioScene) {
  const prompt = generationAccountPrompt(providers);
  const listed = withOpenDesignModels(models, providers, prompt === 'upgrade');
  const families = menuFamilies(listed.filter(model => supportsScene(model, scene)), providers);
  if (!prompt) return families;
  // A model shortcut has no explicit provider. Prefer a working route, then its account guide.
  return families.map(family => {
    const account = family.variants.find(model => model.provider === 'account');
    if (!account) return family;
    const ready = family.variants.find(model => isModelRunnableOnProvider(model, providers));
    return { ...family, representative: ready ?? account, ready: Boolean(ready) };
  });
}

export function isModelFreeEntitled(model: Model, providers: readonly ProviderState[]): boolean {
  if (!isModelRunnableOnProvider(model, providers)) return false;
  const provider = providers.find(item => item.id === model.provider);
  return provider?.mediaEntitlement === 'included' || Boolean(provider?.entitledModelIds?.includes(model.id));
}

// Scenario and timeline cannot pin grant funding. Only fall back to plan badges for legacy catalogs.
export function scopedImageAccess(model: Model, providers: readonly ProviderState[]): boolean | undefined {
  if (model.modality !== 'image' || model.provider !== 'opendesign' || model.source !== 'live') return undefined;
  const provider = providers.find(item => item.id === model.provider);
  if (provider?.mediaEntitlement !== 'included' && provider?.mediaEntitlement !== 'not-included') return undefined;
  if (provider.signupGrantOnlyModelIds === undefined && model.imageAccess === undefined
    && !provider.entitledModelIds?.includes(model.id)) return undefined;
  return isModelRunnableOnProvider(model, providers) && !requiresImageSignupGrant(model, provider);
}
