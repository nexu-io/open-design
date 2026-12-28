import type { AnalyticsEventRecord, AnalyticsTransport } from '../types.ts';

export interface MockAnalyticsTransport extends AnalyticsTransport {
  getEvents(): AnalyticsEventRecord[];
  reset(): void;
}

export function createMockAnalyticsTransport(maxBuffer = 200): MockAnalyticsTransport {
  const events: AnalyticsEventRecord[] = [];
  const cap = Math.max(10, maxBuffer);

  return {
    provider: 'mock',
    send(batch) {
      for (const item of batch) {
        if (events.length >= cap) events.shift();
        events.push({
          ...item,
          properties: { ...item.properties },
        });
      }
      return { ok: true };
    },
    getEvents() {
      return events.map((item) => ({ ...item, properties: { ...item.properties } }));
    },
    reset() {
      events.length = 0;
    },
  };
}
