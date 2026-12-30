// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assetRequest,
  deleteLibraryAsset,
  listAssetsCached,
  peekCachedAssetHistory,
  peekCachedAssetList,
  saveCachedAssetHistory,
  uploadLibraryAsset,
} from './assetClient';
import { generationSubmission } from './chatOwner';
import { findMediaStudio, findTechniqueStudio } from '../../../shared/studio-catalog';
import { studioDestination } from './studioDestinations';
import { requestStudioGeneration } from './studioAssetGeneration';
import { gatewayRequest } from './gatewayClient';
import { apiUrl } from '../../../shared/api-paths';
import { MAX_ASSET_BYTES } from '../../../shared/asset-limits';
import { MULTIPART_DEFAULT_PART_BYTES, MULTIPART_STORAGE_PREFIX, MULTIPART_THRESHOLD_BYTES, UPLOAD_COMMIT_MAX_WAIT_MS } from '../hooks/cloudDirectUpload';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { setClientCacheOverrideForTest } from '../utils/clientCacheMode';
import { beginPrivateOwnerVerification, dispatchPrivateAccountChanged, getPrivateStorageEpoch, setPrivateSwrIdentity } from './swrCache';

const uploadTicketsPath = '/motion-api/assets/uploads/tickets';

vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.mocked(gatewayRequest).mockReset();
  setCachedCloudDisklessMode(null);
  setClientCacheOverrideForTest(null);
  setPrivateSwrIdentity(null);
  window.localStorage.clear();
});
it.each([
  ['design', 'image'], ['cinema', 'video'], ['sound', 'audio'],
] as const)('tags only cloud %s generation matching %s', async (id, modality) => {
  const studio = { destination: studioDestination(findMediaStudio(id)!) };
  const args = { action: 'generate', modality, parameters: { mediaWorkbench: 'game' } };
  setCachedCloudDisklessMode(true);
  await requestStudioGeneration(studio, args);
  expect(vi.mocked(gatewayRequest).mock.calls[0][2]).toEqual({
    name: 'openmotion_assets_use', channel: 'gui', arguments: args, mediaWorkbench: id,
  });

  for (const other of ['image', 'video', 'audio', '3d']) {
    if (other !== modality) await requestStudioGeneration(studio, { ...args, modality: other });
  }
  for (const action of ['retry_save', 'resume', 'status', 'cancel']) await assetRequest({ action, modality }, id);
  await requestStudioGeneration(undefined, { ...args, mediaWorkbench: id });
  await requestStudioGeneration({ destination: studioDestination(findTechniqueStudio('game')!) }, args);
  setCachedCloudDisklessMode(false);
  await requestStudioGeneration(studio, args);
  for (const call of vi.mocked(gatewayRequest).mock.calls.slice(1)) {
    expect(call[2]).not.toHaveProperty('mediaWorkbench');
  }
});

it('keeps the click owner separate from workbench routing and tool arguments', async () => {
  const studio = { destination: studioDestination(findMediaStudio('design')!) };
  const submission = { binding: { owner: { user: 'first', workspace: 'team' } } };
  setCachedCloudDisklessMode(true);
  await requestStudioGeneration(studio, { action: 'generate', modality: 'image', [generationSubmission]: submission });
  expect(gatewayRequest).toHaveBeenCalledWith('phase1/call', 'POST', {
    name: 'openmotion_assets_use', channel: 'gui', arguments: { action: 'generate', modality: 'image' }, mediaWorkbench: 'design',
  }, { submission, rejectRedirects: true });
});

it('only tags explicit Game generation outside the tool arguments', async () => {
  const args = { action: 'generate', modality: 'image', parameters: { mediaWorkbench: 'design' } };
  await assetRequest(args, 'game');
  expect(vi.mocked(gatewayRequest).mock.calls[0][2]).toEqual({
    name: 'openmotion_assets_use', channel: 'gui', arguments: args, mediaWorkbench: 'game',
  });
  await assetRequest({ ...args, mediaWorkbench: 'game', parameters: { mediaWorkbench: 'game' } });
  await assetRequest({ action: 'generate', studio: 'design' });
  for (const action of ['status', 'retry_save', 'cancel', 'list']) await assetRequest({ action }, 'game');
  for (const call of vi.mocked(gatewayRequest).mock.calls.slice(1)) {
    expect(call[2]).not.toHaveProperty('mediaWorkbench');
  }
});

