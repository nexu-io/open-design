import { setFlagsFromString } from 'node:v8';
import { MessageChannel, Worker } from 'node:worker_threads';
import { CloudError } from '../../contracts/errors.ts';
import { projectLintDuration } from '../../observability/metrics.ts';
import { listVirtualCompositions, type VirtualProjectReader } from '../virtual-project-store.ts';
import type { DisklessLintSummary } from './lint-project.ts';
import type { LintJob, LintReply } from './lint-worker.ts';

type Outcome = 'success' | 'full' | 'timeout' | 'memory' | 'crash' | 'failed' | 'invalid' | 'aborted';
export class LintFailure extends CloudError {
  readonly outcome: Outcome;
  constructor(outcome: Outcome) {
    super('SERVICE_UNAVAILABLE', outcome === 'timeout'
      ? 'The project check timed out. Please try again.'
      : 'The project check did not finish. Please try again.', {
      details: { lintOutcome: outcome }, retryable: true,
    });
    this.outcome = outcome;
  }
}

// The worker requests one file at a time. Archive inputs are already in memory.
interface LintSnapshot {
  listFiles: VirtualProjectReader['listFiles'];
  readText(path: string, signal: AbortSignal): string | null | Promise<string | null>;
}

export const LINT_STAGE_TIMEOUT_MS = 30_000;

// V8 reserves three semi-spaces (half the young generation each).
// Both 512 + 3 * 8 and 440 + 3 * 32 give a 536 MiB heap.
export function startLintWorker() {
  // Production sets --max-old-space-size through NODE_OPTIONS. V8 applies that
  // flag to every new isolate and ignores resourceLimits. Clear it for threads
  // created from here on. The main heap was sized at startup and keeps its limit.
  setFlagsFromString('--max-old-space-size=0');
  return new Worker(new URL('./lint-worker.ts', import.meta.url), {
    execArgv: [], env: {}, stdout: true, stderr: true,
    // Keep the stack near V8's main-thread default so deeply nested DOMs still fail validation.
    resourceLimits: { maxOldGenerationSizeMb: 440, maxYoungGenerationSizeMb: 64, stackSizeMb: 1 },
  });
}

// Fallback in case a process-wide V8 flag still overrides the worker's limits.
// V8 can then defer GC well past the configured old generation.
// Allow one extra heap of transient allocations before terminating the job.
// Never queue multiple probes while V8 is busy collecting garbage.
function monitorHeap(thread: Worker, exceeded: () => void) {
  // Keep the override guard at twice the original 512 + 16 MiB budget.
  const ceiling = 2 * 528 * 1024 ** 2;
  let sampling = false;
  const monitor = setInterval(async () => {
    if (sampling) return;
    sampling = true;
    try {
      const heap = await thread.getHeapStatistics();
      if (heap.heap_size_limit <= ceiling) clearInterval(monitor);
      else if (heap.used_heap_size > ceiling) exceeded();
    } catch {
      // Worker exit and error events carry the failure reason.
    } finally {
      sampling = false;
    }
  }, 100);
  return monitor;
}

function abortFailure(signal?: AbortSignal) {
  return signal?.reason instanceof LintFailure ? signal.reason : new LintFailure('aborted');
}

// Storage may stall before a worker even receives its first message. Race
// cancellation as well as forwarding it to readers that can stop upstream.
export async function withLintDeadline<T>(load: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal,
  timeoutMs = LINT_STAGE_TIMEOUT_MS) {
  if (signal?.aborted) throw abortFailure(signal);
  const controller = new AbortController();
  const abort = () => controller.abort(abortFailure(signal));
  const timeout = setTimeout(() => controller.abort(new LintFailure('timeout')), timeoutMs);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const stopped = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });
    return await Promise.race([load(controller.signal), stopped]);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

