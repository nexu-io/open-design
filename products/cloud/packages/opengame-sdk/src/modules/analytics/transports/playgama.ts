import type { AnalyticsTransport } from '../types.ts';

/**
 * Lifecycle events already forwarded via Playgama `bridge.platform.sendMessage`
 * when `sendAnalyticsEvents: true` is enabled in `playgama-bridge-config.json`.
 */
const PLAYGAMA_DUPLICATE_LIFECYCLE_EVENTS = new Set([
  'game_first_frame',
  'game_ready',
  'game_round_start',
  'game_round_end',
  'level_start',
  'level_complete',
  'level_fail',
  'level_pause',
  'level_resume',
]);

export interface PlaygamaAnalyticsTransportOptions {
  getBridge?: () => Record<string, unknown> | null;
  globalScope?: Record<string, unknown>;
}

function defaultBridgeLookup(scope?: Record<string, unknown>): Record<string, unknown> | null {
  const host = scope ?? (typeof globalThis !== 'undefined' ? (globalThis as Record<string, unknown>) : {});
  const candidate = host.bridge;
  return candidate && typeof candidate === 'object' ? (candidate as Record<string, unknown>) : null;
}

export function createPlaygamaAnalyticsTransport(
  options: PlaygamaAnalyticsTransportOptions = {},
): AnalyticsTransport {
  return {
    provider: 'playgama',
    send(events) {
      const rawBridge = options.getBridge ? options.getBridge() : defaultBridgeLookup(options.globalScope);
      const analytics = rawBridge && typeof rawBridge.analytics === 'object'
        ? (rawBridge.analytics as { send?: (name: string, data?: Record<string, unknown>) => unknown })
        : null;
      if (!analytics || typeof analytics.send !== 'function') {
        return { ok: true, dropped: true, code: 'PLAYGAMA_ANALYTICS_UNAVAILABLE' };
      }
      for (const item of events) {
        if (PLAYGAMA_DUPLICATE_LIFECYCLE_EVENTS.has(item.event)) continue;
        try {
          analytics.send(item.event, { ...item.properties });
        } catch {
          // Swallow host analytics errors.
        }
      }
      return { ok: true };
    },
  };
}
