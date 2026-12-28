import assert from 'node:assert/strict';
import { it } from 'node:test';
import { OidcService } from '../../src/auth/oidc.ts';
import type { createApiFixture } from './api-integration.test.ts';

export function registerAuthCacheCases(createFixture: typeof createApiFixture, product: string) {
  it('prevents storage of auth responses without changing public metadata caching', async t => {
    const { app, config } = createFixture({ config: {
      APP_PRODUCT: product,
      AUTH_MODE: 'oidc',
      OPENDESIGN_INTERNAL_API_TOKEN: 'fixture-only',
      OPENDESIGN_ONE_TAP_INTERNAL_URL: 'http://127.0.0.1:9999',
      OPENDESIGN_ONE_TAP_INTERNAL_TOKEN: 'fixture-only',
    } });
    const login = t.mock.method(OidcService.prototype, 'startLogin', async () => ({
      authorizationUrl: config.OIDC_ISSUER + '/authorize', state: 'state', txCookieValue: 'fixture',
    }));
    for (const [path, status, init, expected] of [
      ['/auth/me', 401],
      ['/auth/login', 302],
      ['/auth/callback?error=login_required', 302],
      ['/auth/logout', 200, { method: 'POST', headers: { Origin: config.APP_PUBLIC_ORIGIN } }],
      ['/auth/logout', 403, { method: 'POST' }],
      ['/auth/one-tap/challenge', 403, { method: 'POST' }],
      ['/auth/session', 200, undefined, 'private, no-store'],
      ['/.well-known/oauth-protected-resource', 200, undefined, 'public, max-age=300'],
    ] as const) {
      await t.test(path + ' ' + status, async () => {
        const response = await app.request(path, init);
        assert.equal(response.status, status);
        assert.equal(response.headers.get('Cache-Control'), expected ?? 'no-store');
      });
    }
    login.mock.mockImplementation(async () => { throw new Error('Login unavailable'); });
    const failure = await app.request('/auth/login');
    assert.equal(failure.status, 500);
    assert.equal(failure.headers.get('Cache-Control'), 'no-store');
  });
}
