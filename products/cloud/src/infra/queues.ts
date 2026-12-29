import { setTimeout as sleep } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { DelayedError, Queue, QueueEvents, type Job, type JobsOptions } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  DEFAULT_BLOB_GC_GRACE_SECONDS,
  QUEUE_NAMES,
  blobGcJobSchemas,
  mediaGenerateJobSchemas,
  mediaIngestJobSchemas,
  renderExportJobSchemas,
  type BlobGcJobName,
  type BlobGcPayloadMap,
  type MediaGenerateJobName,
  type MediaGeneratePayloadMap,
  type MediaIngestJobName,
  type MediaIngestPayloadMap,
  type QueueName,
  type RenderExportJobName,
  type RenderExportPayloadMap,
} from '../contracts/jobs.ts';
import type { LensSerializedContext } from '@powerformer/lens/node';
import { createRedisClient } from './redis.ts';

const ingestOptions: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { age: 3_600, count: 1_000 },
  removeOnFail: { age: 86_400, count: 2_000 },
};

export const QUEUE_DEFAULT_JOB_OPTIONS: Readonly<Record<QueueName, JobsOptions>> = {
  [QUEUE_NAMES.mediaIngest]: ingestOptions,
  [QUEUE_NAMES.mcpImageIngest]: ingestOptions,
  // Paid upstream model generations MUST NEVER auto-retry silently.
  [QUEUE_NAMES.mediaGenerate]: {
    attempts: 1,
    removeOnComplete: { age: 3_600, count: 1_000 },
    removeOnFail: { age: 86_400, count: 2_000 },
  },
  // Export renders MUST NEVER auto-replay silently after worker failure.
  [QUEUE_NAMES.renderExport]: {
    attempts: 1,
    removeOnComplete: { age: 3_600, count: 1_000 },
    removeOnFail: { age: 86_400, count: 2_000 },
  },
  [QUEUE_NAMES.blobGc]: {
    attempts: 3,
    backoff: { type: 'fixed', delay: 30_000 },
    removeOnComplete: { age: 86_400, count: 200 },
    removeOnFail: { age: 86_400 * 7, count: 500 },
  },
};

export const TRACE_CARRIER_FIELD = '_trace' as const;

export type QueueTraceCarrier = LensSerializedContext | Readonly<Record<string, unknown>>;

/**
 * Strips the reserved `_trace` correlation envelope from a BullMQ job payload before strict
 * Zod validation, returning both the extracted carrier and the clean business payload.
 */
export function extractTraceCarrier(raw: unknown): {
  carrier: QueueTraceCarrier | null;
  payload: unknown;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { carrier: null, payload: raw };
  }
  const record = raw as Record<string, unknown>;
  if (!(TRACE_CARRIER_FIELD in record)) {
    return { carrier: null, payload: raw };
  }
  const { [TRACE_CARRIER_FIELD]: rawCarrier, ...rest } = record;
  const carrier =
    rawCarrier && typeof rawCarrier === 'object' && !Array.isArray(rawCarrier)
      ? (rawCarrier as QueueTraceCarrier)
      : null;
  return { carrier, payload: rest };
}

/**
 * Attaches a non-empty Lens correlation carrier to a validated job payload under `_trace`
 * without mutating the caller's object.
 */
export function attachTraceCarrier<T extends Record<string, unknown>>(
  payload: T,
  carrier: QueueTraceCarrier | null | undefined,
): T {
  if (!carrier || Object.keys(carrier).length === 0) {
    return payload;
  }
  return { ...payload, [TRACE_CARRIER_FIELD]: carrier };
}

// BullMQ assigns a new data object to each delivery, even for the same job ID.
// Keep ownership local to that object and its validated copy, outside the wire payload.
const uploadDeliveries = new WeakMap<object, {
  assertLock: (inTransaction?: boolean) => Promise<void>;
  claimToken?: string;
}>();

export function uploadDelivery(payload: object) {
  return uploadDeliveries.get(payload);
}

class UnconfirmedUploadLock extends DelayedError {
  recheck!: () => Promise<void>;
}

