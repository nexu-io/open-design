import assert from 'node:assert/strict';
import { it } from 'node:test';
import { healthPaths } from '../../gateway/health-paths.ts';
import type { createApiFixture as createFixture } from './api-integration.test.ts';

export function registerPrismReadinessCases(createApiFixture: typeof createFixture) {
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
