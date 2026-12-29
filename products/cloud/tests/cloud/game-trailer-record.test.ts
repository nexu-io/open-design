// Cloud game trailers (OPEND-6533): worker-render records the game revision the api staged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { StoragePort } from '../../src/contracts/storage.ts';
import { renderExportJobSchemas } from '../../src/contracts/jobs.ts';
import { gameTrailerRecordJobId } from '../../src/infra/queues.ts';
import { gameTrailerRecordChannel } from '../../src/infra/redis.ts';
import { gameTrailerStagingPrefix } from '../../src/infra/storage.ts';
import type { GameTrailerRunState } from '../../src/services/game-trailer-store.ts';
import { processGameTrailerRecordJob, type RecordGameTrailerFn } from '../../src/workers/game-trailer-record.ts';

const owner = { workspaceId: randomUUID(), userId: randomUUID() };
const GAME = 'pop-balloons';

const RECORDING: GameTrailerRunState = { state: 'running', status: 'recording', deleted: false, error: null };
const stillRecording = async () => RECORDING;

/** A logger that keeps what it was told, to check the structured lines worker-render writes. */
function memoryLogger() {
  const lines: Array<{ level: 'info' | 'warn'; msg: string; fields: Record<string, unknown> }> = [];
  const logger = {
    info(msg: string, fields: Record<string, unknown> = {}) { lines.push({ level: 'info', msg, fields }); },
    warn(msg: string, fields: Record<string, unknown> = {}) { lines.push({ level: 'warn', msg, fields }); },
    error() {},
    debug() {},
  };
  return { lines, logger: logger as never };
}

function fakeStorage() {
  const objects = new Map<string, Buffer>();
  const storage = {
    async putObject(key: string, body: Buffer) { objects.set(key, Buffer.from(body)); },
    async getObjectBuffer(key: string) {
      const body = objects.get(key);
      if (!body) throw new Error(`missing ${key}`);
      return body;
    },
    async listKeys(prefix: string) { return [...objects.keys()].filter(key => key.startsWith(prefix)); },
    async deletePrefix(prefix: string) {
      let removed = 0;
      for (const key of [...objects.keys()]) if (key.startsWith(prefix)) { objects.delete(key); removed += 1; }
      return removed;
    },
  };
  return { objects, storage: storage as unknown as StoragePort };
}

test('the record job has one queue ID per run and records in the default mode unless asked', () => {
  assert.equal(gameTrailerRecordJobId('run-1'), 'trailer__run-1');
  assert.equal(renderExportJobSchemas.game_trailer_record.parse({ workspaceId: owner.workspaceId, runId: randomUUID(), gameId: GAME }).mode, 'default');
  assert.throws(() => renderExportJobSchemas.game_trailer_record.parse({ workspaceId: owner.workspaceId, runId: 'not-a-uuid', gameId: GAME }));
});

