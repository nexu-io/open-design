import { publicFailureCode } from '../../../../../../packages/opentv-contracts/text-sanitize.ts';
import { adaptErrorCode, parseMediaFailure } from '../../adapt-errors.ts';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { Pool } from 'pg';
import type { JobStatus } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import { getActiveTraceCarrier, type OpenTvTraceCarrier } from '../../metrics.ts';
import { redis } from '../../runtime.ts';
import { digest } from '../../auth/amr.ts';
import type { MediaJob } from '../media/jobs.ts';
import { transaction, type Plan } from './plan.ts';

export interface Ticket {
  workspaceId: string;
  jobId: string;
  _trace?: OpenTvTraceCarrier;
}

export interface StoredPlan extends Plan {
  _trace?: OpenTvTraceCarrier;
}

export const queueName = 'tv-worker-gen';
export const channel = (ws: string) => 'tv:events:ws:' + ws + ':';
const planKey = (ws: string, run: string) => 'tv:gen:plan:' + ws + ':' + run;
const slots = (ws: string) => 'tv:video-slots:' + ws;
const modalitySlots = (ws: string, modality: string) => 'tv:gen:slots:' + ws + ':' + modality;
const slotOwner = (ws: string, job: string) => 'tv:gen:owner:' + ws + ':' + job;
const concurrencyPaceKey = (ws: string, modality: string) => 'tv:gen:pace:' + ws + ':' + modality;
const ticketKey = (ws: string, id: string) => digest(JSON.stringify([ws, id]));

const KNOWN_SLOT_MODALITIES = ['video', 'image', 'audio', 'text', 'editor'] as const;
export const CONCURRENCY_PACE_TTL_MS = 180_000;
export const CONCURRENCY_SLOT_WAIT_MIN_MS = 2_500;
export const CONCURRENCY_SLOT_WAIT_JITTER_MS = 2_000;
export const CONCURRENCY_COOLDOWN_JITTER_MS = 1_500;
export const MAX_CONCURRENCY_PACE_DELAY_MS = 300_000;

export type SlotAcquisitionResult =
  | { acquired: true }
  | { acquired: false; retryAfterMs: number; reason: 'workspace_limit' | 'concurrency_cooldown' | 'concurrency_cap' };

export interface ReleaseSlotOptions {
  readonly modality?: string;
  readonly clearCooldown?: boolean;
  readonly owner?: string;
}

function normalizeSlotModality(modality?: string): string {
  const normalized = modality?.trim().toLowerCase();
  if (normalized && (KNOWN_SLOT_MODALITIES as readonly string[]).includes(normalized)) {
    return normalized;
  }
  return 'video';
}

// A dispatch must pass admission. A poll may recover an expired slot for a paid
// task. A heartbeat may only extend a live slot belonging to the same order.
const SLOT_LUA = `
local t = redis.call('TIME')
local nowSec = tonumber(t[1])
local nowMs = nowSec * 1000 + math.floor(tonumber(t[2]) / 1000)
local mode = ARGV[3]
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', nowSec)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', nowSec)
local active = redis.call('ZSCORE', KEYS[1], ARGV[1])
local owner = redis.call('GET', KEYS[4])
if mode == 'renew' then
  if not active or owner ~= ARGV[4] or not redis.call('ZSCORE', KEYS[2], ARGV[1]) then
    return {0, 3, 0}
  end
elseif mode == 'acquire' then
  if active then return {0, 3, 0} end
  local cooldownUntil = tonumber(redis.call('HGET', KEYS[3], 'cooldown_until') or '0')
  if cooldownUntil > nowMs then
    return {0, 1, cooldownUntil - nowMs}
  end
  local cap = tonumber(redis.call('HGET', KEYS[3], 'cap') or '0')
  if cap > 0 and redis.call('ZCARD', KEYS[2]) >= cap then
    return {0, 2, 0}
  end
elseif active and owner and owner ~= ARGV[4] then
  return {0, 3, 0}
end
if not active and redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then
  return {0, 3, 0}
end
redis.call('ZADD', KEYS[1], nowSec + 65, ARGV[1])
redis.call('EXPIRE', KEYS[1], 90)
redis.call('ZADD', KEYS[2], nowSec + 65, ARGV[1])
redis.call('EXPIRE', KEYS[2], 90)
redis.call('SET', KEYS[4], ARGV[4], 'EX', 65)
local ttl = redis.call('PTTL', KEYS[3])
if ttl >= 0 and ttl < tonumber(ARGV[5]) then
  redis.call('PEXPIRE', KEYS[3], ARGV[5])
end
return {1, 0, 0}`;

