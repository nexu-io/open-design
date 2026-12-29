import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { RenderExportPayloadMap } from '../contracts/jobs.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { Database } from '../db/client.ts';
import type { Logger } from '../infra/logger.ts';
import { gameTrailerRecordChannel, type RedisEventBus } from '../infra/redis.ts';
import { gameTrailerStagingPrefix } from '../infra/storage.ts';
import { GAME_TRAILER_CLIPS } from '../../shared/game-contract.ts';
import { finishGameTrailerRecording, gameTrailerStillRecording, readGameTrailerRun, recordGameTrailerClip, type GameTrailerRunState } from '../services/game-trailer-store.ts';

/** A staged game revision is at most this large; the api checked it against the game export limit before staging. */
const MAX_STAGED_FILE_BYTES = 64 * 1024 * 1024;

/** What one recording leaves on the worker's disk. */
export interface RecordedGameTrailer {
  /** Clip paths relative to `root`, such as `trailer/clips/<runId>-1.mp4`. */
  readonly clips: readonly string[];
  readonly root: string;
  readonly hasAudio: boolean;
  /** The cover image file and its path in the trailer project. */
  readonly cover: { readonly file: string; readonly path: string };
  dispose(): Promise<void>;
}

/** One timed step of a recording (see `TrailerRecordingPhase` in game-projects.ts). */
export type GameTrailerRecordPhase = { phase: string; ms: number } & Record<string, string | number | boolean>;

export type RecordGameTrailerFn = (input: {
  gameId: string;
  runId: string;
  mode: 'default' | 'playable_fail_close';
  metadata: Record<string, unknown>;
  files: readonly { path: string }[];
  read: (relative: string) => Promise<Buffer>;
  tmpDir: string;
  runtimeRoot?: string;
  /** Hears each finished clip; throwing stops the recording. */
  onClip?: (clips: readonly string[]) => Promise<void>;
  /** Hears how long each recording step took. */
  onPhase?: (event: GameTrailerRecordPhase) => void;
}) => Promise<RecordedGameTrailer>;

/** The game service as this worker uses it; loaded at run time so the strict cloud type check never reads it. */
interface GameProjectsModule {
  copyGameRevision(options: Parameters<RecordGameTrailerFn>[0] & { runtimeRoot?: string }): Promise<{
    service: {
      recordTrailerClips(id: string, runId: string, mode: 'default' | 'playable_fail_close', hooks?: {
        tmpDir?: string;
        onClip?: (clips: string[]) => Promise<void>;
        onPhase?: (event: GameTrailerRecordPhase) => void;
      }): Promise<{
        root: string; clips: string[]; hasAudio: boolean; cover: { file: string; path: string };
      }>;
    };
    dispose(): Promise<void>;
  }>;
}

/** Copies the staged revision into a temporary workspace and records it with the same code as the desktop. */
export const recordGameTrailerWithGameProjects: RecordGameTrailerFn = async (input) => {
  const moduleUrl = new URL('../../game-projects.ts', import.meta.url).href;
  const games = (await import(moduleUrl)) as GameProjectsModule;
  const copied = performance.now();
  const copy = await games.copyGameRevision(input);
  try {
    // Timing is diagnostic: a listener that throws never stops the recording or leaks the copied workspace.
    try {
      input.onPhase?.({ phase: 'copy_revision', ms: Math.round(performance.now() - copied), files: input.files.length });
    } catch {
      // fail-open: timing is diagnostic only; a listener failure must never stop a recording or leak the copy.
    }
    const recorded = await copy.service.recordTrailerClips(input.gameId, input.runId, input.mode, { tmpDir: input.tmpDir, onClip: input.onClip, onPhase: input.onPhase });
    return { ...recorded, dispose: () => copy.dispose() };
  } catch (error) {
    await copy.dispose();
    throw error;
  }
};

export interface GameTrailerRecordDeps {
  readonly db: Database;
  readonly storage: StoragePort;
  readonly logger: Logger;
  readonly runtimeRoot?: string;
  readonly tmpBaseDir?: string;
  readonly recordGameTrailerFn?: RecordGameTrailerFn;
  readonly finishRecording?: typeof finishGameTrailerRecording;
  /** Records each finished clip on the run, so its progress moves on while it records. */
  readonly recordClip?: typeof recordGameTrailerClip;
  /** Reads the run's row, to stop recording a run that ended meanwhile (its game was deleted) and to log why. */
  readonly readRun?: (run: { workspaceId: string; runId: string }) => Promise<GameTrailerRunState | null>;
  /** Tells the api replica that follows the run that its recording ended. */
  readonly eventBus?: Pick<RedisEventBus, 'publish'>;
}

