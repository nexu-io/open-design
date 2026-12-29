import type { WorkspacePage } from '../motion/workspacePageRouting';
import type { V2Page, V2PageScene, V2WorkType } from '../../../tracking/v2/enums.ts';
import { designScenarioToV2WorkType } from '../../../shared/cloud-tracking-bridge.ts';

/** Maps a Design Studio scene or super-agent design module to Tracking v2 scene and workType. */
export function resolveDesignModuleV2(
  module: string | null | undefined,
): { scene: V2PageScene; workType: V2WorkType } {
  switch (module) {
    case 'image':
      return { scene: 'image', workType: 'design' };
    case 'prototype':
      return { scene: 'prototype', workType: 'prototype' };
    case 'mobile-app':
      return { scene: 'mobile_app', workType: 'prototype' };
    case 'deck':
      return { scene: 'deck', workType: 'ppt' };
    case 'document':
      return { scene: 'document', workType: 'design' };
    case 'poster':
      return { scene: 'poster', workType: 'design' };
    case 'web-clone':
      return { scene: 'web_clone', workType: 'website' };
    case 'live-artifact':
      return { scene: 'live_artifact', workType: 'prototype' };
    case 'webgl':
      return { scene: 'webgl', workType: 'prototype' };
    default:
      return { scene: 'design', workType: designScenarioToV2WorkType(module) };
  }
}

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
