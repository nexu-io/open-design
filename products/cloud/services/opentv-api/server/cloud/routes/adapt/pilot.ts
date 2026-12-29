import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Pool } from 'pg';
import type { WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import { adaptErrorCode, parseMediaFailure } from '../../adapt-errors.ts';
import type { Amr } from '../../auth/amr.ts';
import type { CloudEnv } from '../../auth/session.ts';
import type { Storage } from '../../storage/index.ts';
import { ingestVerifiedWorkspaceBlob, MAX_INTERNAL_ASSET_INGEST_BYTES } from '../projects/bind-asset.ts';
import type { adapt } from './index.ts';
import { recoverJob, type AdaptState, type RecoveryOptions } from './stale.ts';
import { session } from './store.ts';

export interface PilotAdaptOptions {
  recovery?: RecoveryOptions;
  routes: ReturnType<typeof adapt>;
  directorAvailable?: boolean;
  membership: Amr['membership'];
}

type Scope = Pick<WorkspaceActor, 'workspaceId' | 'workspaceType' | 'memberId' | 'role'>;
type Params = Record<string, unknown>;
type Verified = { actor: WorkspaceActor; grant: NonNullable<CloudEnv['Variables']['adaptPilot']> };
const identifier = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,256}$/.test(id);

// The internal token middleware authenticates the calling service. Its Pilot
// headers identify a verified turn. The tool payload is never a source of identity.
async function verify(c: Context, options: PilotAdaptOptions, write: boolean, scope?: Scope): Promise<Verified | Response> {
  const authUserId = c.req.header('x-od-auth-user-id');
  const turnId = c.req.header('x-od-pilot-turn-id');
  const appUserId = c.req.header('x-od-app-user-id');
  const workspaceId = c.req.header('x-od-workspace-id');
  const memberId = c.req.header('x-od-member-id');
  const role = c.req.header('x-od-member-role');
  const workspaceType = c.req.header('x-od-workspace-type');
  const writable = c.req.header('x-od-writable') === '1';
  const denied = () => c.json({ error: 'FORBIDDEN', code: 'FORBIDDEN' }, 403);
  // Pilot issues og-turn:<chatId>:<requestId>. This is a verified turn claim,
  // not a path segment like analysisId. Match the issuer's ID_RE.
  if (!identifier(authUserId) || !identifier(workspaceId) || !turnId || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(turnId) ||
    !appUserId || !memberId || !role || (write && !writable)) return denied();
  if (scope && (scope.workspaceId !== workspaceId || scope.workspaceType !== workspaceType ||
      scope.memberId !== memberId || scope.role !== role)) return denied();
  let actor;
  try {
    actor = await options.membership(authUserId, workspaceId);
  } catch {
    return c.json({ error: 'IDENTITY_UNAVAILABLE', code: 'IDENTITY_UNAVAILABLE' }, 503);
  }
  if (!actor || actor.workspaceId !== workspaceId || (actor.workspaceType ?? 'personal') !== workspaceType ||
    actor.memberId !== memberId || actor.appUserId !== appUserId || actor.role !== role || (write && !actor.writable)) {
    return denied();
  }
  return { actor: { ...actor, writable: actor.writable && writable }, grant: { authUserId, turnId } };
}

const memberJobs = `FROM tv_jobs j JOIN tv_dag_runs r USING(workspace_id,run_id)
  WHERE j.workspace_id=$1 AND j.amr_workspace_member_id=$3 AND r.project_id='adapt-studio'`;

function activeStatus(status: string) {
  if (status === 'queued') return 'queued';
  if (['running', 'submitting', 'cancelling'].includes(status)) return 'running';
}

