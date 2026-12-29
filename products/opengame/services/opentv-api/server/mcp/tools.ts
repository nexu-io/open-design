import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { GenerationTrace } from '../generation-tracking.ts';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseWorkflowScope } from '../../../../packages/opentv-shared/workflow-scope.ts';
import { ensureNonOverlappingLayout } from '../../../../packages/opentv-shared/canvas-graph.ts';
import { rankAgentModels } from '../agents/model-catalog.ts';
import { canvasWrites, type TurnGuard } from '../agents/turn-guard.ts';
import { healthVersion } from '../diagnostics.ts';
import { REPO_ROOT } from '../paths.ts';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js';
import { z } from 'zod';
import { normalizeNodeStylePresets, STYLE_PRESETS_SCHEMA } from './preset-schema.ts';
import { WORKFLOW_TEMPLATE_CATEGORIES } from '../../../../packages/opentv-shared/types.ts';
import type {
  AspectRatio,
  AssetCategory,
  AssetItem,
  AssetKind,
  AssetRef,
  AssetRole,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  CanvasNodeData,
  ModelDescriptor,
  ModelModality,
  NodeType,
  ProjectMetadata,
} from '../../../../packages/opentv-shared/types.ts';
import { isModelAvailable, NODE_RESOLUTIONS } from '../../../../packages/opentv-shared/model-capabilities.ts';
import { studioPreview } from './preview.ts';
import { emitEvent, eventBus } from '../events.ts';
import {
  detectRemakeShots,
  extractShotAssets,
  ffmpegMedia,
  probeRemakeInput,
  trimRemakeSource,
} from '../media/ffmpeg.ts';
import { downloadVideo } from '../remake/url-ingest.ts';
import type { AdaptService } from '../remake/adapt.ts';
import { loadCreativeSopBundle } from '../remake/creative-sop.ts';
import { createAdaptMcpTools } from './adapt-tools.ts';
import { createInteractiveMcpTools, INTERACTIVE_MCP_TOOL_CATEGORIES } from './interactive-tools.ts';
import { enrichAssetRefsWithDimensions } from '../media/image-dimensions.ts';
import { assertValidMediaInputs } from '../media/validate-media.ts';
import {
  buildScultaAsset,
  type BuildScultaOptions,
  getScultaStatus,
  renderScultaGlbView,
  SCULTA_PRESETS,
} from '../media/sculta.ts';
import { resolveInputAsset, singleProjectInputs } from '../projects/source-access.ts';
import { exportProjectZip } from '../projects/archive.ts';
import { extractProjectEntities } from '../projects/entities.ts';
import {
  CANVAS_REVISION_PATTERN,
  CanvasRevisionConflictError,
  ProjectStore,
  isCanonicalProjectId,
  clientProject,
  sanitizeFilename,
  sanitizeId,
} from '../projects/store.ts';
import {
  audioTrackForBinding,
  bindNewNodeModel,
  loadGraphModels,
  modelUpdateModes,
  normalizeCanvasMedia,
  prepareAudioModelUpdate,
  reconcileAudioNodeModelUpdate,
} from '../projects/account-models.ts';
import { TemplateStore } from '../projects/templates.ts';
import { getSkillStore, SkillStore } from '../skills/store.ts';
import { cancelLocalH3, getLocalH3LaunchStatus, startLocalH3 } from '../providers/h3-install.ts';
import { runLocalH3Doctor } from '../providers/local-video.ts';
import { createWorkflowProviderAdapter, getProviderService, ProviderService } from '../providers/store.ts';
import { NodeValidationError, WorkflowExecutor } from '../workflows/executor.ts';
import { normalizeTrackingHostId } from '../../../../packages/opentv-shared/tracking-config.ts';
import type { OpenTvTracker, RequestTrackingContext } from '../tracking.ts';
import { MissingProviderCredentialsError } from '../providers/errors.ts';
import { accountHint, accountResult, accountSummary, needsLogin } from './account.ts';
import { redactSecrets } from './doctor.ts';
import { DEFAULT_MCP_TOOL_TIMEOUT_SEC } from './hosts.ts';
import { readRuntimeState, resolveOpenTvHome } from './runtime-state.ts';

function buildStudioPreviewUrl(deps: McpDeps, opts: Parameters<typeof studioPreview>[1]) {
  return studioPreview(process.env, opts, deps.studioOrigin, deps.dshPanel);
}

async function studioRuntime(origin?: string) {
  const runtime = await readRuntimeState().catch(() => null);
  if (!origin || runtime?.origin === origin) return runtime;
  return {
    origin, port: Number(new URL(origin).port || 80), mcpUrl: origin + '/mcp',
    managedBy: process.env.OPENTV_DESKTOP_APP === '1' ? 'desktop-sidecar' : 'server', startedAt: undefined,
  };
}

function openExternalBrowserDetached(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const safeUrl = parsed.toString();
    const isWin = process.platform === 'win32';
    const isMac = process.platform === 'darwin';
    const cmd = isMac ? 'open' : isWin ? 'rundll32.exe' : 'xdg-open';
    const args = isWin ? ['url.dll,FileProtocolHandler', safeUrl] : [safeUrl];
    const child = spawn(cmd, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', () => {
      // Ignore ENOENT (e.g. headless Linux without xdg-open) so the server never crashes.
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

export function mcpServerInfo() {
  return { name: 'opentv', version: healthVersion() };
}

export const OPENTV_MCP_INSTRUCTIONS =
  `${BRAND.displayName} Headless MCP server for local-first AI short dramas, motion comics, reference-drama adaptation, and infinite-canvas video workflows. Call opentv_doctor to inspect local readiness, read opentv://skills/director for canvas orchestration or opentv://skills/drama-adaptation when breaking down a reference video/URL for adaptation, use opentv_adapt_analyze / opentv_adapt_list_sources / opentv_adapt_get_source / opentv_adapt_draft_script / opentv_adapt_build_workflow for reusable 1-to-N short-drama adaptation shared with the /remake UI, import local files in one step with opentv_import_asset, track jobs with opentv_get_job/opentv_list_jobs, and verify outputs with opentv_inspect_media.`;

export function mcpClientApp(name: unknown): string {
  if (typeof name !== 'string' || !name.trim()) return 'none';
  switch (name.trim().toLowerCase()) {
    case 'codex-mcp-client': return 'codex';
    case 'claude-ai': return 'claude';
    case 'visual studio code': return 'vscode';
    default: return normalizeTrackingHostId(name);
  }
}

export interface McpSessionState {
  currentProjectId?: string;
  currentCanvasId?: string;
}

export interface McpDeps {
  studioOrigin?: string;
  dshPanel?: boolean;
  onFailure?: (error: unknown) => void;
  canAccessProject?: (id: string) => boolean;
  /** Host-owned scope for calls originating in an embedded agent turn. */
  conversationKey?: string;
  /** The embedded agent may only inspect this project and export through the host. */
  projectScope?: {
    id: string;
    writeArchive(filename: string, buffer: Buffer): Promise<string>;
  };
  signal?: AbortSignal;
  projectStore: ProjectStore;
  providers: ProviderService;
  executor: WorkflowExecutor;
  templateStore?: TemplateStore;
  adaptService?: AdaptService;
  onProjectCreated?: (projectId: string) => void | Promise<void>;
  skillStore?: SkillStore;
  state?: McpSessionState;
  turn?: TurnGuard;
  tracker?: OpenTvTracker;
  clientApp?: string;
  transport?: 'http' | 'stdio';
  trackingContext?: RequestTrackingContext;
  skipToolCallTracking?: boolean;
  locale?: string;
}

function projectAccess(deps: McpDeps) {
  return (id: string) => isCanonicalProjectId(id) &&
    (!deps.projectScope || id === deps.projectScope.id) &&
    (!deps.turn || id === deps.turn.binding.projectId) &&
    (deps.canAccessProject?.(id) ?? true);
}

function projectAccessFor(deps: McpDeps, projectId: string) {
  const allowed = projectAccess(deps);
  if (!allowed(projectId)) throw new Error('Project not found');
  return allowed;
}

function workflowAccess(deps: McpDeps, projectId: string) {
  const allowed = projectAccessFor(deps, projectId);
  return deps.projectScope || deps.turn ? singleProjectInputs(projectId, allowed) : allowed;
}

function hasProjectRestrictions(deps: McpDeps) {
  return Boolean(deps.canAccessProject || deps.projectScope || deps.turn);
}

function withProjectAccess<T>(deps: McpDeps, run: () => T): T {
  if (!hasProjectRestrictions(deps)) return run();
  const scoped = () => deps.projectStore.withProjectAccess(projectAccess(deps), run);
  // Direct MCP integrations may only supply project permissions. Never fall
  // back to the standalone library if there is no enclosing host identity.
  if (deps.canAccessProject && deps.projectStore.userDataRoot === deps.projectStore.projectsRoot) {
    return deps.projectStore.withUserDataScope(undefined, scoped);
  }
  return scoped();
}

function createMcpProject<T>(deps: McpDeps, initialize: () => Promise<T>) {
  if (deps.projectScope || deps.turn) throw new Error('Cannot create a project in project-scoped mode.');
  return deps.projectStore.withProjectCreation(initialize);
}

export function createDefaultMcpDeps(options: {
  projectsRoot?: string;
  configPath?: string;
  templatesPath?: string;
  skillStore?: SkillStore;
  tracker?: OpenTvTracker;
  transport?: 'http' | 'stdio';
} = {}): McpDeps {
  const projectStore = new ProjectStore(options.projectsRoot);
  const providers = options.configPath
    ? new ProviderService(options.configPath)
    : getProviderService();
  const executor = new WorkflowExecutor(
    projectStore,
    createWorkflowProviderAdapter(providers),
    {},
    options.tracker,
  );
  const templateStore = new TemplateStore(options.templatesPath);
  const skillStore = options.skillStore ?? getSkillStore();
  return {
    projectStore,
    providers,
    executor,
    templateStore,
    skillStore,
    state: {},
    ...(options.tracker ? { tracker: options.tracker } : {}),
    ...(options.transport ? { transport: options.transport } : {}),
    ...(options.transport === 'stdio' ? { trackingContext: { surface: 'external_mcp' } } : {}),
  };
}

export interface McpToolResultPayload {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  inputShape: Record<string, z.ZodTypeAny>;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  handler: (args: Record<string, any>, deps: McpDeps) => Promise<Record<string, unknown>>;
}

export interface McpResourceDefinition {
  uri: string;
  name: string;
  title: string;
  description: string;
  mimeType: string;
  read: (deps: McpDeps) => Promise<string>;
}

const NODE_TYPE_ENUM = z.enum([
  'text',
  'script',
  'image',
  'video',
  'director',
  'editor',
  'audio',
  'stage3d',
]);

const ASPECT_RATIO_ENUM = z.enum(['auto', '9:16', '16:9', '1:1', '4:3', '3:4']);
const RESOLUTION_ENUM = z.enum(NODE_RESOLUTIONS);
// Codex skips tools with tuple-style JSON Schema items. Keep a single numeric schema and exact arity.
const STAGE_VECTOR = z.array(z.number()).length(3);

const EXPECTED_REVISION_SCHEMA = z
  .string()
  .regex(CANVAS_REVISION_PATTERN, 'expectedRevision must be a 64-character lowercase SHA-256 hex digest from opentv_get_canvas')
  .optional()
  .describe('Optional 64-char SHA-256 canvasRevision from opentv_get_canvas for optimistic concurrency control.');

const TARGET_HANDLE_ALIASES = new Map([
  ['first-frame', 'first_frame'], ['start_frame', 'first_frame'],
  ['last-frame', 'last_frame'], ['end_frame', 'last_frame'],
  ['ref-image', 'ref_image'], ['reference', 'ref_image'],
]);
const TARGET_HANDLE_SCHEMA = z.enum([
  'in', 'prompt', 'first_frame', 'last_frame', 'ref_image', 'video', 'audio',
  ...TARGET_HANDLE_ALIASES.keys(),
]).nullable().optional().describe(
  'Use first_frame or last_frame for video frames, ref_image for references only, prompt, video or audio for other inputs. Omit or use in for legacy routing.',
);

function normalizeTargetHandle(handle: string | null | undefined) {
  const parsed = TARGET_HANDLE_SCHEMA.parse(handle);
  return parsed == null ? parsed : TARGET_HANDLE_ALIASES.get(parsed) ?? parsed;
}

function rememberCurrent(deps: McpDeps, projectId: string, canvasId?: string): void {
  if (!deps.state) deps.state = {};
  deps.state.currentProjectId = projectId;
  if (canvasId) deps.state.currentCanvasId = canvasId;
}

function defaultLabelForType(type: NodeType): string {
  switch (type) {
    case 'text':
      return '文本提示';
    case 'script':
      return '分镜脚本';
    case 'director':
      return 'AI 导演';
    case 'image':
      return '图片生成';
    case 'video':
      return '视频生成';
    case 'audio':
      return '音频配音';
    case 'editor':
      return '视频剪辑合成';
    case 'stage3d':
      return '3D 虚拟片场';
  }
}

export function resolveDefaultDimensions(aspectRatio: AspectRatio | undefined): {
  width: number;
  height: number;
} {
  switch (aspectRatio) {
    case '16:9':
      return { width: 1280, height: 720 };
    case '1:1':
      return { width: 1024, height: 1024 };
    case '4:3':
      return { width: 1024, height: 768 };
    case '3:4':
      return { width: 768, height: 1024 };
    case '9:16':
    default:
      return { width: 720, height: 1280 };
  }
}

async function readSkillMarkdown(skillSlug: string): Promise<string> {
  const skillPath = path.join(REPO_ROOT, 'skills', skillSlug, 'SKILL.md');
  if (!existsSync(skillPath)) {
    throw new Error(`Skill file not found: ${skillPath}`);
  }
  return readFile(skillPath, 'utf8');
}

export const OPENTV_MCP_RESOURCES: McpResourceDefinition[] = [
  {
    uri: 'opentv://skills/director',
    name: 'opentv-director',
    title: `${BRAND.displayName} Director Playbook`,
    description: `How coding agents operate an ${BRAND.displayName} local folder & MCP tools to build infinite-canvas video workflows.`,
    mimeType: 'text/markdown',
    read: () => readSkillMarkdown('opentv-director'),
  },
  {
    uri: 'opentv://skills/short-drama',
    name: 'opentv-short-drama',
    title: `${BRAND.displayName} Short Drama Playbook`,
    description: 'End-to-end 9:16 vertical short drama production playbook (script -> keyframes -> H3/HappyWan -> TTS/BGM -> FFmpeg).',
    mimeType: 'text/markdown',
    read: () => readSkillMarkdown('opentv-short-drama'),
  },
  {
    uri: 'opentv://skills/comic-drama',
    name: 'opentv-comic-drama',
    title: `${BRAND.displayName} Motion Comic Playbook`,
    description: 'End-to-end motion comic (漫剧) production playbook (novel -> character sheet -> panels -> motion video -> FFmpeg).',
    mimeType: 'text/markdown',
    read: () => readSkillMarkdown('opentv-comic-drama'),
  },
  {
    uri: 'opentv://skills/sculta-3d',
    name: 'opentv-3d-sculta',
    title: `${BRAND.displayName} 3D Blocking with Sculta (Pure-Rust 3D Engine)`,
    description: 'How to model parametric 3D scenes & props with Sculta-Pipe and wire multi-view renders into HappyWan/Magi2/H3 workflows.',
    mimeType: 'text/markdown',
    read: () => readSkillMarkdown('opentv-3d-sculta'),
  },
  {
    uri: 'opentv://skills/drama-adaptation',
    name: 'opentv-drama-adaptation',
    title: `${BRAND.displayName} Short-Drama Adaptation Playbook`,
    description: `Reference video/link breakdown -> characters & power relationships -> 3 adaptation proposals -> autonomous ${BRAND.displayName} canvas workflow authoring.`,
    mimeType: 'text/markdown',
    read: async () => {
      // MCP clients cannot follow relative filesystem links inside SKILL.md.
      const sop = loadCreativeSopBundle(path.join(REPO_ROOT, 'skills', 'opentv-drama-adaptation'));
      const introduction = await readSkillMarkdown('opentv-drama-adaptation');
      return [introduction, sop.breakdownSop, sop.screenwritingSop, sop.directorSop].filter(Boolean).join('\n\n');
    },
  },
  {
    uri: 'opentv://project/current/canvas',
    name: 'current-canvas',
    title: `Current ${BRAND.displayName} Project Canvas`,
    description: `Live JSON snapshot of the active or most recently updated ${BRAND.displayName} project and its active canvas.`,
    mimeType: 'application/json',
    read: async (deps) => withProjectAccess(deps, async () => {
      const projectId = deps.state?.currentProjectId;
      let project: ProjectMetadata | undefined;
      if (projectId) {
        try {
          project = await deps.projectStore.getProject(projectId);
        } catch {
          project = undefined;
        }
      }
      if (!project) {
        const projects = await deps.projectStore.listProjects();
        project = projects[0];
      }
      if (!project) {
        return JSON.stringify(
          {
            project: null,
            canvas: null,
            message: `No ${BRAND.displayName} projects exist yet. Call opentv_create_project or opentv_open_project.`,
          },
          null,
          2,
        );
      }
      const canvas = await deps.projectStore.getCanvas(
        project.id,
        project.id === projectId ? deps.state?.currentCanvasId || project.activeCanvasId : project.activeCanvasId,
      );
      rememberCurrent(deps, project.id, canvas.id);
      return JSON.stringify({ project: clientProject(project), canvas }, null, 2);
    }),
  },
];

const MAX_IMPORT_ASSET_BYTES = 500 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v']);
const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.aac', '.flac']);
const SCRIPT_EXTENSIONS = new Set(['.txt', '.md', '.json', '.srt', '.vtt']);
const ALLOWED_MEDIA_EXTENSIONS = new Set([
  ...IMAGE_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
]);
const ALLOWED_IMPORT_EXTENSIONS = new Set([
  ...ALLOWED_MEDIA_EXTENSIONS,
  ...SCRIPT_EXTENSIONS,
]);

function isPathInsideDir(targetPath: string, dirPath: string): boolean {
  const normalizedTarget = path.resolve(targetPath);
  const normalizedDir = path.resolve(dirPath);
  if (process.platform === 'win32') {
    const t = normalizedTarget.toLowerCase();
    const d = normalizedDir.toLowerCase();
    return t === d || t.startsWith(d + path.sep);
  }
  return normalizedTarget === normalizedDir || normalizedTarget.startsWith(normalizedDir + path.sep);
}

async function resolveExistingRealDirs(candidates: Array<string | undefined>): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    if (!raw || !raw.trim()) continue;
    const resolved = path.resolve(raw.trim());
    if (!existsSync(resolved)) continue;
    try {
      const real = await realpath(resolved);
      const key = process.platform === 'win32' ? real.toLowerCase() : real;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(real);
      }
    } catch {
      // Ignore unreadable directories.
    }
  }
  return out;
}

