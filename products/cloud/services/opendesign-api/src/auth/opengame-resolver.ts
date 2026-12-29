import type { IncomingMessage } from 'node:http';
import type {
  OpenGameResolvedWorkspace,
  OpenGameSessionResolveRequest,
  OpenGameSessionResolveResponse,
  OpenGameWorkspaceSelectRequest,
  OpenGameWorkspaceSelectResponse,
} from '@open-design/contracts';
import { AuthError, httpUrl } from './common.js';
import type { Identity } from './identity.js';
import {
  isMutatingHttpMethod,
  mapLifecycleState,
  verifyBrowserSameOrigin,
  type IdentityResolver,
  type ResolvedIdentitySession,
} from './identity-resolver.js';
import type { BrowserWorkspaceLookup } from './routes.js';
import type { Session } from './session.js';

export interface OpenGameResolverOptions {
  baseUrl: string;
  serviceToken: string;
  appPublicOrigin: string;
  mergedOrigins?: readonly string[];
  fetcher?: typeof fetch;
  timeoutMs?: number;
}

function headerString(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (Array.isArray(value)) return value.join('; ').trim() || undefined;
  return undefined;
}

function isValidWorkspaceEntry(item: unknown): item is OpenGameResolvedWorkspace {
  if (!item || typeof item !== 'object') return false;
  const ws = item as Record<string, unknown>;
  return typeof ws.workspaceId === 'string' && Boolean(ws.workspaceId.trim()) &&
    typeof ws.workspaceName === 'string' &&
    (ws.workspaceType === 'personal' || ws.workspaceType === 'team') &&
    typeof ws.workspaceMemberId === 'string' && Boolean(ws.workspaceMemberId.trim()) &&
    (ws.role === 'owner' || ws.role === 'admin' || ws.role === 'member') &&
    typeof ws.lifecycleState === 'string' &&
    (ws.effectiveWriteAccess === 'writable' || ws.effectiveWriteAccess === 'read_only');
}

function parseResolvePayload(raw: unknown): OpenGameSessionResolveResponse {
  if (!raw || typeof raw !== 'object') throw new AuthError(502, 'AUTH_UNAVAILABLE');
  const data = raw as Record<string, unknown>;
  if (data.authenticated !== true) throw new AuthError(401, 'UNAUTHORIZED');
  const user = data.user as Record<string, unknown> | undefined;
  if (!user || typeof user.authUserId !== 'string' || !user.authUserId.trim() ||
      typeof user.appUserId !== 'string' || !user.appUserId.trim() ||
      typeof data.sessionId !== 'string' || !data.sessionId.trim() ||
      typeof data.credentialRevision !== 'string' || !data.credentialRevision.trim() ||
      typeof data.activeWorkspaceId !== 'string' || !data.activeWorkspaceId.trim() ||
      !Array.isArray(data.workspaces) || !data.workspaces.every(isValidWorkspaceEntry)) {
    throw new AuthError(502, 'AUTH_UNAVAILABLE');
  }
  return {
    authenticated: true,
    mode: data.mode === 'dev' ? 'dev' : 'oidc',
    sessionId: data.sessionId,
    credentialRevision: data.credentialRevision,
    user: {
      authUserId: user.authUserId,
      appUserId: user.appUserId,
      displayName: typeof user.displayName === 'string' ? user.displayName : '',
      email: typeof user.email === 'string' ? user.email : null,
      avatarUrl: typeof user.avatarUrl === 'string' ? user.avatarUrl : null,
    },
    activeWorkspaceId: data.activeWorkspaceId,
    workspaces: data.workspaces,
    canSwitchWorkspace: Boolean(data.canSwitchWorkspace),
    amrConsoleUrl: typeof data.amrConsoleUrl === 'string' ? data.amrConsoleUrl : null,
  };
}

