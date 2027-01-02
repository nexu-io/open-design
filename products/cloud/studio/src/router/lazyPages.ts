import type { ComponentType } from 'react';
import { ensureActiveLocaleNamespaces, type I18nNamespace } from '../i18n/messages';
import { readWorkspacePage } from '../motion/workspacePageRouting';
import { isPricingRedirectPath } from '../../../shared/spa-routes';
import { lazyWithChunkReload } from '../utils/chunkReload';
import { isCloudFeatureEnabled } from '../utils/cloudFeatures';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { cachedPageImport, loadExplorePage, loadSuperAgentPage } from './pageImports';
import { isDesignStudioCloudActive, resolveActiveWorkspaceRoute } from './routeRegistry';

/**
 * Canonical source paths (relative to `studio/src/`) for lazy-loaded workspace
 * surfaces and overlays. Shared with `shellBoundary.test.ts` and
 * `scripts/check-routing.ts` so the static shell boundary guard stays aligned.
 */
export const LAZY_PAGE_MODULE_PATHS = [
  'motion/ExploreStudios.tsx',
  'super-agent/SuperAgentWorkspace.tsx',
  'motion/html-community/HtmlCommunityPage.tsx',
  'motion/profile/ProfilePage.tsx',
  'motion/MotionStudioPage.tsx',
  'motion/CinemaStudioPage.tsx',
  'motion/CreativeWorkspace.tsx',
  'design/scenes/DesignScenePage.tsx',
  'design/DesignProjectEditor.tsx',
  'opendesign/OpenDesignStudioSurface.tsx',
  'scenario/ScenarioHub.tsx',
  'scenario/ScenarioWorkspace.tsx',
  'apps/WorkflowAppPage.tsx',
  'motion/game/GameStudio.tsx',
  'motion/TvStudioPage.tsx',
  'motion/AssetsPage.tsx',
  'motion/SkillsPage.tsx',
  'motion/PluginsPage.tsx',
  'motion/ModelOverview.tsx',
  'motion/ModelHub.tsx',
  'motion/SettingsCenter.tsx',
  'motion/ChannelSettings.tsx',
  'motion/McpConnectionPage.tsx',
  'motion/BrandKitPage.tsx',
  'motion/TemplateLibraryOverlay.tsx',
  'motion/NotFoundPage.tsx',
  'motion/AssetAccessNoticePage.tsx',
  'motion/DesktopUpdatePrompt.tsx',
  'motion/MobileEditorDesktopGuide.tsx',
] as const;

const communityNamespaces = ['core', 'super-agent', 'game', 'settings', 'scenario'] as const;

export const LAZY_PAGE_I18N_MANIFEST: Record<typeof LAZY_PAGE_MODULE_PATHS[number], readonly I18nNamespace[]> = {
  'motion/ExploreStudios.tsx': ['skills', 'design'],
  'super-agent/SuperAgentWorkspace.tsx': ['super-agent', 'game', 'settings'],
  'motion/html-community/HtmlCommunityPage.tsx': communityNamespaces,
  'motion/profile/ProfilePage.tsx': communityNamespaces,
  'motion/MotionStudioPage.tsx': ['assets', 'skills'],
  'motion/CinemaStudioPage.tsx': ['assets', 'skills'],
  'motion/CreativeWorkspace.tsx': ['assets', 'game', 'super-agent'],
  'design/scenes/DesignScenePage.tsx': ['design'],
  'design/DesignProjectEditor.tsx': ['design', 'super-agent'],
  'opendesign/OpenDesignStudioSurface.tsx': ['design', 'super-agent'],
  'scenario/ScenarioHub.tsx': ['scenario'],
  'scenario/ScenarioWorkspace.tsx': ['scenario', 'assets'],
  'apps/WorkflowAppPage.tsx': ['assets'],
  'motion/game/GameStudio.tsx': ['game', 'super-agent'],
  'motion/TvStudioPage.tsx': [],
  'motion/AssetsPage.tsx': ['assets', 'game', 'super-agent'],
  'motion/SkillsPage.tsx': ['skills', 'assets'],
  'motion/PluginsPage.tsx': ['mcp', 'skills', 'settings', 'assets'],
  'motion/ModelOverview.tsx': ['model-hub'],
  'motion/ModelHub.tsx': ['model-hub', 'game'],
  'motion/SettingsCenter.tsx': ['settings', 'super-agent'],
  'motion/ChannelSettings.tsx': ['settings', 'super-agent'],
  'motion/McpConnectionPage.tsx': ['mcp', 'settings'],
  'motion/BrandKitPage.tsx': ['settings'],
  'motion/NotFoundPage.tsx': [],
  'motion/AssetAccessNoticePage.tsx': [],
  'motion/DesktopUpdatePrompt.tsx': ['settings'],
  'motion/MobileEditorDesktopGuide.tsx': ['editor'],
  'motion/TemplateLibraryOverlay.tsx': ['mcp', 'settings'],
};

