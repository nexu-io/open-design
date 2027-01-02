import type { CloudShutdownRegistry } from '../../shutdown.ts';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import type { Context } from 'hono';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { creditsToUsd } from '../../../../../../packages/opentv-contracts/quote-usd.ts';
import { isUnconfirmedGeneration } from '../../../../../../packages/opentv-shared/generation-outcome.ts';
import { digest, type Amr } from '../../auth/amr.ts';
import type { CloudEnv } from '../../auth/session.ts';
import { cookieHash, Denied, router, sameSecret, transaction, verifyWriter } from '../../pilot/access.ts';
import { mediaRequest } from '../../pilot/media.ts';
import { signQuoteCard } from '../../pilot/quotes.ts';
import { redis } from '../../runtime.ts';
import { orderKey, type Step } from '../../workers/gen/plan.ts';
import { advance, transport, type Transport } from '../../workers/gen/queue.ts';
import type { MediaJob } from '../../workers/media/jobs.ts';
import { jobNotice } from '../job-notice.ts';
import { orderedShots, planMissing, productionScript, retakeTarget, videoOptions, videoOptionsWithCapabilities } from './shots.ts';
import { checkFilm } from './film-check.ts';
import { save, session } from './store.ts';

const request = z.strictObject({
  model: z.string().min(1).max(256), preview: z.boolean(), batchId: z.uuid(),
  retake: retakeTarget.optional(), useCastReferences: z.boolean().optional(),
  expiresAt: z.int().positive().optional(), quoteId: z.string().length(64).optional(), acceptEstimate: z.boolean().optional(),
});
const path = '/:source/:run/production';
const quoteLifetime = 5 * 60_000;
const active = ['running', 'submitting', 'queued', 'cancelling'];

// Bind the signed quote to the project's copies, not mutable library URLs.
// Redis retains these hashes alongside the planned references for dispatch.
async function bindPortraits(db: Pool, ws: string, projectId: string, steps: Step[]) {
  const refs = steps.flatMap(step => step.staticAssets ?? []);
  if (!refs.length) return;
  const { rows } = await db.query<{ asset_id: string; blob_sha256: string }>(
    `SELECT asset_id, blob_sha256 FROM tv_project_assets
      WHERE workspace_id=$1 AND project_id=$2 AND asset_id=ANY($3::text[])
      AND asset_id LIKE 'cast-%' AND blob_sha256 IS NOT NULL`,
    [ws, projectId, [...new Set(refs.map(ref => ref.assetId))]]);
  const hashes = new Map(rows.map(row => [row.asset_id, row.blob_sha256]));
  for (const ref of refs) {
    const sha = hashes.get(ref.assetId);
    if (!sha || !/^[a-f0-9]{64}$/.test(sha)) throw new Denied(409, 'QUOTE_CHANGED');
    ref.expectedSha256 = sha;
  }
}

async function snapshot(db: Pool | PoolClient, c: Context<CloudEnv>, lock = false) {
  const actor = c.get('actor');
  const ws = actor.workspaceId;
  const state = await session(db, ws, c.req.param('source')!, c.req.param('run')!, lock, actor);
  if (!state?.detail.workflow) throw new Denied(404, 'MISSING_WORKFLOW');
  const script = productionScript.parse(state.detail.workflow);
  const { projectId, canvasId } = script;
  if (state.row.project_id !== projectId || script.runId !== state.row.run_id) throw new Denied(409, 'CANVAS_CHANGED');
  const key = [ws, projectId, canvasId];
  const { rows: [row] } = await db.query('SELECT revision::text, graph::text FROM tv_canvases WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3' +
    (lock ? ' FOR UPDATE' : ''), key);
  if (!row) throw new Denied(404, 'MISSING_CANVAS');
  const shots = orderedShots(script, JSON.parse(row.graph));
  const { rows } = await db.query(`SELECT * FROM (
    SELECT DISTINCT ON (j.node_id) j.node_id, j.job_id, j.status, j.error_code, j.error_message, r.created_at
    FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id,run_id)
    WHERE r.workspace_id=$1 AND r.project_id=$2 AND r.canvas_id=$3
    ORDER BY j.node_id,(j.status = ANY($4::text[])) DESC,r.created_at DESC
  ) latest ORDER BY created_at DESC`, [...key, active]);
  const busy = rows.some(j => active.includes(j.status));
  const clips = shots.map(s => s.asset).filter((id): id is string => !!id);
  const filmId = 'adapt-film/' + digest(JSON.stringify(clips));
  const film = rows.find(j => j.node_id === filmId);
  return { key, ws, projectId, canvasId, shots, clips, busy, filmId, film, rows, doc: state.doc, script,
    access: state.access, revision: row.revision as string, hash: digest(row.graph) };
}

