import { useCallback } from 'react';
import { modelReferenceLimit } from '../../../shared/gateway';
import type { StudioCreation } from './CreativeWorkspace';
import { creationModels } from './creationModels';
import { supportsScene } from './creativeStudios';
import { resolveStudioModelForHub, type MediaShowcaseHubId } from './mediaHubTargets';

export function useHubModelMatch(studio: StudioCreation | undefined, draftReferenceCount: number) {
  return useCallback((
    hubId: MediaShowcaseHubId,
    targetDestination = studio?.destination,
    referenceCount = draftReferenceCount,
  ): string | undefined => {
    const gateway = studio?.catalog.catalog;
    if (!gateway || !studio || !targetDestination) return undefined;
    const modality = targetDestination.scene.modality;
    if (modality !== 'image' && modality !== 'video') return undefined;
    const fitsReferenceCount = (model: (typeof gateway.models)[number]) => (
      modality !== 'image' || referenceCount < 2 || modelReferenceLimit(model) >= referenceCount
    );
    const compatible = creationModels(gateway, modality, undefined, targetDestination, referenceCount).compatible.filter(fitsReferenceCount);
    const fallbackPool = gateway.models.filter(model => (
      supportsScene(model, targetDestination.scene) && fitsReferenceCount(model)
    ));
    return resolveStudioModelForHub(hubId, compatible, gateway.status.providers, fallbackPool)?.id;
  }, [studio, draftReferenceCount]);
}
