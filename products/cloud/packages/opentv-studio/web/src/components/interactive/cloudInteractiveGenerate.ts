import { TV_QUOTE_MAX_NODES } from '../../../../../opentv-contracts/quote-scope.ts';
import {
  adaptationModels,
  preferredAdaptImageModel,
  supportsDirectVideo,
} from '../../../../../opentv-shared/adapt-production.ts';
import {
  getIncomingParentNodeIds,
  getStoryNodeProductionStage,
} from '../../../../../opentv-shared/interactive-engine.ts';
import {
  STORY_STYLE_PRESETS,
  type InteractiveStoryDocument,
  type MediaSwapReport,
  type StoryBatchGenerateRequest,
  type StoryCanvasLinkRequest,
  type StoryCanvasLinkResult,
  type StoryCanvasSyncRequest,
  type StoryCanvasSyncResult,
  type StoryNode,
  type StoryNodeGenerateRequest,
} from '../../../../../opentv-shared/interactive-types.ts';
import {
  canonicalizeVideoMode,
  getAllowedDurations,
  getAllowedResolutions,
  isModelAvailable,
  isVideoResolution,
  pickClosestDuration,
  reconcileNodeParamsForModel,
} from '../../../../../opentv-shared/model-capabilities.ts';
import type {
  AspectRatio,
  AssetRef,
  CanvasDocument,
  CanvasNode,
  ModelDescriptor,
  WorkflowJob,
} from '../../../../../opentv-shared/types.ts';
import {
  getJobCloudMeta,
  isTerminalWorkflowJobStatus,
  type CloudQuoteBatch,
  type CloudQuoteCard,
} from '../../api/cloudJobs.ts';
import { ApiError } from '../../api/job-poll.ts';
import {
  formatCloudQuoteError,
  formatCloudQuoteSummary,
  isDefinitePreChargeConfirmRejection,
  type CloudQuoteCopy,
} from '../../store/cloudQuotePlan.ts';

const PREFERRED_CLOUD_VIDEO_MODELS = [
  'opendesign:doubao-seedance-2-5-260628',
  'opendesign:doubao-seedance-2-0-260128',
  'opendesign:happywan',
  'opendesign:wan-2.7',
  'opendesign:doubao-seedance-2-5-flash-261115',
  'opendesign:kling-4.5',
] as const;

const DEFAULT_POLL_INTERVAL_MS = 1500;
const DEFAULT_POLL_TIMEOUT_MS = 20 * 60_000;
const DEFAULT_MAX_MISSING_POLLS = 8;
const DEFAULT_MAX_TRANSIENT_POLL_FAILURES = 5;

export interface ResolvedInteractiveModel {
  modelId: string;
  descriptor?: ModelDescriptor;
}

export interface InteractiveCanvasNodePatchResult {
  node: CanvasNode;
  modelId: string;
  usedParentLastFrame: boolean;
  parentNodeId?: string;
}

export type CloudInteractiveQuoteCopy = CloudQuoteCopy & {
  missingCanvas: string;
  generationFailed: string;
};

export interface CloudInteractiveGenerateDeps {
  locale: string;
  copy: CloudInteractiveQuoteCopy;
  signal: AbortSignal;
  getModels: () => readonly ModelDescriptor[];
  refreshModels: () => Promise<boolean>;
  linkNodeToCanvas: (
    projectId: string,
    storyId: string,
    req: StoryCanvasLinkRequest,
  ) => Promise<StoryCanvasLinkResult>;
  syncNodeFromCanvas: (
    projectId: string,
    storyId: string,
    req: StoryCanvasSyncRequest,
  ) => Promise<StoryCanvasSyncResult>;
  getCanvas: (projectId: string, canvasId: string, signal?: AbortSignal) => Promise<CanvasDocument>;
  rememberCanvasBase: (previous: CanvasDocument | undefined, current: CanvasDocument) => void;
  saveCanvas: (projectId: string, canvas: CanvasDocument) => Promise<CanvasDocument>;
  quoteBatch: (
    projectId: string,
    batch: CloudQuoteBatch,
    signal: AbortSignal,
    approve: (card: CloudQuoteCard) => Promise<boolean>,
  ) => Promise<{ executedRunId: string } | undefined>;
  listJobs: (projectId: string) => Promise<WorkflowJob[]>;
  requestConfirmation: (message: string) => Promise<boolean>;
  pushToast: (message: string, tone: 'info' | 'success' | 'warning' | 'error') => void;
  onStoryUpdated?: (story: InteractiveStoryDocument) => void;
  onCanvasSaved?: (canvas: CanvasDocument) => void;
  onJobsUpdated?: (projectId: string) => void;
  createBatchId?: () => string;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  maxMissingPolls?: number;
}

