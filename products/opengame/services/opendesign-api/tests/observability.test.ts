import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { OtlpExportTraceServiceRequest, StructuredLogEntry } from '@powerformer/lens/node';
import { createApp } from '../src/app.js';
import { amr } from '../src/auth/identity.js';
import { createProbes } from '../src/health.js';
import {
  createCloudObservability,
  normalizeHttpRoute,
  parseOtlpHeaders,
  resolveOtlpTracesEndpoint,
  scrubCloudApiText,
} from '../src/observability/lens.js';
import { createRuntimeFromEnv } from '../src/runtime.js';

async function listen(t: TestContext, server: Server) {
  server.listen(0, '127.0.0.1');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  return `http://127.0.0.1:${address.port}`;
}

test('normalizeHttpRoute bounds dynamic paths, invites, member routes, fragments, and sensitive tokens', () => {
  assert.equal(normalizeHttpRoute('/api/health/live'), '/api/health/live');
  for (const endpoint of ['start', 'callback', 'dev-callback', 'session', 'logout']) {
    const path = '/api/design/share-auth/' + endpoint;
    assert.equal(normalizeHttpRoute(path + '?code=secret'), path);
  }
  assert.equal(normalizeHttpRoute('/api/design/share-auth/unknown'), '/api/:unmatched');
  assert.equal(normalizeHttpRoute('/api/design/templates?limit=10#top'), '/api/design/templates');
  assert.equal(
    normalizeHttpRoute('/api/design/workspaces/ws_12345/projects'),
    '/api/design/workspaces/:workspaceId/projects',
  );
  assert.equal(
    normalizeHttpRoute('/api/design/projects/proj_abc/comments/cmt_999/preview?workspaceId=ws_1'),
    '/api/design/projects/:projectId/comments/:commentId/preview',
  );
  assert.equal(
    normalizeHttpRoute('/api/design/projects/proj_abc/comments/batch-status'),
    '/api/design/projects/:projectId/comments/batch-status',
  );
  assert.equal(
    normalizeHttpRoute('/api/design/projects/proj_abc/versions/ver_1/restore'),
    '/api/design/projects/:projectId/versions/:versionId/restore',
  );
  assert.equal(
    normalizeHttpRoute('/api/design/projects/proj_abc/pilot/runs/run_1/cancel'),
    '/api/design/projects/:projectId/pilot/runs/:runId/cancel',
  );
  assert.equal(
    normalizeHttpRoute('/api/workspaces/ws_1/archives/blobs/' + 'a'.repeat(64)),
    '/api/workspaces/:workspaceId/archives/blobs/:sha256',
  );
  assert.equal(normalizeHttpRoute('/api/workspace/invite'), '/api/workspace/invite');
  assert.equal(normalizeHttpRoute('/api/workspace/invite/accept'), '/api/workspace/invite/accept');
  assert.equal(normalizeHttpRoute('/api/workspace/members/mem_42/role'), '/api/workspace/members/:memberId/role');
  assert.equal(normalizeHttpRoute('/api/workspace/members/mem_42'), '/api/workspace/members/:memberId');
  assert.equal(normalizeHttpRoute('/private/eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..iv.ct.tag'), '/private/:token');
  assert.equal(normalizeHttpRoute('/s/my-public-slug/assets/logo.png'), '/s/:slug');
  assert.equal(normalizeHttpRoute('/p/my-page-slug/index.html'), '/p/:slug');
  assert.equal(normalizeHttpRoute('/api/unknown/scanner/path/12345'), '/api/:unmatched');
  assert.equal(normalizeHttpRoute('/assets/chunk-deadbeef.js'), '/static');
});

