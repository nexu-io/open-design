import { ADAPT_WORKER_INTERRUPTED } from '../../adapt-errors.ts';
import type { CloudShutdownRegistry } from '../../shutdown.ts';
import { projectMediaUrl } from '../../public-site.ts';
import { randomUUID } from 'node:crypto';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Pool } from 'pg';
import { z } from 'zod';
import { cloudPrefix } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import { digest as hash } from '../../auth/amr.ts';
import { resolveSessionSecret, type CloudEnv } from '../../auth/session.ts';
import { file } from '../assets/media.ts';
import { body, digest, name, router, transaction } from '../projects/common.ts';
import { trackOpenTvWorkCreated } from '../../tracking-v2.ts';
import { failed, reserve, type Enqueue, type Services, type Ticket } from './jobs.ts';
import { type Draft, addRun, binding, draftSchema, initial, isUnfinishedImport, mediaUrl, reference, retrySource, samples, save, scriptOptions, session, sessions, source, validDraft } from './store.ts';
import { startQueue } from './worker.ts';
import { withRecovery, type RecoveryOptions } from './stale.ts';
import { pendingPilotWrite } from './pilot.ts';
import type { production } from './production.ts';
import { build } from './workflow.ts';
import { durationMismatch, durationUnsupported, fitsDuration } from './direction/duration.ts';

const cast = z.strictObject({
  name: name.optional(), description: z.string().trim().min(1).max(8192), styleHint: z.string().max(4096).optional(),
  imageModel: name.default('nano-banana-3'), aspectRatio: z.enum(['9:16','16:9','1:1','3:4','4:3']).optional(),
});
const action = binding.extend({
  ...scriptOptions.shape, draft: draftSchema.optional(), index: z.int().positive().optional(), note: z.string().max(300).optional(),
});
const buildAction = action.extend({ expectedDraftRevision: z.int().positive().optional() });
const suggestions = z.object({ runId: name.optional(), excludeTitles: z.array(name).max(20).optional(),
  preferenceHint: z.string().max(8192).optional() });

function productionQueue(db: Pool, env: NodeJS.ProcessEnv, publish?: Services['publishFailure'], registry?: CloudShutdownRegistry): Enqueue {
  if (!env.REDIS_URL || !env.DATABASE_URL) return async () => { throw new Error('Adapt queue unavailable'); };
  const queue = startQueue(db, env, undefined, undefined, publish);
  registry?.register('workers', drainTimeoutMs => queue.close({ drainTimeoutMs }));
  return queue.enqueue;
}