export type LazyPageKey =
  | 'agent'
  | 'explore'
  | 'htmlCommunity'
  | 'profile'
  | 'motion'
  | 'cinema'
  | 'creative'
  | 'design'
  | 'designEditor'
  | 'opendesignCloud'
  | 'scenarioHub'
  | 'scenario'
  | 'workflowApps'
  | 'game'
  | 'tv'
  | 'assets'
  | 'skills'
  | 'plugins'
  | 'modelOverview'
  | 'modelHub'
  | 'settings'
  | 'channels'
  | 'mcp'
  | 'brandKit'
  | 'connectionDialog'
  | 'desktopUpdate'
  | 'mobileEditorGuide'
  | 'notFound'
  | 'assetAccess';

const preloaders = new Map<LazyPageKey, () => Promise<unknown>>();
const pageI18nNamespaces = new Map<LazyPageKey, readonly I18nNamespace[]>();

function shouldSkipPrefetch(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return Boolean(connection?.saveData);
}

function lazyPage<T extends ComponentType<any>>(
  key: LazyPageKey,
  importer: () => Promise<{ default: T }>,
  namespaces: readonly I18nNamespace[] = [],
) {
  let pending: Promise<{ default: T }> | null = null;
  if (namespaces.length) pageI18nNamespaces.set(key, namespaces);
  const load = () => {
    // Load the active locale's route namespace in parallel with the route JS chunk
    // so first paint of every lazy route is localized without waiting for an extra RTT.
    const localePromise = namespaces.length
      ? ensureActiveLocaleNamespaces(namespaces).catch(() => {})
      : Promise.resolve();
    if (!pending) {
      pending = importer().catch(error => {
        pending = null;
        throw error;
      });
    }
    return Promise.all([pending, localePromise]).then(([module]) => module);
  };
  preloaders.set(key, load);
  return lazyWithChunkReload(load);
}

/** Warm a single lazy page chunk on user navigation intent (hover / focus). */
export function preloadWorkspacePage(key: LazyPageKey): void {
  if (shouldSkipPrefetch()) return;
  const load = preloaders.get(key);
  if (!load) return;
  void load().catch(() => {});
}

function cloudDesignFeatureFlags() {
  return {
    designStudioEnabled: isCloudFeatureEnabled('designStudio'),
    cloudDiskless: getCachedCloudDisklessMode(),
    opendesignCloudEnabled: isCloudFeatureEnabled('opendesignCloud'),
  };
}

/**
 * Resolve the lazy page chunk key for an initial URL using the canonical
 * `readWorkspacePage` + `resolveActiveWorkspaceRoute` tables so initial route
 * preloading cannot drift from `RouteViewport`.
 */
export function resolveInitialRoutePreloadKey(pathname: string, search: string, hash = ''): LazyPageKey | null {
  if (isPricingRedirectPath(pathname)) return null;
  return initialPageKey(readWorkspacePage(search, hash, pathname), search);
}

