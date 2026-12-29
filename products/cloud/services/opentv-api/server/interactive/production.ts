import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildAssetUrl, isSafeRelativeAssetPath, localAssetLocation } from '../../../../packages/opentv-shared/asset-urls.ts';
import {
  applyMediaSwap, fixOutOfBoundsEvents, getIncomingParentNodeIds, getStoryNodeProductionStage, getTopologicalStoryNodeOrder,
} from '../../../../packages/opentv-shared/interactive-engine.ts';
import {
  STORY_STYLE_PRESETS, type InteractiveStoryDocument, type StoryBatchGenerateRequest, type StoryBatchGenerateResult,
  type StoryCanvasLinkRequest, type StoryCanvasLinkResult, type StoryCanvasSyncRequest, type StoryCanvasSyncResult,
  type StoryNode, type StoryNodeGenerateRequest, type StoryNodeGenerateResult,
} from '../../../../packages/opentv-shared/interactive-types.ts';
import { sanitizeProviderErrorMessage } from '../../../../packages/opentv-shared/provider-errors.ts';
import type { CanvasNodeData, ProjectMetadata } from '../../../../packages/opentv-shared/types.ts';
import { classifyDiagnosticError } from '../diagnostics.ts';
import { extractVideoPosterFrame, probeMedia, resolveMediaBinaries } from '../media/ffmpeg.ts';
import { validateProviderMediaInput } from '../media/validate-media.ts';
import { inferAssetKindFromFilename, type ProjectStore } from '../projects/store.ts';
import { MissingProviderCredentialsError } from '../providers/errors.ts';
import type { ImageGenerationRequest, MediaGenerationResult, VideoGenerationRequest } from '../providers/store.ts';

export interface InteractiveMediaProviders {
  generateImage(req: ImageGenerationRequest): Promise<MediaGenerationResult>;
  generateVideo(req: VideoGenerationRequest): Promise<MediaGenerationResult>;
}

interface StoryContext {
  store: ProjectStore;
  projectId: string;
  story: InteractiveStoryDocument;
  signal?: AbortSignal;
}
type GenerationContext = StoryContext & { providers: InteractiveMediaProviders };

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

function findNode(story: InteractiveStoryDocument, id: string) {
  return story.nodes.find(node => node.id === id) ?? fail(404, `Story node not found: ${id}`);
}

function safeStem(id: string) {
  return /^[a-zA-Z0-9_-]{1,80}$/.test(id) ? id : createHash('sha256').update(id).digest('hex').slice(0, 24);
}

function castFor(story: InteractiveStoryDocument, node: StoryNode) {
  return [...new Set(node.characterIds)].flatMap(id => story.cast?.find(member => member.id === id) ?? []);
}

export function composeNodeGenerationPrompt(story: InteractiveStoryDocument, node: StoryNode, promptOverride?: string): string {
  const preset = STORY_STYLE_PRESETS.find(item => item.id === story.production?.stylePreset);
  const styles = new Set([story.production?.stylePrompt?.trim(), preset?.prompt]);
  const cast = castFor(story, node).map(member => [member.name, member.description?.trim()].filter(Boolean).join(' — '));
  const dialogue = node.dialogue?.trim();
  const shot = promptOverride?.trim() || node.visualPrompt?.trim() || node.summary?.trim() || dialogue || node.title;
  const cue = dialogue && !shot.includes(dialogue) ? `Match the expression and movement to the emotion in “${dialogue.slice(0, 100)}”.` : '';
  return [...styles, ...cast, shot, cue].filter(Boolean).join('\n');
}

const run = promisify(execFile);
const videoFormats = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi';

async function nonempty(file: string) {
  const info = await stat(file).catch(() => {
    // fail-open: An inaccessible optional reference is treated as absent.
    return undefined;
  });
  return info?.isFile() && info.size > 0;
}

async function localAsset(ctx: StoryContext, file?: string, kind?: 'image' | 'video') {
  if (!file?.startsWith('assets/') || !isSafeRelativeAssetPath(file)) return;
  if (kind && inferAssetKindFromFilename(file) !== kind) return;
  const absolute = await ctx.store.resolveAssetAbsolutePath(ctx.projectId, file).catch(() => {
    // fail-open: Skip unavailable references and continue without them.
    return undefined;
  });
  if (absolute && await nonempty(absolute)) return absolute;
}

