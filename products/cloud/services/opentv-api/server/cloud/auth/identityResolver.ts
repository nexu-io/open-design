import { createHmac, randomBytes } from 'node:crypto';
import type { Context } from 'hono';
import {
  HOST_SESSION_RESOLVE_PATH,
  INTERNAL_SERVICE_TOKEN_HEADER,
  type TvSessionResolveIdentity,
} from '../../../../../packages/opentv-contracts/index.ts';
import type { WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import type { Amr } from './amr.ts';

export type ResolvedIdentity = {
  actor: WorkspaceActor;
  authUserId?: string;
  sessionSecret?: string;
  projectId?: string;
};

export interface IdentityResolver {
  readonly name: string;
  resolve(c: Context, workspaceId?: string): Promise<ResolvedIdentity | null>;
}

export class IdentityResolutionError extends Error {
  readonly status: 403 | 503;

  constructor(status: 403 | 503, message: string) {
    super(message);
    this.name = 'IdentityResolutionError';
    this.status = status;
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const WRITABLE_LIFECYCLES = new Set(['active', 'billing_past_due']);
const READONLY_LIFECYCLES = new Set(['locked', 'frozen']);
const DEFAULT_RESOLVE_TIMEOUT_MS = 5_000;

export function verifySameOriginCsrf(c: Context, allowedOrigins: readonly string[]): boolean {
  if (SAFE_METHODS.has(c.req.method.toUpperCase())) return true;
  const origin = c.req.header('origin');
  if (origin !== undefined) return allowedOrigins.includes(origin);
  const referer = c.req.header('referer');
  if (!referer) return false;
  try {
    return allowedOrigins.includes(new URL(referer).origin);
  } catch {
    return false;
  }
}

interface NormalizedIdentityResult {
  identity: TvSessionResolveIdentity;
  rejectedWorkspaceIds: ReadonlySet<string>;
}

function normalizeResolvedIdentity(payload: unknown): NormalizedIdentityResult | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new IdentityResolutionError(503, 'Malformed session resolution response');
  }
  const root = payload as Record<string, unknown>;
  const candidate = (root.identity && typeof root.identity === 'object' && !Array.isArray(root.identity) ? root.identity : root) as Record<string, unknown>;
  if (candidate.authenticated === false) return null;
  const user = candidate.user && typeof candidate.user === 'object' ? (candidate.user as Record<string, unknown>) : null;
  const authUserId =
    typeof candidate.authUserId === 'string' && candidate.authUserId
      ? candidate.authUserId
      : typeof user?.authUserId === 'string' && user.authUserId
        ? user.authUserId
        : typeof candidate.userId === 'string'
          ? candidate.userId
          : '';
  const appUserId =
    typeof candidate.appUserId === 'string' && candidate.appUserId
      ? candidate.appUserId
      : typeof user?.appUserId === 'string' && user.appUserId
        ? user.appUserId
        : authUserId;
  if (!authUserId) {
    throw new IdentityResolutionError(503, 'Malformed session resolution response');
  }
  const rawWorkspaces = Array.isArray(candidate.workspaces) ? candidate.workspaces : [];
  const rejectedWorkspaceIds = new Set<string>();
  const workspaces: TvSessionResolveIdentity['workspaces'] = [];
  for (const item of rawWorkspaces) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const workspaceId = String(rec.workspaceId ?? rec.id ?? '');
    if (!workspaceId) continue;
    const rawLifecycle = typeof rec.lifecycleState === 'string' ? rec.lifecycleState.trim().toLowerCase() : undefined;
    if (rawLifecycle !== undefined && !WRITABLE_LIFECYCLES.has(rawLifecycle) && !READONLY_LIFECYCLES.has(rawLifecycle)) {
      rejectedWorkspaceIds.add(workspaceId);
      continue;
    }
    const frozen = rec.frozen === true || (rawLifecycle !== undefined && !WRITABLE_LIFECYCLES.has(rawLifecycle));
    const effectiveWritable =
      typeof rec.effectiveWriteAccess === 'string'
        ? rec.effectiveWriteAccess === 'writable'
        : rec.writable !== false;
    const memberId =
      typeof rec.memberId === 'string'
        ? rec.memberId
        : typeof rec.workspaceMemberId === 'string'
          ? rec.workspaceMemberId
          : undefined;
    workspaces.push({
      workspaceId,
      workspaceType: rec.workspaceType === 'team' ? 'team' : 'personal',
      memberId,
      role: typeof rec.role === 'string' ? rec.role : undefined,
      writable: effectiveWritable && !frozen,
      frozen,
    });
  }
  const displayName =
    typeof user?.displayName === 'string' && user.displayName.trim()
      ? user.displayName.trim()
      : typeof candidate.displayName === 'string' && candidate.displayName.trim()
        ? candidate.displayName.trim()
        : undefined;
  const avatarUrl =
    typeof user?.avatarUrl === 'string' && user.avatarUrl.trim()
      ? user.avatarUrl.trim()
      : typeof candidate.avatarUrl === 'string' && candidate.avatarUrl.trim()
        ? candidate.avatarUrl.trim()
        : null;
  return {
    identity: {
      authenticated: true,
      authUserId,
      appUserId,
      ...(displayName ? { displayName } : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
      activeWorkspaceId: typeof candidate.activeWorkspaceId === 'string' ? candidate.activeWorkspaceId : workspaces[0]?.workspaceId,
      workspaces,
      frozen: candidate.frozen === true,
      sessionId: typeof candidate.sessionId === 'string' && candidate.sessionId.trim() ? candidate.sessionId.trim() : undefined,
    },
    rejectedWorkspaceIds,
  };
}

/**
 * Contract ① (`opentv-api` -> `opengame-api`):
 * Resolves browser `om_session` cookies (with strict same-origin CSRF enforcement) or
 * Personal Access Tokens (`Authorization: Bearer`) via internal HTTP without touching the host DB.
 */
export function createOpengameSessionResolver(options: {
  baseUrl: string;
  serviceToken: string;
  allowedOrigins: readonly string[];
  sessionSecretKey?: string;
  amr?: Pick<Amr, 'membership'>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): IdentityResolver {
  const endpoint = options.baseUrl.replace(/\/+$/, '') + HOST_SESSION_RESOLVE_PATH;
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_RESOLVE_TIMEOUT_MS;
  // Server-only HMAC key so PAT-backed session secrets are never derivable from public PatSummary.id.
  const patSessionHmacKey = options.sessionSecretKey?.trim() || randomBytes(32).toString('hex');

  return {
    name: 'opengame-session-resolve',
    async resolve(c, requestedWorkspaceId) {
      const cookie = c.req.header('cookie')?.trim() || undefined;
      const omCookieMatch = cookie ? /(?:^|;\s*)(?:om_session|om_sso_session(?:_[a-f0-9]{32})?)=([^;]+)/.exec(cookie) : null;
      const hasOmCookie = Boolean(omCookieMatch);
      const authorization = c.req.header('authorization')?.trim() || undefined;
      const bearerMatch = !hasOmCookie && authorization ? /^Bearer\s+(\S+)$/i.exec(authorization) : null;
      const isBearerAuth = Boolean(bearerMatch);

      if (!isBearerAuth && !verifySameOriginCsrf(c, options.allowedOrigins)) return null;

      const forwardHeaders: Record<string, string> = {
        'content-type': 'application/json',
        [INTERNAL_SERVICE_TOKEN_HEADER]: options.serviceToken,
      };
      if (hasOmCookie && cookie) {
        forwardHeaders.cookie = cookie;
      } else if (isBearerAuth && authorization) {
        forwardHeaders.authorization = authorization;
      } else if (cookie) {
        forwardHeaders.cookie = cookie;
      }

      let response: Response;
      try {
        response = await doFetch(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
          headers: forwardHeaders,
          body: JSON.stringify({
            ...(cookie && !isBearerAuth ? { cookie } : {}),
            ...(isBearerAuth && authorization ? { authorization } : {}),
            ...(requestedWorkspaceId ? { workspaceId: requestedWorkspaceId } : {}),
          }),
        });
      } catch {
        throw new IdentityResolutionError(503, 'Session resolution service unavailable');
      }
      if (response.status === 401) {
        await response.body?.cancel();
        return null;
      }
      if (response.status === 403) {
        await response.body?.cancel();
        throw new IdentityResolutionError(403, 'Session resolution forbidden');
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new IdentityResolutionError(503, `Session resolution failed with HTTP ${response.status}`);
      }

      let rawPayload: unknown;
      try {
        rawPayload = await response.json();
      } catch {
        throw new IdentityResolutionError(503, 'Malformed session resolution response');
      }
      const normalized = normalizeResolvedIdentity(rawPayload);
      if (!normalized) return null;
      const { identity, rejectedWorkspaceIds } = normalized;

      const targetWorkspaceId = requestedWorkspaceId || identity.activeWorkspaceId;
      if (!targetWorkspaceId || !/^[\w-]+$/.test(targetWorkspaceId)) {
        if (!requestedWorkspaceId && rejectedWorkspaceIds.size > 0) {
          throw new IdentityResolutionError(403, 'Workspace lifecycle does not permit access');
        }
        return null;
      }
      if (rejectedWorkspaceIds.has(targetWorkspaceId)) {
        throw new IdentityResolutionError(403, 'Workspace lifecycle does not permit access');
      }

      const matched = identity.workspaces.find(ws => ws.workspaceId === targetWorkspaceId);
      const deriveCookieSessionSecret = (): string | undefined => {
        const sessionSeed = identity.sessionId || omCookieMatch?.[1];
        return sessionSeed ? `om-session:${sessionSeed}` : undefined;
      };

      if (matched) {
        const writable = matched.writable && !identity.frozen && !matched.frozen;
        // Read-only PATs never receive a sessionSecret so they cannot seed a fallback cookie row in tv_auth_sessions.
        const sessionSecret = !isBearerAuth
          ? deriveCookieSessionSecret()
          : writable && bearerMatch?.[1]
            ? `om-pat:${createHmac('sha256', patSessionHmacKey)
                .update(JSON.stringify(['om-pat-v1', matched.workspaceId, bearerMatch[1]]))
                .digest('hex')}`
            : undefined;
        return {
          actor: {
            appUserId: identity.appUserId,
            workspaceId: matched.workspaceId,
            ...(matched.workspaceType ? { workspaceType: matched.workspaceType } : {}),
            memberId: matched.memberId ?? identity.appUserId,
            role: matched.role ?? 'member',
            writable,
            ...(identity.displayName ? { displayName: identity.displayName } : {}),
            ...(identity.avatarUrl !== undefined ? { avatarUrl: identity.avatarUrl } : {}),
          },
          authUserId: identity.authUserId,
          ...(sessionSecret ? { sessionSecret } : {}),
        };
      }

      // Never widen a workspace-scoped Bearer PAT to another workspace via AMR fallback.
      if (isBearerAuth || !options.amr) return null;
      const actor = await options.amr.membership(identity.authUserId, targetWorkspaceId);
      if (!actor || actor.workspaceId !== targetWorkspaceId) return null;
      const sessionSecret = deriveCookieSessionSecret();
      return {
        actor: {
          ...actor,
          writable: actor.writable && !identity.frozen,
          ...(identity.displayName ? { displayName: identity.displayName } : {}),
          ...(identity.avatarUrl !== undefined ? { avatarUrl: identity.avatarUrl } : {}),
        },
        authUserId: identity.authUserId,
        ...(sessionSecret ? { sessionSecret } : {}),
      };
    },
  };
}