export async function validateExternalMediaPath(
  rawPath: string,
  options: {
    allowedExtensions: Set<string>;
    maxBytes?: number;
    projectRootDir?: string;
    projectsRoot?: string;
  },
): Promise<{ realPath: string; sizeBytes: number; ext: string }> {
  if (!rawPath || typeof rawPath !== 'string' || rawPath.includes('\0')) {
    throw new Error('Invalid file path');
  }
  if (!path.isAbsolute(rawPath)) {
    throw new Error(`External file path must be absolute: ${rawPath}`);
  }

  const absPath = path.resolve(rawPath);
  let linkInfo;
  try {
    linkInfo = await lstat(absPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new Error(`File not found: ${absPath}`);
    }
    throw error;
  }
  if (linkInfo.isSymbolicLink()) {
    throw new Error(`Symbolic links are not allowed for external file access: ${absPath}`);
  }
  if (!linkInfo.isFile()) {
    throw new Error(`Path is not a regular file: ${absPath}`);
  }

  const realFile = await realpath(absPath);
  const homeDir = os.homedir();
  const deniedDirs = await resolveExistingRealDirs([
    resolveOpenTvHome(),
    path.join(homeDir, '.ssh'),
    path.join(homeDir, '.aws'),
    path.join(homeDir, '.gnupg'),
    path.join(homeDir, '.config'),
    path.join(homeDir, '.claude'),
    path.join(homeDir, '.codex'),
    path.join(homeDir, '.gemini'),
    '/etc',
    '/private/etc',
    '/proc',
    '/dev',
    '/sys',
  ]);
  for (const denied of deniedDirs) {
    if (isPathInsideDir(realFile, denied)) {
      throw new Error(`Access denied for protected directory: ${absPath}`);
    }
  }

  const envExtraDirs = (process.env.OPENTV_IMPORT_ALLOWED_DIRS ?? '')
    .split(path.delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean);
  const allowedRoots = await resolveExistingRealDirs([
    options.projectRootDir,
    options.projectsRoot,
    os.tmpdir(),
    '/tmp',
    path.join(homeDir, 'Desktop'),
    path.join(homeDir, 'Downloads'),
    path.join(homeDir, 'Documents'),
    path.join(homeDir, 'Movies'),
    path.join(homeDir, 'Pictures'),
    ...envExtraDirs,
  ]);

  const matchedRoot = allowedRoots.find((root) => isPathInsideDir(realFile, root));
  if (!matchedRoot) {
    throw new Error(
      `External file path is outside allowed media roots (project folder, tmp, Desktop/Downloads/Documents/Movies/Pictures, or OPENTV_IMPORT_ALLOWED_DIRS): ${absPath}`,
    );
  }

  const relFromRoot = path.relative(matchedRoot, realFile);
  const relSegments = relFromRoot.split(path.sep).filter(Boolean);
  if (relSegments.some((segment) => segment.startsWith('.'))) {
    throw new Error(`Hidden dotfiles and dot-directories are not allowed: ${absPath}`);
  }

  const ext = path.extname(realFile).toLowerCase();
  if (!ext || !options.allowedExtensions.has(ext)) {
    throw new Error(
      `Unsupported file extension "${ext || '(none)'}" for ${path.basename(realFile)}`,
    );
  }

  if (options.maxBytes !== undefined && linkInfo.size > options.maxBytes) {
    throw new Error(
      `File exceeds max import size (${Math.round(options.maxBytes / (1024 * 1024))} MB): ${absPath}`,
    );
  }

  return { realPath: realFile, sizeBytes: linkInfo.size, ext };
}

const ASSET_CATEGORY_ENUM = z.enum([
  'character',
  'scene',
  'item',
  'image',
  'video',
  'final',
  'audio',
  'script',
  'other',
]);

const ASSET_ROLE_ENUM = z.enum([
  'first_frame',
  'end_frame',
  'reference',
  'character',
  'scene',
  'clip',
  'final',
  'voiceover',
  'bgm',
  'sfx',
  'output',
]);

export type McpToolCategory = 'project' | 'canvas' | 'asset' | 'execution' | 'export';

function toModelInputContract(model: ModelDescriptor): Record<string, unknown> {
  const available = isModelAvailable(model);
  const unavailableReason = !available
    ? (model.unavailableReason ?? model.disabledReason ?? 'Provider credentials missing or model unavailable')
    : undefined;
  return {
    model: model.id,
    modality: model.modality,
    providerId: model.providerId,
    available,
    ...(unavailableReason ? { disabledReason: unavailableReason, unavailableReason } : {}),
    supportedModes: model.supportedModes ?? [],
    supportsFirstLastFrame: Boolean(model.supportsFirstLastFrame),
    supportsReferenceImages: Boolean(model.supportsReferenceImages),
    supportsAudioOutput: Boolean(model.supportsAudioOutput),
    defaultParams: model.defaultParams ?? {},
    paramSpecs: model.paramSpecs ?? [],
    ...(model.capabilities ? { capabilities: model.capabilities } : {}),
  };
}

function assetItemToRef(item: AssetItem, overrideRole?: AssetRole): AssetRef {
  return {
    id: item.id,
    relativePath: item.relativePath,
    url: item.url,
    kind: item.kind,
    category: item.category,
    role: overrideRole ?? item.role,
    mimeType: item.mimeType,
    name: item.name,
    width: item.width,
    height: item.height,
    durationSec: item.durationSec,
    sizeBytes: item.sizeBytes,
    createdAt: item.createdAt,
  };
}

function nodeTypeForAssetKind(kind: AssetKind): NodeType {
  if (kind === 'image') return 'image';
  if (kind === 'video') return 'video';
  if (kind === 'audio') return 'audio';
  return 'text';
}

export async function inspectLocalMediaFile(
  absPath: string,
  relativePath?: string,
): Promise<Record<string, unknown>> {
  const ext = path.extname(absPath).toLowerCase();
  const isImage = IMAGE_EXTENSIONS.has(ext);
  let info;
  try {
    const linkInfo = await lstat(absPath);
    if (linkInfo.isSymbolicLink()) {
      return {
        ok: false,
        filePath: absPath,
        ...(relativePath ? { relativePath } : {}),
        sizeBytes: 0,
        probe: null,
        probeError: 'Symbolic links are not permitted for media inspection',
        checks: {
          exists: true,
          nonEmpty: false,
          playable: false,
          isImage,
          hasVideo: false,
          hasAudio: false,
          durationSec: 0,
          width: 0,
          height: 0,
          fps: 0,
        },
      };
    }
    info = linkInfo;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return {
        ok: false,
        filePath: absPath,
        ...(relativePath ? { relativePath } : {}),
        sizeBytes: 0,
        probe: null,
        probeError: `File not found: ${relativePath ?? absPath}`,
        checks: {
          exists: false,
          nonEmpty: false,
          playable: false,
          isImage,
          hasVideo: false,
          hasAudio: false,
          durationSec: 0,
          width: 0,
          height: 0,
          fps: 0,
        },
      };
    }
    throw error;
  }

  if (!info.isFile()) {
    return {
      ok: false,
      filePath: absPath,
      ...(relativePath ? { relativePath } : {}),
      sizeBytes: 0,
      probe: null,
      probeError: `Target path is not a regular file: ${relativePath ?? absPath}`,
      checks: {
        exists: true,
        nonEmpty: false,
        playable: false,
        isImage,
        hasVideo: false,
        hasAudio: false,
        durationSec: 0,
        width: 0,
        height: 0,
        fps: 0,
      },
    };
  }

  let probe: Awaited<ReturnType<typeof ffmpegMedia.probeMedia>> | null = null;
  let probeError: string | null = null;
  try {
    probe = await ffmpegMedia.probeMedia(absPath);
  } catch (error) {
    probeError = error instanceof Error ? error.message : String(error);
  }
  const hasVideo = Boolean(probe?.hasVideo);
  const hasAudio = Boolean(probe?.hasAudio);
  const hasDimensions = (probe?.width ?? 0) > 0 && (probe?.height ?? 0) > 0;
  const playable =
    info.size > 0 &&
    probeError === null &&
    (isImage
      ? hasDimensions
      : (hasVideo && hasDimensions) ||
        (hasAudio && ((probe?.durationSec ?? 0) > 0 || Boolean(probe?.audioCodec))));
  return {
    ok: playable,
    filePath: absPath,
    ...(relativePath ? { relativePath } : {}),
    sizeBytes: info.size,
    probe,
    ...(probeError ? { probeError } : {}),
    checks: {
      exists: true,
      nonEmpty: info.size > 0,
      playable,
      isImage,
      hasVideo,
      hasAudio,
      durationSec: probe?.durationSec ?? 0,
      width: probe?.width ?? 0,
      height: probe?.height ?? 0,
      fps: probe?.fps ?? 0,
      videoCodec: probe?.videoCodec,
      audioCodec: probe?.audioCodec,
    },
  };
}

export interface ImportProjectAssetInput {
  projectStore: ProjectStore;
  projectId: string;
  sourcePath?: string;
  assetRelativePath?: string;
  filename?: string;
  category?: AssetCategory;
  role?: AssetRole;
  canvasId?: string;
  attachToNodeId?: string;
  attachTarget?: 'input' | 'output';
  createNode?: boolean;
  nodeLabel?: string;
  position?: { x: number; y: number };
  expectedRevision?: string;
}

export interface ImportProjectAssetResult {
  ok: true;
  projectId: string;
  asset: AssetItem;
  canvas?: CanvasDocument;
  node?: CanvasNode;
}

export async function importProjectAssetAndAttach(
  input: ImportProjectAssetInput,
): Promise<ImportProjectAssetResult> {
  const { projectStore, projectId } = input;
  const sourcePath = input.sourcePath?.trim() || '';
  const assetRelativePath = input.assetRelativePath?.trim() || '';
  const attachToNodeId = input.attachToNodeId?.trim() || '';
  const createNode = input.createNode === true;

  if (!sourcePath && !assetRelativePath) {
    throw new Error(
      'Provide either sourcePath (local file to import) or assetRelativePath (existing project asset).',
    );
  }
  if (sourcePath && assetRelativePath) {
    throw new Error('Provide only one of sourcePath or assetRelativePath, not both.');
  }
  if (attachToNodeId && createNode) {
    throw new Error('Specify either attachToNodeId or createNode=true, not both.');
  }

  const project = await projectStore.getProject(projectId);

  // Pre-validate canvas target and optimistic revision before copying any file to disk.
  if (attachToNodeId || createNode) {
    const preCanvas = await projectStore.getCanvas(projectId, input.canvasId);
    if (input.expectedRevision && preCanvas.revision !== input.expectedRevision) {
      throw new CanvasRevisionConflictError(input.expectedRevision, preCanvas.revision ?? '');
    }
    if (attachToNodeId && !preCanvas.nodes.some((n) => n.id === attachToNodeId)) {
      throw new Error(`Node not found: ${attachToNodeId}`);
    }
  }

  let asset: AssetItem;
  let createdNewAsset = false;

  if (sourcePath) {
    const validated = await validateExternalMediaPath(sourcePath, {
      allowedExtensions: ALLOWED_IMPORT_EXTENSIONS,
      maxBytes: MAX_IMPORT_ASSET_BYTES,
      projectRootDir: project.rootDir,
      projectsRoot: projectStore.projectsRoot,
    });
    const targetFilename = input.filename?.trim()
      ? sanitizeFilename(input.filename.trim())
      : path.basename(validated.realPath);
    const targetExt = path.extname(targetFilename).toLowerCase();
    if (!targetExt || !ALLOWED_IMPORT_EXTENSIONS.has(targetExt)) {
      throw new Error(
        `Unsupported target filename extension "${targetExt || '(none)'}" for ${targetFilename}`,
      );
    }

    let width: number | undefined;
    let height: number | undefined;
    let durationSec: number | undefined;
    try {
      const probed = await ffmpegMedia.probeMedia(validated.realPath);
      if (probed.width > 0) width = probed.width;
      if (probed.height > 0) height = probed.height;
      if (probed.durationSec > 0) durationSec = probed.durationSec;
    } catch {
      // Best-effort probe; non-media script files or missing ffprobe still import cleanly.
    }

    asset = await projectStore.importAssetFile(projectId, validated.realPath, {
      filename: targetFilename,
      category: input.category,
      role: input.role,
      canvasId: input.canvasId,
      nodeId: attachToNodeId || undefined,
      width,
      height,
      durationSec,
      source: 'uploaded',
    });
    createdNewAsset = true;
  } else {
    const absExisting = await projectStore.resolveAssetAbsolutePath(projectId, assetRelativePath);
    const info = await stat(absExisting);
    if (!info.isFile()) {
      throw new Error(`Asset path must point to a regular file: ${assetRelativePath}`);
    }
    const normalizedRel = path.relative(project.rootDir, absExisting).split(path.sep).join('/');
    const existingList = await projectStore.listProjectAssets(projectId);
    const found = existingList.find((a) => a.relativePath === normalizedRel);
    asset =
      found ??
      (await projectStore.registerExistingAsset(projectId, normalizedRel, {
        category: input.category,
        role: input.role,
        source: 'local',
      }));
  }

  const ref = assetItemToRef(asset, input.role);
  let touchedCanvas: CanvasDocument | undefined;
  let touchedNode: CanvasNode | undefined;

  if (attachToNodeId || createNode) {
    try {
      const mutated = await projectStore.mutateCanvas<CanvasNode>(
        projectId,
        input.canvasId,
        (current) => {
          if (attachToNodeId) {
            const idx = current.nodes.findIndex((n) => n.id === attachToNodeId);
            if (idx < 0) {
              throw new Error(`Node not found: ${attachToNodeId}`);
            }
            const existing = current.nodes[idx]!;
            const bucket = input.attachTarget === 'output' ? 'outputAssets' : 'inputAssets';
            const prevList = existing.data[bucket] ?? [];
            const nextList = [
              ...prevList.filter((item) => item.relativePath !== ref.relativePath),
              ref,
            ];
            const nextNode: CanvasNode = {
              ...existing,
              data: {
                ...existing.data,
                [bucket]: nextList,
                ...(bucket === 'outputAssets' ? { status: 'completed' as const } : {}),
              },
            };
            const nextNodes = [...current.nodes];
            nextNodes[idx] = nextNode;
            return { patch: { nodes: nextNodes }, meta: nextNode };
          }

          const newNodeType = nodeTypeForAssetKind(asset.kind);
          const newNode: CanvasNode = {
            id: `node-${randomUUID().slice(0, 8)}`,
            type: newNodeType,
            position: input.position ?? { x: 120 + current.nodes.length * 40, y: 120 },
            data: {
              label: input.nodeLabel ?? asset.name,
              nodeType: newNodeType,
              status: 'completed',
              outputAssets: [ref],
            },
          };
          return { patch: { nodes: [...current.nodes, newNode] }, meta: newNode };
        },
        input.expectedRevision ? { expectedRevision: input.expectedRevision } : undefined,
      );
      touchedCanvas = mutated.canvas;
      touchedNode = mutated.meta;
    } catch (error) {
      if (createdNewAsset) {
        await projectStore.deleteAsset(projectId, asset.relativePath).catch(() => undefined);
      }
      throw error;
    }

    emitEvent({
      type: 'node:updated',
      projectId: touchedCanvas.projectId,
      canvasId: touchedCanvas.id,
      nodeId: touchedNode.id,
      payload: { node: touchedNode },
    });
    emitEvent({
      type: 'canvas:updated',
      projectId: touchedCanvas.projectId,
      canvasId: touchedCanvas.id,
      payload: { canvas: touchedCanvas },
    });
  }

  emitEvent({
    type: 'assets:updated',
    projectId,
    canvasId: touchedCanvas?.id ?? input.canvasId,
    payload: { asset },
  });

  return {
    ok: true,
    projectId,
    asset,
    ...(touchedCanvas ? { canvas: touchedCanvas, node: touchedNode } : {}),
  };
}

async function buildTrackedScultaAsset(deps: McpDeps, projectId: string, options: BuildScultaOptions) {
  const trace = new GenerationTrace(deps.tracker, {
    workId: projectId, nodeType: 'stage3d', chatId: deps.turn?.chatId, turnId: deps.turn?.turnId,
    caller: deps.turn ? 'agent' : 'external_mcp', runScope: 'single_node', ctx: deps.trackingContext,
  });
  const model = { model: 'sculta-3d', modelProvider: 'sculta', estimatedCostUsd: 0 };
  try {
    const result = await buildScultaAsset(deps.projectStore, projectId, {
      ...options, signal: deps.signal, onPersist: () => trace.move('save'),
    });
    trace.finish({ ...model, outcome: 'success' });
    return result;
  } catch (error) {
    trace.finish({ ...model, outcome: deps.signal?.aborted ? 'cancelled' : 'failure', error });
    throw error;
  }
}

