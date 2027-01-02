// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import { workflowAppsApiPath } from '../../../shared/workflow-apps';
import { bindChatAccount } from '../motion/chatOwner';
import { readDramaPhoto } from './uploadDramaReference';
import { uploadLibraryAsset } from '../motion/assetClient';
import { gatewayRequest } from '../motion/gatewayClient';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { stageDramaProductPhoto } from './workflowAppsClient';

vi.mock('../motion/gatewayClient', () => ({ gatewayRequest: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(gatewayRequest).mockReset();
  bindChatAccount(null);
  setCachedCloudDisklessMode(null);
});

const photo = new File(['media'], '包装.png', { type: 'image/png' });
const stage = workflowAppsApiPath('/drama-ad/product-photo');

function cloud(directSuccess: boolean) {
  setCachedCloudDisklessMode(true);
  vi.stubGlobal('XMLHttpRequest', undefined);
  const asset = { id: 'asset', modality: 'image', currentVersionId: 'v2', versions: [{ id: 'v2', mimeType: photo.type, bytes: photo.size }] };
  vi.mocked(gatewayRequest).mockResolvedValue({ asset });
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (url === apiUrl('assets/uploads/tickets')) return Response.json({ uploadId: 'direct', uploadUrl: 'https://storage.local/file' });
    if (url === 'https://storage.local/file' && directSuccess) return new Response(null, { status: 200 });
    if (url === apiUrl('assets/uploads/direct') && init.method === 'DELETE') return Response.json({ aborted: true });
    if (url === stage) return Response.json({ uploadId: 'staged', requestId: 'replacement' }, { status: 201 });
    if (url === apiUrl('assets/uploads/staged/confirm')) {
      return Response.json({ state: 'committed', result: { assetId: asset.id, versionId: asset.currentVersionId } });
    }
    throw new TypeError('network error');
  });
  vi.stubGlobal('fetch', fetcher);
  return (path: string) => fetcher.mock.calls.filter(([url]) => url === path).map(([, init]) => init);
}

it('stages only after a failed direct transfer and commits the replacement through the library', async () => {
  const calls = cloud(false);
  const asset = await uploadLibraryAsset(photo, { stageFallback: stageDramaProductPhoto });
  expect(asset.currentVersionId).toBe('v2');
  expect(calls(apiUrl('assets/uploads/direct'))[0].method).toBe('DELETE');
  expect(calls(apiUrl('assets/uploads/direct/confirm'))).toHaveLength(0);
  expect(calls(stage)).toHaveLength(1);
  const request = calls(stage)[0];
  expect(request.body).toBe(photo);
  expect(new Headers(request.headers).get('X-File-Name')).toBe(encodeURIComponent(photo.name));
  expect(new Headers(request.headers).get('Content-Type')).toBe('image/png');
  const confirms = calls(apiUrl('assets/uploads/staged/confirm'));
  expect(confirms).toHaveLength(1);
  expect(JSON.parse(String(confirms[0].body))).toEqual({ name: photo.name, requestId: 'replacement' });
});

it('keeps the upload owner on fallback staging and confirmation', async () => {
  const calls = cloud(false);
  const bind = (userId: string) => bindChatAccount({
    state: 'signed-in', userId, activeWorkspace: { id: 'team' },
  } as Parameters<typeof bindChatAccount>[0]);
  bind('first');
  const upload = readDramaPhoto(photo, new AbortController().signal);
  bind('second');
  await expect(upload).resolves.toMatchObject({ status: 'ready' });
  for (const path of [apiUrl('assets/uploads/tickets'), stage, apiUrl('assets/uploads/staged/confirm')]) {
    const headers = new Headers(calls(path)[0].headers);
    expect(headers.get('x-studio-draft-user-id')).toBe('first');
    expect(headers.get('x-studio-draft-workspace-id')).toBe('team');
  }
});

it('does not repeat an upload when confirmation of the original ticket is uncertain', async () => {
  const calls = cloud(true);
  await expect(uploadLibraryAsset(photo, { stageFallback: stageDramaProductPhoto })).rejects.toMatchObject({ outcome: 'unknown' });
  expect(calls(stage)).toHaveLength(0);
});
