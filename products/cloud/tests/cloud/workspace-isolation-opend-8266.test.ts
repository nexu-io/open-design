import test from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import {
  AmrIdentityClient,
  createAuthMiddleware,
  createBrowserSession,
  InMemoryAuthStore,
  SESSION_COOKIE_NAME,
  type AuthEnv,
} from '../../src/auth/index.ts';
import {
  canManageWorkspaceResourceVisibility,
  canReadWorkspaceResource,
  canWriteWorkspaceResource,
  defaultVisibilityForWorkspace,
  resolveVisibilityForWorkspace,
} from '../../src/auth/resource-visibility.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createAccountRoutes } from '../../src/routes/account.ts';
import type { PlatformModelGateway } from '../../src/services/model-gateway.ts';

function makeOidcConfig() {
  return parseConfig({
    NODE_ENV: 'test',
    APP_PRODUCT: 'opengame',
    APP_DEPLOYMENT_MODE: 'cloud',
    APP_TRACKING_ENV: 'test',
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379',
    AUTH_MODE: 'oidc',
    APP_PUBLIC_ORIGIN: 'https://studio.example.test',
    OPENDESIGN_CONSOLE_URL: 'https://console.example.test',
    OIDC_ISSUER: 'https://oidc.example.test',
    OIDC_CLIENT_ID: 'client-test',
    OIDC_CLIENT_SECRET: 'oidc-secret-test',
    OIDC_REDIRECT_URI: 'https://studio.example.test/auth/callback',
    SESSION_SECRET: 's'.repeat(64),
    OPENDESIGN_API_URL: 'https://amr.internal.test',
    OPENDESIGN_INTERNAL_API_TOKEN: 'internal-secret-token-for-tests',
  });
}

function makeStubGateway(): PlatformModelGateway {
  return {
    providerId: 'mock',
    mode: 'mock',
    async listMediaModels() {
      return [];
    },
    async getBillingSummary() {
      return {
        plan: 'pro',
        mediaEntitlement: 'included',
        unavailable: false,
      };
    },
  } as unknown as PlatformModelGateway;
}

