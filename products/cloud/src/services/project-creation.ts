import { resolveAuthClientAppRaw, type AuthContext } from '../contracts/auth.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { ProjectType } from '../db/schema/projects.ts';
import { normalizeClientApp, sanitizeV2EntityId } from '../../tracking/v2/contract.ts';
import type { V2Caller, V2CreateMode } from '../../tracking/v2/enums.ts';
import type { CatalogPort, CloneTemplateResult } from './catalog-service.ts';
import type { WorkUsableMilestoneService } from './work-usable-milestones.ts';
import type { CreatedProjectResult, WorkspaceService } from './workspace-service.ts';

export interface ProjectCreationDeps {
  readonly workspace: Pick<WorkspaceService, 'createProject'>;
  readonly catalog?: Pick<CatalogPort, 'cloneTemplateToProject'>;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly workUsableMilestones?: WorkUsableMilestoneService;
}

export interface CreateOrCloneProjectInput {
  readonly title?: string;
  readonly templateId?: string;
  /** True when `templateId` was inherited from a session rather than supplied by the caller. */
  readonly templateInherited?: boolean;
  readonly locale?: string;
  readonly projectType?: ProjectType;
  readonly requirements?: string;
  readonly namingLanguage?: string;
  readonly sessionId?: string;
  readonly requestId?: string;
  readonly initialPrompt?: string;
  readonly sourceMeta?: Record<string, unknown> | null;
  readonly selectActive?: boolean;
  readonly refShareId?: string;
  readonly sourceWorkId?: string;
  readonly createMode?: V2CreateMode;
  readonly clientName?: string;
}

export interface CreateOrCloneProjectResult {
  readonly kind: 'cloned' | 'created';
  readonly projectId: string;
  readonly sessionId: string;
  readonly title: string;
  readonly templateId?: string;
  readonly revision: string;
  readonly versionId: string;
  readonly versionNumber: number;
  readonly replayed: boolean;
  readonly payload: CloneTemplateResult | CreatedProjectResult;
}

const INHERITED_TEMPLATE_FALLBACK_CODES = new Set([
  'TEMPLATE_NOT_COPYABLE',
  'TEMPLATE_MEDIA_UNAVAILABLE',
  'NOT_FOUND',
]);

function emitMotionWorkCreated(
  deps: ProjectCreationDeps,
  auth: AuthContext,
  input: CreateOrCloneProjectInput,
  result: CreateOrCloneProjectResult,
): void {
  if (result.replayed) return;
  const caller: V2Caller =
    auth.authMethod === 'pilot_turn'
      ? 'own_agent'
      : auth.entry === 'mcp' || auth.authMethod === 'oauth_bearer'
        ? 'external_client'
        : 'user';
  const clientApp =
    caller === 'external_client'
      ? normalizeClientApp(resolveAuthClientAppRaw(auth, input.clientName)).clientApp
      : undefined;
  const sourceWorkId = sanitizeV2EntityId(input.sourceWorkId);
  const templateId = sanitizeV2EntityId(result.templateId);
  const refShareId = sanitizeV2EntityId(input.refShareId);
  const createMode: V2CreateMode =
    input.createMode ??
    (sourceWorkId
      ? 'remix'
      : result.kind === 'cloned' || templateId
        ? 'template'
        : input.initialPrompt || input.requirements
          ? 'brief'
          : 'blank');
  const effectiveCreateMode: V2CreateMode =
    createMode === 'template' && !templateId
      ? 'blank'
      : createMode === 'remix' && !sourceWorkId
        ? 'blank'
        : createMode;
  const accountId = auth.appUserId ?? auth.userId;

  void deps.workUsableMilestones
    ?.recordWorkCreated({
      workId: result.projectId,
      workType: 'motion',
      studio: 'motion',
      authorAccountId: accountId,
      workspaceId: auth.externalWorkspaceId ?? null,
      createMode: effectiveCreateMode,
      templateId: templateId ?? null,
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
      traceId: sanitizeV2EntityId(input.requestId) ?? result.projectId,
    },
    {
      work_id: result.projectId,
      create_mode: effectiveCreateMode,
      ...((effectiveCreateMode === 'template' || effectiveCreateMode === 'remix') && templateId
        ? { template_id: templateId }
        : {}),
      ...(effectiveCreateMode === 'remix' && sourceWorkId ? { source_work_id: sourceWorkId } : {}),
      ...(refShareId ? { ref_share_id: refShareId } : {}),
      ...(result.sessionId ? { chat_id: result.sessionId } : {}),
      caller,
      ...(clientApp ? { client_app: clientApp } : {}),
    },
  );
}

