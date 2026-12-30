import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { createLogger } from '../../src/infra/logger.ts';
import { createFeishuReviewRoutes } from '../../src/routes/html-community/feishu-review.ts';
import { config, payload, settings, signed } from './html-review.fixture.ts';

function assertWarning(logs: string[], reason: string | string[], details = {}) {
  assert.equal(logs.length, 1);
  const { ts, ...record } = JSON.parse(logs[0]!);
  assert.equal(new Date(ts).toISOString(), ts);
  assert.ok((Array.isArray(reason) ? reason : [reason]).includes(record.reason));
  assert.deepEqual(record, { level: 'warn', msg: 'html_review_callback_rejected', reason: record.reason, ...details });
}

test('Feishu rejection logs contain only fixed diagnostics and schema paths', async t => {
  t.mock.method(Date, 'now', () => Date.UTC(2022, 10, 14, 7, 53, 37));
  const logs: string[] = [];
  const logger = createLogger({ sink: (_, line) => logs.push(line) });
  let calls = 0;
  const route = createFeishuReviewRoutes(config, async () => { calls++; return 'accepted'; }, logger);
  const data = payload({ submissionId: randomUUID(), version: 'a'.repeat(64) }, randomUUID(), 'approved');
  const { event, header } = data;
  const check = async (request: RequestInit, reason: string | string[], details = {}) => {
    logs.length = 0;
    const response = await route.request('/feishu', request);
    assert.equal(response.status, 403);
    assert.equal(await response.text(), '');
    assertWarning(logs, reason, details);
    assert.equal(calls, 0);
  };

  const req = signed(data);
  const withHeaders = (overrides: Record<string, string>) => ({ ...req, headers: { ...req.headers, ...overrides } });
  await check({ ...req, headers: {} }, 'missing_signature');
  await check(withHeaders({ 'X-Lark-Request-Nonce': '' }), 'bad_nonce');
  await check(withHeaders({ 'X-Lark-Request-Timestamp': randomUUID() }), 'bad_signature', {
    timestampFormat: 'other', signatureFormat: 'hex_64', legacySignatureMatched: false,
  });
  const mismatch = (request: ReturnType<typeof signed>, timestampFormat: string, signature = '0'.repeat(64),
    signatureFormat = 'hex_64', legacySignatureMatched = false) =>
    check({ ...request, headers: { ...request.headers, 'X-Lark-Signature': signature } },
      'bad_signature', { timestampFormat, signatureFormat, legacySignatureMatched });
  for (const [timestamp, format] of [
    ['', 'empty'], ['1668412417000', 'digits_13'], ['1668412417000000', 'digits_16'],
    ['1668412417000000000', 'digits_19'], ['Monday, 14-Nov-22 15:53:37 UTC', 'rfc850_like'],
    ['2022-11-14T07:53:37Z', 'iso8601_like'], ['2022-11-14 15:53:37.123 +0860 CST', 'datetime_offset_alpha_zone'],
    ['2022-11-14 15:53:37.123 +0860 CST m=+0.123000000', 'datetime_offset_monotonic_alpha_zone'],
    ['2022-11-14 15:53:37 +0800 +09', 'datetime_offset_numeric_zone'],
    ['2022-11-14 15:53:37 +0800 -08 m=+1.000000000', 'datetime_offset_monotonic_numeric_zone'],
    ['2022-11-14 15:53:37 +0800 Asia/Shanghai', 'datetime_offset_other_zone'],
    ['2022-11-14 15:53:37 +0800 +8 m=-0.000000001', 'datetime_offset_monotonic_other_zone'],
    ['Mon, 14 Nov 2022 07:53:37 GMT', 'rfc1123_like'], [randomUUID(), 'other'],
  ]) {
    const request = signed(data, { timestamp });
    await check(request, 'bad_timestamp', { timestampFormat: format });
    await mismatch(request, format);
  }
  for (const [timestamp, timestampFormat] of [
    ['2022-11-14 15:43:37 +0800 CST', 'datetime_offset_alpha_zone'],
    ['2022-11-14 15:43:37 +0800 CST m=+123.456000000', 'datetime_offset_monotonic_alpha_zone'],
    ['2022-11-14 15:43:37 +0800 +08 m=+0.000000001', 'datetime_offset_monotonic_numeric_zone'],
    ['1668411817', 'digits_10'], ['Monday, 14-Nov-22 15:43:37 CST', 'rfc850_cst'],
  ]) {
    const request = signed(data, { timestamp });
    await check(request, 'expired_timestamp', { timestampFormat });
    await mismatch(request, timestampFormat);
  }
  await mismatch(req, 'digits_10', '', 'empty');
  await mismatch(req, 'digits_10', randomUUID(), 'other');
  await mismatch(req, 'digits_10', Buffer.from(randomUUID()).toString('base64'), 'base64_like');
  await mismatch(req, 'digits_10', 'a'.repeat(40), 'hex_40');
  const timestamp = 'Monday, 14-Nov-22 15:53:37 CST';
  const card = signed(data, { timestamp });
  const legacy = createHash('sha1').update(timestamp + card.headers['X-Lark-Request-Nonce'] + settings.token + card.body).digest('hex');
  await mismatch(card, 'rfc850_cst', legacy, 'hex_40', true);
  await mismatch({ ...card, body: card.body + '\n' }, 'rfc850_cst', legacy, 'hex_40');
  await check(signed(data, { plaintext: true }), 'bad_envelope');
  await check({ method: 'POST', body: randomUUID() }, 'bad_envelope');
  await check({ method: 'POST', body: JSON.stringify({ encrypt: randomUUID() }) }, 'bad_envelope');

  // A wrong key can fail during decryption or when parsing the resulting bytes.
  await check(signed(data, { wrongKey: true }), ['decrypt_failed', 'bad_payload']);

  const challenge = { type: 'url_verification', challenge: randomUUID(), token: settings.token };
  await check(signed({ ...challenge, [randomUUID()]: randomUUID() }), 'bad_shape');
  await check(signed({ ...challenge, token: randomUUID() }), 'token');
  await check(signed({ ...data, header: { ...header, token: randomUUID() } }), 'token');
  await check(signed({ ...data, header: { ...header, app_id: randomUUID() } }), 'app');
  await check(signed({ ...data, event: { ...event, context: { ...event.context, open_chat_id: randomUUID() } } }), 'chat');
  await check(signed({ ...data, event: {
    operator: {}, context: null, action: { value: JSON.stringify(event.action.value) },
  } }), 'bad_shape', { fields: ['event.operator.open_id', 'event.context', 'event.action.tag', 'event.action.value'] });
  await check(signed({ ...data, event: {
    ...event, action: { ...event.action, tag: randomUUID() },
  } }), 'bad_shape');

  logs.length = 0;
  assert.equal((await route.request('/feishu', signed(challenge))).status, 200);
  assert.deepEqual(logs, []);
  const visitor = signed({ ...data, event: { ...event, operator: { open_id: randomUUID() } } });
  const response = await route.request('/feishu', visitor);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /没有审核权限/);
  assertWarning(logs, 'reviewer');
  assert.equal(calls, 0);
});

