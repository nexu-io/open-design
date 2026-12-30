import assert from 'node:assert/strict';
import test from 'node:test';
import type { OtlpExportTraceServiceRequest, StructuredLogEntry } from '@powerformer/lens/node';
import type { Pool } from 'pg';
import { z } from 'zod';
import { API_ENDPOINTS } from '../../../../packages/opentv-shared/api-environment.ts';
import { amrHeaders, setActiveTraceContextProvider, withTraceSampling } from '../providers/amr-request.ts';
import { amr } from './auth/amr.ts';
import {
  getActiveTraceCarrier,
  isConcurrencyLimitCode,
  isContentPolicyCode,
  mapStatusToFailureCode,
  metrics,
  normalizeFailureCode,
  normalizeLensPathname,
  sanitizeUpstreamErrorCode,
} from './metrics.ts';
import { router } from './pilot/access.ts';
import { pilot } from './pilot/index.ts';
import { media } from './pilot/media.ts';
import { cloudApp } from './routes/index.ts';
import { storage } from './storage/index.ts';
import { inspectDue } from './workers/gen/orders.ts';
import type { Transport } from './workers/gen/queue.ts';

const baseEnv: NodeJS.ProcessEnv = {
  APP_PUBLIC_ORIGIN: 'https://app.example.org',
  INTERACTIVE_PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.org',
  OPENGAME_INTERNAL_BASE_URL: 'https://host.example.org',
  OPENGAME_SESSION_RESOLVE_TOKEN: 'resolve-secret-token-1234567890',
  OPENTV_SUPERAGENT_SERVICE_TOKEN: 'superagent-service-token-1234567890',
  AMR_API_INTERNAL_URL: 'https://amr.example.org',
  AMR_INTERNAL_TOKEN: 'amr-secret-token-1234567890',
  S3_BUCKET: 'tv-assets',
  LENS_ENVIRONMENT: 'test',
  APP_PRODUCT: 'opentv',
  APP_SURFACE: 'cloud',
};
const hostHeaders = { host: 'app.example.org' };
const INBOUND_TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const INBOUND_SPAN_ID = '00f067aa0ba902b7';
const INBOUND_TRACEPARENT = `00-${INBOUND_TRACE_ID}-${INBOUND_SPAN_ID}-01`;

test('amrHeaders preserves inbound W3C traceId with a fresh child spanId and honors consent', () => {
  const target = `${API_ENDPOINTS.prod.api}/api/v1/media/models`;
  const sampled = withTraceSampling(INBOUND_TRACEPARENT, () => true, () => amrHeaders(target));
  assert.equal(sampled['X-AMR-Client-Source'], 'opentv');
  const sampledParts = sampled.traceparent.split('-');
  assert.equal(sampledParts[0], '00');
  assert.equal(sampledParts[1], INBOUND_TRACE_ID);
  assert.notEqual(sampledParts[2], INBOUND_SPAN_ID);
  assert.equal(sampledParts[3], '01');

  const unsampled = withTraceSampling(INBOUND_TRACEPARENT, () => false, () => amrHeaders(target));
  assert.notEqual(unsampled.traceparent.split('-')[1], INBOUND_TRACE_ID);
  assert.equal(unsampled.traceparent.split('-')[3], '00');

  setActiveTraceContextProvider(() => ({ traceId: INBOUND_TRACE_ID, sampled: true }));
  try {
    const fromProvider = amrHeaders(`${API_ENDPOINTS.prod.link}/v1/chat/completions`);
    assert.equal(fromProvider.traceparent.split('-')[1], INBOUND_TRACE_ID);
    assert.equal(fromProvider.traceparent.split('-')[3], '01');
  } finally {
    setActiveTraceContextProvider(null);
  }

  assert.deepEqual(amrHeaders('https://evil.example.org/v1/chat/completions'), {});
});

