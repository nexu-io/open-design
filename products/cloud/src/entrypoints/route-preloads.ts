import { normalizeDesignScenario } from '../../shared/design-project.ts';
import { parseLocalizedHtmlCommunityPath } from '../../shared/localized-html-community.ts';
import { parseLocalizedModelHubPath } from '../../shared/localized-model-hub.ts';
import { scenarioDefinitions } from '../../shared/scenarios.ts';
import { isNotFoundSpaPath, isPricingRedirectPath, spaPathnameToSearch } from '../../shared/spa-routes.ts';
import { findLandingScene, findMediaStudio, findTechniqueStudio } from '../../shared/studio-catalog.ts';
import { landingLocaleToStudioLocale } from '../../shared/studio-locale.ts';
import { workspacePageName } from '../../shared/workspace-page-name.ts';

export type RoutePreloadKey =
  | 'agent'
  | 'explore'
  | 'design'
  | 'game'
  | 'workflowApps'
  | 'odi'
  | 'assets'
  | 'mcp'
  | 'ads'
  | 'tv'
  | 'motion'
  | 'create'
  | 'sound';

export type RoutePreloadEntry = {
  images?: string[];
  modules?: string[];
  styles?: string[];
};

export type RoutePreloadManifest = Partial<Record<RoutePreloadKey, RoutePreloadEntry>> & {
  messageIndex?: { meta?: string; coreKeys?: string };
  locales?: Record<string, Record<string, string>>;
};

const SAFE_PRELOAD_ASSET_PATH = /^\/editor-assets\/[A-Za-z0-9._-]+$/;

const ROUTE_LOCALE_NAMESPACES: Readonly<Record<RoutePreloadKey, readonly string[]>> = {
  agent: ['core', 'super-agent', 'game', 'settings'],
  explore: ['core', 'skills', 'design'],
  design: ['core', 'design'],
  // Matches resolveInitialI18nNamespaces: /game and /studios/game mount SuperAgentWorkspace.
  game: ['core', 'super-agent', 'game', 'settings'],
  workflowApps: ['core', 'assets'],
  odi: ['core', 'settings', 'super-agent'],
  assets: ['core', 'assets', 'game', 'super-agent'],
  mcp: ['core', 'mcp', 'settings'],
  ads: ['core', 'scenario'],
  tv: ['core'],
  motion: ['core', 'assets', 'skills'],
  create: ['core', 'assets', 'game', 'super-agent'],
  sound: ['core', 'assets', 'game', 'super-agent'],
};

const EDITOR_LOCALE_NAMESPACES: readonly string[] = ['core', 'editor', 'settings', 'super-agent', 'mcp', 'assets'];
const CREATIVE_STUDIO_NAMESPACES: readonly string[] = ['core', 'assets', 'game', 'super-agent'];
const KNOWN_SCENARIO_IDS = new Set<string>(scenarioDefinitions.map((s) => s.id));

const MODEL_HUB_SLUGS = new Set<string>([
  'nano-banana-3',
  'happywan',
  'seedance-2-5',
  'gpt-image-2-6',
  'fable-5-2',
  'gemini-4',
  'image',
  'video',
  'game',
]);

const SUPPORTED_NON_EN_LOCALES = [
  'zh-CN',
  'ja',
  'ko',
  'ru',
  'fr',
  'de',
  'es',
  'pt-BR',
  'it',
  'tr',
] as const;

/**
 * Parse an HTTP `Accept-Language` header into the highest-priority supported
 * non-English locale chunk key (English strings are bundled inline, so `'en'`
 * returns `null` to avoid unnecessary preload tags).
 */
export function resolvePreloadLocale(acceptLanguage: string | null | undefined): string | null {
  if (!acceptLanguage || typeof acceptLanguage !== 'string') return null;
  const candidates = acceptLanguage
    .split(',')
    .map((part, index) => {
      const [rawTag, ...params] = part.trim().split(';');
      const tag = rawTag?.trim().replaceAll('_', '-').toLowerCase() ?? '';
      let q = 1;
      for (const param of params) {
        const [k, v] = param.trim().split('=');
        if (k?.trim().toLowerCase() === 'q' && v) {
          const parsed = Number.parseFloat(v.trim());
          if (Number.isFinite(parsed)) q = parsed;
        }
      }
      return { tag, q, index };
    })
    .filter((entry) => entry.tag.length > 0 && entry.tag !== '*' && entry.q > 0)
    .sort((a, b) => (b.q !== a.q ? b.q - a.q : a.index - b.index));

  for (const { tag } of candidates) {
    const primary = tag.split('-')[0];
    if (primary === 'en') return null;
    const exact = SUPPORTED_NON_EN_LOCALES.find((loc) => loc.toLowerCase() === tag);
    if (exact) return exact;
    const byPrimary = SUPPORTED_NON_EN_LOCALES.find((loc) => loc.toLowerCase().split('-')[0] === primary);
    if (byPrimary) return byPrimary;
  }
  return null;
}