test('OTLP endpoint and header parsing follows OTel conventions and rejects unsafe protocols', () => {
  assert.equal(resolveOtlpTracesEndpoint({}), undefined);
  assert.equal(
    resolveOtlpTracesEndpoint({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318' }),
    'http://collector:4318/v1/traces',
  );
  assert.equal(
    resolveOtlpTracesEndpoint({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318/v1/traces/' }),
    'http://collector:4318/v1/traces',
  );
  assert.equal(
    resolveOtlpTracesEndpoint({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318/otlp?tenant=od' }),
    'http://collector:4318/otlp/v1/traces?tenant=od',
  );
  assert.equal(
    resolveOtlpTracesEndpoint({
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://ignored:4318',
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'https://tempo.internal/v1/traces',
    }),
    'https://tempo.internal/v1/traces',
  );
  assert.equal(resolveOtlpTracesEndpoint({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'file:///etc/passwd' }), undefined);
  assert.deepEqual(
    parseOtlpHeaders('x-scope-orgid=opendesign, authorization=Bearer%20tok123'),
    { 'x-scope-orgid': 'opendesign', authorization: 'Bearer tok123' },
  );
});

test('scrubCloudApiText and captureError redact K8s DB/Redis URIs, 5-part JWEs, Pilot grants, and AWS STS keys', () => {
  const logs: StructuredLogEntry[] = [];
  const obs = createCloudObservability(
    { NODE_ENV: 'test', METRICS_TOKEN: 'short-token' },
    { accessLogs: false, logSink: entry => logs.push(entry) },
  );

  // Short METRICS_TOKEN must warn and fail closed.
  assert.equal(logs[0]?.message, 'metrics_token_too_short');
  assert.equal(obs.canServeInlineMetrics({ headers: { 'x-metrics-token': 'short-token' } } as never), false);

  const sample = [
    'connect failed postgres://od_user:SuperSecret123@postgres:5432/opendesign',
    'redis://:SuperSecret456@redis:6379/0',
    'jwe=eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..iv123.ct456.tag789',
    'path=/private/secretCapToken',
    'grant=amr-grant-' + 'A'.repeat(43),
    'aws=ASIA1234567890ABCDEF',
  ].join(' ');
  const scrubbed = scrubCloudApiText(sample);
  assert.doesNotMatch(scrubbed, /SuperSecret123|SuperSecret456|iv123|secretCapToken|amr-grant-|ASIA1234567890ABCDEF/);
  assert.match(scrubbed, /postgres:\/\/\[redacted\]@postgres:5432/);
  assert.match(scrubbed, /redis:\/\/\[redacted\]@redis:6379/);

  const rawErr = new Error(sample);
  obs.captureError(rawErr, { area: 'test_scrub' });
  const errLog = logs.find(entry => entry.area === 'test_scrub');
  assert(errLog);
  assert.doesNotMatch(JSON.stringify(errLog), /SuperSecret123|SuperSecret456|iv123|secretCapToken|amr-grant-|ASIA1234567890ABCDEF/);
  // Must not mutate caller's original Error instance.
  assert.equal(rawErr.message, sample);

  // safeMessage mode must drop raw upstream/DB messages completely.
  obs.captureError(new Error('upstream OIDC body secret_client_payload'), { area: 'auth' }, {
    safeMessage: 'Authentication dependency failed',
  });
  const authLog = logs.find(entry => entry.area === 'auth');
  assert(authLog);
  assert.equal(authLog.message, 'Authentication dependency failed');
  assert.doesNotMatch(JSON.stringify(authLog), /secret_client_payload/);
});

test('httpMiddleware correlates headers, records low-cardinality Prometheus metrics, and blocks /metrics SPA fallback', async t => {
  const logs: StructuredLogEntry[] = [];
  const metricsToken = 'internal-metrics-scrape-token-32bytes';
  const obs = createCloudObservability(
    {
      NODE_ENV: 'test',
      LENS_APP_NAME: 'open-design-cloud-api',
      LENS_ENVIRONMENT: 'staging',
      METRICS_TOKEN: metricsToken,
    },
    { accessLogs: true, logSink: entry => logs.push(entry) },
  );
  t.after(() => obs.shutdown(1000));

  // Build a real temporary webDistDir containing index.html to prove /metrics NEVER falls through to SPA 200 HTML.
  const webDist = await mkdtemp(join(tmpdir(), 'od-cloud-web-'));
  t.after(() => rm(webDist, { recursive: true, force: true }));
  await writeFile(join(webDist, 'index.html'), '<!doctype html><html><body>SPA</body></html>');

  const app = createApp('https://preview.example', createProbes({}), webDist, undefined, obs);
  const base = await listen(t, app);

  // Incoming W3C traceparent + request ID + Tracert session are echoed and correlated.
  const incomingTraceId = '4bf92f3577b34da6a3ce929d0e0e4736';
  const live = await fetch(`${base}/api/health/live`, {
    headers: {
      traceparent: `00-${incomingTraceId}-00f067aa0ba902b7-01`,
      'x-request-id': 'req_client_001',
      'X-Tracert-Session-Id': 'sess_browser_1',
    },
  });
  assert.equal(live.status, 200);
  assert.equal(live.headers.get('x-request-id'), 'req_client_001');
  const echoedTraceparent = live.headers.get('traceparent') ?? '';
  assert.match(echoedTraceparent, new RegExp(`^00-${incomingTraceId}-[0-9a-f]{16}-01$`));
  assert.notEqual(echoedTraceparent, `00-${incomingTraceId}-00f067aa0ba902b7-01`);

  // Unknown API route emits a sanitized access log with trace_id intact (via AsyncLocalStorage.bind).
  const notFound = await fetch(`${base}/api/does-not-exist/secret-id-999?token=supersecret`, {
    headers: { traceparent: `00-${incomingTraceId}-00f067aa0ba902b7-01`, 'x-request-id': 'req_404_check' },
  });
  assert.equal(notFound.status, 404);

  // Unauthorized /metrics returns 404 JSON even when SPA index.html exists on disk.
  const unauthMetrics = await fetch(`${base}/metrics`, { headers: { accept: 'text/html,*/*' } });
  assert.equal(unauthMetrics.status, 404);
  assert.doesNotMatch(await unauthMetrics.text(), /<body>SPA<\/body>/);
  assert.equal((await fetch(`${base}/metrics`, { headers: { authorization: 'Bearer wrong-token' } })).status, 404);

  // Preview origin ALWAYS returns 403 even with valid metrics token.
  const previewMetricsStatus = await new Promise<number>((resolve, reject) => {
    const req = httpRequest(
      `${base}/metrics`,
      { headers: { host: 'preview.example', authorization: `Bearer ${metricsToken}` } },
      res => {
        res.resume();
        res.once('end', () => resolve(res.statusCode ?? 0));
      },
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(previewMetricsStatus, 403);

  // Authorized /metrics accepts Bearer and x-metrics-token, and rejects POST with 405.
  assert.equal(
    (await fetch(`${base}/metrics`, { method: 'POST', headers: { 'x-metrics-token': metricsToken } })).status,
    405,
  );
  const scraped = await fetch(`${base}/metrics`, { headers: { 'x-metrics-token': metricsToken } });
  assert.equal(scraped.status, 200);
  const text = await scraped.text();
  assert.match(text, /opendesign_cloud_api_http_requests_total\{[^}]*route="\/api\/health\/live"[^}]*status="200"/);
  assert.match(text, /opendesign_cloud_api_http_requests_total\{[^}]*route="\/api\/:unmatched"[^}]*status="404"/);
  assert.doesNotMatch(text, /opendesign_cloud_api_http_requests_total\{[^}]*status_class=/);
  assert.match(text, /opendesign_cloud_api_http_request_duration_seconds_bucket/);
  assert.doesNotMatch(text, /secret-id-999|supersecret/);

  // Healthy /api/health/live is not flooded to Loki, while 404 retains full ALS correlation.
  assert.equal(logs.filter(entry => entry.route === '/api/health/live').length, 0);
  const warnLog = logs.find(entry => entry.route === '/api/:unmatched');
  assert(warnLog);
  assert.equal(warnLog.level, 'warn');
  assert.equal(warnLog.app, 'open-design-cloud-api');
  assert.equal(warnLog.env, 'staging');
  assert.equal(warnLog.status, 404);
  assert.equal(warnLog.trace_id, incomingTraceId);
  assert.equal(warnLog.request_id, 'req_404_check');
});

test('dedicated internal metrics server serves only GET /metrics and rejects invalid ports', async t => {
  const obs = createCloudObservability({}, { accessLogs: false, logSink: () => {} });
  t.after(() => obs.shutdown(1000));

  assert.equal(obs.createMetricsServer({}), undefined);
  assert.throws(() => obs.createMetricsServer({ PORT: '4173', METRICS_PORT: '4173' }), /Invalid METRICS/);
  assert.throws(() => obs.createMetricsServer({ METRICS_PORT: '0' }), /Invalid METRICS/);

  const metrics = obs.createMetricsServer({ METRICS_PORT: '9090', METRICS_HOST: '127.0.0.1' });
  assert(metrics);
  assert.equal(metrics.host, '127.0.0.1');
  assert.equal(metrics.port, 9090);

  const metricsBase = await listen(t, metrics.server);
  obs.lens.recordMetric('http_requests_total', 1, {
    unit: 'count',
    tags: { method: 'GET', route: '/api/design/templates', status: '200' },
  });

  const ok = await fetch(`${metricsBase}/metrics`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.match(await ok.text(), /opendesign_cloud_api_http_requests_total/);
  assert.equal((await fetch(`${metricsBase}/metrics`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${metricsBase}/api/health/live`)).status, 404);
});

test('aborted pre-header requests preserve ALS trace_id and classify as 499 aborted in logs and OTLP spans', async t => {
  const logs: StructuredLogEntry[] = [];
  const otlpBatches: OtlpExportTraceServiceRequest[] = [];
  const obs = createCloudObservability(
    { OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://otlp.local/v1/traces' },
    {
      accessLogs: true,
      logSink: entry => logs.push(entry),
      otlpFlushIntervalMs: 0,
      otlpFetch: async (_input, init) => {
        otlpBatches.push(JSON.parse(String(init?.body ?? '{}')) as OtlpExportTraceServiceRequest);
        return new Response('{}', { status: 200 });
      },
    },
  );
  t.after(() => obs.shutdown(1000));

  const incomingTraceId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const slowServer = createServer((req, res) => {
    obs.instrument(req, res, async () => {
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 5000);
        timer.unref();
        res.once('close', () => { clearTimeout(timer); resolve(); });
      });
    });
  });
  const slowBase = await listen(t, slowServer);

  const ac = new AbortController();
  setTimeout(() => ac.abort(), 30);
  await assert.rejects(
    fetch(`${slowBase}/api/design/templates`, {
      signal: ac.signal,
      headers: { traceparent: `00-${incomingTraceId}-1111111111111111-01`, 'x-request-id': 'req_aborted_1' },
    }),
  );

  // Wait briefly for server socket close callback to run.
  await new Promise(resolve => setTimeout(resolve, 60));
  const abortLog = logs.find(entry => entry.route === '/api/design/templates');
  assert(abortLog, 'expected access log for aborted request');
  assert.equal(abortLog.status, 499);
  assert.equal(abortLog.aborted, true);
  assert.equal(abortLog.trace_id, incomingTraceId);
  assert.equal(abortLog.request_id, 'req_aborted_1');

  const shutdownResult = await obs.shutdown(2000);
  assert.equal(shutdownResult.ok, true);
  const spans = otlpBatches.flatMap(b => b.resourceSpans.flatMap(rs => rs.scopeSpans.flatMap(ss => ss.spans)));
  const serverSpan = spans.find(s => s.kind === 2 && s.traceId === incomingTraceId);
  assert(serverSpan, 'expected OTLP SERVER span for aborted request');
  const statusAttr = serverSpan.attributes.find(a => a.key === 'http.response.status_code');
  assert.deepEqual(statusAttr?.value, { intValue: '499' });
});

test('OTLP propagates traceparent to Shelf and AMR (scoped by target origin) and exports spans on shutdown', async t => {
  const logs: StructuredLogEntry[] = [];
  const otlpBatches: OtlpExportTraceServiceRequest[] = [];
  const shelfHeaders: IncomingHttpHeaders[] = [];
  const amrHeaders: IncomingHttpHeaders[] = [];
  const externalHeaders: IncomingHttpHeaders[] = [];

  const otlpServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    otlpBatches.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as OtlpExportTraceServiceRequest);
    res.writeHead(200).end('{}');
  });
  const otlpBase = await listen(t, otlpServer);

  const shelfServer = createServer((req, res) => {
    shelfHeaders.push(req.headers);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ revision: '1', files: [] }));
  });
  const shelfBase = await listen(t, shelfServer);

  const amrServer = createServer((req, res) => {
    amrHeaders.push(req.headers);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      active: true,
      authUserId: 'sub_1',
      appUserId: 'user_1',
      email: 'u@example.com',
      workspaces: [],
      workspace: null,
    }));
  });
  const amrBase = await listen(t, amrServer);

  const externalServer = createServer((req, res) => {
    externalHeaders.push(req.headers);
    res.writeHead(200).end('ok');
  });
  const externalBase = await listen(t, externalServer);

  const obs = createCloudObservability(
    {
      LENS_APP_NAME: 'open-design-cloud-api',
      LENS_ENVIRONMENT: 'test',
      OTEL_EXPORTER_OTLP_ENDPOINT: otlpBase,
    },
    {
      accessLogs: true,
      logSink: entry => logs.push(entry),
      otlpFlushIntervalMs: 0,
    },
  );

  const runtime = createRuntimeFromEnv(
    {
      AUTH_MODE: 'dev',
      ALLOW_INSECURE_DEV_AUTH: 'true',
      DATABASE_URL: 'postgres://localhost/db',
      SHELF_INTERNAL_URL: shelfBase,
      APP_SHELF_SERVICE_TOKEN: 'shelf-secret',
    },
    obs,
  );
  t.after(runtime.close);

  const amrFetch = obs.createFetch({ spanNamePrefix: 'amr', targets: [`${new URL(amrBase).origin}/`] });
  const amrClient = amr({ AMR_API_INTERNAL_URL: amrBase, OPENDESIGN_INTERNAL_API_TOKEN: 'internal-secret' }, amrFetch);

  const incomingTraceId = '7f3a1c9b2e4d5f608192a3b4c5d6e7f8';
  const proxyServer = createServer((req, res) => {
    obs.instrument(req, res, async () => {
      await runtime.design!.shelf.listFiles({ projectId: 'proj_1' });
      await amrClient.lookup('sub_1');
      // External origin outside targets allowlist must NEVER receive internal trace/session headers.
      await amrFetch(`${externalBase}/third-party`);
      res.writeHead(200).end('ok');
    });
  });
  const proxyBase = await listen(t, proxyServer);

  const res = await fetch(`${proxyBase}/private/eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..iv.ct.tag`, {
    headers: {
      traceparent: `00-${incomingTraceId}-1122334455667788-01`,
      'x-request-id': 'req_trace_chain_1',
      'X-Tracert-Session-Id': 'sess_1',
    },
  });
  assert.equal(res.status, 200);

  // Downstream Shelf and AMR calls receive W3C traceparent with the exact same trace ID and request ID.
  assert.equal(shelfHeaders.length, 1);
  assert.equal(shelfHeaders[0]!['x-request-id'], 'req_trace_chain_1');
  assert.match(String(shelfHeaders[0]!.traceparent ?? ''), new RegExp(`^00-${incomingTraceId}-[0-9a-f]{16}-01$`));

  assert.equal(amrHeaders.length, 1);
  assert.equal(amrHeaders[0]!['x-request-id'], 'req_trace_chain_1');
  assert.match(String(amrHeaders[0]!.traceparent ?? ''), new RegExp(`^00-${incomingTraceId}-[0-9a-f]{16}-01$`));

  // External host receives zero internal Lens propagation headers.
  assert.equal(externalHeaders.length, 1);
  assert.equal(externalHeaders[0]!.traceparent, undefined);
  assert.equal(externalHeaders[0]!['x-request-id'], undefined);
  assert.equal(externalHeaders[0]!['x-tracert-session-id'], undefined);

  // Graceful shutdown flushes SERVER + Shelf/AMR CLIENT spans to OTLP without leaking JWE tokens.
  const shutdownResult = await obs.shutdown(3000);
  assert.equal(shutdownResult.ok, true);
  assert.equal(otlpBatches.length >= 1, true);
  const spans = otlpBatches.flatMap(b => b.resourceSpans.flatMap(rs => rs.scopeSpans.flatMap(ss => ss.spans)));
  const serverSpan = spans.find(s => s.kind === 2);
  const clientSpans = spans.filter(s => s.kind === 3);
  assert(serverSpan, 'expected OTLP SERVER span');
  assert.equal(clientSpans.length, 2, 'expected Shelf + AMR CLIENT spans only (not external host)');
  assert.equal(serverSpan.traceId, incomingTraceId);
  for (const clientSpan of clientSpans) {
    assert.equal(clientSpan.traceId, incomingTraceId);
    assert.equal(clientSpan.parentSpanId, serverSpan.spanId);
  }
  assert.equal(serverSpan.name, 'GET /private/:token');
  assert.doesNotMatch(JSON.stringify(otlpBatches), /eyJhbGciOiJkaXI/);
});

test('emits exact HTTP status labels (501/402/503), excludes 501, and trusts only authorized synthetic markers in prod', async t => {
  const logs: StructuredLogEntry[] = [];
  const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: true, logSink: entry => logs.push(entry) });
  t.after(() => obs.shutdown(1000));
  const server = createServer((req, res) => obs.instrument(req, res, () => {
    const p = (req.url ?? '/').split('?', 1)[0];
    res.writeHead(p === '/api/design/templates' ? 501 : p === '/api/workspace/billing' ? 402 : 503, { 'Content-Type': 'application/json' }).end('{}');
  }));
  const base = await listen(t, server);
  for (const [u, h] of [
    [`${base}/api/design/templates`, {}], [`${base}/api/workspace/billing`, {}], [`${base}/api/design/trash`, {}],
    [`${base}/api/design/trash?is_synthetic=0&is_synthetic=1`, {}],
    [`${base}/api/design/trash`, { 'x-od-synthetic': 'true' }], [`${base}/api/design/trash`, { cookie: 'od_synthetic=1' }],
  ] as const) await fetch(u, { headers: h });
  const { body } = await obs.renderMetrics();
  assert.match(body, /opendesign_cloud_api_http_requests_total\{[^}]*route="\/api\/design\/templates"[^}]*status="501"\} 1\b/);
  assert.match(body, /opendesign_cloud_api_http_requests_total\{[^}]*route="\/api\/workspace\/billing"[^}]*status="402"\} 1\b/);
  assert.match(body, /opendesign_cloud_api_http_server_errors_total\{[^}]*route="\/api\/design\/trash"[^}]*status="503"\} 1\b/);
  assert.doesNotMatch(body, /opendesign_cloud_api_http_server_errors_total\{[^}]*status="501"|status_class=/);
  assert.equal(logs.filter(entry => entry.is_synthetic === true).length, 3);

  const prodToken = 'prod-synthetic-token-0123456789ab';
  const prodObs = createCloudObservability({ NODE_ENV: 'production', LENS_ENVIRONMENT: 'prod', SYNTHETIC_PROBE_TOKEN: prodToken }, { accessLogs: false });
  t.after(() => prodObs.shutdown(1000));
  const prodBase = await listen(t, createServer((req, res) => prodObs.instrument(req, res, () => { res.writeHead(503).end('{}'); })));
  await fetch(`${prodBase}/api/design/trash?is_synthetic=1`, { headers: { 'x-forwarded-for': '203.0.113.5' } });
  await fetch(`${prodBase}/api/design/trash?is_synthetic=1`, { headers: { 'x-forwarded-for': '203.0.113.5', 'x-od-synthetic-token': prodToken } });
  assert.match((await prodObs.renderMetrics()).body, /opendesign_cloud_api_http_server_errors_total\{[^}]*route="\/api\/design\/trash"[^}]*status="503"\} 1\b/);
});

test('OPEND-8249: normalizeHttpRoute keeps /mcp exact and access log emits product', async t => {
  assert.equal(normalizeHttpRoute('/mcp'), '/mcp');
  const logs: Array<Record<string, unknown>> = [];
  const obs = createCloudObservability({ NODE_ENV: 'test', APP_PRODUCT: 'opendesign' }, { logSink: entry => logs.push(entry as unknown as Record<string, unknown>) });
  t.after(() => obs.shutdown(1000));
  const base = await listen(t, createServer((req, res) => obs.instrument(req, res, () => { res.statusCode = 200; res.end('ok'); })));
  assert.equal((await fetch(`${base}/mcp`, { method: 'POST' })).status, 200);
  const access = logs.find(entry => entry.route === '/mcp');
  assert.ok(access, 'expected http_request log for /mcp');
  assert.equal(access.product, 'opendesign');
});
