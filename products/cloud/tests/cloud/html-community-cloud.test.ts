import { createHash } from 'node:crypto';
import { mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { apiUrl } from '../../shared/api-paths.ts';
import { createZipArchive } from '../../shared/browser-zip.ts';
import {
  injectHtmlCommunitySeo,
  renderHtmlCommunitySitemapXml,
  resolveHtmlCommunityLegacyRedirect,
} from '../../src/services/html-community/seo.ts';
import {
  dispatchHtmlCommunityCatalog,
  dispatchHtmlCommunityPublish,
} from '../../src/mcp/html-community-tools.ts';

import { createHarness, makeAuth } from './html-community.fixture.ts';

const VALID_HTML = `<!doctype html>
<html lang="en">
<head><title>Solar Orbit Toy</title></head>
<body>
  <main><h1>Solar Orbit</h1><canvas id="c" width="600" height="400"></canvas></main>
  <script>document.getElementById('c').dataset.ready = '1';</script>
</body>
</html>`;

// Minimal valid 1x1 PNG bytes (magic header verified by publisher)
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('cloud upload-deploy serves sandboxed snapshot, respects showShareShell toggle, and handles instant 410 takedown', async () => {
  const h = await createHarness();
  try {
    // 1. Deploy multi-file ZIP with an unused bloat file (tree-shaken before saving)
    const zipBytes = await createZipArchive([
      { name: 'index.html', data: new TextEncoder().encode(VALID_HTML) },
      { name: 'unused-secret.txt', data: new TextEncoder().encode('should be pruned') },
    ]);
    const uploadRes = await h.app.request(apiUrl('html-community/upload-deploy'), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: 'om_session=test',
        'x-test-user': 'user-free-1',
        'x-test-role': 'viewer',
      },
      body: JSON.stringify({
        title: 'Solar Orbit Toy',
        description: 'Interactive orbital physics toy',
        category: 'motion-3d',
        tags: ['orbit', 'canvas'],
        zipBase64: Buffer.from(zipBytes).toString('base64'),
        visibility: 'public',
        showShareShell: false,
      }),
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as {
      submission: { id: string; slug: string; shareUrl: string; showShareShell: boolean; moderationStatus: string };
      optimization: { removedFileCount: number; keptFileCount: number };
    };
    assert.equal(uploaded.submission.showShareShell, false);
    assert.equal(uploaded.submission.moderationStatus, 'pending');
    assert.equal(uploaded.optimization.keptFileCount, 1);
    assert.equal(uploaded.optimization.removedFileCount, 1);
    assert.ok(uploaded.submission.shareUrl.startsWith(`${h.shareOrigin}/share/html/`));

    // 2. Default showShareShell=false redirects directly to entry HTML
    const slug = uploaded.submission.slug;
    const rootRedirect = await h.app.request(`/share/html/${slug}`);
    assert.equal(rootRedirect.status, 302);
    assert.equal(rootRedirect.headers.get('location'), `/share/html/${slug}/index.html`);

    // 3. Snapshot entry response has strict CSP WITHOUT allow-same-origin and X-Robots-Tag noindex (pending)
    const htmlRes = await h.app.request(`/share/html/${slug}/index.html`);
    assert.equal(htmlRes.status, 200);
    const csp = htmlRes.headers.get('content-security-policy') ?? '';
    assert.match(csp, /sandbox allow-scripts/);
    assert.doesNotMatch(csp, /allow-same-origin/);
    assert.equal(htmlRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(htmlRes.headers.get('origin-agent-cluster'), '?1');

    // 4. Enable showShareShell via PATCH — both `/share/html/:slug` AND `/share/html/:slug/` (real shareUrl)
    // render review shell linking to `/html-explore/:slug`, while `?embed=1` serves raw HTML for iframe previews.
    const patchRes = await h.app.request(apiUrl(`html-community/submissions/${uploaded.submission.id}`), {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: 'om_session=test',
        'x-test-user': 'user-free-1',
      },
      body: JSON.stringify({ showShareShell: true }),
    });
    assert.equal(patchRes.status, 200);
    for (const sharePath of [`/share/html/${slug}`, `/share/html/${slug}/`]) {
      const shellRes = await h.app.request(sharePath);
      assert.equal(shellRes.status, 200, `Expected review shell on ${sharePath}`);
      const shellBody = await shellRes.text();
      assert.match(shellBody, /<iframe /);
      assert.doesNotMatch(shellBody, /\/html-explore\//);
      assert.doesNotMatch(shellBody, /allow-same-origin/);
    }
    const embedRes = await h.app.request(`/share/html/${slug}/?embed=1`);
    assert.equal(embedRes.status, 200);
    const embedBody = await embedRes.text();
    assert.match(embedBody, /Solar Orbit/);
    assert.doesNotMatch(embedBody, /OpenDesign Explore/);

    // 5. Public API must NOT expose moderation endpoint
    const noMod = await h.app.request(apiUrl(`html-community/submissions/${uploaded.submission.id}/moderate`), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test', 'x-test-user': 'user-free-1' },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(noMod.status, 404);

    // 6. Internal CMS rejects missing/wrong token, approves with editorialRank, then takes down (410 Gone)
    const unauthCms = await h.app.request('/internal/cms/html-explore/queue');
    assert.equal(unauthCms.status, 403);

    for (const action of ['moderate', 'takedown', 'enrich-seo', 'seo-review', 'retry-review-card']) {
      for (const token of ['', 'invalid']) {
        const denied = await h.app.request(`/internal/cms/html-explore/items/test-id/${action}`, {
          method: 'POST', headers: { 'x-html-community-admin-token': token }, body: '{"decision":false,"reason":false}',
        });
        assert.equal(denied.status, 403);
      }
    }

    for (const method of ['GET', 'POST']) {
      const denied = await h.app.request('/internal/cms/html-explore/seo/queue', { method });
      assert.equal(denied.status, 403);
    }

    const queueRes = await h.app.request('/internal/cms/html-explore/queue?status=pending', {
      headers: { 'x-html-community-admin-token': h.adminToken },
    });
    assert.equal(queueRes.status, 200);
    const queue = (await queueRes.json()) as { items: Array<{ id: string }>; pendingCount: number };
    assert.equal(queue.pendingCount, 1);

    const approveRes = await h.app.request(`/internal/cms/html-explore/items/${uploaded.submission.id}/moderate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-html-community-admin-token': h.adminToken, 'x-test-user': 'reviewer' },
      body: JSON.stringify({ decision: 'featured', editorialRank: 1 }),
    });
    assert.equal(approveRes.status, 200);

    for (const path of [uploaded.submission.shareUrl, `/share/html/${slug}`]) {
      const shellBody = await (await h.app.request(path)).text();
      assert.match(shellBody, /OpenDesign Explore/);
      assert.match(shellBody, /\/html-explore\//);
    }

    // An approved snapshot remains indexable without being stored by caches
    const approvedSnap = await h.app.request(`/share/html/${slug}/index.html`);
    assert.equal(approvedSnap.status, 200);
    assert.equal(approvedSnap.headers.get('x-robots-tag'), null);
    assert.equal(approvedSnap.headers.get('cache-control'), 'no-store');

    // Instant takedown -> 410 Gone immediately
    const takedownRes = await h.app.request(`/internal/cms/html-explore/items/${uploaded.submission.id}/takedown`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-html-community-admin-token': h.adminToken, 'x-test-user': 'reviewer' },
      body: JSON.stringify({ reason: 'Policy violation' }),
    });
    assert.equal(takedownRes.status, 200);
    const goneSnap = await h.app.request(`/share/html/${slug}/index.html`);
    assert.equal(goneSnap.status, 410);
    assert.equal(goneSnap.headers.get('x-robots-tag'), 'noindex, nofollow');
  } finally {
    await h.cleanup();
  }
});

test('enforces trusted share URLs, Plus Private 402 gate, free quotas, S3 profile media, and viewer-role engagement', async () => {
  const h = await createHarness({ freeDailyDeployLimit: 1 });
  try {
    // Untrusted external shareUrl rejected
    for (const shareUrl of ['https://evil.example.net/steal', '/\\evil.example.net/steal', '/\t/evil.example.net/steal']) {
      const badUrl = await h.app.request(apiUrl('html-community/submissions'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: 'om_session=test', 'x-test-user': 'user-free-1' },
        body: JSON.stringify({ title: 'Phish', shareUrl }),
      });
      assert.equal(badUrl.status, 400, JSON.stringify(shareUrl));
    }

    // Free user requesting Private visibility gets 402 PLAN_UPGRADE_REQUIRED
    const privFree = await h.app.request(apiUrl('html-community/upload-deploy'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'om_session=test', 'x-test-user': 'user-free-1' },
      body: JSON.stringify({ title: 'Secret Doc', htmlContent: VALID_HTML, visibility: 'private' }),
    });
    assert.equal(privFree.status, 402);

    // Plus user requesting Private visibility succeeds
    const privPlus = await h.app.request(apiUrl('html-community/upload-deploy'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'om_session=test', 'x-test-user': 'user-plus-1' },
      body: JSON.stringify({ title: 'Plus Secret', htmlContent: VALID_HTML, visibility: 'private' }),
    });
    assert.equal(privPlus.status, 201);

    // Free daily deploy quota (set to 1 in harness): 1st succeeds, 2nd returns 429
    const first = await h.app.request(apiUrl('html-community/upload-deploy'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'om_session=test', 'x-test-user': 'user-free-1' },
      body: JSON.stringify({ title: 'First Free', htmlContent: VALID_HTML, visibility: 'unlisted' }),
    });
    assert.equal(first.status, 201);
    const firstBody = (await first.json()) as { submission: { slug: string } };
    // Unlisted item resolves for direct `/html-explore/<slug>` SSR (HTTP 200 + noindex), while Private stays 404.
    const unlistedSeo = await h.service.findSeoItem(firstBody.submission.slug);
    assert.equal(unlistedSeo?.slug, firstBody.submission.slug);
    const privBody = (await privPlus.json()) as { submission: { slug: string } };
    assert.equal(await h.service.findSeoItem(privBody.submission.slug), null);

    const second = await h.app.request(apiUrl('html-community/upload-deploy'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'om_session=test', 'x-test-user': 'user-free-1' },
      body: JSON.stringify({ title: 'Second Free', htmlContent: VALID_HTML, visibility: 'unlisted' }),
    });
    assert.equal(second.status, 429);

    // Profile media stores object URL (zero Base64 in profile) and rejects spoofed magic bytes
    const badMedia = await h.app.request(apiUrl('html-community/profile/media'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test', 'x-test-user': 'user-free-1' },
      body: JSON.stringify({ kind: 'avatar', mime: 'image/png', dataBase64: Buffer.from('<svg></svg>').toString('base64') }),
    });
    assert.equal(badMedia.status, 400);

    const goodMedia = await h.app.request(apiUrl('html-community/profile/media'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test', 'x-test-user': 'user-free-1' },
      body: JSON.stringify({ kind: 'avatar', mime: 'image/png', dataBase64: TINY_PNG_BASE64 }),
    });
    assert.equal(goodMedia.status, 200);
    const mediaBody = (await goodMedia.json()) as { url: string; profile: { avatarUrl: string } };
    assert.match(mediaBody.url, /^\/motion-api\/html-community\/media\/[a-f0-9]{64}\.png$/);
    assert.equal(mediaBody.profile.avatarUrl, mediaBody.url);
    assert.ok(!mediaBody.profile.avatarUrl.startsWith('data:'));

    const servedMedia = await h.app.request(mediaBody.url);
    assert.equal(servedMedia.status, 200);
    assert.equal(servedMedia.headers.get('content-type'), 'image/png');
    assert.equal(servedMedia.headers.get('cache-control'), 'no-store');

    // Workspace `viewer` role can still like & comment on curated items (no workspace-editor 403)
    const feedRes = await h.app.request(apiUrl('html-community/feed'));
    const feed = (await feedRes.json()) as { items: Array<{ id: string }> };
    const targetId = feed.items[0]!.id;

    const likeRes = await h.app.request(apiUrl(`html-community/items/${targetId}/interact`), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test',
        'x-test-user': 'user-free-1',
        'x-test-role': 'viewer',
      },
      body: JSON.stringify({ action: 'like', on: true }),
    });
    assert.equal(likeRes.status, 200);

    const cmtRes = await h.app.request(apiUrl(`html-community/items/${targetId}/comments`), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test',
        'x-test-user': 'user-free-1',
        'x-test-role': 'viewer',
      },
      body: JSON.stringify({ body: 'Awesome interactive layout!', anchor: { x: 42.5, y: 28.2, label: 'Hero' } }),
    });
    assert.equal(cmtRes.status, 201);
  } finally {
    await h.cleanup();
  }
});

test('Cloud MCP tools read HTML publications and refuse publishing and moderation actions', async () => {
  const h = await createHarness();
  try {
    const auth = makeAuth({ userId: 'user-plus-1', appUserId: 'user-plus-1', role: 'owner' });
    await assert.rejects(
      dispatchHtmlCommunityPublish(auth, h.service, {
        target: 'cloud_web', action: 'publish', params: { targetKind: 'html' },
      }, {}),
      { status: 403 },
    );

    // Moderation must NEVER be callable from MCP
    await assert.rejects(
      dispatchHtmlCommunityPublish(auth, h.service, {
        target: 'html_community',
        action: 'review',
        params: { submissionId: 'sub-1', decision: 'approved' },
      }, {}),
      /Unsupported html_community action/i,
    );

    const catalog = await dispatchHtmlCommunityCatalog(auth, h.service, {
      kind: 'html_community',
      action: 'search',
      limit: 5,
    }, {});
    assert.equal(catalog.kind, 'html_community');
    assert.ok(Array.isArray(catalog.items) && catalog.items.length > 0);
  } finally {
    await h.cleanup();
  }
});

test('SEO resolves legacy /html 301 to /html-explore, prevents Soft-404, and emits non-duplicate sitemap locales', async () => {
  assert.equal(resolveHtmlCommunityLegacyRedirect('/html', '?sort=trending'), '/html-explore?sort=trending');
  assert.equal(resolveHtmlCommunityLegacyRedirect('/zh-CN/html/my-app'), '/zh/html-explore/my-app');
  assert.equal(resolveHtmlCommunityLegacyRedirect('/html/tag/webgl', '?x=1'), '/html-explore/tag/webgl?x=1');
  assert.equal(resolveHtmlCommunityLegacyRedirect('/zh/html/tag/webgl'), '/zh/html-explore/tag/webgl');
  assert.equal(resolveHtmlCommunityLegacyRedirect('/html-explore/my-app'), null);

  const shell = '<!doctype html><html lang="en"><head><!-- openmotion:metadata --><title>Old</title><!-- /openmotion:metadata --></head><body><div id="root"><div class="motion-loading" data-full-page role="status"><span class="motion-loading-mark"></span></div></div><script></script></body></html>';
  const missingHtml = injectHtmlCommunitySeo(shell, '/html-explore/does-not-exist', 'https://open-design.ai', null, { notFound: true });
  assert.match(missingHtml, /<meta name="robots" content="noindex, nofollow" \/>/);

  const hubHtml = injectHtmlCommunitySeo(shell, '/html-explore', 'https://open-design.ai', null);
  assert.match(hubHtml, /<meta name="robots" content="index, follow" \/>/);
  assert.match(hubHtml, /OpenDesign Explore/);
  assert.match(hubHtml, /https:\/\/open-design\.ai\/html-explore/);
  assert.match(hubHtml, /class="motion-loading"/, 'Must preserve native loading splash so JS browsers never flash raw SEO HTML');
  assert.match(hubHtml, /<noscript><main data-seo-ssr="true"/, 'SSR fallback summary must be wrapped inside <noscript>');

  const h = await createHarness();
  try {
    const items = await h.service.listPublicSeoItems();
    const xml = renderHtmlCommunitySitemapXml('https://open-design.ai', items);
    assert.match(xml, /https:\/\/open-design\.ai\/html-explore<\/loc>/);
    assert.match(xml, /https:\/\/open-design\.ai\/zh\/html-explore<\/loc>/);
    // An English-only item without ja translation must NOT emit /ja/html-explore/<slug>
    const enOnly = items.find((i) => !i.i18n?.ja);
    if (enOnly) {
      assert.ok(!xml.includes(`/ja/html-explore/${enOnly.slug}`), 'Should not emit untranslated locale URL in sitemap');
    }
  } finally {
    await h.cleanup();
  }
});

const owner = { userId: 'user-plus-1', signedIn: true, plan: 'plus', displayName: 'Creator', handle: 'creator' };
const bundle = {
  title: 'Orbit',
  showShareShell: true,
  files: [
    { path: 'index.html', text: VALID_HTML.replace('</body>', '<script src="orbit.js"></script></body>') },
    { path: 'orbit.js', text: 'void 0;' },
  ],
};

const freeOwner = { ...owner, userId: 'user-free-1', plan: 'free' };

for (const action of ['deployment', 'settings', 'submission']) {
  test(`public link quotas apply to ${action} visibility changes`, async (t) => {
    const h = await createHarness({ freeMaxPublicLinks: 1, freeDailyDeployLimit: action === 'deployment' ? 3 : 2 });
    t.after(h.cleanup);
    const first = await h.service.uploadAndDeploy(freeOwner, { ...bundle, visibility: 'public' });
    const { submission } = await h.service.uploadAndDeploy(freeOwner, { ...bundle, visibility: 'unlisted' });
    const input = { submissionId: submission.id, visibility: 'public' as const };
    const publish = () => {
      if (action === 'deployment') return h.service.uploadAndDeploy(freeOwner, { ...bundle, ...input });
      if (action === 'submission') return h.service.createSubmission(freeOwner, input);
      return h.service.updateSubmissionSettings(freeOwner, submission.id, { visibility: input.visibility });
    };
    await assert.rejects(publish, { status: 402, code: 'PUBLIC_LINK_QUOTA_EXCEEDED' });
    assert.equal((await h.store.getSubmission(submission.id))?.visibility, 'unlisted');
    await h.service.withdrawSubmission(freeOwner, first.submission.id);
    assert.equal((await publish()).submission.visibility, 'public');
  });
}

test('existing public links remain editable at the account limits', async (t) => {
  const h = await createHarness({ freeMaxPublicLinks: 1, freeDailyDeployLimit: 1 });
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(freeOwner, { ...bundle, visibility: 'public' });
  const input = { submissionId: submission.id, visibility: 'public' as const };
  await assert.rejects(h.service.uploadAndDeploy(freeOwner, { ...bundle, ...input }), {
    status: 429, code: 'DAILY_DEPLOY_QUOTA_EXCEEDED',
  });
  await h.service.createSubmission(freeOwner, input);
  const updated = await h.service.updateSubmissionSettings(freeOwner, submission.id, { title: 'Voyage' });
  assert.equal(updated.submission.title, 'Voyage');
  assert.equal(updated.submission.visibility, 'public');
});

test('paid accounts retain public publishing across visibility changes', async (t) => {
  const h = await createHarness({ freeMaxPublicLinks: 1, freeDailyDeployLimit: 1 });
  t.after(h.cleanup);
  await h.service.uploadAndDeploy(owner, { ...bundle, visibility: 'public' });
  const { submission } = await h.service.uploadAndDeploy(owner, { ...bundle, visibility: 'private' });
  await h.service.updateSubmissionSettings(owner, submission.id, { visibility: 'public' });
  await h.service.withdrawSubmission(owner, submission.id);
  const updated = await h.service.uploadAndDeploy(owner, { ...bundle, submissionId: submission.id, visibility: 'public' });
  assert.equal(updated.submission.visibility, 'public');
});

for (const action of ['withdraw', 'submit', 'deploy', 'settings', 'delete', 'concurrent update']) {
  test(`moderation remains authoritative during owner ${action}`, async (t) => {
    const h = await createHarness();
    t.after(h.cleanup);
    const { submission } = await h.service.uploadAndDeploy(owner, bundle);
    const { id, slug } = submission;
    const review = { actorId: 'reviewer', providedToken: h.adminToken, itemId: id };
    const takeDown = () => h.service.moderateSubmission({ ...review, decision: 'taken_down' });
    if (action === 'concurrent update') {
      const save = h.store.upsertSubmission.bind(h.store);
      t.mock.method(h.store, 'upsertSubmission', async (item: typeof submission) => {
        await takeDown();
        return save(item);
      }, { times: 1 });
    } else {
      await takeDown();
    }
    const change = () => {
      switch (action) {
        case 'withdraw': return h.service.withdrawSubmission(owner, id);
        case 'submit': return h.service.createSubmission(owner, { submissionId: id });
        case 'deploy': return h.service.uploadAndDeploy(owner, { ...bundle, submissionId: id });
        case 'delete': return h.service.deleteSubmission(owner, id);
        default: return h.service.updateSubmissionSettings(owner, id, { visibility: 'unlisted' });
      }
    };
    await assert.rejects(change, { status: 410 });
    for (const suffix of ['', '?raw=1', '/index.html', '/orbit.js']) {
      assert.equal((await h.app.request(`/share/html/${slug}${suffix}`)).status, 410);
    }
    await h.service.moderateSubmission({ ...review, decision: 'approved' });
    assert.equal((await h.app.request(`/share/html/${slug}/index.html`)).status, 200);
  });
}

test('share responses require a fresh publication check for every request', async (t) => {
  const h = await createHarness();
  t.after(h.cleanup);
  const { submission: { id, slug } } = await h.service.uploadAndDeploy(owner, bundle);
  const review = { actorId: 'reviewer', providedToken: h.adminToken, itemId: id };
  const paths = ['', '?raw=1', '/', '/index.html', '/orbit.js'];
  for (const decision of ['approved', 'taken_down'] as const) {
    await h.service.moderateSubmission({ ...review, decision });
    for (const suffix of paths) {
      const res = await h.app.request(`/share/html/${slug}${suffix}`);
      assert.equal(res.status, decision === 'taken_down' ? 410 : suffix === '?raw=1' ? 302 : 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(res.headers.get('cdn-cache-control'), 'no-store');
    }
  }
});

test('private snapshots require verified access before rendering or storage reads', async (t) => {
  const h = await createHarness();
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(owner, { ...bundle, visibility: 'private' });
  const read = t.mock.method(h.service, 'readSnapshotFile');
  const root = `/share/html/${submission.slug}`;
  const paths = [root, new URL(submission.shareUrl).pathname, root + '/index.html', root + '/orbit.js'];
  const responses = await Promise.all(paths.map((path) => h.app.request(path)));
  assert.deepEqual(responses.map((res) => res.status), [404, 404, 404, 404]);
  assert.equal(read.mock.callCount(), 0);
  assert.equal((await h.service.getItem(owner, submission.id)).item.id, submission.id);
  await h.service.updateSubmissionSettings(owner, submission.id, { visibility: 'unlisted' });
  assert.equal((await h.app.request(root + '/orbit.js')).status, 200);
});

test('large optimized scripts receive a complete check or wait for editorial review', async (t) => {
  const h = await createHarness({ autoApproveEnabled: true });
  t.after(h.cleanup);
  for (const size of [1_500_000, 1_500_001, 2_100_000]) {
    const script = 'const data="' + 'a'.repeat(size - 14) + '";';
    assert.equal(script.length, size);
    const { submission } = await h.service.uploadAndDeploy(owner, {
      ...bundle, description: 'Explore the motion of planets around the Sun.',
      files: [bundle.files[0]!, { path: 'orbit.js', text: script }],
    });
    assert.equal(submission.preflight?.fileCount, 2);
    if (size <= 1_500_001) {
      assert.equal(submission.moderationStatus, 'approved');
      assert.equal(submission.preflight?.ok, true);
    } else {
      assert.equal(submission.moderationStatus, 'pending');
      assert.equal(submission.preflight?.ok, false);
      assert.ok(submission.preflight?.warnings.length);
      assert.equal(await h.service.getSnapshotAccess(submission.slug!), null);
      await h.service.moderateSubmission({
        actorId: 'reviewer', providedToken: h.adminToken, itemId: submission.id, decision: 'approved',
      });
      assert.ok(await h.service.getSnapshotAccess(submission.slug!));
    }
  }
});

test('only complete script checks qualify for automatic approval', async (t) => {
  const h = await createHarness({ autoApproveEnabled: true });
  t.after(h.cleanup);
  const normal = await h.service.uploadAndDeploy(owner, {
    title: 'Survey', description: 'Choose your favorite orbit and compare the results.',
    htmlContent: VALID_HTML.replace('</body>', '<form action="./results"><input name="choice"></form><script type="module">export const ready = true;</script></body>'),
  });
  assert.equal(normal.submission.moderationStatus, 'approved');
  for (const text of ['const value =', 'void 0;'.repeat(50_000)]) {
    const { submission } = await h.service.uploadAndDeploy(owner, {
      ...bundle, files: [bundle.files[0]!, { path: 'orbit.js', text }],
    });
    assert.equal(submission.moderationStatus, 'pending');
    assert.equal(submission.preflight?.ok, false);
    assert.ok(submission.preflight?.warnings.length);
    assert.equal(submission.preflight?.blockers, undefined);
    const changed = await h.service.updateSubmissionSettings(owner, submission.id, { visibility: 'unlisted' });
    assert.equal(changed.submission.moderationStatus, 'pending');
    assert.equal(await h.service.getSnapshotAccess(submission.id), null);
  }
});

test('link submissions request fresh review when the complete bundle is unavailable', async (t) => {
  const h = await createHarness({ autoApproveEnabled: true });
  t.after(h.cleanup);
  const deployed = await h.service.uploadAndDeploy(owner, bundle);
  assert.equal(deployed.submission.preflight?.ok, true);
  const updated = await h.service.createSubmission(owner, {
    submissionId: deployed.submission.id, visibility: 'public',
  });
  const linked = await h.service.createSubmission(owner, {
    title: 'Orbit', shareUrl: deployed.submission.shareUrl, visibility: 'unlisted',
  });
  for (const { submission } of [updated, linked]) {
    assert.equal(submission.moderationStatus, 'pending');
    assert.equal(submission.preflight?.ok, false);
    assert.equal(submission.preflight?.fileCount, 0);
    assert.ok(submission.preflight?.warnings.length);
    assert.equal(await h.service.getSnapshotAccess(submission.id), null);
  }
});

test('the cloud upload endpoint declines legacy local preview requests', async (t) => {
  const h = await createHarness();
  t.after(h.cleanup);
  const upload = t.mock.method(h.service, 'uploadAndDeploy');
  const response = await h.app.request(apiUrl('html-community/upload-deploy'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-user': owner.userId },
    body: JSON.stringify({ ...bundle, allowLocalFallback: true }),
  });
  assert.equal(response.status, 400);
  assert.equal(upload.mock.callCount(), 0);
});

for (const action of ['create', 'deploy', 'settings', 'submit', 'daily']) {
  test(`author quotas serialize concurrent ${action} requests`, async t => {
    const daily = action === 'daily';
    const h = await createHarness({ freeMaxPublicLinks: 1, freeDailyDeployLimit: daily ? 1 : 10 });
    t.after(h.cleanup);
    const pending = action === 'create' || daily ? [] : await Promise.all(
      [1, 2].map(() => h.service.uploadAndDeploy(freeOwner, { ...bundle, visibility: 'unlisted' })),
    );
    const publish = (index: number) => {
      const submissionId = pending[index]?.submission.id;
      const visibility = daily ? 'unlisted' : 'public';
      if (action === 'settings') return h.service.updateSubmissionSettings(freeOwner, submissionId!, { visibility });
      if (action === 'submit') return h.service.createSubmission(freeOwner, { submissionId, visibility });
      return h.service.uploadAndDeploy(freeOwner, { ...bundle, visibility, submissionId });
    };
    const results = await Promise.allSettled([publish(0), publish(1)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const rejected = results.find(r => r.status === 'rejected');
    assert.deepEqual([rejected?.reason.code, rejected?.reason.details?.limit], [daily ? 'DAILY_DEPLOY_QUOTA_EXCEEDED' : 'PUBLIC_LINK_QUOTA_EXCEEDED', 1]);
    const saved = await h.store.listAuthorSubmissions(freeOwner.userId);
    assert.equal(saved.filter(item => daily || item.visibility === 'public').length, 1);
    assert.equal((await h.service.uploadAndDeploy(owner, bundle)).submission.visibility, 'public');
  });
}

for (const [viewer, mib] of [[freeOwner, 20], [owner, 50]] as const) {
  test(`the upload endpoint accepts exactly ${mib} MiB for ${viewer.plan} and explains excess bytes`, async t => {
    const h = await createHarness();
    t.after(h.cleanup);
    const limit = mib * 1024 * 1024;
    const upload = (size: number) => {
      const bytes = Buffer.alloc(size, 32);
      bytes.write(VALID_HTML);
      return h.app.request(apiUrl('html-community/upload-deploy'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-user': viewer.userId },
        body: JSON.stringify({ files: [{ path: 'index.html', contentBase64: bytes.toString('base64') }] }),
      });
    };
    const accepted = await upload(limit);
    assert.equal(accepted.status, 201);
    assert.equal((await accepted.json()).optimization.keptBytes, limit);
    const excess = await upload(limit + 1);
    assert.equal(excess.status, 413);
    const { error } = await excess.json();
    assert.equal(error.code, 'BUNDLE_TOO_LARGE');
    assert.match(error.message, new RegExp(mib + ' MiB'));
  });
}

test('direct detail links respect the current publication state', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(owner, { ...bundle, visibility: 'private' });
  const { id, slug } = submission;
  const open = () => h.service.getItem(freeOwner, slug);
  await assert.rejects(open, { status: 404 });
  await h.service.updateSubmissionSettings(owner, id, { visibility: 'public' });
  const review = { actorId: 'reviewer', providedToken: h.adminToken, itemId: id };
  await h.service.moderateSubmission({ ...review, decision: 'approved' });
  assert.equal((await open()).item.id, id);
  await h.service.moderateSubmission({ ...review, decision: 'taken_down' });
  await assert.rejects(open, { status: 404 });
});

test('a renewed community submission waits for approval and uses a public slot', async t => {
  const h = await createHarness({ freeMaxPublicLinks: 1 });
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(freeOwner, bundle);
  const { id, title, shareUrl } = submission;
  await h.service.withdrawSubmission(freeOwner, id);
  const submit = () => h.app.request(apiUrl('html-community/submissions'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-user': freeOwner.userId },
    body: JSON.stringify({ submissionId: id, title, shareUrl }),
  });
  const second = await h.service.uploadAndDeploy(freeOwner, bundle);
  assert.equal((await submit()).status, 402);
  await h.service.withdrawSubmission(freeOwner, second.submission.id);
  const result = await submit();
  assert.equal(result.status, 201);
  const pending = (await result.json()).submission;
  assert.equal(pending.visibility, 'public');
  assert.equal(pending.moderationStatus, 'pending');
  assert.equal((await h.store.listPublicSubmissions()).length, 0);
  await h.service.moderateSubmission({ actorId: 'reviewer', providedToken: h.adminToken, itemId: id, decision: 'approved' });
  assert.deepEqual((await h.store.listPublicSubmissions()).map(item => item.id), [id]);
});

for (const [local, billing, expected] of [
  ['free', { plan: 'plus' }, 'plus'],
  ['plus', { plan: 'free' }, 'free'],
  ['plus', { plan: 'unknown', unavailable: true }, 'unknown'],
  ['plus', undefined, 'plus'],
] as const) {
  test(`community uses the account plan for ${local} with ${billing?.plan ?? 'local fallback'}`, async t => {
    const h = await createHarness({ billing });
    t.after(h.cleanup);
    const headers = { 'content-type': 'application/json', 'x-test-user': `user-${local}-1`, cookie: 'om_session=test' };
    const profile = await h.app.request(apiUrl('html-community/profile'), { headers });
    assert.equal((await profile.json()).account.plan, expected);
    const result = await h.app.request(apiUrl('html-community/upload-deploy'), {
      method: 'POST', headers, body: JSON.stringify({ ...bundle, visibility: 'private' }),
    });
    assert.equal(result.status, expected === 'plus' ? 201 : 402);
  });
}

test('pending share pages keep the author detail available without offering a public detail link', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(owner, bundle);
  assert.equal(submission.moderationStatus, 'pending');
  assert.equal((await h.service.getItem(owner, submission.slug!)).item.id, submission.id);
  await assert.rejects(h.service.getItem(freeOwner, submission.slug!), { status: 404 });
  const response = await h.app.request(submission.shareUrl);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<iframe /);
  assert.doesNotMatch(html, /href="[^"]*\/html-explore\//);
});

test('static bundled resources resolve inside the published creation', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const files = [
    { path: 'index.html', text: VALID_HTML.replace('</body>', `
      <link rel="stylesheet" href="/assets/theme.css">
      <script type="module" src="/assets/main.js?v=1"></script>
      <img src="/assets/star.svg#icon"><img src="/missing.png">
      <script type="module">import '/assets/orbit.js';</script></body>`) },
    { path: 'assets/main.js', text: "import { orbit } from '/assets/orbit.js'; export * from '/assets/orbit.js'; import('/assets/orbit.js'); const path = '/assets/orbit.js'; import('/assets/orbit.js' + path); import '/assets/orbit.js'" },
    { path: 'assets/orbit.js', text: 'export const orbit = 1;' },
    { path: 'assets/theme.css', text: "body { background: url('/assets/star.svg#icon'); }" },
    { path: 'assets/star.svg', text: '<svg></svg>' },
  ];
  const { submission } = await h.service.uploadAndDeploy(owner, { files });
  const read = async (path: string) => {
    const response = await h.app.request(new URL(path, submission.shareUrl).href);
    assert.equal(response.status, 200, path);
    return response.text();
  };
  const html = await read('index.html');
  assert.match(html, /src="(?:\.\/)?assets\/main\.js\?v=1"/);
  assert.match(html, /href="(?:\.\/)?assets\/theme\.css"/);
  assert.match(html, /import '(?:\.\/)?assets\/orbit\.js'/);
  assert.match(html, /src="\/missing\.png"/);
  const script = await read('assets/main.js');
  assert.equal(script.match(/'\.\/orbit\.js'/g)?.length, 4);
  assert.ok(script.includes("const path = '/assets/orbit.js'; import('/assets/orbit.js' + path)"));
  assert.match(await read('assets/theme.css'), /url\('\.?\/?star\.svg#icon'\)/);
  assert.match(await read('assets/orbit.js'), /orbit = 1/);
  assert.equal(await read('assets/star.svg'), '<svg></svg>');
});

test('encoded uploads report the request limit before processing oversized content', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const result = await h.app.request(apiUrl('html-community/upload-deploy'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-user': owner.userId },
    body: JSON.stringify({ zipBase64: 'A'.repeat(69 * 1024 * 1024) }),
  });
  assert.equal(result.status, 413);
  assert.match((await result.json()).error.message, /69 MiB/);
});

for (const path of ['feed', 'items/canvas-gauges-dashboard']) {
  test(`public HTML ${path} treats a rejected session cookie as a guest`, async t => {
    const h = await createHarness();
    t.after(h.cleanup);
    const url = apiUrl(`html-community/${path}`);
    const signedIn = { cookie: 'om_session=valid', 'x-test-user': owner.userId };
    const like = await h.app.request(apiUrl('html-community/items/canvas-gauges-dashboard/interact'), {
      method: 'POST',
      headers: { ...signedIn, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'like', on: true }),
    });
    assert.equal(like.status, 200);
    const viewer = async (headers: Record<string, string>) => {
      const response = await h.app.request(url, { headers });
      assert.equal(response.status, 200);
      return (await response.json()).viewer;
    };
    const guest = await viewer({});
    const member = await viewer(signedIn);
    if (path === 'feed') {
      assert.equal(guest.viewerId, 'guest');
      assert.equal(member.viewerId, owner.userId);
    } else {
      assert.equal(guest.liked, false);
      assert.equal(member.liked, true);
    }
    const expired = { cookie: 'om_session=expired' };
    assert.equal((await h.app.request(url, { headers: { ...expired, authorization: 'Bearer invalid' } })).status, 401);
    assert.deepEqual(await viewer(expired), guest);
  });
}

test('public HTML reads preserve session service failures', async t => {
  const h = await createHarness({ authenticate: async c => c.json({ error: 'Unavailable' }, 503) });
  t.after(h.cleanup);
  for (const path of ['feed', 'items/canvas-gauges-dashboard']) {
    const response = await h.app.request(apiUrl(`html-community/${path}`), { headers: { cookie: 'om_session=test' } });
    assert.equal(response.status, 503);
  }
});

test('rejected HTML sessions cannot access private works, personal routes or writes', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(owner, { ...bundle, visibility: 'private' });
  const headers = { cookie: 'om_session=expired' };
  const request = (path: string, method = 'GET') => h.app.request(apiUrl(`html-community/${path}`), { method, headers });
  assert.equal((await request('profile')).status, 401);
  assert.equal((await request(`submissions/${submission.id}/author-preview`)).status, 401);
  assert.equal((await request('items/canvas-gauges-dashboard/interact', 'POST')).status, 401);
  assert.equal((await request('submissions', 'POST')).status, 401);
  assert.equal((await request(`items/${submission.slug}`)).status, 404);
  assert.equal((await request('items/missing-work')).status, 404);
});

test('private creation details open only for the signed-in owner', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(owner, { ...bundle, visibility: 'private' });
  const url = apiUrl(`html-community/items/${submission.id}`);
  const open = (userId: string) => h.app.request(url, { headers: { authorization: 'session', 'x-test-user': userId } });
  assert.equal((await open(owner.userId)).status, 200);
  assert.equal((await open(freeOwner.userId)).status, 404);
  assert.equal((await h.app.request(url)).status, 404);
});

test('successful versions consume rolling deployment slots even after deletion', async t => {
  const h = await createHarness({ freeDailyDeployLimit: 3 });
  t.after(h.cleanup);
  const create = () => h.service.uploadAndDeploy(freeOwner, bundle);
  const items = await Promise.all([create(), create()]);
  const updates = await Promise.allSettled(items.map(({ submission }) => h.service.uploadAndDeploy(freeOwner, {
    submissionId: submission.id, htmlContent: VALID_HTML,
  })));
  assert.equal(updates.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(updates.find(result => result.status === 'rejected')?.reason.code, 'DAILY_DEPLOY_QUOTA_EXCEEDED');
  for (const { submission } of items) await h.service.deleteSubmission(freeOwner, submission.id);
  assert.equal(await h.store.countAuthorDailyDeploys(freeOwner.userId, 0), 3);
  await assert.rejects(create, { status: 429 });
});

test('unsafe text at the end of a large script is rejected before any snapshot or submission write', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const publish = t.mock.method(h.publisher, 'publishBundle');
  const save = t.mock.method(h.store, 'upsertSubmission');
  for (const size of [1_500_000, 1_500_001, 2_100_000]) {
    const text = 'field.type = "password";'.padStart(size);
    await assert.rejects(h.service.uploadAndDeploy(owner, {
      files: [bundle.files[0]!, { path: 'orbit.js', text }],
    }), { code: 'SAFETY_CHECK_FAILED' });
  }
  await assert.rejects(h.service.uploadAndDeploy(owner, {
    files: [bundle.files[0]!, { path: 'orbit.js', text: 'const invalid ='.padStart(1_500_001) }],
  }), { code: 'SAFETY_CHECK_FAILED' });
  assert.equal(publish.mock.callCount(), 0);
  assert.equal(save.mock.callCount(), 0);
});

test('paid ZIP uploads larger than 25 MiB survive Base64 encoding', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const zip = await createZipArchive([
    { name: 'index.html', data: Buffer.from(VALID_HTML.replace('</body>', '<img src="image.png"></body>')) },
    { name: 'image.png', data: Buffer.alloc(26 * 1024 * 1024) },
  ], { deflate: false });
  assert.ok(zip.byteLength > 25 * 1024 * 1024);
  const result = await h.app.request(apiUrl('html-community/upload-deploy'), {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-test-user': owner.userId },
    body: JSON.stringify({ zipBase64: Buffer.from(zip).toString('base64') }),
  });
  assert.equal(result.status, 201);
  assert.ok((await result.json()).optimization.keptBytes > 25 * 1024 * 1024);
});

test('failed local avatar and cover writes leave the profile intact', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const key = createHash('sha256').update(Buffer.from(TINY_PNG_BASE64, 'base64')).digest('hex') + '.png';
  await mkdir(path.join(h.dataDir, 'html-community/media', key), { recursive: true });
  const save = t.mock.method(h.store, 'saveProfile');
  for (const kind of ['avatar', 'cover'] as const) {
    await assert.rejects(h.service.uploadProfileMedia(owner, { kind, mime: 'image/png', dataBase64: TINY_PNG_BASE64 }));
  }
  assert.equal(save.mock.callCount(), 0);
});

test('profile submissions keep the hosted snapshot available throughout review and withdrawal', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(freeOwner, {
    ...bundle, visibility: 'unlisted', showShareShell: false,
  });
  const { id, title, shareUrl, category, tags } = submission;
  const headers = { 'content-type': 'application/json', 'x-test-user': freeOwner.userId };
  const submit = () => h.app.request(apiUrl('html-community/submissions'), {
    method: 'POST', headers, body: JSON.stringify({ submissionId: id, title, shareUrl, category, tags }),
  });
  const withdraw = () => h.app.request(apiUrl(`html-community/submissions/${id}/withdraw`), { method: 'POST', headers });
  const open = async () => {
    const response = await h.app.request(shareUrl);
    return response.status === 302 ? h.app.request(response.headers.get('location')!) : response;
  };
  const check = async (pending: boolean) => {
    const response = await open();
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Solar Orbit/);
    const stored = await h.store.getSubmission(id);
    assert.equal(stored?.visibility, pending ? 'public' : 'unlisted');
    assert.equal(stored?.moderationStatus, pending ? 'pending' : 'none');
    assert.deepEqual(stored?.preflight, submission.preflight);
    assert.equal(stored?.snapshotRevision, submission.snapshotRevision);
    assert.equal(stored?.entryPath, submission.entryPath);
    const feed = await h.service.getFeed({ ...freeOwner, userId: null, signedIn: false }, { query: title });
    assert.ok(!feed.items.some(item => item.id === id));
  };
  await check(false);
  assert.equal((await submit()).status, 201);
  await check(true);
  assert.equal((await withdraw()).status, 200);
  await check(false);
  assert.equal((await submit()).status, 201);
  await check(true);
  await h.service.moderateSubmission({ actorId: 'reviewer', providedToken: h.adminToken, itemId: id, decision: 'taken_down' });
  assert.equal((await submit()).status, 410);
  assert.equal((await withdraw()).status, 410);
  assert.equal((await open()).status, 410);
});

test('new links and changed destinations still need a manual review', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(freeOwner, { ...bundle, visibility: 'unlisted' });
  const { shareUrl } = (await h.service.uploadAndDeploy(freeOwner, {
    ...bundle, title: 'Other', htmlContent: '<!doctype html><title>Other</title><main>Another chart</main>', visibility: 'unlisted',
  })).submission;
  for (const submissionId of [undefined, submission.id]) {
    const linked = await h.service.createSubmission(freeOwner, { submissionId, title: 'Orbit', shareUrl });
    assert.equal(linked.submission.preflight?.ok, false);
    assert.equal(linked.submission.moderationStatus, 'pending');
    assert.equal(await h.service.getSnapshotAccess(linked.submission.id), null);
  }
});

test('profile media reports a failed write without saving an unusable URL', async (t) => {
  const h = await createHarness();
  t.after(h.cleanup);
  const bytes = Buffer.from(TINY_PNG_BASE64, 'base64');
  const key = createHash('sha256').update(bytes).digest('hex') + '.png';
  const dir = path.join(h.dataDir, 'html-community', 'media');
  await mkdir(path.join(dir, key), { recursive: true });
  const before = await h.store.getProfile('user-free-1');
  const res = await h.app.request(apiUrl('html-community/profile/media'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-user': 'user-free-1' },
    body: JSON.stringify({ kind: 'avatar', mime: 'image/png', dataBase64: TINY_PNG_BASE64 }),
  });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: { code: 'MEDIA_WRITE_FAILED', message: 'Could not save profile image' } });
  assert.deepEqual(await h.store.getProfile('user-free-1'), before);
  assert.deepEqual(await readdir(dir), [key]);
});

test('curated HTML frames use exact reviewed origins and creator pages filter public works', async () => {
  const { buildStudioDocumentSecurityHeaders } = await import('../../src/entrypoints/studio-document-headers.ts');
  const headers = buildStudioDocumentSecurityHeaders({ enforce: true, htmlCommunityEnabled: true });
  const frames = headers['Content-Security-Policy'].split('; ').find(rule => rule.startsWith('frame-src '))!.split(' ');
  assert.ok(frames.includes('https://excalidraw.com'));
  assert.ok(!buildStudioDocumentSecurityHeaders({ enforce: true })['Content-Security-Policy'].includes('https://excalidraw.com'));
  assert.ok(!frames.includes('https://canvas-gauges.com'));
  assert.ok(!frames.includes('https:') && !frames.includes('*'));
  const h = await createHarness();
  try {
    const viewer = { userId: null, displayName: 'Guest', handle: 'guest', signedIn: false };
    const feed = await h.service.getFeed(viewer);
    for (const item of feed.items) {
      if (item.sourceKind === 'open-source' && item.previewUrl && !item.previewUrl.startsWith('/')) assert.ok(frames.includes(new URL(item.previewUrl).origin));
    }
    assert.ok(feed.hotItems7d.some(entry => entry.i18n?.['zh-CN']?.title));
    const author = feed.items[0]!.authorId;
    const response = await h.app.request(apiUrl(`html-community/feed?author=${encodeURIComponent(author)}`));
    const data = await response.json() as { items: Array<{ authorId: string }> };
    assert.ok(data.items.length && data.items.every(item => item.authorId === author));
  } finally {
    await h.cleanup();
  }
});


test('hosted gauges demo replaces the original address and runs without network or same-origin access', async t => {
  const { hostedDemoPreviewUrl } = await import('../../shared/html-community-hosted-demos.ts');
  const h = await createHarness();
  t.after(h.cleanup);
  const viewer = { userId: null, displayName: 'Guest', handle: 'guest', signedIn: false };
  const { item } = await h.service.getItem(viewer, 'canvas-gauges-dashboard');
  assert.equal(item.previewUrl, hostedDemoPreviewUrl('https://canvas-gauges.com/'));
  assert.ok(item.previewUrl!.startsWith('/'));
  assert.equal(item.shareUrl, 'https://canvas-gauges.com/');
  assert.equal(hostedDemoPreviewUrl('https://excalidraw.com/'), 'https://excalidraw.com/');

  const response = await h.app.request(item.previewUrl!);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Content-Type')!, /^text\/html/);
  const csp = response.headers.get('Content-Security-Policy')!;
  assert.match(csp, /^sandbox allow-scripts allow-popups; default-src 'none'/);
  assert.doesNotMatch(csp, /allow-same-origin|https:(?!\/\/)|connect-src/);
  const html = await response.text();
  assert.match(html, /Copyright \(c\) 2016 Mykhailo Stadnyk/);
  assert.doesNotMatch(html, /\/\* gauge\.min\.js \*\/|<(?:script|link|img|iframe)[^>]+(?:src|href)=/);
  assert.equal((await h.app.request(apiUrl('html-community/preview/demos/unknown'))).status, 404);
});

test('community data and both profile media kinds stay out of browser and shared caches', async t => {
  const h = await createHarness();
  t.after(h.cleanup);
  const { submission } = await h.service.uploadAndDeploy(owner, bundle);
  const paths = ['feed', 'items/' + submission.id, 'profile', 'media/missing'].map(p => apiUrl('html-community/' + p));
  for (const kind of ['avatar', 'cover']) {
    const result = await h.app.request(apiUrl('html-community/profile/media'), {
      method: 'POST', headers: { 'x-test-user': 'user-free-1', 'content-type': 'application/json' },
      body: JSON.stringify({ kind, mime: 'image/png', dataBase64: TINY_PNG_BASE64 }),
    });
    assert.equal(result.status, 200);
    const { url } = await result.json() as { url: string };
    assert.equal((await h.app.request(url)).status, 200);
    paths.push(url);
  }
  for (const path of paths) {
    const result = await h.app.request(path);
    assert.equal(result.headers.get('Cache-Control'), 'no-store', path);
    assert.equal(result.headers.get('CDN-Cache-Control'), 'no-store', path);
  }
});

for (const action of ['moderate', 'takedown']) {
  test('CMS ' + action + ' requires an independent reviewer and ignores client attribution', async t => {
    const h = await createHarness();
    t.after(h.cleanup);
    const { submission } = await h.service.uploadAndDeploy({ ...owner, userId: 'user-free-1' }, bundle);
    const audit = t.mock.method(h.store, 'appendModerationLog');
    const request = (user?: string) => h.app.request('/internal/cms/html-explore/items/' + submission.id + '/' + action, {
      method: 'POST',
      headers: { 'x-html-community-admin-token': h.adminToken, ...(user ? { 'x-test-user': user } : {}) },
      body: JSON.stringify({ decision: 'approved', actorId: 'someone-else' }),
    });
    assert.equal((await request()).status, 401);
    assert.equal((await request('outside')).status, 403);
    assert.equal((await request('user-free-1')).status, 403);
    assert.equal(audit.mock.callCount(), 0);
    assert.equal((await h.store.getSubmission(submission.id))?.moderationStatus, 'pending');
    assert.equal((await request('reviewer')).status, 200);
    assert.equal(audit.mock.calls[0]!.arguments[0].actorId, 'reviewer');
  });
}

test('a handle the user typed is rejected when taken instead of being changed', async (t) => {
  const h = await createHarness();
  t.after(h.cleanup);
  const save = h.store.saveProfile.bind(h.store);
  t.mock.method(h.store, 'saveProfile', (profile: Parameters<typeof save>[0]) =>
    save(profile.handle === 'taken' ? { ...profile, handle: 'taken-user1' } : profile));
  await assert.rejects(h.service.updateProfile(owner, { handle: 'taken' }), { status: 409, code: 'HANDLE_TAKEN' });
  assert.equal((await h.service.updateProfile(owner, { handle: 'free-name' })).profile.handle, 'free-name');
});
