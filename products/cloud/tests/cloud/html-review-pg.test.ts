import assert from 'node:assert/strict';
import test from 'node:test';
import { seoVersion } from '../../src/services/html-community/seo-review.ts';
import { cardButtons, author, bundle, config, payload, pgOnly, pgReview, reviewerA, reviewerB, signed, decisionValue, previewLink } from './html-review.fixture.ts';

function cardClick(data: unknown, nonce?: string, now = Date.now()) {
  const local = new Date(now + 8 * 3_600_000).toISOString().slice(0, -1).replace('T', ' ');
  const wall = local.replace(/\.?0+$/, '');
  return signed(data, { timestamp: wall + ' +0800 +08 m=+123.456789012', nonce });
}

for (const decision of ['approved', 'rejected', 'taken_down'] as const) {
  test('PostgreSQL delivers once and records the authenticated ' + decision + ' decision', pgOnly, async t => {
    const h = await pgReview(t);
    const { submission } = await h.service.uploadAndDeploy(author, bundle);
    const target = { submissionId: submission.id, version: seoVersion(submission) };
    await h.store.enqueueReviewCard(submission.id, target.version, false);
    assert.deepEqual((await Promise.all([h.next(), h.next()])).sort(), [false, true]);
    assert.deepEqual(h.previews, [target]);
    assert.equal(h.requests.length, 1);
    assert.equal((await h.retry(target)).status, 409);
    const message = h.messages.get(h.requests[0].uuid)!;
    assert.deepEqual(decisionValue(h.requests[0].content, decision), { ...target, decision });
    const data = payload(target, message, decision);
    const invalid = cardClick(data);
    invalid.headers['X-Lark-Signature'] = '0'.repeat(64);
    for (const request of [invalid, cardClick(data, undefined, Date.now() - 301_000)]) {
      assert.equal((await h.callbacks.request('/feishu', request)).status, 403);
    }
    assert.match(await h.post(cardClick(payload(target, message, decision, 'visitor'))), /没有审核权限/);
    assert.deepEqual(await h.logs(), []);
    assert.equal((await h.store.getSubmission(submission.id))?.moderationStatus, 'pending');
    const request = cardClick(data);
    assert.match(await h.post(request), /审核已完成/);
    assert.match(await h.post(request), /已处理/);
    assert.match(await h.post(cardClick(payload(target, message, 'rejected', reviewerB))), /已处理/);
    assert.deepEqual(await h.logs(), [{ actor_id: reviewerA, decision }]);
    assert.equal((await h.store.getSubmission(submission.id))?.moderationStatus, decision);
    assert.equal((await h.store.listPublicSubmissions()).length, decision === 'approved' ? 1 : 0);
    assert.equal(await h.next(), true);
    assert.equal(await h.next(), false);
    assert.equal(h.requests[1].path, '/open-apis/im/v1/messages/' + message);
    assert.equal(h.requests[1].method, 'PATCH');
    const title = { approved: '作品已通过', rejected: '作品未通过', taken_down: '作品已下架' }[decision];
    assert.equal(JSON.parse(h.requests[1].content).header.title.content, title);
    assert.ok(h.requests[1].content.includes(reviewerA));
    assert.match(h.requests[1].content, /\d+ 月 \d+ 日 \d\d:\d\d/);
    assert.ok(h.requests[1].content.includes(submission.title));
    if (decision === 'approved') {
      assert.equal(cardButtons(h.requests[1].content).length, 1);
      assert.deepEqual(decisionValue(h.requests[1].content, 'taken_down'), { ...target, decision: 'taken_down', fromApproved: true });
    } else assert.ok(!h.requests[1].content.includes('callback'));
    assert.equal(h.tokens(), 1);
  });
}

