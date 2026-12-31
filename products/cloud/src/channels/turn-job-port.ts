import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';

import {
  decodeCallbackMediaPayload,
  encodeCallbackMediaPayload,
} from './codecs/turn-job-media.ts';
import { logChannelStructured } from './observability.ts';
import {
  normalizeChannelMetricPlatform,
  recordChannelCallbackDelivery,
  type ChannelMetricPlatform,
  type ChannelsTurnJobMetricsSnapshot,
} from '../observability/metrics.ts';

export const DEFAULT_CALLBACK_MAX_ATTEMPTS = 5;
export const DEFAULT_CALLBACK_RETRY_BASE_MS = 1_000;
export const DEFAULT_CALLBACK_RETRY_MAX_MS = 30_000;
export const DEFAULT_JOB_LEASE_TTL_MS = 60_000;
export const DEFAULT_JOB_MAX_ATTEMPTS = 3;
export const JOB_RECORD_TTL_SEC = 3_600;
export const CALLBACK_RECEIPT_TTL_SEC = 86_400;

export function computeCallbackBackoffMs(
  attempts: number,
  baseMs = DEFAULT_CALLBACK_RETRY_BASE_MS,
  maxMs = DEFAULT_CALLBACK_RETRY_MAX_MS,
): number {
  const safeBase = Math.max(1, baseMs);
  const safeMax = Math.max(safeBase, maxMs);
  const exp = Math.max(0, attempts - 1);
  return Math.min(safeMax, safeBase * (2 ** exp));
}

export type CallbackRetryOptions = {
  maxAttempts?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  nextAttemptAt?: string;
  leaseToken?: string;
};

export type CloudTurnJob = {
  id: string;
  idempotencyKey: string;
  workspaceId: string;
  channelId: string;
  platform?: ChannelMetricPlatform;
  originSenderId?: string;
  payload: unknown;
  status: 'queued' | 'running' | 'cancelled' | 'completed' | 'failed';
  attempts?: number;
  maxAttempts?: number;
  createdAt?: string;
  startedAt?: string;
  leaseExpiresAt?: string;
  lastHeartbeatAt: string;
  result?: unknown;
  error?: string;
};

export type CallbackDelivery = {
  deliveryId: string;
  jobId: string;
  channelId: string;
  platform?: ChannelMetricPlatform;
  originSenderId?: string;
  status: 'pending' | 'delivering' | 'delivered' | 'failed';
  attempts: number;
  maxAttempts?: number;
  nextAttemptAt?: string;
  leaseToken?: string;
  leaseExpiresAt?: string;
  payload: unknown;
  updatedAt: string;
  error?: string;
  deadLetter?: boolean;
};

export type TurnJobConsumerHandle = {
  stop: () => Promise<void>;
};

export type TurnJobConsumerOptions = {
  pollIntervalMs?: number;
  maxBatchPerTick?: number;
  concurrency?: number;
  onError?: (error: unknown, job?: CloudTurnJob) => void;
};

export type CloudTurnJobPortOptions = {
  claimLockTtlMs?: number;
  jobLeaseTtlMs?: number;
  maxJobAttempts?: number;
  maxCallbackAttempts?: number;
};

function retriedFeishuApproval(payload: unknown) {
  const p = payload as { kind?: string; inboundContext?: { platform?: string } } | null;
  if ((p?.kind === 'answer_approval' || p?.kind === 'pa_answer_approval')
    && p.inboundContext?.platform === 'feishu') return { ...p, verifyPending: true };
  return undefined;
}

export interface CloudTurnJobPort {
  submit(input: {
    idempotencyKey: string;
    workspaceId: string;
    channelId: string;
    payload: unknown;
    chatId?: string;
    originSenderId?: string;
  }): Promise<CloudTurnJob>;
  heartbeat(id: string): Promise<boolean>;
  cancel(id: string): Promise<boolean>;
  cancelByChatId?(chatId: string): Promise<boolean>;
  getJobByChatId?(chatId: string): Promise<CloudTurnJob | null>;
  requeueJob?(id: string, options?: { payload?: unknown }): Promise<CloudTurnJob | null>;
  getJob?(id: string): Promise<CloudTurnJob | null>;
  claimNextJob?(): Promise<CloudTurnJob | null>;
  completeJob?(id: string, result?: unknown): Promise<CloudTurnJob | null>;
  failJob?(id: string, error: string): Promise<CloudTurnJob | null>;
  startConsumer?(
    handler: (job: CloudTurnJob) => Promise<void>,
    options?: TurnJobConsumerOptions,
  ): TurnJobConsumerHandle;
  enqueueCallback?(input: {
    deliveryId?: string;
    jobId: string;
    channelId: string;
    platform?: string;
    payload: unknown;
    originSenderId?: string;
  }): Promise<CallbackDelivery>;
  claimPendingCallbacks?(limit?: number): Promise<CallbackDelivery[]>;
  markCallbackDelivered?(deliveryId: string, leaseToken?: string): Promise<CallbackDelivery | null>;
  markCallbackFailed?(
    deliveryId: string,
    error: string,
    leaseToken?: string,
    options?: { deadLetter?: boolean },
  ): Promise<CallbackDelivery | null>;
  scheduleCallbackRetry?(
    deliveryId: string,
    error: string,
    options?: CallbackRetryOptions,
    leaseToken?: string,
  ): Promise<CallbackDelivery | null>;
  getCallback?(deliveryId: string): Promise<CallbackDelivery | null>;
  getMetricsSnapshot?(options?: {
    nowMs?: number;
    heartbeatStaleMs?: number;
  }): Promise<ChannelsTurnJobMetricsSnapshot>;
}

const DEFAULT_HEARTBEAT_STALE_MS = 45_000;
const METRICS_SAMPLE_LIMIT = 64;

function parseTimestampMs(raw: string | undefined): number | null {
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export function inferTurnJobPlatform(payload: unknown): ChannelMetricPlatform {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 'other';
  const rec = payload as {
    platform?: unknown;
    input?: {
      platform?: unknown;
      channelPlatform?: unknown;
      inboundContext?: { platform?: unknown };
    };
  };
  const candidate =
    rec.input?.inboundContext?.platform
    ?? rec.input?.channelPlatform
    ?? rec.input?.platform
    ?? rec.platform;
  return normalizeChannelMetricPlatform(typeof candidate === 'string' ? candidate : undefined);
}

export function inferCallbackPlatform(payload: unknown, explicitPlatform?: string): ChannelMetricPlatform {
  if (explicitPlatform) {
    const normalized = normalizeChannelMetricPlatform(explicitPlatform);
    if (normalized !== 'other') return normalized;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return normalizeChannelMetricPlatform(explicitPlatform);
  }
  const rec = payload as {
    platform?: unknown;
    contextMeta?: { channelPlatform?: unknown; platform?: unknown };
  };
  const candidate = rec.contextMeta?.channelPlatform ?? rec.contextMeta?.platform ?? rec.platform;
  return normalizeChannelMetricPlatform(typeof candidate === 'string' ? candidate : explicitPlatform);
}

function emptyPlatformAges(): Record<ChannelMetricPlatform, number> {
  return { feishu: 0, discord: 0, slack: 0, other: 0 };
}

function buildPollingConsumer(
  claimNextJob: () => Promise<CloudTurnJob | null>,
  handler: (job: CloudTurnJob) => Promise<void>,
  options?: TurnJobConsumerOptions,
): TurnJobConsumerHandle {
  const pollIntervalMs = Math.max(20, options?.pollIntervalMs ?? 150);
  const maxBatchPerTick = Math.max(1, options?.maxBatchPerTick ?? 10);
  const concurrency = Math.max(1, options?.concurrency ?? 4);
  let stopped = false;
  let polling = false;
  let activeTick: Promise<void> | null = null;
  const activeJobs = new Set<Promise<void>>();

  const tick = async () => {
    if (stopped || polling) return;
    polling = true;
    try {
      for (let i = 0; i < maxBatchPerTick && activeJobs.size < concurrency && !stopped; i += 1) {
        const job = await claimNextJob();
        if (!job) break;
        const run = Promise.resolve().then(() => handler(job)).catch((error) => {
          if (!stopped) options?.onError?.(error, job);
        });
        activeJobs.add(run);
        void run.finally(() => activeJobs.delete(run));
      }
    } catch (error) {
      if (!stopped) options?.onError?.(error);
    } finally {
      polling = false;
    }
  };

  const scheduleTick = () => {
    if (stopped || polling) return;
    activeTick = tick().finally(() => {
      activeTick = null;
    });
  };

  const timer = setInterval(scheduleTick, pollIntervalMs);
  if (typeof (timer as unknown as { unref?: () => void }).unref === 'function') {
    (timer as unknown as { unref: () => void }).unref();
  }
  scheduleTick();

  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      if (activeTick) {
        await activeTick.catch(() => {
          // fail-open: consumer shutdown waits best-effort for in-flight tick.
        });
      }
      await Promise.allSettled(activeJobs);
    },
  };
}

