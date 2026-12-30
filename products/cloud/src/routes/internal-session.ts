import { createHash } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import type {
  OpenGameResolvedWorkspace,
  OpenGameSessionResolveRequest,
  OpenGameSessionResolveResponse,
  OpenGameWorkspaceLifecycleState,
  OpenGameWorkspaceRole,
  OpenGameWorkspaceSelectRequest,
  OpenGameWorkspaceSelectResponse,
} from '../../packages/opendesign-contracts/src/index.ts';
import { createDevTenantProvisioner } from '../auth/dev-auth.ts';
import type { AmrIdentityClient, AmrIdentityLookupResponse } from '../auth/amr-identity.ts';
import { syncAmrPilotSessionWorkspaceCache } from '../auth/amr-pilot-auth.ts';
import { isPatToken, verifyPat } from '../auth/pat.ts';
import {
  parseCookies,
  readBrowserSessionToken,
  resolveBrowserSession,
  type ResolvedBrowserSession,
  sessionCacheKey,
} from '../auth/session.ts';
import {
  timingSafeStringEqual,
  type AuthKeyValueCache,
  type AuthStore,
  type UserWorkspaceSummary,
} from '../auth/store.ts';
import { hasScope, resolveEffectiveWriteAccess, type AuthContext } from '../contracts/auth.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { Database } from '../db/client.ts';
import { authSessions } from '../db/schema/auth.ts';
import type { AppConfig } from '../infra/config.ts';

export interface InternalSessionRoutesDeps {
  config: AppConfig;
  db: Database;
  store: AuthStore;
  cache?: AuthKeyValueCache;
  amrIdentity?: AmrIdentityClient;
}

function mapRoleToOpenDesign(role: string): OpenGameWorkspaceRole {
  if (role === 'owner') return 'owner';
  if (role === 'admin') return 'admin';
  return 'member';
}

function mapLifecycleState(raw: string | undefined): OpenGameWorkspaceLifecycleState {
  if (typeof raw !== 'string') return 'active';
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return 'active';
  switch (normalized) {
    case 'active':
    case 'billing_past_due':
    case 'locked':
    case 'frozen':
    case 'archived':
    case 'deleted':
      return normalized;
    default:
      // Fail closed on unrecognized or transitional states (e.g. `deleting`, `suspended`).
      return 'locked';
  }
}

function canonicalWorkspaceIdOf(ws: Pick<UserWorkspaceSummary, 'id' | 'externalWorkspaceId'>): string {
  return ws.externalWorkspaceId?.trim() || ws.id;
}

function readBearerToken(authorization: string | undefined): string | null {
  if (!authorization) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1] ?? null;
}

