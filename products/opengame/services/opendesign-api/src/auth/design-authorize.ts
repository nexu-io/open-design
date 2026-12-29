import type {
  AuthorizeDesign, DesignAccessRequest, DesignAuthContext, DesignBillingScope,
} from './design-auth-context.js';

const statuses = {
  INVALID_ARGUMENT: 400, UNAUTHORIZED: 401, WORKSPACE_FORBIDDEN: 403, FORBIDDEN: 403,
  INSUFFICIENT_SCOPE: 403, PROJECT_NOT_FOUND: 404, NOT_FOUND: 404,
  QUOTA_EXCEEDED: 429, AUTH_UNAVAILABLE: 503, SERVICE_UNAVAILABLE: 503,
} as const;

export class DesignAccessError extends Error {
  readonly applied = false;
  constructor(readonly code: keyof typeof statuses, message: string, readonly status: number = statuses[code]) {
    super(message);
    this.name = 'DesignAccessError';
  }
}

/** Server-authenticated subject and credential ceiling. Never deserialize this object from the request. */
export interface DesignPrincipal {
  authUserId: string;
  appUserId: string;
  workspaceId: string;
  allows: (operation: DesignAccessRequest) => boolean;
}

export interface DesignAuthority {
  membership(principal: DesignPrincipal, workspaceId: string): Promise<DesignAuthContext>;
  preflight(principal: DesignPrincipal, scope: DesignBillingScope): Promise<void>;
}

export interface DesignResources {
  project(workspaceId: string, projectId: string): Promise<{
    ownerMemberId: string;
    visibility: 'private' | 'team';
    mode: 'editable' | 'archived';
  } | null>;
  commentAuthor(workspaceId: string, projectId: string, commentId: string): Promise<string | null>;
  memberRole?(workspaceId: string, memberId: string): Promise<DesignAuthContext['role'] | null>;
}

export function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value &&
    value !== '.' && value !== '..' && !/[\x00-\x1f\x7f]/.test(value);
}

function requireId(id: unknown): asserts id is string {
  if (!validId(id)) throw new DesignAccessError('INVALID_ARGUMENT', 'Missing or invalid resource ID');
}

function requirePermission(allowed: boolean): asserts allowed {
  if (!allowed) throw new DesignAccessError('FORBIDDEN', 'Operation not permitted');
}

function requireWrite(context: DesignAuthContext) {
  if (context.effectiveWriteAccess === 'unknown') throw new DesignAccessError('AUTH_UNAVAILABLE', 'Write access unavailable');
  requirePermission(context.effectiveWriteAccess === 'writable');
}

/** Bind once per authenticated request. Rebind queued work to the original authenticated user. */
export function createDesignAuthorize(
  principal: DesignPrincipal, authority: DesignAuthority, resources: DesignResources,
): AuthorizeDesign {
  const actor = Object.freeze({ ...principal });
  async function membership(workspaceId: string, expectedMemberId?: string) {
    const current = await authority.membership(actor, workspaceId);
    if (current.workspaceId !== workspaceId || current.appUserId !== actor.appUserId ||
        !validId(current.workspaceMemberId) ||
        (expectedMemberId !== undefined && current.workspaceMemberId !== expectedMemberId)) {
      throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Workspace membership changed');
    }
    return current;
  }

  return async input => {
    const request = Object.freeze({ ...input });
    const { workspaceId, action } = request;
    requireId(workspaceId);
    if (!validId(actor.appUserId) || !validId(actor.authUserId)) {
      throw new DesignAccessError('UNAUTHORIZED', 'Sign in to continue');
    }
    if (actor.workspaceId !== workspaceId) throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Workspace mismatch');
    if (actor.allows(request) !== true) throw new DesignAccessError('INSUFFICIENT_SCOPE', 'Credential scope denied');
    const context = await membership(workspaceId, request.expectedMemberId);
    const { role, workspaceMemberId, appUserId } = context;
    let destination: DesignAuthContext | null = null;
    let billing: DesignBillingScope | null = null;

    async function checkProject(projectId: string, access: 'read' | 'collaborate' | 'edit') {
      requireId(projectId);
      const project = await resources.project(workspaceId, projectId);
      const owner = project?.ownerMemberId === workspaceMemberId;
      if (!project || (!owner && !(project.visibility === 'team' && context.workspaceType === 'team'))) {
        throw new DesignAccessError('PROJECT_NOT_FOUND', 'Project not found');
      }
      if (access !== 'read') requirePermission(project.mode === 'editable');
      if (access === 'edit') requirePermission(owner);
      return owner;
    }

    switch (request.action) {
      case 'workspace.read': break;
      case 'project.read': case 'project.preview': case 'project.export':
        await checkProject(request.projectId, 'read');
        break;
      case 'billing.manage':
        requirePermission(role === 'owner');
        break;
      case 'project.create': requireWrite(context); break;
      case 'project.write': case 'project.publish': case 'project.restoreVersion':
        requireWrite(context);
        await checkProject(request.projectId, 'edit');
        break;
      case 'project.comment':
        requireWrite(context);
        await checkProject(request.projectId, 'collaborate');
        break;
      case 'comment.manage': {
        requireWrite(context);
        requireId(request.commentId);
        const owner = await checkProject(request.projectId, 'collaborate');
        const author = await resources.commentAuthor(workspaceId, request.projectId, request.commentId);
        if (!author) throw new DesignAccessError('NOT_FOUND', 'Comment not found');
        requirePermission(owner || author === workspaceMemberId);
        break;
      }
      case 'project.fork': case 'project.move':
        requireWrite(context);
        requireId(request.destinationWorkspaceId);
        await checkProject(request.projectId, action === 'project.move' ? 'edit' : 'collaborate');
        destination = request.destinationWorkspaceId === workspaceId ? context : await membership(request.destinationWorkspaceId);
        requireWrite(destination);
        if (action === 'project.move') requirePermission(destination.workspaceType !== context.workspaceType);
        break;
      case 'invite.send':
        requireWrite(context);
        requirePermission(request.role === 'member' || (request.role === 'admin' && role === 'owner'));
        break;
      case 'invite.manage':
        requireWrite(context);
        requirePermission(role === 'owner' || role === 'admin');
        break;
      case 'member.remove': case 'member.changeRole': {
        requireWrite(context);
        requireId(request.targetMemberId);
        requirePermission(request.targetMemberId !== workspaceMemberId &&
          (role === 'owner' || (action === 'member.remove' && role === 'admin')));
        const target = await resources.memberRole?.(workspaceId, request.targetMemberId);
        requirePermission(target === 'member' || (target === 'admin' && role === 'owner'));
        break;
      }
      case 'pilot.start': case 'media.generate':
        requireWrite(context);
        requireId(request.requestId);
        if (request.projectId !== null) await checkProject(request.projectId, 'edit');
        billing = { appUserId, workspaceId, workspaceMemberId, requestId: request.requestId };
        await authority.preflight(actor, billing);
        break;
      default: throw new DesignAccessError('INVALID_ARGUMENT', 'Unsupported operation');
    }
    return { context, request, destination, billing };
  };
}

/** Translate into the caller's error class so HTTP handlers preserve status and never expose raw upstream errors. */
export function withAccessErrors(authorize: AuthorizeDesign, map: (failure: DesignAccessError) => Error): AuthorizeDesign {
  return async request => {
    try {
      return await authorize(request);
    } catch (error) {
      throw map(error instanceof DesignAccessError ? error :
        new DesignAccessError('SERVICE_UNAVAILABLE', 'Access check unavailable'));
    }
  };
}
