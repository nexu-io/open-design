import type { ModelModality } from './types.ts';

export const DEFAULT_MODEL_BY_MODALITY: Record<ModelModality, string> = {
  text: 'deepseek-v4.1-flash',
  image: 'google/nano-banana-3/text-to-image',
  video: 'minimax/h3-developer/image-to-video',
  audio: 'google/gemini-2.5-flash-tts',
};
