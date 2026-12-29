import { isUuid } from '../../shared/project-validation.ts';
import {
  isWorkspaceLifecycleWritable,
  resolveEffectiveWriteAccess,
  type AuthContext,
  type AuthMode,
  type EffectiveWriteAccess,
  type WorkspaceRole,
} from '../contracts/auth.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import { amrPilotIdentitySchema } from './amr-pilot-auth.ts';
import {
  mapAmrRoleToMotionRole,
  type AmrIdentityClient,
  type AmrWorkspaceDirectoryEntry,
  type AmrWorkspaceSnapshot,
} from './amr-identity.ts';
import { amrPilotSessionCacheKey, DEFAULT_SESSION_TTL_SEC, sessionCacheKey } from './session.ts';
import type {
  AuthKeyValueCache,
  AuthStore,
  MembershipResolution,
  UserWorkspaceSummary,
} from './store.ts';

export interface WorkspaceSyncDeps {
  readonly authMode: AuthMode;
  readonly store: AuthStore;
  readonly amrIdentity?: AmrIdentityClient;
  readonly cache?: AuthKeyValueCache;
}

interface LiveAmrWorkspaceMeta {
  readonly externalWorkspaceId: string;
  readonly workspaceName: string;
  readonly workspaceType: 'personal' | 'team';
  readonly role: WorkspaceRole;
  readonly lifecycleState?: string;
  readonly effectiveWriteAccess?: EffectiveWriteAccess;
}

function collectLiveAmrWorkspaces(
  active: AmrWorkspaceSnapshot | null | undefined,
  directory: readonly AmrWorkspaceDirectoryEntry[] | undefined,
): Map<string, LiveAmrWorkspaceMeta> {
  const live = new Map<string, LiveAmrWorkspaceMeta>();
  if (directory) {
    for (const entry of directory) {
      if (!entry?.workspaceId || entry.lifecycleState === 'deleted') continue;
      live.set(entry.workspaceId, {
        externalWorkspaceId: entry.workspaceId,
        workspaceName: entry.workspaceName,
        workspaceType: entry.workspaceType === 'team' ? 'team' : 'personal',
        role: mapAmrRoleToMotionRole(entry.role),
        lifecycleState: entry.lifecycleState,
        ...(!isWorkspaceLifecycleWritable(entry.lifecycleState)
          ? { effectiveWriteAccess: 'read_only' as const }
          : {}),
      });
    }
  }
  if (active?.workspaceId && active.lifecycleState !== 'deleted') {
    live.set(active.workspaceId, {
      externalWorkspaceId: active.workspaceId,
      workspaceName: active.workspaceName,
      workspaceType: active.workspaceType === 'team' ? 'team' : 'personal',
      role: mapAmrRoleToMotionRole(active.role),
      lifecycleState: active.lifecycleState,
      effectiveWriteAccess: resolveEffectiveWriteAccess(
        active.effectiveWriteAccess,
        active.lifecycleState,
      ),
    });
  }
  return live;
}

/**
 * Keeps a user's local workspace projections in sync with live AMR directory memberships so:
 * 1. Members newly invited via AMR `/team` immediately see and can switch into the team workspace
 *    without signing out and back in.
 * 2. Workspaces from which the user was removed are hidden immediately in OIDC mode.
 */