test('cloud metrics enforce 5-label HTTP histogram, exact status, surface isolation, header scrubbing, and synthetic filtering', async t => {
  const logs: StructuredLogEntry[] = [];
  const monitor = metrics(baseEnv, {
    role: 'api',
    listen: false,
    collectDefaultMetrics: false,
    logSink: entry => logs.push(entry),
  });
  const db = {
    async query(sql: string) {
      if (sql.includes('tv_auth_sessions')) throw new Error('PG down Bearer super-secret-token');
      return { rows: [] };
    },
  } as unknown as Pool;
  const store = storage(baseEnv);
  t.after(async () => {
    store.client.destroy();
    await monitor.close();
  });

  const app = cloudApp(db, amr(baseEnv), store, baseEnv, undefined, undefined, monitor);
  const okRes = await app.request('/api/health/live', { headers: hostHeaders });
  assert.equal(okRes.status, 200);

  const syntheticOkRes = await app.request('/api/health/live?is_synthetic=1', { headers: hostHeaders });
  assert.equal(syntheticOkRes.status, 200);

  // Synthetic 503 must NOT increment HTTP counters or service_errors_total.
  const syntheticErrRes = await app.request('/api/health/ready', {
    headers: { ...hostHeaders, 'x-od-synthetic': '1' },
  });
  assert.equal(syntheticErrRes.status, 503);

  // Untrusted identity headers containing PII/PATs (including 43-char base64url PATs) must be rejected before Lens ingestion.
  const base64UrlPat = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE';
  const errRes = await app.request('/api/health/ready', {
    headers: {
      ...hostHeaders,
      traceparent: INBOUND_TRACEPARENT,
      'x-request-id': base64UrlPat,
      'x-tracert-session-id': 'om_pat_secretvalue1234',
      'x-tracert-anonymous-id': 'alice@example.com',
    },
  });
  assert.equal(errRes.status, 503);

  const output = await monitor.renderMetrics();
  assert.match(
    output,
    /opentv_http_requests_total\{method="GET",route="\/api\/health\/live",status="200",product="opentv",surface="cloud"\} 1\b/,
  );
  assert.match(
    output,
    /opentv_http_requests_total\{method="GET",route="\/api\/health\/ready",status="503",product="opentv",surface="cloud"\} 1\b/,
  );
  assert.match(
    output,
    /opentv_http_request_duration_seconds_count\{method="GET",route="\/api\/health\/ready",status="503",product="opentv",surface="cloud"\} 1\b/,
  );
  assert.match(output, /opentv_service_errors_total\{product="opentv",surface="cloud"\} 1\b/);
  assert.doesNotMatch(output, /opentv_http_request_duration_seconds_bucket\{[^}]*(?:caller_source|failure_code|user_id|device_id)/);

  const serializedLogs = JSON.stringify(logs);
  assert.doesNotMatch(serializedLogs, /super-secret-token/);
  assert.doesNotMatch(serializedLogs, /alice@example\.com/);
  assert.doesNotMatch(serializedLogs, /om_pat_secretvalue1234/);
  assert.doesNotMatch(serializedLogs, new RegExp(base64UrlPat));

  const errorLog = logs.find(entry => entry.level === 'error' && entry.area === 'cloud_api' && entry.trace_id === INBOUND_TRACE_ID);
  assert.ok(errorLog, 'expected unhandled 503 error to be captured instead of swallowed');
  assert.equal((errorLog.tags as Record<string, unknown>)?.product, 'opentv');
  assert.equal((errorLog.tags as Record<string, unknown>)?.surface, 'cloud');

  const desktopOtlpPayloads: OtlpExportTraceServiceRequest[] = [];
  const desktopMonitor = metrics(
    { ...baseEnv, APP_SURFACE: 'desktop', OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces' },
    {
      role: 'api',
      listen: false,
      collectDefaultMetrics: false,
      otlpOverrides: {
        flushIntervalMs: 0,
        fetchImpl: async (_input, init) => {
          if (typeof init?.body === 'string') desktopOtlpPayloads.push(JSON.parse(init.body) as OtlpExportTraceServiceRequest);
          return new Response('{}', { status: 200 });
        },
      },
    },
  );
  t.after(() => desktopMonitor.close());
  desktopMonitor.withCarrier({ traceparent: INBOUND_TRACEPARENT }, () => {
    desktopMonitor.error(new Error('desktop fault'));
  }, { spanName: 'desktop.check' });
  await desktopMonitor.lens.flush({ timeoutMs: 1000 });
  const desktopOutput = await desktopMonitor.renderMetrics();
  assert.match(desktopOutput, /opentv_service_errors_total\{product="opentv",surface="desktop"\} 1\b/);
  const resourceAttrs = desktopOtlpPayloads[0]?.resourceSpans[0]?.resource.attributes ?? [];
  assert.ok(resourceAttrs.some(a => a.key === 'product' && 'stringValue' in a.value && a.value.stringValue === 'opentv'));
  assert.ok(resourceAttrs.some(a => a.key === 'surface' && 'stringValue' in a.value && a.value.stringValue === 'desktop'));
});

test('cloudApp propagates W3C traceparent to session resolve, AMR, and worker inspectDue', async t => {
  const seenOutbound: Array<{ url: string; traceparent: string | null }> = [];
  const otlpPayloads: OtlpExportTraceServiceRequest[] = [];

  const otlpFetch: typeof fetch = async (_input, init) => {
    if (typeof init?.body === 'string') otlpPayloads.push(JSON.parse(init.body) as OtlpExportTraceServiceRequest);
    return new Response(JSON.stringify({}), { status: 200 });
  };

  const upstreamFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    seenOutbound.push({ url, traceparent: headers.get('traceparent') });
    if (url.includes('/api/internal/session/resolve')) {
      return new Response(JSON.stringify({
        authenticated: true,
        authUserId: 'auth-u1',
        appUserId: 'app-u1',
        activeWorkspaceId: 'ws-1',
        workspaces: [{ workspaceId: 'ws-1', memberId: 'mem-1', role: 'owner', writable: true }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('/v1/media/models')) {
      return new Response(JSON.stringify({ models: [{ model: 'happywan', kind: 'video' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('/task-1')) {
      return new Response(JSON.stringify({ task_id: 'task-1', status: 'running' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(null, { status: 404 });
  };

  const envWithOtlp = { ...baseEnv, OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces' };
  const monitor = metrics(envWithOtlp, {
    role: 'api',
    listen: false,
    collectDefaultMetrics: false,
    otlpOverrides: { fetchImpl: otlpFetch, flushIntervalMs: 0 },
  });
  const db = { query: async () => ({ rows: [], rowCount: 1 }) } as unknown as Pool;
  const store = storage(envWithOtlp);
  t.after(async () => {
    store.client.destroy();
    await monitor.close();
  });

  const tracedAmrFetch = monitor.createFetch({ fetchImpl: upstreamFetch });
  const amrClient = amr(envWithOtlp, tracedAmrFetch, monitor);
  const app = cloudApp(db, amrClient, store, envWithOtlp, undefined, undefined, monitor, upstreamFetch);
  const res = await app.request('/api/opentv/models', {
    headers: {
      ...hostHeaders,
      cookie: 'om_session=test-cookie',
      traceparent: INBOUND_TRACEPARENT,
    },
  });
  assert.equal(res.status, 200);
  assert.equal(seenOutbound.length, 2);
  for (const call of seenOutbound) {
    assert.ok(call.traceparent, `missing traceparent on ${call.url}`);
    const parts = call.traceparent.split('-');
    assert.equal(parts[1], INBOUND_TRACE_ID, `disconnected traceId on ${call.url}`);
    assert.notEqual(parts[2], INBOUND_SPAN_ID);
  }

  // Verify inspectDue restores the persisted plan _trace carrier for background polling.
  let exportedCarrierFromReq: ReturnType<typeof getActiveTraceCarrier>;
  monitor.withCarrier({ traceparent: INBOUND_TRACEPARENT }, () => {
    exportedCarrierFromReq = getActiveTraceCarrier();
  });
  assert.ok(exportedCarrierFromReq?.traceparent?.includes(INBOUND_TRACE_ID));

  const inspectDb = {
    async query(sql: string) {
      if (sql.includes('WITH due AS')) {
        return {
          rows: [{
            workspaceId: 'ws-1', job_id: 'job-1', run_id: 'run-1', node_id: 'node-1',
            order_seq: '1', idempotency_key: 'idem-1', request_body_sha256: 'sha-1',
            task_id: 'task-1', status: 'running', memberId: 'mem-1', role: 'owner',
          }],
        };
      }
      return { rows: [], rowCount: 1 };
    },
  } as unknown as Pool;
  const stubBus = {
    async load() {
      return {
        sessionHash: 's',
        steps: [{ nodeId: 'node-1', parents: [], body: '{}', modality: 'video' as const }],
        _trace: exportedCarrierFromReq,
      };
    },
    async reserve() { return true; },
  } as unknown as Transport;
  await inspectDue(inspectDb, amrClient, {
    bus: stubBus,
    media: { save: async () => ({ key: 'k', assetId: 'a', sha: 's', size: 1 }), cancel: async () => 'cancelled' },
    withTrace: (carrier, fn, spanName) => monitor.withCarrier(carrier, fn, { spanName }),
  }, true);

  const inspectCall = seenOutbound.find(c => c.url.includes('/task-1'));
  assert.ok(inspectCall?.traceparent, 'expected traceparent on background AMR inspect');
  assert.equal(inspectCall.traceparent.split('-')[1], INBOUND_TRACE_ID);

  await monitor.lens.flush({ timeoutMs: 1000 });
  assert.ok(otlpPayloads.length > 0, 'expected OTLP spans to be exported');
  const cloudAttrs = otlpPayloads[0]?.resourceSpans[0]?.resource.attributes ?? [];
  assert.ok(cloudAttrs.some(a => a.key === 'surface' && 'stringValue' in a.value && a.value.stringValue === 'cloud'));

  const prom = await monitor.renderMetrics();
  assert.match(
    prom,
    /opentv_http_requests_total\{method="GET",route="\/api\/opentv\/models",status="200",product="opentv",surface="cloud"\} 1\b/,
  );
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="web",modality="catalog",outcome="ok",failure_code="none"\} 1\b/,
  );
  assert.doesNotMatch(prom, /opentv_multimodal_requests_total\{[^}]*route=/);
});

test('MCP accounts for pre-auth rejections, SDK protocol validation errors, and synthetic isolation', async t => {
  const logs: StructuredLogEntry[] = [];
  const syntheticProbeToken = ['opentv', 'synthetic', 'probe', 'unit', 'fixture'].join('-');
  const monitor = metrics({ ...baseEnv, OPENTV_SYNTHETIC_PROBE_TOKEN: syntheticProbeToken }, {
    role: 'api',
    listen: false,
    collectDefaultMetrics: false,
    logSink: entry => logs.push(entry),
  });
  const db = {
    async query(sql: string) {
      if (sql.includes('FROM tv_mcp_credentials')) {
        return {
          rows: [{
            auth_user_id: 'auth-u1',
            app_user_id: 'app-u1',
            workspace_member_id: 'mem-1',
            project_id: 'proj-1',
            can_write: true,
            credential_id: 'cred-1',
          }],
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;
  const amrClient = {
    async membership() {
      return {
        appUserId: 'app-u1',
        workspaceId: 'ws-1',
        memberId: 'mem-1',
        role: 'owner',
        writable: true,
      };
    },
  } as unknown as ReturnType<typeof amr>;
  const store = storage(baseEnv);
  t.after(async () => {
    store.client.destroy();
    await monitor.close();
  });

  const app = cloudApp(db, amrClient, store, baseEnv, undefined, undefined, monitor);

  // 1. Pre-auth 403 rejection on /api/opentv/mcp must attribute external_mcp and increment MCP error counter.
  const unauthMcp = await app.request('/api/opentv/mcp', {
    method: 'POST',
    headers: { ...hostHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(unauthMcp.status, 403);
  assert.ok(logs.some(e => e.message === 'http_request' && e.status === 403 && e.caller_source === 'external_mcp'));

  // 2. Pre-auth 401 rejection on /api/internal/opentv/projects must attribute internal_pilot and increment counter.
  const unauthInternal = await app.request('/api/internal/opentv/projects', {
    method: 'GET',
    headers: { ...hostHeaders, 'x-opentv-service-token': 'wrong-token' },
  });
  assert.equal(unauthInternal.status, 401);
  assert.ok(logs.some(e => e.message === 'http_request' && e.status === 401 && e.caller_source === 'internal_pilot'));

  // 3. Real MCP SDK input validation error on tv_get_canvas missing canvasId: preserves HTTP 200 while counting invalid_input.
  const invalidToolRes = await app.request('/api/opentv/mcp', {
    method: 'POST',
    headers: {
      ...hostHeaders,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-od-workspace-id': 'ws-1',
      authorization: 'Bearer valid-mcp-token',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'tv_get_canvas', arguments: {} },
    }),
  });
  assert.equal(invalidToolRes.status, 200);
  const rpcBody = (await invalidToolRes.json()) as { result?: { isError?: boolean } };
  assert.equal(rpcBody.result?.isError, true);
  const invalidLog = logs.find(e => e.message === 'http_request' && e.status === 200 && e.caller_source === 'external_mcp');
  assert.equal(invalidLog?.failure_code, 'invalid_input');
  assert.equal(invalidLog?.rejected_field, 'canvasId');

  // 4. Authenticated synthetic MCP call must not pollute counters.
  await app.request('/api/opentv/mcp', {
    method: 'POST',
    headers: {
      ...hostHeaders,
      'content-type': 'application/json',
      'x-od-synthetic': '1',
      'x-od-synthetic-token': syntheticProbeToken,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
  });

  const prom = await monitor.renderMetrics();
  assert.match(
    prom,
    /opentv_mcp_requests_total\{product="opentv",surface="cloud",caller_source="external_mcp",outcome="error",failure_code="forbidden"\} 1\b/,
  );
  assert.match(
    prom,
    /opentv_mcp_requests_total\{product="opentv",surface="cloud",caller_source="external_mcp",outcome="error",failure_code="invalid_input"\} 1\b/,
  );
  assert.match(
    prom,
    /opentv_mcp_requests_total\{product="opentv",surface="cloud",caller_source="internal_pilot",outcome="error",failure_code="unauthorized"\} 1\b/,
  );
  assert.doesNotMatch(prom, /opentv_mcp_requests_total\{[^}]*outcome="ok"/);
});

test('pilot sub-router, malformed AMR responses, synthetic multimodal suppression, and 402 quote distinction', async t => {
  const logs: StructuredLogEntry[] = [];
  const monitor = metrics(baseEnv, {
    role: 'api',
    listen: false,
    collectDefaultMetrics: false,
    logSink: entry => logs.push(entry),
  });
  t.after(() => monitor.close());

  const app = router();
  app.use('*', monitor.honoMiddleware());
  app.post('/validate', async c => {
    z.object({ projectId: z.string().min(3) }).parse(await c.req.json());
    return c.json({ ok: true });
  });
  app.post('/quote-needed', c => c.json({ error: 'quote_confirmation_required' }, 402));
  app.get('/boom', () => {
    throw new Error('unexpected crash');
  });

  const badRes = await app.request('/validate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: 'x' }),
  });
  assert.equal(badRes.status, 400);
  const badLog = logs.find(entry => entry.message === 'http_request' && entry.status === 400);
  assert.equal(badLog?.failure_code, 'invalid_input');
  assert.equal(badLog?.rejected_field, 'projectId');

  const quoteRes = await app.request('/quote-needed', { method: 'POST' });
  assert.equal(quoteRes.status, 402);
  const quoteLog = logs.find(entry => entry.message === 'http_request' && entry.status === 402);
  assert.equal(quoteLog?.failure_code, 'quote_required');
  assert.equal(mapStatusToFailureCode(402, 'Quote confirmation required'), 'quote_required');
  assert.equal(mapStatusToFailureCode(402, 'INSUFFICIENT_BALANCE'), 'insufficient_balance');

  const boomRes = await app.request('/boom');
  assert.equal(boomRes.status, 503);
  assert.ok(logs.some(entry => entry.level === 'error' && entry.area === 'pilot_router'));

  const actor = { appUserId: 'u1', workspaceId: 'ws1', memberId: 'm1', role: 'owner', writable: true };

  // Normal vs synthetic AMR 402: only the non-synthetic call increments multimodal counter.
  const media402 = media(baseEnv, async () => new Response(null, { status: 402 }), monitor, 'external_mcp');
  await assert.rejects(() => media402.models(actor), { message: 'INSUFFICIENT_BALANCE' });
  await monitor.withCarrier({ traceparent: INBOUND_TRACEPARENT, is_synthetic: true }, async () => {
    await assert.rejects(() => media402.models(actor), { message: 'INSUFFICIENT_BALANCE' });
    monitor.captureError(new Error('synthetic worker failure'), { area: 'worker-gen', failureCode: 'service_unavailable' });
  }, { disableSpan: true });

  // Malformed JSON, schema-invalid models, and broken catalog rows from AMR must record upstream_error (never ok).
  const mediaBadJson = media(
    baseEnv,
    async () => new Response('{not-valid-json', { status: 200, headers: { 'content-type': 'application/json' } }),
    monitor,
    'web',
  );
  await assert.rejects(() => mediaBadJson.models(actor), { message: 'MEDIA_UPSTREAM_INVALID' });

  const mediaBadSchema = media(
    baseEnv,
    async () => new Response(JSON.stringify({ models: [{ broken: true }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
    monitor,
    'web',
  );
  await assert.rejects(() => mediaBadSchema.models(actor), { message: 'MEDIA_UPSTREAM_INVALID' });
  await assert.rejects(() => mediaBadSchema.catalog(actor), { message: 'MEDIA_UPSTREAM_INVALID' });

  const mediaObjectModel = media(
    baseEnv,
    async () => new Response(JSON.stringify({ models: [{ model: {}, kind: 'video' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
    monitor,
    'web',
  );
  await assert.rejects(() => mediaObjectModel.catalog(actor), { message: 'MEDIA_UPSTREAM_INVALID' });

  // amr.submit() must reject unconsumable 2xx payloads (empty choices, empty asset object, '..' task_id) before recording ok.
  for (const [badModality, badBody] of [
    ['video', { ok: true }],
    ['video', { task_id: '..' }],
    ['image', { assets: [{}] }],
    ['text', { choices: [] }],
  ] as const) {
    const amrMalformedSubmit = amr(
      baseEnv,
      async () => new Response(JSON.stringify(badBody), { status: 200, headers: { 'content-type': 'application/json' } }),
      monitor,
    );
    await monitor.withCarrier({ traceparent: INBOUND_TRACEPARENT, caller_source: 'internal_pilot' }, async () => {
      await amrMalformedSubmit.submit(actor, `idem-bad-${badModality}`, JSON.stringify({ model: 'happywan', prompt: 'hi' }), badModality);
    }, { disableSpan: true });
  }

  const amrValidPilotSubmit = amr(
    baseEnv,
    async () => new Response(JSON.stringify({ task_id: 'task-ok-1', status: 'queued' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
    monitor,
  );
  await monitor.withCarrier({ traceparent: INBOUND_TRACEPARENT, caller_source: 'internal_pilot' }, async () => {
    await amrValidPilotSubmit.submit(actor, 'idem-ok-1', JSON.stringify({ model: 'happywan', prompt: 'hi' }), 'video');
  }, { disableSpan: true });

  // Synthetic background inspectDue failures must preserve trace_id + is_synthetic without incrementing service_errors_total.
  const failingInspectAmr = amr(baseEnv, async () => { throw new Error('AMR poll timeout'); }, monitor);
  const failingInspectDb = {
    async query(sql: string) {
      if (sql.includes('WITH due AS')) {
        return {
          rows: [{
            workspaceId: 'ws1', job_id: 'job-syn', run_id: 'run-syn', node_id: 'node-syn',
            order_seq: '1', idempotency_key: 'idem-syn', request_body_sha256: 'sha-syn',
            task_id: 'task-syn', status: 'running', memberId: 'm1', role: 'owner',
          }],
        };
      }
      return { rows: [], rowCount: 1 };
    },
  } as unknown as Pool;
  const synBus = {
    async load() {
      return {
        sessionHash: 's',
        steps: [{ nodeId: 'node-syn', parents: [], body: '{}', modality: 'video' as const }],
        _trace: { traceparent: INBOUND_TRACEPARENT, is_synthetic: true },
      };
    },
    async reserve() { return true; },
  } as unknown as Transport;
  await inspectDue(failingInspectDb, failingInspectAmr, {
    bus: synBus,
    media: { save: async () => ({ key: 'k', assetId: 'a', sha: 's', size: 1 }), cancel: async () => 'cancelled' },
    withTrace: (carrier, fn, spanName) => monitor.withCarrier(carrier, fn, { spanName, disableSpan: true }),
    onError: (err, feature) => monitor.captureError(err, { area: 'worker-gen', feature, failureCode: 'service_unavailable' }),
  }, true);
  assert.ok(
    logs.some(
      e => e.level === 'error' && e.area === 'worker-gen' && e.trace_id === INBOUND_TRACE_ID &&
        (e.tags as Record<string, unknown>)?.is_synthetic === true,
    ),
    'expected synthetic inspectDue failure to preserve trace_id and is_synthetic tag',
  );

  const prom = await monitor.renderMetrics();
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="external_mcp",modality="catalog",outcome="error",failure_code="insufficient_balance"\} 1\b/,
  );
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="web",modality="catalog",outcome="error",failure_code="upstream_error"\} 4\b/,
  );
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="internal_pilot",modality="video",outcome="error",failure_code="upstream_error"\} 2\b/,
  );
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="internal_pilot",modality="image",outcome="error",failure_code="upstream_error"\} 1\b/,
  );
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="internal_pilot",modality="text",outcome="error",failure_code="upstream_error"\} 1\b/,
  );
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="internal_pilot",modality="video",outcome="ok",failure_code="none"\} 1\b/,
  );
  assert.doesNotMatch(prom, /opentv_multimodal_requests_total\{[^}]*modality="catalog",outcome="ok"/);
  assert.match(prom, /opentv_service_errors_total\{product="opentv",surface="cloud"\} 1\b/);
  assert.doesNotMatch(prom, /rejected_field/);
});


test('failure code mapping classifies HTTP status before fuzzy raw codes', () => {
  assert.equal(mapStatusToFailureCode(403, 'INVALID_GRANT'), 'forbidden');
  assert.equal(mapStatusToFailureCode(503, 'MEDIA_UPSTREAM_INVALID'), 'upstream_error');
  assert.equal(mapStatusToFailureCode(503, 'INVALID_AMR'), 'service_unavailable');
  assert.equal(mapStatusToFailureCode(402, 'QUOTE_REQUIRED'), 'quote_required');
  assert.equal(mapStatusToFailureCode(402, 'INSUFFICIENT_BALANCE'), 'insufficient_balance');
  assert.equal(mapStatusToFailureCode(402, 'INVALID_PAYMENT'), 'insufficient_balance');
  assert.equal(mapStatusToFailureCode(415, 'UNSUPPORTED_MEDIA'), 'invalid_input');
  assert.equal(mapStatusToFailureCode(408, 'HTTP_TIMEOUT'), 'timeout');
  assert.equal(mapStatusToFailureCode(410, 'quote_required'), 'quote_required');
  assert.equal(mapStatusToFailureCode(410, 'GONE'), 'other');
});

test('spoofed synthetic markers cannot suppress non-health counters without a valid probe token', async t => {
  const probeToken = ['opentv', 'synthetic', 'probe', 'auth', 'fixture'].join('-');
  const monitor = metrics({ ...baseEnv, OPENTV_SYNTHETIC_PROBE_TOKEN: probeToken }, {
    role: 'api',
    listen: false,
    collectDefaultMetrics: false,
    logSink: () => {},
  });
  t.after(() => monitor.close());

  const app = router();
  app.use('*', monitor.honoMiddleware());
  app.get('/api/health/live', c => c.text('ok'));
  app.post('/probe', c => {
    monitor.recordMcpRequest({ callerSource: 'external_mcp', outcome: 'ok' });
    monitor.recordMultimodal({ callerSource: 'web', modality: 'video', outcome: 'ok' });
    monitor.captureError(new Error('spoofed synthetic test failure'), { area: 'test' });
    return c.json({ ok: true });
  });

  // Unauthenticated marker header on a non-health route must NOT suppress counters.
  const headerSpoof = await app.request('/probe', { method: 'POST', headers: { 'x-od-synthetic': '1' } });
  assert.equal(headerSpoof.status, 200);
  // Spoofed query marker with a wrong probe token must NOT suppress counters.
  const querySpoof = await app.request('/probe?is_synthetic=1', {
    method: 'POST',
    headers: { 'x-od-synthetic-token': 'wrong-probe-token-value' },
  });
  assert.equal(querySpoof.status, 200);
  // Matching probe token allows synthetic suppression on any route.
  const authenticated = await app.request('/probe', {
    method: 'POST',
    headers: { 'x-od-synthetic': '1', 'x-od-synthetic-token': probeToken },
  });
  assert.equal(authenticated.status, 200);
  // Dedicated health probe routes may be synthetic without a probe token.
  const healthHeader = await app.request('/api/health/live', { headers: { 'x-od-synthetic': '1' } });
  assert.equal(healthHeader.status, 200);
  const healthQuery = await app.request('/api/health/live?is_synthetic=1');
  assert.equal(healthQuery.status, 200);

  const prom = await monitor.renderMetrics();
  assert.match(prom, /opentv_http_requests_total\{method="POST",route="\/probe",status="200",product="opentv",surface="cloud"\} 2\b/);
  assert.match(prom, /opentv_mcp_requests_total\{product="opentv",surface="cloud",caller_source="external_mcp",outcome="ok",failure_code="none"\} 2\b/);
  assert.match(prom, /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="web",modality="video",outcome="ok",failure_code="none"\} 2\b/);
  assert.match(prom, /opentv_service_errors_total\{product="opentv",surface="cloud"\} 2\b/);
  assert.doesNotMatch(prom, /route="\/api\/health\/live"/);
});

test('web quote estimates attribute caller_source=web while pilot turns attribute internal_pilot', async t => {
  const monitor = metrics(baseEnv, {
    role: 'api',
    listen: false,
    collectDefaultMetrics: false,
    logSink: () => {},
  });
  t.after(() => monitor.close());

  const pilotServiceToken = ['opentv', 'pilot', 'service', 'unit', 'fixture'].join('-');
  const pilotSealSecret = ['pilot', 'seal', 'secret', 'unit', 'fixture', 'value', 'for', 'tests'].join('-');
  const sessionSecret = ['session', 'secret', 'unit', 'fixture', 'value', 'for', 'pilot', 'tests'].join('-');
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    SESSION_SECRET: sessionSecret,
    OPENTV_PILOT_SERVICE_TOKEN: pilotServiceToken,
    TV_PILOT_SEAL_SECRET: pilotSealSecret,
  };
  const actor = { appUserId: 'app-u1', workspaceId: 'ws-1', memberId: 'mem-1', role: 'owner', writable: true };
  const grant = {
    id: 'otv_pilot_authorization_1',
    actor: actor.appUserId,
    workspace: actor.workspaceId,
    expires: new Date(Date.now() + 60_000).toISOString(),
    token: 'amr-grant-' + 'a'.repeat(43),
  };
  const amrStub = {
    async pilot() { return grant; },
    async membership() { return { ...actor }; },
  } as unknown as ReturnType<typeof amr>;
  const db = {
    async query(sql: string) {
      if (sql.includes('FROM tv_mcp_credentials m')) {
        return {
          rows: [{
            credential_id: 'pilot-1',
            credential_revision: '1',
            auth_user_id: 'auth-u1',
            project_id: 'p1',
            can_write: true,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
        return { rows: [{ owner_member_id: actor.memberId, visibility: 'team' }], rowCount: 1 };
      }
      if (sql.includes('SELECT graph::text, revision::text FROM tv_canvases')) {
        return {
          rows: [{
            graph: JSON.stringify({
              nodes: [{ id: 'n1', type: 'video', data: { model: 'happywan-i2v', prompt: 'hi', durationSec: 5 } }],
              edges: [],
            }),
            revision: '1',
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;
  const upstreamFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/api/internal/pilot/authorizations')) {
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      return new Response(JSON.stringify(grant), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('/api/v1/media/pricing/estimate')) {
      return new Response(JSON.stringify({ exact: true, range: false, credits: 5 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('/api/v1/media/models')) {
      return new Response(JSON.stringify({ models: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(null, { status: 404 });
  };

  const app = router();
  app.use('*', monitor.honoMiddleware());
  app.use('*', async (c, next) => {
    c.set('actor', actor);
    c.set('sessionSecret', sessionSecret);
    await next();
  });
  app.route('/', pilot(db, amrStub, env, undefined, monitor, upstreamFetch));

  const quoteRes = await app.request('/projects/p1/quote-confirmations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ canvasId: 'c1', expectedRevision: '1', batchId: 'b1' }),
  });
  assert.equal(quoteRes.status, 200);

  const turnRes = await app.request('/pilot/sessions/pilot-1/turns', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-opentv-pilot-service-token': pilotServiceToken,
    },
    body: JSON.stringify({ name: 'tv_list_models', arguments: {} }),
  });
  assert.equal(turnRes.status, 200);

  const prom = await monitor.renderMetrics();
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="web",modality="estimate",outcome="ok",failure_code="none"\} 1\b/,
  );
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="web",modality="catalog",outcome="ok",failure_code="none"\} 1\b/,
  );
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="internal_pilot",modality="catalog",outcome="ok",failure_code="none"\} 1\b/,
  );
  assert.doesNotMatch(prom, /opentv_multimodal_requests_total\{[^}]*caller_source="internal_pilot"[^}]*modality="estimate"/);
});

test('Lens OTLP spans normalize dynamic routes and strip query strings', async t => {
  const otlpPayloads: OtlpExportTraceServiceRequest[] = [];
  const monitor = metrics({ ...baseEnv, OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces' }, {
    role: 'api',
    listen: false,
    collectDefaultMetrics: false,
    logSink: () => {},
    otlpOverrides: {
      flushIntervalMs: 0,
      fetchImpl: async (_input, init) => {
        if (typeof init?.body === 'string') {
          otlpPayloads.push(JSON.parse(init.body) as OtlpExportTraceServiceRequest);
        }
        return new Response('{}', { status: 200 });
      },
    },
  });
  const db = { async query() { return { rows: [], rowCount: 0 }; } } as unknown as Pool;
  const store = storage(baseEnv);
  t.after(async () => {
    store.client.destroy();
    await monitor.close();
  });
  const upstreamFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ authenticated: false }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  const app = cloudApp(db, amr(baseEnv), store, baseEnv, undefined, undefined, monitor, upstreamFetch);

  const projectRes = await app.request(
    'https://app.example.org/api/opentv/projects/proj_secret_98765/jobs/job_abc123?email=alice%40example.com&ref=xyz',
    { headers: hostHeaders },
  );
  assert.equal(projectRes.status, 403);
  const previewRes = await app.request('https://preview.example.org/r/private-slug-42?foo=bar', {
    headers: { host: 'preview.example.org' },
  });
  assert.equal(previewRes.status, 404);

  assert.equal(
    normalizeLensPathname('/api/opentv/projects/proj_secret_98765/jobs/job_abc123'),
    '/api/opentv/projects/:projectId/jobs/:jobId',
  );
  assert.equal(normalizeLensPathname('/r/private-slug-42'), '/r/:slug');
  assert.equal(
    normalizeLensPathname('/api/internal/opentv/projects/proj_secret_98765/quotes/preview'),
    '/api/internal/opentv/projects/:projectId/quotes/preview',
  );
  assert.equal(
    normalizeLensPathname('/api/opentv/assets/uploads/upload_secret_123/commit'),
    '/api/opentv/assets/uploads/:uploadId/commit',
  );
  assert.equal(normalizeLensPathname('/api/opentv/unknown/secret-id'), '/api/opentv/:unmatched');

  await monitor.lens.flush({ timeoutMs: 1000 });
  const spans = otlpPayloads.flatMap(payload =>
    payload.resourceSpans.flatMap(resource => resource.scopeSpans.flatMap(scope => scope.spans)),
  );
  const serverSpanNames = spans.filter(span => span.kind === 2).map(span => span.name);
  assert.ok(
    serverSpanNames.includes('GET /api/opentv/projects/:projectId/jobs/:jobId'),
    `expected normalized project job span name, got ${serverSpanNames.join(', ')}`,
  );
  assert.ok(
    serverSpanNames.includes('GET /r/:slug'),
    `expected normalized preview slug span name, got ${serverSpanNames.join(', ')}`,
  );
  const serialized = JSON.stringify(otlpPayloads);
  assert.doesNotMatch(serialized, /proj_secret_98765|job_abc123|private-slug-42|alice|foo=bar/);
});

test('content_policy_violation maps to dedicated content_policy failure_code across metrics, amr.submit, pilot media, HTTP logs, and async poll', async t => {
  // 1. Direct status/code classification: moderation codes -> content_policy; regular 400 / unrelated policy codes stay separate.
  for (const code of [
    'content_policy_violation',
    'CONTENT_POLICY_VIOLATION',
    'content-policy-violation',
    'content_policy',
    'content_filter',
    'content-filter',
    'moderation_blocked',
    'safety_filter',
    'cyber_policy',
    'DataInspectionFailed',
    'InputImageSensitiveContentDetected',
    'OutputImageSensitiveContentDetected.PrivacyInformation',
  ]) {
    assert.equal(isContentPolicyCode(code), true, `expected content policy match for ${code}`);
    assert.equal(normalizeFailureCode(code), 'content_policy', `normalizeFailureCode(${code})`);
    assert.equal(mapStatusToFailureCode(400, code), 'content_policy', `mapStatusToFailureCode(400, ${code})`);
    assert.equal(mapStatusToFailureCode(422, code), 'content_policy', `mapStatusToFailureCode(422, ${code})`);
    assert.equal(mapStatusToFailureCode(403, code), 'content_policy', `mapStatusToFailureCode(403, ${code})`);
  }
  assert.equal(mapStatusToFailureCode(400, 'invalid_request'), 'invalid_input');
  assert.equal(mapStatusToFailureCode(400, 'MEDIA_REQUEST_INVALID'), 'invalid_input');
  assert.equal(mapStatusToFailureCode(400, 'policy_unavailable'), 'invalid_input');
  assert.equal(mapStatusToFailureCode(403, 'risk_policy_rejected'), 'forbidden');
  assert.equal(mapStatusToFailureCode(403, 'INVALID_GRANT'), 'forbidden');
  // Dependency faults sharing prefix tokens with safety/content filter must never be misclassified as content_policy.
  assert.equal(isContentPolicyCode('safety_filter_unavailable'), false);
  assert.equal(isContentPolicyCode('content_filter_timeout'), false);
  assert.equal(isContentPolicyCode('content_policy_service_unavailable'), false);
  assert.equal(normalizeFailureCode('safety_filter_unavailable'), 'service_unavailable');
  assert.equal(normalizeFailureCode('content_filter_timeout'), 'timeout');
  assert.equal(normalizeFailureCode('content_policy_service_unavailable'), 'service_unavailable');
  assert.equal(mapStatusToFailureCode(503, 'safety_filter_unavailable'), 'service_unavailable');
  assert.equal(mapStatusToFailureCode(504, 'content_filter_timeout'), 'timeout');

  const logs: StructuredLogEntry[] = [];
  const monitor = metrics(baseEnv, {
    role: 'api',
    listen: false,
    collectDefaultMetrics: false,
    logSink: entry => logs.push(entry),
  });
  t.after(() => monitor.close());
  const actor = { appUserId: 'u1', workspaceId: 'ws1', memberId: 'm1', role: 'owner', writable: true };

  // 2. amr.submit(): HTTP 400 content_policy_violation must record content_policy (not invalid_input) and keep body readable for caller.
  const amrPolicyNested = amr(
    baseEnv,
    async () => new Response(
      JSON.stringify({ error: { code: 'content_policy_violation', message: 'Image rejected by safety filter' } }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    ),
    monitor,
  );
  const nestedRes = await amrPolicyNested.submit(
    actor,
    'idem-policy-nested',
    JSON.stringify({ model: 'nano-banana-2', prompt: 'harmless mountain landscape' }),
    'image',
  );
  assert.equal(nestedRes.status, 400);
  const callerBody = (await nestedRes.json()) as { error?: { code?: string } };
  assert.equal(callerBody.error?.code, 'content_policy_violation');

  const amrPolicyFlat = amr(
    baseEnv,
    async () => new Response(
      JSON.stringify({ error: 'content_policy_violation' }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    ),
    monitor,
  );
  await amrPolicyFlat.submit(
    actor,
    'idem-policy-flat',
    JSON.stringify({ model: 'nano-banana-2', prompt: 'harmless sunset' }),
    'image',
  );

  // Regular HTTP 400 invalid_request still counts as invalid_input.
  const amrInvalid = amr(
    baseEnv,
    async () => new Response(
      JSON.stringify({ error: { code: 'invalid_request', message: 'missing prompt' } }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    ),
    monitor,
  );
  await amrInvalid.submit(actor, 'idem-invalid', JSON.stringify({ model: 'nano-banana-2' }), 'image');

  // 3. pilot/media.ts: HTTP 400 content_policy_violation maps to content_policy without polluting invalid_input.
  const policyMedia = media(
    baseEnv,
    async () => new Response(
      JSON.stringify({ error: { code: 'content_policy_violation', message: 'Blocked by safety filter' } }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    ),
    monitor,
    'external_mcp',
  );
  await assert.rejects(() => policyMedia.models(actor), { message: 'CONTENT_POLICY_VIOLATION' });

  // 4. Hono middleware logs direct 400 content_policy_violation JSON with failure_code=content_policy.
  const app = router();
  app.use('*', monitor.honoMiddleware());
  app.post('/policy-check', c => c.json({ error: { code: 'content_policy_violation', message: 'blocked' } }, 400));
  const httpRes = await app.request('/policy-check', { method: 'POST' });
  assert.equal(httpRes.status, 400);
  const policyLog = logs.find(e => e.message === 'http_request' && e.status === 400);
  assert.equal(policyLog?.failure_code, 'content_policy');

  // 5. Async worker poll (inspectDue): image task completing with content_policy_violation records content_policy once,
  //    and honors is_synthetic suppression.
  const pollAmr = amr(
    baseEnv,
    async () => new Response(
      JSON.stringify({
        task_id: 'img-task-1',
        status: 'failed',
        error: { code: 'content_policy_violation', message: 'Output rejected by safety filter' },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
    monitor,
  );
  const makeInspectDb = (jobId: string, taskId: string) => {
    const query = async (sql: string) => {
      if (sql.includes('WITH due AS')) {
        return {
          rows: [{
            workspaceId: 'ws1', job_id: jobId, run_id: 'run-1', node_id: 'node-1',
            order_seq: '1', idempotency_key: `idem-${jobId}`, request_body_sha256: 'sha-1',
            task_id: taskId, status: 'running', modality: 'image', memberId: 'm1', role: 'owner',
          }],
        };
      }
      if (sql.includes('SELECT status FROM tv_jobs')) return { rows: [{ status: 'running' }], rowCount: 1 };
      if (sql.includes('UPDATE tv_video_orders SET status=$2')) return { rows: [{ status: 'failed' }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    };
    return {
      query,
      async connect() {
        return {
          query,
          release() {},
        };
      },
    } as unknown as Pool;
  };
  const makeBus = (isSynthetic: boolean) => ({
    client: { async publish() {} },
    async load() {
      return {
        sessionHash: 's',
        steps: [{ nodeId: 'node-1', parents: [], body: '{}', modality: 'image' as const }],
        _trace: { traceparent: INBOUND_TRACEPARENT, caller_source: 'web' as const, ...(isSynthetic ? { is_synthetic: true } : {}) },
      };
    },
    async reserve() { return true; },
    async release() {},
  } as unknown as Transport);

  await inspectDue(makeInspectDb('job-policy-1', 'img-task-1'), pollAmr, {
    bus: makeBus(false),
    media: { save: async () => ({ key: 'k', assetId: 'a', sha: 's', size: 1 }), cancel: async () => 'cancelled' },
    withTrace: (carrier, fn, spanName) => monitor.withCarrier(carrier, fn, { spanName, disableSpan: true }),
    recordMultimodalAsyncContentPolicy: monitor.recordMultimodalAsyncContentPolicy,
  }, true);
  // Synthetic async poll must NOT increment counters.
  await inspectDue(makeInspectDb('job-policy-syn', 'img-task-2'), pollAmr, {
    bus: makeBus(true),
    media: { save: async () => ({ key: 'k', assetId: 'a', sha: 's', size: 1 }), cancel: async () => 'cancelled' },
    withTrace: (carrier, fn, spanName) => monitor.withCarrier(carrier, fn, { spanName, disableSpan: true }),
    recordMultimodalAsyncContentPolicy: monitor.recordMultimodalAsyncContentPolicy,
  }, true);

  const prom = await monitor.renderMetrics();
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="web",modality="image",outcome="error",failure_code="content_policy"\} 2\b/,
  );
  assert.match(
    prom,
    /opentv_multimodal_async_content_policy_total\{product="opentv",surface="cloud",caller_source="web",modality="image"\} 1\b/,
  );
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="web",modality="image",outcome="error",failure_code="invalid_input"\} 1\b/,
  );
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="external_mcp",modality="catalog",outcome="error",failure_code="content_policy"\} 1\b/,
  );
  assert.doesNotMatch(
    prom,
    /opentv_multimodal_requests_total\{[^}]*caller_source="external_mcp"[^}]*failure_code="invalid_input"/,
  );
});

for (const code of [
  'moderation_network_error', 'invalid_safety_config', 'moderation_service_down',
  'moderation_service_failure', 'safety_system_offline', 'output_moderation_service_failed',
  'content_moderation_error', 'safety_outage', 'missing_moderation_config', 'MODERATION-SYSTEM-DOWN',
]) {
  test(`excludes ${code} from server policy metrics and HTTP rejections`, () => {
    assert.equal(isContentPolicyCode(code), false);
    assert.notEqual(normalizeFailureCode(code), 'content_policy');
    assert.equal(mapStatusToFailureCode(400, code), 'invalid_input');
    assert.equal(mapStatusToFailureCode(422, code), 'invalid_input');
    assert.equal(mapStatusToFailureCode(403, code), 'forbidden');
    assert.equal(mapStatusToFailureCode(503, code), 'service_unavailable');
  });
}

test('AMR inline failures and media error fallbacks distinguish outages from real policy denials', async t => {
  const monitor = metrics(baseEnv, { role: 'api', listen: false, collectDefaultMetrics: false });
  t.after(() => monitor.close());
  const actor = { appUserId: 'u1', workspaceId: 'ws1', memberId: 'm1', role: 'owner', writable: true };
  for (const code of ['output_moderation_service_failed', 'output_moderation_blocked']) {
    const api = amr(baseEnv, async () => Response.json({ status: 'failed', error: { code } }), monitor);
    await api.submit(actor, 'test-' + code, JSON.stringify({ model: 'nano-banana-2' }), 'image');
  }
  const prom = await monitor.renderMetrics();
  for (const category of ['upstream_error', 'content_policy']) {
    assert.match(prom, new RegExp('opentv_multimodal_requests_total\\{[^}]*failure_code="' + category + '"\\} 1\\b'));
  }
  // Long codes use a fallback instead of being forwarded verbatim.
  for (const [prefix, expected] of [
    ['moderation_network_error', 'MEDIA_REQUEST_INVALID'],
    ['output_moderation_blocked', 'CONTENT_POLICY_VIOLATION'],
  ]) {
    const api = media(baseEnv, async () => Response.json({ error: { code: prefix + '_' + 'x'.repeat(64) } }, { status: 400 }));
    await assert.rejects(() => api.models(actor), { message: expected });
  }
});

test('isContentPolicyCode covers underscore-prefixed and declared content-policy codes while rejecting availability/billing codes', () => {
  for (const code of [
    'content_policy_violation',
    'content_policy_rejected',
    'content_policy_blocked',
    'content_policy',
    'input_content_policy_violation',
    'output_content_policy_violation',
    'policy_violation',
    'input_policy_violation',
    'output_policy_violation',
    'policy_rejected',
    'policy_blocked',
    'safety_filter',
    'safety_policy_violation',
    'safety_blocked',
    'content_filter',
    'content_safety',
    'content_safety_filter',
    'input_content_filter',
    'output_safety_filter',
    'input_moderation_blocked',
    'output_moderation_blocked',
    'moderation_blocked',
    'moderation_rejected',
    'unsafe_content',
    'unsafe_content_detected',
    'sensitive_content',
    'input_content_rejected',
    'output_content_rejected',
    'nsfw',
    'nsfw_detected',
    'output_nsfw',
    'DataInspectionFailed',
    'DataInspectionFailed.InputText',
    'InvalidParameter.InputAudioSensitiveContentDetected',
    'InputImageSensitiveContentDetected',
    'OutputImageSensitiveContentDetected.PrivacyInformation',
    'cyber_policy',
    'CONTENT_POLICY_REJECTED',
    'content-policy-rejected',
  ]) {
    assert.equal(isContentPolicyCode(code), true, `expected content policy match for ${code}`);
    assert.equal(normalizeFailureCode(code), 'content_policy', `normalizeFailureCode(${code})`);
  }

  for (const code of [
    'safety_filter_unavailable',
    'content_filter_timeout',
    'policy_unavailable',
    'moderation_service_error',
    'moderation_too_many_requests',
    'moderation_concurrency_limit_exceeded',
    'moderation_throttled',
    'moderation_timeout',
    'risk_policy_rejected',
    'billing_policy_violation',
    'quota_policy_violation',
    'rate_limit_policy_exceeded',
    'content_policy_service_unavailable',
    'invalid_input',
    'unknown',
    'invalid_request',
  ]) {
    assert.equal(isContentPolicyCode(code), false, `expected no content policy match for ${code}`);
  }

  assert.equal(mapStatusToFailureCode(400, 'input_moderation_blocked'), 'content_policy');
  assert.equal(mapStatusToFailureCode(403, 'policy_violation'), 'content_policy');
  assert.equal(mapStatusToFailureCode(400, 'risk_policy_rejected'), 'invalid_input');
  assert.equal(normalizeFailureCode('moderation_timeout'), 'timeout');
  assert.equal(normalizeFailureCode('policy_unavailable'), 'service_unavailable');
});

test('amr.submit handles oversized (>4096-byte) content_policy_violation errors without deadlocking and keeps the full body readable', async t => {
  const monitor = metrics(baseEnv, {
    role: 'api',
    listen: false,
    collectDefaultMetrics: false,
  });
  t.after(() => monitor.close());
  const actor = { appUserId: 'u1', workspaceId: 'ws1', memberId: 'm1', role: 'owner', writable: true };

  const payload = JSON.stringify({
    error: { code: 'content_policy_violation', message: `rejected: ${'policy evidence '.repeat(600)}` },
  });
  assert.ok(Buffer.byteLength(payload, 'utf8') > 8192, 'error body must exceed the 4096-byte sniff cap');

  const withDeadline = <T,>(promise: Promise<T>, label: string): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const guard = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} deadlocked`)), 5_000);
      timer.unref?.();
    });
    return Promise.race([promise, guard]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  };

  const oversizedAmr = amr(
    baseEnv,
    async () => new Response(payload, { status: 400, headers: { 'content-type': 'application/json' } }),
    monitor,
  );
  const response = await withDeadline(
    oversizedAmr.submit(
      actor,
      'idem-oversized-policy',
      JSON.stringify({ model: 'nano-banana-2', prompt: 'harmless mountain landscape' }),
      'image',
    ),
    'amr.submit on oversized error body',
  );
  assert.equal(response.status, 400);
  const bodyText = await withDeadline(response.text(), 'original response.text()');
  assert.equal(bodyText, payload);

  const prom = await monitor.renderMetrics();
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="web",modality="image",outcome="error",failure_code="content_policy"\} 1\b/,
  );
  assert.doesNotMatch(
    prom,
    /opentv_multimodal_requests_total\{[^}]*modality="image"[^}]*failure_code="invalid_input"/,
  );
});

test('concurrency limit 429s map to concurrency_limit_exceeded while genuine 429s remain rate_limited, with redacted structured logs', async t => {
  const logs: StructuredLogEntry[] = [];
  const monitor = metrics(baseEnv, {
    role: 'worker-gen',
    listen: false,
    collectDefaultMetrics: false,
    logSink: entry => logs.push(entry),
  });
  t.after(() => monitor.close());

  for (const code of [
    'video_concurrency_limit_exceeded',
    'VIDEO_CONCURRENCY_LIMIT_EXCEEDED',
    'media_concurrency_limit_exceeded',
    'model_concurrency_limit_exceeded',
    'image_concurrency_limit_exceeded',
    'audio_concurrency_limit_exceeded',
    'concurrency_limit_exceeded',
    'quota_concurrency_limit',
    'video-concurrency-limit-exceeded',
  ]) {
    assert.equal(isConcurrencyLimitCode(code), true, `expected concurrency limit match for ${code}`);
    assert.equal(mapStatusToFailureCode(429, code), 'concurrency_limit_exceeded', `429 + ${code}`);
    assert.equal(normalizeFailureCode(code), 'concurrency_limit_exceeded', `normalize(${code})`);
  }

  for (const code of ['rate_limit_exceeded', 'too_many_requests', 'rate_limited', 'quota_exceeded', undefined]) {
    assert.equal(isConcurrencyLimitCode(code), false, `expected non-concurrency for ${String(code)}`);
    assert.equal(mapStatusToFailureCode(429, code), 'rate_limited', `429 + ${String(code)}`);
  }

  // sanitizeUpstreamErrorCode must keep bounded codes and reject prompts, tokens, URLs, and emails.
  assert.equal(sanitizeUpstreamErrorCode('video_concurrency_limit_exceeded'), 'video_concurrency_limit_exceeded');
  assert.equal(sanitizeUpstreamErrorCode('DataInspectionFailed.InputText'), 'DataInspectionFailed.InputText');
  assert.equal(sanitizeUpstreamErrorCode('sk-secret-key-123456789'), undefined);
  assert.equal(sanitizeUpstreamErrorCode('eyJhbGciOiJIUzI1NiJ9.payload.sig'), undefined);
  assert.equal(sanitizeUpstreamErrorCode('Prompt "secret plot" failed for user@example.com'), undefined);
  assert.equal(sanitizeUpstreamErrorCode('https://s3.example.com/a?X-Amz-Signature=deadbeef'), undefined);

  const actor = { appUserId: 'u1', workspaceId: 'mr16cfa8a7zuuplzimqto9ow', memberId: 'm1', role: 'owner', writable: true };
  const secretPrompt = 'TOP_SECRET_USER_PROMPT_DO_NOT_LOG sk-live-secret-99999999 user@example.com';

  // 1. AMR HTTP 429 video_concurrency_limit_exceeded -> concurrency_limit_exceeded + warn log
  const concurrencyAmr = amr(
    baseEnv,
    async () => new Response(
      JSON.stringify({
        error: 'video_concurrency_limit_exceeded',
        message: `Service is busy. Prompt=${secretPrompt}`,
      }),
      { status: 429, headers: { 'content-type': 'application/json' } },
    ),
    monitor,
  );
  await monitor.withCarrier({ traceparent: INBOUND_TRACEPARENT }, async () => {
    await concurrencyAmr.submit(
      actor,
      'idem-concurrency-1',
      JSON.stringify({ model: 'happywan', prompt: secretPrompt }),
      'video',
      { jobId: 'job-conc-1', attempt: 1 },
    );
  }, { disableSpan: true });

  // 2. AMR HTTP 429 rate_limit_exceeded -> rate_limited + error log
  const rateLimitAmr = amr(
    baseEnv,
    async () => new Response(
      JSON.stringify({ error: { code: 'rate_limit_exceeded', message: 'Upstream provider 429' } }),
      { status: 429, headers: { 'content-type': 'application/json' } },
    ),
    monitor,
  );
  await rateLimitAmr.submit(
    actor,
    'idem-rate-1',
    JSON.stringify({ model: 'happywan', prompt: secretPrompt }),
    'video',
    { jobId: 'job-rate-1', attempt: 2 },
  );

  // 3. defer429Log suppresses duplicate amr.submit 429 log while still incrementing Prometheus
  await concurrencyAmr.submit(
    actor,
    'idem-concurrency-deferred',
    JSON.stringify({ model: 'happywan', prompt: secretPrompt }),
    'video',
    { jobId: 'job-conc-deferred', attempt: 1, defer429Log: true },
  );

  // 4. Hono HTTP 429 response with video_concurrency_limit_exceeded classifies access log consistently
  const app = router();
  app.use('*', monitor.honoMiddleware());
  app.post('/api/opentv/generation', c => c.json({ error: 'video_concurrency_limit_exceeded' }, 429));
  const httpRes = await app.request('/api/opentv/generation', { method: 'POST' });
  assert.equal(httpRes.status, 429);
  const httpLog = logs.find(e => e.message === 'http_request' && e.status === 429);
  assert.equal(httpLog?.failure_code, 'concurrency_limit_exceeded');

  // 5. Pilot media invalid-JSON and parse-error branches also emit structured failure logs
  const badJsonMedia = media(
    baseEnv,
    async () => new Response('{not-json', { status: 200, headers: { 'content-type': 'application/json' } }),
    monitor,
    'web',
  );
  await assert.rejects(() => badJsonMedia.models(actor), { message: 'MEDIA_UPSTREAM_INVALID' });
  const badSchemaMedia = media(
    baseEnv,
    async () => Response.json({ models: [{ broken: true }] }),
    monitor,
    'web',
  );
  await assert.rejects(() => badSchemaMedia.models(actor), { message: 'MEDIA_UPSTREAM_INVALID' });
  const catalogInvalidLogs = logs.filter(
    e => e.event === 'multimodal_upstream_failure' && e.modality === 'catalog' && e.upstream_error_code === 'MEDIA_UPSTREAM_INVALID',
  );
  assert.equal(catalogInvalidLogs.length, 2);
  assert.ok(catalogInvalidLogs.every(e => e.level === 'error' && e.failure_code === 'upstream_error' && e.http_status === 200));

  const concLogs = logs.filter(e => e.event === 'multimodal_upstream_failure' && e.job_id === 'job-conc-1');
  assert.equal(concLogs.length, 1);
  assert.equal(concLogs[0]?.level, 'warn');
  assert.equal(concLogs[0]?.modality, 'video');
  assert.equal(concLogs[0]?.failure_code, 'concurrency_limit_exceeded');
  assert.equal(concLogs[0]?.upstream_error_code, 'video_concurrency_limit_exceeded');
  assert.equal(concLogs[0]?.http_status, 429);
  assert.equal(concLogs[0]?.attempt, 1);
  assert.equal(concLogs[0]?.trace_id, INBOUND_TRACE_ID);
  assert.equal(logs.some(e => e.job_id === 'job-conc-deferred'), false, 'defer429Log must prevent duplicate log');

  const rateLogs = logs.filter(e => e.event === 'multimodal_upstream_failure' && e.job_id === 'job-rate-1');
  assert.equal(rateLogs.length, 1);
  assert.equal(rateLogs[0]?.level, 'error');
  assert.equal(rateLogs[0]?.failure_code, 'rate_limited');
  assert.equal(rateLogs[0]?.upstream_error_code, 'rate_limit_exceeded');
  assert.equal(rateLogs[0]?.http_status, 429);
  assert.equal(rateLogs[0]?.attempt, 2);

  // Never log prompts, API keys, tokens, or PII in any emitted structured log entry.
  const serializedLogs = JSON.stringify(logs);
  assert.doesNotMatch(serializedLogs, /TOP_SECRET_USER_PROMPT_DO_NOT_LOG/);
  assert.doesNotMatch(serializedLogs, /sk-live-secret/);
  assert.doesNotMatch(serializedLogs, /user@example\.com/);
  assert.doesNotMatch(serializedLogs, /amr-secret-token/);

  const prom = await monitor.renderMetrics();
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="web",modality="video",outcome="error",failure_code="concurrency_limit_exceeded"\} 2\b/,
  );
  assert.match(
    prom,
    /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="web",modality="video",outcome="error",failure_code="rate_limited"\} 1\b/,
  );
});

test('OpenTV keeps submission codes in AMR and Pilot telemetry without changing public errors', async t => {
  const logs: StructuredLogEntry[] = [];
  const monitor = metrics(baseEnv, {
    role: 'worker-gen', listen: false, collectDefaultMetrics: false, logSink: entry => logs.push(entry),
  });
  t.after(() => monitor.close());
  const actor = { appUserId: 'u1', workspaceId: 'mr16cfa8a7zuuplzimqto9ow', memberId: 'm1', role: 'owner', writable: true };
  for (const [code, status, publicCode] of [
    ['request_state_unknown', 409, 'REQUEST_STATE_UNKNOWN'],
    ['server_busy', 503, 'MEDIA_UNAVAILABLE'],
  ] as const) {
    assert.equal(normalizeFailureCode(code.toUpperCase()), code);
    const response = async () => Response.json({ error: { code } }, { status });
    const service = amr(baseEnv, response, monitor);
    const result = await service.submit(actor, 'idem-' + code, '{}', 'video');
    assert.equal(result.status, status);
    assert.deepEqual(await result.json(), { error: { code } });
    const pilotMedia = media(baseEnv, response, monitor, 'internal_pilot');
    await assert.rejects(() => pilotMedia.models(actor), { message: publicCode });
    const inline = amr(baseEnv, async () => Response.json({
      status: 'failed', error: code, task_id: 'original',
    }), monitor);
    await inline.submit(actor, 'inline-' + code, '{}', 'video');
    const failures = logs.filter(e => e.event === 'multimodal_upstream_failure' && e.upstream_error_code === code);
    assert.deepEqual(failures.map(e => e.http_status), [status, status, 200]);
    assert.ok(failures.every(e => e.failure_code === code));
  }
  assert.equal(normalizeFailureCode('UPSTREAM_REQUEST_STATE_UNKNOWN'), 'request_state_unknown');
  assert.equal(mapStatusToFailureCode(409), 'conflict');
  assert.equal(mapStatusToFailureCode(503), 'service_unavailable');
});
