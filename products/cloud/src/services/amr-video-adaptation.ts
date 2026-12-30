import type { Model } from '../../shared/gateway.ts';
import type { GatewaySubmitInput } from './model-gateway.ts';

export type AmrVideoImageRole = 'first_frame' | 'last_frame' | 'reference';

export interface AmrVideoImageWireInput {
  readonly asset_id: string;
  readonly role: AmrVideoImageRole;
}

const REFERENCE_PREFERRING_VIDEO_MODES = new Set([
  'reference-to-video',
  'ref2v',
  'r2v',
  'omni-reference',
  'omni',
  'video-to-video',
  'video-edit',
  'video-extend',
]);

export const AMR_VIDEO_ADAPTABLE_PARAMS = new Set<string>([
  'ratio',
  'resolution',
  'duration',
  'generate_audio',
  'images',
  'videos',
  'seed',
  'watermark',
  'output_format',
  'omni_reference_task_type',
]);

// Diagnostics can name rejected fields that must never become adaptation candidates.
const VIDEO_DIAGNOSTIC_PARAMS = new Set([
  ...AMR_VIDEO_ADAPTABLE_PARAMS, 'model', 'prompt', 'audios', 'dynamic_range', 'enhance_prompt',
  'return_last_frame', 'negative_prompt', 'prompt_extend', 'draft', 'draft_task_id', 'callback_url',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function readInvalidAmrVideoParams(
  body: Record<string, unknown>,
  error?: Record<string, unknown>,
  purpose: 'diagnostic' | 'adaptation' = 'diagnostic',
): string[] {
  const allowed = purpose === 'diagnostic' ? VIDEO_DIAGNOSTIC_PARAMS : AMR_VIDEO_ADAPTABLE_PARAMS;
  const params = new Set<string>();
  const add = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    const key = raw.trim().toLowerCase();
    if (allowed.has(key)) params.add(key);
  };
  add(error?.param);
  add(body.param);
  const issues = Array.isArray(body.issues)
    ? body.issues
    : Array.isArray(error?.issues)
      ? error.issues
      : [];
  for (const issue of issues) {
    if (!isRecord(issue)) continue;
    // Legacy adaptive submissions only use array paths to select a narrower retry.
    if (Array.isArray(issue.path)) add(issue.path[0]);
    else if (purpose === 'diagnostic' && typeof issue.path === 'string') add(issue.path.split('.', 1)[0]);
    add(issue.param);
    add(issue.field);
  }
  return [...params];
}

/**
 * Reconciles video image inputs against AMR `/v1/media/videos/tasks` global wire rules:
 * AMR strictly forbids mixing `first_frame`/`last_frame` with `reference` images.
 */
export function reconcileAmrVideoMediaInputs<TImage extends AmrVideoImageWireInput>(
  images: readonly TImage[],
  opts?: {
    readonly mode?: string;
    readonly maxInputImages?: number;
    readonly hasVideos?: boolean;
  },
): { readonly images: TImage[]; readonly hasFrameInput: boolean } {
  const maxImages =
    typeof opts?.maxInputImages === 'number' && Number.isInteger(opts.maxInputImages) && opts.maxInputImages > 0
      ? opts.maxInputImages
      : undefined;
  const cap = (list: TImage[]): TImage[] => (maxImages !== undefined ? list.slice(0, maxImages) : list);

  const deduped: TImage[] = [];
  const keyToIndex = new Map<string, number>();
  for (const img of images) {
    const existingIdx = keyToIndex.get(img.asset_id);
    if (existingIdx === undefined) {
      keyToIndex.set(img.asset_id, deduped.length);
      deduped.push(img);
    } else if (
      deduped[existingIdx].role === 'reference'
      && (img.role === 'first_frame' || img.role === 'last_frame')
    ) {
      deduped[existingIdx] = img;
    }
  }

  const frames = deduped.filter((img) => img.role === 'first_frame' || img.role === 'last_frame');
  const refs = deduped.filter((img) => img.role === 'reference');
  const hasLastFrame = frames.some((img) => img.role === 'last_frame');
  const hasConflict = frames.length > 0 && (refs.length > 0 || Boolean(opts?.hasVideos));

  if (!hasConflict) {
    const finalImages = cap(deduped);
    const hasFrameInput = finalImages.some((img) => img.role === 'first_frame' || img.role === 'last_frame');
    return { images: finalImages, hasFrameInput };
  }

  const normMode = (opts?.mode ?? '').trim().toLowerCase();
  const promoteAllToReference =
    Boolean(opts?.hasVideos)
    || REFERENCE_PREFERRING_VIDEO_MODES.has(normMode)
    || (!hasLastFrame && maxImages !== undefined && maxImages > 2);

  if (promoteAllToReference) {
    const ordered: TImage[] = [
      ...frames.map((img) => ({ ...img, role: 'reference' as const })),
      ...refs,
    ];
    return { images: cap(ordered), hasFrameInput: false };
  }

  const finalFrames = cap(frames);
  return {
    images: finalFrames,
    hasFrameInput: finalFrames.length > 0,
  };
}

export async function buildAmrVideoSubmitPayload(params: {
  readonly input: GatewaySubmitInput;
  readonly resolved: Record<string, unknown>;
  readonly modelForValidation: Partial<Model>;
  readonly hydrateVideoModel: (modelId: string) => Promise<Model | undefined>;
}): Promise<Record<string, unknown>> {
  const { input, resolved, modelForValidation, hydrateVideoModel } = params;
  const rawVideoImages = input.inputs.filter(entry => !entry.isVideo).map((entry) => ({
    asset_id: entry.remoteAssetId,
    role: (entry.role ?? (input.inputs.length === 1 ? 'first_frame' : 'reference')) as AmrVideoImageRole,
  }));
  const hasRawFrame = rawVideoImages.some((i) => i.role === 'first_frame' || i.role === 'last_frame');
  const hasRawRef = rawVideoImages.some((i) => i.role === 'reference');
  const videoModelMeta =
    modelForValidation.maxInputImages !== undefined || !(hasRawFrame && hasRawRef)
      ? modelForValidation
      : (await hydrateVideoModel(input.modelId)) ?? modelForValidation;
  const reconciledMedia = reconcileAmrVideoMediaInputs(rawVideoImages, {
    mode: input.mode,
    maxInputImages: videoModelMeta.maxInputImages,
    hasVideos: Array.isArray(resolved.videos) && resolved.videos.length > 0,
  });
  const videoPayload: Record<string, unknown> = {
    ...resolved,
    model: input.modelId,
    prompt: input.prompt,
    ...(reconciledMedia.images.length > 0 ? { images: reconciledMedia.images } : {}),
  };
  if (
    reconciledMedia.hasFrameInput
    && typeof videoPayload.ratio === 'string'
    && ['adaptive', 'auto'].includes(videoPayload.ratio.trim().toLowerCase())
  ) {
    delete videoPayload.ratio;
  }
  return videoPayload;
}

export function adaptAmrVideoPayloadFromRejection(
  payload: Record<string, unknown>,
  invalidParams: readonly string[] = [],
): Record<string, unknown> | null {
  const next: Record<string, unknown> = { ...payload };
  let changed = false;
  const paramSet = new Set(
    invalidParams
      .map((p) => p.trim().toLowerCase())
      .filter((p) => AMR_VIDEO_ADAPTABLE_PARAMS.has(p)),
  );

  const stripKey = (key: string) => {
    if (key in next) {
      delete next[key];
      changed = true;
    }
  };

  if (paramSet.size > 0) {
    for (const key of ['ratio', 'resolution', 'duration', 'generate_audio', 'videos', 'seed', 'watermark', 'output_format', 'omni_reference_task_type']) {
      if (paramSet.has(key)) stripKey(key);
    }
    if (paramSet.has('images') && Array.isArray(payload.images) && payload.images.length > 0) {
      const imgs = (payload.images as unknown[])
        .filter(isRecord)
        .filter((item): item is Record<string, unknown> & { asset_id: string } => typeof item.asset_id === 'string')
        .map((item) => ({
          ...item,
          asset_id: item.asset_id,
          role: (item.role === 'first_frame' || item.role === 'last_frame' ? item.role : 'reference') as AmrVideoImageRole,
        }));
      if (imgs.length > 0) {
        const hasFrames = imgs.some((i) => i.role === 'first_frame' || i.role === 'last_frame');
        const hasRefs = imgs.some((i) => i.role === 'reference');
        if (hasFrames && hasRefs) {
          const hasLast = imgs.some((i) => i.role === 'last_frame');
          const reconciled = reconcileAmrVideoMediaInputs(imgs, {
            mode: !hasLast ? 'reference-to-video' : 'first-last-frame',
          });
          next.images = reconciled.images;
          if (reconciled.hasFrameInput) delete next.videos;
          changed = true;
        } else if (hasRefs) {
          next.images = [{ asset_id: imgs[0].asset_id, role: 'first_frame' }];
          delete next.videos;
          delete next.ratio;
          changed = true;
        } else if (imgs.length > 1) {
          next.images = [imgs[0]];
          changed = true;
        }
      }
    }
  } else {
    if (Array.isArray(payload.images) && payload.images.length > 0) {
      stripKey('ratio');
    }
    stripKey('duration');
    stripKey('resolution');
    stripKey('generate_audio');
  }

  if (Array.isArray(payload.videos) && payload.videos.length && !next.videos) return null;
  return changed ? next : null;
}

export async function submitWithAmrVideoAdaptation(params: {
  readonly modality: GatewaySubmitInput['modality'];
  readonly payload: Record<string, unknown>;
  readonly baseIdempotencyKey: string;
  readonly postSubmit: (submitPayload: Record<string, unknown>, idempotencyKey: string) => Promise<Record<string, unknown>>;
  readonly isAdaptableError: (error: unknown) => readonly string[] | null;
  readonly onNonAdaptableError: (error: unknown) => Promise<never>;
  readonly onRetryError: (error: unknown) => Promise<never>;
}): Promise<Record<string, unknown>> {
  try {
    return await params.postSubmit(params.payload, params.baseIdempotencyKey);
  } catch (error: unknown) {
    const invalidParams = params.modality === 'video' ? params.isAdaptableError(error) : null;
    if (invalidParams !== null) {
      const adapted = adaptAmrVideoPayloadFromRejection(params.payload, invalidParams);
      if (adapted) {
        return params.postSubmit(adapted, `${params.baseIdempotencyKey}:video-adapt`).catch(params.onRetryError);
      }
      throw error;
    }
    return params.onNonAdaptableError(error);
  }
}
