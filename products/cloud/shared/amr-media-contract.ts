import type { MediaModelLimits, Model } from './gateway.ts';

/**
 * TRANSITIONAL AMR MEDIA CONTRACT REGISTRY (PRE-SDK CONSOLIDATION LAYER)
 *
 * Verified against `core/amr` `origin/main` (`5bfe024ec`, 2026-12-08) and live OpenDesign catalog.
 *
 * Architectural boundary — **ADR 0005 native catalog only (OPEND-5839 `expand=schema` retired)**:
 *   - Image and video capabilities (`edits`, `max_input_images`, `profiles`, `sizes`, `quality`,
 *     `durations`, `resolutions`, `ratios`, `audio`) come directly from `GET /api/v1/media/models`
 *     (ADR 0005), which is backed by the exact same AMR catalog table enforced by
 *     `services/api/src/media/generation.ts` and `video.ts`.
 *   - Audio, 3D, and World models return `capabilities: {}` under ADR 0005, and a small number of
 *     video/image constraints (`audio_locked_on`, first-frame adaptive ratio, measured image edit
 *     reference caps) are not exposed in ADR 0005 `capabilities`.
 *   - ALL transitional per-model rules live in this single frozen registry so nothing leaks across
 *     the codebase and retiring this layer when the official multimodal SDK lands is a clean swap:
 *       1. Verified speech voices (`byteplus-tts-2` `*_uranus_bigtts`, `elevenlabs-v3` premade).
 *       2. Measured OpenDesign `/images/edits` reference caps.
 *       3. Video missing-field fallbacks (always-on / toggleable native audio, first-frame ratio).
 *       4. Spatial (3D / World) contracts: display labels, executable operations, prompt limits,
 *          browser-safe mesh face-count bounds (`hy-3d-3.6`), discoverable parameters, and
 *          declarative post-processing preflight requirements.
 *
 * Maintenance / SDK retirement:
 *   - If you change parsed catalog output here, also bump `ACCOUNT_MEDIA_CATALOG_SCHEMA_VERSION`
 *     (`gateway/account.ts`) and `CLOUD_CATALOG_SCHEMA_VERSION` (`gateway/service.ts`).
 *   - Once R&D delivers the official multimodal SDK, retire this file alongside the legacy AMR
 *     transport in `gateway/opendesign*.ts` and `gateway/account.ts`.
 */

const ELEVENLABS_MUSIC_PROMPT_LIMIT = 4100;

export class MusicPromptTooLongError extends Error {}

export function assertAmrMusicPromptLength(modelId: string, prompt: string): void {
  // Match the provider's Unicode character count, including non-BMP characters.
  if (modelId === 'elevenlabs-music-v2' && Array.from(prompt).length > ELEVENLABS_MUSIC_PROMPT_LIMIT) {
    throw new MusicPromptTooLongError(`ElevenLabs Music prompt must be at most ${ELEVENLABS_MUSIC_PROMPT_LIMIT} characters.`);
  }
}

export type AmrSpeechVoice = {
  readonly value: string;
  readonly label: string;
  readonly previewUrl?: string;
};

export type AmrVideoAudioFallback = 'always_on' | 'toggle_on';

export type AmrSpatialParameter = {
  readonly key: string;
  readonly type?: string;
  readonly enum?: readonly (string | number | boolean)[];
  readonly default?: string | number | boolean;
  readonly min?: number;
  readonly max?: number;
  readonly required?: boolean;
  readonly description?: string;
};

export type AmrSpatialMeshFaceParam = {
  readonly key: 'face_count' | 'face_limit';
  readonly min: number;
  readonly max: number;
  readonly defaultValue?: number;
};

export type AmrSpatialOperationRequirement = {
  /** Keys inside `parameters` unconditionally required for this operation. */
  readonly requiredParams?: readonly string[];
  /** Groups of keys inside `parameters` where at least one group must be completely present. */
  readonly anyOfParams?: readonly (readonly string[])[];
  /** Per-operation prompt character limit when tighter than `limits.max_prompt_length`. */
  readonly maxPromptLength?: number;
};

