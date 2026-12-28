import { toAssetRef } from '../projects/asset-paths.ts';
import type { NodeModelBindingInput, NodeModelBindingResult } from '../providers/store.ts';
import { GenerationTrace } from '../generation-tracking.ts';
import { localizeTemplateInputs } from './template-inputs.ts';
import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { resolveInputAsset, unresolvedInputReason, type ProjectAccess } from '../projects/source-access.ts';
import { captureRunInputs, fingerprint as reviewFingerprint, takeFingerprints } from './run-review.ts';
import type { RunChoice } from '../../../../packages/opentv-shared/run-review.ts';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { type ExpectedVideoSpecs, type VideoSpec, parseWorkflowScope } from '../../../../packages/opentv-shared/workflow-scope.ts';
import { editorRenderSettings } from './editor-render.ts';
import { classifyUpstreamRefNodes, matchShotReferenceNodeIds } from './director-refs.ts';
import { repairOnce } from '../remake/retake.ts';
import { captureEnding, filmSequence, noteEnding, priorState, productionSequence, reviewFilm, shootingSchedule } from '../remake/production-review.ts';
import type { TakeReviewer } from '../remake/take-observer.ts';
import { reviewKeyframes, type FrameReview, type FrameReviewer } from '../remake/keyframe-review.ts';
import { ExecutionReceipt, ExecutionRevision, isGuarded, type ExecutionOptions } from './execution-guard.ts';
import { MissingProviderCredentialsError, pendingVideoStopsQueue, VideoPendingError } from '../providers/errors.ts';
import { outstandingVideoOrder, recoveringJobId, restoreOnlyVideoOrder, videoOrderInputKey, videoOrderInputsChanged } from './video-orders.ts';
import { bindExecutionProvider } from './execution-provider.ts';
import { atlasUpscalerId } from '../../../../packages/opentv-shared/atlas-upscaler.ts';
import { getDefaultNodeDimensions, markDownstreamStale } from '../../../../packages/opentv-shared/canvas-graph.ts';
import { canonicalizeVideoMode } from '../../../../packages/opentv-shared/model-capabilities.ts';
import { getAllSelectedPresetIds, hasDelimitedPresetSnippet } from '../../../../packages/opentv-shared/node-presets.ts';
import { computeEstimatedCostUsd } from '../../../../packages/opentv-shared/model-presets.ts';
import { applyImageScenarioToPrompt } from '../../../../packages/opentv-shared/image-scenarios.ts';
import {
  applyNodeOverrides,
  audioGenerationPrompt,
  connectedImageAssets,
  formatWorkflowValidationIssue,
  isWorkflowSource,
  lipsyncInputConflict,
  NodeValidationError,
  normalizeAudioMode,
  normalizeImageMode,
  resolveCanvasVideoMode,
  resolveFirstLastFrameEntries,
  upstreamTextParts,
  validateResolvedNodeInputs,
} from '../../../../packages/opentv-shared/node-validation.ts';
import type {
  AspectRatio,
  AssetRef,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  CanvasNodeData,
  MaterialPreset,
  NodeStatus,
  NodeTake,
  ProjectMetadata,
  ScriptShot,
  StoryEntity,
  WorkflowJob,
  VideoOrder,
} from '../../../../packages/opentv-shared/types.ts';
import { LinkError } from '../providers/link.ts';
import {
  OpenDesignMediaError,
  VideoSubmissionUnknownError,
  type BeforeVideoDispatch,
  type VideoQueueStateEvent,
  type VideoReceipt,
} from '../providers/opendesign.ts';
import { getOpenDesignVideoQueue } from '../providers/opendesign-video-queue.ts';
import { castVoices, compatibleVoice, speechVoices } from '../../../../packages/opentv-shared/speech-voices.ts';
import { emitEvent, type WorkflowOutcome } from '../events.ts';
import {
  buildEditorSrt,
  ffmpegMedia,
  type MediaProbeResult,
} from '../media/ffmpeg.ts';
import { enrichAssetRefsWithDimensions } from '../media/image-dimensions.ts';
import { assertValidMediaInputs, type MediaInputCheckItem } from '../media/validate-media.ts';
import {
  type AudioModelSource,
  prepareAudioModelUpdate,
  reconcileAudioNodeModelUpdate,
} from '../projects/account-models.ts';
import { CanvasRevisionConflictError, type ProjectStore } from '../projects/store.ts';
import {
  type TrackingCaller,
  type TrackingRunScope,
} from '../../../../packages/opentv-shared/tracking-config.ts';
import type { OpenTvTracker, RequestTrackingContext } from '../tracking.ts';

export interface ExecutionTrackingContext {
  ctx?: RequestTrackingContext;
  caller?: TrackingCaller;
  chatId?: string;
  turnId?: string;
  runScope?: TrackingRunScope;
}

export interface GeneratedMediaOutput {
  buffer: Buffer;
  filename?: string;
  mimeType?: string;
  url?: string;
}

export interface NodeModelValidationContext {
  requireProvider?: boolean;
  imagePaths?: string[];
  consistencyImagePaths?: string[];
  missingImageInput?: boolean;
  aspectRatio?: AspectRatio;
  mode?: string;
  audioTrackKind?: 'voiceover' | 'bgm' | 'sfx';
  hasFirstFrame?: boolean;
  hasLastFrame?: boolean;
  hasReferenceImages?: boolean;
  hasVideoInput?: boolean;
  hasAudioInput?: boolean;
}

export interface ProviderGatewayLike extends AudioModelSource {
  /** Adapters with asynchronous discovery check again immediately before submission. */
  checksDispatch?: boolean;
  withWorkflowAccount?<T>(run: () => Promise<T>): Promise<T>;
  reviewFrames?: FrameReviewer;
  reviewVideo?: TakeReviewer;
  preflightAdaptationMedia?(nodes: CanvasNode[], signal?: AbortSignal): Promise<void>;
  validateMediaBindings?(
    nodes: CanvasNode[],
    signal?: AbortSignal,
    contexts?: ReadonlyMap<string, NodeModelValidationContext>,
  ): Promise<void>;
  resolveNodeModelBinding?(input: NodeModelBindingInput): Promise<NodeModelBindingResult>;

  generateText(input: {
    beforeDispatch?: () => Promise<void>;
    model?: string;
    providerId?: string;
    conversationKey?: string;
    prompt: string;
    systemPrompt?: string;
    temperature?: number;
    maxTokens?: number;
    responseFormatJson?: boolean;
    signal?: AbortSignal;
  }): Promise<{
    text: string;
    model: string;
    providerId?: string;
    costUsd?: number;
  }>;

  generateImage(input: {
    beforeDispatch?: () => Promise<void>;
    requiredProviderId?: string;
    model?: string;
    providerId?: string;
    prompt: string;
    negativePrompt?: string;
    aspectRatio?: AspectRatio;
    resolution?: string;
    background?: 'auto' | 'opaque' | 'transparent';
    outscale?: number;
    imagePaths?: string[];
    consistencyImagePaths?: string[];
    seed?: number;
    mode?: string;
    idempotencyKey?: string;
    onProgress?: (progress: number, message?: string) => void;
    signal?: AbortSignal;
  }): Promise<{
    outputs: GeneratedMediaOutput[];
    model: string;
    providerId?: string;
    costUsd?: number;
    imageEdited?: boolean;
  }>;

  recoverVideo?(order: VideoOrder, update: (status: 'succeeded' | 'failed' | 'pending', cost?: number) => Promise<void>): Promise<Buffer | undefined>;
  isOpenDesignVideo?(node: CanvasNode, signal?: AbortSignal): Promise<boolean>;
  generateVideo(input: {
    beforeDispatch?: BeforeVideoDispatch;
    onDispatchRejected?: () => void;
    onTerminalError?: (error: unknown) => void;
    onQueueState?: (state: VideoQueueStateEvent) => Promise<void> | void;
    requiredProviderId?: string;
    onReceipt?: (receipt: VideoReceipt) => Promise<void>;
    onProgress?: (progress: number, message?: string) => void;
    model?: string;
    providerId?: string;
    prompt: string;
    negativePrompt?: string;
    aspectRatio?: AspectRatio;
    resolution?: string;
    durationSec?: number;
    generateAudio?: boolean;
    firstFramePath?: string;
    lastFramePath?: string;
    referenceImagePaths?: string[];
    videoPath?: string;
    audioPath?: string;
    mode?: string;
    nodeMode?: string;
    seed?: number;
    idempotencyKey?: string;
    queueTicket?: number;
    queueMaxConcurrency?: number;
    queueAbortSignal?: AbortSignal;
    onQueueEntered?: () => void;
    signal?: AbortSignal;
  }): Promise<{
    outputs: GeneratedMediaOutput[];
    model: string;
    providerId?: string;
    costUsd?: number;
  }>;

  generateAudio(input: {
    beforeDispatch?: () => Promise<void>;
    requiredProviderId?: string;
    model?: string;
    providerId?: string;
    prompt?: string;
    text?: string;
    voiceId?: string;
    mode?: string;
    audioTrackKind?: 'voiceover' | 'bgm' | 'sfx';
    durationSec?: number;
    idempotencyKey?: string;
    signal?: AbortSignal;
  }): Promise<{
    outputs: GeneratedMediaOutput[];
    model: string;
    voiceId?: string;
    providerId?: string;
    costUsd?: number;
  }>;
}

export interface RunNodeOptions extends ExecutionOptions {
  confirmedVideoOrderId?: string;
  canAccessProject?: ProjectAccess;
  expectedVideoSpecs?: ExpectedVideoSpecs;
  workflowJobId?: string;
  preRegistered?: boolean;
  queueTicket?: number;
  queueMaxConcurrency?: number;
  queueAbortSignal?: AbortSignal;
  onQueueEntered?: () => void;
  onTerminalError?: (error: unknown) => void;
  videoRuns?: Map<string, { count: number; fingerprint: string; job: WorkflowJob }>;
  videoVersionLimit?: number;
  jobId?: string;
  conversationKey?: string;
  idempotencyKey?: string;
  autoCreateWorkflow?: boolean;
  signal?: AbortSignal;
  beginStitchCommit?: () => () => void;
  tracking?: ExecutionTrackingContext;
  frameReview?: FrameReview;
  reportDirection?: (message: string) => void;
  overrides?: {
    model?: string;
    prompt?: string;
    dialogueText?: string;
    aspectRatio?: AspectRatio;
    resolution?: CanvasNode['data']['resolution'];
    durationSec?: number;
    generateAudio?: boolean;
    mode?: string;
    voiceId?: string;
    speakerVoice?: string;
    audioTrackKind?: 'voiceover' | 'bgm' | 'sfx';
  };
}

export interface RunWorkflowOptions extends ExecutionOptions {
  canAccessProject?: ProjectAccess;
  expectedVideoSpecs?: ExpectedVideoSpecs;
  reviewedOverrides?: ReadonlyMap<string, RunChoice>;
  onWorkflowStarted?: (jobId: string) => void;
  all?: boolean;
  signal?: AbortSignal;
  jobId?: string;
  idempotencyKey?: string;
  conversationKey?: string;
  nodeIds?: string[];
  concurrency?: number;
  stopOnError?: boolean;
  tracking?: ExecutionTrackingContext;
}

function preserveShotNodeBindings(
  prevShots: ScriptShot[] | undefined,
  nextShots: ScriptShot[],
  canvasNodes: CanvasNode[],
): ScriptShot[] {
  if (!prevShots?.length) return nextShots;
  const nodeIds = new Set(canvasNodes.map((n) => n.id));
  const sameCount = prevShots.length === nextShots.length;
  return nextShots.map((shot, idx) => {
    const matched =
      prevShots.find((p) => p.index === shot.index) ?? (sameCount ? prevShots[idx] : undefined);
    if (!matched) return shot;
    const next: ScriptShot = { ...shot };
    if (matched.imageNodeId && nodeIds.has(matched.imageNodeId)) {
      next.imageNodeId = matched.imageNodeId;
    }
    if (matched.videoNodeId && nodeIds.has(matched.videoNodeId)) {
      next.videoNodeId = matched.videoNodeId;
    }
    const nextHasDialogue = Boolean(shot.dialogue?.trim());
    const prevHadDialogue = Boolean(matched.dialogue?.trim());
    if (matched.audioNodeId && nodeIds.has(matched.audioNodeId) && (nextHasDialogue || !prevHadDialogue)) {
      next.audioNodeId = matched.audioNodeId;
    }
    return next;
  });
}

// Empty slots advance subtitle timing through clips without a corresponding shot.
type EditorShot = Partial<ScriptShot>;

function resolveEditorShots(
  canvas: CanvasDocument,
  connectedShots: ScriptShot[],
  clipNodeIds: Array<string | undefined>,
): EditorShot[] {
  const clipIndex = new Map<string, number>();
  clipNodeIds.forEach((id, index) => {
    if (id && !clipIndex.has(id)) clipIndex.set(id, index);
  });

  // A direct script is an explicit selection. Otherwise use the director's
  // clip bindings or an actual script → image → video dependency (templates).
  const matched = new Map<number, ScriptShot>();
  const bind = (shot: ScriptShot, position?: number) => {
    const index = shot.videoNodeId || shot.imageNodeId
      ? clipIndex.get(shot.videoNodeId ?? '') ?? clipIndex.get(shot.imageNodeId ?? '')
      : position;
    if (index !== undefined && index < clipNodeIds.length && !matched.has(index)) {
      matched.set(index, shot);
    }
  };
  if (connectedShots.length) {
    connectedShots.forEach(bind);
  } else {
    const visualIds = new Set(canvas.nodes.filter(n => n.type === 'image' || n.type === 'video').map(n => n.id));
    const children = new Map<string, string[]>();
    for (const { source, target } of canvas.edges) {
      if (!visualIds.has(target)) continue;
      if (!children.has(source)) children.set(source, []);
      children.get(source)!.push(target);
    }

    const inferred = new Map<number, ScriptShot | null>();
    for (const node of canvas.nodes) {
      if (node.type !== 'director' && node.type !== 'script' && node.type !== 'text') continue;
      const shots = node.data.scriptShots;
      if (!shots?.length) continue;
      if (shots.some(s => s.videoNodeId || s.imageNodeId)) {
        for (const shot of shots) bind(shot);
        continue;
      }
      const reachable = new Set([node.id]);
      for (const id of reachable) {
        for (const child of children.get(id) ?? []) reachable.add(child);
      }
      let position = 0;
      clipNodeIds.forEach((id, index) => {
        if (!id || !reachable.has(id)) return;
        const shot = shots[position++];
        // Never guess between two scripts that both feed this clip.
        if (shot) inferred.set(index, inferred.has(index) ? null : shot);
      });
    }
    for (const [index, shot] of inferred) {
      if (shot && !matched.has(index)) matched.set(index, shot);
    }
  }
  return matched.size ? clipNodeIds.map((_, i) => matched.get(i) ?? {}) : [];
}

function extFromMime(mimeType: string | undefined, fallbackExt: string): string {
  if (!mimeType) return fallbackExt;
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return '.png';
  if (lower.includes('jpeg') || lower.includes('jpg')) return '.jpg';
  if (lower.includes('webp')) return '.webp';
  if (lower.includes('mp4')) return '.mp4';
  if (lower.includes('webm')) return '.webm';
  if (lower.includes('mpeg') || lower.includes('mp3')) return '.mp3';
  if (lower.includes('wav')) return '.wav';
  if (lower.includes('ogg')) return '.ogg';
  return fallbackExt;
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    const firstBracket = candidate.indexOf('[');
    const lastBracket = candidate.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      return JSON.parse(candidate.slice(firstBracket, lastBracket + 1));
    }
    throw new Error('Director LLM output did not contain valid JSON');
  }
}

function parseShotsFromLlm(raw: string): {
  title?: string;
  shots: ScriptShot[];
} {
  const parsed = extractJsonObject(raw) as
    | { title?: string; shots?: Array<Record<string, unknown>> }
    | Array<Record<string, unknown>>;

  const rawShots = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.shots)
      ? parsed.shots
      : [];

  const shots: ScriptShot[] = rawShots.map((item, idx) => ({
    id: String(item.id || `shot-${idx + 1}`),
    index: Number(item.index ?? idx + 1),
    title: String(item.title || `镜头 ${idx + 1}`),
    scene: String(item.scene || item.description || item.visualPrompt || ''),
    camera: item.camera ? String(item.camera) : undefined,
    lighting: item.lighting ? String(item.lighting) : undefined,
    characters: Array.isArray(item.characters)
      ? item.characters.map(String)
      : undefined,
    visualPrompt: String(
      item.visualPrompt || item.visual_prompt || item.scene || item.prompt || '',
    ),
    motionPrompt: item.motionPrompt
      ? String(item.motionPrompt)
      : item.motion_prompt
        ? String(item.motion_prompt)
        : undefined,
    dialogue: item.dialogue ? String(item.dialogue) : undefined,
    sfxPrompt: item.sfxPrompt
      ? String(item.sfxPrompt)
      : item.sfx_prompt
        ? String(item.sfx_prompt)
        : undefined,
    durationSec: Math.max(2, Math.min(12, Number(item.durationSec ?? item.duration ?? 5) || 5)),
  }));

  if (shots.length === 0) {
    throw new Error('No shots returned in director JSON');
  }

  return {
    title: !Array.isArray(parsed) && parsed.title ? String(parsed.title) : undefined,
    shots,
  };
}

export { NodeValidationError };

function cancellationMessage(job?: WorkflowJob) {
  return job?.videoTask || job?.videoDispatch
    ? '仅停止本地等待，仍可能扣费 / Stopped locally. Charges may still apply.'
    : '已取消';
}

function hasNodeOutput(node: CanvasNode): boolean {
  return Boolean(
    (node.data.outputAssets && node.data.outputAssets.length > 0) ||
      (typeof node.data.outputText === 'string' && node.data.outputText.length > 0),
  );
}

function settledIdleStatus(node: CanvasNode): NodeStatus {
  return hasNodeOutput(node) ? 'completed' : 'idle';
}

type CanvasTransitionKind = 'transient' | 'reconcile' | 'node_output' | 'graph_mutation';

interface CanvasTransition {
  toRevision: string;
  kind: CanvasTransitionKind;
  touchedNodeIds: ReadonlySet<string>;
  runId?: string;
}

const TRANSIENT_NODE_DATA_KEYS = new Set([
  'status',
  'lastJobId',
  'lastDurationMs',
  'errorMessage',
  'errorCode',
  'stale',
  'staleReason',
  'staleSince',
  'adaptFrameReview',
]);

function classifyNodeStatusPatch(_status: NodeStatus, extra: Partial<CanvasNode['data']>): CanvasTransitionKind {
  for (const key of Object.keys(extra)) {
    if (!TRANSIENT_NODE_DATA_KEYS.has(key)) return 'node_output';
  }
  return 'transient';
}

export interface JobRetention { ttlMs?: number; maxFinished?: number }

export class WorkflowExecutor {
  private retention: JobRetention;
  private finished = new Map<string, NodeJS.Timeout>();
  private managed = new Map<string, WorkflowOutcome | undefined>();
  private settled = new Map<string, WorkflowJob>(); // Final state of an HTTP job until finishJob.
  onForget?: (id: string) => void;

  private store: ProjectStore;
  private providers: ProviderGatewayLike;
  private tracker?: OpenTvTracker;
  private readonly onFailure?: (error: unknown) => void;
  private jobs: Map<string, WorkflowJob> = new Map();
  private cancelledJobs: Set<string> = new Set();
  private abortControllers: Map<string, AbortController> = new Map();
  private activeNodeJobs: Map<string, string> = new Map();
  private nodeAttemptCounts: Map<string, number> = new Map();
  private readonly canvasWriteQueues = new Map<string, Promise<void>>();
  private readonly canvasTransitions = new Map<string, Map<string, CanvasTransition>>();
  private jobSeq = 0;

  constructor(
    store: ProjectStore,
    providers: ProviderGatewayLike,
    retention: JobRetention = {},
    tracker?: OpenTvTracker,
    onFailure?: (error: unknown) => void,
  ) {
    this.onFailure = onFailure;
    this.retention = retention;
    this.store = store;
    this.providers = providers;
    this.tracker = tracker;
  }

  private canvasScopeKey(projectId: string, canvasId: string): string {
    return `${projectId}:${canvasId}`;
  }

  private hasActiveJobsOnCanvas(projectId: string, canvasId: string): boolean {
    const prefix = `${projectId}:${canvasId}:`;
    for (const key of this.activeNodeJobs.keys()) {
      if (key.startsWith(prefix)) return true;
    }
    return false;
  }

  private withCanvasWriteQueue<T>(projectId: string, canvasId: string, fn: () => Promise<T>): Promise<T> {
    const key = this.canvasScopeKey(projectId, canvasId);
    const prev = this.canvasWriteQueues.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tail = next.then(() => undefined, () => undefined);
    this.canvasWriteQueues.set(key, tail);
    return next.finally(() => {
      if (this.canvasWriteQueues.get(key) === tail) {
        this.canvasWriteQueues.delete(key);
      }
    });
  }

  private recordCanvasTransition(
    projectId: string,
    canvasId: string,
    fromRevision: string | undefined,
    toRevision: string | undefined,
    kind: CanvasTransitionKind,
    touchedNodeIds: Iterable<string>,
    runId?: string,
  ): void {
    if (!fromRevision || !toRevision || fromRevision === toRevision) return;
    const key = this.canvasScopeKey(projectId, canvasId);
    let ledger = this.canvasTransitions.get(key);
    if (!ledger) {
      ledger = new Map();
      this.canvasTransitions.set(key, ledger);
    }
    ledger.set(fromRevision, {
      toRevision,
      kind,
      touchedNodeIds: new Set(touchedNodeIds),
      runId,
    });
    while (ledger.size > 64) {
      const oldest = ledger.keys().next().value;
      if (oldest === undefined) break;
      ledger.delete(oldest);
    }
  }

  private computeProtectedNodeIds(canvas: CanvasDocument, targetNodeIds: Iterable<string>): Set<string> {
    const incoming = new Map<string, string[]>();
    for (const edge of canvas.edges) {
      const list = incoming.get(edge.target) ?? [];
      list.push(edge.source);
      incoming.set(edge.target, list);
    }
    const protectedIds = new Set<string>(targetNodeIds);
    const stack = [...protectedIds];
    while (stack.length > 0) {
      const current = stack.pop()!;
      for (const source of incoming.get(current) ?? []) {
        if (!protectedIds.has(source)) {
          protectedIds.add(source);
          stack.push(source);
        }
      }
    }
    return protectedIds;
  }

