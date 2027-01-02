/**
 * Translates settled Cloud Pilot built-in media tool calls (`generate_media`,
 * `opendesign_capability_run`, `opendesign_job_read`, and `opendesign_job_write`) into strict
 * OpenDesign Tracking v2 `generation_finished` events.
 *
 * Ownership boundary (non-overlapping with `opengame-worker-media`, audited in OPEND-9271):
 * - Pilot's built-in media tools call AMR's media backend directly (`generation_id = pilot:...`)
 *   and never enqueue OpenGame `/api/media/generate` BullMQ `jobs`.
 * - Session MCP strictly excludes `PILOT_RESERVED_MEDIA_TOOL_NAMES` and rejects legacy
 *   `openmotion_*` tools on `pilot_turn` requests (`src/mcp/tool-dispatcher.ts`), so a Pilot turn
 *   cannot double-emit via both this hook and `worker-media` (`generation_id = jobs.id` UUID).
 * - Repeated `opendesign_job_read`/`opendesign_job_write` polls emit only terminal states with
 *   deterministic `(pilot:job:<id>, attemptNo)` keys deduplicated per turn and in `cloud-tracking`.
 */
import { createHash } from 'node:crypto';
import {
  designScenarioToV2WorkType,
  type CloudBridgeGenerationFinishedEvent,
} from '../../../shared/cloud-tracking-bridge.ts';
import {
  sanitizeV2EntityId,
  sanitizeV2ShortText,
} from '../../../tracking/v2/contract.ts';
import type {
  V2FailureCategory,
  V2GenerationFailureCode,
  V2GenerationFailureStage,
  V2Modality,
  V2Outcome,
  V2Studio,
  V2WorkType,
} from '../../../tracking/v2/enums.ts';
import {
  classifyPilotMediaFailure,
  extractPilotUpstreamErrorCode,
  readPilotRecordString as readString,
  sanitizePilotDiagnosticErrorSummary,
} from './media-tracking-errors.ts';
import {
  resolvePilotMediaDurationMs,
  type PilotObservedRemoteCompletion,
} from './media-timing.ts';
export type { PilotObservedRemoteCompletion };

export interface PilotMediaBoundProject {
  readonly projectId: string;
  readonly studio: 'game' | 'motion' | 'design' | 'tv';
  readonly scenario?: string | null;
  readonly access?: 'rw' | 'ro';
}

export interface PilotMediaArtifactRef {
  readonly kind: string;
  readonly projectId?: string;
  readonly scenario?: string;
}

export interface PilotMediaGenerationInput {
  readonly callId: string;
  readonly tool: string;
  readonly args?: Record<string, unknown>;
  readonly output?: unknown;
  readonly ok: boolean;
  readonly summary?: string;
  readonly durationMs: number;
  readonly chatId: string;
  readonly turnId?: string;
  readonly traceId?: string;
  readonly boundProjects: readonly PilotMediaBoundProject[];
  readonly activeArtifacts: readonly PilotMediaArtifactRef[];
  readonly touchedGameIds?: ReadonlySet<string>;
  readonly touchedMotionIds?: ReadonlySet<string>;
  readonly touchedDesignIds?: ReadonlySet<string>;
  /** Previously observed model IDs keyed by Pilot jobId / requestId so later poll reads preserve model identity. */
  readonly knownModelsByJobId?: ReadonlyMap<string, string>;
  /** BFF-observed upstream AMR completion timestamps keyed strictly by `remoteTaskId` (OPEND-7941). */
  readonly knownRemoteCompletedAtByTaskId?: ReadonlyMap<string, PilotObservedRemoteCompletion>;
}

const PILOT_BUILTIN_MEDIA_TOOLS = new Set([
  'generate_media',
  'opendesign_capability_run',
  'opendesign_job_read',
  'opendesign_job_write',
]);

export function isPilotBuiltinMediaTool(tool: string): boolean {
  return PILOT_BUILTIN_MEDIA_TOOLS.has(tool);
}

