import { isDeprecatedMergedStudioPath } from '../../../shared/legacy-redirects';
import { htmlCommunityAvailable } from '../utils/htmlCommunityAvailable';
import { mergedStudioPath, specialtyStudios } from '../../../shared/merged-studio-path';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  Navigate,
  Outlet,
  useLocation,
  useNavigationType,
  RouterProvider,
  replace,
  createBrowserRouter,
  createMemoryRouter,
  type RouteObject,
} from 'react-router';
import { useI18n } from '../i18n/I18n';
import { isLocale, type Locale } from '../i18n/manifest';
import { campaignPricingUrl, newCampaignEntryId, productCampaignSource } from '../motion/campaignAttribution';
import { gameShellEnabled, gameShellTarget } from '../utils/gameShell';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { motionLaneEnabled, motionLaneTarget } from '../utils/motionLane';
import { publicUrl, registerStudioRoutes, studioHref, studioPathname, studioRouterBasename } from '../utils/publicBase';
import { recordNewProjectHistoryNavigation, registerWorkspaceHistoryBridge, type WorkspaceLocationState } from '../utils/workspaceHistory';
import { LOCALIZED_MODEL_HUB_SLUGS, MODEL_HUB_LOCALES, localizedModelHubPath } from '../../../shared/localized-model-hub';
import { LocalizedModelHubRoute } from './LocalizedModelHubRoute';
import { LegacyQueryRedirect } from './LegacyQueryRedirect';
import { getRouteDefinition, type WorkspaceRouteId } from './routeRegistry';
import {
  isLocalizedStudioRedirectPath,
  isNotFoundSpaPath,
  isPricingRedirectPath,
  isSpaRoutePath,
  openTemplateTarget,
} from '../../../shared/spa-routes';

export { isLocalizedStudioRedirectPath, isPricingRedirectPath };

// Only the SPA routes move under the merged-site page prefix; public-site pages such as /pricing stay at the root.
registerStudioRoutes(pathname => isSpaRoutePath(pathname, htmlCommunityAvailable()) && !isPricingRedirectPath(pathname));

export type AppRouteHandle = {
  id: WorkspaceRouteId;
  keepAlive: boolean;
  standalone: boolean;
  trackingPage: ReturnType<typeof getRouteDefinition>['trackingPage'];
};

function handleFor(id: WorkspaceRouteId): AppRouteHandle {
  const def = getRouteDefinition(id);
  return {
    id: def.id,
    keepAlive: def.keepAlive,
    standalone: def.standalone,
    trackingPage: def.trackingPage,
  };
}

/**
 * Declarative React Router route tree backed by `workspaceRouteRegistry`.
 * Every semantic path prefix from `shared/spa-routes.ts` plus root `/` renders
 * through the unified App Shell layout while attaching route metadata via `handle`.
 */
const LOCALIZED_STUDIO_PREFIXES: readonly (readonly [string, Locale])[] = [
  ['en', 'en'],
  ['zh', 'zh-CN'],
  ['zh-CN', 'zh-CN'],
  ['zh-cn', 'zh-CN'],
  ['ja', 'ja'],
  ['ko', 'ko'],
  ['de', 'de'],
  ['fr', 'fr'],
  ['es', 'es'],
  ['pt-BR', 'pt-BR'],
  ['pt-br', 'pt-BR'],
  ['it', 'it'],
  ['ru', 'ru'],
  ['tr', 'tr'],
];

function PricingRedirectRoute({ targetLocale }: { targetLocale?: Locale }) {
  const { locale } = useI18n();
  const effectiveLocale = targetLocale ?? locale;
  useEffect(() => {
    const target = campaignPricingUrl(effectiveLocale, productCampaignSource('header_pricing'), newCampaignEntryId());
    const destination = target ? publicUrl(target) : '';
    if (typeof window !== 'undefined' && destination && window.location.href !== destination) {
      window.location.replace(destination);
    }
  }, [effectiveLocale]);
  return null;
}

function LocalizedStudioRedirectRoute({ targetLocale, prefix }: { targetLocale: Locale; prefix: string }) {
  const { pathname, search, hash, state } = useLocation();
  const { setLocale } = useI18n();
  const prefixSegment = `/${prefix}/`;
  const rawStripped = pathname.startsWith(prefixSegment)
    ? pathname.slice(prefix.length + 1)
    : '/agent';
  const stripped = /^\/studios\/agent(?:\/|$)/.test(rawStripped)
    ? rawStripped.slice('/studios'.length)
    : rawStripped;
  const notFound = isNotFoundSpaPath(stripped, search, hash);
  useEffect(() => {
    if (!notFound && isLocale(targetLocale)) setLocale(targetLocale);
  }, [notFound, targetLocale, setLocale]);
  if (notFound) {
    return <Navigate to="/404" replace state={state} />;
  }
  const target = studioRouterBasename() ? mergedStudioPath(stripped) : stripped;
  return <Navigate to={`${target}${search}${hash}`} replace state={state} />;
}

