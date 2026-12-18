// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import type { WebLensClient, WebLensConfig } from '@powerformer/lens/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANONYMOUS_ID_HEADER,
  REQUEST_ID_HEADER,
  SESSION_ID_HEADER,
  TRACEPARENT_HEADER,
  buildCloudTraceHeaders,
  generateW3cTraceparent,
  installCloudTraceFetch,
  isAllowedCloudTraceTarget,
  isIsolatedPublicOrPreviewLocation,
  queuePendingCloudRequestId,
  resetCloudTraceFetchForTests,
  wrapHostedCloudFetch,
} from '../../src/analytics/cloud-trace';
import {
  FALLBACK_EXCEPTION_DEDUPE_WINDOW_MS,
  MAX_FALLBACK_EXCEPTIONS_PER_SESSION,
  WEB_CLIENT_EXCEPTION_EVENT,
  acquireStandaloneCloudMount,
  attachHostedCloudErrorListeners,
  captureCloudEvent,
  captureCloudException,
  initCloudWebLens,
  isCloudObservabilityIsolated,
  markCloudObservabilityIsolated,
  normalizeRoutePath,
  registerCloudPreviewOrigin,
  registerStandaloneCloudLens,
  resetCloudWebLensForTests,
  scrubCloudProperties,
  setCloudLensUserId,
  syncCloudAuthSession,
  syncCloudLensContext,
} from '../../src/analytics/cloud-lens';
import { CloudErrorBoundary } from '../../src/components/CloudErrorBoundary';
import { I18nProvider } from '../../src/i18n';
import { HostedAnalyticsProvider } from '../../src/analytics/provider';
import type { WorkbenchHost } from '../../src/platform/hosted-runtime';

function makeMockLens() {
  const tracked: Array<{ event: string; props: Record<string, unknown> | undefined }> = [];
  const capturedErrors: Array<{ error: unknown; context: unknown }> = [];
  const contexts: Array<{ patch: Record<string, unknown>; scope: string }> = [];
  let identified: string | null = null;
  let consent: 'granted' | 'denied' = 'granted';
  let onCaughtSpy = vi.fn();

  const client = {
    track: vi.fn((event, props) => {
      tracked.push({ event, props: props as Record<string, unknown> | undefined });
    }),
    captureError: vi.fn((error, context) => {
      capturedErrors.push({ error, context });
    }),
    identify: vi.fn((userId) => {
      identified = userId;
    }),
    reset: vi.fn(() => {
      identified = null;
    }),
    setContext: vi.fn((patch, opts?: { scope?: string }) => {
      contexts.push({ patch: patch as Record<string, unknown>, scope: opts?.scope ?? 'session' });
    }),
    setConsent: vi.fn((next) => {
      consent = next;
    }),
    recordMetric: vi.fn(),
    startTimer: vi.fn(() => ({ end: () => 0, cancel: () => undefined })),
    getContext: vi.fn(() => ({
      app: 'open-design-cloud-web',
      environment: 'test',
      userId: identified,
      anonymousId: 'anon-tracert-1',
      sessionId: 'sess-tracert-1',
      consent,
      context: {},
    })),
    getPropagationHeaders: vi.fn((): Record<string, string> =>
      consent === 'denied'
        ? {}
        : {
            [SESSION_ID_HEADER]: 'sess-tracert-1',
            [ANONYMOUS_ID_HEADER]: 'anon-tracert-1',
          },
    ),
    flush: vi.fn(async () => ({ ok: true })),
    startReplay: vi.fn(),
    stopReplay: vi.fn(),
    createReactErrorHandlers: vi.fn(() => ({
      onUncaughtError: vi.fn(),
      onCaughtError: onCaughtSpy,
      onRecoverableError: vi.fn(),
    })),
  } as unknown as WebLensClient;

  return { client, tracked, capturedErrors, contexts, onCaughtSpy };
}

