import { apiUrl } from '../../shared/api-paths.ts';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { Hono } from 'hono';
import pg from 'pg';
import { createDb } from '../../src/db/client.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { reviewerPreviewRoutes } from '../../src/routes/html-community/reviewer-preview.ts';
import { createPgHtmlCommunityStore } from '../../src/services/html-community/pg-store.ts';
import { reviewPath, type ReviewConfig } from '../../src/services/html-community/reviewer-preview.ts';
import { seoVersion } from '../../src/services/html-community/seo-review.ts';
import { sanitizeText, sanitizeUrl } from '../../packages/observability/sanitize.ts';
import { HtmlCommunityService } from '../../src/services/html-community/service.ts';
import { createCloudHtmlArtifactPublisher } from '../../src/services/html-community/cloud-publisher.ts';
import { createHtmlSnapshotHostRoutes } from '../../src/routes/html-community/snapshot-host.ts';
import { config as feishu } from './html-review.fixture.ts';
import { createInMemoryHtmlCommunityStore } from './html-community-test-store.ts';

const previewOrigin = 'https://preview.example.org';
const appOrigin = 'https://app.example.org';
const author = { signedIn: true, userId: 'creator', displayName: 'Editor', handle: 'editor', plan: 'free' };
const files = [
  { path: 'page/index.html', text: '<!doctype html><title>Orbit</title><main>Orbit</main><script src="../orbit.js"></script>' },
  { path: 'orbit.js', text: '/*' + 'a'.repeat(2_100_000) + '*/' },
];

async function postgres(t: TestContext, connectionString: string) {
  const schema = 'review_' + randomUUID().replaceAll('-', '');
  const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema, max: 1 });
  t.after(async () => {
    try { await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
    finally { await pool.end(); }
  });
  await pool.query('CREATE SCHEMA ' + schema);
  const migrations = new URL('../../src/db/migrations/', import.meta.url);
  for (const name of (await readdir(migrations)).sort()) {
    if (/^\d+_html_.*\.sql$/.test(name)) await pool.query(await readFile(new URL(name, migrations), 'utf8'));
  }
  return createDb(pool);
}

async function harness(t: TestContext, reviewConfig: ReviewConfig, database?: string) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'html-review-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const db = database ? await postgres(t, database) : undefined;
  const store = db ? createPgHtmlCommunityStore(db) : createInMemoryHtmlCommunityStore();
  const shareOrigin = 'https://share.example.org';
  const adminToken = randomUUID();
  const publisher = createCloudHtmlArtifactPublisher({ shareOrigin, dataDir });
  const service = new HtmlCommunityService({ store, publisher, adminToken, reviewConfig: {
    ...feishu, APP_PUBLIC_ORIGIN: reviewConfig.appOrigin, PREVIEW_PUBLIC_ORIGIN: reviewConfig.previewOrigin,
    HTML_COMMUNITY_REVIEW_PREVIEW_SECRET: reviewConfig.secret,
  } });
  const app = new Hono();
  app.route('/share/html', createHtmlSnapshotHostRoutes({ service, shareOrigin, appOrigin }));
  app.route(reviewPath, reviewerPreviewRoutes(service, 0));
  return { app, service, adminToken, db, dataDir, shareOrigin, store };
}

async function fixture(t: TestContext, database?: string) {
  const h = await harness(t, { previewOrigin, appOrigin, secret: randomUUID() }, database);
  const { submission } = await h.service.uploadAndDeploy(author, { files, entryPath: files[0]!.path });
  assert.equal(submission.preflight?.ok, false);
  assert.equal(submission.moderationStatus, 'pending');
  const target = { submissionId: submission.id, version: seoVersion(submission) };
  const issue = h.service.createReviewerPreviewUrl;
  const url = new URL(await issue(target));
  const token = url.hash.slice(1);
  const open = (value = token) => h.app.request(previewOrigin + reviewPath + '/open', {
    headers: { authorization: 'Bearer ' + value },
  });
  const exchange = await open();
  assert.equal(exchange.status, 200);
  const { prefix, entry } = await exchange.clone().json() as { prefix: string; entry: string };
  const cookie = exchange.headers.get('set-cookie')!.split(';')[0]!;
  const file = (path = entry, credential = cookie) => h.app.request(previewOrigin + prefix + path, {
    headers: { cookie: credential },
  });
  return { ...h, submission, target, issue, token, url, open, exchange, prefix, entry, cookie, file };
}

