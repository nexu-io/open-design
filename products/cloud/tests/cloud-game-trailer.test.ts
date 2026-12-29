// Cloud game trailers (OPEND-6533): the api stages, composes and renders them; worker-render records them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { cloudTrailerRunner, serveCloudTrailerMedia, type CloudTrailerServices, type TrailerRecordJobState } from '../gateway/cloud/game-trailer.ts';
import type { GameMediaStore, GameTrailerStore, StoredGameTrailer } from '../src/contracts/game-media.ts';
import type { StoragePort } from '../src/contracts/storage.ts';
import { gameTrailerRecordChannel, jobChannel } from '../src/infra/redis.ts';
import { gameTrailerStagingPrefix } from '../src/infra/storage.ts';
import { createTrailerBroker } from '../src/services/trailer-broker.ts';
import { createTrailerDispatch } from '../src/services/trailer-dispatch.ts';
import type { TrailerJournal, TrailerRow } from '../src/services/trailer-journal.ts';
import { Hono } from 'hono';
import { TRAILER_ENDPOINT, type TrailerDelivery } from '../src/contracts/trailer-recording.ts';
import { gameTrailerRecordJobId, QueueService, validateRenderExportPayload } from '../src/infra/queues.ts';
import { consumeScopedTrailer } from '../src/workers/scoped-trailer.ts';
import type { RecordGameTrailerFn } from '../src/workers/game-trailer-record.ts';
import { GameProjects } from '../game-projects.ts';
import './trailer-cover-scratch.cases.ts';
import { browserAutomation, browserExecutable } from '../browser.ts';
import { launchGameBrowser } from '../gateway/game-browser.ts';
import { encodeTrailerClip, frameConcatList, frameDurations, screencastVideoFilter, startJpegFrameCapture } from '../gateway/trailer-clip-recorder.ts';
import type { GameBrief, GameCard, GameTrailer } from '../shared/game-contract.ts';

const runtimeRoot = path.resolve(import.meta.dirname, '..');
const owner = { workspaceId: randomUUID(), userId: randomUUID() };
const GAME = 'pop-balloons';

function fakeStorage() {
  const objects = new Map<string, Buffer>();
  const storage = {
    async putObject(key: string, body: Buffer) { objects.set(key, Buffer.from(body)); },
    async getObjectBuffer(key: string) {
      const body = objects.get(key);
      if (!body) throw new Error(`missing ${key}`);
      return body;
    },
    async getObjectStream(key: string) { return { stream: Readable.from([await storage.getObjectBuffer(key)]) }; },
    async listKeys(prefix: string) { return [...objects.keys()].filter(key => key.startsWith(prefix)); },
    async deletePrefix(prefix: string) {
      let removed = 0;
      for (const key of [...objects.keys()]) if (key.startsWith(prefix)) { objects.delete(key); removed += 1; }
      return removed;
    },
  };
  return { objects, storage: storage as unknown as StoragePort };
}

/** The PostgreSQL store's contract: a run is written only while it is running and, for `replace`, unchanged since read. */
function fakeTrailers(): GameTrailerStore & { current?: StoredGameTrailer; alive: boolean } {
  const runningNow = (runId: string) => store.current?.runId === runId && ['recording', 'composing', 'rendering'].includes(store.current.status);
  const store: GameTrailerStore & { current?: StoredGameTrailer; alive: boolean } = {
    alive: true,
    async read() { return store.current ? { ...store.current } : null; },
    async begin(_gameId, trailer) { store.current = trailer; return trailer; },
    async save(_gameId, trailer) { if (runningNow(trailer.runId)) store.current = trailer; },
    async replace(_gameId, expected, next) {
      if (!runningNow(expected.runId) || store.current!.updatedAt !== expected.updatedAt) return false;
      store.current = next;
      return true;
    },
    async ownerAlive() { return store.alive; },
    keepAlive() { return () => {}; },
    async remove() { store.current = undefined; },
  };
  return store;
}

function fakeMedia() {
  const kept = new Map<string, Buffer>();
  const media: GameMediaStore = {
    async keep(_gameId, name, file) { kept.set(name, await readFile(file)); },
    async read(_gameId, name) { return kept.get(name) ?? null; },
    async remove(_gameId, which) { for (const name of [...kept.keys()]) if (!which || which(name)) kept.delete(name); },
  };
  return { kept, media };
}

const EXPORT_ID = randomUUID();

function setup(overrides: Partial<CloudTrailerServices> = {}, shared?: { trailers: ReturnType<typeof fakeTrailers>; objects: Map<string, Buffer>; storage: StoragePort }) {
  const { objects, storage } = shared ?? fakeStorage();
  const trailers = shared?.trailers ?? fakeTrailers();
  const { kept, media } = fakeMedia();
  const calls: Record<string, unknown[]> = { enqueue: [], createProject: [], startExport: [] };
  const listeners = new Map<string, (event: unknown) => void>();
  let recordState: TrailerRecordJobState = 'pending';
  let exportState: { state: string; s3Key?: string; errorMessage?: string | null } = { state: 'running' };
  const services: CloudTrailerServices = {
    storage,
    runtimeRoot,
    async enqueueRecord(payload) { calls.enqueue.push(payload); },
    async recordJobState() { return recordState; },
    async createProject(ctx, input) {
      calls.createProject.push({ ctx, input });
      await new Promise(resolve => setTimeout(resolve, 5));
      return { projectId: 'project-1' };
    },
    async startExport(ctx, projectId, options) { calls.startExport.push({ ctx, projectId, options }); return { job: { id: EXPORT_ID } }; },
    async getExport() { return exportState as never; },
    authContext: o => ({ workspaceId: o.workspaceId, userId: o.userId, role: 'editor', scopes: ['projects:write', 'exports:write'], authMode: 'oidc', authMethod: 'pilot_turn' }),
    async subscribe(channel, onEvent) { listeners.set(channel, onEvent); return async () => { listeners.delete(channel); }; },
    ...overrides,
  };
  const runner = cloudTrailerRunner({ services, owner, trailers, media });
  return {
    runner, objects, storage, trailers, kept, calls, listeners,
    /** A status read, then the work it started in the background. */
    async read(job = trailers.current!) { await runner.advance(GAME, job); await runner.idle(); return trailers.current!; },
    setRecordState: (state: TrailerRecordJobState) => { recordState = state; },
    setExport: (value: typeof exportState) => { exportState = value; },
  };
}

async function gameDir() {
  const root = await mkdtemp(path.join(tmpdir(), 'trailer-test-'));
  const dir = path.join(root, 'games', GAME);
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await writeFile(path.join(dir, 'game.json'), JSON.stringify({ title: 'Pop', cover: 'assets/cover.png' }));
  await writeFile(path.join(dir, 'index.html'), '<canvas></canvas>');
  await writeFile(path.join(dir, 'assets/cover.png'), 'png');
  return { root, dir };
}

const card = { title: 'Pop', description: 'Pop balloons', controls: 'Tap', genre: 'casual', orientation: 'landscape' } as never;
const recordingRun = (runId: string, updatedAt = new Date().toISOString()): StoredGameTrailer => ({ runId, status: 'recording', progress: 0, clips: [], updatedAt });
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** What worker-render leaves beside the staged game once it has recorded it, and its write to the run. */
function workerRecorded(objects: Map<string, Buffer>, runId: string, trailers: ReturnType<typeof fakeTrailers>) {
  const prefix = gameTrailerStagingPrefix(owner.workspaceId, runId);
  objects.set(`${prefix}card.json`, Buffer.from(JSON.stringify({ publicId: GAME, mode: 'default', game: card })));
  for (const index of [1, 2, 3]) objects.set(`${prefix}trailer/clips/${runId}-${index}.mp4`, Buffer.from(`clip-${index}`));
  objects.set(`${prefix}cover.png`, Buffer.from('cover'));
  objects.set(`${prefix}recording.json`, Buffer.from(JSON.stringify({
    clips: [1, 2, 3].map(index => `trailer/clips/${runId}-${index}.mp4`), hasAudio: false, cover: { name: 'cover.png', path: 'assets/cover.png' },
  })));
  trailers.current = { ...trailers.current!, status: 'composing', progress: 0.4, updatedAt: new Date(Date.parse(trailers.current!.updatedAt) + 7).toISOString() };
}
const staged = (objects: Map<string, Buffer>, runId: string) => [...objects.keys()].filter(key => key.startsWith(gameTrailerStagingPrefix(owner.workspaceId, runId)));

