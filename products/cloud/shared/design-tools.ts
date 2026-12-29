/**
 * Public MCP tool schemas for OpenMotion Design Studio.
 * Pure, browser-safe schema definitions imported by shared/phase1-tools.ts and WebMCP.
 * Server-side execution lives in design-projects.ts (dispatchDesignTool).
 */
import { designExportFormats, designScenarios } from './design-project.ts';
import { destructiveActionAnnotations, externalDestructiveActionAnnotations } from './mcp-tool-annotations.ts';

const read = { readOnlyHint: true, openWorldHint: false };

const obj = <T extends Record<string, unknown>>(properties: T, required: string[] = []) => ({
  type: 'object', properties, required, additionalProperties: false,
});
const uuid = { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' };
const revision = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const id = { type: 'string', minLength: 1, maxLength: 128 };
const relPath = { type: 'string', minLength: 1, maxLength: 240 };
const scenarioEnum = { enum: designScenarios.map(s => s.id) };

const anchorSchema = obj({
  filePath: relPath,
  viewport: obj({
    id: { enum: ['desktop', 'tablet', 'mobile'] },
    width: { type: 'number', minimum: 1, maximum: 16384 },
    height: { type: 'number', minimum: 1, maximum: 16384 },
  }, ['id', 'width', 'height']),
  scroll: obj({
    x: { type: 'number' },
    y: { type: 'number' },
    containers: {
      type: 'array',
      maxItems: 24,
      items: obj({
        selector: { type: 'string', minLength: 1, maxLength: 1000 },
        x: { type: 'number' },
        y: { type: 'number' },
      }, ['selector', 'x', 'y']),
    },
  }, ['x', 'y']),
  slideIndex: { type: 'integer', minimum: 0, maximum: 1000 },
  isolatedSlide: { type: 'boolean' },
  element: obj({
    selector: { type: 'string', minLength: 1, maxLength: 500 },
    elementId: { type: 'string', minLength: 1, maxLength: 200 },
    tagName: { type: 'string', minLength: 1, maxLength: 64 },
    label: { type: 'string', minLength: 1, maxLength: 200 },
    text: { type: 'string', maxLength: 1000 },
    htmlHint: { type: 'string', maxLength: 1000 },
    box: obj({
      x: { type: 'number', minimum: -1e6, maximum: 1e6 },
      y: { type: 'number', minimum: -1e6, maximum: 1e6 },
      width: { type: 'number', minimum: 0, maximum: 1e6 },
      height: { type: 'number', minimum: 0, maximum: 1e6 },
    }, ['x', 'y', 'width', 'height']),
  }, ['selector', 'tagName', 'label', 'box']),
  region: obj({
    x: { type: 'number', minimum: -1e6, maximum: 1e6 },
    y: { type: 'number', minimum: -1e6, maximum: 1e6 },
    width: { type: 'number', minimum: 0, maximum: 1e6 },
    height: { type: 'number', minimum: 0, maximum: 1e6 },
  }, ['x', 'y', 'width', 'height']),
  annotation: { type: 'object', additionalProperties: true },
}, ['filePath', 'viewport']);

export const designTools = [
  {
    name: 'openmotion_design_catalog',
    title: 'OpenMotion · Design Catalog',
    description: 'Read-only discovery for Design Studio HTML scenarios (prototype, deck, document, web-clone, live-artifact, webgl), starter templates, design systems (DESIGN.md + tokens.css), design Skills and craft rules. Read openmotion://workflow/design/start and the chosen scenario guide before authoring a new design project.',
    inputSchema: obj({
      action: { enum: ['list_scenarios', 'list_templates', 'get_template', 'list_skills', 'get_skill', 'list_design_systems', 'get_design_system', 'get_craft'] },
      id: { type: 'string', minLength: 1, maxLength: 128, description: 'Template, skill, design-system or craft document id.' },
      scenario: scenarioEnum,
      category: { type: 'string', minLength: 1, maxLength: 80 },
      q: { type: 'string', maxLength: 200 },
      limit: { type: 'integer', minimum: 1, maximum: 200 },
      cursor: { type: 'string', maxLength: 40 },
      referencePath: relPath,
    }, ['action']),
    annotations: read,
  },
  {
    name: 'openmotion_design_project',
    title: 'OpenMotion · Design Project',
    description: 'Create, inspect, organize, apply_design_system (write catalog DESIGN.md + tokens.css and link ./tokens.css server-side onto an existing project without copying raw CSS), preview, open in a local app, deploy to a live Open Design Cloud share link (deploy, deploy_status, unpublish), export (zip, open-design round-trip zip, standalone html, pdf, png, pptx) and import (Open Design / Claude Design / OpenMotion ZIP or folder) HTML Design Studio projects. Call action=open after editing so the user gets the live previewUrl and Studio editorUrl; call action=deploy (requires OpenDesign sign-in) to publish a unique HTTPS share URL. action=export preserves Unicode filenames, registers a safe same-origin downloadUrl, filename, sizeBytes and exportId without exposing host OS paths (passing outputPath additionally writes a local copy to disk); delete requires the project to be in Trash first. Visual export (pdf, png, pptx) requires an HTML entry file and renders offline with external network resources blocked, returning blockedExternalResources, blockedExternalResourceCount and warnings so you can bundle local assets. Chromium runs with its sandbox by default. If it cannot start, visual export returns 503 UNSUPPORTED. Only local Linux visual exports can explicitly opt out.',
    inputSchema: obj({
      action: { enum: ['create', 'list', 'get', 'apply_design_system', 'rename', 'duplicate', 'trash', 'restore', 'delete', 'open', 'open_in', 'export', 'import', 'deploy', 'deploy_status', 'unpublish'] },
      projectId: uuid,
      requestId: id,
      expectedRevision: revision,
      scenario: scenarioEnum,
      title: { type: 'string', minLength: 1, maxLength: 120 },
      expectedTitle: { type: 'string', minLength: 1, maxLength: 120 },
      templateId: id,
      designSystemId: id,
      trashed: { type: 'boolean' },
      editorId: { type: 'string', minLength: 1, maxLength: 40, description: 'Local app id for open_in (cursor, vscode, windsurf, zed, antigravity, webstorm, xcode, finder, terminal, warp).' },
      format: { enum: [...designExportFormats] },
      versionId: uuid,
      filePath: relPath,
      workspaceId: { type: 'string', minLength: 1, maxLength: 128, description: 'Optional OpenDesign workspace ID for action=deploy (defaults to the signed-in personal workspace).' },
      approvalId: { ...uuid, description: 'Approval ID from a Studio-confirmed deploy or unpublish request.' },
      deployMode: { enum: ['publish', 'resume', 'new_link'], description: 'Deployment mode for action=deploy: publish (deploy or update live link), resume (reopen a stopped link), or new_link (allocate a fresh share URL).' },
      refresh: { type: 'boolean', description: 'When true on action=deploy_status, verify live remote share status with OpenDesign.' },
      outputPath: { type: 'string', minLength: 1, maxLength: 1000, description: 'Optional local destination path for export.' },
      sourcePath: { type: 'string', minLength: 1, maxLength: 1000, description: 'Local ZIP file or project folder path for import.' },
    }, ['action']),
    annotations: externalDestructiveActionAnnotations,
  },
  {
    name: 'openmotion_design_edit',
    title: 'OpenMotion · Design Edit',
    description: 'Read and edit files in an HTML Design Studio project with revision protection and version history. Always read the project first (openmotion_design_project action=get) to obtain current expectedRevision. Every action=write atomically persists files and creates a new immutable vN version snapshot. action=restore_version makes the selected version current and preserves every saved version. It returns changed=false when the target is already current and its files and entry point match. action=import_asset copies a pinned workspace asset version (assetId+versionId from openmotion_assets_use) into the project as a binary file and returns its project-relative path for use in HTML; requires expectedRevision; creates a new version.',
    inputSchema: obj({
      action: { enum: ['read_file', 'write', 'list_versions', 'restore_version', 'import_asset'] },
      projectId: uuid,
      requestId: id,
      expectedRevision: revision,
      assetId: uuid,
      path: relPath,
      offset: { type: 'integer', minimum: 0, maximum: 50_000_000 },
      limit: { type: 'integer', minimum: 1, maximum: 500_000 },
      files: {
        type: 'array', minItems: 1, maxItems: 100,
        items: obj({ path: relPath, content: { type: 'string' } }, ['path', 'content']),
      },
      deletes: { type: 'array', maxItems: 100, items: relPath },
      entry: relPath,
      summary: { type: 'string', maxLength: 300 },
      prompt: { type: 'string', maxLength: 4000 },
      versionId: uuid,
      cursor: { type: 'string', maxLength: 40 },
    }, ['action', 'projectId']),
    annotations: destructiveActionAnnotations,
  },
  {
    name: 'openmotion_design_comments',
    title: 'OpenMotion · Design Comments',
    description: 'List, create, resolve/update and delete element or region review annotations on an HTML Design Studio project. When revising from user annotations, call action=list for full anchors, read and edit only the marked elements via openmotion_design_edit, then mark each addressed comment status=resolved using its commentRevision.',
    inputSchema: obj({
      action: { enum: ['list', 'create', 'update', 'delete'] },
      projectId: uuid,
      requestId: id,
      expectedRevision: revision,
      commentId: uuid,
      expectedCommentRevision: { type: 'integer', minimum: 1, maximum: 1_000_000 },
      text: { type: 'string', minLength: 1, maxLength: 4000 },
      status: { enum: ['open', 'resolved'] },
      anchor: anchorSchema,
    }, ['action', 'projectId']),
    annotations: destructiveActionAnnotations,
  },
  {
    name: 'openmotion_design_verify',
    title: 'OpenMotion · Design Verify',
    description: 'Run read-only headless Chromium verification on an HTML Design Studio project across one or more viewports (default 1280x800) with optional lightweight interaction steps (click, fill, select, wait, assertSelector, assertNoOverflow). Audits horizontal overflow (overflowX and delta px), console errors, uncaught page errors, broken images, and deck/exported .pptx structure (slide count, 16:9 dimensions, speaker-notes coverage, empty slides). Renders offline with external network resources isolated and writes screenshots plus a downscaled contactSheetPath in a workspace diagnostic folder outside project files for visual inspection.',
    inputSchema: obj({
      projectId: uuid,
      entry: relPath,
      viewports: {
        type: 'array',
        minItems: 1,
        maxItems: 6,
        items: obj({
          width: { type: 'integer', minimum: 240, maximum: 3840 },
          height: { type: 'integer', minimum: 240, maximum: 3840 },
          label: { type: 'string', minLength: 1, maxLength: 40 },
        }, ['width', 'height']),
      },
      steps: {
        type: 'array',
        maxItems: 40,
        items: obj({
          type: { enum: ['click', 'fill', 'select', 'wait', 'assertSelector', 'assertNoOverflow'] },
          selector: { type: 'string', minLength: 1, maxLength: 300 },
          value: { type: 'string', maxLength: 2000 },
          ms: { type: 'integer', minimum: 0, maximum: 10000 },
          textContains: { type: 'string', maxLength: 500 },
          visible: { type: 'boolean' },
          minCount: { type: 'integer', minimum: 0, maximum: 1000 },
          viewport: { type: 'string', minLength: 1, maxLength: 40 },
          label: { type: 'string', minLength: 1, maxLength: 60 },
        }, ['type']),
      },
      checkExportedPptx: {
        type: 'boolean',
        description: 'Explicitly audit the latest exported .pptx even when it predates the current revision (set false to skip automatic deck PPTX checks).',
      },
      exportId: {
        ...uuid,
        description: 'Explicit exported .pptx exportId to audit.',
      },
    }, ['projectId']),
    annotations: read,
  },
] as const;

/** The cloud project adapter does not implement local publishing operations. */
export const cloudDesignTools = designTools.filter(tool => tool.name !== 'openmotion_design_verify').map(tool => {
  if (tool.name !== 'openmotion_design_project') return tool;
  const { deployMode, refresh, workspaceId, ...properties } = tool.inputSchema.properties;
  return {
    ...tool,
    annotations: { ...tool.annotations, openWorldHint: false },
    description: 'Create, inspect, organize, apply_design_system (write catalog DESIGN.md + tokens.css and link ./tokens.css server-side onto an existing project), preview, open in a local app, export (zip, open-design round-trip zip, standalone html, pdf, png, pptx) and import (Open Design / Claude Design / OpenMotion ZIP or folder) HTML Design Studio projects. Call action=open after editing so the user gets the live previewUrl and Studio editorUrl. Export with outputPath writes the artifact to disk; delete requires the project to be in Trash first.',
    inputSchema: {
      ...tool.inputSchema,
      properties: { ...properties, action: { enum: properties.action.enum.filter(action => !['deploy', 'deploy_status', 'unpublish'].includes(action)) } },
    },
  };
});
