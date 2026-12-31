import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { apiUrl } from '../../shared/api-paths.ts';
import { createHarness } from './html-community.fixture.ts';

const author = { userId: 'user-free-1', signedIn: true, plan: 'free', displayName: 'Creator', handle: 'creator' };
const bundle = {
  title: 'Orbit', description: 'Explore planets and moons in an interactive sky chart.',
  htmlContent: '<!doctype html><html><head><title>Orbit</title></head><body><main>Orbit<canvas></canvas></main></body></html>',
};
async function setup(t: TestContext, autoApproveEnabled = false) {
  const h = await createHarness({ autoApproveEnabled });
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(author, bundle);
  const review = (decision: 'approved' | 'rejected') => h.service.moderateSubmission({
    providedToken: h.adminToken, actorId: 'reviewer', itemId: submission.id, decision,
  });
  return { ...h, submission, review, current: async () => (await h.store.getSubmission(submission.id))! };
}

for (const action of ['withdraw', 'replace', 'settings']) {
  test('a moderation decision applies to the version before ' + action, async t => {
    const h = await setup(t);
    const id = h.submission.id;
    const save = h.store.upsertSubmission.bind(h.store);
    h.store.upsertSubmission = async (item, actor) => {
      if (actor === 'moderator') {
        if (action === 'withdraw') await h.service.withdrawSubmission(author, id);
        if (action === 'replace') await h.service.uploadAndDeploy(author, {
          ...bundle, submissionId: id, htmlContent: bundle.htmlContent.replaceAll('Orbit', 'Planet'),
        });
        if (action === 'settings') await h.service.updateSubmissionSettings(author, id, { showShareShell: true });
      }
      return save(item, actor);
    };
    await assert.rejects(h.review('approved'), { status: 409, code: 'SUBMISSION_CHANGED' });
    const current = await h.current();
    assert.equal(current.visibility, action === 'withdraw' ? 'unlisted' : 'public');
    if (action === 'replace') assert.notEqual(current.snapshotRevision, h.submission.snapshotRevision);
    if (action === 'settings') assert.equal(current.showShareShell, true);
    assert.deepEqual(await h.store.listPublicSubmissions(), []);
  });
}

test('a settings save respects a concurrent review decision', async t => {
  const h = await setup(t);
  const lock = h.store.withUserLock.bind(h.store);
  h.store.withUserLock = (uid, fn) => lock(uid, scoped => fn({
    ...scoped,
    async upsertSubmission(item, actor) {
      await h.review('rejected');
      return scoped.upsertSubmission(item, actor);
    },
  }));
  await assert.rejects(h.service.updateSubmissionSettings(author, h.submission.id, { showShareShell: true }),
    { status: 409, code: 'SUBMISSION_CHANGED' });
  const current = await h.current();
  assert.equal(current.moderationStatus, 'rejected');
  assert.equal(current.showShareShell, false);
});

test('private profile submissions require explicit public visibility before review', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const owner = { ...author, userId: 'user-plus-1', plan: 'plus' };
  const { submission: item } = await h.service.uploadAndDeploy(owner, { ...bundle, visibility: 'private' });
  const input = {
    submissionId: item.id, shareUrl: item.shareUrl, snapshotRevision: item.snapshotRevision!, updatedAt: item.updatedAt,
  };
  await assert.rejects(h.service.createSubmission(owner, input), { status: 409, code: 'VISIBILITY_REQUIRED' });
  assert.equal((await h.store.getSubmission(item.id))?.visibility, 'private');

  const { submission } = await h.service.createSubmission(owner, { ...input, visibility: 'public' });
  assert.equal(submission.id, item.id);
  assert.equal(submission.visibility, 'public');
  assert.equal(submission.moderationStatus, 'pending');
});

for (const path of ['profile', 'settings', 'resubmit'] as const) {
  test('eligible works follow the same automatic policy through ' + path, async t => {
    const h = await createHarness({ autoApproveEnabled: true });
    t.after(h.cleanup);
    const { submission: item } = await h.service.uploadAndDeploy(author, {
      ...bundle, visibility: path === 'resubmit' ? 'public' : 'unlisted',
    });
    const card = path === 'resubmit' ? (await h.service.withdrawSubmission(author, item.id)).submission : item;
    const result = path === 'settings'
      ? await h.service.updateSubmissionSettings(author, item.id, { visibility: 'public' })
      : await h.service.createSubmission(author, { submissionId: card.id, shareUrl: card.shareUrl,
        snapshotRevision: card.snapshotRevision!, updatedAt: card.updatedAt });
    assert.equal(result.submission.moderationStatus, 'approved');
    assert.equal((await h.store.listPublicSubmissions()).length, 1);
  });
}

