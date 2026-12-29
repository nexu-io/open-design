import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import lockfile from 'proper-lockfile';
import { z } from 'zod';
import { buildAssetUrl, isSafeRelativeAssetPath, localAssetLocation } from '../../../../packages/opentv-shared/asset-urls.ts';
import { workflowTemplateToInteractiveMeta } from '../../../../packages/opentv-shared/interactive-cms.ts';
import {
  applyMediaSwap, autoLayoutStoryNodes, fixOutOfBoundsEvents, parseScriptToStory, revertMediaSwap,
} from '../../../../packages/opentv-shared/interactive-engine.ts';
import { createBlankStory, createStoryFromTemplate, getLocalizedInteractiveTemplates, INTERACTIVE_TEMPLATES } from '../../../../packages/opentv-shared/interactive-templates.ts';
import {
  INTERACTIVE_SCHEMA_VERSION, type InteractiveStoryDocument, type InteractiveStorySummary,
  type InteractiveTemplateMeta, type SimulationRequest, type StoryBatchGenerateResult,
  type StoryCanvasLinkResult, type StoryCanvasSyncResult, type StoryMediaSnapshot, type StoryNode,
  type StoryNodeGenerateResult, type StoryVideoRenderResult,
} from '../../../../packages/opentv-shared/interactive-types.ts';
import { simulateInteractiveStory, validateInteractiveStory } from '../../../../packages/opentv-shared/interactive-validator.ts';
import type { CanvasDocument, CanvasNode, ScriptShot } from '../../../../packages/opentv-shared/types.ts';
import { classifyDiagnosticError } from '../diagnostics.ts';
import { isCanonicalProjectId, type ProjectStore, readJsonFile, writeJsonAtomic } from '../projects/store.ts';
import type { TemplateStore } from '../projects/templates.ts';
import { instantiateInteractiveTemplateBundle } from './cms-bundles.ts';
import { importExternalStoryManifest } from './importers.ts';
import {
  batchGenerateStoryMedia, generateInteractiveNodeMedia, linkStoryNodeToCanvas, readStoryCanvas, syncStoryNodeFromCanvas,
  type InteractiveMediaProviders,
} from './production.ts';
import { synthesizeStoryVideos } from './video-synth.ts';