it('routes Game generation with the click owner kept outside the tool arguments', async () => {
  const submission = { binding: { owner: { user: 'first', workspace: 'team' } } };
  await assetRequest({ action: 'generate', [generationSubmission]: submission }, 'game');
  expect(gatewayRequest).toHaveBeenCalledWith('phase1/call', 'POST', {
    name: 'openmotion_assets_use', channel: 'gui', arguments: { action: 'generate' }, mediaWorkbench: 'game',
  }, { submission, rejectRedirects: true });
});

const file = () => new File(['media'], 'network error ENOENT.png', { type: 'image/png' });
it('rejects empty and oversized files before sending a request', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  await expect(uploadLibraryAsset(new File([], 'empty.png'))).rejects.toMatchObject({ outcome: 'rejected', reason: 'unreadable' });
  const oversized = file(); Object.defineProperty(oversized, 'size', { value: MAX_ASSET_BYTES + 1 });
  await expect(uploadLibraryAsset(oversized)).rejects.toMatchObject({ outcome: 'rejected', reason: 'size' });
  expect(fetcher).not.toHaveBeenCalled();
});
it('rejects SVG by extension or MIME type before sending a request', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  for (const file of [new File(['<svg/>'], 'logo.SVG'), new File(['<svg/>'], 'logo', { type: 'image/svg+xml' })]) {
    await expect(uploadLibraryAsset(file)).rejects.toMatchObject({ outcome: 'rejected', reason: 'unsupported' });
  }
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([
  [413, '', 'size'],
  [400, JSON.stringify({ error: 'This file is not readable image, video or audio media' }), 'unreadable'],
  [400, JSON.stringify({ error: 'This file is not readable image, video, audio or GLB 3D media' }), 'unreadable'],
  [400, JSON.stringify({ error: 'The media file could not be decoded' }), 'unreadable'],
  [400, JSON.stringify({ error: 'Unsupported media type' }), 'unsupported'],
  [400, JSON.stringify({ error: 'Generated media type does not match the request' }), 'unsupported'],
  [409, JSON.stringify({ error: 'Internal runtime detail', applied: false }), undefined],
])('recognizes explicit refusals without exposing diagnostics (%s / %s)', async (status, body, reason) => {
  const fetcher = vi.fn(async () => new Response(body, { status })); vi.stubGlobal('fetch', fetcher);
  await expect(uploadLibraryAsset(file())).rejects.toMatchObject({ outcome: 'rejected', reason, message: 'File was not uploaded.' });
  expect(fetcher).toHaveBeenCalledOnce();
});
it.each([
  [200, ''], [200, '{}'], [200, '{"asset":{"id":"a"}}'], [200, '{"asset":{"id":"a","currentVersionId":"v","versions":[]}}'],
  [502, '<html>proxy error</html>'], [400, '{"error":"Failed cleanup after saving /private/path"}'],
])('keeps an unconfirmed response uncertain (%s / %s)', async (status, body) => {
  const fetcher = vi.fn(async () => new Response(body, { status })); vi.stubGlobal('fetch', fetcher);
  await expect(uploadLibraryAsset(file())).rejects.toMatchObject({ outcome: 'unknown', reason: undefined });
  expect(fetcher).toHaveBeenCalledOnce();
});
it.each([new TypeError('Failed to fetch'), new DOMException('Timed out', 'AbortError')])('does not retry a transport error', async error => {
  const fetcher = vi.fn().mockRejectedValue(error); vi.stubGlobal('fetch', fetcher);
  await expect(uploadLibraryAsset(file())).rejects.toMatchObject({ outcome: 'unknown' });
  expect(fetcher).toHaveBeenCalledOnce();
});
it('returns confirmed assets and preserves the version destination and request identity', async () => {
  const asset = { id: 'asset', currentVersionId: 'version', versions: [{ id: 'version' }] };
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ asset })); vi.stubGlobal('fetch', fetcher);
  await expect(uploadLibraryAsset(file(), { assetId: 'asset', parentVersionId: 'parent' })).resolves.toEqual(asset);
  const url = new URL(String(fetcher.mock.calls[0][0]), 'http://localhost');
  expect(url.searchParams.get('assetId')).toBe('asset');
  expect(url.searchParams.get('parentVersionId')).toBe('parent');
  expect(url.searchParams.get('requestId')).toMatch(/^[\w-]+$/);
  expect(fetcher).toHaveBeenCalledOnce();
});