const PACE_CONCURRENCY_LIMIT_LUA = `
if redis.call('GET', KEYS[4]) ~= ARGV[4] then return {0, 0} end
redis.call('DEL', KEYS[4])
local t = redis.call('TIME')
local nowSec = tonumber(t[1])
local nowMs = nowSec * 1000 + math.floor(tonumber(t[2]) / 1000)
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('ZREM', KEYS[2], ARGV[1])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', nowSec)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', nowSec)
local activeOther = redis.call('ZCARD', KEYS[2])
local learnedCap = activeOther
if learnedCap < 1 then learnedCap = 1 end
local existingCap = tonumber(redis.call('HGET', KEYS[3], 'cap') or '0')
local nextCap = learnedCap
if existingCap > 0 and existingCap < nextCap then
  nextCap = existingCap
end
local cooldownMs = tonumber(ARGV[2]) or 8000
if cooldownMs < 1500 then cooldownMs = 1500 end
local nextCooldown = nowMs + cooldownMs
local existingCooldown = tonumber(redis.call('HGET', KEYS[3], 'cooldown_until') or '0')
if existingCooldown > nextCooldown then
  nextCooldown = existingCooldown
end
local minTtl = tonumber(ARGV[3]) or 180000
local ttl = math.max(minTtl, (nextCooldown - nowMs) + 60000)
redis.call('HSET', KEYS[3], 'cap', tostring(nextCap), 'cooldown_until', tostring(nextCooldown))
redis.call('PEXPIRE', KEYS[3], ttl)
return {nextCap, nextCooldown}`;

const RELEASE_SLOT_LUA = `
if redis.call('GET', KEYS[#KEYS]) ~= ARGV[4] then return 0 end
redis.call('DEL', KEYS[#KEYS])
local removed = redis.call('ZREM', KEYS[1], ARGV[1])
local clearCooldown = tonumber(ARGV[2]) == 1
local modKeyCount = tonumber(ARGV[3]) or 0
for i = 2, 1 + modKeyCount do
  redis.call('ZREM', KEYS[i], ARGV[1])
end
if removed == 1 and clearCooldown then
  redis.call('HDEL', KEYS[2 + modKeyCount], 'cooldown_until')
end
return removed`;

