import { bindSummaryChange } from './privateSession';
import { chatHeaders, type ChatSubmission } from '../../../shared/chat-submission';
import { trackingContextForRequest } from '../utils/trackingContextFetch';
import { isVerifyingPrivateOwner, getPrivateCacheEpoch, subscribePrivateCacheInvalidation } from './swrCache';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { apiUrl } from '../../../shared/api-paths';
import { classifyAuthHttpError, notifyAuthRecovery } from './authRecoveryStore';
import type { CapabilityDefinition } from '../../../shared/capability-registry';
import type { GatewayStatus, Model, GenerationJob, GenerateInput } from '../../../shared/gateway';
import { isClientCacheEnabled } from '../utils/clientCacheMode';
import { DEFAULT_READ_TIMEOUT_MS, retryOnTimeout, runWithRequestTimeout } from './requestTimeout';
import {
  clearGatewayCacheState,
  getFreshCachedGateway,
  getGatewayCacheGeneration,
  getGatewayAuthScope,
  peekCachedGateway,
  saveCachedGateway,
  type LoadedGateway,
} from './gatewayCache';
export type { GatewayStatus, Model, GenerationJob, GenerateInput, Modality, GeneratedAsset } from '../../../shared/gateway';
export { peekCachedGateway, type LoadedGateway } from './gatewayCache';

export type CloudApiError = Error & {
  status?: number;
  code?: string;
  errorCode?: string;
  details?: Record<string, unknown>;
  applied?: boolean;
};

let inflightModels: Promise<Model[]> | null = null;
let inflightGateway: Promise<LoadedGateway> | null = null;
let inflightGatewayScope: ReturnType<typeof getGatewayAuthScope>;
let inflightGatewayRefresh = false;
let lastCatalogVersion: string | undefined;
let lastModelsRefreshing = false;

export function invalidateGatewayCache(): void {
  clearGatewayCacheState();
  inflightModels = null;
  inflightGateway = null;
}

/** Warms the gateway catalog cache in the background when missing or expired. */
export function prefetchGateway(): void {
  if (!isClientCacheEnabled()) return;
  if (getFreshCachedGateway({ prefetch: true })) return;
  void loadGateway().catch(() => {});
}

// Install the account boundary before any route prefill or session-storage restoration.
subscribePrivateCacheInvalidation(() => {
  inflightModels = null;
  inflightGateway = null;
});
if (typeof window !== 'undefined') {
  window.addEventListener('motion:gateway-changed', invalidateGatewayCache);
}

function assertGatewayAccount(epoch: number): void {
  if (epoch !== getPrivateCacheEpoch()) throw new DOMException('The active workspace changed.', 'AbortError');
}

export type GatewayRequestOptions = { submission?: ChatSubmission; rejectRedirects?: boolean; suppressAuthRecovery?: boolean; timeoutMs?: number; signal?: AbortSignal };

