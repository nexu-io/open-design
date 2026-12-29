import type { ProductId } from '../../shared/product-identity.ts';
import type { AmrIdentityClient } from '../auth/amr-identity.ts';
import type { AmrPilotSession } from '../auth/amr-pilot-auth.ts';
import { resolveCloudPilotWriteAccess } from '../auth/cloud-pilot-session.ts';
import type { AuthStore } from '../auth/store.ts';
import type { AmrWorkspaceRole, AuthContext, EffectiveWriteAccess } from '../contracts/auth.ts';
import { createAmrGatedBrainPort, type BillingPreflightBlockedEvent } from '../personal-agent/amr-billing.ts';
import { createHttpLlmBrainPort, resolveEnvLlmConfig } from '../personal-agent/llm-client.ts';
import type { PersonalAgentBrainPort } from '../personal-agent/types.ts';
import type { ChannelActorAction } from './router-helpers.ts';
import type { ChannelOwner, InboundChannelEvent } from './types.ts';

const PA_MODEL_ENV = ['OPEN', 'MOTION_PERSONAL_AGENT_MODEL'].join('');

export const CHANNEL_PILOT_SESSION_PREFIX = 'channel:';

export type ResolvedOwnerAmrIdentity = {
  authUserId?: string;
  appUserId: string;
  externalWorkspaceId: string;
  amrWorkspaceMemberId: string;
  amrWorkspaceRole: AmrWorkspaceRole;
  amrWorkspaceLifecycleState: string;
  effectiveWriteAccess: EffectiveWriteAccess;
};

export type OwnerAmrIdentityResolver = (
  owner: ChannelOwner,
) => Promise<ResolvedOwnerAmrIdentity | null>;

export type CreateOwnerAmrIdentityResolverOptions = {
  authStore: Pick<AuthStore, 'findMembership'>;
  amrIdentity?: Pick<AmrIdentityClient, 'lookupIdentity'>;
  authMode?: AuthContext['authMode'];
};

/**
 * Resolves a channel owner's canonical AMR identity tuple (`appUserId`, `externalWorkspaceId`,
 * `amrWorkspaceMemberId`, role, lifecycle state, and `effectiveWriteAccess`) using local
 * workspace membership and live `AmrIdentityClient.lookupIdentity`.
 *
 * Returns `null` when membership is missing, inactive, revoked, or lacks an AMR workspace mapping.
 * Transport/5xx lookup failures propagate so callers fail closed with 503.
 */
export function createOwnerAmrIdentityResolver(
  options: CreateOwnerAmrIdentityResolverOptions,
): OwnerAmrIdentityResolver {
  const { authStore, amrIdentity, authMode } = options;
  return async (owner) => {
    if (!amrIdentity) return null;
    if (authMode && authMode !== 'oidc') return null;

    // Web/Odi auth already projects the canonical AMR 4-tuple + authUserId onto AuthContext.
    // Reuse it directly only when complete (including authUserId, amrWorkspaceMemberId, and
    // server-verified effectiveWriteAccess); otherwise fall back to live lookupIdentity.
    if (
      owner.authUserId?.trim()
      && owner.appUserId?.trim()
      && owner.externalWorkspaceId?.trim()
      && owner.amrWorkspaceMemberId?.trim()
      && owner.effectiveWriteAccess !== undefined
    ) {
      return {
        authUserId: owner.authUserId.trim(),
        appUserId: owner.appUserId.trim(),
        externalWorkspaceId: owner.externalWorkspaceId.trim(),
        amrWorkspaceMemberId: owner.amrWorkspaceMemberId.trim(),
        amrWorkspaceRole: owner.amrWorkspaceRole ?? 'member',
        amrWorkspaceLifecycleState: owner.amrWorkspaceLifecycleState?.trim() || 'active',
        effectiveWriteAccess: owner.effectiveWriteAccess,
      };
    }

    const membership = await authStore.findMembership(owner.workspaceId, owner.ownerId);
    if (!membership || !membership.user.oidcSub) return null;

    const lookup = await amrIdentity.lookupIdentity(membership.user.oidcSub, {
      externalWorkspaceId: membership.workspace.externalWorkspaceId ?? undefined,
    });
    if (lookup.kind !== 'ok' || !lookup.data.active || !lookup.data.workspace) {
      return null;
    }

    const ws = lookup.data.workspace;
    if (!lookup.data.appUserId || !ws.workspaceId || !ws.workspaceMemberId) {
      return null;
    }

    return {
      authUserId: lookup.data.authUserId || membership.user.oidcSub,
      appUserId: lookup.data.appUserId,
      externalWorkspaceId: ws.workspaceId,
      amrWorkspaceMemberId: ws.workspaceMemberId,
      amrWorkspaceRole: ws.role,
      amrWorkspaceLifecycleState: ws.lifecycleState,
      effectiveWriteAccess: ws.effectiveWriteAccess,
    };
  };
}

export function channelPilotSessionKey(owner: ChannelOwner): string {
  return `${CHANNEL_PILOT_SESSION_PREFIX}${owner.workspaceId}:${owner.ownerId}`;
}

