import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { beforeEach, describe, it } from 'node:test';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { JobCancelEvent, RenderWorkerHealth } from '../../src/contracts/events.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';
import { jobs } from '../../src/db/schema/jobs.ts';
import { createApiApp, type ApiEventBusPort, type ApiQueuesPort } from '../../src/entrypoints/api.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { cancelChannel } from '../../src/infra/redis.ts';
import { workspaceBlobKey } from '../../src/infra/storage.ts';
import {
  MOTION_EXPORT_OUTCOMES,
  MOTION_RENDER_QUEUE_WAIT_BUCKETS_SECONDS,
  computeQueueWaitSeconds,
  initMotionExportMetrics,
  metricsRegistry,
  recordMotionExportOutcome,
  recordMotionRenderQueueWait,
  renderPrometheusMetrics,
  resetMetricsForTests,
} from '../../src/observability/metrics.ts';
import { createExportRoutes } from '../../src/routes/exports.ts';
import { McpToolDispatcher } from '../../src/mcp/tool-dispatcher.ts';
import { ExportService } from '../../src/services/export-service.ts';
import { createStudioRenderRoutes } from '../../src/studio/routes/render.ts';
import { processExportRenderJob, reconcileStalledExportRenderFailure } from '../../src/workers/render-export.ts';

const WID = '11111111-1111-4111-8111-111111111111';
const PID = '22222222-2222-4222-8222-222222222222';
const VID = '33333333-3333-4333-8333-333333333333';
const UID = '44444444-4444-4444-8444-444444444444';
const REV = 'a'.repeat(64);
const SILENT_LOGGER = createLogger({ level: 'error' });

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

async function getOutcomeCount(outcome: string, surface = 'cloud'): Promise<number | undefined> {
  const families = await metricsRegistry.getMetricsAsJSON();
  const metric = families.find((f) => f.name === 'opengame_motion_export_outcomes_total');
  return metric?.values.find((entry) => entry.labels.outcome === outcome && entry.labels.surface === surface)?.value;
}

async function getWaitHistogramSummary(surface = 'cloud'): Promise<{
  count: number;
  sum: number;
  buckets: Record<string, number>;
}> {
  const families = await metricsRegistry.getMetricsAsJSON();
  const metric = families.find((f) => f.name === 'opengame_motion_render_queue_wait_seconds');
  let count = 0;
  let sum = 0;
  const buckets: Record<string, number> = {};
  for (const entry of metric?.values ?? []) {
    if (entry.labels.surface !== surface) continue;
    const metricName = (entry as { metricName?: string }).metricName;
    if (metricName === 'opengame_motion_render_queue_wait_seconds_count') count = entry.value;
    else if (metricName === 'opengame_motion_render_queue_wait_seconds_sum') sum = entry.value;
    else if (metricName === 'opengame_motion_render_queue_wait_seconds_bucket') {
      buckets[String(entry.labels.le)] = entry.value;
    }
  }
  return { count, sum, buckets };
}

class MemoryStorage implements StoragePort {
  readonly objects = new Map<string, Buffer>();
  async putObject(
    key: string,
    body: Buffer | Uint8Array | Readable | string,
    _contentType: string,
  ): Promise<void> {
    if (typeof body === 'string') {
      this.objects.set(key, Buffer.from(body, 'utf8'));
    } else if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
      this.objects.set(key, Buffer.from(body));
    } else {
      const chunks: Buffer[] = [];
      for await (const chunk of body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      this.objects.set(key, Buffer.concat(chunks));
    }
  }
  async putBlobIfAbsent(key: string, body: Buffer, contentType: string): Promise<{ uploaded: boolean }> {
    const existed = this.objects.has(key);
    if (!existed) await this.putObject(key, body, contentType);
    return { uploaded: !existed };
  }
  async copyObject(sourceKey: string, destinationKey: string): Promise<void> {
    const src = this.objects.get(sourceKey);
    if (!src) throw new Error(`Missing ${sourceKey}`);
    this.objects.set(destinationKey, Buffer.from(src));
  }
  async getObjectBuffer(key: string): Promise<Buffer> {
    const buf = this.objects.get(key);
    if (!buf) throw new Error(`Missing ${key}`);
    return buf;
  }
  async getObjectStream(key: string) {
    const buf = this.objects.get(key);
    if (!buf) throw new Error(`Missing ${key}`);
    return { stream: Readable.from([buf]), contentLength: buf.byteLength };
  }
  async headObject(key: string) {
    const buf = this.objects.get(key);
    return buf ? { contentLength: buf.byteLength } : null;
  }
  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }
  async deletePrefix(): Promise<number> {
    return 0;
  }
  async presignPut(): Promise<string> {
    return 'https://s3.invalid/put';
  }
  async presignGet(): Promise<string> {
    return 'https://s3.invalid/get';
  }
  async createMultipartUpload(): Promise<{ uploadId: string }> {
    return { uploadId: 'upload-1' };
  }
  async presignUploadPart(): Promise<string> {
    return 'https://s3.invalid/part';
  }
  async listUploadedParts() {
    return [];
  }
  async completeMultipartUpload(): Promise<void> {}
  async abortMultipartUpload(): Promise<void> {}
  async ensureBucketAndCors(): Promise<void> {}
}

