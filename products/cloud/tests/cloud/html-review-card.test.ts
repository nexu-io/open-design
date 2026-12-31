import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import communityCopy from '../../shared/localized-html-community-copy.json' with { type: 'json' };
import { createHarness } from './html-community.fixture.ts';
import { createCardSender, pendingCard, resultCard, reviewSettings } from '../../src/services/html-community/review-card.ts';
import { seoVersion } from '../../src/services/html-community/seo-review.ts';
import { reviewerPreviewRoutes } from '../../src/routes/html-community/reviewer-preview.ts';
import { createFeishuReviewRoutes } from '../../src/routes/html-community/feishu-review.ts';
import { cardButtons, author, bundle, config, fakeFeishu, payload, reviewerA, reviewerB, settings, signed, previewLink } from './html-review.fixture.ts';

test('manual submissions bypass the outbox without Feishu credentials', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const jobs: unknown[] = [];
  h.store.enqueueReviewCard = async (...args) => { jobs.push(args); };
  assert.equal(reviewSettings({}), undefined);
  const { submission } = await h.service.uploadAndDeploy(author, bundle);
  const version = seoVersion(submission);
  assert.deepEqual(jobs, []);
  const preview = 'https://preview.example.invalid/review';
  const content = JSON.stringify(pendingCard(submission, preview));
  for (const text of [submission.title, author.displayName, communityCopy.categoryLabels['zh-CN'][submission.category], version, preview, '通过', '拒绝', '下架']) {
    assert.ok(content.includes(text));
  }
  assert.ok(!content.includes(submission.shareUrl));
  await h.service.withdrawSubmission(author, submission.id);
  assert.equal(jobs.length, 0);
  const stale = await h.service.moderateReviewCard(h.store, {
    submissionId: submission.id, version, actorId: 'reviewer', decision: 'approved',
  });
  assert.equal(stale, null);
});

test('review cards name the work, the reviewer and the Beijing time in every state', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(author, bundle);
  const warnings = Array.from({ length: 5 }, (_, index) => 'Warning ' + index);
  const pending = JSON.stringify(pendingCard({ ...submission, preflight: { ...submission.preflight!, warnings } }, 'https://preview.example.invalid/review'));
  assert.ok(pending.includes('Warning 2') && !pending.includes('Warning 3') && pending.includes('还有 2 条提醒'));
  const target = { submissionId: submission.id, version: seoVersion(submission) };
  const approvedSnapshot = { revision: submission.snapshotRevision!, entryPath: submission.entryPath! };
  const at = Date.UTC(2026, 11, 29, 16, 5);
  for (const [decision, title] of [['approved', '作品已通过'], ['rejected', '作品未通过'], ['taken_down', '作品已下架']] as const) {
    const content = JSON.stringify(resultCard(target, { decision, actorId: reviewerA, at, approvedSnapshot, work: submission }));
    for (const part of [title, submission.title, '12 月 30 日 00:05']) assert.ok(content.includes(part), part);
    assert.ok(content.includes('"tag":"person"') && content.includes(reviewerA));
    if (decision === 'approved') {
      const original = cardButtons(pending).find(button => button.text.content === '下架')!;
      assert.deepEqual(cardButtons(content), [{
        ...original, type: 'danger',
        behaviors: [{ type: 'callback', value: { ...target, decision: 'taken_down', fromApproved: true } }],
      }]);
    } else assert.ok(!content.includes('"behaviors"'));
  }
  const expired = JSON.stringify(resultCard(target, { decision: 'expired', actorId: '', at }));
  assert.deepEqual(cardButtons(expired), []);
  assert.ok(expired.includes(submission.id) && expired.includes('已过期') && !expired.includes('"tag":"person"'));
});

test('automatic approval skips review cards', async t => {
  const h = await createHarness({ autoApproveEnabled: true, reviewConfig: config });
  t.after(h.cleanup);
  h.store.enqueueReviewCard = async () => { assert.fail('automatic approval enqueued a card'); };
  const { submission } = await h.service.uploadAndDeploy(author, bundle);
  assert.equal(submission.moderationStatus, 'approved');
});

