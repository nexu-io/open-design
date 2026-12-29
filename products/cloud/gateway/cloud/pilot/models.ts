/**
 * Cloud model list (OPEND-5964).
 *
 * The model picker and the first-message check both read Pilot's `listModels()`. Every read asks Pilot
 * first and gives up after `timeoutMs`. Each successful answer replaces the one saved result; only when
 * Pilot cannot answer is that saved result returned. Without one, cloud models are reported unavailable.
 *
 * Each model is offered as one picker option whose value is `<provider>/<id>`; the provider is Pilot's
 * internal routing name and is never shown to users.
 */
import type { PilotClient } from '@powerformer-internal/pilot-sdk';
import {
  PILOT_AGENT_ID,
  PILOT_RUNTIME_ID,
  type AgentRuntimeDirectory,
  type AgentPreviewModel,
} from '../../../shared/agent-runtimes.ts';
import { observePilotRequest, recordPilotRequest } from '../../../src/observability/gateway-metrics.ts';
import { pilotFreeModels, pilotPreviewModels } from './preview-models.ts';
import { pilotAddresses, pilotClient } from './client.ts';

export type CloudModel = {
  /** `<provider>/<id>`, the value stored on the conversation. */
  value: string;
  provider: string;
  id: string;
  label: string;
  isDefault: boolean;
  hasNonTextOutput?: boolean;
};

export type ModelListSource = (signal: AbortSignal) => Promise<{ models: unknown }>;

export const DEFAULT_MODEL_LIST_TIMEOUT_MS = 5_000;

const PROVIDER_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/i;
const MAX_MODEL_ID = 300;
const MAX_LABEL = 120;
const MAX_MODELS = 200;

class PublicModelFetchError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = 'PublicModelFetchError';
    this.retryable = retryable;
  }
}

const PICKER_CATALOG_TTL_MS = 60_000;
const PICKER_CATALOG_MAX_AGE_MS = 30 * 60_000;
const PICKER_RETRY_DELAY_MS = 5_000;
let pickerRetry: { key: string; at: number } | null = null;
let pendingPickerCatalog: { key: string; promise: Promise<CloudModel[] | null> } | null = null;
let cachedPublicCatalog: { key: string; models: CloudModel[]; fetchedAt: number } | null = null;

function catalogCacheKey(env: NodeJS.ProcessEnv = process.env): string {
  return pilotAddresses(env).join(',');
}

/** Clears the process-wide public cloud model cache (for tests). */
export function resetCloudModelCacheForTest(): void {
  cachedPublicCatalog = null;
  pickerRetry = null;
  pendingPickerCatalog = null;
}

export async function guestPilotDirectory(origin: string, allowStaticFallback = false): Promise<AgentRuntimeDirectory> {
  const models = await listPublicCloudModels({ freshOnly: true });
  if (models?.length) return pilotPickerDirectory(models, origin, 'guest');
  const key = catalogCacheKey();
  const cached = key && cachedPublicCatalog?.key === key ? cachedPublicCatalog.models : null;
  // Keep Free choices available offline, but expire locks at the same time as signed-in previews.
  const fallback = cached?.length
    ? cachedPickerCatalog(key, PICKER_CATALOG_MAX_AGE_MS) ?? cached.filter(model => pilotFreeModels.has(model.value))
    : allowStaticFallback ? await listCloudModels() : cached;
  return pilotPickerDirectory(fallback, origin, 'guest');
}

function cachedPickerCatalog(key: string, maxAgeMs: number): CloudModel[] | null {
  if (cachedPublicCatalog?.key !== key || Date.now() - cachedPublicCatalog.fetchedAt >= maxAgeMs) return null;
  return cachedPublicCatalog.models;
}

// Only the unauthenticated catalog is reusable. Each picker still filters it against its own grants.
async function pickerCatalog(): Promise<CloudModel[] | null> {
  const key = catalogCacheKey();
  const fresh = cachedPickerCatalog(key, PICKER_CATALOG_TTL_MS);
  if (fresh) return fresh;
  if (pickerRetry?.key === key && Date.now() < pickerRetry.at) {
    return cachedPickerCatalog(key, PICKER_CATALOG_MAX_AGE_MS);
  }
  if (pendingPickerCatalog?.key === key) return pendingPickerCatalog.promise;
  const promise = listPublicCloudModels({ freshOnly: true, retryOnColdStart: false, timeoutMs: 1000 })
    .then(models => {
      pickerRetry = models ? null : { key, at: Date.now() + PICKER_RETRY_DELAY_MS };
      // Check age after the request too: the timeout may have crossed the fallback deadline.
      return models ?? cachedPickerCatalog(key, PICKER_CATALOG_MAX_AGE_MS);
    })
    .finally(() => {
      if (pendingPickerCatalog?.promise === promise) pendingPickerCatalog = null;
    });
  pendingPickerCatalog = { key, promise };
  return promise;
}