export function adapt(db: Pool, enqueue?: Enqueue, filming?: ReturnType<typeof production>,
  directorAvailable = false, sourceMode: 'uploads' | 'direct' | 'platform' = 'uploads', publish?: Services['publishFailure'],
  registry?: CloudShutdownRegistry, { env }: Pick<NodeJS.Process, 'env'> = process) {
  const recovery: RecoveryOptions = { env, publish };
  const platformImport = sourceMode === 'platform';
  const needsUpload = (input: z.infer<typeof reference>) => sourceMode === 'uploads' &&
    (input.videoUrl || input.sampleId || (input.storyText && /^https?:\/\/\S+$/i.test(input.storyText)));
  const submitJob = enqueue ?? productionQueue(db, env, publish, registry);
  const app = router();
  const studio = router();
  const prefix = (c: Context<CloudEnv>) => c.get('publicPagePrefix') ?? '';
  function mapDraft(c: Context<CloudEnv>, draft: Draft, inbound = false) {
    if (!prefix(c) || !draft.characters) return draft;
    return { ...draft, characters: draft.characters.map(member => member.photoUrl
      ? { ...member, photoUrl: projectMediaUrl(member.photoUrl, prefix(c), inbound) }
      : member) };
  }
  function publicDetail(c: Context<CloudEnv>, detail: NonNullable<Awaited<ReturnType<typeof session>>>['detail']) {
    const { analysis, draft } = detail;
    return {
      ...detail, draft: draft && mapDraft(c, draft),
      analysis: { ...analysis, directorAvailable, ...(typeof analysis.contactSheetUrl === 'string' && {
        contactSheetUrl: projectMediaUrl(analysis.contactSheetUrl, prefix(c)),
      }) },
    };
  }
  const ws = (c: Context<CloudEnv>) => c.get('actor').workspaceId;
  const authorization = (c: Context<CloudEnv>) => c.get('adaptPilot') ?? resolveSessionSecret(c)!;
  // Do not share a pending import or its cached result across workspace members.
  const platformScope = (c: Context<CloudEnv>) => platformImport
    ? 'platform:' + hash(JSON.stringify([ws(c), c.get('actor').memberId])) + ':' : undefined;
  app.use('*', bodyLimit({ maxSize: 1024 ** 2 }));
  app.use('*', async (c, next) => {
    if (c.req.query('workspaceId') && c.req.query('workspaceId') !== ws(c)) return c.body(null, 403);
    if (!['GET','HEAD'].includes(c.req.method)) {
      if (!c.get('actor').writable || !authorization(c)) return c.body(null, 403);
      if (c.req.raw.body && c.req.header('content-type')?.split(';')[0].trim() !== 'application/json') {
        return c.body(null, 415);
      }
    }
    await next();
  });

  async function submit(c: Context<CloudEnv>, ticket: Ticket) {
    try {
      await submitJob(ticket);
    } catch {
      await failed(db, ticket, undefined, undefined, publish);
      return c.json({ error: 'queue_unavailable' }, 503);
    }
    return accepted(c, ticket);
  }

  function accepted(c: Context<CloudEnv>, ticket: Pick<Ticket, 'jobId' | 'analysisId' | 'runId' | 'kind'> & { input?: Ticket['input'] }) {
    const { jobId, analysisId, runId, kind } = ticket;
    const statusUrl = prefix(c) + cloudPrefix + '/generation/jobs/' + jobId;
    c.header('Location', statusUrl);
    return c.json({ jobId, dagRunId: jobId, statusUrl, status: 'queued', kind, analysisId, runId,
      targetDurationSec: ticket.input?.targetDurationSec,
      ...(kind === 'adapt_cast_generate' && {
        itemId: 'cast-' + jobId, modelUsed: ticket.input?.imageModel, description: ticket.input?.description,
      }) }, 202);
  }

  app.get('/capabilities', c => {
    c.header('Cache-Control', 'private, no-store');
    return c.json({ ytDlp: platformImport, platformImport, directMp4Url: sourceMode !== 'uploads', s3DirectUpload: true, asyncJobs: true });
  });
  app.get('/samples', c => c.json({ samples }));
  app.get('/sample-media/:id/:kind', c => {
    const { id, kind } = c.req.param();
    const sample = samples.find(s => s.id === id);
    if (!sample || !['cover','video'].includes(kind)) return c.notFound();
    return c.redirect(kind === 'cover' ? sample.coverUrl : sample.videoUrl);
  });
  app.get('/library', async c => {
    const { rows } = await db.query(`SELECT material_id AS id,name FROM tv_materials
      WHERE workspace_id=$1 AND material_id LIKE 'cast-%' AND strpos(lower(name),lower($2))>0
        AND ($3::text IS NULL OR material_id=$3) ORDER BY name,material_id`,
      [ws(c), c.req.query('q') ?? '', c.req.query('itemId') ?? null]);
    const items = rows.map(item => ({ ...item, kind: 'character', source: 'user', prompt: '', materialId: item.id,
      imageUrl: prefix(c) + cloudPrefix + '/remake/library/' + encodeURIComponent(item.id) + '/image' }));
    return c.json({ items, total: items.length });
  });
  app.get('/library/:itemId/image', async c => {
    const { rows } = await db.query(`SELECT blob_sha256 FROM tv_materials WHERE workspace_id=$1
      AND material_id=$2 AND material_id LIKE 'cast-%'`, [ws(c), c.req.param('itemId')]);
    return file(c, db, rows[0]);
  });
  app.post('/cast/generate', async c => {
    const input = await body(c, cast);
    return submit(c, await transaction(db, tx => reserve(tx, c.get('actor'), authorization(c), { kind: 'adapt_cast_generate', input })));
  });

  studio.get('/sessions', async c => c.json({
    sessions: (await sessions(db, ws(c), undefined, c.get('actor'))).filter(row => !isUnfinishedImport(row.status)),
  }));
  studio.post('/lookup', async c => {
    const input = await body(c, z.union([reference, z.strictObject({ sourceKey: name })]));
    if (!('sourceKey' in input) && needsUpload(input)) return c.json({ code: 'ADAPT_UPLOAD_REQUIRED' }, 422);
    const scope = platformScope(c);
    const key = 'sourceKey' in input ? input.sourceKey : (await source(input, scope))?.key;
    if (key?.startsWith('platform:') && (!scope || !key.startsWith(scope))) return c.json({ match: null }, 404);
    if (!key) return c.json({ code: 'EXTERNAL_SITE_UNSUPPORTED' }, 422);
    const match = (await sessions(db, ws(c), key, c.get('actor'))).find(row => !isUnfinishedImport(row.status));
    return match ? c.json({ match }) : c.json({ match: null }, 404);
  });
  studio.post('/analyze', async c => {
    const input = await body(c, reference);
    if (needsUpload(input)) return c.json({ code: 'ADAPT_UPLOAD_REQUIRED' }, 422);
    const ref = await source(input, platformScope(c));
    if (!ref) return input.sampleId ? c.notFound() : c.json({ code: 'EXTERNAL_SITE_UNSUPPORTED' }, 422);
    const actor = c.get('actor');
    const workspace = actor.workspaceId;
    const result = await withRecovery(db, workspace, recovery, async (tx, currentJob) => {
      // 0008 indexes sources by ID only. Serialize simultaneous first submissions per workspace and fingerprint.
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', [workspace, ref.key]);
      // Pilot retries must not bypass the reference lock or force a second charge.
      if (!input.force || c.get('adaptPilot')) {
        const [hit] = await sessions(tx, workspace, ref.key, actor);
        if (hit && !['failed','cancelled'].includes(hit.status)) {
          const existing = await session(tx, workspace, hit.analysisId, hit.latestRunId, !!input.targetDurationSec, actor);
          if (existing) {
            const { doc, detail } = existing;
            const target = input.targetDurationSec;
            const jobId = doc.analysisJobId;
            const status = jobId ? (await currentJob(jobId))?.status : 'succeeded';
            if (jobId && status && ['queued','running','cancelling'].includes(status)) {
              // Never retarget a job submitted by an earlier turn.
              if (target && target !== detail.targetDurationSec) return 'pending_target' as const;
              return { pending: { jobId, analysisId: hit.analysisId, runId: hit.latestRunId, kind: 'adapt_analyze' as const,
                input: { targetDurationSec: detail.targetDurationSec } } };
            }
            if (status === 'succeeded') {
              if (!target || target === detail.targetDurationSec) return { cached: detail };
              if (existing.access !== 'writable') return 'forbidden' as const;
              // Reuse the source, keeping every previously selected version intact.
              const run = await addRun(tx, workspace, doc, undefined, target);
              const fresh = await session(tx, workspace, hit.analysisId, run, false, actor);
              return fresh && { cached: fresh.detail };
            }
          }
        }
      }
      if (ref.sha && !(await tx.query('SELECT 1 FROM tv_workspace_blobs WHERE workspace_id=$1 AND sha256=$2 FOR KEY SHARE',
        [workspace, ref.sha])).rowCount) return;
      const sha = ref.sha ?? (!input.force && ref.videoUrl ? await retrySource(tx, actor, ref.key) : undefined);
      const analysisId = randomUUID();
      const doc = initial(analysisId, ref, { ownerMemberId: actor.memberId, visibility: 'private' });
      await tx.query(`INSERT INTO tv_adapt_sources(workspace_id,source_id,blob_sha256,source_kind,source_key,source_text)
        VALUES ($1,$2,$3,$4,$5,$6)`, [workspace, analysisId, sha, ref.kind, ref.key, JSON.stringify(doc)]);
      const ticket = await reserve(tx, actor, authorization(c), { kind: 'adapt_analyze', analysisId,
        input: { locale: input.locale, startSec: input.startSec, endSec: input.endSec,
          targetDurationSec: input.targetDurationSec, aspectRatio: input.aspectRatio },
        ref: { sha, videoUrl: sha ? undefined : ref.videoUrl } });
      doc.analysisJobId = ticket.jobId;
      ticket.runId = await addRun(tx, workspace, doc, undefined, input.targetDurationSec);
      return { ticket };
    });
    if (!result) return c.notFound();
    if (result === 'forbidden') return c.json({ error: 'forbidden' }, 403);
    if (result === 'pending_target') return c.json({ error: 'analysis_in_progress' }, 409);
    if (result.pending) return accepted(c, result.pending);
    if (result.cached) return c.json({ ...publicDetail(c, result.cached), reused: true });
    return submit(c, result.ticket);
  });

  studio.get('/:analysisId', async c => {
    const state = await session(db, ws(c), c.req.param('analysisId'), c.req.query('runId'), false, c.get('actor'));
    if (state && c.get('adaptPilot')) {
      const writing = await pendingPilotWrite(db, c.get('actor'), state, recovery);
      if (writing) return c.json(writing);
    }
    if (state && isUnfinishedImport(state.row.status)) {
      return c.json({ code: 'ADAPT_ANALYSIS_FAILED' }, 409);
    }
    return state ? c.json(publicDetail(c, state.detail)) : c.notFound();
  });
  studio.get('/:analysisId/runs/:runId/proposals/:jobId', async c => {
    const { analysisId, runId, jobId } = c.req.param();
    const state = await session(db, ws(c), analysisId, runId, false, c.get('actor'));
    const result = state?.doc.runs[runId]?.proposals?.find(p => p.jobId === jobId);
    c.header('Cache-Control', 'private, no-store');
    return result ? c.json({ analysisId, runId, ...result }) : c.notFound();
  });
  studio.post('/:analysisId/runs/:runId/duplicate', async c => transaction(db, async tx => {
    const { analysisId, runId } = c.req.param();
    const state = await session(tx, ws(c), analysisId, runId, true, c.get('actor'));
    if (!state) return c.notFound();
    if (state.access !== 'writable') return c.json({ error: 'forbidden' }, 403);
    if (!state.detail.draft) return c.json({ error: 'draft_required' }, 409);
    const id = await addRun(tx, ws(c), state.doc, state.detail.draft);
    return c.json({ runId: id, draft: mapDraft(c, state.doc.runs[id].draft!) }, 201);
  }));
  studio.patch('/:analysisId/draft', async c => {
    const analysisId = c.req.param('analysisId');
    const input = mapDraft(c, await body(c, draftSchema), true);
    return transaction(db, async tx => {
      const state = await session(tx, ws(c), analysisId, input.runId, true, c.get('actor'));
      if (!state) return c.notFound();
      if (state.access !== 'writable') return c.json({ error: 'forbidden' }, 403);
      const { doc, detail } = state;
      const runId = detail.activeRunId;
      if (!await validDraft(tx, ws(c), doc, runId, input)) return c.notFound();
      if (detail.workflow) return c.json({ error: 'duplicate_built_run' }, 409);
      const revision = detail.draft?.revision ?? 0;
      if (input.revision !== undefined && input.revision !== revision) return c.json({ error: 'stale_draft' }, 409);
      const target = detail.targetDurationSec ?? input.targetDurationSec;
      const allowed = detail.draft?.allowedTakeSeconds;
      if ((input.targetDurationSec && input.targetDurationSec !== target) || !fitsDuration(input.shots, target, allowed)) {
        return c.json({ error: durationMismatch, code: durationMismatch }, 409);
      }
      // The take durations belong to the selected model. A model change
      // requires a replan against that model's own catalog.
      const approvedModel = target && allowed ? detail.draft?.recommendedVideoModel : undefined;
      if (approvedModel && input.recommendedVideoModel && input.recommendedVideoModel !== approvedModel) {
        return c.json({ error: durationUnsupported, code: durationUnsupported }, 409);
      }
      const draft = { ...input, runId, revision: revision + 1, targetDurationSec: target, allowedTakeSeconds: allowed,
        recommendedVideoModel: approvedModel ?? input.recommendedVideoModel };
      doc.runs[runId] = { draft };
      await save(tx, ws(c), doc);
      await tx.query("UPDATE tv_adapt_runs SET status='drafted' WHERE workspace_id=$1 AND run_id=$2", [ws(c), runId]);
      return c.json({ draft: mapDraft(c, draft) });
    });
  });
  studio.get('/:analysisId/media/:filename', async c => {
    const { analysisId, filename } = c.req.param();
    const state = await session(db, ws(c), analysisId, undefined, false, c.get('actor'));
    if (!state || !Object.hasOwn(state.doc.media, filename)) return c.notFound();
    return file(c, db, { blob_sha256: state.doc.media[filename] });
  });
  studio.post('/:analysisId/upload-cast', async c => {
    const { blobSha256, name: title } = await body(c, z.strictObject({ blobSha256: digest, name: name.optional() }));
    const id = c.req.param('analysisId');
    return transaction(db, async tx => {
      const state = await session(tx, ws(c), id, undefined, true, c.get('actor'));
      if (!state) return c.notFound();
      if (state.access !== 'writable') return c.json({ error: 'forbidden' }, 403);
      const itemId = 'cast-' + randomUUID();
      const bound = await tx.query(`INSERT INTO tv_materials(workspace_id,material_id,blob_sha256,name)
        SELECT workspace_id,$2,sha256,$4 FROM tv_workspace_blobs WHERE workspace_id=$1 AND sha256=$3`,
        [ws(c), itemId, blobSha256, title ?? 'Cast']);
      if (!bound.rowCount) return c.notFound();
      state.doc.media[itemId] = blobSha256;
      await save(tx, ws(c), state.doc);
      return c.json({ photoUrl: prefix(c) + mediaUrl(id, itemId), libraryItemId: itemId }, 201);
    });
  });

  for (const [path, kind] of [
    ['/draft-script','adapt_draft_script'], ['/:analysisId/regenerate-suggestions','adapt_regenerate_suggestions'],
    ['/replan','adapt_replan'], ['/revise-shot','adapt_revise_shot'],
  ] as const) {
    studio.post(path, async c => {
      const input = kind === 'adapt_regenerate_suggestions'
        ? { ...await body(c, suggestions), analysisId: c.req.param('analysisId')! }
        : await body(c, action);
      const { analysisId } = input;
      const ticket = await withRecovery(db, ws(c), recovery, async (tx, currentJob) => {
        const state = await session(tx, ws(c), analysisId, input.runId, true, c.get('actor'));
        if (!state) return;
        if (state.access !== 'writable') return 'forbidden' as const;
        const { doc, detail } = state;
        let runId = detail.activeRunId;
        const pilot = c.get('adaptPilot');
        const writing = kind === 'adapt_draft_script' || kind === 'adapt_replan';
        const newVersion = kind === 'adapt_draft_script' && !input.runId && !!detail.draft;
        const current = newVersion ? undefined : doc.runs[runId];
        const pending = current?.pendingScript;
        // Never copy a failed Pilot instruction into the editor, a different
        // direction or a fresh version. The approved script stays unchanged.
        const previous = pilot && pending?.pilot ? pending.request : undefined;
        const requested = writing ? scriptOptions.parse(input) : undefined;
        const target = requested?.targetDurationSec ?? previous?.targetDurationSec ??
          current?.draft?.targetDurationSec ?? current?.targetDurationSec;
        const retry = previous && requested && previous.targetDurationSec === target &&
          !('draft' in input && input.draft) &&
          (!requested.suggestionId || requested.suggestionId === previous.suggestionId) &&
          (requested.useCustomOnly === undefined || requested.useCustomOnly === previous.useCustomOnly) &&
          (requested.customDirection === undefined || requested.customDirection === previous.customDirection);
        const request = requested && target ? { ...(retry && previous), ...requested, targetDurationSec: target } : undefined;
        if (request) Object.assign(input, request);
        // Under the same source lock as reservation, deduplicate agent retries
        // in this turn and identical in-flight work resumed by a later turn.
        const signature = pilot && {
          requestHash: hash(JSON.stringify([c.get('actor').memberId, kind, { ...input, runId: undefined }],
            (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
              ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)),
          turnHash: hash(pilot.turnId),
        };
        let interruptedRun = false;
        if (signature) {
          const prior = doc.pilotJobs?.findLast(entry => entry.requestHash === signature.requestHash &&
            (!input.runId || entry.runId === input.runId));
          if (prior) {
            const job = await currentJob(prior.jobId);
            const interrupted = job?.status === 'failed' && job.error_code === ADAPT_WORKER_INTERRUPTED;
            interruptedRun = interrupted && prior.runId === runId && (!pending || pending.jobId === prior.jobId);
            if (job && (['queued','running','cancelling'].includes(job.status) ||
              (prior.turnHash === signature.turnHash && !interrupted))) {
              return { resumed: { analysisId, jobId: prior.jobId, runId: prior.runId } };
            }
          }
        }
        const retryFailedRun = writing && ((pending && ['failed','cancelled'].includes(state.row.status)) ||
          (interruptedRun && ['queued','failed'].includes(state.row.status)));
        if (!retryFailedRun && isUnfinishedImport(state.row.status)) return 'conflict' as const;
        if ('draft' in input && input.draft) {
          input.draft = mapDraft(c, input.draft, true);
          if (!await validDraft(tx, ws(c), doc, runId, input.draft)) return;
          if (input.draft.revision !== undefined && input.draft.revision !== detail.draft?.revision) return 'conflict';
        }
        if (detail.workflow && kind !== 'adapt_regenerate_suggestions' && kind !== 'adapt_revise_shot' &&
            !(kind === 'adapt_draft_script' && !input.runId)) return 'conflict';
        if (kind === 'adapt_revise_shot' && (!('index' in input) || !detail.draft?.shots?.some(s => s.index === input.index))) return;
        if (newVersion) runId = await addRun(tx, ws(c), doc);
        const ticket = await reserve(tx, c.get('actor'), authorization(c), { kind, analysisId, runId, input,
          revision: doc.runs[runId]?.draft?.revision ?? 0 });
        // Supersede a pending targeted job even if the editor requests
        // default timing. Older workers must not commit after this point.
        const track = request || (pending && writing);
        if (track) {
          const run = doc.runs[runId] ??= {};
          run.pendingScript = { jobId: ticket.jobId, pilot: !!pilot, request: request ?? {} };
        }
        if (signature) {
          // tv_jobs.run_id identifies the queue operation, not the script revision.
          // Bind polls to the right source and run even after later edits.
          doc.pilotJobs = [...(doc.pilotJobs ?? []).slice(-63), { jobId: ticket.jobId, runId, ...signature, targetDurationSec: request?.targetDurationSec }];
        }
        if (track || signature) await save(tx, ws(c), doc);
        return ticket;
      });
      if (ticket === 'forbidden') return c.json({ error: 'forbidden' }, 403);
      if (ticket === 'conflict') return c.json({ error: 'draft_conflict' }, 409);
      if (ticket && 'resumed' in ticket) return c.json(ticket.resumed);
      return ticket ? submit(c, ticket) : c.notFound();
    });
  }
  studio.post('/build-workflow', async c => {
    const input = await body(c, buildAction);
    const actor = c.get('actor');
    const isPilot = Boolean(c.get('adaptPilot'));
    const outcome = await transaction(db, async tx => {
      const state = await session(tx, ws(c), input.analysisId, input.runId, true, actor);
      if (!state) return { kind: 'not_found' as const };
      if (state.access !== 'writable') return { kind: 'json' as const, status: 403 as const, body: { error: 'forbidden' } };
      const { doc, detail } = state;
      // Check the reviewed version under the source/run lock, including
      // replays. Pilot must never replace the persisted script with tool input.
      if (input.expectedDraftRevision !== undefined && input.expectedDraftRevision !== detail.draft?.revision) {
        return { kind: 'json' as const, status: 409 as const, body: { error: 'stale_draft', code: 'stale_draft' } };
      }
      if (isPilot && input.draft !== undefined) {
        return { kind: 'json' as const, status: 400 as const, body: { error: 'saved_draft_required' } };
      }
      const saved = input.draft ? mapDraft(c, input.draft, true) : detail.draft;
      if (!saved?.shots?.length) {
        return { kind: 'json' as const, status: 409 as const, body: { error: 'draft_required' } };
      }
      const target = detail.targetDurationSec ?? saved.targetDurationSec ?? input.targetDurationSec;
      const allowed = detail.draft?.allowedTakeSeconds;
      if ((input.targetDurationSec && input.targetDurationSec !== target) ||
        (saved.targetDurationSec && saved.targetDurationSec !== target) || !fitsDuration(saved.shots, target, allowed)) {
        return { kind: 'json' as const, status: 409 as const, body: { error: durationMismatch, code: durationMismatch, targetDurationSec: target } };
      }
      const approvedModel = target && allowed ? detail.draft?.recommendedVideoModel : undefined;
      if (approvedModel && ((saved.recommendedVideoModel && saved.recommendedVideoModel !== approvedModel) ||
        (input.videoModel && input.videoModel !== approvedModel))) {
        return { kind: 'json' as const, status: 409 as const, body: { error: durationUnsupported, code: durationUnsupported } };
      }
      const draft = { ...saved, targetDurationSec: target, allowedTakeSeconds: allowed,
        recommendedVideoModel: approvedModel ?? saved.recommendedVideoModel };
      if (!await validDraft(tx, ws(c), doc, detail.activeRunId, draft)) return { kind: 'not_found' as const };
      if (draft.revision !== undefined && draft.revision !== detail.draft?.revision) {
        return { kind: 'json' as const, status: 409 as const, body: { error: 'stale_draft' } };
      }
      if (detail.workflow) return { kind: 'existing' as const, workflow: detail.workflow };
      const workflow = await build(tx, actor, doc, detail.activeRunId, draft, input.videoModel);
      return { kind: 'created' as const, workflow };
    });
    if (outcome.kind === 'not_found') return c.notFound();
    if (outcome.kind === 'json') return c.json(outcome.body, outcome.status);
    if (outcome.kind === 'existing') return c.json({ workflow: outcome.workflow });
    trackOpenTvWorkCreated(
      {
        accountId: actor.appUserId || actor.memberId,
        workspaceId: actor.workspaceId,
        workspaceType: actor.workspaceType,
      },
      {
        workId: outcome.workflow.projectId,
        createMode: 'remix',
        sourceWorkId: input.analysisId,
        caller: isPilot ? 'own_agent' : 'user',
      },
    );
    return c.json({ workflow: outcome.workflow }, 201);
  });

  if (filming) studio.route('/', filming);
  app.route('/adapt', studio);
  // Also support the short /adapt/... mount without reviving /remake/sessions.
  app.use('*', async (c, next) => c.req.path.startsWith(cloudPrefix + '/adapt/') ? next() : c.notFound());
  app.route('/', studio);
  return app;
}