// A history read has no job ID. Resolve it only from this visible run's
// Pilot bindings, never from the request or another member's workspace jobs.
export async function pendingPilotWrite(db: Pool, actor: WorkspaceActor, state: NonNullable<Awaited<ReturnType<typeof session>>>,
  recovery?: RecoveryOptions) {
  const { doc, detail } = state;
  const runId = detail.activeRunId;
  const pending = doc.runs[runId]?.pendingScript;
  if (detail.workflow || (pending && !pending.pilot)) return;
  const entries = doc.pilotJobs?.filter(entry => entry.runId === runId && (!pending || pending.jobId === entry.jobId));
  if (!entries?.length) return;
  // Check status after selecting the latest writer. A failed replacement
  // must not revive a superseded job or hide the last approved draft.
  const { rows: [job] } = await db.query<AdaptState & { job_id: string; node_id: string }>(
    `SELECT j.job_id,j.status,j.node_id,j.heartbeat_at,r.created_at ${memberJobs} AND j.job_id=ANY($2::text[])
      AND j.node_id IN ('adapt_draft_script','adapt_replan')
      ORDER BY array_position($2::text[],j.job_id) DESC LIMIT 1`,
    [actor.workspaceId, entries.map(entry => entry.jobId), actor.memberId]);
  if (!job) return;
  const recovered = await recoverJob(db, actor.workspaceId, job.job_id, job, recovery);
  const status = activeStatus(recovered?.status ?? job.status);
  if (!status) return;
  const entry = entries.find(e => e.jobId === job.job_id);
  if (entry) return { jobId: entry.jobId, analysisId: doc.analysis.id, runId, kind: job.node_id, status,
    targetDurationSec: entry.targetDurationSec ?? detail.targetDurationSec };
}

async function status(c: Context, db: Pool, actor: WorkspaceActor, { jobId, analysisId, runId }: Params,
  directorAvailable = false, recovery?: RecoveryOptions) {
  if (!identifier(jobId) || !identifier(analysisId) || !identifier(runId)) {
    return c.json({ error: 'ADAPT_JOB_BINDING_REQUIRED' }, 400);
  }
  const { rows: [job] } = await db.query<AdaptState & { node_id: string; error_code: string | null; error_message: string | null }>(
    `SELECT j.status,j.node_id,j.error_code,j.error_message,j.heartbeat_at,r.created_at ${memberJobs} AND j.job_id=$2 AND j.node_id IN
      ('adapt_analyze','adapt_draft_script','adapt_regenerate_suggestions','adapt_replan')`,
    [actor.workspaceId, jobId, actor.memberId]);
  const state = job && await session(db, actor.workspaceId, analysisId, runId, false, actor);
  if (!state || !(job.node_id === 'adapt_analyze' ? state.doc.analysisJobId === jobId
    : state.doc.pilotJobs?.some(entry => entry.jobId === jobId && entry.runId === runId))) {
    return c.json({ error: 'ADAPT_JOB_NOT_FOUND' }, 404);
  }
  const recovered = await recoverJob(db, actor.workspaceId, jobId, job, recovery);
  if (recovered) Object.assign(job, recovered);
  const pendingTarget = state.doc.pilotJobs?.find(entry => entry.jobId === jobId)?.targetDurationSec;
  const result = { jobId, analysisId, runId, kind: job.node_id, targetDurationSec: pendingTarget ?? state.detail.targetDurationSec };
  const active = activeStatus(job.status);
  if (active) return c.json({ ...result, status: active });
  switch (job.status) {
    case 'succeeded': return c.json({
      ...result, ...state.detail, analysis: { ...state.detail.analysis, directorAvailable }, runStatus: state.detail.status, status: 'succeeded',
    });
    case 'cancelled': return c.json({ ...result, status: job.status });
    default: {
      const errorCode = adaptErrorCode(job.error_code) ?? 'ADAPT_ANALYSIS_FAILED';
      const errorMessage = parseMediaFailure(errorCode + '|' + job.error_message).detail;
      return c.json({ ...result, status: 'failed', errorCode, errorMessage });
    }
  }
}

