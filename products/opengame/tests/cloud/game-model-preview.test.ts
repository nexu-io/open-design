import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CloudError } from '../../src/contracts/errors.ts';
import { modelPreviewExcludedOrigins, modelPreviewTickets } from '../../src/routes/games/model-preview.ts';

const appOrigin = 'https://game.invalid';
const frameOrigin = 'https://model.invalid';
const downloadUrl = 'https://media.invalid/single';
const upload = '/super-agent/uploads/abc';
type Options = Parameters<typeof modelPreviewTickets>[0];

function fixture(overrides: Partial<Options> = {}, signedUrl = downloadUrl) {
  const written: string[] = [];
  const removed: string[] = [];
  const app = modelPreviewTickets({
    appOrigin, frameOrigin, excludedOrigins: ['https://games.invalid'],
    auth: async (c, next) => {
      c.set('auth', { workspaceId: 'workspace', userId: 'actor', role: 'viewer',
        authMode: 'oidc', authMethod: 'session_cookie', scopes: ['projects:read'] });
      await next();
    },
    assets: { async openAssetVersionFile() { throw new Error('Unexpected asset'); } },
    async allow(owner) { return owner === 'workspace:actor'; },
    async read(owner, file) {
      assert.deepEqual(owner, { workspaceId: 'workspace', userId: 'actor' });
      assert.deepEqual(file, { upload: 'abc' });
      return Buffer.from('model');
    },
    storage: {
      async putObject(key, bytes, type, length) {
        assert.match(key, /^model-previews\/[a-f0-9-]{36}$/);
        assert.deepEqual(bytes, Buffer.from('model'));
        assert.equal(type, 'application/octet-stream');
        assert.equal(length, 5);
        written.push(key);
      },
      async presignGet(key, options) {
        assert.equal(key, written.at(-1));
        assert.equal(options?.expiresInSec, 90);
        assert.equal(options?.cacheWindowSec, 0);
        return signedUrl;
      },
      async deleteObject(key) { removed.push(key); },
    },
    cleanupFailed() { assert.fail('Cleanup failed'); },
    ...overrides,
  });
  const request = (path = upload, origin = appOrigin) => app.request('/model-preview-ticket', {
    method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ path }),
  });
  return { app, request, written, removed };
}

test('model tickets stay disabled until a dedicated frame origin is configured', async () => {
  for (const origin of [undefined, appOrigin, 'https://games.invalid', 'http://model.invalid', frameOrigin + '/path']) {
    const { request, written } = fixture({ frameOrigin: origin });
    assert.equal((await request()).status, 204);
    assert.deepEqual(written, []);
  }
});

test('model tickets reject cross-site callers, unrelated paths, missing scope and unscoped file reads', async () => {
  const { request, written } = fixture();
  assert.equal((await request(upload, frameOrigin)).status, 403);
  assert.equal((await request('/assets/a/versions/b/file')).status, 403);
  for (const path of ['https://other.invalid/', '/super-agent/file-content?path=test&raw=1', '/games', '/super-agent/uploads/../secret']) {
    assert.equal((await request(path)).status, 400);
  }
  assert.equal((await fixture({ allow: async () => false }).request()).status, 429);
  assert.deepEqual(written, []);
});

test('only private, temporary snapshots are signed and cleanup runs after expiry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { request, written, removed } = fixture();
  const response = await request();
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await response.json(), { frameUrl: frameOrigin + '/model-preview/v1/index.html', downloadUrl });
  assert.equal(written.length, 1);
  assert.equal(removed.length, 0);
  t.mock.timers.tick(120000);
  assert.deepEqual(removed, written);
});

test('separate game preview and object storage origins cannot host the model frame', async () => {
  for (const content of [
    { APP_GAME_PREVIEW_ORIGIN: frameOrigin },
    { WEB_PUBLISH_PUBLIC_ORIGIN: frameOrigin },
    { S3_PUBLIC_ENDPOINT: frameOrigin + '/bucket', S3_ENDPOINT: 'https://internal.invalid' },
    { S3_ENDPOINT: frameOrigin + '/bucket' },
  ]) {
    const excludedOrigins = modelPreviewExcludedOrigins({ PREVIEW_PUBLIC_ORIGIN: 'https://games.invalid', ...content });
    const { request, written } = fixture({ excludedOrigins, async read() { assert.fail('Unexpected read'); } });
    assert.equal((await request()).status, 204);
    assert.deepEqual(written, []);
  }
  const { request, written, removed } = fixture({}, frameOrigin + '/object');
  assert.equal((await request()).status, 204);
  assert.equal(written.length, 1);
  assert.deepEqual(removed, written);
});

test('known workspace errors preserve file response statuses without staging a snapshot', async () => {
  const path = '/super-agent/file-content?raw=1&chatId=chat&path=model.glb';
  for (const [message, status] of Object.entries({
    INVALID_FILE_PATH: 400, INVALID_FILE_ROOT: 400, UNAUTHORIZED_FILE_ROOT: 403,
    CONVERSATION_NOT_FOUND: 404, UPLOAD_NOT_FOUND: 404, FILE_NOT_FOUND: 404, FILE_ROOT_NOT_FOUND: 404,
    GAME_FILES_UNAVAILABLE: 503,
  })) {
    const { request, written } = fixture({ async read() { throw new Error(message); } });
    const response = await request(message === 'UPLOAD_NOT_FOUND' ? upload : path);
    assert.equal(response.status, status, message);
    assert.equal(await response.text(), '');
    assert.deepEqual(written, []);
  }
});

test('typed and unexpected read failures still reach the application error handler', async () => {
  for (const failure of [new CloudError('STORAGE_ERROR', 'FILE_NOT_FOUND'), new Error('Unexpected failure')]) {
    const { app, request, written } = fixture({ async read() { throw failure; } });
    let received: Error | undefined;
    app.onError((error, c) => {
      received = error;
      return c.body(null, 500);
    });
    assert.equal((await request()).status, 500);
    assert.equal(received, failure);
    assert.deepEqual(written, []);
  }
});
