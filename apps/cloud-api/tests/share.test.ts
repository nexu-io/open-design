import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer, request, type IncomingMessage } from 'node:http';
import { createRequire } from 'node:module';
import { test, type TestContext } from 'node:test';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import type { QueryResultRow, TransactionalDb } from '../src/db/types.js';
import {
  handlePublicationRequest, handlePublicShareRequest, managePublication, resolvePublicShareOrigin,
  stopPublicationOnProjectMove,
} from '../src/share/http.js';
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

// Node 24 ships SQLite, while this package targets Node 20 declarations. Exercise the migration
// and real upserts in memory, adapting pg placeholders, timestamp defaults, JSON and lock syntax.
function database(t: TestContext): TransactionalDb {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('../migrations/0003_design_core.sql', import.meta.url), 'utf8')
    .replaceAll('::jsonb', '').replaceAll('NOW()', 'CURRENT_TIMESTAMP'));
  return {
    async query<R extends QueryResultRow>(text: string, values: readonly unknown[] = []) {
      const args: unknown[] = [];
      const statement = text.replace(/FOR (UPDATE|SHARE)/g, '').replaceAll('NOW()', 'CURRENT_TIMESTAMP')
        .replace(/\$(\d+)/g, (_, n) => { args.push(values[Number(n) - 1]); return '?'; });
      const rows: QueryResultRow[] = sql.prepare(statement).all(...args);
      for (const row of rows) {
        if (row.files_manifest) row.files_manifest = JSON.parse(row.files_manifest);
        for (const key of ['head_revision', 'shelf_revision', 'source_revision']) {
          if (key in row) row[key] = String(row[key]);
        }
      }
      return { rows: rows as R[], rowCount: rows.length };
    },
    async withTransaction(fn) {
      sql.exec('BEGIN');
      try {
        const result = await fn(this);
        sql.exec('COMMIT');
        return result;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

async function fixture(t: TestContext) {
  const db = database(t);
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
      cookie: 'sid=cookie-secret', authorization: 'Bearer auth-secret', ...headers,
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
  assert.equal(input.scopePath, 'publications/design-secret/v1');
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
  const shell = await call(viewer);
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