test('an old card never shows a title saved after the reviewed version', pgOnly, async t => {
  const rename = async (h: Awaited<ReturnType<typeof pgReview>>, id: string, title: string) => {
    const current = (await h.store.getSubmission(id))!;
    await h.store.upsertSubmission({ ...current, expected: current, title, visibility: 'private', updatedAt: current.updatedAt + 1 });
  };
  const hidden = 'Unreleased private name';

  const expired = await pgReview(t);
  const first = (await expired.service.uploadAndDeploy(author, bundle)).submission;
  await expired.next();
  await rename(expired, first.id, hidden);
  const oldCard = expired.messages.get(expired.requests[0].uuid)!;
  await expired.post(cardClick(payload(expired.previews[0], oldCard, 'approved')));
  await expired.next();
  assert.ok(expired.requests[1].content.includes('已过期') && expired.requests[1].content.includes(first.id));
  assert.ok(!expired.requests[1].content.includes(hidden));

  const decided = await pgReview(t);
  const second = (await decided.service.uploadAndDeploy(author, bundle)).submission;
  await decided.next();
  await decided.post(cardClick(payload(decided.previews[0], decided.messages.get(decided.requests[0].uuid)!, 'rejected')));
  await rename(decided, second.id, hidden);
  await decided.next();
  assert.ok(decided.requests[1].content.includes(second.title));
  assert.ok(!decided.requests[1].content.includes(hidden));
});

test('concurrent card decisions have one winner and one audit record', pgOnly, async t => {
  const h = await pgReview(t);
  await h.service.uploadAndDeploy(author, bundle);
  await h.next();
  const message = h.messages.get(h.requests[0].uuid)!;
  const results = await Promise.all([
    h.post(signed(payload(h.previews[0], message, 'approved'))),
    h.post(signed(payload(h.previews[0], message, 'rejected', reviewerB))),
  ]);
  const won = results.findIndex(value => value.includes('审核已完成'));
  assert.ok(won >= 0);
  assert.match(results[1 - won], /已处理/);
  assert.deepEqual(await h.logs(), [won === 0 ? { actor_id: reviewerA, decision: 'approved' }
    : { actor_id: reviewerB, decision: 'rejected' }]);
});

for (const change of ['replace', 'withdraw', 'moderate']) {
  test('an old card expires after ' + change, pgOnly, async t => {
    const h = await pgReview(t);
    const { submission } = await h.service.uploadAndDeploy(author, bundle);
    await h.next();
    const message = h.messages.get(h.requests[0].uuid)!;
    if (change === 'replace') await h.service.uploadAndDeploy(author, {
      ...bundle, submissionId: submission.id, htmlContent: bundle.htmlContent.replaceAll('Orbit', 'Moon'),
    });
    if (change === 'withdraw') await h.service.withdrawSubmission(author, submission.id);
    if (change === 'moderate') await h.service.moderateSubmission({
      providedToken: h.adminToken, itemId: submission.id, decision: 'rejected', actorId: 'other',
    });
    const before = await h.store.getSubmission(submission.id);
    assert.match(await h.post(cardClick(payload(h.previews[0], message, 'approved'))), /已过期，请看新卡片/);
    assert.deepEqual(await h.store.getSubmission(submission.id), before);
    assert.equal((await h.logs()).length, change === 'moderate' ? 1 : 0);
    await h.next();
    if (change === 'replace') {
      await h.next();
      assert.equal(h.messages.size, 2);
      assert.notEqual(h.previews[0].version, h.previews[1].version);
    }
    assert.match(h.requests.find(req => req.method === 'PATCH')!.content, /这张审核卡已过期/);
  });
}

test('failed sends back off and CMS retries cannot duplicate an ambiguous create', pgOnly, async t => {
  const h = await pgReview(t);
  await h.service.uploadAndDeploy(author, bundle);
  h.failures.push('error', 'lost');
  assert.equal(await h.next(), true);
  assert.equal(await h.next(), false);
  assert.equal(h.messages.size, 0);
  const target = h.previews[0];
  assert.equal((await h.retry(target, 'invalid')).status, 403);
  assert.equal((await h.retry(target)).status, 202);
  assert.equal(await h.next(), true);
  assert.equal(h.messages.size, 1);
  assert.equal(await h.next(), false);
  assert.equal((await h.retry(target)).status, 202);
  await h.next();
  assert.equal(h.messages.size, 1);
  assert.equal(new Set(h.requests.map(r => r.uuid)).size, 1);
  assert.equal((await h.retry(target)).status, 409);
  const message = h.messages.get(h.requests[0].uuid)!;
  assert.match(await h.post(signed(payload(target, message, 'approved'))), /审核已完成/);
  h.failures.push('error');
  await h.next();
  assert.equal((await h.retry(target)).status, 202);
  await h.next();
  assert.equal(h.requests.length, 5);
  assert.deepEqual(h.requests[3], h.requests[4]);
  assert.equal(h.requests[4].method, 'PATCH');
});

