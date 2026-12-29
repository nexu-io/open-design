type Job = {
  controller: AbortController;
  result: Promise<Buffer>;
  waiters: number;
  start: () => void;
};

// The HTTP signal belongs to one consumer. Only the last consumer can cancel
// the shared encode, including when the job is still waiting for a slot.
export class ThumbnailQueue {
  private pending = new Map<string, Job>();
  private waiting = new Set<() => void>();
  private running = 0;

  async run(key: string, signal: AbortSignal, encode: (signal: AbortSignal) => Promise<Buffer>) {
    signal.throwIfAborted();
    const job = this.pending.get(key) ?? this.schedule(key, encode);
    job.waiters++;
    const cancelled = Promise.withResolvers<never>();
    const abort = () => {
      cancelled.reject(signal.reason);
      if (--job.waiters === 0) {
        this.waiting.delete(job.start);
        if (this.pending.get(key) === job) this.pending.delete(key);
        job.controller.abort();
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      return await Promise.race([job.result, cancelled.promise]);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  private schedule(key: string, encode: (signal: AbortSignal) => Promise<Buffer>) {
    const { promise, resolve, reject } = Promise.withResolvers<Buffer>();
    const controller = new AbortController();
    const job: Job = {
      controller, result: promise, waiters: 0,
      start: () => {
        this.running++;
        void encode(controller.signal).then(resolve, reject).finally(() => {
          if (this.pending.get(key) === job) this.pending.delete(key);
          this.running--;
          this.drain();
        });
      },
    };
    this.pending.set(key, job);
    this.waiting.add(job.start);
    this.drain();
    return job;
  }

  private drain() {
    for (const start of this.waiting) {
      if (this.running >= 2) break;
      this.waiting.delete(start);
      start();
    }
  }
}
