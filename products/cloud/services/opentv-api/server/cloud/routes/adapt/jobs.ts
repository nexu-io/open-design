import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import { ADAPT_WORKER_INTERRUPTED, adaptErrorCode, adaptErrorKey, parseMediaFailure, tryHint } from '../../adapt-errors.ts';
import { digest } from '../../auth/amr.ts';
import type { CloudEnv } from '../../auth/session.ts';
import { register, type Output } from '../../workers/media/db.ts';
import { transaction } from '../projects/common.ts';
import { checkedBeats, selection, type SourceInfo } from './analysis-clock.ts';
import { draftSchema, mediaUrl, save, session, validDraft, type Document, type Reference } from './store.ts';
import type { RecoveryOptions } from './stale.ts';
import { stagedPrompt } from './workflow.ts';
import { durationMismatch, fitsDuration } from './direction/duration.ts';

export type Kind = 'adapt_analyze' | 'adapt_regenerate_suggestions' | 'adapt_draft_script'
  | 'adapt_replan' | 'adapt_revise_shot' | 'adapt_cast_generate';
export interface Ticket {
  kind: Kind;
  workspaceId: string;
  jobId: string;
  sessionHash: string;
  pilotGrant?: true;
  analysisId?: string;
  runId?: string;
  revision?: number;
  ref?: Pick<Reference, 'sha' | 'videoUrl'>;
  input: Record<string, unknown>;
}
export type Enqueue = (ticket: Ticket) => Promise<void>;
export interface Services {
  publishFailure?: RecoveryOptions['publish'];
  recordFailure?: (key: string, code: string) => Promise<unknown>;
  media: (ticket: Ticket, signal?: AbortSignal) => Promise<Record<string, Output> & { source?: Output & SourceInfo }>;
  authorize: (ticket: Ticket) => Promise<WorkspaceActor>;
  generate: (ticket: Ticket, actor: WorkspaceActor, data: object, sheet?: string, clips?: string[],
    clock?: ReturnType<typeof selection>, signal?: AbortSignal) => Promise<Record<string, unknown>>;
  cast: (ticket: Ticket, actor: WorkspaceActor, signal?: AbortSignal) => Promise<Output>;
}

// 0003 requires a canvas FK even for workspace jobs. Share one job container,
// never bind a user's adaptation to it or run it through the video-order worker.
const container = 'adapt-studio';
export async function reserve(tx: PoolClient, actor: WorkspaceActor,
  auth: string | NonNullable<CloudEnv['Variables']['adaptPilot']>,
  job: Omit<Ticket, 'workspaceId' | 'jobId' | 'sessionHash' | 'pilotGrant'>): Promise<Ticket> {
  const { workspaceId: ws, memberId, role } = actor;
  const jobId = randomUUID();
  await tx.query(`INSERT INTO tv_projects(workspace_id,project_id,owner_member_id,title)
    VALUES ($1,$2,$3,'AdaptStudio') ON CONFLICT DO NOTHING`, [ws, container, memberId]);
  await tx.query(`INSERT INTO tv_canvases(workspace_id,project_id,canvas_id)
    VALUES ($1,$2,$2) ON CONFLICT DO NOTHING`, [ws, container]);
  // Separate DAG per operation so generation cancellation targets only this job.
  await tx.query(`INSERT INTO tv_dag_runs(workspace_id,project_id,canvas_id,run_id,revision)
    VALUES ($1,$2,$2,$3,1)`, [ws, container, jobId]);
  await tx.query(`INSERT INTO tv_jobs(workspace_id,job_id,run_id,node_id,amr_workspace_member_id,amr_workspace_role)
    VALUES ($1,$2,$2,$3,$4,$5)`, [ws, jobId, job.kind, memberId, role]);
  if (typeof auth === 'string') return { ...job, workspaceId: ws, jobId, sessionHash: digest(auth) };
  // A verified Pilot turn has no browser cookie. Only the worker gets this
  // per-job digest. Never issue a usable browser secret or borrow another login.
  const sessionHash = digest(JSON.stringify(['pilot-adapt', auth.turnId, jobId, randomUUID()]));
  await tx.query(`INSERT INTO tv_auth_sessions(session_sha256,auth_user_id,app_user_id,workspace_id,expires_at)
    VALUES ($1,$2,$3,$4,now()+interval '30 minutes')`, [sessionHash, auth.authUserId, actor.appUserId, ws]);
  return { ...job, workspaceId: ws, jobId, sessionHash, pilotGrant: true };
}

