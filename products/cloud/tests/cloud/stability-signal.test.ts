import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';
import { createApiApp, type ApiEventBusPort, type ApiQueuesPort } from '../../src/entrypoints/api.ts';
import { createLogger, type CreateLoggerOptions } from '../../src/infra/logger.ts';
import { parseConfig } from '../../src/infra/config.ts';
import {
  BROWSER_STABILITY_SIGNALS,
  browserStabilitySignalsTotal,
  renderPrometheusMetrics,
} from '../../src/observability/metrics.ts';

import { PRODUCT_ID } from '../../shared/product-identity.ts';

function createTestApi(runtimeRoot: string, trackingEnabled = true, stabilityLogSink?: CreateLoggerOptions['sink']) {
  return createApiApp({
    config: parseConfig({
      NODE_ENV: 'development', WORKER_ROLE: 'api', APP_PRODUCT: PRODUCT_ID, APP_DEPLOYMENT_MODE: 'cloud',
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379', S3_ENDPOINT: 'http://127.0.0.1:9000', S3_BUCKET: 'openmotion',
    }),
    db: {} as unknown as Database,
    storage: {} as unknown as StoragePort,
    queues: {} as unknown as ApiQueuesPort,
    eventBus: { publish: async () => {}, subscribe: () => () => {}, checkHealth: async () => true } as unknown as ApiEventBusPort,
    runtimeRoot, stabilityLogSink,
    logger: createLogger({ level: 'error' }),
    disableWelcomeBootstrap: true,
    trackingEnv: trackingEnabled
      ? {
          APP_TRACKING_ENABLED: '1',
          APP_TRACERT_SPM_A: '1',
          APP_TRACKING_ENV: 'test',
          APP_TRACKING_TEST_RUN_ID: '44444444-4444-4444-8444-444444444444',
        }
      : { APP_TRACKING_ENABLED: '0', APP_TRACKING_ENV: 'test' },
  });
}

async function readCounter(signal: string): Promise<number> {
  const metric = await browserStabilitySignalsTotal.get();
  return metric.values.find((v) => v.labels.signal === signal && v.labels.product === PRODUCT_ID && v.labels.surface === 'cloud')?.value ?? 0;
}

