// @vitest-environment happy-dom
import { gameShellTarget } from '../utils/gameShell';
import { installMotionLane } from '../utils/motionLaneTestUtils';
import { StrictMode, act, useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, Outlet, RouterProvider, useLocation, useMatches, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  StudioRouterProvider,
  createAppRouter,
  isLocalizedStudioRedirectPath,
  isPricingRedirectPath,
  type AppRouteHandle,
} from './createAppRouter';
import { RESERVED_BACKEND_PREFIXES } from '../../../shared/spa-routes';
import { resolveLegacyQueryRedirect } from './LegacyQueryRedirect';
import { initialLandingPage } from './initialExplore';
import { KeepAliveSlot, useKeepAliveVisited } from './KeepAliveOutlet';
import { ScaledPreviewThumb } from '../design/ScaledPreviewThumb';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { useWorkspaceBlocker } from './useWorkspaceBlocker';
import type { WorkspaceRouteId } from './routeRegistry';
import {
  navigateWorkspaceHistory,
  readLocationWorkspaceSource,
  registerWorkspaceHistoryBridge,
  restoreWorkspaceSource,
  workspaceHistoryIndex,
  writeWorkspaceHistory,
} from '../utils/workspaceHistory';
import { I18nProvider, ensureLocaleLoaded, useI18n } from '../i18n/I18n';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  history.replaceState(null, '', '/');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setCloudFeatureOverridesForTest(null);
  setCachedCloudDisklessMode(null);
  document.head.querySelectorAll('meta[name="od-public-base"]').forEach(node => node.remove());
  resetPublicBaseCache();
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
});

