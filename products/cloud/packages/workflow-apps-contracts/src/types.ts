/**
 * Shared contract for OpenDesign Workflow Apps (`/apps/:slug`).
 *
 * Pure TypeScript definitions and constants shared across:
 * - `services/workflow-apps-api` (independent cloud API + worker)
 * - `packages/workflow-apps-web` (independent self-hosted SPA)
 * - `studio/` (thin iframe host shell + legacy fallback during cutover)
 */

export const WORKFLOW_APPS_API_PREFIX = '/api/workflow-apps';
export const WORKFLOW_APPS_UI_PREFIX = '/workflow-apps-ui';

export function workflowAppsStandaloneApiPath(suffix = ''): string {
  if (!suffix) return WORKFLOW_APPS_API_PREFIX;
  return `${WORKFLOW_APPS_API_PREFIX}${suffix.startsWith('/') ? suffix : `/${suffix}`}`;
}

export function workflowAppsUiPath(slug?: string | null, query?: Record<string, string | undefined>): string {
  const cleanSlug = typeof slug === 'string' && /^[\w-]+$/.test(slug.trim()) ? slug.trim() : 'drama-ad';
  const base = `${WORKFLOW_APPS_UI_PREFIX}/${encodeURIComponent(cleanSlug)}`;
  if (!query) return base;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string' && value.length > 0) {
      params.set(key, value);
    }
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export const MAX_BATCH_ITEMS = 60;

export const WORKFLOW_APP_UI_MODES = ['drama_ad_workbench', 'schema_form', 'design_share'] as const;
export type WorkflowAppUiMode = (typeof WORKFLOW_APP_UI_MODES)[number];

export const WORKFLOW_APP_ORCHESTRATOR_KINDS = ['drama_ad', 'atomic_chain'] as const;
export type WorkflowAppOrchestratorKind = (typeof WORKFLOW_APP_ORCHESTRATOR_KINDS)[number];

export const WORKFLOW_APP_VISIBILITIES = ['unlisted_link', 'public', 'workspace'] as const;
export type WorkflowAppVisibility = (typeof WORKFLOW_APP_VISIBILITIES)[number];

export const WORKFLOW_APP_RUN_MODES = ['auto', 'confirm_turnaround'] as const;
export type WorkflowAppRunMode = (typeof WORKFLOW_APP_RUN_MODES)[number];

export const WORKFLOW_APP_QUEUE_SCOPES = ['team', 'mine'] as const;
export type WorkflowAppQueueScope = (typeof WORKFLOW_APP_QUEUE_SCOPES)[number];

export const WORKFLOW_APP_RUN_STATUSES = [
  'queued',
  'running',
  'awaiting_confirmation',
  'succeeded',
  'failed',
  'cancelled',
] as const;
export type WorkflowAppRunStatus = (typeof WORKFLOW_APP_RUN_STATUSES)[number];

export const WORKFLOW_APP_STEP_STATUSES = [
  'pending',
  'running',
  'awaiting_confirmation',
  'succeeded',
  'failed',
  'skipped',
] as const;
export type WorkflowAppStepStatus = (typeof WORKFLOW_APP_STEP_STATUSES)[number];

export interface DramaAdModelPreset {
  readonly id: string;
  readonly label: string;
  readonly modelId: string;
  readonly fallbackModelIds?: readonly string[];
  readonly resolution: string;
  readonly discountBadge: string;
  readonly useCase: string;
  readonly castUsd: number;
  readonly videoUsd: number;
  readonly shotUsd: number;
}

export const DRAMA_AD_MODEL_PRESETS: readonly DramaAdModelPreset[] = [
  {
    id: 'seedance26',
    label: 'Seedance 2.6 · 720P',
    modelId: 'doubao-seedance-2-6-261215',
    fallbackModelIds: ['doubao-seedance-2-5-260628', 'doubao-seedance-2-5-flash-261115'],
    resolution: '720P',
    discountBadge: '45% off · Best value',
    useCase: 'High-volume feed ad scaling',
    castUsd: 0.04,
    videoUsd: 0.38,
    shotUsd: 0.07,
  },
  {
    id: 'magi2',
    label: 'Magi 2 · 1080P Flagship',
    modelId: 'magi-2',
    fallbackModelIds: ['doubao-seedance-2-5-260628'],
    resolution: '1080P',
    discountBadge: 'Direct flagship',
    useCase: 'Expressive acting & food macro',
    castUsd: 0.04,
    videoUsd: 0.64,
    shotUsd: 0.11,
  },
  {
    id: 'seedance25_flash',
    label: 'Seedance 2.5 Flash · Fast Draft',
    modelId: 'doubao-seedance-2-5-flash-261115',
    fallbackModelIds: ['doubao-seedance-2-5-260628'],
    resolution: '720P',
    discountBadge: 'Fastest draft',
    useCase: 'Low-cost script testing',
    castUsd: 0.04,
    videoUsd: 0.26,
    shotUsd: 0.05,
  },
];

