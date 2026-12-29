import os from 'node:os';
import type { Job } from 'bullmq';
import { QUEUE_NAMES } from '../contracts/jobs.ts';
import { runWithBullMqJobDuration } from '../observability/metrics.ts';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, statfs } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Logger } from '../infra/logger.ts';

const run = promisify(execFile);
const GiB = 1024 ** 3;
// Linux Chromium appends its own directory and SingletonSocket to TMPDIR.
export const scratchPrefix = 'om-wr-';

// Shared volumes may still contain live attempts from either generation of workers.
export function isRenderScratchDir(name: string): boolean {
  return name.startsWith('om-worker-render-') ||
    (name.startsWith(scratchPrefix) && /^[a-zA-Z0-9]{6}$/.test(name.slice(scratchPrefix.length))) ||
    /^om-(?:render|thumb|filmstrip)-[a-zA-Z0-9]{6}$/.test(name);
}

export function createRenderRoot(base: string, kind: 'render' | 'thumb' | 'filmstrip') {
  return mkdtemp(path.join(base, `om-${kind}-`));
}

export async function removeScratch(dir: string, logger?: Logger): Promise<boolean> {
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    return true;
  } catch (error) {
    logger?.warn('Render scratch cleanup failed', { dir, error });
    return false;
  }
}

export async function withRenderScratch<T>(base: string, logger: Logger, runJob: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(base, scratchPrefix));
  try {
    return await runJob(dir);
  } finally {
    await removeScratch(dir, logger);
  }
}

// Disk-backed emptyDir limits are enforced by kubelet, often invisible to statfs.
// Measure allocated blocks without following symlinks or crossing other mounts.
export async function allocatedBytes(base: string): Promise<number> {
  const { stdout } = await run('du', ['-skx', '--', base], { timeout: 5000 });
  const kib = Number(stdout.trim().split(/\s+/)[0]);
  if (!Number.isSafeInteger(kib) || kib < 0) throw new Error('Invalid scratch usage');
  return kib * 1024;
}

export async function checkRenderSpace(base: string, logger: Logger, limit?: number) {
  const fs = await statfs(base);
  const free = fs.bavail * fs.bsize;
  const used = limit === undefined ? undefined : await allocatedBytes(base).catch(error => {
    // A parallel job can remove a file while du walks the volume.
    logger.warn('Render volume usage unavailable', { error });
    return undefined;
  });
  const available = limit === undefined || used === undefined ? free : Math.min(free, limit - used);
  return { free, used, available, low: available < GiB };
}

export const RENDER_DELAYED = Symbol('render-delayed');

export async function runWithRenderScratch<T>(
  job: Pick<Job, 'name' | 'id' | 'moveToDelayed'>, token: string | undefined, activeJobs: number,
  logger: Logger, runJob: (dir: string) => Promise<T>, inPod: boolean, measure = checkRenderSpace,
): Promise<T | typeof RENDER_DELAYED> {
  const base = os.tmpdir();
  // Match the current render emptyDir budget without imposing it on local workers.
  const space = await measure(base, logger, inPod ? 10 * GiB : undefined);
  const context = { jobName: job.name, bullJobId: job.id, activeJobs, ...space };
  if (space.low && token) {
    logger.warn('Deferring render due to low scratch space', context);
    await job.moveToDelayed(Date.now() + 30_000, token);
    return RENDER_DELAYED;
  }
  logger.info('Starting render with scratch space', context);
  return withRenderScratch(base, logger, runJob);
}

// The render deployment mounts a single-container, pod-local emptyDir named tmp.
// A Kubernetes service address alone says nothing about the filesystem backing TMPDIR.
export async function dedicatedRenderTmp(
  role: string, base: string, logger: Logger, mountInfo = () => readFile('/proc/self/mountinfo', 'utf8'),
): Promise<boolean> {
  if (role !== 'render' || base !== '/tmp') return false;
  const info = await mountInfo().catch(error => {
    logger.warn('Cannot verify render scratch mount, retaining recent directories', { error });
    return '';
  });
  const mounts = info.split('\n').map(line => line.split(' '))
    .filter(fields => fields[4] === base);
  return mounts.length === 1 && /\/pods\/[\da-f-]+\/volumes\/kubernetes\.io~empty-dir\/tmp$/.test(mounts[0][3]);
}

// Both deferrals leave tracing normally, then the worker signals DelayedError to BullMQ.
export function measureRenderDelivery<T>(execute: () => Promise<T>) {
  return runWithBullMqJobDuration(QUEUE_NAMES.renderExport, execute, { isYieldResult: result => result === RENDER_DELAYED });
}
