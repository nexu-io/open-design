import type { Model } from './gateway.ts';
import { generationOptions, type GenerationOption } from './generation-options.ts';
import { isOpenDesignProvider, modelCapabilities, type MediaCapabilities } from './model-capabilities.ts';

export { isOpenDesignProvider };

export type VideoFeatureId = 'camera-control' | 'multi-shot';

export type OpenDesignVideoEntry = {
  modelId: string;
  label: string;
  badge?: 'New' | 'Popular';
  tagline: string;
  preview?: Pick<Model, 'maxInputImages' | 'nativeOptions' | 'limits' | 'recommendedCapabilities'>;
  durations: { min: number; max: number; default: number };
  resolutions: readonly string[];
  ratios: readonly string[];
};

/**
 * OpenDesign video models verified against core/amr + live API.
 * Order reflects menu priority: flagship & newly onboarded models first.
 * TODO(OPEND-5839): `durations`, `resolutions`, and `ratios` below are offline-only fallback bounds;
 * live `/api/v1/media/models` capabilities always take precedence in `videoFeatureParameters()`.
 */
export const openDesignVideoModels: readonly OpenDesignVideoEntry[] = [
  {
    modelId: 'doubao-seedance-2-6-261215',
    label: 'Seedance 2.6',
    badge: 'New',
    tagline: 'Multimodal video up to 4K with native audio.',
    // Public AMR video task schema. These describe preview capabilities only.
    preview: {
      recommendedCapabilities: ['text_to_video', 'image_to_video', 'long_duration', 'high_quality'],
      maxInputImages: 30,
      nativeOptions: {
        max_input_videos: 10,
        max_input_audios: 10,
        max_total_inputs: 50,
        image_roles: ['first_frame', 'last_frame', 'reference', 'reference_image'],
        omni_reference_task_type: ['auto', 'reference', 'edit', 'extend'],
        supports_auto_duration: false,
      },
      limits: {
        max_file_bytes: 31457280,
        allowed_mime_types: ['image/webp', 'image/jpeg', 'image/png', 'image/bmp', 'video/mp4', 'video/quicktime', 'audio/wav', 'audio/mpeg'],
        by_modality: {
          image: { max_file_bytes: 31457280, allowed_mime_types: ['image/webp', 'image/jpeg', 'image/png', 'image/bmp'] },
          video: { max_file_bytes: 209715200, allowed_mime_types: ['video/mp4', 'video/quicktime'] },
          audio: { max_file_bytes: 15728640, allowed_mime_types: ['audio/wav', 'audio/mpeg'] },
        },
      },
    },
    durations: { min: 4, max: 30, default: 5 },
    resolutions: ['720p', '1080p', '4K'],
    ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
  },
  {
    modelId: 'doubao-seedance-2-5-260628',
    label: 'Seedance 2.5',
    badge: 'Popular',
    tagline: 'Cinematic video up to 1080p with native audio.',
    durations: { min: 4, max: 30, default: 5 },
    resolutions: ['480p', '720p', '1080p'],
    ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
  },
  {
    modelId: 'magi-2',
    label: 'Magi-2',
    badge: 'New',
    tagline: '1080p cinematic video with built-in synchronized audio.',
    durations: { min: 4, max: 5, default: 5 },
    resolutions: ['1080p'],
    ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
  },
  {
    modelId: 'doubao-seedance-2-5-flash-261115',
    label: 'Seedance 2.5 Flash',
    badge: 'New',
    tagline: 'Fast generation at 480p/720p with native audio.',
    durations: { min: 4, max: 30, default: 5 },
    resolutions: ['480p', '720p'],
    ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
  },
  {
    modelId: 'wan-2.7',
    label: 'Wan 2.7',
    badge: 'Popular',
    tagline: '720p/1080p video with built-in synchronized audio.',
    durations: { min: 2, max: 15, default: 5 },
    resolutions: ['720p', '1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', 'adaptive'],
  },
];

const openDesignVideoById = new Map(openDesignVideoModels.map(entry => [entry.modelId, entry]));

export function videoModelLabel(model: Pick<Model, 'modelId' | 'label'>) {
  const label = model.label.trim();
  if (label && label !== model.modelId.trim()) return label;
  const known = openDesignVideoById.get(model.modelId)?.label;
  if (known) return known;
  if (model.label === model.modelId && /^doubao-seedance-2[.-]0-\d{6}$/i.test(model.modelId)) {
    return 'Seedance 2.0';
  }
  return model.label;
}

export function videoModelBadge(model: Pick<Model, 'modelId'>) {
  return openDesignVideoById.get(model.modelId)?.badge;
}

export type VideoFeatureChoice = { value: string; label: string; prompt: string };
export type VideoFeatureControl = {
  key: string;
  label: string;
  defaultValue?: string;
  choices: readonly [VideoFeatureChoice, ...VideoFeatureChoice[]];
};

export type VideoFeatureSpec = {
  id: VideoFeatureId;
  requires: (capabilities: MediaCapabilities) => boolean;
  recommended: string;
  defaultDuration?: number;
  controls: readonly VideoFeatureControl[];
};

