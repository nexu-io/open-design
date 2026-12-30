import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { apiUrl } from '../../shared/api-paths.ts';
import type { HtmlCommunityItem } from '../../shared/html-community.ts';
import { renderHtmlCommunitySitemapXml } from '../../src/services/html-community/seo.ts';
import { createHarness } from './html-community.fixture.ts';

const author = { userId: 'user-free-1', signedIn: true, plan: 'free', displayName: 'Creator', handle: 'creator' };
const headers = { 'content-type': 'application/json', 'x-test-user': author.userId };
const files = (manual: boolean, version = 1) => [
  { path: 'index.html', text: '<!doctype html><html><head><title>Orbit</title></head><body><main>Orbit</main><script src="orbit.js"></script></body></html>' },
  { path: 'orbit.js', text: manual ? 'const data="' + 'a'.repeat(2_100_000) + version + '";' : 'void ' + version + ';' },
];

async function setup(t: TestContext, manual = false) {
  const h = await createHarness();
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(author, {
    title: 'Orbit', files: files(manual), visibility: 'public', showShareShell: false,
  });
  assert.equal(submission.preflight?.ok, !manual);
  const { id, shareUrl, slug } = submission;
  const current = async () => (await h.store.getSubmission(id))!;
  const submit = async (card: HtmlCommunityItem = submission, extra = {}) => h.app.request(apiUrl('html-community/submissions'), {
    method: 'POST', headers, body: JSON.stringify({
      submissionId: id, title: card.title, shareUrl, category: card.category, tags: card.tags,
      snapshotRevision: card.snapshotRevision, updatedAt: card.updatedAt, ...extra,
    }),
  });
  const withdraw = () => h.app.request(apiUrl('html-community/submissions/' + id + '/withdraw'), { method: 'POST', headers });
  const moderate = (decision: 'approved' | 'rejected' | 'taken_down') =>
    h.service.moderateSubmission({ providedToken: h.adminToken, actorId: 'reviewer', itemId: id, decision });
  const replace = (version = 2, visibility: 'public' | 'unlisted' = 'public') =>
    h.service.uploadAndDeploy(author, { submissionId: id, files: files(manual, version), visibility });
  const check = async (status: HtmlCommunityItem['moderationStatus'], direct: number) => {
    const item = await current();
    assert.equal(item.moderationStatus, status);
    const visible = status === 'approved';
    for (const name of ['index.html', 'orbit.js']) {
      const response = await h.app.request(new URL(name, shareUrl).href);
      assert.equal(response.status, direct, name);
      if (direct === 200) assert.equal(response.headers.has('x-robots-tag'), !visible);
    }
    const queue = await h.store.listModerationQueue({ status: 'pending' });
    assert.equal(queue.some(i => i.id === id), status === 'pending');
    for (const suffix of ['', '?q=Orbit']) {
      const feed = await (await h.app.request(apiUrl('html-community/feed') + suffix)).json();
      assert.equal(feed.items.some((i: HtmlCommunityItem) => i.id === id), visible);
    }
    const xml = renderHtmlCommunitySitemapXml(h.appOrigin, await h.service.listPublicSeoItems());
    assert.equal([slug, id].some(key => xml.includes('/' + key + '</loc>')), visible);
  };
  return { ...h, id, submission, current, submit, withdraw, moderate, replace, check };
}

const states = ['pending', 'approved', 'rejected', 'withdrawn', 'taken_down'] as const;
const actions = ['submit', 'withdraw', 'resubmit', 'replace'] as const;
for (const manual of [false, true]) {
  for (const state of states) {
    for (const action of actions) {
      test(`${manual ? 'Reviewed' : 'Standard'} publication: ${state} then ${action}`, async t => {
        const h = await setup(t, manual);
        if (state === 'withdrawn') {
          await h.moderate('approved');
          assert.equal((await h.withdraw()).status, 200);
        } else if (state !== 'pending') await h.moderate(state);
        const pendingAccess = manual ? 404 : 200;
        await h.check(state === 'withdrawn' ? 'none' : state,
          state === 'taken_down' || state === 'rejected' ? 410 : state === 'pending' ? pendingAccess : 200);
        const removed = state === 'taken_down';
        if (action === 'replace') {
          if (removed) await assert.rejects(h.replace(), { status: 410 });
          else {
            const next = await h.replace();
            assert.notEqual(next.submission.snapshotRevision, h.submission.snapshotRevision);
            return h.check('pending', pendingAccess);
          }
        } else {
          if (action === 'withdraw' || action === 'resubmit') {
            assert.equal((await h.withdraw()).status, removed ? 410 : 200);
            if (state === 'rejected') await h.check('rejected', 410);
            else if (manual && state === 'pending') await h.check('pending', 404);
            else if (!removed) await h.check('none', 200);
          }
          if (action !== 'withdraw') {
            const response = await h.submit(await h.current());
            assert.equal(response.status, removed ? 410 : 201);
            if (!removed) {
              const status = state === 'approved' && action === 'submit' ? 'approved' : 'pending';
              assert.equal((await response.json()).submission.moderationStatus, status);
              return h.check(status, state === 'rejected' || (manual && state === 'pending') ? 404 : 200);
            }
          }
        }
        if (removed) await h.check('taken_down', 410);
      });
    }
  }
}