describe('createAppRouter semantic route handles', () => {
  const cases: readonly [string, WorkspaceRouteId, boolean, boolean][] = [
    ['/explore', 'explore', false, true],
    ['/explore/product-films', 'explore', false, true],
    ['/create/text-to-image', 'studio', false, true],
    ['/motion', 'motion', false, true],
    ['/studios/motion', 'agent', true, true],
    ['/short-drama', 'short-drama', false, true],
    ['/cinema', 'cinema', false, true],
    ['/cinema/text-to-video', 'studio', false, true],
    ['/design', 'design', false, true],
    ['/design/prototype', 'design', false, true],
    ['/design/projects/design-1', 'design', false, true],
    ['/studios/design', 'design', false, true],
    ['/studios/design/projects/design-1', 'design', false, true],
    ['/studios/design/deck', 'design', false, true],
    ['/sound', 'studio', false, true],
    ['/sound/speech', 'studio', false, true],
    ['/audio', 'studio', false, true],
    ['/audio/sfx', 'studio', false, true],
    ['/studios/game', 'game', false, true],
    ['/studios/game/text-to-video', 'studio', false, true],
    ['/studios/game/image-to-video', 'studio', false, true],
    ['/game/app', 'game', false, true],
    ['/studios/game/app/explore', 'explore', false, true],
    ['/studios/game/explore', 'explore', false, true],
    ['/game/app/editor/book-1', 'game', false, true],
    ['/studios/game/editor/book-1', 'game', false, true],
    ['/game/play/lantern', 'game', false, true],
    ['/studios/game/play/lantern', 'game', false, true],
    ['/game/app/unknown', 'not-found', false, true],
    ['/Game/app', 'not-found', false, true],
    ['/studios/3d', 'skills', false, true],
    ['/studios/3d/text-to-video', 'studio', false, true],
    ['/scenarios', 'scenarios', false, true],
    ['/scenarios/launch-video', 'scenario', false, true],
    ['/apps', 'apps', false, true],
    ['/apps/drama-ad', 'apps', false, true],
    ['/game', 'game', false, true],
    ['/skills', 'skills', false, true],
    ['/skills/editorial-poster', 'skills', false, true],
    ['/plugins', 'plugins', false, true],
    ['/plugins/motionmaxxing', 'plugins', false, true],
    ['/models/veo-3', 'model-overview', false, true],
    ['/models/fal:fal-ai/suno/v4', 'model-overview', false, true],
    ['/model-hub/gemini-4', 'model-hub', false, true],
    ['/models/hub/gemini-4', 'model-hub', false, true],
    ['/assets', 'assets', true, true],
    ['/assets/asset-1', 'assets', true, true],
    ['/brand-kit', 'brand-kit', false, true],
    ['/brand-kit/mine', 'brand-kit', false, true],
    ['/settings', 'settings', false, true],
    ['/settings/providers', 'settings', false, true],
    ['/settings/channels', 'settings', false, true],
    ['/channels', 'settings', false, true],
    ['/odi', 'odi', false, true],
    ['/mcp-setup', 'mcp', false, true],
    ['/mcp-setup/claude', 'mcp', false, true],
    ['/pricing', 'explore', false, true],
    ['/en/pricing', 'explore', false, true],
    ['/zh-cn/pricing', 'explore', false, true],
    ['/pt-br/pricing', 'explore', false, true],
    ['/Pricing', 'not-found', false, true],
    ['/JA/pricing', 'not-found', false, true],
    ['/en/studios/agent', 'agent', true, true],
    ['/zh-cn/studios/game', 'agent', true, true],
    ['/JA/studios/game', 'not-found', false, true],
    ['/templates', 'templates', false, true],
    ['/editor', 'editor', true, false],
    ['/editor/proj-123', 'editor', true, false],
    ['/404', 'not-found', false, true],
    ['/brand-kits', 'not-found', false, true],
    ['/does-not-exist', 'not-found', false, true],
  ];

  it.each(cases)(
    'matches %s with handle id=%s keepAlive=%s standalone=%s',
    async (pathname, expectedId, expectedKeepAlive, expectedStandalone) => {
      let leafHandle: AppRouteHandle | undefined;
      function Inspector() {
        const matches = useMatches();
        leafHandle = matches.at(-1)?.handle as AppRouteHandle | undefined;
        return null;
      }

      const router = createAppRouter(<Inspector />, {
        memory: true,
        initialEntries: [pathname],
      });
      try {
        await act(async () => root.render(<RouterProvider router={router} />));
        expect(leafHandle).toMatchObject({
          id: expectedId,
          keepAlive: expectedKeepAlive,
          standalone: expectedStandalone,
        });
      } finally {
        router.dispose();
      }
    },
  );

  it('recognizes pricing and localized studio redirect paths so WorkspaceFrame does not rewrite them to /404', () => {
    expect(isPricingRedirectPath('/pricing')).toBe(true);
    expect(isPricingRedirectPath('/pricing/')).toBe(true);
    expect(isPricingRedirectPath('/zh/pricing')).toBe(true);
    expect(isPricingRedirectPath('/ja/pricing')).toBe(true);
    expect(isPricingRedirectPath('/pt-br/pricing')).toBe(true);
    expect(isPricingRedirectPath('/pt-BR/pricing')).toBe(true);
    expect(isPricingRedirectPath('/en/pricing')).toBe(true);
    expect(isPricingRedirectPath('/unknown/pricing')).toBe(false);
    expect(isPricingRedirectPath('/studios/agent')).toBe(false);

    expect(isLocalizedStudioRedirectPath('/en/studios/agent')).toBe(true);
    expect(isLocalizedStudioRedirectPath('/zh/studios/tv')).toBe(true);
    expect(isLocalizedStudioRedirectPath('/ja/studios/game')).toBe(true);
    expect(isLocalizedStudioRedirectPath('/pt-br/studios/tv')).toBe(true);
    expect(isLocalizedStudioRedirectPath('/studios/agent')).toBe(false);
    expect(isLocalizedStudioRedirectPath('/xx/studios/agent')).toBe(false);
  });

  it('redirects localized studio routes in place and updates locale, including merged-site paths', async () => {
    await ensureLocaleLoaded('ja');
    await ensureLocaleLoaded('zh-CN');
    let observedHref = '';
    let observedLocale = '';
    function Probe() {
      const loc = useLocation();
      const { locale } = useI18n();
      observedHref = `${loc.pathname}${loc.search}${loc.hash}`;
      observedLocale = locale;
      return null;
    }

    await act(async () =>
      root.render(
        <I18nProvider initialLocale="en">
          <StudioRouterProvider memory initialEntries={['/ja/studios/game?tab=1#top']}>
            <Probe />
          </StudioRouterProvider>
        </I18nProvider>,
      ),
    );
    expect(observedHref).toBe('/studios/game?tab=1#top');
    expect(observedLocale).toBe('ja');
    expect(workspaceHistoryIndex()).toBe(0);

    // /en/studios/agent normalizes to canonical /agent (and preserves nested chat path)
    await act(async () =>
      root.render(
        <I18nProvider key="agent-direct" initialLocale="ja">
          <StudioRouterProvider memory initialEntries={['/en/studios/agent/chat-1?a=1#h']}>
            <Probe />
          </StudioRouterProvider>
        </I18nProvider>,
      ),
    );
    expect(observedHref).toBe('/agent/chat-1?a=1#h');
    expect(observedLocale).toBe('en');
    expect(workspaceHistoryIndex()).toBe(0);

    // Lowercase zh-cn prefix resolves identically to zh-CN
    await act(async () =>
      root.render(
        <I18nProvider key="zh-cn-direct" initialLocale="en">
          <StudioRouterProvider memory initialEntries={['/zh-cn/studios/game']}>
            <Probe />
          </StudioRouterProvider>
        </I18nProvider>,
      ),
    );
    expect(observedHref).toBe('/studios/game');
    expect(observedLocale).toBe('zh-CN');

    // Unknown localized studio redirects directly to /404 without mutating locale
    await act(async () =>
      root.render(
        <I18nProvider key="unknown-studio" initialLocale="en">
          <StudioRouterProvider memory initialEntries={['/ja/studios/unknown-foo']}>
            <Probe />
          </StudioRouterProvider>
        </I18nProvider>,
      ),
    );
    expect(observedHref).toBe('/404');
    expect(observedLocale).toBe('en');
    expect(workspaceHistoryIndex()).toBe(0);

    document.head.insertAdjacentHTML(
      'beforeend',
      renderPublicBaseMeta({
        origin: location.origin,
        pagePrefix: '/studio',
        apiPrefix: '/studio',
        authPrefix: '/studio',
        assetPrefix: '/studio',
      }),
    );
    resetPublicBaseCache();

    await act(async () =>
      root.render(
        <I18nProvider key="merged" initialLocale="en">
          <StudioRouterProvider memory initialEntries={['/ja/studios/tv/projects/p1/canvas/c1?mode=edit#sec']}>
            <Probe />
          </StudioRouterProvider>
        </I18nProvider>,
      ),
    );
    expect(observedHref).toBe('/tv/projects/p1/canvas/c1?mode=edit#sec');
    expect(workspaceHistoryIndex()).toBe(0);

    await act(async () =>
      root.render(
        <I18nProvider key="merged-agent" initialLocale="ja">
          <StudioRouterProvider memory initialEntries={['/en/studios/agent']}>
            <Probe />
          </StudioRouterProvider>
        </I18nProvider>,
      ),
    );
    expect(observedHref).toBe('/agent');
    expect(observedLocale).toBe('en');
    expect(workspaceHistoryIndex()).toBe(0);
  });

  it('rewrites PricingRedirectRoute hosted upgrade handoff through publicUrl on the merged host', async () => {
    const replaceSpy = vi.fn();
    vi.stubGlobal('location', Object.assign(new URL('/studio/pricing', location.origin), { replace: replaceSpy }));
    document.head.insertAdjacentHTML(
      'beforeend',
      renderPublicBaseMeta({
        origin: location.origin,
        pagePrefix: '/studio',
        apiPrefix: '/studio/_api/site',
        authPrefix: '/studio/_api/game',
        assetPrefix: '/studio-assets/game/b1',
      }),
    );
    resetPublicBaseCache();
    setCachedCloudDisklessMode(true);
    try {
      await act(async () =>
        root.render(
          <I18nProvider initialLocale="en">
            <StudioRouterProvider memory initialEntries={['/ja/pricing']}>
              <div>Shell</div>
            </StudioRouterProvider>
          </I18nProvider>,
        ),
      );
      expect(replaceSpy).toHaveBeenCalledTimes(1);
      const destination = new URL(replaceSpy.mock.calls[0][0], location.origin);
      expect(destination.pathname).toBe('/studio/_api/game/auth/upgrade-handoff');
      expect(destination.searchParams.get('targetPath')).toBe('/ja/pricing');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('matches merged-site /tv and /tv/* routes with tv keepAlive handles', async () => {
    document.head.insertAdjacentHTML(
      'beforeend',
      renderPublicBaseMeta({
        origin: location.origin,
        pagePrefix: '/studio',
        apiPrefix: '/studio',
        authPrefix: '/studio',
        assetPrefix: '/studio',
      }),
    );
    resetPublicBaseCache();

    for (const pathname of ['/tv', '/tv/', '/tv/projects/p1/canvas/c1']) {
      let leafHandle: AppRouteHandle | undefined;
      function Inspector() {
        const matches = useMatches();
        leafHandle = matches.at(-1)?.handle as AppRouteHandle | undefined;
        return null;
      }
      const router = createAppRouter(<Inspector />, { memory: true, initialEntries: [pathname] });
      try {
        await act(async () => root.render(<RouterProvider router={router} />));
        expect(leafHandle, pathname).toMatchObject({ id: 'tv', keepAlive: true, standalone: true });
      } finally {
        router.dispose();
      }
    }
  });

  it('redirects /short-drama to /studios/tv (or /tv/ on merged site) only when opentvCloud is enabled', async () => {
    let observedHref = '';
    let observedState: unknown = null;
    function Probe() {
      const loc = useLocation();
      observedHref = `${loc.pathname}${loc.search}${loc.hash}`;
      observedState = loc.state;
      return null;
    }

    // opentvCloud disabled in cloud mode: stay on /short-drama and resolve legacy ?page=short-drama to /short-drama
    setCachedCloudDisklessMode(true);
    setCloudFeatureOverridesForTest({ opentvCloud: false });
    expect(resolveLegacyQueryRedirect('/', '?page=short-drama&from=legacy#h')).toBe('/short-drama?from=legacy#h');
    await act(async () =>
      root.render(
        <StudioRouterProvider memory initialEntries={['/short-drama?from=nav#s1']}>
          <Probe />
        </StudioRouterProvider>,
      ),
    );
    expect(observedHref).toBe('/short-drama?from=nav#s1');

    // opentvCloud enabled: replace-navigate to /studios/tv preserving search, hash, and state without mounting shell on /short-drama
    setCloudFeatureOverridesForTest({ opentvCloud: true });
    expect(resolveLegacyQueryRedirect('/', '?page=short-drama&from=legacy#h')).toBe('/studios/tv?from=legacy#h');
    const seenShellPaths: string[] = [];
    function ShellProbe() {
      const loc = useLocation();
      seenShellPaths.push(loc.pathname);
      observedHref = `${loc.pathname}${loc.search}${loc.hash}`;
      observedState = loc.state;
      return null;
    }
    await act(async () =>
      root.render(
        <StudioRouterProvider key="enabled" memory initialEntries={['/explore']}>
          <ShellProbe />
        </StudioRouterProvider>,
      ),
    );
    await act(async () => {
      await navigateWorkspaceHistory('/short-drama?from=nav&x=1#s1', false, {
        page: { href: `${location.origin}/explore`, index: 0 },
        settings: null,
      });
    });
    expect(observedHref).toBe('/studios/tv?from=nav&x=1#s1');
    expect(seenShellPaths).not.toContain('/short-drama');
    expect(workspaceHistoryIndex()).toBe(1);
    expect(readLocationWorkspaceSource(observedState)?.href).toBe(`${location.origin}/explore`);

    // opentvCloud enabled with merged-site basename: replace-navigate to /tv/
    document.head.insertAdjacentHTML(
      'beforeend',
      renderPublicBaseMeta({
        origin: location.origin,
        pagePrefix: '/studio',
        apiPrefix: '/studio',
        authPrefix: '/studio',
        assetPrefix: '/studio',
      }),
    );
    resetPublicBaseCache();
    await act(async () =>
      root.render(
        <StudioRouterProvider key="merged-enabled" memory initialEntries={['/short-drama?from=merged#h']}>
          <Probe />
        </StudioRouterProvider>,
      ),
    );
    expect(observedHref).toBe('/tv/?from=merged#h');
    expect(workspaceHistoryIndex()).toBe(0);
  });
});

describe('KeepAliveSlot and useKeepAliveVisited', () => {
  it('retains keepAlive routes with hidden/inert while unmounting non-keepAlive routes, and does not eagerly mount explore on root editor URL', async () => {
    let setActive!: (id: WorkspaceRouteId) => void;
    function Harness() {
      const [activeId, setActiveId] = useState<WorkspaceRouteId>('editor');
      setActive = setActiveId;
      const visited = useKeepAliveVisited(activeId);
      return (
        <>
          <KeepAliveSlot routeId="explore" active={activeId === 'explore'} visited={visited} className="slot-explore">
            <input aria-label="Explore filter" defaultValue="initial" />
          </KeepAliveSlot>
          <KeepAliveSlot routeId="assets" active={activeId === 'assets'} visited={visited} className="slot-assets">
            <input aria-label="Assets filter" defaultValue="initial" />
          </KeepAliveSlot>
          <KeepAliveSlot routeId="settings" active={activeId === 'settings'} visited={visited} className="slot-settings">
            <input aria-label="Settings input" defaultValue="initial" />
          </KeepAliveSlot>
        </>
      );
    }

    await act(async () =>
      root.render(
        <StudioRouterProvider memory initialEntries={['/editor/first#project/first']}>
          <Harness />
        </StudioRouterProvider>,
      ),
    );

    // Cold-loading editor at `/` must not eagerly mount Explore or Assets.
    expect(container.querySelector('.slot-explore')).toBeNull();
    expect(container.querySelector('.slot-assets')).toBeNull();
    expect(container.querySelector('.slot-settings')).toBeNull();

    // Visit Explore and type into it.
    await act(async () => setActive('explore'));
    const exploreSlot = container.querySelector<HTMLElement>('.slot-explore')!;
    expect(exploreSlot.hidden).toBe(false);
    const exploreInput = container.querySelector<HTMLInputElement>('[aria-label="Explore filter"]')!;
    exploreInput.value = 'kept-explore';

    // Visit Settings (non-KeepAlive) — Explore also unmounts when leaving /explore.
    await act(async () => setActive('settings'));
    expect(container.querySelector('.slot-explore')).toBeNull();
    const settingsInput = container.querySelector<HTMLInputElement>('[aria-label="Settings input"]')!;
    settingsInput.value = 'ephemeral';

    // Switch to Assets (KeepAlive) — Settings unmounts; Assets mounts active.
    await act(async () => setActive('assets'));
    expect(container.querySelector('.slot-settings')).toBeNull();
    const assetsSlot = container.querySelector<HTMLElement>('.slot-assets')!;
    expect(assetsSlot.hidden).toBe(false);
    const assetsInput = container.querySelector<HTMLInputElement>('[aria-label="Assets filter"]')!;
    assetsInput.value = 'kept-assets';

    // Return to Settings — Assets stays mounted hidden + inert while Settings mounts fresh.
    await act(async () => setActive('settings'));
    expect(assetsSlot.hidden).toBe(true);
    expect(assetsSlot.getAttribute('aria-hidden')).toBe('true');
    expect(assetsSlot.inert).toBe(true);
    expect(container.querySelector('[aria-label="Assets filter"]')).toBe(assetsInput);
    expect(assetsInput.value).toBe('kept-assets');
    expect(container.querySelector<HTMLInputElement>('[aria-label="Settings input"]')?.value).toBe('initial');
  });

  it('suspends effects via React Activity when suspendWhenHidden is enabled while keeping agent and assets effects alive when hidden', async () => {
    const events: string[] = [];
    let setActive!: (id: WorkspaceRouteId) => void;
    let setExploreOverlayOpen!: (open: boolean) => void;
    let bumpExploreCounter!: () => void;

    function TrackedChild({ id, onExpose }: { id: string; onExpose?: (inc: () => void) => void }) {
      const [count, setCount] = useState(0);
      if (onExpose) onExpose(() => setCount(v => v + 1));
      useEffect(() => {
        events.push(`mount:${id}`);
        return () => {
          events.push(`cleanup:${id}`);
        };
      }, [id]);
      return <span data-tracked={id}>{count}</span>;
    }

    function Harness() {
      const [activeId, setActiveId] = useState<WorkspaceRouteId>('explore');
      const [overlayOpen, setOverlayOpen] = useState(false);
      setActive = setActiveId;
      setExploreOverlayOpen = setOverlayOpen;
      const visited = useKeepAliveVisited(activeId);
      return (
        <>
          <KeepAliveSlot
            routeId="explore"
            active={activeId === 'explore' && !overlayOpen}
            visited={visited}
            keepMounted={activeId === 'explore'}
            suspendWhenHidden
            className="slot-explore"
          >
            <TrackedChild id="explore" onExpose={fn => { bumpExploreCounter = fn; }} />
          </KeepAliveSlot>
          <KeepAliveSlot routeId="agent" active={activeId === 'agent'} visited={visited} className="slot-agent">
            <TrackedChild id="agent" />
          </KeepAliveSlot>
          <KeepAliveSlot routeId="assets" active={activeId === 'assets'} visited={visited} className="slot-assets">
            <TrackedChild id="assets" />
          </KeepAliveSlot>
        </>
      );
    }

    await act(async () =>
      root.render(
        <StudioRouterProvider memory initialEntries={['/explore']}>
          <Harness />
        </StudioRouterProvider>,
      ),
    );

    expect(events).toEqual(['mount:explore']);
    await act(async () => bumpExploreCounter());
    expect(container.querySelector('[data-tracked="explore"]')?.textContent).toBe('1');

    // Covering explore with an overlay suspends its effects via <Activity mode="hidden"> while preserving state.
    await act(async () => setExploreOverlayOpen(true));
    expect(events).toEqual(['mount:explore', 'cleanup:explore']);

    // Dismissing the overlay re-attaches explore's effects and keeps preserved state.
    await act(async () => setExploreOverlayOpen(false));
    expect(events).toEqual(['mount:explore', 'cleanup:explore', 'mount:explore']);
    expect(container.querySelector('[data-tracked="explore"]')?.textContent).toBe('1');

    // Leaving explore for agent unmounts explore cleanly; hiding agent when visiting assets keeps agent's live effects.
    await act(async () => setActive('agent'));
    expect(events).toEqual(['mount:explore', 'cleanup:explore', 'mount:explore', 'cleanup:explore', 'mount:agent']);
    expect(container.querySelector('.slot-explore')).toBeNull();

    await act(async () => setActive('assets'));
    expect(events).toEqual(['mount:explore', 'cleanup:explore', 'mount:explore', 'cleanup:explore', 'mount:agent', 'mount:assets']);
  });

  it('remounts a disposed ScaledPreviewThumb iframe when Activity re-attaches explore effects under an overlay', async () => {
    let setOverlayOpen!: (open: boolean) => void;

    function Harness() {
      const [overlayOpen, setOverlay] = useState(false);
      setOverlayOpen = setOverlay;
      const visited = useKeepAliveVisited('explore');
      return (
        <KeepAliveSlot
          routeId="explore"
          active={!overlayOpen}
          visited={visited}
          keepMounted
          suspendWhenHidden
          className="slot-explore"
        >
          <ScaledPreviewThumb src="/design/raw/demo" title="Demo preview" />
        </KeepAliveSlot>
      );
    }

    vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
    try {
      await act(async () =>
        root.render(
          <StudioRouterProvider memory initialEntries={['/explore']}>
            <Harness />
          </StudioRouterProvider>,
        ),
      );

      const host = container.querySelector<HTMLElement>('.om-design-card-thumb');
      const initialIframe = container.querySelector<HTMLIFrameElement>('iframe');
      expect(initialIframe?.getAttribute('src')).toBe('/design/raw/demo');
      const postMessage = vi.spyOn(initialIframe!.contentWindow!, 'postMessage');

      // Covering explore suspends its effects: the preserved frame stops its rAF/WebGL work.
      await act(async () => setOverlayOpen(true));
      expect(postMessage).toHaveBeenCalledWith({ type: 'om:thumb-dispose' }, '*');

      // Re-attaching effects must mount a live frame instead of reusing the disposed one.
      await act(async () => setOverlayOpen(false));
      const restoredIframe = container.querySelector<HTMLIFrameElement>('iframe');
      expect(restoredIframe).toBeTruthy();
      expect(restoredIframe).not.toBe(initialIframe);
      expect(restoredIframe?.getAttribute('src')).toBe('/design/raw/demo');
      expect(host?.getAttribute('data-loaded')).toBe('false');

      // The fresh frame owns the load wiring again, so the preview resumes revealing content.
      await act(async () => {
        restoredIframe!.dispatchEvent(new Event('load'));
      });
      expect(host?.getAttribute('data-loaded')).toBe('true');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('useWorkspaceBlocker', () => {
  it.each([
    ['/agent/created-chat', '/editor/film'],
    ['/editor/film', '/agent/created-chat?project=film'],
    ['/editor/film', '/agent/created-chat#project/film'],
  ])('guards Back to %s from %s even with matching film or chat IDs', async (destination, source) => {
    const save = vi.fn().mockRejectedValueOnce(new Error('Save refused')).mockResolvedValue(undefined);
    function Guard() {
      useWorkspaceBlocker({
        enabled: true, actingRef: useRef(false), waitForSaves: save, onBlockedError: vi.fn(),
        retainedMotionProjectId: 'film', retainedMotionChatId: 'created-chat',
      });
      return null;
    }
    const router = createAppRouter(<Guard />, {
      memory: true, initialEntries: [destination, source],
    });
    await act(async () => { root.render(<RouterProvider router={router} />); });
    const original = router.state.location.key;
    await act(async () => { await router.navigate(-1); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(router.state.location.key).toBe(original);
    await act(async () => { await router.navigate(-1); });
    expect(save).toHaveBeenCalledTimes(2);
    expect(router.state.location.pathname).toBe(destination);
  });

  it('returns from Settings to the retained no-chat Agent entry but guards a new task at the same URL', async () => {
    const save = vi.fn().mockRejectedValue(new Error('Save refused'));
    function Guard() {
      useWorkspaceBlocker({
        enabled: true, actingRef: useRef(false), waitForSaves: save, onBlockedError: vi.fn(),
        retainedMotionProjectId: 'film', retainedMotionChatId: null,
      });
      return null;
    }
    const router = createAppRouter(<Guard />, { memory: true, initialEntries: ['/agent'] });
    await act(async () => { root.render(<RouterProvider router={router} />); });
    const original = router.state.location.key;
    await act(async () => { await router.navigate('/settings/general'); });
    expect(router.state.location.pathname).toBe('/settings/general');
    await act(async () => { await router.navigate(-1); });
    expect(router.state.location.key).toBe(original);
    expect(save).not.toHaveBeenCalled();
    await act(async () => { await router.navigate('/settings/general'); });
    await act(async () => { await router.navigate('/agent'); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe('/settings/general');
  });


  it('replays Back when opening templates and blocking the POP in one render', async () => {
    const explore = '/explore?medium=video';
    const save = vi.fn().mockResolvedValue(undefined);
    function Guard() {
      useWorkspaceBlocker({ enabled: true, actingRef: useRef(false), waitForSaves: save, onBlockedError: vi.fn() });
      return null;
    }
    const router = createAppRouter(<Guard />, { memory: true, initialEntries: [explore] });
    await act(async () => { root.render(<RouterProvider router={router} />); });
    await act(async () => {
      await router.navigate(explore + '&templates=1');
      await router.navigate(-1);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(router.state.location.search).toBe('?medium=video');
  });

  it('blocks rejected cross-project POP navigation without dropping history stack and proceeds once saves succeed', async () => {
    let shouldFail = true;
    const onError = vi.fn();
    const onProceed = vi.fn();
    let nav!: ReturnType<typeof useNavigate>;
    let currentHref = '';

    function GuardHarness() {
      const loc = useLocation();
      nav = useNavigate();
      currentHref = `${loc.pathname}${loc.search}`;
      const actingRef = useRef(false);
      useWorkspaceBlocker({
        enabled: true,
        actingRef,
        waitForSaves: async () => {
          if (shouldFail) throw new Error('Unsaved edit');
        },
        onBlockedError: onError,
        onProjectChangeProceed: onProceed,
      });
      return <div data-href={currentHref} />;
    }

    await act(async () =>
      root.render(
        <StudioRouterProvider memory initialEntries={['/editor/p1?session=s1#project/p1']}>
          <GuardHarness />
        </StudioRouterProvider>,
      ),
    );

    await act(async () => {
      void nav('/editor/p2?session=s2#project/p2');
    });
    expect(currentHref).toBe('/editor/p2?session=s2');

    // Attempt Back while save rejects — must stay on p2 and surface error.
    await act(async () => {
      void nav(-1);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(currentHref).toBe('/editor/p2?session=s2');
    expect(onError).toHaveBeenCalledWith('Unsaved edit');
    expect(onProceed).not.toHaveBeenCalled();

    // Allow save to succeed and retry Back — must move to p1 and notify proceed after commit.
    shouldFail = false;
    await act(async () => {
      void nav(-1);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(currentHref).toBe('/editor/p1?session=s1');
    expect(onError).toHaveBeenLastCalledWith(null);
    expect(onProceed).toHaveBeenCalledTimes(1);

    // Forward destination (p2) is still preserved.
    await act(async () => {
      void nav(1);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(currentHref).toBe('/editor/p2?session=s2');
  });

  it('cancels an older pending blocked POP when another navigation commits first', async () => {
    let resolveSave!: () => void;
    const onProceed = vi.fn();
    let nav!: ReturnType<typeof useNavigate>;
    let currentHref = '';

    function PendingGuardHarness() {
      const loc = useLocation();
      nav = useNavigate();
      currentHref = `${loc.pathname}${loc.search}`;
      const actingRef = useRef(false);
      useWorkspaceBlocker({
        enabled: true,
        actingRef,
        waitForSaves: () => new Promise<void>(resolve => { resolveSave = resolve; }),
        onBlockedError: () => {},
        onProjectChangeProceed: onProceed,
      });
      return null;
    }

    await act(async () =>
      root.render(
        <StudioRouterProvider memory initialEntries={['/editor/p1?session=s1#project/p1']}>
          <PendingGuardHarness />
        </StudioRouterProvider>,
      ),
    );

    await act(async () => { void nav('/editor/p2?session=s2#project/p2'); });
    await act(async () => { void nav(-1); await new Promise(resolve => setTimeout(resolve, 0)); });
    // Blocked Back keeps the active URL on p2 while saves flush.
    expect(currentHref).toBe('/editor/p2?session=s2');

    // User navigates to a same-project page before the older save flush settles.
    await act(async () => { void nav('/mcp-setup?session=s2&host=codex#project/p2'); });
    expect(currentHref).toBe('/mcp-setup?session=s2&host=codex');

    await act(async () => { resolveSave(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(currentHref).toBe('/mcp-setup?session=s2&host=codex');
    expect(onProceed).not.toHaveBeenCalled();
  });

  it('localizes the active-switch blocked navigation message across locales', async () => {
    await ensureLocaleLoaded('zh-CN');
    const onError = vi.fn();
    let nav!: ReturnType<typeof useNavigate>;

    function ActingGuardHarness() {
      nav = useNavigate();
      const actingRef = useRef(true);
      useWorkspaceBlocker({
        enabled: true,
        actingRef,
        waitForSaves: async () => {},
        onBlockedError: onError,
      });
      return null;
    }

    for (const [locale, expected] of [
      ['en', 'Switching projects. Please try again shortly.'],
      ['zh-CN', '正在切换项目，请稍后重试。'],
    ] as const) {
      onError.mockClear();
      await act(async () =>
        root.render(
          <I18nProvider key={locale} initialLocale={locale}>
            <StudioRouterProvider memory initialEntries={['/editor/p1?session=s1#project/p1', '/editor/p2?session=s2#project/p2']}>
              <ActingGuardHarness />
            </StudioRouterProvider>
          </I18nProvider>,
        ),
      );
      await act(async () => {
        void nav(-1);
        await new Promise(resolve => setTimeout(resolve, 0));
      });
      expect(onError).toHaveBeenCalledWith(expected);
    }
  });
});

describe('navigateWorkspaceHistory async commit ordering', () => {
  it('awaits an asynchronous Data Router navigation before resolving callers', async () => {
    let resolveNav!: () => void;
    const unregister = registerWorkspaceHistoryBridge({
      navigate: to => new Promise<void>(resolve => {
        resolveNav = () => {
          if (typeof to === 'string') history.pushState({ idx: 1 }, '', to);
          resolve();
        };
      }),
      getLocationState: () => null,
      getIndex: () => 0,
    });

    try {
      let committedHref = '';
      const done = navigateWorkspaceHistory('/?session=s2&project=p2#project/p2').then(() => {
        committedHref = location.search;
      });
      await Promise.resolve();
      expect(committedHref).toBe('');
      resolveNav();
      await done;
      expect(committedHref).toBe('?session=s2&project=p2');
    } finally {
      unregister();
    }
  });
});

describe('StudioRouterProvider StrictMode and location.state bridge', () => {
  it('propagates breadcrumb source via location.state and stays alive under StrictMode', async () => {
    let observedHref = '';
    let observedSourceHref: string | null = null;

    function BridgeProbe() {
      const loc = useLocation();
      observedHref = `${loc.pathname}${loc.search}${loc.hash}`;
      observedSourceHref = readLocationWorkspaceSource(loc.state)?.href ?? null;
      return null;
    }

    await act(async () =>
      root.render(
        <StrictMode>
          <StudioRouterProvider memory initialEntries={['/explore']}>
            <BridgeProbe />
          </StudioRouterProvider>
        </StrictMode>,
      ),
    );

    expect(observedHref).toBe('/explore');
    expect(workspaceHistoryIndex()).toBe(0);

    const originHref = `${location.origin}/explore`;
    await act(async () => {
      writeWorkspaceHistory('/mcp-setup?host=codex', false, {
        page: { href: originHref, index: 0 },
        settings: null,
      });
    });

    expect(observedHref).toBe('/mcp-setup?host=codex');
    expect(workspaceHistoryIndex()).toBe(1);
    expect(observedSourceHref).toBe(originHref);

    await act(async () => {
      expect(restoreWorkspaceSource({ href: originHref, index: 0 })).toBe(true);
    });
    expect(observedHref).toBe('/explore');
    expect(workspaceHistoryIndex()).toBe(0);
  });
});

describe('LegacyQueryRedirect', () => {
  it('computes canonical semantic paths for migrated Phase 4a, 4b, and 4c legacy query URLs while preserving orthogonal params and hashes', () => {
    expect(resolveLegacyQueryRedirect('/', '?page=brand-kit&kit=mine&embed=1', '#project/p1')).toBe(
      '/brand-kit/mine?embed=1#project/p1',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=brand-kit')).toBe('/brand-kit');
    expect(resolveLegacyQueryRedirect('/', '?page=mcp&host=claude&setup=manual&embed=1', '#project/p1?t=12')).toBe(
      '/mcp-setup?embed=1&host=claude&setup=manual#project/p1?t=12',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=mcp&templates=1&template=missing')).toBe(
      '/mcp-setup?host=codex&templates=1&template=missing',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=model&model=fal%3Afal-ai%2Fsuno%2Fv4&community=product-films')).toBe(
      '/models/fal%3Afal-ai%2Fsuno%2Fv4?community=product-films',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=model-hub&hub=gemini-4&embed=1')).toBe(
      '/model-hub/gemini-4?embed=1',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=skills&skill=manim&skillCategory=Motion+techniques')).toBe(
      '/skills/manim?category=Motion+techniques',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=skills')).toBe('/skills');

    // Phase 4b — creative studios domain
    expect(resolveLegacyQueryRedirect('/', '?page=assets&asset=a1&version=v2&embed=1', '#project/p1')).toBe(
      '/assets/a1?embed=1&version=v2#project/p1',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=assets')).toBe('/assets');
    expect(resolveLegacyQueryRedirect('/', '?page=scenarios&category=campaign&community=product-films')).toBe(
      '/studios/ads?category=campaign&community=product-films',
    );
    expect(
      resolveLegacyQueryRedirect(
        '/',
        '?page=scenario&scenario=black-friday&run=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee&step=sales-film&mode=agent',
      ),
    ).toBe('/scenarios/black-friday?run=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee&step=sales-film&mode=agent');
    expect(resolveLegacyQueryRedirect('/', '?page=design')).toBe('/studios/design');
    expect(resolveLegacyQueryRedirect('/design/prototype', '')).toBe('/studios/design');
    expect(resolveLegacyQueryRedirect('/design/prototype', '?tab=1', '#h')).toBe('/studios/design?tab=1#h');
    expect(resolveLegacyQueryRedirect('/', '?page=design&scene=deck')).toBe('/studios/design?scene=deck');
    expect(resolveLegacyQueryRedirect('/', '?page=design&scene=projects&designProject=d-1')).toBe(
      '/design/projects/d-1',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=design&scene=deck&designProject=d-1')).toBe(
      '/design/projects/d-1?scene=deck',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=design&scene=image-edit&model=p%3Am')).toBe(
      '/create/image-edit?model=p%3Am',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=cinema')).toBe('/create/text-to-video');
    expect(resolveLegacyQueryRedirect('/', '?page=cinema&scene=text-to-video&model=cloud%3Afilm%2Fv2')).toBe(
      '/create/text-to-video?model=cloud%3Afilm%2Fv2',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=sound&home=1')).toBe('/audio?home=1');
    expect(resolveLegacyQueryRedirect('/', '?page=sound&scene=sfx')).toBe('/audio/sfx');
    expect(resolveLegacyQueryRedirect('/', '?page=audio&scene=music&model=fal%3Asuno')).toBe(
      '/audio/music?model=fal%3Asuno',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=create&scene=text-to-image&embed=1')).toBe(
      '/create/text-to-image?embed=1',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=create&scene=shot-image')).toBe('/create/text-to-image');
    expect(resolveLegacyQueryRedirect('/', '?page=3d&skill=three-js&community=3d-motion')).toBe(
      '/skills/three-js?community=3d-motion',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=3d&scene=text-to-video')).toBe('/create/text-to-video');
    expect(resolveLegacyQueryRedirect('/', '?page=game&scene=text-to-video')).toBe('/create/text-to-video');
    expect(resolveLegacyQueryRedirect('/', '?page=game&scene=image-to-video')).toBe('/create/image-to-video');
    expect(resolveLegacyQueryRedirect('/', '?page=game&game=done')).toBe('/studios/game?game=done');
    expect(resolveLegacyQueryRedirect('/', '?page=shorts')).toBe('/studios/motion');

    // Phase 4c — core surfaces and legacy root/editor entrypoints
    expect(resolveLegacyQueryRedirect('/', '')).toBe('/agent');
    expect(resolveLegacyQueryRedirect('/', '?embed=1')).toBe('/agent?embed=1');
    expect(resolveLegacyQueryRedirect('/', '?utm_source=campaign')).toBe('/agent?utm_source=campaign');
    expect(resolveLegacyQueryRedirect('/', '?template=product-promo')).toBe('/explore?template=product-promo');
    expect(resolveLegacyQueryRedirect('/', '?community=product-films')).toBe('/explore?community=product-films');
    expect(resolveLegacyQueryRedirect('/', '?page=explore&community=product-films&medium=image')).toBe(
      '/explore?community=product-films&medium=image',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=motion&template=missing')).toBe('/studios/motion?template=missing');
    expect(
      resolveLegacyQueryRedirect(
        '/',
        '?page=settings&section=providers&provider=account&entry_from=agent_media_upgrade_go&embed=1',
      ),
    ).toBe('/settings/providers?entry_from=agent_media_upgrade_go&embed=1&provider=account');
    expect(resolveLegacyQueryRedirect('/', '?page=settings&section=mcp&host=claude&setup=manual')).toBe(
      '/settings/mcp?host=claude&setup=manual',
    );
    expect(resolveLegacyQueryRedirect('/', '?page=settings')).toBe('/settings/general');
    expect(resolveLegacyQueryRedirect('/', '?page=editor')).toBe('/editor');
    expect(
      resolveLegacyQueryRedirect('/', '?project=p1&session=s1&embed=1', '#project/p1?v=1&t=12'),
    ).toBe('/editor/p1?session=s1&embed=1#project/p1?v=1&t=12');
    expect(resolveLegacyQueryRedirect('/', '', '#project/p1?t=12')).toBe('/editor/p1#project/p1?t=12');
    expect(resolveLegacyQueryRedirect('/', '?session=s1')).toBe('/editor?session=s1');
    expect(resolveLegacyQueryRedirect('/', '?page=api&tool=openmotion_media_use')).toBe('/studios/game');

    // Root template/hostChrome embeds and incomplete/unknown legacy URLs remain untouched.
    expect(resolveLegacyQueryRedirect('/', '?templates=1&embed=1')).toBeNull();
    expect(resolveLegacyQueryRedirect('/', '?hostChrome=1&templates=1')).toBeNull();
    expect(resolveLegacyQueryRedirect('/', '?page=create&scene=missing')).toBeNull();
    expect(resolveLegacyQueryRedirect('/', '?page=model')).toBeNull();
    expect(resolveLegacyQueryRedirect('/', '?page=model-hub')).toBeNull();
    expect(resolveLegacyQueryRedirect('/', '?page=unknown')).toBeNull();
    expect(resolveLegacyQueryRedirect('/mcp-setup', '?host=claude')).toBeNull();
  });

  it('preloads Create for a fresh visit and respects explicit destinations', () => {
    const root = { pathname: '/', search: '', hash: '' };
    expect(initialLandingPage(root)).toBe('agent');
    expect(initialLandingPage({ ...root, pathname: '/explore' })).toBe('explore');
    expect(initialLandingPage({ ...root, search: '?page=explore' })).toBe('explore');
    expect(initialLandingPage({ ...root, hash: '#project/p1' })).toBeNull();
    expect(initialLandingPage({ ...root, search: '?templates=1' })).toBeNull();
  });

  it('replaces the bookmark and returns to the previous entry on Back', async () => {
    let current = '';
    function Probe() {
      const { pathname, search } = useLocation();
      current = pathname + search;
      return null;
    }
    await act(async () => root.render(
      <StudioRouterProvider memory initialEntries={['/settings']}>
        <Probe />
      </StudioRouterProvider>,
    ));
    await act(() => navigateWorkspaceHistory('/studios/game/app/editor/pinned'));
    expect(current).toBe('/studios/game?game=pinned');
    expect(workspaceHistoryIndex()).toBe(1);
    await act(async () => { expect(restoreWorkspaceSource({ href: '/settings', index: 0 })).toBe(true); });
    expect(current).toBe('/settings');
  });

  it('replaces a legacy query URL in place on mount without growing the history stack', async () => {
    let observed = '';
    function Probe() {
      const loc = useLocation();
      observed = `${loc.pathname}${loc.search}${loc.hash}`;
      return null;
    }

    await act(async () =>
      root.render(
        <StudioRouterProvider
          memory
          initialEntries={['/?page=brand-kit&kit=mine&embed=1&templates=1#project/p1']}
        >
          <Probe />
        </StudioRouterProvider>,
      ),
    );

    expect(observed).toBe('/brand-kit/mine?embed=1&templates=1#project/p1');
    expect(workspaceHistoryIndex()).toBe(0);
  });

  it.each([
    ['/game/app/', '/studios/game'],
    ['/studios/game/app?embed=1#preview', '/studios/game?embed=1#preview'],
    ['/game/app/explore/?lang=ja&tag=one&tag=two#list', '/explore?lang=ja&tag=one&tag=two#list'],
    ['/studios/game/explore', '/explore'],
    ['/studios/game/app/editor/my%20game/?embed=1#project/my%20game', '/studios/game?embed=1&game=my+game#project/my%20game'],
    ['/game/editor/p1?scene=text-to-video&game=old&tag=a&tag=b#x', '/studios/game?tag=a&tag=b&game=p1#x'],
    ['/studios/game/app/editor/p1?templates=1&scene=x&%73cene=y&chat=old&via=a%20b#x', '/studios/game?via=a%20b&game=p1#x'],
    ['/game/play/p1?scene=text-to-video&templates=1', '/studios/game?scene=text-to-video&templates=1&game=p1'],
    ['/game/app/editor/p1', '/studios/game?game=p1'],
    ['/game/play/lantern?mobile=1&lang=de#start', '/studios/game?mobile=1&lang=de&game=lantern#start'],
    ['/studios/game/play/lantern/?mobile=1&lang=de#start', '/studios/game?mobile=1&lang=de&game=lantern#start'],
    ['/game/app?game=&id=old&id=other', '/studios/game?game=old'],
    ['/?page=game&id=X&tab=a&tab=b&next=%2F#play', '/studios/game?tab=a&tab=b&next=%2F&game=X#play'],
    ['/game?id=game-123', '/studios/game?game=game-123'],
    ['/studios/game?id=game-123', '/studios/game?game=game-123'],
    ['/?page=game&id=game-123', '/studios/game?game=game-123'],
    ['/studios/game/?id=game-123', '/studios/game?game=game-123'],
    ['/game?id=legacy&game=explicit&embed=1#preview', '/studios/game?embed=1&game=explicit#preview'],
  ])('redirects legacy game link %s in place', async (initialHref, expectedHref) => {
    let observed = '';
    function Probe() {
      const loc = useLocation();
      observed = `${loc.pathname}${loc.search}${loc.hash}`;
      return null;
    }

    await act(async () =>
      root.render(
        <StudioRouterProvider memory initialEntries={[initialHref]}>
          <Probe />
        </StudioRouterProvider>,
      ),
    );

    expect(observed).toBe(expectedHref);
    expect(workspaceHistoryIndex()).toBe(0);
  });

  it('recognizes runtime-promoted live capability create routes in standalone gate and legacy redirects', async () => {
    const { resolveCapabilityCatalog } = await import('../../../shared/capability-registry');
    const { isStandaloneSpaPath } = await import('../../../shared/spa-routes');
    const { isWorkspaceSettingsPage } = await import('../../../shared/workspace-url');
    const { readWorkspacePage } = await import('../motion/workspacePageRouting');

    // Coming-soon capabilities stay excluded under the default catalog.
    expect(isStandaloneSpaPath('/create/inpainting')).toBe(false);
    expect(isStandaloneSpaPath('/create/upscale-4k')).toBe(false);
    expect(isWorkspaceSettingsPage('?page=create&scene=upscale-4k')).toBe(false);
    expect(resolveLegacyQueryRedirect('/', '?page=create&scene=upscale-4k')).toBeNull();

    // Promoting upscale-4k to live via runtime capabilities unlocks standalone routing and redirects.
    const liveCatalog = resolveCapabilityCatalog([
      { id: 'upscale-4k', status: 'live', channels: { gui: true, mcp: true } },
    ]);
    expect(isStandaloneSpaPath('/create/upscale-4k', '', '', liveCatalog)).toBe(true);
    expect(isStandaloneSpaPath('/create/inpainting', '', '', liveCatalog)).toBe(false);
    expect(isWorkspaceSettingsPage('?page=create&scene=upscale-4k', '', liveCatalog)).toBe(true);
    expect(resolveLegacyQueryRedirect('/', '?page=create&scene=upscale-4k', '', liveCatalog)).toBe('/create/upscale-4k');
    expect(readWorkspacePage('', '', '/create/upscale-4k', liveCatalog).studio?.scene.id).toBe('upscale-4k');
  });

  it.each([
    ['/studios/3d?utm=1', '/explore/3d-motion?utm=1'],
    ['/studios/3d?skill=three-js&utm=1', '/skills/three-js?utm=1'],
    ['/studios/shorts?utm=1', '/studios/motion?utm=1'],
    ['/studios/explainer?utm=1', '/studios/motion?utm=1'],
    ['/studios/marketing?utm=1', '/studios/ads?utm=1'],
    ['/studios/marketing?skill=openmotion-growth-teardown', '/skills/openmotion-growth-teardown'],
    ['/cinema?model=v1', '/create/text-to-video?model=v1'],
    ['/cinema/image-to-video?cinemaTemplate=t1', '/create/image-to-video?cinemaTemplate=t1'],
    ['/studios/cinema/unknown', '/create/text-to-video'],
    ['/scenarios?category=campaign', '/studios/ads?category=campaign'],
    ['/sound', '/audio'],
    ['/sound?home=1&model=suno', '/audio?home=1&model=suno'],
    ['/sound/sfx?utm=1', '/audio/sfx?utm=1'],
    ['/studios/sound/unknown', '/audio'],
    ['/models/hub/happywan?utm=1', '/model-hub/happywan?utm=1'],
    ['/design/projects', '/assets'],
    ['/design/projects?designProject=proj-7&utm=1', '/design/projects/proj-7?utm=1'],
    ['/design/image-edit?model=img1', '/create/image-edit?model=img1'],
    ['/design/slides?utm=1', '/studios/design?utm=1&scene=deck'],
    ['/studios/design/prototype?utm=1', '/studios/design?utm=1'],
    ['/studios/design/deck?utm=1', '/studios/design?utm=1&scene=deck'],
    ['/motion?template=promo', '/studios/motion?template=promo'],
    ['/agent?mode=game&game=g1&view=templates', '/studios/game?game=g1&view=templates'],
    ['/agent?mode=motion&template=promo', '/studios/motion?template=promo'],
    ['/agent?mode=tv&utm=1', '/studios/tv?utm=1'],
  ])('replaces legacy route %s with %s in place while preserving history state', async (source, expected) => {
    let observedHref = '';
    let observedState: unknown = null;
    function Probe() {
      const loc = useLocation();
      observedHref = `${loc.pathname}${loc.search}${loc.hash}`;
      observedState = loc.state;
      return null;
    }

    const router = createAppRouter(<><Probe /><Outlet /></>, { memory: true, initialEntries: ['/explore'] });
    const navState = { from: 'spa-click' };
    try {
      await act(async () => root.render(<RouterProvider router={router} />));
      await act(async () => { await router.navigate(source, { state: navState }); });
      expect(observedHref).toBe(expected);
      expect(observedState).toEqual(navState);
      expect(router.state.historyAction).toBe('REPLACE');
    } finally {
      router.dispose();
    }
  });

  it('respects Tier B exemptions and cloud feature gates on client redirects (including /agent/:chatId, ?chat=, ?prompt=, and merged site)', async () => {
    setCachedCloudDisklessMode(true);
    setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: true, gameStudio: true, opentvCloud: true });

    let observedHref = '';
    function Probe() {
      const loc = useLocation();
      observedHref = `${loc.pathname}${loc.search}${loc.hash}`;
      return null;
    }

    // Cloud `/agent?mode=design` redirects when designStudio & opendesignCloud are enabled
    await act(async () => root.render(
      <StudioRouterProvider memory initialEntries={['/agent?mode=design&scene=slides&utm=1']}><Probe /></StudioRouterProvider>,
    ));
    expect(observedHref).toBe('/studios/design?utm=1&scene=deck');

    // Exemptions must NOT redirect
    for (const exempt of [
      '/design/projects/proj-9',
      '/studios/design/projects/proj-9',
      '/scenarios/black-friday?mode=agent',
      '/studios/tv/projects/p1/canvas/c1',
      '/agent/chat-42?mode=game',
      '/agent?mode=game&chat=chat-42',
      '/agent?mode=game&prompt=build+tetris',
      '/agent?mode=design&scene=image',
      '/agent?mode=research',
    ]) {
      await act(async () => root.render(
        <StudioRouterProvider key={exempt} memory initialEntries={[exempt]}><Probe /></StudioRouterProvider>,
      ));
      expect(observedHref, exempt).toBe(exempt);
    }

    // Disabled flags exempt `/design`, `/studios/design/:htmlScenario`, `/agent?mode=design`, `/agent?mode=game`, `/agent?mode=tv`
    setCloudFeatureOverridesForTest({ designStudio: false, opendesignCloud: false, gameStudio: false, opentvCloud: false });
    for (const gated of ['/design', '/design/deck', '/studios/design/prototype', '/studios/design/deck', '/agent?mode=design', '/agent?mode=game', '/agent?mode=tv']) {
      await act(async () => root.render(
        <StudioRouterProvider key={gated} memory initialEntries={[gated]}><Probe /></StudioRouterProvider>,
      ));
      expect(observedHref, `flagsOff ${gated}`).toBe(gated);
    }

    // Merged-site basename: `/motion/` and `/design/` stay without loops while `/3d/`, `/shorts/`, and `/cinema/` replace to merged targets
    const publicBase = document.createElement('meta');
    publicBase.name = 'od-public-base';
    publicBase.content = '/studio';
    publicBase.dataset.origin = 'https://open-design.ai';
    publicBase.dataset.api = '/studio';
    publicBase.dataset.auth = '/studio';
    publicBase.dataset.assets = '/studio';
    document.head.append(publicBase);
    resetPublicBaseCache();
    setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: true, gameStudio: true, opentvCloud: true });

    try {
      for (const stablePath of ['/motion/', '/design/']) {
        await act(async () => root.render(
          <StudioRouterProvider key={stablePath} memory initialEntries={[stablePath]}><Probe /></StudioRouterProvider>,
        ));
        expect(observedHref, `merged stable ${stablePath}`).toBe(stablePath);
      }
      for (const [legacyMerged, canonicalMerged] of [
        ['/3d/?utm=1', '/explore/3d-motion?utm=1'],
        ['/shorts/?utm=1', '/motion/?utm=1'],
        ['/cinema/?utm=1', '/create/text-to-video?utm=1'],
        ['/design/deck?utm=1', '/design/?utm=1&scene=deck'],
        ['/studios/design/deck?utm=1', '/design/?utm=1&scene=deck'],
        ['/studios/design/prototype?utm=1', '/design/?utm=1'],
        ['/agent?mode=game&game=g1', '/game/?game=g1'],
      ] as const) {
        await act(async () => root.render(
          <StudioRouterProvider key={legacyMerged} memory initialEntries={[legacyMerged]}><Probe /></StudioRouterProvider>,
        ));
        expect(observedHref, `merged redirect ${legacyMerged}`).toBe(canonicalMerged);
      }
    } finally {
      publicBase.remove();
      resetPublicBaseCache();
    }
  });
});

describe('Motion lane navigation', () => {
  beforeEach(installMotionLane);
  afterEach(() => { vi.unstubAllGlobals(); });

  it('waits for saves and keeps the old page mounted if navigation fails', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', Object.assign(new URL('https://game-ogsd.example.test/explore'), { assign }));
    const save = vi.fn().mockRejectedValueOnce(new Error('Not saved')).mockResolvedValue(undefined);
    const error = vi.fn();
    function Harness() {
      useWorkspaceBlocker({ enabled: true, actingRef: useRef(false), waitForSaves: save, onBlockedError: error });
      return <span>{useLocation().pathname}</span>;
    }
    await act(async () => root.render(
      <StudioRouterProvider memory initialEntries={['/explore']}><Harness /></StudioRouterProvider>,
    ));
    await act(async () => navigateWorkspaceHistory('/agent?mode=motion'));
    expect(error).toHaveBeenCalledWith('Not saved');
    expect(assign).not.toHaveBeenCalled();
    await act(async () => navigateWorkspaceHistory('/motion'));
    expect(assign).toHaveBeenCalledWith('/motion?returnTo=%2Fexplore');
    expect(container.textContent).toBe('/explore');
  });

  it('does not refresh a Motion page repeatedly if the gateway returns the Game shell', async () => {
    const replace = vi.fn();
    const path = '/motion?returnTo=%2Fexplore';
    vi.stubGlobal('location', Object.assign(new URL(path, 'https://game-ogsd.example.test'), { replace }));
    await act(async () => root.render(
      <StudioRouterProvider memory initialEntries={[path]}>Workspace</StudioRouterProvider>,
    ));
    expect(replace).not.toHaveBeenCalled();
    expect(container.textContent).toBe('');
  });

  it('replaces the legacy bookmark before mounting the workspace', async () => {
    const replace = vi.fn();
    const href = 'https://game-ogsd.example.test/?page=motion&returnTo=%2Fassets#demo';
    vi.stubGlobal('location', Object.assign(new URL(href), { replace }));
    await act(async () => root.render(
      <StudioRouterProvider memory initialEntries={['/?page=motion&returnTo=%2Fassets#demo']}>Workspace</StudioRouterProvider>,
    ));
    expect(replace).toHaveBeenCalledWith('/motion?returnTo=%2Fassets#demo');
    expect(container.textContent).toBe('');
  });

  it('hands off /studios/motion to the standalone Motion lane without redirect loops', async () => {
    const replace = vi.fn();
    const href = 'https://game-ogsd.example.test/studios/motion?template=promo#top';
    vi.stubGlobal('location', Object.assign(new URL(href), { replace }));
    await act(async () => root.render(
      <StudioRouterProvider memory initialEntries={['/studios/motion?template=promo#top']}>Workspace</StudioRouterProvider>,
    ));
    expect(replace).toHaveBeenCalledWith('/motion?template=promo&returnTo=%2Fexplore#top');
    expect(container.textContent).toBe('');
  });
});

describe('/open template loader', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('resolves /open?type=motion&slug=<slug> to /studios/motion?template=<slug>', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), location.origin);
      if (url.pathname.endsWith('/templates/product-promo')) {
        return Response.json({ id: 'product-promo' });
      }
      return new Response('Not found', { status: 404 });
    }));
    let observed = '';
    function Probe() {
      const loc = useLocation();
      observed = `${loc.pathname}${loc.search}`;
      return null;
    }
    await act(async () => root.render(
      <StudioRouterProvider memory initialEntries={['/open?type=motion&slug=product-promo&embed=1']}>
        <Probe />
      </StudioRouterProvider>,
    ));
    await vi.waitFor(() => expect(observed).toBe('/studios/motion?template=product-promo&embed=1'));
  });
});

describe('Game shell navigation', () => {
  const mcp = '/studios/game?game=project-a&utm_source=local_agent&utm_medium=mcp&utm_campaign=codex&utm_content=game_studio';
  const assign = vi.fn();
  const replace = vi.fn();
  let meta: HTMLMetaElement;

  beforeEach(() => {
    meta = document.createElement('meta');
    meta.name = 'openmotion-runtime';
    meta.dataset.gameShell = '1';
    document.head.append(meta);
    vi.stubGlobal('location', Object.assign(new URL('/settings', location.origin), { assign, replace }));
  });

  afterEach(() => {
    meta.remove();
    vi.unstubAllGlobals();
    assign.mockClear();
    replace.mockClear();
  });

  it.each([false, true])('routes /motion with matching Game and Motion markers (enabled=%s)', async enabled => {
    if (enabled) meta.dataset.motionLane = '1';
    else delete meta.dataset.gameShell;
    vi.stubGlobal('location', Object.assign(new URL('/motion', location.origin), { assign, replace }));
    await act(async () => root.render(
      <StudioRouterProvider memory initialEntries={['/motion']}>Workspace</StudioRouterProvider>,
    ));
    expect(container.textContent).toBe(enabled ? '' : 'Workspace');
    if (enabled) expect(replace).toHaveBeenCalledWith('/motion?returnTo=%2Fexplore');
    else expect(replace).not.toHaveBeenCalled();
  });

  it.each(['/motion', '/motion/assets', '/motion/pricing', '/studios/motion'])(
    'renders the local Studio at %s without returnTo when only Game is mounted',
    async path => {
      vi.stubGlobal('location', Object.assign(new URL(path, location.origin), { assign, replace }));
      await act(async () => root.render(
        <StudioRouterProvider memory initialEntries={[path]}>Workspace</StudioRouterProvider>,
      ));
      expect(container.textContent).toBe('Workspace');
      expect(replace).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
    },
  );

  function Workspace({ save, error = vi.fn() }: { save: () => Promise<void>; error?: (message: string | null) => void }) {
    useWorkspaceBlocker({ enabled: false, actingRef: useRef(false), waitForSaves: save, onBlockedError: error });
    return <Link to={mcp}>{useLocation().pathname}</Link>;
  }

  it.each([
    ['/studios/game', '/studios/game', null],
    ['/studios/game/', '/studios/game/', '/studios/game'],
    ['/studios/game/explore', '/studios/game/explore', '/explore'],
    ['/studios/game/editor/my%20game/', '/studios/game/editor/my%20game/', '/studios/game?game=my+game'],
    ['/studios/game/play/one', '/studios/game/play/one', '/studios/game?game=one'],
    ['/studios/game/app', '/studios/game', '/studios/game'],
    ['/studios/game/app/explore', '/studios/game/explore', '/explore'],
    ['/studios/game/text-to-video', null, '/create/text-to-video'],
    ['/studios/game/image-to-video', null, '/create/image-to-video'],
    ['/studios/game/app/editor/p1', '/studios/game/editor/p1', '/studios/game?game=p1'],
    ['/studios/game/app/play/one', null, null],
    ['/studios/game/editor', null, null],
    ['/studios/game/play', null, null],
    ['/studios/game/shorts', null, null],
    ['/studios/game/future/one', null, null],
    ['/studios/game/editor/a%2Fb', null, null],
    ['/studios/game/play/bad%FF', null, null],
    ['/studios/game/editor/a%20', null, '/studios/game?game=a+'],
    ['/studios/game/editor/%20a', null, '/studios/game?game=+a'],
    ['/studios/game/editor/a%20/', null, '/studios/game?game=a+'],
    ['/studios/game/app/editor/%20a', null, '/studios/game?game=+a'],
    ['/studios/game/play/a%20/', null, '/studios/game?game=a+'],
    ['/studios/game/play/%61', null, '/studios/game?game=a'],
    ['/studios/game/app/editor/a.b', null, '/studios/game?game=a.b'],
  ])('respects document ownership with the switch on and off for %s', (path, mounted, standalone) => {
    const url = new URL(path, location.origin);
    expect(gameShellTarget(url)).toBe(mounted);
    meta.removeAttribute('data-game-shell');
    expect(gameShellTarget(url)).toBeNull();
    expect(resolveLegacyQueryRedirect(path, '')).toBe(standalone);
  });

  it.each(['text-to-video', 'image-to-video'])('redirects legacy game %s scene to /create/%s without leaving the SPA', async scene => {
    const path = '/studios/game/' + scene;
    const expected = '/create/' + scene;
    vi.stubGlobal('location', Object.assign(new URL(path, location.origin), { assign, replace }));
    const save = vi.fn();
    await act(async () => root.render(
      <StudioRouterProvider memory initialEntries={[path]}><Workspace save={save} /></StudioRouterProvider>,
    ));
    expect(container.textContent).toBe(expected);
    await act(async () => navigateWorkspaceHistory('/settings'));
    await act(async () => navigateWorkspaceHistory('/?page=game&scene=' + scene));
    expect(container.textContent).toBe(expected);
    expect(save).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it('keeps MCP links inside the SPA by default', async () => {
    meta.removeAttribute('data-game-shell');
    const save = vi.fn();
    await act(async () => root.render(
      <StudioRouterProvider memory initialEntries={['/settings']}><Workspace save={save} /></StudioRouterProvider>,
    ));
    await act(async () => container.querySelector('a')!.click());
    expect(container.textContent).toBe('/studios/game');
    expect(save).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it('flushes saves before leaving via a Link and keeps the source entry available for Back', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('Save failed')).mockResolvedValue(undefined);
    const error = vi.fn();
    await act(async () => root.render(
      <StudioRouterProvider memory initialEntries={['/settings']}><Workspace save={save} error={error} /></StudioRouterProvider>,
    ));
    await act(async () => container.querySelector('a')!.click());
    expect(error).toHaveBeenCalledWith('Save failed');
    expect(assign).not.toHaveBeenCalled();
    await act(async () => container.querySelector('a')!.click());
    expect(assign).toHaveBeenCalledExactlyOnceWith(mcp);
    expect(replace).not.toHaveBeenCalled();
    expect(container.textContent).toBe('/settings');
    expect(workspaceHistoryIndex()).toBe(0);
    await act(async () => navigateWorkspaceHistory('/studios/game/play/one?lang=de#start', true));
    expect(replace).toHaveBeenCalledExactlyOnceWith('/studios/game/play/one?lang=de#start');
  });

  it.each([
    ['/?page=game&id=old&tag=1&tag=2&next=%2F#play', '/studios/game?tag=1&tag=2&next=%2F&game=old#play'],
    ['/game?id=old', '/studios/game?game=old'],
    ['/game/app/explore?tag=1&tag=2', '/studios/game/explore?tag=1&tag=2'],
    ['/game/app/editor/my%20game?project=a#start', '/studios/game/editor/my%20game?project=a#start'],
    ['/game/play/one?lang=ja#start', '/studios/game/play/one?lang=ja#start'],
    ['/studios/game/app/editor/pinned', '/studios/game/editor/pinned'],
  ])('replaces the legacy bookmark %s without mounting the original workspace', async (source, target) => {
    const url = new URL(source, location.origin);
    expect(resolveLegacyQueryRedirect(url.pathname, url.search, url.hash)).toBe(target);
    await act(async () => root.render(
      <StudioRouterProvider memory initialEntries={[source]}>Workspace</StudioRouterProvider>,
    ));
    expect(container.textContent).toBe('');
    expect(replace).toHaveBeenCalledExactlyOnceWith(target);
    expect(workspaceHistoryIndex()).toBe(0);
  });

  it('hands off mounted editors after navigate and returns to the prior page in one Back', async () => {
    const router = createAppRouter(<span>Workspace</span>, { memory: true, initialEntries: ['/settings'] });
    await act(async () => root.render(<RouterProvider router={router} />));
    const target = '/studios/game/editor/%E6%B8%B8%E6%88%8F?tag=1&tag=2#part';
    await act(async () => router.navigate(target));
    expect(replace).toHaveBeenCalledExactlyOnceWith(target);
    expect(container.textContent).toBe('');
    await act(async () => router.navigate(-1));
    expect(router.state.location.pathname).toBe('/settings');
    expect(container.textContent).toBe('Workspace');
    router.dispose();
  });

  it('replays a blocked Back to a Game entry in place without losing Forward', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const router = createAppRouter(<Workspace save={save} />, { memory: true, initialEntries: [mcp, '/settings'] });
    await act(async () => root.render(<RouterProvider router={router} />));
    await act(async () => router.navigate(-1));
    expect(save).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledExactlyOnceWith(mcp);
    expect(assign).not.toHaveBeenCalled();
    await act(async () => router.navigate(1));
    expect(container.textContent).toBe('/settings');
    router.dispose();
  });

  it('does not reload a misrouted initial document or mount the original Game UI', async () => {
    vi.stubGlobal('location', Object.assign(new URL(mcp, location.origin), { assign, replace }));
    await act(async () => root.render(<StudioRouterProvider memory initialEntries={[mcp]}>Workspace</StudioRouterProvider>));
    expect(container.textContent).toBe('');
    expect(replace).not.toHaveBeenCalled();
  });

  it('leaves adjacent routes alone and honors document navigation before the bridge mounts', async () => {
    for (const path of ['/studios/games', '/game/preview/p1', ...RESERVED_BACKEND_PREFIXES.map(prefix => prefix + '/games'), '/auth', '/?page=settings']) {
      await navigateWorkspaceHistory(path);
    }
    expect(assign).not.toHaveBeenCalled();
    await navigateWorkspaceHistory(mcp);
    expect(assign).toHaveBeenCalledExactlyOnceWith(mcp);
  });
});
