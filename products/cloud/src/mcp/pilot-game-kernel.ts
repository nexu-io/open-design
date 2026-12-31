import { htmlPublishTool } from '../../shared/html-community-mcp.ts';
import { normalizeDesignScenario, type DesignScenarioId } from '../../shared/design-project.ts';
import { gamePropPalettes } from '../../shared/game-prop-palettes.ts';
import type { GameRuntimeKitId } from '../../shared/game-runtime-kit.ts';
import { gameTools } from '../../shared/game-tools.ts';
import { inferGameCustomizeSubAction } from '../../shared/kernel-arg-normalization.ts';
import {
  assertProjectWriteMetaFieldScope,
  getKernelTool,
  inferGameTuneSubAction,
  normalizeGameKernelArgs,
  type KernelToolDefinition,
} from '../../shared/opendesign-kernel-tools.ts';
import { normalizeToolInput, validateInput } from '../../shared/phase1-tools.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';
import { normalizeArgument, recoverableTools } from './tool-arguments.ts';
import { CloudError } from '../contracts/errors.ts';

type Args = Record<string, unknown>;

// Cloud Pilot defaults game-scoped calls to Game when the studio is omitted (OPEND-6489).
export function isPilotGameTool(name: string, studio: unknown): boolean {
  if (name === 'opendesign_catalog' || name === 'opendesign_asset_read' || name === 'opendesign_asset_write') return false;
  if (name === 'opendesign_present') return studio === 'game';
  return (studio ?? 'game') === 'game';
}

/** Merges tool-level MCP `_meta` fields while preserving any existing metadata entries. */
export function mergeToolMeta(
  existing: Record<string, unknown> | undefined,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  return { ...existing, ...patch };
}

function buildScopedKernelTool(
  name: string,
  description: string,
  fields: readonly string[],
  selectors: Record<string, readonly string[]> = {},
  options: {
    studios?: readonly string[];
    includeProjectId?: boolean;
    projectIdRequired?: boolean;
    compactParams?: boolean;
    paramsProperties?: Args;
    extraProperties?: Args;
    approvalId?: boolean;
    requiredExtra?: readonly string[];
    meta?: Record<string, unknown>;
    anyOf?: readonly Args[];
  } = {},
): KernelToolDefinition {
  const tool = getKernelTool(name)!;
  const source = tool.inputSchema.properties as Args;
  const properties: Args = Object.fromEntries(
    fields.map(key => {
      if (source[key] === undefined) {
        throw new Error(`Unknown base schema property "${key}" on kernel tool "${name}"`);
      }
      return [key, source[key]];
    }),
  );
  if (options.extraProperties) {
    Object.assign(properties, options.extraProperties);
  }
  if (options.approvalId) properties.approvalId = htmlPublishTool.inputSchema.properties.approvalId;
  if (options.compactParams) {
    properties.params = { type: 'object', additionalProperties: true };
  } else if (options.paramsProperties && properties.params && typeof properties.params === 'object') {
    const baseParams = properties.params as Args;
    properties.params = {
      ...baseParams,
      properties: {
        ...(baseParams.properties as Args | undefined),
        ...options.paramsProperties,
      },
    };
  }
  if (options.studios) {
    properties.studio = { enum: [...options.studios] };
  }
  if (options.includeProjectId ?? true) {
    properties.projectId = source.projectId;
  }
  for (const [key, values] of Object.entries(selectors)) {
    properties[key] = { enum: [...values] };
  }
  const required = [
    ...(options.studios && !(options.requiredExtra && options.requiredExtra.includes('studio_optional')) ? ['studio'] : []),
    ...(options.projectIdRequired ? ['projectId'] : []),
    ...Object.keys(selectors),
    ...(options.requiredExtra?.filter(key => key !== 'studio_optional') ?? []),
  ];
  const mergedMeta = options.meta ? mergeToolMeta(tool._meta, options.meta) : tool._meta;
  return {
    ...tool,
    description,
    inputSchema: {
      type: 'object',
      properties,
      required,
      ...(options.anyOf ? { anyOf: options.anyOf } : {}),
      additionalProperties: false,
    },
    ...(mergedMeta ? { _meta: mergedMeta } : {}),
  };
}

/**
 * Strict game-only schemas used to validate `studio="game"` calls in `pilotGameCreation` and `pilotGameOperation`
 * so game-specific action/field constraints stay exact while `pilotTurnKernelTools` unifies Game + Motion + Catalog.
 */