test('expired ambiguous leases require reconciliation before any further send', pgOnly, async t => {
  const h = await pgReview(t);
  await h.service.uploadAndDeploy(author, bundle);
  h.failures.push('lost');
  await h.next();
  await h.pool.query("UPDATE html_review_cards SET uncertain_since = now() - interval '2 hours'");
  assert.equal((await h.retry(h.previews[0])).status, 202);
  await h.next();
  assert.equal(h.requests.length, 1);
  assert.equal((await h.retry(h.previews[0])).status, 409);
  assert.equal((await h.pool.query('SELECT status FROM html_review_cards')).rows[0].status, 'unknown');
});

test('nonce and event receipts span replicas and cannot be reused on another card', pgOnly, async t => {
  const h = await pgReview(t);
  await h.service.uploadAndDeploy(author, bundle);
  await h.next();
  const first = payload(h.previews[0], h.messages.get(h.requests[0].uuid)!, 'rejected');
  const request = cardClick(first);
  await h.post(request);
  await h.next();
  const current = (await h.store.getSubmission(h.previews[0].submissionId))!;
  await h.service.createSubmission(author, { submissionId: current.id, shareUrl: current.shareUrl,
    snapshotRevision: current.snapshotRevision!, updatedAt: current.updatedAt });
  await h.next();
  const message = h.messages.get(h.requests[2].uuid)!;
  const second = payload(h.previews[1], message, 'approved');
  assert.match(await h.post(cardClick(second, request.headers['X-Lark-Request-Nonce'])), /重复/);
  second.header.event_id = first.header.event_id;
  assert.match(await h.post(cardClick(second)), /重复/);
  assert.match(await h.post(signed(payload(h.previews[0], message, 'approved'))), /无效/);
  assert.equal((await h.logs()).length, 1);
  assert.equal((await h.store.getSubmission(current.id))?.moderationStatus, 'pending');
});

test('a failed audit rolls back the decision and receipt together', pgOnly, async t => {
  const h = await pgReview(t);
  await h.service.uploadAndDeploy(author, bundle);
  await h.next();
  const request = signed(payload(h.previews[0], h.messages.get(h.requests[0].uuid)!, 'approved'));
  await h.pool.query('ALTER TABLE html_community_moderation_log ADD CONSTRAINT unavailable CHECK (false)');
  assert.match(await h.post(request), /请重试/);
  assert.equal((await h.store.getSubmission(h.previews[0].submissionId))?.moderationStatus, 'pending');
  await h.pool.query('ALTER TABLE html_community_moderation_log DROP CONSTRAINT unavailable');
  assert.match(await h.post(request), /审核已完成/);
  assert.equal((await h.logs()).length, 1);
});

test('enabled delivery commits pending snapshots and their outbox rows together', pgOnly, async t => {
  const h = await pgReview(t, false, undefined, { review: config });
  assert.ok(h.service.reviewerPreview);
  await h.pool.query('ALTER TABLE html_review_cards ADD CONSTRAINT unavailable CHECK (false)');
  await assert.rejects(h.service.uploadAndDeploy(author, bundle));
  assert.equal(await h.store.countPendingModeration(), 0);
});

test('the sender skips stale unsent jobs and immediate approvals', pgOnly, async t => {
  const h = await pgReview(t, true);
  const auto = await h.service.uploadAndDeploy(author, bundle);
  assert.equal(auto.submission.moderationStatus, 'approved');
  assert.equal(await h.next(), false);
  const manual = await h.service.uploadAndDeploy(author, { ...bundle, description: '' });
  assert.equal(manual.submission.moderationStatus, 'pending');
  await h.service.withdrawSubmission(author, manual.submission.id);
  assert.equal(await h.next(), true);
  assert.equal(h.requests.length, 0);
});