test('callbacks require current authenticated ciphertext and the correct application context', async () => {
  const route = createFeishuReviewRoutes(config, async () => { assert.fail('unexpected moderation'); });
  const data = payload({ submissionId: 'item', version: 'a'.repeat(64) }, 'message', 'approved');
  const invalid = signed(data);
  invalid.headers['X-Lark-Signature'] = '0'.repeat(64);
  for (const req of [invalid, signed(data, { seconds: -600 }), signed(data, { seconds: 600 }),
    signed(data, { plaintext: true }), signed(data, { wrongKey: true }),
    signed({ ...data, header: { ...data.header, token: randomUUID() } }),
    signed({ ...data, header: { ...data.header, app_id: randomUUID() } }),
    signed({ ...data, event: { ...data.event, context: { ...data.event.context, open_chat_id: randomUUID() } } }),
    signed({ ...data, event: { ...data.event, action: { tag: 'button', value: { ...data.event.action.value, decision: 'featured' } } } }),
  ]) assert.equal((await route.request('/feishu', req)).status, 403);
  const challenge = randomUUID();
  const request = signed({ type: 'url_verification', challenge, token: settings.token });
  assert.deepEqual(await (await route.request('/feishu', request)).json(), { challenge });
  const disabled = createFeishuReviewRoutes({ ...config, FEISHU_HTML_REVIEW_OPEN_IDS: '' }, async () => 'invalid');
  assert.equal((await disabled.request('/feishu', request)).status, 404);
});

function verificationOnly() {
  const calls: unknown[] = [];
  const route = createFeishuReviewRoutes(config, async action => {
    calls.push(action);
    return 'accepted';
  });
  return async (request: RequestInit) => {
    const response = await route.request('/feishu', request);
    assert.deepEqual(calls, []);
    return response;
  };
}

function withoutSignature(request: ReturnType<typeof signed>) {
  return { ...request, headers: { 'Content-Type': 'application/json' } };
}

test('address verification returns only the requested challenge', async () => {
  const post = verificationOnly();
  const challenge = randomUUID();
  const request = signed({ type: 'url_verification', challenge, token: settings.token });
  for (const req of [withoutSignature(request), request]) {
    const response = await post(req);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { challenge });
  }
});

test('address verification validates the complete request', async () => {
  const post = verificationOnly();
  const data = { type: 'url_verification', challenge: randomUUID(), token: settings.token };
  const card = payload({ submissionId: 'item', version: 'a'.repeat(64) }, 'message', 'approved');
  for (const req of [
    signed({ ...data, token: randomUUID() }), signed(data, { plaintext: true }), signed(data, { wrongKey: true }),
    signed({ ...data, type: 'other' }), signed({ ...data, action: card.event.action }),
    signed({ ...data, event: card.event }), signed({ ...data, ...card }),
  ]) {
    assert.equal((await post(withoutSignature(req))).status, 403);
    assert.equal((await post(req)).status, 403);
  }
  for (const signature of ['', '0'.repeat(64)]) {
    const req = signed(data);
    req.headers['X-Lark-Signature'] = signature;
    assert.equal((await post(req)).status, 403);
  }
});

for (const kind of ['incomplete', 'invalid', 'expired'] as const) {
  test('review actions reject ' + kind + ' request metadata', async () => {
    const post = verificationOnly();
    const data = payload({ submissionId: 'item', version: 'a'.repeat(64) }, 'message', 'approved');
    const req = signed(data, { seconds: kind === 'expired' ? -600 : 0 });
    if (kind === 'invalid') req.headers['X-Lark-Signature'] = '0'.repeat(64);
    assert.equal((await post(kind === 'incomplete' ? withoutSignature(req) : req)).status, 403);
  });
}

test('slow persistence returns a pending toast within the callback deadline', async () => {
  const route = createFeishuReviewRoutes(config, () => new Promise(() => {}));
  const request = signed(payload({ submissionId: 'item', version: 'a'.repeat(64) }, 'message', 'approved'));
  const start = performance.now();
  const response = await route.request('/feishu', request);
  assert.ok(performance.now() - start < 3000);
  assert.match(await response.text(), /处理中/);
});