const gameScopedTools = [
  buildScopedKernelTool(
    'opendesign_project_read',
    'Read the current game and its file inventory.',
    [],
    { action: ['get'] },
    { studios: ['game'], projectIdRequired: true },
  ),
  buildScopedKernelTool(
    'opendesign_verify',
    'Validate or audit the current game revision. Play the game and run its logic in your sandbox.',
    ['params'],
    { verifier: ['validate', 'compliance'] },
    { studios: ['game'], projectIdRequired: true },
  ),
  buildScopedKernelTool(
    'opendesign_project_write',
    'Create a game, duplicate a mounted game, or update a game metadata or status.',
    ['status', 'title', 'genre', 'style', 'setting', 'orientation', 'playableAd', 'runtimeKits', 'params', 'prompt', 'requestId'],
    { action: ['create', 'duplicate', 'update_meta', 'set_status'] },
    { studios: ['game'], projectIdRequired: false },
  ),
  buildScopedKernelTool(
    'opendesign_studio_action',
    'Run an in-workspace game action.',
    [],
    { action: ['capture_cover', 'tune', 'customize', 'search_game_props', 'import_game_prop', 'trailer'] },
    { studios: ['game'], projectIdRequired: true, compactParams: true },
  ),
  buildScopedKernelTool(
    'opendesign_publish',
    'Publish the current game to its workspace market when requested.',
    [],
    { target: ['local_market'], action: ['publish'] },
    { studios: ['game'], projectIdRequired: true },
  ),
];

const gameToolsByName = new Map(gameScopedTools.map(tool => [tool.name, tool]));

// Design read supports both listing mounted design projects (with optional pagination) and inspecting one by projectId.
export const pilotDesignReadSchema = buildScopedKernelTool(
  'opendesign_project_read',
  'List mounted design projects or read the mount of a design project in this conversation.',
  ['limit', 'cursor'],
  { action: ['get', 'list'] },
  { studios: ['design'], projectIdRequired: false },
).inputSchema;

/**
 * The 7 multimodal generation/discovery/job/search tools owned by Pilot's built-in session runtime.
 * Session MCP MUST NEVER expose these tool names so Pilot's built-ins take the raw names with zero `mcp__app__*` collision.
 */
export const PILOT_RESERVED_MEDIA_TOOL_NAMES: ReadonlySet<string> = new Set([
  'opendesign_discover',
  'opendesign_capability_run',
  'opendesign_job_read',
  'opendesign_job_write',
  'opendesign_image_search',
  'opendesign_image_import',
  'opendesign_web_search',
]);

/**
 * Unambiguous `action -> studio` map for `opendesign_studio_action` in cloud Pilot turns.
 * Single source of truth for both schema enum generation and deterministic studio inference.
 */
const PILOT_STUDIO_ACTION_OWNER: Readonly<Record<string, 'game' | 'motion' | 'tv'>> = Object.freeze({
  capture_cover: 'game',
  tune: 'game',
  customize: 'game',
  search_game_props: 'game',
  import_game_prop: 'game',
  trailer: 'game',
  export: 'motion',
  canvas: 'motion',
  work_round: 'motion',
  canvas_author: 'tv',
  bind_node_asset: 'tv',
  stage_produce: 'tv',
  adapt_drama: 'tv',
  sculta_3d: 'tv',
  interactive_story: 'tv',
});

/**
 * Unambiguous `verifier -> studio` map for `opendesign_verify` in cloud Pilot turns.
 * Single source of truth for both schema enum generation and deterministic studio inference.
 */
const PILOT_VERIFIER_OWNER: Readonly<Record<string, 'game' | 'motion' | 'tv'>> = Object.freeze({
  validate: 'game',
  compliance: 'game',
  lint: 'motion',
  info: 'motion',
  canvas_audit: 'tv',
  interactive_audit: 'tv',
});

/**
 * Deterministically infers `studio` when omitted on unified cloud Pilot tools whose
 * selector (`action` on `opendesign_studio_action`, `verifier` on `opendesign_verify`)
 * uniquely identifies a single studio. Never overrides an explicit `studio`, and leaves
 * multi-studio project/file tools untouched.
 */
