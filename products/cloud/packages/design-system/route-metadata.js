import studioCoreRouteMetadata from './route-metadata-core.json' with { type: 'json' };
import studioVerticalRouteMetadata from './route-metadata-verticals.json' with { type: 'json' };
import studioToolRouteMetadata from './route-metadata-tools.json' with { type: 'json' };

const ROUTE_ALIASES = Object.freeze({
  '/studios/design': '/design',
  '/studios/motion': '/motion',
  '/studios/game': '/game',
  '/studios/shorts': '/shorts',
  '/studios/marketing': '/marketing',
  '/studios/ads': '/marketing',
  '/ads': '/marketing',
  '/studios/explainer': '/explainer',
  '/studios/3d': '/3d',
  '/studios/tv': '/short-drama',
  '/tv': '/short-drama',
  '/open-tv': '/short-drama',
  '/mcp': '/mcp-setup',
  '/settings/mcp': '/mcp-setup',
  '/account': '/settings/general',
  '/settings': '/settings/general',
  '/audio': '/sound',
});

export const studioRouteMetadata = Object.freeze({
  ...studioCoreRouteMetadata,
  ...studioVerticalRouteMetadata,
  ...studioToolRouteMetadata,
});

export function resolveStudioRouteKey(pathname) {
  if (!pathname || typeof pathname !== 'string') return '/';
  let p = pathname.split(/[?#]/, 1)[0].trim();
  if (!p.startsWith('/')) p = `/${p}`;
  if (p === '/studio' || p === '/studio/') return '/';
  if (p.startsWith('/studio/')) p = p.slice('/studio'.length);
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  const lower = p.toLowerCase();
  if (ROUTE_ALIASES[lower]) return ROUTE_ALIASES[lower];
  if (studioRouteMetadata[lower]) return lower;
  if (lower.startsWith('/agent/')) return '/agent';
  if (lower.startsWith('/explore/')) return '/explore';
  if (lower.startsWith('/design/') || lower.startsWith('/studios/design/')) return '/design';
  if (lower.startsWith('/motion/') || lower.startsWith('/studios/motion/')) return '/motion';
  if (lower.startsWith('/game/') || lower.startsWith('/studios/game/')) return '/game';
  if (lower.startsWith('/short-drama/') || lower.startsWith('/studios/tv/') || lower.startsWith('/tv/') || lower.startsWith('/open-tv/')) return '/short-drama';
  if (lower.startsWith('/cinema/')) return '/cinema';
  if (lower.startsWith('/sound/')) return '/sound';
  if (lower.startsWith('/shorts/') || lower.startsWith('/studios/shorts/')) return '/shorts';
  if (lower.startsWith('/marketing/') || lower.startsWith('/studios/marketing/') || lower.startsWith('/ads/') || lower.startsWith('/studios/ads/')) return '/marketing';
  if (lower.startsWith('/explainer/') || lower.startsWith('/studios/explainer/')) return '/explainer';
  if (lower.startsWith('/3d/') || lower.startsWith('/studios/3d/')) return '/3d';
  if (lower.startsWith('/assets/')) return '/assets';
  if (lower.startsWith('/mcp/') || lower.startsWith('/mcp-setup/') || lower.startsWith('/settings/mcp/')) return '/mcp-setup';
  if (lower.startsWith('/account/') || lower.startsWith('/settings/')) return '/settings/general';
  return '/';
}