export function transport(
  env: NodeJS.ProcessEnv,
  prefix = 'bull',
  getTrace: () => OpenTvTraceCarrier | undefined = getActiveTraceCarrier,
) {
  const connection = redis(env);
  const client = new Redis(connection.url, { password: connection.password, maxRetriesPerRequest: 1 });
  const queue = new Queue<Ticket>(queueName, { prefix, connection: { ...connection, maxRetriesPerRequest: 1 } });
  let mediaQueue: Queue<MediaJob> | null = null;
  const limit = Number(env.OPENTV_VIDEO_CONCURRENCY || 4);
  function slot(mode: 'acquire' | 'reserve' | 'renew', ws: string, job: string, modality?: string, owner = job) {
    const mod = normalizeSlotModality(modality);
    return client.eval(
      SLOT_LUA, 4, slots(ws), modalitySlots(ws, mod), concurrencyPaceKey(ws, mod), slotOwner(ws, job),
      job, limit, mode, owner, CONCURRENCY_PACE_TTL_MS,
    ) as Promise<[number, number, number]>;
  }
  const currentTrace = (): OpenTvTraceCarrier | undefined => {
    const carrier = getTrace?.();
    return carrier && Object.keys(carrier).length > 0 ? carrier : undefined;
  };
  return {
    client, queue,
    async close() {
      await Promise.all([queue.close(), mediaQueue?.close()]);
      client.disconnect();
    },
    async save(ws: string, run: string, plan: StoredPlan) {
      const trace = plan._trace ?? currentTrace();
      const stored: StoredPlan = trace ? { ...plan, _trace: trace } : plan;
      await client.set(planKey(ws, run), JSON.stringify(stored), 'EX', 7 * 86400);
    },
    async load(ws: string, run: string): Promise<StoredPlan | null> {
      const raw = await client.get(planKey(ws, run));
      return raw && JSON.parse(raw);
    },
    async reserve(ws: string, job: string, modality?: string, owner?: string) {
      return (await slot('reserve', ws, job, modality, owner))[0] === 1;
    },
    async renewSlot(ws: string, job: string, modality: string, owner: string) {
      return (await slot('renew', ws, job, modality, owner))[0] === 1;
    },
    async acquireSlot(ws: string, job: string, modality?: string, owner?: string): Promise<SlotAcquisitionResult> {
      const raw = await slot('acquire', ws, job, modality, owner);
      const [acquired, reasonCode, remainingMs] = Array.isArray(raw) ? raw : [0, 3, 0];
      if (Number(acquired) === 1) return { acquired: true };
      if (Number(reasonCode) === 1) {
        const baseWait = Math.max(1_500, Number(remainingMs) || 1_500);
        const jitter = Math.floor(Math.random() * CONCURRENCY_COOLDOWN_JITTER_MS);
        return {
          acquired: false,
          reason: 'concurrency_cooldown',
          retryAfterMs: Math.min(MAX_CONCURRENCY_PACE_DELAY_MS, baseWait + jitter),
        };
      }
      if (Number(reasonCode) === 2) {
        const jitter = Math.floor(Math.random() * CONCURRENCY_SLOT_WAIT_JITTER_MS);
        return {
          acquired: false,
          reason: 'concurrency_cap',
          retryAfterMs: CONCURRENCY_SLOT_WAIT_MIN_MS + jitter,
        };
      }
      return { acquired: false, reason: 'workspace_limit', retryAfterMs: 2500 };
    },
    async paceConcurrencyLimit(ws: string, modality: string, job: string, cooldownMs: number, owner = job) {
      const mod = normalizeSlotModality(modality);
      const boundedCooldown = Math.min(MAX_CONCURRENCY_PACE_DELAY_MS, Math.max(1_500, Math.ceil(cooldownMs)));
      const raw = await client.eval(
        PACE_CONCURRENCY_LIMIT_LUA,
        4,
        slots(ws),
        modalitySlots(ws, mod),
        concurrencyPaceKey(ws, mod),
        slotOwner(ws, job),
        job,
        boundedCooldown,
        CONCURRENCY_PACE_TTL_MS,
        owner,
      ) as [number, number];
      return {
        cap: Math.max(1, Number(raw?.[0]) || 1),
        cooldownUntil: Number(raw?.[1]) || (Date.now() + boundedCooldown),
      };
    },
    async release(ws: string, job: string, options?: ReleaseSlotOptions) {
      const mod = options?.modality && normalizeSlotModality(options.modality);
      const modKeys = mod ? [modalitySlots(ws, mod)] : KNOWN_SLOT_MODALITIES.map(m => modalitySlots(ws, m));
      const keys = [slots(ws), ...modKeys];
      if (mod && options?.clearCooldown) keys.push(concurrencyPaceKey(ws, mod));
      keys.push(slotOwner(ws, job));
      return Number(await client.eval(
        RELEASE_SLOT_LUA, keys.length, ...keys, job,
        mod && options?.clearCooldown ? 1 : 0, modKeys.length, options?.owner ?? job,
      )) || 0;
    },
    async enqueue(workspaceId: string, jobId: string, delay = 0, traceOverride?: OpenTvTraceCarrier) {
      const trace = traceOverride && Object.keys(traceOverride).length > 0 ? traceOverride : currentTrace();
      const payload: Ticket = trace ? { workspaceId, jobId, _trace: trace } : { workspaceId, jobId };
      await queue.add('video', payload, {
        jobId: ticketKey(workspaceId, jobId), delay, removeOnComplete: true, removeOnFail: true,
      });
    },
    async enqueueMedia(job: MediaJob) {
      if (!mediaQueue) {
        mediaQueue = new Queue<MediaJob>('tv-worker-media', { connection: { ...connection, maxRetriesPerRequest: 1 } });
      }
      const dedupeId = 'jobId' in job && job.jobId ? job.jobId : undefined;
      await mediaQueue.add(job.kind, job, {
        ...(dedupeId ? { jobId: dedupeId } : {}),
        removeOnComplete: { age: 86400 },
        removeOnFail: 100,
      });
    },
  };
}
export type Transport = Omit<
  ReturnType<typeof transport>,
  'enqueueMedia' | 'renewSlot' | 'acquireSlot' | 'paceConcurrencyLimit' | 'reserve' | 'release'
