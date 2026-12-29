import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import { hasMinRole, hasScope, isWorkspaceWritable, type AuthContext } from '../contracts/auth.ts';
import type { AmrIdentityClient } from './amr-identity.ts';
import { amrPilotIdentitySchema, type AmrPilotSession } from './amr-pilot-auth.ts';
import { amrPilotSessionCacheKey } from './session.ts';
import type { AuthKeyValueCache, AuthStore } from './store.ts';

/**
 * The AMR identity of a signed-in browser session, by the hash of its session token. Null once the person signed
 * out, the session expired, or membership in the target workspace was revoked; `unknown` when the session is active
 * but the auth cache lost its AMR identity or the target workspace has no AMR external workspace mapping.
 */
export function amrPilotSession(
  sessionKey: string,
  authCache: Pick<AuthKeyValueCache, 'get'>,
  authStore: Pick<AuthStore, 'findActiveSessionByTokenHash'> & Partial<Pick<AuthStore, 'findMembership'>>,
  options?: { workspaceId?: string; externalWorkspaceId?: string | null },
): AmrPilotSession {
  return {
    key: sessionKey,
    async readIdentity() {
      const raw = await authCache.get(amrPilotSessionCacheKey(sessionKey));
      const activeSession = await authStore.findActiveSessionByTokenHash(sessionKey);
      if (!activeSession) return null;

      const targetWorkspaceId = options?.workspaceId ?? activeSession.workspaceId;
      const hasExplicitExternal = Boolean(options && 'externalWorkspaceId' in options);
      let resolvedExternalWorkspaceId: string | null | undefined = hasExplicitExternal
        ? (options?.externalWorkspaceId ?? null)
        : undefined;

      if (authStore.findMembership) {
        const membership = await authStore.findMembership(targetWorkspaceId, activeSession.userId);
        if (!membership) return null;
        if (!hasExplicitExternal) {
          resolvedExternalWorkspaceId = membership.workspace.externalWorkspaceId ?? null;
        }
      }

      if (!raw) return 'unknown';
      const parsed = amrPilotIdentitySchema.parse(JSON.parse(raw));
      if (resolvedExternalWorkspaceId !== undefined) {
        if (!resolvedExternalWorkspaceId) return 'unknown';
        return { ...parsed, workspace: resolvedExternalWorkspaceId };
      }
      return parsed;
    },
  };
}

/**
 * Whether an authenticated browser cookie request may attach an AMR Pilot session on the cloud bridge.
 */
export function canUseBrowserPilotSession(auth: AuthContext, sessionKey: string | undefined): boolean {
  return (
    Boolean(sessionKey)
    && hasMinRole(auth, 'editor')
    && isWorkspaceWritable(auth)
    && hasScope(auth, 'projects:write')
  );
}

/**
 * Resolves whether a cloud Pilot turn may mount Shelf projects read-write (`rw`).
 * Requires an active local editor+ membership AND, in OIDC mode when AMR identity lookup is available,
 * live AMR confirmation that `effectiveWriteAccess === 'writable'` and the live AMR workspace role is editor+.
 * Fails closed to read-only whenever AMR reports `read_only`, `unknown`, or lookup failure.
 */
export async function resolveCloudPilotWriteAccess(
  authStore: Pick<AuthStore, 'findMembership'>,
  owner: CloudDataOwner,
  options?: {
    authMode?: AuthContext['authMode'];
    amrIdentity?: Pick<AmrIdentityClient, 'lookupIdentity'>;
    fresh?: boolean;
    onVerified?: (identity: { workspaceId: string; appUserId: string; workspaceMemberId: string; workspaceType: 'personal' | 'team' }) => void;
  },
): Promise<boolean> {
  const membership = await authStore.findMembership(owner.workspaceId, owner.userId);
  if (!membership || !hasMinRole(membership, 'editor')) return false;
  if (options?.fresh && options.authMode === 'oidc' && !options.amrIdentity) return false;
  if (options?.authMode === 'oidc' && options.amrIdentity) {
    if (!membership.user.oidcSub) return false;
    try {
      const lookup = await options.amrIdentity.lookupIdentity(membership.user.oidcSub, {
        externalWorkspaceId: membership.workspace.externalWorkspaceId ?? undefined,
        ...(options.fresh && { bypassCache: true }),
      });
      if (lookup.kind !== 'ok' || !lookup.data.workspace) return false;
      if (options.fresh && (!lookup.data.active || lookup.data.status !== 'active' || !lookup.data.appUserId ||
          !lookup.data.workspace.workspaceMemberId || lookup.data.authUserId !== membership.user.oidcSub ||
          lookup.data.appUserId !== membership.user.appUserId ||
          lookup.data.workspace.workspaceId !== membership.workspace.externalWorkspaceId ||
          !['active', 'billing_past_due'].includes(lookup.data.workspace.lifecycleState))) return false;
      if (lookup.data.workspace.effectiveWriteAccess !== 'writable') return false;
      if (!hasMinRole({ role: lookup.data.workspace.role === 'member' ? 'editor' : lookup.data.workspace.role }, 'editor')) {
        return false;
      }
      const ws = lookup.data.workspace;
      options.onVerified?.({
        workspaceId: ws.workspaceId, workspaceMemberId: ws.workspaceMemberId,
        workspaceType: ws.workspaceType, appUserId: lookup.data.appUserId,
      });
    } catch {
      return false;
    }
  }
  return true;
}
