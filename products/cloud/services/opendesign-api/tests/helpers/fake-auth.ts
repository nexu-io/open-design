import {
  computeProjectCapabilities, type AuthorizeDesign, type DesignAuthContext,
} from '../../src/contracts/auth.js';
import { CloudError } from '../../src/contracts/errors.js';

// Fixtures represent the authenticated user's memberships, never caller-supplied roles.
export function createMockAuthorizeDesign(
  memberships: DesignAuthContext | readonly DesignAuthContext[],
): AuthorizeDesign {
  const contexts: readonly DesignAuthContext[] = Array.isArray(memberships) ? memberships : [memberships];
  function lookup(id: string) {
    const ctx = contexts.find(c => c.workspaceId === id && c.appUserId === contexts[0]?.appUserId);
    if (!ctx) throw new CloudError('WORKSPACE_FORBIDDEN', 'Missing workspace membership');
    return ctx;
  }

  return async ({ operation, workspaceId, project, targetWorkspaceId, commentAuthorMemberId }) => {
    const context = lookup(workspaceId);
    if (project?.workspaceId !== undefined && project.workspaceId !== workspaceId) {
      throw new CloudError('WORKSPACE_FORBIDDEN', 'Project belongs to another workspace');
    }
    const caps = project && computeProjectCapabilities(context, project);
    const writable = context.effectiveWriteAccess === 'writable';
    const manager = context.role === 'admin' || context.role === 'owner';
    const allowed = {
      'workspace.read': true,
      'project.create': writable,
      'invite.manage': writable && manager,
      'invite.send': writable && manager,
      'member.remove': writable && manager,
      'member.changeRole': writable && context.role === 'owner',
      'billing.manage': context.role === 'owner',
      'project.read': caps?.canExport,
      'project.preview': caps?.canExport,
      'project.export': caps?.canExport,
      'project.comment': caps?.canComment,
      'project.write': caps?.canWrite,
      'project.publish': caps?.canPublish,
      'project.restoreVersion': caps?.canRestoreVersion,
      'share.stop': caps?.canStopShare,
      'comment.manage': caps?.canComment &&
        (context.workspaceMemberId === commentAuthorMemberId || caps.canManageProject),
      'project.fork': caps?.canFork,
      'project.move': caps?.canWrite,
      'pilot.start': caps?.canWrite,
      'media.generate': project ? caps?.canWrite : writable,
    }[operation];
    if (!allowed) throw new CloudError('FORBIDDEN', 'Operation denied');

    let targetContext: DesignAuthContext | undefined;
    if (operation === 'project.fork' || operation === 'project.move') {
      if (!targetWorkspaceId) throw new CloudError('INVALID_ARGUMENT', 'Target workspace required');
      targetContext = lookup(targetWorkspaceId);
      if (targetContext.effectiveWriteAccess !== 'writable') {
        throw new CloudError('WORKSPACE_FORBIDDEN', 'Target workspace is not writable');
      }
    }
    const billing = targetContext ?? context;
    return {
      context, ...(targetContext && { targetContext }),
      billingScope: {
        workspaceId: billing.workspaceId, workspaceMemberId: billing.workspaceMemberId,
        appUserId: billing.appUserId,
      },
    };
  };
}
