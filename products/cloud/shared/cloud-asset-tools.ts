import { settledAudioInstruction } from './external-media-mcp.ts';
import { videoReferenceRoles } from './asset-library.ts';
import { externalDestructiveActionAnnotations } from './mcp-tool-annotations.ts';
import { gamePropPalettes } from './game-prop-palettes.ts';
import { brandKitToolArguments } from './brand-kit-tool.ts';
import { MAX_GENERATION_PROMPT_LENGTH } from './asset-limits.ts';
import { transcriptToolArguments, transcriptToolDescription } from './transcript-tool.ts';
import { scenarioToolArguments, scenarioToolDescription } from './scenario-runs.ts';
import { mediaStudioContextSchemaProperties } from './template-attribution.ts';

const id = { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' };
const object = <T extends Record<string, unknown>>(properties: T, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const reference = object({ assetId: id, versionId: id }, ['assetId', 'versionId']);
const generationReference = object({ ...reference.properties, role: { enum: videoReferenceRoles } }, reference.required);
export const assetLibraryTool = {
  name: 'openmotion_assets', title: 'OpenMotion · Asset Library',
  description: 'Manage reusable workspace assets independently of film projects. list/get read images, video and audio, immutable versions and generation provenance. import copies a real local file (max 500 MB); generate uses configured OpenDesign Cloud models and returns a job, not finished media. First inspect providers/models through openmotion_media_use. Use stable requestId for import/generate/import_to_project, poll the original job with status, and never automatically resubmit a paid request. Project media generation also saves to this library. jobs/status include those new tasks. When savePending is true, retry_save with jobId and a stable requestId retries saving the existing outputs without submitting another generation. assetId + parentVersionId creates another version; references pin exact versions: image models with supportsImageReference edit with up to maxInputImages references (default one; local Codex and OpenDesign account editing take one), and video models accept pinned images up to maxInputImages, including a first frame and optional end frame when supported. update can rename, move to trash, restore from trash or select a current version; older bytes remain. import_to_project copies a pinned version into an explicit project using its normal import/history protections; it never places it on the timeline. Use resume with the original jobId and a stable requestId to check an eligible failed/interrupted Cloud task or account image task with a known remoteId, without uploading inputs or submitting another paid generation. Cancelled jobs and confirmed remote failures cannot resume. ' + settledAudioInstruction + ' In Cloud, retry_save retrieves the original result while it is still available from the provider. Regeneration is a separate paid request requiring authorization. Studio offers Check original task for eligible Cloud jobs and Continue download for account images. Account image recovery reuses the original prompt/model and remote task; draft edits apply only to a new generation. Partial files resume only with verified asset identity, local checksum and strong ETag; otherwise the same image downloads from zero. Account video/audio recovery is not supported. Reference counts follow the selected model before any reference file is read; there is no fixed library count ceiling. Local Codex/account editing remains one image, and project referenceAsset remains image-only. Generated assets, imported project media and composition edits remain separate.',
  inputSchema: { ...object({
    action: { enum: ['list', 'get', 'import', 'update', 'generate', 'jobs', 'status', 'cancel', 'retry_save', 'resume', 'import_to_project'] },
    requestId: { type: 'string', pattern: '^[\\w-]{1,100}$' }, assetId: id, versionId: id, parentVersionId: id, jobId: id,
    projectId: { type: 'string', pattern: '^(project|[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12})$' },
    name: { type: 'string', minLength: 1, maxLength: 200, description: 'Readable display name: preserve meaningful user/source names; for generated, derived or unnamed media use content plus optional purpose, in the project namingLanguage. Supply with generate/import; import_to_project defaults to the saved library name and accepts a name only for explicit renames or missing-name repairs. Keep UUIDs in IDs and the full prompt in prompt.' }, sourcePath: { type: 'string', minLength: 1, maxLength: 4096 },
    modality: { enum: ['image', 'video', 'audio'] }, audioKind: { enum: ['music', 'sfx', 'speech', 'upload'] }, source: { enum: ['upload', 'generated', 'render'] }, query: { type: 'string', maxLength: 200 },
    trash: { type: 'boolean' }, sort: { enum: ['newest', 'oldest', 'name'] }, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 },
    model: { type: 'string', minLength: 1, maxLength: 300, description: 'Live model ID from the media catalog (action=models). Check action=inspect on the media tool for active signup-grant eligible image models.' }, prompt: { type: 'string', minLength: 1, maxLength: MAX_GENERATION_PROMPT_LENGTH },
    mode: { enum: ['text-to-image', 'text-to-video', 'image-to-video', 'text-to-audio', 'text-to-speech'] }, parameters: { type: 'object', additionalProperties: true, description: 'Model-native parameters from the live media catalog (action=models). Use only published quality values and pairs within one resolutionGroups entry for the requested operation. Passing aspect_ratio alone auto-fills the model default resolution, and common pixel size values (e.g. 1024x1024, 1920x1080) are normalized when supported by the model; unsupported ratios or profiles fail fast with legal specs and alternative models instead of silently cropping.' },
    requireSignupGrant: { type: 'boolean', description: 'Reject image generation if active signup credit cannot fund the request; inspect eligible models first via action=inspect on the media tool.' },
    capabilityId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,80}$', description: 'generate only: optional capability from openmotion_capability_discover; the cloud applies the same input rules as the local app.' }, capabilityOptions: { type: 'object', additionalProperties: true },
    references: { type: 'array', items: generationReference, description: 'Pinned image versions in prompt order, up to the selected model maxInputImages from the live catalog (references are never silently dropped). For video generation, use first_frame alone, first_frame followed by last_frame when supported, or reference for each ordinary reference image.' }, conversationId: id,
    changes: object({ name: { type: 'string', minLength: 1, maxLength: 200 }, trashed: { type: 'boolean' }, currentVersionId: id }),
    ...mediaStudioContextSchemaProperties,
  }, ['action']),
    anyOf: [
      { properties: { action: { enum: ['generate'] }, modality: { enum: ['video'] } }, required: ['modality'] },
      { properties: { references: { type: 'array', items: reference } } },
    ],
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
};

export const assetUseTool = {
  ...assetLibraryTool, name: 'openmotion_assets_use', title: 'OpenMotion · Assets Use',
  description: 'Preferred Agent route for new media: discover providers and full model IDs through openmotion_media_use inspect/reference/models, then generate, track the original job, inspect fixed versions and import only selected versions into a film project. No carrier project is needed. ' + assetLibraryTool.description + ' action=read requires assetId and versionId and returns bounded image previews, timestamped video frames or a mono 16 kHz WAV audio clip. get remains metadata-only. Read does not generate, create a project or change asset versions; retained trash is readable. Media interpretation/playback depends on the host.',
  inputSchema: { ...assetLibraryTool.inputSchema, properties: { ...assetLibraryTool.inputSchema.properties,
    action: { enum: [...assetLibraryTool.inputSchema.properties.action.enum, 'read'] },
    timestamps: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'number', minimum: 0 }, description: 'read video only: at most four frame times in seconds. Defaults to the first frame.' },
    start: { type: 'number', minimum: 0, description: 'read audio only: clip start in seconds, default 0.' },
    duration: { type: 'number', minimum: 0.1, maximum: 15, description: 'read audio only: clip length in seconds, default 10 (clipped to available audio), maximum 15.' },
  }, oneOf: Object.entries({ list: [], get: ['assetId'], import: ['requestId', 'sourcePath'], update: ['assetId', 'changes'],
    generate: ['requestId', 'model', 'modality', 'prompt'], jobs: [], status: ['jobId'], cancel: ['jobId'], retry_save: ['jobId', 'requestId'], resume: ['jobId', 'requestId'],
    import_to_project: ['projectId', 'requestId', 'assetId', 'versionId'], read: ['assetId', 'versionId'] })
    .map(([action, required]) => ({ type: 'object', properties: { action: { enum: [action] } }, required, additionalProperties: true })),
  },
};
const workspaceActions = {
  web_publish: ['webPublish'],
  brand_kit: ['brandKit'],
  transcript: ['transcript'],
  scenario: ['scenario'],
  search_game_props: [],
  import_game_prop: ['gameId', 'catalogId'],
  list_components: [],
  install_component: ['projectId', 'requestId', 'name'],
};
export const workspaceAssetUseTool = {
  ...assetUseTool,
  description: assetUseTool.description + ' search_game_props lists bundled 3D game props by optional query with preview URLs. import_game_prop copies one catalogId and optional palette to an owned Shelf gameId and returns its relative path and revision. Use action=brand_kit with a brandKit command to browse, extract and manage style-only Brand Kits. Use get to read job status and expectedUpdatedAt for package or edits. Brand Kits never determine the film timeline.' + transcriptToolDescription + scenarioToolDescription + ' For Motion or Design previews, use web_publish with targetKind=motion or targetKind=design and command=status, publish or unpublish. For a workspace game, use web_publish with webPublish.targetKind=game, targetId and command=status, publish, unpublish, files, audit or export. Audit returns an originality summary. Export accepts a channel format and returns checks and an owner-authenticated download URL pinned to the revision. Publishing freezes the latest revision. Use deployMode=resume to reopen the same snapshot or new_link to rotate its URL. Files accepts an optional revision and returns an authenticated ZIP download URL. In cloud Studio, list_components searches motion effects by query (offset and limit paginate). install_component takes the selected name, projectId and requestId, preserves existing files, and returns project-relative paths. To install and place in one undo step, provide hostFile with the host path, observed baseVersion and edited content mounting the listed compositionFile. Omit hostFile to install for later use.',
  annotations: externalDestructiveActionAnnotations,
  inputSchema: {
    ...assetUseTool.inputSchema, properties: { ...assetUseTool.inputSchema.properties,
      catalogId: { type: 'string', pattern: '^opengame-kits:[a-z0-9_-]+/[a-z0-9_-]+$' },
      gameId: { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$' },
      palette: { enum: Object.keys(gamePropPalettes) },
      webPublish: object({
        approvalId: { type: 'string', format: 'uuid' },
        command: { enum: ['status', 'publish', 'unpublish', 'files', 'audit', 'export'] }, targetKind: { enum: ['game', 'motion', 'design'] },
        targetId: { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$' },
        format: { enum: ['playable', 'douyin_minigame', 'taptap', 'playgama', 'openpaas'] }, network: { type: 'string', maxLength: 40 },
        rewardedUnitId: { type: 'string', maxLength: 200 }, interstitialUnitId: { type: 'string', maxLength: 200 }, bannerUnitId: { type: 'string', maxLength: 200 },
        orientation: { enum: ['portrait', 'landscape'] }, chinaStore: { type: 'boolean' },
        ios: { type: 'string', maxLength: 2048 }, android: { type: 'string', maxLength: 2048 },
        ctaText: { type: 'string', maxLength: 120 }, lang: { type: 'string', maxLength: 40 },
        difficulty: { type: 'string', maxLength: 40 }, mode: { type: 'string', maxLength: 80 }, startLevel: { type: 'integer', minimum: 0, maximum: 999999 },
        deployMode: { enum: ['publish', 'resume', 'new_link'] }, revision: { type: 'string', minLength: 1 },
      }, ['command', 'targetKind', 'targetId']),
      hostFile: object({ path: { type: 'string' }, baseVersion: { type: 'string' }, content: { type: 'string' } }, ['path', 'baseVersion', 'content']),
      action: { enum: [...assetUseTool.inputSchema.properties.action.enum, ...Object.keys(workspaceActions)] }, brandKit: brandKitToolArguments, transcript: transcriptToolArguments, scenario: scenarioToolArguments },
    oneOf: [...assetUseTool.inputSchema.oneOf, ...Object.entries(workspaceActions).map(([action, required]) => ({
      type: 'object', properties: { action: { enum: [action] } }, required, additionalProperties: true,
    }))],
  },
};