function cloneCallbackReceipt(rec: CallbackDelivery): CallbackDelivery {
  return {
    ...rec,
    payload: rec.payload === undefined ? undefined : decodeCallbackMediaPayload(rec.payload),
  };
}

export function createInMemoryCloudTurnJobPort(
  options?: CloudTurnJobPortOptions,
): CloudTurnJobPort & {
  jobs: Map<string, CloudTurnJob>;
  callbacks: Map<string, CallbackDelivery>;
  chatJobs: Map<string, string>;
} {
  const claimLockTtlMs = Math.max(10, options?.claimLockTtlMs ?? 30_000);
  const jobLeaseTtlMs = Math.max(10, options?.jobLeaseTtlMs ?? DEFAULT_JOB_LEASE_TTL_MS);
  const maxJobAttempts = Math.max(1, options?.maxJobAttempts ?? DEFAULT_JOB_MAX_ATTEMPTS);
  const maxCallbackAttempts = Math.max(1, options?.maxCallbackAttempts ?? DEFAULT_CALLBACK_MAX_ATTEMPTS);

  const jobs = new Map<string, CloudTurnJob>();
  const jobQueue: string[] = [];
  const processingLeases = new Map<string, number>();
  const chatJobs = new Map<string, string>();
  const callbacks = new Map<string, CallbackDelivery>();

  const removeFromQueue = (id: string) => {
    for (let i = jobQueue.length - 1; i >= 0; i -= 1) {
      if (jobQueue[i] === id) jobQueue.splice(i, 1);
    }
  };

  const reapExpiredJobLeases = (nowMs: number) => {
    const nowIso = new Date(nowMs).toISOString();
    for (const [jobId, expiresAtMs] of processingLeases.entries()) {
      if (expiresAtMs > nowMs) continue;
      processingLeases.delete(jobId);
      const job = jobs.get(jobId);
      if (!job || job.status !== 'running') continue;
      const attempts = job.attempts ?? 1;
      const maxAttempts = job.maxAttempts ?? maxJobAttempts;
      delete job.leaseExpiresAt;
      job.lastHeartbeatAt = nowIso;
      if (attempts >= maxAttempts) {
        job.status = 'failed';
        job.error = `Turn job lease expired after ${attempts} attempt(s)`;
      } else {
        job.status = 'queued';
        jobQueue.push(jobId);
      }
    }
  };

  const claimNextJob = async (): Promise<CloudTurnJob | null> => {
    const nowMs = Date.now();
    reapExpiredJobLeases(nowMs);
    while (jobQueue.length > 0) {
      const nextId = jobQueue.shift()!;
      const job = jobs.get(nextId);
      if (!job || job.status !== 'queued') continue;
      const leaseExpMs = nowMs + jobLeaseTtlMs;
      job.status = 'running';
      job.attempts = (job.attempts ?? 0) + 1;
      const nowIso = new Date(nowMs).toISOString();
      job.startedAt = nowIso;
      job.lastHeartbeatAt = nowIso;
      job.leaseExpiresAt = new Date(leaseExpMs).toISOString();
      processingLeases.set(job.id, leaseExpMs);
      return { ...job };
    }
    return null;
  };

  const cancelJob = async (id: string): Promise<boolean> => {
    const job = jobs.get(id);
    if (!job) return false;
    removeFromQueue(id);
    processingLeases.delete(id);
    delete job.leaseExpiresAt;
    job.status = 'cancelled';
    job.lastHeartbeatAt = new Date().toISOString();
    return true;
  };

  return {
    jobs,
    callbacks,
    chatJobs,
    async submit(input) {
      const previous = [...jobs.values()].reverse().find((job) => job.idempotencyKey === input.idempotencyKey);
      const retry = previous?.status === 'failed' || previous?.status === 'cancelled'
        ? retriedFeishuApproval(input.payload) : undefined;
      if (previous && !retry) {
        if (input.chatId) chatJobs.set(input.chatId, previous.id);
        return { ...previous };
      }
      const nowIso = new Date().toISOString();
      const job: CloudTurnJob = {
        id: randomUUID(),
        idempotencyKey: input.idempotencyKey,
        workspaceId: input.workspaceId,
        channelId: input.channelId,
        platform: inferTurnJobPlatform(input.payload),
        ...(input.originSenderId ? { originSenderId: input.originSenderId } : {}),
        payload: retry ?? input.payload,
        status: 'queued',
        attempts: 0,
        maxAttempts: maxJobAttempts,
        createdAt: nowIso,
        lastHeartbeatAt: nowIso,
      };
      jobs.set(job.id, job);
      jobQueue.push(job.id);
      if (input.chatId) {
        chatJobs.set(input.chatId, job.id);
      }
      return { ...job };
    },
    async heartbeat(id) {
      const job = jobs.get(id);
      if (!job || job.status !== 'running') return false;
      const nowMs = Date.now();
      const leaseExpMs = nowMs + jobLeaseTtlMs;
      job.lastHeartbeatAt = new Date(nowMs).toISOString();
      job.leaseExpiresAt = new Date(leaseExpMs).toISOString();
      processingLeases.set(id, leaseExpMs);
      return true;
    },
    cancel: cancelJob,
    async cancelByChatId(chatId) {
      const mappedId = chatJobs.get(chatId);
      if (mappedId) return cancelJob(mappedId);
      return cancelJob(chatId);
    },
    async getJobByChatId(chatId) {
      const mappedId = chatJobs.get(chatId);
      const targetId = mappedId ?? chatId;
      const job = jobs.get(targetId);
      return job ? { ...job } : null;
    },
    async requeueJob(id, requeueOptions) {
      const job = jobs.get(id);
      if (!job || job.status !== 'running') return null;
      processingLeases.delete(id);
      delete job.leaseExpiresAt;
      job.status = 'queued';
      job.attempts = Math.max(0, (job.attempts ?? 1) - 1);
      if (requeueOptions && 'payload' in requeueOptions && requeueOptions.payload !== undefined) {
        job.payload = requeueOptions.payload;
      }
      job.lastHeartbeatAt = new Date().toISOString();
      jobQueue.push(id);
      return { ...job };
    },
    async getJob(id) {
      const job = jobs.get(id);
      return job ? { ...job } : null;
    },
    claimNextJob,
    async completeJob(id, result) {
      const job = jobs.get(id);
      if (!job) return null;
      removeFromQueue(id);
      processingLeases.delete(id);
      delete job.leaseExpiresAt;
      if (job.status !== 'cancelled') {
        job.status = 'completed';
        if (result !== undefined) job.result = result;
      }
      job.lastHeartbeatAt = new Date().toISOString();
      return { ...job };
    },
    async failJob(id, error) {
      const job = jobs.get(id);
      if (!job) return null;
      removeFromQueue(id);
      processingLeases.delete(id);
      delete job.leaseExpiresAt;
      if (job.status !== 'cancelled') {
        job.status = 'failed';
        job.error = error;
      }
      job.lastHeartbeatAt = new Date().toISOString();
      return { ...job };
    },
    startConsumer(handler, consumerOptions) {
      return buildPollingConsumer(claimNextJob, handler, consumerOptions);
    },
    async enqueueCallback(input) {
      const deliveryId = input.deliveryId ?? randomUUID();
      const existing = callbacks.get(deliveryId);
      if (existing) {
        return cloneCallbackReceipt(existing);
      }
      const encodedPayload = JSON.parse(JSON.stringify(encodeCallbackMediaPayload(input.payload)));
      const rec: CallbackDelivery = {
        deliveryId,
        jobId: input.jobId,
        channelId: input.channelId,
        platform: inferCallbackPlatform(input.payload, input.platform),
        ...(input.originSenderId ? { originSenderId: input.originSenderId } : {}),
        status: 'pending',
        attempts: 0,
        maxAttempts: maxCallbackAttempts,
        payload: encodedPayload,
        updatedAt: new Date().toISOString(),
      };
      callbacks.set(deliveryId, rec);
      return cloneCallbackReceipt(rec);
    },
    async claimPendingCallbacks(limit = 20) {
      const claimed: CallbackDelivery[] = [];
      const now = Date.now();
      for (const rec of callbacks.values()) {
        if (claimed.length >= limit) break;
        const due = !rec.nextAttemptAt || Date.parse(rec.nextAttemptAt) <= now;
        const isPendingDue = rec.status === 'pending' && due;
        const leaseExpMs = rec.leaseExpiresAt ? Date.parse(rec.leaseExpiresAt) : Date.parse(rec.updatedAt) + claimLockTtlMs;
        const isStaleDelivering = rec.status === 'delivering' && leaseExpMs <= now;
        if (isPendingDue || isStaleDelivering) {
          const maxAttempts = Math.max(1, rec.maxAttempts ?? maxCallbackAttempts);
          if (rec.attempts >= maxAttempts) {
            rec.status = 'failed';
            rec.error = 'callback_lease_attempts_exhausted';
            rec.deadLetter = true;
            rec.payload = undefined;
            delete rec.nextAttemptAt;
            delete rec.leaseToken;
            delete rec.leaseExpiresAt;
            rec.updatedAt = new Date(now).toISOString();
            const exhaustedPlatform = rec.platform ?? inferCallbackPlatform(undefined);
            recordChannelCallbackDelivery({
              platform: exhaustedPlatform,
              outcome: 'failed',
              reason: 'max_attempts',
            });
            logChannelStructured('error', {
              component: 'worker-channels',
              event: 'channel_callback_dlq',
              platform: exhaustedPlatform,
              channel_id: rec.channelId,
              job_id: rec.jobId,
              delivery_id: rec.deliveryId,
              attempts: rec.attempts,
              error_code: 'CALLBACK_LEASE_ATTEMPTS_EXHAUSTED',
              reason: 'max_attempts',
            });
            continue;
          }
          rec.status = 'delivering';
          rec.attempts += 1;
          rec.leaseToken = randomUUID();
          rec.leaseExpiresAt = new Date(now + claimLockTtlMs).toISOString();
          delete rec.nextAttemptAt;
          rec.updatedAt = new Date(now).toISOString();
          try {
            claimed.push(cloneCallbackReceipt(rec));
          } catch (error) {
            rec.status = 'failed';
            rec.error = error instanceof Error ? error.message : String(error);
            rec.payload = undefined;
            delete rec.leaseToken;
            delete rec.leaseExpiresAt;
            rec.updatedAt = new Date().toISOString();
          }
        }
      }
      return claimed;
    },
    async markCallbackDelivered(deliveryId, leaseToken) {
      const rec = callbacks.get(deliveryId);
      if (!rec || rec.status === 'delivered' || rec.status === 'failed') return null;
      if (leaseToken !== undefined && (rec.status !== 'delivering' || rec.leaseToken !== leaseToken)) {
        return null;
      }
      rec.status = 'delivered';
      rec.payload = undefined;
      delete rec.nextAttemptAt;
      delete rec.leaseToken;
      delete rec.leaseExpiresAt;
      delete rec.error;
      rec.updatedAt = new Date().toISOString();
      return { ...rec };
    },
    async markCallbackFailed(deliveryId, error, leaseToken, failOptions) {
      const rec = callbacks.get(deliveryId);
      if (!rec || rec.status === 'delivered' || rec.status === 'failed') return null;
      if (leaseToken !== undefined && (rec.status !== 'delivering' || rec.leaseToken !== leaseToken)) {
        return null;
      }
      rec.status = 'failed';
      rec.error = error;
      rec.deadLetter = failOptions?.deadLetter ?? true;
      rec.payload = undefined;
      delete rec.nextAttemptAt;
      delete rec.leaseToken;
      delete rec.leaseExpiresAt;
      rec.updatedAt = new Date().toISOString();
      return { ...rec };
    },
    async scheduleCallbackRetry(deliveryId, error, retryOptions, leaseToken) {
      const rec = callbacks.get(deliveryId);
      if (!rec || rec.status === 'delivered' || rec.status === 'failed') return null;
      const expectedToken = leaseToken ?? retryOptions?.leaseToken;
      if (expectedToken !== undefined && (rec.status !== 'delivering' || rec.leaseToken !== expectedToken)) {
        return null;
      }
      const maxAttempts = Math.max(1, retryOptions?.maxAttempts ?? rec.maxAttempts ?? DEFAULT_CALLBACK_MAX_ATTEMPTS);
      rec.maxAttempts = maxAttempts;
      rec.error = error;
      delete rec.leaseToken;
      delete rec.leaseExpiresAt;
      rec.updatedAt = new Date().toISOString();
      if (rec.attempts >= maxAttempts) {
        rec.status = 'failed';
        rec.payload = undefined;
        delete rec.nextAttemptAt;
      } else {
        rec.status = 'pending';
        const delayMs = computeCallbackBackoffMs(
          rec.attempts,
          retryOptions?.retryBaseMs ?? DEFAULT_CALLBACK_RETRY_BASE_MS,
          retryOptions?.retryMaxMs ?? DEFAULT_CALLBACK_RETRY_MAX_MS,
        );
        rec.nextAttemptAt = retryOptions?.nextAttemptAt ?? new Date(Date.now() + delayMs).toISOString();
      }
      return cloneCallbackReceipt(rec);
    },
    async getCallback(deliveryId) {
      const rec = callbacks.get(deliveryId);
      return rec ? cloneCallbackReceipt(rec) : null;
    },
    async getMetricsSnapshot(snapshotOptions) {
      const nowMs = snapshotOptions?.nowMs ?? Date.now();
      const heartbeatStaleMs = Math.max(
        100,
        snapshotOptions?.heartbeatStaleMs ?? Math.min(DEFAULT_HEARTBEAT_STALE_MS, jobLeaseTtlMs),
      );
      let queued = 0;
      let running = 0;
      let heartbeatStaleCount = 0;
      const oldestQueued = emptyPlatformAges();
      const oldestRunning = emptyPlatformAges();
      const oldestCallbackDue = emptyPlatformAges();

      for (const job of jobs.values()) {
        const platform = job.platform ?? inferTurnJobPlatform(job.payload);
        if (job.status === 'queued') {
          queued += 1;
          const createdMs = parseTimestampMs(job.createdAt) ?? parseTimestampMs(job.lastHeartbeatAt);
          if (createdMs !== null) {
            oldestQueued[platform] = Math.max(oldestQueued[platform], Math.max(0, (nowMs - createdMs) / 1000));
          }
        } else if (job.status === 'running') {
          running += 1;
          const startedMs = parseTimestampMs(job.startedAt) ?? parseTimestampMs(job.createdAt) ?? parseTimestampMs(job.lastHeartbeatAt);
          if (startedMs !== null) {
            oldestRunning[platform] = Math.max(oldestRunning[platform], Math.max(0, (nowMs - startedMs) / 1000));
          }
          const hbMs = parseTimestampMs(job.lastHeartbeatAt);
          const leaseMs = parseTimestampMs(job.leaseExpiresAt);
          const isStaleHeartbeat = hbMs !== null && nowMs - hbMs > heartbeatStaleMs;
          const isExpiredLease = leaseMs !== null && leaseMs <= nowMs;
          if (isStaleHeartbeat || isExpiredLease) {
            heartbeatStaleCount += 1;
          }
        }
      }

      let callbacksPending = 0;
      let callbacksDlq = 0;
      for (const rec of callbacks.values()) {
        if (rec.status === 'pending' || rec.status === 'delivering') {
          callbacksPending += 1;
          const platform = rec.platform ?? inferCallbackPlatform(rec.payload);
          const dueMs = rec.status === 'pending'
            ? (parseTimestampMs(rec.nextAttemptAt) ?? parseTimestampMs(rec.updatedAt))
            : (parseTimestampMs(rec.leaseExpiresAt) ?? ((parseTimestampMs(rec.updatedAt) ?? nowMs) + claimLockTtlMs));
          if (dueMs !== null && dueMs <= nowMs) {
            oldestCallbackDue[platform] = Math.max(oldestCallbackDue[platform], Math.max(0, (nowMs - dueMs) / 1000));
          }
        } else if (rec.status === 'failed' && rec.deadLetter !== false) {
          callbacksDlq += 1;
        }
      }

      return {
        queueDepth: {
          queued,
          running,
          callbacks_pending: callbacksPending,
          callbacks_dlq: callbacksDlq,
        },
        oldestQueuedSecondsByPlatform: oldestQueued,
        oldestRunningSecondsByPlatform: oldestRunning,
        heartbeatStaleCount,
        oldestCallbackDueSecondsByPlatform: oldestCallbackDue,
      };
    },
  };
}