/** Guests already read the public catalog. Signed-in callers supply only granted models. */
export async function pilotPickerDirectory(
  models: CloudModel[] | null,
  publicOrigin: string,
  audience: 'guest' | 'signed-in',
): Promise<AgentRuntimeDirectory> {
  if (models === null || (audience === 'signed-in' && !pilotPreviewModels.length)) {
    return cloudRuntimeDirectory(models, publicOrigin, audience);
  }
  const plans = new Map(pilotPreviewModels.map(({ provider, id, minPlan }) => [`${provider}/${id}`, minPlan]));
  const granted = new Set(audience === 'guest' ? [] : models.map(model => model.value));
  const catalog = audience === 'guest' ? models : await pickerCatalog();
  const byValue = new Map(catalog?.map(model => [model.value, model]));
  const previews: AgentPreviewModel[] = [];
  for (const [value, minPlan] of plans) {
    const model = byValue.get(value);
    if (!model || model.hasNonTextOutput || granted.has(value)) continue;
    const { provider, id, label } = model;
    previews.push({ provider, id, label, minPlan });
  }
  // Guest selection and default restoration use models, while lock labels use previewModels.
  let visible = models;
  if (audience === 'guest') {
    const locked = new Set(previews.map(({ provider, id }) => `${provider}/${id}`));
    visible = models.filter(model => (!model.hasNonTextOutput && pilotFreeModels.has(model.value)) || locked.has(model.value));
    if (visible.length && !visible.some(model => model.isDefault)) {
      const fallback = visible.find(model => pilotFreeModels.has(model.value)) ?? visible[0];
      visible = visible.map(model => model === fallback ? { ...model, isDefault: true } : model);
    }
  }
  const directory = cloudRuntimeDirectory(visible, publicOrigin, audience);
  const agent = directory.runtimes[0]?.agents[0];
  if (agent && previews.length) agent.previewModels = previews;
  return directory;
}

/**
 * The cloud deployment offers exactly one runtime, Pilot, with one Agent whose models are the cloud models.
 * Local machines, bridges and user-configured services are not listed (their code stays for local builds).
 * `models === null` means the list could not be obtained; Pilot is then reported offline.
 */
export function cloudRuntimeDirectory(
  models: CloudModel[] | null,
  publicOrigin: string,
  audience?: 'guest' | 'signed-in',
): AgentRuntimeDirectory {
  const emptyModelGrant = audience === 'signed-in' && models?.length === 0;
  const online = emptyModelGrant || Boolean(models?.length);
  return {
    deploymentMode: 'cloud',
    publicOrigin,
    localDirectAvailable: false,
    runtimes: [{
      id: PILOT_RUNTIME_ID,
      kind: 'remote-service',
      name: 'Cloud',
      status: online ? 'online' : 'offline',
      ...(emptyModelGrant ? { emptyModelGrant: true as const } : {}),
      ...(online ? {} : { error: 'Cloud models are temporarily unavailable' }),
      agents: [{
        id: PILOT_AGENT_ID,
        label: 'Cloud',
        bin: PILOT_AGENT_ID,
        icon: 'cloud',
        website: '',
        installed: true,
        auth: 'signed-in',
        models: (models ?? []).map(model => ({
          id: model.value,
          label: model.label,
          source: 'cli' as const,
          ...(model.isDefault ? { default: true } : {}),
        })),
      }],
      runnableAgentIds: models?.length ? [PILOT_AGENT_ID] : [],
    }],
    tokens: [],
    defaultRuntimeId: PILOT_RUNTIME_ID,
  };
}

/** Splits a stored `<provider>/<id>` value. The provider never contains `/`; the model id may. */
export function splitModelValue(value: string): { provider: string; id: string } | null {
  const slash = value.indexOf('/');
  if (slash <= 0 || slash === value.length - 1) return null;
  const provider = value.slice(0, slash);
  const id = value.slice(slash + 1);
  if (!PROVIDER_ID.test(provider) || id.length > MAX_MODEL_ID) return null;
  return { provider, id };
}