export function inferPilotToolStudio(name: string, rawArgs: Args): Args {
  if (typeof rawArgs.studio === 'string' && rawArgs.studio.trim() !== '') return rawArgs;
  if (name === 'opendesign_studio_action' && typeof rawArgs.action === 'string') {
    const inferred = Object.hasOwn(PILOT_STUDIO_ACTION_OWNER, rawArgs.action)
      ? PILOT_STUDIO_ACTION_OWNER[rawArgs.action]
      : undefined;
    return inferred ? { ...rawArgs, studio: inferred } : rawArgs;
  }
  if (name === 'opendesign_verify' && typeof rawArgs.verifier === 'string') {
    const inferred = Object.hasOwn(PILOT_VERIFIER_OWNER, rawArgs.verifier)
      ? PILOT_VERIFIER_OWNER[rawArgs.verifier]
      : undefined;
    return inferred ? { ...rawArgs, studio: inferred } : rawArgs;
  }
  if (name === 'opendesign_file_read' || name === 'opendesign_file_write') {
    return { ...rawArgs, studio: 'motion' };
  }
  return rawArgs;
}

/**
 * Unified OpenDesign Kernel v2 tools exposed on every cloud Pilot turn.
 * Exposes all 11 cloud-safe workspace Kernel v2 tools (excluding the 7 Pilot-owned built-in media/job/search tools)
 * while strictly excluding Pilot-owned media/job/search tools, local-only automation, BYOK setup, host FS import, and sandbox-mounted file read/write.
 */
const pilotPublishDescription = 'Publish or check publication status for a mounted game or design when explicitly requested. REDLINE: never auto-publish during drafting; validate first. target=local_market with action=publish publishes a game to its workspace market. target=cloud_web supports read-only action=status|deploy_status to inspect live HTTPS share status (creating, updating, or stopping public HTTPS links requires user confirmation in Studio\'s Publish/Share panel; WeChat Mini Game CLI is local-only and unavailable in cloud).';