export type AmrSpatialFallback = {
  readonly kind: '3d_generations' | 'world_generations';
  readonly displayName: string;
  readonly operations: readonly string[];
  readonly limits?: Readonly<Pick<MediaModelLimits, 'max_prompt_length' | 'motion_max_prompt_length'>>;
  readonly meshFaceParam?: AmrSpatialMeshFaceParam;
  readonly parameters?: readonly AmrSpatialParameter[];
  readonly operationRequirements?: Readonly<Record<string, AmrSpatialOperationRequirement>>;
};

// ── 1. Verified Speech Voices (ADR 0005 returns `{}` for audio_speech) ───────

export const AMR_VERIFIED_SPEECH_VOICES: Readonly<Record<string, readonly AmrSpeechVoice[]>> = Object.freeze({
  'byteplus-tts-2': Object.freeze([
    Object.freeze({ value: 'zh_female_vv_uranus_bigtts', label: 'Vivi · Chinese female' }),
    Object.freeze({ value: 'zh_male_m191_uranus_bigtts', label: 'Kian · Chinese male' }),
    Object.freeze({ value: 'zh_female_xiaohe_uranus_bigtts', label: 'Mindy · Chinese female' }),
    Object.freeze({ value: 'zh_female_xiaoxue_uranus_bigtts', label: 'Lyla · Chinese female' }),
    Object.freeze({ value: 'zh_female_liuchangnv_uranus_bigtts', label: 'Pearl · Chinese female' }),
    Object.freeze({ value: 'zh_female_tianmeitaozi_uranus_bigtts', label: 'Freya · Chinese female' }),
    Object.freeze({ value: 'zh_female_yuanqi_uranus_bigtts', label: 'Daisy · Chinese female' }),
    Object.freeze({ value: 'en_female_stokie_uranus_bigtts', label: 'Stokie · English female' }),
    Object.freeze({ value: 'en_male_tim_uranus_bigtts', label: 'Tim · English male' }),
    Object.freeze({ value: 'en_female_jenny_uranus_bigtts', label: 'Jenny · English female' }),
  ]),
  'elevenlabs-v3': Object.freeze([
    Object.freeze({ value: '21m00Tcm4TlvDq8ikWAM', label: 'Rachel · Female', previewUrl: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/21m00Tcm4TlvDq8ikWAM/df6788f9-5c96-470d-8312-aab3b3d8f50a.mp3' }),
    Object.freeze({ value: 'JBFqnCBsd6RMkjVDRZzb', label: 'George · Male', previewUrl: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/JBFqnCBsd6RMkjVDRZzb/e6206d1a-0721-4787-aafb-06a6e705cac5.mp3' }),
    Object.freeze({ value: 'EXAVITQu4vr4xnSDxMaL', label: 'Sarah · Female', previewUrl: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/EXAVITQu4vr4xnSDxMaL/01a3e33c-6e99-4ee7-8543-ff2216a32186.mp3' }),
    Object.freeze({ value: 'pNInz6obpgDQGcFmaJgB', label: 'Adam · Male', previewUrl: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/pNInz6obpgDQGcFmaJgB/d6905d7a-dd26-4187-bfff-1bd3a5ea7cac.mp3' }),
    Object.freeze({ value: 'nPczCjzI2devNBz1zQrb', label: 'Brian · Male', previewUrl: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/nPczCjzI2devNBz1zQrb/2dd3e72c-4fd3-42f1-93ea-abc5d4e5aa1d.mp3' }),
    Object.freeze({ value: 'pFZP5JQG7iQjIQuC4Bku', label: 'Lily · Female', previewUrl: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/pFZP5JQG7iQjIQuC4Bku/89b68b35-b3dd-4348-a84a-a3c13a3c2b30.mp3' }),
  ]),
});

/** Return a mutable copy of verified speech voices for a known AMR speech model, if registered. */
export function getAmrVerifiedSpeechVoices(modelId: unknown): { value: string; label: string; previewUrl?: string }[] | undefined {
  if (typeof modelId !== 'string' || !Object.hasOwn(AMR_VERIFIED_SPEECH_VOICES, modelId)) return undefined;
  return AMR_VERIFIED_SPEECH_VOICES[modelId].map(v => ({ ...v }));
}

// ── 2. Measured Image Edit Reference Caps ────────────────────────────────────

/**
 * Fallback OpenDesign `/images/edits` reference image caps used ONLY when the live catalogue omits
 * `max_input_images`. Explicit server-published `max_input_images` (including `0`) always wins.
 */
const AMR_IMAGE_REFERENCE_CAPS: Readonly<Record<string, number>> = Object.freeze({
  'gpt-image-2.6-sunburst': 16,
  'gpt-image-2.6-flare': 16,
  'seedream-5.0': 5,
  'seedream-5.0-flash': 10,
  'seedream-5.0-pro': 5,
  'seedream-5.5': 10,
});

export function getAmrImageReferenceCap(modelId: unknown): number | undefined {
  if (typeof modelId !== 'string') return undefined;
  return Object.hasOwn(AMR_IMAGE_REFERENCE_CAPS, modelId) ? AMR_IMAGE_REFERENCE_CAPS[modelId] : undefined;
}

/** Edit-capable image models accept references; video models with input images accept a first frame. */
export function amrInputCapabilities(row: Record<string, unknown>, provider: 'opendesign' | 'account' = 'opendesign'): Partial<Model> {
  const capabilities = row.capabilities && typeof row.capabilities === 'object' && !Array.isArray(row.capabilities) ? row.capabilities as Record<string, unknown> : undefined;
  if (!capabilities) return {};
  if (row.kind === 'image' && capabilities.max_input_images === 0) {
    return {
      nativeOptions: capabilities,
      maxInputImages: 0,
      ...(provider === 'opendesign' || capabilities.edits === true ? { supportsImageReference: false } : {}),
    };
  }
  const max = Number.isInteger(capabilities.max_input_images) && (capabilities.max_input_images as number) > 0 ? capabilities.max_input_images as number : undefined;
  if (row.kind === 'image' && capabilities.edits === true) {
    const cap = max ?? (provider === 'opendesign' ? getAmrImageReferenceCap(row.model) ?? 1 : undefined);
    return { nativeOptions: capabilities, supportsImageReference: true, ...(cap !== undefined ? { maxInputImages: cap } : {}) };
  }
  if (row.kind === 'video' && max) return { nativeOptions: capabilities, maxInputImages: max };
  return { nativeOptions: capabilities, ...(provider === 'opendesign' && row.kind === 'image' && capabilities.edits === false ? { supportsImageReference: false } : {}) };
}

// OPEND-9705: Pilot validates a narrower Flare quality enum than some AMR catalogs.
export const FLARE_TOOL_QUALITIES = ['low', 'medium'] as const;

export function isFlareImage(model: Model): boolean {
  return model.modality === 'image' && ['opendesign', 'account'].includes(model.provider)
    && model.modelId === 'gpt-image-2.6-flare';
}

// ── 3. Video Missing-Field Fallbacks ─────────────────────────────────────────

/**
 * Fallback audio behavior when a video model omits `capabilities.audio`.
 * - `wan-2.7`: AMR's first-release video adapter rejects `generate_audio=false` (locked on).
 * - `magi-2`: Sand.ai native audio rejects `generate_audio=false` (locked on).
 * - Seedance 2.5 and 2.6: toggleable native audio defaulting to on.
 */
const AMR_VIDEO_AUDIO_FALLBACKS: Readonly<Record<string, AmrVideoAudioFallback>> = Object.freeze({
  'wan-2.7': 'always_on',
  'magi-2': 'always_on',
  'doubao-seedance-2-6-261215': 'toggle_on',
  'doubao-seedance-2-5-260628': 'toggle_on',
  'doubao-seedance-2-5-flash-261115': 'toggle_on',
});

export function getAmrVideoAudioFallback(modelId: unknown): AmrVideoAudioFallback | undefined {
  if (typeof modelId !== 'string') return undefined;
  return Object.hasOwn(AMR_VIDEO_AUDIO_FALLBACKS, modelId) ? AMR_VIDEO_AUDIO_FALLBACKS[modelId] : undefined;
}

/**
 * Video models whose first-frame mode derives output ratio from the input image (`adaptive`).
 */
const AMR_FIRST_FRAME_RATIO_MODELS = new Set<string>([
  'wan-2.7',
  'doubao-seedance-2-6-261215',
  'doubao-seedance-2-5-260628',
  'doubao-seedance-2-5-flash-261115',
]);

function isAmrFirstFrameRatioModel(modelId: unknown): boolean {
  return typeof modelId === 'string' && AMR_FIRST_FRAME_RATIO_MODELS.has(modelId);
}

// Seedance 2.6 permits fixed ratios for reference images. Only frame roles constrain geometry.
function amrRequiresFrameRoleForRatio(modelId: string): boolean {
  return modelId === 'doubao-seedance-2-6-261215';
}

// Resolved library references carry modality. The composer and adapter mark clips with isVideo.
export type GenerationImageInput = boolean | readonly { role?: string; modality?: string; isVideo?: boolean }[];

export function hasGenerationImage(input: GenerationImageInput): boolean {
  // The gateway resolves parameters before the library validates each reference.
  return typeof input === 'boolean' ? input : input.some(ref => isRecord(ref) && !ref.isVideo && ref.modality !== 'video');
}

/** Keep pinned roles separate from parameters.images, which contains provider asset IDs. */
export function usesInputImageRatio(
  model: Pick<Model, 'provider' | 'modality' | 'modelId' | 'defaults' | 'nativeOptions'>,
  input: GenerationImageInput,
  parameters: Record<string, unknown> = {},
): boolean {
  if (model.modality !== 'video') {
    return false;
  }
  const explicitAdaptiveFlag = typeof model.nativeOptions?.first_frame_requires_adaptive_ratio === 'boolean'
    ? model.nativeOptions.first_frame_requires_adaptive_ratio
    : typeof model.nativeOptions?.firstFrameRequiresAdaptiveRatio === 'boolean'
      ? model.nativeOptions.firstFrameRequiresAdaptiveRatio
      : undefined;
  const openDesignAllowlisted = ['opendesign', 'account'].includes(model.provider) && isAmrFirstFrameRatioModel(model.modelId);
  const requiresAdaptive = explicitAdaptiveFlag ?? openDesignAllowlisted;
  if (!requiresAdaptive) {
    return false;
  }
  const images = { ...model.defaults, ...parameters }.images;
  const isFrame = (image: unknown) => isRecord(image) && (image.role === 'first_frame' || image.role === 'last_frame');
  if (Array.isArray(images) && images.some(isFrame)) return true;
  if (!hasGenerationImage(input)) return false;
  if (openDesignAllowlisted && !amrRequiresFrameRoleForRatio(model.modelId) && explicitAdaptiveFlag === undefined) {
    return true;
  }
  if (typeof input === 'boolean') {
    const hasExplicitNonFrameImages = Array.isArray(images)
      && images.length > 0
      && images.every(image => isRecord(image) && typeof image.role === 'string' && !isFrame(image));
    return input && !hasExplicitNonFrameImages;
  }
  // A single legacy pin without a role is sent as first_frame by the video adapters.
  return input.some(isFrame) || (input.length === 1 && !input[0]?.role);
}

// ── 4. Spatial (3D & World) Contracts (ADR 0005 returns `{}`) ────────────────

/** Formats accepted and advertised by OpenGame `3d-asset` (Three.js binary `.glb` import only). */
export const AMR_SPATIAL_GLB_FORMATS: readonly string[] = Object.freeze(['GLB']);

/**
 * Transitional contracts for known AMR 3D/World models (aligned with `gateway/opendesign-3d.ts`).
 * Operations and prompt limits are applied ONLY when the live server row omits them — explicit
 * server values (including empty `operations: []`) always win.
 */
export const AMR_SPATIAL_FALLBACKS: Readonly<Record<string, AmrSpatialFallback>> = Object.freeze({
  'tripo-3.0': Object.freeze({
    kind: '3d_generations',
    displayName: 'Tripo 3D v3 (GLB + PBR + optional rig/retarget)',
    operations: Object.freeze([
      'text_to_model',
      'image_to_model',
      'multiview_to_model',
      'rig',
      'retarget',
      'rig_retarget',
      'decimate',
      'texture',
      'convert',
      'segment',
      'smartsegment',
      'complete',
      'uv',
      'edit',
    ]),
  }),
  'hy-3d-3.6': Object.freeze({
    kind: '3d_generations',
    displayName: 'Hunyuan 3D 3.6 (GLB/OBJ/FBX + PBR + Retopo/Rig)',
    operations: Object.freeze([
      'text_to_model',
      'image_to_model',
      'multiview_to_model',
      'retopology',
      'component',
      'texture',
      'uv',
      'rig',
      'motion',
      'format',
    ]),
    limits: Object.freeze({ max_prompt_length: 1024, motion_max_prompt_length: 128 }),
    meshFaceParam: Object.freeze({
      key: 'face_count',
      min: 1000,
      max: 2_000_000,
      defaultValue: 2_000_000,
    }),
    parameters: Object.freeze([
      Object.freeze({
        key: 'face_count',
        type: 'integer',
        min: 1000,
        max: 2_000_000,
        default: 2_000_000,
        description: 'Target polygon count (base generation ops text_to_model / image_to_model / multiview_to_model only; 3d-asset clamps to browser-safe <=30,000)',
      }),
      Object.freeze({
        key: 'face_level',
        type: 'string',
        enum: Object.freeze(['low', 'medium', 'high']),
        description: 'Target mesh density level for retopology (hy-3d-retopology)',
      }),
      Object.freeze({ key: 'enable_pbr', type: 'boolean', default: false, description: 'Generate PBR maps' }),
      Object.freeze({ key: 'tex_res', type: 'string', enum: Object.freeze(['2k', '4k', '8k']), default: '4k' }),
      Object.freeze({
        key: 'result_format',
        type: 'string',
        enum: AMR_SPATIAL_GLB_FORMATS,
        default: 'GLB',
        description: 'Output mesh format (3d-asset imports binary GLB only)',
      }),
      Object.freeze({
        key: 'format',
        type: 'string',
        enum: AMR_SPATIAL_GLB_FORMATS,
        description: 'Target format for format conversion (3d-asset imports binary GLB only)',
      }),
      Object.freeze({ key: 'original_model_task_id', type: 'string', description: 'Upstream task ID for post-processing chaining' }),
    ]),
    operationRequirements: Object.freeze({
      retopology: Object.freeze({ anyOfParams: Object.freeze([Object.freeze(['file_3d']), Object.freeze(['original_model_task_id'])]) }),
      component: Object.freeze({ anyOfParams: Object.freeze([Object.freeze(['file']), Object.freeze(['original_model_task_id'])]) }),
      texture: Object.freeze({ anyOfParams: Object.freeze([Object.freeze(['file_3d']), Object.freeze(['original_model_task_id'])]) }),
      uv: Object.freeze({ anyOfParams: Object.freeze([Object.freeze(['file']), Object.freeze(['original_model_task_id'])]) }),
      format: Object.freeze({
        requiredParams: Object.freeze(['format']),
        anyOfParams: Object.freeze([Object.freeze(['file']), Object.freeze(['original_model_task_id'])]),
      }),
      motion: Object.freeze({ maxPromptLength: 128 }),
    }),
  }),
  'worldlabs-atlas': Object.freeze({
    kind: 'world_generations',
    displayName: 'World Labs Atlas v2 (Scene frames, RGB-D, Splats & Mesh)',
    operations: Object.freeze([
      'atlasTextToImage',
      'images2PosedRGBD',
      'atlasGenerate',
      'atlasChisel',
      'posedImages2Splats',
      'splats2Mesh',
    ]),
  }),
});

export function getAmrSpatialFallbackLabel(modelId: unknown): string | undefined {
  if (typeof modelId !== 'string' || !Object.hasOwn(AMR_SPATIAL_FALLBACKS, modelId)) return undefined;
  return AMR_SPATIAL_FALLBACKS[modelId].displayName;
}

export function getAmrSpatialMeshFaceParam(modelId: unknown): AmrSpatialMeshFaceParam | undefined {
  if (typeof modelId !== 'string' || !Object.hasOwn(AMR_SPATIAL_FALLBACKS, modelId)) return undefined;
  return AMR_SPATIAL_FALLBACKS[modelId].meshFaceParam;
}

export function getAmrSpatialParameters(modelId: unknown): AmrSpatialParameter[] | undefined {
  if (typeof modelId !== 'string' || !Object.hasOwn(AMR_SPATIAL_FALLBACKS, modelId)) return undefined;
  const params = AMR_SPATIAL_FALLBACKS[modelId].parameters;
  if (!params?.length) return undefined;
  return params.map(param => ({
    ...param,
    ...(param.enum ? { enum: [...param.enum] } : {}),
  }));
}

export function getAmrSpatialOperationRequirement(
  modelId: unknown,
  operation: unknown,
): AmrSpatialOperationRequirement | undefined {
  if (typeof modelId !== 'string' || typeof operation !== 'string') return undefined;
  if (!Object.hasOwn(AMR_SPATIAL_FALLBACKS, modelId)) return undefined;
  const reqs = AMR_SPATIAL_FALLBACKS[modelId].operationRequirements;
  if (!reqs || !Object.hasOwn(reqs, operation)) return undefined;
  return reqs[operation];
}

// ── 5. Pure Missing-Field Patch Helper (Server Always Wins When Present) ─────

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) return value.map(cloneValue) as unknown as T;
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = cloneValue(v);
    return out as T;
  }
  return value;
}

function serverDeclaredSpatialOperations(row: Record<string, unknown>): boolean {
  // Explicit arrays (even empty `[]`) are authoritative server declarations.
  if (Array.isArray(row.operations)) return true;
  if (isRecord(row.capabilities) && Array.isArray(row.capabilities.operations)) return true;
  return false;
}

/**
 * Fill missing spatial fallback fields (`operations`, `limits.max_prompt_length`,
 * `limits.motion_max_prompt_length`) for known AMR 3D/World models without ever overriding
 * well-formed or explicit server values.
 */
export function applyAmrSpatialRowPatch(rawRow: unknown): unknown {
  if (!isRecord(rawRow) || typeof rawRow.model !== 'string') return rawRow;
  if (!Object.hasOwn(AMR_SPATIAL_FALLBACKS, rawRow.model)) return rawRow;
  const fallback = AMR_SPATIAL_FALLBACKS[rawRow.model];
  if (rawRow.kind !== fallback.kind) return rawRow;

  const hasOps = serverDeclaredSpatialOperations(rawRow);
  const serverLimits = isRecord(rawRow.limits) ? rawRow.limits : undefined;
  const serverHasPromptLimit = typeof serverLimits?.max_prompt_length === 'number' && serverLimits.max_prompt_length > 0;
  const serverHasMotionPromptLimit = typeof serverLimits?.motion_max_prompt_length === 'number' && serverLimits.motion_max_prompt_length > 0;
  const needsPromptFallback = fallback.limits?.max_prompt_length !== undefined && !serverHasPromptLimit;
  const needsMotionPromptFallback = fallback.limits?.motion_max_prompt_length !== undefined && !serverHasMotionPromptLimit;

  if (hasOps && !needsPromptFallback && !needsMotionPromptFallback) return rawRow;

  const nextLimits = (needsPromptFallback || needsMotionPromptFallback)
    ? {
        ...(serverLimits ? cloneValue(serverLimits) : {}),
        ...(needsPromptFallback ? { max_prompt_length: fallback.limits!.max_prompt_length } : {}),
        ...(needsMotionPromptFallback ? { motion_max_prompt_length: fallback.limits!.motion_max_prompt_length } : {}),
      }
    : undefined;

  return {
    ...rawRow,
    ...(!hasOps ? { operations: [...fallback.operations] } : {}),
    ...(nextLimits ? { limits: nextLimits } : {}),
  };
}
