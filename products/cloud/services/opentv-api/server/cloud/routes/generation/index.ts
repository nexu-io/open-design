import type { CloudShutdownRegistry } from '../../shutdown.ts';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { Pool } from 'pg';
import { sanitizeSafeText } from '../../../../../../packages/opentv-contracts/text-sanitize.ts';
import { adaptErrorCode, adaptErrorKey, tryHint } from '../../adapt-errors.ts';
import { digest } from '../../auth/amr.ts';
import { resolveSessionSecret, type CloudEnv } from '../../auth/session.ts';
import { Denied } from '../../pilot/access.ts';
import type { Media } from '../../pilot/media.ts';
import { runtime } from '../../runtime.ts';
import { InvalidGraph } from '../../workers/gen/plan.ts';
import { channel, jobResponse, jobDiagnosticView, publishJobSnapshots, transport, type JobView, type Transport } from '../../workers/gen/queue.ts';
import { checkTvProjectAccess, tvProjectReadableSql } from '../projects/common.ts';
import { recoverJob, type RecoveryOptions } from '../adapt/stale.ts';
import { cancel, start } from './runs.ts';

const publicGenerationCodes = new Set([
  'MEDIA_REQUEST_INVALID', 'MEDIA_CONFLICT', 'MEDIA_UNAVAILABLE', 'MEDIA_FORBIDDEN',
  'MEDIA_MODEL_NOT_FOUND', 'MEDIA_RATE_LIMITED', 'MEDIA_UPSTREAM_AUTH_FAILED',
  'MEDIA_UPSTREAM_INVALID', 'INSUFFICIENT_BALANCE', 'CONTENT_POLICY_VIOLATION',
]);

export interface GenerationRoutesOptions {
  registry?: CloudShutdownRegistry;
  recovery?: RecoveryOptions;
  readonly media?: Partial<Pick<Media, 'catalog' | 'estimate' | 'estimateUnit' | 'prepareEstimate'>>;
  /** Maximum lifetime of an SSE connection before emitting a graceful reconnect event (default 60s). */
  readonly sseMaxLifetimeMs?: number;
  /** Interval between SSE keepalive comments (default 15s). */
  readonly sseHeartbeatMs?: number;
  /** Optional process shutdown signal used to flush a graceful reconnect event and close open SSE streams before SIGKILL. */
  readonly shutdownSignal?: AbortSignal;
}

async function isTeamEventReadable(
  db: Pool,
  actor: CloudEnv['Variables']['actor'],
  eventProjectId: string,
  message: string,
): Promise<boolean> {
  if (eventProjectId === 'adapt-studio') {
    let jobId: string | undefined;
    try {
      const parsed = JSON.parse(message) as { jobId?: unknown; payload?: { job?: { id?: unknown } } };
      if (typeof parsed.jobId === 'string' && parsed.jobId) jobId = parsed.jobId;
      else if (typeof parsed.payload?.job?.id === 'string' && parsed.payload.job.id) jobId = parsed.payload.job.id;
    } catch {
      return false;
    }
    if (!jobId) return false;
    const { rows } = await db.query(
      `SELECT 1 FROM tv_jobs WHERE workspace_id = $1 AND job_id = $2 AND amr_workspace_member_id = $3`,
      [actor.workspaceId, jobId, actor.memberId],
    );
    return rows.length > 0;
  }
  return (await checkTvProjectAccess(db, actor, eventProjectId)) !== 'hidden';
}

