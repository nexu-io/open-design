import { projectArtifact } from '../../shared/session.ts';
import { Hono, type Context } from 'hono';
import { formatRedirectHostLabel } from '../auth/oauth21.ts';
import type { AuthStore } from '../auth/store.ts';
import { resolveAuthClientAppRaw, type AuthContext, type PatScope, type WorkspaceRole } from '../contracts/auth.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { ActiveProjectAgentTurn } from '../services/agent-turns.ts';
import type { AssetNamesService } from '../services/asset-names-service.ts';
import type { CatalogPort } from '../services/catalog-service.ts';
import type { ExportService } from '../services/export-service.ts';
import type { ProjectArchiveService } from '../services/project-archive-service.ts';
import { createOrCloneProject, formatProjectCreationHttpResponse } from '../services/project-creation.ts';
import type { ProjectFilesService } from '../services/project-files-service.ts';
import type { VersionHistoryService } from '../services/version-history-service.ts';
import type { WorkRoundsService } from '../services/work-rounds-service.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import type { WorkUsableMilestoneService } from '../services/work-usable-milestones.ts';
import { normalizeClientApp, sanitizeV2EntityId } from '../../tracking/v2/contract.ts';
import { assertNoActiveMotionAgentTurn, PROJECT_AGENT_ACTIVE_MESSAGE } from '../studio/agent-turn-lock.ts';
import type { V2Caller } from '../../tracking/v2/enums.ts';
import type { WorkspaceService } from '../services/workspace-service.ts';
import type { PresenceService } from '../services/presence-service.ts';
import { assertAuthAccess } from '../studio/context.ts';
import { infoInMemory } from '../studio/engine/inspect.ts';

export interface ProductRouteVariables {
  auth: AuthContext;
}

export interface WorkspaceExportJobSummary {
  id: string;
  state: 'pending' | 'running' | 'completed' | 'failed';
  error?: string;
}

export interface ProjectsRouterDeps {
  readonly workspace: WorkspaceService;
  readonly files: ProjectFilesService;
  readonly history: VersionHistoryService;
  readonly assetNames: AssetNamesService;
  readonly workRounds: WorkRoundsService;
  readonly archives?: ProjectArchiveService;
  readonly catalog?: Pick<CatalogPort, 'cloneTemplateToProject'>;
  readonly exports?: Pick<ExportService, 'listProjectExports'>;
  readonly findMotionProjectChat?: (auth: AuthContext, projectId: string) => Promise<string | null>;
  readonly resolveActiveAgentTurn?: (auth: AuthContext, projectId: string) => Promise<ActiveProjectAgentTurn | null>;
  readonly authStore?: AuthStore;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly workUsableMilestones?: WorkUsableMilestoneService;
  readonly presence?: PresenceService;
  readonly resolveAuth?: (c: Context<{ Variables: ProductRouteVariables }>) => AuthContext | Promise<AuthContext>;
}

/** Read-only status projections stay fail-open so status polling degrades instead of erroring. */
async function resolveActiveAgentTurnSafe(
  resolver: ProjectsRouterDeps['resolveActiveAgentTurn'],
  auth: AuthContext,
  projectId: string,
): Promise<ActiveProjectAgentTurn | null> {
  if (!resolver) return null;
  try {
    return await resolver(auth, projectId);
  } catch {
    return null;
  }
}

async function resolveActiveExportJob(
  exportsService: Pick<ExportService, 'listProjectExports'> | undefined,
  auth: AuthContext,
  projectId: string,
): Promise<WorkspaceExportJobSummary | null> {
  if (!exportsService) return null;
  try {
    const list = await exportsService.listProjectExports(auth, projectId, { limit: 5 });
    const active = list.find((job) => job.state === 'queued' || job.state === 'running');
    if (!active) return null;
    return {
      id: active.id,
      state: active.state === 'queued' ? 'pending' : 'running',
      ...(active.errorMessage ? { error: active.errorMessage } : {}),
    };
  } catch {
    return null;
  }
}

async function requireAuth(
  c: Context<{ Variables: ProductRouteVariables }>,
  deps: { resolveAuth?: ProjectsRouterDeps['resolveAuth'] },
  requirements: { scope: PatScope; minRole?: WorkspaceRole },
): Promise<AuthContext> {
  const auth = deps.resolveAuth ? await deps.resolveAuth(c) : c.get('auth');
  if (!auth) {
    throw new CloudError('UNAUTHORIZED', 'Authentication is required.', { status: 401, applied: false });
  }
  assertAuthAccess(auth, requirements);
  return auth;
}

