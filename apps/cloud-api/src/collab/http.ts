import { CloudError } from '../contracts/errors.js';
import { isDesignCommentStatus } from './comment-preview.js';
import {
  batchUpdateCommentsStatus, createComment, deleteComment, getCommentPreview, listComments, updateComment,
} from './comments.js';
import {
  createProjectFromTemplate, forkProject, getProjectDetail, getProjectShelfBinding, listWorkspaceProjects,
  renameProject, updateProjectVisibility, type CollabDeps, type ProjectRef,
} from './projects.js';
import {
  getBundledDesignSystem,
  listBundledDesignSystems,
  readBundledDesignSystemPreviewHtml,
  readBundledTemplatePreviewHtml,
} from './catalog.js';
import { listTemplateSummaries } from './templates.js';

type Body = Record<string, unknown>;

function object(value: unknown): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CloudError('INVALID_ARGUMENT', 'Expected a JSON object');
  }
  return value as Body;
}

function field(data: Body, key: string) {
  const value = data[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid ' + key);
  }
  return value;
}

function optional<K extends string>(data: Body, key: K) {
  return key in data ? { [key]: field(data, key) } as Record<K, string> : {};
}

function visibility(data: Body) {
  const value = field(data, 'visibility');
  if (value === 'team' || value === 'private' || value === 'workspace') return value;
  throw new CloudError('INVALID_ARGUMENT', 'Invalid visibility');
}

async function respond(action: () => Promise<unknown>, status = 200) {
  try {
    return Response.json(await action(), { status });
  } catch (error) {
    if (error instanceof CloudError) return Response.json(error.toJSON(), { status: error.status });
    throw error;
  }
}

async function respondBinary(action: () => Promise<Response>) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof CloudError) return Response.json(error.toJSON(), { status: error.status });
    throw error;
  }
}

function respondHtml(action: () => Promise<string>) {
  return respondBinary(async () => new Response(await action(), {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox allow-scripts; default-src 'self' 'unsafe-inline' data: https:;",
    },
  }));
}

// Bind to request-scoped auth. The router supplies path parameters separately from parsed JSON.
export function createCollabHandlers(deps: CollabDeps) {
  return {
    listTemplates: () => respond(() => listTemplateSummaries(deps)),
    getTemplatePreview: (templateId: string) => respondHtml(async () => {
      if (deps.loadTemplates) {
        const found = (await deps.loadTemplates()).find(item => item.templateId === templateId);
        const entry = found?.files.find(f => f.path === found.entryPath) ?? found?.files[0];
        if (!entry) throw new CloudError('NOT_FOUND', 'Template not found');
        return entry.content;
      }
      return readBundledTemplatePreviewHtml(templateId, deps.designTemplatesDir);
    }),
    listDesignSystems: () => respond(async () => listBundledDesignSystems(deps.designSystemsDir)),
    getDesignSystem: (id: string) => respond(async () => getBundledDesignSystem(id, deps.designSystemsDir)),
    getDesignSystemPreview: (id: string, page: string) => respondHtml(async () =>
      readBundledDesignSystemPreviewHtml(id, page, deps.designSystemsDir)),
    listWorkspaceProjects: (workspaceId: string) => respond(() => listWorkspaceProjects(deps, { workspaceId })),
    createProjectFromTemplate: (workspaceId: string, json: unknown) => respond(() => {
      const data = object(json);
      return createProjectFromTemplate(deps, {
        workspaceId, templateId: field(data, 'templateId'), requestId: field(data, 'requestId'),
        ...optional(data, 'title'), ...optional(data, 'designSystemId'),
        ...('visibility' in data && { visibility: visibility(data) }),
      });
    }, 201),
    getProjectDetail: (ref: ProjectRef) => respond(() => getProjectDetail(deps, ref)),
    getProjectShelfBinding: (ref: ProjectRef) => respond(() => getProjectShelfBinding(deps, ref)),
    renameProject: (ref: ProjectRef, json: unknown) => respond(() => {
      const data = object(json);
      if (Object.keys(data).some(key => key !== 'workspaceId' && key !== 'title')) {
        throw new CloudError('INVALID_ARGUMENT', 'Only title can be changed');
      }
      return renameProject(deps, ref, field(data, 'title'));
    }),
    updateProjectVisibility: (ref: ProjectRef, json: unknown) => respond(() =>
      updateProjectVisibility(deps, { ...ref, visibility: visibility(object(json)) })),
    forkProject: (ref: ProjectRef, json: unknown) => respond(() => {
      const data = object(json);
      return forkProject(deps, {
        ...ref, requestId: field(data, 'requestId'), ...optional(data, 'title'),
        ...optional(data, 'destinationWorkspaceId'), ...optional(data, 'sourceVersionId'),
      });
    }, 201),
    listComments: (ref: ProjectRef) => respond(() => listComments(deps, ref)),
    createComment: (ref: ProjectRef, json: unknown) => respond(() => {
      const data = object(json);
      return createComment(deps, {
        ...ref, body: field(data, 'body'), ...optional(data, 'filePath'),
        ...('anchor' in data && { anchor: object(data.anchor) }),
        ...('previewDataUrl' in data && { previewDataUrl: data.previewDataUrl }),
      });
    }, 201),
    getCommentPreview: (ref: ProjectRef & { commentId: string }, headOnly = false) => respondBinary(async () => {
      const preview = await getCommentPreview(deps, ref);
      const headers: Record<string, string> = {
        'Content-Type': preview.contentType,
        'Content-Length': String(preview.body.length),
        'Cache-Control': 'private, no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
        ...(preview.contentType.startsWith('image/svg+xml') && {
          'Content-Security-Policy': "sandbox; default-src 'none'",
        }),
        ...(preview.slideIndex !== undefined && {
          'X-OpenDesign-Slide-Index': String(preview.slideIndex),
        }),
      };
      return new Response(headOnly ? null : new Uint8Array(preview.body), { status: 200, headers });
    }),
    updateComment: (ref: ProjectRef & { commentId: string }, json: unknown) => respond(() => {
      const data = object(json);
      const status = data.status;
      if (status !== undefined && !isDesignCommentStatus(status)) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid comment status');
      }
      return updateComment(deps, {
        ...ref, ...optional(data, 'body'), ...(status !== undefined && { status }),
      });
    }),
    batchUpdateCommentsStatus: (ref: ProjectRef, json: unknown) => respond(() => {
      const data = object(json);
      const status = data.status;
      if (!isDesignCommentStatus(status)) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid comment status');
      }
      if (!Array.isArray(data.commentIds)) {
        throw new CloudError('INVALID_ARGUMENT', 'commentIds must be an array');
      }
      return batchUpdateCommentsStatus(deps, {
        ...ref,
        commentIds: data.commentIds as string[],
        status,
      });
    }),
    deleteComment: (ref: ProjectRef & { commentId: string }) => respond(() => deleteComment(deps, ref)),
  };
}