class MemoryEventBus {
  readonly published: Array<{ channel: string; payload: unknown }> = [];
  private readonly listeners = new Map<string, Set<(payload: unknown, channel: string) => void>>();
  async publish(channel: string, payload: unknown): Promise<number> {
    this.published.push({ channel, payload });
    const set = this.listeners.get(channel);
    if (!set) return 0;
    for (const fn of set) fn(payload, channel);
    return set.size;
  }
  async subscribe(channel: string, listener: (payload: unknown, channel: string) => void): Promise<() => Promise<void>> {
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
    }
    set.add(listener);
    return async () => {
      set?.delete(listener);
    };
  }
  async publishRenderWorkerHealth(_health: RenderWorkerHealth): Promise<void> {}
  async getRenderWorkersHealth(): Promise<RenderWorkerHealth[]> {
    return [];
  }
}

function makeQueryChain<T>(resolveValue: () => Promise<T>, methods: readonly string[]): unknown {
  const target: Record<string, unknown> = {};
  const chain: Record<string, unknown> = new Proxy(target, {
    get(_t, prop) {
      if (prop === 'then') {
        const p = resolveValue();
        return p.then.bind(p);
      }
      if (typeof prop === 'string' && methods.includes(prop)) {
        return () => chain;
      }
      return undefined;
    },
  });
  return chain;
}

function createFakeRenderDb(snapshotFiles: unknown[], onUpdate: (values: Record<string, unknown>) => unknown[]): Database {
  const exec: Record<string, unknown> = {
    select: () => makeQueryChain(() => Promise.resolve(snapshotFiles), ['from', 'where', 'limit']),
    insert: () => ({
      values: () => makeQueryChain(() => Promise.resolve([]), ['onConflictDoNothing', 'returning']),
    }),
    update: (table: unknown) => ({
      set(values: Record<string, unknown>) {
        const run = () => {
          if (table === jobs) return Promise.resolve(onUpdate(values));
          return Promise.resolve([]);
        };
        return makeQueryChain(run, ['where', 'returning']);
      },
    }),
  };
  return exec as unknown as Database;
}

function makeAuth(): AuthContext {
  return {
    userId: UID,
    appUserId: UID,
    workspaceId: WID,
    role: 'owner',
    scopes: ['projects:read', 'projects:write', 'exports:write', 'assets:write'],
    authMode: 'dev',
    authMethod: 'session_cookie',
    entry: 'web',
  };
}

