import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Pool } from 'pg';
import { z } from 'zod';
import { TransientAmrError, type Amr } from '../auth/amr.ts';
import type { CloudEnv } from '../auth/session.ts';
import { classifyCloudRouteError, handleCloudRouteError } from './error-handler.ts';
import { projects } from './projects/index.ts';

function authedApp(handler: (app: Hono<CloudEnv>) => void) {
  const app = new Hono<CloudEnv>();
  const logs: Array<{ level: 'warn' | 'error'; args: unknown[] }> = [];
  app.onError((err, c) =>
    handleCloudRouteError(err, c, {
      warn: (...args) => logs.push({ level: 'warn', args }),
      error: (...args) => logs.push({ level: 'error', args }),
    }),
  );
  app.use('*', async (c, next) => {
    c.set('actor', {
      workspaceId: 'ws-1',
      appUserId: 'u-1',
      memberId: 'm-1',
      role: 'owner',
      writable: true,
    });
    await next();
  });
  handler(app);
  return { app, logs };
}

test('OPEND-8431: classifyCloudRouteError & handleCloudRouteError log structured sanitized errors and preserve 4xx/500/503 status codes', async () => {
  assert.equal(classifyCloudRouteError(new HTTPException(409, { message: 'Conflict' })).status, 409);
  assert.equal(classifyCloudRouteError(new SyntaxError('Unexpected token')).status, 400);
  const zodErr = z.string().safeParse(123);
  assert.equal(zodErr.success, false);
  if (!zodErr.success) {
    assert.equal(classifyCloudRouteError(zodErr.error).status, 400);
  }
  assert.equal(classifyCloudRouteError(new TransientAmrError('AMR 503', 503)).status, 503);
  assert.equal(classifyCloudRouteError(Object.assign(new Error('conn refused'), { code: 'ECONNREFUSED' })).status, 503);
  assert.equal(classifyCloudRouteError(new TypeError('Cannot read properties of undefined')).status, 500);

  const { app, logs } = authedApp(a => {
    a.get('/boom-500', () => {
      throw new TypeError('Null pointer with secret https://s3.example/x?X-Amz-Signature=deadbeef');
    });
    a.get('/boom-400', () => {
      throw new SyntaxError('Bad JSON');
    });
    a.get('/boom-503', () => {
      throw Object.assign(new Error('DB down'), { code: '57P01' });
    });
  });

  const r500 = await app.request('/boom-500', { headers: { 'x-request-id': 'req-123' } });
  assert.equal(r500.status, 500);
  assert.deepEqual(await r500.json(), { error: 'Internal server error', code: 'INTERNAL_ERROR' });

  const r400 = await app.request('/boom-400');
  assert.equal(r400.status, 400);
  assert.deepEqual(await r400.json(), { error: 'invalid_request', code: 'INVALID_JSON' });

  const r503 = await app.request('/boom-503');
  assert.equal(r503.status, 503);
  assert.deepEqual(await r503.json(), { error: 'Service unavailable', code: 'SERVICE_UNAVAILABLE' });

  assert.equal(logs.length, 3);
  assert.equal(logs[0].level, 'error');
  const logged500 = String(logs[0].args[1]);
  assert.match(logged500, /"requestId":"req-123"/);
  assert.match(logged500, /"workspaceId":"ws-1"/);
  assert.doesNotMatch(logged500, /deadbeef/);
  assert.equal(logs[1].level, 'warn');
});