> & {
  reserve: ReturnType<typeof transport>['reserve'];
  renewSlot?: ReturnType<typeof transport>['renewSlot'];
  release(ws: string, job: string, options?: ReleaseSlotOptions): Promise<number>;
  acquireSlot?: ReturnType<typeof transport>['acquireSlot'];
  paceConcurrencyLimit?: ReturnType<typeof transport>['paceConcurrencyLimit'];
  enqueueMedia?: (job: MediaJob) => Promise<void>;
};

export interface JobView {
  runCreatedAt?: Date;
  heartbeatAt?: Date | null;
  id: string;
  runId: string;
  projectId: string;
  canvasId: string;
  nodeId: string;
  kind?: 'stitch' | null;
  status: JobStatus;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt?: string | null;
  upstreamTaskId?: string | null;
  upstreamStatus?: string | null;
}

export const jobView = `SELECT j.job_id AS id, j.run_id AS "runId", r.project_id AS "projectId",
  r.created_at AS "runCreatedAt", r.canvas_id AS "canvasId", j.node_id AS "nodeId", j.status,
  j.error_code AS "errorCode", j.error_message AS "errorMessage"
  FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id) WHERE j.workspace_id = $1`;

export const jobDiagnosticView = `SELECT j.job_id AS id, j.run_id AS "runId", r.project_id AS "projectId",
  r.canvas_id AS "canvasId", j.node_id AS "nodeId",
  CASE
    WHEN j.node_id = '__stitch__'
      OR lo.modality = 'editor'
      OR lo.task_id LIKE 'media:%'
      OR (
        lo.status IS NULL
        AND r.project_id <> 'adapt-studio'
        AND j.node_id NOT LIKE 'adapt_%'
        AND j.node_id NOT LIKE 'sculta_%'
        AND j.node_id NOT LIKE 'interactive_%'
      )
    THEN 'stitch'
    ELSE NULL
  END AS kind,
  j.status, j.error_code AS "errorCode", j.error_message AS "errorMessage",
  j.heartbeat_at AS "heartbeatAt", r.created_at AS "createdAt", r.created_at AS "runCreatedAt",
  lo.task_id AS "upstreamTaskId",
  CASE WHEN j.status = 'failed' AND j.error_code IN ('UPSTREAM_REQUEST_STATE_UNKNOWN', 'request_state_unknown')
    THEN 'needs_reconciliation' ELSE lo.status END AS "upstreamStatus"
  FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id)
  LEFT JOIN LATERAL (
    SELECT o.task_id, o.status, o.modality FROM tv_video_orders o
    WHERE o.workspace_id = j.workspace_id AND o.job_id = j.job_id
    ORDER BY o.order_seq DESC LIMIT 1
  ) lo ON true
  WHERE j.workspace_id = $1`;

// Legacy failures can have neither field. Use the same fallback on every read and event.
export function jobResponse(job: JobView): JobView {
  if ('heartbeatAt' in job) {
    const { heartbeatAt: _internal, ...rest } = job;
    job = rest;
  }
  const inferredKind = job.kind === 'stitch' || job.nodeId === '__stitch__' || job.upstreamTaskId?.startsWith('media:')
    ? 'stitch'
    : undefined;
  let base: JobView = job;
  if (inferredKind) {
    if (job.kind !== 'stitch') base = { ...job, kind: 'stitch' };
  } else if ('kind' in job && job.kind == null) {
    const { kind: _omitted, ...rest } = job;
    base = rest;
  }
  // Diagnostics can include provider text even while an order is being reconciled.
  if (base.status !== 'failed') {
    const errorCode = base.errorCode == null ? base.errorCode : publicFailureCode(base.errorCode);
    return base.errorMessage == null && base.errorCode === errorCode ? base : { ...base, errorCode, errorMessage: null };
  }
  if (base.projectId === 'adapt-studio' && base.nodeId.startsWith('adapt_')) {
    const errorCode = adaptErrorCode(base.errorCode) ?? 'GENERATION_FAILED';
    const detail = base.nodeId === 'adapt_analyze' && base.errorMessage
      ? parseMediaFailure(errorCode + '|' + base.errorMessage).detail : undefined;
    return { ...base, errorCode, errorMessage: detail ?? null };
  }
  return { ...base, errorCode: publicFailureCode(base.errorCode), errorMessage: null };
}