export type RoutePreloadOptions = {
  /** True when Design Studio mounts inside Super Agent via OpenDesign Cloud. */
  opendesignCloud?: boolean;
};

/**
 * Mirrors `resolveInitialI18nNamespaces` in `studio/src/router/lazyPages.ts` (plus `'core'`)
 * using the same shared `spaPathnameToSearch` + `workspacePageName` + `studio-catalog` tables
 * so server SSR preloads match client route requirements across all canonical, nested,
 * localized, and legacy URLs.
 */
export function resolvePreloadLocaleNamespaces(
  pathname: string,
  query?: URLSearchParams,
  options?: RoutePreloadOptions,
): readonly string[] {
  const searchStr = query && query.toString() ? `?${query.toString()}` : '';
  if (isNotFoundSpaPath(pathname, searchStr) || isPricingRedirectPath(pathname)) return ['core'];

  const effectiveSearch = pathname && pathname !== '/' ? spaPathnameToSearch(pathname, searchStr) : searchStr;
  const effectiveQuery = new URLSearchParams(effectiveSearch);
  // Matches client routeRegistry precedence: templates=1 renders the template overlay on any route
  // and needs only the core locale bundle.
  if (effectiveQuery.get('templates') === '1') return ['core'];
  const page = workspacePageName(effectiveQuery, '');

  const resolveNonHostChrome = (): readonly string[] => {
    if (page === null) {
      return EDITOR_LOCALE_NAMESPACES;
    }
    if (page === '404' || page === 'asset-access') return ['core'];
    if (page === 'explore') return ROUTE_LOCALE_NAMESPACES.explore;
    if (page === 'html' || page === 'profile') return ['core'];
    if (page === 'agent') return ROUTE_LOCALE_NAMESPACES.agent;
    if (page === 'short-drama') return ['core'];
    if (page === 'motion') return ['core', 'assets', 'skills'];
    if (page === 'apps') return ROUTE_LOCALE_NAMESPACES.workflowApps;
    if (page === 'assets') return CREATIVE_STUDIO_NAMESPACES;
    if (page === 'skills') return ['core', 'skills', 'assets'];
    if (page === 'plugins') return ['core', 'mcp', 'skills', 'settings', 'assets'];
    if (page === 'brand-kit') return ['core', 'settings'];
    if (page === 'mcp') return ['core', 'mcp', 'settings'];
    if (page === 'odi') return ['core', 'settings', 'super-agent'];
    if (page === 'settings') return ['core', 'settings', 'super-agent'];

    const sceneId = effectiveQuery.get('scene');
    const model = effectiveQuery.get('model') || null;

    if (page === 'model') {
      return model ? ['core', 'model-hub'] : EDITOR_LOCALE_NAMESPACES;
    }
    if (page === 'model-hub') {
      const hub = effectiveQuery.get('hub')?.trim().toLowerCase() ?? '';
      return hub && MODEL_HUB_SLUGS.has(hub) ? ['core', 'model-hub', 'game'] : ROUTE_LOCALE_NAMESPACES.explore;
    }
    if (page === 'design') {
      const designProject = effectiveQuery.get('designProject') || null;
      const isDesignHtmlScene = !sceneId || Boolean(normalizeDesignScenario(sceneId)) || sceneId === 'projects' || Boolean(designProject);
      if (isDesignHtmlScene) {
        if (options?.opendesignCloud) {
          return ['core', 'super-agent', 'game', 'settings', 'design'];
        }
        return designProject ? ['core', 'design', 'super-agent'] : ROUTE_LOCALE_NAMESPACES.design;
      }
      return CREATIVE_STUDIO_NAMESPACES;
    }
    if (page === 'cinema') {
      return !sceneId && !model ? ['core', 'assets', 'skills'] : CREATIVE_STUDIO_NAMESPACES;
    }
    if (page === 'scenarios') return ['core', 'scenario'];
    if (page === 'scenario') {
      const scenarioId = effectiveQuery.get('scenario') ?? '';
      return KNOWN_SCENARIO_IDS.has(scenarioId) ? ['core', 'scenario', 'assets'] : ['core', 'scenario'];
    }
    if (page === 'create') {
      return findLandingScene(sceneId) ? CREATIVE_STUDIO_NAMESPACES : EDITOR_LOCALE_NAMESPACES;
    }
    if (page === 'sound' || page === 'audio') {
      return CREATIVE_STUDIO_NAMESPACES;
    }

    const collection = findTechniqueStudio(page);
    if (collection) {
      if (collection.scenes.some((id) => id === sceneId)) return CREATIVE_STUDIO_NAMESPACES;
      if (collection.id === 'game') return ROUTE_LOCALE_NAMESPACES.agent;
      if (collection.id === 'ads') return ['core', 'scenario'];
      if (collection.id === 'tv') return ['core'];
      return ['core', 'skills', 'assets'];
    }
    if (findMediaStudio(page)) {
      return CREATIVE_STUDIO_NAMESPACES;
    }
    return EDITOR_LOCALE_NAMESPACES;
  };

  if (query?.get('hostChrome') === '1') {
    // Client resolveInitialRoutePreloadKey returns null for hostChrome=1;
    // resolveInitialI18nNamespaces then returns EDITOR_I18N_NAMESPACES only when route.id === 'editor'.
    return resolveNonHostChrome() === EDITOR_LOCALE_NAMESPACES ? EDITOR_LOCALE_NAMESPACES : ['core'];
  }
  return resolveNonHostChrome();
}

