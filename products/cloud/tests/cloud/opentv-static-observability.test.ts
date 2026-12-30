import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Hono } from 'hono';
import { buildBrowserObservabilityConfig, parseSentryDsn } from '../../packages/observability/config.ts';
import {
  getLatestMemorySnapshot,
  installBrowserMemoryMonitor,
  resetBrowserMemoryMonitorForTests,
  type BrowserMemorySample,
} from '../../packages/observability/memory.ts';
import { installOpenTvCloudMemoryMonitor } from '../../packages/opentv-studio/web/src/observability/cloudMemory.ts';
import { pageFields, trackingRoute } from '../../packages/opentv-studio/web/src/tracking/page-privacy.ts';
import {
  CLOUD_HTTP_PROPAGATION_EXCLUDE_RE,
  createCloudReactErrorHandlers,
  initCloudBrowserObservability,
  createCloudSentryMonitorPlugin,
  createCloudSentryReporter,
  normalizeRouteTag,
  parseCloudSentryDsn,
  readCloudBrowserSentryConfig,
  sanitizeCloudText,
  sanitizeCloudUrl,
} from '../../packages/opentv-studio/web/src/observability/cloudSentry.ts';
import type { CloudExceptionMeta } from '../../packages/opentv-studio/web/src/observability/cloudSentry.ts';
import {
  buildOpentvCloudObservabilityConfig,
  buildOpentvCloudTrackingConfig,
  DEFAULT_OPENTV_SENTRY_ERROR_SAMPLE_RATE,
  DEFAULT_OPENTV_SENTRY_MAX_TRACES_SAMPLE_RATE,
  mountOpentvStaticApp,
} from '../../src/opentv/static-app.ts';