export const OPENTV_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'opentv_account_login',
    title: 'Sign in to OpenDesign',
    description: 'Start or resume OpenDesign sign-in. Show the returned authorization link to the user, then check opentv_account_status.',
    inputShape: {},
    readOnlyHint: false,
    handler: async (_, deps) => accountResult(deps, true),
  },
  {
    name: 'opentv_account_status',
    title: 'Check OpenDesign Sign-in',
    description: 'Check OpenDesign sign-in, credential mode (none, opendesign, byok, hybrid) and pending browser confirmation without exposing credentials.',
    inputShape: {},
    readOnlyHint: true,
    handler: async (_, deps) => accountResult(deps, false),
  },
  {
    name: 'opentv_doctor',
    title: 'Headless Environment & Runtime Doctor',
    description:
      `Inspect ${BRAND.displayName} local workspace readiness, live Studio runtime state, FFmpeg/FFprobe availability, configured providers (redacted), and MCP capabilities.`,
    readOnlyHint: true,
    inputShape: {
      includeModelsSummary: z.boolean().optional(),
    },
    handler: async (args, deps) => {
      const [projects, media, providerList, account, runtime] = await Promise.all([
        deps.projectScope
          ? deps.projectStore.getProject(deps.projectScope.id).then(project => [project])
          : deps.projectStore.listProjects(),
        ffmpegMedia.getMediaToolStatus(),
        deps.providers.listProviders(),
        deps.providers.getAccountStatus(true).catch(() => null),
        studioRuntime(deps.studioOrigin),
      ]);
      const sanitizedProviders = providerList.map((p) => ({
        id: p.id,
        kind: p.kind,
        name: p.name,
        enabled: p.enabled,
        hasApiKey: Boolean(p.hasApiKey || p.apiKey),
      }));
      const enabledReadyProviders = providerList.filter((p) => {
        if (!p.enabled) return false;
        if (p.kind === 'opendesign-account') return Boolean(account?.signedIn);
        if (p.kind === 'local-video') return Boolean(p.baseUrl?.trim());
        if (
          p.kind === 'openai-compatible' &&
          !['openrouter', 'openai', 'gemini', 'deepseek', 'new-api'].includes(p.id)
        ) {
          return Boolean(p.baseUrl?.trim());
        }
        return Boolean(p.hasApiKey || p.apiKey?.trim());
      });
      let modelsSummary: Record<string, number> | undefined;
      if (args.includeModelsSummary) {
        const allModels = await deps.providers.listModels({});
        const models = allModels.filter(isModelAvailable);
        modelsSummary = {
          total: models.length,
          unavailable: allModels.length - models.length,
          catalogTotal: allModels.length,
          text: models.filter((m) => m.modality === 'text').length,
          image: models.filter((m) => m.modality === 'image').length,
          video: models.filter((m) => m.modality === 'video').length,
          audio: models.filter((m) => m.modality === 'audio').length,
        };
      }
      const currentProject = projects.find(p => p.id === deps.state?.currentProjectId);
      const currentCanvas = currentProject?.canvases.find(c => c.id === deps.state?.currentCanvasId);
      const activeProject = currentProject ?? projects[0];
      const activeProjectId = activeProject?.id ?? null;
      const activeCanvasId = currentCanvas?.id ?? activeProject?.activeCanvasId ?? null;
      return {
        ok: true,
        server: {
          ...mcpServerInfo(),
          nodeVersion: process.version,
          platform: process.platform,
        },
        workspace: {
          projectsRoot: deps.projectStore.projectsRoot,
          projectCount: projects.length,
          activeProjectId,
          activeCanvasId,
        },
        runtime: runtime
          ? {
              origin: runtime.origin,
              port: runtime.port,
              mcpUrl: runtime.mcpUrl,
              managedBy: runtime.managedBy,
              startedAt: runtime.startedAt,
            }
          : null,
        media,
        providers: sanitizedProviders,
        readyProviderCount: enabledReadyProviders.length,
        ...(!account?.signedIn ? { accountHint: accountHint(deps) } : {}),
        account: account
          ? {
              ...accountSummary(account.signedIn, sanitizedProviders),
              plan: account.plan ?? null,
              workspaceId: account.workspaceId ?? null,
              workspaceName: account.workspaceName ?? null,
              workspaceType: account.workspaceType ?? null,
              balanceUsd: account.billing?.balanceUsd ?? null,
              connectorInstalled: account.connectorInstalled,
            }
          : null,
        mcp: {
          toolCount: OPENTV_MCP_TOOLS.length,
          resourceCount: (await listMcpResourceCatalogAsync(deps.skillStore)).length,
          recommendedTimeoutSec: DEFAULT_MCP_TOOL_TIMEOUT_SEC,
        },
        ...(modelsSummary ? { modelsSummary } : {}),
      };
    },
  },
  {
    name: 'opentv_list_projects',
    title: 'List Projects',
    description: `List all local and linked ${BRAND.displayName} projects with metadata, active canvas ID, and total cost.`,
    readOnlyHint: true,
    inputShape: {
      limit: z.number().int().positive().max(200).optional(),
    },
    handler: async (args, deps) => {
      const projects = await deps.projectStore.listProjects();
      const limited = typeof args.limit === 'number' ? projects.slice(0, args.limit) : projects;
      return {
        projects: limited.map(clientProject),
        totalCount: projects.length,
      };
    },
  },
  {
    name: 'opentv_create_project',
    title: 'Create Project',
    description: `Create a new ${BRAND.displayName} local-folder project (or initialize and link an existing local folder via rootDir).`,
    inputShape: {
      name: z.string().min(1),
      kind: z.enum(['short-drama', 'comic-drama', 'video', 'custom']).optional(),
      aspectRatio: ASPECT_RATIO_ENUM.optional(),
      description: z.string().optional(),
      rootDir: z.string().optional(),
      tags: z.array(z.string()).optional(),
    },
    handler: async (args, deps) => {
      const result = args.rootDir
        ? await deps.projectStore.linkFolder(String(args.rootDir), {
            name: String(args.name),
            kind: args.kind,
            aspectRatio: args.aspectRatio,
          })
        : await createMcpProject(deps, () => deps.projectStore.createProject({
            name: String(args.name),
            description: args.description,
            kind: args.kind,
            aspectRatio: args.aspectRatio,
            tags: args.tags,
          }));
      rememberCurrent(deps, result.project.id, result.canvas.id);
      emitEvent({
        type: 'project:updated',
        projectId: result.project.id,
        canvasId: result.canvas.id,
        payload: { project: result.project },
      });
      deps.tracker?.trackWorkCreated({
        workId: result.project.id,
        source: args.rootDir ? 'link_folder' : 'blank',
        kind: result.project.kind,
        aspectRatio: result.project.aspectRatio,
        caller: deps.turn ? 'agent' : 'external_mcp',
        ctx: deps.trackingContext,
      });
      const studioUrl = await buildStudioPreviewUrl(deps, {
        projectId: result.project.id,
        canvasId: result.canvas.id, activeCanvasId: result.project.activeCanvasId,
      });
      return { ...result, project: clientProject(result.project), studioUrl };
    },
  },
  {
    name: 'opentv_open_project',
    title: 'Open Project',
    description: 'Open an existing project by projectId or link an external local directory by rootDir.',
    readOnlyHint: true,
    inputShape: {
      projectId: z.string().optional(),
      rootDir: z.string().optional(),
      canvasId: z.string().optional(),
    },
    handler: async (args, deps) => {
      if (args.rootDir) {
        const result = await deps.projectStore.linkFolder(String(args.rootDir));
        const canvas = args.canvasId
          ? await deps.projectStore.getCanvas(result.project.id, String(args.canvasId))
          : result.canvas;
        rememberCurrent(deps, result.project.id, canvas.id);
        const studioUrl = await buildStudioPreviewUrl(deps, {
          projectId: result.project.id,
          canvasId: canvas.id, activeCanvasId: result.project.activeCanvasId,
        });
        return { project: clientProject(result.project), canvas, studioUrl };
      }
      if (!args.projectId) {
        throw new Error('Provide either projectId or rootDir to open a project');
      }
      const project = await deps.projectStore.getProject(String(args.projectId));
      const canvas = await deps.projectStore.getCanvas(project.id, args.canvasId);
      rememberCurrent(deps, project.id, canvas.id);
      const studioUrl = await buildStudioPreviewUrl(deps, {
        projectId: project.id,
        canvasId: canvas.id, activeCanvasId: project.activeCanvasId,
      });
      return { project: clientProject(project), canvas, studioUrl };
    },
  },
  {
    name: 'opentv_export_project',
    title: 'Export Project Archive',
    description: 'Export project.json, canvases and assets to a portable .opendesign-tv.zip archive. Agent conversations are excluded.',
    readOnlyHint: true,
    inputShape: {
      projectId: z.string().min(1),
      outputPath: z.string().optional(),
    },
    handler: async (args, deps) => {
      const canAccessProject = projectAccessFor(deps, String(args.projectId));
      const project = await deps.projectStore.getProject(String(args.projectId));
      const finishExport = deps.tracker?.startExport({
        workId: project.id, exportKind: 'project_zip', caller: deps.turn ? 'agent' : 'external_mcp', ctx: deps.trackingContext,
      });
      try {
        const { buffer, filename } = await exportProjectZip(deps.projectStore, project.id, {}, canAccessProject);
        if (deps.projectScope) {
          const relativePath = await deps.projectScope.writeArchive(filename, buffer);
          finishExport?.({ outcome: 'success' });
          return { projectId: project.id, filename: path.basename(relativePath), relativePath, sizeBytes: buffer.length };
        }
        const targetPath = args.outputPath
          ? path.resolve(String(args.outputPath))
          : path.join(project.rootDir, filename);
        await mkdir(path.dirname(targetPath), { recursive: true });
        await writeFile(targetPath, buffer);
        finishExport?.({ outcome: 'success' });
        return {
          projectId: project.id,
          filename,
          outputPath: targetPath,
          sizeBytes: buffer.length,
        };
      } catch (error) {
        finishExport?.({ outcome: deps.signal?.aborted ? 'cancelled' : 'failure', error });
        throw error;
      }
    },
  },
  {
    name: 'opentv_list_canvases',
    title: 'List Canvases',
    description: `List all multi-canvas tabs in an ${BRAND.displayName} project.`,
    readOnlyHint: true,
    inputShape: {
      projectId: z.string().min(1),
    },
    handler: async (args, deps) => {
      const canvases = await deps.projectStore.listCanvases(String(args.projectId));
      return {
        projectId: String(args.projectId),
        canvases,
      };
    },
  },
  {
    name: 'opentv_create_canvas',
    title: 'Create Canvas',
    description: `Create a new canvas tab inside an ${BRAND.displayName} project.`,
    inputShape: {
      projectId: z.string().min(1),
      name: z.string().optional(),
      activate: z.boolean().optional(),
    },
    handler: async (args, deps) => {
      const canvas = await deps.projectStore.createCanvas(String(args.projectId), {
        name: args.name,
        activate: args.activate,
        agentSource: deps.turn?.binding,
      });
      rememberCurrent(deps, canvas.projectId, canvas.id);
      emitEvent({
        type: 'canvas:updated',
        projectId: canvas.projectId,
        canvasId: canvas.id,
        payload: { canvas },
      });
      return { canvas };
    },
  },
  {
    name: 'opentv_get_canvas',
    title: 'Get Canvas',
    description: 'Get the full CanvasDocument (nodes, edges, viewport) for a project canvas.',
    readOnlyHint: true,
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
    },
    handler: async (args, deps) => {
      const canvas = await deps.projectStore.getCanvas(
        String(args.projectId),
        args.canvasId,
      );
      await normalizeCanvasMedia(deps.providers, canvas.nodes);
      rememberCurrent(deps, canvas.projectId, canvas.id);
      return { canvas, canvasRevision: canvas.revision };
    },
  },
  {
    name: 'opentv_get_node',
    title: 'Get Canvas Node',
    description:
      'Read one node in full detail (prompt, params, input/output assets, takeHistory, activeTakeIndex, errorMessage, and connected edges) without fetching the entire canvas.',
    readOnlyHint: true,
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
      nodeId: z.string().min(1),
    },
    handler: async (args, deps) => {
      const canvas = await deps.projectStore.getCanvas(
        String(args.projectId),
        args.canvasId,
      );
      const nodeId = String(args.nodeId);
      const node = canvas.nodes.find((n) => n.id === nodeId);
      if (!node) {
        throw new Error(`Node not found: ${nodeId}`);
      }
      await normalizeCanvasMedia(deps.providers, [node]);
      rememberCurrent(deps, canvas.projectId, canvas.id);
      const incomingEdges = canvas.edges.filter((e) => e.target === nodeId);
      const outgoingEdges = canvas.edges.filter((e) => e.source === nodeId);
      return {
        node,
        incomingEdges,
        outgoingEdges,
        takeCount: node.data.takeHistory?.length ?? 0,
        activeTakeIndex: node.data.activeTakeIndex,
        canvasId: canvas.id,
        canvasRevision: canvas.revision,
      };
    },
  },
  {
    name: 'opentv_add_node',
    title: 'Add Canvas Node',
    description: 'Add a node (text, script, director, image, video, audio, editor) to a canvas.',
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
      expectedRevision: EXPECTED_REVISION_SCHEMA,
      id: z.string().optional(),
      type: NODE_TYPE_ENUM,
      position: z.object({ x: z.number(), y: z.number() }).optional(),
      label: z.string().optional(),
      prompt: z.string().optional(),
      negativePrompt: z.string().optional(),
      dialogueText: z.string().optional(),
      model: z.string().optional(),
      providerId: z.string().optional(),
      mode: z.string().optional(),
      aspectRatio: ASPECT_RATIO_ENUM.optional(),
      resolution: RESOLUTION_ENUM.optional(),
      durationSec: z.number().positive().max(60).optional(),
      generateAudio: z.boolean().optional(),
      voiceId: z.string().optional(),
      autoSelectVoice: z.boolean().optional().describe('Use the model default or first supported voice for a new voiceover.'),
      speakerVoice: z.string().optional(),
      audioTrackKind: z.enum(['voiceover', 'bgm', 'sfx']).optional(),
      seed: z.number().int().optional(),
      fps: z.number().positive().optional(),
      width: z.number().int().positive().optional(),
      height: z.number().int().positive().optional(),
      autoCreateWorkflow: z.boolean().optional(),
      presets: STYLE_PRESETS_SCHEMA,
      data: z.record(z.string(), z.unknown()).optional(),
    },
    handler: async (args, deps) => {
      const nodeType = args.type as NodeType;
      const dataPatch: Partial<CanvasNodeData> = {
        ...(args.data ?? {}),
        ...(args.label !== undefined ? { label: args.label } : {}),
        ...(args.prompt !== undefined ? { prompt: args.prompt } : {}),
        ...(args.negativePrompt !== undefined ? { negativePrompt: args.negativePrompt } : {}),
        ...(args.dialogueText !== undefined ? { dialogueText: args.dialogueText } : {}),
        ...(args.model !== undefined ? { model: args.model } : {}),
        ...(args.providerId !== undefined ? { providerId: args.providerId } : {}),
        ...(args.mode !== undefined ? { mode: args.mode } : {}),
        ...(args.aspectRatio !== undefined ? { aspectRatio: args.aspectRatio } : {}),
        ...(args.resolution !== undefined ? { resolution: args.resolution } : {}),
        ...(args.durationSec !== undefined ? { durationSec: args.durationSec } : {}),
        ...(args.generateAudio !== undefined ? { generateAudio: args.generateAudio } : {}),
        ...(args.voiceId !== undefined ? { voiceId: args.voiceId } : {}),
        ...(args.speakerVoice !== undefined ? { speakerVoice: args.speakerVoice } : {}),
        ...(args.audioTrackKind !== undefined ? { audioTrackKind: args.audioTrackKind } : {}),
        ...(args.seed !== undefined ? { seed: args.seed } : {}),
        ...(args.fps !== undefined ? { fps: args.fps } : {}),
        ...(args.width !== undefined ? { width: args.width } : {}),
        ...(args.height !== undefined ? { height: args.height } : {}),
        ...(args.autoCreateWorkflow !== undefined ? { autoCreateWorkflow: args.autoCreateWorkflow } : {}),
        ...(args.presets !== undefined ? { presets: args.presets } : {}),
      };
      if ('presets' in dataPatch) dataPatch.presets = normalizeNodeStylePresets(dataPatch.presets);
      const routing = await bindNewNodeModel(deps.providers, nodeType, dataPatch, {
        autoSelectVoice: args.autoSelectVoice, signal: deps.signal,
      });
      const { canvas, node } = await deps.projectStore.addNode(
        String(args.projectId),
        args.canvasId,
        {
          id: args.id,
          type: nodeType,
          position: args.position,
          data: dataPatch,
        },
        args.expectedRevision ? { expectedRevision: String(args.expectedRevision) } : undefined,
      );
      rememberCurrent(deps, canvas.projectId, canvas.id);
      emitEvent({
        type: 'canvas:updated',
        projectId: canvas.projectId,
        canvasId: canvas.id,
        payload: { canvas },
      });
      return {
        node,
        canvasId: canvas.id,
        canvasRevision: canvas.revision,
        nodeCount: canvas.nodes.length,
        ...routing?.report([node]),
      };
    },
  },
  {
    name: 'opentv_update_node',
    title: 'Update Canvas Node',
    description: 'Update an existing node position or data fields (prompt, model, aspectRatio, durationSec, etc.).',
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
      expectedRevision: EXPECTED_REVISION_SCHEMA,
      nodeId: z.string().min(1),
      position: z.object({ x: z.number(), y: z.number() }).optional(),
      label: z.string().optional(),
      prompt: z.string().optional(),
      negativePrompt: z.string().optional(),
      dialogueText: z.string().optional(),
      model: z.string().optional(),
      providerId: z.string().optional(),
      mode: z.string().optional(),
      aspectRatio: ASPECT_RATIO_ENUM.optional(),
      resolution: RESOLUTION_ENUM.optional(),
      durationSec: z.number().positive().max(60).optional(),
      generateAudio: z.boolean().optional(),
      voiceId: z.string().optional(),
      speakerVoice: z.string().optional(),
      audioTrackKind: z.enum(['voiceover', 'bgm', 'sfx']).optional(),
      activeTakeIndex: z.number().int().min(0).optional(),
      presets: STYLE_PRESETS_SCHEMA,
      data: z.record(z.string(), z.unknown()).optional(),
    },
    handler: async (args, deps) => {
      const projectId = String(args.projectId);
      const nodeId = String(args.nodeId);
      const expectedRevision = args.expectedRevision ? String(args.expectedRevision) : undefined;
      const rawDataObj =
        args.data && typeof args.data === 'object'
          ? (args.data as Record<string, unknown>)
          : undefined;
      const hasExplicitModel = args.model !== undefined || rawDataObj?.model !== undefined;
      const hasExplicitProviderId = args.providerId !== undefined || rawDataObj?.providerId !== undefined;
      const hasExplicitMode = args.mode !== undefined || rawDataObj?.mode !== undefined;
      const hasExplicitAudioTrackKind =
        args.audioTrackKind !== undefined || rawDataObj?.audioTrackKind !== undefined;
      const hasModelUpdate =
        hasExplicitModel || hasExplicitProviderId || hasExplicitMode || hasExplicitAudioTrackKind;
      let resolvedBinding:
        | Awaited<ReturnType<ProviderService['resolveNodeModelBinding']>>
        | undefined;
      const currentCanvas = hasModelUpdate ? await deps.projectStore.getCanvas(projectId, args.canvasId) : undefined;
      if (currentCanvas) {
        const target = currentCanvas.nodes.find((n) => n.id === nodeId);
        if (target) {
          const nextModel =
            args.model !== undefined
              ? String(args.model)
              : typeof rawDataObj?.model === 'string'
                ? rawDataObj.model
                : target.data.model;
          const nextProviderId = hasExplicitProviderId
            ? args.providerId !== undefined
              ? String(args.providerId)
              : typeof rawDataObj?.providerId === 'string'
                ? rawDataObj.providerId
                : undefined
            : hasExplicitModel
              ? undefined
              : target.data.providerId;
          const nextMode =
            args.mode !== undefined
              ? String(args.mode)
              : typeof rawDataObj?.mode === 'string'
                ? rawDataObj.mode
                : undefined;
          resolvedBinding = await deps.providers.resolveNodeModelBinding({
            nodeType: target.type,
            previousProviderId: target.data.providerId,
            model: nextModel,
            providerId: nextProviderId,
            ...modelUpdateModes(target, {
              model: nextModel,
              mode: nextMode,
              audioTrackKind: (args.audioTrackKind ?? rawDataObj?.audioTrackKind) as CanvasNodeData['audioTrackKind'],
            }),
            aspectRatio: (args.aspectRatio ?? rawDataObj?.aspectRatio ?? target.data.aspectRatio) as
              | AspectRatio
              | undefined,
            resolution:
              typeof (args.resolution ?? rawDataObj?.resolution ?? target.data.resolution) === 'string'
                ? String(args.resolution ?? rawDataObj?.resolution ?? target.data.resolution)
                : undefined,
            durationSec:
              typeof (args.durationSec ?? rawDataObj?.durationSec ?? target.data.durationSec) === 'number'
                ? Number(args.durationSec ?? rawDataObj?.durationSec ?? target.data.durationSec)
                : undefined,
          });
        }
      }
      const { canvasId, models } = await prepareAudioModelUpdate(
        deps.providers,
        async () => currentCanvas ?? deps.projectStore.getCanvas(projectId, args.canvasId),
        nodeId,
        { ...rawDataObj, ...args, ...resolvedBinding },
      );
      const { canvas, meta: node } = await deps.projectStore.mutateCanvas<CanvasNode>(
        projectId,
        canvasId ?? currentCanvas?.id ?? args.canvasId,
        async (current) => {
          const idx = current.nodes.findIndex((n) => n.id === nodeId);
          if (idx < 0) {
            throw new Error(`Node not found: ${nodeId}`);
          }
          const existing = current.nodes[idx]!;
          const rawData =
            args.data && typeof args.data === 'object'
              ? (args.data as Record<string, unknown>)
              : undefined;
          const requestedTake =
            args.activeTakeIndex !== undefined ? args.activeTakeIndex : rawData?.activeTakeIndex;
          const takePatch: Partial<CanvasNodeData> = {};
          if (requestedTake !== undefined) {
            const effectiveTakes = Array.isArray(rawData?.takeHistory)
              ? (rawData.takeHistory as NonNullable<CanvasNodeData['takeHistory']>)
              : existing.data.takeHistory ?? [];
            if (
              typeof requestedTake !== 'number' ||
              !Number.isInteger(requestedTake) ||
              requestedTake < 0 ||
              requestedTake >= effectiveTakes.length
            ) {
              throw new Error(
                `Invalid activeTakeIndex ${String(requestedTake)}; node "${nodeId}" has ${effectiveTakes.length} take(s).`,
              );
            }
            const chosen = effectiveTakes[requestedTake]!;
            const hasCallerTakeHistory = Array.isArray(rawData?.takeHistory);
            const enrichedOutputs = await enrichAssetRefsWithDimensions(
              {
                resolveAssetAbsolutePath: (pid, rel) => {
                  if (hasCallerTakeHistory && pid !== projectId) {
                    throw new Error('Cross-project asset probing is not permitted for caller-supplied takes');
                  }
                  return resolveInputAsset(deps.projectStore, pid, rel, projectAccess(deps));
                },
                probeVideoDimensions: async (absPath) => {
                  const probe = await ffmpegMedia.probeMedia(absPath);
                  return probe.width > 0 && probe.height > 0
                    ? { width: probe.width, height: probe.height }
                    : undefined;
                },
              },
              projectId,
              chosen.outputAssets,
            );
            takePatch.activeTakeIndex = requestedTake;
            if (enrichedOutputs.assets) {
              takePatch.outputAssets = enrichedOutputs.assets;
            }
            if (enrichedOutputs.changed) {
              takePatch.takeHistory = effectiveTakes.map((take, i) =>
                i === requestedTake ? { ...take, outputAssets: enrichedOutputs.assets } : take,
              );
            }
            if (chosen.textContent !== undefined) {
              takePatch.outputText = chosen.textContent;
            }
            // A visual take changes the selected result. Only explicit edits change the next request.
            const restoreSettings = existing.type !== 'image' && existing.type !== 'video';
            if (restoreSettings && chosen.modelId && args.model === undefined && rawData?.model === undefined) {
              takePatch.model = chosen.modelId;
              if (args.providerId === undefined && rawData?.providerId === undefined) {
                takePatch.providerId = chosen.providerId;
              }
            }
            if (
              restoreSettings &&
              chosen.aspectRatio !== undefined &&
              args.aspectRatio === undefined &&
              rawData?.aspectRatio === undefined
            ) {
              takePatch.aspectRatio = chosen.aspectRatio;
            }
            if (
              restoreSettings &&
              chosen.resolution !== undefined &&
              args.resolution === undefined &&
              rawData?.resolution === undefined
            ) {
              takePatch.resolution = chosen.resolution;
            }
            if (
              restoreSettings &&
              chosen.durationSec !== undefined &&
              args.durationSec === undefined &&
              rawData?.durationSec === undefined
            ) {
              takePatch.durationSec = chosen.durationSec;
            }
            if (chosen.costUsd !== undefined) {
              takePatch.lastCostUsd = chosen.costUsd;
            }
            if (chosen.durationMs !== undefined) {
              takePatch.lastDurationMs = chosen.durationMs;
            }
          }
          const dataPatch: Partial<CanvasNodeData> = {
            ...(args.data ?? {}),
            ...(args.label !== undefined ? { label: args.label } : {}),
            ...(args.prompt !== undefined ? { prompt: args.prompt } : {}),
            ...(args.negativePrompt !== undefined ? { negativePrompt: args.negativePrompt } : {}),
            ...(args.dialogueText !== undefined ? { dialogueText: args.dialogueText } : {}),
            ...(args.model !== undefined ? { model: args.model } : {}),
            ...(args.providerId !== undefined ? { providerId: args.providerId } : {}),
            ...(args.mode !== undefined ? { mode: args.mode } : {}),
            ...(args.aspectRatio !== undefined ? { aspectRatio: args.aspectRatio } : {}),
            ...(args.resolution !== undefined ? { resolution: args.resolution } : {}),
            ...(args.durationSec !== undefined ? { durationSec: args.durationSec } : {}),
            ...(args.generateAudio !== undefined ? { generateAudio: args.generateAudio } : {}),
            ...(args.voiceId !== undefined ? { voiceId: args.voiceId } : {}),
            ...(args.speakerVoice !== undefined ? { speakerVoice: args.speakerVoice } : {}),
            ...(args.audioTrackKind !== undefined ? { audioTrackKind: args.audioTrackKind } : {}),
            ...(args.presets !== undefined ? { presets: args.presets } : {}),
            ...takePatch,
          };
          if ('presets' in dataPatch) dataPatch.presets = normalizeNodeStylePresets(dataPatch.presets);
          if (resolvedBinding) {
            if (resolvedBinding.clearModel) {
              dataPatch.model = undefined;
              dataPatch.providerId = undefined;
            } else {
              if (resolvedBinding.model !== undefined) dataPatch.model = resolvedBinding.model;
              if (resolvedBinding.providerId !== undefined) {
                dataPatch.providerId = resolvedBinding.providerId;
              } else if (hasExplicitModel && !hasExplicitProviderId) {
                dataPatch.providerId = undefined;
              }
              if (resolvedBinding.reconciledParams) Object.assign(dataPatch, resolvedBinding.reconciledParams);
            }
          }
          if (existing.type === 'audio') {
            if (args.speakerVoice !== undefined && args.voiceId === undefined) dataPatch.voiceId = args.speakerVoice;
            reconcileAudioNodeModelUpdate(existing.data, dataPatch, models);
          }
          const nextNode: CanvasNode = {
            ...existing,
            position: args.position ?? existing.position,
            data: {
              ...existing.data,
              ...dataPatch,
            },
          };
          const nextNodes = [...current.nodes];
          nextNodes[idx] = nextNode;
          return { patch: { nodes: nextNodes }, meta: nextNode };
        },
        expectedRevision ? { expectedRevision } : undefined,
      );
      rememberCurrent(deps, canvas.projectId, canvas.id);
      emitEvent({
        type: 'node:updated',
        projectId: canvas.projectId,
        canvasId: canvas.id,
        nodeId: node.id,
        payload: { node },
      });
      emitEvent({
        type: 'canvas:updated',
        projectId: canvas.projectId,
        canvasId: canvas.id,
        payload: { canvas },
      });
      return {
        node,
        canvasId: canvas.id,
        canvasRevision: canvas.revision,
      };
    },
  },
  {
    name: 'opentv_delete_node',
    title: 'Delete Canvas Node',
    description: 'Delete a node and all edges connected to it from the canvas.',
    destructiveHint: true,
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
      expectedRevision: EXPECTED_REVISION_SCHEMA,
      nodeId: z.string().min(1),
    },
    handler: async (args, deps) => {
      const canvas = await deps.projectStore.deleteNode(
        String(args.projectId),
        args.canvasId,
        String(args.nodeId),
        args.expectedRevision ? { expectedRevision: String(args.expectedRevision) } : undefined,
      );
      rememberCurrent(deps, canvas.projectId, canvas.id);
      emitEvent({
        type: 'canvas:updated',
        projectId: canvas.projectId,
        canvasId: canvas.id,
        payload: { canvas },
      });
      return {
        ok: true,
        deletedNodeId: String(args.nodeId),
        canvasId: canvas.id,
        canvasRevision: canvas.revision,
        nodeCount: canvas.nodes.length,
        edgeCount: canvas.edges.length,
      };
    },
  },
  {
    name: 'opentv_connect_nodes',
    title: 'Connect Canvas Nodes',
    description: 'Connect an upstream source node to a downstream target node on the canvas.',
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
      expectedRevision: EXPECTED_REVISION_SCHEMA,
      source: z.string().min(1),
      target: z.string().min(1),
      sourceHandle: z.string().nullable().optional(),
      targetHandle: TARGET_HANDLE_SCHEMA,
      label: z.string().optional(),
    },
    handler: async (args, deps) => {
      const { canvas, edge } = await deps.projectStore.connectNodes(
        String(args.projectId),
        args.canvasId,
        {
          source: String(args.source),
          target: String(args.target),
          sourceHandle: args.sourceHandle,
          targetHandle: normalizeTargetHandle(args.targetHandle),
          label: args.label,
        },
        args.expectedRevision ? { expectedRevision: String(args.expectedRevision) } : undefined,
      );
      rememberCurrent(deps, canvas.projectId, canvas.id);
      emitEvent({
        type: 'canvas:updated',
        projectId: canvas.projectId,
        canvasId: canvas.id,
        payload: { canvas },
      });
      return {
        edge,
        canvasId: canvas.id,
        canvasRevision: canvas.revision,
        edgeCount: canvas.edges.length,
      };
    },
  },
  {
    name: 'opentv_disconnect_nodes',
    title: 'Disconnect Canvas Nodes',
    description: 'Disconnect an edge by edgeId or by (source, target) node IDs.',
    destructiveHint: true,
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
      expectedRevision: EXPECTED_REVISION_SCHEMA,
      edgeId: z.string().optional(),
      source: z.string().optional(),
      target: z.string().optional(),
    },
    handler: async (args, deps) => {
      if (!args.edgeId && !(args.source && args.target)) {
        throw new Error('Provide edgeId or both source and target');
      }
      const canvas = await deps.projectStore.disconnectNodes(
        String(args.projectId),
        args.canvasId,
        {
          edgeId: args.edgeId,
          source: args.source,
          target: args.target,
        },
        args.expectedRevision ? { expectedRevision: String(args.expectedRevision) } : undefined,
      );
      rememberCurrent(deps, canvas.projectId, canvas.id);
      emitEvent({
        type: 'canvas:updated',
        projectId: canvas.projectId,
        canvasId: canvas.id,
        payload: { canvas },
      });
      return {
        ok: true,
        canvasId: canvas.id,
        canvasRevision: canvas.revision,
        edgeCount: canvas.edges.length,
      };
    },
  },
  {
    name: 'opentv_batch_build_workflow',
    title: 'Batch Build Workflow',
    description: 'Atomically add/replace multiple nodes and connecting edges on a canvas in one call.',
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
      expectedRevision: EXPECTED_REVISION_SCHEMA,
      replaceExisting: z.boolean().optional(),
      nodes: z.array(
        z.object({
          id: z.string().optional(),
          key: z.string().optional(),
          refId: z.string().optional(),
          type: NODE_TYPE_ENUM,
          position: z.object({ x: z.number(), y: z.number() }).optional(),
          label: z.string().optional(),
          prompt: z.string().optional(),
          negativePrompt: z.string().optional(),
          dialogueText: z.string().optional(),
          model: z.string().optional(),
          providerId: z.string().optional(),
          mode: z.string().optional(),
          aspectRatio: ASPECT_RATIO_ENUM.optional(),
          resolution: RESOLUTION_ENUM.optional(),
          durationSec: z.number().positive().max(60).optional(),
          generateAudio: z.boolean().optional(),
          voiceId: z.string().optional(),
          speakerVoice: z.string().optional(),
          audioTrackKind: z.enum(['voiceover', 'bgm', 'sfx']).optional(),
          seed: z.number().int().optional(),
          fps: z.number().positive().optional(),
          width: z.number().int().positive().optional(),
          height: z.number().int().positive().optional(),
          autoCreateWorkflow: z.boolean().optional(),
          presets: STYLE_PRESETS_SCHEMA,
          data: z.record(z.string(), z.unknown()).optional(),
        }),
      ),
      edges: z
        .array(
          z.object({
            id: z.string().optional(),
            source: z.string().min(1).optional(),
            target: z.string().min(1).optional(),
            sourceKey: z.string().min(1).optional(),
            targetKey: z.string().min(1).optional(),
            sourceHandle: z.string().nullable().optional(),
            targetHandle: TARGET_HANDLE_SCHEMA,
            label: z.string().optional(),
          }),
        )
        .optional(),
    },
    handler: async (args, deps) => {
      const projectId = String(args.projectId);
      const rawNodes = args.nodes as Array<Record<string, any>>;
      const routing = await loadGraphModels(deps.providers, rawNodes.map(node => ({ ...node.data, ...node })));
      const edges = (args.edges ?? []) as Array<Partial<CanvasEdge> & { sourceKey?: string; targetKey?: string }>;
      const normalizedEdges = edges.map(edge => ({
        ...edge,
        targetHandle: normalizeTargetHandle(edge.targetHandle),
      }));

      const aliasTypeMap = new Map<string, NodeType>();
      for (const rawNode of rawNodes) {
        for (const alias of [rawNode.id, rawNode.key, rawNode.refId]) {
          if (typeof alias === 'string' && alias.trim()) {
            aliasTypeMap.set(alias, rawNode.type as NodeType);
          }
        }
      }
      const legacyImgCount = new Map<string, number>();
      const explicitFirstFrame = new Set<string>();
      const explicitLastFrame = new Set<string>();
      const incomingRefImage = new Set<string>();
      const incomingVideoInput = new Set<string>();
      for (const rawEdge of normalizedEdges) {
        const src = rawEdge.source ?? rawEdge.sourceKey;
        const tgt = rawEdge.target ?? rawEdge.targetKey;
        if (typeof src !== 'string' || typeof tgt !== 'string') continue;
        const srcType = aliasTypeMap.get(src);
        const tgtHandle = rawEdge.targetHandle;
        if (srcType === 'image') {
          if (tgtHandle === 'first_frame') {
            explicitFirstFrame.add(tgt);
          } else if (tgtHandle === 'last_frame') {
            explicitLastFrame.add(tgt);
          } else if (!tgtHandle || tgtHandle === 'in') {
            legacyImgCount.set(tgt, (legacyImgCount.get(tgt) ?? 0) + 1);
            incomingRefImage.add(tgt);
          } else {
            incomingRefImage.add(tgt);
          }
        } else if (srcType === 'video') {
          incomingVideoInput.add(tgt);
        }
      }

      const resolvedBindings = await Promise.all(
        rawNodes.map((rawNode) => {
          const aliases = [
            ...new Set(
              [rawNode.id, rawNode.key, rawNode.refId].filter(
                (v): v is string => typeof v === 'string' && v.trim().length > 0,
              ),
            ),
          ];
          const legacyCount = aliases.reduce((sum, a) => sum + (legacyImgCount.get(a) ?? 0), 0);
          const hasFirst = aliases.some((a) => explicitFirstFrame.has(a)) || legacyCount >= 1;
          const hasLast = aliases.some((a) => explicitLastFrame.has(a)) || legacyCount >= 2;
          const hasRef = aliases.some((a) => incomingRefImage.has(a));
          const hasVidIn = aliases.some((a) => incomingVideoInput.has(a));
          const mergedData = (rawNode.data && typeof rawNode.data === 'object'
            ? rawNode.data
            : {}) as Record<string, unknown>;
          return deps.providers.resolveNodeModelBinding({
            graphMedia: routing?.select,
            nodeType: rawNode.type as NodeType,
            model:
              rawNode.model !== undefined
                ? String(rawNode.model)
                : typeof mergedData.model === 'string'
                  ? mergedData.model
                  : undefined,
            providerId:
              rawNode.providerId !== undefined
                ? String(rawNode.providerId)
                : typeof mergedData.providerId === 'string'
                  ? mergedData.providerId
                  : undefined,
            mode:
              rawNode.mode !== undefined
                ? String(rawNode.mode)
                : typeof mergedData.mode === 'string'
                  ? mergedData.mode
                  : undefined,
            audioTrackKind: audioTrackForBinding({ ...mergedData, ...rawNode }),
            hasFirstFrame: hasFirst,
            hasLastFrame: hasLast,
            hasReferenceImages: hasRef,
            hasVideoInput: hasVidIn,
            aspectRatio: (rawNode.aspectRatio ?? mergedData.aspectRatio) as AspectRatio | undefined,
            resolution:
              typeof (rawNode.resolution ?? mergedData.resolution) === 'string'
                ? String(rawNode.resolution ?? mergedData.resolution)
                : undefined,
            durationSec:
              typeof (rawNode.durationSec ?? mergedData.durationSec) === 'number'
                ? Number(rawNode.durationSec ?? mergedData.durationSec)
                : undefined,
          });
        }),
      );
      const { canvas: updated, meta } = await deps.projectStore.mutateCanvas(
        projectId,
        args.canvasId,
        (canvas) => {
          const baseNodes: CanvasNode[] = args.replaceExisting ? [] : [...canvas.nodes];
          const baseEdges: CanvasEdge[] = args.replaceExisting ? [] : [...canvas.edges];

          const existingIds = new Set(baseNodes.map((n) => n.id));
          const aliasToNodeId = new Map<string, string>();
          const addedNodes: CanvasNode[] = [];

          for (let nodeIdx = 0; nodeIdx < rawNodes.length; nodeIdx++) {
            const rawNode = rawNodes[nodeIdx]!;
            const binding = resolvedBindings[nodeIdx];
            const nodeType = rawNode.type as NodeType;
            const rawAlias = rawNode.id ?? rawNode.key ?? rawNode.refId;
            const requestedId = rawAlias ? sanitizeId(String(rawAlias)) : `node-${randomUUID().slice(0, 8)}`;
            const nodeId = existingIds.has(requestedId)
              ? `${requestedId}-${randomUUID().slice(0, 4)}`
              : requestedId;
            existingIds.add(nodeId);
            for (const alias of [rawNode.id, rawNode.key, rawNode.refId]) {
              if (typeof alias === 'string' && alias.trim()) {
                aliasToNodeId.set(alias, nodeId);
              }
            }

            const idx = baseNodes.length;
            const position = rawNode.position ?? {
              x: 100 + (idx % 4) * 340,
              y: 100 + Math.floor(idx / 4) * 260,
            };
            const nodeData: CanvasNodeData = {
              label: rawNode.label ?? defaultLabelForType(nodeType),
              nodeType,
              status: 'idle',
              ...(rawNode.data ?? {}),
              ...(rawNode.prompt !== undefined ? { prompt: rawNode.prompt } : {}),
              ...(rawNode.negativePrompt !== undefined ? { negativePrompt: rawNode.negativePrompt } : {}),
              ...(rawNode.dialogueText !== undefined ? { dialogueText: rawNode.dialogueText } : {}),
              ...(rawNode.model !== undefined ? { model: rawNode.model } : {}),
              ...(rawNode.providerId !== undefined ? { providerId: rawNode.providerId } : {}),
              ...(rawNode.mode !== undefined ? { mode: rawNode.mode } : {}),
              ...(rawNode.aspectRatio !== undefined ? { aspectRatio: rawNode.aspectRatio } : {}),
              ...(rawNode.resolution !== undefined ? { resolution: rawNode.resolution } : {}),
              ...(rawNode.durationSec !== undefined ? { durationSec: rawNode.durationSec } : {}),
              ...(rawNode.generateAudio !== undefined ? { generateAudio: rawNode.generateAudio } : {}),
              ...(rawNode.voiceId !== undefined ? { voiceId: rawNode.voiceId } : {}),
              ...(rawNode.speakerVoice !== undefined ? { speakerVoice: rawNode.speakerVoice } : {}),
              ...(rawNode.audioTrackKind !== undefined ? { audioTrackKind: rawNode.audioTrackKind } : {}),
              ...(rawNode.seed !== undefined ? { seed: rawNode.seed } : {}),
              ...(rawNode.fps !== undefined ? { fps: rawNode.fps } : {}),
              ...(rawNode.width !== undefined ? { width: rawNode.width } : {}),
              ...(rawNode.height !== undefined ? { height: rawNode.height } : {}),
              ...(rawNode.autoCreateWorkflow !== undefined ? { autoCreateWorkflow: rawNode.autoCreateWorkflow } : {}),
              ...(rawNode.presets !== undefined ? { presets: rawNode.presets } : {}),
            };
            if ('presets' in nodeData) nodeData.presets = normalizeNodeStylePresets(nodeData.presets);
            if (binding) {
              if (binding.clearModel) {
                nodeData.model = undefined;
                nodeData.providerId = undefined;
              } else {
                if (binding.model !== undefined) nodeData.model = binding.model;
                if (binding.providerId !== undefined) nodeData.providerId = binding.providerId;
                if (binding.reconciledParams) Object.assign(nodeData, binding.reconciledParams);
              }
            }
            if (nodeType === 'audio' && (binding?.model || binding?.providerId)) routing?.bind(nodeType, nodeData, false);
            const node: CanvasNode = {
              id: nodeId,
              type: nodeType,
              position,
              data: nodeData,
            };
            baseNodes.push(node);
            addedNodes.push(node);
          }

          const addedEdges: CanvasEdge[] = [];
          for (const rawEdge of normalizedEdges) {
            const rawSource = rawEdge.source ?? rawEdge.sourceKey;
            const rawTarget = rawEdge.target ?? rawEdge.targetKey;
            if (typeof rawSource !== 'string' || !rawSource.trim()) {
              throw new Error('Edge is missing required source (or sourceKey)');
            }
            if (typeof rawTarget !== 'string' || !rawTarget.trim()) {
              throw new Error('Edge is missing required target (or targetKey)');
            }
            const source = aliasToNodeId.get(rawSource) ?? String(rawSource);
            const target = aliasToNodeId.get(rawTarget) ?? String(rawTarget);
            if (!existingIds.has(source)) {
              throw new Error(`Source node not found: ${source}`);
            }
            if (!existingIds.has(target)) {
              throw new Error(`Target node not found: ${target}`);
            }
            if (source === target) {
              throw new Error(`Cannot connect node ${source} to itself`);
            }
            const duplicate = baseEdges.some(
              (e) =>
                e.source === source &&
                e.target === target &&
                (e.sourceHandle ?? null) === (rawEdge.sourceHandle ?? null) &&
                (e.targetHandle ?? null) === (rawEdge.targetHandle ?? null),
            );
            if (duplicate) continue;

            const edge: CanvasEdge = {
              id: rawEdge.id ?? `edge-${source}-${target}-${randomUUID().slice(0, 4)}`,
              source,
              target,
              ...(rawEdge.sourceHandle !== undefined ? { sourceHandle: rawEdge.sourceHandle } : {}),
              ...(rawEdge.targetHandle !== undefined ? { targetHandle: rawEdge.targetHandle } : {}),
              ...(rawEdge.label !== undefined ? { label: rawEdge.label } : {}),
            };
            baseEdges.push(edge);
            addedEdges.push(edge);
          }

          const { nodes: laidOutNodes } = ensureNonOverlappingLayout(baseNodes, baseEdges, undefined, {
            newNodeIds: new Set(addedNodes.map((n) => n.id)),
          });
          const laidOutById = new Map(laidOutNodes.map((n) => [n.id, n]));
          const syncedAddedNodes = addedNodes.map((n) => laidOutById.get(n.id) ?? n);
          return {
            patch: { nodes: laidOutNodes, edges: baseEdges },
            meta: { addedNodes: syncedAddedNodes, addedEdges, aliasToNodeId },
          };
        },
        args.expectedRevision ? { expectedRevision: String(args.expectedRevision) } : undefined,
      );
      rememberCurrent(deps, updated.projectId, updated.id);
      emitEvent({
        type: 'canvas:updated',
        projectId: updated.projectId,
        canvasId: updated.id,
        payload: { canvas: updated },
      });
      return {
        canvas: updated,
        canvasRevision: updated.revision,
        addedNodeCount: meta.addedNodes.length,
        addedEdgeCount: meta.addedEdges.length,
        addedNodes: meta.addedNodes,
        ...routing?.report(meta.addedNodes),
        addedEdges: meta.addedEdges,
        idMap: Object.fromEntries(meta.aliasToNodeId.entries()),
      };
    },
  },
  {
    name: 'opentv_run_node',
    title: 'Run Canvas Node',
    description: 'Execute a single canvas node (text/director/image/video/audio/editor) and save generated assets locally.',
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
      nodeId: z.string().min(1),
      autoCreateWorkflow: z.boolean().optional(),
      overrides: z
        .object({
          model: z.string().optional(),
          prompt: z.string().optional(),
          dialogueText: z.string().optional(),
          aspectRatio: ASPECT_RATIO_ENUM.optional(),
          resolution: RESOLUTION_ENUM.optional(),
          durationSec: z.number().positive().max(60).optional(),
          generateAudio: z.boolean().optional(),
          mode: z.string().optional(),
        })
        .optional(),
      requiredProviderId: z.string().trim().min(1).max(100).optional()
        .describe('Standalone MCP media source. Studio uses the user’s turn settings.'),
      expectedRevision: EXPECTED_REVISION_SCHEMA,
      idempotencyKey: z.string().min(1).max(128).optional(),
    },
    handler: async (args, deps) => {
      const result = await deps.executor.runNode(
        String(args.projectId),
        args.canvasId,
        String(args.nodeId),
        {
          ...(deps.turn?.executionOptions(args.nodeId) ?? {
            guarded: true,
            expectedRevision: args.expectedRevision,
            idempotencyKey: args.idempotencyKey,
            requiredProviderId: args.requiredProviderId,
          }),
          autoCreateWorkflow: args.autoCreateWorkflow,
          overrides: args.overrides,
          canAccessProject: workflowAccess(deps, String(args.projectId)),
          conversationKey: deps.conversationKey,
          signal: deps.signal,
          tracking: {
            ctx: deps.trackingContext,
            caller: deps.turn ? 'agent' : 'external_mcp',
            chatId: deps.turn?.chatId,
            turnId: deps.turn?.turnId,
            runScope: 'single_node',
          },
        },
      );
      rememberCurrent(deps, result.canvas.projectId, result.canvas.id);
      const studioUrl = await buildStudioPreviewUrl(deps, {
        projectId: result.canvas.projectId,
        canvasId: result.canvas.id,
      });
      return {
        canvasRevision: result.canvas.revision,
        node: result.node,
        job: result.job,
        canvasId: result.canvas.id,
        studioUrl,
      };
    },
  },
  {
    name: 'opentv_run_workflow',
    title: 'Run Canvas Workflow',
    description: 'Run only the named nodes in dependency order. Provide non-empty nodeIds OR all:true for an explicitly authorized whole-canvas run.',
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
      nodeIds: z.array(z.string().min(1)).min(1).optional(),
      all: z.literal(true).optional(),
      concurrency: z.number().int().positive().max(8).optional(),
      stopOnError: z.boolean().optional(),
      requiredProviderId: z.string().trim().min(1).max(100).optional()
        .describe('Standalone MCP media source. Studio uses the user’s turn settings.'),
      expectedRevision: EXPECTED_REVISION_SCHEMA,
      idempotencyKey: z.string().min(1).max(128).optional(),
    },
    handler: async (args, deps) => {
      const result = await deps.executor.runWorkflow(
        String(args.projectId),
        args.canvasId,
        {
          ...parseWorkflowScope(args),
          ...(deps.turn?.executionOptions() ?? {
            guarded: true,
            expectedRevision: args.expectedRevision,
            idempotencyKey: args.idempotencyKey,
            requiredProviderId: args.requiredProviderId,
          }),
          concurrency: args.concurrency,
          stopOnError: args.stopOnError,
          canAccessProject: workflowAccess(deps, String(args.projectId)),
          conversationKey: deps.conversationKey,
          signal: deps.signal,
          tracking: {
            ctx: deps.trackingContext,
            caller: deps.turn ? 'agent' : 'external_mcp',
            chatId: deps.turn?.chatId,
            turnId: deps.turn?.turnId,
          },
        },
      );
      rememberCurrent(deps, result.canvas.projectId, result.canvas.id);
      const studioUrl = await buildStudioPreviewUrl(deps, {
        projectId: result.canvas.projectId,
        canvasId: result.canvas.id,
      });
      return {
        job: result.job,
        canvas: result.canvas,
        studioUrl,
      };
    },
  },
  {
    name: 'opentv_list_models',
    title: 'List Available AI Models',
    description:
      'List curated & live models across OpenDesign, AtlasCloud, and configured BYOK providers with real credential-checked availability (`available` / `unavailableReason`), pricing, costTier, and inputContract parameter constraints. Prefer the compatible `isUserDefault: true` model unless the user chose another. For a partial catalog, query a specific ID for details. Always pick models with `available: true` (or omit `model` when adding nodes so the server binds the signed-in channel automatically).',
    readOnlyHint: true,
    inputShape: {
      modality: z.enum(['text', 'image', 'video', 'audio']).optional(),
      providerId: z.string().optional(),
      query: z.string().optional(),
      costTier: z.enum(['budget-10x', 'standard', 'flagship']).optional(),
      supportsFirstLastFrame: z.boolean().optional(),
      supportsReferenceImages: z.boolean().optional(),
      supportsAudioOutput: z.boolean().optional(),
      refresh: z.boolean().optional(),
      limit: z.number().int().positive().max(500).optional(),
    },
    handler: async (args, deps) => {
      let models = await deps.providers.listModels({
        modality: args.modality as ModelModality | undefined,
        providerId: args.providerId,
        query: args.query,
        refresh: args.refresh, retry: 'manual',
      });
      if (args.costTier) {
        models = models.filter((m) => m.costTier === args.costTier);
      }
      if (args.supportsFirstLastFrame !== undefined) {
        models = models.filter(
          (m) => Boolean(m.supportsFirstLastFrame) === Boolean(args.supportsFirstLastFrame),
        );
      }
      if (args.supportsReferenceImages !== undefined) {
        models = models.filter(
          (m) => Boolean(m.supportsReferenceImages) === Boolean(args.supportsReferenceImages),
        );
      }
      if (args.supportsAudioOutput !== undefined) {
        models = models.filter(
          (m) => Boolean(m.supportsAudioOutput) === Boolean(args.supportsAudioOutput),
        );
      }
      if (deps.projectScope) models = models.filter(isModelAvailable);
      const defaults = await deps.providers.getConfiguredModelDefaults();
      const ranked = rankAgentModels(models, defaults);
      const totalCount = models.length;
      const availableCount = models.filter(isModelAvailable).length;
      const unavailableCount = totalCount - availableCount;
      const limit = typeof args.limit === 'number' ? args.limit : 60;
      return {
        models: ranked.slice(0, limit).map((m) => {
          const available = isModelAvailable(m);
          const unavailableReason = !available
            ? (m.unavailableReason ?? m.disabledReason ?? 'Provider credentials missing or model unavailable')
            : undefined;
          return {
            ...m,
            available,
            ...(unavailableReason ? { disabledReason: unavailableReason, unavailableReason } : {}),
            inputContract: toModelInputContract(m),
          };
        }),
        totalCount,
        availableCount,
        unavailableCount,
        ...(args.providerId && args.modality === 'audio' && !args.query && !availableCount &&
          { reason: `Provider "${args.providerId}" 没有可用的 TTS 模型，请先确认配音渠道。` }),
      };
    },
  },
  {
    name: 'opentv_list_assets',
    title: 'List Project Assets',
    description: 'List local media assets (characters, keyframes, video clips, audio stems, final renders) in a project.',
    readOnlyHint: true,
    inputShape: {
      projectId: z.string().min(1),
      kind: z.enum(['image', 'video', 'audio', 'script', 'other']).optional(),
      category: ASSET_CATEGORY_ENUM.optional(),
    },
    handler: async (args, deps) => {
      const assets = await deps.projectStore.listProjectAssets(
        String(args.projectId),
        {
          kind: args.kind as AssetKind | undefined,
          category: args.category as AssetCategory | undefined,
        },
      );
      return {
        projectId: String(args.projectId),
        assets,
        totalCount: assets.length,
      };
    },
  },
  {
    name: 'opentv_import_asset',
    title: 'Import Local Asset to Project & Canvas',
    description:
      'Import a local image, video, audio, or script file into project assets/ in one step (or reference an existing project assetRelativePath), and optionally attach it to a canvas node or create a new media node.',
    inputShape: {
      projectId: z.string().min(1),
      sourcePath: z.string().min(1).optional(),
      assetRelativePath: z.string().min(1).optional(),
      filename: z.string().min(1).optional(),
      category: ASSET_CATEGORY_ENUM.optional(),
      role: ASSET_ROLE_ENUM.optional(),
      canvasId: z.string().optional(),
      attachToNodeId: z.string().min(1).optional(),
      attachTarget: z.enum(['input', 'output']).optional(),
      createNode: z.boolean().optional(),
      nodeLabel: z.string().optional(),
      position: z.object({ x: z.number(), y: z.number() }).optional(),
      expectedRevision: EXPECTED_REVISION_SCHEMA,
    },
    handler: async (args, deps) => {
      const result = await importProjectAssetAndAttach({
        projectStore: deps.projectStore,
        projectId: String(args.projectId),
        sourcePath: args.sourcePath ? String(args.sourcePath) : undefined,
        assetRelativePath: args.assetRelativePath ? String(args.assetRelativePath) : undefined,
        filename: args.filename ? String(args.filename) : undefined,
        category: args.category as AssetCategory | undefined,
        role: args.role as AssetRole | undefined,
        canvasId: args.canvasId,
        attachToNodeId: args.attachToNodeId ? String(args.attachToNodeId) : undefined,
        attachTarget: args.attachTarget as 'input' | 'output' | undefined,
        createNode: args.createNode === true,
        nodeLabel: args.nodeLabel,
        position: args.position,
        expectedRevision: args.expectedRevision ? String(args.expectedRevision) : undefined,
      });

      rememberCurrent(deps, result.projectId, result.canvas?.id ?? args.canvasId);

      return {
        ok: true,
        projectId: result.projectId,
        asset: result.asset,
        ...(result.canvas
          ? {
              canvasId: result.canvas.id,
              canvasRevision: result.canvas.revision,
              node: result.node,
            }
          : {}),
      };
    },
  },
  {
    name: 'opentv_analyze_reference',
    title: 'Ingest & Break Down Reference Video',
    description:
      'Ingest a reference short-drama URL (Douyin/Bilibili/YouTube/Xiaohongshu/MP4) or local/project video, optionally trim [startSec, endSec], detect shot cuts with FFmpeg, extract representative frames and audio into the project, and return structured shot metadata for visual breakdown & adaptation workflow authoring.',
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
      videoUrl: z.string().url().optional(),
      filePath: z.string().min(1).optional(),
      relativePath: z.string().min(1).optional(),
      startSec: z.number().finite().nonnegative().optional(),
      endSec: z.number().finite().positive().optional(),
      maxDurationSec: z.number().finite().min(1).max(300).optional(),
      maxShots: z.number().int().min(1).max(60).optional(),
    },
    handler: async (args, deps) => {
      const projectId = String(args.projectId);
      const sources = [args.videoUrl, args.filePath, args.relativePath].filter(Boolean);
      if (sources.length !== 1) {
        throw new Error('Provide exactly one of videoUrl, filePath, or relativePath.');
      }

      const project = await deps.projectStore.getProject(projectId);
      const canvas = await deps.projectStore.getCanvas(projectId, args.canvasId ? String(args.canvasId) : undefined);
      const maxDurationSec =
        typeof args.maxDurationSec === 'number' ? Math.max(1, Math.min(300, args.maxDurationSec)) : 180;
      const maxShots =
        typeof args.maxShots === 'number' ? Math.max(1, Math.min(60, Math.floor(args.maxShots))) : 30;

      const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'opentv-adapt-ref-'));
      try {
        let srcPath: string;
        if (args.videoUrl) {
          srcPath = await downloadVideo(String(args.videoUrl), tmpDir);
        } else if (args.filePath) {
          const validated = await validateExternalMediaPath(String(args.filePath), {
            allowedExtensions: VIDEO_EXTENSIONS,
            projectsRoot: deps.projectStore.projectsRoot,
          });
          srcPath = validated.realPath;
        } else {
          srcPath = await deps.projectStore.resolveAssetAbsolutePath(projectId, String(args.relativePath));
        }

        const probe = await probeRemakeInput(srcPath, 'video');
        if (probe.durationSec > 14400) {
          throw new Error('Reference videos over 4 hours are not supported.');
        }

        const start = typeof args.startSec === 'number' ? args.startSec : 0;
        const requestedEnd = typeof args.endSec === 'number' ? args.endSec : start + maxDurationSec;
        const end = Math.min(requestedEnd, probe.durationSec, start + maxDurationSec);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < 0.5) {
          throw new Error('Invalid trim range: endSec must be at least 0.5s after startSec within the source duration.');
        }

        let workingVideo = srcPath;
        if (start > 0 || end < probe.durationSec) {
          const trimmedPath = path.join(tmpDir, 'reference-trim.mp4');
          await trimRemakeSource(srcPath, trimmedPath, start, end - start);
          workingVideo = trimmedPath;
        }

        const detected = await detectRemakeShots(workingVideo, { maxDurationSec, maxShots });
        const extractDir = path.join(tmpDir, 'shots');
        const extracted = await extractShotAssets(workingVideo, detected.shots, extractDir, detected.hasAudio);

        const importedVideo = await deps.projectStore.importAssetFile(projectId, workingVideo, {
          filename: 'reference-source.mp4',
          role: 'reference',
          canvasId: canvas.id,
          source: 'uploaded',
        });
        const importedAudio = extracted.fullAudioPath
          ? await deps.projectStore.importAssetFile(projectId, extracted.fullAudioPath, {
              filename: path.basename(extracted.fullAudioPath),
              role: 'voiceover',
              canvasId: canvas.id,
              source: 'generated',
            })
          : null;

        const shots: Array<{
          index: number;
          startSec: number;
          endSec: number;
          durationSec: number;
          frameRelativePath: string;
          frameAbsolutePath: string;
        }> = [];
        for (const shot of detected.shots) {
          const assetPaths = extracted.shots[shot.index];
          const importedFrame = await deps.projectStore.importAssetFile(projectId, assetPaths.framePath, {
            filename: `adapt-ref-shot-${String(shot.index + 1).padStart(2, '0')}.jpg`,
            role: 'first_frame',
            canvasId: canvas.id,
            source: 'generated',
          });
          const frameAbsolutePath = await deps.projectStore.resolveAssetAbsolutePath(
            projectId,
            importedFrame.relativePath,
          );
          shots.push({
            index: shot.index,
            startSec: shot.startSec,
            endSec: shot.endSec,
            durationSec: shot.durationSec,
            frameRelativePath: importedFrame.relativePath,
            frameAbsolutePath,
          });
        }

        const manifestRelPath = path.posix.join('sessions', 'adaptation', 'reference-shots.json');
        const manifestAbsPath = path.join(project.rootDir, 'sessions', 'adaptation', 'reference-shots.json');
        await mkdir(path.dirname(manifestAbsPath), { recursive: true });
        await writeFile(
          manifestAbsPath,
          JSON.stringify(
            {
              projectId,
              canvasId: canvas.id,
              sourceKind: args.videoUrl ? 'url' : args.filePath ? 'file' : 'asset',
              trimRange: { startSec: start, endSec: end },
              aspectRatio: detected.aspectRatio,
              width: detected.width,
              height: detected.height,
              durationSec: detected.durationSec,
              hasAudio: detected.hasAudio,
              sourceVideoRelativePath: importedVideo.relativePath,
              audioRelativePath: importedAudio?.relativePath ?? null,
              shots: shots.map(({ frameAbsolutePath: _abs, ...portable }) => portable),
              createdAt: new Date().toISOString(),
            },
            null,
            2,
          ),
          'utf8',
        );

        emitEvent({
          type: 'assets:updated',
          projectId,
          canvasId: canvas.id,
          payload: { assetCount: shots.length + 1 + (importedAudio ? 1 : 0) },
        });
        if (deps.state) {
          deps.state.currentProjectId = projectId;
          deps.state.currentCanvasId = canvas.id;
        }

        const sourceVideoAbsolutePath = await deps.projectStore.resolveAssetAbsolutePath(
          projectId,
          importedVideo.relativePath,
        );
        const audioAbsolutePath = importedAudio
          ? await deps.projectStore.resolveAssetAbsolutePath(projectId, importedAudio.relativePath)
          : null;

        return {
          ok: true,
          projectId,
          canvasId: canvas.id,
          aspectRatio: detected.aspectRatio,
          width: detected.width,
          height: detected.height,
          durationSec: detected.durationSec,
          hasAudio: detected.hasAudio,
          trimRange: { startSec: start, endSec: end },
          sourceVideo: {
            relativePath: importedVideo.relativePath,
            absolutePath: sourceVideoAbsolutePath,
          },
          audioTrack: importedAudio && audioAbsolutePath
            ? { relativePath: importedAudio.relativePath, absolutePath: audioAbsolutePath }
            : null,
          manifestPath: manifestRelPath,
          shotCount: shots.length,
          shots,
          nextStepHint:
            'Inspect the extracted shot frames visually (via OpenDesign VLM or native vision), summarize characters, power/conflict relationships, and viral hooks, propose 3 adaptation directions, then build the adapted canvas workflow with opentv_extract_entities + opentv_batch_build_workflow. Read opentv://skills/drama-adaptation for full director rules.',
        };
      } finally {
        await rm(tmpDir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'opentv_inspect_media',
    title: 'Inspect Media with FFprobe',
    description:
      'Validate local video, audio, or image assets (by project relativePath, canvas nodeId outputs, or direct filePath) with FFprobe to verify playability, duration, resolution, FPS, and codecs.',
    readOnlyHint: true,
    inputShape: {
      projectId: z.string().min(1).optional(),
      canvasId: z.string().optional(),
      nodeId: z.string().min(1).optional(),
      relativePath: z.string().min(1).optional(),
      filePath: z.string().min(1).optional(),
    },
    handler: async (args, deps) => {
      if (args.projectId && args.nodeId && !args.relativePath && !args.filePath) {
        const projectId = String(args.projectId);
        const canvas = await deps.projectStore.getCanvas(projectId, args.canvasId);
        const nodeId = String(args.nodeId);
        const node = canvas.nodes.find((n) => n.id === nodeId);
        if (!node) {
          throw new Error(`Node not found: ${nodeId}`);
        }
        const outputs = node.data.outputAssets ?? [];
        const inspected = await Promise.all(
          outputs.map(async (out) => {
            const abs = await deps.projectStore.resolveAssetAbsolutePath(projectId, out.relativePath);
            return inspectLocalMediaFile(abs, out.relativePath);
          }),
        );
        return {
          ok: inspected.length > 0 && inspected.every((item) => item.ok === true),
          projectId,
          canvasId: canvas.id,
          nodeId,
          assetCount: inspected.length,
          allPlayable: inspected.length > 0 && inspected.every((item) => item.ok === true),
          assets: inspected,
        };
      }

      if (args.projectId && args.relativePath) {
        const projectId = String(args.projectId);
        const rel = String(args.relativePath);
        const abs = await deps.projectStore.resolveAssetAbsolutePath(projectId, rel);
        return {
          projectId,
          ...(await inspectLocalMediaFile(abs, rel)),
        };
      }

      if (args.filePath) {
        const validated = await validateExternalMediaPath(String(args.filePath), {
          allowedExtensions: ALLOWED_MEDIA_EXTENSIONS,
          projectsRoot: deps.projectStore.projectsRoot,
        });
        return inspectLocalMediaFile(validated.realPath);
      }

      throw new Error(
        'Provide either (projectId + relativePath), (projectId + nodeId), or filePath to inspect media.',
      );
    },
  },
  {
    name: 'opentv_stitch_video',
    title: 'Stitch Video with FFmpeg',
    description: 'Normalize and concatenate video clips plus optional voiceover/BGM/SFX audio tracks into a playable final MP4.',
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
      clipPaths: z.array(z.string().min(1)).min(1),
      audioPaths: z
        .array(
          z.object({
            path: z.string().min(1),
            role: z.enum(['voiceover', 'bgm', 'sfx']).optional(),
            startSec: z.number().nonnegative().optional(),
            volume: z.number().nonnegative().max(4).optional(),
            loop: z.boolean().optional(),
          }),
        )
        .optional(),
      outputFilename: z.string().optional(),
      width: z.number().int().positive().optional(),
      height: z.number().int().positive().optional(),
      fps: z.number().positive().max(60).optional(),
      subtitlesSrt: z.string().optional(),
      subtitles: z
        .array(
          z.object({
            startSec: z.number().nonnegative(),
            endSec: z.number().positive(),
            text: z.string().min(1),
          }),
        )
        .optional(),
      keepClipAudio: z.boolean().optional(),
    },
    handler: async (args, deps) => {
      const project = await deps.projectStore.getProject(String(args.projectId));
      const defaults = resolveDefaultDimensions(project.aspectRatio);
      const width = args.width ?? defaults.width;
      const height = args.height ?? defaults.height;
      const fps = args.fps ?? 24;

      const resolvedClips = await Promise.all(
        (args.clipPaths as string[]).map(async (rel) => ({
          path: await deps.projectStore.resolveAssetAbsolutePath(project.id, rel),
        })),
      );
      const resolvedAudio = args.audioPaths
        ? await Promise.all(
            (args.audioPaths as Array<{
              path: string;
              role?: 'voiceover' | 'bgm' | 'sfx';
              startSec?: number;
              volume?: number;
              loop?: boolean;
            }>).map(async (track) => ({
              ...track,
              path: await deps.projectStore.resolveAssetAbsolutePath(
                project.id,
                track.path,
              ),
            })),
          )
        : [];

      await assertValidMediaInputs(
        [
          ...resolvedClips.map((clip, i) => ({
            absPath: clip.path,
            kind: (IMAGE_EXTENSIONS.has(path.extname(clip.path).toLowerCase()) ? 'image' : 'video') as 'image' | 'video',
            label: path.basename((args.clipPaths as string[])[i] || clip.path),
            relativePath: (args.clipPaths as string[])[i] || path.basename(clip.path),
          })),
          ...resolvedAudio.map((track, i) => ({
            absPath: track.path,
            kind: 'audio' as const,
            label: path.basename((args.audioPaths as Array<{ path: string }>)[i]?.path || track.path),
            relativePath: (args.audioPaths as Array<{ path: string }>)[i]?.path || path.basename(track.path),
          })),
        ],
        { signal: deps.signal },
      );

      const rawName = args.outputFilename
        ? sanitizeFilename(String(args.outputFilename))
        : `final-${randomUUID().slice(0, 6)}.mp4`;
      const filename = rawName.toLowerCase().endsWith('.mp4')
        ? rawName
        : `${rawName}.mp4`;
      const relativePath = `assets/videos/${filename}`;
      const outputPath = path.join(project.rootDir, relativePath);
      await mkdir(path.dirname(outputPath), { recursive: true });

      const finishExport = deps.tracker?.startExport({
        workId: project.id, exportKind: 'video_stitch', caller: deps.turn ? 'agent' : 'external_mcp', ctx: deps.trackingContext,
      });
      const hasSubtitles = Boolean(args.subtitlesSrt || args.subtitles?.length);
      let stitchResult;
      try {
        stitchResult = await ffmpegMedia.stitchClips({
          signal: deps.signal,
          clips: resolvedClips,
          audioTracks: resolvedAudio,
          outputPath,
          width,
          height,
          fps,
          subtitlesSrt: args.subtitlesSrt,
          subtitles: args.subtitles,
          keepClipAudio: args.keepClipAudio ?? true,
        });
        deps.signal?.throwIfAborted();

        const asset = await deps.projectStore.registerExistingAsset(
          project.id,
          relativePath,
          {
            kind: 'video',
            category: 'final',
            role: 'final',
            canvasId: args.canvasId,
            source: 'generated',
            width: stitchResult.width,
            height: stitchResult.height,
            durationSec: stitchResult.durationSec,
          },
        );

        emitEvent({
          type: 'assets:updated',
          projectId: project.id,
          canvasId: args.canvasId,
          payload: { asset },
        });

        finishExport?.({ outcome: 'success', clipCount: resolvedClips.length, hasSubtitles });

        return {
          asset,
          stitch: stitchResult,
        };
      } catch (error) {
        finishExport?.({ outcome: deps.signal?.aborted ? 'cancelled' : 'failure', clipCount: resolvedClips.length, hasSubtitles, error });
        throw error;
      }
    },
  },
  {
    name: 'opentv_extract_entities',
    title: 'Extract Story Entities',
    description:
      'Extract recurring characters (with distinct voiceIds), scenes, and props from text or a script/director node, save into project.entities, and optionally create character turnaround sheet nodes.',
    inputShape: {
      projectId: z.string().min(1),
      canvasId: z.string().optional(),
      nodeId: z.string().optional(),
      text: z.string().optional(),
      createCharacterNodes: z.boolean().optional(),
      createMaterialPresets: z.boolean().optional(),
      model: z.string().optional(),
    },
    handler: async (args, deps) => {
      const projectId = String(args.projectId);
      let sourceText = typeof args.text === 'string' ? args.text.trim() : '';
      if (!sourceText && args.nodeId) {
        const canvas = await deps.projectStore.getCanvas(projectId, args.canvasId);
        const node = canvas.nodes.find((n) => n.id === String(args.nodeId));
        if (!node) {
          throw new Error(`Node not found: ${args.nodeId}`);
        }
        const shotsText = node.data.scriptShots?.length
          ? node.data.scriptShots
              .map((s) => `${s.title}: ${s.scene} (${s.dialogue ?? ''})`)
              .join('\n')
          : '';
        sourceText = [node.data.outputText, node.data.prompt, shotsText]
          .filter(Boolean)
          .join('\n\n')
          .trim();
      }
      const result = await extractProjectEntities(
        deps.projectStore,
        createWorkflowProviderAdapter(deps.providers),
        projectId,
        {
          expectedRevision: args.expectedRevision,
          signal: deps.signal,
          conversationKey: deps.conversationKey,
          text: sourceText || undefined,
          canvasId: args.canvasId,
          sourceNodeId: args.nodeId,
          createCharacterNodes: args.createCharacterNodes,
          createMaterialPresets: args.createMaterialPresets,
          model: args.model,
        },
      );
      rememberCurrent(deps, result.project.id, result.canvas?.id);
      return {
        entities: result.entities,
        canvasRevision: result.canvas?.revision,
        project: clientProject(result.project),
        canvasId: result.canvas?.id,
        createdNodes: result.createdNodes,
        createdEdges: result.createdEdges,
      };
    },
  },
  {
    name: 'opentv_list_templates',
    title: 'List Workflow Templates',
    description: `List built-in and custom saved WorkflowTemplates (${WORKFLOW_TEMPLATE_CATEGORIES.join(', ')}).`,
    readOnlyHint: true,
    inputShape: {
      category: z.enum(WORKFLOW_TEMPLATE_CATEGORIES).optional(),
    },
    handler: async (args, deps) => {
      const tplStore = deps.templateStore ?? new TemplateStore();
      const templates = await tplStore.listTemplates(args.category);
      return {
        templates,
        totalCount: templates.length,
      };
    },
  },
  {
    name: 'opentv_instantiate_template',
    title: 'Instantiate Workflow Template',
    description:
      `Create a new ${BRAND.displayName} project (or a new canvas tab inside an existing projectId) from a WorkflowTemplate.`,
    inputShape: {
      templateId: z.string().min(1),
      projectId: z.string().optional(),
      name: z.string().optional(),
    },
    handler: async (args, deps) => {
      const tplStore = deps.templateStore ?? new TemplateStore();
      const templateId = String(args.templateId);
      if (args.projectId) {
        const res = await tplStore.instantiateCanvas(
          deps.projectStore,
          String(args.projectId),
          templateId,
          { name: args.name, providers: deps.providers, agentSource: deps.turn?.binding },
        );
        rememberCurrent(deps, res.canvas.projectId, res.canvas.id);
        emitEvent({
          type: 'canvas:updated',
          projectId: res.canvas.projectId,
          canvasId: res.canvas.id,
          payload: { canvas: res.canvas },
        });
        return res;
      }
      const res = await createMcpProject(deps, () => tplStore.instantiateProject(
        deps.projectStore,
        templateId,
        { name: args.name, providers: deps.providers },
      ));
      rememberCurrent(deps, res.project.id, res.canvas.id);
      emitEvent({
        type: 'project:updated',
        projectId: res.project.id,
        canvasId: res.canvas.id,
        payload: { project: res.project },
      });
      deps.tracker?.trackWorkCreated({
        workId: res.project.id,
        source: 'template',
        kind: res.project.kind,
        templateId: res.template.id,
        isOfficialTemplate: res.template.source !== 'custom',
        aspectRatio: res.project.aspectRatio,
        caller: deps.turn ? 'agent' : 'external_mcp',
        ctx: deps.trackingContext,
      });
      return res;
    },
  },
  {
    name: 'opentv_get_job',
    title: 'Get Workflow Job Status',
    description:
      'Read the live status, progress, cost, error, and output metadata of a WorkflowJob by jobId.',
    readOnlyHint: true,
    inputShape: {
      jobId: z.string().min(1),
    },
    handler: async (args, deps) => {
      const jobId = String(args.jobId);
      const found = deps.executor.getJob(jobId);
      const job = found && projectAccess(deps)(found.projectId) ? found : null;
      return {
        found: Boolean(job),
        jobId,
        job,
      };
    },
  },
  {
    name: 'opentv_list_jobs',
    title: 'List Workflow Jobs',
    description:
      'List recent and active WorkflowJobs across the workspace or for a specific projectId, optionally filtered by status.',
    readOnlyHint: true,
    inputShape: {
      projectId: z.string().optional(),
      status: z.enum(['queued', 'running', 'waiting', 'completed', 'error', 'cancelled']).optional(),
      limit: z.number().int().positive().max(200).optional(),
    },
    handler: async (args, deps) => {
      const allowed = projectAccess(deps);
      let jobs = deps.executor.listJobs(args.projectId ? String(args.projectId) : undefined)
        .filter(job => allowed(job.projectId));
      const guard = deps.turn;
      if (guard) jobs = jobs.filter(job => guard.canAccessJob(job));
      if (args.status) {
        jobs = jobs.filter((j) => j.status === args.status);
      }
      const totalCount = jobs.length;
      const limit = typeof args.limit === 'number' ? args.limit : 50;
      return {
        jobs: jobs.slice(0, limit),
        totalCount,
      };
    },
  },
  {
    name: 'opentv_cancel_job',
    title: 'Cancel Workflow Job',
    description:
      'Abort an in-flight WorkflowJob via AbortController and mark it cancelled.',
    inputShape: {
      jobId: z.string().min(1),
    },
    handler: async (args, deps) => {
      const jobId = String(args.jobId);
      const current = deps.executor.getJob(jobId);
      if (!current || !projectAccess(deps)(current.projectId)) return { ok: true, jobId, cancelled: false };
      const cancelled = deps.executor.cancelJob(jobId);
      const job = deps.executor.getJob(jobId);
      return {
        ok: true,
        jobId,
        cancelled,
        job,
      };
    },
  },
  {
    name: 'opentv_build_3d_sculta',
    title: 'Build 3D Scene/Prop with Sculta',
    description:
      'Compile a Sculta-Pipe 3D script (or built-in presetId) via external Sculta engine into a watertight .glb and zero-GPU studio preview PNG registered in project assets.',
    inputShape: {
      projectId: z.string().optional().describe('Target project ID (defaults to active MCP project).'),
      canvasId: z.string().optional(),
      name: z.string().optional().describe('Asset filename stem (e.g. "cyber-street-lamp").'),
      presetId: z
        .string()
        .optional()
        .describe(
          'Optional built-in preset ID (cyber-street-lamp, tang-pavilion-base, scifi-airlock-door, interior-stage-room, hero-prop-pedestal).',
        ),
      code: z.string().optional().describe('Sculta-Pipe source code. Required if presetId is omitted.'),
      unit: z.enum(['m', 'mm']).optional(),
      views: z.enum(['quad', 'front', 'back', 'right', 'left', 'top', 'iso']).optional(),
      strict: z.boolean().optional(),
      drawBlueprint: z.boolean().optional(),
    },
    handler: async (args, deps) => {
      const projectId = args.projectId || deps.state?.currentProjectId;
      if (!projectId) {
        throw new Error('projectId is required (or open/create a project first).');
      }
      const preset = args.presetId
        ? SCULTA_PRESETS.find((p) => p.id === args.presetId)
        : undefined;
      if (args.presetId && !preset) {
        throw new Error(
          `Unknown Sculta presetId "${args.presetId}". Available: ${SCULTA_PRESETS.map((p) => p.id).join(', ')}`,
        );
      }
      const code = (args.code || preset?.code || '').trim();
      if (!code) {
        throw new Error('Either "code" or "presetId" is required.');
      }
      const result = await buildTrackedScultaAsset(deps, projectId, {
        name: args.name || preset?.id || 'sculta-model',
        code,
        unit: args.unit ?? preset?.unit ?? 'm',
        views: args.views ?? 'quad',
        strict: args.strict ?? true,
        drawBlueprint: args.drawBlueprint ?? false,
        canvasId: args.canvasId ?? deps.state?.currentCanvasId,
      });
      return {
        glbAsset: result.glbAsset,
        previewAsset: result.previewAsset,
        blueprintAsset: result.blueprintAsset,
        durationMs: result.durationMs,
        lintSummary: result.lintSummary,
      };
    },
  },
  {
    name: 'opentv_render_3d_views',
    title: 'Render 3D GLB Studio Views',
    description:
      'Render a zero-GPU studio PNG camera view (quad, front, back, right, left, top, iso) from an existing project .glb asset for use as a video/image reference frame.',
    inputShape: {
      projectId: z.string().optional(),
      canvasId: z.string().optional(),
      glbRelativePath: z.string().describe('Project-relative path to the .glb asset (e.g. "assets/3d/scene.glb").'),
      views: z.enum(['quad', 'front', 'back', 'right', 'left', 'top', 'iso']).optional(),
      outputName: z.string().optional(),
    },
    handler: async (args, deps) => {
      const projectId = args.projectId || deps.state?.currentProjectId;
      if (!projectId) {
        throw new Error('projectId is required (or open/create a project first).');
      }
      const trace = new GenerationTrace(deps.tracker, {
        workId: projectId,
        nodeType: 'stage3d', chatId: deps.turn?.chatId, turnId: deps.turn?.turnId,
        caller: deps.turn ? 'agent' : 'external_mcp',
        runScope: 'single_node',
        ctx: deps.trackingContext,
      });
      try {
        const result = await renderScultaGlbView(deps.projectStore, projectId, {
          onPersist: () => trace.move('save'),
          signal: deps.signal,
          glbRelativePath: args.glbRelativePath,
          views: args.views ?? 'iso',
          outputName: args.outputName,
          canvasId: args.canvasId ?? deps.state?.currentCanvasId,
        });
        trace.finish({
          model: 'sculta-3d',
          modelProvider: 'sculta',
          outcome: 'success',
          estimatedCostUsd: 0,
        });
        return {
          previewAsset: result.previewAsset,
          durationMs: result.durationMs,
        };
      } catch (error) {
        trace.finish({
          model: 'sculta-3d',
          modelProvider: 'sculta',
          outcome: deps.signal?.aborted ? 'cancelled' : 'failure',
          error,
          estimatedCostUsd: 0,
        });
        throw error;
      }
    },
  },
  {
    name: 'opentv_open_preview',
    title: `Open ${BRAND.displayName} Studio Preview`,
    description:
      `Focus or open an ${BRAND.displayName} Studio project canvas or view for external coding agents without a built-in split panel (e.g. Codex, Claude Code, OpenCode). If an ${BRAND.displayName} browser tab is already connected via SSE, navigates it in place; otherwise launches the default OS browser (unless openBrowser=false or running inside DeepSeek Harness, where opentv_dsh_open_panel should be used instead). Returns studioUrl when an external link is available.`,
    inputShape: {
      projectId: z.string().optional().describe(`${BRAND.displayName} project ID to preview on the infinite canvas.`),
      canvasId: z.string().optional().describe('Optional canvas ID within the project.'),
      view: z
        .enum(['canvas', 'projects', 'assets', 'plugins', 'featured', 'settings', 'home'])
        .optional()
        .describe(`Target ${BRAND.displayName} view when projectId is omitted (defaults to "home").`),
      openBrowser: z
        .boolean()
        .optional()
        .describe(`When no active ${BRAND.displayName} browser tab is connected, open the default OS browser (default: true).`),
    },
    handler: async (args, deps) => {
      const projectId = args.projectId?.trim() || undefined;
      const canvasId = args.canvasId?.trim() || undefined;
      const view = args.view ?? (projectId ? 'canvas' : 'home');
      const studioUrl = await buildStudioPreviewUrl(deps, {
        projectId,
        canvasId,
        view,
      });

      const activeClients = eventBus.subscriberCount;
      emitEvent({
        type: 'studio:open',
        projectId,
        canvasId,
        payload: { view, studioUrl },
      });

      let desktopIpcSent = false;
      if (process.env.OPENTV_DESKTOP_APP === '1' && typeof process.send === 'function') {
        try {
          process.send({
            type: 'opentv:focus-studio',
            studioUrl,
            ...(projectId ? { projectId } : {}),
            ...(canvasId ? { canvasId } : {}),
            view,
            activeClients,
          });
          desktopIpcSent = true;
        } catch {
          // Ignore IPC disconnect when sidecar is shutting down.
        }
      }

      const isDshHost = deps.dshPanel || process.env.OPENTV_HOST === 'dsh';
      const isHeadlessTest = Boolean(process.env.CI || process.env.NODE_TEST_CONTEXT);
      const shouldOpenOsBrowser =
        activeClients === 0 && !desktopIpcSent && args.openBrowser !== false && !isDshHost && !isHeadlessTest;

      let mode: 'in-place-sse' | 'desktop-focus' | 'os-browser' | 'url-only' = 'url-only';
      if (desktopIpcSent) {
        mode = 'desktop-focus';
      } else if (activeClients > 0) {
        mode = 'in-place-sse';
      } else if (shouldOpenOsBrowser && studioUrl && openExternalBrowserDetached(studioUrl)) {
        mode = 'os-browser';
      }

      return {
        ok: true,
        studioUrl,
        view,
        ...(projectId ? { projectId } : {}),
        ...(canvasId ? { canvasId } : {}),
        mode,
        activeClients,
        ...(isDshHost
          ? { hint: 'Running inside DeepSeek Harness: call opentv_dsh_open_panel to show the embedded right split panel.' }
          : {}),
      };
    },
  },
  {
    name: 'opentv_local_h3_status',
    title: 'Check or Start Local MiniMax H3 & Sculta Readiness',
    description:
      'Inspect local GPU/Apple Silicon hardware readiness, live MiniMax H3 background download/startup progress (running state, verified download progress and log tail), running endpoints, and Sculta 3D engine availability. Pass action="cancel" to stop setup or action="start" (with optional mirror="cn") to trigger resumable background setup/weight download.',
    inputShape: {
      refresh: z.boolean().optional(),
      action: z
        .enum(['status', 'start', 'cancel'])
        .optional()
        .describe('Default "status" (read-only). Pass "start" to launch resumable background MiniMax H3 setup/weight download.'),
      mirror: z
        .enum(['default', 'cn'])
        .optional()
        .describe('Mirror to use when action="start". "cn" prefers hf-mirror.com with Hugging Face fallback for FL2VA.'),
      engine: z
        .enum(['auto', 'freevideo', 'comfyui', 'h3c', 'h3-ncnn'])
        .optional()
        .describe('Local H3 engine override when action="start" (defaults to "auto").'),
    },
    handler: async (args, deps) => {
      const action = args.action;
      const cancelled = action === 'cancel' ? cancelLocalH3() : undefined;
      let startedResult: Awaited<ReturnType<typeof startLocalH3>> | undefined;
      if (action === 'start') {
        startedResult = startLocalH3(deps.providers, {
          mirror: args.mirror === 'cn' ? 'cn' : 'default',
          engine:
            args.engine === 'freevideo' || args.engine === 'comfyui' || args.engine === 'h3c' || args.engine === 'h3-ncnn'
              ? args.engine
              : 'auto',
        });
      }
      const [localH3, launch, sculta] = await Promise.all([
        runLocalH3Doctor(REPO_ROOT, { refresh: Boolean(args.refresh || action === 'start') }),
        getLocalH3LaunchStatus(),
        getScultaStatus(),
      ]);
      return {
        ...(cancelled !== undefined ? { cancelled } : {}),
        ...(startedResult ? { startResult: startedResult } : {}),
        localH3,
        launch,
        sculta,
      };
    },
  },
  {
    name: 'opentv_stage_update',
    title: 'Direct 3D Stage Node (Camera / Actors / Sculta Scene)',
    description:
      'Live-update a stage3d canvas node: switch or rebuild its Sculta 3D scene, place/move actor blocking pawns, and add or focus saved camera pins so the live 3D viewport on canvas glides immediately via SSE.',
    inputShape: {
      projectId: z.string().optional(),
      canvasId: z.string().optional(),
      nodeId: z.string().optional().describe('Existing stage3d node ID; if omitted, creates a new stage3d node on the canvas.'),
      label: z.string().optional(),
      glbRelativePath: z.string().optional(),
      presetId: z.string().optional(),
      lightingPreset: z.enum(['studio', 'cyber', 'golden']).optional(),
      activeCameraId: z.string().optional(),
      cameras: z
        .array(
          z.object({
            id: z.string(),
            label: z.string(),
            position: STAGE_VECTOR.describe('Three.js Y-up coordinates [x, height_y >= 0.4, depth_z]. Never use Z-up negative Y.'),
            target: STAGE_VECTOR.describe('Three.js Y-up look-at target [x, height_y, depth_z].'),
            fov: z.number().optional(),
          }),
        )
        .optional(),
      actors: z
        .array(
          z.object({
            id: z.string(),
            label: z.string(),
            color: z.string(),
            position: STAGE_VECTOR.describe('Three.js Y-up floor position [x, 0, depth_z].'),
            rotationY: z.number().optional(),
            height: z.number().optional(),
          }),
        )
        .optional(),
    },
    handler: async (args, deps) => {
      const projectId = args.projectId || deps.state?.currentProjectId;
      if (!projectId) {
        throw new Error('projectId is required (or open/create a project first).');
      }
      const canvasId = args.canvasId ?? deps.state?.currentCanvasId;
      const canvas = await deps.projectStore.getCanvas(projectId, canvasId);

      let glbRelativePath = args.glbRelativePath as string | undefined;
      if (!glbRelativePath && args.presetId) {
        const preset = SCULTA_PRESETS.find((p) => p.id === args.presetId);
        if (preset) {
          const built = await buildTrackedScultaAsset(deps, projectId, {
            name: preset.id,
            code: preset.code,
            unit: preset.unit ?? 'm',
            views: 'quad',
            canvasId: canvas.id,
          });
          glbRelativePath = built.glbAsset.relativePath;
        }
      }

      const defaultStage = {
        lightingPreset: 'studio' as const,
        showGrid: true,
        activeCameraId: 'cam-1',
        startCameraId: 'cam-1',
        endCameraId: 'cam-2',
        cameras: [
          { id: 'cam-1', label: 'Cam 1 全景', position: [3.8, 2.4, 4.2] as [number, number, number], target: [0, 1.0, 0] as [number, number, number], fov: 45 },
          { id: 'cam-2', label: 'Cam 2 过肩', position: [-1.8, 1.65, 2.2] as [number, number, number], target: [0.6, 1.25, -0.3] as [number, number, number], fov: 40 },
          { id: 'cam-3', label: 'Cam 3 低仰拍', position: [1.6, 0.55, 2.6] as [number, number, number], target: [0, 1.6, 0] as [number, number, number], fov: 42 },
          { id: 'cam-4', label: 'Cam 4 俯拍', position: [0.2, 5.2, 1.8] as [number, number, number], target: [0, 0.5, 0] as [number, number, number], fov: 48 },
        ],
        actors: [
          { id: 'actor-a', label: '主角 A', color: '#22d3ee', position: [-0.8, 0, 0.3] as [number, number, number], rotationY: 0.4, height: 1.72 },
          { id: 'actor-b', label: '角色 B', color: '#fb7185', position: [0.8, 0, -0.3] as [number, number, number], rotationY: -2.6, height: 1.70 },
        ],
      };

      let targetNode = args.nodeId
        ? canvas.nodes.find((n) => n.id === args.nodeId)
        : canvas.nodes.find((n) => n.type === 'stage3d');

      const prevStage = targetNode?.data.stage3d ?? defaultStage;
      // Guardrail: Sculta-Pipe uses Z-up (Blender convention: negative Y = front, positive Z = height),
      // while Three.js Stage3D uses Y-up (Y = height, Z = front). If an agent accidentally passes Z-up
      // camera/actor coordinates (position[1] < -0.2), auto-convert [x, y, z] -> [x, z, -y] so cameras
      // never end up underground looking up at the floor grid.
      const normalizedCameras = Array.isArray(args.cameras)
        ? (args.cameras as Array<{
            id: string;
            label: string;
            position: [number, number, number];
            target: [number, number, number];
            fov?: number;
          }>).map((cam) => {
            const [px, py, pz] = cam.position;
            const [tx, ty, tz] = cam.target;
            const looksZUp = py < -0.2 && pz >= 0;
            const normPos: [number, number, number] = looksZUp
              ? [px, Math.max(0.45, pz), -py]
              : [px, Math.max(0.45, py), pz];
            const normTarget: [number, number, number] = looksZUp
              ? [tx, Math.max(0, tz), -ty]
              : [tx, Math.max(0, ty), tz];
            return { ...cam, position: normPos, target: normTarget };
          })
        : undefined;
      const normalizedActors = Array.isArray(args.actors)
        ? (args.actors as Array<{
            id: string;
            label: string;
            color: string;
            position: [number, number, number];
            rotationY?: number;
            height?: number;
          }>).map((actor) => {
            const [ax, ay, az] = actor.position;
            const looksZUp = Math.abs(ay) > 0.05 && Math.abs(az) <= 0.05;
            const normPos: [number, number, number] = looksZUp ? [ax, 0, -ay] : [ax, Math.max(0, ay), az];
            return { ...actor, position: normPos };
          })
        : undefined;
      // Keep startCameraId / endCameraId / activeCameraId synchronized with replaced camera IDs
      const resolvedCameraIds = (normalizedCameras ?? prevStage.cameras ?? []).map((c: { id: string }) => c.id);
      const validCamId = (cid: string | undefined, fallbackIdx: number) =>
        cid && resolvedCameraIds.includes(cid) ? cid : resolvedCameraIds[fallbackIdx] ?? resolvedCameraIds[0];
      const nextStage = {
        ...prevStage,
        ...(glbRelativePath !== undefined ? { glbRelativePath } : {}),
        ...(args.presetId !== undefined ? { presetId: args.presetId } : {}),
        ...(args.lightingPreset !== undefined ? { lightingPreset: args.lightingPreset } : {}),
        ...(normalizedCameras !== undefined ? { cameras: normalizedCameras } : {}),
        ...(normalizedActors !== undefined ? { actors: normalizedActors } : {}),
        activeCameraId: validCamId(args.activeCameraId ?? prevStage.activeCameraId, 0),
        startCameraId: validCamId(prevStage.startCameraId, 0),
        endCameraId: validCamId(prevStage.endCameraId, Math.min(1, Math.max(0, resolvedCameraIds.length - 1))),
      };

      if (!targetNode) {
        deps.signal?.throwIfAborted();
        const added = await deps.projectStore.addNode(projectId, canvas.id, {
          type: 'stage3d',
          position: { x: 140, y: 120 },
          data: {
            label: args.label || '3D 虚拟片场',
            status: 'completed',
            stage3d: nextStage,
          },
        }, { expectedRevision: args.expectedRevision });
        emitEvent({
          type: 'canvas:updated',
          projectId,
          canvasId: added.canvas.id,
          payload: { canvas: added.canvas },
        });
        return { canvasRevision: added.canvas.revision, node: added.node, stage3d: nextStage, created: true };
      }

      deps.signal?.throwIfAborted();
      const updated = await deps.projectStore.updateNode(projectId, canvas.id, targetNode.id, {
        data: {
          ...(args.label ? { label: args.label } : {}),
          status: 'completed',
          stage3d: nextStage,
        },
      }, { expectedRevision: args.expectedRevision });
      emitEvent({
        type: 'canvas:updated',
        projectId,
        canvasId: updated.canvas.id,
        payload: { canvas: updated.canvas },
      });
      return { canvasRevision: updated.canvas.revision, node: updated.node, stage3d: nextStage, created: false };
    },
  },
  ...createAdaptMcpTools({ validateExternalMediaPath, videoExtensions: VIDEO_EXTENSIONS }),
  ...createInteractiveMcpTools(),
];