async function durationSec(file: string, signal?: AbortSignal) {
  const info = await probeMedia(file, signal, videoFormats).catch(() => {
    // fail-open: Use the requested duration when media probing is unavailable.
    return undefined;
  });
  signal?.throwIfAborted();
  return info?.durationSec || 0;
}

export async function extractVideoLastFrame(videoPath: string, outputPath: string, signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted();
  const { ffmpeg } = await resolveMediaBinaries();
  if (!ffmpeg) return false;
  async function extract(seek: string, time: number) {
    try {
      await run(ffmpeg!, [
        '-v', 'error', '-nostdin', '-y', '-threads', '1', '-abort_on', 'empty_output',
        '-protocol_whitelist', 'file', '-format_whitelist', videoFormats,
        seek, String(time), '-i', videoPath, '-map', '0:v:0', '-frames:v', '1', '-q:v', '2', '-update', '1', outputPath,
      ], { signal, timeout: 10_000, maxBuffer: 2 * 1024 * 1024 });
      return await nonempty(outputPath);
    } catch {
      signal?.throwIfAborted();
      return false;
    }
  }
  if (await extract('-sseof', -0.15)) return true;
  const duration = await durationSec(videoPath, signal);
  return await extract('-ss', Math.max(0, duration - 0.1)) || extractVideoPosterFrame(videoPath, outputPath, signal);
}

