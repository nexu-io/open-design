import { CloudError } from './errors.js';

export type AmrWorkspaceRole = 'owner' | 'admin' | 'member';
export type EffectiveWriteAccess = 'writable' | 'read_only' | 'unknown';
export type ProjectVisibility = 'private' | 'team';

export function normalizeVisibility(input: ProjectVisibility | 'workspace'): ProjectVisibility {
  return input === 'workspace' ? 'team' : input;
}

export interface DesignAuthContext {
  appUserId: string;
  workspaceId: string;
  workspaceMemberId: string;
  workspaceType: 'personal' | 'team';
  role: AmrWorkspaceRole;
  effectiveWriteAccess: EffectiveWriteAccess;
  membershipVersion: string | null;
}

export type DesignOperation =
  | 'workspace.read' | 'project.create' | 'invite.manage' | 'billing.manage'
  | 'invite.send' | 'member.remove' | 'member.changeRole'
  | 'project.read' | 'project.preview' | 'project.export' | 'project.comment'
  | 'project.write' | 'project.publish' | 'project.restoreVersion' | 'share.stop'
  | 'comment.manage' | 'project.fork' | 'project.move' | 'pilot.start' | 'media.generate';

export interface ProjectAccess {
  ownerMemberId: string;
  visibility: ProjectVisibility;
  projectMode?: 'editable' | 'archived';
}

export interface DesignAccessRequest {
  operation: DesignOperation;
  workspaceId: string;
  project?: ProjectAccess & { projectId?: string; workspaceId?: string };
  targetWorkspaceId?: string;
  commentId?: string;
  commentAuthorMemberId?: string;
  requestId?: string;
  expectedMemberId?: string;
}

export interface DesignBillingScope {
  workspaceId: string;
  appUserId: string;
  workspaceMemberId: string;
  requestId?: string;
}

export interface DesignAccessGrant {
  context: DesignAuthContext;
  targetContext?: DesignAuthContext;
  billingScope: DesignBillingScope;
}

export type AuthorizeDesign = (request: DesignAccessRequest) => Promise<DesignAccessGrant>;

/** Exact Domain 2 Contract A v1 request/grant types (`src/auth/design-auth-context.ts`). */
export type ContractADesignOperation =
  | { action: 'workspace.read' | 'project.create' | 'invite.manage' | 'billing.manage' }
  | { action: 'invite.send'; role: 'member' | 'admin' }
  | { action: 'member.remove' | 'member.changeRole'; targetMemberId: string }
  | { action: 'project.read' | 'project.preview' | 'project.export' | 'project.comment'
      | 'project.write' | 'project.publish' | 'project.restoreVersion'; projectId: string }
  | { action: 'comment.manage'; projectId: string; commentId: string }
  | { action: 'project.fork' | 'project.move'; projectId: string; destinationWorkspaceId: string }
  | { action: 'pilot.start' | 'media.generate'; projectId: string | null; requestId: string };

export type ContractADesignAccessRequest = Readonly<ContractADesignOperation & {
  workspaceId: string;
  expectedMemberId?: string;
}>;

export interface ContractADesignAccessGrant {
  readonly context: DesignAuthContext;
  readonly request: ContractADesignAccessRequest;
  readonly destination: DesignAuthContext | null;
  readonly billing: {
    readonly appUserId: string;
    readonly workspaceId: string;
    readonly workspaceMemberId: string;
    readonly requestId: string;
  } | null;
}

export type ContractAAuthorizeDesign = (request: ContractADesignAccessRequest) => Promise<ContractADesignAccessGrant>;