const TOOL_CATEGORY_BY_NAME: Record<string, McpToolCategory> = {
  opentv_doctor: 'project',
  opentv_account_login: 'project',
  opentv_account_status: 'project',
  opentv_list_projects: 'project',
  opentv_create_project: 'project',
  opentv_open_project: 'project',
  opentv_list_canvases: 'project',
  opentv_create_canvas: 'project',
  opentv_open_preview: 'project',
  opentv_adapt_analyze: 'asset',
  opentv_adapt_list_sources: 'project',
  opentv_adapt_get_source: 'project',
  opentv_adapt_draft_script: 'canvas',
  opentv_adapt_build_workflow: 'project',
  opentv_get_canvas: 'canvas',
  opentv_get_node: 'canvas',
  opentv_add_node: 'canvas',
  opentv_update_node: 'canvas',
  opentv_delete_node: 'canvas',
  opentv_connect_nodes: 'canvas',
  opentv_disconnect_nodes: 'canvas',
  opentv_batch_build_workflow: 'canvas',
  opentv_stage_update: 'canvas',
  opentv_list_assets: 'asset',
  opentv_import_asset: 'asset',
  opentv_extract_entities: 'asset',
  opentv_analyze_reference: 'asset',
  opentv_inspect_media: 'asset',
  opentv_build_3d_sculta: 'asset',
  opentv_render_3d_views: 'asset',
  opentv_run_node: 'execution',
  opentv_run_workflow: 'execution',
  opentv_get_job: 'execution',
  opentv_list_jobs: 'execution',
  opentv_cancel_job: 'execution',
  opentv_list_models: 'execution',
  opentv_local_h3_status: 'execution',
  opentv_stitch_video: 'export',
  opentv_export_project: 'export',
  opentv_list_templates: 'export',
  opentv_instantiate_template: 'export',
  ...INTERACTIVE_MCP_TOOL_CATEGORIES,
};

