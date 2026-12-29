import type { TrailerDelivery } from '../contracts/trailer-recording.ts';
import { and, eq, gt, lte, sql } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import { jobs } from '../db/schema/jobs.ts';
import type { GameOwner } from '../contracts/game-store.ts';
import type { RenderExportPayloadMap } from '../contracts/jobs.ts';
import { isUuid } from '../../shared/project-validation.ts';

export type TrailerRun = GameOwner & { gameId: string; runId: string };
export type TrailerMode = RenderExportPayloadMap['game_trailer_record']['mode'];

// Only the API creates this marker, before the first staging write. No bearer secret in the job.
export interface TrailerStage {
  mode: TrailerMode;
  directory: string;
  expires: number;
  phase: 'staging' | 'issued' | 'claimed' | 'submitting' | 'closed' | 'cleaned';
  dispatchId?: string;
  digest?: string;
}

export interface TrailerRow {
  run: TrailerRun;
  state: string;
  status: string;
  terminal: boolean;
  stage?: TrailerStage;
}

export interface TrailerJournal {
  // Serialize decisions on one authoritative job. Never perform object I/O inside a decision.
  update<T>(run: TrailerRun, decide: (row: TrailerRow, now: number) => T): Promise<T>;
  resolve(workspaceId: string, runId: string): Promise<TrailerRun>;
  scan(after?: string): Promise<{ runs: TrailerRun[]; next?: string }>;
}

export function sameRun(a: TrailerRun, b: TrailerRun): boolean {
  return a.workspaceId === b.workspaceId && a.runId === b.runId && a.userId === b.userId && a.gameId === b.gameId;
}

function identity(row: Pick<typeof jobs.$inferSelect, 'workspaceId' | 'requestId' | 'inputPayload' | 'resultJson'>): TrailerRun {
  const { userId, gameId } = row.inputPayload;
  if (!isUuid(row.requestId) || !isUuid(row.workspaceId) || typeof userId !== 'string' || !userId ||
      typeof gameId !== 'string' || !gameId || row.resultJson?.runId !== row.requestId) {
    throw new Error('Invalid trailer identity');
  }
  return { workspaceId: row.workspaceId, runId: row.requestId, userId, gameId };
}

const JOB_WINDOW = 4096;
const SWEEP_BATCH = 64;

export function pgTrailerJournal(db: Database): TrailerJournal {
  return {
    async update(run, decide) {
      return db.transaction(async tx => {
        const rows = await tx.select().from(jobs).where(and(
          eq(jobs.kind, 'game_trailer'), eq(jobs.workspaceId, run.workspaceId), eq(jobs.requestId, run.runId),
        )).limit(2).for('update');
        const job = rows[0];
        if (rows.length !== 1 || !job || !sameRun(identity(job), run)) throw new Error('Trailer binding rejected');
        const clock = await tx.execute(sql`select (extract(epoch from clock_timestamp()) * 1000)::bigint as ms`);
        const now = Number(clock.rows[0].ms);
        if (!Number.isSafeInteger(now)) throw new Error('Invalid trailer clock');
        const row: TrailerRow = {
          run: identity(job), state: job.state, status: String(job.resultJson?.status),
          terminal: job.terminalAt !== null,
          stage: structuredClone(job.inputPayload.trailerStage as TrailerStage | undefined),
        };
        const answer = decide(row, now);
        const changed = row.status !== job.resultJson?.status;
        if (!changed && JSON.stringify(row.stage) === JSON.stringify(job.inputPayload.trailerStage)) return answer;
        if (job.deletedAt && row.stage?.phase === 'cleaned') {
          await tx.delete(jobs).where(eq(jobs.id, job.id));
          return answer;
        }
        const updatedAt = new Date(now);
        // The gateway uses this timestamp as its optimistic lock.
        if (updatedAt.toISOString() === job.resultJson?.updatedAt) updatedAt.setTime(now + 1);
        const failed = row.status === 'failed';
        const patch = failed ? { status: 'failed', error: 'Recording failed or expired' } : { status: 'composing', progress: 0.4 };
        await tx.update(jobs).set(asUpdate(jobs, {
          inputPayload: { ...job.inputPayload, trailerStage: row.stage },
          ...(changed ? {
            updatedAt, state: failed ? 'failed' as const : 'running' as const,
            stage: row.status, terminalAt: failed ? updatedAt : null, progress: failed ? 0 : 40,
            errorMessage: failed ? 'Recording failed or expired' : null,
            resultJson: { ...job.resultJson, ...patch, updatedAt: updatedAt.toISOString() },
          } : {}),
        })).where(eq(jobs.id, job.id));
        return answer;
      });
    },
    async resolve(workspaceId, runId) {
      const rows = await db.select().from(jobs).where(and(
        eq(jobs.kind, 'game_trailer'), eq(jobs.workspaceId, workspaceId), eq(jobs.requestId, runId),
      )).limit(2);
      if (rows.length !== 1) throw new Error('Invalid trailer binding');
      return identity(rows[0]);
    },
    async scan(after) {
      // All secondary jobs indexes lead with workspace. Bound the global walk by the primary key
      // even when no jobs match, and advance through empty windows without locking active runs.
      const start = after ? gt(jobs.id, after) : undefined;
      const [end] = await db.select({ id: jobs.id }).from(jobs).where(start)
        .orderBy(jobs.id).offset(JOB_WINDOW - 1).limit(1);
      const rows = await db.select({
        id: jobs.id, workspaceId: jobs.workspaceId, requestId: jobs.requestId,
        inputPayload: jobs.inputPayload, resultJson: jobs.resultJson,
      }).from(jobs).where(and(
        start, end ? lte(jobs.id, end.id) : undefined,
        eq(jobs.kind, 'game_trailer'),
        sql`${jobs.inputPayload}->'trailerStage'->>'phase' <> 'cleaned'`,
        sql`(${jobs.terminalAt} is not null or (
          ${jobs.state} = 'running' and ${jobs.resultJson}->>'status' = 'recording'
          and ${jobs.inputPayload}->'trailerStage'->'expires' <= to_jsonb(extract(epoch from now()) * 1000)
        ))`,
      )).orderBy(jobs.id).limit(SWEEP_BATCH);
      return { runs: rows.map(identity), next: rows.length === SWEEP_BATCH ? rows.at(-1)?.id : end?.id };
    },
  };
}

export const recording = (row: TrailerRow) => row.state === 'running' && row.status === 'recording' && !row.terminal;

export function closeRecording(row: TrailerRow, success: boolean, now: number) {
  if (!success) row.stage!.expires = Math.min(row.stage!.expires, now);
  row.status = success ? 'composing' : 'failed';
  row.state = success ? 'running' : 'failed';
  row.terminal = !success;
  row.stage!.phase = 'closed';
  delete row.stage!.digest;
}

// Serialize with broker abort/submit. Only the transaction that closes this dispatch may notify.
export async function failScopedRecording(journal: Pick<TrailerJournal, 'resolve' | 'update'>, delivery: TrailerDelivery) {
  const run = await journal.resolve(delivery.workspaceId, delivery.runId);
  return journal.update(run, (row, now) => {
    if (!recording(row) || row.stage?.dispatchId !== delivery.dispatchId ||
        !['issued', 'claimed', 'submitting'].includes(row.stage.phase)) return false;
    closeRecording(row, false, now);
    return true;
  });
}
