import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, request, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { SignJWT } from 'jose';
import { createApp } from '../src/app.js';
import { listComments } from '../src/collab/comments.js';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import { createProbes } from '../src/health.js';
import {
  SHARE_AUTH_REQUESTS_PER_IP_PER_MINUTE,
  createShareAuthService,
  extractClientIp,
  resolveShareAuthConfigFromEnv,
} from '../src/share-auth/service.js';
import { resolveShareShellOrigin } from '../src/share/origin.js';
import { SHARE_VIEWER_BRIDGE_RUNTIME_REVISION } from '../src/share/bridge/share-viewer-bridge.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const APP_ORIGIN = 'http://app.opendesign.test';
const PREVIEW_ORIGIN = 'http://preview.opendesign.test';
const SHARE_ORIGIN = 'http://share.opendesign.test';
const INTERNAL_SUPERAGENT_TOKEN = 'test-internal-superagent-token-32b';

const owner: DesignAuthContext = {
  workspaceId: 'ws-share-secret',
  workspaceMemberId: 'member-owner-secret',
  appUserId: 'app-owner-secret',
  effectiveWriteAccess: 'writable',
  role: 'owner',
  workspaceType: 'team',
  membershipVersion: null,
  displayName: 'Project Owner',
};

async function createThreeOriginFixture(t: TestContext, options?: { oidcSecret?: string; oidcFetcher?: typeof fetch }) {
  const shellOrigin = options?.oidcSecret ? 'https://share.opendesign.test' : SHARE_ORIGIN;
  const db = createSqlitePgDb(t);
  const shelf = createMemoryShelf();
  const source = await shelf.createProject({
    title: 'Landing Page',
    requestId: 'init-share-shell',
    scopePath: 'source',
    files: [
      {
        path: 'index.html',
        data: '<!doctype html><html><head><link rel="stylesheet" href="./style.css"></head><body><h1 id="hero-title">Hello Share</h1><p class="cta">Review me</p></body></html>',
      },
      { path: 'style.css', data: 'body { background: #fff; color: #111; }' },
    ],
  });
  const projectId = 'proj-share-secret';
  await db.query(
    `INSERT INTO design_projects
      (project_id, workspace_id, owner_app_user_id, owner_member_id, title, visibility,
       shelf_project_id, shelf_scope_path, head_revision, current_version_id)
     VALUES ($1,$2,$3,$4,$5,'team',$6,'source',1,'ver-1')`,
    [projectId, owner.workspaceId, owner.appUserId, owner.workspaceMemberId, 'Hero Landing', source.projectId],
  );
  const manifest = await shelf.listFiles(source);
  await db.query(
    `INSERT INTO design_project_versions
      (version_id, project_id, shelf_revision, source, created_by_app_user_id, created_by_member_id, files_manifest)
     VALUES ('ver-1',$1,1,'init',$2,$3,$4)`,
    [projectId, owner.appUserId, owner.workspaceMemberId, JSON.stringify(manifest.files)],
  );

  const distDir = await mkdtemp(join(tmpdir(), 'od-share-web-'));
  t.after(() => rm(distDir, { recursive: true, force: true }));
  await writeFile(join(distDir, 'index.html'), '<!doctype html><html><body><div id="root">SHARE-SHELL-SPA</div></body></html>');

  const shareAuth = createShareAuthService({
    db,
    config: options?.oidcSecret
      ? resolveShareAuthConfigFromEnv({
          SHARE_OIDC_ISSUER: 'http://idp.test',
          SHARE_OIDC_CLIENT_ID: 'share-client',
          SHARE_OIDC_CLIENT_SECRET: options.oidcSecret,
        }, shellOrigin)
      : {
          shellOrigin,
          authorKeySecret: 'test-author-key-secret-32-bytes-minimum',
          devLoginUser: {
            appUserId: 'ext-user-42',
            authUserId: 'ext-auth-42',
            name: 'External Reviewer',
            image: 'https://cdn.example/avatar.png',
          },
        },
    ...(options?.oidcFetcher && { fetcher: options.oidcFetcher }),
  });

  const authorizeDesign = createMockAuthorizeDesign(owner);
  const app = createApp(PREVIEW_ORIGIN, createProbes({}), {
    db,
    shelf,
    bindAuthorize: () => authorizeDesign,
    appPublicOrigin: APP_ORIGIN,
    sharePublicOrigin: shellOrigin,
    shareAuth,
    shareWebDistDir: distDir,
    superAgentServiceToken: INTERNAL_SUPERAGENT_TOKEN,
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => { app.close(); });
  const addr = app.address();
  assert(addr && typeof addr !== 'string');
  const port = addr.port;

  async function call(
    hostHeader: string,
    path: string,
    opts: { method?: string; headers?: Record<string, string>; body?: string } = {},
  ) {
    const req = request({
      host: '127.0.0.1',
      port,
      path,
      method: opts.method ?? 'GET',
      headers: { host: hostHeader, ...opts.headers },
    });
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
    const [res] = await once(req, 'response') as [IncomingMessage];
    const chunks: Buffer[] = [];
    for await (const chunk of res) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString('utf8');
    return {
      status: res.statusCode ?? 0,
      headers: res.headers,
      text,
      json: () => JSON.parse(text) as Record<string, unknown>,
    };
  }

  async function publish(action: 'publish' | 'update' | 'stop' | 'resume' = 'publish') {
    const res = await call('app.opendesign.test', `/api/design/projects/${projectId}/publication`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, workspaceId: owner.workspaceId }),
    });
    assert.equal(res.status, 200, res.text);
    return (res.json() as { publication: { publicToken: string; url: string; generation: number; status: string } }).publication;
  }

  return { db, shelf, projectId, authorizeDesign, shareAuth, call, publish, distDir };
}

