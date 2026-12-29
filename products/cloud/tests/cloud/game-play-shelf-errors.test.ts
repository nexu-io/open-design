import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import type { AuthEnv } from '../../src/auth/index.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { GameReadersByOwner } from '../../src/contracts/game-store.ts';
import { createGamePlayRoutes } from '../../src/routes/games/play.ts';
import { GamePlayService } from '../../src/services/game-play-service.ts';
import { ShelfGameSource } from '../../src/services/shelf-game-source.ts';
import { loadShelfSdk, type ShelfClient } from '../../gateway/cloud/shelf/client.ts';

const APP_ORIGIN = 'https://app.opengame.test';
const PREVIEW_ORIGIN = 'https://preview.opengame.test';
const SECRET = 'test-game-play-shelf-error-secret';

type TestShelfErrorCode = 'not_found' | 'invalid_request' | 'invalid_path' | 'unavailable' | 'conflict';

const AUTH_OWNER: AuthContext = {
  userId: '11111111-1111-4111-8111-111111111111',
  workspaceId: '22222222-2222-4222-8222-222222222222',
  role: 'owner',
  authMode: 'oidc',
  authMethod: 'session_cookie',
  scopes: ['projects:read', 'projects:write'],
};

function makeShelfError(code: TestShelfErrorCode, message: string): Error {
  try {
    const { ShelfError } = loadShelfSdk();
    return new ShelfError(code, message);
  } catch {
    const err = new Error(message) as Error & { code: string };
    err.name = 'ShelfError';
    err.code = code;
    return err;
  }
}

function mountApp(shelf: Pick<ShelfClient, 'read'>) {
  const games: GameReadersByOwner = {
    forOwner: () => ({
      ids: async () => ['game-cover-1'],
      read: async (gameId: string) =>
        gameId === 'game-cover-1'
          ? {
              id: 'game-cover-1',
              title: 'Cover Game',
              status: 'ready',
              source: 'mine',
              updatedAt: '2026-12-09T03:45:12.345Z',
              shelfProjectId: 'shelf-proj-1',
            }
          : null,
    }),
    ownersOf: async () => [{ workspaceId: AUTH_OWNER.workspaceId, userId: AUTH_OWNER.userId }],
  };

  const source = new ShelfGameSource({
    games,
    shelf,
    getShelfBinding: async () => 'shelf-proj-1',
  });

  const play = new GamePlayService({
    sources: [source],
    projects: source,
    tokenSecret: SECRET,
    appOrigin: APP_ORIGIN,
    previewOrigin: PREVIEW_ORIGIN,
  });

  const app = new Hono<AuthEnv>();
  const routes = createGamePlayRoutes({
    play,
    optionalAuth: async (c, next) => {
      c.set('auth', AUTH_OWNER);
      await next();
    },
  });
  app.route('/motion-api/games', routes);
  return app;
}

describe('game play routes ShelfError & cover query handling', () => {
  it('returns 404 (not 500) for missing cover assets requested with ?updatedAt=<timestamp> without passing revision to Shelf', async () => {
    const calls: Array<{ projectId: string; path: string; revision?: string }> = [];
    const app = mountApp({
      read: async (input: { projectId: string; path: string; revision?: string }) => {
        calls.push({ projectId: input.projectId, path: input.path, revision: input.revision });
        throw makeShelfError('not_found', 'Object not found');
      },
    } as Pick<ShelfClient, 'read'>);

    const pngRes = await app.request(
      `${APP_ORIGIN}/motion-api/games/game-cover-1/play/assets/cover.png?updatedAt=2026-12-09T03%3A45%3A12.345Z`,
    );
    assert.equal(pngRes.status, 404);
    assert.equal((await pngRes.json()).code, 'NOT_FOUND');

    const webpRes = await app.request(
      `${APP_ORIGIN}/motion-api/games/game-cover-1/play/cover.webp?updatedAt=2026-12-09T03%3A45%3A12.345Z`,
    );
    assert.equal(webpRes.status, 404);
    assert.equal((await webpRes.json()).code, 'NOT_FOUND');

    assert.deepEqual(calls, [
      { projectId: 'shelf-proj-1', path: 'assets/cover.png', revision: undefined },
      { projectId: 'shelf-proj-1', path: 'cover.webp', revision: undefined },
    ]);
  });

  it('maps ShelfError invalid_request, invalid_path, unavailable, and conflict codes without returning HTTP 500', async () => {
    let nextError: Error = makeShelfError('invalid_request', 'Invalid revision syntax');
    const app = mountApp({
      read: async () => {
        throw nextError;
      },
    } as Pick<ShelfClient, 'read'>);

    const invalidRevRes = await app.request(
      `${APP_ORIGIN}/motion-api/games/game-cover-1/play/assets/cover.png?rev=2026-12-09T03%3A45%3A12.345Z`,
    );
    assert.equal(invalidRevRes.status, 400);
    assert.equal((await invalidRevRes.json()).code, 'INVALID_ARGUMENT');

    nextError = makeShelfError('invalid_path', 'Invalid asset path');
    const invalidPathRes = await app.request(
      `${APP_ORIGIN}/motion-api/games/game-cover-1/play/assets/cover.png`,
    );
    assert.equal(invalidPathRes.status, 404);
    assert.equal((await invalidPathRes.json()).code, 'NOT_FOUND');

    nextError = makeShelfError('unavailable', 'Shelf did not return the requested revision.');
    const unavailableRes = await app.request(
      `${APP_ORIGIN}/motion-api/games/game-cover-1/play/assets/cover.png?revision=999`,
    );
    assert.equal(unavailableRes.status, 503);
    assert.equal((await unavailableRes.json()).code, 'SERVICE_UNAVAILABLE');

    nextError = makeShelfError('conflict', 'Upstream storage conflict');
    const storageRes = await app.request(
      `${APP_ORIGIN}/motion-api/games/game-cover-1/play/cover.webp`,
    );
    assert.equal(storageRes.status, 502);
    assert.equal((await storageRes.json()).code, 'STORAGE_ERROR');
  });

  it('returns opengame:startup failed HTML instead of raw JSON for Studio iframe requests on missing game or invalid preview token (OPEND-6589)', async () => {
    const app = mountApp({
      read: async () => {
        throw makeShelfError('not_found', 'Object not found');
      },
    } as Pick<ShelfClient, 'read'>);

    const missingEntry = await app.request(
      `${APP_ORIGIN}/motion-api/games/missing-game/play/index.html?gameStartup=1`,
    );
    assert.equal(missingEntry.status, 404);
    assert.match(missingEntry.headers.get('content-type') ?? '', /text\/html/i);
    const missingBody = await missingEntry.text();
    assert.ok(missingBody.includes("type:'opengame:startup',state:'failed'"));
    assert.ok(!missingBody.includes('"error"'));

    const invalidTokenEntry = await app.request(
      `${APP_ORIGIN}/motion-api/games/game-cover-1/play/~t/expired.invalid/index.html?gameStartup=1`,
    );
    assert.equal(invalidTokenEntry.status, 401);
    assert.match(invalidTokenEntry.headers.get('content-type') ?? '', /text\/html/i);
    const invalidTokenBody = await invalidTokenEntry.text();
    assert.ok(invalidTokenBody.includes("type:'opengame:startup',state:'failed'"));
  });
});
