import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Hono } from 'hono';
import {
  createAuthMiddleware, createBrowserSession, InMemoryAuthStore, SESSION_COOKIE_NAME, type AuthEnv,
} from '../../src/auth/index.ts';
import { createDb, createDbPool } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { WindowedRateLimiter } from '../../src/infra/request-rate-limit.ts';
import { createFeedbackStore, createUserFeedbackRoutes } from '../../src/routes/user-feedback.ts';

const origin = 'https://studio.example.test';
const path = '/motion-api/user-feedback';
const draft = {
  requestId: randomUUID(), message: ' Test feedback ', source: 'other', sourceDetail: 'Other channel',
  context: {
    clientType: 'cloud', locale: 'zh-CN', regionProfile: 'cn', pagePath: '/studio?token=secret#private',
    deviceId: 'device', distinctId: 'device',
  },
};

async function fixture(
  save?: ReturnType<typeof createFeedbackStore>,
  amrIdentity?: Parameters<typeof createUserFeedbackRoutes>[0]['amrIdentity'],
) {
  const config = parseConfig({
    NODE_ENV: 'test', APP_PUBLIC_ORIGIN: origin, AUTH_MODE: 'oidc', MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://localhost/test', REDIS_URL: 'redis://localhost:6379',
    OIDC_ISSUER: 'https://idp.example.test', OIDC_CLIENT_ID: 'test', OIDC_CLIENT_SECRET: 'test',
    SESSION_SECRET: '0'.repeat(32),
  });
  const store = new InMemoryAuthStore();
  const { user, workspace } = store.seedWorkspace({});
  user.appUserId = 'verified-account';
  const session = await createBrowserSession(store, { userId: user.id, workspaceId: workspace.id });
  const signedIn = { cookie: SESSION_COOKIE_NAME + '=' + session.token };
  const rows: Parameters<ReturnType<typeof createFeedbackStore>>[0][] = [];
  const app = new Hono<AuthEnv>();
  app.route(path, createUserFeedbackRoutes({
    authenticate: createAuthMiddleware({ config, store }), authStore: store, amrIdentity,
    trustProxyHops: 1, limiter: new WindowedRateLimiter(),
    save: save ?? (async (row) => {
      rows.push(row);
      return { feedbackId: randomUUID(), created: true };
    }),
  }));
  const post = (body: unknown, headers: Record<string, string> = {}) => app.request(origin + path, {
    method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { post, rows, signedIn, user };
}

test('feedback: accepts guests and signed-in users, strips sensitive URL parts and respects tracking opt-out', async () => {
  const { post, rows, signedIn } = await fixture();
  assert.equal((await post(draft)).status, 201);
  assert.equal(rows[0]!.message, 'Test feedback');
  assert.equal(rows[0]!.pagePath, '/studio');
  assert.equal(rows[0]!.userId, null);
  assert.equal(rows[0]!.distinctId, 'device');
  assert.equal((await post({ ...draft, requestId: randomUUID() }, signedIn)).status, 201);
  assert.equal(rows[1]!.userId, 'verified-account');
  assert.equal(rows[1]!.userEmail, 'user@example.com');
  assert.equal(rows[1]!.userName, 'Test User');
  assert.equal(rows[1]!.plan, 'pro');
  assert.equal(rows[1]!.distinctId, 'verified-account');
  assert.equal((await post({ ...draft, requestId: randomUUID() }, { 'sec-gpc': '1' })).status, 201);
  assert.equal(rows[2]!.deviceId, null);
  assert.equal(rows[2]!.distinctId, null);
  const local = { ...draft.context, clientType: 'local', distinctId: 'installation' };
  assert.equal((await post({ ...draft, context: local, requestId: randomUUID() }, signedIn)).status, 201);
  assert.equal(rows[3]!.distinctId, 'installation');
  assert.equal(rows[3]!.userId, 'verified-account');
});

test('feedback: resolve the current tier by verified app user ID even when the local profile is empty', async () => {
  const ids: string[] = [];
  const { post, rows, signedIn, user } = await fixture(undefined, {
    async lookupBillingPlanTier(id) {
      ids.push(id);
      if (ids.length === 1) return 'plus';
      if (ids.length === 2) return 'unknown';
      throw new Error('billing unavailable');
    },
  });
  user.planTier = null;
  assert.equal((await post(draft)).status, 201);
  assert.deepEqual(ids, []);
  assert.equal(rows[0]!.plan, null);
  assert.equal((await post({ ...draft, requestId: randomUUID() }, signedIn)).status, 201);
  assert.equal(rows[1]!.plan, 'plus');
  user.planTier = 'free';
  for (const i of [2, 3]) {
    assert.equal((await post({ ...draft, requestId: randomUUID() }, signedIn)).status, 201);
    assert.equal(rows[i]!.plan, 'free');
  }
  assert.deepEqual(ids, Array(3).fill('verified-account'));
});

test('feedback: rejects forged identity, bad credentials, cross-origin session writes and invalid data before saving', async () => {
  const { post, rows, signedIn } = await fixture();
  assert.equal((await post(draft, { cookie: SESSION_COOKIE_NAME + '=expired' })).status, 401);
  assert.equal((await post(draft, { authorization: 'Bearer invalid' })).status, 401);
  assert.equal((await post(draft, { ...signedIn, origin: 'https://other.example.test' })).status, 403);
  assert.equal((await post(draft, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post({ ...draft, message: 'x'.repeat(20_000) })).status, 413);
  for (const fields of [
    { user: { isGuest: false } }, { userId: 'forged' }, { message: '\t' }, { message: 'x'.repeat(1001) },
    { contact: 'x'.repeat(121) }, { source: 'invalid' }, { source: 'github', sourceDetail: 'invalid' },
    { requestId: 'bad' }, { context: { ...draft.context, pagePath: '//attacker.example.test' } },
  ]) assert.equal((await post({ ...draft, ...fields })).status, 400);
  assert.equal(rows.length, 0);
});

test('feedback: separate guest IP and authenticated user limits', async () => {
  const { post, signedIn } = await fixture();
  for (const [limit, headers] of [[5, {}], [10, signedIn]] as const) {
    for (let i = 0; i < limit; i++) {
      assert.equal((await post({ ...draft, requestId: randomUUID() }, headers)).status, 201);
    }
    assert.equal((await post(draft, headers)).status, 429);
  }
  assert.equal((await post(draft, { 'x-forwarded-for': '192.0.2.1' })).status, 201);
});

test('feedback: save failure never reports success or echoes sensitive parameters', async () => {
  const { post } = await fixture(async () => { throw new Error('SQL parameters: private'); });
  const response = await post(draft);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { code: 'FEEDBACK_UNAVAILABLE' });
});

const url = process.env.OPENMOTION_TEST_DATABASE_URL;
test('feedback: concurrent retries persist one pending row and conflicting reuse never changes it', { skip: !url }, async () => {
  await runMigrations({ connectionString: url! });
  const pool = createDbPool({ connectionString: url!, max: 1 });
  try {
    await pool.query('CREATE TEMP TABLE user_feedback (LIKE public.user_feedback INCLUDING ALL)');
    const { post, signedIn } = await fixture(createFeedbackStore(createDb(pool)));
    const receipts = await Promise.all([post(draft), post(draft)]);
    assert.deepEqual(receipts.map((r) => r.status).sort(), [200, 201]);
    const [first, second] = await Promise.all(receipts.map((r) => r.json()));
    assert.deepEqual(first, second);
    assert.equal((await post({ ...draft, message: 'Different' })).status, 409);
    assert.equal((await post(draft, signedIn)).status, 409);
    const { rows } = await pool.query('SELECT id, message, sync_status FROM user_feedback');
    assert.deepEqual(rows, [{ id: first.feedbackId, message: 'Test feedback', sync_status: 'pending' }]);
  } finally {
    await pool.end();
  }
});