function initialPageKey(page: ReturnType<typeof readWorkspacePage>, search: string): LazyPageKey | null {
  if (new URLSearchParams(search).get('hostChrome') === '1') return null;
  const route = resolveActiveWorkspaceRoute(page, {
    templatesPage: page.templates,
    standaloneMcp: page.settings === 'mcp' && !page.mcpInSettings,
  });
  switch (route.id) {
    case 'not-found': return 'notFound';
    case 'asset-access': return 'assetAccess';
    case 'explore': return 'explore';
    case 'html-community': return 'htmlCommunity';
    case 'profile': return 'profile';
    case 'agent':
    case 'game':
      // RouteViewport mounts LazySuperAgentWorkspace for both agent and game routes.
      return 'agent';
    case 'tv': return 'tv';
    case 'assets': return 'assets';
    case 'skills':
      // RouteViewport renders LazyScenarioHub for the ads specialty and LazySkillsPage otherwise.
      return page.specialty?.id === 'ads' && !page.skills ? 'scenarioHub' : 'skills';
    case 'plugins': return 'plugins';
    case 'design':
      if (isDesignStudioCloudActive({
        ...cloudDesignFeatureFlags(),
        designScene: Boolean(page.designScene),
        templatesPage: page.templates,
        settings: Boolean(page.settings),
      })) return 'agent';
      return page.designProject ? 'designEditor' : 'design';
    case 'brand-kit': return 'brandKit';
    case 'odi': return 'channels';
    case 'settings': return 'settings';
    case 'mcp': return 'mcp';
    case 'motion': return 'motion';
    case 'cinema': return 'cinema';
    case 'model-hub': return 'modelHub';
    case 'model-overview': return 'modelOverview';
    case 'scenarios': return 'scenarioHub';
    case 'scenario': return 'scenario';
    case 'apps': return 'workflowApps';
    case 'studio': return 'creative';
    case 'short-drama':
    case 'templates':
    case 'editor':
      return null;
  }
}

export const EDITOR_I18N_NAMESPACES: readonly I18nNamespace[] = ['editor', 'settings', 'super-agent', 'mcp', 'assets'];

/**
 * Resolve the route-specific i18n namespaces needed before first paint for an
 * initial URL so `main.tsx` downloads `core` plus only the active route's
 * namespace chunks instead of every feature dictionary across Studio.
 */
export function resolveInitialI18nNamespaces(pathname: string, search: string, hash = ''): readonly I18nNamespace[] {
  if (isPricingRedirectPath(pathname)) return [];
  const page = readWorkspacePage(search, hash, pathname);
  const key = initialPageKey(page, search);
  if (key) {
    const namespaces = pageI18nNamespaces.get(key) ?? [];
    // The cloud agent embeds Design, whose labels must also be ready at first paint.
    return key === 'agent' && page.designScene ? [...namespaces, 'design'] : namespaces;
  }
  const route = resolveActiveWorkspaceRoute(page, {
    templatesPage: page.templates,
    standaloneMcp: page.settings === 'mcp' && !page.mcpInSettings,
  });
  return route.id === 'editor' ? EDITOR_I18N_NAMESPACES : [];
}

/**
 * Eagerly start loading the active route's lazy chunk in parallel with locale
 * hydration and React boot so the initial page does not serialize behind
 * `ensureLocaleNamespaces` or `LegacyQueryRedirect`.
 */
export function preloadInitialRouteForLocation(pathname: string, search: string, hash = ''): void {
  const key = resolveInitialRoutePreloadKey(pathname, search, hash);
  if (!key) return;
  const load = preloaders.get(key);
  if (load) void load().catch(() => {});
}

/** Map a top-bar studio or navigation id to its lazy chunk(s) and warm them. */
export function preloadStudioRoute(target: string): void {
  if (target === 'explore') { preloadWorkspacePage('explore'); return; }
  if (target === 'html-community') { preloadWorkspacePage('htmlCommunity'); return; }
  if (target === 'profile') { preloadWorkspacePage('profile'); return; }
  if (target === 'design') {
    // A nav/hover intent carries no page state; treat it as a Design surface.
    const designInsideCloudAgent = isDesignStudioCloudActive({
      ...cloudDesignFeatureFlags(),
      designScene: true,
      templatesPage: false,
      settings: false,
    });
    if (!designInsideCloudAgent) preloadWorkspacePage('design');
    preloadWorkspacePage('agent');
    return;
  }
  if (target === 'cinema') { preloadWorkspacePage('cinema'); return; }
  if (target === 'agent' || target === 'game' || target === 'motion') { preloadWorkspacePage('agent'); return; }
  if (target === 'tv') { preloadWorkspacePage('tv'); return; }
  if (target === 'ads') { preloadWorkspacePage('scenarioHub'); return; }
  if (target === 'workflows') { preloadWorkspacePage('scenarioHub'); preloadWorkspacePage('scenario'); return; }
  if (target === 'apps') { preloadWorkspacePage('workflowApps'); return; }
  if (target === 'mcp') { preloadWorkspacePage('mcp'); return; }
  if (target === 'assets') { preloadWorkspacePage('assets'); return; }
  if (target === 'brand-kit') { preloadWorkspacePage('brandKit'); return; }
  if (target === 'settings') { preloadWorkspacePage('settings'); return; }
  if (target === 'odi' || target === 'channels') { preloadWorkspacePage('channels'); return; }
  if (target === 'skills') { preloadWorkspacePage('skills'); return; }
  if (target === 'plugins') { preloadWorkspacePage('plugins'); return; }
  preloadWorkspacePage('creative');
}