describe('POST /{cloud-api,motion-api}/tracking/stability-signal (OPEND-8239)', () => {
  it('logs only validated draft diagnostics without expanding counter labels', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'og-stability-draft-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const entries: string[] = [];
    const { app } = createTestApi(root, true, (_, line) => { entries.push(line); });
    const headers = { 'content-type': 'application/json', origin: 'https://apps.open-design.ai', 'sec-fetch-site': 'same-origin' };
    const post = (body: unknown, extra = {}) => app.request('https://apps.open-design.ai/cloud-api/tracking/stability-signal', {
      method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(body),
    });
    const context = { studio: 'motion', save_mode: 'autosave', error_code: 'SYNC_LATEST_DISCARDED',
      status_code: 409, unsaved_changes_lost: true, client_build_sha: 'abcdef1' };
    const signal = 'editor_draft_lost';
    const before = await readCounter(signal);
    for (const invalid of [
      { studio: 'name@example.org' }, { save_mode: 'private' }, { error_code: 'private' },
      { status_code: '503' }, { status_code: 600 }, { status_code: 99 }, { status_code: 400.5 },
      { unsaved_changes_lost: false }, { unsaved_changes_lost: 1 }, { client_build_sha: 'abcdef1-private' },
      { client_build_sha: ['abcdef1'] }, { client_build_sha: undefined }, { token: 'private' },
    ]) {
      assert.equal((await post({ signal, context: { ...context, ...invalid } })).status, 400);
    }
    for (const body of [{ signal, context: null }, { signal, context, extra: 'private' },
      { signal: 'auth_return_matched', context }]) {
      assert.equal((await post(body)).status, 400);
    }
    for (const extra of [{ 'x-od-synthetic': 'true' }, { dnt: '1' }, { 'sec-gpc': '1' }]) {
      assert.equal((await post({ signal, context }, extra)).status, 204);
    }
    assert.equal(await readCounter(signal), before);
    assert.equal((await post({ signal, context })).status, 204);
    assert.equal((await post({ signal, context: { ...context, studio: 'design', save_mode: 'manual',
      error_code: 'NETWORK_ERROR', status_code: null, client_build_sha: null } })).status, 204);
    assert.equal(await readCounter(signal), before + 2);
    const logs = entries.filter(line => line.includes('editor_draft_lost'));
    assert.equal(logs.length, 2);
    const { ts, level, service, role, msg, ...logged } = JSON.parse(logs[0]!);
    assert.ok(ts && level && service && role && msg);
    assert.deepEqual(logged, context);
    assert.ok(!entries.join('').includes('private'));
    assert.ok(!(await renderPrometheusMetrics()).includes('abcdef1'));
  });

  it('enforces strict 4-value allowlist, same-origin, size/type limits, and synthetic bypass', async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), 'og-stability-sig-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const { app } = createTestApi(root);
    const headers = { 'content-type': 'application/json', origin: 'https://apps.open-design.ai', 'sec-fetch-site': 'same-origin' };
    const post = (url: string, body: string, hdrs: Record<string, string> = headers) =>
      app.request(url, { method: 'POST', headers: hdrs, body });

    const initialMetrics = await renderPrometheusMetrics();
    for (const signal of BROWSER_STABILITY_SIGNALS) {
      assert.ok(initialMetrics.includes(`opengame_browser_stability_signals_total{signal="${signal}",product="${PRODUCT_ID}",surface="cloud"}`));
    }

    const beforeDrift = await readCounter('auth_return_redirect_drift');
    assert.equal((await post('https://apps.open-design.ai/cloud-api/tracking/stability-signal', JSON.stringify({ signal: 'auth_return_redirect_drift' }))).status, 204);
    assert.equal(await readCounter('auth_return_redirect_drift'), beforeDrift + 1);

    const beforeLost = await readCounter('editor_draft_lost');
    assert.equal((await post('https://apps.open-design.ai/motion-api/tracking/stability-signal', JSON.stringify({ signal: 'editor_draft_lost' }))).status, 204);
    assert.equal(await readCounter('editor_draft_lost'), beforeLost + 1);

    // Synthetic patrol, DNT, and Sec-GPC requests return 204 without incrementing counters.
    const beforeMatched = await readCounter('auth_return_matched');
    assert.equal((await post('https://apps.open-design.ai/cloud-api/tracking/stability-signal', JSON.stringify({ signal: 'auth_return_matched' }), { ...headers, 'x-od-synthetic': '1' })).status, 204);
    assert.equal((await post('https://apps.open-design.ai/cloud-api/tracking/stability-signal', JSON.stringify({ signal: 'auth_return_matched' }), { ...headers, dnt: '1' })).status, 204);
    assert.equal((await post('https://apps.open-design.ai/cloud-api/tracking/stability-signal', JSON.stringify({ signal: 'auth_return_matched' }), { ...headers, 'sec-gpc': '1' })).status, 204);
    assert.equal(await readCounter('auth_return_matched'), beforeMatched);

    // Disabled server tracking also returns 204 without incrementing counters.
    const { app: disabledApp } = createTestApi(root, false);
    const disabledRes = await disabledApp.request('https://apps.open-design.ai/cloud-api/tracking/stability-signal', {
      method: 'POST', headers, body: JSON.stringify({ signal: 'auth_return_matched' }),
    });
    assert.equal(disabledRes.status, 204);
    assert.equal(await readCounter('auth_return_matched'), beforeMatched);

    // Reject unknown signal, extra PII keys, cross-origin, non-JSON, and oversized body.
    assert.equal((await post('https://apps.open-design.ai/cloud-api/tracking/stability-signal', JSON.stringify({ signal: 'free_text' }))).status, 400);
    assert.equal((await post('https://apps.open-design.ai/cloud-api/tracking/stability-signal', JSON.stringify({ signal: 'auth_return_draft_lost', user_id: 'u-secret' }))).status, 400);
    assert.equal((await post('https://apps.open-design.ai/cloud-api/tracking/stability-signal', JSON.stringify({ signal: 'auth_return_draft_lost' }), { ...headers, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await post('https://apps.open-design.ai/cloud-api/tracking/stability-signal', 'plain', { origin: 'https://apps.open-design.ai', 'sec-fetch-site': 'same-origin', 'content-type': 'text/plain' })).status, 415);
    assert.equal((await post('https://apps.open-design.ai/cloud-api/tracking/stability-signal', JSON.stringify({ signal: 'x'.repeat(300) }))).status, 413);

    const finalMetrics = await renderPrometheusMetrics();
    assert.ok(!finalMetrics.includes('free_text') && !finalMetrics.includes('u-secret'));
  });
});