  private canFastForwardRevision(
    projectId: string,
    canvasId: string,
    fromRevision: string,
    toRevision: string,
    scope: {
      runId: string;
      targetNodeIds: ReadonlySet<string>;
      protectedNodeIds: ReadonlySet<string>;
      transientOnly?: boolean;
    },
  ): boolean {
    if (fromRevision === toRevision) return true;
    const ledger = this.canvasTransitions.get(this.canvasScopeKey(projectId, canvasId));
    if (!ledger) return false;
    let current = fromRevision;
    const visited = new Set<string>([current]);
    for (let steps = 0; steps < 64; steps++) {
      const hop = ledger.get(current);
      if (!hop) return false;
      if (hop.kind === 'graph_mutation') return false;
      if (hop.kind === 'reconcile') {
        current = hop.toRevision;
        if (current === toRevision) return true;
        if (visited.has(current)) return false;
        visited.add(current);
        continue;
      }
      if (scope.transientOnly && hop.kind !== 'transient') return false;
      if (hop.kind === 'node_output' && hop.runId !== scope.runId) {
        for (const id of hop.touchedNodeIds) {
          if (scope.protectedNodeIds.has(id)) return false;
        }
      }
      if (hop.kind === 'transient' && hop.runId !== scope.runId) {
        for (const id of hop.touchedNodeIds) {
          if (scope.targetNodeIds.has(id)) return false;
        }
      }
      current = hop.toRevision;
      if (current === toRevision) return true;
      if (visited.has(current)) return false;
      visited.add(current);
    }
    return false;
  }

  listJobs(projectId?: string): WorkflowJob[] {
    const all = [...this.jobs.values()];
    const filtered = projectId
      ? all.filter((j) => j.projectId === projectId)
      : all;
    return filtered.sort(
      (a, b) =>
        new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime(),
    );
  }

  getJob(jobId: string): WorkflowJob | undefined {
    return this.jobs.get(jobId);
  }

  cancelJob(jobId: string): boolean {
    const job = this.jobs.get(jobId);
    if (!job || job.cancellable === false || (job.status !== 'queued' && job.status !== 'running')) {
      return false;
    }
    const activeChildren = job.kind === 'workflow'
      ? [...this.jobs.values()].filter(child => child.workflowJobId === jobId && !child.finishedAt)
      : [];
    const dispatchedChildren = activeChildren.filter(child => Boolean(child.videoDispatch || child.videoTask));
    const queuedChildren = activeChildren.filter(child => child.status === 'queued' && !child.videoDispatch && !child.videoTask);
    const video = job.kind === 'workflow' ? dispatchedChildren[0] : job;
    this.cancelledJobs.add(jobId);
    const controller = this.abortControllers.get(jobId);
    if (controller && !controller.signal.aborted) {
      controller.abort(new Error('Job cancelled by user'));
    }
    if (job.kind === 'workflow') {
      for (const child of activeChildren) {
        this.cancelledJobs.add(child.id);
        const childCtrl = this.abortControllers.get(child.id);
        if (childCtrl && !childCtrl.signal.aborted) {
          childCtrl.abort(new Error('Workflow cancelled by user'));
        }
      }
    }
    const updated: WorkflowJob = {
      ...job,
      seq: ++this.jobSeq,
      status: 'cancelled',
      finishedAt: new Date().toISOString(),
      queueAhead: undefined,
      queueReason: undefined,
      videoTask: video?.videoTask,
      videoDispatch: video?.videoDispatch && { ...video.videoDispatch, status: 'stopped' },
      ...(job.kind === 'workflow'
        ? {
            cancelledSummary: {
              cancelledQueued: queuedChildren.length,
              stoppedDispatched: dispatchedChildren.length,
            },
          }
        : {}),
      message: cancellationMessage(video),
    };
    this.jobs.set(jobId, updated);
    emitEvent({
      type: 'job:progress',
      projectId: job.projectId,
      canvasId: job.canvasId,
      nodeId: job.nodeId,
      jobId,
      payload: { job: updated },
    });
    return true;
  }

  private retain(id: string) {
    if (this.managed.has(id) || this.finished.has(id)) return;
    const timer = setTimeout(() => this.forgetJob(id), this.retention.ttlMs ?? 900_000);
    this.finished.set(id, timer.unref());
    while (this.finished.size > Math.max(1, this.retention.maxFinished ?? 256)) {
      this.forgetJob(this.finished.keys().next().value!);
    }
  }

  close(drained?: Promise<void>) {
    for (const controller of this.abortControllers.values()) controller.abort();
    const forget = () => this.finished.forEach((_, id) => this.forgetJob(id));
    if (!drained) return forget();
    this.finished.forEach(clearTimeout);
    return drained.finally(forget);
  }

  forgetJob(id: string): void {
    clearTimeout(this.finished.get(id));
    this.finished.delete(id);
    this.onForget?.(id);
    this.jobs.delete(id);
    this.settled.delete(id);
    this.cancelledJobs.delete(id);
    this.abortControllers.delete(id);
  }

  reportProgress(id: string, progress: number, message: string, cancellable?: boolean) {
    const job = this.jobs.get(id);
    if (!job || job.finishedAt) return;
    this.upsertJob({ ...job, progress, message, cancellable, status: 'running' });
  }

  submitJob(job: WorkflowJob, controller: AbortController) {
    this.managed.set(job.id, undefined);
    this.abortControllers.set(job.id, controller);
    return this.upsertJob(job);
  }

  settledJob = (id: string) => this.settled.get(id) ?? this.jobs.get(id);

  // HTTP completion is published only once its result is readable.
  finishJob(job: WorkflowJob) {
    const outcome = this.managed.get(job.id);
    this.managed.delete(job.id);
    this.settled.delete(job.id);
    this.abortControllers.delete(job.id);
    this.upsertJob(job, outcome);
    this.retain(job.id);
  }

  private upsertJob(job: WorkflowJob, outcome?: WorkflowOutcome): WorkflowJob {
    if (outcome && this.managed.has(job.id)) this.managed.set(job.id, outcome);
    if (job.finishedAt && this.managed.has(job.id)) return this.settled.set(job.id, job), job;
    const current = this.jobs.get(job.id);
    if (current?.status === 'cancelled') {
      if (job.finishedAt) this.retain(job.id);
      return current;
    }
    const stamped: WorkflowJob = { ...job, seq: ++this.jobSeq };
    if (stamped.finishedAt) this.retain(stamped.id);
    this.jobs.set(stamped.id, stamped);
    if (stamped.status === 'error' && current?.status !== 'error') this.onFailure?.(stamped.error);
    emitEvent({
      type: 'job:progress',
      projectId: stamped.projectId,
      canvasId: stamped.canvasId,
      nodeId: stamped.nodeId,
      jobId: stamped.id,
      payload: { job: stamped },
    }, outcome);
    return stamped;
  }

  private nodeExecutionKey(projectId: string, canvasId: string, nodeId: string): string {
    return `${projectId}:${canvasId}:${nodeId}`;
  }

  private readonly nodeTakeSelectionSeq = new Map<string, number>();

  isNodeRunning(projectId: string, canvasId: string, nodeId: string): boolean {
    return this.activeNodeJobs.has(this.nodeExecutionKey(projectId, canvasId, nodeId));
  }

  mergeClientCanvasNodes(existing: CanvasDocument, incomingNodes: CanvasNode[]): CanvasNode[] {
    const existingById = new Map(existing.nodes.map((n) => [n.id, n]));
    return incomingNodes.map((incoming) => {
      const prev = existingById.get(incoming.id);
      if (!prev) return incoming;
      const incomingClaimsActive =
        incoming.data.status === 'running' || incoming.data.status === 'queued';
      if (incomingClaimsActive && !this.isNodeRunning(existing.projectId, existing.id, incoming.id)) {
        const recoveredStatus: NodeStatus =
          prev.data.status === 'running' || prev.data.status === 'queued'
            ? 'idle'
            : prev.data.status;
        return {
          ...incoming,
          data: {
            ...incoming.data,
            status: recoveredStatus,
            errorMessage: prev.data.errorMessage,
            errorCode: prev.data.errorCode,
            lastJobId: prev.data.lastJobId,
            ...(prev.data.outputAssets !== undefined ? { outputAssets: prev.data.outputAssets } : {}),
            ...(prev.data.outputText !== undefined ? { outputText: prev.data.outputText } : {}),
            ...(prev.data.takeHistory !== undefined ? { takeHistory: prev.data.takeHistory } : {}),
            ...(prev.data.activeTakeIndex !== undefined ? { activeTakeIndex: prev.data.activeTakeIndex } : {}),
            ...(prev.data.lastCostUsd !== undefined ? { lastCostUsd: prev.data.lastCostUsd } : {}),
            ...(prev.data.lastDurationMs !== undefined ? { lastDurationMs: prev.data.lastDurationMs } : {}),
          },
        };
      }
      return incoming;
    });
  }

  async reconcileCanvasExecutionState(canvas: CanvasDocument): Promise<CanvasDocument> {
    const stuckIds = canvas.nodes
      .filter(
        (n) =>
          (n.data.status === 'running' || n.data.status === 'queued') &&
          !this.isNodeRunning(canvas.projectId, canvas.id, n.id),
      )
      .map((n) => n.id);
    if (stuckIds.length === 0) return canvas;

    const stuckSet = new Set(stuckIds);
    const { canvas: repaired } = await this.withCanvasWriteQueue(
      canvas.projectId,
      canvas.id,
      async () => {
        let beforeRev: string | undefined;
        const result = await this.store.mutateCanvas<string[]>(
          canvas.projectId,
          canvas.id,
          (latest) => {
            beforeRev = latest.revision;
            const repairedIds: string[] = [];
            const nextNodes = latest.nodes.map((n) => {
              if (
                !stuckSet.has(n.id) ||
                (n.data.status !== 'running' && n.data.status !== 'queued') ||
                this.isNodeRunning(latest.projectId, latest.id, n.id)
              ) {
                return n;
              }
              repairedIds.push(n.id);
              const lastJob = n.data.lastJobId ? this.jobs.get(n.data.lastJobId) : undefined;
              if (lastJob?.status === 'error') {
                return {
                  ...n,
                  data: {
                    ...n.data,
                    status: 'error' as NodeStatus,
                    errorMessage: lastJob.error || lastJob.message || n.data.errorMessage,
                  },
                };
              }
              if (lastJob?.status === 'completed') {
                return {
                  ...n,
                  data: {
                    ...n.data,
                    status: 'completed' as NodeStatus,
                    errorMessage: undefined,
                  },
                };
              }
              return {
                ...n,
                data: {
                  ...n.data,
                  status: settledIdleStatus(n),
                  errorMessage: undefined,
                },
              };
            });
            if (repairedIds.length === 0) {
              return { patch: {}, meta: [] };
            }
            return {
              patch: { nodes: nextNodes },
              meta: repairedIds,
            };
          },
        );
        if (result.meta.length > 0) {
          this.recordCanvasTransition(
            canvas.projectId,
            canvas.id,
            beforeRev,
            result.canvas.revision,
            'reconcile',
            result.meta,
          );
        }
        return result;
      },
    );
    return repaired;
  }

  private async setNodeStatus(
    projectId: string,
    canvasId: string,
    nodeId: string,
    status: NodeStatus | ((existing: CanvasNode) => NodeStatus),
    extra: Partial<CanvasNode['data']> = {},
    expectedJobId?: string,
    revision = new ExecutionRevision(),
    runId?: string,
  ): Promise<CanvasDocument> {
    const { canvas, meta } = await this.withCanvasWriteQueue(projectId, canvasId, async () => {
      let beforeRev: string | undefined;
      let transitionKind: CanvasTransitionKind = 'transient';
      const result = await revision.write(expectedRevision =>
        this.store.mutateCanvas<{ updatedNode: CanvasNode | null; resolvedStatus?: NodeStatus }>(
          projectId,
          canvasId,
          (latest) => {
            beforeRev = latest.revision;
            const idx = latest.nodes.findIndex((n) => n.id === nodeId);
            if (idx === -1) {
              throw new Error(`Node not found: ${nodeId}`);
            }
            const existing = latest.nodes[idx];
            if (
              expectedJobId &&
              existing.data.lastJobId &&
              existing.data.lastJobId !== expectedJobId
            ) {
              return { patch: {}, meta: { updatedNode: null } };
            }
            const resolvedStatus = typeof status === 'function' ? status(existing) : status;
            transitionKind = classifyNodeStatusPatch(resolvedStatus, extra);
            const merged: CanvasNode = {
              ...existing,
              data: {
                ...existing.data,
                status: resolvedStatus,
                errorCode: undefined,
                ...extra,
              },
            };
            const nodes = [...latest.nodes];
            nodes[idx] = merged;
            return { patch: { nodes }, meta: { updatedNode: merged, resolvedStatus } };
          },
          { expectedRevision },
        ),
      );
      if (result.meta.updatedNode) {
        this.recordCanvasTransition(
          projectId,
          canvasId,
          beforeRev,
          result.canvas.revision,
          transitionKind,
          [nodeId],
          runId,
        );
      }
      return result;
    });
    const updatedNode = meta.updatedNode;
    if (updatedNode) {
      emitEvent({
        type: 'node:updated',
        projectId,
        canvasId,
        nodeId,
        payload: { node: updatedNode },
      });
      emitEvent({
        type: 'canvas:updated',
        projectId,
        canvasId,
        payload: { canvas },
      });
    }
    return canvas;
  }

  private async setNodesTransientStatus(
    projectId: string,
    canvasId: string,
    updates: ReadonlyMap<
      string,
      {
        status: NodeStatus | ((existing: CanvasNode) => NodeStatus);
        extra?: Partial<CanvasNode['data']>;
        expectedJobId?: string;
      }
    >,
    revision = new ExecutionRevision(),
    runId?: string,
  ): Promise<CanvasDocument> {
    if (updates.size === 0) return this.store.getCanvas(projectId, canvasId);
    const { canvas, meta: updatedNodes } = await this.withCanvasWriteQueue(projectId, canvasId, async () => {
      let beforeRev: string | undefined;
      const result = await revision.write(expectedRevision =>
        this.store.mutateCanvas<CanvasNode[]>(
          projectId,
          canvasId,
          (latest) => {
            beforeRev = latest.revision;
            const changed: CanvasNode[] = [];
            const nodes = latest.nodes.map((existing) => {
              const spec = updates.get(existing.id);
              if (!spec) return existing;
              if (
                spec.expectedJobId &&
                existing.data.lastJobId &&
                existing.data.lastJobId !== spec.expectedJobId
              ) {
                return existing;
              }
              const nextStatus = typeof spec.status === 'function' ? spec.status(existing) : spec.status;
              const merged: CanvasNode = {
                ...existing,
                data: {
                  ...existing.data,
                  status: nextStatus,
                  errorCode: undefined,
                  ...(spec.extra ?? {}),
                },
              };
              changed.push(merged);
              return merged;
            });
            return { patch: changed.length > 0 ? { nodes } : {}, meta: changed };
          },
          { expectedRevision },
        ),
      );
      if (result.meta.length > 0) {
        this.recordCanvasTransition(
          projectId,
          canvasId,
          beforeRev,
          result.canvas.revision,
          'transient',
          result.meta.map((n) => n.id),
          runId,
        );
      }
      return result;
    });
    if (updatedNodes.length > 0) {
      for (const node of updatedNodes) {
        emitEvent({
          type: 'node:updated',
          projectId,
          canvasId,
          nodeId: node.id,
          payload: { node },
        });
      }
      emitEvent({
        type: 'canvas:updated',
        projectId,
        canvasId,
        payload: { canvas },
      });
    }
    return canvas;
  }

  private async propagateDownstreamStale(
    projectId: string,
    canvas: CanvasDocument,
    sourceNodeId: string,
    reason: string,
    revision = new ExecutionRevision(),
    runId?: string,
  ): Promise<{ canvas: CanvasDocument; staleIds: string[] }> {
    const preview = markDownstreamStale(
      canvas.nodes,
      canvas.edges,
      [sourceNodeId],
      reason,
    );
    if (preview.staleIds.length === 0) {
      return { canvas, staleIds: [] };
    }

    const { canvas: updatedCanvas, meta: staleIds } = await this.withCanvasWriteQueue(
      projectId,
      canvas.id,
      async () => {
        let beforeRev: string | undefined;
        const result = await revision.write(expectedRevision =>
          this.store.mutateCanvas(
            projectId,
            canvas.id,
            (latestCanvas) => {
              beforeRev = latestCanvas.revision;
              const marked = markDownstreamStale(
                latestCanvas.nodes,
                latestCanvas.edges,
                [sourceNodeId],
                reason,
              );
              return {
                patch: marked.staleIds.length > 0 ? { nodes: marked.nodes } : {},
                meta: marked.staleIds,
              };
            },
            { expectedRevision },
          ),
        );
        if (result.meta.length > 0) {
          this.recordCanvasTransition(
            projectId,
            canvas.id,
            beforeRev,
            result.canvas.revision,
            'transient',
            result.meta,
            runId,
          );
        }
        return result;
      },
    );

    for (const staleId of staleIds) {
      const staleNode = updatedCanvas.nodes.find((n) => n.id === staleId);
      if (staleNode) {
        emitEvent({
          type: 'node:updated',
          projectId,
          canvasId: updatedCanvas.id,
          nodeId: staleId,
          payload: { node: staleNode },
        });
      }
    }

    return { canvas: updatedCanvas, staleIds };
  }

  private async resolvePresetSnippets(node: CanvasNode): Promise<string[]> {
    const ids = getAllSelectedPresetIds(node.data.presets);
    if (ids.length === 0) return [];
    const materials = await this.store.listMaterials();
    const byId = new Map<string, MaterialPreset>(materials.map((m) => [m.id, m]));
    return ids
      .map((id) => byId.get(id)?.promptSnippet)
      .filter((s): s is string => Boolean(s));
  }

  private async resolveConsistencyContext(
    project: ProjectMetadata,
    canvas: CanvasDocument,
    node: CanvasNode,
    plannedUpstreamNodeIds?: ReadonlySet<string>,
    canAccessProject?: ProjectAccess,
  ): Promise<{
    promptSnippets: string[];
    refImagePaths: string[];
    pathMeta: Map<string, { label: string; relativePath: string }>;
    missingRef?: boolean;
    missingMediaItems: MediaInputCheckItem[];
  }> {
    const lock = canvas.consistencyLock;
    const pathMeta = new Map<string, { label: string; relativePath: string }>();
    if (!lock?.locked || (node.type !== 'image' && node.type !== 'video')) {
      return { promptSnippets: [], refImagePaths: [], pathMeta, missingMediaItems: [] };
    }

    const promptSnippets: string[] = [];
    const refImagePaths: string[] = [];
    const missingMediaItems: MediaInputCheckItem[] = [];
    let missingRef = false;
    const seenPaths = new Set<string>();

    const pushAssetPath = async (relativePath?: string, label?: string, owner = project.id) => {
      if (!relativePath) return;
      const displayLabel = label?.trim() || path.basename(relativePath);
      try {
        const abs = await resolveInputAsset(this.store, owner, relativePath, canAccessProject);
        if (!existsSync(abs)) {
          missingRef = true;
          missingMediaItems.push({
            absPath: abs,
            kind: 'image',
            label: displayLabel,
            relativePath,
            forcedReason: 'missing',
          });
        }
        if (!seenPaths.has(abs)) {
          seenPaths.add(abs);
          refImagePaths.push(abs);
          pathMeta.set(abs, { label: displayLabel, relativePath });
        }
      } catch (error) {
        missingRef = true;
        missingMediaItems.push({
          absPath: relativePath,
          kind: 'image',
          label: displayLabel,
          relativePath,
          forcedReason: unresolvedInputReason(error),
        });
      }
    };

    const materials = await this.store.listMaterials();
    const materialById = new Map<string, MaterialPreset>(
      materials.map((m) => [m.id, m]),
    );

    if (lock.stylePrompt?.trim()) {
      promptSnippets.push(lock.stylePrompt.trim());
    }
    if (lock.styleId && materialById.get(lock.styleId)?.promptSnippet) {
      promptSnippets.push(materialById.get(lock.styleId)!.promptSnippet);
    }
    if (lock.paletteId && materialById.get(lock.paletteId)?.promptSnippet) {
      promptSnippets.push(materialById.get(lock.paletteId)!.promptSnippet);
    }

    const entitiesById = new Map(
      (project.entities ?? []).map((e) => [e.id, e]),
    );
    const canvasNodesById = new Map(canvas.nodes.map((n) => [n.id, n]));

    for (const charId of lock.characterIds ?? []) {
      const entity = entitiesById.get(charId);
      if (entity) {
        if (entity.visualPrompt?.trim()) {
          promptSnippets.push(`${entity.name}: ${entity.visualPrompt.trim()}`);
        }
        await pushAssetPath(entity.refAssetPath, entity.name);
        if (entity.refNodeId) {
          const refNode = canvasNodesById.get(entity.refNodeId);
          if (refNode?.type === 'image' && plannedUpstreamNodeIds?.has(refNode.id)) {
            refImagePaths.push(`__planned_image__:${refNode.id}`);
            continue;
          }
          for (const out of refNode?.data.outputAssets ?? []) {
            if (out.kind === 'image') {
              await pushAssetPath(out.relativePath, out.name, out.sourceProjectId);
            }
          }
        }
        continue;
      }

      const mat = materialById.get(charId);
      if (mat?.promptSnippet) {
        promptSnippets.push(mat.promptSnippet);
      }
    }

    return { promptSnippets, refImagePaths, pathMeta, missingRef, missingMediaItems };
  }

