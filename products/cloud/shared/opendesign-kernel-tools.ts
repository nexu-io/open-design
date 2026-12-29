/**
 * OpenDesign Kernel v2 (Arm B) MCP tool definitions (15 constant O(1) base tools + optional extensions).
 * Browser-safe: zero Node built-in imports.
 */
import { FLARE_TOOL_QUALITIES } from './amr-media-contract.ts';
import { inlineVideoUri } from './inline-video.ts';
import { providerSetupEntries } from './workspace-url.ts';
import { designScenarios, normalizeDesignScenario } from './design-project.ts';
import { gameGenres, gameSettings, gameStyles } from './game-contract.ts';
import { GAME_RUNTIME_KIT_IDS, stripGameRuntimeKitPrefix } from './game-runtime-kit.ts';
import {
  communityFeedFilterProperties,
  GAME_PLAYTEST_CLICK_SELECTOR_MAX_LENGTH,
  wechatGameToolAnnotations,
} from './game-tools.ts';
import { destructiveActionAnnotations, externalDestructiveActionAnnotations } from './mcp-tool-annotations.ts';
import {
  gameAssetCatalogDimensions,
  KERNEL_GATE_LIMITS,
  type KernelGateReport,
  type KernelGateViolation,
  type ResponseEnvelopeKind,
} from './registries/types.ts';
import { STUDIO_SPECS, cloudWebPublishPolicy, findStudioOperation, getStudioSpec } from './registries/studio-registry.ts';
import {
  OPENDESIGN_AUTOMATION_TOOL_NAME,
  OPENDESIGN_SHOW_VIDEO_TOOL_NAME,
  OPENDESIGN_TEMPLATE_APP_NAME,
} from './opendesign-kernel-tool-names.ts';
import { ToolInputError } from './tool-input-error.ts';
import {
  GAME_STUDIO_ACTION_HOIST_KEYS,
  hoistTopLevelIntoParams,
  inferGameStudioActionSubAction,
  inferGameTuneSubAction,
} from './kernel-arg-normalization.ts';
export { OPENDESIGN_TEMPLATE_APP_NAME } from './opendesign-kernel-tool-names.ts';
export { inferGameTuneSubAction };

export type KernelToolAnnotations = {
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
};

export type KernelToolDefinition = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: KernelToolAnnotations;
  _meta?: Record<string, unknown>;
};

const readLocal: KernelToolAnnotations = { readOnlyHint: true, openWorldHint: false };
const readOpen: KernelToolAnnotations = { readOnlyHint: true, openWorldHint: true };
const writeLocal: KernelToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const writeOpen: KernelToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const obj = (properties: Record<string, unknown>, required: string[] = [], additionalProperties = false) => ({
  type: 'object',
  properties,
  required,
  additionalProperties,
});