async function parentFrame(ctx: StoryContext, node: StoryNode, parentNodeId?: string) {
  const ids = parentNodeId ? [parentNodeId] : getIncomingParentNodeIds(ctx.story, node.id);
  for (const id of ids) {
    const { media } = findNode(ctx.story, id);
    if (media.kind !== 'video' && media.kind !== 'image' && media.kind !== 'storyboard') continue;
    const file = await localAsset(ctx, media.assetPath, media.kind === 'video' ? 'video' : 'image');
    if (!file) continue;
    if (media.kind !== 'video') return { id, frame: file };
    const directory = await mkdtemp(path.join(tmpdir(), 'opentv-continuity-'));
    try {
      const output = path.join(directory, 'last.jpg');
      if (await extractVideoLastFrame(file, output, ctx.signal)) return { id, frame: await readFile(output) };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

// ProjectStore scans unindexed images too. Hidden posters stay out of the asset picker.
async function videoPoster(ctx: StoryContext, node: StoryNode, videoPath: string, assetPath: string) {
  const { store, story, projectId, signal } = ctx;
  const digest = createHash('sha256').update(assetPath).digest('hex').slice(0, 12);
  const relative = `assets/interactive/${safeStem(story.id)}/.${safeStem(node.id)}-${digest}-poster.jpg`;
  if (!isSafeRelativeAssetPath(relative)) fail(400, 'Invalid poster path.');
  const output = await store.resolveAssetAbsolutePath(projectId, relative);
  const directory = path.dirname(output);
  for (const dir of [path.dirname(directory), directory]) {
    await mkdir(dir).catch(error => { if (error.code !== 'EEXIST') throw error; });
    if (!(await lstat(dir)).isDirectory()) fail(400, 'Unsafe poster directory.');
  }
  const temp = path.join(directory, `.${randomUUID()}.jpg`);
  try {
    if (!await extractVideoPosterFrame(videoPath, temp, signal)) return;
    await rename(temp, output);
    return relative;
  } finally {
    await rm(temp, { force: true });
  }
}

interface Output {
  kind: 'video' | 'image';
  assetPath: string;
  url?: string;
  durationSec?: number;
  modelId?: string;
  providerId?: string;
  usedParentLastFrame?: boolean;
}

async function bindOutput(ctx: StoryContext, node: StoryNode, output: Output) {
  const { projectId, store, signal } = ctx;
  const { kind, assetPath, modelId, providerId, usedParentLastFrame } = output;
  const { sourceCanvasId, sourceCanvasNodeId, sourceShotId, audioPath, audioUrl } = node.media;
  let durationMs = node.media.durationMs;
  let posterPath: string | undefined = assetPath;
  if (kind === 'video') {
    const file = await store.resolveAssetAbsolutePath(projectId, assetPath);
    const duration = await durationSec(file, signal) || output.durationSec || 5;
    durationMs = Math.max(1, Math.round(duration * 1000));
    posterPath = await videoPoster(ctx, node, file, assetPath);
  }
  const swapped = applyMediaSwap(ctx.story, node.id, {
    kind, assetPath, url: output.url ?? buildAssetUrl(projectId, assetPath), durationMs,
    posterPath, posterUrl: posterPath ? buildAssetUrl(projectId, posterPath) : undefined,
    sourceCanvasId, sourceCanvasNodeId, sourceShotId, audioPath, audioUrl,
  });
  const story = kind === 'video' ? fixOutOfBoundsEvents(swapped.story, node.id).story : swapped.story;
  findNode(story, node.id).generation = {
    stage: kind === 'image' ? 'storyboard' : 'video', lastModelId: modelId, lastProviderId: providerId,
    usedParentLastFrame, updatedAt: new Date().toISOString(),
  };
  if (node.id === story.startNodeId && !story.coverAssetPath && posterPath) story.coverAssetPath = posterPath;
  return { story, report: swapped.report, posterPath };
}

export async function generateInteractiveNodeMedia(
  opts: GenerationContext & { request: StoryNodeGenerateRequest },
): Promise<Omit<StoryNodeGenerateResult, 'validation'>> {
  const { story, projectId, request, providers, store, signal } = opts;
  const { target, nodeId, parentNodeId } = request;
  const node = findNode(story, nodeId);
  signal?.throwIfAborted();
  const prompt = composeNodeGenerationPrompt(story, node, request.prompt);
  const common = { prompt, aspectRatio: story.aspectRatio, providerId: request.providerId, signal };
  const current = target === 'video' && node.media.kind === 'image'
    ? await localAsset(opts, node.media.assetPath, 'image') : undefined;
  if (request.inheritParentLastFrame && parentNodeId) findNode(story, parentNodeId);
  const parent = request.inheritParentLastFrame && !current ? await parentFrame(opts, node, parentNodeId) : undefined;
  const duration = request.durationSec ?? story.production?.defaultDurationSec ?? 5;
  let result: MediaGenerationResult;
  if (target === 'image') {
    const paths = new Set<string>();
    if (request.useCastReferences !== false) {
      for (const member of castFor(story, node)) {
        const file = await localAsset(opts, member.referenceAssetPath, 'image');
        if (file && file !== parent?.frame) paths.add(file);
      }
    }
    signal?.throwIfAborted();
    result = await providers.generateImage({
      ...common, model: request.model || story.production?.imageModel,
      referenceImages: parent ? [parent.frame] : undefined, consistencyImagePaths: [...paths],
    });
  } else {
    const image = current ?? parent?.frame;
    signal?.throwIfAborted();
    result = await providers.generateVideo({
      ...common, model: request.model || story.production?.videoModel, duration,
      generateAudio: request.generateAudio ?? story.production?.generateAudio,
      image, mode: image ? 'image-to-video' : 'text-to-video',
    });
  }
  const { modelId, providerId, estimatedCostUsd } = result;
  const output = result.outputs[0];
  if (!output?.buffer.length) throw new Error(`Provider returned no ${target} output.`);
  await validateProviderMediaInput(output.buffer, target, { signal });
  const mimeType = output.mimeType || (target === 'video' ? 'video/mp4' : 'image/jpeg');
  const ext = target === 'video'
    ? (mimeType.includes('webm') ? 'webm' : mimeType.includes('quicktime') ? 'mov' : 'mp4')
    : (mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg');
  const filename = `interactive-${safeStem(nodeId)}-${target === 'video' ? 'clip.' + ext : 'keyframe.' + ext}`;
  const saved = await store.saveAssetBuffer(projectId, {
    filename, buffer: output.buffer, kind: target, category: target, mimeType, prompt, model: modelId, source: 'generated', signal,
  });
  const usedParentLastFrame = Boolean(parent);
  const swap = await bindOutput(opts, node, {
    kind: target, assetPath: saved.relativePath, url: saved.url, durationSec: duration, modelId, providerId, usedParentLastFrame,
  });
  if (request.prompt?.trim()) findNode(swap.story, nodeId).visualPrompt = request.prompt.trim();
  return { ...swap, nodeId, target, assetPath: saved.relativePath, modelId, providerId, estimatedCostUsd,
    usedParentLastFrame, parentNodeId: parent?.id };
}

function fatalProviderError(error: unknown) {
  const detail = error as { status?: number; statusCode?: number; code?: string; name?: string } | null;
  if (error instanceof MissingProviderCredentialsError || detail?.name === 'ModelUnavailableError') return true;
  const status = detail?.status ?? detail?.statusCode ?? Number(detail?.code);
  if (Number.isFinite(status)) return status >= 400 && status < 500;
  if (['auth_expired', 'invalid_api_key', 'unauthorized', 'forbidden'].includes(detail?.code ?? '')) return true;
  // Legacy providers can return an ordinary Error without a structured HTTP status.
  const { httpStatus, category } = classifyDiagnosticError(error);
  return category === 'auth_required' || category === 'permission_denied'
    || (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500);
}

export async function batchGenerateStoryMedia(opts: GenerationContext & {
  request: StoryBatchGenerateRequest;
  onNodePersisted?: (story: InteractiveStoryDocument, nodeId: string) => Promise<void>;
}): Promise<Omit<StoryBatchGenerateResult, 'validation'>> {
  const { request, signal } = opts;
  const { target, nodeIds, onlyMissing, ...settings } = request;
  const selected = nodeIds && new Set(nodeIds);
  const batch: Omit<StoryBatchGenerateResult, 'validation'> = {
    story: opts.story, target, generatedNodeIds: [], skippedNodeIds: [], failedNodes: [], totalEstimatedCostUsd: 0,
  };
  for (const nodeId of getTopologicalStoryNodeOrder(opts.story)) {
    signal?.throwIfAborted();
    if (selected && !selected.has(nodeId)) continue;
    const stage = getStoryNodeProductionStage(findNode(batch.story, nodeId));
    if (onlyMissing !== false && (target === 'image' ? stage !== 'draft' : stage === 'video')) {
      batch.skippedNodeIds.push(nodeId);
      continue;
    }
    try {
      const result = await generateInteractiveNodeMedia({ ...opts, story: batch.story, request: { ...settings, target, nodeId } });
      batch.story = result.story;
      batch.totalEstimatedCostUsd += result.estimatedCostUsd;
      batch.generatedNodeIds.push(nodeId);
    } catch (error) {
      signal?.throwIfAborted();
      const message = error instanceof Error ? error.message : String(error);
      batch.failedNodes.push({ nodeId, message: sanitizeProviderErrorMessage(message) });
      if (fatalProviderError(error)) break;
      continue;
    }
    // Persistence errors must stop dispatch before we spend more on an unsaved story.
    await opts.onNodePersisted?.(batch.story, nodeId);
  }
  return batch;
}

export function readStoryCanvas(store: ProjectStore, project: ProjectMetadata, canvasId?: string) {
  const id = canvasId ?? project.activeCanvasId ?? project.canvases[0]?.id;
  if (!project.canvases.some(ref => ref.id === id)) return;
  return store.readCanvas(project, id);
}

async function readCanvas(ctx: StoryContext, canvasId?: string) {
  return readStoryCanvas(ctx.store, await ctx.store.getProject(ctx.projectId), canvasId);
}

export async function linkStoryNodeToCanvas(
  opts: StoryContext & { request: StoryCanvasLinkRequest },
): Promise<Omit<StoryCanvasLinkResult, 'validation'>> {
  const { request, story, store, projectId } = opts;
  const { nodeId, nodeType = 'video' } = request;
  const node = findNode(story, nodeId);
  const { sourceCanvasNodeId, sourceCanvasId, assetPath, kind } = node.media;
  if (sourceCanvasNodeId) {
    const linked = await readCanvas(opts, sourceCanvasId);
    if (linked?.nodes.some(item => item.id === sourceCanvasNodeId)) {
      return { story, nodeId, canvasId: linked.id, canvasNodeId: sourceCanvasNodeId, created: false };
    }
  }
  let canvas;
  let sourceCanvasValid = false;
  if (request.canvasId) {
    canvas = await readCanvas(opts, request.canvasId) ?? fail(404, 'Canvas not found.');
    sourceCanvasValid = Boolean(story.sourceCanvasId && (story.sourceCanvasId === canvas.id || await readCanvas(opts, story.sourceCanvasId)));
  } else {
    const preferred = story.sourceCanvasId ? await readCanvas(opts, story.sourceCanvasId) : undefined;
    sourceCanvasValid = Boolean(preferred);
    canvas = preferred ?? await readCanvas(opts, undefined) ?? fail(404, 'Canvas not found.');
  }
  const data: Partial<CanvasNodeData> = {
    label: `[${story.title}] ${node.code} ${node.title}`, prompt: composeNodeGenerationPrompt(story, node),
    dialogueText: node.dialogue, aspectRatio: story.aspectRatio, durationSec: Math.max(1, Math.round(node.media.durationMs / 1000)),
  };
  if ((kind === 'image' || kind === 'storyboard') && assetPath && await localAsset(opts, assetPath, 'image')) {
    const { rootDir } = await store.getProject(projectId);
    const asset = (await store.readAssetIndex(rootDir))[assetPath];
    data.inputAssets = [{
      id: asset?.id ?? `asset-${safeStem(assetPath)}`, relativePath: assetPath, url: buildAssetUrl(projectId, assetPath),
      kind: 'image', role: nodeType === 'video' ? 'first_frame' : 'reference',
      name: asset?.name ?? path.basename(assetPath), createdAt: asset?.createdAt ?? story.createdAt,
    }];
  }
  const { node: added } = await store.addNode(projectId, canvas.id, { type: nodeType, data });
  const media = { ...node.media, sourceCanvasId: canvas.id, sourceCanvasNodeId: added.id };
  const updated = { ...story, sourceCanvasId: sourceCanvasValid ? story.sourceCanvasId : canvas.id,
    nodes: story.nodes.map(item => item.id === nodeId ? { ...item, media } : item) };
  return { story: updated, nodeId, canvasId: canvas.id, canvasNodeId: added.id, created: true };
}

async function canvasOutput(ctx: StoryContext, data: CanvasNodeData): Promise<Output | undefined> {
  const take = data.takeHistory?.[data.activeTakeIndex ?? -1];
  const outputs = [...(data.outputAssets ?? []), ...(take?.outputAssets ?? [])];
  const rendered = data.editorTimeline?.lastRenderedAssetPath;
  const metadata = { modelId: take?.modelId ?? data.model, providerId: take?.providerId ?? data.providerId };
  for (const kind of ['video', 'image'] as const) {
    for (const ref of outputs) {
      if (ref.kind !== kind) continue;
      const { relativePath, sourceProjectId } = localAssetLocation(ref);
      if (sourceProjectId && sourceProjectId !== ctx.projectId) continue;
      if (await localAsset(ctx, relativePath, kind)) {
        return { ...metadata, assetPath: relativePath, kind, durationSec: ref.durationSec ?? data.durationSec };
      }
    }
    if (kind === 'video' && rendered && await localAsset(ctx, rendered, kind)) {
      return { ...metadata, assetPath: rendered, kind, durationSec: data.durationSec };
    }
  }
}

export async function syncStoryNodeFromCanvas(
  opts: StoryContext & { request: StoryCanvasSyncRequest },
): Promise<Omit<StoryCanvasSyncResult, 'validation'>> {
  const { story, request: { nodeId } } = opts;
  const node = findNode(story, nodeId);
  const canvasNodeId = node.media.sourceCanvasNodeId;
  if (!canvasNodeId) fail(400, 'Story node has no linked canvas node.');
  const canvas = await readCanvas(opts, node.media.sourceCanvasId) ?? fail(404, 'Linked canvas not found.');
  const source = canvas.nodes.find(item => item.id === canvasNodeId) ?? fail(404, 'Linked canvas node not found.');
  const link = { nodeId, canvasNodeId, canvasId: canvas.id };
  const output = await canvasOutput(opts, source.data);
  if (!output) return { ...link, story, synced: false, reason: 'no_output_yet' };
  const swap = await bindOutput(opts, node, output);
  return { ...link, story: swap.story, report: swap.report, synced: true, mediaKind: output.kind };
}
