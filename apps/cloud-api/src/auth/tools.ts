import type { Queryable } from '../db/types.js';
import { adaptContractAAuthorizer } from '../contracts/auth.js';
import { recordAgentChange, type AgentChangeInput, type WriteDeps } from '../write/index.js';
import type { DesignPilotCredential } from './pilot.js';
import type { DesignAccessGrant, DesignAccessRequest } from './design-auth-context.js';
import {
  createDesignAuthorize, DesignAccessError, validId,
  type DesignAuthority, type DesignResources,
} from './design-authorize.js';

type ToolAction = 'project.read' | 'project.preview' | 'project.write' | 'project.export'
  | 'project.restoreVersion' | 'project.comment' | 'comment.manage';

/** Server registration plus the original turn's authenticated subject and selected resource. */
export type DesignToolBinding = Readonly<{
  tool: string;
  credentialId: string;
  credentialRevision: string;
  authUserId: string;
  appUserId: string;
  workspaceId: string;
  workspaceMemberId: string;
  projectId: string;
} & ({ source: 'mcp'; credentialKind: 'mcp' } | { source: 'builtin'; credentialKind: 'session' })
  & ({ action: Exclude<ToolAction, 'comment.manage'> } | { action: 'comment.manage'; commentId: string })>;

export interface DesignToolHost {
  /** Revalidate the original credential, including expiration and revocation, never the active tab. */
  resolveCredential(credentialId: string, workspaceId: string, kind: DesignPilotCredential['credentialKind']): Promise<(DesignPilotCredential & {
    allowsTool(source: DesignToolBinding['source'], tool: string, request: DesignAccessRequest): boolean;
  }) | null>;
  authority: DesignAuthority;
  resources: DesignResources;
  transactionResources?: (tx: Queryable) => DesignResources;
}

function denied(): never {
  throw new DesignAccessError('INSUFFICIENT_SCOPE', 'Tool scope denied');
}

/**
 * Bind each attachment separately. The host chooses the action from the registered handler,
 * never the tool arguments. Callbacks run on the server and must not return grants to clients.
 */
export function bindDesignTool(host: DesignToolHost, binding: DesignToolBinding) {
  const { source, tool, action, authUserId, appUserId, workspaceId, workspaceMemberId, projectId } = binding;
  const { credentialKind, credentialId, credentialRevision } = binding;
  const commentId = action === 'comment.manage' ? binding.commentId : undefined;
  const target = { workspaceId, projectId, expectedMemberId: workspaceMemberId };

  async function check(operation: ToolAction, db?: Queryable): Promise<DesignAccessGrant> {
    if (!(source === 'mcp' && credentialKind === 'mcp' || source === 'builtin' && credentialKind === 'session') ||
        ![tool, credentialId, credentialRevision, authUserId, appUserId, workspaceId, workspaceMemberId, projectId].every(validId)) denied();
    let request: DesignAccessRequest;
    switch (operation) {
      case 'project.read': case 'project.preview': case 'project.write': case 'project.export':
      case 'project.restoreVersion': case 'project.comment':
        request = { ...target, action: operation };
        break;
      case 'comment.manage':
        if (!validId(commentId)) denied();
        request = { ...target, action: operation, commentId };
        break;
      default: return denied();
    }
    const principal = await host.resolveCredential(credentialId, workspaceId, credentialKind);
    if (!principal || principal.credentialKind !== credentialKind ||
        principal.credentialId !== credentialId || principal.credentialRevision !== credentialRevision ||
        principal.authUserId !== authUserId || principal.appUserId !== appUserId) {
      throw new DesignAccessError('UNAUTHORIZED', 'Tool identity unavailable');
    }
    if (principal.workspaceId !== workspaceId || typeof principal.allows !== 'function' ||
        principal.allowsTool?.(source, tool, Object.freeze(request)) !== true) denied();
    return createDesignAuthorize({ authUserId, appUserId, workspaceId, allows: op => principal.allows(op) },
      host.authority, db && host.transactionResources ? host.transactionResources(db) : host.resources)(request);
  }

  return {
    /** A listing is a hint only. Surface authority outages rather than silently hiding tools. */
    async visible() {
      try {
        await check(action);
        return true;
      } catch (error) {
        if (error instanceof DesignAccessError && error.status < 500) return false;
        throw error;
      }
    },
    async run<T>(execute: (grant: DesignAccessGrant) => Promise<T>) {
      return execute(await check(action));
    },
    async mount<T>(access: 'ro' | 'rw', attach: (grant: DesignAccessGrant, mode: 'ro' | 'rw') => Promise<T>) {
      if (access !== 'ro' && access !== 'rw') denied();
      if (action !== 'project.write' && !(action === 'project.read' && access === 'ro')) denied();
      // Reading the full tree is distinct from editing it. Recheck write last for writable mounts.
      if (access === 'ro' && action === 'project.write') await check(action);
      const read = await check('project.read');
      return attach(access === 'ro' ? read : await check('project.write'), access);
    },
    async preview<T>(render: (grant: DesignAccessGrant) => Promise<T>) {
      if (action !== 'project.preview') denied();
      return render(await check('project.preview'));
    },
    /** Record a trusted Shelf receipt through domain 3. Guard the actual commit with run() too. */
    async writeback(deps: Omit<WriteDeps, 'authorize'>, receipt: AgentChangeInput) {
      const input = { ...receipt };
      if (action !== 'project.write' || !validId(input.requestId) ||
          input.workspaceId !== workspaceId || input.projectId !== projectId) denied();
      await check('project.write');
      const authorize: WriteDeps['authorize'] = access => adaptContractAAuthorizer(async request => {
        if (request.action !== 'project.write' || request.workspaceId !== workspaceId ||
            request.projectId !== projectId) denied();
        return check('project.write', access.db);
      })(access);
      return recordAgentChange({ ...deps, authorize }, input);
    },
  };
}
