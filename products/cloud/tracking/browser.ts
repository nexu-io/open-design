import { currentTrackingContext } from './browser-attribution.ts';
import { createTracker } from './core.ts';
import type { Registry } from './core.ts';
export function createBrowserTracking<const R extends Registry>(options: {
  endpoint: string;
  registry: R;
  enabled: boolean;
  flushIntervalMs?: number;
  isEnabled?: () => boolean;
  getDeviceId?: () => string | null | undefined;
}) {
  const endpoint = new URL(options.endpoint, window.location.href);
  if (endpoint.origin !== window.location.origin || endpoint.username || endpoint.password) throw new Error('SAME_ORIGIN_REQUIRED');
  const context = currentTrackingContext();
  if (context) endpoint.searchParams.set('context', context);
  const tracking = createTracker({ ...options, entrypoint: 'studio', send: async (events, signal) => {
    if (signal.aborted) return 'drop';
    try {
      const rawDeviceId = options.getDeviceId?.();
      const deviceId = typeof rawDeviceId === 'string' && rawDeviceId.trim() ? rawDeviceId.trim() : undefined;
      const response = await fetch(endpoint, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(deviceId ? { events, device_id: deviceId } : { events }), keepalive: true, signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]) });
      if (signal.aborted) return 'drop';
      if (!response.ok) return response.status >= 500 || response.status === 429 ? 'retry' : 'drop';
      const receipt = await response.json() as { enabled?: boolean };
      if (receipt.enabled === false) tracking.setEnabled(false);
      return 'accepted';
    } catch { return signal.aborted ? 'drop' : 'retry'; }
  } });
  return tracking;
}
