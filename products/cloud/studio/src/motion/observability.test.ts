// @vitest-environment happy-dom

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { apiUrl } from '../../../shared/api-paths';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchesTracePropagationTargets } from '@sentry/core';
import {
  RUNTIME_CONFIG_GLOBAL_KEY,
  type BrowserObservabilityConfig,
} from '@openmotion/observability/config';
import {
  addObservabilityBreadcrumb,
  captureBrowserException,
  captureReactBoundaryError,
  captureStudioRenderCrash,
  createReactRootErrorHandlers,
  flushBrowserObservability,
  initBrowserObservability,
  isBrowserObservabilityEnabled,
  normalizeObservabilityRoute,
  recordPerformanceMetric,
  rememberStudioCrashFrame,
  resetBrowserObservabilityForTests,
  resolveProductDomain,
  setObservabilityContext,
  waitForBrowserObservabilityReady,
  type SentryBrowserSdkLike,
} from '@openmotion/observability/browser';
import {
  installBrowserMemoryMonitor,
  resetBrowserMemoryMonitorForTests,
} from '@openmotion/observability/memory';
import { browserRequest } from './diagnosticRequests';
import { readWorkspacePage } from './workspacePageRouting';
import { resolveWorkspaceRouteDomain, workspaceRouteRegistry } from '../router/routeRegistry';

const TEST_DSN = 'https://publickey@sentry.example.invalid/42';

function createFakeSdk() {
  let capturedOptions: Record<string, unknown> | null = null;
  const sdk: SentryBrowserSdkLike = {
    init: vi.fn((options) => {
      capturedOptions = options as Record<string, unknown>;
      return undefined;
    }) as unknown as SentryBrowserSdkLike['init'],
    browserTracingIntegration: vi.fn((opts) => ({
      name: 'BrowserTracing',
      opts,
    })) as unknown as SentryBrowserSdkLike['browserTracingIntegration'],
    captureException: vi.fn(() => 'evt-1'),
    captureReactException: vi.fn(() => 'react-evt-1'),
    reactErrorHandler: vi.fn(() => vi.fn()),
    setUser: vi.fn(),
    setTag: vi.fn(),
    setContext: vi.fn(),
    addBreadcrumb: vi.fn(),
    flush: vi.fn(async () => true),
    metrics: {
      count: vi.fn(),
      gauge: vi.fn(),
      distribution: vi.fn(),
    },
  };
  return {
    sdk,
    getOptions: () => capturedOptions,
  };
}

const LENS_DAILY_ERROR_LIMIT = 12;

