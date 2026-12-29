import { recordPlatformRemoval, revokePlatformSessions, type CheckPlatformSource } from './platform-session.js';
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
  checkPlatform?: CheckPlatformSource, checkOpenGameSession?: (sessionId: string) => Promise<boolean>) {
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
  const preview = (authority || checkOpenGameSession) && secret
    ? createPrivatePreview({
        db,
        ...(authority && { authority }),
        secret,
        ...(checkPlatform && { checkPlatform }),
        ...(checkOpenGameSession && { checkOpenGameSession }),
      })
    : undefined;
  const pilot = origin && internalToken && authority
    ? createDesignPilot({
      authority, resources, resolveCredential: createBrowserPilotResolver(db, checkPlatform, checkOpenGameSession),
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
    let unrecorded: unknown;
    if (event.memberChange === 'removed') {
      // A standalone replica may share the database with a mounted peer.
      let recorded = false;
      try {
        await recordPlatformRemoval(db, event);
        recorded = true;
      } catch (error) {
        if (env.DESIGN_PLATFORM_VERIFIER_FILE || checkPlatform ||
            !(error instanceof Error && 'code' in error && error.code === '42P01')) {
          console.warn('Platform member removal needs redelivery');
          unrecorded = error;
        }
      }
      // Also close existing bindings on a standalone replica still at migration 0012.
      await revokePlatformSessions(db, event, recorded)
        .catch(() => console.warn('Platform session revocation pending'));
    }
    const checked = await pilot?.revocation.handle(event);
    if (checked && (checked.cancelFailed || checked.unavailable)) {
      console.warn('Task cancellation needs reconciliation');
    }
    if (event.memberChange !== 'removed') return;
    if (!event.ownerAppUserId || !event.ownerMemberId) {
      console.warn('Project transfer requires confirmed owner information');
    } else {
      await transferRemovedMemberProjects(db, event);
    }
    // The trusted event source must retry an unrecorded removal, never the AMR mutation.
    if (unrecorded) throw unrecorded;
  }

  function bindTool(binding: DesignToolBinding, resolveCredential: DesignToolHost['resolveCredential']) {
    if (!authority) throw new Error('AMR authority required');
    return bindDesignTool({ authority, resources, transactionResources: createProjectAccess, resolveCredential }, binding);
  }

  function bindBuiltinTool(binding: BuiltinToolBinding, policy: BuiltinToolPolicy) {
    return bindTool(binding, createBuiltinToolResolver(db, policy, checkPlatform, checkOpenGameSession));
  }

  // Resolve the hook at delivery time so the runtime's persistent Pilot cleanup runs first.
  const integration = {
    ...(mcpCredentials && { mcpCredentials }),
    checkPlatform, pilot, preview, bindTool, bindBuiltinTool, onMemberChange,
    reconcileMemberRemovals: createRemovalReconciler(db, authority, (event): Promise<void> => integration.onMemberChange(event)),
  };
  return integration;
}
