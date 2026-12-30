import type { Context, MiddlewareHandler } from 'hono';
import { claudeSignIn, cloudMcpPostAuthorizationInstructions } from '../../shared/integration.ts';
import type { PublicBase } from '../../shared/public-base.ts';
import {
  hasMinRole,
  hasScope,
  resolveEffectiveWriteAccess,
  ROLE_RANK,
  type AuthContext,
  type AuthEntry,
  type EffectiveWriteAccess,
  type PatScope,
  type WorkspaceRole,
  type WriteAccessBlockedReason,
} from '../contracts/auth.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { AppConfig } from '../infra/config.ts';
import { createLogger } from '../infra/logger.ts';
import {
  mapAmrRoleToMotionRole,
  type AmrIdentityClient,
} from './amr-identity.ts';
import { createDevTenantProvisioner, verifyDevPat } from './dev-auth.ts';
import {
  activeOAuthContext,
  buildOAuth21Config,
  isOAuthAccessToken,
  verifyOAuthAccessToken,
  type OAuth21Config,
} from './oauth21.ts';
import type { OidcService } from './oidc.ts';
import { activePatContext, isPatToken, verifyPat } from './pat.ts';
import { resolvePreviewTokenSecret } from './preview-token.ts';
import { isPilotTurnGrantLive } from './pilot-turn-grants.ts';
import { isPilotTurnToken, verifyPilotTurnToken, type PilotTurnClaims } from './pilot-turn-token.ts';
import {
  readBrowserSessionToken,
  isMutatingMethod,
  parseCookies,
  resolveBrowserSession,
  verifyCsrfOrigin,
} from './session.ts';
import {
  recoverRevokedBrowserSessionWorkspace,
  syncSessionCachesAfterWorkspaceSwitch,
} from './workspace-sync.ts';
import { studioOwnerLabel } from './studio-owner.ts';
import { intersectScopesWithRole, type AuthKeyValueCache, type AuthStore } from './store.ts';

export type AuthEnv = {
  Variables: {
    auth: AuthContext;
    isSynthetic?: boolean;
    previewStudioOrigin?: string;
    previewAssetBase?: string;
    mergedSiteBase?: PublicBase;
    csrfTokenHash?: string;
    sessionTokenHash?: string;
  };
};

export const preventAuthStorage: MiddlewareHandler<AuthEnv> = async (c, next) => {
  await next();
  const policy = c.res.headers.get('Cache-Control');
  if (!policy?.split(',').some(value => value.trim().toLowerCase() === 'no-store')) {
    c.res.headers.append('Cache-Control', 'no-store');
  }
};

export function optionalBrowserAuth(
  authenticate: MiddlewareHandler<AuthEnv>,
  allowGuestFallback?: (c: Context<AuthEnv>) => boolean,
): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    if (c.req.header('authorization') !== undefined) return authenticate(c, next);
    if (!readBrowserSessionToken(parseCookies(c.req.header('cookie')))) return next();
    if (!allowGuestFallback) return authenticate(c, next);
    const canFallback = allowGuestFallback(c);

    // Keep downstream errors (including private item 404s) outside the session fallback.
    try {
      const response = await authenticate(c, async () => {});
      if (response && (!canFallback || (response.status !== 401 && response.status !== 404))) return response;
    } catch (err) {
      if (!canFallback || !isCloudError(err) || (err.status !== 401 && err.code !== 'PROJECT_NOT_FOUND')) throw err;
    }
    await next();
  };
}

