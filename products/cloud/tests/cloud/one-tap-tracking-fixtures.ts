/** Captures what the cloud tracking pipeline sends to PostHog. */
export function createPosthogSink() {
  const events: Array<{ event: string; uuid: string; properties: Record<string, unknown> }> = [];
  const posthogFetch: typeof fetch = async (_input, init) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as { batch?: typeof events };
    events.push(...(parsed.batch ?? []));
    return Response.json({ status: 1 });
  };
  return { events, posthogFetch, propertiesById: () => new Map(events.map((item) => [item.uuid, item.properties])) };
}

export function makeBrowserEvent(event: string, properties: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    event,
    event_id: crypto.randomUUID(),
    occurred_at: new Date().toISOString(),
    entrypoint: 'studio',
    device_timezone: 'UTC',
    utc_offset_minutes: 0,
    properties,
    ...extra,
  };
}
