import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { projectArchiveExtension } from '../../../../packages/opentv-shared/asset-drop.ts';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AspectRatio, CanvasNode } from '../../../../packages/opentv-shared/types.ts';
import { previewToolResult } from './turn-progress.ts';
import { storedAsset } from '../projects/asset-paths.ts';
import { createLocalPathRedactor } from '../projects/archive.ts';
import {
  callOpenTvMcpTool,
  listMcpToolSchemas,
  resolveDefaultDimensions,
  type McpDeps,
  type McpToolResultPayload,
} from '../mcp/tools.ts';
import type { OpenTvAgentTool, OpenTvToolResult } from './pi-contract.ts';

const executionOrExport = new Set([
  'opentv_run_node', 'opentv_run_workflow', 'opentv_cancel_job', 'opentv_stitch_video',
  'opentv_extract_entities', 'opentv_export_project', 'opentv_build_3d_sculta', 'opentv_render_3d_views',
  'opentv_interactive_export',
]);

// Confirmation is static per tool. A batch may replace the entire graph.
const confirmTools = new Set([
  'opentv_run_node', 'opentv_run_workflow', 'opentv_cancel_job', 'opentv_stitch_video',
  'opentv_export_project', 'opentv_extract_entities', 'opentv_batch_build_workflow',
  'opentv_build_3d_sculta', 'opentv_render_3d_views', 'opentv_stage_update',
]);

const canvasWrites = new Set([
  'opentv_create_canvas', 'opentv_add_node', 'opentv_update_node', 'opentv_delete_node',
  'opentv_connect_nodes', 'opentv_disconnect_nodes', 'opentv_batch_build_workflow',
  'opentv_run_node', 'opentv_run_workflow', 'opentv_instantiate_template', 'opentv_stage_update',
]);

type Args = Record<string, unknown>;
const writeTails = new Map<string, Promise<void>>();

export function serializeWrite(projectId: string, run: () => Promise<OpenTvToolResult>) {
  const result = (writeTails.get(projectId) ?? Promise.resolve()).then(run);
  const tail = result.then(cleanup, cleanup);
  writeTails.set(projectId, tail);
  function cleanup() {
    if (writeTails.get(projectId) === tail) writeTails.delete(projectId);
  }
  return result;
}

function failure(text: string): OpenTvToolResult {
  return { isError: true, content: [{ type: 'text', text }] };
}

// Stop waiting immediately, but keep the actual write in the queue until it settles.
async function waitForResult(result: Promise<OpenTvToolResult>, signal?: AbortSignal) {
  if (!signal) return result;
  const aborted = Promise.withResolvers<OpenTvToolResult>();
  const cancel = () => aborted.resolve(failure('Tool call aborted.'));
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    return await Promise.race([result, aborted.promise]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

// Account handoff URLs belong to the external MCP client, never to model context.
const workspaceTools = new Set([
  'opentv_create_project', 'opentv_list_projects', 'opentv_open_project', 'opentv_open_preview',
  'opentv_account_login', 'opentv_account_status',
  // External ingestion, shared source history and project creation belong to
  // the workspace client. Embedded tools stay within the session project.
  'opentv_analyze_reference', 'opentv_adapt_analyze', 'opentv_adapt_list_sources',
  'opentv_adapt_get_source', 'opentv_adapt_draft_script', 'opentv_adapt_build_workflow',
]);
const projectDescriptions: Record<string, string> = {
  opentv_local_h3_status: 'Inspect local MiniMax H3 and Sculta readiness (status only).',
  opentv_export_project: 'Save a new ZIP archive in this project’s exports folder.',
  opentv_import_asset: 'Attach an existing project asset by assetRelativePath or create a media node for it.',
  opentv_inspect_media: 'Probe an existing project asset by relativePath or a node’s outputs by nodeId.',
  opentv_instantiate_template: 'Create a new canvas in the current project from a template.',
  opentv_list_jobs: 'List recent and active jobs in this project, optionally filtered by status.',
};

// Zod emits draft-07 tuples and empty record schemas. Chat completions expects
// a single items schema. The only tuples here are homogeneous XYZ coordinates.
function compatibleSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compatibleSchema);
  if (!value || typeof value !== 'object') return value;
  const result: Args = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === '$schema') continue;
    if (key === 'type' && Array.isArray(child)) {
      result.anyOf = child.map(type => ({ type }));
    } else if (key === 'items' && Array.isArray(child)) {
      result.items = compatibleSchema(child[0]);
      result.minItems = result.maxItems = child.length;
    } else if (key === 'additionalProperties' && child && typeof child === 'object' && !Object.keys(child).length) {
      // Omitting this keyword allows arbitrary JSON values in a record.
      continue;
    } else {
      result[key] = compatibleSchema(child);
    }
  }
  return result;
}