// Only the unscoped Design bootstrap may repair a stale browser selection.
// Recheck AMR before persisting anything. Never change the account default.
async function resolveDesignSession(
  deps: InternalSessionRoutesDeps,
  amr: AmrIdentityClient,
  session: ResolvedBrowserSession,
  allowRecovery: boolean,
  missingTeam?: string,
): Promise<{ auth: AuthContext; identity: AmrIdentityLookupResponse }> {
  const local = session.auth;
  const denied = () => new CloudError('WORKSPACE_FORBIDDEN', 'Workspace membership unavailable.', { status: 403 });
  let workspaceMismatch = false;
  const verify = async (workspaceId: string | null | undefined, recovering: boolean) => {
    let directory: AmrIdentityLookupResponse | undefined;
    workspaceMismatch = false;
    const auth = await amr.verifyAndEnrichAuthContext(deps.store, local, {
      requestedExternalWorkspaceId: workspaceId,
      bypassCache: true,
      validateIdentity(identity) {
        const ws = identity.workspace;
        if (
          !ws ||
          identity.status !== 'active' ||
          identity.authUserId !== local.authUserId ||
          (local.appUserId && identity.appUserId !== local.appUserId)
        ) {
          throw denied();
        }
        if (workspaceId && ws.workspaceId !== workspaceId) {
          workspaceMismatch = true;
          throw denied();
        }
        if (
          recovering &&
          (!local.appUserId ||
            ws.workspaceType !== 'personal' ||
            ws.lifecycleState !== 'active' ||
            (!missingTeam && identity.workspaces?.some(row => row.workspaceId === local.externalWorkspaceId)))
        ) {
          throw denied();
        }
        directory = identity;
      },
    });
    if (!directory) throw denied();
    return { auth, identity: directory };
  };
  let personal = local.externalWorkspaceId;
  if (!missingTeam) {
    try {
      return await verify(local.externalWorkspaceId, false);
    } catch (error) {
      const revokedTeam =
        isCloudError(error) &&
        (error.code === 'PROJECT_NOT_FOUND' || (error.code === 'WORKSPACE_FORBIDDEN' && workspaceMismatch));
      if (!allowRecovery || !revokedTeam || local.workspaceType !== 'team' || !local.externalWorkspaceId) {
        throw error;
      }
      personal = (await deps.store.listUserWorkspaces(local.userId)).find(
        row => row.workspaceType === 'personal' && row.externalWorkspaceId,
      )?.externalWorkspaceId;
      if (!personal && local.authUserId) {
        const fallback = await amr.lookupIdentity(local.authUserId, { bypassCache: true });
        if (fallback.kind === 'ok' && fallback.data.workspace?.workspaceType === 'personal') {
          personal = fallback.data.workspace.workspaceId;
        }
      }
      if (!personal) throw error;
    }
  }
  if (!personal || !local.sessionId) throw denied();
  const verified = await verify(personal, true);
  const changed = await deps.store.updateSessionWorkspace(
    local.sessionId,
    verified.auth.workspaceId,
    missingTeam ?? local.workspaceId,
  );
  await deps.cache?.del(sessionCacheKey(session.tokenHash));
  if (changed) await syncAmrPilotSessionWorkspaceCache(deps.cache, session.tokenHash, verified.auth.externalWorkspaceId);
  if (!changed) {
    // Another tab may already have repaired this exact session. Do not accept a switch or sign-out.
    const latest = await deps.store.findActiveSessionByTokenHash(session.tokenHash);
    if (
      !latest ||
      latest.id !== local.sessionId ||
      latest.userId !== local.userId ||
      latest.workspaceId !== verified.auth.workspaceId
    ) {
      throw denied();
    }
  }
  return verified;
}

/**
 * Contract 1 internal HTTP routes mounted on `opengame-api`:
 * - `POST /api/internal/session/resolve`
 * - `POST /api/internal/session/workspace`
 *
 * Protected strictly by `x-internal-service-token` (`OPENGAME_SESSION_RESOLVE_TOKEN`).
 * Never exposed through public ALB / Ingress rules.
 */
