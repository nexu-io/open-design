import { modelReferenceLimit, type Model, type Modality } from '../../../shared/gateway';
import { imageFeatureSupported } from '../../../shared/image-features';
import { videoFeatureCapable } from '../../../shared/video-features';
import {
  needsImage,
  sceneDestination,
  sceneFeature,
  sceneVideoFeature,
  scenesForStudio,
  studioScenes,
  type StudioDestination,
  type StudioScene,
} from './studioDestinations';

export function usesCreateVideoLayout({ studio, scene }: StudioDestination) {
  return studio.id === 'cinema' && (
    scene.id === 'text-to-video' || scene.id === 'video-camera-control' || scene.id === 'video-multi-shot'
  );
}

export {
  capabilityScene,
  creativeStudios,
  hasStudioHome,
  isFeatureScene,
  isStudioTechnique,
  mediaEditorDestination,
  mediaLabels,
  motionStudio,
  needsImage,
  sceneDestination,
  sceneFeature,
  sceneVideoFeature,
  scenesForStudio,
  studioComingSoon,
  studioDestination,
  studioDraftKey,
  studioIconTone,
  studioScenes,
  type StudioDestination,
  type StudioScene,
} from './studioDestinations';

/**
 * Scene eligibility check: image features require OpenDesign capabilities (matching ModelOverview),
 * while video features stay provider-agnostic here so Workflows retain BYOK video models (Studio scopes via creationModels).
 */
export function supportsScene(model: Model, scene: StudioScene) {
  if (model.modality !== scene.modality) return false;
  const feature = sceneFeature(scene);
  if (feature && !imageFeatureSupported(feature, model)) return false;
  const videoFeature = sceneVideoFeature(scene);
  if (videoFeature && !videoFeatureCapable(videoFeature, model)) return false;
  if ('modelMode' in scene && model.mode !== scene.modelMode) return false;
  // Reference-only endpoints need an input that a prompt-only scene cannot supply.
  return needsImage(scene) ? modelReferenceLimit(model) > 0 : !/^(image|video)-to-/.test(model.mode);
}

export function modelsForScenes(
  catalog: { models: readonly Model[]; status: { providers: readonly { id: string; available: boolean }[] } } | undefined,
  modality: Modality,
  scenes: readonly StudioScene[] = studioScenes.filter(scene => scene.modality === modality),
): Model[] {
  if (!catalog) return [];
  const available = new Set(catalog.status.providers.filter(provider => provider.available).map(provider => provider.id));
  return catalog.models
    .filter(model => model.modality === modality && scenes.some(scene => supportsScene(model, scene)))
    .sort((a, b) => Number(available.has(b.provider)) - Number(available.has(a.provider)));
}

export function modelDestination(model: Model, current?: StudioDestination | null): StudioDestination {
  if (current && supportsScene(model, current.scene)) return { ...current, model: model.id };
  const compatible = (scene: StudioScene) => supportsScene(model, scene);
  const scene = (current && scenesForStudio(current.studio).find(compatible)) ?? studioScenes.find(compatible);
  if (!scene) throw new Error('Model has no supported scene');
  return sceneDestination(scene, current, model.id);
}
