import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createBrowserSession, SESSION_COOKIE_NAME } from '../../src/auth/index.ts';
import type { Fixture } from './legacy-host-handoff.test.ts';

export function registerConsoleLogoutCases(
  createFixture: () => Promise<Fixture>,
  signedIn: (f: Fixture, token: string) => Promise<string | null>,
  headers: Record<string, string>,
) {
  it('ODSM-071 refuses a logout pinned to A after Studio switches to B', async () => {
    const f = await createFixture();
    const userA = await f.user('A');
    const userB = await f.user('B');
    const a = await createBrowserSession(f.store, userA);
    const b = await createBrowserSession(f.store, userB);
    const response = await f.app.request('/studio/auth/logout', {
      method: 'POST',
      headers: {
        ...headers,
        cookie: SESSION_COOKIE_NAME + '=' + b.token,
        'X-Expected-App-User-Id': 'app_A',
      },
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { ok: false, code: 'ACCOUNT_MISMATCH' });
    assert.equal(response.headers.has('set-cookie'), false);
    assert.equal(await signedIn(f, a.token), userA.userId);
    assert.equal(await signedIn(f, b.token), userB.userId);
    assert.deepEqual(f.stoppedPilotSessions, []);
  });

  it('ODSM-073 returns 200 no_session without repeating revocation when the logout response is lost', async () => {
    const f = await createFixture();
    const session = await createBrowserSession(f.store, await f.user());
    const logout = () => f.app.request('/studio/auth/logout', {
      method: 'POST',
      headers: {
        ...headers,
        cookie: SESSION_COOKIE_NAME + '=' + session.token,
        'X-Expected-App-User-Id': 'usr_app_1',
      },
    });
    // The server committed the first request, but the browser never received Set-Cookie.
    assert.equal((await logout()).status, 200);
    assert.equal(await signedIn(f, session.token), null);
    assert.deepEqual(f.stoppedPilotSessions, [session.tokenHash]);
    const retry = await logout();
    assert.equal(retry.status, 200);
    assert.deepEqual(await retry.json(), { ok: true, status: 'no_session' });
    assert.equal(retry.headers.has('set-cookie'), false);
    assert.equal(await signedIn(f, session.token), null);
    assert.deepEqual(f.stoppedPilotSessions, [session.tokenHash]);
  });
}