export interface McpToolCatalogEntry {
  name: string;
  title: string;
  description: string;
  category: McpToolCategory;
  readOnly: boolean;
  destructive: boolean;
  params: string[];
}

export interface McpResourceCatalogEntry {
  uri: string;
  name: string;
  title: string;
  description: string;
  mimeType: string;
}

export function listMcpToolCatalog(): McpToolCatalogEntry[] {
  return OPENTV_MCP_TOOLS.map((tool) => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    category: TOOL_CATEGORY_BY_NAME[tool.name] ?? 'canvas',
    readOnly: Boolean(tool.readOnlyHint),
    destructive: Boolean(tool.destructiveHint),
    params: Object.keys(tool.inputShape),
  }));
}

export function listMcpResourceCatalog(): McpResourceCatalogEntry[] {
  return OPENTV_MCP_RESOURCES.map((res) => ({
    uri: res.uri,
    name: res.name,
    title: res.title,
    description: res.description,
    mimeType: res.mimeType,
  }));
}

export async function listMcpResourceCatalogAsync(
  skillStore: SkillStore = getSkillStore(),
): Promise<McpResourceCatalogEntry[]> {
  const dynamicSkills: McpResourceCatalogEntry[] = [];
  const catalogUris = new Set<string>();
  try {
    const { skills: allSkills } = await skillStore.listCatalog();
    for (const skill of allSkills) {
      catalogUris.add(skill.resourceUri);
      if (!skill.enabled) continue;
      dynamicSkills.push({
        uri: skill.resourceUri,
        name: skill.id,
        title: `${skill.titleEn} (${skill.titleZh})`,
        description: `${skill.summaryEn} [${skill.executionBoundary}]`,
        mimeType: 'text/markdown',
      });
    }
  } catch {
    // Fall back to static skill definitions below when catalog cannot be read.
  }
  for (const res of OPENTV_MCP_RESOURCES) {
    if (catalogUris.has(res.uri)) continue;
    dynamicSkills.push({
      uri: res.uri,
      name: res.name,
      title: res.title,
      description: res.description,
      mimeType: res.mimeType,
    });
  }
  return dynamicSkills;
}