function extractCookies(setCookieHeader: string | string[] | undefined): string {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  return list.map(raw => raw.split(';', 1)[0]!).filter(Boolean).join('; ');
}

test('resolveShareShellOrigin enforces strict three-origin separation and defaults to null when unset', () => {
  assert.equal(
    resolveShareShellOrigin({ sharePublicOrigin: '', previewPublicOrigin: PREVIEW_ORIGIN, appPublicOrigin: APP_ORIGIN }),
    null,
  );
  assert.equal(
    resolveShareShellOrigin({ sharePublicOrigin: 'https://OPEN-DESIGN.APP:443/', previewPublicOrigin: PREVIEW_ORIGIN, appPublicOrigin: APP_ORIGIN }),
    'https://open-design.app',
  );
  for (const invalid of [APP_ORIGIN, PREVIEW_ORIGIN, 'https://share.test/path', 'ftp://share.test']) {
    assert.throws(
      () => resolveShareShellOrigin({ sharePublicOrigin: invalid, previewPublicOrigin: PREVIEW_ORIGIN, appPublicOrigin: APP_ORIGIN }),
      { code: 'SERVICE_UNAVAILABLE' },
    );
  }
});

test('three-origin isolation blocks main APIs on share shell and share APIs on preview host', async t => {
  const { call, publish } = await createThreeOriginFixture(t);
  const pub = await publish('publish');
  assert.equal(pub.url, `${SHARE_ORIGIN}/s/${pub.publicToken}`);

  // Share host serves SPA on /s/:token with frame-src pinned to preview origin
  const spaRes = await call('share.opendesign.test', `/s/${pub.publicToken}`);
  assert.equal(spaRes.status, 200);
  assert.match(spaRes.text, /SHARE-SHELL-SPA/);
  assert.match(String(spaRes.headers['content-security-policy']), new RegExp(`frame-src ${PREVIEW_ORIGIN}`));
  assert.match(String(spaRes.headers['content-security-policy']), /frame-ancestors 'none'/);

  // Share host blocks main-site /api/design/projects/*, /api/workspaces/*, /metrics, /mcp
  for (const blocked of [
    '/api/design/projects/proj-share-secret',
    '/api/workspaces/ws-share-secret',
    '/api/internal/design/projects',
    '/metrics',
    '/mcp',
  ]) {
    const res = await call('share.opendesign.test', blocked);
    assert.equal(res.status, 403, `expected 403 for ${blocked}`);
    assert.equal(res.json().error, 'SHARE_ORIGIN_ISOLATED');
  }

  // Preview host blocks share-auth and share-comments APIs and emits zero Set-Cookie
  for (const blocked of ['/api/design/share-auth/session', `/api/design/shares/${pub.publicToken}/comments`]) {
    const res = await call('preview.opendesign.test', blocked);
    assert.equal(res.status, 403);
    assert.equal(res.headers['set-cookie'], undefined);
    assert.equal(res.json().error, 'PREVIEW_ORIGIN_ISOLATED');
  }

  // Preview host /s/:token redirects cleanly to dedicated share shell origin with zero cookies
  const redir = await call('preview.opendesign.test', `/s/${pub.publicToken}`);
  assert.equal(redir.status, 302);
  assert.equal(redir.headers.location, `${SHARE_ORIGIN}/s/${pub.publicToken}`);
  assert.equal(redir.headers['set-cookie'], undefined);
});