const INTERNAL_TEST_MODEL_ID_RE = /^(?:e2e[-_]|aimd[-_]mock[-_]probe(?:$|[-_])|mock[-_]probe(?:$|[-_])|internal[-_]test(?:$|[-_]))/i;
const INTERNAL_TEST_MODEL_PROVIDER_RE = /^(?:e2e|mock[-_]?probe|internal[-_]?test)$/i;

/** Excludes internal E2E / probe / mock models from user-facing cloud model catalogs (OPEND-8321). */
export function isInternalTestCloudModel(provider: string, id: string): boolean {
  const leaf = id.includes('/') ? id.slice(id.lastIndexOf('/') + 1) : id;
  return (
    INTERNAL_TEST_MODEL_PROVIDER_RE.test(provider)
    || INTERNAL_TEST_MODEL_ID_RE.test(id)
    || INTERNAL_TEST_MODEL_ID_RE.test(leaf)
  );
}

/** Keeps well-formed entries, drops duplicates and marks exactly one default (the first item if Pilot marks none). */
export function normalizeModelList(raw: unknown): CloudModel[] {
  if (!Array.isArray(raw)) return [];
  const models: CloudModel[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const provider = typeof entry.provider === 'string' ? entry.provider.trim() : '';
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!PROVIDER_ID.test(provider) || !id || id.length > MAX_MODEL_ID || /[\u0000-\u001f]/.test(id)) continue;
    if (isInternalTestCloudModel(provider, id)) continue;
    const value = `${provider}/${id}`;
    if (seen.has(value)) continue;
    seen.add(value);
    const label = typeof entry.label === 'string' ? entry.label.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL) : '';
    const hasNonTextOutput = Array.isArray(entry.outputModalities) && entry.outputModalities.some(mode => mode !== 'text');
    models.push({
      value, provider, id, label: label || id, isDefault: entry.default === true,
      ...(hasNonTextOutput ? { hasNonTextOutput: true } : {}),
    });
    if (models.length >= MAX_MODELS) break;
  }
  const firstDefault = models.findIndex(model => model.isDefault);
  models.forEach((model, index) => { model.isDefault = index === (firstDefault === -1 ? 0 : firstDefault); });
  return models;
}

/**
 * Creates a reader that asks Pilot on every call and keeps only the last successful result, returned
 * when Pilot fails or is slower than `timeoutMs`. Returns null when there is neither.
 */
export function createCloudModelReader(
  source: ModelListSource = pilotModelSource,
  timeoutMs = DEFAULT_MODEL_LIST_TIMEOUT_MS,
): () => Promise<CloudModel[] | null> {
  let lastResult: CloudModel[] | null = null;
  return async () => {
    try {
      lastResult = normalizeModelList((await source(AbortSignal.timeout(timeoutMs)))?.models);
    } catch (error) {
      console.warn('[cloud-models] Pilot model list unavailable; using the last result:', error instanceof Error ? error.message : error);
    }
    return lastResult;
  };
}

/** The process-wide reader used when Pilot authenticates via a static ticket (dev fallback without AMR auth). */
export const listCloudModels = createCloudModelReader();

/**
 * Fetches Pilot's global model catalog (`GET /v1/models`) without sending any Authorization header or
 * static `PILOT_TICKET`. Pilot serves the same global catalog to all internal callers, so directory reads
 * do not need a per-user AMR grant. Each address gets its own timeout so a hung replica fails over to
 * subsequent healthy replicas; only caller cancellation stops failover immediately.
 */
