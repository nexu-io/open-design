import { lazy, Suspense, use } from 'react';
import { PortalContainer } from '../productRoot';
import { isCloud } from '../api/cloud';
import { isHostChromeMode } from '../utils/hostChrome';
import {
  Navigate,
  createBrowserRouter,
  useParams,
  type RouteObject,
} from 'react-router';
import { useAppStore } from '../store/useAppStore';
import { loadModuleWithRetry } from '../utils/lazyWithRetry';
import {
  AssetsPage,
  CanvasPage,
  CommunityPage,
  HomePage,
  HomeShell,
  InteractiveHubPage,
  InteractiveWorkspacePage,
  McpPage,
  NotFoundPage,
  PluginsPage,
  PricingPage,
  ProjectsPage,
  RemakePage,
  SettingsPage,
  SkillsPage,
  StoryboardPage,
  TemplatePreviewPage,
  UsagePage,
  WorkspaceLayout,
} from './lazyPages';
import { buildWorkspacePath } from './paths';

// Keep the same composer mounted while moving between home and a bookmark.
// Only local standalone TV still needs its own editor.
function HomeEntry({ remake = false }: { remake?: boolean }) {
  return remake && !isCloud() ? <RemakePage /> : <HomePage />;
}

const LazyRootRouteErrorBoundary = lazy(() =>
  import('../components/common/RootRouteErrorBoundary').then((m) => ({
    default: m.RootRouteErrorBoundary,
  })),
);

function PricingRoute() {
  const enabled = useAppStore(s => s.runtimeConfig.featureFlags.pricingPageEnabled);
  return use(PortalContainer) || isHostChromeMode() || !enabled ? <NotFoundPage /> : <PricingPage />;
}

function ProjectIndexRedirect() {
  const { projectId } = useParams<{ projectId: string }>();
  const project = useAppStore((s) =>
    projectId ? s.projects.find((p) => p.id === projectId) : undefined,
  );
  if (!projectId) {
    return <Navigate to="/" replace />;
  }
  const defaultCanvasId = project?.activeCanvasId ?? project?.canvases?.[0]?.id;
  return <Navigate to={buildWorkspacePath(projectId, 'canvas', defaultCanvasId)} replace />;
}

function RootRouteErrorBoundary() {
  return (
    <Suspense fallback={<div className="otv-route-error" role="alert" data-testid="root-route-error-boundary" />}>
      <LazyRootRouteErrorBoundary />
    </Suspense>
  );
}

export const appRoutes: RouteObject[] = [
  {
    path: '/',
    hydrateFallbackElement: <div className="otv-home-pending" aria-busy="true" />,
    lazy: async () => ({
      Component: (await loadModuleWithRetry(() => import('../layouts/RootLayout'))).RootLayout,
    }),
    ErrorBoundary: RootRouteErrorBoundary,
    children: [
      {
        path: 'settings/:section?',
        element: <SettingsPage />,
      },
      {
        path: 'templates/:templateId/preview',
        element: <TemplatePreviewPage />,
      },
      {
        path: 'projects/:projectId',
        element: <WorkspaceLayout />,
        children: [
          { index: true, element: <ProjectIndexRedirect /> },
          { path: 'canvas/:canvasId?', element: <CanvasPage /> },
          { path: 'storyboard/:canvasId?', element: <StoryboardPage /> },
          { path: 'interactive/:canvasId?', element: <InteractiveWorkspacePage /> },
        ],
      },
      {
        element: <HomeShell />,
        children: [
          { index: true, element: <HomeEntry /> },
          { path: 'remake', element: <HomeEntry remake /> },
          { path: 'interactive', element: <InteractiveHubPage /> },
          { path: 'projects', element: <ProjectsPage /> },
          { path: 'assets', element: <AssetsPage /> },
          { path: 'mcp-hub', element: <McpPage /> },
          { path: 'plugins', element: <PluginsPage /> },
          { path: 'pricing', element: <PricingRoute /> },
          { path: 'usage', element: <UsagePage /> },
          { path: 'academy', element: <CommunityPage mode="academy" /> },
          { path: 'featured', element: <CommunityPage mode="featured" /> },
          { path: 'challenge', element: <CommunityPage mode="challenge" /> },
          { path: 'skills', element: <SkillsPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export function createAppRouter(basename?: string) {
  return createBrowserRouter(appRoutes, { basename });
}