function ShortDramaRedirectRoute() {
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const { search, hash, state } = useLocation();
  if (!opentvCloudEnabled) return null;
  const target = studioRouterBasename() ? mergedStudioPath('/studios/tv') : '/studios/tv';
  return <Navigate to={`${target}${search}${hash}`} replace state={state} />;
}

export function createAppRouteObjects(shellElement: ReactNode): RouteObject[] {
  const leaf = (path: string, id: WorkspaceRouteId, element: ReactNode = null): RouteObject => ({
    path,
    handle: handleFor(id),
    element,
  });

  return [
    {
      path: '/',
      element: gameShellEnabled() ? <GameShellBoundary>{shellElement}</GameShellBoundary> : shellElement,
      children: [
        { index: true, handle: handleFor('agent'), element: <LegacyQueryRedirect /> },
        {
          ...leaf('open', 'not-found'),
          caseSensitive: true,
          async loader({ request }) {
            const target = openTemplateTarget(new URL(request.url).search);
            if (!target) return replace('/404');
            try {
              const { motionApi } = await import('../motion/useWorkspace');
              const detail = await motionApi<{ id: string }>(target.detail, {
                signal: request.signal,
                suppressAuthRecovery: true,
              });
              if (detail.id === target.slug) return replace(studioRouterBasename() ? mergedStudioPath(target.href) : target.href);
            } catch (error) {
              if (request.signal.aborted) throw error;
            }
            return replace('/404');
          },
        },
        leaf('explore', 'explore'),
        leaf('explore/:community', 'explore'),
        ...(htmlCommunityAvailable() ? [
          leaf('html-explore', 'html-community'),
          leaf('html-explore/:id', 'html-community'),
          leaf('html-explore/category/:category', 'html-community'),
          leaf('html-explore/tag/:tag', 'html-community'),
          leaf(':locale/html-explore', 'html-community'),
          leaf(':locale/html-explore/:id', 'html-community'),
          leaf(':locale/html-explore/category/:category', 'html-community'),
          leaf(':locale/html-explore/tag/:tag', 'html-community'),
          leaf('html', 'html-community'),
          leaf('html/:id', 'html-community'),
          leaf('html/category/:category', 'html-community'),
          leaf('html/tag/:tag', 'html-community'),
          leaf(':locale/html', 'html-community'),
          leaf(':locale/html/:id', 'html-community'),
          leaf(':locale/html/category/:category', 'html-community'),
          leaf(':locale/html/tag/:tag', 'html-community'),
          leaf('profile', 'profile'),
          leaf('profile/:tab', 'profile'),
        ] : []),
        leaf('agent', 'agent', <LegacyQueryRedirect />),
        leaf('agent/:chatId', 'agent'),
        leaf('create/:scene', 'studio'),
        ...(motionLaneEnabled() && !studioRouterBasename() ? [] : [
          leaf('motion', studioRouterBasename() ? 'agent' : 'motion', <LegacyQueryRedirect />),
        ]),
        leaf('short-drama', 'short-drama', <ShortDramaRedirectRoute />),
        leaf('cinema', 'cinema', <LegacyQueryRedirect />),
        leaf('cinema/:scene', 'studio', <LegacyQueryRedirect />),
        leaf('design', 'design', <LegacyQueryRedirect />),
        leaf('design/projects/:projectId', 'design'),
        leaf('design/prototype', 'design', <LegacyQueryRedirect />),
        leaf('design/:scene', 'design', <LegacyQueryRedirect />),
        leaf('sound', 'studio', <LegacyQueryRedirect />),
        leaf('sound/:tab', 'studio', <LegacyQueryRedirect />),
        leaf('audio', 'studio'),
        leaf('audio/:tab', 'studio'),
        { ...leaf('game', 'game', <LegacyQueryRedirect />), caseSensitive: true },
        { ...leaf('studios/game', 'game', <LegacyQueryRedirect />), caseSensitive: true },
        ...['game', 'studios/game'].flatMap(base =>
          ([
            [base + '/app', 'game'],
            [base + '/play/:slug', 'game'],
            [base + '/app?/explore', 'explore'],
            [base + '/app?/editor/:slug', 'game'],
          ] as const).map(([path, id]) => ({
            ...leaf(path, id, <LegacyQueryRedirect />),
            caseSensitive: true,
          })),
        ),
        ...(motionLaneEnabled() && !studioRouterBasename() ? [] : [leaf('studios/motion', 'agent')]),
        leaf('studios/design', 'design'),
        leaf('studios/design/projects/:projectId', 'design'),
        leaf('studios/design/:scene', 'design', <LegacyQueryRedirect />),
        leaf('studios/tv', 'tv'),
        leaf('studios/tv/*', 'tv', <LegacyQueryRedirect />),
        leaf('studios/:studioId', 'skills', <LegacyQueryRedirect />),
        leaf('studios/:studioId/:scene', 'studio', <LegacyQueryRedirect />),
        leaf('scenarios', 'scenarios', <LegacyQueryRedirect />),
        leaf('scenarios/:id', 'scenario'),
        leaf('apps', 'apps'),
        leaf('apps/:slug', 'apps'),
        leaf('skills', 'skills'),
        leaf('skills/:id', 'skills'),
        leaf('plugins', 'plugins'),
        leaf('plugins/:skill', 'plugins'),
        ...LOCALIZED_MODEL_HUB_SLUGS.flatMap(slug => [
          ...MODEL_HUB_LOCALES.map(locale => ({
            ...leaf(localizedModelHubPath(locale, slug).slice(1), 'model-hub', <LocalizedModelHubRoute />),
            caseSensitive: true,
          })),
          { ...leaf(`zh/models/${slug}`, 'model-hub', <LocalizedModelHubRoute />), caseSensitive: true },
          { ...leaf(`model-hub/${slug}`, 'model-hub', <LocalizedModelHubRoute />), caseSensitive: true },
          { ...leaf(`models/hub/${slug}`, 'model-hub', <LocalizedModelHubRoute />), caseSensitive: true },
        ]),
        leaf('model-hub', 'model-hub'),
        leaf('model-hub/:id', 'model-hub'),
        leaf('models/hub/:id', 'model-hub', <LegacyQueryRedirect />),
        leaf('models/:id', 'model-overview'),
        leaf('models/*', 'model-overview'),
        leaf('assets', 'assets'),
        leaf('assets/:id', 'assets'),
        leaf('brand-kit', 'brand-kit'),
        leaf('brand-kit/:id', 'brand-kit'),
        leaf('account', 'settings'),
        leaf('account/:section', 'settings'),
        leaf('settings', 'settings'),
        leaf('settings/:section', 'settings'),
        leaf('odi', 'odi'),
        leaf('channels', 'settings'),
        ...(studioRouterBasename() ? [
          leaf('mcp/', 'mcp'),
          leaf('game/:scene', 'studio', <LegacyQueryRedirect />),
          leaf('tv', 'tv'),
          leaf('tv/*', 'tv', <LegacyQueryRedirect />),
          ...specialtyStudios.filter(id => id !== 'game' && id !== 'tv').flatMap(id => [
            leaf(id, 'skills', <LegacyQueryRedirect />),
            leaf(id + '/:scene', 'studio', <LegacyQueryRedirect />),
          ]),
        ] : []),
        leaf('mcp-setup', 'mcp'),
        leaf('mcp-setup/:client', 'mcp'),
        { ...leaf('pricing', 'explore', <PricingRedirectRoute />), caseSensitive: true },
        ...LOCALIZED_STUDIO_PREFIXES.flatMap(([prefix, targetLocale]) => [
          { ...leaf(`${prefix}/studios/*`, 'agent', <LocalizedStudioRedirectRoute targetLocale={targetLocale} prefix={prefix} />), caseSensitive: true },
          { ...leaf(`${prefix}/pricing`, 'explore', <PricingRedirectRoute targetLocale={targetLocale} />), caseSensitive: true },
        ]),
        leaf('templates', 'templates'),
        leaf('editor', 'editor'),
        leaf('editor/:projectId', 'editor'),
        leaf('404', 'not-found'),
        leaf('*', 'not-found'),
      ],
    },
  ];
}

