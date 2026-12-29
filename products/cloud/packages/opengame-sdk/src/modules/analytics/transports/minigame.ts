import type { DriverAnalyticsCapability } from '../../../core/driver.ts';
import type { AnalyticsTransport } from '../types.ts';

export function createMiniGameAnalyticsTransport(
  capability: DriverAnalyticsCapability | undefined,
): AnalyticsTransport {
  const provider = capability?.provider ?? 'minigame';
  return {
    provider,
    send(events) {
      if (!capability || typeof capability.reportEvent !== 'function') {
        return { ok: false, dropped: true, code: 'MINIGAME_ANALYTICS_UNAVAILABLE' };
      }
      for (const item of events) {
        try {
          capability.reportEvent(item.event, item.properties);
        } catch {
          // Never let platform analytics errors throw into game code.
        }
      }
      return { ok: true };
    },
  };
}