export function handleProjectRouteError(error: Error, c: Context): Response {
  if (isCloudError(error)) {
    return c.json(error.toJSON(), error.status as 400);
  }
  return c.json(
    { code: 'INTERNAL_ERROR', error: error instanceof Error ? error.message : 'Internal server error' },
    500,
  );
}

function parseProjectType(value: unknown) {
  if (value == null) return undefined;
  if (value === 'natural_language' || value === 'template' || value === 'reference_video' || value === 'legacy') {
    return value;
  }
  throw new CloudError('INVALID_ARGUMENT', 'Unsupported projectType.', { status: 400, applied: false });
}

const READ_REQ = { scope: 'projects:read' } as const;
const WRITE_REQ = { scope: 'projects:write', minRole: 'editor' } as const;

export function createProjectsRouter(deps: ProjectsRouterDeps): Hono<{ Variables: ProductRouteVariables }> {
  const app = new Hono<{ Variables: ProductRouteVariables }>();
  app.onError(handleProjectRouteError);

  // GET /motion-api/projects — List workspace projects & sessions.
  // Avoid HTTP disk caching and conditional 304 revalidation for private workspace JSON:
  // behind CDN compression/ETag weakening, a desynced browser cache entry (e.g. Firefox)
  // can trap reloads in repeated 304/empty-body responses.
  app.get('/motion-api/projects', async (c) => {
    const auth = await requireAuth(c, deps, READ_REQ);
    c.header('Cache-Control', 'private, no-store');
    c.header('Vary', 'Cookie, Authorization');
    return c.json(await deps.workspace.getCatalog(auth));
  });

  // POST /motion-api/projects — Create a new project in the workspace.
  app.post('/motion-api/projects', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const body = (await c.req.json().catch(() => ({}))) as {
      title?: string;
      templateId?: string;
      locale?: string;
      projectType?: unknown;
      requirements?: string;
      namingLanguage?: string;
      sessionId?: string;
      requestId?: string;
      prompt?: string;
      instruction?: string;
      selectActive?: boolean;
      refShareId?: string;
      sourceWorkId?: string;
    };

    const result = await createOrCloneProject(
      {
        workspace: deps.workspace,
        catalog: deps.catalog,
        cloudTracking: deps.cloudTracking,
        workUsableMilestones: deps.workUsableMilestones,
      },
      auth,
      {
        title: body.title,
        templateId: body.templateId,
        locale: body.locale,
        projectType: parseProjectType(body.projectType),
        requirements: body.requirements,
        namingLanguage: body.namingLanguage,
        sessionId: body.sessionId,
        requestId: body.requestId,
        initialPrompt: body.prompt ?? body.instruction,
        selectActive: body.selectActive,
        refShareId: body.refShareId,
        sourceWorkId: body.sourceWorkId,
      },
    );
    const formatted = formatProjectCreationHttpResponse(result);
    return c.json(formatted.body, formatted.status);
  });

  // Only the outer cloud editor needs the member's private conversation.
  app.get('/motion-api/projects/:id/agent-chat', async (c) => {
    const auth = await requireAuth(c, deps, READ_REQ);
    if (auth.entry === 'mcp' || !['session_cookie', 'oidc_jwt', 'dev_bypass'].includes(auth.authMethod)) {
      throw new CloudError('FORBIDDEN', 'A web session is required.', { status: 403, applied: false });
    }
    const verifiedAt = Date.now();
    const project = await deps.workspace.getProject(auth, c.req.param('id'), { allowTrashed: false });
    const chatId = await deps.findMotionProjectChat?.(auth, project.id) ?? null;
    c.header('Cache-Control', 'private, no-store');
    return c.json({ projectId: project.id, chatId, verifiedAt });
  });

  // POST /motion-api/preview/open — Verify target project before mounting Studio ArtifactViewer.
  app.post('/motion-api/preview/open', async (c) => {
    const auth = await requireAuth(c, deps, READ_REQ);
    const body = (await c.req.json().catch(() => ({}))) as { projectId?: string };
    let targetId = c.req.query('projectId') || body.projectId || '';
    if (!targetId) {
      const catalog = await deps.workspace.getCatalog(auth);
      targetId = catalog.activeId;
    }
    if (!targetId) {
      throw new CloudError('PROJECT_NOT_FOUND', 'No active project available to preview.', {
        status: 404,
        applied: false,
      });
    }
    const project = await deps.workspace.getProject(auth, targetId, { allowTrashed: false });
    const exportJob = await resolveActiveExportJob(deps.exports, auth, project.id);
    return c.json({
      ok: true,
      activeId: project.id,
      projectId: project.id,
      projectTitle: project.title,
      revision: project.revision,
      sessionId: project.sessionId,
      artifact: projectArtifact(project),
      exportJob,
    });
  });

  // GET /motion-api/project & /motion-api/project/status — Active project status summary.
  const handleActiveProject = async (c: Context<{ Variables: ProductRouteVariables }>) => {
    const auth = await requireAuth(c, deps, READ_REQ);
    const summaryOnly = c.req.query('view') === 'summary';
    const scopedId = c.req.query('projectId');
    const catalog = summaryOnly && scopedId ? undefined : await deps.workspace.getCatalog(auth);
    const requestedId = scopedId || catalog?.activeId;
    if (!requestedId) {
      return c.json({
        activeId: '',
        projectId: '',
        projectTitle: '',
        revision: '',
        exportJob: null,
        activeAgentTurn: null,
        project: null,
        projects: catalog?.projects ?? [],
      });
    }
    const project = await deps.workspace.getProject(auth, requestedId, { allowTrashed: true });
    const [exportJob, activeAgentTurn] = await Promise.all([
      resolveActiveExportJob(deps.exports, auth, project.id),
      resolveActiveAgentTurnSafe(deps.resolveActiveAgentTurn, auth, project.id),
    ]);
    const status = {
      projectId: project.id,
      projectTitle: project.title,
      sessionId: project.sessionId,
      revision: project.revision,
      exportJob,
      activeAgentTurn,
    };
    // The workspace polls this projection and uses its revision to guard project switches.
    if (summaryOnly) return c.json(status);

    const virtual = await deps.files.loadVirtualProject(auth, requestedId);
    const assetNameInfo = await deps.assetNames.readAssetNames(auth, requestedId, {
      paths: virtual.listFiles().map((f) => f.path),
    });
    const info = infoInMemory(virtual);
    return c.json({
      ...status,
      activeId: catalog?.activeId,
      project,
      versionId: project.currentVersionId,
      versionNumber: project.currentVersionNumber,
      historySeq: project.currentHistorySeq,
      files: virtual.listFiles().map((f) => ({
        path: f.path,
        size: f.sizeBytes,
        hash: f.sha256,
        mimeType: f.mimeType,
        isText: f.isText,
      })),
      assetNames: assetNameInfo.assetNames,
      namingLanguage: assetNameInfo.namingLanguage,
      info,
    });
  };
  app.get('/motion-api/project', handleActiveProject);
  app.get('/motion-api/project/status', handleActiveProject);

  // GET /motion-api/projects/:id — Detailed single-project state.
  app.get('/motion-api/projects/:id', async (c) => {
    const auth = await requireAuth(c, deps, READ_REQ);
    const projectId = c.req.param('id');
    const project = await deps.workspace.getProject(auth, projectId, { allowTrashed: true });
    const virtual = await deps.files.loadVirtualProject(auth, projectId);
    const conversation = await deps.workspace.listProjectConversation(auth, projectId);
    const assetNameInfo = await deps.assetNames.readAssetNames(auth, projectId, {
      paths: virtual.listFiles().map((f) => f.path),
    });
    const info = infoInMemory(virtual);
    const activeAgentTurn = await resolveActiveAgentTurnSafe(deps.resolveActiveAgentTurn, auth, projectId);

    return c.json({
      ...project,
      activeAgentTurn,
      files: virtual.listFiles().map((f) => ({
        path: f.path,
        size: f.sizeBytes,
        hash: f.sha256,
        mimeType: f.mimeType,
        isText: f.isText,
      })),
      assetNames: assetNameInfo.assetNames,
      namingLanguage: assetNameInfo.namingLanguage,
      conversation: conversation.messages,
      info,
    });
  });

  const assertNoActiveAgentTurn = async (
    auth: AuthContext,
    projectId: string,
    message = PROJECT_AGENT_ACTIVE_MESSAGE,
  ): Promise<void> => {
    if (auth.authMethod === 'pilot_turn' || !projectId) return;
    // Writes fail closed: an unverifiable lock state returns a retryable 503 instead of allowing the write.
    await assertNoActiveMotionAgentTurn(
      deps.resolveActiveAgentTurn ? (targetProjectId) => deps.resolveActiveAgentTurn!(auth, targetProjectId) : undefined,
      projectId,
      message,
    );
  };

  // PATCH /motion-api/projects/:id/visibility — Switch project visibility (`private` | `team`).
  app.patch('/motion-api/projects/:id/visibility', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const projectId = c.req.param('id');
    await assertNoActiveAgentTurn(
      auth,
      projectId,
      'Super Agent is updating this project. Wait for the run to finish before changing visibility.',
    );
    const body = (await c.req.json().catch(() => ({}))) as { visibility?: unknown };
    const project = await deps.workspace.updateProjectVisibility(auth, projectId, body.visibility);
    if (project.visibility === 'private') {
      await deps.presence?.clear({ workspaceId: auth.workspaceId, kind: 'motion', projectId });
    }
    return c.json({ ok: true, project });
  });

  // PATCH /motion-api/projects/:id — Rename project.
  app.patch('/motion-api/projects/:id', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const projectId = c.req.param('id');
    await assertNoActiveAgentTurn(
      auth,
      projectId,
      'Super Agent is updating this project. Wait for the run to finish before renaming.',
    );
    const body = (await c.req.json().catch(() => ({}))) as {
      title?: string;
      expectedTitle?: string;
      requestId?: string;
    };
    const result = await deps.workspace.renameProject(auth, projectId, {
      title: body.title ?? '',
      expectedTitle: body.expectedTitle,
      requestId: body.requestId,
    });
    const catalog = await deps.workspace.getCatalog(auth);
    return c.json({ ...result, ...catalog });
  });

  // POST /motion-api/projects/:id/open — Select active project.
  app.post('/motion-api/projects/:id/open', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const editor = c.req.query('view') === 'editor';
    if (editor) assertAuthAccess(auth, READ_REQ);
    const project = await deps.workspace.selectProject(auth, c.req.param('id'), editor ? c.req.query('projectId') : undefined);
    if (editor) {
      return c.json({ projectId: project.id, sessionId: project.sessionId, artifact: projectArtifact(project) });
    }
    const exportJob = await resolveActiveExportJob(deps.exports, auth, project.id);
    return c.json({
      ok: true,
      activeId: project.id,
      projectId: project.id,
      projectTitle: project.title,
      revision: project.revision,
      sessionId: project.sessionId,
      exportJob,
      project,
    });
  });

  // POST /motion-api/projects/:id/trash — Move project to trash.
  app.post('/motion-api/projects/:id/trash', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const projectId = c.req.param('id');
    await assertNoActiveAgentTurn(auth, projectId);
    const body = (await c.req.json().catch(() => ({}))) as { requestId?: string };
    const result = await deps.workspace.trashProject(auth, projectId, { requestId: body.requestId });
    await deps.presence?.clear({ workspaceId: auth.workspaceId, kind: 'motion', projectId });
    return c.json(result);
  });

  // POST /motion-api/projects/:id/restore — Restore project from trash.
  app.post('/motion-api/projects/:id/restore', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const projectId = c.req.param('id');
    await assertNoActiveAgentTurn(auth, projectId);
    const body = (await c.req.json().catch(() => ({}))) as { requestId?: string };
    return c.json(await deps.workspace.restoreProject(auth, projectId, { requestId: body.requestId }));
  });

  // POST /motion-api/projects/:id/duplicate — Duplicate project via CAS refs.
  app.post('/motion-api/projects/:id/duplicate', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    if (!deps.archives) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Project duplication service is not configured.', {
        status: 503,
        applied: false,
      });
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      title?: string;
      requestId?: string;
      selectActive?: boolean;
      refShareId?: string;
    };
    const sourceId = c.req.param('id');
    const duplicated = await deps.archives.duplicateProject(auth, sourceId, body);
    if (!duplicated.replayed) {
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
      const sourceWorkId = sanitizeV2EntityId(sourceId);
      const refShareId =
        typeof body.refShareId === 'string'
          ? sanitizeV2EntityId(body.refShareId.trim() || undefined)
          : undefined;
      const createMode = sourceWorkId ? 'remix' : 'blank';

      void deps.workUsableMilestones
        ?.recordWorkCreated({
          workId: duplicated.projectId,
          workType: 'motion',
          studio: 'motion',
          authorAccountId: accountId,
          workspaceId: auth.externalWorkspaceId ?? null,
          createMode,
          sourceWorkId: sourceWorkId ?? null,
        })
        .catch(() => {});

      deps.cloudTracking?.trackWorkCreated(
        {
          accountId,
          workspaceId: auth.externalWorkspaceId ?? null,
          workspaceType: auth.workspaceType ?? 'personal',
          email: auth.email ?? null,
          studio: 'motion',
          workType: 'motion',
          surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
          traceId: sanitizeV2EntityId(body.requestId) ?? duplicated.projectId,
        },
        {
          work_id: duplicated.projectId,
          create_mode: createMode,
          ...(createMode === 'remix' && sourceWorkId ? { source_work_id: sourceWorkId } : {}),
          ...(refShareId ? { ref_share_id: refShareId } : {}),
          ...(duplicated.sessionId ? { chat_id: duplicated.sessionId } : {}),
          caller,
          ...(clientApp ? { client_app: clientApp } : {}),
        },
      );
    }
    return c.json(duplicated, duplicated.replayed ? 200 : 201);
  });

  // DELETE /motion-api/projects/:id — Permanently delete trashed project and decrement all CAS refs.
  app.delete('/motion-api/projects/:id', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const projectId = c.req.param('id');
    await assertNoActiveAgentTurn(auth, projectId);
    const requestId = c.req.query('requestId') ?? c.req.header('x-request-id') ?? undefined;
    const result = await deps.workspace.deleteProjectPermanently(auth, projectId, { requestId });
    await deps.presence?.clear({ workspaceId: auth.workspaceId, kind: 'motion', projectId });
    return c.json(result);
  });

  // GET & POST /motion-api/projects/:id/conversation — Project session conversation.
  app.get('/motion-api/projects/:id/conversation', async (c) => {
    const auth = await requireAuth(c, deps, READ_REQ);
    return c.json(await deps.workspace.listProjectConversation(auth, c.req.param('id')));
  });

  app.post('/motion-api/projects/:id/conversation', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const project = await deps.workspace.getProject(auth, c.req.param('id'), { allowTrashed: false });
    const body = (await c.req.json().catch(() => ({}))) as {
      id?: string;
      role?: 'user' | 'assistant';
      content?: string;
    };
    const result = await deps.workspace.appendMessage(auth, project.sessionId, {
      id: body.id,
      role: body.role,
      content: body.content ?? '',
    });
    return c.json({ projectId: project.id, ...result }, result.replayed ? 200 : 201);
  });

  // GET / PUT / PATCH /motion-api/projects/:id/asset-names — PG-backed asset display names.
  app.get('/motion-api/projects/:id/asset-names', async (c) => {
    const auth = await requireAuth(c, deps, READ_REQ);
    return c.json(await deps.assetNames.readAssetNames(auth, c.req.param('id')));
  });

  const handleUpdateAssetNames = async (c: Context<{ Variables: ProductRouteVariables }>) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const body = (await c.req.json().catch(() => ({}))) as {
      assetNames?: Array<{ path: string; name: string; nameSource?: 'user' | 'agent' | 'source' }>;
      namingLanguage?: string;
      expectedRevision?: string;
      requestId?: string;
    };
    const projectId = c.req.param('id') ?? '';
    await assertNoActiveAgentTurn(auth, projectId);
    return c.json(
      await deps.assetNames.updateAssetNames(auth, projectId, {
        ...body,
        writeToken: c.req.header('x-hyperframes-write-token'),
      }),
    );
  };
  app.put('/motion-api/projects/:id/asset-names', handleUpdateAssetNames);
  app.patch('/motion-api/projects/:id/asset-names', handleUpdateAssetNames);

  // GET /motion-api/projects/:id/versions & POST .../restore
  app.get('/motion-api/projects/:id/versions', async (c) => {
    const auth = await requireAuth(c, deps, READ_REQ);
    const limitRaw = c.req.query('limit');
    const cursorRaw = c.req.query('cursor');
    return c.json(
      await deps.history.listVersions(auth, c.req.param('id'), {
        limit: limitRaw ? Number.parseInt(limitRaw, 10) : undefined,
        cursorVersionNumber: cursorRaw ? Number.parseInt(cursorRaw, 10) : undefined,
      }),
    );
  });

  app.post('/motion-api/projects/:id/versions/:versionId/restore', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const projectId = c.req.param('id');
    await assertNoActiveAgentTurn(auth, projectId);
    const body = (await c.req.json().catch(() => ({}))) as {
      expectedRevision?: string;
      expectedVersionId?: string;
      requestId?: string;
      label?: string;
    };
    return c.json(
      await deps.history.restoreVersion(auth, c.req.param('id'), {
        targetVersionId: c.req.param('versionId'),
        expectedRevision: body.expectedRevision,
        expectedVersionId: body.expectedVersionId,
        requestId: body.requestId,
        label: body.label,
        writeToken: c.req.header('x-hyperframes-write-token'),
      }),
    );
  });

  // GET / POST / PATCH /motion-api/projects/:id/work-rounds
  app.get('/motion-api/projects/:id/work-rounds', async (c) => {
    const auth = await requireAuth(c, deps, READ_REQ);
    const limitRaw = c.req.query('limit');
    const rounds = await deps.workRounds.list(
      auth,
      c.req.param('id'),
      limitRaw ? Number.parseInt(limitRaw, 10) : undefined,
    );
    return c.json({ workRounds: rounds });
  });

  app.post('/motion-api/projects/:id/work-rounds', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const body = (await c.req.json().catch(() => ({}))) as {
      title?: string;
      mode?: 'create' | 'modify';
      versionId?: string;
      versionNumber?: number;
      revision?: string;
      jobId?: string;
      generation?: Record<string, unknown>;
    };
    const created = await deps.workRounds.create(auth, {
      projectId: c.req.param('id'),
      title: body.title,
      mode: body.mode === 'create' ? 'create' : 'modify',
      versionId: body.versionId,
      versionNumber: body.versionNumber,
      revision: body.revision,
      jobId: body.jobId,
      generation: body.generation,
    });
    return c.json(created, 201);
  });

  app.get('/motion-api/projects/:id/work-rounds/:workId', async (c) => {
    const auth = await requireAuth(c, deps, READ_REQ);
    const found = await deps.workRounds.get(auth, c.req.param('id'), c.req.param('workId'));
    if (!found) return c.notFound();
    return c.json(found);
  });

  app.patch('/motion-api/projects/:id/work-rounds/:workId', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const projectId = c.req.param('id');
    const workId = c.req.param('workId');
    const body = (await c.req.json().catch(() => ({}))) as {
      action?: 'saved' | 'failed' | 'exported' | 'studio_edited';
      versionId?: string;
      versionNumber?: number;
      revision?: string;
      jobId?: string;
      error?: string;
      source?: 'studio' | 'mcp' | 'api';
      generation?: Record<string, unknown>;
    };

    if (body.action === 'failed') {
      return c.json(await deps.workRounds.markFailed(auth, projectId, workId, body.error ?? 'Unknown error'));
    }
    if (body.action === 'exported') {
      return c.json(
        await deps.workRounds.markExported(auth, projectId, workId, {
          jobId: body.jobId,
          source: body.source,
        }),
      );
    }
    if (body.action === 'studio_edited') {
      return c.json(await deps.workRounds.markStudioEdited(auth, projectId, workId));
    }
    return c.json(
      await deps.workRounds.markSaved(auth, projectId, workId, {
        versionId: body.versionId,
        versionNumber: body.versionNumber,
        revision: body.revision,
        jobId: body.jobId,
        generation: body.generation,
      }),
    );
  });

  // POST /motion-api/projects/:id/preview-display & /reviews
  app.post('/motion-api/projects/:id/preview-display', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    return c.json(await deps.workspace.recordPreviewDisplay(auth, c.req.param('id'), body));
  });

  app.post('/motion-api/projects/:id/reviews', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    return c.json(await deps.workspace.recordReview(auth, c.req.param('id'), body), 201);
  });

  // -------------------------------------------------------------------------
  // Legacy Project-Level Agent Grants Routes (Inert Compatibility Endpoints)
  // OAuth 2.1 access is now workspace-scoped by ownerUserId (matching PAT);
  // rows persisted here no longer gate authorization and are retained only for
  // backward compatibility with older API callers.
  // -------------------------------------------------------------------------

  app.get('/motion-api/projects/:id/grants', async (c) => {
    const auth = await requireAuth(c, deps, READ_REQ);
    const projectId = c.req.param('id');
    await deps.workspace.getProject(auth, projectId, { allowTrashed: true });
    if (!deps.authStore) {
      return c.json({ projectId, grants: [], availableConnections: [] });
    }
    const [grants, connections] = await Promise.all([
      deps.authStore.listProjectGrants(projectId, auth.userId),
      deps.authStore.listConnectedApps(auth.userId),
    ]);
    const clientMap = new Map(connections.map((item) => [item.clientId, item]));
    return c.json({
      projectId,
      grants: grants
        .filter((g) => !g.revokedAt)
        .map((g) => {
          const conn = clientMap.get(g.clientId);
          return {
            id: g.id,
            clientId: g.clientId,
            clientName: conn?.clientName ?? g.clientId,
            redirectHost: conn?.redirectUris[0] ? formatRedirectHostLabel(conn.redirectUris[0]) : 'Unknown',
            grantedAt: g.grantedAt.toISOString(),
          };
        }),
      availableConnections: connections.map((item) => ({
        clientId: item.clientId,
        clientName: item.clientName,
        redirectHost: item.redirectUris[0] ? formatRedirectHostLabel(item.redirectUris[0]) : 'Unknown',
        firstAuthorizedAt: item.firstAuthorizedAt.toISOString(),
        lastUsedAt: item.lastUsedAt ? item.lastUsedAt.toISOString() : null,
      })),
    });
  });

  app.post('/motion-api/projects/:id/grants', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    if (auth.authMethod !== 'session_cookie' && auth.authMethod !== 'dev_bypass') {
      throw new CloudError(
        'FORBIDDEN',
        'Project agent grants can only be managed from an interactive browser session.',
        { status: 403, applied: false },
      );
    }
    if (!deps.authStore) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Auth store is not configured.', { status: 503 });
    }
    const projectId = c.req.param('id');
    const project = await deps.workspace.getProject(auth, projectId, { allowTrashed: false });
    const body = (await c.req.json().catch(() => ({}))) as { clientId?: unknown };
    const clientId = typeof body.clientId === 'string' ? body.clientId.trim() : '';
    if (!clientId) {
      throw new CloudError('INVALID_ARGUMENT', 'clientId is required', { status: 400, applied: false });
    }
    const client = await deps.authStore.findOAuthClient(clientId);
    if (!client) {
      throw new CloudError('NOT_FOUND', 'Connected OAuth application not found.', { status: 404, applied: false });
    }
    const grant = await deps.authStore.grantProjectAccess({
      projectId: project.id,
      userId: auth.userId,
      workspaceId: auth.workspaceId,
      clientId: client.clientId,
    });
    return c.json(
      {
        ok: true,
        grant: {
          id: grant.id,
          projectId: grant.projectId,
          clientId: grant.clientId,
          clientName: client.clientName,
          grantedAt: grant.grantedAt.toISOString(),
        },
      },
      201,
    );
  });

  app.delete('/motion-api/projects/:id/grants/:clientId', async (c) => {
    const auth = await requireAuth(c, deps, WRITE_REQ);
    if (auth.authMethod !== 'session_cookie' && auth.authMethod !== 'dev_bypass') {
      throw new CloudError(
        'FORBIDDEN',
        'Project agent grants can only be revoked from an interactive browser session.',
        { status: 403, applied: false },
      );
    }
    if (!deps.authStore) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Auth store is not configured.', { status: 503 });
    }
    const projectId = c.req.param('id');
    await deps.workspace.getProject(auth, projectId, { allowTrashed: true });
    const clientId = c.req.param('clientId').trim();
    if (!clientId) {
      throw new CloudError('INVALID_ARGUMENT', 'clientId is required', { status: 400, applied: false });
    }
    const revoked = await deps.authStore.revokeProjectAccess({
      projectId,
      userId: auth.userId,
      clientId,
    });
    return c.json({ ok: true, projectId, clientId, revoked }, 200);
  });

  return app;
}