/** Bridge Domain 2's Contract A v1 `AuthorizeDesign` into Domain 3's storage & delivery services. */
export function adaptContractAAuthorizer(upstream: ContractAAuthorizeDesign): AuthorizeDesign {
  return async (req: DesignAccessRequest): Promise<DesignAccessGrant> => {
    const base = {
      workspaceId: req.workspaceId,
      ...(req.expectedMemberId !== undefined && { expectedMemberId: req.expectedMemberId }),
    };
    if (req.operation === 'share.stop') {
      const grant = await upstream({ ...base, action: 'workspace.read' });
      const { context } = grant;
      if (!req.project || (req.project.workspaceId !== undefined && req.project.workspaceId !== context.workspaceId)) {
        throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
      }
      if (!computeProjectCapabilities(context, req.project).canStopShare) {
        throw new CloudError('FORBIDDEN', 'Emergency share stop denied');
      }
      return {
        context,
        billingScope: {
          workspaceId: context.workspaceId,
          workspaceMemberId: context.workspaceMemberId,
          appUserId: context.appUserId,
        },
      };
    }

    const projectId = req.project?.projectId ?? '';
    let mapped: ContractADesignAccessRequest;
    switch (req.operation) {
      case 'workspace.read':
      case 'project.create':
      case 'invite.manage':
      case 'billing.manage':
        mapped = { ...base, action: req.operation };
        break;
      case 'project.read':
      case 'project.preview':
      case 'project.export':
      case 'project.comment':
      case 'project.write':
      case 'project.publish':
      case 'project.restoreVersion':
        mapped = { ...base, action: req.operation, projectId };
        break;
      case 'comment.manage':
        mapped = { ...base, action: 'comment.manage', projectId, commentId: req.commentId ?? '' };
        break;
      case 'project.fork':
      case 'project.move':
        mapped = {
          ...base,
          action: req.operation,
          projectId,
          destinationWorkspaceId: req.targetWorkspaceId ?? '',
        };
        break;
      case 'pilot.start':
      case 'media.generate':
        mapped = {
          ...base,
          action: req.operation,
          projectId: req.project ? projectId : null,
          requestId: req.requestId ?? '',
        };
        break;
      default:
        throw new CloudError('INVALID_ARGUMENT', `Unsupported operation in domain 3 adapter: ${req.operation}`);
    }

    const grant = await upstream(mapped);
    if (req.project?.projectMode === 'archived' && [
      'project.write', 'project.comment', 'comment.manage', 'project.fork', 'project.publish', 'project.restoreVersion',
    ].includes(req.operation)) {
      throw new CloudError('FORBIDDEN', 'Archived project is read-only');
    }
    const billing = grant.billing ?? grant.destination ?? grant.context;
    return {
      context: grant.context,
      ...(grant.destination && { targetContext: grant.destination }),
      billingScope: {
        workspaceId: billing.workspaceId,
        workspaceMemberId: billing.workspaceMemberId,
        appUserId: billing.appUserId,
        ...(grant.billing?.requestId && { requestId: grant.billing.requestId }),
      },
    };
  };
}

export interface ProjectCapabilities {
  canWrite: boolean;
  canComment: boolean;
  canFork: boolean;
  canRestoreVersion: boolean;
  canExport: boolean;
  canPublish: boolean;
  canStopShare: boolean;
  canManageProject: boolean;
}

function isTeamManager(ctx: DesignAuthContext) {
  return ctx.workspaceType === 'team' && (ctx.role === 'owner' || ctx.role === 'admin');
}

export function canModerateComments(ctx: DesignAuthContext, project: ProjectAccess) {
  const caps = computeProjectCapabilities(ctx, project);
  return caps.canComment && (caps.canManageProject || isTeamManager(ctx));
}

export function computeProjectCapabilities(ctx: DesignAuthContext, project: ProjectAccess): ProjectCapabilities {
  const owner = ctx.workspaceMemberId === project.ownerMemberId;
  const readable = owner || project.visibility === 'team';
  const writable = ctx.effectiveWriteAccess === 'writable';
  const editable = writable && project.projectMode !== 'archived';
  return {
    canWrite: owner && editable,
    canComment: readable && editable,
    canFork: readable && editable,
    canRestoreVersion: owner && editable,
    canExport: readable,
    canPublish: owner && editable,
    canStopShare: (owner || isTeamManager(ctx)) && ctx.effectiveWriteAccess !== 'unknown',
    canManageProject: owner && writable,
  };
}
