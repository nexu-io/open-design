import assert from 'node:assert/strict';
import test from 'node:test';
import { Redis } from 'ioredis';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { createSeoQuota } from '../../src/services/html-community/seo-quota.ts';
import { stageSeoDraft } from '../../src/services/html-community/seo-review.ts';
import { createHarness } from './html-community.fixture.ts';
import { author, bundle, pgOnly, pgReview } from './html-review.fixture.ts';

test('SEO review distinguishes prose from links in titles and descriptions', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(author, bundle);
  const review = (seoTitle: string, seoDescription?: string) => stageSeoDraft(submission, {
    seoTitle, seoDescription, source: 'heuristic', moderationHint: 'clean', enrichedAt: 1,
  }).review!;
  assert.equal(review('Andy B.AND SoulFolk — Indie Folk Rock',
    'Andy B.AND SoulFolk — indie folk rock with a soul habit. New album').status, 'automatic');
  for (const text of ['Great album.Listen now', 'Mr.Smith', 'Node.js']) {
    assert.equal(review(text).status, 'automatic', text);
  }
  for (const link of [
    'https://localhost', 'ftp://host', 'www.localhost', 'example.com', 'foo.co.uk', 'a.io', 't.me/x',
    'x.ai', 'bit.ly/abc', 'ExAmPlE.CoM', 'ｅｘａｍｐｌｅ．ｃｏｍ', 'example。com', 'ex\u200Bample.c\u200Dom',
    '示例.中国', '示例.公司', '示例.网络', 'xn--fsqu00a.xn--fiqs8s', '192.0.2.1', '[2001:db8::1]',
    'example.ck', 'example.za', 'example.vermögensberatung', 'example.com查看',
    'album.photography', 'Great album.Live now', 'example.com.Listen now',
  ]) {
    assert.ok(review('Orbit', link).reasons.includes('link'), link);
  }
});

// Always exercise the PostgreSQL flow, including in jobs that only provision PostgreSQL.
const redisUrl = runtimeEnv.source.OPENMOTION_TEST_REDIS_URL;
const limits = redisUrl ? [[4, 10], [10, 4]] : [[4, 4]];
for (const [userLimit, siteLimit] of limits) {
  test(`PostgreSQL admin SEO refresh respects limits ${userLimit}/${siteLimit} and review decisions`, pgOnly, async t => {
    const redis = redisUrl && new Redis(redisUrl, { keyPrefix: crypto.randomUUID() + ':' });
    if (redis) t.after(() => redis.disconnect());
    let reservations = 0;
    const quota = redis ? createSeoQuota(redis, userLimit, siteLimit) : {
      reserve: async (_author: string, _id: string, _hash: string, allowRepeat: boolean) =>
        allowRepeat && ++reservations <= userLimit,
    };
    let calls = 0;
    const config = {
      enabled: false, model: 'fixture', apiKey: crypto.randomUUID(), baseUrl: 'https://example.invalid/internal/v1',
      ...quota,
      fetchImpl: async () => {
        if (++calls === 4) return Response.json({}, { status: 400 });
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          category: 'other', tags: ['astronomy'], seoTitle: 'Visit example.com ' + calls, seoDescription: null,
          seoOverview: null, faqs: null, i18n: null, moderationHint: 'clean',
        }) } }] });
      },
    };
    const h = await pgReview(t, false, config);
    const { submission: { id } } = await h.service.uploadAndDeploy(author, {
      ...bundle, title: 'Andy B.AND SoulFolk — Indie Folk Rock',
      description: 'Andy B.AND SoulFolk — indie folk rock with a soul habit. New album',
    });
    await h.service.moderateSubmission({ providedToken: h.adminToken, actorId: 'reviewer', itemId: id, decision: 'approved' });
    await h.screening();
    const read = async () => (await h.store.getSubmission(id))!.seoEnrichment!;
    const refresh = async () => {
      const response = await h.cms.request('/items/' + id + '/enrich-seo', {
        method: 'POST', headers: { 'x-html-community-admin-token': h.adminToken },
      });
      assert.equal(response.status, 200);
      return read();
    };
    const automatic = async () => {
      h.service.afterModeration((await h.store.getSubmission(id))!);
      await h.screening();
    };
    // Reproduce a stored false positive from the previous link rule.
    const item = (await h.store.getSubmission(id))!;
    const old = item.seoEnrichment!;
    assert.ok(await h.store.updateSeoDraft(item, {
      ...old, review: { ...old.review!, status: 'pending', reasons: ['link'] },
    }));
    const original = await refresh();
    assert.equal(original.source, 'heuristic');
    assert.equal(original.contentHash, old.contentHash);
    assert.equal(original.review?.status, 'automatic');
    config.enabled = true;
    await automatic();
    assert.equal(calls, 0);
    assert.deepEqual(await read(), original);
    for (const decision of ['approved', 'rejected'] as const) {
      const draft = await refresh();
      assert.equal(draft.source, 'llm');
      assert.equal(draft.contentHash, original.contentHash);
      assert.equal(draft.review?.status, 'pending');
      assert.ok(draft.review.reasons.includes('link'));
      await h.service.reviewSeoDraft({ id, actorId: 'reviewer', providedToken: h.adminToken, decision,
        version: draft.review.version, digest: draft.review.digest });
      const decided = await read();
      assert.equal(decided.review?.status, decision);
      const before: number = calls;
      await automatic();
      assert.equal(calls, before);
      assert.deepEqual(await read(), decided);
    }
    const pending = await refresh();
    assert.equal(pending.review?.status, 'pending');
    assert.equal(calls, 3);
    assert.deepEqual(await refresh(), pending);
    assert.equal(calls, 4);
    assert.deepEqual(await refresh(), pending);
    assert.equal(calls, 4);
  });
}