  private async collectUpstreamInputs(
    project: ProjectMetadata,
    canvas: CanvasDocument,
    node: CanvasNode,
    plannedUpstreamNodeIds?: ReadonlySet<string>,
    canAccessProject?: ProjectAccess,
    signal?: AbortSignal,
  ): Promise<{
    promptParts: string[];
    shots: EditorShot[];
    directImagePaths: string[];
    missingImageInput: boolean;
    directFirstFramePath?: string;
    directLastFramePath?: string;
    referenceImagePaths: string[];
    videoClipPaths: Array<{ path: string; durationSec?: number; nodeId?: string }>;
    visualClips: Array<{ path: string; durationSec?: number }>;
    audioTracks: Array<{
      path: string;
      role?: 'voiceover' | 'bgm' | 'sfx';
      startSec?: number;
      volume?: number;
    }>;
    pathMeta: Map<string, { label: string; relativePath: string }>;
    missingDirectImages: MediaInputCheckItem[];
    missingConsistencyImages: MediaInputCheckItem[];
    missingVideos: MediaInputCheckItem[];
    missingAudios: MediaInputCheckItem[];
    unreadyUpstreamVideoNodes: Array<{
      id: string;
      label: string;
      status: string;
      errorMessage?: string;
    }>;
  }> {
    const projectId = project.id;
    canvas = await localizeTemplateInputs(this.store, project, canvas, node, plannedUpstreamNodeIds, canAccessProject, signal);
    const byId = new Map(canvas.nodes.map((n) => [n.id, n]));
    const incomingEntries = canvas.edges
      .filter((e) => e.target === node.id)
      .map((edge) => ({ edge, source: byId.get(edge.source) }))
      .filter((entry): entry is { edge: CanvasEdge; source: CanvasNode } => Boolean(entry.source))
      .sort((a, b) => {
        if (node.type === 'image') return canvas.nodes.indexOf(a.source) - canvas.nodes.indexOf(b.source);
        const dy = a.source.position.y - b.source.position.y;
        if (Math.abs(dy) > 20) return dy;
        const dx = a.source.position.x - b.source.position.x;
        if (dx !== 0) return dx;
        return a.edge.id.localeCompare(b.edge.id);
      });

    const promptParts = upstreamTextParts(incomingEntries, plannedUpstreamNodeIds);
    const connectedShots: ScriptShot[] = [];
    const imageEntries: Array<{ ref: AssetRef; targetHandle?: string; orderIdx: number }> = [];
    let missingImageInput = false;
    const videoAssets: Array<{ ref: AssetRef; node: CanvasNode; orderIdx: number }> = [];
    const unreadyUpstreamVideoNodes: Array<{
      id: string;
      label: string;
      status: string;
      errorMessage?: string;
    }> = [];
    const seenUnreadyVideoIds = new Set<string>();
    const audioAssets: Array<{ ref: AssetRef; node: CanvasNode }> = [];
    const seenTextNodeIds = new Set<string>();
    const seenVideoKeys = new Set<string>();
    const seenAudioKeys = new Set<string>();
    const plannedImageEntries: Array<{ path: string; ref: AssetRef; targetHandle?: string; orderIdx: number }> = [];
    const plannedVideoPaths: Array<{ path: string; durationSec?: number; orderIdx: number }> = [];
    const plannedAudioTracks: Array<{
      path: string;
      role?: 'voiceover' | 'bgm' | 'sfx';
      startSec?: number;
      volume?: number;
    }> = [];

    for (let entryIdx = 0; entryIdx < incomingEntries.length; entryIdx++) {
      const { edge, source: up } = incomingEntries[entryIdx];
      const targetHandle = edge.targetHandle?.trim() || undefined;
      const willRunUpstream = Boolean(plannedUpstreamNodeIds?.has(up.id));

      if (up.type === 'text' || up.type === 'script' || up.type === 'director') {
        if (!seenTextNodeIds.has(up.id)) {
          seenTextNodeIds.add(up.id);
          if (up.data.scriptShots?.length) {
            connectedShots.push(...up.data.scriptShots);
          }
        }
      }
      const imageAssets = connectedImageAssets(up, node.type, targetHandle);
      if (imageAssets) {
        if (!willRunUpstream && node.type === 'image') {
          if ((up.type === 'image' && !up.data.outputAssets?.length) || !imageAssets.some(ref => ref.kind === 'image')) missingImageInput = true;
        }
        if (willRunUpstream) {
          plannedImageEntries.push({
            path: `__planned_image__:${up.id}`,
            ref: {
              id: `__planned_image__:${up.id}`,
              relativePath: '',
              kind: 'image',
              name: up.data.label || up.id,
              createdAt: '',
            },
            targetHandle,
            orderIdx: entryIdx,
          });
        } else {
          for (const ref of imageAssets) {
            if (ref.kind === 'image') {
              imageEntries.push({ ref, targetHandle, orderIdx: entryIdx });
            }
          }
        }
      }
      if (up.type === 'video' || up.type === 'editor') {
        if (willRunUpstream) {
          const key = `__planned_video__:${up.id}`;
          if (!seenVideoKeys.has(key)) {
            seenVideoKeys.add(key);
            plannedVideoPaths.push({
              path: key,
              durationSec: up.data.durationSec,
              orderIdx: entryIdx,
            });
          }
        } else {
          const refs = up.data.outputAssets?.length
            ? up.data.outputAssets
            : up.data.inputAssets ?? [];
          const videoRefs = refs.filter((r) => r.kind === 'video');
          if (
            node.type === 'editor' &&
            (videoRefs.length === 0 || up.data.status === 'error') &&
            !seenUnreadyVideoIds.has(up.id)
          ) {
            seenUnreadyVideoIds.add(up.id);
            unreadyUpstreamVideoNodes.push({
              id: up.id,
              label: up.data.label || up.id,
              status: up.data.status,
              errorMessage: up.data.errorMessage,
            });
          }
          for (const r of videoRefs) {
            const key = `${up.id}:${r.id}:${r.relativePath}`;
            if (!seenVideoKeys.has(key)) {
              seenVideoKeys.add(key);
              videoAssets.push({ ref: r, node: up, orderIdx: entryIdx });
            }
          }
        }
      }
      if (up.type === 'audio') {
        if (willRunUpstream) {
          const key = `__planned_audio__:${up.id}`;
          if (!seenAudioKeys.has(key)) {
            seenAudioKeys.add(key);
            plannedAudioTracks.push({
              path: key,
              role: up.data.audioTrackKind ?? 'voiceover',
            });
          }
        } else {
          const refs = up.data.outputAssets?.length
            ? up.data.outputAssets
            : up.data.inputAssets ?? [];
          for (const r of refs) {
            if (r.kind === 'audio') {
              const key = `${up.id}:${r.id}:${r.relativePath}`;
              if (!seenAudioKeys.has(key)) {
                seenAudioKeys.add(key);
                audioAssets.push({ ref: r, node: up });
              }
            }
          }
        }
      }
    }

    const ownOrderBase = incomingEntries.length;
    for (const ownRef of node.data.inputAssets ?? []) {
      if (ownRef.kind === 'image') imageEntries.push({ ref: ownRef, orderIdx: ownOrderBase });
      if (ownRef.kind === 'video') videoAssets.push({ ref: ownRef, node, orderIdx: ownOrderBase });
      if (ownRef.kind === 'audio') audioAssets.push({ ref: ownRef, node });
    }

    const pathMeta = new Map<string, { label: string; relativePath: string }>();
    const rememberMeta = (abs: string, ref: AssetRef) => {
      if (!pathMeta.has(abs)) {
        pathMeta.set(abs, {
          label: ref.name?.trim() || path.basename(ref.relativePath || abs),
          relativePath: ref.relativePath || path.basename(abs),
        });
      }
    };

    const resolvedImages: Array<{ path: string; ref: AssetRef; targetHandle?: string; orderIdx: number }> = [];
    const missingDirectImages: MediaInputCheckItem[] = [];
    for (const entry of imageEntries) {
      const displayLabel = entry.ref.name?.trim() || path.basename(entry.ref.relativePath);
      try {
        const abs = await resolveInputAsset(
          this.store, entry.ref.sourceProjectId || projectId, entry.ref.relativePath, canAccessProject,
        );
        if (!existsSync(abs)) {
          missingDirectImages.push({
            absPath: abs,
            kind: 'image',
            label: displayLabel,
            relativePath: entry.ref.relativePath,
            forcedReason: 'missing',
          });
          continue;
        }
        rememberMeta(abs, entry.ref);
        resolvedImages.push({
          path: abs,
          ref: entry.ref,
          targetHandle: entry.targetHandle,
          orderIdx: entry.orderIdx,
        });
      } catch (error) {
        missingDirectImages.push({
          absPath: entry.ref.relativePath,
          kind: 'image',
          label: displayLabel,
          relativePath: entry.ref.relativePath,
          forcedReason: unresolvedInputReason(error),
        });
      }
    }

    const handleRefImages = resolvedImages.filter((i) => i.targetHandle === 'ref_image');
    const allDirectImages = [...resolvedImages, ...plannedImageEntries];
    const { firstFrame, lastFrame } = resolveFirstLastFrameEntries(
      allDirectImages.map((item) => ({
        ...item,
        key: item.path,
        role: item.ref.role,
        targetHandle: item.targetHandle,
      })),
    );

    const orderedVisualEntries: Array<{ orderIdx: number; path: string; durationSec?: number }> =
      resolvedImages.map((img) => ({
        orderIdx: img.orderIdx,
        path: img.path,
        durationSec: 3,
      }));

    const videoClipPaths: Array<{ path: string; durationSec?: number; nodeId?: string }> = [];
    const missingVideos: MediaInputCheckItem[] = [];
    for (const entry of videoAssets) {
      const displayLabel = entry.ref.name?.trim() || path.basename(entry.ref.relativePath);
      try {
        const abs = await resolveInputAsset(
          this.store, entry.ref.sourceProjectId || projectId, entry.ref.relativePath, canAccessProject,
        );
        if (!existsSync(abs)) {
          missingVideos.push({
            absPath: abs,
            kind: 'video',
            label: displayLabel,
            relativePath: entry.ref.relativePath,
            forcedReason: 'missing',
          });
          continue;
        }
        rememberMeta(abs, entry.ref);
        const clipDuration = entry.ref.durationSec ?? entry.node.data.durationSec;
        videoClipPaths.push({
          nodeId: entry.node.id,
          path: abs,
          durationSec: clipDuration,
        });
        orderedVisualEntries.push({
          orderIdx: entry.orderIdx,
          path: abs,
          durationSec: clipDuration,
        });
      } catch (error) {
        missingVideos.push({
          absPath: entry.ref.relativePath,
          kind: 'video',
          label: displayLabel,
          relativePath: entry.ref.relativePath,
          forcedReason: unresolvedInputReason(error),
        });
      }
    }
    for (const plannedVid of plannedVideoPaths) {
      videoClipPaths.push({
        path: plannedVid.path,
        durationSec: plannedVid.durationSec,
      });
      orderedVisualEntries.push(plannedVid);
    }

    orderedVisualEntries.sort((a, b) => a.orderIdx - b.orderIdx);
    const visualClips = orderedVisualEntries.map(({ path: clipPath, durationSec }) => ({
      path: clipPath,
      durationSec,
    }));

    const clipsForTiming =
      visualClips.length > 0
        ? visualClips
        : videoClipPaths.length > 0
          ? videoClipPaths
          : resolvedImages.map((i) => ({ path: i.path, durationSec: 3 }));

    const clipNodeIds = orderedVisualEntries.map(({ orderIdx }) => incomingEntries[orderIdx]?.source.id);
    const omittedAudio = new Set<string>();
    let shots: EditorShot[] = connectedShots;
    if (node.id === 'adapt-editor') {
      // Validate the full adaptation script before narrowing it to the preview.
      const script = connectedShots.length ? connectedShots : byId.get('adapt-script')?.data.scriptShots ?? [];
      const present = new Set(clipNodeIds);
      const missing = script.filter(s => s.videoNodeId && !present.has(s.videoNodeId) &&
        byId.get(s.videoNodeId)?.data.status === 'completed');
      if (missing.length) {
        throw new NodeValidationError('第 ' + missing.map(s => s.index).join('、') +
          ' 段的视频文件或合成连线缺失，请恢复素材或重拍后再合成。', 'editor_missing_media');
      }
      const shotsByVideo = new Map<string, ScriptShot>();
      for (const shot of script) {
        if (!shot.videoNodeId) continue;
        shotsByVideo.set(shot.videoNodeId, shot);
        // A partial preview must not move the missing shot's voice to its neighbour.
        if (shot.audioNodeId && !present.has(shot.videoNodeId)) omittedAudio.add(shot.audioNodeId);
      }
      // Silent shots advance the clock without turning scene names into captions.
      shots = clipNodeIds.map(id => {
        const shot = id && shotsByVideo.get(id);
        return shot ? { dialogue: shot.dialogue, lines: shot.lines, audioNodeId: shot.audioNodeId } : {};
      });
    } else if (node.type === 'editor') {
      shots = resolveEditorShots(canvas, connectedShots, clipNodeIds);
    }
    const audioNodeIdToClipIndex = new Map<string, number>();
    shots.forEach((shot, index) => {
      if (shot.audioNodeId && index < clipsForTiming.length) audioNodeIdToClipIndex.set(shot.audioNodeId, index);
    });

    const rawAudioTracks: Array<{
      path: string;
      role?: 'voiceover' | 'bgm' | 'sfx';
      startSec?: number;
      clipIndex?: number;
      volume?: number;
    }> = [];
    const missingAudios: MediaInputCheckItem[] = [];
    for (const entry of audioAssets) {
      const displayLabel = entry.ref.name?.trim() || path.basename(entry.ref.relativePath);
      if (omittedAudio.has(entry.node.id)) continue;
      try {
        const abs = await resolveInputAsset(
          this.store, entry.ref.sourceProjectId || projectId, entry.ref.relativePath, canAccessProject,
        );
        if (!existsSync(abs)) {
          missingAudios.push({
            absPath: abs,
            kind: 'audio',
            label: displayLabel,
            relativePath: entry.ref.relativePath,
            forcedReason: 'missing',
          });
          continue;
        }
        rememberMeta(abs, entry.ref);
        const audioMode = normalizeAudioMode(
          entry.node.data.mode,
          entry.node.data.audioTrackKind,
          entry.node.data.model,
        );
        const role: 'voiceover' | 'bgm' | 'sfx' =
          entry.node.data.audioTrackKind ??
          (entry.ref.role === 'bgm' || audioMode === 'text-to-music'
            ? 'bgm'
            : entry.ref.role === 'sfx' || audioMode === 'text-to-sfx'
              ? 'sfx'
              : 'voiceover');
        const clipIndex = audioNodeIdToClipIndex.get(entry.node.id);
        rawAudioTracks.push({
          path: abs,
          role,
          ...(clipIndex !== undefined ? { clipIndex } : {}),
          volume: role === 'bgm' ? 0.25 : 1.0,
        });
      } catch (error) {
        missingAudios.push({
          absPath: entry.ref.relativePath,
          kind: 'audio',
          label: displayLabel,
          relativePath: entry.ref.relativePath,
          forcedReason: unresolvedInputReason(error),
        });
      }
    }

    const alignedAudioTracks =
      rawAudioTracks.length > 0 && !plannedUpstreamNodeIds
        ? await ffmpegMedia.alignSequentialAudioTracks(
            clipsForTiming,
            rawAudioTracks,
          )
        : rawAudioTracks;
    const audioTracks = [...alignedAudioTracks, ...plannedAudioTracks];

    const consistency = await this.resolveConsistencyContext(
      project,
      canvas,
      node,
      plannedUpstreamNodeIds,
      canAccessProject,
    );
    for (const [abs, meta] of consistency.pathMeta) {
      if (!pathMeta.has(abs)) pathMeta.set(abs, meta);
    }
    const directImagePaths = allDirectImages.map(img => img.path);
    const mergedRefPaths = new Set(node.type === 'image'
      ? [...directImagePaths, ...consistency.refImagePaths]
      : [...consistency.refImagePaths, ...handleRefImages.map(img => img.path), ...directImagePaths]);

    return {
      promptParts: [...promptParts, ...consistency.promptSnippets],
      missingImageInput: missingImageInput || resolvedImages.length !== imageEntries.length ||
        (normalizeImageMode(node.data.mode, node.data.model) !== 'upscale' && Boolean(consistency.missingRef)),
      shots: node.id === 'adapt-editor' && node.data.burnSubtitles === false ? [] : shots,
      directImagePaths,
      directFirstFramePath: firstFrame?.path,
      directLastFramePath: lastFrame?.path,
      referenceImagePaths: [...mergedRefPaths],
      videoClipPaths,
      visualClips,
      audioTracks,
      pathMeta,
      missingDirectImages,
      missingConsistencyImages: consistency.missingMediaItems,
      missingVideos,
      missingAudios,
      unreadyUpstreamVideoNodes,
    };
  }

  async resolveEditorStitchInputs(
    project: ProjectMetadata,
    canvas: CanvasDocument,
    editorNodeId: string,
    signal?: AbortSignal,
    canAccessProject?: ProjectAccess,
  ): Promise<{
    editorNode: CanvasNode;
    clips: Array<{ path: string; durationSec?: number }>;
    audioTracks: Array<{
      path: string;
      role?: 'voiceover' | 'bgm' | 'sfx';
      startSec?: number;
      clipIndex?: number;
      volume?: number;
    }>;
    shots: EditorShot[];
  }> {
    const editorNode = canvas.nodes.find((n) => n.id === editorNodeId);
    if (!editorNode) {
      throw new NodeValidationError(`Node not found: ${editorNodeId}`);
    }
    const upstream = await this.collectUpstreamInputs(project, canvas, editorNode, undefined, canAccessProject, signal);
    if (upstream.unreadyUpstreamVideoNodes.length > 0) {
      const labels = upstream.unreadyUpstreamVideoNodes.map((u) => `「${u.label}」`).join('、');
      throw new NodeValidationError(
        `剪辑器连接的上游镜头尚未就绪或生成失败（${labels}），请先完成或重新生成缺失镜头，或断开该连接后再合成。`,
        'editor_missing_media',
      );
    }
    const mediaItems = this.collectConsumedMediaItemsForValidation(editorNode, upstream);
    await assertValidMediaInputs(mediaItems, { signal });
    const clips =
      upstream.visualClips.length > 0
        ? upstream.visualClips
        : upstream.videoClipPaths.length > 0
          ? upstream.videoClipPaths
          : upstream.directImagePaths.map((p) => ({ path: p, durationSec: 3 }));
    if (clips.length === 0) {
      throw new NodeValidationError(
        '没有已连接的视频或画面片段，请先连接素材节点到剪辑器。',
        'editor_missing_media',
      );
    }
    return {
      editorNode,
      clips,
      audioTracks: upstream.audioTracks,
      shots: upstream.shots,
    };
  }

  private buildModelValidationContext(
    node: CanvasNode,
    upstream: Awaited<ReturnType<WorkflowExecutor['collectUpstreamInputs']>>,
    project: ProjectMetadata,
    videoMode?: string,
    firstFramePath?: string,
    lastFramePath?: string,
  ): NodeModelValidationContext {
    if (node.type === 'image') {
      const imageMode = normalizeImageMode(node.data.mode, node.data.model);
      // Optional lock images must not force an edit model or mask a missing direct input.
      const direct = new Set(upstream.directImagePaths);
      const imagePaths = imageMode === 'upscale' ? upstream.directImagePaths : [...direct];
      const consistencyImagePaths = imageMode === 'upscale' ? [] : upstream.referenceImagePaths.filter(path => !direct.has(path));
      return {
        mode: node.data.mode || imageMode,
        hasReferenceImages: imagePaths.length > 0,
        imagePaths,
        consistencyImagePaths,
        missingImageInput: upstream.missingImageInput,
        aspectRatio: node.data.aspectRatio ?? project.aspectRatio ?? '9:16',
      };
    }
    if (node.type === 'video') {
      const isTextToVideo = videoMode === 'text-to-video';
      const isLipsync = videoMode === 'lipsync';
      const isUpscale = videoMode === 'upscale';
      const isExtend = videoMode === 'video-extend';
      const usesVideoInput =
        isLipsync || isUpscale || isExtend || videoMode === 'video-to-video';
      return {
        mode: isExtend && canonicalizeVideoMode(node.data.mode) !== 'video-extend' ? 'video-to-video' : videoMode,
        hasFirstFrame: Boolean(firstFramePath),
        hasLastFrame: Boolean(lastFramePath),
        hasReferenceImages:
          !(isTextToVideo || isLipsync || isUpscale || isExtend) &&
          upstream.referenceImagePaths.length > 0,
        hasVideoInput: usesVideoInput && upstream.videoClipPaths.length > 0,
        hasAudioInput: isLipsync && upstream.audioTracks.length > 0,
      };
    }
    if (node.type === 'audio') {
      const audioMode = normalizeAudioMode(
        node.data.mode,
        node.data.audioTrackKind,
        node.data.model,
      );
      return {
        mode: node.data.mode || audioMode,
        audioTrackKind: node.data.audioTrackKind,
      };
    }
    return { mode: node.data.mode };
  }

  private collectConsumedMediaItemsForValidation(
    node: CanvasNode,
    upstream: Awaited<ReturnType<WorkflowExecutor['collectUpstreamInputs']>>,
    videoMode?: string,
    firstFramePath?: string,
    lastFramePath?: string,
  ): MediaInputCheckItem[] {
    const items: MediaInputCheckItem[] = [];
    const push = (kind: MediaInputCheckItem['kind'], filePath?: string) => {
      if (!filePath || filePath.startsWith('__planned_') || /^(?:https?:|data:)/i.test(filePath)) {
        return;
      }
      const meta = upstream.pathMeta.get(filePath);
      items.push({
        absPath: filePath,
        kind,
        label: meta?.label || path.basename(filePath),
        relativePath: meta?.relativePath || path.basename(filePath),
      });
    };

    if (node.type === 'image') {
      const imageMode = normalizeImageMode(node.data.mode, node.data.model);
      const imagePaths = imageMode === 'upscale' ? upstream.directImagePaths : upstream.referenceImagePaths;
      for (const p of imagePaths) push('image', p);
      items.push(...upstream.missingDirectImages);
      if (imageMode !== 'upscale') {
        items.push(...upstream.missingConsistencyImages);
      }
      return items;
    }

    if (node.type === 'video') {
      if (videoMode === 'text-to-video') return items;
      const isLipsync = videoMode === 'lipsync';
      const isUpscale = videoMode === 'upscale';
      const isExtend = videoMode === 'video-extend';
      const usesVideoInput = isLipsync || isUpscale || isExtend || videoMode === 'video-to-video';
      if (usesVideoInput) {
        push('video', upstream.videoClipPaths[0]?.path);
        items.push(...upstream.missingVideos);
      }
      if (isLipsync) {
        push('audio', upstream.audioTracks[0]?.path);
        items.push(...upstream.missingAudios);
        return items;
      }
      if (isUpscale || isExtend) {
        return items;
      }
      push('image', firstFramePath);
      push('image', lastFramePath);
      for (const p of upstream.referenceImagePaths) push('image', p);
      items.push(...upstream.missingDirectImages, ...upstream.missingConsistencyImages);
      return items;
    }

    if (node.type === 'editor') {
      for (const clip of upstream.videoClipPaths) push('video', clip.path);
      for (const imgPath of upstream.directImagePaths) push('image', imgPath);
      items.push(...upstream.missingVideos, ...upstream.missingDirectImages);
      for (const track of upstream.audioTracks) push('audio', track.path);
      items.push(...upstream.missingAudios);
      return items;
    }

    return items;
  }

  private async prepareAndValidateNodeInputs(
    project: ProjectMetadata,
    canvas: CanvasDocument,
    effectiveNode: CanvasNode,
    plannedUpstreamNodeIds?: ReadonlySet<string>,
    signal?: AbortSignal,
    canAccessProject?: ProjectAccess,
  ) {
    const conflict = lipsyncInputConflict(canvas, effectiveNode, 'zh-CN', plannedUpstreamNodeIds);
    if (conflict) throw new NodeValidationError(conflict.message, conflict.code);
    const upstream = await this.collectUpstreamInputs(
      project, canvas, effectiveNode, plannedUpstreamNodeIds, canAccessProject, signal,
    );
    const combinedPrompt = await this.composePrompt(
      effectiveNode,
      upstream.promptParts,
    );
    const hasDirectOrMissingImage =
      upstream.directImagePaths.length > 0 || upstream.missingDirectImages.length > 0;
    const videoMode = effectiveNode.type === 'video'
      ? resolveCanvasVideoMode(canvas, effectiveNode, hasDirectOrMissingImage)
      : undefined;
    const firstFramePath = videoMode === 'image-to-video' || videoMode === 'first-last-frame'
      ? upstream.directFirstFramePath : undefined;
    const lastFramePath = videoMode === 'first-last-frame' ? upstream.directLastFramePath : undefined;
    if (effectiveNode.type === 'editor' && upstream.unreadyUpstreamVideoNodes.length > 0) {
      const labels = upstream.unreadyUpstreamVideoNodes.map((u) => `「${u.label}」`).join('、');
      throw new NodeValidationError(
        `剪辑器连接的上游镜头尚未就绪或生成失败（${labels}），请先完成或重新生成缺失镜头，或断开该连接后再合成。`,
        'editor_missing_media',
      );
    }
    const mediaItems = this.collectConsumedMediaItemsForValidation(
      effectiveNode,
      upstream,
      videoMode,
      firstFramePath,
      lastFramePath,
    );
    await assertValidMediaInputs(mediaItems, { signal });
    const issue = validateResolvedNodeInputs({
      node: effectiveNode,
      deferImageModelCheck: Boolean(this.providers.validateMediaBindings),
      videoMode,
      combinedPrompt,
      directImageCount: upstream.directImagePaths.length,
      hasDirectFirstFrame: Boolean(firstFramePath),
      hasDirectLastFrame: Boolean(lastFramePath),
      hasExtraReference: upstream.referenceImagePaths.some((ref) => ref !== firstFramePath && ref !== lastFramePath),
      directVideoCount: upstream.videoClipPaths.length,
      directAudioCount: upstream.audioTracks.length,
    });
    if (issue) {
      throw new NodeValidationError(issue.message, issue.code);
    }
    return { upstream, combinedPrompt, videoMode, firstFramePath, lastFramePath };
  }