async function releasePilotGrant(tx: PoolClient, ticket: Ticket) {
  if (!ticket.pilotGrant) return;
  await tx.query('DELETE FROM tv_auth_sessions WHERE workspace_id=$1 AND session_sha256=$2',
    [ticket.workspaceId, ticket.sessionHash]);
}

export async function failed(db: Pool, ticket: Ticket, errorCode?: string, detail?: string, publish?: Services['publishFailure']) {
  const { workspaceId: ws, jobId, runId, analysisId } = ticket;
  const safeCode = errorCode === ADAPT_WORKER_INTERRUPTED ? ADAPT_WORKER_INTERRUPTED : (adaptErrorCode(errorCode) ?? null);
  const diagnostic = safeCode && detail && ticket.kind === 'adapt_analyze'
    ? parseMediaFailure(safeCode + '|' + detail).detail : undefined;
  const committed = await transaction(db, async tx => {
    // Match advance/reap lock order: lock tv_dag_runs before tv_jobs.
    await tx.query('SELECT 1 FROM tv_dag_runs WHERE workspace_id=$1 AND run_id=$2 FOR UPDATE', [ws, jobId]);
    const { rows: [row] } = await tx.query(`UPDATE tv_jobs SET status=CASE WHEN status='cancelling'
      THEN 'cancelled' ELSE 'failed' END, error_code=COALESCE($3, error_code),
      error_message=CASE WHEN status='cancelling' THEN NULL ELSE $4 END
      WHERE workspace_id=$1 AND job_id=$2 AND status IN ('queued','running','cancelling')
      RETURNING status`, [ws, jobId, safeCode, diagnostic ?? null]);
    await releasePilotGrant(tx, ticket);
    if (!row) return;
    await tx.query('UPDATE tv_dag_runs SET status=$3 WHERE workspace_id=$1 AND run_id=$2', [ws, jobId, row.status]);
    await tx.query(`UPDATE tv_adapt_runs SET status=$4 WHERE workspace_id=$1 AND run_id=$2 AND source_id=$3
      AND status='queued'`, [ws, runId, analysisId, row.status]);
    return row.status === 'failed';
  });
  if (committed && publish) await tryHint(() => publish(ticket));
}

