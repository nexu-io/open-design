// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/observability/experience-diagnostics', () => ({
  reportExperienceEvent: vi.fn(),
}));

const posthogInit = vi.fn();
const posthogCapture = vi.fn();
const posthogRegister = vi.fn();
const posthogUnregister = vi.fn();
const posthogOptIn = vi.fn();
const posthogOptOut = vi.fn();
const posthogReset = vi.fn();
const posthogIdentify = vi.fn();

vi.mock('posthog-js', () => ({
  default: {
    init: posthogInit,
    capture: posthogCapture,
    register: posthogRegister,
    unregister: posthogUnregister,
    opt_in_capturing: posthogOptIn,
    opt_out_capturing: posthogOptOut,
    reset: posthogReset,
    identify: posthogIdentify,
    get_session_id: () => 'ph-session-1',
  },
}));

describe('standalone web Tracert analytics', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
    posthogInit.mockReset();
    posthogCapture.mockReset();
    posthogRegister.mockReset();
    posthogUnregister.mockReset();
    posthogOptIn.mockReset();
    posthogOptOut.mockReset();
    posthogReset.mockReset();
    posthogIdentify.mockReset();
  });

  afterEach(async () => {
    const tracertMod = await import('../../src/analytics/tracert');
    tracertMod.resetWebTracertForTests();
    const errorMod = await import('../../src/analytics/error-tracking');
    errorMod.clearExceptionTrackingContext();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('runs standalone Tracert independently alongside PostHog in dual-write mode and respects consent & identity', async () => {
    const tracertBodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/analytics/config') {
        return new Response(
          JSON.stringify({
            enabled: true,
            env: 'production',
            key: 'phc_test_key',
            host: 'https://posthog.invalid',
            tracert: {
              spmA: '2',
              endpoint: 'https://collector.invalid/t/events',
            },
            installationId: 'install-existing-123',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'https://collector.invalid/t/events') {
        const parsed = JSON.parse(String(init?.body)) as { batch: Array<{ id: string }> };
        tracertBodies.push(parsed as unknown as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            schema_version: 1,
            request_id: 'req-1',
            results: parsed.batch.map((item, index) => ({ index, id: item.id, status: 'accepted' })),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('', { status: 200 });
    }) as unknown as typeof fetch;

    const clientMod = await import('../../src/analytics/client');
    const handle = await clientMod.getAnalyticsClient({
      anonymousId: 'local-anon-fallback',
      sessionId: 'sess-web-1',
      clientType: 'desktop',
      locale: 'en',
      appVersion: '0.27.4',
      isFirstSession: false,
    });

    expect(handle).not.toBeNull();
    expect(posthogInit).toHaveBeenCalledTimes(1);
    expect(clientMod.getResolvedDeviceId()).toBe('install-existing-123');

    clientMod.setAnalyticsUserId('user-amr-42');
    clientMod.capture(handle, {
      event: 'ui_click',
      properties: { area: 'toolbar', element: 'export', $current_url: 'https://app.local/projects/p1?secret=token' },
      insertId: '44444444-4444-4444-8444-444444444444',
      requestId: 'req-99',
    });

    // PostHog received the event independently.
    expect(posthogCapture).toHaveBeenCalledWith('ui_click', expect.objectContaining({
      area: 'toolbar',
      event_id: '44444444-4444-4444-8444-444444444444',
      request_id: 'req-99',
    }));

    // Flush standalone Tracert by triggering pagehide/visibilitychange or waiting for flush.
    window.dispatchEvent(new Event('pagehide'));
    await vi.waitFor(() => {
      expect(tracertBodies.length).toBeGreaterThan(0);
    });

    const events = tracertBodies.flatMap((b) => (b.batch as Array<Record<string, unknown>>));
    const clickEvent = events.find((e) => e.event === 'ui_click');
    expect(clickEvent).toBeDefined();
    expect(clickEvent).toMatchObject({
      type: 'capture',
      id: '44444444-4444-4444-8444-444444444444',
      event: 'ui_click',
      identity: {
        anonymous_id: 'install-existing-123',
        device_id: 'install-existing-123',
        session_id: 'sess-web-1',
        user_id: 'user-amr-42',
      },
      context: {
        environment: 'prod',
        app_version: '0.27.4',
      },
      properties: {
        area: 'toolbar',
        element: 'export',
        $current_url: 'https://app.local/projects/p1',
        request_id: 'req-99',
      },
    });

    // Opt-out halts both PostHog and Tracert.
    clientMod.applyConsent(false);
    expect(posthogOptOut).toHaveBeenCalledTimes(1);
    const countBefore = tracertBodies.length;
    clientMod.capture(handle, {
      event: 'ui_click',
      properties: { area: 'after-optout' },
      insertId: '55555555-5555-4555-8555-555555555555',
    });
    window.dispatchEvent(new Event('pagehide'));
    await new Promise((r) => setTimeout(r, 30));
    expect(tracertBodies.length).toBe(countBefore);

    // Re-enabling consent restores the original installationId (no device_id rotation)
    // and person properties populate wire `person.set`.
    clientMod.applyConsent(true);
    expect(clientMod.getResolvedDeviceId()).toBe('install-existing-123');
    clientMod.setAnalyticsPersonProperties({ utm_source: 'github', role: 'designer' });
    clientMod.capture(handle, {
      event: 'ui_click',
      properties: { area: 'after-reenable' },
      insertId: '66666666-6666-4666-8666-666666666666',
    });
    window.dispatchEvent(new Event('pagehide'));
    await vi.waitFor(() => {
      expect(tracertBodies.length).toBeGreaterThan(countBefore);
    });
    const resumedEvents = tracertBodies.slice(countBefore).flatMap((b) => (b.batch as Array<Record<string, unknown>>));
    const resumedClick = resumedEvents.find((e) => e.id === '66666666-6666-4666-8666-666666666666');
    expect(resumedClick).toMatchObject({
      identity: {
        anonymous_id: 'install-existing-123',
        device_id: 'install-existing-123',
      },
    });
    const personEvent = resumedEvents.find((e) => e.event === '$set');
    expect(personEvent).toMatchObject({
      person: {
        processing: true,
        set: { utm_source: 'github', role: 'designer' },
      },
    });
  });

  it('works in pure-Tracert mode without loading posthog-js when key/host are null', async () => {
    const tracertUrls: string[] = [];
    const safetyBodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/analytics/config') {
        return new Response(
          JSON.stringify({
            enabled: true,
            env: 'production',
            key: null,
            host: null,
            tracert: {
              spmA: '2',
              endpoint: 'https://collector.invalid/t/events',
            },
            installationId: 'install-pure-web',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      tracertUrls.push(url);
      if (url === 'https://collector.invalid/t/events') {
        const parsed = JSON.parse(String(init?.body)) as { batch: Array<{ id: string }> };
        safetyBodies.push(parsed as unknown as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            schema_version: 1,
            request_id: 'req-pure',
            results: parsed.batch.map((item, index) => ({ index, id: item.id, status: 'accepted' })),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('', { status: 200 });
    }) as unknown as typeof fetch;

    const clientMod = await import('../../src/analytics/client');
    const errorMod = await import('../../src/analytics/error-tracking');

    const handle = await clientMod.getAnalyticsClient({
      anonymousId: 'local-fallback',
      sessionId: 'sess-pure',
      clientType: 'web',
      locale: 'zh-CN',
      appVersion: '0.27.4',
    });
    expect(handle).not.toBeNull();
    expect(posthogInit).not.toHaveBeenCalled();

    // Direct-fetch safety exception also delivers to Tracert without PostHog key/host.
    errorMod.reportHandledException(new Error('pure-tracert-boom'));
    await vi.waitFor(() => {
      expect(safetyBodies.some((b) => (b.batch as Array<{ event: string }>).some((e) => e.event === '$exception'))).toBe(true);
    });
    expect(tracertUrls.every((u) => u === 'https://collector.invalid/t/events')).toBe(true);
    const exBatch = safetyBodies.find((b) => (b.batch as Array<{ event: string }>).some((e) => e.event === '$exception'))!;
    expect(exBatch.spmA).toBe('2');
    const exEvent = (exBatch.batch as Array<Record<string, unknown>>)[0]!;
    expect(exEvent).toMatchObject({
      type: 'capture',
      event: '$exception',
      identity: {
        anonymous_id: 'install-pure-web',
        device_id: 'install-pure-web',
      },
      context: {
        environment: 'prod',
        sdk: { name: 'open-design-web-error-tracking' },
      },
    });
  });
});