  private async composePrompt(
    node: CanvasNode,
    upstreamPromptParts: string[],
  ): Promise<string> {
    // Visual style/palette/composition/camera presets must never pollute audio dialogue/SFX prompts.
    const presetSnippets =
      node.type === 'audio' ? [] : await this.resolvePresetSnippets(node);
    const existingBlocks = [node.data.prompt?.trim(), ...upstreamPromptParts].filter(
      (p): p is string => Boolean(p && p.length > 0),
    );
    const missingPresetSnippets = presetSnippets.filter((snippet, index) => {
      const trimmed = snippet.trim();
      if (!trimmed) return false;
      const protectedSnippets = presetSnippets
        .filter((_, otherIndex) => otherIndex !== index)
        .map((other) => other.trim())
        .filter(Boolean);
      return !existingBlocks.some((block) => hasDelimitedPresetSnippet(block, trimmed, protectedSnippets));
    });
    return [...existingBlocks, ...missingPresetSnippets].join('\n\n');
  }

  private async saveVideoOutputs(
    projectId: string, canvasId: string, nodeId: string,
    take: Pick<NodeTake, 'modelId' | 'prompt' | 'durationSec'>, outputs: GeneratedMediaOutput[],
  ) {
    const savedRefs: AssetRef[] = [];
    let measured = false;
    for (let i = 0; i < outputs.length; i++) {
      const out = outputs[i];
      const ext = extFromMime(out.mimeType, '.mp4');
      const saved = await this.store.saveAssetBuffer(projectId, {
        buffer: out.buffer,
        filename: out.filename || `${nodeId}-${i + 1}${ext}`,
        kind: 'video',
        category: 'video',
        role: 'clip',
        mimeType: out.mimeType,
        canvasId,
        nodeId,
        model: take.modelId,
        prompt: take.prompt,
        source: 'generated',
        durationSec: take.durationSec,
      });
      let emittedAsset = saved;
      try {
        const abs = await this.store.resolveAssetAbsolutePath(
          projectId,
          saved.relativePath,
        );
        const probe = await ffmpegMedia.probeMedia(abs);
        const enriched = await this.store.registerExistingAsset(
          projectId,
          saved.relativePath,
          {
            ...saved,
            durationSec: probe.hasVideo && probe.durationSec > 0 ? probe.durationSec : take.durationSec,
            width: probe.width || undefined,
            height: probe.height || undefined,
          },
        );
        if (i === 0) measured = probe.hasVideo && probe.durationSec > 0;
        emittedAsset = enriched;
        savedRefs.push(toAssetRef(enriched));
      } catch {
        savedRefs.push(toAssetRef(saved));
      }
      emitEvent({
        type: 'assets:updated',
        projectId,
        canvasId,
        payload: { asset: emittedAsset },
      });
    }
    return { outputAssets: savedRefs, outputMetadataSource: measured ? 'file' as const : undefined };
  }

  private async recordVideoOrder(projectId: string, order: VideoOrder) {
    const project = await this.store.addProjectCost(projectId, order.take.costUsd ?? 0, order);
    if (order.status === 'failed') {
      await new ExecutionReceipt(project.rootDir, order.canvasId, order.nodeId).clearIfPending(order.jobId ?? order.id);
    }
    emitEvent({ type: 'project:updated', projectId, payload: { project } });
  }

  async recoverVideoOrder(projectId: string, orderId: string) {
    const project = await this.store.getProject(projectId);
    const order = project.videoOrders?.find(item => item.id === orderId);
    if (!order || !this.providers.recoverVideo) throw new NodeValidationError('Video order unavailable / 视频订单不可用');
    const { canvasId, nodeId } = order;
    const receipt = new ExecutionReceipt(project.rootDir, canvasId, nodeId);
    if (order.status === 'saved' || order.status === 'failed') {
      if (order.status === 'failed') await receipt.clearIfPending(order.jobId ?? order.id);
      else await receipt.finishRecovered(order.id, order.completionDigest);
      return { status: order.status };
    }
    const key = this.nodeExecutionKey(project.id, canvasId, nodeId);
    if (this.activeNodeJobs.has(key)) throw new NodeValidationError('Video node busy / 视频节点正在运行');
    this.activeNodeJobs.set(key, order.id);
    try {
      return await this.restoreVideoOrder(project, order, new ExecutionRevision());
    } finally {
      this.activeNodeJobs.delete(key);
    }
  }

  private async restoreVideoOrder(project: ProjectMetadata, order: VideoOrder, revision: ExecutionRevision, signal?: AbortSignal) {
    if (!this.providers.recoverVideo) throw new NodeValidationError('Video recovery unavailable / 暂时无法查询视频订单');
    const { canvasId, nodeId } = order;
    const projectId = project.id;
    const receipt = new ExecutionReceipt(project.rootDir, canvasId, nodeId);
    const buffer = await this.providers.recoverVideo(order, async (status, cost) => {
      order.status = status;
      order.actualCostUsd = cost;
      order.take.costUsd = cost ?? order.take.costUsd;
      await this.recordVideoOrder(projectId, order);
    });
    if (!buffer) {
      if (order.status === 'failed') {
        const canvas = await this.setNodeStatus(projectId, canvasId, nodeId, 'error', {
          errorMessage: `Cloud video task ${order.taskId} failed. / 云端视频任务（${order.taskId}）未成功。`,
        }, order.jobId ?? order.id, revision);
        return { status: order.status, canvas };
      }
      return { status: order.status, waitTimedOut: order.waitTimedOut };
    }
    signal?.throwIfAborted();
    const current = await this.store.getCanvas(projectId, canvasId);
    const node = current.nodes.find(item => item.id === nodeId && item.type === 'video');
    if (!node) throw new NodeValidationError('Original video node unavailable / 原视频节点不存在');
    const history = node.data.takeHistory ?? [];
    let canvas = current;
    if (order.supersededBy && !history.some(take => take.id === order.take.id)) {
      const { outputAssets, outputMetadataSource } = await this.saveVideoOutputs(projectId, canvasId, nodeId, order.take, [{ buffer, mimeType: 'video/mp4' }]);
      // A newer confirmed order stays active. This video becomes another version.
      canvas = await this.setNodeStatus(projectId, canvasId, nodeId, existing => existing.data.status ?? 'idle', {
        takeHistory: [...history, { ...order.take, outputMetadataSource, outputAssets }], errorCode: node.data.errorCode,
      }, undefined, revision);
      emitEvent({ type: 'canvas:updated', projectId, canvasId, payload: { canvas } });
    } else if (!history.some(take => take.id === order.take.id)) {
      const { outputAssets, outputMetadataSource } = await this.saveVideoOutputs(projectId, canvasId, nodeId, order.take,
        [{ buffer, mimeType: 'video/mp4' }]);
      canvas = await this.setNodeStatus(projectId, canvasId, nodeId, 'completed', {
        ...(order.take.durationSec !== undefined ? { durationSec: order.take.durationSec } : {}),
        ...(order.take.resolution !== undefined ? { resolution: order.take.resolution } : {}),
        outputAssets, takeHistory: [...history, { ...order.take, outputMetadataSource, outputAssets }], activeTakeIndex: history.length,
        lastCostUsd: order.take.costUsd, errorMessage: undefined, stale: false,
        staleReason: undefined, staleSince: undefined,
      }, undefined, revision);
      canvas = (await this.propagateDownstreamStale(projectId, canvas, nodeId, '上游视频已更新', revision)).canvas;
      emitEvent({ type: 'canvas:updated', projectId, canvasId, payload: { canvas } });
    }
    await receipt.finishRecovered(order.jobId ?? order.id, order.completionDigest);
    await this.recordVideoOrder(projectId, { ...order, status: 'saved' });
    return { status: 'saved', canvas };
  }

  async runNode(
    projectId: string,
    canvasId: string | undefined,
    nodeId: string,
    options: RunNodeOptions = {},
    workflowRevision?: ExecutionRevision,
  ): Promise<{ node: CanvasNode; canvas: CanvasDocument; job: WorkflowJob }> {
    const trace = new GenerationTrace(this.tracker);
    const run = () => trace.run(() => this.executeNode(trace, projectId, canvasId, nodeId, options, workflowRevision));
    if (workflowRevision) return run();
    return this.providers.withWorkflowAccount?.(run) ?? run();
  }

