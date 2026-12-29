import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Hono } from 'hono';
import { CLOUD_API_PREFIX, LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { StorageService } from '../../src/infra/storage.ts';
import { uploadLifecycleRules } from '../../src/infra/upload-lifecycle.ts';
import { gameFileRoutes } from '../../src/routes/games/publication.ts';
import type { GameExportStorage } from '../../src/services/game-export-download.ts';
import type { GameBundleFiles } from '../../src/services/game-bundle-files.ts';
import type { GameProjectReadPort } from '../../src/services/game-ports.ts';
import type { GamePublicationStore } from '../../src/services/game-publication-store.ts';
import { GameWebPublishService } from '../../src/services/game-web-publish.ts';

const actor: AuthContext = {
  userId: 'game-owner', workspaceId: 'game-workspace', role: 'owner',
  authMode: 'oidc', authMethod: 'session_cookie', scopes: ['projects:read'],
};
const endpoint = CLOUD_API_PREFIX + '/games/arcade/export?report=1&revision=pinned';

function fixture(t: TestContext, mode: 'signed' | 'unsigned' | 'disabled' = 'signed') {
  const signer = new StorageService({
    bucket: 'fixture', endpoint: 'https://storage.invalid', region: 'us-east-1',
    accessKeyId: 'fixture', secretAccessKey: 'fixture', forcePathStyle: true,
  });
  t.after(() => signer.close());
  const staged = new Map<string, Buffer>();
  const proofs = new Map<string, string>();
  const state: { actor?: AuthContext; builds: number } = { actor, builds: 0 };
  const exportStorage: GameExportStorage = {
    async putObject(key, body, type, length) {
      assert.ok(Buffer.isBuffer(body));
      assert.equal(type, 'application/octet-stream');
      assert.equal(body.length, length);
      staged.set(key, body);
    },
    async presignGet(key, options) {
      assert.ok(options?.gameExportProof);
      proofs.set(key, options.gameExportProof);
      return signer.presignGet(key, mode === 'unsigned' ? {} : options);
    },
    async deleteObject(key) { staged.delete(key); },
  };
  const service = new GameWebPublishService({
    files: {
      async exportEntries(_actor: AuthContext, _game: unknown, revision: string) {
        state.builds++;
        assert.equal(revision, 'pinned');
        return { entries: [{ name: 'index.html', data: Buffer.from('<html><body>Frozen game</body></html>') }] };
      },
      async exportWithMeta(_actor: AuthContext, _game: unknown, revision: string, bundle: string) {
        state.builds++;
        return { data: Buffer.from(bundle), revision };
      },
    } as unknown as GameBundleFiles,
    projects: {
      async getProject() {
        return { id: 'arcade', title: 'Arcade', ownerUserId: actor.userId, workspaceId: actor.workspaceId };
      },
    } as unknown as GameProjectReadPort,
    store: {} as GamePublicationStore, origin: 'https://game.invalid',
  });
  const router = gameFileRoutes(service, async (c, next) => {
    if (state.actor) c.set('auth', state.actor);
    await next();
  }, { exportStorage: mode === 'disabled' ? undefined : exportStorage });
  const app = new Hono().route(CLOUD_API_PREFIX + '/games', router).route(LEGACY_API_PREFIX + '/games', router);
  return { app, state, staged, proofs };
}

test('the authorized report signs only the staged revision and requires the owner proof for 60 seconds', async t => {
  const { app, state, staged, proofs } = fixture(t);
  for (const query of ['&format=taptap', '&bundle=es2017']) {
    const response = await app.request(endpoint + query);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const report = await response.json();
    assert.equal(report.revision, 'pinned');
    assert.ok(!('data' in report));
    const url = new URL(report.downloadUrl);
    assert.equal(url.origin, 'https://storage.invalid');
    assert.ok(!report.downloadUrl.includes(actor.userId) && !report.downloadUrl.includes(actor.workspaceId));
    assert.match(url.pathname, /^\/fixture\/game-export-staging\/[a-f0-9-]+$/);
    const key = url.pathname.slice('/fixture/'.length);
    const data = staged.get(key);
    assert.ok(data);
    assert.equal(data.length, report.bytes);
    if (query.includes('es2017')) assert.equal(data.toString(), 'es2017');
    else assert.equal(data.toString('ascii', 0, 2), 'PK');
    assert.equal(url.searchParams.get('X-Amz-Expires'), '60');
    assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'host;x-game-export-proof');
    assert.equal(url.searchParams.get('response-cache-control'), 'private, no-store');
    assert.match(url.searchParams.get('response-content-disposition')!, /^attachment;/);
    assert.equal(proofs.get(key), report.downloadProof);
    assert.ok(!report.downloadUrl.includes(report.downloadProof));
  }
  assert.equal(state.builds, 2);
  assert.equal(staged.size, 2);
  assert.equal(new Set(proofs.values()).size, 2);
  const cleanup = uploadLifecycleRules(1).find(rule => rule.Filter?.Prefix === 'game-export-staging/');
  assert.equal(cleanup?.Expiration?.Days, 1);
});

test('report authorization precedes packaging and issuance for both channel and ZIP downloads', async t => {
  const { app, state, staged } = fixture(t);
  for (const user of [undefined, { ...actor, userId: 'peer' }, { ...actor, workspaceId: 'other' }, { ...actor, scopes: [] }]) {
    state.actor = user;
    for (const query of ['', '&format=taptap']) {
      assert.equal((await app.request(endpoint + query)).status, user ? 403 : 401);
    }
  }
  assert.equal(state.builds, 0);
  assert.equal(staged.size, 0);
});

test('missing storage or an unsigned proof fails closed and leaves no object or binary fallback', async t => {
  for (const mode of ['disabled', 'unsigned'] as const) {
    const { app, staged } = fixture(t, mode);
    const res = await app.request(endpoint);
    assert.equal(res.status, mode === 'disabled' ? 503 : 502);
    assert.doesNotMatch(await res.text(), /downloadUrl|downloadProof|X-Amz/);
    assert.equal(staged.size, 0);
  }
});

test('standalone channel reports keep the revision-pinned authenticated path', async t => {
  const { app } = fixture(t, 'disabled');
  const response = await app.request(LEGACY_API_PREFIX + '/games/arcade/export?report=1&revision=pinned&format=taptap');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).downloadUrl, LEGACY_API_PREFIX + '/games/arcade/export?revision=pinned&format=taptap');
});
