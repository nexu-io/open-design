import type { CapabilityDefinition } from '../../../shared/capability-registry';
import type { Modality } from '../../../shared/gateway';
import type { ImageFeatureId } from '../../../shared/image-features';
import type { VideoFeatureId } from '../../../shared/video-features';
import {
  capabilityScene,
  creativeStudios,
  findLandingScene,
  findMediaStudio,
  studioScenes,
  type CreativeStudio,
  type MediaStudio,
  type StudioScene,
  type TechniqueStudio,
} from '../../../shared/studio-catalog';

export { capabilityScene, creativeStudios, studioScenes, type StudioScene };
export const motionStudio = creativeStudios.find(studio => studio.surface === 'editor')!;
type GeneratingStudio = MediaStudio | TechniqueStudio;
/** home: the Sound Studio home (banner and templates) rather than its generation page. */
export type StudioDestination = { studio: GeneratingStudio; scene: StudioScene; model: string | null; landing?: true; home?: true; mediaTab?: true; workspaceRail?: true };
export const mediaLabels: Record<Modality, string> = { image: 'Image', video: 'Video', audio: 'Audio' };

export const studioComingSoon = (studio: CreativeStudio | undefined) => Boolean(studio && 'navBadge' in studio && studio.navBadge === 'Coming soon');

export const primaryStudioBadge = (studio: CreativeStudio) =>
  'navBadge' in studio && studio.navBadge === 'Hot' ? 'HOT' : undefined;

/** A Skill brief keeps its own draft, including in the unified editor, so briefs from different studios never share a scene draft. */
export function studioDraftKey({ studio, scene, landing }: StudioDestination, skill?: string | null) {
  return [studio.id, scene.id, ...((studio.surface === 'techniques' || landing) && skill ? [skill] : [])].join('/');
}

/** Skills whose briefs can start a shot in the unified editor. */
export const isStudioTechnique = (skill: string | null | undefined) =>
  Boolean(skill && creativeStudios.some(studio => studio.surface === 'techniques' && studio.techniques.some(id => id === skill)));

export function scenesForStudio(studio: GeneratingStudio) {
  return studio.scenes.map(id => studioScenes.find(scene => scene.id === id)!);
}

export function studioDestination(
  studio: GeneratingStudio,
  sceneId?: string | null,
  model: string | null = null,
  capabilities?: readonly CapabilityDefinition[],
): StudioDestination {
  const scenes = scenesForStudio(studio);
  const direct = scenes.find(scene => scene.id === sceneId);
  const dynamic = !direct && sceneId && studio.surface === 'media' ? findLandingScene(sceneId, capabilities) : undefined;
  const resolved = direct ?? (dynamic && studio.surface === 'media' && dynamic.modality === studio.primaryModality ? dynamic : undefined) ?? scenes[0];
  return { studio, scene: resolved, model };
}

/** Studios with a separate home page, opened from the studio entry rather than the media menu. */
export const hasStudioHome = (studio: CreativeStudio) => studio.id === 'sound';

export function studioIconTone(studio: CreativeStudio): Modality {
  return studio.surface === 'editor' ? studio.modalities[0] : studioDestination(studio).scene.modality;
}

export function sceneDestination(scene: StudioScene, current?: StudioDestination | null, model: string | null = null): StudioDestination {
  const includes = (studio: GeneratingStudio) => (studio.scenes as readonly string[]).includes(scene.id);
  const studio = current?.studio.surface === 'media' && includes(current.studio) ? current.studio
    : creativeStudios.find((item): item is MediaStudio => item.surface === 'media' && includes(item))
    ?? findMediaStudio(scene.modality === 'video' ? 'cinema' : scene.modality === 'audio' ? 'sound' : 'design')!;
  return scene.entry === 'landing' ? { studio, scene, model, landing: true } : { studio, scene, model };
}

/** The unified top-tab editor for a scene: Image and Video open the create page, Audio opens the Audio tab. */
export function mediaEditorDestination(sceneOrId: StudioScene | StudioScene['id'], model: string | null = null): StudioDestination {
  const scene = typeof sceneOrId === 'string' ? studioScenes.find(item => item.id === sceneOrId)! : sceneOrId;
  return scene.modality === 'audio'
    ? { ...studioDestination(findMediaStudio('sound')!, scene.id, model), mediaTab: true as const }
    : sceneDestination(scene, null, model);
}

/** Both navigation surfaces keep the current scene and model when reselecting a generator. */
export function mediaNavDestination(kind: 'image' | 'video', current?: StudioDestination | null) {
  return current?.landing && current.scene.modality === kind
    ? mediaEditorDestination(current.scene, current.model)
    : mediaEditorDestination(kind === 'image' ? 'text-to-image' : 'text-to-video');
}

export const needsImage = (scene: StudioScene) => 'requiresImage' in scene && scene.requiresImage;
export const sceneFeature = (scene: StudioScene): ImageFeatureId | undefined => 'feature' in scene ? scene.feature : undefined;
export const sceneVideoFeature = (scene: StudioScene): VideoFeatureId | undefined => 'videoFeature' in scene ? scene.videoFeature : undefined;
export const isFeatureScene = (scene: StudioScene | undefined): boolean => Boolean(scene && (sceneFeature(scene) || sceneVideoFeature(scene)));
