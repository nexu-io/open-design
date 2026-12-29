import { incompatibleDramaClip, supportsDramaProductReference, supportsDramaSceneReference } from '../../shared/drama-ad-video.ts';
import { commerceSchedule } from '../../shared/drama-ad-template.ts';
import type { Model } from '../../shared/gateway.ts';
import type { WorkflowAppDefinition, WorkflowAppDramaAdConfig, WorkflowAppRunInput } from '../../shared/workflow-apps.ts';
import { hasScope, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { DramaAdRunnerContext } from './workflow-app-drama-ad.ts';

type ProductReference = NonNullable<WorkflowAppRunInput['productReference']>;

export function validateReferenceImage(asset: { modality: string; mimeType: string; sizeBytes: number }) {
  if (asset.modality !== 'image' || !['image/jpeg', 'image/png', 'image/webp'].includes(asset.mimeType) ||
    !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes < 1 || asset.sizeBytes > 10 * 1024 * 1024) {
    throw new CloudError('INVALID_ARGUMENT', 'Use a JPEG, PNG or WebP reference image up to 10 MB.', { status: 400 });
  }
}

// Reuse the same ACL-aware resolver as mediaJobs. Never use the stitcher's
// system/blob fallback to load a user-supplied reference. Check all items
// before enqueueing, then recheck access and model support before paid steps.
export async function preflightReferences(
  deps: Pick<DramaAdRunnerContext, 'resolveProducts' | 'listModels'>,
  actor: AuthContext,
  app: WorkflowAppDefinition,
  inputs: readonly WorkflowAppRunInput[],
  configure: (app: WorkflowAppDefinition, item: WorkflowAppRunInput) => WorkflowAppDramaAdConfig,
  videoOnly = false,
  useSheetOnly?: boolean,
): Promise<readonly Model[]> {
  const items = inputs.filter(input => input.productReference || input.sceneReference);
  if (!items.length) return [];
  if (app.orchestratorKind !== 'drama_ad') {
    throw new CloudError('INVALID_ARGUMENT', 'Reference images require a drama ad script.', { status: 400 });
  }
  if (!hasScope(actor, 'assets:read')) {
    throw new CloudError('INSUFFICIENT_SCOPE', 'Missing required scope: assets:read', { status: 403 });
  }
  if (!deps.resolveProducts || !deps.listModels) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Reference image validation is unavailable.', { status: 503 });
  }
  const key = (ref: ProductReference) => `${ref.assetId}/${ref.versionId}`;
  const refs = new Map<string, ProductReference>();
  for (const item of items) {
    for (const ref of [item.productReference, item.sceneReference]) if (ref) refs.set(key(ref), ref);
  }
  const resolved = await deps.resolveProducts(actor, [...refs.values()]);
  const photos = new Map(resolved.map(asset => [key(asset), asset]));
  for (const id of refs.keys()) {
    const asset = photos.get(id);
    if (!asset) throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'Reference image unavailable.', { status: 404 });
    validateReferenceImage(asset);
  }
  const unavailable = (cause?: unknown) => new CloudError(
    'SERVICE_UNAVAILABLE', 'Cannot check reference image model support. Please retry.', { status: 503, cause },
  );
  const models = await deps.listModels(actor).catch(cause => { throw unavailable(cause); });
  if (!models.length) throw unavailable();
  for (const item of items) {
    const photo = item.productReference && photos.get(key(item.productReference));
    const scene = item.sceneReference && photos.get(key(item.sceneReference));
    const config = configure(app, item);
    // A producer's reference must never be silently dropped or routed to another model.
    const image = models.find(m => m.modality === 'image' && m.modelId === config.imageModel);
    const video = models.find(m => m.modality === 'video' && m.modelId === config.videoModel);
    if (photo && !videoOnly && !supportsDramaProductReference(image, photo)) {
      throw new CloudError('INVALID_ARGUMENT', 'Select an image model that accepts a product photo.', { status: 400 });
    }
    const sheetOnly = useSheetOnly ?? Boolean(commerceSchedule(
      item.script || item.title, config.shotCount, item.timingMode, item.adaptationNote,
    ));
    if (scene && !supportsDramaSceneReference(video, Boolean(photo && !sheetOnly), scene)) {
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
