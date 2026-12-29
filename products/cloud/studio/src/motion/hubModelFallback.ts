import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { ProviderState } from '../../../shared/gateway';
import type { AssetDraft } from './AssetComposer';
import type { StudioCreation } from './CreativeWorkspace';
import { creationModels, selectModelForHub } from './creationModels';
import { isFeatureScene, supportsScene, type StudioDestination, type StudioScene } from './creativeStudios';
import type { loadGateway } from './gatewayClient';
import { findMediaShowcaseHubTarget, type MediaShowcaseHubId } from './mediaHubTargets';
import { hubIdForModelSpec, type ModelHubId } from './modelHubMeta';

type LoadedGateway = Awaited<ReturnType<typeof loadGateway>>;

export type UnavailableHubModelResolution =
  | { kind: 'same-family'; requestedModel: string; resolvedModelId: string }
  | { kind: 'fallback-hub'; requestedModel: string; hubPreferred: `hub:${ModelHubId}`; usableModelIds: ReadonlySet<string> };

function isHostedNb3Pin(
  hubId: ModelHubId,
  providers: readonly ProviderState[],
): boolean {
  if (hubId !== 'nano-banana-3') return false;
  const odEnvProvider = providers.find(
    provider => provider.id === 'opendesign' && provider.credentialSource === 'environment',
  );
  return odEnvProvider?.mediaEntitlement !== undefined;
}

function isCatalogConfirmed(catalog: LoadedGateway | undefined, settled: boolean | undefined): catalog is LoadedGateway {
  if (!catalog?.models.length) return false;
  if (settled === false) return false;
  return settled === true || !catalog.catalogRefreshing;
}

/**
 * Resolves an unavailable explicit Model Hub spec (from URL `?model=` or a stale non-target
 * Studio draft) once the live catalog has settled.
 *
 * - Keeps exact catalog matches, arbitrary non-hub models, historical asset targets, feature
 *   scenes, and explicit hosted Nano Banana 3 variants untouched.
 * - Prefers another runnable live model from the same hub family (e.g. a date-suffix mismatch).
 * - Otherwise falls back to `preferredModel = hub:<id>` when the scene has a usable fallback model.
 */
export function resolveUnavailableHubModel(options: {
  routeModel: string | null | undefined;
  draftModel: string | undefined;
  draftTarget: AssetDraft['target'];
  destination: StudioDestination;
  catalog: LoadedGateway | undefined;
  catalogSettled?: boolean;
  guestPreview?: boolean;
  referenceCount: number;
}): UnavailableHubModelResolution | null {
  const {
    routeModel,
    draftModel,
    draftTarget,
    destination,
    catalog,
    catalogSettled,
    guestPreview,
    referenceCount,
  } = options;
  if (draftTarget || isFeatureScene(destination.scene)) return null;
  if (!isCatalogConfirmed(catalog, catalogSettled)) return null;

  const requestedModel = routeModel ?? draftModel;
  if (!requestedModel || requestedModel.startsWith('hub:')) return null;
  if (catalog.models.some(model => model.id === requestedModel)) return null;

  const requestedHub = hubIdForModelSpec(requestedModel);
  if (!requestedHub) return null;
  const hubTarget = findMediaShowcaseHubTarget(requestedHub);
  if (!hubTarget || hubTarget.modality !== destination.scene.modality) return null;
  if (isHostedNb3Pin(requestedHub, catalog.status.providers)) return null;

  const hubPreferred: `hub:${ModelHubId}` = `hub:${requestedHub}`;
  const fallbackResolution = creationModels(
    catalog,
    destination.scene.modality,
    undefined,
    destination,
    referenceCount,
    hubPreferred,
  );
  const familyPool = fallbackResolution.available.length
    ? fallbackResolution.available
    : guestPreview
      ? fallbackResolution.compatible
      : [];
  const sameFamilyModel = selectModelForHub(
    requestedHub,
    familyPool,
    destination.scene,
    catalog.status.providers,
  );
  const hasUsableFallback = Boolean(
    sameFamilyModel || fallbackResolution.selected || (guestPreview && fallbackResolution.preferred),
  );
  if (!hasUsableFallback) return null;

  if (sameFamilyModel) {
    return {
      kind: 'same-family',
      requestedModel,
      resolvedModelId: sameFamilyModel.id,
    };
  }
  return {
    kind: 'fallback-hub',
    requestedModel,
    hubPreferred,
    usableModelIds: new Set(familyPool.map(model => model.id)),
  };
}

export function resolveCommunityRemixModelSelection(options: {
  isCloudNb3Hub: boolean;
  sourceHubId: MediaShowcaseHubId | null;
  matchedModelId: string | undefined;
  sameScene: boolean;
  targetScene: StudioScene;
  studio: StudioCreation;
  draft: AssetDraft;
}): {
  nextModelId: string | undefined;
  nextPreferredModel: string | undefined;
  clearUnavailablePinnedModel: boolean;
} {
  const { isCloudNb3Hub, sourceHubId, matchedModelId, sameScene, targetScene, studio, draft } = options;
  const catalog = studio.catalog.catalog;
  const catalogConfirmed = isCatalogConfirmed(catalog, studio.catalog.settled);
  const catalogModels = catalog?.models;
  const currentPinned = studio.destination.model
    ? catalogModels?.find(model => model.id === studio.destination.model)
    : undefined;
  const draftModelValid = !catalogConfirmed || Boolean(catalogModels?.some(model => model.id === draft.model));
  const concreteDraftModel = draft.model && !draft.model.startsWith('hub:') && draftModelValid
    ? draft.model
    : undefined;
  const unavailablePinnedHub = studio.destination.model && catalogConfirmed && !currentPinned
    ? hubIdForModelSpec(studio.destination.model)
    : undefined;
  const clearUnavailablePinnedModel = Boolean(
    unavailablePinnedHub && catalog && !isHostedNb3Pin(unavailablePinnedHub, catalog.status.providers),
  );
  const nextModelId = isCloudNb3Hub
    ? undefined
    : matchedModelId ?? (
      sameScene
        ? concreteDraftModel
        : currentPinned && supportsScene(currentPinned, targetScene)
          ? currentPinned.id
          : undefined
    );
  const nextPreferredModel = isCloudNb3Hub
    ? `hub:${sourceHubId}`
    : nextModelId ?? (clearUnavailablePinnedModel && sourceHubId
      ? `hub:${sourceHubId}`
      : (sameScene ? draft.preferredModel : undefined));
  return { nextModelId, nextPreferredModel, clearUnavailablePinnedModel };
}

