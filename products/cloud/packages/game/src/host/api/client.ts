import { assetRequestContext, type AssetGenerationWorkbench } from '../../../../../shared/asset-request-context.ts';
import { accountGatewayRequest, reportAuthFailure } from '../../../../../studio/src/gameHostBoundary/account.ts';
import { DEFAULT_READ_TIMEOUT_MS, retryOnTimeout, runWithRequestTimeout } from '../../../../../studio/src/motion/requestTimeout.ts';
import { chatHeaders, generationSubmission, type ChatSubmission } from '../../../../../shared/chat-submission.ts';
import type { GatewayStatus, Model } from '../../../../../shared/gateway.ts';
import { assetUseTool } from '../../../../../shared/asset-tools.ts';
import type { AssetListArgs, AssetListResult } from '../../../../../studio/src/motion/assetCache.ts';
import { getGameHost } from '../binding.ts';
import { mediaModels, shellCatalog } from './models.ts';
import { apiUrl } from './paths.ts';

type Options = { signal?: AbortSignal; timeoutMs?: number; suppressAuthRecovery?: boolean; submission?: ChatSubmission };

async function json<T>(endpoint: string, init: RequestInit, suppressAuthRecovery?: boolean): Promise<T> {
  const { api, storage, signal } = getGameHost();
  const generation = storage.generation();
  const response = await api.request(endpoint, init);
  const data = await response.json().catch(error => {
    if (error?.name === 'AbortError') throw error;
    return {};
  });
  signal.throwIfAborted();
  if (storage.generation() !== generation) throw new DOMException('Game account changed', 'AbortError');
  if (response.ok) return data as T;

  const { status } = response;
  const code = data?.code ?? data?.error?.code;
  const message = typeof data?.error === 'string' ? data.error : data?.error?.message ?? data?.message;
  const error = Object.assign(new Error(message || `Game request failed (${status})`), {
    status,
    code: typeof code === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(code) ? code : undefined,
    errorCode: data?.errorCode,
    sessionExpired: data?.sessionExpired,
    applied: data?.applied,
    details: data?.currentTitle ? { ...data.details, currentTitle: data.currentTitle } : data?.details,
  });
  if (!suppressAuthRecovery && (status === 401 || status === 403)) {
    try {
      await reportAuthFailure({ status, code: error.code });
    } catch (cause) {
      error.cause = cause;
    }
  }
  throw error;
}

export async function motionApi<T>(path: string, init: RequestInit & Pick<Options, 'suppressAuthRecovery'> = {}, projectId?: string) {
  const { suppressAuthRecovery, ...options } = init;
  const query = projectId ? (path.includes('?') ? '&' : '?') + 'projectId=' + encodeURIComponent(projectId) : '';
  const request = json<T>(apiUrl(path) + query, options, suppressAuthRecovery);
  if (!/^\/games\/[^/?]+\/preview-url(?:\?|$)/.test(path)) return request;
  // Fetch in parallel, but don't let the catalog validate a signed URL before its origin is known.
  const [preview] = await Promise.all([request, getGameHost().config.ready()]);
  return preview;
}

export async function gatewayRequest<T>(path: string, method = 'GET', body?: unknown, options: Options = {}): Promise<T> {
  options.signal?.throwIfAborted();
  const relative = path.replace(/^\//, '');
  if (relative === 'account/summary' || /^settings\/account(?:[/?]|$)/.test(relative)) {
    return await accountGatewayRequest(relative, method, body) as T;
  }
  const owner = await chatHeaders(options.submission);
  const timeout = options.timeoutMs ?? (/^(GET|HEAD)$/i.test(method) ? DEFAULT_READ_TIMEOUT_MS : 0);
  return runWithRequestTimeout(signal => json<T>(apiUrl(path), {
    method, signal,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json', ...owner }, body: JSON.stringify(body) }),
  }, options.suppressAuthRecovery), timeout, options.signal);
}

export async function loadGateway({ refresh = false } = {}) {
  const query = refresh ? '?refresh=true' : '';
  const { account, signal, models: directory } = getGameHost();
  const controller = new AbortController();
  const off = account.subscribe(() => controller.abort());
  const scope = AbortSignal.any([signal, controller.signal]);
  const read = <T>(path: string) => retryOnTimeout(() => gatewayRequest<T>(path, 'GET', undefined, { signal: scope }), { signal: scope });
  try {
    const [summary, status, catalog] = await Promise.all([
      shellCatalog(directory, refresh),
      read<GatewayStatus>('models/status' + query),
      read<{ models?: Model[]; mode?: string }>('models/catalog' + query),
    ]);
    const models = catalog.models ?? [];
    if (!catalog.models) {
      let offset: number | null = 0;
      do {
        const page: { models?: Model[]; nextOffset?: number } = await read(`models?offset=${offset}&limit=100${refresh ? '&refresh=true' : ''}`);
        models.push(...(page.models ?? []));
        offset = typeof page.nextOffset === 'number' && page.nextOffset > offset ? page.nextOffset : null;
      } while (offset !== null && models.length < 5000);
    }
    scope.throwIfAborted();
    return { status: { ...status, providers: status.providers ?? [], routes: status.routes ?? {} }, models: mediaModels(models, summary), mode: catalog.mode };
  } finally {
    off();
  }
}

export function assetRequest<T>(
  { [generationSubmission]: submission, ...args }: Record<string, unknown> & { [generationSubmission]?: ChatSubmission },
  workbench?: AssetGenerationWorkbench,
) {
  return gatewayRequest<T>('phase1/call', 'POST', {
    name: assetUseTool.name, arguments: args, channel: 'gui', ...assetRequestContext(args, workbench),
  }, { submission, suppressAuthRecovery: ['list', 'get', 'jobs'].includes(String(args.action)) });
}

export function listAssetsCached(args: AssetListArgs) {
  return assetRequest<AssetListResult>({ action: 'list', ...args });
}

export async function uploadLibraryAsset(): Promise<never> {
  // Cloud chat uploads use the Super Agent endpoint. The local library upload
  // protocol cannot be sent to the gateway without a cloud upload ticket.
  throw new Error('Local library upload is unavailable in mounted Game');
}
