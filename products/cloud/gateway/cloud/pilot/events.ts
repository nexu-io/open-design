/**
 * Shows a Pilot turn's progress in the conversation (OPEND-6092).
 *
 * Pilot streams two kinds of updates: drafts (the reply text and tool list so far, each replacing the previous
 * one) and settled events (finished messages and tool results, each with a cursor). This module turns them
 * into the run events the conversation already understands, so the reply streams into a message and each
 * tool gets the usual tool card. Rendering stays in the conversation's shared event handler.
 */
import type { SettledEvent, StreamUpdate, ToolProgress } from '@powerformer-internal/pilot-sdk';
import type { AgentRunEvent } from '../../../shared/agent-runtimes.ts';
import { isMountableProjectId, projectMountPath, SANDBOX_PROJECTS_DIR } from '../../../shared/agent-projects.ts';
import { CONCURRENCY_GATE_ERROR_CODES } from '../../../shared/monetization-gate.ts';
import type { SuperAgentFileOperation, SuperAgentLiveMediaModality, SuperAgentLiveMediaRemoteEndpoint } from '../../../shared/super-agent.ts';
import {
  normalizePilotMediaStage,
  normalizePilotMediaState,
  parsePilotEventTimestampMs,
  resolvePilotRemoteMediaEndpoint,
  type PilotMediaJobState,
} from './media-event-metadata.ts';
export { resolvePilotRemoteMediaEndpoint, type PilotMediaJobState };
import { outputsRelativePath } from '../shelf/outputs.ts';
import { classifyPaidMediaApprovalError } from './approval-errors.ts';
import {
  createTvStudioTurnPolicy,
  isForbiddenPost402TvToolCall,
  isInsufficientBalanceToolFailure,
  isTvWriteToolCall,
  normalizePilotToolName,
  tvDisplayOutput,
  SHELL_PROGRESS_TOOLS,
} from './tv-policy.ts';

export { isForbiddenPost402TvToolCall, isInsufficientBalanceToolFailure, isTvWriteToolCall };

export type PilotEventSink = (event: AgentRunEvent) => Promise<void> | void;

export type PilotToolProgress = ToolProgress & {
  details?: unknown;
};

export type PilotMediaJobUpdate = {
  referencePaths?: string[];
  id: string;
  /** The service job's own ID. Unlike id, this never falls back to a polling or request ID. */
  jobId?: string;
  outputRole?: 'deliverable' | 'component' | 'invalid';
  submitted?: boolean;
  settledOk?: boolean;
  gameSlot?: { gameId: string; path: string; mountedInTurn?: boolean };
  requestId?: string;
  remoteTaskId?: string;
  remoteEndpoint?: SuperAgentLiveMediaRemoteEndpoint;
  callId?: string;
  state: PilotMediaJobState;
  stage?: string;
  queueReason?: 'concurrency_limit' | 'server_busy';
  concurrencyLimit?: number;
  progress?: number;
  attemptNo?: number;
  modality: SuperAgentLiveMediaModality;
  capabilityId?: string;
  model?: string;
  title?: string;
  prompt?: string;
  path?: string;
  targetFilename?: string;
  bytes?: number;
  mimeType?: string;
  previewUrl?: string;
  assetId?: string;
  versionId?: string;
  error?: string;
  errorCategory?: string;
  errorCode?: string;
  createdAt?: number;
  updatedAt?: number;
  remoteCompletedAt?: number;
};

/** Upper bound for a tool card's title and summary taken from Pilot text. */
const TOOL_TEXT_MAX = 240;

function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > TOOL_TEXT_MAX ? `${trimmed.slice(0, TOOL_TEXT_MAX - 1)}…` : trimmed;
}

/**
 * A tool card's output from Pilot's result text. A JSON object or array is passed as data, the way local runtimes
 * pass a tool's JSON result, so cards derived from the result (artifacts, action and tuning cards) read its
 * fields. Other text is passed as is; an empty result has no output.
 */
function toolOutput(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // Not JSON after all; show the text.
    }
  }
  return text;
}

const PILOT_MEDIA_TOOLS = new Set([
  'generate_media',
  'opendesign_capability_run',
  'opendesign_job_read',
  'opendesign_job_write',
]);

import { sanitizeControlledToolOutput } from './controlled-output.ts'; export { sanitizeControlledToolOutput };
/** Pilot's v1 timeline exposes error text, not the tool's internal result details. */
function mediaPolicyBlock(event: SettledOf<'tool'>, output: unknown): string | undefined {
  if (!PILOT_MEDIA_TOOLS.has(event.name) || event.outcome === 'ok') return undefined;
  return classifyPaidMediaApprovalError(output, event.text)?.summary;
}

const MEDIA_FILE = /^assets\/(?:[^/\0]+\/)*[^/\0]+$/;
const IMAGE_FILE = /\.(?:png|jpe?g|webp|gif|avif)$/i;
const AUDIO_FILE = /\.(?:mp3|wav|ogg|flac|m4a|aac)$/i;
const VIDEO_FILE = /\.(?:mp4|webm|mov)$/i;
const MODEL_3D_FILE = /\.(?:glb|gltf|ply|spz)$/i;

