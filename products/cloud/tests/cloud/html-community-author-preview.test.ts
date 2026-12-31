import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { apiUrl } from '../../shared/api-paths.ts';
import { reviewerPreviewRoutes } from '../../src/routes/html-community/reviewer-preview.ts';
import { SnapshotFileTooLarge } from '../../src/services/motion-share-storage.ts';
import { reviewPath } from '../../src/services/html-community/reviewer-preview.ts';
import { seoVersion } from '../../src/services/html-community/seo-review.ts';
import type { ReviewConfig } from '../../src/services/html-community/review-card.ts';
import { createHarness } from './html-community.fixture.ts';
import { author, config } from './html-review.fixture.ts';

const owner = { ...author, userId: 'user-plus-1', plan: 'plus' };
const origin = config.PREVIEW_PUBLIC_ORIGIN;

async function setup(t: TestContext, reviewConfig: ReviewConfig | null = config) {
  const h = await createHarness({ reviewConfig: reviewConfig ?? undefined });
  t.after(h.cleanup);
  h.app.route(reviewPath, reviewerPreviewRoutes(h.service, 0));
  const { submission } = await h.service.uploadAndDeploy(owner, {
    visibility: 'private', htmlContent: '<!doctype html><title>Garden</title><main>Secret garden</main>',
  });
  const issue = (user: string) => h.app.request(apiUrl('html-community') + '/submissions/' + submission.id + '/author-preview', {
    method: 'POST', headers: user ? { 'x-test-user': user } : {},
  });
  const confirm = (url: string, user: string) => h.app.request(url, { headers: user ? { 'x-test-user': user } : {} });
  const exchange = (url: string, cookie = '') => h.app.request(origin + reviewPath + '/open', {
    headers: { authorization: 'Bearer ' + new URL(url).hash.slice(1), cookie },
  });
  // Follows the redirects of a browser signed in as this user. The preview host never sees that session.
  async function follow(entry: string, user: string) {
    const start = await h.app.request(entry);
    assert.equal(start.status, 302);
    assert.match(start.headers.get('set-cookie')!, /HttpOnly; Secure; SameSite=Lax/);
    const browser = start.headers.get('set-cookie')!.split(';')[0]!;
    return { browser, confirmed: await confirm(start.headers.get('location')!, user) };
  }
  async function open() {
    const issued = await issue(owner.userId);
    assert.equal(issued.status, 200);
    assert.match(issued.headers.get('cache-control')!, /no-store/);
    const { url: entry } = await issued.json() as { url: string };
    assert.equal(new URL(entry).origin, origin);
    const { browser, confirmed } = await follow(entry, owner.userId);
    assert.equal(confirmed.status, 302);
    assert.match(confirmed.headers.get('cache-control')!, /no-store/);
    const url = confirmed.headers.get('location')!;
    assert.equal(new URL(url).origin, origin);
    const response = await exchange(url, browser);
    assert.equal(response.status, 200);
    const { prefix, entry: path } = await response.json() as { prefix: string; entry: string };
    const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
    const file = (credential = cookie) => h.app.request(origin + prefix + path, { headers: { cookie: credential } });
    return { entry, url, browser, file };
  }
  return { ...h, submission, issue, confirm, exchange, follow, open };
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
  const h = await setup(t, null);
  const response = await h.issue(owner.userId);
  assert.equal(response.status, 503);
  assert.match(await response.text(), /PREVIEW_NOT_CONFIGURED/);
});

test('expired author links and active file grants stop working together', async t => {
  const h = await setup(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { url, browser, file } = await h.open();
  t.mock.timers.tick(16 * 60_000);
  assert.equal((await h.exchange(url, browser)).status, 403);
  assert.equal((await file()).status, 403);
});

for (const patch of [
  { authorId: 'user-free-1' }, { visibility: 'unlisted' }, { snapshotRevision: 'replacement' },
  { moderationStatus: 'taken_down' },
] as const) {
  test('author grant is revoked on change to ' + Object.keys(patch)[0], async t => {
    const h = await setup(t);
    const { url, browser, file } = await h.open();
    await h.store.upsertSubmission({ ...h.submission, ...patch });
    assert.equal((await h.exchange(url, browser)).status, 403);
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

test('a copied preview address never opens the work for anyone else', async t => {
  const h = await setup(t);
  const { entry, url, browser } = await h.open();
  // The final link is useless in another browser, with or without a verifier of its own.
  assert.equal((await h.exchange(url)).status, 403);
  const signedOut = await h.follow(entry, '');
  assert.equal(signedOut.confirmed.status, 401);
  const other = await h.follow(entry, 'user-free-1');
  assert.equal(other.confirmed.status, 404);
  assert.equal(other.confirmed.headers.get('location'), null);
  assert.notEqual(other.browser, browser);
  assert.equal((await h.exchange(url, other.browser)).status, 403);
  assert.equal((await h.exchange(url, browser)).status, 200);
});

test('the preview host only redirects to the address the application signed', async t => {
  const h = await setup(t);
  const { url: entry } = await (await h.issue(owner.userId)).json() as { url: string };
  const start = await h.app.request(entry);
  const target = new URL(start.headers.get('location')!);
  assert.equal(target.pathname, `${apiUrl('html-community')}/submissions/${h.submission.id}/author-preview`);
  for (const state of ['', 'om_hr_start_x.y', new URL(entry).searchParams.get('state') + 'x']) {
    const response = await h.app.request(`${origin}${reviewPath}/author?state=${state}`);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('location'), null);
  }
  target.searchParams.set('challenge', 'short');
  assert.equal((await h.confirm(target.href, owner.userId)).status, 404);
});

test('two first previews can open at once in the same browser', async t => {
  const h = await setup(t);
  const issue = async () => (await (await h.issue(owner.userId)).json() as { url: string }).url;
  // Neither tab has a cookie when it starts, and both start before either opens its link.
  const first = await h.follow(await issue(), owner.userId);
  const second = await h.follow(await issue(), owner.userId);
  assert.notEqual(first.browser.split('=')[0], second.browser.split('=')[0]);
  const cookies = first.browser + '; ' + second.browser;
  for (const tab of [first, second]) {
    assert.equal((await h.exchange(tab.confirmed.headers.get('location')!, cookies)).status, 200);
  }
});

test('private previews work without the Feishu review setup', async t => {
  const { PREVIEW_PUBLIC_ORIGIN, APP_PUBLIC_ORIGIN, HTML_COMMUNITY_REVIEW_PREVIEW_SECRET } = config;
  const h = await setup(t, { PREVIEW_PUBLIC_ORIGIN, APP_PUBLIC_ORIGIN, HTML_COMMUNITY_REVIEW_PREVIEW_SECRET });
  assert.equal(h.service.reviewerPreview, null);
  const { file } = await h.open();
  assert.match(await (await file()).text(), /Secret garden/);
});

test('an author can open an entry file above the reviewer limit', async t => {
  const h = await setup(t);
  const read = h.publisher.readSnapshotFile;
  const size = 9 * 1024 * 1024;
  h.publisher.readSnapshotFile = async (revision, path, maxBytes) => {
    if (maxBytes !== undefined && size > maxBytes) throw new SnapshotFileTooLarge();
    return read.call(h.publisher, revision, path, maxBytes);
  };
  const { file } = await h.open();
  assert.equal((await file()).status, 200);
});