export function generation(db: Pool, connection?: Transport, options: GenerationRoutesOptions = {}) {
  const sseMaxLifetimeMs = options.sseMaxLifetimeMs ?? 60000;
  const sseHeartbeatMs = options.sseHeartbeatMs ?? 15000;
  // The shared router mounts generation(db). Defer opening Redis until the first use.
  function bus() {
    if (!connection) {
      connection = transport(runtime(process).env);
      const opened = connection;
      options.registry?.register('resources', () => opened.close());
    }
    return connection;
  }
  const app = new Hono<CloudEnv>();
  const canvas = '/projects/:project/canvases/:canvas';
  app.on('POST', [canvas + '/run', canvas + '/nodes/:node/run'], async c => {
    const actor = c.get('actor');
    const cookie = resolveSessionSecret(c);
    if (!cookie || !actor.writable) return c.body(null, 403);
    const projectId = c.req.param('project')!;
    try {
      const access = await checkTvProjectAccess(db, actor, projectId);
      if (access === 'hidden') return c.notFound();
      if (access !== 'writable') return c.json({ error: 'forbidden' }, 403);
      const body = await c.req.json<{ quoteId?: string; quoteConfirmationId?: string; revision?: string }>();
      const quoteId = body?.quoteId ?? body?.quoteConfirmationId;
      if (typeof quoteId !== 'string' || !quoteId) return c.json({ error: 'Quote confirmation required' }, 402);
      const result = await start(db, bus(), actor, {
        project: projectId, canvas: c.req.param('canvas')!, node: c.req.param('node'),
        quoteId, revision: body.revision, sessionHash: digest(cookie), media: options.media,
      });
      if (!result.jobs) return c.json(result, result.code);
      const { id: jobId, runId } = result.jobs[0];
      return c.json({ jobId, runId, jobs: result.jobs.map(jobResponse) }, 202);
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof InvalidGraph) {
        const message = 'Invalid generation input. / 生成参数无效。';
        return c.json({ error: message, errorCode: 'INVALID_GENERATION_INPUT', message }, 422);
      }
      const denied = error instanceof Denied ? error : undefined;
      // Catalog codes can originate upstream. Never echo arbitrary codes or details.
      const publicCode = denied && publicGenerationCodes.has(denied.message)
        ? denied.message
        : undefined;
      if (denied && denied.status < 500) {
        const message = 'Generation request rejected. / 生成请求被拒绝。';
        return c.json({ error: message, errorCode: publicCode ?? 'GENERATION_REQUEST_REJECTED', message }, denied.status);
      }
      const errorCode = denied ? publicCode ?? 'MEDIA_UNAVAILABLE' : 'GENERATION_DISPATCH_FAILED';
      const detail = denied ? errorCode : error instanceof Error ? sanitizeSafeText(error.message) : '';
      console.error('[opentv-generation-dispatch-failed]', {
        workspaceId: actor.workspaceId,
        projectId: c.req.param('project'),
        canvasId: c.req.param('canvas'),
        ...(detail ? { detail } : {}),
      });
      const message = 'Generation service temporarily unavailable. / 生成服务暂时不可用，请稍后重试。';
      return c.json({ error: message, errorCode, message }, 503);
    }
  });
  app.get('/events', async c => {
    if (c.req.method === 'HEAD') return c.body(null);
    const actor = c.get('actor');
    const prefix = channel(actor.workspaceId);
    const project = c.req.query('projectId');
    if (project && project !== 'adapt-studio' && await checkTvProjectAccess(db, actor, project) === 'hidden') {
      return c.notFound();
    }
    const shutdownSignal = options.shutdownSignal;
    if (shutdownSignal?.aborted) {
      const payload = JSON.stringify({ type: 'reconnect', reason: 'server_shutdown', retryMs: 1000 });
      return new Response(`event: reconnect\ndata: ${payload}\nretry: 1000\n\n`, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-store',
          Connection: 'close',
        },
      });
    }
    const subscriber = bus().client.duplicate();
    return streamSSE(c, async stream => {
      const { promise, resolve } = Promise.withResolvers<void>();
      let expired = false;
      let shuttingDown = Boolean(shutdownSignal?.aborted);
      let aborted = false;
      let pending = Promise.resolve();
      const onShutdown = () => {
        shuttingDown = true;
        resolve();
      };
      if (shuttingDown) {
        resolve();
      } else {
        shutdownSignal?.addEventListener('abort', onShutdown, { once: true });
      }
      stream.onAbort(() => {
        aborted = true;
        resolve();
      });
      subscriber.on('error', resolve);
      subscriber.on('pmessage', (_pattern, topic, message) => {
        if (!topic.startsWith(prefix)) return;
        const suffix = topic.slice(prefix.length);
        const eventProjectId = suffix.startsWith('proj:') ? suffix.slice('proj:'.length) : null;
        if (project && eventProjectId !== project) return;
        pending = pending.then(async () => {
          if (aborted || expired || shuttingDown) return;
          if (actor.workspaceType === 'team') {
            if (!eventProjectId) return;
            const readable = await isTeamEventReadable(db, actor, eventProjectId, message);
            if (!readable || aborted || expired || shuttingDown) return;
          }
          await stream.writeSSE({ data: message });
        }).catch(() => {
          // Fail closed on DB/stream errors without leaking unauthorized events.
        });
      });
      // Bound membership lifetime even on idle streams. Emit a graceful reconnect event
      // before closing so clients refresh the OIDC session without reporting a network drop.
      const expiry = setTimeout(() => {
        expired = true;
        resolve();
      }, sseMaxLifetimeMs);
      const heartbeat = setInterval(() => void stream.write(': keepalive\n\n'), sseHeartbeatMs);
      try {
        if (!shuttingDown && !aborted) {
          await subscriber.psubscribe(prefix + '*');
        }
        if (!shuttingDown && !aborted) {
          await stream.write(': connected\n\n');
          await promise;
        }
        await pending;
        if ((expired || shuttingDown) && !aborted) {
          await stream.writeSSE({
            event: 'reconnect',
            data: JSON.stringify({
              type: 'reconnect',
              reason: shuttingDown ? 'server_shutdown' : 'session_refresh',
              retryMs: 1000,
            }),
            retry: 1000,
          });
        }
      } finally {
        shutdownSignal?.removeEventListener('abort', onShutdown);
        clearTimeout(expiry);
        clearInterval(heartbeat);
        subscriber.disconnect();
      }
    });
  });
  async function recover(ws: string, job: JobView) {
    if (job.projectId !== 'adapt-studio' || !job.nodeId.startsWith('adapt_')) return;
    const updated = await recoverJob(db, ws, job.id, {
      status: job.status, heartbeat_at: job.heartbeatAt, created_at: job.createdAt ?? job.runCreatedAt,
    }, options.recovery ?? {
      publish: async () => {
        if (connection) await publishJobSnapshots(db, connection.client, ws, [job.id]);
      },
    });
    if (updated) Object.assign(job, { status: updated.status, errorCode: updated.error_code, errorMessage: null });
  }

  app.get('/jobs', async c => {
    const actor = c.get('actor');
    const wsType = actor.workspaceType ?? 'personal';
    const { rows } = await db.query<JobView>(
      jobDiagnosticView + ` AND ($2::text IS NULL OR r.project_id=$2)
      AND ($3::text IS NULL OR j.run_id=$3)
      AND (
        (r.project_id = 'adapt-studio' AND ($4::text <> 'team' OR j.amr_workspace_member_id = $5))
        OR EXISTS (
          SELECT 1 FROM tv_projects p
          WHERE p.workspace_id = r.workspace_id AND p.project_id = r.project_id
            AND p.project_id <> 'adapt-studio'
            AND ${tvProjectReadableSql('p.', '$4', '$5')}
        )
      )
      ORDER BY r.created_at DESC, j.job_id LIMIT 500`,
      [actor.workspaceId, c.req.query('projectId'), c.req.query('runId'), wsType, actor.memberId],
    );
    for (const job of rows) await recover(actor.workspaceId, job);
    return c.json(rows.map(jobResponse));
  });
  app.post('/jobs/:id/cancel', async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.body(null, 403);
    const wsType = actor.workspaceType ?? 'personal';
    const jobId = c.req.param('id');
    const { rows: [meta] } = await db.query<{ project_id: string; amr_workspace_member_id: string }>(
      `SELECT r.project_id, j.amr_workspace_member_id
       FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id)
       WHERE j.workspace_id = $1 AND j.job_id = $2`,
      [actor.workspaceId, jobId],
    );
    if (!meta) return c.notFound();
    if (meta.project_id === 'adapt-studio') {
      if (wsType === 'team' && meta.amr_workspace_member_id !== actor.memberId) return c.notFound();
    } else {
      const access = await checkTvProjectAccess(db, actor, meta.project_id);
      if (access === 'hidden') return c.notFound();
      if (access !== 'writable') return c.json({ error: 'forbidden' }, 403);
    }
    const job = await cancel(db, bus(), actor.workspaceId, jobId);
    return job ? c.json(jobResponse(job)) : c.notFound();
  });
  app.get('/jobs/:id', async c => {
    const actor = c.get('actor');
    const ws = actor.workspaceId;
    const wsType = actor.workspaceType ?? 'personal';
    const { rows: [job] } = await db.query<JobView & { memberId?: string }>(
      jobDiagnosticView + ` AND j.job_id=$2
      AND (
        (r.project_id = 'adapt-studio' AND ($3::text <> 'team' OR j.amr_workspace_member_id = $4))
        OR EXISTS (
          SELECT 1 FROM tv_projects p
          WHERE p.workspace_id = r.workspace_id AND p.project_id = r.project_id
            AND p.project_id <> 'adapt-studio'
            AND ${tvProjectReadableSql('p.', '$3', '$4')}
        )
      )`,
      [ws, c.req.param('id'), wsType, actor.memberId],
    );
    if (!job) return c.notFound();
    c.header('Cache-Control', 'private, no-store');
    await recover(ws, job);
    if (job.status === 'failed' && job.projectId === 'adapt-studio' && job.nodeId.startsWith('adapt_')) {
      const persisted = adaptErrorCode(job.errorCode);
      const code = persisted ?? adaptErrorCode(await tryHint(() => bus().client.get(adaptErrorKey(ws, job.id))));
      return c.json(jobResponse({ ...job, errorCode: code }));
    }
    return c.json(jobResponse(job));
  });
  return app.get('/:id', async c => {
    const actor = c.get('actor');
    const wsType = actor.workspaceType ?? 'personal';
    const { rows } = await db.query<{
      job_id: string;
      run_id: string;
      status: string;
      project_id?: string;
      node_id?: string;
      heartbeat_at?: Date | string | null;
      created_at?: Date | string | null;
    }>(
      `SELECT j.job_id, j.run_id, j.status, r.project_id, j.node_id, j.heartbeat_at, r.created_at
       FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id)
       WHERE j.workspace_id = $1 AND j.job_id = $2
         AND (
           (r.project_id = 'adapt-studio' AND ($3::text <> 'team' OR j.amr_workspace_member_id = $4))
           OR EXISTS (
             SELECT 1 FROM tv_projects p
             WHERE p.workspace_id = r.workspace_id AND p.project_id = r.project_id
               AND p.project_id <> 'adapt-studio'
               AND ${tvProjectReadableSql('p.', '$3', '$4')}
           )
         )`,
      [actor.workspaceId, c.req.param('id'), wsType, actor.memberId],
    );
    const row = rows[0];
    if (!row) return c.notFound();
    if (row.project_id === 'adapt-studio' && row.node_id?.startsWith('adapt_')) {
      const updated = await recoverJob(db, actor.workspaceId, row.job_id, {
        status: row.status, heartbeat_at: row.heartbeat_at, created_at: row.created_at,
      }, options.recovery ?? {
        publish: async () => {
          if (connection) await publishJobSnapshots(db, connection.client, actor.workspaceId, [row.job_id]);
        },
      });
      if (updated) row.status = updated.status;
    }
    return c.json({ job_id: row.job_id, run_id: row.run_id, status: row.status });
  });
}
