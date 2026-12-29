import type { WorkspacePage } from '../motion/workspacePageRouting';
import type { V2Page } from '../../../tracking/v2/enums.ts';

/** The creative-studio dimensions reported for an arrival key returned by `resolveRouteArrival`. */
export function routeArrivalTarget(view: string, page: WorkspacePage): { studio?: string; scene?: string; landing?: boolean } {
  if (view === 'motion' || view === 'design' || view === 'cinema') return { studio: view, landing: true };
  if (view === 'agent') return { studio: 'super-agent', ...(page.superAgentMode ? { scene: page.superAgentMode } : {}) };
  if (view === 'workflows') return { studio: 'workflows', landing: true };
  if (view.startsWith('workflow:')) return { studio: 'workflows', scene: view.slice('workflow:'.length) };
  if (view === 'game') return { studio: 'game', landing: true };
  if (view === 'design:projects') return { studio: 'design', scene: 'projects' };
  if (view === 'design:project') return { studio: 'design', scene: 'project-editor' };
  return {};
}

/**
 * Maps any legacy `CreativePage` identifier to the closed Tracking v2 `V2Page` enum.
 *
 * @deprecated Prefer `useV2RouteContext()` or `resolveV2PageArrival()` for runtime callers.
 * Retained as a fallback for isolated component tests and legacy call sites.
 */
export function mapCreativePageToV2Page(creativePage: string | undefined): V2Page {
  switch (creativePage) {
    case 'explore':
    case 'skills':
    case 'model_overview':
    case 'model_hub':
      return 'explore';
    case 'studio':
    case 'creative_studio':
      return 'studio';
    case 'assets':
    case 'projects':
      return 'home';
    case 'settings':
    case 'mcp':
    case 'brand_kit':
      return 'settings';
    case 'pricing':
      return 'pricing';
    case 'account':
      return 'account';
    default:
      return 'explore';
  }
}