// The transaction has rolled back before we wait. Replay only its SQL, once,
// including the final token check. A second uncertainty leaves recovery to BullMQ.
export async function retryUploadTransaction<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof UnconfirmedUploadLock)) throw error;
    await error.recheck();
    return run();
  }
}

export function trackUploadDelivery(
  job: Pick<Job, 'name' | 'data' | 'token' | 'processedOn' | 'extendLock'>, duration: number | undefined,
) {
  if (job.name !== 'upload_commit' || !job.data || typeof job.data !== 'object') return;
  const { token } = job;
  let leaseEnd = performance.now() + (duration ?? 0) - Math.max(0, Date.now() - (job.processedOn ?? Date.now()));
  uploadDeliveries.set(job.data, {
    async assertLock(inTransaction = false) {
      if (!token || !duration) throw new DelayedError('Upload lock lost');
      const probe = async (timeout: number) => {
        const start = performance.now();
        let timer: NodeJS.Timeout | undefined;
        try {
          const extended = await Promise.race([
            job.extendLock(token, duration).catch(() => undefined),
            new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), timeout); }),
          ]);
          if (extended === 0) throw new DelayedError('Upload lock lost');
          if (extended !== 1 || performance.now() - start >= timeout) return false;
          leaseEnd = start + duration;
          return true;
        } finally {
          clearTimeout(timer);
        }
      };
      if (await probe(Math.min(2_000, duration / 2))) return;
      // Spend at most half the remaining confirmed lease, counting rollback and
      // backoff. Ignore background renewals until our own token check succeeds.
      const deadline = (performance.now() + leaseEnd) / 2;
      const recheck = async () => {
        for (const delay of [100, 200]) {
          if (performance.now() + delay >= deadline) break;
          await sleep(delay);
          const remaining = deadline - performance.now();
          if (remaining > 0 && await probe(Math.min(2_000, remaining))) return;
        }
        throw new DelayedError('Upload lock unconfirmed');
      };
      if (inTransaction) throw Object.assign(new UnconfirmedUploadLock(), { recheck });
      await recheck();
    },
  });
}

export function validateMediaIngestPayload<K extends MediaIngestJobName>(
  name: K,
  payload: unknown,
): MediaIngestPayloadMap[K] {
  const parsed = mediaIngestJobSchemas[name].parse(extractTraceCarrier(payload).payload) as MediaIngestPayloadMap[K];
  if (name === 'upload_commit' && payload && typeof payload === 'object') {
    const delivery = uploadDeliveries.get(payload);
    if (delivery) uploadDeliveries.set(parsed, delivery);
  }
  return parsed;
}

export function validateMediaGeneratePayload<K extends MediaGenerateJobName>(
  name: K,
  payload: unknown,
): MediaGeneratePayloadMap[K] {
  return mediaGenerateJobSchemas[name].parse(extractTraceCarrier(payload).payload) as MediaGeneratePayloadMap[K];
}

export function validateRenderExportPayload<K extends RenderExportJobName>(
  name: K,
  payload: unknown,
): RenderExportPayloadMap[K] {
  return renderExportJobSchemas[name].parse(extractTraceCarrier(payload).payload) as RenderExportPayloadMap[K];
}

export function validateBlobGcPayload<K extends BlobGcJobName>(
  name: K,
  payload: unknown,
): BlobGcPayloadMap[K] {
  return blobGcJobSchemas[name].parse(extractTraceCarrier(payload).payload) as BlobGcPayloadMap[K];
}

export function buildRenderThumbnailJobId(
  workspaceId: string,
  projectId: string,
  cacheKey: string,
): string {
  // BullMQ v5 rejects custom jobIds containing ':'.
  return `thumb__${workspaceId}__${projectId}__${cacheKey}`;
}

/** One record job per trailer run, so a repeated enqueue of the same run is deduplicated (OPEND-6533). */
export function gameTrailerRecordJobId(runId: string): string {
  // BullMQ v5 rejects custom jobIds containing ':'.
  return `trailer__${runId}`;
}

export function buildCatalogFilmstripJobId(
  formatVersion: number,
  templateBakeHash: string,
): string {
  // BullMQ v5 rejects custom jobIds containing ':'.
  return `catfilm__v${formatVersion}__${templateBakeHash}`;
}

