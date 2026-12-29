import { tvPublicHost, tvPublicHref, tvRoute } from '../../../../shared/tv-route.ts';
import { toPublic } from '../../../../shared/public-base.ts';
import { useEffect } from 'react';
import { RouterProvider } from 'react-router';
import { IconTooltips } from './components/common/IconTooltips';
import { createAppRouter } from './router';
import { parseWorkspacePath } from './router/paths';
import { useAppStore } from './store/useAppStore';
import { registerTrackingLoader } from './tracking/tracert';
import { isStudioEmbed, isStudioPaneEmbed } from './utils/studioEmbed';

registerTrackingLoader(() => import('./tracking/tracert-client'));

let appRouter: ReturnType<typeof createAppRouter> | null = null;
const EMBED_BASE = toPublic('/opentv-app');

function getAppRouter() {
  if (!appRouter) {
    const basename = typeof window !== 'undefined' && window.location.pathname.startsWith(EMBED_BASE)
      ? EMBED_BASE
      : undefined;
    appRouter = createAppRouter(basename);
    // Link, NavLink and useHref share this formatter. Leave history and navigate inside the frame.
    if (basename && isStudioEmbed()) {
      const createHref = appRouter.createHref;
      appRouter.createHref = to => tvPublicHref(createHref(to), basename, tvPublicHost());
    }
  }
  return appRouter;
}

export function App() {
  const router = getAppRouter();

  useEffect(() => {
    if (!isStudioEmbed() || typeof window === 'undefined' || window.self === window.top) return;
    const toRelativePath = (pathname: string) => (
      pathname.startsWith(EMBED_BASE)
        ? pathname.slice(EMBED_BASE.length) || '/'
        : (pathname || '/')
    );

    if (isStudioPaneEmbed()) {
      let lastReported = '';
      const notifyActiveCanvas = (pathname: string) => {
        const parsed = parseWorkspacePath(toRelativePath(pathname));
        if (!parsed?.projectId || !parsed.canvasId || parsed.viewMode !== 'canvas') return;
        const key = `${parsed.projectId}:${parsed.canvasId}`;
        if (key === lastReported) return;
        lastReported = key;
        window.parent.postMessage(
          { type: 'opentv:active-canvas', projectId: parsed.projectId, canvasId: parsed.canvasId },
          window.location.origin,
        );
      };
      notifyActiveCanvas(router.state.location.pathname);
      return router.subscribe((state) => {
        notifyActiveCanvas(state.location.pathname);
      });
    }

    const routePath = ({ pathname, search }: { pathname: string; search: string }) =>
      tvRoute(toRelativePath(pathname) + search).path;
    const notify = (path: string) => {
      window.parent.postMessage({ type: 'opentv:route', path }, window.location.origin);
    };
    notify(routePath(router.state.location));
    const unsubscribe = router.subscribe((state) => {
      if (state.navigation.state === 'idle') notify(routePath(state.location));
    });
    const handleHostMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      const data = event.data as { type?: unknown; path?: unknown } | null;
      if (!data) return;
      if (data.type === 'opentv:refresh-projects') {
        const state = useAppStore.getState();
        void state.refreshProjects();
        if (state.homeTab === 'assets' || toRelativePath(router.state.location.pathname) === '/assets') {
          void state.refreshAllAssets();
        }
        return;
      }
      if (data.type !== 'opentv:navigate' || typeof data.path !== 'string') return;
      const target = tvRoute(data.path).path;
      const currentRel = routePath(window.location);
      if (target !== currentRel) {
        void router.navigate(target, { replace: true });
      }
    };
    window.addEventListener('message', handleHostMessage);
    return () => {
      unsubscribe();
      window.removeEventListener('message', handleHostMessage);
    };
  }, [router]);

  return (
    <>
      <RouterProvider router={router} />
      <IconTooltips />
    </>
  );
}

export default App;