/**
 * Maps an incoming SPA pathname to its route-preload manifest bucket.
 * Covers canonical `/studios/*` routes (`/studios/motion`, `/studios/design`, `/studios/game`),
 * `/explore`, and legacy aliases while excluding `/design/projects/*` editor documents unless
 * OpenDesign Cloud hosts them inside Super Agent.
 */
export function routePreloadKeyForPath(
  pathname: string,
  query?: URLSearchParams,
  options?: RoutePreloadOptions,
): RoutePreloadKey | null {
  const searchStr = query && query.toString() ? `?${query.toString()}` : '';
  if (isNotFoundSpaPath(pathname, searchStr) || isPricingRedirectPath(pathname)) return null;
  const effectiveSearch = pathname && pathname !== '/' ? spaPathnameToSearch(pathname, searchStr) : searchStr;
  const effectiveQuery = new URLSearchParams(effectiveSearch);
  if (effectiveQuery.get('templates') === '1' || query?.get('hostChrome') === '1') return null;
  const page = workspacePageName(effectiveQuery, '');
  if (page === null) return null;
  if (page === 'explore') return 'explore';
  if (page === 'agent') return 'agent';
  if (page === 'apps') return 'workflowApps';
  if (page === 'odi') return 'odi';
  if (page === 'assets') return 'assets';
  if (page === 'mcp') return 'mcp';
  if (page === 'motion') return 'motion';
  if (page === 'scenarios') return 'ads';
  if (page === 'sound' || page === 'audio') {
    // Only explicit `?home=1` lands on AudioStudioLanding; bare `/sound` redirects to `/audio` (SoundStudioWorkspace).
    return query?.get('home') === '1' ? 'create' : 'sound';
  }
  if (page === 'create') {
    return findLandingScene(effectiveQuery.get('scene')) ? 'create' : null;
  }
  if (page === 'game') {
    const sceneId = effectiveQuery.get('scene');
    const collection = findTechniqueStudio('game');
    return sceneId && collection?.scenes.some((id) => id === sceneId) ? null : 'game';
  }
  if (page === 'design') {
    const sceneId = effectiveQuery.get('scene');
    const designProject = effectiveQuery.get('designProject');
    if (designProject || sceneId === 'projects') {
      return options?.opendesignCloud && designProject ? 'agent' : null;
    }
    if (!sceneId || Boolean(normalizeDesignScenario(sceneId))) {
      return options?.opendesignCloud ? 'agent' : 'design';
    }
    return null;
  }
  const collection = findTechniqueStudio(page);
  if (collection) {
    const sceneId = effectiveQuery.get('scene');
    if (sceneId && collection.scenes.some((id) => id === sceneId)) return 'create';
    if (collection.id === 'ads') return 'ads';
    if (collection.id === 'tv') return 'tv';
    return null;
  }
  if (findMediaStudio(page)) {
    // The Cinema landing renders LazyCinemaStudioPage, which has no manifest bucket; only its
    // scene/editor routes preload the shared CreativeWorkspace chunks.
    if (page === 'cinema' && !effectiveQuery.get('scene') && !effectiveQuery.get('model')) return null;
    return 'create';
  }
  return null;
}