function protectedResponse(response: Response) {
  assert.match(response.headers.get('cache-control')!, /no-store/);
  assert.equal(response.headers.get('cdn-cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.match(response.headers.get('x-robots-tag')!, /noindex/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
}

const database = runtimeEnv.source.OPENMOTION_TEST_DATABASE_URL;
for (const backend of ['memory', 'PostgreSQL']) {
  if (backend === 'PostgreSQL' && !database) {
    test.skip('PostgreSQL review requires OPENMOTION_TEST_DATABASE_URL', () => {});
    continue;
  }
  const setup = (t: TestContext) => fixture(t, backend === 'memory' ? undefined : database);

  test(backend + ' review serves only the pending snapshot and keeps credentials outside its content', async t => {
    const h = await setup(t);
    assert.equal(await h.service.getSnapshotAccess(h.submission.id), null);
    for (const path of ['', h.entry, 'orbit.js']) {
      assert.equal((await h.app.request(new URL(path, h.submission.shareUrl).href)).status, 404);
    }
    assert.equal(h.url.origin, previewOrigin);
    assert.equal(h.url.pathname + h.url.search, reviewPath);
    const shell = await h.app.request(previewOrigin + reviewPath);
    assert.equal(shell.status, 200);
    const shellHtml = await shell.text();
    assert.match(shellHtml, /sandbox="allow-scripts"/);
    assert.match(shellHtml, /history.replaceState/);
    assert.equal((await h.app.request(appOrigin + reviewPath)).status, 404);
    assert.equal((await h.app.request(previewOrigin + reviewPath, { method: 'POST' })).status, 404);
    const issued = h.exchange.headers.get('set-cookie')!;
    for (const attr of ['Secure', 'HttpOnly', 'SameSite=None', 'Path=' + h.prefix]) assert.ok(issued.includes(attr));
    assert.ok(!issued.includes('Domain='));
    const page = await h.file();
    const script = await h.file('orbit.js');
    for (const response of [shell, h.exchange, page, script]) protectedResponse(response);
    for (const response of [page, script]) {
      assert.equal(response.status, 200);
      const csp = response.headers.get('content-security-policy')!;
      assert.match(csp, /sandbox allow-scripts;/);
      assert.match(csp, /connect-src 'none'/);
      assert.doesNotMatch(csp, /allow-same-origin|allow-forms|allow-popups/);
      assert.equal(response.headers.has('set-cookie'), false);
    }
    const html = await page.text();
    assert.equal(html, files[0]!.text);
    assert.equal(await script.text(), files[1]!.text);
    const logs: string[] = [];
    createLogger({ sink: (_, line) => logs.push(line) }).info('Review ' + h.url.href, {
      cookie: issued, authorization: h.token, error: new Error(h.cookie),
    });
    const visible = [sanitizeText(h.cookie), sanitizeUrl(h.url.href), shellHtml, html, await h.exchange.text(), ...page.headers.values(), ...logs].join(' ');
    for (const value of [h.token, h.cookie.split('=')[1]!]) assert.ok(!visible.includes(value));
    assert.equal((await h.file(h.entry, '')).status, 403);
    assert.equal((await h.file('orbit.js', h.cookie + 'X')).status, 403);
    assert.equal((await h.open(h.cookie.split('=')[1])).status, 403);
    assert.equal((await h.open(h.token + 'X')).status, 403);
    assert.equal((await h.file('%2Ehidden')).status, 403);
    const destination = previewOrigin + h.prefix + 'orbit.js';
    for (const dest of ['empty', 'script', 'document']) {
      const result = await h.app.request(destination, { headers: { cookie: h.cookie, origin: 'null', 'sec-fetch-dest': dest } });
      assert.equal(result.status, dest === 'document' ? 403 : 200);
      assert.equal(result.headers.get('access-control-allow-origin'), dest === 'script' ? 'null' : null);
    }
    const other = await h.service.uploadAndDeploy(author, { htmlContent: '<title>Second</title><p>Second</p>' });
    await assert.rejects(h.issue({ ...h.target, submissionId: other.submission.id }), { code: 'REVIEW_UNAVAILABLE' });
    const second = await h.issue({ submissionId: other.submission.id, version: seoVersion(other.submission) });
    const swapped = await h.open(new URL(second).hash.slice(1));
    assert.equal(swapped.status, 200);
    assert.equal((await h.file('orbit.js', swapped.headers.get('set-cookie')!.split(';')[0])).status, 403);
    const later = Date.now() + 15 * 60_000;
    t.mock.method(Date, 'now', () => later);
    assert.equal((await h.open()).status, 403);
    assert.equal((await h.file('orbit.js')).status, 403);
  });

  for (const change of ['rejected', 'taken_down', 'approved', 'withdraw', 'replace', 'metadata'] as const) {
    test(backend + ' revokes outstanding review links and resources on ' + change, async t => {
      const h = await setup(t);
      const itemId = h.submission.id;
      if (change === 'replace') {
        await h.service.uploadAndDeploy(author, { submissionId: itemId, htmlContent: '<title>Next</title><p>Next</p>' });
      } else if (change === 'metadata') {
        await h.service.updateSubmissionSettings(author, itemId, { showShareShell: true });
      } else if (change === 'withdraw') {
        await h.service.withdrawSubmission(author, itemId);
      } else {
        await h.service.moderateSubmission({ itemId, actorId: 'reviewer', decision: change, providedToken: h.adminToken });
      }
      await assert.rejects(h.issue(h.target), { code: 'REVIEW_UNAVAILABLE' });
      assert.equal((await h.open()).status, 403);
      assert.equal((await h.file()).status, 403);
      assert.equal((await h.file('orbit.js')).status, 403);
      const fresh = (await h.store.getSubmission(itemId))!;
      const issue = h.issue({ submissionId: itemId, version: seoVersion(fresh) });
      if (change === 'replace' || change === 'metadata') assert.ok(await issue);
      else await assert.rejects(issue, { code: 'REVIEW_UNAVAILABLE' });
      const share = await h.app.request(new URL(fresh.entryPath!, fresh.shareUrl).href);
      assert.equal(share.status, change === 'rejected' || change === 'taken_down' ? 410
        : change === 'approved' || change === 'replace' ? 200 : 404);
    });
  }

  test(backend + ' reports missing and oversized files and checks state again after reading', async t => {
    const h = await setup(t);
    const missing = await h.file('missing.js');
    assert.equal(missing.status, 404);
    protectedResponse(missing);
    assert.match(await missing.text(), /could not be loaded/);
    const large = await h.service.uploadAndDeploy(author, { htmlContent: '<p>' + 'b'.repeat(8 * 1024 * 1024) + '</p>' });
    const link = await h.issue({ submissionId: large.submission.id, version: seoVersion(large.submission) });
    const grant = await h.open(new URL(link).hash.slice(1));
    const { prefix, entry } = await grant.json();
    const result = await h.app.request(previewOrigin + prefix + entry, {
      headers: { cookie: grant.headers.get('set-cookie')!.split(';')[0]! },
    });
    assert.equal(result.status, 413);
    protectedResponse(result);
    assert.match(await result.text(), /8 MiB/);
    const read = h.service.readSnapshotFile.bind(h.service);
    t.mock.method(h.service, 'readSnapshotFile', async (...args: Parameters<typeof read>) => {
      const bytes = await read(...args);
      await h.service.withdrawSubmission(author, h.submission.id);
      return bytes;
    });
    assert.equal((await h.file()).status, 403);
  });
}

test('the sandbox loads module and stylesheet references without exposing the grant', async t => {
  const h = await harness(t, { previewOrigin, appOrigin, secret: randomUUID() });
  const inline = `const example = '<script type="module">';`;
  const { submission } = await h.service.uploadAndDeploy(author, { files: [
    { path: 'index.html', text: `<link rel="stylesheet" crossorigin href="main.css"><script>${inline}</script><script type="module" src="main.js"></script>` },
    { path: 'main.css', text: 'body{margin:0}' }, { path: 'main.js', text: 'void 0;' },
  ] });
  const url = await h.service.createReviewerPreviewUrl({ submissionId: submission.id, version: seoVersion(submission) });
  const response = await h.app.request(previewOrigin + reviewPath + '/open', {
    headers: { authorization: 'Bearer ' + new URL(url).hash.slice(1) },
  });
  const { prefix, entry } = await response.json();
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
  const page = await h.app.request(previewOrigin + prefix + entry, { headers: { cookie } });
  const html = await page.text();
  assert.ok(html.includes(inline));
  assert.equal(html.match(/crossorigin="use-credentials"/g)?.length, 2);
  assert.ok(!html.includes(cookie.split('=')[1]!));
});

test('missing review configuration and non-isolated hosts do not affect submissions', async t => {
  for (const reviewConfig of [{ appOrigin, previewOrigin }, { appOrigin, previewOrigin: appOrigin, secret: randomUUID() },
    { appOrigin, previewOrigin: 'http://preview.example.org', secret: randomUUID() }]) {
    const h = await harness(t, reviewConfig);
    const { submission } = await h.service.uploadAndDeploy(author, { htmlContent: '<p>Example</p>' });
    await assert.rejects(h.service.createReviewerPreviewUrl({ submissionId: submission.id, version: seoVersion(submission) }),
      { code: 'REVIEW_UNAVAILABLE' });
  }
});

if (database) test('the API exposes the signer only to server code and confines review traffic to the isolated host', async t => {
  const { parseConfig } = await import('../../src/infra/config.ts');
  const { createApiApp } = await import('../../src/entrypoints/api.ts');
  const h = await fixture(t, database);
  const logs: string[] = [];
  const runtime = createApiApp({
    config: parseConfig({
      ...feishu, NODE_ENV: 'test', WORKER_ROLE: 'api', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock',
      APP_PUBLIC_ORIGIN: appOrigin, PREVIEW_PUBLIC_ORIGIN: previewOrigin, WEB_PUBLISH_PUBLIC_ORIGIN: h.shareOrigin,
      APP_DATA_DIR: h.dataDir, HTML_COMMUNITY_ENABLED: 'true', HTML_COMMUNITY_REVIEW_PREVIEW_SECRET: randomUUID(),
      DATABASE_URL: database, REDIS_URL: 'redis://localhost',
    }),
    db: h.db!, storage: {} as never, queues: {} as never,
    eventBus: { publish: async () => {}, subscribe: () => () => {}, checkHealth: async () => true } as never,
    disableWelcomeBootstrap: true, logger: createLogger({ sink: (_, line) => logs.push(line) }),
  });
  t.after(() => runtime.unregisterShelfBridge());
  const issue = runtime.services.createReviewerPreviewUrl;
  assert.ok(issue);
  const url = new URL(await issue(h.target));
  const token = url.hash.slice(1);
  const headers = { authorization: 'Bearer ' + token };
  for (const origin of [appOrigin, h.shareOrigin]) {
    assert.equal((await runtime.app.request(origin + reviewPath + '/open', { headers })).status, 404);
  }
  assert.equal((await runtime.app.request(h.submission.shareUrl)).status, 404);
  assert.equal((await runtime.app.request(previewOrigin + '/internal/cms/html-explore', { headers })).status, 403);
  assert.equal((await runtime.app.request(previewOrigin + apiUrl('html-review'), { method: 'POST' })).status, 403);
  const exchange = await runtime.app.request(previewOrigin + reviewPath + '/open', { headers });
  assert.equal(exchange.status, 200);
  const cookie = exchange.headers.get('set-cookie')!.split(';')[0]!;
  const { prefix, entry } = await exchange.json();
  const result = await runtime.app.request(previewOrigin + prefix + entry, { headers: { cookie } });
  assert.equal(result.status, 200);
  protectedResponse(result);
  assert.equal(await result.text(), files[0]!.text);
  for (const value of [token, cookie.split('=')[1]!]) assert.ok(!logs.join(' ').includes(value));
});