const studioEnum = { enum: STUDIO_SPECS.map(s => s.id) };
const idStr = { type: 'string', minLength: 1, maxLength: 128 };
const uuid = { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' };
const reqId = { type: 'string', pattern: '^[\\w-]{1,100}$' };
const rev = { type: 'string', pattern: '^(?:[a-f0-9]{64}|[0-9]{1,19})$' };
const relPath = { type: 'string', minLength: 1, maxLength: 240 };

const compactGameInput = obj({
  type: { enum: ['key', 'mouse', 'wait', 'screenshot', 'burst', 'action'] },
  key: { type: 'string', maxLength: 32 },
  event: { enum: ['down', 'up', 'press', 'move', 'click'] },
  x: { type: 'number', minimum: 0, maximum: 1280 },
  y: { type: 'number', minimum: 0, maximum: 1280 },
  selector: { type: 'string', maxLength: GAME_PLAYTEST_CLICK_SELECTOR_MAX_LENGTH },
  button: { enum: ['left', 'middle', 'right'] },
  ms: { type: 'integer', minimum: 0, maximum: 10000 },
  label: { type: 'string', maxLength: 40 },
  count: { type: 'integer', minimum: 2, maximum: 6 },
  intervalMs: { type: 'integer', minimum: 50, maximum: 500 },
  repeat: { type: 'integer', minimum: 1, maximum: 20 },
  action: { type: 'object', additionalProperties: true },
}, ['type']);

const compactSimStep = obj({
  fromTick: { type: 'integer', minimum: 1, maximum: 10000 },
  toTick: { type: 'integer', minimum: 1, maximum: 10000 },
  action: { type: 'object', additionalProperties: true },
}, ['fromTick', 'toTick', 'action']);

export const OPENDESIGN_KERNEL_TOOLS: readonly KernelToolDefinition[] = [
  // 1. Meta-discovery & workspace health
  {
    name: 'opendesign_discover',
    title: 'OpenDesign · Discover',
    description:
      'Discover or quote before paid runs. Describe models with model and referenceCount for quality, resolutionGroups and per-capability reference_images.',
    inputSchema: obj(
      {
        target: { enum: ['studios', 'capabilities', 'providers', 'models', 'automation', 'workspace'] },
        action: { enum: ['list', 'describe', 'quote'] },
        id: idStr,
        operation: idStr,
        provider: { type: 'string', maxLength: 80 },
        modality: { enum: ['image', 'video', 'audio', '3d'] },
        query: { type: 'string', maxLength: 200 },
        options: { type: 'object', additionalProperties: true },
        parameters: { type: 'object', additionalProperties: true },
        model: { type: 'string', maxLength: 300 },
        referenceCount: { type: 'integer', minimum: 0, maximum: 20 },
        includeComingSoon: { type: 'boolean' },
        refresh: { type: 'boolean' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      ['target'],
    ),
    annotations: readOpen,
  },

  // 2. Unified catalog (includes workflows fallback for hosts without resources/read)
  {
    name: 'opendesign_catalog',
    title: 'OpenDesign · Catalog',
    description:
      'Search by kind/studio (templates, skills, design_systems, game 2D/3D/textures/audio assets, workflows at opendesign://workflow/*, community, and html_community). Get original-game facts via templates with referencePath="original". Cite community sourceUrl, treat earnings as claims, keep art original.',
    inputSchema: obj(
      {
        kind: { enum: ['templates', 'skills', 'design_systems', ...Object.keys(gameAssetCatalogDimensions), 'workflows', 'community', 'html_community'] },
        action: { enum: ['list', 'search', 'get'] },
        studio: studioEnum,
        id: { type: 'string', minLength: 1, maxLength: 256 },
        query: { type: 'string', maxLength: 200 },
        scenario: { type: 'string', maxLength: 80 },
        category: { type: 'string', maxLength: 80, description: 'Motion template category or game genre (e.g. genre:puzzle).' },
        referencePath: relPath,
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        cursor: { type: 'string', maxLength: 8192 },
        filters: { type: 'object', properties: communityFeedFilterProperties, additionalProperties: false },
      },
      ['kind', 'action'],
    ),
    annotations: readOpen,
  },

  // 3. Cross-studio project read (explicit studio required for get/versions)
  {
    name: 'opendesign_project_read',
    title: 'OpenDesign · Project Read',
    description:
      'List projects. For get/versions, pass studio and projectId. Game get accepts includeAssetManifest=true. TV get returns summary or 1-hop neighborhood (nodeId).',
    inputSchema: obj(
      {
        action: { enum: ['list', 'get', 'versions'] },
        studio: studioEnum,
        projectId: idStr,
        canvasId: idStr,
        nodeId: idStr,
        sessionId: idStr,
        trashed: { type: 'boolean' },
        cursor: { type: 'string', maxLength: 2000 },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        exportJobId: idStr,
        workId: uuid,
        expectedRevision: rev,
        includeAssetManifest: { type: 'boolean' },
      },
      ['action'],
    ),
    annotations: readLocal,
  },

  // 4. Cross-studio file read (explicit studio required)
  {
    name: 'opendesign_file_read',
    title: 'OpenDesign · File Read',
    description:
      'Read UTF-8 files or list inventory (studio, projectId). Pass relative path (offset/length?) to read, or omit path to list.',
    inputSchema: obj(
      {
        studio: studioEnum,
        projectId: idStr,
        path: relPath,
        offset: { type: 'integer', minimum: 0, maximum: 50_000_000 },
        length: { type: 'integer', minimum: 1, maximum: 2_097_152 },
      },
      ['studio', 'projectId'],
    ),
    annotations: readLocal,
  },

  // 5. Workspace asset & brand kit read
  {
    name: 'opendesign_asset_read',
    title: 'OpenDesign · Asset Read',
    description:
      'Read workspace assets & Brand Kits. List by modality, source (render=saved exports), or query. Read assetId/versionId for image/audio blocks or 1-12 frame video sheets.',
    inputSchema: obj(
      {
        action: { enum: ['list', 'get', 'read', 'brand_kit_list', 'brand_kit_get'] },
        assetId: uuid,
        versionId: uuid,
        kitId: idStr,
        modality: { enum: ['image', 'video', 'audio', '3d'] },
        source: { enum: ['upload', 'generated', 'game', 'render'] },
        query: { type: 'string', maxLength: 200 },
        timestamps: { type: 'array', maxItems: 12, items: { type: 'number', minimum: 0 } },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      ['action'],
    ),
    annotations: readLocal,
  },

  // 6. Cross-studio verification (explicit studio required; flat optional params, no oneOf)
  {
    name: 'opendesign_verify',
    title: 'OpenDesign · Verify',
    description:
      'Verify a project. Game: validate/playtest/simulate/compliance. Strict playtest fails invalid self-tests. Motion: lint/info. Design: check/verify + PPTX audit. TV: canvas_audit/interactive_audit.',
    inputSchema: obj(
      {
        studio: studioEnum,
        projectId: idStr,
        canvasId: idStr,
        verifier: { enum: ['validate', 'playtest', 'simulate', 'compliance', 'lint', 'info', 'check', 'verify', 'canvas_audit', 'interactive_audit'] },
        clients: { type: 'integer', minimum: 1, maximum: 4 },
        players: { type: 'integer', minimum: 1, maximum: 4 },
        durationMs: { type: 'integer', minimum: 0, maximum: 60000 },
        maxTicks: { type: 'integer', minimum: 1, maximum: 10000 },
        room: { type: 'string', maxLength: 100 },
        movementThreshold: { type: 'number', minimum: 0, maximum: 100 },
        expectedPhase: { type: 'string', maxLength: 64 },
        requireSelfTests: { type: 'boolean' },
        waitForReadyMs: { type: 'integer', minimum: 0, maximum: 30000 },
        query: { anyOf: [{ type: 'string', maxLength: 500 }, { type: 'object', additionalProperties: true }] },
        containerAudit: { type: 'boolean' },
        audioAudit: { type: 'boolean' },
        personaAudit: { type: 'boolean' },
        scripts: {
          anyOf: [
            { enum: ['idle', 'reference'] },
            { type: 'array', maxItems: 1000, items: { anyOf: [compactGameInput, compactSimStep, { enum: ['idle', 'reference'] }, { type: 'array', maxItems: 1000, items: { anyOf: [compactGameInput, compactSimStep] } }] } },
          ],
        },
        entry: relPath,
        viewports: {
          type: 'array',
          maxItems: 6,
          items: obj({ width: { type: 'integer' }, height: { type: 'integer' }, label: { type: 'string' } }, ['width', 'height']),
        },
        steps: {
          type: 'array',
          maxItems: 40,
          items: obj({
            type: { enum: ['click', 'fill', 'select', 'wait', 'assertSelector', 'assertNoOverflow'] },
            selector: { type: 'string' },
            value: { type: 'string' },
            ms: { type: 'integer' },
            textContains: { type: 'string' },
            visible: { type: 'boolean' },
            minCount: { type: 'integer' },
            viewport: { type: 'string' },
            label: { type: 'string' },
          }, ['type']),
        },
        checkExportedPptx: { type: 'boolean' },
        exportId: uuid,
        params: { type: 'object', additionalProperties: true },
      },
      ['studio', 'projectId', 'verifier'],
    ),
    annotations: readLocal,
  },

  // 7. Project mutation (explicit studio required; flat hot create fields, no oneOf)
  {
    name: 'opendesign_project_write',
    title: 'OpenDesign · Project Write',
    description:
      'Explicit studio: create (Game: prompt/title/style/orientation/runtimeKits; Design: scenario/title/templateId/designSystemId; Motion: projectType/title/requirements/templateId/requestId; TV: requestId,title|prompt,aspectRatio?,templateId?), update_meta (Game/TV), set_status, duplicate, archive, restore, restore_version. No hard delete.',
    inputSchema: obj(
      {
        action: { enum: ['create', 'update_meta', 'set_status', 'duplicate', 'archive', 'restore', 'restore_version'] },
        studio: studioEnum,
        projectId: idStr,
        canvasId: idStr,
        requestId: reqId,
        expectedRevision: rev,
        expectedVersionId: idStr,
        versionId: idStr,
        status: { enum: ['building', 'ready', 'failed'] },
        title: { type: 'string', minLength: 1, maxLength: 200 },
        description: { type: 'string', minLength: 1, maxLength: 20000 },
        controls: { type: 'string', minLength: 1, maxLength: 4000 },
        // Flat hot create fields across studios (no oneOf, no extra discover round-trip)
        prompt: { type: 'string', minLength: 1, maxLength: 20000 },
        genre: { enum: [...gameGenres] },
        style: { enum: [...gameStyles] },
        setting: { enum: [...gameSettings] },
        orientation: { enum: ['landscape', 'portrait'] },
        aspectRatio: { enum: ['9:16', '16:9', '1:1', '3:4', '4:3', '2:3', '3:2', '21:9'] },
        playableAd: { type: 'boolean' },
        multiplayer: { type: 'boolean' },
        runtimeKits: { type: 'array', maxItems: 10, items: { enum: [...GAME_RUNTIME_KIT_IDS] } },
        scenario: { enum: [...designScenarios.map(s => s.id), 'short-drama', 'comic-drama', 'commercial-film', 'music-mv', 'interactive-drama'] },
        templateId: { type: 'string', minLength: 1, maxLength: 100 },
        designSystemId: { type: 'string', minLength: 1, maxLength: 100 },
        projectType: { enum: ['natural_language', 'template', 'reference_video'] },
        requirements: { type: 'string', minLength: 1, maxLength: 8000 },
        namingLanguage: { type: 'string', minLength: 2, maxLength: 50 },
        sessionId: idStr,
        referenceVideoId: idStr,
        referenceUrl: { type: 'string', maxLength: 2000 },
        params: { type: 'object', additionalProperties: true },
      },
      ['action', 'studio'],
    ),
    annotations: destructiveActionAnnotations,
  },

  // 8. Cross-studio file write & project asset import (explicit studio required)
  {
    name: 'opendesign_file_write',
    title: 'OpenDesign · File Write',
    description:
      'Write UTF-8 files or import_asset (studio, projectId). Locks: Game none, Design expectedRevision, Motion expectedRevision+expectedVersionId (missing lock returns requiredLockFields). deletes/entry: design-only.',
    inputSchema: obj(
      {
        action: { enum: ['write', 'import_asset'] },
        studio: studioEnum,
        projectId: idStr,
        requestId: reqId,
        expectedRevision: rev,
        expectedVersionId: idStr,
        files: { type: 'array', minItems: 1, maxItems: 100, items: obj({ path: relPath, content: { type: 'string' } }, ['path', 'content']) },
        deletes: { type: 'array', maxItems: 100, items: relPath },
        entry: relPath,
        summary: { type: 'string', maxLength: 300 },
        assetId: uuid,
        versionId: uuid,
        path: relPath,
        items: { type: 'array', minItems: 1, maxItems: 100, items: obj({ itemId: idStr, sourcePath: { type: 'string', maxLength: 4096 }, licensePath: { type: 'string', maxLength: 4096 }, name: { type: 'string', maxLength: 200 } }, ['itemId', 'sourcePath']) },
        params: { type: 'object', additionalProperties: true },
      },
      ['action', 'studio', 'projectId'],
    ),
    annotations: destructiveActionAnnotations,
  },

  // 9. Workspace asset & brand kit write
  {
    name: 'opendesign_asset_write',
    title: 'OpenDesign · Asset Write',
    description:
      'Import/update assets or brand_kit_write (operation, kitId). Use acquire_catalog for 2D/3D/CC0 assets (pass params.conversationId outside Studio chat), game kits (catalogId="game-kit:<id>"), or design systems (catalogId="design-system:<id>") with params.projectId; sourceUrl for audio packs. Reuse requestId on retry.',
    inputSchema: obj(
      {
        action: { enum: ['import', 'update', 'acquire_catalog', 'brand_kit_write'] },
        requestId: reqId,
        assetId: uuid,
        kitId: idStr,
        operation: { enum: ['create', 'import', 'preview', 'package', 'retry', 'rescan', 'edit', 'context', 'cancel', 'remove'] },
        catalogId: { type: 'string', minLength: 1, maxLength: 256 },
        dimension: { enum: ['2d', '3d', 'texture', 'audio'] },
        sourcePath: { type: 'string', minLength: 1, maxLength: 4096 },
        name: { type: 'string', minLength: 1, maxLength: 200 },
        params: { type: 'object', additionalProperties: true },
      },
      ['action'],
    ),
    annotations: externalDestructiveActionAnnotations,
  },

  // 10. In-workspace Studio domain actions (explicit studio required; WeChat moved to opendesign_publish)
  {
    name: 'opendesign_studio_action',
    title: 'OpenDesign · Studio Action',
    description:
      'Game(capture_cover/trailer/tune/customize), Design(comments/import/open_in), Motion(canvas/captions/work_round/archive), export. TV canvas_author(requestId+expectedRevision+graph|operations), bind_node_asset(nodeId+assetId|blobSha256), adapt_drama/sculta_3d/interactive_story, stage_produce(dryRun quotes. Run: requestId+canvasId+params{dryRun:false,human-confirmed quoteId,expectedRevision}. Omit stage/batchId & nodeId/nodeIds to inherit).',
    inputSchema: obj(
      {
        studio: studioEnum,
        projectId: idStr,
        canvasId: idStr,
        action: { enum: ['capture_cover', 'trailer', 'tune', 'customize', 'comments', 'export', 'import', 'open_in', 'canvas', 'captions', 'work_round', 'archive', 'canvas_author', 'bind_node_asset', 'stage_produce', 'adapt_drama', 'sculta_3d', 'interactive_story'] },
        requestId: reqId,
        params: {
          type: 'object',
          additionalProperties: true,
          properties: {
            subAction: { type: 'string', maxLength: 40 },
            delayMs: { type: 'integer', minimum: 0, maximum: 10000 },
            waitForReadyMs: { type: 'integer', minimum: 0, maximum: 30000 },
            actions: { type: 'array', maxItems: 100, items: compactGameInput },
            expectedRevision: rev,
            expectedVersionId: idStr,
            versionId: idStr,
            commentId: uuid,
            expectedCommentRevision: { type: 'integer', minimum: 1, maximum: 1_000_000 },
            text: { type: 'string', maxLength: 4000 },
            status: { enum: ['open', 'resolved'] },
            anchor: { type: 'object', additionalProperties: true },
            format: { type: 'string', maxLength: 40 },
            outputPath: { type: 'string', maxLength: 1000 },
          },
        },
      },
      ['studio', 'action'],
    ),
    annotations: destructiveActionAnnotations,
  },

  // 11. Billed multimodal capability execution (REDLINE <= 1200 chars: anti-double-billing & idempotency)
  {
    name: 'opendesign_capability_run',
    title: 'OpenDesign · Capability Run',
    description:
      'Run a capability or model. Flare quality is optional (published values among ' + FLARE_TOOL_QUALITIES.join(', ') + '). Flare shot-image/text-to-image take no images. Use image-edit/image-blend for images. For sound-effects/music pass a nonempty top-level prompt (never parameters.text). Pick one size form: output:{aspect_ratio,resolution} from one resolutionGroups entry, size or aspect_ratio+resolution. Correct rejected inputs once, then stop. dryRun=true quotes only. Unique requestId per paid variant, reuse only for identical retries. On timeout never resubmit with a new requestId. Use opendesign_job_read(status), then opendesign_job_write(resume|retry_save). Resume 3D with identical requestId/inputs. Honor retrySafe:false.',
    inputSchema: obj(
      {
        requestId: reqId,
        capabilityId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,80}$' },
        model: { type: 'string', minLength: 1, maxLength: 300 },
        modality: { enum: ['image', 'video', 'audio'] },
        mode: { enum: ['text-to-image', 'text-to-video', 'image-to-video', 'text-to-audio', 'text-to-speech'] },
        prompt: { type: 'string', minLength: 0, maxLength: 20000 },
        options: { type: 'object', additionalProperties: true },
        parameters: { type: 'object', additionalProperties: true },
        name: { type: 'string', minLength: 1, maxLength: 200 },
        assetId: uuid,
        parentVersionId: uuid,
        references: { type: 'array', items: obj({ assetId: uuid, versionId: uuid }, ['assetId', 'versionId']) },
        conversationId: uuid,
        projectId: idStr,
        sourcePath: { type: 'string', minLength: 1, maxLength: 4096 },
        language: { type: 'string', minLength: 2, maxLength: 32 },
        dryRun: { type: 'boolean' },
      },
      [],
    ),
    annotations: writeOpen,
  },

  // 12. Read-only async job polling & listing (tool-level readOnlyHint: true for approval-free polling)
  {
    name: 'opendesign_job_read',
    title: 'OpenDesign · Job Read',
    description:
      'Read-only async job listing and status polling across multimodal, Motion export, and TV jobs, plus batch wait_all for multimodal generation jobs only (<=100 jobIds, waitMs default 120000 max 180000, mode all|any; use status for Motion exports/TV). readOnlyHint=true; use opendesign_job_write for cancel/retry_save/resume.',
    inputSchema: obj(
      {
        action: { enum: ['list', 'status', 'wait_all'] },
        jobId: idStr,
        jobIds: {
          type: 'array',
          minItems: 1,
          maxItems: 100,
          items: idStr,
          description: 'Multimodal generation job IDs for wait_all.',
        },
        waitMs: { type: 'integer', minimum: 0, maximum: 180000 },
        mode: { enum: ['all', 'any'] },
        requestId: reqId,
        projectId: idStr,
        studio: studioEnum,
        conversationId: uuid,
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      ['action'],
    ),
    annotations: readOpen,
  },

  // 13. External publish & high-risk release boundary (REDLINE <= 1200 chars: local_market, cloud_web, wechat_minigame)
  {
    name: 'opendesign_publish',
    title: 'OpenDesign · Publish',
    description:
      'Publish/share deliverables for teammates. REDLINE: never auto-publish; validate first. cloud_web publishes/updates/checks/unpublishes/lists HTTPS OpenDesign Cloud links (studio+projectId or html via params.targetKind="html" + sourcePath/htmlContent/files/zipBase64; params.publishToCommunity=true lists on Explore; params.showShareShell toggles review bar); approval→surface approvalUrl & retry params.approvalId; signed out→settingsHandoff; never self-host. html_community manages Explore listings (list|status|submit|withdraw). local_market publishes locally. wechat_minigame manages WeChat Mini Game (check status first; .key stays in Studio Publish panel—never ask key text/paths; set_appid for AppID; confirm only account/testers/category/review/filing/release; uncertain upload calls confirm_upload(present), blocked unless confirmMissing=true).',
    inputSchema: obj(
      {
        target: { enum: ['cloud_web', 'html_community', 'local_market', 'wechat_minigame'] },
        action: { enum: ['publish', 'deploy', 'deploy_status', 'unpublish', 'list', 'status', 'submit', 'withdraw', 'set_appid', 'confirm', 'confirm_upload', 'ip_check', 'preview', 'upload'] },
        studio: studioEnum,
        projectId: idStr,
        requestId: reqId,
        appid: { type: 'string', pattern: '^wx[0-9a-fA-F]{16}$' },
        step: {
          enum: ['account', 'testers', 'category', 'review', 'filing', 'release'],
          description: 'Confirmable milestone only; use set_appid for AppID and Studio\'s Publish panel for key.',
        },
        version: { type: 'string', pattern: '^\\d+\\.\\d+\\.\\d+$' },
        desc: { type: 'string', maxLength: 200 },
        confirmMissing: { type: 'boolean' },
        present: { type: 'boolean' },
        params: { type: 'object', additionalProperties: true },
      },
      ['target'],
    ),
    annotations: externalDestructiveActionAnnotations,
  },

  // 14. Host presentation adapter (artifact vs workspace_surface; NO MCP Apps)
  {
    name: 'opendesign_present',
    title: 'OpenDesign · Present',
    description:
      'Host presentation (read-only). target=artifact (studio+projectId, TV canvasId/storyId?, or assetId+versionId) returns previewUrl/handoff; target=workspace_surface opens explore/templates/providers cards.',
    inputSchema: obj(
      {
        target: { enum: ['artifact', 'workspace_surface'] },
        studio: studioEnum,
        projectId: idStr,
        canvasId: idStr,
        storyId: idStr,
        sessionId: idStr,
        assetId: uuid,
        versionId: uuid,
        animation: { type: 'string', maxLength: 512 },
        surface: { enum: ['explore', 'templates', 'providers'] },
        entry: { enum: [...providerSetupEntries] },
        presentation: { enum: ['foreground', 'background', 'now'] },
        embedded: { type: 'boolean' },
        expectedRevision: rev,
        expectedVersionId: idStr,
      },
      ['target'],
    ),
    annotations: readLocal,
  },

  // 15. Async job mutation (split from read-only polling for clean MCP ToolAnnotations approval boundary)
  {
    name: 'opendesign_job_write',
    title: 'OpenDesign · Job Write',
    description:
      'Mutate async multimodal, Motion export, or TV jobs: cancel; retry_save (saves retained outputs without new model call); resume (rechecks interrupted Cloud/account task without re-billing). Poll via opendesign_job_read.',
    inputSchema: obj(
      {
        action: { enum: ['cancel', 'retry_save', 'resume'] },
        jobId: idStr,
        requestId: reqId,
        projectId: idStr,
        studio: studioEnum,
        conversationId: uuid,
      },
      ['action'],
    ),
    annotations: { ...writeOpen, destructiveHint: true },
  },
];

/** Optional low-frequency automation extension (outside 15 base slots; opt-in via OPENDESIGN_ENABLE_AUTOMATION=1). */
export const opendesignAutomationTool: KernelToolDefinition = {
  name: OPENDESIGN_AUTOMATION_TOOL_NAME,
  title: 'OpenDesign · Automation',
  description:
    'Optional automation shell for batch runs, webhook/schedule triggers, and multi-step scenarios. Call opendesign_discover(target=automation) for full command schemas.',
  inputSchema: obj(
    {
      kind: { enum: ['batch', 'trigger', 'scenario'] },
      command: { type: 'string', minLength: 1, maxLength: 60 },
      requestId: reqId,
      params: { type: 'object', additionalProperties: true },
    },
    ['kind', 'command'],
  ),
  annotations: externalDestructiveActionAnnotations,
};

/** Optional MCP App extension (outside 15 base slots; exposed only when host negotiates io.modelcontextprotocol/ui). */
export const opendesignShowVideoTool: KernelToolDefinition = {
  name: OPENDESIGN_SHOW_VIDEO_TOOL_NAME,
  title: 'OpenDesign · Final Video',
  description:
    'Optional MCP App fallback player for a verified completed MP4 export when host-native video preview is unavailable. Read-only; call once after export completes, never during authoring.',
  inputSchema: obj({ projectId: idStr, workId: uuid }, ['projectId', 'workId']),
  annotations: readLocal,
  _meta: { ui: { resourceUri: inlineVideoUri }, 'openai/ui': { preferredModelDisplayMode: 'inline' } },
};

export const OPENDESIGN_OPTIONAL_APP_NAMES = new Set([
  opendesignShowVideoTool.name,
  OPENDESIGN_TEMPLATE_APP_NAME,
]);

export const OPENDESIGN_OPTIONAL_EXTENSION_NAMES = new Set([
  opendesignAutomationTool.name,
  ...OPENDESIGN_OPTIONAL_APP_NAMES,
]);

const kernelToolMap = new Map<string, KernelToolDefinition>([
  ...OPENDESIGN_KERNEL_TOOLS.map(tool => [tool.name, tool] as const),
  [opendesignAutomationTool.name, opendesignAutomationTool],
]);

export {
  isAutomationEnabled,
  isKernelLegacyExplicit,
  isKernelV2Enabled,
  resolveDefaultV2KernelMode,
} from './kernel-mode.ts';

export function isKernelToolName(name: unknown): name is string {
  return typeof name === 'string' && (kernelToolMap.has(name) || OPENDESIGN_OPTIONAL_APP_NAMES.has(name));
}

export function getKernelTool(name: string): KernelToolDefinition | undefined {
  if (name === opendesignShowVideoTool.name) return opendesignShowVideoTool;
  return kernelToolMap.get(name);
}

const CONTROL_PARAM_KEYS = ['action', 'subAction', 'command', 'operation'] as const;
const GAME_UPDATE_META_HOIST_KEYS = ['description', 'controls', 'cover', 'gameplayScreenshots', 'ads', 'i18n'] as const;
const GAME_FILE_WRITE_HOIST_KEYS = ['deletePaths', 'replaceAll'] as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function normalizeGameMetaI18nInParams(out: Record<string, unknown>): void {
  if (!isPlainRecord(out.params) || !Object.hasOwn(out.params, 'i18n')) return;
  const rawI18n = out.params.i18n;
  if (!isPlainRecord(rawI18n)) return;
  const entries = Object.entries(rawI18n);
  const hasStringDefaultHint = entries.some(([locale, entry]) => locale.toLowerCase() === 'default' && typeof entry === 'string');
  if (!hasStringDefaultHint) return;
  // LLMs occasionally include a string default-locale marker (e.g. `{ default: "en", "zh-CN": {...} }`).
  // Drop only string `default` hints (case-insensitively) and preserve every other own key—including
  // `__proto__` and object-valued `DEFAULT`—via `Object.defineProperty` so downstream validation stays strict.
  const cleanedI18n: Record<string, unknown> = {};
  for (const [locale, entry] of entries) {
    if (locale.toLowerCase() === 'default' && typeof entry === 'string') continue;
    Object.defineProperty(cleanedI18n, locale, { value: entry, enumerable: true, writable: true, configurable: true });
  }
  const nextParams: Record<string, unknown> = { ...out.params };
  if (Object.keys(cleanedI18n).length > 0) {
    nextParams.i18n = cleanedI18n;
  } else {
    delete nextParams.i18n;
  }
  out.params = nextParams;
}

/**
 * Enforce that top-level `description`/`controls` on `opendesign_project_write` are only used
 * for `studio="game" action="update_meta"` and never conflict with `params`.
 * Must be called after `normalizeGameKernelArgs`.
 */
export function assertProjectWriteMetaFieldScope(input: Record<string, unknown>): void {
  if (input.description === undefined && input.controls === undefined) return;
  const field = input.description !== undefined ? 'description' : 'controls';
  if (input.studio === 'game' && input.action === 'update_meta') {
    if (isPlainRecord(input.params)) {
      throw new ToolInputError(
        'Conflicting top-level and params values for description/controls on opendesign_project_write(action=update_meta, studio=game).',
        field,
        'invalid_combination',
      );
    }
    if (input.params !== undefined && input.params !== null) {
      throw new ToolInputError('arguments.params must be an object', 'params', 'invalid_type');
    }
    return;
  }
  if (input.studio === 'game' && input.action === 'create') {
    throw new ToolInputError(
      'description and controls are not used in action="create"; create the game with prompt/title first, then call action="update_meta" to set description, controls, or i18n.',
      field,
      'invalid_combination',
    );
  }
  if (input.studio === 'game' && input.action === 'duplicate') {
    throw new ToolInputError(
      'description and controls are not used in action="duplicate"; duplicate the game with projectId/requestId first, then call action="update_meta" to set description, controls, or i18n.',
      field,
      'invalid_combination',
    );
  }
  throw new ToolInputError(
    'description and controls are only supported on studio="game" action="update_meta".',
    field,
    'invalid_combination',
  );
}

/**
 * Tolerantly normalize common flat-vs-nested LLM argument slips on Game Studio
 * Kernel v2 calls before both authorization checks (`kernelToolAnnotations`) and
 * execution (`dispatchKernelTool`), while keeping studio explicitness, billing
 * redlines, non-destructive deletes, and control-conflict rejections strict.
 */
export function normalizeGameKernelArgs(name: string, rawArgs: unknown): unknown {
  if (!isPlainRecord(rawArgs)) return rawArgs;
  const studio = rawArgs.studio;
  const target = rawArgs.target;
  const action = rawArgs.action;
  const isGameStudio = studio === 'game';
  const isGamePublishTarget = target === 'local_market' || target === 'wechat_minigame';
  if (!isGameStudio && !isGamePublishTarget) {
    if (studio === 'design' && name === 'opendesign_project_write' && action === 'create' && rawArgs.scenario !== undefined) {
      const normalizedScenario = normalizeDesignScenario(rawArgs.scenario);
      if (normalizedScenario !== undefined && normalizedScenario !== rawArgs.scenario) {
        return { ...rawArgs, scenario: normalizedScenario };
      }
    }
    if (studio === 'design' && name === 'opendesign_catalog' && rawArgs.scenario !== undefined) {
      const normalizedScenario = normalizeDesignScenario(rawArgs.scenario);
      if (normalizedScenario !== undefined && normalizedScenario !== rawArgs.scenario) {
        return { ...rawArgs, scenario: normalizedScenario };
      }
    }
    return rawArgs;
  }

  const out: Record<string, unknown> = { ...rawArgs };

  // Accept legacy `id` alias as `projectId` on game-scoped tools that do not define an `id` property.
  const acceptsProjectIdAlias =
    (name === 'opendesign_project_read' && isGameStudio && action !== 'list')
    || (name === 'opendesign_file_read' && isGameStudio)
    || (name === 'opendesign_file_write' && isGameStudio)
    || (name === 'opendesign_project_write' && isGameStudio && action !== 'create')
    || (name === 'opendesign_verify' && isGameStudio)
    || (name === 'opendesign_studio_action' && isGameStudio)
    || (name === 'opendesign_publish' && isGamePublishTarget)
    || (name === 'opendesign_present' && isGameStudio && target === 'artifact');
  if (
    acceptsProjectIdAlias
    && out.projectId === undefined
    && typeof out.id === 'string'
    && out.id.trim().length > 0
  ) {
    out.projectId = out.id.trim();
    delete out.id;
  }

  if (name === 'opendesign_studio_action' && isGameStudio && typeof action === 'string') {
    const hoistKeys = GAME_STUDIO_ACTION_HOIST_KEYS[action];
    if (hoistKeys) hoistTopLevelIntoParams(out, hoistKeys);
  } else if (name === 'opendesign_project_write' && isGameStudio) {
    if (action === 'create' && Array.isArray(out.runtimeKits)) {
      out.runtimeKits = out.runtimeKits.map(item => (typeof item === 'string' ? stripGameRuntimeKitPrefix(item) : item));
    } else if (action === 'update_meta') {
      hoistTopLevelIntoParams(out, GAME_UPDATE_META_HOIST_KEYS);
      normalizeGameMetaI18nInParams(out);
    } else if (action === 'set_status' && isPlainRecord(out.params) && out.params.status !== undefined) {
      if (out.status === undefined) {
        out.status = out.params.status;
        const nextParams = { ...out.params };
        delete nextParams.status;
        out.params = nextParams;
      } else if (out.status === out.params.status) {
        const nextParams = { ...out.params };
        delete nextParams.status;
        out.params = nextParams;
      }
    }
  } else if (name === 'opendesign_file_write' && isGameStudio && action === 'write') {
    hoistTopLevelIntoParams(out, GAME_FILE_WRITE_HOIST_KEYS);
    if (out.files === undefined && isPlainRecord(out.params) && Array.isArray(out.params.files)) {
      out.files = out.params.files;
      const nextParams = { ...out.params };
      delete nextParams.files;
      out.params = nextParams;
    }
    const paramsObj = isPlainRecord(out.params) ? out.params : undefined;
    if (
      Array.isArray(out.files)
      && out.files.length === 0
      && Array.isArray(paramsObj?.deletePaths)
      && paramsObj.deletePaths.length > 0
    ) {
      delete out.files;
    }
  }

  return out;
}

function hasConflictingControlParams(
  params: Record<string, unknown>,
  allowedKeys: readonly string[],
  expectedValue?: string,
): boolean {
  for (const key of CONTROL_PARAM_KEYS) {
    const value = params[key];
    if (value === undefined) continue;
    if (!allowedKeys.includes(key)) return true;
    if (typeof value !== 'string' || (expectedValue !== undefined && value !== expectedValue)) return true;
  }
  return false;
}

/**
 * Action annotations for Kernel v2 calls used by HTTP authorization.
 * Job read/write are now split at tool level (opendesign_job_read vs opendesign_job_write)
 * so external MCP hosts also honor static ToolAnnotations.readOnlyHint cleanly.
 */
export function kernelToolAnnotations(name: string, args: unknown): KernelToolAnnotations | undefined {
  const normalizedInput = normalizeGameKernelArgs(name, args);
  const input = (normalizedInput && typeof normalizedInput === 'object' ? normalizedInput : {}) as Record<string, unknown>;
  if (name === 'opendesign_job_read') return readOpen;
  if (name === 'opendesign_verify' && input.studio === 'game' && input.verifier === 'playtest') {
    // Strict playtests update the verification record used by the ready gate.
    const requireSelfTests = input.requireSelfTests === undefined && isPlainRecord(input.params)
      ? input.params.requireSelfTests
      : input.requireSelfTests;
    return requireSelfTests === true ? writeLocal : readLocal;
  }
  if (name === 'opendesign_publish') {
    const target = typeof input.target === 'string' ? input.target : '';
    const params = (input.params && typeof input.params === 'object' ? input.params : {}) as Record<string, unknown>;
    const resolveAction = (keys: readonly string[]) =>
      typeof input.action === 'string' ? input.action : (keys.map(k => params[k]).find((v): v is string => typeof v === 'string') ?? '');
    if (target === 'local_market') return destructiveActionAnnotations;
    if (target === 'wechat_minigame') {
      const action = resolveAction(['subAction', 'action']);
      return !hasConflictingControlParams(params, ['subAction', 'action'], action) ? wechatGameToolAnnotations(action) : externalDestructiveActionAnnotations;
    }
    if (target === 'html_community') {
      const action = resolveAction(['subAction', 'action']);
      return (action === 'status' || action === 'list') && !hasConflictingControlParams(params, ['subAction', 'action'], action) ? readOpen : externalDestructiveActionAnnotations;
    }
    if (target === 'cloud_web') {
      const action = resolveAction(['subAction', 'action', 'command']);
      if (cloudWebPublishPolicy.readOnlySubActions.some(value => value === action) && !hasConflictingControlParams(params, ['subAction', 'action', 'command'], action)) return readOpen;
      return cloudWebPublishPolicy.approvalPolicy === 'external_action' ? externalDestructiveActionAnnotations : destructiveActionAnnotations;
    }
    return externalDestructiveActionAnnotations;
  }
  if (name === 'opendesign_studio_action') {
    const studio = typeof input.studio === 'string' ? input.studio : '';
    const action = typeof input.action === 'string' ? input.action : '';
    const params = (input.params && typeof input.params === 'object' ? input.params : {}) as Record<string, unknown>;
    const op = getStudioSpec(studio)?.actions[action];
    if (!op) return writeLocal;
    if (op.readOnly) {
      return hasConflictingControlParams(params, []) ? writeLocal : readLocal;
    }
    if (studio === 'tv' && action === 'stage_produce' && params.dryRun === true) {
      if (!hasConflictingControlParams(params, ['subAction', 'action'], typeof params.subAction === 'string' ? params.subAction : typeof params.action === 'string' ? params.action : undefined)) {
        return readLocal;
      }
    }
    if (op.readOnlySubActions?.length) {
      if (action === 'captions') {
        const cmd = typeof params.command === 'string' ? params.command : '';
        if (op.readOnlySubActions.includes(cmd) && !hasConflictingControlParams(params, ['command'], cmd)) {
          return readLocal;
        }
      } else {
        // Any remaining top-level subAction indicates a conflict with params and must stay write-scoped.
        if (input.subAction !== undefined) return writeLocal;
        const explicitSub = typeof params.subAction === 'string'
          ? params.subAction
          : typeof params.action === 'string'
            ? params.action
            : '';
        const subAction = explicitSub || (studio === 'game' ? (inferGameStudioActionSubAction(action, params) ?? '') : '');
        if (
          op.readOnlySubActions.includes(subAction)
          && !hasConflictingControlParams(params, ['subAction', 'action'], explicitSub || undefined)
        ) {
          return readLocal;
        }
      }
    }
    return op.approvalPolicy === 'external_action' ? externalDestructiveActionAnnotations : destructiveActionAnnotations;
  }
  return getKernelTool(name)?.annotations;
}

export function resolveKernelEnvelope(name: string, args: unknown): ResponseEnvelopeKind {
  const input = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
  if (name === 'opendesign_asset_read' && input.action === 'read') return 'multimodal_blocks';
  if (name === 'opendesign_publish' && input.target === 'local_market') return 'playable_url';
  if (name === 'opendesign_project_read' || name === 'opendesign_project_write' || name === 'opendesign_present') {
    if (input.studio === 'game') return 'playable_url';
  }
  if (name === 'opendesign_studio_action' && typeof input.studio === 'string' && typeof input.action === 'string') {
    return findStudioOperation(input.studio, 'actions', input.action)?.responseEnvelope ?? 'json';
  }
  return 'json';
}

export function kernelInstructions(): string {
  return [
    'You are connected to OpenDesign (Game, Design, Motion, TV, and Media workspace) via 15 base opendesign_* tools.',
    'Before authoring in any studio, read opendesign://workflow/<domain>/start (domain=game|design|motion|tv|media) via resources/read or opendesign_catalog(kind=workflows, action=get, id="<domain>/start").',
    'Always pass explicit studio ("game"|"design"|"motion"|"tv") on project/file/verify/studio_action calls.',
    'Use opendesign_job_read for approval-free polling, opendesign_job_write for cancel/resume/retry_save, and opendesign_publish for local_market/cloud_web/wechat_minigame releases. When a user asks for a public shareable link (e.g. to send a game or page to teammates), call opendesign_publish(target="cloud_web", action="publish", studio, projectId, requestId) after validation instead of telling them to host locally.',
    'Respect StudioSpec.filePolicy locks, reuse stable requestId on retries, never ask for WeChat private key text/paths, and never hard-delete projects.',
  ].join(' ');
}

function containsOneOf(schema: unknown): boolean {
  if (!schema || typeof schema !== 'object') return false;
  if (Array.isArray(schema)) return schema.some(containsOneOf);
  const record = schema as Record<string, unknown>;
  if ('oneOf' in record) return true;
  return Object.values(record).some(containsOneOf);
}

/**
 * Deterministic CI hard-gate evaluator for OpenDesign Kernel v2 (Arm B).
 * Enforces: <= 15 base tools, <= 4.5 KB single tool, <= 700 / <= 1200 tiered descriptions,
 * <= 28 KB total payload, <= 2 KB initialize.instructions, zero oneOf schemas,
 * and tool-level readOnlyHint=true on opendesign_job_read.
 */
export function evaluateKernelGates(
  tools: readonly KernelToolDefinition[] = OPENDESIGN_KERNEL_TOOLS,
  instructions: string = kernelInstructions(),
): KernelGateReport {
  const violations: KernelGateViolation[] = [];
  const redlineSet = new Set<string>(KERNEL_GATE_LIMITS.redlineTools);
  const perTool: KernelGateReport['perTool'] = [];
  let maxSingleToolBytes = 0;

  const encoder = new TextEncoder();
  const totalPayloadBytes = encoder.encode(JSON.stringify(tools)).byteLength;
  const instructionsBytes = encoder.encode(instructions).byteLength;

  if (tools.length > KERNEL_GATE_LIMITS.maxBaseTools) {
    violations.push({
      rule: 'max_base_tools',
      actual: tools.length,
      limit: KERNEL_GATE_LIMITS.maxBaseTools,
      detail: `Base Kernel tool count (${tools.length}) exceeds hard cap (${KERNEL_GATE_LIMITS.maxBaseTools})`,
    });
  }

  for (const tool of tools) {
    const bytes = encoder.encode(JSON.stringify(tool)).byteLength;
    if (bytes > maxSingleToolBytes) maxSingleToolBytes = bytes;
    const isRedline = redlineSet.has(tool.name);
    const descriptionLimit = isRedline
      ? KERNEL_GATE_LIMITS.maxRedlineDescriptionChars
      : KERNEL_GATE_LIMITS.maxRegularDescriptionChars;
    const descriptionChars = tool.description.length;

    perTool.push({
      name: tool.name,
      bytes,
      descriptionChars,
      descriptionLimit,
      isRedline,
    });

    if (bytes > KERNEL_GATE_LIMITS.maxSingleToolBytes) {
      violations.push({
        rule: 'max_single_tool_bytes',
        tool: tool.name,
        actual: bytes,
        limit: KERNEL_GATE_LIMITS.maxSingleToolBytes,
        detail: `${tool.name} payload (${bytes} B) exceeds single-tool hard cap (${KERNEL_GATE_LIMITS.maxSingleToolBytes} B)`,
      });
    }
    if (descriptionChars > descriptionLimit) {
      violations.push({
        rule: 'max_description_chars',
        tool: tool.name,
        actual: descriptionChars,
        limit: descriptionLimit,
        detail: `${tool.name} description (${descriptionChars} chars) exceeds ${isRedline ? 'redline' : 'regular'} limit (${descriptionLimit} chars)`,
      });
    }
    if (containsOneOf(tool.inputSchema)) {
      violations.push({
        rule: 'no_oneof_schema',
        tool: tool.name,
        actual: 1,
        limit: 0,
        detail: `${tool.name} inputSchema must not use oneOf (use flat optional fields instead)`,
      });
    }
    if (tool.name === 'opendesign_job_read' && tool.annotations.readOnlyHint !== true) {
      violations.push({
        rule: 'job_read_readonly_hint',
        tool: tool.name,
        actual: 0,
        limit: 1,
        detail: 'opendesign_job_read must advertise tool-level annotations.readOnlyHint=true',
      });
    }
  }

  if (totalPayloadBytes > KERNEL_GATE_LIMITS.maxTotalPayloadBytes) {
    violations.push({
      rule: 'max_total_payload_bytes',
      actual: totalPayloadBytes,
      limit: KERNEL_GATE_LIMITS.maxTotalPayloadBytes,
      detail: `Total tools/list payload (${totalPayloadBytes} B) exceeds hard cap (${KERNEL_GATE_LIMITS.maxTotalPayloadBytes} B)`,
    });
  }

  if (instructionsBytes > KERNEL_GATE_LIMITS.maxInstructionsBytes) {
    violations.push({
      rule: 'max_instructions_bytes',
      actual: instructionsBytes,
      limit: KERNEL_GATE_LIMITS.maxInstructionsBytes,
      detail: `initialize.instructions (${instructionsBytes} B) exceeds hard cap (${KERNEL_GATE_LIMITS.maxInstructionsBytes} B)`,
    });
  }

  return {
    ok: violations.length === 0,
    baseToolCount: tools.length,
    totalPayloadBytes,
    maxSingleToolBytes,
    instructionsBytes,
    perTool,
    violations,
  };
}