describe('cloud library upload', () => {
  const asset = { id: 'asset-1', modality: 'image', currentVersionId: 'version-2', versions: [{ id: 'version-1' }, { id: 'version-2' }] };
  type Route = (init: RequestInit | undefined, body: Record<string, unknown>) => Response | Promise<Response>;
  const cloud = (routes: Record<string, Route>) => {
    setCachedCloudDisklessMode(true);
    // Use the fetch transport for presigned PUTs instead of XMLHttpRequest.
    vi.stubGlobal('XMLHttpRequest', undefined);
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const route = routes[url];
      if (!route) throw new Error(`Unexpected fetch: ${url}`);
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
      return route(init, body);
    });
    vi.stubGlobal('fetch', fetcher);
    vi.mocked(gatewayRequest).mockResolvedValue({ asset });
    return fetcher;
  };
  const calls = (fetcher: ReturnType<typeof cloud>, url: string) => fetcher.mock.calls.filter(([input]) => String(input) === url);
  const committed = Response.json({ state: 'committed', result: { assetId: 'asset-1', versionId: 'version-2' } });

  it.each(['missing', 'denied'])('uploads with a verified account when storage is %s', async mode => {
    vi.stubGlobal('localStorage', mode === 'missing' ? undefined : {
      getItem() { throw new DOMException('Denied', 'SecurityError'); },
      setItem() { throw new DOMException('Denied', 'SecurityError'); },
    });
    setPrivateSwrIdentity({ userId: 'a', workspaceId: 'one' });
    cloud({
      [apiUrl('assets/uploads/tickets')]: () => Response.json({ uploadId: 'up', uploadUrl: 'https://s3.local/up' }),
      'https://s3.local/up': () => new Response(null, { status: 200 }),
      [apiUrl('assets/uploads/up/confirm')]: () => committed.clone(),
    });
    await expect(uploadLibraryAsset(file())).resolves.toEqual(asset);
  });

  it('mints a library ticket, uploads to storage, confirms, polls until committed and reads the asset back', async () => {
    let polls = 0;
    const fetcher = cloud({
      [uploadTicketsPath]: () => Response.json({ uploadId: 'up-1', uploadUrl: 'https://s3.local/up-1', method: 'PUT', headers: { 'Content-Type': 'image/png' }, mode: 'single' }, { status: 201 }),
      'https://s3.local/up-1': init => { expect(init?.method).toBe('PUT'); return new Response(null, { status: 200 }); },
      '/motion-api/assets/uploads/up-1/confirm': () => (++polls < 3
        ? Response.json({ state: 'queued', jobId: 'job-1' }, { status: 202 })
        : Response.json({ state: 'committed', result: { assetId: 'asset-1', versionId: 'version-2' } })),
    });

    await expect(uploadLibraryAsset(file(), { assetId: 'asset-1', parentVersionId: 'version-1' })).resolves.toEqual(asset);

    const ticket = JSON.parse(String(calls(fetcher, uploadTicketsPath)[0][1]?.body));
    expect(ticket).toMatchObject({ purpose: 'library_asset', filename: 'network error ENOENT.png', mimeType: 'image/png', sizeBytes: 5, targetAssetId: 'asset-1' });
    expect(ticket.multipart).toBeUndefined();
    const confirms = calls(fetcher, '/motion-api/assets/uploads/up-1/confirm').map(([, init]) => JSON.parse(String(init?.body)));
    expect(confirms).toHaveLength(3);
    for (const body of confirms) expect(body).toEqual({ name: 'network error ENOENT.png', requestId: ticket.requestId, parentVersionId: 'version-1' });
    expect(gatewayRequest).toHaveBeenCalledWith('phase1/call', 'POST', expect.objectContaining({ arguments: { action: 'get', assetId: 'asset-1', versionId: 'version-2' } }), { suppressAuthRecovery: true });
    expect(fetcher.mock.calls.some(([input]) => String(input).startsWith('/motion-api/assets/upload?'))).toBe(false);
  });

  it('switches to multipart at the shared project-upload threshold', async () => {
    const below = cloud({
      [uploadTicketsPath]: () => Response.json({ uploadId: 'up-s', uploadUrl: 'https://s3.local/up-s', method: 'PUT' }, { status: 201 }),
      'https://s3.local/up-s': () => new Response(null, { status: 200 }),
      '/motion-api/assets/uploads/up-s/confirm': () => committed.clone(),
    });
    const small = file(); Object.defineProperty(small, 'size', { value: MULTIPART_THRESHOLD_BYTES - 1 });
    await expect(uploadLibraryAsset(small)).resolves.toEqual(asset);
    expect(JSON.parse(String(calls(below, uploadTicketsPath)[0][1]?.body)).multipart).toBeUndefined();

    const large = file(); Object.defineProperty(large, 'size', { value: MULTIPART_THRESHOLD_BYTES });
    const multipart = cloud({
      [uploadTicketsPath]: () => Response.json({ uploadId: 'up-m', mode: 'multipart', partSize: MULTIPART_DEFAULT_PART_BYTES, totalParts: 1 }, { status: 201 }),
      '/motion-api/assets/uploads/up-m/parts': () => Response.json({ uploadedParts: [], urls: [{ partNumber: 1, uploadUrl: 'https://s3.local/up-m/1', sizeBytes: 5 }] }),
      'https://s3.local/up-m/1': () => new Response(null, { status: 200, headers: { ETag: '"etag-1"' } }),
      '/motion-api/assets/uploads/up-m/complete-multipart': (_, body) => { expect(body).toEqual({ parts: [{ partNumber: 1, etag: '"etag-1"' }] }); return Response.json({ completed: true }); },
      '/motion-api/assets/uploads/up-m/confirm': () => committed.clone(),
    });
    await expect(uploadLibraryAsset(large)).resolves.toEqual(asset);
    expect(JSON.parse(String(calls(multipart, uploadTicketsPath)[0][1]?.body))).toMatchObject({ multipart: true, partSize: MULTIPART_DEFAULT_PART_BYTES });
    expect(calls(multipart, '/motion-api/assets/uploads/up-m/complete-multipart')).toHaveLength(1);
  });

  const pollingUpload = (confirm: Route) => cloud({
    [uploadTicketsPath]: () => Response.json({ uploadId: 'up-slow', uploadUrl: 'https://s3.local/up-slow', method: 'PUT' }, { status: 201 }),
    'https://s3.local/up-slow': () => new Response(null, { status: 200 }),
    '/motion-api/assets/uploads/up-slow/confirm': confirm,
  });

  const formatError = 'Unsupported media format or dimensions';
  it.each([
    [formatError, 'unsupported'],
    ['Unsupported media type (no video or audio streams)', 'unsupported'],
    ['Library assets must be image, video, or audio media', 'unsupported'],
    ['File is not readable image, video, or audio media', 'unreadable'],
    ['Media file failed decode validation', 'unreadable'],
  ])('reports a failed media ticket after polling: %s', async (error, reason) => {
    let confirms = 0;
    pollingUpload(() => ++confirms === 1
      ? Response.json({ state: 'queued' }, { status: 202 })
      : Response.json({ error, applied: false }, { status: 400 }));
    await expect(uploadLibraryAsset(file())).rejects.toMatchObject({ outcome: 'rejected', reason });
    expect(confirms).toBe(2);
  });

  it.each([
    [400, 'Staged upload object was not found in storage', false],
    [400, 'Invalid request', false],
    [400, formatError, undefined],
    [400, formatError, true],
    [401, 'Authentication required', false],
    [403, 'Upload ticket belongs to another workspace member', false],
    [408, 'Request timeout', false],
    [409, 'Conflict', false],
    [425, 'Too early', false],
    [429, 'Rate limited', false],
    [503, formatError, false],
    [0, 'Failed to fetch', undefined],
  ] as const)('keeps an inconclusive poll uncertain (%s, %s, applied %s)', async (status, error, applied) => {
    let confirms = 0;
    pollingUpload(() => {
      if (++confirms === 1) return Response.json({ state: 'queued' }, { status: 202 });
      if (!status) throw new TypeError(error);
      return Response.json({ error, applied }, { status });
    });
    await expect(uploadLibraryAsset(file())).rejects.toMatchObject({ outcome: 'unknown', reason: undefined });
    expect(confirms).toBe(2);
  });

  it('keeps a missing staging object uncertain on the initial confirmation', async () => {
    pollingUpload(() => Response.json({ error: 'Staged upload object was not found in storage', applied: false }, { status: 400 }));
    await expect(uploadLibraryAsset(file())).rejects.toMatchObject({ outcome: 'unknown' });
  });

  it.each([
    [400, formatError, 'unsupported'],
    [413, 'Staged upload object exceeds declared byte limit', 'size'],
    [410, 'Upload ticket has expired', undefined],
    [403, 'Upload ticket belongs to another workspace member', undefined],
    [404, 'Upload ticket not found', undefined],
    [400, 'Companion font license upload was not found in storage', undefined],
  ] as const)('preserves initial confirmation refusals (%s, %s)', async (status, error, reason) => {
    pollingUpload(() => Response.json({ error, applied: false }, { status }));
    await expect(uploadLibraryAsset(file())).rejects.toMatchObject({ outcome: 'rejected', reason });
  });

  it('keeps a commit that outlasts polling uncertain without uploading again', async () => {
    vi.useFakeTimers();
    const fetcher = pollingUpload(() => Response.json({ state: 'processing', jobId: 'job-slow' }, { status: 202 }));
    const outcome = expect(uploadLibraryAsset(file())).rejects.toMatchObject({ outcome: 'unknown' });
    await vi.advanceTimersByTimeAsync(UPLOAD_COMMIT_MAX_WAIT_MS + 5_000);
    await outcome;
    expect(calls(fetcher, uploadTicketsPath)).toHaveLength(1);
    expect(calls(fetcher, 'https://s3.local/up-slow')).toHaveLength(1);
    expect(gatewayRequest).not.toHaveBeenCalled();
  });

  it('reports a failed commit and a refused ticket as not uploaded', async () => {
    cloud({
      [uploadTicketsPath]: () => Response.json({ uploadId: 'up-bad', uploadUrl: 'https://s3.local/up-bad', method: 'PUT' }, { status: 201 }),
      'https://s3.local/up-bad': () => new Response(null, { status: 200 }),
      '/motion-api/assets/uploads/up-bad/confirm': () => Response.json({ state: 'failed', result: { error: 'The media file could not be decoded' } }),
    });
    await expect(uploadLibraryAsset(file())).rejects.toMatchObject({ outcome: 'rejected', reason: 'unreadable' });

    const fetcher = cloud({
      [uploadTicketsPath]: () => Response.json({ code: 'ASSET_VERSION_UNAVAILABLE', error: 'Restore this asset before adding a new version' }, { status: 400 }),
    });
    await expect(uploadLibraryAsset(file(), { assetId: 'trashed' })).rejects.toMatchObject({ outcome: 'rejected' });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(gatewayRequest).not.toHaveBeenCalled();

    // Cloud backend returns HTTP 400 with `{ applied: false, error: 'Media file failed decode validation' }`
    // on a subsequent /confirm poll after worker-media marks a ticket failed (OPEND-8531).
    let pollCount = 0;
    cloud({
      [uploadTicketsPath]: () => Response.json({ uploadId: 'up-poll-400', uploadUrl: 'https://s3.local/up-poll-400', method: 'PUT' }, { status: 201 }),
      'https://s3.local/up-poll-400': () => new Response(null, { status: 200 }),
      '/motion-api/assets/uploads/up-poll-400/confirm': () => {
        pollCount += 1;
        if (pollCount === 1) return Response.json({ state: 'queued', jobId: 'job-1' }, { status: 202 });
        return Response.json({ applied: false, code: 'INVALID_ARGUMENT', error: 'Media file failed decode validation' }, { status: 400 });
      },
    });
    await expect(uploadLibraryAsset(file())).rejects.toMatchObject({ outcome: 'rejected', reason: 'unreadable' });
  });

  it('retains multipart parts on network interruption, resumes on retry without re-uploading completed parts, and clears storage on completion', async () => {
    vi.useFakeTimers();
    const large = new File(['media'], 'huge-video.mp4', { type: 'video/mp4', lastModified: 1700000000000 });
    Object.defineProperty(large, 'size', { value: MULTIPART_THRESHOLD_BYTES });
    const storageKey = `${MULTIPART_STORAGE_PREFIX}library:new:::huge-video.mp4:${MULTIPART_THRESHOLD_BYTES}:1700000000000`;

    let mintedRequestId = '';
    const firstUploadedParts: number[] = [];
    const firstAttempt = cloud({
      [uploadTicketsPath]: (_, body) => {
        mintedRequestId = String(body.requestId);
        return Response.json({
          uploadId: 'up-resume-1',
          mode: 'multipart',
          partSize: MULTIPART_DEFAULT_PART_BYTES,
          totalParts: 2,
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
        }, { status: 201 });
      },
      '/motion-api/assets/uploads/up-resume-1/parts': () => Response.json({
        uploadedParts: [],
        urls: [
          { partNumber: 1, uploadUrl: 'https://s3.local/up-resume-1/1', sizeBytes: 5 },
          { partNumber: 2, uploadUrl: 'https://s3.local/up-resume-1/2', sizeBytes: 5 },
        ],
      }),
      'https://s3.local/up-resume-1/1': () => {
        firstUploadedParts.push(1);
        return new Response(null, { status: 200, headers: { ETag: '"etag-1"' } });
      },
      'https://s3.local/up-resume-1/2': () => {
        firstUploadedParts.push(2);
        return new Response(null, { status: 503 });
      },
    });

    const firstRejection = expect(uploadLibraryAsset(large)).rejects.toMatchObject({ outcome: 'rejected' });
    await vi.advanceTimersByTimeAsync(20_000);
    await firstRejection;

    // Part 1 succeeded, part 2 failed transiently -> session stays saved and DELETE abort is NOT called.
    expect(firstUploadedParts).toContain(1);
    expect(calls(firstAttempt, '/motion-api/assets/uploads/up-resume-1')).toHaveLength(0);
    const saved = JSON.parse(window.localStorage.getItem(storageKey) || 'null');
    expect(saved).toMatchObject({
      uploadId: 'up-resume-1',
      requestId: mintedRequestId,
      partSize: MULTIPART_DEFAULT_PART_BYTES,
      totalParts: 2,
    });

    // Second attempt (e.g. after page reload) probes /parts, skips part 1, uploads only part 2, preserves requestId, and clears localStorage.
    const resumedUploadedParts: number[] = [];
    const secondAttempt = cloud({
      '/motion-api/assets/uploads/up-resume-1/parts': () => Response.json({
        partSize: MULTIPART_DEFAULT_PART_BYTES,
        totalParts: 2,
        uploadedParts: [{ partNumber: 1, etag: '"etag-1"', size: 5 }],
        urls: [{ partNumber: 2, uploadUrl: 'https://s3.local/up-resume-1/2', sizeBytes: 5 }],
      }),
      'https://s3.local/up-resume-1/2': () => {
        resumedUploadedParts.push(2);
        return new Response(null, { status: 200, headers: { ETag: '"etag-2"' } });
      },
      '/motion-api/assets/uploads/up-resume-1/complete-multipart': (_, body) => {
        expect(body).toEqual({
          parts: [
            { partNumber: 1, etag: '"etag-1"' },
            { partNumber: 2, etag: '"etag-2"' },
          ],
        });
        return Response.json({ completed: true });
      },
      '/motion-api/assets/uploads/up-resume-1/confirm': (_, body) => {
        expect(body).toEqual({ name: 'huge-video.mp4', requestId: mintedRequestId });
        return committed.clone();
      },
    });

    await expect(uploadLibraryAsset(large)).resolves.toEqual(asset);
    expect(calls(secondAttempt, uploadTicketsPath)).toHaveLength(0);
    expect(resumedUploadedParts).toEqual([2]);
    expect(window.localStorage.getItem(storageKey)).toBeNull();
  });

  it('clears an expired saved multipart session (410) and mints a fresh ticket', async () => {
    const large = new File(['media'], 'expired-video.mp4', { type: 'video/mp4', lastModified: 1700000000000 });
    Object.defineProperty(large, 'size', { value: MULTIPART_THRESHOLD_BYTES });
    const storageKey = `${MULTIPART_STORAGE_PREFIX}library:new:::expired-video.mp4:${MULTIPART_THRESHOLD_BYTES}:1700000000000`;
    window.localStorage.setItem(storageKey, JSON.stringify({
      uploadId: 'up-expired',
      requestId: 'req-old',
      partSize: MULTIPART_DEFAULT_PART_BYTES,
      totalParts: 1,
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
    }));

    const fetcher = cloud({
      '/motion-api/assets/uploads/up-expired/parts': () => Response.json({ error: 'Upload ticket expired' }, { status: 410 }),
      [uploadTicketsPath]: () => Response.json({ uploadId: 'up-fresh', mode: 'multipart', partSize: MULTIPART_DEFAULT_PART_BYTES, totalParts: 1 }, { status: 201 }),
      '/motion-api/assets/uploads/up-fresh/parts': () => Response.json({ uploadedParts: [], urls: [{ partNumber: 1, uploadUrl: 'https://s3.local/up-fresh/1', sizeBytes: 5 }] }),
      'https://s3.local/up-fresh/1': () => new Response(null, { status: 200, headers: { ETag: '"etag-fresh"' } }),
      '/motion-api/assets/uploads/up-fresh/complete-multipart': () => Response.json({ completed: true }),
      '/motion-api/assets/uploads/up-fresh/confirm': () => committed.clone(),
    });

    await expect(uploadLibraryAsset(large)).resolves.toEqual(asset);
    expect(calls(fetcher, '/motion-api/assets/uploads/up-expired/parts')).toHaveLength(1);
    expect(calls(fetcher, uploadTicketsPath)).toHaveLength(1);
    expect(window.localStorage.getItem(storageKey)).toBeNull();
  });

  it('isolates library multipart resume keys across asset targets and aborts cleanly on explicit cancellation', async () => {
    const large = new File(['media'], 'clip.mp4', { type: 'video/mp4', lastModified: 1700000000000 });
    Object.defineProperty(large, 'size', { value: MULTIPART_THRESHOLD_BYTES });
    const keyAssetA = `${MULTIPART_STORAGE_PREFIX}library:asset-a:::clip.mp4:${MULTIPART_THRESHOLD_BYTES}:1700000000000`;
    window.localStorage.setItem(keyAssetA, JSON.stringify({
      uploadId: 'up-asset-a',
      partSize: MULTIPART_DEFAULT_PART_BYTES,
      totalParts: 1,
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
    }));

    const controller = new AbortController();
    const fetcher = cloud({
      [uploadTicketsPath]: () => Response.json({ uploadId: 'up-asset-b', mode: 'multipart', partSize: MULTIPART_DEFAULT_PART_BYTES, totalParts: 1 }, { status: 201 }),
      '/motion-api/assets/uploads/up-asset-b/parts': () => Response.json({ uploadedParts: [], urls: [{ partNumber: 1, uploadUrl: 'https://s3.local/up-asset-b/1', sizeBytes: 5 }] }),
      'https://s3.local/up-asset-b/1': () => {
        controller.abort();
        throw new DOMException('Aborted', 'AbortError');
      },
      '/motion-api/assets/uploads/up-asset-b': init => {
        expect(init?.method).toBe('DELETE');
        return Response.json({ aborted: true });
      },
    });

    await expect(uploadLibraryAsset(large, { assetId: 'asset-b', signal: controller.signal })).rejects.toMatchObject({ outcome: 'rejected' });
    // Never touched asset-a's saved session; aborted and cleaned up asset-b's session on cancel.
    expect(calls(fetcher, '/motion-api/assets/uploads/up-asset-a/parts')).toHaveLength(0);
    expect(window.localStorage.getItem(keyAssetA)).not.toBeNull();
    expect(calls(fetcher, '/motion-api/assets/uploads/up-asset-b')).toHaveLength(1);
    expect(window.localStorage.getItem(`${MULTIPART_STORAGE_PREFIX}library:asset-b:::clip.mp4:${MULTIPART_THRESHOLD_BYTES}:1700000000000`)).toBeNull();
  });

  it('does not persist a multipart resume session if the active account changes in flight', async () => {
    setPrivateSwrIdentity({ userId: 'user-1', workspaceId: 'ws-1' });
    const large = new File(['media'], 'private.mp4', { type: 'video/mp4', lastModified: 1700000000000 });
    Object.defineProperty(large, 'size', { value: MULTIPART_THRESHOLD_BYTES });
    const setItemSpy = vi.spyOn(window.localStorage, 'setItem');
    try {
      cloud({
        [uploadTicketsPath]: () => {
          setPrivateSwrIdentity({ userId: 'user-2', workspaceId: 'ws-2' });
          return Response.json({ uploadId: 'up-old-user', mode: 'multipart', partSize: MULTIPART_DEFAULT_PART_BYTES, totalParts: 1 }, { status: 201 });
        },
        '/motion-api/assets/uploads/up-old-user/parts': () => Response.json({ error: 'Not found' }, { status: 404 }),
      });
      await expect(uploadLibraryAsset(large)).rejects.toMatchObject({ outcome: 'rejected' });
      expect(setItemSpy.mock.calls.some(([key]) => key.startsWith(`${MULTIPART_STORAGE_PREFIX}library:`))).toBe(false);
    } finally {
      setItemSpy.mockRestore();
    }
  });
});

