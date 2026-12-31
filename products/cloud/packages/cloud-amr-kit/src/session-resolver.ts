import { createHash } from 'node:crypto';

export const INTERNAL_SESSION_RESOLVE_PATH = '/api/internal/session/resolve';
export const INTERNAL_SERVICE_TOKEN_HEADER = 'x-internal-service-token';

export interface CloudWorkspaceActor {
  readonly userId: string;
  readonly authUserId: string;
  readonly appUserId: string;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceType: 'personal' | 'team';
  readonly memberId: string;
  readonly role: 'owner' | 'admin' | 'member';
  readonly writable: boolean;
  readonly authMethod: 'session' | 'pat' | 'dev';
  readonly scopes: readonly string[];
  readonly lifecycleState: string;
  readonly email?: string | null;
  readonly displayName?: string;
}

export function hasActorScope(actor: Pick<CloudWorkspaceActor, 'scopes'>, scope: string): boolean {
  return actor.scopes.includes('*') || actor.scopes.includes(scope);
}

export interface SessionResolveHeaders {
  readonly cookie?: string;
  readonly authorization?: string;
  readonly workspaceId?: string;
}

export interface CloudSessionResolver {
  readonly mode: 'host' | 'dev';
  resolve(headers: SessionResolveHeaders): Promise<CloudWorkspaceActor | null>;
}

export class CloudAuthError extends Error {
  readonly status: 401 | 403 | 503;
  readonly code: string;

  constructor(status: 401 | 403 | 503, code: string, message: string) {
    super(message);
    this.name = 'CloudAuthError';
    this.status = status;
    this.code = code;
  }
}

const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function verifySameOriginCsrf(
  method: string,
  headers: { readonly origin?: string; readonly referer?: string },
  allowedOrigins: readonly string[],
): boolean {
  if (SAFE_HTTP_METHODS.has(method.toUpperCase())) return true;
  if (allowedOrigins.length === 0) return false;
  if (headers.origin !== undefined) {
    return allowedOrigins.includes(headers.origin);
  }
  if (!headers.referer) return false;
  try {
    return allowedOrigins.includes(new URL(headers.referer).origin);
  } catch {
    // fail-open: malformed referer fails CSRF check cleanly without throwing.
    return false;
  }
}

interface RawWorkspaceEntry {
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceType: 'personal' | 'team';
  readonly workspaceMemberId: string;
  readonly role: 'owner' | 'admin' | 'member';
  readonly lifecycleState: string;
  readonly effectiveWriteAccess: 'writable' | 'read_only';
}

function isWorkspaceEntry(raw: unknown): raw is RawWorkspaceEntry {
  if (!raw || typeof raw !== 'object') return false;
  const ws = raw as Record<string, unknown>;
  return (
    typeof ws.workspaceId === 'string' &&
    ws.workspaceId.trim().length > 0 &&
    typeof ws.workspaceName === 'string' &&
    (ws.workspaceType === 'personal' || ws.workspaceType === 'team') &&
    typeof ws.workspaceMemberId === 'string' &&
    ws.workspaceMemberId.trim().length > 0 &&
    (ws.role === 'owner' || ws.role === 'admin' || ws.role === 'member') &&
    typeof ws.lifecycleState === 'string' &&
    (ws.effectiveWriteAccess === 'writable' || ws.effectiveWriteAccess === 'read_only')
  );
}

function coalesceKey(headers: SessionResolveHeaders): string {
  const hash = createHash('sha256')
    .update(headers.cookie ?? '')
    .update('\0')
    .update(headers.authorization ?? '')
    .update('\0')
    .update(headers.workspaceId ?? '')
    .digest('hex');
  return hash;
}

export interface HostSessionResolverOptions {
  readonly baseUrl: string;
  readonly serviceToken: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly cacheTtlMs?: number;
}

/**
 * Reusable Contract 1 session resolver (`POST /api/internal/session/resolve`) with
 * singleflight coalescing and bounded short TTL caching to prevent burst storms when
 * the browser loads multiple endpoints in parallel.
 */
