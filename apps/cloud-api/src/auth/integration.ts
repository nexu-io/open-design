import type { CheckPlatformSource } from './platform-session.js';
import { createPrivatePreview } from './private-preview.js';
import { transferRemovedMemberProjects } from '../collab/transfer.js';
import type { TransactionalDb } from '../db/types.js';
import { createAmrAuthority } from './amr-authority.js';
import { createMcpCredentials, revokeMemberCredentials } from './mcp-credentials.js';
import { createRemovalReconciler } from './member-removals.js';
import type { MemberChange } from './members.js';
import { createDesignMetering } from './metering.js';
import { createBrowserPilotResolver, createDesignPilot } from './pilot.js';
import { createProjectAccess } from './project-access.js';
import {
  bindDesignTool, createBuiltinToolResolver, type BuiltinToolBinding, type BuiltinToolPolicy,
  type DesignToolBinding, type DesignToolHost,
} from './tools.js';

/** Trusted worker entry points. No HTTP handler can supply a credential resolver or a member event. */
export function createDesignIntegration(env: NodeJS.ProcessEnv, db: TransactionalDb, fetcher?: typeof fetch,
  checkPlatform?: CheckPlatformSource) {
  const origin = env.AMR_API_INTERNAL_URL || env.OPENDESIGN_API_URL;
  const internalToken = env.OPENDESIGN_INTERNAL_API_TOKEN || env.OPENDESIGN_S2S_API_KEY;
  const serviceToken = env.OPENDESIGN_PILOT_SERVICE_TOKEN;
  const authority = origin && internalToken
    ? createAmrAuthority({ origin, internalToken, ...(fetcher && { fetcher }) })
    : undefined;
  const resources = createProjectAccess(db);
  const mcpCredentials = authority && (env.AUTH_MODE || 'oidc') === 'oidc' && env.DESIGN_EXTERNAL_MCP_ENABLED === 'true'
    ? createMcpCredentials({ db, authority, resources }) : undefined;
  const secret = env.DESIGN_PRIVATE_PREVIEW_SECRET;
  const preview = authority && secret ? createPrivatePreview({ db, authority, secret, ...(checkPlatform && { checkPlatform }) }) : undefined;
  const pilot = origin && internalToken && authority
    ? createDesignPilot({
      authority, resources, resolveCredential: createBrowserPilotResolver(db, checkPlatform),
      metering: createDesignMetering({
        origin, internalToken, ...(serviceToken && { serviceToken }), ...(fetcher && { fetcher }),
      }),
    }) : undefined;

  async function onMemberChange(event: MemberChange) {
    // AMR already applied the change. Never encourage the caller to replay a completed removal.
    if (mcpCredentials && event.memberChange === 'removed') {
      await revokeMemberCredentials(db, event.workspaceId, event.memberId, event.appUserId)
        .catch(() => console.warn('MCP credential revocation needs reconciliation'));
    }
    if (event.memberChange === 'removed') {
      // A standalone replica can receive removals for sessions issued by a mounted peer.
      try {
        await db.query(`UPDATE design_platform_sessions SET revoked_at = NOW() WHERE workspace_id = $1
          AND workspace_member_id = $2 AND app_user_id = $3 AND revoked_at IS NULL`,
        [event.workspaceId, event.memberId, event.appUserId]);
      } catch (error) {
        // A standalone deployment may still be rolling forward to migration 0012.
        if (env.DESIGN_PLATFORM_VERIFIER_FILE || checkPlatform ||
            !(error instanceof Error && 'code' in error && error.code === '42P01')) throw error;
      }
    }
    const checked = await pilot?.revocation.handle(event);
    if (checked && (checked.cancelFailed || checked.unavailable)) {
      console.warn('Task cancellation needs reconciliation');
    }
    if (event.memberChange !== 'removed') return;
    if (!event.ownerAppUserId || !event.ownerMemberId) {
      console.warn('Project transfer requires confirmed owner information');
      return;
    }
    await transferRemovedMemberProjects(db, event);
  }

  function bindTool(binding: DesignToolBinding, resolveCredential: DesignToolHost['resolveCredential']) {
    if (!authority) throw new Error('AMR authority required');
    return bindDesignTool({ authority, resources, transactionResources: createProjectAccess, resolveCredential }, binding);
  }

  function bindBuiltinTool(binding: BuiltinToolBinding, policy: BuiltinToolPolicy) {
    return bindTool(binding, createBuiltinToolResolver(db, policy));
  }

  // Resolve the hook at delivery time so the runtime's persistent Pilot cleanup runs first.
  const integration = {
    ...(mcpCredentials && { mcpCredentials }),
    checkPlatform, pilot, preview, bindTool, bindBuiltinTool, onMemberChange,
    reconcileMemberRemovals: createRemovalReconciler(db, authority, (event): Promise<void> => integration.onMemberChange(event)),
  };
  return integration;
}