describe('@openmotion/observability/browser', () => {
  beforeEach(() => {
    // Lens keeps its daily error limit in IndexedDB. Start each case with an empty one.
    globalThis.indexedDB = new IDBFactory();
    resetBrowserObservabilityForTests();
    delete (window as unknown as Record<string, unknown>)[RUNTIME_CONFIG_GLOBAL_KEY];
  });

  afterEach(() => {
    resetBrowserObservabilityForTests();
    resetBrowserMemoryMonitorForTests();
    delete (window as unknown as Record<string, unknown>)[RUNTIME_CONFIG_GLOBAL_KEY];
  });

  it('keeps request paths across span and envelope formats', () => {
    const { sdk } = createFakeSdk();
    const on = vi.fn();
    vi.mocked(sdk.init).mockReturnValueOnce({ on } as unknown as ReturnType<typeof sdk.init>);
    initBrowserObservability({ sdk, config: { dsn: TEST_DSN, environment: 'test', tracesSampleRate: 1 } });
    const options = vi.mocked(sdk.init).mock.calls[0][0]!;
    const beforeSpan = options.beforeSendSpan as unknown as (span: Record<string, unknown>) => unknown;
    const url = 'https://app.example.test/catalog?code=fixtureQuery#fragment';
    const attrs = { 'url.full': url, 'url.query': 'code=fixtureQuery', 'url.fragment': 'fragment', 'http.url': url };
    const raw = { name: 'GET ' + url, description: url, attributes: attrs, links: [{ attributes: attrs }] };
    const span = beforeSpan(raw);
    expect(span).toMatchObject({ name: 'GET /catalog', description: '/catalog', attributes: { 'url.full': '/catalog' } });
    expect(JSON.stringify(span)).not.toMatch(/fixtureQuery|fragment/);
    expect(raw.attributes['url.full']).toBe(url);
    const ignored = { attributes: { 'url.full': '/auth/session' } };
    expect(beforeSpan(ignored)).toBeNull();
    const envelope = [
      { trace: { transaction: url } },
      [
        [{ type: 'span', item_count: 2 }, { items: [{ ...ignored }, { name: url, attributes: { 'url.query': { value: 'fixtureQuery' } } }] }],
        [{ type: 'event' }, { request: { url, query_string: 'code=fixtureQuery' }, extra: { url }, contexts: { trace: { data: attrs } } }],
        [{ type: 'transaction' }, { transaction: url, spans: [{ data: attrs }], breadcrumbs: [{ data: { from: url, to: url } }] }],
        [{ type: 'metric' }, { items: [{ attributes: { 'url.full': { value: url } } }] }],
      ],
    ];
    on.mock.calls.find(([event]) => event === 'beforeEnvelope')![1](envelope);
    expect(JSON.stringify(envelope)).not.toMatch(/fixtureQuery|fragment|auth\/session/);
    expect(JSON.stringify(envelope)).toContain('"item_count":1');
    expect(JSON.stringify(envelope)).toContain('"value":"/catalog"');
  });

  it.each([false, true])('omits trace headers on storage redirect routes (custom targets: %s)', custom => {
    const { sdk, getOptions } = createFakeSdk();
    const origin = window.location.origin;
    initBrowserObservability({ sdk, config: {
      dsn: TEST_DSN, environment: 'test', tracesSampleRate: 1,
      ...(custom && { tracePropagationTargets: [origin, '/motion-api/', 'https://services.example.test/'] }),
    } });
    const targets = getOptions()!.tracePropagationTargets as Array<string | RegExp>;
    function propagates(input: string) {
      const url = new URL(input, origin);
      return matchesTracePropagationTargets(url.href, targets) ||
        (url.origin === origin && matchesTracePropagationTargets(url.pathname, targets));
    }
    for (const path of [
      ...['email-flow/start', 'email-flow/verify', 'email-flow/complete', 'sign-in/email', 'get-session']
        .map(path => new URL('api/auth/' + path, origin).pathname),
      '/auth/session', '/studio/_api/game/auth/session',
      'https://services.example.test/api/auth/account/resolve', 'https://services.example.test/api/auth/list-sessions',
      '/api/projects/p/preview/assets/soundtrack.m4a?original=1',
      '/api/projects/p/sprite-sheet/0/video.mp4', '/api/projects/p/thumbnail?time=1',
      '/api/projects/p/image-thumbnail/assets/image.webp', '/api/projects/p/renders/file/export.mp4',
      '/motion-api/assets/a/versions/v/file', '/motion-api/assets/a/versions/v/file?frame=1', '/motion-api/assets/a/versions/v/thumbnail',
      '/motion-api/project-archives/a/file', '/motion-api/exports/j/view', '/api/render/j/view?frame=1', '/api/render/j/download',
      '/api/templates/t/poster', '/motion-api/templates/t/source/assets/font.woff2', '/api/template-source/t/logo.svg',
      'https://storage.example.test/catalog/blobs/b',
    ]) expect(propagates(path), path).toBe(false);
    for (const path of [
      '/motion-api/projects', '/api/projects/p/waveform/assets/soundtrack.m4a',
      '/api/projects/p/file-source?path=assets/soundtrack.m4a', '/motion-api/preview/open',
      apiUrl('catalog?next=/auth/session'), apiUrl('projects/auth/files'), apiUrl('catalog#/auth/session'),
      '/api/render/j/progress', '/motion-api/templates/t/clone',
    ]) expect(propagates(path), path).toBe(true);
    expect(propagates('https://services.example.test/health')).toBe(custom);
  });

  it('stays completely disabled (no-op) and never triggers lazy loader when runtime config is absent', async () => {
    const loader = vi.fn(async () => createFakeSdk().sdk);
    expect(initBrowserObservability({ loader })).toBe(false);
    expect(isBrowserObservabilityEnabled()).toBe(false);
    expect(loader).not.toHaveBeenCalled();

    expect(captureBrowserException(new Error('ignored'))).toBeUndefined();
    expect(captureReactBoundaryError(new Error('ignored'), { componentStack: '' })).toBeUndefined();
    expect(captureStudioRenderCrash(new Error('ignored'), 'RouteErrorBoundary')).toBe('unknown');
    expect(createReactRootErrorHandlers()).toEqual({});
    setObservabilityContext({ userId: 'u-1', workspaceId: 'w-1', projectId: 'p-1' });
    recordPerformanceMetric('openmotion.studio.load_ms', 120, { unit: 'millisecond' });
    addObservabilityBreadcrumb({ category: 'studio', message: 'opened' });
    expect(await flushBrowserObservability()).toBe(false);
    expect(loader).not.toHaveBeenCalled();
  });

  it('lazily loads the Sentry SDK when configured and replays buffered early-boot calls', async () => {
    const config: BrowserObservabilityConfig = {
      dsn: TEST_DSN,
      environment: 'production',
      release: 'openmotion@1.0.0',
      tracesSampleRate: 0.1,
    };
    (window as unknown as Record<string, unknown>)[RUNTIME_CONFIG_GLOBAL_KEY] = config;

    const { sdk } = createFakeSdk();
    let resolveLoader!: (value: SentryBrowserSdkLike) => void;
    const loader = vi.fn(
      () =>
        new Promise<SentryBrowserSdkLike>((resolve) => {
          resolveLoader = resolve;
        }),
    );

    expect(initBrowserObservability({ loader })).toBe(true);
    expect(isBrowserObservabilityEnabled()).toBe(true);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(sdk.init).not.toHaveBeenCalled();

    // Early calls before the async chunk arrives are buffered cleanly
    setObservabilityContext({ userId: 'u-early', workspaceId: 'ws-early', projectId: 'p-early' });
    addObservabilityBreadcrumb({ category: 'boot', message: 'starting' });
    recordPerformanceMetric('openmotion.studio.load_ms', 88, { unit: 'millisecond' });
    const rootHandlers = createReactRootErrorHandlers();
    rootHandlers.onUncaughtError?.(new Error('early root boom'), { componentStack: '\n in Root' });

    resolveLoader(sdk);
    expect(await waitForBrowserObservabilityReady()).toBe(true);

    expect(sdk.init).toHaveBeenCalledTimes(1);
    expect(sdk.setUser).toHaveBeenCalledWith({ id: 'u-early' });
    expect(sdk.setTag).toHaveBeenCalledWith('workspace_id', 'ws-early');
    expect(sdk.setTag).toHaveBeenCalledWith('project_id', 'p-early');
    expect(sdk.addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({ category: 'boot', message: 'starting' }),
    );
    expect(sdk.metrics.distribution).toHaveBeenCalledWith('openmotion.studio.load_ms', 88, {
      unit: 'millisecond',
    });
    expect(sdk.setTag).toHaveBeenCalledWith('error_boundary', 'ReactRootUncaught');
    expect(sdk.captureReactException).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'early root boom' }),
      { componentStack: '\n in Root' },
    );
  });

  it('never treats formatted text as a frame, even for a loaded module and a matching error header', () => {
    const url = 'https://studio.example.invalid/editor-assets/page-AbC123xy.js';
    vi.stubGlobal('location', new URL(url));
    vi.stubGlobal('performance', { getEntriesByName: () => [{ initiatorType: 'script', responseStatus: 200 }] });
    try {
      const error = new Error('message at ' + url + ':101:102\n    at ' + url + ':103:104');
      error.name = 'custom\n    at ' + url + ':105:106';
      error.stack = error.toString() + '\n    at Page (' + url + ':7:18)';
      rememberStudioCrashFrame(error);
      expect(captureStudioRenderCrash(error, 'RouteErrorBoundary')).toBe('unknown');
      error.message = error.message.split('\n')[0];
      rememberStudioCrashFrame(error);
      expect(captureStudioRenderCrash(error, 'SettingsSurfaceBoundary')).toBe('unknown');
      error.message = 'different from the cached stack';
      rememberStudioCrashFrame(error);
      expect(captureStudioRenderCrash(error, 'RouteErrorBoundary')).toBe('unknown');
      error.stack = error.toString() + '\n    at arbitrary note at ' + url + ':99:99';
      rememberStudioCrashFrame(error);
      expect(captureStudioRenderCrash(error, 'SettingsSurfaceBoundary')).toBe('unknown');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('preserves native stack formatting and leaves existing formatters alone', () => {
    const previous = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
    try {
      Reflect.deleteProperty(Error, 'prepareStackTrace');
      const fresh = new Error('original message');
      rememberStudioCrashFrame(fresh);
      expect(fresh.stack).toMatch(/^Error: original message\n    at /);
      const cached = new Error('cached message');
      const original = cached.stack;
      rememberStudioCrashFrame(cached);
      expect(cached.stack).toBe(original);
      expect(Object.hasOwn(Error, 'prepareStackTrace')).toBe(false);

      const format = vi.fn(() => 'custom format');
      Error.prepareStackTrace = format;
      const custom = new Error('private');
      rememberStudioCrashFrame(custom);
      expect(Error.prepareStackTrace).toBe(format);
      expect(format).not.toHaveBeenCalled();
      expect(custom.stack).toBe('custom format');
      expect(captureStudioRenderCrash(custom, 'RouteErrorBoundary')).toBe('unknown');
    } finally {
      if (previous) Object.defineProperty(Error, 'prepareStackTrace', previous);
      else Reflect.deleteProperty(Error, 'prepareStackTrace');
    }
  });

  it('reports only bounded render categories, error names and route templates', async () => {
    const { sdk } = createFakeSdk();
    const sendEvent = vi.fn();
    const beforeSend = vi.fn(event => event);
    vi.mocked(sdk.init).mockReturnValue({ sendEvent, getOptions: () => ({ beforeSend }) } as ReturnType<typeof sdk.init>);
    initBrowserObservability({ sdk, config: { dsn: TEST_DSN, environment: 'test', tracesSampleRate: 0 } });
    const hostile = new Error('private');
    Object.defineProperty(hostile, 'name', { get() { throw new Error('private'); } });
    const cases = [
      ['/studio/design/projects/private', new TypeError('private'), '/design/projects/:id', 'TypeError', 'render'],
      ['/settings/private', new Error('Unable to preload CSS for https://private.test'), '/settings/:section', 'Error', 'css_load'],
      ['/agent/private', new TypeError('Failed to fetch dynamically imported module: private'), '/agent/:id', 'TypeError', 'chunk_load'],
      ['/studio/studios/private/private', Object.assign(new Error('private'), { name: 'private' }), '/studios/:studio/:scene', 'Error', 'render'],
      ['/studio/ads/private', new Error('private'), '/ads/:id', 'Error', 'render'],
      ['/studio/mcp', new Error('private'), '/mcp', 'Error', 'render'],
      ['/private', hostile, '/:unknown', 'unknown', 'render'],
      ['/explore', 'private', '/explore', 'unknown', 'render'],
    ] as const;
    try {
      for (const [path, error, route, name, category] of cases) {
        vi.stubGlobal('location', new URL('https://private.test' + path + '?private#private'));
        captureStudioRenderCrash(error, 'SectionErrorBoundary');
        await Promise.resolve();
        expect(sendEvent.mock.lastCall?.[0].tags).toMatchObject({
          error_boundary: 'SectionErrorBoundary', error_name: name, error_category: category, route_template: route,
        });
      }
      expect(sendEvent).toHaveBeenCalledTimes(cases.length);
      expect(beforeSend).toHaveBeenCalledTimes(cases.length);
      expect(JSON.stringify([sendEvent.mock.calls, beforeSend.mock.calls])).not.toContain('private');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('buffers only the prepared render event and honors Lens decisions without inheriting scope data', async () => {
    const { sdk } = createFakeSdk();
    const sendEvent = vi.fn();
    const beforeSend = vi.fn().mockReturnValue({ user: { id: 'private' } });
    vi.mocked(sdk.init).mockReturnValue({ sendEvent, getOptions: () => ({ beforeSend }) } as ReturnType<typeof sdk.init>);
    initBrowserObservability({
      config: { dsn: TEST_DSN, environment: 'test', tracesSampleRate: 0 },
      loader: async () => sdk,
    });
    const error = new Error('private');
    Object.defineProperty(error, 'stack', { get() { throw new Error('private'); } });
    rememberStudioCrashFrame(error);
    captureStudioRenderCrash(error, 'RouteErrorBoundary');
    expect(sendEvent).not.toHaveBeenCalled();
    expect(await waitForBrowserObservabilityReady()).toBe(true);
    expect(sendEvent).toHaveBeenCalledTimes(1);
    expect(sendEvent.mock.calls[0][0].fingerprint).toEqual(['StudioRenderError', 'RouteErrorBoundary', 'unknown']);
    expect(JSON.stringify([sendEvent.mock.calls, beforeSend.mock.calls])).not.toContain('private');

    beforeSend.mockReturnValueOnce(null);
    captureStudioRenderCrash(error, 'SettingsSurfaceBoundary');
    await Promise.resolve();
    expect(sendEvent).toHaveBeenCalledTimes(1);
    sendEvent.mockImplementationOnce(() => { throw new Error('transport failure'); });
    captureStudioRenderCrash(error, 'SettingsSurfaceBoundary');
    await Promise.resolve();
    expect(sendEvent).toHaveBeenCalledTimes(2);
    expect(sdk.setTag).not.toHaveBeenCalledWith('error_boundary', expect.anything());
    expect(sdk.captureException).not.toHaveBeenCalled();
    expect(sdk.captureReactException).not.toHaveBeenCalled();
  });

  it('captures fatal captureStudioRenderCrash at 100% when enabled while honoring 0 kill-switch and privacy isolation', async () => {
    const sampleCases = [
      { errorSampleRate: 0, random: 0, expectedSends: 0 },
      { errorSampleRate: 1, random: 0.9999, expectedSends: 1 },
      { errorSampleRate: 0.25, random: 0.5, expectedSends: 1 },
      { errorSampleRate: 0.25, random: 0.1, expectedSends: 1 },
    ];
    for (const testCase of sampleCases) {
      resetBrowserObservabilityForTests();
      const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(testCase.random);
      const { sdk } = createFakeSdk();
      const sendEvent = vi.fn();
      const beforeSend = vi.fn((event: unknown) => event);
      vi.mocked(sdk.init).mockReturnValue({
        sendEvent,
        getOptions: () => ({ beforeSend, sampleRate: testCase.errorSampleRate }),
      } as unknown as ReturnType<typeof sdk.init>);
      try {
        initBrowserObservability({
          sdk,
          config: {
            dsn: TEST_DSN,
            environment: 'production',
            tracesSampleRate: 0.02,
            errorSampleRate: testCase.errorSampleRate,
          },
        });
        const secretError = new Error('super-secret-user-text');
        captureStudioRenderCrash(secretError, 'RouteErrorBoundary');
        await Promise.resolve();
        expect(beforeSend).toHaveBeenCalledTimes(testCase.expectedSends);
        expect(sendEvent).toHaveBeenCalledTimes(testCase.expectedSends);
        expect(JSON.stringify([beforeSend.mock.calls, sendEvent.mock.calls])).not.toContain('super-secret-user-text');
      } finally {
        randomSpy.mockRestore();
      }
    }
  });

  it('samples non-fatal errors before Lens session quota so dropped events never starve fatal render crashes', async () => {
    const { sdk } = createFakeSdk();
    const sendEvent = vi.fn();
    let capturedOptions: Record<string, unknown> | undefined;
    vi.mocked(sdk.init).mockImplementation((opts) => {
      capturedOptions = opts as Record<string, unknown>;
      return {
        sendEvent,
        getOptions: () => opts,
      } as unknown as ReturnType<typeof sdk.init>;
    });
    expect(
      initBrowserObservability({
        sdk,
        config: {
          dsn: TEST_DSN,
          environment: 'production',
          tracesSampleRate: 0,
          errorSampleRate: 0.1,
        },
      }),
    ).toBe(true);

    const options = capturedOptions!;
    expect(options.sampleRate).toBe(1);
    const beforeSend = options.beforeSend as (event: Record<string, unknown>, hint?: unknown) => unknown;

    // 20 sampled-out non-fatal errors (Math.random >= 0.1) drop BEFORE charging Lens's error quota
    const highRandom = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      for (let i = 0; i < 20; i += 1) {
        expect(await beforeSend({ message: `dropped-non-fatal-${i}` }, {})).toBeNull();
      }
      // Fatal render crash still captures at 100% even when Math.random >= 0.1 and after 20 sampled-out errors
      captureStudioRenderCrash(new Error('fatal'), 'RouteErrorBoundary');
      await vi.waitFor(() => expect(sendEvent).toHaveBeenCalledTimes(1));
    } finally {
      highRandom.mockRestore();
    }

    // Surviving non-fatal error (Math.random < 0.1) still passes and gets scrubbed
    const lowRandom = vi.spyOn(Math, 'random').mockReturnValue(0.05);
    try {
      expect(await beforeSend({ message: 'kept-non-fatal' }, {})).not.toBeNull();
    } finally {
      lowRandom.mockRestore();
    }
  });

  it('fails closed cleanly if the lazy Sentry SDK chunk fails to load', async () => {
    (window as unknown as Record<string, unknown>)[RUNTIME_CONFIG_GLOBAL_KEY] = {
      dsn: TEST_DSN,
      environment: 'production',
      tracesSampleRate: 0.1,
    };
    const loader = vi.fn(async () => {
      throw new Error('chunk fetch failed');
    });

    expect(initBrowserObservability({ loader })).toBe(true);
    expect(await waitForBrowserObservabilityReady()).toBe(false);
    expect(isBrowserObservabilityEnabled()).toBe(false);
  });

  it('initializes from window runtime config with privacy, tracing, sanitization, and session cap', async () => {
    const config: BrowserObservabilityConfig = {
      dsn: TEST_DSN,
      environment: 'production',
      release: 'openmotion@1.0.0',
      tracesSampleRate: 0.02,
      errorSampleRate: 0.25,
      previewOrigin: 'https://preview.openmotion.example.com',
      appVersion: '1.0.0',
      deploymentMode: 'cloud-container',
    };
    (window as unknown as Record<string, unknown>)[RUNTIME_CONFIG_GLOBAL_KEY] = config;

    const { sdk, getOptions } = createFakeSdk();
    expect(initBrowserObservability({ sdk })).toBe(true);
    // Idempotent second call
    expect(initBrowserObservability({ sdk })).toBe(true);
    expect(sdk.init).toHaveBeenCalledTimes(1);
    expect(isBrowserObservabilityEnabled()).toBe(true);

    const options = getOptions()!;
    expect(options.dsn).toBe(TEST_DSN);
    expect(options.environment).toBe('production');
    expect(options.release).toBe('openmotion@1.0.0');
    expect(options.sendDefaultPii).toBe(false);
    expect(options.propagateTraceparent).toBe(true);
    expect(options.tracesSampleRate).toBe(0.02);
    // SDK sampleRate stays 1 when errorSampleRate > 0 because sampling runs in beforeSend
    // ahead of Lens's per-session quota check (preventing Sentry v11 quota burn and double-sampling).
    expect(options.sampleRate).toBe(1);
    expect(sdk.browserTracingIntegration).toHaveBeenCalledWith(
      expect.objectContaining({
        shouldCreateSpanForRequest: expect.any(Function),
      }),
    );

    // Trace propagation only matches same-origin API routes (never S3 presigned URLs)
    const targets = options.tracePropagationTargets as Array<string | RegExp>;
    expect(targets.some((t) => t instanceof RegExp && t.test('/motion-api/projects'))).toBe(true);
    expect(
      targets.some((t) => t instanceof RegExp && t.test('https://s3.example.com/bucket/object')),
    ).toBe(false);

    // beforeSend filters stackless/offline noise & preview origin while keeping first-party crashes and wrapped chains.
    const beforeSend = options.beforeSend as (
      event: Record<string, unknown>,
      hint?: Record<string, unknown>,
    ) => Promise<Record<string, unknown> | null>;
    expect(await beforeSend({ message: 'ResizeObserver loop limit exceeded' })).toBeNull();
    expect(await beforeSend({ message: 'Script error.' })).toBeNull();
    expect(await beforeSend({ message: 'Non-Error promise rejection captured with value: undefined' })).toBeNull();
    expect(await beforeSend({ exception: { values: [{ type: 'TypeError', value: 'Failed to fetch' }] } })).toBeNull();
    expect(await beforeSend({ exception: { values: [{ type: 'QuotaExceededError', value: 'Quota exceeded' }] } })).toBeNull();
    expect(await beforeSend({ exception: { values: [{ type: 'NotAllowedError', value: "play() failed because the user didn't interact" }] } })).toBeNull();
    expect(await beforeSend({
      exception: { values: [{ type: 'Error', value: 'safari ext', stacktrace: { frames: [{ filename: 'webkit-masked-url://hidden/' }] } }] },
    })).toBeNull();
    expect(await beforeSend({ tags: { error_source: 'http_client', http_status: '501' } })).toBeNull();
    expect(await beforeSend({ tags: { error_source: 'http_client', http_status: '402' } })).toBeNull();
    expect(
      await beforeSend({
        exception: {
          values: [
            {
              type: 'Error',
              value: 'preview error',
              stacktrace: {
                frames: [{ abs_path: 'https://preview.openmotion.example.com/api/projects/p1/preview' }],
              },
            },
          ],
        },
      }),
    ).toBeNull();

    // First-party Studio stacks, ErrorBoundary failures, and wrapped exception chains must never be dropped as noise.
    const studioFrame = { filename: 'https://apps.open-design.ai/editor-assets/index-abc12345.js', lineno: 42, colno: 17 };
    const onLineSpy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    const samplePassSpy = vi.spyOn(Math, 'random').mockReturnValue(0.05);
    let keptCount = 0;
    try {
      expect(await beforeSend({
        exception: { values: [{ type: 'TypeError', value: 'Failed to fetch', stacktrace: { frames: [studioFrame] } }] },
      })).not.toBeNull();
      keptCount++;
      expect(await beforeSend({
        exception: { values: [{ type: 'QuotaExceededError', value: 'Quota exceeded', stacktrace: { frames: [studioFrame] } }] },
      })).not.toBeNull();
      keptCount++;
      expect(await beforeSend({
        exception: {
          values: [
            { type: 'TypeError', value: 'Failed to fetch' },
            { type: 'Error', value: 'Studio boot failed', stacktrace: { frames: [studioFrame] } },
          ],
        },
      })).not.toBeNull();
      keptCount++;

      onLineSpy.mockReturnValue(false);
      // Offline browser drops raw unwrapped fetch TypeError even with a frame, unless it hit an ErrorBoundary.
      expect(await beforeSend({
        exception: { values: [{ type: 'TypeError', value: 'Failed to fetch', stacktrace: { frames: [studioFrame] } }] },
      })).toBeNull();
      expect(await beforeSend({
        tags: { error_boundary: 'StudioErrorBoundary' },
        exception: { values: [{ type: 'TypeError', value: 'Failed to fetch dynamically', stacktrace: { frames: [studioFrame] } }] },
      })).not.toBeNull();
      keptCount++;
    } finally {
      onLineSpy.mockRestore();
    }

    // beforeSendTransaction drops transactions from previewOrigin (options passed as 3rd argument).
    const beforeSendTransaction = options.beforeSendTransaction as (
      event: Record<string, unknown>,
      hint?: Record<string, unknown>,
    ) => Record<string, unknown> | null;
    expect(
      beforeSendTransaction({ request: { url: 'https://preview.openmotion.example.com/api/projects/p1/preview' } }),
    ).toBeNull();

    // Real first-party errors preserve line/column numbers for OPEND-7606 sourcemap resolution.
    const realCrash = await beforeSend({
      message: 'Failed fetch https://motion.example.com/api/projects/p1/preview?preview_token=secret999',
      exception: {
        values: [{
          type: 'TypeError',
          value: 'Cannot read properties of undefined',
          stacktrace: { frames: [studioFrame] },
        }],
      },
      request: { cookies: { om_session: 'secret' }, data: { body: 'private' } },
    });
    expect(realCrash).not.toBeNull();
    keptCount++;
    expect(String(realCrash?.message)).not.toContain('secret999');
    expect((realCrash?.request as Record<string, unknown>)?.cookies).toBeUndefined();
    const preservedFrame = (realCrash?.exception as { values?: Array<{ stacktrace?: { frames?: Array<{ lineno?: number; colno?: number }> } }> })?.values?.[0]?.stacktrace?.frames?.[0];
    expect(preservedFrame).toMatchObject({ lineno: 42, colno: 17 });

    // Remaining allowed events hit Lens's limit of 12 ordinary errors per UTC day; next event is dropped.
    try {
      for (let i = 0; i < LENS_DAILY_ERROR_LIMIT - keptCount; i++) {
        expect(await beforeSend({ message: `err-${i}` })).not.toBeNull();
      }
      expect(await beforeSend({ message: 'err-over-cap' })).toBeNull();
    } finally {
      samplePassSpy.mockRestore();
    }

    // beforeBreadcrumb drops Sentry ingest URLs
    const beforeBreadcrumb = options.beforeBreadcrumb as (
      crumb: Record<string, unknown>,
    ) => Record<string, unknown> | null;
    expect(
      beforeBreadcrumb({ category: 'fetch', data: { url: 'https://sentry.example.invalid/api/42/envelope/' } }),
    ).toBeNull();

    // React root handlers omit onCaughtError to avoid duplicating ErrorBoundary reports
    const rootHandlers = createReactRootErrorHandlers();
    expect(typeof rootHandlers.onUncaughtError).toBe('function');
    expect(typeof rootHandlers.onRecoverableError).toBe('function');
    expect('onCaughtError' in rootHandlers).toBe(false);

    // Boundary capture and non-PII context tagging (scoped so error_boundary never leaks globally)
    expect(
      captureReactBoundaryError(new Error('crash'), { componentStack: '\n in Timeline' }, 'StudioErrorBoundary'),
    ).toBe('react-evt-1');
    expect(sdk.setTag).toHaveBeenCalledWith('error_boundary', 'StudioErrorBoundary');
    expect(sdk.setTag).toHaveBeenCalledWith('error_boundary', undefined);
    expect(sdk.captureReactException).toHaveBeenCalledWith(expect.any(Error), {
      componentStack: '\n in Timeline',
    });

    setObservabilityContext({
      userId: 'user-123',
      workspaceId: 'ws-456',
      workspaceRole: 'editor',
      projectId: 'proj-789',
      sessionId: 'sess-1',
      page: 'editor',
      authMode: 'oidc',
      hostKind: 'desktop',
      shellVersion: '0.2.1',
      hostPlatform: 'darwin',
      releaseChannel: 'stable',
    });
    expect(sdk.setUser).toHaveBeenCalledWith({ id: 'user-123' });
    expect(sdk.setTag).toHaveBeenCalledWith('workspace_id', 'ws-456');
    expect(sdk.setTag).toHaveBeenCalledWith('project_id', 'proj-789');
    expect(sdk.setTag).toHaveBeenCalledWith('studio_page', 'editor');
    expect(sdk.setTag).toHaveBeenCalledWith('host_kind', 'desktop');
    expect(sdk.setTag).toHaveBeenCalledWith('shell_version', '0.2.1');
    expect(sdk.setTag).toHaveBeenCalledWith('host_platform', 'darwin');
    expect(sdk.setTag).toHaveBeenCalledWith('release_channel', 'stable');

    // Performance metrics
    recordPerformanceMetric('openmotion.preview.first_frame_ms', 412, {
      unit: 'millisecond',
      attributes: { clip_count: 5 },
    });
    recordPerformanceMetric('openmotion.preview.first_frame_ms', -10, { unit: 'millisecond' });
    expect(sdk.metrics.distribution).toHaveBeenCalledTimes(1);
    expect(sdk.metrics.distribution).toHaveBeenCalledWith('openmotion.preview.first_frame_ms', 412, {
      unit: 'millisecond',
      attributes: { clip_count: 5 },
    });

    expect(await flushBrowserObservability(500)).toBe(true);
    expect(sdk.flush).toHaveBeenCalledWith(500);
  });

  it('groups initial bundles by clean URL and limits failures to three per page before the Lens quota', async () => {
    const { sdk, getOptions } = createFakeSdk();
    const shell = document.createElement('div');
    shell.innerHTML = `
      <script src="/editor-assets/boot.js"></script>
      <link rel="modulepreload" href="/editor-assets/main.js">
      <link rel="preload" as="style" href="/editor-assets/main.css">
      <link rel="preload" as="style" href="/editor-assets/page.css">
      <link rel="prefetch" href="/editor-assets/next.js">
    `;
    document.body.append(shell);
    try {
      initBrowserObservability({ sdk, config: { dsn: TEST_DSN, environment: 'test', tracesSampleRate: 0 } });
      const send = getOptions()!.beforeSend as (event: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
      const resource = (tag: string, url: string, status?: string) => send({
        exception: { values: [{ type: 'ResourceLoadError' }] },
        tags: { error_source: 'resource_load', resource_tag: tag, http_status: status },
        extra: { url },
      });
      shell.insertAdjacentHTML('beforeend', '<link rel="preload" as="style" href="/editor-assets/later.css">');
      for (const path of ['next.js', 'later.css', 'genre-casual.webp', 'codex-mark.svg']) {
        expect(await resource('link', '/editor-assets/' + path)).toBeNull();
      }
      expect(await resource('img', '/design-system/providers/logo.svg')).toBeNull();
      expect(await resource('img', '/editor-assets/boot.js')).toBeNull();
      expect(await resource('script', 'https://external.example/editor-assets/boot.js')).toBeNull();
      expect(await resource('script', '/editor-assets/main.css')).toBeNull();
      const main = location.origin + '/editor-assets/main.js';
      expect(await resource('link', main + '?v=1#part', '503')).toMatchObject({
        fingerprint: ['studio-bundle', main],
        exception: { values: [{ type: 'StudioBundleLoadError' }] },
        tags: { resource_url: main, http_status: '503' },
        extra: { url: main },
      });
      for (let i = 0; i < 55; i++) expect(await resource('script', main + '?v=' + i)).toBeNull();
      expect(await resource('script', '/editor-assets/boot.js')).not.toBeNull();
      expect(await resource('link', '/editor-assets/main.css')).not.toBeNull();
      expect(await resource('link', '/editor-assets/page.css')).toBeNull();
      expect(await send({ tags: { error_source: 'http_client', http_status: '502' } })).not.toBeNull();
      expect(await send({ message: 'ordinary exception' })).not.toBeNull();
    } finally {
      shell.remove();
    }
  });

  it('captures unexpected 5xx HTTP errors (excluding 4xx/501) and Studio bundles while skipping storage redirects and previewOrigin', async () => {
    const happyDomCtrl = (globalThis as unknown as { happyDOM?: { setURL: (url: string) => void } }).happyDOM;
    const prevHref = window.location.href;
    happyDomCtrl?.setURL('https://app.open-design.ai/studio');

    const captured: Array<{
      error: unknown;
      level?: string;
      tags: Record<string, string>;
      extras: Record<string, unknown>;
      fingerprint?: string[];
    }> = [];

    const { sdk } = createFakeSdk();
    let activeScope: {
      level?: string;
      tags: Record<string, string>;
      extras: Record<string, unknown>;
      fingerprint?: string[];
    } | null = null;
    sdk.withScope = vi.fn((cb: (scope: unknown) => void) => {
      activeScope = { tags: {}, extras: {} };
      const scope = {
        setLevel: (lvl: string) => {
          if (activeScope) activeScope.level = lvl;
        },
        setTag: (k: string, v: string) => {
          if (activeScope) activeScope.tags[k] = v;
        },
        setExtras: (e: Record<string, unknown>) => {
          if (activeScope) Object.assign(activeScope.extras, e);
        },
        setFingerprint: (fp: string[]) => {
          if (activeScope) activeScope.fingerprint = fp;
        },
      };
      try {
        cb(scope);
      } finally {
        activeScope = null;
      }
    }) as unknown as SentryBrowserSdkLike['withScope'];
    sdk.captureException = vi.fn((err: unknown) => {
      captured.push({
        error: err,
        level: activeScope?.level,
        tags: { ...(activeScope?.tags ?? {}) },
        extras: { ...(activeScope?.extras ?? {}) },
        fingerprint: activeScope?.fingerprint,
      });
      return `evt-${captured.length}`;
    }) as unknown as SentryBrowserSdkLike['captureException'];

    const motionApiBase = '/motion-api';
    const motionPath = (suffix: string) => `${motionApiBase}${suffix}`;
    const origFetch = window.fetch;
    window.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/projects/broken')) {
        return new Response('Bad Gateway', {
          status: 502,
          statusText: 'Bad Gateway',
          headers: { 'x-request-id': 'req-502-abc' },
        });
      }
      if (url.endsWith('/projects/missing')) {
        return new Response('Not Found', { status: 404, statusText: 'Not Found' });
      }
      if (url.endsWith('/projects/not-implemented')) {
        return new Response('Not Implemented', { status: 501, statusText: 'Not Implemented' });
      }
      if (url.endsWith('/billing/insufficient')) {
        return new Response('Payment Required', { status: 402, statusText: 'Payment Required' });
      }
      if (url.endsWith('/assets/a1/versions/v1/file')) {
        return new Response('Forbidden', { status: 403 });
      }
      if (url.includes('preview.openmotion.example.com')) {
        return new Response('Preview Error', { status: 500 });
      }
      if (url.includes('/t/events')) {
        return new Response('Collector Unavailable', { status: 503 });
      }
      return new Response('OK', { status: 200 });
    }) as typeof fetch;

    const elements: HTMLElement[] = [];
    const dispatchResourceError = (el: HTMLElement) => {
      document.body.appendChild(el);
      elements.push(el);
      el.dispatchEvent(new Event('error', { bubbles: false }));
    };

    try {
      expect(
        initBrowserObservability({
          sdk,
          config: {
            dsn: TEST_DSN,
            environment: 'test',
            tracesSampleRate: 0.1,
            previewOrigin: 'https://preview.openmotion.example.com',
          },
        }),
      ).toBe(true);

      // 1. HTTP error capture (unexpected 5xx only; skips 4xx, 501, storage redirects, previewOrigin, /t/events)
      for (const probeUrl of [
        motionPath('/projects/broken'),
        motionPath('/projects/missing'),
        motionPath('/projects/not-implemented'),
        motionPath('/billing/insufficient'),
        motionPath('/assets/a1/versions/v1/file'),
        'https://preview.openmotion.example.com/api/render',
        '/t/events',
      ]) {
        await browserRequest(probeUrl);
      }

      // 2. Only Studio bundle URLs should reach the SDK.
      const cdnImg = document.createElement('img');
      cdnImg.setAttribute('src', 'https://r.open-design.ai/opengame/covers/demo.webp?token=secret123');
      dispatchResourceError(cdnImg);

      const appScript = document.createElement('script');
      appScript.type = 'application/json';
      appScript.setAttribute('src', '/editor-assets/index-abc123.js');
      dispatchResourceError(appScript);

      const previewImg = document.createElement('img');
      previewImg.setAttribute('src', 'https://preview.openmotion.example.com/sprites/hero.png');
      dispatchResourceError(previewImg);

      const storageThumb = document.createElement('img');
      storageThumb.setAttribute('src', '/motion-api/assets/a1/versions/v1/thumbnail');
      dispatchResourceError(storageThumb);

      const thirdPartyImg = document.createElement('img');
      thirdPartyImg.setAttribute('src', 'https://third-party.example.net/pixel.gif');
      dispatchResourceError(thirdPartyImg);

      const httpCaptures = captured.filter((c) => c.tags.error_source === 'http_client');
      expect(httpCaptures).toHaveLength(1);
      expect(httpCaptures[0]).toMatchObject({
        level: 'error',
        tags: {
          error_source: 'http_client',
          http_method: 'GET',
          http_status: '502',
          http_status_class: '5xx',
          request_id: 'req-502-abc',
        },
        fingerprint: ['http-client-error', 'GET', '502', '/motion-api/projects/broken'],
      });

      const resourceCaptures = captured.filter((c) => c.tags.error_source === 'resource_load');
      expect(resourceCaptures).toHaveLength(1);
      expect(resourceCaptures[0]).toMatchObject({
        level: 'error',
        tags: {
          error_source: 'resource_load',
          resource_tag: 'script',
        },
      });
    } finally {
      for (const el of elements) el.remove();
      window.fetch = origFetch;
      resetBrowserObservabilityForTests();
      if (prevHref) happyDomCtrl?.setURL(prevHref);
    }
  });

  it('scopes error_boundary to the boundary capture so subsequent stackless noise is still dropped', async () => {
    const { sdk, getOptions } = createFakeSdk();
    const globalTags: Record<string, string | undefined> = {};
    let activeScopeTags: Record<string, string | undefined> | null = null;
    const emitted: Array<Record<string, unknown>> = [];

    sdk.setTag = vi.fn((key: string, value: unknown) => {
      globalTags[key] = value === undefined ? undefined : String(value);
    }) as unknown as SentryBrowserSdkLike['setTag'];
    sdk.withScope = vi.fn((cb: (scope: { setTag: (k: string, v: unknown) => void }) => void) => {
      const localTags: Record<string, string | undefined> = { ...globalTags };
      activeScopeTags = localTags;
      try {
        cb({
          setTag: (k: string, v: unknown) => {
            localTags[k] = v === undefined ? undefined : String(v);
          },
        });
      } finally {
        activeScopeTags = null;
      }
    }) as unknown as SentryBrowserSdkLike['withScope'];

    const sendThroughBeforeSend = async (event: Record<string, unknown>) => {
      const mergedTags: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(activeScopeTags ?? globalTags)) {
        if (v !== undefined) mergedTags[k] = v;
      }
      const beforeSend = getOptions()!.beforeSend as (ev: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
      const eventTags = event.tags as Record<string, unknown> | undefined;
      const result = await beforeSend({ ...event, tags: eventTags ? { ...mergedTags, ...eventTags } : mergedTags });
      if (result) emitted.push(result);
      return result;
    };

    sdk.captureReactException = vi.fn((error: Error) => {
      void sendThroughBeforeSend({ exception: { values: [{ type: error.name, value: error.message }] } });
      return 'react-scoped-1';
    }) as unknown as SentryBrowserSdkLike['captureReactException'];

    expect(
      initBrowserObservability({
        sdk,
        config: { dsn: TEST_DSN, environment: 'production', tracesSampleRate: 0.02, errorSampleRate: 1 },
      }),
    ).toBe(true);

    // 1. Fire a React boundary error: its scoped event carries error_boundary and is kept.
    expect(
      captureReactBoundaryError(new TypeError('Failed to fetch'), { componentStack: '\n in Studio' }, 'StudioErrorBoundary'),
    ).toBe('react-scoped-1');
    await vi.waitFor(() => expect(emitted).toHaveLength(1));
    expect((emitted[0]?.tags as Record<string, unknown>)?.error_boundary).toBe('StudioErrorBoundary');
    expect(globalTags.error_boundary).toBeUndefined();

    // 2. Subsequent unrelated stackless noise must NOT inherit error_boundary and must be dropped.
    expect(await sendThroughBeforeSend({ message: 'Script error.' })).toBeNull();
    expect(await sendThroughBeforeSend({ message: 'Non-Error promise rejection captured with value: undefined' })).toBeNull();
    expect(await sendThroughBeforeSend({ exception: { values: [{ type: 'TypeError', value: 'Failed to fetch' }] } })).toBeNull();
    expect(await sendThroughBeforeSend({ exception: { values: [{ type: 'QuotaExceededError', value: 'Quota exceeded' }] } })).toBeNull();
    expect(emitted).toHaveLength(1);
  });

  it('resolves product_domain across unified open-design-web routes and pages with safe route normalization', () => {
    expect(normalizeObservabilityRoute('/studio/agent/00f65aa7-ef4d-4c62-aaa4-921fa3d117dc?foo=bar')).toBe('/studio/agent/:id');
    expect(normalizeObservabilityRoute('/models/gemini-4')).toBe('/models/:id');
    expect(normalizeObservabilityRoute('/models/hub/demo-client')).toBe('/models/hub/:id');
    expect(normalizeObservabilityRoute('/models/hub')).toBe('/models/hub');
    expect(normalizeObservabilityRoute('/studio/models/demo-model')).toBe('/studio/models/:id');
    expect(normalizeObservabilityRoute('/studio/models/hub')).toBe('/studio/models/hub');
    expect(normalizeObservabilityRoute('/studio/models/hub/demo-client')).toBe('/studio/models/hub/:id');
    expect(normalizeObservabilityRoute('/studio/studios/secret-user-input')).toBe('/studio/studios/:id');
    expect(normalizeObservabilityRoute('/studio/studios/secret-user-input/canvas/abc')).toBe('/studio/studios/:id');
    expect(normalizeObservabilityRoute('/studios/shorts')).toBe('/studios/shorts');
    expect(normalizeObservabilityRoute('/studios/marketing')).toBe('/studios/marketing');
    expect(normalizeObservabilityRoute('/studios/explainer')).toBe('/studios/explainer');
    expect(normalizeObservabilityRoute('/studios/3d')).toBe('/studios/3d');
    expect(normalizeObservabilityRoute('/studio/design/secret-user-input')).toBe('/studio/design/:id');
    expect(normalizeObservabilityRoute('/design/prototype')).toBe('/design/prototype');
    expect(normalizeObservabilityRoute('/design/mobile-app')).toBe('/design/mobile-app');
    expect(normalizeObservabilityRoute('/design/webgl')).toBe('/design/webgl');
    expect(normalizeObservabilityRoute('/studio/design/projects/secret-project')).toBe('/studio/design/projects/:id');
    expect(normalizeObservabilityRoute('/studio/design/raw/secret-project')).toBe('/studio/design/raw/:id');
    expect(normalizeObservabilityRoute('/studio/design/editor/secret-project')).toBe('/studio/design/editor/:id');
    expect(normalizeObservabilityRoute('/studio/studios/tv/projects/secret-project')).toBe('/studio/studios/tv/projects/:id');
    expect(normalizeObservabilityRoute('/studio/studios/game/play/secret-slug')).toBe('/studio/studios/game/play/:id');
    expect(normalizeObservabilityRoute('/apps/drama-ad/runs/run-123')).toBe('/apps/drama-ad/runs/:id');
    expect(normalizeObservabilityRoute('/editor/my-private-project/versions/v9')).toBe('/editor/:id/versions/:id');
    expect(normalizeObservabilityRoute('/studios/game/play/secret-slug')).toBe('/studios/game/play/:id');
    expect(normalizeObservabilityRoute('/studios/game/editor/alice%40example.com')).toBe('/studios/game/editor/:id');
    expect(normalizeObservabilityRoute('/r/om_pt_abc.def')).toBe('/r/:id');
    expect(normalizeObservabilityRoute('/totally/random/404-user-path')).toBe('/:unknown');
    expect(normalizeObservabilityRoute('/studio/totally-random-404/secret-user-input')).toBe('/:unknown');
    expect(normalizeObservabilityRoute('//arbitrary/secret-path')).toBe('/:unknown');
    expect(normalizeObservabilityRoute('/explore/community')).toBe('/explore/community');
    expect(normalizeObservabilityRoute('/explore/secret-user-search')).toBe('/explore/:id');
    expect(normalizeObservabilityRoute('/settings/mcp')).toBe('/settings/mcp');
    expect(normalizeObservabilityRoute('/settings/channels')).toBe('/settings/channels');
    expect(normalizeObservabilityRoute('/studio/settings/channels')).toBe('/studio/settings/channels');
    expect(normalizeObservabilityRoute('/odi')).toBe('/odi');
    expect(normalizeObservabilityRoute('/studio/odi')).toBe('/studio/odi');
    expect(normalizeObservabilityRoute('/channels')).toBe('/channels');
    expect(normalizeObservabilityRoute('/studio/channels')).toBe('/studio/channels');
    expect(normalizeObservabilityRoute('/settings/secret-tab')).toBe('/settings/:id');
    expect(normalizeObservabilityRoute('/plugins/my-private-plugin')).toBe('/plugins/:id');
    expect(normalizeObservabilityRoute('/studio/anything', { surface: 'not_found' })).toBe('/404');
    expect(resolveProductDomain({ pathname: '/apps/drama-ad' })).toBe('opentv');
    expect(resolveProductDomain({ pathname: '/studio/tv/projects/abc' })).toBe('opentv');
    expect(resolveProductDomain({ pathname: '/opentv-app/projects/abc/canvas' })).toBe('opentv');
    expect(resolveProductDomain({ pathname: '/studio/game/' })).toBe('game');
    expect(resolveProductDomain({ pathname: '/studios/design' })).toBe('design');
    expect(resolveProductDomain({ pathname: '/create/text-to-image' })).toBe('design');
    expect(resolveProductDomain({ page: 'settings:brand-kit' })).toBe('design');
    expect(resolveProductDomain({ pathname: '/studio/agent/00f65aa7-ef4d-4c62-aaa4-921fa3d117dc' })).toBe('agent');
    expect(resolveProductDomain({ pathname: '/odi' })).toBe('agent');
    expect(resolveProductDomain({ pathname: '/studio/odi' })).toBe('agent');
    expect(resolveProductDomain({ page: 'odi' })).toBe('agent');
    expect(resolveProductDomain({ surface: 'odi', pathname: '/explore' })).toBe('agent');
    expect(resolveProductDomain({ pathname: '/channels' })).toBe('platform');
    expect(resolveProductDomain({ pathname: '/studio/channels' })).toBe('platform');
    expect(resolveProductDomain({ pathname: '/settings/channels' })).toBe('platform');
    expect(resolveProductDomain({ pathname: '/studio/create/text-to-video' })).toBe('media');
    expect(resolveProductDomain({ pathname: '/sound' })).toBe('media');
    expect(resolveProductDomain({ pathname: '/studio/motion' })).toBe('motion');
    expect(resolveProductDomain({ pathname: '/editor/my-project' })).toBe('motion');
    expect(resolveProductDomain({ page: 'editor' })).toBe('motion');
    expect(resolveProductDomain({ pathname: '/settings/mcp' })).toBe('platform');
    // KeepAlive background slot owns its domain even after user navigates elsewhere.
    expect(resolveProductDomain({ page: 'game', surface: 'tv', pathname: '/studios/game' })).toBe('opentv');
    // Shared chrome (overlay/model-switcher) inherits the live route's domain instead of stale page state.
    expect(resolveProductDomain({ page: 'tv', surface: 'overlay', pathname: '/studios/game' })).toBe('game');
    expect(resolveProductDomain({ page: 'tv', surface: 'explore', pathname: '/explore' })).toBe('platform');

    // Declarative workspaceRouteRegistry assigns a valid productDomain to every route.
    for (const route of workspaceRouteRegistry) {
      expect(['opentv', 'game', 'design', 'motion', 'agent', 'media', 'platform']).toContain(route.productDomain);
    }
    const domainFor = (pathname: string, search = '') =>
      resolveWorkspaceRouteDomain(readWorkspacePage(search, '', pathname), {
        templatesPage: pathname === '/templates',
        standaloneMcp: pathname === '/mcp',
        pathname,
      });
    expect(domainFor('/studios/tv')).toBe('opentv');
    expect(domainFor('/short-drama')).toBe('opentv');
    expect(domainFor('/studios/game')).toBe('game');
    expect(domainFor('/design')).toBe('design');
    expect(domainFor('/brand-kit')).toBe('design');
    expect(domainFor('/settings')).toBe('platform');
    expect(domainFor('/settings/channels')).toBe('platform');
    expect(domainFor('/channels')).toBe('platform');
    expect(domainFor('/agent')).toBe('agent');
    expect(domainFor('/odi')).toBe('agent');
    expect(domainFor('/motion')).toBe('motion');
    expect(domainFor('/editor/proj-1')).toBe('motion');
    expect(domainFor('/cinema')).toBe('media');
    expect(domainFor('/sound')).toBe('media');
    expect(domainFor('/explore')).toBe('platform');
  });

  it('preserves the literal hub segment on Studio model hub routes in outgoing crash events', async () => {
    const { sdk } = createFakeSdk();
    const sendEvent = vi.fn();
    const beforeSend = vi.fn((event: unknown) => event);
    vi.mocked(sdk.init).mockReturnValue({
      sendEvent,
      getOptions: () => ({ beforeSend, sampleRate: 1 }),
    } as unknown as ReturnType<typeof sdk.init>);
    vi.stubGlobal('location', new URL('https://open-design.ai/studio/models/hub/demo-client'));
    try {
      initBrowserObservability({
        sdk,
        config: {
          dsn: TEST_DSN,
          environment: 'production',
          release: 'openmotion@1.0.0',
          tracesSampleRate: 0,
          errorSampleRate: 1,
        },
      });
      expect(captureStudioRenderCrash(new Error('hub model crash'), 'RouteErrorBoundary')).toBe('unknown');
      await Promise.resolve();
      expect(sendEvent).toHaveBeenCalledTimes(1);
      const sent = sendEvent.mock.calls[0]?.[0] as {
        transaction?: string;
        tags?: Record<string, unknown>;
      };
      expect(sent.transaction).toBe('/studio/models/hub/:id');
      expect(sent.tags?.route_template).toBe('/studio/models/hub/:id');
      expect(JSON.stringify(sent)).not.toContain('demo-client');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('overrides stale transition scope product_domain in beforeSend using live pathname and tracks lazy-boot context', async () => {
    const { sdk, getOptions } = createFakeSdk();
    vi.stubGlobal('location', new URL('https://open-design.ai/studios/game'));
    try {
      initBrowserObservability({
        sdk,
        config: { dsn: TEST_DSN, environment: 'production', tracesSampleRate: 0 },
      });
      // Simulate stale scope tag from previous route during startRouteTransition chunk load.
      const beforeSend = getOptions()!.beforeSend as (event: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
      const chunkErr = await beforeSend({
        message: 'ChunkLoadError game',
        tags: { product_domain: 'opentv' },
      });
      expect((chunkErr?.tags as Record<string, unknown>)?.product_domain).toBe('game');

      // Explicit boundary event (e.g. KeepAlive background tv crash) keeps its boundary-derived domain.
      const bgCrash = await beforeSend({
        message: 'StudioRenderError',
        tags: { error_boundary: 'RouteErrorBoundary', product_domain: 'opentv' },
      });
      expect((bgCrash?.tags as Record<string, unknown>)?.product_domain).toBe('opentv');

      // Navigating from a domain route to an explicit platform route clears stale domain tags too.
      vi.stubGlobal('location', new URL('https://open-design.ai/explore'));
      const exploreTransition = await beforeSend({
        message: 'ChunkLoadError explore',
        tags: { product_domain: 'game' },
      });
      expect((exploreTransition?.tags as Record<string, unknown>)?.product_domain).toBe('platform');
      vi.stubGlobal('location', new URL('https://open-design.ai/settings/mcp'));
      const settingsTransition = await beforeSend({
        message: 'ChunkLoadError settings',
        tags: { product_domain: 'game' },
      });
      expect((settingsTransition?.tags as Record<string, unknown>)?.product_domain).toBe('platform');
      vi.stubGlobal('location', new URL('https://open-design.ai/odi'));
      const odiTransition = await beforeSend({
        message: 'ChunkLoadError odi',
        tags: { product_domain: 'game' },
      });
      expect((odiTransition?.tags as Record<string, unknown>)?.product_domain).toBe('agent');
      vi.stubGlobal('location', new URL('https://open-design.ai/channels'));
      const channelsTransition = await beforeSend({
        message: 'ChunkLoadError channels',
        tags: { product_domain: 'game' },
      });
      expect((channelsTransition?.tags as Record<string, unknown>)?.product_domain).toBe('platform');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('captures /studio/editor-assets and split-prefix frames with canonical ~/ paths, debug_meta, and zero-PII metadata', async () => {
    const { runInThisContext } = await import('node:vm');
    const prevDebugIds = (globalThis as { _sentryDebugIds?: Record<string, string> })._sentryDebugIds;
    const { sdk } = createFakeSdk();
    const sendEvent = vi.fn();
    const beforeSend = vi.fn((event: unknown) => event);
    vi.mocked(sdk.init).mockReturnValue({
      sendEvent,
      getOptions: () => ({ beforeSend, sampleRate: 1 }),
    } as unknown as ReturnType<typeof sdk.init>);

    const chunk1 = 'https://open-design.ai/studio/editor-assets/SettingsModal-AbC123xy.js';
    const chunk2 = 'https://open-design.ai/studio-assets/game/build-42/editor-assets/Select-DTq-bTu7.js';
    const chunk3 = 'https://open-design.ai/studio/opentv-app/assets/CanvasBar-ZyX987wv.js';
    vi.stubGlobal('location', new URL('https://open-design.ai/studio/agent/00f65aa7-ef4d-4c62-aaa4-921fa3d117dc?token=secret'));
    vi.stubGlobal('performance', {
      getEntriesByName: (url: string) =>
        url === chunk1 || url === chunk2 || url === chunk3 ? [{ initiatorType: 'script', responseStatus: 200 }] : [],
    });
    (globalThis as { _sentryDebugIds?: Record<string, string> })._sentryDebugIds = {
      [`Error\n    at ${chunk1}:1:1\n    at ${chunk2}:9:9`]: '11111111-2222-4333-8444-555555555555',
      [`Error\n    at ${chunk2}:1:1`]: '22222222-3333-4444-8555-666666666666',
      [`Error\n    at ${chunk3}:1:1`]: '33333333-4444-4555-8666-777777777777',
    };

    const prevPrepareStackTrace = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
    try {
      // Vitest installs its own Error.prepareStackTrace; clear it to simulate a browser V8 runtime.
      Reflect.deleteProperty(Error, 'prepareStackTrace');
      initBrowserObservability({
        sdk,
        config: {
          dsn: TEST_DSN,
          environment: 'production',
          release: 'opengame@abcdef123456',
          tracesSampleRate: 0.02,
          errorSampleRate: 1,
        },
      });

      // Produce a real V8 Error with native CallSites across /studio, split-prefix, and merged OpenTV chunks.
      const inner = runInThisContext(
        "(() => function innerCrash() { return new TypeError('Minified React error #185; secret-user-prompt-text'); })()",
        { filename: chunk1, lineOffset: 11, columnOffset: 0 },
      ) as () => Error;
      const mid = runInThisContext(
        '((fn) => function midCall() { return fn(); })',
        { filename: chunk2, lineOffset: 1, columnOffset: 0 },
      ) as (fn: () => Error) => () => Error;
      const outer = runInThisContext(
        '((fn) => function outerCall() { return fn(); })',
        { filename: chunk3, lineOffset: 4, columnOffset: 0 },
      ) as (fn: () => Error) => () => Error;
      const err = outer(mid(inner))();

      rememberStudioCrashFrame(err);
      const site = captureStudioRenderCrash(err, 'SettingsSurfaceBoundary', {
        surface: 'settings:mcp',
        keepAlive: false,
        componentStack: '\n    at McpSettingsPanel (https://open-design.ai/studio/secret)\n    at SettingsCenter\n    at div\n    at RouteViewport',
      });
      await Promise.resolve();

      expect(site).toMatch(/^SettingsModal-AbC123xy\.js:12:\d+$/);
      expect(sendEvent).toHaveBeenCalledTimes(1);
      const sent = sendEvent.mock.calls[0][0] as Record<string, unknown>;
      const serialized = JSON.stringify(sent);
      expect(serialized).not.toContain('secret-user-prompt-text');
      expect(serialized).not.toContain('token=secret');
      expect(serialized).not.toContain('00f65aa7-ef4d-4c62-aaa4-921fa3d117dc');
      expect(sent.transaction).toBe('/studio/agent/:id');
      expect(sent.tags).toMatchObject({
        error_boundary: 'SettingsSurfaceBoundary',
        boundary_surface: 'settings:mcp',
        error_name: 'TypeError',
        react_error_code: '185',
        route_template: '/studio/agent/:id',
        product_domain: 'agent',
        keep_alive: 'false',
      });
      expect(sent.fingerprint).toEqual([
        'StudioRenderError',
        'SettingsSurfaceBoundary',
        'settings:mcp',
        'TypeError',
        'react-185',
        site,
      ]);
      expect(sent.contexts).toEqual({
        react_boundary: {
          component_names: ['McpSettingsPanel', 'SettingsCenter', 'RouteViewport'],
        },
      });
      expect(sent.debug_meta).toEqual({
        images: [
          { type: 'sourcemap', code_file: '~/opentv-app/assets/CanvasBar-ZyX987wv.js', debug_id: '33333333-4444-4555-8666-777777777777' },
          { type: 'sourcemap', code_file: '~/editor-assets/Select-DTq-bTu7.js', debug_id: '22222222-3333-4444-8555-666666666666' },
          { type: 'sourcemap', code_file: '~/editor-assets/SettingsModal-AbC123xy.js', debug_id: '11111111-2222-4333-8444-555555555555' },
        ],
      });
      const ex = (sent.exception as { values: Array<{ value: string; stacktrace: { frames: Array<Record<string, unknown>> } }> }).values[0];
      expect(ex.value).toBe('SettingsSurfaceBoundary:settings:mcp (TypeError #185)');
      expect(ex.stacktrace.frames).toEqual([
        expect.objectContaining({ filename: '~/opentv-app/assets/CanvasBar-ZyX987wv.js', abs_path: '~/opentv-app/assets/CanvasBar-ZyX987wv.js', lineno: 5, in_app: true }),
        expect.objectContaining({ filename: '~/editor-assets/Select-DTq-bTu7.js', abs_path: '~/editor-assets/Select-DTq-bTu7.js', lineno: 2, in_app: true }),
        expect.objectContaining({ filename: '~/editor-assets/SettingsModal-AbC123xy.js', abs_path: '~/editor-assets/SettingsModal-AbC123xy.js', lineno: 12, in_app: true }),
      ]);
    } finally {
      if (prevPrepareStackTrace) Object.defineProperty(Error, 'prepareStackTrace', prevPrepareStackTrace);
      else Reflect.deleteProperty(Error, 'prepareStackTrace');
      if (prevDebugIds === undefined) delete (globalThis as { _sentryDebugIds?: Record<string, string> })._sentryDebugIds;
      else (globalThis as { _sentryDebugIds?: Record<string, string> })._sentryDebugIds = prevDebugIds;
      vi.unstubAllGlobals();
    }
  });

  it('attaches contexts.browser_memory in beforeSend without emitting extra Sentry events', () => {
    const { sdk, getOptions } = createFakeSdk();
    const stopMonitor = installBrowserMemoryMonitor({
      surface: 'studio_shell',
      getProductDomain: () => 'tv',
      getRouteTemplate: () => '/studios/tv',
      sampleRate: 0,
      initialDelayMs: 0,
      win: { self: window, top: window, location: { search: '' } },
      doc: {
        hidden: false,
        getElementsByTagName: (tag: string) =>
          tag === '*'
            ? { length: 612 }
            : tag === 'video'
              ? [{ currentSrc: 'blob:https://apps.open-design.ai/v1', readyState: 4 }]
              : tag === 'canvas'
                ? { length: 2 }
                : { length: 0 },
      },
      nav: { webdriver: false, doNotTrack: null, globalPrivacyControl: false },
      perf: {
        memory: {
          usedJSHeapSize: 320 * 1024 * 1024,
          totalJSHeapSize: 400 * 1024 * 1024,
          jsHeapSizeLimit: 2048 * 1024 * 1024,
        },
      },
      now: () => 1_700_000_000_000,
    });
    try {
      expect(
        initBrowserObservability({
          sdk,
          config: { dsn: TEST_DSN, environment: 'production', tracesSampleRate: 0, errorSampleRate: 1 },
        }),
      ).toBe(true);

      const beforeSend = getOptions()!.beforeSend as (
        ev: Record<string, unknown>,
        hint?: Record<string, unknown>,
      ) => Record<string, unknown> | null;
      const result = beforeSend({
        exception: { values: [{ type: 'Error', value: 'Canvas WebGL context lost' }] },
        contexts: { existing: { ok: true } },
      });

      expect(result).not.toBeNull();
      expect((result?.contexts as Record<string, unknown>)?.existing).toEqual({ ok: true });
      expect((result?.contexts as Record<string, unknown>)?.browser_memory).toMatchObject({
        memory_api: 'chromium_performance_memory',
        used_js_heap_mb: 320,
        dom_nodes: 612,
        media_elements: 1,
        active_media_elements: 1,
        canvas_elements: 2,
        product_domain: 'tv',
        surface: 'studio_shell',
        route_template: '/studios/tv',
        session_age_min: 0,
      });
      // Passive context attachment must never invoke captureException or emit additional events.
      expect(sdk.captureException).not.toHaveBeenCalled();
      expect(sdk.metrics.distribution).not.toHaveBeenCalled();

      // Fatal render crashes (captureStudioRenderCrash) also retain contexts.browser_memory
      // even when the underlying beforeSend returns a shallow copy (matching Lens behavior).
      resetBrowserObservabilityForTests();
      const sentCrashEvents: Array<Record<string, unknown>> = [];
      const crashSdk = createFakeSdk().sdk;
      vi.mocked(crashSdk.init).mockImplementationOnce((opts) => {
        const beforeSendFn = opts.beforeSend as (
          ev: Record<string, unknown>,
          hint?: Record<string, unknown>,
        ) => Record<string, unknown> | null;
        return {
          getOptions: () => ({
            sampleRate: 1,
            beforeSend: (ev: Record<string, unknown>, hint?: Record<string, unknown>) => {
              const res = beforeSendFn({ ...ev }, hint);
              return res ? { ...res } : null;
            },
          }),
          sendEvent: (ev: Record<string, unknown>) => {
            sentCrashEvents.push(ev);
          },
          on: vi.fn(),
        } as unknown as ReturnType<typeof crashSdk.init>;
      });
      expect(
        initBrowserObservability({
          sdk: crashSdk,
          config: { dsn: TEST_DSN, environment: 'production', tracesSampleRate: 0, errorSampleRate: 1 },
        }),
      ).toBe(true);
      captureStudioRenderCrash(new Error('Fatal render OOM'), 'RouteErrorBoundary');
      return new Promise<void>((resolve) => {
        setTimeout(() => {
          expect(sentCrashEvents).toHaveLength(1);
          expect((sentCrashEvents[0]?.contexts as Record<string, unknown>)?.browser_memory).toMatchObject({
            used_js_heap_mb: 320,
            product_domain: 'tv',
            surface: 'studio_shell',
          });
          resolve();
        }, 0);
      });
    } finally {
      stopMonitor();
    }
  });
});
