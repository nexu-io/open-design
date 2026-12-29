import {
  DEFAULT_MEMORY_SAMPLE_RATE,
  installBrowserMemoryMonitor,
  sendBrowserMemorySignal,
  type BrowserMemoryProductDomain,
  type BrowserMemorySample,
  type BrowserMemorySignalPayload,
  type InstallBrowserMemoryMonitorOptions,
} from '../../../packages/observability/memory.ts';
import { resolveActiveWorkspaceRoute } from '../router/routeRegistry';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { studioPathname } from '../utils/publicBase';
import { browserRequest } from './diagnosticRequests';
import { captureTracertEvent, isTracertEnabled } from './tracertClient';
import { isBrowserTrackingSuppressed } from './tracking';
import { readWorkspacePage } from './workspacePageRouting';

interface StudioMemoryRouteContext {
  readonly product_domain: BrowserMemoryProductDomain;
  readonly route_template: string;
}

function createEventId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // fail-open: fall back to a local random ID when Web Crypto is unavailable
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Resolves bounded `product_domain` and zero-PII `route_template` for the Studio shell
 * directly from `workspaceRouteRegistry` (`resolveActiveWorkspaceRoute`).
 */
export function resolveStudioMemoryRouteContext(
  pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
  search = typeof window !== 'undefined' ? window.location.search : '',
  hash = typeof window !== 'undefined' ? window.location.hash : '',
): StudioMemoryRouteContext {
  try {
    const internalPath = studioPathname(pathname);
    const page = readWorkspacePage(search, hash, internalPath);
    const route = resolveActiveWorkspaceRoute(page, {
      templatesPage: page.templates,
      standaloneMcp: page.settings === 'mcp' && !page.mcpInSettings,
      pathname: internalPath,
    });

    switch (route.id) {
      case 'tv':
        return {
          product_domain: 'tv',
          route_template: page.tvPath ? '/studios/tv/*' : '/studios/tv',
        };
      case 'short-drama':
        return { product_domain: 'tv', route_template: '/short-drama' };
      case 'game':
        return {
          product_domain: 'game',
          route_template: page.gameId ? '/studios/game/:id' : '/studios/game',
        };
      case 'design':
        return {
          product_domain: 'design',
          route_template: page.designProject ? '/design/projects/:id' : '/design',
        };
      case 'brand-kit':
        return { product_domain: 'design', route_template: '/brand-kit' };
      case 'motion':
        return { product_domain: 'motion', route_template: '/motion' };
      case 'templates':
        return { product_domain: 'motion', route_template: '/templates' };
      case 'cinema':
        return { product_domain: 'motion', route_template: '/cinema' };
      case 'scenarios':
      case 'scenario':
        return {
          product_domain: 'motion',
          route_template: page.scenario ? '/scenarios/:id' : '/scenarios',
        };
      case 'apps':
        return {
          product_domain: 'motion',
          route_template: page.workflowAppSlug ? '/apps/:id' : '/apps',
        };
      case 'studio': {
        const studioId = page.studio?.studio.id;
        const modality = page.studio?.scene.modality;
        if (studioId === 'game') {
          return { product_domain: 'game', route_template: '/studios/game' };
        }
        if (studioId === 'design' || modality === 'image') {
          return { product_domain: 'design', route_template: '/create/image' };
        }
        if (studioId === 'cinema' || modality === 'video') {
          return { product_domain: 'motion', route_template: '/cinema' };
        }
        if (studioId === 'sound' || modality === 'audio') {
          return { product_domain: 'motion', route_template: '/sound' };
        }
        return { product_domain: 'motion', route_template: '/create/:id' };
      }
      case 'agent': {
        const routeTemplate = page.superAgentChat ? '/agent/:id' : '/agent';
        if (page.superAgentMode === 'tv') {
          return { product_domain: 'tv', route_template: routeTemplate };
        }
        if (page.superAgentMode === 'game') {
          return { product_domain: 'game', route_template: routeTemplate };
        }
        if (page.superAgentMode === 'design') {
          return { product_domain: 'design', route_template: routeTemplate };
        }
        if (page.superAgentMode === 'motion' || page.superAgentMode === 'media') {
          return { product_domain: 'motion', route_template: routeTemplate };
        }
        return { product_domain: 'agent', route_template: routeTemplate };
      }
      case 'odi':
        return { product_domain: 'agent', route_template: '/odi' };
      case 'explore':
        return { product_domain: 'explore', route_template: '/explore' };
      case 'html-community':
        return {
          product_domain: 'explore',
          route_template: page.htmlCommunityItem ? '/html-explore/:id' : '/html-explore',
        };
      case 'profile':
        return {
          product_domain: 'other',
          route_template: page.profileTab ? '/profile/:tab' : '/profile',
        };
      case 'model-overview':
        return { product_domain: 'explore', route_template: '/models/:id' };
      case 'model-hub':
        return { product_domain: 'explore', route_template: '/model-hub' };
      case 'skills':
        return { product_domain: 'explore', route_template: '/skills' };
      case 'plugins':
        return { product_domain: 'explore', route_template: '/plugins' };
      case 'assets':
        return {
          product_domain: 'other',
          route_template: page.assetId ? '/assets/:id' : '/assets',
        };
      case 'settings':
        return { product_domain: 'other', route_template: '/settings/:section' };
      case 'mcp':
        return { product_domain: 'other', route_template: '/mcp-setup' };
      case 'not-found':
        return { product_domain: 'other', route_template: '/404' };
      case 'editor': {
        const hasProject = internalPath.startsWith('/editor/') || hash.startsWith('#project/');
        return {
          product_domain: 'motion',
          route_template: hasProject ? '/editor/:id' : '/editor',
        };
      }
    }
  } catch {
    // fail-open: route parsing errors fall back to safe low-cardinality bucket
    return { product_domain: 'other', route_template: 'other' };
  }
}

export function installStudioBrowserMemoryMonitor(
  overrides: Partial<InstallBrowserMemoryMonitorOptions> = {},
): () => void {
  return installBrowserMemoryMonitor({
    surface: 'studio_shell',
    sampleRate: DEFAULT_MEMORY_SAMPLE_RATE,
    getProductDomain: () => resolveStudioMemoryRouteContext().product_domain,
    getRouteTemplate: () => resolveStudioMemoryRouteContext().route_template,
    isAllowed: () => !isBrowserTrackingSuppressed(),
    onSample: (sample: BrowserMemorySample) => {
      if (!isTracertEnabled()) return;
      captureTracertEvent('renderer_memory_sample', { ...sample }, {
        eventId: createEventId(),
        occurredAt: new Date(),
      });
    },
    onThresholdSignal: (payload: BrowserMemorySignalPayload) => {
      if (!getCachedCloudDisklessMode() || isBrowserTrackingSuppressed()) return;
      sendBrowserMemorySignal(payload, { fetchImpl: browserRequest });
    },
    ...overrides,
  });
}
