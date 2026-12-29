import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request, type IncomingMessage } from 'node:http';
import { test, type TestContext } from 'node:test';
import { Pool } from 'pg';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import { browserAuthorizer } from '../src/auth/runtime-authorizer.js';
import { forkProject, getProjectDetail } from '../src/collab/projects.js';
import { restoreVersion } from '../src/write/index.js';
import { moveProject } from '../src/collab/move.js';
import { changeProjectTrash } from '../src/collab/trash.js';
import { migrate } from '../src/db/migrate.js';
import { createPgDatabase } from '../src/db/types.js';
import {
  handlePublicationRequest, handlePublicShareRequest, managePublication, resolvePublicShareOrigin,
  stopPublicationOnProjectMove,
} from '../src/share/http.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const origins = { previewPublicOrigin: 'https://preview.example', appPublicOrigin: 'https://app.example' };
const owner: DesignAuthContext = {
  workspaceId: 'w-secret', workspaceMemberId: 'member-secret', appUserId: 'user-secret',
  effectiveWriteAccess: 'writable', role: 'member', workspaceType: 'team', membershipVersion: null,
};
const projectId = 'design-secret';
const api = '/api/design/projects/' + projectId + '/publication';
const binary = Buffer.from([0, 255, 128, 7, 42]);

async function lifecycleDb(t: TestContext) {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) return createSqlitePgDb(t);
  const schema = 'publication_' + randomUUID().replaceAll('-', '');
  const url = new URL(connectionString);
  url.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: url.href });
  t.after(async () => {
    try { await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
    finally { await pool.end(); }
  });
  await pool.query('CREATE SCHEMA ' + schema);
  const client = await pool.connect();
  try { await migrate(client); } finally { client.release(); }
  return createPgDatabase(pool);
}

async function fixture(t: TestContext, db = createSqlitePgDb(t)) {
  const shelf = createMemoryShelf();
  const source = await shelf.createProject({
    title: 'Source', requestId: 'init', scopePath: 'source',
    files: [
      { path: 'index.html', data: '<img src="./assets/photo.png">' },
      { path: 'assets/photo.png', data: binary },
      { path: 'assets/main.css', data: 'body{}' },
    ],
  });
  await db.query(`INSERT INTO design_projects (project_id, workspace_id, owner_app_user_id, owner_member_id,
    title, visibility, shelf_project_id, shelf_scope_path, head_revision, current_version_id)
    VALUES ($1,$2,$3,$4,$5,'private',$6,'source',1,'version-secret')`,
  [projectId, owner.workspaceId, owner.appUserId, owner.workspaceMemberId, '</title><script>x</script>', source.projectId]);
  const manifest = await shelf.listFiles(source);
  await db.query(`INSERT INTO design_project_versions (version_id, project_id, shelf_revision, source,
    created_by_app_user_id, created_by_member_id, files_manifest)
    VALUES ('version-secret',$1,1,'init',$2,$3,$4)`,
  [projectId, owner.appUserId, owner.workspaceMemberId, JSON.stringify(manifest.files)]);
  const deps = { ...origins, db, shelf, authorizeDesign: createMockAuthorizeDesign(owner) };
  const server = createServer(async (req, res) => {
    if (req.url === api && await handlePublicationRequest(req, res, deps)) return;
    await handlePublicShareRequest(req, res, deps);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); });
  const address = server.address();
  assert(address && typeof address !== 'string');
  const port = address.port;
  async function call(path: string, method = 'GET', headers: Record<string, string> = {}, body?: string) {
    const req = request({ host: '127.0.0.1', port, path, method, headers: {
      host: path === api ? 'app.example' : 'preview.example',
      ...(path === api && { cookie: 'sid=cookie-secret', authorization: 'Bearer auth-secret' }), ...headers,
    } });
    req.end(body);
    const [res] = await once(req, 'response') as [IncomingMessage];
    const chunks: Buffer[] = [];
    for await (const chunk of res) chunks.push(chunk);
    const data = Buffer.concat(chunks);
    if (path !== api) {
      assert.equal(res.headers['set-cookie'], undefined);
      assert.match(String(res.headers['cache-control']), /(?:^|,\s*)no-store(?:,|$)/);
      assert.equal(res.headers['referrer-policy'], 'no-referrer');
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.doesNotMatch(data.toString() + JSON.stringify(res.headers),
        /-secret|project-\d|projectId|workspaceId|ownerMemberId|ownerAppUserId|shelfProjectId|workId/i);
    }
    return { status: res.statusCode, headers: res.headers, data, text: data.toString() };
  }
  async function action(action: string, expected = 200, versionId?: string) {
    const response = await call(api, 'POST', { 'content-type': 'application/json' }, JSON.stringify({ action, versionId }));
    assert.equal(response.status, expected, response.text);
    return JSON.parse(response.text).publication;
  }
  return { db, shelf, source, deps, call, action, port };
}

