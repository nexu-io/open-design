import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Hono, type MiddlewareHandler } from 'hono';
import type { AuthEnv } from '../../src/auth/index.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError, isCloudError } from '../../src/contracts/errors.ts';
import { createGameInteractionRoutes } from '../../src/routes/games/interactions.ts';
import {
  GameInteractionService,
  InMemoryGameInteractionStore,
  normalizeGameInteractionId,
} from '../../src/services/game-interaction-service.ts';
import { normalizeGameId } from '../../src/services/game-play-service.ts';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

const USER_A: AuthContext = {
  userId: '11111111-1111-4111-8111-111111111111',
  workspaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  role: 'owner',
  scopes: ['projects:read', 'projects:write'],
  authMode: 'oidc',
  authMethod: 'session_cookie',
  displayName: 'Account A',
};

const USER_B: AuthContext = {
  userId: '22222222-2222-4222-8222-222222222222',
  workspaceId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  role: 'owner',
  scopes: ['projects:read', 'projects:write'],
  authMode: 'oidc',
  authMethod: 'session_cookie',
  displayName: 'Account B',
};

function createTestInteractionApp(options?: { now?: () => number; playDedupWindowMs?: number }) {
  const store = new InMemoryGameInteractionStore();
  const interactions = new GameInteractionService({
    store,
    playDedupWindowMs: options?.playDedupWindowMs ?? 5_000,
    now: options?.now,
  });

  const resolveHeaderUser = (headerValue: string | undefined): AuthContext | null => {
    if (headerValue === 'user-a') return USER_A;
    if (headerValue === 'user-b') return USER_B;
    return null;
  };

  const requireAuth: MiddlewareHandler<AuthEnv> = async (c, next) => {
    const user = resolveHeaderUser(c.req.header('x-test-user'));
    if (!user) {
      throw new CloudError('UNAUTHORIZED', 'Authentication required', { status: 401, applied: false });
    }
    c.set('auth', user);
    await next();
  };

  const optionalAuth: MiddlewareHandler<AuthEnv> = async (c, next) => {
    const user = resolveHeaderUser(c.req.header('x-test-user'));
    if (user) {
      c.set('auth', user);
    }
    await next();
  };

  const app = new Hono<AuthEnv>();
  app.onError((err, c) => {
    if (isCloudError(err)) {
      return c.json(err.toJSON(), err.status as 400 | 401 | 403 | 404 | 409 | 500);
    }
    return c.json({ code: 'INTERNAL_ERROR', error: String(err) }, 500);
  });
  app.route('/motion-api/games', createGameInteractionRoutes({ interactions, requireAuth, optionalAuth }));
  return { app, interactions, store };
}