export function renderRoutePreloadHints(
  manifest: RoutePreloadManifest | null,
  routeKey: RoutePreloadKey | null,
  existingHtml: string,
  options?: { acceptLanguage?: string | null; pathname?: string; query?: URLSearchParams; opendesignCloud?: boolean },
): string {
  if (!manifest) return '';
  const safeAssetPath = (value: unknown): value is string =>
    typeof value === 'string' && SAFE_PRELOAD_ASSET_PATH.test(value);
  const tags: string[] = [];
  const emitted = new Set<string>();
  const addModulePreload = (href: unknown) => {
    if (!safeAssetPath(href) || emitted.has(href)) return;
    if (existingHtml.includes(`href="${href}"`) || existingHtml.includes(`src="${href}"`)) return;
    emitted.add(href);
    tags.push(`<link rel="modulepreload" crossorigin href="${href}">`);
  };

  if (routeKey) {
    const entry = manifest[routeKey];
    if (entry) {
      for (const href of entry.images ?? []) {
        if (safeAssetPath(href) && !emitted.has(href) && !existingHtml.includes(`href="${href}"`)) {
          emitted.add(href);
          tags.push(`<link rel="preload" as="image" href="${href}" fetchpriority="high">`);
        }
      }
      for (const href of entry.modules ?? []) {
        addModulePreload(href);
      }
      for (const href of entry.styles ?? []) {
        if (safeAssetPath(href) && !emitted.has(href) && !existingHtml.includes(`href="${href}"`)) {
          emitted.add(href);
          tags.push(`<link rel="preload" as="style" crossorigin href="${href}">`);
        }
      }
    }
  }

  // Parallelize initial locale chunk downloads with entry JS so main.tsx does not
  // stall React mount on a serial locale round-trip for non-English users.
  // Match studio/src/main.tsx: localized model-hub URLs force the path locale over Accept-Language.
  const htmlRoute = options?.pathname ? parseLocalizedHtmlCommunityPath(options.pathname) : null;
  const pathLocale = (options?.pathname ? parseLocalizedModelHubPath(options.pathname)?.locale : undefined)
    ?? (htmlRoute?.explicitLocalePrefix ? htmlRoute.locale : undefined);
  const locale = pathLocale
    ?? landingLocaleToStudioLocale(options?.query?.get('od_locale'))
    ?? landingLocaleToStudioLocale(options?.query?.get('locale'))
    ?? resolvePreloadLocale(options?.acceptLanguage)
    ?? 'en';
  addModulePreload(manifest.messageIndex?.meta);
  if (locale === 'en') addModulePreload(manifest.messageIndex?.coreKeys);
  const localeMap = locale === 'en' ? undefined : manifest.locales?.[locale];
  if (localeMap) {
    const namespaces = options?.pathname
      ? resolvePreloadLocaleNamespaces(options.pathname, options.query, { opendesignCloud: options.opendesignCloud })
      : (routeKey ? ROUTE_LOCALE_NAMESPACES[routeKey] : ['core']);
    for (const ns of namespaces) {
      addModulePreload(localeMap[ns]);
    }
  }

  return tags.join('');
}

export function createRoutePreloadManifestLoader(
  readFileImpl: (filePath: string, encoding: 'utf8') => Promise<string>,
  joinPath: (...parts: string[]) => string,
): (studioBuildDir: string) => Promise<RoutePreloadManifest | null> {
  let cached: RoutePreloadManifest | null = null;
  let loaded = false;
  return async (studioBuildDir: string): Promise<RoutePreloadManifest | null> => {
    if (loaded) return cached;
    try {
      const raw = await readFileImpl(joinPath(studioBuildDir, 'route-preloads.json'), 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        cached = parsed as RoutePreloadManifest;
      }
      loaded = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') loaded = true;
    }
    return cached;
  };
}
