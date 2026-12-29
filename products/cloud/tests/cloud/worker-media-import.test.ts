import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { UnrecoverableError } from 'bullmq';
import { CloudError } from '../../src/contracts/errors.ts';
import { jobs } from '../../src/db/schema/jobs.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { QUEUE_DEFAULT_JOB_OPTIONS } from '../../src/infra/queues.ts';
import { uploadStagingKey, workspaceBlobKey } from '../../src/infra/storage.ts';
import { libraryStorageLimit } from '../../src/services/shelf-asset-store.ts';
import {
  handleImageThumbnailJob,
  handleUploadCommitJob,
  handleUrlFetchJob,
  safePublicHttpsFetchToFile,
  type MediaIngestDeps,
} from '../../src/workers/media-ingest.ts';
import { logMediaWorkerFailure } from '../../src/workers/media-worker-logging.ts';
import { createFakeDb, InMemoryStorage, JID_A, PID_A, UID_A, WID_A } from './worker-media-fixtures.ts';

describe('worker-media: import failures', () => {
  async function runFailure(
    name: 'url_fetch' | 'upload_commit',
    overrides: Partial<MediaIngestDeps>,
    url = 'https://cdn.example.com/clip.mp4',
  ) {
    const updates: Record<string, unknown>[] = [];
    const tickets: Record<string, unknown>[] = [];
    const events: Record<string, unknown>[] = [];
    const logs: Array<Record<string, unknown> & { error: Record<string, unknown> }> = [];
    const storage = new InMemoryStorage();
    await storage.putObject(uploadStagingKey(WID_A, UID_A), Buffer.from('invalid media'), 'video/mp4');
    const db = createFakeDb({
      selectQueue: [[{ id: UID_A, maxBytes: 1024 }]],
      onUpdate(table, values) {
        (table === jobs ? updates : tickets).push(values as Record<string, unknown>);
        return [];
      },
    });
    const logger = createLogger({ sink: (_, line) => logs.push(JSON.parse(line)) });
    const deps: MediaIngestDeps = {
      db, storage, logger, workerId: 'media-test', isFinalAttempt: false,
      eventBus: { async publish(_channel, event) { events.push(event as Record<string, unknown>); return 1; } },
      ...overrides,
    };
    const payload = { workspaceId: WID_A, jobId: JID_A, name: 'clip.mp4', targetProjectId: PID_A };
    const result = name === 'upload_commit'
      ? handleUploadCommitJob(deps, { ...payload, uploadId: UID_A, purpose: 'library_asset' })
      : handleUrlFetchJob(deps, { ...payload, url, requestId: 'test' });
    const error: unknown = await result.catch((err: unknown) => err);
    assert.ok(error instanceof Error);
    logMediaWorkerFailure(logger, 'media-ingest', { name, id: 'queue-id', data: { jobId: JID_A, requestId: 'test', url } }, error);
    assert.equal(logs.length, 1);
    const [log] = logs;
    assert.equal(log.queue, 'media-ingest');
    assert.equal(log.bullJobId, 'queue-id');
    assert.equal(log.jobId, JID_A);
    assert.equal(log.requestId, 'test');
    assert.equal('url' in log, false);
    assert.equal(log.jobName, name);
    assert.equal(log.msg, 'Media worker job failed');
    const original = error instanceof UnrecoverableError ? error.cause : error;
    assert.ok(original instanceof Error);
    assert.equal(log.error.name, original.name);
    assert.equal(log.error.message, original.message);
    assert.equal(log.error.stack, original.stack);
    assert.equal(log.error.code, 'code' in original ? original.code : undefined);
    const failed = events.filter((event) => event.state === 'failed');
    if (error instanceof UnrecoverableError || overrides.isFinalAttempt) {
      assert.equal(updates.at(-1)?.state, 'failed');
      assert.equal(updates.at(-1)?.failureStage, name);
      assert.ok(updates.at(-1)?.terminalAt instanceof Date);
      if (!overrides.eventBus) {
        assert.equal(failed.length, 2);
        assert.equal(failed[0].errorCode, updates.at(-1)?.errorCode);
        assert.equal(failed[1].type, 'media-ingest-status');
      }
      if (name === 'upload_commit') assert.equal(tickets.at(-1)?.state, 'failed');
    } else {
      assert.equal(updates.at(-1)?.state, 'queued');
      assert.ok(updates.every((update) => !update.terminalAt));
      assert.ok(tickets.every((ticket) => ticket.state !== 'failed'));
      assert.equal(failed.length, 0);
    }
    return { error, log, job: updates.at(-1)! };
  }

  it('stops blocked URLs and unsupported uploads on the first attempt, logging the original refusal at WARN', async () => {
    const blocked = await runFailure('url_fetch', {}, 'https://127.0.0.1/clip.mp4');
    const unsupported = await runFailure('upload_commit', {
      runFfmpegCommand: async () => ({ code: 0, stdout: '{"streams":[]}', stderr: '' }),
    });
    for (const result of [blocked, unsupported]) {
      assert.ok(result.error instanceof UnrecoverableError);
      assert.equal(result.log.level, 'warn');
      assert.equal(result.log.error.code, result.job.errorCode);
    }
    assert.equal(blocked.job.errorCode, 'SSRF_BLOCKED');
    assert.equal(unsupported.job.errorCode, 'INVALID_ARGUMENT');
  });

  it('distinguishes unreadable inputs from killed or resource-starved decoder processes', async () => {
    const invalid = await runFailure('upload_commit', {
      runFfmpegCommand: async () => ({ code: 1, stdout: '', stderr: 'Invalid data found when processing input' }),
    });
    assert.equal(invalid.log.level, 'warn');
    assert.ok(invalid.error instanceof UnrecoverableError);
    for (const result of [{ signal: 'SIGKILL' as const, stderr: '' }, { stderr: 'Cannot allocate memory' }]) {
      const unavailable = await runFailure('upload_commit', {
        runFfmpegCommand: async () => ({ code: 1, stdout: '', ...result }),
      });
      assert.equal(unavailable.log.level, 'error');
      assert.equal(unavailable.error instanceof UnrecoverableError, false);
    }
  });

  it('retries rejected decoder commands and retains their original cause', async () => {
    for (const [binary, code] of [['ffprobe', 'COMMAND_TIMEOUT'], ['ffmpeg', 'ENOENT']]) {
      const cause = Object.assign(new Error('decoder unavailable'), { code });
      const { error, log, job } = await runFailure('upload_commit', {
        runFfmpegCommand: async command => {
          if (command === binary) throw cause;
          const stdout = JSON.stringify({ streams: [{ codec_type: 'audio' }], format: { format_name: 'wav' } });
          return { code: 0, stdout, stderr: '' };
        },
      });
      assert.ok(error instanceof CloudError);
      assert.equal(error.code, 'SERVICE_UNAVAILABLE');
      assert.equal(error.cause, cause);
      assert.equal(error.retryable, true);
      assert.equal(job.state, 'queued');
      assert.equal(log.level, 'error');
    }
  });

  it('keeps a persisted rejection terminal when Redis notifications fail', async () => {
    const published: string[] = [];
    const { error, log, job } = await runFailure('url_fetch', {
      eventBus: { async publish(channel) {
        published.push(channel);
        throw new Error('Redis unavailable');
      } },
    }, 'https://127.0.0.1/clip.mp4');
    assert.equal(new Set(published).size, 2);
    assert.ok(error instanceof UnrecoverableError);
    assert.equal(job.errorCode, 'SSRF_BLOCKED');
    assert.equal(log.level, 'warn');
  });

  it('distinguishes a missing URL host from infrastructure DNS failures and temporary DNS errors', async () => {
    const missing = Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    const rejected = await runFailure('url_fetch', { fetchPublicUrlToFile: async () => { throw missing; } });
    assert.ok(rejected.error instanceof UnrecoverableError);
    assert.equal(rejected.log.level, 'warn');
    assert.equal(rejected.log.error.code, 'ENOTFOUND');

    const storage = new InMemoryStorage();
    storage.getObjectStream = async () => { throw missing; };
    const infra = await runFailure('upload_commit', { storage });
    assert.equal(infra.error, missing);
    assert.equal(infra.log.level, 'error');
    for (const code of ['EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET']) {
      const temporary = Object.assign(new Error(code), { code });
      const result = await runFailure('url_fetch', { fetchPublicUrlToFile: async () => { throw temporary; } });
      assert.equal(result.error, temporary);
      assert.equal(result.log.level, 'error');
    }
  });

  it('stops TLS hostname mismatches only for the user URL', async () => {
    const tls = Object.assign(new Error('Wrong hostname'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
    const rejected = await runFailure('url_fetch', { fetchPublicUrlToFile: async () => { throw tls; } });
    assert.ok(rejected.error instanceof UnrecoverableError);
    assert.equal(rejected.log.level, 'warn');
    assert.equal(rejected.log.errorCode, tls.code);
    const storage = new InMemoryStorage();
    storage.getObjectStream = async () => { throw tls; };
    assert.equal((await runFailure('upload_commit', { storage })).log.level, 'error');
  });

  it('surfaces failed persistence instead of acknowledging a terminal refusal', async () => {
    const failure = new Error('database unavailable');
    const db = createFakeDb({ onUpdate() { throw failure; } });
    await assert.rejects(handleUrlFetchJob({
      db, storage: new InMemoryStorage(), workerId: 'test', logger: createLogger(),
      eventBus: { async publish() { return 1; } },
    }, { workspaceId: WID_A, jobId: JID_A, url: 'https://127.0.0.1/clip.mp4', name: 'clip.mp4', requestId: 'test' }),
      (error: unknown) => error === failure);
  });

  it('uses the real download status to distinguish permanent HTTP errors from retryable responses', async (t) => {
    let status = 404;
    t.mock.method(https, 'get', (_url: URL, _opts: unknown, respond: (res: unknown) => void) => {
      respond({ statusCode: status, resume() {} });
      return { setTimeout() {}, on() {} };
    });
    for (status of [403, 404, 408, 425, 429, 502, 503]) {
      const result = await runFailure('url_fetch', {
        fetchPublicUrlToFile: (url, dest) => safePublicHttpsFetchToFile(url, dest, {
          resolveDns: async () => [{ address: '1.1.1.1', family: 4 }],
        }),
      });
      assert.equal(result.error instanceof UnrecoverableError, status === 403 || status === 404);
      assert.equal(result.log.level, status === 403 || status === 404 ? 'warn' : 'error');
      assert.match(String(result.log.error.message), new RegExp('HTTP ' + status));
    }
  });

  it('keeps DNS failures distinct from address policy refusals with the Fake-IP fallback enabled', async (t) => {
    const lookup = t.mock.method(dns, 'lookup', async () => [{ address: '198.18.0.1', family: 4 }]);
    syncBuiltinESMExports();
    t.after(() => {
      lookup.mock.restore();
      syncBuiltinESMExports();
    });
    let answer: unknown;
    t.mock.method(https, 'get', (_url: URL, _opts: unknown, respond: (res: unknown) => void) => {
      respond(Object.assign(Readable.from([Buffer.from(JSON.stringify(answer))]), { statusCode: 200 }));
      return { setTimeout() {}, on() {} };
    });
    for (const [response, code, level] of [
      [{ Status: 0, Answer: [{ type: 1, data: '127.0.0.1' }] }, 'SSRF_BLOCKED', 'warn'],
      [{ Status: 3 }, 'ENOTFOUND', 'warn'],
      [{ Status: 2 }, 'EAI_AGAIN', 'error'],
    ] as const) {
      answer = response;
      const result = await runFailure('url_fetch', { allowDohFakeIpFallback: true });
      assert.equal(result.log.error.code, code);
      assert.equal(result.log.level, level);
      assert.equal(result.error instanceof UnrecoverableError, level === 'warn');
    }
  });

  it('stops permanent asset and target rejections while honoring explicit retry hints', async () => {
    for (const failure of [
      libraryStorageLimit(),
      new CloudError('ASSET_TOO_LARGE', 'Too large'),
      new CloudError('PROJECT_TRASHED', 'Trashed project'),
      new CloudError('ASSET_VERSION_UNAVAILABLE', 'No parent version'),
      new CloudError('INVALID_PATH', 'Invalid target path'),
    ]) {
      const result = await runFailure('upload_commit', { probeMedia: async () => { throw failure; } });
      assert.ok(result.error instanceof UnrecoverableError);
      assert.equal(result.log.level, 'warn');
      assert.equal(result.job.errorCode, failure.code);
    }
    const conflict = new CloudError('BLOB_GC_IN_PROGRESS', 'Try again', { retryable: true });
    const result = await runFailure('upload_commit', { probeMedia: async () => { throw conflict; } });
    assert.equal(result.error, conflict);
    assert.equal(result.log.level, 'error');
  });

  it('preserves bounded backoff and only publishes a terminal failure after transient attempts run out', async () => {
    const opts = QUEUE_DEFAULT_JOB_OPTIONS['media-ingest'];
    assert.equal(opts.attempts, 3);
    assert.deepEqual(opts.backoff, { type: 'exponential', delay: 2_000 });
    const error = new CloudError('STORAGE_ERROR', 'Storage unavailable', { status: 503 });
    for (const isFinalAttempt of [false, true]) {
      const result = await runFailure('upload_commit', { probeMedia: async () => { throw error; }, isFinalAttempt });
      assert.equal(result.error, error);
      assert.equal(result.log.level, 'error');
      assert.equal(result.job.state, isFinalAttempt ? 'failed' : 'queued');
    }
  });

  it('keeps unexpected failures at ERROR without replaying them or suppressing other worker errors', async () => {
    const result = await runFailure('upload_commit', { probeMedia: async () => { throw new Error('broken invariant'); } });
    assert.ok(result.error instanceof UnrecoverableError);
    assert.equal(result.log.level, 'error');
    const levels: string[] = [];
    const logger = createLogger({ sink: (level) => levels.push(level) });
    logMediaWorkerFailure(logger, 'media-ingest', { name: 'export_archive' }, new UnrecoverableError('unexpected'));
    logMediaWorkerFailure(logger, 'media-generate', { name: 'generate_media' }, new CloudError('INVALID_ARGUMENT', 'bad'));
    assert.deepEqual(levels, ['error', 'error']);
  });
});

it('stops malformed input at the thumbnail decoder but preserves storage and runtime failures', async () => {
  const sha256 = 'a'.repeat(64);
  const storage = new InMemoryStorage();
  await storage.putObject(workspaceBlobKey(WID_A, sha256), Buffer.from('invalid'), 'image/webp');
  const logs: Record<string, unknown>[] = [];
  const logger = createLogger({ sink: (_, line) => logs.push(JSON.parse(line)) });
  const run = async (overrides: Partial<MediaIngestDeps>) => {
    const error: unknown = await handleImageThumbnailJob({
      db: createFakeDb({}), storage, workerId: 'test', logger,
      eventBus: { async publish() { return 1; } },
      probeMedia: async () => ({ modality: 'image', mimeType: 'image/webp', extension: 'webp', sizeBytes: 7 }),
      ...overrides,
    }, { workspaceId: WID_A, blobScope: 'workspace', sha256, width: 32, spec: 'w32' }).catch((err: unknown) => err);
    assert.ok(error instanceof Error);
    logMediaWorkerFailure(logger, 'media-ingest', { name: 'image_thumbnail', id: 'imgthumb' }, error);
    return error;
  };
  const corrupt = new Error('Input file has corrupt header: webp');
  for (const failure of [
    await run({ generateThumbnailBuffer: async () => { throw corrupt; } }),
    await run({ probeMedia: async () => { throw new CloudError('INVALID_ARGUMENT', 'Unsupported media format or dimensions'); } }),
  ]) assert.ok(failure instanceof UnrecoverableError);
  const runtime = new Error('encoder unavailable');
  assert.equal(await run({ generateThumbnailBuffer: async () => { throw runtime; } }), runtime);
  storage.getObjectStream = async () => { throw corrupt; };
  assert.equal(await run({}), corrupt);
  assert.deepEqual(logs.map(log => log.level), ['warn', 'warn', 'error', 'error']);
  assert.equal(logs[0].errorCode, 'INVALID_ARGUMENT');
});
