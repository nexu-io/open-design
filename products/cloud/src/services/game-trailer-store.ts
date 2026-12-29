import { hostname } from 'node:os';
import { and, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { JobState } from '../contracts/jobs.ts';
import type { GameTrailerStore, GameTrailerStoresByOwner, StoredGameTrailer } from '../contracts/game-media.ts';
import type { GameOwner } from '../contracts/game-store.ts';
import { gameTrailerRecordingProgress, type CancelledGameTrailer } from '../../shared/game-contract.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { jobs } from '../db/schema/jobs.ts';
import { jsonbText } from './agent-conversations.ts';

/** How often a replica marks the trailers it is running as worked on. */
export const TRAILER_HEARTBEAT_MS = 30_000;
/** An unfinished trailer nobody marked for this long was left by a replica that stopped. */
export const TRAILER_STALE_MS = 4 * TRAILER_HEARTBEAT_MS;

const KIND = 'game_trailer';
/** Why a run that was still going stopped when its game was deleted; kept on the cancelled row. */
export const GAME_DELETED_TRAILER_ERROR = 'Cancelled: the game was deleted while its trailer was running.';
const jsonb = (value: unknown): SQL => sql`${jsonbText(value)}::jsonb`;
// Times are the database's, so replicas whose clocks differ agree on whether a run is still renewed.
const dbNow = sql`now()`;
const fresh = sql`${jobs.updatedAt} > now() - make_interval(secs => ${TRAILER_STALE_MS / 1000})`;

function jobState(status: StoredGameTrailer['status']): JobState {
  return status === 'ready' ? 'completed' : status === 'failed' ? 'failed' : 'running';
}

function stateFields(trailer: StoredGameTrailer) {
  return {
    state: jobState(trailer.status),
    stage: trailer.status,
    // The record's progress is 0–1; the column, like every other job's, is a 0–100 percentage.
    progress: Math.round(Math.min(1, Math.max(0, trailer.progress ?? 0)) * 100),
    errorMessage: trailer.error ?? null,
    updatedAt: dbNow,
    ...(trailer.status === 'ready' || trailer.status === 'failed' ? { terminalAt: dbNow } : {}),
  };
}

/**
 * Keeps trailer progress in the `jobs` table (kind `game_trailer`, OPEND-6399), one row per run, so every API replica
 * shows the same trailer and finds one left by a replica that stopped. The run ID is the row's request ID; the record
 * the studio reads is its result. A running replica renews the row's `updated_at`; without that renewal the run is
 * reported as interrupted.
 */
export function createPgGameTrailerStores(db: Database, options: { workerId?: string } = {}): GameTrailerStoresByOwner {
  const workerId = options.workerId ?? `${hostname()}:${process.pid}`;
  return {
    forOwner(owner: GameOwner): GameTrailerStore {
      const gameRows = (gameId: string): SQL => and(
        isNull(jobs.deletedAt),
        eq(jobs.workspaceId, owner.workspaceId),
        eq(jobs.kind, KIND),
        sql`${jobs.inputPayload}->>'userId' = ${owner.userId}`,
        sql`${jobs.inputPayload}->>'gameId' = ${gameId}`,
      )!;
      const runRow = (gameId: string, runId: string): SQL => and(gameRows(gameId), eq(jobs.requestId, runId))!;
      const latest = async (executor: Pick<Database, 'select'>, gameId: string) => {
        const [row] = await executor
          .select({ result: jobs.resultJson, state: jobs.state, fresh: sql<boolean>`${fresh}` })
          .from(jobs)
          .where(gameRows(gameId))
          .orderBy(desc(jobs.createdAt))
          .limit(1);
        return row;
      };
      return {
        async read(gameId) {
          return ((await latest(db, gameId))?.result as StoredGameTrailer | null | undefined) ?? null;
        },
        async begin(gameId, trailer) {
          return db.transaction(async tx => {
            // One start at a time per game, across replicas.
            await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`game-trailer:${owner.workspaceId}:${owner.userId}:${gameId}`}, 0))`);
            const current = await latest(tx, gameId);
            if (current?.state === 'running' && current.fresh) return current.result as StoredGameTrailer;
            // Runs nobody renews any more were left by a replica that stopped.
            await tx.update(jobs)
              .set(asUpdate(jobs, { state: 'failed', errorMessage: 'Trailer interrupted by a service restart.', updatedAt: dbNow, terminalAt: dbNow }))
              .where(and(gameRows(gameId), eq(jobs.state, 'running')));
            await tx.insert(jobs).values(asInsert(jobs, {
              ...stateFields(trailer),
              workspaceId: owner.workspaceId,
              kind: KIND,
              requestId: trailer.runId,
              workerId,
              inputPayload: jsonb({ userId: owner.userId, gameId }),
              resultJson: jsonb(trailer),
              startedAt: dbNow,
            }));
            return trailer;
          });
        },
        async save(gameId, trailer) {
          await db
            .update(jobs)
            .set(asUpdate(jobs, { ...stateFields(trailer), resultJson: jsonb(trailer) }))
            // A finished or interrupted run stays so.
            .where(and(runRow(gameId, trailer.runId), eq(jobs.state, 'running')));
        },
        async replace(gameId, expected, next) {
          const rows = await db
            .update(jobs)
            .set(asUpdate(jobs, { ...stateFields(next), resultJson: jsonb(next) }))
            .where(and(
              runRow(gameId, expected.runId),
              eq(jobs.state, 'running'),
              sql`${jobs.resultJson}->>'updatedAt' = ${expected.updatedAt}`,
            ))
            .returning({ id: jobs.id });
          return rows.length > 0;
        },
        async ownerAlive(gameId, trailer) {
          const row = await latest(db, gameId);
          return (row?.result as StoredGameTrailer | null | undefined)?.runId === trailer.runId && Boolean(row?.fresh);
        },
        keepAlive(gameId, runId) {
          const timer = setInterval(() => {
            void db
              .update(jobs)
              .set(asUpdate(jobs, { updatedAt: dbNow }))
              .where(and(runRow(gameId, runId), eq(jobs.state, 'running')))
              .catch(error => console.warn('[game-trailers] Could not renew a running trailer', { error: (error as Error)?.message }));
          }, TRAILER_HEARTBEAT_MS);
          timer.unref();
          return () => clearInterval(timer);
        },
        async remove(gameId) {
          const cancelled = await db.transaction(async tx => {
            // Serialize with begin and lock rows before deciding which cleanup journals to retain.
            await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`game-trailer:${owner.workspaceId}:${owner.userId}:${gameId}`}, 0))`);
            await tx.select({ id: jobs.id }).from(jobs).where(gameRows(gameId)).for('update');
            const ended = { runId: jobs.requestId, stage: jobs.stage };
            // Scoped rows remain as cleanup journals until their staging broker marks them cleaned. Hide every such row
            // with a deleted timestamp, while preserving the terminal state and its timestamps that were already
            // recorded. A later remove must not rewrite a hidden cleanup journal.
            await tx.update(jobs).set(asUpdate(jobs, { deletedAt: dbNow })).where(and(
              gameRows(gameId),
              sql`${jobs.inputPayload}->'trailerStage' is not null`,
              sql`coalesce(${jobs.inputPayload}->'trailerStage'->>'phase', '') <> 'cleaned'`,
              sql`${jobs.state} <> 'running'`,
            ));
            // A run still going ends as cancelled instead of vanishing, so worker-render and operators can tell why it
            // never finished. Keep the terminal state in both columns consumed by job status readers. The row is hidden
            // like the game's other trailer rows; nothing composes or renews it.
            const running = await tx.update(jobs).set(asUpdate(jobs, {
              deletedAt: dbNow,
              terminalAt: dbNow,
              updatedAt: dbNow,
              state: 'cancelled',
              errorMessage: GAME_DELETED_TRAILER_ERROR,
              resultJson: sql`coalesce(${jobs.resultJson}, '{}'::jsonb) || ${jsonb({ status: 'cancelled', error: GAME_DELETED_TRAILER_ERROR })}`,
            })).where(and(
              gameRows(gameId),
              eq(jobs.state, 'running'),
            )).returning(ended);
            await tx.delete(jobs).where(and(gameRows(gameId),
              sql`coalesce(${jobs.inputPayload}->'trailerStage'->>'phase', 'cleaned') = 'cleaned'`));
            // `stage` keeps the step a run was on; only runs that were still going are worth a line.
            return running.filter((row): row is { runId: string; stage: CancelledGameTrailer['stage'] } =>
              row.stage === 'recording' || row.stage === 'composing' || row.stage === 'rendering');
          });
          for (const run of cancelled) {
            console.info('[game-trailers] Cancelled a running trailer because its game was deleted', {
              workspaceId: owner.workspaceId, gameId, runId: run.runId, stage: run.stage,
            });
          }
          // A game has at most one running trailer; the deletion reports it, a run without a cleanup journal first.
          const [first] = cancelled;
          return first ? { status: 'cancelled', stage: first.stage } : undefined;
        },
      };
    },
  };
}

