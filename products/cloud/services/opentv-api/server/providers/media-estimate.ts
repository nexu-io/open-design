import { mediaEstimateRequestSchema } from '../../../../packages/opentv-shared/media-estimate.ts';
import {
  buildOpenDesignImagePayload, buildOpenDesignVideoPayload,
  fetchExactMediaUsd, getOpenDesignBearer,
  listOpenDesignModelsWithWarnings, type GetAccountStatusOptions,
} from './opendesign.ts';

export async function estimateTextToMediaUsd(body: unknown, scope: string | undefined, options: GetAccountStatusOptions) {
  const parsed = mediaEstimateRequestSchema.safeParse(body);
  if (!scope || !parsed.success) return;
  const auth = await getOpenDesignBearer(options, scope);
  if (!auth?.workspaceId) return;
  const { model, resolution, aspectRatio, duration, generateAudio, inputImages, inputVideoSeconds } = parsed.data;
  const modality = duration === undefined ? 'image' : 'video';
  if (modality === 'image' && ((inputImages ?? 0) > 0 || (inputVideoSeconds ?? 0) > 0)) return;
  const { models, warnings } = await listOpenDesignModelsWithWarnings(false, modality, options);
  const descriptor = models.find(entry => entry.id === model);
  if (warnings.length || !descriptor || descriptor.available === false) return;
  const modelId = model.slice('opendesign:'.length);
  const input = { modelId, resolution, aspectRatio, prompt: '' };
  const requested = resolution.toLowerCase();
  if (duration !== undefined) {
    const payload = buildOpenDesignVideoPayload({ ...input, duration, generateAudio }, descriptor);
    const actual = payload.resolution?.trim();
    if (payload.duration !== duration || !actual || actual.toLowerCase() !== requested) return;
    const hasVideoInput = inputVideoSeconds !== undefined && inputVideoSeconds > 0;
    return fetchExactMediaUsd(auth, {
      model: modelId,
      operation: 'generations',
      input_images: inputImages ?? 0,
      has_video_input: hasVideoInput,
      ...(hasVideoInput ? { input_video_seconds: inputVideoSeconds } : {}),
      resolution: actual,
      duration,
      ratio: payload.ratio,
      ...(payload.generate_audio === undefined ? {} : { audio: payload.generate_audio ? 'on' : 'off' }),
    }, scope);
  }
  const payload = buildOpenDesignImagePayload(input, descriptor);
  const size = (payload.output?.resolution ?? payload.size)?.trim();
  if (!size || size.toLowerCase() !== requested) return;
  return fetchExactMediaUsd(auth, {
    model: modelId,
    operation: 'generations',
    input_images: 0,
    has_video_input: false,
    resolution: size,
    size,
    ratio: payload.output?.aspect_ratio,
  }, scope);
}