export function findDramaAdModelPreset(id?: string): DramaAdModelPreset {
  if (id === 'seedance25') return DRAMA_AD_MODEL_PRESETS[0];
  if (id === 'minimax_h3') return DRAMA_AD_MODEL_PRESETS[2];
  return DRAMA_AD_MODEL_PRESETS.find((item) => item.id === id) ?? DRAMA_AD_MODEL_PRESETS[0];
}

export function estimateDramaVideoUsd(
  preset: Pick<DramaAdModelPreset, 'shotUsd' | 'videoUsd'>,
  shots?: number,
): number {
  return shots && Number.isInteger(shots) && shots > 0 ? Number((shots * preset.shotUsd).toFixed(2)) : preset.videoUsd;
}

export interface DramaAdCostEstimate {
  readonly modelPresetId: string;
  readonly count: number;
  readonly mode: WorkflowAppRunMode;
  readonly unitCastUsd: number;
  readonly unitVideoUsd: number;
  readonly unitShotUsd: number;
  readonly stageNowUsd: number;
  readonly remainingAfterApprovalUsd: number;
  readonly totalUsd: number;
}

export function estimateDramaAdCost(input: { readonly sceneCount?: number } & (
  | { readonly mode: WorkflowAppRunMode; readonly modelPresetId?: string; readonly count: number }
  | { readonly mode: WorkflowAppRunMode; readonly preset: DramaAdModelPreset; readonly shotCounts: readonly number[] }),
): DramaAdCostEstimate {
  const preset = 'preset' in input ? input.preset : findDramaAdModelPreset(input.modelPresetId);
  const count = 'shotCounts' in input ? input.shotCounts.length : Math.max(0, Math.min(MAX_BATCH_ITEMS, Math.floor(input.count)));
  // Only scripts without a local plan use the per-ad video estimate.
  const video = 'shotCounts' in input
    ? input.shotCounts.reduce((sum, shots) => sum + estimateDramaVideoUsd(preset, shots), 0)
    : count * preset.videoUsd;
  const scenes = Math.min(count, Math.max(0, Math.floor(input.sceneCount || 0)));
  const cast = (count + scenes) * preset.castUsd;
  const totalUsd = Number((cast + video).toFixed(2));
  const review = input.mode === 'confirm_turnaround';
  const stageNowUsd = review ? Number(cast.toFixed(2)) : totalUsd;
  const remainingAfterApprovalUsd = review ? Number(video.toFixed(2)) : 0;
  return {
    modelPresetId: preset.id,
    count,
    mode: input.mode,
    unitCastUsd: preset.castUsd,
    unitVideoUsd: preset.videoUsd,
    unitShotUsd: preset.shotUsd,
    stageNowUsd,
    remainingAfterApprovalUsd,
    totalUsd,
  };
}

export interface WorkflowAppFieldOption {
  readonly label: string;
  readonly value: string;
}

export interface WorkflowAppField {
  readonly key: string;
  readonly label: string;
  readonly type: 'text' | 'textarea' | 'select';
  readonly required?: boolean;
  readonly placeholder?: string;
  readonly defaultValue?: string;
  readonly options?: readonly WorkflowAppFieldOption[];
}

export interface WorkflowAppAtomicStepSpec {
  readonly id: string;
  readonly label: string;
  readonly kind: 'llm' | 'image' | 'video' | 'stitch';
  readonly model?: string;
  readonly promptTemplate: string;
  readonly aspectRatio?: string;
  readonly durationSec?: number;
  readonly checkpoint?: boolean;
  readonly usePreviousAssetRef?: boolean;
}

