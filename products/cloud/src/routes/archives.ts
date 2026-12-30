import type { NodeLensClient } from '@powerformer/lens/node';
import type { Logger } from '../infra/logger.ts';
import { observeArchiveImport } from '../infra/archive-import-telemetry.ts';
import { archiveImportTiming } from './archive-import-timing.ts';
import { randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { withArchiveBudget } from '../services/archive-budget.ts';
import { readExportMetadata, spoolUpload, withArchiveDirectory } from '../services/archive-spool.ts';
import {
  resolveAuthClientAppRaw,
  type AuthContext,
  type PatScope,
  type WorkspaceRole,
} from '../contracts/auth.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import type { WorkUsableMilestoneService } from '../services/work-usable-milestones.ts';
import type {
  ArchiveExportResult,
  ProjectArchiveService,
} from '../services/project-archive-service.ts';
import { normalizeClientApp, sanitizeV2EntityId } from '../../tracking/v2/contract.ts';
import type { V2Caller } from '../../tracking/v2/enums.ts';
import { assertAuthAccess } from '../studio/context.ts';
import { PRESIGNED_REDIRECT_HEADERS, buildContentDisposition } from '../studio/etag.ts';
import { handleProjectRouteError, type ProductRouteVariables } from './projects.ts';

export interface ArchivesRouterDeps {
  readonly logger?: Logger;
  readonly lens?: NodeLensClient;
  readonly archives: ProjectArchiveService;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly workUsableMilestones?: WorkUsableMilestoneService;
  readonly resolveAuth?: (c: Context<{ Variables: ProductRouteVariables }>) => AuthContext | Promise<AuthContext>;
}

export function emitMotionArchiveExportFinished(input: {
  cloudTracking?: CloudTrackingHandle;
  auth: AuthContext;
  requestId?: string;
  requestedProjectIds?: readonly string[];
  startedMs: number;
  outcome: 'success' | 'failure';
  result?: ArchiveExportResult;
  error?: unknown;
  explicitClientName?: string;
}): void {
  const { cloudTracking, auth, requestId, requestedProjectIds, startedMs, outcome, result, error, explicitClientName } = input;
  if (!cloudTracking) return;
  if (outcome === 'success' && result?.replayed) return;
  const caller: V2Caller =
    auth.authMethod === 'pilot_turn'
      ? 'own_agent'
      : auth.authMethod === 'oauth_bearer' || auth.entry === 'mcp'
        ? 'external_client'
        : 'user';
  const clientApp =
    caller === 'external_client'
      ? normalizeClientApp(resolveAuthClientAppRaw(auth, explicitClientName)).clientApp
      : undefined;
  const exportId = sanitizeV2EntityId(result?.archiveId) ?? sanitizeV2EntityId(requestId) ?? randomUUID();
  const workId =
    sanitizeV2EntityId(result?.projects[0]?.projectId) ??
    sanitizeV2EntityId(requestedProjectIds?.[0]) ??
    exportId;
  const isUserError =
    isCloudError(error) && (error.status === 400 || error.status === 404 || error.status === 409);

  cloudTracking.trackExportFinished(
    {
      accountId: auth.appUserId ?? auth.userId,
      workspaceId: auth.externalWorkspaceId ?? null,
      workspaceType: auth.workspaceType ?? 'personal',
      email: auth.email ?? null,
      studio: 'motion',
      workType: 'motion',
      surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
      traceId: sanitizeV2EntityId(requestId) ?? exportId,
    },
    {
      export_id: exportId,
      attempt_no: 1,
      work_id: workId,
      format: 'source_zip',
      has_manual_edit: false,
      caller,
      ...(clientApp ? { client_app: clientApp } : {}),
      outcome,
      ...(outcome === 'failure'
        ? {
            failure_stage: isUserError ? 'validation' : 'package',
            failure_code: isUserError ? 'invalid_project' : 'package_failed',
            failure_category: isUserError ? 'user' : 'infra',
          }
        : {}),
      duration_ms: Math.max(0, Date.now() - startedMs),
    },
  );
}

const READ_REQ = { scope: 'projects:read' } as const;
const WRITE_REQ = { scope: 'projects:write', minRole: 'editor' } as const;
const archiveDownloadHeaders = {
  ...PRESIGNED_REDIRECT_HEADERS,
  Vary: `${PRESIGNED_REDIRECT_HEADERS.Vary}, Authorization, X-OpenMotion-Workspace-Id`,
};

async function requireAuth(
  c: Context<{ Variables: ProductRouteVariables }>,
  deps: ArchivesRouterDeps,
  requirements: { scope: PatScope; minRole?: WorkspaceRole },
): Promise<AuthContext> {
  const auth = deps.resolveAuth ? await deps.resolveAuth(c) : c.get('auth');
  if (!auth) {
    throw new CloudError('UNAUTHORIZED', 'Authentication is required.', { status: 401, applied: false });
  }
  assertAuthAccess(auth, requirements);
  return auth;
}

export function createArchivesRouter(deps: ArchivesRouterDeps): Hono<{ Variables: ProductRouteVariables }> {
  const app = new Hono<{ Variables: ProductRouteVariables }>();

  app.onError(handleProjectRouteError);

  // POST /motion-api/project-archives/export — Export workspace projects to S3 ZIP archive.
  app.post('/motion-api/project-archives/export', (c) => withArchiveBudget(async () => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const body = (await readExportMetadata(c.req.raw)) as {
      requestId?: string;
      projectIds?: string[];
      all?: boolean;
      expectedRevisions?: Record<string, string>;
    };
    const requestId = body.requestId ?? randomUUID();
    const startedMs = Date.now();
    try {
      const result = await deps.archives.exportProjects(auth, {
        requestId,
        projectIds: body.projectIds,
        all: body.all,
        expectedRevisions: body.expectedRevisions,
      });
      emitMotionArchiveExportFinished({
        cloudTracking: deps.cloudTracking,
        auth,
        requestId,
        requestedProjectIds: body.projectIds,
        startedMs,
        outcome: 'success',
        result,
      });
      return c.json(result);
    } catch (error) {
      emitMotionArchiveExportFinished({
        cloudTracking: deps.cloudTracking,
        auth,
        requestId,
        requestedProjectIds: body.projectIds,
        startedMs,
        outcome: 'failure',
        error,
      });
      throw error;
    }
  }, c.req.raw.signal));

  // A retry identified before body parsing must not queue behind its own pending receipt.
  const activeImports = new Set<string>();
  // POST /motion-api/project-archives/import — Import a ZIP archive (multipart form or raw ZIP body).
  app.post(
    '/motion-api/project-archives/import',
    archiveImportTiming(deps),
    async (c) => {
      const auth = await requireAuth(c, deps, WRITE_REQ);
      const progress = c.get('archiveProgress')!;
      const earlyId = /^multipart\/form-data\b/i.test(c.req.header('content-type') ?? '')
        ? undefined : c.req.query('requestId') ?? c.req.header('x-request-id');
      const key = earlyId && JSON.stringify([auth.workspaceId, auth.userId, earlyId]);
      if (key && activeImports.has(key)) {
        throw new CloudError('REQUEST_ID_CONFLICT', 'Import is already in progress. Retry shortly with the same requestId.', {
          status: 409, applied: 'unknown',
        });
      }
      if (key) activeImports.add(key);
      const { requestId, result } = await withArchiveBudget(() => withArchiveDirectory(async dir => {
        const { files, fields, multipart } = await spoolUpload(c.req.raw, dir, undefined, progress.phase);
        const zipBytes = files[0];
        if (!zipBytes) {
          throw new CloudError('INVALID_ARGUMENT', 'Multipart upload must include a "file" field.', {
            status: 400, applied: false,
          });
        }
        if (!c.req.header('content-length')) progress.bytes = zipBytes.byteLength;
        progress.phase('hash');
        const requestId = (multipart ? fields.get('requestId')?.trim() || undefined : c.req.query('requestId'))
          ?? c.req.header('x-request-id') ?? randomUUID();
        const filename = multipart ? zipBytes.name || undefined : c.req.query('filename');
        const result = await deps.archives.importProjects(auth, {
          requestId, zipBytes, filename, onPhase: progress.phase,
        });
        return { requestId, result };
      }), c.req.raw.signal).finally(() => {
        if (key) activeImports.delete(key);
      });
      progress.files = result.totalFiles;
      progress.expandedBytes = result.totalBytes;
      if (!result.replayed) {
        const caller: V2Caller =
          auth.authMethod === 'pilot_turn'
            ? 'own_agent'
            : auth.authMethod === 'oauth_bearer' || auth.entry === 'mcp'
              ? 'external_client'
              : 'user';
        const clientApp =
          caller === 'external_client'
            ? normalizeClientApp(resolveAuthClientAppRaw(auth)).clientApp
            : undefined;
        const accountId = auth.appUserId ?? auth.userId;
        const traceId = sanitizeV2EntityId(requestId);
        for (const importedProject of result.imported) {
          observeArchiveImport(() => deps.workUsableMilestones?.recordWorkCreated({
            workId: importedProject.projectId,
            workType: 'motion',
            studio: 'motion',
            authorAccountId: accountId,
            workspaceId: auth.externalWorkspaceId ?? null,
            createMode: 'import',
          }));
          observeArchiveImport(() => deps.cloudTracking?.trackWorkCreated(
            {
              accountId,
              workspaceId: auth.externalWorkspaceId ?? null,
              workspaceType: auth.workspaceType ?? 'personal',
              email: auth.email ?? null,
              studio: 'motion',
              workType: 'motion',
              surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
              traceId: traceId ?? importedProject.projectId,
            },
            {
              work_id: importedProject.projectId,
              create_mode: 'import',
              ...(importedProject.sessionId ? { chat_id: importedProject.sessionId } : {}),
              caller,
              ...(clientApp ? { client_app: clientApp } : {}),
            },
          ));
        }
      }
      return c.json(result, result.replayed ? 200 : 201);
    },
  );

  // GET & HEAD /motion-api/project-archives/:archiveId/file
  // Hono v4 dispatches HEAD via GET; answer HEAD directly via headArchive without redirecting HEAD!
  app.get('/motion-api/project-archives/:archiveId/file', async (c) => {
    const auth = await requireAuth(c, deps, READ_REQ);
    const archiveId = c.req.param('archiveId');
    const filename = c.req.query('filename') ?? undefined;

    if (c.req.method === 'HEAD') {
      const head = await deps.archives.headArchive(auth, archiveId);
      if (!head) return c.body(null, 404);
      const downloadName = filename ?? `openmotion-archive-${archiveId.slice(0, 8)}.zip`;
      c.header('Content-Type', head.contentType ?? 'application/zip');
      c.header('Content-Length', String(head.contentLength));
      c.header('Accept-Ranges', 'bytes');
      c.header('Content-Disposition', buildContentDisposition('attachment', downloadName));
      c.header('Cache-Control', archiveDownloadHeaders['Cache-Control']);
      c.header('Vary', archiveDownloadHeaders.Vary);
      return c.body(null, 200);
    }

    const download = await deps.archives.presignArchiveDownload(auth, archiveId, filename);
    if (!download) return c.notFound();

    return new Response(null, {
      status: 302,
      headers: {
        Location: download.url,
        ...archiveDownloadHeaders,
      },
    });
  });

  return app;
}
