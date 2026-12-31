import { exportDownloadResponse } from './export-download.ts';
import { createHash, randomUUID } from 'node:crypto';
import { buildContentDisposition } from '../studio/etag.ts';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { extractExportVerificationDurationSec, validateExportExpectation, type ExportExpectation } from '../../shared/export-spec.ts';
import {
  STUDIO_MANIFESTS,
  isSha256Hex,
  isUuid,
  validateStableRequestId,
} from '../../shared/project-validation.ts';
import { normalizeClientApp, normalizeWorkspaceType, sanitizeV2EntityId } from '../../tracking/v2/contract.ts';
import { trackingWorks } from '../db/schema/tracking-v2.ts';
import type { V2Caller, V2ClientApp, V2ExportFormat } from '../../tracking/v2/enums.ts';
import { parseStoredJobCallerAttribution } from './media-job-telemetry.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { resolveAuthClientAppRaw, type AuthContext } from '../contracts/auth.ts';
import { CloudError, revisionConflict } from '../contracts/errors.ts';
import type { EventBus, JobCancelEvent, JobProgressEvent, ProjectEvent } from '../contracts/events.ts';
import type { JobState } from '../contracts/jobs.ts';
import type { StoragePort } from '../contracts/storage.ts';
import { exportCompositionPath, validateGifOptions } from './export-options.ts';
import { checkExportCooldown } from './export-cooldown.ts';
import { freezeProjectSnapshot } from './project-snapshot.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { jobs } from '../db/schema/jobs.ts';
import { projectFiles, projectVersionFiles, projectVersions } from '../db/schema/project-files.ts';
import { projects } from '../db/schema/projects.ts';
import type { QueueService } from '../infra/queues.ts';
import { loadExportArchives, requestExportArchive, type ExportArchiveStatus } from './export-archive.ts';
import { cancelChannel, jobChannel, projectChannel, type RedisEventBus } from '../infra/redis.ts';
import { requireExportFile } from './motion-deliverables.ts';
import {
  isJobInputSynthetic,
  mergeCancelReasonIntoResultJson,
  motionExportCancelOutcome,
  normalizeMotionExportCancelReason,
  normalizeStabilitySurface,
  recordMotionExportOutcome,
  resolvePersistedCancelReason,
  type MotionExportCancelReason,
  type StabilitySurface,
} from '../observability/metrics.ts';
import { assertAgentProjectAccess, loadProjectOrThrow } from './project-files-service.ts';
import { gatewayCallContextFromAuth } from './model-gateway.ts';
import type { LibraryQuotaGuard } from './library-quota-ledger.ts';
export type ExportFormat = 'mp4' | 'mov' | 'webm' | 'gif';
const EXPORT_FORMATS: ReadonlySet<string> = new Set(['mp4', 'mov', 'webm', 'gif']);
export const MAX_EXPORT_WAIT_MS = 20_000;
const TERMINAL_JOB_STATES: ReadonlySet<JobState> = new Set(['completed', 'failed', 'cancelled']);
const DEFAULT_EXPORT_PRESIGN_TTL_SEC = 300;
const EXPORT_DEADLINE_MS = 30 * 60_000;
const RENDER_WORKER_HEALTH_WINDOW_MS = 60_000;
export interface ExportServiceDeps {
  readonly db: Database;
  readonly storage: StoragePort;
  readonly queues: Pick<QueueService, 'enqueueRenderExport' | 'renderExport' | 'enqueueMediaIngest'>;
  readonly eventBus: EventBus &
    Partial<Pick<RedisEventBus, 'getRenderWorkersHealth' | 'onReconnect'>>;
  readonly presignGetTtlSec?: number;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly surface?: StabilitySurface;
  readonly libraryQuota?: LibraryQuotaGuard;
}
export interface StartExportOptions {
  expectedRevision?: string;
  expectedVersionId?: string;
  requestId?: string;
  idempotencyKey?: string;
  compositionPath?: string;
  outputName?: string;
  format?: ExportFormat;
  phase1?: boolean;
  settings?: Record<string, unknown>;
  expected?: ExportExpectation;
  workId?: string;
  exportRoute?: 'mcp' | 'studio';
  /**
   * When true (or automatically for MCP / Pilot export requests when `requestId` and `idempotencyKey` are omitted),
   * synthesizes a deterministic idempotency key inside the project row lock bound to the resolved immutable
   * content version (`versionId` + `revision`), effective export options, and operation kind.
   */
  autoIdempotency?: boolean;
  /** Internal server-only flag to skip automatic saving to the asset library (e.g., game trailers). */
  skipArchive?: boolean;
  /** True for trusted synthetic patrol requests so Prometheus business counters stay unpolluted. */
  synthetic?: boolean;
}

export interface CancelExportOptions {
  cancelReason?: MotionExportCancelReason;
  synthetic?: boolean;
}

export interface ExportJobRecord {
  id: string;
  jobId: string;
  workspaceId: string;
  projectId: string | null;
  versionId: string | null;
  revision: string | null;
  state: JobState;
  stage: string | null;
  progress: number;
  requestId: string | null;
  idempotencyKey: string | null;
  outputName: string;
  format: ExportFormat;
  compositionPath: string;
  sizeBytes?: number;
  sha256?: string;
  mimeType?: string;
  s3Key?: string;
  logS3Key?: string;
  durationMs?: number;
  mediaDurationSec?: number;
  audioLoweredDb?: number;
  verification?: Record<string, unknown>;
  /** Whether the finished video was saved to the asset library (OPEND-6767); absent until a save is requested. */
  archive?: ExportArchiveStatus;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  terminalAt: string | null;
  updatedAt: string;
}

export interface StartExportResult {
  job: ExportJobRecord;
  replayed: boolean;
  snapshotVersionId: string;
  includedStudioManifests: string[];
}

export interface ExportFileMetadata {
  jobId: string;
  projectId: string | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  etag: string;
  s3Key: string;
}

export function mimeTypeForExportFormat(format: string): string {
  switch (format) {
    case 'mov':
      return 'video/quicktime';
    case 'webm':
      return 'video/webm';
    case 'gif':
      return 'image/gif';
    default:
      return 'video/mp4';
  }
}