describe('SC-1 Game Interactions Service & Routes', () => {
  it('TC-SC-01: enforces idempotent reaction and favorite transitions without negative counts', async () => {
    const { app } = createTestInteractionApp();
    const post = (pathname: string, body: unknown, user?: string) =>
      app.request(`http://localhost${pathname}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(user ? { 'x-test-user': user } : {}),
        },
        body: JSON.stringify(body),
      });

    // 0 -> 1 (like)
    let res = await post('/motion-api/games/apex-drift-3d/reaction', { value: 1, source: 'template' }, 'user-a');
    assert.equal(res.status, 200);
    let data = await res.json();
    assert.equal(data.reaction, 1);
    assert.equal(data.likes, 1);
    assert.equal(data.dislikes, 0);

    // 1 -> 1 (idempotent duplicate like must not double-count)
    res = await post('/motion-api/games/apex-drift-3d/reaction', { value: 1, source: 'template' }, 'user-a');
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.reaction, 1);
    assert.equal(data.likes, 1);
    assert.equal(data.dislikes, 0);

    // 1 -> -1 (like to dislike: likes -1, dislikes +1)
    res = await post('/motion-api/games/apex-drift-3d/reaction', { value: -1, source: 'template' }, 'user-a');
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.reaction, -1);
    assert.equal(data.likes, 0);
    assert.equal(data.dislikes, 1);

    // -1 -> 0 (clear reaction: dislikes -1)
    res = await post('/motion-api/games/apex-drift-3d/reaction', { value: 0, source: 'template' }, 'user-a');
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.reaction, 0);
    assert.equal(data.likes, 0);
    assert.equal(data.dislikes, 0);

    // 0 -> 0 (repeated clear stays at zero, never negative)
    res = await post('/motion-api/games/apex-drift-3d/reaction', { value: 0 }, 'user-a');
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.likes, 0);
    assert.equal(data.dislikes, 0);

    // Favorite toggle idempotency
    res = await post('/motion-api/games/apex-drift-3d/favorite', { favorite: true }, 'user-a');
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.favorite, true);
    assert.equal(data.favorites, 1);

    res = await post('/motion-api/games/apex-drift-3d/favorite', { favorite: true }, 'user-a');
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.favorites, 1);

    res = await post('/motion-api/games/apex-drift-3d/favorite', { favorite: false }, 'user-a');
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.favorite, false);
    assert.equal(data.favorites, 0);

    // Invalid reaction value rejected with 400
    res = await post('/motion-api/games/apex-drift-3d/reaction', { value: 2 }, 'user-a');
    assert.equal(res.status, 400);
  });

  it('TC-SC-02: isolates interaction state per account and syncs community games', async () => {
    const { app } = createTestInteractionApp();

    // Account A likes a community game and favorites a template
    const likeRes = await app.request('http://localhost/motion-api/games/community-voxel-musou/reaction', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': 'user-a' },
      body: JSON.stringify({ value: 1, source: 'community' }),
    });
    assert.equal(likeRes.status, 200);
    const liked = await likeRes.json();
    assert.equal(liked.source, 'community');
    assert.equal(liked.reaction, 1);
    assert.equal(liked.likes, 1);

    // Account A reads batch interactions -> sees reaction=1
    const batchA = await app.request(
      'http://localhost/motion-api/games/interactions?ids=community-voxel-musou,apex-drift-3d',
      { headers: { 'x-test-user': 'user-a' } },
    );
    assert.equal(batchA.status, 200);
    const bodyA = await batchA.json();
    assert.equal(bodyA.items['community-voxel-musou'].reaction, 1);
    assert.equal(bodyA.items['community-voxel-musou'].likes, 1);
    assert.equal(bodyA.items['apex-drift-3d'].reaction, 0);

    // Account B reads the same game -> sees aggregate likes=1, but own reaction=0 and favorite=false
    const batchB = await app.request(
      'http://localhost/motion-api/games/interactions?ids=community-voxel-musou',
      { headers: { 'x-test-user': 'user-b' } },
    );
    assert.equal(batchB.status, 200);
    const bodyB = await batchB.json();
    assert.equal(bodyB.items['community-voxel-musou'].reaction, 0);
    assert.equal(bodyB.items['community-voxel-musou'].favorite, false);
    assert.equal(bodyB.items['community-voxel-musou'].likes, 1);

    // Account B dislikes -> aggregate likes=1, dislikes=1; Account A still has reaction=1
    const dislikeB = await app.request('http://localhost/motion-api/games/community-voxel-musou/reaction', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': 'user-b' },
      body: JSON.stringify({ value: -1, source: 'community' }),
    });
    assert.equal(dislikeB.status, 200);
    const dataB = await dislikeB.json();
    assert.equal(dataB.reaction, -1);
    assert.equal(dataB.likes, 1);
    assert.equal(dataB.dislikes, 1);

    const recheckA = await app.request(
      'http://localhost/motion-api/games/interactions?ids=community-voxel-musou',
      { headers: { 'x-test-user': 'user-a' } },
    );
    const recheckBodyA = await recheckA.json();
    assert.equal(recheckBodyA.items['community-voxel-musou'].reaction, 1);
    assert.equal(recheckBodyA.items['community-voxel-musou'].likes, 1);
    assert.equal(recheckBodyA.items['community-voxel-musou'].dislikes, 1);
  });

  it('TC-SC-03: rejects unauthenticated writes with 401 and deduplicates rapid play pings', async () => {
    let clockMs = 1_700_000_000_000;
    const { app } = createTestInteractionApp({ now: () => clockMs, playDedupWindowMs: 5_000 });

    const unauthReact = await app.request('http://localhost/motion-api/games/apex-drift-3d/reaction', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: 1 }),
    });
    assert.equal(unauthReact.status, 401);

    const unauthFav = await app.request('http://localhost/motion-api/games/apex-drift-3d/favorite', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ favorite: true }),
    });
    assert.equal(unauthFav.status, 401);

    // Public read of interactions succeeds without auth
    const anonBatch = await app.request('http://localhost/motion-api/games/interactions?ids=apex-drift-3d');
    assert.equal(anonBatch.status, 200);
    const anonData = await anonBatch.json();
    assert.equal(anonData.items['apex-drift-3d'].reaction, 0);

    // First play increments plays to 1
    let playRes = await app.request('http://localhost/motion-api/games/apex-drift-3d/play', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': 'user-a' },
      body: JSON.stringify({ source: 'template' }),
    });
    assert.equal(playRes.status, 200);
    assert.equal((await playRes.json()).plays, 1);

    // Immediate duplicate play within 5s window is deduplicated
    clockMs += 1_000;
    playRes = await app.request('http://localhost/motion-api/games/apex-drift-3d/play', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': 'user-a' },
      body: JSON.stringify({ source: 'template' }),
    });
    assert.equal(playRes.status, 200);
    assert.equal((await playRes.json()).plays, 1);

    // Play after dedup window increments to 2
    clockMs += 6_000;
    playRes = await app.request('http://localhost/motion-api/games/apex-drift-3d/play', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': 'user-a' },
      body: JSON.stringify({ source: 'template' }),
    });
    assert.equal(playRes.status, 200);
    assert.equal((await playRes.json()).plays, 2);
  });

  it('ships valid 0006_game_interactions SQL migration registered in Drizzle journal', async () => {
    const migrationsDir = path.join(REPO_ROOT, 'src/db/migrations');
    const journal = JSON.parse(
      await readFile(path.join(migrationsDir, 'meta/_journal.json'), 'utf8'),
    ) as { entries: Array<{ idx: number; tag: string }> };
    const entry = journal.entries.find((item) => item.tag === '0006_game_interactions');
    assert.ok(entry, 'Expected 0006_game_interactions in Drizzle journal');
    const sqlText = await readFile(path.join(migrationsDir, '0006_game_interactions.sql'), 'utf8');
    assert.match(sqlText, /CREATE TABLE IF NOT EXISTS "game_user_interactions"/);
    assert.match(sqlText, /CREATE TABLE IF NOT EXISTS "game_interaction_stats"/);
    assert.match(sqlText, /uq_game_user_interactions_user_game/);
    assert.match(sqlText, /ON DELETE set null/);
  });

  it('derives distinct guest play actor keys from trusted proxy headers, including the X-Real-IP fallback', async () => {
    // A proxy that only forwards X-Real-IP must still yield one bucket per guest; before the shared
    // resolver landed, every such guest collapsed into `guest:direct:<ua>` and hit the rate limit together.
    const actorKeys: string[] = [];
    const interactions = new GameInteractionService({
      store: new InMemoryGameInteractionStore(),
      playDedupWindowMs: 0,
    });
    const app = new Hono<AuthEnv>();
    app.route(
      '/cloud-api/games',
      createGameInteractionRoutes({
        interactions,
        requireAuth: async () => {
          throw new CloudError('UNAUTHORIZED', 'Auth required', { status: 401, applied: false });
        },
        trustProxyHops: 1,
        checkGuestPlayRateLimit: async (clientKey) => {
          actorKeys.push(clientKey);
          return true;
        },
      }),
    );
    const play = (headers: Record<string, string>) =>
      app.request('http://localhost/cloud-api/games/community-voxel-musou/play', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ source: 'community' }),
      });

    assert.equal((await play({ 'x-real-ip': '198.51.100.24', 'user-agent': 'ua/1' })).status, 200);
    assert.equal((await play({ 'x-real-ip': '198.51.100.25', 'user-agent': 'ua/1' })).status, 200);
    assert.equal(
      (await play({ 'x-forwarded-for': '203.0.113.7, 10.0.0.2', 'user-agent': 'ua/1' })).status,
      200,
    );
    assert.deepEqual(actorKeys, [
      'guest:198.51.100.24:ua/1',
      'guest:198.51.100.25:ua/1',
      'guest:10.0.0.2:ua/1',
    ]);
  });

  it('deduplicates concurrent play pings atomically, enforces bodyLimit (413), and rate-limits guest plays (429)', async () => {
    const inner = new InMemoryGameInteractionStore();
    let failFirst = false;
    const delayedStore = {
      setReaction: inner.setReaction.bind(inner),
      setFavorite: inner.setFavorite.bind(inner),
      batchGet: inner.batchGet.bind(inner),
      async incrementPlay(input: Parameters<InMemoryGameInteractionStore['incrementPlay']>[0]) {
        await new Promise((resolve) => setTimeout(resolve, 15));
        if (failFirst) {
          failFirst = false;
          throw new Error('Transient DB write failure');
        }
        return inner.incrementPlay(input);
      },
    };
    const interactions = new GameInteractionService({
      store: delayedStore,
      playDedupWindowMs: 5_000,
    });

    // Two concurrent pings for the same (user, game) increment strictly once.
    const [r1, r2] = await Promise.all([
      interactions.recordPlay({ auth: USER_A, gameId: 'concurrent-game', source: 'template' }),
      interactions.recordPlay({ auth: USER_A, gameId: 'concurrent-game', source: 'template' }),
    ]);
    assert.equal(Math.max(r1.plays, r2.plays), 1);

    // Failed DB write reverts dedup reservation so an immediate retry succeeds.
    failFirst = true;
    await assert.rejects(() =>
      interactions.recordPlay({ auth: USER_A, gameId: 'retry-after-fail', source: 'template' }),
    );
    const retryRes = await interactions.recordPlay({
      auth: USER_A,
      gameId: 'retry-after-fail',
      source: 'template',
    });
    assert.equal(retryRes.plays, 1);

    // Streaming bodyLimit rejects oversized JSON payloads with 413, and guest play rate-limiter returns 429.
    let guestPlayAllowed = true;
    const app = new Hono<AuthEnv>();
    app.route(
      '/cloud-api/games',
      createGameInteractionRoutes({
        interactions,
        requireAuth: async () => {
          throw new CloudError('UNAUTHORIZED', 'Auth required', { status: 401, applied: false });
        },
        checkGuestPlayRateLimit: async () => guestPlayAllowed,
      }),
    );

    const oversized = await app.request('http://localhost/cloud-api/games/apex-drift-3d/play', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: 'template', pad: 'x'.repeat(10 * 1024) }),
    });
    assert.equal(oversized.status, 413);

    guestPlayAllowed = false;
    const throttled = await app.request('http://localhost/cloud-api/games/apex-drift-3d/play', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: 'template' }),
    });
    assert.equal(throttled.status, 429);
    assert.equal((await throttled.json()).code, 'RATE_LIMITED');
  });

  it('reuses the shared play-service game id validator', () => {
    assert.equal(normalizeGameInteractionId, normalizeGameId);
    assert.equal(normalizeGameInteractionId('  community-abc_1.2:3  '), 'community-abc_1.2:3');
    assert.throws(() => normalizeGameInteractionId('../escape'), /Invalid game id/);
  });
});
