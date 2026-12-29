import type { AnalyticsTransport } from '../types.ts';

export function createNoopAnalyticsTransport(): AnalyticsTransport {
  return {
    provider: 'noop',
    send() {
      return { ok: true, dropped: true };
    },
  };
}
