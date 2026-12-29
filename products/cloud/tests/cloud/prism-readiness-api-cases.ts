import { LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { healthPaths } from '../../gateway/health-paths.ts';
import type { createApiFixture as createFixture } from './api-integration.test.ts';

export function registerPrismReadinessCases(createApiFixture: typeof createFixture) {
  it('opts into public cards only for localized, unpaged lists on both game routes', async () => {
    const { app } = createApiFixture({ config: { AUTH_MODE: 'oidc' } });
    const legacy = await (await app.request('/cloud-api/games')).text();
    for (const path of ['/cloud-api/games', `${LEGACY_API_PREFIX}/games`]) {
      assert.equal(await (await app.request(path + '?view=cards')).text(), legacy);
      const response = await app.request(path + '?locale=en&view=cards');
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      const { games } = await response.json();
      assert.ok(games.length);
      assert.deepEqual(games.map((g: { id: string }) => g.id), JSON.parse(legacy).games.map((g: { id: string }) => g.id));
      assert.ok(games.every((g: object) => !('controls' in g) && !('description' in g)));
      assert.equal(await (await app.request(path)).text(), legacy);
    }
  });

  it('gates readiness but keeps liveness during a cold Prism startup', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
    const { app } = createApiFixture({
      config: {
        PRISM_CONTENT_ENV: 'dev',
        PRISM_PUBLIC_ORIGIN: 'https://cms.example.test',
        PRISM_CATALOG_READINESS_TIMEOUT_MS: '500',
      },
      deps: {
        checkDbHealth: async () => true,
        checkRedisHealth: async () => true,
        checkStorageHealth: async () => true,
      },
    });
    assert.equal((await app.request(healthPaths.live)).status, 200);
    assert.equal((await app.request(healthPaths.ready)).status, 503);
    t.mock.timers.tick(500);
    assert.equal((await app.request(healthPaths.ready)).status, 200);
  });
}