test('OPEND-8424: POST /projects/:id/video-orders/:orderId/recover preserves worker ownership and reports the original task without changing terminal orders', async () => {
  const executedSql: string[] = [];
  let currentOrder = {
    workspaceId: 'ws-1',
    jobId: 'job-1',
    projectId: 'proj-1',
    canvasId: 'can-1',
    nodeId: 'vid-1',
    modality: 'video',
    idempotencyKey: 'idem-1',
    errorCode: null as string | null,
    taskId: null as string | null,
    orderStatus: 'submitting',
    jobStatus: 'submitting',
  };

  const fakeDb = {
    async query(sql: string, params?: unknown[]) {
      executedSql.push(sql);
      if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects p')) {
        return { rows: [{ owner_member_id: 'm-1', visibility: 'team' }], rowCount: 1 };
      }
      if (sql.includes('FROM tv_video_orders o')) {
        if (params?.[2] === 'missing') return { rows: [], rowCount: 0 };
        return { rows: [currentOrder], rowCount: 1 };
      }
      if (sql.includes('FROM tv_canvases')) {
        return { rows: [{ graph: { nodes: [], edges: [] }, nodePositions: {}, revision: '5' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
  } as unknown as Pool;

  let receiptCalled = 0;
  const fakeAmr = {
    async receipt() {
      receiptCalled += 1;
      return Response.json({ error: 'video_submission_not_found' }, { status: 404 });
    },
    async inspect() {
      return new Response(JSON.stringify({ task_id: 'amr-task-77', status: 'succeeded' }), { status: 200 });
    },
  } as unknown as Amr;

  const { app } = authedApp(a => {
    a.route('/projects', projects(fakeDb, fetch, undefined, { amr: fakeAmr }));
  });

  // 1. Unknown order -> 404
  const notFoundRes = await app.request('/projects/proj-1/video-orders/missing/recover', { method: 'POST', body: '{}' });
  assert.equal(notFoundRes.status, 404);

  currentOrder.modality = 'text';
  const chat = await app.request('/projects/proj-1/video-orders/idem-1/recover', { method: 'POST', body: '{}' });
  assert.equal(chat.status, 400);
  assert.equal(receiptCalled, 0);
  assert.ok(!executedSql.some(sql => sql.includes('UPDATE tv_video_orders')));
  currentOrder.modality = 'video';

  const recover = () => app.request('/projects/proj-1/video-orders/job-1/recover', { method: 'POST', body: '{}' });
  const submitting = await recover();
  assert.deepEqual(await submitting.json(), { status: 'pending', safeToRetry: false, waitTimedOut: 'needs_reconciliation' });
  assert.equal(receiptCalled, 0);
  assert.ok(!executedSql.some(sql => sql.includes('UPDATE')));

  currentOrder.taskId = 'amr-task-77';
  const inspected: string[] = [];
  let payload = { task_id: 'amr-task-77', status: 'running', phase: 'needs_reconciliation' };
  fakeAmr.inspect = async (_actor, id) => {
    inspected.push(id);
    return Response.json({ ...payload, content: { url: 'https://private.test' } });
  };
  const pending = await recover();
  assert.deepEqual(await pending.json(), {
    status: 'pending', safeToRetry: false, waitTimedOut: 'needs_reconciliation', upstreamTaskId: 'amr-task-77',
    upstreamStatus: 'running', upstreamPhase: 'needs_reconciliation',
  });
  assert.ok(executedSql.some(sql => sql.includes('SET inspect_at = now()')));
  assert.ok(!executedSql.some(sql => sql.includes('UPDATE tv_jobs') || sql.includes('SET task_id')));

  currentOrder = { ...currentOrder, orderStatus: 'running', jobStatus: 'running', errorCode: 'SETTLED_MEDIA_PERSIST_FAILED' };
  payload = { task_id: 'amr-task-77', status: 'succeeded', phase: 'completed' };
  assert.deepEqual(await (await recover()).json(), {
    status: 'running', recovering: true, settled: true, upstreamTaskId: 'amr-task-77',
    upstreamStatus: 'succeeded', upstreamPhase: 'completed', safeToRetry: false, waitTimedOut: false,
  });
  // Settled transfer recovery must still report recovering/settled if AMR inspection fails during an outage.
  const origInspect = fakeAmr.inspect;
  fakeAmr.inspect = async () => new Response('unavailable', { status: 503 });
  const settledOn503 = await recover();
  assert.equal(settledOn503.status, 200);
  assert.deepEqual(await settledOn503.json(), {
    status: 'running', recovering: true, settled: true, upstreamTaskId: 'amr-task-77',
    safeToRetry: false, waitTimedOut: false,
  });
  fakeAmr.inspect = async () => { throw new TypeError('fetch failed'); };
  const settledOnThrow = await recover();
  assert.equal(settledOnThrow.status, 200);
  assert.deepEqual(await settledOnThrow.json(), {
    status: 'running', recovering: true, settled: true, upstreamTaskId: 'amr-task-77',
    safeToRetry: false, waitTimedOut: false,
  });
  fakeAmr.inspect = origInspect;
  assert.ok(!executedSql.some(sql => sql.includes('UPDATE tv_jobs') || sql.includes('SET task_id')));

  currentOrder = { ...currentOrder, orderStatus: 'failed', jobStatus: 'failed', errorCode: 'UPSTREAM_REQUEST_STATE_UNKNOWN' };
  executedSql.length = 0;
  for (const [status, phase] of [['running', 'needs_reconciliation'], ['succeeded', 'completed']]) {
    payload = { task_id: 'amr-task-77', status, phase };
    const result = await recover();
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), {
      status: 'failed', upstreamTaskId: 'amr-task-77', upstreamStatus: status, upstreamPhase: phase,
      errorCode: 'UPSTREAM_REQUEST_STATE_UNKNOWN', safeToRetry: false,
      waitTimedOut: phase === 'needs_reconciliation' ? phase : false,
    });
  }
  payload.task_id = 'another-task';
  assert.equal((await recover()).status, 502);
  for (const error of [new DOMException('private transport details', 'TimeoutError'), new TypeError('fetch failed')]) {
    fakeAmr.inspect = async () => { throw error; };
    const unavailable = await recover();
    assert.equal(unavailable.status, 502);
    assert.deepEqual(await unavailable.json(), { error: 'Video task inspection failed' });
  }
  currentOrder.taskId = null;
  assert.partialDeepStrictEqual(await (await recover()).json(), {
    status: 'failed', upstreamTaskId: null, safeToRetry: false, errorCode: 'UPSTREAM_REQUEST_STATE_UNKNOWN',
  });
  currentOrder.errorCode = 'UPSTREAM_TASK_FAILED';
  assert.equal((await (await recover()).json()).status, 'failed');
  assert.deepEqual(inspected, Array(5).fill('amr-task-77'));
  assert.ok(!executedSql.some(sql => /UPDATE|INSERT|DELETE/.test(sql)));
  assert.equal(receiptCalled, 0);

  // 3. Already succeeded order -> 200 saved with canvas snapshot
  currentOrder = { ...currentOrder, orderStatus: 'succeeded', jobStatus: 'succeeded', taskId: 'amr-task-77' };
  const savedRes = await app.request('/projects/proj-1/video-orders/job-1/recover', { method: 'POST', body: '{}' });
  assert.equal(savedRes.status, 200);
  const savedJson = (await savedRes.json()) as { status: string; canvas?: { id: string } };
  assert.equal(savedJson.status, 'saved');
  assert.equal(savedJson.canvas?.id, 'can-1');
});
