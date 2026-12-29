import { Histogram, type Registry } from 'prom-client';

/**
 * Queue wait buckets: sub-second pickups on an idle queue through the 10-minute range a saturated
 * `render-export` (concurrency 1, multi-minute renders) can reach. Longer waits land in `+Inf` and
 * stay visible through the oldest-waiting gauge. The only label is the normalised `queue`
 * (4 known values + `unknown`), so a process exposes at most 5 x (18 buckets + sum + count) series.
 */
export const BULLMQ_JOB_WAIT_BUCKETS_SECONDS = [
  0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30, 60, 90, 120, 180, 300, 450, 600, 900,
] as const;

/** Fields BullMQ populates on a job it hands to a worker (subset of `bullmq.Job`). */
export interface BullMqClaimedJobTiming {
  timestamp?: number;
  delay?: number;
  processedOn?: number;
  attemptsStarted?: number;
  attemptsMade?: number;
  opts?: { delay?: number };
}

/**
 * Creates the queue wait histogram, named after the job duration histogram of the same BullMQ
 * family (`…_job_duration_seconds` → `…_job_wait_seconds`) so the family keeps one prefix.
 */
export function createBullMqJobWaitHistogram(registry: Registry, durationMetricName: string): Histogram<'queue'> {
  return new Histogram({
    name: durationMetricName.replace(/_duration_seconds$/, '_wait_seconds'),
    help: 'Seconds a BullMQ job waited between becoming runnable (enqueue + delay) and its first worker claim.',
    labelNames: ['queue'] as const,
    buckets: [...BULLMQ_JOB_WAIT_BUCKETS_SECONDS],
    registers: [registry],
  });
}

function positiveMs(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Observes queue wait for the first claim of a job. Retries, stalled re-claims and cooperative
 * `moveToDelayed` yields are skipped: their runnable time is not stored on the job, so including
 * them would mix backoff or yield delays into queue wait. Returns the observed seconds, or `null`.
 */
export function observeBullMqJobWait(
  histogram: Histogram<'queue'>,
  queueLabel: string,
  job: BullMqClaimedJobTiming,
  nowMs: number = Date.now(),
): number | null {
  const enqueuedAt = job.timestamp;
  if (typeof enqueuedAt !== 'number' || !Number.isFinite(enqueuedAt) || enqueuedAt <= 0) return null;
  const started = typeof job.attemptsStarted === 'number' ? job.attemptsStarted : undefined;
  if (started !== undefined ? started > 1 : (job.attemptsMade ?? 0) > 0) return null;
  // BullMQ zeroes `job.delay` when it promotes a delayed job, so the requested delay (including
  // job-scheduler offsets) is read from the persisted options.
  const delayMs = Math.max(positiveMs(job.delay), positiveMs(job.opts?.delay));
  const claimedAt = positiveMs(job.processedOn) || nowMs;
  // Clamp producer/worker clock skew to zero instead of emitting negative waits.
  const waitSeconds = Math.max(0, (claimedAt - enqueuedAt - delayMs) / 1000);
  histogram.observe({ queue: queueLabel }, waitSeconds);
  return waitSeconds;
}