// Owner-bound jobs and callbacks require binding-aware consumers. Keep all indices
// (including lease recovery and delayed retries) separate from legacy workers.
export const TURN_JOB_REDIS_KEYS = {
  JOB_PREFIX: 'og:turnjob:v2:',
  JOB_IDEM_PREFIX: 'og:turnjob:v2:idem:',
  JOB_CHAT_PREFIX: 'og:turnjob:v2:chat:',
  JOB_QUEUE_KEY: 'og:turnjob:v2:queue',
  JOB_PROCESSING_KEY: 'og:turnjob:v2:processing',
  JOB_LEASES_KEY: 'og:turnjob:v2:leases',
  CB_ITEM_PREFIX: 'og:turnjob:v2:cb:item:',
  CB_DUE_KEY: 'og:turnjob:v2:cb:due',
  CB_DLQ_KEY: 'og:turnjob:v2:cb:dlq',
} as const;

const {
  JOB_PREFIX,
  JOB_IDEM_PREFIX,
  JOB_CHAT_PREFIX,
  JOB_QUEUE_KEY,
  JOB_PROCESSING_KEY,
  JOB_LEASES_KEY,
  CB_ITEM_PREFIX,
  CB_DUE_KEY,
  CB_DLQ_KEY,
} = TURN_JOB_REDIS_KEYS;

