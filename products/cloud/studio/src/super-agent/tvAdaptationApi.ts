import { OPENTV_API_PREFIX, OPENTV_WORKSPACE_HEADER } from '../../../packages/opentv-contracts';
import { uploadCloudBlob } from '../../../packages/opentv-shared/cloud-upload';
import { apiPath } from '../../../shared/public-base';
import { gameFetch } from '../gameHostBoundary/api';

export async function readAdaptationResource(path: string, workspaceId: string, signal: AbortSignal): Promise<unknown> {
  const response = await gameFetch(apiPath(OPENTV_API_PREFIX + '/' + path), {
    method: 'GET', credentials: 'include', signal, cache: 'no-store', headers: { [OPENTV_WORKSPACE_HEADER]: workspaceId },
  });
  if (!response.ok) throw new Error('Adaptation read failed');
  return response.json();
}

export async function uploadAdaptationSource(file: File, workspaceId: string, signal: AbortSignal) {
  const result = await uploadCloudBlob(async (path, init) => {
    const response = await gameFetch(apiPath(OPENTV_API_PREFIX + path), {
      ...init, credentials: 'include', redirect: 'error',
      headers: { 'content-type': 'application/json', [OPENTV_WORKSPACE_HEADER]: workspaceId },
    });
    if (!response.ok) throw new Error('TV upload failed');
    return response.json();
  }, async (url, body, signal) => {
    if (new URL(url).protocol !== 'https:') throw new Error('Invalid upload URL');
    const response = await gameFetch(url, {
      method: 'PUT', body, signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    });
    const etag = response.headers.get('etag');
    if (!response.ok || !etag) throw new Error('TV upload failed');
    return etag;
  }, signal, file);
  signal.throwIfAborted();
  if (!/^[a-f0-9]{64}$/.test(result.blobSha256)) throw new Error('Invalid TV upload');
  return result.blobSha256;
}
