// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { appendLandingAttribution, captureLandingAttribution, currentTrackingContext } from '../../../tracking/browser-attribution';
import { apiUrl } from '../../../shared/api-paths';
import { gatewayRequest } from '../motion/gatewayClient';
import { installTrackingContextFetch, trackingContextRequestInit } from './trackingContextFetch';

const context = '22222222-2222-2222-2222-222222222222';
const landing = new URLSearchParams({
  tracking_context: context,
  od_campaign_id: 'qa_camp_02',
  utm_source: 'qa test & more',
  utm_medium: 'social',
  utm_campaign: 'winter',
  utm_content: 'banner',
  utm_term: 'game',
});
const originalUrl = window.location.href;

afterEach(() => {
  window.history.replaceState(null, '', originalUrl);
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('retains allowlisted landing values through navigation and module reload, without storing arbitrary query fields', async () => {
  window.history.replaceState(null, '', '/explore?' + landing + '&token=not-attribution&unknown=not-attribution');
  captureLandingAttribution();
  window.history.replaceState(null, '', '/settings/subscription');
  vi.resetModules();
  const reloaded = await import('../../../tracking/browser-attribution');
  const params = new URLSearchParams({ od_campaign_id: 'black_friday_2026', od_entry_source: 'settings_subscription' });
  reloaded.appendLandingAttribution(params);
  expect(Object.fromEntries(params)).toEqual({ ...Object.fromEntries(landing), od_entry_source: 'settings_subscription' });

  window.history.replaceState(null, '', '/explore?od_campaign_id=new_campaign&tracking_context=invalid');
  expect(reloaded.captureLandingAttribution()).toMatchObject({ od_campaign_id: 'new_campaign', tracking_context: context });
});

it('replaces a new UTM touch as a group without losing the independent campaign and context', () => {
  window.history.replaceState(null, '', '/explore?' + landing);
  captureLandingAttribution();
  window.history.replaceState(null, '', '/explore?utm_source=new_source');
  expect(captureLandingAttribution()).toEqual({
    od_campaign_id: 'qa_camp_02', tracking_context: context, utm_source: 'new_source',
  });
  window.history.replaceState(null, '', '/settings/subscription');
  expect(captureLandingAttribution()).toEqual({
    od_campaign_id: 'qa_camp_02', tracking_context: context, utm_source: 'new_source',
  });
});

it('retains in-memory attribution after a storage write failure, even when reads succeed', () => {
  const set = vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
  });
  try {
    window.history.replaceState(null, '', '/explore?' + landing);
    expect(captureLandingAttribution().tracking_context).toBe(context);
    expect(set).toHaveBeenCalled();
    expect(window.sessionStorage.length).toBe(0);
    window.history.replaceState(null, '', '/settings/subscription');
    expect(captureLandingAttribution()).toEqual(Object.fromEntries(landing));
    window.history.replaceState(null, '', '/explore?utm_source=new_source');
    expect(captureLandingAttribution()).toEqual({
      od_campaign_id: 'qa_camp_02', tracking_context: context, utm_source: 'new_source',
    });
  } finally {
    set.mockRestore();
  }
  window.history.replaceState(null, '', '/settings/subscription');
  // Recovery retries the failed write and retains the newer in-memory state.
  expect(captureLandingAttribution()).toEqual({
    od_campaign_id: 'qa_camp_02', tracking_context: context, utm_source: 'new_source',
  });
});

it('keeps fallback campaign and omits invalid landing context when nothing valid arrived', () => {
  window.history.replaceState(null, '', '/explore?tracking_context=invalid&od_campaign_id=&utm_source=%0A%00&access_token=not-attribution');
  const params = new URLSearchParams({ od_campaign_id: 'black_friday_2026' });
  appendLandingAttribution(params);
  expect(Object.fromEntries(params)).toEqual({ od_campaign_id: 'black_friday_2026' });
  expect(currentTrackingContext()).toBeUndefined();
  const init = { headers: { Accept: 'application/json' } };
  expect(trackingContextRequestInit('/cloud-api/games', init)).toBe(init);
});

it('omits context from storage and cross-origin game-play redirect families', () => {
  window.history.replaceState(null, '', '/explore?' + landing);
  captureLandingAttribution();
  const paths = [
    'projects/example/preview/index.html',
    'projects/example/sprite-sheet',
    'projects/example/image-thumbnail',
    'projects/example/thumbnail',
    'projects/example/renders/file',
    'assets/example/versions/example/file',
    'assets/example/versions/example/thumbnail',
    'render/example/view',
    'exports/example/download',
    'project-archives/example/file',
    'templates/example/source',
    'templates/example/poster',
    'templates/example/preview',
    'template-source',
    'games/example/play/index.html',
  ];
  for (const prefix of ['/cloud-api/', '/motion-api/']) {
    for (const path of paths) {
      const init = { headers: { Accept: 'application/octet-stream' } };
      expect(trackingContextRequestInit(prefix + path + '?v=1', init)).toBe(init);
    }
  }
});

it('adds the same stored context to all same-origin cloud and motion API fetches without changing other headers or destinations', async () => {
  window.history.replaceState(null, '', '/explore?' + landing);
  captureLandingAttribution();
  window.history.replaceState(null, '', '/settings/subscription');
  expect(currentTrackingContext()).toBe(context);
  expect(new Headers(trackingContextRequestInit('/cloud-api/games')?.headers).get('x-tracking-context')).toBe(context);
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({}));
  const host = { fetch: fetcher } as unknown as Window;
  const uninstall = installTrackingContextFetch(host);
  try {
    for (const path of ['catalog?next=/auth/session', 'projects/auth/files', 'template-catalog', 'super-agent/chats', 'games', 'integration/endpoints', 'settings/agents', 'agent-runtimes']) {
      await host.fetch('/cloud-api/' + path, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      const init = fetcher.mock.calls.at(-1)![1]!;
      expect(new Headers(init.headers).get('x-tracking-context')).toBe(context);
      expect(new Headers(init.headers).get('accept')).toBe('application/json');
      expect(init.credentials).toBe('same-origin');
    }
    vi.stubGlobal('fetch', fetcher);
    await gatewayRequest('account/summary');
    expect(new Headers(fetcher.mock.calls.at(-1)![1]?.headers).get('x-tracking-context')).toBe(context);

    const request = new Request(window.location.origin + '/cloud-api/games', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
    await host.fetch(request);
    expect(fetcher.mock.calls.at(-1)![0]).toBe(request);
    expect(new Headers(fetcher.mock.calls.at(-1)![1]?.headers).get('content-type')).toBe('application/json');
    expect(new Headers(fetcher.mock.calls.at(-1)![1]?.headers).get('x-tracking-context')).toBe(context);

    for (const target of ['https://other.example/cloud-api/games', '/cloud-api-other/games', '/auth/session', '/cloud-api/auth/session', apiUrl('auth/session')]) {
      const init = { headers: { Accept: 'application/json' } };
      await host.fetch(target, init);
      expect(fetcher.mock.calls.at(-1)![1]).toBe(init);
    }
  } finally {
    uninstall();
  }
  expect(host.fetch).toBe(fetcher);
});