test('signed card callbacks use the same review window across timestamp formats', async t => {
  const now = Date.UTC(2022, 10, 14, 7, 53, 37);
  t.mock.method(Date, 'now', () => now);
  const data = payload({ submissionId: randomUUID(), version: 'a'.repeat(64) }, randomUUID(), 'approved');
  const calls: string[] = [];
  const route = createFeishuReviewRoutes(config, async action => {
    calls.push(action.eventId);
    return 'accepted';
  }, { warn() {} });
  const post = (timestamp: string) => route.request('/feishu', signed(data, { timestamp }));
  for (const timestamp of [String(now / 1000), 'Monday, 14-Nov-22 15:53:37 CST',
    'Monday, 14-Nov-22 15:48:37 CST', 'Monday, 14-Nov-22 15:58:37 CST']) {
    assert.equal((await post(timestamp)).status, 200);
  }
  const request = signed(data, { timestamp: 'Monday, 14-Nov-22 15:53:37 CST' });
  const headers = new Headers(request.headers);
  headers.set('X-Lark-Request-Timestamp', String(now / 1000));
  assert.equal((await route.request('/feishu', { ...request, headers })).status, 403);
  headers.delete('X-Lark-Signature');
  assert.equal((await route.request('/feishu', { ...request, headers })).status, 403);
  for (const timestamp of ['Monday, 14-Nov-22 15:48:36 CST', 'Monday, 14-Nov-22 15:58:38 CST',
    'Sunday, 14-Nov-22 15:53:37 CST', 'Monday, 14-Nov-22 15:53:37 UTC',
    'Monday, 14-Nov-22 15:53:37 CST extra', 'Monday, 14-Nov-22 15:52:97 CST',
    'Monday, 45-Oct-22 15:53:37 CST', 'Monday, 14-Nov-22 15:53:60 CST', String(now), String(now / 1000) + '.0']) {
    assert.equal((await post(timestamp)).status, 403);
  }
  assert.deepEqual(calls, Array(4).fill(data.header.event_id));
});

test('card review outcomes preserve the response and log only fixed reasons', async () => {
  const data = payload({ submissionId: randomUUID(), version: 'a'.repeat(64) }, randomUUID(), 'approved');
  for (const [status, toast] of [
    ['expired', '已过期，请看新卡片'], ['processed', '已处理，请以首次结果为准'],
    ['invalid', '无效或重复的操作'], ['replay', '无效或重复的操作'], ['processing_error', '审核暂不可用，请重试'],
    ['accepted', '审核已完成'], ['refresh', '正在刷新预览，请稍后打开原卡片'],
  ] as const) {
    const logs: string[] = [];
    const logger = createLogger({ sink: (_, line) => logs.push(line) });
    const route = createFeishuReviewRoutes(config, async () => {
      if (status === 'processing_error') throw new Error(randomUUID());
      return status;
    }, logger);
    const response = await route.request('/feishu', signed(data));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).toast.content, toast);
    if (status === 'accepted' || status === 'refresh') assert.deepEqual(logs, []);
    else assertWarning(logs, status);
  }
});

