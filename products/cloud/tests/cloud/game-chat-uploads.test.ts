import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { uploadLifecycleRules } from '../../src/infra/upload-lifecycle.ts';
import { gameChatUploads } from '../../src/routes/game-chat-uploads.ts';

const origin = 'https://game.invalid';
const file = { name: 'a.json', relativePath: 'levels/a.json', sizeBytes: 2, mimeType: 'application/json', chatId: randomUUID() };

function fixture(saveError?: Error) {
  const auth: AuthContext = {
    authMode: 'oidc', authMethod: 'session_cookie', role: 'editor',
    workspaceId: randomUUID(), userId: randomUUID(), scopes: ['projects:write'],
  };
  const pending = new Map<string, string>();
  const deleted: string[] = [];
  const saved: unknown[] = [];
  const state = { auth, bytes: Buffer.from('{}'), allowed: true };
  const app = gameChatUploads({
    auth: async (c, next) => { c.set('auth', state.auth); await next(); },
    origin, allow: async () => state.allowed,
    async reserve(key, value, seconds) {
      assert.equal(seconds, 600);
      pending.set(key, value);
    },
    async consume(key) {
      const ticket = pending.get(key);
      pending.delete(key);
      return ticket ?? null;
    },
    storage: {
      async presignPut(key, options) {
        assert.deepEqual(options, { expiresInSec: 600, contentLength: 2, contentType: 'application/octet-stream' });
        return 'https://storage.invalid/' + key;
      },
      async getObjectBuffer(key, limit) {
        assert.ok(key.startsWith('game-chat-staging/'));
        assert.equal(limit, 2);
        return state.bytes;
      },
      async deleteObject(key) { deleted.push(key); },
    },
    async save(owner, metadata, bytes) {
      if (saveError) throw saveError;
      saved.push({ owner, metadata, bytes });
      return { id: 'attachment' };
    },
    cleanupFailed() { assert.fail('cleanup failed'); },
  });
  const post = (path: string, data?: unknown, from = origin) => app.request(path, {
    method: 'POST', headers: { Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  return { state, post, deleted, saved, pending };
}

test('a chat ticket binds one confirmation to the issuing user, workspace and original file metadata', async () => {
  const { post, state, deleted, saved } = fixture();
  const ticket = await post('/tickets', file);
  assert.equal(ticket.status, 201);
  assert.match(ticket.headers.get('cache-control')!, /no-store/);
  const { uploadId, uploadUrl } = await ticket.json();
  const path = '/' + uploadId + '/confirm';
  const auth = state.auth;
  state.auth = { ...auth, userId: randomUUID() };
  assert.equal((await post(path)).status, 404);
  state.auth = { ...auth, workspaceId: randomUUID() };
  assert.equal((await post(path)).status, 404);
  state.auth = { ...auth, effectiveWriteAccess: 'read_only' };
  assert.equal((await post(path)).status, 403);
  state.auth = auth;
  const results = await Promise.all([post(path), post(path)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 404]);
  assert.deepEqual(await results.find(r => r.ok)!.json(), { attachment: { id: 'attachment' } });
  assert.deepEqual(saved, [{ owner: { workspaceId: auth.workspaceId, userId: auth.userId }, metadata: file, bytes: state.bytes }]);
  assert.deepEqual(deleted, [new URL(uploadUrl).pathname.slice(1)]);
  const rules = uploadLifecycleRules(3);
  assert.equal(rules[0].AbortIncompleteMultipartUpload?.DaysAfterInitiation, 3);
  const expiry = rules.find(rule => rule.Expiration);
  assert.equal(expiry?.Filter?.Prefix, 'game-chat-staging/');
  assert.equal(expiry?.Expiration?.Days, 1);
});

test('chat uploads reject untrusted or oversized requests and discard incomplete storage objects', async () => {
  const { post, state, pending, deleted, saved } = fixture();
  assert.equal((await post('/tickets', file, 'https://other.invalid')).status, 403);
  assert.equal((await post('/tickets', { ...file, sizeBytes: 0 })).status, 400);
  assert.equal((await post('/tickets', { ...file, chatId: 'other' })).status, 400);
  assert.equal((await post('/tickets', { ...file, sizeBytes: 50 * 1024 * 1024 + 1 })).status, 413);
  state.allowed = false;
  assert.equal((await post('/tickets', file)).status, 429);
  assert.equal(pending.size, 0);
  state.allowed = true;
  const { uploadId } = await (await post('/tickets', file)).json();
  state.bytes = Buffer.of(1);
  assert.equal((await post('/' + uploadId + '/confirm')).status, 400);
  assert.equal(deleted.length, 1);
  assert.equal(saved.length, 0);
});

test('invalid folder paths are rejected before ticket issuance', async () => {
  const { post, pending } = fixture();
  for (const relativePath of ['../a.json', 'folder\\..\\a.json', 'a'.repeat(130) + '/' + 'b'.repeat(130) + '/x']) {
    assert.equal((await post('/tickets', { ...file, relativePath })).status, 400);
  }
  assert.equal(pending.size, 0);
});

test('confirmation preserves attachment rejection statuses and cleans up the consumed ticket and bytes', async () => {
  for (const status of [400, 413, 503]) {
    const { post, deleted, pending } = fixture(Object.assign(new Error('Attachment rejected'), { status }));
    const { uploadId } = await (await post('/tickets', file)).json();
    const response = await post('/' + uploadId + '/confirm');
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: 'Attachment rejected' });
    assert.equal(pending.size, 0);
    assert.deepEqual(deleted, ['game-chat-staging/' + uploadId]);
  }
});