function isSafeMediaAssetPath(path: unknown): path is string {
  return typeof path === 'string'
    && MEDIA_FILE.test(path)
    && !path.split('/').some(part => part === '..' || part === '.');
}

/** The preview URL of a file in the conversation's outputs project, by its path there (OPEND-6755). */
export type PilotOutputsFileUrl = (path: string) => string;

/**
 * Where a media tool saved its file: a game's `assets/` path, previewed from the game, or a file it saved into the
 * conversation's outputs project, which Pilot reports by its sandbox path (OPEND-6755).
 */
function generatedMediaLocation(
  savedPath: unknown,
  gameId: string | undefined,
  outputsFileUrl: PilotOutputsFileUrl | undefined,
): { path: string; previewUrl?: string } | undefined {
  if (isSafeMediaAssetPath(savedPath)) {
    const previewUrl = pilotGameAssetPlayUrl(gameId, savedPath)
      ?? (!gameId && outputsFileUrl ? outputsFileUrl(savedPath) : undefined);
    return { path: savedPath, ...(previewUrl ? { previewUrl } : {}) };
  }
  const path = outputsFileUrl ? outputsRelativePath(savedPath) : undefined;
  return path && outputsFileUrl ? { path, previewUrl: outputsFileUrl(path) } : undefined;
}

