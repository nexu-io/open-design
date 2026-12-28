import { lazyWithRetry } from '../utils/lazyWithRetry';
import type { HomeTab } from './paths';

export const HomeShell = lazyWithRetry(
  () => import('../components/home/HomeShell').then((m) => ({ default: m.HomeShell })),
  { name: 'HomeShell' },
);
export const HomePage = lazyWithRetry(() => import('../pages/HomePage'), { name: 'HomePage' });
export const RemakePage = lazyWithRetry(() => import('../pages/RemakePage'), { name: 'RemakePage' });
export const InteractiveHubPage = lazyWithRetry(() => import('../pages/InteractiveHubPage'), {
  name: 'InteractiveHubPage',
});
export const ProjectsPage = lazyWithRetry(() => import('../pages/ProjectsPage'), {
  name: 'ProjectsPage',
});
export const AssetsPage = lazyWithRetry(() => import('../pages/AssetsPage'), {
  name: 'AssetsPage',
});
export const McpPage = lazyWithRetry(() => import('../pages/McpPage'), { name: 'McpPage' });
export const PluginsPage = lazyWithRetry(() => import('../pages/PluginsPage'), {
  name: 'PluginsPage',
});
export const UsagePage = lazyWithRetry(() => import('../pages/UsagePage'), { name: 'UsagePage' });
export const CommunityPage = lazyWithRetry(() => import('../pages/CommunityPage'), {
  name: 'CommunityPage',
});
export const SkillsPage = lazyWithRetry(() => import('../pages/SkillsPage'), {
  name: 'SkillsPage',
});
export const SettingsPage = lazyWithRetry(() => import('../pages/SettingsPage'), {
  name: 'SettingsPage',
});
export const NotFoundPage = lazyWithRetry(() => import('../pages/NotFoundPage'), {
  name: 'NotFoundPage',
});

declare const __OPENTV_MOUNTED__: boolean;
const mounted = typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__;
export const PricingPage = mounted ? NotFoundPage : lazyWithRetry(() => import('../pages/PricingPage'), {
  name: 'PricingPage',
});

export const WorkspaceLayout = lazyWithRetry(() => import('../layouts/WorkspaceLayout'), {
  name: 'WorkspaceLayout',
});
export const CanvasPage = lazyWithRetry(() => import('../pages/CanvasPage'), {
  name: 'CanvasPage',
});
export const StoryboardPage = lazyWithRetry(() => import('../pages/StoryboardPage'), {
  name: 'StoryboardPage',
});
export const InteractiveWorkspacePage = lazyWithRetry(
  () => import('../pages/InteractiveWorkspacePage'),
  { name: 'InteractiveWorkspacePage' },
);
export const TemplatePreviewPage = lazyWithRetry(
  () => import('../pages/TemplatePreviewPage'),
  { name: 'TemplatePreviewPage' },
);

const HOME_TAB_PRELOADERS: Record<HomeTab, () => Promise<void>> = {
  home: HomePage.preload,
  remake: RemakePage.preload,
  interactive: InteractiveHubPage.preload,
  projects: ProjectsPage.preload,
  assets: AssetsPage.preload,
  mcp: McpPage.preload,
  plugins: PluginsPage.preload,
  pricing: PricingPage.preload,
  usage: UsagePage.preload,
  academy: CommunityPage.preload,
  featured: CommunityPage.preload,
  challenge: CommunityPage.preload,
  skills: SkillsPage.preload,
};

export function preloadHomeTab(tab: HomeTab): Promise<void> {
  return HOME_TAB_PRELOADERS[tab]?.() ?? Promise.resolve();
}