test('worker-render records the staged revision and leaves clips, cover and a manifest beside it', async () => {
  const { objects, storage } = fakeStorage();
  const runId = randomUUID();
  const prefix = gameTrailerStagingPrefix(owner.workspaceId, runId);
  objects.set(`${prefix}game/game.json`, Buffer.from(JSON.stringify({ title: 'Pop' })));
  objects.set(`${prefix}game/index.html`, Buffer.from('<canvas></canvas>'));
  const work = await mkdtemp(path.join(tmpdir(), 'trailer-worker-'));
  const seen: Array<Parameters<RecordGameTrailerFn>[0]> = [];
  const finished: unknown[] = [];
  const record: RecordGameTrailerFn = async input => {
    seen.push(input);
    await mkdir(path.join(work, 'trailer/clips'), { recursive: true });
    for (const index of [1, 2]) await writeFile(path.join(work, `trailer/clips/${runId}-${index}.mp4`), `clip-${index}`);
    await writeFile(path.join(work, 'poster.png'), 'poster');
    return { root: work, clips: [1, 2].map(index => `trailer/clips/${runId}-${index}.mp4`), hasAudio: true, cover: { file: path.join(work, 'poster.png'), path: 'assets/cover.png' }, dispose: () => rm(work, { recursive: true, force: true }) };
  };
  const { lines, logger } = memoryLogger();
  const events: Array<{ channel: string; payload: unknown }> = [];
  const eventBus = { async publish(channel: string, payload: unknown) { events.push({ channel, payload }); return 1; } };
  try {
    const result = await processGameTrailerRecordJob(
      { db: {} as never, storage, logger, eventBus, readRun: stillRecording, recordGameTrailerFn: record, finishRecording: async (_db, run, outcome) => { finished.push({ run, outcome }); return true; } },
      { workspaceId: owner.workspaceId, runId, gameId: GAME, mode: 'default' },
    );
    assert.deepEqual(result, { clips: 2 });
    assert.deepEqual(seen[0].files, [{ path: 'index.html' }], 'game.json is the metadata, not a game file');
    assert.deepEqual(seen[0].metadata, { title: 'Pop' });
    assert.equal(objects.get(`${prefix}trailer/clips/${runId}-2.mp4`)?.toString(), 'clip-2');
    assert.equal(objects.get(`${prefix}cover.png`)?.toString(), 'poster');
    assert.deepEqual(JSON.parse(objects.get(`${prefix}recording.json`)!.toString()), {
      clips: [1, 2].map(index => `trailer/clips/${runId}-${index}.mp4`), hasAudio: true, cover: { name: 'cover.png', path: 'assets/cover.png' },
    });
    assert.deepEqual(finished, [{ run: { workspaceId: owner.workspaceId, runId }, outcome: {} }]);
    assert.deepEqual(events, [{ channel: gameTrailerRecordChannel(runId), payload: { state: 'completed' } }], 'the api replica that follows the run hears of it');
    assert.equal(objects.has(`${prefix}recording.json`), true, 'a run moved on to composing keeps its recording');
    // The success path is logged with its durations, so a slow recording shows where its time went.
    assert.deepEqual(lines.map(line => `${line.level} ${line.msg}`), ['info Game trailer recording started', 'info Game trailer recording finished']);
    assert.deepEqual(
      Object.keys(lines[1].fields).sort(),
      ['clips', 'gameId', 'hasAudio', 'mode', 'next', 'recordMs', 'runId', 'totalMs', 'uploadMs', 'uploadedBytes', 'workspaceId'],
    );
    assert.equal(lines[1].fields.runId, runId);
    assert.equal(lines[1].fields.clips, 2);
    assert.equal(lines[1].fields.next, 'composing');
    assert.equal(lines[0].fields.files, 1);

    // A run that stopped recording while its clips uploaded (failed by the api, or replaced) is never composed:
    // nothing of it stays.
    let reads = 0;
    await processGameTrailerRecordJob(
      { db: {} as never, storage, logger, eventBus, readRun: async () => (++reads === 1 ? RECORDING : { ...RECORDING, state: 'failed' }), recordGameTrailerFn: record, finishRecording: async () => false },
      { workspaceId: owner.workspaceId, runId, gameId: GAME, mode: 'default' },
    );
    assert.equal([...objects.keys()].filter(key => key.startsWith(prefix)).length, 0);
    assert.deepEqual(lines.at(-1)?.msg, 'Game trailer recording finished after its run ended');
    assert.equal(lines.at(-1)?.fields.runState, 'failed', 'the log says why the run was not composed');
    objects.set(`${prefix}game/game.json`, Buffer.from(JSON.stringify({ title: 'Pop' })));

    // A recording that fails fails the run, so the trailer shows why.
    const failures: unknown[] = [];
    const failing: RecordGameTrailerFn = async () => { throw new Error('No usable Chromium sandbox'); };
    await assert.rejects(processGameTrailerRecordJob(
      { db: {} as never, storage, logger, eventBus, readRun: stillRecording, recordGameTrailerFn: failing, finishRecording: async (_db, run, outcome) => { failures.push({ run, outcome }); return true; } },
      { workspaceId: owner.workspaceId, runId, gameId: GAME, mode: 'default' },
    ), /Chromium sandbox/);
    assert.deepEqual(failures, [{ run: { workspaceId: owner.workspaceId, runId }, outcome: { error: 'Recording failed: No usable Chromium sandbox' } }]);
    assert.equal([...objects.keys()].filter(key => key.startsWith(prefix)).length, 0, 'a failed run is never composed, so its staged copy goes');
    assert.deepEqual(events.at(-1), { channel: gameTrailerRecordChannel(runId), payload: { state: 'failed' } });

    // A completion write that errors may still have committed: the recording stays for the api, which reads the run
    // once this job ends and either composes it or fails it and removes the staged copy.
    objects.set(`${prefix}game/game.json`, Buffer.from(JSON.stringify({ title: 'Pop' })));
    const writes: unknown[] = [];
    await assert.rejects(processGameTrailerRecordJob(
      { db: {} as never, storage, logger, eventBus, readRun: stillRecording, recordGameTrailerFn: record, finishRecording: async (_db, run, outcome) => { writes.push({ run, outcome }); throw new Error('Connection terminated unexpectedly'); } },
      { workspaceId: owner.workspaceId, runId, gameId: GAME, mode: 'default' },
    ), /Connection terminated/);
    assert.deepEqual(writes, [{ run: { workspaceId: owner.workspaceId, runId }, outcome: {} }], 'a successful recording is not marked failed');
    assert.equal(objects.has(`${prefix}recording.json`), true, 'the recording stays for the api to compose or clean up');
    assert.equal(objects.get(`${prefix}trailer/clips/${runId}-1.mp4`)?.toString(), 'clip-1');
    assert.deepEqual(events.at(-1), { channel: gameTrailerRecordChannel(runId), payload: { state: 'completed' } });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('worker-render logs each recording step and stops a run whose game was deleted mid-recording', async () => {
  const { objects, storage } = fakeStorage();
  const runId = randomUUID();
  const prefix = gameTrailerStagingPrefix(owner.workspaceId, runId);
  const stage = () => {
    objects.set(`${prefix}game/game.json`, Buffer.from(JSON.stringify({ title: 'Pop' })));
    objects.set(`${prefix}game/index.html`, Buffer.from('<canvas></canvas>'));
  };
  stage();
  const work = await mkdtemp(path.join(tmpdir(), 'trailer-worker-'));
  // Records three clips like the real recorder, reporting its steps and each finished clip.
  let recordedClips = 0;
  const record: RecordGameTrailerFn = async input => {
    await mkdir(path.join(work, 'trailer/clips'), { recursive: true });
    input.onPhase?.({ phase: 'browser_launch', ms: 12 });
    const clips: string[] = [];
    for (const index of [1, 2, 3]) {
      const clip = `trailer/clips/${runId}-${index}.mp4`;
      await writeFile(path.join(work, clip), `clip-${index}`);
      clips.push(clip);
      recordedClips = clips.length;
      input.onPhase?.({ phase: 'clip', ms: 100, clip: index, capture: 'screencast', driveMs: 60, screencastStopMs: 30, encodeMs: 10 });
      await input.onClip?.(clips);
    }
    await writeFile(path.join(work, 'poster.png'), 'poster');
    return { root: work, clips, hasAudio: false, cover: { file: path.join(work, 'poster.png'), path: 'assets/cover.png' }, dispose: async () => {} };
  };
  const events: unknown[] = [];
  const eventBus = { async publish(_channel: string, payload: unknown) { events.push(payload); return 1; } };
  try {
    // Every step is a structured line with its duration and the run's identity.
    const steps = memoryLogger();
    await processGameTrailerRecordJob(
      { db: {} as never, storage, logger: steps.logger, eventBus, readRun: stillRecording, recordGameTrailerFn: record, finishRecording: async () => true },
      { workspaceId: owner.workspaceId, runId, gameId: GAME, mode: 'default' },
    );
    const stepLines = steps.lines.filter(line => line.msg === 'Game trailer recording step');
    assert.deepEqual(stepLines.map(line => line.fields.phase), ['browser_launch', 'clip', 'clip', 'clip']);
    assert.deepEqual(stepLines[1].fields, {
      runId, workspaceId: owner.workspaceId, gameId: GAME, mode: 'default',
      phase: 'clip', ms: 100, clip: 1, capture: 'screencast', driveMs: 60, screencastStopMs: 30, encodeMs: 10,
    });

    // The game is deleted after the first clip: its run is cancelled, so the worker stops instead of recording and
    // uploading clips nobody composes, says why, and leaves nothing staged.
    await rm(path.join(work, 'trailer'), { recursive: true, force: true });
    stage();
    let reads = 0;
    const cancelled: GameTrailerRunState = { state: 'cancelled', status: 'recording', deleted: true, error: 'Cancelled: the game was deleted while its trailer was running.' };
    const finishes: unknown[] = [];
    const stopped = memoryLogger();
    const result = await processGameTrailerRecordJob(
      {
        db: {} as never, storage, logger: stopped.logger, eventBus,
        readRun: async () => (++reads === 1 ? RECORDING : cancelled),
        recordGameTrailerFn: record,
        finishRecording: async (_db, run, outcome) => { finishes.push({ run, outcome }); return false; },
      },
      { workspaceId: owner.workspaceId, runId, gameId: GAME, mode: 'default' },
    );
    assert.deepEqual(result, { clips: 0, ended: true });
    assert.equal(recordedClips, 2, 'recording stops at the first check after the game was deleted');
    assert.deepEqual(finishes, [], 'a cancelled run keeps its end; the worker does not mark it failed');
    assert.equal([...objects.keys()].filter(key => key.startsWith(prefix)).length, 0, 'nothing of a cancelled run stays staged');
    const end = stopped.lines.at(-1)!;
    assert.equal(end.msg, 'Game trailer recording stopped because its run ended');
    assert.equal(end.level, 'info');
    assert.equal(end.fields.runState, 'cancelled');
    assert.equal(end.fields.runDeleted, true);
    assert.equal(end.fields.runError, cancelled.error);
    assert.deepEqual(events.at(-1), { state: 'failed' }, 'the api replica that follows the run hears it ended');

    // A run row that cannot be read never stops a recording: the worker logs it and records as before.
    await rm(path.join(work, 'trailer'), { recursive: true, force: true });
    stage();
    const unreadable = memoryLogger();
    const recorded = await processGameTrailerRecordJob(
      {
        db: {} as never, storage, logger: unreadable.logger, eventBus,
        readRun: async () => { throw new Error('Connection terminated unexpectedly'); },
        recordGameTrailerFn: record, finishRecording: async () => true,
      },
      { workspaceId: owner.workspaceId, runId, gameId: GAME, mode: 'default' },
    );
    assert.deepEqual(recorded, { clips: 3 });
    assert.equal(unreadable.lines.filter(line => line.msg === 'Game trailer run could not be read').length, 4);
    assert.equal(unreadable.lines.at(-1)?.msg, 'Game trailer recording finished');
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('worker-render records the run\'s progress after each clip, and a failed progress write never stops the recording', async () => {
  const { objects, storage } = fakeStorage();
  const runId = randomUUID();
  const prefix = gameTrailerStagingPrefix(owner.workspaceId, runId);
  const stage = () => {
    objects.set(`${prefix}game/game.json`, Buffer.from(JSON.stringify({ title: 'Pop' })));
    objects.set(`${prefix}game/index.html`, Buffer.from('<canvas></canvas>'));
  };
  const work = await mkdtemp(path.join(tmpdir(), 'trailer-worker-'));
  const order: string[] = [];
  const record: RecordGameTrailerFn = async input => {
    await mkdir(path.join(work, 'trailer/clips'), { recursive: true });
    const clips: string[] = [];
    for (const index of [1, 2, 3]) {
      const clip = `trailer/clips/${runId}-${index}.mp4`;
      await writeFile(path.join(work, clip), `clip-${index}`);
      clips.push(clip);
      await input.onClip?.(clips);
    }
    await writeFile(path.join(work, 'poster.png'), 'poster');
    return { root: work, clips, hasAudio: false, cover: { file: path.join(work, 'poster.png'), path: 'assets/cover.png' }, dispose: async () => {} };
  };
  const payload = { workspaceId: owner.workspaceId, runId, gameId: GAME, mode: 'default' as const };
  try {
    stage();
    const writes: unknown[] = [];
    const recorded = await processGameTrailerRecordJob(
      {
        db: {} as never, storage, logger: memoryLogger().logger,
        readRun: async () => { order.push('check'); return RECORDING; },
        recordClip: async (_db, run, clips) => { order.push('progress'); writes.push({ run, clips }); return true; },
        recordGameTrailerFn: record, finishRecording: async () => true,
      },
      payload,
    );
    assert.deepEqual(recorded, { clips: 3 });
    assert.deepEqual(writes, [1, 2, 3].map(recordedClips => ({ run: { workspaceId: owner.workspaceId, runId }, clips: { recordedClips, totalClips: 3 } })));
    // Each clip's progress is written before the worker checks whether the run ended; the last check is before uploading.
    assert.deepEqual(order, ['progress', 'check', 'progress', 'check', 'progress', 'check', 'check']);

    // A progress write that fails only logs a warning.
    await rm(path.join(work, 'trailer'), { recursive: true, force: true });
    stage();
    const failing = memoryLogger();
    const still = await processGameTrailerRecordJob(
      {
        db: {} as never, storage, logger: failing.logger, readRun: stillRecording,
        recordClip: async () => { throw new Error('Connection terminated unexpectedly'); },
        recordGameTrailerFn: record, finishRecording: async () => true,
      },
      payload,
    );
    assert.deepEqual(still, { clips: 3 });
    const warnings = failing.lines.filter(line => line.msg === 'Game trailer progress could not be recorded');
    assert.deepEqual(warnings.map(line => [line.level, line.fields.recordedClips, line.fields.error]),
      [1, 2, 3].map(count => ['warn', count, 'Connection terminated unexpectedly']));
    assert.equal(failing.lines.at(-1)?.msg, 'Game trailer recording finished');
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('a timing listener that throws never affects the recording step it reports', async () => {
  const { reportTrailerPhase, trailerPhaseClock } = await import('../../gateway/trailer-recording-timing.ts');
  const heard: string[] = [];
  const throwing = (event: { phase: string }) => { heard.push(event.phase); throw new Error('listener failed'); };
  assert.doesNotThrow(() => reportTrailerPhase(throwing, 'page_load', performance.now(), { clip: 1 }));
  const lap = trailerPhaseClock(throwing);
  assert.doesNotThrow(() => { lap('browser_launch'); lap('game_start'); });
  assert.deepEqual(heard, ['page_load', 'browser_launch', 'game_start']);
  assert.doesNotThrow(() => reportTrailerPhase(undefined, 'cover', performance.now()));
});
