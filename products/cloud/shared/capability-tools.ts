import { externalDestructiveActionAnnotations } from './mcp-tool-annotations.ts';
import { brandKitToolArguments } from './brand-kit-tool.ts';
import { mediaStudioContextSchemaProperties } from './template-attribution.ts';

const uuid = { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' };
const requestId = {
  type: 'string',
  pattern: '^[\\w-]{1,100}$',
  description: 'Unique idempotency key for this specific request. Generate a fresh unique requestId (such as a new UUID) for every new generation, edit, or variant; only reuse the exact same requestId when retrying an identical call after a timeout.',
};
const projectId = { type: 'string', pattern: '^(project|[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12})$' };
const gameOrProjectId = { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$' };
const capabilityId = { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,80}$' };
const object = <T extends Record<string, unknown>>(properties: T, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const reference = object({ assetId: uuid, versionId: uuid, role: { enum: ['first_frame', 'last_frame', 'reference'] } }, ['assetId', 'versionId']);
const animation = { type: 'string', minLength: 1, maxLength: 512 };
const workspacePath = { type: 'string', minLength: 1, maxLength: 2048 };
const catalogId = { type: 'string', minLength: 1, maxLength: 256 };
const catalogQuery = { type: 'string', maxLength: 200 };
const catalogDimension = { enum: ['2d', '3d', 'texture', 'audio'] };
const catalogCursor = { type: 'string', minLength: 1, maxLength: 8192, description: 'Pass the previous nextCursor with the same query and dimension. A null nextCursor ends the results.' };

export const capabilityDiscoverActions = ['list', 'describe', 'quote', 'providers', 'models'] as const;
export const capabilityRunActions = ['run'] as const;
export const jobManageActions = ['list', 'status', 'wait_all', 'cancel', 'retry_save', 'resume'] as const;
export const assetManageActions = ['list', 'get', 'read', 'import', 'update', 'import_to_project', 'brand_kit', 'present_asset', 'browse_models', 'search_models', 'acquire_model'] as const;

export const capabilityDiscoverTool = {
  name: 'openmotion_capability_discover',
  title: 'OpenMotion · Capability Discover',
  description:
    'Discover the Unified Capability Center shared by Studio GUI and MCP. Call action=list for a compact menu of live atomic and generative capabilities (such as remove-background, image-blend, relight, camera-control, multi-shot, native-audio, text-to-image, text-to-video, music, sound-effects, speech, asr-transcribe, 3d-asset, 3d-world), provider availability, account mediaEntitlement and settingsHandoff; set includeComingSoon=true only when inspecting upcoming capabilities. Call action=describe with capabilityId (and optional referenceCount when planning reference/edit inputs so compatible models and supportedParameters reflect the exact generate vs edit operation, including any asymmetric resolutionGroups) to read its dynamic options schema, reference count limits, compatible configured models and cost/approval policy before running. Call action=quote with capabilityId (and optional options/parameters/model) to preview spend tier, estimated credits and approval requirements before submitting high-cost work. Call action=providers (with optional provider for its setup guide) or action=models to inspect raw BYOK/Cloud models when no dedicated capability applies. Prefer dedicated atomic capabilities over simulating edits with generic model prompts.',
  inputSchema: {
    ...object(
      {
        action: { enum: [...capabilityDiscoverActions] },
        capabilityId,
        modality: { enum: ['image', 'video', 'audio', '3d'] },
        includeComingSoon: { type: 'boolean' },
        provider: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,80}$' },
        model: { type: 'string', minLength: 1, maxLength: 300 },
        options: { type: 'object', additionalProperties: true },
        parameters: { type: 'object', additionalProperties: true },
        referenceCount: { type: 'integer', minimum: 0, maximum: 20 },
        query: { type: 'string', maxLength: 200 },
        refresh: { type: 'boolean' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        ...mediaStudioContextSchemaProperties,
      },
      ['action'],
    ),
    oneOf: Object.entries({
      list: [],
      describe: ['capabilityId'],
      quote: ['capabilityId'],
      providers: [],
      models: [],
    }).map(([action, required]) => ({
      type: 'object',
      properties: { action: { enum: [action] } },
      required,
      additionalProperties: true,
    })),
  },
  annotations: { readOnlyHint: true, openWorldHint: true },
};

export const capabilityRunTool = {
  name: 'openmotion_capability_run',
  title: 'OpenMotion · Capability Run',
  description:
    'Execute a registered capability from the Unified Capability Center (preferred: supply capabilityId such as remove-background, relight, character, camera-control, multi-shot, native-audio, text-to-image, image-edit, text-to-video, image-to-video, music, sound-effects, speech, asr-transcribe, 3d-asset, or 3d-world) or run a configured model directly when no dedicated capability fits. Routes transparently to the active executor (OpenDesign Cloud/account model, BYOK model, dedicated small model, domain service or local script) while recording capabilityId, options, model and pinned asset version provenance in Workspace Assets. Requires a unique requestId for every distinct generation, edit, or variant (generate a fresh UUID when changing prompt, references, or options); never resubmit an identical timed-out paid task with a new requestId—for async job capabilities poll or recover through openmotion_job_manage, and for long-running script capabilities (3d-asset, 3d-world) re-invoke openmotion_capability_run with the exact same requestId and inputs to resume from its saved remote task checkpoint without re-billing.',
  inputSchema: object(
    {
      action: { enum: [...capabilityRunActions] },
      requestId,
      capabilityId,
      model: { type: 'string', minLength: 1, maxLength: 300 },
      modality: { enum: ['image', 'video', 'audio'] },
      mode: { enum: ['text-to-image', 'text-to-video', 'image-to-video', 'text-to-audio', 'text-to-speech'] },
      prompt: {
        type: 'string',
        minLength: 0,
        maxLength: 20000,
        description: 'Top-level generation prompt. Required for text-to-image, image-edit, text-to-video, music, and sound-effects (pass sound effect or music descriptions here, never inside parameters.text).',
      },
      options: { type: 'object', additionalProperties: true, description: 'Structured capability control choices matching openmotion_capability_discover action=describe.' },
      parameters: {
        type: 'object',
        additionalProperties: true,
        description: 'Optional provider-native model parameters. Treat size, output:{aspect_ratio,resolution}, and aspect_ratio+resolution as mutually exclusive; use only exact published output combinations.',
      },
      name: { type: 'string', minLength: 1, maxLength: 200 },
      assetId: uuid,
      parentVersionId: uuid,
      references: {
        type: 'array',
        items: reference,
        description: 'Pinned workspace asset references. When passing reference images, prefer image-edit (1+ references) or image-blend (2-5 references) over text-to-image.',
      },
      conversationId: uuid,
      projectId,
      sourcePath: { type: 'string', minLength: 1, maxLength: 4096, description: 'Used by service/script capabilities such as asr-transcribe when transcribing a local or project media file.' },
      language: { type: 'string', minLength: 2, maxLength: 32 },
      dryRun: { type: 'boolean', description: 'When true, validates inputs and returns the resolved executor, model and spend quote without submitting a paid job.' },
    },
    [],
  ),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
};

export const jobManageTool = {
  name: 'openmotion_job_manage',
  title: 'OpenMotion · Job Manage',
  description:
    'Unified async job lifecycle manager across Workspace Assets and project media tasks. list returns recent jobs (optionally filtered by projectId or conversationId); status reads one jobId; wait_all awaits up to 100 jobIds in a single call (waitMs default 120000, max 180000; mode "all" or "any") returning compact { done, completed, failed, pending, jobs }; cancel requests cancellation; retry_save saves retained local outputs (savePending=true) without another model call; resume rechecks an eligible interrupted Cloud or OpenDesign account media task (image, video, audio) without another paid submission.',
  inputSchema: {
    ...object(
      {
        action: { enum: [...jobManageActions] },
        jobId: uuid,
        jobIds: { type: 'array', minItems: 1, maxItems: 100, items: uuid, description: 'wait_all only: 1–100 generation job UUIDs to await in one call.' },
        waitMs: { type: 'integer', minimum: 0, maximum: 180000, description: 'wait_all only: maximum wait time in ms (default 120000, max 180000).' },
        mode: { enum: ['all', 'any'], description: 'wait_all only: "all" (default) waits until every job is terminal; "any" returns once at least one job is terminal.' },
        requestId,
        projectId,
        conversationId: uuid,
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        ...mediaStudioContextSchemaProperties,
      },
      ['action'],
    ),
    oneOf: Object.entries({
      list: [],
      status: ['jobId'],
      wait_all: ['jobIds'],
      cancel: ['jobId'],
      retry_save: ['jobId', 'requestId'],
      resume: ['jobId', 'requestId'],
    }).map(([action, required]) => ({
      type: 'object',
      properties: { action: { enum: [action] } },
      required,
      additionalProperties: true,
    })),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
};

export const assetManageTool = {
  name: 'openmotion_asset_manage',
  title: 'OpenMotion · Asset Manage',
  description:
    'browse_models opens the free game asset catalog in a Studio conversation. For browse_models or search_models use dimension=2d for sprites, tiles and UI art, dimension=3d (default) for models (use query="opengame-kits" or prop keywords to find offline semantic white-box GLBs), dimension=texture for tileable CC0 PBR textures, or dimension=audio for curated CC0 game sound packs. Pass nextCursor as cursor with the same search_models query and dimension to see more results. An empty query browses featured assets for that dimension. acquire_model takes either (a) a downloadable catalog id + conversationId (presents a local preview and registers publish-safe GLB mediaUrl + semanticSlots/movableNodes), or (b) a built-in game runtime kit id ("game-kit:<id>", e.g. game-kit:one-hand-input, game-kit:safe-audio, game-kit:playable-shell, game-kit:three-3d, game-kit:characters-cc0) + projectId to copy kit files directly into that game project on disk without echoing source code. For a source-only item or failed download, follow the provider handoff in openmotion://workflow/game/sourcing using the result’s sourceUrl. ' +
    'Manage workspace assets, immutable versions, capability provenance and Brand Kits. present_asset adds a reopenable preview to an explicitly selected Studio conversationId. Supply pinned library assetId and versionId, or a relative path to a supported image, audio, video, model or sprite atlas in that conversation’s workspace. For GLB files, optionally pass an exact embedded animation name. list/get inspect assets, versions, capabilityId/capabilityOptions and parent/reference provenance; read returns bounded image previews, video frames or 16 kHz audio clips for a pinned assetId+versionId, or composites 1–12 pinned image items into one contact sheet PNG (optional maxEdge 128–1024); import copies a real local file (max 500 MB); update renames, trashes/restores or switches currentVersionId while retaining history; import_to_project copies a pinned version into a target project without altering its timeline; brand_kit manages style-only Brand Kits.',
  inputSchema: {
    ...object(
      {
        action: { enum: [...assetManageActions] },
        id: catalogId,
        dimension: catalogDimension,
        cursor: catalogCursor,
        conversationId: uuid,
        animation,
        path: workspacePath,
        requestId,
        assetId: uuid,
        versionId: uuid,
        items: { type: 'array', minItems: 1, maxItems: 12, items: object({ assetId: uuid, versionId: uuid }, ['assetId', 'versionId']) },
        maxEdge: { type: 'integer', minimum: 128, maximum: 1024 },
        parentVersionId: uuid,
        projectId: gameOrProjectId,
        name: { type: 'string', minLength: 1, maxLength: 200 },
        sourcePath: { type: 'string', minLength: 1, maxLength: 4096 },
        modality: { enum: ['image', 'video', 'audio', '3d'] },
        source: { enum: ['upload', 'generated'] },
        query: { type: 'string', maxLength: 200 },
        trash: { type: 'boolean' },
        sort: { enum: ['newest', 'oldest', 'name'] },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        timestamps: { type: 'array', minItems: 1, maxItems: 64, items: { type: 'number', minimum: 0 } },
        start: { type: 'number', minimum: 0 },
        duration: { type: 'number', minimum: 0.1, maximum: 15 },
        changes: object({ name: { type: 'string', minLength: 1, maxLength: 200 }, trashed: { type: 'boolean' }, currentVersionId: uuid }),
        brandKit: brandKitToolArguments,
      },
      ['action'],
    ),
    oneOf: [
      ...Object.entries({
        list: [],
        get: ['assetId'],
        read: ['assetId', 'versionId'],
        import: ['requestId', 'sourcePath'],
        update: ['assetId', 'changes'],
        import_to_project: ['projectId', 'requestId', 'assetId', 'versionId'],
        brand_kit: ['brandKit'],
      }).map(([action, required]) => ({
        type: 'object',
        properties: {
          action: { enum: [action] },
          ...(action === 'import_to_project' ? { projectId } : {}),
        },
        required,
        additionalProperties: true,
      })),
      object({ action: { enum: ['present_asset'] }, conversationId: uuid, requestId, assetId: uuid, versionId: uuid, animation }, ['action', 'conversationId', 'assetId', 'versionId']),
      object({ action: { enum: ['present_asset'] }, conversationId: uuid, requestId, path: workspacePath, animation }, ['action', 'conversationId', 'path']),
      object({ action: { enum: ['browse_models'] }, conversationId: uuid, requestId, query: catalogQuery, dimension: catalogDimension }, ['action', 'conversationId']),
      object({ action: { enum: ['search_models'] }, conversationId: uuid, requestId, query: catalogQuery, dimension: catalogDimension, cursor: catalogCursor }, ['action', 'query']),
      object({ action: { enum: ['acquire_model'] }, conversationId: uuid, requestId, id: catalogId }, ['action', 'conversationId', 'id']),
      object({ action: { enum: ['acquire_model'] }, projectId: gameOrProjectId, requestId, id: catalogId }, ['action', 'projectId', 'id']),
      {
        type: 'object',
        properties: { action: { enum: ['read'] } },
        required: ['items'],
        additionalProperties: true,
      },
    ],
  },
  annotations: externalDestructiveActionAnnotations,
};

export const capabilityMetaTools = [
  capabilityDiscoverTool,
  capabilityRunTool,
  jobManageTool,
  assetManageTool,
];