/** Preload all lazy workspace page chunks (used by tests to avoid transform-time suspense races). */
export function preloadAllWorkspacePages(): Promise<unknown[]> {
  return Promise.all([
    ...Array.from(preloaders.values(), load => load()),
    import('../motion/AssetsPage').then(module => module.preloadAssetsPageSubsurfaces()),
  ]);
}

export const LazyExploreStudios = lazyPage('explore', loadExplorePage, LAZY_PAGE_I18N_MANIFEST['motion/ExploreStudios.tsx']);

export const LazyHtmlCommunityPage = lazyPage('htmlCommunity', () =>
  import('../motion/html-community/HtmlCommunityPage').then(module => ({ default: module.HtmlCommunityPage })),
LAZY_PAGE_I18N_MANIFEST['motion/html-community/HtmlCommunityPage.tsx']);

export const LazyProfilePage = lazyPage('profile', () =>
  import('../motion/profile/ProfilePage').then(module => ({ default: module.ProfilePage })),
LAZY_PAGE_I18N_MANIFEST['motion/profile/ProfilePage.tsx']);

export const LazySuperAgentWorkspace = lazyPage('agent', loadSuperAgentPage, LAZY_PAGE_I18N_MANIFEST['super-agent/SuperAgentWorkspace.tsx']);

export const LazyMotionStudioPage = lazyPage('motion', () =>
  import('../motion/MotionStudioPage').then(module => ({ default: module.MotionStudioPage })),
LAZY_PAGE_I18N_MANIFEST['motion/MotionStudioPage.tsx']);

export const LazyCinemaStudioPage = lazyPage('cinema', () =>
  import('../motion/CinemaStudioPage').then(module => ({ default: module.CinemaStudioPage })),
LAZY_PAGE_I18N_MANIFEST['motion/CinemaStudioPage.tsx']);

export const LazyCreativeWorkspace = lazyPage('creative', () =>
  import('../motion/CreativeWorkspace').then(module => ({ default: module.CreativeWorkspace })),
LAZY_PAGE_I18N_MANIFEST['motion/CreativeWorkspace.tsx']);

export const LazyDesignScenePage = lazyPage('design', () =>
  import('../design/scenes/DesignScenePage').then(module => ({ default: module.DesignScenePage })),
LAZY_PAGE_I18N_MANIFEST['design/scenes/DesignScenePage.tsx']);

export const LazyDesignProjectEditor = lazyPage('designEditor', () =>
  import('../design/DesignProjectEditor').then(module => ({ default: module.DesignProjectEditor })),
LAZY_PAGE_I18N_MANIFEST['design/DesignProjectEditor.tsx']);

export const LazyOpenDesignStudioSurface = lazyPage('opendesignCloud', () =>
  import('../opendesign/OpenDesignStudioSurface'),
LAZY_PAGE_I18N_MANIFEST['opendesign/OpenDesignStudioSurface.tsx']);

export const LazyScenarioHub = lazyPage('scenarioHub', () =>
  import('../scenario/ScenarioHub').then(module => ({ default: module.ScenarioHub })),
LAZY_PAGE_I18N_MANIFEST['scenario/ScenarioHub.tsx']);

export const LazyScenarioWorkspace = lazyPage('scenario', () =>
  import('../scenario/ScenarioWorkspace').then(module => ({ default: module.ScenarioWorkspace })),
LAZY_PAGE_I18N_MANIFEST['scenario/ScenarioWorkspace.tsx']);