export interface AuthMiddlewareDeps {
  config: AppConfig;
  store: AuthStore;
  cache?: AuthKeyValueCache;
  oidc?: OidcService;
  oauth21?: OAuth21Config;
  amrIdentity?: AmrIdentityClient;
  /**
   * When true, even in AUTH_MODE=dev, `/mcp` requires an explicit Bearer token (`DEV_PAT` or DB PAT/OAuth).
   * Defaults to false so local Compose DX works smoothly when no Authorization header AND no Cookie are sent.
   */
  requireBearerOnDevMcp?: boolean;
  /**
   * True while the Pilot turn a per-turn MCP token names is still running (OPEND-6188). Wired to the cloud
   * bridge; when absent (no cloud bridge), Pilot turn tokens are rejected with 401. A `CloudError` it throws
   * (503 while the bridge shuts down) is returned as is, so Pilot retries instead of ending the turn.
   */
  isPilotTurnActive?: (claims: PilotTurnClaims) => Promise<boolean>;
  /**
   * Stops a running Pilot turn whose person can no longer change projects (OPEND-6489), so the Agent stops editing
   * the files mounted in its sandbox. Wired to the cloud bridge.
   */
  stopPilotTurn?: (claims: PilotTurnClaims, reason: string) => Promise<void>;
}

const pilotTurnLog = createLogger({ bindings: { component: 'pilot-turn-auth' } });

/** Shown in the conversation when a Pilot turn is stopped because its person lost write access (OPEND-6489). */
export const PILOT_TURN_ACCESS_LOST_MESSAGE = 'You can no longer edit in this workspace, so the cloud Agent stopped.';

/**
 * What the cloud Pilot Agent may do on `/mcp` during one turn: game, Motion project, media and export tools, no
 * admin. Exports are allowed because the local Agent can export a Motion video too (OPEND-6350).
 */
export const PILOT_TURN_SCOPES: readonly PatScope[] = [
  'projects:read',
  'projects:write',
  'assets:read',
  'assets:write',
  'media:generate',
  'exports:write',
  'mcp:tools',
];

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

function buildWwwAuthenticateHeader(resourceMetadataUrl: string, error?: string): string {
  const parts = [`Bearer resource_metadata="${resourceMetadataUrl}"`];
  if (error) parts.push(`error="${error}"`);
  return parts.join(', ');
}

function buildMcpAuthGuidance(
  publicOrigin: string,
  resourceMetadataUrl: string,
  product: AppConfig['APP_PRODUCT'],
  patAuthEnabled: boolean,
) {
  const server = product === 'opengame' ? 'opendesign' : 'openmotion';
  const origin = publicOrigin.replace(/\/+$/, '');
  return {
    preferred: 'oauth2.1' as const,
    mcpUrl: `${origin}/mcp`,
    installGuideUrl: `${origin}/install.md`,
    installGuideAudience: 'agent' as const,
    connectPageUrl: `${origin}/mcp-setup`,
    postAuthorizationInstructions: cloudMcpPostAuthorizationInstructions(origin, undefined, 'en', product),
    ...(patAuthEnabled ? { patSettingsUrl: `${origin}/settings/account#account-tokens` } : {}),
    resourceMetadataUrl,
    cli: {
      codex: `codex mcp add ${server} --url '${origin}/mcp' && codex mcp login ${server}`,
      claude: `claude mcp add --transport http --scope user ${server} '${origin}/mcp'\n# ${claudeSignIn(server)}`,
    },
  };
}

async function resolveBearerAuth(
  deps: AuthMiddlewareDeps,
  oauthCfg: OAuth21Config,
  token: string,
  requestedWorkspaceId: string | null,
  provisionDev: () => Promise<AuthContext>,
  mediaResourceRequest = false,
): Promise<AuthContext | null> {
  // Pilot turn tokens are accepted only by the `/mcp` middleware, never on other API routes.
  if (isPilotTurnToken(token)) return null;

  // 1. In AUTH_MODE=dev, accept configured DEV_PAT first.
  if (deps.config.AUTH_MODE === 'dev' && verifyDevPat(token, deps.config)) {
    return provisionDev();
  }

  // 2. Personal Access Token (`om_pat_<prefix>_<secret>`).
  if (isPatToken(token)) {
    if (!deps.config.PAT_AUTH_ENABLED) return null;
    return verifyPat(deps.store, token, {
      authMode: deps.config.AUTH_MODE,
      cache: deps.cache,
    });
  }

  // 3. OAuth 2.1 proxy access token (`om_oat_...`).
  if (isOAuthAccessToken(token)) {
    if (!mediaResourceRequest && deps.config.APP_PRODUCT === 'opengame') return null;
    return verifyOAuthAccessToken(deps.store, token, {
      authMode: deps.config.AUTH_MODE,
      expectedResource: oauthCfg.resourceUrl,
      cache: deps.cache,
    });
  }

  // 4. Direct OIDC / delegated OAuth 2.1 JWT verified via JWKS (`jose`).
  if (deps.oidc && token.split('.').length === 3) {
    const expectedAudience =
      oauthCfg.mode === 'delegated' && (mediaResourceRequest || deps.config.APP_PRODUCT !== 'opengame')
        ? [oauthCfg.resourceUrl, deps.config.OIDC_CLIENT_ID ?? oauthCfg.resourceUrl]
        : deps.config.OIDC_CLIENT_ID;
    return deps.oidc.verifyBearerJwt(deps.store, token, {
      expectedAudience,
      requestedWorkspaceId,
    });
  }

  return null;
}