export const projectIdSchema = z.string().refine(isCanonicalProjectId);
export const storyIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{3,80}$/);
const aspectRatio = z.enum(['16:9', '9:16']);
const id = z.string().min(1).max(256).refine(value => !['__proto__', 'constructor', 'prototype'].includes(value));
const text = z.string().optional();
const title = z.string().trim().min(1).max(256).optional();
const value = z.union([z.number(), z.boolean()]);
const target = z.string().nullable();
const condition = z.object({
  mode: z.enum(['all', 'any']),
  clauses: z.array(z.object({ variableId: id, op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte']), value })),
}).optional();
const effects = z.array(z.object({
  variableId: id, op: z.enum(['set', 'add', 'sub', 'toggle']), value: value.optional(),
})).optional();
export const mediaSchema = z.object({
  kind: z.enum(['storyboard', 'video', 'image', 'placeholder']),
  assetPath: text, url: text, posterPath: text, posterUrl: text, audioPath: text, audioUrl: text,
  sourceCanvasNodeId: text, sourceCanvasId: text, sourceShotId: text,
  durationMs: z.number().positive(), trimStartMs: z.number().nonnegative().optional(),
  trimEndMs: z.number().nonnegative().optional(), placeholderConfirmed: z.boolean().optional(),
});
const branchModeSchema = z.enum(['drama_buttons', 'character_walk', 'prop_drag', 'scene_hotspots']);
const branchInteractionSchema = z.object({
  mode: branchModeSchema,
  promptText: text,
  actor: z.object({
    name: z.string(),
    avatarStyle: z.enum(['umbrella_traveler', 'cyber_agent', 'palace_empress', 'custom']).optional(),
    accentColor: text,
    startX: z.number(),
    startY: z.number(),
    speedPctPerSec: z.number().positive().optional(),
  }).optional(),
  zones: z.array(z.object({
    choiceId: id,
    xPct: z.number(),
    yPct: z.number(),
    radiusPct: z.number().optional(),
    icon: z.enum(['door', 'person', 'key', 'cup', 'weapon', 'signal', 'flag']).optional(),
    hint: text,
  })).optional(),
  dropTarget: z.object({
    xPct: z.number(),
    yPct: z.number(),
    label: text,
  }).optional(),
  confirmDwellMs: z.number().nonnegative().optional(),
  allowButtonFallback: z.boolean().optional(),
}).optional();
const castMemberSchema = z.object({
  id, name: z.string(), description: text, referenceAssetPath: text, referenceUrl: text,
});
const productionSchema = z.object({
  stylePreset: text, stylePrompt: text, imageModel: text, videoModel: text,
  defaultDurationSec: z.number().positive().max(60).optional(), generateAudio: z.boolean().optional(),
}).optional();
const generationMetaSchema = z.object({
  stage: z.enum(['draft', 'storyboard', 'video']),
  lastModelId: text, lastProviderId: text, usedParentLastFrame: z.boolean().optional(),
  updatedAt: z.string(),
}).optional();
const nodeSchema = z.object({
  id, code: z.string(), title: z.string(), role: z.enum(['main', 'branch', 'converge', 'ending']),
  summary: text, visualPrompt: text, speaker: text, dialogue: text, characterIds: z.array(z.string()).optional(),
  subtitles: z.array(z.object({
    id, startMs: z.number(), endMs: z.number(), speaker: text, text: z.string(),
  })).optional(),
  position: z.object({ x: z.number(), y: z.number() }),
  media: mediaSchema.extend({ previousMedia: mediaSchema.optional() }),
  generation: generationMetaSchema,
  nextNodeId: target.optional(),
  choices: z.array(z.object({
    id, label: z.string(), targetNodeId: target, condition, effects, lockedHint: text,
    lockedMode: z.enum(['disabled', 'hidden']).optional(), feedbackText: text, hotkey: text,
  })),
  choiceTrigger: z.object({
    mode: z.enum(['at_end', 'at_time']), triggerAtMs: z.number().optional(),
    countdownMs: z.number().nonnegative().optional(), timeoutChoiceId: text,
    timeoutTargetNodeId: target.optional(), pauseOnPrompt: z.boolean().optional(),
  }).optional(),
  branchInteraction: branchInteractionSchema,
  events: z.array(z.object({
    id, kind: z.enum(['variable_adjust', 'condition_route', 'hotspot', 'qte']),
    triggerAtMs: z.number(), endAtMs: z.number().optional(), pauseClip: z.boolean().optional(), label: text, effects,
    branches: z.array(z.object({
      id, label: text, condition, targetNodeId: target, effects, isFallback: z.boolean().optional(),
    })).optional(),
    hotspot: z.object({
      xPct: z.number(), yPct: z.number(), widthPct: z.number(), heightPct: z.number(),
      label: z.string(), targetNodeId: target.optional(), effects, feedbackText: text,
    }).optional(),
    qte: z.object({
      prompt: z.string(), key: z.string(), requiredTaps: z.number().int().positive(), windowMs: z.number().positive(),
      successTargetNodeId: target, failTargetNodeId: target, successEffects: effects, failEffects: effects,
      maxRetries: z.number().int().nonnegative().optional(),
    }).optional(),
  })),
  ending: z.object({
    id, title: z.string(), kind: z.enum(['good', 'bad', 'true', 'hidden', 'neutral']), summary: text,
  }).optional(),
}).refine(node => new Set(node.choices.map(choice => choice.id)).size === node.choices.length, 'Duplicate choice ID.');
export const storySchema = z.object({
  schemaVersion: z.number(), storyVersion: z.number().int().positive(), id: storyIdSchema, projectId: z.string(),
  sourceCanvasId: text, title: z.string(), description: text, aspectRatio, defaultBranchMode: branchModeSchema.optional(),
  coverAssetPath: text, coverUrl: text,
  startNodeId: z.string(), variables: z.array(z.object({
    id, name: z.string(), type: z.enum(['number', 'boolean']), initialValue: value,
    min: z.number().optional(), max: z.number().optional(), showInHud: z.boolean().optional(),
    hudLabel: text, description: text,
  })), cast: z.array(castMemberSchema).optional(), production: productionSchema,
  nodes: z.array(nodeSchema), sourceKind: z.enum(['template', 'canvas', 'script', 'blank', 'import']).optional(),
  templateId: text, revision: text, createdAt: z.string(), updatedAt: z.string(),
}).refine(story => new Set(story.nodes.map(node => node.id)).size === story.nodes.length);
export const createSchema = z.object({
  mode: z.enum(['template', 'blank', 'script']), templateId: id.optional(), title,
  aspectRatio: aspectRatio.optional(), scriptText: z.string().trim().min(1).optional(), sourceCanvasId: id.optional(),
  renderVideos: z.boolean().optional(),
});
export const importSchema = z.object({ canvasId: id.optional(), title, aspectRatio: aspectRatio.optional() });
export const importManifestSchema = z.object({
  manifest: z.unknown(),
  title,
  previewDurationCapMs: z.number().int().positive().max(3_600_000).optional(),
});
export const renderVideosSchema = z.object({
  nodeIds: z.array(id).min(1).optional(),
  force: z.boolean().optional(),
});
export const generateNodeSchema = z.object({
  nodeId: id,
  target: z.enum(['image', 'video']),
  prompt: text,
  model: text,
  providerId: text,
  durationSec: z.number().positive().max(60).optional(),
  generateAudio: z.boolean().optional(),
  inheritParentLastFrame: z.boolean().optional(),
  parentNodeId: id.optional(),
  useCastReferences: z.boolean().optional(),
});
export const batchGenerateSchema = z.object({
  target: z.enum(['image', 'video']),
  nodeIds: z.array(id).min(1).optional(),
  onlyMissing: z.boolean().optional(),
  model: text,
  providerId: text,
  durationSec: z.number().positive().max(60).optional(),
  generateAudio: z.boolean().optional(),
  inheritParentLastFrame: z.boolean().optional(),
  useCastReferences: z.boolean().optional(),
});
export const canvasLinkSchema = z.object({
  nodeId: id,
  canvasId: id.optional(),
  nodeType: z.enum(['image', 'video']).optional(),
});
export const canvasSyncSchema = z.object({
  nodeId: id,
});
const maxStatesBudget = z.number().int().positive().max(100000).optional();
export const validationSchema = z.object({ strictMedia: z.boolean().optional(), maxStatesBudget });
export const simulationSchema = z.object({
  startNodeId: id.optional(), initialVariables: z.record(id, value).optional(),
  steps: z.array(z.object({
    type: z.enum(['choose', 'timeout', 'clip_end', 'hotspot_click', 'qte_result']),
    choiceId: text, eventId: text, success: z.boolean().optional(), atMs: z.number().optional(),
  })).optional(), enumerateAll: z.boolean().optional(), maxStatesBudget,
});
export const exportSchema = z.object({ format: z.enum(['html', 'zip']), allowPlaceholders: z.boolean().optional() });

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function fail(status: 400 | 404 | 422 | 503, message: string): never {
  throw Object.assign(new Error(message), { status });
}

// ProjectStore still throws a plain Error for unknown or inaccessible projects.
// Limit legacy classification to project lookups so a missing model is not a missing project.
function projectLookupFailed(error: unknown): never {
  if (error instanceof Error && classifyDiagnosticError(error).category === 'not_found') {
    throw Object.assign(error, { status: 404 });
  }
  throw error;
}

export async function interactiveDirectory(root: string, create: boolean, exporting = false) {
  let directory = root;
  for (const part of exporting ? ['exports', 'interactive'] : ['interactive']) {
    directory = path.join(directory, part);
    if (create) await mkdir(directory).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
    if (!(await lstat(directory)).isDirectory()) fail(400, 'Unsafe interactive directory.');
  }
  return directory;
}

function hydrate(story: InteractiveStoryDocument) {
  const url = (file?: string, current?: string) => file ? buildAssetUrl(story.projectId, file) : current;
  story.coverUrl = url(story.coverAssetPath, story.coverUrl);
  for (const member of story.cast ?? []) {
    member.referenceUrl = url(member.referenceAssetPath, member.referenceUrl);
  }
  for (const node of story.nodes) {
    for (const media of [node.media, node.media.previousMedia]) {
      if (!media) continue;
      media.url = url(media.assetPath, media.url);
      media.posterUrl = url(media.posterPath, media.posterUrl);
      media.audioUrl = url(media.audioPath, media.audioUrl);
    }
  }
  return story;
}

function storyboard(title: string, description: string) {
  const escape = (raw: string) => raw.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540">
    <rect width="960" height="540" fill="#132033"/><circle cx="750" cy="180" r="114" fill="#2d485d"/>
    <path d="M0 440L290 230L540 390L740 280L960 465V540H0" fill="#1a3549"/>
    <g text-anchor="middle" font-family="sans-serif" fill="#fff">
    <text x="480" y="245" font-size="36">${escape(title.slice(0, 23))}</text>
    <text x="480" y="300" font-size="22">${escape(description.slice(0, 38))}</text></g></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function orderedSources(canvas: CanvasDocument) {
  const nodes = [...canvas.nodes].sort((left, right) =>
    left.position.x - right.position.x || left.position.y - right.position.y);
  const remaining = new Map(nodes.map(node => [node.id, node]));
  const parents = new Map(nodes.map(node => [node.id, new Set<string>()]));
  for (const edge of canvas.edges) parents.get(edge.target)?.add(edge.source);
  const result: CanvasNode[] = [];
  while (remaining.size) {
    const next = nodes.find(node => remaining.has(node.id) && ![...parents.get(node.id)!].some(key => remaining.has(key)))
      ?? remaining.values().next().value!;
    remaining.delete(next.id);
    result.push(next);
  }
  return result;
}

async function canvasNodes(store: ProjectStore, canvas: CanvasDocument) {
  const byId = new Map(canvas.nodes.map(node => [node.id, node]));
  const nodes: StoryNode[] = [];
  const available = new Map<string, boolean>();
  async function exists(file: string) {
    if (!available.has(file)) {
      const usable = await store.resolveAssetAbsolutePath(canvas.projectId, file)
        .then(absolute => stat(absolute)).then(info => info.isFile() && info.size > 0).catch(() => {
          // fail-open: Try the next canvas asset when this candidate is unreadable.
          return false;
        });
      available.set(file, usable);
    }
    return available.get(file);
  }
  async function asset(source: CanvasNode | undefined, kind: 'video' | 'image' | 'audio') {
    if (!source) return;
    const data = source.data;
    const outputs = data.outputAssets ?? data.takeHistory?.[data.activeTakeIndex ?? -1]?.outputAssets;
    const rendered = data.editorTimeline?.lastRenderedAssetPath;
    if (kind === 'video' && !outputs?.length && rendered && isSafeRelativeAssetPath(rendered) && await exists(rendered)) {
      return { file: rendered };
    }
    const ref = (outputs?.length ? outputs : data.inputAssets)?.find(item => item.kind === kind);
    if (ref) {
      const local = localAssetLocation(ref);
      if (local.sourceProjectId && local.sourceProjectId !== canvas.projectId) return;
      if (local.relativePath && await exists(local.relativePath)) return { file: local.relativePath, duration: ref.durationSec };
      if (ref.url?.startsWith('data:')) return { file: ref.url };
    }
  }
  async function add(source: CanvasNode, shot?: ScriptShot) {
    const { data } = source;
    const linked = (key?: string) => key ? byId.get(key) : source;
    const video = await asset(linked(shot?.videoNodeId), 'video');
    const image = await asset(linked(shot?.imageNodeId), 'image');
    const audio = await asset(linked(shot?.audioNodeId), 'audio');
    const visual = video ?? image;
    const title = shot?.title || data.label;
    const summary = shot?.visualPrompt || shot?.scene || data.prompt || data.outputText;
    const dialogue = shot?.dialogue || data.dialogueText;
    const duration = video?.duration || shot?.durationSec || audio?.duration || data.durationSec || 5;
    const durationMs = Math.max(1, Math.round(duration * 1000));
    const lines = shot?.lines ?? data.editorTimeline?.subtitles;
    nodes.push({
      id: `scene-${nodes.length + 1}`, code: String(nodes.length + 1).padStart(2, '0'),
      title, summary, dialogue, speaker: data.speakerName, role: 'main', position: { ...source.position },
      choices: [], events: [],
      subtitles: lines?.map((line, index) => ({
        id: `line-${index}`, text: line.text, speaker: 'speakerName' in line ? line.speakerName : undefined,
        startMs: Math.max(0, Math.round(line.startSec * 1000)), endMs: Math.min(durationMs, Math.round(line.endSec * 1000)),
      })).filter(line => line.endMs > line.startMs),
      media: {
        sourceCanvasNodeId: source.id, sourceCanvasId: canvas.id, sourceShotId: shot?.id, durationMs,
        kind: video ? 'video' : image ? 'image' : 'storyboard', assetPath: visual?.file,
        posterPath: video ? image?.file : undefined, audioPath: audio?.file,
        url: visual ? undefined : storyboard(title, summary || dialogue || ''),
      },
    });
  }
  for (const source of orderedSources(canvas)) {
    if (source.type === 'script' && source.data.scriptShots?.length) {
      for (const shot of [...source.data.scriptShots].sort((left, right) => left.index - right.index)) await add(source, shot);
    } else if (['script', 'image', 'video', 'editor', 'audio'].includes(source.type)) await add(source);
  }
  if (!nodes.length) fail(422, 'Canvas contains no playable nodes.');
  for (const [index, node] of nodes.entries()) node.nextNodeId = nodes[index + 1]?.id ?? null;
  const last = nodes[nodes.length - 1];
  last.role = 'ending';
  last.ending = { id: 'ending-1', title: last.title, kind: 'neutral' };
  return autoLayoutStoryNodes(nodes, nodes[0].id);
}

export class InteractiveStoryService {
  private readonly store: ProjectStore;
  private readonly providers?: InteractiveMediaProviders;
  private readonly templateStore?: TemplateStore;
  private readonly queues = new Map<string, Promise<void>>();

  constructor(store: ProjectStore, providers?: InteractiveMediaProviders, templateStore?: TemplateStore) {
    this.store = store;
    this.providers = providers;
    this.templateStore = templateStore;
  }

  async listTemplatesWithStatus(opts: { locale?: string; refresh?: boolean } = {}): Promise<{
    templates: InteractiveTemplateMeta[];
    syncError: string | null;
  }> {
    if (!this.templateStore) {
      return { templates: getLocalizedInteractiveTemplates(opts.locale), syncError: null };
    }
    const { templates: cmsCards, syncError } = await this.templateStore
      .listInteractiveTemplatesWithStatus({ locale: opts.locale, refresh: opts.refresh })
      .catch((error) => {
        // fail-open: fall back to bundled built-in interactive templates if CMS lookup fails.
        return {
          templates: [],
          syncError: error instanceof Error ? error.message : String(error),
        };
      });
    const merged: InteractiveTemplateMeta[] = [];
    const seen = new Set<string>();
    for (const card of cmsCards) {
      const meta = workflowTemplateToInteractiveMeta(card, opts.locale);
      if (seen.has(meta.id)) continue;
      seen.add(meta.id);
      merged.push(meta);
    }
    for (const builtin of getLocalizedInteractiveTemplates(opts.locale)) {
      if (seen.has(builtin.id)) continue;
      seen.add(builtin.id);
      merged.push(builtin);
    }
    return { templates: merged, syncError };
  }

  async listTemplates(opts: { locale?: string; refresh?: boolean } = {}): Promise<InteractiveTemplateMeta[]> {
    const { templates } = await this.listTemplatesWithStatus(opts);
    return templates;
  }

  private async file(projectId: string, storyId: string, create = false) {
    storyIdSchema.parse(storyId);
    const root = await this.store.resolveProjectRoot(projectIdSchema.parse(projectId)).catch(projectLookupFailed);
    return path.join(await interactiveDirectory(root, create), `${storyId}.json`);
  }

  private async read(projectId: string, storyId: string) {
    const file = await this.file(projectId, storyId);
    if (!(await lstat(file)).isFile()) fail(400, 'Unsafe story file.');
    const story = storySchema.parse(await readJsonFile(file));
    return hydrate({ ...story, id: storyId, projectId });
  }

  private async locked<Result>(projectId: string, storyId: string, run: (file: string) => Promise<Result>): Promise<Result> {
    const queueKey = `${projectId}:${storyId}`;
    const prior = this.queues.get(queueKey) ?? Promise.resolve();
    let releaseQueue!: () => void;
    const current = new Promise<void>(resolve => { releaseQueue = resolve; });
    // Only the release signal is queued. Errors from run() go to its caller.
    this.queues.set(queueKey, current);
    await prior;
    try {
      const file = await this.file(projectId, storyId, true);
      let compromised = false;
      const release = await lockfile.lock(file, {
        realpath: false,
        retries: { retries: 8, minTimeout: 25, maxTimeout: 300, randomize: true },
        onCompromised: () => { compromised = true; },
      });
      try {
        return await run(file);
      } finally {
        if (!compromised) {
          await release().catch(() => undefined);
        }
      }
    } finally {
      releaseQueue();
      if (this.queues.get(queueKey) === current) this.queues.delete(queueKey);
    }
  }

  private async write(file: string, projectId: string, input: InteractiveStoryDocument) {
    const story = hydrate(storySchema.parse({
      ...input, projectId, schemaVersion: INTERACTIVE_SCHEMA_VERSION,
      revision: randomUUID(), updatedAt: new Date().toISOString(),
    }));
    const validation = validateInteractiveStory(story);
    this.store.onWrite?.(projectId);
    await writeJsonAtomic(file, story);
    return { story, validation };
  }

  async listProjectStories(projectId: string): Promise<InteractiveStorySummary[]> {
    const project = await this.store.getProject(projectIdSchema.parse(projectId)).catch(projectLookupFailed);
    const directory = await interactiveDirectory(project.rootDir, false).catch(error => {
      if (!missing(error)) throw error;
    });
    if (!directory) return [];
    const summaries: InteractiveStorySummary[] = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const storyId = entry.name.slice(0, -5);
      if (!storyIdSchema.safeParse(storyId).success) continue;
      const story = await this.read(projectId, storyId).catch(error => {
        if (!missing(error) && !(error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
      });
      if (!story) continue;
      const report = validateInteractiveStory(story, { strictMedia: true });
      const { title, description, aspectRatio, sourceCanvasId, sourceKind, templateId, storyVersion, updatedAt, createdAt } = story;
      summaries.push({
        id: storyId, projectId, projectName: project.name, title, description, aspectRatio, sourceCanvasId,
        sourceKind, templateId, storyVersion, updatedAt, createdAt,
        coverUrl: story.coverUrl ?? story.nodes[0]?.media.posterUrl ?? story.nodes[0]?.media.url,
        nodeCount: story.nodes.length, endingCount: report.stats.endingCount, variableCount: story.variables.length,
        publishable: report.publishable, errorCount: report.issues.filter(issue => issue.severity === 'error').length,
      });
    }
    return summaries.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async listAllStories(): Promise<InteractiveStorySummary[]> {
    const summaries: InteractiveStorySummary[] = [];
    for (const project of await this.store.listProjects()) summaries.push(...await this.listProjectStories(project.id));
    return summaries.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async getStory(projectId: string, storyId: string) {
    const story = await this.read(projectId, storyId);
    return { story, validation: validateInteractiveStory(story) };
  }

  async createStory(projectId: string, input: z.infer<typeof createSchema>, signal?: AbortSignal) {
    const { mode, title, templateId, scriptText, sourceCanvasId, aspectRatio, renderVideos } = createSchema.parse(input);
    const options = { projectId, title, sourceCanvasId, aspectRatio, storyId: `story-${randomUUID()}` };
    if (mode === 'template' && templateId && this.templateStore) {
      const cmsTemplate = await this.templateStore.getInteractiveTemplate(templateId).catch(() => {
        // fail-open: fall back to built-in interactive templates if CMS lookup fails.
        return undefined;
      });
      if (cmsTemplate?.bundleSha256) {
        await this.store.resolveProjectRoot(projectIdSchema.parse(projectId)).catch(projectLookupFailed);
        const bundleCatalog = this.templateStore.interactivePrismCatalog ?? this.templateStore.prismCatalog;
        const zipBytes = await bundleCatalog.downloadVerifiedBundle(cmsTemplate, signal);
        signal?.throwIfAborted();
        const unpacked = await instantiateInteractiveTemplateBundle(this.store, projectId, zipBytes, {
          templateId: cmsTemplate.id,
          storyId: options.storyId,
          titleOverride: title,
          aspectRatioOverride: aspectRatio,
          sourceCanvasId,
          signal,
        });
        let savedBundle: Awaited<ReturnType<InteractiveStoryService['saveStory']>>;
        try {
          signal?.throwIfAborted();
          savedBundle = await this.saveStory(projectId, unpacked.story);
        } catch (error) {
          await unpacked.cleanup();
          throw error;
        }
        if (renderVideos === true) {
          try {
            const rendered = await this.renderStoryVideos(projectId, savedBundle.story.id);
            return { story: rendered.story, validation: rendered.validation };
          } catch (error) {
            console.warn('[interactive] automatic CMS template video synthesis skipped:', error instanceof Error ? error.message : String(error));
          }
        }
        return savedBundle;
      }
    }
    let story: InteractiveStoryDocument;
    if (mode === 'template') {
      const template = templateId ?? INTERACTIVE_TEMPLATES.find(item => item.featured)?.id;
      if (!template || !INTERACTIVE_TEMPLATES.some(item => item.id === template)) fail(400, 'Unknown template.');
      story = createStoryFromTemplate(template, options);
    } else if (mode === 'script') {
      if (!scriptText) fail(400, 'Script text required.');
      story = parseScriptToStory({ projectId, title: title ?? 'Interactive Script', scriptText, aspectRatio });
    } else story = createBlankStory(options);
    const saved = await this.saveStory(projectId, {
      ...story, id: options.storyId, sourceCanvasId, aspectRatio: aspectRatio ?? story.aspectRatio,
    });
    const templateMeta = mode === 'template'
      ? INTERACTIVE_TEMPLATES.find(item => item.id === (templateId ?? INTERACTIVE_TEMPLATES.find(t => t.featured)?.id))
      : undefined;
    const shouldRenderTemplateVideos = mode === 'template'
      && (templateMeta?.kind === 'skeleton' ? renderVideos === true : renderVideos !== false);
    if (shouldRenderTemplateVideos) {
      try {
        const rendered = await this.renderStoryVideos(projectId, saved.story.id);
        return { story: rendered.story, validation: rendered.validation };
      } catch (error) {
        // Degrade gracefully to the saved storyboard template if FFmpeg / codec fails in minimal runtimes.
        console.warn('[interactive] automatic template video synthesis skipped:', error instanceof Error ? error.message : String(error));
      }
    }
    return saved;
  }

  async importManifest(projectId: string, input: z.infer<typeof importManifestSchema>) {
    const parsed = importManifestSchema.parse(input);
    await this.store.getProject(projectIdSchema.parse(projectId)).catch(projectLookupFailed);
    const story = importExternalStoryManifest({
      projectId,
      rawManifest: parsed.manifest,
      titleOverride: parsed.title,
      previewDurationCapMs: parsed.previewDurationCapMs,
    });
    return this.saveStory(projectId, story);
  }

  async renderStoryVideos(
    projectId: string,
    storyId: string,
    opts: z.infer<typeof renderVideosSchema> = {},
  ): Promise<StoryVideoRenderResult> {
    const parsed = renderVideosSchema.parse(opts);
    const project = await this.store.getProject(projectIdSchema.parse(projectId)).catch(projectLookupFailed);
    return this.locked(projectId, storyId, async file => {
      const story = await this.read(projectId, storyId);
      const result = await synthesizeStoryVideos({
        projectDir: project.rootDir,
        story,
        nodeIds: parsed.nodeIds,
        force: parsed.force,
      });
      const firstPoster = result.story.nodes.find(node => node.id === result.story.startNodeId)?.media.posterPath
        ?? result.story.nodes[0]?.media.posterPath;
      const nextStory: InteractiveStoryDocument = firstPoster && !result.story.coverAssetPath
        ? { ...result.story, coverAssetPath: firstPoster, coverUrl: undefined }
        : result.story;
      const saved = await this.write(file, projectId, nextStory);
      return {
        ...saved,
        renderedNodeIds: result.renderedNodeIds,
        skippedNodeIds: result.skippedNodeIds,
        engine: result.engine,
      };
    });
  }

  async importFromCanvas(projectId: string, opts: z.infer<typeof importSchema> = {}) {
    const project = await this.store.getProject(projectIdSchema.parse(projectId)).catch(projectLookupFailed);
    const canvas = await readStoryCanvas(this.store, project, opts.canvasId) ?? fail(404, 'Canvas not found.');
    const nodes = await canvasNodes(this.store, canvas);
    const story = createBlankStory({
      projectId, storyId: `story-${randomUUID()}`, title: opts.title || canvas.name,
      aspectRatio: opts.aspectRatio ?? (project.aspectRatio === '9:16' ? '9:16' : '16:9'),
      sourceCanvasId: canvas.id,
    });
    const result = await this.saveStory(projectId, {
      ...story, nodes, variables: [], startNodeId: nodes[0].id, sourceKind: 'canvas', sourceCanvasId: canvas.id,
      coverUrl: nodes[0].media.url, coverAssetPath: nodes[0].media.posterPath ?? nodes[0].media.assetPath,
    });
    return { ...result, importedNodes: nodes.length };
  }

  async saveStory(projectId: string, story: InteractiveStoryDocument) {
    return this.locked(projectId, story.id, async file => {
      const previous = await this.read(projectId, story.id).catch(error => {
        if (!missing(error)) throw error;
      });
      return this.write(file, projectId, {
        ...story, createdAt: previous?.createdAt ?? story.createdAt,
        storyVersion: Math.max(story.storyVersion ?? 1, previous?.storyVersion ?? 1),
      });
    });
  }

  async deleteStory(projectId: string, storyId: string) {
    await this.locked(projectId, storyId, async file => {
      this.store.onWrite?.(projectId);
      await unlink(file);
    });
  }

  private async edit<Result extends { story: InteractiveStoryDocument }>(
    projectId: string, storyId: string, nodeId: string, apply: (story: InteractiveStoryDocument) => Result,
  ) {
    return this.locked(projectId, storyId, async file => {
      const story = await this.read(projectId, storyId);
      if (!story.nodes.some(node => node.id === nodeId)) fail(404, 'Node not found.');
      const result = apply(story);
      return { ...result, ...await this.write(file, projectId, result.story) };
    });
  }

  swapNodeMedia(projectId: string, storyId: string, nodeId: string, media: StoryMediaSnapshot) {
    return this.edit(projectId, storyId, nodeId, story => applyMediaSwap(story, nodeId, mediaSchema.parse(media)));
  }

  revertNodeMedia(projectId: string, storyId: string, nodeId: string) {
    return this.edit(projectId, storyId, nodeId, story => revertMediaSwap(story, nodeId));
  }

  fixNodeTiming(projectId: string, storyId: string, nodeId: string) {
    return this.edit(projectId, storyId, nodeId, story => fixOutOfBoundsEvents(story, nodeId));
  }

  async validateStory(projectId: string, storyId: string, opts?: z.infer<typeof validationSchema>) {
    return validateInteractiveStory(await this.read(projectId, storyId), opts);
  }

  async simulateStory(projectId: string, storyId: string, request?: SimulationRequest) {
    return simulateInteractiveStory(await this.read(projectId, storyId), request);
  }

  private mergeGeneratedNode(
    latest: InteractiveStoryDocument,
    updated: InteractiveStoryDocument,
    nodeId: string,
    promptOverride?: string,
  ): InteractiveStoryDocument {
    const fresh = updated.nodes.find(node => node.id === nodeId);
    if (!fresh) return latest;
    const explicitPrompt = promptOverride?.trim();
    const merged: InteractiveStoryDocument = {
      ...latest,
      coverAssetPath: latest.coverAssetPath ?? updated.coverAssetPath,
      nodes: latest.nodes.map(node => {
        if (node.id !== nodeId) return node;
        const { previousMedia: _nestedPrevious, ...currentMediaSnapshot } = node.media;
        return {
          ...node,
          media: {
            ...fresh.media,
            previousMedia: currentMediaSnapshot,
            audioPath: node.media.audioPath ?? fresh.media.audioPath,
            audioUrl: node.media.audioUrl ?? fresh.media.audioUrl,
            sourceShotId: node.media.sourceShotId ?? fresh.media.sourceShotId,
            sourceCanvasId: node.media.sourceCanvasId ?? fresh.media.sourceCanvasId,
            sourceCanvasNodeId: node.media.sourceCanvasNodeId ?? fresh.media.sourceCanvasNodeId,
          },
          generation: fresh.generation,
          visualPrompt: explicitPrompt || node.visualPrompt,
        };
      }),
    };
    return fresh.media.kind === 'video' ? fixOutOfBoundsEvents(merged, nodeId).story : merged;
  }

  async generateNodeMedia(
    projectId: string,
    storyId: string,
    input: z.infer<typeof generateNodeSchema>,
    signal?: AbortSignal,
  ): Promise<StoryNodeGenerateResult> {
    if (!this.providers) fail(503, 'Media generation providers are not configured.');
    const request = generateNodeSchema.parse(input);
    const story = await this.read(projectId, storyId);
    const generated = await generateInteractiveNodeMedia({
      store: this.store, providers: this.providers, projectId, story, request, signal,
    });
    const saved = await this.locked(projectId, storyId, async file => {
      const latest = await this.read(projectId, storyId);
      return this.write(file, projectId, this.mergeGeneratedNode(latest, generated.story, request.nodeId, request.prompt));
    });
    return { ...generated, ...saved };
  }

  async batchGenerateMedia(
    projectId: string,
    storyId: string,
    input: z.infer<typeof batchGenerateSchema>,
    signal?: AbortSignal,
  ): Promise<StoryBatchGenerateResult> {
    if (!this.providers) fail(503, 'Media generation providers are not configured.');
    const request = batchGenerateSchema.parse(input);
    const story = await this.read(projectId, storyId);
    let lastSaved: { story: InteractiveStoryDocument; validation: ReturnType<typeof validateInteractiveStory> } | undefined;
    const batch = await batchGenerateStoryMedia({
      store: this.store, providers: this.providers, projectId, story, request, signal,
      onNodePersisted: async (nextStory, persistedNodeId) => {
        lastSaved = await this.locked(projectId, storyId, async file => {
          const latest = await this.read(projectId, storyId);
          return this.write(file, projectId, this.mergeGeneratedNode(latest, nextStory, persistedNodeId));
        });
      },
    });
    const finalState = lastSaved ?? { story: batch.story, validation: validateInteractiveStory(batch.story) };
    return { ...batch, ...finalState };
  }

  async linkNodeToCanvas(
    projectId: string,
    storyId: string,
    input: z.infer<typeof canvasLinkSchema>,
  ): Promise<StoryCanvasLinkResult> {
    const request = canvasLinkSchema.parse(input);
    return this.locked(projectId, storyId, async file => {
      const story = await this.read(projectId, storyId);
      const linked = await linkStoryNodeToCanvas({ store: this.store, projectId, story, request });
      const saved = linked.created
        ? await this.write(file, projectId, linked.story)
        : { story: linked.story, validation: validateInteractiveStory(linked.story) };
      return { ...linked, ...saved };
    });
  }

  async syncNodeFromCanvas(
    projectId: string,
    storyId: string,
    input: z.infer<typeof canvasSyncSchema>,
  ): Promise<StoryCanvasSyncResult> {
    const request = canvasSyncSchema.parse(input);
    return this.locked(projectId, storyId, async file => {
      const story = await this.read(projectId, storyId);
      const synced = await syncStoryNodeFromCanvas({ store: this.store, projectId, story, request });
      const saved = synced.synced
        ? await this.write(file, projectId, synced.story)
        : { story: synced.story, validation: validateInteractiveStory(synced.story) };
      return { ...synced, ...saved };
    });
  }
}
