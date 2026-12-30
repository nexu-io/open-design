// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import { MULTIPART_STORAGE_PREFIX, MULTIPART_THRESHOLD_BYTES, writeSavedMultipartSession } from '../hooks/cloudDirectUpload';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { studioApiFetch } from '../utils/studioApiFetch';
import { captureUploadOwner, uploadLibraryBatch } from './libraryUploadBatch';
import { installPrivateSession, readPrivateView } from './privateSession';
import { setPrivateSwrIdentity } from './swrCache';

it('does not mint a replacement ticket for an old file when its parts probe returns 404 after a switch', async () => {
  const parts = Promise.withResolvers<Response>();
  const tickets: string[] = [];
  let owner = 'a';
  const network = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/parts')) return parts.promise;
    if (path.endsWith('/tickets')) {
      tickets.push(JSON.parse(String(init?.body)).filename);
      return new Response(null, { status: 403 });
    }
    return Response.json({ authenticated: true, user: { id: owner }, activeWorkspaceId: 'one' },
      { headers: { 'X-Studio-Owner': owner } });
  });
  vi.stubGlobal('fetch', network);
  setCachedCloudDisklessMode(true);
  const dispose = installPrivateSession(account => {
    setPrivateSwrIdentity({ userId: account?.user?.id, workspaceId: 'one' });
  });
  try {
    await studioApiFetch(apiUrl('account/summary'));
    const file = new File([], 'private-a.mp4', { type: 'video/mp4' });
    Object.defineProperty(file, 'size', { value: MULTIPART_THRESHOLD_BYTES });
    writeSavedMultipartSession(`${MULTIPART_STORAGE_PREFIX}library:new:::${file.name}:${file.size}:${file.lastModified}`, {
      uploadId: 'old-upload', partSize: 8388608, totalParts: 7, expiresAt: new Date(Date.now() + 900000).toISOString(),
    });
    const current = captureUploadOwner({ current: true });
    const batch = uploadLibraryBatch([file], current, { image: false, onUploaded: vi.fn() });
    await vi.waitFor(() => expect(network.mock.calls[1]?.[0]).toMatch(/old-upload\/parts$/));
    owner = 'b';
    await studioApiFetch(apiUrl('account/summary'));
    expect(readPrivateView().owner).toBe('b');
    expect(current()).toBe(false);
    parts.resolve(new Response(null, { status: 404 }));
    await batch;
    expect(tickets).toEqual([]);
  } finally {
    dispose();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
  }
});

it('stops a cold batch when the first ticket belongs to a different owner than the first summary', async () => {
  const first = Promise.withResolvers<Response>();
  const tickets: string[] = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path.endsWith('/tickets')) {
      tickets.push(JSON.parse(String(init?.body)).filename);
      return tickets.length === 1 ? first.promise : new Response(null, { status: 403 });
    }
    return Response.json({ authenticated: true, user: { id: 'b' }, activeWorkspaceId: 'one' },
      { headers: { 'X-Studio-Owner': 'b' } });
  });
  setCachedCloudDisklessMode(true);
  const dispose = installPrivateSession(() => { setPrivateSwrIdentity({ userId: 'b', workspaceId: 'one' }); });
  try {
    const files = ['one.png', 'two.png'].map(name => new File(['image'], name, { type: 'image/png' }));
    const batch = uploadLibraryBatch(files, captureUploadOwner({ current: true }), { image: true, onUploaded: vi.fn() });
    await vi.waitFor(() => expect(tickets).toEqual(['one.png']));
    await studioApiFetch(apiUrl('account/summary'));
    first.resolve(Response.json({ uploadId: 'old' }, { headers: { 'X-Studio-Owner': 'a' } }));
    await batch;
    expect(tickets).toEqual(['one.png']);
  } finally {
    dispose();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
  }
});

it.each(['DRAFT_OWNER_MISMATCH', 'DRAFT_WORKSPACE_MISMATCH', 'studio_owner_changed'])(
  'stops the selection at the first refused ticket (%s)', async code => {
    const tickets: string[] = [];
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      if (path.endsWith('/tickets')) {
        tickets.push(JSON.parse(String(init?.body)).filename);
        const failure = code === 'studio_owner_changed' ? { errorCode: code } : { code };
        return Response.json(failure, { status: 409 });
      }
      return Response.json({ authenticated: true, user: { id: 'a' }, activeWorkspaceId: 'one' },
        { headers: { 'X-Studio-Owner': 'a' } });
    });
    setCachedCloudDisklessMode(true);
    const dispose = installPrivateSession(() => {});
    try {
      await studioApiFetch(apiUrl('account/summary'));
      const files = ['one.png', 'two.png'].map(name => new File(['image'], name, { type: 'image/png' }));
      await uploadLibraryBatch(files, captureUploadOwner(), { onUploaded: vi.fn() });
      expect(tickets).toEqual(['one.png']);
    } finally {
      dispose();
      setCachedCloudDisklessMode(null);
      vi.unstubAllGlobals();
    }
  },
);

it('does not move to the next file when a resumed upload is refused before a same-owner recheck', async () => {
  const requests: string[] = [];
  vi.stubGlobal('fetch', async (path: string) => {
    if (path.includes('/assets/uploads/')) {
      requests.push(path);
      return Response.json({ code: 'DRAFT_WORKSPACE_MISMATCH' }, { status: 409 });
    }
    return Response.json({ authenticated: true, user: { id: 'a' }, activeWorkspaceId: 'one' });
  });
  setCachedCloudDisklessMode(true);
  const dispose = installPrivateSession(() => {});
  try {
    await studioApiFetch(apiUrl('account/summary'));
    const file = new File([], 'resumed.mp4', { type: 'video/mp4' });
    Object.defineProperty(file, 'size', { value: MULTIPART_THRESHOLD_BYTES });
    writeSavedMultipartSession(`${MULTIPART_STORAGE_PREFIX}library:new:::${file.name}:${file.size}:${file.lastModified}`, {
      uploadId: 'resumed', partSize: 8388608, totalParts: 7, expiresAt: new Date(Date.now() + 900000).toISOString(),
    });
    await uploadLibraryBatch([file, new File(['image'], 'next.png')], captureUploadOwner(), { onUploaded: vi.fn() });
    expect(requests).toEqual([apiUrl('assets/uploads/resumed/parts')]);
  } finally {
    dispose();
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
  }
});