export async function readMcpResourceByUri(
  uri: string,
  deps: McpDeps,
): Promise<{ uri: string; mimeType: string; text: string } | null> {
  if (uri.startsWith('opentv://skills/')) {
    const slug = uri.slice('opentv://skills/'.length).trim();
    if (!slug) return null;
    const store = deps.skillStore ?? getSkillStore();
    const { skills: allSkills } = await store.listCatalog();
    const matched = allSkills.find((s) => s.resourceSlug === slug || s.id === slug);
    if (matched) {
      if (!matched.enabled) return null;
      const { bytes } = await store.readSkillFileBytes(matched.id, 'SKILL.md');
      return {
        uri: matched.resourceUri,
        mimeType: 'text/markdown',
        text: bytes.toString('utf8'),
      };
    }
  }
  const staticResource = OPENTV_MCP_RESOURCE_MAP.get(uri);
  if (!staticResource) return null;
  return {
    uri: staticResource.uri,
    mimeType: staticResource.mimeType,
    text: await staticResource.read(deps),
  };
}

export const OPENTV_MCP_TOOL_MAP = new Map<string, McpToolDefinition>(
  OPENTV_MCP_TOOLS.map((tool) => [tool.name, tool]),
);

export const OPENTV_MCP_RESOURCE_MAP = new Map<string, McpResourceDefinition>(
  OPENTV_MCP_RESOURCES.map((res) => [res.uri, res]),
);