function parametersFor(name: string, schema: Args) {
  const properties = { ...schema.properties as Args };
  if (name === 'opentv_local_h3_status') {
    delete properties.action;
    delete properties.mirror;
    delete properties.engine;
  }
  delete properties.projectId;
  delete properties.outputPath;
  delete properties.filePath;
  delete properties.sourcePath;
  const required = (schema.required as string[] | undefined)?.filter(key =>
    key !== 'projectId' && !(name === 'opentv_stitch_video' && key === 'clipPaths')) ?? [];
  if (name === 'opentv_import_asset') {
    delete properties.filename;
    required.push('assetRelativePath');
  }
  if (name === 'opentv_stitch_video') {
    properties.aspectRatio = { type: 'string', enum: ['9:16', '16:9', '1:1', '4:3', '3:4'] };
    const audio = properties.audioPaths as Args;
    properties.audioPaths = { ...audio, items: { anyOf: [audio.items, { type: 'string', minLength: 1 }] } };
  }
  return compatibleSchema({ ...schema, properties, required }) as Args;
}

export async function canonicalProjectRoot(projectDir: string) {
  if ((await lstat(projectDir)).isSymbolicLink()) throw new Error('Linked project roots are not permitted.');
  return realpath(projectDir);
}

export async function canvasScriptPath(projectDir: string, relative: string) {
  if (!/^assets\/scripts\/[^/]+\.(txt|md|json|srt)$/i.test(relative)) throw Error('Use assets/scripts/');
  const root = await canonicalProjectRoot(projectDir);
  await checkProjectPath(root, relative);
  return path.resolve(root, relative);
}

// Check each component so a linked ancestor or dangling symlink cannot
// redirect a later read or write. The project root is already canonical.
export async function checkProjectPath(root: string, relative: string) {
  const segments = relative.split('/');
  if (segments.some(part => !part || part === '.' || part === '..' || /[\\:\x00]/.test(part))) {
    throw new Error('Invalid project path.');
  }
  let current = root;
  for (const segment of segments) {
    current = path.join(current, segment);
    const info = await lstat(current).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!info) return;
    if (info.isSymbolicLink()) throw new Error('Symbolic links are not permitted in project paths.');
  }
  if (path.relative(root, await realpath(current)) !== path.normalize(relative)) {
    throw new Error('Path is outside the project.');
  }
}

async function validateProjectFiles(root: string, name: string, args: Args, buildsScene: boolean) {
  await checkProjectPath(root, 'assets');
  const input = args.assetRelativePath ?? args.relativePath ?? args.glbRelativePath;
  if (typeof input === 'string' && input) {
    if (!input.startsWith('assets/')) throw new Error('Expected a project asset path.');
    await checkProjectPath(root, input);
  }
  if (name === 'opentv_export_project') {
    for (const file of ['canvases', 'sessions', 'assets-index.json', 'exports']) await checkProjectPath(root, file);
  }
  if (name === 'opentv_stitch_video') {
    await checkProjectPath(root, 'assets/videos');
    if (typeof args.outputFilename === 'string' && args.outputFilename) {
      const file = args.outputFilename.trim();
      if (!file || /[\\/:\x00-\x1f]/.test(file)) throw new Error('Invalid video filename.');
      const video = 'assets/videos/' + (/\.mp4$/i.test(file) ? file : file + '.mp4');
      await checkProjectPath(root, video);
      await checkProjectPath(root, video.replace(/\.mp4$/i, '.srt'));
    }
  }
  if (name === 'opentv_build_3d_sculta' || name === 'opentv_render_3d_views' || buildsScene) {
    for (const dir of ['scripts', 'images', '3d']) await checkProjectPath(root, 'assets/' + dir);
  }
}

async function writeArchive(root: string, filename: string, buffer: Buffer, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const directory = path.join(root, 'exports');
  await mkdir(directory).catch(error => {
    if (error.code !== 'EEXIST') throw error;
  });
  await checkProjectPath(root, 'exports');
  const stem = filename.slice(0, filename.length - (projectArchiveExtension(filename)?.length ?? 0)).replace(/[^\p{L}\p{N}_-]/gu, '-').slice(0, 48);
  const file = `${stem || 'project'}-${randomUUID()}${BRAND.internal.primaryArchiveExt}`;
  await writeFile(path.join(directory, file), buffer, { flag: 'wx', signal });
  return 'exports/' + file;
}

