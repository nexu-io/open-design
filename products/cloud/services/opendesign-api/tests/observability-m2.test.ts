import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request as httpRequest, type Server } from 'node:http';
import test, { type TestContext } from 'node:test';
import { createTransport, type ErrorEvent } from '@sentry/node';
import type { StructuredLogEntry } from '@powerformer/lens/node';
import { createApp } from '../src/app.js';
import { createProbes } from '../src/health.js';
import { readCloudAnalyticsConfig } from '../src/observability/analytics-config.js';
import {
  createCloudObservability,
  normalizeHttpRoute,
  promoteSentryDisabledTraceparent,
} from '../src/observability/lens.js';
import { sanitizeQueryString, sanitizeSensitiveText, sanitizeSensitiveValue } from '../src/observability/sanitize.js';
import { parseSentryDsn, type CloudSentryTransport } from '../src/observability/sentry.js';
import { normalizeTracertEnvironment } from '../src/observability/tracert.js';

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

function makeMockSentryTransport(
  captured: ErrorEvent[],
  delayMs = 0,
): CloudSentryTransport {
  return options =>
    createTransport(options, async request => {
      if (delayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
      const text =
        typeof request.body === 'string'
          ? request.body
          : Buffer.from(request.body).toString('utf8');
      const lines = text.split('\n');
      for (let i = 1; i + 1 < lines.length; i += 2) {
        const header = JSON.parse(lines[i]!) as { type?: string };
        if (header.type === 'event') {
          captured.push(JSON.parse(lines[i + 1]!) as ErrorEvent);
        }
      }
      return { statusCode: 200 };
    });
}

test('sanitizer redacts @-in-password URIs, trailing-hyphen & phs_* tokens, unprefixed query strings, and Buffers', () => {
  const uri = 'postgres://user:p@ssword123@postgres:5432/od?ssl=1 email=alice@example.com';
  const scrubbedUri = sanitizeSensitiveText(uri);
  assert.doesNotMatch(scrubbedUri, /p@ssword123|ssword123|alice@example\.com/);
  assert.match(scrubbedUri, /postgres:\/\/\[redacted\]@postgres:5432\/od\?ssl=1/);

  const tokens = ['a=phx', '1234567- b=phs', '9876543210- c=pha', '12345678 d=phr', '12345678 e=amr-grant-abc123-'].join('_');
  const scrubbedTokens = sanitizeSensitiveText(tokens);
  assert.doesNotMatch(scrubbedTokens, /phx_1234567|phs_9876543210|pha_12345678|phr_12345678|amr-grant-abc123/);

  const qs = sanitizeQueryString('code=MY_OIDC_CODE&state=MY_STATE&sig=MY_SIG&page=1');
  assert.equal(qs, 'code=[redacted]&state=[redacted]&sig=[redacted]&page=1');

  const bin = sanitizeSensitiveValue({
    buf: Buffer.from('TOP_SECRET_BUF'),
    u8: new Uint8Array([1, 2, 3]),
  }) as Record<string, unknown>;
  assert.equal(bin.buf, '[redacted binary]');
  assert.equal(bin.u8, '[redacted binary]');
});

test('TracertNode stays silent when unset, enforces scopeId fail-closed & empty-env fallbacks, and handles edge cases', async () => {
  assert.equal(normalizeTracertEnvironment(undefined), 'prod');
  assert.equal(normalizeTracertEnvironment('production'), 'prod');
  assert.equal(normalizeTracertEnvironment('prod'), 'prod');
  assert.equal(normalizeTracertEnvironment('development'), 'test');
  assert.equal(normalizeTracertEnvironment('staging'), 'test');
  assert.equal(normalizeTracertEnvironment('test'), 'test');

  let fetchCalls = 0;
  const obs = createCloudObservability(
    { NODE_ENV: 'test' },
    {
      accessLogs: false,
      logSink: () => {},
      tracertFetch: async () => {
        fetchCalls++;
        return new Response('{}', { status: 200 });
      },
    },
  );
  assert.equal(obs.tracertEnabled, false);
  obs.lens.track('cloud_project_created', { workspace_id: 'ws_1' });
  await obs.shutdown(1000);
  assert.equal(fetchCalls, 0);

  // Invalid explicit scope_id fails Tracert closed with exactly ONE warning (no unscoped fallback).
  const scopeLogs: StructuredLogEntry[] = [];
  const badScopeObs = createCloudObservability(
    {
      TRACERT_SPMA: 'od_cloud',
      TRACERT_SCOPE_ID: 'bad scope id with spaces!',
    },
    { accessLogs: false, logSink: entry => scopeLogs.push(entry) },
  );
  assert.equal(badScopeObs.tracertEnabled, false);
  const scopeWarnings = scopeLogs.filter(e => e.message === 'observability_config_warning');
  assert.equal(scopeWarnings.length, 1);
  assert.equal(scopeWarnings[0]!.reason, 'invalid_scope_id');
  await badScopeObs.shutdown(1000);

  // Invalid endpoint warns safely without leaking raw value.
  const logs: StructuredLogEntry[] = [];
  const badObs = createCloudObservability(
    {
      TRACERT_SPMA: 'od_cloud',
      TRACERT_ENDPOINT: 'ftp://secret-host.internal/events',
    },
    { accessLogs: false, logSink: entry => logs.push(entry) },
  );
  assert.equal(badObs.tracertEnabled, false);
  assert.equal(
    logs.some(entry => entry.message === 'observability_config_warning' && entry.reason === 'invalid_tracert_endpoint'),
    true,
  );
  assert.doesNotMatch(JSON.stringify(logs), /secret-host/);
  await badObs.shutdown(1000);
});

test('TracertNode adapter aligns scopeId, sanitizes wire edge cases, handles empty-env fallback, and fails flush on 500', async () => {
  interface CapturedTracertBatch {
    url: string;
    auth: string | null;
    body: {
      schema_version: number;
      spmA: string;
      scope_id?: string;
      batch: Array<{
        type: 'capture' | 'identify';
        id: string;
        event?: string;
        identity: { user_id: string | null; anonymous_id: string | null; session_id: string | null };
        previous_identity?: { user_id: string | null; anonymous_id: string | null; session_id: string | null };
        properties: Record<string, unknown>;
        context: { environment: string; app_version?: string; sdk: { name: string } };
      }>;
    };
  }

  const deliveries: CapturedTracertBatch[] = [];
  const dropLogs: StructuredLogEntry[] = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body ?? '{}')) as CapturedTracertBatch['body'];
    deliveries.push({ url, auth: headers.get('authorization'), body });
    return new Response(
      JSON.stringify({
        schema_version: 1,
        request_id: 'req_collector_ok',
        results: body.batch.map((item, index) => ({ index, id: item.id, status: 'accepted' })),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  // Empty TRACERT_SPMA falls back to LENS_TRACERT_SPMA; LENS_SCOPE_ID takes uniform precedence over TRACERT_SCOPE_ID.
  const obs = createCloudObservability(
    {
      LENS_ENVIRONMENT: 'staging',
      LENS_RELEASE: '0.2.0-cloud',
      TRACERT_SPMA: '',
      LENS_TRACERT_SPMA: 'od_cloud_api',
      TRACERT_ENDPOINT: 'https://tracert.internal/t/events',
      TRACERT_WRITE_KEY: 'tracert-write-secret-key',
      LENS_SCOPE_ID: 'shared_scope_a',
      TRACERT_SCOPE_ID: 'ignored_scope_b',
    },
    {
      accessLogs: false,
      logSink: entry => dropLogs.push(entry),
      tracertFetch: mockFetch,
      tracertFlushIntervalMs: 60_000,
    },
  );
  assert.equal(obs.tracertEnabled, true);

  obs.lens.withContext(
    {
      traceId: '11111111111111111111111111111111',
      spanId: '2222222222222222',
      requestId: 'req_tracert_1',
      sessionId: 'sess_browser_42',
      anonymousId: 'anon_browser_42',
    },
    () => {
      obs.lens.identify('user_42', { plan: 'team', api_key: 'should-redact' });
      obs.lens.track(
        'cloud_project_created\n\t',
        {
          project_id: 'proj_1',
          note: 'postgres://u:TopSecretPass@postgres:5432/db grant=amr-grant-XYZ12345',
          authorization: 'Bearer raw-secret-token',
          bad_nan: Number.NaN,
          bad_inf: Number.POSITIVE_INFINITY,
          '': 'empty-key-must-drop',
          ['k'.repeat(200)]: 'oversized-key-must-drop',
          huge_text: 'x'.repeat(5000),
          raw_buf: Buffer.from('RAW_BUF_SECRET'),
        },
        { eventVersion: 9_999_999_999 },
      );
    },
  );

  // Server-only event without browser identity must still produce a valid envelope.
  obs.lens.track('cloud_worker_tick', { ok: true });

  const shutdown = await obs.shutdown(3000);
  assert.equal(shutdown.ok, true);
  assert.equal(dropLogs.filter(e => e.message === 'tracert_event_dropped').length, 0);
  assert.equal(deliveries.length >= 1, true);
  assert.equal(deliveries[0]!.url, 'https://tracert.internal/t/events');
  assert.equal(deliveries[0]!.auth, 'Bearer tracert-write-secret-key');
  assert.equal(deliveries[0]!.body.spmA, 'od_cloud_api');
  assert.equal(deliveries[0]!.body.scope_id, 'shared_scope_a');

  const items = deliveries.flatMap(d => d.body.batch);
  const identifyItem = items.find(i => i.type === 'identify');
  assert(identifyItem, 'expected identify envelope');
  assert.equal(identifyItem.identity.user_id, 'user_42');
  assert.equal(identifyItem.identity.anonymous_id, 'anon_browser_42');
  assert.equal(identifyItem.previous_identity?.anonymous_id, 'anon_browser_42');
  assert.equal(identifyItem.previous_identity?.user_id, null);
  assert.equal(identifyItem.properties.api_key, '[redacted]');

  const projectEvent = items.find(i => i.type === 'capture' && i.event === 'cloud_project_created');
  assert(projectEvent, 'expected cloud_project_created event');
  assert.equal(projectEvent.context.environment, 'test');
  assert.equal(projectEvent.context.app_version, '0.2.0-cloud');
  assert.equal(projectEvent.context.sdk.name, 'open-design-cloud-api');
  assert.equal(projectEvent.identity.user_id, 'user_42');
  assert.equal(projectEvent.identity.session_id, 'sess_browser_42');
  assert.equal(projectEvent.properties.trace_id, '11111111111111111111111111111111');
  assert.equal(projectEvent.properties.request_id, 'req_tracert_1');
  assert.equal(projectEvent.properties.authorization, '[redacted]');
  assert.equal(projectEvent.properties.raw_buf, '[redacted binary]');
  assert.equal('bad_nan' in projectEvent.properties, false);
  assert.equal('bad_inf' in projectEvent.properties, false);
  assert.equal('' in projectEvent.properties, false);
  assert.equal((projectEvent.properties.huge_text as string).length, 4096);
  assert.doesNotMatch(JSON.stringify(projectEvent), /TopSecretPass|amr-grant-XYZ12345|raw-secret-token|RAW_BUF_SECRET/);

  const workerEvent = items.find(i => i.type === 'capture' && i.event === 'cloud_worker_tick');
  assert(workerEvent, 'expected server-only event without browser identity to be accepted');
  assert.equal(workerEvent.identity.anonymous_id, 'server');

  // Collector 500 must report `{ ok: false }` on flush and shutdown (never false-positive `{ ok: true }`).
  const failingObs = createCloudObservability(
    {
      TRACERT_SPMA: 'od_cloud_api',
      TRACERT_ENDPOINT: 'https://tracert.internal/t/events',
    },
    {
      accessLogs: false,
      logSink: () => {},
      tracertFetch: async () => new Response('down', { status: 500 }),
      tracertFlushIntervalMs: 60_000,
    },
  );
  failingObs.lens.track('will_fail_delivery', { ok: false });
  assert.equal((await failingObs.flush(150)).ok, false);
  assert.equal((await failingObs.shutdown(150)).ok, false);
});

test('Sentry NodeClient rejects invalid/legacy DSNs, scrubs Loki & Sentry equally, preserves cause, and shares concurrent shutdown', async () => {
  const beforeListeners = process.listenerCount('beforeExit');

  // Strict DSN validation: reject legacy secret password and hyphenated publicKey.
  assert.equal(parseSentryDsn('https://pubKey:LEG_SECRET@sentry.example.com/42'), undefined);
  assert.equal(parseSentryDsn('https://pub-key-123@sentry.example.com/42'), undefined);
  assert.equal(parseSentryDsn('https://pubKey@sentry.example.com/not-numeric'), undefined);
  assert.equal(parseSentryDsn('https://pubKey123@sentry.example.com/prefix/42'), 'https://pubKey123@sentry.example.com/prefix/42');

  // Disabled when SENTRY_DSN is unset.
  const disabledObs = createCloudObservability({}, { accessLogs: false, logSink: () => {} });
  assert.equal(disabledObs.sentryEnabled, false);
  await disabledObs.shutdown(1000);
  assert.equal(process.listenerCount('beforeExit'), beforeListeners);

  // Invalid DSN warns without leaking raw DSN string to logs.
  const warnLogs: StructuredLogEntry[] = [];
  const badDsnObs = createCloudObservability(
    { SENTRY_DSN: 'https://pub-key-secret@sentry.example.com/42' },
    { accessLogs: false, logSink: entry => warnLogs.push(entry) },
  );
  assert.equal(badDsnObs.sentryEnabled, false);
  assert.equal(warnLogs.some(e => e.reason === 'invalid_sentry_dsn'), true);
  assert.doesNotMatch(JSON.stringify(warnLogs), /pub-key-secret/);
  await badDsnObs.shutdown(1000);

  // Enabled with mock transport (slow enough to exercise concurrent shutdown waiting).
  const captured: ErrorEvent[] = [];
  const lokiLogs: StructuredLogEntry[] = [];
  const obs = createCloudObservability(
    {
      LENS_APP_NAME: 'open-design-cloud-api',
      LENS_ENVIRONMENT: 'staging',
      LENS_RELEASE: '0.2.0-cloud',
      LENS_SCOPE_ID: 'od_cloud',
      SENTRY_DSN: 'https://publicKey123@sentry.internal/42',
    },
    {
      accessLogs: false,
      logSink: entry => lokiLogs.push(entry),
      sentryTransport: makeMockSentryTransport(captured, 40),
    },
  );
  assert.equal(obs.sentryEnabled, true);

  const traceId = 'abcdef0123456789abcdef0123456789';
  const spanId = '1234567890abcdef';
  obs.lens.withContext(
    {
      traceId,
      spanId,
      requestId: 'req_sentry_1',
      sessionId: 'sess_sentry_1',
      userId: 'alice@example.com',
    },
    () => {
      const rootCause = Object.assign(
        new Error('connect ECONNREFUSED postgres://od:CauseDbPass@postgres:5432/od'),
        { code: 'ECONNREFUSED' },
      );
      const err = Object.assign(
        new Error(
          'db=postgres://od:p@sswordDb@postgres:5432/od ' +
            'jwe=eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..iv1.ct2.tag3 ' +
            'path=/private/capTok99 grant=amr-grant-SecretGrant9- ' +
            'aws=ASIA1234567890ABCDEF dsn=https://pubKey@sentry.internal/42 ' +
            'x-metrics-token: MY_METRICS_SECRET write_key=MY_WRITE_KEY ' +
            'email=bob@example.com home=/Users/someone/project',
          { cause: rootCause },
        ),
        { code: 'ECONNREFUSED' },
      );
      err.name = 'Err_postgres://u:NameDbSecret@postgres:5432/od';
      obs.captureError(err, {
        area: 'design_api',
        feature: 'snapshot',
        tags: {
          route: '/api/design/projects/:projectId/snapshot',
          db_tag: 'postgres://u:TagDbSecret@postgres:5432/od',
          authorization: 'Bearer must-drop-tag',
        },
        extra: {
          cookie: 'od_session=secret_cookie',
          write_key: 'EXTRA_WRITE_SECRET',
          db: 'postgres://u:ExtraDbSecret@postgres:5432/od',
          jwe: 'eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..iv2.ct3.tag4',
          priv: '/private/ExtraCapTok',
          grant: 'amr-grant-ExtraGrantSecret',
          aws: 'ASIA0987654321FEDCBA',
          detail: 'Bearer inline_secret_token phs_12345678-',
          rawBuf: Buffer.from('RAW_EXTRA_SECRET'),
        },
      });
    },
  );

  // Repeated auth boundary safeMessage errors must BOTH be delivered, scrub name/code/cause, and never leak secrets.
  const authErr1 = Object.assign(new Error('OIDC upstream returned secret_client_body_1'), {
    name: 'Auth_postgres://u:AuthNameSecret@pg/od',
    code: 'sk-secret-auth-code-12345',
  });
  const authErr2 = new Error('OIDC upstream returned secret_client_body_2');
  obs.captureError(
    authErr1,
    { area: 'auth', tags: { route: '/auth/callback' } },
    { safeMessage: 'Authentication dependency failed' },
  );
  obs.captureError(
    authErr2,
    { area: 'auth', tags: { route: '/auth/callback' } },
    { safeMessage: 'Authentication dependency failed' },
  );

  // Consent denied suppresses Sentry capture.
  obs.lens.setConsent('denied');
  obs.captureError(new Error('should-not-capture-when-denied'), { area: 'denied' });

  // Concurrent shutdown calls must BOTH await the active flush (never short-circuit in 0ms).
  const [shutdownA, shutdownB] = await Promise.all([obs.shutdown(3000), obs.shutdown(3000)]);
  assert.equal(shutdownA.ok, true);
  assert.equal(shutdownB.ok, true);
  assert.equal(process.listenerCount('beforeExit'), beforeListeners, 'Sentry close() must remove beforeExit listener');

  // Verify ZERO leakage in BOTH Loki structured logs AND Sentry envelopes.
  const secretLeakPattern =
    /CauseDbPass|p@sswordDb|sswordDb|ct2\.tag3|capTok99|SecretGrant9|ASIA1234567890ABCDEF|pubKey@sentry|MY_METRICS_SECRET|MY_WRITE_KEY|bob@example\.com|\/Users\/someone|NameDbSecret|TagDbSecret|must-drop-tag|secret_cookie|EXTRA_WRITE_SECRET|ExtraDbSecret|ct3\.tag4|ExtraCapTok|ExtraGrantSecret|ASIA0987654321FEDCBA|inline_secret_token|phs_12345678|RAW_EXTRA_SECRET|AuthNameSecret|sk-secret-auth-code|secret_client_body_/;

  assert.doesNotMatch(JSON.stringify(lokiLogs), secretLeakPattern);
  assert.equal(captured.length, 3);
  const first = captured[0]!;
  assert.equal(first.environment, 'staging');
  assert.equal(first.release, '0.2.0-cloud');
  assert.equal(first.tags?.app, 'open-design-cloud-api');
  assert.equal(first.tags?.area, 'design_api');
  assert.equal(first.tags?.feature, 'snapshot');
  assert.equal(first.tags?.error_code, 'ECONNREFUSED');
  assert.equal(first.tags?.trace_id, traceId);
  assert.equal(first.tags?.request_id, 'req_sentry_1');
  assert.equal(first.tags?.session_id, 'sess_sentry_1');
  assert.equal(first.tags?.scope_id, 'od_cloud');
  assert.equal(first.tags?.authorization, undefined);
  assert.deepEqual(first.user, { id: '[redacted email]' });
  assert.deepEqual(first.contexts?.trace, { trace_id: traceId, span_id: spanId });
  assert.equal(first.extra?.rawBuf, '[redacted binary]');
  // Root cause chain must be preserved via linkedErrorsIntegration (2 exception values: cause + outer).
  assert.equal((first.exception?.values?.length ?? 0) >= 2, true);
  assert.doesNotMatch(JSON.stringify(first), secretLeakPattern);

  const authEvents = captured.filter(e => e.tags?.area === 'auth');
  assert.equal(authEvents.length, 2, 'repeated safeMessage auth failures must not be deduplicated away');
  for (const authEvent of authEvents) {
    assert.equal(authEvent.exception?.values?.[0]?.type, 'Error');
    assert.equal(authEvent.exception?.values?.[0]?.value, 'Authentication dependency failed');
    assert.equal(authEvent.tags?.error_code, undefined);
    assert.doesNotMatch(JSON.stringify(authEvent), secretLeakPattern);
  }
});

test('readCloudAnalyticsConfig allowlists phc_ keys, rejects legacy Sentry passwords, emits warnings, and supports empty-env fallback', () => {
  assert.equal(normalizeHttpRoute('/api/analytics/config'), '/api/analytics/config');

  // Default disabled when POSTHOG_KEY is absent.
  assert.deepEqual(readCloudAnalyticsConfig({ NODE_ENV: 'production' }), {
    enabled: false,
    env: 'production',
    key: null,
    host: null,
    installationId: null,
    identityMode: 'browser',
  });

  // Personal (`phx_*`), server secret (`phs_*`), OAuth (`pha_*`/`phr_*`), and legacy Sentry password DSNs MUST be rejected.
  const warnings: string[] = [];
  for (const badKey of ['phx_personal_secret_key', 'phs_project_secret_12345', 'pha_oauth_token_12345', 'sk-arbitrary']) {
    const res = readCloudAnalyticsConfig(
      { POSTHOG_KEY: badKey, WEB_SENTRY_DSN: 'https://pubKey:LEG_SECRET@sentry.example.com/99' },
      { onConfigWarning: r => warnings.push(r) },
    );
    assert.equal(res.enabled, false);
    assert.equal(res.key, null);
    assert.equal(res.lens, undefined);
  }
  assert.equal(warnings.includes('invalid_posthog_key'), true);
  assert.equal(warnings.includes('invalid_web_sentry_dsn'), true);

  // Empty-string primary env vars fall back to NEXT_PUBLIC_* cleanly (common in K8s/Helm templates).
  const fallbackCfg = readCloudAnalyticsConfig({
    POSTHOG_KEY: '',
    NEXT_PUBLIC_POSTHOG_KEY: 'phc_fallback_key_1234',
    POSTHOG_HOST: '',
    NEXT_PUBLIC_POSTHOG_HOST: 'https://eu.i.posthog.com/',
  });
  assert.equal(fallbackCfg.enabled, true);
  assert.equal(fallbackCfg.key, 'phc_fallback_key_1234');
  assert.equal(fallbackCfg.host, 'https://eu.i.posthog.com');

  // Valid PostHog key + custom host + web Lens public config; server secrets MUST NOT leak.
  const cfg = readCloudAnalyticsConfig(
    {
      OD_TELEMETRY_ENV: 'staging',
      POSTHOG_KEY: 'phc_public_project_key_12345',
      POSTHOG_HOST: 'https://eu.i.posthog.com///',
      WEB_TRACERT_SPMA: 'od_cloud_web',
      WEB_TRACERT_ENDPOINT: 'https://tracert.example.com/t/events',
      WEB_SENTRY_DSN: 'https://webPublicKey@sentry.example.com/99',
      WEB_SENTRY_TRACES_SAMPLE_RATE: '0.25',
      WEB_TRACERT_SCOPE_ID: 'od_web_scope',
      TRACERT_SPMA: 'server_only_spma',
      TRACERT_WRITE_KEY: 'server_secret_write_key',
      SENTRY_DSN: 'https://serverOnlyKey@sentry.internal/42',
      METRICS_TOKEN: 'server_metrics_secret_token_32bytes',
    },
    { release: '0.2.0-cloud' },
  );
  assert.deepEqual(cfg, {
    enabled: true,
    env: 'staging',
    key: 'phc_public_project_key_12345',
    host: 'https://eu.i.posthog.com',
    installationId: null,
    identityMode: 'browser',
    lens: {
      app: 'open-design-cloud-web',
      environment: 'staging',
      release: '0.2.0-cloud',
      scopeId: 'od_web_scope',
      tracker: {
        spmA: 'od_cloud_web',
        endpoint: 'https://tracert.example.com/t/events',
      },
      monitor: {
        dsn: 'https://webPublicKey@sentry.example.com/99',
        tracesSampleRate: 0.25,
      },
    },
  });
  assert.doesNotMatch(JSON.stringify(cfg), /server_only_spma|server_secret_write_key|serverOnlyKey|server_metrics_secret/);

  // CLOUD_ANALYTICS_ENABLED=false disables PostHog + web Tracert tracker while keeping Sentry error monitoring.
  const killSwitched = readCloudAnalyticsConfig({
    CLOUD_ANALYTICS_ENABLED: 'false',
    POSTHOG_KEY: 'phc_public_project_key_12345',
    WEB_TRACERT_SPMA: 'od_cloud_web',
    WEB_SENTRY_DSN: 'https://webPublicKey@sentry.example.com/99',
  });
  assert.equal(killSwitched.enabled, false);
  assert.equal(killSwitched.key, null);
  assert.equal(killSwitched.host, null);
  assert.equal(killSwitched.lens?.tracker, undefined);
  assert.equal(killSwitched.lens?.monitor?.dsn, 'https://webPublicKey@sentry.example.com/99');

  // Explicit WEB_SENTRY_TRACES_SAMPLE_RATE=0 and WEB_SENTRY_ERROR_SAMPLE_RATE=0.1 propagate to browser monitor config.
  const sampled = readCloudAnalyticsConfig({
    WEB_SENTRY_DSN: 'https://webPublicKey@sentry.example.com/99',
    WEB_SENTRY_TRACES_SAMPLE_RATE: '0',
    WEB_SENTRY_ERROR_SAMPLE_RATE: '0.1',
  });
  assert.deepEqual(sampled.lens?.monitor, {
    dsn: 'https://webPublicKey@sentry.example.com/99',
    tracesSampleRate: 0,
    errorSampleRate: 0.1,
  });

  // Omitted WEB_SENTRY_TRACES_SAMPLE_RATE defaults to 0 so Lens never reverts to 0.1 traces.
  assert.equal(killSwitched.lens?.monitor?.tracesSampleRate, 0);

  // promoteSentryDisabledTraceparent preserves Tempo OTLP sampling for browser tracesSampleRate=0 while honoring S2S -00.
  const tid = '1234567890abcdef1234567890abcdef';
  const sid = 'fedcba0987654321';
  assert.equal(
    promoteSentryDisabledTraceparent(`00-${tid}-${sid}-00`, `${tid}-${sid}`, undefined, 1),
    `00-${tid}-${sid}-01`,
  );
  assert.equal(
    promoteSentryDisabledTraceparent(`00-${tid}-${sid}-00`, `${tid}-${sid}-0`, 'sentry-sample_rate=0', 1),
    `00-${tid}-${sid}-01`,
  );
  // Same traceId but different spanId (intermediate service -00) must stay unsampled.
  assert.equal(
    promoteSentryDisabledTraceparent(`00-${tid}-${sid}-00`, `${tid}-1111111111111111`, undefined, 1),
    undefined,
  );
  assert.equal(
    promoteSentryDisabledTraceparent(`00-${tid}-${sid}-00`, undefined, undefined, 1),
    undefined,
  );
  assert.equal(
    promoteSentryDisabledTraceparent(`00-${tid}-${sid}-00`, `${tid}-${sid}-0`, 'sentry-sample_rate=0.1', 1),
    undefined,
  );
});

test('GET /api/analytics/config serves browser config, enforces Allow: GET on 405 & preview 403, and 500s flow to Sentry', async t => {
  const captured: ErrorEvent[] = [];
  const obs = createCloudObservability(
    {
      OD_TELEMETRY_ENV: 'test',
      POSTHOG_KEY: 'phc_cloud_live_key_12345',
      POSTHOG_HOST: 'https://us.i.posthog.com',
      WEB_TRACERT_SPMA: 'od_cloud_web',
      SENTRY_DSN: 'https://serverPublicKey@sentry.internal/77',
      TRACERT_WRITE_KEY: 'must-never-leak-to-browser',
    },
    {
      accessLogs: false,
      logSink: () => {},
      sentryTransport: makeMockSentryTransport(captured),
    },
  );
  t.after(() => obs.shutdown(2000));

  const app = createApp('https://preview.example', createProbes({}), undefined, undefined, obs);
  const base = await listen(t, app);

  // GET /api/analytics/config returns 200 JSON with Cache-Control: no-store and identityMode: 'browser'.
  const res = await fetch(`${base}/api/analytics/config`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.enabled, true);
  assert.equal(body.env, 'test');
  assert.equal(body.key, 'phc_cloud_live_key_12345');
  assert.equal(body.host, 'https://us.i.posthog.com');
  assert.equal(body.installationId, null);
  assert.equal(body.identityMode, 'browser');
  assert.doesNotMatch(JSON.stringify(body), /serverPublicKey|must-never-leak-to-browser/);

  // Non-GET returns 405 with Allow: GET.
  const postRes = await fetch(`${base}/api/analytics/config`, { method: 'POST' });
  assert.equal(postRes.status, 405);
  assert.equal(postRes.headers.get('allow'), 'GET');

  // Preview origin returns 403 PREVIEW_ORIGIN_ISOLATED.
  const previewStatus = await new Promise<number>((resolve, reject) => {
    const req = httpRequest(
      `${base}/api/analytics/config`,
      { headers: { host: 'preview.example' } },
      previewRes => {
        previewRes.resume();
        previewRes.once('end', () => resolve(previewRes.statusCode ?? 0));
      },
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(previewStatus, 403);

  // Unhandled 500 inside instrumented server flows to Sentry with correlated trace_id and scrubbed secrets.
  const crashServer = createServer((req, res) => {
    obs.instrument(req, res, async () => {
      throw new Error('boom postgres://od:LeakMeNot@postgres:5432/od');
    });
  });
  const crashBase = await listen(t, crashServer);
  const incomingTraceId = '99999999999999999999999999999999';
  const crashRes = await fetch(`${crashBase}/api/design/templates`, {
    headers: {
      traceparent: `00-${incomingTraceId}-1122334455667788-01`,
      'x-request-id': 'req_crash_500',
    },
  });
  assert.equal(crashRes.status, 500);

  await obs.flush(2000);
  assert.equal(captured.length, 1);
  assert.equal(captured[0]!.tags?.area, 'http');
  assert.equal(captured[0]!.tags?.route, '/api/design/templates');
  assert.equal(captured[0]!.tags?.trace_id, incomingTraceId);
  assert.equal(captured[0]!.tags?.request_id, 'req_crash_500');
  assert.equal(captured[0]!.contexts?.trace?.trace_id, incomingTraceId);
  assert.doesNotMatch(JSON.stringify(captured[0]), /LeakMeNot/);
});
