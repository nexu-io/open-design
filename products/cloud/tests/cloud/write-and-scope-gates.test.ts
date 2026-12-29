import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import {
  AmrIdentityClient,
  InMemoryAuthCache,
  InMemoryAuthStore,
  createMcpBearerAuthMiddleware,
  type AuthEnv,
  type AmrIdentityLookupResult,
} from '../../src/auth/index.ts';
import { signPilotTurnToken, type PilotTurnClaims } from '../../src/auth/pilot-turn-token.ts';
import {
  PAT_SCOPES,
  assertWorkspaceWritable,
  hasScope,
  isWorkspaceWritable,
  normalizeEffectiveWriteAccess,
  type AuthContext,
  type EffectiveWriteAccess,
  type PatScope,
} from '../../src/contracts/auth.ts';
import { createApiApp } from '../../src/entrypoints/api.ts';
import { createPat } from '../../src/auth/pat.ts';
import { isCloudError } from '../../src/contracts/errors.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { McpToolDispatcher } from '../../src/mcp/index.ts';
import { createAssetRoutes } from '../../src/routes/assets.ts';
import { createCatalogRoutes } from '../../src/routes/catalog.ts';
import { createExportRoutes } from '../../src/routes/exports.ts';
import { createModelRoutes } from '../../src/routes/models.ts';
import { createGamePlayRoutes } from '../../src/routes/games/play.ts';
import { createGameSearchRoutes } from '../../src/routes/games/search.ts';
import { GamePlayService } from '../../src/services/game-play-service.ts';
import { canReadGameDraft, type GameProjectRecord, type GameTemplateSearchRecord } from '../../src/services/game-ports.ts';
import { GameSearchService, InMemoryGameProjectReadPort } from '../../src/services/game-search-service.ts';
import { assertAuthAccess } from '../../src/studio/context.ts';
import type { PlatformModelGateway } from '../../src/services/model-gateway.ts';

const SECRET = '0'.repeat(32);
const SILENT_LOGGER = createLogger({ level: 'error' });

function makeConfig(): AppConfig {
  return parseConfig({
    APP_PRODUCT: 'opengame',
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: 'https://motion.example.test',
    AUTH_MODE: 'oidc',
    PAT_AUTH_ENABLED: 'true',
    OIDC_ISSUER: 'https://idp.example.test',
    OIDC_CLIENT_ID: 'openmotion-cloud',
    SESSION_SECRET: SECRET,
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
  });
}

function makeAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    workspaceId: '11111111-1111-4111-8111-111111111111',
    userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    role: 'owner',
    scopes: [...PAT_SCOPES],
    authMode: 'oidc',
    authMethod: 'session_cookie',
    entry: 'web',
    externalWorkspaceId: 'amr-ws-1',
    workspaceType: 'team',
    authUserId: 'auth-user-1',
    appUserId: 'app-user-1',
    email: 'owner@example.test',
    displayName: 'Owner',
    ...overrides,
  };
}

