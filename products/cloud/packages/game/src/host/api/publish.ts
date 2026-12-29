import { webPublishRoutes, type WebPublishTargetKind } from '../../../../../shared/web-publish.ts';
import { normalizeWebPublicationRecord, normalizeWebPublishList, normalizeWebPublishStatus } from '../../../../../studio/src/components/webPublishStats.ts';
import type { webPublishClient as StudioClient } from '../../../../../studio/src/components/webPublishClient.ts';
import { getGameHost } from '../binding.ts';

export function supportsHostedWebPublish(kind: WebPublishTargetKind) {
  return kind === 'game' || kind === 'motion' || kind === 'design';
}

export class WebPublishApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'WebPublishApiError';
    this.code = code;
    this.status = status;
  }
}

export function webPublishErrorKind(error: unknown) {
  if (error instanceof WebPublishApiError) {
    if (error.status === 401 || error.code === 'AUTH_REQUIRED') return 'auth_required';
    if (error.status === 409) return 'conflict';
  }
  return 'other';
}

async function request<T>(url: string, method: 'GET' | 'POST' | 'DELETE', payload?: unknown): Promise<T> {
  const response = await getGameHost().api.request(url, payload === undefined ? { method } : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }).catch(error => {
    if (error?.name === 'AbortError') throw error;
    throw new WebPublishApiError('NETWORK_ERROR', 'Could not reach the cloud service. Check your connection and try again.', 0);
  });
  if (response.ok) return response.json();
  const data = await response.json().catch(error => {
    if (error?.name === 'AbortError') throw error;
    throw new WebPublishApiError('REQUEST_FAILED', `Request failed (${response.status})`, response.status);
  });
  throw new WebPublishApiError(data?.error?.code ?? data?.code ?? 'REQUEST_FAILED',
    data?.error?.message ?? (typeof data?.error === 'string' ? data.error : `Request failed (${response.status})`), response.status);
}

type Client = typeof StudioClient;
export const webPublishClient: Client = {
  async list() {
    return normalizeWebPublishList(await request(webPublishRoutes.list, 'GET'));
  },
  async getStatus(kind, id, options) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(options ?? {})) {
      if (value) query.set(key, value === true ? '1' : value);
    }
    const base = webPublishRoutes.target(kind, id);
    return normalizeWebPublishStatus(await request(base + (query.size ? '?' + query : ''), 'GET'));
  },
  async publish(kind, id, payload = {}) {
    const result = await request<Awaited<ReturnType<Client['publish']>>>(webPublishRoutes.target(kind, id), 'POST', payload);
    return { ...result, publication: normalizeWebPublicationRecord(result.publication), deployment: normalizeWebPublicationRecord(result.deployment) };
  },
  async unpublish(kind, id, payload = {}) {
    const result = await request<Awaited<ReturnType<Client['unpublish']>>>(webPublishRoutes.target(kind, id), 'DELETE', payload);
    return { ...result, publication: normalizeWebPublicationRecord(result.publication), deployment: normalizeWebPublicationRecord(result.deployment) };
  },
};