for (const hint of ['clean', 'review', 'thin']) {
  test('automatic screening finishes before card delivery for ' + hint, pgOnly, async t => {
    const response = Promise.withResolvers<Response>();
    const h = await pgReview(t, true, {
      enabled: true, model: 'fixture', apiKey: crypto.randomUUID(), baseUrl: 'https://example.invalid/internal/v1',
      reserve: async () => true, fetchImpl: async () => (await response.promise).clone(),
    });
    const released = Promise.withResolvers<void>();
    const finish = h.store.finishReviewScreening;
    h.store.finishReviewScreening = async (...args) => {
      await finish(...args);
      released.resolve();
    };
    const { submission } = await h.service.uploadAndDeploy(author, bundle);
    assert.equal(submission.moderationStatus, 'pending');
    assert.equal(await h.next(), false);
    response.resolve(Response.json({ choices: [{ message: { content: JSON.stringify({
      category: 'other', tags: null, seoTitle: 'Orbital overview', seoDescription: null, seoOverview: null,
      faqs: null, i18n: null, moderationHint: hint,
    }) } }] }));
    await released.promise;
    await h.next();
    assert.equal(h.messages.size, hint === 'clean' ? 0 : 1);
    assert.equal(await h.next(), false);
    if (hint !== 'clean') {
      const persisted = (await h.store.getSubmission(submission.id))!;
      assert.equal(persisted.preflight?.listingReview?.reason, hint);
      assert.notEqual(seoVersion(persisted), seoVersion(submission));
      assert.equal(h.previews[0].version, seoVersion(persisted));
      assert.match(h.requests[0].content, hint === 'thin' ? /内容太少/ : /需要人工复核/);
      const message = h.messages.get(h.requests[0].uuid)!;
      assert.match(await h.post(signed(payload(h.previews[0], message, 'approved'))), /审核已完成/);
      assert.equal((await h.store.listPublicSubmissions())[0]?.id, submission.id);
    }
  });
}

test('the retry budget stops automatic sends and manual retry reuses the job', pgOnly, async t => {
  const h = await pgReview(t);
  await h.service.uploadAndDeploy(author, bundle);
  for (let attempt = 0; attempt < 5; attempt++) {
    h.failures.push('error');
    await h.pool.query("UPDATE html_review_cards SET next_attempt_at = now()");
    assert.equal(await h.next(), true);
    assert.equal(await h.next(), false);
  }
  const { rows } = await h.pool.query('SELECT status, attempts FROM html_review_cards');
  assert.deepEqual(rows, [{ status: 'failed', attempts: 5 }]);
  assert.equal((await h.retry(h.previews[0])).status, 202);
  assert.equal(await h.next(), true);
  assert.equal(new Set(h.requests.map(req => req.uuid)).size, 1);
  assert.equal(h.messages.size, 1);
});

test('an old lease cannot overwrite a later delivery after manual retry', pgOnly, async t => {
  const h = await pgReview(t);
  const { submission } = await h.service.uploadAndDeploy(author, bundle);
  const target = { submissionId: submission.id, version: seoVersion(submission) };
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const old = h.run(async () => {
    started.resolve();
    await release.promise;
    return { status: 'retry', ambiguous: true };
  });
  await started.promise;
  assert.equal((await h.retry(target)).status, 409);
  await h.pool.query("UPDATE html_review_cards SET next_attempt_at = now()");
  h.failures.push('error');
  assert.equal(await h.next(), true);
  assert.equal((await h.retry(target)).status, 202);
  await h.run(async (job, item) => {
    release.resolve();
    await old;
    return h.send(job, item);
  });
  assert.equal(await h.next(), false);
  assert.equal((await h.pool.query('SELECT status FROM html_review_cards')).rows[0].status, 'sent');
  assert.equal(h.messages.size, 1);
});