const JOB_SUBMIT_LUA = `
-- JOB_SUBMIT_LUA
local ttl = tonumber(ARGV[9])
local retried = false
local existingId = redis.call("GET", KEYS[1])
if existingId then
  local existingKey = ARGV[10] .. existingId
  if redis.call("EXISTS", existingKey) == 1 then
    local status = redis.call("HGET", existingKey, "status")
    if ARGV[12] ~= "" and (status == "failed" or status == "cancelled") then
      retried = true
    else
      if ARGV[11] == "1" then
        redis.call("SET", KEYS[4], existingId, "EX", ttl)
      end
      return {0, existingId}
    end
  end
end
redis.call("HSET", KEYS[2],
  "id", ARGV[1],
  "idempotencyKey", ARGV[2],
  "workspaceId", ARGV[3],
  "channelId", ARGV[4],
  "payload", retried and ARGV[12] or ARGV[6],
  "status", "queued",
  "attempts", "0",
  "maxAttempts", ARGV[8],
  "createdAt", ARGV[7],
  "lastHeartbeatAt", ARGV[7]
)
if ARGV[5] ~= "" then
  redis.call("HSET", KEYS[2], "originSenderId", ARGV[5])
end
redis.call("EXPIRE", KEYS[2], ttl)
redis.call("SET", KEYS[1], ARGV[1], "EX", ttl)
redis.call("RPUSH", KEYS[3], ARGV[1])
if ARGV[11] == "1" then
  redis.call("SET", KEYS[4], ARGV[1], "EX", ttl)
end
return {retried and 2 or 1, ARGV[1]}
`;

const JOB_REAP_LEASES_LUA = `
-- JOB_REAP_LEASES_LUA
local expired = redis.call("ZRANGEBYSCORE", KEYS[1], "-inf", ARGV[1], "LIMIT", 0, tonumber(ARGV[6]))
local reaped = 0
local ttl = tonumber(ARGV[5])
for _, jobId in ipairs(expired) do
  redis.call("ZREM", KEYS[1], jobId)
  redis.call("LREM", KEYS[2], 0, jobId)
  local jobKey = ARGV[3] .. jobId
  if redis.call("EXISTS", jobKey) == 1 then
    local status = redis.call("HGET", jobKey, "status")
    if status == "running" then
      local attempts = tonumber(redis.call("HGET", jobKey, "attempts") or "1")
      local maxAttempts = tonumber(redis.call("HGET", jobKey, "maxAttempts") or ARGV[4])
      redis.call("HDEL", jobKey, "leaseExpiresAt")
      redis.call("HSET", jobKey, "lastHeartbeatAt", ARGV[2])
      if attempts >= maxAttempts then
        redis.call("HSET", jobKey,
          "status", "failed",
          "error", "Turn job lease expired after " .. tostring(attempts) .. " attempt(s)"
        )
      else
        redis.call("HSET", jobKey, "status", "queued")
        redis.call("RPUSH", KEYS[3], jobId)
      end
      redis.call("EXPIRE", jobKey, ttl)
      reaped = reaped + 1
    end
  end
end
return reaped
`;

const JOB_CLAIM_LUA = `
-- JOB_CLAIM_LUA
local ttl = tonumber(ARGV[5])
local leaseScore = tonumber(ARGV[3])
while true do
  local jobId = redis.call("LPOP", KEYS[1])
  if not jobId then
    return nil
  end
  local jobKey = ARGV[1] .. jobId
  if redis.call("EXISTS", jobKey) == 1 then
    local status = redis.call("HGET", jobKey, "status")
    if status == "queued" then
      redis.call("RPUSH", KEYS[2], jobId)
      redis.call("ZADD", KEYS[3], leaseScore, jobId)
      redis.call("HINCRBY", jobKey, "attempts", 1)
      redis.call("HSET", jobKey,
        "status", "running",
        "startedAt", ARGV[2],
        "lastHeartbeatAt", ARGV[2],
        "leaseExpiresAt", ARGV[4]
      )
      redis.call("EXPIRE", jobKey, ttl)
      return redis.call("HGETALL", jobKey)
    end
  end
end
`;

const JOB_HEARTBEAT_LUA = `
-- JOB_HEARTBEAT_LUA
if redis.call("EXISTS", KEYS[1]) == 0 then
  return 0
end
local status = redis.call("HGET", KEYS[1], "status")
if status ~= "running" then
  return 0
end
redis.call("HSET", KEYS[1],
  "lastHeartbeatAt", ARGV[2],
  "leaseExpiresAt", ARGV[4]
)
redis.call("EXPIRE", KEYS[1], tonumber(ARGV[5]))
redis.call("ZADD", KEYS[2], tonumber(ARGV[3]), ARGV[1])
return 1
`;

const JOB_FINALIZE_LUA = `
-- JOB_FINALIZE_LUA
if redis.call("EXISTS", KEYS[1]) == 0 then
  return nil
end
redis.call("LREM", KEYS[2], 0, ARGV[1])
redis.call("LREM", KEYS[3], 0, ARGV[1])
redis.call("ZREM", KEYS[4], ARGV[1])
redis.call("HDEL", KEYS[1], "leaseExpiresAt")
local currentStatus = redis.call("HGET", KEYS[1], "status")
if currentStatus == "cancelled" and ARGV[2] ~= "cancelled" then
  redis.call("EXPIRE", KEYS[1], tonumber(ARGV[8]))
  return redis.call("HGETALL", KEYS[1])
end
redis.call("HSET", KEYS[1],
  "status", ARGV[2],
  "lastHeartbeatAt", ARGV[3]
)
if ARGV[4] == "1" then
  redis.call("HSET", KEYS[1], "result", ARGV[5])
end
if ARGV[6] == "1" then
  redis.call("HSET", KEYS[1], "error", ARGV[7])
end
redis.call("EXPIRE", KEYS[1], tonumber(ARGV[8]))
return redis.call("HGETALL", KEYS[1])
`;