describe('cloud-trace W3C traceparent and origin isolation', () => {
  const originalFetch = window.fetch;

  beforeEach(() => {
    resetCloudTraceFetchForTests();
    resetCloudWebLensForTests();
  });

  afterEach(() => {
    resetCloudTraceFetchForTests();
    resetCloudWebLensForTests();
    window.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('generates valid non-zero W3C traceparent headers', () => {
    const tp = generateW3cTraceparent();
    expect(tp).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    const [, traceId, spanId] = tp.split('-');
    expect(traceId).not.toBe('0'.repeat(32));
    expect(spanId).not.toBe('0'.repeat(16));
  });

  it('only allows same-origin /api/*, /auth/* and shell-prefixed routes, blocking S3, previewOrigin, third-party, and collector URLs', () => {
    const baseOrigin = 'https://open-design-cloud.powerformer.net';
    const opts = {
      baseOrigin,
      apiPrefix: '/studio/api/design',
      excludeUrls: ['https://open-design-cloud-preview.unsafe.powerformer.net', '/t/events'],
    };

    expect(isAllowedCloudTraceTarget('/api/design/projects', opts)).toBe(true);
    expect(isAllowedCloudTraceTarget('/auth/session', opts)).toBe(true);
    expect(isAllowedCloudTraceTarget(`${baseOrigin}/api/workspace/context`, opts)).toBe(true);
    expect(isAllowedCloudTraceTarget('/studio/api/design/api/design/projects', opts)).toBe(true);
    expect(isAllowedCloudTraceTarget('/studio/api/design/auth/session', opts)).toBe(true);

    // Strictly blocked targets
    expect(
      isAllowedCloudTraceTarget(
        'https://s3.us-west-2.amazonaws.com/bucket/blob?X-Amz-Signature=secret',
        opts,
      ),
    ).toBe(false);
    expect(
      isAllowedCloudTraceTarget(
        'https://open-design-cloud-preview.unsafe.powerformer.net/private/tok_123',
        opts,
      ),
    ).toBe(false);
    expect(isAllowedCloudTraceTarget('https://third-party.example.com/api/v1/data', opts)).toBe(false);
    expect(isAllowedCloudTraceTarget(`${baseOrigin}/t/events`, opts)).toBe(false);
    expect(isAllowedCloudTraceTarget(`${baseOrigin}/api/t/events`, opts)).toBe(false);
    expect(isAllowedCloudTraceTarget(`${baseOrigin}/_next/static/chunk.js`, opts)).toBe(false);
    expect(isAllowedCloudTraceTarget('/s/pub_token_12345678901234567890123456789012', opts)).toBe(false);
  });

  it('injects traceparent, x-request-id, and Tracert headers on same-origin calls while preserving existing headers and keeping foreign calls untouched', async () => {
    const seen: Array<{ url: string; headers: Headers }> = [];
    const baseFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      seen.push({ url, headers: new Headers(init?.headers) });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    window.fetch = baseFetch;

    const cleanup1 = installCloudTraceFetch(() => ({
      getPropagationHeaders: () => ({
        [SESSION_ID_HEADER]: 'sess-1',
        [ANONYMOUS_ID_HEADER]: 'anon-1',
        'X-Arbitrary-Evil': 'should-be-dropped',
      }),
    }));
    const cleanup2 = installCloudTraceFetch(() => ({}));

    // 1. Same-origin /api/* gets all 4 headers (and drops non-whitelisted custom headers)
    await window.fetch('/api/design/projects');
    expect(seen[0]!.headers.get(TRACEPARENT_HEADER)).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(seen[0]!.headers.get(REQUEST_ID_HEADER)).toBeTruthy();
    expect(seen[0]!.headers.get(SESSION_ID_HEADER)).toBe('sess-1');
    expect(seen[0]!.headers.get(ANONYMOUS_ID_HEADER)).toBe('anon-1');
    expect(seen[0]!.headers.get('X-Arbitrary-Evil')).toBeNull();

    // 2. Existing traceparent / x-request-id are preserved
    const explicitTp = '00-11111111111111111111111111111111-2222222222222222-01';
    await window.fetch('/auth/session', {
      headers: { [TRACEPARENT_HEADER]: explicitTp, [REQUEST_ID_HEADER]: 'req-custom' },
    });
    expect(seen[1]!.headers.get(TRACEPARENT_HEADER)).toBe(explicitTp);
    expect(seen[1]!.headers.get(REQUEST_ID_HEADER)).toBe('req-custom');

    // 3. S3 presigned URL & third-party URL get ZERO trace headers
    await window.fetch('https://s3.amazonaws.com/bucket/key?X-Amz-Signature=abc', { method: 'PUT' });
    expect(seen[2]!.headers.get(TRACEPARENT_HEADER)).toBeNull();
    expect(seen[2]!.headers.get(REQUEST_ID_HEADER)).toBeNull();
    expect(seen[2]!.headers.get(SESSION_ID_HEADER)).toBeNull();
    expect(seen[2]!.headers.get(ANONYMOUS_ID_HEADER)).toBeNull();

    // Ref-count teardown: first release keeps wrapper alive; second restores original fetch
    cleanup1();
    expect(window.fetch).not.toBe(baseFetch);
    cleanup2();
    expect(window.fetch).toBe(baseFetch);
  });

  it('wraps hosted shell fetch for ${apiPrefix}/api/* without mutating globals or leaking to foreign origins', async () => {
    const spy = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('ok'));
    const wrapped = wrapHostedCloudFetch(spy as unknown as typeof fetch, () => ({
      apiPrefix: '/api/design',
      baseOrigin: 'https://app.powerformer.net',
      getPropagationHeaders: () => ({ [SESSION_ID_HEADER]: 'sess-host' }),
    }));

    await wrapped('/api/design/api/workspace/context');
    const headers1 = new Headers(spy.mock.calls[0]?.[1]?.headers);
    expect(headers1.get(TRACEPARENT_HEADER)).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(headers1.get(SESSION_ID_HEADER)).toBe('sess-host');

    await wrapped('https://cdn.thirdparty.example/asset.png');
    expect(spy.mock.calls[1]?.[1]).toBeUndefined();

    expect(
      buildCloudTraceHeaders(
        'https://preview.unsafe.powerformer.net/private/tok',
        undefined,
        { baseOrigin: 'https://app.powerformer.net' },
      ),
    ).toBeNull();
  });

  it('detects isolated public share routes and opaque sandbox origins', () => {
    expect(isIsolatedPublicOrPreviewLocation({ origin: 'https://x.test', protocol: 'https:', pathname: '/s/abc' })).toBe(true);
    expect(isIsolatedPublicOrPreviewLocation({ origin: 'https://x.test', protocol: 'https:', pathname: '/p/abc/v1/index.html' })).toBe(true);
    expect(isIsolatedPublicOrPreviewLocation({ origin: 'null', protocol: 'about:', pathname: 'srcdoc' })).toBe(true);
    expect(isIsolatedPublicOrPreviewLocation({ origin: 'https://x.test', protocol: 'https:', pathname: '/projects' })).toBe(false);
  });
});

describe('cloud-lens observability, fallback exception scrubbing, and shell teardown', () => {
  const originalFetch = window.fetch;

  beforeEach(() => {
    resetCloudTraceFetchForTests();
    resetCloudWebLensForTests();
  });

  afterEach(() => {
    resetCloudTraceFetchForTests();
    resetCloudWebLensForTests();
    window.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('initializes Tracert without Sentry DSN, disables PostHog dual-write, scrubs properties, and propagates traceparent', async () => {
    let capturedConfig: WebLensConfig | null = null;
    const mock = makeMockLens();
    const baseFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}'));
    window.fetch = baseFetch as unknown as typeof fetch;

    const teardown = initCloudWebLens(
      {
        enabled: false,
        env: 'test',
        key: 'phc_should_never_be_used',
        host: 'https://us.i.posthog.com',
        installationId: null,
        identityMode: 'browser',
        lens: {
          app: 'open-design-cloud-web',
          environment: 'test',
          release: '0.28.0',
          tracker: { spmA: 'a_od_cloud_test', endpoint: 'https://tracert.powerformer.net/t/events' },
        },
      },
      {
        locale: 'zh-CN',
        createLensImpl: (cfg) => {
          capturedConfig = cfg;
          return mock.client;
        },
      },
    );

    expect(capturedConfig).not.toBeNull();
    expect(capturedConfig!.monitor).toBe(false);
    expect((capturedConfig!.tracker as Record<string, unknown>).posthog).toBeUndefined();
    expect((capturedConfig!.tracker as { features?: Record<string, unknown> }).features).toMatchObject({
      pageViews: { mode: 'history' },
      webPerformance: true,
      httpPropagation: false,
      autoClick: true,
      autoExpo: true,
      autoSubmit: true,
      autoChange: true,
      autoDeadClick: true,
      spmPre: true,
    });
    expect((window as { posthog?: unknown }).posthog).toBeUndefined();

    // Verify legacy track routes into Lens with sensitive fields scrubbed
    const claimed = captureCloudEvent('ui_click', {
      page_name: 'projects',
      prompt: 'secret user prompt',
      access_token: 'sk_secret_123456789',
      email: 'alice@example.com',
      target_url: 'https://open-design-cloud.powerformer.net/projects?token=abc',
    });
    expect(claimed).toBe(true);
    expect(mock.tracked).toHaveLength(1);
    expect(mock.tracked[0]!.props).not.toHaveProperty('prompt');
    expect(mock.tracked[0]!.props).not.toHaveProperty('access_token');
    expect(mock.tracked[0]!.props).not.toHaveProperty('email');
    expect(mock.tracked[0]!.props?.target_url).toBe('https://open-design-cloud.powerformer.net/projects');

    // Verify traceparent + X-Tracert-* still propagate without Sentry DSN
    await window.fetch('/api/design/projects');
    const hdrs = new Headers(baseFetch.mock.calls[0]?.[1]?.headers);
    expect(hdrs.get(TRACEPARENT_HEADER)).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(hdrs.get(SESSION_ID_HEADER)).toBe('sess-tracert-1');
    expect(hdrs.get(ANONYMOUS_ID_HEADER)).toBe('anon-tracert-1');

    teardown();
    expect(window.fetch).toBe(baseFetch);
  });

  it('scrubs, filters noise, deduplicates (60s), and caps (20/session) fallback web_client_exception events when Sentry DSN is absent', () => {
    const mock = makeMockLens();
    history.replaceState(
      null,
      '',
      '/projects/550e8400-e29b-41d4-a716-446655440000/files/index.html?token=supersecret',
    );
    const teardown = initCloudWebLens(
      {
        enabled: false,
        env: 'test',
        key: null,
        host: null,
        installationId: null,
        identityMode: 'browser',
        lens: {
          app: 'open-design-cloud-web',
          environment: 'test',
          release: '0.28.0',
          tracker: { spmA: 'a_od_cloud_test' },
        },
      },
      { createLensImpl: () => mock.client },
    );
    registerCloudPreviewOrigin('https://open-design-cloud-preview.unsafe.powerformer.net');

    // 1. Sensitive fields scrubbed & pathname normalized
    const err = new TypeError(
      'Auth failed Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123456 for user alice@example.com at /Users/alice/repo/apps/web/src/App.tsx?key=secret',
    );
    captureCloudException(err, {
      source: 'window_error',
      nowMs: 1_000,
    });
    expect(mock.tracked).toHaveLength(1);
    const payload = mock.tracked[0]!.props!;
    expect(mock.tracked[0]!.event).toBe(WEB_CLIENT_EXCEPTION_EVENT);
    expect(payload.error_source).toBe('window_error');
    expect(payload.error_name).toBe('TypeError');
    expect(payload.route_path).toBe('/projects/:id/files/index.html');
    expect(String(payload.error_message)).not.toContain('eyJhbGci');
    expect(String(payload.error_message)).not.toContain('alice@example.com');
    expect(String(payload.error_message)).not.toContain('/Users/alice');
    expect(String(payload.error_message)).not.toContain('key=secret');

    // 2. Deduplicated within 60s window
    captureCloudException(err, { source: 'window_error', nowMs: 10_000 });
    expect(mock.tracked).toHaveLength(1);

    // 3. Allowed again after 60s window
    captureCloudException(err, {
      source: 'window_error',
      nowMs: 1_000 + FALLBACK_EXCEPTION_DEDUPE_WINDOW_MS + 1,
    });
    expect(mock.tracked).toHaveLength(2);

    // 4. Noise filtered out
    captureCloudException(new Error('ResizeObserver loop completed with undelivered notifications'), {
      source: 'window_error',
      nowMs: 80_000,
    });
    const abortErr = new Error('The user aborted a request');
    abortErr.name = 'AbortError';
    captureCloudException(abortErr, { source: 'unhandled_rejection', nowMs: 80_000 });
    const extErr = new Error('Extension boom');
    extErr.stack = 'Error: Extension boom\n    at foo (chrome-extension://abcdef/content.js:1:2)';
    captureCloudException(extErr, { source: 'window_error', nowMs: 80_000 });
    const previewErr = new Error('User HTML boom');
    previewErr.stack =
      'Error: User HTML boom\n    at bar (https://open-design-cloud-preview.unsafe.powerformer.net/private/tok:1:1)';
    captureCloudException(previewErr, { source: 'window_error', nowMs: 80_000 });
    expect(mock.tracked).toHaveLength(2);

    // 5. Hard session cap of 20 events
    for (let i = 0; i < MAX_FALLBACK_EXCEPTIONS_PER_SESSION + 5; i += 1) {
      captureCloudException(new Error(`Unique failure #${i}`), {
        source: 'handled_exception',
        nowMs: 100_000 + i,
      });
    }
    expect(mock.tracked).toHaveLength(MAX_FALLBACK_EXCEPTIONS_PER_SESSION);

    teardown();
    history.replaceState(null, '', '/');
  });

  it('forwards exceptions to Sentry monitor without duplicating web_client_exception to Tracert when DSN is present', () => {
    let capturedConfig: WebLensConfig | null = null;
    const mock = makeMockLens();
    const teardown = initCloudWebLens(
      {
        enabled: false,
        env: 'prod',
        key: null,
        host: null,
        installationId: null,
        identityMode: 'browser',
        lens: {
          app: 'open-design-cloud-web',
          environment: 'prod',
          tracker: { spmA: 'a_od_cloud_prod' },
          monitor: { dsn: 'https://abc@sentry.example.com/1', tracesSampleRate: 0.1 },
        },
      },
      {
        createLensImpl: (cfg) => {
          capturedConfig = cfg;
          return mock.client;
        },
      },
    );

    expect(capturedConfig!.monitor).toMatchObject({
      dsn: 'https://abc@sentry.example.com/1',
      tracesSampleRate: 0.1,
      replay: false,
      captureHttpErrors: expect.objectContaining({
        enabled: true,
        statusCodes: [[500, 599]],
      }),
    });

    // Global window_error & unhandled_rejection are owned by Sentry's
    // globalHandlersIntegration when DSN is active — no duplicate captureError.
    captureCloudException(new Error('Window crash'), { source: 'window_error' });
    captureCloudException(new Error('Unhandled crash'), { source: 'unhandled_rejection' });
    expect(mock.capturedErrors).toHaveLength(0);
    expect(mock.tracked).toHaveLength(0);

    // Explicit handled_exception & React ErrorBoundary forward to Sentry once.
    captureCloudException(new Error('Real Sentry crash'), { source: 'handled_exception' });
    expect(mock.capturedErrors).toHaveLength(1);
    captureCloudException(new Error('React boundary crash'), {
      source: 'react_error_boundary',
      componentStack: '\n    at CloudCanvas (app.js:1:1)',
    });
    expect(mock.onCaughtSpy).toHaveBeenCalledTimes(1);
    expect(mock.tracked).toHaveLength(0);

    // Dynamic previewOrigin registered after init is respected by monitor.beforeSend,
    // and Cloud secrets (od_mcp_*, 5-part JWE) are scrubbed in monitor.beforeSend.
    registerCloudPreviewOrigin('https://dynamic-preview.unsafe.powerformer.net');
    const monitorCfg = capturedConfig!.monitor as {
      extraIgnoreUrls?: ReadonlyArray<string | RegExp>;
      beforeSend?: (event: Record<string, unknown>, hint?: Record<string, unknown>) => Record<string, unknown> | null;
    };
    expect(monitorCfg.extraIgnoreUrls).toContain('https://dynamic-preview.unsafe.powerformer.net');
    const droppedPreview = monitorCfg.beforeSend?.(
      {
        message: 'Preview frame error',
        exception: {
          values: [
            {
              type: 'Error',
              value: 'Preview frame error',
              stacktrace: {
                frames: [
                  { filename: 'https://dynamic-preview.unsafe.powerformer.net/private/tok' },
                ],
              },
            },
          ],
        },
      },
      {},
    );
    expect(droppedPreview).toBeNull();

    const scrubbedSentry = monitorCfg.beforeSend?.(
      {
        message:
          'Failed with od_mcp_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG and /private/eyJhbGciOiJkaXIifQ..iv123.ct456.tag789',
        request: {
          url: 'https://cloud.example.com/private/eyJhbGciOiJkaXIifQ..iv123.ct456.tag789?sig=secret',
          query_string: 'sig=secret',
        },
      },
      {},
    );
    expect(scrubbedSentry).not.toBeNull();
    expect(String(scrubbedSentry?.message)).not.toContain('od_mcp_');
    expect(String(scrubbedSentry?.message)).not.toContain('eyJhbGciOiJkaXIifQ');
    expect((scrubbedSentry?.request as Record<string, unknown>)?.url).toBe(
      'https://cloud.example.com/private/[REDACTED]',
    );
    expect((scrubbedSentry?.request as Record<string, unknown>)?.query_string).toBeUndefined();

    // Native Tracert auto-instrumentation passes through tracker.extraConfig.beforeSend.
    const trackerCfg = capturedConfig!.tracker as {
      extraConfig?: {
        beforeSend?: (draft: Record<string, unknown>) => Record<string, unknown>;
      };
    };
    const scrubbedDraft = trackerCfg.extraConfig?.beforeSend?.({
      properties: {
        accessToken: 'raw-token',
        targetInfo: {
          text: 'Copy od_mcp_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG',
        },
        safe_field: 'kept',
      },
      context: {
        page: {
          url: 'https://cloud.example.com/private/eyJhbGciOiJkaXIifQ..iv123.ct456.tag789?code=abc',
          path: '/private/eyJhbGciOiJkaXIifQ..iv123.ct456.tag789',
        },
      },
    });
    expect((scrubbedDraft?.properties as Record<string, unknown>)?.accessToken).toBeUndefined();
    expect(
      ((scrubbedDraft?.properties as Record<string, unknown>)?.targetInfo as Record<string, unknown>)
        ?.text,
    ).not.toContain('od_mcp_');
    expect((scrubbedDraft?.properties as Record<string, unknown>)?.safe_field).toBe('kept');
    expect(
      ((scrubbedDraft?.context as Record<string, unknown>)?.page as Record<string, unknown>)?.url,
    ).toBe('https://cloud.example.com/private/[REDACTED]');
    expect(
      ((scrubbedDraft?.context as Record<string, unknown>)?.page as Record<string, unknown>)?.path,
    ).toBe('/private/:token');

    teardown();
  });

  it('latches silent no-op after 403 isolation and degrades cleanly when lens config is omitted', async () => {
    const baseFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}'));
    window.fetch = baseFetch as unknown as typeof fetch;

    // Without lens block, identityMode:'browser' still injects traceparent and never throws
    const teardown = initCloudWebLens({
      enabled: false,
      env: 'test',
      key: null,
      host: null,
      installationId: null,
      identityMode: 'browser',
    });
    await window.fetch('/api/workspace/context');
    const hdrs = new Headers(baseFetch.mock.calls[0]?.[1]?.headers);
    expect(hdrs.get(TRACEPARENT_HEADER)).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(captureCloudEvent('ui_click', { page_name: 'projects' })).toBe(true);
    teardown();

    // Once isolated (e.g. 403 PREVIEW_ORIGIN_ISOLATED), init becomes a permanent no-op
    markCloudObservabilityIsolated();
    expect(isCloudObservabilityIsolated()).toBe(true);
    const createSpy = vi.fn();
    initCloudWebLens(
      {
        enabled: false,
        env: 'test',
        key: null,
        host: null,
        installationId: null,
        identityMode: 'browser',
        lens: { app: 'x', environment: 'test', tracker: { spmA: 'a_test' } },
      },
      { createLensImpl: createSpy },
    );
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('catches React render crashes in CloudErrorBoundary and emits scrubbed component_hint', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const mock = makeMockLens();
    const teardown = initCloudWebLens(
      {
        enabled: false,
        env: 'test',
        key: null,
        host: null,
        installationId: null,
        identityMode: 'browser',
        lens: {
          app: 'open-design-cloud-web',
          environment: 'test',
          release: '0.28.0',
          tracker: { spmA: 'a_od_cloud_test' },
        },
      },
      { createLensImpl: () => mock.client },
    );

    function BrokenCanvas(): never {
      throw new Error('Canvas render crash with Bearer secret_token_value');
    }

    render(
      <I18nProvider controlledLocale="en">
        <CloudErrorBoundary>
          <BrokenCanvas />
        </CloudErrorBoundary>
      </I18nProvider>,
    );

    expect(screen.getByTestId('cloud-error-boundary')).toBeTruthy();
    expect(mock.tracked).toHaveLength(1);
    expect(mock.tracked[0]!.event).toBe(WEB_CLIENT_EXCEPTION_EVENT);
    expect(mock.tracked[0]!.props?.error_source).toBe('react_error_boundary');
    expect(mock.tracked[0]!.props?.component_hint).toBe('BrokenCanvas');
    expect(String(mock.tracked[0]!.props?.error_message)).not.toContain('secret_token_value');

    teardown();
    consoleErrorSpy.mockRestore();
  });

  it('runs od-platform shell mode idempotently without duplicating auto-capture and releases all listeners on unmount', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const docAddSpy = vi.spyOn(document, 'addEventListener');
    const docRemoveSpy = vi.spyOn(document, 'removeEventListener');
    const originalWindowFetch = window.fetch;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/analytics/config')) {
        return new Response(
          JSON.stringify({
            enabled: false,
            env: 'test',
            key: null,
            host: null,
            installationId: null,
            identityMode: 'browser',
            lens: {
              app: 'open-design-cloud-web',
              environment: 'test',
              tracker: { spmA: 'a_od_cloud_test' },
              monitor: { dsn: 'https://abc@sentry.example.com/1', tracesSampleRate: 0.1 },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    window.fetch = fetchMock;

    const host: WorkbenchHost = {
      apiPrefix: '/api/design',
      assetPrefix: '/api/design/__od_frame/rev/',
      embedded: false,
      snapshot: () => ({
        href: '/projects',
        locale: 'en',
        locales: ['en'],
        theme: 'light',
        account: { state: 'signed-in', user: { id: 'u1' } },
        tokens: {},
      }),
      subscribe: () => () => undefined,
      navigate: async () => true,
      back: async () => true,
      setLeaveGuard: () => undefined,
      fetch: fetchMock,
      track: vi.fn(),
      setLocale: () => undefined,
      openSettings: () => undefined,
      signIn: () => undefined,
      storage: { read: async () => null, write: async () => undefined },
    };

    const { unmount } = render(
      <HostedAnalyticsProvider host={host}>
        <div>hosted</div>
      </HostedAnalyticsProvider>,
    );

    await waitFor(() => {
      expect(window.fetch).not.toBe(fetchMock);
    });

    // Hosted shell mode does NOT instantiate a second Tracert SDK (so zero
    // unremovable pagehide/visibilitychange listeners are added); only our
    // removable error & unhandledrejection listeners + trace fetch are active.
    const errorAddsBefore = addSpy.mock.calls.filter(([type]) => type === 'error').length;
    const rejAddsBefore = addSpy.mock.calls.filter(([type]) => type === 'unhandledrejection').length;
    const pageHideAddsBefore = addSpy.mock.calls.filter(([type]) => type === 'pagehide').length;
    const visAddsBefore = docAddSpy.mock.calls.filter(([type]) => type === 'visibilitychange').length;
    expect(errorAddsBefore).toBeGreaterThanOrEqual(1);
    expect(rejAddsBefore).toBeGreaterThanOrEqual(1);
    expect(pageHideAddsBefore).toBe(0);
    expect(visAddsBefore).toBe(0);

    // Uncaught exception in hosted iframe routes scrubbed summary through host.track
    captureCloudException(new Error('Hosted crash Bearer tok_abc123'), { source: 'window_error' });
    expect(host.track).toHaveBeenCalledWith(
      WEB_CLIENT_EXCEPTION_EVENT,
      expect.objectContaining({
        error_source: 'window_error',
        error_name: 'Error',
        error_message: 'Hosted crash [redacted authorization]',
      }),
    );
    const hostedCallProps = (host.track as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as Record<
      string,
      unknown
    >;
    expect(String(hostedCallProps?.error_message ?? '')).not.toContain('tok_abc123');

    unmount();

    expect(window.fetch).toBe(fetchMock);
    expect(removeSpy.mock.calls.filter(([type]) => type === 'error').length).toBe(errorAddsBefore);
    expect(removeSpy.mock.calls.filter(([type]) => type === 'unhandledrejection').length).toBe(rejAddsBefore);
    expect(removeSpy.mock.calls.filter(([type]) => type === 'pagehide').length).toBe(pageHideAddsBefore);
    expect(docRemoveSpy.mock.calls.filter(([type]) => type === 'visibilitychange').length).toBe(visAddsBefore);

    // Also verify standalone attachHostedCloudErrorListeners ref-counting
    const relA = attachHostedCloudErrorListeners();
    const relB = attachHostedCloudErrorListeners();
    relA();
    relB();

    window.fetch = originalWindowFetch;
  });

  it('replays early user/context calls once Lens initializes and restores standalone tracing across unmount/remount', async () => {
    const baseFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}'));
    window.fetch = baseFetch as unknown as typeof fetch;
    const mock = makeMockLens();

    // Session resolves BEFORE /api/analytics/config arrives (boot race).
    setCloudLensUserId('member-early-1');
    syncCloudLensContext({
      workspaceId: 'ws-early-1',
      workspaceRole: 'owner',
      authMode: 'oidc',
    });

    const unmount1 = acquireStandaloneCloudMount();
    registerStandaloneCloudLens(
      {
        enabled: false,
        env: 'prod',
        key: null,
        host: null,
        installationId: null,
        identityMode: 'browser',
        lens: {
          app: 'open-design-cloud-web',
          environment: 'prod',
          tracker: { spmA: 'a_od_cloud_prod' },
        },
      },
      { createLensImpl: () => mock.client },
    );

    expect(mock.client.identify).toHaveBeenCalledWith('member-early-1');
    expect(mock.contexts.some((entry) => entry.patch.workspaceId === 'ws-early-1')).toBe(true);

    // Explicit null clears stale workspace context on logout.
    syncCloudLensContext({ workspaceId: null, workspaceRole: null });
    expect(mock.contexts.some((entry) => entry.patch.workspaceId === null)).toBe(true);

    // Unmount (e.g. React StrictMode) restores window.fetch; remount restores tracing!
    unmount1();
    expect(window.fetch).toBe(baseFetch);

    const unmount2 = acquireStandaloneCloudMount();
    expect(window.fetch).not.toBe(baseFetch);
    await window.fetch('/api/workspace/context');
    const hdrs = new Headers(baseFetch.mock.calls[0]?.[1]?.headers);
    expect(hdrs.get(TRACEPARENT_HEADER)).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);

    unmount2();
    expect(window.fetch).toBe(baseFetch);
  });

  it('normalizes routes (including /private/<JWE>) and strips cloud secrets & camelCase sensitive keys', () => {
    const sampleJwe = 'eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..iv1234567890.ct1234567890.tag1234567890';
    const samplePat = 'od_mcp_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
    expect(normalizeRoutePath('/projects/550e8400-e29b-41d4-a716-446655440000?a=1')).toBe('/projects/:id');
    expect(normalizeRoutePath('/share/AbCdEfGhIjKlMnOpQrSt1234')).toBe('/share/:id');
    expect(normalizeRoutePath(`/private/${sampleJwe}/index.html`)).toBe('/private/:token/index.html');
    expect(
      scrubCloudProperties({
        $el_text: 'typed password',
        accessToken: 'secret-1',
        apiKey: 'secret-2',
        uploadToken: 'secret-3',
        publicToken: 'secret-4',
        userEmail: 'alice@example.com',
        promptText: 'my secret prompt',
        rawHtml: '<div>secret</div>',
        inputValue: 'typed',
        credential: 'cred',
        signature: 'sig',
        message: `PAT ${samplePat} JWE ${sampleJwe} grant amr-grant-xyz987_123`,
        safe_key: 'ok',
        count: 3,
      }),
    ).toEqual({
      message: 'PAT [REDACTED_MCP_TOKEN] JWE [REDACTED_JWE] grant [REDACTED_GRANT]',
      safe_key: 'ok',
      count: 3,
    });
  });

  it('correlates queued track requestId onto the next same-origin cloud fetch without leaking to third-party or later requests', async () => {
    const baseFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}'));
    window.fetch = baseFetch as unknown as typeof fetch;

    const release = installCloudTraceFetch(() => ({}));
    queuePendingCloudRequestId('req-join-001');

    // Foreign S3 upload must NOT consume or receive the queued requestId
    await window.fetch('https://s3.amazonaws.com/bucket/file?X-Amz-Signature=abc', { method: 'PUT' });
    expect(baseFetch.mock.calls[0]?.[1]?.headers).toBeUndefined();

    // Immediately following same-origin API call MUST reuse req-join-001
    queuePendingCloudRequestId('req-join-002');
    const p1 = window.fetch('/api/design/workspaces/ws1/projects', { method: 'POST' });
    const p2 = window.fetch('/api/design/workspaces/ws1/projects', { method: 'GET' });
    await Promise.all([p1, p2]);

    const h1 = new Headers(baseFetch.mock.calls[1]?.[1]?.headers);
    const h2 = new Headers(baseFetch.mock.calls[2]?.[1]?.headers);
    expect(h1.get(REQUEST_ID_HEADER)).toBe('req-join-002');
    expect(h2.get(REQUEST_ID_HEADER)).not.toBe('req-join-002');
    expect(h2.get(REQUEST_ID_HEADER)).toBeTruthy();

    // Unconsumed requestId auto-expires on next microtask
    queuePendingCloudRequestId('req-expired-003');
    await Promise.resolve();
    await window.fetch('/api/workspace/context');
    const h3 = new Headers(baseFetch.mock.calls[3]?.[1]?.headers);
    expect(h3.get(REQUEST_ID_HEADER)).not.toBe('req-expired-003');

    release();
  });

  it('binds canonical appUserId once per credentialRevision across workspace switches and prevents synchronous exception re-entrancy', async () => {
    const mock = makeMockLens();
    const resolveAppUserId = vi.fn(async () => 'app-user-canonical-42');

    // Calling syncCloudAuthSession before Lens is active does NOT trigger network fetches
    syncCloudAuthSession({
      authenticated: true,
      mode: 'oidc',
      credentialRevision: 'rev-1',
      resolveAppUserId,
    });
    expect(resolveAppUserId).not.toHaveBeenCalled();

    const teardown = initCloudWebLens(
      {
        enabled: false,
        env: 'prod',
        key: null,
        host: null,
        installationId: null,
        identityMode: 'browser',
        lens: {
          app: 'open-design-cloud-web',
          environment: 'prod',
          tracker: { spmA: 'a_od_cloud_prod' },
        },
      },
      { createLensImpl: () => mock.client },
    );

    await waitFor(() => {
      expect(mock.client.getContext().userId).toBe('app-user-canonical-42');
    });
    expect(mock.client.identify).toHaveBeenCalledTimes(1);
    expect((mock.client.identify as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe(
      'app-user-canonical-42',
    );
    expect(resolveAppUserId).toHaveBeenCalledTimes(1);

    // Switching workspaces with the same credentialRevision keeps the SAME user_id and makes zero extra fetches
    syncCloudLensContext({ workspaceId: 'ws-team-2', workspaceRole: 'member' });
    syncCloudAuthSession({
      authenticated: true,
      mode: 'oidc',
      credentialRevision: 'rev-1',
      resolveAppUserId,
    });
    expect(resolveAppUserId).toHaveBeenCalledTimes(1);

    // Logout resets identity cleanly
    syncCloudAuthSession({ authenticated: false, mode: 'oidc' });
    expect(mock.client.reset).toHaveBeenCalledTimes(1);

    // Synchronous re-entrancy guard: if track() triggers another captureCloudException, it short-circuits
    let trackCallCount = 0;
    (mock.client.track as ReturnType<typeof vi.fn>).mockImplementation(() => {
      trackCallCount += 1;
      if (trackCallCount === 1) {
        captureCloudException(new Error('Re-entrant boom'), { source: 'window_error' });
      }
    });
    captureCloudException(new Error('Outer boom'), { source: 'handled_exception' });
    expect(trackCallCount).toBe(1);

    teardown();

    // Hosted fallback exception includes active workspace_id when present
    const hostedTrack = vi.fn();
    syncCloudLensContext({ workspaceId: 'ws-hosted-9' });
    const hostedTeardown = initCloudWebLens(
      {
        enabled: false,
        env: 'test',
        key: null,
        host: null,
        installationId: null,
        identityMode: 'browser',
        lens: { app: 'open-design-cloud-web', environment: 'test' },
      },
      { hosted: true, apiPrefix: '/api/design', hostedTrack },
    );
    captureCloudException(new Error('Hosted workspace boom'), { source: 'handled_exception' });
    expect(hostedTrack).toHaveBeenCalledWith(
      WEB_CLIENT_EXCEPTION_EVENT,
      expect.objectContaining({
        workspace_id: 'ws-hosted-9',
        error_source: 'handled_exception',
      }),
    );
    hostedTeardown();
  });
});
