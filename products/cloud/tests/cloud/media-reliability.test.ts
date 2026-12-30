import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mediaReliability } from '../../scripts/media-reliability.ts';

const event = (id: number, outcome: string, attempt = 1) => ({
  event_name: 'generation_finished', generation_id: String(id), attempt_no: attempt, outcome,
  model_id: 'model-1', modality: 'video', failure_code: 'upstream_error', error_message: 'do not export',
});

test('target is decided from unrounded counts, never a projection or an empty window', () => {
  const stats = mediaReliability();
  assert.equal(stats.report().meetsTarget, null);
  for (let i = 0; i < 735; i++) stats.add(event(i, i < 606 ? 'success' : 'failure'));
  const result = stats.report();
  assert.equal(result.successPercent, 82.45);
  assert.equal(result.additionalSuccessesNeededAtFixedVolume, 93);
  assert.equal(result.meetsTarget, false);
  assert.equal(result.failures[0]?.count, 129);
  assert.doesNotMatch(JSON.stringify(result), /do not export/);
  const near = mediaReliability();
  for (let i = 0; i < 10019; i++) near.add(event(i, i < 9518 ? 'success' : 'failure'));
  assert.equal(near.report().successPercent, 95);
  assert.equal(near.report().meetsTarget, false);
  near.add(event(10019, 'success'));
  assert.equal(near.report().meetsTarget, true);
});

test('duplicate events, retries, cancellation, late reconciliation and conflicting terminal states', () => {
  const stats = mediaReliability();
  for (const outcome of ['lost', 'failure', 'failure', 'lost']) stats.add(event(1, outcome));
  stats.add(event(1, 'success', 2));
  stats.add(event(2, 'cancelled'));
  stats.add(event(3, 'lost'));
  stats.add({ ...event(4, 'failure'), failure_code: 'storage_failed', failure_stage: 'save' });
  stats.add({ ...event(5, 'failure'), error_code: 'request_state_unknown' });
  const result = stats.report();
  assert.deepEqual([result.total, result.success, result.failure, result.lost, result.cancelled, result.duplicates], [5, 1, 3, 1, 1, 3]);
  assert.equal(result.successPercent, 20);
  assert.equal(result.failures.length, 4);
  assert.throws(() => stats.add(event(1, 'success')), /Conflicting/);
  assert.throws(() => stats.add(event(6, 'other')), /Invalid/);
});
