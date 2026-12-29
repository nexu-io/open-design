import { Hono } from 'hono';
import { imageResolutionCapForModel } from '../../shared/image-resolution-cap.ts';
import { buildCloudIntegrationInfo } from '../../shared/integration.ts';
import { cloudPhase1Tools } from '../../shared/cloud-phase1-tools.ts';
import { VERSION } from '../../shared/version.ts';
import type { AmrIdentityClient } from '../auth/amr-identity.ts';
import { getAuthContext, type AuthEnv } from '../auth/middleware.ts';
import { buildOAuth21Config } from '../auth/oauth21.ts';
import { sessionCacheKey } from '../auth/session.ts';
import type { AuthKeyValueCache, AuthStore } from '../auth/store.ts';
import {
  resolveWorkspaceSwitchTarget,
  syncAmrWorkspacesForUser,
  syncSessionCachesAfterWorkspaceSwitch,
} from '../auth/workspace-sync.ts';
import type { Logger } from '../infra/logger.ts';
import { resolveEffectiveWriteAccess, type EffectiveWriteAccess } from '../contracts/auth.ts';
import { isCloudError } from '../contracts/errors.ts';
import { isCloudBridgeEnabled, type AppConfig } from '../infra/config.ts';
import { clearMediaBalanceCircuit, type MediaBalanceCircuitRedis } from '../services/media-balance-circuit.ts';
import {
  gatewayCallContextFromAuth,
  hasSpendableWalletBalance,
  type PlatformModelGateway,
} from '../services/model-gateway.ts';

export interface AccountRoutesDeps {
  config: AppConfig;
  authStore: AuthStore;
  gateway: PlatformModelGateway;
  amrIdentity?: AmrIdentityClient;
  cache?: AuthKeyValueCache;
  logger?: Logger;
  upgradeHandoffEnabled?: boolean;
  balanceCircuitRedis?: MediaBalanceCircuitRedis;
}

/**
 * Hono routes mounted at `/motion-api/account`.
 * Exposes cloud user identity, workspace switcher, OpenDesign billing/console link,
 * and Streamable HTTP `/mcp` integration metadata.
 */
