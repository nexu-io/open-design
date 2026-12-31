import { randomUUID } from 'node:crypto';
import { normalizeDesktopHandoffPlanTier, type DesktopHandoffPlanTier } from '../../shared/desktop-auth-handoff.ts';
import {
  resolveEffectiveWriteAccess,
  type AmrWorkspaceRole,
  type AuthContext,
  type EffectiveWriteAccess,
  type PatScope,
  type WorkspaceRole,
} from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { AppConfig } from '../infra/config.ts';
import { createLogger, type Logger } from '../infra/logger.ts';
import { startIdentityTiming } from './amr-identity-timing.ts';
import {
  intersectScopesWithRole,
  roleAllowedScopes,
  type AuthKeyValueCache,
  type AuthStore,
  type MembershipResolution,
  type UserWorkspaceSummary,
} from './store.ts';

export const MAX_AMR_IDENTITY_CACHE_TTL_SEC = 60;

export type OneTapPlanTier = DesktopHandoffPlanTier;

export interface AmrOneTapChallengeRequest {
  readonly expectedOrigin: string;
  readonly surface: AmrOneTapExchangeRequest['surface'];
  readonly attemptId: string;
  readonly browserBindingHash: string;
}

export interface AmrOneTapChallengeResponse {
  readonly challengeId: string;
  readonly nonce: string;
  readonly clientId: string;
  readonly expiresAt: string;
}

export interface AmrOneTapAttribution {
  readonly utmSource?: string;
  readonly utmMedium?: string;
  readonly utmCampaign?: string;
  readonly utmContent?: string;
  readonly utmTerm?: string;
  readonly shareId?: string;
  readonly channel?: string;
  readonly landingPath?: string;
  readonly odEntry?: Record<string, unknown>;
  readonly surface?: string;
  readonly deviceId?: string;
  readonly odDeviceIdConsent?: boolean;
  readonly hookId?: string;
  readonly entryId?: string;
  readonly refShareId?: string;
  readonly refWorkId?: string;
  readonly firstTouch?: Record<string, unknown>;
  readonly lastTouch?: Record<string, unknown>;
}

export interface AmrOneTapExchangeRequest {
  readonly challengeId: string;
  readonly idToken: string;
  readonly expectedOrigin: string;
  readonly surface: 'motion_web';
  readonly browserBindingHash: string;
  readonly attribution?: AmrOneTapAttribution;
  readonly referralCode?: string;
  readonly v2Headers?: Record<string, string>;
}

export interface AmrOneTapExchangeResponse {
  readonly ok: true;
  readonly authUserId: string;
  readonly appUserId: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly image: string | null;
  readonly isNewUser: boolean;
  readonly planTier: OneTapPlanTier;
  readonly sessionProof?: string;
  readonly sessionProofExpiresAt?: string;
}

export interface AmrOneTapHandoffTicketRequest {
  readonly authUserId: string;
  readonly appUserId: string;
  readonly sessionProof: string;
  readonly targetPath?: string;
  readonly billingReturnTo?: string;
}

export interface AmrOneTapHandoffTicketResponse {
  readonly ticket: string;
  readonly handoffUrl: string;
  readonly expiresAt: string;
}

export type AmrOneTapErrorStatus = 400 | 401 | 403 | 404 | 409 | 503;

const ONE_TAP_REJECTION_CODES = new Set([
  'INVALID_ID_TOKEN', 'CHALLENGE_INVALID', 'ORIGIN_NOT_ALLOWED', 'FORBIDDEN',
  'ACCOUNT_BANNED', 'ACCOUNT_FROZEN', 'EMAIL_DOMAIN_BLOCKED', 'LINK_CONFIRM_REQUIRED',
  'NETWORK_TIMEOUT', 'AUTH_UNAVAILABLE', 'ONE_TAP_UNAVAILABLE',
]);

export class AmrOneTapError extends Error {
  readonly status: AmrOneTapErrorStatus;
  readonly code: string;

  constructor(status: AmrOneTapErrorStatus, code: string, message: string) {
    super(message);
    this.name = 'AmrOneTapError';
    this.status = status;
    this.code = code;
  }

  toJSON(): { code: string; error: string; message: string } {
    return {
      code: this.code,
      error: this.message,
      message: this.message,
    };
  }
}

export function isAmrOneTapError(error: unknown): error is AmrOneTapError {
  return error instanceof AmrOneTapError;
}

type IdentityLogger = Pick<Logger, 'warn'> & Partial<Pick<Logger, 'info'>>;
type LookupFailureReason = 'timeout' | 'transport' | 'upstream_http' | 'invalid_response' | 'missing_workspace';

export interface AmrWorkspaceSnapshot {
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceType: 'personal' | 'team';
  readonly workspaceMemberId: string;
  readonly role: AmrWorkspaceRole;
  readonly lifecycleState: string;
  readonly effectiveWriteAccess: EffectiveWriteAccess;
}

