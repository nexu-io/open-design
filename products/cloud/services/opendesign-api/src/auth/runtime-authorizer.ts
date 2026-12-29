import { adaptContractAAuthorizer, type AuthorizeDesign, type DesignAuthContext, type DesignAccessRequest } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';
import type { Queryable } from '../db/types.js';
import { createAmrAuthority } from './amr-authority.js';
import { AuthError } from './common.js';
import { createDesignAuthorize, DesignAccessError, validId } from './design-authorize.js';
import type { Identity } from './identity.js';
import { createProjectAccess } from './project-access.js';
import type { BrowserWorkspaceLookup } from './routes.js';

async function lookup(resolve: BrowserWorkspaceLookup, workspaceId: string) {
  try {
    return await resolve(workspaceId);
  } catch (error) {
    if (error instanceof AuthError && error.status === 401) throw new DesignAccessError('UNAUTHORIZED', 'Authentication required');
    if (error instanceof AuthError && error.status === 403) throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Access denied');
    throw new DesignAccessError('AUTH_UNAVAILABLE', 'Cannot verify workspace membership');
  }
}

function membership(identity: Identity, workspaceId: string): DesignAuthContext {
  const ws = identity.workspace;
  if (!ws || ws.workspaceId !== workspaceId || !validId(ws.workspaceMemberId) ||
      !['active', 'billing_past_due', 'locked'].includes(ws.lifecycleState)) {
    throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Current membership required');
  }
  const { workspaceMemberId, workspaceType, role, lifecycleState, effectiveWriteAccess } = ws;
  const displayName = typeof identity.name === 'string' ? identity.name.trim() : '';
  return {
    ...(displayName && { displayName }), ...(identity.image && { avatarUrl: identity.image }),
    appUserId: identity.appUserId, workspaceId, workspaceMemberId, workspaceType, role, membershipVersion: null,
    effectiveWriteAccess: lifecycleState === 'locked' ? 'read_only' : effectiveWriteAccess,
  };
}

const unavailable: Queryable = {
  async query() { throw new DesignAccessError('SERVICE_UNAVAILABLE', 'Project access unavailable'); },
};

/** Only the verified browser session has this credential ceiling. Re-resolve it for each operation. */
export function browserAuthorizer(
  resolve: BrowserWorkspaceLookup,
  env: NodeJS.ProcessEnv,
  db?: Queryable,
  fetcher?: typeof fetch,
): AuthorizeDesign {
  async function authorizeBrowser(input: DesignAccessRequest) {
    const { workspaceId, project } = input;
    if (!validId(workspaceId)) throw new DesignAccessError('INVALID_ARGUMENT', 'Workspace required');
    if (project?.workspaceId !== undefined && project.workspaceId !== workspaceId) {
      throw new DesignAccessError('PROJECT_NOT_FOUND', 'Project not found');
    }
    const current = await lookup(resolve, workspaceId);
    const source = membership(current, workspaceId);
    const resources = createProjectAccess(input.db ?? db ?? unavailable);
    const check = createDesignAuthorize({
      authUserId: current.authUserId, appUserId: current.appUserId, workspaceId,
      allows: request => request.workspaceId === workspaceId,
    }, {
      async membership(actor, id) {
        if (id === workspaceId) return source;
        const identity = await lookup(resolve, id);
        if (identity.authUserId !== actor.authUserId) throw new DesignAccessError('UNAUTHORIZED', 'Account changed');
        return membership(identity, id);
      },
      async preflight(actor, scope) {
        const origin = env.AMR_API_INTERNAL_URL || env.OPENDESIGN_API_URL;
        const internalToken = env.OPENDESIGN_INTERNAL_API_TOKEN || env.OPENDESIGN_S2S_API_KEY;
        if (!origin || !internalToken) {
          if (env.AUTH_MODE === 'dev' && env.ALLOW_INSECURE_DEV_AUTH === 'true') return;
          throw new DesignAccessError('SERVICE_UNAVAILABLE', 'Billing unavailable');
        }
        await createAmrAuthority({ origin, internalToken, ...(fetcher && { fetcher }) }).preflight(actor, scope);
      },
    }, resources);
    const authorize = adaptContractAAuthorizer(check);
    if (input.operation !== 'share.stop') return authorize(input);

    // Emergency stop checks workspace membership plus the stored owner, even on private projects.
    const projectId = project?.projectId;
    if (!validId(projectId)) throw new DesignAccessError('INVALID_ARGUMENT', 'Project required');
    const stored = await resources.project(workspaceId, projectId);
    if (!stored) throw new DesignAccessError('PROJECT_NOT_FOUND', 'Project not found');
    return authorize({ ...input, project: { projectId, workspaceId, ownerMemberId: stored.ownerMemberId,
      visibility: stored.visibility, projectMode: stored.mode } });
  }

  return async input => {
    try {
      return await authorizeBrowser(input);
    } catch (error) {
      if (error instanceof CloudError) throw error;
      if (error instanceof DesignAccessError) throw new CloudError(error.code, error.message, { status: error.status });
      throw new CloudError('SERVICE_UNAVAILABLE', 'Access check unavailable');
    }
  };
}