/** What worker-render needs to know about a run it is recording: whether it is still recording, and if not, why. */
export interface GameTrailerRunState {
  readonly state: JobState;
  readonly status: string | null;
  readonly deleted: boolean;
  readonly error: string | null;
}

/** Reads a run's row by run ID, including a cancelled row hidden with its deleted game; null when there is none. */
export async function readGameTrailerRun(db: Database, run: { workspaceId: string; runId: string }): Promise<GameTrailerRunState | null> {
  const [row] = await db
    .select({
      state: jobs.state,
      status: sql<string | null>`${jobs.resultJson}->>'status'`,
      deleted: sql<boolean>`${jobs.deletedAt} is not null`,
      error: jobs.errorMessage,
    })
    .from(jobs)
    .where(and(eq(jobs.workspaceId, run.workspaceId), eq(jobs.kind, KIND), eq(jobs.requestId, run.runId)))
    .limit(1);
  return row ? { state: row.state, status: row.status ?? null, deleted: Boolean(row.deleted), error: row.error ?? null } : null;
}

/** Whether a run is still waiting for its recording; a run that is not is never composed. */
export function gameTrailerStillRecording(run: GameTrailerRunState | null): boolean {
  return Boolean(run && !run.deleted && run.state === 'running' && run.status === 'recording');
}

