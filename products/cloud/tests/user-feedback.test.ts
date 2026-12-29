import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { gatewayFor } from '../gateway/service.ts';
import { forwardUserFeedback } from '../gateway/user-feedback.ts';
import { fixture } from './fixtures.ts';
import { transport } from './http.ts';

const origin = 'https://studio.example.test';
const endpoint = '/motion-api/user-feedback';
const draft = {
  requestId: randomUUID(), message: 'Test feedback', source: 'other', sourceDetail: 'documentation',
  contact: 'feedback@example.test', context: { clientType: 'local', locale: 'en', regionProfile: 'global', pagePath: '/studio' },
};
const options = () => ({
  accountId: async (): Promise<string | null> => 'app-user',
  verify: true, version: '0.1.0', signal: new AbortController().signal,
});

function configure(t: TestContext, url = origin) {
  const previous = process.env.OPENGAME_FEEDBACK_CLOUD_ORIGIN;
  process.env.OPENGAME_FEEDBACK_CLOUD_ORIGIN = url;
  t.after(() => {
    if (previous === undefined) delete process.env.OPENGAME_FEEDBACK_CLOUD_ORIGIN;
    else process.env.OPENGAME_FEEDBACK_CLOUD_ORIGIN = previous;
  });
}

test('standalone guest relay allowlists fields and returns only a Cloud receipt', t => fixture(async store => {
  configure(t);
  const feedbackId = randomUUID();
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ feedbackId, internal: 'private' }, { status: 201 }));
  const request = transport(store);
  const receipt = await request(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test', Cookie: 'om_session=invalid', DNT: '1' },
    body: JSON.stringify({
      ...draft, user: { id: 'forged' }, origin: 'https://invalid.example.test',
      context: { ...draft.context, clientType: 'cloud', pagePath: '/studio?token=private#secret', distinctId: 'forged-id' },
    }),
  });
  assert.equal(receipt.status, 201);
  assert.deepEqual(await receipt.json(), { feedbackId });
  assert.equal(upstream.mock.callCount(), 1);
  const [url, init] = upstream.mock.calls[0].arguments;
  assert.equal(url, origin + endpoint);
  assert.equal(init.redirect, 'error');
  assert.deepEqual(init.headers, { 'Content-Type': 'application/json', Origin: origin });
  const body = JSON.parse(init.body);
  assert.ok(body.context.appVersion);
  assert.deepEqual(body, { ...draft, context: { ...draft.context, appVersion: body.context.appVersion } });
}, false));

test('standalone signed-in users get a browser verification prompt before any outbound request', t => fixture(async store => {
  configure(t);
  const account = gatewayFor(store).account;
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.root, 'session.json'), JSON.stringify({ id: 'session' }));
  const prod = { user: { id: 'app-user' }, controlKey: 'local-control', controlKeyId: 'local-id', runtimeKey: 'local-runtime' };
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: { prod } }));
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.error());
  const response = await transport(store)(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft),
  });
  assert.equal(response.status, 428);
  assert.deepEqual(await response.json(), { code: 'VERIFY_CLOUD_ACCOUNT' });
  assert.equal(upstream.mock.callCount(), 0);
}, false));