function publishProgress(events: Pick<Redis, 'publish'>, ws: string, job: JobView) {
  return events.publish(channel(ws) + 'proj:' + job.projectId, JSON.stringify({
    type: 'job:progress', projectId: job.projectId, canvasId: job.canvasId, nodeId: job.nodeId,
    jobId: job.id, payload: { job: jobResponse(job) }, timestamp: new Date().toISOString(),
  }));
}

// Read the committed status and run timestamp, even if a worker beat the enqueue notification.
export async function publishJobSnapshots(db: Pool, events: Pick<Redis, 'publish'>, ws: string, ids: string[]) {
  if (!ids.length) return;
  const { rows } = await db.query<JobView>(jobView + ' AND j.job_id = ANY($2::text[])', [ws, ids]);
  await Promise.all(rows.map(job => publishProgress(events, ws, job)));
}

// A run lock serializes fan-in. Replaying this after a queue outage is safe:
// BullMQ coalesces pending tickets and only a queued -> submitting CAS can authorize a POST.
export async function advance(db: Pool, bus: Transport, ws: string, run: string, cancelId?: string) {
  const plan = await bus.load(ws, run);
  // A lost/expired snapshot must never cause a paid retry with newly edited inputs.
  // Orders already dispatched still reconcile using their durable PG receipts.
  const ready = new Set<string>();
  let runStatus: string = 'running';
  const jobs = await transaction(db, async cx => {
    await cx.query('SELECT 1 FROM tv_dag_runs WHERE workspace_id=$1 AND run_id=$2 FOR UPDATE', [ws, run]);
    const { rows } = await cx.query<JobView>(jobView + ' AND j.run_id=$2 FOR UPDATE OF j', [ws, run]);
    // Record the cancel intent and skip every dependent in the same transaction.
    // A late paid result may promote the parent to succeeded but cannot restart its children.
    const cancel = rows.find(j => j.id === cancelId);
    if (cancel && ['queued','submitting','running'].includes(cancel.status)) {
      cancel.status = cancel.status === 'queued' ? 'cancelled' : 'cancelling';
      await cx.query('UPDATE tv_jobs SET status=$3 WHERE workspace_id=$1 AND job_id=$2', [ws, cancel.id, cancel.status]);
      await cx.query(`UPDATE tv_video_orders SET status=$3,
        inspect_at=CASE WHEN inspect_at>now()+interval '30 seconds' THEN inspect_at ELSE now() END
        WHERE workspace_id=$1 AND job_id=$2 AND status IN ('queued','submitting','running')`, [ws, cancel.id, cancel.status]);
    }
    const jobsByNode = new Map<string, JobView[]>();
    for (const row of rows) {
      const list = jobsByNode.get(row.nodeId);
      if (list) list.push(row);
      else jobsByNode.set(row.nodeId, [row]);
    }
    if (!plan) {
      await cx.query(`UPDATE tv_video_orders o SET status='failed' FROM tv_jobs j
        WHERE j.workspace_id=$1 AND j.run_id=$2 AND j.status='queued' AND o.workspace_id=j.workspace_id
        AND o.job_id=j.job_id AND o.status='queued' AND o.task_id IS NULL`, [ws, run]);
      const errorCode = 'GENERATION_PLAN_MISSING';
      const errorMessage = 'The generation plan expired or is unavailable. Start a new generation.';
      await cx.query(`UPDATE tv_jobs SET status='failed', error_code=$3, error_message=$4
        WHERE workspace_id=$1 AND run_id=$2 AND status='queued'`, [ws, run, errorCode, errorMessage]);
      for (const job of rows) {
        if (job.status === 'queued') Object.assign(job, { status: 'failed', errorCode, errorMessage });
      }
    }
    const inFlightStates = new Set<JobStatus>(['queued', 'submitting', 'running', 'cancelling']);
    const parentOutcome = (parentId: string): 'ready' | 'blocked' | 'pending' => {
      const group = jobsByNode.get(parentId) ?? [];
      if (group.length === 0) return 'blocked';
      const hasInFlight = group.some((j) => inFlightStates.has(j.status));
      const hasSucceeded = group.some((j) => j.status === 'succeeded');
      const hasCancelling = group.some((j) => j.status === 'cancelling');
      if (hasCancelling && !hasSucceeded) return 'blocked';
      if (hasInFlight) return 'pending';
      return hasSucceeded ? 'ready' : 'blocked';
    };
    for (const step of plan?.steps ?? []) {
      const stepJobs = jobsByNode.get(step.nodeId) ?? [];
      const outcomes = step.parents.map(parentOutcome);
      const anyBlocked = outcomes.some((state) => state === 'blocked');
      const allReady = outcomes.every((state) => state === 'ready');
      for (const job of stepJobs) {
        if (job.status !== 'queued') continue;
        if (anyBlocked) {
          job.status = 'skipped_upstream_failed';
          await cx.query(`UPDATE tv_jobs SET status='skipped_upstream_failed' WHERE workspace_id=$1 AND job_id=$2`, [ws, job.id]);
          await cx.query(`UPDATE tv_video_orders SET status='cancelled' WHERE workspace_id=$1 AND job_id=$2 AND status='queued'`, [ws, job.id]);
        } else if (allReady) {
          ready.add(job.id);
        }
      }
    }
    const states = new Set(rows.map(j => j.status));
    const status = states.has('cancelling') ? 'cancelling'
      : (states.has('queued') || states.has('running') || states.has('submitting')) ? 'running'
      : states.has('failed') ? 'failed' : states.size === 1 && states.has('succeeded') ? 'succeeded' : 'cancelled';
    runStatus = status;
    await cx.query('UPDATE tv_dag_runs SET status=$3 WHERE workspace_id=$1 AND run_id=$2', [ws, run, status]);
    return rows;
  });
  let readyIdx = 0;
  const shouldStagger = ready.size > 2;
  const waveSize = Math.max(2, Number(process.env.OPENTV_VIDEO_CONCURRENCY || 4));
  for (const job of jobs) {
    if (ready.has(job.id)) {
      // Pace large fan-out batches (e.g. 19-30 nodes) into calm waves matching workspace concurrency
      // so upstream providers are not hit with simultaneous bursts (OPEND-8748).
      const waveIndex = Math.floor(readyIdx / waveSize);
      const inWaveIdx = readyIdx % waveSize;
      const staggerDelayMs = shouldStagger && readyIdx > 0
        ? Math.min(20_000, waveIndex * 3_500 + inWaveIdx * 450)
        : 0;
      readyIdx += 1;
      await bus.enqueue(ws, job.id, staggerDelayMs, plan?._trace);
    }
    if (job.status === 'cancelled' || job.status === 'skipped_upstream_failed') {
      await bus.queue.remove(ticketKey(ws, job.id));
    }
    await publishProgress(bus.client, ws, job);
  }
  // Emit a deterministic terminal batch wakeup event when all jobs in a run finish (OPEND-8748).
  if (jobs.length > 0 && (runStatus === 'succeeded' || runStatus === 'failed' || runStatus === 'cancelled')) {
    const first = jobs[0];
    const failedNodes = jobs
      .filter(j => j.status === 'failed')
      .map(jobResponse)
      .map(({ nodeId, id, errorCode, errorMessage }) => ({ nodeId, jobId: id, errorCode, errorMessage }));
    await bus.client.publish(channel(ws) + 'proj:' + first.projectId, JSON.stringify({
      type: 'run:completed',
      projectId: first.projectId,
      canvasId: first.canvasId,
      runId: run,
      payload: {
        runId: run,
        status: runStatus,
        counts: {
          total: jobs.length,
          succeeded: jobs.filter(j => j.status === 'succeeded').length,
          failed: failedNodes.length,
          cancelled: jobs.filter(j => j.status === 'cancelled').length,
          skipped: jobs.filter(j => j.status === 'skipped_upstream_failed').length,
        },
        ...(failedNodes.length > 0 ? { failedNodes } : {}),
      },
      timestamp: new Date().toISOString(),
    })).catch(() => {});
  }
  return jobs;
}