async function prepareStitch(args: Args, deps: McpDeps, projectId: string) {
  const autoClips = args.clipPaths === undefined || (Array.isArray(args.clipPaths) && !args.clipPaths.length);
  if (autoClips || args.audioPaths === undefined) {
    const assets = await deps.projectStore.listProjectAssets(projectId);
    if (autoClips) {
      const clips = assets.filter(a => a.kind === 'video' && a.category !== 'final');
      if (!clips.length) throw new Error('No video clips found in project to stitch.');
      args.clipPaths = clips.map(a => a.relativePath);
    }
    args.audioPaths ??= assets.filter(a => a.kind === 'audio').map(a => a.relativePath);
  }
  if (Array.isArray(args.audioPaths)) {
    args.audioPaths = args.audioPaths.map(track =>
      typeof track === 'string' ? { path: track, role: 'voiceover' } : track);
  }
  if (args.aspectRatio) {
    const dimensions = resolveDefaultDimensions(args.aspectRatio as AspectRatio);
    args.width ??= dimensions.width;
    args.height ??= dimensions.height;
  }
}

const secretField = /(?:token|secret|password|authorization|(?:api|runtime|control)[_-]?key|cookie|credential)$/i;

export async function resultSanitizer(projectRoot: string) {
  const redactPath = await createLocalPathRedactor(projectRoot);
  const secrets = Object.entries(process.env)
    .filter(([key, value]) => secretField.test(key) && value && value.length >= 4)
    .map(([, value]) => value!);
  return (text: string, key = '') => {
    for (const secret of secrets) text = text.replaceAll(secret, '[redacted]');
    const clean = text
      .replace(/\bsk-[\w.-]+/gi, '[redacted]')
      .replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer [redacted]')
      .replace(/(?<![\w-])([\w-]*(?:token|secret|password|authorization|(?:api|runtime|control)[_-]?key|cookie|credential)["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;}]+)/gi, '$1[redacted]');
    return redactPath(clean, /(?:path|dir|file|url|cwd|root|home)$/i.test(key));
  };
}

const maxText = 24_000;
const maxPreview = 2 * 1024 * 1024;

async function toResult(
  name: string,
  payload: McpToolResultPayload,
  deps: McpDeps,
  projectId: string,
  sanitize: Awaited<ReturnType<typeof resultSanitizer>>,
): Promise<OpenTvToolResult> {
  const data = payload.structuredContent ?? {};
  let text = payload.isError && data.code !== 'node_validation_error'
    ? sanitize(payload.content.map(part => part.text).join('\n'))
    : JSON.stringify(data, (key, value) => {
        // Tool previews live in session history, shared across both API mounts.
        if (value && typeof value === 'object' && typeof value.relativePath === 'string' &&
            typeof value.url === 'string' && value.url.startsWith('/')) return storedAsset(value, projectId);
        if (typeof value !== 'boolean' && secretField.test(key)) return '[redacted]';
        return typeof value === 'string' ? sanitize(value, key) : value;
      });
  // Without a bound turn there is no paging layer. Keep oversized tool
  // responses valid JSON and only summarize content after redaction.
  if (!payload.isError && text.length > maxText) {
    text = JSON.stringify({ ...previewToolResult(name, JSON.parse(text), text.length), truncated: true });
  }
  const result: OpenTvToolResult = {
    content: [{ type: 'text', text: text.length > maxText
      ? text.slice(0, maxText) + '\n[Result truncated. Request a smaller selection or a single node.]'
      : text }],
  };
  if (payload.isError) return { ...result, isError: true };
  if (canvasWrites.has(name) || (name === 'opentv_import_asset' && data.node)
    || (name === 'opentv_extract_entities' && Array.isArray(data.createdNodes) && data.createdNodes.length)) {
    result.canvasChanged = true;
  }

  await appendPreview(result, data, deps, projectId);
  return result;
}

async function appendPreview(result: OpenTvToolResult, data: Args, deps: McpDeps, projectId: string) {
  // MCP sends asset metadata, never inline images. Only read a direct project
  // output, never a URL, arbitrary local path or the entire asset catalog.
  const outputs = (data.node as CanvasNode | undefined)?.data?.outputAssets;
  const asset = data.previewAsset ?? data.asset ?? (Array.isArray(outputs) && outputs.find(a => a?.kind === 'image'));
  if (!asset || typeof asset !== 'object' || !('relativePath' in asset) || typeof asset.relativePath !== 'string') return;
  const ext = /\.(png|jpe?g|webp|gif)$/i.exec(asset.relativePath)?.[1]?.toLowerCase();
  if (!ext) return;
  try {
    const file = await deps.projectStore.resolveAssetAbsolutePath(projectId, asset.relativePath);
    const info = await stat(file);
    if (!info.isFile() || info.size > maxPreview) {
      result.content.push({ type: 'text', text: '[Image preview omitted: exceeds 2 MiB or is not a regular file.]' });
      return;
    }
    const bytes = await readFile(file, { signal: deps.signal });
    const mimeType = 'image/' + (ext === 'jpg' ? 'jpeg' : ext);
    result.content.push({ type: 'image', data: bytes.toString('base64'), mimeType });
  } catch {
    result.content.push({ type: 'text', text: '[Image preview unavailable.]' });
  }
}

export function createOpenTvAgentTools(deps: McpDeps): OpenTvAgentTool[] {
  return listMcpToolSchemas(Boolean(deps.turn)).filter(tool => !workspaceTools.has(tool.name)).map((tool): OpenTvAgentTool => {
    const { name, description, inputSchema, annotations } = tool;
    // Archive export writes a file despite its MCP read-only hint.
    const readOnly = name === 'opentv_local_h3_status' ||
      (annotations?.readOnlyHint === true && name !== 'opentv_export_project');
    const parameters = parametersFor(name, inputSchema);
    const allowed = new Set(Object.keys(parameters.properties as Args));
    return {
      name,
      description: projectDescriptions[name] ?? description,
      parameters,
      readOnly,
      needsConfirm: annotations?.destructiveHint === true || confirmTools.has(name),
      async execute(raw, ctx) {
        const { projectId, mode, signal } = ctx;
        const args: Args = { projectId };
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          for (const [key, value] of Object.entries(raw)) {
            if (allowed.has(key)) args[key] = value;
          }
        }
        // The external MCP tool can start an installer. The embedded adapter can only inspect it.
        if (name === 'opentv_local_h3_status') args.action = 'status';
        const buildsScene = name === 'opentv_stage_update' && Boolean(args.presetId) && !args.glbRelativePath;
        if ((mode === 'plan' && !readOnly) || (mode === 'canvas-only' && (executionOrExport.has(name) || buildsScene))) {
          return failure(`Tool ${name} is disabled in ${mode} mode.`);
        }
        const run = async () => {
          signal?.throwIfAborted();
          const projectRoot = await deps.projectStore.resolveProjectRoot(projectId);
          const root = await canonicalProjectRoot(projectRoot);
          const sanitize = await resultSanitizer(projectRoot);
          try {
            const canvasId = args.canvasId ?? ctx.canvasId;
            if (canvasId !== undefined && typeof canvasId !== 'string') return failure('Invalid canvas ID.');
            if (args.canvasId !== undefined) {
              const canvases = await deps.projectStore.listCanvases(projectId);
              if (!canvases.some(c => c.id === canvasId)) {
                return failure('Canvas not found in this project.');
              }
            }
            // A guarded handler supplies its own binding and must distinguish omitted targets.
            if (!deps.turn) args.canvasId = canvasId;
            const local: McpDeps = {
              ...deps, signal,
              projectScope: { id: projectId, writeArchive: (file, data) => writeArchive(root, file, data, signal) },
              state: { currentProjectId: projectId, currentCanvasId: canvasId },
            };
            if ((name === 'opentv_get_job' || name === 'opentv_cancel_job') && typeof args.jobId === 'string') {
              const job = deps.executor.getJob(args.jobId);
              if (job && job.projectId !== projectId) return failure('Job not found in this project.');
            }
            if (name === 'opentv_import_asset' && !args.assetRelativePath) {
              return failure('请把文件拖进对话，或在本轮点名要导入的完整文件路径。Use a project assetRelativePath.');
            }
            if (name === 'opentv_inspect_media' && !args.relativePath && !args.nodeId) {
              return failure('Provide a project relativePath or nodeId.');
            }
            await validateProjectFiles(root, name, args, buildsScene);
            if (name === 'opentv_stitch_video') await prepareStitch(args, local, projectId);
            if (name === 'opentv_extract_entities') args.createMaterialPresets ??= false;
            const before = name === 'opentv_delete_node' && ctx.rememberDeletion
              ? await deps.projectStore.getCanvas(projectId, canvasId) : undefined;
            if (before) args.expectedRevision ??= before.revision;
            signal?.throwIfAborted();
            const payload = await callOpenTvMcpTool(name, args, local);
            signal?.throwIfAborted();
            if (before && !payload.isError) ctx.rememberDeletion?.(before, String(args.nodeId));
            if (!payload.isError) ctx.recordResult?.(name, payload.structuredContent);
            return await toResult(name, payload, local, projectId, sanitize);
          } catch (error) {
            return failure(signal?.aborted ? 'Tool call aborted.' : sanitize(String(error)));
          }
        };
        if (signal?.aborted) return failure('Tool call aborted.');
        // Cancellation must reach the job that may currently hold the project write lock.
        const lock = !readOnly && name !== 'opentv_export_project' && name !== 'opentv_cancel_job';
        try {
          return await waitForResult(lock ? serializeWrite(projectId, run) : run(), signal);
        } catch {
          return failure(signal?.aborted ? 'Tool call aborted.' : 'Cannot open the session project.');
        }
      },
    };
  });
}