const buildPilotTools = (community: boolean, agent = false): readonly KernelToolDefinition[] => [
  buildScopedKernelTool(
    'opendesign_catalog',
    'Search or read catalogs across studios. Studio->kind: Design=templates|skills|design_systems|scenarios|craft; Game=templates|skills|models_2d|models_3d|textures|audio; Motion=templates|skills; TV=templates|skills (use read_skill for TV playbooks). action=get returns compact metadata/summaries (pass referencePath to inspect a file, or "original" for original-game evidence).' + (community ? ' Use kind=html_community for HTML Explore.' : ''),
    ['id', 'query', 'scenario', 'category', 'referencePath', 'limit', 'cursor'],
    {
      kind: ['templates', 'skills', 'design_systems', 'scenarios', 'craft', 'models_2d', 'models_3d', 'textures', 'audio', ...(community ? ['html_community'] : [])],
      action: ['list', 'search', 'get'],
    },
    {
      studios: ['game', 'design', 'motion', 'tv'],
      includeProjectId: false,
      requiredExtra: ['studio_optional'],
      meta: { 'opendesign/shelfCommit': false },
    },
  ),
  buildScopedKernelTool(
    'opendesign_project_read',
    'Read workspace projects without mutating state. Game: action=list lists mounted conversation games, action=get reads a mounted game and file inventory, action=versions returns current Shelf revision info. Design: action=list lists mounted conversation design projects, action=get with projectId returns mount and access. Motion: list projects, get metadata/files/workId or exportJobId (waitMs optional, capped at 20s), versions lists saved versions. TV: action=list lists projects, action=get returns <=250B compact summary or 1-hop neighborhood with nodeId, action=outputs returns generated node media URLs and error states. Pass studio="tv", projectId and output assetId to opendesign_present.',
    ['canvasId', 'nodeId', 'sessionId', 'trashed', 'cursor', 'limit', 'exportJobId', 'workId', 'expectedRevision'],
    { action: ['get', 'list', 'versions', 'outputs'] },
    {
      studios: ['game', 'design', 'motion', 'tv'], projectIdRequired: false,
      extraProperties: { waitMs: { type: 'integer', minimum: 0 } },
    },
  ),
  buildScopedKernelTool(
    'opendesign_file_read',
    'Read UTF-8 source files or list file inventory inside a workspace Motion project (studio defaults to "motion"; pass projectId). Omit path to list files, or pass relative path with optional offset/length. Game and HTML files live directly under /workspace/projects/ instead.',
    ['path', 'offset', 'length'],
    {},
    { studios: ['motion'], projectIdRequired: true, requiredExtra: ['studio_optional'], meta: { 'opendesign/shelfCommit': false } },
  ),
  buildScopedKernelTool(
    'opendesign_asset_read',
    'Read workspace library assets, pinned asset versions, and read-only Brand Kit listings. action=list searches workspace assets (source=upload|generated|game|render); action=get reads metadata and versions; action=read returns native image/audio preview blocks (or video contact sheets) at assetId/versionId.',
    ['assetId', 'versionId', 'kitId', 'modality', 'source', 'query', 'timestamps', 'offset', 'limit'],
    { action: ['list', 'get', 'read', 'brand_kit_list', 'brand_kit_get'] },
    { includeProjectId: false },
  ),
  buildScopedKernelTool(
    'opendesign_verify',
    'Validate or inspect a project (studio auto-inferred from verifier if omitted). Game: verifier=validate (optional params.selfTestReport) or verifier=compliance checks the mounted game revision; run browser playtests and window.__omGame.runSelfTests() in your sandbox Chromium, and logic.js in Node. Motion: info inspects elements and tracks; lint reports render blockers and diagnostics across the project or params.compositionPath. TV: verifier=canvas_audit|interactive_audit runs read-only deterministic wiring or branching audits.',
    ['canvasId', 'params'],
    { verifier: Object.keys(PILOT_VERIFIER_OWNER) },
    { studios: ['game', 'motion', 'tv'], projectIdRequired: true, requiredExtra: ['studio_optional'] },
  ),
  buildScopedKernelTool(
    'opendesign_project_write',
    'Create/update a project. Game: create (requestId, prompt, title?, genre?, style?, orientation?, runtimeKits?; blank index.html default), duplicate, update_meta (title?, description?, controls?, genre?, orientation?, params?: {cover, gameplayScreenshots, ads, i18n: {"zh-CN": {title, description, controls}}}), set_status. Design: create (requestId, title, scenario, templateId, designSystemId); edit files in mount. Motion: create (projectType, title, requirements, templateId, requestId), update_meta, duplicate, archive, restore, restore_version. TV: create (requestId, title|prompt, aspectRatio?, templateId?), update_meta (title?, aspectRatio?).',
    [
      'canvasId',
      'requestId',
      'expectedRevision',
      'expectedVersionId',
      'versionId',
      'status',
      'title',
      'description',
      'controls',
      'prompt',
      'genre',
      'style',
      'setting',
      'orientation',
      'aspectRatio',
      'playableAd',
      'runtimeKits',
      'projectType',
      'requirements',
      'namingLanguage',
      'sessionId',
      'templateId',
      'scenario',
      'designSystemId',
      'referenceVideoId',
      'referenceUrl',
      'params',
    ],
    { action: ['create', 'duplicate', 'update_meta', 'set_status', 'archive', 'restore', 'restore_version'] },
    { studios: ['game', 'design', 'motion', 'tv'], projectIdRequired: false },
  ),
  buildScopedKernelTool(
    'opendesign_file_write',
    'Write UTF-8 source files into a workspace Motion project (studio defaults to "motion"). Always pass projectId, expectedRevision, and expectedVersionId; requestId is optional (auto-generated per payload when omitted, preserved when explicit; use unique IDs per edit). Keep each write concise (<=12 KB); parallel writes to distinct files auto-coordinate. Edit Game and HTML files directly under /workspace/projects/ instead.',
    ['requestId', 'expectedRevision', 'expectedVersionId', 'files', 'summary', 'params'],
    { action: ['write'] },
    {
      studios: ['motion'],
      projectIdRequired: true,
      requiredExtra: ['studio_optional', 'expectedRevision', 'expectedVersionId'],
    },
  ),
  buildScopedKernelTool(
    'opendesign_asset_write',
    'Mutate workspace library assets without paid generation. action=update renames, trashes/restores, or switches currentVersionId; action=import imports into Motion (assetId+params.projectId+requestId; TV nodes bind library assetId directly via opendesign_studio_action bind_node_asset), registers mounted game/design assets (params.projectId + ASCII assets/ params.path/paths), indexes _outputs media (params.source="conversation_outputs" + ASCII params.path="assets/<file>"), or imports HTTPS media (params.url+requestId); action=acquire_catalog installs game-kit, 3D prop (params.palette?), design-system (catalogId+params.projectId), or CC0 items.',
    ['requestId', 'assetId', 'kitId', 'operation', 'catalogId', 'dimension', 'name', 'params'],
    { action: ['import', 'update', 'acquire_catalog', 'brand_kit_write'] },
    { includeProjectId: false },
  ),
  buildScopedKernelTool(
    'opendesign_studio_action',
    'Game: capture_cover; tune(get|apply_draft|propose_presets|commit|reset); customize(get|save assets/remix/); search_game_props; import_game_prop; trailer(start|status). Motion: export(request|record_review|cancel; requestId optional/auto on request, required for cancel), canvas(ratio/fit), work_round. TV: canvas_author(params.{expectedRevision?,graph|operations}; text|script|image|video|audio|director|editor|stage3d; priced:data.model), bind_node_asset(nodeId+assetId|uploadId|blobSha256), stage_produce(projectId required; dryRun|quoteId|free subAction=stitch; nodeId/nodeIds), adapt_drama, sculta_3d, interactive_story(params.subAction+story).',
    ['canvasId', 'requestId', 'params'],
    {
      action: Object.keys(PILOT_STUDIO_ACTION_OWNER),
    },
    {
      studios: ['game', 'motion', 'tv'],
      projectIdRequired: false,
      requiredExtra: ['studio_optional'],
      extraProperties: {
        expectedRevision: { type: 'string', minLength: 1, maxLength: 128 },
        expectedVersionId: { type: 'string', minLength: 1, maxLength: 128 },
      },
      paramsProperties: {
        canvasId: { type: 'string', minLength: 1, maxLength: 128 },
        graph: {
          type: 'object',
          additionalProperties: true,
          description: 'TV: {aspectRatio?,nodes:[{id,type,data:{label,prompt,mode?,model?,durationSec?,role?,voiceId?}}],edges:[{source,target,targetHandle?:"first_frame"|"last_frame"|"ref_image"}]}; omit data.model for static uploads',
        },
        operations: {
          type: 'array',
          maxItems: 200,
          items: { type: 'object', additionalProperties: true },
          description: 'replace_graph|add_node({node})|update_node({nodeId,data})|delete_node({nodeId})|connect_nodes({edge})|disconnect_nodes({edgeId|source,target})',
        },
        dryRun: { type: 'boolean' },
        stitchOnly: { type: 'boolean' },
        quoteId: { type: 'string', minLength: 1, maxLength: 128 },
        batchId: { type: 'string', minLength: 1, maxLength: 128 },
        nodeId: { type: 'string', minLength: 1, maxLength: 128 },
        nodeIds: { type: 'array', maxItems: 100, items: { type: 'string', minLength: 1, maxLength: 128 } },
        assetId: { type: 'string', minLength: 1, maxLength: 128 },
        uploadId: { type: 'string', minLength: 1, maxLength: 128, description: 'TV attachment' },
        blobSha256: { type: 'string', minLength: 1, maxLength: 128 },
        title: { type: 'string', maxLength: 200 },
        aspectRatio: { type: 'string', maxLength: 16 },
        subAction: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          description: 'stage_produce: quote|execute|retake|stitch|status; interactive_story: get|list|create|replace|update|link_node|import_canvas; adapt_drama: analyze|status(jobId,analysisId,runId)|list|get|regenerate_suggestions|draft_script|replan|build_workflow',
        },
        targetDurationSec: {
          type: 'integer', minimum: 1, maximum: 60,
          description: 'Explicit episode seconds only.',
        },
        storyId: { type: 'string', minLength: 1, maxLength: 128 },
        story: {
          type: 'object',
          additionalProperties: true,
          description: 'create/replace: {startNodeId,nodes:[{id,title,role:"scene"|"branch"|"ending",choices?,ending?}]}',
        },
      },
    },
  ),
  !community ? buildScopedKernelTool(
    'opendesign_publish',
    pilotPublishDescription,
    ['params'],
    { target: ['local_market', 'cloud_web'], action: ['publish', 'status', 'deploy_status'] },
    { studios: ['game', 'design'], projectIdRequired: true },
  ) : buildScopedKernelTool(
    'opendesign_publish',
    pilotPublishDescription + (agent
      ? ' ' + htmlPublishTool.description
      : ' Use html_community list/status for account publications without a project. Confirm HTML changes in Studio.'),
    ['params'],
    {
      target: ['local_market', 'cloud_web', 'html_community'],
      action: ['publish', 'status', 'deploy_status', 'list', ...(agent ? ['prepare_upload', 'deploy', 'submit', 'withdraw'] : [])],
    },
    {
      studios: ['game', 'design'],
      requiredExtra: ['studio_optional'],
      approvalId: agent,
      anyOf: [
        agent
          ? { properties: { target: { const: 'html_community' }, params: htmlPublishTool.inputSchema.properties.params } }
          : { properties: { target: { const: 'html_community' }, action: { enum: ['list', 'status'] } } },
        {
          required: ['params'],
          properties: {
            target: { const: 'cloud_web' },
            action: agent ? htmlPublishTool.inputSchema.properties.action : { enum: ['list', 'status', 'deploy_status'] },
            params: { type: 'object', required: ['targetKind'], properties: { targetKind: { const: 'html' } }, additionalProperties: true },
          },
        },
        {
          required: ['studio', 'projectId'],
          properties: { target: { const: 'cloud_web' }, action: { enum: ['status', 'deploy_status'] } },
        },
        {
          required: ['studio', 'projectId'],
          properties: { target: { const: 'local_market' }, studio: { const: 'game' }, action: { const: 'publish' } },
        },
      ],
    },
  ),
  buildScopedKernelTool(
    'opendesign_present',
    'Read-only Studio previews. For TV canvas media including stitched videos, use target="artifact", studio="tv", projectId and assetId from opendesign_project_read(action="outputs"), optionally canvasId. For a whole project use target="artifact" with studio+projectId (optional canvasId or storyId for TV). For workspace library assets use assetId(+versionId) alone. target=workspace_surface with surface=explore|templates|providers opens workspace discovery or sign-in/upgrade cards (pass entry with surface=providers).',
    ['canvasId', 'storyId', 'sessionId', 'assetId', 'versionId', 'animation', 'surface', 'entry', 'presentation', 'embedded', 'expectedRevision', 'expectedVersionId'],
    { target: ['artifact', 'workspace_surface'] },
    {
      studios: ['game', 'design', 'motion', 'tv'],
      includeProjectId: true,
      projectIdRequired: false,
      extraProperties: {
        assetId: { type: 'string', minLength: 1, maxLength: 1024, description: 'Workspace asset UUID or TV output ID, relative path or filename.' },
      },
      requiredExtra: ['studio_optional'],
    },
  ),
];

