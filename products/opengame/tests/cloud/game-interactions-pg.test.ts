import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import {
  GameInteractionService,
  PgGameInteractionStore,
} from '../../src/services/game-interaction-service.ts';

const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL;

function account(userId: string, workspaceId: string, displayName: string): AuthContext {
  return {
    userId,
    workspaceId,
    role: 'owner',
    scopes: ['projects:read', 'projects:write'],
    authMode: 'oidc',
    authMethod: 'session_cookie',
    displayName,
  };
}

/**
 * Exercises the production PostgreSQL store: the transaction/lock/upsert SQL is what actually
 * guarantees idempotent transitions and non-negative counters, so it must run against a real
 * database rather than the in-memory reimplementation used by the route-level tests.
 */
it('keeps PostgreSQL game interactions idempotent, isolated and non-negative under concurrency', {
  skip: !connectionString,
}, async () => {
  await runMigrations({ connectionString: connectionString! });
  const handle = createDbHandle({ connectionString: connectionString! });
  const store = new PgGameInteractionStore(handle.db);
  // Dedup window 0 keeps this test on the SQL path; the dedup window itself is covered separately below.
  const service = new GameInteractionService({ store, playDedupWindowMs: 0 });
  const suffix = randomUUID().slice(0, 8);
  const userA = randomUUID();
  const userB = randomUUID();
  const workspaceA = randomUUID();
  const workspaceB = randomUUID();
  const accountA = account(userA, workspaceA, 'Account A');
  const accountB = account(userB, workspaceB, 'Account B');
  const gameId = `pg-interactions-${suffix}`;
  const playGameId = `pg-plays-${suffix}`;
  const dedupGameId = `pg-dedup-${suffix}`;
  const favoriteGameId = `pg-favorites-${suffix}`;
  const raceGameId = `pg-races-${suffix}`;

  const stats = async (id: string) => {
    const rows = await handle.pool.query<{
      likes_count: number;
      dislikes_count: number;
      favorites_count: number;
      plays_count: number;
      game_source: string;
    }>(
      'SELECT likes_count, dislikes_count, favorites_count, plays_count, game_source FROM game_interaction_stats WHERE game_id = $1',
      [id],
    );
    return rows.rows[0];
  };

  try {
    await handle.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES ($1,$2,$2),($3,$4,$4)', [
      userA, userA, userB, userB,
    ]);
    await handle.pool.query(
      'INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES ($1,$2,$2,$3),($4,$5,$5,$6)',
      [workspaceA, workspaceA, userA, workspaceB, workspaceB, userB],
    );

    // 0 -> 1 -> -1 -> 0 goes through the reaction delta SQL, including the GREATEST(0, ...) guard.
    const like = await service.setReaction(accountA, gameId, 1, 'template');
    assert.equal(like.reaction, 1);
    assert.deepEqual([like.likes, like.dislikes, like.favorites, like.plays], [1, 0, 0, 0]);
    const dislike = await service.setReaction(accountA, gameId, -1, 'template');
    assert.deepEqual([dislike.reaction, dislike.likes, dislike.dislikes], [-1, 0, 1]);
    const cleared = await service.setReaction(accountA, gameId, 0, 'template');
    assert.deepEqual([cleared.reaction, cleared.likes, cleared.dislikes], [0, 0, 0]);
    const clearedAgain = await service.setReaction(accountA, gameId, 0, 'template');
    assert.deepEqual([clearedAgain.likes, clearedAgain.dislikes], [0, 0]);

    // Duplicate concurrent reactions for one account count exactly once (seed + SELECT ... FOR UPDATE).
    const duplicates = await Promise.all(
      Array.from({ length: 5 }, () => store.setReaction({
        userId: userA,
        workspaceId: workspaceA,
        gameId: raceGameId,
        source: 'community',
        value: 1,
      })),
    );
    assert.deepEqual(duplicates.map((snapshot) => snapshot.reaction), [1, 1, 1, 1, 1]);
    const racedStats = await stats(raceGameId);
    assert.equal(Number(racedStats?.likes_count), 1);
    assert.equal(Number(racedStats?.dislikes_count), 0);

    // Concurrent opposite toggles from one account: counters must always match the final stored reaction.
    await Promise.all(
      Array.from({ length: 6 }, (_unused, index) => store.setReaction({
        userId: userA,
        workspaceId: workspaceA,
        gameId: raceGameId,
        source: 'community',
        value: index % 2 === 0 ? -1 : 1,
      })),
    );
    const settled = await store.batchGet({ userId: userA, gameIds: [raceGameId] });
    const settledSnapshot = settled[raceGameId]!;
    assert.ok(settledSnapshot.likes >= 0 && settledSnapshot.dislikes >= 0);
    assert.deepEqual(
      [settledSnapshot.likes, settledSnapshot.dislikes],
      settledSnapshot.reaction === 1 ? [1, 0]
        : settledSnapshot.reaction === -1 ? [0, 1]
        : [0, 0],
    );
    const settledStats = await stats(raceGameId);
    assert.deepEqual(
      [Number(settledStats?.likes_count), Number(settledStats?.dislikes_count)],
      [settledSnapshot.likes, settledSnapshot.dislikes],
    );

    // Favorite toggles stay idempotent per account and additive across accounts.
    await Promise.all([
      service.setFavorite(accountA, favoriteGameId, true, 'template'),
      service.setFavorite(accountA, favoriteGameId, true, 'template'),
    ]);
    assert.equal((await stats(favoriteGameId))?.favorites_count, 1);
    await service.setFavorite(accountB, favoriteGameId, true, 'template');
    assert.equal((await stats(favoriteGameId))?.favorites_count, 2);
    const unFavoriteA = await service.setFavorite(accountA, favoriteGameId, false, 'template');
    assert.equal(unFavoriteA.favorite, false);
    assert.equal(unFavoriteA.favorites, 1);
    await service.setFavorite(accountB, favoriteGameId, false, 'template');
    // Never negative, even when both accounts clear a counter that already reached zero.
    const zeroFavorites = await service.setFavorite(accountA, favoriteGameId, false, 'template');
    assert.deepEqual([zeroFavorites.favorite, zeroFavorites.favorites], [false, 0]);

    // Concurrent play pings increment atomically without a dedup window.
    await Promise.all(
      Array.from({ length: 5 }, () => service.recordPlay({ auth: accountA, gameId: playGameId, source: 'template' })),
    );
    const played = await service.batchGet(accountA, [playGameId]);
    assert.equal(played.items[playGameId]?.plays, 5);
    assert.equal(Number((await stats(playGameId))?.plays_count), 5);

    // The service-level dedup window still collapses concurrent pings for the same actor.
    const dedupService = new GameInteractionService({ store, playDedupWindowMs: 5_000 });
    await Promise.all([
      dedupService.recordPlay({ auth: accountA, gameId: dedupGameId, source: 'template' }),
      dedupService.recordPlay({ auth: accountA, gameId: dedupGameId, source: 'template' }),
    ]);
    assert.equal((await stats(dedupGameId))?.plays_count, 1);

    // Cross-account isolation: aggregates are shared, viewer fields are not.
    await service.setReaction(accountA, gameId, 1, 'template');
    await service.setReaction(accountB, gameId, -1, 'template');
    await service.setFavorite(accountA, gameId, true, 'template');
    const viewA = (await service.batchGet(accountA, [gameId])).items[gameId]!;
    const viewB = (await service.batchGet(accountB, [gameId])).items[gameId]!;
    const guestView = (await service.batchGet(null, [gameId])).items[gameId]!;
    assert.deepEqual([viewA.reaction, viewA.favorite], [1, true]);
    assert.deepEqual([viewB.reaction, viewB.favorite], [-1, false]);
    assert.deepEqual([guestView.reaction, guestView.favorite], [0, false]);
    assert.deepEqual(
      [viewA.likes, viewA.dislikes, viewA.favorites],
      [guestView.likes, guestView.dislikes, guestView.favorites],
    );

    // batchGet returns complete, non-negative snapshots for known and unknown ids alike.
    const mixed = await service.batchGet(accountA, [gameId, `${gameId}-unknown`]);
    assert.deepEqual(
      Object.keys(mixed.items).sort(),
      [gameId, `${gameId}-unknown`].sort(),
    );
    for (const snapshot of Object.values(mixed.items)) {
      for (const counter of [snapshot.likes, snapshot.dislikes, snapshot.favorites, snapshot.plays]) {
        assert.ok(counter >= 0, `counter ${counter} must never go negative for ${snapshot.gameId}`);
      }
    }
    assert.deepEqual(
      [mixed.items[`${gameId}-unknown`]!.reaction, mixed.items[`${gameId}-unknown`]!.favorite],
      [0, false],
    );

    // Source metadata survives the upsert round trip.
    assert.equal((await stats(raceGameId))?.game_source, 'community');
    assert.equal(Number((await stats(raceGameId))?.plays_count), 0);
  } finally {
    const gameIds = [gameId, playGameId, dedupGameId, favoriteGameId, raceGameId];
    await handle.pool.query('DELETE FROM game_interaction_stats WHERE game_id = ANY($1)', [gameIds]);
    await handle.pool.query('DELETE FROM game_user_interactions WHERE game_id = ANY($1)', [gameIds]);
    await handle.pool.query('DELETE FROM workspaces WHERE id = ANY($1)', [[workspaceA, workspaceB]]);
    await handle.pool.query('DELETE FROM users WHERE id = ANY($1)', [[userA, userB]]);
    await handle.close();
  }
});
