// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internalStudioPath, mergedStudioPath } from '../../../shared/merged-studio-path';
import { createPublicBase, renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { installPublicBaseRouting, publicUrl, registerStudioRoutes, studioHref, studioPathname, studioRouterBasename } from './publicBase';
import { isSpaRoutePath } from '../../../shared/spa-routes';
import { installTrackingContextFetch } from './trackingContextFetch';
import { readWorkspacePage, workspacePageHref } from '../motion/workspacePageRouting';
import { navigateWorkspaceHistory } from './workspaceHistory';
import { renderStudioBuiltUrl } from './builtAssetUrl';
import { apiUrl } from '../../../shared/api-paths';
import { browserRequest } from '../motion/diagnosticRequests';

type Host = Window & typeof globalThis;
const host = window as unknown as Host;
const originalUrl = window.location.href;
const origin = window.location.origin;
const base = createPublicBase({
  origin,
  pagePrefix: '/studio',
  apiPrefix: '/studio/_api/site',
  authPrefix: '/studio/_api/game',
  assetPrefix: '/studio-assets/game/abc123',
})!;

function addMeta() {
  document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta(base));
  resetPublicBaseCache();
}

let uninstall: (() => void) | null = null;

beforeEach(() => {
  resetPublicBaseCache();
});

afterEach(() => {
  uninstall?.();
  uninstall = null;
  document.head.querySelectorAll('meta[name="od-public-base"]').forEach(node => node.remove());
  resetPublicBaseCache();
  window.history.replaceState(null, '', originalUrl);
  vi.restoreAllMocks();
});

