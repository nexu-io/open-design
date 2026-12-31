import { exportDownloadResponse } from '../../services/export-download.ts';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import {
  encoderJobOptions,
  parseEncoderOptions,
  type EncoderOptionsBody,
} from '@hyperframes/studio-server/encoder-options';
import { CloudError } from '../../contracts/errors.ts';
import type { JobProgressEvent, RenderWorkerHealth } from '../../contracts/events.ts';
import type { JobState } from '../../contracts/jobs.ts';
import { trackingWorks } from '../../db/schema/tracking-v2.ts';
import type { V2ExportFormat } from '../../../tracking/v2/enums.ts';
import { asInsert, asUpdate } from '../../db/helpers.ts';
import { jobs } from '../../db/schema/jobs.ts';
import { cancelChannel, jobChannel } from '../../infra/redis.ts';
import { assertTenantScopedKey } from '../../infra/storage.ts';
import { isUuid } from '../../../shared/project-validation.ts';
import { renderFilenameStem } from '../../../shared/render-name.ts';
import {
  getAuthContext,
  type DisklessStudioDeps,
  type StudioVariables,
} from '../context.ts';
import {
  PRESIGNED_REDIRECT_HEADERS,
  buildContentDisposition,
  formatVersionFromSha256,
  getMimeType,
} from '../etag.ts';
import { assertValidUuid, loadProjectOrThrow } from '../../services/project-files-service.ts';
import { projectVersionFiles } from '../../db/schema/project-files.ts';
import { exportCompositionPath, validateGifOptions } from '../../services/export-options.ts';
import { checkExportCooldown } from '../../services/export-cooldown.ts';
import { loadExportArchives, type ExportArchiveStatus } from '../../services/export-archive.ts';
import {
  isJobInputSynthetic,
  mergeCancelReasonIntoResultJson,
  motionExportCancelOutcome,
  normalizeMotionExportCancelReason,
  normalizeStabilitySurface,
  recordMotionExportOutcome,
  resolvePersistedCancelReason,
} from '../../observability/metrics.ts';

type RenderFormat = 'mp4' | 'mov' | 'webm' | 'gif';

const ACTIVE_JOB_STATES: readonly JobState[] = ['queued', 'running', 'cancelling'];
const RENDER_WORKER_HEALTH_WINDOW_MS = 60_000;
const STALE_ORPHAN_RENDER_MS = 60_000;
const DEFAULT_RENDER_PROGRESS_KEEPALIVE_MS = 20_000;

function mapJobStateToStudioStatus(state: JobState): string {
  switch (state) {
    case 'queued':
    case 'running':
      return 'rendering';
    case 'cancelling':
      return 'cancelling';
    case 'completed':
      return 'complete';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
  }
}

function isTerminalState(state: string): boolean {
  return state === 'completed' || state === 'failed' || state === 'cancelled';
}

async function readAliveRenderWorkers(
  deps: DisklessStudioDeps,
): Promise<RenderWorkerHealth[] | null> {
  if (!deps.eventBus) return null;
  try {
    return await deps.eventBus.getRenderWorkersHealth(RENDER_WORKER_HEALTH_WINDOW_MS);
  } catch {
    return null;
  }
}

function resolveRenderWorkerActive(
  row: Pick<typeof jobs.$inferSelect, 'state' | 'workerId'>,
  aliveWorkers: readonly RenderWorkerHealth[] | null,
): boolean | undefined {
  if (isTerminalState(row.state)) return false;
  // Queued exports have not been claimed by a specific worker yet; keep them in
  // their pending/waiting state instead of downgrading to `unknown` while they
  // wait for a render worker.
  if (row.state === 'queued') return undefined;
  if (aliveWorkers === null) return undefined;
  if (row.workerId) {
    return aliveWorkers.some((worker) => worker.workerId === row.workerId);
  }
  return aliveWorkers.length > 0;
}

function readResultSizeBytes(result: Record<string, unknown>): number | undefined {
  const candidate = result.bytes ?? result.sizeBytes;
  return typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0
    ? candidate
    : undefined;
}

function readResultFilename(
  result: Record<string, unknown>,
  input: Record<string, unknown>,
  jobId: string,
): string {
  return (
    (typeof result.outputName === 'string' && result.outputName) ||
    (typeof result.filename === 'string' && result.filename) ||
    (typeof input.outputName === 'string' && input.outputName) ||
    `render-${jobId.slice(0, 8)}.mp4`
  );
}

