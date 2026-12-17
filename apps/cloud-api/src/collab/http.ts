import { CloudError } from '../contracts/errors.js';
import { createComment, deleteComment, listComments, updateComment } from './comments.js';
import {
  createProjectFromTemplate, forkProject, getProjectDetail, listWorkspaceProjects,
  updateProjectVisibility, type CollabDeps, type ProjectRef,
} from './projects.js';
import { listTemplates } from './templates.js';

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

// Bind to request-scoped auth. The router supplies path parameters separately from parsed JSON.
export function createCollabHandlers(deps: CollabDeps) {
  return {
    listTemplates: () => respond(() => listTemplates(deps)),
    listWorkspaceProjects: (workspaceId: string) => respond(() => listWorkspaceProjects(deps, { workspaceId })),
    createProjectFromTemplate: (workspaceId: string, json: unknown) => respond(() => {
      const data = object(json);
      return createProjectFromTemplate(deps, {
        workspaceId, templateId: field(data, 'templateId'), requestId: field(data, 'requestId'),
        ...optional(data, 'title'), ...('visibility' in data && { visibility: visibility(data) }),
      });
    }, 201),
    getProjectDetail: (ref: ProjectRef) => respond(() => getProjectDetail(deps, ref)),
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
      });
    }, 201),
    updateComment: (ref: ProjectRef & { commentId: string }, json: unknown) => respond(() => {
      const data = object(json);
      const status = data.status;
      if (status !== undefined && status !== 'open' && status !== 'resolved') {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid comment status');
      }
      return updateComment(deps, {
        ...ref, ...optional(data, 'body'), ...(status !== undefined && { status }),
      });
    }),
    deleteComment: (ref: ProjectRef & { commentId: string }) => respond(() => deleteComment(deps, ref)),
  };
}