  private async executeNode(
    trace: GenerationTrace,
    projectId: string,
    canvasId: string | undefined,
    nodeId: string,
    options: RunNodeOptions = {},
    workflowRevision?: ExecutionRevision,
  ): Promise<{ node: CanvasNode; canvas: CanvasDocument; job: WorkflowJob }> {
    const project = await this.store.getProject(projectId);
    let canvas = await this.store.getCanvas(projectId, canvasId);
    const guarded = isGuarded(options);
    const runId = options.workflowJobId ?? options.jobId ?? `node-${randomUUID()}`;
    const readCanvas = () => this.store.getCanvas(project.id, canvas.id);
    let effectiveExpectedRevision = options.expectedRevision;
    const nodeTargetSet = new Set([nodeId]);
    const nodeProtectedSet = this.computeProtectedNodeIds(canvas, nodeTargetSet);
    if (!workflowRevision && effectiveExpectedRevision !== undefined && effectiveExpectedRevision !== canvas.revision) {
      if (
        canvas.revision &&
        this.canFastForwardRevision(project.id, canvas.id, effectiveExpectedRevision, canvas.revision, {
          runId,
          targetNodeIds: nodeTargetSet,
          protectedNodeIds: nodeProtectedSet,
          transientOnly: !this.hasActiveJobsOnCanvas(project.id, canvas.id),
        })
      ) {
        effectiveExpectedRevision = canvas.revision;
      } else {
        throw new CanvasRevisionConflictError(effectiveExpectedRevision, canvas.revision ?? '');
      }
    }
    // For unguarded (GUI) runs, expectedRevision guards launch only; mid-run writes
    // rely on mutateCanvas + expectedJobId so concurrent node runs or unrelated edits
    // never drop finished assets with a CanvasRevisionConflictError.
    const revision =
      workflowRevision ??
      new ExecutionRevision(
        guarded ? (effectiveExpectedRevision ?? canvas.revision) : undefined,
        (expected, current) =>
          this.canFastForwardRevision(project.id, canvas.id, expected, current, {
            runId,
            targetNodeIds: nodeTargetSet,
            protectedNodeIds: nodeProtectedSet,
          }),
      );
    if (options.authorizedNodeIds && !options.authorizedNodeIds.includes(nodeId)) {
      throw new NodeValidationError(`Node is outside the authorized scope: ${nodeId}`);
    }
    const targetNode = canvas.nodes.find((n) => n.id === nodeId);
    if (!targetNode) {
      throw new Error(`Node not found: ${nodeId}`);
    }

    // Validate required inputs by nodeType + mode BEFORE creating any job,
    // transitioning node status to running, resolving models, or calling providers.
    const requestedNode = applyNodeOverrides(targetNode, options.overrides as Record<string, unknown> | undefined);
    const { node: effectiveNode, requiredProviderId } = bindExecutionProvider(requestedNode, options);
    // Recovery uses the submitted take. A draft may have lost its prompt or references
    // since the gateway accepted the order. Changed settings are a new request.
    const outstanding = targetNode.type === 'video' ? outstandingVideoOrder(project, canvas.id, nodeId) : undefined;
    const switched = Boolean(outstanding && videoOrderInputsChanged(outstanding, project, canvas, requestedNode));
    const accepted = switched ? undefined : outstanding;
    let invalidInputs: unknown;
    const inputs = accepted ? undefined : await this.prepareAndValidateNodeInputs(
      project,
      canvas,
      effectiveNode,
      undefined,
      options.signal,
      options.canAccessProject,
    ).catch(error => { // Changed settings still check the original order. Only a new order needs valid inputs.
      if (!switched) throw error;
      invalidInputs = error;
    });
    const reader: TakeReviewer | undefined = !accepted && !guarded && project.adaptationMeta && project.tags?.includes('adaptation') &&
      !options.overrides?.model && !options.overrides?.mode && this.providers.reviewVideo
      ? input => this.providers.reviewVideo!({ ...input, checkAccount: options.checkAccount }) : undefined;
    const state = reader && (effectiveNode.type === 'video' || effectiveNode.type === 'image')
      ? priorState(canvas, nodeId) : undefined;
    const plannedPrompt = inputs?.combinedPrompt ?? accepted?.take.prompt ?? '';
    const combinedPrompt = state ? plannedPrompt + '\n' + state.prompt : plannedPrompt;
    const validationContext = inputs ? this.buildModelValidationContext(
      effectiveNode, inputs.upstream, project, inputs.videoMode, inputs.firstFramePath, inputs.lastFramePath,
    ) : {};
    const startGeneration = () => trace.start({
      workId: project.id, nodeType: effectiveNode.type,
      chatId: options.tracking?.chatId, turnId: options.tracking?.turnId,
      caller: options.tracking?.caller, runScope: options.tracking?.runScope, ctx: options.tracking?.ctx,
    });
    const emitGenerationFinished = (input: Parameters<GenerationTrace['finish']>[0]) => {
      if (!this.tracker) return;
      const key = `${project.id}:${canvas.id}:${targetNode.id}`;
      const attemptNo = Math.max(targetNode.data.takeHistory?.length ?? 0, this.nodeAttemptCounts.get(key) ?? 0) + 1;
      this.nodeAttemptCounts.set(key, attemptNo);
      startGeneration();
      trace.finish({ ...input, attemptNo });
    };
    if (requiredProviderId) validationContext.requireProvider = true;
    try {
      if (inputs) await this.providers.validateMediaBindings?.(
        [effectiveNode],
        options.signal,
        new Map([[effectiveNode.id, validationContext]]),
      );
    } catch (error) {
      if (!(error instanceof NodeValidationError) && !(error instanceof CanvasRevisionConflictError)) {
        emitGenerationFinished({
          model: effectiveNode.data.model,
          modelProvider: effectiveNode.data.providerId,
          outcome: options.signal?.aborted ? 'cancelled' : 'failure',
          error,
        });
      }
      throw error;
    }

    // Reuse only an unchanged target in this turn. Unrelated canvas edits can
    // advance the revision, so return the current canvas with the original job.
    const videos = targetNode.type === 'video' ? options.videoRuns : undefined;
    const previous = videos?.get(nodeId);
    const fingerprint = (node: CanvasNode) => createHash('sha256').update(JSON.stringify([
      node.data, Object.entries(options.overrides ?? {}).sort(([a], [b]) => a.localeCompare(b)),
      requiredProviderId, project.aspectRatio, combinedPrompt, inputs?.firstFramePath, inputs?.lastFramePath,
      inputs?.upstream.referenceImagePaths, inputs?.upstream.videoClipPaths[0]?.path, inputs?.upstream.audioTracks[0]?.path,
    ])).digest('hex');
    const recoveredFingerprint = (node: CanvasNode) => {
      const { takeHistory, activeTakeIndex, ...draft } = node.data;
      return createHash('sha256').update(JSON.stringify([
        takeHistory?.[activeTakeIndex ?? -1], draft, options.overrides, requiredProviderId,
      ])).digest('hex');
    };
    if (!accepted && previous && previous.count >= (options.videoVersionLimit ?? 1)
      && previous.fingerprint === (previous.job.videoTask?.status === 'saved' ? recoveredFingerprint(targetNode) : fingerprint(targetNode))) {
      options.signal?.throwIfAborted();
      return { node: targetNode, canvas, job: previous.job };
    }

    const reviewInputs = !accepted && (effectiveNode.type === 'image' || effectiveNode.type === 'video')
      ? await captureRunInputs(this.store, project, canvas, effectiveNode, options.canAccessProject).catch(() => undefined)
      : undefined;
    const jobId = options.jobId ?? `job-${randomUUID()}`;
    const nodeExecKey = this.nodeExecutionKey(project.id, canvas.id, nodeId);
    const receipt = new ExecutionReceipt(project.rootDir, canvas.id, nodeId, options.idempotencyKey?.trim());
    const priorPending = guarded ? undefined : await receipt.pendingJob();
    const preRegisteredOwned = Boolean(options.preRegistered && this.activeNodeJobs.get(nodeExecKey) === jobId);
    if (!preRegisteredOwned && this.cancelledJobs.has(jobId)) throw new Error('Job cancelled');
    const active = this.activeNodeJobs.get(nodeExecKey);
    if (active && !(options.preRegistered && active === jobId)) {
      if (targetNode.type === 'video') {
        throw new NodeValidationError('Video already running. No new order placed. / 视频正在生成，未重复下单。');
      }
      if (guarded || !options.jobId || this.managed.has(jobId)) {
        throw new NodeValidationError(`Node ${nodeId} is already running as job ${active}. Check that job before retrying.`);
      }
    }
    const existingPreJob = preRegisteredOwned ? this.jobs.get(jobId) : undefined;
    const startedAt = existingPreJob?.startedAt ?? new Date().toISOString();
    const startMs = Date.now();
    const controller = this.abortControllers.get(jobId) ?? new AbortController();
    this.abortControllers.set(jobId, controller);
    this.activeNodeJobs.set(nodeExecKey, jobId);
    let costUsd: number | undefined;
    let recovering = Boolean(accepted);
    let videoOrder: VideoOrder | undefined;
    let supersededOrder: VideoOrder | undefined; // Marked once the new order is accepted, with or without a receipt.
    const markSuperseded = async () => { if (supersededOrder) await this.recordVideoOrder(project.id, { ...supersededOrder, supersededBy: jobId }); supersededOrder = undefined; };
    let videoMetadataSource: NodeTake['outputMetadataSource'];
    const setVideoOrder = (order: VideoOrder) => {
      videoOrder = order;
      return this.recordVideoOrder(project.id, order);
    };
    let releaseStitchCommit: (() => void) | undefined;
    const onParentAbort = () => controller.abort(options.signal?.reason);
    if (options.signal) {
      if (options.signal.aborted) {
        controller.abort(options.signal.reason);
      } else {
        options.signal.addEventListener('abort', onParentAbort, { once: true });
      }
    }

    const deferVideoRunning = targetNode.type === 'video' && Boolean(this.providers.checksDispatch);
    let job: WorkflowJob = existingPreJob && deferVideoRunning
      ? existingPreJob
      : this.upsertJob({
          id: jobId,
          projectId: project.id,
          canvasId: canvas.id,
          nodeId,
          workflowJobId: options.workflowJobId,
          kind: targetNode.type === 'director' ? 'director' : targetNode.type === 'editor' ? 'stitch' : 'node',
          cancellable: true,
          status: deferVideoRunning ? 'queued' : 'running',
          progress: deferVideoRunning ? 0 : 10,
          ...(deferVideoRunning
            ? { queueReason: 'video_slot' as const, message: '等待视频并发位…' }
            : { runningStartedAt: startedAt, message: `正在执行 ${targetNode.data.label || targetNode.type}...` }),
          startedAt,
        });

    const reportDirection = (message: string) => {
      job = this.upsertJob({ ...job, message });
      options.reportDirection?.(message);
    };
    let claimed = false;
    let dispatched = false;
    let started = preRegisteredOwned;
    let currentNodeVisualStatus: NodeStatus = preRegisteredOwned
      ? 'queued'
      : deferVideoRunning
        ? 'queued'
        : 'running';
    let usedModel = effectiveNode.data.model;
    let usedProviderId = effectiveNode.data.providerId;
    const checkCurrent = async () => {
      await options.checkLogin?.();
      await revision.check(readCanvas);
      controller.signal.throwIfAborted();
    };
    const beforeDispatch: BeforeVideoDispatch = async submission => {
      // withWorkflowAccount binds cloud dispatch. The extra account check is
      // for adaptation reviews only, as BYOK can run without a workspace.
      await checkCurrent();
      dispatched = true;
      if (submission) job = this.upsertJob({ ...job, videoDispatch: { status: 'submitting', ...submission } });
    };
    try {
      if (controller.signal.aborted || this.cancelledJobs.has(jobId)) {
        throw new Error('Job cancelled');
      }
      if (options.queueAbortSignal?.aborted) {
        throw options.queueAbortSignal.reason ?? new Error('Job cancelled');
      }
      // Re-read under the node lock. A retry is a status read only, even if
      // the user changed the prompt, model or batch size after the timeout.
      if (targetNode.type === 'video') {
        const latest = await this.store.getProject(project.id);
        const order = outstandingVideoOrder(latest, canvas.id, nodeId);
        if (outstanding && order?.id !== outstanding.id) {
          throw new NodeValidationError('Video order changed. Check Jobs again. / 视频订单已变化，请重新核对任务队列。');
        }
        // The user confirmed one new order for changed settings. Once it is accepted, the
        // original order stays recoverable, but its result never replaces the new one.
        const supersede = order?.status === 'pending' && switched && !guarded && options.confirmedVideoOrderId === order.id;
        if (supersede) supersededOrder = order;
        recheck: if (order && !supersede) {
          recovering = true;
          if (guarded) await receipt.check(recoveringJobId(order));
          await checkCurrent();
          const { taskId, workspaceId, status, actualCostUsd } = order;
          job = this.upsertJob({ ...job, videoTask: { taskId, workspaceId, status, actualCostUsd } });
          const result = await this.restoreVideoOrder(latest, order, revision, controller.signal);
          if (result.status === 'failed' && switched && !guarded) { // Final: submit the changed settings once.
            job = this.upsertJob({ ...job, videoTask: undefined });
            recovering = false;
            break recheck;
          }
          if (result.status === 'failed') {
            throw new NodeValidationError(`Cloud task ${taskId} failed. No new order placed. / 云端任务（${taskId}）未成功，未重复下单。`);
          }
          if (!result.canvas) throw new VideoPendingError(taskId, order.waitTimedOut ?? false, switched ? { orderId: order.id, nodeId } : undefined);
          if (guarded) await receipt.rememberRecovery(jobId);
          canvas = result.canvas;
          const node = canvas.nodes.find(n => n.id === nodeId)!;
          job = this.upsertJob({
            ...job, status: 'completed', progress: 100, message: '已取回原视频 / Original video recovered',
            videoTask: { taskId, workspaceId, status: 'saved', actualCostUsd: order.actualCostUsd },
            totalCostUsd: order.take.costUsd, finishedAt: new Date().toISOString(),
          });
          videos?.set(nodeId, { count: (previous?.count ?? 0) + 1, fingerprint: recoveredFingerprint(node), job });
          return { node, canvas, job };
        }
        const last = latest.videoOrders?.findLast(o => o.canvasId === canvas.id && o.nodeId === nodeId);
        if (options.confirmedVideoOrderId && (options.confirmedVideoOrderId !== last?.id || last.supersededBy)) {
          throw new NodeValidationError('Video order changed. Check Jobs again. / 视频订单已变化，请重新核对任务队列。');
        }
        // A failed original order is final, so changed settings need no reorder confirmation.
        const failedBefore = !guarded && last?.status === 'failed' && videoOrderInputsChanged(last, latest, canvas, requestedNode);
        if (last?.waitTimedOut && !last.supersededBy && !failedBefore && (guarded || options.confirmedVideoOrderId !== last.id)) {
          if (guarded) await receipt.check();
          throw new NodeValidationError('Confirm a new order on the video node. Another charge may apply. / 请在视频节点确认重新下单，可能重复扣费。');
        }
      }
      if (!inputs && invalidInputs) throw invalidInputs;
      if (!inputs) throw new NodeValidationError('Video order unavailable / 视频订单不可用');
      const { upstream, videoMode, firstFramePath, lastFramePath } = inputs;
      if (guarded) {
        await receipt.check();
        await receipt.claim(jobId);
        claimed = true;
      }
      const initialVisualStatus: NodeStatus = deferVideoRunning ? 'queued' : 'running';
      if (!preRegisteredOwned || initialVisualStatus !== currentNodeVisualStatus || options.frameReview || effectiveNode.data.adaptFrameReview) {
        canvas = await this.setNodeStatus(project.id, canvas.id, nodeId, initialVisualStatus, {
          lastJobId: jobId,
          errorMessage: undefined,
          ...(options.frameReview || effectiveNode.data.adaptFrameReview
            ? { adaptFrameReview: options.frameReview } : {}),
          stale: false,
          staleReason: undefined,
          staleSince: undefined,
        }, undefined, revision, runId);
        currentNodeVisualStatus = initialVisualStatus;
      }
      started = true;
      startGeneration();
      if (controller.signal.aborted || this.cancelledJobs.has(jobId)) {
        throw new Error('Job cancelled');
      }
      if (options.queueAbortSignal?.aborted) {
        throw options.queueAbortSignal.reason ?? new Error('Job cancelled');
      }

      const currentNode = canvas.nodes.find((n) => n.id === nodeId)!;

      const updatePatch: Partial<CanvasNode['data']> = {};
      const modeLower = (effectiveNode.data.mode || '').toLowerCase();
      const executionIdempotencyKey =
        options.idempotencyKey?.trim() || `${jobId}:${effectiveNode.id}`;
      // Effective generation params resolved for the provider call, persisted on the take.
      let resolvedTakeAspectRatio: AspectRatio | undefined;
      let submittedVideoSpec: Partial<VideoSpec> | undefined;
      let resolvedTakeResolution = effectiveNode.data.resolution;
      let resolvedTakeDurationSec: number | undefined;

      const mediaRoute = { requiredProviderId, providerId: effectiveNode.data.providerId };
      await checkCurrent();
      trace.move('generate');
      if (effectiveNode.type === 'text') {
        if (effectiveNode.data.model || modeLower === 'llm') {
          const model = effectiveNode.data.model?.trim() || undefined;
          dispatched = !this.providers.checksDispatch;
          const res = await this.providers.generateText({
            beforeDispatch,
            model,
            conversationKey: options.conversationKey,
            providerId: effectiveNode.data.providerId,
            prompt: combinedPrompt,
            systemPrompt:
              `你是 ${BRAND.displayName} 资深影视创意文案，请输出精炼、画面感强的提示词或故事梗概。`,
            signal: controller.signal,
          });
          updatePatch.outputText = res.text;
          usedModel = res.model;
          usedProviderId = res.providerId ?? usedProviderId;
          costUsd = res.costUsd ?? computeEstimatedCostUsd(res.model);
        } else {
          updatePatch.outputText = combinedPrompt;
        }
      } else if (effectiveNode.type === 'script') {
        if (
          effectiveNode.data.scriptShots?.length &&
          modeLower === 'manual'
        ) {
          updatePatch.outputText =
            effectiveNode.data.outputText || combinedPrompt;
        } else {
          const model = effectiveNode.data.model?.trim() || undefined;
          dispatched = !this.providers.checksDispatch;
          const res = await this.providers.generateText({
            beforeDispatch,
            model,
            conversationKey: options.conversationKey,
            providerId: effectiveNode.data.providerId,
            prompt: `请把以下故事或创意拆解为 3-5 个适合竖屏短剧/漫剧制作的分镜 JSON：\n\n${combinedPrompt}\n\n严格返回 JSON 格式：{"title":"剧名","shots":[{"index":1,"title":"镜头标题","scene":"中文场景描述","camera":"运镜","visualPrompt":"detailed English visual prompt for keyframe image generation","motionPrompt":"camera and subject motion prompt for I2V","dialogue":"中文台词","durationSec":5}]}`,
            systemPrompt:
              '你是专业短剧与漫剧分镜编剧。只输出合法 JSON，不要多余解释。',
            responseFormatJson: true,
            signal: controller.signal,
          });
          usedModel = res.model;
          usedProviderId = res.providerId ?? usedProviderId;
          costUsd = res.costUsd ?? computeEstimatedCostUsd(res.model);
          trace.move('save');
          const parsed = parseShotsFromLlm(res.text);
          updatePatch.scriptShots = preserveShotNodeBindings(
            effectiveNode.data.scriptShots,
            parsed.shots,
            canvas.nodes,
          );
          updatePatch.outputText = parsed.shots
            .map(
              (s) =>
                `Shot ${s.index} [${s.title}] (${s.durationSec}s): ${s.scene}${s.dialogue ? ` | 台词: "${s.dialogue}"` : ''}`,
            )
            .join('\n');
        }
      } else if (effectiveNode.type === 'director') {
        const nodesById = new Map(canvas.nodes.map((n) => [n.id, n]));
        const upstreamRefNodes = Array.from(
          new Map(
            canvas.edges
              .filter((e) => e.target === effectiveNode.id)
              .map((e) => nodesById.get(e.source))
              .filter(
                (n): n is CanvasNode =>
                  Boolean(n) && (n!.type === 'image' || n!.type === 'stage3d'),
              )
              .map((n) => [n.id, n]),
          ).values(),
        );
        const entities = project.entities ?? [];
        const { characterRefs } = classifyUpstreamRefNodes(upstreamRefNodes, entities);
        const characterNameByRefNodeId = new Map(
          characterRefs
            .filter((ref) => ref.names.length > 0)
            .map((ref) => [ref.node.id, ref.names[0]]),
        );
        const refDescriptions = upstreamRefNodes.map((n) => {
          const charName = characterNameByRefNodeId.get(n.id);
          return charName ? `${n.data.label}（角色名：${charName}）` : n.data.label;
        });
        const refNote =
          upstreamRefNodes.length > 0
            ? `\n\n已接入 ${upstreamRefNodes.length} 张视觉参考图（${refDescriptions.join('、')}），请在每个分镜的 characters 数组中填写该镜头实际出镜的精确角色名（无角色空镜留空数组 []），并在 visualPrompt 中保持画面风格、角色或主体设定与参考图一致。`
            : '';

        const model = effectiveNode.data.model?.trim() || undefined;
        dispatched = !this.providers.checksDispatch;
        const res = await this.providers.generateText({
          beforeDispatch,
          model,
          conversationKey: options.conversationKey,
          providerId: effectiveNode.data.providerId,
          prompt: `请作为 AI 导演把以下剧情拆解为 3 个紧凑、戏剧冲突强烈的分镜，并给出角色一致的英文视觉提示词与中文配音台词：\n\n${combinedPrompt}${refNote}\n\n严格返回 JSON：{"title":"短剧分镜","shots":[{"index":1,"title":"镜头标题","scene":"场景描述","camera":"镜头运动","characters":["出镜角色名"],"visualPrompt":"consistent cinematic English prompt","motionPrompt":"dynamic I2V motion prompt","dialogue":"角色台词","durationSec":5}]}`,
          systemPrompt:
            `你是 ${BRAND.displayName} AI 导演台。只返回严格合法的 JSON 对象，包含 title 和 shots 数组。`,
          responseFormatJson: true,
          signal: controller.signal,
        });
        usedModel = res.model;
        usedProviderId = res.providerId ?? usedProviderId;
        costUsd = res.costUsd ?? computeEstimatedCostUsd(res.model);
        trace.move('save');
        const parsed = parseShotsFromLlm(res.text);
        const shouldAutoWire =
          options.autoCreateWorkflow ?? effectiveNode.data.autoCreateWorkflow ?? true;
        updatePatch.scriptShots =
          shouldAutoWire && !options.authorizedNodeIds
            ? parsed.shots
            : preserveShotNodeBindings(
                effectiveNode.data.scriptShots,
                parsed.shots,
                canvas.nodes,
              );
        updatePatch.outputText = parsed.shots
          .map((s) => `Shot ${s.index}: ${s.title} — ${s.scene}`)
          .join('\n');

        if (shouldAutoWire && !options.authorizedNodeIds) {
          canvas = await this.autoWireDirectorShots(
            project.id,
            canvas.id,
            effectiveNode,
            parsed.shots,
            upstreamRefNodes,
            entities,
            revision,
          );
          updatePatch.scriptShots = parsed.shots;
        }
      } else if (effectiveNode.type === 'image') {
        const imageMode = normalizeImageMode(
          effectiveNode.data.mode,
          effectiveNode.data.model,
        );
        const requestedModel = effectiveNode.data.model?.trim() || undefined;
        usedModel = requestedModel;
        const aspectRatio = validationContext.aspectRatio;
        resolvedTakeAspectRatio = aspectRatio;
        const baseImagePrompt =
          imageMode === 'image-to-image'
            ? combinedPrompt ||
              'refine and enhance the input image while preserving subject and composition'
            : combinedPrompt;
        const imagePrompt = applyImageScenarioToPrompt(
          baseImagePrompt,
          effectiveNode.data.imageScenarioId,
          effectiveNode.data.imageBackground,
        );
        const batchCount = Math.max(1, Math.min(4, Math.round(effectiveNode.data.batchCount ?? 1)));
        // Only an unpainted, director-designated continuous action can
        // inherit pixels. Manual redraws, resets and reverse angles keep their inputs.
        let tail: Buffer | undefined;
        if (state?.handoff === 'continue' && workflowRevision && !options.overrides &&
            !currentNode.data.outputAssets?.length && !currentNode.data.takeHistory?.length &&
            !currentNode.data.mode && !currentNode.data.prompt?.includes('data:')) {
          const origin = (await this.store.readAssetIndex(project.rootDir))[state.source.relativePath];
          if (origin?.id === state.source.id && origin.source === 'generated' &&
              origin.nodeId === state.sourceNode && origin.model?.startsWith('opendesign:') &&
              origin.canvasId === canvas.id) {
            reportDirection('正在提取上一段收尾画面，接续同一动作…');
            const source = await this.store.resolveAssetAbsolutePath(project.id, state.source.relativePath);
            tail = await captureEnding(source, controller.signal);
          }
        }
        await checkCurrent();

        const savedRefs: AssetRef[] = [];
        let totalImageCost = 0;
        let hasProviderCost = false;
        let anyResultOutputs = 0;
        const extraTakes: NodeTake[] = [];

        for (let batchIdx = 0; batchIdx < batchCount; batchIdx++) {
          trace.move('generate');
          dispatched = !(batchIdx === 0 && tail) && !this.providers.checksDispatch;
          const batchSeed =
            effectiveNode.data.seed !== undefined
              ? effectiveNode.data.seed + batchIdx
              : undefined;
          const res: Awaited<ReturnType<ProviderGatewayLike['generateImage']>> =
            batchIdx === 0 && tail
              ? {
                  outputs: [{ buffer: tail, mimeType: 'image/png' }],
                  model: 'local:previous-frame',
                  costUsd: 0,
                }
              : await this.providers.generateImage({
                  beforeDispatch: batchIdx === 0 ? beforeDispatch : undefined,
                  model: requestedModel,
                  ...mediaRoute,
                  prompt: imagePrompt,
                  negativePrompt: effectiveNode.data.negativePrompt,
                  aspectRatio,
                  resolution: effectiveNode.data.resolution,
                  background: effectiveNode.data.imageBackground,
                  outscale: effectiveNode.data.outscale,
                  imagePaths: validationContext.imagePaths,
                  consistencyImagePaths: validationContext.consistencyImagePaths,
                  seed: batchSeed,
                  mode: effectiveNode.data.mode || imageMode,
                  idempotencyKey: batchCount > 1 ? `${executionIdempotencyKey}-b${batchIdx}` : executionIdempotencyKey,
                  onProgress: (pct, msg) => {
                    job = this.upsertJob({
                      ...job,
                      progress: Math.max(job.progress ?? 10, Math.min(95, Math.round(pct))),
                      ...(msg ? { message: msg } : {}),
                    });
                  },
                  signal: controller.signal,
                });
          usedModel = res.model || requestedModel;
          usedProviderId = res.providerId || usedProviderId;
          if (typeof res.costUsd === 'number') {
            totalImageCost += res.costUsd;
            hasProviderCost = true;
          }

          costUsd = hasProviderCost ? totalImageCost : usedModel
            ? computeEstimatedCostUsd(usedModel, { count: Math.max(1, savedRefs.length + res.outputs.length) }) : 0;
          trace.batchCompleted(costUsd);
          trace.move('save');
          const batchRefs: AssetRef[] = [];
          for (let i = 0; i < res.outputs.length; i++) {
            const out = res.outputs[i];
            const ext = extFromMime(out.mimeType, '.png');
            const outIdx = anyResultOutputs + i + 1;
            const saved = await this.store.saveAssetBuffer(project.id, {
              buffer: out.buffer,
              filename: out.filename || `${effectiveNode.id}-${outIdx}${ext}`,
              kind: 'image',
              category: 'image',
              role: savedRefs.length === 0 && i === 0 ? 'first_frame' : 'reference',
              mimeType: out.mimeType,
              canvasId: canvas.id,
              nodeId: effectiveNode.id,
              imageOrigin: usedModel ? {
                model: usedModel,
                providerId: res.providerId,
                mode: usedModel === 'local:previous-frame' ? 'extracted-frame'
                  : imageMode === 'upscale' ? 'upscale'
                  : (res.imageEdited ?? (imageMode === 'image-to-image' || validationContext.imagePaths?.length ||
                    validationContext.consistencyImagePaths?.length)) ? 'image-to-image' : 'text-to-image',
              } : undefined,
              model: usedModel,
              prompt: combinedPrompt,
              source: 'generated',
            });
            const ref = toAssetRef(saved);
            savedRefs.push(ref);
            batchRefs.push(ref);
            emitEvent({
              type: 'assets:updated',
              projectId: project.id,
              canvasId: canvas.id,
              payload: { asset: saved },
            });
          }
          anyResultOutputs += res.outputs.length;
          if (batchIdx < batchCount - 1 && batchRefs.length > 0) {
            extraTakes.push({
              id: `take-${randomUUID().slice(0, 6)}`,
              createdAt: new Date().toISOString(),
              modelId: usedModel,
              providerId: usedProviderId,
              ...(aspectRatio !== undefined ? { aspectRatio } : {}),
              ...(effectiveNode.data.resolution !== undefined ? { resolution: effectiveNode.data.resolution } : {}),
              prompt: combinedPrompt,
              costUsd: res.costUsd ?? (usedModel ? computeEstimatedCostUsd(usedModel, { count: batchRefs.length }) : 0),
              outputAssets: batchRefs,
            });
          }
        }
        updatePatch.outputAssets = savedRefs;
        if (extraTakes.length > 0) {
          (updatePatch as Record<string, unknown>).__extraTakes = extraTakes;
        }
      } else if (effectiveNode.type === 'video') {
        const isLipsync = videoMode === 'lipsync';
        const isUpscale = videoMode === 'upscale';
        const isExtend = videoMode === 'video-extend';
        const isTextToVideo = videoMode === 'text-to-video';

        const upstreamVideoPath = upstream.videoClipPaths[0]?.path;
        const upstreamAudioPath = upstream.audioTracks[0]?.path;

        const requestedModel = effectiveNode.data.model?.trim() || undefined;
        usedModel = requestedModel;
        const durationSec = effectiveNode.data.durationSec ?? 5;
        const aspectRatio = effectiveNode.data.aspectRatio ?? project.aspectRatio ?? '9:16';
        resolvedTakeAspectRatio = aspectRatio;
        resolvedTakeDurationSec = durationSec;
        if (!atlasUpscalerId('video', effectiveNode.data)) resolvedTakeResolution ??= '720p';
        const videoPrompt =
          isTextToVideo || isLipsync || isUpscale
            ? combinedPrompt
            : combinedPrompt ||
              'smooth cinematic camera movement, natural atmospheric motion';

        const usesVideoInput =
          isLipsync || isUpscale || isExtend || videoMode === 'video-to-video';
        const inputKey = videoOrderInputKey(project, canvas, requestedNode);
        const batchCount = supersededOrder ? 1 : Math.max(1, Math.min(4, Math.round(effectiveNode.data.batchCount ?? 1)));
        const savedRefs: AssetRef[] = [];
        let totalVideoCost = 0;
        let hasVideoProviderCost = false;
        const extraTakes: NodeTake[] = [];
        const sharedQueueTicket =
          options.queueTicket ?? (batchCount > 1 ? getOpenDesignVideoQueue().allocateTicket() : undefined);
        for (let batchIdx = 0; batchIdx < batchCount; batchIdx++) {
          trace.move('generate');
          dispatched = !this.providers.checksDispatch;
          const batchSeed = effectiveNode.data.seed !== undefined ? effectiveNode.data.seed + batchIdx : undefined;
          const orderId = batchIdx === batchCount - 1 ? jobId : `${jobId}-b${batchIdx}`;
          const res = await this.providers.generateVideo({
            beforeDispatch: async (submission, spec) => {
              if (!spec) {
                return beforeDispatch(submission);
              }
              // The catalog can change between confirmation and the actual gateway request.
              if (options.expectedVideoSpecs) {
                const expected = options.expectedVideoSpecs[nodeId];
                if (!expected || expected.durationSec !== spec.durationSec ||
                    typeof expected.resolution !== 'string' ||
                    expected.resolution.toLowerCase() !== spec.resolution?.toLowerCase()) {
                  throw new NodeValidationError('视频规格已变化，请刷新并重新确认。Video settings changed. Refresh and confirm again.');
                }
              }
              resolvedTakeDurationSec = spec.durationSec ?? durationSec;
              resolvedTakeResolution = spec.resolution ?? effectiveNode.data.resolution;
              submittedVideoSpec = { durationSec: resolvedTakeDurationSec, resolution: resolvedTakeResolution };
              if (options.overrides?.durationSec === undefined) updatePatch.durationSec = resolvedTakeDurationSec;
              if (options.overrides?.resolution === undefined) updatePatch.resolution = resolvedTakeResolution;
              await beforeDispatch(submission);
            },
            onDispatchRejected: () => {
              dispatched = false;
              if (job.videoDispatch) {
                job = this.upsertJob({ ...job, videoDispatch: undefined });
              }
            },
            onTerminalError: options.onTerminalError,
            onQueueState: async (qState) => {
              if (qState.status === 'queued') {
                const ahead = qState.queueAhead;
                job = this.upsertJob({
                  ...job,
                  status: 'queued',
                  progress: 0,
                  runningStartedAt: undefined,
                  videoDispatch: undefined,
                  videoTask: undefined,
                  queueAhead: ahead,
                  queueReason: qState.queueReason ?? 'video_slot',
                  message:
                    ahead !== undefined && ahead > 0
                      ? `等待视频并发位（前方 ${ahead} 个）`
                      : '等待视频并发位…',
                });
                if (currentNodeVisualStatus !== 'queued') {
                  currentNodeVisualStatus = 'queued';
                  canvas = await this.setNodeStatus(
                    project.id,
                    canvas.id,
                    nodeId,
                    'queued',
                    {
                      lastJobId: jobId,
                      errorMessage: undefined,
                      stale: false,
                      staleReason: undefined,
                      staleSince: undefined,
                    },
                    jobId,
                    revision,
                    runId,
                  );
                }
                return;
              }
              const runningAt = job.runningStartedAt ?? new Date().toISOString();
              job = this.upsertJob({
                ...job,
                status: 'running',
                runningStartedAt: runningAt,
                progress: Math.max(job.progress ?? 0, 10),
                queueAhead: undefined,
                queueReason: undefined,
                message: `正在执行 ${targetNode.data.label || targetNode.type}...`,
              });
              if (currentNodeVisualStatus !== 'running') {
                currentNodeVisualStatus = 'running';
                canvas = await this.setNodeStatus(
                  project.id,
                  canvas.id,
                  nodeId,
                  'running',
                  {
                    lastJobId: jobId,
                    errorMessage: undefined,
                    stale: false,
                    staleReason: undefined,
                    staleSince: undefined,
                  },
                  jobId,
                  revision,
                  runId,
                );
              }
            },
            onReceipt: async event => {
              const { modelId, estimatedCostUsd, ...task } = event;
              const { taskId, workspaceId, status, actualCostUsd } = task;
              trace.videoReceipt(event);
              const take = {
                id: `take-${orderId}`, createdAt: startedAt, modelId, providerId: 'opendesign-account',
                prompt: combinedPrompt, aspectRatio, durationSec: resolvedTakeDurationSec, resolution: resolvedTakeResolution,
                mode: validationContext.mode, costUsd: actualCostUsd ?? estimatedCostUsd,
              };
              job = this.upsertJob({ ...job, videoDispatch: undefined, videoTask: { taskId, workspaceId, status, actualCostUsd } });
              await markSuperseded();
              await setVideoOrder({
                ...task, id: orderId, jobId, canvasId: canvas.id, nodeId, take, inputKey,
                completionDigest: guarded ? receipt.completionDigest : undefined,
              });
            },
            model: requestedModel,
            ...mediaRoute,
            prompt: videoPrompt,
            negativePrompt: effectiveNode.data.negativePrompt,
            aspectRatio,
            resolution: resolvedTakeResolution,
            durationSec,
            generateAudio: effectiveNode.data.generateAudio ?? false,
            firstFramePath,
            lastFramePath,
            referenceImagePaths:
              isTextToVideo || isLipsync || isUpscale || isExtend
                ? []
                : upstream.referenceImagePaths,
            videoPath: usesVideoInput ? upstreamVideoPath : undefined,
            audioPath: isLipsync ? upstreamAudioPath : undefined,
            mode: validationContext.mode,
            nodeMode: modeLower,
            seed: batchSeed,
            idempotencyKey: batchCount > 1 ? `${executionIdempotencyKey}-b${batchIdx}` : executionIdempotencyKey,
            queueTicket: sharedQueueTicket,
            queueMaxConcurrency: options.queueMaxConcurrency,
            queueAbortSignal: options.queueAbortSignal,
            onQueueEntered: batchIdx === 0 ? options.onQueueEntered : undefined,
            onProgress: (pct, msg) => {
              job = this.upsertJob({
                ...job,
                progress: Math.max(job.progress ?? 10, Math.min(95, Math.round(pct))),
                ...(msg ? { message: msg } : {}),
              });
            },
            signal: controller.signal,
          });
          await markSuperseded();
          usedModel = res.model || requestedModel;
          usedProviderId = res.providerId || usedProviderId;
          if (typeof res.costUsd === 'number') {
            totalVideoCost += res.costUsd;
            hasVideoProviderCost = true;
          }

          costUsd = hasVideoProviderCost ? totalVideoCost : usedModel
            ? computeEstimatedCostUsd(usedModel, { durationSec }) * (batchIdx + 1) : 0;
          trace.batchCompleted(costUsd);
          trace.move('save');
          // Retain the gateway duration for asset indexing if probing fails, but never label it as measured.
          const savedVideo = await this.saveVideoOutputs(
            project.id,
            canvas.id,
            nodeId,
            { modelId: usedModel, prompt: combinedPrompt, durationSec: videoOrder?.take.durationSec },
            res.outputs,
          );
          videoMetadataSource = savedVideo.outputMetadataSource;
          const batchRefs = savedVideo.outputAssets;
          savedRefs.push(...batchRefs);

          if (batchIdx < batchCount - 1 && videoOrder) {
            // Commit paid items before starting the next one so a later timeout
            // leaves exactly one recoverable order and no lost takes.
            const history = canvas.nodes.find(n => n.id === nodeId)?.data.takeHistory ?? [];
            canvas = await this.setNodeStatus(project.id, canvas.id, nodeId, 'running', {
              takeHistory: [...history, { ...videoOrder.take, outputAssets: batchRefs, outputMetadataSource: videoMetadataSource }],
              activeTakeIndex: history.length, outputAssets: batchRefs,
            }, jobId, revision);
            await this.recordVideoOrder(project.id, { ...videoOrder, status: 'saved' });
            videoOrder = undefined;
            job = this.upsertJob({
              ...job,
              videoDispatch: undefined,
              videoTask: undefined,
              runningStartedAt: undefined,
            });
          } else if (batchIdx < batchCount - 1 && batchRefs.length > 0) {
            extraTakes.push({
              id: `take-${randomUUID().slice(0, 6)}`,
              createdAt: new Date().toISOString(),
              modelId: usedModel,
              providerId: usedProviderId,
              ...(aspectRatio !== undefined ? { aspectRatio } : {}),
              ...(resolvedTakeResolution !== undefined ? { resolution: resolvedTakeResolution } : {}),
              ...(resolvedTakeDurationSec !== undefined ? { durationSec: resolvedTakeDurationSec } : {}),
              mode: validationContext.mode,
              outputMetadataSource: savedVideo.outputMetadataSource,
              prompt: combinedPrompt,
              costUsd: res.costUsd ?? (usedModel ? computeEstimatedCostUsd(usedModel, { durationSec }) : 0),
              outputAssets: batchRefs,
            });
          }
        }
        updatePatch.outputAssets = savedRefs;
        if (extraTakes.length > 0) {
          (updatePatch as Record<string, unknown>).__extraTakes = extraTakes;
        }
        updatePatch.adaptContinuity = undefined;
        if (reader && usedModel?.startsWith('opendesign:') && savedRefs.length === 1 &&
            productionSequence(canvas)?.cuts.some(c => c.left.video.id === nodeId)) {
          const ref = savedRefs[0];
          const file = await this.store.resolveAssetAbsolutePath(project.id, ref.relativePath);
          reportDirection('正在核对上一段的实际收尾、人物位置和道具…');
          const observed = await noteEnding(canvas, nodeId, ref, file, reader, controller.signal);
          if (observed) updatePatch.adaptContinuity = { ...observed, sourceAssetId: state?.source.id };
        }
      } else if (effectiveNode.type === 'audio') {
        const audioMode = normalizeAudioMode(
          effectiveNode.data.mode,
          effectiveNode.data.audioTrackKind,
          effectiveNode.data.model,
        );
        const requestedModel = effectiveNode.data.model?.trim() || undefined;
        usedModel = requestedModel;
        const textOrPrompt = audioGenerationPrompt(effectiveNode, canvas, combinedPrompt);
        let effectiveVoiceId = audioMode === 'text-to-speech'
          ? effectiveNode.data.speakerVoice || effectiveNode.data.voiceId : undefined;
        if (audioMode === 'text-to-speech' && (effectiveNode.id.startsWith('adapt-') || project.tags?.includes('adaptation'))) {
          const model = requestedModel ?? '';
          // Older adaptation canvases only recorded the speaker in the display label.
          const suppliedVoice = options.overrides?.voiceId || options.overrides?.speakerVoice ||
            effectiveNode.data.voiceId || effectiveNode.data.speakerVoice;
          effectiveVoiceId = compatibleVoice(model, suppliedVoice);
          if (!effectiveVoiceId && speechVoices(model).length) {
            const speaker = effectiveNode.data.speakerName ||
              effectiveNode.data.label.match(/^S\d+ 配音 · (.+)$/)?.[1];
            const cast = (project.entities ?? []).filter(e => e.kind === 'character');
            effectiveVoiceId = (speaker && castVoices(model, cast).get(speaker.trim())) ||
              speechVoices(model)[0].value;
            updatePatch.voiceId = effectiveVoiceId;
          }
        }
        resolvedTakeDurationSec = effectiveNode.data.durationSec;

        dispatched = !this.providers.checksDispatch;
        const res = await this.providers.generateAudio({
          beforeDispatch,
          model: requestedModel,
          ...mediaRoute,
          text: textOrPrompt,
          prompt: textOrPrompt,
          voiceId: effectiveVoiceId,
          mode: effectiveNode.data.mode || audioMode,
          audioTrackKind: effectiveNode.data.audioTrackKind,
          durationSec: effectiveNode.data.durationSec,
          idempotencyKey: executionIdempotencyKey,
          signal: controller.signal,
        });
        usedModel = res.model || requestedModel;
        usedProviderId = res.providerId || usedProviderId;

        costUsd = res.costUsd ?? (usedModel ? computeEstimatedCostUsd(usedModel) : 0);
        trace.move('save');
        if (audioMode === 'text-to-speech' && res.voiceId) {
          updatePatch.voiceId = updatePatch.speakerVoice = res.voiceId;
          updatePatch.voiceSource = effectiveVoiceId ? effectiveNode.data.voiceSource ?? 'selected' : 'default';
        }

        const savedRefs: AssetRef[] = [];
        for (let i = 0; i < res.outputs.length; i++) {
          const out = res.outputs[i];
          const ext = extFromMime(out.mimeType, '.mp3');
          const role =
            effectiveNode.data.audioTrackKind ??
            (audioMode === 'text-to-music'
              ? 'bgm'
              : audioMode === 'text-to-sfx'
                ? 'sfx'
                : 'voiceover');
          const saved = await this.store.saveAssetBuffer(project.id, {
            buffer: out.buffer,
            filename: out.filename || `${effectiveNode.id}-${i + 1}${ext}`,
            kind: 'audio',
            category: 'audio',
            role,
            mimeType: out.mimeType,
            canvasId: canvas.id,
            nodeId: effectiveNode.id,
            model: usedModel,
            prompt: textOrPrompt,
            source: 'generated',
          });
          try {
            const abs = await this.store.resolveAssetAbsolutePath(
              project.id,
              saved.relativePath,
            );
            const probe = await ffmpegMedia.probeMedia(abs);
            const enriched = await this.store.registerExistingAsset(
              project.id,
              saved.relativePath,
              {
                ...saved,
                durationSec: probe.durationSec || undefined,
              },
            );
            savedRefs.push(toAssetRef(enriched));
          } catch {
            savedRefs.push(toAssetRef(saved));
          }
          emitEvent({
            type: 'assets:updated',
            projectId: project.id,
            canvasId: canvas.id,
            payload: { asset: saved },
          });
        }
        updatePatch.outputAssets = savedRefs;
      } else if (effectiveNode.type === 'editor') {
        const clips =
          upstream.visualClips.length > 0
            ? upstream.visualClips
            : upstream.videoClipPaths.length > 0
              ? upstream.videoClipPaths
              : upstream.directImagePaths.map((p) => ({ path: p, durationSec: 3 }));
        if (clips.length === 0) {
          throw new NodeValidationError(
            '剪辑器节点缺少上游视频或图片片段。',
            'editor_missing_media',
          );
        }
        const settings = editorRenderSettings(effectiveNode.data, project.aspectRatio);
        resolvedTakeAspectRatio = settings.aspectRatio;
        const filename = `final-${Date.now()}-${randomUUID()}.mp4`;
        const relativePath = `assets/videos/${filename}`;
        const absOutputPath = path.join(project.rootDir, relativePath);

        const adaptation = effectiveNode.id === 'adapt-editor';
        const sourceProbes = new Map<string, MediaProbeResult>();
        const subtitlesSrt =
          upstream.shots.length > 0
            ? await buildEditorSrt(upstream.shots, clips, controller.signal, sourceProbes)
            : undefined;

        const stitched = await ffmpegMedia.stitchClips({
          signal: controller.signal,
          onProgress: progress => {
            if (progress >= 95 && job.cancellable !== false) {
              releaseStitchCommit = options.beginStitchCommit?.();
            }
            job = this.upsertJob({ ...job, progress, cancellable: progress < 95 });
            controller.signal.throwIfAborted();
          },
          clips,
          sourceProbes,
          audioTracks: upstream.audioTracks,
          outputPath: absOutputPath,
          width: settings.width,
          height: settings.height,
          fps: settings.fps,
          subtitlesSrt,
          burnSubtitles: effectiveNode.data.burnSubtitles,
          keepClipAudio: effectiveNode.data.keepClipAudio,
          smoothClipAudio: adaptation,
        });
        trace.move('save');

        // A shutdown or an external signal can still abort during the final mux.
        if (controller.signal.aborted) {
          await rm(stitched.outputPath, { force: true });
          if (stitched.srtPath) await rm(stitched.srtPath, { force: true });
          controller.signal.throwIfAborted();
        }
        const registered = await this.store.registerExistingAsset(
          project.id,
          relativePath,
          {
            kind: 'video',
            category: 'final',
            role: 'final',
            name: filename,
            width: stitched.width,
            height: stitched.height,
            durationSec: stitched.durationSec,
            canvasId: canvas.id,
            nodeId: effectiveNode.id,
            source: 'generated',
          },
        );
        updatePatch.outputAssets = [toAssetRef(registered)];
        if (adaptation) updatePatch.adaptFilmReview = undefined;
        if (reader && adaptation && effectiveNode.data.adaptProduction?.autoFilmReview) {
          // The MP4 already exists. An optional remote inspection must never
          // discard the render or strand cancellation in the encoder's commit phase.
          releaseStitchCommit?.();
          releaseStitchCommit = undefined;
          job = { ...job, cancellable: true };
          const timeline = await filmSequence(this.store, project.id, canvas, upstream.videoClipPaths);
          if (timeline) {
            reportDirection('正在审片，核对整集动作、声音和镜头衔接…');
            const result = await reviewFilm(timeline, absOutputPath, stitched.durationSec, reader, controller.signal);
            updatePatch.adaptFilmReview = { assetId: registered.id, ...result };
          } else {
            updatePatch.adaptFilmReview = { assetId: registered.id, status: 'unavailable', issues: [] };
          }
        }
        emitEvent({
          type: 'assets:updated',
          projectId: project.id,
          canvasId: canvas.id,
          payload: { asset: registered },
        });
      }

      controller.signal.throwIfAborted();
      trace.move('save');
      costUsd ??= 0;
      const durationMs = Date.now() - startMs;
      job = this.upsertJob({ ...job, cancellable: false });
      const latestNode = canvas.nodes.find((n) => n.id === nodeId) ?? currentNode;
      const isVisualNode =
        effectiveNode.type === 'image' ||
        effectiveNode.type === 'video' ||
        effectiveNode.type === 'editor';
      const extraTakes = ((updatePatch as Record<string, unknown>).__extraTakes as NodeTake[] | undefined) ?? [];
      delete (updatePatch as Record<string, unknown>).__extraTakes;
      const take: NodeTake = {
        id: videoOrder?.take.id ?? `take-${randomUUID().slice(0, 6)}`,
        createdAt: new Date().toISOString(),
        modelId: usedModel,
        providerId: usedProviderId,
        ...(effectiveNode.type === 'audio' && updatePatch.outputAssets?.[0]?.role === 'voiceover'
          ? { voiceId: updatePatch.voiceId || effectiveNode.data.speakerVoice || effectiveNode.data.voiceId }
          : {}),
        ...(isVisualNode && resolvedTakeAspectRatio !== undefined
          ? { aspectRatio: resolvedTakeAspectRatio }
          : {}),
        ...(isVisualNode && resolvedTakeResolution !== undefined
          ? { resolution: resolvedTakeResolution }
          : {}),
        ...(effectiveNode.type === 'image' || effectiveNode.type === 'video'
          ? {
              mode: validationContext.mode,
              outputMetadataSource: effectiveNode.type === 'video' ? videoMetadataSource : 'file' as const,
              ...(effectiveNode.type === 'image' ? { outscale: effectiveNode.data.outscale } : {}),
            }
          : {}),
        ...((effectiveNode.type === 'video' || effectiveNode.type === 'audio') &&
        resolvedTakeDurationSec !== undefined
          ? { durationSec: resolvedTakeDurationSec }
          : {}),
        prompt: combinedPrompt,
        costUsd: videoOrder?.take.costUsd ?? (extraTakes.length > 0 && costUsd !== undefined
          ? Math.max(0, costUsd - extraTakes.reduce((sum, t) => sum + (t.costUsd ?? 0), 0))
          : costUsd),
        durationMs,
        ...(updatePatch.outputText !== undefined
          ? { textContent: updatePatch.outputText }
          : {}),
        ...(updatePatch.outputAssets
          ? { outputAssets: updatePatch.outputAssets }
          : {}),
      };
      const nextTakes = [...(latestNode.data.takeHistory ?? []), ...extraTakes, take];
      if (updatePatch.outputAssets?.length) {
        const inputs = reviewInputs ? reviewFingerprint(reviewInputs, submittedVideoSpec) : undefined;
        const fingerprints = await takeFingerprints(this.store, project.id, inputs, updatePatch.outputAssets, options.canAccessProject)
          .catch(() => undefined);
        if (fingerprints) Object.assign(take, fingerprints);
        // Older takes have no digest. Backfill only the active comparison, never the full history.
        const index = latestNode.data.activeTakeIndex ?? (latestNode.data.takeHistory?.length ?? 0) - 1;
        const prior = latestNode.data.takeHistory?.[index];
        if (take.outputDigest && prior?.outputAssets?.length && !prior.outputDigest) {
          const previous = await takeFingerprints(this.store, project.id, undefined, prior.outputAssets, options.canAccessProject)
            .catch(() => undefined);
          if (previous) nextTakes[index] = { ...prior, outputDigest: previous.outputDigest };
        }
      }
      updatePatch.takeHistory = nextTakes;
      updatePatch.activeTakeIndex = nextTakes.length - 1;
      if (!latestNode.data.model && !options.overrides?.model && usedModel) {
        updatePatch.model = usedModel;
        if (usedProviderId) {
          updatePatch.providerId = usedProviderId;
        }
      }

      canvas = await this.setNodeStatus(
        project.id,
        canvas.id,
        nodeId,
        'completed',
        {
          ...updatePatch,
          lastCostUsd: costUsd,
          lastDurationMs: durationMs,
          errorMessage: undefined,
          stale: false,
          staleReason: undefined,
          staleSince: undefined,
        },
        jobId,
        revision,
        runId,
      );

      const nodeLabel = latestNode.data.label || effectiveNode.type;
      const stalePropagated = await this.propagateDownstreamStale(
        project.id,
        canvas,
        nodeId,
        `上游节点「${nodeLabel}」已更新`,
        revision,
        runId,
      );
      if (stalePropagated.staleIds.length > 0) {
        canvas = stalePropagated.canvas;
        emitEvent({
          type: 'canvas:updated',
          projectId: project.id,
          canvasId: canvas.id,
          payload: { canvas },
        });
      }

      if (videoOrder) {
        await this.recordVideoOrder(project.id, { ...videoOrder, status: 'saved' });
      } else if (costUsd > 0) {
        const updatedProject = await this.store.addProjectCost(project.id, costUsd);
        emitEvent({
          type: 'project:updated',
          projectId: project.id,
          payload: { project: updatedProject },
        });
      }

      if (guarded) await receipt.finish();
      else if (priorPending) await receipt.clearIfPending(priorPending);
      job = this.upsertJob({
        ...job,
        status: 'completed',
        progress: 100,
        queueAhead: undefined,
        queueReason: undefined,
        message: '生成完成',
        totalCostUsd: costUsd,
        finishedAt: new Date().toISOString(),
      });

      const finalNode = canvas.nodes.find((n) => n.id === nodeId)!;
      const finalProviderId = usedProviderId ?? finalNode.data.providerId;
      const finalOutcome =
        job.status === 'cancelled'
          ? 'cancelled'
          : job.status === 'error'
            ? 'failure'
            : 'success';
      emitGenerationFinished({
        model: usedModel ?? finalNode.data.model,
        modelProvider: finalProviderId,
        estimatedCostUsd: finalNode.data.lastCostUsd ?? job.totalCostUsd,
        outcome: finalOutcome,
        ...(finalOutcome !== 'success' && job.error ? { error: job.error } : {}),
      });
      videos?.set(nodeId, { count: (previous?.count ?? 0) + 1, fingerprint: fingerprint(finalNode), job });
      return { node: finalNode, canvas, job };
    } catch (error) {
      const queueStopped = Boolean(
        options.queueAbortSignal?.aborted &&
        error === options.queueAbortSignal.reason &&
        !dispatched &&
        !videoOrder,
      );
      const isCancelled =
        this.cancelledJobs.has(jobId) || controller.signal.aborted || queueStopped;
      if (job.videoDispatch) {
        job = this.upsertJob({ ...job, videoDispatch: isCancelled ? { ...job.videoDispatch, status: 'stopped' } : undefined });
      }
      const msg = isCancelled
        ? cancellationMessage(job)
        : error instanceof Error
          ? error.message
          : String(error);
      // Only definite submit rejections can release a dispatched operation.
      const rejected = (error instanceof OpenDesignMediaError || error instanceof LinkError)
        && [400, 401, 402, 403, 429].includes(error.status ?? 0);
      const rejectionCode = rejected
        ? (error instanceof OpenDesignMediaError ? error.limitCode : undefined) ?? error.billing?.code
          ?? (error.status === 401 ? 'auth_expired' : error.status === 429 ? 'rate_limited' : undefined)
        : undefined;
      if (claimed && ((!dispatched && !videoOrder) || error instanceof MissingProviderCredentialsError || rejected)) {
        await receipt.release();
      }
      if (started && !(error instanceof CanvasRevisionConflictError)) {
        const failed = await this.setNodeStatus(
          project.id,
          canvas.id,
          nodeId,
          isCancelled ? settledIdleStatus : error instanceof VideoPendingError ? 'waiting' : 'error',
          {
            errorMessage: isCancelled || error instanceof VideoPendingError ? undefined : msg,
            errorCode: isCancelled ? undefined : rejectionCode,
            lastDurationMs: Date.now() - startMs,
            stale: false,
            staleReason: undefined,
            staleSince: undefined,
          },
          jobId,
          revision,
          runId,
        ).catch(() => undefined);
        if (rejected && failed?.revision && !isCancelled) options.onRejected?.(failed.revision, failed);
      }
      this.upsertJob({
        ...job,
        status: isCancelled ? 'cancelled' : error instanceof VideoPendingError ? 'waiting' : 'error',
        progress: 100,
        queueAhead: undefined,
        queueReason: undefined,
        ...(isCancelled || error instanceof VideoPendingError ? {} : { error: msg }),
        message: msg,
        finishedAt: new Date().toISOString(),
      });
      if (trace.started || (!recovering && !(error instanceof NodeValidationError) && !(error instanceof CanvasRevisionConflictError))) {
        emitGenerationFinished({
          model: usedModel ?? effectiveNode.data.model,
          modelProvider: usedProviderId ?? effectiveNode.data.providerId,
          estimatedCostUsd: costUsd,
          outcome: isCancelled ? 'cancelled' : 'failure',
          error,
        });
      }
      throw error;
    } finally {
      releaseStitchCommit?.();
      if (this.activeNodeJobs.get(nodeExecKey) === jobId) {
        this.activeNodeJobs.delete(nodeExecKey);
      }
      this.abortControllers.delete(jobId);
      if (options.signal) {
        options.signal.removeEventListener('abort', onParentAbort);
      }
    }
  }