test('origin must be dedicated and explicit even for aliases and normalized paths', () => {
  for (const previewPublicOrigin of ['', 'unknown', 'ftp://preview', 'https://u:p@preview', 'https://preview/path',
    'https://preview/a/..', 'https://preview?', 'https://preview#x', 'http://APP.EXAMPLE.:8080', origins.appPublicOrigin]) {
    assert.throws(() => resolvePublicShareOrigin({ ...origins, previewPublicOrigin }), { code: 'SERVICE_UNAVAILABLE' });
  }
  assert.equal(resolvePublicShareOrigin({ ...origins, previewPublicOrigin: 'https://PREVIEW.example:443/' }),
    origins.previewPublicOrigin);
});

test('frozen blob references survive source edits and rolling GC, then update replaces the generation', async t => {
  const { db, shelf, source, call, action } = await fixture(t);
  const create = t.mock.method(shelf, 'createProject');
  const read = t.mock.method(shelf, 'readFileStream');
  assert.deepEqual(JSON.parse((await call(api)).text), { publication: null });
  const published = await action('publish');
  assert.equal(create.mock.callCount(), 1);
  assert.equal(read.mock.callCount(), 0);
  const input = create.mock.calls[0]!.arguments[0];
  assert.equal('scopePath' in input, false);
  assert.match(input.requestId, /:pub-gen-1$/);
  assert.equal(input.files, undefined);
  assert.equal(input.wireFiles?.length, 3);
  assert(input.wireFiles?.every(file => file.blobSha256 && !file.dataBase64));
  assert.equal(published.url, origins.previewPublicOrigin + '/s/' + published.publicToken);
  assert.match(published.publicToken, /^[\w-]{32}$/);
  assert.deepEqual(JSON.parse((await call(api)).text).publication, published);
  const path = '/p/' + published.publicToken;
  for (let i = 1; i <= 102; i++) {
    await shelf.commit({ projectId: source.projectId, baseRevision: String(i), requestId: 'edit-' + i,
      puts: [{ path: 'index.html', data: 'new-' + i }] });
    if (i === 1) assert.match((await call(path + '/v1/index.html')).text, /photo.png/);
  }
  shelf.purgeRevision(source.projectId, '1');
  await assert.rejects(shelf.listFiles(source), { status: 404 });
  assert.match((await call(path + '/v1/index.html')).text, /photo.png/);
  await db.query('UPDATE design_projects SET current_version_id = NULL, head_revision = 103');
  await action('update', 404, 'foreign-version');
  const updated = await action('update');
  assert.equal(updated.generation, 2);
  assert.equal(updated.url, published.url);
  assert.equal((await call(path + '/v1/index.html')).status, 404);
  assert.equal((await call(path + '/v2/index.html')).text, 'new-102');
  await action('update', 200, 'version-secret');
  assert.match((await call(path + '/v3/index.html')).text, /photo.png/);
});

test('stop revokes shell, meta and every asset, resume reuses snapshot, new_link rotates', async t => {
  const { action, call, shelf } = await fixture(t);
  const create = t.mock.method(shelf, 'createProject');
  const { publicToken } = await action('publish');
  const viewer = '/s/' + publicToken;
  const root = '/p/' + publicToken + '/v1/';
  const paths = [viewer, viewer + '/meta', root + 'index.html', root + 'assets/main.css', root + 'assets/photo.png'];
  assert((await action('stop')).stoppedAt);
  for (const path of paths) {
    const res = await call(path);
    assert.equal(res.status, 410);
    assert.equal(res.text, 'PUBLICATION_STOPPED');
  }
  assert.equal((await action('resume')).stoppedAt, null);
  assert.equal(create.mock.callCount(), 1);
  for (const path of paths) assert.equal((await call(path)).status, 200);
  const next = await action('new_link');
  assert.notEqual(next.publicToken, publicToken);
  assert.equal(next.generation, 2);
  for (const path of paths) assert.equal((await call(path)).status, 404);
  assert.equal((await call('/s/' + next.publicToken)).status, 200);
  assert.equal((await call('/p/' + next.publicToken + '/v2/index.html')).status, 200);
});