export const pilotTurnKernelTools = buildPilotTools(true);
export const htmlAgentPilotTools = buildPilotTools(true, true);
export const standardPilotTools = buildPilotTools(false);
export const standardPilotToolsByName = new Map(standardPilotTools.map(tool => [tool.name, tool]));
export const pilotTurnToolsByName = new Map(pilotTurnKernelTools.map(tool => [tool.name, tool]));

const retiredSandboxFileGuidance: Record<string, string> = {
  opendesign_file_read: 'Read the files directly in the project\'s mounted directory under /workspace/projects/.',
  opendesign_file_write: 'Edit the files directly in the project\'s mounted directory under /workspace/projects/.',
};

const retiredVerifiers: Record<string, string> = {
  playtest: 'Open index.html in the game\'s mounted directory in your sandbox browser and play it there.',
  simulate: 'Run logic.js in your sandbox with Node, or load it in the sandbox browser.',
};

const propOperations = ['search_game_props', 'import_game_prop'].map(action => {
  const read = action === 'search_game_props';
  return {
    name: 'openmotion_game_' + action,
    annotations: { readOnlyHint: read },
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        ...(read
          ? { query: { type: 'string', maxLength: 200 } }
          : { catalogId: { type: 'string', maxLength: 256 }, palette: { enum: Object.keys(gamePropPalettes) } }),
      },
      required: read ? ['id'] : ['id', 'catalogId'],
      additionalProperties: false,
    },
  };
});
const gameOperations = new Map([...gameTools, ...propOperations].map(tool => [tool.name, tool]));