describe('OPEND-6663: AMR effectiveWriteAccess write gate & defense-in-depth 403 FORBIDDEN', () => {
  it('verifyAndEnrichAuthContext normalizes missing effectiveWriteAccess to unknown, caps scopes to viewer, and records writeAccessBlockedReason', async () => {
    assert.equal(normalizeEffectiveWriteAccess('writable'), 'writable');
    assert.equal(normalizeEffectiveWriteAccess('read_only'), 'read_only');
    assert.equal(normalizeEffectiveWriteAccess('unknown'), 'unknown');
    assert.equal(normalizeEffectiveWriteAccess(undefined), 'unknown');
    assert.equal(normalizeEffectiveWriteAccess('unexpected'), 'unknown');

    for (const rawWriteAccess of ['read_only', 'unknown', undefined] as const) {
      const expectedWriteAccess: EffectiveWriteAccess = rawWriteAccess ?? 'unknown';
      const store = new InMemoryAuthStore();
      const cache = new InMemoryAuthCache();
      const tenant = store.seedWorkspace({ displayName: 'Owner', role: 'owner' });
      (tenant.workspace as { externalWorkspaceId: string | null }).externalWorkspaceId = 'amr-ws-1';

      const workspacePayload: Record<string, unknown> = {
        workspaceId: 'amr-ws-1',
        workspaceName: 'Team Workspace',
        workspaceType: 'team',
        workspaceMemberId: 'member-1',
        role: 'owner',
        lifecycleState: rawWriteAccess === 'read_only' ? 'frozen' : 'active',
      };
      if (rawWriteAccess !== undefined) {
        workspacePayload.effectiveWriteAccess = rawWriteAccess;
      }

      const client = new AmrIdentityClient({
        apiUrl: 'https://amr.example.test',
        internalToken: 'internal-secret',
        cache,
        logger: SILENT_LOGGER,
        fetcher: async () =>
          new Response(
            JSON.stringify({
              active: true,
              status: 'active',
              authUserId: tenant.user.oidcSub,
              appUserId: 'app-user-1',
              email: 'owner@example.test',
              name: 'Owner',
              image: null,
              workspace: workspacePayload,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      });

      const localAuth = makeAuth({
        workspaceId: tenant.workspace.id,
        userId: tenant.user.id,
        authUserId: tenant.user.oidcSub,
        role: 'owner',
        scopes: [...PAT_SCOPES],
        authMethod: 'session_cookie',
      });

      const enriched = await client.verifyAndEnrichAuthContext(store, localAuth);
      assert.equal(enriched.role, 'owner');
      assert.equal(enriched.effectiveWriteAccess, expectedWriteAccess);
      assert.equal(
        enriched.writeAccessBlockedReason,
        expectedWriteAccess === 'read_only' ? 'workspace_read_only' : 'workspace_write_access_unknown',
      );
      assert.equal(isWorkspaceWritable(enriched), false);
      assert.throws(() => assertWorkspaceWritable(enriched), (err: unknown) => {
        assert.ok(isCloudError(err));
        assert.equal(err.status, 403);
        assert.equal(err.code, 'FORBIDDEN');
        return true;
      });

      // Read scopes remain available; all write/export/media/admin scopes are stripped.
      assert.equal(hasScope(enriched, 'projects:read'), true);
      assert.equal(hasScope(enriched, 'assets:read'), true);
      assert.equal(hasScope(enriched, 'mcp:tools'), true);
      for (const writeScope of [
        'projects:write',
        'assets:write',
        'exports:write',
        'media:generate',
        'workspace:admin',
      ] as PatScope[]) {
        assert.equal(
          hasScope(enriched, writeScope),
          false,
          `expected ${writeScope} stripped for ${String(rawWriteAccess)}`,
        );
      }
    }
  });

  it('returns 403 FORBIDDEN on Studio, Assets, Exports, Models, Catalog, and MCP write endpoints while keeping reads 200', async () => {
    const readOnlyOwner = makeAuth({
      role: 'owner',
      effectiveWriteAccess: 'read_only',
      writeAccessBlockedReason: 'workspace_read_only',
      scopes: ['projects:read', 'assets:read', 'mcp:tools'],
    });
    // Defense-in-depth: even if a caller somehow retained full PAT_SCOPES on a read-only workspace.
    const readOnlyOwnerUnstripped = makeAuth({
      role: 'owner',
      effectiveWriteAccess: 'read_only',
      writeAccessBlockedReason: 'workspace_read_only',
      scopes: [...PAT_SCOPES],
    });

    // 1. Studio context write gate (guards POST /motion-api/projects, PUT /api/projects/:id/files/*, etc.)
    for (const auth of [readOnlyOwner, readOnlyOwnerUnstripped]) {
      assert.throws(
        () => assertAuthAccess(auth, { minRole: 'editor', scope: 'projects:write' }),
        (err: unknown) => isCloudError(err) && err.status === 403 && err.code === 'FORBIDDEN',
      );
      assert.doesNotThrow(() => assertAuthAccess(auth, { minRole: 'viewer', scope: 'projects:read' }));
    }

    // 2. Models routes: POST /generate -> 403 FORBIDDEN, GET /status -> 200
    const authStore = new InMemoryAuthStore();
    const fakeGateway = {
      status: () => ({ mode: 'mock', configured: true, providers: [] }),
      getDefaultModels: async () => ({}),
      listMediaModels: async () => [],
    } as unknown as PlatformModelGateway;
    const modelsApp = new Hono<AuthEnv>();
    modelsApp.use('*', async (c, next) => {
      c.set('auth', readOnlyOwnerUnstripped);
      await next();
    });
    modelsApp.route(
      '/motion-api/models',
      createModelRoutes({
        gateway: fakeGateway,
        authStore,
        mediaJobs: {
          submitGeneration: async () => {
            throw new Error('should not be called on read-only workspace');
          },
          listJobs: async () => ({ jobs: [] }),
          getJob: async () => ({}),
          cancelJob: async () => ({}),
          resumeJob: async () => ({}),
        },
      }),
    );

    const modelWriteRes = await modelsApp.request('/motion-api/models/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'a retro spaceship' }),
    });
    assert.equal(modelWriteRes.status, 403);
    assert.equal(((await modelWriteRes.json()) as { code: string }).code, 'FORBIDDEN');

    const modelReadRes = await modelsApp.request('/motion-api/models/status');
    assert.equal(modelReadRes.status, 200);

    // 2b. Legacy Studio media cancel alias: POST /motion-api/generations/:id/cancel -> 403 FORBIDDEN (defense-in-depth)
    const cancelAuthStore = new InMemoryAuthStore();
    const cancelTenant = cancelAuthStore.seedWorkspace({ displayName: 'Owner', role: 'owner' });
    const pat = await createPat(
      cancelAuthStore,
      makeAuth({
        workspaceId: cancelTenant.workspace.id,
        userId: cancelTenant.user.id,
        role: 'owner',
        scopes: [...PAT_SCOPES],
      }),
      {
        name: 'cancel-test',
        scopes: [...PAT_SCOPES],
      },
    );
    const { app: apiApp } = createApiApp({
      config: makeConfig(),
      db: {} as never,
      storage: {} as never,
      queues: {
        enqueueExport: async () => ({}),
        enqueueMedia: async () => ({}),
      } as never,
      eventBus: {
        publish: async () => {},
        subscribe: () => () => {},
      } as never,
      authStore: cancelAuthStore,
      authCache: new InMemoryAuthCache(),
      disableWelcomeBootstrap: true,
      logger: SILENT_LOGGER,
      amrIdentity: {
        isOneTapConfigured: () => false,
        verifyAndEnrichAuthContext: async (_store: unknown, auth: AuthContext) => ({
          ...auth,
          role: 'owner' as const,
          // Deliberately retain full PAT_SCOPES to verify the route's defense-in-depth writable gate.
          scopes: [...PAT_SCOPES],
          effectiveWriteAccess: 'read_only' as const,
          writeAccessBlockedReason: 'workspace_read_only' as const,
        }),
      } as never,
    });
    const legacyCancelRes = await apiApp.request('/motion-api/generations/job-1/cancel', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${pat.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(legacyCancelRes.status, 403);
    assert.equal(((await legacyCancelRes.json()) as { code: string }).code, 'FORBIDDEN');

    // 3. Assets route: POST /uploads/tickets -> 403 FORBIDDEN, GET / -> 200
    const assetsApp = new Hono<AuthEnv>();
    assetsApp.use('*', async (c, next) => {
      c.set('auth', readOnlyOwnerUnstripped);
      await next();
    });
    assetsApp.route(
      '/motion-api/assets',
      createAssetRoutes({
        assetService: {
          listAssets: async () => ({ items: [], total: 0 }),
          createUploadTicket: async () => {
            throw new Error('should not be called');
          },
        } as never,
      }),
    );
    const assetWriteRes = await assetsApp.request('/motion-api/assets/uploads/tickets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ filename: 'hero.png', mimeType: 'image/png', sizeBytes: 128 }),
    });
    assert.equal(assetWriteRes.status, 403);
    assert.equal(((await assetWriteRes.json()) as { code: string }).code, 'FORBIDDEN');

    const assetReadRes = await assetsApp.request('/motion-api/assets');
    assert.equal(assetReadRes.status, 200);

    // 4. Exports route: POST /projects/:projectId/exports -> 403 FORBIDDEN, GET /projects/:projectId/exports -> 200
    const exportsApp = new Hono<AuthEnv>();
    exportsApp.use('*', async (c, next) => {
      c.set('auth', readOnlyOwnerUnstripped);
      await next();
    });
    exportsApp.route(
      '/motion-api',
      createExportRoutes({
        exportService: {
          listProjectExports: async () => ({ exports: [], total: 0 }),
          startExport: async () => {
            throw new Error('should not be called');
          },
        } as never,
      }),
    );
    const exportWriteRes = await exportsApp.request('/motion-api/projects/proj-1/exports', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(exportWriteRes.status, 403);
    assert.equal(((await exportWriteRes.json()) as { code: string }).code, 'FORBIDDEN');

    const exportReadRes = await exportsApp.request('/motion-api/projects/proj-1/exports');
    assert.equal(exportReadRes.status, 200);

    // 5. Catalog clone route: POST /catalog/templates/:id/clone -> 403 FORBIDDEN, GET /catalog/templates -> 200
    const catalogApp = new Hono<AuthEnv>();
    catalogApp.use('*', async (c, next) => {
      c.set('auth', readOnlyOwnerUnstripped);
      await next();
    });
    catalogApp.route(
      '/motion-api',
      createCatalogRoutes({
        basePath: '',
        catalog: {
          listTemplates: async () => ({
            source: 'prism',
            catalogVersion: 'v1',
            total: 0,
            templates: [],
          }),
          cloneTemplate: async () => {
            throw new Error('should not be called');
          },
        } as never,
      }),
    );
    const catalogWriteRes = await catalogApp.request('/motion-api/templates/t1/clone', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(catalogWriteRes.status, 403);
    assert.equal(((await catalogWriteRes.json()) as { code: string }).code, 'FORBIDDEN');

    const catalogReadRes = await catalogApp.request('/motion-api/templates');
    assert.equal(catalogReadRes.status, 200);

    // 6. MCP tool dispatcher: write tool -> 403 FORBIDDEN, read tool -> 200
    const config = makeConfig();
    const dispatcher = new McpToolDispatcher(config, {
      projects: {
        getProject: async () => ({ id: 'proj-1', title: 'Demo' }),
        editProject: async () => {
          throw new Error('should not be called');
        },
        createProject: async () => {
          throw new Error('should not be called');
        },
        openPreview: async () => ({ url: 'https://preview.example.test' }),
        manageProject: async () => ({ ok: true }),
      },
    });

    const mcpWriteResult = await dispatcher.dispatch(
      'openmotion_export_request',
      { projectId: '11111111-1111-4111-8111-111111111111', requestId: 'req-export-1' },
      { auth: readOnlyOwner, supportsMcpAppsUi: false },
    );
    assert.equal(mcpWriteResult.isError, true);
    assert.equal((mcpWriteResult.structuredContent?.error as { code?: string; status?: number })?.code, 'FORBIDDEN');
    assert.equal((mcpWriteResult.structuredContent?.error as { code?: string; status?: number })?.status, 403);

    const mcpReadResult = await dispatcher.dispatch(
      'openmotion_get_project',
      { projectId: '11111111-1111-4111-8111-111111111111' },
      { auth: readOnlyOwner, supportsMcpAppsUi: false },
    );
    assert.notEqual(mcpReadResult.isError, true);
  });
});

describe('OPEND-6666: Pilot Turn Token scope narrowing & restricted PAT private-game scope enforcement', () => {
  function setupPilotTurnHarness(options: {
    role?: 'owner' | 'editor' | 'viewer';
    externalWorkspaceId?: string | null;
    amr?: () => Promise<AmrIdentityLookupResult>;
  }) {
    const config = makeConfig();
    const store = new InMemoryAuthStore();
    const tenant = store.seedWorkspace({ displayName: 'Pilot User', role: options.role ?? 'editor' });
    (tenant.workspace as { externalWorkspaceId: string | null }).externalWorkspaceId =
      options.externalWorkspaceId === undefined ? 'amr-ws-1' : options.externalWorkspaceId;
    const claims: PilotTurnClaims = {
      workspaceId: tenant.workspace.id,
      userId: tenant.user.id,
      chatId: 'chat-6666',
      turnId: 'turn-6666',
    };
    store.pilotTurnGrants.set(claims.turnId, {
      ...claims,
      refreshNonceHash: '0'.repeat(64),
      generation: 0,
      rotatedAt: null,
      expiresAt: new Date(Date.now() + 3_600_000),
      revokedAt: null,
      createdAt: new Date(),
    });
    const token = signPilotTurnToken(claims, SECRET, { ttlSec: 600 });

    const dispatcher = new McpToolDispatcher(config, {
      projects: {
        getProject: async () => ({ id: 'proj-1' }),
        createProject: async () => {
          throw new Error('write should not reach handler');
        },
        editProject: async () => {
          throw new Error('write should not reach handler');
        },
        openPreview: async () => ({ url: 'https://preview.example.test' }),
        manageProject: async () => ({ ok: true }),
      },
    });

    const app = new Hono<AuthEnv>();
    const mcpAuth = createMcpBearerAuthMiddleware({
      config,
      store,
      isPilotTurnActive: async () => true,
      ...(options.amr ? { amrIdentity: { lookupIdentity: options.amr } as never } : {}),
    });
    app.get('/mcp/inspect-auth', mcpAuth, (c) => c.json({ auth: c.get('auth') }));

    return { app, token, dispatcher };
  }

  it('strips write scopes on og_ptt_* when workspace is read_only or member is viewer, and rejects banned accounts', async () => {
    // Case A: AMR reports read_only workspace
    const readOnlyHarness = setupPilotTurnHarness({
      role: 'editor',
      amr: async () => ({
        kind: 'ok',
        data: {
          active: true,
          status: 'active',
          authUserId: 'auth-1',
          appUserId: 'app-1',
          email: null,
          name: null,
          image: null,
          workspace: {
            workspaceId: 'amr-ws-1',
            workspaceName: 'Team',
            workspaceType: 'team',
            workspaceMemberId: 'm-1',
            role: 'member',
            lifecycleState: 'frozen',
            effectiveWriteAccess: 'read_only' as EffectiveWriteAccess,
          },
        },
      }),
    });

    const roInspect = await readOnlyHarness.app.request('/mcp/inspect-auth', {
      headers: { Authorization: `Bearer ${readOnlyHarness.token}` },
    });
    assert.equal(roInspect.status, 200);
    const { auth: roAuth } = (await roInspect.json()) as { auth: AuthContext };
    assert.equal(roAuth.effectiveWriteAccess, 'read_only');
    assert.equal(roAuth.writeAccessBlockedReason, 'workspace_read_only');
    assert.equal(hasScope(roAuth, 'projects:read'), true);
    assert.equal(hasScope(roAuth, 'mcp:tools'), true);
    assert.equal(hasScope(roAuth, 'projects:write'), false);
    assert.equal(hasScope(roAuth, 'assets:write'), false);
    assert.equal(hasScope(roAuth, 'exports:write'), false);
    assert.equal(hasScope(roAuth, 'media:generate'), false);

    const roMcpWrite = await readOnlyHarness.dispatcher.dispatch(
      'opendesign_project_write',
      { studio: 'game', action: 'create', requestId: 'req-ro-1', prompt: 'Pop balloons' },
      { auth: roAuth, supportsMcpAppsUi: false },
    );
    assert.equal(roMcpWrite.isError, true);
    assert.equal((roMcpWrite.structuredContent?.error as { status?: number; code?: string })?.status, 403);
    assert.equal((roMcpWrite.structuredContent?.error as { status?: number; code?: string })?.code, 'FORBIDDEN');

    const roMcpRead = await readOnlyHarness.dispatcher.dispatch(
      'opendesign_project_read',
      { studio: 'motion', action: 'get', projectId: 'proj-1' },
      { auth: roAuth, supportsMcpAppsUi: false },
    );
    assert.notEqual(roMcpRead.isError, true);

    // Case B: Local member downgraded to viewer
    const viewerHarness = setupPilotTurnHarness({
      role: 'viewer',
      externalWorkspaceId: null,
    });
    const viewerInspect = await viewerHarness.app.request('/mcp/inspect-auth', {
      headers: { Authorization: `Bearer ${viewerHarness.token}` },
    });
    assert.equal(viewerInspect.status, 200);
    const { auth: viewerAuth } = (await viewerInspect.json()) as { auth: AuthContext };
    assert.equal(viewerAuth.role, 'viewer');
    assert.equal(hasScope(viewerAuth, 'projects:read'), true);
    assert.equal(hasScope(viewerAuth, 'projects:write'), false);
    assert.equal(hasScope(viewerAuth, 'assets:write'), false);

    const viewerMcpWrite = await viewerHarness.dispatcher.dispatch(
      'opendesign_project_write',
      { studio: 'game', action: 'create', requestId: 'req-viewer-1', prompt: 'Pop balloons' },
      { auth: viewerAuth, supportsMcpAppsUi: false },
    );
    assert.equal(viewerMcpWrite.isError, true);
    assert.equal((viewerMcpWrite.structuredContent?.error as { status?: number; code?: string })?.status, 403);
    assert.equal((viewerMcpWrite.structuredContent?.error as { status?: number; code?: string })?.code, 'FORBIDDEN');

    // Case C: AMR reports inactive/banned account even without externalWorkspaceId
    const bannedHarness = setupPilotTurnHarness({
      role: 'editor',
      externalWorkspaceId: null,
      amr: async () => ({ kind: 'inactive', status: 'banned' }),
    });
    const bannedInspect = await bannedHarness.app.request('/mcp/inspect-auth', {
      headers: { Authorization: `Bearer ${bannedHarness.token}` },
    });
    assert.equal(bannedInspect.status, 401);

    // Case D: AMR omits effectiveWriteAccess (undefined) -> normalized to unknown, write scopes stripped, writes blocked
    const omittedHarness = setupPilotTurnHarness({
      role: 'editor',
      amr: async () => ({
        kind: 'ok',
        data: {
          active: true,
          status: 'active',
          authUserId: 'auth-1',
          appUserId: 'app-1',
          email: null,
          name: null,
          image: null,
          workspace: {
            workspaceId: 'amr-ws-1',
            workspaceName: 'Team',
            workspaceType: 'team',
            workspaceMemberId: 'm-1',
            role: 'member',
            lifecycleState: 'active',
            effectiveWriteAccess: undefined as unknown as EffectiveWriteAccess,
          },
        },
      }),
    });
    const omittedInspect = await omittedHarness.app.request('/mcp/inspect-auth', {
      headers: { Authorization: `Bearer ${omittedHarness.token}` },
    });
    assert.equal(omittedInspect.status, 200);
    const { auth: omittedAuth } = (await omittedInspect.json()) as { auth: AuthContext };
    assert.equal(omittedAuth.effectiveWriteAccess, 'unknown');
    assert.equal(omittedAuth.writeAccessBlockedReason, 'workspace_write_access_unknown');
    assert.equal(isWorkspaceWritable(omittedAuth), false);
    assert.equal(hasScope(omittedAuth, 'projects:read'), true);
    assert.equal(hasScope(omittedAuth, 'projects:write'), false);
    assert.equal(hasScope(omittedAuth, 'assets:write'), false);
    assert.equal(hasScope(omittedAuth, 'exports:write'), false);
    assert.equal(hasScope(omittedAuth, 'media:generate'), false);

    const omittedMcpWrite = await omittedHarness.dispatcher.dispatch(
      'opendesign_project_write',
      { studio: 'game', action: 'create', requestId: 'req-omitted-1', prompt: 'Pop balloons' },
      { auth: omittedAuth, supportsMcpAppsUi: false },
    );
    assert.equal(omittedMcpWrite.isError, true);
    assert.equal((omittedMcpWrite.structuredContent?.error as { status?: number; code?: string })?.status, 403);
    assert.equal((omittedMcpWrite.structuredContent?.error as { status?: number; code?: string })?.code, 'FORBIDDEN');
  });

  it('blocks restricted PAT (assets:read only) from private game search and preview while keeping public templates accessible', async () => {
    const WS = '11111111-1111-4111-8111-111111111111';
    const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const restrictedPatAuth = makeAuth({
      workspaceId: WS,
      userId: USER,
      authMethod: 'pat',
      scopes: ['assets:read'],
    });
    const fullReadAuth = makeAuth({
      workspaceId: WS,
      userId: USER,
      authMethod: 'pat',
      scopes: ['projects:read'],
    });

    const privateDraft: GameProjectRecord = {
      id: 'secret-draft-1',
      workspaceId: WS,
      ownerUserId: USER,
      title: 'Top Secret Prototype',
      description: 'Private draft game',
      genre: 'casual',
      style: '3d',
      status: 'draft',
      cover: null,
      revision: 'rev-1',
      updatedAt: '2026-12-09T00:00:00.000Z',
    };
    const publicTemplate: GameTemplateSearchRecord = {
      id: 'public-arcade',
      title: 'Public Arcade',
      description: 'Playable official template',
      genre: 'casual',
      style: '3d',
      cover: '/cover.webp',
      source: 'template',
      listed: true,
      genreId: 'casual',
      tagIds: [],
      badges: [],
    };

    // 1. Direct canReadGameDraft check
    assert.equal(canReadGameDraft(restrictedPatAuth, privateDraft, 'owner-only'), false);
    assert.equal(canReadGameDraft(fullReadAuth, privateDraft, 'owner-only'), true);

    // 2. GameSearchService + HTTP route
    const projectPort = new InMemoryGameProjectReadPort([privateDraft]);
    const searchService = new GameSearchService({
      templates: {
        listTemplates: async () => [publicTemplate],
        getTemplate: async (id) => (id === 'public-arcade' ? publicTemplate : null),
        searchTemplates: async () => [publicTemplate],
      },
      projects: projectPort,
      draftPolicy: 'owner-only',
    });

    const searchApp = new Hono<AuthEnv>();
    searchApp.route(
      '/motion-api/games',
      createGameSearchRoutes({
        search: searchService,
        optionalAuth: async (c, next) => {
          const mode = c.req.header('x-test-auth');
          if (mode === 'restricted') c.set('auth', restrictedPatAuth);
          else if (mode === 'full') c.set('auth', fullReadAuth);
          await next();
        },
      }),
    );

    // Restricted PAT + scope=projects -> 403 INSUFFICIENT_SCOPE
    const projectsOnlyRes = await searchApp.request('/motion-api/games/search?q=Secret&scope=projects', {
      headers: { 'x-test-auth': 'restricted' },
    });
    assert.equal(projectsOnlyRes.status, 403);
    assert.equal(((await projectsOnlyRes.json()) as { code: string }).code, 'INSUFFICIENT_SCOPE');

    // Restricted PAT + scope=all -> 200 with public templates only, private projects stripped
    const allRestrictedRes = await searchApp.request('/motion-api/games/search?q=&scope=all', {
      headers: { 'x-test-auth': 'restricted' },
    });
    assert.equal(allRestrictedRes.status, 200);
    const allRestrictedBody = (await allRestrictedRes.json()) as { templates: unknown[]; projects: unknown[] };
    assert.equal(allRestrictedBody.templates.length, 1);
    assert.equal(allRestrictedBody.projects.length, 0);

    // Guest (unauthenticated) + scope=all -> 200 with public templates, projects: []
    const guestRes = await searchApp.request('/motion-api/games/search?q=&scope=all');
    assert.equal(guestRes.status, 200);
    const guestBody = (await guestRes.json()) as { templates: unknown[]; projects: unknown[] };
    assert.equal(guestBody.templates.length, 1);
    assert.equal(guestBody.projects.length, 0);

    // Full projects:read PAT + scope=projects -> 200 with private draft
    const fullRes = await searchApp.request('/motion-api/games/search?q=Secret&scope=projects', {
      headers: { 'x-test-auth': 'full' },
    });
    assert.equal(fullRes.status, 200);
    assert.equal(((await fullRes.json()) as { projects: unknown[] }).projects.length, 1);

    // 3. GamePlayService + HTTP preview-url / play routes
    const playService = new GamePlayService({
      appOrigin: 'https://app.example.test',
      previewOrigin: 'https://preview.example.test',
      tokenSecret: SECRET,
      draftPolicy: 'owner-only',
      projects: projectPort,
      sources: [
        {
          kind: 'template',
          resolveEntry: async (id) =>
            id === 'public-arcade'
              ? { id, kind: 'template', revision: 'pub-1', entryFile: 'index.html' }
              : null,
          readFile: async (_id, relativePath) =>
            relativePath === 'index.html'
              ? {
                  path: relativePath,
                  data: Buffer.from('<!doctype html><html><body>Public Template</body></html>'),
                  mime: 'text/html; charset=utf-8',
                  etag: '"tpl-1"',
                  revision: 'pub-1',
                }
              : null,
        },
        {
          kind: 'project',
          resolveEntry: async (id) =>
            id === 'secret-draft-1'
              ? {
                  id,
                  kind: 'project',
                  revision: 'rev-1',
                  entryFile: 'index.html',
                  workspaceId: WS,
                  ownerUserId: USER,
                }
              : null,
          readFile: async (_id, relativePath) =>
            relativePath === 'index.html'
              ? {
                  path: relativePath,
                  data: Buffer.from('<!doctype html><html><body>Secret Draft</body></html>'),
                  mime: 'text/html; charset=utf-8',
                  etag: '"draft-1"',
                  revision: 'rev-1',
                }
              : null,
        },
      ],
    });

    const playApp = new Hono<AuthEnv>();
    playApp.route(
      '/motion-api/games',
      createGamePlayRoutes({
        play: playService,
        optionalAuth: async (c, next) => {
          const mode = c.req.header('x-test-auth');
          if (mode === 'restricted') c.set('auth', restrictedPatAuth);
          else if (mode === 'full') c.set('auth', fullReadAuth);
          await next();
        },
      }),
    );

    // Restricted PAT cannot get preview-url or play private draft -> 403 INSUFFICIENT_SCOPE
    const restrictedPreviewRes = await playApp.request('/motion-api/games/secret-draft-1/preview-url', {
      headers: { 'x-test-auth': 'restricted' },
    });
    assert.equal(restrictedPreviewRes.status, 403);
    assert.equal(((await restrictedPreviewRes.json()) as { code: string }).code, 'INSUFFICIENT_SCOPE');

    const restrictedPlayRes = await playApp.request('/motion-api/games/secret-draft-1/play/index.html', {
      headers: { 'x-test-auth': 'restricted' },
    });
    assert.equal(restrictedPlayRes.status, 403);
    assert.equal(((await restrictedPlayRes.json()) as { code: string }).code, 'INSUFFICIENT_SCOPE');

    // Restricted PAT and unauthenticated guest can still preview & play public templates
    const restrictedTemplatePreview = await playApp.request('/motion-api/games/public-arcade/preview-url', {
      headers: { 'x-test-auth': 'restricted' },
    });
    assert.equal(restrictedTemplatePreview.status, 200);

    const guestTemplatePlay = await playApp.request('/motion-api/games/public-arcade/play/index.html');
    assert.equal(guestTemplatePlay.status, 200);

    // Full projects:read PAT can preview private draft
    const fullPreviewRes = await playApp.request('/motion-api/games/secret-draft-1/preview-url', {
      headers: { 'x-test-auth': 'full' },
    });
    assert.equal(fullPreviewRes.status, 200);
  });
});