describe('without the public base element (default)', () => {
  it('returns every input unchanged', () => {
    for (const value of ['/', '/explore', `${apiUrl('x')}?y=1#z`, '/auth/login', '/editor-assets/a.js', `${origin}/explore`, 'https://cdn.example.com/a.png', 'blob:x', 'relative/path']) {
      expect(publicUrl(value)).toBe(value);
      expect(studioHref(value)).toBe(value);
    }
    expect(studioPathname('/studio/explore')).toBe('/studio/explore');
    expect(studioRouterBasename()).toBeUndefined();
  });

  it('installs nothing', () => {
    const before = {
      fetch: window.fetch,
      open: window.open,
      EventSource: (window as unknown as { EventSource?: unknown }).EventSource,
      pushState: History.prototype.pushState,
      setAttribute: Element.prototype.setAttribute,
      xhrOpen: XMLHttpRequest.prototype.open,
      imgSrc: Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src'),
    };
    uninstall = installPublicBaseRouting(host);
    expect(window.fetch).toBe(before.fetch);
    expect(window.open).toBe(before.open);
    expect((window as unknown as { EventSource?: unknown }).EventSource).toBe(before.EventSource);
    expect(History.prototype.pushState).toBe(before.pushState);
    expect(Element.prototype.setAttribute).toBe(before.setAttribute);
    expect(XMLHttpRequest.prototype.open).toBe(before.xhrOpen);
    expect(Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')).toEqual(before.imgSrc);
    expect((window as unknown as { __odAssetUrl?: unknown }).__odAssetUrl).toBeUndefined();
  });

  it('keeps internal workspace hrefs', () => {
    window.history.replaceState(null, '', '/explore');
    expect(workspacePageHref(window.location.href, { settings: 'account' })).toBe('/settings/account');
  });
});

describe('with the public base element', () => {
  beforeEach(() => {
    addMeta();
    registerStudioRoutes(isSpaRoutePath);
  });

  it.each(['scene=text-to-video', 'templates=1', 'template=abc', 'templates=1&template=abc'])('opens the bookmarked game before redirecting a merged URL with %s', selector => {
    const page = readWorkspacePage('?' + selector + '&game=old&templatePublicationId=release', '#x', '/studio/game/editor/p1');
    expect(page).toMatchObject({
      specialty: { id: 'game' }, gameId: 'p1', gamePublicationId: 'release', templates: false, template: null, studio: null,
    });
  });

  it('keeps merged landing URLs stable across links, history and workspace reads', () => {
    uninstall = installPublicBaseRouting(host);
    for (const id of ['game', 'tv', 'motion', 'cinema', 'design', 'audio', 'sound', '3d', 'marketing', 'explainer', 'ads', 'shorts']) {
      const target = '/studio/' + id + '/?src=a%20b&src=c#demo';
      expect(publicUrl('/studios/' + id + '?src=a%20b&src=c#demo')).toBe(target);
      expect(publicUrl(target)).toBe(target);
      history.replaceState(null, '', '/studio/studios/' + id + '?src=a%20b&src=c#demo');
      expect(location.href).toBe(origin + target);
      expect(publicUrl(studioHref(target))).toBe(target);
    }
    expect(publicUrl('/studios/tv/projects/p1/canvas/c1?mode=edit#sec')).toBe('/studio/tv/projects/p1/canvas/c1?mode=edit#sec');
    expect(studioHref('/studio/tv/projects/p1/canvas/c1?mode=edit#sec')).toBe('/studios/tv/projects/p1/canvas/c1?mode=edit#sec');
    expect(publicUrl('/mcp-setup?client=cursor')).toBe('/studio/mcp/?client=cursor');
    expect(studioHref('/studio/mcp/?client=cursor')).toBe('/mcp-setup?client=cursor');
    expect(publicUrl('/mcp')).toBe('/studio/_api/site/mcp');

    // Canonical Motion and Design Studio homes round-trip to /studios/* while preserving /design/projects/:id and legacy studios.
    expect(mergedStudioPath('/studios/motion?template=promo')).toBe('/motion/?template=promo');
    expect(internalStudioPath('/motion/?template=promo')).toBe('/studios/motion?template=promo');
    expect(studioHref('/studio/motion/?template=promo')).toBe('/studios/motion?template=promo');
    expect(publicUrl('/studios/design?scene=deck')).toBe('/studio/design/?scene=deck');
    expect(internalStudioPath('/design/?scene=deck')).toBe('/studios/design?scene=deck');
    expect(studioHref('/studio/design/?scene=deck')).toBe('/studios/design?scene=deck');
    expect(publicUrl('/design/projects/proj-123')).toBe('/studio/design/projects/proj-123');
    expect(internalStudioPath('/design/projects/proj-123')).toBe('/design/projects/proj-123');
    expect(studioHref('/studio/design/projects/proj-123')).toBe('/design/projects/proj-123');
    expect(mergedStudioPath('/studios/design/projects/proj-123')).toBe('/design/projects/proj-123');
    for (const [merged, expected] of [
      ['/3d/', '/studios/3d'],
      ['/shorts/', '/studios/shorts'],
      ['/marketing/', '/studios/marketing'],
      ['/explainer/', '/studios/explainer'],
      ['/cinema/', '/cinema/'],
      ['/sound/', '/sound/'],
    ] as const) {
      expect(internalStudioPath(merged)).toBe(expected);
    }
  });

  it('classifies internal URLs by destination', () => {
    expect(publicUrl('/')).toBe('/studio/');
    expect(publicUrl('/explore?x=1#y')).toBe('/studio/explore?x=1#y');
    expect(publicUrl('/studios/game')).toBe('/studio/game/');
    expect(publicUrl(apiUrl('games/1/play/index.html'))).toBe('/studio/_api/site/cloud-api/games/1/play/index.html');
    expect(publicUrl(apiUrl('agent-runtimes'))).toBe('/studio/_api/site/cloud-api/agent-runtimes');
    expect(publicUrl('/connect/config?host=codex')).toBe('/studio/_api/site/connect/config?host=codex');
    expect(publicUrl('/auth/login?returnTo=%2Fexplore')).toBe('/studio/_api/game/auth/login?returnTo=%2Fexplore');
    expect(publicUrl('/editor-assets/a.js')).toBe('/studio-assets/game/abc123/editor-assets/a.js');
    expect(publicUrl('/design-system/brand/favicon.svg')).toBe('/studio-assets/game/abc123/design-system/brand/favicon.svg');
    expect(publicUrl(`${origin}${apiUrl('x')}`)).toBe(`${origin}/studio/_api/site/motion-api/x`);
  });

  it('leaves same-origin public-site pages outside the Studio routes at the root', () => {
    for (const value of ['/pricing', '/pricing/', '/pricing/team', '/about/', '/terms', '/privacy', '/zh/pricing', '/zh-cn/pricing', '/zh-cn/pricing/team', '/ja/pricing/', '/pt-br/pricing', '/careers?team=design', '/cdn-cgi/rum', '/cdn-cgi/rum?', '/cdn-cgi/speculation', `${origin}/pricing/`, `${origin}/pricing/team`, `${origin}/ja/pricing/`, `${origin}/about/`, `${origin}/cdn-cgi/rum`, `${origin}/cdn-cgi/rum?v=1`]) {
      expect(publicUrl(value)).toBe(value);
    }
    expect(publicUrl(`${origin}/explore`)).toBe(`${origin}/studio/explore`);
    expect(publicUrl('/editor/p1#project/p1')).toBe('/studio/editor/p1#project/p1');
  });

  it('keeps public-site links and windows at the root when routing is installed', () => {
    const openMock = vi.fn(() => null);
    Object.assign(window, { open: openMock });
    uninstall = installPublicBaseRouting(host);
    const anchor = document.createElement('a');
    anchor.setAttribute('href', '/terms');
    expect(anchor.getAttribute('href')).toBe('/terms');
    anchor.href = `${origin}/privacy`;
    expect(anchor.getAttribute('href')).toBe(`${origin}/privacy`);
    window.open('/pricing/', '_blank');
    expect(openMock.mock.calls[0][0]).toBe('/pricing/');
  });

  it('keeps the absolute same-origin root link on the public site while the Studio root moves under the prefix', () => {
    const openMock = vi.fn(() => null);
    Object.assign(window, { open: openMock });
    uninstall = installPublicBaseRouting(host);
    const home = document.createElement('a');
    home.setAttribute('href', `${origin}/`);
    expect(home.getAttribute('href')).toBe(`${origin}/`);
    home.href = origin;
    expect(home.getAttribute('href')).toBe(origin);
    window.open(`${origin}/`, '_blank');
    expect(openMock.mock.calls[0][0]).toBe(`${origin}/`);
    const studioHome = document.createElement('a');
    studioHome.setAttribute('href', '/');
    expect(studioHome.getAttribute('href')).toBe('/studio/');
    const explore = document.createElement('a');
    explore.href = `${origin}/explore`;
    expect(explore.getAttribute('href')).toBe(`${origin}/studio/explore`);
    window.history.replaceState(null, '', new URL('/', origin));
    expect(window.location.pathname).toBe('/studio/');
  });

  it('is idempotent and leaves foreign or relative URLs alone', () => {
    for (const value of ['/studio/explore', '/studio', '/studio/_api/site/motion-api/x', '/studio-assets/game/abc123/editor-assets/a.js',
      'https://cdn.example.com/a.png', '//cdn.example.com/a.png', 'blob:abc', 'data:image/png;base64,AA', 'relative/path', '#hash', '?q=1']) {
      expect(publicUrl(value)).toBe(value);
    }
    expect(publicUrl(publicUrl(apiUrl('x')))).toBe('/studio/_api/site/motion-api/x');
  });

  it('reads the address bar without the page prefix', () => {
    window.history.replaceState(null, '', '/studio/editor/p1?x=1#project/p1');
    expect(studioPathname()).toBe('/editor/p1');
    expect(studioHref()).toBe(`${origin}/editor/p1?x=1#project/p1`);
    expect(studioRouterBasename()).toBe('/studio');
  });

  it('builds internal workspace hrefs from the prefixed address bar', () => {
    window.history.replaceState(null, '', '/studio/explore');
    expect(workspacePageHref(window.location.href, { settings: 'account' })).toBe('/settings/account');
  });

  it('pushes prefixed History entries without a router bridge', async () => {
    uninstall = installPublicBaseRouting(host);
    window.history.replaceState(null, '', '/studio/explore');
    await navigateWorkspaceHistory('/settings/account');
    expect(window.location.pathname).toBe('/studio/settings/account');
    window.history.pushState(null, '', '/studio/agent');
    expect(window.location.pathname).toBe('/studio/agent');
    window.history.replaceState(null, '', new URL('/explore', origin));
    expect(window.location.pathname).toBe('/studio/explore');
  });

  it('translates fetch, XMLHttpRequest, EventSource, WebSocket, sendBeacon and window.open', () => {
    const fetchMock = vi.fn(async () => new Response('ok'));
    const openMock = vi.fn(() => null);
    const beaconMock = vi.fn(() => true);
    const constructed: string[] = [];
    class FakeStream { constructor(public url: string | URL) { constructed.push(String(url)); } }
    Object.assign(window, { fetch: fetchMock, open: openMock, EventSource: FakeStream, WebSocket: FakeStream });
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, writable: true, value: beaconMock });
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => {});
    uninstall = installPublicBaseRouting(host);

    void browserRequest(apiUrl('projects'));
    void browserRequest(new URL('/sessions/1/progress', origin));
    void browserRequest(new Request(`${origin}/auth/session`));
    void browserRequest('https://cdn.example.com/a.json');
    expect(fetchMock.mock.calls[0][0]).toBe('/studio/_api/site/motion-api/projects');
    expect(String(fetchMock.mock.calls[1][0])).toBe(`${origin}/studio/_api/site/sessions/1/progress`);
    expect((fetchMock.mock.calls[2][0] as Request).url).toBe(`${origin}/studio/_api/game/auth/session`);
    expect(fetchMock.mock.calls[3][0]).toBe('https://cdn.example.com/a.json');

    new XMLHttpRequest().open('PUT', '/sessions/p/files/a');
    expect(xhrOpen.mock.calls[0][1]).toBe('/studio/_api/site/sessions/p/files/a');

    const stream = new (window as unknown as { EventSource: typeof FakeStream }).EventSource(apiUrl('renders/1/events'));
    new (window as unknown as { WebSocket: typeof FakeStream }).WebSocket('/sessions/ws');
    expect(constructed).toEqual(['/studio/_api/site/motion-api/renders/1/events', '/studio/_api/site/sessions/ws']);
    expect(stream).toBeInstanceOf(FakeStream);

    navigator.sendBeacon(apiUrl('telemetry'));
    expect(beaconMock.mock.calls[0][0]).toBe('/studio/_api/site/motion-api/telemetry');

    window.open(apiUrl('assets/a/versions/v/file'), '_blank');
    window.open('/settings/account');
    window.open('https://pricing.example.com/');
    expect(openMock.mock.calls.map(call => call[0])).toEqual([
      '/studio/_api/site/motion-api/assets/a/versions/v/file',
      '/studio/settings/account',
      'https://pricing.example.com/',
    ]);
  });

  it('translates FontFace sources', () => {
    const sources: unknown[] = [];
    class FakeFontFace { constructor(public family: string, source: unknown) { sources.push(source); } }
    Object.assign(window, { FontFace: FakeFontFace });
    uninstall = installPublicBaseRouting(host);
    const face = new (window as unknown as { FontFace: typeof FakeFontFace }).FontFace('Inter', `url("${apiUrl('projects/p/preview/a.woff2')}")`);
    new (window as unknown as { FontFace: typeof FakeFontFace }).FontFace('Mono', 'url(https://cdn.example.com/m.woff2)');
    expect(sources).toEqual(['url("/studio/_api/site/motion-api/projects/p/preview/a.woff2")', 'url(https://cdn.example.com/m.woff2)']);
    expect(face).toBeInstanceOf(FakeFontFace);
  });

  it('translates element URL attributes and properties only', () => {
    uninstall = installPublicBaseRouting(host);
    const img = document.createElement('img');
    img.setAttribute('src', apiUrl('games/1/play/cover.webp'));
    expect(img.getAttribute('src')).toBe('/studio/_api/site/cloud-api/games/1/play/cover.webp');
    img.src = '/motion-starters/bolt-skills.webp';
    expect(img.getAttribute('src')).toBe('/studio-assets/game/abc123/motion-starters/bolt-skills.webp');
    img.src = '/editor-assets/epm-1.webp';
    expect(img.getAttribute('src')).toBe('/studio-assets/game/abc123/editor-assets/epm-1.webp');
    img.setAttribute('alt', apiUrl('not-a-url'));
    expect(img.getAttribute('alt')).toBe(apiUrl('not-a-url'));

    const anchor = document.createElement('a');
    anchor.setAttribute('href', '/settings/account');
    expect(anchor.getAttribute('href')).toBe('/studio/settings/account');
    anchor.href = '/studio/explore';
    expect(anchor.getAttribute('href')).toBe('/studio/explore');

    const frame = document.createElement('iframe');
    frame.src = apiUrl('projects/p/preview/index.html');
    expect(frame.getAttribute('src')).toBe('/studio/_api/site/motion-api/projects/p/preview/index.html');

    const video = document.createElement('video');
    video.setAttribute('src', '/motion-hover/4564758acd84fd2f.mp4');
    expect(video.getAttribute('src')).toBe('/studio-assets/game/abc123/motion-hover/4564758acd84fd2f.mp4');
    video.setAttribute('poster', apiUrl('assets/a/thumbnail'));
    expect(video.getAttribute('poster')).toBe('/studio/_api/site/motion-api/assets/a/thumbnail');

    const div = document.createElement('div');
    div.setAttribute('src', apiUrl('x'));
    expect(div.getAttribute('src')).toBe(apiUrl('x'));

    expect((window as unknown as { __odAssetUrl: (file: string) => string }).__odAssetUrl('editor-assets/a.js'))
      .toBe('/studio-assets/game/abc123/editor-assets/a.js');
  });

  it('restores every patch', () => {
    const setAttribute = Element.prototype.setAttribute;
    const pushState = History.prototype.pushState;
    uninstall = installPublicBaseRouting(host);
    expect(Element.prototype.setAttribute).not.toBe(setAttribute);
    uninstall();
    uninstall = null;
    expect(Element.prototype.setAttribute).toBe(setAttribute);
    expect(History.prototype.pushState).toBe(pushState);
    expect((window as unknown as { __odAssetUrl?: unknown }).__odAssetUrl).toBeUndefined();
    const img = document.createElement('img');
    img.setAttribute('src', apiUrl('x'));
    expect(img.getAttribute('src')).toBe(apiUrl('x'));
  });

  it('keeps the tracking context on internal API paths when tracking wraps fetch afterwards', () => {
    const fetchMock = vi.fn(async () => new Response('ok'));
    window.fetch = fetchMock;
    window.history.replaceState(null, '', '/studio/explore?tracking_context=22222222-2222-2222-2222-222222222222');
    uninstall = installPublicBaseRouting(host);
    const uninstallTracking = installTrackingContextFetch(window);
    try {
      void browserRequest(apiUrl('projects'));
      expect(fetchMock.mock.calls[0][0]).toBe('/studio/_api/site/motion-api/projects');
    } finally {
      uninstallTracking();
    }
  });
});

describe('built file URLs', () => {
  it('keeps CSS relative, resolves scripts through the hook and leaves HTML to the server', () => {
    expect(renderStudioBuiltUrl('editor-assets/a.woff2', { hostType: 'css' })).toEqual({ relative: true });
    expect(renderStudioBuiltUrl('editor-assets/a.html', { hostType: 'html' })).toBeUndefined();
    const { runtime } = renderStudioBuiltUrl('editor-assets/a.png', { hostType: 'js' }) as { runtime: string };
    const evaluate = (scope: object) => new Function('globalThis', `return ${runtime}`)(scope) as string;
    expect(evaluate({})).toBe('/editor-assets/a.png');
    expect(evaluate({ __odAssetUrl: (file: string) => `/studio-assets/game/abc123/${file}` })).toBe('/studio-assets/game/abc123/editor-assets/a.png');
  });
});

it('restores a project from a bare editor path on both Studio mounts', async () => {
  const { requestedProject } = await import('../motion/workspaceRouting');
  const id = '96d90a40-7393-4041-8aa0-4752f676fadc';
  expect(requestedProject('', '', '/editor/' + id)).toBe(id);
  addMeta();
  expect(requestedProject('', '', '/studio/editor/' + id)).toBe(id);
});
