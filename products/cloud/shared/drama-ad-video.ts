import { validDramaRetryCut } from './drama-ad-timeline.ts';
import { snapVideoDurationToModel, supportsDramaReference } from './drama-ad-video-options.ts';
import { modelReferenceLimit, type Model } from './gateway.ts';
import { generationOptions, usesInputImageRatio } from './generation-options.ts';
import type { WorkflowAppRunRecord } from './workflow-apps.ts';

function dramaVideoField(model: Model, key: 'ratio' | 'resolution') {
  return generationOptions(model, true)?.fields.find(field => field.key === key)
    ?? model.generationOptions?.fields.find(field => field.key === key);
}

/** The cast sheet is landscape. Check AMR's actual reference role before promising a fixed video canvas. */
export function supportsDramaFrame(model: Model, aspectRatio = '9:16'): boolean {
  if (model.modality !== 'video' || !supportsDramaReference(model)) return false;
  if (usesInputImageRatio(model, [{ role: 'reference' }])) return false;
  const ratios = dramaVideoField(model, 'ratio')?.choices;
  // Older portrait catalogs sometimes omitted ratio metadata. A new landscape
  // order needs an explicit 16:9 option before any spend on a reference sheet.
  return ratios?.length ? ratios.some(r => r.value === aspectRatio) : aspectRatio === '9:16';
}

/** Use the template's 1080p option only when the catalogue explicitly offers it. */
export function dramaVideoResolution(model: Model | undefined, aspectRatio = '9:16'): string | undefined {
  if (model?.modality !== 'video') return undefined;
  const option = dramaVideoField(model, 'resolution')?.choices?.find(({ value, requires }) =>
    typeof value === 'string' && /^1080p$/i.test(value) &&
    (!requires || Object.entries(requires).every(([key, required]) => key === 'ratio' && required === aspectRatio)));
  return typeof option?.value === 'string' ? option.value : undefined;
}

/** The sheet accepts the photo. Legacy video plans also attach it alongside the sheet. */
export function supportsDramaProductReference(
  model: Model | undefined,
  photo?: { readonly mimeType: string; readonly sizeBytes: number },
): boolean {
  if (!model) return false;
  if (photo) {
    const limits = model.limits;
    const bytes = limits?.by_modality?.image?.max_file_bytes ?? limits?.max_file_bytes;
    const types = limits?.by_modality?.image?.allowed_mime_types ?? limits?.allowed_mime_types;
    if (bytes && photo.sizeBytes > bytes) return false;
    if (types?.length && !types.includes(photo.mimeType)) return false;
  }
  if (model.modality === 'image') return modelReferenceLimit(model) >= 1;
  return model.modality === 'video' && modelReferenceLimit(model) >= 2 && supportsDramaReference(model);
}

/** Check every image in the actual generation order, including any product or edit source. */
export function supportsDramaImageReferences(
  model: Model | undefined,
  photos: readonly { readonly mimeType: string; readonly sizeBytes: number }[],
): boolean {
  return !photos.length || (model?.modality === 'image' && photos.length <= modelReferenceLimit(model)
    && photos.every(photo => supportsDramaProductReference(model, photo)));
}

/** Reference order is cast, optional standalone product, then the fixed set. */
export function supportsDramaSceneReference(
  model: Model | undefined, hasDirectProduct = false,
  photo?: { readonly mimeType: string; readonly sizeBytes: number },
): boolean {
  return model?.modality === 'video' && supportsDramaProductReference(model, photo)
    && modelReferenceLimit(model) >= (hasDirectProduct ? 3 : 2);
}

export type DramaRetrySplit = { index: number; firstSec: number };

/** Only offer a paid split if every failed clip can keep its exact duration with the selected model. */
export function retryDramaSplits(run: WorkflowAppRunRecord, model: Model | undefined): DramaRetrySplit[] | undefined {
  if (run.state.plan?.templateId) return undefined;
  const shots = run.state.shots ?? [];
  if (!model || model.modality !== 'video' || run.status !== 'failed' || run.currentStep !== 'shots' ||
      !run.state.plan?.sourceTimeline || incompatibleDramaClip(model, [], run.input.aspectRatio) !== undefined ||
      (run.input.productReference && !supportsDramaProductReference(model)) ||
      (run.input.sceneReference && !supportsDramaSceneReference(model, Boolean(run.input.productReference)))) return undefined;

  const supports = (durationSec: number) => snapVideoDurationToModel(durationSec, model, true)?.effectiveSec === durationSec;
  const splits: DramaRetrySplit[] = [];
  for (const shot of shots) {
    if (shot.status === 'succeeded') continue;
    if (shot.status !== 'failed') return undefined;
    if (supports(shot.durationSec)) continue;
    if (shot.retryPart) return undefined;
    let firstSec = Math.floor(shot.durationSec / 2);
    while (validDramaRetryCut(firstSec, shot.durationSec) &&
           (!supports(firstSec) || !supports(shot.durationSec - firstSec))) firstSec--;
    if (!validDramaRetryCut(firstSec, shot.durationSec)) return undefined;
    splits.push({ index: shot.index, firstSec });
  }
  return splits.length > 0 && shots.length + splits.length <= 12 ? splits : undefined;
}

/** Returns the first unsupported duration, 0 for an incompatible reference/ratio, or undefined if compatible. */
export function incompatibleDramaClip(
  model: Model | undefined,
  shots: readonly { readonly durationSec: number }[],
  aspectRatio = '9:16',
): number | undefined {
  if (!model) return undefined;
  if (!supportsDramaFrame(model, aspectRatio)) return 0;
  for (const sec of new Set(shots.map(shot => shot.durationSec))) {
    if (snapVideoDurationToModel(sec, model, true)?.effectiveSec !== sec) return sec;
  }
  return undefined;
}