function buildResolvedSession(payload: OpenGameSessionResolveResponse): ResolvedIdentitySession {
  const session: Session = {
    id: `opengame:${payload.sessionId}`,
    authUserId: payload.user.authUserId,
    appUserId: payload.user.appUserId,
    email: payload.user.email ?? '',
    name: payload.user.displayName || null,
    avatarUrl: payload.user.avatarUrl ?? null,
    activeWorkspaceId: payload.activeWorkspaceId,
    credentialRevision: payload.credentialRevision,
  };

  function toIdentity(workspaceId?: string | null): Identity {
    const requested = workspaceId?.trim() || payload.activeWorkspaceId;
    const matched = payload.workspaces.find(ws => ws.workspaceId === requested) ?? null;
    if (workspaceId && !matched) {
      throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
    }
    return {
      authUserId: payload.user.authUserId,
      appUserId: payload.user.appUserId,
      email: payload.user.email ?? '',
      name: payload.user.displayName || null,
      image: payload.user.avatarUrl ?? null,
      workspace: matched ? {
        workspaceId: matched.workspaceId,
        workspaceName: matched.workspaceName,
        workspaceType: matched.workspaceType,
        role: matched.role,
        lifecycleState: mapLifecycleState(matched.lifecycleState),
        workspaceMemberId: matched.workspaceMemberId,
        effectiveWriteAccess: matched.effectiveWriteAccess,
      } : null,
      workspaces: payload.workspaces.map(ws => ({
        workspaceId: ws.workspaceId,
        workspaceName: ws.workspaceName,
        workspaceType: ws.workspaceType,
        role: ws.role,
        lifecycleState: mapLifecycleState(ws.lifecycleState),
      })),
    };
  }

  return { payload, session, toIdentity };
}

/**
 * Contract 1 `IdentityResolver` backed by `opengame-api` internal HTTP endpoints:
 * - `POST /api/internal/session/resolve`
 * - `POST /api/internal/session/workspace`
 * Authenticated strictly via `x-internal-service-token` (`OPENGAME_SESSION_RESOLVE_TOKEN`).
 */
