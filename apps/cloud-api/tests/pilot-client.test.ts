import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPilotClient } from '../src/pilot/client.js';
import { CloudError } from '../src/contracts/errors.js';

const origin = 'https://pilot.invalid';
const token = 'amr-grant-' + 'a'.repeat(43);
const sessionId = '3e4a290e-4132-436d-b83a-e1a585330527';
const root = '/v1/sessions/' + sessionId;
const requestId = 'input/1+2 &?';
const project = { shelfProjectId: 'shelf-78', name: 'design', access: 'rw' } as const;
const models = [{ provider: 'other', id: 'other' }, { provider: 'vela', id: 'eligible', default: true }];
const usage = { input: 6, output: 3, total: 9, cost: 0.012 };
const cursor = (n: number) => sessionId + '.' + n;
const completed = { requestId, state: 'completed', finalCursor: cursor(4) };

function fixture(...responses: unknown[]) {
  const requests: Request[] = [];
  const client = createPilotClient({
    origin,
    fetcher: async (url, init) => {
      requests.push(new Request(url, init));
      const reply = responses.shift();
      if (reply instanceof Error) throw reply;
      return reply instanceof Response ? reply : Response.json(reply);
    },
  });
  return { client, requests };
}

test('Pilot uses the entitled default and forwards only the authorized Shelf binding', async () => {
  const { client, requests } = fixture({ models }, { sessionId }, { commandId: 'cmd' }, { commandId: 'stop' });
  const binding = { ...project, projectId: 'local', metadata: { injected: true } };
  assert.equal(await client.create(token, 'create-1', binding), sessionId);
  assert.equal(await client.input(token, sessionId, requestId, 'Draft'), 'cmd');
  await client.cancel(token, sessionId, 'cancel-1');
  assert.deepEqual(await Promise.all(requests.map(async r => {
    assert.equal(r.headers.get('authorization'), 'Bearer ' + token);
    assert.equal(r.redirect, 'error');
    assert.equal(r.cache, 'no-store');
    assert.ok(!r.signal.aborted);
    return [r.method, r.url, r.body ? await r.json() : null];
  })), [
    ['GET', origin + '/v1/models', null],
    ['POST', origin + '/v1/sessions', {
      requestId: 'create-1', modelProvider: 'vela', modelId: 'eligible', instructions: '', projects: [project],
    }],
    ['POST', origin + root + '/inputs', { requestId, text: 'Draft', mediaPolicy: { version: 1, mode: 'forbid' } }],
    ['POST', origin + root + '/cancel', { requestId: 'cancel-1' }],
  ]);
});

test('no mount is inferred for a new task and no substitute model is selected', async () => {
  const { client, requests } = fixture({ models }, { sessionId });
  await client.create(token, 'new');
  assert.equal(Object.hasOwn(await requests[1]!.json(), 'projects'), false);
  for (const catalog of [[], [{ provider: 'other', id: 'x' }], [...models, models[1]]]) {
    const denied = fixture({ models: catalog });
    await assert.rejects(denied.client.create(token, 'new'), CloudError);
    assert.equal(denied.requests.length, 1);
  }
});

test('status reads by input request ID, never command ID, and reports only the exact final answer across pages', async () => {
  const { client, requests } = fixture(
    { ...completed, revisions: { 'shelf-78': '12' } },
    { items: [
      { v: 1, cursor: cursor(1), type: 'assistant', text: 'prior' },
      { v: 1, cursor: cursor(2), type: 'tool', text: 'private' },
      { v: 1, cursor: cursor(3), type: 'assistant', text: 'answer', usage: { ...usage, private: true } },
    ], next: cursor(3), hasMore: true },
    { items: [
      { v: 1, cursor: cursor(4), type: 'turn.end', reason: 'completed' },
      { v: 1, cursor: cursor(5), type: 'assistant', text: 'later' },
    ], next: cursor(5), hasMore: false },
  );
  assert.deepEqual(await client.status(token, sessionId, requestId), {
    state: 'completed', text: 'answer', usage, revisions: { 'shelf-78': '12' },
  });
  assert.deepEqual(requests.map(r => [new URL(r.url).pathname, Object.fromEntries(new URL(r.url).searchParams)]), [
    [root + '/inputs', { requestId }], [root + '/history', { limit: '50' }],
    [root + '/history', { limit: '50', after: cursor(3) }],
  ]);
});