export function createHostSessionResolver(options: HostSessionResolverOptions): CloudSessionResolver {
  const baseUrl = new URL(options.baseUrl);
  const serviceToken = options.serviceToken.trim();
  if (!['http:', 'https:'].includes(baseUrl.protocol) || serviceToken.length < 16) {
    throw new Error('Invalid host session resolver configuration');
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5_000;
  const cacheTtlMs = options.cacheTtlMs ?? 3_000;
  const inflight = new Map<string, Promise<CloudWorkspaceActor | null>>();
  const cache = new Map<string, { expiresAt: number; actor: CloudWorkspaceActor }>();

  async function resolveUncached(headers: SessionResolveHeaders): Promise<CloudWorkspaceActor | null> {
    if (!headers.cookie && !headers.authorization) return null;
    const url = new URL(INTERNAL_SESSION_RESOLVE_PATH, baseUrl);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'content-type': 'application/json',
          [INTERNAL_SERVICE_TOKEN_HEADER]: serviceToken,
        },
        body: JSON.stringify({
          ...(headers.cookie ? { cookie: headers.cookie } : {}),
          ...(headers.authorization ? { authorization: headers.authorization } : {}),
          ...(headers.workspaceId ? { workspaceId: headers.workspaceId } : {}),
        }),
      });
    } catch {
      throw new CloudAuthError(503, 'AUTH_UNAVAILABLE', 'Session service is temporarily unavailable.');
    }

    if (response.status === 401) {
      void response.body?.cancel().catch(() => {
        // fail-open: body drain on 401 is best-effort.
      });
      return null;
    }
    if (response.status === 403) {
      void response.body?.cancel().catch(() => {
        // fail-open: body drain on 403 is best-effort.
      });
      throw new CloudAuthError(403, 'WORKSPACE_FORBIDDEN', 'Workspace access denied.');
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {
        // fail-open: body drain on non-2xx is best-effort.
      });
      throw new CloudAuthError(503, 'AUTH_UNAVAILABLE', `Session service returned HTTP ${response.status}.`);
    }

    const raw = (await response.json().catch(() => {
      // fail-open: malformed JSON session payload is treated as invalid response below.
      return null;
    })) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') {
      throw new CloudAuthError(503, 'AUTH_UNAVAILABLE', 'Invalid session response payload.');
    }
    if (raw.authenticated !== true) return null;

    const user = raw.user as Record<string, unknown> | undefined;
    const workspaces = Array.isArray(raw.workspaces) ? raw.workspaces.filter(isWorkspaceEntry) : [];
    const activeWorkspaceId =
      typeof raw.activeWorkspaceId === 'string' && raw.activeWorkspaceId.trim()
        ? raw.activeWorkspaceId.trim()
        : '';
    if (
      !user ||
      typeof user.authUserId !== 'string' ||
      !user.authUserId.trim() ||
      typeof user.appUserId !== 'string' ||
      !user.appUserId.trim() ||
      !activeWorkspaceId
    ) {
      throw new CloudAuthError(503, 'AUTH_UNAVAILABLE', 'Incomplete session identity payload.');
    }

    const targetWorkspaceId = headers.workspaceId?.trim() || activeWorkspaceId;
    const matched = workspaces.find((ws) => ws.workspaceId === targetWorkspaceId);
    if (!matched) {
      throw new CloudAuthError(403, 'WORKSPACE_FORBIDDEN', 'Requested workspace is not accessible.');
    }

    const rawAuthMethod = raw.authMethod;
    const isPat = rawAuthMethod === 'pat' || (typeof raw.sessionId === 'string' && raw.sessionId.startsWith('pat:'));
    const authMethod: 'session' | 'pat' | 'dev' = isPat
      ? 'pat'
      : rawAuthMethod === 'dev' || raw.mode === 'dev'
        ? 'dev'
        : 'session';
    const scopes = Array.isArray(raw.scopes)
      ? raw.scopes.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : isPat
        ? []
        : ['*'];

    const writable =
      matched.effectiveWriteAccess === 'writable' &&
      matched.lifecycleState !== 'locked' &&
      matched.lifecycleState !== 'frozen';

    return {
      userId: user.appUserId.trim(),
      authUserId: user.authUserId.trim(),
      appUserId: user.appUserId.trim(),
      workspaceId: matched.workspaceId,
      workspaceName: matched.workspaceName,
      workspaceType: matched.workspaceType,
      memberId: matched.workspaceMemberId,
      role: matched.role,
      writable,
      authMethod,
      scopes,
      lifecycleState: matched.lifecycleState,
      email: typeof user.email === 'string' ? user.email : null,
      displayName: typeof user.displayName === 'string' ? user.displayName : '',
    };
  }

  return {
    mode: 'host',
    async resolve(headers) {
      if (!headers.cookie && !headers.authorization) return null;
      const key = coalesceKey(headers);
      const now = Date.now();
      const cached = cache.get(key);
      if (cached && cached.expiresAt > now) {
        return cached.actor;
      }
      const existing = inflight.get(key);
      if (existing) return existing;

      const task = resolveUncached(headers)
        .then((actor) => {
          if (actor && cacheTtlMs > 0) {
            if (cache.size > 512) {
              const firstKey = cache.keys().next().value;
              if (firstKey !== undefined) cache.delete(firstKey);
            }
            cache.set(key, { expiresAt: Date.now() + cacheTtlMs, actor });
          }
          return actor;
        })
        .finally(() => {
          inflight.delete(key);
        });
      inflight.set(key, task);
      return task;
    },
  };
}

export function createDevSessionResolver(
  overrides?: Partial<CloudWorkspaceActor>,
): CloudSessionResolver {
  const actor: CloudWorkspaceActor = {
    userId: overrides?.userId ?? 'dev-user-001',
    authUserId: overrides?.authUserId ?? 'dev-auth-001',
    appUserId: overrides?.appUserId ?? 'dev-user-001',
    workspaceId: overrides?.workspaceId ?? 'dev-workspace-001',
    workspaceName: overrides?.workspaceName ?? 'Local Dev Workspace',
    workspaceType: overrides?.workspaceType ?? 'personal',
    memberId: overrides?.memberId ?? 'dev-member-001',
    role: overrides?.role ?? 'owner',
    writable: overrides?.writable ?? true,
    authMethod: overrides?.authMethod ?? 'dev',
    scopes: overrides?.scopes ?? ['*'],
    lifecycleState: overrides?.lifecycleState ?? 'active',
    email: overrides?.email ?? 'dev@local.test',
    displayName: overrides?.displayName ?? 'Local Developer',
  };
  return {
    mode: 'dev',
    async resolve() {
      return actor;
    },
  };
}
