import { blockedPreflight, type BillingGuidance, type VelaBlock } from './vela-preflight.ts';
import { createLogger } from '../infra/logger.ts';
import { signupRestrictionError } from './amr-error.ts';
import { readAmrValidation } from './amr-validation.ts';
import { GatewayError, classifyGatewayError } from './model-gateway.ts';

const logger = createLogger();

const operations = {
  '/images/generations': 'images.generations',
  '/images/edits': 'images.edits',
  '/videos/tasks': 'videos.tasks',
  '/audio/speech': 'audio.speech',
  '/audio/music': 'audio.music',
  '/audio/sound-effects': 'audio.sound-effects',
  '/audio/generations': 'audio.generations',
  '/3d/tasks': '3d.tasks',
  '/worlds/tasks': 'worlds.tasks',
} as const;

export type VelaMediaEndpoint = keyof typeof operations;
type Operation = typeof operations[VelaMediaEndpoint];
type WireRequest = Record<string, unknown>;

type PendingAsset = { asset_id: string; kind: 'image' | 'audio' | 'video' };
type PrepareInput = { operation: Operation; request: WireRequest; pending_assets?: readonly PendingAsset[] };
type PreparedRequest = PrepareInput & { rule_version: string; provisional?: boolean };
type PrepareOptions = { signal?: AbortSignal; headers: Record<string, string> };
type SubmissionKey = { idempotencyKey: string; fingerprint: string };
type RecoveredReceipt = { taskId: string; status: string };
type SubmitOptions = PrepareOptions & { idempotencyKey: string; onSubmissionKey?: (key: SubmissionKey) => void | Promise<void> };

/** Structural dependency so public installations do not need the private SDK. */
export interface VelaPrepareClient {
  guidanceFor?: BillingGuidance;
  mediaPrepareInput?(operation: Operation, request: WireRequest, pendingAssetIds: readonly string[]): PrepareInput;
  images?: { recover(key: SubmissionKey & { operation: 'generations' | 'edits' }, options: PrepareOptions): Promise<RecoveredReceipt> };
  videos?: { recover(key: SubmissionKey, options: PrepareOptions): Promise<RecoveredReceipt> };
  preflight?(
    input: PrepareInput,
    options?: PrepareOptions,
  ): Promise<{ ok: true; prepared: PreparedRequest } | ({ ok: false } & VelaBlock)>;
  prepare?(
    input: { operation: Operation; request: WireRequest },
    options?: PrepareOptions,
  ): Promise<PreparedRequest>;
  submitPrepared?(prepared: PreparedRequest, options: SubmitOptions): Promise<{ taskId: string }>;
}