export function pilotAdapt(db: Pool, options: PilotAdaptOptions, storage?: Storage) {
  // In-process mount of the same guarded Adapt routes as the browser. Only
  // fixed operations are exposed. Filming, quotes and approvals have no mapping.
  const bridge = new Hono<CloudEnv & { Bindings: Verified }>();
  bridge.onError(error => { throw error; }); // Keep the outer cloud error handler and redaction policy.
  bridge.use('*', async (c, next) => {
    c.set('actor', c.env.actor);
    c.set('adaptPilot', c.env.grant);
    await next();
  });
  bridge.route('/', options.routes);

  async function invoke(c: Context, scope: Scope, action: string, params: Params) {
    const verified = await verify(c, options, !['status', 'list', 'get'].includes(action), scope);
    if (verified instanceof Response) return verified;
    if (action === 'status') return status(c, db, verified.actor, params, options.directorAvailable, options.recovery);
    if (['cookie', 'sessionHash', 'sessionSecret', 'sessionId', 'authUserId', 'appUserId', 'memberId',
      'workspaceId', 'pilotTurnId', 'role', 'writable'].some(key => Object.hasOwn(params, key))) {
      return c.json({ error: 'INVALID_ADAPT_PARAMETERS' }, 400);
    }
    const { analysisId, runId } = params;
    let path: string;
    let method = 'POST';
    switch (action) {
      case 'analyze': {
        const { referenceUrl, ...input } = params;
        delete input.subAction;
        delete input.waitMs;
        if (referenceUrl !== undefined && input.videoUrl === undefined) input.videoUrl = referenceUrl;
        params = input;
        path = '/analyze';
        break;
      }
      case 'list': path = '/sessions'; method = 'GET'; break;
      case 'get':
      case 'regenerate_suggestions':
        if (!identifier(analysisId) || analysisId === 'sessions' || (runId !== undefined && !identifier(runId))) {
          return c.json({ error: 'INVALID_ADAPT_SESSION' }, 400);
        }
        if (action === 'get') {
          method = 'GET';
          path = '/' + analysisId + (runId ? '?runId=' + runId : '');
        } else path = '/' + analysisId + '/regenerate-suggestions';
        break;
      case 'draft_script': path = '/draft-script'; break;
      case 'replan': path = '/replan'; break;
      case 'build_workflow': path = '/build-workflow'; break;
      default: return c.json({ error: 'invalid_sub_action' }, 400);
    }
    const response = await bridge.request('/adapt' + path, {
      method, headers: { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(params),
    }, verified);
    if (response.status === 404) return c.json({ error: 'ADAPT_RESOURCE_NOT_FOUND' }, 404);
    if (response.status === 200 && ['analyze', 'get'].includes(action)) {
      const detail = await response.json();
      if (action === 'get' && detail.jobId) return c.json(detail);
      return c.json({ ...detail, status: 'succeeded', runStatus: detail.status,
        analysisId: detail.analysis.id, runId: detail.activeRunId });
    }
    if (response.status === 200 && ['draft_script', 'regenerate_suggestions', 'replan'].includes(action)) {
      // The source lock found an identical Pilot request. Read its actual
      // status instead of submitting another paid request.
      return status(c, db, verified.actor, await response.json(), options.directorAvailable, options.recovery);
    }
    if (response.ok && action === 'build_workflow') {
      const { workflow } = await response.json();
      return c.json({ workflow, analysisId, runId: workflow.runId, targetDurationSec: workflow.targetDurationSec, status: 'succeeded' }, response.status === 201 ? 201 : 200);
    }
    return response;
  }

  async function ingest(c: Context) {
    const verified = await verify(c, options, true);
    if (verified instanceof Response) return verified;
    const outcome = await ingestVerifiedWorkspaceBlob(db, { workspaceId: verified.actor.workspaceId, adapt: true }, {
      bytes: new Uint8Array(await c.req.arrayBuffer()),
      expectedSha256: c.req.header('x-od-asset-sha256'),
    }, { storage });
    if (!outcome.ok) return c.json({ error: outcome.error, code: outcome.error }, outcome.status);
    return c.json(outcome.body, outcome.status);
  }
  const limit = bodyLimit({
    maxSize: MAX_INTERNAL_ASSET_INGEST_BYTES,
    onError: c => c.json({ error: 'ASSET_TOO_LARGE', code: 'ASSET_TOO_LARGE' }, 413),
  });
  return { invoke, ingest, limit };
}
