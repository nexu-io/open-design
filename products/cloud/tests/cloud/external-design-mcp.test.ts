import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { requestDigest } from '../../gateway/request-uuid.ts';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/server/validators/ajv';
import { hostedDiscoverySchema } from '../../src/mcp/hosted-discovery-schema.ts';
import { Hono } from 'hono';
import { makeFakeDesignClient } from './external-design.fixture.ts';
import { externalGameTools } from '../../shared/external-game-mcp.ts';
import {
  buildCloudIntegrationInfo,
  cloudMcpPostAuthorizationInstructions,
  integrationConfig,
  manualConnection,
} from '../../shared/integration.ts';
import { validateInput } from '../../shared/phase1-tools.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { createMcpBearerAuthMiddleware } from '../../src/auth/middleware.ts';
import { applyOAuthConsentSecurityHeaders } from '../../src/auth/oauth-consent-security.ts';
import { renderOAuthConsentHtml } from '../../src/auth/oauth21.ts';
import { parseConfig } from '../../src/infra/config.ts';
import {
  InMemoryMcpSessionStore,
  McpStreamableHttpHandler,
  McpToolDispatcher,
} from '../../src/mcp/index.ts';
import {
  createExternalDesignTool,
} from '../../src/services/external-design-projects.ts';
import {
  createExternalGameTool,
  requireExternalGameAccess,
} from '../../src/services/external-game-projects.ts';
import { DesignWebPublishService } from '../../src/services/design-web-publish.ts';
import type { GamePublication, GamePublicationStore } from '../../src/services/game-publication-store.ts';
import type { MotionShareStorage } from '../../src/services/motion-share-storage.ts';
import { OpenDesignHttpClient } from '../../src/services/opendesign-http-client.ts';

function makeAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    workspaceId: '59b6943e-e0b1-4e5c-9158-a8f63d2875f1',
    externalWorkspaceId: 'amr-ws-1',
    userId: '11111111-2222-4333-8444-555555555555',
    appUserId: 'amr-user-1',
    role: 'owner',
    scopes: ['mcp:tools', 'assets:read', 'media:generate', 'projects:read', 'projects:write'],
    authMode: 'oidc',
    authMethod: 'oauth_bearer',
    effectiveWriteAccess: 'writable',
    ...overrides,
  };
}

