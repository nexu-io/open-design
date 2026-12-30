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
export async function resolveImages(
  deps: ImageLookup, actor: AuthContext, images: readonly ImageReference[], kind: 'reference' | 'turnaround' = 'reference',
) {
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
    if (kind === 'turnaround') {
      if (asset?.modality !== 'image' || !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes < 1) throw missingCast();
    } else {
      if (!asset) throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Reference image unavailable.', { status: 404 });
      validateReferenceImage(asset);
    }
  }
  return (ref: ImageReference) => photos.get(key(ref))!;
}

function missingCast() {
  return new CloudError('ASSET_VERSION_UNAVAILABLE',
    'The turnaround image is unavailable. No video was submitted.', { status: 404 });
}

// Generated sheets may exceed the upload limit. Require the exact saved
// versions before approval, retry and the worker's final video submission.
export async function validateDramaCasts(
  deps: ImageLookup, actor: AuthContext, casts: readonly { assetId?: string; versionId?: string }[],
) {
  const refs = casts.map(({ assetId, versionId }) => {
    if (!assetId || !versionId) throw missingCast();
    return { assetId, versionId };
  });
  if (refs.length && deps.resolveProducts) await resolveImages(deps, actor, refs, 'turnaround');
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

export type ReferenceStage = 'planning' | 'imageOrder' | 'video';

// Check every script before enqueueing and recheck permissions before paid steps.
export async function preflightReferences(
  deps: Pick<DramaAdRunnerContext, 'resolveProducts' | 'listModels'>,
  actor: AuthContext,
  app: WorkflowAppDefinition,
  inputs: readonly WorkflowAppRunInput[],
  configure: (app: WorkflowAppDefinition, item: WorkflowAppRunInput) => WorkflowAppDramaAdConfig,
  stage: ReferenceStage = 'planning',
  useSheetOnly?: boolean | ReadonlyMap<WorkflowAppRunInput, boolean>,
): Promise<readonly Model[]> {
  const items = inputs.filter(hasDramaReferences);
  if (!items.length) return [];
  if (app.orchestratorKind !== 'drama_ad') {
    throw new CloudError('INVALID_ARGUMENT', 'Reference images require a drama ad script.', { status: 400 });
  }
  const beforePlanning = stage === 'planning';
  const checks = items.map(item => {
    const config = configure(app, item);
    const planned = typeof useSheetOnly === 'boolean' ? useSheetOnly : useSheetOnly?.get(item);
    // Only preplanning may infer a template. Legacy video jobs without a
    // template identifier still attach their product as a separate input.
    const sheetOnly = planned ?? (beforePlanning && Boolean(commerceSchedule(
      item.script || item.title, config.shotCount, item.timingMode, item.adaptationNote,
      undefined, item.targetDurationSec === undefined ? undefined : item.adaptedDurationsSec,
    )));
    // A pinned set replaces its inspiration photos. Keep source numbers intact
    // and resolve only the inputs to the two image orders before planning.
    const sources = (target: 'turnaround' | 'scene') =>
      visualSourceIndices(item, target).map(index => item.visualReferences![index - 1]);
    const castInputs = beforePlanning ? sources('turnaround') : [];
    const sceneInputs = beforePlanning && item.generateScene ? sources('scene') : [];
    // For redraws, prepareDramaImage resolves exactly that order's references.
    // Check future video capacity here and resolve its files at video submission.
    const directProduct = Boolean(item.productReference && !sheetOnly);
    const product = beforePlanning || (stage === 'video' && directProduct) ? item.productReference : undefined;
    const scene = stage === 'imageOrder' ? undefined : item.sceneReference;
    const photos = [...castInputs, ...sceneInputs];
    if (product) photos.push(product);
    if (scene) photos.push(scene);
    return { item, config, directProduct, product, scene, castInputs, sceneInputs, photos };
  });
  const getPhoto = await resolveImages(deps, actor, checks.flatMap(check => check.photos));
  const unavailable = (cause?: unknown) => new CloudError(
    'SERVICE_UNAVAILABLE', 'Cannot check reference image model support. Please retry.', { status: 503, cause },
  );
  if (!deps.listModels) throw unavailable();
  const models = await deps.listModels(actor).catch(cause => { throw unavailable(cause); });
  if (!models.length) throw unavailable();
  for (const { item, config, directProduct, product, scene, castInputs, sceneInputs } of checks) {
    const photo = product && getPhoto(product);
    // A producer's reference must never be silently dropped or routed to another model.
    const image = models.find(m => m.modality === 'image' && m.modelId === config.imageModel);
    const video = models.find(m => m.modality === 'video' && m.modelId === config.videoModel);
    if (photo && beforePlanning && !supportsDramaProductReference(image, photo)) {
      throw new CloudError('INVALID_ARGUMENT', 'Select an image model that accepts a product photo.', { status: 400 });
    }
    if (beforePlanning) {
      const castPhotos = castInputs.map(getPhoto);
      if (photo) castPhotos.push(photo);
      checkImageInputs(image, castPhotos);
      if (item.generateScene) {
        checkImageInputs(image, sceneInputs.map(getPhoto));
        // For old untagged requests the director selects the subset after planning.
        sceneImageParameters(image, config.aspectRatio, item.visualReferenceTargets
          ? sceneInputs.length > 0 : Boolean(item.visualRequirements && item.visualReferences?.length));
      }
    }
    if ((item.sceneReference || item.generateScene) && !supportsDramaSceneReference(video, directProduct, scene && getPhoto(scene))) {
      throw new CloudError('INVALID_ARGUMENT', 'Choose a video model that accepts all reference images.', { status: 400 });
    }
    if (!directProduct) {
      if (!video || incompatibleDramaClip(video, [], config.aspectRatio) === 0) {
        throw new CloudError('INVALID_ARGUMENT', 'Select a model that accepts a cast reference for this aspect ratio.', { status: 400 });
      }
    } else if (!supportsDramaProductReference(video, photo) || incompatibleDramaClip(video, [], config.aspectRatio) === 0) {
      throw new CloudError('INVALID_ARGUMENT', 'Select a video model that accepts two reference images.', { status: 400 });
    }
  }
  return models;
}