/** The recording a worker leaves beside the staged game for the api to compose (OPEND-6533). */
export interface GameTrailerRecording {
  readonly clips: readonly string[];
  readonly hasAudio: boolean;
  readonly cover: { readonly name: string; readonly path: string };
}

export const GAME_TRAILER_RECORDING_FILE = 'recording.json';

/** Thrown from a clip callback when the run stopped recording meanwhile, for example because its game was deleted. */
export class GameTrailerRunEndedError extends Error {
  readonly run: GameTrailerRunState | null;
  constructor(run: GameTrailerRunState | null) {
    super(run ? `The trailer run is ${run.deleted ? 'deleted' : run.state} (${run.status ?? 'no status'})` : 'The trailer run no longer exists');
    this.name = 'GameTrailerRunEndedError';
    this.run = run;
  }
}

const elapsed = (since: number) => Math.round(performance.now() - since);
/** The fields a log line about a run's row carries. */
const runFields = (run: GameTrailerRunState | null | undefined) =>
  run ? { runState: run.state, runStatus: run.status, runDeleted: run.deleted, runError: run.error } : { runState: run === null ? 'missing' : 'unknown' };

/**
 * Executes a `game_trailer_record` job on `worker-render`: records the game revision the api staged under the run's
 * S3 prefix, uploads the clips and cover beside it with a `recording.json` manifest, and moves the run on to
 * composing. A failure fails the run. The worker never reads Shelf or holds the person's credentials.
 *
 * Every step is logged with its duration, so a slow recording shows where its time went. After each clip the worker
 * checks that the run is still recording; a run that ended meanwhile (its game was deleted) stops and is not uploaded.
 */