export function pilotGameAssetPlayUrl(gameId: string | undefined, assetPath: string | undefined): string | undefined {
  if (!gameId || !isSafeMediaAssetPath(assetPath)) return undefined;
  return '/motion-api/games/' + encodeURIComponent(gameId) + '/play/' + assetPath.split('/').map(encodeURIComponent).join('/');
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normalizePilotMediaModality(
  rawModality: unknown,
  capabilityId?: string,
  assetPath?: string,
): SuperAgentLiveMediaModality {
  const raw = typeof rawModality === 'string' ? rawModality.trim().toLowerCase() : '';
  if (raw === '3d' || raw === '3d-asset' || raw === '3d-world' || raw === '3d_generations' || raw === 'world_generations' || raw === 'world' || raw === 'mesh') return '3d';
  if (raw === 'video' || raw === 'text-to-video' || raw === 'image-to-video') return 'video';
  if (raw === 'audio' || raw === 'music' || raw === 'sound-effects' || raw === 'sound_effects' || raw === 'speech' || raw === 'sfx' || raw === 'audio_music' || raw === 'audio_sound_effects' || raw === 'audio_speech') {
    return 'audio';
  }
  if (raw === 'image') return 'image';

  const cap = (capabilityId ?? '').trim().toLowerCase();
  if (cap === '3d-asset' || cap === '3d-world' || cap.startsWith('3d-')) return '3d';
  if (cap === 'text-to-video' || cap === 'image-to-video' || cap === 'camera-control' || cap === 'multi-shot' || cap === 'native-audio') {
    return 'video';
  }
  if (cap === 'music' || cap === 'sound-effects' || cap === 'speech') return 'audio';

  if (assetPath) {
    if (MODEL_3D_FILE.test(assetPath)) return '3d';
    if (VIDEO_FILE.test(assetPath)) return 'video';
    if (AUDIO_FILE.test(assetPath)) return 'audio';
  }
  return 'image';
}

function jobRecordToUpdate(
  raw: unknown,
  gameId: string | undefined,
  fallback?: {
    callId?: string;
    args?: Record<string, unknown>;
    outerTaskId?: string;
    outerCapabilityId?: string;
  },
  outputsFileUrl?: PilotOutputsFileUrl,
): PilotMediaJobUpdate | undefined {
  const rec = asRecord(raw);
  if (!rec) return undefined;
  const state = normalizePilotMediaState(rec.state);
  if (!state) return undefined;
  const args = fallback?.args;
  const requestId = nonEmptyString(rec.requestId) ?? nonEmptyString(args?.requestId);
  const remoteTaskId = nonEmptyString(rec.remoteTaskId) ?? nonEmptyString(rec.taskId) ?? nonEmptyString(fallback?.outerTaskId);
  const jobId = nonEmptyString(rec.id) ?? nonEmptyString(rec.jobId);
  const id = jobId ?? requestId ?? remoteTaskId ?? fallback?.callId;
  if (!id) return undefined;

  const capabilityId =
    nonEmptyString(rec.capabilityId)
    ?? nonEmptyString(fallback?.outerCapabilityId)
    ?? nonEmptyString(args?.capabilityId);
  const targetFilename = nonEmptyString(rec.targetFilename) ?? nonEmptyString(args?.filename);
  const saved = generatedMediaLocation(rec.path, gameId, outputsFileUrl);
  const slot = typeof rec.path === 'string' && rec.path.startsWith(SANDBOX_PROJECTS_DIR + '/')
    ? rec.path.slice(SANDBOX_PROJECTS_DIR.length + 1).split('/', 1)[0] : undefined;
  const gameSlot = !saved && slot && isMountableProjectId(slot) && isSafeMediaAssetPath(rec.projectPath)
    && !rec.projectPath.includes('\\') && rec.path === projectMountPath(slot, 'rw') + rec.projectPath
    ? { gameId: slot, path: rec.projectPath } : undefined;
  const assetPath = saved?.path;
  const modality = normalizePilotMediaModality(
    rec.modality ?? rec.kind ?? args?.modality ?? args?.kind,
    capabilityId,
    assetPath ?? targetFilename,
  );
  const rawKind = nonEmptyString(rec.kind) ?? nonEmptyString(args?.kind);
  const remoteEndpoint = resolvePilotRemoteMediaEndpoint(modality, capabilityId, rawKind);
  const baseStage = normalizePilotMediaStage(state, rec.stage ?? rec.phase, modality, {
    capabilityId,
    kind: rawKind,
  });
  const rawProgress = finiteNumber(rec.progress);
  const progress = rawProgress !== undefined ? Math.max(0, Math.min(100, Math.round(rawProgress))) : undefined;
  const attemptNo = typeof rec.attemptNo === 'number' && Number.isSafeInteger(rec.attemptNo) && rec.attemptNo > 0
    ? rec.attemptNo
    : undefined;
  const previewUrl = saved?.previewUrl;
  const bytes = finiteNumber(rec.bytes);
  const libraryAssets = Array.isArray(rec.libraryAssets) ? rec.libraryAssets : undefined;
  const firstLibraryAsset = libraryAssets && libraryAssets.length > 0 ? asRecord(libraryAssets[0]) : null;
  const assetId = nonEmptyString(rec.assetId) ?? nonEmptyString(firstLibraryAsset?.assetId);
  const versionId = nonEmptyString(rec.versionId) ?? nonEmptyString(firstLibraryAsset?.versionId);
  const title = nonEmptyString(args?.name)
    ?? nonEmptyString(args?.title)
    ?? nonEmptyString(rec.title)
    ?? (targetFilename ? targetFilename.replace(/^assets\//, '') : undefined);
  const prompt = nonEmptyString(rec.prompt) ?? nonEmptyString(args?.prompt);
  const model = nonEmptyString(rec.model) ?? nonEmptyString(args?.model);
  const mimeType = nonEmptyString(rec.mimeType);
  const error = nonEmptyString(rec.error);
  const errorCategory = nonEmptyString(rec.errorCategory) ?? nonEmptyString(rec.category);
  const errorCode = nonEmptyString(rec.errorCode) ?? nonEmptyString(rec.code);
  const rawQueueReason = nonEmptyString(rec.queueReason);
  const queueReason: PilotMediaJobUpdate['queueReason'] =
    rawQueueReason === 'concurrency_limit' || rawQueueReason === 'server_busy'
      ? rawQueueReason
      : state === 'queued' && (
          baseStage === 'queued_concurrency'
          || (errorCode !== undefined && CONCURRENCY_GATE_ERROR_CODES.has(errorCode.toLowerCase()))
        )
        ? 'concurrency_limit'
        : state === 'queued' && baseStage === 'queued_busy'
          ? 'server_busy'
          : undefined;
  const stage: PilotMediaJobUpdate['stage'] =
    state === 'queued' && queueReason === 'concurrency_limit'
      ? 'queued_concurrency'
      : baseStage;
  const rawConcurrencyLimit = finiteNumber(rec.concurrencyLimit ?? rec.limitCount);
  const concurrencyLimit =
    rawConcurrencyLimit !== undefined && rawConcurrencyLimit >= 1
      ? Math.floor(rawConcurrencyLimit)
      : undefined;
  const createdAt = parsePilotEventTimestampMs(rec.createdAt);
  const updatedAt = parsePilotEventTimestampMs(rec.updatedAt);
  const remoteCompletedAt = parsePilotEventTimestampMs(rec.remoteCompletedAt ?? rec.completedAt);

  return {
    id,
    ...(jobId ? { jobId } : {}),
    ...(rec.outputRole != null ? { outputRole: rec.outputRole === 'deliverable' || rec.outputRole === 'component' ? rec.outputRole : 'invalid' } : {}),
    ...(gameSlot ? { gameSlot } : {}),
    ...(requestId ? { requestId } : {}),
    ...(remoteTaskId ? { remoteTaskId } : {}),
    remoteEndpoint,
    ...(fallback?.callId ? { callId: fallback.callId } : {}),
    state,
    stage,
    ...(queueReason ? { queueReason } : {}),
    ...(concurrencyLimit !== undefined ? { concurrencyLimit } : {}),
    ...(progress !== undefined ? { progress } : {}),
    ...(attemptNo !== undefined ? { attemptNo } : {}),
    modality,
    ...(capabilityId ? { capabilityId } : {}),
    ...(model ? { model } : {}),
    ...(title ? { title } : {}),
    ...(prompt ? { prompt } : {}),
    ...(assetPath ? { path: assetPath } : {}),
    ...(targetFilename ? { targetFilename } : {}),
    ...(bytes !== undefined && bytes >= 0 ? { bytes } : {}),
    ...(mimeType ? { mimeType } : {}),
    ...(previewUrl ? { previewUrl } : {}),
    ...(assetId ? { assetId } : {}),
    ...(versionId ? { versionId } : {}),
    ...(error ? { error } : {}),
    ...(errorCategory ? { errorCategory } : {}),
    ...(errorCode ? { errorCode } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(remoteCompletedAt !== undefined ? { remoteCompletedAt } : {}),
  };
}

function extractJobsFromContainer(
  container: unknown,
  gameId: string | undefined,
  fallback?: { callId?: string; args?: Record<string, unknown> },
  outputsFileUrl?: PilotOutputsFileUrl,
): PilotMediaJobUpdate[] {
  const rec = asRecord(container);
  if (!rec) return [];
  const updates: PilotMediaJobUpdate[] = [];
  if (Array.isArray(rec.jobs)) {
    for (const item of rec.jobs) {
      const parsed = jobRecordToUpdate(item, gameId, fallback?.args ? { args: fallback.args } : undefined, outputsFileUrl);
      if (parsed) updates.push(parsed);
    }
  }
  if (rec.job) {
    const outerTaskId = nonEmptyString(rec.taskId);
    const outerCapabilityId = nonEmptyString(rec.capabilityId);
    const singleJobFallback = {
      ...fallback,
      ...(outerTaskId ? { outerTaskId } : {}),
      ...(outerCapabilityId ? { outerCapabilityId } : {}),
    };
    const parsed = jobRecordToUpdate(rec.job, gameId, singleJobFallback, outputsFileUrl);
    if (parsed) updates.push(parsed);
  }
  if (!updates.length && rec.state !== undefined) {
    const parsed = jobRecordToUpdate(rec, gameId, fallback, outputsFileUrl);
    if (parsed) updates.push(parsed);
  }
  return updates;
}

/** True when ToolProgress.text contains only JSON/NDJSON progress frames rather than human title text. */
function isStructuredProgressText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return trimmed.startsWith('{') || trimmed.startsWith('[');
}

/**
 * True when Pilot's draft ToolProgress.text is safe to show as a temporary single-line title.
 * Filters JSON/NDJSON frames, multi-line stdout/stderr chunks, and shell command streams so raw
 * output never hijacks canonical localized tool labels.
 */
function isSafeDraftToolTitle(toolName: string, text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (SHELL_PROGRESS_TOOLS.has(toolName.trim().toLowerCase())) return false;
  if (isStructuredProgressText(trimmed)) return false;
  if (trimmed.includes('\n') || trimmed.includes('\r')) return false;
  return true;
}

function parseProgressJsonText(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // May be append-only NDJSON lines; inspect from the newest line backwards.
    }
  }
  const lines = trimmed.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]?.trim();
    if (!line || (!line.startsWith('{') && !line.startsWith('['))) continue;
    try {
      return JSON.parse(line);
    } catch {
      // Skip partial/non-JSON line.
    }
  }
  return undefined;
}

