import type { VelaBlock } from '../services/vela-preflight.ts';
import { classifyAudioKind } from '../../shared/audio-kind.ts';
import type { AuthContext } from '../contracts/auth.ts';
import type { jobs } from '../db/schema/jobs.ts';
import { AUDIO_SAVE_PENDING_MESSAGE, MEDIA_VALIDATION_CODES, SETTLED_AUDIO_MESSAGE, settledCloudAudio, type Model, type Modality } from '../../shared/gateway.ts';
import { buildCloudBalanceLowGuidance, isInsufficientBalanceError } from '../services/media-balance-circuit.ts';

export type ResolvedGenerationMode =
  | 'text-to-image'
  | 'text-to-video'
  | 'image-to-video'
  | 'text-to-audio'
  | 'text-to-speech';

export function resolveGenerationModeAndModel(input: {
  modality: Modality;
  requestedMode: ResolvedGenerationMode;
  modelId: string;
  matchedCatalogModel?: Model;
  hasImageInputs?: boolean;
}): {
  mode: ResolvedGenerationMode;
  modelForValidation: Model;
} {
  const { modality, requestedMode, modelId, matchedCatalogModel, hasImageInputs } = input;
  const resolvedAudioKind =
    modality === 'audio'
      ? matchedCatalogModel
        ? classifyAudioKind(
            modelId,
            matchedCatalogModel.mode,
            undefined,
            matchedCatalogModel.label,
            matchedCatalogModel.audioKind,
          )
        : classifyAudioKind(modelId, requestedMode)
      : undefined;
  const mode: ResolvedGenerationMode =
    modality === 'audio' && requestedMode === 'text-to-audio' && resolvedAudioKind === 'speech'
      ? 'text-to-speech'
      : modality === 'video' && requestedMode === 'text-to-video' && hasImageInputs
        ? 'image-to-video'
        : requestedMode;
  const modelForValidation: Model = matchedCatalogModel ?? {
    id: `opendesign:${modelId}`,
    provider: 'opendesign',
    modelId,
    label: modelId,
    modality,
    mode,
    ...(resolvedAudioKind === 'speech' || resolvedAudioKind === 'sfx' || resolvedAudioKind === 'music'
      ? { audioKind: resolvedAudioKind }
      : {}),
    source: 'live',
  };
  return { mode, modelForValidation };
}

export function hasSettledAudioOutcome(row: typeof jobs.$inferSelect): boolean {
  return settledCloudAudio({
    model: { provider: 'opendesign' },
    state: row.state,
    modality: (row.inputPayload as { modality?: unknown } | null)?.modality,
    errorCode: row.errorCode,
    result: row.resultJson,
    savePending: row.savePending,
  });
}