const JOB_REQUEUE_LUA = `
-- JOB_REQUEUE_LUA
if redis.call("EXISTS", KEYS[1]) == 0 then
  return nil
end
local status = redis.call("HGET", KEYS[1], "status")
if status ~= "running" then
  return nil
end
redis.call("LREM", KEYS[3], 0, ARGV[1])
redis.call("ZREM", KEYS[4], ARGV[1])
redis.call("HDEL", KEYS[1], "leaseExpiresAt")
local attempts = tonumber(redis.call("HGET", KEYS[1], "attempts") or "1")
local nextAttempts = math.max(0, attempts - 1)
redis.call("HSET", KEYS[1],
  "status", "queued",
  "attempts", tostring(nextAttempts),
  "lastHeartbeatAt", ARGV[2]
)
if ARGV[3] == "1" then
  redis.call("HSET", KEYS[1], "payload", ARGV[4])
end
redis.call("EXPIRE", KEYS[1], tonumber(ARGV[5]))
redis.call("RPUSH", KEYS[2], ARGV[1])
return redis.call("HGETALL", KEYS[1])
`;

const CB_ENQUEUE_LUA = `
-- CB_ENQUEUE_LUA
if redis.call("EXISTS", KEYS[1]) == 1 then
  return redis.call("HGETALL", KEYS[1])
end
redis.call("HSET", KEYS[1],
  "deliveryId", ARGV[1],
  "jobId", ARGV[2],
  "channelId", ARGV[3],
  "status", "pending",
  "attempts", "0",
  "maxAttempts", ARGV[5],
  "payload", ARGV[8],
  "updatedAt", ARGV[7]
)
if ARGV[4] ~= "" then
  redis.call("HSET", KEYS[1], "originSenderId", ARGV[4])
end
if ARGV[10] and ARGV[10] ~= "" then
  redis.call("HSET", KEYS[1], "platform", ARGV[10])
end
redis.call("EXPIRE", KEYS[1], tonumber(ARGV[9]))
redis.call("ZADD", KEYS[2], tonumber(ARGV[6]), ARGV[1])
return redis.call("HGETALL", KEYS[1])
`;

const CB_CLAIM_LUA = `
-- CB_CLAIM_LUA
if redis.call("EXISTS", KEYS[1]) == 0 then
  redis.call("ZREM", KEYS[2], ARGV[1])
  return nil
end
local nowMs = tonumber(ARGV[2])
local status = redis.call("HGET", KEYS[1], "status")
if status == "delivered" or status == "failed" then
  redis.call("ZREM", KEYS[2], ARGV[1])
  return nil
end
local eligible = false
if status == "pending" then
  local nextAt = tonumber(redis.call("HGET", KEYS[1], "nextAttemptAtMs") or "0")
  eligible = nextAt <= nowMs
elseif status == "delivering" then
  local leaseExp = tonumber(redis.call("HGET", KEYS[1], "leaseExpiresAtMs") or "0")
  eligible = leaseExp <= nowMs
end
if not eligible then
  return nil
end
local attempts = tonumber(redis.call("HGET", KEYS[1], "attempts") or "0") or 0
local storedMax = tonumber(redis.call("HGET", KEYS[1], "maxAttempts") or "")
local maxAttempts = math.max(1, storedMax or tonumber(ARGV[7]) or 5)
if attempts >= maxAttempts then
  redis.call("HDEL", KEYS[1], "payload", "nextAttemptAtMs", "leaseToken", "leaseExpiresAtMs")
  redis.call("HSET", KEYS[1],
    "status", "failed",
    "error", "callback_lease_attempts_exhausted",
    "updatedAt", ARGV[3]
  )
  redis.call("EXPIRE", KEYS[1], tonumber(ARGV[6]))
  redis.call("ZREM", KEYS[2], ARGV[1])
  return redis.call("HGETALL", KEYS[1])
end
local leaseExpMs = nowMs + tonumber(ARGV[4])
redis.call("HINCRBY", KEYS[1], "attempts", 1)
redis.call("HDEL", KEYS[1], "nextAttemptAtMs")
redis.call("HSET", KEYS[1],
  "status", "delivering",
  "leaseToken", ARGV[5],
  "leaseExpiresAtMs", string.format("%.0f", leaseExpMs),
  "updatedAt", ARGV[3]
)
redis.call("EXPIRE", KEYS[1], tonumber(ARGV[6]))
redis.call("ZADD", KEYS[2], leaseExpMs, ARGV[1])
return redis.call("HGETALL", KEYS[1])
`;

const CB_COMPLETE_LUA = `
-- CB_COMPLETE_LUA
if redis.call("EXISTS", KEYS[1]) == 0 then
  redis.call("ZREM", KEYS[2], ARGV[1])
  return nil
end
local status = redis.call("HGET", KEYS[1], "status")
if status == "delivered" or status == "failed" then
  redis.call("ZREM", KEYS[2], ARGV[1])
  return nil
end
if ARGV[4] ~= "" then
  local currentToken = redis.call("HGET", KEYS[1], "leaseToken") or ""
  if status ~= "delivering" or currentToken ~= ARGV[4] then
    return nil
  end
end
redis.call("HDEL", KEYS[1], "payload", "nextAttemptAtMs", "leaseToken", "leaseExpiresAtMs", "error")
redis.call("HSET", KEYS[1],
  "status", ARGV[2],
  "updatedAt", ARGV[3]
)
if ARGV[2] == "failed" and ARGV[5] ~= "" then
  redis.call("HSET", KEYS[1], "error", ARGV[5])
end
redis.call("EXPIRE", KEYS[1], tonumber(ARGV[6]))
redis.call("ZREM", KEYS[2], ARGV[1])
return redis.call("HGETALL", KEYS[1])
`;

const CB_RETRY_LUA = `
-- CB_RETRY_LUA
if redis.call("EXISTS", KEYS[1]) == 0 then
  redis.call("ZREM", KEYS[2], ARGV[1])
  return nil
end
local status = redis.call("HGET", KEYS[1], "status")
if status == "delivered" or status == "failed" then
  redis.call("ZREM", KEYS[2], ARGV[1])
  return nil
end
if ARGV[5] ~= "" then
  local currentToken = redis.call("HGET", KEYS[1], "leaseToken") or ""
  if status ~= "delivering" or currentToken ~= ARGV[5] then
    return nil
  end
end
local attempts = tonumber(redis.call("HGET", KEYS[1], "attempts") or "0")
local storedMax = tonumber(redis.call("HGET", KEYS[1], "maxAttempts") or "5")
local maxAttempts = math.max(1, tonumber(ARGV[6]) or storedMax)
redis.call("HDEL", KEYS[1], "leaseToken", "leaseExpiresAtMs")
redis.call("HSET", KEYS[1],
  "maxAttempts", tostring(maxAttempts),
  "error", ARGV[2],
  "updatedAt", ARGV[4]
)
if attempts >= maxAttempts then
  redis.call("HDEL", KEYS[1], "payload", "nextAttemptAtMs")
  redis.call("HSET", KEYS[1], "status", "failed")
  redis.call("EXPIRE", KEYS[1], tonumber(ARGV[10]))
  redis.call("ZREM", KEYS[2], ARGV[1])
else
  local nowMs = tonumber(ARGV[3])
  local nextAtMs = tonumber(ARGV[9])
  if not nextAtMs then
    local safeBase = math.max(1, tonumber(ARGV[7]) or 1000)
    local safeMax = math.max(safeBase, tonumber(ARGV[8]) or 30000)
    local exp = math.max(0, attempts - 1)
    local delayMs = math.min(safeMax, safeBase * (2 ^ exp))
    nextAtMs = nowMs + delayMs
  end
  redis.call("HSET", KEYS[1],
    "status", "pending",
    "nextAttemptAtMs", string.format("%.0f", nextAtMs)
  )
  redis.call("EXPIRE", KEYS[1], tonumber(ARGV[10]))
  redis.call("ZADD", KEYS[2], nextAtMs, ARGV[1])
end
return redis.call("HGETALL", KEYS[1])
`;