describe('OPEND-8290 Motion render queue wait & export active cancellation metrics', () => {
  beforeEach(() => {
    resetMetricsForTests();
  });

  it('pre-initializes bounded outcomes at startup, clamps clock skew, and excludes synthetic traffic', async (t) => {
    const runtimeRoot = await mkdtemp(path.join(os.tmpdir(), 'og-8290-init-'));
    t.after(() => rm(runtimeRoot, { recursive: true, force: true }));

    createApiApp({
      config: parseConfig({
        NODE_ENV: 'development',
        WORKER_ROLE: 'api',
        APP_PRODUCT: 'opengame',
        APP_DEPLOYMENT_MODE: 'cloud',
        AUTH_MODE: 'dev',
        MODEL_GATEWAY_MODE: 'mock',
        DATABASE_URL: 'postgres://127.0.0.1:5432/openmotion',
        REDIS_URL: 'redis://127.0.0.1:6379',
        S3_ENDPOINT: 'http://127.0.0.1:9000',
        S3_BUCKET: 'openmotion',
      }),
      db: {} as unknown as Database,
      storage: new MemoryStorage(),
      queues: {} as unknown as ApiQueuesPort,
      eventBus: {
        publish: async () => 0,
        subscribe: async () => async () => {},
        checkHealth: async () => true,
      } as unknown as ApiEventBusPort,
      runtimeRoot,
      disableWelcomeBootstrap: true,
    });

    const text = await renderPrometheusMetrics();
    for (const outcome of MOTION_EXPORT_OUTCOMES) {
      assert.ok(
        text.includes(`opengame_motion_export_outcomes_total{outcome="${outcome}",surface="cloud"} 0`),
        `expected pre-initialized zero baseline for outcome=${outcome}`,
      );
    }

    // Verify required queue wait histogram buckets cover 10/30/60/120/180/300/600s plus >600s for P0 (>600s) alerting.
    for (const bucket of [10, 30, 60, 120, 180, 300, 600, 900, 1800]) {
      assert.ok((MOTION_RENDER_QUEUE_WAIT_BUCKETS_SECONDS as readonly number[]).includes(bucket));
    }

    // Worker startup zero-initializes the queue wait histogram so the very first render is not dropped by increase()/rate().
    initMotionExportMetrics('cloud', { includeQueueWait: true });
    const workerBootText = await renderPrometheusMetrics();
    assert.ok(workerBootText.includes('opengame_motion_render_queue_wait_seconds_count{surface="cloud"} 0'));
    assert.ok(workerBootText.includes('opengame_motion_render_queue_wait_seconds_bucket{le="900",surface="cloud"} 0'));

    // An observation above 600s lands in the finite 900s bucket so histogram_quantile(0.95, ...) can exceed 600s.
    assert.equal(recordMotionRenderQueueWait({ waitSeconds: 750, surface: 'cloud' }), true);
    const waitOver600 = await getWaitHistogramSummary('cloud');
    assert.equal(waitOver600.buckets['600'], 0);
    assert.equal(waitOver600.buckets['900'], 1);

    // Clock rollback/skew clamps to 0; missing timestamps return null.
    const t0 = new Date('2026-12-22T10:00:00.000Z');
    const tPlus45 = new Date('2026-12-22T10:00:45.000Z');
    const tMinus5 = new Date('2026-12-22T09:59:55.000Z');
    assert.equal(computeQueueWaitSeconds(t0, tPlus45), 45);
    assert.equal(computeQueueWaitSeconds(t0, tMinus5), 0);
    assert.equal(computeQueueWaitSeconds(null, tPlus45), null);
    assert.equal(computeQueueWaitSeconds(t0, undefined), null);

    // Synthetic traffic never increments histogram or outcome counter.
    assert.equal(recordMotionRenderQueueWait({ waitSeconds: 45, surface: 'cloud', synthetic: true }), false);
    assert.equal(recordMotionExportOutcome({ outcome: 'user_cancelled', surface: 'cloud', synthetic: true }), false);
    assert.equal((await getWaitHistogramSummary('cloud')).count, 1);
    assert.equal(await getOutcomeCount('user_cancelled', 'cloud'), 0);

    // Real negative value clamps to 0; NaN is ignored.
    assert.equal(recordMotionRenderQueueWait({ waitSeconds: -12, surface: 'cloud' }), true);
    assert.equal(recordMotionRenderQueueWait({ waitSeconds: Number.NaN, surface: 'cloud' }), false);
    const waitAfter = await getWaitHistogramSummary('cloud');
    assert.equal(waitAfter.count, 2);
    assert.equal(waitAfter.sum, 750);
    assert.equal(waitAfter.buckets['1'], 1);
  });

  it('observes queue wait once on claim, skips duplicate redelivery and synthetic jobs, and records mutually exclusive worker outcomes', async (t) => {
    initMotionExportMetrics('cloud');
    const tmpBase = await mkdtemp(path.join(os.tmpdir(), 'og-8290-worker-'));
    t.after(() => rm(tmpBase, { recursive: true, force: true }));

    const storage = new MemoryStorage();
    const html = '<html><body><div data-composition-id="main">Motion</div></body></html>';
    const htmlSha = sha256(html);
    await storage.putObject(workspaceBlobKey(WID, htmlSha), html, 'text/html');
    const snapshotRows = [
      { path: 'index.html', blobScope: 'workspace', sha256: htmlSha, sizeBytes: html.length, mimeType: 'text/html' },
    ];
    const fakeMp4 = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypisom'), Buffer.alloc(64, 9)]);

    const basePayload = {
      workspaceId: WID,
      projectId: PID,
      versionId: VID,
      revision: REV,
      outputName: 'clip.mp4',
      format: 'mp4' as const,
      phase1: true,
    };

    // 1. Completed job queued 125s ago -> queue wait observed in <=180s bucket + outcome=completed (1).
    const jidOk = randomUUID();
    const dbOk = createFakeRenderDb(snapshotRows, (vals) => {
      if (vals.state === 'running') {
        const startedAt = vals.startedAt as Date;
        return [{ id: jidOk, createdAt: new Date(startedAt.getTime() - 125_000), startedAt, inputPayload: {} }];
      }
      return [{ id: jidOk }];
    });
    const okRes = await processExportRenderJob(
      {
        db: dbOk,
        storage,
        eventBus: new MemoryEventBus(),
        logger: SILENT_LOGGER,
        workerId: 'render-1',
        surface: 'cloud',
        tmpBaseDir: tmpBase,
        runRenderCommand: async (_rt, _dir, args) => {
          await writeFile(args[args.indexOf('--output') + 1], fakeMp4);
          return { code: 0, stdout: '', stderr: '' };
        },
        extractExpectationFn: async () => ({ width: 1280, height: 720, fps: 30, duration: 2, audio: 'silent' }),
        verifyExportFn: async (outFile, expected) => ({
          scope: 'technical',
          status: 'passed',
          file: outFile,
          sha256: sha256(fakeMp4),
          expected,
          checks: [],
          remainingChecks: [],
        }),
      },
      { ...basePayload, jobId: jidOk },
    );
    assert.equal(okRes.state, 'completed');
    assert.equal(await getOutcomeCount('completed'), 1);
    const wait1 = await getWaitHistogramSummary();
    assert.equal(wait1.count, 1);
    assert.equal(wait1.buckets['120'], 0);
    assert.equal(wait1.buckets['180'], 1);

    // 2. Duplicate delivery (not queued -> empty claim) -> zero queue wait and zero outcome increment.
    const dbDuplicate = createFakeRenderDb(snapshotRows, () => []);
    const dupRes = await processExportRenderJob(
      {
        db: dbDuplicate,
        storage,
        eventBus: new MemoryEventBus(),
        logger: SILENT_LOGGER,
        workerId: 'render-1',
        surface: 'cloud',
        tmpBaseDir: tmpBase,
      },
      { ...basePayload, jobId: jidOk },
    );
    assert.equal(dupRes.skipped, true);
    assert.equal((await getWaitHistogramSummary()).count, 1);
    assert.equal(await getOutcomeCount('completed'), 1);

    // 3. Running job cancelled by user via cancelChannel -> outcome=user_cancelled (1), NOT failed.
    const jidCancel = randomUUID();
    const cancelBus = new MemoryEventBus();
    const dbCancel = createFakeRenderDb(snapshotRows, (vals) => {
      if (vals.state === 'running') {
        const startedAt = vals.startedAt as Date;
        return [{ id: jidCancel, createdAt: new Date(startedAt.getTime() - 25_000), startedAt, inputPayload: {} }];
      }
      return [{ id: jidCancel }];
    });
    await assert.rejects(() =>
      processExportRenderJob(
        {
          db: dbCancel,
          storage,
          eventBus: cancelBus,
          logger: SILENT_LOGGER,
          workerId: 'render-1',
          surface: 'cloud',
          tmpBaseDir: tmpBase,
          runRenderCommand: async (_rt, _dir, _args, opts) => {
            setTimeout(() => {
              void cancelBus.publish(cancelChannel(jidCancel), {
                jobId: jidCancel,
                workspaceId: WID,
                requestedAt: Date.now(),
                cancelReason: 'user_cancelled',
              } satisfies JobCancelEvent);
            }, 5);
            return new Promise((_resolve, reject) => {
              opts.signal?.addEventListener('abort', () => reject(new Error('COMMAND_CANCELLED')), { once: true });
            });
          },
        },
        { ...basePayload, jobId: jidCancel },
      ),
    );
    assert.equal(await getOutcomeCount('user_cancelled'), 1);
    assert.equal(await getOutcomeCount('failed'), 0);

    // 4. Running job timed out (COMMAND_TIMEOUT) -> outcome=timeout (1), NOT failed or user_cancelled.
    const jidTimeout = randomUUID();
    const dbTimeout = createFakeRenderDb(snapshotRows, (vals) => {
      if (vals.state === 'running') {
        const startedAt = vals.startedAt as Date;
        return [{ id: jidTimeout, createdAt: new Date(startedAt.getTime() - 10_000), startedAt, inputPayload: {} }];
      }
      return [{ id: jidTimeout }];
    });
    await assert.rejects(() =>
      processExportRenderJob(
        {
          db: dbTimeout,
          storage,
          eventBus: new MemoryEventBus(),
          logger: SILENT_LOGGER,
          workerId: 'render-1',
          surface: 'cloud',
          tmpBaseDir: tmpBase,
          runRenderCommand: async () => {
            throw Object.assign(new Error('render timeout'), { code: 'COMMAND_TIMEOUT' });
          },
        },
        { ...basePayload, jobId: jidTimeout },
      ),
    );
    assert.equal(await getOutcomeCount('timeout'), 1);
    assert.equal(await getOutcomeCount('failed'), 0);
    assert.equal(await getOutcomeCount('user_cancelled'), 1);

    // 5. Running job fails with non-zero exit -> outcome=failed (1).
    const jidFail = randomUUID();
    const dbFail = createFakeRenderDb(snapshotRows, (vals) => {
      if (vals.state === 'running') {
        const startedAt = vals.startedAt as Date;
        return [{ id: jidFail, createdAt: new Date(startedAt.getTime() - 5_000), startedAt, inputPayload: {} }];
      }
      return [{ id: jidFail }];
    });
    await assert.rejects(() =>
      processExportRenderJob(
        {
          db: dbFail,
          storage,
          eventBus: new MemoryEventBus(),
          logger: SILENT_LOGGER,
          workerId: 'render-1',
          surface: 'cloud',
          tmpBaseDir: tmpBase,
          runRenderCommand: async () => ({ code: 1, stdout: '', stderr: 'Chromium crashed' }),
        },
        { ...basePayload, jobId: jidFail },
      ),
    );
    assert.equal(await getOutcomeCount('failed'), 1);

    // 5b. Running job cancelled while uploading (completed CAS returns 0 rows, cancelling -> cancelled returns PG cancelReason).
    const jidUploadRace = randomUUID();
    const dbUploadRace = createFakeRenderDb(snapshotRows, (vals) => {
      if (vals.state === 'running') {
        const startedAt = vals.startedAt as Date;
        return [{ id: jidUploadRace, createdAt: new Date(startedAt.getTime() - 12_000), startedAt, inputPayload: {} }];
      }
      if (vals.state === 'completed') return [];
      // Even without Redis pub/sub delivery, PG-persisted cancelReason ('page_unload') classifies as system_cancelled.
      return [{ id: jidUploadRace, resultJson: { cancelReason: 'page_unload' } }];
    });
    const uploadRaceRes = await processExportRenderJob(
      {
        db: dbUploadRace,
        storage,
        eventBus: new MemoryEventBus(),
        logger: SILENT_LOGGER,
        workerId: 'render-1',
        surface: 'cloud',
        tmpBaseDir: tmpBase,
        runRenderCommand: async (_rt, _dir, args) => {
          await writeFile(args[args.indexOf('--output') + 1], fakeMp4);
          return { code: 0, stdout: '', stderr: '' };
        },
        extractExpectationFn: async () => ({ width: 1280, height: 720, fps: 30, duration: 2, audio: 'silent' }),
        verifyExportFn: async (outFile, expected) => ({
          scope: 'technical',
          status: 'passed',
          file: outFile,
          sha256: sha256(fakeMp4),
          expected,
          checks: [],
          remainingChecks: [],
        }),
      },
      { ...basePayload, jobId: jidUploadRace },
    );
    assert.equal(uploadRaceRes.state, 'cancelled');
    assert.equal(await getOutcomeCount('system_cancelled'), 1);
    assert.equal(await getOutcomeCount('user_cancelled'), 1);
    assert.equal(await getOutcomeCount('completed'), 1);

    // 5c. Running job cancelled with explicit cancelReason='system_timeout' maps to timeout, not user_cancelled.
    const jidSysTimeoutCancel = randomUUID();
    const sysTimeoutBus = new MemoryEventBus();
    const dbSysTimeoutCancel = createFakeRenderDb(snapshotRows, (vals) => {
      if (vals.state === 'running') {
        const startedAt = vals.startedAt as Date;
        return [{ id: jidSysTimeoutCancel, createdAt: new Date(startedAt.getTime() - 3_000), startedAt, inputPayload: {} }];
      }
      return [{ id: jidSysTimeoutCancel }];
    });
    await assert.rejects(() =>
      processExportRenderJob(
        {
          db: dbSysTimeoutCancel,
          storage,
          eventBus: sysTimeoutBus,
          logger: SILENT_LOGGER,
          workerId: 'render-1',
          surface: 'cloud',
          tmpBaseDir: tmpBase,
          runRenderCommand: async (_rt, _dir, _args, opts) => {
            setTimeout(() => {
              void sysTimeoutBus.publish(cancelChannel(jidSysTimeoutCancel), {
                jobId: jidSysTimeoutCancel,
                workspaceId: WID,
                requestedAt: Date.now(),
                cancelReason: 'system_timeout',
              } satisfies JobCancelEvent);
            }, 5);
            return new Promise((_resolve, reject) => {
              opts.signal?.addEventListener('abort', () => reject(new Error('COMMAND_CANCELLED')), { once: true });
            });
          },
        },
        { ...basePayload, jobId: jidSysTimeoutCancel },
      ),
    );
    assert.equal(await getOutcomeCount('timeout'), 2);
    assert.equal(await getOutcomeCount('user_cancelled'), 1);

    // 5d. Persisted `cancelling` row + throwing render without abort signal (dropped/delayed Redis cancel event)
    //     must finalize as `cancelled` using persisted `resultJson.cancelReason`, NOT overwrite as `failed`/`timeout`.
    const jidCancellingThrow = randomUUID();
    const cancellingThrowBus = new MemoryEventBus();
    const cancellingThrowStates: Array<string> = [];
    let renderStartedBeforeCancel = false;
    const dbCancellingThrow = createFakeRenderDb(snapshotRows, (vals) => {
      if (typeof vals.state === 'string') cancellingThrowStates.push(vals.state);
      if (vals.state === 'running') {
        const startedAt = vals.startedAt as Date;
        return [{ id: jidCancellingThrow, createdAt: new Date(startedAt.getTime() - 4_000), startedAt, inputPayload: {} }];
      }
      // Allow pre-render stage checkpoints (`hydrating`, `rendering`) while job is still `running`.
      if (vals.state === undefined) return [{ id: jidCancellingThrow }];
      // Once rendering started, API moved DB row to `cancelling`, so `failed` CAS (`state='running'`) matches 0 rows.
      if (vals.state === 'failed') return [];
      // The fallback `state='cancelling'` -> `cancelled` CAS succeeds and returns persisted cancelReason.
      if (vals.state === 'cancelled') {
        return [{ id: jidCancellingThrow, resultJson: { cancelReason: 'user_cancelled' } }];
      }
      return [];
    });
    await assert.rejects(() =>
      processExportRenderJob(
        {
          db: dbCancellingThrow,
          storage,
          eventBus: cancellingThrowBus,
          logger: SILENT_LOGGER,
          workerId: 'render-1',
          surface: 'cloud',
          tmpBaseDir: tmpBase,
          runRenderCommand: async () => {
            renderStartedBeforeCancel = true;
            throw Object.assign(new Error('Chromium exited unexpectedly'), { code: 'COMMAND_TIMEOUT' });
          },
        },
        { ...basePayload, jobId: jidCancellingThrow },
      ),
    );
    assert.equal(renderStartedBeforeCancel, true);
    assert.deepEqual(cancellingThrowStates.slice(-2), ['failed', 'cancelled']);
    assert.equal((cancellingThrowBus.published.at(-1)?.payload as { state?: string } | undefined)?.state, 'cancelled');
    assert.equal(await getOutcomeCount('user_cancelled'), 2);
    assert.equal(await getOutcomeCount('failed'), 1);
    assert.equal(await getOutcomeCount('timeout'), 2);

    // 6. Synthetic job (payload.isSynthetic=true) -> skipped completely from both queue wait and outcomes.
    const waitCountBeforeSynth = (await getWaitHistogramSummary()).count;
    const jidSynth = randomUUID();
    const dbSynth = createFakeRenderDb(snapshotRows, (vals) => {
      if (vals.state === 'running') {
        const startedAt = vals.startedAt as Date;
        return [{ id: jidSynth, createdAt: new Date(startedAt.getTime() - 200_000), startedAt, inputPayload: { isSynthetic: true } }];
      }
      return [{ id: jidSynth }];
    });
    await processExportRenderJob(
      {
        db: dbSynth,
        storage,
        eventBus: new MemoryEventBus(),
        logger: SILENT_LOGGER,
        workerId: 'render-1',
        surface: 'cloud',
        tmpBaseDir: tmpBase,
        runRenderCommand: async (_rt, _dir, args) => {
          await writeFile(args[args.indexOf('--output') + 1], fakeMp4);
          return { code: 0, stdout: '', stderr: '' };
        },
        extractExpectationFn: async () => ({ width: 1280, height: 720, fps: 30, duration: 2, audio: 'silent' }),
        verifyExportFn: async (outFile, expected) => ({
          scope: 'technical',
          status: 'passed',
          file: outFile,
          sha256: sha256(fakeMp4),
          expected,
          checks: [],
          remainingChecks: [],
        }),
      },
      { ...basePayload, jobId: jidSynth, isSynthetic: true },
    );
    assert.equal((await getWaitHistogramSummary()).count, waitCountBeforeSynth);
    assert.equal(await getOutcomeCount('completed'), 1);
  });

  it('prevents double-counting on idempotent cancel retries and respects cancel_reason and synthetic flag in ExportService & Studio routes', async () => {
    initMotionExportMetrics('cloud');
    const auth = makeAuth();
    const storage = new MemoryStorage();
    const eventBus = new MemoryEventBus();

    // Stateful fake DB for ExportService cancelExport: queued -> cancelled -> repeated cancel is no-op.
    const jidQueued = randomUUID();
    let jobRow: Record<string, unknown> = {
      id: jidQueued,
      workspaceId: WID,
      projectId: PID,
      kind: 'export_render',
      state: 'queued',
      stage: 'queued',
      progress: 0,
      versionId: VID,
      revision: REV,
      requestId: null,
      idempotencyKey: null,
      inputPayload: { outputName: 'q.mp4', format: 'mp4', compositionPath: 'index.html' },
      resultJson: null,
      errorCode: null,
      errorMessage: null,
      createdAt: new Date(),
      startedAt: null,
      terminalAt: null,
      deletedAt: null,
      updatedAt: new Date(),
    };
    const makeStatefulExportDb = (): Database => {
      const txApi: Record<string, unknown> = {
        select: () => makeQueryChain(() => Promise.resolve([jobRow]), ['from', 'where', 'for', 'limit']),
        update: () => ({
          set(values: Record<string, unknown>) {
            const run = () => {
              jobRow = { ...jobRow, ...values };
              return Promise.resolve([jobRow]);
            };
            return makeQueryChain(run, ['where', 'returning']);
          },
        }),
      };
      return {
        ...txApi,
        transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(txApi),
      } as unknown as Database;
    };

    const cancelMarkers: boolean[] = [];
    const exportSvc = new ExportService({
      db: makeStatefulExportDb(),
      cloudTracking: {
        trackExportFinished(actor: { isSynthetic?: boolean }) {
          cancelMarkers.push(actor.isSynthetic === true);
          return true;
        },
      } as never,
      storage,
      eventBus,
      surface: 'cloud',
      queues: {
        enqueueRenderExport: async () => ({}) as never,
        enqueueMediaIngest: async () => ({}) as never,
        renderExport: { getJob: async () => null } as never,
      },
    });
    const exportRoutes = createExportRoutes({
      exportService: exportSvc,
      getAuth: () => auth,
      isSynthetic: (c) => c.req.header('x-od-synthetic') === '1',
    });

    // First cancel with Content-Type: application/json and empty body (no Content-Length) stays backward-compatible.
    const r1 = await exportRoutes.request(`http://localhost/exports/${jidQueued}/cancel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    });
    assert.equal(r1.status, 200);
    assert.equal(await getOutcomeCount('user_cancelled'), 1);

    // Second cancel (idempotent replay on already cancelled job) must NOT increment again.
    const r2 = await exportRoutes.request(`http://localhost/exports/${jidQueued}/cancel`, { method: 'POST' });
    assert.equal(r2.status, 200);
    assert.equal(await getOutcomeCount('user_cancelled'), 1);

    // Running job cancel with a live worker moves to 'cancelling', persists cancelReason in PG, and defers counting to worker-render.
    const liveEventBus = new MemoryEventBus();
    liveEventBus.getRenderWorkersHealth = async () => [
      { workerId: 'render-live-1', ffmpeg: true, ffprobe: true, chromium: true, concurrency: 1, activeJobs: 1, updatedAt: Date.now() },
    ];
    const liveExportSvc = new ExportService({
      db: makeStatefulExportDb(),
      storage,
      eventBus: liveEventBus,
      surface: 'cloud',
      queues: {
        enqueueRenderExport: async () => ({}) as never,
        enqueueMediaIngest: async () => ({}) as never,
        renderExport: { getJob: async () => null } as never,
      },
    });
    const liveExportRoutes = createExportRoutes({
      exportService: liveExportSvc,
      getAuth: () => auth,
      isSynthetic: (c) => c.req.header('x-od-synthetic') === '1',
    });
    jobRow = { ...jobRow, id: randomUUID(), state: 'running', stage: 'rendering', workerId: 'render-live-1', resultJson: null, terminalAt: null };
    const rRun1 = await liveExportRoutes.request(`http://localhost/exports/${jobRow.id}/cancel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cancel_reason: 'page_unload' }),
    });
    assert.equal(rRun1.status, 200);
    assert.equal(jobRow.state, 'cancelling');
    assert.deepEqual(jobRow.resultJson, { cancelReason: 'page_unload' });
    assert.equal(await getOutcomeCount('user_cancelled'), 1);

    // Dead-worker cancel via ExportService finalizes cancelled immediately using persisted cancelReason without losing outcome.
    const deadSvcRes = await exportRoutes.request(`http://localhost/exports/${jobRow.id}/cancel`, { method: 'POST' });
    assert.equal(deadSvcRes.status, 200);
    assert.equal(jobRow.state, 'cancelled');
    assert.equal(await getOutcomeCount('system_cancelled'), 1);
    assert.equal(await getOutcomeCount('user_cancelled'), 1);

    // Queued cancel with explicit cancel_reason=page_unload records system_cancelled (never inflates user_cancelled).
    jobRow = { ...jobRow, id: randomUUID(), state: 'queued', stage: 'queued', resultJson: null, terminalAt: null };
    const rUnload = await exportRoutes.request(`http://localhost/exports/${jobRow.id}/cancel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cancel_reason: 'page_unload' }),
    });
    assert.equal(rUnload.status, 200);
    assert.equal(await getOutcomeCount('system_cancelled'), 2);
    assert.equal(await getOutcomeCount('user_cancelled'), 1);

    // Stalled worker-render OOM reconciliation marks running -> failed and cancelling -> cancelled once, and no-ops when already terminal.
    const jidStalled = randomUUID();
    let stalledState: 'running' | 'cancelling' | 'failed' | 'cancelled' = 'running';
    const stalledDb = createFakeRenderDb([], (vals) => {
      if (stalledState === 'running' && vals.state === 'failed') {
        stalledState = 'failed';
        return [{ id: jidStalled, projectId: PID, inputPayload: {} }];
      }
      if (stalledState === 'cancelling' && vals.state === 'cancelled') {
        stalledState = 'cancelled';
        return [{ id: jidStalled, projectId: PID, inputPayload: {}, resultJson: { cancelReason: 'system_timeout' } }];
      }
      return [];
    });
    assert.equal(
      await reconcileStalledExportRenderFailure({ db: stalledDb, eventBus, jobId: jidStalled, workspaceId: WID, surface: 'cloud' }),
      'failed',
    );
    assert.equal(await getOutcomeCount('failed'), 1);
    // Repeated stalled callback on already-terminal job is a no-op (zero double-count).
    assert.equal(
      await reconcileStalledExportRenderFailure({ db: stalledDb, eventBus, jobId: jidStalled, workspaceId: WID, surface: 'cloud' }),
      'noop',
    );
    assert.equal(await getOutcomeCount('failed'), 1);
    // Cancelling job whose worker stalled honors persisted cancelReason ('system_timeout' -> timeout).
    stalledState = 'cancelling';
    assert.equal(
      await reconcileStalledExportRenderFailure({ db: stalledDb, eventBus, jobId: jidStalled, workspaceId: WID, surface: 'cloud' }),
      'cancelled',
    );
    assert.equal(await getOutcomeCount('timeout'), 1);

    // Synthetic cancel on queued job must NOT increment any counter.
    jobRow = { ...jobRow, id: randomUUID(), state: 'queued', stage: 'queued', terminalAt: null };
    const rSynth = await exportRoutes.request(`http://localhost/exports/${jobRow.id}/cancel`, {
      method: 'POST',
      headers: { 'x-od-synthetic': '1' },
    });
    assert.equal(rSynth.status, 200);
    assert.equal(await getOutcomeCount('user_cancelled'), 1);
    assert.deepEqual(cancelMarkers, [false, false, true]);

    // A regular cancellation request must also preserve the synthetic marker from the queued job.
    jobRow = { ...jobRow, id: randomUUID(), state: 'queued', inputPayload: { isSynthetic: true }, resultJson: null };
    assert.equal((await exportRoutes.request(`http://localhost/exports/${jobRow.id}/cancel`, { method: 'POST' })).status, 200);
    assert.deepEqual(cancelMarkers, [false, false, true, true]);

    // Studio render route CAS guard: when queued CAS loses to concurrent worker claim, zero outcome increment.
    const jidRace = randomUUID();
    let selectCall = 0;
    const raceDb: Record<string, unknown> = {
      select: () =>
        makeQueryChain(() => {
          selectCall += 1;
          const row = {
            ...jobRow,
            id: jidRace,
            state: selectCall === 1 ? 'queued' : 'running',
            stage: selectCall === 1 ? 'queued' : 'rendering',
            inputPayload: { outputName: 'race.mp4' },
          };
          return Promise.resolve([row]);
        }, ['from', 'where', 'limit']),
      update: () => ({
        set(values: Record<string, unknown>) {
          const run = () => {
            // Queued -> cancelled CAS fails (0 rows returned); running -> cancelling succeeds (1 row).
            if (values.state === 'cancelled') return Promise.resolve([]);
            return Promise.resolve([{ id: jidRace }]);
          };
          return makeQueryChain(run, ['where', 'returning']);
        },
      }),
    };
    const studioRenderApp = createStudioRenderRoutes({
      db: raceDb as unknown as Database,
      storage,
      eventBus: eventBus as never,
      workspace: {} as never,
      files: {} as never,
      history: {} as never,
      assetNames: {} as never,
      resolveAuth: () => auth,
      surface: 'cloud',
    });
    const raceRes = await studioRenderApp.request(`http://localhost/api/render/${jidRace}/cancel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cancel_reason: 'user_cancelled' }),
    });
    assert.equal(raceRes.status, 200);
    const raceBody = (await raceRes.json()) as { state: string };
    assert.equal(raceBody.state, 'cancelling');
    // Worker now owns terminal outcome; API did NOT double-count user_cancelled.
    assert.equal(await getOutcomeCount('user_cancelled'), 1);

    // Dead-worker cancel on a running job finalizes cancelled once and stays idempotent on replay.
    const jidDead = randomUUID();
    let deadState: 'running' | 'cancelled' = 'running';
    const deadDb: Record<string, unknown> = {
      select: () =>
        makeQueryChain(
          () =>
            Promise.resolve([
              {
                ...jobRow,
                id: jidDead,
                state: deadState,
                stage: deadState,
                workerId: 'dead-worker-1',
                inputPayload: { outputName: 'dead.mp4' },
              },
            ]),
          ['from', 'where', 'limit'],
        ),
      update: () => ({
        set(values: Record<string, unknown>) {
          const run = () => {
            if (deadState === 'running' && values.state === 'cancelled') {
              deadState = 'cancelled';
              return Promise.resolve([{ id: jidDead }]);
            }
            return Promise.resolve([]);
          };
          return makeQueryChain(run, ['where', 'returning']);
        },
      }),
    };
    const deadStudioApp = createStudioRenderRoutes({
      db: deadDb as unknown as Database,
      storage,
      eventBus: eventBus as never,
      workspace: {} as never,
      files: {} as never,
      history: {} as never,
      assetNames: {} as never,
      resolveAuth: () => auth,
      surface: 'cloud',
    });
    assert.equal((await deadStudioApp.request(`http://localhost/api/render/${jidDead}/cancel`, { method: 'POST' })).status, 200);
    assert.equal(await getOutcomeCount('user_cancelled'), 2);
    assert.equal((await deadStudioApp.request(`http://localhost/api/render/${jidDead}/cancel`, { method: 'POST' })).status, 200);
    assert.equal(await getOutcomeCount('user_cancelled'), 2);

    // MCP tool dispatcher forwards synthetic flag to exportRequest and exportCancel (P1-4).
    const mcpCalls: Array<{ op: string; synthetic?: boolean }> = [];
    const dispatcher = new McpToolDispatcher(
      parseConfig({
        NODE_ENV: 'development',
        WORKER_ROLE: 'api',
        APP_PRODUCT: 'opengame',
        APP_DEPLOYMENT_MODE: 'cloud',
        AUTH_MODE: 'dev',
        MODEL_GATEWAY_MODE: 'mock',
        DATABASE_URL: 'postgres://127.0.0.1:5432/openmotion',
        REDIS_URL: 'redis://127.0.0.1:6379',
        S3_ENDPOINT: 'http://127.0.0.1:9000',
        S3_BUCKET: 'openmotion',
      }),
      {
        exports: {
          async exportRequest(_auth, _args, meta) {
            mcpCalls.push({ op: 'request', synthetic: meta?.synthetic });
            return { ok: true };
          },
          async exportCancel(_auth, _args, meta) {
            mcpCalls.push({ op: 'cancel', synthetic: meta?.synthetic });
            return { ok: true };
          },
        },
      },
    );
    const mcpAuth: AuthContext = {
      ...auth,
      scopes: ['projects:read', 'projects:write', 'exports:write', 'assets:write', 'mcp:tools'],
      authMethod: 'pat',
      entry: 'mcp',
    };
    await dispatcher.dispatch('openmotion_export_request', { projectId: PID, requestId: 'req-synth-1' }, {
      auth: mcpAuth,
      supportsMcpAppsUi: false,
      synthetic: true,
    });
    await dispatcher.dispatch('openmotion_export_cancel', { projectId: PID, requestId: 'req-synth-2', jobId: jidQueued }, {
      auth: mcpAuth,
      supportsMcpAppsUi: false,
      synthetic: true,
    });
    assert.deepEqual(mcpCalls, [
      { op: 'request', synthetic: true },
      { op: 'cancel', synthetic: true },
    ]);

    // Ensure zero high-cardinality labels leaked into Prometheus output.
    const promText = await renderPrometheusMetrics();
    assert.ok(!promText.includes(jidQueued));
    assert.ok(!promText.includes(jidRace));
    assert.ok(!promText.includes(PID));
    assert.ok(!promText.includes(UID));
  });
});
