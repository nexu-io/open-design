import { runtimeEnv } from '../../../shared/runtime-env.ts';
import { createLogger } from '../../infra/logger.ts';
import {
  previewBuildDuration, previewCacheOversize, previewDocumentBytes, previewFontFallback,
} from '../../observability/metrics.ts';

const PREVIEW_CACHE_TTL_MS = 10 * 60_000;
const logger = createLogger();

type Result = PreviewDocument | null;
interface Job {
  result: Promise<Result>;
  start: () => void;
  waiters: number;
}

export interface PreviewDocument {
  readonly html: string;
  readonly revision: string;
  readonly templateBase: string;
  readonly fontFallback?: boolean;
}

export class PreviewBuildBusy extends Error {}

/** Per API process. Active builds share their promise; completed HTML has a separate byte budget. */
export class PreviewDocumentCache {
  private readonly pending = new Map<string, Job>();
  private readonly documents = new Map<string, { doc: PreviewDocument; bytes: number; expiresAt: number }>();
  private bytes = 0;

  private readonly maxBytes: number;
  private readonly maxBuilds: number;
  private readonly maxWaiting: number;
  private readonly waiting = new Set<Job>();
  private warnAfter = 0;
  private active = 0;

  constructor(maxBytes = 64 * 1024 * 1024, maxBuilds = runtimeEnv.previewMaxBuilds(logger.warn), maxWaiting = 128) {
    this.maxBytes = maxBytes;
    this.maxBuilds = maxBuilds;
    this.maxWaiting = maxWaiting;
  }

  get(variant: string, revision: string, build: () => Promise<Result>, signal?: AbortSignal): Promise<Result> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const key = JSON.stringify([variant, revision]);
    const hit = this.lookup(key);
    if (hit) return Promise.resolve(hit);
    const existing = this.pending.get(key);
    if (existing) return this.subscribe(key, existing, signal);
    if (this.active >= this.maxBuilds && this.waiting.size >= this.maxWaiting) throw new PreviewBuildBusy();
    const { promise, resolve, reject } = Promise.withResolvers<Result>();
    const job = { result: promise, start: () => this.run(key, revision, build).then(resolve, reject), waiters: 0 };
    this.pending.set(key, job);
    const result = this.subscribe(key, job, signal);
    if (this.active < this.maxBuilds) job.start();
    else this.waiting.add(job);
    return result;
  }

  /** Synchronous scene extraction shares the byte budget but needs no compiler slot. */
  getScene(variant: string, master: PreviewDocument, file: string,
    extract: (html: string, file: string) => string | null): Result {
    const key = JSON.stringify([variant, master.revision, file]);
    const hit = master.fontFallback ? undefined : this.lookup(key);
    if (hit) return hit;
    const html = extract(master.html, file);
    if (html === null) return null;
    const scene = { ...master, html };
    if (!master.fontFallback) this.store(key, scene, Buffer.byteLength(html));
    return scene;
  }

  private lookup(key: string): PreviewDocument | undefined {
    const hit = this.documents.get(key);
    if (hit) {
      this.documents.delete(key);
      if (Date.now() < hit.expiresAt) {
        this.documents.set(key, hit);
        return hit.doc;
      }
      this.bytes -= hit.bytes;
    }
    return undefined;
  }

  private subscribe(key: string, job: Job, signal?: AbortSignal): Promise<Result> {
    job.waiters++;
    if (!signal) return job.result;
    return new Promise((resolve, reject) => {
      const abort = () => {
        if (--job.waiters === 0 && this.waiting.delete(job)) this.pending.delete(key);
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      job.result.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  }

  private async run(key: string, revision: string, build: () => Promise<Result>): Promise<Result> {
    this.active++;
    const stop = previewBuildDuration.startTimer();
    try {
      const doc = await build();
      if (doc) {
        const bytes = Buffer.byteLength(doc.html);
        previewDocumentBytes.observe(bytes);
        if (doc.fontFallback) previewFontFallback.inc();
        else if (doc.revision === revision) this.store(key, doc, bytes);
      }
      return doc;
    } finally {
      stop();
      this.pending.delete(key);
      this.active--;
      const next = this.waiting.values().next().value;
      if (next) {
        this.waiting.delete(next);
        next.start();
      }
    }
  }

  private store(key: string, doc: PreviewDocument, htmlBytes: number): void {
    const bytes = htmlBytes + Buffer.byteLength(doc.templateBase) + Buffer.byteLength(key) + 256;
    if (bytes > this.maxBytes) {
      previewCacheOversize.inc();
      const now = Date.now();
      if (now >= this.warnAfter) {
        this.warnAfter = now + 60_000;
        logger.warn('Preview document exceeds cache budget', { bytes, maxBytes: this.maxBytes });
      }
      return;
    }
    for (const [oldKey, old] of this.documents) {
      if (this.bytes + bytes <= this.maxBytes) break;
      this.documents.delete(oldKey);
      this.bytes -= old.bytes;
    }
    this.documents.set(key, { doc, bytes, expiresAt: Date.now() + PREVIEW_CACHE_TTL_MS });
    this.bytes += bytes;
  }
}