export function sanitizeExportFilename(raw: string | undefined, projectTitle: string, format: ExportFormat): string {
  const baseSource = (raw?.trim() || projectTitle.trim() || 'export')
    .replace(/\.[^./\\]+$/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 120);
  const stem = baseSource || 'export';
  return `${stem}.${format}`;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function synthesizeVersionBoundExportKey(payload: {
  operationKind: 'export_render';
  projectId: string;
  versionId: string;
  revision: string;
  compositionPath: string;
  outputName: string;
  format: ExportFormat;
  phase1: boolean;
  settings: Record<string, unknown> | null;
  expected: ExportExpectation | null;
  workId: string | null;
  skipArchive: boolean;
}): { key: string; hash: string } {
  const hash = createHash('sha256').update(canonicalJson(payload)).digest('hex');
  return {
    key: `auto-exp-${hash.slice(0, 24)}`,
    hash,
  };
}

function isPgUniqueViolation(error: unknown): { isUnique: boolean; constraint?: string } {
  if (!error || typeof error !== 'object') return { isUnique: false };
  const err = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = err.code ?? err.cause?.code;
  if (code !== '23505') return { isUnique: false };
  return { isUnique: true, constraint: err.constraint ?? err.cause?.constraint };
}

function toExportJobRecord(row: typeof jobs.$inferSelect): ExportJobRecord {
  const input = (row.inputPayload ?? {}) as Record<string, unknown>;
  const result = (row.resultJson ?? {}) as Record<string, unknown>;
  const mediaDurationSec = extractExportVerificationDurationSec(result.verification);
  const formatCandidate = typeof input.format === 'string' && EXPORT_FORMATS.has(input.format)
    ? (input.format as ExportFormat)
    : 'mp4';
  const outputName =
    (typeof result.outputName === 'string' && result.outputName) ||
    (typeof input.outputName === 'string' && input.outputName) ||
    `export.${formatCandidate}`;
  const compositionPath =
    (typeof input.compositionPath === 'string' && input.compositionPath) || 'index.html';
  const s3Key = typeof result.s3Key === 'string' ? result.s3Key : undefined;
  const logS3Key = typeof result.logS3Key === 'string' ? result.logS3Key : undefined;

  return {
    id: row.id,
    jobId: row.id,
    workspaceId: row.workspaceId,
    projectId: row.projectId ?? null,
    versionId: row.versionId ?? null,
    revision: row.revision ?? null,
    state: row.state,
    stage: row.stage ?? null,
    progress: Number(row.progress ?? 0),
    requestId: row.requestId ?? null,
    idempotencyKey: row.idempotencyKey ?? null,
    outputName,
    format: formatCandidate,
    compositionPath,
    ...(typeof result.bytes === 'number' ? { sizeBytes: result.bytes } : {}),
    ...(typeof result.sha256 === 'string' ? { sha256: result.sha256 } : {}),
    ...(typeof result.mimeType === 'string' ? { mimeType: result.mimeType } : {}),
    ...(s3Key !== undefined ? { s3Key } : {}),
    ...(logS3Key !== undefined ? { logS3Key } : {}),
    ...(mediaDurationSec ? { mediaDurationSec } : {}),
    ...(typeof result.durationMs === 'number' ? { durationMs: result.durationMs } : {}),
    ...(typeof result.audioLoweredDb === 'number' ? { audioLoweredDb: result.audioLoweredDb } : {}),
    ...(result.verification && typeof result.verification === 'object'
      ? { verification: result.verification as Record<string, unknown> }
      : {}),
    errorCode: row.errorCode ?? null,
    errorMessage: row.errorMessage ?? null,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    terminalAt: row.terminalAt ? row.terminalAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class ExportService {
  private readonly db: Database;
  private readonly storage: StoragePort;
  private readonly queues: Pick<QueueService, 'enqueueRenderExport' | 'renderExport' | 'enqueueMediaIngest'>;
  private readonly eventBus: ExportServiceDeps['eventBus'];
  private readonly presignGetTtlSec: number;
  private readonly cloudTracking?: CloudTrackingHandle;
  private readonly surface: StabilitySurface;
  private readonly libraryQuota?: LibraryQuotaGuard;

  constructor(deps: ExportServiceDeps) {
    this.db = deps.db;
    this.storage = deps.storage;
    this.queues = deps.queues;
    this.eventBus = deps.eventBus;
    this.presignGetTtlSec = deps.presignGetTtlSec ?? DEFAULT_EXPORT_PRESIGN_TTL_SEC;
    this.cloudTracking = deps.cloudTracking;
    this.surface = normalizeStabilitySurface(deps.surface);
    this.libraryQuota = deps.libraryQuota;
  }

  /**
   * Atomically lock the project row, verify `expectedRevision`/`expectedVersionId`,
   * ensure an immutable frozen `project_versions` + `project_version_files` snapshot
   * (including `.hyperframes/studio-manual-edits.json` and `.hyperframes/studio-motion.json`),
   * insert a `jobs` row (each new request is its own queued `export_render`; a repeated request replays it),
   * and enqueue `render-export` (`attempts: 1`).
   */
  async startExport(
    ctx: AuthContext,
    projectId: string,
    opts: StartExportOptions = {},
  ): Promise<StartExportResult> {
    if (!isUuid(projectId)) {
      throw new CloudError('PROJECT_NOT_FOUND', 'projectId must be a valid UUID', { status: 404 });
    }
    if (opts.expectedRevision !== undefined && !isSha256Hex(opts.expectedRevision)) {
      throw new CloudError('INVALID_ARGUMENT', 'expectedRevision must be a 64-character sha256 hex digest', {
        status: 400,
      });
    }
    if (opts.expectedVersionId !== undefined && !isUuid(opts.expectedVersionId)) {
      throw new CloudError('INVALID_ARGUMENT', 'expectedVersionId must be a valid UUID', { status: 400 });
    }
    if (opts.workId !== undefined && !isUuid(opts.workId)) {
      throw new CloudError('INVALID_ARGUMENT', 'workId must be a valid UUID', { status: 400 });
    }

    const format: ExportFormat = opts.format ?? 'mp4';
    if (!EXPORT_FORMATS.has(format)) {
      throw new CloudError('INVALID_ARGUMENT', `Unsupported export format: ${String(format)}`, { status: 400 });
    }

    if (opts.settings) validateGifOptions(format, opts.settings);

    const compositionPath = exportCompositionPath(format, opts.compositionPath);

    let validatedExpected: ExportExpectation | undefined;
    if (opts.expected !== undefined) {
      try {
        validatedExpected = validateExportExpectation(opts.expected);
      } catch (error) {
        throw new CloudError(
          'INVALID_ARGUMENT',
          error instanceof Error ? error.message : 'Invalid export expectation',
          { status: 400 },
        );
      }
    }

    const exportRoute: 'mcp' | 'studio' = opts.exportRoute ?? (ctx.entry === 'mcp' ? 'mcp' : 'studio');
    // MCP exportRequest (`api.ts`) forwards `requestId: String(args.requestId ?? '')` when omitted.
    // Treat an omitted/empty MCP or Pilot requestId as automatic version-bound idempotency rather
    // than an invalid caller-provided ID, while still rejecting any malformed non-empty string.
    const autoEligible = exportRoute === 'mcp' || opts.autoIdempotency === true || ctx.authMethod === 'pilot_turn';
    const isOmittedAutoRequestId = opts.requestId === '' && autoEligible;
    const explicitRequestId =
      opts.requestId !== undefined && !isOmittedAutoRequestId
        ? validateStableRequestId(opts.requestId)
        : undefined;
    const explicitIdempotencyKey =
      opts.idempotencyKey !== undefined
        ? validateStableRequestId(opts.idempotencyKey)
        : explicitRequestId;
    const shouldSynthesizeVersionedIdempotency = !explicitIdempotencyKey && autoEligible;

    const explicitRequestHash = createHash('sha256')
      .update(
        JSON.stringify({
          projectId,
          expectedRevision: opts.expectedRevision ?? null,
          expectedVersionId: opts.expectedVersionId ?? null,
          compositionPath,
          format,
          phase1: opts.phase1 ?? true,
          settings: opts.settings ?? null,
          expected: validatedExpected ?? null,
        }),
      )
      .digest('hex');

    let effectiveIdempotencyKey: string | undefined = explicitIdempotencyKey;
    let effectiveRequestHash = explicitRequestHash;

    let preloadedHasManualEdit = false;
    if (this.cloudTracking) {
      try {
        const rows = await this.db
          .select({ hasManualEdit: trackingWorks.hasManualEdit })
          .from(trackingWorks)
          .where(eq(trackingWorks.workId, projectId))
          .limit(1);
        preloadedHasManualEdit = Boolean(rows[0]?.hasManualEdit);
      } catch {
        // Optional telemetry dimension lookup must never block export submission or abort the DB transaction.
      }
    }

    let txOutcome: {
      replayed: boolean;
      row: typeof jobs.$inferSelect;
      snapshotVersionId: string;
      includedStudioManifests: string[];
      outputName: string;
      attemptNo?: number;
      hasManualEdit?: boolean;
      chatId?: string;
      caller?: V2Caller;
      clientApp?: V2ClientApp;
      traceId?: string;
    };

    try {
      txOutcome = await this.db.transaction(async (tx) => {
        const lockedProjects = await tx
          .select()
          .from(projects)
          .where(and(eq(projects.id, projectId), eq(projects.workspaceId, ctx.workspaceId)))
          .for('update')
          .limit(1);

        if (lockedProjects.length === 0) {
          throw new CloudError('PROJECT_NOT_FOUND', 'Project not found in this workspace', { status: 404 });
        }
        const project = lockedProjects[0];
        await assertAgentProjectAccess(tx, ctx, project);
        if (project.trashed || project.trashedAt !== null) {
          throw new CloudError('PROJECT_TRASHED', 'Restore this project from trash before exporting', {
            status: 400,
          });
        }

        // Explicit idempotent replay check before enforcing revision conflict or creating new snapshot.
        // Automatic version-bound keys are synthesized AFTER resolving/locking the immutable snapshot below.
        if (explicitIdempotencyKey) {
          const existingIdem = await tx
            .select()
            .from(jobs)
            .where(
              and(
                eq(jobs.workspaceId, ctx.workspaceId),
                eq(jobs.kind, 'export_render'),
                eq(jobs.idempotencyKey, explicitIdempotencyKey),
              ),
            )
            .limit(1);
          if (existingIdem.length > 0) {
            const existing = existingIdem[0];
            if (existing.requestHash && existing.requestHash !== explicitRequestHash) {
              throw new CloudError(
                'REQUEST_ID_CONFLICT',
                'Export requestId / idempotencyKey was already used with different export options',
                { status: 409, applied: false },
              );
            }
            const existingOutput =
              typeof existing.inputPayload?.outputName === 'string'
                ? existing.inputPayload.outputName
                : sanitizeExportFilename(opts.outputName, project.title, format);
            return {
              replayed: true as const,
              row: existing,
              snapshotVersionId: existing.versionId ?? project.currentVersionId ?? '',
              includedStudioManifests: [],
              outputName: existingOutput,
            };
          }
        }

        if (opts.expectedRevision && project.revision !== opts.expectedRevision) {
          throw revisionConflict({
            currentRevision: project.revision,
            currentVersionId: project.currentVersionId ?? undefined,
          });
        }
        if (opts.expectedVersionId && project.currentVersionId !== opts.expectedVersionId) {
          throw new CloudError(
            'VERSION_CONFLICT',
            'Project version changed; reload the latest versionId before exporting.',
            {
              status: 409,
              applied: false,
              details: {
                currentRevision: project.revision,
                currentVersionId: project.currentVersionId,
              },
            },
          );
        }

        // Load all live project files (explicitly including .hyperframes/studio-manual-edits.json and studio-motion.json).
        const liveFiles = await tx
          .select()
          .from(projectFiles)
          .where(and(eq(projectFiles.workspaceId, ctx.workspaceId), eq(projectFiles.projectId, projectId)));

        const entry = liveFiles.find(file => file.path === compositionPath);
        if (!entry || (format === 'gif' && entry.sizeBytes === 0)) {
          throw new CloudError(
            'INVALID_PATH',
            `Composition entry "${compositionPath}" is missing or empty`,
            { status: 400 },
          );
        }

        const includedStudioManifests = liveFiles
          .map((file) => file.path)
          .filter((filePath) => STUDIO_MANIFESTS.includes(filePath));

        // Reuse current immutable version snapshot if it exactly matches live files (including studio manifests),
        // otherwise freeze a brand-new immutable version + project_version_files snapshot.
        let snapshotVersionId = project.currentVersionId;
        let needsNewSnapshot = !snapshotVersionId;

        if (snapshotVersionId) {
          const [verRows, verFileRows] = await Promise.all([
            tx
              .select({ id: projectVersions.id, revision: projectVersions.revision })
              .from(projectVersions)
              .where(
                and(
                  eq(projectVersions.id, snapshotVersionId),
                  eq(projectVersions.workspaceId, ctx.workspaceId),
                  eq(projectVersions.projectId, projectId),
                ),
              )
              .limit(1),
            tx
              .select({
                path: projectVersionFiles.path,
                sha256: projectVersionFiles.sha256,
                blobScope: projectVersionFiles.blobScope,
              })
              .from(projectVersionFiles)
              .where(eq(projectVersionFiles.versionId, snapshotVersionId)),
          ]);

          if (verRows.length === 0 || verRows[0].revision !== project.revision) {
            needsNewSnapshot = true;
          } else if (verFileRows.length !== liveFiles.length) {
            needsNewSnapshot = true;
          } else {
            const byPath = new Map(verFileRows.map((row) => [row.path, `${row.blobScope}:${row.sha256}`]));
            for (const file of liveFiles) {
              if (byPath.get(file.path) !== `${file.blobScope}:${file.sha256}`) {
                needsNewSnapshot = true;
                break;
              }
            }
          }
        }

        if (needsNewSnapshot || !snapshotVersionId) {
          snapshotVersionId = await freezeProjectSnapshot(tx, project, liveFiles, 'Frozen export snapshot');
        }

        const outputName = sanitizeExportFilename(opts.outputName, project.title, format);
        let resolvedRequestId = explicitRequestId;
        let resolvedIdempotencyKey = explicitIdempotencyKey;
        let resolvedRequestHash = explicitRequestHash;

        // Bind automatic export idempotency to the locked immutable content version (`snapshotVersionId`
        // + `project.revision`), effective export options, and operation kind so advancing content
        // always produces a distinct export job instead of replaying a stale cross-version render.
        if (shouldSynthesizeVersionedIdempotency) {
          const auto = synthesizeVersionBoundExportKey({
            operationKind: 'export_render',
            projectId,
            versionId: snapshotVersionId,
            revision: project.revision,
            compositionPath,
            outputName,
            format,
            phase1: opts.phase1 ?? true,
            settings: opts.settings ?? null,
            expected: validatedExpected ?? null,
            workId: opts.workId ?? null,
            skipArchive: opts.skipArchive === true,
          });
          resolvedRequestId = auto.key;
          resolvedIdempotencyKey = auto.key;
          resolvedRequestHash = auto.hash;
          effectiveIdempotencyKey = auto.key;
          effectiveRequestHash = auto.hash;

          const existingAuto = await tx
            .select()
            .from(jobs)
            .where(
              and(
                eq(jobs.workspaceId, ctx.workspaceId),
                eq(jobs.kind, 'export_render'),
                eq(jobs.idempotencyKey, auto.key),
              ),
            )
            .limit(1);
          if (existingAuto.length > 0) {
            const existing = existingAuto[0];
            if (existing.requestHash && existing.requestHash !== auto.hash) {
              throw new CloudError(
                'REQUEST_ID_CONFLICT',
                'Export requestId / idempotencyKey was already used with different export options',
                { status: 409, applied: false },
              );
            }
            const existingOutput =
              typeof existing.inputPayload?.outputName === 'string'
                ? existing.inputPayload.outputName
                : outputName;
            return {
              replayed: true as const,
              row: existing,
              snapshotVersionId: existing.versionId ?? snapshotVersionId,
              includedStudioManifests: [],
              outputName: existingOutput,
            };
          }
        }

        const jobId = randomUUID();
        const now = new Date();
        const deadlineAt = new Date(now.getTime() + EXPORT_DEADLINE_MS);
        const actorUserId = ctx.appUserId ?? ctx.userId;
        const caller: V2Caller =
          ctx.authMethod === 'pilot_turn'
            ? 'own_agent'
            : ctx.entry === 'mcp' || ctx.authMethod === 'oauth_bearer'
              ? 'external_client'
              : 'user';
        const clientApp =
          caller === 'external_client'
            ? normalizeClientApp(resolveAuthClientAppRaw(ctx)).clientApp
            : undefined;
        await checkExportCooldown(tx, {
          workspaceId: ctx.workspaceId, projectId, versionId: snapshotVersionId,
          revision: project.revision, format, userId: actorUserId,
        });
        const priorAttempts = await tx
          .select({ id: jobs.id })
          .from(jobs)
          .where(and(eq(jobs.workspaceId, ctx.workspaceId), eq(jobs.projectId, projectId), eq(jobs.kind, 'export_render')));
        const attemptNo = priorAttempts.length + 1;
        const hasManualEdit =
          preloadedHasManualEdit || includedStudioManifests.includes('.hyperframes/studio-manual-edits.json');
        const traceId = resolvedRequestId ?? jobId;

        const inserted = await tx
          .insert(jobs)
          .values(
            asInsert(jobs, {
              id: jobId,
              workspaceId: ctx.workspaceId,
              projectId,
              kind: 'export_render',
              state: 'queued',
              stage: 'queued',
              progress: 0,
              versionId: snapshotVersionId,
              revision: project.revision,
              workId: opts.workId ?? null,
              requestId: resolvedRequestId ?? null,
              idempotencyKey: resolvedIdempotencyKey ?? null,
              requestHash: resolvedRequestHash,
              inputPayload: {
                compositionPath,
                outputName,
                format,
                phase1: opts.phase1 ?? true,
                userId: actorUserId,
                accountId: actorUserId,
                ...(ctx.externalWorkspaceId ? { externalWorkspaceId: ctx.externalWorkspaceId } : {}),
                workspaceType: ctx.workspaceType ?? 'personal',
                attemptNo,
                hasManualEdit,
                ...(project.sessionId ? { chatId: project.sessionId } : {}),
                caller,
                ...(clientApp ? { clientApp } : {}),
                studio: 'motion',
                workType: 'motion',
                traceId,
                exportRoute,
                ...(opts.skipArchive ? { skipArchive: true } : {}),
                ...(opts.synthetic ? { isSynthetic: true } : {}),
                ...(opts.settings ? { settings: opts.settings } : {}),
                ...(validatedExpected ? { expected: validatedExpected } : {}),
                studioManifests: includedStudioManifests,
              },
              deadlineAt,
              createdAt: now,
              updatedAt: now,
            }),
          )
          .returning();

        return {
          replayed: false as const,
          row: inserted[0],
          snapshotVersionId,
          includedStudioManifests,
          outputName,
          attemptNo,
          hasManualEdit,
          chatId: project.sessionId ?? undefined,
          caller,
          clientApp,
          traceId,
        };
      });
    } catch (error) {
      const unique = isPgUniqueViolation(error);
      if (unique.isUnique) {
        if (unique.constraint === 'uq_jobs_workspace_idempotency' && effectiveIdempotencyKey) {
          const existingRows = await this.db
            .select()
            .from(jobs)
            .where(
              and(
                eq(jobs.workspaceId, ctx.workspaceId),
                eq(jobs.kind, 'export_render'),
                eq(jobs.idempotencyKey, effectiveIdempotencyKey),
              ),
            )
            .limit(1);
          if (existingRows.length > 0) {
            const existing = existingRows[0];
            if (existing.requestHash && existing.requestHash !== effectiveRequestHash) {
              throw new CloudError(
                'REQUEST_ID_CONFLICT',
                'Export requestId / idempotencyKey was already used with different export options',
                { status: 409, applied: false },
              );
            }
            return {
              job: toExportJobRecord(existing),
              replayed: true,
              snapshotVersionId: existing.versionId ?? '',
              includedStudioManifests: [],
            };
          }
        }
      }
      throw error;
    }

    if (!txOutcome.replayed) {
      const actorUserId = ctx.appUserId ?? ctx.userId;
      const exportRoute: 'mcp' | 'studio' = opts.exportRoute ?? (ctx.entry === 'mcp' ? 'mcp' : 'studio');
      try {
        await this.queues.enqueueRenderExport(
          'export_render',
          {
            jobId: txOutcome.row.id,
            workspaceId: ctx.workspaceId,
            projectId,
            versionId: txOutcome.snapshotVersionId,
            revision: txOutcome.row.revision!,
            compositionPath,
            outputName: txOutcome.outputName,
            format,
            phase1: opts.phase1 ?? true,
            userId: actorUserId,
            ...(ctx.externalWorkspaceId ? { externalWorkspaceId: ctx.externalWorkspaceId } : {}),
            workspaceType: ctx.workspaceType ?? 'personal',
            attemptNo: txOutcome.attemptNo,
            hasManualEdit: txOutcome.hasManualEdit,
            ...(txOutcome.chatId ? { chatId: txOutcome.chatId } : {}),
            caller: txOutcome.caller,
            ...(txOutcome.clientApp ? { clientApp: txOutcome.clientApp } : {}),
            traceId: txOutcome.traceId,
            ...(opts.workId ? { workId: opts.workId } : {}),
            exportRoute,
            ...(opts.skipArchive ? { skipArchive: true } : {}),
            ...(opts.synthetic ? { isSynthetic: true } : {}),
            ...(opts.settings ? { settings: opts.settings } : {}),
            ...(validatedExpected ? { expected: validatedExpected } : {}),
          },
          { attempts: 1 },
        );
      } catch (error) {
        // Release the single-active-export lock if Redis enqueue fails so the project is not stuck.
        const failedRows = await this.db
          .update(jobs)
          .set(
            asUpdate(jobs, {
              state: 'failed',
              stage: 'failed',
              failureStage: 'enqueue',
              errorCode: 'QUEUE_ENQUEUE_FAILED',
              errorMessage: error instanceof Error ? error.message : 'Failed to enqueue render job',
              terminalAt: new Date(),
              updatedAt: new Date(),
            }),
          )
          .where(and(eq(jobs.id, txOutcome.row.id), eq(jobs.workspaceId, ctx.workspaceId), eq(jobs.state, 'queued')))
          .returning({ id: jobs.id });
        if (!Array.isArray(failedRows) || failedRows.length > 0) {
          recordMotionExportOutcome({
            outcome: 'failed',
            surface: this.surface,
            synthetic: opts.synthetic === true,
          });
        }
        const v2Format: V2ExportFormat = format === 'webm' || format === 'gif' ? format : 'mp4';
        this.cloudTracking?.trackExportFinished(
          {
            accountId: actorUserId,
            workspaceId: ctx.externalWorkspaceId ?? null,
            workspaceType: ctx.workspaceType ?? 'personal',
            email: ctx.email ?? null,
            studio: 'motion',
            workType: 'motion',
            surface: txOutcome.caller === 'external_client' ? 'external_mcp' : 'cloud_web',
            traceId: txOutcome.traceId,
            ...(opts.synthetic ? { isSynthetic: true } : {}),
          },
          {
            export_id: txOutcome.row.id,
            attempt_no: txOutcome.attemptNo ?? 1,
            work_id: projectId,
            format: v2Format,
            has_manual_edit: Boolean(txOutcome.hasManualEdit),
            ...(txOutcome.chatId ? { chat_id: txOutcome.chatId } : {}),
            caller: txOutcome.caller ?? 'user',
            ...(txOutcome.clientApp ? { client_app: txOutcome.clientApp } : {}),
            outcome: 'failure',
            failure_stage: 'validation',
            failure_code: 'internal_error',
            failure_category: 'infra',
            duration_ms: 0,
          },
        );
        throw error;
      }

      const progressEvent: JobProgressEvent = {
        jobId: txOutcome.row.id,
        workspaceId: ctx.workspaceId,
        projectId,
        kind: 'export_render',
        state: 'queued',
        stage: 'queued',
        progress: 0,
        ts: Date.now(),
      };
      const projectEvent: ProjectEvent = {
        type: 'render-updated',
        workspaceId: ctx.workspaceId,
        projectId,
        jobId: txOutcome.row.id,
        state: 'queued',
        progress: 0,
        stage: 'queued',
        ts: Date.now(),
      };
      await Promise.allSettled([
        this.eventBus.publish(jobChannel(txOutcome.row.id), progressEvent),
        this.eventBus.publish(projectChannel(ctx.workspaceId, projectId), projectEvent),
      ]);
    }

    return {
      job: toExportJobRecord(txOutcome.row),
      replayed: txOutcome.replayed,
      snapshotVersionId: txOutcome.snapshotVersionId,
      includedStudioManifests: txOutcome.includedStudioManifests,
    };
  }

  async getExport(ctx: AuthContext, jobId: string, options: { projectId?: string } = {}): Promise<ExportJobRecord> {
    const job = await this.loadExport(ctx, jobId);
    if (options.projectId && job.projectId !== options.projectId) {
      throw new CloudError('EXPORT_NOT_FOUND', 'Export job not found in this project', { status: 404 });
    }
    return (await this.withArchives(ctx.workspaceId, [job]))[0];
  }

  /** Progress is a wake-up hint. Only a scoped read can report the export and its library archive. */
  async waitForExport(
    ctx: AuthContext,
    jobId: string,
    { projectId, waitMs = 0, signal }: { projectId?: string; waitMs?: number; signal?: AbortSignal } = {},
  ): Promise<ExportJobRecord> {
    const read = () => this.getExport(ctx, jobId, { projectId });
    let latest = await read();
    if (!(waitMs > 0) || TERMINAL_JOB_STATES.has(latest.state) || signal?.aborted) return latest;

    const budgetMs = Math.min(waitMs, MAX_EXPORT_WAIT_MS);
    const deadline = Date.now() + budgetMs;
    const controller = new AbortController();
    const { promise: wake, resolve: notify } = Promise.withResolvers<void>();
    const { promise: expired, resolve: expire } = Promise.withResolvers<undefined>();
    const stop = () => {
      controller.abort();
      expire(undefined);
    };
    const outOfTime = () => controller.signal.aborted || Date.now() >= deadline;
    const timer = setTimeout(stop, budgetMs);
    signal?.addEventListener('abort', stop, { once: true });
    const subscription = this.subscribeJobProgress(jobId, (event) => {
      if (event.workspaceId === ctx.workspaceId && event.jobId === jobId && TERMINAL_JOB_STATES.has(event.state)) notify();
    }, { signal: controller.signal }).catch(() => undefined);
    let removeReconnect: (() => void) | undefined;
    try {
      removeReconnect = this.eventBus.onReconnect?.(notify);
      const subscribed = await Promise.race([subscription, wake, expired]);
      if (subscribed && !outOfTime()) {
        // Keep a wake-up queued while reading. Only expiry or cancellation can abandon a read.
        const current = await Promise.race([read(), expired]);
        if (!current) return latest;
        latest = current;
        if (TERMINAL_JOB_STATES.has(latest.state)) return latest;
        await Promise.race([wake, expired]);
      }
      if (outOfTime()) return latest;
      // The same timer bounds the refresh, and race observes even a late rejection.
      return (await Promise.race([read(), expired])) ?? latest;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      removeReconnect?.();
      controller.abort();
      // Two-argument event buses may still return a release handle after the wait ends.
      void subscription.then(unsubscribe => unsubscribe?.()).catch(() => {});
    }
  }

  /** The export record alone, for operations on the export itself (download, delete). */
  private async loadExport(ctx: AuthContext, jobId: string): Promise<ExportJobRecord> {
    if (!isUuid(jobId)) {
      throw new CloudError('EXPORT_NOT_FOUND', 'Export job not found', { status: 404 });
    }
    const rows = await this.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.id, jobId),
          eq(jobs.workspaceId, ctx.workspaceId),
          eq(jobs.kind, 'export_render'),
          isNull(jobs.deletedAt),
        ),
      )
      .limit(1);

    if (rows.length === 0) {
      throw new CloudError('EXPORT_NOT_FOUND', 'Export job not found', { status: 404 });
    }
    if (rows[0].projectId && ctx.authMethod === 'oauth_bearer') {
      await loadProjectOrThrow(this.db, ctx.workspaceId, rows[0].projectId, {
        allowTrashed: true,
        auth: ctx,
      });
    }
    return toExportJobRecord(rows[0]);
  }

  /** Adds each completed export's library save status to the records. */
  private async withArchives(workspaceId: string, records: ExportJobRecord[]): Promise<ExportJobRecord[]> {
    const completed = records.filter((record) => record.state === 'completed').map((record) => record.id);
    if (completed.length === 0) return records;
    const durations = new Map<string, number>();
    const archives = await loadExportArchives(this.db, workspaceId, completed, durations);
    return records.map((record) => {
      const archive = archives.get(record.id);
      const mediaDurationSec = archive?.versionId && durations.get(archive.versionId);
      return archive ? { ...record, archive, ...(mediaDurationSec ? { mediaDurationSec } : {}) } : record;
    });
  }

  /**
   * Saves a completed export's video to the asset library (OPEND-6767), or reports the save already done. Retries a
   * failed save and saves exports that finished before saving existed; the video is never rendered again.
   */
  async archiveExport(ctx: AuthContext, jobId: string, options: { projectId?: string } = {}): Promise<ExportJobRecord> {
    const job = await this.getExport(ctx, jobId, options);
    if (job.state !== 'completed' || !job.s3Key) {
      throw new CloudError('INVALID_ARGUMENT', 'Only a completed export can be saved to the library', { status: 409 });
    }
    if (job.archive?.state === 'completed') return job;
    await this.libraryQuota?.assertCapacity(gatewayCallContextFromAuth(ctx), job.sizeBytes ?? 1);
    const archive = await requestExportArchive(
      { db: this.db, queues: this.queues },
      { workspaceId: ctx.workspaceId, exportJobId: job.id },
    );
    return { ...job, archive };
  }

  /** List non-deleted export jobs for a project scoped strictly to `ctx.workspaceId`. */
  async listProjectExports(
    ctx: AuthContext,
    projectId: string,
    options: { limit?: number } = {},
  ): Promise<ExportJobRecord[]> {
    if (!isUuid(projectId)) {
      throw new CloudError('PROJECT_NOT_FOUND', 'Project not found', { status: 404 });
    }
    await loadProjectOrThrow(this.db, ctx.workspaceId, projectId, {
      allowTrashed: true,
      auth: ctx,
    });
    const limit = Math.max(1, Math.min(100, options.limit ?? 50));
    const rows = await this.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.workspaceId, ctx.workspaceId),
          eq(jobs.projectId, projectId),
          eq(jobs.kind, 'export_render'),
          isNull(jobs.deletedAt),
        ),
      )
      .orderBy(desc(jobs.createdAt))
      .limit(limit);

    return this.withArchives(ctx.workspaceId, rows.map(toExportJobRecord));
  }

  /**
   * Cancel a queued or running export:
   * - `queued`: transitions directly to `cancelled` in PG and removes queued BullMQ job if present.
   * - `running` / `cancelling`: sets `state = 'cancelling'` in PG and publishes `om:cancel:{jobId}`
   *   so `worker-render` aborts the subprocess tree cleanly.
   */
  async cancelExport(ctx: AuthContext, jobId: string, opts: CancelExportOptions = {}): Promise<ExportJobRecord> {
    if (!isUuid(jobId)) {
      throw new CloudError('EXPORT_NOT_FOUND', 'Export job not found', { status: 404 });
    }
    const cancelReason = normalizeMotionExportCancelReason(opts.cancelReason);

    const outcome = await this.db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(jobs)
        .where(
          and(
            eq(jobs.id, jobId),
            eq(jobs.workspaceId, ctx.workspaceId),
            eq(jobs.kind, 'export_render'),
            isNull(jobs.deletedAt),
          ),
        )
        .for('update')
        .limit(1);

      if (existing.length === 0) {
        throw new CloudError('EXPORT_NOT_FOUND', 'Export job not found', { status: 404 });
      }
      const current = existing[0];
      if (current.projectId && ctx.authMethod === 'oauth_bearer') {
        await loadProjectOrThrow(tx, ctx.workspaceId, current.projectId, {
          allowTrashed: true,
          auth: ctx,
        });
      }
      if (TERMINAL_JOB_STATES.has(current.state)) {
        return { row: current, shouldPublishCancel: false, finalizedCancelled: false, wasQueued: false };
      }

      const now = new Date();
      if (current.state === 'queued') {
        const updated = await tx
          .update(jobs)
          .set(
            asUpdate(jobs, {
              state: 'cancelled',
              stage: 'cancelled',
              resultJson: mergeCancelReasonIntoResultJson(current.resultJson, cancelReason),
              terminalAt: now,
              updatedAt: now,
            }),
          )
          .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, ctx.workspaceId)))
          .returning();
        return { row: updated[0], shouldPublishCancel: true, finalizedCancelled: true, wasQueued: true };
      }

      let workerDead = false;
      if (typeof this.eventBus.getRenderWorkersHealth === 'function') {
        const aliveWorkers = await this.eventBus
          .getRenderWorkersHealth(RENDER_WORKER_HEALTH_WINDOW_MS)
          .catch(() => {
            // fail-open: Redis worker health lookup error falls back to cooperative cancelling
            return null;
          });
        if (aliveWorkers !== null) {
          workerDead = current.workerId
            ? !aliveWorkers.some((worker) => worker.workerId === current.workerId)
            : aliveWorkers.length === 0;
        }
      }

      if (workerDead) {
        const resolvedReason = resolvePersistedCancelReason(current.resultJson, cancelReason);
        const updated = await tx
          .update(jobs)
          .set(
            asUpdate(jobs, {
              state: 'cancelled',
              stage: 'cancelled',
              resultJson: mergeCancelReasonIntoResultJson(current.resultJson, resolvedReason),
              terminalAt: now,
              updatedAt: now,
            }),
          )
          .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, ctx.workspaceId)))
          .returning();
        return { row: updated[0], shouldPublishCancel: true, finalizedCancelled: true, wasQueued: false };
      }

      const persistedReason =
        current.state === 'cancelling'
          ? resolvePersistedCancelReason(current.resultJson, cancelReason)
          : cancelReason;
      const updated = await tx
        .update(jobs)
        .set(
          asUpdate(jobs, {
            state: 'cancelling',
            stage: 'cancelling',
            resultJson: mergeCancelReasonIntoResultJson(current.resultJson, persistedReason),
            updatedAt: now,
          }),
        )
        .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, ctx.workspaceId)))
        .returning();
      return { row: updated[0], shouldPublishCancel: true, finalizedCancelled: false, wasQueued: false };
    });

    const synthetic = opts.synthetic === true || isJobInputSynthetic(outcome.row.inputPayload);
    if (outcome.finalizedCancelled) {
      const effectiveReason = resolvePersistedCancelReason(outcome.row.resultJson, cancelReason);
      recordMotionExportOutcome({
        outcome: motionExportCancelOutcome(effectiveReason),
        surface: this.surface,
        synthetic,
      });
    }

    if (outcome.wasQueued) {
      await this.queues.renderExport
        .getJob(jobId)
        .then((queuedJob) => queuedJob?.remove())
        .catch(() => {});

      const payload =
        outcome.row.inputPayload && typeof outcome.row.inputPayload === 'object' && !Array.isArray(outcome.row.inputPayload)
          ? (outcome.row.inputPayload as Record<string, unknown>)
          : {};
      const workId = outcome.row.projectId ?? sanitizeV2EntityId(typeof payload.workId === 'string' ? payload.workId : undefined);
      if (workId) {
        const rawFormat = typeof payload.format === 'string' ? payload.format : 'mp4';
        const v2Format: V2ExportFormat = rawFormat === 'webm' || rawFormat === 'gif' ? rawFormat : 'mp4';
        const { caller, clientApp, attemptNo } = parseStoredJobCallerAttribution(payload);
        const chatId = sanitizeV2EntityId(typeof payload.chatId === 'string' ? payload.chatId : undefined);
        const durationMs = Math.max(0, Math.round(Date.now() - outcome.row.createdAt.getTime()));
        this.cloudTracking?.trackExportFinished(
          {
            accountId:
              (typeof payload.accountId === 'string' && payload.accountId.trim()) ||
              ctx.appUserId ||
              ctx.userId,
            workspaceId:
              (typeof payload.externalWorkspaceId === 'string' && payload.externalWorkspaceId.trim()) ||
              ctx.externalWorkspaceId ||
              null,
            workspaceType: normalizeWorkspaceType(
              typeof payload.workspaceType === 'string' ? payload.workspaceType : ctx.workspaceType,
            ),
            email: ctx.email ?? null,
            studio: 'motion',
            workType: 'motion',
            surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
            traceId:
              (typeof payload.traceId === 'string' && payload.traceId.trim()) ||
              outcome.row.requestId ||
              outcome.row.id,
            ...(synthetic ? { isSynthetic: true } : {}),
          },
          {
            export_id: outcome.row.id,
            attempt_no: attemptNo,
            work_id: workId,
            format: v2Format,
            has_manual_edit: Boolean(payload.hasManualEdit),
            ...(chatId ? { chat_id: chatId } : {}),
            caller,
            ...(clientApp ? { client_app: clientApp } : {}),
            outcome: 'cancelled',
            duration_ms: durationMs,
          },
        );
      }
    }

    if (outcome.shouldPublishCancel) {
      const cancelEvent: JobCancelEvent = {
        jobId,
        workspaceId: ctx.workspaceId,
        requestedAt: Date.now(),
        cancelReason,
      };
      const progressEvent: JobProgressEvent = {
        jobId,
        workspaceId: ctx.workspaceId,
        projectId: outcome.row.projectId,
        kind: 'export_render',
        state: outcome.row.state,
        stage: outcome.row.stage ?? outcome.row.state,
        progress: Number(outcome.row.progress ?? 0),
        ts: Date.now(),
      };
      const publications: Promise<unknown>[] = [
        this.eventBus.publish(cancelChannel(jobId), cancelEvent),
        this.eventBus.publish(jobChannel(jobId), progressEvent),
      ];
      if (outcome.row.projectId) {
        const projectEvent: ProjectEvent = {
          type: 'render-updated',
          workspaceId: ctx.workspaceId,
          projectId: outcome.row.projectId,
          jobId,
          state: outcome.row.state,
          progress: Number(outcome.row.progress ?? 0),
          stage: outcome.row.stage ?? outcome.row.state,
          ts: Date.now(),
        };
        publications.push(this.eventBus.publish(projectChannel(ctx.workspaceId, outcome.row.projectId), projectEvent));
      }
      await Promise.allSettled(publications);
    }

    return toExportJobRecord(outcome.row);
  }

  /** Soft-delete a terminal export job from the project render list. */
  async deleteExport(ctx: AuthContext, jobId: string): Promise<{ jobId: string; deleted: boolean }> {
    if (!isUuid(jobId)) {
      throw new CloudError('EXPORT_NOT_FOUND', 'Export job not found', { status: 404 });
    }
    const existing = await this.loadExport(ctx, jobId);
    if (!TERMINAL_JOB_STATES.has(existing.state)) {
      throw new CloudError('EXPORT_BUSY', 'Cancel an active export before deleting it', { status: 409 });
    }
    await this.db
      .update(jobs)
      .set(asUpdate(jobs, { deletedAt: new Date(), updatedAt: new Date() }))
      .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, ctx.workspaceId)));
    return { jobId, deleted: true };
  }

  /**
   * Read completed export file metadata directly from PostgreSQL (used to answer `HEAD`
   * requests directly without issuing a GET-signed S3 redirect).
   */
  async getExportFileMetadata(ctx: AuthContext, jobId: string): Promise<ExportFileMetadata> {
    const job = await this.loadExport(ctx, jobId);
    const file = requireExportFile(ctx.workspaceId, job.state, job.s3Key, job.sizeBytes, job.sha256);
    return {
      jobId: job.id,
      projectId: job.projectId,
      filename: job.outputName,
      mimeType: job.mimeType ?? mimeTypeForExportFormat(job.format),
      ...file,
      etag: `"sha256:${file.sha256}"`,
    };
  }

  async downloadExportFile(ctx: AuthContext, jobId: string, request: Request): Promise<Response> {
    const metadata = await this.getExportFileMetadata(ctx, jobId);
    return exportDownloadResponse(request, this.storage, metadata);
  }

  /** Lookup a completed export artifact by `(projectId, filename)` scoped to `ctx.workspaceId`. */
  async getExportFileMetadataByName(
    ctx: AuthContext,
    projectId: string,
    filename: string,
  ): Promise<ExportFileMetadata> {
    if (!isUuid(projectId)) {
      throw new CloudError('PROJECT_NOT_FOUND', 'Project not found', { status: 404 });
    }
    if (ctx.authMethod === 'oauth_bearer') {
      await loadProjectOrThrow(this.db, ctx.workspaceId, projectId, {
        allowTrashed: true,
        auth: ctx,
      });
    }
    const rows = await this.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.workspaceId, ctx.workspaceId),
          eq(jobs.projectId, projectId),
          eq(jobs.kind, 'export_render'),
          eq(jobs.state, 'completed'),
          isNull(jobs.deletedAt),
          sql`COALESCE(${jobs.resultJson}->>'outputName', ${jobs.inputPayload}->>'outputName') = ${filename}`,
        ),
      )
      .orderBy(desc(jobs.createdAt))
      .limit(1);

    if (rows.length === 0) {
      throw new CloudError('EXPORT_NOT_FOUND', 'Export file not found', { status: 404 });
    }
    return this.getExportFileMetadata(ctx, rows[0].id);
  }

  /** Mint a short-lived S3 Presigned GET URL for an export output (`attachment`, `inline`, or CORS video frame extraction). */
  async presignExportFile(
    ctx: AuthContext,
    jobId: string,
    options: {
      disposition?: 'attachment' | 'inline';
      frame?: boolean;
      bypassCacheWindow?: boolean;
      expiresInSec?: number;
    } = {},
  ): Promise<{ url: string; metadata: ExportFileMetadata; expiresInSec: number }> {
    const metadata = await this.getExportFileMetadata(ctx, jobId);
    const expiresInSec = options.expiresInSec ?? this.presignGetTtlSec;
    const mode = options.disposition ?? 'attachment';
    // Only allow CORS video frame extraction (`inline` bare disposition) when the caller explicitly
    // requests inline viewing; never let `frame: true` silently override an `attachment` download.
    const isVideoFrame = Boolean(options.frame && mode === 'inline' && metadata.mimeType.startsWith('video/'));
    const cleanFilename = metadata.filename.replace(/["\\\r\n]/g, '_') || 'export.mp4';
    const disposition = /[^\x20-\x7e]/.test(cleanFilename)
      ? buildContentDisposition(mode, cleanFilename.toWellFormed())
      : `${mode}; filename="${cleanFilename}"`;
    const bypassCacheWindow = isVideoFrame && Boolean(options.bypassCacheWindow);
    const url = await this.storage.presignGet(metadata.s3Key, {
      expiresInSec,
      responseContentType: metadata.mimeType,
      responseContentDisposition: isVideoFrame ? 'inline' : disposition,
      ...(bypassCacheWindow ? { cacheWindowSec: 0 } : {}),
    });
    return { url, metadata, expiresInSec };
  }

  /** Subscribe to live job progress events on `om:job:{jobId}`. */
  async subscribeJobProgress(
    jobId: string,
    listener: (event: JobProgressEvent) => void,
    options?: { signal?: AbortSignal },
  ): Promise<() => Promise<void>> {
    return this.eventBus.subscribe(jobChannel(jobId), (payload) => {
      if (payload && typeof payload === 'object') {
        listener(payload as JobProgressEvent);
      }
    }, options);
  }
}