async function attachMedia(tx: PoolClient, ticket: Ticket, outputs: Record<string, Output>) {
  const { workspaceId: ws, jobId, analysisId } = ticket;
  const manifest: Record<string, string> = {};
  for (const [filename, ref] of Object.entries(outputs)) {
    if (!/^(source|reader-[0-5]\.mp4|contact\.jpg|frame-\d+\.jpg)$/.test(filename)) throw new Error('Invalid media manifest');
    manifest[filename] = ref.blobSha256;
    if (filename !== 'source') {
      await tx.query(`INSERT INTO tv_project_assets(workspace_id,project_id,asset_id,blob_sha256)
        VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [ws, container, analysisId + '-' + filename, ref.blobSha256]);
    }
  }
  // Lane C publishes a blob-backed staging source. Transfer its reference to
  // the nullable original without changing its source key or source kind.
  await tx.query('UPDATE tv_adapt_sources SET blob_sha256=$3 WHERE workspace_id=$1 AND source_id=$2',
    [ws, analysisId, outputs.source.blobSha256]);
  await tx.query('DELETE FROM tv_adapt_sources WHERE workspace_id=$1 AND source_id=$2 AND source_key IS NULL',
    [ws, 'media-' + jobId]);
  return manifest;
}

// The writer returns a shot. Only the proposed staging may change, never the
// original dialogue, timing, cast, or handoff to the previous take.
const staging = z.object({
  index: z.int().positive(), title: z.string().trim().min(1).max(512),
  motionPrompt: z.string().trim().min(1).max(8192),
  visualPrompt: z.string().max(8192).optional(), camera: z.string().max(1024).optional(),
});

function checkScriptRequest(doc: Document, ticket: Ticket) {
  if (!ticket.runId || !['adapt_draft_script', 'adapt_replan'].includes(ticket.kind)) return;
  const pending = doc.runs[ticket.runId]?.pendingScript;
  if (!pending) return;
  if (pending.request.targetDurationSec !== ticket.input.targetDurationSec) throw new Error(durationMismatch);
  if (pending.jobId !== ticket.jobId) throw new Error('Draft changed during generation');
}

async function complete(tx: PoolClient, ticket: Ticket, result: Record<string, unknown>) {
  const { workspaceId: ws, analysisId, runId, kind, revision } = ticket;
  const state = await session(tx, ws, analysisId!, runId, true);
  if (!state || !runId) throw new Error('Adaptation missing');
  const { doc, detail } = state;
  if (kind === 'adapt_analyze' || kind === 'adapt_regenerate_suggestions') {
    if (!Array.isArray(result.suggestions)) throw new Error('Invalid suggestions');
    // The source owns its identity and aspect ratio. Its initial empty fields
    // are placeholders, not overrides for the reader's evidence.
    if (kind === 'adapt_analyze') {
      for (const field of ['logline', 'viralFormula', 'characters', 'relationships', 'beats',
        'durationSec', 'coverageMode', 'evidence']) {
        if (result[field] != null) doc.analysis[field] = result[field];
      }
    }
    doc.analysis.suggestions = result.suggestions;
    doc.analysis.modelUsed = result.modelUsed;
    if (doc.media['contact.jpg']) doc.analysis.contactSheetUrl = mediaUrl(analysisId!, 'contact.jpg');
  } else {
    if ((detail.draft?.revision ?? 0) !== revision) throw new Error('Draft changed during generation');
    if (kind === 'adapt_revise_shot') {
      const edit = staging.parse(result);
      const shots = detail.draft?.shots ?? [];
      const index = shots.findIndex(s => s.index === ticket.input.index);
      if (!detail.draft || index < 0 || edit.index !== ticket.input.index) throw new Error('Shot mismatch');
      const takes = shots.map((s, i) => i === index ? { ...s, ...edit } : s);
      const prompt = stagedPrompt(detail.draft, takes, index);
      const run = doc.runs[runId];
      // Keep concurrent previews distinct and bounded. Approval happens on
      // the canvas; completing a preview must not alter draft or run status.
      const proposal = { summary: edit.title, action: edit.motionPrompt, prompt };
      run.proposals = [...(run.proposals ?? []).slice(-7), { jobId: ticket.jobId, proposal }];
      await save(tx, ws, doc);
      return;
    }
    if (detail.workflow) throw new Error('Workflow already built');
    checkScriptRequest(doc, ticket);
    const draft = draftSchema.parse({ ...result, analysisId, runId,
      aspectRatio: ticket.input.aspectRatio ?? doc.analysis.aspectRatio,
      targetDurationSec: ticket.input.targetDurationSec, revision: (revision ?? 0) + 1 });
    if (!fitsDuration(draft.shots, draft.targetDurationSec, draft.allowedTakeSeconds)) throw new Error(durationMismatch);
    if (!draft.shots?.length || !await validDraft(tx, ws, doc, runId, draft)) throw new Error('Invalid generated draft');
    doc.runs[runId] = { draft };
  }
  await save(tx, ws, doc);
  await tx.query(`UPDATE tv_adapt_runs SET status=$4 WHERE workspace_id=$1 AND source_id=$2 AND run_id=$3`,
    [ws, analysisId, runId, detail.workflow ? 'ready' : doc.runs[runId]?.draft ? 'drafted' : 'analyzed']);
}

async function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  // Prevent unhandled rejections if the abort signal settles first and the
  // underlying operation (e.g. QueueEvents waitUntilFinished) rejects later.
  work.catch(() => {});
  const aborted = Promise.withResolvers<never>();
  const interrupt = () => aborted.reject(signal.reason);
  if (signal.aborted) interrupt();
  else signal.addEventListener('abort', interrupt, { once: true });
  try {
    return await Promise.race([work, aborted.promise]);
  } finally {
    signal.removeEventListener('abort', interrupt);
  }
}

export async function execute(db: Pool, ticket: Ticket, services: Services, signal?: AbortSignal) {
  const { workspaceId: ws, jobId, analysisId, runId, kind, ref } = ticket;
  const claim = await db.query(`UPDATE tv_jobs SET status='running', heartbeat_at=now() WHERE workspace_id=$1 AND job_id=$2
    AND node_id=$3 AND status='queued' RETURNING amr_workspace_member_id,amr_workspace_role`, [ws, jobId, kind]);
  if (!claim.rowCount) {
    // A queued job may have been cancelled through /generation before delivery.
    await db.query(`UPDATE tv_adapt_runs SET status='cancelled'
      WHERE workspace_id=$1 AND source_id=$2 AND run_id=$3 AND status='queued'
      AND EXISTS (SELECT 1 FROM tv_jobs WHERE workspace_id=$1 AND job_id=$4 AND status='cancelled')`,
      [ws, analysisId, runId, jobId]);
    if (ticket.pilotGrant) {
      await db.query(`DELETE FROM tv_auth_sessions WHERE workspace_id=$1 AND session_sha256=$2
        AND EXISTS (SELECT 1 FROM tv_jobs WHERE workspace_id=$1 AND job_id=$3 AND status='cancelled')`,
        [ws, ticket.sessionHash, jobId]);
    }
    return;
  }
  async function authorize() {
    signal?.throwIfAborted();
    const actor = await abortable(services.authorize(ticket), signal);
    if (!actor.writable || actor.workspaceId !== ws || actor.memberId !== claim.rows[0].amr_workspace_member_id ||
      actor.role !== claim.rows[0].amr_workspace_role) throw new Error('Membership changed');
    return actor;
  }
  const heartbeat = setInterval(() => {
    void db.query(`UPDATE tv_jobs SET heartbeat_at=now()
      WHERE workspace_id=$1 AND job_id=$2 AND status='running'`, [ws, jobId]).catch(() => {
      // A transient outage can miss a beat. The next interval retries.
    });
  }, 15_000);
  heartbeat.unref();
  let downloadDetail: string | undefined;
  try {
    signal?.throwIfAborted();
    const state = analysisId ? await session(db, ws, analysisId, runId) : undefined;
    if (analysisId && !state) throw new Error('Missing source');
    if (state) checkScriptRequest(state.doc, ticket);
    let clock: ReturnType<typeof selection> | undefined;
    if (ref && (ref.videoUrl || ref.sha)) {
      // An agent turn can sit in the queue. Recheck before media access as
      // well as after long downloads, immediately before the model request.
      if (ticket.pilotGrant) await authorize();
      let outputs: Awaited<ReturnType<Services['media']>>;
      try {
        outputs = await abortable(services.media(ticket, signal), signal);
        signal?.throwIfAborted();
      } catch (err) {
        signal?.throwIfAborted();
        // Queue failures also cover storage, decoding and frame extraction.
        // Never guess a download failure from the source type or forward raw worker text.
        const failure = parseMediaFailure(err instanceof Error ? err.message : undefined);
        downloadDetail = failure.detail;
        throw new Error(failure.code ?? 'MEDIA_PREPARATION_FAILED');
      }
      if (kind === 'adapt_analyze') {
        clock = selection(outputs.source ?? {}, ticket.input, Object.keys(outputs).filter(n => n.startsWith('frame-')).length);
      }
      await transaction(db, async tx => {
        const current = await session(tx, ws, analysisId!, runId, true);
        if (!current) throw new Error('Missing source');
        Object.assign(current.doc.media, await attachMedia(tx, ticket, outputs));
        if (clock?.aspectRatio && !ticket.input.aspectRatio) {
          current.doc.analysis.aspectRatio = clock.aspectRatio;
          state!.doc.analysis.aspectRatio = clock.aspectRatio;
        }
        await save(tx, ws, current.doc);
        Object.assign(state!.doc.media, current.doc.media);
      });
    }
    const actor = await authorize();
    signal?.throwIfAborted();
    const active = await db.query("SELECT 1 FROM tv_jobs WHERE workspace_id=$1 AND job_id=$2 AND status='running'", [ws, jobId]);
    if (!active.rowCount) throw new Error('Job cancelled');
    signal?.throwIfAborted();
    const cast = kind === 'adapt_cast_generate' ? await abortable(services.cast(ticket, actor, signal), signal) : undefined;
    const result = cast ? {} : await abortable(services.generate(ticket, actor, {
      storyText: state?.doc.storyText, analysis: state?.doc.analysis, draft: state?.detail.draft, request: ticket.input,
    }, state?.doc.media['contact.jpg'], Object.entries(state?.doc.media ?? {})
      .filter(([name]) => /^reader-[0-5]\.mp4$/.test(name)).sort().map(([, sha]) => sha), clock, signal), signal);
    signal?.throwIfAborted();
    if (clock) {
      // Validate outside the provider fallback chain. A bad timeline must never
      // cause another billable request or become a reusable successful analysis.
      const { startSec, endSec, durationSec, hasAudio, sourceDurationSec } = clock;
      result.beats = checkedBeats(result.beats, durationSec);
      const video = result.coverageMode === 'video' || result.coverageMode === 'chapters';
      const audioSent = video && hasAudio;
      result.durationSec = durationSec;
      result.evidence = {
        version: 2, sourceDurationSec, sourceAspectRatio: clock.aspectRatio, ranges: [{ startSec, endSec }],
        coverageMode: result.coverageMode, videoReader: video ? result.modelUsed : undefined,
        audioSent, audioFallback: audioSent ? undefined : hasAudio ? result.audioFallback ?? 'unavailable' : 'no-track',
        reviewCount: 0, captionCount: 0, frameCount: video ? 0 : clock.frameTimes?.length ?? 0,
      };
    }
    await transaction(db, async tx => {
      const done = await tx.query(`UPDATE tv_jobs SET status='succeeded' WHERE workspace_id=$1 AND job_id=$2
        AND status='running'`, [ws, jobId]);
      if (!done.rowCount) throw new Error('Job cancelled');
      if (cast) {
        await register(tx, ws, cast);
        await tx.query(`INSERT INTO tv_materials(workspace_id,material_id,blob_sha256,name) VALUES ($1,$2,$3,$4)`,
          [ws, 'cast-' + jobId, cast.blobSha256, ticket.input.name || 'Cast']);
      } else await complete(tx, ticket, result);
      await releasePilotGrant(tx, ticket);
      await tx.query("UPDATE tv_dag_runs SET status='succeeded' WHERE workspace_id=$1 AND run_id=$2", [ws, jobId]);
    });
  } catch (error) {
    // Publish before committing 'failed' so even the first terminal poll can read it,
    // and persist the safe code durably in tv_jobs.error_code so it survives Redis misses/TTL (OPEND-8515).
    const rawMessage = error instanceof Error ? error.message : undefined;
    const interrupted = Boolean(signal?.aborted || rawMessage === ADAPT_WORKER_INTERRUPTED);
    const code = interrupted ? ADAPT_WORKER_INTERRUPTED : adaptErrorCode(rawMessage);
    const publicCode = adaptErrorCode(code);
    console.error('[opentv-adapt-job-failed]', {
      jobId,
      kind,
      errorName: error instanceof Error ? error.name : typeof error,
      safeCode: publicCode ?? null,
    });
    const record = services.recordFailure;
    if (publicCode && record) await tryHint(() => record(adaptErrorKey(ws, jobId), publicCode));
    await failed(db, ticket, code, downloadDetail, services.publishFailure);
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
}