export async function gatewayRequest<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  options?: GatewayRequestOptions,
): Promise<T> {
  const upperMethod = method.toUpperCase();
  const isRead = upperMethod === 'GET' || upperMethod === 'HEAD';
  if (!isRead) invalidateGatewayCache();
  const endpoint = apiUrl(path);
  const trackingContext = trackingContextForRequest(endpoint);
  const odiTurn = upperMethod === 'POST' && /^personal-agent\/(?:turns|sessions\/[^/]+\/action)(?:\?|$)/.test(path);
  const submission = options?.submission;
  const headers = submission ? await chatHeaders(submission) : {};
  if ((odiTurn || submission) && isVerifyingPrivateOwner()) throw new DOMException('The active workspace changed.', 'AbortError');
  if (submission?.canDispatch?.(submission) === false) {
    throw Object.assign(new Error('The active workspace changed.'), { code: 'DRAFT_OWNER_MISMATCH' });
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (trackingContext) headers['X-Tracking-Context'] = trackingContext;
  const timeoutMs = options?.timeoutMs ?? (isRead ? DEFAULT_READ_TIMEOUT_MS : 0);
  const executeFetch = async (signal?: AbortSignal) => {
    const response = await fetch(endpoint, {
      method,
      headers: Object.keys(headers).length ? headers : undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
      ...(signal ? { signal } : {}),
      ...(options?.rejectRedirects && { redirect: 'error' }),
    });
    const catalogVersion = response.headers?.get?.('X-Gateway-Catalog-Version') ?? undefined;
    if (catalogVersion) {
      const changed = lastCatalogVersion !== undefined && catalogVersion !== lastCatalogVersion;
      lastCatalogVersion = catalogVersion;
      if (changed) {
        invalidateGatewayCache();
        if (typeof window !== 'undefined') window.dispatchEvent(new Event('motion:gateway-changed'));
      }
    }
    let data: Record<string, unknown> = {};
    try {
      data = (await response.json()) as Record<string, unknown>;
    } catch {
      // Non-JSON response body.
    }
    bindSummaryChange(response, data);
    return { response, data };
  };
  const { response, data } = timeoutMs > 0 || options?.signal
    ? await runWithRequestTimeout(executeFetch, timeoutMs, options?.signal)
    : await executeFetch();
  if (!response.ok) {
    const message = typeof data.error === 'string'
      ? data.error
      : data.error && typeof data.error === 'object' && typeof (data.error as { message?: unknown }).message === 'string'
        ? String((data.error as { message: string }).message)
        : `Model request failed (${response.status})`;
    const code = typeof data.code === 'string'
      ? data.code
      : data.error && typeof data.error === 'object' && typeof (data.error as { code?: unknown }).code === 'string'
        ? String((data.error as { code: string }).code)
        : undefined;
    const error = new Error(message) as CloudApiError;
    error.status = response.status;
    if (code && /^[a-z0-9_.-]{1,64}$/i.test(code)) error.code = code;
    if (typeof data.errorCode === 'string') error.errorCode = data.errorCode;
    if (data.details && typeof data.details === 'object' && !Array.isArray(data.details)) {
      error.details = data.details as Record<string, unknown>;
    }
    if (data.applied === false) error.applied = false;
    const authRecovery = classifyAuthHttpError(response.status, data, message);
    const isMutating = method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD';
    if (
      getCachedCloudDisklessMode() && authRecovery &&
      (authRecovery.kind === 'auth_unavailable' || (isMutating && !options?.suppressAuthRecovery))
    ) {
      notifyAuthRecovery(path.split('?')[0] === 'account/summary' ? { ...authRecovery, accountSummary: true } : authRecovery);
    }
    throw error;
  }
  return data as T;
}

export async function loadModels(options?: { refresh?: boolean }): Promise<Model[]> {
  const accountEpoch = getPrivateCacheEpoch();
  if (!options?.refresh && inflightModels) return inflightModels;
  const run = (async () => {
    const models: Model[] = [];
    let offset: number | null = 0;
    let refreshing = false;
    do {
      const query = new URLSearchParams({ offset: String(offset), limit: '100' });
      if (options?.refresh) query.set('refresh', 'true');
      const page: { models?: Model[]; nextOffset?: number | null; catalogRefreshing?: boolean } = await retryOnTimeout(
        () => {
          assertGatewayAccount(accountEpoch);
          return gatewayRequest(`models?${query.toString()}`);
        },
      );
      assertGatewayAccount(accountEpoch);
      if (page.catalogRefreshing) refreshing = true;
      if (Array.isArray(page.models)) models.push(...page.models);
      offset = typeof page.nextOffset === 'number' ? page.nextOffset : null;
    } while (offset !== null && models.length < 5000);
    lastModelsRefreshing = refreshing;
    return models;
  })();
  if (!options?.refresh) inflightModels = run;
  return run.finally(() => {
    if (inflightModels === run) inflightModels = null;
  });
}
function normalizeStatus(raw: Partial<GatewayStatus> | null | undefined): GatewayStatus {
  return {
    providers: Array.isArray(raw?.providers) ? raw.providers : [],
    agents: Array.isArray(raw?.agents) ? raw.agents : [],
    routes: raw?.routes && typeof raw.routes === 'object' ? raw.routes : {},
    capabilities: Array.isArray(raw?.capabilities) ? raw.capabilities : [],
    ...(typeof raw?.consoleUrl === 'string' && raw.consoleUrl ? { consoleUrl: raw.consoleUrl } : {}),
  };
}

export async function loadGateway(options?: { refresh?: boolean }): Promise<LoadedGateway> {
  const accountEpoch = getPrivateCacheEpoch();
  const cached = getFreshCachedGateway();
  if (cached && !options?.refresh) return cached;
  const scope = getGatewayAuthScope();
  if (inflightGateway && inflightGatewayScope === scope && (!options?.refresh || inflightGatewayRefresh)) return inflightGateway;
  if (options?.refresh) invalidateGatewayCache();
  const generation = getGatewayCacheGeneration();
  const cloud = getCachedCloudDisklessMode();
  const refreshQuery = options?.refresh ? '?refresh=true' : '';
  const statusRequest = () => gatewayRequest<GatewayStatus>('models/capabilities');
  // Cloud API exposes public `models/status` + `models/catalog`, not `models/capabilities`
  // or `capabilities?action=catalog` (which would 401/404 on cloud guests and signed-in users).
  const run = Promise.all([
    retryOnTimeout(() => {
      assertGatewayAccount(accountEpoch);
      return cloud ? gatewayRequest<GatewayStatus>('models/status' + refreshQuery) : statusRequest();
    }),
    cloud
      ? retryOnTimeout(() => {
          assertGatewayAccount(accountEpoch);
          return gatewayRequest<{ models?: Model[]; mode?: 'opendesign' | 'mock' }>('models/catalog' + refreshQuery);
        }).then(async catalog => {
          assertGatewayAccount(accountEpoch);
          return { models: catalog.models ?? await loadModels(), mode: catalog.mode };
        })
      : loadModels().then(models => ({ models, mode: undefined })),
    cloud
      ? Promise.resolve(undefined)
      : gatewayRequest<{ capabilities: CapabilityDefinition[] }>('capabilities?action=catalog')
          .then(res => (Array.isArray(res?.capabilities) ? res.capabilities : undefined))
          .catch(() => undefined),
  ]).then(
    ([status, catalog, capabilities]) => {
      assertGatewayAccount(accountEpoch);
      const result: LoadedGateway = { status: normalizeStatus(status), ...catalog, ...(capabilities ? { capabilities } : {}) };
      if (!cloud && lastModelsRefreshing) result.catalogRefreshing = true;
      else saveCachedGateway(result, generation, scope);
      return result;
    },
  );
  inflightGateway = run;
  inflightGatewayScope = scope;
  inflightGatewayRefresh = Boolean(options?.refresh);
  return run.finally(() => {
    if (inflightGateway === run) inflightGateway = null;
  });
}
/** Shared entry point for future property panels and other editor consumers. */
export async function generateAsset(input: GenerateInput) {
  const modelId = input.model?.trim();
  if (input.modality === 'video' && modelId) {
    const accountEpoch = getPrivateCacheEpoch();
    const references: readonly { role?: string }[] = input.referenceAsset ? [{}] : (input.library?.references ?? []);
    const hasFirstFrameInput = Boolean(input.referenceAsset)
      || references.some(ref => ref.role === 'first_frame' || ref.role === 'last_frame')
      || (references.length === 1 && !references[0]?.role);
    let model = getFreshCachedGateway({ prefetch: true })?.models.find(entry => entry.id === modelId);
    const defaultsPromise = import('./videoSubmissionDefaults');
    if (!model) {
      try {
        const loaded = await loadGateway();
        assertGatewayAccount(accountEpoch);
        const { hasCompleteExplicitVideoParameters } = await defaultsPromise;
        assertGatewayAccount(accountEpoch);
        model = loaded.models.find(entry => entry.id === modelId);
        if (!model && !hasCompleteExplicitVideoParameters(input.parameters, hasFirstFrameInput)) {
          throw new Error(`Model ${modelId} metadata is unavailable to resolve required video parameters.`);
        }
      } catch (error) {
        if ((error instanceof Error || error instanceof DOMException) && error.name === 'AbortError') throw error;
        assertGatewayAccount(accountEpoch);
        const { hasCompleteExplicitVideoParameters } = await defaultsPromise;
        assertGatewayAccount(accountEpoch);
        if (!hasCompleteExplicitVideoParameters(input.parameters, hasFirstFrameInput)) throw error;
      }
    }
    if (model) {
      const { resolveVideoSubmissionParameters } = await defaultsPromise;
      assertGatewayAccount(accountEpoch);
      const parameters = resolveVideoSubmissionParameters(model, input.parameters, references);
      return gatewayRequest<{ job: GenerationJob }>('models/generate', 'POST', { ...input, parameters });
    }
    assertGatewayAccount(accountEpoch);
  }
  return gatewayRequest<{ job: GenerationJob }>('models/generate', 'POST', input);
}