test('share shell serves only prefixed assets and rejects traversal before serving files', async t => {
  const { call, distDir } = await createThreeOriginFixture(t);
  const host = 'share.opendesign.test';
  await mkdir(join(distDir, 'assets'));
  await writeFile(join(distDir, 'assets', 'chunk.js'), 'export default 42;');
  await writeFile(join(distDir, 'favicon.svg'), '<svg/>');
  const outside = await mkdtemp(join(tmpdir(), 'od-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(join(outside, 'secret.js'), 'outside');
  await symlink(outside, join(distDir, 'escape'));

  const asset = await call(host, '/design-share/assets/chunk.js?v=1');
  assert.equal(asset.status, 200);
  assert.equal(asset.text, 'export default 42;');
  assert.match(String(asset.headers['content-type']), /^text\/javascript/);
  assert.equal(asset.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(asset.headers['x-content-type-options'], 'nosniff');
  const icon = await call(host, '/design-share/favicon.svg', { method: 'HEAD' });
  assert.equal(icon.status, 200);
  assert.equal(icon.headers['content-type'], 'image/svg+xml');
  assert.equal(icon.headers['cache-control'], 'no-cache');
  assert.equal(icon.text, '');

  for (const path of [
    '/', '/assets/chunk.js', '/favicon.svg', '/design-share/index.html', '/design-share/assets/missing.js',
    '/design-share/assets/../favicon.svg', '/design-share/assets/%2e%2e/favicon.svg',
    '/design-share/assets%2fchunk.js', '/design-share/assets%5cchunk.js', '/design-share//favicon.svg',
    '/design-share/%00', '/design-share/%zz', '/design-share/escape/secret.js',
  ]) {
    const res = await call(host, path);
    assert.equal(res.status, 404, path);
    assert.equal(res.text, 'NOT_FOUND', path);
  }
});

test('share auth rejects AMR routes and return targets outside the Design shell', async t => {
  const { call } = await createThreeOriginFixture(t);
  const host = 'share.opendesign.test';
  const legacy = await call(host, '/api/share-auth/session');
  assert.equal(legacy.status, 403);
  assert.equal(legacy.headers['set-cookie'], undefined);
  for (const returnTo of ['/', '/artifact/foo/bar', '/s/../artifact/foo/bar']) {
    const res = await call(host, '/api/design/share-auth/start?returnTo=' + encodeURIComponent(returnTo));
    assert.equal(res.status, 400);
    assert.equal(res.json().error, 'invalid_return_to');
  }
});

test('share-viewer-bridge injection, opaque sandbox CSP, and generation mismatch 409', async t => {
  const { call, publish } = await createThreeOriginFixture(t);
  const pub = await publish('publish');

  const metaRes = await call('share.opendesign.test', `/api/design/shares/${pub.publicToken}/meta`);
  assert.equal(metaRes.status, 200);
  const meta = metaRes.json();
  assert.equal(meta.publicToken, pub.publicToken);
  assert.equal(meta.title, 'Hero Landing');
  assert.equal(meta.entryPath, 'index.html');
  assert.equal(meta.generation, 1);
  assert.equal(meta.artifactUrl, `${PREVIEW_ORIGIN}/p/${pub.publicToken}/v1/index.html?commentBridge=1`);
  // Zero leakage of internal IDs
  assert.doesNotMatch(metaRes.text, /ws-share-secret|proj-share-secret|member-owner-secret|app-owner-secret/);

  // HEAD probe succeeds with sandbox header and CORS for share shell
  const headRes = await call('preview.opendesign.test', `/p/${pub.publicToken}/v1/index.html?commentBridge=1`, {
    method: 'HEAD',
  });
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers['set-cookie'], undefined);
  assert.match(String(headRes.headers['content-security-policy']), /sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox/);
  assert.doesNotMatch(String(headRes.headers['content-security-policy']), /allow-same-origin/);
  assert.match(String(headRes.headers['content-security-policy']), new RegExp(`frame-ancestors ${SHARE_ORIGIN}`));

  // GET injects 1:1 share-viewer-bridge script right after <!doctype html>
  const htmlRes = await call('preview.opendesign.test', `/p/${pub.publicToken}/v1/index.html?commentBridge=1`);
  assert.equal(htmlRes.status, 200);
  assert.match(htmlRes.text, new RegExp(`^<!doctype html><script data-share-viewer-bridge="${SHARE_VIEWER_BRIDGE_RUNTIME_REVISION}">`, 'i'));
  assert.match(htmlRes.text, /Hello Share/);

  // Updating publication advances generation -> stale v1?commentBridge=1 returns 409 SHARE_GENERATION_MISMATCH
  const pub2 = await publish('update');
  assert.equal(pub2.generation, 2);
  const staleRes = await call('preview.opendesign.test', `/p/${pub.publicToken}/v1/index.html?commentBridge=1`);
  assert.equal(staleRes.status, 409);
  assert.equal(staleRes.text, 'SHARE_GENERATION_MISMATCH');
});

test('public share comments: anonymous read, share-auth sign-in required for write, round-trips into Cloud Editor', async t => {
  const { db, shelf, projectId, authorizeDesign, call, publish } = await createThreeOriginFixture(t);
  const pub = await publish('publish');

  // 1. Anonymous visitor can read comments (empty initially)
  const anonList = await call('share.opendesign.test', `/api/design/shares/${pub.publicToken}/comments`);
  assert.equal(anonList.status, 200);
  assert.deepEqual(anonList.json(), { comments: [], latestSeq: 0, unresolvedTotal: 0, generation: 1 });

  // 2. Anonymous POST is rejected with 401 UNAUTHENTICATED; wrong origin is rejected with 403
  const wrongOrigin = await call('share.opendesign.test', `/api/design/shares/${pub.publicToken}/comments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
    body: JSON.stringify({ note: 'hi', filePath: 'index.html', elementId: 'hero-title', selector: '#hero-title', htmlHint: 'Hello Share' }),
  });
  assert.equal(wrongOrigin.status, 403);
  assert.equal(wrongOrigin.json().code, 'FORBIDDEN_ORIGIN');

  const unauthPost = await call('share.opendesign.test', `/api/design/shares/${pub.publicToken}/comments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: SHARE_ORIGIN },
    body: JSON.stringify({ note: 'hi', filePath: 'index.html', elementId: 'hero-title', selector: '#hero-title', htmlHint: 'Hello Share' }),
  });
  assert.equal(unauthPost.status, 401);
  assert.equal(unauthPost.json().code, 'UNAUTHENTICATED');

  // 3. Sign in via /api/design/share-auth/start -> /dev-callback -> session cookie
  const startRes = await call('share.opendesign.test', `/api/design/share-auth/start?returnTo=${encodeURIComponent(`/s/${pub.publicToken}`)}`);
  assert.equal(startRes.status, 302);
  const txCookie = extractCookies(startRes.headers['set-cookie']);
  assert.match(txCookie, /^od_design_share_tx=/);
  const devCallbackUrl = new URL(String(startRes.headers.location));
  assert.equal(devCallbackUrl.pathname, '/api/design/share-auth/dev-callback');

  const cbRes = await call('share.opendesign.test', `${devCallbackUrl.pathname}${devCallbackUrl.search}`, {
    headers: { cookie: txCookie },
  });
  assert.equal(cbRes.status, 303);
  assert.equal(cbRes.headers.location, `/s/${pub.publicToken}`);
  const sessionCookie = extractCookies(cbRes.headers['set-cookie']);
  assert.match(sessionCookie, /(?:^|; )od_design_share_session=/);

  // Replaying consumed tx cookie must fail closed
  const replayRes = await call('share.opendesign.test', `${devCallbackUrl.pathname}${devCallbackUrl.search}`, {
    headers: { cookie: txCookie },
  });
  assert.equal(replayRes.status, 303);
  assert.equal(replayRes.headers.location, '/s/?shareAuthError=transaction_invalid');

  // Verify /api/design/share-auth/session returns pseudonymized authorKey (never raw appUserId)
  const sessRes = await call('share.opendesign.test', '/api/design/share-auth/session', {
    headers: { cookie: sessionCookie },
  });
  assert.equal(sessRes.status, 200);
  const sessJson = sessRes.json() as { authenticated: boolean; user: { name: string; authorKey: string } };
  assert.equal(sessJson.authenticated, true);
  assert.equal(sessJson.user.name, 'External Reviewer');
  assert.match(sessJson.user.authorKey, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(sessRes.text, /ext-user-42/);

  // 4. Post comment as signed-in external reviewer
  const postRes = await call('share.opendesign.test', `/api/design/shares/${pub.publicToken}/comments`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: SHARE_ORIGIN,
      cookie: sessionCookie,
    },
    body: JSON.stringify({
      note: 'Please bump the hero headline size!',
      filePath: 'index.html',
      elementId: 'hero-title',
      selector: '#hero-title',
      htmlHint: 'Hello Share',
      generation: 1,
      position: { left: 40, top: 80, width: 320, height: 48, viewportWidth: 1280, viewportHeight: 800 },
    }),
  });
  assert.equal(postRes.status, 201, postRes.text);
  const created = (postRes.json() as { comment: Record<string, unknown> }).comment;
  assert.equal(created.note, 'Please bump the hero headline size!');
  assert.equal(created.isMine, true);
  assert.equal(created.selector, '#hero-title');
  assert.equal((created.author as { authorKey: string }).authorKey, sessJson.user.authorKey);

  // 5. Verify the external comment is immediately visible inside the Cloud Editor's own `listComments`!
  const editorComments = await listComments(
    { db, shelf, authorizeDesign },
    { projectId, workspaceId: owner.workspaceId },
  );
  assert.equal(editorComments.length, 1);
  assert.equal(editorComments[0]!.body, 'Please bump the hero headline size!');
  assert.equal(editorComments[0]!.authorDisplayName, 'External Reviewer');
  assert.equal(editorComments[0]!.anchor.selector, '#hero-title');
  assert.equal((editorComments[0]!.anchor.position as { x: number; left: number }).x, 40);
  assert.equal((editorComments[0]!.anchor.position as { x: number; left: number }).left, 40);

  // 6. Updating publication causes stale generation POST to return 409 SHARE_GENERATION_MISMATCH
  await publish('update');
  const stalePost = await call('share.opendesign.test', `/api/design/shares/${pub.publicToken}/comments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: SHARE_ORIGIN, cookie: sessionCookie },
    body: JSON.stringify({
      note: 'Stale gen comment',
      filePath: 'index.html',
      elementId: 'hero-title',
      selector: '#hero-title',
      htmlHint: 'Hello Share',
      generation: 1,
    }),
  });
  assert.equal(stalePost.status, 409);
  assert.equal(stalePost.json().code, 'SHARE_GENERATION_MISMATCH');

  // 7. Stopping publication returns 410 SHARE_STOPPED with reason stopped_by_owner
  await publish('stop');
  const stoppedMeta = await call('share.opendesign.test', `/api/design/shares/${pub.publicToken}/meta`);
  assert.equal(stoppedMeta.status, 410);
  assert.equal(stoppedMeta.json().code, 'SHARE_STOPPED');
  assert.equal(stoppedMeta.json().reason, 'stopped_by_owner');

  // 8. Logout revokes share session
  const logoutRes = await call('share.opendesign.test', '/api/design/share-auth/logout', {
    method: 'POST',
    headers: { origin: SHARE_ORIGIN, cookie: sessionCookie },
  });
  assert.equal(logoutRes.status, 204);
  const afterLogout = await call('share.opendesign.test', '/api/design/share-auth/session', {
    headers: { cookie: sessionCookie },
  });
  assert.equal(afterLogout.json().authenticated, false);
});

test('legacy /artifact/:projectId/:slug and /cloud/artifact/:projectId/:slug redirect 302 to /s/:publicToken', async t => {
  const { db, projectId, call, publish } = await createThreeOriginFixture(t);
  const pub = await publish('publish');

  // Simulate post-migration legacy mapping on design_publications
  await db.query(
    'UPDATE design_publications SET legacy_project_id = $1, legacy_slug = $2 WHERE project_id = $3',
    ['legacy-proj-999', 'legacy-slug-abc', projectId],
  );

  for (const legacyPath of ['/artifact/legacy-proj-999/legacy-slug-abc', '/cloud/artifact/legacy-proj-999/legacy-slug-abc']) {
    const res = await call('share.opendesign.test', legacyPath);
    assert.equal(res.status, 302, `expected 302 for ${legacyPath}`);
    assert.equal(res.headers.location, `/s/${pub.publicToken}`);
  }

  // Unknown legacy mapping renders 404 SPA shell
  const miss = await call('share.opendesign.test', '/artifact/unknown-proj/unknown-slug');
  assert.equal(miss.status, 404);
  assert.match(miss.text, /SHARE-SHELL-SPA/);
});

test('share-auth OIDC authorization code + PKCE + jose id_token verification', async t => {
  const oidcSecret = 'super-secret-hs256-signing-key-32-bytes';
  const callback = 'https://share.opendesign.test/api/design/share-auth/callback';
  let capturedNonce = '';

  const mockFetcher: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.pathname === '/.well-known/openid-configuration') {
      return new Response(
        JSON.stringify({
          issuer: 'http://idp.test',
          authorization_endpoint: 'http://idp.test/authorize',
          token_endpoint: 'http://idp.test/token',
          id_token_signing_alg_values_supported: ['HS256'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url.pathname === '/token') {
      const body = new URLSearchParams(String(init?.body ?? ''));
      assert.equal(body.get('code'), 'auth-code-123');
      assert.equal(body.get('redirect_uri'), callback);
      assert.ok(body.get('code_verifier'));
      const idToken = await new SignJWT({
        sub: 'oidc-sub-7',
        app_user_id: 'app-user-oidc-7',
        name: 'OIDC Guest',
        nonce: capturedNonce,
      })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuer('http://idp.test')
        .setAudience('share-client')
        .setExpirationTime('5m')
        .sign(new TextEncoder().encode(oidcSecret));
      return new Response(JSON.stringify({ id_token: idToken }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch ${url.href}`);
  };

  const { call, publish } = await createThreeOriginFixture(t, { oidcSecret, oidcFetcher: mockFetcher });
  const pub = await publish('publish');

  const startRes = await call('share.opendesign.test', `/api/design/share-auth/start?returnTo=${encodeURIComponent(`/s/${pub.publicToken}`)}`);
  assert.equal(startRes.status, 302);
  const authUrl = new URL(String(startRes.headers.location));
  assert.equal(authUrl.origin, 'http://idp.test');
  assert.equal(authUrl.searchParams.get('redirect_uri'), callback);
  assert.match(startRes.headers['set-cookie']![0]!, /^__Host-od_design_share_tx=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax;/);
  const state = authUrl.searchParams.get('state')!;
  capturedNonce = authUrl.searchParams.get('nonce')!;
  assert.ok(state && capturedNonce && authUrl.searchParams.get('code_challenge'));
  const txCookie = extractCookies(startRes.headers['set-cookie']);

  const cbRes = await call(
    'share.opendesign.test',
    `/api/design/share-auth/callback?code=auth-code-123&state=${encodeURIComponent(state)}`,
    { headers: { cookie: txCookie } },
  );
  assert.equal(cbRes.status, 303);
  assert.equal(cbRes.headers.location, `/s/${pub.publicToken}`);
  const sessionCookie = extractCookies(cbRes.headers['set-cookie']);

  assert.match(cbRes.headers['set-cookie']![0]!, /^__Host-od_design_share_tx=; .*Max-Age=0$/);
  assert.match(cbRes.headers['set-cookie']![1]!, /^__Host-od_design_share_session=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax;/);
  const amrOnly = await call('share.opendesign.test', '/api/design/share-auth/session', {
    headers: { cookie: sessionCookie.replaceAll('od_design_share_', 'od_share_') },
  });
  assert.equal(amrOnly.json().authenticated, false);
  assert.equal(amrOnly.headers['set-cookie'], undefined);

  const sessRes = await call('share.opendesign.test', '/api/design/share-auth/session', {
    headers: { cookie: sessionCookie },
  });
  assert.equal(sessRes.status, 200);
  const sess = sessRes.json() as { authenticated: boolean; user: { name: string } };
  assert.equal(sess.authenticated, true);
  assert.equal(sess.user.name, 'OIDC Guest');
});