test('disabled delivery accepts submissions before migration 0040', pgOnly, async t => {
  const h = await pgReview(t, false, undefined, { review: {}, schemaVersion: 43 });
  const { submission } = await h.service.uploadAndDeploy(author, bundle);
  assert.equal(submission.moderationStatus, 'pending');
  assert.equal(await h.store.countPendingModeration(), 1);
  assert.equal((await h.pool.query("SELECT to_regclass('html_review_cards') AS name")).rows[0].name, null);
});

test('an invalid reviewer entry disables all review work while screening still records a hold on 0039', pgOnly, async t => {
  const review = { ...config, FEISHU_HTML_REVIEW_OPEN_IDS: reviewerA + ',invalid' };
  const h = await pgReview(t, true, {
    enabled: true, model: 'fixture', apiKey: crypto.randomUUID(), baseUrl: 'https://example.invalid/internal/v1',
    reserve: async () => true, fetchImpl: async () => Response.json({ choices: [{ message: { content: JSON.stringify({
      category: 'other', tags: null, seoTitle: 'Orbital overview', seoDescription: null, seoOverview: null,
      faqs: null, i18n: null, moderationHint: 'review',
    }) } }] }),
  }, { review, schemaVersion: 43 });
  const finish = t.mock.method(h.store, 'finishReviewScreening');
  const { submission } = await h.service.uploadAndDeploy(author, bundle);
  await h.screening();
  assert.equal(finish.mock.callCount(), 0);
  const item = (await h.store.getSubmission(submission.id))!;
  assert.equal(item.preflight?.listingReview?.reason, 'review');
  const target = { submissionId: item.id, version: seoVersion(item) };
  assert.equal(h.service.reviewerPreview, null);
  await assert.rejects(h.service.createReviewerPreviewUrl(target), { code: 'REVIEW_UNAVAILABLE' });
  assert.equal((await h.retry(target)).status, 404);
  assert.equal((await h.callbacks.request('/feishu', signed(payload(target, 'message', 'approved')))).status, 404);
  assert.equal(await h.store.countPendingModeration(), 1);
});

test('disabled delivery leaves no backlog and does not require writable review tables', pgOnly, async t => {
  const h = await pgReview(t, false, undefined, { review: {} });
  await h.pool.query('ALTER TABLE html_review_cards ADD CONSTRAINT unavailable CHECK (false)');
  await h.service.uploadAndDeploy(author, bundle);
  assert.equal(await h.store.countPendingModeration(), 1);
  assert.equal((await h.pool.query('SELECT * FROM html_review_cards')).rowCount, 0);
  assert.equal(await h.next(), false);
});

test('reviewers renew an expired preview on the original message without moderating', pgOnly, async t => {
  const { createCardSender } = await import('../../src/services/html-community/review-card.ts');
  const { reviewerPreviewRoutes } = await import('../../src/routes/html-community/reviewer-preview.ts');
  const { settings } = await import('./html-review.fixture.ts');
  const h = await pgReview(t);
  h.app.route('/html-review', reviewerPreviewRoutes(h.service, 0));
  const send = createCardSender(settings, h.service.createReviewerPreviewUrl, h.transport);
  const { submission } = await h.service.uploadAndDeploy(author, bundle);
  await h.run(send);
  const link = (index: number) => previewLink(h.requests[index].content);
  const open = (url: URL) => h.app.request(url.origin + url.pathname + '/open', {
    headers: { authorization: 'Bearer ' + url.hash.slice(1) },
  });
  const old = link(0);
  assert.equal((await open(old)).status, 200);
  const later = Date.now() + 16 * 60_000;
  t.mock.method(Date, 'now', () => later);
  assert.equal((await open(old)).status, 403);
  const action = decisionValue(h.requests[0].content, 'refresh');
  assert.equal(action.decision, 'refresh');
  const message = h.messages.get(h.requests[0].uuid)!;
  const click = (actor: string) => signed(payload(action, message, action.decision, actor));
  assert.match(await h.post(click('visitor')), /没有审核权限/);
  assert.equal(await h.run(send), false);
  const request = click(reviewerA);
  assert.match(await h.post(request), /刷新/);
  assert.equal(await h.run(send), true);
  assert.equal(h.requests[1].method, 'PATCH');
  assert.equal(h.requests[1].path, '/open-apis/im/v1/messages/' + message);
  assert.equal(h.messages.size, 1);
  assert.ok(link(1).hash !== old.hash);
  assert.equal((await open(link(1))).status, 200);
  assert.equal((await open(old)).status, 403);
  assert.equal((await h.store.getSubmission(submission.id))?.moderationStatus, 'pending');
  assert.deepEqual(await h.logs(), []);
  assert.match(await h.post(request), /重复/);
  assert.equal(await h.run(send), false);
  await h.service.withdrawSubmission(author, submission.id);
  assert.match(await h.post(click(reviewerB)), /已过期/);
  assert.equal(await h.run(send), true);
  assert.equal(h.requests[2].method, 'PATCH');
  assert.match(h.requests[2].content, /已过期/);
  assert.ok(!h.requests[2].content.includes('open_url'));
  assert.equal(h.messages.size, 1);
});

