import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import type {
  InternalDesignCommitResponse,
  InternalDesignCreateResponse,
  InternalDesignGetResponse,
  InternalDesignProjectDto,
  InternalDesignReadFileResponse,
  InternalDesignSnapshotResponse,
} from '../../packages/opendesign-contracts/src/index.ts';
import { externalGameTools } from '../../shared/external-game-mcp.ts';
import {
  buildCloudIntegrationInfo,
  cloudMcpPostAuthorizationInstructions,
  integrationConfig,
  manualConnection,
} from '../../shared/integration.ts';
import { validateInput } from '../../shared/phase1-tools.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { DesignReceipt } from '../../src/contracts/design-store.ts';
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
  type ExternalDesignClientPort,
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

function makeFakeDesignClient() {
  const projects = new Map<string, InternalDesignProjectDto>();
  const revisions = new Map<string, Map<string, Map<string, Buffer>>>();
  const versions = new Map<string, Array<{ id: string; revision: string; files: Array<{ path: string; sha256: string; size: number }> }>>();
  const commitKeys = new Map<string, { revision: string; files: Array<{ path: string; size: number }> }>();
  const receipts = new Map<string, DesignReceipt>();

  const client: ExternalDesignClientPort = {
    async listExternalProjects() {
      return [...projects.values()];
    },
    async getExternalProjectDetail(_owner, projectId): Promise<InternalDesignGetResponse> {
      const project = projects.get(projectId) ?? null;
      if (!project) {
        return { project: null, currentVersionId: null, versions: [], comments: [] };
      }
      const verList = versions.get(projectId) ?? [];
      return {
        project,
        currentVersionId: project.currentVersionId ?? null,
        versions: verList.map((v, idx) => ({
          id: v.id,
          number: idx + 1,
          label: `v${idx + 1}`,
          source: 'agent',
          createdAt: project.createdAt,
          summary: null,
          prompt: null,
          restoredFrom: null,
          entry: project.entry,
          revision: v.revision,
          files: v.files,
        })),
        comments: [],
      };
    },
    async createExternalProject(_owner, input): Promise<InternalDesignCreateResponse> {
      const existing = projects.get(input.project.id);
      if (existing) {
        return {
          project: existing,
          revision: String(existing.headRevision ?? '1'),
          versionId: existing.currentVersionId ?? 'ver-1',
        };
      }
      const fileMap = new Map<string, Buffer>();
      const manifest: Array<{ path: string; sha256: string; size: number }> = [];
      for (const f of input.files) {
        const buf = Buffer.from(f.contentBase64, 'base64');
        fileMap.set(f.path, buf);
        manifest.push({ path: f.path, sha256: 'sha-' + f.path, size: buf.byteLength });
      }
      const stored: InternalDesignProjectDto = {
        ...input.project,
        headRevision: '1',
        currentVersionId: 'ver-1',
        writable: true,
      };
      projects.set(stored.id, stored);
      revisions.set(stored.id, new Map([['1', fileMap]]));
      versions.set(stored.id, [{ id: 'ver-1', revision: '1', files: manifest }]);
      return { project: stored, revision: '1', versionId: 'ver-1' };
    },
    async snapshotExternalProjectFiles(_owner, projectId): Promise<InternalDesignSnapshotResponse> {
      const project = projects.get(projectId);
      if (!project) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found', { status: 404 });
      const rev = String(project.headRevision ?? '1');
      const files = revisions.get(projectId)?.get(rev) ?? new Map<string, Buffer>();
      return {
        revision: rev,
        files: [...files.entries()].map(([p, buf]) => ({ path: p, sha256: 'sha-' + p, size: buf.byteLength, mime: 'text/plain' })),
      };
    },
    async readExternalProjectFile(_owner, projectId, filePath, revision): Promise<InternalDesignReadFileResponse> {
      const project = projects.get(projectId);
      if (!project) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found', { status: 404 });
      const rev = revision ?? String(project.headRevision ?? '1');
      const buf = revisions.get(projectId)?.get(rev)?.get(filePath);
      if (!buf) return { found: false };
      return { found: true, contentBase64: buf.toString('base64'), contentType: 'text/plain' };
    },
    async commitExternalProjectFiles(_owner, input): Promise<InternalDesignCommitResponse> {
      const project = projects.get(input.projectId);
      if (!project) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found', { status: 404 });
      const replay = commitKeys.get(`${input.projectId}:${input.requestKey}`);
      if (replay) {
        return {
          revision: replay.revision,
          files: replay.files.map(f => ({ path: f.path, sha256: 'sha-' + f.path, size: f.size, mime: 'text/plain' })),
          versionId: `ver-${replay.revision}`,
        };
      }
      const head = String(project.headRevision ?? '1');
      if (input.basis !== head) {
        const err = new Error('Project revision changed') as Error & { code: string; status: number };
        err.code = 'VERSION_CONFLICT';
        err.status = 409;
        throw err;
      }
      const nextRev = String(Number(head) + 1);
      const prevMap = revisions.get(input.projectId)?.get(head) ?? new Map<string, Buffer>();
      const nextMap = new Map(prevMap);
      for (const put of input.puts) {
        nextMap.set(put.path, Buffer.from(put.contentBase64, 'base64'));
      }
      revisions.get(input.projectId)!.set(nextRev, nextMap);
      const manifest = [...nextMap.entries()].map(([p, buf]) => ({ path: p, sha256: 'sha-' + p, size: buf.byteLength, mime: 'text/plain' }));
      versions.get(input.projectId)!.push({ id: `ver-${nextRev}`, revision: nextRev, files: manifest.map(({ path, sha256, size }) => ({ path, sha256, size })) });
      projects.set(input.projectId, {
        ...project,
        headRevision: nextRev,
        currentVersionId: `ver-${nextRev}`,
        updatedAt: Date.now(),
      });
      commitKeys.set(`${input.projectId}:${input.requestKey}`, {
        revision: nextRev,
        files: manifest.map(f => ({ path: f.path, size: f.size })),
      });
      return { revision: nextRev, files: manifest, versionId: `ver-${nextRev}` };
    },
    async readExternalReceipt(_owner, key) {
      return receipts.get(key) ?? null;
    },
    async writeExternalReceipt(_owner, key, receipt) {
      receipts.set(key, receipt);
    },
  };

  return { client, projects, revisions };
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
      (err: unknown) => err instanceof CloudError && err.message.includes('studio="design"'),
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
      (err: unknown) => err instanceof Error && err.message.includes('scenario') && !err.message.includes('must be one of [game]'),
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
    assert.match(unauthBody.authGuidance.cli.claude, /claude mcp add --transport http --scope user opendesign 'https:\/\/design\.example\.test\/mcp' && claude mcp login opendesign/);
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