function flatPairsToRecord(raw: unknown): Record<string, string> | null {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    if (raw.length === 0) return null;
    const out: Record<string, string> = {};
    for (let i = 0; i + 1 < raw.length; i += 2) {
      out[String(raw[i])] = String(raw[i + 1]);
    }
    return Object.keys(out).length > 0 ? out : null;
  }
  if (typeof raw === 'object') {
    const entries = Object.entries(raw as Record<string, unknown>);
    if (entries.length === 0) return null;
    const out: Record<string, string> = {};
    for (const [k, v] of entries) {
      if (v !== undefined && v !== null) out[k] = String(v);
    }
    return Object.keys(out).length > 0 ? out : null;
  }
  return null;
}

function parseJsonSafe(raw: string | undefined): unknown {
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    // fail-open: malformed stored JSON degrades to undefined rather than crashing queue polling.
    return undefined;
  }
}

function parseJobHash(raw: unknown): CloudTurnJob | null {
  const h = flatPairsToRecord(raw);
  if (!h || !h.id || !h.status) return null;
  const parsedPayload = parseJsonSafe(h.payload);
  const job: CloudTurnJob = {
    id: h.id,
    idempotencyKey: h.idempotencyKey ?? '',
    workspaceId: h.workspaceId ?? '',
    channelId: h.channelId ?? '',
    platform: inferTurnJobPlatform(parsedPayload),
    payload: parsedPayload,
    status: h.status as CloudTurnJob['status'],
    lastHeartbeatAt: h.lastHeartbeatAt ?? new Date().toISOString(),
  };
  if (h.createdAt) job.createdAt = h.createdAt;
  if (h.startedAt) job.startedAt = h.startedAt;
  if (h.originSenderId) job.originSenderId = h.originSenderId;
  if (h.attempts !== undefined) {
    const n = Number(h.attempts);
    if (Number.isFinite(n)) job.attempts = n;
  }
  if (h.maxAttempts !== undefined) {
    const n = Number(h.maxAttempts);
    if (Number.isFinite(n)) job.maxAttempts = n;
  }
  if (h.leaseExpiresAt) job.leaseExpiresAt = h.leaseExpiresAt;
  if ('result' in h) job.result = parseJsonSafe(h.result);
  if (h.error) job.error = h.error;
  return job;
}

function parseCallbackHash(raw: unknown): CallbackDelivery | null {
  const h = flatPairsToRecord(raw);
  if (!h || !h.deliveryId || !h.status) return null;
  const attempts = Number(h.attempts ?? '0');
  const maxAttempts = h.maxAttempts !== undefined ? Number(h.maxAttempts) : undefined;
  const parsedPayload = 'payload' in h ? parseJsonSafe(h.payload) : undefined;
  const rec: CallbackDelivery = {
    deliveryId: h.deliveryId,
    jobId: h.jobId ?? '',
    channelId: h.channelId ?? '',
    platform: inferCallbackPlatform(parsedPayload, h.platform),
    status: h.status as CallbackDelivery['status'],
    attempts: Number.isFinite(attempts) ? attempts : 0,
    payload: parsedPayload,
    updatedAt: h.updatedAt ?? new Date().toISOString(),
  };
  if (h.originSenderId) rec.originSenderId = h.originSenderId;
  if (maxAttempts !== undefined && Number.isFinite(maxAttempts)) rec.maxAttempts = maxAttempts;
  if (h.nextAttemptAtMs !== undefined) {
    const ms = Number(h.nextAttemptAtMs);
    if (Number.isFinite(ms)) rec.nextAttemptAt = new Date(ms).toISOString();
  }
  if (h.leaseToken) rec.leaseToken = h.leaseToken;
  if (h.leaseExpiresAtMs !== undefined) {
    const ms = Number(h.leaseExpiresAtMs);
    if (Number.isFinite(ms)) rec.leaseExpiresAt = new Date(ms).toISOString();
  }
  if (h.error) rec.error = h.error;
  return rec;
}