export interface AmrWorkspaceDirectoryEntry {
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceType: 'personal' | 'team';
  readonly role: AmrWorkspaceRole;
  readonly lifecycleState: string;
}

export interface AmrIdentityLookupResponse {
  readonly active: boolean;
  readonly status: string;
  readonly accessRevokedAt?: string | null;
  readonly authUserId: string;
  readonly appUserId: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly image: string | null;
  readonly workspace: AmrWorkspaceSnapshot | null;
  readonly workspaces?: readonly AmrWorkspaceDirectoryEntry[];
}

export type AmrIdentityLookupResult =
  | { readonly kind: 'ok'; readonly data: AmrIdentityLookupResponse }
  | { readonly kind: 'inactive'; readonly status: string }
  | { readonly kind: 'user_not_found' }
  | { readonly kind: 'workspace_not_found'; readonly code?: string };

export function mapAmrRoleToMotionRole(role: AmrWorkspaceRole): WorkspaceRole {
  switch (role) {
    case 'owner':
      return 'owner';
    case 'admin':
      return 'admin';
    case 'member':
      return 'editor';
  }
}

export function amrIdentityCacheKey(authUserId: string, externalWorkspaceId?: string | null): string {
  const wsPart = externalWorkspaceId?.trim() || 'default';
  return `om:amr:id:${authUserId}:${wsPart}`;
}

// Redis command errors can contain the serialized identity and account key.
async function identityCacheCall<T>(command: () => Promise<T>): Promise<T> {
  try {
    return await command();
  } catch (error) {
    const message = 'Identity cache unavailable.';
    if (error instanceof CloudError) throw new CloudError(error.code, message, { status: error.status });
    throw new Error(message);
  }
}

export interface AmrIdentityClientOptions {
  apiUrl: string;
  rejectReadRedirects?: boolean;
  internalToken: string;
  /** Dedicated internal-only AMR base URL for One Tap S2S endpoints (required for One Tap; never falls back to apiUrl). */
  oneTapApiUrl?: string;
  /** Dedicated internal service token for One Tap S2S endpoints (required for One Tap; never falls back to internalToken). */
  oneTapInternalToken?: string;
  cache?: AuthKeyValueCache;
  cacheTtlSec?: number;
  timeoutMs?: number;
  /** Optional short backoff (ms) before one bounded retry on transient handoff-ticket 503/network errors. */
  transientRetryDelayMs?: number;
  fetcher?: typeof fetch;
  logger?: IdentityLogger;
}

export function amrIdentityClientFromAppConfig(
  config: Pick<AppConfig,
    | 'OPENDESIGN_API_URL' | 'OPENDESIGN_INTERNAL_API_TOKEN' | 'OPENDESIGN_S2S_API_KEY'
    | 'OPENDESIGN_ONE_TAP_INTERNAL_URL' | 'OPENDESIGN_ONE_TAP_INTERNAL_TOKEN'
    | 'AMR_IDENTITY_INTERNAL_URL' | 'AMR_IDENTITY_CACHE_TTL_SEC'
  >,
  cache?: AuthKeyValueCache,
  logger?: IdentityLogger,
  fetcher?: typeof fetch,
): AmrIdentityClient | undefined {
  const token = config.OPENDESIGN_INTERNAL_API_TOKEN ?? config.OPENDESIGN_S2S_API_KEY;
  if (!token) return undefined;
  return new AmrIdentityClient({
    apiUrl: config.AMR_IDENTITY_INTERNAL_URL ?? config.OPENDESIGN_API_URL,
    rejectReadRedirects: Boolean(config.AMR_IDENTITY_INTERNAL_URL),
    internalToken: token,
    oneTapApiUrl: config.OPENDESIGN_ONE_TAP_INTERNAL_URL,
    oneTapInternalToken: config.OPENDESIGN_ONE_TAP_INTERNAL_TOKEN,
    cache,
    logger,
    ...(fetcher ? { fetcher } : {}),
    cacheTtlSec: config.AMR_IDENTITY_CACHE_TTL_SEC,
  });
}

/**
 * Service-to-service identity lookup client against AMR (`GET /api/internal/identity/:authUserId`).
 * Enforces:
 * - x-internal-token auth ONLY (never Authorization: Bearer)
 * - Cache key isolated by (authUserId, externalWorkspaceId) with TTL <= 60s
 * - 503 AUTH_UNAVAILABLE on AMR unreachability (never silently accepts or clears session)
 * - 401 UNAUTHORIZED (auth_required) on banned/deleting/deleted/revoked accounts
 */