test('profile submission applies only to the version displayed to its author', async t => {
  const h = await setup(t);
  const { submission: next } = await h.replace(2, 'unlisted');
  assert.equal(h.submission.shareUrl, next.shareUrl);
  assert.equal(h.submission.title, next.title);
  for (const fields of [{}, { snapshotRevision: undefined, updatedAt: undefined }]) {
    const stale = await h.submit(h.submission, fields);
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).error.code, 'SUBMISSION_CHANGED');
    await h.check('none', 200);
    assert.equal((await h.current()).snapshotRevision, next.snapshotRevision);
  }
  const profile = await h.service.getProfile(author);
  assert.equal((await h.submit(profile.publications[0]!)).status, 201);
  await h.check('pending', 200);
});

test('ordinary settings keep a declined work restricted until a new decision', async t => {
  const h = await setup(t);
  await h.moderate('rejected');
  await h.service.updateSubmissionSettings(author, h.id, { showShareShell: true });
  await h.check('rejected', 410);
  assert.equal((await h.submit(await h.current())).status, 201);
  await h.check('pending', 404);
  assert.equal((await h.withdraw()).status, 200);
  await h.check('rejected', 410);
  assert.equal((await h.submit(await h.current())).status, 201);
  await h.moderate('approved');
  await h.check('approved', 200);
});

test('manual review remains specific to the original hosted destination', async t => {
  const h = await setup(t, true);
  await h.moderate('approved');
  await h.check('approved', 200);
  assert.equal((await h.withdraw()).status, 200);
  await h.check('none', 200);
  const { submission: another } = await h.service.uploadAndDeploy(author, { title: 'Another', files: files(true, 9), visibility: 'unlisted' });
  assert.equal((await h.submit(await h.current(), { previewUrl: another.shareUrl })).status, 201);
  await h.check('pending', 404);
  assert.equal((await h.withdraw()).status, 200);
  await h.check('pending', 404);
  const legacy = await h.submit(h.submission, { snapshotRevision: undefined, updatedAt: undefined });
  assert.equal(legacy.status, 201);
  await h.check('pending', 404);
});

test('a repeated submission of the same files waits for a fresh decision', async t => {
  const h = await setup(t);
  await h.moderate('rejected');
  for (let index = 0; index < 2; index++) {
    const next = await h.replace(1);
    assert.equal(next.submission.snapshotRevision, h.submission.snapshotRevision);
    await h.check('pending', 404);
  }
  await h.moderate('approved');
  await h.check('approved', 200);
});

test('reviewers can moderate through a proxy that forwards plain HTTP', async t => {
  const h = await setup(t);
  const audit = t.mock.method(h.store, 'appendModerationLog');
  const send = (action: 'moderate' | 'takedown', body: object, extra: Record<string, string> = {}) =>
    h.app.request('http://' + new URL(h.appOrigin).host + '/internal/cms/html-explore/items/' + h.id + '/' + action, {
      method: 'POST', body: JSON.stringify(body), headers: {
        'content-type': 'application/json', 'x-html-community-admin-token': h.adminToken,
        'x-test-user': 'reviewer', origin: h.appOrigin, 'sec-fetch-site': 'same-origin', ...extra,
      },
    });
  const reject = { decision: 'rejected', actorId: 'someone-else' };

  assert.equal((await send('moderate', { decision: 'approved', actorId: 'someone-else' })).status, 200);
  for (const origin of ['https://other.example.test', h.appOrigin.replace('https:', 'http:'), 'null', '']) {
    assert.equal((await send('moderate', reject, { origin })).status, 403, origin);
  }
  assert.equal((await send('moderate', reject, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await send('moderate', reject, { 'x-test-user': author.userId })).status, 403);
  assert.equal((await h.current()).moderationStatus, 'approved');
  assert.equal(audit.mock.callCount(), 1);

  assert.equal((await send('takedown', { reason: 'Reported', actorId: 'someone-else' })).status, 200);
  assert.equal((await h.current()).moderationStatus, 'taken_down');
  assert.deepEqual(audit.mock.calls.map(call => (call.arguments as unknown as [{ actorId: string }])[0].actorId), ['reviewer', 'reviewer']);
});
