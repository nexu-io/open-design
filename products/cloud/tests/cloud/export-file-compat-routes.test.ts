import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { createPat, InMemoryAuthCache, InMemoryAuthStore } from '../../src/auth/index.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { createApiApp } from '../../src/entrypoints/api.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { createExportRoutes } from '../../src/routes/exports.ts';
import { type ExportFileMetadata, ExportService } from '../../src/services/export-service.ts';

const WORKSPACE_A = '11111111-1111-4111-8111-111111111111';
const WORKSPACE_B = '22222222-2222-4222-8222-222222222222';
const PROJECT_A = '33333333-3333-4333-8333-333333333333';
const JOB_ID = '4fe19daa-cf65-47dd-8e2c-d7ea724b720d';

const AUTH_A: AuthContext = {
  userId: 'user-a',
  workspaceId: WORKSPACE_A,
  role: 'owner',
  authMode: 'oidc',
  authMethod: 'session_cookie',
  scopes: ['projects:read', 'projects:write', 'exports:write'],
};

const AUTH_B: AuthContext = {
  userId: 'user-b',
  workspaceId: WORKSPACE_B,
  role: 'owner',
  authMode: 'oidc',
  authMethod: 'session_cookie',
  scopes: ['projects:read', 'projects:write', 'exports:write'],
};

const AUTH_NO_SCOPE: AuthContext = {
  userId: 'user-no-scope',
  workspaceId: WORKSPACE_A,
  role: 'viewer',
  authMode: 'oidc',
  authMethod: 'pat',
  scopes: ['assets:read'],
};

type PresignOptions = NonNullable<Parameters<ExportService['presignExportFile']>[2]>;

function makeFakeExportHandlers() {
  const presignCalls: Array<{ workspaceId: string; jobId: string; options: PresignOptions }> = [];
  const headCalls: Array<{ workspaceId: string; jobId: string }> = [];

  const metadata: ExportFileMetadata = {
    jobId: JOB_ID,
    projectId: PROJECT_A,
    filename: 'export.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 3_867_027,
    sha256: 'abc123',
    etag: '"sha256:abc123"',
    s3Key: `workspaces/${WORKSPACE_A}/exports/${JOB_ID}/export.mp4`,
  };

  const getExportFileMetadata: ExportService['getExportFileMetadata'] = async (
    auth: AuthContext,
    jobId: string,
  ): Promise<ExportFileMetadata> => {
    headCalls.push({ workspaceId: auth.workspaceId, jobId });
    if (auth.workspaceId !== WORKSPACE_A || jobId !== JOB_ID) {
      throw new CloudError('EXPORT_NOT_FOUND', 'Export job not found', { status: 404 });
    }
    return metadata;
  };

  const presignExportFile: ExportService['presignExportFile'] = async (
    auth: AuthContext,
    jobId: string,
    options: PresignOptions = {},
  ) => {
    presignCalls.push({ workspaceId: auth.workspaceId, jobId, options });
    if (auth.workspaceId !== WORKSPACE_A || jobId !== JOB_ID) {
      throw new CloudError('EXPORT_NOT_FOUND', 'Export job not found', { status: 404 });
    }
    const mode = options.disposition === 'attachment' ? 'attachment' : 'inline';
    return {
      url: `https://s3.example.test/${jobId}/export.mp4?disposition=${mode}`,
      metadata,
      expiresInSec: options.expiresInSec ?? 60,
    };
  };

  const service = new ExportService({
    db: {} as never,
    queues: {} as never,
    eventBus: {} as never,
    storage: {
      headObject: async () => ({ contentLength: metadata.sizeBytes }),
      getObjectStreamIfExists: async () => ({ stream: Readable.from([Buffer.from('video')]), contentLength: 5 }),
    } as never,
  });
  service.getExportFileMetadata = getExportFileMetadata;
  service.presignExportFile = presignExportFile;

  return { service, getExportFileMetadata, presignExportFile, presignCalls, headCalls, metadata };
}

function makeConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
    PREVIEW_PUBLIC_ORIGIN: 'https://preview.open-design.ai',
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'https://auth.example.test',
    OIDC_CLIENT_ID: 'client-id',
    OIDC_CLIENT_SECRET: 'client-secret',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
    ...overrides,
  });
}