const MOUNTED_PROJECT_PATH_RE = /^(?:\/?workspace\/)?projects\/([A-Za-z0-9_-][A-Za-z0-9_.:-]{0,199})(?:\/|$)/i;
const STANDALONE_EXPORT_PATH_RE = /^(?:\/?workspace\/)?exports(?:\/|$)/i;

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif|bmp|svg)$/i;
const AUDIO_EXT_RE = /\.(?:mp3|wav|ogg|m4a|flac|aac|opus)$/i;
const VIDEO_EXT_RE = /\.(?:mp4|webm|mov|mkv)$/i;
const MODEL_3D_EXT_RE = /\.(?:glb|gltf|obj|fbx|usdz|ply|spz)$/i;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const THREE_D_CAPABILITY_IDS = new Set(['3d-asset', '3d-world']);
const VIDEO_CAPABILITY_IDS = new Set([
  'text-to-video',
  'image-to-video',
  'camera-control',
  'multi-shot',
  'native-audio',
  'start-end-frames',
  'omni-reference',
  'video-edit',
  'video-extend',
  'video-upscale-4k',
  'motion-control',
  'lipsync',
  'digital-human',
]);
const AUDIO_CAPABILITY_IDS = new Set([
  'music',
  'sound-effects',
  'speech',
  'voice-clone',
  'voice-changer',
  'dubbing',
  'stems',
  'audio-speech',
  'audio-music',
  'audio-sound-effects',
]);
const IMAGE_CAPABILITY_IDS = new Set([
  'text-to-image',
  'image-edit',
  'remove-background',
  'image-blend',
  'relight',
  'character',
  'shot-image',
  'inpainting',
  'expand-image',
  'upscale-4k',
  'batch-set',
  'image-layers',
]);

function modalityFromCapabilityId(capabilityId: string | undefined): V2Modality | null {
  if (!capabilityId) return null;
  const normalized = capabilityId.trim().toLowerCase().replace(/_/g, '-');
  if (!normalized) return null;
  if (normalized === 'asr-transcribe' || normalized.includes('transcribe')) return null;
  if (THREE_D_CAPABILITY_IDS.has(normalized)) return '3d';
  if (VIDEO_CAPABILITY_IDS.has(normalized)) return 'video';
  if (AUDIO_CAPABILITY_IDS.has(normalized)) return 'audio';
  if (IMAGE_CAPABILITY_IDS.has(normalized)) return 'image';
  if (
    normalized.includes('3d') ||
    normalized.includes('world') ||
    normalized.includes('mesh') ||
    normalized.includes('rig')
  ) {
    return '3d';
  }
  if (
    normalized.includes('native-audio') ||
    normalized.includes('video') ||
    normalized.includes('motion')
  ) {
    return 'video';
  }
  if (
    normalized.includes('audio') ||
    normalized.includes('music') ||
    normalized.includes('speech') ||
    normalized.includes('sound') ||
    normalized.includes('sfx') ||
    normalized.includes('tts') ||
    normalized.includes('voice')
  ) {
    return 'audio';
  }
  if (
    normalized.includes('image') ||
    normalized.includes('img') ||
    normalized.includes('sprite') ||
    normalized.includes('texture') ||
    normalized.includes('cutout') ||
    normalized.includes('upscale')
  ) {
    return 'image';
  }
  return null;
}

