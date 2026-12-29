import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { InMemoryAuthCache, InMemoryAuthStore } from '../../src/auth/index.ts';
import type { Database } from '../../src/db/client.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import { createApiApp, type ApiEventBusPort, type ApiQueuesPort } from '../../src/entrypoints/api.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { InMemoryMcpSessionStore } from '../../src/mcp/http-transport.ts';
import { classifyAuthLoginFailure, isSyntheticTraffic, metricsRegistry, recordAuthLoginAttempt,
  recordHttpRequest, recordSuperAgentTurn, renderPrometheusMetrics, resetMetricsForTests } from '../../src/observability/metrics.ts';
const apiRoute = (...segments: string[]) => ['', 'api', ...segments].join('/');
async function metricVal(name: string, labels: Record<string, string>): Promise<number | undefined> {
  return (await metricsRegistry.getMetricsAsJSON()).find((f) => f.name === name)?.values
    .find((entry) => Object.entries(labels).every(([k, v]) => entry.labels[k] === v))?.value;
}
describe('OPEND-8248 observability noise reduction and cardinality bounds', () => {
  const tempDirs: string[] = [];
  beforeEach(() => resetMetricsForTests());
  after(async () => { await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true }))); });
  it('detects synthetic markers (incl. duplicate query params) and enforces patrol trust in production', () => {
    const livePath = apiRoute('health', 'live'), token = 'synth-probe-token-0123456789abcdef';
    assert.equal(isSyntheticTraffic({ url: `${livePath}?is_synthetic=0&is_synthetic=1#top`, allowUntrustedMarkers: true }), true);
    assert.equal(isSyntheticTraffic({ headers: new Headers({ 'x-od-synthetic': 'true' }), allowUntrustedMarkers: true }), true);
    assert.equal(isSyntheticTraffic({ headers: new Headers({ cookie: 'a=1; od_synthetic=1; b=2' }), allowUntrustedMarkers: true }), true);
    assert.equal(isSyntheticTraffic({ url: `${livePath}?is_synthetic=0`, allowUntrustedMarkers: true }), false);
    assert.equal(isSyntheticTraffic({ url: `${livePath}?is_synthetic=1`, headers: new Headers({ 'x-forwarded-for': '203.0.113.10' }), remoteAddress: '127.0.0.1', authToken: token }), false);
    assert.equal(isSyntheticTraffic({ url: `${livePath}?is_synthetic=1`, headers: new Headers({ 'x-forwarded-for': '203.0.113.10', 'x-od-synthetic-token': token }), remoteAddress: '127.0.0.1', authToken: token }), true);
  });
  it('excludes synthetic traffic from HTTP metrics, keeps histogram bounded, and separates 501 from real 5xx', async () => {
    const runtimeRoot = await mkdtemp(path.join(tmpdir(), 'og-8248-synth-'));
    tempDirs.push(runtimeRoot);
    const config = parseConfig({ NODE_ENV: 'development', WORKER_ROLE: 'api', APP_PRODUCT: 'opengame', AUTH_MODE: 'dev',
      MODEL_GATEWAY_MODE: 'mock', DATABASE_URL: 'postgres://127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379', S3_ENDPOINT: 'http://127.0.0.1:9000', S3_BUCKET: 'openmotion' });
    const { app } = createApiApp({ config, db: {} as unknown as Database, storage: {} as unknown as StoragePort, queues: {} as unknown as ApiQueuesPort,
      eventBus: { publish: async () => 0, subscribe: async () => async () => {}, checkHealth: async () => true } as unknown as ApiEventBusPort,
      authStore: new InMemoryAuthStore(), authCache: new InMemoryAuthCache(), mcpSessionStore: new InMemoryMcpSessionStore(),
      runtimeRoot, disableWelcomeBootstrap: true });
    const livePath = apiRoute('health', 'live');
    assert.equal((await app.request(`http://127.0.0.1:4173${livePath}`)).status, 200);
    assert.equal((await app.request(`http://127.0.0.1:4173${livePath}?is_synthetic=1`)).status, 200);
    assert.equal((await app.request(`http://127.0.0.1:4173${livePath}`, { headers: { cookie: 'od_synthetic=1' } })).status, 200);
    assert.equal(await metricVal('opengame_http_requests_total', { method: 'GET', route: livePath, status: '200' }), 1);
    const deferredRoute = apiRoute('brand-kit', 'import');
    recordHttpRequest({ method: 'POST', route: deferredRoute, status: 501, durationSeconds: 0.02 });
    recordHttpRequest({ method: 'POST', route: '/mcp', status: 503, durationSeconds: 0.05 });
    const duration = (await metricsRegistry.getMetricsAsJSON()).find((f) => f.name === 'opengame_http_request_duration_seconds');
    assert.ok(duration?.values.every((s) => Object.keys(s.labels).every((k) => ['method', 'route', 'status', 'le'].includes(k))));
    assert.equal(await metricVal('opengame_http_requests_total', { method: 'POST', route: deferredRoute, status: '501' }), 1);
    assert.equal(await metricVal('opengame_http_requests_total', { method: 'POST', route: '/mcp', status: '503' }), 1);
  });
  it('separates login policy/user/system failures (incl. OIDC stages) on route-less counter and skips synthetic traffic', async () => {
    const cases = [['TURNSTILE_FAILED', 403, 'policy', 'turnstile_failed'], ['ORIGIN_NOT_ALLOWED', 403, 'policy', 'origin_not_allowed'],
      ['INVALID_EMAIL_OR_PASSWORD', 401, 'user', 'invalid_email_or_password'], ['id_token_failed', 401, 'system', 'id_token_failed'],
      ['authorization_failed', 401, 'system', 'authorization_failed'], ['exchange_failed', 401, 'system', 'exchange_failed']] as const;
    for (const [code, status, category, normalized] of cases) assert.deepEqual(classifyAuthLoginFailure(code, status), { category, code: normalized });
    recordAuthLoginAttempt({ flow: 'embedded', outcome: 'ok' });
    recordAuthLoginAttempt({ flow: 'embedded', outcome: 'error', failureCode: 'TURNSTILE_FAILED', httpStatus: 403 });
    recordAuthLoginAttempt({ flow: 'one_tap', outcome: 'error', failureCode: 'CHALLENGE_INVALID', httpStatus: 400 });
    recordAuthLoginAttempt({ flow: 'oidc', outcome: 'error', failureCode: 'id_token_failed', httpStatus: 401 });
    recordAuthLoginAttempt({ flow: 'oidc', outcome: 'error', failureCode: 'AUTH_UNAVAILABLE', httpStatus: 503, synthetic: true });
    assert.equal(await metricVal('opengame_auth_login_attempts_total', { flow: 'embedded', outcome: 'ok', failure_category: 'none', failure_code: 'none' }), 1);
    assert.equal(await metricVal('opengame_auth_login_attempts_total', { flow: 'embedded', outcome: 'error', failure_category: 'policy', failure_code: 'turnstile_failed' }), 1);
    assert.equal(await metricVal('opengame_auth_login_attempts_total', { flow: 'one_tap', outcome: 'error', failure_category: 'policy', failure_code: 'challenge_invalid' }), 1);
    assert.equal(await metricVal('opengame_auth_login_attempts_total', { flow: 'oidc', outcome: 'error', failure_category: 'system', failure_code: 'id_token_failed' }), 1);
    recordSuperAgentTurn('game', 'INSUFFICIENT_BALANCE');
    const text = await renderPrometheusMetrics();
    assert.ok(text.includes('opengame_super_agent_turns_total{studio="game",outcome="failed",reason="insufficient_balance"} 1'));
    assert.ok(!text.includes('opengame_auth_login_attempts_total{route='));
  });
});
