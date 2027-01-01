import { findTechniqueStudio } from './studio-catalog.ts';
import type { CapabilityDefinition } from './capability-registry.ts';
import { MODEL_HUB_LOCALES, legacyLocalizedModelHubSlug, parseLocalizedModelHubPath } from './localized-model-hub.ts';
import { parseLocalizedHtmlCommunityPath } from './localized-html-community.ts';
import { copyPresentationParams, isWorkspaceSettingsPage } from './workspace-url.ts';

/**
 * Prefixes owned by local/cloud HTTP APIs, MCP protocol endpoints, static build
 * assets, or host integration handlers. Neither the local server nor dev proxies
 * may rewrite these paths to `studio/build/index.html`.
 */
export const RESERVED_BACKEND_PREFIXES = [
  '/api',
  '/motion-api',
  '/cloud-api',
  '/design-api',
  '/mcp',
  '/mcp-ui',
  '/connect',
  '/sessions',
  '/editor-assets',
  '/guide-assets',
  '/design-system',
  '/web',
  '/opentv-app',
  '/workflow-apps-ui',
  '/.well-known',
  '/__hyperframes_config',
] as const;

export const MOTION_RUNTIME_CONFIG_ROUTE = '/api/motion/runtime-config';

/**
 * Explicit allowlist of Studio SPA route prefixes served with `studio/build/index.html`.
 * Keeping an allowlist (instead of a blind wildcard) guarantees unknown backend routes,
 * missing assets, and repository source paths continue returning 404.
 */
export const SPA_ROUTE_PREFIXES = [
  '/',
  '/explore',
  '/html-explore',
  '/html',
  '/profile',
  '/create',
  '/motion',
  '/short-drama',
  '/open',
  '/cinema',
  '/design',
  '/sound',
  '/audio',
  '/studios',
  '/scenarios',
  '/game',
  '/skills',
  '/plugins',
  '/models',
  '/model-hub',
  '/assets',
  '/asset-access',
  '/brand-kit',
  '/account',
  '/settings',
  '/mcp-setup',
  '/pricing',
  '/templates',
  '/editor',
  '/agent',
  '/odi',
  '/channels',
  '/404',
] as const;

/**
 * Standalone SPA path prefixes that render without requiring a local native
 * Hyperframes editor process to start beforehand.
 */
export const STANDALONE_SPA_PREFIXES = SPA_ROUTE_PREFIXES.filter(
  prefix => prefix !== '/' && prefix !== '/editor',
);

const NON_SPA_FILE_EXTENSION = /\.(?:js|mjs|cjs|ts|tsx|jsx|css|map|json|html|htm|svg|png|jpe?g|webp|gif|ico|woff2?|ttf|eot|mp4|webm|mov|m4a|mp3|wav|txt|md|ya?ml|xml|zip|tgz|pdf)$/i;
const WORKFLOW_APP_SLUG_SEGMENT = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const WORKFLOW_APP_LOCALE_SEGMENTS = new Set([
  ...MODEL_HUB_LOCALES.map(locale => locale.toLowerCase()),
  'zh',
]);
const LOCALIZED_REDIRECT_PREFIXES = new Set([
  ...MODEL_HUB_LOCALES,
  'zh',
  'zh-cn',
  'pt-br',
]);

export function isPricingRedirectPath(pathname: string): boolean {
  const normalized = normalizePathname(pathname);
  if (normalized === '/pricing') return true;
  const parts = normalized.slice(1).split('/');
  return parts.length === 2 && LOCALIZED_REDIRECT_PREFIXES.has(parts[0]) && parts[1] === 'pricing';
}

function stripLocalizedStudioPrefix(pathname: string): string | null {
  const normalized = normalizePathname(pathname);
  const parts = normalized.slice(1).split('/');
  if (parts.length < 2 || !LOCALIZED_REDIRECT_PREFIXES.has(parts[0]) || parts[1] !== 'studios') {
    return null;
  }
  return '/' + parts.slice(1).join('/');
}

