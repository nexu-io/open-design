import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { it } from 'node:test';
import { UnrecoverableError, type Worker } from 'bullmq';
import { drizzle } from 'drizzle-orm/node-postgres';
import { QUEUE_NAMES, type MediaIngestPayloadMap } from '../../src/contracts/jobs.ts';
import type { Database } from '../../src/db/client.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { jobChannel, type RedisEventBus } from '../../src/infra/redis.ts';
import { handleLoudnessNormalizeJob } from '../../src/workers/media-ingest.ts';
import { attachMediaWorkerFailureHandlers } from '../../src/workers/media-worker-logging.ts';
import { buildProjectApiPath } from '../../studio/src/utils/projectRouting.ts';
import { registerProjectGsapCases } from './project-gsap-cases.ts';
import type { createStudioTestEnv } from './studio-diskless.test.ts';

export function registerStudioSaveCases(createEnv: typeof createStudioTestEnv) {
  registerProjectGsapCases(createEnv);
  async function loudnessRoute() {
    const env = createEnv();
    const { projectId } = await env.workspace.createProject(env.auth, { title: 'Audio' });
    const sourcePath = 'assets/clip.wav';
    await env.files.commitChanges(env.auth, { projectId, source: 'studio', summary: 'Audio',
      ops: [{ op: 'upsert_binary', path: sourcePath, data: Buffer.from('audio'), mimeType: 'audio/wav' }] });
    const post = (clip?: unknown) => env.studioApp.request(buildProjectApiPath(projectId, '/loudness/normalize'), {
      method: 'POST', body: JSON.stringify({ sourcePath, clip }),
    });
    return { env, post };
  }

  it('validates clip windows and forwards them to the loudness worker', async () => {
    const { env, post } = await loudnessRoute();
    const clip = { mediaStart: 3, duration: 2, playbackRate: 2, volume: 0.5 };
    const limit = Math.floor(Number.MAX_SAFE_INTEGER / 1e6);
    for (const invalid of [
      { duration: 0 }, { playbackRate: -1 }, { mediaStart: -1 }, { volume: -1 },
      { duration: Number.MAX_VALUE }, { mediaStart: limit - 3 }, { duration: Number.MIN_VALUE, playbackRate: 0.1 },
    ])
      assert.equal((await post({ ...clip, ...invalid })).status, 400);
    for (const input of [undefined, clip, { ...clip, duration: null }, { ...clip, mediaStart: limit - 4 }]) {
      assert.equal((await post(input)).status, 202);
      const job = env.enqueued.at(-1);
      assert.ok(job);
      assert.deepEqual((job.payload as { clip?: unknown }).clip, input);
    }
  });

  async function loudnessJob() {
    const { env, post } = await loudnessRoute();
    const response = await post({ mediaStart: 0, duration: 1, playbackRate: 1, volume: 1 });
    assert.equal(response.status, 202);
    const job = env.enqueued.at(-1);
    assert.ok(job);
    const data = job.payload as MediaIngestPayloadMap['loudness_normalize'];
    const row = env.pgClient.rows('jobs').find(item => item.id === data.jobId);
    assert.ok(row);
    const worker = Object.assign(new EventEmitter(), { name: QUEUE_NAMES.mediaIngest });
    const db = drizzle({ client: env.pgClient as never }) as unknown as Database;
    const logger = createLogger({ level: 'error', sink: () => {} });
    const pending = attachMediaWorkerFailureHandlers({
      workers: [worker as unknown as Worker], db, eventBus: env.eventBus as RedisEventBus, logger,
    });
    const fail = async (error: Error, finishedOn?: number) => {
      worker.emit('failed', { name: 'loudness_normalize', data, finishedOn }, error);
      await Promise.all(pending);
    };
    const run = (stderr: string, code = 0) => handleLoudnessNormalizeJob({
      db, storage: env.storage, eventBus: env.eventBus, logger, workerId: 'test',
      runFfmpegCommand: async () => ({ code, stdout: '', stderr }),
    }, data);
    const failAttempt = async (stderr: string, code: number) => {
      const [result] = await Promise.allSettled([run(stderr, code)]);
      assert.equal(result.status, 'rejected');
      await fail(result.reason, result.reason instanceof UnrecoverableError ? Date.now() : undefined);
      return result.reason;
    };
    const events = () => env.published.filter(e => e.channel === jobChannel(data.jobId)).map(e => e.payload);
    return { row, fail, run, failAttempt, events, storage: env.storage };
  }

  it('publishes a safe terminal failure for a silent loudness window exactly once', async () => {
    const { row, fail, failAttempt, events } = await loudnessJob();
    const error = await failAttempt('Summary: I: -70.0 LUFS Peak: -90 dBFS', 0);
    assert.ok(error instanceof UnrecoverableError);
    await fail(new Error('duplicate'), Date.now());
    assert.equal(row.state, 'failed');
    assert.ok(row.terminal_at);
    assert.equal(row.error_message, 'Could not measure this clip');
    assert.equal(events().length, 1);
    assert.partialDeepStrictEqual(events()[0], { state: 'failed', errorMessage: row.error_message });
  });

  it('only exposes safe loudness diagnostics in the row and event', async () => {
    for (const [code, expected] of [
      [0, 'FFmpeg did not report integrated loudness for this audio stream'],
      [1, 'Could not measure this clip'],
    ] as const) {
      const { row, failAttempt, events } = await loudnessJob();
      const error = await failAttempt('private FFmpeg output at /private/file.wav', code);
      assert.ok(error instanceof UnrecoverableError);
      assert.equal(row.error_message, expected);
      assert.partialDeepStrictEqual(events()[0], { state: 'failed', errorMessage: expected });
    }
  });

  it('keeps retryable loudness jobs open and ignores late failures after success', async () => {
    const { row, fail, run, failAttempt, events } = await loudnessJob();
    const error = await failAttempt('Input/output error', 1);
    assert.equal(error instanceof UnrecoverableError, false);
    assert.equal(row.state, 'queued');
    assert.deepEqual(events(), []);
    await run('Summary: I: -16 LUFS Peak: -4 dBFS');
    await fail(new Error('late'), Date.now());
    assert.equal(row.state, 'completed');
    assert.equal(events().length, 1);
    assert.partialDeepStrictEqual(events()[0], { state: 'completed' });
  });

  it('keeps a failed loudness download retryable without publishing a terminal event', async t => {
    const { row, failAttempt, events, storage } = await loudnessJob();
    const unavailable = new Error('S3 unavailable');
    t.mock.method(storage, 'getObjectStream', async () => { throw unavailable; });
    assert.equal(await failAttempt('', 0), unavailable);
    assert.equal(row.state, 'queued');
    assert.deepEqual(events(), []);
  });

  it('preserves cancelled loudness jobs', async () => {
    const { row, fail, events } = await loudnessJob();
    row.state = 'cancelled';
    await fail(new Error('late'), Date.now());
    assert.deepEqual(events(), []);
    assert.equal(row.state, 'cancelled');
  });

  for (const [scenario, loseReply] of [
    ['ODSM-112 saves exactly one V2 on the first request after idle', false],
    ['ODSM-113 reads back V2 after a lost acknowledgement and replays the same receipt', true],
  ] as const) {
    it(scenario, async t => {
      const env = createEnv();
      const { projectId } = await env.workspace.createProject(env.auth);
      const file = 'notes.txt';
      const base = buildProjectApiPath(projectId);
      await env.files.commitChanges(env.auth, { projectId, ops: [{ op: 'upsert_text', path: file, content: 'V1' }] });
      const read = async () => {
        const response = await env.studioApp.request(base + '/files/' + file);
        assert.equal(response.status, 200);
        return response.json() as Promise<{ content: string; version: string }>;
      };
      const initial = await read();
      assert.equal(initial.content, 'V1');
      const body = JSON.stringify({ operations: [{
        id: 'save-v2', files: [{ path: file, baseVersion: initial.version, content: 'V2' }],
      }] });
      const versions = () => env.pgClient.rows('project_versions').length;
      const before = versions();
      const history = env.pgClient.rows('project_history_entries').length;
      const post = t.mock.fn(() => env.studioApp.request(base + '/text-edits/batch', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      }));
      // Keep session and storage, but retire the idle handler and force cold reads.
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      t.mock.timers.tick(120_000);
      env.studioApp = env.createStudioApp();
      t.mock.method(env.hotTextCache, 'getText', async () => null);
      const first = await post();
      assert.equal(first.status, 200);
      const receipt = await first.clone().json();
      assert.equal(receipt.committed.length, 1);
      const [commit] = receipt.committed;
      assert.equal(commit.id, 'save-v2');
      assert.notEqual(commit.versions[file], initial.version);
      assert.equal(versions(), before + 1);

      if (loseReply) {
        // The proxy recorded the receipt, but the client never received the body.
        await first.body!.cancel();
        const observed = await read();
        assert.equal(observed.content, 'V2');
        assert.equal(observed.version, commit.versions[file]);
        const replay = await post();
        assert.equal(replay.status, 200);
        assert.deepEqual(await replay.json(), receipt);
      } else {
        assert.deepEqual(await first.json(), receipt);
      }
      const final = await read();
      assert.equal(final.content, 'V2');
      assert.equal(final.version, commit.versions[file]);
      assert.equal(post.mock.callCount(), loseReply ? 2 : 1);
      assert.equal(env.pgClient.rows('projects').length, 1);
      assert.equal(versions(), before + 1);
      assert.equal(env.pgClient.rows('project_history_entries').length, history + 1);
    });
  }
}