test('automatic review counts visible styled prose but excludes hidden copy', async t => {
  const h = await createHarness({ autoApproveEnabled: true });
  t.after(h.cleanup);
  for (const hidden of [true, false]) {
    const { submission } = await h.service.uploadAndDeploy(author, {
      ...bundle, description: '',
      htmlContent: bundle.htmlContent.replace('</head>', '<style>main{display:grid}.menu{display:none}</style></head>')
        .replace('<canvas>', `<p class="${hidden ? 'menu' : 'tour'}">${bundle.description}</p><canvas>`),
    });
    assert.equal(submission.moderationStatus, hidden ? 'pending' : 'approved');
  }
});

for (const [css, title, expected] of [
  ['main .tour{display:none}', 'Band', 'pending'],
  ['.tour{display:none}.tour{display:block}', 'Band', 'approved'],
  ['.tour{display:none}.broken{', 'Band', 'pending'],
  ['.tour:focus{display:none}', 'Band', 'pending'],
  ['.tour{display:none}', 'Summer tour dates for the band', 'approved'],
] as const) {
  test(`automatic review of ${title} with ${css}`, async t => {
    const h = await createHarness({ autoApproveEnabled: true });
    t.after(h.cleanup);
    const { submission } = await h.service.uploadAndDeploy(author, {
      ...bundle, title, description: '',
      htmlContent: bundle.htmlContent.replace('</head>', `<style>${css}</style></head>`)
        .replace('Orbit<canvas>', `Tour dates<p class="tour">${bundle.description}</p><canvas>`),
    });
    assert.equal(submission.moderationStatus, expected);
  });
}

test('short, duplicate and declined works wait for human review', async t => {
  const h = await setup(t, true);
  const short = await h.service.uploadAndDeploy(author, {
    ...bundle, description: '', htmlContent: bundle.htmlContent.replaceAll('Orbit', 'Sky'),
  });
  assert.equal(short.submission.moderationStatus, 'pending');
  const copy = await h.service.uploadAndDeploy(author, { ...bundle, visibility: 'unlisted' });
  const changed = await h.service.updateSubmissionSettings(author, copy.submission.id, { visibility: 'public' });
  assert.equal(changed.submission.moderationStatus, 'pending');
  await h.review('rejected');
  const card = await h.current();
  const resubmitted = await h.service.createSubmission(author, {
    submissionId: card.id, shareUrl: card.shareUrl, snapshotRevision: card.snapshotRevision!,
  });
  assert.equal(resubmitted.submission.moderationStatus, 'pending');
  assert.deepEqual(await h.store.listPublicSubmissions(), []);
});

for (const hint of ['review', 'thin', 'clean', 'unavailable', 'withdrawn']) {
  test('automatic publication waits for a current content decision: ' + hint, async t => {
    const fetchStarted = Promise.withResolvers<void>();
    const response = Promise.withResolvers<Response>();
    let calls = 0;
    const h = await createHarness({ autoApproveEnabled: true, seoLlmConfig: {
      enabled: true, model: 'fixture', apiKey: crypto.randomUUID(), baseUrl: 'https://example.invalid/internal/v1',
      reserve: async () => true, fetchImpl: async () => { calls++; fetchStarted.resolve(); return response.promise; },
    } });
    t.after(h.cleanup);
    const completed = Promise.withResolvers<void>();
    const runner = h.service['runSeoEnrichment'].bind(h.service);
    h.service['runSeoEnrichment'] = (...args) => runner(...args).finally(completed.resolve);
    const { submission } = await h.service.uploadAndDeploy(author, bundle);
    await Promise.race([fetchStarted.promise, completed.promise]);
    assert.equal(calls, 1);
    assert.equal(submission.moderationStatus, 'pending');
    assert.deepEqual(await h.store.listPublicSubmissions(), []);
    if (hint === 'withdrawn') await h.service.withdrawSubmission(author, submission.id);
    if (hint === 'unavailable') response.resolve(new Response(null, { status: 400 }));
    else response.resolve(Response.json({ choices: [{ message: { content: JSON.stringify({
      category: 'other', tags: null, seoTitle: 'Orbital overview', seoDescription: null, seoOverview: null,
      faqs: null, i18n: null, moderationHint: hint === 'withdrawn' ? 'clean' : hint,
    }) } }] }));
    await completed.promise;
    const current = await h.store.getSubmission(submission.id);
    assert.equal(current?.moderationStatus, hint === 'clean' ? 'approved' : hint === 'withdrawn' ? 'none' : 'pending');
    assert.equal((await h.store.listPublicSubmissions()).length, hint === 'clean' ? 1 : 0);
    assert.equal(calls, 1);
  });
}