/**
 * Resolves a per-turn Pilot MCP access token (`og_ptt_...`). Returns `invalid` for a bad, expired or unsupported
 * token, a turn whose grant was revoked or has expired, or a user who is no longer a workspace member, and
 * `ended` for a valid token whose turn is no longer running.
 */
async function resolvePilotTurnAuth(
  deps: AuthMiddlewareDeps,
  token: string,
): Promise<AuthContext | 'invalid' | 'ended'> {
  if (!deps.isPilotTurnActive) return 'invalid';
  let secret: string;
  try {
    // Same secret as preview tokens; the token envelope derives its own domain-separated key.
    secret = resolvePreviewTokenSecret(deps.config);
  } catch {
    return 'invalid';
  }
  const claims = verifyPilotTurnToken(token, secret);
  if (!claims) return 'invalid';
  if (!(await isPilotTurnGrantLive(deps.store, claims))) return 'invalid';
  const membership = await deps.store.findMembership(claims.workspaceId, claims.userId);
  if (!membership) return 'invalid';
  if (!(await deps.isPilotTurnActive(claims))) return 'ended';
  // The person's current role and whether the workspace accepts writes, as for a browser request (60s AMR cache).
  let role: WorkspaceRole = membership.role;
  let effectiveWriteAccess: EffectiveWriteAccess | undefined;
  let writeAccessBlockedReason: WriteAccessBlockedReason | undefined;
  let resolvedAppUserId: string | null = membership.user.appUserId ?? null;
  let amrWorkspaceMemberId: AuthContext['amrWorkspaceMemberId'];
  let amrWorkspaceRole: AuthContext['amrWorkspaceRole'];
  let amrWorkspaceLifecycleState: AuthContext['amrWorkspaceLifecycleState'];
  if (deps.config.AUTH_MODE === 'oidc' && deps.amrIdentity) {
    try {
      const lookup = await deps.amrIdentity.lookupIdentity(membership.user.oidcSub, {
        ...(membership.workspace.externalWorkspaceId
          ? { externalWorkspaceId: membership.workspace.externalWorkspaceId }
          : {}),
      });
      if (lookup.kind !== 'ok') return 'invalid';
      if (typeof lookup.data.appUserId === 'string' && lookup.data.appUserId.trim()) {
        resolvedAppUserId = lookup.data.appUserId.trim();
      }
      if (membership.workspace.externalWorkspaceId) {
        if (!lookup.data.workspace) return 'invalid';
        amrWorkspaceMemberId = lookup.data.workspace.workspaceMemberId;
        amrWorkspaceRole = lookup.data.workspace.role;
        amrWorkspaceLifecycleState = lookup.data.workspace.lifecycleState;
        // AMR has no viewer role, so the lower of the two roles counts.
        const amrRole = mapAmrRoleToMotionRole(lookup.data.workspace.role);
        if (ROLE_RANK[amrRole] < ROLE_RANK[role]) role = amrRole;
        effectiveWriteAccess = resolveEffectiveWriteAccess(
          lookup.data.workspace.effectiveWriteAccess,
          lookup.data.workspace.lifecycleState,
        );
        if (effectiveWriteAccess !== 'writable') {
          writeAccessBlockedReason =
            effectiveWriteAccess === 'read_only' ? 'workspace_read_only' : 'workspace_write_access_unknown';
        }
      }
    } catch {
      // AMR cannot be asked now: reads go on, writes wait until it answers.
      effectiveWriteAccess = 'unknown';
      writeAccessBlockedReason = 'workspace_write_access_unknown';
    }
  }
  // Files the Agent edits in its sandbox reach Shelf without a tool call, so a turn whose person can no longer write
  // is stopped, not only refused writes (OPEND-6489). An unknown answer does not stop it.
  if ((ROLE_RANK[role] < ROLE_RANK.editor || effectiveWriteAccess === 'read_only') && deps.stopPilotTurn) {
    // Not awaited: Pilot waits for this call while it is asked to cancel the input.
    void deps.stopPilotTurn(claims, PILOT_TURN_ACCESS_LOST_MESSAGE).catch(error => {
      pilotTurnLog.warn('Could not stop a Pilot turn after its person lost write access', {
        chatId: claims.chatId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }
  // The Agent acts as the person, never above editor: a viewer's turn or read-only/unknown workspace cannot write.
  const cappedRole: WorkspaceRole = ROLE_RANK[role] < ROLE_RANK.editor ? role : 'editor';
  const writable = effectiveWriteAccess === undefined || effectiveWriteAccess === 'writable';
  const scopeRoleCeiling: WorkspaceRole = writable ? cappedRole : 'viewer';
  return {
    workspaceId: membership.workspace.id,
    userId: membership.user.id,
    role: cappedRole,
    ...(effectiveWriteAccess !== undefined ? { effectiveWriteAccess } : {}),
    ...(writeAccessBlockedReason ? { writeAccessBlockedReason } : {}),
    scopes: intersectScopesWithRole(PILOT_TURN_SCOPES, scopeRoleCeiling),
    authMode: deps.config.AUTH_MODE,
    authMethod: 'pilot_turn',
    entry: 'mcp',
    externalWorkspaceId: membership.workspace.externalWorkspaceId,
    workspaceType: membership.workspace.workspaceType === 'team' ? 'team' : 'personal',
    authUserId: membership.user.oidcSub,
    appUserId: resolvedAppUserId,
    ...(amrWorkspaceMemberId ? { amrWorkspaceMemberId } : {}),
    ...(amrWorkspaceRole ? { amrWorkspaceRole } : {}),
    ...(amrWorkspaceLifecycleState ? { amrWorkspaceLifecycleState } : {}),
    tokenId: claims.turnId,
    email: membership.user.email,
    displayName: membership.user.displayName,
    avatarUrl: membership.user.avatarUrl,
    pilotTurn: {
      chatId: claims.chatId,
      turnId: claims.turnId,
    },
  };
}

/** Recheck the issuing connection for a server-issued, single-use upload grant. */
export async function recheckUploadConnection(
  deps: AuthMiddlewareDeps, method: 'pat' | 'oauth_bearer', tokenId: string,
): Promise<AuthContext | null> {
  const options = { authMode: deps.config.AUTH_MODE, cache: deps.cache };
  let auth: AuthContext | null;
  if (method === 'pat') {
    if (!deps.config.PAT_AUTH_ENABLED) return null;
    const pat = await deps.store.findActivePatById(tokenId);
    auth = pat && await activePatContext(deps.store, pat, options);
  } else {
    const oauth = await deps.store.findActiveOAuthTokenById(tokenId);
    auth = oauth && await activeOAuthContext(deps.store, oauth, {
      ...options, expectedResource: (deps.oauth21 ?? buildOAuth21Config(deps.config)).resourceUrl,
    });
  }
  return auth && finalizeAuthContext(deps, auth, 'mcp');
}

async function finalizeAuthContext(
  deps: AuthMiddlewareDeps,
  auth: AuthContext,
  entry: AuthEntry,
): Promise<AuthContext> {
  if (deps.config.AUTH_MODE === 'oidc' && deps.amrIdentity) {
    const verified = await deps.amrIdentity.verifyAndEnrichAuthContext(deps.store, auth);
    return { ...verified, entry };
  }
  return { ...auth, entry };
}

/**
 * Best-effort optional auth resolution for guest-accessible endpoints such as `POST /motion-api/tracking`.
 * Never throws, never returns 401/403, and never auto-provisions dev tenants when no explicit
 * session cookie or Bearer token is presented.
 */
export async function resolveOptionalTrackingAuth(
  deps: AuthMiddlewareDeps,
  request: Request,
): Promise<AuthContext | null> {
  try {
    const requestedWorkspaceId = request.headers.get('x-openmotion-workspace-id') ?? null;

    const authHeader = request.headers.get('authorization');
    if (authHeader !== undefined && authHeader !== null) {
      const bearer = extractBearerToken(request);
      if (!bearer) return null;
      const oauthCfg = deps.oauth21 ?? buildOAuth21Config(deps.config);
      const provisionDev = createDevTenantProvisioner(deps.store, deps.config);
      const rawAuth = await resolveBearerAuth(deps, oauthCfg, bearer, requestedWorkspaceId, provisionDev);
      return rawAuth ? { ...rawAuth, entry: 'api' } : null;
    }

    const cookies = parseCookies(request.headers.get('cookie'));
    const sessionCookie = readBrowserSessionToken(cookies);
    if (!sessionCookie) return null;

    const resolved = await resolveBrowserSession(deps.store, sessionCookie, {
      authMode: deps.config.AUTH_MODE,
      requestedWorkspaceId,
      cache: deps.cache,
    });
    return resolved?.auth ?? null;
  } catch {
    return null;
  }
}

/**
 * Standard API auth middleware for `/motion-api/*`, `/api/*`, and `/auth/me`.
 * Supports Bearer tokens (PAT / OAuth 2.1 / OIDC JWT / DEV_PAT), browser `om_session` cookies
 * with CSRF Origin defense on mutating methods, and `AUTH_MODE=dev` auto-provisioned tenant bypass.
 */
export function createAuthMiddleware(deps: AuthMiddlewareDeps): MiddlewareHandler<AuthEnv> {
  const oauthCfg = deps.oauth21 ?? buildOAuth21Config(deps.config);
  const provisionDev = createDevTenantProvisioner(deps.store, deps.config);

  return async (c, next) => {
    const requestedWorkspaceId = c.req.header('x-openmotion-workspace-id') ?? null;

    const user = c.req.header('x-studio-draft-user-id');
    const workspace = c.req.header('x-studio-draft-workspace-id');
    const state = c.req.header('x-studio-draft-state');
    const tagged = state !== undefined || user !== undefined || workspace !== undefined;
    const tabOwner = isMutatingMethod(c.req.method) ? c.req.header('x-studio-owner') : undefined;
    // A workspace selector cannot change the session against which a submission is checked.
    const selectedWorkspace = tagged || tabOwner !== undefined ? null : requestedWorkspaceId;
    const dispatch = async (auth: AuthContext) => {
      // Some Game hosts expose only a verified user. Never let an incomplete pair select a workspace.
      const userOnly = state === 'user-only' && workspace === undefined;
      if (tagged && (user !== auth.userId || (!userOnly && workspace !== auth.workspaceId) ||
        (!userOnly && state !== undefined && state !== 'owned' && state !== 'confirmed') ||
        (requestedWorkspaceId !== null && requestedWorkspaceId !== auth.workspaceId))) {
        c.header('Cache-Control', 'private, no-store');
        return c.json({
          code: user !== auth.userId ? 'DRAFT_OWNER_MISMATCH' : 'DRAFT_WORKSPACE_MISMATCH',
          error: 'The signed-in account or workspace changed.',
          current: { user: auth.userId, workspace: auth.workspaceId, label: auth.email || auth.displayName || auth.userId },
        }, 409);
      }
      if (tabOwner !== undefined && (tabOwner !== studioOwnerLabel(auth) ||
        (requestedWorkspaceId !== null && requestedWorkspaceId !== auth.workspaceId))) {
        c.header('Cache-Control', 'private, no-store');
        return c.json({ errorCode: 'studio_owner_changed', error: 'The active account or workspace changed.' }, 409);
      }
      c.set('auth', auth);
      await next();
    };

    // Branch A: Explicit Authorization header (always validated strictly; never falls back on invalid token).
    const authHeader = c.req.header('authorization');
    if (authHeader !== undefined) {
      const bearer = extractBearerToken(c.req.raw);
      if (!bearer) {
        return c.json(
          { code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Invalid Authorization header format' },
          401,
        );
      }
      try {
        // assets_use/read returns a workspace-authorized URL for the selected version.
        const assetDownload = (c.req.method === 'GET' || c.req.method === 'HEAD')
          && /^\/(?:motion-api|cloud-api)\/assets\/[a-f0-9-]+\/versions\/[a-f0-9-]+\/file$/.test(c.req.path);
        const rawAuth = await resolveBearerAuth(deps, oauthCfg, bearer, selectedWorkspace, provisionDev, assetDownload);
        if (!rawAuth) {
          return c.json(
            {
              code: 'UNAUTHORIZED',
              errorCode: 'auth_required',
              sessionExpired: true,
              error: 'Invalid or expired bearer token',
            },
            401,
          );
        }
        const auth = await finalizeAuthContext(deps, rawAuth, 'api');
        return await dispatch(auth);
      } catch (error) {
        if (isCloudError(error)) {
          return c.json(error.toJSON(), error.status as 400 | 401 | 403 | 404 | 409 | 500 | 501 | 503);
        }
        throw error;
      }
    }

    // Branch B: Browser `om_session` cookie (authoritative PG `auth_sessions` + CSRF Origin check).
    const cookies = parseCookies(c.req.header('cookie'));
    const sessionCookie = readBrowserSessionToken(cookies);
    if (sessionCookie) {
      try {
        let missingTeamWorkspaceId: string | undefined;
        const canAutoRecoverRevokedTeam =
          !requestedWorkspaceId &&
          (c.req.method === 'GET' ||
            c.req.method === 'HEAD' ||
            c.req.path === '/motion-api/account/workspaces/switch' ||
            c.req.path === '/api/account/workspaces/switch');
        const resolved = await resolveBrowserSession(deps.store, sessionCookie, {
          authMode: deps.config.AUTH_MODE,
          requestedWorkspaceId: selectedWorkspace,
          cache: deps.cache,
          onMissingSelection: canAutoRecoverRevokedTeam
            ? async (userId, workspaceId) => {
                missingTeamWorkspaceId = workspaceId;
                const remaining = await deps.store.listUserWorkspaces(userId);
                return (remaining.find((w) => w.workspaceType !== 'team') ?? remaining[0])?.id;
              }
            : undefined,
        });
        if (!resolved) {
          return c.json(
            {
              code: 'UNAUTHORIZED',
              errorCode: 'auth_required',
              sessionExpired: true,
              error: 'Session expired or revoked',
            },
            401,
          );
        }
        if (isMutatingMethod(c.req.method) && !verifyCsrfOrigin(c.req.raw, deps.config.APP_PUBLIC_ORIGIN)) {
          return c.json(
            { code: 'FORBIDDEN', error: 'Cross-origin cookie mutation blocked (CSRF Origin check failed)' },
            403,
          );
        }
        let auth: AuthContext;
        try {
          auth = await finalizeAuthContext(deps, resolved.auth, 'web');
          if (resolved.auth.externalWorkspaceId && auth.externalWorkspaceId !== resolved.auth.externalWorkspaceId) {
            // An upstream default is not evidence of revocation. Never dispatch
            // a request (especially a write) in a different workspace.
            throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace selection could not be verified.', { status: 403 });
          }
          if (missingTeamWorkspaceId && auth.sessionId && auth.workspaceId !== missingTeamWorkspaceId) {
            const changed = await deps.store.updateSessionWorkspace(auth.sessionId, auth.workspaceId, missingTeamWorkspaceId);
            if (!changed) {
              throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace selection changed concurrently.', { status: 409 });
            }
            await syncSessionCachesAfterWorkspaceSwitch(deps.cache, resolved.tokenHash, auth.externalWorkspaceId);
            c.header('X-OpenMotion-Workspace-Recovered', '1');
          }
        } catch (finalizeError) {
          if (requestedWorkspaceId && isCloudError(finalizeError) && finalizeError.code === 'PROJECT_NOT_FOUND') {
            throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace membership not found.', { status: 403 });
          }
          if (
            canAutoRecoverRevokedTeam &&
            isCloudError(finalizeError) &&
            finalizeError.code === 'PROJECT_NOT_FOUND'
          ) {
            const recovered = await recoverRevokedBrowserSessionWorkspace(
              {
                authMode: deps.config.AUTH_MODE,
                store: deps.store,
                amrIdentity: deps.amrIdentity,
                cache: deps.cache,
              },
              { auth: resolved.auth, tokenHash: resolved.tokenHash },
            );
            if (!recovered) throw finalizeError;
            auth = { ...recovered, entry: 'web' };
            c.header('X-OpenMotion-Workspace-Recovered', '1');
          } else {
            throw finalizeError;
          }
        }
        c.set('csrfTokenHash', resolved.csrfTokenHash);
        c.set('sessionTokenHash', resolved.tokenHash);
        return await dispatch(auth);
      } catch (error) {
        if (isCloudError(error)) {
          return c.json(error.toJSON(), error.status as 400 | 401 | 403 | 404 | 409 | 500 | 501 | 503);
        }
        throw error;
      }
    }

    // Branch C: Local `AUTH_MODE=dev` auto-provisioned single tenant.
    if (deps.config.AUTH_MODE === 'dev') {
      const auth = { ...(await provisionDev()), entry: 'web' as const };
      return dispatch(auth);
    }

    // Branch D: Unauthenticated in OIDC mode.
    return c.json(
      {
        code: 'UNAUTHORIZED',
        errorCode: 'auth_required',
        sessionExpired: false,
        error: 'Authentication required',
      },
      401,
    );
  };
}

/**
 * Strict Bearer-ONLY auth middleware for Streamable HTTP `/mcp`.
 * NEVER accepts browser `om_session` cookies (prevents cross-site CSRF against MCP tools).
 * Emits RFC 9728 `WWW-Authenticate` challenge on 401.
 */
export function createMcpBearerAuthMiddleware(deps: AuthMiddlewareDeps): MiddlewareHandler<AuthEnv> {
  const oauthCfg = deps.oauth21 ?? buildOAuth21Config(deps.config);
  const provisionDev = createDevTenantProvisioner(deps.store, deps.config);

  return async (c, next) => {
    const authHeader = c.req.header('authorization');
    const cookies = parseCookies(c.req.header('cookie'));
    const hasSessionCookie = Boolean(readBrowserSessionToken(cookies));
    const authGuidance = buildMcpAuthGuidance(
      deps.config.APP_PUBLIC_ORIGIN,
      oauthCfg.resourceMetadataUrl,
      deps.config.APP_PRODUCT,
      deps.config.PAT_AUTH_ENABLED,
    );

    // If an Authorization header is present, verify Bearer token strictly.
    if (authHeader !== undefined) {
      const bearer = extractBearerToken(c.req.raw);
      if (!bearer) {
        c.header('WWW-Authenticate', buildWwwAuthenticateHeader(oauthCfg.resourceMetadataUrl, 'invalid_token'));
        return c.json(
          { code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Bearer token required for /mcp', authGuidance },
          401,
        );
      }
      try {
        if (isPilotTurnToken(bearer)) {
          // Minted by this server for one running turn; the turn check replaces upstream identity enrichment.
          const pilotAuth = await resolvePilotTurnAuth(deps, bearer);
          if (pilotAuth === 'ended') {
            return c.json(
              { code: 'FORBIDDEN', errorCode: 'pilot_turn_ended', error: 'The Pilot turn this token was issued for has ended.' },
              403,
            );
          }
          if (pilotAuth === 'invalid') {
            c.header('WWW-Authenticate', buildWwwAuthenticateHeader(oauthCfg.resourceMetadataUrl, 'invalid_token'));
            return c.json(
              { code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Invalid or expired bearer token', authGuidance },
              401,
            );
          }
          c.set('auth', pilotAuth);
          await next();
          return;
        }
        const rawAuth = await resolveBearerAuth(
          deps,
          oauthCfg,
          bearer,
          c.req.header('x-openmotion-workspace-id') ?? null,
          provisionDev,
          true,
        );
        if (!rawAuth) {
          c.header('WWW-Authenticate', buildWwwAuthenticateHeader(oauthCfg.resourceMetadataUrl, 'invalid_token'));
          return c.json(
            { code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Invalid or expired bearer token', authGuidance },
            401,
          );
        }
        const auth = await finalizeAuthContext(deps, rawAuth, 'mcp');
        c.set('auth', auth);
        await next();
        return;
      } catch (error) {
        if (isCloudError(error)) {
          if (error.status === 401) {
            c.header('WWW-Authenticate', buildWwwAuthenticateHeader(oauthCfg.resourceMetadataUrl, 'invalid_token'));
          }
          return c.json(error.toJSON(), error.status as 400 | 401 | 403 | 404 | 409 | 500 | 501 | 503);
        }
        throw error;
      }
    }

    // NEVER accept browser session cookies on /mcp — even in AUTH_MODE=dev!
    if (hasSessionCookie) {
      c.header('WWW-Authenticate', buildWwwAuthenticateHeader(oauthCfg.resourceMetadataUrl, 'invalid_token'));
      return c.json(
        {
          code: 'UNAUTHORIZED',
          errorCode: 'auth_required',
          error: 'Browser session cookies are not accepted on /mcp. Provide an Authorization: Bearer token.',
          authGuidance,
        },
        401,
      );
    }

    // In AUTH_MODE=dev without cookie and without requireBearerOnDevMcp, allow local DX bypass.
    if (deps.config.AUTH_MODE === 'dev' && deps.config.APP_PRODUCT !== 'opengame' && !deps.requireBearerOnDevMcp) {
      const auth = { ...(await provisionDev()), entry: 'mcp' as const };
      c.set('auth', auth);
      await next();
      return;
    }

    c.header('WWW-Authenticate', buildWwwAuthenticateHeader(oauthCfg.resourceMetadataUrl));
    return c.json(
      { code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Bearer authentication required for /mcp', authGuidance },
      401,
    );
  };
}

// ---------------------------------------------------------------------------
// RBAC & Strict Scope Enforcement Helpers (Zero PAT Elevation!)
// ---------------------------------------------------------------------------

export function getAuthContext(c: Context<AuthEnv>): AuthContext {
  const auth = c.get('auth');
  if (!auth) {
    throw new CloudError('UNAUTHORIZED', 'Authentication required', { status: 401 });
  }
  return auth;
}

export function assertScope(auth: AuthContext, required: PatScope): void {
  if (!hasScope(auth, required)) {
    throw new CloudError(
      'INSUFFICIENT_SCOPE',
      `Missing required scope '${required}'`,
      { status: 403, applied: false, details: { requiredScope: required } },
    );
  }
}

export function assertMinRole(auth: AuthContext, minimum: WorkspaceRole): void {
  if (!hasMinRole(auth, minimum)) {
    throw new CloudError(
      'FORBIDDEN',
      `Workspace role '${minimum}' or higher is required`,
      { status: 403, applied: false, details: { requiredRole: minimum, actualRole: auth.role } },
    );
  }
}

export function requireScope(required: PatScope): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const auth = getAuthContext(c);
    if (!hasScope(auth, required)) {
      return c.json(
        {
          code: 'INSUFFICIENT_SCOPE',
          error: `Missing required scope '${required}'`,
          details: { requiredScope: required },
        },
        403,
      );
    }
    await next();
  };
}

export function requireRole(minimum: WorkspaceRole): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const auth = getAuthContext(c);
    if (!hasMinRole(auth, minimum)) {
      return c.json(
        {
          code: 'FORBIDDEN',
          error: `Workspace role '${minimum}' or higher is required`,
          details: { requiredRole: minimum, actualRole: auth.role },
        },
        403,
      );
    }
    await next();
  };
}