describe('Cloud export /file compatibility routes (OPEND-6838)', () => {
  it('routes /exports/:jobId/file and /render/:jobId/file to inline view by default and attachment when ?download is truthy', async () => {
    const { service, presignCalls, headCalls } = makeFakeExportHandlers();
    let currentAuth: AuthContext | undefined = AUTH_A;
    const app = createExportRoutes({
      exportService: service,
      getAuth: () => currentAuth,
    });

    // Default GET /exports/:jobId/file -> inline 302
    const inlineRes = await app.request(`http://localhost/exports/${JOB_ID}/file`);
    assert.equal(inlineRes.status, 302);
    assert.equal(inlineRes.headers.get('location'), `https://s3.example.test/${JOB_ID}/export.mp4?disposition=inline`);
    assert.equal(presignCalls.at(-1)?.options.disposition, 'inline');

    // GET /exports/:jobId/file?frame=1&retry=2 -> inline + bypassCacheWindow + no-store
    const frameRetryRes = await app.request(`http://localhost/exports/${JOB_ID}/file?frame=1&retry=2`);
    assert.equal(frameRetryRes.status, 302);
    assert.equal(frameRetryRes.headers.get('cache-control'), 'no-store');
    assert.equal(presignCalls.at(-1)?.options.frame, true);
    assert.equal(presignCalls.at(-1)?.options.bypassCacheWindow, true);

    // GET /exports/:jobId/file?download=0 / false -> inline
    for (const falsy of ['0', 'false']) {
      const res = await app.request(`http://localhost/exports/${JOB_ID}/file?download=${falsy}`);
      assert.equal(res.status, 302);
      assert.equal(presignCalls.at(-1)?.options.disposition, 'inline');
    }

    // GET /exports/:jobId/file?download=1 / true -> attachment 302
    for (const truthy of ['1', 'true']) {
      const res = await app.request(`http://localhost/exports/${JOB_ID}/file?download=${truthy}`);
      assert.equal(res.status, 302);
      assert.equal(res.headers.get('location'), `https://s3.example.test/${JOB_ID}/export.mp4?disposition=attachment`);
      assert.equal(presignCalls.at(-1)?.options.disposition, 'attachment');
    }

    // GET /render/:jobId/file -> inline 302
    const renderFileRes = await app.request(`http://localhost/render/${JOB_ID}/file`);
    assert.equal(renderFileRes.status, 302);
    assert.equal(presignCalls.at(-1)?.options.disposition, 'inline');

    // HEAD /exports/:jobId/file & ?download=1 -> 200 PG metadata, never 302
    const beforePresignCount = presignCalls.length;
    for (const query of ['', '?download=1']) {
      const headRes = await app.request(`http://localhost/exports/${JOB_ID}/file${query}`, { method: 'HEAD' });
      assert.equal(headRes.status, 200);
      assert.equal(headRes.headers.get('content-type'), 'video/mp4');
      assert.equal(headRes.headers.get('content-length'), '3867027');
      assert.equal(headRes.headers.get('etag'), '"sha256:abc123"');
    }
    assert.equal(presignCalls.length, beforePresignCount, 'HEAD must never presign or redirect to S3');
    assert.equal(headCalls.length, 2);

    // GET /exports/:jobId/file?download=1 / true with delivery=stream -> same-origin attachment
    for (const truthy of ['1', 'true']) {
      const res = await app.request(`http://localhost/exports/${JOB_ID}/file?download=${truthy}&delivery=stream`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-disposition')!, /^attachment;/);
      assert.equal(await res.text(), 'video');
    }

    // exportsOnly: true skips /render/* aliases so /api compatibility mount never shadows Diskless Studio routes
    const exportsOnlyApp = createExportRoutes({
      exportService: service,
      getAuth: () => AUTH_A,
      exportsOnly: true,
    });
    assert.equal((await exportsOnlyApp.request(`http://localhost/exports/${JOB_ID}/file`)).status, 302);
    assert.equal((await exportsOnlyApp.request(`http://localhost/render/${JOB_ID}/file`)).status, 404);

    // Scope enforcement: missing projects:read -> 403
    currentAuth = AUTH_NO_SCOPE;
    const forbiddenRes = await app.request(`http://localhost/exports/${JOB_ID}/file`);
    assert.equal(forbiddenRes.status, 403);
  });

  it('mounts /api/exports/* and /motion-api/exports/* with auth and tenant isolation', async (t) => {
    const authStore = new InMemoryAuthStore();
    const authCache = new InMemoryAuthCache();
    authStore.seedWorkspace({ workspaceId: WORKSPACE_A, userId: 'user-a', role: 'owner' });
    authStore.seedWorkspace({ workspaceId: WORKSPACE_B, userId: 'user-b', role: 'owner' });
    const patA = await createPat(authStore, AUTH_A, { name: 'owner-a' });
    const patB = await createPat(authStore, AUTH_B, { name: 'owner-b' });

    const { getExportFileMetadata, presignExportFile } = makeFakeExportHandlers();
    const storage = {
      getObjectStreamIfExists: async () => ({ stream: Readable.from([Buffer.from('video')]), contentLength: 5 }),
    };
    const { app, services } = createApiApp({
      config: makeConfig({ PAT_AUTH_ENABLED: 'true' }),
      logger: createLogger({ level: 'error' }),
      db: {} as never,
      storage: storage as never,
      queues: {} as never,
      eventBus: {} as never,
      authStore,
      authCache,
      disableWelcomeBootstrap: true,
    });
    t.mock.method(services.exports, 'getExportFileMetadata', getExportFileMetadata);
    t.mock.method(services.exports, 'presignExportFile', presignExportFile);

    // Unauthenticated requests -> 401 on both /api/exports/* and /motion-api/exports/*
    for (const route of [
      `/api/exports/${JOB_ID}/file`,
      `/motion-api/exports/${JOB_ID}/file`,
      `/motion-api/exports/${JOB_ID}/view`,
      `/motion-api/exports/${JOB_ID}/download`,
    ]) {
      const unauth = await app.request(route);
      assert.equal(unauth.status, 401, `Expected 401 for unauthenticated ${route}`);
    }

    const ownerHeaders = { Authorization: `Bearer ${patA.token}` };
    const otherTenantHeaders = { Authorization: `Bearer ${patB.token}` };

    // Legacy persisted card path /api/exports/:jobId/file works for playback, download, and HEAD
    const legacyPlay = await app.request(`/api/exports/${JOB_ID}/file`, { headers: ownerHeaders });
    assert.equal(legacyPlay.status, 302);
    assert.equal(legacyPlay.headers.get('location'), `https://s3.example.test/${JOB_ID}/export.mp4?disposition=inline`);

    const legacyDownload = await app.request(`/api/exports/${JOB_ID}/file?download=1`, { headers: ownerHeaders });
    assert.equal(legacyDownload.status, 302);
    assert.equal(legacyDownload.headers.get('location'), `https://s3.example.test/${JOB_ID}/export.mp4?disposition=attachment`);

    const streamLegacyDownload = await app.request(`/api/exports/${JOB_ID}/file?download=1&delivery=stream`, { headers: ownerHeaders });
    assert.equal(streamLegacyDownload.status, 200);
    assert.equal(streamLegacyDownload.headers.get('location'), null);
    assert.equal(await streamLegacyDownload.text(), 'video');

    const legacyHead = await app.request(`/api/exports/${JOB_ID}/file`, { method: 'HEAD', headers: ownerHeaders });
    assert.equal(legacyHead.status, 200);
    assert.equal(legacyHead.headers.get('content-type'), 'video/mp4');

    // Canonical /motion-api/exports/:jobId/{view,download,file} work identically
    const motionView = await app.request(`/motion-api/exports/${JOB_ID}/view`, { headers: ownerHeaders });
    assert.equal(motionView.status, 302);
    assert.equal(motionView.headers.get('location'), `https://s3.example.test/${JOB_ID}/export.mp4?disposition=inline`);

    const motionDownload = await app.request(`/motion-api/exports/${JOB_ID}/download`, { headers: ownerHeaders });
    assert.equal(motionDownload.status, 302);
    assert.equal(motionDownload.headers.get('location'), `https://s3.example.test/${JOB_ID}/export.mp4?disposition=attachment`);

    const streamMotionDownload = await app.request(`/motion-api/exports/${JOB_ID}/download?delivery=stream`, { headers: ownerHeaders });
    assert.equal(streamMotionDownload.status, 200);
    assert.equal(streamMotionDownload.headers.get('location'), null);
    assert.equal(await streamMotionDownload.text(), 'video');

    const motionFile = await app.request(`/motion-api/exports/${JOB_ID}/file`, { headers: ownerHeaders });
    assert.equal(motionFile.status, 302);
    assert.equal(motionFile.headers.get('location'), `https://s3.example.test/${JOB_ID}/export.mp4?disposition=inline`);

    assert.equal((await app.request(`/motion-api/exports/${JOB_ID}/download?delivery=stream`, { headers: otherTenantHeaders })).status, 404);
    const open = t.mock.method(storage, 'getObjectStreamIfExists', async () => null);
    const missing = await app.request(`/motion-api/exports/${JOB_ID}/download?delivery=stream`, { headers: ownerHeaders });
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: 'Export file not found' });
    open.mock.mockImplementation(async () => { throw new Error('https://storage.example/private'); });
    const failed = await app.request(`/motion-api/exports/${JOB_ID}/download?delivery=stream`, { headers: ownerHeaders });
    assert.equal(failed.status, 502);
    assert.doesNotMatch(await failed.text(), /storage.example/);

    // Cross-tenant isolation -> 404
    const crossTenant = await app.request(`/api/exports/${JOB_ID}/file`, { headers: otherTenantHeaders });
    assert.equal(crossTenant.status, 404);
  });
});
