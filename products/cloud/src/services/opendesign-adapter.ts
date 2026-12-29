import { normalizeCapabilities } from './opendesign-media-capabilities.ts';
import { Readable } from 'node:stream';
import {
  ProviderError,
  isTransientNetworkError,
  publicProviderFetch,
  readCappedText,
  retryRead,
  streamMedia,
  type Fetcher,
} from '../../gateway/network.ts';
import { OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES } from '../../shared/asset-limits.ts';
import { OPEN_DESIGN_MEDIA_MODELS_PATH } from '../../gateway/opendesign.ts';
import { httpGatewayError, parseErrorBody, readErrorDetails } from './amr-error.ts';
import { signupRestrictionMessage } from './signup-restriction.ts';
import { signupGrantImageModel, parseSignupGrantOffer, type SignupGrantOffer } from '../../shared/signup-grant.ts';
import { parseGatewayBillingSummary } from './opendesign-billing.ts';
import { currentProductId, type ProductId } from '../../shared/product-identity.ts';
import { buildAmrUpstreamHeaders } from './amr-upstream-headers.ts';
import type { Modality, Model } from '../../shared/gateway.ts';
import { classifyAudioKind } from '../../shared/audio-kind.ts';
import { buildAmrVideoSubmitPayload, submitWithAmrVideoAdaptation } from './amr-video-adaptation.ts';
import { generationOptions, resolveGenerationParameters, validateGenerationOptions } from '../../shared/generation-options.ts';
import { normalizeImageParameters } from './image-profile-compat.ts';
import { buildAudioSubmitRequest } from './opendesign-audio-routing.ts';
import { featureDeferredP2 } from '../contracts/errors.ts';
import {
  buildObserveMediaTaskUrl,
  OBSERVE_MEDIA_TIMEOUT_MS,
  parseGatewayRetryAfterMs,
  parseObservedMediaTaskBody,
  readBodyRetryAfterMs,
} from './opendesign-media-observer.ts';
export { parseGatewayRetryAfterMs };
import {
  GatewayError, MissingSignupOptionsError,
  classifyGatewayError,
  type GatewayBillingSummary,
  type GatewayCallContext,
  type GatewayMediaTaskEndpoint,
  type GatewayObservedMediaTask,
  type GatewaySubmitInput,
  type GatewayTaskOutput,
  type GatewayTaskPollResult,
  type LinkModelEntry,
  type PlatformModelGateway,
  type TranscriptSegment,
} from './model-gateway.ts';

const VALID_MODEL_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,179}$/;
const VALID_REMOTE_ID_REGEX = /^[a-zA-Z0-9_-]{1,180}$/;
const MAX_MODEL_LABEL_CHARS = 120;
const MAX_JSON_BYTES = 16 * 1024 * 1024;
const MAX_METADATA_BYTES = 2_000_000;
const MODEL_CACHE_TTL_SEC = 300;
const DEFAULT_MAX_REF_IMAGE_BYTES = OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES;

export interface ModelCatalogCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  del?(key: string): Promise<void>;
}

export function modelCatalogCacheKey(
  ctx: Pick<
    GatewayCallContext,
    'workspaceId' | 'externalWorkspaceId' | 'appUserId' | 'amrWorkspaceMemberId' | 'externalUserId'
  >,
): string {
  const actorScope = ctx.appUserId || ctx.amrWorkspaceMemberId || ctx.externalUserId || 'anon';
  return `om:gateway:models:${ctx.externalWorkspaceId || (actorScope === 'anon' ? 'global' : ctx.workspaceId)}:${actorScope}`;
}

export interface OpenDesignGatewayOptions {
  apiUrl: string;
  linkUrl: string;
  /** AMR service-to-service internal token sent via `x-internal-token` (NEVER as Authorization: Bearer). */
  internalToken?: string;
  /** Legacy alias for `internalToken`; still sent via `x-internal-token`. */
  s2sApiKey?: string;
  asrUrl?: string;
  billingSyncEnabled?: boolean;
  maxRefImageBytes?: number;
  workspaceHeaderName?: string;
  userHeaderName?: string;
  /** Product sent as `X-AMR-Client-Source` (defaults to the running product). */
  clientSource?: ProductId;
  /** Custom HTTP fetcher (defaults to SSRF-pinned `publicProviderFetch` for HTTPS URLs). */
  fetcher?: Fetcher;
  /** Custom streaming media fetcher for credential-free output downloads (tests/local HTTP). */
  mediaStreamer?: (url: string, init: RequestInit) => Promise<Response>;
  /** Optional Redis-backed model catalog cache. */
  cache?: ModelCatalogCache;
  /** Optional base backoff delay (ms) for transient catalog read retries (defaults to retryRead's 2000ms). */
  retryBaseDelayMs?: number;
  /** Optional per-request JSON timeout in milliseconds (defaults to 30000ms). */
  requestTimeoutMs?: number;
  /**
   * Optional wrapper around the resolved fetcher (e.g. `lens.createFetch`) for CLIENT spans +
   * child `traceparent` / `X-Tracert-*` propagation while preserving SSRF pinning.
   * Receives the list of internal gateway base URLs (`targets`) so propagation headers never
   * leak onto external third-party URLs.
   */
  wrapFetcher?: (base: Fetcher, targets: readonly string[]) => Fetcher;
}

