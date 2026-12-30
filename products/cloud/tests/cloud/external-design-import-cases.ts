import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import sharp from 'sharp';
import { createPat } from '../../src/auth/index.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { OpenDesignHttpClient } from '../../src/services/opendesign-http-client.ts';
import type { createApiFixture } from './api-integration.test.ts';
import { makeFakeDesignClient } from './external-design.fixture.ts';
import type { connectMcp as connect } from './signup-grant-api-cases.ts';

export async function exerciseDesignImport(t: TestContext, createFixture: typeof createApiFixture, product: string, connectMcp: typeof connect) {
  const fake = makeFakeDesignClient();
  for (const method of Object.keys(fake.client) as Array<keyof typeof fake.client>) {
    t.mock.method(OpenDesignHttpClient.prototype, method, fake.client[method]);
  }
  const { app, authStore, library, pgClient, config } = createFixture({ config: {
    AUTH_MODE: 'oidc', APP_PRODUCT: product,
    OPENDESIGN_INTERNAL_BASE_URL: 'https://design.example.test', OPENDESIGN_SUPERAGENT_SERVICE_TOKEN: randomUUID(),
  } });
  const auth: AuthContext = {
    workspaceId: config.DEV_WORKSPACE_ID, userId: config.DEV_USER_ID, role: 'owner',
    authMethod: 'session_cookie', authMode: 'oidc', scopes: ['projects:read', 'projects:write', 'assets:read', 'mcp:tools'],
  };
  authStore.seedWorkspace({ userId: auth.userId, workspaceId: auth.workspaceId, role: 'owner' });
  const pat = await createPat(authStore, auth, { name: 'Design import', scopes: auth.scopes });
  const call = await connectMcp(app, { Authorization: `Bearer ${pat.token}` });
  const image = await sharp({ create: { width: 48, height: 24, channels: 3, background: '#357acc' } }).png().toBuffer();
  function seed(workspaceId: string, sizeBytes = image.length) {
    const assetId = randomUUID();
    const versionId = randomUUID();
    const now = new Date().toISOString();
    const file = library.seed(assetId, 'Hero Image.png', image, 'image/png');
    pgClient.seed('assets', {
      id: assetId, workspace_id: workspaceId, name: 'Hero', modality: 'image', current_version_id: versionId,
      trashed: false, created_at: now, updated_at: now,
    });
    pgClient.seed('asset_versions', {
      id: versionId, workspace_id: workspaceId, asset_id: assetId, source: 'upload',
      filename: 'Hero Image.png', mime_type: 'image/png', sha256: createHash('sha256').update(image).digest('hex'),
      size_bytes: sizeBytes, created_at: now,
      shelf_project_id: file.projectId, shelf_path: file.path, shelf_revision: file.revision, shelf_etag: file.etag,
    });
    return { assetId, versionId };
  }
  const own = seed(auth.workspaceId);
  const other = seed(randomUUID());
  const created = await call('opendesign_project_write', { studio: 'design', action: 'create', title: 'Hero', requestId: 'create' });
  const { projectId, versionId: expectedVersionId } = created.structuredContent;
  assert.ok(projectId, JSON.stringify(created));
  const write = (args: Record<string, unknown>) => call('opendesign_file_write', { studio: 'design', projectId, expectedVersionId, ...args });
  const input = { action: 'import_asset', requestId: 'import', ...own };
  const limited = await createPat(authStore, auth, { name: 'No asset access', scopes: ['projects:write', 'mcp:tools'] });
  const writeOnly = await connectMcp(app, { Authorization: `Bearer ${limited.token}` });
  const denied = await writeOnly('opendesign_file_write', { ...input, studio: 'design', projectId, expectedVersionId });
  assert.equal(denied.structuredContent.error.code, 'INSUFFICIENT_SCOPE');
  assert.equal(denied.structuredContent.error.status, 403);
  const foreign = await write({ ...input, ...other });
  const missing = await write({ ...input, assetId: randomUUID() });
  assert.equal(foreign.structuredContent.error.code, 'ASSET_NOT_FOUND');
  assert.deepEqual(foreign.structuredContent.error, missing.structuredContent.error);
  const unavailable = await write({ ...input, versionId: other.versionId });
  assert.equal(unavailable.structuredContent.error.code, 'ASSET_VERSION_UNAVAILABLE');
  const reads = library.trace.length;
  const oversized = await write({ ...input, ...seed(auth.workspaceId, 16 * 1024 * 1024 + 1), requestId: 'oversized' });
  assert.equal(library.trace.length, reads, 'Reject oversized metadata before opening the file');
  assert.equal(oversized.structuredContent.error.code, 'ASSET_TOO_LARGE');
  assert.equal(oversized.structuredContent.error.status, 413);
  assert.match(oversized.structuredContent.error.message, /16 MiB/);
  const imported = (await write(input)).structuredContent;
  assert.equal(imported.versionId, '2', JSON.stringify(imported));
  assert.equal(imported.path, `assets/hero-image-${own.versionId.slice(0, 8)}.png`);
  assert.deepEqual((await write(input)).structuredContent, imported);
  const changed = await write({ ...input, path: 'assets/new.png' });
  assert.equal(changed.structuredContent.error.code, 'REQUEST_ID_CONFLICT');
  const stale = await write({ ...input, requestId: 'stale' });
  assert.equal(stale.structuredContent.error.code, 'VERSION_CONFLICT');
  const html = `<!doctype html><img src="${imported.path}" alt="Hero">`;
  const saved = await write({ requestId: 'embed', expectedVersionId: imported.versionId, files: [{ path: 'index.html', content: html }] });
  assert.equal(saved.structuredContent.versionId, '3', JSON.stringify(saved));
  const files = fake.revisions.get(projectId)!.get('3')!;
  assert.equal(files.get('index.html')?.toString(), html);
  assert.deepEqual(files.get(imported.path), image);
  assert.deepEqual((await write(input)).structuredContent, imported);
  assert.equal(fake.revisions.get(projectId)!.size, 3);
  return { projectId, files };
}