test('emergency stop is independent of publish access', async t => {
  const { action, deps, call, db } = await fixture(t);
  const { publicToken } = await action('publish');
  const manager = { ...owner, workspaceMemberId: 'other-member', appUserId: 'other-user' };
  for (const ctx of [
    { ...owner, effectiveWriteAccess: 'read_only' },
    { ...manager, role: 'owner' }, { ...manager, role: 'admin' },
  ] satisfies DesignAuthContext[]) {
    deps.authorizeDesign = createMockAuthorizeDesign(ctx);
    for (const name of ['publish', 'update', 'new_link']) await action(name, 403);
    await action('stop');
    assert.equal((await call('/s/' + publicToken)).status, 410);
    await action('resume', 403);
    deps.authorizeDesign = createMockAuthorizeDesign(owner);
    await action('resume');
  }
  deps.authorizeDesign = createMockAuthorizeDesign(manager);
  await action('stop', 403);
  assert.equal((await call(api)).status, 403);
  deps.authorizeDesign = createMockAuthorizeDesign({ ...owner, workspaceId: 'other' });
  await action('stop', 403);
  deps.authorizeDesign = createMockAuthorizeDesign(owner);
  await db.query("UPDATE design_projects SET project_mode = 'archived'");
  await action('update', 403);
});

test('project move rolls back atomically and requires fresh publication in destination', async t => {
  const { db, call, action, deps } = await fixture(t);
  const { publicToken } = await action('publish');
  const viewer = '/s/' + publicToken;
  await assert.rejects(db.withTransaction(async tx => {
    await stopPublicationOnProjectMove(tx, projectId);
    throw new Error('rollback');
  }), /rollback/);
  assert.equal((await call(viewer)).status, 200);
  await db.withTransaction(async tx => {
    await stopPublicationOnProjectMove(tx, projectId);
    await tx.query("UPDATE design_projects SET workspace_id = 'destination'");
  });
  assert.equal((await db.query('SELECT status FROM design_publications')).rows[0]?.status, 'stopped');
  assert.equal((await call(viewer)).status, 404);
  deps.authorizeDesign = createMockAuthorizeDesign({ ...owner, workspaceId: 'destination' });
  await action('resume', 404);
  const next = await action('publish');
  assert.notEqual(next.publicToken, publicToken);
  assert.equal(next.generation, 2);
  assert.equal((await call(viewer)).status, 404);
  assert.equal((await call('/s/' + next.publicToken)).status, 200);
});

type Link = { publicToken: string; generation: number };

async function checkAnonymous(call: Awaited<ReturnType<typeof fixture>>['call'], link: Link, expected: number) {
  const viewer = '/s/' + link.publicToken;
  const root = '/p/' + link.publicToken + '/v' + link.generation + '/';
  for (const path of [viewer, viewer + '/meta', root + 'index.html', root + 'assets/main.css', root + 'assets/photo.png']) {
    assert.equal((await call(path)).status, expected);
  }
  const image = root + 'assets/photo.png';
  assert.equal((await call(image, 'HEAD')).status, expected);
  assert.equal((await call(image, 'GET', { range: 'bytes=0-1' })).status, expected === 200 ? 206 : expected);
}