function extractMediaProgressUpdates(
  tool: PilotToolProgress,
  gameId: string | undefined,
  args?: Record<string, unknown>,
  outputsFileUrl?: PilotOutputsFileUrl,
): PilotMediaJobUpdate[] {
  const fromDetails = tool.details !== undefined
    ? extractJobsFromContainer(tool.details, gameId, { callId: tool.callId, args }, outputsFileUrl)
    : [];
  if (fromDetails.length > 0) return fromDetails;
  if (!tool.text) return [];
  const parsed = parseProgressJsonText(tool.text);
  if (!parsed) return [];
  return extractJobsFromContainer(parsed, gameId, { callId: tool.callId, args }, outputsFileUrl);
}

function initialMediaJobFromCallArgs(
  toolName: string,
  callId: string,
  args: Record<string, unknown>,
): PilotMediaJobUpdate | undefined {
  if (toolName !== 'opendesign_capability_run' && toolName !== 'generate_media') return undefined;
  if (args.dryRun === true) return undefined;
  const capabilityId = nonEmptyString(args.capabilityId);
  if (capabilityId?.toLowerCase() === 'asr-transcribe') return undefined;
  const requestId = nonEmptyString(args.requestId);
  const targetFilename = nonEmptyString(args.filename);
  const referencePaths = [args.reference_images, args.reference_videos, args.reference_audios,
    args.first_frame, args.last_frame, args.image].flat().flatMap(value => {
      const path = nonEmptyString(value) ?? nonEmptyString(asRecord(value)?.path);
      return path ? [path] : [];
    }).slice(0, 32);
  const rawKind = nonEmptyString(args.kind);
  const modality = normalizePilotMediaModality(args.modality ?? args.kind, capabilityId, targetFilename);
  const remoteEndpoint = resolvePilotRemoteMediaEndpoint(modality, capabilityId, rawKind);
  const title = nonEmptyString(args.name)
    ?? nonEmptyString(args.title)
    ?? (targetFilename ? targetFilename.replace(/^assets\//, '') : undefined);
  const prompt = nonEmptyString(args.prompt);
  const model = nonEmptyString(args.model);
  return {
    id: requestId ?? callId,
    ...(referencePaths.length ? { referencePaths } : {}),
    ...(requestId ? { requestId } : {}),
    remoteEndpoint,
    callId,
    state: 'running',
    stage: 'submitting',
    modality,
    ...(capabilityId ? { capabilityId } : {}),
    ...(model ? { model } : {}),
    ...(title ? { title } : {}),
    ...(prompt ? { prompt } : {}),
    ...(targetFilename ? { targetFilename } : {}),
  };
}

function extractSettledMediaJobUpdates(
  toolName: string,
  callId: string,
  ok: boolean,
  output: unknown,
  args: Record<string, unknown> | undefined,
  gameId: string | undefined,
  outputsFileUrl?: PilotOutputsFileUrl,
): PilotMediaJobUpdate[] {
  if (!PILOT_MEDIA_TOOLS.has(toolName)) return [];
  const rec = asRecord(output);
  if (toolName === 'opendesign_capability_run' && (args?.dryRun === true || rec?.dryRun === true)) {
    return [];
  }

  if (toolName === 'generate_media') {
    const saved = ok && rec ? generatedMediaLocation(rec.path, gameId, outputsFileUrl) : undefined;
    if (saved && rec) {
      const modality = normalizePilotMediaModality(rec.kind ?? rec.modality ?? args?.kind, undefined, saved.path);
      const { previewUrl } = saved;
      const bytes = finiteNumber(rec.bytes);
      const mimeType = nonEmptyString(rec.mimeType);
      const model = nonEmptyString(rec.model) ?? nonEmptyString(args?.model);
      const prompt = nonEmptyString(args?.prompt);
      const targetFilename = nonEmptyString(args?.filename);
      const title = nonEmptyString(args?.name) ?? nonEmptyString(args?.title);
      return [{
        id: callId,
        callId,
        jobId: `legacy:${callId}`,
        ...(title ? { title } : {}),
        submitted: Boolean(args) && rec.replayed !== true,
        settledOk: true,
        state: 'completed',
        stage: 'completed',
        progress: 100,
        modality,
        ...(model ? { model } : {}),
        ...(prompt ? { prompt } : {}),
        ...(targetFilename ? { targetFilename } : {}),
        path: saved.path,
        ...(bytes !== undefined && bytes >= 0 ? { bytes } : {}),
        ...(mimeType ? { mimeType } : {}),
        ...(previewUrl ? { previewUrl } : {}),
      }];
    }
    if (!ok) {
      const modality = normalizePilotMediaModality(args?.kind ?? args?.modality, undefined, nonEmptyString(args?.filename));
      const errorText = typeof output === 'string'
        ? output.trim()
        : nonEmptyString(rec?.error) ?? 'Generation failed';
      const markerMatch = /^\[media_error:([a-z0-9_]+)\]/i.exec(errorText);
      return [{
        id: callId,
        callId,
        state: 'failed',
        stage: 'failed',
        modality,
        ...(nonEmptyString(args?.prompt) ? { prompt: nonEmptyString(args?.prompt) } : {}),
        ...(nonEmptyString(args?.model) ? { model: nonEmptyString(args?.model) } : {}),
        error: errorText,
        ...(markerMatch?.[1] ? { errorCategory: markerMatch[1] } : nonEmptyString(rec?.category) ? { errorCategory: nonEmptyString(rec?.category) } : {}),
        ...(nonEmptyString(rec?.code) ? { errorCode: nonEmptyString(rec?.code) } : {}),
      }];
    }
    return [];
  }

  const fromJobs = extractJobsFromContainer(rec, gameId, { callId, args }, outputsFileUrl);
  if (fromJobs.length > 0) {
    // Only the original run can establish ownership. A wait_all may return unrelated jobs and
    // resume/retry_save calls have their own request IDs.
    const requestId = toolName === 'opendesign_capability_run' && rec?.replayed !== true
      ? nonEmptyString(args?.requestId) : undefined;
    for (const update of fromJobs) {
      if (requestId && requestId === update.requestId) update.submitted = true;
      update.settledOk = ok && rec?.ok !== false;
    }
    return fromJobs;
  }

  if (!ok && toolName === 'opendesign_capability_run') {
    const requestId = nonEmptyString(args?.requestId);
    const jobId = nonEmptyString(rec?.jobId) ?? requestId ?? callId;
    const capabilityId = nonEmptyString(args?.capabilityId);
    const targetFilename = nonEmptyString(args?.filename);
    const modality = normalizePilotMediaModality(args?.modality ?? args?.kind, capabilityId, targetFilename);
    const error = nonEmptyString(rec?.error) ?? (typeof output === 'string' ? output.trim() : undefined) ?? 'Generation failed';
    const errorCategory = nonEmptyString(rec?.category) ?? nonEmptyString(rec?.errorCategory);
    const errorCode = nonEmptyString(rec?.code) ?? nonEmptyString(rec?.errorCode);
    return [{
      id: jobId,
      ...(requestId ? { requestId } : {}),
      ...(nonEmptyString(rec?.taskId) ? { remoteTaskId: nonEmptyString(rec?.taskId) } : {}),
      callId,
      state: 'failed',
      stage: 'failed',
      modality,
      ...(capabilityId ? { capabilityId } : {}),
      ...(nonEmptyString(args?.model) ? { model: nonEmptyString(args?.model) } : {}),
      ...(nonEmptyString(args?.prompt) ? { prompt: nonEmptyString(args?.prompt) } : {}),
      ...(targetFilename ? { targetFilename } : {}),
      error,
      ...(errorCategory ? { errorCategory } : {}),
      ...(errorCode ? { errorCode } : {}),
    }];
  }

  return [];
}

function buildMediaFileOperation(
  path: string,
  bytes: number | undefined,
  gameId: string | undefined,
  previewUrl = gameId ? pilotGameAssetPlayUrl(gameId, path) : undefined,
): SuperAgentFileOperation {
  return {
    action: 'create',
    path,
    binary: true,
    ...(bytes !== undefined && bytes >= 0 ? { sizeBytes: bytes } : {}),
    ...(previewUrl && IMAGE_FILE.test(path) ? { previewUrl } : {}),
  };
}

/**
 * The file(s) Pilot's media tools wrote into the game, shown as created files of the turn so the conversation
 * lists them with the turn's other changes; pictures get a preview from the game's files.
 */
function generatedMediaFiles(
  tool: string,
  ok: boolean,
  output: unknown,
  gameId: string | undefined,
  outputsFileUrl?: PilotOutputsFileUrl,
): SuperAgentFileOperation[] {
  if (!PILOT_MEDIA_TOOLS.has(tool) || !ok || !output || typeof output !== 'object') return [];
  const rec = asRecord(output);
  if (!rec) return [];

  if (tool === 'generate_media') {
    const saved = generatedMediaLocation(rec.path, gameId, outputsFileUrl);
    if (!saved) return [];
    return [buildMediaFileOperation(saved.path, finiteNumber(rec.bytes), gameId, saved.previewUrl)];
  }

  const ops: SuperAgentFileOperation[] = [];
  const seen = new Set<string>();
  const addFromJob = (candidate: unknown) => {
    const item = asRecord(candidate);
    if (!item) return;
    const state = normalizePilotMediaState(item.state);
    if (state !== undefined && state !== 'completed') return;
    const saved = generatedMediaLocation(item.path, gameId, outputsFileUrl);
    if (!saved || seen.has(saved.path)) return;
    seen.add(saved.path);
    ops.push(buildMediaFileOperation(saved.path, finiteNumber(item.bytes), gameId, saved.previewUrl));
  };

  if (Array.isArray(rec.jobs)) {
    for (const item of rec.jobs) addFromJob(item);
  }
  if (rec.job) {
    addFromJob(rec.job);
  }
  if (!ops.length && rec.path !== undefined) {
    addFromJob(rec);
  }
  return ops;
}

type SettledOf<T extends SettledEvent['type']> = Extract<SettledEvent, { type: T }>;

export type PilotEventTranslator = {
  apply(update: StreamUpdate): Promise<void>;
  /** How many of the turn's replies have settled; the reply being written is numbered with it. */
  replies(): number;
};

/** Where a turn that was already partly shown continues: its settled replies and the text of the reply in progress. */
export type PilotTranslatorResume = { replies: number; draft: string };
/** The game the turn works on, whose files generated pictures are previewed from, plus optional live media callbacks. */
export type PilotTranslatorContext = {
  gameId?: string;
  /** Resolves the active game ID dynamically when a game is created mid-turn. */
  getGameId?: () => string | undefined;
  /** Previews a file `generate_media` saved into the conversation's outputs project (OPEND-6755). */
  outputsFileUrl?: PilotOutputsFileUrl;
  /** Called whenever Pilot emits live media job creation, progress, or completion updates. */
  onMediaJobs?: (jobs: readonly PilotMediaJobUpdate[], source: 'started' | 'progress' | 'finished') => Promise<void> | void;
  /** Dynamically reports whether this conversation is a TV Studio conversation. */
  isTvConversation?: () => boolean;
  /** Dynamically reports whether this conversation already has an active TV project/canvas (OPEND-8432). */
  hasTvCanvasProject?: () => boolean;
  /** Immutable paid-media policy mode sent to Pilot for the active turn (`'auto' | 'ask' | 'forbid'`). */
  activeMediaPolicyMode?: 'auto' | 'ask' | 'forbid';
  /** Restored across reconnect/restart when this `'auto'` turn already touched a TV project mid-turn. */
  initialTvMidTurnAutoGuard?: boolean;
  /** Called immediately when any `studio="tv"` write tool succeeds so the conversation persists `hasTvProject`. */
  onTvProjectTouched?: () => Promise<void> | void;
  /** Called when a TV conversation attempts paid media or programmatic synthesis after an HTTP 402 balance failure. */
  onTvBalanceCircuitBreak?: (detail: { tool: string; reason: string }) => Promise<boolean | void> | boolean | void;
  /**
   * Called when a neutral `'auto'` turn creates/mutates a TV project mid-turn and then attempts direct paid media
   * (`opendesign_capability_run` / `generate_media`) in the same turn before `'ask'` policy takes effect.
   */
  onTvMidTurnAutoMediaGuard?: (detail: { tool: string; reason: string }) => Promise<boolean | void> | boolean | void;
  /**
   * Called when a TV canvas session in `'ask'` (or non-`'auto'`) mode attempts to bypass `stage_produce`
   * by invoking direct standalone media generation (`generate_media` / `opendesign_capability_run`) (OPEND-8432).
   */
  onTvCanvasBypassGuard?: (detail: { tool: string; reason: string }) => Promise<boolean | void> | boolean | void;
};

/** The conversation message that shows a turn's reply number `index`. */
export function pilotMessageId(turnKey: string, index: number): string {
  return `pilot:${turnKey}:${index}`;
}

/**
 * Creates a translator for one turn. `turnKey` makes message IDs unique per turn; messages within the turn are
 * numbered in order, so the same update applied twice updates the same message. `resume` continues the
 * numbering of a turn whose earlier events are already in the conversation.
 */
export function createPilotEventTranslator(
  sink: PilotEventSink,
  turnKey: string,
  resume?: PilotTranslatorResume,
  context: PilotTranslatorContext = {},
): PilotEventTranslator {
  let messageIndex = resume?.replies ?? 0;
  let messageId = pilotMessageId(turnKey, messageIndex);
  let draftText = resume?.draft ?? '';
  /**
   * Pilot sends a reset draft after reconnecting or discarding an attempt; the next draft is the reply's full
   * text again and replaces what is shown instead of extending it.
   */
  let replaceNext = false;
  const startedTools = new Set<string>();
  const startedToolsWithArgs = new Set<string>();
  const finishedTools = new Set<string>();
  /** Each call's arguments from the model's reply, kept until its result arrives. */
  const callArgs = new Map<string, Record<string, unknown>>();
  /** Last emitted media progress signature per callId to suppress redundant updates on token drafts. */
  const lastMediaProgressSig = new Map<string, string>();
  /** Dynamically discovered gameId when a turn creates or duplicates a game mid-turn. */
  let discoveredGameId: string | undefined;
  const tvPolicy = createTvStudioTurnPolicy({
    isTvConversation: context.isTvConversation,
    hasTvCanvasProject: context.hasTvCanvasProject,
    activeMediaPolicyMode: context.activeMediaPolicyMode,
    initialTvMidTurnAutoGuard: context.initialTvMidTurnAutoGuard,
    onTvProjectTouched: context.onTvProjectTouched,
    onTvBalanceCircuitBreak: context.onTvBalanceCircuitBreak,
    onTvMidTurnAutoMediaGuard: context.onTvMidTurnAutoMediaGuard,
    onTvCanvasBypassGuard: context.onTvCanvasBypassGuard,
  });
  const mountedGames = new Set<string>();
  const usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

  const resolveGameId = (): string | undefined =>
    context.getGameId?.() ?? discoveredGameId ?? context.gameId;

  const nextMessage = () => {
    messageIndex += 1;
    messageId = pilotMessageId(turnKey, messageIndex);
    draftText = '';
    replaceNext = false;
  };

  const startTool = async (callId: string, name: string, title?: string, args?: Record<string, unknown>) => {
    if (!callId) return;
    const hasArgs = Boolean(args && Object.keys(args).length > 0);
    if (startedTools.has(callId)) {
      // Pilot often reports a running tool in a draft before the settled assistant message delivers its
      // arguments; re-emit once with args so the live card upgrades its label, category, and input preview.
      if (!hasArgs || startedToolsWithArgs.has(callId) || finishedTools.has(callId)) return;
      startedToolsWithArgs.add(callId);
      await sink({
        type: 'tool.started',
        callId,
        tool: name,
        args,
      });
      return;
    }
    startedTools.add(callId);
    if (hasArgs) startedToolsWithArgs.add(callId);
    await sink({
      type: 'tool.started',
      callId,
      tool: name,
      ...(title ? { title } : {}),
      ...(args ? { args } : {}),
    });
  };

  const emitMediaProgress = async (callId: string, updates: readonly PilotMediaJobUpdate[]) => {
    if (!updates.length || !context.onMediaJobs) return;
    const sig = JSON.stringify(updates.map(item => [
      item.id,
      item.state,
      item.stage ?? '',
      item.queueReason ?? '',
      item.remoteTaskId ?? '',
      item.progress ?? -1,
      item.path ?? '',
      item.error ?? '',
    ]));
    if (lastMediaProgressSig.get(callId) === sig) return;
    lastMediaProgressSig.set(callId, sig);
    await context.onMediaJobs(updates, 'progress');
  };

  const applyDraft = async (text: string, tools: PilotToolProgress[], reset: boolean) => {
    // Nothing shown yet: the reset changes nothing and the reply streams as usual.
    if (reset && draftText) replaceNext = true;
    if (text && (replaceNext || text !== draftText)) {
      // Drafts replace the previous text. Usually the new text extends it, which streams as a delta.
      if (!replaceNext && text.startsWith(draftText)) {
        await sink({ type: 'message.delta', messageId, delta: text.slice(draftText.length) });
      } else {
        await sink({ type: 'message.complete', messageId, text });
      }
      draftText = text;
      replaceNext = false;
    }
    const gameId = resolveGameId();
    for (const tool of tools) {
      const safeTitle = tool.text && isSafeDraftToolTitle(tool.name, tool.text) ? clip(tool.text) : undefined;
      await startTool(tool.callId, tool.name, safeTitle);
      const draftToolLower = normalizePilotToolName(tool.name);
      const draftArgs = callArgs.get(tool.callId);
      await tvPolicy.onDraftTool(tool.name, draftArgs);
      if (PILOT_MEDIA_TOOLS.has(draftToolLower)) {
        const updates = extractMediaProgressUpdates(tool, gameId, draftArgs, context.outputsFileUrl);
        if (updates.length > 0) {
          await emitMediaProgress(tool.callId, updates);
        }
      }
    }
  };

  const applyAssistant = async (event: SettledOf<'assistant'>) => {
    const text = event.text || draftText;
    const phase = event.calls.length > 0 ? 'commentary' : undefined;
    if (text.trim()) {
      await sink({
        type: 'message.complete',
        messageId,
        text,
        ...(phase ? { phase } : {}),
      });
    }
    nextMessage();
    await tvPolicy.onAssistantBatch(event.calls);
    for (const call of event.calls) {
      callArgs.set(call.id, call.arguments);
      await startTool(call.id, call.name, undefined, call.arguments);
      await tvPolicy.onAssistantToolCall(call.name, call.arguments);
      if (context.onMediaJobs) {
        const initial = initialMediaJobFromCallArgs(call.name, call.id, call.arguments);
        if (initial) {
          await context.onMediaJobs([initial], 'started');
        }
      }
    }
    usage.inputTokens += event.usage.input;
    usage.outputTokens += event.usage.output;
    usage.totalTokens += event.usage.total;
    await sink({ type: 'usage.update', usage: { ...usage } });
  };

  const applyTool = async (event: SettledOf<'tool'>) => {
    if (finishedTools.has(event.callId)) return;
    await startTool(event.callId, event.name);
    finishedTools.add(event.callId);
    const args = callArgs.get(event.callId);
    callArgs.delete(event.callId);
    lastMediaProgressSig.delete(event.callId);
    // Pilot's result text is the tool's full output; the conversation shows it as the card's Output and reads
    // it the same way as a local runtime's result.
    const displayText = tvDisplayOutput(event.name, event.text, args?.studio === 'tv');
    const output = toolOutput(displayText);
    const ok = event.outcome === 'ok';
    const blocked = mediaPolicyBlock(event, output);
    if (ok && event.name === 'opendesign_project_write' && args?.studio === 'game') {
      const outRec = asRecord(output);
      const createdId = nonEmptyString(outRec?.projectId) ?? nonEmptyString(asRecord(outRec?.game)?.id);
      if (createdId) discoveredGameId = createdId;
      // Successful create/duplicate replies describe mounts added after the session snapshot.
      const mount = asRecord(outRec?.mount);
      if ((args.action === 'create' || args.action === 'duplicate') && outRec?.studio === 'game'
        && createdId && isMountableProjectId(createdId) && mount?.writable === true && mount.path === projectMountPath(createdId, 'rw')) {
        mountedGames.add(createdId);
      }
    }
    await tvPolicy.onToolSettled({
      toolName: event.name,
      ok,
      args,
      output,
      rawText: event.text,
    });
    const gameId = resolveGameId();
    const mediaFiles = generatedMediaFiles(event.name, ok, output, gameId, context.outputsFileUrl);
    const fileOp = mediaFiles[0];
    if (context.onMediaJobs && PILOT_MEDIA_TOOLS.has(event.name)) {
      const updates = extractSettledMediaJobUpdates(event.name, event.callId, ok, output, args, gameId, context.outputsFileUrl);
      if (updates.length > 0) {
        for (const update of updates) {
          if (update.gameSlot && mountedGames.has(update.gameSlot.gameId)) update.gameSlot.mountedInTurn = true;
        }
        await context.onMediaJobs(updates, 'finished');
      }
    }
    const safeOutput = output === undefined ? undefined : sanitizeControlledToolOutput(output, event.name);
    const plainText = typeof safeOutput === 'string' ? safeOutput : displayText;
    const plainSummary = !(safeOutput !== null && typeof safeOutput === 'object') && plainText.trim() ? clip(plainText) : undefined;
    await sink({
      type: 'tool.finished',
      callId: event.callId,
      tool: event.name,
      ...(args ? { args } : {}),
      ...(fileOp ? { fileOp } : {}),
      ...(mediaFiles.length > 1 ? { files: mediaFiles } : {}),
      ok,
      ...(safeOutput !== undefined ? { output: safeOutput } : {}),
      ...(blocked ? { policyBlocked: true, summary: blocked } : plainSummary ? { summary: plainSummary } : {}),
    });
  };

  return {
    replies: () => messageIndex,
    async apply(update) {
      if (update.kind === 'draft') return applyDraft(update.text, update.tools as PilotToolProgress[], update.reset);
      const event = update.event;
      if (event.type === 'assistant') return applyAssistant(event);
      if (event.type === 'tool') return applyTool(event);
      if (event.type === 'turn.start') return void (await sink({ type: 'status.update', phase: 'thinking' }));
      // User echoes, discarded attempts, context and compaction records, turn ends and unknown types do not
      // change what the conversation shows.
    },
  };
}