/**
 * Records that worker-render finished another gameplay clip of a run (`recordedClips` of `totalClips`): the run's
 * progress moves on and its next clip starts now. Only a run still recording is written, so a run that was cancelled
 * with its game, failed or moved on is never brought back; false when nothing was written.
 */
export async function recordGameTrailerClip(
  db: Database,
  run: { workspaceId: string; runId: string },
  clips: { recordedClips: number; totalClips: number },
): Promise<boolean> {
  const now = new Date().toISOString();
  const progress = gameTrailerRecordingProgress(clips.recordedClips, clips.totalClips);
  const patch = { progress, recordedClips: clips.recordedClips, totalClips: clips.totalClips, stepStartedAt: now, updatedAt: now };
  const rows = await db
    .update(jobs)
    .set(asUpdate(jobs, {
      progress: Math.round(progress * 100),
      updatedAt: dbNow,
      resultJson: sql`${jobs.resultJson} || ${jsonb(patch)}`,
    }))
    .where(and(
      isNull(jobs.deletedAt),
      eq(jobs.workspaceId, run.workspaceId),
      eq(jobs.kind, KIND),
      eq(jobs.requestId, run.runId),
      sql`${jobs.inputPayload}->'trailerStage' is null`,
      eq(jobs.state, 'running'),
      sql`${jobs.resultJson}->>'status' = 'recording'`,
      // Clips only add up; a late or repeated write never moves the count back.
      sql`coalesce((${jobs.resultJson}->>'recordedClips')::int, 0) < ${clips.recordedClips}`,
    ))
    .returning({ id: jobs.id });
  return rows.length > 0;
}

/**
 * Records the end of a trailer run's recording step from `worker-render`, which knows the run but not its owner
 * (OPEND-6533): the run moves on to composing, or fails with `error`. A run that is no longer recording is left as is.
 */
export async function finishGameTrailerRecording(
  db: Database,
  run: { workspaceId: string; runId: string },
  outcome: { error?: string },
): Promise<boolean> {
  const patch = outcome.error === undefined
    ? { status: 'composing' as const, progress: 0.4, stepStartedAt: new Date().toISOString() }
    : { status: 'failed' as const, error: outcome.error.slice(0, 2000) };
  const updatedAt = new Date().toISOString();
  const rows = await db
    .update(jobs)
    .set(asUpdate(jobs, {
      ...stateFields({ runId: run.runId, ...patch, updatedAt }),
      resultJson: sql`${jobs.resultJson} || ${jsonb({ ...patch, updatedAt })}`,
    }))
    .where(and(
      eq(jobs.workspaceId, run.workspaceId),
      eq(jobs.kind, KIND),
      eq(jobs.requestId, run.runId),
      sql`${jobs.inputPayload}->'trailerStage' is null`,
      eq(jobs.state, 'running'),
      sql`${jobs.resultJson}->>'status' = 'recording'`,
    ))
    .returning({ id: jobs.id });
  return rows.length > 0;
}
