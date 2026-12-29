import { createWriteStream } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { cloudTrailerMediaUrl, GameError, gameTrailerComposition, SHELF_BINDING_FIELDS, type GameProjects, type GameTrailerRunner } from '../../game-projects.ts';
import { EDGE_NO_STORE_HEADERS } from '../../shared/http-header.ts';
import { singleByteRange } from '../../src/infra/byte-range.ts';
import type { GameCard } from '../../shared/game-contract.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { GameMediaStore, GameTrailerStore, StoredGameTrailer } from '../../src/contracts/game-media.ts';
import type { ScopedRecording } from '../../src/services/trailer-broker.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import { gameTrailerRecordChannel, jobChannel } from '../../src/infra/redis.ts';
import { gameTrailerStagingPrefix } from '../../src/infra/storage.ts';
import { isGameWebFile } from '../../src/services/game-bundle-files.ts';
import type { ExportJobRecord, StartExportOptions } from '../../src/services/export-service.ts';
import type { CreateProjectInput } from '../../src/services/workspace-service.ts';
import { GAME_TRAILER_RECORDING_FILE, type GameTrailerRecording } from '../../src/workers/game-trailer-record.ts';

/** Serve only the authenticated owner's trailer. Legacy MP4 links redirect without returning any video bytes. */
export async function serveCloudTrailerMedia(games: Pick<GameProjects, 'trailer' | 'staticFile'>, id: string, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const headers = { ...EDGE_NO_STORE_HEADERS, 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' };
  const missing = () => new Response(null, { status: 404, headers });
  try {
    const legacy = /\/games\/[^/]+\/play\/(trailer\/.*)$/.exec(url.pathname);
    const clip = /\/trailer\/clips\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    const file = legacy?.[1] ?? (clip ? `trailer/clips/${clip[1]}.mp4`
      : url.pathname.endsWith('/trailer/video') ? 'trailer/trailer.mp4' : null);
    if (!file) return missing();
    const job = await games.trailer(id);
    if (job.status !== 'ready' || !job.videoUrl) return missing();
    const run = new URL(job.videoUrl, url).searchParams.get('run');
    const requested = url.searchParams.getAll('run');
    if (!run || requested.length > 1 || (requested.length && requested[0] !== run)) return missing();
    const location = cloudTrailerMediaUrl(id, file, run);
    if (file === 'trailer/trailer.mp4') {
      if (!legacy && !requested.length) return missing();
    } else if (!job.clips?.includes(location)) return missing();
    if (legacy) return new Response(null, { status: 307, headers: { ...headers, Location: location } });

    const { data } = await games.staticFile(id, file);
    // The MP4 is overwritten in place. Discard bytes if a new recording began during the read.
    const current = await games.trailer(id);
    if (current.status !== 'ready' || current.videoUrl !== job.videoUrl) return missing();
    const rangeHeader = request.method === 'GET' && !request.headers.has('if-range') ? request.headers.get('range') : null;
    const range = rangeHeader ? singleByteRange(rangeHeader, data.length) : undefined;
    if (range === null) {
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${data.length}` } });
    }
    const body = range ? data.subarray(range.start, range.end) : data;
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(body), {
      status: range ? 206 : 200,
      headers: {
        ...headers, 'Content-Type': 'video/mp4', 'X-Content-Type-Options': 'nosniff',
        'Content-Length': String(body.length), 'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': range.contentRange } : {}),
      },
    });
  } catch (error) {
    if ((error instanceof GameError && error.status < 500) || (error as NodeJS.ErrnoException)?.code === 'ENOENT') return missing();
    throw error;
  }
}

/** The state of a run's recording job on the render queue. */
export type TrailerRecordJobState = 'pending' | 'completed' | 'failed' | 'missing';

/** The api services a cloud trailer uses; the same ones the studio's project and export routes call (OPEND-6533). */
export type CloudTrailerServices = {
  storage: StoragePort;
  scopedRecording?: ScopedRecording;
  enqueueRecord(payload: { workspaceId: string; runId: string; gameId: string; mode: 'default' | 'playable_fail_close' }): Promise<void>;
  recordJobState(runId: string): Promise<TrailerRecordJobState>;
  createProject(ctx: AuthContext, input: CreateProjectInput): Promise<{ projectId: string }>;
  startExport(ctx: AuthContext, projectId: string, options: StartExportOptions): Promise<{ job: Pick<ExportJobRecord, 'id'> }>;
  getExport(ctx: AuthContext, jobId: string): Promise<Pick<ExportJobRecord, 'state' | 's3Key' | 'errorMessage'>>;
  /** The person's own identity for the trailer's project and export: an Agent acting for them, never above editor. */
  authContext(owner: { workspaceId: string; userId: string }): AuthContext;
  /** Calls `onEvent` with each event published on `channel` until the returned function is called. */
  subscribe(channel: string, onEvent: (event: unknown) => void): Promise<() => Promise<void>>;
  /** Where gsap and the other runtime files the trailer project loads are installed. */
  runtimeRoot: string;
};

/** The game fields the trailer composition shows, kept beside the staged game so any replica can compose it. */
type StagedCard = { publicId: string; mode: 'default' | 'playable_fail_close'; game: Pick<GameCard, 'title' | 'description' | 'controls' | 'genre' | 'multiplayer' | 'i18n' | 'orientation'> };
const CARD_FILE = 'card.json';
const MAX_STAGED_BYTES = 256 * 1024 * 1024;
/** How long a run may wait for its recording job while the api still stages the game. */
const RECORD_QUEUE_GRACE_MS = 10 * 60_000;
/** How long other replicas leave a run's long step (composing, keeping the video) to the replica that began it. */
const CLAIM_MS = 5 * 60_000;
/** How long a step may keep failing in a way a later try may get past before the run fails. */
const RETRY_FOR_MS = 10 * 60_000;
/** How long the replica that started or composed a run listens for its jobs' events; status reads cover the rest. */
const FOLLOW_MS = 2 * 60 * 60_000;

/** A run's steps; keeping the finished video is the rendering status's long step. */
type TrailerStep = 'recording' | 'composing' | 'rendering' | 'keeping';
const STEP_LABEL: Record<TrailerStep, string> = { recording: 'Recording', composing: 'Composing', rendering: 'Rendering', keeping: 'Rendering' };
const running = (status: StoredGameTrailer['status']) => status === 'recording' || status === 'composing' || status === 'rendering';
const age = (iso: string | undefined) => (iso ? Date.now() - Date.parse(iso) : Number.POSITIVE_INFINITY);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** Errors a later try cannot get past: a refused request, or a staged file that is gone. */
function definitive(error: unknown): boolean {
  const { status, name, $metadata } = (error ?? {}) as { status?: unknown; name?: unknown; $metadata?: { httpStatusCode?: number } };
  if (name === 'NoSuchKey' || $metadata?.httpStatusCode === 404) return true;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/**
 * The game files worker-render may hold to play the game: what the game serves to players, without hidden files,
 * `game.json` (staged separately without its Shelf binding) or the private folders a game is never played from.
 */
async function playableFilesUnder(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const relative = path.relative(base, full).split(path.sep).join('/');
    if (entry.name.startsWith('.') || !isGameWebFile(relative) || relative.toLowerCase() === 'game.json') continue;
    if (entry.isDirectory()) out.push(...await playableFilesUnder(full, base));
    else if (entry.isFile()) out.push(relative);
  }
  return out;
}

const mimeFor = (name: string) => ({ '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' } as Record<string, string>)[path.extname(name).toLowerCase()] ?? 'application/octet-stream';

/**
 * Runs a person's game trailers in the cloud (OPEND-6533). The api stages the game revision in object storage and
 * queues its recording on `worker-render`, which has Chromium and FFmpeg but none of the person's credentials. Once
 * the clips are back, the api composes an editable Motion project, renders it with the cloud export, and keeps the
 * MP4 and clips in Shelf like any other trailer file. Each step starts when a status read finds its input ready, so
 * any replica moves a run on, and a run is alive while the job of its current step is.
 */
export function cloudTrailerRunner(options: {
  services: CloudTrailerServices;
  owner: { workspaceId: string; userId: string };
  trailers: GameTrailerStore;
  media: GameMediaStore;
}): GameTrailerRunner & { idle(): Promise<void> } {
  const { services, owner, trailers, media } = options;
  const { storage } = services;
  const prefixOf = (runId: string) => gameTrailerStagingPrefix(owner.workspaceId, runId);
  const ctx = () => services.authContext(owner);
  const latest = async (gameId: string, job: StoredGameTrailer) => (await trailers.read(gameId)) ?? job;
  /** Records `next` unless the run changed since `job` was read; null when another replica or the worker moved it on. */
  const write = async (gameId: string, job: StoredGameTrailer, next: StoredGameTrailer): Promise<StoredGameTrailer | null> => {
    let updatedAt = new Date().toISOString();
    if (updatedAt === job.updatedAt) updatedAt = new Date(Date.parse(updatedAt) + 1).toISOString();
    const saved = { ...next, updatedAt };
    return (await trailers.replace(gameId, job, saved)) ? saved : null;
  };
  /** Moves the run on unchanged; writing it renews it, so a run stays alive while its current step's job does. */
  const renew = async (gameId: string, job: StoredGameTrailer) =>
    (await write(gameId, job, { ...job, retrying: undefined })) ?? latest(gameId, job);
  const fail = async (gameId: string, job: StoredGameTrailer, error: string): Promise<StoredGameTrailer> => {
    const failed = await write(gameId, job, { ...job, status: 'failed', error: error.slice(0, 2000), claimedAt: undefined, retrying: undefined, exportJobId: undefined });
    if (!failed) return latest(gameId, job);
    await storage.deletePrefix(prefixOf(job.runId)).catch(() => 0);
    return failed;
  };
  /** A step that threw: the run fails when a later try cannot help or tries kept failing; otherwise the next read tries again. */
  const retry = async (gameId: string, job: StoredGameTrailer, step: TrailerStep, error: unknown): Promise<StoredGameTrailer> => {
    // Only failures of the same step count; one an earlier step left behind does not shorten this step's tries.
    const since = job.retrying?.step === step ? job.retrying.since : undefined;
    if (definitive(error) || (since && age(since) > RETRY_FOR_MS)) return fail(gameId, job, `${STEP_LABEL[step]} failed: ${messageOf(error)}`);
    if (since && !job.claimedAt) return job;
    return (await write(gameId, job, { ...job, claimedAt: undefined, retrying: { step, since: since ?? new Date().toISOString() } })) ?? latest(gameId, job);
  };
  /**
   * Keeps the claim on a run renewed while this replica works on a long step, so a slow step is not taken over.
   * The returned function stops renewing and gives the run as last written, to write the step's result over.
   */
  const hold = (gameId: string, claimed: StoredGameTrailer) => {
    let current = claimed;
    let renewing = Promise.resolve();
    const timer = setInterval(() => {
      renewing = renewing.then(async () => {
        const next = await write(gameId, current, { ...current, claimedAt: new Date().toISOString() }).catch(() => null);
        if (next) current = next;
      });
    }, CLAIM_MS / 3);
    timer.unref?.();
    return async () => {
      clearInterval(timer);
      await renewing;
      return current;
    };
  };
  const readJson = async <T>(key: string): Promise<T> => JSON.parse((await storage.getObjectBuffer(key, MAX_STAGED_BYTES)).toString('utf8')) as T;

  /** Builds the trailer's Motion project from the recording and starts its cloud export; gives the run's rendering fields. */
  const compose = async (gameId: string, job: StoredGameTrailer): Promise<Pick<StoredGameTrailer, 'status' | 'progress' | 'projectId' | 'exportJobId' | 'stepStartedAt'>> => {
    const prefix = prefixOf(job.runId);
    const [recording, card] = await Promise.all([
      readJson<GameTrailerRecording>(`${prefix}${GAME_TRAILER_RECORDING_FILE}`),
      readJson<StagedCard>(`${prefix}${CARD_FILE}`),
    ]);
    const clips = recording.clips.map((_, index) => `assets/gameplay-${index + 1}.mp4`);
    const { composition, files } = gameTrailerComposition(card.game, clips, recording.cover.path, { withAudio: recording.hasAudio, mode: card.mode });
    const title = composition.title.replace(/[\x00-\x1f]/g, ' ').slice(0, 100);
    const binary = async (projectPath: string, key: string) => ({ path: projectPath, data: await storage.getObjectBuffer(key, MAX_STAGED_BYTES), mimeType: mimeFor(projectPath), isText: false });
    const initialFiles: CreateProjectInput['initialFiles'] = [
      ...files.map(file => ({ path: file.path, content: file.content })),
      { path: 'hyperframes.json', content: JSON.stringify({ name: title, entry: 'index.html', width: composition.width, height: composition.height, fps: composition.fps, duration: composition.duration }, null, 2) + '\n' },
      { path: 'motion-project.json', content: JSON.stringify({ title, namingLanguage: 'zh-CN' }, null, 2) + '\n' },
      { path: 'assets/gsap.min.js', data: await readFile(path.join(services.runtimeRoot, 'node_modules/gsap/dist/gsap.min.js')), mimeType: 'text/javascript', isText: true },
      ...await Promise.all(recording.clips.map((clip, index) => binary(clips[index], `${prefix}${clip}`))),
      await binary(recording.cover.path, `${prefix}${recording.cover.name}`),
    ];
    // Both requests are idempotent by run, so composing a run again after a replica stopped mid-way reuses its project.
    const { projectId } = await services.createProject(ctx(), { title, requestId: `trailer-${job.runId}`, initialFiles });
    const { job: exportJob } = await services.startExport(ctx(), projectId, {
      requestId: `trailer-${job.runId}`,
      compositionPath: 'index.html',
      outputName: 'trailer.mp4',
      format: 'mp4',
      phase1: true,
      skipArchive: true,
      expected: { width: composition.width, height: composition.height, fps: composition.fps, duration: composition.duration, audio: recording.hasAudio ? 'optional' : 'silent' },
    });
    return { status: 'rendering', progress: 0.7, projectId, exportJobId: exportJob.id, stepStartedAt: new Date().toISOString() };
  };

  /** Keeps the finished MP4 and the clips with the game's other trailer files, and forgets the staged copy. */
  const finish = async (gameId: string, job: StoredGameTrailer, s3Key: string, release: () => Promise<StoredGameTrailer>): Promise<StoredGameTrailer | null> => {
    const prefix = prefixOf(job.runId);
    const [recording, card] = await Promise.all([
      readJson<GameTrailerRecording>(`${prefix}${GAME_TRAILER_RECORDING_FILE}`),
      readJson<StagedCard>(`${prefix}${CARD_FILE}`),
    ]);
    const dir = await mkdtemp(path.join(tmpdir(), 'opengame-trailer-'));
    try {
      const keep = async (name: string, key: string) => {
        const file = path.join(dir, path.basename(name));
        const object = await storage.getObjectStream(key);
        await pipeline(object.stream, createWriteStream(file));
        await media.keep(gameId, name, file, mimeFor(name));
      };
      for (const clip of recording.clips) await keep(clip, `${prefix}${clip}`);
      await keep('trailer/trailer.mp4', s3Key);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    const current = await release();
    const ready = await write(gameId, current, {
      ...current,
      status: 'ready',
      progress: 1,
      clips: recording.clips.map(clip => cloudTrailerMediaUrl(card.publicId, clip)),
      videoUrl: cloudTrailerMediaUrl(card.publicId, 'trailer/trailer.mp4', job.runId),
      exportJobId: undefined,
      claimedAt: undefined,
      retrying: undefined,
    });
    if (!ready) return null;
    // Earlier runs' clips are no longer shown; dropping them keeps the game's kept files within storage limits.
    await media.remove(gameId, name => name.startsWith('trailer/clips/') && !name.startsWith(`trailer/clips/${job.runId}-`)).catch(() => {});
    await storage.deletePrefix(prefix).catch(() => 0);
    return ready;
  };

  /** Takes the run's long step for this replica; null when another replica has it or moved the run on. */
  const claim = async (gameId: string, job: StoredGameTrailer) =>
    age(job.claimedAt) < CLAIM_MS ? null : write(gameId, job, { ...job, claimedAt: new Date().toISOString() });

  /** Moves the run one step on from what its current step waits for. */
  const step = async (gameId: string, job: StoredGameTrailer): Promise<StoredGameTrailer> => {
    const stage: TrailerStep = job.status === 'recording' ? 'recording' : job.status === 'composing' ? 'composing' : 'rendering';
    try {
      if (job.status === 'recording') {
        const state = await services.recordJobState(job.runId);
        if (state === 'pending') return renew(gameId, job);
        // The api queues the recording only once the game is staged, and keeps the run marked as worked on while it
        // stages, however long that takes; the grace window covers a replica that stopped while staging.
        if (state === 'missing' && (age(job.updatedAt) < RECORD_QUEUE_GRACE_MS || await trailers.ownerAlive(gameId, job))) return job;
        // The worker moves the run on before its job ends; a run still recording now was left by it.
        const current = await latest(gameId, job);
        if (current.runId !== job.runId || current.status !== 'recording') return running(current.status) && current.runId === job.runId ? step(gameId, current) : current;
        return fail(gameId, current, 'Recording failed: the recording job stopped before it finished.');
      }
      if (job.status === 'composing') {
        const claimed = await claim(gameId, job);
        if (!claimed) return latest(gameId, job);
        const release = hold(gameId, claimed);
        let started: Awaited<ReturnType<typeof compose>>;
        try {
          started = await compose(gameId, claimed);
        } catch (error) {
          return retry(gameId, await release(), 'composing', error);
        }
        const current = await release();
        const rendering = await write(gameId, current, { ...current, ...started, claimedAt: undefined, retrying: undefined });
        if (rendering?.exportJobId) { const exportJobId = rendering.exportJobId; follow(gameId, rendering.runId, () => jobChannel(exportJobId), finished); }
        return rendering ?? latest(gameId, current);
      }
      if (job.status === 'rendering' && job.exportJobId) {
        const exported = await services.getExport(ctx(), job.exportJobId);
        if (exported.state === 'completed' && exported.s3Key) {
          const claimed = await claim(gameId, job);
          if (!claimed) return latest(gameId, job);
          const release = hold(gameId, claimed);
          try {
            return (await finish(gameId, claimed, exported.s3Key, release)) ?? latest(gameId, claimed);
          } catch (error) {
            return retry(gameId, await release(), 'keeping', error);
          }
        }
        if (exported.state === 'failed' || exported.state === 'cancelled' || exported.state === 'completed') {
          return fail(gameId, job, `Rendering failed: ${exported.errorMessage ?? exported.state}`);
        }
        return renew(gameId, job);
      }
      return job;
    } catch (error) {
      return retry(gameId, job, stage, error);
    }
  };

  // Work this replica is doing on a run, and the job events it listens to for the run; the store's claims, not these,
  // keep replicas from doing the same work twice.
  const working = new Map<string, Promise<void>>();
  const following = new Map<string, () => void>();
  const unfollow = (runId: string) => { following.get(runId)?.(); following.delete(runId); };
  const again = new Set<string>();
  const kick = (gameId: string, runId: string) => {
    // An event that arrives while the run is being moved on may report what that pass did not see yet.
    if (working.has(runId)) { again.add(runId); return; }
    const task = (async () => {
      const job = await trailers.read(gameId);
      const next = job?.runId === runId && running(job.status) ? await step(gameId, job) : job;
      if (next?.runId !== runId || !running(next.status)) unfollow(runId);
    })()
      .catch(error => console.warn('[game-trailers] Could not move a cloud trailer on', { runId, error: messageOf(error) }))
      .finally(() => {
        working.delete(runId);
        if (again.delete(runId)) kick(gameId, runId);
      });
    working.set(runId, task);
  };
  const finished = (event: unknown) => ['completed', 'failed', 'cancelled'].includes(String((event as { state?: unknown } | null)?.state));
  /** Moves the run on as soon as `channel` reports that the job it waits for ended. */
  function follow(gameId: string, runId: string, channelOf: () => string, ends: (event: unknown) => boolean) {
    unfollow(runId);
    let channel: string;
    try {
      channel = channelOf();
    } catch (error) {
      console.warn('[game-trailers] Could not listen for a trailer job', { runId, error: messageOf(error) });
      return;
    }
    let stop: (() => Promise<void>) | undefined;
    let stopped = false;
    const timer = setTimeout(() => unfollow(runId), FOLLOW_MS);
    timer.unref?.();
    following.set(runId, () => { stopped = true; clearTimeout(timer); void stop?.().catch(() => {}); });
    void services.subscribe(channel, event => { if (ends(event)) kick(gameId, runId); })
      .then(unsubscribe => {
        stop = unsubscribe;
        if (stopped) void unsubscribe().catch(() => {});
        // The job may have ended before the subscription was in place.
        else kick(gameId, runId);
      })
      .catch(error => console.warn('[game-trailers] Could not listen for a trailer job', { runId, error: messageOf(error) }));
  }

  return {
    /** Status reads return what is recorded and move the run on in the background, so a read never waits on its work. */
    async advance(gameId, job) {
      kick(gameId, job.runId);
      return job;
    },
    async start(run) {
      const prefix = prefixOf(run.runId);
      follow(run.gameId, run.runId, () => gameTrailerRecordChannel(run.runId), () => true);
      // Staging can outlast the store's freshness window; nobody reads the run's job state until it is queued.
      const stopKeepingAlive = trailers.keepAlive(run.gameId, run.runId);
      try {
        await stage(run, prefix);
      } catch (error) {
        unfollow(run.runId);
        if (!services.scopedRecording) await storage.deletePrefix(prefix).catch(() => 0);
        throw error;
      } finally {
        stopKeepingAlive();
      }
    },
    async idle() {
      while (working.size) await Promise.all(working.values());
    },
  };
  async function stage(run: Parameters<GameTrailerRunner['start']>[0], prefix: string) {
    const binding = { ...owner, gameId: run.gameId, runId: run.runId };
    const scoped = services.scopedRecording;
    const prepared = await scoped?.prepare(binding, path.basename(run.gameDir), run.mode);
    const put = prepared?.stage ?? ((key: string, data: Buffer, mime: string) => storage.putObject(key, data, mime, data.length));
    const metadata = JSON.parse(await readFile(path.join(run.gameDir, 'game.json'), 'utf8')) as Record<string, unknown>;
    const files = await playableFilesUnder(run.gameDir);
    // The trailer shows the game's own cover, which may sit outside what the game serves.
    const cover = typeof metadata.cover === 'string' ? metadata.cover : '';
    const coverStaged = !cover || /^(?:[a-z]+:|\/)/i.test(cover) || files.includes(cover);
    if (!coverStaged && cover.split('/').every(part => part && !part.startsWith('.'))) files.push(cover);
    for (const file of files) {
      const bytes = await readFile(path.join(run.gameDir, ...file.split('/')));
      await put(`${prefix}game/${file}`, bytes, mimeFor(file));
    }
    for (const field of SHELF_BINDING_FIELDS) delete metadata[field];
    const metadataBytes = Buffer.from(JSON.stringify(metadata, null, 2));
    await put(`${prefix}game/game.json`, metadataBytes, 'application/json');
    const card: StagedCard = {
      publicId: run.publicId,
      mode: run.mode,
      game: { title: run.game.title, description: run.game.description, controls: run.game.controls, genre: run.game.genre, multiplayer: run.game.multiplayer, i18n: run.game.i18n, orientation: run.game.orientation },
    };
    const cardBytes = Buffer.from(JSON.stringify(card));
    await put(`${prefix}${CARD_FILE}`, cardBytes, 'application/json');
    if (scoped && prepared) {
      const delivery = await prepared.issue();
      // Dispatch may already have succeeded. Reconcile by authoritative status and expiry, never fall back.
      try { await scoped.dispatch(delivery); }
      catch { console.warn('[game-trailers] Recording dispatch unconfirmed'); }
      return;
    }
    await services.enqueueRecord({ workspaceId: owner.workspaceId, runId: run.runId, gameId: path.basename(run.gameDir), mode: run.mode });
  }
}