test('a memory store and local sender bind review decisions to the current version', async t => {
  const previewOrigin = 'https://preview.example.org';
  const h = await createHarness({ reviewConfig: config });
  t.after(h.cleanup);
  h.app.route('/html-review', reviewerPreviewRoutes(h.service, 0));
  const fake = await fakeFeishu(t);
  const send = createCardSender(settings, h.service.createReviewerPreviewUrl, fake.transport);
  const { submission } = await h.service.uploadAndDeploy(author, bundle);
  const target = { submissionId: submission.id, version: seoVersion(submission) };
  const job = { ...target, id: randomUUID(), lease: randomUUID(), screeningHint: null, status: 'sending', attempts: 1, nextAttemptAt: new Date(),
    messageId: null, result: null, uncertainSince: null };
  const sent = await send(job, submission);
  assert.equal(sent.status, 'sent');
  const link = previewLink(fake.requests[0].content);
  const open = () => h.app.request(link.origin + link.pathname + '/open', {
    headers: { authorization: 'Bearer ' + link.hash.slice(1) },
  });
  const exchange = await open();
  assert.equal(exchange.status, 200);
  const { prefix, entry } = await exchange.json();
  const file = await h.app.request(previewOrigin + prefix + entry, {
    headers: { cookie: exchange.headers.get('set-cookie')!.split(';')[0]! },
  });
  assert.equal(file.status, 200);
  assert.match(await file.text(), /Orbit/);
  assert.deepEqual(await h.store.listPublicSubmissions(), []);
  const log: string[] = [];
  h.store.appendModerationLog = async input => { log.push(input.actorId); };
  const results = await Promise.all([reviewerA, reviewerB].map(actorId =>
    h.service.moderateReviewCard(h.store, { ...target, actorId, decision: 'approved' })));
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(log.length, 1);
  assert.equal(await h.service.moderateReviewCard(h.store, { ...target, actorId: reviewerB, decision: 'taken_down' }), null);
  assert.equal((await open()).status, 403);
  assert.equal((await h.store.listPublicSubmissions())[0]?.id, submission.id);
  assert.deepEqual(await send(job, await h.store.getSubmission(submission.id)), { status: 'closed' });
  assert.equal(fake.requests.length, 1);
});

for (const [name, list] of [
  ['empty', ''], ['mixed', settings.reviewers.values().next().value + ',invalid'],
  ['empty element', config.FEISHU_HTML_REVIEW_OPEN_IDS + ','], ['invalid suffix', 'ou_' + 'z'.repeat(32)],
] as const) {
  test('review configuration rejects the entire ' + name + ' reviewer list with one redacted warning', () => {
    const warnings: string[] = [];
    const parsed = reviewSettings({ ...config, FEISHU_HTML_REVIEW_OPEN_IDS: list }, { warn: (...args) => warnings.push(JSON.stringify(args)) });
    assert.equal(Boolean(parsed), false);
    assert.equal(warnings.length, 1);
    assert.ok(!list || !warnings[0].includes(list));
    for (const value of [settings.secret, settings.token, ...settings.reviewers]) assert.ok(!warnings[0].includes(value));
  });
}

test('valid reviewer lists enable review only with a complete isolated preview configuration', () => {
  const warnings: string[] = [];
  const parsed = reviewSettings(config, { warn: message => warnings.push(message) });
  assert.deepEqual([...parsed!.reviewers], config.FEISHU_HTML_REVIEW_OPEN_IDS.split(', '));
  assert.deepEqual(warnings, []);
  for (const key of Object.keys(config)) {
    // Account mappings gate decisions, not delivery or preview.
    const delivery = key === 'HTML_COMMUNITY_REVIEWER_ACCOUNTS';
    assert.equal(Boolean(reviewSettings({ ...config, [key]: undefined })), delivery, key);
  }
  assert.equal(Boolean(reviewSettings({ ...config, PREVIEW_PUBLIC_ORIGIN: config.APP_PUBLIC_ORIGIN })), false);
});

test('an approved card without a complete target cannot take down a listing', async t => {
  const h = await createHarness({ reviewConfig: config });
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(author, bundle);
  const target = { submissionId: submission.id, version: seoVersion(submission) };
  assert.ok(await h.service.moderateReviewCard(h.store, { ...target, actorId: reviewerA, decision: 'approved' }));
  const approvedSnapshot = { revision: submission.snapshotRevision!, entryPath: submission.entryPath! };
  assert.equal(await h.service.moderateReviewCard(h.store, {
    ...target, actorId: reviewerB, decision: 'taken_down', approvedSnapshot,
  }), null);
  assert.equal((await h.store.getSubmission(submission.id))?.moderationStatus, 'approved');
});