test('anonymous snapshots stay revoked across real workspace moves, restore, republish and permanent deletion', async t => {
  const { db, deps, action, call, shelf } = await fixture(t, await lifecycleDb(t));
  const home = { ...owner, workspaceId: 'personal', workspaceMemberId: 'home-member',
    workspaceType: 'personal', role: 'owner' } as const;
  let frozen = false;
  deps.authorizeDesign = browserAuthorizer(async id => {
    const member = id === home.workspaceId ? home : owner;
    return {
      authUserId: 'subject', appUserId: owner.appUserId, email: '', name: null, image: null, workspaces: [],
      workspace: { ...member, workspaceName: id, lifecycleState: frozen ? 'locked' : 'active' },
    };
  }, {}, db);
  const published = await action('publish');
  const original = await action('update');
  assert.equal(original.publicToken, published.publicToken);
  assert.equal((await call('/p/' + published.publicToken + '/v1/assets/photo.png')).status, 404);
  frozen = true;
  await action('update', 403);
  await checkAnonymous(call, original, 200);
  await action('stop');
  await checkAnonymous(call, original, 410);
  await action('resume', 403);
  frozen = false;
  await action('resume');
  await checkAnonymous(call, original, 200);
  const personal = await moveProject(deps, {
    projectId, workspaceId: owner.workspaceId, destinationWorkspaceId: home.workspaceId, requestId: 'to-home',
  });
  await checkAnonymous(call, original, 404);
  await action('resume', 404);
  const second = await action('publish');
  await checkAnonymous(call, second, 200);
  const team = await moveProject(deps, { ...personal, destinationWorkspaceId: owner.workspaceId, requestId: 'to-team' });
  await checkAnonymous(call, second, 404);
  await action('resume', 404);
  const third = await action('publish');
  await checkAnonymous(call, third, 200);
  const trash = await changeProjectTrash(deps, { ...team, action: 'trash' });
  await checkAnonymous(call, third, 404);
  await changeProjectTrash(deps, { ...trash, action: 'restore' });
  await action('resume', 404);
  const last = await action('publish');
  await checkAnonymous(call, last, 200);
  const read = t.mock.method(shelf, 'readFileStream');
  for (const link of [original, second, third]) await checkAnonymous(call, link, 404);
  const deleted = await changeProjectTrash(deps, { ...team, action: 'trash' });
  await changeProjectTrash(deps, { ...deleted, action: 'delete' });
  await checkAnonymous(call, last, 404);
  assert.equal(read.mock.callCount(), 0);
  assert.equal((await db.query('SELECT * FROM design_publications')).rowCount, 0);
  await action('publish', 404);
});

test('an active legacy publication cannot expose a trashed project or follow it to a different workspace', async t => {
  const { db, deps, action, call, shelf } = await fixture(t, await lifecycleDb(t));
  const original = await action('publish');
  const read = t.mock.method(shelf, 'readFileStream');
  await db.query('UPDATE design_projects SET deleted_at = NOW()');
  await checkAnonymous(call, original, 404);
  await db.query("UPDATE design_projects SET deleted_at = NULL, workspace_id = 'destination'");
  deps.authorizeDesign = createMockAuthorizeDesign({ ...owner, workspaceId: 'destination' });
  await checkAnonymous(call, original, 404);
  assert.equal(JSON.parse((await call(api)).text).publication, null);
  await action('resume', 404);
  const fresh = await action('publish');
  assert.notEqual(fresh.publicToken, original.publicToken);
  await checkAnonymous(call, original, 404);
  assert.equal(read.mock.callCount(), 0);
  await checkAnonymous(call, fresh, 200);
});

test('preview HTML preserves Shelf validators and byte lengths across GET, HEAD, range and revalidation', async t => {
  const { action, call } = await fixture(t);
  const { publicToken } = await action('publish');
  const path = '/p/' + publicToken + '/v1/index.html';
  const get = await call(path, 'GET', { 'accept-encoding': 'br, gzip' });
  assert.equal(get.status, 200);
  const etag = get.headers.etag!;
  assert.match(etag, /^"sha256:[a-f0-9]{64}"$/);
  assert.equal(get.headers['content-length'], String(get.data.length));
  const head = await call(path, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.headers['content-length'], String(get.data.length));
  assert.equal(head.data.length, 0);
  const range = await call(path, 'GET', { range: 'bytes=0-7' });
  assert.equal(range.status, 206);
  assert.equal(range.headers['content-length'], '8');
  assert.deepEqual(range.data, get.data.subarray(0, 8));
  const conditional = await call(path, 'GET', { 'if-none-match': etag });
  assert.equal(conditional.status, 304);
  assert.equal(conditional.data.length, 0);
  for (const response of [get, head, range, conditional]) {
    assert.equal(response.headers.etag, etag);
    assert.equal(response.headers['cache-control'], 'private, no-store, no-transform');
  }
  assert.equal((await call('/s/' + publicToken)).headers['cache-control'], 'no-store');
});