test('start stages the game revision and its card under the run, queues its recording and moves on when the worker reports back', async () => {
  const { runner, objects, calls, trailers, listeners, setRecordState } = setup();
  const { root, dir } = await gameDir();
  const runId = randomUUID();
  try {
    trailers.current = recordingRun(runId);
    await runner.start({ gameId: GAME, publicId: GAME, runId, mode: 'playable_fail_close', game: card, gameDir: dir, job: trailers.current });
    const prefix = gameTrailerStagingPrefix(owner.workspaceId, runId);
    assert.deepEqual(staged(objects, runId).sort(), [`${prefix}card.json`, `${prefix}game/assets/cover.png`, `${prefix}game/game.json`, `${prefix}game/index.html`]);
    assert.equal(JSON.parse(objects.get(`${prefix}card.json`)!.toString()).mode, 'playable_fail_close');
    assert.deepEqual(calls.enqueue, [{ workspaceId: owner.workspaceId, runId, gameId: GAME, mode: 'playable_fail_close' }]);

    // Nobody reads the status: the worker's event alone composes the run and starts its export.
    workerRecorded(objects, runId, trailers);
    setRecordState('completed');
    listeners.get(gameTrailerRecordChannel(runId))!({ state: 'completed' });
    await runner.idle();
    assert.equal(trailers.current.status, 'rendering');
    assert.ok(listeners.has(jobChannel(EXPORT_ID)), 'the composing replica listens for the export');
    assert.ok(!listeners.has(gameTrailerRecordChannel(runId)));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('start stages only the files the game is played from, its cover and its metadata without the Shelf binding', async () => {
  const { runner, objects, trailers } = setup();
  const { root, dir } = await gameDir();
  const runId = randomUUID();
  try {
    await writeFile(path.join(dir, 'game.json'), JSON.stringify({ title: 'Pop', cover: 'design/cover.png', shelfProjectId: 'shelf-1', shelfRevision: 'r1', shelfFiles: [], createRequest: 'c1' }));
    for (const file of ['design/cover.png', 'design/brief.md', 'publish/record.json', 'trailer/trailer.mp4', 'trailer/clips/old-1.mp4', 'assets/playtests/shot.png', '.env', 'assets/.cache/x', 'exports/game.zip']) {
      await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
      await writeFile(path.join(dir, file), 'private');
    }
    trailers.current = recordingRun(runId);
    await runner.start({ gameId: GAME, publicId: GAME, runId, mode: 'default', game: card, gameDir: dir, job: trailers.current });
    const prefix = gameTrailerStagingPrefix(owner.workspaceId, runId);
    assert.deepEqual(staged(objects, runId).sort(), [
      `${prefix}card.json`, `${prefix}game/assets/cover.png`, `${prefix}game/design/cover.png`, `${prefix}game/game.json`, `${prefix}game/index.html`,
    ]);
    assert.deepEqual(JSON.parse(objects.get(`${prefix}game/game.json`)!.toString()), { title: 'Pop', cover: 'design/cover.png' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a failed start leaves nothing staged and listens for nothing', async () => {
  const { runner, objects, listeners } = setup({ async enqueueRecord() { throw new Error('queue down'); } });
  const { root, dir } = await gameDir();
  const runId = randomUUID();
  try {
    await assert.rejects(runner.start({ gameId: GAME, publicId: GAME, runId, mode: 'default', game: card, gameDir: dir, job: recordingRun(runId) }), /queue down/);
    assert.equal(objects.size, 0);
    assert.equal(listeners.size, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a status read while the game is still being staged leaves the run recording', async () => {
  const { trailers, objects, read, setRecordState } = setup();
  const runId = randomUUID();
  trailers.current = recordingRun(runId);
  objects.set(`${gameTrailerStagingPrefix(owner.workspaceId, runId)}game/index.html`, Buffer.from('x'));
  setRecordState('missing');
  assert.equal((await read()).status, 'recording', 'the recording job is not queued yet');
  assert.equal(staged(objects, runId).length, 1, 'the staged game stays');
  // Staging a large game may outlast the grace window; the replica staging it keeps the run marked as worked on.
  trailers.current = recordingRun(runId, minutesAgo(11));
  assert.equal((await read()).status, 'recording', 'a run still being staged is not failed');
  assert.equal(staged(objects, runId).length, 1);
  // A run whose recording job never showed up, and that nobody stages any more, fails.
  trailers.alive = false;
  const failed = await read();
  assert.equal(failed.status, 'failed');
  assert.match(failed.error!, /^Recording failed/);
  assert.equal(staged(objects, runId).length, 0);
});

test('a run stays alive while its recording job may still finish, and fails once the job failed', async () => {
  const { trailers, read, setRecordState } = setup();
  const runId = randomUUID();
  trailers.current = recordingRun(runId, '2026-01-01T00:00:00.000Z');
  assert.equal((await read()).status, 'recording');
  assert.notEqual(trailers.current.updatedAt, '2026-01-01T00:00:00.000Z', 'reading the status renews the run');
  setRecordState('failed');
  assert.equal((await read()).status, 'failed');
});

test('renewing a run read before the worker moved it on keeps the worker\'s state', async () => {
  const shared = { trailers: fakeTrailers(), ...fakeStorage() };
  const runId = randomUUID();
  let composing: StoredGameTrailer | undefined;
  // The job is still active when this replica looks, and the worker writes composing right after.
  const { runner, trailers } = setup({
    async recordJobState() { workerRecorded(shared.objects, runId, shared.trailers); composing = { ...shared.trailers.current! }; return 'pending'; },
  }, shared);
  trailers.current = recordingRun(runId);
  await runner.advance(GAME, trailers.current);
  await runner.idle();
  assert.deepEqual(trailers.current, composing);
});

test('two replicas reading a recorded run at once compose it once', async () => {
  const first = setup();
  const runId = randomUUID();
  first.trailers.current = recordingRun(runId);
  workerRecorded(first.objects, runId, first.trailers);
  const second = setup({}, { trailers: first.trailers, objects: first.objects, storage: first.storage });
  const seen = { ...first.trailers.current! };
  await Promise.all([first.runner.advance(GAME, seen), second.runner.advance(GAME, seen)]);
  await Promise.all([first.runner.idle(), second.runner.idle()]);
  assert.equal(first.calls.createProject.length + second.calls.createProject.length, 1);
  assert.equal(first.trailers.current!.status, 'rendering');
  assert.equal(first.trailers.current!.claimedAt, undefined);
});

test('a recorded run is composed into an editable project and rendered with the cloud export under run-scoped request IDs', async () => {
  const { trailers, objects, calls, read } = setup();
  const runId = randomUUID();
  trailers.current = recordingRun(runId);
  workerRecorded(objects, runId, trailers);
  const rendering = await read();
  assert.equal(rendering.status, 'rendering');
  assert.equal(rendering.projectId, 'project-1');
  assert.equal(rendering.exportJobId, EXPORT_ID);

  const [{ ctx, input }] = calls.createProject as Array<{ ctx: { authMethod: string; role: string }; input: { requestId: string; initialFiles: Array<{ path: string; data?: Buffer; content?: string }> } }>;
  assert.equal(ctx.role, 'editor');
  assert.equal(input.requestId, `trailer-${runId}`);
  const files = new Map(input.initialFiles.map(file => [file.path, file]));
  for (const name of ['index.html', 'compositions/title-card.html', 'compositions/end-card.html', 'trailer.json', 'hyperframes.json', 'motion-project.json', 'assets/gsap.min.js', 'assets/cover.png']) {
    assert.ok(files.has(name), name);
  }
  assert.deepEqual([1, 2, 3].map(index => files.get(`assets/gameplay-${index}.mp4`)?.data?.toString()), ['clip-1', 'clip-2', 'clip-3']);
  const hyperframes = JSON.parse(files.get('hyperframes.json')!.content!);
  const [{ projectId, options }] = calls.startExport as Array<{ projectId: string; options: { requestId: string; expected: Record<string, unknown> } }>;
  assert.equal(projectId, 'project-1');
  assert.equal(options.requestId, `trailer-${runId}`);
  assert.deepEqual(options.expected, { width: hyperframes.width, height: hyperframes.height, fps: 30, duration: hyperframes.duration, audio: 'silent' });
});

test('a step that fails in a way a later try may get past is tried again, and fails the run only after ten minutes', async () => {
  let exportError: Error | undefined = new Error('connect ETIMEDOUT');
  const { trailers, objects, read, setExport } = setup({ async getExport() { if (exportError) throw exportError; return { state: 'running' } as never; } });
  const runId = randomUUID();
  trailers.current = recordingRun(runId);
  workerRecorded(objects, runId, trailers);
  trailers.current = { ...trailers.current, status: 'rendering', projectId: 'project-1', exportJobId: EXPORT_ID };
  const retrying = await read();
  assert.equal(retrying.status, 'rendering');
  assert.equal(retrying.retrying?.step, 'rendering');
  assert.ok(staged(objects, runId).length > 0, 'the staged copy stays for the next try');
  exportError = undefined;
  assert.equal((await read()).retrying, undefined, 'a later success clears it');
  exportError = new Error('connect ETIMEDOUT');
  // Failures an earlier step left behind do not count against this one.
  trailers.current = { ...trailers.current, retrying: { step: 'recording', since: minutesAgo(11) } };
  assert.equal((await read()).status, 'rendering');
  trailers.current = { ...trailers.current, retrying: { step: 'rendering', since: minutesAgo(11) } };
  const failed = await read();
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'Rendering failed: connect ETIMEDOUT');
  void setExport;
});

test('a refused request fails the run at once', async () => {
  const refused = Object.assign(new Error('Project files are invalid'), { status: 400 });
  const { trailers, objects, read } = setup({ async createProject() { throw refused; } });
  const runId = randomUUID();
  trailers.current = recordingRun(runId);
  workerRecorded(objects, runId, trailers);
  const failed = await read();
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'Composing failed: Project files are invalid');
  assert.equal(staged(objects, runId).length, 0);
});

test('a finished export is kept with the game in Shelf, earlier clips are dropped and the staged copy is removed', async () => {
  const { runner, trailers, objects, kept, listeners, read, setExport } = setup();
  const runId = randomUUID();
  trailers.current = recordingRun(runId);
  workerRecorded(objects, runId, trailers);
  kept.set('trailer/clips/old-run-1.mp4', Buffer.from('old'));
  assert.equal((await read()).status, 'rendering');
  assert.equal((await read()).status, 'rendering', 'a running export keeps the run rendering');

  objects.set(`workspaces/${owner.workspaceId}/exports/${EXPORT_ID}/trailer.mp4`, Buffer.from('mp4'));
  setExport({ state: 'completed', s3Key: `workspaces/${owner.workspaceId}/exports/${EXPORT_ID}/trailer.mp4` });
  // Progress events do not move the run on; the export's end does.
  listeners.get(jobChannel(EXPORT_ID))!({ state: 'running', progress: 40 });
  await runner.idle();
  assert.equal(trailers.current.status, 'rendering');
  listeners.get(jobChannel(EXPORT_ID))!({ state: 'completed' });
  await runner.idle();
  const ready = trailers.current;
  assert.equal(ready.status, 'ready');
  // The file name stays fixed, so the run ID versions the URL: a CDN copy of an earlier run is never served (OPEND-6533).
  assert.equal(ready.videoUrl, `/motion-api/games/${GAME}/trailer/video?run=${runId}`);
  assert.deepEqual(ready.clips, [1, 2, 3].map(index => `/motion-api/games/${GAME}/trailer/clips/${runId}-${index}`));
  assert.equal(ready.exportJobId, undefined);
  assert.equal(kept.get('trailer/trailer.mp4')?.toString(), 'mp4');
  assert.ok(!kept.has('trailer/clips/old-run-1.mp4'));
  assert.equal(staged(objects, runId).length, 0);
  assert.equal(listeners.size, 0, 'nothing is listened to once the run ended');
});

test('a range read discards a replacement MP4 if the recording changed during the read', async () => {
  const videoUrl = `/motion-api/games/${GAME}/trailer/video?run=${randomUUID()}`;
  let current = videoUrl;
  const response = await serveCloudTrailerMedia({
    async trailer() {
      return { status: 'ready', videoUrl: current, updatedAt: new Date().toISOString() };
    },
    async staticFile() {
      current = `/motion-api/games/${GAME}/trailer/video?run=${randomUUID()}`;
      return { data: Buffer.from('replacement video'), mime: 'video/mp4' };
    },
  }, GAME, new Request(new URL(videoUrl, 'https://studio.example.test'), { headers: { Range: 'bytes=1-4' } }));
  assert.notEqual(current, videoUrl);
  assert.equal(response.status, 404);
  assert.equal(await response.text(), '');
});

test('an export that ends while a status read is moving the run on still moves it on', async () => {
  let releaseRead: () => void = () => {};
  let exportState = { state: 'running' } as { state: string; s3Key?: string };
  let reads = 0;
  const { runner, trailers, objects, listeners } = setup({
    async getExport() {
      reads += 1;
      // The first read is slow; the export ends while it is under way.
      if (reads === 1) await new Promise<void>(resolve => { releaseRead = resolve; });
      return exportState as never;
    },
  });
  const runId = randomUUID();
  trailers.current = recordingRun(runId);
  workerRecorded(objects, runId, trailers);
  trailers.current = { ...trailers.current, status: 'rendering', projectId: 'project-1', exportJobId: EXPORT_ID };
  await runner.advance(GAME, trailers.current);
  await new Promise(resolve => setImmediate(resolve));
  objects.set(`workspaces/${owner.workspaceId}/exports/${EXPORT_ID}/trailer.mp4`, Buffer.from('mp4'));
  exportState = { state: 'completed', s3Key: `workspaces/${owner.workspaceId}/exports/${EXPORT_ID}/trailer.mp4` };
  // This replica did not compose the run, so it only hears the export end through a status read in progress.
  assert.equal(listeners.size, 0);
  await runner.advance(GAME, trailers.current);
  releaseRead();
  await runner.idle();
  assert.equal(trailers.current.status, 'ready');
});

test('a failed export fails the run with its reason', async () => {
  const { trailers, read, setExport } = setup();
  const runId = randomUUID();
  trailers.current = { ...recordingRun(runId), status: 'rendering', projectId: 'project-1', exportJobId: EXPORT_ID };
  setExport({ state: 'failed', errorMessage: 'verification failed' });
  const failed = await read();
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'Rendering failed: verification failed');
});

async function scopedFixture(t: import('node:test').TestContext, loseDispatch = false, live?: {
  queues: QueueService;
  events: import('../src/infra/redis.ts').RedisEventBus;
  redis: import('ioredis').Redis;
}) {
  const runId = randomUUID();
  const run = { ...owner, gameId: GAME, runId };
  const shared = { ...fakeStorage(), trailers: fakeTrailers() };
  const { objects, storage, trailers } = shared;
  trailers.current = recordingRun(runId);
  const row: TrailerRow = { run, terminal: false, state: 'running', status: 'recording' };
  let now = 0;
  const journal: TrailerJournal = {
    async resolve(workspace, id) {
      assert.equal(workspace, owner.workspaceId);
      assert.equal(id, runId);
      return run;
    },
    async update(binding, decide) {
      assert.deepEqual(binding, run);
      const previous = row.status;
      const answer = decide(row, now);
      if (previous !== row.status) {
        trailers.current = { ...trailers.current!, status: row.status as StoredGameTrailer['status'],
          updatedAt: new Date(Date.parse(trailers.current!.updatedAt) + 1).toISOString() };
      }
      return answer;
    },
    async scan() { return { runs: [run] }; },
  };
  const staging = { ...storage, listKeys: storage.listKeys! };
  const broker = createTrailerBroker(journal, staging, { lifetimeMs: 100, drainMs: 10 });
  const id = gameTrailerRecordJobId(runId);
  let delivery!: TrailerDelivery;
  const queues = {
    enqueueRenderExport: QueueService.prototype.enqueueRenderExport,
    renderExport: {
      async add(name: string, payload: TrailerDelivery, options: { jobId: string; attempts: number }) {
        assert.equal(name, 'game_trailer_scoped');
        assert.equal(options.jobId, id);
        assert.equal(options.attempts, 1);
        delivery = validateRenderExportPayload(name, payload);
        if (loseDispatch) throw new Error('lost enqueue response');
      },
      async getJob(key: string) { return key === id ? { name: 'game_trailer_scoped', data: delivery } : null; },
      toKey: (key: string) => key,
    },
  };
  const redis = { async eval(_script: string, count: number, key: string, lease: string) {
    return Number(count === 1 && key === id + ':lock' && lease === 'synthetic');
  } };
  const bus = { async publish(_channel: string, _event: unknown): Promise<number> { throw new Error('offline'); } };
  const runtime = live ? createTrailerDispatch(broker, live.queues, live.events, live.redis)
    : createTrailerDispatch(broker, queues as never, bus, redis as never);
  const gateway = setup({ scopedRecording: runtime.scoped }, shared);
  const { runner, calls } = gateway;
  const { root, dir } = await gameDir();
  if (live) {
    const now = new Date().toISOString();
    await writeFile(path.join(dir, 'game.json'), JSON.stringify({
      id: GAME, title: 'Synthetic', description: '', genre: 'casual', orientation: 'landscape', multiplayer: false,
      maxPlayers: 1, status: 'ready', cover: null, source: 'mine', remixOf: null, controls: '',
      playUrl: '/api/games/' + GAME + '/play/index.html', createdAt: now, updatedAt: now,
    }));
    await writeFile(path.join(dir, 'index.html'), '<!doctype html><style>body{margin:0;background:#123}main{height:100vh}div{position:absolute;background:gold;width:80px;height:80px}</style><main><div></div></main><script src="./client.js"></script>');
    await writeFile(path.join(dir, 'client.js'), "window.__omGame={getState:()=>({running:true})};let x=0;setInterval(()=>{document.querySelector('div').style.left=(x=(x+12)%600)+'px'},50)");
  }
  t.after(() => rm(root, { recursive: true, force: true }));
  await runner.start({ gameId: GAME, publicId: GAME, runId, mode: 'default', game: card, gameDir: dir });
  await runner.idle();
  assert.deepEqual(calls.enqueue, []);
  if (live) {
    const queued = await live.queues.renderExport.getJob(id);
    assert.equal(queued?.name, 'game_trailer_scoped');
    delivery = validateRenderExportPayload('game_trailer_scoped', queued!.data);
  }
  assert.deepEqual(Object.keys(delivery).sort(), ['dispatchId', 'runId', 'workspaceId']);
  const prefix = gameTrailerStagingPrefix(owner.workspaceId, runId);
  const record: RecordGameTrailerFn = async input => {
    assert.equal(input.gameId, GAME);
    assert.equal((await input.read('index.html')).toString(), '<canvas></canvas>');
    const clips = [1, 2, 3].map(n => 'trailer/clips/' + runId + '-' + n + '.mp4');
    await mkdir(path.join(root, 'trailer/clips'), { recursive: true });
    for (const clip of clips) await writeFile(path.join(root, clip), clip);
    const file = path.join(root, 'cover.png');
    const { default: sharp } = await import('sharp');
    await writeFile(file, await sharp({ create: { width: 1, height: 1, channels: 3, background: 'blue' } }).png().toBuffer());
    return { clips, root, hasAudio: false, cover: { file, path: 'assets/cover.png' }, async dispose() {} };
  };
  const app = new Hono();
  app.post(TRAILER_ENDPOINT + '/:action', c => runtime.handle(c.req.raw));
  const fetchImpl: typeof fetch = async (url, init) => app.fetch(new Request(url, init));
  const consume = (overrides: { record?: RecordGameTrailerFn; fetchImpl?: typeof fetch } = {}, data = delivery, lease = 'synthetic') =>
    consumeScopedTrailer(data, gameTrailerRecordJobId(data.runId), lease, 'https://api.invalid', { record, fetchImpl, ...overrides });
  return { gateway, broker, staging, delivery, row, journal, bus, record, objects, prefix, consume, fetchImpl, runtime, advance(ms: number) { now += ms; } };
}

test('the loopback router enforces the original lease, workspace, expiry and replay checks', async t => {
  const { createApiApp } = await import('../src/entrypoints/api.ts');
  const { parseConfig } = await import('../src/infra/config.ts');
  const config = parseConfig({
    NODE_ENV: 'test', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://127.0.0.1/test', REDIS_URL: 'redis://127.0.0.1',
    TRAILER_RECORDING_MODE: 'scoped', TRAILER_BROKER_PORT: '12345',
  });
  for (const expired of [true, false]) {
    const f = await scopedFixture(t);
    const { app, recordingApp } = createApiApp({
      config, trailerRuntime: f.runtime, db: {} as never, storage: f.staging, queues: {} as never,
      eventBus: {} as never, runtimeRoot, disableWelcomeBootstrap: true,
    });
    assert.ok(recordingApp);
    const dispatch = (router: typeof app): typeof fetch => async (url, init) => router.fetch(new Request(url, init));
    const options = { fetchImpl: dispatch(recordingApp) };
    await assert.rejects(f.consume({ fetchImpl: dispatch(app) }), /rejected/);
    await assert.rejects(f.consume(options, { ...f.delivery, workspaceId: randomUUID() }), /rejected/);
    await assert.rejects(f.consume(options, f.delivery, 'expired'), /rejected/);
    assert.equal(f.row.stage?.phase, 'issued');
    if (expired) f.advance(100);
    else assert.equal((await f.consume(options)).clips, 3);
    await assert.rejects(f.consume(options), /rejected/);
    assert.equal(f.row.status, expired ? 'recording' : 'composing');
  }
});

test('scoped dispatch survives lost enqueue acknowledgement, rejects mismatches and consumes once', async t => {
  const f = await scopedFixture(t, true);
  for (const field of ['workspaceId', 'runId', 'dispatchId']) {
    await assert.rejects(f.consume({}, { ...f.delivery, [field]: randomUUID() }), /rejected/);
  }
  await assert.rejects(f.consume({}, f.delivery, 'expired'), /rejected/);
  assert.equal(f.row.stage?.phase, 'issued');
  const results = await Promise.allSettled([f.consume(), f.consume()]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(f.row.status, 'composing');
  const manifest = JSON.parse(f.objects.get(f.prefix + 'recording.json')!.toString());
  assert.deepEqual(manifest.clips, [1, 2, 3].map(n => 'trailer/clips/' + f.delivery.runId + '-' + n + '.mp4'));
  assert.equal(f.objects.get(f.prefix + 'cover.png')!.toString('ascii', 1, 4), 'PNG');
  await assert.rejects(f.consume(), /rejected/);
  f.advance(111);
  assert.equal((await f.broker.sweep()).cleaned, 0);
  Object.assign(f.row, { state: 'completed', status: 'ready', terminal: true });
  assert.equal((await f.broker.sweep()).cleaned, 1);
  assert.equal(f.objects.size, 0);
});

test('scoped recording refuses traversal, API cleans failure after drain and leaves sibling intact', async t => {
  const f = await scopedFixture(t);
  const sibling = gameTrailerStagingPrefix(owner.workspaceId, randomUUID()) + 'game/game.json';
  f.objects.set(sibling, Buffer.from('sibling'));
  await assert.rejects(f.consume({ record: async input => {
    await assert.rejects(input.read('../card.json'), /rejected/);
    throw new Error('synthetic failure');
  } }), /synthetic failure/);
  assert.equal(f.row.status, 'failed');
  f.advance(9);
  assert.equal((await f.broker.sweep()).cleaned, 0);
  f.advance(1);
  assert.equal((await f.broker.sweep()).cleaned, 1);
  assert.deepEqual([...f.objects.keys()], [sibling]);
  assert.equal((await f.broker.sweep()).cleaned, 0);
});

test('scoped lost submit response preserves composing and rejects another attempt', async t => {
  const f = await scopedFixture(t);
  await assert.rejects(f.consume({ fetchImpl: async (url, init) => {
    const reply = await f.fetchImpl(url, init);
    if (String(url).endsWith('/submit')) throw new Error('lost reply');
    return reply;
  } }), /lost reply/);
  f.advance(200);
  await assert.rejects(f.consume(), /rejected/);
  assert.equal(f.row.status, 'composing');
  assert.equal((await f.broker.sweep()).cleaned, 0);
  assert.ok(f.objects.has(f.prefix + 'recording.json'));
});

test('scoped expiry and replacement reject late recording and clean only terminal rows', async t => {
  for (const replaced of [true, false]) {
    const f = await scopedFixture(t);
    if (replaced) Object.assign(f.row, { terminal: true, state: 'failed' });
    else f.advance(100);
    await assert.rejects(f.consume(), /rejected/);
    f.advance(110);
    assert.equal((await f.broker.sweep()).cleaned, 1);
    assert.equal(f.row.state, 'failed');
    assert.equal(f.objects.size, 0);
  }
});

async function noticeFixture(t: import('node:test').TestContext) {
  const f = await scopedFixture(t);
  const notices: unknown[] = [];
  const channel = gameTrailerRecordChannel(f.delivery.runId);
  assert.ok(f.gateway.listeners.has(channel));
  f.bus.publish = async (key, event) => {
    notices.push([key, event, f.row.status, f.row.terminal, f.row.stage?.phase]);
    f.gateway.listeners.get(key)?.(event);
    return 1;
  };
  return { ...f, notices, channel };
}

for (const target of ['list', '.mp4', 'cover.png', 'recording.json']) {
  test('confirmed failure wakes the follower once despite replay at ' + target, async t => {
    const f = await noticeFixture(t);
    const put = f.staging.putObject;
    const list = f.staging.listKeys;
    if (target === 'list') f.staging.listKeys = async prefix => {
      if (prefix === f.prefix + 'game/') throw new Error('list failed');
      return list(prefix);
    };
    else f.staging.putObject = async (...args) => {
      if (args[0].endsWith(target)) throw new Error('write failed');
      await put(...args);
    };
    const replies: Response[] = [];
    await assert.rejects(f.consume({ fetchImpl: async (url, init) => {
      const request = new Request(url, init);
      if (!request.url.endsWith(target === 'list' ? '/claim' : '/submit')) return f.fetchImpl(request);
      replies.push(await f.fetchImpl(request.clone()), await f.fetchImpl(request));
      return replies[0];
    } }), /rejected/);
    assert.equal(replies.length, 2);
    for (const reply of replies) {
      assert.equal(reply.status, 403);
      assert.equal(reply.headers.get('cache-control'), 'no-store');
      assert.equal(await reply.text(), '');
    }
    assert.equal(f.row.status, 'failed');
    assert.deepEqual(f.notices, [[f.channel, { state: 'failed' }, 'failed', true, 'closed']], target);
    await f.gateway.runner.idle();
    assert.equal(f.gateway.listeners.has(f.channel), false);
    f.advance(110);
    assert.equal((await f.broker.sweep()).cleaned, 1);
    assert.equal(f.objects.size, 0);
    assert.equal(f.notices.length, 1);
  });
}

for (const fault of ['truncated', 'malformed', 'mime']) {
  test('aborted submit wakes the follower once despite replay for ' + fault, async t => {
    const f = await noticeFixture(t);
    await assert.rejects(f.consume({ fetchImpl: async (url, init) => {
      if (!String(url).endsWith('/submit')) return f.fetchImpl(url, init);
      const headers = new Headers(init?.headers);
      if (fault === 'malformed') headers.set('x-recording', '{');
      if (fault === 'mime') {
        const layout = JSON.parse(headers.get('x-recording')!);
        layout.cover.extension = '.jpg';
        headers.set('x-recording', JSON.stringify(layout));
      }
      const body = fault === 'truncated' ? new Uint8Array([1]) : init?.body;
      const request = new Request(url, { ...init, headers, body });
      const response = await f.fetchImpl(request.clone());
      assert.equal((await f.fetchImpl(request)).status, 403);
      return response;
    } }), /rejected/);
    assert.deepEqual(f.notices, [[f.channel, { state: 'failed' }, 'failed', true, 'closed']]);
    await f.gateway.runner.idle();
    assert.equal(f.gateway.listeners.has(f.channel), false);
  });
}

test('failure notifications exclude unauthorized, duplicate and unconfirmed submissions', async t => {
  for (const fault of ['unauthorized', 'attempt', 'duplicate', 'failed', 'composing']) {
    const f = await noticeFixture(t);
    const update = f.journal.update;
    f.journal.update = async (run, decide) => {
      const result = await update(run, decide);
      if (f.row.status === fault) throw new Error('lost commit acknowledgment');
      return result;
    };
    if (fault === 'failed') f.staging.putObject = async () => { throw new Error('write failed'); };
    await assert.rejects(f.consume({ fetchImpl: async (url, init) => {
      if (!String(url).endsWith('/submit')) return f.fetchImpl(url, init);
      const headers = new Headers(init?.headers);
      if (fault === 'unauthorized') headers.delete('authorization');
      if (fault === 'attempt') headers.set('x-attempt', randomUUID());
      if (fault === 'duplicate') {
        const layout = JSON.parse(headers.get('x-recording')!);
        layout.clips[1].index = layout.clips[0].index;
        headers.set('x-recording', JSON.stringify(layout));
      }
      const request = new Request(url, { ...init, headers });
      const response = await f.fetchImpl(request.clone());
      assert.equal((await f.fetchImpl(request)).status, 403, fault);
      return response;
    } }), /rejected/);
    assert.equal(f.row.status, ['unauthorized', 'attempt', 'duplicate'].includes(fault) ? 'recording' :
      fault === 'composing' ? 'composing' : 'failed', fault);
    assert.deepEqual(f.notices, [], fault);
  }
});

for (const ext of ['.jpg', '.jpeg', '.webp', '.png', '.avif', '.gif', '.svg', '.ico']) {
  test('review: scoped cover ' + ext + ' yields a matching raster MIME', async t => {
    const f = await scopedFixture(t);
    const poster = ext === '.ico' || ext === '.svg';
    f.objects.set(f.prefix + 'game/game.json', Buffer.from(JSON.stringify({ cover: 'art' + ext })));
    const { default: sharp } = await import('sharp');
    const image = sharp({ create: { width: 2, height: 2, channels: 3, background: 'green' } });
    const bytes = await image.toFormat(poster ? 'png' : ext.slice(1) as 'png' | 'jpeg' | 'webp' | 'avif' | 'gif').toBuffer();
    const put = f.staging.putObject;
    let mime: string | undefined;
    f.staging.putObject = async (...args) => {
      if (args[0].startsWith(f.prefix + 'cover.')) mime = args[2];
      return put(...args);
    };
    await f.consume({ record: async input => {
      if (poster) assert.equal(input.metadata.cover, null);
      const result = await f.record(input);
      const file = path.join(result.root, 'art' + (poster ? '.png' : ext.toUpperCase()));
      await writeFile(file, bytes);
      return { ...result, cover: { file, path: 'assets/cover' + path.extname(file) } };
    } });
    const output = poster || ext === '.gif' || ext === '.avif' ? '.png' : ext;
    const manifest = JSON.parse(f.objects.get(f.prefix + 'recording.json')!.toString());
    assert.deepEqual(manifest.cover, { name: 'cover' + output, path: 'assets/cover' + output });
    assert.equal(mime, output.startsWith('.jp') ? 'image/jpeg' : 'image/' + output.slice(1));
    assert.equal((await sharp(f.objects.get(f.prefix + manifest.cover.name)).metadata()).format, mime!.slice(6));
  });
}

test('scoped SVG cover keeps the poster for invalid dimensions or excessive input', async t => {
  for (const svg of [
    '<svg width="160" height="90"/>',
    '<svg width="8192" height="4608"/>',
    '<svg width="1280" height="720">' + ' '.repeat(500_000) + '</svg>',
  ]) {
    const f = await scopedFixture(t);
    const name = 'assets/cover.svg';
    f.objects.set(f.prefix + 'game/game.json', Buffer.from(JSON.stringify({ cover: name })));
    f.objects.set(f.prefix + 'game/' + name, Buffer.from(svg));
    let poster: Buffer | undefined;
    await f.consume({ record: async input => {
      assert.equal(input.metadata.cover, null);
      await input.read(name);
      const result = await f.record(input);
      poster = await readFile(result.cover.file);
      return result;
    } });
    assert.ok(poster);
    assert.deepEqual(f.objects.get(f.prefix + 'cover.png'), poster);
  }
});

test('scoped static SVG cover retains its pixels without submitting SVG', {
  skip: !process.env.TRAILER_TEST_SVG_BROWSER,
}, async t => {
  const f = await scopedFixture(t);
  const name = 'assets/cover.svg';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720">' +
    '<rect width="1280" height="720" fill="red"/><rect width="640" height="720" fill="blue"/></svg>';
  f.objects.set(f.prefix + 'game/game.json', Buffer.from(JSON.stringify({ cover: name, orientation: 'landscape' })));
  f.objects.set(f.prefix + 'game/' + name, Buffer.from(svg));
  await f.consume({ record: async input => {
    await input.read(name);
    return f.record(input);
  } });
  const manifest = JSON.parse(f.objects.get(f.prefix + 'recording.json')!.toString());
  assert.deepEqual(manifest.cover, { name: 'cover.png', path: 'assets/cover.png' });
  const { default: sharp } = await import('sharp');
  const image = sharp(f.objects.get(f.prefix + 'cover.png'));
  assert.equal((await image.metadata()).format, 'png');
  const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [1280, 720]);
  assert.deepEqual([...data.subarray(0, 3)], [0, 0, 255]);
  assert.deepEqual([...data.subarray(-3)], [255, 0, 0]);
});

test('disguised and extensionless uploads notify failure without writing output', async t => {
  for (const extension of ['.png', '', '.svg', '.ico', '.gif', '.avif', '.jpg', '.webp']) {
    const f = await noticeFixture(t);
    await assert.rejects(f.consume({ fetchImpl: (url, init) => {
      if (!String(url).endsWith('/submit')) return f.fetchImpl(url, init);
      const headers = new Headers(init?.headers);
      const meta = JSON.parse(headers.get('x-recording')!);
      meta.cover.extension = extension;
      headers.set('x-recording', JSON.stringify(meta));
      const body = Buffer.from(init!.body as Buffer);
      body.fill(0, body.length - meta.cover.size);
      return f.fetchImpl(url, { ...init, headers, body });
    } }), /rejected/);
    assert.equal(f.row.status, 'failed');
    assert.deepEqual(f.notices, [[f.channel, { state: 'failed' }, 'failed', true, 'closed']]);
    await f.gateway.runner.idle();
    assert.equal(f.gateway.listeners.has(f.channel), false);
    assert.ok(![...f.objects.keys()].some(k => k.endsWith('.mp4') || k.endsWith('recording.json')));
  }
});

test('review: early failure waits only for drain and replacement cannot race a pending write', async t => {
  for (const replace of [false, true]) {
    const f = await scopedFixture(t);
    f.advance(15);
    if (replace) {
      const put = f.staging.putObject;
      f.staging.putObject = async (...args) => {
        Object.assign(f.row, { terminal: true, state: 'cancelled' });
        assert.equal((await f.broker.sweep()).cleaned, 0);
        await put(...args);
      };
      await assert.rejects(f.consume(), /rejected/);
    } else {
      await assert.rejects(f.consume({ record: async () => { throw new Error('early'); } }), /early/);
    }
    f.advance(9);
    assert.equal((await f.broker.sweep()).cleaned, 0);
    assert.ok(f.objects.size);
    f.advance(1);
    assert.equal((await f.broker.sweep()).cleaned, 1);
    assert.equal(f.objects.size, 0);
  }
});

test('review: a delayed write admission cannot start storage after drain', async t => {
  const f = await scopedFixture(t);
  const update = f.journal.update;
  let delayed = false;
  f.journal.update = async (run, decide) => {
    const writing = f.row.stage?.phase === 'submitting';
    const result = await update(run, decide);
    if (writing && !delayed) {
      delayed = true;
      Object.assign(f.row, { state: 'cancelled', terminal: true });
      assert.equal((await f.broker.sweep()).cleaned, 0);
      f.advance(10);
      assert.equal((await f.broker.sweep()).cleaned, 1);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return result;
  };
  await assert.rejects(f.consume(), /rejected/);
  assert.ok(delayed);
  assert.equal(f.objects.size, 0);
});

test('scoped partial upload fails closed and API retries a partial delete', async t => {
  const f = await scopedFixture(t);
  const put = f.staging.putObject;
  f.staging.putObject = async (...args) => {
    if (args[0].endsWith('cover.png')) throw new Error('synthetic upload failure');
    await put(...args);
  };
  await assert.rejects(f.consume(), /rejected/);
  assert.equal(f.row.status, 'failed');
  assert.equal(f.objects.has(f.prefix + 'recording.json'), false);
  assert.ok([...f.objects.keys()].some(k => k.endsWith('.mp4')));
  f.advance(110);
  const remove = f.staging.deletePrefix;
  f.staging.deletePrefix = async () => 0;
  assert.equal((await f.broker.sweep()).errors, 1);
  f.staging.deletePrefix = remove;
  assert.equal((await f.broker.sweep()).cleaned, 1);
  assert.equal(f.objects.size, 0);
});

test('scoped truncated upload closes the claim without publishing a manifest', async t => {
  const f = await scopedFixture(t);
  await assert.rejects(f.consume({ fetchImpl: (url, init) => f.fetchImpl(url, String(url).endsWith('/submit')
    ? { ...init, body: new Uint8Array([1]) } : init) }), /rejected/);
  assert.equal(f.row.status, 'failed');
  assert.equal(f.objects.has(f.prefix + 'recording.json'), false);
  f.advance(110);
  assert.equal((await f.broker.sweep()).cleaned, 1);
});

test('the API-generated manifest composes, exports and keeps the scoped recording after a lost event', async t => {
  const f = await scopedFixture(t);
  await f.consume();
  const { read, kept, setExport, calls } = f.gateway;
  assert.equal((await read()).status, 'rendering');
  const s3Key = 'workspaces/' + owner.workspaceId + '/exports/' + EXPORT_ID + '/trailer.mp4';
  f.objects.set(s3Key, Buffer.from('synthetic export'));
  setExport({ state: 'completed', s3Key });
  assert.equal((await read()).status, 'ready');
  assert.equal(calls.startExport.length, 1);
  assert.equal(kept.get('trailer/trailer.mp4')?.toString(), 'synthetic export');
  assert.equal([...kept.keys()].filter(k => k.endsWith('.mp4')).length, 4);
  assert.deepEqual([...f.objects.keys()], [s3Key]);
});

// Opt in only with a disposable loopback Redis and a private temporary directory.
// The launcher seeds an empty Redis with the randomly generated test instance ID.
test('isolated BullMQ recording through the render worker and API', {
  skip: !process.env.TRAILER_TEST_REDIS_PORT, timeout: 180_000,
}, async t => {
  const port = Number(process.env.TRAILER_TEST_REDIS_PORT);
  const instance = process.env.TRAILER_TEST_INSTANCE;
  assert.ok(instance && /^[a-f0-9-]{36}$/.test(instance) && Number.isInteger(port) && port > 1024 && port < 65536);
  assert.equal(path.basename(tmpdir()), instance);
  const { createRedisClient, RedisEventBus } = await import('../src/infra/redis.ts');
  const { createLogger } = await import('../src/infra/logger.ts');
  const { ShutdownCoordinator } = await import('../src/infra/shutdown.ts');
  const { startRenderWorker } = await import('../src/workers/worker.ts');
  const url = 'redis://127.0.0.1:' + port;
  const redis = createRedisClient(url);
  t.after(() => redis.disconnect());
  assert.equal(await redis.get('trailer:test:instance') === instance, true);
  assert.equal(await redis.dbsize(), 1);
  const queues = new QueueService(url);
  const events = new RedisEventBus(url);
  const shutdown = new ShutdownCoordinator();
  const original = globalThis.fetch;
  t.after(async () => {
    const clean = await shutdown.shutdown('test');
    globalThis.fetch = original;
    await Promise.all([queues.close(), events.close()]);
    assert.ok(clean);
  });
  const live = { queues, redis, events };
  const good = await scopedFixture(t, false, live);
  const bad = await scopedFixture(t, false, live);
  bad.objects.set(bad.prefix + 'game/game.json', Buffer.from('{'));
  const offline = await scopedFixture(t, false, live);
  const denied = await scopedFixture(t, false, live);
  const runs = [good, bad, offline, denied];
  const journalFor = (id: string) => runs.find(f => f.delivery.runId === id)!.journal;
  const notifications: string[] = [];
  const notices = new Map<string, unknown>();
  const delivered = Promise.withResolvers<void>();
  for (const f of runs) {
    await events.subscribe(gameTrailerRecordChannel(f.delivery.runId), event => {
      notifications.push(f.delivery.runId);
      f.gateway.listeners.get(gameTrailerRecordChannel(f.delivery.runId))?.(event);
      notices.set(f.delivery.runId, event);
      if (notices.size === runs.length) delivered.resolve();
    });
    await queues.enqueueRenderExport('game_trailer_scoped', f.delivery);
  }
  assert.equal(await queues.renderExport.getPrioritizedCount(), runs.length);
  const claims: string[] = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(String(url)).origin, 'https://api.invalid');
    const id = new Headers(init?.headers).get('x-run');
    const f = runs.find(item => item.delivery.runId === id);
    assert.ok(f);
    if (String(url).endsWith('/claim')) claims.push(f.delivery.runId);
    if (f === offline) throw new Error('claim network unavailable');
    if (f === denied) return new Response(null, { status: 403 });
    return f.fetchImpl(url, init);
  };
  const { workers: [worker] } = await startRenderWorker({
    config: { REDIS_URL: url, RENDER_CONCURRENCY: 1, TRAILER_BROKER_ORIGIN: 'https://api.invalid' } as never,
    db: {} as never, storage: {} as never, eventBus: events, queues, logger: createLogger({ sink() {} }),
    trailerJournal: {
      resolve: (workspace, id) => journalFor(id).resolve(workspace, id),
      update: (run, decide) => journalFor(run.runId).update(run, decide),
    },
    workerId: instance, shutdown,
  });
  const outcomes = new Map<string, string>();
  await new Promise<void>((resolve, reject) => {
    const done = (id: string, state: string) => {
      outcomes.set(id, state);
      if (outcomes.size === runs.length) resolve();
    };
    worker.on('completed', job => done(job.id!, 'completed'));
    worker.on('failed', job => done(job!.id!, 'failed'));
    worker.on('error', reject);
  });
  assert.equal(outcomes.get(gameTrailerRecordJobId(good.delivery.runId)), 'completed');
  assert.equal(outcomes.get(gameTrailerRecordJobId(bad.delivery.runId)), 'failed');
  assert.equal(claims.length, runs.length);
  await delivered.promise;
  for (const f of [bad, offline, denied]) {
    const id = f.delivery.runId;
    await f.gateway.runner.idle();
    assert.equal(outcomes.get(gameTrailerRecordJobId(id)), 'failed');
    assert.deepEqual(notices.get(id), { state: 'failed' });
    assert.equal(f.row.status, 'failed');
    assert.equal(f.row.stage?.phase, 'closed');
    assert.equal(f.gateway.listeners.has(gameTrailerRecordChannel(id)), false);
  }
  assert.deepEqual(notifications.sort(), runs.map(f => f.delivery.runId).sort());
  assert.deepEqual(notices.get(good.delivery.runId), { state: 'completed' });
  assert.deepEqual(notices.get(bad.delivery.runId), { state: 'failed' });
  assert.equal(bad.row.status, 'failed');
  bad.advance(110);
  assert.equal((await bad.broker.sweep()).cleaned, 1);
  assert.equal(bad.objects.size, 0);
  assert.equal(good.row.status, 'composing');
  const manifest = JSON.parse(good.objects.get(good.prefix + 'recording.json')!.toString());
  assert.equal(manifest.clips.length, 3);
  const { execFileSync } = await import('node:child_process');
  for (const clip of manifest.clips) {
    const bytes = good.objects.get(good.prefix + clip)!;
    const stream = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height,duration', '-of', 'json', 'pipe:0'],
    { input: bytes, encoding: 'utf8' })).streams[0];
    assert.equal(stream.codec_name, 'h264');
    assert.ok(stream.width > 0 && stream.height > 0 && Number(stream.duration) > 0);
  }
  assert.equal(good.objects.get(good.prefix + 'cover.png')?.toString('ascii', 1, 4), 'PNG');
  assert.equal((await good.gateway.read()).status, 'rendering');
  const s3Key = 'workspaces/' + owner.workspaceId + '/exports/' + EXPORT_ID + '/trailer.mp4';
  good.objects.set(s3Key, Buffer.from('synthetic export'));
  good.gateway.setExport({ state: 'completed', s3Key });
  assert.equal((await good.gateway.read()).status, 'ready');
  assert.equal(good.gateway.kept.size, 4);
  assert.deepEqual([...good.objects.keys()], [s3Key]);
});

// Trailer progress per recorded clip, and what deleting a game reports about the trailer it cancelled.
const brief: GameBrief = { prompt: 'A small space racer', genre: 'racing', style: 'pixel', setting: 'space', multiplayer: false };

/** Records three fixture clips and renders a fixture MP4 instead of driving Chromium and FFmpeg. */
class StubTrailerProjects extends GameProjects {
  protected override async recordTrailer(_id: string, root: string, runId: string, onClip: (clips: string[]) => Promise<void>) {
    const clips: string[] = [];
    await mkdir(path.join(root, 'trailer/clips'), { recursive: true });
    for (let index = 1; index <= 3; index++) {
      const file = `trailer/clips/${runId}-${index}.mp4`;
      await writeFile(path.join(root, file), 'test-only clip bytes');
      clips.push(file);
      await onClip([...clips]);
    }
    return { clips, hasAudio: false };
  }
  protected override async composeTrailer(_game: GameCard, _root: string, _clips: string[], onProject: (id: string) => Promise<void>) {
    const projectId = '11111111-1111-4111-8111-111111111111';
    await onProject(projectId);
    return projectId;
  }
  protected override async renderTrailer() {
    const file = path.join(path.dirname(this.root), 'fixture-export.mp4');
    await writeFile(file, 'test-only rendered bytes');
    return file;
  }
}

/** Trailer and media stores kept in memory, as PostgreSQL and Shelf keep them in the cloud; `saved` keeps each write. */
function memoryStores() {
  const trailers = new Map<string, StoredGameTrailer>();
  const media = new Map<string, Buffer>();
  const saved: StoredGameTrailer[] = [];
  const trailerStore: GameTrailerStore = {
    read: async gameId => trailers.get(gameId) ?? null,
    begin: async (gameId, trailer) => { trailers.set(gameId, trailer); saved.push(trailer); return trailer; },
    save: async (gameId, trailer) => { trailers.set(gameId, trailer); saved.push(trailer); },
    replace: async (gameId, expected, next) => {
      const current = trailers.get(gameId);
      if (current?.runId !== expected.runId || current.updatedAt !== expected.updatedAt) return false;
      trailers.set(gameId, next);
      return true;
    },
    ownerAlive: async () => true,
    keepAlive: () => () => {},
    remove: async gameId => { trailers.delete(gameId); },
  };
  const mediaStore: GameMediaStore = {
    keep: async (gameId, name, file) => { media.set(`${gameId}/${name}`, await readFile(file)); },
    read: async (gameId, name) => media.get(`${gameId}/${name}`) ?? null,
    remove: async gameId => { for (const key of media.keys()) if (key.startsWith(`${gameId}/`)) media.delete(key); },
  };
  return { trailers, saved, trailerStore, mediaStore };
}

async function waitTrailer(service: GameProjects, id: string): Promise<GameTrailer> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const job = await service.trailer(id);
    if (job.status === 'ready' || job.status === 'failed') return job;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('Trailer fixture did not reach a terminal state');
}

test('a running trailer reports each recorded clip, and deleting its game reports the trailer the store cancelled', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'openmotion-trailer-progress-'));
  try {
    const stores = memoryStores();
    const service = new StubTrailerProjects(workspace, path.join(workspace, 'templates'));
    service.setTrailerStore(stores.trailerStore);
    service.setMediaStore(stores.mediaStore);
    const { game } = await service.create(brief);
    await service.status(game.id, 'ready');

    const start = await service.startTrailer(game.id);
    assert.deepEqual([start.progress, start.recordedClips, start.totalClips], [0, 0, 3], 'a run starts with its planned clips');
    assert.equal(typeof start.stepStartedAt, 'string');
    assert.equal((await waitTrailer(service, game.id)).status, 'ready');
    const recording = stores.saved.filter(job => job.status === 'recording' && job.recordedClips);
    assert.deepEqual(recording.map(job => [job.progress, job.recordedClips, job.totalClips]), [[0.1, 1, 3], [0.2, 2, 3], [0.3, 3, 3]],
      'progress moves on with each clip');
    const steps = stores.saved.map(job => Date.parse(job.stepStartedAt!));
    assert.ok(steps.every((at, index) => index === 0 || at >= steps[index - 1]), 'each step starts after the one before');
    assert.equal(stores.saved.find(job => job.status === 'composing')?.recordedClips, 3);

    // A store that kept the running trailer as cancelled has the deletion report it; nothing is reported otherwise.
    stores.trailerStore.remove = async gameId => { stores.trailers.delete(gameId); return { status: 'cancelled', stage: 'recording' }; };
    assert.deepEqual(await service.delete(game.id), { deleted: true, id: game.id, cancelledTrailer: { status: 'cancelled', stage: 'recording' } });
    const plain = new GameProjects(workspace, path.join(workspace, 'templates'));
    const other = await plain.create(brief);
    assert.deepEqual(await plain.delete(other.game.id), { deleted: true, id: other.game.id }, 'the response is unchanged without a cancelled trailer');
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

// Trailer clips are captured as JPEG screencast frames and encoded once to H.264 after the browser closed.
const runTool = promisify(execFile);

test('each captured frame keeps its real on-screen time, the last one until capture stopped', () => {
  assert.deepEqual(frameDurations([10, 10.1, 10.5], 11).map(value => Number(value.toFixed(3))), [0.1, 0.4, 0.5]);
  // A last frame sent as capture stopped still shows for one 30 fps frame.
  assert.equal(Number(frameDurations([10, 11], 11)[1].toFixed(4)), Number((1 / 30).toFixed(4)));
  assert.equal(
    frameConcatList(['f-1.jpg', 'f-2.jpg'], [0.1, 0.4]),
    "ffconcat version 1.0\nfile 'f-1.jpg'\nduration 0.100000\nfile 'f-2.jpg'\nduration 0.400000\nfile 'f-2.jpg'\n",
  );
  assert.equal(screencastVideoFilter({ width: 720, height: 1280 }, 'fps=30'), "crop='min(720,iw)':'min(1280,ih)':0:0,pad=720:1280:0:0,fps=30");
});

test('an audio encode that throws, times out or is killed leaves the clip without audio; a failed silent encode fails the clip', async () => {
  const clip = { relative: 'c.mp4', target: '/tmp/c.mp4', dir: '/tmp', input: ['-i', 'x'], videoFilter: 'fps=30', audio: '/tmp/a.webm', timing: {} };
  const calls: string[][] = [];
  const outcomes: Array<() => Promise<{ code: number | null; stderr: string }>> = [];
  const execute = async (_command: string, args: string[]) => { calls.push(args); return outcomes.shift()!(); };
  outcomes.push(async () => { throw new Error('Command timed out after 60000ms'); }, async () => ({ code: 0, stderr: '' }));
  assert.equal(await encodeTrailerClip(clip, 'ffmpeg', '/tmp', execute), false, 'a thrown audio encode falls back to the silent one');
  assert.equal(calls.at(-1)?.includes('-an'), true);
  outcomes.push(async () => ({ code: null, stderr: 'killed' }), async () => ({ code: 0, stderr: '' }));
  assert.equal(await encodeTrailerClip(clip, 'ffmpeg', '/tmp', execute), false, 'a killed audio encode is not a clip with audio');
  outcomes.push(async () => ({ code: 0, stderr: '' }));
  assert.equal(await encodeTrailerClip(clip, 'ffmpeg', '/tmp', execute), true);
  outcomes.push(async () => ({ code: null, stderr: 'killed' }));
  await assert.rejects(encodeTrailerClip({ ...clip, audio: null }, 'ffmpeg', '/tmp', execute), /Gameplay encoding failed \(killed\)/);
});

async function ffmpegAvailable() {
  // fail-open: a missing ffmpeg only means this machine cannot run the recording test.
  return runTool('ffmpeg', ['-version']).then(() => true, () => false);
}

async function probe(file: string) {
  const { stdout } = await runTool('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,pix_fmt,nb_frames:format=duration', '-of', 'json', file]);
  return JSON.parse(stdout) as { streams: Array<Record<string, string | number>>; format: { duration: string } };
}