// One reusable worker per API process. Queue loaders, not hydrated snapshots.
export function createLintRunner(createWorker = startLintWorker, timeoutMs = LINT_STAGE_TIMEOUT_MS) {
  let worker: Worker | undefined;
  let busy = false;
  const queue = new Set<() => void>();

  // ArchiveBudget admits one archive at a time. Reserve one FIFO position
  // for export validation, using its existing archive deadline while waiting.
  let archiveQueued = false;
  async function acquire(signal: AbortSignal | undefined, archive: boolean) {
    if (signal?.aborted) throw abortFailure(signal);
    if (!busy) {
      busy = true;
      return;
    }
    if (archive ? archiveQueued : queue.size - Number(archiveQueued) >= 4) throw new LintFailure('full');
    if (archive) archiveQueued = true;
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        queue.delete(next);
        if (archive) archiveQueued = false;
      };
      const next = () => { cleanup(); resolve(); };
      const abort = () => { cleanup(); reject(abortFailure(signal)); };
      const timer = archive && signal ? undefined : setTimeout(() => { cleanup(); reject(new LintFailure('timeout')); }, timeoutMs);
      signal?.addEventListener('abort', abort, { once: true });
      queue.add(next);
    });
  }

  function ensureWorker() {
    if (!worker) {
      worker = createWorker();
      const current = worker;
      current.once('exit', () => { if (worker === current) worker = undefined; });
      // Also handle errors between jobs. Active jobs classify errors below.
      current.on('error', () => {});
      current.unref();
    }
    return worker;
  }

  async function execute(project: LintSnapshot, compositionPath: string | undefined, signal: AbortSignal | undefined, archive: boolean) {
    const thread = ensureWorker();
    thread.ref();
    const { port1, port2 } = new MessageChannel();
    const reads = new AbortController();
    const ready = new Int32Array(new SharedArrayBuffer(4));
    let cleanup = () => {};
    try {
      return await new Promise<DisklessLintSummary>((resolve, reject) => {
        const fail = (outcome: Outcome) => reject(new LintFailure(outcome));
        const abort = () => reject(abortFailure(signal));
        // ArchiveBudget's signal covers both the queue and execution. Never restart its clock.
        const timer = archive && signal ? undefined : setTimeout(() => fail('timeout'), timeoutMs);
        const crash = () => fail('crash');
        const monitor = monitorHeap(thread, () => fail('memory'));
        const error = (err: NodeJS.ErrnoException) => fail(err.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'crash');
        const message = (reply: LintReply) => {
          if ('result' in reply && Array.isArray(reply.result?.findings)) resolve(reply.result);
          else if ('invalid' in reply && reply.invalid) reject(new CloudError('INVALID_ARGUMENT', reply.invalid));
          else fail('failed');
        };
        cleanup = () => {
          clearTimeout(timer);
          clearInterval(monitor);
          signal?.removeEventListener('abort', abort);
          thread.off('message', message).off('messageerror', crash).off('error', error).off('exit', crash);
        };
        signal?.addEventListener('abort', abort, { once: true });
        thread.once('message', message).once('messageerror', crash).once('error', error).once('exit', crash);
        port1.on('message', async (path: string) => {
          try {
            if (reads.signal.aborted) return;
            const text = await project.readText(path, reads.signal);
            if (reads.signal.aborted) return;
            port1.postMessage(text);
            Atomics.store(ready, 0, 1);
            Atomics.notify(ready, 0);
          } catch (err) {
            if (err instanceof CloudError) reject(err);
            else fail('failed');
          }
        });
        const files = project.listFiles().map(({ path, metadata }) => ({
          path, durationSec: metadata?.durationSec, codec: metadata?.codec,
        }));
        thread.postMessage({ files, port: port2, ready, compositionPath } satisfies LintJob, [port2]);
      });
    } catch (error) {
      reads.abort();
      worker = undefined;
      await thread.terminate();
      throw error;
    } finally {
      cleanup();
      port1.close();
      thread.unref();
    }
  }

  async function run(load: (signal: AbortSignal) => Promise<LintSnapshot>, compositionPath?: string, signal?: AbortSignal, archive = false) {
    const start = performance.now();
    let outcome: Outcome = 'failed';
    let bytes = 'unknown';
    let scenes = 'unknown';
    try {
      await acquire(signal, archive);
      try {
        if (signal?.aborted) throw abortFailure(signal);
        const project = await withLintDeadline(load, signal, timeoutMs);
        if (signal?.aborted) throw abortFailure(signal);
        const files = project.listFiles();
        const size = files.reduce((n, file) => n + (file.isText ? file.sizeBytes : 0), 0);
        const count = listVirtualCompositions(files).length;
        bytes = size <= 262144 ? 'le256k' : size <= 1048576 ? 'le1m' : size <= 4194304 ? 'le4m' : 'gt4m';
        scenes = count <= 1 ? 'le1' : count <= 5 ? 'le5' : count <= 15 ? 'le15' : 'gt15';
        const result = await execute(project, compositionPath, signal, archive);
        outcome = 'success';
        return result;
      } finally {
        const next = queue.values().next().value;
        if (next) next();
        else busy = false;
      }
    } catch (err) {
      if (err instanceof LintFailure) outcome = err.outcome;
      else if (err instanceof CloudError && err.code === 'INVALID_ARGUMENT') outcome = 'invalid';
      throw err;
    } finally {
      projectLintDuration.observe({ outcome, bytes, scenes }, (performance.now() - start) / 1000);
    }
  }

  return Object.assign(run, {
    warm: () => { ensureWorker(); },
    archive: (project: VirtualProjectReader, signal?: AbortSignal) => run(async () => project, undefined, signal, true),
  });
}

export const runProjectLint = createLintRunner();