test('isolated viewer escapes HTML, restricts framing and streams pinned binary ranges', async t => {
  const { action, call, shelf, source } = await fixture(t);
  await action('invalid', 400);
  assert.equal((await call(api, 'POST', { 'content-type': 'text/plain' }, '{"action":"publish"}')).status, 400);
  assert.equal((await call(api, 'GET', { host: 'preview.example' })).status, 403);
  const { publicToken, publishedAt, title } = await action('publish');
  const viewer = '/s/' + publicToken;
  const root = '/p/' + publicToken + '/v1/';
  assert.equal((await call(viewer, 'GET', { host: 'app.example' })).status, 403);
  assert.equal((await call(viewer, 'POST')).status, 405);
  assert.equal((await call('/s/' + 'a'.repeat(32))).text, 'PUBLICATION_NOT_FOUND');
  const shell = await call(viewer, 'GET', { cookie: 'sid=cookie-secret', authorization: 'Bearer auth-secret' });
  assert.match(shell.text, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.doesNotMatch(shell.text, /<script|allow-same-origin/);
  assert(shell.text.includes(`<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" src="${root}index.html">`));
  assert.match(String(shell.headers['content-security-policy']), /default-src 'none'; frame-src 'self'/);
  assert.deepEqual(JSON.parse((await call(viewer + '/meta')).text), {
    title, publishedAt, generation: 1, entryPath: 'index.html',
  });
  const read = t.mock.method(shelf, 'readFileStream');
  for (const bad of ['../index.html', '%2e%2e/index.html', 'assets%2fphoto.png', '%5c', '%00', '%zz']) {
    assert.equal((await call(root + bad)).status, 404);
  }
  assert.equal(read.mock.callCount(), 0);
  const path = root + 'assets/photo.png';
  const photo = await call(path);
  assert.deepEqual(photo.data, binary);
  const args = read.mock.calls[0]!.arguments[0];
  assert.equal(args.revision, '1');
  assert.notEqual(args.projectId, source.projectId);
  assert(args.signal);
  assert.equal(photo.headers['content-type'], 'image/png');
  const policy = String(photo.headers['content-security-policy']);
  assert(policy.includes("frame-ancestors https://preview.example; object-src 'none'; base-uri 'none'; form-action 'none'"));
  assert(policy.includes("script-src 'self' 'unsafe-inline' https: blob:"));
  assert.doesNotMatch(policy, /allow-same-origin|allow-forms|allow-popups|allow-downloads|allow-top-navigation/);
  assert.match((await call(root + 'assets/main.css')).headers['content-type']!, /^text\/css/);
  assert.equal((await call(path, 'GET', { 'if-none-match': photo.headers.etag! })).status, 304);
  const head = await call(path, 'HEAD');
  assert.equal(head.headers['content-length'], '5');
  assert.equal(head.data.length, 0);
  const partial = await call(path, 'GET', { range: 'bytes=1-3' });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers['content-range'], 'bytes 1-3/5');
  assert.deepEqual(partial.data, binary.subarray(1, 4));
  assert.deepEqual((await call(path, 'GET', { range: 'bytes=-2' })).data, binary.subarray(-2));
  assert.equal((await call(path, 'GET', { range: 'bytes=5-' })).status, 416);
});

test('visitor disconnect cancels a pending Shelf stream', { timeout: 5000 }, async t => {
  const { port, deps, shelf } = await fixture(t);
  const publication = await managePublication(deps, { projectId, action: 'publish', requestId: 'publish' });
  const req = request({ host: '127.0.0.1', port, headers: { host: 'preview.example' },
    path: '/p/' + publication!.publicToken + '/v1/index.html' });
  req.on('error', () => {});
  const aborted = new Promise<void>(resolve => {
    shelf.readFileStream = async ({ signal }) => {
      req.destroy();
      await once(signal!, 'abort');
      resolve();
      throw new Error('aborted');
    };
  });
  req.end();
  await aborted;
});

test('fork, publication and restore use canonical keys and snapshots from a legacy version', async t => {
  const { db, shelf, source, deps, action } = await fixture(t, await lifecycleDb(t));
  const { files } = await shelf.listFiles(source);
  const legacy = files.map(file => ({ ...file, blobSha256: '"sha256:' + file.blobSha256 + '"' }));
  await db.query('UPDATE design_project_versions SET files_manifest=$1', [JSON.stringify(legacy)]);
  const ref = { workspaceId: owner.workspaceId, projectId };
  assert.deepEqual((await getProjectDetail(deps, ref)).filesManifest, files);
  const fork = await forkProject(deps, { ...ref, requestId: 'fork-legacy' });
  assert.deepEqual(fork.filesManifest, files);
  await action('publish');
  assert.deepEqual((await db.query('SELECT files_manifest FROM design_publications')).rows[0]!.files_manifest, files);
  const restored = await restoreVersion({ db, shelf, authorize: deps.authorizeDesign },
    { ...ref, requestId: 'restore-legacy', targetVersionId: 'version-secret' });
  assert.deepEqual(restored.version.files_manifest, files);
  const original = await db.query("SELECT files_manifest FROM design_project_versions WHERE version_id='version-secret'");
  assert.deepEqual(original.rows[0]!.files_manifest, legacy);
});