const execute = async (command: string, args: string[], cwd: string) =>
  runTool(command, args, { cwd }).then(() => ({ code: 0, stderr: '' }), (error: { code?: number; stderr?: string }) => ({ code: error.code ?? 1, stderr: error.stderr ?? '' }));

test('captured page frames encode to a 5-second 30 fps H.264 clip at the page size, with or without audio', async t => {
  // fail-open: a missing browser only means this machine cannot run the recording test.
  if (!await ffmpegAvailable() || !await browserExecutable().catch(() => undefined)) {
    t.skip('Local Chrome or ffmpeg is unavailable; no download attempted');
    return;
  }
  const work = await mkdtemp(path.join(tmpdir(), 'trailer-clip-'));
  const viewport = { width: 1280, height: 720, deviceScaleFactor: 1 };
  const browser = await launchGameBrowser(await browserAutomation(runtimeRoot), { executablePath: await browserExecutable(), userDataDir: path.join(work, 'profile'), defaultViewport: viewport });
  try {
    const page = await browser.newPage();
    await page.setContent('<body style="margin:0;background:#123"><div id="b" style="position:absolute;width:120px;height:120px;background:#fbbf24"></div><script>let x=0;setInterval(()=>{x=(x+16)%1100;b.style.left=x+"px";b.style.top=(100+x/4)+"px"},33)</script></body>');
    const frames = path.join(work, 'frames');
    await mkdir(frames);
    const capture = await startJpegFrameCapture(page, frames);
    await new Promise(resolve => setTimeout(resolve, 6000));
    const stopped = await capture.stop();
    await browser.close();
    assert(stopped.captured > 10, `the browser sent frames (${stopped.captured})`);
    const videoFilter = screencastVideoFilter(viewport, `fps=30,scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,tpad=stop_mode=clone:stop_duration=5`);
    const clip = { relative: 'clip.mp4', target: path.join(work, 'clip.mp4'), dir: frames, input: stopped.input, videoFilter, audio: null, timing: {} };
    assert.equal(await encodeTrailerClip(clip, 'ffmpeg', work, execute), false);
    const info = await probe(clip.target);
    assert.deepEqual(info.streams.map(stream => stream.codec_type), ['video'], 'no audio track without captured audio');
    const [stream] = info.streams;
    assert.deepEqual([stream.codec_name, stream.pix_fmt, stream.width, stream.height, stream.r_frame_rate, Number(stream.nb_frames)], ['h264', 'yuv420p', 1280, 720, '30/1', 150]);
    assert(Math.abs(Number(info.format.duration) - 5) < 0.05, info.format.duration);

    // Captured audio is encoded with the video in the same pass.
    const audio = path.join(work, 'audio.webm');
    await runTool('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-c:a', 'libopus', audio]);
    const voiced = { ...clip, target: path.join(work, 'voiced.mp4'), audio };
    assert.equal(await encodeTrailerClip(voiced, 'ffmpeg', work, execute), true);
    assert.deepEqual((await probe(voiced.target)).streams.map(item => `${item.codec_type}:${item.codec_name}`), ['video:h264', 'audio:aac']);
    // Audio that cannot be encoded leaves the clip without it, as before.
    const broken = { ...clip, target: path.join(work, 'broken.mp4'), audio: path.join(work, 'missing.webm') };
    assert.equal(await encodeTrailerClip(broken, 'ffmpeg', work, execute), false);
  } finally {
    await browser.close();
    await rm(work, { recursive: true, force: true });
  }
});