export interface WorkflowAppDramaAdConfig {
  readonly llmModel: string;
  readonly imageModel: string;
  readonly videoModel: string;
  readonly shotCount: number;
  readonly shotDurationSec: number;
  readonly aspectRatio: string;
  readonly systemPrompt: string;
  readonly turnaroundPromptPrefix: string;
  readonly shotPromptPrefix: string;
}

export interface WorkflowAppConfig {
  readonly fields?: readonly WorkflowAppField[];
  readonly steps?: readonly WorkflowAppAtomicStepSpec[];
  readonly dramaAd?: WorkflowAppDramaAdConfig;
  readonly sampleInput?: {
    readonly title: string;
    readonly script?: string;
    readonly adaptationNote?: string;
    readonly values?: Record<string, string>;
  };
}

export interface WorkflowAppDefinition {
  readonly slug: string;
  readonly name: string;
  readonly headline: string;
  readonly subtitle: string;
  readonly category: string;
  readonly uiMode: WorkflowAppUiMode;
  readonly orchestratorKind: WorkflowAppOrchestratorKind;
  readonly designShareSlug: string | null;
  readonly visibility: WorkflowAppVisibility;
  readonly published: boolean;
  readonly builtIn: boolean;
  readonly workspaceId: string | null;
  readonly createdByUserId: string | null;
  readonly config: WorkflowAppConfig;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface WorkflowAppPlanCharacter {
  readonly name: string;
  readonly appearance: string;
  readonly wardrobe: string;
}

export interface WorkflowAppPlanLine {
  readonly offscreen?: true;
  readonly speaker: string;
  readonly text: string;
  readonly startSec: number;
}

export interface WorkflowAppPlanBeat {
  readonly index: number;
  readonly durationSec: number;
  /** Optional speech direction for this shot, separate from the original template prompt. */
  readonly deliveryGuide?: string;
  readonly camera: string;
  readonly action: string;
  readonly dialogue: string;
  readonly lines?: readonly WorkflowAppPlanLine[];
  readonly visualPrompt: string;
}

/** One director reading per source slot, before any provider retry splits. */
export type DramaVoiceReading = { speaker: string; delivery: 'on' | 'off' | 'group' } | { direction: string };

export interface WorkflowAppDramaPlan {
  readonly voiceReadings?: readonly (readonly DramaVoiceReading[] | null)[];
  /** Server-side snapshot for replaying an approved smart timeline after catalog changes. */
  readonly durationChoicesSec?: readonly number[];
  readonly templateId?: 'commerce-dialogue/yam-v1' | 'commerce-dialogue' | 'commerce-dialogue/locked' | 'commerce-dialogue/feed';
  readonly title: string;
  readonly visualStyle: string;
  readonly continuityNote?: string;
  /** Standalone empty set description. Keep cast and video continuity out of this image. */
  readonly scenePrompt?: string;
  /** One-based indices of explicitly designated environment-only visual references. */
  readonly sceneReferenceIndices?: readonly number[];
  readonly productProp?: string;
  readonly turnaroundPrompt?: string;
  readonly sourceTimeline?: boolean;
  /** Version 2 uses the brisk ad cadence. Unversioned plans retain their original timing math. */
  readonly timingVersion?: 2;
  /** Missing on previously saved runs that need the legacy timing algorithm. */
  readonly timingMode?: 'smart' | 'original';
  /** Per-clip duration ceiling (< 10s) applied when planning for a shorter tier/model cap. */
  readonly maxClipSec?: number;
  readonly modelUsed?: string;
  readonly lockedKeywords?: readonly string[];
  readonly characters: readonly WorkflowAppPlanCharacter[];
  readonly beats: readonly WorkflowAppPlanBeat[];
  readonly srt: string;
}

export interface WorkflowAppRunStepRecord {
  readonly id: string;
  readonly label: string;
  readonly kind: 'llm' | 'image' | 'video' | 'stitch' | 'checkpoint';
  readonly status: WorkflowAppStepStatus;
  readonly startedAt?: string;
  readonly finishedAt?: string;
  readonly mediaJobIds?: readonly string[];
  readonly summary?: string;
  readonly error?: string;
}

export type DramaImageEditMode = 'adjust' | 'regenerate' | 'reference';

interface DramaImageDirection {
  /** A full redraw brief survives incremental edits. Restore it with the selected asset. */
  readonly redrawRequirements?: string;
  /** Only standalone visual instructions can be reused outside the photo order. */
  readonly videoDirection?: string;
}

export interface WorkflowAppTurnaroundVersion extends DramaImageDirection {
  readonly version: number;
  readonly prompt: string;
  readonly note?: string;
  readonly mediaJobId?: string;
  readonly assetId?: string;
  readonly versionId?: string;
  readonly url?: string;
  readonly createdAt: string;
}

export type DramaReviewReference = { readonly assetId: string; readonly versionId: string };
export type DramaReviewVersions = { readonly turnaround: number; readonly scene?: number };
export type DramaReviewImageEdit = {
  readonly target: 'turnaround' | 'scene';
  readonly version: number;
} & (
  | { readonly action: 'regenerate'; readonly confirmed: true; readonly mode?: DramaImageEditMode; readonly feedback?: string; readonly references?: readonly DramaReviewReference[] }
  | { readonly action: 'replace'; readonly replacement: DramaReviewReference }
  | { readonly action: 'restore'; readonly restoreVersion: number }
);

export interface WorkflowAppTurnaroundState extends DramaImageDirection {
  readonly editMode?: DramaImageEditMode;
  readonly editBase?: DramaReviewReference;
  /** Additional inputs bound only to the requested revision of this image. */
  readonly editReferences?: readonly DramaReviewReference[];
  readonly version: number;
  readonly prompt: string;
  readonly mediaJobId?: string;
  readonly assetId?: string;
  readonly versionId?: string;
  readonly url?: string;
  readonly status: WorkflowAppStepStatus;
  readonly progress?: number;
  readonly stage?: string;
  readonly confirmedAt?: string;
  readonly feedback?: string;
  readonly error?: string;
  readonly versions?: readonly WorkflowAppTurnaroundVersion[];
}

export interface WorkflowAppShotVersion {
  readonly version: number;
  readonly mediaJobId?: string;
  readonly assetId?: string;
  readonly versionId?: string;
  readonly url?: string;
  readonly createdAt: string;
}

export interface WorkflowAppShotState {
  /** Keep the existing duration and submitted model when regenerating a user-edited shot. */
  readonly promptEdited?: true;
  /** Index in the original script, retained across shorter model-specific retry clips. */
  readonly retryPart?: { readonly sourceIndex: number; readonly part: 1 | 2; readonly firstSec: number };
  readonly index: number;
  readonly slot: string;
  readonly label: string;
  readonly version: number;
  readonly durationSec: number;
  readonly camera?: string;
  readonly dialogue: string;
  readonly lines?: readonly WorkflowAppPlanLine[];
  readonly visualPrompt: string;
  readonly mediaJobId?: string;
  readonly assetId?: string;
  readonly versionId?: string;
  readonly url?: string;
  readonly status: WorkflowAppStepStatus;
  readonly progress?: number;
  readonly stage?: string;
  readonly error?: string;
  readonly statusReadFailures?: number;
  readonly versions?: readonly WorkflowAppShotVersion[];
}

export interface WorkflowAppArtifactRecord {
  readonly slot: string;
  readonly label: string;
  readonly kind: 'video' | 'image' | 'subtitle' | 'json';
  readonly mimeType: string;
  readonly assetId?: string;
  readonly versionId?: string;
  readonly storageKey?: string;
  readonly url?: string;
  readonly bytes?: number;
  readonly summary?: string;
}

export interface WorkflowAppAtomicTrace {
  readonly id: string;
  readonly stepId: string;
  readonly operation: 'template' | 'atomic_llm' | 'atomic_image' | 'atomic_video' | 'atomic_stitch';
  readonly model: string;
  readonly requestId: string;
  readonly status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly mediaJobId?: string;
  readonly detail?: string;
}

/** Per-script intake bounds. Live image models can impose tighter limits. */
export const DRAMA_VISUAL_LIMITS = { maxReferences: 6, maxRequirementChars: 1500 } as const;

export interface WorkflowAppRunInput {
  readonly title: string;
  /** Output canvas for every video in this script. Existing jobs retain portrait delivery. */
  readonly aspectRatio?: '9:16' | '16:9';
  /** Exact clip lengths accepted in the estimate. Never infer permission to add paid shots. */
  readonly adaptedDurationsSec?: readonly number[];
  /** Explicit user-selected runtime. Omit to keep script timing and automatic planning. */
  readonly targetDurationSec?: number;
  /** Pin the user's product photo across approval, rerolls and variant cloning. */
  readonly productReference?: { readonly assetId: string; readonly versionId: string };
  /** User art direction. Keep it separate from the source and its spoken lines. */
  readonly visualRequirements?: string;
  /** Pinned, one-based in prompt order. The dedicated product photo is separate. */
  readonly visualReferences?: readonly DramaReviewReference[];
  /** Immutable image version used for the environment across this script's clips and retries. */
  readonly sceneReference?: { readonly assetId: string; readonly versionId: string };
  /** Explicit opt-in. Older runs never acquire a second billable image on resume. */
  readonly generateScene?: boolean;
  readonly timingMode?: 'smart' | 'original';
  readonly script?: string;
  readonly adaptationNote?: string;
  readonly modelPresetId?: string;
  readonly imageModel?: string;
  readonly videoModel?: string;
  readonly clonedFromRunId?: string;
  readonly variantLabel?: string;
  readonly values?: Record<string, string>;
}

export type DramaSceneResult =
  | { state: 'ready'; jobId: string; reference: NonNullable<WorkflowAppRunInput['sceneReference']>; mimeType: string; sizeBytes: number }
  | { state: 'pending' | 'failed' | 'cancelled' | 'unknown'; jobId: string };

export interface WorkflowAppRunState {
  readonly steps: readonly WorkflowAppRunStepRecord[];
  readonly plan?: WorkflowAppDramaPlan;
  readonly turnaround?: WorkflowAppTurnaroundState;
  readonly scene?: WorkflowAppTurnaroundState;
  readonly shots?: readonly WorkflowAppShotState[];
  readonly outputs: Readonly<Record<string, WorkflowAppArtifactRecord>>;
  readonly traces: readonly WorkflowAppAtomicTrace[];
  readonly spentUsd?: number;
}

export interface WorkflowAppRunRecord {
  readonly runId: string;
  readonly batchId: string;
  readonly appSlug: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly title: string;
  readonly mode: WorkflowAppRunMode;
  readonly status: WorkflowAppRunStatus;
  readonly currentStep: string;
  readonly input: WorkflowAppRunInput;
  readonly state: WorkflowAppRunState;
  readonly errorMessage: string | null;
  readonly creditsCharged: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface WorkflowAppModelOption {
  readonly id: string;
  readonly modelId: string;
  readonly label: string;
  readonly modality: 'image' | 'video';
  readonly description?: string;
  readonly maxInputImages?: number;
  readonly supportsAudioToggle?: boolean;
  readonly supportedDurations?: readonly number[];
  readonly supportedRatios?: readonly string[];
  readonly defaultDurationSec?: number;
}

export interface WorkflowAppBootstrapInfo {
  /** New clients must never send a paid multi-image job to a legacy runner. */
  readonly dramaImageReview?: boolean;
  readonly workspaceId: string;
  readonly userId: string;
  readonly role: string;
  readonly concurrencyLimit: number;
  readonly activeRuns: number;
  readonly todayCompleted: number;
  readonly modelPresets: readonly DramaAdModelPreset[];
}

export interface CreateWorkflowAppInput {
  readonly slug?: string;
  readonly name: string;
  readonly headline?: string;
  readonly subtitle?: string;
  readonly category?: string;
  readonly uiMode?: WorkflowAppUiMode;
  readonly orchestratorKind?: WorkflowAppOrchestratorKind;
  readonly designShareSlug?: string | null;
  readonly visibility?: WorkflowAppVisibility;
  readonly config?: WorkflowAppConfig;
}

export interface CreateWorkflowAppBatchInput {
  readonly mode?: WorkflowAppRunMode;
  readonly modelPresetId?: string;
  readonly imageModel?: string;
  readonly videoModel?: string;
  readonly adaptationNote?: string;
  readonly items: readonly WorkflowAppRunInput[];
}

export interface CloneVariantsInput {
  readonly count: number;
  readonly scenes: readonly string[];
  readonly personas: readonly string[];
  readonly mode?: WorkflowAppRunMode;
}

const DEFAULT_DRAMA_AD_SAMPLE_SCRIPT = `Girl: Hey, what are you doing? I just bought those!

Alien: Upgrading your Earth rations. Crispy Yam Chips, 4 bags for $9.90.

Girl: Since when does an alien know about yam chips?

Alien: I researched them. Every human makes the exact same face on the first bite.

Girl: (crunches a chip, eyes lighting up) Wait... non-fried and this crispy?! I cannot stop!

Alien: Dopamine spike detected at 300 percent. I am taking one bag as an interstellar sample.

Girl: Hey! That was my last bag!

Narrator: Baked crispy yam chips, light crunch in every bite, 4 bags for $9.90 today.`;

export const DEFAULT_DRAMA_AD_CONFIG: WorkflowAppDramaAdConfig = {
  llmModel: 'gemini-3.8-flash',
  imageModel: 'seedream-5.0-flash',
  videoModel: 'doubao-seedance-2-6-261215',
  shotCount: 6,
  shotDurationSec: 5,
  aspectRatio: '9:16',
  systemPrompt:
    'You are an expert short-drama storyboard director. Faithfully read the user script in any genre or language (fairy tale, folklore, historical costume, anime, comedy, sci-fi, modern drama, app promo, or product ad). Return ONLY valid JSON with zero alteration to original dialogue lines, brand names, or price terms. Extract EVERY real character actually present in the story (short names only in the script language—never treat prose speaker clauses like "Grandmother said to Big Bad Wolf" as character names) with accurate species, age, appearance, and period/genre wardrobe. Never invent unrelated modern knitwear or cosmetic/product packaging when not mentioned in the script; if the script promotes an app or software, depict natural smartphone/screen usage instead of physical jars/boxes. Write a clean English turnaroundPrompt for a 3:2 multi-character reference sheet with STRICTLY no speech bubbles, no text labels, and no watermarks, plus coherent shots in the requested aspect ratio whose visualPrompt matches the characters, setting, and genre of the script.',
  turnaroundPromptPrefix:
    '3:2 character turnaround reference sheet on clean neutral backdrop, consistent character design, facial identity, and wardrobe across views, ultra detailed, strictly no text, no labels, no speech bubbles, no watermarks',
  shotPromptPrefix:
    'Short-drama film shot, cinematic lighting matching story genre, expressive acting and natural motion, consistent character designs from reference sheet, strictly no watermarks, no speech bubbles, no on-screen gibberish text',
};

const BUILTIN_TIMESTAMP = '2026-01-01T00:00:00.000Z';

export const BUILTIN_WORKFLOW_APPS: readonly WorkflowAppDefinition[] = [
  {
    slug: 'drama-ad',
    name: 'Feed Drama Ad Workbench',
    headline: 'Feed Drama Ad Batch Workbench',
    subtitle:
      'Batch-drop dialogue scripts, approve 3:2 character turnarounds once, and export clean cuts + raw clips + SRT for editors. Runs 24h in cloud even after closing the page.',
    category: 'Enterprise Drama Ads',
    uiMode: 'drama_ad_workbench',
    orchestratorKind: 'drama_ad',
    designShareSlug: null,
    visibility: 'public',
    published: true,
    builtIn: true,
    workspaceId: null,
    createdByUserId: null,
    config: {
      dramaAd: DEFAULT_DRAMA_AD_CONFIG,
      sampleInput: {
        title: 'Alien & Crispy Yam Chips',
        script: DEFAULT_DRAMA_AD_SAMPLE_SCRIPT,
        adaptationNote: '',
      },
    },
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    slug: 'christmas-avatar',
    name: 'Holiday Avatar Studio',
    headline: 'Describe a subject to generate a festive portrait',
    subtitle:
      'Lightweight workflow app built on OpenDesign atomic image generation, billed to each visitor workspace.',
    category: 'Social Visuals',
    uiMode: 'schema_form',
    orchestratorKind: 'atomic_chain',
    designShareSlug: null,
    visibility: 'public',
    published: true,
    builtIn: true,
    workspaceId: null,
    createdByUserId: null,
    config: {
      fields: [
        {
          key: 'subject',
          label: 'Subject Description',
          type: 'textarea',
          required: true,
          placeholder: 'Example: Smiling young woman wearing round glasses holding hot cocoa',
          defaultValue: 'Smiling young woman wearing round glasses holding warm hot cocoa',
        },
        {
          key: 'style',
          label: 'Visual Style Preset',
          type: 'select',
          required: true,
          defaultValue: 'Warm Winter Film Portrait',
          options: [
            { label: 'Warm Winter Film Portrait', value: 'Warm Winter Film Portrait' },
            { label: '3D Collectible Figurine', value: '3D Collectible Figurine' },
            { label: 'Editorial Watercolor', value: 'Editorial Watercolor' },
          ],
        },
      ],
      steps: [
        {
          id: 'avatar_image',
          label: 'Generate Festive Avatar',
          kind: 'image',
          model: 'seedream-5.0-flash',
          aspectRatio: '1:1',
          promptTemplate:
            'Festive holiday portrait avatar, {{subject}}, art style: {{style}}, soft warm bokeh fairy lights, snow sparkle, studio quality, centered composition',
        },
      ],
      sampleInput: {
        title: 'Warm Winter Film Avatar',
        values: {
          subject: 'Smiling young woman wearing round glasses holding warm hot cocoa',
          style: 'Warm Winter Film Portrait',
        },
      },
    },
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    slug: 'ecom-product-kit',
    name: 'E-Commerce Hero & Promo Clip',
    headline: 'Generate a hero visual and 9:16 promo clip from product highlights',
    subtitle:
      'Chains atomic image generation into reference-guided video generation with server-side persistence.',
    category: 'E-Commerce',
    uiMode: 'schema_form',
    orchestratorKind: 'atomic_chain',
    designShareSlug: null,
    visibility: 'public',
    published: true,
    builtIn: true,
    workspaceId: null,
    createdByUserId: null,
    config: {
      fields: [
        {
          key: 'productName',
          label: 'Product Name',
          type: 'text',
          required: true,
          placeholder: 'Example: Baked Crispy Yam Chips',
          defaultValue: 'Baked Crispy Yam Chips',
        },
        {
          key: 'sellingPoints',
          label: 'Key Selling Points & Scene',
          type: 'textarea',
          required: true,
          placeholder: 'Example: Non-fried light crunch, ideal desk and binge-watch snack',
          defaultValue: 'Non-fried light crunch, ideal desk and movie-night snack',
        },
      ],
      steps: [
        {
          id: 'hero_image',
          label: 'Generate Hero Product Shot',
          kind: 'image',
          model: 'seedream-5.0-flash',
          aspectRatio: '9:16',
          promptTemplate:
            'Commercial hero product photography of {{productName}}, highlighting {{sellingPoints}}, clean warm studio lighting, crisp textures, editorial ad composition, vertical 9:16',
        },
        {
          id: 'promo_video',
          label: 'Generate Promo Motion Clip',
          kind: 'video',
          model: 'doubao-seedance-2-6-261215',
          aspectRatio: '9:16',
          durationSec: 5,
          usePreviousAssetRef: true,
          promptTemplate:
            'Slow cinematic push-in commercial product video for {{productName}}, emphasizing {{sellingPoints}}, appetizing specular highlights, smooth studio camera motion',
        },
      ],
      sampleInput: {
        title: 'Yam Chips Promo Kit',
        values: {
          productName: 'Baked Crispy Yam Chips',
          sellingPoints: 'Non-fried light crunch, ideal desk and movie-night snack',
        },
      },
    },
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
];

/** Only interrupt polling between submissions, never while a clip is awaiting its job ID. */
export function canRecoverDuringRender(run: WorkflowAppRunRecord): boolean {
  const { shots, plan, turnaround } = run.state;
  return run.status === 'running' && run.currentStep === 'shots' && !!plan &&
    turnaround?.status === 'succeeded' && (run.mode === 'auto' || !!turnaround.confirmedAt) &&
    !!shots?.some((s) => s.status === 'failed') &&
    shots.every((s) => !!s.mediaJobId && (s.status === 'failed' || s.status === 'running' || s.status === 'succeeded'));
}

/** Bind a paid retry to exactly the clips and versions shown, ignoring unrelated progress updates. */
export function failedClipKeys(run: WorkflowAppRunRecord): string[] {
  return (run.state.shots ?? []).filter((s) => s.status === 'failed').map((s) => `${s.index}:${s.version}:${s.mediaJobId ?? ''}`);
}

export function isWorkflowAppRunTerminal(status: WorkflowAppRunStatus): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled';
}

export const DRAMA_VOICE_OVER_RE =
  /^(?:旁白|画外音?|解说员?|narrator|announcer|off-?camera|voice[- ]?over|v\.?o\.?)$/iu;
export const DRAMA_OFFSCREEN_CUE_RE =
  /[（(][^（）()]*(?:旁白|画外|解说|off-?camera|voice[- ]?over|\bv\.?o\b)[^（）()]*[）)]/iu;
export const DRAMA_OFFSCREEN_PREFIX_RE =
  /^(?:画外音|画外(?!音)|旁白|voice[- ]?over\s+|off-?camera\s+|v\.?o\.?\s+)\s*(?:[-—]\s*)?(?=\p{L})/iu;
export const DRAMA_META_SPEAKER_RE =
  /^(?:画面(?:描述)?|场景|镜头|动作|音效|字幕|背景音乐|标题|脚本|时间|scene|camera|sfx|music|title|action)\s*\d*$/iu;
const DRAMA_SPEECH_CUE_RE =
  /(?:大声|轻声|笑着|哭着|生气地|急忙|激动地)?(?:大?喊道?|问道|说道|说到|答道|回答道?|说|问|道)$/u;
const DRAMA_SPEAKER_ACTION_RE =
  /(?<=.)(?:身穿|穿着|西装|手持|拿着|看向|望向|面向|转向|跑向|走向|走进|从侧面|[红黄蓝绿白黑紫灰橙棕粉]色|[，,])/u;

export function dramaSpeakerSubject(prefix: string): string {
  const label = prefix
    .trim()
    .replace(/^[【[]|[】\]]$/gu, '')
    .replace(/[（(][^（）()]*[）)]/gu, '')
    .trim();
  if (DRAMA_VOICE_OVER_RE.test(label)) return label;
  if (DRAMA_META_SPEAKER_RE.test(label) || /^(?:https?|[0-9]+)$/iu.test(label)) return '';
  const subject = label
    .replace(DRAMA_SPEECH_CUE_RE, '')
    .replace(/\s+(?:says?|said|asks?|asked)(?:\s+to\s+.+)?$/iu, '');
  let name = subject.split(DRAMA_SPEAKER_ACTION_RE, 1)[0];
  if (subject !== label) name = name.replace(/(?<=.)(?:对着?|跟|向着?|冲着).+$/u, '');
  name = name.trim().replace(/^([男女]生)路人$/u, '$1');
  return /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'’_-]{0,23}$/u.test(name) ? name : '';
}

/** Extract the subject of a speech cue, never the person being addressed. */
export function dramaSpeakerName(prefix: string): string {
  const cue = prefix.trim();
  const subject = dramaSpeakerSubject(cue);
  // A narrator with a direction or a speech verb is still the entire subject.
  if (DRAMA_VOICE_OVER_RE.test(subject) || !DRAMA_OFFSCREEN_PREFIX_RE.test(cue)) return subject;
  return dramaSpeakerSubject(cue.replace(DRAMA_OFFSCREEN_PREFIX_RE, ''));
}

export function isDramaVoiceOnly(prefix: string): boolean {
  return (
    DRAMA_OFFSCREEN_CUE_RE.test(prefix) ||
    DRAMA_OFFSCREEN_PREFIX_RE.test(prefix.trim()) ||
    DRAMA_VOICE_OVER_RE.test(dramaSpeakerName(prefix))
  );
}

/**
 * Extracts concise character names from a script dialogue prefix
 * ("外婆对大灰狼和小红帽说道" -> ["外婆", "大灰狼", "小红帽"]).
 */
export function extractDramaScriptSpeakers(rawPrefix: string): string[] {
  const primary = dramaSpeakerName(rawPrefix);
  if (!primary) return [];
  // Only collect addressees from a direct speech cue. A gaze, prop or movement
  // direction (e.g. turning to camera) is not another cast member.
  const address = /^(?:对着?|跟|向着?)(.+?)(?:说道|说到|喊道|问道|回答道|说|问|喊)$/u.exec(
    rawPrefix.trim().slice(primary.length),
  );
  if (!address) return [primary];
  const others = address[1]
    .split(/[和与跟、，,]+/u)
    .map(dramaSpeakerName)
    .filter((name) => name && !/^(?:镜头|摄像机|画面|观众|大家)$/u.test(name));
  return [...new Set([primary, ...others])];
}