test('an administrator can enqueue a specific existing pending version once', pgOnly, async t => {
  const { createHarness } = await import('./html-community.fixture.ts');
  const h = await pgReview(t);
  const legacy = await createHarness({ store: h.store });
  t.after(legacy.cleanup);
  const { submission } = await legacy.service.uploadAndDeploy(author, bundle);
  const queue = await h.cms.request('/queue?status=pending', {
    headers: { 'x-html-community-admin-token': h.adminToken },
  });
  assert.equal(queue.status, 200);
  const { items } = await queue.json() as { items: { id: string; reviewCardVersion: string }[] };
  const target = { submissionId: items[0].id, version: items[0].reviewCardVersion };
  assert.deepEqual(target, { submissionId: submission.id, version: seoVersion(submission) });
  assert.equal(await h.next(), false);
  assert.equal((await h.retry(target, 'invalid')).status, 403);
  assert.equal((await h.retry({ ...target, version: 'f'.repeat(64) })).status, 409);
  assert.equal((await h.retry(target)).status, 202);
  assert.equal(await h.next(), true);
  assert.equal((await h.retry(target)).status, 409);
  assert.equal(h.messages.size, 1);
  const second = await legacy.service.uploadAndDeploy(author, { ...bundle, title: 'Planet' });
  await legacy.service.withdrawSubmission(author, second.submission.id);
  assert.equal((await h.retry({ submissionId: second.submission.id, version: seoVersion(second.submission) })).status, 409);
});

test('card decisions require a mapped non-author and leave the card available to another reviewer', pgOnly, async t => {
  const h = await pgReview(t);
  await h.service.uploadAndDeploy({ ...author, userId: 'reviewer-a' }, bundle);
  await h.next();
  const message = h.messages.get(h.requests[0].uuid)!;
  for (const decision of ['approved', 'rejected', 'taken_down'] as const) {
    assert.match(await h.post(signed(payload(h.previews[0], message, decision))), /没有审核权限/);
  }
  assert.deepEqual(await h.logs(), []);
  assert.equal((await h.pool.query('SELECT count(*) FROM html_review_receipts')).rows[0].count, '0');
  assert.match(await h.post(signed(payload(h.previews[0], message, 'approved', reviewerB))), /审核已完成/);
  assert.deepEqual(await h.logs(), [{ actor_id: reviewerB, decision: 'approved' }]);
});

test('unmapped and ambiguous reviewers cannot decide a card', pgOnly, async t => {
  const duplicate = JSON.stringify([{ userId: 'one', openId: reviewerA }, { userId: 'two', openId: reviewerA }]);
  for (const accounts of [undefined, duplicate]) {
    const h = await pgReview(t, false, undefined, { review: { ...config, HTML_COMMUNITY_REVIEWER_ACCOUNTS: accounts } });
    await h.service.uploadAndDeploy(author, bundle);
    await h.next();
    const message = h.messages.get(h.requests[0].uuid)!;
    assert.match(await h.post(signed(payload(h.previews[0], message, 'approved'))), /没有审核权限/);
    assert.deepEqual(await h.logs(), []);
  }
});