export async function publicPilotModelSource(
  callerSignal: AbortSignal,
  env: NodeJS.ProcessEnv = process.env,
  perAddressTimeoutMs = DEFAULT_MODEL_LIST_TIMEOUT_MS,
): Promise<{ models: unknown }> {
  const addresses = pilotAddresses(env);
  if (!addresses.length) {
    throw new PublicModelFetchError('Pilot is not configured (set PILOT_URLS)', false);
  }
  let lastError: Error | undefined;
  for (const address of addresses) {
    if (callerSignal.aborted) {
      throw callerSignal.reason instanceof Error ? callerSignal.reason : new Error(String(callerSignal.reason ?? 'Aborted'));
    }
    const base = address.replace(/\/+$/, '');
    const addressSignal = AbortSignal.any([callerSignal, AbortSignal.timeout(perAddressTimeoutMs)]);
    try {
      const response = await fetch(`${base}/v1/models`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: addressSignal,
      });
      if (!response.ok) {
        recordPilotRequest('list_models', 'error');
        const authRejected = response.status === 401 || response.status === 403;
        lastError = new PublicModelFetchError(
          `Pilot /v1/models returned HTTP ${response.status}`,
          !authRejected && response.status >= 500,
        );
        continue;
      }
      const payload = (await response.json()) as { models?: unknown };
      recordPilotRequest('list_models', 'ok');
      return { models: payload?.models };
    } catch (error) {
      if (callerSignal.aborted) {
        recordPilotRequest('list_models', 'error');
        throw error instanceof Error ? error : new Error(String(error));
      }
      recordPilotRequest('list_models', 'error');
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }
  throw lastError ?? new PublicModelFetchError('Pilot /v1/models failed', true);
}

/**
 * Reads Pilot's global unauthenticated `/v1/models` catalog with per-address failover, cold-start retry,
 * and last-good cache fallback. Returns null only when Pilot has not answered yet and no cached catalog exists.
 */
export async function listPublicCloudModels(options: {
  source?: ModelListSource;
  timeoutMs?: number;
  retryOnColdStart?: boolean;
  freshOnly?: boolean;
  env?: NodeJS.ProcessEnv;
} = {}): Promise<CloudModel[] | null> {
  const env = options.env ?? process.env;
  const addresses = pilotAddresses(env);
  const timeoutMs = options.timeoutMs ?? DEFAULT_MODEL_LIST_TIMEOUT_MS;
  const retryOnColdStart = options.retryOnColdStart ?? true;

  if (!options.source && !addresses.length) {
    return null;
  }

  const perAddressTimeoutMs = Math.max(1, Math.floor(timeoutMs / Math.max(1, addresses.length)));
  const source: ModelListSource = options.source ?? (signal => publicPilotModelSource(signal, env, perAddressTimeoutMs));

  const key = options.source ? '__custom__' : catalogCacheKey(env);
  const readCache = () => (cachedPublicCatalog && cachedPublicCatalog.key === key ? cachedPublicCatalog.models : null);

  const attempt = async () => {
    // Allow each replica its own timeout slice inside `publicPilotModelSource` without aborting healthy failover.
    const overallBudgetMs = options.source ? timeoutMs : perAddressTimeoutMs * Math.max(1, addresses.length) + 250;
    const response = await source(AbortSignal.timeout(overallBudgetMs));
    const normalized = normalizeModelList(response?.models);
    if (key) {
      cachedPublicCatalog = { key, models: normalized, fetchedAt: Date.now() };
    }
    return normalized;
  };

  try {
    return await attempt();
  } catch (error) {
    const retryable = !(error instanceof PublicModelFetchError) || error.retryable;
    if (retryOnColdStart && retryable && !readCache()) {
      try {
        return await attempt();
      } catch (retryError) {
        console.warn('[cloud-models] Public Pilot model list unavailable after retry; using cached result:', retryError instanceof Error ? retryError.message : retryError);
        return options.freshOnly ? null : readCache();
      }
    }
    console.warn('[cloud-models] Public Pilot model list unavailable; using cached result:', error instanceof Error ? error.message : error);
    return options.freshOnly ? null : readCache();
  }
}

/** Best-effort startup warmup so the first user or guest page load hits a populated fallback cache. */
export async function warmCloudModels(env: NodeJS.ProcessEnv = process.env): Promise<CloudModel[] | null> {
  if (!pilotAddresses(env).length) return null;
  return listPublicCloudModels({ env, retryOnColdStart: false });
}

// Scoped reads return per-user entitled models from Pilot and must never share a cache across AMR identities.
export async function listGrantedCloudModels(client: PilotClient, signal?: AbortSignal): Promise<CloudModel[]> {
  const deadline = AbortSignal.timeout(DEFAULT_MODEL_LIST_TIMEOUT_MS);
  try {
    const response = await observePilotRequest('list_models', () =>
      client.listModels(signal ? AbortSignal.any([signal, deadline]) : deadline),
    );
    const models = normalizeModelList(response.models);
    if (!Array.isArray(response.models) || (response.models.length > 0 && models.length === 0)) {
      throw new Error('Invalid Pilot model catalog');
    }
    return models;
  } catch {
    throw new CloudTurnError(503, 'CLOUD_MODELS_UNAVAILABLE', 'Cloud models are temporarily unavailable. Try again in a moment.');
  }
}

