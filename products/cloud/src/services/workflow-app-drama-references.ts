import { visualSourceIndices } from '../../shared/drama-ad-visual.ts';
import {
  incompatibleDramaClip, supportsDramaImageReferences, supportsDramaProductReference, supportsDramaSceneReference,
} from '../../shared/drama-ad-video.ts';
import { commerceSchedule } from '../../shared/drama-ad-template.ts';
import type { Model } from '../../shared/gateway.ts';
import type { WorkflowAppDefinition, WorkflowAppDramaAdConfig, WorkflowAppRunInput } from '../../shared/workflow-apps.ts';
import { hasScope, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { DramaAdRunnerContext } from './workflow-app-drama-ad.ts';
import { dramaImageReferences } from './workflow-app-drama-visual.ts';
import { resolveLiveImageModel } from './workflow-app-runner-helpers.ts';

export { dramaImageReferences, dramaImagePrompt } from './workflow-app-drama-visual.ts';

type ImageReference = NonNullable<WorkflowAppRunInput['productReference']>;
type ImageLookup = Pick<DramaAdRunnerContext, 'resolveProducts'>;

export function hasDramaReferences(input: WorkflowAppRunInput) {
  return Boolean(input.productReference || input.sceneReference || input.visualReferences?.length || input.generateScene);
}

export function validateReferenceImage(asset: { modality: string; mimeType: string; sizeBytes: number }) {
  if (asset.modality !== 'image' || !['image/jpeg', 'image/png', 'image/webp'].includes(asset.mimeType) ||
    !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes < 1 || asset.sizeBytes > 10 * 1024 * 1024) {
    throw new CloudError('INVALID_ARGUMENT', 'Use a JPEG, PNG or WebP reference image up to 10 MB.', { status: 400 });
  }
}

const key = (ref: ImageReference) => `${ref.assetId}/${ref.versionId}`;

// Resolve unique versions with the actor's own permissions, then restore model input order.
export async function resolveImages(deps: ImageLookup, actor: AuthContext, images: readonly ImageReference[]) {
  if (!hasScope(actor, 'assets:read')) {
    throw new CloudError('INSUFFICIENT_SCOPE', 'Missing required scope: assets:read', { status: 403 });
  }
  if (!deps.resolveProducts) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Reference image validation is unavailable.', { status: 503 });
  }
  const refs = new Map(images.map(ref => [key(ref), ref]));
  const resolved = refs.size ? await deps.resolveProducts(actor, [...refs.values()]) : [];
  const photos = new Map(resolved.map(asset => [key(asset), asset]));
  for (const id of refs.keys()) {
    const asset = photos.get(id);
    if (!asset) throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Reference image unavailable.', { status: 404 });
    validateReferenceImage(asset);
  }
  return (ref: ImageReference) => photos.get(key(ref))!;
}

function checkImageInputs(model: Model | undefined, images: readonly { sizeBytes: number; mimeType: string }[]) {
  if (!supportsDramaImageReferences(model, images)) {
    throw new CloudError('INVALID_ARGUMENT', 'Choose an image model that supports all the selected references.', {
      status: 400, details: { reason: 'image_reference_limit' },
    });
  }
}

export async function validateDramaImageReferences(
  deps: ImageLookup, actor: AuthContext, model: Model | undefined, references: readonly ImageReference[],
) {
  if (!references.length) return;
  const getPhoto = await resolveImages(deps, actor, references);
  checkImageInputs(model, references.map(getPhoto));
}

export function sceneImageParameters(model: Model | undefined, ratio: string, hasInputs: boolean) {
  if (!model || model.modality !== 'image') {
    throw new CloudError('INVALID_ARGUMENT', 'Choose an available scene image model.', { status: 400, details: { reason: 'scene_image_model' } });
  }
  const { parameters } = resolveLiveImageModel(model.modelId, [model], ratio, hasInputs);
  if (parameters.aspect_ratio && parameters.aspect_ratio !== ratio) {
    throw new CloudError('INVALID_ARGUMENT', 'Choose an image model supporting the requested aspect ratio.', { status: 400, details: { reason: 'scene_aspect_ratio' } });
  }
  return parameters;
}

