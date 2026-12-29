import {
  approvedCapabilityIds,
  mcpCallerSurfaces,
  mediaGenerationAccountPlans,
  mediaGenerationAspectRatios,
  mediaGenerationCancelPhases,
  mediaGenerationInvalidParams,
  mediaGenerationInvalidReasons,
  mediaGenerationResolutions,
  mediaGenerationUpstreamErrorCodes,
  type McpCallerSurface,
  type MediaGenerationAccountPlan,
  type MediaGenerationAspectRatio,
  type MediaGenerationCancelPhase,
  type MediaGenerationInvalidParam,
  type MediaGenerationInvalidReason,
  type MediaGenerationResolution,
  type MediaGenerationUpstreamErrorCode,
} from './tool-field-enums.ts';

export function normalizeMcpCallerSurface(raw: unknown): McpCallerSurface | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalized = raw.trim().toLowerCase();
  return (mcpCallerSurfaces as readonly string[]).includes(normalized)
    ? normalized as McpCallerSurface
    : undefined;
}

const approvedCapabilityIdSet: ReadonlySet<string> = new Set(approvedCapabilityIds);
export function safeCapabilityId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return approvedCapabilityIdSet.has(trimmed) ? trimmed : 'other';
}

export function normalizeAccountPlan(plan: unknown): MediaGenerationAccountPlan | undefined {
  if (typeof plan !== 'string') return undefined;
  const normalized = plan.trim().toLowerCase();
  if (!normalized) return undefined;
  return (mediaGenerationAccountPlans as readonly string[]).includes(normalized)
    ? normalized as MediaGenerationAccountPlan
    : 'unknown';
}

export function normalizeCancelPhase(phase: unknown): MediaGenerationCancelPhase {
  if (typeof phase !== 'string') return 'unknown';
  const normalized = phase === 'provider-queue'
    ? 'provider_queue'
    : phase === 'queued_busy'
      ? 'queued'
      : phase;
  return (mediaGenerationCancelPhases as readonly string[]).includes(normalized)
    ? normalized as MediaGenerationCancelPhase
    : 'unknown';
}

function normalizeAspectRatio(raw: unknown): MediaGenerationAspectRatio | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return undefined;
  return (mediaGenerationAspectRatios as readonly string[]).includes(normalized)
    ? normalized as MediaGenerationAspectRatio
    : 'other';
}

function normalizeResolution(raw: unknown): MediaGenerationResolution | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return undefined;
  return (mediaGenerationResolutions as readonly string[]).includes(normalized)
    ? normalized as MediaGenerationResolution
    : 'other';
}

export function extractRequestedMediaParams(parameters?: Record<string, unknown>) {
  if (!parameters || typeof parameters !== 'object') return {};
  const output = parameters.output && typeof parameters.output === 'object' && !Array.isArray(parameters.output)
    ? parameters.output as Record<string, unknown>
    : undefined;
  const rawDuration = parameters.duration ?? parameters.duration_seconds;
  const parsedDuration = typeof rawDuration === 'number'
    ? rawDuration
    : typeof rawDuration === 'string' && /^\d+(?:\.\d+)?s?$/i.test(rawDuration.trim())
      ? Number(rawDuration.trim().replace(/s$/i, ''))
      : undefined;
  const requested_duration_sec = parsedDuration !== undefined && Number.isFinite(parsedDuration) && parsedDuration >= 0 && parsedDuration <= 600
    ? Math.round(parsedDuration)
    : undefined;
  const requested_aspect_ratio = normalizeAspectRatio(parameters.aspect_ratio ?? parameters.ratio ?? output?.aspect_ratio);
  const requested_resolution = normalizeResolution(parameters.resolution ?? output?.resolution);
  const requested_audio = typeof parameters.generate_audio === 'boolean' ? parameters.generate_audio : undefined;
  return {
    ...(requested_duration_sec !== undefined ? { requested_duration_sec } : {}),
    ...(requested_aspect_ratio ? { requested_aspect_ratio } : {}),
    ...(requested_resolution ? { requested_resolution } : {}),
    ...(requested_audio !== undefined ? { requested_audio } : {}),
  };
}

export function extractHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const raw = (error as { status?: unknown }).status;
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 100 && raw <= 599 ? raw : undefined;
}

export function extractCodexExitCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const raw = (error as { exitCode?: unknown }).exitCode;
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= -2_147_483_648 && raw <= 4_294_967_295
    ? raw
    : undefined;
}

export function extractErrorSource(error: unknown): 'api' | 'storage' | 'download' | 'local' | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const raw = (error as { errorSource?: unknown }).errorSource;
  return raw === 'api' || raw === 'storage' || raw === 'download' || raw === 'local' ? raw : undefined;
}

const upstreamErrorCodeSet: ReadonlySet<string> = new Set(mediaGenerationUpstreamErrorCodes);
function normalizeUpstreamErrorCode(raw: unknown): MediaGenerationUpstreamErrorCode | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return undefined;
  return upstreamErrorCodeSet.has(normalized) ? normalized as MediaGenerationUpstreamErrorCode : 'other';
}

export function extractUpstreamErrorCode(error: unknown): MediaGenerationUpstreamErrorCode | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const record = error as { upstreamCode?: unknown };
  // Only read explicit upstreamCode attached by gateway/account error parsers; never read Node/undici errno strings.
  return normalizeUpstreamErrorCode(record.upstreamCode);
}

const invalidParamSet: ReadonlySet<string> = new Set(mediaGenerationInvalidParams);
const invalidReasonSet: ReadonlySet<string> = new Set(mediaGenerationInvalidReasons);

function normalizeInvalidParam(raw: unknown): MediaGenerationInvalidParam | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return undefined;
  if (invalidParamSet.has(normalized)) return normalized as MediaGenerationInvalidParam;
  const firstSegment = normalized.split('.')[0];
  return firstSegment && invalidParamSet.has(firstSegment)
    ? firstSegment as MediaGenerationInvalidParam
    : undefined;
}

export function extractInvalidParam(error: unknown): MediaGenerationInvalidParam | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const direct = normalizeInvalidParam((error as { invalidParam?: unknown }).invalidParam);
  if (direct) return direct;
  const wrapped = (error as { cause?: unknown }).cause;
  return wrapped && typeof wrapped === 'object'
    ? normalizeInvalidParam((wrapped as { invalidParam?: unknown }).invalidParam)
    : undefined;
}

function normalizeInvalidReason(raw: unknown): MediaGenerationInvalidReason | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalized = raw.trim().toLowerCase();
  return invalidReasonSet.has(normalized) ? normalized as MediaGenerationInvalidReason : undefined;
}

export function extractInvalidReason(error: unknown): MediaGenerationInvalidReason | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const direct = normalizeInvalidReason((error as { invalidReason?: unknown }).invalidReason);
  if (direct) return direct;
  const wrapped = (error as { cause?: unknown }).cause;
  return wrapped && typeof wrapped === 'object'
    ? normalizeInvalidReason((wrapped as { invalidReason?: unknown }).invalidReason)
    : undefined;
}