export class AmrIdentityClient {
  private readonly apiUrl: string;
  private readonly rejectReadRedirects: boolean;
  private readonly internalToken: string;
  private readonly oneTapApiUrl: string | undefined;
  private readonly oneTapInternalToken: string | undefined;
  private readonly cache?: AuthKeyValueCache;
  private readonly cacheTtlSec: number;
  private readonly timeoutMs: number;
  private readonly transientRetryDelayMs: number;
  private readonly fetcher: typeof fetch;
  private readonly logger: IdentityLogger;

  constructor(options: AmrIdentityClientOptions) {
    this.rejectReadRedirects = options.rejectReadRedirects ?? false;
    this.apiUrl = options.apiUrl.replace(/\/$/, '');
    this.internalToken = options.internalToken;
    const rawOneTapUrl = options.oneTapApiUrl?.trim();
    const rawOneTapToken = options.oneTapInternalToken?.trim();
    this.oneTapApiUrl = rawOneTapUrl ? rawOneTapUrl.replace(/\/$/, '') : undefined;
    this.oneTapInternalToken = rawOneTapToken || undefined;
    this.cache = options.cache;
    this.cacheTtlSec = Math.min(
      MAX_AMR_IDENTITY_CACHE_TTL_SEC,
      Math.max(1, Math.floor(options.cacheTtlSec ?? MAX_AMR_IDENTITY_CACHE_TTL_SEC)),
    );
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.transientRetryDelayMs = options.transientRetryDelayMs ?? 150;
    this.fetcher = options.fetcher ?? fetch;
    this.logger = options.logger ?? createLogger();
  }

  isOneTapConfigured(): boolean {
    return Boolean(this.oneTapApiUrl && this.oneTapInternalToken);
  }

  private unavailable(reason: LookupFailureReason, message: string, context: { upstreamStatus?: number }): CloudError {
    const diagnosticId = randomUUID();
    this.logger.warn('AMR identity lookup unavailable', { diagnosticId, reason, upstreamStatus: context.upstreamStatus });
    // Transport causes can include account URLs or credentials, even if toJSON omits them.
    return new CloudError('AUTH_UNAVAILABLE', message, { status: 503, details: { diagnosticId } });
  }

  async lookupIdentity(
    authUserId: string,
    options: { externalWorkspaceId?: string | null; bypassCache?: boolean; strictGame?: boolean } = {},
  ): Promise<AmrIdentityLookupResult> {
    const cache = this.cache;
    const cacheKey = amrIdentityCacheKey(authUserId, options.externalWorkspaceId);

    if (cache && !options.bypassCache && !options.strictGame) {
      const cached = await identityCacheCall(() => cache.get(cacheKey));
      if (cached) {
        try {
          const parsed = JSON.parse(cached) as AmrIdentityLookupResponse;
          if (parsed && parsed.active === true && parsed.workspace) {
            return { kind: 'ok', data: parsed };
          }
        } catch {
          await identityCacheCall(() => cache.del(cacheKey));
        }
      }
    }

    const url = new URL(`${this.apiUrl}/api/internal/identity/${encodeURIComponent(authUserId)}`);
    if (options.externalWorkspaceId) {
      url.searchParams.set('workspaceId', options.externalWorkspaceId);
    }

    const signal = AbortSignal.timeout(this.timeoutMs);
    const timing = startIdentityTiming(this.fetcher, signal, this.logger);
    let response: Response;
    try {
      response = await timing.fetch(url.toString(), {
        method: 'GET',
        ...((this.rejectReadRedirects || options.strictGame) && { redirect: 'error' }),
        headers: { 'x-internal-token': this.internalToken, Accept: 'application/json' },
        signal,
      });
    } catch {
      throw this.unavailable(
        signal.aborted ? 'timeout' : 'transport',
        'Temporarily unable to verify login state with OpenDesign account service.',
        {},
      );
    }

    if (response.status >= 500 || response.status === 429 ||
        (options.strictGame && response.status !== 200 && response.status !== 404)) {
      void response.body?.cancel().catch(() => {});
      throw this.unavailable(
        'upstream_http',
        `OpenDesign account identity lookup failed with HTTP ${response.status}.`,
        timing.finish({ failed: true }),
      );
    }

    const rawBody = (await response.json().catch(() => null)) as Record<string, unknown> | null;

    if (options.strictGame && (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
        !rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody))) {
      throw this.unavailable('invalid_response', 'Invalid Game identity response.', timing.finish({ failed: true }));
    }
    if (response.status === 404) {
      timing.finish();
      const errCode = typeof rawBody?.error === 'string' ? rawBody.error : '';
      if (errCode === 'workspace_not_found') {
        return {
          kind: 'workspace_not_found',
          code: typeof rawBody?.code === 'string' ? rawBody.code : undefined,
        };
      }
      if (options.strictGame && errCode !== 'user_not_found') {
        throw this.unavailable('invalid_response', 'Unknown Game identity response.', { upstreamStatus: response.status });
      }
      return { kind: 'user_not_found' };
    }