export function emitMotionDuplicateWorkCreated(
  deps: Pick<ProjectCreationDeps, 'cloudTracking' | 'workUsableMilestones'>,
  auth: AuthContext,
  input: {
    readonly projectId: string;
    readonly sessionId?: string | null;
    readonly sourceWorkId?: string | null;
    readonly templateId?: string | null;
    readonly refShareId?: string | null;
    readonly requestId?: string | null;
    readonly caller: V2Caller;
    readonly surface: 'cloud_web' | 'external_mcp';
    readonly clientName?: string;
  },
): void {
  const clientApp =
    input.caller === 'external_client'
      ? normalizeClientApp(resolveAuthClientAppRaw(auth, input.clientName)).clientApp
      : undefined;
  const accountId = auth.appUserId ?? auth.userId;
  const sourceWorkId = sanitizeV2EntityId(input.sourceWorkId ?? undefined);
  const templateId = sanitizeV2EntityId(input.templateId ?? undefined);
  const refShareId = sanitizeV2EntityId(input.refShareId ?? undefined);
  const createMode: V2CreateMode = sourceWorkId ? 'remix' : 'blank';

  void deps.workUsableMilestones
    ?.recordWorkCreated({
      workId: input.projectId,
      workType: 'motion',
      studio: 'motion',
      authorAccountId: accountId,
      workspaceId: auth.externalWorkspaceId ?? null,
      createMode,
      ...(templateId ? { templateId } : {}),
      sourceWorkId: sourceWorkId ?? null,
    })
    .catch(() => {
      // fail-open: work usable milestone tracking is best-effort telemetry
    });

  deps.cloudTracking?.trackWorkCreated(
    {
      accountId,
      workspaceId: auth.externalWorkspaceId ?? null,
      workspaceType: auth.workspaceType ?? 'personal',
      email: auth.email ?? null,
      studio: 'motion',
      workType: 'motion',
      surface: input.surface,
      traceId: sanitizeV2EntityId(input.requestId ?? undefined) ?? input.projectId,
    },
    {
      work_id: input.projectId,
      create_mode: createMode,
      ...(createMode === 'remix' && templateId ? { template_id: templateId } : {}),
      ...(createMode === 'remix' && sourceWorkId ? { source_work_id: sourceWorkId } : {}),
      ...(refShareId ? { ref_share_id: refShareId } : {}),
      ...(input.sessionId ? { chat_id: input.sessionId } : {}),
      caller: input.caller,
      ...(clientApp ? { client_app: clientApp } : {}),
    },
  );
}

/**
 * Shared project-creation capability backing `POST /motion-api/projects`,
 * `POST /motion-api/sessions/:id/artifacts`, and MCP `openmotion_create_project`.
 */
export async function createOrCloneProject(
  deps: ProjectCreationDeps,
  auth: AuthContext,
  input: CreateOrCloneProjectInput,
): Promise<CreateOrCloneProjectResult> {
  const templateId =
    typeof input.templateId === 'string' && input.templateId.trim() ? input.templateId.trim() : undefined;

  if (input.projectType === 'template' && !templateId) {
    throw new CloudError('INVALID_ARGUMENT', 'templateId is required when projectType=template', {
      status: 400,
      applied: false,
    });
  }

  if (input.projectType === 'template' && !deps.catalog) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'The template catalog is unavailable', { status: 503, applied: false });
  }

  let fallbackTemplateId = templateId;
  if (templateId && deps.catalog) {
    try {
      const cloned = await deps.catalog.cloneTemplateToProject(auth, {
        templateId,
        title: input.title,
        sessionId: input.sessionId,
        requirements: input.requirements ?? input.initialPrompt,
        namingLanguage: input.namingLanguage,
        requestId: input.requestId,
        locale: input.locale,
        activateWorkspace: input.selectActive !== false,
      });
      const result: CreateOrCloneProjectResult = {
        kind: 'cloned',
        projectId: cloned.projectId,
        sessionId: cloned.sessionId,
        title: cloned.title,
        templateId: cloned.templateId,
        revision: cloned.revision,
        versionId: cloned.versionId,
        versionNumber: cloned.versionNumber,
        replayed: cloned.replayed === true,
        payload: cloned,
      };
      emitMotionWorkCreated(deps, auth, input, result);
      return result;
    } catch (error) {
      const code = isCloudError(error) ? error.code : undefined;
      const canFallback =
        input.projectType !== 'template' &&
        (code === 'TEMPLATE_NOT_COPYABLE' ||
          (input.templateInherited === true && code !== undefined && INHERITED_TEMPLATE_FALLBACK_CODES.has(code)));
      if (!canFallback) {
        throw error;
      }
      if (input.templateInherited === true && code !== 'TEMPLATE_NOT_COPYABLE') {
        fallbackTemplateId = undefined;
      }
    }
  }

  const created = await deps.workspace.createProject(auth, {
    title: input.title,
    templateId: fallbackTemplateId,
    projectType: input.projectType,
    requirements: input.requirements,
    namingLanguage: input.namingLanguage,
    sessionId: input.sessionId,
    requestId: input.requestId,
    initialPrompt: input.initialPrompt,
    sourceMeta: input.sourceMeta,
    selectActive: input.selectActive,
  });

  const result: CreateOrCloneProjectResult = {
    kind: 'created',
    projectId: created.projectId,
    sessionId: created.sessionId,
    title: created.title,
    ...(fallbackTemplateId ? { templateId: fallbackTemplateId } : {}),
    revision: created.revision,
    versionId: created.versionId,
    versionNumber: created.versionNumber,
    replayed: created.replayed,
    payload: created,
  };
  emitMotionWorkCreated(deps, auth, input, result);
  return result;
}

export function formatProjectCreationHttpResponse(result: CreateOrCloneProjectResult): {
  status: 200 | 201;
  body: Record<string, unknown>;
} {
  if (result.kind === 'cloned') {
    return {
      status: result.replayed ? 200 : 201,
      body: {
        ...result.payload,
        project: result.payload,
        projectTitle: result.title,
        replayed: result.replayed,
        exportJob: null,
      },
    };
  }
  return {
    status: result.replayed ? 200 : 201,
    body: {
      ...result.payload,
      projectTitle: result.title,
      exportJob: null,
    },
  };
}