describe('External Design Streamable HTTP MCP (OPEND-8205)', () => {
  it('accepts both studio="game" and studio="design" in external tool schemas while rejecting unsupported studios', () => {
    const readTool = externalGameTools.find(t => t.name === 'opendesign_project_read')!;
    const writeTool = externalGameTools.find(t => t.name === 'opendesign_project_write')!;
    const fileRead = externalGameTools.find(t => t.name === 'opendesign_file_read')!;
    const fileWrite = externalGameTools.find(t => t.name === 'opendesign_file_write')!;
    const present = externalGameTools.find(t => t.name === 'opendesign_present')!;

    validateInput(readTool.inputSchema, { studio: 'design', action: 'list' });
    validateInput(readTool.inputSchema, { studio: 'design', action: 'get', projectId: 'p1' });
    validateInput(writeTool.inputSchema, {
      studio: 'design', action: 'create', title: 'Landing Page', requestId: 'req-1', scenario: 'deck',
    });
    validateInput(fileRead.inputSchema, { studio: 'design', action: 'list', projectId: 'p1' });
    validateInput(fileRead.inputSchema, { studio: 'design', action: 'read', projectId: 'p1', path: 'index.html', versionId: '1' });
    validateInput(fileWrite.inputSchema, {
      studio: 'design', action: 'write', projectId: 'p1', expectedVersionId: '1', requestId: 'w-1',
      files: [{ path: 'index.html', content: '<h1>Hello</h1>' }],
    });
    validateInput(present.inputSchema, { studio: 'design', target: 'share', projectId: 'p1', action: 'status' });
    validateInput(present.inputSchema, { studio: 'design', target: 'share', projectId: 'p1', action: 'publish', versionId: '2' });

    assert.throws(() => validateInput(readTool.inputSchema, { studio: 'motion', action: 'list' }));
    assert.throws(() => validateInput(writeTool.inputSchema, {
      studio: 'game', action: 'create', title: 'Game', requestId: 'req-2', scenario: 'deck',
    }));
  });

  it('supports Design create (idempotent + conflict), list, get, file list/read/write, pinned read, and share status', async () => {
    const fake = makeFakeDesignClient();
    const appOrigin = 'https://open-design-all-in-one.example.test';
    const fakePublication = {
      async status(_auth: AuthContext, projectId: string) {
        return {
          targetKind: 'design' as const,
          targetId: projectId,
          projectId,
          title: 'Test',
          entryPath: 'index.html',
          accountState: 'signed-in' as const,
          accountSignedIn: true,
          active: null,
          publications: [],
          deployments: [],
          freshness: 'unknown' as const,
        };
      },
      async change(_auth: AuthContext, projectId: string, mode: string) {
        return {
          updated: true,
          publication: {
            id: 'pub-1',
            projectId,
            targetKind: 'design' as const,
            status: mode === 'stop' ? 'stopped' as const : 'published' as const,
            versionId: 'fp-abc',
            url: mode === 'stop' ? null : `${appOrigin}/share/design/test-slug`,
            slug: 'test-slug',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        };
      },
    };

    const designHandler = createExternalDesignTool({
      client: fake.client,
      publication: fakePublication as never,
      appOrigin,
    });
    const unified = createExternalGameTool({ appOrigin, design: designHandler });
    const auth = makeAuth();

    // Seed a trashed project to ensure list filters it out.
    fake.projects.set('trashed-proj', {
      id: 'trashed-proj',
      title: 'Deleted Page',
      scenario: 'prototype',
      entry: 'index.html',
      createdAt: 1000,
      updatedAt: 1000,
      trashedAt: 2000,
      headRevision: '1',
      currentVersionId: 'v-trashed',
    });

    // 1. Create design project
    const created = await unified(auth, 'opendesign_project_write', {
      studio: 'design', action: 'create', title: 'Solar Dashboard', scenario: 'deck', requestId: 'create-d-1',
    }, undefined, { clientName: 'codex-cli' });
    assert.equal(created.studio, 'design');
    assert.equal(created.versionId, '1');
    assert.equal(created.scenario, 'deck');
    assert.match(String(created.studioUrl), /\/design\/projects\/.+\?.*utm_campaign=codex.*utm_content=design_studio/);

    const projectId = String(created.projectId);

    // 2. Idempotent create retry with same requestId
    const replayed = await unified(auth, 'opendesign_project_write', {
      studio: 'design', action: 'create', title: 'Solar Dashboard', scenario: 'deck', requestId: 'create-d-1',
    });
    assert.equal(replayed.projectId, projectId);
    assert.equal(replayed.replayed, true);

    // 3. Conflicting create retry with same requestId and different title
    await assert.rejects(
      unified(auth, 'opendesign_project_write', {
        studio: 'design', action: 'create', title: 'Different Title', scenario: 'deck', requestId: 'create-d-1',
      }),
      { code: 'REQUEST_ID_CONFLICT' },
    );

    // 4. List excludes trashed projects
    const listed = await unified(auth, 'opendesign_project_read', { studio: 'design', action: 'list' }) as { projects: Array<{ projectId: string }> };
    assert.deepEqual(listed.projects.map(p => p.projectId), [projectId]);

    // 5. Get project detail
    const detail = await unified(auth, 'opendesign_project_read', { studio: 'design', action: 'get', projectId });
    assert.equal(detail.versionId, '1');
    assert.equal(detail.fileCount, 1);

    // 6. Write files atomically
    const written = await unified(auth, 'opendesign_file_write', {
      studio: 'design', action: 'write', projectId, expectedVersionId: '1', requestId: 'edit-1',
      files: [
        { path: 'index.html', content: '<!doctype html><h1>V2</h1>' },
        { path: 'styles/main.css', content: 'body { color: #111; }' },
      ],
    });
    assert.equal(written.versionId, '2');

    // 7. Idempotent write replay succeeds even after head moved to 2
    const writeReplay = await unified(auth, 'opendesign_file_write', {
      studio: 'design', action: 'write', projectId, expectedVersionId: '1', requestId: 'edit-1',
      files: [
        { path: 'index.html', content: '<!doctype html><h1>V2</h1>' },
        { path: 'styles/main.css', content: 'body { color: #111; }' },
      ],
    });
    assert.equal(writeReplay.versionId, '2');

    // 8. Stale expectedVersionId with new requestId triggers VERSION_CONFLICT
    await assert.rejects(
      unified(auth, 'opendesign_file_write', {
        studio: 'design', action: 'write', projectId, expectedVersionId: '1', requestId: 'edit-stale',
        files: [{ path: 'index.html', content: 'stale' }],
      }),
      { code: 'VERSION_CONFLICT' },
    );

    // 9. Read latest file & pinned v1 file
    const readV2 = await unified(auth, 'opendesign_file_read', {
      studio: 'design', action: 'read', projectId, path: 'styles/main.css',
    });
    assert.equal(readV2.versionId, '2');
    assert.equal(readV2.content, 'body { color: #111; }');

    await assert.rejects(
      unified(auth, 'opendesign_file_read', {
        studio: 'design', action: 'read', projectId, versionId: '1', path: 'styles/main.css',
      }),
      { code: 'NOT_FOUND' },
    );

    // 10. Path traversal rejected
    await assert.rejects(
      unified(auth, 'opendesign_file_read', {
        studio: 'design', action: 'read', projectId, path: '../secret.txt',
      }),
      { code: 'INVALID_PATH' },
    );

    // 11. Share status & version verification on publish
    const shareStatus = await unified(auth, 'opendesign_present', {
      studio: 'design', target: 'share', projectId, action: 'status',
    });
    assert.equal(shareStatus.status, 'unshared');

    await assert.rejects(
      unified.verifyDesignPublishVersion!(auth, projectId, '1'),
      { code: 'VERSION_CONFLICT' },
    );
    await unified.verifyDesignPublishVersion!(auth, projectId, '2');

    const published = await unified(auth, 'opendesign_present', {
      studio: 'design', target: 'share', projectId, action: 'publish', versionId: '2',
    }, 'digest-1', { expectedRevision: 'fp-abc' });
    assert.equal(published.status, 'published');
    assert.equal(published.url, `${appOrigin}/share/design/test-slug`);
  });

  it('protects OAuth consent emails from Cloudflare obfuscation and uses accurate permission copy (OPEND-8206, OPEND-8207)', async () => {
    const app = new Hono();
    app.get('/consent', (c) => {
      applyOAuthConsentSecurityHeaders(c, {
        client: { clientId: 'c1' },
        redirectUri: 'http://127.0.0.1:4000/callback',
        codeChallenge: 'ch',
        scope: 'mcp:tools projects:read',
      });
      return c.html(renderOAuthConsentHtml({
        productName: 'OpenDesign',
        clientName: 'Codex',
        redirectUri: 'http://127.0.0.1:4000/callback',
        workspaceName: 'Personal workspace',
        userDisplayName: 'Elian Yang',
        userEmail: 'elian@example.com',
        scopes: ['mcp:tools', 'projects:read', 'projects:write'],
        formAction: '/oauth/authorize',
        hiddenFields: { consent_token: 'ct-1' },
      }));
    });
    const res = await app.request('http://localhost/consent');
    const html = await res.text();
    assert.equal(res.headers.get('cache-control'), 'no-store, no-transform');
    assert.ok(html.includes('<title>授权 Codex — OpenDesign</title>'));
    assert.ok(html.includes('<h1>授权 Codex 连接 OpenDesign</h1>'));
    assert.ok(!html.includes('OpenGame'));
    assert.ok(html.includes('<!--email_off-->elian@example.com<!--/email_off-->'));
    assert.ok(html.includes('读取我的游戏与设计项目'));
    assert.ok(html.includes('创建和修改我的游戏与设计项目'));
    assert.ok(html.includes('通过 MCP 连接 OpenDesign'));
    assert.ok(html.includes('OpenDesign · Cloud MCP OAuth 2.1'));
    assert.ok(!html.includes('已有项目需单独授权'));
  });

  it('maps nested opendesign-api 409 REVISION_CONFLICT JSON payloads to VERSION_CONFLICT instead of 503', async () => {
    const httpClient = new OpenDesignHttpClient({
      baseUrl: 'http://opendesign.internal',
      serviceToken: 'secret-token',
      fetcher: async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'REVISION_CONFLICT',
              message: 'Project revision changed',
              retryable: false,
              applied: false,
            },
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    await assert.rejects(
      httpClient.commitExternalProjectFiles(
        { workspaceId: '59b6943e-e0b1-4e5c-9158-a8f63d2875f1', userId: '11111111-2222-4333-8444-555555555555' },
        {
          projectId: 'proj-1',
          basis: '1',
          requestKey: 'req-conflict',
          puts: [{ path: 'index.html', contentBase64: Buffer.from('hi').toString('base64') }],
        },
      ),
      { code: 'VERSION_CONFLICT', status: 409, message: 'Project revision changed' },
    );
  });

  it('blocks non-owner publish, viewer/read-only writes, reports exact Design schema errors, and preserves trashed share status (OPEND-8291, OPEND-8292, OPEND-8293)', async () => {
    const auth = makeAuth();
    const { client, projects } = makeFakeDesignClient();
    const readOnlyTeamPid = '77777777-8888-4999-a000-111111111111';
    projects.set(readOnlyTeamPid, {
      id: readOnlyTeamPid,
      title: 'Teammate Shared Deck',
      scenario: 'deck',
      entry: 'index.html',
      createdAt: 1000,
      updatedAt: 1000,
      trashedAt: null,
      headRevision: '1',
      currentVersionId: 'v-team-1',
      writable: false,
    });

    const designTool = createExternalDesignTool({
      client,
      appOrigin: 'https://open-design-all-in-one.example.test',
    });
    await assert.rejects(
      designTool.verifyPublishVersion(auth, readOnlyTeamPid, '1'),
      { code: 'FORBIDDEN', status: 403 },
    );

    // Viewer / read-only workspace members cannot create, write, or publish Design projects.
    const viewerAuth = makeAuth({ role: 'viewer', effectiveWriteAccess: 'read_only' });
    assert.doesNotThrow(() => requireExternalGameAccess(viewerAuth, 'opendesign_project_read', { studio: 'design', action: 'list' }));
    assert.throws(
      () => requireExternalGameAccess(viewerAuth, 'opendesign_project_write', { studio: 'design', action: 'create', title: 'X', requestId: 'r1' }),
      { code: 'FORBIDDEN' },
    );
    assert.throws(
      () => requireExternalGameAccess(viewerAuth, 'opendesign_file_write', { studio: 'design', action: 'write', projectId: readOnlyTeamPid, expectedVersionId: '1', requestId: 'r2', files: [] }),
      { code: 'FORBIDDEN' },
    );
    assert.throws(
      () => requireExternalGameAccess(viewerAuth, 'opendesign_present', { studio: 'design', target: 'share', action: 'publish', projectId: readOnlyTeamPid, versionId: '1' }),
      { code: 'FORBIDDEN' },
    );

    // target="artifact" hint echoes studio="design" when called for Design.
    assert.throws(
      () => requireExternalGameAccess(auth, 'opendesign_present', { studio: 'design', target: 'artifact', projectId: readOnlyTeamPid }),
      (err: unknown) => {
        assert.ok(err instanceof CloudError);
        assert.match(err.message, /studio="design"/);
        return true;
      },
    );

    // Invalid Design scenario fails against the design oneOf branch rather than blaming studio="game".
    const writeSchema = externalGameTools.find(t => t.name === 'opendesign_project_write')!.inputSchema;
    assert.throws(
      () => validateInput(writeSchema, {
        studio: 'design',
        action: 'create',
        title: 'Bad Scenario',
        scenario: 'nonexistent_xyz',
        requestId: 'req-bad-scen',
      }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /scenario/);
        assert.doesNotMatch(err.message, /must be one of \[game\]/);
        return true;
      },
    );

    // Trashed Design project with an active publication remains visible via status() so it can be inspected & stopped (OPEND-8292).
    const rows = new Map<string, GamePublication>();
    const pubStore: GamePublicationStore = {
      async byGame(id, owner) {
        const key = owner ? `${owner.workspaceId}:${owner.ownerId}:${id}` : id;
        return rows.get(key) ?? null;
      },
      async bySlug(slug) {
        return [...rows.values()].find(r => r.slug === slug) ?? null;
      },
      async mutate(id, update, owner) {
        const key = owner ? `${owner.workspaceId}:${owner.ownerId}:${id}` : id;
        const next = await update(rows.get(key) ?? null);
        rows.set(key, next);
        return next;
      },
    };
    const sharedPid = '88888888-9999-4aaa-b000-222222222222';
    let trashed = false;
    const storageStub = {
      async save() {},
      async read() { throw new CloudError('NOT_FOUND', 'none'); },
      async readMeta() { return { entryPath: 'index.html', workType: 'design' as const }; },
    } as unknown as MotionShareStorage;
    const publishSvc = new DesignWebPublishService({
      origin: 'https://preview.example.test',
      store: pubStore,
      storage: storageStub,
      source: async () => {
        if (trashed) throw new CloudError('PROJECT_NOT_FOUND', 'Design project was not found.');
        return {
          title: 'Trashed After Share',
          entryPath: 'index.html',
          workType: 'design',
          files: async () => [{
            path: 'index.html',
            size: 26,
            read: async () => Buffer.from('<!doctype html><h1>Hi</h1>', 'utf8'),
          }],
          resolveAsset: async () => { throw new CloudError('NOT_FOUND', 'none'); },
        };
      },
    });
    const pubRes = await publishSvc.change(auth, sharedPid, 'publish');
    assert.equal(pubRes.publication.status, 'published');
    trashed = true;
    const trashedStatus = await publishSvc.status(auth, sharedPid);
    assert.equal(trashedStatus.active?.status, 'published');
    assert.equal(trashedStatus.active?.url, pubRes.publication.url);
    assert.equal(trashedStatus.freshness, 'unknown');
    // Unshared trashed project still returns PROJECT_NOT_FOUND.
    await assert.rejects(
      publishSvc.status(auth, '99999999-aaaa-4bbb-c000-333333333333'),
      { code: 'PROJECT_NOT_FOUND' },
    );
  });

  it('uses OpenDesign branding consistently across hosted MCP serverInfo, 401 authGuidance, and integration config (OPEND-8294)', async () => {
    const origin = 'https://design.example.test';
    const config = parseConfig({
      APP_PRODUCT: 'opengame',
      AUTH_MODE: 'oidc',
      MODEL_GATEWAY_MODE: 'mock',
      OIDC_ISSUER: 'https://issuer.example.test',
      OIDC_CLIENT_ID: 'opendesign-test',
      OIDC_CLIENT_SECRET: 'opendesign-test-secret',
      APP_PUBLIC_ORIGIN: origin,
      SESSION_SECRET: 'test-session-secret-32-chars-minimum-000',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opendesign_test',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });

    // 1. Hosted MCP initialize serverInfo
    const handler = new McpStreamableHttpHandler({
      config,
      sessionStore: new InMemoryMcpSessionStore(),
      dispatcher: new McpToolDispatcher(config, {}),
    });
    const initRes = await handler.handle(
      new Request(`${origin}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'codex', version: '1.0' } },
        }),
      }),
      makeAuth(),
    );
    assert.equal(initRes.status, 200);
    const initPayload = await initRes.json() as { result: { serverInfo: { name: string; title: string } } };
    assert.equal(initPayload.result.serverInfo.name, 'opendesign');
    assert.equal(initPayload.result.serverInfo.title, 'OpenDesign');

    // 2. Unauthenticated /mcp 401 authGuidance
    const app = new Hono();
    app.use('/mcp', createMcpBearerAuthMiddleware({ config, store: {} as never }));
    app.post('/mcp', (c) => c.json({ ok: true }));
    const unauthRes = await app.request(`${origin}/mcp`, { method: 'POST' });
    assert.equal(unauthRes.status, 401);
    const unauthBody = await unauthRes.json() as {
      authGuidance: {
        cli: { codex: string; claude: string };
        postAuthorizationInstructions: string;
      };
    };
    assert.match(unauthBody.authGuidance.cli.codex, /codex mcp add opendesign --url 'https:\/\/design\.example\.test\/mcp' && codex mcp login opendesign/);
    assert.match(unauthBody.authGuidance.cli.claude, /claude mcp add --transport http --scope user opendesign 'https:\/\/design\.example\.test\/mcp'\n.*claude.*\/mcp.*opendesign/);
    assert.doesNotMatch(unauthBody.authGuidance.cli.claude, /claude mcp login/);
    assert.match(unauthBody.authGuidance.postAuthorizationInstructions, /OpenDesign tools/);
    assert.doesNotMatch(unauthBody.authGuidance.postAuthorizationInstructions, /OpenMotion tools/);

    // 3. Shared integration discovery & manual configs match /install.md
    const info = buildCloudIntegrationInfo({
      product: 'opengame',
      publicOrigin: origin,
      version: '1.0.0',
      authMode: 'oidc',
      tools: [],
    });
    assert.equal(info.name, 'OpenDesign');
    assert.match(manualConnection(info, 'codex', 'en'), /codex mcp add opendesign --url/);
    assert.match(manualConnection(info, 'claude', 'en'), /claude mcp add --transport http --scope user opendesign/);
    assert.equal(integrationConfig(info, 'codex').filename, 'opendesign-codex.toml');
    assert.match(integrationConfig(info, 'codex').text, /\[mcp_servers\.opendesign\]/);
    assert.match(cloudMcpPostAuthorizationInstructions(origin, 'codex', 'zh-CN', 'opengame'), /OpenDesign 工具/);
  });
});

describe('Hosted Design asset imports', () => {
  const name = 'opendesign_file_write';
  const assetId = 'a1234567-2222-4333-8444-555555555555';
  const versionId = 'b1234567-2222-4333-8444-555555555555';
  const input = {
    studio: 'design', action: 'import_asset', assetId, versionId, projectId: 'page',
    requestId: 'import', expectedVersionId: 'ver-1', path: 'images/banner.png',
  };

  it('keeps destructive confirmation and separates optional-action text batches from pinned Design imports', () => {
    const tool = externalGameTools.find(tool => tool.name === name)!;
    assert.equal(tool.annotations.destructiveHint, true);
    assert.equal(tool.annotations.readOnlyHint, false);
    validateInput(tool.inputSchema, input);
    const files = [{ path: 'index.html', content: 'hello' }];
    for (const studio of ['design', 'game']) {
      const text = { studio, projectId: 'page', requestId: 'edit', expectedVersionId: '1', files };
      if (studio === 'design') validateInput(tool.inputSchema, text);
      else assert.throws(() => validateInput(tool.inputSchema, text));
      validateInput(tool.inputSchema, { ...text, action: 'write' });
    }
    for (const extra of [{ files }, { studio: 'game' }, { studio: 'tv' }, { studio: 'motion' },
      { sourcePath: '/local.png' }, { workspaceId: 'other' }, { action: 'write' }, { assetId: 'bad' }]) {
      assert.throws(() => validateInput(tool.inputSchema, { ...input, ...extra }));
    }
    for (const field of ['assetId', 'versionId', 'requestId', 'expectedVersionId', 'projectId', 'action']) {
      const args = Object.fromEntries(Object.entries(input).filter(([key]) => key !== field));
      assert.throws(() => validateInput(tool.inputSchema, args));
    }
  });

  it('publishes the same pinned import and text write constraints to MCP clients', () => {
    const schema = externalGameTools.find(tool => tool.name === name)!.inputSchema;
    const validator = new AjvJsonSchemaValidator();
    const original = validator.getValidator(JSON.parse(JSON.stringify(schema)));
    const published = validator.getValidator(JSON.parse(JSON.stringify(hostedDiscoverySchema(schema))));
    const text = { studio: 'design', expectedVersionId: '1', projectId: 'p', requestId: 'edit',
      files: [{ path: 'index.html', content: 'body' }] };
    for (const valid of [input, text, { ...text, studio: 'game', action: 'write' }]) {
      assert.ok(original(valid).valid && published(valid).valid);
      for (const invalid of [{ ...valid, requestId: ' ' }, { ...valid, extra: true }, { ...valid, studio: 'tv' },
        { ...valid, files: [] }, { ...valid, assetId: 'bad' }, { ...valid, expectedVersionId: '' }]) {
        assert.equal(original(invalid).valid, false);
        assert.equal(published(invalid).valid, false);
      }
    }
  });

  async function setupImport() {
    const { client, projects, revisions } = makeFakeDesignClient();
    const auth = makeAuth();
    await client.createExternalProject(auth, {
      project: { id: 'page', title: 'Page', entry: 'index.html', scenario: 'prototype', createdAt: 1, updatedAt: 1 },
      files: [{ path: 'existing.txt', contentBase64: Buffer.from('old').toString('base64') }],
    });
    const source = { reads: 0, removed: false, mimeType: 'image/png' };
    const design = createExternalDesignTool({ client, appOrigin: 'https://design.example.test', assets: {
      async getAsset() { throw new Error('Unexpected metadata fallback'); },
      async readAssetVersionBytes() {
        source.reads++;
        if (source.removed) throw new CloudError('ASSET_NOT_FOUND', 'Removed', { applied: false });
        return { assetId, versionId, filename: 'Banner.png', mimeType: source.mimeType,
          bytes: Buffer.from('89504e470d0a1a0a', 'hex'), sizeBytes: 8, sha256: 'hash' };
      },
    } });
    const write = (args: Record<string, unknown>) => design.call(auth, name, args);
    return { client, projects, revisions, auth, source, write };
  }

  it('accepts an unregistered numeric Pilot revision and looks up only the shared project key', async () => {
    const { client, projects, write, revisions } = await setupImport();
    const get = client.getExternalProjectDetail;
    projects.get('page')!.headRevision = '2';
    revisions.get('page')!.set('2', new Map([['pilot.txt', Buffer.from('Pilot')]]));
    client.getExternalProjectDetail = async (owner, id, keys) => {
      assert.deepEqual(keys, ['od-mcp:' + requestDigest(['page', 'import'])]);
      const detail = await get(owner, id, keys);
      return { ...detail, project: { ...detail.project!, headRevision: '1' } };
    };
    const saved = await write({ ...input, expectedVersionId: '2' });
    assert.equal(saved.versionId, '3');
    assert.equal(revisions.get('page')!.get('3')!.get('pilot.txt')!.toString(), 'Pilot');
  });

  it('preserves a retryable busy receipt through Design HTTP and the hosted tool', async () => {
    const client = new OpenDesignHttpClient({
      baseUrl: 'https://design.example', serviceToken: 'fixture',
      fetcher: async () => Response.json({ error: {
        code: 'SERVICE_UNAVAILABLE', message: 'Project busy', applied: 'unknown', retryable: true,
      } }, { status: 503 }),
    });
    const tool = createExternalDesignTool({ client, appOrigin: 'https://app.example' });
    await assert.rejects(tool.call(makeAuth(), name, input), {
      code: 'SERVICE_UNAVAILABLE', status: 503, applied: 'unknown', retryable: true, message: /same request_id/i,
    });
  });

  it('reports a busy receipt lookup as unknown before reading the source again', async () => {
    const { client, source, write } = await setupImport();
    client.getExternalProjectDetail = async () => {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Project busy', { status: 503 });
    };
    await assert.rejects(write(input), { applied: 'unknown', message: /live project files.*same request_id/i });
    assert.equal(source.reads, 0);
  });

  for (const fault of ['removed source', 'registered snapshot']) {
    it('keeps the outcome unknown after SQL rollback and ' + fault, async () => {
      const { client, source, write } = await setupImport();
      const commit = client.commitExternalProjectFiles;
      const get = client.getExternalProjectDetail;
      client.commitExternalProjectFiles = async (...args) => {
        await commit(...args);
        throw new CloudError('SERVICE_UNAVAILABLE', 'Receipt insert failed', { status: 503 });
      };
      await assert.rejects(write(input), { applied: 'unknown' });
      client.commitExternalProjectFiles = async () => { throw Object.assign(new Error('Stale'), { status: 409 }); };
      client.getExternalProjectDetail = async (...args) => {
        const detail = await get(...args);
        for (const key of Object.keys(detail.commitReceipts!)) detail.commitReceipts![key] = null;
        if (fault === 'removed source') {
          detail.project = { ...detail.project!, headRevision: '1' };
          detail.versions.pop();
          source.removed = true;
        }
        return detail;
      };
      await assert.rejects(write(input), { applied: 'unknown', message: /live project files/i });
    });
  }

  it('limits a missing asset error to this attempt while an earlier Shelf write can still land', async () => {
    const { client, source, write } = await setupImport();
    const commit = client.commitExternalProjectFiles;
    let finish!: () => ReturnType<typeof commit>;
    client.commitExternalProjectFiles = async (...args) => {
      finish = () => commit(...args);
      throw new CloudError('SERVICE_UNAVAILABLE', 'Timed out', { status: 503 });
    };
    await assert.rejects(write(input), { applied: 'unknown' });
    source.removed = true;
    await assert.rejects(write(input), {
      code: 'ASSET_NOT_FOUND', message: /this attempt.*same request_id.*live project files/i,
    });
    await finish();
    assert.equal((await write(input)).versionId, '2');
  });

  it('keeps a missing source definitive when the live revision never advanced', async () => {
    const { source, write } = await setupImport();
    source.removed = true;
    await assert.rejects(write(input), { code: 'ASSET_NOT_FOUND', applied: false });
  });

  it('treats an import saved by a legacy API without a digest as uncertain on retry', async () => {
    const { client, write, source } = await setupImport();
    const commit = client.commitExternalProjectFiles;
    client.commitExternalProjectFiles = (owner, request) => commit(owner, {
      projectId: request.projectId, basis: request.basis, requestKey: request.requestKey, puts: request.puts,
    });
    await assert.rejects(write(input), { applied: 'unknown' });
    await assert.rejects(write(input), { applied: 'unknown' });
    assert.equal(source.reads, 1);
  });

  it('reports a definite stale write when the next revision contains different bytes', async () => {
    const { client, auth, write } = await setupImport();
    await client.commitExternalProjectFiles(auth, {
      projectId: 'page', basis: '1', requestKey: 'other', puts: [{ path: input.path, contentBase64: 'QQ==' }],
    });
    await assert.rejects(write(input), { code: 'VERSION_CONFLICT', applied: false });
  });

  it('preserves a successful creation without logging a failed creation receipt', async t => {
    const { client, auth } = await setupImport();
    client.writeExternalReceipt = async () => { throw new Error('Unavailable'); };
    const warn = t.mock.method(console, 'warn', () => {});
    const tool = createExternalDesignTool({ client, appOrigin: 'https://design.example.test' });
    const created = await tool.call(auth, 'opendesign_project_write', {
      studio: 'design', action: 'create', title: 'Test', requestId: 'create',
    });
    assert.equal(created.versionId, '1');
    assert.equal(warn.mock.callCount(), 0);
  });

  it('replays a lost import response after source removal only while the project remains writable', async () => {
    const { client, projects, revisions, source, write } = await setupImport();
    const commit = client.commitExternalProjectFiles;
    client.commitExternalProjectFiles = async (...args) => {
      await commit(...args);
      throw new CloudError('SERVICE_UNAVAILABLE', 'Lost response', { status: 503 });
    };
    const request = { ...input, path: undefined };
    await assert.rejects(write(request), { applied: 'unknown' });
    source.removed = true;
    const project = projects.get('page')!;
    projects.set('page', { ...project, writable: false });
    await assert.rejects(write(request), { code: 'FORBIDDEN' });
    projects.set('page', project);
    const replay = await write(request);
    assert.equal(replay.path, 'assets/banner-b1234567.png');
    assert.equal(replay.versionId, '2');
    await assert.rejects(write(input), { code: 'REQUEST_ID_CONFLICT' });
    assert.equal(source.reads, 1);
    assert.equal(revisions.get('page')!.size, 2);
  });

  it('reports an unknown outcome if the Design service cannot confirm a commit', async () => {
    const { client, write, source } = await setupImport();
    await write(input);
    const detail = client.getExternalProjectDetail;
    client.getExternalProjectDetail = (owner, projectId) => detail(owner, projectId);
    source.removed = true;
    await assert.rejects(write(input), { code: 'SERVICE_UNAVAILABLE', applied: 'unknown' });
    assert.equal(source.reads, 1);
  });

  it('reports an internal import 413 as an asset error', async () => {
    const { client, write } = await setupImport();
    client.commitExternalProjectFiles = async () => { throw Object.assign(new Error('Too large'), { status: 413 }); };
    await assert.rejects(write(input), { code: 'ASSET_TOO_LARGE', status: 413, message: /16 MiB/ });
  });

  it('checks pre-upgrade text commits before binding changed arguments to an old requestId', async () => {
    const { client, auth, revisions, write } = await setupImport();
    const request = { studio: 'design', projectId: 'page', requestId: 'edit1', expectedVersionId: '1',
      files: [{ path: 'index.html', content: 'first' }] };
    await client.commitExternalProjectFiles(auth, {
      projectId: 'page', basis: '1', requestKey: 'od-mcp:' + requestDigest(['page', 'edit1']),
      puts: [{ path: 'index.html', contentBase64: Buffer.from('first').toString('base64') }],
      summary: 'External MCP write (1 file)',
    });
    for (const change of [
      { files: [{ path: 'index.html', content: 'other' }] },
      { files: [{ path: 'existing.txt', content: 'old' }] },
      { expectedVersionId: '2' },
      { ...input, requestId: 'edit1' },
    ]) {
      await assert.rejects(write({ ...request, ...change }), { code: 'REQUEST_ID_CONFLICT' });
    }
    assert.equal((await write(request)).versionId, '2');
    assert.equal(revisions.get('page')!.size, 2);
  });

  it('rejects a mismatched asset MIME type and extension before committing', async () => {
    const { source, write, revisions } = await setupImport();
    source.mimeType = 'image/jpeg';
    await assert.rejects(write(input), { code: 'INVALID_ARGUMENT', message: /MIME.*extension/i });
    assert.equal(revisions.get('page')!.size, 1);
  });

  it('checks both scopes, the workspace role, project access and safe paths before committing', async () => {
    const { client, projects, revisions } = makeFakeDesignClient();
    const auth = makeAuth();
    const appOrigin = 'https://design.example.test';
    await client.createExternalProject(auth, {
      project: { id: 'page', title: 'Page', entry: 'index.html', scenario: 'prototype', createdAt: 1, updatedAt: 1 },
      files: [],
    });
    const design = createExternalDesignTool({ client, appOrigin, assets: {
      async getAsset() { throw new Error('Unexpected metadata fallback'); },
      async readAssetVersionBytes(actor, ref, limits) {
        assert.equal(actor.workspaceId, auth.workspaceId);
        assert.equal(limits?.maxBytes, 16 * 1024 * 1024);
        return { assetId: ref.assetId, versionId: ref.versionId!, filename: 'banner.png',
          mimeType: 'image/png', bytes: Buffer.from('89504e470d0a1a0a', 'hex'), sizeBytes: 8, sha256: 'hash' };
      },
    } });
    const call = createExternalGameTool({ appOrigin, design });
    for (const scopes of [['projects:write'], ['assets:read']] as const) {
      await assert.rejects(call(makeAuth({ scopes: [...scopes] }), name, input), { code: 'INSUFFICIENT_SCOPE', status: 403 });
    }
    for (const actor of [makeAuth({ role: 'viewer' }), makeAuth({ effectiveWriteAccess: 'read_only' })]) {
      await assert.rejects(call(actor, name, input), { code: 'FORBIDDEN', status: 403 });
    }
    await assert.rejects(call(auth, name, { ...input, projectId: 'foreign' }), { code: 'PROJECT_NOT_FOUND' });
    await assert.rejects(call(auth, name, { ...input, expectedVersionId: 'unknown' }), { code: 'NOT_FOUND' });
    const project = projects.get('page')!;
    projects.set('page', { ...project, writable: false });
    await assert.rejects(call(auth, name, input), { code: 'FORBIDDEN' });
    projects.set('page', project);
    for (const path of ['../banner.png', '/banner.png', 'a\\b.png', '.git/x.png', 'a/node_modules/x.png',
      'dist/x.png', 'index.html', 'banner.svg', 'a?b.png', 'a#b.png', 'x'.repeat(240) + '.png']) {
      await assert.rejects(call(auth, name, { ...input, path }), { code: 'INVALID_PATH' });
    }
    assert.equal(revisions.get('page')!.size, 1);
    const saved = await call(auth, name, input);
    assert.equal(saved.path, input.path);
    assert.equal(saved.versionId, '2');
    for (const change of [{ expectedVersionId: '2' }, { assetId: versionId }, { versionId: assetId },
      { action: 'write', files: [{ path: 'index.html', content: 'changed' }] }]) {
      await assert.rejects(call(auth, name, { ...input, ...change }), { code: 'REQUEST_ID_CONFLICT' });
    }
    assert.equal(revisions.get('page')!.size, 2);
  });
});

describe('Design write receipts during rolling upgrades', () => {
  const auth = makeAuth();
  const name = 'opendesign_file_write';
  const input = { studio: 'design', action: 'write', projectId: 'page', requestId: 'edit', expectedVersionId: '1',
    files: [{ path: 'index.html', content: 'A' }] };
  const changed = { ...input, files: [{ path: 'index.html', content: 'B' }] };

  async function fixture() {
    const { client, revisions } = makeFakeDesignClient();
    for (const id of ['page', 'other']) {
      await client.createExternalProject(auth, {
        project: { id, title: 'Page', entry: 'index.html', scenario: 'prototype', createdAt: 1, updatedAt: 1 },
        files: [],
      });
    }
    const commit = client.commitExternalProjectFiles;
    const legacy = (summary = 'External MCP write (1 file)') => commit(auth, {
      projectId: 'page', requestKey: 'od-mcp:' + requestDigest(['page', 'edit']), basis: '1', summary,
      puts: [{ path: 'index.html', contentBase64: Buffer.from('A').toString('base64') }],
    });
    const tool = createExternalDesignTool({ client, appOrigin: 'https://app.example' });
    return { client, revisions, legacy, write: (args = input) => tool.call(auth, name, args) };
  }

  it('verifies the winning legacy commit on the first response and every retry', async () => {
    const { client, legacy, write, revisions } = await fixture();
    const commit = client.commitExternalProjectFiles;
    client.commitExternalProjectFiles = async (...args) => {
      await legacy();
      return commit(...args);
    };
    await assert.rejects(write(changed), { code: 'REQUEST_ID_CONFLICT' });
    await assert.rejects(write(changed), { code: 'REQUEST_ID_CONFLICT' });
    assert.equal((await write()).versionId, '2');
    assert.equal(revisions.get('page')!.get('2')!.get('index.html')!.toString(), 'A');
  });

  it('does not reserve a failed request across rollback', async () => {
    const { legacy, write } = await fixture();
    const stale = { ...changed, expectedVersionId: '0' };
    await assert.rejects(write(stale), { code: 'VERSION_CONFLICT' });
    await legacy();
    await assert.rejects(write(stale), { applied: 'unknown' });
    assert.equal((await write()).versionId, '2');
  });

  it('keeps legacy request IDs project-local', async () => {
    const { legacy, write } = await fixture();
    await legacy();
    await write({ ...changed, projectId: 'other' });
    assert.equal((await write()).versionId, '2');
  });

  it('ignores the editable summary on a legacy version', async () => {
    const { legacy, write } = await fixture();
    await legacy('Renamed by Studio');
    assert.equal((await write()).versionId, '2');
  });

  it('requires a complete receipt before comparing inputs, even after the version was saved', async () => {
    const { client, write } = await fixture();
    await write();
    const get = client.getExternalProjectDetail;
    client.getExternalProjectDetail = async (...args) => {
      const detail = await get(...args);
      const receipt = Object.values(detail.commitReceipts!).find(Boolean)!;
      Reflect.deleteProperty(receipt, 'inputHash');
      return detail;
    };
    await assert.rejects(write(), { applied: 'unknown' });
    await assert.rejects(write(changed), { applied: 'unknown' });
  });

  it('distinguishes an explicit null project from missing response fields', async () => {
    const { write } = await fixture();
    await assert.rejects(write({ ...input, projectId: 'missing' }), { code: 'PROJECT_NOT_FOUND', applied: false });
  });

  for (const [route, field] of [['get', 'truncate'], ['get', 'project'], ['get', 'versions'], ['get', 'commitReceipts'],
    ['commit', 'truncate'], ['commit', 'revision'], ['commit', 'versionId'], ['commit', 'files'], ['commit', 'inputHash']]) {
    it('reports an unknown outcome on HTTP 200 with damaged ' + route + ' response (' + field + ')', async () => {
      const { client } = await fixture();
      const http = new OpenDesignHttpClient({
        baseUrl: 'https://design.example', serviceToken: 'fixture',
        fetcher: async (url, init) => {
          const payload = JSON.parse(String(init!.body));
          const response = String(url).endsWith('projects/get')
            ? await client.getExternalProjectDetail(auth, payload.projectId, payload.commitRequestKeys)
            : await client.commitExternalProjectFiles(auth, payload);
          if (String(url).endsWith('projects/' + route)) {
            if (field === 'truncate') return new Response('{');
            Reflect.deleteProperty(response, field);
          }
          return Response.json(response);
        },
      });
      const tool = createExternalDesignTool({ client: http, appOrigin: 'https://app.example' });
      await assert.rejects(tool.call(auth, name, input), { code: 'SERVICE_UNAVAILABLE', applied: 'unknown' });
    });
  }
});
