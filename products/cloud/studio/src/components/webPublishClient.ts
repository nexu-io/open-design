import {
  webPublishRoutes,
  type WebPublicationRecord,
  type WebPublishListResponse,
  type WebPublishMode,
  type WebPublishStatusResponse,
  type WebPublishTargetKind,
} from '../../../shared/web-publish';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { normalizeWebPublicationRecord, normalizeWebPublishList, normalizeWebPublishStatus } from './webPublishStats';

export function supportsHostedWebPublish(targetKind: WebPublishTargetKind): boolean {
  return targetKind === 'game' || targetKind === 'motion' || targetKind === 'design';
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

export type WebPublishErrorKind = 'auth_required' | 'conflict' | 'other';

export function webPublishErrorKind(error: unknown): WebPublishErrorKind {
  if (error instanceof WebPublishApiError) {
    if (error.status === 401 || error.code === 'AUTH_REQUIRED') return 'auth_required';
    if (error.status === 409) return 'conflict';
  }
  return 'other';
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new WebPublishApiError(
      'NETWORK_ERROR',
      getCachedCloudDisklessMode() === true
        ? 'Could not reach the cloud service. Check your connection and try again.'
        : 'Could not reach the local OpenMotion service. Make sure the server is running and refresh the page.',
      0,
    );
  }
  if (!res.ok) {
    let code = 'REQUEST_FAILED';
    let message = `Request failed (${res.status})`;
    try {
      const payload = await res.json();
      if (payload?.error?.code) code = String(payload.error.code);
      else if (payload?.code) code = String(payload.code);
      if (payload?.error?.message) message = String(payload.error.message);
      else if (typeof payload?.error === 'string') message = payload.error;
    } catch {
      // Non-JSON error response
    }
    throw new WebPublishApiError(code, message, res.status);
  }
  return res.json() as Promise<T>;
}

function normalizePublicationPair<T extends { publication: WebPublicationRecord; deployment: WebPublicationRecord }>(res: T): T {
  if (!res || typeof res !== 'object') return res;
  return {
    ...res,
    publication: normalizeWebPublicationRecord(res.publication),
    deployment: normalizeWebPublicationRecord(res.deployment),
  };
}

export const webPublishClient = {
  // Every response is normalized on the way in: the gateway relays cached records as stored on disk.
  list: () => requestJson<WebPublishListResponse>(webPublishRoutes.list).then(normalizeWebPublishList),

  getStatus: (
    targetKind: WebPublishTargetKind,
    targetId: string,
    options?: { filePath?: string; refresh?: boolean; sourcePath?: string; embedUrl?: string; title?: string; revision?: string },
  ) => {
    const query = new URLSearchParams();
    if (options?.filePath) query.set('filePath', options.filePath);
    if (options?.refresh) query.set('refresh', '1');
    if (options?.sourcePath) query.set('sourcePath', options.sourcePath);
    if (options?.embedUrl) query.set('embedUrl', options.embedUrl);
    if (options?.title) query.set('title', options.title);
    if (options?.revision) query.set('revision', options.revision);
    const suffix = query.toString();
    const base = webPublishRoutes.target(targetKind, targetId);
    return requestJson<WebPublishStatusResponse>(suffix ? `${base}?${suffix}` : base).then(normalizeWebPublishStatus);
  },

  publish: (
    targetKind: WebPublishTargetKind,
    targetId: string,
    payload: {
      filePath?: string;
      workspaceId?: string;
      deployMode?: WebPublishMode;
      revision?: string;
      pinRevision?: boolean;
      name?: string;
      sourcePath?: string;
      embedUrl?: string;
    } = {},
  ) =>
    requestJson<{
      publication: WebPublicationRecord;
      deployment: WebPublicationRecord;
      url: string | null;
      updated: boolean;
    }>(webPublishRoutes.target(targetKind, targetId), {
      method: 'POST',
      body: JSON.stringify(payload),
    }).then(normalizePublicationPair),

  unpublish: (
    targetKind: WebPublishTargetKind,
    targetId: string,
    payload: { filePath?: string; sourcePath?: string; embedUrl?: string } = {},
  ) =>
    requestJson<{
      publication: WebPublicationRecord;
      deployment: WebPublicationRecord;
    }>(webPublishRoutes.target(targetKind, targetId), {
      method: 'DELETE',
      body: JSON.stringify(payload),
    }).then(normalizePublicationPair),
};