function createTempDist(t: test.TestContext): string {
  const root = mkdtempSync(path.join(tmpdir(), 'opentv-static-obs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const distDir = path.join(root, 'packages', 'opentv-studio', 'web', 'dist');
  mkdirSync(distDir, { recursive: true });
  writeFileSync(
    path.join(distDir, 'index.html'),
    '<!doctype html><html><head><title>OpenTV</title></head><body><div id="root"></div></body></html>',
  );
  writeFileSync(path.join(distDir, 'app.js'), 'console.log("opentv");');
  return root;
}

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

test('mountOpentvStaticApp injects low-sampling Sentry and unlocked host Tracert config into HTML only', async (t) => {
  const runtimeRoot = createTempDist(t);
  const app = new Hono<{ Variables: Record<string, unknown> }>();
  const baseObs = buildBrowserObservabilityConfig({
    dsn: 'https://pubkey123@o456.ingest.sentry.io/789',
    environment: 'test',
    release: 'opengame@1.0.0',
    tracesSampleRate: 0.5,
    previewOrigin: 'https://preview.open-design.app',
  });
  mountOpentvStaticApp(app, {
    runtimeRoot,
    documentHeaders: { 'X-Frame-Options': 'SAMEORIGIN' },
    observabilityConfig: baseObs,
    getTrackingConfig: () => ({
      reason: 'cloud',
      tracert: {
        spmA: 3,
        environment: 'test',
        appVersion: '1.2.3',
      },
    }),
  });

  const htmlRes = await app.request('/opentv-app/projects/proj-1/canvas');
  assert.equal(htmlRes.status, 200);
  assert.equal(htmlRes.headers.get('x-frame-options'), 'SAMEORIGIN');
  const html = await htmlRes.text();

  const obsMatch = /window\.__OPENMOTION_OBSERVABILITY__=Object\.freeze\((\{.*?\})\);/.exec(html);
  assert.ok(obsMatch, 'expected window.__OPENMOTION_OBSERVABILITY__ script in HTML');
  const obsPayload = JSON.parse(obsMatch[1]) as Record<string, unknown>;
  assert.equal(obsPayload.dsn, 'https://pubkey123@o456.ingest.sentry.io/789');
  assert.equal(obsPayload.errorSampleRate, 1);
  assert.equal(obsPayload.sampleRate, 1);
  assert.equal(obsPayload.tracesSampleRate, DEFAULT_OPENTV_SENTRY_MAX_TRACES_SAMPLE_RATE);
  assert.equal(obsPayload.product, 'opentv');
  assert.equal(obsPayload.surface, 'cloud');
  assert.equal(obsPayload.app, 'opentv-cloud-web');

  // Production inherits base.errorSampleRate (or unified production default 0.1) instead of a private 0.2 override.
  const prodObs = buildOpentvCloudObservabilityConfig(
    buildBrowserObservabilityConfig({
      dsn: 'https://pubkey123@o456.ingest.sentry.io/789',
      environment: 'production',
      release: 'opengame@abcdef123456',
      tracesSampleRate: 0.1,
      errorSampleRate: 0.5,
    }),
  );
  assert.equal(prodObs?.errorSampleRate, 0.5);
  assert.equal(prodObs?.sampleRate, 0.5);
  const prodDefaultObs = buildOpentvCloudObservabilityConfig(
    buildBrowserObservabilityConfig({
      dsn: 'https://pubkey123@o456.ingest.sentry.io/789',
      environment: 'production',
      tracesSampleRate: 0.1,
    }),
  );
  assert.equal(prodDefaultObs?.errorSampleRate, DEFAULT_OPENTV_SENTRY_ERROR_SAMPLE_RATE);
  assert.equal(prodDefaultObs?.sampleRate, DEFAULT_OPENTV_SENTRY_ERROR_SAMPLE_RATE);

  // Hidden .map files are blocked by default in production defense-in-depth.
  writeFileSync(path.join(runtimeRoot, 'packages', 'opentv-studio', 'web', 'dist', 'app.js.map'), '{"version":3}');
  const mapRes = await app.request('/opentv-app/app.js.map');
  assert.equal(mapRes.status, 404);

  // Omitted optional endpoint preserves the Tracert SDK default endpoint and unlocked state.
  const trackMatch = /<script type="application\/json" id="opentv-tracking-config">(\{.*?\})<\/script>/.exec(html);
  assert.ok(trackMatch, 'expected opentv-tracking-config script in HTML');
  const trackPayload = JSON.parse(trackMatch[1]) as {
    enabled: boolean;
    locked: boolean;
    tracert: { spmA: number; endpoint: string; environment: string; appVersion: string };
  };
  assert.equal(trackPayload.enabled, true);
  assert.equal(trackPayload.locked, false);
  assert.deepEqual(trackPayload.tracert, {
    spmA: 3,
    endpoint: 'https://tracert-analytics.com/t/events',
    environment: 'test',
    appVersion: '1.2.3',
  });

  // Static JS assets must never receive HTML config injection.
  const jsRes = await app.request('/opentv-app/app.js');
  assert.equal(jsRes.status, 200);
  assert.equal(await jsRes.text(), 'console.log("opentv");');

  // HEAD requests succeed with headers and empty body.
  const headRes = await app.request('/opentv-app/', { method: 'HEAD' });
  assert.equal(headRes.status, 200);
  assert.equal(await headRes.text(), '');
});

test('DSN parsers reject password-bearing DSNs and omit Sentry when unconfigured', async (t) => {
  const dsnCredential = ['local', 'fixture', 'value'].join('-');
  const dsnWithCredential = `https://pub:${dsnCredential}@o456.ingest.sentry.io/789`;
  assert.equal(parseSentryDsn(dsnWithCredential), null);
  assert.equal(parseCloudSentryDsn(dsnWithCredential), null);
  assert.equal(
    buildOpentvCloudObservabilityConfig({
      dsn: dsnWithCredential,
      environment: 'test',
      tracesSampleRate: 0.05,
    }),
    null,
  );

  // Explicit default endpoint fallback for spmA-only config.
  const defaultEndpointCfg = buildOpentvCloudTrackingConfig({
    reason: 'cloud',
    tracert: { spmA: 3, environment: 'prod', appVersion: '2.0.0' },
  });
  assert.equal(defaultEndpointCfg?.enabled, true);
  assert.equal(defaultEndpointCfg?.locked, false);
  assert.equal(defaultEndpointCfg?.tracert?.endpoint, 'https://tracert-analytics.com/t/events');

  const runtimeRoot = createTempDist(t);
  const app = new Hono<{ Variables: Record<string, unknown> }>();
  mountOpentvStaticApp(app, {
    runtimeRoot,
    documentHeaders: {},
    observabilityConfig: null,
    getTrackingConfig: () => ({ reason: 'environment', tracert: null }),
  });

  const html = await (await app.request('/opentv-app/')).text();
  assert.doesNotMatch(html, /__OPENMOTION_OBSERVABILITY__/);
  const trackMatch = /<script type="application\/json" id="opentv-tracking-config">(\{.*?\})<\/script>/.exec(html);
  assert.ok(trackMatch);
  const parsed = JSON.parse(trackMatch[1]) as { enabled: boolean; locked: boolean; reason: string; tracert: null };
  assert.deepEqual(parsed, { enabled: false, locked: true, reason: 'environment', tracert: null });
});

test('cloudSentry strips queries/fragments, shares session-scoped quota across reloads, and excludes redirect routes', () => {
  assert.equal(parseCloudSentryDsn('http://evil.example.com/123'), null);
  assert.equal(parseCloudSentryDsn('https://key@sentry.example.com/not-numeric'), null);
  assert.equal(parseCloudSentryDsn('https://key@sentry.example.com/123?bad=1'), null);
  const validDsn = parseCloudSentryDsn('https://pub123@o100.ingest.sentry.io/42');
  assert.ok(validDsn);
  assert.equal(validDsn.envelopeUrl, 'https://o100.ingest.sentry.io/api/42/envelope/?sentry_key=pub123&sentry_version=7');

  // Verify URL sanitizer strips encoded emails in queries, fragment tokens, interactive/custom slugs, and relative URLs.
  const fragmentParam = ['access', 'token'].join('_');
  const fragmentValue = ['frag', 'secret', '123'].join('_');
  const sanitized = sanitizeCloudUrl(
    `https://open-design.ai/opentv-app/projects/secret-client-proj/interactive/alice%40example.com?email=alice%40example.com#${fragmentParam}=${fragmentValue}`,
  );
  assert.equal(sanitized, 'https://open-design.ai/opentv-app/projects/:id/interactive/:id');
  assert.doesNotMatch(sanitized, new RegExp(['secret-client-proj', 'alice', fragmentParam, fragmentValue].join('|')));

  // Verify cloud httpPropagation excludes all server presigned/CDN redirect routes without excluding JSON API routes.
  for (const excluded of [
    'https://open-design.ai/api/opentv/assets/proj-1/asset-1',
    'https://open-design.ai/api/opentv/assets/proj-1/asset-1/file',
    'https://open-design.ai/api/opentv/assets/proj-1/asset-1/thumb',
    'https://open-design.ai/api/opentv/projects/proj-1/assets/asset-1',
    'https://open-design.ai/api/opentv/materials/mat-1/file',
    'https://open-design.ai/api/opentv/adapt/sample-media/s1/video',
    'https://open-design.ai/api/opentv/remake/library/cast-1/image',
    'https://preview.open-design.ai/r/release-1/video.mp4',
  ]) {
    assert.match(excluded, CLOUD_HTTP_PROPAGATION_EXCLUDE_RE, `expected redirect route to be excluded: ${excluded}`);
  }
  for (const included of [
    'https://open-design.ai/api/opentv/models',
    'https://open-design.ai/api/opentv/projects',
    'https://open-design.ai/api/opentv/assets/sign',
    'https://open-design.ai/api/opentv/assets/uploads/init',
    'https://open-design.ai/api/opentv/assets/adapt-sources',
    'https://open-design.ai/api/opentv/mcp',
  ]) {
    assert.doesNotMatch(included, CLOUD_HTTP_PROPAGATION_EXCLUDE_RE, `expected API route to propagate: ${included}`);
  }

  const sent: Array<{ url: string; body: string; contentType: string | null }> = [];
  const sharedStorage = createMemoryStorage();
  let nowMs = 1_700_000_000_000;
  let randomVal = 0.05;
  let dnt = false;
  let liveSessionId = '11111111-2222-4333-8444-555555555555';
  const locationFragmentParam = ['access', 'token'].join('_');
  const locationFragmentValue = ['tok', 'secret', '99'].join('_');

  const makeReporter = () =>
    createCloudSentryReporter(
      {
        dsn: 'https://pub123@o100.ingest.sentry.io/42',
        environment: 'test',
        release: 'opengame@1.0.0',
        sampleRate: 0.2,
        previewOrigin: 'https://preview.open-design.app',
        product: 'opentv',
        surface: 'cloud',
        app: 'opentv-cloud-web',
      },
      {
        fetchImpl: async (input, init) => {
          const headers = new Headers(init?.headers);
          sent.push({
            url: String(input),
            body: String(init?.body ?? ''),
            contentType: headers.get('content-type'),
          });
          return new Response('', { status: 200 });
        },
        random: () => randomVal,
        now: () => nowMs,
        isDnt: () => dnt,
        storage: sharedStorage,
        getSessionId: () => liveSessionId,
        getLocationUrl: () =>
          `https://open-design.ai/opentv-app/projects/my-private-proj?email=alice%40example.com#${locationFragmentParam}=${locationFragmentValue}`,
        getRouteTemplate: () => '/opentv-app/projects/:id',
      },
    );

  const reporter = makeReporter();
  assert.ok(reporter);
  reporter.setContext({ embedded: true, workspaceId: 'ws_123', userId: 'usr_1' });

  // Noise filtering drops ResizeObserver, AbortError, media errors, extension stacks, and preview-origin errors.
  assert.equal(reporter.capture(new Error('ResizeObserver loop completed with undelivered notifications'), { kind: 'window_error' }), false);
  const abortErr = new Error('aborted');
  abortErr.name = 'AbortError';
  assert.equal(reporter.capture(abortErr, { kind: 'unhandled_rejection' }), false);
  assert.equal(reporter.capture(new Error('MEDIA_ERR_SRC_NOT_SUPPORTED'), { kind: 'window_error' }), false);
  const extErr = new Error('extension crash');
  extErr.stack = 'Error: extension crash\n    at foo (chrome-extension://abcdef/content.js:10:2)';
  assert.equal(reporter.capture(extErr, { kind: 'window_error' }), false);
  const previewErr = new Error('preview crash');
  previewErr.stack = 'Error: preview crash\n    at run (https://preview.open-design.app/r/abc/index.js:1:10)';
  assert.equal(reporter.capture(previewErr, { kind: 'window_error' }), false);
  assert.equal(sent.length, 0);

  // DNT suppresses capture completely.
  dnt = true;
  assert.equal(reporter.capture(new Error('real crash during DNT'), { kind: 'window_error' }), false);
  dnt = false;

  // Low sampling drops when random >= sampleRate (0.2).
  randomVal = 0.25;
  assert.equal(reporter.capture(new Error('sampled out crash'), { kind: 'window_error' }), false);
  assert.equal(sent.length, 0);

  // Sampled in + PII/secret scrubbing + Lens plugin integration.
  randomVal = 0.1;
  const plugin = createCloudSentryMonitorPlugin(reporter);
  plugin.addPrivateBreadcrumb({
    category: 'http',
    message: 'request',
    data: { url: 'https://o100.ingest.sentry.io/api/42/envelope/' },
  });
  plugin.addPrivateBreadcrumb({
    category: 'ui',
    message: 'clicked export by alice@example.com',
  });

  const bearerScheme = ['Bear', 'er'].join('');
  const authCredential = ['secret', 'jwt', '123'].join('-');
  const syntheticPat = ['om', 'pat', 'abcd12345678'].join('_');
  const queryCredentialKey = ['sec', 'ret'].join('');
  const queryCredentialValue = ['rel', 'q'].join('_');
  const fragmentCredentialKey = ['to', 'ken'].join('');
  const fragmentCredentialValue = ['rel', 'hash'].join('_');
  const realErr = new Error(
    `Failed ${bearerScheme} ${authCredential} for alice@example.com ${syntheticPat} on /api/opentv/projects/p1?${queryCredentialKey}=${queryCredentialValue}#${fragmentCredentialKey}=${fragmentCredentialValue}`,
  );
  assert.equal(reporter.capture(realErr, { kind: 'route_boundary', area: 'canvas', routeTemplate: '/opentv-app/interactive/alice%40example.com' }), true);
  assert.equal(sent.length, 1);

  // A second reporter instance (simulating another tab/reload sharing browser localStorage session) shares dedupe & 20-event cap.
  const reloadedReporter = makeReporter();
  assert.ok(reloadedReporter);
  reloadedReporter.setContext({ embedded: true, workspaceId: 'ws_123', userId: 'usr_1' });
  assert.equal(
    reloadedReporter.capture(new Error(realErr.message), {
      kind: 'route_boundary',
      area: 'canvas',
      routeTemplate: '/opentv-app/interactive/alice%40example.com',
    }),
    false,
  );
  assert.equal(sent.length, 1);

  assert.equal(sent[0].contentType, 'text/plain;charset=UTF-8');
  const lines = sent[0].body.split('\n');
  assert.equal(lines.length, 3);
  const header = JSON.parse(lines[0]) as { event_id: string; dsn: string };
  const itemHeader = JSON.parse(lines[1]) as { type: string };
  const payload = JSON.parse(lines[2]) as {
    tags: Record<string, string>;
    request: { url: string };
    breadcrumbs: { values: Array<{ message: string }> };
  };
  assert.match(header.event_id, /^[0-9a-f]{32}$/);
  assert.equal(itemHeader.type, 'event');
  assert.equal(payload.tags.product, 'opentv');
  assert.equal(payload.tags.product_domain, 'opentv');
  assert.equal(payload.tags.surface, 'cloud');
  assert.equal(payload.tags.app, 'opentv-cloud-web');
  assert.equal(payload.tags.embedded, 'true');
  assert.equal(payload.tags.workspace_id, 'ws_123');
  assert.equal(payload.tags.session_id, liveSessionId);
  assert.equal(payload.tags.route, '/opentv-app/interactive/:id');
  assert.equal(payload.request.url, 'https://open-design.ai/opentv-app/projects/:id');
  assert.doesNotMatch(
    sent[0].body,
    new RegExp([
      authCredential,
      'alice',
      syntheticPat,
      locationFragmentValue,
      'my-private-proj',
      queryCredentialValue,
      fragmentCredentialValue,
    ].join('|')),
  );
  assert.equal(payload.breadcrumbs.values.length, 1);
  assert.doesNotMatch(payload.breadcrumbs.values[0].message, /alice/);

  // Two reporter instances sharing one sessionId emit at most 20 total events combined (never 40).
  for (let i = 0; i < 15; i += 1) {
    nowMs += 1000;
    reporter.capture(new Error(`instance1 error #${i}`), { kind: 'window_error' });
  }
  for (let i = 0; i < 15; i += 1) {
    nowMs += 1000;
    reloadedReporter.capture(new Error(`instance2 error #${i}`), { kind: 'window_error' });
  }
  assert.equal(sent.length, 20);
});

test('sanitizeCloudText normalizes relative routes without query or fragment and preserves sentence punctuation', () => {
  assert.equal(
    sanitizeCloudText('Failed to load /projects/alice-secret-123/canvas.'),
    'Failed to load /projects/:id/canvas.',
  );
  assert.equal(
    sanitizeCloudText('Route /api/opentv/interactive/priv-canvas-99 failed'),
    'Route /api/opentv/interactive/:id failed',
  );
  assert.equal(
    sanitizeCloudText('User /users/alice%40example.com/profile'),
    'User /users/:id/profile',
  );
  assert.equal(sanitizeCloudText('/r/secret-slug'), '/r/:id');
  assert.equal(
    sanitizeCloudText('path=/projects/alice-secret-123/canvas'),
    'path=/projects/:id/canvas',
  );
  assert.equal(
    sanitizeCloudText('see //cdn.example.com/r/secret-slug'),
    'see //cdn.example.com/r/secret-slug',
  );

  const relativeQueryKey = ['access', 'token'].join('_');
  const relativeQueryValue = ['query', 'secret', '42'].join('_');
  const relativeFragmentKey = ['frag', 'token'].join('_');
  const relativeFragmentValue = ['hash', 'secret', '42'].join('_');
  const withQuery = sanitizeCloudText(
    `GET /api/opentv/projects/proj-secret/canvas?${relativeQueryKey}=${relativeQueryValue}#${relativeFragmentKey}=${relativeFragmentValue} failed`,
  );
  assert.equal(withQuery, 'GET /api/opentv/projects/:id/canvas failed');
  assert.doesNotMatch(
    withQuery,
    new RegExp([relativeQueryKey, relativeQueryValue, relativeFragmentKey, relativeFragmentValue].join('|')),
  );
  assert.equal(
    sanitizeCloudText(`See https://open-design.ai/projects/proj-secret/canvas?${relativeQueryKey}=${relativeQueryValue}.`),
    'See https://open-design.ai/projects/:id/canvas',
  );
  assert.equal(
    sanitizeCloudText('Failed /projects/proj-secret/canvas?page=2.'),
    'Failed /projects/:id/canvas.',
  );
});

test('cloudSentry folds unknown request URL roots to /:unknown on outgoing events', () => {
  const cases = [
    {
      locationUrl: 'https://opentv.example.com/unlisted/demo-private-path?secret=1',
      routeTemplate: '/unlisted/demo-private-path',
      expectedRequestUrl: 'https://opentv.example.com/:unknown',
    },
    {
      locationUrl: 'https://opentv.example.com/studio/unlisted/demo-private-path?secret=1',
      routeTemplate: '/studio/unlisted/demo-private-path',
      expectedRequestUrl: 'https://opentv.example.com/:unknown',
    },
  ];
  for (const [index, testCase] of cases.entries()) {
    const capturedBodies: string[] = [];
    const reporter = createCloudSentryReporter(
      {
        dsn: 'https://pub123@o100.ingest.sentry.io/42',
        environment: 'test',
        sampleRate: 1,
        product: 'opentv',
        surface: 'cloud',
        app: 'opentv-cloud-web',
      },
      {
        fetchImpl: async (_input, init) => {
          capturedBodies.push(String(init?.body ?? ''));
          return new Response('', { status: 200 });
        },
        random: () => 0.1,
        now: () => 1_700_000_000_000 + index * 60_000,
        isDnt: () => false,
        storage: createMemoryStorage(),
        getSessionId: () => `44444444-5555-4666-8777-88888888888${index}`,
        getLocationUrl: () => testCase.locationUrl,
        getRouteTemplate: () => testCase.routeTemplate,
      },
    );
    assert.ok(reporter);
    assert.equal(reporter.capture(new Error('unlisted route crash'), { kind: 'route_boundary' }), true);
    assert.equal(capturedBodies.length, 1);
    const lines = capturedBodies[0].split('\n');
    const event = JSON.parse(lines[2]) as {
      transaction: string;
      tags: Record<string, string>;
      request: { url: string };
    };
    assert.equal(event.transaction, '/:unknown');
    assert.equal(event.tags.route, '/:unknown');
    assert.equal(event.request.url, testCase.expectedRequestUrl);
    const serialized = JSON.stringify(event);
    assert.doesNotMatch(serialized, /demo-private-path/);
    assert.doesNotMatch(serialized, /secret=1/);
  }
});

test('cloudSentry marks unhandled_rejection events as unhandled in the Sentry mechanism', () => {
  const expectedHandled: Record<CloudExceptionMeta['kind'], boolean> = {
    window_error: false,
    unhandled_rejection: false,
    react_uncaught: false,
    route_boundary: true,
    react_caught: true,
    api_error: true,
    lens_error: true,
  };
  const capturedBodies: string[] = [];
  const reporter = createCloudSentryReporter(
    {
      dsn: 'https://pub123@o100.ingest.sentry.io/42',
      environment: 'test',
      sampleRate: 1,
      product: 'opentv',
      surface: 'cloud',
      app: 'opentv-cloud-web',
    },
    {
      fetchImpl: async (_input, init) => {
        capturedBodies.push(String(init?.body ?? ''));
        return new Response('', { status: 200 });
      },
      random: () => 0.1,
      now: () => 1_700_000_000_000,
      isDnt: () => false,
      storage: createMemoryStorage(),
      getSessionId: () => '22222222-3333-4444-8555-666666666666',
      getLocationUrl: () => 'https://open-design.ai/opentv-app/',
    },
  );
  assert.ok(reporter);

  const kinds = Object.keys(expectedHandled) as Array<CloudExceptionMeta['kind']>;
  for (const kind of kinds) {
    assert.equal(reporter.capture(new Error(`mechanism check ${kind}`), { kind }), true);
  }
  assert.equal(capturedBodies.length, kinds.length);

  for (let i = 0; i < kinds.length; i += 1) {
    const kind = kinds[i];
    const lines = capturedBodies[i].split('\n');
    const payload = JSON.parse(lines[2]) as {
      exception: { values: Array<{ mechanism: { type: string; handled: boolean } }> };
    };
    assert.equal(payload.exception.values[0].mechanism.type, kind);
    assert.equal(
      payload.exception.values[0].mechanism.handled,
      expectedHandled[kind],
      `expected mechanism.handled=${expectedHandled[kind]} for kind ${kind}`,
    );
  }
});

test('OpenTV iframe HTML projects entry scripts, preloads and the public base only behind the merged gateway', async t => {
  const runtimeRoot = createTempDist(t);
  const index = path.join(runtimeRoot, 'packages/opentv-studio/web/dist/index.html');
  writeFileSync(index, '<html><head><link rel="modulepreload" href="/opentv-app/chunk.js"></head>' +
    '<body><script src="/opentv-app/app.js"></script></body></html>');
  const app = new Hono<{ Variables: Record<string, unknown> }>();
  const mergedSite = {
    APP_PUBLIC_ORIGIN: 'https://apps.example.org', APP_MERGED_SITE_ORIGIN: 'https://example.org',
    TRUST_PROXY_HOPS: 1, APP_MERGED_SITE_GATEWAY_HOST: 'gateway.example.org', APP_MERGED_SITE_PASSTHROUGH: true,
    APP_MERGED_SITE_PAGE_PREFIX: '/studio', APP_MERGED_SITE_API_PREFIX: '/studio',
    APP_MERGED_SITE_AUTH_PREFIX: '/studio', APP_MERGED_SITE_ASSET_PREFIX: '/studio', APP_MERGED_SITE_SESSION_PATH: '/studio',
  };
  mountOpentvStaticApp(app, { runtimeRoot, documentHeaders: {}, mergedSite });
  for (const merged of [false, true]) {
    const headers = new Headers({ host: 'gateway.example.org' });
    if (merged) headers.set('X-OD-Public-Origin', 'https://example.org');
    const response = await app.request('/opentv-app/projects/p/canvas/c', { headers });
    const html = await response.text();
    const prefix = merged ? '/studio' : '';
    assert.equal(response.headers.get('vary'), 'X-OD-Public-Origin');
    assert.equal(html.includes('name="od-public-base"'), merged);
    assert.ok(html.includes(`href="${prefix}/opentv-app/chunk.js"`));
    assert.ok(html.includes(`src="${prefix}/opentv-app/app.js"`));
  }
});

test('mountOpentvStaticApp serves bundled font and media assets with gateway-compatible MIME types and immutable caching', async (t) => {
  const runtimeRoot = createTempDist(t);
  const assetsDir = path.join(runtimeRoot, 'packages', 'opentv-studio', 'web', 'dist', 'assets');
  mkdirSync(assetsDir, { recursive: true });
  const fixtures = [
    ['DMSerifText-Regular-RZDsWePl.ttf', 'font/ttf'],
    ['Display-12345678.otf', 'font/otf'],
    ['hero-12345678.avif', 'image/avif'],
    ['spinner-12345678.gif', 'image/gif'],
    ['cue-12345678.m4a', 'audio/mp4'],
  ] as const;
  for (const [name] of fixtures) {
    writeFileSync(path.join(assetsDir, name), 'fixture-bytes');
  }

  const app = new Hono<{ Variables: Record<string, unknown> }>();
  mountOpentvStaticApp(app, { runtimeRoot, documentHeaders: {} });

  for (const [name, expectedType] of fixtures) {
    for (const method of ['GET', 'HEAD'] as const) {
      const res = await app.request(`/opentv-app/assets/${name}`, { method });
      assert.equal(res.status, 200, `${method} ${name}`);
      assert.equal(res.headers.get('content-type'), expectedType, `${method} ${name}`);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable', `${method} ${name}`);
    }
  }
});

test('cloudSentry prioritizes errorSampleRate, captures fatal render crashes at 100%, keeps no-op onCaughtError, parses Safari/V8 stacks with abs_path, and matches debug_meta', () => {
  // Prefer unified errorSampleRate over legacy sampleRate, and never coerce null/empty to 0 kill-switch.
  const cfg = readCloudBrowserSentryConfig({
    __OPENMOTION_OBSERVABILITY__: {
      dsn: 'https://pub123@o100.ingest.sentry.io/42',
      environment: 'test',
      errorSampleRate: 1,
      sampleRate: 0.2,
    },
  });
  assert.equal(cfg?.sampleRate, 1);

  const nullFallbackCfg = readCloudBrowserSentryConfig({
    __OPENMOTION_OBSERVABILITY__: {
      dsn: 'https://pub123@o100.ingest.sentry.io/42',
      environment: 'test',
      sampleRate: null,
    },
  });
  assert.equal(nullFallbackCfg?.sampleRate, 1);

  const emptyFallbackProdCfg = readCloudBrowserSentryConfig({
    __OPENMOTION_OBSERVABILITY__: {
      dsn: 'https://pub123@o100.ingest.sentry.io/42',
      environment: 'production',
      sampleRate: '',
    },
  });
  assert.equal(emptyFallbackProdCfg?.sampleRate, 0.1);

  // Keep a no-op onCaughtError for the WebMonitorPlugin contract without duplicate boundary reports.
  const rootHandlers = createCloudReactErrorHandlers();
  assert.equal(typeof rootHandlers.onUncaughtError, 'function');
  assert.equal(typeof rootHandlers.onRecoverableError, 'function');
  assert.equal(typeof rootHandlers.onCaughtError, 'function');

  const caughtRequests: string[] = [];
  const previousFetch = globalThis.fetch;
  const previousWindow = (globalThis as { window?: unknown }).window;
  globalThis.fetch = async (input) => {
    caughtRequests.push(String(input));
    return new Response('', { status: 200 });
  };
  (globalThis as { window?: unknown }).window = {
    __OPENMOTION_OBSERVABILITY__: {
      dsn: 'https://pub123@o100.ingest.sentry.io/42',
      environment: 'test',
      sampleRate: 1,
    },
    location: { href: 'https://apps.open-design.ai/opentv-app/' },
  };
  try {
    assert.ok(initCloudBrowserObservability());
    rootHandlers.onCaughtError(new Error('already caught by boundary'));
    assert.equal(caughtRequests.length, 0);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = previousWindow;
    }
  }

  // Populate >70 unrelated debug IDs before the lazy crash chunk to ensure frame-matched lookup never truncates.
  const capturedBodies: string[] = [];
  const prevDebugIds = (globalThis as { _sentryDebugIds?: Record<string, string> })._sentryDebugIds;
  const manyDebugIds: Record<string, string> = {};
  for (let i = 0; i < 75; i += 1) {
    manyDebugIds[`Error\n    at https://apps.open-design.ai/opentv-app/assets/vendor-${i}.js:1:1`] =
      `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  }
  manyDebugIds[
    'Error\n    at https://apps.open-design.ai/opentv-app/assets/CanvasSubBar-lazy99.js:1:10\n    at https://apps.open-design.ai/opentv-app/assets/vendor-0.js:5:2'
  ] = '11111111-2222-4333-8444-555555555555';
  manyDebugIds['renderRow@https://apps.open-design.ai/opentv-app/assets/SafariChunk-77.js:1:1'] =
    '22222222-3333-4444-8555-666666666666';
  manyDebugIds['@https://apps.open-design.ai/opentv-app/assets/FirefoxAnon-88.js:12:4'] =
    '33333333-4444-4555-8666-777777777777';
  (globalThis as { _sentryDebugIds?: Record<string, string> })._sentryDebugIds = manyDebugIds;
  try {
    const reporter = createCloudSentryReporter(
      {
        dsn: 'https://pub123@o100.ingest.sentry.io/42',
        environment: 'production',
        release: 'opengame@abcdef123456',
        sampleRate: 0.25,
        product: 'opentv',
        surface: 'cloud',
        app: 'opentv-cloud-web',
      },
      {
        fetchImpl: async (_input, init) => {
          capturedBodies.push(String(init?.body ?? ''));
          return new Response('', { status: 200 });
        },
        random: () => 0.99,
        now: () => 1_700_000_000_000,
        isDnt: () => false,
        storage: createMemoryStorage(),
        getLocationUrl: () => 'https://apps.open-design.ai/opentv-app/',
      },
    );
    assert.ok(reporter);

    assert.equal(reporter.capture(new Error('sampled out window error'), { kind: 'window_error' }), false);

    // 1. V8 stack on lazy-loaded chunk past index 64 -> abs_path + in_app + frame-matched debug_meta.
    const v8Crash = new Error("Cannot read properties of undefined (reading 'localeCompare')");
    v8Crash.stack =
      "TypeError: Cannot read properties of undefined (reading 'localeCompare')\n" +
      '    at sortItems (https://apps.open-design.ai/opentv-app/assets/CanvasSubBar-lazy99.js:286:14)';
    assert.equal(reporter.capture(v8Crash, { kind: 'route_boundary' }), true);

    // 2. Safari/Firefox stack without header line -> preserves frame 0 + abs_path + debug_meta.
    const safariCrash = new Error('safari crash');
    safariCrash.stack =
      'renderRow@https://apps.open-design.ai/opentv-app/assets/SafariChunk-77.js:42:9\n' +
      'https://apps.open-design.ai/opentv-app/assets/CanvasSubBar-lazy99.js:10:2';
    assert.equal(reporter.capture(safariCrash, { kind: 'react_uncaught' }), true);
    assert.equal(capturedBodies.length, 2);

    // 3. Anonymous Firefox frame on line 0 (empty function before @) -> kept as '<anonymous>'.
    const firefoxAnonCrash = new Error('firefox anonymous crash');
    firefoxAnonCrash.stack =
      '@https://apps.open-design.ai/opentv-app/assets/FirefoxAnon-88.js:12:4';
    assert.equal(reporter.capture(firefoxAnonCrash, { kind: 'route_boundary' }), true);
    assert.equal(capturedBodies.length, 3);

    const v8Payload = JSON.parse(capturedBodies[0].split('\n')[2]) as {
      release?: string;
      exception: { values: Array<{ stacktrace?: { frames: Array<Record<string, unknown>> } }> };
      debug_meta?: { images: Array<{ type: string; code_file: string; debug_id: string }> };
    };
    assert.equal(v8Payload.release, 'opengame@abcdef123456');
    assert.deepEqual(v8Payload.exception.values[0].stacktrace?.frames, [
      {
        function: 'sortItems',
        filename: 'https://apps.open-design.ai/opentv-app/assets/CanvasSubBar-lazy99.js',
        abs_path: 'https://apps.open-design.ai/opentv-app/assets/CanvasSubBar-lazy99.js',
        lineno: 286,
        colno: 14,
        in_app: true,
      },
    ]);
    assert.deepEqual(v8Payload.debug_meta, {
      images: [
        {
          type: 'sourcemap',
          code_file: 'https://apps.open-design.ai/opentv-app/assets/CanvasSubBar-lazy99.js',
          debug_id: '11111111-2222-4333-8444-555555555555',
        },
      ],
    });

    const safariPayload = JSON.parse(capturedBodies[1].split('\n')[2]) as {
      exception: { values: Array<{ stacktrace?: { frames: Array<Record<string, unknown>> } }> };
      debug_meta?: { images: Array<{ type: string; code_file: string; debug_id: string }> };
    };
    assert.equal(safariPayload.exception.values[0].stacktrace?.frames.length, 2);
    assert.deepEqual(safariPayload.exception.values[0].stacktrace?.frames[1], {
      function: 'renderRow',
      filename: 'https://apps.open-design.ai/opentv-app/assets/SafariChunk-77.js',
      abs_path: 'https://apps.open-design.ai/opentv-app/assets/SafariChunk-77.js',
      lineno: 42,
      colno: 9,
      in_app: true,
    });
    assert.deepEqual(safariPayload.debug_meta, {
      images: [
        {
          type: 'sourcemap',
          code_file: 'https://apps.open-design.ai/opentv-app/assets/CanvasSubBar-lazy99.js',
          debug_id: '11111111-2222-4333-8444-555555555555',
        },
        {
          type: 'sourcemap',
          code_file: 'https://apps.open-design.ai/opentv-app/assets/SafariChunk-77.js',
          debug_id: '22222222-3333-4444-8555-666666666666',
        },
      ],
    });

    const firefoxAnonPayload = JSON.parse(capturedBodies[2].split('\n')[2]) as {
      exception: { values: Array<{ stacktrace?: { frames: Array<Record<string, unknown>> } }> };
      debug_meta?: { images: Array<{ type: string; code_file: string; debug_id: string }> };
    };
    assert.deepEqual(firefoxAnonPayload.exception.values[0].stacktrace?.frames, [
      {
        function: '<anonymous>',
        filename: 'https://apps.open-design.ai/opentv-app/assets/FirefoxAnon-88.js',
        abs_path: 'https://apps.open-design.ai/opentv-app/assets/FirefoxAnon-88.js',
        lineno: 12,
        colno: 4,
        in_app: true,
      },
    ]);
    assert.deepEqual(firefoxAnonPayload.debug_meta, {
      images: [
        {
          type: 'sourcemap',
          code_file: 'https://apps.open-design.ai/opentv-app/assets/FirefoxAnon-88.js',
          debug_id: '33333333-4444-4555-8666-777777777777',
        },
      ],
    });

    // Hard kill-switch sampleRate === 0 still suppresses everything including route_boundary.
    const disabledReporter = createCloudSentryReporter(
      {
        dsn: 'https://pub123@o100.ingest.sentry.io/42',
        environment: 'production',
        sampleRate: 0,
        product: 'opentv',
        surface: 'cloud',
        app: 'opentv-cloud-web',
      },
      {
        fetchImpl: async () => new Response('', { status: 200 }),
        random: () => 0,
        now: () => 1_700_000_000_000,
        isDnt: () => false,
        storage: createMemoryStorage(),
      },
    );
    assert.ok(disabledReporter);
    assert.equal(disabledReporter.capture(new Error('disabled crash'), { kind: 'route_boundary' }), false);
  } finally {
    if (prevDebugIds === undefined) {
      delete (globalThis as { _sentryDebugIds?: Record<string, string> })._sentryDebugIds;
    } else {
      (globalThis as { _sentryDebugIds?: Record<string, string> })._sentryDebugIds = prevDebugIds;
    }
  }
});

test('OpenTV route allowlists retain home-tab routes and fold unknown paths', () => {
  const homeTabPaths = ['/pricing', '/mcp-hub', '/plugins', '/usage', '/academy', '/featured', '/challenge'];
  for (const route of ['/', '/projects', '/assets', '/remake', '/interactive', '/skills', '/settings/mcp', ...homeTabPaths]) {
    assert.equal(normalizeRouteTag(route), route, `cloud route tag ${route}`);
    const mounted = `/studio/opentv-app${route === '/' ? '/' : route}`;
    assert.equal(normalizeRouteTag(mounted), mounted, `cloud mounted route ${mounted}`);
  }
  // Dynamic entity IDs still normalize under known route roots, including mounted Studio paths.
  assert.equal(normalizeRouteTag('/studio/opentv-app/projects/private-project'), '/studio/opentv-app/projects/:id');

  // Genuinely unknown 404 paths never reach route tags or transactions.
  for (const unknown of ['/totally-unknown/secret', '/studio/totally-unknown/secret']) {
    assert.equal(normalizeRouteTag(unknown), '/:unknown', `cloud unknown ${unknown}`);
  }

  // clientDiagnostics must delegate to cloudSentry's single route allowlist so this test
  // (and root tsconfig.cloud.json) never transitively pulls in packages/opentv-studio/web/src/host.ts.
  const clientDiagnosticsSource = readFileSync(
    new URL('../../packages/opentv-studio/web/src/diagnostics/clientDiagnostics.ts', import.meta.url),
    'utf8',
  );
  assert.match(clientDiagnosticsSource, /import \{[^}]*\bnormalizeRouteTag\b[^}]*\} from '\.\.\/observability\/cloudSentry\.ts';/);
  assert.match(clientDiagnosticsSource, /return normalizeRouteTag\(raw\);/);
  assert.doesNotMatch(clientDiagnosticsSource, /CLIENT_KNOWN_ROUTE_ROOTS/);
});

test('OpenTV cloudSentry attaches extra.browser_memory with zero extra events and pageFields preserves closed route_template for renderer_memory_sample', () => {
  const capturedBodies: string[] = [];
  const stopMonitor = installBrowserMemoryMonitor({
    surface: 'opentv_iframe',
    getProductDomain: () => 'tv',
    getRouteTemplate: () => '/opentv-app/projects/:id/canvas',
    embedded: true,
    sampleRate: 0,
    initialDelayMs: 0,
    win: { self: {}, top: {}, location: { search: '' } },
    doc: {
      hidden: false,
      getElementsByTagName: (tag: string) =>
        tag === '*'
          ? { length: 840 }
          : tag === 'video'
            ? [{ currentSrc: 'blob:https://apps.open-design.ai/clip1', readyState: 4 }]
            : tag === 'canvas'
              ? { length: 3 }
              : { length: 0 },
    },
    nav: { webdriver: false, doNotTrack: null, globalPrivacyControl: false },
    perf: {
      memory: {
        usedJSHeapSize: 450 * 1024 * 1024,
        totalJSHeapSize: 512 * 1024 * 1024,
        jsHeapSizeLimit: 2048 * 1024 * 1024,
      },
    },
    now: () => 1_700_000_000_000,
  });

  try {
    const reporter = createCloudSentryReporter(
      {
        dsn: 'https://pub123@o100.ingest.sentry.io/42',
        environment: 'production',
        sampleRate: 1,
        product: 'opentv',
        surface: 'cloud',
        app: 'opentv-cloud-web',
      },
      {
        fetchImpl: async (_input, init) => {
          capturedBodies.push(String(init?.body ?? ''));
          return new Response('', { status: 200 });
        },
        random: () => 0,
        now: () => 1_700_000_000_000,
        isDnt: () => false,
        getLocationUrl: () => 'https://apps.open-design.ai/opentv-app/projects/proj-secret-1/canvas',
        getRouteTemplate: () => '/opentv-app/projects/:id/canvas',
        storage: createMemoryStorage(),
      },
    );
    assert.ok(reporter);
    assert.equal(reporter.capture(new Error('WebGL texture allocation failed'), { kind: 'window_error' }), true);
    assert.equal(capturedBodies.length, 1, 'attaching browser_memory must not create any extra Sentry event');

    const payload = JSON.parse(capturedBodies[0].split('\n')[2]) as {
      extra?: { browser_memory?: Record<string, unknown> };
    };
    assert.deepEqual(payload.extra?.browser_memory, {
      memory_api: 'chromium_performance_memory',
      used_js_heap_mb: 450,
      total_js_heap_mb: 512,
      js_heap_limit_mb: 2048,
      heap_utilization_pct: 22,
      dom_nodes: 840,
      media_elements: 1,
      active_media_elements: 1,
      canvas_elements: 3,
      product_domain: 'tv',
      surface: 'opentv_iframe',
      route_template: '/opentv-app/projects/:id/canvas',
      session_age_bucket: 'lt_10m',
      session_age_min: 0,
      embedded: true,
    });

    // Verify OpenTV Tracert pageFields and trackingRoute enforce closed-set route templates (zero unknown slug leakage).
    assert.equal(trackingRoute('/opentv-app'), '/');
    assert.equal(trackingRoute('/opentv-app/'), '/');
    assert.equal(trackingRoute('/studio/opentv-app/'), '/');
    assert.equal(trackingRoute('/studio/opentv-app/projects/secret-user-project/canvas/secret-canvas-9'), '/projects/:id/canvas/:cid');
    assert.equal(trackingRoute('/opentv-app/unknown-private/alice-secret'), '/other');

    const fields = pageFields(
      undefined,
      '/opentv-app/projects/secret-user-project/canvas/secret-canvas-9',
      'en-US',
      3,
      {},
      'renderer_memory_sample',
    );
    assert.equal(fields.properties.route_template, '/projects/:id/canvas/:cid');
    assert.ok(!JSON.stringify(fields).includes('secret-user-project'));
  } finally {
    stopMonitor();
    resetBrowserMemoryMonitorForTests();
  }
});

test('OpenTV cloudSentry preserves Tracert route_template parity and sanitizes unsafe route templates', () => {
  let sequence = 0;
  function captureExtra(extra: Record<string, unknown>): Record<string, unknown> | undefined {
    let body = '';
    sequence += 1;
    const reportedAt = 1_700_000_000_000 + sequence * 60_000;
    const reporter = createCloudSentryReporter(
      {
        dsn: 'https://pub123@o100.ingest.sentry.io/42',
        environment: 'test',
        sampleRate: 1,
        product: 'opentv',
        surface: 'cloud',
        app: 'opentv-cloud-web',
      },
      {
        fetchImpl: async (_input, init) => {
          body = String(init?.body ?? '');
          return new Response('', { status: 200 });
        },
        random: () => 0,
        now: () => reportedAt,
        isDnt: () => false,
        storage: createMemoryStorage(),
        getRouteTemplate: () => '/projects/:id/canvas/:cid',
      },
    );
    assert.ok(reporter);
    assert.equal(
      reporter.capture(new Error(`route template parity ${sequence}`), { kind: 'window_error', extra }),
      true,
    );
    return (JSON.parse(body.split('\n')[2]!) as { extra?: Record<string, unknown> }).extra;
  }

  for (const routeTemplate of [
    '/projects/:id/canvas/:cid',
    '/projects/:id/storyboard/:cid',
    '/projects/:id/interactive/:cid',
  ]) {
    const extra = captureExtra({ browser_memory: { route_template: routeTemplate } });
    const browserMemory = extra?.browser_memory as Record<string, unknown> | undefined;
    assert.equal(
      browserMemory?.route_template,
      routeTemplate,
      `Sentry must preserve closed Tracert route_template ${routeTemplate}`,
    );
    const pathname = `/opentv-app${routeTemplate.replace(':id', 'secret-project').replace(':cid', 'secret-canvas')}`;
    const fields = pageFields(undefined, pathname, 'en-US', 3, {}, 'renderer_memory_sample');
    assert.equal(fields.properties.route_template, routeTemplate);
    assert.equal(browserMemory?.route_template, fields.properties.route_template);
  }

  const withQuery = captureExtra({
    browser_memory: { route_template: '/projects/:id/canvas/:cid?email=alice%40example.com#frag' },
  });
  assert.equal((withQuery?.browser_memory as Record<string, unknown> | undefined)?.route_template, '/projects/:id/canvas/:cid');

  const withUuid = captureExtra({ route_template: '/editor/550e8400-e29b-41d4-a716-446655440000' });
  assert.equal(withUuid?.route_template, 'other');

  const withUnsafeUrl = captureExtra({ browser_memory: { route_template: 'https://evil.example/projects/secret' } });
  assert.equal((withUnsafeUrl?.browser_memory as Record<string, unknown> | undefined)?.route_template, 'other');
});

test('OpenTV cloud memory monitor stops sampling and beacons when tracking consent is inactive', async () => {
  resetBrowserMemoryMonitorForTests();
  const previousFetch = globalThis.fetch;
  const requests: Array<{ url: string; body: string }> = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), body: String(init?.body ?? '') });
    return new Response('', { status: 200 });
  };
  const win = {
    self: {},
    top: {},
    location: { search: '' },
    addEventListener() {},
    removeEventListener() {},
  };
  const doc = {
    hidden: false,
    getElementsByTagName: (tag: string) =>
      tag === '*'
        ? { length: 400 }
        : tag === 'canvas'
          ? { length: 2 }
          : { length: 0 },
  };
  const nav = { webdriver: false, doNotTrack: null, globalPrivacyControl: false };
  const perf = {
    memory: {
      usedJSHeapSize: 1600 * 1024 * 1024,
      totalJSHeapSize: 1700 * 1024 * 1024,
      jsHeapSizeLimit: 2048 * 1024 * 1024,
    },
  };
  let scheduled: (() => void) | null = null;
  const setTimeoutImpl = (cb: () => void) => {
    scheduled = cb;
    return 0 as unknown as ReturnType<typeof setTimeout>;
  };
  const clearTimeoutImpl = () => {
    scheduled = null;
  };
  const tick = () => {
    const cb = scheduled;
    scheduled = null;
    cb?.();
  };

  try {
    // Case 1: usage-telemetry consent off (status.active=false while configured=true).
    let samples: BrowserMemorySample[] = [];
    installOpenTvCloudMemoryMonitor({
      embedded: true,
      getTrackingStatus: () => ({ active: false, configured: true, locked: false, dntBlocked: false }),
      shouldSuppressServerTracking: () => false,
      trackSample: (sample) => samples.push(sample),
      sampleRate: 1,
      random: () => 0,
      initialDelayMs: 0,
      intervalMs: 60_000,
      win,
      doc,
      nav,
      perf,
      setTimeoutImpl,
      clearTimeoutImpl,
    });
    tick();
    tick();
    assert.equal(samples.length, 0);
    assert.equal(requests.length, 0);
    assert.equal(getLatestMemorySnapshot(), null);

    // Case 2: APP_TRACKING_ENABLED=0 (configured=false and locked=true).
    samples = [];
    installOpenTvCloudMemoryMonitor({
      embedded: true,
      getTrackingStatus: () => ({ active: false, configured: false, locked: true, dntBlocked: false }),
      shouldSuppressServerTracking: () => false,
      trackSample: (sample) => samples.push(sample),
      sampleRate: 1,
      random: () => 0,
      initialDelayMs: 0,
      intervalMs: 60_000,
      win,
      doc,
      nav,
      perf,
      setTimeoutImpl,
      clearTimeoutImpl,
    });
    tick();
    tick();
    assert.equal(samples.length, 0);
    assert.equal(requests.length, 0);
    assert.equal(getLatestMemorySnapshot(), null);

    // Case 3: active consent samples and sends one bounded high-pressure beacon; mid-session opt-out stops both.
    samples = [];
    let active = true;
    let suppressServerTracking = false;
    installOpenTvCloudMemoryMonitor({
      embedded: true,
      getTrackingStatus: () => ({ active, configured: true, locked: false, dntBlocked: false }),
      shouldSuppressServerTracking: () => suppressServerTracking,
      trackSample: (sample) => samples.push(sample),
      sampleRate: 1,
      random: () => 0,
      initialDelayMs: 0,
      intervalMs: 60_000,
      win,
      doc,
      nav,
      perf,
      setTimeoutImpl,
      clearTimeoutImpl,
    });
    assert.equal(samples.length, 1);
    assert.equal(requests.length, 0);
    active = false;
    tick();
    assert.equal(samples.length, 1);
    assert.equal(requests.length, 0);
    active = true;
    tick();
    assert.equal(samples.length, 2);
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.url, '/cloud-api/tracking/memory-signal');
    assert.deepEqual(JSON.parse(requests[0]!.body), {
      signal: 'memory_pressure_high',
      product_domain: 'tv',
      surface: 'opentv_iframe',
    });

    // Case 4: server-side tracking suppression blocks threshold beacons while local samples continue.
    samples = [];
    suppressServerTracking = true;
    const stopSuppressed = installOpenTvCloudMemoryMonitor({
      embedded: true,
      getTrackingStatus: () => ({ active: true, configured: true, locked: false, dntBlocked: false }),
      shouldSuppressServerTracking: () => suppressServerTracking,
      trackSample: (sample) => samples.push(sample),
      sampleRate: 1,
      random: () => 0,
      initialDelayMs: 0,
      intervalMs: 60_000,
      win,
      doc,
      nav,
      perf,
      setTimeoutImpl,
      clearTimeoutImpl,
    });
    tick();
    assert.equal(samples.length, 2);
    assert.equal(requests.length, 1);
    stopSuppressed();
  } finally {
    globalThis.fetch = previousFetch;
    resetBrowserMemoryMonitorForTests();
  }
});
