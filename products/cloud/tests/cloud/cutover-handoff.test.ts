import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import {
  buildCompletedCutoverStatus,
  respondCompletedCutoverStatus,
} from '../../src/infra/cutover.ts';
import {
  CUTOVER_GENERATION_HEADER,
  CUTOVER_PHASE_HEADER,
} from '../../shared/cutover-status.ts';

test('opengame cutover-status always returns completed + opengame-cloud with no-store', async () => {
  const app = new Hono();
  app.get('/api/cutover-status', (c) =>
    respondCompletedCutoverStatus(c, 'https://apps.open-design.ai'),
  );

  const res = await app.request('/api/cutover-status');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'no-store, no-cache, must-revalidate');
  assert.equal(res.headers.get(CUTOVER_PHASE_HEADER), 'completed');
  assert.equal(res.headers.get(CUTOVER_GENERATION_HEADER), 'opengame-cloud');

  const body = (await res.json()) as Record<string, unknown>;
  assert.deepEqual(body, buildCompletedCutoverStatus('https://apps.open-design.ai'));
  assert.equal(body.phase, 'completed');
  assert.equal(body.generation, 'opengame-cloud');
  assert.equal(body.targetUrl, 'https://apps.open-design.ai');
});