test('a pending card still reports a later processing failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const logs: string[] = [];
  const logger = createLogger({ sink: (_, line) => logs.push(line) });
  const started = Promise.withResolvers<void>();
  const result = Promise.withResolvers<never>();
  const route = createFeishuReviewRoutes(config, () => {
    started.resolve();
    return result.promise;
  }, logger);
  const data = payload({ submissionId: randomUUID(), version: 'a'.repeat(64) }, randomUUID(), 'approved');
  const response = route.request('/feishu', signed(data));
  await started.promise;
  t.mock.timers.tick(2200);
  assert.match(await (await response).text(), /处理中/);
  assert.deepEqual(logs, []);
  result.reject(new Error(randomUUID()));
  await new Promise(resolve => setImmediate(resolve));
  assertWarning(logs, 'processing_error');
});

test('review callbacks honor numeric offsets and fractional seconds in Go timestamps', async t => {
  t.mock.method(Date, 'now', () => Date.UTC(2024, 1, 29, 16, 0, 0, 331));
  const data = payload({ submissionId: randomUUID(), version: 'a'.repeat(64) }, randomUUID(), 'approved');
  let calls = 0;
  const logs: string[] = [];
  const route = createFeishuReviewRoutes(config, async () => { calls++; return 'accepted'; },
    createLogger({ sink: (_, line) => logs.push(line) }));
  const post = (timestamp: string) => route.request('/feishu', signed(data, { timestamp }));
  const timestamp = '2024-03-01 00:00:00.331 +0800 CST m=+123.456000000';
  const valid = [
    timestamp, '2024-02-29 12:30:00.331000001 -0330 CST m=-0.000000001',
    '2024-02-29 21:45:00 +0545 NPT', '2024-02-29 16:00:00.3 +0000 UTC m=+1.000000000',
    '2024-02-29 15:55:00.331 +0000 UTC', '2024-02-29 16:05:00.331 +0000 UTC',
    '2024-03-01 00:00:00 +0800 +08 m=+9223372036.854775807',
    '2024-03-01 00:00:00.1 +0800 +0800 m=-9223372036.854775808',
    '2024-02-29 21:45:00.331 +0545 +0545 m=+0.000000000',
    '2024-02-29 12:30:00 -0330 -0330', '2024-02-29 13:00:00 -0300 -03',
  ];
  for (const time of valid) assert.equal((await post(time)).status, 200);
  assert.equal(calls, valid.length);
  assert.deepEqual(logs, []);
  const changed = signed(data, { timestamp });
  changed.headers['X-Lark-Request-Timestamp'] = timestamp.replace('+123.456', '+123.457');
  assert.equal((await route.request('/feishu', changed)).status, 403);
  assertWarning(logs, 'bad_signature', {
    timestampFormat: 'datetime_offset_monotonic_alpha_zone', signatureFormat: 'hex_64', legacySignatureMatched: false,
  });
  for (const time of ['2024-02-29 15:55:00.330999999 +0000 UTC', '2024-02-29 16:05:00.331000001 +0000 UTC']) {
    logs.length = 0;
    assert.equal((await post(time)).status, 403);
    assertWarning(logs, 'expired_timestamp', { timestampFormat: 'datetime_offset_alpha_zone' });
  }
  for (const time of [
    '2024-02-30 00:00:00 +0800 CST', '2024-02-29 24:00:00 +0800 CST',
    '2024-02-29 23:59:60 +0800 CST', '2024-03-01 00:00:00 +2400 CST',
    '2024-03-01 00:00:00 +0760 CST', '2024-03-01 00:00:00.1234567890 +0800 CST',
    '2024-03-01 00:00:00 +0800', '2024-03-01 00:00:00 +0800 CST m=1.2',
    ...['+09', '-08', '+0815', '+0800x', '+8', 'Asia/Shanghai', 'local'].map(zone => '2024-03-01 00:00:00 +0800 ' + zone),
    '2024-02-29 21:45:00 +0545 +05', '2024-02-29 21:45:00 +0545 +0530',
    ...['0', '100', '123000000'].map(fraction => '2024-03-01 00:00:00.' + fraction + ' +0800 CST'),
    ...['+1', '-0.1', '+123.456', '+00001.123456789', '1.123456789', '-0.000000000',
      '+1.0000000000', '+9223372036.854775808', '-9223372036.854775809',
    ].map(reading => '2024-03-01 00:00:00 +0800 CST m=' + reading),
    timestamp + ' suffix', timestamp + '.', timestamp.replace(' +0800', '  +0800'),
  ]) {
    logs.length = 0;
    assert.equal((await post(time)).status, 403);
    assert.equal(JSON.parse(logs[0]!).reason, 'bad_timestamp');
  }
  assert.equal(calls, valid.length);
});