  async selectNodeTake(
    projectId: string,
    canvasId: string | undefined,
    nodeId: string,
    takeIndex: number,
    expectedRevision?: string,
    selectionSeq?: number,
    canAccessProject?: ProjectAccess,
  ): Promise<{ node: CanvasNode; canvas: CanvasDocument; ignored?: boolean }> {
    const canvas = await this.store.getCanvas(projectId, canvasId);
    const seqKey = this.nodeExecutionKey(projectId, canvas.id, nodeId);
    if (selectionSeq !== undefined) {
      const latestSeq = this.nodeTakeSelectionSeq.get(seqKey) ?? 0;
      if (selectionSeq < latestSeq) {
        const existingNode = canvas.nodes.find((n) => n.id === nodeId);
        if (!existingNode) throw new Error(`Node not found: ${nodeId}`);
        return { node: existingNode, canvas, ignored: true };
      }
    }
    if (expectedRevision !== undefined && expectedRevision !== canvas.revision) {
      throw new CanvasRevisionConflictError(expectedRevision, canvas.revision ?? '');
    }
    const { models } = await prepareAudioModelUpdate(
      this.providers,
      async () => canvas,
      nodeId,
      { activeTakeIndex: takeIndex },
    );
    let ignoredStaleSeq = false;
    const { canvas: updatedCanvas, meta: updatedNode } = await this.store.mutateCanvas<CanvasNode>(
      projectId,
      canvas.id,
      async (current) => {
        const existing = current.nodes.find(node => node.id === nodeId);
        if (!existing) {
          throw new Error(`Node not found: ${nodeId}`);
        }
        if (selectionSeq !== undefined) {
          const latestSeq = this.nodeTakeSelectionSeq.get(seqKey) ?? 0;
          if (selectionSeq < latestSeq) {
            ignoredStaleSeq = true;
            return { patch: {}, meta: existing };
          }
          this.nodeTakeSelectionSeq.set(seqKey, selectionSeq);
        }
        const takes = existing.data.takeHistory;
        const chosen = takes?.[takeIndex];
        if (!chosen) {
          throw new Error(`Invalid take index: ${takeIndex}`);
        }
        const enrichedOutputs = await enrichAssetRefsWithDimensions(
          {
            resolveAssetAbsolutePath: (pid, rel) => resolveInputAsset(this.store, pid, rel, canAccessProject),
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
        const nextTakeHistory =
          enrichedOutputs.changed && takes
            ? takes.map((take, idx) =>
                idx === takeIndex ? { ...take, outputAssets: enrichedOutputs.assets } : take,
              )
            : undefined;
        const dataPatch: Partial<CanvasNodeData> = {
          activeTakeIndex: takeIndex,
          ...(enrichedOutputs.assets ? { outputAssets: enrichedOutputs.assets } : {}),
          ...(nextTakeHistory ? { takeHistory: nextTakeHistory } : {}),
          ...(chosen.textContent !== undefined ? { outputText: chosen.textContent } : {}),
          ...(chosen.costUsd !== undefined ? { lastCostUsd: chosen.costUsd } : {}),
          ...(chosen.durationMs !== undefined ? { lastDurationMs: chosen.durationMs } : {}),
        };
        // Selecting a visual result must not replace the next run's settings.
        if (existing.type !== 'image' && existing.type !== 'video') {
          if (chosen.modelId) {
            dataPatch.model = chosen.modelId;
            dataPatch.providerId = chosen.providerId;
          }
          if (chosen.aspectRatio !== undefined) dataPatch.aspectRatio = chosen.aspectRatio;
          if (chosen.resolution !== undefined) dataPatch.resolution = chosen.resolution;
          if (chosen.durationSec !== undefined) dataPatch.durationSec = chosen.durationSec;
        }
        if (existing.type === 'audio') {
          if (chosen.providerId) dataPatch.providerId = chosen.providerId;
          reconcileAudioNodeModelUpdate(existing.data, dataPatch, models);
        }
        const nextNode = { ...existing, data: { ...existing.data, ...dataPatch } };
        return {
          patch: { nodes: current.nodes.map(node => node.id === nodeId ? nextNode : node) },
          meta: nextNode,
        };
      },
      { expectedRevision: expectedRevision ?? canvas.revision },
    );
    if (ignoredStaleSeq) {
      return { node: updatedNode, canvas: updatedCanvas, ignored: true };
    }
    const nodeLabel = updatedNode.data.label || updatedNode.type;
    const stalePropagated = await this.propagateDownstreamStale(
      projectId,
      updatedCanvas,
      nodeId,
      `上游节点「${nodeLabel}」已切换至版本 v${takeIndex + 1}`,
      new ExecutionRevision(updatedCanvas.revision),
    );
    const nextCanvas = stalePropagated.canvas;
    const nextNode = nextCanvas.nodes.find((n) => n.id === nodeId) ?? updatedNode;
    emitEvent({
      type: 'node:updated',
      projectId,
      canvasId: nextCanvas.id,
      nodeId,
      payload: { node: nextNode },
    });
    emitEvent({
      type: 'canvas:updated',
      projectId,
      canvasId: nextCanvas.id,
      payload: { canvas: nextCanvas },
    });
    return { node: nextNode, canvas: nextCanvas };
  }

  private async autoWireDirectorShots(
    projectId: string,
    canvasId: string,
    directorNode: CanvasNode,
    shots: ScriptShot[],
    upstreamRefNodes: readonly CanvasNode[],
    entities: readonly StoryEntity[],
    revision: ExecutionRevision,
  ): Promise<CanvasDocument> {
    const canvas = await this.store.getCanvas(projectId, canvasId);
    const newNodes: CanvasNode[] = [];
    const newEdges: CanvasEdge[] = [];

    const editorId = `editor-${directorNode.id.slice(-6)}-${randomUUID().slice(0, 4)}`;
    const videoNodeIds: string[] = [];
    const audioNodeIds: string[] = [];

    const aspectRatio = directorNode.data.aspectRatio ?? '9:16';
    const shotRefNodeIds = shots.map((shot) =>
      matchShotReferenceNodeIds(shot, upstreamRefNodes, entities),
    );
    const hasAnyShotWithRefs = shotRefNodeIds.some((ids) => ids.length > 0);
    const hasAnyShotWithoutRefs = shotRefNodeIds.some((ids) => ids.length === 0);

    const [t2iBinding, i2iBinding, audBinding, shotVidBindings] = await Promise.all([
      hasAnyShotWithoutRefs
        ? this.providers
            .resolveNodeModelBinding?.({ nodeType: 'image', mode: 'text-to-image', aspectRatio })
            .catch(() => undefined)
        : Promise.resolve(undefined),
      hasAnyShotWithRefs
        ? this.providers
            .resolveNodeModelBinding?.({
              nodeType: 'image',
              mode: 'image-to-image',
              hasReferenceImages: true,
              aspectRatio,
            })
            .catch(() => undefined)
        : Promise.resolve(undefined),
      this.providers
        .resolveNodeModelBinding?.({
          nodeType: 'audio',
          mode: 'text-to-speech',
          initializeVoice: true,
          audioTrackKind: 'voiceover',
        })
        .catch(() => undefined),
      Promise.all(
        shots.map((shot) =>
          this.providers
            .resolveNodeModelBinding?.({
              nodeType: 'video',
              mode: 'image-to-video',
              hasFirstFrame: true,
              aspectRatio,
              durationSec: shot.durationSec || 5,
            })
            .catch(() => undefined),
        ),
      ),
    ]);

    // Reserve preview space using the ratios actually selected by the model bindings.
    const gap = 96;
    const primaryImgBinding = i2iBinding ?? t2iBinding;
    const image = getDefaultNodeDimensions('image', primaryImgBinding?.reconciledParams?.aspectRatio ?? aspectRatio);
    const videos = shotVidBindings.map(binding =>
      getDefaultNodeDimensions('video', binding?.reconciledParams?.aspectRatio ?? aspectRatio),
    );
    const audio = getDefaultNodeDimensions('audio');
    const editor = getDefaultNodeDimensions('editor', aspectRatio);
    const hasDialogue = shots.some(shot => shot.dialogue?.trim());
    const rowHeight = Math.max(image.height, editor.height, audio.height, ...videos.map(v => v.height));
    const rowStep = rowHeight + gap;
    const directorWidth = getDefaultNodeDimensions('director').width;
    const baseX = directorNode.position.x + Math.max(directorWidth, directorNode.width ?? 0) + gap;
    const videoX = baseX + image.width + gap;
    const audioX = videoX + Math.max(...videos.map(v => v.width)) + gap;
    const editorX = hasDialogue ? audioX + audio.width + gap : audioX;

    // Slide the whole branch into the first clear vertical span, preserving existing positions.
    const emptyEditorWidth = 400; // Template picker in EditorNode.
    const right = editorX + Math.max(editor.width, emptyEditorWidth);
    const branchHeight = (shots.length - 1) * rowStep + rowHeight;
    let baseY = directorNode.position.y;
    for (const node of [...canvas.nodes].sort((a, b) => a.position.y - b.position.y)) {
      if (node.position.y >= baseY + branchHeight + gap) break;
      const size = getDefaultNodeDimensions(node.type, node.data.aspectRatio);
      const width = Math.max(size.width, node.width ?? 0, node.type === 'editor' ? emptyEditorWidth : 0);
      if (node.position.x >= right + gap || node.position.x + width + gap <= baseX) continue;
      baseY = Math.max(baseY, node.position.y + Math.max(size.height, node.height ?? 0) + gap);
    }

    for (let i = 0; i < shots.length; i++) {
      const shot = shots[i];
      const vidBinding = shotVidBindings[i];
      const y = baseY + i * rowStep;
      const imgId = `shot-img-${i + 1}-${randomUUID().slice(0, 4)}`;
      const vidId = `shot-vid-${i + 1}-${randomUUID().slice(0, 4)}`;

      shot.imageNodeId = imgId;
      shot.videoNodeId = vidId;

      const shotRefs = shotRefNodeIds[i] ?? [];
      const hasShotRefs = shotRefs.length > 0;
      const imgBinding = hasShotRefs ? i2iBinding : t2iBinding;

      newNodes.push({
        id: imgId,
        type: 'image',
        position: { x: baseX, y },
        data: {
          label: `分镜 ${shot.index} 画面 · ${shot.title}`,
          nodeType: 'image',
          status: 'idle',
          prompt: shot.visualPrompt,
          mode: hasShotRefs ? 'image-to-image' : 'text-to-image',
          ...(imgBinding?.model ? { model: imgBinding.model } : {}),
          ...(imgBinding?.providerId ? { providerId: imgBinding.providerId } : {}),
          aspectRatio,
          ...(imgBinding?.reconciledParams ?? {}),
        },
      });

      newEdges.push({
        id: `edge-${directorNode.id}-${imgId}`,
        source: directorNode.id,
        target: imgId,
      });

      for (const refNodeId of shotRefs) {
        newEdges.push({
          id: `edge-${refNodeId}-${imgId}-ref`,
          source: refNodeId,
          target: imgId,
          sourceHandle: 'out_image',
          targetHandle: 'ref_image',
        });
      }

      newNodes.push({
        id: vidId,
        type: 'video',
        position: { x: videoX, y },
        data: {
          label: `分镜 ${shot.index} 视频`,
          nodeType: 'video',
          status: 'idle',
          prompt: shot.motionPrompt || shot.visualPrompt,
          mode: 'image-to-video',
          ...(vidBinding?.model ? { model: vidBinding.model } : {}),
          ...(vidBinding?.providerId ? { providerId: vidBinding.providerId } : {}),
          durationSec: shot.durationSec || 5,
          aspectRatio,
          ...(vidBinding?.reconciledParams ?? {}),
        },
      });

      newEdges.push({
        id: `edge-${imgId}-${vidId}`,
        source: imgId,
        target: vidId,
      });

      videoNodeIds.push(vidId);

      if (shot.dialogue && shot.dialogue.trim()) {
        const audId = `shot-aud-${i + 1}-${randomUUID().slice(0, 4)}`;
        shot.audioNodeId = audId;
        newNodes.push({
          id: audId,
          type: 'audio',
          position: { x: audioX, y },
          data: {
            label: `分镜 ${shot.index} 配音`,
            nodeType: 'audio',
            status: 'idle',
            dialogueText: shot.dialogue,
            prompt: shot.dialogue,
            ...(audBinding?.model ? { model: audBinding.model } : {}),
            ...(audBinding?.providerId ? { providerId: audBinding.providerId } : {}),
            ...audBinding?.reconciledParams,
            mode: 'text-to-speech',
            audioTrackKind: 'voiceover',
          },
        });
        newEdges.push({
          id: `edge-${directorNode.id}-${audId}`,
          source: directorNode.id,
          target: audId,
        });
        audioNodeIds.push(audId);
      }
    }

    newNodes.push({
      id: editorId,
      type: 'editor',
      position: {
        x: editorX,
        y: baseY + ((shots.length - 1) * rowStep) / 2,
      },
      data: {
        label: '成片剪辑合成',
        nodeType: 'editor',
        status: 'idle',
        aspectRatio,
        resolution: '1080p',
      },
    });

    for (const vidId of videoNodeIds) {
      newEdges.push({
        id: `edge-${vidId}-${editorId}`,
        source: vidId,
        target: editorId,
      });
    }
    for (const audId of audioNodeIds) {
      newEdges.push({
        id: `edge-${audId}-${editorId}`,
        source: audId,
        target: editorId,
      });
    }

    const result = await this.withCanvasWriteQueue(projectId, canvasId, async () => {
      const beforeRev = canvas.revision;
      const saved = await revision.write(async expectedRevision => ({
        canvas: await this.store.updateCanvas(projectId, canvasId, {
          nodes: [...canvas.nodes, ...newNodes],
          edges: [...canvas.edges, ...newEdges],
        }, { expectedRevision }),
      }));
      this.recordCanvasTransition(
        projectId,
        canvasId,
        beforeRev,
        saved.canvas.revision,
        'graph_mutation',
        [directorNode.id, ...newNodes.map((n) => n.id)],
      );
      return saved;
    });
    return result.canvas;
  }

  private computeTopologicalLevels(
    canvas: CanvasDocument,
    targetIds?: Set<string>,
  ): CanvasNode[][] {
    const nodes = canvas.nodes.filter(n => (!targetIds || targetIds.has(n.id)) && !isWorkflowSource(canvas, n));
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const inDegree = new Map<string, number>();
    const outgoing = new Map<string, string[]>();

    for (const n of nodes) {
      inDegree.set(n.id, 0);
      outgoing.set(n.id, []);
    }

    for (const edge of canvas.edges) {
      if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
      outgoing.get(edge.source)!.push(edge.target);
      inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
    }

    const levels: CanvasNode[][] = [];
    let queue = nodes.filter((n) => (inDegree.get(n.id) ?? 0) === 0);
    let visited = 0;

    while (queue.length > 0) {
      levels.push(queue);
      visited += queue.length;
      const nextQueue: CanvasNode[] = [];
      for (const n of queue) {
        for (const targetId of outgoing.get(n.id) ?? []) {
          const deg = (inDegree.get(targetId) ?? 1) - 1;
          inDegree.set(targetId, deg);
          if (deg === 0) {
            const target = nodeMap.get(targetId);
            if (target) nextQueue.push(target);
          }
        }
      }
      queue = nextQueue;
    }

    if (visited < nodes.length) {
      throw new Error('Workflow graph contains a cycle; please remove circular edges');
    }
    return levels;
  }

  async runWorkflow(
    projectId: string,
    canvasId?: string,
    options: RunWorkflowOptions = {},
  ): Promise<{ canvas: CanvasDocument; job: WorkflowJob }> {
    const run = () => this.executeWorkflow(projectId, canvasId, options);
    return this.providers.withWorkflowAccount?.(run) ?? run();
  }

  private async executeWorkflow(
    projectId: string,
    canvasId?: string,
    options: RunWorkflowOptions = {},
  ): Promise<{ canvas: CanvasDocument; job: WorkflowJob }> {
    const wfStartMs = Date.now();
    const project = await this.store.getProject(projectId);
    const initialCanvas = await this.store.getCanvas(projectId, canvasId);
    // Validate the scope before any deduplication. Never expand a missing selection.
    const scope = parseWorkflowScope(options);
    const isAdaptation = project.tags?.includes('adaptation');
    const guarded = isGuarded(options);
    const direct = isAdaptation && initialCanvas.nodes.some(n =>
      n.id === 'adapt-editor' && n.data.adaptProduction?.directVideo);
    const targetIds = 'nodeIds' in scope ? new Set(scope.nodeIds)
      : isAdaptation && (!guarded || direct) ? new Set(initialCanvas.nodes
        .filter(n => !direct || n.type !== 'image' || !/^adapt-(?:char-\d+|scene-\d+|shot-\d+-img)$/.test(n.id))
        .filter(n => guarded || n.data.status !== 'completed' || !(n.data.outputText || n.data.outputAssets?.length))
        .map(n => n.id)) : undefined;
    const known = new Set(initialCanvas.nodes.map(n => n.id));
    const activeWorkflowTargets = new Set<string>(targetIds ?? known);
    let activeWorkflowProtected = this.computeProtectedNodeIds(initialCanvas, activeWorkflowTargets);
    const releaseCancelledChildFromScope = (cancelledId: string) => {
      if (!activeWorkflowTargets.has(cancelledId)) return;
      const outgoing = new Map<string, string[]>();
      for (const edge of initialCanvas.edges) {
        const list = outgoing.get(edge.source) ?? [];
        list.push(edge.target);
        outgoing.set(edge.source, list);
      }
      const stack = [cancelledId];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        if (!activeWorkflowTargets.delete(cur)) continue;
        for (const target of outgoing.get(cur) ?? []) {
          if (activeWorkflowTargets.has(target)) stack.push(target);
        }
      }
      activeWorkflowProtected = this.computeProtectedNodeIds(initialCanvas, activeWorkflowTargets);
    };
    const runId = options.jobId ?? `wf-${randomUUID()}`;
    let effectiveExpectedRevision = options.expectedRevision;
    if (effectiveExpectedRevision !== undefined && effectiveExpectedRevision !== initialCanvas.revision) {
      if (
        initialCanvas.revision &&
        this.canFastForwardRevision(project.id, initialCanvas.id, effectiveExpectedRevision, initialCanvas.revision, {
          runId,
          targetNodeIds: activeWorkflowTargets,
          protectedNodeIds: activeWorkflowProtected,
          transientOnly: !this.hasActiveJobsOnCanvas(project.id, initialCanvas.id),
        })
      ) {
        effectiveExpectedRevision = initialCanvas.revision;
      } else {
        throw new CanvasRevisionConflictError(effectiveExpectedRevision, initialCanvas.revision ?? '');
      }
    }
    const revision = new ExecutionRevision(
      guarded ? (effectiveExpectedRevision ?? initialCanvas.revision) : undefined,
      (expected, current) =>
        this.canFastForwardRevision(project.id, initialCanvas.id, expected, current, {
          runId,
          targetNodeIds: activeWorkflowTargets,
          protectedNodeIds: activeWorkflowProtected,
        }),
    );
    for (const id of targetIds ?? known) {
      if (!known.has(id)) throw new NodeValidationError(`Node not found: ${id}`);
      if (options.authorizedNodeIds && !options.authorizedNodeIds.includes(id)) {
        throw new NodeValidationError(`Node is outside the authorized scope: ${id}`);
      }
      if (guarded) {
        const key = options.idempotencyKey?.trim();
        const order = outstandingVideoOrder(project, initialCanvas.id, id);
        await new ExecutionReceipt(project.rootDir, initialCanvas.id, id, key ? `${key}:${id}` : undefined)
          .check(recoveringJobId(order));
      }
    }
    const scheduled = isAdaptation && !guarded && project.adaptationMeta && this.providers.reviewVideo
      ? shootingSchedule(initialCanvas, targetIds) : initialCanvas;
    const levels = this.computeTopologicalLevels(scheduled, targetIds);
    const totalNodes = levels.reduce((acc, lvl) => acc + lvl.length, 0);
    const requestedConcurrency = options.concurrency ?? 3;
    const concurrency = Number.isInteger(requestedConcurrency) ? Math.max(1, Math.min(4, requestedConcurrency)) : 3;
    const stopOnError = guarded || (options.stopOnError ?? !isAdaptation);

    // A stale selection can invalidate every take. Refresh once for this run's
    // scope, including downstream video, before charging for any upstream asset.
    const recovering = (node: CanvasNode) => restoreOnlyVideoOrder(project, initialCanvas,
      applyNodeOverrides(node, { ...options.reviewedOverrides?.get(node.id) }));
    if (isAdaptation && totalNodes && this.providers.preflightAdaptationMedia) {
      const selected = levels.flat().filter(node => !recovering(node)).map(node => bindExecutionProvider(node, options).node);
      if (selected.length) await this.providers.preflightAdaptationMedia(selected, options.signal);
      await revision.check(() => this.store.getCanvas(project.id, initialCanvas.id));
    }

    if (totalNodes > 0 && stopOnError) {
      const planned = new Set<string>();
      const validatedNodes: CanvasNode[] = [];
      const validationContexts = new Map<string, NodeModelValidationContext>();
      const batches = levels.flatMap((level) => Array.from({ length: Math.ceil(level.length / concurrency) },
        (_, index) => level.slice(index * concurrency, (index + 1) * concurrency)));
      for (const batch of batches) {
        for (const original of batch) {
          if (recovering(original)) continue;
          const requested = applyNodeOverrides(original, { ...options.reviewedOverrides?.get(original.id) });
          const { node, requiredProviderId } = bindExecutionProvider(requested, options);
          try {
            const { upstream, videoMode, firstFramePath, lastFramePath } = await this.prepareAndValidateNodeInputs(
              project,
              initialCanvas,
              node,
              planned,
              options.signal,
              options.canAccessProject,
            );
            validatedNodes.push(node);
            const context = this.buildModelValidationContext(node, upstream, project, videoMode, firstFramePath, lastFramePath);
            if (requiredProviderId) context.requireProvider = true;
            validationContexts.set(node.id, context);
          } catch (error) {
            if (error instanceof NodeValidationError) {
              const formatted = formatWorkflowValidationIssue(
                {
                  code: error.code ?? 'text_missing_input',
                  message: error.message,
                  nodeId: node.id,
                  nodeType: node.type,
                },
                node,
                totalNodes,
              );
              throw new NodeValidationError(formatted.message, error.code);
            }
            throw error;
          }
        }
        for (const node of batch) planned.add(node.id);
      }
      try {
        if (validatedNodes.length) await this.providers.validateMediaBindings?.(validatedNodes, options.signal, validationContexts);
      } catch (error) {
        if (!(error instanceof NodeValidationError) && !(error instanceof CanvasRevisionConflictError)) {
          this.tracker?.trackWorkflowRunFinished({
            workId: project.id,
            chatId: options.tracking?.chatId,
            turnId: options.tracking?.turnId,
            caller: options.tracking?.caller ?? 'ui',
            totalNodes,
            executedNodes: 0,
            succeededNodes: 0,
            failedNodes: 0,
            cancelledNodes: 0,
            durationMs: Date.now() - wfStartMs,
            outcome: options.signal?.aborted ? 'cancelled' : 'failure',
            error,
            ctx: options.tracking?.ctx,
          });
        }
        throw error;
      }
    }

    if (options.jobId && this.cancelledJobs.has(options.jobId)) throw new Error('Job cancelled');
    const jobId = runId;
    const workflowIdempotencyKey = options.idempotencyKey?.trim() || jobId;
    const startedAt = new Date().toISOString();
    const wfController = this.abortControllers.get(jobId) ?? new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, wfController.signal]) : wfController.signal;
    signal.throwIfAborted();
    this.abortControllers.set(jobId, wfController);