export interface CloudInteractiveNodeRunResult {
  cancelled: boolean;
  story: InteractiveStoryDocument;
  report?: MediaSwapReport;
  usedParentLastFrame: boolean;
  failedMessage?: string;
}

export interface CloudInteractiveBatchRunResult {
  cancelled: boolean;
  story: InteractiveStoryDocument;
  generatedNodeIds: string[];
  skippedNodeIds: string[];
  failedNodes: Array<{ nodeId: string; message: string }>;
}

function stripCloudPrefix(modelId: string): string {
  return modelId.trim().replace(/^opendesign:/i, '').toLowerCase();
}

function findMatchingModel(
  models: readonly ModelDescriptor[],
  rawId?: string,
): ModelDescriptor | undefined {
  const trimmed = rawId?.trim();
  if (!trimmed) return undefined;
  const bare = stripCloudPrefix(trimmed);
  return models.find((m) => m.id === trimmed || stripCloudPrefix(m.id) === bare);
}

export function isUsableCloudAssetId(value?: string): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().replace(/\\/g, '/');
  if (!trimmed) return undefined;
  if (/^(?:https?:|data:|blob:)/i.test(trimmed)) return undefined;
  if (trimmed.startsWith('/') || trimmed.includes('..') || trimmed.length > 256) return undefined;
  if (trimmed.includes('/')) {
    return /^[A-Za-z0-9_./-]+$/.test(trimmed) ? trimmed : undefined;
  }
  const stripped = trimmed.replace(/\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|aac|ogg)$/i, '');
  return /^[A-Za-z0-9_-]{4,128}$/.test(stripped) ? trimmed : undefined;
}

function supportsImageToVideo(model?: ModelDescriptor): boolean {
  if (!model) return true;
  if (!model.supportedModes?.length) return model.supportsReferenceImages !== false;
  return model.supportedModes.some((mode) => canonicalizeVideoMode(mode) === 'image-to-video');
}

export function resolveCloudInteractiveModel(
  target: 'image' | 'video',
  requestedModel: string | undefined,
  storyDefault: string | undefined,
  liveModels: readonly ModelDescriptor[],
  options: { aspectRatio?: string; hasFirstFrame?: boolean } = {},
): ResolvedInteractiveModel | null {
  const available = liveModels.filter((m) => isModelAvailable(m) && m.modality === target);

  if (requestedModel?.trim()) {
    const matched = findMatchingModel(available, requestedModel);
    if (matched) return { modelId: matched.id, descriptor: matched };
    if (liveModels.length === 0) return { modelId: requestedModel.trim() };
  }

  if (storyDefault?.trim()) {
    const matched = findMatchingModel(available, storyDefault);
    if (matched) return { modelId: matched.id, descriptor: matched };
    if (liveModels.length === 0 && storyDefault.trim().startsWith('opendesign:')) {
      return { modelId: storyDefault.trim() };
    }
  }

  if (available.length === 0) return null;

  if (target === 'image') {
    const preferredId =
      preferredAdaptImageModel(available, options.aspectRatio) ||
      preferredAdaptImageModel(available) ||
      available[0].id;
    const descriptor = findMatchingModel(available, preferredId) ?? available[0];
    return { modelId: descriptor.id, descriptor };
  }

  const framePool = options.hasFirstFrame
    ? adaptationModels(available).videoModel
    : available.filter((m) => supportsDirectVideo(m) || !m.supportedModes?.length);
  const pool = framePool.length > 0 ? framePool : available;

  for (const preferredId of PREFERRED_CLOUD_VIDEO_MODELS) {
    const matched = findMatchingModel(pool, preferredId);
    if (matched) return { modelId: matched.id, descriptor: matched };
  }
  const cloudFirst = pool.find((m) => m.id.startsWith('opendesign:')) ?? pool[0];
  return { modelId: cloudFirst.id, descriptor: cloudFirst };
}