for (const sameAuthor of [true, false]) {
  test('concurrent publication selects one listing ' + (sameAuthor ? 'within an account' : 'across accounts'), async t => {
    for (let round = 0; round < 3; round++) {
      const h = await createHarness({ autoApproveEnabled: true });
      t.after(h.cleanup);
      const lock = h.store.withUserLock.bind(h.store);
      for (let i = 0; i < 5; i++) {
        const title = 'Orbit ' + round + '-' + i;
        const body = JSON.stringify({ ...bundle, title, htmlContent: bundle.htmlContent.replaceAll('Orbit', title) });
        const ready = Promise.withResolvers<void>();
        let writers = 0;
        h.store.withUserLock = async (uid, fn) => {
          if (++writers === 2) ready.resolve();
          await ready.promise;
          return lock(uid, fn);
        };
        const upload = (uid: string) => h.app.request(apiUrl('html-community/upload-deploy'), {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-test-user': uid }, body,
        });
        const responses = await Promise.all([upload(author.userId), upload(sameAuthor ? author.userId : 'user-plus-1')]);
        const pair = await Promise.all(responses.map(async response => {
          assert.equal(response.status, 201);
          return (await response.json()).submission;
        }));
        assert.equal(pair[0].snapshotRevision, pair[1].snapshotRevision);
        assert.deepEqual(pair.map(row => row.moderationStatus).sort(), ['approved', 'pending']);
        const ids = new Set(pair.map(row => row.id));
        const feed = await (await h.app.request(apiUrl('html-community/feed') + '?q=Orbit')).json();
        for (const rows of [feed.items, await h.store.listPublicSubmissions(), await h.store.listModerationQueue({ status: 'pending' })]) {
          assert.equal(rows.filter((row: { id: string }) => ids.has(row.id)).length, 1);
        }
      }
    }
  });
}

for (const hint of ['review', 'thin']) {
  test('editorial review stays with the submitted version: ' + hint, async t => {
    let calls = 0;
    let available = true;
    const h = await createHarness({ autoApproveEnabled: true, seoLlmConfig: {
      enabled: true, model: 'fixture', apiKey: crypto.randomUUID(), baseUrl: 'https://example.invalid/internal/v1',
      reserve: async () => available,
      fetchImpl: async () => Response.json({ choices: [{ message: { content: JSON.stringify({
        category: 'other', tags: null, seoTitle: 'Orbit', seoDescription: null, seoOverview: null,
        faqs: null, i18n: null, moderationHint: ++calls === 1 ? hint : 'clean',
      }) } }] }),
    } });
    const jobs: Promise<unknown>[] = [];
    const run = h.service['runSeoEnrichment'].bind(h.service);
    h.service['runSeoEnrichment'] = (...args) => {
      const job = run(...args);
      jobs.push(job);
      return job;
    };
    t.after(async () => { await Promise.all(jobs); await h.cleanup(); });
    const { submission } = await h.service.uploadAndDeploy(author, bundle);
    const id = submission.id;
    const pending = async () => {
      await Promise.all(jobs);
      const row = await h.store.getSubmission(id);
      assert.equal(row?.moderationStatus, 'pending');
      assert.deepEqual(row.preflight?.listingReview, { reason: hint, revision: submission.snapshotRevision });
      assert.equal(calls, 1);
      assert.deepEqual(await h.store.listPublicSubmissions(), []);
      assert.equal((await h.store.listModerationQueue({ status: 'pending' }))[0]?.id, id);
      const feed = await (await h.app.request(apiUrl('html-community/feed') + '?q=Orbit')).json();
      assert.equal(feed.items.some((item: { id: string }) => item.id === id), false);
    };
    await pending();
    available = false;
    await h.service.updateSubmissionSettings(author, id, { showShareShell: true });
    await pending();
    available = true;
    await h.service.updateSubmissionSettings(author, id, { showShareShell: false });
    await pending();
    await h.service.withdrawSubmission(author, id);
    await h.service.updateSubmissionSettings(author, id, { visibility: 'public' });
    await pending();
    await h.service.uploadAndDeploy(author, { ...bundle, submissionId: id });
    await pending();
    if (hint === 'review') {
      await h.service.moderateSubmission({ providedToken: h.adminToken, actorId: 'reviewer', itemId: id, decision: 'approved' });
    } else {
      await h.service.uploadAndDeploy(author, {
        ...bundle, submissionId: id, htmlContent: bundle.htmlContent.replaceAll('Orbit', 'Galaxy'),
      });
    }
    await Promise.all(jobs);
    const decided = await h.store.getSubmission(id);
    assert.equal(decided?.moderationStatus, 'approved');
    assert.equal(decided.preflight?.listingReview, undefined);
    assert.equal((await h.store.listPublicSubmissions())[0]?.id, id);
  });
}