/** Throws a descriptive `ToolInputError` when an Agent attempts MCP file read/write on a sandbox-mounted studio. */
export function assertNotSandboxMountedFileTool(name: string, raw: Args): void {
  if (!Object.hasOwn(retiredSandboxFileGuidance, name)) return;
  if (raw.studio === 'game' || raw.studio === 'design') {
    throw new ToolInputError(
      `studio="${raw.studio}" is not available on ${name} in cloud. ${retiredSandboxFileGuidance[name]}`,
      'studio',
      'invalid_enum',
    );
  }
}

/** A game the Agent asks to create, or to copy from a game its conversation has mounted (OPEND-6489). */
export type PilotGameCreation = {
  action: 'create' | 'duplicate';
  requestId: string;
  sourceGameId?: string;
  fields?: {
    prompt?: string;
    title?: string;
    genre?: string;
    style?: string;
    setting?: string;
    orientation?: string;
    playableAd?: boolean;
    runtimeKits?: GameRuntimeKitId[];
  };
};

/** The create or duplicate request of a `studio="game"` `opendesign_project_write` call, or undefined for any other call. */
export function pilotGameCreation(name: string, raw: Args): PilotGameCreation | undefined {
  if (name !== 'opendesign_project_write' || raw.studio !== 'game' || (raw.action !== 'create' && raw.action !== 'duplicate')) {
    return undefined;
  }
  const input = normalizeGameKernelArgs(name, raw) as Args;
  assertProjectWriteMetaFieldScope(input);
  validateInput(gameToolsByName.get(name)!.inputSchema, input);
  const { studio: _studio, projectId, action, requestId, params, status, ...fields } = input;
  if (typeof requestId !== 'string') throw new ToolInputError(`requestId is required to ${action} a game.`, 'requestId', 'missing');
  if (params !== undefined || status !== undefined) {
    throw new ToolInputError(`Pass the ${action} fields at the top level; status and params are not used.`, 'params', 'invalid_combination');
  }
  if (action === 'duplicate') {
    if (typeof projectId !== 'string') throw new ToolInputError('Pass the game to copy as projectId.', 'projectId', 'missing');
    if (Object.keys(fields).length) throw new ToolInputError('duplicate copies the game as it is; update the copy afterwards.', 'action', 'invalid_combination');
    return { action, requestId, sourceGameId: projectId };
  }
  if (projectId !== undefined) throw new ToolInputError('create makes a new game; do not pass projectId.', 'projectId', 'invalid_combination');
  if (typeof fields.prompt !== 'string' && typeof fields.title !== 'string') {
    throw new ToolInputError('Describe the new game in prompt, or give it a title.', 'prompt', 'missing');
  }
  return { action: 'create', requestId, fields: fields as PilotGameCreation['fields'] };
}