test('PKCE handoff checks state and Cloud app user ID before forwarding a signed-in submission', async t => {
  configure(t);
  const loopback = globalThis.fetch;
  const feedbackId = randomUUID();
  const switches: Array<string | null> = [];
  let start!: URL;
  let badStateStatus: number | undefined;
  let callback!: Promise<Response>;
  const launch = async (url: string) => {
    start = new URL(url);
    switches.push(start.searchParams.get('switch'));
    const redirect = new URL(start.searchParams.get('redirect_uri')!);
    redirect.search = new URLSearchParams({ state: 'invalid', code: 'test-code' }).toString();
    badStateStatus = (await loopback(redirect)).status;
    redirect.searchParams.set('state', start.searchParams.get('state')!);
    callback = loopback(redirect);
    await callback;
  };
  let stale = false;
  const upstream = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === origin + '/auth/desktop/exchange') return Response.json({ ok: true }, { headers: { 'Set-Cookie': 'om_session=test-cloud; HttpOnly; Secure' } });
    if (url === origin + '/auth/me') return Response.json({ user: { appUserId: stale && !start.searchParams.has('switch') ? 'stale' : 'app-user' } });
    return Response.json({ feedbackId });
  });
  const result = await forwardUserFeedback(draft, { ...options(), launch });
  assert.deepEqual(result, { status: 200, body: { feedbackId } });
  assert.equal(badStateStatus, 400);
  assert.equal((await callback).status, 200);
  assert.equal(start.origin + start.pathname, origin + '/auth/desktop/start');
  assert.equal(start.searchParams.get('code_challenge_method'), 'S256');
  const calls = upstream.mock.calls.map(call => call.arguments);
  assert.deepEqual(calls.map(args => args[0]), ['/auth/desktop/exchange', '/auth/me', endpoint].map(p => origin + p));
  const exchange = JSON.parse(calls[0][1].body);
  assert.equal(exchange.redirectUri, start.searchParams.get('redirect_uri'));
  assert.equal(exchange.code, 'test-code');
  assert.equal(createHash('sha256').update(exchange.codeVerifier).digest('base64url'), start.searchParams.get('code_challenge'));
  assert.equal(calls[1][1].headers.cookie, 'om_session=test-cloud');
  assert.equal(calls[2][1].headers.cookie, 'om_session=test-cloud');
  assert.equal(calls[2][1].headers.Origin, origin);
  const wrongAccount = await forwardUserFeedback(draft, { ...options(), launch, accountId: async () => 'other-user' });
  assert.deepEqual(wrongAccount, { status: 409, body: { code: 'CLOUD_ACCOUNT_MISMATCH' } });
  assert.deepEqual(switches, [null, null, '1']);
  let reads = 0;
  const switched = await forwardUserFeedback(draft, { ...options(), launch, accountId: async () => ++reads === 1 ? 'app-user' : null });
  assert.equal(switched.status, 409);
  assert.equal(upstream.mock.calls.filter(call => call.arguments[0] === origin + endpoint).length, 1);
  stale = true;
  assert.equal((await forwardUserFeedback(draft, { ...options(), launch })).status, 200);
  assert.deepEqual(switches.slice(-2), [null, '1']);
  assert.equal(upstream.mock.calls.filter(call => call.arguments[0] === origin + endpoint).length, 2);
});

test('cancelling verification releases the listener and never resubmits as a guest', async t => {
  configure(t);
  const controller = new AbortController();
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.error());
  const result = await forwardUserFeedback(draft, { ...options(), signal: controller.signal, launch: async () => controller.abort() });
  assert.equal(result.status, 401);
  assert.equal((await forwardUserFeedback(draft, { ...options(), accountId: async () => null })).status, 409);
  assert.equal(upstream.mock.callCount(), 0);
});

test('invalid upstream settings, missing receipts and upstream failures produce errors without echoing sensitive text', async t => {
  configure(t, 'http://insecure.example.test');
  const guest = { ...options(), verify: false, accountId: async () => null };
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ private: 'secret' }));
  assert.equal((await forwardUserFeedback(draft, guest)).status, 502);
  assert.equal(upstream.mock.callCount(), 0);
  process.env.OPENGAME_FEEDBACK_CLOUD_ORIGIN = origin;
  assert.equal((await forwardUserFeedback(draft, guest)).status, 502);
  upstream.mock.mockImplementation(async () => Response.json({ error: 'secret' }, { status: 429 }));
  assert.deepEqual(await forwardUserFeedback(draft, guest), { status: 429, body: { code: 'FEEDBACK_REJECTED' } });
});

test('an incomplete local profile requires sign-in and never falls back to guest delivery', t => fixture(async store => {
  configure(t);
  const account = gatewayFor(store).account;
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: { prod: { user: { id: 'app-user' } } } }));
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.error());
  const result = await forwardUserFeedback(draft, { ...options(), accountId: () => account.feedbackAccountId() });
  assert.deepEqual(result, { status: 409, body: { code: 'LOCAL_ACCOUNT_UNAVAILABLE' } });
  assert.equal(upstream.mock.callCount(), 0);
}, false));