test('CMS decisions roll back on audit failure and persist the authenticated account', pgOnly, async t => {
  const h = await pgReview(t);
  const { submission } = await h.service.uploadAndDeploy(author, bundle);
  const request = () => h.app.request('/internal/cms/html-explore/items/' + submission.id + '/takedown', {
    method: 'POST', headers: { 'x-test-user': 'reviewer', 'x-html-community-admin-token': h.adminToken },
    body: JSON.stringify({ actorId: 'someone-else' }),
  });
  await h.pool.query('ALTER TABLE html_community_moderation_log ADD CONSTRAINT unavailable CHECK (false)');
  assert.equal((await request()).status, 500);
  assert.equal((await h.store.getSubmission(submission.id))?.moderationStatus, 'pending');
  await h.pool.query('ALTER TABLE html_community_moderation_log DROP CONSTRAINT unavailable');
  assert.equal((await request()).status, 200);
  assert.deepEqual(await h.logs(), [{ actor_id: 'reviewer', decision: 'taken_down' }]);
});

async function approveCard(h: Awaited<ReturnType<typeof pgReview>>, owner = author) {
  const { submission } = await h.service.uploadAndDeploy(owner, bundle);
  await h.next();
  const message = h.messages.get(h.requests[0].uuid)!;
  assert.match(await h.post(signed(payload(h.previews[0], message, 'approved'))), /审核已完成/);
  await h.screening();
  await h.next();
  const action = decisionValue(h.requests[1].content, 'taken_down');
  const click = (actor = reviewerB) => signed(payload(action, message, action.decision, actor));
  return { message, click, item: (await h.store.getSubmission(submission.id))! };
}

test('approved card takes down the same files after SEO enrichment and patches the original message', pgOnly, async t => {
  const h = await pgReview(t);
  const { message, click, item } = await approveCard(h);
  assert.ok(item.seoEnrichment);
  await h.store.upsertSubmission({ ...item, expected: item, title: 'Orbital guide', description: 'Explore the solar system.',
    updatedAt: item.updatedAt + 1 });
  assert.notEqual(seoVersion((await h.store.getSubmission(item.id))!), seoVersion(item));
  for (const decision of ['approved', 'rejected', 'taken_down'] as const) {
    assert.match(await h.post(signed(payload(h.previews[0], message, decision))), /已处理/);
  }
  const request = click();
  assert.match(await h.post(request), /审核已完成/);
  assert.match(await h.post(request), /已处理/);
  assert.match(await h.post(click()), /已处理/);
  assert.deepEqual(await h.logs(), [{ actor_id: reviewerA, decision: 'approved' }, { actor_id: reviewerB, decision: 'taken_down' }]);
  assert.deepEqual(await h.store.listPublicSubmissions(), []);
  assert.equal(await h.service.findSeoItem(item.id), null);
  await assert.rejects(h.service.getItem({ ...author, userId: 'visitor' }, item.id), { code: 'NOT_FOUND' });
  await assert.rejects(h.service.getSnapshotAccess(item.slug), { code: 'PUBLICATION_TAKEN_DOWN' });
  assert.equal(await h.next(), true);
  assert.equal(await h.next(), false);
  const patch = h.requests[2];
  assert.equal(patch.method, 'PATCH');
  assert.equal(patch.path, '/open-apis/im/v1/messages/' + message);
  assert.match(patch.content, /作品已下架/);
  assert.ok(patch.content.includes(reviewerB));
  assert.match(patch.content, /\d+ 月 \d+ 日 \d\d:\d\d/);
  assert.deepEqual(cardButtons(patch.content), []);
});

test('concurrent takedowns of a featured work record only the winning reviewer', pgOnly, async t => {
  const h = await pgReview(t);
  const { click, item } = await approveCard(h);
  await h.service.moderateSubmission({ itemId: item.id, actorId: 'editor', decision: 'featured', providedToken: h.adminToken });
  const actors = [reviewerA, reviewerB];
  const results = await Promise.all(actors.map(actor => h.post(click(actor))));
  const won = results.findIndex(result => result.includes('审核已完成'));
  assert.ok(won >= 0);
  assert.match(results[1 - won], /已处理/);
  assert.deepEqual((await h.logs()).filter(row => row.decision === 'taken_down'), [{ actor_id: actors[won], decision: 'taken_down' }]);
});