export function createInternalSessionRoutes(deps: InternalSessionRoutesDeps): Hono {
  const app = new Hono();
  const expectedToken = deps.config.OPENGAME_SESSION_RESOLVE_TOKEN;
  if (!expectedToken) {
    return app;
  }

  const provisionDev = createDevTenantProvisioner(deps.store, deps.config);

  const verifyInternalToken = (rawHeader: string | undefined): boolean => {
    const supplied = rawHeader?.trim();
    if (!supplied) return false;
    return timingSafeStringEqual(supplied, expectedToken);
  };

  async function resolveRequestAuth(
    body: {
      cookie?: string;
      authorization?: string;
      workspaceId?: string;
    },
    options: { bootstrap?: boolean; skipActiveAmrCheck?: boolean } = {},
  ): Promise<{
    identity?: AmrIdentityLookupResponse;
    auth: AuthContext;
    sessionId: string;
    sessionWorkspaceId?: string;
    tokenHash?: string;
    mode: 'oidc' | 'dev';
    isPatAuth?: boolean;
  } | null> {
    const cookies = parseCookies(body.cookie);
    const sessionToken = readBrowserSessionToken(cookies);
    if (sessionToken) {
      const allowRecovery =
        options.bootstrap === true && !body.workspaceId && !body.authorization && deps.config.AUTH_MODE === 'oidc';
      const allowMissingFallback = allowRecovery || options.skipActiveAmrCheck === true;
      let missingTeam: string | undefined;
      const resolved = await resolveBrowserSession(deps.store, sessionToken, {
        onMissingSelection: allowMissingFallback
          ? async (userId, workspaceId) => {
              const old = await deps.store.findWorkspaceById(workspaceId);
              if (old?.workspaceType !== 'team' || !old.externalWorkspaceId) return;
              missingTeam = workspaceId;
              return (await deps.store.listUserWorkspaces(userId)).find(
                row => row.workspaceType === 'personal' && row.externalWorkspaceId,
              )?.id;
            }
          : undefined,
        authMode: deps.config.AUTH_MODE,
        cache: deps.cache,
      });
      if (!resolved) return null;
      let auth = resolved.auth;
      const sessionWorkspaceId = missingTeam ?? auth.workspaceId;
      let identity: AmrIdentityLookupResponse | undefined;
      if (deps.config.AUTH_MODE === 'oidc' && !options.skipActiveAmrCheck) {
        if (!deps.amrIdentity) throw new CloudError('AUTH_UNAVAILABLE', 'Identity unavailable', { status: 503 });
        ({ auth, identity } = await resolveDesignSession(deps, deps.amrIdentity, resolved, allowRecovery, missingTeam));
      }
      return {
        auth,
        identity,
        sessionId: auth.sessionId ?? resolved.tokenHash.slice(0, 24),
        sessionWorkspaceId,
        tokenHash: resolved.tokenHash,
        mode: deps.config.AUTH_MODE,
      };
    }

    const bearerToken = readBearerToken(body.authorization);
    if (bearerToken) {
      if (!isPatToken(bearerToken)) return null;
      const patAuth = await verifyPat(deps.store, bearerToken, {
        authMode: deps.config.AUTH_MODE,
        cache: deps.cache,
      });
      if (!patAuth) return null;
      const sessionId = patAuth.tokenId
        ? `pat:${patAuth.tokenId}`
        : `pat:${createHash('sha256').update(bearerToken).digest('hex')}`;
      return {
        auth: patAuth,
        sessionId,
        sessionWorkspaceId: patAuth.workspaceId,
        mode: deps.config.AUTH_MODE,
        isPatAuth: true,
      };
    }

    if (deps.config.AUTH_MODE === 'dev') {
      const auth = await provisionDev();
      return {
        auth,
        sessionId: 'dev-session',
        sessionWorkspaceId: auth.workspaceId,
        mode: 'dev',
      };
    }

    return null;
  }

  app.post('/api/internal/session/resolve', async (c) => {
    if (!verifyInternalToken(c.req.header('x-internal-service-token'))) {
      return c.json({ code: 'UNAUTHORIZED', error: 'Invalid internal service token' }, 401);
    }

    let rawBody: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      rawBody = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'Malformed JSON body' }, 400);
    }

    // Mode A: Session liveness probe for isolated private preview verification.
    if (typeof rawBody.sessionId === 'string' && rawBody.sessionId.trim()) {
      const sessionId = rawBody.sessionId.trim();
      if (deps.config.AUTH_MODE === 'dev' && sessionId === 'dev-session') {
        return c.json({ active: true });
      }
      const rows = await deps.db
        .select({ id: authSessions.id })
        .from(authSessions)
        .where(
          and(
            eq(authSessions.id, sessionId),
            isNull(authSessions.revokedAt),
            gt(authSessions.expiresAt, new Date()),
          ),
        )
        .limit(1);
      return c.json({ active: rows.length > 0 });
    }

    // Mode B: Full session + canonical workspace resolution for `/api/design/*` and `/api/opentv/*`.
    const body: OpenGameSessionResolveRequest = {
      ...(rawBody as OpenGameSessionResolveRequest),
      cookie:
        typeof rawBody.cookie === 'string' && rawBody.cookie.trim()
          ? rawBody.cookie
          : c.req.header('cookie'),
      authorization:
        typeof rawBody.authorization === 'string' && rawBody.authorization.trim()
          ? rawBody.authorization
          : c.req.header('authorization'),
    };
    try {
      const resolved = await resolveRequestAuth(body, { bootstrap: body.allowPersonalRecovery === true });
      if (!resolved) {
        return c.json({ authenticated: false }, 200);
      }

      const { auth, sessionId, mode, isPatAuth } = resolved;
      const requestedWorkspaceId = typeof body.workspaceId === 'string' ? body.workspaceId.trim() : '';

      // Workspace-scoped Personal Access Tokens (PATs): strictly bound to the PAT's single workspace,
      // never calling listUserWorkspaces or widening across workspaces, and enforcing `projects:write`.
      if (isPatAuth) {
        const canonicalAppUserId = auth.appUserId?.trim() || auth.userId;
        const authUserId = auth.authUserId?.trim() || auth.userId;
        const activeCanonicalId = auth.externalWorkspaceId?.trim() || auth.workspaceId;
        const allowedWorkspaceIds = new Set<string>([activeCanonicalId]);
        if (auth.workspaceId && auth.workspaceId !== activeCanonicalId) {
          allowedWorkspaceIds.add(auth.workspaceId);
        }
        if (requestedWorkspaceId && !allowedWorkspaceIds.has(requestedWorkspaceId)) {
          return c.json({ code: 'WORKSPACE_FORBIDDEN', error: 'Workspace membership not found' }, 403);
        }

        let patRole: OpenGameWorkspaceRole = mapRoleToOpenDesign(auth.role);
        let patMemberId = auth.amrWorkspaceMemberId || canonicalAppUserId;
        let patWorkspaceType: 'personal' | 'team' = auth.workspaceType === 'team' ? 'team' : 'personal';
        let patWorkspaceName = activeCanonicalId;
        let patLifecycle: OpenGameWorkspaceLifecycleState = mapLifecycleState(auth.amrWorkspaceLifecycleState ?? undefined);
        let patWritable =
          auth.role !== 'viewer' &&
          auth.effectiveWriteAccess !== 'read_only' &&
          patLifecycle !== 'locked' &&
          patLifecycle !== 'frozen' &&
          patLifecycle !== 'archived' &&
          patLifecycle !== 'deleted' &&
          hasScope(auth, 'projects:write');

        if (mode === 'oidc' && deps.amrIdentity && auth.authUserId) {
          const target = await deps.amrIdentity.lookupIdentity(auth.authUserId, {
            externalWorkspaceId: activeCanonicalId,
            bypassCache: true,
          });
          if (target.kind === 'inactive' || target.kind === 'user_not_found') {
            return c.json({ authenticated: false }, 200);
          }
          if (
            target.kind !== 'ok' ||
            target.data.status !== 'active' ||
            target.data.authUserId !== authUserId ||
            (auth.appUserId && target.data.appUserId !== canonicalAppUserId) ||
            target.data.workspace?.workspaceId !== activeCanonicalId
          ) {
            return c.json({ code: 'WORKSPACE_FORBIDDEN', error: 'Workspace unavailable' }, 403);
          }
          const liveWs = target.data.workspace;
          patRole = mapRoleToOpenDesign(liveWs.role);
          patMemberId = liveWs.workspaceMemberId || patMemberId;
          patWorkspaceType = liveWs.workspaceType === 'team' ? 'team' : 'personal';
          patWorkspaceName = liveWs.workspaceName || patWorkspaceName;
          patLifecycle = mapLifecycleState(liveWs.lifecycleState);
          patWritable =
            patWritable &&
            liveWs.effectiveWriteAccess === 'writable' &&
            patLifecycle !== 'locked' &&
            patLifecycle !== 'frozen' &&
            patLifecycle !== 'archived' &&
            patLifecycle !== 'deleted';
        }

        const effectiveWriteAccess: 'writable' | 'read_only' = patWritable ? 'writable' : 'read_only';
        const patWorkspaces: OpenGameResolvedWorkspace[] = [...allowedWorkspaceIds].map(workspaceId => ({
          workspaceId,
          workspaceName: patWorkspaceName,
          workspaceType: patWorkspaceType,
          workspaceMemberId: patMemberId,
          role: patRole,
          lifecycleState: patLifecycle,
          effectiveWriteAccess,
          isDefault: patWorkspaceType !== 'team',
          planTier: null,
        }));

        const response: OpenGameSessionResolveResponse = {
          authenticated: true,
          mode,
          authMethod: 'pat',
          scopes: auth.scopes ? [...auth.scopes] : [],
          sessionId,
          credentialRevision: `${sessionId}:${canonicalAppUserId}`,
          user: {
            authUserId,
            appUserId: canonicalAppUserId,
            displayName: auth.displayName || auth.email || 'User',
            email: auth.email ?? null,
            avatarUrl: auth.avatarUrl ?? null,
          },
          activeWorkspaceId: activeCanonicalId,
          workspaces: patWorkspaces,
          canSwitchWorkspace: false,
          amrConsoleUrl: deps.config.OPENDESIGN_CONSOLE_URL || null,
        };
        return c.json(response, 200);
      }

      const user = await deps.store.findUserById(auth.userId);
      const localWorkspaces = await deps.store.listUserWorkspaces(auth.userId);
      const canonicalAppUserId = auth.appUserId?.trim() || user?.appUserId?.trim() || auth.userId;
      const authUserId = auth.authUserId?.trim() || user?.oidcSub?.trim() || auth.userId;

      const activeLocal = localWorkspaces.find(w => w.id === auth.workspaceId) ?? localWorkspaces[0];
      const activeCanonicalId = auth.externalWorkspaceId?.trim() || (activeLocal ? canonicalWorkspaceIdOf(activeLocal) : auth.workspaceId);

      // Enrich live AMR workspace metadata in OIDC mode so member IDs, lifecycle state, and effectiveWriteAccess stay canonical.
      const amrWorkspacesById = new Map<string, {
        workspaceMemberId: string;
        role: OpenGameWorkspaceRole;
        workspaceType: 'personal' | 'team';
        workspaceName: string;
        lifecycleState: OpenGameWorkspaceLifecycleState;
        effectiveWriteAccess: 'writable' | 'read_only';
      }>();

      if (mode === 'oidc' && deps.amrIdentity && resolved.identity) {
        const amrClient = deps.amrIdentity;
        let data = resolved.identity;
        if (requestedWorkspaceId && requestedWorkspaceId !== activeCanonicalId) {
          const target = await amrClient.lookupIdentity(authUserId, {
            externalWorkspaceId: requestedWorkspaceId,
            bypassCache: true,
          });
          if (target.kind === 'inactive' || target.kind === 'user_not_found') {
            return c.json({ authenticated: false }, 200);
          }
          if (
            target.kind !== 'ok' ||
            target.data.status !== 'active' ||
            target.data.authUserId !== authUserId ||
            target.data.appUserId !== canonicalAppUserId ||
            target.data.workspace?.workspaceId !== requestedWorkspaceId
          ) {
            return c.json({ code: 'WORKSPACE_FORBIDDEN', error: 'Workspace unavailable' }, 403);
          }
          data = target.data;
        }
        const addSnapshot = (ws: NonNullable<AmrIdentityLookupResponse['workspace']>) => {
          const lifecycleState = mapLifecycleState(ws.lifecycleState);
          const effectiveWriteAccess: 'writable' | 'read_only' =
            resolveEffectiveWriteAccess(ws.effectiveWriteAccess, ws.lifecycleState) === 'writable' &&
            (lifecycleState === 'active' || lifecycleState === 'billing_past_due')
              ? 'writable'
              : 'read_only';
          amrWorkspacesById.set(ws.workspaceId, {
            workspaceMemberId: ws.workspaceMemberId,
            role: mapRoleToOpenDesign(ws.role),
            workspaceType: ws.workspaceType === 'team' ? 'team' : 'personal',
            workspaceName: ws.workspaceName,
            lifecycleState,
            effectiveWriteAccess,
          });
        };
        if (data.workspace) {
          addSnapshot(data.workspace);
        }
        // Only the requested workspace's live directory can confirm the earlier membership.
        // Recheck if any row disagrees, even when another row for the same ID matches.
        const directory = data.workspaces ?? [];
        const current = resolved.identity.workspace;
        if (
          current && current.workspaceId === activeCanonicalId && !amrWorkspacesById.has(activeCanonicalId) &&
          resolved.identity.authUserId === authUserId && resolved.identity.appUserId === canonicalAppUserId
        ) {
          const rows = directory.filter(entry => entry.workspaceId === activeCanonicalId);
          if (rows.length > 0 && rows.every(entry =>
            entry.workspaceType === current.workspaceType &&
            entry.role === current.role &&
            entry.lifecycleState === current.lifecycleState
          )) {
            addSnapshot(current);
          }
        }
        // AMR's directory summary (`data.workspaces`) omits per-workspace `workspaceMemberId` and
        // `effectiveWriteAccess`. Resolve each remaining membership directly against AMR (bounded
        // concurrency) so read-only team memberships never appear writable when another space is active.
        const remainingIds = [...new Set(directory.map(entry => entry.workspaceId))]
          .filter(id => id && !amrWorkspacesById.has(id));
        if (remainingIds.length > 0) {
          let cursor = 0;
          let accountInactive = false;
          const worker = async () => {
            while (cursor < remainingIds.length && !accountInactive) {
              const workspaceId = remainingIds[cursor++]!;
              const exact = await amrClient.lookupIdentity(authUserId, {
                externalWorkspaceId: workspaceId,
                bypassCache: true,
              });
              if (exact.kind === 'inactive' || exact.kind === 'user_not_found') {
                accountInactive = true;
                return;
              }
              if (
                exact.kind === 'ok' &&
                exact.data.status === 'active' &&
                exact.data.authUserId === authUserId &&
                exact.data.appUserId === canonicalAppUserId &&
                exact.data.workspace?.workspaceId === workspaceId
              ) {
                addSnapshot(exact.data.workspace);
              }
            }
          };
          await Promise.all(Array.from({ length: Math.min(4, remainingIds.length) }, worker));
          if (accountInactive) {
            return c.json({ authenticated: false }, 200);
          }
        }
      }

      const workspaceMap = new Map<string, OpenGameResolvedWorkspace>();
      for (const localWs of localWorkspaces) {
        const canonicalId = canonicalWorkspaceIdOf(localWs);
        const amrInfo = amrWorkspacesById.get(canonicalId);
        // Never leak revoked/stale local workspace projections in OIDC mode.
        if (mode === 'oidc' && !amrInfo) continue;
        const isActive = localWs.id === auth.workspaceId || canonicalId === activeCanonicalId;
        const effectiveWriteAccess: 'writable' | 'read_only' = amrInfo
          ? amrInfo.effectiveWriteAccess
          : isActive && auth.effectiveWriteAccess === 'read_only'
            ? 'read_only'
            : localWs.role === 'viewer'
              ? 'read_only'
              : 'writable';

        workspaceMap.set(canonicalId, {
          workspaceId: canonicalId,
          workspaceName: amrInfo?.workspaceName || localWs.name,
          workspaceType: amrInfo?.workspaceType ?? (localWs.workspaceType === 'team' ? 'team' : 'personal'),
          workspaceMemberId: amrInfo?.workspaceMemberId || canonicalAppUserId,
          role: amrInfo?.role ?? mapRoleToOpenDesign(localWs.role),
          lifecycleState: amrInfo?.lifecycleState ?? 'active',
          effectiveWriteAccess,
          isDefault: (amrInfo?.workspaceType ?? localWs.workspaceType) !== 'team',
          planTier: user?.planTier ?? null,
        });
      }

      // Include any live AMR team workspaces not yet projected into local `workspaces`.
      for (const [canonicalId, amrInfo] of amrWorkspacesById) {
        if (!workspaceMap.has(canonicalId)) {
          workspaceMap.set(canonicalId, {
            workspaceId: canonicalId,
            workspaceName: amrInfo.workspaceName,
            workspaceType: amrInfo.workspaceType,
            workspaceMemberId: amrInfo.workspaceMemberId || canonicalAppUserId,
            role: amrInfo.role,
            lifecycleState: amrInfo.lifecycleState,
            effectiveWriteAccess: amrInfo.effectiveWriteAccess,
            isDefault: amrInfo.workspaceType !== 'team',
            planTier: user?.planTier ?? null,
          });
        }
      }

      const workspaces = [...workspaceMap.values()];
      if (requestedWorkspaceId && !workspaceMap.has(requestedWorkspaceId)) {
        return c.json({ code: 'WORKSPACE_FORBIDDEN', error: 'Workspace membership not found' }, 403);
      }

      const response: OpenGameSessionResolveResponse = {
        authenticated: true,
        mode,
        authMethod: mode === 'dev' ? 'dev' : 'session',
        scopes: auth.scopes ? [...auth.scopes] : ['*'],
        sessionId,
        credentialRevision: `${sessionId}:${canonicalAppUserId}`,
        user: {
          authUserId,
          appUserId: canonicalAppUserId,
          displayName: auth.displayName || user?.displayName || auth.email || 'User',
          email: auth.email ?? user?.email ?? null,
          avatarUrl: auth.avatarUrl ?? user?.avatarUrl ?? null,
        },
        activeWorkspaceId: workspaceMap.has(activeCanonicalId)
          ? activeCanonicalId
          : (workspaces[0]?.workspaceId ?? activeCanonicalId),
        workspaces,
        canSwitchWorkspace: workspaces.length > 1,
        amrConsoleUrl: deps.config.OPENDESIGN_CONSOLE_URL || null,
      };
      return c.json(response, 200);
    } catch (error) {
      if (isCloudError(error) && error.code === 'PROJECT_NOT_FOUND') {
        return c.json({ code: 'WORKSPACE_FORBIDDEN', error: 'Workspace unavailable' }, 403);
      }
      if (isCloudError(error)) {
        return c.json(error.toJSON(), error.status as 400 | 401 | 403 | 404 | 500 | 503);
      }
      return c.json({ code: 'AUTH_UNAVAILABLE', error: 'Session resolution failed' }, 503);
    }
  });

  app.post('/api/internal/session/workspace', async (c) => {
    if (!verifyInternalToken(c.req.header('x-internal-service-token'))) {
      return c.json({ code: 'UNAUTHORIZED', error: 'Invalid internal service token' }, 401);
    }

    let body: OpenGameWorkspaceSelectRequest;
    try {
      body = (await c.req.json()) as OpenGameWorkspaceSelectRequest;
    } catch {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'Malformed JSON body' }, 400);
    }
    const targetId = typeof body?.workspaceId === 'string' ? body.workspaceId.trim() : '';
    if (!targetId) {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'workspaceId is required' }, 400);
    }

    try {
      // Allow switching away from a revoked workspace directly into a live AMR-verified target
      // workspace (e.g. personal recovery) without failing on the stale old selection first.
      const resolved = await resolveRequestAuth(body, { skipActiveAmrCheck: true });
      if (!resolved) {
        return c.json({ code: 'UNAUTHORIZED', error: 'Authentication required' }, 401);
      }
      if (resolved.isPatAuth) {
        return c.json({ code: 'WORKSPACE_FORBIDDEN', error: 'PAT tokens are scoped to a single workspace' }, 403);
      }
      const { auth, sessionWorkspaceId, tokenHash, mode } = resolved;
      const localWorkspaces = await deps.store.listUserWorkspaces(auth.userId);
      let matched = localWorkspaces.find(
        w => w.id === targetId || (w.externalWorkspaceId && w.externalWorkspaceId === targetId),
      );

      // Local projections may outlive team membership. Always verify target live against AMR.
      if (mode === 'oidc') {
        if (!deps.amrIdentity) {
          return c.json({ code: 'AUTH_UNAVAILABLE', error: 'Identity unavailable' }, 503);
        }
        const target = matched ? canonicalWorkspaceIdOf(matched) : targetId;
        const verified = await deps.amrIdentity.verifyAndEnrichAuthContext(deps.store, auth, {
          requestedExternalWorkspaceId: target,
          bypassCache: true,
          validateIdentity(data) {
            if (
              data.status !== 'active' ||
              data.authUserId !== auth.authUserId ||
              (auth.appUserId && data.appUserId !== auth.appUserId) ||
              data.workspace?.workspaceId !== target
            ) {
              throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace unavailable', { status: 403 });
            }
          },
        });
        matched = (await deps.store.listUserWorkspaces(auth.userId)).find(w => w.id === verified.workspaceId);
      }

      if (!matched) {
        return c.json({ code: 'WORKSPACE_FORBIDDEN', error: 'Workspace membership not found' }, 403);
      }

      if (auth.sessionId && tokenHash) {
        const expectedWorkspaceId = sessionWorkspaceId ?? auth.workspaceId;
        if (!(await deps.store.updateSessionWorkspace(auth.sessionId, matched.id, expectedWorkspaceId))) {
          return c.json({ code: 'WORKSPACE_FORBIDDEN', error: 'Session changed' }, 403);
        }
        await deps.cache?.del(sessionCacheKey(tokenHash)).catch(() => {});
        await syncAmrPilotSessionWorkspaceCache(deps.cache, tokenHash, matched.externalWorkspaceId);
      }

      const response: OpenGameWorkspaceSelectResponse = {
        ok: true,
        activeWorkspaceId: canonicalWorkspaceIdOf(matched),
      };
      return c.json(response, 200);
    } catch (error) {
      if (isCloudError(error) && error.code === 'PROJECT_NOT_FOUND') {
        return c.json({ code: 'WORKSPACE_FORBIDDEN', error: 'Workspace unavailable' }, 403);
      }
      if (isCloudError(error)) {
        return c.json(error.toJSON(), error.status as 400 | 401 | 403 | 404 | 500 | 503);
      }
      return c.json({ code: 'AUTH_UNAVAILABLE', error: 'Workspace switch failed' }, 503);
    }
  });

  return app;
}
