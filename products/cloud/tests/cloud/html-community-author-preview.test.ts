import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { apiUrl } from '../../shared/api-paths.ts';
import { reviewerPreviewRoutes } from '../../src/routes/html-community/reviewer-preview.ts';
import { reviewPath } from '../../src/services/html-community/reviewer-preview.ts';
import { seoVersion } from '../../src/services/html-community/seo-review.ts';
import { createHarness } from './html-community.fixture.ts';
import { author, config } from './html-review.fixture.ts';

const owner = { ...author, userId: 'user-plus-1', plan: 'plus' };
const origin = config.PREVIEW_PUBLIC_ORIGIN;

async function setup(t: TestContext, configured = true) {
  const h = await createHarness({ reviewConfig: configured ? config : undefined });
  t.after(h.cleanup);
  h.app.route(reviewPath, reviewerPreviewRoutes(h.service, 0));
  const { submission } = await h.service.uploadAndDeploy(owner, {
    visibility: 'private', htmlContent: '<!doctype html><title>Garden</title><main>Secret garden</main>',
  });
  const issue = (user: string) => h.app.request(apiUrl('html-community') + '/submissions/' + submission.id + '/author-preview', {
    method: 'POST', headers: user ? { 'x-test-user': user } : {},
  });
  const exchange = (url: string) => h.app.request(origin + reviewPath + '/open', {
    headers: { authorization: 'Bearer ' + new URL(url).hash.slice(1) },
  });
  async function open() {
    const issued = await issue(owner.userId);
    assert.equal(issued.status, 200);
    assert.match(issued.headers.get('cache-control')!, /no-store/);
    const { url } = await issued.json() as { url: string };
    assert.equal(new URL(url).origin, origin);
    const response = await exchange(url);
    assert.equal(response.status, 200);
    const { prefix, entry } = await response.json() as { prefix: string; entry: string };
    const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
    const file = (credential = cookie) => h.app.request(origin + prefix + entry, { headers: { cookie: credential } });
    return { url, file };
  }
  return { ...h, submission, issue, exchange, open };
}

test('only the owner can request a private preview and the share host stays closed', async t => {
  const h = await setup(t);
  assert.equal((await h.issue('')).status, 401);
  assert.equal((await h.issue('user-free-1')).status, 404);
  assert.equal(await h.service.findSeoItem(h.submission.id), null);
  assert.equal(await h.service.getSnapshotAccess(h.submission.id), null);
  assert.equal((await h.app.request(h.submission.shareUrl)).status, 404);
  const { file } = await h.open();
  assert.equal((await file('')).status, 403);
  const response = await file();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('x-robots-tag')!, /noindex/);
  assert.match(response.headers.get('cache-control')!, /no-store/);
  assert.match(await response.text(), /Secret garden/);
});

test('missing isolated preview configuration returns an actionable error', async t => {
  const h = await setup(t, false);
  const response = await h.issue(owner.userId);
  assert.equal(response.status, 503);
  assert.match(await response.text(), /PREVIEW_NOT_CONFIGURED/);
});

test('expired author links and active file grants stop working together', async t => {
  const h = await setup(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { url, file } = await h.open();
  t.mock.timers.tick(16 * 60_000);
  assert.equal((await h.exchange(url)).status, 403);
  assert.equal((await file()).status, 403);
});

for (const patch of [
  { authorId: 'user-free-1' }, { visibility: 'unlisted' }, { snapshotRevision: 'replacement' },
  { moderationStatus: 'taken_down' },
] as const) {
  test('author grant is revoked on change to ' + Object.keys(patch)[0], async t => {
    const h = await setup(t);
    const { url, file } = await h.open();
    await h.store.upsertSubmission({ ...h.submission, ...patch });
    assert.equal((await h.exchange(url)).status, 403);
    assert.equal((await file()).status, 403);
  });
}

test('reviewer links cannot open a private submission', async t => {
  const h = await setup(t);
  const pending = { ...h.submission, moderationStatus: 'pending' as const };
  await h.store.upsertSubmission({ ...pending, visibility: 'public' });
  const target = { submissionId: pending.id, version: seoVersion({ ...pending, visibility: 'public' }) };
  const url = await h.service.createReviewerPreviewUrl(target);
  await h.store.upsertSubmission(pending);
  assert.equal((await h.exchange(url)).status, 403);
  await assert.rejects(h.service.createReviewerPreviewUrl({ ...target, version: seoVersion(pending) }), { status: 404 });
});