function isTimeoutErrorLike(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current && typeof current === 'object'; depth++) {
    const candidate = current as { name?: unknown; cause?: unknown };
    if (candidate.name === 'TimeoutError') return true;
    current = candidate.cause;
  }
  return false;
}

function bufferToStream(buf: Buffer): ReadableStream<Uint8Array> {
  return Readable.toWeb(Readable.from([buf])) as ReadableStream<Uint8Array>;
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'),
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      err => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/**
 * Direct HTTP S2S adapter for the unified OpenDesign Model Gateway (`amr-api` + `amr-link`).
 * Uses ZERO `vela-cli` subprocess spawning and ZERO BYOK secret storage.
 */
export class OpenDesignModelGateway implements PlatformModelGateway {
  readonly providerId = 'opendesign' as const;
  readonly mode = 'opendesign' as const;

  private readonly apiUrl: string;
  private readonly linkUrl: string;
  private readonly internalToken: string;
  private readonly asrUrl?: string;
  private readonly billingSyncEnabled: boolean;
  private readonly maxRefImageBytes: number;
  private readonly workspaceHeaderName: string;
  private readonly userHeaderName: string;
  private readonly rawFetcher: Fetcher;
  private readonly fetcher: Fetcher;
  private readonly mediaStreamer: (url: string, init: RequestInit) => Promise<Response>;
  private readonly cache?: ModelCatalogCache;
  private readonly retryBaseDelayMs?: number;
  private readonly requestTimeoutMs: number;
  private readonly allowHttpTargets: boolean;
  private readonly inFlightModelCatalog = new Map<string, Promise<Model[]>>();
  private readonly liveCatalogSnapshots = new WeakSet<Model[]>();
  private readonly inFlightBillingSummary = new Map<string, Promise<GatewayBillingSummary>>();
  private readonly clientSource: ProductId;

  constructor(options: OpenDesignGatewayOptions) {
    this.apiUrl = options.apiUrl.replace(/\/$/, '');
    this.linkUrl = options.linkUrl.replace(/\/$/, '');
    this.internalToken = options.internalToken ?? options.s2sApiKey ?? '';
    this.asrUrl = options.asrUrl?.replace(/\/$/, '');
    this.billingSyncEnabled = options.billingSyncEnabled ?? false;
    this.maxRefImageBytes = options.maxRefImageBytes ?? DEFAULT_MAX_REF_IMAGE_BYTES;
    this.workspaceHeaderName = options.workspaceHeaderName ?? 'x-vela-workspace-id';
    this.userHeaderName = options.userHeaderName ?? 'X-OpenDesign-User-Id';
    this.allowHttpTargets = Boolean(options.fetcher) || this.apiUrl.startsWith('http://');
    const baseFetcher: Fetcher =
      options.fetcher ??
      (this.apiUrl.startsWith('https://') ? publicProviderFetch : fetch);
    const internalTargets = [this.apiUrl, this.linkUrl, ...(this.asrUrl ? [this.asrUrl] : [])];
    this.rawFetcher = baseFetcher;
    this.fetcher = options.wrapFetcher ? options.wrapFetcher(baseFetcher, internalTargets) : baseFetcher;
    this.mediaStreamer =
      options.mediaStreamer ??
      (options.fetcher
        ? (url, init) => options.fetcher!(url, { ...init, redirect: 'follow' })
        : (url, init) => streamMedia(url, init));
    this.cache = options.cache;
    this.retryBaseDelayMs = options.retryBaseDelayMs;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.clientSource = options.clientSource ?? currentProductId();
  }

  /**
   * Builds AMR upstream-trust headers (`x-internal-token` + `x-workspace-*` 4-tuple).
   * CRITICAL: NEVER attach `Authorization: Bearer` — AMR's `createAuthenticateRequest`
   * prioritizes Bearer and routes it into the control-key branch instead of internal trust.
   */
  private buildHeaders(ctx: GatewayCallContext, extra: Record<string, string> = {}): Record<string, string> {
    const { internalToken, workspaceHeaderName, userHeaderName, clientSource } = this;
    return buildAmrUpstreamHeaders({ internalToken, workspaceHeaderName, userHeaderName, clientSource }, ctx, extra);
  }

  private async requestJsonWithHeaders(
    url: string,
    init: RequestInit,
    timeoutMs = this.requestTimeoutMs,
  ): Promise<{ body: Record<string, unknown>; headers: Headers }> {
    const callerSignal = init.signal;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = callerSignal
      ? AbortSignal.any([callerSignal, timeoutSignal])
      : timeoutSignal;

    let response: Response;
    let rawText: string;
    try {
      response = await this.fetcher(url, {
        ...init,
        redirect: 'error',
        signal,
      });
      rawText = await readCappedText(response, MAX_JSON_BYTES);
    } catch (error) {
      // Node's https.request (used by publicProviderFetch) reports AbortSignal.timeout expiry
      // as AbortError (code: ABORT_ERR) with a TimeoutError cause. Normalize per-request
      // deadlines into TimeoutError while preserving genuine caller cancellation.
      if (!callerSignal?.aborted && (timeoutSignal.aborted || isTimeoutErrorLike(error))) {
        throw new DOMException(
          `OpenDesign gateway request timed out after ${timeoutMs}ms`,
          'TimeoutError',
        );
      }
      throw error;
    }

    if (!response.ok) {
      const body = parseErrorBody(rawText);
      // AMR can issue a video task ID before the provider confirms acceptance.
      // Keep the receipt so the worker polls that ID without another paid POST.
      if (response.status === 409 && init.method === 'POST' &&
          url === `${this.apiUrl}/api/v1/media/videos/tasks` &&
          new Headers(init.headers).get('Idempotency-Key')?.trim() &&
          readErrorDetails(body).rawCode === 'request_state_unknown' &&
          typeof body.task_id === 'string' && VALID_REMOTE_ID_REGEX.test(body.task_id)) {
        return { body: { task_id: body.task_id }, headers: response.headers };
      }
      const retryAfterHeader = typeof response.headers?.get === 'function' ? response.headers.get('retry-after') : null;
      throw httpGatewayError(response.status, body, parseGatewayRetryAfterMs(retryAfterHeader));
    }

    if (!rawText.trim()) return { body: {}, headers: response.headers };
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Expected JSON object');
      }
      return { body: parsed as Record<string, unknown>, headers: response.headers };
    } catch {
      throw new GatewayError('provider_error', 'OpenDesign gateway returned invalid JSON', {
        status: response.status,
      });
    }
  }

  private async requestJson(url: string, init: RequestInit, timeoutMs = this.requestTimeoutMs): Promise<Record<string, unknown>> {
    return (await this.requestJsonWithHeaders(url, init, timeoutMs)).body;
  }

  async listMediaModels(
    ctx: GatewayCallContext,
    options: { refresh?: boolean } = {},
  ): Promise<Model[]> {
    const cacheKey = modelCatalogCacheKey(ctx);
    if (this.cache && !options.refresh) {
      let cached: string | null = null;
      try {
        cached = await this.cache.get(cacheKey);
      } catch {
        // Cache read failed; fall through to live fetch.
      }
      if (cached) {
        try {
          const parsed = JSON.parse(cached) as Model[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed;
          }
        } catch {
          // Cache corrupt; fall through to live fetch.
        }
      }
    }

    const fetchLiveModels = async (upstreamSignal: AbortSignal): Promise<Model[]> => {
      const readCatalog = (path: string) => this.requestJson(this.apiUrl + path, {
        method: 'GET',
        headers: this.buildHeaders(ctx),
        signal: upstreamSignal,
      });
      const body = await retryRead(
        async () => readCatalog(OPEN_DESIGN_MEDIA_MODELS_PATH),
        upstreamSignal,
        3,
        undefined,
        undefined,
        this.retryBaseDelayMs !== undefined ? { baseDelayMs: this.retryBaseDelayMs } : undefined,
      );

      if (!Array.isArray(body.models)) {
        throw new GatewayError('provider_error', 'OpenDesign media catalogue format changed');
      }

      const liveModels: Model[] = [];
      const seen = new Set<string>();

      for (const raw of body.models) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const row = raw as Record<string, unknown>;
        if (row.enabled === false) continue;
        if (typeof row.model !== 'string' || !VALID_MODEL_ID_REGEX.test(row.model)) continue;
        if (
          typeof row.kind !== 'string' ||
          !['image', 'video', 'audio', 'audio_speech', 'audio_music', 'audio_sound_effects'].includes(row.kind)
        ) {
          continue;
        }

        const id = `opendesign:${row.model}`;
        if (seen.has(id)) continue;

        const modality: Modality = row.kind.startsWith('audio')
          ? 'audio'
          : (row.kind as 'image' | 'video');
        const mode =
          row.kind === 'audio_music' || row.kind === 'audio_sound_effects'
            ? 'text-to-audio'
            : row.kind.startsWith('audio')
              ? 'text-to-speech'
              : `text-to-${row.kind}`;
        const audioKind =
          row.kind === 'audio_sound_effects'
            ? ('sfx' as const)
            : row.kind === 'audio_music'
              ? ('music' as const)
              : row.kind === 'audio_speech'
                ? ('speech' as const)
                : undefined;

        const rawDisplayName =
          typeof row.display_name === 'string' && row.display_name.trim()
            ? row.display_name.trim().slice(0, MAX_MODEL_LABEL_CHARS)
            : typeof row.label === 'string' && row.label.trim()
              ? row.label.trim().slice(0, MAX_MODEL_LABEL_CHARS)
              : row.model;

        const model: Model = {
          id,
          provider: 'opendesign',
          modelId: row.model,
          label: rawDisplayName,
          modality,
          mode,
          ...(audioKind ? { audioKind } : {}),
          source: 'live',
          ...normalizeCapabilities(row),
        };
        const opts = generationOptions(model);
        if (opts) model.generationOptions = opts;

        seen.add(id);
        liveModels.push(model);
      }

      if (this.cache) {
        try {
          if (liveModels.length > 0) {
            await this.cache.set(cacheKey, JSON.stringify(liveModels), MODEL_CACHE_TTL_SEC);
          } else {
            await this.cache.del?.(cacheKey);
          }
        } catch {
          // Cache write is best-effort; live catalog data remains usable.
        }
      }

      this.liveCatalogSnapshots.add(liveModels);
      return liveModels;
    };

    if (options.refresh) {
      return fetchLiveModels(ctx.signal ?? new AbortController().signal);
    }

    let pending = this.inFlightModelCatalog.get(cacheKey);
    if (!pending) {
      pending = fetchLiveModels(new AbortController().signal).finally(() => {
        if (this.inFlightModelCatalog.get(cacheKey) === pending) {
          this.inFlightModelCatalog.delete(cacheKey);
        }
      });
      // Prevent unhandled rejection if every waiting caller aborts before upstream settles.
      pending.catch(() => {});
      this.inFlightModelCatalog.set(cacheKey, pending);
    }
    return raceWithAbort(pending, ctx.signal);
  }

  async listLinkModels(ctx: GatewayCallContext): Promise<LinkModelEntry[]> {
    const signal = ctx.signal ?? new AbortController().signal;
    const body = await retryRead(
      () =>
        this.requestJson(`${this.linkUrl}/v1/models`, {
          method: 'GET',
          headers: this.buildHeaders(ctx),
          signal,
        }),
      signal,
      3,
    );
    if (!Array.isArray(body.data)) return [];
    return body.data
      .filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === 'object' && typeof (item as Record<string, unknown>).id === 'string',
      )
      .map((item) => ({
        id: String(item.id),
        label: typeof item.label === 'string' && item.label.trim() ? item.label : String(item.id),
        enabled: item.enabled !== false,
      }));
  }

  /**
   * 3-step OpenDesign reference upload:
   * 1. POST /api/v1/media/uploads (authenticated + Idempotency-Key)
   * 2. PUT <upload_url> (NO Authorization header, redirect: 'error')
   * 3. POST /api/v1/media/uploads/{asset_id}/commit (authenticated + Idempotency-Key)
   */
  async uploadReference(
    ctx: GatewayCallContext,
    input: { bytes: Buffer; mimeType: string; idempotencyKey: string },
  ): Promise<{ remoteAssetId: string }> {
    if (input.bytes.byteLength === 0 || input.bytes.byteLength > this.maxRefImageBytes) {
      throw new GatewayError(
        'asset_too_large',
        `Reference upload must be between 1 and ${this.maxRefImageBytes} bytes`,
        { status: 400 },
      );
    }

    const mediaApi = `${this.apiUrl}/api/v1/media`;
    const created = await this.requestJson(`${mediaApi}/uploads`, {
      method: 'POST',
      headers: this.buildHeaders(ctx, {
        'Content-Type': 'application/json',
        'Idempotency-Key': `${input.idempotencyKey}-upload`,
      }),
      body: JSON.stringify({
        size_bytes: input.bytes.byteLength,
        mime_type: input.mimeType,
      }),
      signal: ctx.signal,
    });

    const assetId = created.asset_id;
    const uploadUrl = created.upload_url;
    if (
      typeof assetId !== 'string' ||
      !VALID_REMOTE_ID_REGEX.test(assetId) ||
      typeof uploadUrl !== 'string' ||
      (!uploadUrl.startsWith('https://') && !(this.allowHttpTargets && uploadUrl.startsWith('http://')))
    ) {
      throw new GatewayError('provider_error', 'OpenDesign did not return a valid upload target');
    }

    // Step 2: Presigned PUT MUST NOT carry Authorization or internal correlation headers!
    const putResponse = await this.rawFetcher(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': input.mimeType,
        'Content-Length': String(input.bytes.byteLength),
      },
      body: new Uint8Array(input.bytes),
      redirect: 'error',
      signal: ctx.signal,
    });
    if (!putResponse.ok) {
      throw new GatewayError(
        'provider_error',
        `OpenDesign reference upload storage HTTP ${putResponse.status}; generation was not submitted`,
        { status: putResponse.status, upstreamCode: `http_${putResponse.status}` },
      );
    }

    // Step 3: Commit upload with Idempotency-Key.
    const committed = await this.requestJson(`${mediaApi}/uploads/${assetId}/commit`, {
      method: 'POST',
      headers: this.buildHeaders(ctx, {
        'Content-Type': 'application/json',
        'Idempotency-Key': `${input.idempotencyKey}-commit`,
      }),
      body: '{}',
      signal: ctx.signal,
    });
    if (committed.status !== 'ready') {
      throw new GatewayError('provider_error', 'OpenDesign did not accept the reference upload');
    }

    return { remoteAssetId: assetId };
  }

  /**
   * Hydrate live image model metadata (including published `nativeOptions.profiles`)
   * from the workspace/actor-scoped catalog before shared option validation.
   * Refreshes once on a cached catalog miss (skipping a redundant live re-fetch when
   * the initial read was already live), surfaces transient failures as retryable,
   * preserves genuine caller cancellation, and rejects models still absent after
   * refresh with a clear non-retryable `model_unavailable` error.
   */
  private async hydrateImageModel(
    ctx: GatewayCallContext,
    modelId: string,
  ): Promise<Model> {
    ctx.signal?.throwIfAborted();

    const findMatch = (models: readonly Model[]): Model | undefined =>
      models.find((m) => m.modelId === modelId && m.modality === 'image');

    const loadCatalog = async (refresh: boolean): Promise<Model[]> => {
      try {
        return await this.listMediaModels(ctx, refresh ? { refresh: true } : undefined);
      } catch (error) {
        if (ctx.signal?.aborted) {
          throw error;
        }
        if (
          error instanceof Error &&
          !isTimeoutErrorLike(error) &&
          (error.name === 'AbortError' || error.message === 'COMMAND_CANCELLED')
        ) {
          throw error;
        }
        if (error instanceof GatewayError) {
          throw error;
        }
        const status =
          typeof (error as { status?: unknown })?.status === 'number'
            ? (error as { status: number }).status
            : undefined;
        if (status !== undefined) {
          throw httpGatewayError(status);
        }
        const retryable = isTransientNetworkError(error) || isTimeoutErrorLike(error);
        throw new GatewayError(
          'provider_error',
          retryable
            ? 'Temporarily unable to load OpenDesign media model metadata. Please try again.'
            : 'Failed to load OpenDesign media model metadata.',
          { status: 503, retryable },
        );
      }
    };

    const initial = await loadCatalog(false);
    const match = findMatch(initial);
    if (match) return match;

    if (!this.liveCatalogSnapshots.has(initial)) {
      const refreshed = await loadCatalog(true);
      const refreshedMatch = findMatch(refreshed);
      if (refreshedMatch) return refreshedMatch;
    }

    throw new GatewayError(
      'model_unavailable',
      `Model opendesign:${modelId} is unavailable for image generation in this workspace. Refresh models or choose another model.`,
      { status: 400, retryable: false },
    );
  }

  private async hydrateAudioModel(
    ctx: GatewayCallContext,
    modelId: string,
    mode: 'text-to-audio' | 'text-to-speech',
  ): Promise<Model | undefined> {
    ctx.signal?.throwIfAborted();
    const findMatch = (models: readonly Model[]): Model | undefined =>
      models.find((m) => m.modelId === modelId && m.modality === 'audio' && m.mode === mode) ??
      models.find((m) => m.modelId === modelId && m.modality === 'audio');
    try {
      const initial = await this.listMediaModels(ctx);
      const match = findMatch(initial);
      if (match) return match;
      if (!this.liveCatalogSnapshots.has(initial)) {
        const refreshed = await this.listMediaModels(ctx, { refresh: true });
        return findMatch(refreshed);
      }
      return undefined;
    } catch (error) {
      if (ctx.signal?.aborted) throw error;
      return undefined;
    }
  }

  // Use a stable idempotency key and never retry automatically to avoid double billing.
  async submitTask(
    ctx: GatewayCallContext,
    input: GatewaySubmitInput,
  ): Promise<{ remoteTaskId: string }> {
    const inferredAudioKind =
      input.modality === 'audio' ? classifyAudioKind(input.modelId, input.mode) : undefined;
    const effectiveMode =
      input.modality === 'audio' && inferredAudioKind === 'speech' ? 'text-to-speech' : input.mode;
    const modelForValidation: Model =
      input.model ??
      (input.modality === 'image'
        ? await this.hydrateImageModel(ctx, input.modelId)
        : (input.modality === 'audio' && input.mode === 'text-to-audio'
            ? await this.hydrateAudioModel(ctx, input.modelId, input.mode)
            : undefined) ?? {
            id: `opendesign:${input.modelId}`,
            provider: 'opendesign',
            modelId: input.modelId,
            label: input.modelId,
            modality: input.modality,
            mode: effectiveMode,
            ...(inferredAudioKind === 'speech' || inferredAudioKind === 'sfx' || inferredAudioKind === 'music'
              ? { audioKind: inferredAudioKind }
              : {}),
            source: 'live',
          });

    const clips = input.modality === 'video' ? input.inputs.filter(entry => entry.isVideo) : [];
    const hasInputs = input.inputs.length > 0;
    let resolved: Record<string, unknown>;
    try {
      resolved = resolveGenerationParameters(
        modelForValidation,
        clips.length
          ? { ...input.parameters, videos: clips.map(entry => ({ asset_id: entry.remoteAssetId })) }
          : normalizeImageParameters(modelForValidation, input.parameters, hasInputs),
        input.inputs,
      );
      validateGenerationOptions(modelForValidation, resolved, hasInputs);
    } catch (error) {
      if (error instanceof GatewayError) throw error;
      throw new GatewayError(
        'invalid_request',
        error instanceof Error ? error.message : 'Invalid generation parameters',
        { status: 400, retryable: false },
      );
    }

    const mediaApi = `${this.apiUrl}/api/v1/media`;
    let endpoint: string;
    let payload: Record<string, unknown>;

    if (input.modality === 'audio') {
      ({ endpoint, payload } = buildAudioSubmitRequest({
        modelId: input.modelId,
        prompt: input.prompt,
        model: modelForValidation,
        resolvedParameters: resolved,
      }));
    } else if (input.modality === 'image') {
      if (modelForValidation.imageAccess === 'grant' && !input.requireSignupGrant) {
        throw new GatewayError('invalid_request', 'This model requires signup credit.', { status: 403, retryable: false });
      }
      const wireParams = this.buildImageWireParameters(resolved);
      const imageIds = input.inputs.map((entry) => entry.remoteAssetId);
      const isEdit =
        imageIds.length > 0 || (Array.isArray(resolved.images) && resolved.images.length > 0);
      if (isEdit && !input.requireSignupGrant && (modelForValidation.supportsSignupGrantReference || modelForValidation.nativeOptions?.edits === false)) {
        throw new GatewayError('invalid_request', 'This model does not support paid reference edits.', { status: 400 });
      }
      if (input.requireSignupGrant && (resolved.images !== undefined || imageIds.some(id => !id.trim()))) {
        throw new GatewayError('invalid_request', 'Signup image references must use uploaded assets.', { status: 400 });
      }
      // Older generation handlers silently drop images. Never retry this as a paid edit.
      endpoint = isEdit && input.requireSignupGrant
        ? '/images/signup-grant/generations'
        : isEdit ? '/images/edits' : '/images/generations';
      payload = {
        ...wireParams,
        model: input.modelId,
        prompt: input.prompt,
        ...(imageIds.length > 0 ? { images: imageIds } : {}),
      };
    } else {
      endpoint = '/videos/tasks';
      payload = await buildAmrVideoSubmitPayload({
        input, resolved, modelForValidation,
        hydrateVideoModel: async (modelId) => this.listMediaModels(ctx).then((ms) => ms.find((m) => m.modelId === modelId && m.modality === 'video')).catch((e) => { if (ctx.signal?.aborted) throw e; return undefined; }),
      });
    }

    const postSubmit = (submitPayload: Record<string, unknown>, idempotencyKey: string) => this.requestJson(`${mediaApi}${endpoint}`, {
      method: 'POST',
      headers: this.buildHeaders(ctx, {
        'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey,
        ...(input.requireSignupGrant ? { 'x-vela-require-signup-grant': 'true' } : {}),
        ...(this.apiUrl === 'https://amr-api.open-design.ai' && { 'X-Source-Product': 'openmotion', 'X-OpenMotion-Job-Id': input.jobId }),
      }),
      body: JSON.stringify(submitPayload), signal: ctx.signal,
    });
    const rethrowOrTimeout = async (err: unknown): Promise<never> => {
      if (ctx.signal?.aborted || !isTimeoutErrorLike(err)) throw err;
      throw new GatewayError('upstream_timeout', undefined, { outcomeUnknown: true });
    };
    const submitted = await submitWithAmrVideoAdaptation({
      modality: input.modality, payload, baseIdempotencyKey: ctx.idempotencyKey ?? input.jobId, postSubmit,
      // Never turn a template's cast sheet into the first frame or drop its locked timing/canvas.
      isAdaptableError: (err) => !input.preserveVideoParameters && err instanceof GatewayError &&
        err.status === 400 && err.code === 'invalid_request' && !err.outcomeUnknown ? (err.invalidParams ?? []) : null,
      onRetryError: rethrowOrTimeout,
      onNonAdaptableError: async (err) => {
        if (err instanceof MissingSignupOptionsError) err.message = signupRestrictionMessage(signupGrantImageModel(await this.getSignupGrantOffer(ctx.signal), input.modelId)?.parameters);
        return rethrowOrTimeout(err);
      },
    });

    if (typeof submitted.task_id !== 'string' || !VALID_REMOTE_ID_REGEX.test(submitted.task_id)) {
      const details = readErrorDetails(submitted);
      if (details.rawCode || details.status) {
        const error = classifyGatewayError(details);
        throw new GatewayError(error.code, error.message, { ...error, status: details.status });
      }
      throw new GatewayError('provider_error', 'OpenDesign gateway did not return a valid task ID');
    }

    return { remoteTaskId: submitted.task_id };
  }

  private buildImageWireParameters(parameters: Record<string, unknown>): Record<string, unknown> {
    const hasRatio = parameters.aspect_ratio !== undefined;
    const hasResolution = parameters.resolution !== undefined;
    if (!hasRatio && !hasResolution) return parameters;
    if (parameters.size !== undefined) {
      throw new GatewayError('invalid_request', 'Cannot combine size with aspect_ratio or resolution.', {
        status: 400,
      });
    }
    if (parameters.output !== undefined) {
      throw new GatewayError('invalid_request', 'Cannot combine output with aspect_ratio or resolution.', {
        status: 400,
      });
    }
    if (
      typeof parameters.aspect_ratio !== 'string' ||
      !parameters.aspect_ratio.trim() ||
      typeof parameters.resolution !== 'string' ||
      !parameters.resolution.trim()
    ) {
      throw new GatewayError(
        'invalid_request',
        'OpenDesign Cloud image requests require both aspect_ratio and resolution together, or an explicit output object.',
        { status: 400 },
      );
    }
    const { aspect_ratio, resolution, ...rest } = parameters;
    return { ...rest, output: { aspect_ratio, resolution } };
  }

  async pollTask(
    ctx: GatewayCallContext,
    input: { modality: Modality; remoteTaskId: string },
  ): Promise<GatewayTaskPollResult> {
    if (!VALID_REMOTE_ID_REGEX.test(input.remoteTaskId)) {
      throw new GatewayError('invalid_request', 'Invalid OpenDesign task ID', { status: 400 });
    }

    const segment =
      input.modality === 'audio' ? 'audio' : input.modality === 'image' ? 'images' : 'videos';
    const taskUrl = `${this.apiUrl}/api/v1/media/${segment}/tasks/${input.remoteTaskId}`;
    const signal = ctx.signal ?? new AbortController().signal;

    const result = await retryRead(
      () =>
        this.requestJson(taskUrl, {
          method: 'GET',
          headers: this.buildHeaders(ctx),
          signal,
        }),
      signal,
      5,
    );

    const status = typeof result.status === 'string' ? result.status : '';
    if (input.modality === 'video' && !['succeeded', 'failed', 'cancelled', 'canceled'].includes(status) &&
        (status === 'request_state_unknown' || result.phase === 'needs_reconciliation')) {
      return { remoteTaskId: input.remoteTaskId, status: 'pending', awaitingConfirmation: true };
    }
    if (['queued', 'pending', 'submitted'].includes(status)) {
      return { remoteTaskId: input.remoteTaskId, status: 'pending' };
    }
    if (['running', 'processing'].includes(status)) {
      return { remoteTaskId: input.remoteTaskId, status: 'running' };
    }

    if (status === 'succeeded') {
      let metadata: Record<string, unknown> | undefined;
      if (result.result && typeof result.result === 'object' && !Array.isArray(result.result)) {
        const serialized = JSON.stringify(result.result);
        if (serialized.length <= MAX_METADATA_BYTES) {
          metadata = result.result as Record<string, unknown>;
        }
      }

      if (input.modality === 'video') {
        return {
          remoteTaskId: input.remoteTaskId,
          status: 'succeeded',
          outputs: [{ contentPath: `/api/v1/media/videos/tasks/${input.remoteTaskId}/content` }],
          ...(metadata ? { metadata } : {}),
        };
      }

      const rawAssets = Array.isArray(result.assets) ? result.assets : [];
      const outputs: GatewayTaskOutput[] = [];
      for (const rawAsset of rawAssets) {
        if (!rawAsset || typeof rawAsset !== 'object') continue;
        const asset = rawAsset as Record<string, unknown>;
        if (typeof asset.url !== 'string') continue;
        outputs.push({
          remoteAssetId: typeof asset.asset_id === 'string' ? asset.asset_id : undefined,
          downloadUrl: asset.url,
          mimeType: typeof asset.mime_type === 'string' ? asset.mime_type : undefined,
          sizeBytes: typeof asset.size_bytes === 'number' ? asset.size_bytes : undefined,
        });
      }
      if (outputs.length === 0) {
        throw new GatewayError('provider_error', 'OpenDesign completed without media outputs');
      }
      return {
        remoteTaskId: input.remoteTaskId,
        status: 'succeeded',
        outputs,
        ...(metadata ? { metadata } : {}),
      };
    }

    if (status === 'failed' || status === 'cancelled' || status === 'canceled') {
      return {
        remoteTaskId: input.remoteTaskId,
        status: status === 'failed' ? 'failed' : 'cancelled',
        error: classifyGatewayError(readErrorDetails(result), status === 'failed' ? undefined : 'cancelled'),
      };
    }

    throw new GatewayError('provider_error', `Unknown OpenDesign task status: ${status || '<empty>'}`);
  }

  async observeMediaTask(
    ctx: GatewayCallContext,
    input: { endpoint: GatewayMediaTaskEndpoint; remoteTaskId: string },
  ): Promise<GatewayObservedMediaTask> {
    const taskUrl = buildObserveMediaTaskUrl(this.apiUrl, input);
    const timeoutMs = Math.min(this.requestTimeoutMs, OBSERVE_MEDIA_TIMEOUT_MS);
    const { body, headers } = await this.requestJsonWithHeaders(
      taskUrl,
      { method: 'GET', headers: this.buildHeaders(ctx), signal: ctx.signal },
      timeoutMs,
    );
    const retryAfterHeader = typeof headers?.get === 'function' ? headers.get('retry-after') : null;
    const retryAfterMs = parseGatewayRetryAfterMs(retryAfterHeader) ?? readBodyRetryAfterMs(body);
    return parseObservedMediaTaskBody(input.remoteTaskId, body, retryAfterMs);
  }

  /**
   * Streams generated media bytes from OpenDesign.
   * Video `/content` redirects are followed WITHOUT forwarding `Authorization`!
   */
  async downloadOutput(
    ctx: GatewayCallContext,
    output: GatewayTaskOutput,
  ): Promise<ReadableStream<Uint8Array>> {
    if (output.inlineBytes) {
      return bufferToStream(output.inlineBytes);
    }

    const signal = ctx.signal ?? new AbortController().signal;

    if (output.contentPath) {
      const contentUrl = `${this.apiUrl}${output.contentPath}`;
      const responseOrRedirect = await retryRead<
        { redirectUrl: string } | { stream: ReadableStream<Uint8Array> }
      >(async () => {
        const res = await this.fetcher(contentUrl, {
          method: 'GET',
          headers: this.buildHeaders(ctx),
          redirect: 'manual',
          signal,
        });
        if ([301, 302, 303, 307, 308].includes(res.status)) {
          const location = res.headers.get('location');
          if (!location) {
            throw new ProviderError('OpenDesign content redirect missing Location header', res.status);
          }
          return { redirectUrl: new URL(location, contentUrl).href };
        }
        if (!res.ok) {
          throw new ProviderError(`OpenDesign content HTTP ${res.status}`, res.status);
        }
        if (res.body) return { stream: res.body };
        return { stream: bufferToStream(Buffer.from(await res.arrayBuffer())) };
      }, signal, 5);

      if ('stream' in responseOrRedirect) {
        return responseOrRedirect.stream;
      }

      // Follow signed storage URL WITHOUT Authorization header.
      const mediaRes = await this.mediaStreamer(responseOrRedirect.redirectUrl, {
        method: 'GET',
        signal,
      });
      if (!mediaRes.ok || !mediaRes.body) {
        throw new GatewayError(
          'provider_error',
          `OpenDesign media download HTTP ${mediaRes.status}`,
          { status: mediaRes.status, upstreamCode: `http_${mediaRes.status}` },
        );
      }
      return mediaRes.body;
    }

    if (output.downloadUrl) {
      const mediaRes = await this.mediaStreamer(output.downloadUrl, {
        method: 'GET',
        signal,
      });
      if (!mediaRes.ok || !mediaRes.body) {
        throw new GatewayError(
          'provider_error',
          `OpenDesign media download HTTP ${mediaRes.status}`,
          { status: mediaRes.status, upstreamCode: `http_${mediaRes.status}` },
        );
      }
      return mediaRes.body;
    }

    throw new GatewayError('provider_error', 'Output contains no downloadable source');
  }

  async getSignupGrantOffer(signal?: AbortSignal): Promise<SignupGrantOffer | undefined> {
    try {
      const body = await this.requestJson(`${this.apiUrl}/api/v1/media/signup-grant-usage`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
      });
      const offer = parseSignupGrantOffer(body);
      if (!offer?.enabled) return;
      const models = offer.models.filter((model) => model.requestKind === 'image_generations');
      if (models.length === 0) return;
      const defaultImageModelId = models.some((model) => model.publicModelId === offer.defaultImageModelId)
        ? offer.defaultImageModelId
        : null;
      return { enabled: true, defaultImageModelId, models };
    } catch (error) {
      if (!signal?.aborted) console.warn('Signup offer unavailable', error instanceof Error ? error.name : 'unknown');
      return undefined;
    }
  }

  async getBillingSummary(
    ctx: GatewayCallContext,
    options?: { refresh?: boolean },
  ): Promise<GatewayBillingSummary> {
    if (!this.billingSyncEnabled) {
      return {
        plan: 'cloud',
        mediaEntitlement: 'unknown',
        unavailable: true,
      };
    }

    const path = ctx.appUserId
      ? `/api/internal/billing/summary/${encodeURIComponent(ctx.appUserId)}`
      : ctx.externalWorkspaceId
        ? `/api/v1/workspaces/${encodeURIComponent(ctx.externalWorkspaceId)}/billing/snapshot`
        : '/api/v1/billing/summary';
    // Billing determines the visible plan gate. A settled snapshot can outlive an
    // AMR subscription change (including an upgrade or expiry) and mislabel a paid
    // user as Free. Share concurrent reads only; the next read must consult AMR.
    const billingKey = `${modelCatalogCacheKey(ctx)}:${path}`;
    const fetchBilling = async (upstreamSignal: AbortSignal): Promise<GatewayBillingSummary> => {
      try {
        const url = new URL(`${this.apiUrl}${path}`);
        if (ctx.appUserId && ctx.externalWorkspaceId) url.searchParams.set('workspaceId', ctx.externalWorkspaceId);
        const body = await this.requestJson(url.toString(), {
          method: 'GET',
          headers: this.buildHeaders(ctx),
          signal: upstreamSignal,
        });
        return parseGatewayBillingSummary(body, {
          includeScopedSignupGrantUsage: Boolean(ctx.appUserId && ctx.externalWorkspaceId),
        });
      } catch (error) {
        const errorStatus = error instanceof GatewayError ? error.status : undefined;
        return {
          plan: 'unknown',
          mediaEntitlement: 'unknown',
          unavailable: true,
          ...(errorStatus ? { errorStatus } : {}),
        };
      }
    };

    if (options?.refresh) {
      return fetchBilling(ctx.signal ?? new AbortController().signal);
    }

    let pending = this.inFlightBillingSummary.get(billingKey);
    if (!pending) {
      pending = fetchBilling(new AbortController().signal).finally(() => {
        if (this.inFlightBillingSummary.get(billingKey) === pending) {
          this.inFlightBillingSummary.delete(billingKey);
        }
      });
      pending.catch(() => {});
      this.inFlightBillingSummary.set(billingKey, pending);
    }
    try {
      return await raceWithAbort(pending, ctx.signal);
    } catch {
      return {
        plan: 'unknown',
        mediaEntitlement: 'unknown',
        unavailable: true,
      };
    }
  }

  async transcribeAudio(
    ctx: GatewayCallContext,
    input: {
      audioWav: Buffer;
      modelId?: string;
      language?: string;
      parameters?: Record<string, unknown>;
    },
  ): Promise<TranscriptSegment[]> {
    if (!this.asrUrl) {
      throw featureDeferredP2('transcript.submit');
    }
    const form = new FormData();
    form.set(
      'file',
      new Blob([new Uint8Array(input.audioWav)], { type: 'audio/wav' }),
      'audio.wav',
    );
    if (input.modelId) form.set('model', input.modelId);
    if (input.language) form.set('language', input.language);
    form.set('response_format', 'verbose_json');

    const response = await this.fetcher(this.asrUrl, {
      method: 'POST',
      headers: this.buildHeaders(ctx),
      body: form,
      redirect: 'error',
      signal: ctx.signal,
    });
    if (!response.ok) {
      throw new GatewayError('provider_error', `OpenDesign ASR HTTP ${response.status}`, {
        status: response.status,
      });
    }
    const json = (await response.json()) as {
      segments?: Array<{ start?: number; end?: number; text?: string }>;
      text?: string;
    };
    if (Array.isArray(json.segments)) {
      return json.segments
        .filter((s) => typeof s.text === 'string')
        .map((s) => ({
          start: Number(s.start ?? 0),
          end: Number(s.end ?? 0),
          text: String(s.text ?? '').trim(),
        }));
    }
    return json.text ? [{ start: 0, end: 0, text: json.text.trim() }] : [];
  }
}