/** Durable Redis-backed CloudTurnJobPort for cross-replica job & callback recovery. */
export function createRedisCloudTurnJobPort(
  redis: Redis,
  options?: CloudTurnJobPortOptions,
): CloudTurnJobPort {
  const claimLockTtlMs = Math.max(250, options?.claimLockTtlMs ?? 30_000);
  const jobLeaseTtlMs = Math.max(250, options?.jobLeaseTtlMs ?? DEFAULT_JOB_LEASE_TTL_MS);
  const maxJobAttempts = Math.max(1, options?.maxJobAttempts ?? DEFAULT_JOB_MAX_ATTEMPTS);
  const maxCallbackAttempts = Math.max(1, options?.maxCallbackAttempts ?? DEFAULT_CALLBACK_MAX_ATTEMPTS);

  const readJob = async (id: string): Promise<CloudTurnJob | null> => {
    const raw = await redis.hgetall(`${JOB_PREFIX}${id}`);
    return parseJobHash(raw);
  };

  const recordDlqBestEffort = async (deliveryId: string, deadLetter = true, nowMs = Date.now()): Promise<void> => {
    if (!deadLetter) return;
    const ext = redis as unknown as {
      zadd?: (key: string, score: number, member: string) => Promise<unknown>;
      zremrangebyscore?: (key: string, min: string | number, max: string | number) => Promise<unknown>;
      expire?: (key: string, seconds: number) => Promise<unknown>;
    };
    if (typeof ext.zadd !== 'function') return;
    try {
      await ext.zadd(CB_DLQ_KEY, nowMs, deliveryId);
      if (typeof ext.zremrangebyscore === 'function') {
        await ext.zremrangebyscore(CB_DLQ_KEY, '-inf', nowMs - CALLBACK_RECEIPT_TTL_SEC * 1000);
      }
      if (typeof ext.expire === 'function') {
        await ext.expire(CB_DLQ_KEY, CALLBACK_RECEIPT_TTL_SEC);
      }
    } catch {
      // fail-open: DLQ metrics index is best-effort and never blocks callback state transitions.
    }
  };

  const finalizeJob = async (
    id: string,
    nextStatus: 'completed' | 'failed' | 'cancelled',
    result?: unknown,
    error?: string,
  ): Promise<CloudTurnJob | null> => {
    const raw = await redis.eval(
      JOB_FINALIZE_LUA,
      4,
      `${JOB_PREFIX}${id}`,
      JOB_QUEUE_KEY,
      JOB_PROCESSING_KEY,
      JOB_LEASES_KEY,
      id,
      nextStatus,
      new Date().toISOString(),
      result !== undefined ? '1' : '0',
      result !== undefined ? JSON.stringify(result) : '',
      error !== undefined ? '1' : '0',
      error ?? '',
      String(JOB_RECORD_TTL_SEC),
    );
    return parseJobHash(raw);
  };

  const claimNextJob = async (): Promise<CloudTurnJob | null> => {
    if (redis.status === 'end' || redis.status === 'close') return null;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    await redis.eval(
      JOB_REAP_LEASES_LUA,
      3,
      JOB_LEASES_KEY,
      JOB_PROCESSING_KEY,
      JOB_QUEUE_KEY,
      String(nowMs),
      nowIso,
      JOB_PREFIX,
      String(maxJobAttempts),
      String(JOB_RECORD_TTL_SEC),
      '20',
    );
    const leaseExpiresAtMs = nowMs + jobLeaseTtlMs;
    const raw = await redis.eval(
      JOB_CLAIM_LUA,
      3,
      JOB_QUEUE_KEY,
      JOB_PROCESSING_KEY,
      JOB_LEASES_KEY,
      JOB_PREFIX,
      nowIso,
      String(leaseExpiresAtMs),
      new Date(leaseExpiresAtMs).toISOString(),
      String(JOB_RECORD_TTL_SEC),
    );
    return parseJobHash(raw);
  };

  return {
    async submit(input) {
      const jobId = randomUUID();
      const nowIso = new Date().toISOString();
      const retry = retriedFeishuApproval(input.payload);
      const hasChatMap = Boolean(input.chatId);
      const chatMapKey = hasChatMap ? `${JOB_CHAT_PREFIX}${input.chatId}` : `${JOB_CHAT_PREFIX}__none__`;
      const result = (await redis.eval(
        JOB_SUBMIT_LUA,
        4,
        `${JOB_IDEM_PREFIX}${input.idempotencyKey}`,
        `${JOB_PREFIX}${jobId}`,
        JOB_QUEUE_KEY,
        chatMapKey,
        jobId,
        input.idempotencyKey,
        input.workspaceId,
        input.channelId,
        input.originSenderId ?? '',
        JSON.stringify(input.payload),
        nowIso,
        String(maxJobAttempts),
        String(JOB_RECORD_TTL_SEC),
        JOB_PREFIX,
        hasChatMap ? '1' : '0',
        retry ? JSON.stringify(retry) : '',
      )) as [number, string];

      const [createdFlag, winnerId] = Array.isArray(result) ? result : [1, jobId];
      if (Number(createdFlag) === 0 && winnerId) {
        const existing = await readJob(String(winnerId));
        if (existing) return existing;
        throw new Error('Idempotent turn job winner is temporarily unavailable');
      }
      return {
        id: jobId,
        idempotencyKey: input.idempotencyKey,
        workspaceId: input.workspaceId,
        channelId: input.channelId,
        platform: inferTurnJobPlatform(input.payload),
        ...(input.originSenderId ? { originSenderId: input.originSenderId } : {}),
        payload: Number(createdFlag) === 2 ? retry : input.payload,
        status: 'queued',
        attempts: 0,
        maxAttempts: maxJobAttempts,
        createdAt: nowIso,
        lastHeartbeatAt: nowIso,
      };
    },
    async heartbeat(id) {
      const nowMs = Date.now();
      const leaseExpMs = nowMs + jobLeaseTtlMs;
      const ok = await redis.eval(
        JOB_HEARTBEAT_LUA,
        2,
        `${JOB_PREFIX}${id}`,
        JOB_LEASES_KEY,
        id,
        new Date(nowMs).toISOString(),
        String(leaseExpMs),
        new Date(leaseExpMs).toISOString(),
        String(JOB_RECORD_TTL_SEC),
      );
      return Number(ok) === 1;
    },
    async cancel(id) {
      const updated = await finalizeJob(id, 'cancelled');
      return updated !== null;
    },
    async cancelByChatId(chatId) {
      const mappedId = await redis.get(`${JOB_CHAT_PREFIX}${chatId}`);
      const targetId = mappedId || chatId;
      const updated = await finalizeJob(targetId, 'cancelled');
      return updated !== null;
    },
    async getJobByChatId(chatId) {
      const mappedId = await redis.get(`${JOB_CHAT_PREFIX}${chatId}`);
      return readJob(mappedId || chatId);
    },
    async requeueJob(id, requeueOptions) {
      const hasPayload = Boolean(requeueOptions && 'payload' in requeueOptions && requeueOptions.payload !== undefined);
      const raw = await redis.eval(
        JOB_REQUEUE_LUA,
        4,
        `${JOB_PREFIX}${id}`,
        JOB_QUEUE_KEY,
        JOB_PROCESSING_KEY,
        JOB_LEASES_KEY,
        id,
        new Date().toISOString(),
        hasPayload ? '1' : '0',
        hasPayload ? JSON.stringify(requeueOptions!.payload) : '',
        String(JOB_RECORD_TTL_SEC),
      );
      return parseJobHash(raw);
    },
    getJob: readJob,
    claimNextJob,
    async completeJob(id, result) {
      return finalizeJob(id, 'completed', result);
    },
    async failJob(id, error) {
      return finalizeJob(id, 'failed', undefined, error);
    },
    startConsumer(handler, consumerOptions) {
      return buildPollingConsumer(claimNextJob, handler, consumerOptions);
    },
    async enqueueCallback(input) {
      const deliveryId = input.deliveryId ?? randomUUID();
      const encodedPayload = encodeCallbackMediaPayload(input.payload);
      const resolvedPlatform = inferCallbackPlatform(input.payload, input.platform);
      const nowMs = Date.now();
      const raw = await redis.eval(
        CB_ENQUEUE_LUA,
        2,
        `${CB_ITEM_PREFIX}${deliveryId}`,
        CB_DUE_KEY,
        deliveryId,
        input.jobId,
        input.channelId,
        input.originSenderId ?? '',
        String(maxCallbackAttempts),
        String(nowMs),
        new Date(nowMs).toISOString(),
        JSON.stringify(encodedPayload),
        String(CALLBACK_RECEIPT_TTL_SEC),
        resolvedPlatform,
      );
      const rec = parseCallbackHash(raw);
      if (!rec) {
        throw new Error(`Failed to enqueue callback ${deliveryId}`);
      }
      return cloneCallbackReceipt(rec);
    },
    async claimPendingCallbacks(limit = 20) {
      if (redis.status === 'end' || redis.status === 'close') return [];
      const safeLimit = Math.max(1, Math.floor(limit));
      const nowMs = Date.now();
      const scanLimit = Math.max(safeLimit * 2, safeLimit + 10);
      const dueIds = await redis.zrangebyscore(CB_DUE_KEY, '-inf', nowMs, 'LIMIT', 0, scanLimit);
      if (!Array.isArray(dueIds) || dueIds.length === 0) return [];
      const claimed: CallbackDelivery[] = [];
      for (const deliveryId of dueIds) {
        if (claimed.length >= safeLimit) break;
        const leaseToken = randomUUID();
        const raw = await redis.eval(
          CB_CLAIM_LUA,
          2,
          `${CB_ITEM_PREFIX}${deliveryId}`,
          CB_DUE_KEY,
          deliveryId,
          String(nowMs),
          new Date(nowMs).toISOString(),
          String(claimLockTtlMs),
          leaseToken,
          String(CALLBACK_RECEIPT_TTL_SEC),
          String(maxCallbackAttempts),
        );
        const rec = parseCallbackHash(raw);
        if (!rec) continue;
        if (rec.status === 'failed') {
          await recordDlqBestEffort(deliveryId, true, nowMs);
          const exhaustedPlatform = rec.platform ?? inferCallbackPlatform(undefined);
          recordChannelCallbackDelivery({
            platform: exhaustedPlatform,
            outcome: 'failed',
            reason: 'max_attempts',
          });
          logChannelStructured('error', {
            component: 'worker-channels',
            event: 'channel_callback_dlq',
            platform: exhaustedPlatform,
            channel_id: rec.channelId,
            job_id: rec.jobId,
            delivery_id: rec.deliveryId,
            attempts: rec.attempts,
            error_code: 'CALLBACK_LEASE_ATTEMPTS_EXHAUSTED',
            reason: 'max_attempts',
          });
          continue;
        }
        try {
          claimed.push(cloneCallbackReceipt(rec));
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error);
          await redis.eval(
            CB_COMPLETE_LUA,
            2,
            `${CB_ITEM_PREFIX}${deliveryId}`,
            CB_DUE_KEY,
            deliveryId,
            'failed',
            new Date().toISOString(),
            leaseToken,
            errMsg,
            String(CALLBACK_RECEIPT_TTL_SEC),
          );
          await recordDlqBestEffort(deliveryId, true);
        }
      }
      return claimed;
    },
    async markCallbackDelivered(deliveryId, leaseToken) {
      const raw = await redis.eval(
        CB_COMPLETE_LUA,
        2,
        `${CB_ITEM_PREFIX}${deliveryId}`,
        CB_DUE_KEY,
        deliveryId,
        'delivered',
        new Date().toISOString(),
        leaseToken ?? '',
        '',
        String(CALLBACK_RECEIPT_TTL_SEC),
      );
      return parseCallbackHash(raw);
    },
    async markCallbackFailed(deliveryId, error, leaseToken, failOptions) {
      const raw = await redis.eval(
        CB_COMPLETE_LUA,
        2,
        `${CB_ITEM_PREFIX}${deliveryId}`,
        CB_DUE_KEY,
        deliveryId,
        'failed',
        new Date().toISOString(),
        leaseToken ?? '',
        error,
        String(CALLBACK_RECEIPT_TTL_SEC),
      );
      const parsed = parseCallbackHash(raw);
      if (parsed?.status === 'failed') {
        await recordDlqBestEffort(deliveryId, failOptions?.deadLetter ?? true);
      }
      return parsed;
    },
    async scheduleCallbackRetry(deliveryId, error, retryOptions, leaseToken) {
      const nowMs = Date.now();
      const expectedToken = leaseToken ?? retryOptions?.leaseToken ?? '';
      const explicitNextMs = retryOptions?.nextAttemptAt ? Date.parse(retryOptions.nextAttemptAt) : Number.NaN;
      const raw = await redis.eval(
        CB_RETRY_LUA,
        2,
        `${CB_ITEM_PREFIX}${deliveryId}`,
        CB_DUE_KEY,
        deliveryId,
        error,
        String(nowMs),
        new Date(nowMs).toISOString(),
        expectedToken,
        retryOptions?.maxAttempts !== undefined ? String(Math.max(1, Math.floor(retryOptions.maxAttempts))) : '',
        String(retryOptions?.retryBaseMs ?? DEFAULT_CALLBACK_RETRY_BASE_MS),
        String(retryOptions?.retryMaxMs ?? DEFAULT_CALLBACK_RETRY_MAX_MS),
        Number.isFinite(explicitNextMs) ? String(explicitNextMs) : '',
        String(CALLBACK_RECEIPT_TTL_SEC),
      );
      const rec = parseCallbackHash(raw);
      if (rec?.status === 'failed') {
        await recordDlqBestEffort(deliveryId, true, nowMs);
      }
      return rec ? cloneCallbackReceipt(rec) : null;
    },
    async getCallback(deliveryId) {
      const raw = await redis.hgetall(`${CB_ITEM_PREFIX}${deliveryId}`);
      const rec = parseCallbackHash(raw);
      return rec ? cloneCallbackReceipt(rec) : null;
    },
    async getMetricsSnapshot(snapshotOptions) {
      const empty: ChannelsTurnJobMetricsSnapshot = {
        queueDepth: { queued: 0, running: 0, callbacks_pending: 0, callbacks_dlq: 0 },
        oldestQueuedSecondsByPlatform: emptyPlatformAges(),
        oldestRunningSecondsByPlatform: emptyPlatformAges(),
        heartbeatStaleCount: 0,
        oldestCallbackDueSecondsByPlatform: emptyPlatformAges(),
      };
      if (redis.status === 'end' || redis.status === 'close') return empty;

      const nowMs = snapshotOptions?.nowMs ?? Date.now();
      const heartbeatStaleMs = Math.max(
        100,
        snapshotOptions?.heartbeatStaleMs ?? Math.min(DEFAULT_HEARTBEAT_STALE_MS, jobLeaseTtlMs),
      );
      const ext = redis as unknown as {
        llen?: (key: string) => Promise<number>;
        lrange?: (key: string, start: number, stop: number) => Promise<string[]>;
        zcard?: (key: string) => Promise<number>;
        zremrangebyscore?: (key: string, min: string | number, max: string | number) => Promise<number>;
      };

      const dlqCutoffMs = nowMs - CALLBACK_RECEIPT_TTL_SEC * 1000;
      if (typeof ext.zremrangebyscore === 'function') {
        await ext.zremrangebyscore(CB_DLQ_KEY, '-inf', dlqCutoffMs).catch(() => {
          // fail-open: stale DLQ index pruning is best-effort during metrics scrape.
          return 0;
        });
      }

      const [
        queuedCount,
        runningCount,
        callbacksPendingCount,
        callbacksDlqCount,
        queuedIds,
        runningIds,
        expiredLeaseIds,
        dueCallbackIds,
      ] = await Promise.all([
        typeof ext.llen === 'function' ? ext.llen(JOB_QUEUE_KEY) : Promise.resolve(0),
        typeof ext.llen === 'function' ? ext.llen(JOB_PROCESSING_KEY) : Promise.resolve(0),
        typeof ext.zcard === 'function' ? ext.zcard(CB_DUE_KEY) : Promise.resolve(0),
        typeof ext.zcard === 'function' ? ext.zcard(CB_DLQ_KEY) : Promise.resolve(0),
        typeof ext.lrange === 'function' ? ext.lrange(JOB_QUEUE_KEY, 0, METRICS_SAMPLE_LIMIT - 1) : Promise.resolve([]),
        typeof ext.lrange === 'function' ? ext.lrange(JOB_PROCESSING_KEY, 0, METRICS_SAMPLE_LIMIT - 1) : Promise.resolve([]),
        redis.zrangebyscore(JOB_LEASES_KEY, '-inf', nowMs, 'LIMIT', 0, METRICS_SAMPLE_LIMIT * 2),
        redis.zrangebyscore(CB_DUE_KEY, '-inf', nowMs, 'LIMIT', 0, METRICS_SAMPLE_LIMIT),
      ]);

      const oldestQueued = emptyPlatformAges();
      const oldestRunning = emptyPlatformAges();
      const oldestCallbackDue = emptyPlatformAges();
      const staleJobIds = new Set<string>(Array.isArray(expiredLeaseIds) ? expiredLeaseIds : []);

      const uniqueQueuedIds = [...new Set(Array.isArray(queuedIds) ? queuedIds : [])];
      const uniqueRunningIds = [...new Set(Array.isArray(runningIds) ? runningIds : [])];
      const uniqueDueCallbackIds = [...new Set(Array.isArray(dueCallbackIds) ? dueCallbackIds : [])];

      const [queuedJobs, runningJobs, dueCallbacks] = await Promise.all([
        Promise.all(uniqueQueuedIds.map((id) => readJob(id))),
        Promise.all(uniqueRunningIds.map((id) => readJob(id))),
        Promise.all(
          uniqueDueCallbackIds.map(async (id) => {
            const raw = await redis.hgetall(`${CB_ITEM_PREFIX}${id}`);
            return parseCallbackHash(raw);
          }),
        ),
      ]);

      for (const job of queuedJobs) {
        if (!job || job.status !== 'queued') continue;
        const platform = job.platform ?? inferTurnJobPlatform(job.payload);
        const createdMs = parseTimestampMs(job.createdAt) ?? parseTimestampMs(job.lastHeartbeatAt);
        if (createdMs !== null) {
          oldestQueued[platform] = Math.max(oldestQueued[platform], Math.max(0, (nowMs - createdMs) / 1000));
        }
      }

      for (const job of runningJobs) {
        if (!job || job.status !== 'running') continue;
        const platform = job.platform ?? inferTurnJobPlatform(job.payload);
        const startedMs = parseTimestampMs(job.startedAt) ?? parseTimestampMs(job.createdAt) ?? parseTimestampMs(job.lastHeartbeatAt);
        if (startedMs !== null) {
          oldestRunning[platform] = Math.max(oldestRunning[platform], Math.max(0, (nowMs - startedMs) / 1000));
        }
        const hbMs = parseTimestampMs(job.lastHeartbeatAt);
        const leaseMs = parseTimestampMs(job.leaseExpiresAt);
        if ((hbMs !== null && nowMs - hbMs > heartbeatStaleMs) || (leaseMs !== null && leaseMs <= nowMs)) {
          staleJobIds.add(job.id);
        }
      }

      for (const cb of dueCallbacks) {
        if (!cb || (cb.status !== 'pending' && cb.status !== 'delivering')) continue;
        const platform = cb.platform ?? inferCallbackPlatform(cb.payload);
        const dueMs = cb.status === 'pending'
          ? (parseTimestampMs(cb.nextAttemptAt) ?? parseTimestampMs(cb.updatedAt))
          : (parseTimestampMs(cb.leaseExpiresAt) ?? ((parseTimestampMs(cb.updatedAt) ?? nowMs) + claimLockTtlMs));
        if (dueMs !== null && dueMs <= nowMs) {
          oldestCallbackDue[platform] = Math.max(oldestCallbackDue[platform], Math.max(0, (nowMs - dueMs) / 1000));
        }
      }

      return {
        queueDepth: {
          queued: Number.isFinite(queuedCount) ? Math.max(0, queuedCount) : 0,
          running: Number.isFinite(runningCount) ? Math.max(0, runningCount) : 0,
          callbacks_pending: Number.isFinite(callbacksPendingCount) ? Math.max(0, callbacksPendingCount) : 0,
          callbacks_dlq: Number.isFinite(callbacksDlqCount) ? Math.max(0, callbacksDlqCount) : 0,
        },
        oldestQueuedSecondsByPlatform: oldestQueued,
        oldestRunningSecondsByPlatform: oldestRunning,
        heartbeatStaleCount: staleJobIds.size,
        oldestCallbackDueSecondsByPlatform: oldestCallbackDue,
      };
    },
  };
}
