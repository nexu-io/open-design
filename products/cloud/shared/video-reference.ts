import type { Model } from './gateway.ts';

// Older catalog snapshots only advertise image counts for these models.
export function videoReferenceLimits(model?: Partial<Model> | null) {
  const video = model?.limits?.by_modality?.video;
  const options = model?.nativeOptions;
  const known = /^((?:doubao-)?seedance-2[.-][056](?:-flash|-fast)?(?:-\d{6})?|happywan)$/i.test(model?.modelId ?? '');
  const max = options?.max_input_videos;
  const total = options?.max_total_inputs;
  const cloud = model?.provider === 'opendesign' || model?.provider === 'account';
  const types = ['video/mp4', 'video/quicktime', 'video/webm'].filter(type =>
    video?.allowed_mime_types?.includes(type) ?? type !== 'video/webm');
  return {
    count: cloud && model?.modality === 'video' && types.length
      ? typeof max === 'number' ? Math.max(0, max) : video || known ? 1 : 0
      : 0,
    total: typeof total === 'number' ? total : Infinity,
    maxBytes: Math.min(video?.max_file_bytes ?? 200 * 1024 ** 2, 256 * 1024 ** 2),
    types,
  };
}
