import assert from 'node:assert/strict';
import test from 'node:test';
import { resetPublicBaseCache } from '../../../shared/public-base.ts';
import { switchWorkspace } from '../web/src/api/cloud.ts';
import { pollCloudResult } from '../web/src/api/cloudJobs.ts';
import { ApiError } from '../web/src/api/job-poll.ts';
import { subscribeEvents } from '../web/src/api/sse.ts';
import { apiUrl, productMediaUrl } from '../web/src/api/transport.ts';

test('project SSE reconnects after EOF and a dropped read resumes by jobId without resubmitting', async t => {
  switchWorkspace('ws');
  t.after(() => { switchWorkspace(); resetPublicBaseCache(); });
  assert.equal(apiUrl('/generation/jobs/job'), '/api/opentv/generation/jobs/job');
  const meta = new Map([['data-origin', 'https://example.org'], ['content', '/studio'], ['data-api', '/studio'],
    ['data-auth', '/studio'], ['data-assets', '/studio']]);
  const win = new EventTarget();
  let reconnect: (() => void) | undefined;
  const streams: string[] = [];
  const globals = {
    window: Object.assign(win, { setTimeout(fn: () => void) { reconnect = fn; return 1; }, clearTimeout() { reconnect = undefined; } }),
    document: { querySelector: () => ({ getAttribute: (name: string) => meta.get(name) ?? null }) },
    EventSource: { CONNECTING: 0, OPEN: 1, CLOSED: 2 },
    fetch: async (url: string) => {
      streams.push(url);
      const event = { type: 'job:progress', payload: { job: { id: 'job', projectId: 'p', status: streams.length === 1 ? 'running' : 'succeeded' } } };
      return new Response('data: ' + JSON.stringify(event) + '\n\n', { headers: { 'content-type': 'text/event-stream' } });
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => { if (prior) Object.defineProperty(globalThis, key, prior); else Reflect.deleteProperty(globalThis, key); });
  }
  assert.equal(apiUrl('/studio/api/opentv/assets'), '/studio/api/opentv/assets');
  assert.equal(productMediaUrl('/covers/demo.jpg', '/opentv-app/'), '/studio/opentv-app/covers/demo.jpg');
  for (const path of ['/opentv-app/covers/demo.jpg', '/studio/opentv-app/covers/demo.jpg']) {
    assert.equal(productMediaUrl(path, '/opentv-app/'), '/studio/opentv-app/covers/demo.jpg');
  }
  const states: string[] = [];
  const close = subscribeEvents(event => {
    if (event.type === 'job:progress') states.push(event.payload.job.status);
  }, 'p');
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(states, ['running']);
    assert.ok(reconnect);
    reconnect();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(states, ['running', 'completed']);
    assert.deepEqual(streams, Array(2).fill('/studio/api/opentv/generation/events?projectId=p'));
    const reads: string[] = [];
    const result = await pollCloudResult(async <T>(path: string, init?: RequestInit) => {
      assert.equal(init?.method ?? 'GET', 'GET');
      reads.push(apiUrl(path));
      if (reads.length === 2) throw new TypeError('disconnected');
      if (reads.length === 3) throw new ApiError('restarting', 503);
      return (reads.length === 1 ? { status: 'running' } : { status: 'succeeded', result: 'done' }) as T;
    }, { jobId: 'job' }, new AbortController().signal, 1);
    assert.equal(result, 'done');
    assert.deepEqual(reads, Array(4).fill('/studio/api/opentv/generation/jobs/job'));
    switchWorkspace('other');
    assert.equal(reconnect, undefined);
  } finally {
    close();
  }
});

test('job reads stop on authorization errors, cancellation, terminal failure and exhausted retries', async () => {
  for (const mode of ['forbidden', 'abort', 'terminal', 'network']) {
    const controller = new AbortController();
    let attempts = 0;
    await assert.rejects(pollCloudResult(async <T>() => {
      attempts++;
      if (mode === 'abort') controller.abort();
      if (mode === 'forbidden') throw new ApiError('forbidden', 403);
      if (mode === 'terminal') return { status: 'failed', errorMessage: 'terminal' } as T;
      throw new TypeError('offline');
    }, { jobId: 'job' }, controller.signal, 1));
    assert.equal(attempts, mode === 'network' ? 4 : 1);
  }
});