export type AppRouterOptions = {
  memory?: boolean;
  initialEntries?: string[];
};

export function createAppRouter(shellElement: ReactNode, options?: AppRouterOptions) {
  const basename = studioRouterBasename();
  if (!options?.memory && basename) {
    const { pathname, search, hash } = location;
    const relative = pathname.startsWith(basename + '/') ? pathname.slice(basename.length) : pathname;
    if (!isDeprecatedMergedStudioPath(relative)) {
      const canonical = basename + mergedStudioPath(relative);
      if (canonical !== pathname && (pathname.startsWith(basename + '/') || pathname.startsWith('/studios/'))) {
        history.replaceState(history.state, '', canonical + search + hash);
      }
    }
  }
  const routes = createAppRouteObjects(shellElement);
  return options?.memory
    ? createMemoryRouter(routes, { initialEntries: options.initialEntries ?? ['/'] })
    // Under the merged-site page prefix the router matches and links below its basename; without it the basename is unset.
    : createBrowserRouter(routes, { basename: studioRouterBasename() });
}

function GameShellBoundary({ children }: { children: ReactNode }) {
  const route = useLocation();
  const action = useNavigationType();
  const target = gameShellTarget(route);
  const initialKey = useRef(route.key);
  useLayoutEffect(() => {
    if (!target) return;
    // An initial document already served here by a misconfigured gateway
    // must not reload itself. Later navigations have committed a history
    // entry, so replace that entry to preserve Back and Forward.
    if (action === 'POP' && route.key === initialKey.current &&
        target === studioPathname() + location.search + location.hash) return;
    location.replace(publicUrl(target));
  }, [target, action, route.key]);
  return target ? null : children;
}

