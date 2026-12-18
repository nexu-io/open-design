// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const setContextSpy = vi.fn();
const clearContextSpy = vi.fn();
const posthogInitSpy = vi.fn();

vi.mock('posthog-js', () => {
  const stub = {
    init: (key: string, config: { loaded?: (i: unknown) => void }) => {
      posthogInitSpy(key, config);
      config.loaded?.(stub);
      return stub;
    },
    get_session_id: () => 'replay-sess-1',
    register: () => undefined,
    setPersonProperties: () => undefined,
    opt_in_capturing: () => undefined,
    opt_out_capturing: () => undefined,
    reset: () => undefined,
    identify: () => undefined,
  };
  return { default: stub };
});

vi.mock('../../src/analytics/error-tracking', async () => {
  const actual = await vi.importActual<typeof import('../../src/analytics/error-tracking')>(
    '../../src/analytics/error-tracking',
  );
  return {
    ...actual,
    setExceptionTrackingContext: (...args: unknown[]) => setContextSpy(...args),
    clearExceptionTrackingContext: (...args: unknown[]) => clearContextSpy(...args),
    patchInputAggregationTrial: vi.fn(),
  };
});

const ctx = {
  anonymousId: 'anon-cloud-1',
  sessionId: 'sess-cloud-1',
  clientType: 'web' as const,
  locale: 'en',
  appVersion: '0.2.0-cloud',
};

describe('analytics client identityMode handling', () => {
  beforeEach(() => {
    vi.resetModules();
    setContextSpy.mockReset();
    clearContextSpy.mockReset();
    posthogInitSpy.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('drops PostHog completely in cloud mode (identityMode: "browser") without initializing posthog-js or direct exception context', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          enabled: true,
          env: 'test',
          key: 'phc_cloud_key_1234',
          host: 'https://us.i.posthog.com',
          installationId: null,
          identityMode: 'browser',
          lens: {
            app: 'open-design-cloud-web',
            environment: 'test',
            tracker: { spmA: 'a_od_cloud_test' },
          },
        }),
      })),
    );

    const { bootstrapExceptionTracking, getAnalyticsClient } = await import('../../src/analytics/client');
    await bootstrapExceptionTracking(ctx);
    const posthogClient = await getAnalyticsClient(ctx);

    expect(posthogClient).toBeNull();
    expect(posthogInitSpy).not.toHaveBeenCalled();
    expect(setContextSpy).not.toHaveBeenCalled();
    expect(clearContextSpy).toHaveBeenCalledTimes(1);
  });

  it('preserves identityPending=true and PostHog init in daemon mode when identityMode is omitted and installationId is null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          enabled: true,
          env: 'test',
          key: 'phc_daemon_key_1234',
          host: 'https://us.i.posthog.com',
          installationId: null,
        }),
      })),
    );

    const { bootstrapExceptionTracking, getAnalyticsClient } = await import('../../src/analytics/client');
    await bootstrapExceptionTracking(ctx);
    const posthogClient = await getAnalyticsClient(ctx);

    expect(posthogClient).not.toBeNull();
    expect(posthogInitSpy).toHaveBeenCalledTimes(1);
    expect(setContextSpy).toHaveBeenCalledTimes(2);
    for (const call of setContextSpy.mock.calls) {
      expect(call[0]).toMatchObject({
        distinctId: 'anon-cloud-1',
        identityPending: true,
      });
    }
  });
});
