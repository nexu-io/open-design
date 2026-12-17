import type { IncomingHttpHeaders } from 'node:http';
import type { AuthorizeDesign } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';
import { validId } from './design-authorize.js';

function selected(values: readonly unknown[]): string | undefined {
  let result: string | undefined;
  for (const value of values) {
    if (value === undefined) continue;
    if (!validId(value) || value.includes(',')) throw new CloudError('INVALID_ARGUMENT', 'Invalid workspace selection');
    if (result !== undefined && result !== value) {
      throw new CloudError('WORKSPACE_FORBIDDEN', 'Conflicting workspace selection');
    }
    result = value;
  }
  return result;
}

export function selectedWorkspace(headers: IncomingHttpHeaders, params: URLSearchParams, body?: unknown) {
  return selected([headers['x-od-workspace-id'], headers['x-workspace-id'], ...params.getAll('workspaceId'),
    body && typeof body === 'object' && 'workspaceId' in body ? body.workspaceId : undefined]);
}

// Only trusted handlers can select an additional destination for a move receipt.
// Preserve the original membership across rechecks made under a database lock.
export function bindSelection(authorize: AuthorizeDesign, headers: IncomingHttpHeaders,
  params: URLSearchParams): AuthorizeDesign {
  let workspace = selectedWorkspace(headers, params);
  let member = selected([headers['x-od-workspace-member-id'], ...params.getAll('workspaceMemberId')]);
  return async input => {
    const receipt = input.sourceWorkspaceId !== undefined;
    if (receipt && (input.operation !== 'workspace.read' || !workspace || input.sourceWorkspaceId !== workspace)) {
      throw new CloudError('WORKSPACE_FORBIDDEN', 'Invalid receipt workspace');
    }
    workspace = selected([workspace, input.sourceWorkspaceId ?? input.workspaceId]);
    const expectedMemberId = receipt ? input.expectedMemberId : selected([member, input.expectedMemberId]);
    const grant = await authorize(expectedMemberId ? { ...input, expectedMemberId } : input);
    if (grant.context.workspaceId !== input.workspaceId ||
        (expectedMemberId && grant.context.workspaceMemberId !== expectedMemberId)) {
      throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace membership changed');
    }
    if (!receipt) member = grant.context.workspaceMemberId;
    return grant;
  };
}
