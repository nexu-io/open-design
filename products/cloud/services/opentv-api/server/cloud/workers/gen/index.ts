import { DelayedError, Worker } from 'bullmq';
import { Pool } from 'pg';
import { amr } from '../../auth/amr.ts';
import { metrics } from '../../metrics.ts';
import { redis, runtime } from '../../runtime.ts';
import { storage } from '../../storage/index.ts';
import { media } from './media.ts';
import { dispatch, inspectDue, recoverStaleEditorHandoffs } from './orders.ts';
import { advance, queueName, transport, type Ticket } from './queue.ts';

export function startWorker({ env, connectionString }: ReturnType<typeof runtime>, prefix = 'bull') {
  const db = new Pool({ connectionString });
  const monitor = metrics(env, { role: 'worker-gen' });
  const tracedFetch = monitor.createFetch({ spanNamePrefix: 'amr' });
  const api = amr(env, tracedFetch, monitor);
  const store = storage(env);
  const bus = transport(env, prefix, () => monitor.exportContext());
  const services = {
    bus,
    media: media(env, store, tracedFetch),
    withTrace: <T>(carrier: Ticket['_trace'], fn: () => Promise<T>, spanName: string) =>
      monitor.withCarrier(carrier, fn, { spanName }),
    onError: (err: unknown, feature: string) =>
      monitor.captureError(err, { area: 'worker-gen', feature, failureCode: 'service_unavailable' }),
    recordMultimodalAsyncContentPolicy: monitor.recordMultimodalAsyncContentPolicy,
    logMultimodalFailure: monitor.logMultimodalFailure,
  };
  const worker = new Worker<Ticket>(queueName, async (job, token) => {
    const delay = await monitor.withCarrier(
      job.data._trace,
      () => dispatch(db, api, services, job.data),
      { spanName: 'tv-worker-gen.dispatch' },
    );
    if (delay) {
      await job.moveToDelayed(Date.now() + delay, token);
      throw new DelayedError();
    }
  }, { prefix, connection: redis(env), concurrency: 8 });
  worker.on('error', monitor.error);
  worker.on('failed', (job, err) => {
    monitor.withCarrier(
      job?.data?._trace,
      () => monitor.captureError(err, {
        area: 'worker-gen',
        feature: job?.name ?? 'dispatch',
        failureCode: 'service_unavailable',
      }),
      { disableSpan: true },
    );
  });
  bus.queue.on('error', monitor.error);
  bus.client.on('error', monitor.error);
  db.on('error', monitor.error);

  async function reconcile() {
    await inspectDue(db, api, services);
    await recoverStaleEditorHandoffs(db);
    // Repair a crash between the PG commit and BullMQ enqueue (including fan-in).
    const { rows } = await db.query(`SELECT DISTINCT j.workspace_id,j.run_id FROM tv_jobs j
      JOIN tv_video_orders o USING (workspace_id,job_id)
      WHERE j.status='queued' AND o.status='queued' AND o.task_id IS NULL AND o.inspect_at<=now()`);
    for (const row of rows) {
      await advance(db, bus, row.workspace_id, row.run_id).catch(monitor.error);
    }
  }

  function periodic(ms: number, work: () => Promise<unknown>) {
    let pending: Promise<unknown> | undefined;
    const timer = setInterval(() => {
      pending ??= work().catch(monitor.error).finally(() => { pending = undefined; });
    }, ms);
    return () => {
      clearInterval(timer);
      return pending;
    };
  }
  const stopInspection = periodic(30000, reconcile);
  const stopPolling = periodic(2500, () => inspectDue(db, api, services, true));
  process.once('SIGTERM', async () => {
    await Promise.all([worker.close(), stopInspection(), stopPolling()]);
    store.client.destroy();
    await Promise.all([bus.close(), db.end(), monitor.close()]);
  });
}

if (import.meta.main) startWorker(runtime(process));