function formatRenderAttempt(
  row: typeof jobs.$inferSelect,
  aliveWorkers: readonly RenderWorkerHealth[] | null = null,
  archives?: ReadonlyMap<string, ExportArchiveStatus>,
): Record<string, unknown> {
  const archive = archives?.get(row.id);
  const input = (row.inputPayload ?? {}) as Record<string, unknown>;
  const result = (row.resultJson ?? {}) as Record<string, unknown>;
  const filename = readResultFilename(result, input, row.id);
  const sizeBytes = readResultSizeBytes(result);
  const workerActive = resolveRenderWorkerActive(row, aliveWorkers);
  const status = !isTerminalState(row.state) && workerActive === false
    ? 'unknown'
    : mapJobStateToStudioStatus(row.state);

  const durationMs =
    row.startedAt && row.terminalAt
      ? Math.max(0, row.terminalAt.getTime() - row.startedAt.getTime())
      : undefined;

  return {
    id: row.id,
    jobId: row.id,
    nativeJobId: row.id,
    requestId: row.requestId ?? undefined,
    filename,
    status,
    state: row.state,
    ...(workerActive !== undefined ? { workerActive } : {}),
    progress: Number(row.progress ?? 0),
    stage: row.stage ?? undefined,
    createdAt: row.createdAt.getTime(),
    ...(durationMs !== undefined ? { durationMs } : {}),
    fileAvailable: row.state === 'completed' && typeof result.s3Key === 'string' && result.s3Key.length > 0,
    ...(row.errorMessage ? { error: row.errorMessage } : {}),
    ...(input.settings ? { settings: input.settings } : {}),
    ...(sizeBytes !== undefined ? { bytes: sizeBytes, sizeBytes } : {}),
    ...(typeof result.sha256 === 'string' ? { sha256: result.sha256 } : {}),
    // Completed cloud exports always carry `archive`; null means the video was never saved to the library.
    ...(row.state === 'completed' && archives ? { archive: archive ?? null } : {}),
  };
}

function parseFormat(raw: unknown): RenderFormat {
  if (raw === 'mov' || raw === 'webm' || raw === 'gif') return raw;
  return 'mp4';
}

function resolveRenderArtifactMeta(
  workspaceId: string,
  row: typeof jobs.$inferSelect,
): { s3Key: string; filename: string; contentType: string; sizeBytes: number; sha256?: string } | null {
  if (row.state !== 'completed' || !row.resultJson) return null;
  const result = row.resultJson as Record<string, unknown>;
  const rawKey = typeof result.s3Key === 'string' ? result.s3Key : null;
  if (!rawKey) return null;
  const s3Key = assertTenantScopedKey(workspaceId, rawKey);
  const input = (row.inputPayload ?? {}) as Record<string, unknown>;
  const filename = readResultFilename(result, input, row.id);
  const contentType =
    (typeof result.mimeType === 'string' && result.mimeType) ||
    (typeof result.contentType === 'string' && result.contentType) ||
    getMimeType(filename);
  const sizeBytes = readResultSizeBytes(result) ?? 0;
  const sha256 = typeof result.sha256 === 'string' ? result.sha256 : undefined;
  return { s3Key, filename, contentType, sizeBytes, sha256 };
}

