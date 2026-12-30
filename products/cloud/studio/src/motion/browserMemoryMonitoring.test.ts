// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getLatestMemorySnapshot,
  resetBrowserMemoryMonitorForTests,
} from '../../../packages/observability/memory.ts';
import { resetPublicBaseCache } from '../../../shared/public-base';
import {
  installStudioBrowserMemoryMonitor,
  resolveStudioMemoryRouteContext,
} from './browserMemoryMonitoring';
import * as cloudRuntime from '../utils/cloudRuntime';
import * as tracertClient from './tracertClient';
import * as tracking from './tracking';

describe('Studio browserMemoryMonitoring (OPEND-9243)', () => {
  beforeEach(() => {
    resetBrowserMemoryMonitorForTests();
    resetPublicBaseCache();
    document.head.querySelectorAll('meta[name="od-public-base"]').forEach((node) => node.remove());
  });

  afterEach(() => {
    resetBrowserMemoryMonitorForTests();
    resetPublicBaseCache();
    document.head.querySelectorAll('meta[name="od-public-base"]').forEach((node) => node.remove());
    vi.restoreAllMocks();
  });

  it('resolves bounded product_domain and zero-PII route_template from workspaceRouteRegistry', () => {
    expect(resolveStudioMemoryRouteContext('/explore', '', '')).toEqual({
      product_domain: 'explore',
      route_template: '/explore',
    });
    expect(resolveStudioMemoryRouteContext('/studios/tv/projects/secret-proj-123', '', '')).toEqual({
      product_domain: 'tv',
      route_template: '/studios/tv/*',
    });
    expect(resolveStudioMemoryRouteContext('/studios/game', '?game=secret-game-99', '')).toEqual({
      product_domain: 'game',
      route_template: '/studios/game/:id',
    });
    expect(resolveStudioMemoryRouteContext('/design/projects/secret-design-1', '', '')).toEqual({
      product_domain: 'design',
      route_template: '/design/projects/:id',
    });
    expect(resolveStudioMemoryRouteContext('/editor/secret-motion-1', '', '')).toEqual({
      product_domain: 'motion',
      route_template: '/editor/:id',
    });
    expect(resolveStudioMemoryRouteContext('/agent/secret-chat-1', '?mode=tv', '')).toEqual({
      product_domain: 'tv',
      route_template: '/agent/:id',
    });
    expect(resolveStudioMemoryRouteContext('/agent/secret-chat-2', '', '')).toEqual({
      product_domain: 'agent',
      route_template: '/agent/:id',
    });
    expect(resolveStudioMemoryRouteContext('/settings/account', '', '')).toEqual({
      product_domain: 'other',
      route_template: '/settings/:section',
    });
    expect(resolveStudioMemoryRouteContext('/odi', '', '')).toEqual({
      product_domain: 'agent',
      route_template: '/odi',
    });
    expect(resolveStudioMemoryRouteContext('/profile', '', '')).toEqual({
      product_domain: 'other',
      route_template: '/profile',
    });
    expect(resolveStudioMemoryRouteContext('/profile/saved', '', '')).toEqual({
      product_domain: 'other',
      route_template: '/profile/:tab',
    });

    // Merged-site public base prefix is stripped before route resolution.
    document.head.insertAdjacentHTML(
      'beforeend',
      `<meta name="od-public-base" content="/studio" data-origin="${location.origin}" data-api="/studio/_api/site" data-auth="/studio/_api/game" data-assets="/studio-assets/game/b1">`,
    );
    resetPublicBaseCache();
    expect(resolveStudioMemoryRouteContext('/studio/studios/tv', '', '')).toEqual({
      product_domain: 'tv',
      route_template: '/studios/tv',
    });
  });

  it('forwards sampled renderer_memory_sample to Tracert and threshold signals to /cloud-api/tracking/memory-signal', () => {
    vi.spyOn(tracking, 'isBrowserTrackingSuppressed').mockReturnValue(false);
    vi.spyOn(tracertClient, 'isTracertEnabled').mockReturnValue(true);
    vi.spyOn(cloudRuntime, 'getCachedCloudDisklessMode').mockReturnValue(true);
    const captureSpy = vi.spyOn(tracertClient, 'captureTracertEvent').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));

    let nowMs = 1_700_000_000_000;
    let pendingCb: (() => void) | null = null;
    const stop = installStudioBrowserMemoryMonitor({
      sampleRate: 1,
      initialDelayMs: 0,
      intervalMs: 60_000,
      getProductDomain: () => 'tv',
      getRouteTemplate: () => '/studios/tv',
      win: { self: window, top: window, location: { search: '' } },
      doc: {
        hidden: false,
        getElementsByTagName: (tag: string) =>
          tag === '*' ? { length: 250 } : tag === 'canvas' ? { length: 1 } : { length: 0 },
      },
      nav: { webdriver: false, doNotTrack: null, globalPrivacyControl: false },
      perf: {
        memory: {
          usedJSHeapSize: 1600 * 1024 * 1024,
          totalJSHeapSize: 1700 * 1024 * 1024,
          jsHeapSizeLimit: 2048 * 1024 * 1024,
        },
      },
      now: () => nowMs,
      random: () => 0,
      setTimeoutImpl: (cb) => {
        pendingCb = cb;
        return 1 as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeoutImpl: () => {
        pendingCb = null;
      },
    });

    try {
      expect(captureSpy).toHaveBeenCalledTimes(1);
      expect(captureSpy).toHaveBeenCalledWith(
        'renderer_memory_sample',
        expect.objectContaining({
          memory_api: 'chromium_performance_memory',
          used_js_heap_mb: 1600,
          dom_nodes: 250,
          product_domain: 'tv',
          surface: 'studio_shell',
          route_template: '/studios/tv',
        }),
        expect.objectContaining({ eventId: expect.any(String), occurredAt: expect.any(Date) }),
      );
      expect(getLatestMemorySnapshot()?.used_js_heap_mb).toBe(1600);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Second consecutive high-pressure tick emits /cloud-api/tracking/memory-signal once.
      nowMs += 60_000;
      const nextTick = pendingCb as (() => void) | null;
      nextTick?.();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        '/cloud-api/tracking/memory-signal',
        expect.objectContaining({
          method: 'POST',
          credentials: 'omit',
          keepalive: true,
          body: JSON.stringify({
            signal: 'memory_pressure_high',
            product_domain: 'tv',
            surface: 'studio_shell',
          }),
        }),
      );
    } finally {
      stop();
    }
  });
});
