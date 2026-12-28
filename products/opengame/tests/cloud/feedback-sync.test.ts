import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createLogger } from '../../src/infra/logger.ts';
import { createFeedbackSender, feedbackFields, type FeedbackForSync } from '../../src/services/feedback-feishu.ts';
import { syncNextFeedback } from '../../src/workers/feedback-sync.ts';

const config = {
  FEISHU_APP_ID: 'app', FEISHU_APP_SECRET: 'secret',
  FEISHU_FEEDBACK_APP_TOKEN: 'base', FEISHU_FEEDBACK_TABLE_ID: 'table',
};
const feedback: FeedbackForSync = {
  id: randomUUID(), message: 'Example', contact: 'Contact', source: 'ai_assistant', sourceDetail: null,
  createdAt: new Date('2026-08-01T00:00:00Z'), userId: 'account', userEmail: 'hello@example.invalid',
  userName: 'Name', plan: 'PRO', pagePath: '/studio', locale: 'en', regionProfile: 'global', distinctId: 'analytics',
};

test('Bitable maps existing columns only and leaves follow-up notes to the operator', () => {
  assert.deepEqual(feedbackFields(feedback), {
    '反馈内容': 'Example', '联系方式': 'Contact', '了解渠道': 'Google / AI', '其他渠道补充': '',
    '用户身份': '已登录用户', '用户 ID / 埋点 ID': 'account / analytics', '账号邮箱': 'hello@example.invalid',
    '用户名': 'Name', '当前套餐': 'pro', '来源页面': '/studio', '界面语言': 'en', '区域画像': '海外 (global)',
    '提交时间': feedback.createdAt.getTime(), '跟进状态': '待查看',
  });
  const guest = feedbackFields({ ...feedback, userId: null, source: null, regionProfile: 'cn' });
  assert.equal(guest['当前套餐'], undefined);
  assert.equal(guest['了解渠道'], undefined);
  assert.equal(guest['账号邮箱'], '');
  assert.equal(guest['用户名'], '');
  assert.equal(guest['用户身份'], '游客');
  assert.equal(guest['区域画像'], '国内 (cn)');
  assert.equal(guest['用户 ID / 埋点 ID'], 'analytics');
});

test('Bitable disables incomplete configuration and uses one UUIDv4 client_token across ambiguous creates', async () => {
  assert.equal(createFeedbackSender({ ...config, FEISHU_APP_SECRET: undefined }), undefined);
  const requests: string[] = [];
  const send = createFeedbackSender(config, async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.protocol, 'https:');
    assert.equal(url.host, 'open.feishu.cn');
    assert.equal(options?.method, 'POST');
    assert.equal(options?.redirect, 'error');
    if (url.pathname.endsWith('/internal')) {
      return Response.json({ code: 0, tenant_access_token: 'test-only', expire: 7200 });
    }
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer test-only');
    requests.push(url.searchParams.get('client_token')!);
    if (requests.length === 1) throw new Error('must not leak credentials');
    return Response.json({ code: 0, data: { record: { record_id: 'ok' } } });
  })!;
  assert.deepEqual(await send(feedback), { error: 'create_unavailable', ambiguous: true });
  assert.deepEqual(await send(feedback), { recordId: 'ok' });
  assert.deepEqual(requests, [feedback.id, feedback.id]);
});

test('Bitable validates business errors in HTTP 200 responses and does not log response details', async () => {
  let tokenRequests = 0;
  const send = createFeedbackSender(config, async input => {
    if (String(input).endsWith('/internal')) {
      tokenRequests++;
      return Response.json({ code: 0, tenant_access_token: 'test-only', expire: 7200 });
    }
    return Response.json({ code: 99991663, msg: 'sensitive data' });
  })!;
  assert.deepEqual(await send(feedback), { error: 'http_200_code_99991663', ambiguous: false });
  await send(feedback);
  assert.equal(tokenRequests, 2);
});

test('feedback claims are exclusive, reclaimable and fenced across retries', {
  skip: !process.env.OPENMOTION_TEST_DATABASE_URL,
}, async () => {
  const { createDbHandle } = await import('../../src/db/client.ts');
  const { runMigrations } = await import('../../src/db/migrate.ts');
  const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
  await runMigrations({ connectionString });
  const { db, pool, close } = createDbHandle({ connectionString, max: 1 });
  const logger = createLogger({ sink() {} });
  try {
    // A temp clone keeps this test isolated from other parallel integration tests.
    await pool.query('CREATE TEMP TABLE user_feedback (LIKE public.user_feedback INCLUDING ALL)');
    await pool.query(`INSERT INTO user_feedback (request_id, request_hash, message, client_type, locale, region_profile)
      VALUES (gen_random_uuid(), 'test', 'Example', 'cloud', 'en', 'global')`);
    const next = () => pool.query("UPDATE user_feedback SET next_retry_at = now() - interval '1 minute'");
    const row = async () => (await pool.query('SELECT * FROM user_feedback')).rows[0];
    const success = async () => ({ recordId: 'record' });
    const failure = async () => ({ error: 'create_unavailable', ambiguous: true });
    assert.equal(await syncNextFeedback(db, failure, logger), true);
    assert.equal((await row()).sync_status, 'retry');
    assert.equal(await syncNextFeedback(db, success, logger), false);
    await next();
    await syncNextFeedback(db, async () => {
      assert.equal(await syncNextFeedback(db, success, logger), false);
      await next();
      assert.equal(await syncNextFeedback(db, success, logger), true);
      return failure();
    }, logger);
    const synced = await row();
    assert.equal(synced.sync_status, 'synced');
    assert.equal(synced.sync_attempts, 3);
    assert.equal(synced.feishu_record_id, 'record');
    assert.ok(synced.synced_at);
    assert.equal(await syncNextFeedback(db, success, logger), false);
    await pool.query("UPDATE user_feedback SET sync_status = 'retry', sync_attempts = 3, next_retry_at = now()");
    await syncNextFeedback(db, failure, logger);
    await next();
    const authFailure = async () => ({ error: 'auth_unavailable', ambiguous: false });
    await syncNextFeedback(db, authFailure, logger);
    assert.equal((await row()).sync_status, 'unknown', 'a later auth outage cannot rule out a lost create response');
    await pool.query("UPDATE user_feedback SET sync_status = 'retry', sync_attempts = 4, next_retry_at = now(), last_sync_error = NULL");
    await syncNextFeedback(db, authFailure, logger);
    assert.equal((await row()).sync_status, 'failed');
    await next();
    assert.equal(await syncNextFeedback(db, success, logger), false);
  } finally {
    await close();
  }
});
