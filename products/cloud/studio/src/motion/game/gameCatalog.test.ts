// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../../shared/tracking-runtime-config';
import { gamesByDate } from './gameCatalogValidation';
import {
  clearGamePreviewOriginCache,
  loadBundledGames,
  gameApi,
  gameRemixIntent,
  getCachedGameFrameUrl,
  invalidateGamePreviewOriginCache,
  isIsolatedGameFrame,
  prefetchGameFrameUrl,
  resolveGameFrameUrl,
  sanitizeGamePreviewPageUrl,
} from './gameCatalog';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { configureTrackingV2, resetTrackingV2ForTests, setTrackingV2Enabled } from '../trackingV2';

it('resolves the local fallback catalog through the development module graph', async () => {
  const games = await loadBundledGames();
  expect(games.some(game => game.id === 'gate-legion')).toBe(true);
});

function setPreviewOriginMeta(origin: string | null) {
  document.head.querySelector('meta[name="openmotion-preview-origin"]')?.remove();
  if (origin) {
    const meta = document.createElement('meta');
    meta.name = 'openmotion-preview-origin';
    meta.content = origin;
    document.head.appendChild(meta);
  }
}

beforeEach(() => {
  clearGamePreviewOriginCache();
  setPreviewOriginMeta(null);
  setCachedCloudDisklessMode(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearGamePreviewOriginCache();
  setPreviewOriginMeta(null);
  setCachedCloudDisklessMode(null);
});

describe('gameCatalog cloud isolated preview origin & revision cache', () => {
  it('forwards share referrals on create and remix, including after navigation, while tracking is active', async () => {
    const originalUrl = window.location.href;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({}));
    vi.stubGlobal('fetch', fetchMock);
    configureTrackingV2(buildBrowserTrackingRuntimeConfig({
      protocol: 'v2', posthogEnabled: true, allowlistEnabled: true, env: 'test',
    }));
    try {
      window.history.replaceState(null, '', '?od_ref_share=share_landing');
      const brief = { prompt: 'New game', genre: null, style: null, setting: null, multiplayer: false };
      await gameApi.create(brief);
      window.history.replaceState(null, '', '/games');
      document.cookie = `od_last_touch=${encodeURIComponent(JSON.stringify({ ref_share_id: 'share_cookie' }))}; Path=/`;
      await gameApi.remix('template_1', { requestId: 'remix-request' });
      setTrackingV2Enabled(false);
      await gameApi.create(brief);
      expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
        { ...brief, refShareId: 'share_landing' },
        { requestId: 'remix-request', refShareId: 'share_cookie' },
        brief,
      ]);
    } finally {
      document.cookie = 'od_last_touch=; Path=/; Max-Age=0';
      window.history.replaceState(null, '', originalUrl);
      resetTrackingV2ForTests();
    }
  });

  it('recognizes both local isolated preview origins and cloud PREVIEW_PUBLIC_ORIGIN meta', () => {
    setPreviewOriginMeta('https://preview.opengame.test');
    expect(isIsolatedGameFrame('https://preview.opengame.test/motion-api/games/foo/play/index.html')).toBe(true);
    expect(isIsolatedGameFrame('https://preview.opengame.test/cloud-api/games/foo/play/~t/om_gpt_a.b/index.html')).toBe(true);
    expect(isIsolatedGameFrame('http://opengame-preview-0123456789abcdef01234567.localhost:4173/api/games/foo/play/index.html')).toBe(true);
    expect(isIsolatedGameFrame(`${window.location.origin}/motion-api/games/foo/play/index.html`)).toBe(false);
    expect(isIsolatedGameFrame('https://preview.opengame.test/not-a-game-play-route')).toBe(false);
    expect(isIsolatedGameFrame('https://untrusted.example.com/motion-api/games/foo/play/index.html')).toBe(false);
  });

  it('keys preview origin cache by (id, kind, rev), preserves signed token, refreshes expired entries, and supports invalidation', async () => {
    setPreviewOriginMeta('https://preview.opengame.test');
    let callCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      callCount += 1;
      const urlStr = String(input);
      const rev = new URL(urlStr, 'http://localhost').searchParams.get('rev') ?? 'v1';
      const expiresAt =
        callCount === 1
          ? new Date(Date.now() + 10 * 60_000).toISOString()
          : callCount === 2
            ? new Date(Date.now() + 10_000).toISOString() // inside 60s refresh buffer -> treated as stale on next lookup
            : new Date(Date.now() + 10 * 60_000).toISOString();
      return new Response(
        JSON.stringify({
          url: `https://preview.opengame.test/motion-api/games/demo/play/~t/om_gpt_tok_${callCount}.sig/index.html?rev=${rev}`,
          expiresAt,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const urlV1 = await resolveGameFrameUrl('demo', '/motion-api/games/demo/play/index.html?rev=v1&audioBridge=1&gpt=spoof', {
      rev: 'v1',
      kind: 'project',
    });
    expect(urlV1).toContain('/~t/om_gpt_tok_1.sig/index.html');
    expect(urlV1).toContain('rev=v1');
    expect(urlV1).toContain('audioBridge=1');
    expect(urlV1).not.toContain('gpt=spoof');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const cachedV1 = getCachedGameFrameUrl('demo', '/motion-api/games/demo/play/index.html?rev=v1&r=2', 'v1', 'project');
    expect(cachedV1).toContain('/~t/om_gpt_tok_1.sig/index.html');
    expect(cachedV1).toContain('r=2');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const urlV2 = await resolveGameFrameUrl('demo', '/motion-api/games/demo/play/index.html?rev=v2&audioBridge=1', {
      rev: 'v2',
      kind: 'project',
    });
    expect(urlV2).toContain('/~t/om_gpt_tok_2.sig/index.html');
    expect(urlV2).toContain('rev=v2');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const refreshedV2 = await resolveGameFrameUrl('demo', '/motion-api/games/demo/play/index.html?rev=v2', {
      rev: 'v2',
      kind: 'project',
    });
    expect(refreshedV2).toContain('/~t/om_gpt_tok_3.sig/index.html');
    expect(fetchMock).toHaveBeenCalledTimes(3);

    invalidateGamePreviewOriginCache('demo', { rev: 'v1', kind: 'project' });
    expect(getCachedGameFrameUrl('demo', '/motion-api/games/demo/play/index.html?rev=v1', 'v1', 'project')).toBeNull();
    expect(getCachedGameFrameUrl('demo', '/motion-api/games/demo/play/index.html?rev=v2', 'v2', 'project')).toContain('om_gpt_tok_3.sig');
  });

  it('refreshes a project preview when its delivery timestamp changes while signing the latest Shelf revision', async () => {
    setCachedCloudDisklessMode(true);
    setPreviewOriginMeta('https://preview.opengame.test');
    const path = '/motion-api/games/copy/play/index.html';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const request = new URL(String(input), window.location.href);
      expect(request.searchParams.get('kind')).toBe('project');
      expect(request.searchParams.has('rev')).toBe(false);
      const rev = 'shelf-' + fetchMock.mock.calls.length;
      return Response.json({ url: 'https://preview.opengame.test' + path + '?rev=' + rev });
    });
    vi.stubGlobal('fetch', fetchMock);
    const preview = (at: string) => resolveGameFrameUrl('copy', path + '?updatedAt=' + encodeURIComponent(at), {
      kind: 'project', cacheVersion: at,
    });
    const first = await preview('2026-12-04T09:00:00Z');
    expect(first).toContain('rev=shelf-1');
    expect(await preview('2026-12-04T09:00:00Z')).toBe(first);
    expect(await preview('2026-12-04T10:00:00Z')).toContain('rev=shelf-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('redacts isolated preview origins, path tokens, and bridge params, and clears cache on account switch', async () => {
    setPreviewOriginMeta('https://preview.opengame.test');
    const cleanedIsolated = sanitizeGamePreviewPageUrl(
      'https://preview.opengame.test/motion-api/games/proj-1/play/~t/om_gpt_secret.sig/index.html?rev=r1&omBridge=omb_123&gpt=om_gpt_q',
    );
    expect(cleanedIsolated).toBe('/motion-api/games/proj-1/play/index.html?rev=r1');
    expect(cleanedIsolated).not.toContain('preview.opengame.test');
    expect(cleanedIsolated).not.toContain('om_gpt_');
    expect(cleanedIsolated).not.toContain('omBridge');
    expect(cleanedIsolated).not.toContain('gpt=');

    const cleanedAltPath = sanitizeGamePreviewPageUrl(
      'https://preview.opengame.test/motion-api/games/proj-1/play/t/om_gpt_alt.sig/index.html?rev=r2&omBridge=omb_456',
    );
    expect(cleanedAltPath).toBe('/motion-api/games/proj-1/play/index.html?rev=r2');

    // Non-game external URLs preserve their origin while still stripping bridge params.
    expect(sanitizeGamePreviewPageUrl('https://example.com/docs?page=2&omBridge=omb_999')).toBe('https://example.com/docs?page=2');
    // Custom canonical addresses remain untouched.
    expect(sanitizeGamePreviewPageUrl('game://proj-1')).toBe('game://proj-1');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            url: 'https://preview.opengame.test/motion-api/games/proj-1/play/~t/om_gpt_acc_a.sig/index.html?rev=r1',
            expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    await resolveGameFrameUrl('proj-1', '/motion-api/games/proj-1/play/index.html?rev=r1', {
      rev: 'r1',
      kind: 'project',
    });
    expect(
      getCachedGameFrameUrl('proj-1', '/motion-api/games/proj-1/play/index.html?rev=r1', 'r1', 'project'),
    ).toContain('om_gpt_acc_a.sig');

    window.dispatchEvent(new Event('motion:account-changed'));
    expect(
      getCachedGameFrameUrl('proj-1', '/motion-api/games/proj-1/play/index.html?rev=r1', 'r1', 'project'),
    ).toBeNull();
  });

  it.each(['project', undefined] as const)('retires in-flight preview authorization for kind %s across account switches', async kind => {
    setPreviewOriginMeta('https://preview.opengame.test');
    let resolveFirst!: (res: Response) => void;
    let call = 0;
    const fetchMock = vi.fn(() => {
      call += 1;
      if (call === 1) {
        return new Promise<Response>(resolve => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            url: `https://preview.opengame.test/motion-api/games/snake/play/~t/om_gpt_fresh_${call}.sig/index.html`,
            expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    // Account A request is in flight when account changes -> stale response must NOT populate Account B cache.
    const inflightA = resolveGameFrameUrl('snake', '/motion-api/games/snake/play/index.html?rev=r1', {
      rev: 'r1',
      kind,
    });
    window.dispatchEvent(new Event('motion:account-changed'));
    const freshB = await resolveGameFrameUrl('snake', '/motion-api/games/snake/play/index.html?rev=r1', {
      rev: 'r1',
      kind,
    });
    expect(freshB).toContain('om_gpt_fresh_2.sig');

    resolveFirst(
      new Response(
        JSON.stringify({
          url: 'https://preview.opengame.test/motion-api/games/snake/play/~t/om_gpt_stale_account_a.sig/index.html',
          expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    await expect(inflightA).rejects.toMatchObject({ name: 'AbortError' });
    expect(
      getCachedGameFrameUrl('snake', '/motion-api/games/snake/play/index.html?rev=r1', 'r1', kind),
    ).toContain('om_gpt_fresh_2.sig');

    // Feed prefetch with templatePublicationId hits getCachedGameFrameUrl even when rawUrl carries a cache-busting rev param.
    prefetchGameFrameUrl('snake', { warm: true, rev: '2026-12-01', templatePublicationId: 'pub-42' });
    await new Promise(resolve => setTimeout(resolve, 0));
    const cachedFeed = getCachedGameFrameUrl(
      'snake',
      '/motion-api/games/snake/play/index.html?templatePublicationId=pub-42&rev=2026-12-01&r=0',
    );
    expect(cachedFeed).toContain('om_gpt_fresh_3.sig');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('resolves templatePublicationId from the cloud card before remixing an unpinned template and pins it across retries', async () => {
    setCachedCloudDisklessMode(true);
    const pubId = 'ebefbc63-f55e-4d9f-95b7-202570c11aef';
    const calls: { url: string; method: string; body?: Record<string, unknown> }[] = [];
    let remixAttempt = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
      calls.push({ url, method, body });
      if (method === 'GET' && url.endsWith('/cloud-api/games/apex-drift-3d/card')) {
        return Response.json({ id: 'apex-drift-3d', source: 'template', templatePublicationId: pubId });
      }
      if (method === 'POST' && url.endsWith('/cloud-api/games/apex-drift-3d/remix')) {
        remixAttempt += 1;
        if (remixAttempt === 1) {
          return Response.json({ error: 'Temporary failure' }, { status: 503 });
        }
        return Response.json({ game: { id: 'copy-1', source: 'mine' }, agentInstruction: 'Edit copy-1' });
      }
      return Response.json({}, { status: 404 });
    }));

    const intent = gameRemixIntent({ id: 'apex-drift-3d', source: 'template' });
    await expect(intent.copy({ genre: 'racing' })).rejects.toThrow('Temporary failure');
    const created = await intent.copy({ genre: 'racing' });

    expect(created.game.id).toBe('copy-1');
    expect(calls.filter(call => call.method === 'GET')).toHaveLength(1);
    const remixCalls = calls.filter(call => call.method === 'POST');
    expect(remixCalls).toHaveLength(2);
    expect(remixCalls[0].body).toMatchObject({ genre: 'racing', templatePublicationId: pubId });
    expect(typeof remixCalls[0].body?.requestId).toBe('string');
    expect(remixCalls[1].body).toEqual(remixCalls[0].body);
  });

  it('keeps the unpinned remix path when a successful cloud lookup has no publication', async () => {
    setCachedCloudDisklessMode(true);
    const card = { id: 'unpublished', source: 'template' } as const;
    const options = { requestId: 'og-first:unpublished' };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(card))
      .mockResolvedValueOnce(Response.json({ game: { id: 'copy' } }));
    vi.stubGlobal('fetch', fetchMock);

    await gameRemixIntent(card).copy(options);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('/cloud-api/games/unpublished/card');
    expect(fetchMock.mock.calls[1][0]).toBe('/cloud-api/games/unpublished/remix');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual(options);
  });

  it('skips cloud card resolution for already-pinned templates, owned games, and local mode', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      return Response.json({ game: { id: 'copy-2', source: 'mine' }, agentInstruction: 'Edit copy-2' });
    }));

    setCachedCloudDisklessMode(true);
    await gameRemixIntent({ id: 'apex-drift-3d', source: 'template', templatePublicationId: '11111111-1111-4111-8111-111111111111' }).copy();
    await gameRemixIntent({ id: 'my-game-1', source: 'mine' }).copy();

    setCachedCloudDisklessMode(false);
    await gameRemixIntent({ id: 'apex-drift-3d', source: 'template' }).copy();

    expect(calls.some(entry => entry.includes('/card'))).toBe(false);
    expect(calls.filter(entry => entry.includes('/remix'))).toHaveLength(3);
  });
});

it('normalizes invalid ISO dates independently on complete catalog cards', async () => {
  const card = {
    id: 'race', source: 'community', title: 'Race', description: 'Race', controls: 'Tap',
    genre: 'racing', status: 'published', playUrl: '/play/race',
  };
  const valid = '2024-02-29T23:30:00.000-05:00';
  const games = [
    { ...card, createdAt: 'not-a-date', updatedAt: 'invalid-date' },
    { ...card, id: 'leap', createdAt: valid, updatedAt: '2025-02-29' },
    { ...card, id: 'numeric', createdAt: '123', updatedAt: '2026-12-01' },
    { ...card, id: 'time', createdAt: '2026-12-01T25:00:00Z', updatedAt: valid },
  ];
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ games })));
  const catalog = await gameApi.catalog();
  expect(catalog.games.map(game => [game.createdAt, game.updatedAt])).toEqual([
    ['', ''], [valid, ''], ['', '2026-12-01'], ['', valid],
  ]);
  expect(gamesByDate(catalog.games, 'createdAt').map(game => game.id)).toEqual(['leap', 'race', 'numeric', 'time']);
  expect(gamesByDate(catalog.games, 'updatedAt').map(game => game.id)).toEqual(['numeric', 'time', 'race', 'leap']);
});