export const serializeJob = (row: typeof jobs.$inferSelect): Record<string, unknown> => {
  const input = (row.inputPayload ?? {}) as Record<string, unknown>;
  // Return only pinned visual reference IDs, never the resolved storage metadata.
  const imageReferences = Array.isArray(input.references) ? input.references.flatMap(ref => {
    const isVideo = input.modality === 'video' && ref?.modality === 'video' && ref.role === 'reference';
    if ((!isVideo && ref?.modality !== 'image') || typeof ref.assetId !== 'string' || typeof ref.versionId !== 'string') return [];
    const { assetId, versionId, role } = ref;
    return [{ assetId, versionId, ...(isVideo ? { isVideo } : {}), ...(['first_frame', 'last_frame', 'reference'].includes(role) ? { role } : {}) }];
  }) : [];
  const settledAudio = hasSettledAudioOutcome(row);
  const rawResult = (row.resultJson ?? {}) as Record<string, unknown>;
  const modality =
    input.modality === 'image' || input.modality === 'video' || input.modality === 'audio'
      ? input.modality
      : 'image';
  const resultError = rawResult.error as { code?: unknown } | undefined;
  const pendingAudioSave = row.savePending && modality === 'audio'
    && (row.errorCode ?? resultError?.code) === 'audio_outcome_unknown';
  const errorMessage = pendingAudioSave && row.state === 'failed' ? AUDIO_SAVE_PENDING_MESSAGE : row.errorMessage;
  const result = pendingAudioSave && resultError?.code === 'audio_outcome_unknown'
    ? { ...rawResult, error: { ...resultError, message: AUDIO_SAVE_PENDING_MESSAGE } }
    : rawResult;
  const mode =
    typeof input.mode === 'string' && input.mode
      ? input.mode
      : modality === 'video'
        ? 'text-to-video'
        : modality === 'audio'
          ? 'text-to-audio'
          : 'text-to-image';
  const modelId = typeof input.modelId === 'string' ? input.modelId : 'unknown';
  const fullModelId = modelId.startsWith('opendesign:') ? modelId : `opendesign:${modelId}`;
  const resultLibraryAssets = Array.isArray(result.libraryAssets)
    ? result.libraryAssets.flatMap((entry) => {
        if (!entry || typeof entry !== 'object') return [];
        const item = entry as Record<string, unknown>;
        return typeof item.assetId === 'string' && typeof item.versionId === 'string'
          ? [{ assetId: item.assetId, versionId: item.versionId }]
          : [];
      })
    : [];
  const libraryAssets =
    resultLibraryAssets.length > 0
      ? resultLibraryAssets
      : typeof result.assetId === 'string' && typeof result.versionId === 'string'
        ? [{ assetId: result.assetId, versionId: result.versionId }]
        : [];
  const preflight = row.state === 'failed' ? result.preflight as VelaBlock | undefined : undefined;
  const balanceLowGuidance =
    row.state === 'failed' && isInsufficientBalanceError(row.errorCode)
      ? buildCloudBalanceLowGuidance({
          modality,
          studioId: typeof input.studio === 'string' ? input.studio : undefined,
          entrySurface: input.caller === 'external_client' ? 'mcp_assets_use' : 'studio',
        })
      : null;
  return {
    id: row.id,
    jobId: row.id,
    workspaceId: row.workspaceId,
    projectId: row.projectId ?? null,
    kind: row.kind,
    state: row.state,
    stage: row.stage ?? row.state,
    phase: row.stage ?? row.state,
    ...(row.state === 'queued'
    && row.stage === 'queued_busy'
    && (input.__busyQueueReason === 'concurrency_limit' || input.__busyQueueReason === 'server_busy')
      ? { queueReason: input.__busyQueueReason }
      : {}),
    ...(row.state === 'queued'
    && row.stage === 'queued_busy'
    && typeof input.__busyNextAttemptAt === 'number'
    && Number.isFinite(input.__busyNextAttemptAt)
      ? { nextAttemptAt: input.__busyNextAttemptAt }
      : {}),
    progress: Number(row.progress ?? 0),
    provider: 'opendesign',
    modality,
    mode,
    modelId,
    model: {
      id: fullModelId,
      provider: 'opendesign',
      modelId,
      label: modelId,
      modality,
      source: 'live',
      mode,
    },
    prompt: typeof input.prompt === 'string' ? input.prompt : '',
    parameters:
      input.parameters && typeof input.parameters === 'object' && !Array.isArray(input.parameters)
        ? (input.parameters as Record<string, unknown>)
        : {},
    ...(typeof input.capabilityId === 'string' && input.capabilityId ? { capabilityId: input.capabilityId } : {}),
    ...(input.capabilityOptions && typeof input.capabilityOptions === 'object' && !Array.isArray(input.capabilityOptions)
      ? { capabilityOptions: input.capabilityOptions as Record<string, unknown> }
      : {}),
    requestHash: row.requestHash ?? '',
    idempotencyKey: row.idempotencyKey ?? row.requestId ?? undefined,
    saveToLibrary: true,
    assets: [],
    libraryAssets,
    ...(imageReferences.length ? { imageReferences } : {}),
    remoteId: row.remoteId ?? null,
    remoteTerminal: settledAudio || Boolean(row.remoteTerminal),
    savePending: row.savePending,
    ...(row.failureStage ? { failureStage: row.failureStage } : {}),
    requestId: row.requestId ?? null,
    ...(row.resultJson ? { result } : {}),
    ...(typeof result.assetId === 'string' ? { assetId: result.assetId } : {}),
    ...(typeof result.versionId === 'string' ? { versionId: result.versionId } : {}),
    ...(row.errorCode ? { errorCode: row.errorCode } : {}),
    // A failed status lookup can look like a validation rejection. Keep the original receipt resumable.
    ...(row.state === 'failed' && !row.savePending && (!row.remoteId || row.remoteTerminal)
      && MEDIA_VALIDATION_CODES.has(row.errorCode?.toLowerCase() ?? '')
      ? { retryable: false } : {}),
    ...(settledAudio
      ? { error: SETTLED_AUDIO_MESSAGE, retryable: false }
      : errorMessage ? { error: errorMessage } : {}),
    ...(balanceLowGuidance
      ? {
          retryable: false,
          topupUrl: balanceLowGuidance.topupUrl,
          topup: balanceLowGuidance.topup,
          guidance: balanceLowGuidance.instruction,
        }
      : {}),
    ...(preflight ? {
      preflight,
      retryable: false,
      alternatives: preflight.alternatives,
      guidance: row.errorMessage,
      ...(preflight.upgradeUrl ? { upgradeUrl: preflight.upgradeUrl } : {}),
      ...(preflight.rechargeUrl ? {
        topupUrl: preflight.rechargeUrl,
        topup: { ...balanceLowGuidance?.topup, url: preflight.rechargeUrl, instruction: row.errorMessage },
      } : {}),
    } : {}),
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    ...(row.startedAt ? { startedAt: row.startedAt.getTime() } : {}),
    ...(row.terminalAt ? { terminalAt: row.terminalAt.toISOString() } : {}),
  };
};

// Studio may first see a short-lived external job after it has already failed.
// Derive ownership on the server so the browser never needs the submitting account ID.
export function serializeListedJob(
  row: typeof jobs.$inferSelect,
  auth: Pick<AuthContext, 'entry' | 'workspaceId' | 'userId' | 'appUserId'>,
): Record<string, unknown> {
  const job = serializeJob(row);
  if (auth.entry !== 'web' || row.inputPayload?.caller !== 'external_client') return job;
  const actor = auth.appUserId ?? auth.userId;
  return {
    ...job,
    ownExternalMcpJob: Boolean(actor) && row.workspaceId === auth.workspaceId && row.inputPayload.accountId === actor,
  };
}
