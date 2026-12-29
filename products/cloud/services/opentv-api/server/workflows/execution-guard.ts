import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { CanvasDocument } from '../../../../packages/opentv-shared/types.ts';
import { CanvasRevisionConflictError } from '../projects/store.ts';

export interface ExecutionOptions {
  onRejected?: (revision: string, canvas?: CanvasDocument) => void;
  checkLogin?: () => Promise<void>;
  /** Revalidate the account selected at submission before later paid stages. */
  checkAccount?: () => Promise<void>;
  expectedRevision?: string;
  authorizedNodeIds?: string[];
  requiredProviderId?: string;
  requiredProviderIds?: Partial<Record<'image' | 'video' | 'audio', string>>;
  /** Agent-initiated run. A user can still explicitly regenerate a node from the GUI. */
  guarded?: boolean;
}

export function isGuarded(options: ExecutionOptions): boolean {
  return options.guarded === true || options.authorizedNodeIds !== undefined ||
    options.requiredProviderId !== undefined || options.requiredProviderIds !== undefined;
}

export type RevisionFastForwardCheck = (expected: string, current: string) => boolean;

// Only serialize the revision checks and writes. Parallel provider calls stay parallel.
// Each successful write advances the revision accepted by siblings of this workflow.
export class ExecutionRevision {
  private expected?: string;
  private queue = Promise.resolve();
  private readonly canFastForward?: RevisionFastForwardCheck;

  constructor(expected?: string, canFastForward?: RevisionFastForwardCheck) {
    this.expected = expected;
    this.canFastForward = canFastForward;
  }

  get current() { return this.expected; }

  private enqueue<T>(fn: (revision?: string) => Promise<T>): Promise<T> {
    if (this.expected === undefined) return fn();
    const task = this.queue.then(() => fn(this.expected));
    this.queue = task.then(() => {}, () => {});
    return task;
  }

  check(read: () => Promise<CanvasDocument>): Promise<void> {
    return this.enqueue(async revision => {
      if (revision === undefined) return;
      const current = await read();
      if (current.revision === revision) return;
      if (current.revision && this.canFastForward?.(revision, current.revision)) {
        this.expected = current.revision;
        return;
      }
      throw new CanvasRevisionConflictError(revision, current.revision ?? '');
    });
  }

  write<T extends { canvas: CanvasDocument }>(mutate: (revision?: string) => Promise<T>): Promise<T> {
    return this.enqueue(async revision => {
      let expected = revision;
      for (let attempt = 0; attempt < 16; attempt++) {
        try {
          const result = await mutate(expected);
          if (expected !== undefined) this.expected = result.canvas.revision;
          return result;
        } catch (error) {
          if (
            expected !== undefined &&
            error instanceof CanvasRevisionConflictError &&
            error.currentRevision &&
            error.currentRevision !== expected &&
            this.canFastForward?.(expected, error.currentRevision)
          ) {
            expected = error.currentRevision;
            this.expected = expected;
            continue;
          }
          throw error;
        }
      }
      const result = await mutate(expected);
      if (expected !== undefined) this.expected = result.canvas.revision;
      return result;
    });
  }
}

function fingerprint(...parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

async function readJob(file: string) {
  try {
    const job = await readFile(file, 'utf8');
    return /^job-[a-z0-9-]+$/i.test(job) ? job : 'unknown';
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

// One exclusive marker per node covers a lost response, cancellation or process crash.
// Successful requests move to a receipt keyed by the caller's stable logical operation.
// Store only job IDs, never prompts, credentials or raw idempotency keys.
export class ExecutionReceipt {
  private pending: string;
  private completed?: string;

  constructor(root: string, canvasId: string, nodeId: string, key?: string) {
    const dir = path.join(root, '.opentv', 'executions');
    this.pending = path.join(dir, fingerprint(canvasId, nodeId) + '.pending');
    if (key) this.completed = path.join(dir, fingerprint(canvasId, nodeId, key) + '.done');
  }

  // Persist only the digest so a recovered task can complete the original
  // logical operation without storing its caller-supplied idempotency key.
  get completionDigest() {
    return this.completed && path.basename(this.completed, '.done');
  }

  async finishRecovered(jobId: string, digest?: string) {
    if (await this.pendingJob() !== jobId) return;
    if (!digest) return this.release();
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid execution receipt');
    await rename(this.pending, path.join(path.dirname(this.pending), digest + '.done'));
  }

  pendingJob() {
    return readJob(this.pending);
  }

  async clearIfPending(prior: string) {
    if (await this.pendingJob() === prior) await this.release();
  }

  async check(recoveringJobId?: string) {
    const pending = await this.pendingJob();
    if (pending && pending !== recoveringJobId) {
      throw new Error(`Job ${pending} is running or its result is unknown. Check job and provider status. Do not retry automatically. After verification, regenerate manually in Studio.`);
    }
    await this.checkCompleted();
  }

  // A later turn may have recovered an earlier turn's order. Remember both
  // logical operations without claiming or removing another pending receipt.
  async rememberRecovery(jobId: string) {
    if (!this.completed) return;
    await mkdir(path.dirname(this.completed), { recursive: true });
    await writeFile(this.completed, jobId, { mode: 0o600 });
  }

  private async checkCompleted() {
    const done = this.completed && await readJob(this.completed);
    if (done) throw new Error(`Job ${done} already completed. Inspect the node output instead of repeating the request.`);
  }

  async claim(jobId: string) {
    await mkdir(path.dirname(this.pending), { recursive: true });
    try {
      await writeFile(this.pending, jobId, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') await this.check();
      throw error;
    }
    try {
      await this.checkCompleted();
    } catch (error) {
      await this.release();
      throw error;
    }
  }

  async finish() {
    if (this.completed) await rename(this.pending, this.completed);
    else await this.release();
  }

  async release() {
    await rm(this.pending, { force: true });
  }
}