export function isLocalizedStudioRedirectPath(pathname: string): boolean {
  return stripLocalizedStudioPrefix(pathname) !== null;
}

function isWorkflowAppsSpaPath(normalized: string): boolean {
  if (normalized === '/apps') return true;
  const match = /^\/apps\/([^/]+)$/.exec(normalized);
  if (!match) return false;
  const slug = decodeSegment(match[1]);
  if (!WORKFLOW_APP_SLUG_SEGMENT.test(slug)) return false;
  return !WORKFLOW_APP_LOCALE_SEGMENTS.has(slug.toLowerCase());
}

function normalizePathname(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

const gameHome = '/studios/game';
const motionHome = '/studios/motion';

export function openTemplateTarget(search: string) {
  const query = new URLSearchParams(search);
  const type = query.get('type');
  const slug = query.get('slug')?.trim();
  if (!slug || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(slug)) return null;
  if (type !== 'motion' && type !== 'game') return null;
  const motion = type === 'motion';
  const params = new URLSearchParams({ [motion ? 'template' : 'game']: slug });
  const hostChrome = query.get('hostChrome');
  if (hostChrome !== null) params.set('hostChrome', hostChrome);
  copyPresentationParams(params, query);
  return {
    slug,
    href: `${motion ? motionHome : gameHome}?${params}`,
    detail: motion ? `/templates/${slug}` : `/games/${slug}/card`,
  };
}

// Preview, share and asset URLs belong to their services.
function gameBookmark(pathname: string): { path: string; slug?: string; omit?: string[] } | null {
  if (!/^\/(?:studios\/)?game(?:\/|$)/.test(pathname)) return null;
  const path = normalizePathname(pathname);
  if (/^\/(?:studios\/)?game(?:\/app)?$/.test(path)) return { path: gameHome };
  if (/^\/(?:studios\/)?game(?:\/app)?\/explore$/.test(path)) return { path: '/explore' };
  const match = /^\/(?:studios\/)?game\/(?:(?:app\/)?editor|play)\/([^/]+)$/.exec(path);
  if (!match) return null;
  const id = decodeSegment(match[1]);
  if (!id.trim() || id === '.' || id === '..' || /[\\/%]|^[a-z]:/i.test(id)
    || Array.from(id).some(char => char.charCodeAt(0) < 32) || NON_SPA_FILE_EXTENSION.test(id)) return null;
  // An editor ID owns the destination, including on refresh where the mounted Game can restore a chat.
  return { path: gameHome, slug: id, omit: path.includes('/editor/') ? ['scene', 'templates', 'template', 'chat'] : undefined };
}

export function gameBookmarkRedirect(pathname: string, search: string, hash = ''): string | null {
  const query = new URLSearchParams(search);
  const root = pathname === '/' && query.get('page') === 'game';
  if (root && findTechniqueStudio('game')?.scenes.some(id => id === query.get('scene'))) return null;
  const bookmark = gameBookmark(root ? gameHome : pathname);
  if (!bookmark) return null;
  const home = bookmark.path === gameHome;
  const game = bookmark.slug || query.get('game') || query.get('id');
  if (pathname === gameHome && !query.has('id') && !query.has('page')) return null;
  // Retain the original order and encoding of unrelated query fields, including duplicate attribution keys.
  const fields = search.replace(/^\?/, '').split('&').filter(field => {
    if (!field) return false;
    const key = new URLSearchParams(field).keys().next().value;
    if (key && bookmark.omit?.includes(key)) return false;
    return key !== 'page' && (!home || (key !== 'id' && key !== 'game'));
  });
  if (home && game) fields.push(new URLSearchParams({ game }).toString());
  return bookmark.path + (fields.length ? '?' + fields.join('&') : '') + hash;
}

// Match gameStudioPath in od-platform/registry/ogsd-game.ts. Other descendants
// (including the video scenes) are served by the original Studio.
function isMountedGamePath(pathname: string): boolean {
  if (!pathname.startsWith(gameHome)) return false;
  const suffix = pathname.slice(gameHome.length);
  if (/^(?:\/explore)?\/?$/.test(suffix)) return true;
  const segment = /^\/(?:editor|play)\/([^/]+)\/?$/.exec(suffix)?.[1];
  // The gateway only allows escaped spaces and non-ASCII bytes in these IDs.
  if (!segment || /%(?!20|[89a-f])/i.test(segment)) return false;
  try {
    // The mounted Game router also requires object IDs without outer whitespace.
    const id = decodeURIComponent(segment);
    return id.trim() === id && /^[\p{L}\p{M}\p{N}_~ -]+$/u.test(id);
  } catch {
    // fail-open: leave malformed URL escapes to the original Studio router.
    return false;
  }
}

type GameDestination = Pick<URL, 'pathname' | 'search' | 'hash'>;

function canonicalGameTarget({ pathname, search, hash }: GameDestination): string | null {
  if (isMountedGamePath(pathname)) return pathname + search + hash;
  if (pathname !== '/' && !/^\/(?:studios\/game\/app|game)(?:\/|$)/.test(pathname)) return null;

  // Validate legacy bookmarks before handing off their canonical destination.
  const bookmark = gameBookmarkRedirect(pathname, search, hash);
  if (!bookmark || pathname === '/') return bookmark;
  const child = pathname.replace(/^\/(?:studios\/)?game(?:\/app(?=\/|$))?/, '');
  if (!child || child === '/') return bookmark;
  const target = gameHome + child;
  return isMountedGamePath(target) ? target + search + hash : null;
}

export function mountedGameTarget(destination: GameDestination, relative: string | null = null) {
  // Public bookmarks take precedence over paths relative to a custom or root mount.
  let href = canonicalGameTarget(destination);
  const { pathname, search, hash } = destination;
  const pageLink = pathname === '/' && new URLSearchParams(search).has('page');
  if (!href && relative !== null && !pageLink) {
    href = canonicalGameTarget({ pathname: gameHome + relative, search, hash });
  }
  if (!href) return null;
  const path = href.slice(gameHome.length);
  return { href, route: path.startsWith('/') ? path : '/' + path };
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  if (prefix === '/') return pathname === '/';
  return pathname === prefix || pathname.startsWith(prefix + '/');
}

export function isReservedBackendPath(pathname: string): boolean {
  const normalized = normalizePathname(pathname);
  return RESERVED_BACKEND_PREFIXES.some(prefix => matchesPrefix(normalized, prefix));
}

function isCommunityDestination(pathname: string, search = '') {
  if (pathname === '/') return ['html', 'profile'].includes(new URLSearchParams(search).get('page') ?? '');
  return matchesPrefix(pathname, '/profile') || matchesPrefix(pathname, '/html') || matchesPrefix(pathname, '/html-explore')
    || parseLocalizedHtmlCommunityPath(pathname) !== null;
}

export function isSpaRoutePath(pathname: string, htmlCommunityEnabled = true): boolean {
  if (!htmlCommunityEnabled && isCommunityDestination(normalizePathname(pathname))) return false;
  const normalized = normalizePathname(pathname);
  if (normalized === '/') return true;
  if (isReservedBackendPath(normalized)) return false;
  if (NON_SPA_FILE_EXTENSION.test(normalized)) return false;
  if (normalized.startsWith('/pricing/')) return false;
  if (parseLocalizedModelHubPath(pathname)) return true;
  if (isPricingRedirectPath(normalized) || isLocalizedStudioRedirectPath(normalized)) return true;
  if (parseLocalizedHtmlCommunityPath(pathname)) return true;
  if (isWorkflowAppsSpaPath(normalized)) return true;
  return SPA_ROUTE_PREFIXES.some(prefix => prefix !== '/' && matchesPrefix(normalized, prefix));
}

/**
 * Standalone Studio routes stay usable even when the local native project
 * cannot initialize (for example Settings, MCP setup, Explore, or Studios).
 */
export function isStandaloneSpaPath(
  pathname: string,
  search = '',
  hash = '',
  capabilities?: readonly CapabilityDefinition[],
  htmlCommunityEnabled = true,
): boolean {
  const normalized = normalizePathname(pathname);
  if (!htmlCommunityEnabled && isCommunityDestination(normalized, search)) return false;
  if (normalized === '/') return isWorkspaceSettingsPage(search, hash, capabilities);
  if (NON_SPA_FILE_EXTENSION.test(normalized)) return false;
  if (parseLocalizedModelHubPath(pathname)) return true;
  if (parseLocalizedHtmlCommunityPath(pathname)) return true;
  if (isPricingRedirectPath(normalized)) return true;
  const localizedStudioPath = stripLocalizedStudioPrefix(normalized);
  if (localizedStudioPath) {
    return isStandaloneSpaPath(localizedStudioPath, search, hash, capabilities, htmlCommunityEnabled)
      || isEditorSpaPath(localizedStudioPath, search, hash);
  }
  if (isWorkflowAppsSpaPath(normalized)) return true;
  if (matchesPrefix(normalized, '/editor')) return false;
  if (gameBookmark(pathname)) return true;
  if (/^\/(?:studios\/)?game\//.test(pathname)) {
    const scene = /^\/studios\/game\/([^/]+)$/.exec(normalized)?.[1];
    return Boolean(scene && findTechniqueStudio('game')?.scenes.some(id => id === scene));
  }
  if (normalized === '/studios/tv' || normalized.startsWith('/studios/tv/')) return true;
  if (!STANDALONE_SPA_PREFIXES.some(prefix => matchesPrefix(normalized, prefix))) return false;
  if (matchesPrefix(normalized, '/open')) return normalized === '/open' && Boolean(openTemplateTarget(search));
  if (normalized.startsWith('/pricing/')) return false;
  if (normalized === '/templates') return true;
  if (normalized.startsWith('/templates/')) return false;
  if (normalized === '/404') return true;
  if (normalized.startsWith('/404/')) return false;
  if (normalized === '/asset-access') return true;
  if (normalized.startsWith('/asset-access/')) return false;
  return isWorkspaceSettingsPage(spaPathnameToSearch(normalized, search), hash, capabilities);
}

/** Extract the project ID from `/editor/:projectId`, if present. */
export function editorProjectIdFromPath(pathname: string): string | null {
  const path = normalizePathname(pathname);
  const match = path.match(/^\/editor\/([^/]+)$/);
  if (!match) return null;
  return decodeSegment(match[1]);
}

/**
 * True only for routes that explicitly target the Motion project editor (or
 * legacy root `/` editor and template-overlay URLs). Unrecognized paths return
 * false so they resolve to the 404 page instead of opening a default project.
 */
export function isEditorSpaPath(pathname: string, search = '', hash = ''): boolean {
  const normalized = normalizePathname(pathname);
  if (normalized === '/editor' || editorProjectIdFromPath(pathname) !== null) return true;
  if (normalized !== '/') return false;
  const query = new URLSearchParams(search);
  const page = query.get('page');
  if (page === 'editor') return true;
  if (page !== null && page !== 'api') return false;
  return (
    query.has('project') ||
    query.has('session') ||
    hash.startsWith('#project/') ||
    query.get('templates') === '1' ||
    query.get('hostChrome') === '1'
  );
}

/**
 * True for `/404`, `/?page=404`, and any unrecognized or incomplete SPA route
 * that is neither a valid standalone page nor an explicit editor URL.
 */
export function isNotFoundSpaPath(pathname: string, search = '', hash = '', htmlCommunityEnabled = true): boolean {
  const normalized = normalizePathname(pathname);
  if (normalized === '/404') return true;
  if (normalized === '/' && new URLSearchParams(search).get('page') === '404') return true;
  return !isStandaloneSpaPath(pathname, search, hash, undefined, htmlCommunityEnabled) && !isEditorSpaPath(pathname, search, hash);
}

/**
 * Translate a whitelisted semantic SPA pathname (such as `/settings/providers`
 * or `/cinema/text-to-video`) into the equivalent Studio workspace query string
 * so direct loads and refreshes render the requested page while query-based
 * navigation remains backward compatible.
 */
export function spaPathnameToSearch(pathname: string, search = ''): string {
  const bookmark = gameBookmark(pathname);
  const normalized = bookmark?.path ?? normalizePathname(pathname);
  if (normalized === '/' || !isSpaRoutePath(normalized)) return search;
  const localizedStudioPath = stripLocalizedStudioPrefix(normalized);
  if (localizedStudioPath) return spaPathnameToSearch(localizedStudioPath, search);

  const query = new URLSearchParams(search);
  if (bookmark) {
    query.delete('page');
    for (const key of bookmark.omit ?? []) query.delete(key);
    if (bookmark.slug) query.set('game', bookmark.slug);
  }
  // The dedicated editorial pathname owns its destination even when old query
  // selectors are retained verbatim during a redirect.
  const localizedHub = parseLocalizedModelHubPath(pathname)?.slug ?? legacyLocalizedModelHubSlug(pathname);
  if (localizedHub) {
    query.set('page', 'model-hub');
    query.set('hub', localizedHub);
    return `?${query.toString()}`;
  }
  const localizedHtml = parseLocalizedHtmlCommunityPath(pathname);
  if (localizedHtml) {
    query.set('page', 'html');
    if (localizedHtml.slug && !query.has('item')) query.set('item', localizedHtml.slug);
    if (localizedHtml.tag) query.set('topic', localizedHtml.tag);
    if (localizedHtml.category && !query.has('category')) query.set('category', localizedHtml.category);
    return `?${query.toString()}`;
  }
  const parts = normalized.slice(1).split('/').map(decodeSegment);
  const [head, second, third] = parts;

  if (!query.has('page')) {
    switch (head) {
      case 'explore':
        query.set('page', 'explore');
        if (second && !query.has('community')) query.set('community', second);
        break;
      case 'profile':
        query.set('page', 'profile');
        if (second && !query.has('tab')) query.set('tab', second);
        break;
      case 'create':
        query.set('page', 'create');
        if (second && !query.has('scene')) query.set('scene', second);
        break;
      case 'motion':
        query.set('page', 'motion');
        break;
      case 'short-drama':
        if (!second) query.set('page', 'short-drama');
        break;
      case 'cinema':
        query.set('page', 'cinema');
        if (second && !query.has('scene')) query.set('scene', second);
        break;
      case 'design':
        query.set('page', 'design');
        if (second === 'projects' && third) {
          if (!query.has('scene')) query.set('scene', 'projects');
          if (!query.has('designProject')) query.set('designProject', third);
        } else if (second && !query.has('scene')) {
          query.set('scene', second);
        }
        break;
      case 'sound':
        query.set('page', 'sound');
        if (second && !query.has('scene')) query.set('scene', second);
        else if (!second && !query.has('scene') && !query.has('home')) query.set('home', '1');
        break;
      case 'audio':
        query.set('page', 'audio');
        if (second && !query.has('scene')) query.set('scene', second);
        break;
      case 'studios':
        if (second === 'motion') {
          if (!third) {
            query.set('page', 'agent');
            query.set('mode', 'motion');
          } else {
            query.set('page', 'studios');
          }
          break;
        }
        if (second === 'design') {
          query.set('page', 'design');
          if (third === 'projects' && parts[3]) {
            if (!query.has('scene')) query.set('scene', 'projects');
            if (!query.has('designProject')) query.set('designProject', parts[3]);
          } else if (third && !query.has('scene')) {
            query.set('scene', third);
          }
          break;
        }
        query.set('page', second || 'studios');
        if (second === 'game') {
          const legacyGameId = query.get('id');
          if (!query.get('game') && legacyGameId) query.set('game', legacyGameId);
          query.delete('id');
        }
        if (second === 'tv') {
          const isTvScene = parts.length === 3 && Boolean(third && findTechniqueStudio('tv')?.scenes.some(id => id === third));
          if (isTvScene && !query.has('scene')) query.set('scene', third);
          else if (parts.length > 2 && !query.has('tvPath')) {
            let tvPath = normalized.slice('/studios/tv'.length);
            if (parts[2] === 'projects' && parts[4] === 'interactive') {
              const subQuery = new URLSearchParams();
              const story = query.get('story')?.trim();
              const mode = query.get('mode')?.trim().toLowerCase();
              if (story && /^[a-zA-Z0-9_-]{3,80}$/.test(story)) subQuery.set('story', story);
              if (mode === 'edit' || mode === 'split' || mode === 'play') subQuery.set('mode', mode);
              const subSearch = subQuery.toString();
              if (subSearch) tvPath += `?${subSearch}`;
            }
            query.set('tvPath', tvPath);
          }
        } else if (second && third && !query.has('scene')) query.set('scene', third);
        else if (second === 'sound' && !third && !query.has('scene') && !query.has('home')) query.set('home', '1');
        break;
      case 'scenarios':
        if (second) {
          query.set('page', 'scenario');
          if (!query.has('scenario')) query.set('scenario', second);
        } else {
          query.set('page', 'scenarios');
        }
        break;
      case 'apps':
        query.set('page', 'apps');
        if (second && !query.has('appSlug')) query.set('appSlug', second);
        break;
      case 'game': {
        query.set('page', 'game');
        const legacyGameId = query.get('id');
        if (!query.get('game') && legacyGameId) query.set('game', legacyGameId);
        query.delete('id');
        break;
      }
      case 'skills':
        query.set('page', 'skills');
        if (second && !query.has('skill')) query.set('skill', second);
        break;
      case 'plugins':
        query.set('page', 'plugins');
        if (second && !query.has('skill')) query.set('skill', second);
        break;
      case 'models':
        if (second === 'hub' && third) {
          query.set('page', 'model-hub');
          if (!query.has('hub')) query.set('hub', third);
        } else if (second) {
          query.set('page', 'model');
          if (!query.has('model')) query.set('model', parts.slice(1).join('/'));
        } else {
          query.set('page', 'model');
        }
        break;
      case 'model-hub':
        query.set('page', 'model-hub');
        if (second && !query.has('hub')) query.set('hub', second);
        break;
      case 'assets':
        query.set('page', 'assets');
        if (second && !query.has('asset')) query.set('asset', second);
        break;
      case 'brand-kit':
        query.set('page', 'brand-kit');
        if (second && !query.has('kit')) query.set('kit', second);
        break;
      case 'account':
        query.set('page', 'settings');
        if (!query.has('section')) query.set('section', second === 'subscription' ? 'subscription' : 'account');
        break;
      case 'settings':
        query.set('page', 'settings');
        if (second && !query.has('section')) query.set('section', second);
        break;
      case 'mcp-setup':
        query.set('page', 'mcp');
        if (second && !query.has('host')) query.set('host', second);
        break;
      case 'templates':
        if (!second && !query.has('templates')) query.set('templates', '1');
        break;
      case 'editor':
        query.set('page', 'editor');
        if (second && !query.has('project')) query.set('project', second);
        break;
      case 'agent':
        query.set('page', 'agent');
        if (second && !query.has('chat')) query.set('chat', second);
        break;
      case 'odi':
        query.set('page', 'odi');
        break;
      case 'channels':
        query.set('page', 'settings');
        if (!query.has('section')) query.set('section', 'channels');
        break;
      case '404':
        query.set('page', '404');
        break;
      case 'asset-access':
        query.set('page', 'asset-access');
        break;
    }
  }

  const serialized = query.toString();
  return serialized ? `?${serialized}` : '';
}