    if (!response.ok || !rawBody) {
      throw this.unavailable(
        !response.ok ? 'upstream_http' : signal.aborted ? 'timeout' : 'invalid_response',
        `Unexpected identity service response HTTP ${response.status}.`,
        timing.finish({ failed: true }),
      );
    }

    if (options.strictGame) {
      if (rawBody.active === false || rawBody.accessRevokedAt != null ||
          (typeof rawBody.status === 'string' && rawBody.status && rawBody.status !== 'active')) {
        timing.finish();
        return { kind: 'inactive', status: 'inactive' };
      }
      const ws = rawBody.workspace as Record<string, unknown> | undefined;
      if (rawBody.active !== true || rawBody.status !== 'active' ||
          typeof rawBody.authUserId !== 'string' || typeof rawBody.appUserId !== 'string' ||
          typeof ws?.role !== 'string' || typeof ws.workspaceMemberId !== 'string' || typeof ws.workspaceId !== 'string') {
        timing.finish({ failed: true });
        throw this.unavailable('invalid_response', 'Invalid Game identity response.', {});
      }
    }
    if (rawBody.active !== true) {
      timing.finish();
      return {
        kind: 'inactive',
        status: typeof rawBody.status === 'string' ? rawBody.status : 'inactive',
      };
    }

    const ws = rawBody.workspace as AmrWorkspaceSnapshot | null | undefined;
    if (!ws || typeof ws.workspaceId !== 'string' || typeof ws.workspaceMemberId !== 'string') {
      throw this.unavailable('missing_workspace', 'AMR identity response missing workspace context.', timing.finish({ failed: true }));
    }
    let data: AmrIdentityLookupResponse;
    try {
      data = {
        active: true,
        status: String(rawBody.status ?? 'active'),
        authUserId: String(rawBody.authUserId ?? authUserId),
        appUserId: String(rawBody.appUserId ?? ''),
        email: typeof rawBody.email === 'string' ? rawBody.email : null,
        name: typeof rawBody.name === 'string' ? rawBody.name : null,
        image: typeof rawBody.image === 'string' ? rawBody.image : null,
        workspace: ws,
        workspaces: Array.isArray(rawBody.workspaces)
          ? (rawBody.workspaces as AmrWorkspaceDirectoryEntry[])
          : undefined,
      };
    } catch (error) {
      timing.finish({ failed: true });
      throw error;
    }
    timing.finish();

    if (cache && !options.strictGame) {
      await identityCacheCall(() => cache.set(cacheKey, JSON.stringify(data), this.cacheTtlSec));
    }