/**
 * Heals unavailable Model Hub URL pins and stale drafts once the catalog has settled,
 * yielding to any active or just-consumed Explore banner arrival in the same render.
 */
export function useUnavailableHubModelFallback(options: {
  active: boolean;
  studio: StudioCreation | undefined;
  draft: AssetDraft;
  setDraft: Dispatch<SetStateAction<AssetDraft>>;
  pendingBannerHubRef: MutableRefObject<MediaShowcaseHubId | null>;
  bannerArrivalHandledRef: MutableRefObject<boolean>;
}): void {
  const { active, studio, draft, setDraft, pendingBannerHubRef, bannerArrivalHandledRef } = options;
  const lastResolvedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (bannerArrivalHandledRef.current) {
      bannerArrivalHandledRef.current = false;
      return;
    }
    if (!active || !studio) return;

    const loadedCatalog = studio.catalog.catalog;
    const requestedModel = studio.destination.model ?? draft.model;
    if (!requestedModel || requestedModel.startsWith('hub:')) {
      lastResolvedKeyRef.current = null;
      return;
    }
    if (loadedCatalog?.models.some(model => model.id === requestedModel)) {
      lastResolvedKeyRef.current = null;
      return;
    }

    const pendingBannerHub = !studio.destination.model ? pendingBannerHubRef.current : null;
    const resolution = resolveUnavailableHubModel({
      routeModel: studio.destination.model,
      draftModel: draft.model,
      draftTarget: draft.target,
      destination: studio.destination,
      catalog: loadedCatalog,
      catalogSettled: studio.catalog.settled,
      guestPreview: studio.guestPreview,
      referenceCount: draft.references.length,
    });
    if (!resolution || !loadedCatalog) return;

    const keySuffix = !pendingBannerHub && resolution.kind === 'same-family'
      ? resolution.resolvedModelId
      : 'fallback';
    const resolutionKey = `${studio.draftKey ?? studio.destination.scene.id}:${resolution.requestedModel}:${keySuffix}`;

    if (!pendingBannerHub && resolution.kind === 'same-family') {
      if (draft.model !== resolution.resolvedModelId || draft.preferredModel !== undefined) {
        setDraft(current => {
          const modelChanged = current.model !== resolution.resolvedModelId;
          return {
            ...current,
            model: resolution.resolvedModelId,
            preferredModel: undefined,
            parameters: modelChanged ? undefined : current.parameters,
            chosenParameterKeys: modelChanged ? undefined : current.chosenParameterKeys,
          };
        });
      }
      if (studio.destination.model === resolution.requestedModel && lastResolvedKeyRef.current !== resolutionKey) {
        lastResolvedKeyRef.current = resolutionKey;
        studio.chooseModel(resolution.resolvedModelId, true);
      }
      return;
    }

    const targetPreferred: `hub:${ModelHubId}` = pendingBannerHub
      ? `hub:${pendingBannerHub}`
      : resolution.kind === 'fallback-hub'
        ? resolution.hubPreferred
        : `hub:${hubIdForModelSpec(resolution.requestedModel)!}`;
    const isDraftModelUsable = (modelId: string | undefined): boolean => {
      if (!modelId) return false;
      if (resolution.kind === 'fallback-hub') return resolution.usableModelIds.has(modelId);
      return loadedCatalog.models.some(model => model.id === modelId);
    };
    const draftModelUnusable = Boolean(draft.model && !isDraftModelUsable(draft.model));
    const draftNeedsParameterReset = Boolean(draft.parameters && !isDraftModelUsable(draft.model));
    if (draftModelUnusable || draftNeedsParameterReset || draft.preferredModel !== targetPreferred) {
      setDraft(current => {
        const shouldClearDraftModel = Boolean(current.model && !isDraftModelUsable(current.model));
        const shouldClearParameters = Boolean(current.parameters && !isDraftModelUsable(current.model));
        return {
          ...current,
          model: shouldClearDraftModel ? undefined : current.model,
          preferredModel: targetPreferred,
          parameters: shouldClearParameters ? undefined : current.parameters,
          chosenParameterKeys: shouldClearParameters ? undefined : current.chosenParameterKeys,
        };
      });
    }
    if (studio.destination.model === resolution.requestedModel && lastResolvedKeyRef.current !== resolutionKey) {
      lastResolvedKeyRef.current = resolutionKey;
      studio.chooseModel(null, true);
    }
  }, [
    active,
    studio,
    draft.target,
    draft.model,
    draft.parameters,
    draft.preferredModel,
    draft.references.length,
    setDraft,
    pendingBannerHubRef,
    bannerArrivalHandledRef,
  ]);
}