/** A design project the Agent asks to create; it joins the conversation's projects and is mounted (OPEND-6489). */
export type PilotDesignCreation = {
  requestId: string;
  title?: string;
  scenario?: DesignScenarioId;
  templateId?: string;
  designSystemId?: string;
};

const DESIGN_CREATE_FIELDS = new Set(['studio', 'action', 'requestId', 'title', 'prompt', 'scenario', 'templateId', 'designSystemId']);

/**
 * The create request of a `studio="design"` `opendesign_project_write` call, or undefined for any other call. A cloud
 * design project is edited in its mounted directory, so creating it is the only design write.
 */
export function pilotDesignCreation(name: string, raw: Args): PilotDesignCreation | undefined {
  if (name !== 'opendesign_project_write' || raw.studio !== 'design') return undefined;
  if (raw.action !== 'create') {
    const actionLabel = typeof raw.action === 'string' && raw.action.trim() ? raw.action.trim() : String(raw.action ?? '');
    throw new CloudError(
      'INVALID_ARGUMENT',
      `UNSUPPORTED_ACTION: Action "${actionLabel}" is not supported for opendesign_project_write(studio="design"). Design projects only support action="create" (e.g. opendesign_project_write(studio="design", action="create", requestId="<id>", title="<title>", scenario="prototype")); to update an existing project, edit files directly in its mounted directory and call opendesign_present(target="artifact", studio="design", projectId="<projectId>").`,
      {
        status: 400,
        applied: false,
        details: {
          legacyCode: 'UNSUPPORTED_ACTION',
          studio: 'design',
          action: actionLabel,
          supportedActions: ['create'],
          example: 'opendesign_project_write(studio="design", action="create", requestId="<id>", title="<title>", scenario="prototype")',
        },
      },
    );
  }
  const extra = Object.keys(raw).find(key => !DESIGN_CREATE_FIELDS.has(key) && raw[key] !== undefined);
  if (extra) throw new ToolInputError(`${extra} is not used to create a design project.`, extra, 'invalid_combination');
  const normalizedScenario = normalizeDesignScenario(raw.scenario);
  const input = normalizedScenario !== undefined ? { ...raw, scenario: normalizedScenario } : raw;
  validateInput(pilotTurnToolsByName.get(name)!.inputSchema, input);
  const { requestId, title, prompt, scenario, templateId, designSystemId } = input;
  if (typeof requestId !== 'string') throw new ToolInputError('requestId is required to create a design project.', 'requestId', 'missing');
  const trimmedTitle = typeof title === 'string' && title.trim() ? title.trim() : undefined;
  const fallbackTitle = !trimmedTitle && typeof prompt === 'string' && prompt.trim()
    ? prompt.trim().replace(/\s+/g, ' ').slice(0, 80)
    : undefined;
  const resolvedTitle = trimmedTitle ?? fallbackTitle;
  return {
    requestId,
    ...(resolvedTitle ? { title: resolvedTitle } : {}),
    ...(typeof scenario === 'string' ? { scenario: scenario as DesignScenarioId } : {}),
    ...(typeof templateId === 'string' ? { templateId } : {}),
    ...(typeof designSystemId === 'string' ? { designSystemId } : {}),
  };
}

/**
 * Route a validated `studio="game"` Kernel operation to the existing revision-aware game bridge.
 * Whether the conversation may act on the named game is decided by the caller against mounted projects (OPEND-6489).
 */