export function createStudioRenderRoutes(deps: DisklessStudioDeps): Hono<{ Variables: StudioVariables }> {
  const app = new Hono<{ Variables: StudioVariables }>();
  const surface = normalizeStabilitySurface(deps.surface);

  // POST /api/projects/:id/render — Create export job in PG & enqueue to render-export queue.
  app.post('/api/projects/:id/render', async (c) => {
    const auth = await getAuthContext(c, deps, { scope: 'exports:write', minRole: 'editor' });
    const synthetic = deps.isSynthetic?.(c) === true;
    const projectId = c.req.param('id');
    const body = ((await c.req.json().catch(() => ({}))) ?? {}) as EncoderOptionsBody & Record<string, unknown> & {
      format?: string;
      quality?: string;
      fps?: number;
      compositionPath?: string;
      composition?: string;
      variables?: unknown;
      requestId?: string;
      telemetryOptOut?: boolean;
    };

    const requestedComposition =
      typeof body.compositionPath === 'string' && body.compositionPath.trim()
        ? body.compositionPath.trim()
        : typeof body.composition === 'string' && body.composition.trim()
          ? body.composition.trim()
          : undefined;

    const variables =
      body.variables && typeof body.variables === 'object' && !Array.isArray(body.variables)
        ? (body.variables as Record<string, unknown>)
        : undefined;

    const format = parseFormat(body.format);
    validateGifOptions(format, body);
    const parsedEncoder = parseEncoderOptions(body, format);
    if (parsedEncoder.ok === false) {
      return c.json({ error: parsedEncoder.error }, 400);
    }

    const requestId =
      typeof body.requestId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(body.requestId)
        ? body.requestId
        : undefined;

    const project = await loadProjectOrThrow(deps.db, auth.workspaceId, projectId, { allowTrashed: false, auth: auth });
    if (!project.currentVersionId) {
      throw new CloudError('INVALID_ARGUMENT', 'Project does not have a committed version to render.', {
        status: 400,
        applied: false,
      });
    }

    // A retry of the same requestId answers with the original task instead of creating another.
    const replayExisting = async (key: string) => {
      const existing = await deps.db
        .select()
        .from(jobs)
        .where(
          and(
            eq(jobs.workspaceId, auth.workspaceId),
            eq(jobs.kind, 'export_render'),
            eq(jobs.idempotencyKey, key),
          ),
        );
      if (!existing[0]) return null;
      const aliveWorkers =
        existing[0].state === 'running' || existing[0].state === 'cancelling'
          ? await readAliveRenderWorkers(deps)
          : null;
      return c.json({
        ...formatRenderAttempt(existing[0], aliveWorkers),
        replayed: true,
      });
    };
    if (requestId) {
      const replayed = await replayExisting(requestId);
      if (replayed) return replayed;
    }

    const compositionPath = format === 'gif' ? exportCompositionPath(format, requestedComposition) : requestedComposition;
    if (format === 'gif') {
      const [entry] = await deps.db.select({ sizeBytes: projectVersionFiles.sizeBytes })
        .from(projectVersionFiles)
        .where(and(
          eq(projectVersionFiles.workspaceId, auth.workspaceId),
          eq(projectVersionFiles.projectId, project.id),
          eq(projectVersionFiles.versionId, project.currentVersionId),
          eq(projectVersionFiles.path, compositionPath ?? 'index.html'),
        ))
        .limit(1);
      if (!entry?.sizeBytes) {
        throw new CloudError('INVALID_PATH', 'GIF composition is missing or empty.', { applied: false });
      }
    }

    // Each explicit export is its own task, so active exports never refuse a new one (OPEND-6731).
    // Submission still reconciles this project's exports whose render worker is gone.
    const activeRows = await deps.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.workspaceId, auth.workspaceId),
          eq(jobs.projectId, project.id),
          eq(jobs.kind, 'export_render'),
          inArray(jobs.state, [...ACTIVE_JOB_STATES]),
        ),
      );
    if (activeRows.length > 0) {
      const aliveWorkers = await readAliveRenderWorkers(deps);
      const nowMs = Date.now();
      for (const activeRow of activeRows) {
        const orphanedWorker =
          (activeRow.state === 'running' || activeRow.state === 'cancelling') &&
          resolveRenderWorkerActive(activeRow, aliveWorkers) === false &&
          nowMs - activeRow.updatedAt.getTime() >= STALE_ORPHAN_RENDER_MS;
        if (!orphanedWorker) continue;
        const terminalAt = new Date();
        const nextTerminalState: JobState = activeRow.state === 'cancelling' ? 'cancelled' : 'failed';
        const errorCode = nextTerminalState === 'failed' ? 'EXPORT_WORKER_LOST' : undefined;
        const errorMessage =
          nextTerminalState === 'failed'
            ? 'Render worker disconnected before finishing the export.'
            : undefined;
        const reconciled = await deps.db
          .update(jobs)
          .set(
            asUpdate(jobs, {
              state: nextTerminalState,
              stage: nextTerminalState,
              ...(nextTerminalState === 'failed'
                ? {
                    errorCode,
                    errorMessage,
                  }
                : {}),
              terminalAt,
              updatedAt: terminalAt,
            }),
          )
          .where(
            and(
              eq(jobs.workspaceId, auth.workspaceId),
              eq(jobs.id, activeRow.id),
              inArray(jobs.state, ['running', 'cancelling']),
            ),
          )
          .returning({ id: jobs.id });
        if (reconciled.length > 0) {
          const outcome =
            nextTerminalState === 'cancelled'
              ? motionExportCancelOutcome(resolvePersistedCancelReason(activeRow.resultJson, 'user_cancelled'))
              : 'failed';
          recordMotionExportOutcome({
            outcome,
            surface,
            synthetic: isJobInputSynthetic(activeRow.inputPayload),
          });
        }
        if (reconciled.length > 0 && deps.eventBus) {
          void deps.eventBus
            .publish(jobChannel(activeRow.id), {
              jobId: activeRow.id,
              workspaceId: auth.workspaceId,
              projectId: activeRow.projectId ?? project.id,
              kind: 'export_render',
              state: nextTerminalState,
              stage: nextTerminalState,
              progress: nextTerminalState === 'cancelled' ? 0 : Number(activeRow.progress ?? 0),
              ...(errorCode ? { errorCode } : {}),
              ...(errorMessage ? { errorMessage } : {}),
              ts: terminalAt.getTime(),
            } satisfies JobProgressEvent)
            .catch(() => {});
        }
      }
    }

    const actorUserId = auth.appUserId ?? auth.userId;
    await checkExportCooldown(deps.db, {
      workspaceId: auth.workspaceId, projectId: project.id, versionId: project.currentVersionId,
      revision: project.revision.trim(), format, userId: actorUserId,
    });

    const telemetryOptOut = body.telemetryOptOut === true;
    let workId: string | null = null;
    if (!telemetryOptOut && deps.workRounds) {
      const latest = await deps.workRounds.latestGenerated(auth, project.id).catch(() => null);
      workId = latest?.id ?? null;
    }

    const jobId = randomUUID();
    const now = new Date();
    const deadlineAt = new Date(now.getTime() + 30 * 60_000);
    const stem = renderFilenameStem(project.title);
    const filename = `${stem}-${jobId.slice(0, 6)}.${format}`;
    const settings: Record<string, unknown> = {
      format,
      ...(typeof body.quality === 'string' ? { quality: body.quality } : {}),
      ...((format === 'gif' && body.fps !== undefined) || (typeof body.fps === 'number' && Number.isFinite(body.fps)) ? { fps: body.fps } : {}),
      ...encoderJobOptions(parsedEncoder.options),
      ...(parsedEncoder.options.gifLoop !== undefined ? { gifLoop: parsedEncoder.options.gifLoop } : {}),
      ...(variables ? { variables } : {}),
    };

    let priorExports: Array<{ id: string }> = [];
    try {
      priorExports = await deps.db
        .select({ id: jobs.id })
        .from(jobs)
        .where(and(eq(jobs.workspaceId, auth.workspaceId), eq(jobs.projectId, project.id), eq(jobs.kind, 'export_render')));
    } catch {
      priorExports = [];
    }
    const attemptNo = priorExports.length + 1;
    let hasManualEdit = false;
    try {
      const [workMeta] = await deps.db
        .select({ hasManualEdit: trackingWorks.hasManualEdit })
        .from(trackingWorks)
        .where(eq(trackingWorks.workId, project.id))
        .limit(1);
      hasManualEdit = Boolean(workMeta?.hasManualEdit);
    } catch {
      hasManualEdit = false;
    }
    const traceId = requestId ?? jobId;

    try {
      await deps.db.insert(jobs).values(
        asInsert(jobs, {
          id: jobId,
          workspaceId: auth.workspaceId,
          projectId: project.id,
          kind: 'export_render',
          state: 'queued',
          stage: 'queued',
          progress: 0,
          versionId: project.currentVersionId,
          revision: project.revision.trim(),
          workId,
          requestId: requestId ?? null,
          idempotencyKey: requestId ?? null,
          inputPayload: {
            outputName: filename,
            format,
            compositionPath: compositionPath ?? 'index.html',
            userId: actorUserId,
            accountId: actorUserId,
            ...(auth.externalWorkspaceId ? { externalWorkspaceId: auth.externalWorkspaceId } : {}),
            workspaceType: auth.workspaceType ?? 'personal',
            attemptNo,
            hasManualEdit,
            ...(project.sessionId ? { chatId: project.sessionId } : {}),
            caller: 'user',
            studio: 'motion',
            workType: 'motion',
            traceId,
            ...(telemetryOptOut ? { telemetryOptOut: true } : {}),
            ...(synthetic ? { isSynthetic: true } : {}),
            exportRoute: 'studio',
            ...(variables ? { variables } : {}),
            settings,
          },
          deadlineAt,
          createdAt: now,
          updatedAt: now,
        }),
      );
    } catch (error) {
      // A concurrent retry of the same requestId lost the insert race (`23505` on
      // uq_jobs_workspace_idempotency), whether thrown by `pg` or wrapped as `error.cause` by Drizzle.
      const errObj = error as { code?: string; cause?: { code?: string } } | null;
      const pgCode = errObj?.code ?? errObj?.cause?.code;
      if (pgCode === '23505' && requestId) {
        const replayed = await replayExisting(requestId);
        if (replayed) return replayed;
      }
      throw error;
    }

    if (deps.queues) {
      try {
        await deps.queues.enqueueRenderExport('export_render', {
          jobId,
          workspaceId: auth.workspaceId,
          projectId: project.id,
          versionId: project.currentVersionId,
          revision: project.revision.trim(),
          compositionPath,
          outputName: filename,
          format,
          phase1: true,
          userId: actorUserId,
          ...(auth.externalWorkspaceId ? { externalWorkspaceId: auth.externalWorkspaceId } : {}),
          workspaceType: auth.workspaceType ?? 'personal',
          attemptNo,
          hasManualEdit,
          ...(project.sessionId ? { chatId: project.sessionId } : {}),
          caller: 'user',
          traceId,
          ...(workId ? { workId } : {}),
          ...(telemetryOptOut ? { telemetryOptOut: true } : {}),
          ...(synthetic ? { isSynthetic: true } : {}),
          exportRoute: 'studio',
          settings,
        });
      } catch (err) {
        const failNow = new Date();
        const failedRows = await deps.db
          .update(jobs)
          .set(
            asUpdate(jobs, {
              state: 'failed',
              stage: 'enqueue',
              errorCode: 'QUEUE_ENQUEUE_FAILED',
              errorMessage: err instanceof Error ? err.message : 'Failed to enqueue export render job',
              terminalAt: failNow,
              updatedAt: failNow,
            }),
          )
          .where(and(eq(jobs.workspaceId, auth.workspaceId), eq(jobs.id, jobId), eq(jobs.state, 'queued')))
          .returning({ id: jobs.id });
        if (!Array.isArray(failedRows) || failedRows.length > 0) {
          recordMotionExportOutcome({ outcome: 'failed', surface, synthetic });
        }
        const v2Format: V2ExportFormat = format === 'webm' || format === 'gif' ? format : 'mp4';
        deps.cloudTracking?.trackExportFinished(
          {
            accountId: actorUserId,
            workspaceId: auth.externalWorkspaceId ?? null,
            workspaceType: auth.workspaceType ?? 'personal',
            email: auth.email ?? null,
            studio: 'motion',
            workType: 'motion',
            surface: 'cloud_web',
            traceId,
            ...(synthetic ? { isSynthetic: true } : {}),
          },
          {
            export_id: jobId,
            attempt_no: attemptNo,
            work_id: project.id,
            format: v2Format,
            has_manual_edit: hasManualEdit,
            ...(project.sessionId ? { chat_id: project.sessionId } : {}),
            caller: 'user',
            outcome: 'failure',
            failure_stage: 'validation',
            failure_code: 'internal_error',
            failure_category: 'infra',
            duration_ms: 0,
          },
        );
        throw err;
      }
    }

    return c.json({
      id: jobId,
      jobId,
      nativeJobId: jobId,
      filename,
      createdAt: now.getTime(),
      status: 'rendering',
      state: 'queued',
      progress: 0,
      stage: 'queued',
      settings,
    });
  });

  // GET /api/projects/:id/renders — List non-deleted export render attempts for a project.
  app.get('/api/projects/:id/renders', async (c) => {
    const auth = await getAuthContext(c, deps, { scope: 'projects:read' });
    const projectId = c.req.param('id');
    await loadProjectOrThrow(deps.db, auth.workspaceId, projectId, { allowTrashed: true, auth: auth });

    const rows = await deps.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.workspaceId, auth.workspaceId),
          eq(jobs.projectId, projectId),
          eq(jobs.kind, 'export_render'),
          isNull(jobs.deletedAt),
        ),
      )
      .orderBy(desc(jobs.createdAt))
      .limit(100);

    const aliveWorkers = rows.some((row) => row.state === 'running' || row.state === 'cancelling')
      ? await readAliveRenderWorkers(deps)
      : null;

    const archives = await loadExportArchives(
      deps.db,
      auth.workspaceId,
      rows.filter((row) => row.state === 'completed').map((row) => row.id),
    );
    return c.json({ renders: rows.map((row) => formatRenderAttempt(row, aliveWorkers, archives)) });
  });

  // GET /api/render/:jobId/progress — SSE progress stream backed by PG replay + Redis `om:job:{jobId}`.
  app.get('/api/render/:jobId/progress', async (c) => {
    const auth = await getAuthContext(c, deps, { scope: 'projects:read' });
    const jobId = c.req.param('jobId');
    if (!isUuid(jobId)) return c.notFound();

    const rows = await deps.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.workspaceId, auth.workspaceId),
          eq(jobs.id, jobId),
          isNull(jobs.deletedAt),
        ),
      );
    const job = rows[0];
    if (!job) return c.notFound();

    const aliveWorkers =
      job.state === 'running' || job.state === 'cancelling'
        ? await readAliveRenderWorkers(deps)
        : null;
    const initialWorkerActive = resolveRenderWorkerActive(job, aliveWorkers);

    const initialArchives =
      job.state === 'completed'
        ? await loadExportArchives(deps.db, auth.workspaceId, [job.id])
        : undefined;

    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: 'progress',
        data: JSON.stringify(formatRenderAttempt(job, aliveWorkers, initialArchives)),
      });

      if (isTerminalState(job.state) || !deps.eventBus || initialWorkerActive === false) {
        return;
      }

      let done = false;
      let resolveDone: (() => void) | null = null;
      const donePromise = new Promise<void>((resolve) => {
        resolveDone = resolve;
      });
      const finishStream = () => {
        done = true;
        resolveDone?.();
      };

      const initialInput = (job.inputPayload ?? {}) as Record<string, unknown>;
      const keepaliveMs =
        typeof deps.renderProgressKeepaliveMs === 'number' &&
        Number.isFinite(deps.renderProgressKeepaliveMs) &&
        deps.renderProgressKeepaliveMs > 0
          ? deps.renderProgressKeepaliveMs
          : DEFAULT_RENDER_PROGRESS_KEEPALIVE_MS;

      const unsubscribe = await deps.eventBus.subscribe(jobChannel(jobId), (payload) => {
        if (done || stream.aborted) return;
        const evt = payload as Partial<JobProgressEvent>;
        if (evt.workspaceId && evt.workspaceId !== auth.workspaceId) return;
        const result = (evt.resultJson ?? {}) as Record<string, unknown>;
        const filename = readResultFilename(result, initialInput, jobId);
        const sizeBytes = readResultSizeBytes(result);
        const durationMs =
          typeof result.durationMs === 'number' && Number.isFinite(result.durationMs) && result.durationMs >= 0
            ? result.durationMs
            : undefined;
        const mapped = {
          id: jobId,
          jobId,
          filename,
          status: evt.state ? mapJobStateToStudioStatus(evt.state) : 'rendering',
          state: evt.state ?? 'running',
          workerActive: evt.state ? !isTerminalState(evt.state) : true,
          progress: typeof evt.progress === 'number' ? evt.progress : 0,
          stage: evt.stage,
          error: evt.errorMessage,
          fileAvailable: evt.state === 'completed',
          ...(sizeBytes !== undefined ? { bytes: sizeBytes, sizeBytes } : {}),
          ...(durationMs !== undefined ? { durationMs } : {}),
          ...(typeof result.sha256 === 'string' ? { sha256: result.sha256 } : {}),
          ...(evt.state === 'completed' && 'archive' in result ? { archive: result.archive ?? null } : {}),
        };
        const writePromise = stream.writeSSE({ event: 'progress', data: JSON.stringify(mapped) }).catch(() => {});
        if (evt.state && isTerminalState(evt.state)) {
          done = true;
          void writePromise.finally(() => {
            resolveDone?.();
          });
        }
      });

      const recheckJobLiveness = async (): Promise<boolean> => {
        if (done || stream.aborted) return true;
        const latestRows = await deps.db
          .select()
          .from(jobs)
          .where(
            and(
              eq(jobs.workspaceId, auth.workspaceId),
              eq(jobs.id, jobId),
              isNull(jobs.deletedAt),
            ),
          );
        if (done || stream.aborted) return true;
        const latestJob = latestRows[0];
        if (!latestJob) {
          await stream.writeSSE({
            event: 'progress',
            data: JSON.stringify({
              ...formatRenderAttempt(job, []),
              status: 'unknown',
              workerActive: false,
            }),
          });
          finishStream();
          return true;
        }
        if (isTerminalState(latestJob.state)) {
          const latestArchives =
            latestJob.state === 'completed'
              ? await loadExportArchives(deps.db, auth.workspaceId, [latestJob.id])
              : undefined;
          await stream.writeSSE({
            event: 'progress',
            data: JSON.stringify(formatRenderAttempt(latestJob, null, latestArchives)),
          });
          finishStream();
          return true;
        }
        if (latestJob.state === 'queued') {
          return false;
        }
        const latestAliveWorkers = await readAliveRenderWorkers(deps);
        if (done || stream.aborted) return true;
        if (resolveRenderWorkerActive(latestJob, latestAliveWorkers) === false) {
          await stream.writeSSE({
            event: 'progress',
            data: JSON.stringify(formatRenderAttempt(latestJob, latestAliveWorkers)),
          });
          finishStream();
          return true;
        }
        return false;
      };

      stream.onAbort(() => {
        finishStream();
      });

      let keepalive: ReturnType<typeof setInterval> | undefined;
      let checkingLiveness = false;
      try {
        // Re-check PG + worker liveness right after subscribing so a terminal transition or
        // worker loss during subscribe never leaves SSE hanging.
        if (!(await recheckJobLiveness()) && !done && !stream.aborted) {
          keepalive = setInterval(() => {
            if (done || stream.aborted || checkingLiveness) return;
            checkingLiveness = true;
            void (async () => {
              try {
                const closed = await recheckJobLiveness();
                if (!closed && !done && !stream.aborted) {
                  await stream.write(': keepalive\n\n');
                }
              } catch {
                // Transient keepalive/liveness check error; retry on the next interval tick.
              } finally {
                checkingLiveness = false;
              }
            })();
          }, keepaliveMs);
          await donePromise;
        }
      } finally {
        if (keepalive) clearInterval(keepalive);
        await unsubscribe().catch(() => {});
      }
    });
  });

  // POST /api/render/:jobId/cancel — Request cooperative render cancellation via PG + Redis.
  app.post('/api/render/:jobId/cancel', async (c) => {
    const auth = await getAuthContext(c, deps, { scope: 'exports:write', minRole: 'editor' });
    const jobId = c.req.param('jobId');
    assertValidUuid(jobId, 'jobId');
    const cancelContentType = c.req.header('content-type') ?? '';
    const cancelBody = cancelContentType.includes('application/json') && c.req.header('content-length') !== '0'
      ? (((await c.req.json().catch(() => {
          // fail-open: optional cancel body stays backward-compatible with empty or non-JSON cancel requests
          return {};
        })) ?? {}) as Record<string, unknown>)
      : {};
    const cancelReason = normalizeMotionExportCancelReason(cancelBody.cancel_reason ?? cancelBody.cancelReason);

    const rows = await deps.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.workspaceId, auth.workspaceId),
          eq(jobs.id, jobId),
          eq(jobs.kind, 'export_render'),
          isNull(jobs.deletedAt),
        ),
      );
    const job = rows[0];
    if (!job) return c.notFound();

    const synthetic = deps.isSynthetic?.(c) === true || isJobInputSynthetic(job.inputPayload);
    const aliveWorkers =
      job.state === 'running' || job.state === 'cancelling'
        ? await readAliveRenderWorkers(deps)
        : null;
    const workerActive = resolveRenderWorkerActive(job, aliveWorkers);

    let nextState: JobState = job.state;
    let finalizedCancelled = false;
    const now = new Date();
    if (job.state === 'queued') {
      const updated = await deps.db
        .update(jobs)
        .set(
          asUpdate(jobs, {
            state: 'cancelled',
            stage: 'cancelled',
            resultJson: mergeCancelReasonIntoResultJson(job.resultJson, cancelReason),
            terminalAt: now,
            updatedAt: now,
          }),
        )
        .where(and(eq(jobs.workspaceId, auth.workspaceId), eq(jobs.id, jobId), eq(jobs.state, 'queued')))
        .returning({ id: jobs.id });
      if (updated.length > 0) {
        nextState = 'cancelled';
        finalizedCancelled = true;
        recordMotionExportOutcome({
          outcome: motionExportCancelOutcome(cancelReason),
          surface,
          synthetic,
        });
      } else {
        // Concurrent worker claim or duplicate cancel won the queued CAS; avoid double-counting.
        const latestRows = await deps.db
          .select()
          .from(jobs)
          .where(
            and(
              eq(jobs.workspaceId, auth.workspaceId),
              eq(jobs.id, jobId),
              eq(jobs.kind, 'export_render'),
              isNull(jobs.deletedAt),
            ),
          );
        const latest = latestRows[0];
        if (latest?.state === 'running') {
          const moved = await deps.db
            .update(jobs)
            .set(
              asUpdate(jobs, {
                state: 'cancelling',
                resultJson: mergeCancelReasonIntoResultJson(latest.resultJson, cancelReason),
                updatedAt: now,
              }),
            )
            .where(and(eq(jobs.workspaceId, auth.workspaceId), eq(jobs.id, jobId), eq(jobs.state, 'running')))
            .returning({ id: jobs.id });
          nextState = moved.length > 0 ? 'cancelling' : latest.state;
        } else if (latest) {
          nextState = latest.state;
        }
      }
    } else if ((job.state === 'running' || job.state === 'cancelling') && workerActive === false) {
      // No live worker holds this render job; finalize cancellation immediately so re-export is unblocked.
      const resolvedReason =
        job.state === 'cancelling'
          ? resolvePersistedCancelReason(job.resultJson, cancelReason)
          : cancelReason;
      const updated = await deps.db
        .update(jobs)
        .set(
          asUpdate(jobs, {
            state: 'cancelled',
            stage: 'cancelled',
            resultJson: mergeCancelReasonIntoResultJson(job.resultJson, resolvedReason),
            terminalAt: now,
            updatedAt: now,
          }),
        )
        .where(
          and(
            eq(jobs.workspaceId, auth.workspaceId),
            eq(jobs.id, jobId),
            inArray(jobs.state, ['running', 'cancelling']),
          ),
        )
        .returning({ id: jobs.id });
      if (updated.length > 0) {
        nextState = 'cancelled';
        finalizedCancelled = true;
        recordMotionExportOutcome({
          outcome: motionExportCancelOutcome(resolvedReason),
          surface,
          synthetic,
        });
      } else {
        const latestRows = await deps.db
          .select()
          .from(jobs)
          .where(
            and(
              eq(jobs.workspaceId, auth.workspaceId),
              eq(jobs.id, jobId),
              eq(jobs.kind, 'export_render'),
              isNull(jobs.deletedAt),
            ),
          );
        if (latestRows[0]) nextState = latestRows[0].state;
      }
    } else if (job.state === 'running') {
      const updated = await deps.db
        .update(jobs)
        .set(
          asUpdate(jobs, {
            state: 'cancelling',
            resultJson: mergeCancelReasonIntoResultJson(job.resultJson, cancelReason),
            updatedAt: now,
          }),
        )
        .where(and(eq(jobs.workspaceId, auth.workspaceId), eq(jobs.id, jobId), eq(jobs.state, 'running')))
        .returning({ id: jobs.id });
      if (updated.length > 0) {
        nextState = 'cancelling';
      } else {
        const latestRows = await deps.db
          .select()
          .from(jobs)
          .where(
            and(
              eq(jobs.workspaceId, auth.workspaceId),
              eq(jobs.id, jobId),
              eq(jobs.kind, 'export_render'),
              isNull(jobs.deletedAt),
            ),
          );
        if (latestRows[0]) nextState = latestRows[0].state;
      }
    }

    if (deps.eventBus && (finalizedCancelled || nextState === 'cancelling')) {
      void deps.eventBus
        .publish(cancelChannel(jobId), {
          jobId,
          workspaceId: auth.workspaceId,
          requestedAt: Date.now(),
          cancelReason,
        })
        .catch(() => {});
      if (finalizedCancelled) {
        void deps.eventBus
          .publish(jobChannel(jobId), {
            jobId,
            workspaceId: auth.workspaceId,
            projectId: job.projectId ?? undefined,
            kind: 'export_render',
            state: 'cancelled',
            stage: 'cancelled',
            progress: 0,
            ts: Date.now(),
          } satisfies JobProgressEvent)
          .catch(() => {});
      }
    }

    return c.json({
      jobId,
      status: mapJobStateToStudioStatus(nextState),
      state: nextState,
      workerActive: isTerminalState(nextState) ? false : workerActive,
    });
  });

  // DELETE /api/render/:jobId — Soft-delete a confirmed terminal render attempt.
  app.delete('/api/render/:jobId', async (c) => {
    const auth = await getAuthContext(c, deps, { scope: 'exports:write', minRole: 'editor' });
    const jobId = c.req.param('jobId');
    assertValidUuid(jobId, 'jobId');

    const rows = await deps.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.workspaceId, auth.workspaceId), eq(jobs.id, jobId), isNull(jobs.deletedAt)));
    const job = rows[0];
    if (!job) return c.notFound();

    if (!isTerminalState(job.state)) {
      return c.json({ error: 'Render has no confirmed terminal state' }, 409);
    }

    await deps.db
      .update(jobs)
      .set(asUpdate(jobs, { deletedAt: new Date(), updatedAt: new Date() }))
      .where(and(eq(jobs.workspaceId, auth.workspaceId), eq(jobs.id, jobId)));

    return c.json({ ok: true, deleted: true });
  });

  const download = (request: Request, artifact: NonNullable<ReturnType<typeof resolveRenderArtifactMeta>>) =>
    exportDownloadResponse(request, deps.storage, {
      ...artifact,
      mimeType: artifact.contentType,
      etag: artifact.sha256 ? formatVersionFromSha256(artifact.sha256) : undefined,
    });

  // GET & HEAD /api/render/:jobId/:action{view|download}
  // Hono v4 dispatches HEAD via GET; by default, answer HEAD directly from PG metadata — NEVER 302 to GET-signed S3 URL!
  app.get('/api/render/:jobId/:action{view|download}', async (c) => {
    const auth = await getAuthContext(c, deps, { scope: 'projects:read' });
    const jobId = c.req.param('jobId');
    if (!isUuid(jobId)) return c.req.method === 'HEAD' ? c.body(null, 404) : c.notFound();

    const rows = await deps.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.workspaceId, auth.workspaceId), eq(jobs.id, jobId), isNull(jobs.deletedAt)));
    const job = rows[0];
    if (!job) return c.req.method === 'HEAD' ? c.body(null, 404) : c.notFound();

    const artifact = resolveRenderArtifactMeta(auth.workspaceId, job);
    if (!artifact) return c.req.method === 'HEAD' ? c.body(null, 404) : c.notFound();

    const action = c.req.param('action');

    if (action === 'download' && c.req.query('delivery') === 'stream') return download(c.req.raw, artifact);
    if (c.req.method === 'HEAD') {
      c.header('Content-Type', artifact.contentType);
      c.header('Content-Length', String(artifact.sizeBytes));
      c.header('Accept-Ranges', 'bytes');
      if (artifact.sha256) {
        c.header('ETag', formatVersionFromSha256(artifact.sha256));
      }
      if (action === 'download') {
        c.header('Content-Disposition', buildContentDisposition('attachment', artifact.filename));
      }
      c.header('Cache-Control', PRESIGNED_REDIRECT_HEADERS['Cache-Control']);
      c.header('Vary', PRESIGNED_REDIRECT_HEADERS.Vary);
      return c.body(null, 200);
    }

    const isFrame =
      action === 'view' &&
      artifact.contentType.startsWith('video/') &&
      c.req.query('frame') !== undefined &&
      c.req.query('frame') !== '0' &&
      c.req.query('frame') !== 'false';
    const isRetry = isFrame && /^[1-9]\d*$/.test(c.req.query('retry') ?? '');
    const url = await deps.storage.presignGet(artifact.s3Key, {
      expiresInSec: 300,
      responseContentType: artifact.contentType,
      responseContentDisposition: isFrame
        ? 'inline'
        : buildContentDisposition(
            action === 'download' ? 'attachment' : 'inline',
            artifact.filename,
          ),
      ...(isRetry ? { cacheWindowSec: 0 } : {}),
    });

    return new Response(null, {
      status: 302,
      headers: {
        Location: url,
        ...(artifact.sha256 ? { ETag: formatVersionFromSha256(artifact.sha256) } : {}),
        ...PRESIGNED_REDIRECT_HEADERS,
        ...(isRetry ? { 'Cache-Control': 'no-store' } : {}),
      },
    });
  });

  // HEAD & GET /api/projects/:id/renders/file/:filename — Filename lookup over PG completed renders.
  const lookupRenderByFilename = async (workspaceId: string, projectId: string, filename: string) => {
    if (!isUuid(projectId) || /[\/\\\x00]/.test(filename) || !/\.(mp4|mov|webm|gif)$/i.test(filename)) return null;
    const rows = await deps.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.workspaceId, workspaceId),
          eq(jobs.projectId, projectId),
          eq(jobs.kind, 'export_render'),
          eq(jobs.state, 'completed'),
          isNull(jobs.deletedAt),
        ),
      )
      .orderBy(desc(jobs.createdAt))
      .limit(100);
    for (const row of rows) {
      const artifact = resolveRenderArtifactMeta(workspaceId, row);
      if (artifact && artifact.filename === filename) return artifact;
    }
    return null;
  };

  app.get('/api/projects/:id/renders/file/:filename', async (c) => {
    const auth = await getAuthContext(c, deps, { scope: 'projects:read' });
    const artifact = await lookupRenderByFilename(auth.workspaceId, c.req.param('id'), c.req.param('filename'));
    if (!artifact) return c.req.method === 'HEAD' ? c.body(null, 404) : c.notFound();

    const isDownload = c.req.query('download') === '1' || c.req.query('download') === 'true';

    if (isDownload && c.req.query('delivery') === 'stream') return download(c.req.raw, artifact);
    if (c.req.method === 'HEAD') {
      c.header('Content-Type', artifact.contentType);
      c.header('Content-Length', String(artifact.sizeBytes));
      c.header('Accept-Ranges', 'bytes');
      if (artifact.sha256) c.header('ETag', formatVersionFromSha256(artifact.sha256));
      if (isDownload) {
        c.header('Content-Disposition', buildContentDisposition('attachment', artifact.filename));
      }
      c.header('Cache-Control', PRESIGNED_REDIRECT_HEADERS['Cache-Control']);
      c.header('Vary', PRESIGNED_REDIRECT_HEADERS.Vary);
      return c.body(null, 200);
    }

    const isFrame =
      !isDownload &&
      artifact.contentType.startsWith('video/') &&
      c.req.query('frame') !== undefined &&
      c.req.query('frame') !== '0' &&
      c.req.query('frame') !== 'false';
    const isRetry = isFrame && /^[1-9]\d*$/.test(c.req.query('retry') ?? '');
    const url = await deps.storage.presignGet(artifact.s3Key, {
      expiresInSec: 300,
      responseContentType: artifact.contentType,
      responseContentDisposition: isFrame
        ? 'inline'
        : buildContentDisposition(
            isDownload ? 'attachment' : 'inline',
            artifact.filename,
          ),
      ...(isRetry ? { cacheWindowSec: 0 } : {}),
    });
    return new Response(null, {
      status: 302,
      headers: {
        Location: url,
        ...PRESIGNED_REDIRECT_HEADERS,
        ...(isRetry ? { 'Cache-Control': 'no-store' } : {}),
      },
    });
  });

  return app;
}