export async function syncAmrWorkspacesForUser(
  deps: WorkspaceSyncDeps,
  auth: AuthContext,
  options: { bypassCache?: boolean } = {},
): Promise<UserWorkspaceSummary[]> {
  if (deps.authMode !== 'oidc' || !deps.amrIdentity || !auth.authUserId) {
    return deps.store.listUserWorkspaces(auth.userId);
  }

  const [localBefore, user] = await Promise.all([
    deps.store.listUserWorkspaces(auth.userId),
    deps.store.findUserById(auth.userId),
  ]);

  let lookup = await deps.amrIdentity.lookupIdentity(auth.authUserId, {
    externalWorkspaceId: auth.externalWorkspaceId,
    bypassCache: options.bypassCache,
  });
  if (lookup.kind === 'workspace_not_found' && auth.externalWorkspaceId) {
    lookup = await deps.amrIdentity.lookupIdentity(auth.authUserId, { bypassCache: true });
  }

  if (lookup.kind === 'inactive' || lookup.kind === 'user_not_found') {
    throw new CloudError('UNAUTHORIZED', 'Account is suspended, deleted, or revoked.', {
      status: 401,
    });
  }

  if (lookup.kind !== 'ok') {
    return localBefore;
  }

  const liveByExternalId = collectLiveAmrWorkspaces(lookup.data.workspace, lookup.data.workspaces);
  if (liveByExternalId.size === 0) {
    return localBefore;
  }

  const localByExternalId = new Map<string, UserWorkspaceSummary>();
  for (const row of localBefore) {
    if (row.externalWorkspaceId) {
      localByExternalId.set(row.externalWorkspaceId, row);
    }
  }

  let projectedAny = false;
  for (const meta of liveByExternalId.values()) {
    const existing = localByExternalId.get(meta.externalWorkspaceId);
    const needsSync =
      !existing ||
      existing.name !== meta.workspaceName ||
      existing.workspaceType !== meta.workspaceType ||
      existing.role !== meta.role;
    if (!needsSync) continue;

    await deps.store
      .projectAmrUserAndWorkspace({
        oidcSub: lookup.data.authUserId,
        appUserId: lookup.data.appUserId || user?.appUserId || auth.appUserId || auth.userId,
        email: lookup.data.email ?? user?.email ?? auth.email ?? null,
        displayName: lookup.data.name || user?.displayName || auth.displayName || 'User',
        avatarUrl: lookup.data.image ?? user?.avatarUrl ?? auth.avatarUrl ?? null,
        externalWorkspaceId: meta.externalWorkspaceId,
        workspaceName: meta.workspaceName,
        workspaceType: meta.workspaceType,
        role: meta.role,
      })
      .then(() => {
        projectedAny = true;
      })
      .catch(() => {
        // Best-effort lazy projection; existing rows still remain usable.
      });
  }

  // A directory read can race a switch or omit memberships. Filter this
  // response only. Pruning also reassigns other active sessions in the store.
  const refreshed = projectedAny ? await deps.store.listUserWorkspaces(auth.userId) : localBefore;
  // Filter out stale local projections that no longer exist in the user's live AMR directory,
  // and attach fresh AMR lifecycle/write-access metadata so callers (like GET /account/summary?refresh=true)
  // immediately observe workspace locks without waiting for middleware cache TTL expiry.
  return refreshed
    .filter((ws) => Boolean(ws.externalWorkspaceId && liveByExternalId.has(ws.externalWorkspaceId)))
    .map((ws) => {
      const live = liveByExternalId.get(ws.externalWorkspaceId!);
      if (!live) return ws;
      return {
        ...ws,
        ...(live.lifecycleState ? { lifecycleState: live.lifecycleState } : {}),
        ...(live.effectiveWriteAccess ? { effectiveWriteAccess: live.effectiveWriteAccess } : {}),
      };
    });
}

/**
 * Resolves and verifies a workspace switch target (accepting either local workspace UUID or AMR
 * `externalWorkspaceId`). In OIDC mode, always verifies membership live against AMR (`bypassCache: true`)
 * and lazily projects newly joined team workspaces before switching.
 */
export async function resolveWorkspaceSwitchTarget(
  deps: WorkspaceSyncDeps,
  auth: AuthContext,
  requestedWorkspaceId: string,
): Promise<{
  membership: MembershipResolution;
  effectiveWriteAccess?: EffectiveWriteAccess;
  lifecycleState?: string;
}> {
  const target = requestedWorkspaceId.trim();
  if (!target || target.length > 128) {
    throw new CloudError('INVALID_ARGUMENT', 'workspaceId is required', { status: 400 });
  }

  const localWorkspaces = await deps.store.listUserWorkspaces(auth.userId);
  const localMatch = localWorkspaces.find(
    (w) => w.id === target || (w.externalWorkspaceId && w.externalWorkspaceId === target),
  );

  if (deps.authMode !== 'oidc' || !deps.amrIdentity) {
    if (!isUuid(target) && !localMatch) {
      throw new CloudError('INVALID_ARGUMENT', 'workspaceId must be a valid UUID', { status: 400 });
    }
    const targetLocalId = localMatch?.id ?? target;
    const membership = await deps.store.findMembership(targetLocalId, auth.userId);
    if (!membership) {
      throw new CloudError('WORKSPACE_FORBIDDEN', 'You do not belong to the requested workspace.', {
        status: 403,
      });
    }
    return {
      membership,
      effectiveWriteAccess: membership.role === 'viewer' ? 'read_only' : 'writable',
    };
  }

  const targetExternalId = localMatch?.externalWorkspaceId ?? (!isUuid(target) ? target : null);
  if (!targetExternalId) {
    // Unknown local UUID with no matching local projection — cannot switch to another tenant's UUID.
    throw new CloudError('WORKSPACE_FORBIDDEN', 'You do not belong to the requested workspace.', {
      status: 403,
    });
  }

  try {
    const verified = await deps.amrIdentity.verifyAndEnrichAuthContext(deps.store, auth, {
      requestedExternalWorkspaceId: targetExternalId,
      bypassCache: true,
      validateIdentity(data) {
        if (
          data.status !== 'active' ||
          (auth.authUserId && data.authUserId !== auth.authUserId) ||
          (auth.appUserId && data.appUserId !== auth.appUserId) ||
          data.workspace?.workspaceId !== targetExternalId
        ) {
          throw new CloudError('WORKSPACE_FORBIDDEN', 'You do not belong to the requested workspace.', {
            status: 403,
          });
        }
      },
    });
    const membership = await deps.store.findMembership(verified.workspaceId, auth.userId);
    if (!membership) {
      throw new CloudError('WORKSPACE_FORBIDDEN', 'You do not belong to the requested workspace.', {
        status: 403,
      });
    }
    return {
      membership: { ...membership, role: verified.role },
      effectiveWriteAccess: verified.effectiveWriteAccess,
      ...(verified.amrWorkspaceLifecycleState ? { lifecycleState: verified.amrWorkspaceLifecycleState } : {}),
    };
  } catch (error) {
    if (isCloudError(error) && (error.code === 'PROJECT_NOT_FOUND' || error.code === 'WORKSPACE_FORBIDDEN')) {
      await syncAmrWorkspacesForUser(deps, auth, { bypassCache: true }).catch(() => {});
      throw new CloudError('WORKSPACE_FORBIDDEN', 'You do not belong to the requested workspace.', {
        status: 403,
      });
    }
    throw error;
  }
}