/**
 * Returns true if any higher-priority user render job (`export_render` or `render_thumbnail`,
 * i.e. anything other than background `bake_catalog_filmstrips`) is waiting to be dequeued on
 * `render-export`. Used by active multi-composition catalog bakes to cooperatively yield the
 * single render slot between compositions.
 */
export async function hasWaitingUserRenderWork(
  queue: Pick<Queue, 'getWaiting' | 'getPrioritized'>,
): Promise<boolean> {
  try {
    const [waiting, prioritized] = await Promise.all([
      queue.getWaiting(0, 4),
      queue.getPrioritized(0, 0),
    ]);
    if (waiting.some((job) => Boolean(job) && job.name !== 'bake_catalog_filmstrips')) {
      return true;
    }
    if (prioritized.some((job) => Boolean(job) && job.name !== 'bake_catalog_filmstrips')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function buildPreviewProxyJobId(workspaceId: string, sha256: string): string {
  // BullMQ v5 rejects custom jobIds containing ':'.
  return `proxy__${workspaceId}__${sha256}`;
}

export function buildMediaProbeJobId(workspaceId: string, sha256: string): string {
  return `probe__${workspaceId}__${sha256}`;
}

export function buildImageThumbnailJobId(workspaceId: string, sha256: string, spec: string): string {
  return `imgthumb__${workspaceId}__${sha256}__${spec}`;
}

/**
 * One `shelf_index` job per file content at a revision: a retried index of the same delivery is processed once,
 * while a file reverted to earlier content at a later revision is indexed again.
 */
export function buildShelfIndexJobId(workspaceId: string, projectId: string, path: string, etag: string, revision: string): string {
  const key = createHash('sha256').update(JSON.stringify([workspaceId, projectId, path, etag, revision])).digest('hex');
  return `shelfidx__${key}`;
}

/** One `library_move` job per version: reads while it is queued or running add nothing. */
export function buildLibraryMoveJobId(workspaceId: string, versionId: string): string {
  return `libmove__${workspaceId}__${versionId}`;
}

export function buildLibraryCopyJobId(workspaceId: string, sourceId: string): string {
  return `libcopy__${workspaceId}__${sourceId}`;
}

/**
 * Retries of a `library_copy` job (OPEND-6773): about an hour in all, so a Shelf restart or rollout does not keep a
 * committed project upload out of the library. Nothing else queues the copy again once it fails.
 */
export const LIBRARY_COPY_JOB_OPTIONS = {
  attempts: 8,
  backoff: { type: 'exponential', delay: 30_000 },
} as const satisfies JobsOptions;

/**
 * Retries of an `export_archive` job: about an hour in all (30s -> 32m exponential backoff), so transient storage or
 * Shelf hiccups heal automatically without exposing retry actions to Agents. Permanent failures throw
 * `UnrecoverableError` to stop immediately.
 */
export const EXPORT_ARCHIVE_JOB_OPTIONS = {
  attempts: 8,
  backoff: { type: 'exponential', delay: 30_000 },
} as const satisfies JobsOptions;

export function buildVideoSpriteJobId(workspaceId: string, sha256: string): string {
  return `sprite__${workspaceId}__${sha256}`;
}

export function buildWaveformPeaksJobId(workspaceId: string, sha256: string): string {
  return `waveform__${workspaceId}__${sha256}`;
}

/**
 * One `extract_asset_read` job per pinned version and selection: a repeated read attaches to the job still
 * running, or reuses the previews of the one that finished, instead of decoding the same frames again.
 */
export function buildAssetReadJobId(workspaceId: string, versionId: string, selection: unknown): string {
  const key = createHash('sha256').update(JSON.stringify(selection)).digest('hex').slice(0, 16);
  return `read__${workspaceId}__${versionId}__${key}`;
}

/** One `export_archive` job per export: a retry after a failure, or after a lost reply, runs the same save again. */
export function buildExportArchiveJobId(archiveJobId: string): string {
  return `exportarchive__${archiveJobId}`;
}

/** One background S3 pre-unpack job per Prism game publication across all API replicas. */
export function buildPrismGameSyncJobId(environment: string, publicationId: string): string {
  return `prismsync__${environment}__${publicationId}`;
}

const DERIVED_DEDUPE_JOB_PREFIXES = ['probe__', 'imgthumb__', 'sprite__', 'waveform__', 'proxy__'] as const;

function isDerivedDedupeJobId(jobId: string | undefined): boolean {
  return Boolean(jobId && DERIVED_DEDUPE_JOB_PREFIXES.some((prefix) => jobId.startsWith(prefix)));
}

/** Retained states that a re-enqueue clears; a finished asset read or Prism sync keeps its result. */
function staleRetainedStates(jobId: string | undefined): string[] {
  if (isDerivedDedupeJobId(jobId) || jobId?.startsWith('exportarchive__')) return ['completed', 'failed'];
  return jobId?.startsWith('read__') || jobId?.startsWith('prismsync__') ? ['failed'] : [];
}

function defaultMediaIngestPriority(name: MediaIngestJobName): number {
  switch (name) {
    case 'upload_commit':
    case 'url_fetch':
    case 'export_archive':
      return 1;
    case 'media_probe':
      return 2;
    case 'image_thumbnail':
      return 3;
    case 'generate_video_sprite':
    case 'extract_waveform_peaks':
      return 4;
    case 'freeze_frame':
    case 'extract_asset_read':
    case 'inline_video_preview':
    case 'loudness_normalize':
      return 5;
    case 'shelf_index':
    case 'index_chat_outputs':
      return 6;
    case 'library_copy':
      return 7;
    case 'library_move':
      return 8;
    case 'generate_preview_proxy':
    case 'sync_prism_game_bundles':
      return 10;
  }
}

export interface QueueServiceOptions {
  /** Optional provider returning a Lens correlation carrier attached to every enqueued job under `_trace`. */
  readonly getTraceCarrier?: () => QueueTraceCarrier | null | undefined;
}

const MAX_MEDIA_INGEST_WAITERS = 256;

export class QueueService {
  readonly mediaIngest: Queue;
  readonly mcpImageIngest: Queue;
  readonly mediaGenerate: Queue;
  readonly renderExport: Queue;
  readonly blobGc: Queue;
  private readonly redisUrl: string;
  private readonly connection: Redis;
  private readonly getTraceCarrier?: () => QueueTraceCarrier | null | undefined;
  private mediaIngestEvents?: { events: QueueEvents; close: () => Promise<void> };

  constructor(redisUrl: string, options: QueueServiceOptions = {}) {
    this.redisUrl = redisUrl;
    this.getTraceCarrier = options.getTraceCarrier;
    this.connection = createRedisClient(redisUrl, 'bullmq');

    this.mediaIngest = new Queue(QUEUE_NAMES.mediaIngest, {
      connection: this.connection,
      defaultJobOptions: QUEUE_DEFAULT_JOB_OPTIONS[QUEUE_NAMES.mediaIngest],
    });
    this.mcpImageIngest = new Queue(QUEUE_NAMES.mcpImageIngest, {
      connection: this.connection,
      defaultJobOptions: QUEUE_DEFAULT_JOB_OPTIONS[QUEUE_NAMES.mcpImageIngest],
    });
    this.mediaGenerate = new Queue(QUEUE_NAMES.mediaGenerate, {
      connection: this.connection,
      defaultJobOptions: QUEUE_DEFAULT_JOB_OPTIONS[QUEUE_NAMES.mediaGenerate],
    });
    this.renderExport = new Queue(QUEUE_NAMES.renderExport, {
      connection: this.connection,
      defaultJobOptions: QUEUE_DEFAULT_JOB_OPTIONS[QUEUE_NAMES.renderExport],
    });
    this.blobGc = new Queue(QUEUE_NAMES.blobGc, {
      connection: this.connection,
      defaultJobOptions: QUEUE_DEFAULT_JOB_OPTIONS[QUEUE_NAMES.blobGc],
    });
  }

  async enqueueMediaIngest<K extends MediaIngestJobName>(
    name: K,
    payload: MediaIngestPayloadMap[K],
    options?: JobsOptions,
  ) {
    const validated = validateMediaIngestPayload(name, payload);
    // Workers predating image validation must never claim these commits.
    const queue = name === 'upload_commit' && 'mcpImage' in validated && validated.mcpImage
      ? this.mcpImageIngest : this.mediaIngest;
    const defaultJobId =
      name === 'sync_prism_game_bundles'
        ? (() => {
            const sync = validated as MediaIngestPayloadMap['sync_prism_game_bundles'];
            return buildPrismGameSyncJobId(sync.environment, sync.publicationId);
          })()
        : name === 'generate_preview_proxy'
        ? (() => {
            const proxy = validated as MediaIngestPayloadMap['generate_preview_proxy'];
            return buildPreviewProxyJobId(proxy.workspaceId, proxy.sha256);
          })()
        : name === 'media_probe'
          ? (() => {
              const probe = validated as MediaIngestPayloadMap['media_probe'];
              return buildMediaProbeJobId(probe.workspaceId, probe.sha256);
            })()
          : name === 'image_thumbnail'
            ? (() => {
                const thumb = validated as MediaIngestPayloadMap['image_thumbnail'];
                return buildImageThumbnailJobId(thumb.workspaceId, thumb.sha256, thumb.spec);
              })()
            : name === 'generate_video_sprite'
              ? (() => {
                  const sprite = validated as MediaIngestPayloadMap['generate_video_sprite'];
                  return buildVideoSpriteJobId(sprite.workspaceId, sprite.sha256);
                })()
              : name === 'extract_waveform_peaks'
                ? (() => {
                    const wave = validated as MediaIngestPayloadMap['extract_waveform_peaks'];
                    return buildWaveformPeaksJobId(wave.workspaceId, wave.sha256);
                  })()
                : name === 'shelf_index'
                  ? (() => {
                      const index = validated as MediaIngestPayloadMap['shelf_index'];
                      return buildShelfIndexJobId(index.workspaceId, index.projectId, index.path, index.etag, index.revision);
                    })()
                : name === 'library_move'
                  ? (() => {
                      const move = validated as MediaIngestPayloadMap['library_move'];
                      return buildLibraryMoveJobId(move.workspaceId, move.versionId);
                    })()
                : name === 'export_archive'
                  ? buildExportArchiveJobId((validated as MediaIngestPayloadMap['export_archive']).jobId)
                : name === 'library_copy'
                  ? (() => {
                      const copy = validated as MediaIngestPayloadMap['library_copy'];
                      return buildLibraryCopyJobId(copy.workspaceId, copy.sourceId);
                    })()
                : 'jobId' in validated && typeof validated.jobId === 'string'
                  ? validated.jobId
                  : undefined;
    const jobId = options?.jobId ?? defaultJobId;
    // BullMQ silently ignores add() when a terminal job with the same custom jobId is still retained.
    // Clear stale terminal jobs on explicit re-enqueue while keeping active/waiting jobs deduplicated.
    const staleStates = staleRetainedStates(jobId);
    if (jobId && staleStates.length) {
      const existing = await queue.getJob(jobId).catch(() => undefined);
      if (existing) {
        const state = await existing.getState().catch(() => null);
        if (state && staleStates.includes(state)) {
          await existing.remove().catch(() => {});
        }
      }
    }
    const defaultPriority = defaultMediaIngestPriority(name);
    return queue.add(name, attachTraceCarrier(validated, this.getTraceCarrier?.()), {
      priority: defaultPriority,
      ...(name === 'library_copy' ? LIBRARY_COPY_JOB_OPTIONS : {}),
      ...(name === 'export_archive' ? EXPORT_ARCHIVE_JOB_OPTIONS : {}),
      ...options,
      ...(jobId ? { jobId } : {}),
    });
  }

  async enqueueMediaGenerate<K extends MediaGenerateJobName>(
    name: K,
    payload: MediaGeneratePayloadMap[K],
    options?: JobsOptions,
  ) {
    const validated = validateMediaGeneratePayload(name, payload);
    const jobId = options?.jobId ?? validated.jobId;
    if (
      (name === 'retry_save_generation' || name === 'resume_generation') &&
      typeof this.mediaGenerate.getJob === 'function'
    ) {
      const existing = await this.mediaGenerate.getJob(jobId).catch(() => undefined);
      if (existing) {
        const state = await existing.getState().catch(() => null);
        if (state === 'completed' || state === 'failed') {
          await existing.remove().catch(() => {});
        }
      }
    }
    return this.mediaGenerate.add(name, attachTraceCarrier(validated, this.getTraceCarrier?.()), {
      ...(name === 'retry_save_generation' || name === 'resume_generation' ? { priority: 0 } : {}),
      ...options,
      jobId,
      attempts: 1,
    });
  }

  async enqueueRenderExport<K extends RenderExportJobName>(
    name: K,
    payload: RenderExportPayloadMap[K],
    options?: JobsOptions,
  ) {
    const validated = validateRenderExportPayload(name, payload);
    const defaultJobId =
      name === 'export_render'
        ? (validated as RenderExportPayloadMap['export_render']).jobId
        : name === 'render_thumbnail'
          ? buildRenderThumbnailJobId(
              (validated as RenderExportPayloadMap['render_thumbnail']).workspaceId,
              (validated as RenderExportPayloadMap['render_thumbnail']).projectId,
              (validated as RenderExportPayloadMap['render_thumbnail']).cacheKey,
            )
          : (name === 'game_trailer_record' || name === 'game_trailer_scoped')
            ? gameTrailerRecordJobId((validated as RenderExportPayloadMap['game_trailer_record']).runId)
            : buildCatalogFilmstripJobId(
                (validated as RenderExportPayloadMap['bake_catalog_filmstrips']).formatVersion,
                (validated as RenderExportPayloadMap['bake_catalog_filmstrips']).templateBakeHash,
              );
    // Give export renders highest priority (1), user thumbnails (5), and background catalog
    // filmstrip pre-baking lowest priority (10) so queued user work is always dequeued ahead
    // of waiting bakes (active multi-scene bakes also cooperatively yield between compositions).
    const defaultPriority =
      name === 'export_render' ? 1 : name === 'render_thumbnail' || (name === 'game_trailer_record' || name === 'game_trailer_scoped') ? 5 : 10;
    const jobId = options?.jobId ?? defaultJobId;
    // Allow explicit re-enqueue after a completed/failed catalog filmstrip job expires cooldown,
    // while preserving active/waiting deduplication.
    if (name === 'bake_catalog_filmstrips') {
      const existing = await this.renderExport.getJob(jobId).catch(() => undefined);
      if (existing) {
        const state = await existing.getState().catch(() => null);
        if (state === 'completed' || state === 'failed') {
          await existing.remove().catch(() => {});
        }
      }
    }
    return this.renderExport.add(name, attachTraceCarrier(validated, this.getTraceCarrier?.()), {
      priority: defaultPriority,
      ...options,
      jobId,
      attempts: 1,
    });
  }

  async enqueueBlobGc<K extends BlobGcJobName>(
    name: K,
    payload: BlobGcPayloadMap[K],
    options?: JobsOptions,
  ) {
    const validated = validateBlobGcPayload(name, payload);
    return this.blobGc.add(name, attachTraceCarrier(validated, this.getTraceCarrier?.()), options);
  }

  async scheduleBlobGcRepeatable(graceSeconds: number = DEFAULT_BLOB_GC_GRACE_SECONDS): Promise<void> {
    await this.blobGc.upsertJobScheduler(
      'text-revision-checkpoints', { every: 5_000 },
      { name: 'create_text_checkpoints', data: validateBlobGcPayload('create_text_checkpoints', {}) },
    );
    await this.blobGc.upsertJobScheduler(
      'blob-gc-sweep-unreferenced',
      { every: 15 * 60_000 },
      {
        name: 'sweep_unreferenced_blobs',
        data: validateBlobGcPayload('sweep_unreferenced_blobs', { batchSize: 500, graceSeconds }),
      },
    );
    await this.blobGc.upsertJobScheduler(
      'blob-gc-sweep-uploads',
      { every: 15 * 60_000 },
      {
        name: 'sweep_expired_uploads',
        data: validateBlobGcPayload('sweep_expired_uploads', { batchSize: 500 }),
      },
    );
    await this.blobGc.upsertJobScheduler(
      'blob-gc-sweep-receipts',
      { every: 60 * 60_000 },
      {
        name: 'sweep_expired_receipts',
        data: validateBlobGcPayload('sweep_expired_receipts', { batchSize: 1000 }),
      },
    );
  }

  createQueueEvents(queueName: QueueName): { events: QueueEvents; close: () => Promise<void> } {
    const eventsConnection = createRedisClient(this.redisUrl, 'bullmq');
    const events = new QueueEvents(queueName, { connection: eventsConnection });
    return {
      events,
      close: async () => {
        await events.close();
        await eventsConnection.quit();
      },
    };
  }

  /**
   * Waits for a media-ingest job this process just queued and returns its result. One QueueEvents
   * subscription is shared by every waiter; `ttlMs` bounds the wait and removes its listeners.
   */
  async waitForMediaIngestJob<T>(job: Job, ttlMs: number): Promise<T> {
    if (!this.mediaIngestEvents) {
      this.mediaIngestEvents = this.createQueueEvents(QUEUE_NAMES.mediaIngest);
      // Every concurrent waiter adds listeners to the queue and the shared subscription.
      this.mediaIngest.setMaxListeners(Math.max(this.mediaIngest.getMaxListeners(), MAX_MEDIA_INGEST_WAITERS));
      this.mediaIngestEvents.events.setMaxListeners(Math.max(this.mediaIngestEvents.events.getMaxListeners(), MAX_MEDIA_INGEST_WAITERS));
    }
    await this.mediaIngestEvents.events.waitUntilReady();
    return (await job.waitUntilFinished(this.mediaIngestEvents.events, ttlMs)) as T;
  }

  // Older producers placed MCP uploads on media-ingest. A live delivery on
  // either queue protects the staged object, including during a rolling upgrade.
  async uploadDeliveryState(jobId: string): Promise<'pending' | 'failed' | 'missing'> {
    let failed = false;
    for (const queue of [this.mediaIngest, this.mcpImageIngest]) {
      const job = await queue.getJob(jobId);
      if (!job) continue;
      if (job.name !== 'upload_commit' || await job.getState() !== 'failed') return 'pending';
      failed = true;
    }
    return failed ? 'failed' : 'missing';
  }

  async shelfIndexPayload(jobId: string): Promise<MediaIngestPayloadMap['shelf_index'] | undefined> {
    const job = await this.mediaIngest.getJob(jobId);
    if (job?.name !== 'shelf_index') return undefined;
    const parsed = mediaIngestJobSchemas.shelf_index.safeParse(extractTraceCarrier(job.data).payload);
    return parsed.success ? parsed.data : undefined;
  }

  /** Inspect a retained index job without waiting, clearing it, or exposing worker errors. */
  async shelfIndexState(jobId: string): Promise<
    | 'pending' | 'worker_failed' | 'not_media' | 'deleted' | 'version_unavailable' | undefined
    | { assetId: string; versionId: string }
  > {
    const job = await this.mediaIngest.getJob(jobId);
    if (!job || job.name !== 'shelf_index') return undefined;
    const state = await job.getState();
    if (state === 'failed') return 'worker_failed';
    const result = job.returnvalue;
    if (state !== 'completed' || !result) return 'pending';
    if (result.status === 'skipped') {
      const reason = result.reason;
      if (reason === 'superseded' || reason === 'same_content') return 'version_unavailable';
      if (reason === 'not_media' || reason === 'deleted') return reason;
    }
    // Expose only the version written or reused at this path. Availability still requires a library lookup.
    if ((result.status === 'indexed' || (result.status === 'skipped' && result.reason === 'unchanged'))
      && typeof result.assetId === 'string' && typeof result.versionId === 'string') {
      return { assetId: result.assetId, versionId: result.versionId };
    }
    return 'pending';
  }

  /** Removes a finished media-ingest job so the next enqueue with its jobId runs again. */
  async removeFinishedMediaIngestJob(jobId: string): Promise<void> {
    const job = await this.mediaIngest.getJob(jobId);
    const state = await job?.getState();
    if (state === 'completed' || state === 'failed') await job!.remove();
  }

  async close(): Promise<void> {
    await this.mediaIngestEvents?.close().catch(() => {});
    await Promise.allSettled([
      this.mediaIngest.close(),
      this.mcpImageIngest.close(),
      this.mediaGenerate.close(),
      this.renderExport.close(),
      this.blobGc.close(),
    ]);
    await this.connection.quit();
  }
}