function composeStoryVisualPrompt(
  story: InteractiveStoryDocument,
  storyNode: StoryNode,
  explicitPrompt?: string,
): string {
  const override = explicitPrompt?.trim();
  if (override) return override;
  const stylePreset = STORY_STYLE_PRESETS.find((p) => p.id === story.production?.stylePreset);
  const body =
    storyNode.visualPrompt?.trim() ||
    storyNode.summary?.trim() ||
    storyNode.dialogue?.trim() ||
    storyNode.title.trim();
  return [story.production?.stylePrompt?.trim(), stylePreset?.prompt, body].filter(Boolean).join('\n');
}

function makeImageInputAsset(assetId: string, role: 'first_frame' | 'reference'): AssetRef {
  return {
    id: assetId,
    name: assetId,
    relativePath: assetId,
    kind: 'image',
    role,
    createdAt: '',
  };
}

function resolveVideoFirstFrame(
  story: InteractiveStoryDocument,
  storyNode: StoryNode,
  existingNode: CanvasNode | undefined,
  options: { inheritParentLastFrame?: boolean; parentNodeId?: string },
): { assetId?: string; usedParentLastFrame: boolean; parentNodeId?: string } {
  if (storyNode.media.kind === 'image') {
    const ownAsset = isUsableCloudAssetId(storyNode.media.assetPath);
    if (ownAsset) return { assetId: ownAsset, usedParentLastFrame: false };
  }

  if (existingNode?.type === 'image') {
    const existingOutput = existingNode.data.outputAssets?.find((a) => a.kind === 'image');
    const existingId = isUsableCloudAssetId(existingOutput?.relativePath ?? existingOutput?.id);
    if (existingId) return { assetId: existingId, usedParentLastFrame: false };
  }

  if (options.inheritParentLastFrame !== false) {
    const incomingIds = getIncomingParentNodeIds(story, storyNode.id);
    const orderedParents = [
      ...(options.parentNodeId ? [options.parentNodeId] : []),
      ...incomingIds.filter((id) => id !== options.parentNodeId),
    ];
    for (const parentId of orderedParents) {
      const parent = story.nodes.find((item) => item.id === parentId);
      if (!parent) continue;
      const candidate =
        parent.media.kind === 'image'
          ? isUsableCloudAssetId(parent.media.assetPath)
          : isUsableCloudAssetId(parent.media.posterPath);
      if (candidate) {
        return { assetId: candidate, usedParentLastFrame: true, parentNodeId: parent.id };
      }
    }
  }

  return { usedParentLastFrame: false };
}

function resolveCastReferenceAssets(
  story: InteractiveStoryDocument,
  storyNode: StoryNode,
  descriptor?: ModelDescriptor,
): AssetRef[] {
  const charIds = storyNode.characterIds ?? [];
  if (!charIds.length || !story.cast?.length) return [];
  const limit = descriptor?.capabilities?.maxInputImages;
  const maxRefs = typeof limit === 'number' && limit > 0 ? limit : 4;
  const seen = new Set<string>();
  const refs: AssetRef[] = [];
  for (const member of story.cast) {
    if (!charIds.includes(member.id)) continue;
    const assetId = isUsableCloudAssetId(member.referenceAssetPath);
    if (!assetId || seen.has(assetId)) continue;
    seen.add(assetId);
    refs.push(makeImageInputAsset(assetId, 'reference'));
    if (refs.length >= maxRefs) break;
  }
  return refs;
}

