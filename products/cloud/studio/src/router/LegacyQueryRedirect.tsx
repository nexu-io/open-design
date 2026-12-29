import { studioRouterBasename } from '../utils/publicBase';
import { mergedStudioPath } from '../../../shared/merged-studio-path';
import { Navigate, useLocation } from 'react-router';
import type { CapabilityDefinition } from '../../../shared/capability-registry';
import { gameBookmarkRedirect } from '../../../shared/spa-routes';
import { findLandingScene } from '../../../shared/studio-catalog';
import { isCloudFeatureEnabled, useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { gameShellTarget } from '../utils/gameShell';
import { peekCachedGateway } from '../motion/gatewayClient';
import { useMediaCatalog } from '../motion/useMediaCatalog';
import { unresolvedCreateSceneId, workspacePageHref } from '../motion/workspacePageRouting';

/**
 * Legacy `/?page=...` pages migrated to canonical semantic paths across
 * Phase 4a -> 4b -> 4c so outbound links and inbound `/` redirects stay
 * in lockstep with zero double-navigation.
 */
const MIGRATED_LEGACY_QUERY_PAGES = new Set([
  // Phase 4a — low-coupling standalone surfaces
  'brand-kit',
  'mcp',
  'model',
  'model-hub',
  'skills',
  // Phase 4b — creative studios domain
  'assets',
  'audio',
  'cinema',
  'create',
  'design',
  'scenarios',
  'scenario',
  'apps',
  'short-drama',
  'sound',
  'shorts',
  'ads',
  'marketing',
  'explainer',
  '3d',
  'game',
  // Phase 4c — core surfaces
  'explore',
  'motion',
  'settings',
  'odi',
  'channels',
  'editor',
  'api',
]);

/**
 * Resolve a legacy root-path URL (`/?page=...`, bare `/`, or
 * `/?project=...#project/...`) or a Game Studio URL with a legacy `id` parameter
 * to its canonical semantic path URL, preserving
 * orthogonal query parameters (`embed`, `hostChrome`, `templates`, `template`,
 * `project`, `session`, `tracking_context`, etc.) and the `#project/...` hash.
 *
 * Returns `null` when the URL is already canonical, incomplete, or a root
 * template/hostChrome overlay embed.
 */
export function resolveLegacyQueryRedirect(
  pathname: string,
  search: string,
  hash = '',
  capabilities?: readonly CapabilityDefinition[],
): string | null {
  const normalizedPath = pathname || '/';
  const origin = 'http://workspace.local';
  const current = `${normalizedPath}${search}${hash}`;
  const query = new URLSearchParams(search);
  const mounted = gameShellTarget({ pathname: normalizedPath, search, hash });
  if (mounted) return mounted === current ? null : mounted;
  const gameTarget = gameBookmarkRedirect(normalizedPath, search, hash);
  if (gameTarget) return gameTarget;
  if (normalizedPath === '/design/prototype' || normalizedPath === '/design/prototype/') {
    return `/studios/design${search}${hash}`;
  }
  if (normalizedPath !== '/') return null;

  const rawPage = query.get('page');
  if (rawPage !== null) {
    if (!MIGRATED_LEGACY_QUERY_PAGES.has(rawPage)) return null;
    if (rawPage === 'model' && !query.get('model')) return null;
    if (rawPage === 'model-hub' && !query.get('hub')) return null;
    if (rawPage === 'create' && !findLandingScene(query.get('scene'), capabilities)) return null;
  } else if (query.get('templates') === '1' || query.get('hostChrome') === '1') {
    return null;
  }

  const canonical = workspacePageHref(`${origin}${current}`, {}, capabilities);
  const parsedCanonical = new URL(canonical, origin);
  if (parsedCanonical.pathname === '/' || canonical === current) return null;
  if (parsedCanonical.pathname === '/short-drama' && isCloudFeatureEnabled('opentvCloud')) {
    return `/studios/tv${parsedCanonical.search}${parsedCanonical.hash}`;
  }
  return canonical;
}

/**
 * Mounted on the root index and Game Studio routes to transparently
 * `replace` legacy bookmarks with their canonical semantic path URLs without
 * adding an extra browser history entry or losing `location.state`.
 */
export function LegacyQueryRedirect() {
  const routerLocation = useLocation();
  useCloudFeatureEnabled('opentvCloud');
  const pendingCreateScene = unresolvedCreateSceneId(routerLocation.search, routerLocation.hash, routerLocation.pathname);
  const dynamicRouteCatalog = useMediaCatalog(Boolean(pendingCreateScene));
  const capabilities = dynamicRouteCatalog.catalog?.capabilities ?? peekCachedGateway()?.capabilities;
  const target = resolveLegacyQueryRedirect(
    routerLocation.pathname,
    routerLocation.search,
    routerLocation.hash,
    capabilities,
  );
  if (!target) return null;
  const href = studioRouterBasename() ? mergedStudioPath(target) : target;
  if (href === routerLocation.pathname + routerLocation.search + routerLocation.hash) return null;
  return <Navigate to={href} replace state={routerLocation.state} />;
}
