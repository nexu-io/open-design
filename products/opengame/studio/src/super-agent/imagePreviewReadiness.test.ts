// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { assetMediaUrl } from '../../../shared/asset-library';
import {
  canAutoOpenVisualMedia,
  isCommittedPilotMediaUrl,
  isPendingVisualMediaArtifact,
  isUncommittedMidTurnPilotMedia,
  probeMediaPreviewAvailability,
  resolveViewerMediaUrl,
  waitForMediaPreviewReady,
} from './imagePreviewReadiness';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('imagePreviewReadiness (OPEND-8621)', () => {
  it('distinguishes mid-turn uncommitted pilot-asset URLs from committed Shelf revisions and library assets', () => {
    const midTurnUrl = '/cloud-api/super-agent/file-content?chatId=c1&rootKey=workspace%3Ac1&path=assets%2Fwitch.png&raw=1&v=mjob_123';
    const committedUrl = '/cloud-api/super-agent/file-content?chatId=c1&rootKey=workspace%3Ac1&path=assets%2Fwitch.png&raw=1&v=rev-101';
    const settledUrl = '/cloud-api/super-agent/file-content?chatId=c1&rootKey=workspace%3Ac1&path=assets%2Fwitch.png&raw=1&v=settled-req1';
    const libUrl = assetMediaUrl('asset-1', 'ver-1');

    expect(isCommittedPilotMediaUrl(midTurnUrl)).toBe(false);
    expect(isCommittedPilotMediaUrl(committedUrl)).toBe(true);
    expect(isCommittedPilotMediaUrl(settledUrl)).toBe(true);

    const midTurnArtifact: SuperAgentArtifact = {
      id: 'pilot-asset:c1:assets/witch.png',
      kind: 'asset-image',
      title: 'witch',
      url: midTurnUrl,
      previewUrl: midTurnUrl,
      createdAt: 1,
      updatedAt: 1,
    };
    expect(isUncommittedMidTurnPilotMedia(midTurnArtifact, true)).toBe(true);
    expect(isUncommittedMidTurnPilotMedia(midTurnArtifact, false)).toBe(false);
    expect(isUncommittedMidTurnPilotMedia({ ...midTurnArtifact, url: committedUrl, previewUrl: committedUrl }, true)).toBe(false);
    expect(isUncommittedMidTurnPilotMedia({ ...midTurnArtifact, assetId: 'asset-1', versionId: 'ver-1' }, true)).toBe(true);
    expect(isUncommittedMidTurnPilotMedia({ ...midTurnArtifact, id: 'asset:asset-1:ver-1', url: libUrl, previewUrl: libUrl }, true)).toBe(false);
  });

  it('treats a reused pilot-asset card with stale assetId/versionId and a mid-turn workspace URL as uncommitted', () => {
    const midTurnUrl = '/cloud-api/super-agent/file-content?chatId=c1&rootKey=workspace%3Ac1&path=assets%2Fwitch.png&raw=1&v=mjob_new';
    const committedUrl = '/cloud-api/super-agent/file-content?chatId=c1&rootKey=workspace%3Ac1&path=assets%2Fwitch.png&raw=1&v=rev-2';
    const reusedPilotCard: SuperAgentArtifact = {
      id: 'pilot-asset:c1:assets/witch.png',
      kind: 'asset-image',
      title: 'witch',
      assetId: 'asset-1',
      versionId: 'ver-1',
      url: midTurnUrl,
      previewUrl: midTurnUrl,
      createdAt: 1,
      updatedAt: 2,
    };

    expect(isUncommittedMidTurnPilotMedia(reusedPilotCard, true)).toBe(true);
    expect(isUncommittedMidTurnPilotMedia({ ...reusedPilotCard, url: committedUrl, previewUrl: committedUrl }, true)).toBe(false);
    expect(isUncommittedMidTurnPilotMedia(reusedPilotCard, false)).toBe(false);
  });

  it('keeps archived library asset cards exempt even when previewUrl carries a paired pilot URL', () => {
    const libUrl = assetMediaUrl('asset-1', 'ver-1');
    const pairedPilotUrl = '/cloud-api/super-agent/file-content?chatId=c1&rootKey=workspace%3Ac1&path=assets%2Fwitch.png&raw=1&v=mjob_new';
    const archivedLibraryCard: SuperAgentArtifact = {
      id: 'asset:asset-1:ver-1',
      kind: 'asset-image',
      title: 'Witch Portrait',
      assetId: 'asset-1',
      versionId: 'ver-1',
      url: libUrl,
      previewUrl: pairedPilotUrl,
      createdAt: 1,
      updatedAt: 2,
    };

    expect(isUncommittedMidTurnPilotMedia(archivedLibraryCard, true)).toBe(false);
    expect(isUncommittedMidTurnPilotMedia({ ...archivedLibraryCard, url: undefined }, true)).toBe(false);
  });

  it('prefers canonical library url over inherited pilot previewUrl in resolveViewerMediaUrl', () => {
    const libUrl = assetMediaUrl('asset-1', 'ver-1');
    const collapsedArtifact: SuperAgentArtifact = {
      id: 'asset:asset-1:ver-1',
      kind: 'asset-image',
      title: 'Witch Portrait',
      assetId: 'asset-1',
      versionId: 'ver-1',
      url: libUrl,
      previewUrl: '/cloud-api/super-agent/file-content?chatId=c1&rootKey=workspace%3Ac1&path=assets%2Fwitch.png&raw=1&v=mjob_old',
      createdAt: 1,
      updatedAt: 2,
    };
    expect(resolveViewerMediaUrl(collapsedArtifact)).toBe(libUrl);
    expect(resolveViewerMediaUrl({ ...collapsedArtifact, url: undefined })).toBe(libUrl);
    expect(resolveViewerMediaUrl({
      id: 'pilot-asset:c1:assets/preview-only.png',
      kind: 'asset-image',
      title: 'Preview Only',
      previewUrl: '/cloud-api/test/preview-only.png',
      createdAt: 1,
      updatedAt: 1,
    })).toBe('/cloud-api/test/preview-only.png');
  });

  it('defers visual media auto-open while running/waiting/failed/cancelled and allows idle with a URL', () => {
    const artifact: SuperAgentArtifact = {
      id: 'pilot-asset:c1:assets/witch.png',
      kind: 'asset-image',
      title: 'witch',
      url: '/cloud-api/super-agent/file-content?chatId=c1&rootKey=workspace%3Ac1&path=assets%2Fwitch.png&raw=1&v=rev-1',
      createdAt: 1,
      updatedAt: 1,
    };

    expect(isPendingVisualMediaArtifact({ state: 'running' }, artifact)).toBe(true);
    expect(isPendingVisualMediaArtifact({ state: 'waiting' }, artifact)).toBe(true);
    expect(isPendingVisualMediaArtifact({ state: 'idle' }, artifact)).toBe(false);
    expect(isPendingVisualMediaArtifact({ state: 'idle' }, { ...artifact, url: undefined, previewUrl: undefined })).toBe(true);

    expect(canAutoOpenVisualMedia({ state: 'running' }, artifact)).toBe(false);
    expect(canAutoOpenVisualMedia({ state: 'waiting' }, artifact)).toBe(false);
    expect(canAutoOpenVisualMedia({ state: 'failed' }, artifact)).toBe(false);
    expect(canAutoOpenVisualMedia({ state: 'cancelled' }, artifact)).toBe(false);
    expect(canAutoOpenVisualMedia({ state: 'idle' }, artifact)).toBe(true);
  });

  it('probes same-origin URLs via HEAD, falls back to GET on 405, rejects HTML/JSON/0-byte/404, handles // cross-origin URLs, and fails fast on 403', async () => {
    const methods: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      methods.push(`${init?.method ?? 'GET'}:${url}`);
      if (url.includes('ok.png')) {
        return new Response(null, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': '512' } });
      }
      if (url.includes('no-head.png')) {
        return init?.method === 'HEAD'
          ? new Response(null, { status: 405 })
          : new Response('png', { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': '3' } });
      }
      if (url.includes('spa-html.png')) {
        return new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (url.includes('metadata-json.png')) {
        return new Response(JSON.stringify({ path: 'assets/a.png' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('empty.png')) {
        return new Response(null, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': '0' } });
      }
      if (url.includes('forbidden.png')) {
        return new Response('Forbidden', { status: 403 });
      }
      return new Response('Not found', { status: 404 });
    });

    expect(await probeMediaPreviewAvailability('/cloud-api/test/ok.png', 'asset-image')).toBe('ready');
    expect(await probeMediaPreviewAvailability('/cloud-api/test/no-head.png', 'asset-image')).toBe('ready');
    expect(methods).toContain('HEAD:/cloud-api/test/no-head.png');
    expect(methods).toContain('GET:/cloud-api/test/no-head.png');
    expect(await probeMediaPreviewAvailability('/cloud-api/test/spa-html.png', 'asset-image')).toBe('retryable_error');
    expect(await probeMediaPreviewAvailability('/cloud-api/test/metadata-json.png', 'asset-image')).toBe('retryable_error');
    expect(await probeMediaPreviewAvailability('/cloud-api/test/empty.png', 'asset-image')).toBe('retryable_error');
    expect(await probeMediaPreviewAvailability('/cloud-api/test/missing.png', 'asset-image')).toBe('retryable_error');
    expect(await probeMediaPreviewAvailability('/cloud-api/test/forbidden.png', 'asset-image')).toBe('permanent_error');

    // Protocol-relative URLs (`//cdn.example.com/...`) must not be treated as same-origin fetch targets.
    const fetchCallsBeforeCrossOrigin = methods.length;
    expect(await probeMediaPreviewAvailability('//cdn.example.com/clip.mp4', 'asset-video')).toBe('ready');
    expect(methods.length).toBe(fetchCallsBeforeCrossOrigin);
  });

  it('bounds retries and aborts cleanly in waitForMediaPreviewReady', async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      if (calls < 3) return new Response('Not ready', { status: 404 });
      return new Response(null, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': '128' } });
    });
    expect(await waitForMediaPreviewReady('/cloud-api/test/flaky.png', 'asset-image', { retryDelaysMs: [5, 5, 5] })).toBe(true);
    expect(calls).toBe(3);

    // Permanent 403 stops after 1 call without retrying.
    let forbiddenCalls = 0;
    globalThis.fetch = vi.fn(async () => {
      forbiddenCalls += 1;
      return new Response('Forbidden', { status: 403 });
    });
    expect(await waitForMediaPreviewReady('/cloud-api/test/denied.png', 'asset-image', { retryDelaysMs: [5, 5, 5] })).toBe(false);
    expect(forbiddenCalls).toBe(1);

    // Persistent 404 stops after initial attempt + retryDelaysMs.length retries.
    let missingCalls = 0;
    globalThis.fetch = vi.fn(async () => {
      missingCalls += 1;
      return new Response('Missing', { status: 404 });
    });
    expect(await waitForMediaPreviewReady('/cloud-api/test/missing.png', 'asset-image', { retryDelaysMs: [5, 5] })).toBe(false);
    expect(missingCalls).toBe(3);

    // AbortSignal stops immediately.
    const ac = new AbortController();
    ac.abort();
    expect(await waitForMediaPreviewReady('/cloud-api/test/aborted.png', 'asset-image', { signal: ac.signal, retryDelaysMs: [5] })).toBe(false);
  });
});