test('an author and an outsider cannot take down an approved card', pgOnly, async t => {
  const h = await pgReview(t);
  const { click, item } = await approveCard(h, { ...author, userId: 'reviewer-b' });
  for (const actor of [reviewerB, 'visitor']) assert.match(await h.post(click(actor)), /没有审核权限/);
  assert.equal((await h.store.getSubmission(item.id))?.moderationStatus, 'approved');
  assert.equal((await h.pool.query('SELECT * FROM html_review_receipts')).rowCount, 1);
  assert.match(await h.post(click(reviewerA)), /审核已完成/);
});

for (const change of ['private', 'deleted', 'taken_down', 'replaced']) {
  test('approved card expires without moderating a work that was ' + change, pgOnly, async t => {
    const h = await pgReview(t);
    const { click, item } = await approveCard(h);
    if (change === 'deleted') await h.service.deleteSubmission(author, item.id);
    else if (change === 'taken_down') {
      await h.service.moderateSubmission({ itemId: item.id, actorId: 'editor', decision: 'taken_down', providedToken: h.adminToken });
    } else {
      await h.store.upsertSubmission({ ...item, expected: item, updatedAt: item.updatedAt + 1,
        ...(change === 'private' ? { visibility: 'private' as const } : { snapshotRevision: 'f'.repeat(64) }) });
    }
    const before = await h.store.getSubmission(item.id);
    const logs = await h.logs();
    assert.match(await h.post(click()), /已过期/);
    assert.deepEqual(await h.store.getSubmission(item.id), before);
    assert.deepEqual(await h.logs(), logs);
    await h.next();
    assert.match(h.requests[2].content, /已过期/);
    assert.deepEqual(cardButtons(h.requests[2].content), []);
  });
}

for (const field of ['shareUrl', 'previewUrl'] as const) {
  test('an old approval expires after independent approval of a new ' + field, pgOnly, async t => {
    const h = await pgReview(t);
    const { click, item } = await approveCard(h);
    const { submission: other } = await h.service.uploadAndDeploy(author, {
      ...bundle, title: 'Other', htmlContent: bundle.htmlContent.replaceAll('Orbit', 'Other'),
    });
    const { submission } = await h.service.createSubmission(author, {
      submissionId: item.id, snapshotRevision: item.snapshotRevision!, updatedAt: item.updatedAt,
      shareUrl: item.shareUrl, previewUrl: item.previewUrl, [field]: other[field],
    });
    assert.notEqual(submission[field], item[field]);
    await h.service.moderateSubmission({ itemId: item.id, actorId: 'editor', decision: 'approved', providedToken: h.adminToken });
    await h.screening();
    const logs = await h.logs();
    assert.match(await h.post(click()), /已过期/);
    assert.deepEqual(await h.logs(), logs);
    assert.equal((await h.store.getSubmission(item.id))?.moderationStatus, 'approved');
    assert.equal((await h.app.request('/share/html/' + item.slug + '/index.html')).status, 200);
    assert.equal((await h.service.listPublicSeoItems()).find(row => row.id === item.id)?.[field], other[field]);
  });
}

test('a concurrent title edit rolls back the approved card receipt for retry', pgOnly, async t => {
  const h = await pgReview(t);
  const { click, item } = await approveCard(h);
  const moderate = h.service.moderateReviewCard.bind(h.service);
  h.service.moderateReviewCard = (store, input) => moderate({
    ...store,
    async upsertSubmission(...args) {
      await h.store.upsertSubmission({ ...item, expected: item, title: 'Orbital guide', updatedAt: item.updatedAt + 1 });
      return store.upsertSubmission(...args);
    },
  }, input);
  const request = click();
  assert.match(await h.post(request), /请重试/);
  assert.equal((await h.pool.query('SELECT * FROM html_review_receipts')).rowCount, 1);
  assert.equal((await h.store.getSubmission(item.id))?.moderationStatus, 'approved');
  h.service.moderateReviewCard = moderate;
  assert.match(await h.post(request), /审核已完成/);
  assert.equal((await h.store.getSubmission(item.id))?.moderationStatus, 'taken_down');
});