function resolveModalityAndCapability(
  args: Record<string, unknown> | null,
  outputObj: Record<string, unknown> | null,
  rawErrorText: string,
): { modality: V2Modality; capabilityId?: string } | null {
  const explicitCapability = sanitizeV2ShortText(
    readString(outputObj, 'capabilityId') ?? readString(args, 'capabilityId') ?? '',
    64,
  );
  if (explicitCapability?.toLowerCase() === 'asr-transcribe') {
    return null;
  }

  const rawKind = (
    readString(outputObj, 'kind') ??
    readString(args, 'kind') ??
    readString(outputObj, 'modality') ??
    readString(args, 'modality') ??
    ''
  ).toLowerCase();

  if (rawKind === 'image') return { modality: 'image', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  if (rawKind === 'video') return { modality: 'video', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  if (rawKind === '3d' || rawKind === '3d_generations' || rawKind === 'world_generations') {
    return { modality: '3d', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  }
  if (rawKind === 'audio') return { modality: 'audio', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  if (rawKind === 'audio_speech' || rawKind === 'audio_music' || rawKind === 'audio_sound_effects') {
    return { modality: 'audio', capabilityId: explicitCapability ?? rawKind };
  }

  const fromCapability = modalityFromCapabilityId(explicitCapability);
  if (fromCapability) {
    return { modality: fromCapability, ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  }

  const mime = (readString(outputObj, 'mimeType') ?? readString(outputObj, 'mime_type') ?? '').toLowerCase();
  if (mime.startsWith('image/')) return { modality: 'image', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  if (mime.startsWith('audio/')) return { modality: 'audio', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  if (mime.startsWith('video/')) return { modality: 'video', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  if (mime.startsWith('model/')) return { modality: '3d', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };

  const rawPath =
    readString(outputObj, 'path') ??
    readString(outputObj, 'targetFilename') ??
    readString(args, 'path') ??
    readString(args, 'filename') ??
    readString(args, 'outputPath') ??
    '';
  if (IMAGE_EXT_RE.test(rawPath)) return { modality: 'image', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  if (AUDIO_EXT_RE.test(rawPath)) return { modality: 'audio', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  if (VIDEO_EXT_RE.test(rawPath)) return { modality: 'video', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  if (MODEL_3D_EXT_RE.test(rawPath)) return { modality: '3d', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };

  const format = (readString(outputObj, 'format') ?? '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'].includes(format)) return { modality: 'image', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  if (['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus'].includes(format)) return { modality: 'audio', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  if (['mp4', 'webm', 'mov'].includes(format)) return { modality: 'video', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };
  if (['glb', 'gltf', 'ply', 'spz'].includes(format)) return { modality: '3d', ...(explicitCapability ? { capabilityId: explicitCapability } : {}) };

  // Last-resort clue from AMR validation messages (e.g., "audio_speech requires a non-empty voice").
  const lowerErr = rawErrorText.toLowerCase();
  if (lowerErr.includes('audio_speech')) return { modality: 'audio', capabilityId: explicitCapability ?? 'audio_speech' };
  if (lowerErr.includes('audio_music')) return { modality: 'audio', capabilityId: explicitCapability ?? 'audio_music' };
  if (lowerErr.includes('audio_sound_effects')) return { modality: 'audio', capabilityId: explicitCapability ?? 'audio_sound_effects' };
  return null;
}

function readKnownModelString(obj: Record<string, unknown> | null): string | undefined {
  if (!obj) return undefined;
  const directKeys = [
    'model',
    'modelId',
    'model_id',
    'resolvedModel',
    'resolved_model',
    'selectedModel',
    'selected_model',
    'providerModel',
    'provider_model',
  ];
  for (const key of directKeys) {
    const val = readString(obj, key);
    if (val && val.toLowerCase() !== 'unknown') return val;
  }
  const nestedKeys = ['executor', 'request', 'input', 'parameters', 'options', 'metadata', 'quote', 'details'];
  for (const nestedKey of nestedKeys) {
    const nested = asRecord(obj[nestedKey]);
    if (!nested) continue;
    for (const key of directKeys) {
      const val = readString(nested, key);
      if (val && val.toLowerCase() !== 'unknown') return val;
    }
  }
  return undefined;
}

/**
 * Remember model identities observed on `opendesign_capability_run` / `opendesign_job_read` /
 * `opendesign_job_write` tool calls so subsequent terminal polls preserve `model_id` instead of
 * falling back to `unknown` (OPEND-7004).
 */
export function recordPilotMediaJobModels(input: {
  tool: string;
  args?: Record<string, unknown>;
  output?: unknown;
  map: Map<string, string>;
}): void {
  if (!PILOT_BUILTIN_MEDIA_TOOLS.has(input.tool)) return;
  const args = asRecord(input.args);
  const outputObj = parseJsonRecordIfText(input.output);
  const argsModel = readKnownModelString(args);
  const topModel = readKnownModelString(outputObj) ?? argsModel;

  const remember = (id: string | undefined, model: string | undefined) => {
    if (!id || !model) return;
    const cleanId = id.trim();
    const cleanModel = model.trim();
    if (!cleanId || !cleanModel || cleanModel.toLowerCase() === 'unknown') return;
    input.map.set(cleanId, cleanModel);
  };

  if (input.tool === 'opendesign_capability_run') {
    remember(readString(args, 'requestId'), topModel);
    remember(readString(outputObj, 'jobId') ?? readString(outputObj, 'id'), topModel);
  }
  const singleJob = asRecord(outputObj?.job);
  if (singleJob) {
    const jobModel = readKnownModelString(singleJob) ?? topModel;
    remember(readString(singleJob, 'id') ?? readString(singleJob, 'jobId'), jobModel);
    remember(readString(singleJob, 'requestId'), jobModel);
  }
  if (Array.isArray(outputObj?.jobs)) {
    for (const item of outputObj.jobs) {
      const rec = asRecord(item);
      if (!rec) continue;
      const jobModel = readKnownModelString(rec) ?? (input.tool === 'opendesign_capability_run' ? argsModel : undefined);
      remember(readString(rec, 'id') ?? readString(rec, 'jobId'), jobModel);
      remember(readString(rec, 'requestId'), jobModel);
    }
  }
}

function splitPilotModelIdentity(rawModel: string | undefined): {
  modelProvider: string;
  modelId: string;
} {
  const safe = rawModel ? sanitizeV2ShortText(rawModel, 128) : undefined;
  if (!safe || safe.toLowerCase() === 'unknown') {
    return { modelProvider: 'amr_media', modelId: 'unknown' };
  }
  const colonIdx = safe.indexOf(':');
  if (colonIdx > 0 && colonIdx < safe.length - 1 && !safe.includes('/')) {
    const prefix = safe.slice(0, colonIdx).toLowerCase();
    const bare = safe.slice(colonIdx + 1).trim();
    if ((prefix === 'opendesign' || prefix === 'account') && bare) {
      return { modelProvider: 'amr_media', modelId: bare };
    }
  }
  const slashIdx = safe.indexOf('/');
  if (slashIdx > 0 && slashIdx < safe.length - 1) {
    const provider = sanitizeV2ShortText(safe.slice(0, slashIdx).toLowerCase(), 64) ?? 'amr_media';
    return { modelProvider: provider, modelId: safe };
  }
  return { modelProvider: 'amr_media', modelId: safe };
}

function projectToWorkContext(project: PilotMediaBoundProject): {
  workId: string;
  workType: V2WorkType;
  studio: V2Studio;
} {
  if (project.studio === 'game') {
    return { workId: project.projectId, workType: 'game', studio: 'game' };
  }
  if (project.studio === 'motion') {
    return { workId: project.projectId, workType: 'motion', studio: 'motion' };
  }
  if (project.studio === 'tv') {
    return { workId: project.projectId, workType: 'motion', studio: 'tv' };
  }
  return {
    workId: project.projectId,
    workType: designScenarioToV2WorkType(project.scenario),
    studio: 'design',
  };
}

function artifactToWorkContext(artifact: PilotMediaArtifactRef): {
  workId: string;
  workType: V2WorkType;
  studio: V2Studio;
} | null {
  if (!artifact.projectId) return null;
  if (artifact.kind === 'game-project') {
    return { workId: artifact.projectId, workType: 'game', studio: 'game' };
  }
  if (artifact.kind === 'motion-project') {
    return { workId: artifact.projectId, workType: 'motion', studio: 'motion' };
  }
  if (artifact.kind === 'tv-project') {
    return { workId: artifact.projectId, workType: 'motion', studio: 'tv' };
  }
  if (artifact.kind === 'design-project') {
    return {
      workId: artifact.projectId,
      workType: designScenarioToV2WorkType(artifact.scenario),
      studio: 'design',
    };
  }
  return null;
}

function resolvePilotMediaWorkContext(
  args: Record<string, unknown> | null,
  outputObj: Record<string, unknown> | null,
  input: Pick<
    PilotMediaGenerationInput,
    'boundProjects' | 'activeArtifacts' | 'touchedGameIds' | 'touchedMotionIds' | 'touchedDesignIds'
  >,
): { workId?: string; workType: V2WorkType; studio: V2Studio } {
  const noWork = { workType: 'none' as const, studio: 'super_agent' as const };
  const findByProjectId = (projectId: string) => {
    const bound = input.boundProjects.find(project => project.projectId === projectId);
    if (bound) return projectToWorkContext(bound);
    const artifact = [...input.activeArtifacts]
      .reverse()
      .find(item => item.projectId === projectId && artifactToWorkContext(item) !== null);
    return artifact ? artifactToWorkContext(artifact) : null;
  };

  // 1. Explicit target path tells us unambiguously whether the output belongs to a mounted project or standalone export.
  const rawPath = (
    readString(outputObj, 'path') ??
    readString(outputObj, 'targetFilename') ??
    readString(args, 'path') ??
    readString(args, 'filename') ??
    readString(args, 'outputPath') ??
    ''
  )
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
  if (rawPath) {
    if (STANDALONE_EXPORT_PATH_RE.test(rawPath)) {
      return noWork;
    }
    const mountedMatch = MOUNTED_PROJECT_PATH_RE.exec(rawPath);
    if (mountedMatch?.[1]) {
      // The conversation's _outputs mount and a project unbound since submission
      // must never inherit the project active when the job is polled.
      return findByProjectId(mountedMatch[1]) ?? noWork;
    }
  }

  // 2. Explicit projectId / gameId in tool arguments or job output.
  const explicitProjectId =
    readString(outputObj, 'projectId') ??
    readString(outputObj, 'gameId') ??
    readString(args, 'projectId') ??
    readString(args, 'gameId');
  if (explicitProjectId) return findByProjectId(explicitProjectId) ?? noWork;

  // 3. Relative project asset path (e.g. `assets/hero.png`) or early error without path:
  //    attribute to the active writable project in this conversation if one exists; otherwise standalone (`work_type='none'`).
  const touchedCandidateIds = [
    ...[...(input.touchedGameIds ?? [])].reverse(),
    ...[...(input.touchedMotionIds ?? [])].reverse(),
    ...[...(input.touchedDesignIds ?? [])].reverse(),
  ];
  for (const id of touchedCandidateIds) {
    const matched = findByProjectId(id);
    if (matched) return matched;
  }

  const writableBound = input.boundProjects.filter(project => project.access !== 'ro');
  if (writableBound.length > 0) {
    return projectToWorkContext(writableBound[writableBound.length - 1]!);
  }

  for (let i = input.activeArtifacts.length - 1; i >= 0; i -= 1) {
    const ctx = artifactToWorkContext(input.activeArtifacts[i]!);
    if (ctx) return ctx;
  }

  return noWork;
}

function buildDeterministicPilotGenerationId(rawKey: string): string {
  const candidate = sanitizeV2EntityId(`pilot:${rawKey}`);
  if (candidate) return candidate;
  const hash = createHash('sha256').update(rawKey).digest('hex').slice(0, 32);
  return `pilot:${hash}`;
}

function normalizeTerminalJobState(raw: string | undefined): 'completed' | 'failed' | 'cancelled' | null {
  const lower = (raw ?? '').trim().toLowerCase();
  if (lower === 'completed' || lower === 'succeeded' || lower === 'done') return 'completed';
  if (lower === 'failed' || lower === 'error') return 'failed';
  if (lower === 'cancelled' || lower === 'canceled' || lower === 'aborted') return 'cancelled';
  return null;
}

function buildGenerationFinishedEvent(
  input: PilotMediaGenerationInput,
  params: {
    generationKey: string;
    attemptNo?: number;
    args: Record<string, unknown> | null;
    record: Record<string, unknown> | null;
    outcomeInfo: {
      outcome: V2Outcome;
      failureStage?: V2GenerationFailureStage;
      failureCode?: V2GenerationFailureCode;
      failureCategory?: V2FailureCategory;
    };
    rawErrorText: string;
    durationMs: number;
  },
): CloudBridgeGenerationFinishedEvent | null {
  const resolvedModality = resolveModalityAndCapability(params.args, params.record, params.rawErrorText);
  if (!resolvedModality) return null;

  const lookupJobIds = [
    readString(params.record, 'id'),
    readString(params.record, 'jobId'),
    readString(params.record, 'requestId'),
    readString(params.args, 'jobId'),
    readString(params.args, 'requestId'),
  ].filter((value): value is string => Boolean(value));
  const rememberedModel = input.knownModelsByJobId
    ? lookupJobIds.map((id) => input.knownModelsByJobId!.get(id)).find((value): value is string => Boolean(value))
    : undefined;
  const { modelProvider, modelId } = splitPilotModelIdentity(
    readKnownModelString(params.record) ??
      readKnownModelString(params.args) ??
      rememberedModel,
  );
  const workCtx = resolvePilotMediaWorkContext(params.args, params.record, input);
  const safeWorkId = workCtx.workId ? sanitizeV2EntityId(workCtx.workId) : undefined;
  const safeChatId = sanitizeV2EntityId(input.chatId);
  const safeTurnId = input.turnId ? sanitizeV2EntityId(input.turnId) : undefined;
  const generationId = buildDeterministicPilotGenerationId(params.generationKey);
  const durationMs = Number.isFinite(params.durationMs)
    ? Math.min(86_400_000, Math.max(0, Math.round(params.durationMs)))
    : 0;
  const upstreamErrorCode =
    params.outcomeInfo.outcome === 'failure'
      ? extractPilotUpstreamErrorCode(params.record, undefined, params.rawErrorText)
      : undefined;
  const diagnosticErrorSummary =
    params.outcomeInfo.outcome === 'failure'
      ? sanitizePilotDiagnosticErrorSummary(params.rawErrorText)
      : undefined;

  return {
    generationId,
    attemptNo: params.attemptNo ?? 1,
    modality: resolvedModality.modality,
    modelId,
    modelProvider,
    ...(resolvedModality.capabilityId ? { capabilityId: resolvedModality.capabilityId } : {}),
    billingRoute: 'platform',
    caller: 'own_agent',
    outcome: params.outcomeInfo.outcome,
    ...(params.outcomeInfo.failureStage ? { failureStage: params.outcomeInfo.failureStage } : {}),
    ...(params.outcomeInfo.failureCode ? { failureCode: params.outcomeInfo.failureCode } : {}),
    ...(params.outcomeInfo.failureCategory ? { failureCategory: params.outcomeInfo.failureCategory } : {}),
    ...(upstreamErrorCode ? { upstreamErrorCode } : {}),
    ...(diagnosticErrorSummary ? { diagnosticErrorSummary } : {}),
    durationMs,
    ...(safeWorkId ? { workId: safeWorkId } : {}),
    workType: safeWorkId ? workCtx.workType : 'none',
    studio: workCtx.studio,
    surface: 'cloud_web',
    ...(safeChatId ? { chatId: safeChatId } : {}),
    ...(safeTurnId ? { turnId: safeTurnId } : {}),
    traceId: input.traceId ?? safeTurnId ?? generationId,
  };
}

function extractPilotErrorText(
  record: Record<string, unknown> | null,
  rawOutput?: unknown,
  summary?: string,
): string {
  const nestedError = asRecord(record?.error);
  const fromRecord =
    readString(record, 'error')
    ?? readString(nestedError, 'message')
    ?? readString(record, 'message');
  if (fromRecord) return fromRecord;
  if (typeof rawOutput === 'string') {
    const trimmed = rawOutput.trim();
    if (trimmed && !trimmed.startsWith('{')) return trimmed;
  }
  return summary ?? '';
}

function parseJsonRecordIfText(output: unknown): Record<string, unknown> | null {
  const rec = asRecord(output);
  if (rec) return rec;
  if (typeof output !== 'string') return null;
  const trimmed = output.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    return asRecord(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

/**
 * Extracts zero or more strict OpenDesign Tracking v2 `generation_finished` payloads from a settled
 * Cloud Pilot built-in media tool result:
 * - Legacy `generate_media` (1 event per call, keyed by `pilot:<callId>`)
 * - Kernel v2 `opendesign_capability_run`, `opendesign_job_read`, and `opendesign_job_write`
 *   (1 event per terminal attempt, keyed by `pilot:job:<jobId>` and the attempt number, ignoring `dryRun`,
 *   `asr-transcribe`, and non-terminal `queued`/`running` states).
 */
export function extractPilotMediaGenerationEvents(
  input: PilotMediaGenerationInput,
): CloudBridgeGenerationFinishedEvent[] {
  if (!PILOT_BUILTIN_MEDIA_TOOLS.has(input.tool)) return [];
  if (!input.callId || !input.callId.trim()) return [];

  const args = asRecord(input.args);
  const outputObj = parseJsonRecordIfText(input.output);

  if (input.tool === 'generate_media') {
    const rawErrorText = extractPilotErrorText(outputObj, input.output, input.summary);
    const outcomeInfo = input.ok
      ? { outcome: 'success' as const }
      : classifyPilotMediaFailure(outputObj, rawErrorText);
    const event = buildGenerationFinishedEvent(input, {
      generationKey: input.callId.trim(),
      args,
      record: outputObj,
      outcomeInfo,
      rawErrorText,
      durationMs: input.durationMs,
    });
    return event ? [event] : [];
  }

  // Kernel v2 Pilot built-in tools (`opendesign_capability_run`, `opendesign_job_read`, `opendesign_job_write`).
  if (input.tool === 'opendesign_capability_run' && (args?.dryRun === true || outputObj?.dryRun === true)) {
    return [];
  }

  const jobRecords: Record<string, unknown>[] = [];
  if (outputObj) {
    if (Array.isArray(outputObj.jobs)) {
      for (const item of outputObj.jobs) {
        const rec = asRecord(item);
        if (rec) jobRecords.push(rec);
      }
    }
    const singleJob = asRecord(outputObj.job);
    if (singleJob) jobRecords.push(singleJob);
    if (jobRecords.length === 0 && outputObj.state !== undefined) {
      jobRecords.push(outputObj);
    }
  }

  const events: CloudBridgeGenerationFinishedEvent[] = [];
  const seenKeys = new Set<string>();
  for (const job of jobRecords) {
    const terminalState = normalizeTerminalJobState(readString(job, 'state'));
    if (!terminalState) continue;
    const rawJobId =
      readString(job, 'id') ??
      readString(job, 'jobId') ??
      readString(job, 'requestId') ??
      (input.tool === 'opendesign_capability_run' ? readString(args, 'requestId') : undefined) ??
      input.callId.trim();
    const generationKey = `job:${rawJobId}`;
    // Only AMR knows whether recovery actually advanced the job. Reads and replays keep its number.
    const attemptNo = typeof job.attemptNo === 'number' && Number.isSafeInteger(job.attemptNo) && job.attemptNo > 0
      ? job.attemptNo : 1;
    const attemptKey = `${generationKey}:${attemptNo}`;
    if (seenKeys.has(attemptKey)) continue;

    const rawErrorText = extractPilotErrorText(job);
    const outcomeInfo =
      terminalState === 'completed'
        ? { outcome: 'success' as const }
        : terminalState === 'cancelled'
          ? { outcome: 'cancelled' as const }
          : classifyPilotMediaFailure(job, rawErrorText);
    const jobDurationMs = resolvePilotMediaDurationMs({
      job, outputObj, jobCount: jobRecords.length, fallbackDurationMs: input.durationMs,
      failureStage: outcomeInfo.failureStage, knownRemoteCompletedAtByTaskId: input.knownRemoteCompletedAtByTaskId,
    });

    const event = buildGenerationFinishedEvent(input, {
      generationKey,
      attemptNo,
      args: input.tool === 'opendesign_capability_run' ? args : null,
      record: job,
      outcomeInfo,
      rawErrorText,
      durationMs: jobDurationMs,
    });
    if (event) {
      seenKeys.add(attemptKey);
      events.push(event);
    }
  }

  // Immediate failure on `opendesign_capability_run` before a job object is returned.
  if (events.length === 0 && input.tool === 'opendesign_capability_run' && !input.ok) {
    const rawErrorText = extractPilotErrorText(outputObj, input.output, input.summary);
    const rawJobId =
      readString(outputObj, 'jobId') ??
      readString(outputObj, 'id') ??
      readString(args, 'requestId') ??
      input.callId.trim();
    const event = buildGenerationFinishedEvent(input, {
      generationKey: `job:${rawJobId}`,
      args,
      record: outputObj,
      // No job was created, so a content-policy refusal here rejected the input.
      outcomeInfo: classifyPilotMediaFailure(outputObj, rawErrorText, 'submit'),
      rawErrorText,
      durationMs: input.durationMs,
    });
    if (event) events.push(event);
  }

  return events;
}

/**
 * Single-event convenience wrapper around `extractPilotMediaGenerationEvents` for `generate_media`
 * or single-job settled results.
 */
export function extractPilotMediaGenerationEvent(
  input: PilotMediaGenerationInput,
): CloudBridgeGenerationFinishedEvent | null {
  return extractPilotMediaGenerationEvents(input)[0] ?? null;
}