test('M0: /motion-api/account/summary & /workspaces/switch sync newly invited AMR teams without re-login and reject removed teams', async () => {
  const config = makeOidcConfig();
  const store = new InMemoryAuthStore();

  // Initial login only projected the personal workspace.
  const personal = await store.projectAmrUserAndWorkspace({
    oidcSub: 'sub_user_1',
    appUserId: 'app_user_1',
    email: 'alice@example.test',
    displayName: 'Alice',
    externalWorkspaceId: 'ws_personal_1',
    workspaceName: 'Alice Personal',
    workspaceType: 'personal',
    role: 'owner',
  });
  // Seed a stale team projection that AMR has already removed the user from.
  const staleTeam = await store.projectAmrUserAndWorkspace({
    oidcSub: 'sub_user_1',
    appUserId: 'app_user_1',
    email: 'alice@example.test',
    displayName: 'Alice',
    externalWorkspaceId: 'ws_team_removed',
    workspaceName: 'Old Team',
    workspaceType: 'team',
    role: 'editor',
  });

  const session = await createBrowserSession(store, {
    userId: personal.user.id,
    workspaceId: personal.workspace.id,
  });

  let teamActive = true;
  let incompleteDirectory = false;
  let teamReadsBeforeOmission = 0;
  const amrIdentity = new AmrIdentityClient({
    apiUrl: 'https://amr.internal.test',
    internalToken: 'internal-secret-token-for-tests',
    fetcher: async (input) => {
      const url = new URL(String(input));
      const requestedWs = url.searchParams.get('workspaceId');
      const omitTeam = incompleteDirectory && (requestedWs !== 'ws_team_new' || teamReadsBeforeOmission-- <= 0);
      const liveDirectory = [
        {
          workspaceId: 'ws_personal_1',
          workspaceName: 'Alice Personal',
          workspaceType: 'personal',
          role: 'owner',
          lifecycleState: 'active',
        },
        ...(teamActive && !omitTeam
          ? [
              {
                workspaceId: 'ws_team_new',
                workspaceName: 'Design Squad',
                workspaceType: 'team',
                role: 'member',
                lifecycleState: 'active',
              },
            ]
          : []),
      ];

      if (requestedWs === 'ws_team_removed' || (requestedWs === 'ws_team_new' && !teamActive)) {
        return new Response(JSON.stringify({ error: 'workspace_not_found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const activeEntry =
        liveDirectory.find((w) => w.workspaceId === requestedWs) ?? liveDirectory[0]!;
      return new Response(
        JSON.stringify({
          active: true,
          status: 'active',
          authUserId: 'sub_user_1',
          appUserId: 'app_user_1',
          email: 'alice@example.test',
          name: 'Alice',
          image: null,
          workspace: {
            ...activeEntry,
            workspaceMemberId: `mem_${activeEntry.workspaceId}`,
            effectiveWriteAccess: 'writable',
          },
          workspaces: liveDirectory,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  const app = new Hono<AuthEnv>();
  const authMw = createAuthMiddleware({ config, store, amrIdentity });
  app.use('/motion-api/*', authMw);
  app.post('/motion-api/protected-mutation', (c) => c.json({ ws: c.get('auth').workspaceId }));
  app.route(
    '/motion-api/account',
    createAccountRoutes({
      config,
      cloudTools: [],
      authStore: store,
      gateway: makeStubGateway(),
      amrIdentity,
    }),
  );

  // 1. Summary lazily projects `ws_team_new` and hides `ws_team_removed` without re-login.
  const summaryPath = '/motion-api/account/summary';
  const summaryRes = await app.request(summaryPath + '?refresh=true', {
    headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
  });
  assert.equal(summaryRes.status, 200);
  const summary = (await summaryRes.json()) as {
    activeWorkspace: { id: string; workspaceType: string; effectiveWriteAccess: string };
    workspaces: Array<{ id: string; name: string; externalWorkspaceId: string; workspaceType: string }>;
  };
  assert.equal(summary.activeWorkspace.workspaceType, 'personal');
  assert.equal(summary.activeWorkspace.effectiveWriteAccess, 'writable');
  assert.deepEqual(
    summary.workspaces.map((w) => w.externalWorkspaceId).sort(),
    ['ws_personal_1', 'ws_team_new'],
  );

  // 2. Switching to the removed local projection is rejected with 403 WORKSPACE_FORBIDDEN.
  const removedSwitch = await app.request('/motion-api/account/workspaces/switch', {
    method: 'POST',
    headers: {
      Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
      Origin: 'https://studio.example.test',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ workspaceId: staleTeam.workspace.id }),
  });
  assert.equal(removedSwitch.status, 403);

  // 3. Switching to the newly invited team workspace succeeds via local UUID with CAS expectedWorkspaceId.
  const newTeam = summary.workspaces.find((w) => w.externalWorkspaceId === 'ws_team_new')!;
  const okSwitch = await app.request('/motion-api/account/workspaces/switch', {
    method: 'POST',
    headers: {
      Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
      Origin: 'https://studio.example.test',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      workspaceId: newTeam.id,
      expectedWorkspaceId: personal.workspace.id,
    }),
  });
  assert.equal(okSwitch.status, 200);
  const switched = (await okSwitch.json()) as {
    ok: boolean;
    activeWorkspace: { id: string; workspaceType: string; role: string; externalWorkspaceId: string };
  };
  assert.equal(switched.ok, true);
  assert.equal(switched.activeWorkspace.id, newTeam.id);
  assert.equal(switched.activeWorkspace.workspaceType, 'team');
  assert.equal(switched.activeWorkspace.role, 'editor');
  assert.equal(switched.activeWorkspace.externalWorkspaceId, 'ws_team_new');

  // 3b. Concurrent stale tab sending outdated expectedWorkspaceId gets 409 (0 rows updated)
  // and does NOT overwrite the winner workspace (OPEND-8266 review #01).
  const staleConflictSwitch = await app.request('/motion-api/account/workspaces/switch', {
    method: 'POST',
    headers: {
      Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
      Origin: 'https://studio.example.test',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      workspaceId: personal.workspace.id,
      expectedWorkspaceId: personal.workspace.id,
    }),
  });
  assert.equal(staleConflictSwitch.status, 409);
  const conflictBody = (await staleConflictSwitch.json()) as {
    ok: boolean;
    code: string;
    activeWorkspace: { id: string };
  };
  assert.equal(conflictBody.ok, false);
  assert.equal(conflictBody.code, 'WORKSPACE_SWITCH_CONFLICT');
  assert.equal(conflictBody.activeWorkspace.id, newTeam.id);

  // A directory response from an old tab must not prune another tab's
  // current membership or switch its session back to the default.
  incompleteDirectory = true;
  const headers = { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` };
  const stale = await app.request(summaryPath, {
    headers: { ...headers, 'x-openmotion-workspace-id': personal.workspace.id },
  });
  assert.equal(stale.status, 200);
  assert.ok(await store.findMembership(newTeam.id, personal.user.id));
  const selected = await store.findActiveSessionByTokenHash(session.tokenHash);
  assert.equal(selected?.workspaceId, newTeam.id);
  teamReadsBeforeOmission = 1;
  const partial = await app.request(summaryPath, { headers });
  assert.equal(partial.status, 200);
  const body = await partial.json() as { activeWorkspace: { id: string }; workspaces: { id: string }[] };
  assert.equal(body.activeWorkspace.id, newTeam.id);
  assert.deepEqual(body.workspaces.map(w => w.id), [personal.workspace.id]);
  const incomplete = await app.request(summaryPath + '?refresh=true', { headers });
  assert.equal(incomplete.status, 403);
  assert.equal((await store.findActiveSessionByTokenHash(session.tokenHash))?.workspaceId, newTeam.id);
  incompleteDirectory = false;
  const refreshed = await app.request(summaryPath, { headers });
  assert.equal(refreshed.status, 200);
  assert.equal((await refreshed.json() as { activeWorkspace: { id: string } }).activeWorkspace.id, newTeam.id);

  // 4. Now simulate the user being removed from `ws_team_new` in AMR while their session still points to it.
  teamActive = false;

  // Non-switch mutating requests to the revoked team fail closed (never silently mutate personal workspace).
  const revokedMutation = await app.request('/motion-api/protected-mutation', {
    method: 'POST',
    headers: {
      Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
      Origin: 'https://studio.example.test',
    },
  });
  assert.equal(revokedMutation.status, 404);

  // Safe GET requests auto-recover the browser session back to the user's personal workspace.
  const recoveredSummaryRes = await app.request(summaryPath + '?refresh=true', {
    headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
  });
  assert.equal(recoveredSummaryRes.status, 200);
  const recovered = (await recoveredSummaryRes.json()) as {
    activeWorkspace: { id: string; externalWorkspaceId: string; workspaceType: string };
    workspaces: Array<{ externalWorkspaceId: string }>;
  };
  assert.equal(recovered.activeWorkspace.id, personal.workspace.id);
  assert.equal(recovered.activeWorkspace.externalWorkspaceId, 'ws_personal_1');
  assert.equal(recovered.activeWorkspace.workspaceType, 'personal');
  assert.deepEqual(
    recovered.workspaces.map((w) => w.externalWorkspaceId),
    ['ws_personal_1'],
  );
});

test('M1: unified resource-visibility helper enforces personal/team visibility, viewer read-only, and admin management', () => {
  assert.equal(defaultVisibilityForWorkspace('personal'), 'private');
  assert.equal(defaultVisibilityForWorkspace('team'), 'team');
  assert.equal(resolveVisibilityForWorkspace(undefined, 'team'), 'team');
  assert.equal(resolveVisibilityForWorkspace(undefined, 'personal'), 'private');
  assert.throws(
    () => resolveVisibilityForWorkspace('team', 'personal'),
    /Team visibility is only available inside a team workspace/,
  );

  const makeCtx = (overrides: Partial<AuthContext>): AuthContext => ({
    workspaceId: 'ws-1',
    userId: 'user-a',
    role: 'editor',
    scopes: ['projects:read', 'projects:write'],
    authMode: 'oidc',
    authMethod: 'session_cookie',
    workspaceType: 'team',
    effectiveWriteAccess: 'writable',
    ...overrides,
  });

  const teamProject = { workspaceId: 'ws-1', ownerUserId: 'user-a', visibility: 'team' as const };
  const privateProject = { workspaceId: 'ws-1', ownerUserId: 'user-a', visibility: 'private' as const };
  const otherWsProject = { workspaceId: 'ws-2', ownerUserId: 'user-a', visibility: 'team' as const };

  const memberB = makeCtx({ userId: 'user-b', role: 'editor' });
  const viewerB = makeCtx({ userId: 'user-b', role: 'viewer' });
  const frozenOwner = makeCtx({ userId: 'user-a', role: 'owner', effectiveWriteAccess: 'read_only' });
  const teamAdmin = makeCtx({ userId: 'user-admin', role: 'admin' });

  const ownerA = makeCtx({ userId: 'user-a', role: 'editor' });
  const ownerlessTeamAsset = { workspaceId: 'ws-1', ownerUserId: null, visibility: 'team' as const };

  // Cross-workspace is always denied
  assert.equal(canReadWorkspaceResource(memberB, otherWsProject), false);
  assert.equal(canWriteWorkspaceResource(memberB, otherWsProject), false);

  // Team project (aligned with Design, OPEND-8266 review #04):
  // - Non-owner teammates (even admins) can read/preview/download/comment/duplicate, NOT mutate original or toggle visibility.
  // - Project owner can read, write, and manage visibility.
  assert.equal(canReadWorkspaceResource(memberB, teamProject), true);
  assert.equal(canWriteWorkspaceResource(memberB, teamProject), false);
  assert.equal(canManageWorkspaceResourceVisibility(memberB, teamProject), false);
  assert.equal(canReadWorkspaceResource(teamAdmin, teamProject), true);
  assert.equal(canWriteWorkspaceResource(teamAdmin, teamProject), false);
  assert.equal(canManageWorkspaceResourceVisibility(teamAdmin, teamProject), false);
  assert.equal(canWriteWorkspaceResource(ownerA, teamProject), true);
  assert.equal(canManageWorkspaceResourceVisibility(ownerA, teamProject), true);
  // Legacy ownerless records remain manageable by workspace admins until backfilled.
  assert.equal(canManageWorkspaceResourceVisibility(teamAdmin, ownerlessTeamAsset), true);

  assert.equal(canReadWorkspaceResource(viewerB, teamProject), true);
  assert.equal(canWriteWorkspaceResource(viewerB, teamProject), false);
  assert.equal(canManageWorkspaceResourceVisibility(viewerB, teamProject), false);

  // Billing-frozen owner can still read, cannot write or toggle visibility
  assert.equal(canReadWorkspaceResource(frozenOwner, privateProject), true);
  assert.equal(canWriteWorkspaceResource(frozenOwner, privateProject), false);
  assert.equal(canManageWorkspaceResourceVisibility(frozenOwner, privateProject), false);

  // Private project in team workspace: invisible to teammates & team admins, writable only by owner
  assert.equal(canReadWorkspaceResource(memberB, privateProject), false);
  assert.equal(canReadWorkspaceResource(teamAdmin, privateProject), false);
  assert.equal(canReadWorkspaceResource(ownerA, privateProject), true);
  assert.equal(canManageWorkspaceResourceVisibility(ownerA, privateProject), true);
});

test('OPEND-8676: locked/frozen workspace lifecycle overrides effectiveWriteAccess to read_only and refreshes immediately on /account/summary?refresh=true', async () => {
  const store = new InMemoryAuthStore();
  const config = makeOidcConfig();

  const lockedTeam = await store.projectAmrUserAndWorkspace({
    oidcSub: 'sub_locked_1',
    appUserId: 'app_locked_1',
    email: 'locked@example.test',
    displayName: 'Locked Tester',
    externalWorkspaceId: 'ws_team_locked',
    workspaceName: 'Team Basic',
    workspaceType: 'team',
    role: 'owner',
  });

  const session = await createBrowserSession(store, {
    userId: lockedTeam.user.id,
    workspaceId: lockedTeam.workspace.id,
    ttlSec: 3600,
  });

  const cacheMap = new Map<string, string>();
  const cache = {
    async get(key: string) {
      return cacheMap.get(key) ?? null;
    },
    async set(key: string, value: string) {
      cacheMap.set(key, value);
    },
    async del(key: string) {
      cacheMap.delete(key);
    },
  };

  let teamLifecycleState: 'active' | 'locked' | 'frozen' = 'active';
  const amrIdentity = new AmrIdentityClient({
    apiUrl: 'https://amr.example.test',
    internalToken: 'internal-tok',
    cache,
    cacheTtlSec: 60,
    fetcher: async () =>
      new Response(
        JSON.stringify({
          active: true,
          status: 'active',
          authUserId: 'sub_locked_1',
          appUserId: 'app_locked_1',
          email: 'locked@example.test',
          name: 'Locked Tester',
          image: null,
          workspace: {
            workspaceId: 'ws_team_locked',
            workspaceName: 'Team Basic',
            workspaceType: 'team',
            workspaceMemberId: 'mem_locked_1',
            role: 'owner',
            lifecycleState: teamLifecycleState,
            // Even if upstream mistakenly leaves effectiveWriteAccess as writable,
            // locked/frozen lifecycleState must fail closed to read_only.
            effectiveWriteAccess: 'writable',
          },
          workspaces: [
            {
              workspaceId: 'ws_team_locked',
              workspaceName: 'Team Basic',
              workspaceType: 'team',
              role: 'owner',
              lifecycleState: teamLifecycleState,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  });

  const app = new Hono<AuthEnv>();
  app.use('/motion-api/*', createAuthMiddleware({ config, store, amrIdentity, cache }));
  app.route(
    '/motion-api/account',
    createAccountRoutes({
      config,
      cloudTools: [],
      authStore: store,
      gateway: makeStubGateway(),
      amrIdentity,
      cache,
    }),
  );

  // 1. Seed the 60s AMR identity cache while active.
  const activeRes = await app.request('/motion-api/account/summary', {
    headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
  });
  assert.equal(activeRes.status, 200);
  const activeBody = (await activeRes.json()) as {
    activeWorkspace: { lifecycleState?: string; effectiveWriteAccess: string };
  };
  assert.equal(activeBody.activeWorkspace.lifecycleState, 'active');
  assert.equal(activeBody.activeWorkspace.effectiveWriteAccess, 'writable');

  // 2. Lock the workspace in AMR; /summary?refresh=true must immediately return read_only + locked
  // without waiting for the 60s middleware cache TTL.
  teamLifecycleState = 'locked';
  const lockedRes = await app.request('/motion-api/account/summary?refresh=true', {
    headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
  });
  assert.equal(lockedRes.status, 200);
  const lockedBody = (await lockedRes.json()) as {
    activeWorkspace: { lifecycleState?: string; effectiveWriteAccess: string };
  };
  assert.equal(lockedBody.activeWorkspace.lifecycleState, 'locked');
  assert.equal(lockedBody.activeWorkspace.effectiveWriteAccess, 'read_only');

  // 3. Frozen workspace also fails closed and strips write scopes in verifyAndEnrichAuthContext.
  teamLifecycleState = 'frozen';
  const enriched = await amrIdentity.verifyAndEnrichAuthContext(
    store,
    {
      workspaceId: lockedTeam.workspace.id,
      userId: lockedTeam.user.id,
      role: 'owner',
      scopes: ['projects:read', 'projects:write'],
      authMode: 'oidc',
      authMethod: 'session_cookie',
      authUserId: 'sub_locked_1',
      appUserId: 'app_locked_1',
      externalWorkspaceId: 'ws_team_locked',
    },
    { bypassCache: true },
  );
  assert.equal(enriched.amrWorkspaceLifecycleState, 'frozen');
  assert.equal(enriched.effectiveWriteAccess, 'read_only');
  assert.equal(enriched.writeAccessBlockedReason, 'workspace_read_only');
  assert.equal(enriched.scopes.includes('projects:write'), false);
});