    let job = this.upsertJob({
      id: jobId,
      projectId: project.id,
      canvasId: initialCanvas.id,
      kind: 'workflow',
      cancellable: true,
      status: 'running',
      progress: 0,
      message: `开始运行工作流（共 ${totalNodes} 个节点）`,
      startedAt,
      runningStartedAt: startedAt,
    });

    options.onWorkflowStarted?.(job.id);
    if (totalNodes === 0) {
      this.abortControllers.delete(jobId);
      job = this.upsertJob({
        ...job,
        status: 'completed',
        progress: 100,
        message: '画布中没有可运行的节点',
        finishedAt: new Date().toISOString(),
      });
      this.tracker?.trackWorkflowRunFinished({
        workId: project.id,
        chatId: options.tracking?.chatId,
        turnId: options.tracking?.turnId,
        caller: options.tracking?.caller ?? 'ui',
        totalNodes: 0,
        executedNodes: 0,
        succeededNodes: 0,
        failedNodes: 0,
        cancelledNodes: 0,
        durationMs: Date.now() - wfStartMs,
        outcome: 'success',
        ctx: options.tracking?.ctx,
      });
      return { canvas: initialCanvas, job };
    }

    const unavailable = new Set<string>();
    const recoveredVideos = new Set<string>();
    const failures: string[] = [];
    let unconfirmedVideo: VideoPendingError | undefined; // Reported after the other shots settle.
    const incoming = new Map<string, string[]>();
    for (const edge of scheduled.edges) {
      const sources = incoming.get(edge.target) ?? [];
      sources.push(edge.source);
      incoming.set(edge.target, sources);
    }
    let executedNodes = 0;
    let succeededNodes = 0, failedNodes = 0, heldNodes = 0;
    let cancelledNodes = 0;
    let firstFailureError: unknown;
    let totalCostUsd = 0;
    // Parallel editors can overlap. Keep the workflow locked until the last
    // editor has attached its final asset to the canvas.
    let committingEditors = 0;
    const beginStitchCommit = () => {
      if (++committingEditors === 1) job = this.upsertJob({ ...job, cancellable: false });
      return () => {
        if (--committingEditors === 0) job = this.upsertJob({ ...job, cancellable: true });
      };
    };