test('the answer itself may be the final cursor when no turn.end was recorded', async () => {
  const { client } = fixture(completed, { items: [
    { v: 1, cursor: cursor(4), type: 'assistant', text: 'ok' },
  ] });
  assert.deepEqual(await client.status(token, sessionId, requestId), { state: 'completed', text: 'ok' });
});

test('queued, active, cancelled and failed turns never disclose error details or earlier answers', async () => {
  for (const [state, expected] of Object.entries({ queued: 'queued', processing: 'running', cancelled: 'cancelled', failed: 'failed' })) {
    const { client, requests } = fixture({ requestId, state, reason: 'private', error: { message: token } });
    assert.deepEqual(await client.status(token, sessionId, requestId), { state: expected });
    assert.equal(requests.length, 1);
  }
});

test('discarded, unrelated and missing answers and repeated history cursors fail closed', async () => {
  const prior = { v: 1, cursor: cursor(1), type: 'assistant', text: 'prior' };
  const stuck = { items: [prior], next: cursor(1), hasMore: true };
  for (const sequence of [
    [{ ...completed, requestId: 'another' }], [{ requestId, state: 'unknown' }],
    [completed, { items: [prior, { v: 1, type: 'discarded', cursor: cursor(4) }] }],
    [completed, { items: [prior, { v: 1, type: 'user', cursor: cursor(2) },
      { v: 1, type: 'turn.end', reason: 'completed', cursor: cursor(4) }] }],
    [completed, { items: [prior], hasMore: false }], [completed, stuck, stuck],
    [completed, { items: [{ ...prior, text: token, cursor: cursor(4) }] }],
  ]) {
    await assert.rejects(fixture(...sequence).client.status(token, sessionId, requestId), { code: 'SERVICE_UNAVAILABLE' });
  }
});

test('invalid tickets, mounts and oversized input are blocked before any network request', async () => {
  const { client, requests } = fixture();
  await assert.rejects(client.create('invalid', 'create'), { code: 'UNAUTHORIZED' });
  await assert.rejects(client.create(token, 'create', { ...project, name: '../bad' }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(client.cancel(token, '../other', 'cancel'), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(client.input(token, sessionId, requestId, '字'.repeat(45000)), { code: 'PAYLOAD_TOO_LARGE' });
  assert.equal(requests.length, 0);
});

test('Pilot failures are sanitized without automatically resubmitting an uncertain input', async () => {
  for (const [reply, code] of [
    [new Error(token), 'SERVICE_UNAVAILABLE'],
    [new Response(token, { status: 401 }), 'UNAUTHORIZED'],
    [new Response(token, { status: 409 }), 'CONFLICT'],
    [new Response(token, { status: 423 }), 'PROJECT_BUSY'],
    [new Response(token, { status: 503 }), 'SERVICE_UNAVAILABLE'],
    [new Response(token), 'SERVICE_UNAVAILABLE'],
  ] as const) {
    const { client, requests } = fixture(reply);
    await assert.rejects(client.input(token, sessionId, requestId, 'hello'), error =>
      error instanceof CloudError && error.code === code && !JSON.stringify(error).includes(token));
    assert.equal(requests.length, 1);
  }
});

test('an interrupted Pilot input has unknown outcome and exposes neither request body nor ticket', async t => {
  const timeout = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => timeout.signal);
  const client = createPilotClient({
    origin,
    fetcher: async (_, init) => {
      timeout.abort(new Error(token));
      init?.signal?.throwIfAborted();
      return Response.json({ commandId: 'missing-timeout' });
    },
  });
  await assert.rejects(client.input(token, sessionId, requestId, 'private text'), error =>
    error instanceof CloudError && error.details?.outcome === 'unknown' &&
    !JSON.stringify(error).includes(token) && !JSON.stringify(error).includes('private text'));
});