test('extractClientIp and SHARE_TRUST_PROXY_HOPS resist forged X-Forwarded-For prefixes across 2-hop and 3-hop paths', t => {
  // 0 trusted hops: never trust X-Forwarded-For, always use normalized socket peer
  assert.equal(
    extractClientIp({ 'x-forwarded-for': '198.51.100.9, 203.0.113.5' }, '::ffff:10.0.0.10', 0),
    '10.0.0.10',
  );

  // 2 trusted hops (Cloudflare -> ALB -> opendesign-api): legitimate and forged-prefix requests
  assert.equal(
    extractClientIp({ 'x-forwarded-for': '203.0.113.5, 172.67.70.1' }, '10.10.0.15', 2),
    '203.0.113.5',
  );
  assert.equal(
    extractClientIp({ 'x-forwarded-for': '198.51.100.99, 198.51.100.100, 203.0.113.5, 172.67.70.1' }, '10.10.0.15', 2),
    '203.0.113.5',
  );

  // 3 trusted hops (Cloudflare -> ALB -> ingress-nginx compute-full-forwarded-for -> opendesign-api)
  assert.equal(
    extractClientIp({ 'x-forwarded-for': '203.0.113.5, 172.67.70.1, 10.10.0.15' }, '::ffff:10.0.12.34', 3),
    '203.0.113.5',
  );
  assert.equal(
    extractClientIp({ 'x-forwarded-for': '198.51.100.7, 203.0.113.5, 172.67.70.1, 10.10.0.15' }, '10.0.12.34', 3),
    '203.0.113.5',
  );
  // Multi-header X-Forwarded-For array with forged first line
  assert.equal(
    extractClientIp({ 'x-forwarded-for': ['198.51.100.7', '203.0.113.5, 172.67.70.1, 10.10.0.15'] }, '10.0.12.34', 3),
    '203.0.113.5',
  );
  // Underflow (direct pod hit without upstream XFF) safely falls back to socket peer
  assert.equal(extractClientIp({}, '::ffff:10.0.12.34', 3), '10.0.12.34');

  // SHARE_TRUST_PROXY_HOPS overrides TRUST_PROXY_HOPS for SHARE_PUBLIC_ORIGIN only
  const overridden = resolveShareAuthConfigFromEnv(
    { NODE_ENV: 'production', SHARE_AUTHOR_KEY_SECRET: '0123456789abcdef', TRUST_PROXY_HOPS: '2', SHARE_TRUST_PROXY_HOPS: '3' },
    'https://share.opendesign.test',
  );
  assert.equal(overridden.trustProxyHops, 3);

  const inherited = resolveShareAuthConfigFromEnv(
    { NODE_ENV: 'production', SHARE_AUTHOR_KEY_SECRET: '0123456789abcdef', TRUST_PROXY_HOPS: '2' },
    'https://share.opendesign.test',
  );
  assert.equal(inherited.trustProxyHops, 2);

  assert.throws(
    () =>
      resolveShareAuthConfigFromEnv(
        { NODE_ENV: 'production', SHARE_AUTHOR_KEY_SECRET: '0123456789abcdef', SHARE_TRUST_PROXY_HOPS: '-1' },
        'https://share.opendesign.test',
      ),
    /SHARE_TRUST_PROXY_HOPS/,
  );

  // Rotating forged XFF prefixes cannot evade per-IP throttling on the 3-hop Share Shell path
  const db = createSqlitePgDb(t);
  const svc = createShareAuthService({
    config: { shellOrigin: SHARE_ORIGIN, authorKeySecret: 'test-author-key-secret-32-bytes', trustProxyHops: 3 },
    db,
  });
  for (let i = 0; i < SHARE_AUTH_REQUESTS_PER_IP_PER_MINUTE; i += 1) {
    const retry = svc.throttle(
      { 'x-forwarded-for': `198.51.100.${i}, 203.0.113.42, 172.67.70.1, 10.10.0.15` },
      '10.0.12.34',
    );
    assert.equal(retry, 0);
  }
  const throttled = svc.throttle(
    { 'x-forwarded-for': '198.51.100.250, 203.0.113.42, 172.67.70.1, 10.10.0.15' },
    '10.0.12.34',
  );
  assert.ok(throttled > 0, 'real client IP must be throttled despite rotating forged leftmost XFF prefixes');
  // A distinct real client behind the same Cloudflare/ALB/nginx proxies is unaffected
  const otherClient = svc.throttle(
    { 'x-forwarded-for': '203.0.113.99, 172.67.70.1, 10.10.0.15' },
    '10.0.12.34',
  );
  assert.equal(otherClient, 0);
});