const readTurnResult: McpToolDefinition = {
  name: 'opentv_read_tool_result',
  title: 'Read a partial result',
  description: 'Read a page by callId and offset from readMore. Does not repeat the original tool.',
  inputShape: { callId: z.string().min(1), offset: z.number().int().nonnegative().optional() },
  readOnlyHint: true,
  handler: async (args, deps) => {
    if (!deps.turn) throw new Error('No active Studio turn.');
    const page = deps.turn.progress.readPage(args);
    if (page.error) throw new Error(String(page.error));
    return page;
  },
};

export function listMcpToolSchemas(scoped = false): Array<{
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}> {
  const tools = scoped ? [...OPENTV_MCP_TOOLS, readTurnResult] : OPENTV_MCP_TOOLS;
  return tools.map((tool) => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: toJsonSchemaCompat(z.object(tool.inputShape)),
    annotations: {
      ...(tool.readOnlyHint !== undefined ? { readOnlyHint: tool.readOnlyHint } : {}),
      ...(tool.destructiveHint !== undefined
        ? { destructiveHint: tool.destructiveHint }
        : {}),
    },
  }));
}

export async function callOpenTvMcpTool(
  name: string,
  rawArgs: unknown,
  deps: McpDeps,
): Promise<McpToolResultPayload> {
  return withProjectAccess(deps, () => invokeMcpTool(name, rawArgs, deps));
}