export function production(db: Pool, amr: Amr, env: NodeJS.ProcessEnv, bus?: Transport, registry?: CloudShutdownRegistry) {
  const app = router();
  const call = mediaRequest(env);
  let queue: Queue<MediaJob> | undefined;
  async function requireWriter(c: Context<CloudEnv>, hash = cookieHash(c)) {
    const actor = c.get('actor');
    if (!actor.writable) throw new Denied(403, 'READ_ONLY');
    const { rows: [login] } = await db.query(`SELECT auth_user_id FROM tv_auth_sessions WHERE workspace_id=$1
      AND session_sha256=$2 AND app_user_id=$3 AND revoked_at IS NULL AND expires_at>now()`,
      [actor.workspaceId, hash, actor.appUserId]);
    if (!login) throw new Denied(403, 'SESSION_REVOKED');
    await verifyWriter(amr, login.auth_user_id, actor);
    return login.auth_user_id;
  }
  // The review endpoint only runs on explicit user action, never after stitching.
  const canReview = () => env.OPENTV_ADAPT_FILM_REVIEW === undefined || env.OPENTV_ADAPT_FILM_REVIEW === '1';
  const models = async (c: Context<CloudEnv>) => (await call(c.get('actor'), 'models')).models;
  app.get(path + '/models', async c => c.json({ models: videoOptions(await models(c)) }));
  app.get(path, async c => {
    const { shots, rows, film, busy, projectId, script, doc, access } = await snapshot(db, c);
    const reviewEnabled = canReview() && c.get('actor').writable && access === 'writable';
    const checked = doc.runs[script.runId]?.filmCheck;
    const review = reviewEnabled && checked && film?.status === 'succeeded' && checked.asset === film.job_id
      ? checked.result : undefined;
    const previousFilm = rows.find(j => j.status === 'succeeded' && j.node_id.startsWith('adapt-film/') &&
      j.node_id !== film?.node_id)?.job_id;
    return c.json({ projectId, busy, reviewEnabled, review, previousFilm, videoModel: script.videoModel, shots: shots.map(({ id, asset, durationSec, title }) => {
      const job = rows.find(j => j.node_id === id);
      return { id, asset, title, durationSec, status: job?.status ?? 'idle', ...jobNotice(job),
        ...(isUnconfirmedGeneration(job?.error_code, job?.status) && { unconfirmed: true }) };
    }), film: film && { status: film.status, asset: film.status === 'succeeded' ? film.job_id : undefined } });
  });
  app.post(path + '/review', async c => {
    const actor = c.get('actor');
    if (!actor.writable || !canReview()) throw new Denied(403, 'REVIEW_DISABLED');
    const { asset } = z.strictObject({ asset: z.uuid() }).parse(await c.req.json());
    await requireWriter(c);
    // Claim in the shared source document. Never hold a DB lock during inference.
    const pending = await transaction(db, async tx => {
      const s = await snapshot(tx, c, true);
      if (s.access !== 'writable') throw new Denied(403, 'FORBIDDEN');
      if (s.busy || s.film?.status !== 'succeeded' || s.film.job_id !== asset ||
          s.clips.length !== s.shots.length) throw new Denied(409, 'FILM_CHANGED');
      const run = s.doc.runs[s.script.runId];
      const prior = run.filmCheck;
      if (prior?.asset === asset) {
        if (prior.result) return { cached: prior.result };
        if (Date.now() - prior.started < 240000) throw new Denied(409, 'REVIEW_PENDING');
      }
      const started = Date.now();
      run.filmCheck = { asset, started };
      await save(tx, s.ws, s.doc);
      const shots = s.script.shots.map((shot, i) => ({ ...shot, index: i + 1, durationSec: s.shots[i].durationSec }));
      return { project: s.projectId, shots, started };
    });
    if (pending.cached) return c.json(pending.cached);
    const result = await checkFilm(db, env, actor, pending.project, asset, pending.shots);
    await transaction(db, async tx => {
      const s = await snapshot(tx, c, true);
      const claim = s.doc.runs[s.script.runId].filmCheck;
      if (claim?.asset !== asset || claim.started !== pending.started || s.film?.job_id !== asset)
        throw new Denied(409, 'FILM_CHANGED');
      if (result.status !== 'unavailable') claim.result = result;
      // Only a completed check releases its own claim. Ambiguous timeouts retain the lease.
      else if (result.reason !== 'timeout') delete s.doc.runs[s.script.runId].filmCheck;
      await save(tx, s.ws, s.doc);
    });
    return c.json(result);
  });

  app.post(path + '/quote', async c => {
    const actor = c.get('actor');
    const hash = cookieHash(c);
    const input = request.parse(await c.req.json());
    if (input.quoteId && (!input.expiresAt || input.expiresAt <= Date.now())) throw new Denied(409, 'QUOTE_CHANGED');
    const current = await snapshot(db, c);
    if (current.access !== 'writable') throw new Denied(403, 'FORBIDDEN');
    const { key, ws, projectId, canvasId, revision, shots } = current;
    if (current.busy) throw new Denied(409, 'ACTIVE_GENERATION');
    const option = videoOptionsWithCapabilities(await models(c)).find(m => m.model === input.model);
    if (!option) throw new Denied(409, 'MODEL_UNAVAILABLE');
    const steps = planMissing(shots, option, input.preview, input.retake, input.useCastReferences);
    await bindPortraits(db, ws, projectId, steps);
    const costs = new Map<string, bigint>();
    const estimates = new Map<string, bigint>();
    let estimated = false;
    for (const step of steps) {
      const { model, resolution, duration, ratio, generate_audio } = JSON.parse(step.body);
      const spec = { mode: 'exact', operation: 'generations', model, resolution, duration, ratio,
        input_images: step.staticAssets?.length ?? 0, has_video_input: false, audio: generate_audio ? 'on' : undefined };
      const identity = JSON.stringify(spec);
      let cost = estimates.get(identity);
      if (cost === undefined) {
        const price = await call(actor, 'pricing/estimate', spec);
        if (price.range || !Number.isSafeInteger(price.credits) || price.credits < 0 ||
            (price.credits === 0 && price.exact !== true) ||
            (price.model && price.model !== model)) throw new Denied(409, 'PRICE_UNAVAILABLE');
        if (price.exact !== true) {
          // AMR may mark a single estimate with range=false instead of is_estimate.
          // Either form requires explicit confirmation on the Adapt price screen.
          const enabled = env.OPENTV_ADAPT_ALLOW_ESTIMATES ?? '1';
          const single = price.is_estimate === true || (price.is_estimate === undefined && price.range === false);
          if (enabled !== '1' || price.exact !== false || !single) {
            throw new Denied(409, 'EXACT_PRICE_REQUIRED');
          }
          estimated = true;
        }
        cost = BigInt(price.credits);
        estimates.set(identity, cost);
      }
      costs.set(step.nodeId, cost);
    }
    const totalCredits = [...costs.values()].reduce((a,b) => a + b, 0n);
    const credits = String(totalCredits);
    const run = digest(JSON.stringify(['adapt', key, revision, current.hash, input.batchId, steps, estimated, hash,
      ...(input.retake ? [input.retake] : [])]));
    // The expiry belongs to the signed quote, never to the execution's idempotency key.
    const expiresAt = input.quoteId ? input.expiresAt! : Date.now() + quoteLifetime;
    const quoteId = signQuoteCard(env.SESSION_SECRET!, actor, digest(JSON.stringify([run, expiresAt])), costs);
    if (!input.quoteId) return c.json({ quoteId, expiresAt, credits, costUsd: creditsToUsd(totalCredits), estimated, count: steps.length,
      referencedShots: steps.filter(step => step.staticAssets?.length).length,
      referenceImages: steps.reduce((total, step) => total + (step.staticAssets?.length ?? 0), 0),
    });
    if (!sameSecret(input.quoteId, quoteId) || (estimated && !input.acceptEstimate)) throw new Denied(409, 'QUOTE_CHANGED');
    const authUserId = await requireWriter(c, hash);
    if (!bus) {
      bus = transport(env);
      registry?.register('resources', () => bus?.close());
    }
    const connection = bus;
    await transaction(db, async tx => {
      const latest = await snapshot(tx, c, true);
      if (latest.access !== 'writable') throw new Denied(403, 'FORBIDDEN');
      if (latest.busy || expiresAt <= Date.now() || latest.hash !== current.hash || latest.revision !== revision ||
          latest.projectId !== projectId || latest.canvasId !== canvasId ||
          JSON.stringify(latest.shots) !== JSON.stringify(shots)) throw new Denied(409, 'QUOTE_CHANGED');
      // Use one confirmation and one run. The gen worker recovers committed orders after a queue outage.
      const inserted = await tx.query(`INSERT INTO tv_quote_confirmations
        (workspace_id,quote_id,project_id,member_id,baseline_cost,expires_at,batch_id,input_fingerprint,execution_id,auth_user_id,node_id)
        VALUES ($1,$2,$3,$4,$5,now()+interval '1 hour',$6,$7,$7,$8,$9) ON CONFLICT DO NOTHING`,
        [ws, digest(quoteId), projectId, actor.memberId, credits, input.batchId, run, authUserId, input.retake?.nodeId ?? null]);
      if (!inserted.rowCount) throw new Denied(409, 'ALREADY_CONFIRMED');
      await tx.query('INSERT INTO tv_dag_runs(workspace_id,project_id,canvas_id,run_id,revision) VALUES ($1,$2,$3,$4,$5)',
        [...key, run, revision]);
      const last = await tx.query('SELECT COALESCE(max(order_seq),0) AS seq FROM tv_video_orders WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3', key);
      let seq = BigInt(last.rows[0].seq);
      for (const step of steps) {
        const job = randomUUID();
        const order = String(++seq);
        await tx.query(`INSERT INTO tv_jobs(workspace_id,job_id,run_id,node_id,amr_workspace_member_id,amr_workspace_role)
          VALUES ($1,$2,$3,$4,$5,$6)`, [ws,job,run,step.nodeId,actor.memberId,actor.role]);
        await tx.query(`INSERT INTO tv_video_orders(workspace_id,project_id,canvas_id,node_id,job_id,order_seq,
          idempotency_key,request_body_sha256,quote_id,execution_id,batch_id,status,inspect_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'queued',now())`,
          [...key, step.nodeId, job, order, orderKey(ws,job,order), digest(step.body), digest(quoteId), run, input.batchId]);
      }
      // A one-off retake neither changes the default model nor clears the old
      // take. writeTake switches assets on success; filmId then changes too.
      if (!input.retake) {
        latest.doc.runs[latest.script.runId].workflow!.videoModel = input.model;
        await save(tx, ws, latest.doc);
      }
      // Add display metadata only after computing the signed plan and run ID.
      const { quoteCapabilities } = option;
      await connection.save(ws, run, { steps: steps.map(step => ({ ...step, quoteCapabilities })), sessionHash: hash });
    });
    await advance(db, connection, ws, run);
    return c.json({ runId: run }, 202);
  });

  app.post(path + '/stitch', async c => {
    const actor = c.get('actor');
    await requireWriter(c);
    const job = await transaction(db, async tx => {
      const s = await snapshot(tx, c, true);
      if (s.access !== 'writable') throw new Denied(403, 'FORBIDDEN');
      if (s.busy || s.film?.status === 'succeeded') return;
      if (s.clips.length !== s.shots.length) throw new Denied(409, 'INCOMPLETE_FILM');
      const jobId = randomUUID();
      const runId = randomUUID();
      await tx.query('INSERT INTO tv_dag_runs(workspace_id,project_id,canvas_id,run_id,revision) VALUES ($1,$2,$3,$4,$5)',
        [...s.key, runId, s.revision]);
      await tx.query(`INSERT INTO tv_jobs(workspace_id,job_id,run_id,node_id,amr_workspace_member_id,amr_workspace_role)
        VALUES ($1,$2,$3,$4,$5,$6)`, [s.ws,jobId,runId,s.filmId,actor.memberId,actor.role]);
      return {
        kind: 'stitch' as const,
        workspaceId: s.ws,
        projectId: s.projectId,
        jobId,
        clips: s.clips,
        adaptFilm: true,
        ...(actor.appUserId || actor.memberId ? { actorAppUserId: actor.appUserId || actor.memberId } : {}),
        ...(actor.workspaceType ? { actorWorkspaceType: actor.workspaceType } : {}),
      };
    });
    if (job) {
      if (!queue) {
        queue = new Queue<MediaJob>('tv-worker-media', { connection: redis(env) });
        registry?.register('resources', () => queue?.close());
      }
      try {
        await queue.add('stitch', job, { jobId: job.jobId, removeOnComplete: { age: 86400 }, removeOnFail: 100 });
      } catch (error) {
        await db.query("UPDATE tv_jobs SET status='failed', error_code='MEDIA_STITCH_ENQUEUE_FAILED', error_message='Could not queue media stitching.' WHERE workspace_id=$1 AND job_id=$2 AND status='queued'",
          [job.workspaceId, job.jobId]);
        throw error;
      }
    }
    return c.json({ jobId: job?.jobId }, 202);
  });
  return app;
}