const ShellSlotContext = createContext<ReactNode>(null);

function ShellSlot() {
  const children = useContext(ShellSlotContext);
  const route = useLocation();
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const target = motionLaneEnabled()
    ? motionLaneTarget(new URL(route.pathname + route.search + route.hash, location.origin), new URL(studioHref()))
    : null;
  useLayoutEffect(() => {
    // Replace direct bookmarks so Back cannot bounce between the alias and the shell.
    if (target && target !== studioPathname() + location.search + location.hash) location.replace(publicUrl(target));
  }, [target]);
  if (target) return null;
  if (
    isPricingRedirectPath(route.pathname)
    || isLocalizedStudioRedirectPath(route.pathname)
    || (opentvCloudEnabled && /^\/short-drama\/?$/.test(route.pathname))
  ) {
    return <Outlet />;
  }
  return (
    <>
      {children}
      <Outlet />
    </>
  );
}

/**
 * Root React Router Data Router provider that connects `workspaceHistory`
 * to the active router instance, stays safe across React StrictMode remounts,
 * and cleans up on unmount.
 */
export function StudioRouterProvider({
  children,
  memory,
  initialEntries,
}: {
  children: ReactNode;
  memory?: boolean;
  initialEntries?: string[];
}) {
  const [router, setRouter] = useState(() => createAppRouter(<ShellSlot />, { memory, initialEntries }));
  const disposedRef = useRef(false);

  useLayoutEffect(() => {
    if (disposedRef.current) {
      disposedRef.current = false;
      setRouter(createAppRouter(<ShellSlot />, { memory, initialEntries }));
      return;
    }

    const memoryKeys: string[] = [router.state.location.key];
    let memoryIdx = 0;
    const readRouterIndex = () => {
      if (memory) return memoryIdx;
      const rrIdx = history.state?.idx;
      if (Number.isSafeInteger(rrIdx) && rrIdx >= 0) return rrIdx;
      return 0;
    };
    const readVisit = (state: unknown) => {
      const locState = state as WorkspaceLocationState | null | undefined;
      return typeof locState?.newProjectVisit === 'number' && Number.isSafeInteger(locState.newProjectVisit)
        ? locState.newProjectVisit
        : null;
    };
    recordNewProjectHistoryNavigation('REPLACE', readRouterIndex(), readVisit(router.state.location.state));
    const unsubscribe = router.subscribe(state => {
      const key = state.location.key;
      if (memory) {
        if (state.historyAction === 'PUSH') {
          memoryKeys.splice(memoryIdx + 1, memoryKeys.length - (memoryIdx + 1), key);
          memoryIdx = memoryKeys.length - 1;
        } else if (state.historyAction === 'REPLACE') {
          memoryKeys[memoryIdx] = key;
        } else if (state.historyAction === 'POP') {
          const found = memoryKeys.indexOf(key);
          if (found >= 0) memoryIdx = found;
        }
      }
      recordNewProjectHistoryNavigation(state.historyAction, readRouterIndex(), readVisit(state.location.state));
    });

    const unregister = registerWorkspaceHistoryBridge({
      navigate: (to, options) => {
        if (typeof to === 'number') {
          return Promise.resolve(router.navigate(to)).then(() => undefined);
        }
        return Promise.resolve(
          router.navigate(studioRouterBasename() ? mergedStudioPath(to) : to, {
            replace: options?.replace,
            state: options?.state as WorkspaceLocationState | undefined,
          }),
        ).then(() => undefined);
      },
      getLocationState: () => router.state.location.state,
      getIndex: readRouterIndex,
    });

    return () => {
      unsubscribe?.();
      unregister();
      router.dispose();
      disposedRef.current = true;
    };
  }, [router, memory]);

  return (
    <ShellSlotContext.Provider value={children}>
      <RouterProvider router={router} />
    </ShellSlotContext.Provider>
  );
}