export function createAccountRoutes(deps: AccountRoutesDeps): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const consoleUrl = deps.config.OPENDESIGN_CONSOLE_URL;
  const oauthCfg = buildOAuth21Config(deps.config);

  app.get('/signup-grant-usage', async (c) => {
    c.header('Cache-Control', 'no-store');
    const offer = await deps.gateway.getSignupGrantOffer?.(c.req.raw.signal);
    return c.json(offer ?? { enabled: false, defaultImageModelId: null, models: [] });
  });

  app.get('/summary', async (c) => {
    try {
      const auth = getAuthContext(c);
      c.header('Cache-Control', 'private, no-store');
      c.header('Vary', 'Cookie, Authorization');
      const refresh = c.req.query('refresh') === 'true';
      const gatewayCtx = gatewayCallContextFromAuth(auth, { signal: c.req.raw.signal });
      const syncDeps = {
        authMode: deps.config.AUTH_MODE,
        store: deps.authStore,
        amrIdentity: deps.amrIdentity,
        cache: deps.cache,
      };
      const [user, activeWorkspace, workspaces, billing, availableModels] = await Promise.all([
        deps.authStore.findUserById(auth.userId),
        deps.authStore.findWorkspaceById(auth.workspaceId),
        syncAmrWorkspacesForUser(syncDeps, auth, { bypassCache: true }),
        deps.gateway.getBillingSummary
          ? deps.gateway.getBillingSummary(gatewayCtx, { refresh })
          : Promise.resolve(null),
        deps.gateway.listMediaModels(gatewayCtx, { refresh }).catch(() => null),
      ]);
      // Directory reads can be partial or predate a switch in another tab.
      // Only explicit switches and verified revocation recovery change the session.
      const activeWorkspaceIdForMatch = activeWorkspace?.id ?? auth.workspaceId;
      const activeExternalIdForMatch = activeWorkspace?.externalWorkspaceId ?? auth.externalWorkspaceId ?? null;
      const liveActiveMeta = workspaces.find(
        (ws) =>
          ws.id === activeWorkspaceIdForMatch ||
          (activeExternalIdForMatch !== null && ws.externalWorkspaceId === activeExternalIdForMatch),
      );
      const activeLifecycleState =
        liveActiveMeta?.lifecycleState ??
        (activeWorkspaceIdForMatch === auth.workspaceId ? auth.amrWorkspaceLifecycleState ?? undefined : undefined);
      const fallbackWriteAccess: EffectiveWriteAccess =
        auth.role === 'viewer' ? 'read_only' : 'writable';
      const effectiveWriteAccess = resolveEffectiveWriteAccess(
        liveActiveMeta?.effectiveWriteAccess ??
          (activeWorkspaceIdForMatch === auth.workspaceId ? auth.effectiveWriteAccess : undefined) ??
          fallbackWriteAccess,
        activeLifecycleState,
      );

      if (hasSpendableWalletBalance(billing)) {
        await clearMediaBalanceCircuit(auth.workspaceId, { redis: deps.balanceCircuitRedis });
      }

      return c.json({
        authenticated: true,
        authMode: auth.authMode,
        authMethod: auth.authMethod,
        upgradeHandoffEnabled: Boolean(deps.upgradeHandoffEnabled),
        patAuthEnabled: Boolean(deps.config.PAT_AUTH_ENABLED),
        consoleUrl,
        user: {
          id: auth.userId,
          appUserId: user?.appUserId ?? auth.appUserId ?? null,
          email: user?.email ?? auth.email ?? null,
          displayName: user?.displayName ?? auth.displayName ?? 'User',
          avatarUrl: user?.avatarUrl ?? null,
          planTier: billing?.plan ?? user?.planTier ?? null,
          firstMcpClient: user?.firstMcpClient ?? null,
        },
        activeWorkspace: activeWorkspace
          ? {
              id: activeWorkspace.id,
              slug: activeWorkspace.slug,
              name: activeWorkspace.name,
              role: auth.role,
              externalWorkspaceId: activeWorkspace.externalWorkspaceId,
              workspaceType: activeWorkspace.workspaceType === 'team' ? 'team' : 'personal',
              ...(activeLifecycleState ? { lifecycleState: activeLifecycleState } : {}),
              effectiveWriteAccess,
            }
          : {
              id: auth.workspaceId,
              slug: 'workspace',
              name: 'Workspace',
              role: auth.role,
              externalWorkspaceId: auth.externalWorkspaceId ?? null,
              workspaceType: auth.workspaceType === 'team' ? 'team' : 'personal',
              ...(activeLifecycleState ? { lifecycleState: activeLifecycleState } : {}),
              effectiveWriteAccess,
            },
        workspaces,
        billing: billing ?? {
          plan: 'cloud',
          mediaEntitlement: 'unknown',
          unavailable: true,
        },
        ...(billing?.errorStatus ? { billingError: { status: billing.errorStatus } } : {}),
        modelGateway: {
          provider: deps.gateway.providerId,
          mode: deps.gateway.mode,
          ...(availableModels !== null ? { availableModelCount: availableModels.length } : {}),
        },
      });
    } catch (error) {
      if (isCloudError(error)) {
        return c.json(error.toJSON(), error.status as 400 | 401 | 403 | 404 | 500);
      }
      throw error;
    }
  });

  app.get('/resolution-cap', async (c) => {
    const auth = getAuthContext(c);
    const ctx = gatewayCallContextFromAuth(auth, { signal: c.req.raw.signal });
    // fail-open: return null cap when billing summary lookup fails
    const billing = await deps.gateway.getBillingSummary?.(ctx).catch(() => {
      deps.logger?.warn('Billing unavailable for account resolution cap');
      return null;
    });
    const cap = billing && !billing.unavailable
      ? imageResolutionCapForModel(billing.imageResolutionLimits, c.req.query('modelId'))
      : undefined;
    c.header('Cache-Control', 'private, no-store');
    c.header('Vary', 'Cookie, Authorization');
    return c.json({ cap: cap ?? null });
  });

  app.get('/workspaces', async (c) => {
    try {
      const auth = getAuthContext(c);
      c.header('Cache-Control', 'private, no-store');
      c.header('Vary', 'Cookie, Authorization');
      const workspaces = await syncAmrWorkspacesForUser(
        {
          authMode: deps.config.AUTH_MODE,
          store: deps.authStore,
          amrIdentity: deps.amrIdentity,
          cache: deps.cache,
        },
        auth,
        { bypassCache: true },
      );
      return c.json({
        activeWorkspaceId: auth.workspaceId,
        workspaces,
      });
    } catch (error) {
      if (isCloudError(error)) {
        return c.json(error.toJSON(), error.status as 400 | 401 | 403 | 404 | 500 | 503);
      }
      throw error;
    }
  });

  app.post('/workspaces/switch', async (c) => {
    const auth = getAuthContext(c);
    if (auth.authMethod !== 'session_cookie' || !auth.sessionId) {
      return c.json(
        {
          code: 'FORBIDDEN',
          error: 'Workspace switching requires an interactive browser cookie session.',
        },
        403,
      );
    }

    const body = (await c.req.json().catch(() => null)) as {
      workspaceId?: unknown;
      expectedWorkspaceId?: unknown;
    } | null;
    const requestedWorkspaceId = typeof body?.workspaceId === 'string' ? body.workspaceId.trim() : '';
    const requestedExpectedWorkspaceId =
      typeof body?.expectedWorkspaceId === 'string' ? body.expectedWorkspaceId.trim() : '';
    if (!requestedWorkspaceId) {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'workspaceId is required' }, 400);
    }

    try {
      const { membership, effectiveWriteAccess, lifecycleState } = await resolveWorkspaceSwitchTarget(
        {
          authMode: deps.config.AUTH_MODE,
          store: deps.authStore,
          amrIdentity: deps.amrIdentity,
          cache: deps.cache,
        },
        auth,
        requestedWorkspaceId,
      );

      // Single authoritative CAS update on `auth_sessions.workspace_id` (OPEND-8266 review #01):
      // only one concurrent cross-tab switch from the same origin workspace may win; if 0 rows
      // match, return 409 with the real current workspace and never overwrite the winner.
      let expectedLocalWorkspaceId = auth.workspaceId;
      if (requestedExpectedWorkspaceId) {
        if (
          requestedExpectedWorkspaceId === auth.workspaceId ||
          (auth.externalWorkspaceId && requestedExpectedWorkspaceId === auth.externalWorkspaceId)
        ) {
          expectedLocalWorkspaceId = auth.workspaceId;
        } else {
          const localWorkspaces = await deps.authStore.listUserWorkspaces(auth.userId);
          const matchedExpected = localWorkspaces.find(
            (w) =>
              w.id === requestedExpectedWorkspaceId ||
              (w.externalWorkspaceId && w.externalWorkspaceId === requestedExpectedWorkspaceId),
          );
          expectedLocalWorkspaceId = matchedExpected?.id ?? requestedExpectedWorkspaceId;
        }
      }

      const tokenHash = c.get('sessionTokenHash');
      const changed =
        expectedLocalWorkspaceId === auth.workspaceId &&
        (await deps.authStore.updateSessionWorkspace(
          auth.sessionId,
          membership.workspace.id,
          expectedLocalWorkspaceId,
        ));

      if (!changed) {
        if (deps.cache && tokenHash) {
          await deps.cache.del(sessionCacheKey(tokenHash)).catch(() => {});
        }
        const latestSession = tokenHash
          ? await deps.authStore.findActiveSessionByTokenHash(tokenHash)
          : null;
        const currentMembership = latestSession
          ? await deps.authStore.findMembership(latestSession.workspaceId, auth.userId)
          : await deps.authStore.findMembership(auth.workspaceId, auth.userId);
        return c.json(
          {
            ok: false,
            code: 'WORKSPACE_SWITCH_CONFLICT',
            error: 'Active workspace changed concurrently in another tab. Re-read current workspace.',
            activeWorkspace: currentMembership
              ? {
                  id: currentMembership.workspace.id,
                  slug: currentMembership.workspace.slug,
                  name: currentMembership.workspace.name,
                  role: currentMembership.role,
                  externalWorkspaceId: currentMembership.workspace.externalWorkspaceId ?? null,
                  workspaceType:
                    currentMembership.workspace.workspaceType === 'team' ? 'team' : 'personal',
                }
              : null,
          },
          409,
        );
      }

      await syncSessionCachesAfterWorkspaceSwitch(
        deps.cache,
        tokenHash,
        membership.workspace.externalWorkspaceId,
      );

      return c.json({
        ok: true,
        activeWorkspace: {
          id: membership.workspace.id,
          slug: membership.workspace.slug,
          name: membership.workspace.name,
          role: membership.role,
          externalWorkspaceId: membership.workspace.externalWorkspaceId ?? null,
          workspaceType: membership.workspace.workspaceType === 'team' ? 'team' : 'personal',
          ...(lifecycleState ? { lifecycleState } : {}),
          effectiveWriteAccess:
            effectiveWriteAccess ?? (membership.role === 'viewer' ? 'read_only' : 'writable'),
        },
      });
    } catch (error) {
      if (isCloudError(error)) {
        return c.json(error.toJSON(), error.status as 400 | 401 | 403 | 404 | 409 | 500 | 503);
      }
      throw error;
    }
  });

  app.get('/integration', (c) => {
    const auth = getAuthContext(c);
    const info = buildCloudIntegrationInfo({
      product: deps.config.APP_PRODUCT,
      publicOrigin: deps.config.APP_PUBLIC_ORIGIN,
      version: VERSION,
      workspaceId: auth.workspaceId,
      authMode: deps.config.AUTH_MODE,
      oauth2Enabled: true,
      patEnabled: deps.config.PAT_AUTH_ENABLED,
      authorizationServerUrl: oauthCfg.issuer,
      resourceMetadataUrl: oauthCfg.resourceMetadataUrl,
      tools: cloudPhase1Tools(deps.config.APP_PUBLIC_ORIGIN, isCloudBridgeEnabled(deps.config)).map(tool => ({ name: tool.name, description: tool.description })),
    });
    return c.json(info);
  });

  return app;
}