export function buildInteractiveCanvasNodePatch(
  story: InteractiveStoryDocument,
  storyNode: StoryNode,
  existingNode: CanvasNode,
  options: {
    target: 'image' | 'video';
    resolvedModel: ResolvedInteractiveModel;
    prompt?: string;
    durationSec?: number;
    generateAudio?: boolean;
    inheritParentLastFrame?: boolean;
    parentNodeId?: string;
    useCastReferences?: boolean;
  },
): InteractiveCanvasNodePatchResult {
  const { target, resolvedModel } = options;
  const { modelId, descriptor } = resolvedModel;
  const prompt = composeStoryVisualPrompt(story, storyNode, options.prompt);
  const label = storyNode.code?.trim()
    ? `${storyNode.code.trim()} · ${storyNode.title}`
    : storyNode.title;

  let inputAssets: AssetRef[] = [];
  let usedParentLastFrame = false;
  let parentNodeId: string | undefined;

  if (target === 'video') {
    if (supportsImageToVideo(descriptor)) {
      const frame = resolveVideoFirstFrame(story, storyNode, existingNode, {
        inheritParentLastFrame: options.inheritParentLastFrame,
        parentNodeId: options.parentNodeId,
      });
      if (frame.assetId) {
        inputAssets = [makeImageInputAsset(frame.assetId, 'first_frame')];
        usedParentLastFrame = frame.usedParentLastFrame;
        parentNodeId = frame.parentNodeId;
      }
    }
  } else if (options.useCastReferences !== false) {
    inputAssets = resolveCastReferenceAssets(story, storyNode, descriptor);
  }

  const mode =
    target === 'image'
      ? inputAssets.length > 0
        ? 'image-to-image'
        : 'text-to-image'
      : inputAssets.length > 0
        ? 'image-to-video'
        : 'text-to-video';

  const rawExistingRes =
    typeof existingNode.data.resolution === 'string' ? existingNode.data.resolution.trim() : undefined;
  const sanitizedExistingRes =
    target === 'image'
      ? rawExistingRes && !isVideoResolution(rawExistingRes)
        ? rawExistingRes
        : undefined
      : rawExistingRes && isVideoResolution(rawExistingRes)
        ? rawExistingRes
        : undefined;

  const requestedDurationSec =
    target === 'video'
      ? options.durationSec ??
        story.production?.defaultDurationSec ??
        Math.max(1, Math.round(storyNode.media.durationMs / 1000))
      : undefined;

  let durationSec = requestedDurationSec;
  if (target === 'video' && descriptor?.capabilities?.durations?.length) {
    const allowedDurations = getAllowedDurations(descriptor);
    durationSec = pickClosestDuration(
      allowedDurations,
      requestedDurationSec,
      descriptor.capabilities.defaultDuration,
    );
  }

  const aspectRatio: AspectRatio = story.aspectRatio;
  const reconciled = reconcileNodeParamsForModel(
    target,
    {
      aspectRatio,
      resolution: sanitizedExistingRes,
      durationSec,
      mode,
    },
    descriptor,
  );

  const finalAspectRatio = reconciled.aspectRatio ?? aspectRatio;
  let finalResolution = reconciled.resolution ?? sanitizedExistingRes;
  if (!finalResolution) {
    const allowedRes = getAllowedResolutions(target, descriptor, finalAspectRatio, mode);
    finalResolution = allowedRes[0] ?? (target === 'video' ? '720p' : '1K');
  }

  const generateAudio =
    target === 'video'
      ? options.generateAudio ?? story.production?.generateAudio
      : undefined;

  const nextData = {
    ...existingNode.data,
    nodeType: target,
    label,
    model: modelId,
    providerId: descriptor?.providerId ?? 'opendesign-account',
    prompt,
    mode,
    aspectRatio: finalAspectRatio,
    resolution: finalResolution,
    ...(target === 'video'
      ? {
          durationSec: reconciled.durationSec ?? durationSec ?? 5,
          ...(generateAudio !== undefined ? { generateAudio } : {}),
        }
      : {
          durationSec: undefined,
          generateAudio: undefined,
        }),
    dialogueText: storyNode.dialogue,
    inputAssets: inputAssets.length > 0 ? inputAssets : undefined,
    status: 'idle' as const,
    errorMessage: undefined,
    errorCode: undefined,
    stale: false,
  };

  return {
    node: {
      ...existingNode,
      type: target,
      data: nextData,
    },
    modelId,
    usedParentLastFrame,
    parentNodeId,
  };
}