export async function processGameTrailerRecordJob(
  deps: GameTrailerRecordDeps,
  payload: RenderExportPayloadMap['game_trailer_record'],
): Promise<{ clips: number; ended?: true }> {
  const prefix = gameTrailerStagingPrefix(payload.workspaceId, payload.runId);
  const gamePrefix = `${prefix}game/`;
  const run = { workspaceId: payload.workspaceId, runId: payload.runId };
  const finish = deps.finishRecording ?? finishGameTrailerRecording;
  const readRun = deps.readRun ?? ((target: typeof run) => readGameTrailerRun(deps.db, target));
  const fields = { runId: payload.runId, workspaceId: payload.workspaceId, gameId: payload.gameId, mode: payload.mode };
  const started = performance.now();
  /** The run as last read, or undefined when it could not be read; a failed read never stops a recording. */
  const lookUp = () => readRun(run).catch((error: unknown) => {
    deps.logger.warn('Game trailer run could not be read', { ...fields, error: error instanceof Error ? error.message : String(error) });
    return undefined;
  });
  const stopIfEnded = async () => {
    const current = await lookUp();
    if (current !== undefined && !gameTrailerStillRecording(current)) throw new GameTrailerRunEndedError(current);
  };
  const recordClip = deps.recordClip ?? recordGameTrailerClip;
  /** After each clip: records the run's progress, then stops when the run ended meanwhile. */
  const clipDone = async (recordedClips: readonly string[]) => {
    // Progress is shown, not relied on; a failed write never stops a recording.
    await recordClip(deps.db, run, { recordedClips: recordedClips.length, totalClips: GAME_TRAILER_CLIPS }).catch((error: unknown) => {
      deps.logger.warn('Game trailer progress could not be recorded', { ...fields, recordedClips: recordedClips.length, error: error instanceof Error ? error.message : String(error) });
      return false;
    });
    await stopIfEnded();
  };
  let recorded: RecordedGameTrailer | undefined;
  const announce = (state: 'completed' | 'failed') =>
    deps.eventBus?.publish(gameTrailerRecordChannel(payload.runId), { state }).catch(() => 0);
  let clips: number;
  let hasAudio = false;
  let recordMs = 0;
  let uploadMs = 0;
  let uploadedBytes = 0;
  try {
    if (!deps.storage.listKeys) throw new Error('Object storage cannot list the staged game');
    const keys = await deps.storage.listKeys(gamePrefix);
    const metadata = JSON.parse((await deps.storage.getObjectBuffer(`${gamePrefix}game.json`, MAX_STAGED_FILE_BYTES)).toString('utf8'));
    const files = keys.map((key) => ({ path: key.slice(gamePrefix.length) })).filter((file) => file.path !== 'game.json');
    deps.logger.info('Game trailer recording started', { ...fields, files: files.length, listMs: elapsed(started) });
    const recordStarted = performance.now();
    recorded = await (deps.recordGameTrailerFn ?? recordGameTrailerWithGameProjects)({
      gameId: payload.gameId,
      runId: payload.runId,
      mode: payload.mode,
      metadata,
      files,
      read: (relative) => deps.storage.getObjectBuffer(`${gamePrefix}${relative}`, MAX_STAGED_FILE_BYTES),
      tmpDir: deps.tmpBaseDir ?? os.tmpdir(),
      runtimeRoot: deps.runtimeRoot,
      onClip: clipDone,
      onPhase: (event) => deps.logger.info('Game trailer recording step', { ...fields, ...event }),
    });
    recordMs = elapsed(recordStarted);
    // The last clip was checked before the cover; check once more before spending the upload on a run nobody composes.
    await stopIfEnded();
    const uploadStarted = performance.now();
    for (const clip of recorded.clips) {
      const bytes = await readFile(path.join(recorded.root, ...clip.split('/')));
      await deps.storage.putObject(`${prefix}${clip}`, bytes, 'video/mp4', bytes.byteLength);
      uploadedBytes += bytes.byteLength;
    }
    const coverName = `cover${path.extname(recorded.cover.file).toLowerCase()}`;
    const coverBytes = await readFile(recorded.cover.file);
    await deps.storage.putObject(`${prefix}${coverName}`, coverBytes, coverName.endsWith('.png') ? 'image/png' : 'application/octet-stream', coverBytes.byteLength);
    const recording: GameTrailerRecording = { clips: recorded.clips, hasAudio: recorded.hasAudio, cover: { name: coverName, path: recorded.cover.path } };
    const manifest = Buffer.from(JSON.stringify(recording));
    await deps.storage.putObject(`${prefix}${GAME_TRAILER_RECORDING_FILE}`, manifest, 'application/json', manifest.byteLength);
    uploadedBytes += coverBytes.byteLength + manifest.byteLength;
    uploadMs = elapsed(uploadStarted);
    clips = recorded.clips.length;
    hasAudio = recorded.hasAudio;
  } catch (error) {
    if (error instanceof GameTrailerRunEndedError) {
      // The run already has its end (cancelled with its game, failed by the api, or replaced); nothing composes it.
      deps.logger.info('Game trailer recording stopped because its run ended', { ...fields, ...runFields(error.run), totalMs: elapsed(started) });
      await deps.storage.deletePrefix(prefix).catch((cleanupError: unknown) => {
        deps.logger.warn('Game trailer staged copy could not be removed', { ...fields, error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError) });
      });
      await announce('failed');
      return { clips: 0, ended: true };
    }
    const message = error instanceof Error ? error.message : String(error);
    deps.logger.warn('Game trailer recording failed', { ...fields, error: message, totalMs: elapsed(started) });
    // A failed run is never composed, so its staged copy goes now.
    await finish(deps.db, run, { error: `Recording failed: ${message}` }).catch(() => false);
    await deps.storage.deletePrefix(prefix).catch(() => 0);
    await announce('failed');
    throw error;
  } finally {
    await recorded?.dispose().catch(() => {});
  }
  let moved: boolean;
  try {
    moved = await finish(deps.db, run, {});
  } catch (error) {
    // The write may have committed, so the recording stays: once this job ends, the api composes a run that moved on
    // and fails one still recording, removing its staged copy.
    deps.logger.warn('Game trailer recording could not be marked complete', { ...fields, error: error instanceof Error ? error.message : String(error) });
    await announce('completed');
    throw error;
  }
  const summary = { ...fields, clips, hasAudio, recordMs, uploadMs, uploadedBytes, totalMs: elapsed(started) };
  if (moved) {
    deps.logger.info('Game trailer recording finished', { ...summary, next: 'composing' });
  } else {
    // A run that is no longer recording (cancelled with its game, failed meanwhile, or replaced) is never composed;
    // its staged copy goes now.
    deps.logger.info('Game trailer recording finished after its run ended', { ...summary, ...runFields(await lookUp()) });
    await deps.storage.deletePrefix(prefix).catch(() => 0);
  }
  await announce('completed');
  return { clips };
}