test('OPEND-8972: public share comments isolate internal editor/legacy_import annotations from external visitors', async t => {
  const { db, projectId, call, publish } = await createThreeOriginFixture(t);
  const pub = await publish('publish');

  // Seed internal Studio review comments (`editor` and `legacy_import`) with non-body DOM selectors.
  await db.query(
    `INSERT INTO design_project_comments
      (comment_id, project_id, author_app_user_id, author_member_id, author_display_name,
       file_path, anchor, body, status, shelf_revision, seq, anchored_generation, source)
     VALUES
      ('cmt-editor-1', $1, $2, $3, 'Internal Reviewer A', 'index.html', $4, 'Pass B internal note', 'open', 1, 1, 1, 'editor'),
      ('cmt-legacy-2', $1, $2, $3, 'Internal Reviewer B', 'index.html', $4, 'Legacy studio note', 'open', 1, 2, 1, 'legacy_import')`,
    [
      projectId,
      owner.appUserId,
      owner.workspaceMemberId,
      JSON.stringify({ selector: '#hero-title', elementId: 'hero-title', htmlHint: 'Hello Share' }),
    ],
  );

  // Public share endpoint must return zero internal comments and zero totals.
  const hiddenRes = await call('share.opendesign.test', `/api/design/shares/${pub.publicToken}/comments?file=index.html`);
  assert.equal(hiddenRes.status, 200);
  const hiddenBody = hiddenRes.json() as { comments: unknown[]; latestSeq: number; unresolvedTotal: number };
  assert.deepEqual(hiddenBody.comments, []);
  assert.equal(hiddenBody.latestSeq, 0);
  assert.equal(hiddenBody.unresolvedTotal, 0);

  // External comment created via public share (`source = 'public_share'`) is visible on public share
  // AND does not cause internal comments to leak.
  const startRes = await call('share.opendesign.test', `/api/design/share-auth/start?returnTo=${encodeURIComponent(`/s/${pub.publicToken}`)}`);
  const startLoc = new URL(String(startRes.headers.location));
  const txCookie = extractCookies(startRes.headers['set-cookie']);
  const cbRes = await call('share.opendesign.test', startLoc.pathname + startLoc.search, {
    headers: { cookie: txCookie },
  });
  const sessionCookie = extractCookies(cbRes.headers['set-cookie']);

  const postRes = await call('share.opendesign.test', `/api/design/shares/${pub.publicToken}/comments`, {
    method: 'POST',
    headers: { origin: SHARE_ORIGIN, cookie: sessionCookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      note: 'External visitor comment',
      filePath: 'index.html',
      elementId: 'hero-title',
      selector: '#hero-title',
      htmlHint: 'Hello Share',
      generation: pub.generation,
    }),
  });
  assert.equal(postRes.status, 201);

  const publicRes = await call('share.opendesign.test', `/api/design/shares/${pub.publicToken}/comments?file=index.html`);
  assert.equal(publicRes.status, 200);
  const publicBody = publicRes.json() as {
    comments: Array<{ note: string }>;
    latestSeq: number;
    unresolvedTotal: number;
  };
  assert.equal(publicBody.comments.length, 1);
  assert.equal(publicBody.comments[0]!.note, 'External visitor comment');
  assert.equal(publicBody.unresolvedTotal, 1);
  assert.ok(publicBody.latestSeq >= 3);

  // Studio internal comment rows remain untouched in design_project_comments (both internal and external).
  const studioRows = await db.query<{ comment_id: string }>(
    'SELECT comment_id FROM design_project_comments WHERE project_id = $1 AND file_path = $2',
    [projectId, 'index.html'],
  );
  assert.equal(studioRows.rows.length, 3);
});