export const LazyWorkflowAppPage = lazyPage('workflowApps', () =>
  import('../apps/WorkflowAppPage').then(module => ({ default: module.WorkflowAppPage })),
LAZY_PAGE_I18N_MANIFEST['apps/WorkflowAppPage.tsx']);

export const LazyGameStudio = lazyPage('game', () =>
  import('../motion/game/GameStudio').then(module => ({ default: module.GameStudio })),
LAZY_PAGE_I18N_MANIFEST['motion/game/GameStudio.tsx']);

export const LazyTvStudioPage = lazyPage('tv', () =>
  import('../motion/TvStudioPage').then(module => ({ default: module.TvStudioPage })),
LAZY_PAGE_I18N_MANIFEST['motion/TvStudioPage.tsx']);

export const LazyAssetsPage = lazyPage('assets', () =>
  import('../motion/AssetsPage').then(module => ({ default: module.AssetsPage })),
LAZY_PAGE_I18N_MANIFEST['motion/AssetsPage.tsx']);

export const LazySkillsPage = lazyPage('skills', () =>
  import('../motion/SkillsPage').then(module => ({ default: module.SkillsPage })),
LAZY_PAGE_I18N_MANIFEST['motion/SkillsPage.tsx']);

export const LazyPluginsPage = lazyPage('plugins', () =>
  import('../motion/PluginsPage').then(module => ({ default: module.PluginsPage })),
LAZY_PAGE_I18N_MANIFEST['motion/PluginsPage.tsx']);

export const LazyModelOverview = lazyPage('modelOverview', () =>
  import('../motion/ModelOverview').then(module => ({ default: module.ModelOverview })),
LAZY_PAGE_I18N_MANIFEST['motion/ModelOverview.tsx']);

export const LazyModelHub = lazyPage('modelHub', () =>
  import('../motion/ModelHub').then(module => ({ default: module.ModelHub })),
LAZY_PAGE_I18N_MANIFEST['motion/ModelHub.tsx']);

export const LazySettingsCenter = lazyPage('settings', () =>
  import('../motion/SettingsCenter').then(module => ({ default: module.SettingsCenter })),
LAZY_PAGE_I18N_MANIFEST['motion/SettingsCenter.tsx']);

export const LazyChannelSettings = lazyPage('channels', () =>
  import('../motion/ChannelSettings').then(module => ({ default: module.ChannelSettings })),
LAZY_PAGE_I18N_MANIFEST['motion/ChannelSettings.tsx']);

export const LazyMcpConnectionPage = lazyPage('mcp', () =>
  import('../motion/McpConnectionPage').then(module => ({ default: module.McpConnectionPage })),
LAZY_PAGE_I18N_MANIFEST['motion/McpConnectionPage.tsx']);

export const LazyBrandKitPage = lazyPage('brandKit', () =>
  import('../motion/BrandKitPage').then(module => ({ default: module.BrandKitPage })),
LAZY_PAGE_I18N_MANIFEST['motion/BrandKitPage.tsx']);

export const LazyTemplateLibraryDialog = lazyPage('connectionDialog', () =>
  import('../motion/TemplateLibraryOverlay').then(module => ({ default: module.TemplateLibraryDialog })),
LAZY_PAGE_I18N_MANIFEST['motion/TemplateLibraryOverlay.tsx']);

export const LazyNotFoundPage = lazyPage('notFound', () =>
  import('../motion/NotFoundPage').then(module => ({ default: module.NotFoundPage })),
);

export const LazyAssetAccessNoticePage = lazyPage('assetAccess', () =>
  import('../motion/AssetAccessNoticePage').then(module => ({ default: module.AssetAccessNoticePage })),
);

export const LazyDesktopUpdatePrompt = lazyPage('desktopUpdate', () =>
  import('../motion/DesktopUpdatePrompt').then(module => ({ default: module.DesktopUpdatePrompt })),
LAZY_PAGE_I18N_MANIFEST['motion/DesktopUpdatePrompt.tsx']);

export const LazyMobileEditorDesktopGuide = lazyPage('mobileEditorGuide', () =>
  import('../motion/MobileEditorDesktopGuide').then(module => ({ default: module.MobileEditorDesktopGuide })),
LAZY_PAGE_I18N_MANIFEST['motion/MobileEditorDesktopGuide.tsx']);