    return { kind: 'ok', data };
  }

  /**
   * Resolves AMR identity during OIDC callback and projects user + AMR workspace into Motion DB.
   */
  async resolveAndProjectLogin(
    store: AuthStore,
    input: {
      authUserId: string;
      email?: string | null;
      displayName: string;
      avatarUrl?: string | null;
      requestedExternalWorkspaceId?: string | null;
    },
  ): Promise<{ membership: MembershipResolution; identity: AmrIdentityLookupResponse }> {
    const lookup = await this.lookupIdentity(input.authUserId, {
      externalWorkspaceId: input.requestedExternalWorkspaceId,
      bypassCache: true,
    });

    if (lookup.kind === 'inactive' || lookup.kind === 'user_not_found') {
      throw new CloudError('UNAUTHORIZED', 'Account is not active or does not exist.', {
        status: 401,
      });
    }
    if (lookup.kind === 'workspace_not_found') {
      throw new CloudError('WORKSPACE_FORBIDDEN', 'No active workspace membership found.', {
        status: 403,
      });
    }

    const ws = lookup.data.workspace!;
    const mappedRole = mapAmrRoleToMotionRole(ws.role);
    const membership = await store.projectAmrUserAndWorkspace({
      oidcSub: lookup.data.authUserId,
      appUserId: lookup.data.appUserId,
      email: lookup.data.email ?? input.email ?? null,
      displayName: lookup.data.name || input.displayName,
      avatarUrl: lookup.data.image ?? input.avatarUrl ?? null,
      externalWorkspaceId: ws.workspaceId,
      workspaceName: ws.workspaceName,
      workspaceType: ws.workspaceType === 'team' ? 'team' : 'personal',
      role: mappedRole,
    });

    // Also project any additional AMR workspaces returned in the directory so UI switchers have local IDs,
    // and prune local memberships for AMR workspaces the user no longer belongs to (OPEND-7962).
    if (Array.isArray(lookup.data.workspaces)) {
      const liveExternalIds = new Set<string>([ws.workspaceId]);
      for (const entry of lookup.data.workspaces) {
        if (entry.lifecycleState === 'deleted') continue;
        if (entry.workspaceId?.trim()) liveExternalIds.add(entry.workspaceId.trim());
        if (entry.workspaceId === ws.workspaceId) continue;
        await store
          .projectAmrUserAndWorkspace({
            oidcSub: lookup.data.authUserId,
            appUserId: lookup.data.appUserId,
            email: lookup.data.email ?? input.email ?? null,
            displayName: lookup.data.name || input.displayName,
            avatarUrl: lookup.data.image ?? input.avatarUrl ?? null,
            externalWorkspaceId: entry.workspaceId,
            workspaceName: entry.workspaceName,
            workspaceType: entry.workspaceType === 'team' ? 'team' : 'personal',
            role: mapAmrRoleToMotionRole(entry.role),
          })
          .catch(() => {});
      }
      await store.pruneStaleAmrMemberships?.(membership.user.id, [...liveExternalIds]).catch(() => {});
    }

    return { membership, identity: lookup.data };
  }

  /**
   * Synchronizes local workspace projections against the live AMR directory and returns only
   * currently active workspaces, pruning revoked team memberships so removed teams never
   * reappear in account dropdowns or OAuth consent screens (OPEND-7962).
   */
  async syncAndListLiveWorkspaces(
    store: AuthStore,
    input: {
      userId: string;
      authUserId?: string | null;
      appUserId?: string | null;
      externalWorkspaceId?: string | null;
      email?: string | null;
      displayName?: string | null;
      avatarUrl?: string | null;
    },
    options: { bypassCache?: boolean } = {},
  ): Promise<UserWorkspaceSummary[]> {
    const user = await store.findUserById(input.userId);
    const authUserId = input.authUserId?.trim() || user?.oidcSub?.trim();
    if (!authUserId) {
      return store.listUserWorkspaces(input.userId);
    }

    let lookup = await this.lookupIdentity(authUserId, {
      externalWorkspaceId: input.externalWorkspaceId,
      bypassCache: options.bypassCache,
    });
    if (lookup.kind === 'workspace_not_found' && input.externalWorkspaceId) {
      lookup = await this.lookupIdentity(authUserId, { bypassCache: true });
    }
    if (lookup.kind === 'inactive' || lookup.kind === 'user_not_found') {
      throw new CloudError('UNAUTHORIZED', 'Account is suspended, deleted, or revoked.', {
        status: 401,
      });
    }
    if (lookup.kind !== 'ok') {
      return [];
    }

    const data = lookup.data;
    const hasDirectory = Array.isArray(data.workspaces);
    const liveByExternalId = new Map<
      string,
      { workspaceName: string; workspaceType: 'personal' | 'team'; role: WorkspaceRole }
    >();
    if (data.workspace && data.workspace.lifecycleState !== 'deleted') {
      liveByExternalId.set(data.workspace.workspaceId, {
        workspaceName: data.workspace.workspaceName,
        workspaceType: data.workspace.workspaceType === 'team' ? 'team' : 'personal',
        role: mapAmrRoleToMotionRole(data.workspace.role),
      });
    }
    if (hasDirectory) {
      for (const entry of data.workspaces!) {
        if (entry.lifecycleState === 'deleted' || !entry.workspaceId?.trim()) continue;
        liveByExternalId.set(entry.workspaceId, {
          workspaceName: entry.workspaceName,
          workspaceType: entry.workspaceType === 'team' ? 'team' : 'personal',
          role: mapAmrRoleToMotionRole(entry.role),
        });
      }
    }

    const displayName = data.name || input.displayName || user?.displayName || 'User';
    const email = data.email ?? input.email ?? user?.email ?? null;
    const avatarUrl = data.image ?? input.avatarUrl ?? user?.avatarUrl ?? null;

    for (const [externalWorkspaceId, meta] of liveByExternalId) {
      await store
        .projectAmrUserAndWorkspace({
          oidcSub: data.authUserId,
          appUserId: data.appUserId,
          email,
          displayName,
          avatarUrl,
          externalWorkspaceId,
          workspaceName: meta.workspaceName,
          workspaceType: meta.workspaceType,
          role: meta.role,
        })
        .catch(() => {});
    }

    if (hasDirectory && liveByExternalId.size > 0) {
      await store.pruneStaleAmrMemberships?.(input.userId, [...liveByExternalId.keys()]).catch(() => {});
    }

    const localWorkspaces = await store.listUserWorkspaces(input.userId);
    if (!hasDirectory) {
      return localWorkspaces;
    }

    return localWorkspaces
      .filter((ws) => Boolean(ws.externalWorkspaceId && liveByExternalId.has(ws.externalWorkspaceId)))
      .map((ws) => {
        const live = liveByExternalId.get(ws.externalWorkspaceId!);
        return live
          ? {
              ...ws,
              name: live.workspaceName || ws.name,
              workspaceType: live.workspaceType,
              role: live.role,
            }
          : ws;
      });
  }

  /**
   * Verifies a locally authenticated AuthContext against AMR live account status & workspace membership
   * (using the 60s cache keyed by authUserId + externalWorkspaceId) and recalculates scopes on every call.
   */
  async verifyAndEnrichAuthContext(
    store: AuthStore,
    localAuth: AuthContext,
    options: {
      requestedExternalWorkspaceId?: string | null;
      bypassCache?: boolean;
      validateIdentity?: (identity: AmrIdentityLookupResponse) => void;
    } = {},
  ): Promise<AuthContext> {
    const user = await store.findUserById(localAuth.userId);
    const authUserId = localAuth.authUserId ?? user?.oidcSub;
    if (!authUserId) {
      throw new CloudError('UNAUTHORIZED', 'Unable to resolve upstream user identity.', {
        status: 401,
      });
    }

    const externalWorkspaceId =
      options.requestedExternalWorkspaceId ?? localAuth.externalWorkspaceId ?? null;

    const lookup = await this.lookupIdentity(authUserId, {
      externalWorkspaceId,
      bypassCache: options.bypassCache,
    });

    if (lookup.kind === 'inactive' || lookup.kind === 'user_not_found') {
      throw new CloudError('UNAUTHORIZED', 'Account is suspended, deleted, or revoked.', {
        status: 401,
      });
    }
    if (lookup.kind === 'workspace_not_found') {
      throw new CloudError(
        'PROJECT_NOT_FOUND',
        'Workspace not found or user is no longer an active member.',
        { status: 404 },
      );
    }

    const ws = lookup.data.workspace!;
    const mappedRole = mapAmrRoleToMotionRole(ws.role);

    options.validateIdentity?.(lookup.data);

    // Ensure local workspace projection exists and matches the AMR workspace.
    let workspaceId = localAuth.workspaceId;
    if (localAuth.externalWorkspaceId !== ws.workspaceId) {
      const projected = await store.projectAmrUserAndWorkspace({
        oidcSub: lookup.data.authUserId,
        appUserId: lookup.data.appUserId,
        email: lookup.data.email ?? localAuth.email ?? null,
        displayName: lookup.data.name || localAuth.displayName || 'User',
        avatarUrl: lookup.data.image ?? localAuth.avatarUrl ?? null,
        externalWorkspaceId: ws.workspaceId,
        workspaceName: ws.workspaceName,
        workspaceType: ws.workspaceType === 'team' ? 'team' : 'personal',
        role: mappedRole,
      });
      workspaceId = projected.workspace.id;
    }

    // Recompute scopes on EVERY request (even on cache hit!):
    // browser sessions get full role scopes; tokens strictly intersect with live AMR role ceiling.
    // Fail-closed: when AMR reports a non-writable lifecycle (`locked`, `frozen`, etc.) or
    // non-writable effectiveWriteAccess (`read_only` / `unknown`), cap effective scopes to
    // viewer so all write/billing/export/admin scopes are stripped.
    const effectiveWriteAccess = resolveEffectiveWriteAccess(
      ws.effectiveWriteAccess,
      ws.lifecycleState,
    );
    const isWritable = effectiveWriteAccess === 'writable';
    const scopeRoleCeiling: WorkspaceRole = isWritable ? mappedRole : 'viewer';
    const writeAccessBlockedReason = isWritable
      ? undefined
      : effectiveWriteAccess === 'read_only'
        ? ('workspace_read_only' as const)
        : ('workspace_write_access_unknown' as const);
    const effectiveScopes: PatScope[] =
      localAuth.authMethod === 'session_cookie'
        ? [...roleAllowedScopes(scopeRoleCeiling)]
        : intersectScopesWithRole(localAuth.scopes, scopeRoleCeiling);

    return {
      ...localAuth,
      workspaceId,
      role: mappedRole,
      scopes: effectiveScopes,
      authUserId: lookup.data.authUserId,
      appUserId: lookup.data.appUserId,
      externalWorkspaceId: ws.workspaceId,
      workspaceType: ws.workspaceType === 'team' ? 'team' : 'personal',
      amrWorkspaceMemberId: ws.workspaceMemberId,
      amrWorkspaceRole: ws.role,
      amrWorkspaceLifecycleState: ws.lifecycleState,
      effectiveWriteAccess,
      ...(writeAccessBlockedReason ? { writeAccessBlockedReason } : {}),
      email: lookup.data.email ?? localAuth.email ?? null,
      displayName: lookup.data.name ?? localAuth.displayName,
      avatarUrl: lookup.data.image ?? localAuth.avatarUrl ?? null,
    };
  }

  private async postOneTapJson(
    path: string,
    payload: unknown,
    actionLabel: string,
    extraHeaders?: Record<string, string>,
    options?: { retryTransient?: boolean },
  ): Promise<Record<string, unknown>> {
    if (!this.oneTapApiUrl || !this.oneTapInternalToken) {
      throw new AmrOneTapError(
        503,
        'ONE_TAP_UNAVAILABLE',
        'Dedicated internal One Tap service URL and token are required.',
      );
    }
    const maxAttempts = options?.retryTransient ? 2 : 1;
    const url = `${this.oneTapApiUrl}${path}`;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (attempt > 0 && this.transientRetryDelayMs > 0) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, this.transientRetryDelayMs);
          timer.unref?.();
        });
      }
      const signal = AbortSignal.timeout(this.timeoutMs);
      let response: Response;
      try {
        response = await this.fetcher(url, {
          method: 'POST',
          headers: {
            'x-internal-token': this.oneTapInternalToken,
            'content-type': 'application/json',
            Accept: 'application/json',
            ...(extraHeaders ?? {}),
          },
          body: JSON.stringify(payload),
          signal,
        });
      } catch {
        if (attempt + 1 < maxAttempts) continue;
        const diagnosticId = randomUUID();
        this.logger.warn(`AMR ${actionLabel} unavailable`, {
          diagnosticId,
          reason: signal.aborted ? 'timeout' : 'transport',
        });
        throw new AmrOneTapError(
          503,
          'AUTH_UNAVAILABLE',
          'Temporarily unable to reach OpenDesign authentication service.',
        );
      }

      const rawBody = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      const rawCode = typeof rawBody?.code === 'string' && rawBody.code.trim() ? rawBody.code.trim() : null;
      const message = `OpenDesign authentication service failed with HTTP ${response.status}.`;

      if (response.status === 400 || response.status === 403 || response.status === 409) {
        const fallbackCode =
          response.status === 400
            ? 'INVALID_ID_TOKEN'
            : response.status === 403
              ? 'FORBIDDEN'
              : 'LINK_CONFIRM_REQUIRED';
        const code = rawCode && ONE_TAP_REJECTION_CODES.has(rawCode) ? rawCode : fallbackCode;
        throw new AmrOneTapError(response.status, code, message);
      }

      // Terminal handoff-ticket rejections keep their status and code so callers can ask for a fresh
      // sign-in. A bare 401 (internal token rejected) or 404 stays a transient service failure below.
      if (
        (response.status === 401 && rawCode === 'SESSION_PROOF_INVALID') ||
        (response.status === 404 && rawCode === 'USER_NOT_FOUND')
      ) {
        throw new AmrOneTapError(response.status, rawCode, message);
      }

      if (response.status === 503) {
        const code = rawCode === 'ONE_TAP_UNAVAILABLE' ? 'ONE_TAP_UNAVAILABLE' : 'AUTH_UNAVAILABLE';
        // Retry transient upstream 503 once when retryTransient is enabled; fail fast when One Tap is disabled.
        if (code !== 'ONE_TAP_UNAVAILABLE' && attempt + 1 < maxAttempts) continue;
        throw new AmrOneTapError(503, code, message);
      }

      if (!response.ok || !rawBody) {
        if ((response.status === 502 || response.status === 504) && attempt + 1 < maxAttempts) continue;
        const diagnosticId = randomUUID();
        this.logger.warn(`AMR ${actionLabel} failed`, {
          diagnosticId,
          upstreamStatus: response.status,
        });
        throw new AmrOneTapError(503, 'AUTH_UNAVAILABLE', message);
      }

      return rawBody;
    }

    throw new AmrOneTapError(
      503,
      'AUTH_UNAVAILABLE',
      'Temporarily unable to reach OpenDesign authentication service.',
    );
  }

  async requestOneTapChallenge(input: AmrOneTapChallengeRequest): Promise<AmrOneTapChallengeResponse> {
    const raw = await this.postOneTapJson(
      '/api/internal/auth/one-tap/challenge',
      {
        expectedOrigin: input.expectedOrigin,
        surface: input.surface,
        attemptId: input.attemptId,
        browserBindingHash: input.browserBindingHash,
      },
      'one-tap challenge',
    );

    const challengeId = typeof raw.challengeId === 'string' ? raw.challengeId.trim() : '';
    const nonce = typeof raw.nonce === 'string' ? raw.nonce.trim() : '';
    const clientId = typeof raw.clientId === 'string' ? raw.clientId.trim() : '';
    const expiresAt = typeof raw.expiresAt === 'string' ? raw.expiresAt.trim() : '';
    if (!challengeId || !nonce || !clientId || !expiresAt) {
      throw new AmrOneTapError(
        503,
        'ONE_TAP_UNAVAILABLE',
        'Invalid challenge response from OpenDesign authentication service.',
      );
    }
    return { challengeId, nonce, clientId, expiresAt };
  }

  async exchangeOneTapCredential(input: AmrOneTapExchangeRequest): Promise<AmrOneTapExchangeResponse> {
    const raw = await this.postOneTapJson(
      '/api/internal/auth/one-tap/exchange',
      {
        challengeId: input.challengeId,
        idToken: input.idToken,
        expectedOrigin: input.expectedOrigin,
        surface: input.surface,
        browserBindingHash: input.browserBindingHash,
        ...(input.attribution ? { attribution: input.attribution } : {}),
        ...(input.referralCode ? { referralCode: input.referralCode } : {}),
      },
      'one-tap exchange',
      input.v2Headers,
    );

    const authUserId = typeof raw.authUserId === 'string' ? raw.authUserId.trim() : '';
    const appUserId = typeof raw.appUserId === 'string' ? raw.appUserId.trim() : '';
    if (raw.ok === false || !authUserId || !appUserId) {
      throw new AmrOneTapError(
        503,
        'AUTH_UNAVAILABLE',
        'Invalid credential exchange response from OpenDesign authentication service.',
      );
    }

    const sessionProof = typeof raw.sessionProof === 'string' && raw.sessionProof.trim() ? raw.sessionProof.trim() : undefined;
    const sessionProofExpiresAt =
      typeof raw.sessionProofExpiresAt === 'string' && raw.sessionProofExpiresAt.trim()
        ? raw.sessionProofExpiresAt.trim()
        : undefined;

    return {
      ok: true,
      authUserId,
      appUserId,
      email: typeof raw.email === 'string' ? raw.email : null,
      name: typeof raw.name === 'string' ? raw.name : null,
      image: typeof raw.image === 'string' ? raw.image : null,
      isNewUser: Boolean(raw.isNewUser),
      planTier: normalizeDesktopHandoffPlanTier(raw.planTier),
      ...(sessionProof ? { sessionProof } : {}),
      ...(sessionProofExpiresAt ? { sessionProofExpiresAt } : {}),
    };
  }

  async createOneTapHandoffTicket(
    input: AmrOneTapHandoffTicketRequest,
  ): Promise<AmrOneTapHandoffTicketResponse> {
    const raw = await this.postOneTapJson(
      '/api/internal/auth/one-tap/handoff-ticket',
      {
        authUserId: input.authUserId,
        appUserId: input.appUserId,
        sessionProof: input.sessionProof,
        ...(input.targetPath ? { targetPath: input.targetPath } : {}),
        ...(input.billingReturnTo ? { billingReturnTo: input.billingReturnTo } : {}),
      },
      'one-tap handoff ticket',
      undefined,
      { retryTransient: true },
    );

    const ticket = typeof raw.ticket === 'string' ? raw.ticket.trim() : '';
    const handoffUrl = typeof raw.handoffUrl === 'string' ? raw.handoffUrl.trim() : '';
    const expiresAt = typeof raw.expiresAt === 'string' ? raw.expiresAt.trim() : '';
    if (!ticket || !handoffUrl || !expiresAt) {
      throw new AmrOneTapError(
        503,
        'AUTH_UNAVAILABLE',
        'Invalid handoff ticket response from OpenDesign authentication service.',
      );
    }
    return { ticket, handoffUrl, expiresAt };
  }

  async lookupBillingPlanTier(appUserId: string): Promise<OneTapPlanTier> {
    const trimmed = appUserId.trim();
    if (!trimmed) return 'unknown';

    const url = `${this.apiUrl}/api/internal/billing/summary/${encodeURIComponent(trimmed)}`;
    const signal = AbortSignal.timeout(this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetcher(url, {
        method: 'GET',
        ...(this.rejectReadRedirects && { redirect: 'error' }),
        headers: { 'x-internal-token': this.internalToken, Accept: 'application/json' },
        signal,
      });
    } catch {
      this.logger.warn('AMR billing plan tier lookup failed', {
        reason: signal.aborted ? 'timeout' : 'transport',
      });
      return 'unknown';
    }

    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      this.logger.warn('AMR billing plan tier lookup returned non-2xx', {
        upstreamStatus: response.status,
      });
      return 'unknown';
    }

    const rawBody = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!rawBody) return 'unknown';

    // Authoritative AMR billing summary uses `membershipTier: null` when a user has no paid subscription (Free tier).
    const rawTier = rawBody.membershipTier ?? rawBody.planTier ?? rawBody.plan;
    if (
      rawTier === undefined &&
      Object.hasOwn(rawBody, 'membershipTier') &&
      rawBody.membershipTier === null
    ) {
      return 'free';
    }
    return normalizeDesktopHandoffPlanTier(rawTier);
  }
}