// Check every script before enqueueing and recheck permissions before paid steps.
export async function preflightReferences(
  deps: Pick<DramaAdRunnerContext, 'resolveProducts' | 'listModels'>,
  actor: AuthContext,
  app: WorkflowAppDefinition,
  inputs: readonly WorkflowAppRunInput[],
  configure: (app: WorkflowAppDefinition, item: WorkflowAppRunInput) => WorkflowAppDramaAdConfig,
  videoOnly = false,
  useSheetOnly?: boolean | ReadonlyMap<WorkflowAppRunInput, boolean>,
): Promise<readonly Model[]> {
  const items = inputs.filter(hasDramaReferences);
  if (!items.length) return [];
  if (app.orchestratorKind !== 'drama_ad') {
    throw new CloudError('INVALID_ARGUMENT', 'Reference images require a drama ad script.', { status: 400 });
  }
  const checks = items.map(item => {
    const config = configure(app, item);
    const planned = typeof useSheetOnly === 'boolean' ? useSheetOnly : useSheetOnly?.get(item);
    // Only preplanning may infer a template. Legacy video jobs without a
    // template identifier still attach their product as a separate input.
    const sheetOnly = planned ?? (!videoOnly && Boolean(commerceSchedule(
      item.script || item.title, config.shotCount, item.timingMode, item.adaptationNote,
      undefined, item.targetDurationSec === undefined ? undefined : item.adaptedDurationsSec,
    )));
    // Inspiration photos are inputs to image generation only. Template videos
    // already carry the product in the approved sheet; other videos attach it.
    const product = videoOnly && sheetOnly ? undefined : item.productReference;
    const photos = videoOnly ? [] : dramaImageReferences(item, 'turnaround');
    if (videoOnly && product) photos.push(product);
    if (item.sceneReference) photos.push(item.sceneReference);
    return { item, config, sheetOnly, product, photos };
  });
  const getPhoto = await resolveImages(deps, actor, checks.flatMap(check => check.photos));
  const unavailable = (cause?: unknown) => new CloudError(
    'SERVICE_UNAVAILABLE', 'Cannot check reference image model support. Please retry.', { status: 503, cause },
  );
  if (!deps.listModels) throw unavailable();
  const models = await deps.listModels(actor).catch(cause => { throw unavailable(cause); });
  if (!models.length) throw unavailable();
  for (const { item, config, sheetOnly, product } of checks) {
    const photo = product && getPhoto(product);
    const scene = item.sceneReference && getPhoto(item.sceneReference);
    // A producer's reference must never be silently dropped or routed to another model.
    const image = models.find(m => m.modality === 'image' && m.modelId === config.imageModel);
    const video = models.find(m => m.modality === 'video' && m.modelId === config.videoModel);
    if (photo && !videoOnly && !supportsDramaProductReference(image, photo)) {
      throw new CloudError('INVALID_ARGUMENT', 'Select an image model that accepts a product photo.', { status: 400 });
    }
    if (!videoOnly) {
      const inputs = (target: 'turnaround' | 'scene') =>
        visualSourceIndices(item, target).map(index => getPhoto(item.visualReferences![index - 1]));
      const castInputs = inputs('turnaround');
      if (photo) castInputs.push(photo);
      checkImageInputs(image, castInputs);
      if (item.generateScene) {
        const sceneInputs = inputs('scene');
        checkImageInputs(image, sceneInputs);
        // For old untagged requests the director selects the subset after planning.
        sceneImageParameters(image, config.aspectRatio, item.visualReferenceTargets
          ? sceneInputs.length > 0 : Boolean(item.visualRequirements && item.visualReferences?.length));
      }
    }
    if ((scene || item.generateScene) && !supportsDramaSceneReference(video, Boolean(photo && !sheetOnly), scene)) {
      throw new CloudError('INVALID_ARGUMENT', 'Choose a video model that accepts all reference images.', { status: 400 });
    }
    if (sheetOnly || !photo) {
      if (!video || incompatibleDramaClip(video, [], config.aspectRatio) === 0) {
        throw new CloudError('INVALID_ARGUMENT', 'Select a model that accepts a cast reference for this aspect ratio.', { status: 400 });
      }
    } else if (!supportsDramaProductReference(video, photo) || incompatibleDramaClip(video, [], config.aspectRatio) === 0) {
      throw new CloudError('INVALID_ARGUMENT', 'Select a video model that accepts two reference images.', { status: 400 });
    }
  }
  return models;
}