function pause(signal: AbortSignal, delayMs: number): Promise<void> {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(done, delayMs);
    function done() {
      signal.removeEventListener('abort', done);
      clearTimeout(timer);
      if (signal.aborted) reject(signal.reason);
      else resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

function isRetryablePollError(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof ApiError && error.status >= 500);
}

async function waitForCloudRunJobs(
  deps: CloudInteractiveGenerateDeps,
  projectId: string,
  executedRunId: string,
  expectedCanvasNodeIds: ReadonlySet<string>,
): Promise<Map<string, WorkflowJob>> {
  const intervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = deps.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
  const maxMissingPolls = deps.maxMissingPolls ?? DEFAULT_MAX_MISSING_POLLS;
  const deadline = new AbortController();
  const timeoutError = new ApiError('Cloud generation timed out', 504);
  const timer =
    timeoutMs > 0
      ? setTimeout(() => deadline.abort(timeoutError), timeoutMs)
      : (deadline.abort(timeoutError), undefined);
  const pollSignal = AbortSignal.any([deps.signal, deadline.signal]);

  let consecutiveFailures = 0;
  let missingPolls = 0;

  try {
    for (;;) {
      pollSignal.throwIfAborted();
      let jobs: WorkflowJob[];
      try {
        jobs = await deps.listJobs(projectId);
        consecutiveFailures = 0;
      } catch (error) {
        if (deps.signal.aborted) throw deps.signal.reason;
        if (deadline.signal.aborted) throw timeoutError;
        if (isRetryablePollError(error) && ++consecutiveFailures <= DEFAULT_MAX_TRANSIENT_POLL_FAILURES) {
          await pause(pollSignal, Math.min(intervalMs * (1 + consecutiveFailures), 10_000));
          continue;
        }
        throw error;
      }

      const tracked = new Map<string, WorkflowJob>();
      for (const job of jobs) {
        const meta = getJobCloudMeta(job);
        if (meta.runId !== executedRunId || !job.nodeId || !expectedCanvasNodeIds.has(job.nodeId)) {
          continue;
        }
        tracked.set(job.nodeId, job);
      }

      if (tracked.size === 0) {
        if (++missingPolls > maxMissingPolls) {
          throw new Error(deps.copy.jobsRefreshFailed);
        }
      } else {
        missingPolls = 0;
        const allFound = expectedCanvasNodeIds.size === tracked.size;
        const allTerminal =
          allFound && [...tracked.values()].every((job) => isTerminalWorkflowJobStatus(job.status));
        if (allTerminal) {
          deps.onJobsUpdated?.(projectId);
          return tracked;
        }
      }

      await pause(pollSignal, intervalMs);
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

interface TargetPlanItem {
  storyNode: StoryNode;
  canvasId: string;
  canvasNodeId: string;
  usedParentLastFrame: boolean;
}

async function ensureLiveModels(deps: CloudInteractiveGenerateDeps): Promise<readonly ModelDescriptor[]> {
  let models = deps.getModels();
  if (models.length === 0) {
    try {
      await deps.refreshModels();
    } catch {
      // fail-open: fall back to any models currently in store or explicit request/story defaults
    }
    models = deps.getModels();
  }
  return models;
}

async function executeCloudCanvasBatch(
  deps: CloudInteractiveGenerateDeps,
  projectId: string,
  storyId: string,
  canvasId: string,
  items: readonly TargetPlanItem[],
  patchedCanvas: CanvasDocument,
  currentStory: InteractiveStoryDocument,
): Promise<{
  cancelled: boolean;
  story: InteractiveStoryDocument;
  generatedNodeIds: string[];
  failedNodes: Array<{ nodeId: string; message: string }>;
  lastReport?: MediaSwapReport;
}> {
  const targetCanvasNodeIds = items.map((item) => item.canvasNodeId);
  const batch: CloudQuoteBatch = {
    canvasId,
    expectedRevision: patchedCanvas.revision ?? '',
    batchId: deps.createBatchId ? deps.createBatchId() : crypto.randomUUID(),
    ...(targetCanvasNodeIds.length === 1
      ? { nodeId: targetCanvasNodeIds[0] }
      : { nodeIds: targetCanvasNodeIds }),
  };

  let confirmDispatched = false;
  let run: { executedRunId: string } | undefined;
  try {
    run = await deps.quoteBatch(projectId, batch, deps.signal, async (card) => {
      const summary = formatCloudQuoteSummary(
        patchedCanvas,
        card,
        {
          targetIds: targetCanvasNodeIds,
          skippedCompletedCount: 0,
          skippedUnpricedCount: 0,
        },
        deps.locale,
      );
      if (!(await deps.requestConfirmation(summary))) return false;
      if (!deps.signal.aborted) {
        confirmDispatched = true;
      }
      return true;
    });
  } catch (error) {
    if (deps.signal.aborted) {
      return { cancelled: true, story: currentStory, generatedNodeIds: [], failedNodes: [] };
    }
    if (confirmDispatched && !isDefinitePreChargeConfirmRejection(error)) {
      deps.onJobsUpdated?.(projectId);
      deps.pushToast(deps.copy.confirmUncertain, 'warning');
      return { cancelled: true, story: currentStory, generatedNodeIds: [], failedNodes: [] };
    }
    const isConflict = error instanceof ApiError && error.status === 409;
    deps.pushToast(
      formatCloudQuoteError(error, deps.locale, {
        changed: deps.copy.changed,
        failed: confirmDispatched ? deps.copy.confirmUncertain : deps.copy.failed,
      }),
      isConflict ? 'warning' : 'error',
    );
    return { cancelled: true, story: currentStory, generatedNodeIds: [], failedNodes: [] };
  }

  if (!run || deps.signal.aborted) {
    return { cancelled: true, story: currentStory, generatedNodeIds: [], failedNodes: [] };
  }

  deps.onJobsUpdated?.(projectId);
  const expectedSet = new Set(targetCanvasNodeIds);
  const terminalJobs = await waitForCloudRunJobs(deps, projectId, run.executedRunId, expectedSet);

  let latestStory = currentStory;
  let lastReport: MediaSwapReport | undefined;
  const generatedNodeIds: string[] = [];
  const failedNodes: Array<{ nodeId: string; message: string }> = [];

  for (const item of items) {
    const job = terminalJobs.get(item.canvasNodeId);
    if (!job || job.status !== 'completed') {
      failedNodes.push({
        nodeId: item.storyNode.id,
        message: job?.error || deps.copy.generationFailed,
      });
      continue;
    }
    const synced = await deps.syncNodeFromCanvas(projectId, storyId, { nodeId: item.storyNode.id });
    latestStory = synced.story;
    deps.onStoryUpdated?.(latestStory);
    if (synced.report) lastReport = synced.report;
    if (synced.synced) {
      generatedNodeIds.push(item.storyNode.id);
    } else {
      failedNodes.push({
        nodeId: item.storyNode.id,
        message: synced.reason || deps.copy.generationFailed,
      });
    }
  }

  return { cancelled: false, story: latestStory, generatedNodeIds, failedNodes, lastReport };
}

export async function runCloudInteractiveNodeGeneration(
  deps: CloudInteractiveGenerateDeps,
  input: {
    projectId: string;
    story: InteractiveStoryDocument;
    request: StoryNodeGenerateRequest;
    canvasId?: string;
  },
): Promise<CloudInteractiveNodeRunResult> {
  const { projectId, request, canvasId: preferredCanvasId } = input;
  let latestStory = input.story;
  const storyNode = latestStory.nodes.find((item) => item.id === request.nodeId);
  if (!storyNode) {
    return { cancelled: true, story: latestStory, usedParentLastFrame: false };
  }

  const liveModels = await ensureLiveModels(deps);
  if (deps.signal.aborted) {
    return { cancelled: true, story: latestStory, usedParentLastFrame: false };
  }

  const linked = await deps.linkNodeToCanvas(projectId, latestStory.id, {
    nodeId: storyNode.id,
    canvasId: preferredCanvasId ?? storyNode.media.sourceCanvasId ?? latestStory.sourceCanvasId,
    nodeType: request.target,
  });
  latestStory = linked.story;
  deps.onStoryUpdated?.(latestStory);
  if (deps.signal.aborted) {
    return { cancelled: true, story: latestStory, usedParentLastFrame: false };
  }

  const fetchedCanvas = await deps.getCanvas(projectId, linked.canvasId, deps.signal);
  if (deps.signal.aborted) {
    return { cancelled: true, story: latestStory, usedParentLastFrame: false };
  }
  const existingNode = fetchedCanvas.nodes.find((n) => n.id === linked.canvasNodeId);
  if (!existingNode) {
    deps.pushToast(deps.copy.missingCanvas, 'error');
    return { cancelled: true, story: latestStory, usedParentLastFrame: false };
  }

  const linkedStoryNode = latestStory.nodes.find((n) => n.id === storyNode.id) ?? storyNode;
  const previewFrame =
    request.target === 'video'
      ? resolveVideoFirstFrame(latestStory, linkedStoryNode, existingNode, {
          inheritParentLastFrame: request.inheritParentLastFrame,
          parentNodeId: request.parentNodeId,
        })
      : { usedParentLastFrame: false };

  const storyDefault =
    request.target === 'video'
      ? latestStory.production?.videoModel
      : latestStory.production?.imageModel;
  const resolvedModel = resolveCloudInteractiveModel(
    request.target,
    request.model,
    storyDefault,
    liveModels,
    {
      aspectRatio: latestStory.aspectRatio,
      hasFirstFrame: Boolean(previewFrame.assetId),
    },
  );
  if (!resolvedModel) {
    deps.pushToast(deps.copy.noRunnableNodes, 'warning');
    return { cancelled: true, story: latestStory, usedParentLastFrame: false };
  }

  const patched = buildInteractiveCanvasNodePatch(latestStory, linkedStoryNode, existingNode, {
    target: request.target,
    resolvedModel,
    prompt: request.prompt,
    durationSec: request.durationSec,
    generateAudio: request.generateAudio,
    inheritParentLastFrame: request.inheritParentLastFrame,
    parentNodeId: request.parentNodeId,
    useCastReferences: request.useCastReferences,
  });

  const updatedCanvas: CanvasDocument = {
    ...fetchedCanvas,
    nodes: fetchedCanvas.nodes.map((n) => (n.id === linked.canvasNodeId ? patched.node : n)),
  };
  deps.rememberCanvasBase(fetchedCanvas, updatedCanvas);
  const savedCanvas = await deps.saveCanvas(projectId, updatedCanvas);
  deps.onCanvasSaved?.(savedCanvas);
  if (deps.signal.aborted) {
    return { cancelled: true, story: latestStory, usedParentLastFrame: false };
  }

  const execResult = await executeCloudCanvasBatch(
    deps,
    projectId,
    latestStory.id,
    linked.canvasId,
    [
      {
        storyNode: linkedStoryNode,
        canvasId: linked.canvasId,
        canvasNodeId: linked.canvasNodeId,
        usedParentLastFrame: patched.usedParentLastFrame,
      },
    ],
    savedCanvas,
    latestStory,
  );

  if (execResult.cancelled) {
    return {
      cancelled: true,
      story: execResult.story,
      usedParentLastFrame: patched.usedParentLastFrame,
    };
  }
  if (execResult.failedNodes.length > 0) {
    return {
      cancelled: false,
      story: execResult.story,
      usedParentLastFrame: patched.usedParentLastFrame,
      failedMessage: execResult.failedNodes[0].message,
    };
  }
  return {
    cancelled: false,
    story: execResult.story,
    report: execResult.lastReport,
    usedParentLastFrame: patched.usedParentLastFrame,
  };
}

export async function runCloudInteractiveBatchGeneration(
  deps: CloudInteractiveGenerateDeps,
  input: {
    projectId: string;
    story: InteractiveStoryDocument;
    request: StoryBatchGenerateRequest;
    canvasId?: string;
  },
): Promise<CloudInteractiveBatchRunResult> {
  const { projectId, request, canvasId: preferredCanvasId } = input;
  let latestStory = input.story;
  const onlyMissing = request.onlyMissing !== false;
  const requestedSet = request.nodeIds?.length ? new Set(request.nodeIds) : null;

  const targetStoryNodes: StoryNode[] = [];
  const skippedNodeIds: string[] = [];
  for (const item of latestStory.nodes) {
    if (requestedSet && !requestedSet.has(item.id)) continue;
    const stage = getStoryNodeProductionStage(item);
    const alreadyReady =
      onlyMissing &&
      (request.target === 'image' ? stage !== 'draft' : stage === 'video');
    if (alreadyReady) {
      skippedNodeIds.push(item.id);
    } else {
      targetStoryNodes.push(item);
    }
  }

  if (targetStoryNodes.length === 0) {
    return {
      cancelled: false,
      story: latestStory,
      generatedNodeIds: [],
      skippedNodeIds,
      failedNodes: [],
    };
  }

  if (targetStoryNodes.length > TV_QUOTE_MAX_NODES) {
    deps.pushToast(deps.copy.tooManyNodes(targetStoryNodes.length, TV_QUOTE_MAX_NODES), 'warning');
    return {
      cancelled: true,
      story: latestStory,
      generatedNodeIds: [],
      skippedNodeIds,
      failedNodes: [],
    };
  }

  const liveModels = await ensureLiveModels(deps);
  if (deps.signal.aborted) {
    return {
      cancelled: true,
      story: latestStory,
      generatedNodeIds: [],
      skippedNodeIds,
      failedNodes: [],
    };
  }

  const storyDefault =
    request.target === 'video'
      ? latestStory.production?.videoModel
      : latestStory.production?.imageModel;

  const groups = new Map<string, TargetPlanItem[]>();
  for (const item of targetStoryNodes) {
    const currentItem = latestStory.nodes.find((n) => n.id === item.id) ?? item;
    const linked = await deps.linkNodeToCanvas(projectId, latestStory.id, {
      nodeId: currentItem.id,
      canvasId: preferredCanvasId ?? currentItem.media.sourceCanvasId ?? latestStory.sourceCanvasId,
      nodeType: request.target,
    });
    latestStory = linked.story;
    deps.onStoryUpdated?.(latestStory);
    if (deps.signal.aborted) {
      return {
        cancelled: true,
        story: latestStory,
        generatedNodeIds: [],
        skippedNodeIds,
        failedNodes: [],
      };
    }
    const list = groups.get(linked.canvasId) ?? [];
    list.push({
      storyNode: latestStory.nodes.find((n) => n.id === currentItem.id) ?? currentItem,
      canvasId: linked.canvasId,
      canvasNodeId: linked.canvasNodeId,
      usedParentLastFrame: false,
    });
    groups.set(linked.canvasId, list);
  }

  const generatedNodeIds: string[] = [];
  const failedNodes: Array<{ nodeId: string; message: string }> = [];

  for (const [groupCanvasId, groupItems] of groups) {
    const fetchedCanvas = await deps.getCanvas(projectId, groupCanvasId, deps.signal);
    if (deps.signal.aborted) {
      return {
        cancelled: true,
        story: latestStory,
        generatedNodeIds,
        skippedNodeIds,
        failedNodes,
      };
    }

    const patchByCanvasNodeId = new Map<string, CanvasNode>();
    const runnableItems: TargetPlanItem[] = [];
    for (const item of groupItems) {
      const existingNode = fetchedCanvas.nodes.find((n) => n.id === item.canvasNodeId);
      if (!existingNode) {
        failedNodes.push({ nodeId: item.storyNode.id, message: deps.copy.missingCanvas });
        continue;
      }
      const previewFrame =
        request.target === 'video'
          ? resolveVideoFirstFrame(latestStory, item.storyNode, existingNode, {
              inheritParentLastFrame: request.inheritParentLastFrame,
            })
          : { usedParentLastFrame: false };
      const resolvedModel = resolveCloudInteractiveModel(
        request.target,
        request.model,
        storyDefault,
        liveModels,
        {
          aspectRatio: latestStory.aspectRatio,
          hasFirstFrame: Boolean(previewFrame.assetId),
        },
      );
      if (!resolvedModel) {
        deps.pushToast(deps.copy.noRunnableNodes, 'warning');
        return {
          cancelled: true,
          story: latestStory,
          generatedNodeIds,
          skippedNodeIds,
          failedNodes,
        };
      }
      const patched = buildInteractiveCanvasNodePatch(latestStory, item.storyNode, existingNode, {
        target: request.target,
        resolvedModel,
        durationSec: request.durationSec,
        generateAudio: request.generateAudio,
        inheritParentLastFrame: request.inheritParentLastFrame,
        useCastReferences: request.useCastReferences,
      });
      patchByCanvasNodeId.set(item.canvasNodeId, patched.node);
      runnableItems.push({ ...item, usedParentLastFrame: patched.usedParentLastFrame });
    }

    if (runnableItems.length === 0) continue;

    const updatedCanvas: CanvasDocument = {
      ...fetchedCanvas,
      nodes: fetchedCanvas.nodes.map((n) => patchByCanvasNodeId.get(n.id) ?? n),
    };
    deps.rememberCanvasBase(fetchedCanvas, updatedCanvas);
    const savedCanvas = await deps.saveCanvas(projectId, updatedCanvas);
    deps.onCanvasSaved?.(savedCanvas);
    if (deps.signal.aborted) {
      return {
        cancelled: true,
        story: latestStory,
        generatedNodeIds,
        skippedNodeIds,
        failedNodes,
      };
    }

    const execResult = await executeCloudCanvasBatch(
      deps,
      projectId,
      latestStory.id,
      groupCanvasId,
      runnableItems,
      savedCanvas,
      latestStory,
    );
    latestStory = execResult.story;
    if (execResult.cancelled) {
      return {
        cancelled: generatedNodeIds.length === 0 && failedNodes.length === 0,
        story: latestStory,
        generatedNodeIds,
        skippedNodeIds,
        failedNodes,
      };
    }
    generatedNodeIds.push(...execResult.generatedNodeIds);
    failedNodes.push(...execResult.failedNodes);
  }

  return {
    cancelled: false,
    story: latestStory,
    generatedNodeIds,
    skippedNodeIds,
    failedNodes,
  };
}
