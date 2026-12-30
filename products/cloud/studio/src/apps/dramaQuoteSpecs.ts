import { validDramaRetryCut } from '../../../shared/drama-ad-timeline';
import { dramaVideoResolution, incompatibleDramaClip, type DramaRetrySplit } from '../../../shared/drama-ad-video';
import { snapVideoDurationToModel } from '../../../shared/drama-ad-video-options';
import { modelReferenceLimit, type Model } from '../../../shared/gateway';
import { compatibleImageResolutions, generationOptions, type GenerationOption } from '../../../shared/generation-options';
import type { WorkflowAppRunRecord, WorkflowAppShotState } from '../../../shared/workflow-apps';
import type { PlannedDraft } from './dramaAdHelpers';
import type { DramaQuoteSpec } from './useDramaQuotes';

type Spec = DramaQuoteSpec | undefined;

// Quote the same route and inputs as the worker. An unsupported clip must
// stay unavailable, even if the estimate service could snap it to another tier.
export function videoQuoteSpec(model: Model | undefined, durationSec: number, ratio: string, inputImages: number): Spec {
  if (!model || model.provider !== 'opendesign' || model.source !== 'live' || !model.modelId ||
      !Number.isInteger(inputImages) || inputImages < 1 || (inputImages > 1 && inputImages > modelReferenceLimit(model)) ||
      !Number.isSafeInteger(durationSec) || durationSec <= 0 ||
      incompatibleDramaClip(model, [{ durationSec }], ratio) !== undefined) return;
  const fields = generationOptions(model, true)?.fields;
  const resolution = dramaVideoResolution(model, ratio);
  const toggle = fields?.some(field => field.key === 'generate_audio' && field.kind === 'boolean');
  return {
    nodeType: 'video', model: model.modelId, durationSec, aspectRatio: ratio, inputImages,
    ...(resolution && { resolution }),
    ...(toggle && { generateAudio: true }),
  };
}

function choice(field: GenerationOption, preferred: string[], available = field.choices?.map(c => String(c.value)) ?? []) {
  return preferred.find(value => available.includes(value)) ??
    (typeof field.default === 'string' && available.includes(field.default) ? field.default : available[0]);
}

/** Match resolveLiveImageModel, including operation-specific profile pairs and legacy flat sizes. */
export function imageQuoteSpec(model: Model | undefined, kind: 'cast' | 'scene', ratio: string, inputImages: number): Spec {
  if (!model || model.modality !== 'image' || model.provider !== 'opendesign' || model.source !== 'live' ||
      !model.modelId || !Number.isInteger(inputImages) || inputImages < 0 || inputImages > modelReferenceLimit(model)) return;
  const spec = { nodeType: 'image' as const, model: model.modelId, inputImages };
  const fields = generationOptions(model, inputImages > 0)?.fields;
  const ratios = fields?.find(field => field.key === 'aspect_ratio');
  const resolutions = fields?.find(field => field.key === 'resolution');
  if (ratios && resolutions) {
    const aspectRatio = choice(ratios, [kind === 'cast' ? '3:2' : ratio]);
    if (!aspectRatio || (kind === 'scene' && aspectRatio !== ratio)) return;
    const available = compatibleImageResolutions(model, aspectRatio, inputImages > 0);
    const resolution = choice(resolutions, ['2K', '2k', '1K', '1k'], available);
    return resolution ? { ...spec, aspectRatio, resolution } : undefined;
  }
  const size = fields?.find(field => field.key === 'size');
  if (!size) return spec; // Fixed-output models use the catalog default.
  const resolution = choice(size, ['2K', '2k']);
  // Pixel dimensions cannot be sent as a resolution tier.
  return resolution && /^\d+(?:\.\d+)?k$/i.test(resolution) ? { ...spec, resolution } : undefined;
}

export function draftImageSpecs(draft: PlannedDraft, model: Model | undefined): Spec[] {
  const ratio = draft.aspectRatio ?? '9:16';
  const photos = draft.visualPhotos ?? [];
  const count = (target: 'turnaround' | 'scene') => photos.filter(p => p.status === 'ready' && p.target === target).length;
  const images = [imageQuoteSpec(model, 'cast', ratio, count('turnaround') + Number(Boolean(draft.productPhoto)))];
  if (draft.generateScene && !draft.scenePhoto) images.push(imageQuoteSpec(model, 'scene', ratio, count('scene')));
  return images;
}

// The template puts products on the cast sheet. Only non-template videos attach the separate photo.
function videoInputs(template: boolean, product: boolean, scene: boolean) {
  return 1 + Number(!template && product) + Number(scene);
}

export function draftVideoSpecs(draft: PlannedDraft, model: Model | undefined): Spec[] {
  if (draft.durationIssue || !draft.plan.shots.length) return [undefined];
  const inputs = videoInputs(Boolean(draft.templateId), Boolean(draft.productPhoto), Boolean(draft.generateScene || draft.scenePhoto));
  return draft.plan.shots.map(shot => videoQuoteSpec(model, shot.durationSec, draft.aspectRatio ?? '9:16', inputs));
}

export function runVideoSpecs(
  run: WorkflowAppRunRecord, model: Model | undefined, shots: readonly WorkflowAppShotState[],
  splits?: readonly DramaRetrySplit[],
): Spec[] {
  const { input, state: { plan } } = run;
  const inputs = videoInputs(Boolean(plan?.templateId), Boolean(input.productReference), Boolean(input.sceneReference));
  const quote = (seconds: number) => videoQuoteSpec(model, seconds, input.aspectRatio ?? '9:16', inputs);
  return shots.flatMap(shot => {
    const split = splits?.find(part => part.index === shot.index);
    if (split) return validDramaRetryCut(split.firstSec, shot.durationSec)
      ? [quote(split.firstSec), quote(shot.durationSec - split.firstSec)] : [undefined];
    // Free-form storyboards already include the speech duration but the worker
    // still fits them to the selected retry model. Locked clips keep the exact length.
    const fixed = plan?.sourceTimeline || plan?.templateId || shot.promptEdited || input.targetDurationSec !== undefined;
    const duration = fixed ? shot.durationSec : snapVideoDurationToModel(shot.durationSec, model, true)?.effectiveSec;
    return [duration ? quote(duration) : undefined];
  });
}