export const videoFeatures: Record<VideoFeatureId, VideoFeatureSpec> = {
  'camera-control': {
    id: 'camera-control',
    requires: capabilities => capabilities.video.textToVideo,
    recommended: 'doubao-seedance-2-5-260628',
    controls: [
      {
        key: 'movement',
        label: 'Camera movement',
        choices: [
          { value: 'push-in', label: 'Push in', prompt: 'slow steady dolly push-in toward the subject' },
          { value: 'pull-out', label: 'Pull out', prompt: 'smooth pull-back reveal widening to show the full scene' },
          { value: 'orbit', label: 'Orbit', prompt: 'continuous smooth 360-degree camera orbit around the subject' },
          { value: 'pan', label: 'Pan', prompt: 'fluid horizontal camera pan across the scene' },
          { value: 'crane-up', label: 'Crane up', prompt: 'sweeping crane shot rising upward' },
          { value: 'drone', label: 'Aerial drone', prompt: 'cinematic aerial drone tracking shot' },
          { value: 'static', label: 'Locked tripod', prompt: 'locked tripod static camera with all motion inside the frame' },
        ],
      },
      {
        key: 'pace',
        label: 'Motion pace',
        choices: [
          { value: 'slow', label: 'Slow cinematic', prompt: 'slow, deliberate cinematic pacing' },
          { value: 'smooth', label: 'Steady smooth', prompt: 'steady, balanced natural motion' },
          { value: 'dynamic', label: 'Dynamic', prompt: 'energetic, dynamic camera momentum' },
        ],
      },
    ],
  },
  'multi-shot': {
    id: 'multi-shot',
    requires: capabilities => capabilities.video.textToVideo,
    recommended: 'doubao-seedance-2-5-260628',
    defaultDuration: 10,
    controls: [
      {
        key: 'shots',
        label: 'Shot count',
        defaultValue: '3',
        choices: [
          { value: '2', label: '2 shots', prompt: 'a cohesive 2-shot sequence' },
          { value: '3', label: '3 shots', prompt: 'a cohesive 3-shot narrative sequence' },
          { value: '4', label: '4 shots', prompt: 'a cohesive 4-shot storyboard sequence' },
        ],
      },
      {
        key: 'style',
        label: 'Shot progression',
        choices: [
          { value: 'narrative', label: 'Wide → Medium → Close-up', prompt: 'progressing from an establishing wide shot to medium action and an intimate close-up' },
          { value: 'cut', label: 'Clean editorial cuts', prompt: 'connected by crisp editorial cuts keeping subject, wardrobe, and lighting consistent across shots' },
          { value: 'match', label: 'Match-cut flow', prompt: 'linked by seamless visual match cuts with unified color grading and atmosphere' },
        ],
      },
    ],
  },
};

export type VideoFeatureChoices = Record<string, string>;

export function defaultVideoFeatureChoice(control: VideoFeatureControl): VideoFeatureChoice {
  return (control.defaultValue ? control.choices.find(choice => choice.value === control.defaultValue) : undefined) ?? control.choices[0];
}

export function defaultVideoFeatureChoices(feature: VideoFeatureId): VideoFeatureChoices {
  return Object.fromEntries(videoFeatures[feature].controls.map(control => [control.key, defaultVideoFeatureChoice(control).value]));
}

export function videoFeaturePrompt(feature: VideoFeatureId, prompt: string, choices: VideoFeatureChoices = {}): string {
  const userText = prompt.trim();
  return userText ? videoFeaturePromptPrefix(feature, choices) + userText : '';
}

export function videoFeaturePromptPrefix(feature: VideoFeatureId, choices: VideoFeatureChoices = {}): string {
  const spec = videoFeatures[feature];
  const parts = spec.controls.map(control => {
    const selected = control.choices.find(choice => choice.value === choices[control.key]) ?? defaultVideoFeatureChoice(control);
    return selected.prompt;
  });
  if (feature === 'camera-control') {
    return `Camera direction: ${parts.join(', ')}. Scene: `;
  }
  return `Multi-shot direction: ${parts.join(', ')}. Story: `;
}

/** Pure capability check (provider-agnostic): whether a model can run this video feature. */
export function videoFeatureCapable(feature: VideoFeatureId, model: Model): boolean {
  return model.modality === 'video' && videoFeatures[feature].requires(modelCapabilities(model));
}

/** Studio feature eligibility: OpenDesign route plus the required model capabilities. */
export function videoFeatureSupported(feature: VideoFeatureId, model: Model): boolean {
  return isOpenDesignProvider(model.provider) && videoFeatureCapable(feature, model);
}

function durationFieldSupports(field: GenerationOption, target: number): boolean {
  if (field.kind === 'number') {
    return (field.min === undefined || target >= field.min) && (field.max === undefined || target <= field.max);
  }
  return Boolean(field.choices?.some(choice => Number(choice.value) === target));
}

export function videoFeatureParameters(
  feature: VideoFeatureId,
  model: Pick<Model, 'provider' | 'modelId'> & Partial<Model>,
): Record<string, unknown> {
  if (!isOpenDesignProvider(model.provider)) return {};
  const spec = videoFeatures[feature];
  const meta = openDesignVideoById.get(model.modelId);
  const full = model.modality === 'video' ? (model as Model) : undefined;
  const options = full ? (full.generationOptions ?? generationOptions(full)) : undefined;
  const params: Record<string, unknown> = {};

  if (spec.defaultDuration !== undefined) {
    const durationField = options?.fields.find(item => item.key === 'duration');
    if (durationField) {
      // Honor the published duration schema strictly; never override it with static fallback bounds.
      if (durationFieldSupports(durationField, spec.defaultDuration)) params.duration = spec.defaultDuration;
    } else if (meta && spec.defaultDuration >= meta.durations.min && spec.defaultDuration <= meta.durations.max) {
      params.duration = spec.defaultDuration;
    }
  }
  return params;
}
