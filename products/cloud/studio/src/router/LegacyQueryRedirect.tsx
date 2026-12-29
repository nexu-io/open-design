import { studioRouterBasename } from '../utils/publicBase';
import { internalStudioPath, mergedStudioPath } from '../../../shared/merged-studio-path';
import { Navigate, useLocation } from 'react-router';
import type { CapabilityDefinition } from '../../../shared/capability-registry';
import { resolveLegacyRedirect, type LegacyRedirectFlags } from '../../../shared/legacy-redirects';
import { gameBookmarkRedirect } from '../../../shared/spa-routes';
import { findLandingScene } from '../../../shared/studio-catalog';
import { isCloudFeatureEnabled, useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { getCachedCloudDisklessMode, useCloudDisklessMode } from '../utils/cloudRuntime';
import { gameShellEnabled, gameShellTarget } from '../utils/gameShell';
import { motionLaneEnabled } from '../utils/motionLane';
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

function readClientLegacyRedirectFlags(
  capabilities?: readonly CapabilityDefinition[],
  overrides?: LegacyRedirectFlags,
): LegacyRedirectFlags {
  const cloudDiskless = overrides?.cloudDiskless ?? getCachedCloudDisklessMode();
  return {
    cloudDiskless,
    designStudioEnabled: overrides?.designStudioEnabled ?? isCloudFeatureEnabled('designStudio'),
    opendesignCloudEnabled: overrides?.opendesignCloudEnabled ?? (cloudDiskless && isCloudFeatureEnabled('opendesignCloud')),
    gameStudioEnabled: overrides?.gameStudioEnabled ?? isCloudFeatureEnabled('gameStudio'),
    opentvCloudEnabled: overrides?.opentvCloudEnabled ?? isCloudFeatureEnabled('opentvCloud'),
    motionLane: overrides?.motionLane ?? (motionLaneEnabled() && !studioRouterBasename()),
    gameShellEnabled: overrides?.gameShellEnabled ?? gameShellEnabled(),
    capabilities: overrides?.capabilities ?? capabilities,
  };
}

/**
 * Resolve a legacy root-path URL (`/?page=...`, bare `/`, or
 * `/?project=...#project/...`), a deprecated/legacy pathname alias, or a Game
 * Studio bookmark to its canonical semantic path URL in a single hop, preserving
 * orthogonal query parameters (`embed`, `hostChrome`, `templates`, `template`,
 * `project`, `session`, `tracking_context`, etc.) and the `#project/...` hash.
 *
 * Returns `null` when the URL is already canonical, incomplete, exempt under
 * Tier B guards, or a root template/hostChrome overlay embed.
 */
export function resolveLegacyQueryRedirect(
  pathname: string,
  search: string,
  hash = '',
  capabilities?: readonly CapabilityDefinition[],
  flags?: LegacyRedirectFlags,
): string | null {
  const normalizedPath = pathname || '/';
  const internalPath = studioRouterBasename() ? internalStudioPath(normalizedPath) : normalizedPath;
  const origin = 'http://workspace.local';
  const current = `${normalizedPath}${search}${hash}`;
  const query = new URLSearchParams(search);
  const mounted = gameShellTarget({ pathname: normalizedPath, search, hash });
  if (mounted) return mounted === current ? null : mounted;
  const gameTarget = gameBookmarkRedirect(internalPath, search, hash);
  if (gameTarget) return gameTarget;

  const effectiveFlags = readClientLegacyRedirectFlags(capabilities, flags);
  const directRedirect = resolveLegacyRedirect(internalPath, search, hash, effectiveFlags);
  if (directRedirect) return directRedirect.target;

  if (internalPath !== '/') return null;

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
  // Converge legacy `/?page=...` redirects directly to the final canonical destination in one hop.
  const converged = resolveLegacyRedirect(
    parsedCanonical.pathname,
    parsedCanonical.search,
    parsedCanonical.hash,
    effectiveFlags,
  );
  return converged ? converged.target : canonical;
}

/**
 * Mounted on the root index, legacy/deprecated path leaves, and `/agent` (excluding `/agent/:chatId`)
 * to transparently `replace` legacy bookmarks with their canonical semantic path URLs without
 * adding an extra browser history entry or losing `location.state`.
 */
export function LegacyQueryRedirect() {
  const routerLocation = useLocation();
  const cloudDiskless = useCloudDisklessMode();
  const designStudioEnabled = useCloudFeatureEnabled('designStudio');
  const opendesignCloudFeatureEnabled = useCloudFeatureEnabled('opendesignCloud');
  const opendesignCloudEnabled = cloudDiskless && opendesignCloudFeatureEnabled;
  const gameStudioEnabled = useCloudFeatureEnabled('gameStudio');
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const pendingCreateScene = unresolvedCreateSceneId(routerLocation.search, routerLocation.hash, routerLocation.pathname);
  const dynamicRouteCatalog = useMediaCatalog(Boolean(pendingCreateScene));
  const capabilities = dynamicRouteCatalog.catalog?.capabilities ?? peekCachedGateway()?.capabilities;
  const target = resolveLegacyQueryRedirect(
    routerLocation.pathname,
    routerLocation.search,
    routerLocation.hash,
    capabilities,
    {
      cloudDiskless,
      designStudioEnabled,
      opendesignCloudEnabled,
      gameStudioEnabled,
      opentvCloudEnabled,
      motionLane: motionLaneEnabled() && !studioRouterBasename(),
      gameShellEnabled: gameShellEnabled(),
      capabilities,
    },
  );
  if (!target) return null;
  const href = studioRouterBasename() ? mergedStudioPath(target) : target;
  if (href === routerLocation.pathname + routerLocation.search + routerLocation.hash) return null;
  return <Navigate to={href} replace state={routerLocation.state} />;
}