export function createOpenGameIdentityResolver(options: OpenGameResolverOptions): IdentityResolver {
  const base = httpUrl(options.baseUrl).href.replace(/\/+$/, '');
  const expectedOrigin = httpUrl(options.appPublicOrigin).origin;
  const serviceToken = options.serviceToken.trim();
  if (!serviceToken) {
    throw new Error('OPENGAME_SESSION_RESOLVE_TOKEN is required when OPENGAME_INTERNAL_BASE_URL is configured');
  }
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5000;

  async function callInternal<T>(route: string, body: object): Promise<{ status: number; data: T | null }> {
    let response: Response;
    try {
      response = await fetcher(base + route, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-internal-service-token': serviceToken,
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new AuthError(503, 'AUTH_UNAVAILABLE');
    }

    const data = await response.json().catch(() => null) as T | null;
    return { status: response.status, data };
  }

  function extractCredentials(req: IncomingMessage): { cookie?: string; authorization?: string } {
    const cookie = headerString(req.headers.cookie);
    const authorization = headerString(req.headers.authorization);
    return {
      ...(cookie && { cookie }),
      ...(authorization && { authorization }),
    };
  }

  function assertMutationOriginIfCookieBacked(req: IncomingMessage, creds: { cookie?: string; authorization?: string }) {
    // Enforce same-origin CSRF check on mutating browser requests before resolving the session.
    if (isMutatingHttpMethod(req.method) && (creds.cookie || !creds.authorization)) {
      verifyBrowserSameOrigin(req, expectedOrigin, options.mergedOrigins);
    }
  }

  async function resolveInternal(
    req: IncomingMessage,
    workspaceId?: string | null,
    skipCsrfCheck = false,
  ): Promise<ResolvedIdentitySession | null> {
    const creds = extractCredentials(req);
    if (!skipCsrfCheck) {
      assertMutationOriginIfCookieBacked(req, creds);
    }

    const url = new URL(req.url ?? '/', expectedOrigin);
    const bootstrap =
      req.method === 'GET' &&
      url.pathname === '/api/design/session' &&
      !workspaceId &&
      !creds.authorization &&
      Boolean(creds.cookie) &&
      ['x-openmotion-workspace-id', 'x-od-workspace-id', 'x-od-workspace-member-id', 'x-workspace-id'].every(
        name => req.headers[name] === undefined,
      ) &&
      ['workspaceId', 'workspaceMemberId'].every(name => !url.searchParams.has(name));

    const payload: OpenGameSessionResolveRequest = {
      ...(bootstrap && { allowPersonalRecovery: true }),
      ...creds,
      ...(workspaceId ? { workspaceId } : {}),
    };
    const { status, data } = await callInternal<OpenGameSessionResolveResponse | { authenticated?: false; error?: string }>(
      '/api/internal/session/resolve',
      payload,
    );

    if (status === 401) return null;
    if (status === 403) throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
    if (status === 400) throw new AuthError(400, 'INVALID_ARGUMENT');
    if (status >= 500) throw new AuthError(503, 'AUTH_UNAVAILABLE');
    if (status !== 200 || !data) throw new AuthError(502, 'AUTH_UNAVAILABLE');
    if ((data as { authenticated?: boolean }).authenticated === false) return null;

    return buildResolvedSession(parseResolvePayload(data));
  }

  return {
    mode: 'opengame',

    async resolve(req, workspaceId) {
      return resolveInternal(req, workspaceId, false);
    },

    async selectWorkspace(req, workspaceId) {
      const target = workspaceId.trim();
      if (!target) throw new AuthError(400, 'INVALID_ARGUMENT');
      const creds = extractCredentials(req);
      assertMutationOriginIfCookieBacked(req, creds);

      const body: OpenGameWorkspaceSelectRequest = {
        ...creds,
        workspaceId: target,
      };
      const { status, data } = await callInternal<OpenGameWorkspaceSelectResponse | { error?: string }>(
        '/api/internal/session/workspace',
        body,
      );
      if (status === 401) throw new AuthError(401, 'UNAUTHORIZED');
      if (status === 403) throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
      if (status === 400) throw new AuthError(400, 'INVALID_ARGUMENT');
      if (status !== 200 || !data || !('ok' in data) || data.ok !== true || typeof data.activeWorkspaceId !== 'string') {
        throw new AuthError(503, 'AUTH_UNAVAILABLE');
      }
      return data;
    },

    async isSessionLive(sessionId: string): Promise<boolean> {
      const normalized = sessionId.startsWith('opengame:') ? sessionId.slice('opengame:'.length) : sessionId;
      if (!normalized.trim()) return false;
      const { status, data } = await callInternal<{ active?: boolean }>(
        '/api/internal/session/resolve',
        { sessionId: normalized },
      );
      return status === 200 && Boolean(data?.active);
    },

    async browserWorkspace(req: IncomingMessage): Promise<BrowserWorkspaceLookup | undefined> {
      const initial = await resolveInternal(req, undefined, false);
      if (!initial) return undefined;
      let calls = 0;
      return async (workspaceId: string) => {
        calls += 1;
        // First lookup uses the freshly verified session only when targeting the session's active workspace;
        // cross-workspace operations and subsequent rechecks (e.g. after DB lock waits) re-verify
        // live membership, workspaceMemberId, and effectiveWriteAccess against opengame-api.
        const current =
          calls === 1 && workspaceId === initial.payload.activeWorkspaceId
            ? initial
            : await resolveInternal(req, workspaceId, true);
        if (!current || current.session.id !== initial.session.id ||
            current.session.appUserId !== initial.session.appUserId ||
            current.session.credentialRevision !== initial.session.credentialRevision) {
          throw new AuthError(401, 'UNAUTHORIZED');
        }
        return current.toIdentity(workspaceId);
      };
    },

    async requireSession(req: IncomingMessage): Promise<Session> {
      const resolved = await resolveInternal(req, undefined, false);
      if (!resolved) throw new AuthError(401, 'UNAUTHORIZED');
      return resolved.session;
    },
  };
}