/**
 * Updates cached session & AMR Pilot workspace keys after a browser session switches workspaces.
 */
export async function syncSessionCachesAfterWorkspaceSwitch(
  cache: AuthKeyValueCache | undefined,
  sessionTokenHash: string | undefined,
  externalWorkspaceId: string | null | undefined,
): Promise<void> {
  if (!cache || !sessionTokenHash) return;
  await cache.del(sessionCacheKey(sessionTokenHash)).catch(() => {});
  const pilotCacheKey = amrPilotSessionCacheKey(sessionTokenHash);
  if (!externalWorkspaceId) {
    await cache.del(pilotCacheKey).catch(() => {});
    return;
  }
  const cachedPilotRaw = await cache.get(pilotCacheKey).catch(() => null);
  if (!cachedPilotRaw) return;
  try {
    const parsed = amrPilotIdentitySchema.parse(JSON.parse(cachedPilotRaw));
    await cache.set(
      pilotCacheKey,
      JSON.stringify({ ...parsed, workspace: externalWorkspaceId }),
      DEFAULT_SESSION_TTL_SEC,
    );
  } catch {
    await cache.del(pilotCacheKey).catch(() => {});
  }
}

/**
 * Recovers a browser cookie session whose stored active team workspace was revoked in AMR by
 * falling back CAS-safely to the user's personal workspace, mirroring Contract 1 Design recovery.
 */
export async function recoverRevokedBrowserSessionWorkspace(
  deps: WorkspaceSyncDeps,
  resolved: { auth: AuthContext; tokenHash: string },
): Promise<AuthContext | null> {
  const { auth, tokenHash } = resolved;
  if (
    deps.authMode !== 'oidc' ||
    !deps.amrIdentity ||
    auth.authMethod !== 'session_cookie' ||
    !auth.sessionId ||
    !auth.authUserId ||
    auth.workspaceType !== 'team' ||
    !auth.externalWorkspaceId
  ) {
    return null;
  }

  let personalExternalId = (await deps.store.listUserWorkspaces(auth.userId)).find(
    (row) => row.workspaceType === 'personal' && row.externalWorkspaceId,
  )?.externalWorkspaceId;

  if (!personalExternalId) {
    const fallback = await deps.amrIdentity.lookupIdentity(auth.authUserId, { bypassCache: true });
    if (fallback.kind !== 'ok') return null;
    if (fallback.data.workspace?.workspaceType === 'personal') {
      personalExternalId = fallback.data.workspace.workspaceId;
    } else {
      personalExternalId = fallback.data.workspaces?.find(
        (entry) => entry.workspaceType === 'personal',
      )?.workspaceId;
    }
  }
  if (!personalExternalId) return null;

  const verified = await deps.amrIdentity.verifyAndEnrichAuthContext(deps.store, auth, {
    requestedExternalWorkspaceId: personalExternalId,
    bypassCache: true,
    validateIdentity(identity) {
      const ws = identity.workspace;
      if (
        !ws ||
        identity.status !== 'active' ||
        identity.authUserId !== auth.authUserId ||
        (auth.appUserId && identity.appUserId !== auth.appUserId) ||
        ws.workspaceId !== personalExternalId ||
        ws.workspaceType !== 'personal'
      ) {
        throw new CloudError('WORKSPACE_FORBIDDEN', 'Personal workspace recovery unavailable.', {
          status: 403,
        });
      }
    },
  });

  const changed = await deps.store.updateSessionWorkspace(
    auth.sessionId,
    verified.workspaceId,
    auth.workspaceId,
  );
  if (changed) await syncSessionCachesAfterWorkspaceSwitch(deps.cache, tokenHash, verified.externalWorkspaceId);

  if (!changed) {
    const latest = await deps.store.findActiveSessionByTokenHash(tokenHash);
    if (
      !latest ||
      latest.id !== auth.sessionId ||
      latest.userId !== auth.userId ||
      latest.workspaceId !== verified.workspaceId
    ) {
      return null;
    }
  }

  return verified;
}