test('OPEND-8962: internal share-auth/revoke-user revokes share_auth_sessions for logging-out user and clears stale cookie', async t => {
  const { call, publish } = await createThreeOriginFixture(t);
  const pub = await publish('publish');

  const loginShareUser = async (userId: string, name: string) => {
    const startRes = await call('share.opendesign.test', `/api/design/share-auth/start?returnTo=${encodeURIComponent(`/s/${pub.publicToken}`)}`);
    const startLoc = new URL(String(startRes.headers.location));
    startLoc.searchParams.set('userId', userId);
    startLoc.searchParams.set('name', name);
    const txCookie = extractCookies(startRes.headers['set-cookie']);
    const cbRes = await call('share.opendesign.test', startLoc.pathname + startLoc.search, {
      headers: { cookie: txCookie },
    });
    assert.equal(cbRes.status, 303);
    return extractCookies(cbRes.headers['set-cookie']);
  };

  const cookieA = await loginShareUser('user-a-app', 'Account A');
  const cookieB = await loginShareUser('user-b-app', 'Account B');

  assert.equal(
    (await call('share.opendesign.test', '/api/design/share-auth/session', { headers: { cookie: cookieA } })).json().authenticated,
    true,
  );
  assert.equal(
    (await call('share.opendesign.test', '/api/design/share-auth/session', { headers: { cookie: cookieB } })).json().authenticated,
    true,
  );

  // Unauthorized internal call is rejected.
  const unauthRes = await call('app.opendesign.test', '/api/internal/design/share-auth/revoke-user', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ appUserId: 'user-a-app' }),
  });
  assert.equal(unauthRes.status, 401);

  // Authenticated main-host logout revokes Account A's share sessions without affecting Account B.
  const revokeRes = await call('app.opendesign.test', '/api/internal/design/share-auth/revoke-user', {
    method: 'POST',
    headers: {
      'x-internal-service-token': INTERNAL_SUPERAGENT_TOKEN,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ appUserId: 'user-a-app', authUserId: 'user-a-app' }),
  });
  assert.equal(revokeRes.status, 200);
  assert.equal((revokeRes.json() as { ok: boolean; revokedCount: number }).ok, true);
  assert.equal((revokeRes.json() as { revokedCount: number }).revokedCount, 1);

  // Account A's next /api/design/share-auth/session falls back to signed-out and clears its cookie.
  const afterA = await call('share.opendesign.test', '/api/design/share-auth/session', { headers: { cookie: cookieA } });
  assert.equal(afterA.status, 200);
  assert.equal(afterA.json().authenticated, false);
  const setCookieHeader = Array.isArray(afterA.headers['set-cookie'])
    ? afterA.headers['set-cookie'].join('; ')
    : String(afterA.headers['set-cookie'] ?? '');
  assert.match(setCookieHeader, /Max-Age=0/);

  // Account B remains signed in cleanly.
  const afterB = await call('share.opendesign.test', '/api/design/share-auth/session', { headers: { cookie: cookieB } });
  assert.equal(afterB.status, 200);
  assert.equal(afterB.json().authenticated, true);
});