export function parseChannelPilotSessionKey(sessionKey: string): ChannelOwner | null {
  if (!sessionKey.startsWith(CHANNEL_PILOT_SESSION_PREFIX)) return null;
  const rest = sessionKey.slice(CHANNEL_PILOT_SESSION_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep <= 0 || sep >= rest.length - 1) return null;
  const workspaceId = rest.slice(0, sep);
  const ownerId = rest.slice(sep + 1);
  if (!workspaceId || !ownerId || ownerId.includes(':')) return null;
  return { workspaceId, ownerId };
}

/**
 * Builds an owner-scoped `AmrPilotSession` for channel-triggered Super-Agent runs.
 * Fails closed (`null`) when the owner's AMR membership is missing, inactive, or not writable.
 * Lookup transport/5xx errors propagate so Pilot authorization returns 503 `PILOT_AUTH_UNAVAILABLE`.
 */
export function createOwnerPilotSession(
  owner: ChannelOwner,
  resolveOwnerIdentity: OwnerAmrIdentityResolver,
): AmrPilotSession {
  const baseOwner: ChannelOwner = { workspaceId: owner.workspaceId, ownerId: owner.ownerId };
  return {
    key: channelPilotSessionKey(owner),
    async readIdentity() {
      // Always re-verify live membership and AMR status for Pilot grant issuance and renewals.
      const identity = await resolveOwnerIdentity(baseOwner);
      if (!identity || identity.effectiveWriteAccess !== 'writable') {
        return null;
      }
      return {
        actor: identity.appUserId,
        workspace: identity.externalWorkspaceId,
      };
    },
  };
}

export type CreateCloudAmrBrainPortOptions = {
  amrApiInternalUrl?: string;
  linkUrl?: string;
  pilotUrls?: string;
  internalToken?: string;
  model?: string;
  clientSource?: ProductId;
  resolveOwnerIdentity?: OwnerAmrIdentityResolver;
  fetchImpl?: typeof fetch;
  onPreflightBlocked?: (event: BillingPreflightBlockedEvent) => void;
};

/**
 * Shared cloud-mode Odi Brain factory used by both API wiring and `worker-channels`.
 * Routes billing preflight to `AMR_API_INTERNAL_URL` and LLM completions to
 * `OPENDESIGN_LINK_URL` (falling back to `AMR_API_INTERNAL_URL` for local/fake-AMR tests).
 */
export function createCloudAmrBrainPort(
  options: CreateCloudAmrBrainPortOptions,
): PersonalAgentBrainPort | undefined {
  const amrBaseUrl = options.amrApiInternalUrl?.trim();
  const internalToken = options.internalToken?.trim();
  if (!amrBaseUrl || !internalToken) return undefined;

  const resolvedConfig = resolveEnvLlmConfig({
    APP_DEPLOYMENT_MODE: 'cloud',
    AMR_API_INTERNAL_URL: amrBaseUrl,
    ...(options.linkUrl?.trim() ? { OPENDESIGN_LINK_URL: options.linkUrl.trim() } : {}),
    ...(options.pilotUrls?.trim() ? { PILOT_URLS: options.pilotUrls.trim() } : {}),
    OPENDESIGN_INTERNAL_API_TOKEN: internalToken,
    ...(options.model?.trim() ? { [PA_MODEL_ENV]: options.model.trim() } : {}),
  });
  if (!resolvedConfig) return undefined;

  const fetchImpl = options.fetchImpl ?? fetch;
  return createAmrGatedBrainPort({
    inner: createHttpLlmBrainPort(() => resolvedConfig, fetchImpl, {
      cloudMode: true,
      ...(options.resolveOwnerIdentity ? { resolveOwnerIdentity: options.resolveOwnerIdentity } : {}),
      ...(options.clientSource ? { clientSource: options.clientSource } : {}),
    }),
    amrBaseUrl,
    internalToken,
    fetchImpl,
    ...(options.resolveOwnerIdentity ? { resolveOwnerIdentity: options.resolveOwnerIdentity } : {}),
    onPreflightBlocked: options.onPreflightBlocked,
  });
}

export type CreatePgChannelActorAuthorizerOptions = {
  authStore: Pick<AuthStore, 'findMembership'>;
  authMode?: AuthContext['authMode'];
  amrIdentity?: Pick<AmrIdentityClient, 'lookupIdentity'>;
};

/**
 * Verifies workspace membership and live write access (`editor+` role and
 * `effectiveWriteAccess === 'writable'` when AMR identity is configured).
 */
export function createPgChannelActorAuthorizer(
  options: CreatePgChannelActorAuthorizerOptions,
): (
  owner: ChannelOwner,
  event: InboundChannelEvent,
  action: ChannelActorAction,
) => Promise<{ allowed: boolean; reason?: string }> {
  const { authStore, authMode, amrIdentity } = options;
  return async (owner, _event, action) => {
    const membership = await authStore.findMembership(owner.workspaceId, owner.ownerId);
    if (!membership) {
      return { allowed: false, reason: 'not_a_member' };
    }
    if (action === 'read' || action === 'deploy_read') {
      return { allowed: true };
    }
    const writable = await resolveCloudPilotWriteAccess(
      authStore,
      { workspaceId: owner.workspaceId, userId: owner.ownerId },
      { authMode, amrIdentity },
    );
    if (!writable) {
      return { allowed: false, reason: 'workspace_write_forbidden' };
    }
    return { allowed: true };
  };
}