function isRecord(value: unknown): value is WireRequest {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sdkErrorCode(details: WireRequest): string | undefined {
  return typeof details.code === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(details.code)
    ? details.code : undefined;
}

function velaGatewayError(details: WireRequest, status: number, rawCode?: string): GatewayError {
  const restriction = signupRestrictionError(status, { error: rawCode, issues: details.issues });
  if (restriction) return restriction;
  const { validationMessage, ...validation } = readAmrValidation(details);
  const classified = classifyGatewayError({
    rawCode, status, validationMessage,
    retryAfterMs: typeof details.retryAfterMs === 'number' ? details.retryAfterMs : undefined,
  });
  return new GatewayError(classified.code, classified.message, {
    ...classified, status, ...validation,
  });
}

function invalidPreparation(): never {
  throw new GatewayError('provider_error', 'Vela could not confirm the requested generation settings.', { status: 502 });
}

/**
 * AMR fingerprints the raw body. Keep the original gateway's key order at every
 * level, including reference objects, even when preparation reorders fields.
 * Append defaults only after confirming every explicit value is unchanged.
 */
function restoreWireOrder(value: unknown, prepared: unknown): unknown {
  if (Array.isArray(value)) {
    if (!Array.isArray(prepared) || value.length !== prepared.length) invalidPreparation();
    return value.map((item, index) => restoreWireOrder(item, prepared[index]));
  }
  if (isRecord(value)) {
    if (!isRecord(prepared)) invalidPreparation();
    const ordered = Object.entries(value).map(([key, item]) => {
      if (item === undefined) return [key, Object.hasOwn(prepared, key) ? prepared[key] : undefined];
      if (!Object.hasOwn(prepared, key)) invalidPreparation();
      return [key, restoreWireOrder(item, prepared[key])];
    });
    const defaults = Object.entries(prepared).filter(([key]) => !Object.hasOwn(value, key));
    return Object.fromEntries([...ordered, ...defaults]);
  }
  if (value !== prepared) invalidPreparation();
  return value;
}

/** Validate local references before upload. A provisional result must never reach submission. */
export async function preflightVelaReferences(
  client: VelaPrepareClient,
  endpoint: VelaMediaEndpoint,
  request: WireRequest,
  options: PrepareOptions,
  pendingAssetIds: string[],
): Promise<void> {
  options.signal?.throwIfAborted();
  if (!Array.isArray(pendingAssetIds) || !pendingAssetIds.length ||
      pendingAssetIds.some(id => typeof id !== 'string' || !id.trim())) invalidPreparation();
  await checkedPreparation(client, endpoint, request, options, pendingAssetIds);
}

export function prepareVelaRequest(
  client: VelaPrepareClient,
  endpoint: VelaMediaEndpoint,
  request: WireRequest,
  options: PrepareOptions,
): Promise<PreparedRequest> {
  return checkedPreparation(client, endpoint, request, options);
}

async function checkedPreparation(
  client: VelaPrepareClient,
  endpoint: VelaMediaEndpoint,
  request: WireRequest,
  { signal, headers }: PrepareOptions,
  pendingAssetIds?: string[],
): Promise<PreparedRequest> {
  const operation = operations[endpoint];
  signal?.throwIfAborted();
  let result;
  try {
    const copy = structuredClone(request);
    let input: PrepareInput = { operation, request: copy };
    if (pendingAssetIds) {
      if (!client.preflight || !client.mediaPrepareInput) invalidPreparation();
      input = client.mediaPrepareInput(operation, copy, pendingAssetIds);
    }
    if (client.preflight) {
      const outcome = await client.preflight(input, { signal, headers });
      signal?.throwIfAborted();
      if (outcome.ok === false) throw blockedPreflight(outcome, client.guidanceFor);
      if (outcome.ok !== true) invalidPreparation();
      result = outcome.prepared;
    } else {
      // Compatibility for injected prepare-only test clients.
      result = await client.prepare?.(input, { signal, headers });
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof GatewayError) throw error;
    const details = isRecord(error) ? error : {};
    const status = typeof details.status === 'number' ? details.status : 502;
    throw velaGatewayError(details, status, sdkErrorCode(details));
  }
  signal?.throwIfAborted();
  if (result?.operation !== operation || typeof result.rule_version !== 'string' || !result.rule_version.trim()) {
    invalidPreparation();
  }
  if (pendingAssetIds) {
    if (result.provisional !== true) invalidPreparation();
  } else if (result.provisional || result.pending_assets?.length) {
    invalidPreparation();
  }
  const ordered = restoreWireOrder(request, result.request);
  if (!isRecord(ordered)) invalidPreparation();
  return { ...result, request: ordered };
}

export const VALID_REMOTE_ID_REGEX = /^[a-zA-Z0-9_-]{1,180}$/;

const CONFIRMED_BUSY_CODES = new Set([
  'server_busy', 'provider_concurrency_exceeded', 'upstream_capacity_unavailable', 'upstream_rate_limited',
]);

/** Only a confirmed rejection can safely return to the pre-submit queue. */
export function paidSubmissionError(error: GatewayError): GatewayError {
  const { status, code, upstreamCode } = error;
  const busy = status === 503 && CONFIRMED_BUSY_CODES.has(upstreamCode ?? code);
  const rejected = status !== undefined && status >= 400 && status < 500;
  if (!error.outcomeUnknown && code !== 'upstream_timeout' && (rejected || busy)) {
    return error;
  }
  if (code === 'provider_error' && (status === undefined || status < 400)) {
    return new GatewayError('request_state_unknown', undefined, { status, outcomeUnknown: true });
  }
  return new GatewayError(code, error.message, { ...error, outcomeUnknown: true, retryable: false });
}

/** An ambiguous response after a paid request must never become a fresh submission. */
export async function submitPreparedTask(
  client: VelaPrepareClient,
  prepared: PreparedRequest,
  { signal, headers, idempotencyKey, onSubmissionKey }: SubmitOptions,
): Promise<string> {
  signal?.throwIfAborted();
  if (!client.submitPrepared) throw new GatewayError('provider_error');
  let key: SubmissionKey | undefined;
  let failure: GatewayError | undefined;
  try {
    const receipt = await client.submitPrepared(prepared, {
      signal, headers, idempotencyKey,
      // The SDK computes this from the final serialized POST and actual job header.
      onSubmissionKey(sent) {
        if (sent.idempotencyKey !== idempotencyKey || !/^[a-f0-9]{64}$/.test(sent.fingerprint)) {
          if (onSubmissionKey) throw new Error('Invalid submission key');
          return;
        }
        const original = { idempotencyKey, fingerprint: sent.fingerprint };
        const saved = onSubmissionKey?.(original);
        if (saved) return saved.then(() => { key = original; });
        key = original;
      },
    });
    if (typeof receipt.taskId === 'string' && VALID_REMOTE_ID_REGEX.test(receipt.taskId)) return receipt.taskId;
  } catch (error) {
    const details = isRecord(error) ? error : {};
    const status = typeof details.status === 'number' ? details.status : undefined;
    const rawCode = sdkErrorCode(details);
    if (rawCode === 'checkpoint_failed' && typeof details.taskId === 'string' && VALID_REMOTE_ID_REGEX.test(details.taskId)) {
      return details.taskId;
    }
    if (status && status >= 400) {
      failure = paidSubmissionError(velaGatewayError(details, status, rawCode));
      // A balance check can fail after preflight. Only the workspace-bound SDK
      // helper can authorize links, never the remote error or HTTP status alone.
      if (!failure.outcomeUnknown && status === 402 && rawCode) {
        const guidance = client.guidanceFor?.(rawCode);
        if (guidance?.action === 'topup' && guidance.rechargeUrl) {
          const { action, rechargeUrl, upgradeUrl } = guidance;
          throw new GatewayError(failure.code, `${failure.message} Top up at ${rechargeUrl} before retrying.`, {
            ...failure, retryable: false, preflight: { action, code: rawCode, alternatives: [], rechargeUrl, upgradeUrl },
          });
        }
      }
      if (!failure.outcomeUnknown) throw failure;
    }
    if (rawCode === 'aborted' || rawCode === 'cancelled') key = undefined;
  }
  if (key && !signal?.aborted) {
    const recovered = await recoverPreparedTask(client, prepared.operation, key, { signal, headers });
    if (recovered) return recovered;
  }
  throw failure ?? new GatewayError('request_state_unknown', undefined, { outcomeUnknown: true });
}

/** Read the original receipt once. An inconclusive lookup never authorizes a new submission. */
export async function recoverPreparedTask(
  client: VelaPrepareClient,
  operation: Operation,
  key: SubmissionKey,
  options: PrepareOptions,
): Promise<string | undefined> {
  try {
    let receipt: RecoveredReceipt | undefined;
    if (operation === 'videos.tasks') {
      receipt = await client.videos?.recover(key, options);
    } else if (operation === 'images.generations' || operation === 'images.edits') {
      receipt = await client.images?.recover({
        ...key, operation: operation === 'images.edits' ? 'edits' : 'generations',
      }, options);
    }
    return receipt?.status === 'queued' && typeof receipt.taskId === 'string' && VALID_REMOTE_ID_REGEX.test(receipt.taskId)
      ? receipt.taskId : undefined;
  } catch (error) {
    // Never log provider text, request contents, receipt keys or credentials.
    const status = isRecord(error) && typeof error.status === 'number' ? error.status : undefined;
    logger.warn('Media receipt lookup failed after an ambiguous submission', { operation, status });
    return undefined;
  }
}