export function pilotGameOperation(name: string, raw: Args) {
  assertNotSandboxMountedFileTool(name, raw);
  const tool = gameToolsByName.get(name);
  if (!tool) {
    throw new CloudError('NOT_FOUND', `MCP_TOOL_NOT_EXPOSED: ${name}`, { status: 404, applied: false });
  }
  const input = normalizeGameKernelArgs(name, raw) as Args;
  if (name === 'opendesign_project_write') {
    assertProjectWriteMetaFieldScope(input);
  }
  if (name === 'opendesign_verify' && typeof input.verifier === 'string' && Object.hasOwn(retiredVerifiers, input.verifier)) {
    throw new ToolInputError(`verifier="${input.verifier}" is not available in OpenGame cloud. ${retiredVerifiers[input.verifier]}`, 'verifier', 'invalid_enum');
  }
  validateInput(tool.inputSchema, input);
  const { studio, projectId, action, target: _target, verifier, params, ...fields } = input;
  if (studio !== 'game') {
    throw new ToolInputError(`${name} with target="${String(_target ?? '')}" is only supported for studio="game".`, 'studio', 'invalid_enum');
  }
  if (typeof projectId !== 'string') throw new ToolInputError('Pass the game as projectId.', 'projectId', 'missing');
  const gameId = projectId;
  const nested = (params ?? {}) as Args;
  for (const key of Object.keys(fields)) {
    if (Object.hasOwn(nested, key) && nested[key] !== fields[key]) {
      throw new ToolInputError(`Conflicting ${key} and params.${key}. Pass only ${key}.`, key, 'invalid_combination');
    }
  }
  const options = { ...nested, ...fields };
  if (Object.hasOwn(options, 'id') || Object.hasOwn(options, 'projectId') || Object.hasOwn(options, 'studio')) {
    throw new ToolInputError('Pass the game identity as studio and projectId at the top level.', 'params', 'invalid_combination');
  }

  let operation: string;
  let result = (value: Args): Args => value;
  switch (name) {
    case 'opendesign_project_read':
      operation = 'get';
      result = value => ({ ...value, studio });
      break;
    case 'opendesign_verify':
      operation = verifier === 'compliance' ? 'compliance_audit' : String(verifier);
      break;
    case 'opendesign_project_write':
      operation = String(action);
      break;
    case 'opendesign_studio_action':
      operation = String(action);
      if (action === 'tune' || action === 'trailer') {
        const subAction = options.subAction ?? options.action ?? (action === 'tune' ? inferGameTuneSubAction(options) : undefined);
        if (options.action !== undefined && options.action !== subAction) {
          throw new ToolInputError(`Conflicting ${action} sub-actions.`, 'params', 'invalid_combination');
        }
        delete options.subAction;
        options.action = subAction;
      } else if (action === 'customize') {
        const subAction = options.subAction ?? options.action ?? inferGameCustomizeSubAction(options);
        if (options.action !== undefined && options.action !== subAction) {
          throw new ToolInputError('Conflicting customize sub-actions.', 'params', 'invalid_combination');
        }
        delete options.action;
        if (subAction !== undefined) options.subAction = subAction;
      }
      break;
    case 'opendesign_publish':
      operation = 'publish';
      break;
    default:
      throw new Error('No Pilot game operation for ' + name);
  }
  const usesSubAction = name === 'opendesign_studio_action' && (action === 'tune' || action === 'trailer');
  const bridge = gameOperations.get('openmotion_game_' + operation)!;
  // Bridge fields are flattened from params. Report failures at the caller's original path.
  const recoverable = recoverableTools.has(name);
  let args: Args;
  try {
    const bridgeInput = { ...options, id: gameId };
    const normalized = recoverable
      ? normalizeArgument(bridge.inputSchema, bridgeInput) as Args
      : bridgeInput;
    args = normalizeToolInput(bridge.inputSchema, normalized);
    validateInput(bridge.inputSchema, args, 'arguments', 'arguments', undefined, recoverable ? 'input' : 'schema');
  } catch (error) {
    if (!(error instanceof ToolInputError) || !recoverable) throw error;
    const rawMessage = error.message.replace(/^INVALID_ARGUMENT: /, '');
    const key = error.invalid_field.split(/[.[]/)[0];
    if (Object.hasOwn(fields, key)) throw error;
    const path = key === 'id' ? 'projectId' : key === 'action' && usesSubAction ? 'params.subAction' : 'params.' + key;
    const message = rawMessage.replace('arguments.' + key, () => 'arguments.' + path);
    throw new ToolInputError(message, path + error.invalid_field.slice(key.length), error.validation_rule);
  }
  return { bridge, args, result, gameId };
}
