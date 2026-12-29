import { destructiveActionAnnotations, externalDestructiveActionAnnotations } from './mcp-tool-annotations.ts';

/** Hosted OpenDesign project operations available to external MCP clients (Game, Design & TV Studios). */
const studio = { enum: ['game', 'design'] };
const projectStudio = { enum: ['game', 'design', 'tv'] };
const gameStudio = { enum: ['game'] };
const designStudio = { enum: ['design'] };
const tvStudio = { enum: ['tv'] };
const projectId = { type: 'string', minLength: 1, maxLength: 128 };
const canvasId = { type: 'string', minLength: 1, maxLength: 128 };
const nodeId = { type: 'string', minLength: 1, maxLength: 128 };
const versionId = { type: 'string', minLength: 1, maxLength: 200, pattern: '^\\S+$' };
const requestId = { type: 'string', pattern: '^[\\w-]{1,100}$' };
const path = { type: 'string', minLength: 1, maxLength: 240 };
const fileWriteFields = { projectId, expectedVersionId: versionId, requestId };
const files = { type: 'array', minItems: 1, maxItems: 100, items: object({ path, content: { type: 'string' } }) };
const uuid = { type: 'string', pattern: '^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$' };
const assetRef = { assetId: uuid, versionId: uuid };
const scenario = { enum: ['prototype', 'graphic', 'mobile', 'deck', 'webclone', 'dashboard', 'document', 'poster', 'webgl'] };
const tvAspectRatio = { enum: ['9:16', '16:9', '1:1', '4:3', '3:4'] };
const templateId = { type: 'string', minLength: 1, maxLength: 120 };
const designSystemId = { type: 'string', minLength: 1, maxLength: 120 };
const read = { readOnlyHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const approvalId = { type: 'string', format: 'uuid' };
const shareTarget = { enum: ['share'] };
const studioPreview = 'To preview the current saved project, open the returned studioUrl in the user’s local browser when supported, or give the user a clickable link.';

function object(properties: Record<string, unknown>, required = Object.keys(properties)) {
  return { type: 'object', properties, required, additionalProperties: false };
}

export const hostedDesignImport = {
  capability: 'design-import-asset',
  tools: ['openmotion_assets_use', 'opendesign_project_read', 'opendesign_file_read', 'opendesign_file_write'],
  title: 'Use a saved image in a design',
  prompt: 'Import my selected image version from Assets into my Design project. Use the returned path in the page HTML, save against the new version, and open the private preview.',
  help: 'Design imports need assets:read and projects:write in the same workspace. Choose a saved version up to 16 MiB. If the page changed, read it again before saving with a new requestId.',
};

export const externalGameTools = [
  {
    name: 'opendesign_project_read', title: 'OpenDesign · Read Projects',
    description: `List your hosted game, design, or TV projects (studio="game", "design", or "tv") or get one by projectId for its version/revision and studioUrl. ${studioPreview}`,
    inputSchema: {
      ...object({
        studio: projectStudio,
        action: { enum: ['list', 'get'] },
        projectId,
        canvasId,
        nodeId,
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        cursor: { type: 'string', maxLength: 200 },
      }, ['studio', 'action']),
      oneOf: [
        object({ studio, action: { enum: ['list'] } }),
        object({ studio, action: { enum: ['get'] }, projectId }),
        object({
          studio: tvStudio,
          action: { enum: ['list'] },
          limit: { type: 'integer', minimum: 1, maximum: 100 },
          cursor: { type: 'string', maxLength: 200 },
        }, ['studio', 'action']),
        object({
          studio: tvStudio,
          action: { enum: ['get'] },
          projectId,
          canvasId,
          nodeId,
        }, ['studio', 'action', 'projectId']),
      ],
    },
    annotations: read,
  },
  {
    name: 'opendesign_project_write', title: 'OpenDesign · Create Project',
    description: `Create an owned game, design, or TV project (studio="game", "design", or "tv") with a title and a stable requestId, or update TV project metadata. Design projects accept optional scenario, templateId, or designSystemId; TV projects accept optional aspectRatio, templateId, or prompt. Reuse requestId when retrying. ${studioPreview}`,
    inputSchema: {
      ...object({
        studio: projectStudio,
        action: { enum: ['create', 'update_meta'] },
        projectId,
        canvasId,
        title: { type: 'string', minLength: 1, maxLength: 200 },
        prompt: { type: 'string', maxLength: 4000 },
        requestId,
        scenario,
        aspectRatio: tvAspectRatio,
        templateId,
        designSystemId,
      }, ['studio', 'action']),
      oneOf: [
        object({ studio: gameStudio, action: { enum: ['create'] }, title: { type: 'string', minLength: 1, maxLength: 200 }, requestId }),
        object({
          studio: designStudio,
          action: { enum: ['create'] },
          title: { type: 'string', minLength: 1, maxLength: 200 },
          requestId,
          scenario,
          templateId,
          designSystemId,
        }, ['studio', 'action', 'title', 'requestId']),
        object({
          studio: tvStudio,
          action: { enum: ['create'] },
          title: { type: 'string', minLength: 1, maxLength: 200 },
          prompt: { type: 'string', maxLength: 4000 },
          requestId,
          aspectRatio: tvAspectRatio,
          templateId,
        }, ['studio', 'action', 'title', 'requestId']),
        object({
          studio: tvStudio,
          action: { enum: ['update_meta'] },
          projectId,
          canvasId,
          title: { type: 'string', minLength: 1, maxLength: 200 },
          aspectRatio: tvAspectRatio,
          requestId,
        }, ['studio', 'action', 'projectId']),
      ],
    },
    annotations: write,
  },
  {
    name: 'opendesign_file_read', title: 'OpenDesign · Read Files',
    description: 'List the files in a game or design project or read one UTF-8 source file by relative path. Pass versionId to read a pinned version.',
    inputSchema: {
      ...object({ studio, action: { enum: ['list', 'read'] }, projectId, versionId, path }, ['studio', 'action', 'projectId']),
      oneOf: [
        object({ studio, action: { enum: ['list'] }, projectId, versionId }, ['studio', 'action', 'projectId']),
        object({ studio, action: { enum: ['read'] }, projectId, versionId, path }, ['studio', 'action', 'projectId', 'path']),
      ],
    },
    annotations: read,
  },
  {
    name: 'opendesign_file_write', title: 'OpenDesign · Write Files',
    description: `Use write for UTF-8 game or design files (optional action for design only). For design only, import_asset copies a workspace asset up to 16 MiB by assetId and versionId to an optional path. Use the returned path in HTML and the new project versionId as expectedVersionId for the next write. Reuse requestId only for identical retries. ${studioPreview}`,
    inputSchema: {
      ...object({ studio, action: { enum: ['write', 'import_asset'] }, ...fileWriteFields, files, ...assetRef, path },
        ['studio', ...Object.keys(fileWriteFields)]),
      oneOf: [
        object({ studio: gameStudio, action: { const: 'write' }, ...fileWriteFields, files }),
        object({ studio: designStudio, action: { const: 'write' }, ...fileWriteFields, files }, ['studio', ...Object.keys(fileWriteFields), 'files']),
        object({ studio: designStudio, action: { enum: ['import_asset'] }, ...fileWriteFields, ...assetRef, path },
          ['studio', 'action', ...Object.keys(fileWriteFields), 'assetId', 'versionId']),
      ],
    },
    annotations: destructiveActionAnnotations,
  },
  {
    name: 'opendesign_studio_action', title: 'OpenDesign · TV Studio Action',
    description: `Author and run cloud TV Studio canvas workflows (studio="tv"): canvas_author edits nodes/edges at zero spend (params.expectedRevision + params.graph or params.operations), stage_produce previews quotes (params.dryRun=true) or runs a human-confirmed quoteId, and adapt_drama/interactive_story manage advanced TV workflows when enabled. ${studioPreview}`,
    inputSchema: object({
      studio: tvStudio,
      action: { enum: ['canvas_author', 'stage_produce', 'adapt_drama', 'interactive_story'] },
      projectId,
      canvasId,
      requestId,
      params: {
        type: 'object',
        additionalProperties: true,
        properties: {
          expectedRevision: { type: 'string', pattern: '^[0-9]{1,19}$' },
          canvasId,
          graph: { type: 'object', additionalProperties: true },
          operations: { type: 'array', maxItems: 200, items: { type: 'object', additionalProperties: true } },
          dryRun: { type: 'boolean' },
          quoteId: { type: 'string', minLength: 1, maxLength: 128 },
          batchId: { type: 'string', minLength: 1, maxLength: 128 },
          nodeId,
          nodeIds: { type: 'array', maxItems: 100, items: nodeId },
          subAction: { type: 'string', maxLength: 40 },
          title: { type: 'string', maxLength: 200 },
          aspectRatio: tvAspectRatio,
          story: { type: 'object', additionalProperties: true },
        },
      },
    }, ['studio', 'action']),
    annotations: destructiveActionAnnotations,
  },
  {
    name: 'opendesign_verify', title: 'OpenDesign · Verify TV Canvas',
    description: 'Run a read-only audit on a TV Studio canvas or interactive story (studio="tv", verifier="canvas_audit" or "interactive_audit") to check wiring, references, models, and durations before paid production.',
    inputSchema: object({
      studio: tvStudio,
      verifier: { enum: ['canvas_audit', 'interactive_audit'] },
      projectId,
      canvasId,
      params: { type: 'object', additionalProperties: true },
    }, ['studio', 'verifier', 'projectId']),
    annotations: read,
  },
  {
    name: 'opendesign_present', title: 'OpenDesign · Manage Public Share',
    description: 'Manage public sharing for a game or design project when the user explicitly requests it. Approve in Studio before publishing or stopping a public link. Publish the current saved versionId, check status, stop public access, or resume the last shared version. For a Studio preview, use the studioUrl from project get, create, or file write.',
    inputSchema: {
      ...object({ studio, target: shareTarget, projectId, action: { enum: ['publish', 'status', 'stop', 'resume'] }, versionId, approvalId }, ['studio', 'target', 'projectId', 'action']),
      oneOf: [
        object({ studio, target: shareTarget, projectId, action: { enum: ['publish'] }, versionId, approvalId }, ['studio', 'target', 'projectId', 'action', 'versionId']),
        ...['status', 'stop', 'resume'].map(action => object({ studio, target: shareTarget, projectId, action: { enum: [action] }, approvalId }, ['studio', 'target', 'projectId', 'action'])),
      ],
    },
    annotations: externalDestructiveActionAnnotations,
  },
] as const;

export type ExternalGameToolName = typeof externalGameTools[number]['name'];