    try {
      // Upfront stale-error clearing across all target levels so waiting downstream
      // nodes never display stale red borders or error strips while earlier nodes run.
      const allPlannedIds = new Set(levels.flat().map((n) => n.id));
      const latestAtStart = await this.store.getCanvas(project.id, initialCanvas.id);
      const staleErrorClearMap = new Map<
        string,
        { status: (existing: CanvasNode) => NodeStatus; extra: Partial<CanvasNode['data']> }
      >();
      for (const n of latestAtStart.nodes) {
        if (!allPlannedIds.has(n.id)) continue;
        if (this.activeNodeJobs.has(this.nodeExecutionKey(project.id, initialCanvas.id, n.id))) continue;
        if (n.data.status === 'error' || n.data.errorMessage || n.data.errorCode) {
          staleErrorClearMap.set(n.id, {
            status: (existing) => (existing.data.status === 'error' ? settledIdleStatus(existing) : existing.data.status),
            extra: { errorMessage: undefined, errorCode: undefined },
          });
        }
      }
      if (staleErrorClearMap.size > 0) {
        await this.setNodesTransientStatus(project.id, initialCanvas.id, staleErrorClearMap, revision, jobId);
      }

      for (const level of levels) {
        if (this.cancelledJobs.has(jobId) || signal.aborted) {
          throw new Error('工作流已取消');
        }
        let ready: CanvasNode[] = [];
        for (const node of level) {
          signal.throwIfAborted();
          // Propagate a failed dependency through the graph, even if a prior take exists.
          if (!recovering(node) && incoming.get(node.id)?.some(id => unavailable.has(id))) {
            unavailable.add(node.id);
            await this.setNodeStatus(project.id, initialCanvas.id, node.id, 'error', {
              errorMessage: '上游节点未完成，已跳过。请先重试失败的上游节点。',
            }, undefined, revision, jobId);
          } else {
            ready.push(node);
          }
        }
        const reviews = new Map<string, FrameReview>();
        if (isAdaptation && !direct && project.adaptationMeta && this.providers.reviewFrames &&
            ready.some(n => n.type === 'video' && !recovering(n)) && !guarded) {
          const current = await this.store.getCanvas(project.id, initialCanvas.id);
          await revision.check(async () => current);
          const videoIds = new Set(ready.filter(n => n.type === 'video' && !recovering(n)).map(n => n.id));
          await options.checkAccount?.();
          const findings = await reviewKeyframes(
            current, videoIds, rel => this.store.resolveAssetAbsolutePath(project.id, rel),
            this.providers.reviewFrames, signal, () => {
              job = this.upsertJob({ ...job, message: '正在核对相邻首帧的人物、动作和道具…' });
            },
          );
          signal.throwIfAborted();
          for (const [id, { message, ...review }] of findings) {
            if (review.status !== 'hold') {
              reviews.set(id, review);
              continue;
            }
            const problem = message || '请先核对这一镜的首帧与相邻镜头。';
            unavailable.add(id);
            heldNodes++;
            failures.push(problem);
            await this.setNodeStatus(project.id, initialCanvas.id, id, 'error', {
              adaptFrameReview: review, errorMessage: problem,
            }, undefined, revision, jobId);
            if (stopOnError) throw new Error(problem);
          }
          ready = ready.filter(n => !unavailable.has(n.id));
        }
        if (ready.length === 0) continue;

        // Text-to-video takes in the same topological level have no
        // frame dependency. Keep the bounded workflow pool and OD rate-limit handling.
        const hasSerialVideoModel = isAdaptation && !direct && ready.some(
          (n) => n.type === 'video' && (n.data.model ?? '').startsWith('opendesign:'),
        );
        const levelConcurrency = hasSerialVideoModel ? 1 : concurrency;
        const isAdaptationImageBatch =
          isAdaptation &&
          !guarded &&
          ready.length > 1 &&
          ready.every(
            (n) =>
              n.type === 'image' &&
              Boolean(n.data.model?.startsWith('opendesign:')) &&
              n.data.model === ready[0].data.model,
          );

        const directOdVideoIds = new Set<string>();
        const directVideoTickets = new Map<string, number>();
        if (!hasSerialVideoModel && this.providers.checksDispatch && this.providers.isOpenDesignVideo) {
          const odQueue = getOpenDesignVideoQueue();
          for (const node of ready) {
            if (node.type !== 'video') continue;
            const bound = bindExecutionProvider(
              applyNodeOverrides(node, { ...options.reviewedOverrides?.get(node.id) }),
              options,
            ).node;
            if (await this.providers.isOpenDesignVideo(bound, signal)) {
              directOdVideoIds.add(node.id);
              directVideoTickets.set(node.id, odQueue.allocateTicket());
            }
          }
        }

        // Pre-register every non-busy ready node in the level as `'queued'` with its own
        // cancellable WorkflowJob and activeNodeJobs lock so waiting cards clear stale errors
        // immediately, expose per-node cancel `×`, and survive canvas reconcile/merge.
        type PreRegEntry = {
          node: CanvasNode;
          jobId: string;
          nodeExecKey: string;
          controller: AbortController;
          onParentAbort: () => void;
          onPreCancel: () => void;
          startedRun: boolean;
        };
        const preRegistered = new Map<string, PreRegEntry>();
        const queuePatch = new Map<string, { status: NodeStatus; extra: Partial<CanvasNode['data']> }>();
        for (const node of ready) {
          const nodeExecKey = this.nodeExecutionKey(project.id, initialCanvas.id, node.id);
          if (this.activeNodeJobs.has(nodeExecKey)) continue;
          const childJobId = `job-${randomUUID()}`;
          const childController = new AbortController();
          const onParentAbort = () => childController.abort(signal.reason);
          if (signal.aborted) {
            childController.abort(signal.reason);
          } else {
            signal.addEventListener('abort', onParentAbort, { once: true });
          }
          this.abortControllers.set(childJobId, childController);
          this.activeNodeJobs.set(nodeExecKey, childJobId);
          this.upsertJob({
            id: childJobId,
            projectId: project.id,
            canvasId: initialCanvas.id,
            nodeId: node.id,
            workflowJobId: jobId,
            kind: node.type === 'director' ? 'director' : node.type === 'editor' ? 'stitch' : 'node',
            cancellable: true,
            status: 'queued',
            progress: 0,
            queueReason: node.type === 'video' ? 'video_slot' : 'workflow',
            message: node.type === 'video' ? '等待视频并发位…' : '排队等待中…',
            startedAt: new Date().toISOString(),
          });
          const entry: PreRegEntry = {
            node,
            jobId: childJobId,
            nodeExecKey,
            controller: childController,
            onParentAbort,
            onPreCancel: () => {
              const isChildOnlyUserCancel =
                this.cancelledJobs.has(childJobId) &&
                !this.cancelledJobs.has(jobId) &&
                !signal.aborted;
              if (!isChildOnlyUserCancel) {
                return;
              }
              // Drop the cancelled shot (and skipped downstream targets) from this workflow's
              // revision scope immediately so manually re-running it never triggers 409 on siblings.
              releaseCancelledChildFromScope(node.id);
              if (entry.startedRun) {
                return;
              }
              if (this.activeNodeJobs.get(nodeExecKey) === childJobId) {
                this.activeNodeJobs.delete(nodeExecKey);
              }
              this.abortControllers.delete(childJobId);
              void this.setNodeStatus(
                project.id,
                initialCanvas.id,
                node.id,
                settledIdleStatus,
                { errorMessage: undefined, errorCode: undefined },
                childJobId,
                revision,
                jobId,
              ).catch(() => undefined);
            },
            startedRun: false,
          };
          childController.signal.addEventListener('abort', entry.onPreCancel, { once: true });
          preRegistered.set(node.id, entry);
          queuePatch.set(node.id, {
            status: 'queued',
            extra: {
              lastJobId: childJobId,
              errorMessage: undefined,
              errorCode: undefined,
              stale: false,
              staleReason: undefined,
              staleSince: undefined,
            },
          });
        }
        if (queuePatch.size > 0) {
          await this.setNodesTransientStatus(project.id, initialCanvas.id, queuePatch, revision, jobId);
        }

        const stopQueuedController = new AbortController();
        const siblingStopReason = new Error('Workflow stopped due to sibling error');
        let rejected = false;
        let lastRejectedCanvas: CanvasDocument | undefined;
        let pendingThrow: unknown;
        let hasPendingThrow = false;
        const settledErrorsByNode = new Map<string, unknown>();

        const runSingleReadyNode = async (node: CanvasNode, onQueueEntered?: () => void) => {
          const preReg = preRegistered.get(node.id);
          if (preReg) {
            if (this.cancelledJobs.has(preReg.jobId) && !this.cancelledJobs.has(jobId) && !signal.aborted) {
              preReg.startedRun = true;
              releaseCancelledChildFromScope(node.id);
              cancelledNodes += 1;
              unavailable.add(node.id);
              onQueueEntered?.();
              return;
            }
            if (stopQueuedController.signal.aborted || signal.aborted) {
              onQueueEntered?.();
              return;
            }
            preReg.startedRun = true;
          }
          try {
            const res = await this.runNode(
              project.id,
              initialCanvas.id,
              node.id,
              {
                guarded,
                canAccessProject: options.canAccessProject,
                expectedVideoSpecs: options.expectedVideoSpecs,
                checkLogin: options.checkLogin,
                onRejected: (_rev, failedCanvas) => {
                  rejected = true;
                  if (failedCanvas) lastRejectedCanvas = failedCanvas;
                },
                checkAccount: options.checkAccount,
                authorizedNodeIds: options.authorizedNodeIds,
                requiredProviderId: options.requiredProviderId,
                requiredProviderIds: options.requiredProviderIds,
                conversationKey: options.conversationKey,
                overrides: options.reviewedOverrides?.get(node.id),
                autoCreateWorkflow: false,
                frameReview: reviews.get(node.id),
                reportDirection: message => { job = this.upsertJob({ ...job, message }); },
                jobId: preReg?.jobId,
                preRegistered: Boolean(preReg),
                signal: preReg ? preReg.controller.signal : signal,
                queueAbortSignal: stopQueuedController.signal,
                onQueueEntered,
                onTerminalError: (err) => {
                  const childCancelled = Boolean(
                    preReg &&
                    this.cancelledJobs.has(preReg.jobId) &&
                    !this.cancelledJobs.has(jobId) &&
                    !signal.aborted,
                  );
                  if (childCancelled) return;
                  const workspaceFatal =
                    (err instanceof OpenDesignMediaError || err instanceof LinkError) &&
                    (err.status === 401 || err.status === 402);
                  if (stopOnError || workspaceFatal || err instanceof CanvasRevisionConflictError || pendingVideoStopsQueue(err, isAdaptation)) {
                    if (!stopQueuedController.signal.aborted) stopQueuedController.abort(siblingStopReason);
                  }
                },
                queueTicket: directVideoTickets.get(node.id),
                queueMaxConcurrency: directOdVideoIds.has(node.id) ? levelConcurrency : undefined,
                idempotencyKey: `${workflowIdempotencyKey}:${node.id}`,
                workflowJobId: jobId,
                beginStitchCommit,
                tracking: {
                  ctx: options.tracking?.ctx,
                  caller: options.tracking?.caller ?? 'ui',
                  chatId: options.tracking?.chatId,
                  turnId: options.tracking?.turnId,
                  runScope: 'workflow',
                },
              },
              revision,
            );
            executedNodes += 1;
            succeededNodes += 1;
            if (res.job.videoTask?.status === 'saved') recoveredVideos.add(res.node.id);
            totalCostUsd += res.node.data.lastCostUsd ?? 0;
            job = this.upsertJob({
              ...job,
              progress: Math.round((succeededNodes / totalNodes) * 100),
              message: `已完成 ${succeededNodes}/${totalNodes} 个节点`,
              totalCostUsd: Number(totalCostUsd.toFixed(5)),
            });
          } catch (reason) {
            settledErrorsByNode.set(node.id, reason);
            const childUserCancelled = Boolean(
              preReg &&
              this.cancelledJobs.has(preReg.jobId) &&
              !this.cancelledJobs.has(jobId) &&
              !signal.aborted,
            );
            const reasonIsAbort = reason instanceof Error && reason.name === 'AbortError';
            const stoppedBySibling = Boolean(
              stopQueuedController.signal.aborted &&
              !signal.aborted &&
              !childUserCancelled &&
              reason === siblingStopReason,
            );
            if (childUserCancelled) {
              // Individual child cancel skips only direct downstream dependents; siblings keep running.
              releaseCancelledChildFromScope(node.id);
              cancelledNodes += 1;
              unavailable.add(node.id);
              return;
            }
            if (stoppedBySibling) {
              cancelledNodes += 1;
              return;
            }
            const wfCancelled = this.cancelledJobs.has(jobId) || signal.aborted || reasonIsAbort;
            if (wfCancelled) {
              cancelledNodes += 1;
              if (!hasPendingThrow) {
                pendingThrow = reason;
                hasPendingThrow = true;
              }
              return;
            }
            executedNodes += 1;
            failedNodes += 1;
            if (firstFailureError === undefined) firstFailureError = reason;
            const workspaceFatal =
              (reason instanceof OpenDesignMediaError || reason instanceof LinkError) &&
              (reason.status === 401 || reason.status === 402);
            let adaptationPauseError: Error | undefined;
            if (isAdaptation) {
              if (
                node.type === 'video' &&
                (reason instanceof VideoSubmissionUnknownError ||
                  (reason instanceof Error && /video submission and charge unknown/i.test(reason.message)))
              ) {
                adaptationPauseError = new Error('视频提交和扣费状态未知，已暂停后续拍摄。请先核对工作区订单。');
              } else if (
                reason instanceof OpenDesignMediaError &&
                (reason.billing?.code ?? reason.limitCode) === 'tier_limit_exceeded'
              ) {
                adaptationPauseError = new Error('当前工作区套餐不含此模型。请在「模型与声音设置」更换模型，已完成的素材会保留。');
              } else if (node.type === 'video') {
                const latest = await this.store.getProject(project.id).catch(() => project);
                if (outstandingVideoOrder(latest, initialCanvas.id, node.id)?.status === 'pending') {
                  adaptationPauseError = new Error('视频订单待确认，已暂停后续拍摄。请先查询原订单。');
                }
              }
            }
            if (
              stopOnError ||
              workspaceFatal ||
              adaptationPauseError ||
              pendingVideoStopsQueue(reason, isAdaptation) ||
              reason instanceof CanvasRevisionConflictError
            ) {
              if (!stopQueuedController.signal.aborted) stopQueuedController.abort(siblingStopReason);
              if (!hasPendingThrow) {
                pendingThrow = adaptationPauseError ?? reason;
                hasPendingThrow = true;
              }
            } else {
              unavailable.add(node.id);
              if (reason instanceof VideoPendingError) unconfirmedVideo ??= reason;
              else failures.push(`${node.data.label} · ${reason instanceof Error ? reason.message : String(reason)}`);
            }
          } finally {
            onQueueEntered?.();
          }
        };

        try {
          if (isAdaptationImageBatch) {
            for (let i = 0; i < ready.length; i += levelConcurrency) {
              signal.throwIfAborted();
              const batch = ready.slice(i, i + levelConcurrency);
              await Promise.all(batch.map((node) => runSingleReadyNode(node)));
              if (hasPendingThrow) break;
              signal.throwIfAborted();
              // A full preparation batch failed on the same upstream. Keep later
              // shots pending instead of submitting the same broken model repeatedly.
              if (
                batch.length > 1 &&
                batch.every((n) => {
                  const err = settledErrorsByNode.get(n.id);
                  return err instanceof Error && /server_busy|provider_error|unknown or unavailable model/i.test(err.message);
                })
              ) {
                throw new Error('本批生图请求均未成功，已暂停后续生成。请稍后重试或在「模型与声音设置」更换生图模型。');
              }
            }
          } else {
            const directVideos = ready.filter((n) => directOdVideoIds.has(n.id));
            const pooledNodes = ready.filter((n) => !directOdVideoIds.has(n.id));
            // Enter OpenDesign video queue in strict level order so Shot 1 always claims
            // the first slot ahead of Shot 2..N instead of racing on local disk pre-reads.
            let prevQueueEntry = Promise.resolve();
            const directPromises = directVideos.map((node) => {
              const waitTurn = prevQueueEntry;
              const entered = Promise.withResolvers<void>();
              prevQueueEntry = entered.promise;
              return waitTurn.then(() => runSingleReadyNode(node, () => entered.resolve()));
            });
            let nextPoolIndex = 0;
            const workerCount = Math.min(levelConcurrency, pooledNodes.length);
            const poolWorkers = Array.from({ length: workerCount }, async () => {
              while (nextPoolIndex < pooledNodes.length) {
                if (signal.aborted || stopQueuedController.signal.aborted || hasPendingThrow) break;
                const node = pooledNodes[nextPoolIndex++];
                await runSingleReadyNode(node);
              }
            });
            await Promise.all([...directPromises, ...poolWorkers]);
          }
        } finally {
          const cleanupPatch = new Map<
            string,
            { status: (existing: CanvasNode) => NodeStatus; extra: Partial<CanvasNode['data']>; expectedJobId: string }
          >();
          for (const entry of preRegistered.values()) {
            signal.removeEventListener('abort', entry.onParentAbort);
            entry.controller.signal.removeEventListener('abort', entry.onPreCancel);
            if (this.activeNodeJobs.get(entry.nodeExecKey) === entry.jobId) {
              this.activeNodeJobs.delete(entry.nodeExecKey);
              this.abortControllers.delete(entry.jobId);
              const existingJob = this.jobs.get(entry.jobId);
              if (existingJob && !existingJob.finishedAt) {
                this.upsertJob({
                  ...existingJob,
                  status: 'cancelled',
                  progress: 100,
                  queueAhead: undefined,
                  queueReason: undefined,
                  videoDispatch: undefined,
                  message: '已取消',
                  finishedAt: new Date().toISOString(),
                });
              }
              cleanupPatch.set(entry.node.id, {
                status: settledIdleStatus,
                extra: { errorMessage: undefined, errorCode: undefined },
                expectedJobId: entry.jobId,
              });
            }
          }
          if (cleanupPatch.size > 0) {
            await this.setNodesTransientStatus(project.id, initialCanvas.id, cleanupPatch, revision, jobId).catch(() => undefined);
          }
        }

        // A sibling can finish after a rejection. Advance only from the last
        // committed write in this level, never from a fresh canvas read.
        if (rejected && revision.current) options.onRejected?.(revision.current, lastRejectedCanvas);
        if (hasPendingThrow) throw pendingThrow;
        signal.throwIfAborted();
      }

      let finalCanvas = await this.store.getCanvas(project.id, initialCanvas.id);
      await revision.check(async () => finalCanvas);
      if (!failures.length && !guarded && isAdaptation && project.adaptationMeta && options.expectedRevision &&
          initialCanvas.nodes.find(n => n.id === 'adapt-editor')?.data.adaptProduction?.autoRetake) {
        const check = async () => {
          await options.checkAccount?.();
          await revision.check(() => this.store.getCanvas(project.id, initialCanvas.id));
          signal.throwIfAborted();
        };
        const nodes = await repairOnce({
          project, canvas: finalCanvas, store: this.store, providers: this.providers,
          // Checking a paid order cannot authorize an automatic paid retake.
          selected: new Set([...(targetIds ?? known)].filter(id => !recoveredVideos.has(id))),
          key: workflowIdempotencyKey, signal, check, asRef: toAssetRef,
          tracker: this.tracker,
          tracking: options.tracking,
          report: message => { job = this.upsertJob({ ...job, progress: 98, message }); },
          bill: async cost => {
            totalCostUsd += cost;
            const updated = await this.store.addProjectCost(project.id, cost);
            emitEvent({ type: 'project:updated', projectId: project.id, payload: { project: updated } });
          },
        });
        if (nodes) {
          await check();
          job = this.upsertJob({ ...job, cancellable: false });
          const result = await this.withCanvasWriteQueue(project.id, initialCanvas.id, async () => {
            let beforeRev: string | undefined;
            const saved = await revision.write(expectedRevision =>
              this.store.mutateCanvas(project.id, initialCanvas.id, (latest) => {
                beforeRev = latest.revision;
                return { patch: { nodes }, meta: undefined };
              }, { expectedRevision }));
            this.recordCanvasTransition(
              project.id,
              initialCanvas.id,
              beforeRev,
              saved.canvas.revision,
              'graph_mutation',
              nodes.map((n) => n.id),
              jobId,
            );
            return saved;
          });
          finalCanvas = result.canvas;
          emitEvent({ type: 'canvas:updated', projectId: project.id, canvasId: finalCanvas.id, payload: { canvas: finalCanvas } });
        }
      }
      signal.throwIfAborted();
      if (unconfirmedVideo && !failures.length) throw unconfirmedVideo;
      const error = failures.length
        ? `${failures.length} 个节点失败，跳过 ${unavailable.size - failures.length} 个依赖节点。请重试 ${failures[0]}`
        : undefined;
      job = this.upsertJob({
        ...job,
        status: error ? 'error' : 'completed',
        progress: Math.round((succeededNodes / totalNodes) * 100),
        error,
        message: error ?? `工作流执行完成 (${succeededNodes}/${totalNodes})`,
        totalCostUsd: Number(totalCostUsd.toFixed(5)),
        finishedAt: new Date().toISOString(),
      }, { failedNodes: failures.length, succeededNodes, cancelledNodes });
      const wfOutcome: 'success' | 'failure' | 'cancelled' =
        failedNodes > 0
          ? 'failure'
          : succeededNodes === 0 && cancelledNodes > 0
            ? 'cancelled'
            : 'success';
      this.tracker?.trackWorkflowRunFinished({
        workId: project.id,
        chatId: options.tracking?.chatId,
        turnId: options.tracking?.turnId,
        caller: options.tracking?.caller ?? 'ui',
        totalNodes,
        executedNodes,
        succeededNodes,
        failedNodes,
        cancelledNodes,
        durationMs: Date.now() - wfStartMs,
        outcome: wfOutcome,
        ...(failedNodes > 0 ? { error: firstFailureError } : {}),
        ctx: options.tracking?.ctx,
      });
      return { canvas: finalCanvas, job };
    } catch (error) {
      const isCancelled = this.cancelledJobs.has(jobId) || signal.aborted;
      const msg = isCancelled
        ? '工作流已取消'
        : error instanceof Error
          ? error.message
          : String(error);
      this.upsertJob({
        ...job,
        status: isCancelled ? 'cancelled' : error instanceof VideoPendingError ? 'waiting' : 'error',
        progress: Math.round((succeededNodes / totalNodes) * 100),
        ...(isCancelled || error instanceof VideoPendingError ? {} : { error: msg }),
        message: msg, finishedAt: new Date().toISOString(),
      }, { failedNodes: failedNodes + heldNodes, succeededNodes, cancelledNodes });
      if (!(error instanceof NodeValidationError) && !(error instanceof CanvasRevisionConflictError)) {
        this.tracker?.trackWorkflowRunFinished({
          workId: project.id,
          chatId: options.tracking?.chatId,
          turnId: options.tracking?.turnId,
          caller: options.tracking?.caller ?? 'ui',
          totalNodes,
          executedNodes,
          succeededNodes,
          failedNodes,
          cancelledNodes,
          durationMs: Date.now() - wfStartMs,
          outcome: isCancelled ? 'cancelled' : 'failure',
          error,
          ctx: options.tracking?.ctx,
        });
      }
      throw error;
    } finally {
      this.abortControllers.delete(jobId);
    }
  }
}
