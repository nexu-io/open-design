import { apiUrl } from '../../shared/api-paths.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import type { Redis } from 'ioredis';
import { landingEvents } from '../../src/entrypoints/landing-events.ts';
import { studioManifest } from '../../src/entrypoints/flow-capabilities.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { WindowedRateLimiter } from '../../src/infra/request-rate-limit.ts';
import { metricsRegistry } from '../../src/observability/metrics.ts';
import { createMergedSiteTestApp, createMergedSiteTestRuntime } from './merged-site-harness.ts';

const path = apiUrl('flows/terminal');
const headers = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const body = { flow_id: 'landing-prompt-to-studio', operation_ref: 'AAAAAAAA-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
  variant: 'new', reason: 'included', revision: '001', result: 'restored', reason_code: 'ok', auto_send: 'skipped' };

test('Studio accepts only bounded landing outcomes and counts each operation once', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const keys = new Set<string>();
  const lines: string[] = [];
  const logger = createLogger({ sink: (_, line) => lines.push(line) });
  const store = { set: async (key: string, value: string, expiry: string, ttl: number, nx: string) => {
    assert.deepEqual([value, expiry, ttl, nx], ['1', 'EX', 86400, 'NX']);
    if (keys.has(key)) return null;
    keys.add(key);
    return 'OK';
  } } as unknown as Redis;
  const app = landingEvents(root, new WindowedRateLimiter(), 0, store, logger);
  const post = async (changes = {}, extra = {}) => (await app.request(path, {
    method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify({ ...body, ...changes }),
  })).status;
  assert.equal(await post(), 503);
  await writeFile(root + '/studio/build/flow-capabilities.json', JSON.stringify(studioManifest('abcdef0')));
  assert.equal((await createMergedSiteTestApp(root).request(path, { method: 'POST', headers, body: JSON.stringify(body) })).status, 503);
  lines.length = 0;
  assert.equal(await post({}, { 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(await post({}, { 'content-type': 'text/plain' }), 415);
  assert.equal(await post({ text: 'x'.repeat(1200) }), 413);
  for (const change of [{ site: 'studio' }, { prompt: 'private' }, { flow_id: 'other' }, { operation_ref: 'draft' },
    { operation_ref: null }, { revision: '1'.repeat(41) }, { revision: null }, { reason: 'unknown' }, { variant: 'old' },
    { auto_send: 'yes' }, { result: 'expired' }, { result: 'failed', reason_code: 'owner_mismatch', auto_send: 'sent' },
    { result: 'failed', reason_code: 'start_timeout' }, { result: 'failed', reason_code: 'write_failed' }]) {
    assert.equal(await post(change), 400);
  }
  assert.equal(await post(), 204);
  assert.equal(await post({ operation_ref: body.operation_ref.toLowerCase(), auto_send: 'sent' }), 204);
  assert.equal(lines.length, 1);
  const { level, msg, ts, occurred_at, ...row } = JSON.parse(lines[0]);
  assert.equal(msg, 'flow_terminal');
  assert.equal(level, 'info');
  assert.ok(Date.parse(occurred_at) && Date.parse(ts));
  assert.deepEqual(row, { ...body, actual_variant: 'new', site: 'studio', release: 'abcdef0' });
  const missing = { operation_ref: null, reason: null, revision: null, variant: null, result: 'failed', reason_code: 'not_found' };
  const delivery = { 'x-flow-delivery': crypto.randomUUID() };
  assert.equal(await post(missing), 400);
  assert.equal(await post(missing, delivery), 204);
  assert.equal(await post(missing, delivery), 204);
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[1]).operation_ref, null);
  const metric = await metricsRegistry.getSingleMetric('studio_flow_terminal_total')!.get();
  assert.deepEqual(metric.values.map(v => v.value), [1, 1]);
  assert.deepEqual(Object.keys(metric.values[0].labels).sort(), ['flow_id', 'reason', 'result', 'variant']);
  const partial = { operation_ref: crypto.randomUUID(), result: 'partial', reason_code: 'attachments_skipped' };
  assert.equal(await post({ ...partial, result: 'restored' }), 400);
  assert.equal(await post({ ...partial, auto_send: 'sent' }), 400);
  assert.equal(await post({ ...partial, filename: 'private.txt' }), 400);
  assert.equal(await post(partial), 204);
  assert.equal(await post(partial), 204);
  assert.equal(lines.length, 3);
  assert.equal(JSON.parse(lines[2]).reason_code, 'attachments_skipped');
  for (let i = 0; i < 60; i++) await post();
  assert.equal(await post(), 429);
});

test('both Studio API prefixes share the same manifest and terminal deduplication key', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = studioManifest('abcdef0');
  await writeFile(root + '/studio/build/flow-capabilities.json', JSON.stringify(manifest));
  const keys: string[] = [];
  const store = { set: async (key: string) => { keys.push(key); return null; } } as unknown as Redis;
  const app = landingEvents(root, new WindowedRateLimiter(), 0, store);
  for (const prefix of ['/motion-api', '/cloud-api']) {
    assert.deepEqual(await (await app.request(prefix + '/capabilities')).json(), manifest);
    const res = await app.request(prefix + '/flows/terminal', { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal(res.status, 204);
  }
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});
