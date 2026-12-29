import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import test from 'node:test';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { AssetLibraryService } from '../../src/services/asset-library-service.ts';
import { createExternalDesignTool } from '../../src/services/external-design-projects.ts';
import { makeFakeDesignClient } from './external-design.fixture.ts';

const auth: AuthContext = {
  workspaceId: randomUUID(), userId: randomUUID(), role: 'owner', authMethod: 'oauth_bearer',
  authMode: 'oidc', scopes: ['projects:write', 'assets:read'],
};
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(24)]);
const corrupt = Buffer.from('not an image!');
const reference = { assetId: randomUUID(), versionId: randomUUID() };

for (const [name, bytes, stored, error, ext = 'png', mime = 'png'] of [
  ['reset', png.subarray(0, 8), png, 'SERVICE_UNAVAILABLE'],
  ['early EOF', png.subarray(0, 8), png, 'SERVICE_UNAVAILABLE'],
  ['same length substitution', Buffer.from(png).fill(1, 8), png, 'SERVICE_UNAVAILABLE'],
  ['oversized stream', Buffer.alloc(16 * 1024 * 1024 + 1), png, 'ASSET_TOO_LARGE'],
  ['missing PNG signature', corrupt, corrupt, 'INVALID_ARGUMENT'],
  ['missing JPEG signature', corrupt, corrupt, 'INVALID_ARGUMENT', 'jpg', 'jpeg'],
  ['missing WebP signature', corrupt, corrupt, 'INVALID_ARGUMENT', 'webp', 'webp'],
] as const) {
  test('hosted import rejects ' + name + ' before committing', async t => {
    const { client, revisions } = makeFakeDesignClient();
    const projectId = randomUUID();
    await client.createExternalProject(auth, {
      project: { id: projectId, title: 'Page', entry: 'index.html', scenario: 'prototype', createdAt: 1, updatedAt: 1 },
      files: [],
    });
    async function* chunks() {
      yield bytes;
      if (name === 'reset') throw Object.assign(new Error('read failed'), { code: 'ECONNRESET' });
    }
    const assets = new AssetLibraryService({
      storage: { async getObjectStream() { return { stream: Readable.from(chunks()) }; } },
    } as unknown as ConstructorParameters<typeof AssetLibraryService>[0]);
    t.mock.method(assets, 'getAssetVersionMetadata', async () => ({
      ...reference, filename: 'hero.' + ext, mimeType: 'image/' + mime, s3Key: 'fixture',
      sizeBytes: stored.length, sha256: createHash('sha256').update(stored).digest('hex'),
    }));
    const snapshot = t.mock.method(client, 'snapshotExternalProjectFiles');
    if (error !== 'SERVICE_UNAVAILABLE') snapshot.mock.mockImplementation(async () => { throw new Error('Offline'); });
    const tool = createExternalDesignTool({ client, assets, appOrigin: 'https://app.example' });
    await assert.rejects(tool.call(auth, 'opendesign_file_write', {
      ...reference, action: 'import_asset', studio: 'design', projectId, expectedVersionId: '1', requestId: 'hero',
    }), { code: error, ...(error === 'SERVICE_UNAVAILABLE' ? {} : { applied: false }), status: error === 'ASSET_TOO_LARGE' ? 413 : error === 'INVALID_ARGUMENT' ? 400 : 503 });
    assert.equal(snapshot.mock.callCount(), error === 'SERVICE_UNAVAILABLE' ? 1 : 0);
    assert.equal(revisions.get(projectId)!.size, 1);
  });
}