async function invokeMcpTool(name: string, rawArgs: unknown, deps: McpDeps): Promise<McpToolResultPayload> {
  const startedAt = Date.now();
  const transport = deps.transport ?? 'stdio';
  const tool = deps.turn && name === readTurnResult.name ? readTurnResult : OPENTV_MCP_TOOL_MAP.get(name);
  let workId = deps.turn?.binding.projectId ?? deps.projectScope?.id;
  const report = (outcome: 'success' | 'failure', error?: unknown) => {
    if (deps.skipToolCallTracking) return;
    deps.tracker?.trackToolCallFinished({
      toolName: tool?.name ?? 'unknown', transport, clientApp: deps.clientApp,
      workId, chatId: deps.turn?.chatId, turnId: deps.turn?.turnId,
      durationMs: Date.now() - startedAt, outcome, error, ctx: deps.trackingContext,
    });
  };
  if (!tool) {
    deps.onFailure?.('Invalid tool');
    report('failure', 'Unknown MCP tool');
    return {
      isError: true,
      content: [{ type: 'text', text: `Unknown MCP tool: ${name}` }],
    };
  }
  try {
    const schema = z.object(tool.inputShape);
    const parsed = schema.parse(
      rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {},
    );
    deps.signal?.throwIfAborted();
    // Restricted clients cannot select server filesystem paths for reads or writes.
    if (hasProjectRestrictions(deps)) {
      if (parsed.sourcePath || parsed.filePath) throw new Error('Use a project asset instead of a local file path.');
      if (parsed.outputPath) throw new Error('Omit outputPath to export to the managed project location.');
    }
    const { turn } = deps;
    // Outside Studio, the last active tab is not a turn binding. A single canvas is unambiguous.
    const projectId = parsed.projectId || deps.state?.currentProjectId;
    // Only these tools use the selected project when no ID is supplied.
    const usesCurrent = name === 'opentv_build_3d_sculta' || name === 'opentv_render_3d_views' || name === 'opentv_stage_update';
    const target = usesCurrent ? projectId : parsed.projectId;
    if (tool.inputShape.projectId && !parsed.rootDir && typeof target === 'string') workId ??= target;
    if (!turn && canvasWrites.has(name.slice('opentv_'.length)) && !parsed.canvasId && projectId) {
      const project = await deps.projectStore.getProject(String(projectId));
      if (project.canvases.length !== 1) throw new Error('Specify canvasId before changing a project with multiple canvases.');
      parsed.canvasId = project.canvases[0].id;
    }
    const run = () => tool.handler(turn ? {
      ...parsed, projectId: turn.binding.projectId, canvasId: turn.binding.canvasId,
      expectedRevision: turn.binding.revision,
    } : parsed, deps);
    const output = turn
      ? await turn.invoke(deps.projectStore, name.slice('opentv_'.length), parsed, run, id => deps.executor.getJob(id))
      : await run();
    const result = turn && tool !== readTurnResult ? turn.progress.onToolResult(name, output, randomUUID()) : output;
    const project = output.project as { id?: string } | undefined;
    workId ??= project?.id;
    report('success');
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      structuredContent: result,
    };
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const message = needsLogin(error)
      ? accountHint(deps)
      : redactSecrets(rawMessage) + (error instanceof MissingProviderCredentialsError ? ' ' + accountHint(deps) : '');
    deps.onFailure?.(error);
    deps.turn?.progress.recordToolFailure(name, message);
    report('failure', error);
    if (error instanceof NodeValidationError) {
      const payload = {
        error: message,
        code: 'node_validation_error',
        ...(error.code ? { reason: error.code } : {}),
      };
      return {
        isError: true,
        content: [{ type: 'text', text: message }],
        structuredContent: payload,
      };
    }
    if (error instanceof CanvasRevisionConflictError) {
      const payload = {
        error: message,
        code: error.code,
        expectedRevision: error.expectedRevision,
        currentRevision: error.currentRevision,
        hint: 'Re-read the canvas with opentv_get_canvas to obtain the latest canvasRevision before retrying.',
      };
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    }
    return {
      isError: true,
      content: [{ type: 'text', text: message }],
      structuredContent: { error: message },
    };
  }
}

export function createOpenTvMcpServer(deps: McpDeps, beforeTool?: () => Promise<void>): McpServer {
  deps.state ??= {};
  const server = new McpServer(
    mcpServerInfo(),
    {
      capabilities: {
        tools: {},
        resources: {},
      },
      instructions: OPENTV_MCP_INSTRUCTIONS,
    },
  );

  for (const tool of OPENTV_MCP_TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputShape,
        annotations: {
          ...(tool.readOnlyHint !== undefined ? { readOnlyHint: tool.readOnlyHint } : {}),
          ...(tool.destructiveHint !== undefined
            ? { destructiveHint: tool.destructiveHint }
            : {}),
        },
      },
      async (args) => {
        await beforeTool?.();
        const res = await callOpenTvMcpTool(tool.name, args, {
          ...deps, clientApp: mcpClientApp(server.server.getClientVersion()?.name),
        });
        return res;
      },
    );
  }

  const skillStore = deps.skillStore ?? getSkillStore();
  server.registerResource(
    'opentv-skills',
    new ResourceTemplate('opentv://skills/{slug}', {
      list: async () => {
        const all = await listMcpResourceCatalogAsync(skillStore);
        return {
          resources: all
            .filter((r) => r.uri.startsWith('opentv://skills/'))
            .map((r) => ({
              uri: r.uri,
              name: r.name,
              title: r.title,
              description: r.description,
              mimeType: r.mimeType,
            })),
        };
      },
    }),
    {
      title: `${BRAND.displayName} Skill Playbooks`,
      description: `Dynamic ${BRAND.displayName} skill playbooks (SKILL.md) enabled in the Skill Marketplace.`,
      mimeType: 'text/markdown',
    },
    async (uri) => {
      const resolved = await readMcpResourceByUri(uri.toString(), { ...deps, skillStore });
      if (!resolved) {
        throw new Error(`Resource not found or disabled: ${uri.toString()}`);
      }
      return {
        contents: [
          {
            uri: resolved.uri,
            mimeType: resolved.mimeType,
            text: resolved.text,
          },
        ],
      };
    },
  );

  for (const res of OPENTV_MCP_RESOURCES) {
    if (res.uri.startsWith('opentv://skills/')) continue;
    server.registerResource(
      res.name,
      res.uri,
      {
        title: res.title,
        description: res.description,
        mimeType: res.mimeType,
      },
      async () => ({
        contents: [
          {
            uri: res.uri,
            mimeType: res.mimeType,
            text: await res.read(deps),
          },
        ],
      }),
    );
  }

  return server;
}