/**
 * Whether a cloud model takes images, by the `inputModalities` Pilot lists for it (SDK 0.3.0). A model that does
 * not list them takes text only.
 */
export async function cloudModelAcceptsImages(client: Pick<PilotClient, 'listModels'>, value: string, signal?: AbortSignal): Promise<boolean> {
  const model = splitModelValue(value);
  if (!model) return false;
  const deadline = AbortSignal.timeout(DEFAULT_MODEL_LIST_TIMEOUT_MS);
  const { models } = await observePilotRequest('list_models', () =>
    client.listModels(signal ? AbortSignal.any([signal, deadline]) : deadline),
  );
  return models.some(item => item.provider === model.provider && item.id === model.id && Boolean(item.inputModalities?.includes('image')));
}

async function pilotModelSource(signal: AbortSignal): Promise<{ models: unknown }> {
  const client = pilotClient();
  if (!client) throw new Error('Pilot is not configured (set PILOT_URLS)');
  return observePilotRequest('list_models', () => client.listModels(signal));
}

/** A request the cloud rejects; `status` is the HTTP status the server returns. */
export class CloudTurnError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'CloudTurnError';
    this.status = status;
    this.code = code;
  }
}

export type CloudTurnChat = {
  runtimeId?: string;
  model?: string;
  threadId?: string;
  remote?: { session?: { modelProvider: string; modelId: string } };
};
export type CloudTurnInput = { runtimeId?: unknown; model?: unknown };

function requireTurnModels(models: CloudModel[] | null): CloudModel[] {
  if (!models) {
    throw new CloudTurnError(503, 'CLOUD_MODELS_UNAVAILABLE', 'Cloud models are temporarily unavailable. Try again in a moment.');
  }
  if (!models.length) {
    throw new CloudTurnError(400, 'MODEL_UNAVAILABLE', 'No cloud models on your current plan.');
  }
  return models;
}

/**
 * Decides which cloud model a turn uses (OPEND-5964, OPEND-6402).
 *
 * - Only Pilot runs in the cloud. A request for this computer is moved to Pilot; a bridge machine or
 *   another service is refused with 403.
 * - Once the conversation has a Pilot session (`threadId`), an automatic request (`default` or omitted)
 *   keeps the conversation's model. When the target model differs from the session's recorded model (or
 *   another explicit model is requested), it is validated against the caller's cloud model list.
 * - Before a session exists, the requested model must be in the cloud model list; `default` becomes
 *   Pilot's default model, so the conversation records the model it actually uses.
 *
 * Returns the `<provider>/<id>` value to store on the conversation.
 */
export async function resolveCloudTurnModel(
  chat: CloudTurnChat,
  input: CloudTurnInput,
  pilotRuntimeId: string,
  loadModels: () => Promise<CloudModel[] | null> = listCloudModels,
): Promise<string> {
  const requestedRuntime = typeof input.runtimeId === 'string' && input.runtimeId.trim() ? input.runtimeId.trim() : chat.runtimeId;
  if (requestedRuntime && requestedRuntime !== pilotRuntimeId && requestedRuntime !== 'local') {
    throw new CloudTurnError(403, 'RUNTIME_NOT_AVAILABLE', 'Only cloud models are available here. Choose a cloud model.');
  }
  const requested = typeof input.model === 'string' ? input.model.trim() : '';
  const explicit = requested && requested !== 'default' ? requested : '';
  if (chat.threadId && chat.model) {
    const sessionModel = chat.remote?.session
      ? `${chat.remote.session.modelProvider}/${chat.remote.session.modelId}`
      : undefined;
    const target = explicit || chat.model;
    if (target === (sessionModel ?? chat.model)) {
      return target;
    }
    const models = requireTurnModels(await loadModels());
    const model = models.find(item => item.value === target);
    if (model) return model.value;
    throw new CloudTurnError(400, 'MODEL_UNAVAILABLE', 'This model is no longer available. Choose another model.');
  }
  const models = requireTurnModels(await loadModels());
  const wanted = requested || chat.model || 'default';
  const model = wanted === 'default' ? models.find(item => item.isDefault) : models.find(item => item.value === wanted);
  if (model) return model.value;
  throw new CloudTurnError(400, 'MODEL_UNAVAILABLE', 'This model is no longer available. Choose another model.');
}