describe('deleteLibraryAsset', () => {
  it('routes permanent deletion to DELETE /assets/:id?permanent=true and invalidates cached list and history', async () => {
    setClientCacheOverrideForTest(true);
    vi.mocked(gatewayRequest).mockResolvedValueOnce({ assets: [], total: 0, nextOffset: null });
    await listAssetsCached({ trash: true });
    saveCachedAssetHistory({ jobs: [], conversations: [] });
    expect(peekCachedAssetList({ trash: true })).toBeDefined();
    expect(peekCachedAssetHistory()).toBeDefined();

    vi.mocked(gatewayRequest).mockResolvedValueOnce(undefined);
    await deleteLibraryAsset('asset/1', { permanent: true });

    expect(gatewayRequest).toHaveBeenLastCalledWith('assets/asset%2F1?permanent=true', 'DELETE');
    expect(peekCachedAssetList({ trash: true })).toBeUndefined();
    expect(peekCachedAssetHistory()).toBeUndefined();
  });

  it('throws AbortError without invalidating the new workspace cache when the active workspace changes in flight', async () => {
    setClientCacheOverrideForTest(true);
    setPrivateSwrIdentity({ userId: 'user-1', workspaceId: 'ws-1' });
    vi.mocked(gatewayRequest).mockImplementation(async () => {
      setPrivateSwrIdentity({ userId: 'user-2', workspaceId: 'ws-2' });
      saveCachedAssetHistory({ jobs: [], conversations: [] });
    });

    await expect(deleteLibraryAsset('asset-1', { permanent: true })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(peekCachedAssetHistory()).toBeDefined();

    vi.mocked(gatewayRequest).mockImplementationOnce(async () => {
      setPrivateSwrIdentity({ userId: 'user-3', workspaceId: 'ws-3' });
      throw new Error('Asset not found');
    });
    await expect(deleteLibraryAsset('asset-1', { permanent: true })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});

it.each(['pending', 'switched'])('blocks generation before reaching the gateway when ownership is %s', async state => {
  setPrivateSwrIdentity({ userId: 'first' });
  const draftEpoch = getPrivateStorageEpoch();
  beginPrivateOwnerVerification();
  if (state === 'switched') setPrivateSwrIdentity({ userId: 'second' });
  await expect(assetRequest({ action: 'generate', prompt: 'unsent', draftEpoch })).rejects.toMatchObject({ name: 'AbortError' });
  expect(gatewayRequest).not.toHaveBeenCalled();
});

it('allows same-owner generation without serializing the local draft epoch', async () => {
  setPrivateSwrIdentity({ userId: 'first' });
  const draftEpoch = getPrivateStorageEpoch();
  beginPrivateOwnerVerification();
  setPrivateSwrIdentity({ userId: 'first' });
  await assetRequest({ action: 'generate', prompt: 'unsent', draftEpoch });
  expect(vi.mocked(gatewayRequest).mock.calls[0][2]).toMatchObject({ arguments: { prompt: 'unsent' } });
  expect(vi.mocked(gatewayRequest).mock.calls[0][2]).not.toHaveProperty('arguments.draftEpoch');
});

it.each(['same', 'different'])('holds an accepted generation response until verification confirms the %s owner', async next => {
  const owner = { userId: 'first', workspaceId: 'team' };
  setPrivateSwrIdentity(owner);
  setCachedCloudDisklessMode(true);
  const result = { job: { id: 'accepted' } };
  vi.mocked(gatewayRequest).mockResolvedValueOnce(result);
  const settled = vi.fn();
  const studio = { destination: studioDestination(findMediaStudio('design')!) };
  const request = requestStudioGeneration(studio, { action: 'generate', modality: 'image' }).finally(settled);
  beginPrivateOwnerVerification();
  dispatchPrivateAccountChanged(false);
  await Promise.resolve();
  expect(settled).not.toHaveBeenCalled();
  setPrivateSwrIdentity(next === 'same' ? owner : { ...owner, userId: 'second' });
  if (next === 'same') await expect(request).resolves.toEqual(result);
  else await expect(request).rejects.toMatchObject({ name: 'AbortError' });
  expect(gatewayRequest).toHaveBeenCalledOnce();
});
